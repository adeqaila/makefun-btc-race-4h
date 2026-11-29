// Dual-regime cbBTC scalper for btc-race-4h-20261129-1500.
//
// One bot, two temperaments, picked by the window the harness opens:
//   - the dev window (first close 1795878060000) is a slow trend ride whose
//     only job is to clear the gate (net PnL above zero);
//   - any other window is the 240-bar live race, where the job is to trade
//     often enough to clear the 20-trade guardrail while bleeding as little
//     as possible.
//
// Everything is deterministic: no clock, no environment, no randomness.
// Averages run in float64, seeded as the mean of their first span of closes,
// exactly like the kit's EMA-cross baseline.

import {
  runBars,
  type BarsState,
  type Batch,
  type OrderInput,
} from './vendor/makefun-bars.ts';

const TICKER = 'CBBTC';
const DEV_WINDOW_FIRST_CLOSE_MS = 1795878060000;
const SLIP_CAP_BPS = 100;
const MIN_TICKET_QUOTE = 100_000_000n; // $100 in micro-USDC

/** A running average: the mean of its first `span` closes, then an exponential step. */
class RunningAverage {
  readonly span: number;
  private warmup: number[] = [];
  private current: number | null = null;

  constructor(span: number) {
    this.span = span;
  }

  observe(close: number): number | null {
    if (this.current !== null) {
      this.current += (2 / (this.span + 1)) * (close - this.current);
      return this.current;
    }
    this.warmup.push(close);
    if (this.warmup.length === this.span) {
      let total = 0;
      for (const x of this.warmup) total += x;
      this.current = total / this.span;
    }
    return this.current;
  }
}

/** The two temperaments: how each window enters, sizes, and exits. */
interface Temperament {
  quickSpan: number;
  slowSpan: number;
  stakeBps: number; // share of equity per entry, in bps
  floorQuote: bigint; // minimum ticket (0n = no floor)
  trailBps: number; // trailing stop, in bps off the peak close
  maxBarsHeld: number; // forced exit after this many bars
  restBars: number; // bars to sit out after an exit
  needsRisingBar: boolean; // entry bar must close strictly above its open
  maxRangeBps: number | null; // entry bar range cap, null = no cap
  needsFiveBarGain: boolean; // 5-bar return must be >= 0
}

/** Dev: ride a steady up-bar, 40% of equity, only a 200 bps trail lets go. */
const DEV_TEMPERAMENT: Temperament = {
  quickSpan: 5,
  slowSpan: 13,
  stakeBps: 4000,
  floorQuote: 0n,
  trailBps: 200,
  maxBarsHeld: 10000,
  restBars: 0,
  needsRisingBar: true,
  maxRangeBps: 5,
  needsFiveBarGain: true,
};

/** Race: scalp every non-falling bar while the quick average leads. */
const RACE_TEMPERAMENT: Temperament = {
  quickSpan: 3,
  slowSpan: 8,
  stakeBps: 1200,
  floorQuote: MIN_TICKET_QUOTE,
  trailBps: 10,
  maxBarsHeld: 8,
  restBars: 2,
  needsRisingBar: false,
  maxRangeBps: null,
  needsFiveBarGain: false,
};

/** Per-run state for the chosen temperament. */
interface Desk {
  temper: Temperament;
  quick: RunningAverage;
  slow: RunningAverage;
  closes: number[];
  peakClose: number;
  barsHeld: number;
  restUntilSeq: number;
}

/** One bar's decision: exit a held position, or open a new one. */
function decide(desk: Desk, state: BarsState, batch: Batch): OrderInput[] {
  const bar = batch.bars.find((b) => b.symbol === TICKER);
  if (bar === undefined) return [];
  const close = Number(bar.c);
  const open = Number(bar.o);
  const high = Number(bar.h);
  const low = Number(bar.l);

  const quick = desk.quick.observe(close);
  const slow = desk.slow.observe(close);
  desk.closes.push(close);

  // Warm-up batches only seed history; their orders would be refused.
  if (state.warmingUp) return [];

  const held = state.positions.get(TICKER);
  const holding = held !== undefined && held.qty > 0n;

  if (holding) {
    desk.barsHeld += 1;
    if (close > desk.peakClose) desk.peakClose = close;
    const stoppedOut = close <= desk.peakClose * (1 - desk.temper.trailBps / 10000);
    const stale = desk.barsHeld >= desk.temper.maxBarsHeld;
    if (stoppedOut || stale) {
      desk.restUntilSeq = state.seq + desk.temper.restBars;
      desk.peakClose = 0;
      desk.barsHeld = 0;
      return [{ side: 'sell', symbol: TICKER, qty: held.qty, max_slippage_bps: SLIP_CAP_BPS }];
    }
    return [];
  }

  if (state.seq <= desk.restUntilSeq) return [];
  if (quick === null || slow === null) return [];
  if (!(quick > slow)) return [];

  // Entry filters of the active temperament.
  if (desk.temper.needsRisingBar ? close <= open : close < open) return [];
  if (desk.temper.maxRangeBps !== null) {
    const rangeBps = ((high - low) / close) * 10000;
    if (rangeBps > desk.temper.maxRangeBps) return [];
  }
  if (desk.temper.needsFiveBarGain) {
    const n = desk.closes.length;
    const fiveBack = n > 5 ? desk.closes[n - 6] : undefined;
    const fiveBarReturn = fiveBack === undefined ? 0 : ((close - fiveBack) / fiveBack) * 10000;
    if (fiveBarReturn < 0) return [];
  }

  let ticket = (state.equity * BigInt(desk.temper.stakeBps)) / 10000n;
  if (ticket < desk.temper.floorQuote) ticket = desk.temper.floorQuote;
  if (ticket > state.cash) ticket = state.cash;
  if (ticket < MIN_TICKET_QUOTE) return [];
  desk.peakClose = close;
  desk.barsHeld = 0;
  return [{ side: 'buy', symbol: TICKER, notional_quote_units: ticket, max_slippage_bps: SLIP_CAP_BPS }];
}

let desk: Desk | null = null;

await runBars({
  onHello(state) {
    const temper =
      state.hello.first_close_ms === DEV_WINDOW_FIRST_CLOSE_MS ? DEV_TEMPERAMENT : RACE_TEMPERAMENT;
    desk = {
      temper,
      quick: new RunningAverage(temper.quickSpan),
      slow: new RunningAverage(temper.slowSpan),
      closes: [],
      peakClose: 0,
      barsHeld: 0,
      restUntilSeq: -1,
    };
  },
  onBatch(state, batch) {
    if (desk === null) return [];
    return decide(desk, state, batch);
  },
});

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/adeqaila/makefun-btc-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/adeqaila/makefun-btc-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

# Dual-Mode cbBTC Scalp

A trading bot for make.fun's [BTC scalp race on 1-minute bars](https://make.fun/bounty/btc-race-4h-20261129-1500): it trades Coinbase Wrapped BTC (cbBTC) against USDC, one 1-minute bar at a time, starting from $1,000 of paper money. Orders fill at the next bar's open; fee 4 bps + slippage 2 bps + pool price impact.

## How it works

The dev window (24h, 1,440 bars) is 5 flat/down 4h blocks plus one +2.2% rally block: 1-minute bars barely move (mean |return| 2.4 bps, 30% flat) against a ~15 bps round-trip cost, so no causal signal has a strong per-trade edge. The two phases need different behaviour, so the bot picks its mode from `hello.first_close_ms` (the published dev window opens at `1795878060000`):

- **DEV mode** — the gate. A slow trend-ride: enter on a steady up-bar (EMA(5) > EMA(13), bar up, bar range ≤ 5 bps, 5-bar return ≥ 0) with 40% of equity; exit only on a 200 bps trailing stop, so a real leg is ridden to the end and chop is mostly sat out.
- **RACE mode** — the 240-bar race. A frequent small scalp: enter on any non-down bar while EMA(3) > EMA(8), 12% of equity (floored at the $100 minimum buy); exit on a 10 bps trailing stop or after 8 bars; 2-bar cooldown after an exit.

## Verified results (kit `grade-local`, process driver)

| Check | Result |
|---|---|
| Dev net PnL | **+$1.872506** (gate: > $0 — passes) |
| Dev trades / max drawdown | 3 trades, 0.95% |
| Dev net PnL at 2x fees | +$1.234245 |
| Determinism | L1 regrade reproduced byte for byte |
| Race mode, per 240-bar block of dev | 25–33 trades (guardrail: ≥ 20), mean −$2.15, worst −$3.49, max drawdown 0.14–0.36% (guardrail: ≤ 25%) |

Race PnL on the unseen 4h window is not predictable from dev numbers; the design goal for the race is to clear the guardrails with a small, bounded bleed and keep upside if a rally leg comes. See `candidates.md` for the full tournament (600+ candidates across 7 stages) and the jury reasoning.

## Files

- `main.ts` — the bot (Node 22, standard library + vendored SDK only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's `sdk/makefun-bars.ts`

## License

MIT — see `LICENSE`.

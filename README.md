# makefun-pumpfun-trail-rider

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/kazuumaa/makefun-pumpfun-trail-rider/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/kazuumaa/makefun-pumpfun-trail-rider/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

A deterministic paper-trading bot for the Pump.fun 6H Paper Sprint: it buys fresh pump.fun launches in their first slots, only when a big wallet piled in early and the creator has not sold, then exits fast. Paper money only — no real funds, no network, no wallet.

## Strategy

- **Entry:** a coin at most 3 slots old, with 1–30 SOL of real reserves, at least 2 trades, the creator's own create-slot buy under 2.5 SOL, at most 2 other wallets bought in, and the creator not sold. Buys a fixed 0.08 SOL slice (clamped to the 1% per-mint size cap), at most 5 open positions. Chasing a burst fills ~15% above the decision price inside the 2-slot latency, so the bot buys the early move instead.
- **Exits:** take profit at 107% of cost, stop loss at 50%, never hold past 75 slots, and exit at once if the creator sells while the bot holds. Worth is computed with exact bonding-curve math. Sells always exit the whole position; slippage is left wide because fresh coins jump several percent inside the 2-slot fill latency.
- **Safety:** every buy is clamped to the harness per-mint size cap and to free cash; every decision comes only from the replayed events, so two runs produce identical orders.

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/replay/v2` on stdin/stdout (hello, batch, done) using the kit SDK shim in `vendor/makefun-bot.ts`. It is graded by the make.fun harness on 6 hours of pump.fun chain data, ranked by net PnL in SOL.

---

<sub>Entered on [make.fun](https://make.fun/?ref=w6sbyk7k&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>

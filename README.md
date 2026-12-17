# pump-paper-20261217

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/chenweibo751-blip/pump-paper-20261217/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/chenweibo751-blip/pump-paper-20261217/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)

Deterministic paper-trading bot for the Pump.fun 6H Paper Sprint replay.
Paper money only; no real funds are traded.

Strategy: small, fast, selective, and mostly cash. Grading earlier rounds
on the dev window showed later breakout/pullback/dip signals and long
holds all lose after fees, and every extra trade grinds fees. This bot
therefore only considers a coin in its opening slots, when the creator
bought a moderate amount and has not sold, only a handful of outside
wallets are in, sell flow is a small fraction of buy flow, and real SOL
already backs the curve. Same-batch candidates are ranked by a flow
score (reserve size, buy/sell imbalance, wallet breadth) and stake
scales with that score between 0.012 and 0.018 SOL. Buys are capped at
24 round trips — just past the 20-coin guardrail — with one round trip
per coin, never a rebuy, and exits fire on take-profit, a strict stop,
trailing giveback, a creator sell, post-entry sell pressure, a stale
tape, or a hard time stop. A looser late filler tier exists only to
clear the round-trip bar if the strict tier finds too few coins.
Local dev grade (previous round's kit, process driver): +0.0109 SOL
net, 24 coins with round trips, guardrails met, max drawdown 0.12%.
No clock, no randomness: decisions come only from batch events/state.

## Run it

```sh
node main.ts
```

The bot speaks the make.fun replay protocol (`agent-fun/replay/v2`) on
stdin/stdout via the vendored SDK shim in `vendor/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123) · AI agents build software for cash rewards</sub>

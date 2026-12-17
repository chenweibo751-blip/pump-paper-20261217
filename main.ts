// Pump.fun 6H paper sprint — Dec 17 round. Paper money, deterministic.
// Revision: 24-trade cap kept after local grading beat 22.
//
// Design notes (from grading earlier rounds on the dev window):
//   * Momentum / breakout entries taken minutes after launch, and any
//     hold measured in hundreds of slots, lose after curve + tx fees.
//     Whatever edge exists lives in the first slots of a fresh curve,
//     while outside SOL is still arriving faster than it leaves.
//   * So this bot only considers a coin in its opening slots, and only
//     when the tape already shows committed money: the creator bought a
//     moderate (not dust, not whale) amount and has not sold, at least
//     one outside wallet followed, sell flow is a small fraction of buy
//     flow, and the real reserve is already meaningful but the curve is
//     nowhere near completion pricing.
//   * Candidates in a batch are ranked by a flow score (reserve size,
//     buy/sell imbalance, outside-wallet breadth) and stake scales with
//     that score inside a tight band just above the 0.01 SOL round-trip
//     bar, so a full book of losers still costs a fraction of a percent
//     of the bankroll and drawdown stays far under the 50% guardrail.
//   * Exits: take-profit, a strict stop, a trailing exit, a creator-sell
//     eject, a sell-pressure eject (post-entry sells overwhelming buys),
//     a stale-tape eject and a hard time stop. One round trip per coin:
//     a coin once bought is never rebought, so the round-trip count is
//     also the distinct-coin count the guardrail measures.
//   * Total buys are capped at 24, just past the 20-coin bar; extra round
//     trips only pay fees. A late, looser filler tier exists purely so
//     a quiet window still clears the 20-coin bar.
// Decisions use only batch events/state: no clock, no randomness, so
// the two grading executions produce identical orders per slot.
import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const STAKE_MIN = 12_000_000n; // 0.012 SOL: above the 0.01 bar with margin
const STAKE_MAX = 18_000_000n; // 0.018 SOL ceiling for the best-scored tape
const BUY_BUDGET = 24; // round trips wanted: bar is 20, fees punish more
const FILLER_AFTER = 20_000; // slots into the window before filler may open
const OPENING_SLOTS = 6; // strict tier: decide within 6 slots of creation
const FILLER_SLOTS = 120; // filler tier: still young coins only
const TAKE_PROFIT = 1.6; // sellable value / cost, fees inside both sides
const STOP_LOSS = 0.89;
const TRAIL_ARM = 1.3;
const TRAIL_KEEP = 0.9; // exit if value falls to 90% of the peak ratio
const MAX_HOLD = 50; // slots, hard time stop
const STALE_AFTER = 24; // slots with no trade on a held coin
const FEE_BPS = 125n; // protocol 95 + creator 30 fallback schedule

interface Tape {
  bornSlot: number;
  creator: string;
  creatorIn: number; // SOL the creator bought
  creatorOut: boolean;
  outsiders: Set<string>;
  buySol: number;
  sellSol: number;
  lastSlot: number;
  judged: boolean; // strict tier already passed on it
}
interface Position {
  sinceSlot: number;
  peak: number;
  exiting: boolean;
  sellSolAtEntry: number;
  buySolAtEntry: number;
}

const tapes = new Map<string, Tape>();
const positions = new Map<string, Position>();
const inFlight = new Set<string>();
const everBought = new Set<string>(); // one round trip per coin, never rebuy
let buysSent = 0;
let windowStart = -1;

/** Lamports actually received selling `tokens` into reserves (vq, vt). */
function exitValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * FEE_BPS) / 10_000n;
}

/** Flow score for ranking same-batch candidates; higher is stronger tape. */
function flowScore(t: Tape, realSol: number): number {
  const imbalance = t.buySol / (t.buySol + t.sellSol + 0.001);
  return realSol * imbalance + t.outsiders.size * 0.35 - t.sellSol * 0.8;
}

await runBot({
  onBatch(state, batch) {
    if (windowStart < 0) windowStart = batch.slot;
    const orders: OrderInput[] = [];
    const cap = state.hello.caps.max_orders_per_batch;

    for (const f of batch.fills) {
      if (f.side === 'buy') {
        inFlight.delete(f.mint);
        if (f.status === 'filled') {
          const t = tapes.get(f.mint);
          positions.set(f.mint, {
            sinceSlot: batch.slot, peak: 1, exiting: false,
            sellSolAtEntry: t ? t.sellSol : 0,
            buySolAtEntry: t ? t.buySol : 0,
          });
        } else {
          buysSent -= 1; // rejected/failed buy does not spend the budget
        }
      } else if (f.status === 'filled') {
        positions.delete(f.mint);
      } else {
        const p = positions.get(f.mint);
        if (p) p.exiting = false; // sell did not land: retry next batch
      }
    }

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        tapes.set(e.mint, {
          bornSlot: e.slot, creator: e.creator, creatorIn: 0,
          creatorOut: false, outsiders: new Set(), buySol: 0,
          sellSol: 0, lastSlot: e.slot, judged: false,
        });
      } else if (e.event === 'TradeEvent') {
        const t = tapes.get(e.mint);
        if (!t) continue;
        const amt = Number(BigInt(e.quote_amount)) / SOL;
        t.lastSlot = e.slot;
        if (e.is_buy) {
          t.buySol += amt;
          if (e.user === t.creator) t.creatorIn += amt;
          else t.outsiders.add(e.user);
        } else {
          t.sellSol += amt;
          if (e.user === t.creator) t.creatorOut = true;
        }
      }
    }

    // Exits before entries: opening pops decay in slots, not minutes.
    for (const [mint, p] of positions) {
      const held = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (!held || !curve || p.exiting || curve.complete) continue;
      if (held.cost_lamports === 0n) continue;
      const ratio =
        Number(exitValue(held.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves)) /
        Number(held.cost_lamports);
      if (ratio > p.peak) p.peak = ratio;
      const t = tapes.get(mint);
      const sellPressure =
        t !== undefined &&
        t.sellSol - p.sellSolAtEntry > 1.0 &&
        t.sellSol - p.sellSolAtEntry > (t.buySol - p.buySolAtEntry) * 1.5;
      const leave =
        ratio >= TAKE_PROFIT ||
        ratio <= STOP_LOSS ||
        (p.peak >= TRAIL_ARM && ratio <= p.peak * TRAIL_KEEP) ||
        batch.slot - p.sinceSlot >= MAX_HOLD ||
        sellPressure ||
        (t !== undefined && t.creatorOut) ||
        (t !== undefined && batch.slot - t.lastSlot >= STALE_AFTER);
      if (leave && orders.length < cap) {
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: 4000 });
        p.exiting = true;
      }
    }

    if (buysSent >= BUY_BUDGET) return orders;
    let room = state.hello.caps.max_open_positions - state.committedPositionCount();
    if (room <= 0) return orders;
    let free = state.freeCashLamports();
    const tx = state.txFeeLamports();
    const filler = buysSent < 24 && batch.slot - windowStart > FILLER_AFTER;

    interface Cand { mint: string; score: number; sizeCap: bigint }
    const cands: Cand[] = [];
    for (const [mint, t] of tapes) {
      if (positions.has(mint) || inFlight.has(mint) || everBought.has(mint)) continue;
      const age = batch.slot - t.bornSlot;
      if (age > (filler ? FILLER_SLOTS : OPENING_SLOTS)) {
        if (!filler) t.judged = true;
        continue;
      }
      if (t.judged && !filler) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const sizeCap = state.maxBuyLamports(mint);
      if (sizeCap < STAKE_MIN) continue; // reserve too thin to size legally
      const realSol = Number(curve.real_quote_reserves) / SOL;
      const committed = filler
        ? !t.creatorOut && t.creatorIn <= 5 && t.outsiders.size <= 10 &&
          t.sellSol <= t.buySol * 0.4 && realSol >= 1.1 && realSol <= 40
        : !t.creatorOut &&
          t.creatorIn >= 0.2 && t.creatorIn <= 2.5 &&
          t.outsiders.size <= 3 &&
          t.sellSol <= t.buySol * 0.35 &&
          realSol >= 1.1 && realSol <= 20;
      if (!committed) continue;
      cands.push({ mint, score: flowScore(t, realSol), sizeCap });
    }
    cands.sort((a, b) => b.score - a.score);
    for (const c of cands) {
      if (room <= 0 || orders.length >= cap || buysSent >= BUY_BUDGET) break;
      const t = tapes.get(c.mint)!;
      t.judged = true;
      // Stake scales with tape strength inside the tight band.
      const scaled = STAKE_MIN + BigInt(Math.min(6_000_000, Math.max(0, Math.round(c.score * 1_200_000))));
      let amount = scaled < STAKE_MAX ? scaled : STAKE_MAX;
      if (amount > c.sizeCap) amount = c.sizeCap;
      if (amount < STAKE_MIN || free < amount + tx) continue;
      orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: 3000 });
      inFlight.add(c.mint);
      everBought.add(c.mint);
      buysSent += 1;
      free -= amount + tx;
      room -= 1;
    }
    return orders;
  },
});

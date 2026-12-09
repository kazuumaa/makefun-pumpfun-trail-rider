// Trail Rider v3: an early-launch paper-trading bot for make.fun's
// pumpfun-replay template.
//
// What the dev data taught me (after two losing designs):
//  - A buy decided after a coin's tape already shows a burst fills about
//    15% above the decision price at the median: the 2-slot fill latency
//    buys the top of the burst. Chasing strength loses.
//  - The coins worth buying are the ones a big wallet piles into in their
//    first slots, before the crowd arrives: the fill then lands while the
//    coin is still minutes old and near its create price.
//  - Most coins spike and bleed back to ~their create price, so exits must
//    be quick: take a small fast pop, cut a coin that halves, never hold
//    long, and leave at once if the creator sells.
//
// Entry, decided only while a coin is at most 3 slots old:
//  - real SOL reserves between 1 and 30 SOL at decision time, so the 1%
//    per-mint size cap allows a real stake;
//  - at least 2 trades seen, so the tape has something to read;
//  - the creator bought under 2.5 SOL in the create slot and has not sold;
//  - at most 2 other wallets bought in beside the creator (a launch bundled
//    by many wallets is usually one cluster waiting to dump).
//  Stake is the smaller of 0.08 SOL and the size cap, never under 0.01 SOL
//  (the guardrail needs round trips of at least 0.01 SOL). At most 5 open
//  positions; when several coins qualify at once the earliest-created are
//  taken first. Each coin is decided once, buy or no buy.
//
// Exits, checked every batch for every held position. Worth is computed with
// exact bonding-curve math (what selling the tokens against the current
// reserves would pay after the 1.25% curve fee, less one sell tx fee)
// against cost including the buy tx fee:
//  - take profit at 107% of cost: bank the quick pop;
//  - stop loss at 50% of cost: a coin that halves is not coming back;
//  - time exit after 75 slots held: a coin that has not popped by then is
//    dead money, and the slot is needed for a fresher launch;
//  - creator-sell exit: if the creator sells while the bot holds (and had
//    not sold when the position opened), leave at once.
//  Sells always exit the whole position and leave slippage wide, because a
//  fill two slots late on a dumping coin is worse than a wide fill now.
//  The harness itself closes a position when its curve completes.
//
// Determinism: every decision comes only from the replayed events, the fills
// and the account state. No clock, no environment, no randomness, so two
// runs emit identical order batches.

import {
  LAMPORTS_PER_SOL,
  runBot,
  type Batch,
  type BotState,
  type OrderInput,
} from "./vendor/makefun-bot.ts";

const SOL = LAMPORTS_PER_SOL;

// ---- entry knobs ----
const STAKE_MAX = (SOL * 8n) / 100n; // 0.08 SOL: biggest single buy
const MIN_BUY = SOL / 100n; // 0.01 SOL: smallest buy worth sending
const MAX_AGE_SLOTS = 3; // only coins this young may be bought
const MIN_REAL = SOL; // 1 SOL of real reserves at decision time
const MAX_REAL = SOL * 30n; // ... and no more than 30 SOL
const MAX_CREATOR_BUY = (SOL * 25n) / 10n; // creator's create-slot buy cap
const MAX_OTHER_BUYERS = 2; // distinct non-creator buyers allowed in
const MIN_TRADES = 2; // trades seen before entry
const FEE_BPS = 125n; // curve fee on every trade: 95 protocol + 30 creator
const BPS = 10_000n;

// ---- exit knobs ----
const TAKE_PROFIT_NUM = 107n; // sell at 107% of cost
const STOP_LOSS_NUM = 50n; // sell at 50% of cost
const MAX_HOLD_SLOTS = 75; // sell after holding this many slots
const SLIPPAGE_BPS = 10_000; // wide: fresh coins jump inside the latency

/** What selling `tokens` against reserves (vq, vt) pays after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

interface Launch {
  mint: string;
  createSlot: number;
  creator: string;
  creatorBuy: bigint; // creator's buys in the create slot only
  trades: number;
  buyers: Set<string>; // distinct non-creator buyers
  creatorSold: boolean;
  decided: boolean; // bought, filtered out, completed, or too old
  complete: boolean;
}

interface Held {
  openedSlot: number; // slot the buy filled
  txPaid: bigint; // buy tx fees paid on this position
  creatorSoldAtOpen: boolean;
}

const launches = new Map<string, Launch>();
const held = new Map<string, Held>();

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    // 1. Fold this batch's events into the per-coin launch tapes.
    for (const e of batch.events) {
      if (e.event === "CreateEvent") {
        launches.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          creatorBuy: 0n,
          trades: 0,
          buyers: new Set<string>(),
          creatorSold: false,
          decided: false,
          complete: false,
        });
      } else if (e.event === "TradeEvent") {
        const launch = launches.get(e.mint);
        if (launch === undefined) continue;
        const amount = BigInt(e.sol_amount);
        launch.trades += 1;
        const isCreator = e.user === launch.creator;
        if (e.is_buy) {
          if (isCreator && e.slot === launch.createSlot) {
            launch.creatorBuy += amount;
          } else if (!isCreator) {
            launch.buyers.add(e.user);
          }
        } else if (isCreator) {
          launch.creatorSold = true;
        }
      } else {
        const launch = launches.get(e.mint);
        if (launch !== undefined) {
          launch.complete = true;
          launch.decided = true;
        }
      }
    }

    // 2. Fold this batch's fills into the held-position records.
    for (const f of batch.fills) {
      if (f.client_id.startsWith("_")) {
        held.delete(f.mint); // harness close: complete / flatten / write-off
        continue;
      }
      if (f.side === "buy" && f.status === "filled") {
        const rec = held.get(f.mint);
        if (rec === undefined) {
          held.set(f.mint, {
            openedSlot: f.slot,
            txPaid: BigInt(f.tx_fee_lamports),
            creatorSoldAtOpen:
              launches.get(f.mint)?.creatorSold ?? false,
          });
        } else {
          rec.txPaid += BigInt(f.tx_fee_lamports);
        }
      } else if (f.side === "sell" && f.status === "filled") {
        held.delete(f.mint);
      }
    }

    const orders: OrderInput[] = [];
    const tx = state.txFeeLamports();

    // 3. Exits first: quick profit, deep stop, time cap, creator selling.
    for (const [mint, holding] of state.positions) {
      let sellPending = false;
      for (const p of state.pending.values()) {
        if (p.order.side === "sell" && p.order.mint === mint) {
          sellPending = true;
          break;
        }
      }
      if (sellPending) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      let rec = held.get(mint);
      if (rec === undefined) {
        rec = {
          openedSlot: state.slot,
          txPaid: tx,
          creatorSoldAtOpen: launches.get(mint)?.creatorSold ?? false,
        };
        held.set(mint, rec);
      }
      const worth =
        sellValue(
          holding.token_amount,
          curve.virtual_quote_reserves,
          curve.virtual_token_reserves,
        ) - tx;
      const basis = holding.cost_lamports + rec.txPaid;
      let exit = false;
      if (basis > 0n) {
        if ((worth * 100n) / basis >= TAKE_PROFIT_NUM) exit = true;
        if ((worth * 100n) / basis <= STOP_LOSS_NUM) exit = true;
      }
      if (state.slot - rec.openedSlot >= MAX_HOLD_SLOTS) exit = true;
      const launch = launches.get(mint);
      if (
        launch !== undefined &&
        launch.creatorSold &&
        !rec.creatorSoldAtOpen
      ) {
        exit = true;
      }
      if (exit) {
        orders.push({
          side: "sell",
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: SLIPPAGE_BPS,
        });
      }
    }
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }

    // 4. Entries: earliest-created qualifying launches first, while the
    //    position cap and the per-batch order cap allow.
    const room = state.hello.caps.max_orders_per_batch - orders.length;
    if (room > 0) {
      let free = state.freeCashLamports();
      for (const launch of launches.values()) {
        if (orders.length >= state.hello.caps.max_orders_per_batch) break;
        if (launch.decided || launch.complete) continue;
        const age = state.slot - launch.createSlot;
        if (age > MAX_AGE_SLOTS) {
          launch.decided = true; // too old now, never reconsider
          continue;
        }
        if (age < 0) continue;
        if (
          state.committedPositionCount() + orders.length >=
          state.hello.caps.max_open_positions
        ) {
          continue;
        }
        if (launch.creatorSold) {
          launch.decided = true;
          continue;
        }
        if (launch.trades < MIN_TRADES) continue;
        if (launch.buyers.size > MAX_OTHER_BUYERS) {
          launch.decided = true;
          continue;
        }
        const curve = state.curves.get(launch.mint);
        if (curve === undefined || curve.complete) continue;
        const real = curve.real_quote_reserves;
        if (real < MIN_REAL || real > MAX_REAL) continue;
        if (launch.creatorBuy > MAX_CREATOR_BUY) {
          launch.decided = true;
          continue;
        }
        let size = STAKE_MAX;
        const cap = state.maxBuyLamports(launch.mint);
        if (size > cap) size = cap;
        if (size > free - tx) size = free - tx;
        if (size < MIN_BUY) continue;
        orders.push({
          side: "buy",
          mint: launch.mint,
          quote_lamports: size,
          max_slippage_bps: SLIPPAGE_BPS,
        });
        free -= size + tx;
        launch.decided = true;
      }
    }

    return orders;
  },
});

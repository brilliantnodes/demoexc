// The "What if" lab's reckoning (specs/what-if.md): what an account comes to if prices move, and which positions the
// exchange closes on the way. It follows the exchange's own rules (internal/exstate: BelowMM, Deep; internal/matching:
// LiqCap; internal/batchbuild: planLiquidations), and internal/batchbuild/whatif_test.go has the exchange check each step.
//
// Quantities are contracts, prices tUSD micro-units per contract, rates 1/10,000; everything is BigInt. An account is
// { equity, positions: [{ market, pos }] }: the shared margin, or one isolated position's pocket.
import { quotesOf } from "./margin.js";

const RATE = 10000n;
const SMALL = 10_000_000_000n; // a position worth this much or less (10,000 tUSD) is closed whole
const PART = 4n; // of a larger one the exchange closes a quarter at a time
const SLOTS = 2; // and it changes this many positions of an account at a time
const WAY = 1n << 20n; // steps from the prices now to those of the scenario
const abs = (x) => (x < 0n ? -x : x);
const up = (a, b) => (a + b - 1n) / b;

// riskOf is quotesOf with what a closing by the exchange costs (pen) and how far from the price it may trade (band). An
// operator from before these were told has the usual ones.
export function riskOf(markets) {
  const q = quotesOf(markets);
  for (const m of markets || []) Object.assign(q.get(m.id), { pen: BigInt(m.pen ?? 100), band: BigInt(m.band || 500) });
  return q;
}

// moved is a price after a move of `bps`; it never gets to 0.
export const moved = (price, bps) => { const p = (price * (RATE + BigInt(bps))) / RATE; return p > 0n ? p : 1n; };

// run takes an account from the prices now to those of `to` (market -> price; one that is not in it stays).
//   sudden  the prices are there at once: nobody trades on the way, and what is closed gets the worst price the rules allow.
//           Otherwise all go there in a straight line, and what is closed trades at the price of that moment.
//   stops   the trader's waiting stop-loss and take-profit orders: { market, kind, trig, below, limit, qty }
//   fee,den what those pay
// It gives { equity, positions, closings }. A closing is { market, long, qty, price, kind, cost, at, equity, left }: kind is
// "margin" (below the minimum margin), "broke" (no money left) or that of a stop, `at` how far on the way, 0 to 1, `equity`
// and `left` what remains of the money and of the position. `missed` are stops the price jumped past.
export function run(acct, quotes, to, { sudden = false, stops = [], fee = 0n, den = 1n } = {}) {
  const open = acct.positions.filter((p) => p.pos).map((p) => ({ ...p })), closings = [], missed = [];
  const mark = (m, t) => { const a = quotes.get(m).mark, b = to.get(m) ?? a; return a + ((b - a) * t) / WAY; };
  let cash = acct.equity - open.reduce((s, p) => s + p.pos * mark(p.market, 0n), 0n);
  const equity = (t) => open.reduce((s, p) => s + p.pos * mark(p.market, t), cash);
  const need = (t) => open.reduce((s, p) => s + abs(p.pos) * mark(p.market, t) * quotes.get(p.market).mm, 0n);
  const below = (t) => equity(t) * RATE < need(t);
  let waiting = stops.filter((s) => open.some((p) => p.market === s.market));
  const reached = (s) => (t) => { const p = mark(s.market, t); return s.below ? p <= s.trig : p >= s.trig; };

  // close books that `qty` of position p closed at `price`, for `cost`.
  const close = (p, qty, price, kind, cost, t) => {
    const long = p.pos > 0n;
    cash += (long ? qty : -qty) * price - cost;
    p.pos -= long ? qty : -qty;
    closings.push({ market: p.market, long, qty, price, kind, cost, at: Number(t) / Number(WAY), left: abs(p.pos) });
  };
  const tidy = () => {
    for (let i = open.length; i--;) if (!open[i].pos) open.splice(i, 1);
    waiting = waiting.filter((s) => open.some((p) => p.market === s.market));
  };
  // broke: the money is gone. The exchange closes everything, and its insurance fund pays what is missing.
  const broke = (t) => {
    for (const p of open) close(p, abs(p.pos), mark(p.market, t), "broke", 0n, t);
    cash = 0n;
    tidy();
  };
  // worst is the worst price a trade that closes a long (or a short) may get after a jump.
  const worst = (m, long, t) => { const p = mark(m, t), off = (p * quotes.get(m).band) / RATE; return !sudden ? p : long ? p - off : p + off; };

  // round is what one batch closes of an account below its minimum margin.
  const round = (t) => {
    const have = equity(t);
    if (have < 0n) return broke(t);
    const deep = 2n * have * RATE <= need(t), kept = closings.length;
    let n = 0;
    for (const p of open) {
      const { pen } = quotes.get(p.market), P = mark(p.market, t), size = abs(p.pos);
      const qty = deep || size * P <= SMALL ? size : size / PART;
      if (!qty || n === SLOTS) continue;
      n++;
      close(p, qty, worst(p.market, p.pos > 0n, t), "margin", (qty * P * pen) / RATE, t);
    }
    if (!n) return false;
    if (equity(t) < 0n) for (const c of closings.slice(kept)) c.kind = "broke";
    tidy();
    if (equity(t) < 0n) broke(t);
    return true;
  };
  // stop trades one of the trader's own orders.
  const stop = (s, t) => {
    waiting = waiting.filter((x) => x !== s);
    const p = open.find((x) => x.market === s.market), long = p.pos > 0n, P = mark(s.market, t), qty = s.qty < abs(p.pos) ? s.qty : abs(p.pos);
    if (sudden && (long ? P < s.limit : P > s.limit)) { missed.push(s); return; } // it waits in the book, and the price is elsewhere
    const bad = worst(s.market, long, t), price = !sudden ? P : long ? (bad > s.limit ? bad : s.limit) : (bad < s.limit ? bad : s.limit);
    close(p, qty, price, s.kind, up(qty * price * fee, den), t);
    tidy();
  };
  // first is the first step after `t`, up to `end`, at which `yes` holds. It holds at `end`.
  const first = (t, end, yes) => {
    while (end - t > 1n) { const mid = (t + end) / 2n; if (yes(mid)) end = mid; else t = mid; }
    return end;
  };

  const note = (t, from) => { const have = equity(t); for (const c of closings.slice(from)) c.equity = have; };
  let t = sudden ? WAY : 0n;
  while (open.length) {
    const from = closings.length;
    if (below(t)) { // the exchange comes first in each batch
      if (round(t) === false) break;
      note(t, from);
      continue;
    }
    const due = waiting.find((s) => reached(s)(t));
    if (due) { stop(due, t); note(t, from); continue; }
    if (t === WAY) break;
    let next = null;
    for (const yes of [below, ...waiting.map(reached)]) if (yes(next ?? WAY)) next = first(t, next ?? WAY, yes);
    if (next === null) break;
    t = next;
  }
  return { equity: equity(WAY), positions: open, closings, missed };
}

// forced says whether the exchange, and not the trader's own order, closed it.
export const forced = (c) => c.kind === "margin" || c.kind === "broke";

// joined puts the closings of one position that follow each other into one: { ..., from, to } are its first and last price.
export function joined(closings) {
  const out = [];
  for (const c of closings) {
    const last = out.findLast((x) => x.market === c.market && x.acct === c.acct);
    if (last && forced(last) && forced(c)) Object.assign(last, { qty: last.qty + c.qty, cost: last.cost + c.cost, to: c.price, equity: c.equity, left: c.left, kind: c.kind });
    else out.push({ ...c, from: c.price, to: c.price });
  }
  return out;
}

// rescue is the least money, on top of what is there now, with which the exchange closes nothing on the way, in whole
// cents; 0n if it closes nothing anyway, null if no money helps.
export function rescue(acct, quotes, to, options) {
  const CENT = 10000n, safe = (cents) => !run({ ...acct, equity: acct.equity + cents * CENT }, quotes, to, options).closings.some(forced);
  if (safe(0n)) return 0n;
  let lo = 0n, hi = 100n;
  while (!safe(hi)) { lo = hi; hi *= 4n; if (hi > 1n << 80n) return null; }
  while (hi - lo > 1n) { const mid = (lo + hi) / 2n; if (safe(mid)) hi = mid; else lo = mid; }
  return hi * CENT;
}

// reckon runs a whole plan: { accts: [{ pocket, equity, positions, stops }], quotes, to, options, coins: [{ worth, bps }] }.
// It gives { accts, quotes, closings, change }: each account and the prices as they are then, all closings with the
// account they are of (`acct`), and by how much the money grew.
export function reckon({ accts, quotes, to, options, coins }) {
  const then = accts.map((a) => ({ pocket: a.pocket, ...run(a, quotes, to, { ...options, stops: a.stops }) }));
  return { accts: then, quotes: new Map([...quotes].map(([m, q]) => [m, { ...q, mark: to.get(m) ?? q.mark }])),
    closings: then.flatMap((a) => a.closings.map((c) => ({ ...c, acct: a.pocket }))),
    change: then.reduce((t, a, i) => t + a.equity - accts[i].equity, 0n) + coins.reduce((t, c) => t + (c.worth * BigInt(c.bps)) / RATE, 0n) };
}

// curve reckons the plans of all moves of one price from -most to most percent (`plan(at)` makes them) and says where on
// either side the exchange begins to close a position: { list: [{ at, change }], marks: [{ at, acct, market }] }.
export function curve(plan, most, step = 2) {
  const seen = new Map(), at = (n) => { if (!seen.has(n)) { const r = reckon(plan(n)); seen.set(n, { at: n, change: Number(r.change), hit: new Set(r.closings.filter(forced).map((c) => `${c.acct}/${c.market}`)) }); } return seen.get(n); };
  const marks = [];
  for (const way of [-1, 1]) {
    const known = new Set(at(0).hit);
    for (let n = step; n <= most; n += step) for (const k of at(way * n).hit) {
      if (known.has(k)) continue;
      known.add(k);
      const near = Array.from({ length: step }, (_, i) => way * (n - step + 1 + i)).find((x) => at(x).hit.has(k));
      const [acct, market] = k.split("/").map(Number);
      marks.push({ at: near, acct, market });
    }
  }
  return { list: [...seen.values()].sort((a, b) => a.at - b.at).map(({ at: n, change }) => ({ at: n, change })), marks };
}

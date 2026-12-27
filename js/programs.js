// Advanced orders, the part that only counts: how a scale order is laid out, when an order over time sends its next
// part and how large, where a chasing order moves to, and where a trailing stop does. The exchange knows
// limit orders and triggers at fixed, signed prices, so whatever moves is signed anew in this page while it is
// open (runner.js, specs/advanced-orders.md). Prices and amounts are whole numbers.

export const TWAP = "twap", CHASE = "chase", TRAIL = "trail";

const RATE = 10000n;
const big = BigInt;
const max = (a, b) => (a > b ? a : b), min = (a, b) => (a < b ? a : b), abs = (x) => (x < 0n ? -x : x);

// ladder lays `qty` out as `n` limit orders from one price to another, the same distance apart. The last one
// is `skew` times as large as the first, and those between grow evenly. Every lot is in one of them.
export function ladder({ from, to, n, qty, skew = 1 }) {
  [from, to, qty] = [big(from), big(to), big(qty)];
  const gaps = big(n - 1), weight = (i) => gaps + big(i) * big(skew - 1);
  let all = 0n;
  for (let i = 0; i < n; i++) all += weight(i);
  const out = [];
  let sum = 0n, was = 0n;
  for (let i = 0; i < n; i++) {
    sum += weight(i);
    const now = (qty * sum) / all;
    out.push({ limit: from + ((to - from) * big(i)) / gaps, qty: now - was });
    was = now;
  }
  return out;
}

// value and average of a ladder's orders
export const value = (orders) => orders.reduce((t, o) => t + o.limit * o.qty, 0n);

export const BETWEEN = 30_000; // the least ms between two parts of an order over time
export const PARTS = 120; // and the most parts it has

// parts says in how many orders `qty` is traded over `minutes`, and how many ms are between them. A part is
// worth at least twice the smallest order the exchange takes (`least`), because sizes may vary.
export function parts({ minutes, qty, price, least }) {
  const time = minutes * 60_000;
  const most = min(big(qty), least ? (big(qty) * big(price)) / (2n * big(least)) : big(qty));
  const n = Math.max(1, Math.min(Math.floor(time / BETWEEN), PARTS, Number(most)));
  return { n, every: Math.floor(time / n) };
}

// due is what an order over time `p` trades at `now`: { i, qty }, `i` counting the parts whose time has come.
// What earlier parts could not trade is made up for, by at most three parts at once, so that a
// break never ends in one big order. `rnd` (0 to 1) varies the size, for those who do not want to be recognised.
export function due(p, now, { rnd = 0.5, price = 0, least = 0 } = {}) {
  const i = Math.min(p.n, Math.floor((now - p.start) / p.every) + 1), rest = big(p.qty) - big(p.done);
  if (i <= p.at || rest <= 0n) return { i, qty: 0n };
  const usual = max(1n, big(p.qty) / big(p.n));
  let qty = (big(p.qty) * big(i)) / big(p.n) - big(p.done);
  if (p.vary && i < p.n) qty = (qty * big(Math.round(80 + rnd * 40))) / 100n;
  qty = max(0n, min(rest, min(qty, 3n * usual)));
  const small = (q) => q > 0n && q * big(price) < big(least);
  if (small(rest - qty)) qty = rest; // nothing is left that would be too small to send
  return { i, qty: small(qty) && !p.reduce && qty < rest ? 0n : qty };
}

// tighter is the better of two worst prices for the trader; 0 is none.
export const tighter = (side, a, b) => (!big(b) ? big(a) : side === 1 ? min(big(a), big(b)) : max(big(a), big(b)));

// chaseTo is where a chasing order belongs: beside the best price that somebody else offers on its side, at most
// `worst`. It only moves towards the other side, so it is never moved away from a trade. `own` is
// the order as it waits now ({ price, left }), null if there is none; the answer is null if there is nobody to follow.
export function chaseTo({ book, side, worst, own }) {
  const levels = (side === 1 ? book?.bids : book?.asks) || [];
  const other = levels.find((l) => big(l.qty) > (own && big(l.price) === big(own.price) ? big(own.left) : 0n));
  if (!other) return own ? big(own.price) : null;
  const to = tighter(side, other.price, worst);
  return own && (side === 1 ? to < big(own.price) : to > big(own.price)) ? big(own.price) : to;
}

// trailTo is where a trailing stop belongs: `dist` (in 1/10,000) from the best price since it began, never further away than it
// was. It moves once that is worth a twentieth of the distance, so that it is not signed anew every second.
export function trailTo({ pos, dist, peak, trig }, mark) {
  const long = pos > 0;
  mark = big(mark);
  const best = peak ? (long ? max(big(peak), mark) : min(big(peak), mark)) : mark;
  const away = max(1n, (best * big(dist)) / RATE), want = max(1n, long ? best - away : best + away);
  const moves = trig ? (long ? want - big(trig) : big(trig) - want) >= max(1n, away / 20n) : true;
  return { peak: best, trig: moves ? want : big(trig) };
}

// average is the price at which `done` lots traded for `cost`, 0n if none did.
export const average = (cost, done) => (big(done) ? big(cost) / big(done) : 0n);
export { abs, big };

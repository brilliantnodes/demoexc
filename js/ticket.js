// What the trading page signs for a market order and for a changed order. The circuit knows only
// limit orders, so a market order is one with a worst price, dropped where it does not match at
// once; and an order in the book cannot be changed, so it is cancelled and a new one is placed.

const WORST_BPS = 100n; // a market order trades at most 1% beyond the best price

// marketOrder works out a market order for `lots` against `book` (GET /v1/book, best price
// first): the worst price it may trade at, and what would fill now, and for how much. null if
// nobody is on the other side.
export function marketOrder(book, side, lots) {
  const levels = (side === 1 ? book?.asks : book?.bids) || [];
  if (!levels.length) return null;
  const best = BigInt(levels[0].price);
  const room = (best * WORST_BPS) / 10000n; // rounded towards the best price
  const limit = side === 1 ? best + room : best - room;
  let filled = 0n, total = 0n;
  for (const l of levels) {
    const price = BigInt(l.price);
    if (side === 1 ? price > limit : price < limit) break;
    const q = min(BigInt(l.qty), BigInt(lots) - filled);
    filled += q;
    total += q * price;
    if (filled === BigInt(lots)) break;
  }
  return { limit, filled, total };
}

const min = (a, b) => (a < b ? a : b);

// worse says whether limit `a` is a worse price than `b` for the trader.
export const worse = (side, a, b) => (side === 1 ? a > b : a < b);

// left is what of order `o` has not traded yet, as this page knows it.
export const left = (o) => o.qty - (o.book ? o.book.filled : (o.fills || []).reduce((s, f) => s + f.qty, 0));

// replacement is the quantity of the new order when the trader asked for `want` lots while
// `before` were left, and `now` were left once the old order was out of the book: what traded in
// between counts towards what they asked for.
export const replacement = (want, before, now) => Math.max(0, want - (before - now));

// needs is what a new spot order of `lots` at `price` takes from the balance (own), and what the
// trader's other `orders` waiting on that side already take (waiting): tUSD with the highest fee
// for a buy, the coin for a sale (`coin` is its market, none for ZCD). A stop order takes nothing before its price is there.
export function needs(orders, { side, lots, price, coin }, { lot, fee, den }) {
  const cost = (q, p) => (side === 1 ? BigInt(q) * BigInt(p) + (BigInt(q) * BigInt(p) * BigInt(fee)) / BigInt(den) : BigInt(q) * BigInt(lot));
  const waiting = orders.filter((o) => !o.fut && o.side === side && (side === 1 || (o.coin || 0) === (coin || 0)) && o.ok && o.rested && !o.cancelled && !o.voided && (o.book ? o.book.state === "resting" : !o.trig));
  return { own: cost(lots, price), waiting: waiting.reduce((t, o) => t + cost(left(o), o.price), 0n) };
}

// covers says whether `balance` pays for both. The operator asks the same when an order comes in
// (specs/operator-v0.6.md) and has the last word.
export function covers(orders, order, balance, rates) {
  const { own, waiting } = needs(orders, order, rates);
  return own + waiting <= BigInt(balance);
}

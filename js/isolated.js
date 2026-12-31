// Isolated margin (specs/web-pockets-coins.md): a position that can lose only the money put behind it. The exchange keeps
// it in a pocket, one of seven accounts beside the trader's own, with the same trading key: account 8 has 9 to 15.
import { fits } from "./margin.js";

export const FAMILY = 8;
const RATE = 10000n;
const max = (a, b) => (a > b ? a : b);
const up = (a, b) => (a + b - 1n) / b;

export const mainOf = (acct) => acct - (acct % FAMILY);
export const placeOf = (acct) => acct % FAMILY;

// pocketsOf lists all seven: what the exchange says of those there are (`list`, GET /v1/futures) and the orders this page
// knows to wait in each. `held` and `waiting` are the margin of its positions and of its orders.
export function pocketsOf(list, waiting = []) {
  return Array.from({ length: FAMILY - 1 }, (_, i) => {
    const pocket = i + 1, k = (list || []).find((x) => placeOf(x.acct) === pocket), m = k?.margin;
    return { pocket, quote: BigInt(k?.quote || 0), free: BigInt(k?.free || 0), back: !!k?.back, equity: BigInt(m ? m.equity : k?.quote || 0), held: BigInt(m?.held || 0), waiting: BigInt(m?.waiting || 0),
      positions: (m?.positions || []).map((p) => ({ market: p.market, pos: BigInt(p.pos) })), orders: waiting.filter((o) => o.pocket === pocket) };
  });
}

// choose is the pocket for a trade of `put` in a market: the one that has a position there or an order for one, else the
// one with the most left in it that this trade takes, else an empty one. null: all are taken.
export function choose(pockets, market, put = 0n) {
  const idle = pockets.filter((p) => fresh(p) && p.quote <= put).sort((a, b) => (a.quote > b.quote ? -1 : a.quote < b.quote ? 1 : a.pocket - b.pocket));
  return pockets.find((p) => p.positions.some((x) => x.market === market)) || pockets.find((p) => p.orders.some((o) => o.fut === market)) || idle[0] || null;
}

// fresh says whether a pocket holds nothing yet but money: what is in it then counts towards the next trade.
export const fresh = (p) => !p.positions.length && !p.orders.length;

// needOf is what an order needs while it waits in the book: its margin at its own price, its fee, and what it would lose at
// once if that price is worse than the one now.
export function needOf(quotes, { market, side, qty, price, fee, den }) {
  const { mark, im } = quotes.get(market), worth = qty * price, off = side === 1 ? price - mark : mark - price;
  return up(worth * im, RATE) + up(worth * fee, den) + max(off, 0n) * qty;
}

// carries says whether pocket p with `add` more in it is enough for an order, also while it waits in the book and if it
// trades at its worst price.
export function carries(p, quotes, order, add) {
  const equity = p.equity + add;
  return fits({ equity, positions: p.positions }, quotes, order) && equity - p.held - p.waiting >= needOf(quotes, order);
}

// send makes a move. The exchange takes only two of an account in a batch, and none beside a withdrawal: then it says
// "soon" and the same move goes through a few seconds later. sign(nonce) gives the request, post(body) its receipt.
export async function send({ nonce, sign, post, wait, tries = 12 }) {
  for (let i = 1; ; i++) {
    const rc = await post(await sign(await nonce()));
    if (rc.ok || !rc.soon || i >= tries) return rc;
    await wait(1500);
  }
}

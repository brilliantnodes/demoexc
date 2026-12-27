// Futures margin as the circuit reckons it (internal/exstate: Pending, IMOK, BelowMM), so the page
// can say before an order is signed what it would do. Quantities are contracts, prices are tUSD
// micro-units per contract, rates are in 1/10,000; everything is BigInt.
//
// An account is { equity, positions: [{ market, pos }] }: all positions share its tUSD. `quotes`
// maps a market id to { mark, im, mm }.

const RATE = 10000n;
const abs = (x) => (x < 0n ? -x : x);

// quotesOf turns the server's market list into that map.
export const quotesOf = (markets) => new Map((markets || []).map((m) => [m.id, { mark: BigInt(m.mark), im: BigInt(m.im), mm: BigInt(m.mm) }]));

export const accountOf = (a) => ({ equity: BigInt(a?.equity || 0), positions: (a?.positions || []).map((p) => ({ market: p.market, pos: BigInt(p.pos) })) });

const posIn = (acct, market) => acct.positions.find((p) => p.market === market)?.pos || 0n;

// need is the margin positions call for, times 10,000. `rate` is "im" or "mm".
const need = (positions, quotes, rate) => positions.reduce((t, p) => t + abs(p.pos) * quotes.get(p.market).mark * quotes.get(p.market)[rate], 0n);

// after is the account once an order for `qty` has traded at `price`, its fee paid.
export function after(acct, quotes, { market, side, qty, price, fee, den }) {
  const d = side === 1 ? qty : -qty;
  const pos = posIn(acct, market) + d;
  const paid = (qty * price * fee + den - 1n) / den;
  return {
    equity: acct.equity + d * (quotes.get(market).mark - price) - paid,
    positions: [...acct.positions.filter((p) => p.market !== market), ...(pos ? [{ market, pos }] : [])],
  };
}

// fits: may the order trade? One that only makes a position smaller always may.
export function fits(acct, quotes, order) {
  const was = posIn(acct, order.market), now = after(acct, quotes, order);
  const pos = posIn(now, order.market);
  if (now.equity < 0n) return false;
  if (abs(pos) <= abs(was) && (pos === 0n || pos > 0n === was > 0n)) return true;
  return now.equity * RATE >= need(now.positions, quotes, "im");
}

// closingPrice is the price of `market` at which the account falls below maintenance margin and
// the exchange starts closing positions, all other prices staying as they are. null if no price
// does that (a long that is fully paid for).
export function closingPrice(acct, quotes, market) {
  const pos = posIn(acct, market);
  if (!pos) return null;
  const { mark, mm } = quotes.get(market);
  const others = need(acct.positions.filter((p) => p.market !== market), quotes, "mm");
  // equity + pos * (P - mark) = (others + |pos| * P * mm) / 10,000
  const num = others + (pos * mark - acct.equity) * RATE;
  const div = pos * RATE - abs(pos) * mm;
  const p = num / div; // both negative for a short
  return p > 0n ? p : null;
}

// level is the account's equity as a share of its positions' value, in 1/10,000 (null: none open).
// The exchange starts closing when it falls below the maintenance rate.
export function level(acct, quotes) {
  const value = acct.positions.reduce((t, p) => t + abs(p.pos) * quotes.get(p.market).mark, 0n);
  return value ? (acct.equity * RATE) / value : null;
}

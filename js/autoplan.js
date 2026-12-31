// Automatic trading, the part that only counts: when a regular purchase is due and how much it buys, and how a grid is laid
// out and turns. autorun.js runs both, automatic.js shows them, specs/automatic-trading.md says how they behave.
// Prices and amounts are whole numbers.

export const REGULAR = "regular", GRID = "grid";
const big = BigInt, min = (a, b) => (a < b ? a : b);

// ---------------------------------------------------------------- regular purchases

export const LATE = 10 * 60_000; // ms after its time at which a purchase still counts as on time, and for which it is tried
const HOUR = 3_600_000, DAYS = { day: 1, week: 7, twoweeks: 14 };

// nth is the time of purchase `i`, 0 for the first. Days, weeks and months go by the trader's own clock: 9 o'clock stays
// 9 o'clock when summer time begins. A month without that day takes its last one.
export function nth(start, every, i) {
  if (every === "hour") return start + i * HOUR;
  const d = new Date(start);
  if (every !== "month") { d.setDate(d.getDate() + i * DAYS[every]); return d.getTime(); }
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + i);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}

// dueBy is the number of the last purchase whose time has come by `now`, -1 for none.
export function dueBy({ start, every }, now) {
  if (now < start) return -1;
  const longest = every === "hour" ? HOUR : (every === "month" ? 31 : DAYS[every]) * 24 * HOUR + HOUR;
  let i = Math.floor((now - start) / longest);
  while (nth(start, every, i + 1) <= now) i++;
  return i;
}

// nextOf is the time of the next purchase of a plan that runs, and hurry says whether it needs the page within the hour.
export const nextOf = (p) => nth(p.start, p.every, p.k + 1);
export const hurry = (p, now) => !!p.pending || !!p.want || nextOf(p) - now < HOUR;

// withFee is what `value` costs with the fee, rounded up.
export const withFee = (value, fee, den) => big(value) + (big(value) * big(fee) + big(den) - 1n) / big(den);

// afford is the order that spends `money` now, the fee counted: as much as it pays for among the offers within 1% of the best
// one and up to `most` (0: any price). Its limit is the last price it needs, so it never costs more than `money`, whatever
// moves meanwhile. null: nobody sells. { dear: true }: the best price is above `most`.
export function afford({ book, money, most = 0, fee, den }) {
  const asks = book?.asks || [];
  if (!asks.length) return null;
  const best = big(asks[0].price), top = best + best / 100n, cap = big(most) ? min(top, big(most)) : top;
  if (best > cap) return { dear: true };
  const pay = (big(money) * big(den)) / (big(den) + big(fee));
  let there = 0n, out = { qty: 0n, limit: best };
  for (const l of asks) {
    const price = big(l.price);
    if (price > cap) break;
    there += big(l.qty);
    const qty = min(there, pay / price);
    if (qty > out.qty) out = { qty, limit: price };
    if (pay / price <= there) break;
  }
  return out;
}

// ---------------------------------------------------------------- grid

export const STEPS = { least: 2, most: 40 };

// line is price `i` of the grid, 0 for the lowest and `n` for the highest.
export const line = ({ low, high, n }, i) => big(low) + ((big(high) - big(low)) * big(i)) / big(n);

// layout says what a grid for `money` begins with at the best offer `ask`, or { bad } why there can be none.
// Each step buys at its lower line and sells at its upper one. A step whose lower line is below the offer waits to buy. The
// others, `hold` of them, begin with coins: bought at once (`first`), or the trader's `own`.
//   qty     lots of each order           buys   how many wait to buy at first
//   cash    the most tUSD it needs, fees counted       earns  what the step that earns least and the one that earns most
//                                                            bring each time, after both maker fees
export function layout({ low, high, n, money, ask, own = false, maker, taker, den, least = 0 }) {
  const g = { low: big(low), high: big(high), n }, at = (i) => line(g, i), offer = big(ask);
  if (g.high - g.low < big(n)) return { bad: "near" };
  if (offer <= g.low || offer >= g.high) return { bad: "outside" };
  let buys = 0, sum = 0n;
  while (buys < n && at(buys) < offer) sum += at(buys++);
  const hold = n - buys, worst = offer + offer / 100n, each = big(hold);
  const qty = ((big(money) * big(den)) / (big(den) + big(taker))) / (sum + each * (own ? offer : worst));
  const gain = (i) => qty * (at(i + 1) - at(i)) - (qty * (at(i + 1) + at(i)) * big(maker)) / big(den);
  let earns = null;
  for (let i = 0; i < n; i++) { const e = gain(i); earns = earns ? [min(earns[0], e), e > earns[1] ? e : earns[1]] : [e, e]; }
  const out = { qty, buys, hold, coins: qty * each, worst, earns, cash: withFee(qty * (sum + (own ? 0n : each * worst)), taker, den), least: qty * at(0) };
  if (qty && earns[0] <= 0n) return { ...out, bad: "fees" };
  if (!qty || out.least < big(least)) return { ...out, bad: "small" };
  return out;
}

// swap settles inside the grid what its own orders cannot trade with each other: a step that would sell at the very price at
// which the next one would buy hands its coins over. That happens when the price fell and rose again while the page was closed.
// `free(cell)` says whether a step has no order out. Returns the steps that sold, in turn: { i, cost, sum }.
export function swap(g, cells, free) {
  const sold = [];
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < cells.length - 1; i++) {
      const a = cells[i], b = cells[i + 1];
      if (!a.sell || b.sell || !free(a) || !free(b) || a.qty !== b.qty) continue;
      const sum = Number(line(g, i + 1)) * a.qty;
      sold.push({ i, cost: a.cost, sum });
      Object.assign(a, { sell: false, cost: 0 });
      Object.assign(b, { sell: true, cost: sum });
      again = true;
    }
  }
  return sold;
}

// clash says whether an order at `price` would meet one of the grid's own `others` ({ sell, price }).
export const clash = (sell, price, others) => others.some((o) => o.sell !== sell && (sell ? o.price >= price : o.price <= price));

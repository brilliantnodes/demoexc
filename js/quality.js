// How close an account's trades came to the fair price (specs/trade-quality.md): the counting behind the page Trade
// quality. The fair price is the middle between the best offers to buy and to sell just before an order arrived.
// Amounts are whole numbers of the dollar token's smallest unit. A cost above 0 is worse for the trader, below 0 better.
import { units } from "./report.js";

const near = (a, b) => (a < 0n ? -((-a * 2n + b) / (b * 2n)) : (a * 2n + b) / (b * 2n)); // to the nearest

// judge puts the operator's rows (operator/quality.Trade, newest first) together, one for each order. `cfg` is the page's
// settings, `priceOf` the market whose signed price is ZCD's. An order without a fair price has fair: null.
export function judge(trades, cfg, priceOf = 0) {
  const markets = [...(cfg.futures || []), ...Object.values(cfg.stopBy || {})];
  const unitsOf = (m) => units(m, cfg.assets, markets, cfg.coins || []);
  if (!markets.some((m) => m.id === priceOf)) priceOf = 0; // the page does not know its units
  const by = new Map();
  for (const t of trades) {
    const u = unitsOf(t.market), qty = BigInt(t.qty), quote = BigInt(t.quote), sign = t.buy ? 1n : -1n, m = t.met || null;
    let o = by.get(t.seq);
    if (!o) {
      by.set(t.seq, o = { seq: t.seq, acct: t.acct, market: t.market, name: u.name, sym: u.sym, dec: u.dec, buy: !!t.buy, met: m, last: t.time, at: t.time * 1000, qty: 0n, value: 0n, fee: 0n, limit: u.price(t.limit, 1),
        batches: [], took: 0n, fair: m?.bid && m.ask ? { price: u.price(BigInt(m.bid) + BigInt(m.ask), 2), bid: u.price(m.bid, 1), ask: u.price(m.ask, 1), cost2: 0n, value2: 0n, gap2: 0n } : null, signed: null });
    }
    o.at = m ? m.at : Math.min(o.at, t.time * 1000);
    o.qty += u.qty(qty);
    o.value += quote;
    o.fee += BigInt(t.fee);
    if (t.took) o.took += u.qty(qty);
    if (o.fair) { // counted twice over, so that the middle has no half
      const mid2 = BigInt(m.bid) + BigInt(m.ask);
      o.fair.cost2 += sign * (2n * quote - qty * mid2);
      o.fair.value2 += qty * mid2;
      o.fair.gap2 += qty * (BigInt(m.ask) - BigInt(m.bid));
    }
    const from = t.market || priceOf, mark = t.mark && from ? unitsOf(from).price(t.mark, 1) : null;
    if (!o.batches.includes(t.batch)) o.batches.push(t.batch);
    if (mark !== null) {
      const value = near(u.qty(qty) * mark, 10n ** BigInt(u.dec));
      o.signed ||= { cost: 0n, value: 0n, qty: 0n };
      o.signed.qty += u.qty(qty);
      o.signed.cost += sign * (quote - value);
      o.signed.value += value;
    }
  }
  return [...by.values()].map((o) => ({ ...o, price: near(o.value * 10n ** BigInt(o.dec), o.qty),
    fair: o.fair && { price: o.fair.price, bid: o.fair.bid, ask: o.fair.ask, cost: near(o.fair.cost2, 2n), value: near(o.fair.value2, 2n), gap: near(o.fair.gap2, 2n) },
    signed: o.signed && { price: near(o.signed.value * 10n ** BigInt(o.dec), o.signed.qty), cost: o.signed.cost, value: o.signed.value },
    how: o.met?.trig ? "stop" : o.took === o.qty ? "once" : o.took === 0n ? "waited" : "both" })).sort((a, b) => b.at - a.at || b.seq - a.seq);
}

// total adds up what orders cost against one of the two prices ("fair", "signed"), those that have it. null: none has.
export function total(orders, price) {
  const with_ = orders.filter((o) => o[price]);
  if (!with_.length) return null;
  return with_.reduce((s, o) => ({ cost: s.cost + o[price].cost, value: s.value + o[price].value, orders: s.orders + 1 }), { cost: 0n, value: 0n, orders: 0 });
}

// share is a cost as a part of the value, in thousandths of a percent.
export const share = ({ cost, value }) => (value > 0n ? near(cost * 100_000n, value) : 0n);

// verdict says that in words.
export function verdict(x) {
  const n = share(x), a = n < 0n ? -n : n;
  if (n === 0n) return "0%";
  const pct = `${a / 1000n}.${String(a % 1000n).padStart(3, "0")}`.replace(/0$/, "");
  return n > 0n ? `${pct}% worse` : `${pct}% better`;
}

// seenBy is what this browser noted of the book when it sent the order, in the page's prices, null if it did not.
export function seenBy(receipts, o, cfg) {
  const s = receipts.find((r) => r.seq === o.seq)?.seen;
  if (!s?.bid || !s.ask) return null;
  const u = units(o.market, cfg.assets, cfg.futures || [], cfg.coins || []);
  return { at: s.at, bid: u.price(s.bid, 1), ask: u.price(s.ask, 1), same: !!o.met && s.bid === o.met.bid && s.ask === o.met.ask };
}

// What an account traded, in the words of the page and of the file that people take with them.
import * as fmt from "./format.js";
import { status } from "./holdings.js";
import { placeOf } from "./isolated.js";
import { count, head, num, time } from "./xlsx.js";

const KINDS = {
  "": "Your order", margin: "Closed by the exchange: too little margin", backstop: "Closed by the exchange: out of money",
  deleverage: "Reduced by the exchange: the other side ran out of money", delisted: "Settled: the market was closed", exit: "Closed for your exit",
};

const div = (a, b) => (a < 0n ? -((-a * 2n + b) / (b * 2n)) : (a * 2n + b) / (b * 2n)); // to the nearest

// units says how the amounts of market `id` read: of ZCD (0) and of the other `coins` in the coin itself, else of the
// futures market.
export function units(id, assets, markets, coins = []) {
  const zcd = id === 0, coin = coins.find((x) => x.id === id), m = coin || markets.find((x) => x.id === id);
  const dec = zcd ? assets.base.decimals : m?.amountDecimals ?? 0;
  const scale = zcd ? BigInt(assets.spotLot || 1) : 1n;
  return {
    spot: zcd || !!coin,
    name: zcd ? `${assets.base.symbol} spot` : coin ? `${coin.symbol} spot` : `${m?.symbol ?? `Market ${id}`} futures`, sym: zcd ? assets.base.symbol : m?.symbol ?? "", dec,
    qty: (q) => BigInt(q) * scale,
    per: 10n ** BigInt(dec) / scale, // lots in one whole coin
    // price is the average of `quote` for `q`, in the dollar token's smallest unit for one whole coin.
    price: (quote, q) => div(BigInt(quote) * 10n ** BigInt(dec), BigInt(q) * scale),
  };
}

// trade puts one of the operator's rows (operator/pnl.Trade) in words and whole numbers.
export function trade(t, assets, markets, coins) {
  const u = units(t.market, assets, markets, coins), closed = t.closed || 0;
  return { at: t.time, batch: t.batch, market: u.name, sym: u.sym, dec: u.dec, buy: !!t.buy, qty: u.qty(t.qty), closed: u.qty(closed),
    price: u.price(t.quote, t.qty), value: BigInt(t.quote), fee: BigInt(t.fee), kind: KINDS[t.kind || ""] || t.kind, isolated: !!t.acct && placeOf(t.acct) > 0,
    side: u.spot ? (t.buy ? "Bought" : "Sold") : closed === 0 ? (t.buy ? "Opened long" : "Opened short") :
      `Closed ${t.buy ? "short" : "long"}${closed < t.qty ? `, opened ${t.buy ? "long" : "short"}` : ""}`,
    gain: closed ? BigInt(t.gain || 0) : null, entry: closed ? u.price(t.opened, closed) : null };
}

const plain = (v, dec) => num(fmt.fromUnits(v, dec, 0).replace(/,/g, ""));

// tradesSheet lists trades (rows of trade()), oldest first.
export function tradesSheet(rows, assets, about) {
  const q = assets.quote.symbol, d = assets.quote.decimals;
  const sums = rows.reduce((s, r) => ({ fee: s.fee + r.fee, gain: s.gain + (r.gain ?? 0n) }), { fee: 0n, gain: 0n });
  return { name: "Trades", widths: [20, 14, 22, 16, 8, 16, 18, 14, 18, 18, 20, 40, 10], freeze: about.length + 2, rows: [
    ...about.map((a) => [a]), [],
    ["Time", "Market", "What", "Amount", "Coin", `Price (${q})`, `Value (${q})`, `Fee (${q})`, "Amount closed", `Average entry (${q})`, `Gain or loss (${q})`, "Reason", "Batch"].map(head),
    ...rows.map((r) => [time(r.at), r.isolated ? `${r.market}, isolated` : r.market, r.side, plain(r.qty, r.dec), r.sym, plain(r.price, d), plain(r.value, d), plain(r.fee, d),
      r.gain === null ? null : plain(r.closed, r.dec), r.gain === null ? null : plain(r.entry, d), r.gain === null ? null : plain(r.gain, d), r.kind, count(r.batch)]),
    ...(rows.length ? [[head("Total"), null, null, null, null, null, null, plain(sums.fee, d), null, null, plain(sums.gain, d)]] : [["No trades in this period."]]),
  ] };
}

// movesSheet lists deposits and withdrawals (rows of movements()), oldest first. `assets` is coins.js assetsOf.
export function movesSheet(rows, assets, about, when) {
  const assetOf = (asset) => assets.find((c) => c.asset === asset) || { symbol: `coin ${asset - 1}`, decimals: 0 };
  return { name: "Deposits and withdrawals", widths: [20, 14, 18, 8, 32, 60, 10], freeze: about.length + 2, rows: [
    ...about.map((a) => [a]), [],
    ["Time", "Type", "Amount", "Coin", "Status", "Note", "Batch"].map(head),
    ...rows.map((m) => {
      const s = status(m, when);
      return [m.at ? time(m.at) : null, { deposit: "Deposit", exit: "Exit" }[m.kind] || "Withdrawal", plain(m.kind === "deposit" ? m.amount : -m.amount, assetOf(m.asset).decimals), assetOf(m.asset).symbol, s.result, s.note, m.batch ? count(m.batch) : null];
    }),
    ...(rows.length ? [] : [["No deposits or withdrawals in this period."]]),
  ] };
}

// period turns two dates of the page's date fields ("2026-12-01") into seconds, whole days on this computer's clock.
// It returns null if they are not dates or the wrong way round.
export function period(from, to) {
  const day = (s, add) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || "");
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + add).getTime() / 1000 : NaN;
  };
  const a = day(from, 0), b = day(to, 1) - 1;
  return a >= 0 && b > a ? { from: a, to: b } : null;
}

// dateText is a day as a date field has it.
export const dateText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

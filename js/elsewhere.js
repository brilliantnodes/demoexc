// Orders placed from another browser or device. The page keeps the orders it sent in this browser;
// the operator lists what the account has waiting to whoever signs with its trading key
// (specs/operator-v0.8.md). This puts the two together.

import { marketOf } from "./coins.js";
import { endOf } from "./enddate.js";
import { placeOf } from "./isolated.js";

const KEEP = 50;
const PARTS = 10; // finished ones of advanced orders (runner.js): one of those sends up to 120
const SKEW = 60; // seconds this page's clock may be off before it signs with the operator's

// adopt adds the waiting orders this browser does not know to `orders`, in the order they were
// placed, and returns the ones it added. name(market) is what an order there carries (coins.js named).
export function adopt(orders, listed, name = (market) => (market ? { fut: market } : {})) {
  const added = [];
  for (const w of listed || []) {
    // Numbers start afresh when an operator does, so only the latest run of rising ones counts.
    let i = orders.length, next = Infinity, known = false;
    while (i > 0) {
      const o = orders[i - 1];
      if (o.ok || o.voided) {
        if (o.seq >= next) break;
        if (o.seq === w.seq) { known = same(o, w); break; }
        if (o.seq < w.seq) break;
        next = o.seq;
      }
      i--;
    }
    if (known) continue;
    const o = { seq: w.seq, ok: true, rested: true, side: w.side, price: w.limit, qty: w.qty, batch: w.batch, elsewhere: true,
      book: { state: w.held ? "held" : "resting", filled: w.filled }, ...name(w.market), ...(placeOf(w.acct || 0) ? { pocket: placeOf(w.acct) } : {}),
      ...(w.trig ? { trig: w.trig, below: !!w.below, ...(w.trigMkt ? { trigMkt: w.trigMkt } : {}) } : {}), ...(w.reduce ? { reduce: true } : {}), ...(endOf(w.expiry) ? { until: endOf(w.expiry) } : {}) };
    orders.splice(i, 0, o);
    added.push(o);
  }
  return added;
}

const same = (o, w) => o.side === w.side && o.price === w.limit && o.qty === w.qty && marketOf(o) === w.market && (o.pocket || 0) === placeOf(w.acct || 0);

// keep is what the browser stores: the last orders, and every older one that may still trade.
export function keep(orders) {
  const parts = orders.filter((o) => o.by && !waits(o)), drop = new Set(parts.slice(0, -PARTS));
  orders = orders.filter((o) => !drop.has(o));
  const from = orders.length - KEEP;
  return orders.filter((o, i) => i >= from || waits(o));
}
const waits = (o) => o.ok && o.rested && !o.cancelled && !o.final && (!o.book || o.book.state === "resting" || o.book.state === "held");

// ask fetches the list. sign(time) gives the signature, send(body) the operator's answer, `time`
// is this device's clock in Unix seconds. A clock that is off is corrected once with the operator's.
export async function ask(acct, time, sign, send) {
  let out;
  for (const t of [time, null]) {
    const at = t === null ? out.now : t;
    out = await send({ acct, time: at, sig: await sign(at) });
    if (out.ok) return out.orders;
    if (!out.now || Math.abs(out.now - at) < SKEW) break;
  }
  throw new Error(out.reason || "the operator did not list the waiting orders");
}

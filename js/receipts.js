// What the operator says after the fact about orders it had accepted: GET /v1/voided
// (specs/operator.md, v0.2 section 4 and v0.4). Orders live in this browser's storage as their
// first receipt; these functions bring them up to date and put the result in words.

import { words } from "./reasons.js";

const sum = (fills) => (fills || []).reduce((s, f) => s + f.qty, 0);

const same = (a, b) => {
  a = a || []; b = b || [];
  return a.length === b.length && a.every((f, i) => f.maker === b[i].maker && f.qty === b[i].qty && f.price === b[i].price);
};

// applyReceipts updates `orders` (oldest first) in place and returns the ones that have news.
//
// The list holds every account's receipts, by event number only, and an operator that starts
// afresh counts from the beginning again. So an order is matched only if its number is still
// below every later order's, and if one of the receipts names the very fills this browser was
// told of (`was`). Reading the same list again changes nothing.
export function applyReceipts(orders, receipts) {
  const by = new Map();
  for (const r of receipts || []) by.set(r.seq, [...(by.get(r.seq) || []), r]);
  const news = [];
  let next = Infinity;
  for (let i = orders.length - 1; i >= 0; i--) {
    const o = orders[i];
    if ((!o.ok && !o.voided) || o.seq >= next) continue;
    next = o.seq;
    if (o.voided) continue; // a voided order never comes back
    let told = false;
    const rs = by.get(o.seq) || [];
    const last = rs[rs.length - 1];
    if (last && rs.some((r) => same(r.was, o.fills)) && (last.voided || !same(last.fills, o.fills))) {
      if (o.told === undefined) o.told = o.fills || [];
      Object.assign(o, { ok: !!last.ok, voided: !!last.voided, fills: last.fills || [], rested: !!last.rested,
        batch: last.batch || o.batch, why: last.reason || "" });
      told = true;
    }
    const c = o.cancelled && o.cancelSeq !== undefined && (by.get(o.cancelSeq) || []).find((r) => r.voided);
    if (c) {
      o.cancelled = false;
      o.cancelUndone = c.reason || "the order was no longer in the book";
      told = told || !o.voided;
    }
    if (told) news.unshift(o);
  }
  return news;
}

// describe puts an order's state in words: the result, and a note if it is not what the trader
// was first told. `amt` shows a quantity, `sym` is the coin it counts.
export function describe(o, amt, sym = "ZCD") {
  const now = sum(o.fills), before = sum(o.told);
  const changed = o.told !== undefined && !same(o.told, o.fills);
  let result = !o.rested ? "Dropped" : o.trig ? "Waits for its price" : "In the book";
  if (o.voided) result = "Voided";
  else if (!o.ok) result = `Refused: ${words(o.reason, o, sym)}`;
  else if (o.cancelled) result = "Cancelled";
  else if (o.cancelUndone) result = "Cancel undone";
  else if (now && now >= o.qty) result = "Filled";
  else if (now) result = `Part filled (${amt(now)})`;
  else if (changed && !o.rested) result = "No longer filled";

  let note = "";
  if (o.voided) {
    // The operator adds, for programs, that the order's number stays used (Receipt.Kept).
    const why = words((o.why || "").split("; kept without fills")[0], o, sym);
    note = `The operator undid this order before it settled${why ? ` (${why})` : ""}.` +
      (before ? ` The ${amt(before)} ${sym} shown as filled before did not trade.` : "") + " Place a new order if you still want it.";
  } else if (changed && now === before) {
    note = "Matched again before it settled: the same amount against other orders, at your price or better.";
  } else if (changed) {
    note = `${amt(before)} ${sym} had filled, now ${now ? `${amt(now)} ${sym} has` : "none has"}: a trade was undone before it settled.`;
  }
  if (o.cancelUndone && !o.voided && !o.cancelled) note = [note, `Your cancel did not take effect: ${o.cancelUndone}.`].filter(Boolean).join(" ");
  return { result, note };
}

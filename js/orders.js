// What became of orders that waited in the book: GET /v1/orders?seq=... (specs/operator-v0.5.md).
// An order's first receipt says only what it traded on arrival; receipts.js adds what a rebuild
// changed about that, and this adds what traded, or ended, while it waited.
import { EXPIRED } from "./enddate.js";
import { words } from "./reasons.js";
import { describe as describeReceipt } from "./receipts.js";

const sum = (fills) => (fills || []).reduce((s, f) => s + f.qty, 0);
const total = (o) => (o.book ? o.book.filled : sum(o.fills));
const BY_OWNER = "cancelled by its owner";
const WITH_ORDER = "the order it was for is gone"; // a stop whose order never opened a position
const EXPECTED = [BY_OWNER, WITH_ORDER]; // the trader took that one back, so this is no news

// waiting lists the orders to ask about: accepted, rested, and not yet settled for good. Numbers
// from before an operator started counting afresh are left out, as in receipts.js.
export function waiting(orders) {
  const out = [];
  let next = Infinity;
  for (let i = orders.length - 1; i >= 0; i--) {
    const o = orders[i];
    if ((!o.ok && !o.voided) || o.seq >= next) continue;
    next = o.seq;
    if (o.ok && o.rested && !o.final) out.unshift(o);
  }
  return out;
}

// applyStates puts the operator's answer about `asked` (order numbers) into `orders` and returns
// what to tell the trader: { o, good }. `settled` is the last settled batch as known before the
// question was sent: an order that left the book by then is not asked about again.
export function applyStates(orders, states, asked, settled) {
  const by = new Map((states || []).map((s) => [s.seq, s]));
  const news = [];
  for (const o of waiting(orders)) {
    if (!asked.includes(o.seq)) continue; // placed meanwhile
    const s = by.get(o.seq);
    const before = total(o), was = o.book?.state;
    // Another quantity under this number is somebody else's order.
    o.book = s && s.qty === o.qty ? { state: s.state, filled: s.filled, batch: s.batch, reason: s.reason } :
      { state: "unknown", filled: before };
    o.peak = Math.max(o.peak || 0, before, o.book.filled);
    if (o.book.batch && o.book.batch <= settled) o.final = true;
    if (o.book.filled !== before) news.push({ o, good: o.book.filled > before });
    else if (o.book.state === "ended" && was !== "ended" && !o.cancelled && !EXPECTED.includes(o.book.reason)) news.push({ o, good: false, ended: byDate(o) });
  }
  return news;
}

// byDate: the order ended because the date came that its owner had chosen, which is nothing to be alarmed about.
const byDate = (o) => !!o.until && o.book?.state === "ended" && o.book.reason === EXPIRED;

// describe is the order in words: result, note (if something needs explaining), whether it is
// still open (can be cancelled), and the batch to show. `amt` shows a quantity, `sym` is the coin it counts.
export function describe(o, amt, sym = "ZCD") {
  const r = describeReceipt(o, amt, sym);
  const now = total(o);
  if (o.voided || !o.ok || !o.book) return { ...r, batch: o.batch, open: !!(o.ok && o.rested && !o.cancelled && now < o.qty) };
  const { state, reason } = o.book;
  const part = `Part filled (${amt(now)})`;
  const notes = [];
  let result;
  if (now >= o.qty) result = "Filled";
  else if (o.cancelled || (state === "ended" && reason === BY_OWNER)) result = now ? `Cancelled, ${amt(now)} filled` : "Cancelled";
  else if (state === "held") result = now ? `${part}, the rest waits for its price` : "Waits for its price";
  else if (state === "resting") result = now ? `${part}, the rest is in the book` : "In the book";
  else if (state === "ended" && reason === WITH_ORDER) result = now ? part : "Cancelled with its order";
  else if (byDate(o)) result = now ? `${part}, then its date came` : "Its date came, nothing traded";
  else if (state === "ended") {
    result = now ? part : "Removed, nothing traded";
    notes.push(`${now ? "The rest" : "It"} was removed from the book: ${words(reason, o, sym)}.`);
  } else {
    result = now ? part : "No longer in the book";
    notes.push("The operator has no record of this order any more. Your balances show what traded.");
  }
  const peak = Math.max(o.peak || 0, sum(o.told));
  if (now < peak) notes.unshift(`${amt(peak)} ${sym} had filled, now ${now ? `${amt(now)} ${sym} has` : "none has"}: a trade was undone before it settled.`);
  if (o.cancelUndone && !o.cancelled) notes.push(`Your cancel did not take effect: ${o.cancelUndone}.`);
  return { result, note: notes.join(" "), batch: o.book.batch || o.batch, open: (state === "resting" || state === "held") && !o.cancelled };
}

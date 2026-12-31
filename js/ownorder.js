// Nobody trades with themselves: an order stops at the first order of its own account, isolated or not, that it
// meets in the book, and what is left of it is dropped, also if others wait behind that one.
// The operator's receipt does not say so.
import { marketOf } from "./coins.js";

// A stop is in nobody's way until its price is reached.
const open = (o) => o.ok && o.rested && !o.cancelled && !o.voided && (o.book ? o.book.state === "resting" : !o.trig);

// ownInTheWay is the trader's own waiting order that `order` ({ side, limit, fut, coin }) meets first,
// or undefined.
export function ownInTheWay(orders, order) {
  const { side, limit } = order;
  const meets = orders.filter((o) => open(o) && marketOf(o) === marketOf(order) && o.side !== side && (side === 1 ? o.price <= limit : o.price >= limit));
  return meets.sort((a, b) => (side === 1 ? a.price - b.price : b.price - a.price) || a.seq - b.seq)[0];
}

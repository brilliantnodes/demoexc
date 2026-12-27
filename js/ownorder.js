// Nobody trades with themselves: an order stops at the first order of its own account that it
// meets in the book, and what is left of it is dropped, also if others wait behind that one.
// The operator's receipt does not say so.

// A stop is in nobody's way until its price is reached.
const open = (o) => o.ok && o.rested && !o.cancelled && !o.voided && (o.book ? o.book.state === "resting" : !o.trig);

// ownInTheWay is the trader's own waiting order that `order` ({ side, limit, fut }) meets first,
// or undefined.
export function ownInTheWay(orders, { side, limit, fut }) {
  const meets = orders.filter((o) => open(o) && (o.fut || 0) === (fut || 0) && o.side !== side && (side === 1 ? o.price <= limit : o.price >= limit));
  return meets.sort((a, b) => (side === 1 ? a.price - b.price : b.price - a.price) || a.seq - b.seq)[0];
}

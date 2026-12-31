// Stop-loss and take-profit: orders that wait until the price now of a futures market reaches
// theirs, and then only make a position smaller. The trigger is signed with the order and proven with
// the trade (specs/operator-v0.11.md), so the operator cannot sell a trader out before it.

export const LOSS = "loss", PROFIT = "profit";

// How far beyond its trigger price an order may still trade. A stop-loss has to find a buyer in a
// falling market, a take-profit is in no hurry.
const ROOM = { [LOSS]: 500n, [PROFIT]: 100n };

// falls says whether the price has to fall to reach the trigger.
const falls = (pos, kind) => (pos > 0n) === (kind === LOSS);

// stopOrder is the order that closes `qty` of position `pos` once the price is at `trig`.
export function stopOrder({ pos, kind, trig, qty, fut, pocket }) {
  pos = BigInt(pos);
  const side = pos > 0n ? 0 : 1;
  const room = (BigInt(trig) * ROOM[kind]) / 10000n;
  const limit = side === 0 ? BigInt(trig) - room : BigInt(trig) + room;
  return { fut, side, limit: limit > 0n ? limit : 1n, qty: BigInt(qty), rest: true, reduce: true, trig: BigInt(trig), below: falls(pos, kind), ...(pocket ? { pocket } : {}) };
}

// wrong says what is the matter with a trigger price, "" if nothing is. `mark` is the price now, or the one at
// which the position is to be opened (`from` names it), `ends` the price at which the exchange would close
// the position itself (0n: none).
export function wrong({ pos, kind, trig, mark, ends = 0n, from = "the price now" }) {
  pos = BigInt(pos);
  const down = falls(pos, kind), name = kind === LOSS ? "stop-loss" : "take-profit";
  if (down ? trig >= mark : trig <= mark) return `The ${name} of a ${pos > 0n ? "long" : "short"} has to be ${down ? "below" : "above"} ${from}.`;
  if (kind === LOSS && ends > 0n && (pos > 0n ? trig <= ends : trig >= ends)) return "The exchange would close the position before the price gets there. Choose a price nearer to the price now, or add money.";
  return "";
}

const open = (o) => !!o.trig && o.ok && !o.cancelled && !o.voided && (!o.book || o.book.state === "held" || o.book.state === "resting");

// kindOf says which of the two an order is.
export const kindOf = (o) => ((o.side === 0) === !!o.below ? LOSS : PROFIT);

// stopsOf are the trader's waiting stops for a position in `market` (an isolated one: in its pocket), those next to trade first.
export function stopsOf(orders, market, pos, pocket = 0) {
  const side = pos > 0 ? 0 : 1;
  return orders.filter((o) => open(o) && o.fut === market && (o.pocket || 0) === pocket && o.side === side && o.reduce)
    .map((o) => ({ o, kind: kindOf(o) }))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === LOSS ? -1 : 1) || (a.o.below ? b.o.trig - a.o.trig : a.o.trig - b.o.trig));
}

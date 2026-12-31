// Orders that wait for a price: they stay off the book until the price now, which the price signers sign, reaches
// their trigger, and trade then, at any price up to a worst one or at the trader's own limit. Opening
// a position this way is for a trader who waits for the price to break out of a range, or to come back
// to it. The stops of an open position are in stops.js.

// How far beyond its trigger an order may still trade, in 1/10,000. One that cuts a loss has to find
// somebody in a market that moves against it, and a coin's book has wider gaps than a future's.
const ROOM = 100n, COIN_ROOM = 200n, LOSS_ROOM = 500n;

// triggerOrder is that order. `mark` is the price now: it says from which side the price has to come.
// `limit` is the trader's own worst price, 0n for one the trigger gives. null: the price is there already. A coin's sale
// below the price now cuts a loss too. For a coin whose price is signed in other units, `own` is the trigger in the coin's.
export function triggerOrder({ side, qty, trig, mark, limit = 0n, reduce = false, coin = false, own = trig, fut }) {
  if (trig === mark) return null;
  const below = trig < mark;
  const loss = coin ? side === 0 && below : reduce && (side === 0) === below;
  const room = (own * (loss ? LOSS_ROOM : coin ? COIN_ROOM : ROOM)) / 10000n;
  const worst = limit || (side === 1 ? own + room : own > room ? own - room : 1n);
  // What is left at the trader's own price waits in the book. So does an order that closes a position or cuts a loss.
  return { fut, side, qty, limit: worst, trig, below, reduce, rest: reduce || loss || !!limit };
}

// atPrice is the account and the quotes as they will be once the price of `market` is `mark`.
export function atPrice(acct, quotes, market, mark) {
  const q = quotes.get(market), pos = acct.positions.find((p) => p.market === market)?.pos || 0n;
  return { acct: { ...acct, equity: acct.equity + pos * (mark - q.mark) }, quotes: new Map([...quotes, [market, { ...q, mark }]]) };
}

// lostStops are the stops of a position to come that have to be placed again after its order was
// changed: the operator drops them together with the old order. `states` is its answer about them,
// `was` what was left of the old order, `now` the new one's quantity, `pos` the open position.
export function lostStops(stops, states, { was, now, pos }) {
  const by = new Map(states.map((s) => [s.seq, s]));
  return stops.filter(({ o }) => by.get(o.seq)?.state === "ended").map(({ o, kind }) => {
    const left = o.qty - by.get(o.seq).filled;
    return { kind, trig: BigInt(o.trig), qty: left === was ? now : Math.min(left, now + Math.abs(pos)) };
  }).filter((s) => s.qty > 0);
}

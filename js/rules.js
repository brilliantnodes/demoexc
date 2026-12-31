// "If this, then that" orders (specs/if-then-orders.md): the page watches prices and the account's margin, and once they are
// as the trader said it sends one market order: it makes a position smaller, buys or sells. A rule is one of the orders
// at work in this page (runner.js): kept in this browser, run by one tab, and nobody watches while no page is open.
//
// A rule acts once. It never acts because of something that was true while nobody watched, and never trades more than was asked.
import { big, tighter } from "./programs.js";
import { marketOrder, worse } from "./ticket.js";

export const RULE = "rule";
export const PRICE = "price", MOVE = "move", MARGIN = "margin"; // what a rule can wait for
export const MOST = 4; // conditions in a rule
export const AWAY = 10 * 60_000; // ms without a look after which a rule does not act by itself
const LOOKS = 2; // a rule acts when it was true this many times in a row: a batch that is built again can change an account for a moment
const TRY = 5 * 60_000; // ms for which it looks for somebody to trade with, and for which one step after the other may fail
const SLOTS = 60; // a span of time is kept as so many prices at most
const EXPIRED = /^expired$/;

// ---------------------------------------------------------------- what a rule waits for
//   { what: PRICE, market, above, at }     the price now is at or above (else at or below) `at`
//   { what: MOVE, market, up, pct, over }  it has risen (else fallen) by `pct`, in 1/10,000: within `over` ms, from the lowest
//                                          (highest) price this page saw; without `over` from the price as the rule began
//   { what: MARGIN, at }                   the margin is at most `at` hundredths of what the open positions need

// from is the price that a move is counted from. It keeps the best price of each piece of the span.
function from(c, price, now) {
  if (!c.over) return (c.from ||= price);
  const slot = c.over / SLOTS, best = c.up ? Math.min : Math.max, seen = (c.seen || []).filter(([t]) => t > now - c.over), last = seen.at(-1);
  if (last && now - last[0] < slot) last[1] = best(last[1], price); else seen.push([now, price]);
  c.seen = seen;
  return (c.from = seen.reduce((b, [, p]) => best(b, p), price));
}

// judge says of each condition whether it is true now, null if that is not known. price(market) is a number or null, margin
// { equity, need } or null. A move remembers the prices it has seen.
export const judge = (list, { price, margin }, now) => list.map((c) => {
  if (c.what === MARGIN) return margin && margin.need > 0n ? margin.equity * 100n <= big(c.at) * margin.need : margin ? false : null;
  const p = price(c.market);
  if (!p) return null;
  if (c.what === PRICE) return c.above ? p >= c.at : p <= c.at;
  const was = from(c, p, now);
  return (c.up ? p - was : was - p) * 10000 >= c.pct * was;
});
export const met = (each, any) => (any ? each.includes(true) : each.length > 0 && each.every((x) => x === true));

// never says whether a list can not come true: a price that has to be above one price and below a lower one.
export const never = (list) => list.some((a) => a.what === PRICE && a.above && list.some((b) => b.what === PRICE && !b.above && b.market === a.market && b.at < a.at));

// part is `share` percent of a position, at least one contract.
export const part = (pos, share) => Math.ceil((Math.abs(pos) * share) / 100);

// ---------------------------------------------------------------- how it runs
//   if, any     the conditions, and whether one of them is enough       is     what judge last said
//   fut, side, pocket, reduce     where it trades. share: percent of the position, else qty from the start; worst: 0 for none
//   seen        when it last knew prices      times   how often in a row it was true      gap  the last time nobody watched
//   looked      which prices were judged last, so that none are looked at twice
//   fired       when it came true               tried  since when it looks for somebody to trade with

export function rules({ x, ask, send, answer, save, ends, pause, tell, clock, used, Refused, sum, cost, DONE, STOPPED }) {
  const size = (p) => { const pos = x.pos(p.fut, p.pocket); return pos === null ? null : (pos > 0) === (p.side === 0) ? Math.abs(pos) : 0; };
  // closed says whether the position it was for is gone, and ends it if so.
  function closed(p, has) {
    p.gone = has ? 0 : (p.gone || 0) + 1;
    if (p.gone >= LOOKS) ends(p, p.done ? DONE : STOPPED, "The position it was for is closed.");
    return !has;
  }

  // watch looks at the prices and the margin. It needs no trading key.
  function watch(p, open) {
    if (p.fired) return;
    const now = clock(), eyes = x.look(p.pocket);
    if (p.until && now >= p.until) { ends(p, STOPPED, "Its time is over."); return; }
    if (!eyes) { p.times = 0; p.note = "The prices are not known right now, so nobody watches."; return; }
    if (eyes.at === p.looked) return;
    p.looked = eyes.at;
    const has = p.reduce ? size(p) : 1;
    if (has === null || closed(p, has)) return;
    const away = now - p.seen > AWAY;
    if (away) p.gap = { from: p.seen, to: now };
    p.is = judge(p.if, eyes, now);
    Object.assign(p, { seen: now, note: p.is.includes(null) ? "Not everything it waits for is known right now." : "" });
    if (!met(p.is, p.any)) { p.times = 0; p.told = false; return; }
    if (away) { pause(p, "It was true already when this page came back, so it did not trade by itself."); return; }
    p.times++;
    if (p.times >= LOOKS && !open && !p.told) { p.told = true; tell({ p, good: false, what: "locked" }); }
  }

  function took(p, lots, money) { p.done += lots; p.cost += money; save(p); }
  const left = (p) => p.qty - p.done;

  // trade sends market orders until the amount has traded.
  async function trade(p) {
    if (p.pending) {
      const rc = await ask(p, "send", p.pending), { qty, limit } = p.sending;
      // The exchange had it, and its answer was lost: it counts as traded in full, rather than trading too much.
      if (!rc.ok && used.test(rc.reason)) { delete p.pending; p.blind = (p.blind || 0) + qty; took(p, qty, qty * limit); }
      else if (!rc.ok && EXPIRED.test(rc.reason)) delete p.pending; // it never arrived, and its time is over
      else { const { fills } = answer(p, rc); took(p, sum(fills), cost(fills)); }
      if (left(p) <= 0) { ends(p, DONE); return; }
    }
    const now = clock(), side = p.side;
    if (now - p.beat > TRY) { pause(p, "This page did not run for a while."); return; }
    if (now - p.tried > TRY) { pause(p, p.note || "For 5 minutes nobody took the rest at such a price."); p.note = ""; return; }
    let want = left(p);
    if (p.reduce) {
      const has = size(p);
      if (has === null || closed(p, has)) return;
      want = Math.min(want, has);
    }
    const book = await ask(p, "book", p.fut), best = (side === 1 ? book.asks : book.bids)?.[0], order = marketOrder(book, side, want);
    p.note = !best ? `No one is ${side === 1 ? "selling" : "buying"} right now.` : p.worst && worse(side, best.price, p.worst) ? "The market is beyond your worst price." : "";
    if (p.note) return;
    if (!p.reduce && want * best.price < await ask(p, "least")) { ends(p, p.done ? DONE : STOPPED, "The rest is too small for an order."); return; }
    const limit = tighter(side, order.limit, p.worst);
    p.sending = { qty: want, limit: Number(limit) };
    // The order carries an end, so that one whose answer was lost cannot trade much later.
    const until = Math.ceil(await ask(p, "time")) + TRY / 1000;
    const { fills } = await send(p, { side, limit, qty: want, rest: false, market: true, fut: p.fut, pocket: p.pocket, reduce: p.reduce, until });
    took(p, sum(fills), cost(fills));
    if (left(p) <= 0) ends(p, DONE);
    else if (!sum(fills) && await ask(p, "own", { side, limit, fut: p.fut })) p.note = "Your own order is next in the book, and nobody trades with themselves.";
  }

  return { [RULE]: {
    begin(p) {
      const now = clock(), eyes = x.look(p.pocket), list = structuredClone(p.if);
      const is = eyes ? judge(list, eyes, now) : [null];
      if (is.includes(null)) throw new Error("The prices are not known right now. Try again in a moment.");
      if (met(is, p.any)) throw new Error("That is true right now, so it would trade at once.");
      return { ...p, if: list, is, seen: now, looked: eyes.at, times: 0, gone: 0, fired: 0, qty: p.qty || 0 };
    },
    tick: watch,
    async step(p) {
      if (!p.fired) {
        if (p.times < LOOKS) return;
        const has = p.reduce ? size(p) : 0;
        if (p.reduce && !has) return; // the next look says what became of it
        Object.assign(p, { fired: clock(), tried: clock(), beat: clock(), gone: 0 }, p.share ? { qty: part(has, p.share) } : {});
        save(p);
      }
      await trade(p);
    },
    began: (p) => !!p.fired,
    failed(p, e) {
      const now = clock();
      p.bad ||= now;
      p.note = "";
      if (e instanceof Refused) pause(p, e.message);
      else if (now - p.bad >= TRY) pause(p, `It failed for ${TRY / 60_000} minutes: ${e.message}`);
      else p.note = `Trying again: ${e.message}`;
    },
    // After a pause it looks again with fresh eyes; one that was trading goes on for the rest.
    again(p) { const now = clock(); if (p.fired) p.tried = now; else Object.assign(p, { seen: now, times: 0 }); },
    end(p) {
      if (p.pending) { p.blind = (p.blind || 0) + p.sending.qty; delete p.pending; }
      ends(p, STOPPED);
    },
  } };
}

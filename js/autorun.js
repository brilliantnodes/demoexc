// Runs automatic trading for runner.js: regular purchases and grids (autoplan.js counts, specs/automatic-trading.md says how
// they behave). A plan and a grid are kept like the other orders at work: in this browser, run by one tab.
//
// Regular purchases never buy late without the trader's word, never make up for more than one, and never spend more than
// the amount chosen. A grid has at most one order out for each step, and never sells more than that step bought.
import { GRID, LATE, REGULAR, afford, clash, dueBy, line, nth, swap, withFee } from "./autoplan.js";

const SLOW = 30_000, QUICK = 5_000; // ms until an order that did not get into the book is tried again
const UNKNOWN = 30 * 60_000; // ms for which a grid waits to hear what became of an order
const SETTLES = 120_000; // ms by which a batch can be older than what it trades
const PAUSED_NOW = /^the exchange is paused by its risk council/, EXPIRED = /^expired$/;
const num = Number, big = BigInt;

// engines is built out of what runner.js uses for all orders at work: ask, send, answer, save, ends, pause, tell, clock,
// words, soon and used (kinds of refusals), Refused, sum and cost of fills, waits (of an order), DONE, STOPPED, RUN, BY_OWNER.
export function engines({ ask, send, answer, save, ends, pause, tell, clock, words, soon, used, Refused, sum, cost, waits, DONE, STOPPED, RUN, BY_OWNER }) {
  // ---------------------------------------------------------------- regular purchases
  //   k      the number of the last purchase whose time has come      bought  how many were made, `out` how many left out
  //   want   the one to make now: { due, late, since, lots, cost, dear, why }
  //   miss   those that did not happen and wait for the trader's answer: { from, to, n, why }

  function miss(p, m) {
    p.miss = p.miss ? { ...m, from: p.miss.from, n: p.miss.n + m.n } : m;
    tell({ p, good: false, what: "missed" });
  }
  const wanted = (due, late) => ({ due, late, lots: 0, cost: 0 });

  // finish is the end of one purchase, whether it bought or not.
  function finish(p) {
    const w = p.want;
    p.want = null;
    p.note = "";
    if (w.lots) {
      p.bought++;
      p.last = { at: clock(), lots: w.lots, cost: w.cost };
      if (p.times && p.bought >= p.times) ends(p, DONE);
      else tell({ p, good: true, what: "bought" });
    } else if (w.dear) { p.out++; tell({ p, good: true, what: "dear" }); } // the trader's own rule
    else miss(p, { from: w.due, to: w.due, n: 1, why: w.why || "" });
  }

  // see looks at the clock. It needs no trading key, so that a purchase that was missed shows as soon as the page is open.
  function see(p) {
    if (p.pending) return; // first it has to be known what became of that order
    const now = clock(), i = dueBy(p, now);
    if (p.want && !p.want.since && !p.want.late && now - p.want.due > LATE) { // the key was locked at its time
      const { due } = p.want;
      p.want = null;
      miss(p, { from: due, to: due, n: 1, why: "" });
    }
    if (i <= p.k) return;
    if (p.want?.since) { finish(p); if (p.state !== RUN) return; }
    if (p.want) { p.want = null; p.out++; } // the new one takes its place
    const n = i - p.k, from = nth(p.start, p.every, p.k + 1), due = nth(p.start, p.every, i), late = now - due > LATE;
    p.k = i;
    if (late && p.late !== "buy") { miss(p, { from, to: due, n, why: "" }); return; }
    p.want = wanted(due, late);
    if (n < 2) return;
    if (p.late === "buy") p.out += n - 1; // one purchase, however many were missed
    else miss(p, { from, to: nth(p.start, p.every, i - 1), n: n - 1, why: "" });
  }

  // knock tells once that a purchase waits for the key.
  function knock(p) {
    if (!p.want || p.want.told) return;
    p.want.told = true;
    tell({ p, good: false, what: "due" });
  }

  function bought(p, lots, money) {
    p.done += lots;
    p.cost += money;
    if (p.want) { p.want.lots += lots; p.want.cost += money; }
  }

  async function regular(p) {
    if (p.pending) {
      const rc = await ask(p, "send", p.pending), { qty, limit } = p.sending;
      // The exchange had it, and its answer was lost: it counts as bought in full, rather than buying twice.
      if (!rc.ok && used.test(rc.reason)) { delete p.pending; bought(p, qty, qty * limit); p.blind = (p.blind || 0) + qty; }
      else if (!rc.ok && EXPIRED.test(rc.reason)) delete p.pending; // it never arrived, and its time is over
      else { const { fills } = answer(p, rc); bought(p, sum(fills), cost(fills)); }
      save(p);
    }
    const w = p.want, now = clock();
    if (!w) return;
    w.since ||= now;
    if (now - w.since > LATE) { finish(p); return; }
    const { taker, den } = await ask(p, "fees"), least = big(await ask(p, "least")), book = await ask(p, "book", p.fut);
    const rest = () => big(p.money) - withFee(w.cost, taker, den);
    const over = (price) => w.lots > 0 && rest() < withFee(least + big(price), taker, den); // what is left is too little for an order
    const o = afford({ book, money: rest(), most: p.most, fee: taker, den });
    const says = (note) => { p.note = w.why = note; };
    w.dear = !!o?.dear;
    says("");
    if (!o) { says("No one is selling right now."); return; }
    if (o.dear) { says("The market is beyond your worst price."); return; }
    if (over(o.limit)) { finish(p); return; }
    if (o.qty * o.limit < least && rest() > withFee(least + o.limit, taker, den)) { says("Too little is for sale near the best price right now."); return; }
    p.sending = { qty: num(o.qty), limit: num(o.limit) };
    // The order carries an end, so that one whose answer was lost cannot buy days later.
    const until = Math.ceil(await ask(p, "time")) + LATE / 1000;
    const { fills } = await send(p, { side: 1, limit: o.limit, qty: o.qty, rest: false, market: true, fut: p.fut, until });
    bought(p, sum(fills), cost(fills));
    save(p);
    if (over(o.limit)) finish(p);
    else if (!sum(fills) && await ask(p, "own", { side: 1, limit: o.limit, fut: p.fut })) says("Your own order to sell is next in the book, and nobody trades with themselves.");
  }

  // settle is the trader's answer to a purchase that was missed: `buy` one now, or leave it out.
  function settle(p, buy) {
    if (!p.miss) return;
    if (buy && p.want) throw new Error("A purchase is under way. Try again in a moment.");
    p.out += p.miss.n - (buy ? 1 : 0);
    if (buy) p.want = wanted(p.miss.to, true);
    p.miss = null;
    save(p);
  }

  // ---------------------------------------------------------------- grid
  //   cells  one for each step: { i, sell, qty, done, sum, fee, cost }. It buys `qty` at its lower line, then sells them at its
  //          upper one. done and sum are what the present order traded, cost what the coins it holds were bought for.
  //          With an order out: seq, sent (its amount), at (its price), seen (how much of it had traded), known (when)
  //   first  the purchase of the coins it begins with, of the same form
  //   coin, cash, fees   what the grid as a whole has gained and spent; rounds and gain what its steps have earned

  const legs = (p) => [...(p.first ? [p.first] : []), ...p.cells], out = (l) => !!(l.seq || l.pending);
  const priceOf = (p, l) => (l.limit ? l.limit : num(line(p, l.i + (l.sell ? 1 : 0))));
  const why = (p, l, reason) => words(reason, { ...p, side: l.sell ? 0 : 1 });

  function make(p) {
    const { buys, ask: price, own, worst, ...rest } = p, coins = (p.n - buys) * p.qty, blank = { done: 0, sum: 0, fee: 0, cost: 0 };
    return { ...rest, side: 1, rounds: 0, gain: 0, fees: 0, blind: 0, coin: own ? coins : 0, cash: own ? -coins * price : 0,
      cells: Array.from({ length: p.n }, (_, i) => ({ ...blank, i, sell: i >= buys, qty: p.qty, cost: own && i >= buys ? p.qty * price : 0 })),
      first: coins && !own ? { ...blank, limit: worst, qty: coins } : null };
  }

  function traded(p, l, lots, money, rate, den) {
    const fee = Math.ceil((money * rate) / den);
    l.done += lots; l.sum += money; l.fee += fee; p.fees += fee;
    p.coin += l.sell ? -lots : lots;
    p.cash += l.sell ? money : -money;
  }

  // hand sends the signed orders of `list` and takes the answers in. If none came the last time, the same orders go
  // again: their numbers work only once.
  async function hand(p, list, f) {
    const rcs = await ask(p, "sendMany", list.map((l) => l.pending)), now = clock();
    let waiting = null, bad = "", soft = "";
    for (const [i, l] of list.entries()) {
      const rc = rcs[i], reason = rc.reason || "";
      if (rc.ok) {
        const n = sum(rc.fills);
        traded(p, l, n, cost(rc.fills), f.taker, f.den);
        if (rc.rested) Object.assign(l, { seq: rc.seq, seen: n, known: now });
        else if (n < l.sent) { l.again = now + SLOW; soft = "One of its orders met another order of yours and was dropped. It is tried again."; }
      } else if (used.test(reason)) {
        waiting ||= await ask(p, "waiting", p.fut);
        const o = waiting.find((w) => w.side === (l.sell ? 0 : 1) && w.limit === l.at && w.qty === l.sent && !legs(p).some((x) => x.seq === w.seq));
        traded(p, l, o ? o.filled : l.sent, (o ? o.filled : l.sent) * l.at, f.taker, f.den);
        if (o) Object.assign(l, { seq: o.seq, seen: o.filled, known: now }); else p.blind += l.sent;
      } else if (soon(reason) || PAUSED_NOW.test(reason)) { l.again = now + QUICK; soft = `Trying again: ${why(p, l, reason)}`; }
      else bad ||= why(p, l, reason);
      delete l.pending;
    }
    save(p);
    if (soft) p.soft = p.note = soft;
    if (bad && !p.ending) throw new Refused(`The exchange refused its order: ${bad}.`);
  }

  // watch asks what became of the orders in the book.
  async function watch(p, f) {
    const there = legs(p).filter((l) => l.seq);
    if (!there.length) return;
    const by = new Map((await ask(p, "states", there.map((l) => l.seq))).map((s) => [s.seq, s])), now = clock(), lost = [];
    let gone = "";
    const rested = (l, n) => traded(p, l, n, n * l.at, f.maker, f.den);
    for (const l of there) {
      const st = by.get(l.seq);
      if (!st || st.qty !== l.sent) { l.lost ||= now; lost.push(l); continue; } // another amount is somebody else's order
      if (st.filled !== l.seen) rested(l, st.filled - l.seen);
      Object.assign(l, { seen: st.filled, known: now, lost: 0 });
      if (waits(st)) continue;
      l.seq = 0;
      if (st.state !== "ended" || p.ending) continue;
      if (st.reason === BY_OWNER) l.off = true; else gone ||= why(p, l, st.reason);
    }
    if (p.ending) for (const l of lost) l.seq = 0; // nothing of it is in the book
    else if (lost.length) {
      // The exchange remembers only the latest orders that left the book. An older one counts as traded if the account's settled
      // trades have as much as that.
      const all = await ask(p, "traded", p.fut, Math.min(...lost.map((l) => l.known)) - SETTLES);
      for (const sell of [false, true]) {
        const mine = lost.filter((l) => !!l.sell === sell), need = mine.reduce((t, l) => t + l.sent - l.seen, 0);
        if (mine.length && (sell ? all.sold : all.bought) >= need) for (const l of mine) { rested(l, l.sent - l.seen); Object.assign(l, { seq: 0, lost: 0 }); }
        else if (mine.some((l) => now - l.lost > UNKNOWN)) p.stuck = true;
      }
    }
    save(p);
    if (p.stuck && !p.ending) throw new Refused("The exchange does not know any more what became of some of its orders. Look at your balances, then stop this grid.");
    if (gone) throw new Refused(`One of its orders was removed from the book: ${gone}.`);
  }

  // turn makes a sale out of every step that has bought, and the other way round.
  function turn(p, least) {
    const small = (l) => (l.qty - l.done) * priceOf(p, l) < least, over = (l) => !out(l) && !l.off && l.done > 0 && (l.done >= l.qty || small(l));
    const { first } = p;
    if (first && over(first)) {
      const holds = p.cells.filter((c) => c.sell), short = first.qty - first.done;
      if (short) { const top = holds.at(-1); top.qty = Math.max(0, top.qty - short); top.off = top.qty * priceOf(p, top) < least; }
      for (const c of holds) Object.assign(c, { cost: Math.round((first.sum * c.qty) / first.done), fee: Math.round((first.fee * c.qty) / first.done) });
      p.first = null;
    }
    const earned = (c, got, paid) => { p.rounds++; p.gain += got - paid - c.fee; c.fee = 0; };
    for (const c of p.cells) {
      if (!over(c)) continue;
      const { done, sum: money } = c;
      if (c.sell) earned(c, money, Math.round((c.cost * done) / c.qty));
      Object.assign(c, { sell: !c.sell, qty: done, cost: c.sell ? 0 : money, done: 0, sum: 0, again: 0 });
    }
    for (const s of swap(p, p.cells, (c) => !out(c) && !c.off && !c.done)) earned(p.cells[s.i], s.sum, s.cost);
  }

  // place sends the orders that are missing.
  async function place(p, f) {
    const now = clock(), ready = (l) => !out(l) && !l.off && !(l.again > now), list = [];
    if (p.first) { if (ready(p.first)) list.push(p.first); }
    else {
      const others = p.cells.filter(out).map((l) => ({ sell: l.sell, price: l.at }));
      for (const c of p.cells) {
        const price = priceOf(p, c);
        if (!ready(c) || clash(c.sell, price, others)) continue;
        others.push({ sell: c.sell, price });
        list.push(c);
      }
    }
    if (!list.length) return;
    for (const l of list) Object.assign(l, { at: priceOf(p, l), sent: l.qty - l.done, again: 0 });
    const signed = await ask(p, "signMany", list.map((l) => ({ side: l.sell ? 0 : 1, limit: l.at, qty: l.sent, rest: true, fut: p.fut, by: p.id })));
    list.forEach((l, i) => { l.pending = signed[i]; });
    save(p);
    await hand(p, list, f);
  }

  async function grid(p) {
    if (p.ending) return clear(p);
    p.note = legs(p).some((l) => !out(l) && l.again > clock()) ? p.soft : "";
    const f = await ask(p, "fees"), least = await ask(p, "least"), open = legs(p).filter((l) => l.pending);
    if (open.length) await hand(p, open, f);
    await watch(p, f);
    turn(p, least);
    const begins = !!p.first;
    await place(p, f);
    if (begins) { turn(p, least); if (!p.first) await place(p, f); } // usually it has its first coins at once
    const on = p.cells.filter((c) => !c.off);
    p.note ||= p.first ? "It is still buying the coins it begins with." : legs(p).some((l) => l.lost) ? "It waits to hear what became of some of its orders." :
      !on.length ? "You cancelled all its orders. Stop it, or start a new one." :
      on.every((c) => !c.sell) ? "The price is above the range: its coins are sold. It goes on when the price comes back." :
      on.every((c) => c.sell) ? "The price is below the range: it holds its coins and waits for the price to come back." : "";
  }

  // clear takes a grid's orders out of the book and ends it. What it bought stays in the account.
  async function clear(p) {
    Object.assign(p, { ending: true, state: RUN, note: "" }); // from here on it only ever stops, also after a broken connection
    save(p);
    const f = await ask(p, "fees"), open = legs(p).filter((l) => l.pending);
    if (open.length) await hand(p, open, f);
    await watch(p, f);
    const seqs = legs(p).filter((l) => l.seq).map((l) => l.seq);
    if (seqs.length) {
      await ask(p, "cancelMany", seqs);
      await watch(p, f);
      if (legs(p).some((l) => l.seq)) throw new Error("the exchange did not cancel its orders yet");
    }
    ends(p, STOPPED);
  }

  // What runner.js asks each of its kinds for (see OWN there).
  const failed = (p, e) => { p.note = e instanceof Refused ? "" : `Trying again: ${e.message}`; return e instanceof Refused; };
  return {
    [REGULAR]: {
      step: regular,
      begin: (p) => { const q = { ...p, side: 1, k: -1, bought: 0, out: 0, want: null, miss: null, last: null }; see(q); return q; },
      began: (p) => !!p.pending || p.done > 0,
      tick(p, open) { see(p); if (!open && p.state === RUN) knock(p); }, // its clock runs without the key too
      // It does not give up because the connection is gone: a purchase is tried for LATE, and is then a missed one.
      failed(p, e) {
        const hard = failed(p, e);
        if (!p.want) return;
        p.want.why = e.message;
        if (!p.pending && (hard || clock() - p.want.since > LATE)) finish(p);
      },
      again(p) { p.k = Math.max(p.k, dueBy(p, clock())); if (!p.pending) p.want = null; }, // what came due in the pause is left out without a question
      end(p) { if (p.pending) p.blind = (p.blind || 0) + p.sending.qty; ends(p, STOPPED); },
      settle,
      needs: (p) => p.stay,
    },
    [GRID]: {
      step: grid,
      begin: make,
      began: (p) => legs(p).some((l) => out(l) || l.done) || p.fees > 0,
      failed(p, e) { if (failed(p, e)) pause(p, e.message); }, // without a connection its orders are in the book meanwhile
      again(p) { if (p.stuck) throw new Error("This grid cannot go on. Stop it."); },
      end: clear,
    },
  };
}

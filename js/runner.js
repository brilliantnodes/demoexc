// Runs a trader's advanced orders (programs.js) while the page is open: an order over time, a chasing order, a
// trailing stop, automatic trading (autorun.js) and rules (rules.js). Each is kept in this browser, so that the page
// knows after a reload what was going on, and each runs in one tab only: that tab holds a lock on it as long as it lives.
//
// Two things it never does: trade more than was asked, also if an answer is lost on the way, and go
// on after a long break without asking (a trailing stop does go on: it only ever gets closer. autorun.js says what a
// grid and regular purchases do, rules.js what a rule does).
import { CHASE, TRAIL, TWAP, big, chaseTo, due, tighter, trailTo } from "./programs.js";
import { marketOrder, worse } from "./ticket.js";
import { LOSS, stopOrder } from "./stops.js";
import { engines } from "./autorun.js";
import { rules } from "./rules.js";

export const RUN = "run", PAUSED = "paused", DONE = "done", STOPPED = "stopped";
const TURN = 10_000; // ms that a tab with a locked key leaves to the others
const BREAK = 10 * 60_000; // ms without a step after which the trader is asked
const PATIENCE = 5 * 60_000; // ms for which one step after the other may fail
const KEEP = 10; // finished ones that stay in the list
const waits = (st) => st.state === "resting" || st.state === "held"; // else it is "filled" or "ended"
const BY_OWNER = "cancelled by its owner";
const CLOSED = /^its position is closed$/;
const sum = (fills) => (fills || []).reduce((t, f) => t + f.qty, 0);
const cost = (fills) => (fills || []).reduce((t, f) => t + f.qty * f.price, 0);

// SOON are refusals that pass: the next step tries again.
const SOON = [/batches wait to be settled/, /^no batch (is|was) open/, /^too many orders/, /^order number \d+ is used up/, /^nonce \d+, /, /^it is post-only and would trade at once$/,
  /^account \d+ can close \d+ contracts/]; // the position has just become smaller: the next step goes by what is left
const USED = /^order number \d+ is used up/;

// runner builds it out of what app.js hands it:
//   store   localStorage          locks  navigator.locks          clock  ms          rnd  0 to 1
//   place   where an account's programs are kept (a name), null if there is no account
//   open    whether the trading key is unlocked
//   x       the exchange: sign(order) gives a body, send(body) its receipt, cancel(seq) a receipt,
//           state(seq) what became of an order or null, find(body) a waiting order like it or null, book(market), mark(market),
//           pos(market, pocket) (null: not known), least(); and for automatic trading, whose orders go together:
//           signMany(orders) bodies, sendMany(bodies) receipts, cancelMany(seqs), states(seqs) what became of them,
//           waiting(market) orders in the book that this browser has no receipt of, traded(market, since ms) { bought, sold }
//           in settled batches, own(order) the trader's order in its way, fees() { maker, taker, den }, time() in seconds;
//           look(pocket) { at: when they were read, price(market), margin: { equity, need } or null }, null if the page has nothing fresh
//   words   puts a refusal of a program's order in a trader's words
//   tell    is told { p, good, what } when one ends or needs the trader. what: news of a regular purchase
export function runner({ store, locks, clock = Date.now, rnd = Math.random, place, open, x, words, tell }) {
  const held = new Map(); // id: gives the lock back
  const name = (id) => `${place()}.${id}`;
  const read = (key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
  const save = (p) => store.setItem(`${p.place}.${p.id}`, JSON.stringify(p)); // the trader may have changed to another account
  const ends = (p, state, why = "") => { p.state = state; p.why = why; p.ended = clock(); release(p.id); tell({ p, good: state === DONE }); };
  const pause = (p, why) => { p.state = PAUSED; p.why = why; p.since = clock(); release(p.id); tell({ p, good: false }); };

  // kept is what the store has under `start`, the newest first, `here` for those this tab runs.
  function kept(start) {
    const out = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key.startsWith(start) || key.endsWith(".ask")) continue;
      const p = read(key);
      if (p?.id) out.push({ ...p, here: held.has(p.id) });
    }
    return out.sort((a, b) => b.made - a.made);
  }
  // list is all of the account's. away is what the other accounts in this browser have: it stands still until they are opened.
  const list = () => (place() ? kept(`${place()}.`) : []);
  const away = () => (place() ? kept(place().replace(/[^.]*$/, "")).filter((p) => p.place !== place()) : []);

  // take gets the lock on a program; false if another tab has it.
  function take(id) {
    if (held.has(id)) return Promise.resolve(true);
    return new Promise((got) => {
      locks.request(name(id), { ifAvailable: true }, (lock) => {
        if (!lock) { got(false); return undefined; }
        return new Promise((free) => { held.set(id, free); got(true); });
      }).catch(() => got(false));
    });
  }
  function release(id) { held.get(id)?.(); held.delete(id); }

  class Refused extends Error {}
  // ask is a call to the exchange, only while the program's own account is open and its key too: nothing is signed for another
  // one, and no step on its own asks for the passcode. `hand`: the trader pressed something, so it may.
  let hand = false;
  function ask(p, what, ...rest) {
    if (place() !== p.place) throw new Error("another account is open");
    if (!hand && !open()) throw new Error("the trading key is locked");
    return x[what](...rest);
  }

  // send signs an order and sends it. If no answer comes back nobody knows whether the exchange has it: the very same
  // order is sent again at the next step, and its number works only once.
  async function send(p, order) {
    p.pending = await ask(p, "sign", { ...order, by: p.id });
    save(p);
    return answer(p, await ask(p, "send", p.pending));
  }
  function answer(p, rc) {
    delete p.pending;
    save(p);
    if (rc.ok) return rc;
    if (SOON.some((re) => re.test(rc.reason || ""))) throw new Error(words(rc.reason, p));
    throw new Refused(`The exchange refused its order: ${words(rc.reason, p)}.`);
  }

  const left = (p) => p.qty - p.done;

  async function twap(p) {
    let i, rc, asked;
    if (p.pending) {
      ({ i, qty: asked } = p.sending);
      rc = await ask(p, "send", p.pending);
      // The exchange had it, and its answer was lost: it counts as traded in full, rather than trading too much.
      if (!rc.ok && USED.test(rc.reason)) { delete p.pending; rc = { ok: true, fills: [] }; p.done += asked; p.blind = (p.blind || 0) + asked; }
      else rc = answer(p, rc);
    } else {
      const now = clock();
      if (Math.floor((now - p.start) / p.every) + 1 <= p.at) return;
      const book = await ask(p, "book", p.fut), best = (p.side === 1 ? book.asks : book.bids)?.[0];
      let want;
      ({ i, qty: want } = due(p, now, { rnd: rnd(), price: best?.price || p.price, least: await ask(p, "least") }));
      if (p.reduce && want) {
        const pos = x.pos(p.fut);
        if (pos === null) return;
        const most = (pos > 0) === (p.side === 0) ? big(Math.abs(pos)) : 0n;
        if (!most) return ends(p, STOPPED, "The position it was for is closed.");
        if (want > most) want = most;
      }
      p.note = "";
      if (want && !best) p.note = `No one is ${p.side === 1 ? "selling" : "buying"} right now.`;
      else if (want && p.worst && worse(p.side, big(best.price), big(p.worst))) p.note = "The market is beyond your worst price.";
      if (want && !p.note) {
        const o = marketOrder(book, p.side, want);
        p.sending = { i, qty: Number(want) };
        rc = await send(p, { side: p.side, limit: tighter(p.side, o.limit, p.worst), qty: want, rest: false, market: true, fut: p.fut, reduce: p.reduce });
      }
    }
    if (rc) { p.done += sum(rc.fills); p.cost += cost(rc.fills); delete p.sending; }
    p.at = i;
    if (left(p) <= 0) ends(p, DONE);
    else if (i >= p.n) ends(p, STOPPED, `Its time is over. ${p.note || "The rest found nobody at the price."}`);
  }

  // again sends an order anew that got no answer, and gives its receipt, also if the exchange had it already.
  async function again(p) {
    const rc = await ask(p, "send", p.pending);
    if (rc.ok || !USED.test(rc.reason)) return answer(p, rc);
    const o = await ask(p, "find", p.pending);
    if (!o) { delete p.pending; throw new Refused("The connection broke while an order was sent. Look at your orders and balances first."); }
    delete p.pending;
    return { ok: true, seq: o.seq };
  }

  async function chase(p) {
    if (p.pending) { p.seq = (await again(p)).seq; p.price = p.sending.price; save(p); return; }
    let now = 0;
    const look = async () => {
      const st = await ask(p, "state", p.seq);
      if (!st) throw new Refused("The exchange has no record of its order any more.");
      now = st.filled;
      p.done = p.before + now;
      p.cost = p.paid + now * p.price;
      return st;
    };
    const drop = () => { p.before = p.done; p.paid = p.cost; p.seq = null; now = 0; delete p.moving; };
    if (p.seq) {
      const st = await look();
      if (left(p) <= 0) return ends(p, DONE);
      if (waits(st)) delete p.moving; // a cancel that never arrived
      if (st.state === "ended") {
        const moving = p.moving; // cancelled by an earlier step, which then lost the connection
        drop();
        if (moving) return;
        if (st.reason === BY_OWNER) return ends(p, STOPPED, "You cancelled its order.");
        throw new Refused(`Its order was removed from the book: ${words(st.reason, p)}.`);
      }
    }
    const book = await ask(p, "book", p.fut), own = p.seq ? { price: p.price, left: left(p) } : null;
    const to = chaseTo({ book, side: p.side, worst: p.worst, own });
    p.note = to === null ? "There is no price to follow right now." : to === big(p.worst) ? "It waits at your worst price." : "";
    if (to === null || (own && to === big(own.price))) return;
    if (own && !p.reduce && to * big(own.left) < big(await ask(p, "least"))) return; // the rest is too small for a new order: it waits where it is
    if (own) {
      p.moving = true;
      save(p);
      await ask(p, "cancel", p.seq); // refused if it has just traded: then the next look says so
      const st = await look();
      if (left(p) > 0 && waits(st)) throw new Error("the exchange did not cancel its order yet");
      drop();
      save(p);
      if (left(p) <= 0) return ends(p, DONE);
    }
    p.sending = { price: Number(to) };
    const rc = await send(p, { side: p.side, limit: to, qty: left(p), rest: true, only: true, fut: p.fut, reduce: p.reduce });
    p.seq = rc.seq;
    p.price = Number(to);
  }

  async function trail(p) {
    const pos = x.pos(p.fut, p.pocket), mark = x.mark(p.fut);
    if (pos === null || !mark) return;
    if (!pos || pos > 0 !== p.pos > 0) {
      p.gone = (p.gone || 0) + 1;
      if (p.gone < 2) return; // looked at twice: a batch that is built again can take a position away for a moment
      if (p.pending) try { p.old.push((await again(p)).seq); } catch (e) { if (p.pending) throw e; }
      let hit = false;
      for (const seq of [...p.old, ...(p.seq ? [p.seq] : [])]) {
        const st = await ask(p, "state", seq);
        if (st && waits(st)) await ask(p, "cancel", seq);
        hit ||= !!st?.filled;
      }
      return ends(p, DONE, hit ? "Its price was reached, and the position is closed." : "The position is closed.");
    }
    p.gone = 0;
    if (p.pending) { const rc = await again(p); if (p.seq) p.old.push(p.seq); Object.assign(p, { seq: rc.seq, ...p.sending }); save(p); }
    while (p.old.length) { await ask(p, "cancel", p.old[0]); p.old.shift(); save(p); } // the new stop is there before the old one goes
    if (p.seq) {
      const st = await ask(p, "state", p.seq);
      if (!st) throw new Refused("The exchange has no record of its stop any more.");
      if (!waits(st)) return st.reason === BY_OWNER ? ends(p, STOPPED, "You removed its stop.") : ends(p, DONE, CLOSED.test(st.reason) ? "The position is closed." : "Its price was reached.");
      if (st.state === "resting") { p.note = "Its price was reached. It closes the position now."; return; }
    }
    const to = trailTo({ pos, dist: p.dist, peak: p.peak, trig: p.trig }, mark), qty = p.all ? Math.abs(pos) : Math.min(p.qty, Math.abs(pos));
    p.peak = Number(to.peak);
    if (p.seq && Number(to.trig) === p.trig && qty === p.on) return;
    p.sending = { trig: Number(to.trig), on: qty };
    const rc = await send(p, stopOrder({ pos, kind: LOSS, trig: to.trig, qty, fut: p.fut, pocket: p.pocket }));
    if (p.seq) p.old.push(p.seq);
    Object.assign(p, { seq: rc.seq, ...p.sending });
    save(p);
    while (p.old.length) { await ask(p, "cancel", p.old[0]); p.old.shift(); }
  }

  // OWN are the kinds that bring their own rules for a broken connection, a closed page and a stop. Each has
  //   step(p)      one step                          begin(p)     makes a new one out of what the form says
  //   began(p)     whether anything of it is at the exchange, when its first step has failed
  //   failed(p, e) after a step that failed          end(p)       stops it for good
  // and it may have
  //   tick(p, open) at every step, also while the trading key is locked        again(p)  before it goes on after a pause
  //   settle(p, buy) the trader's answer to what it asked                      needs(p)  whether the key has to stay unlocked
  const tools = { x, ask, send, answer, save, ends, pause, tell, clock, words, soon: (reason) => SOON.some((re) => re.test(reason)), used: USED, Refused, sum, cost, waits, DONE, STOPPED, RUN, BY_OWNER };
  const OWN = { ...engines(tools), ...rules(tools) };
  const DO = { [TWAP]: twap, [CHASE]: chase, [TRAIL]: trail };
  for (const [kind, own] of Object.entries(OWN)) DO[kind] = own.step;

  // one takes one step of a program that this tab holds.
  async function one(p) {
    const now = clock();
    if (now - p.beat > BREAK && p.kind !== TRAIL && !OWN[p.kind]) { pause(p, "This page did not run for a while."); p.since = p.beat; save(p); return; }
    try {
      await DO[p.kind](p);
      p.bad = 0;
      p.beat = now;
    } catch (e) {
      if (place() !== p.place || !open()) return; // it goes on when they are back
      if (OWN[p.kind]) { OWN[p.kind].failed(p, e); save(p); return; }
      p.bad ||= now;
      if (e instanceof Refused) { p.note = ""; pause(p, e.message); }
      else if (now - p.bad >= PATIENCE) { p.note = ""; pause(p, `It failed for ${PATIENCE / 60_000} minutes: ${e.message}`); }
      else p.note = `Trying again: ${e.message}`;
      p.beat = now;
    }
    save(p);
  }

  let busy = false;
  const gave = new Map(); // id: when this tab gave it to one whose key is open
  // step is called every few seconds. Programs whose tab is gone are taken over, and so are those of a tab whose trading key
  // is locked (`shut`) once it is open in this one: a word in the store asks for them.
  async function step() {
    if (busy || !place()) return;
    busy = true;
    try {
      for (const { here, ...p } of list()) {
        if (p.state !== RUN) { if (here) release(p.id); continue; }
        const key = `${name(p.id)}.ask`, said = store.getItem(key);
        if (!here && !open() && clock() - (gave.get(p.id) || 0) < TURN) continue;
        if (!here && !(await take(p.id))) { if (open() && p.shut && !said) store.setItem(key, "give"); continue; }
        if (said && !open()) { if (said === "give") store.removeItem(key); gave.set(p.id, clock()); release(p.id); continue; }
        if (!!p.shut === open()) { p.shut = !open(); save(p); }
        const tick = OWN[p.kind]?.tick;
        if (tick) {
          const was = JSON.stringify(p);
          tick(p, open());
          if (JSON.stringify(p) !== was) save(p);
          if (p.state !== RUN) continue;
        }
        if (!open()) continue;
        if (said) store.removeItem(key);
        if (said === "stop") { await end(p); continue; } // another tab wants it to stop
        await one(p);
      }
    } finally { busy = false; }
  }

  // idle waits until no step is under way, so that a button never works on an old state.
  const idle = async () => { while (busy) await new Promise((r) => setTimeout(r, 20)); };
  const alone = async (f) => { await idle(); busy = hand = true; try { return await f(); } finally { busy = hand = false; } };

  // start begins one, with its first step. It throws, and nothing is kept, if that step is refused.
  const start = (p) => alone(async () => {
    if (!locks) throw new Error("This browser cannot do that. Use a newer one.");
    const now = clock();
    p = { id: `${now.toString(36)}${Math.floor(rnd() * 46656).toString(36)}`, state: RUN, place: place(), made: now, beat: now, done: 0, cost: 0, note: "", why: "", ...p };
    if (p.kind === TWAP) Object.assign(p, { start: now, at: 0 });
    if (p.kind === CHASE) Object.assign(p, { before: 0, paid: 0, seq: null });
    if (p.kind === TRAIL) Object.assign(p, { seq: null, old: [], peak: 0, trig: 0, on: 0 });
    const own = OWN[p.kind];
    if (own) p = own.begin(p);
    if (!(await take(p.id))) throw new Error("This browser did not let the page start it. Try again.");
    save(p);
    try { await DO[p.kind](p); } catch (e) {
      if (own?.began(p)) own.failed(p, e); // a part of it is at the exchange already
      else if (e instanceof Refused || !p.pending) { release(p.id); store.removeItem(name(p.id)); throw e; } // surely not placed
    }
    if (p.kind !== TWAP && !own && !p.ended && !p.seq && !p.pending) { release(p.id); store.removeItem(name(p.id)); throw new Error("The prices are not known right now. Try again in a moment."); }
    save(p);
    for (const old of list().filter((q) => q.ended).slice(KEEP)) store.removeItem(name(old.id));
    return p;
  });

  // end stops one for good. A chasing order leaves the book; a trailing stop stays where it is, as a plain stop-loss.
  async function end(p) {
    if (OWN[p.kind]) { await OWN[p.kind].end(p); save(p); return; }
    if (p.kind === CHASE && p.pending) try { p.seq = (await again(p)).seq; p.price = p.sending.price; } catch { /* it was not placed */ }
    if (p.kind === TWAP && p.pending) p.blind = (p.blind || 0) + p.sending.qty;
    if (p.kind === CHASE && p.seq) {
      await ask(p, "cancel", p.seq);
      const st = await ask(p, "state", p.seq);
      if (st) { p.done = p.before + st.filled; p.cost = p.paid + st.filled * p.price; }
    }
    if (p.kind === TRAIL) while (p.old.length) { await ask(p, "cancel", p.old[0]); p.old.shift(); }
    if (left(p) <= 0 && p.kind !== TRAIL) ends(p, DONE);
    else ends(p, STOPPED, p.kind === TRAIL && p.seq ? "The stop stays where it is, as a normal stop-loss." : "");
    save(p);
  }
  const mine = async (id) => {
    const p = read(name(id));
    if (!p) return null;
    delete p.here;
    return (await take(id)) ? p : null;
  };
  const stop = (id) => alone(async () => {
    const p = await mine(id);
    if (p) { if (!p.ended) await end(p); } else store.setItem(`${name(id)}.ask`, "stop"); // the tab that runs it does it
    return !!p;
  });
  const rest = (id) => alone(async () => { const p = await mine(id); if (p?.state === RUN) { p.state = PAUSED; p.why = ""; p.since = clock(); save(p); release(id); } });
  // go carries on after a pause. An order over time then ends later by as much.
  const go = (id) => alone(async () => {
    const p = await mine(id);
    if (p?.state !== PAUSED) return false;
    if (p.kind === TWAP) p.start += clock() - p.since;
    OWN[p.kind]?.again?.(p);
    Object.assign(p, { state: RUN, why: "", bad: 0, beat: clock() });
    save(p);
    return true;
  });
  // settle is the trader's answer to purchases that were missed: `buy` one now, or leave them out. false: another tab runs it.
  const settle = (id, buy) => alone(async () => { const p = await mine(id); if (p) OWN[p.kind].settle(p, buy); return !!p; });
  const forget = (id) => { store.removeItem(name(id)); store.removeItem(`${name(id)}.ask`); release(id); };

  const running = () => list().filter((p) => p.here && p.state === RUN);
  // needy are those for which the trading key has to stay unlocked.
  return { list, away, step, start, stop, pause: rest, go, settle, forget, running, needy: () => running().filter((p) => OWN[p.kind]?.needs?.(p) ?? true) };
}

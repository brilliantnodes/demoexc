// The forms for the advanced orders and the card that shows those at work. programs.js counts, runner.js runs
// them, specs/advanced-orders.md says how they behave.
import * as fmt from "./format.js";
import { endField } from "./enddate.js";
import { BETWEEN, CHASE, PARTS, TRAIL, TWAP, average, chaseTo, ladder, parts, trailTo, value } from "./programs.js";
import { RULE } from "./rules.js";
import { DONE, PAUSED, RUN } from "./runner.js";
import { share, sizeBar } from "./sizebar.js";
import { stepper } from "./stepper.js";

const SCALE = "scale";
const TIMES = [[5, "5 min"], [30, "30 min"], [60, "1 h"], [240, "4 h"], [1440, "24 h"]];
const clock = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const exact = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const at = (ms) => clock.format(new Date(ms)), soon = (ms) => (ms - Date.now() < 3_600_000 ? exact.format(new Date(ms)) : at(ms));
const plain = (t) => t.replace(/,/g, "");

// advanced builds both. `run` is the runner, unitOf(fut) says how a market's amounts and prices read, `limits()`
// gives the exchange's smallest order in quote units, `own` shows the kinds that draw themselves (automatic.js; rulesform.js, which also has the form for a rule), `sure` asks once more if the trader wants that, `unlock` asks for the trading key, `draw` draws the page.
export function advanced({ h, clock, toast, run, sure, unitOf, tusd, limits, unlock, draw, own = {} }) {
  const rule = own[RULE];
  const A = { kind: SCALE, amount: "", from: "", to: "", n: "5", skew: 1, only: true, minutes: "30", vary: false, worst: "", dist: "2", reduce: false, market: null, end: { choice: "", text: "" } };
  const micro = (v) => `${tusd((BigInt(v) / 10000n) * 10000n)} tUSD`;

  // form is the body of the trading form. c: what the page around it knows
  //   id 0 for ZCD, or the market of a coin (spot: true) or a future      u  its unit              side, ready
  //   book() the order book                         mark() the price now, null for the coin
  //   most(price) the largest amount the account can trade at that price     pos the open position (0n: none)
  //   isolated     only the trailing stop and a rule, for an isolated position, which is in `pocket`
  //   bad({ qty, price }) what is wrong with an order this large, ""         place(orders) sends limit orders at once
  function form(c) {
    const { id, u, side, ready } = c, buy = side === 1, pos = c.pos, size = pos < 0n ? -pos : pos;
    if (A.market !== id) Object.assign(A, { market: id, amount: "", from: "", to: "", worst: "", reduce: false });
    const follows = !!id && !c.spot; // a trailing stop needs a position
    if (A.kind === TRAIL && !follows) A.kind = SCALE;
    if (A.kind === RULE && !rule.offered()) A.kind = SCALE;
    if (c.isolated && A.kind !== RULE) A.kind = TRAIL;
    const kinds = [[SCALE, "Scale"], [TWAP, "Over time"], [CHASE, "Chase"], ...(follows ? [[TRAIL, "Trailing stop"]] : []), ...(rule.offered() ? [[RULE, "If … then"]] : [])].filter(([k]) => !c.isolated || k === TRAIL || k === RULE);
    const tabs = h("div", { class: "seg many", role: "tablist", id: "advancedKinds" }, kinds.map(([k, label]) => h("button", { type: "button", class: A.kind === k ? "on" : "", onclick: () => { A.kind = k; draw(); } }, label)));
    if (A.kind === RULE) { const f = rule.form(c); return { el: [tabs, ...f.el], update: f.update }; }
    const closes = !!pos && pos > 0n !== buy; // this side makes the open position smaller
    if (!closes) A.reduce = false;
    let amount, err, most = 0n, order = null;
    const end = endField(h, A.end, { now: clock, changed: () => update() }); // for the orders of a scale, which wait in the book
    const sum = h("dl", { class: "kv sum" });
    const line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const levels = () => { const b = c.book(); return { own: (buy ? b?.bids : b?.asks)?.[0]?.price, other: (buy ? b?.asks : b?.bids)?.[0]?.price }; };
    const near = () => BigInt(levels().other || levels().own || c.mark() || 0);
    const input = (key, label, sym, steps, more = {}) => {
      let el;
      const field = h("label", { class: "field" }, h("span", {}, label), h("div", { class: "input" },
        el = h("input", { inputmode: "decimal", placeholder: "0", value: A[key], "data-adv": key, oninput: () => { A[key] = el.value; update(); }, ...more }), h("span", { class: "unit" }, sym),
        steps ? stepper(h, el, label, sym, steps) : null));
      return [field, el];
    };
    const money = (start) => () => ({ ...u.priceSteps(), start: start() ? plain(u.price(start())) : "" });
    const pickOf = (key, list, cls = "seg many") => h("div", { class: cls, role: "group" }, list.map(([v, label]) => h("button", { type: "button", class: A[key] === v ? "on" : "", onclick: () => { A[key] = v; draw(); } }, label)));

    // plan reads the fields: { bad } or what to start.
    const price = (text) => (text ? u.parsePrice(text) : 0n);
    const plan = () => {
      const p = near();
      if (A.kind === TRAIL) {
        most = size;
        const dist = fmt.toUnits(A.dist, 2), qty = A.amount ? u.parseAmt(A.amount) : size;
        if (!pos) return { bad: "You have no open position in this market." };
        if (qty === null) return { bad: u.badAmount() };
        if (!dist || dist < 10n || dist > 5000n) return { bad: "Choose a distance from 0.1% to 50%." };
        if (!qty) return {};
        if (qty > size) return { bad: `That is more than your position of ${u.amt(size)} ${u.sym}.` };
        return { kind: TRAIL, qty, dist: Number(dist), first: trailTo({ pos: Number(pos), dist: Number(dist) }, c.mark()).trig };
      }
      const [from, to, worst] = [price(A.from), price(A.to), price(A.worst)];
      if ([from, to, worst].includes(null)) return { bad: u.badPrice() };
      // The most is counted at the price that costs the most.
      const dear = A.kind === SCALE ? (from && to ? (from > to ? from : to) : p) : A.kind === CHASE ? worst || p : p + p / 100n;
      most = A.reduce ? size : ready && dear ? c.most(dear) : 0n;
      const qty = A.amount ? u.parseAmt(A.amount) : 0n;
      if (qty === null) return { bad: u.badAmount() };
      if (!qty) return {};
      if (A.reduce && qty > size) return { bad: `That is more than your position of ${u.amt(size)} ${u.sym}.` };
      const small = (each, at) => !A.reduce && each * at < BigInt(limits());
      if (A.kind === SCALE) {
        const n = Number(A.n);
        if (!Number.isInteger(n) || n < 2 || n > 50) return { bad: "Choose from 2 to 50 orders." };
        if (!from || !to) return {};
        if (from === to) return { bad: "Choose two different prices." };
        if (qty < BigInt(n)) return { bad: `That is too little for ${n} orders.` };
        const orders = ladder({ from, to, n, qty, skew: A.skew });
        if (orders.some((o) => small(o.qty, o.limit))) return { bad: `Each order has to be worth at least ${micro(limits())}. Take fewer orders or a larger amount.` };
        const other = BigInt(levels().other || 0), cross = other && orders.some((o) => (buy ? o.limit >= other : o.limit <= other));
        if (A.only && cross) return { bad: "Some of these prices would trade right away. Choose prices further from the other side, or untick the box below." };
        return { kind: SCALE, qty, orders, cross, at: value(orders) / qty };
      }
      if (!p) return { bad: "There is no price in this market right now." };
      if (small(qty, p)) return { bad: `An order has to be worth at least ${micro(limits())}.` };
      if (A.kind === TWAP) {
        const minutes = Number(A.minutes);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return { bad: "Choose from 1 minute to 1,440 minutes, which is a day." };
        return { kind: TWAP, qty, worst, at: p, price: Number(p), ...parts({ minutes, qty, price: p, least: A.reduce ? 0 : limits() }), minutes };
      }
      if (!worst) return {};
      const first = chaseTo({ book: c.book(), side, worst, own: null });
      if (first === null) return { bad: `No one else is ${buy ? "buying" : "selling"} right now, so there is no price to follow.` };
      return { kind: CHASE, qty, worst, first, at: first };
    };

    const says = {
      [SCALE]: (p) => {
        line("Orders", String(p.orders.length));
        line("First", `${u.amt(p.orders[0].qty)} at ${u.price(p.orders[0].limit)}`);
        line("Last", `${u.amt(p.orders.at(-1).qty)} at ${u.price(p.orders.at(-1).limit)}`);
        line("Average, if all trade", `${u.price(p.at)} tUSD`);
      },
      [TWAP]: (p) => {
        line("Orders", p.n === 1 ? "1, right away" : `${p.n}, one every ${fmt.ago(p.every / 1000)}`);
        line("Each about", `${u.amt(p.qty / BigInt(p.n))} ${u.sym}`);
        line("Ends at about", at(Date.now() + p.minutes * 60_000));
      },
      [CHASE]: (p) => line("Starts at", `${u.price(p.first)} tUSD`),
      [TRAIL]: (p) => {
        line("Price now", `${u.price(c.mark())} tUSD`);
        line("First stop at", `${u.price(p.first)} tUSD`);
        line("Closes", `${u.amt(p.qty)} ${u.sym}`);
      },
    };
    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      order = null;
      const p = plan(), q = A.amount ? u.parseAmt(A.amount) : A.kind === TRAIL ? size : 0n;
      bar.at(most, q || 0n);
      if (p.bad) { err.textContent = p.bad; return; }
      if (!p.kind) return;
      says[p.kind](p);
      if (p.at) line("Worth about", micro(p.qty * p.at));
      const no = p.kind === TRAIL || A.reduce || !ready ? "" : c.bad({ qty: p.qty, price: p.at });
      if (no) { err.textContent = no; return; }
      order = p;
    };
    const bar = sizeBar(h, "Size", (pct) => { A.amount = amount.value = most ? plain(u.amt(share(most, pct))) : ""; update(); });

    const submit = async () => {
      update();
      if (!order) {
        if (!err.textContent) err.textContent = A.kind === SCALE ? "Enter an amount and two prices." : A.kind === CHASE ? "Enter an amount and a worst price." : "Enter an amount.";
        return;
      }
      const p = order, { until, bad } = p.kind === SCALE ? end.read() : { until: 0 };
      if (bad) { err.textContent = bad; return; }
      const ends = alone[p.kind]; // what happens when the page is closed
      if (!(await sure("more", `${names[p.kind]}?`, [sum.cloneNode(true), ends ? h("p", { class: "hint" }, `This runs in this page: keep it open and your trading key unlocked. ${ends}`) : null], { confirm: names[p.kind] }))) return;
      try {
        await unlock();
        if (p.kind === SCALE) {
          const { good, why } = await c.place(p.orders.map((o) => ({ ...o, side, rest: true, only: A.only, fut: id, reduce: A.reduce, until })));
          if (!good) throw new Error(`No order was placed. ${why}`);
          toast(good === p.orders.length ? `${good} orders are placed.` : `${good} of ${p.orders.length} orders are placed. The others were refused: ${why}`, good === p.orders.length ? "ok" : "bad");
        } else {
          const base = { kind: p.kind, fut: id, side, qty: Number(p.qty), reduce: A.reduce };
          const began = await run.start(p.kind === TWAP ? { ...base, n: p.n, every: p.every, worst: Number(p.worst), price: p.price, vary: A.vary } : p.kind === CHASE ? { ...base, worst: Number(p.worst) } :
            { ...base, ...(c.pocket ? { pocket: c.pocket } : {}), side: pos > 0n ? 0 : 1, reduce: true, pos: pos > 0n ? 1 : -1, all: p.qty === size, dist: p.dist });
          toast(began.pending ? "The exchange has not answered yet. This page keeps trying." : p.kind === TRAIL ? `Your stop is set at ${u.price(p.first)} tUSD and follows the price.` : "It runs. Keep this page open.", began.pending ? "bad" : "ok");
        }
        A.amount = amount.value = "";
        c.done();
      } catch (e) { toast(e.message, "bad"); }
    };

    const field = {}, box = (key, label, note) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: A[key] ? true : null, "data-adv": key, onchange: (e) => { A[key] = e.target.checked; e.target.blur(); draw(); } }),
      h("span", {}, label, h("br"), h("span", { class: "muted small" }, note)));
    [field.amount, amount] = input("amount", A.kind === TRAIL ? "How much to close" : "Amount", u.sym, u.amtSteps, { placeholder: A.kind === TRAIL && size ? plain(u.amt(size)) : "0.00" });
    const whole = (start) => () => ({ by: "1", dec: 0, min: "1", start });
    const fields = {
      [SCALE]: () => [
        h("p", { class: "hint first" }, `Several limit orders between two prices, for example to ${buy ? "buy more the lower the price falls" : "sell more the higher the price rises"}.`),
        input("from", "First price", "tUSD", money(() => levels().own))[0], input("to", "Last price", "tUSD", money(() => levels().own))[0], input("n", "Number of orders", "orders", whole("5"), { inputmode: "numeric" })[0],
        field.amount, bar.el,
        h("div", { class: "field" }, h("span", { class: "label" }, "Size of the last order, against the first"), pickOf("skew", [[1, "The same"], [2, "2 times"], [3, "3 times"], [5, "5 times"]])),
        box("only", "Only wait in the book, never trade right away", "Then all of them pay the lower maker fee."), end.el],
      [TWAP]: () => [
        h("p", { class: "hint first" }, "Trades a large amount in small parts over time (TWAP), so that it moves the price less."),
        field.amount, bar.el,
        h("div", { class: "field" }, h("span", { class: "label" }, "Over how long"), h("div", { class: "seg many", role: "group" }, TIMES.map(([v, label]) => h("button", { type: "button", class: A.minutes === String(v) ? "on" : "", onclick: () => { A.minutes = String(v); draw(); } }, label)))),
        input("minutes", "In minutes", "min", whole("30"), { inputmode: "numeric" })[0],
        input("worst", buy ? "Never pay more than (optional)" : "Never sell for less than (optional)", "tUSD", money(() => levels().other), { placeholder: "none" })[0],
        box("vary", "Vary the sizes a little", "Others in the market then recognise it less easily.")],
      [CHASE]: () => [
        h("p", { class: "hint first" }, `One order that stays at the best price in the book. When somebody ${buy ? "bids more" : "asks for less"}, it moves there, until it has traded. It pays the lower maker fee.`),
        field.amount, bar.el,
        input("worst", buy ? "Never pay more than" : "Never sell for less than", "tUSD", money(() => levels().other))[0]],
      [TRAIL]: () => [
        h("p", { class: "hint first" }, `A stop-loss for your open position that follows the price when it moves in your favour, and stays where it is when the price turns.`),
        input("dist", "Distance from the best price", "%", () => ({ by: "0.1", dec: 2, min: "0.1", start: "2" }))[0], field.amount, bar.el],
    };
    const names = { [SCALE]: `Place the orders to ${buy ? "buy" : "sell"}`, [TWAP]: `Start to ${buy ? "buy" : "sell"}`, [CHASE]: `Start to ${buy ? "buy" : "sell"}`, [TRAIL]: "Set the trailing stop" };
    const alone = { [TWAP]: "If you close the page, nothing more is traded.", [CHASE]: "If you close the page, the order stays in the book at its last price.", [TRAIL]: "If you close the page, the stop stays where it was last." };
    const el = [
      tabs,
      ...fields[A.kind](),
      closes && A.kind !== TRAIL ? box("reduce", "Reduce only", `Never more than closing your ${pos > 0n ? "long" : "short"} of ${u.amt(size)} ${u.sym}.`) : null,
      err = h("div", { class: "err" }), sum,
      h("button", { class: `btn btn-lg ${A.kind === TRAIL ? "" : buy ? "btn-buy" : "btn-sell"} mt`, type: "button", id: "advancedGo", disabled: ready ? null : true, onclick: submit }, names[A.kind]),
      alone[A.kind] ? h("p", { class: "note info mt" }, `This runs in this page: keep it open and your trading key unlocked. ${alone[A.kind]}`) : null,
      A.kind === TWAP ? h("p", { class: "hint" }, `At most one order every ${BETWEEN / 1000} seconds and ${PARTS} in all. Each is a market order. What finds nobody is made up for by the next ones.`) : null,
    ];
    return { el, update };
  }

  // open shows one of the forms, `kind` as in programs.js.
  const open = (kind) => { A.kind = kind; };

  const name = (p, u) => {
    const what = `${p.side === 1 ? "buy" : "sell"} ${u.amt(p.qty)} ${u.sym}`;
    if (p.kind === TWAP) return `Over time: ${what}`;
    if (p.kind === CHASE) return `Chase: ${what}`;
    return `Trailing stop for your ${u.sym} ${p.side === 0 ? "long" : "short"}, ${p.dist / 100}% behind the best price`;
  };
  const done = (p, u) => (p.done ? `${u.amt(p.done)} of ${u.amt(p.qty)} ${u.sym} done${p.cost ? `, at ${u.price(average(p.cost, p.done))} tUSD on average` : ""}.` : p.ended ? "Nothing has traded." : "Nothing has traded yet.");

  // told is the message when one ends or needs the trader.
  const told = (p, news) => {
    if (own[p.kind]) return own[p.kind].told({ p, what: news });
    const u = unitOf(p.fut), what = name(p, u);
    if (p.state === PAUSED) return `${what} is paused. ${p.why}`;
    return `${what} has ended. ${p.kind === TRAIL ? p.why : `${done(p, u)} ${p.why}`}`.trim();
  };

  // row draws a program: its name, how it is going, what it says and its buttons. A kind of `own` gives { name, waits: it needs
  // the key now, stopping, pause: it can be paused, state: a better word than "Running", body }.
  function row(p, unlocked) {
    const mine = own[p.kind]?.row(p, unlocked);
    const u = unitOf(p.fut), button = (label, go) => h("button", { class: "btn-link small", type: "button", onclick: async () => { try { await go(); } catch (e) { toast(e.message, "bad"); } draw(); } }, label);
    const waits = mine ? mine.waits : p.state === RUN && !unlocked, state = p.state === RUN ? (mine?.stopping ? "Stopping" : waits ? "Waits for your trading key" : !p.here ? "Runs in another tab" : mine?.state || "Running") : p.state === PAUSED ? "Paused" : p.state === DONE ? "Done" : "Stopped";
    const next = p.kind === TWAP && p.state === RUN && p.at < p.n ? `Next part at ${soon(p.start + p.at * p.every)}, ends at about ${soon(p.start + p.n * p.every)}.` : "";
    const now = p.kind === TRAIL ? (p.trig ? `Stop at ${u.price(p.trig)} tUSD for ${u.amt(p.on)} ${u.sym}.` : "") : done(p, u);
    const where = p.kind === CHASE && !p.ended && p.seq ? `Its order waits at ${u.price(p.price)} tUSD.` : "";
    const cont = async () => { await unlock(); if (!(await run.go(p.id))) throw new Error("Another tab of this browser has just taken it over."); await run.step(); };
    const stop = async () => { if (!(await run.stop(p.id))) toast("The other tab stops it as soon as it can.", "ok"); };
    return h("div", { class: "program", "data-state": p.state, "data-kind": p.kind },
      h("div", { class: "program-head" }, h("b", {}, mine ? mine.name : name(p, u)), h("span", { class: `tag ${p.state === RUN && !waits ? "buy" : p.state === PAUSED || waits ? "warn" : "grey"}` }, state)),
      mine ? mine.body : [p.kind === TRAIL ? null : h("progress", { max: p.qty, value: p.done, "aria-label": "Traded so far" }),
      h("div", { class: "small muted" }, [now, where, next, p.note, p.blind ? `The answer to an order for ${u.amt(p.blind)} ${u.sym} was lost on the way. It counts as traded here; your balances show what it did.` : "", p.why].filter(Boolean).join(" "))],
      h("div", { class: "program-act" }, waits ? button("Unlock", unlock) : null,
        p.state === PAUSED ? button("Continue", cont) : null, p.state === RUN && (p.kind === TWAP || mine?.pause) && p.here ? button("Pause", () => run.pause(p.id)) : null,
        p.ended ? button("Remove", () => run.forget(p.id)) : button(p.kind === TRAIL ? "Stop following" : "Stop", stop)));
  }

  // card lists the programs, those of all markets; null if there are none.
  function card(unlocked) {
    const list = run.list();
    if (!list.length) return h("div", { id: "programs", hidden: true });
    return h("div", { class: "card mt", id: "programs" }, h("h2", {}, "Orders at work in this page"), list.map((p) => row(p, unlocked)),
      list.some((p) => !p.ended) ? h("p", { class: "hint" }, "They need this page: keep it open, this account chosen and your trading key unlocked. A computer that sleeps stops them too.") : null);
  }

  return { form, card, open, told };
}

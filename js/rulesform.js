// The form for a rule ("If this, then that") and how a running one reads. rules.js judges and runs them.
import * as fmt from "./format.js";
import { readEnd } from "./enddate.js";
import { average } from "./programs.js";
import { MARGIN, MOST, MOVE, PRICE, RULE, judge, met, never, part } from "./rules.js";
import { PAUSED, RUN } from "./runner.js";
import { share, sizeBar } from "./sizebar.js";
import { stepper } from "./stepper.js";

const MINUTE = 60_000;
const SPANS = [[0, "from now on"], [5, "within 5 minutes"], [15, "within 15 minutes"], [60, "within 1 hour"], [240, "within 4 hours"], [1440, "within 24 hours"]];
const ENDS = [["1", "1 day"], ["7", "7 days"], ["30", "30 days"], ["", "Until I stop it"]];
const [FALLS, RISES, BELOW, ABOVE] = ["falls", "rises", "below", "above"];
const HOW = [[FALLS, "falls by"], [RISES, "rises by"], [BELOW, "at or below", "at or below, in a rule"], [ABOVE, "at or above", "at or above, in a rule"]];
const LEAST = 105n, TOP = 2000n; // the margin a rule can wait for, in hundredths of the minimum: at 100 the exchange closes
const clock = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const at = (ms) => clock.format(new Date(ms));
const plain = (t) => t.replace(/,/g, "");
const percent = (bps) => fmt.fromUnits(bps, 2, 0);
const times = (m) => fmt.fromUnits((m.equity > 0n ? m.equity * 100n : 0n) / m.need, 2, 2); // of the minimum margin

// rulesForm is built out of what advanced.js has, and
//   veil(text)   hides an amount if the trader wants that
//   watched()    the markets with a signed price: their numbers      look(pocket)   the prices and the margin now (futures.js)
export function rulesForm({ h, toast, run, sure, unitOf, tusd, limits, unlock, draw, watched, look, veil }) {
  const blank = (more) => ({ of: null, how: FALLS, value: "", over: 0, ...more });
  const R = { market: null, pocket: 0, list: [blank()], any: false, reduce: true, share: "50", amount: "", worst: "", end: "7" };

  // menu is a list to choose from. While it may be open the page does not draw itself again (app.js tick).
  const menu = (label, value, list, pick) => {
    const el = h("select", { class: "coin", "aria-label": label, onchange: () => { delete el.dataset.open; pick(el.value); draw(); }, onmousedown: () => { el.dataset.open = "1"; },
      onkeydown: (e) => { if (e.key === "Escape") delete el.dataset.open; else if (e.key !== "Tab") el.dataset.open = "1"; }, onblur: () => { delete el.dataset.open; } },
    list.map(([v, text, say]) => h("option", { value: v, selected: String(v) === String(value), "data-say": say }, text)));
    return el;
  };

  // says writes a condition as a sentence. alone: it is for an isolated position.
  function says(c, alone) {
    if (c.what === MARGIN) {
      const at = fmt.fromUnits(c.at, 2, 0);
      return alone ? `The money behind this position falls to ${at} times the minimum` : `Your margin falls to ${at} times the minimum`;
    }
    const u = unitOf(c.market);
    if (c.what === PRICE) return `The price of ${u.sym} is at or ${c.above ? "above" : "below"} ${u.price(c.at)} tUSD`;
    const what = `The price of ${u.sym} ${c.up ? "rises" : "falls"} by ${percent(c.pct)}%`;
    return c.over ? `${what} ${SPANS.find(([m]) => m * MINUTE === c.over)[1]}` : c.from ? `${what} from ${u.price(c.from)} tUSD` : `${what} from now on`;
  }
  const head = (p) => (p.if.length < 2 ? "It waits for this:" : p.any ? "It waits for any one of these:" : "It waits until all of these are true at the same moment:");

  // form is the body of the trading form for a rule; c as in advanced.js.
  function form(c) {
    const { id, u, side, ready, pos } = c, buy = side === 1, size = pos < 0n ? -pos : pos, list = watched();
    if (R.market !== id || R.pocket !== (c.pocket || 0)) Object.assign(R, { market: id, pocket: c.pocket || 0, amount: "", worst: "", reduce: true, list: [blank()] });
    const reduce = !!c.isolated || (R.reduce && !!pos), out = pos > 0n ? 0 : 1; // the side that makes the position smaller
    const first = list.find((m) => unitOf(m).sym === u.sym) ?? list[0]; // the coin on the page, if its price is signed
    for (const r of R.list) r.of ??= first ?? MARGIN;
    let err, amount, order = null, most = 0n;
    const eyes = look(c.pocket || 0), marks = [];
    const sum = h("dl", { class: "kv sum" }), line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const pickOf = (now, options, pick, cls = "seg many") => h("div", { class: cls, role: "group" }, options.map(([v, label]) => h("button", { type: "button", class: now === v ? "on" : "", onclick: () => { pick(v); draw(); } }, label)));
    const input = (now, write, sym, steps, more = {}) => {
      const el = h("input", { inputmode: "decimal", placeholder: "0", value: now, oninput: () => { write(el.value); update(); }, ...more });
      return [h("div", { class: "input" }, el, sym ? h("span", { class: "unit" }, sym) : null, steps ? stepper(h, el, more["aria-label"], sym || "", steps) : null), el];
    };

    // read turns a row into a condition: { bad } if something is wrong with it, null if it is empty.
    const read = (r) => {
      if (r.of === MARGIN) {
        const v = r.value ? fmt.toUnits(r.value, 2) : 0n;
        if (r.value && (v === null || v < LEAST || v > TOP)) return { bad: "Choose a margin from 1.05 to 20 times the minimum. At 1 the exchange itself closes positions." };
        return v ? { what: MARGIN, at: Number(v) } : null;
      }
      const market = Number(r.of), price = unitOf(market);
      if (r.how === BELOW || r.how === ABOVE) {
        const v = r.value ? price.parsePrice(r.value) : 0n;
        if (v === null) return { bad: price.badPrice() };
        return v ? { what: PRICE, market, above: r.how === ABOVE, at: Number(v) } : null;
      }
      const v = r.value ? fmt.toUnits(r.value, 2) : 0n;
      if (r.value && (v === null || v < 10n || v > (r.how === FALLS ? 9000n : 100000n))) return { bad: r.how === FALLS ? "Choose a fall from 0.1% to 90%." : "Choose a rise from 0.1% to 1,000%." };
      return v ? { what: MOVE, market, up: r.how === RISES, pct: Number(v), over: Number(r.over) * MINUTE } : null;
    };

    // now says how things stand for a row: the price or the margin, and how far it has to go.
    const now = (r, x, eyes) => {
      if (!eyes) return "The prices are not known right now.";
      if (r.of === MARGIN) return !eyes.margin?.need ? "You have no open position. This counts only while you have one." : `Now it is ${times(eyes.margin)} times the minimum. The page warns you at 1.5, and at 1 the exchange starts closing positions.`;
      const u = unitOf(Number(r.of)), p = eyes.price(Number(r.of));
      if (!p) return "The prices are not known right now.";
      const is = `Now ${u.price(p)} tUSD.`;
      if (!x || x.bad || x.over) return is;
      const to = x.what === PRICE ? x.at : Math.round((p * (10000 + (x.up ? x.pct : -x.pct))) / 10000), far = Math.round((Math.abs(to - p) * 1000) / p) / 10;
      return x.what === PRICE ? `${is} That is ${far}% away.` : `${is} It comes true at ${u.price(to)} tUSD.`;
    };

    const rows = R.list.map((r, i) => {
      const of = [...list.map((m) => [m, `The price of ${unitOf(m).sym}`]), [MARGIN, c.isolated ? "Its margin" : "My margin"]], margin = r.of === MARGIN;
      const [field] = margin ? input(r.value, (v) => { r.value = v; }, "", () => ({ by: "0.1", dec: 2, min: "1.1", start: "1.5" }), { "aria-label": "Margin", "data-rule": `value${i}` }) :
        r.how === FALLS || r.how === RISES ? input(r.value, (v) => { r.value = v; }, "%", () => ({ by: "0.5", dec: 2, min: "0.5", start: "5" }), { "aria-label": "Percent", "data-rule": `value${i}` }) :
          input(r.value, (v) => { r.value = v; }, "tUSD", () => { const u = unitOf(Number(r.of)), p = look(c.pocket || 0)?.price(Number(r.of)); return { ...u.priceSteps(), start: p ? plain(u.price(p)) : "" }; }, { "aria-label": "Price", "data-rule": `value${i}` });
      const state = marks[i] = h("div", { class: "hint", "data-rule": `now${i}` });
      const moves = !margin && (r.how === FALLS || r.how === RISES);
      if (!margin && !moves) field.classList.add("wide");
      return h("div", { class: "rule-if" }, menu("What to watch", r.of, of, (v) => { Object.assign(r, { of: v === MARGIN ? v : Number(v), value: "" }); }),
        margin ? h("div", { class: "rule-says" }, "falls to") : menu("How", r.how, HOW, (v) => { if ((v === FALLS || v === RISES) !== (r.how === FALLS || r.how === RISES)) r.value = ""; r.how = v; }),
        field, margin ? h("div", { class: "rule-says" }, "times the minimum") : moves ? menu("In what time", r.over, SPANS, (v) => { r.over = Number(v); }) : null, state,
        R.list.length > 1 ? h("button", { class: "btn-link small", type: "button", "aria-label": `Remove condition ${i + 1}`, onclick: () => { R.list.splice(i, 1); draw(); } }, "Remove") : null);
    });

    const act = () => (reduce ? { what: pos > 0n ? `Close ${R.share || 0}% of your long in ${u.sym}` : `Close ${R.share || 0}% of your short in ${u.sym}`, side: out } : { what: `${buy ? "Buy" : "Sell"} ${R.amount || 0} ${u.sym}`, side });
    // plan reads the form: { bad }, {} if something is missing, or what to start.
    const plan = () => {
      const xs = R.list.map(read), wrong = xs.find((x) => x?.bad);
      const eyes = look(c.pocket || 0);
      R.list.forEach((r, i) => { marks[i].textContent = now(r, xs[i], eyes); });
      if (wrong) return wrong;
      let what;
      if (reduce) {
        if (!pos) return { bad: "You have no open position in this market." };
        const s = Number(R.share);
        if (R.share && (!Number.isInteger(s) || s < 1 || s > 100)) return { bad: "Choose from 1% to 100% of the position." };
        what = s ? { share: s, reduce: true, side: out, qty: 0 } : null;
      } else {
        const best = (buy ? c.book()?.asks : c.book()?.bids)?.[0]?.price, worst = R.worst ? u.parsePrice(R.worst) : 0n, qty = R.amount ? u.parseAmt(R.amount) : 0n;
        const p = BigInt(best || c.mark() || 0), dear = worst || p + p / 100n;
        most = ready && dear ? c.most(dear) : 0n;
        if (worst === null) return { bad: u.badPrice() };
        if (qty === null) return { bad: u.badAmount() };
        if (qty) {
          if (!p) return { bad: "There is no price in this market right now." };
          if (qty * (worst || p) < BigInt(limits())) return { bad: `An order has to be worth at least ${tusd(limits())} tUSD.` };
          const no = ready ? c.bad({ qty, price: worst || p }) : "";
          if (no) return { bad: no };
          what = { qty: Number(qty), worst: Number(worst), side, reduce: false, value: qty * (worst || p) };
        }
      }
      if (xs.includes(null) || !what) return {};
      if (!R.any && never(xs)) return { bad: "These can never be true at the same moment. Change one, or choose \"Any one of them\"." };
      if (eyes && met(judge(structuredClone(xs), eyes, Date.now()), R.any)) return { bad: "That is true right now, so it would trade at once." };
      return { if: xs, any: R.any && xs.length > 1, ...what };
    };

    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      order = null;
      const p = plan();
      if (!reduce) bar.at(most, (R.amount && u.parseAmt(R.amount)) || 0n);
      tip.hidden = !(p.if?.length === 1 && (p.if[0].what === PRICE || (p.if[0].what === MOVE && !p.if[0].over)) && unitOf(p.if[0].market).sym === u.sym);
      if (p.bad) { err.textContent = p.bad; return; }
      if (!p.if) return;
      if (reduce) line("As your position is now, it closes", `${veil(u.amt(part(Number(size), p.share)))} ${u.sym}`);
      else line("Worth about", `${tusd((p.value / 10000n) * 10000n)} tUSD`);
      order = p;
    };
    const submit = async () => {
      update();
      if (!order) { err.textContent ||= reduce ? "Fill in what to wait for, and how much of the position to close." : "Fill in what to wait for, and the amount."; return; }
      const { value: _, ...p } = order, { until } = readEnd({ choice: R.end }, Date.now() / 1000);
      if (!(await sure("more", "Start this rule?", [h("p", {}, head(p)), h("ul", {}, p.if.map((x) => h("li", {}, says(x, c.isolated)))),
        h("p", {}, "Then it trades by itself, once: ", h("b", {}, act().what)), sum.cloneNode(true), h("p", { class: "hint", "data-both": "" }, `This runs in this page: keep it open and your trading key unlocked. ${CLOSED}`)], { confirm: "Start the rule" }))) return;
      try {
        await unlock();
        await run.start({ kind: RULE, fut: id, ...(c.pocket ? { pocket: c.pocket } : {}), worst: 0, until: until * 1000, ...p });
        toast("The page watches now. Keep it open.", "ok");
        Object.assign(R, { list: [blank()], amount: "", worst: "" });
        c.done();
      } catch (e) { toast(e.message, "bad"); }
    };

    const bar = sizeBar(h, "Size", (pct) => { R.amount = amount.value = most ? plain(u.amt(share(most, pct))) : ""; update(); });
    const tip = h("p", { class: "note info", hidden: true }, reduce ? "To wait for one price alone, a stop-loss or take-profit is safer: the exchange keeps it, also while this page is closed." :
      "To wait for one price alone, a stop order is safer: the exchange keeps it, also while this page is closed.");
    let how;
    if (reduce) {
      const [field, el] = input(R.share, (v) => { R.share = v; }, "%", null, { inputmode: "numeric", "aria-label": "Part to close", "data-rule": "share" });
      how = [h("div", { class: "field" }, h("span", { class: "label" }, pos < 0n ? "How much of your short to close" : "How much of your long to close"), field,
        h("div", { class: "sizebar-steps" }, [25, 50, 75, 100].map((n) => h("button", { type: "button", onclick: () => { R.share = el.value = String(n); update(); } }, n === 100 ? "All" : `${n}%`))))];
    } else {
      let field, worst;
      [field, amount] = input(R.amount, (v) => { R.amount = v; }, u.sym, u.amtSteps, { placeholder: "0.00", "aria-label": "Amount", "data-rule": "amount" });
      [worst] = input(R.worst, (v) => { R.worst = v; }, "tUSD", () => ({ ...u.priceSteps(), start: plain(u.price(c.book()?.[buy ? "asks" : "bids"]?.[0]?.price || 0)) }), { placeholder: "none", "aria-label": "Price", "data-rule": "worst" });
      how = [h("div", { class: "field" }, h("span", { class: "label" }, "Amount"), field), bar.el,
        h("div", { class: "field" }, h("span", { class: "label" }, buy ? "Never pay more than (optional)" : "Never sell for less than (optional)"), worst)];
    }
    const el = [
      h("p", { class: "hint first" }, "The page watches for what you say here. When it comes true, it sends the order by itself, once."),
      h("h3", { class: "rule-word", "data-say": "If, in a rule" }, "If"), rows,
      R.list.length < MOST ? h("button", { class: "btn-link small", type: "button", id: "ruleAdd", onclick: () => { R.list.push(blank(R.list.some((r) => r.of === MARGIN) ? {} : { of: MARGIN, value: "1.5" })); draw(); } }, "Add a condition") : null,
      R.list.length > 1 ? h("div", { class: "field mt" }, h("span", { class: "label" }, "How many have to be true"), pickOf(R.any, [[false, "All of them"], [true, "Any one of them"]], (v) => { R.any = v; }, "seg")) : null,
      h("h3", { class: "rule-word", "data-say": "Then, in a rule" }, "Then"),
      pos && !c.isolated ? pickOf(reduce, [[true, pos > 0n ? "Make my long smaller" : "Make my short smaller"], [false, `${buy ? "Buy" : "Sell"} ${u.sym}`]], (v) => { R.reduce = v; }, "seg") : null,
      how,
      h("p", { class: "hint" }, `It is a market order, at most 1% from the best price at that moment.${reduce ? "" : " No money is set aside for it while it waits."}`),
      h("div", { class: "field" }, h("span", { class: "label" }, "How long to watch"), pickOf(R.end, ENDS, (v) => { R.end = v; })),
      err = h("div", { class: "err" }), sum, tip,
      h("button", { class: "btn btn-lg mt", type: "button", id: "advancedGo", disabled: ready && list.length ? null : true, onclick: submit }, "Start the rule"),
      h("p", { class: "note info mt", "data-both": "" }, `This runs in this page: keep it open and your trading key unlocked. ${CLOSED}`)];
    return { el, update };
  }

  // name is a rule in a few words.
  const name = (p, u = unitOf(p.fut)) => (p.reduce ? `Rule: close ${p.share}% of your ${u.sym} ${p.side === 0 ? "long" : "short"}` : `Rule: ${p.side === 1 ? "buy" : "sell"} ${u.amt(p.qty)} ${u.sym}`);
  const done = (p, u) => (p.done ? `${u.amt(p.done)} of ${u.amt(p.qty)} ${u.sym} done${p.cost ? `, at ${u.price(average(p.cost, p.done))} tUSD on average` : ""}.` : "Nothing has traded.");
  // lines puts sentences beside each other, each an element of its own, so that each finds its translation.
  const lines = (list) => list.filter(Boolean).flatMap((t, i) => [i ? " " : "", h("span", {}, t)]);
  // row is what the card of the orders at work shows of a rule (advanced.js).
  function row(p, unlocked) {
    const over = p.ended || p.fired, u = unitOf(p.fut);
    return { name: name(p, u), state: p.fired ? "" : "Watching", waits: p.state === RUN && !unlocked, body: [h("div", { class: "small" }, over ? "What it waited for:" : head(p)),
      h("ul", { class: "rule-list small" }, p.if.map((x, i) => h("li", { "data-true": !p.ended && p.is[i] === true ? "" : null }, says(x, p.pocket)))),
      h("div", { class: "small muted" }, lines([p.fired ? `It came true on ${at(p.fired)}.` : "", !over && p.until ? `It watches until ${at(p.until)}.` : "", !over && p.state === RUN && !unlocked ? "It can trade only while your trading key is unlocked." : "",
        p.gap && !p.ended ? `Nobody watched from ${at(p.gap.from)} to ${at(p.gap.to)}.` : "", over ? done(p, u) : "", p.note,
        p.blind ? `The answer to an order for ${u.amt(p.blind)} ${u.sym} was lost on the way. It counts as traded here; your balances show what it did.` : "", p.why]))] };
  }
  // told is the message when a rule ends, needs the trader, or has come true and cannot trade ("locked").
  function told({ p, what }) {
    if (what === "locked") return `${name(p)} has come true, but your trading key is locked. Unlock it: if it is still true then, it trades.`;
    if (p.state === PAUSED) return `${name(p)} is paused. ${p.why}`;
    return `${name(p)} has ended. ${done(p, unitOf(p.fut))} ${p.why}`.trim();
  }

  return { form, row, told, offered: () => watched().length > 0 };
}
const CLOSED = "If you close the page, nobody watches and nothing is traded. The same is true while the computer or this tab sleeps, or a phone is locked or shows another app.";

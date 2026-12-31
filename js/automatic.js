// The forms for automatic trading, how both kinds show on the card of the orders at work, and the notice about purchases
// that were missed. autoplan.js counts, autorun.js runs, specs/automatic-trading.md says how they behave.
import * as fmt from "./format.js";
import { localText } from "./enddate.js";
import { GRID, LATE, REGULAR, STEPS, dueBy, layout, nextOf, nth, withFee } from "./autoplan.js";
import { average } from "./programs.js";
import { PAUSED, RUN } from "./runner.js";
import { share, sizeBar } from "./sizebar.js";
import { stepper } from "./stepper.js";

const EVERY = [["hour", "Hour", "every hour"], ["day", "Day", "every day"], ["week", "Week", "every week"], ["twoweeks", "2 weeks", "every 2 weeks"], ["month", "Month", "every month"]];
const AROUND = [5, 10, 20]; // percent
const YEAR = 366 * 86_400_000;
const plain = (t) => t.replace(/,/g, ""), big = BigInt;
const often = (p) => EVERY.find(([v]) => v === p.every)[2];
const day = (ms) => fmt.when(Math.floor(ms / 1000));

// automatic is built out of what app.js hands it: `run` the runner, unitOf(market) how its amounts and prices read,
// limits() the smallest order in quote units, fees() { maker, taker, den }, worth(market) the price now, dec() the decimals of
// tUSD, veil hides the trader's own amounts, other(p) { name, open } of the account that a plan belongs to, if this browser has
// its key, and sure, unlock, toast and draw as for advanced.js.
export function automatic({ h, run, sure, unitOf, tusd, limits, fees, worth, dec, veil, other, unlock, toast, draw }) {
  const A = { kind: REGULAR, market: null, money: "", every: "week", when: "now", date: "", times: "", most: "", late: "ask", stay: true, low: "", high: "", n: "10", cash: "", own: false };
  const usd = (v) => tusd((big(v) / 10000n) * 10000n);
  const signed = (v) => `${v < 0 ? "−" : "+"}${tusd((big(Math.abs(v)) / 10000n) * 10000n)}`;
  const tone = (v) => (v > 0 ? "gain" : v < 0 ? "loss" : "");

  // form is the body of the trading form. c: what the page around it knows
  //   id 0 for ZCD, or the market of a coin       u  its unit       ready       book() the order book       key  the account's public key
  //   spare(side) what is free: tUSD for a buy, the coin's lots for a sale      own() the trader's waiting orders here
  function form(c) {
    const { id, u, ready } = c, regular = A.kind === REGULAR;
    if (A.market !== id) Object.assign(A, { market: id, most: "", low: "", high: "", own: false });
    let err, order = null;
    const sum = h("dl", { class: "kv sum" });
    const line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const best = () => { const b = c.book(), l = b?.asks?.[0] || b?.bids?.[0]; return big(l?.price || 0); };
    const input = (key, label, sym, steps, more = {}) => {
      let el;
      return h("label", { class: "field" }, h("span", {}, label), h("div", { class: "input" },
        el = h("input", { inputmode: "decimal", placeholder: "0", value: A[key], "data-adv": key, oninput: () => { A[key] = el.value; update(); }, ...more }), h("span", { class: "unit" }, sym),
        steps ? stepper(h, el, label, sym, steps) : null));
    };
    const price = () => ({ ...u.priceSteps(), start: best() ? plain(u.price(best())) : "" }), whole = (start, least) => () => ({ by: "1", dec: 0, min: String(least), start });
    const cents = () => ({ by: "1", unit: "0.01", dec: 2, start: "50" });
    const pick = (label, key, list, cls = "seg many") => h("div", { class: "field" }, h("span", { class: "label" }, label),
      h("div", { class: cls, role: "group", "data-auto": key }, list.map(([v, text]) => h("button", { type: "button", class: A[key] === v ? "on" : "", onclick: () => { A[key] = v; draw(); } }, text))));
    const box = (key, label, note) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: A[key] ? true : null, "data-adv": key, onchange: (e) => { A[key] = e.target.checked; e.target.blur(); draw(); } }),
      h("span", {}, label, h("br"), h("span", { class: "muted small" }, note)));

    // plan reads the fields: { bad }, {} while something is missing, or what to start.
    const plan = () => (regular ? purchases() : grid());
    function purchases() {
      const { taker, den } = fees(), money = A.money ? fmt.toUnits(A.money, dec()) : 0n, most = A.most ? u.parsePrice(A.most) : 0n, times = A.times ? Number(A.times) : 0, now = Date.now();
      const start = A.when === "now" ? now : new Date(A.date || "").getTime();
      if (money === null) return { bad: "Enter an amount in tUSD." };
      if (most === null) return { bad: u.badPrice() };
      if (!Number.isInteger(times) || times < 0 || times > 9999) return { bad: "Enter a whole number of purchases, or leave it empty." };
      if (Number.isNaN(start)) return { bad: "Choose the date and the time of the first purchase." };
      if (A.when !== "now" && start < now) return { bad: "The first purchase has to be in the future." };
      if (start > now + YEAR) return { bad: "The first purchase can be at most a year from now." };
      if (!money) return {};
      const at = best();
      if (money < withFee(big(limits()) + at, taker, den)) return { bad: `An order has to be worth at least ${usd(limits())} tUSD.` };
      if (A.when === "now" && ready && money > c.spare(1)) return { bad: `Not enough tUSD: you have ${veil(usd(c.spare(1)))} tUSD free.` };
      if (A.when === "now" && !c.book()?.asks?.length) return { bad: "No one is selling right now." };
      return { at, p: { kind: REGULAR, fut: id, x: c.key, money: Number(money), every: A.every, start, times, most: Number(most), late: A.late, stay: A.stay } };
    }
    let most = 0n;
    function grid() {
      const low = A.low ? u.parsePrice(A.low) : 0n, high = A.high ? u.parsePrice(A.high) : 0n, n = Number(A.n), money = A.cash ? fmt.toUnits(A.cash, dec()) : 0n, ask = big(c.book()?.asks?.[0]?.price || 0);
      most = ready ? c.spare(1) : 0n;
      if (low === null || high === null) return { bad: u.badPrice() };
      if (money === null) return { bad: "Enter an amount in tUSD." };
      if (!Number.isInteger(n) || n < STEPS.least || n > STEPS.most) return { bad: `Choose from ${STEPS.least} to ${STEPS.most} steps.` };
      if (!low || !high) return {};
      if (!ask) return { bad: "No one is selling right now." };
      if (low >= high) return { bad: "The highest price has to be above the lowest." };
      const g = layout({ low, high, n, money: money || 10n ** 15n, ask, own: A.own, ...fees(), least: limits() });
      if (g.bad === "near") return { bad: "These two prices are too close together for so many steps." };
      if (g.bad === "outside") return { bad: `The price now, ${u.price(ask)} tUSD, has to be between the lowest and the highest price.` };
      if (g.bad === "fees") return { bad: "The steps are so small that the fees would eat up what they earn. Take fewer steps or a wider range." };
      if (!money) return {};
      if (g.bad === "small") return { bad: `Each order has to be worth at least ${usd(limits())} tUSD. Take fewer steps or more money.` };
      if (ready && g.cash > most) return { bad: `Not enough tUSD: you have ${veil(usd(most))} tUSD free.` };
      if (ready && A.own && g.coins > c.spare(0)) return { bad: `That needs ${u.amt(g.coins)} ${u.sym}, and you have ${veil(u.amt(c.spare(0)))} free.` };
      if (c.own().some((o) => big(o.price) >= low && big(o.price) <= high)) return { bad: "You have waiting orders between these prices already. Cancel them first: they would get in the grid's way." };
      return { g, p: { kind: GRID, fut: id, low: Number(low), high: Number(high), n, qty: Number(g.qty), buys: g.buys, ask: Number(ask), worst: Number(g.worst), own: A.own } };
    }

    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      again.hidden = true;
      order = null;
      const o = plan();
      if (!regular) bar.at(most, (A.cash && fmt.toUnits(A.cash, dec())) || 0n);
      if (o.bad) { err.textContent = o.bad; return; }
      if (!o.p) return;
      order = o;
      const { p, g } = o;
      if (regular) {
        const { taker, den } = fees(), now = A.when === "now", next = now ? nth(p.start, p.every, 1) : p.start;
        if (o.at) line("Each buys about", `${u.amt((big(p.money) * big(den)) / (big(den) + big(taker)) / o.at)} ${u.sym}`);
        line("First purchase", now ? "right away" : day(p.start));
        line("Then", often(p));
        if (p.times) line("All together", `${usd(p.money * p.times)} tUSD`);
        if (p.times === 1 && now) return;
        again.hidden = false;
        again.replaceChildren(h("b", {}, `Have this page open again on ${day(next)}.`), " ", A.stay ? "Your trading key has to be unlocked then." : "It asks for your trading key then.");
        return;
      }
      line("Each order", `${u.amt(g.qty)} ${u.sym}`);
      line("Waiting to buy at first", String(g.buys));
      line("Waiting to sell at first", String(g.hold));
      if (g.hold && !A.own) line("Buys right away, about", `${u.amt(g.coins)} ${u.sym}`);
      if (g.hold && A.own) line("Uses of your own", `${u.amt(g.coins)} ${u.sym}`);
      line("Needs at most", `${usd(g.cash)} tUSD`);
      const [a, b] = g.earns.map(usd);
      line("Each step earns, after fees", a === b ? `${a} tUSD` : `${a} to ${b} tUSD`);
    };

    const submit = async () => {
      update();
      if (!order) {
        if (!err.textContent) err.textContent = regular ? "Enter how many tUSD to spend each time." : "Enter two prices and how many tUSD to use.";
        return;
      }
      const { p } = order, title = regular ? `Buy ${u.sym} for ${usd(p.money)} tUSD ${often(p)}?` : `Start a grid in ${u.sym}?`;
      if (!(await sure("more", title, [sum.cloneNode(true), ...(regular ? [again.hidden ? null : again.cloneNode(true), h("p", { class: "hint" }, OPEN)] : [risk(), h("p", { class: "hint" }, STAYS)])], { confirm: start }))) return;
      try {
        await unlock();
        const began = await run.start(p.kind === REGULAR && A.when === "now" ? { ...p, start: Date.now() } : p);
        const bad = began.pending || began.state === PAUSED || !!began.miss || began.cells?.some((x) => x.pending);
        toast(bad ? (began.state === PAUSED ? told({ p: began }) : "The exchange has not answered yet. This page keeps trying.") : regular ? (began.last ? told({ p: began, what: "bought" }) : `The first purchase is on ${day(p.start)}.`) : "The grid runs. Keep this page open.", bad ? "bad" : "ok");
        A.money = A.cash = "";
        c.done();
      } catch (e) { toast(e.message, "bad"); }
    };

    const start = regular ? "Start buying" : "Start the grid";
    const OPEN = "This works only while this page is open. Your trading key never leaves this browser, so neither the exchange nor another device can buy for you.";
    const STAYS = "New orders are placed only while this page is open and your trading key unlocked. If you close it, the waiting orders stay in the book, and each can still trade once.";
    const AWAKE = "Keep the computer awake and stay in this account. A browser can also put a tab to sleep that nobody has looked at for hours: pin the tab, or allow this site in the browser's settings to stay active.";
    const risk = () => h("div", { class: "note warn", id: "gridRisk" }, h("div", { "data-both": "" }, "If the price falls below the range, you are left with coins that are worth less than you paid, and nothing sells them for you. If it rises above the range, everything is sold and you miss the rest of the rise."));
    const again = h("div", { class: "note info", id: "openAgain", hidden: true });
    const bar = regular ? null : sizeBar(h, "tUSD to use", (pct) => { A.cash = most ? plain(fmt.fromUnits((share(most, pct) / 10000n) * 10000n, dec())) : ""; el.find((x) => x?.dataset?.auto === "cash").querySelector("input").value = A.cash; update(); });
    const range = (pct) => { const p = best(); if (!p) return; A.low = plain(u.price((p * big(100 - pct)) / 100n)); A.high = plain(u.price((p * big(100 + pct)) / 100n)); draw(); };
    const fields = regular ? [
      h("p", { class: "hint first" }, `Buys ${u.sym} for the same number of tUSD again and again, at the price of that moment.`),
      h("div", { class: "note warn", id: "onlyOpen" }, h("div", {}, h("div", { "data-both": "" }, OPEN), h("div", { class: "small" }, "In this demo a plan ends when you close or reload the page, because the simulation then starts again. On a real exchange, the page would tell you about a missed purchase as soon as you open it again, and would never buy late without your word."), h("div", { class: "small" }, AWAKE))),
      input("money", "tUSD each time, the fee included", "tUSD", cents, { placeholder: "0.00" }),
      pick("How often", "every", EVERY),
      pick("First purchase", "when", [["now", "Right away"], ["date", "On a date I choose"]], "seg"),
      A.when === "date" ? h("div", { class: "input end-date field" }, h("input", { type: "datetime-local", "aria-label": "Date and time of the first purchase", "data-adv": "date", value: A.date ||= tomorrow(), min: localText(Date.now() / 1000), oninput: (e) => { A.date = e.target.value; update(); } })) : null,
      input("times", "How many purchases (optional)", "purchases", whole("12", 1), { inputmode: "numeric", placeholder: "no end" }),
      input("most", "Never pay more than (optional)", "tUSD", price, { placeholder: "none" }),
      pick("If a purchase was missed", "late", [["ask", "Ask me"], ["buy", "Buy once when I am back"]], "seg"),
      box("stay", "Keep my trading key unlocked between the purchases", "Then this page can buy by itself, but anybody at this computer can trade too. Without it, the page asks for your key each time."),
    ] : [
      h("p", { class: "hint first" }, "Puts orders at even steps between two prices. Each step buys when the price falls to it and sells one step higher, again and again. It earns when the price moves up and down inside the range."),
      risk(),
      input("low", "Lowest price", "tUSD", price), input("high", "Highest price", "tUSD", price),
      h("div", { class: "field" }, h("span", { class: "label" }, "Or around the price now"), h("div", { class: "seg many", role: "group", id: "around" }, AROUND.map((pct) => h("button", { type: "button", onclick: () => range(pct) }, `± ${pct}%`)))),
      input("n", "Number of steps", "steps", whole("10", STEPS.least), { inputmode: "numeric" }),
      h("div", { "data-auto": "cash" }, input("cash", "tUSD to use", "tUSD", cents, { placeholder: "0.00" })), bar.el,
      box("own", `Use ${u.sym} that I already have for the sales`, `Otherwise the grid buys the ${u.sym} it needs right away.`),
    ];
    const el = [
      h("div", { class: "seg", role: "tablist", id: "autoKinds" }, [[REGULAR, "Buy regularly"], [GRID, "Grid"]].map(([k, label]) => h("button", { type: "button", class: A.kind === k ? "on" : "", onclick: () => { A.kind = k; draw(); } }, label))),
      ...fields,
      err = h("div", { class: "err" }), sum, again,
      h("button", { class: "btn btn-lg btn-buy mt", type: "button", id: "autoGo", disabled: ready ? null : true, onclick: submit }, start),
      regular ? h("p", { class: "hint" }, "Each purchase is a market order: it takes the best offers in the book, up to 1% above the best one.") : h("div", { class: "note info mt" }, h("div", {}, STAYS, h("div", { class: "small mt" }, AWAKE))),
    ];
    return { el, update };
  }
  const tomorrow = () => { const d = new Date(Date.now() + 86_400_000); d.setHours(9, 0, 0, 0); return localText(d.getTime() / 1000); };

  // ---------------------------------------------------------------- the card of the orders at work

  const name = (p, u) => (p.kind === REGULAR ? `Buy ${u.sym} for ${usd(p.money)} tUSD ${often(p)}` : `Grid in ${u.sym}, ${u.price(p.low)} to ${u.price(p.high)} tUSD`);
  const count = (p, u) => (!p.done ? (p.ended ? "Nothing was bought." : "Nothing bought yet.") :
    `${p.bought === 1 ? "1 purchase" : `${p.bought} purchases`}: ${veil(u.amt(p.done))} ${u.sym} for ${veil(usd(p.cost))} tUSD, at ${u.price(average(p.cost, p.done))} tUSD on average.`);
  // left is what a grid holds, and result what it has gained or lost if that were sold at the price now.
  const holds = (p, u) => `${veil(u.amt(Math.max(0, p.coin)))} ${u.sym}`;
  const result = (p) => { const now = worth(p.fut); return now === null && p.coin ? null : p.cash - p.fees + p.coin * Number(now || 0); };

  // told is the message when one ends, needs the trader or has bought. what: see autorun.js.
  function told({ p, what }) {
    const u = unitOf(p.fut), it = name(p, u);
    if (what === "bought") return `Regular purchase: ${veil(u.amt(p.last.lots))} ${u.sym} for ${veil(usd(p.last.cost))} tUSD.`;
    if (what === "missed") return `A regular purchase of ${u.sym} was missed. Open the exchange page to buy it now or to leave it out.`;
    if (what === "due") return `A regular purchase of ${u.sym} is due. Unlock your trading key.`;
    if (what === "dear") return `A regular purchase of ${u.sym} was left out: the price was above your highest one.`;
    if (p.state === PAUSED) return `${it} is paused. ${p.why}`;
    return `${it} has ended. ${p.kind === REGULAR ? count(p, u) : p.coin > 0 ? `It leaves ${holds(p, u)} in your account.` : "All its coins are sold."}`;
  }

  // row is one on the card, for advanced.js, which draws the frame and says what its parts are.
  function row(p, open) {
    const u = unitOf(p.fut);
    const lost = p.blind ? `The answer to an order for ${u.amt(p.blind)} ${u.sym} was lost on the way. It counts as traded here; your balances show what it did.` : "";
    if (p.kind === REGULAR) {
      const more = p.state === RUN && !p.ended, next = !more ? "" : p.want ? "A purchase is due now." : `Next purchase on ${day(nextOf(p))}.`;
      return { name: name(p, u), waits: more && !open && !!p.want, pause: more,
        body: [h("div", { class: "small muted" }, [count(p, u), p.times ? `${p.bought} of ${p.times} purchases made.` : "", p.out ? `Left out: ${p.out}.` : "", p.most ? `Never at a price above ${u.price(p.most)} tUSD.` : "", p.note, lost, p.why].filter(Boolean).join(" ")),
          next ? h("div", { class: "small" }, h("b", {}, next), " ", p.want ? "" : open || !p.stay ? "This page has to be open then." : "This page has to be open then, and your trading key unlocked.") : null, more && p.miss ? missed(p) : null] };
    }
    const gain = result(p), kv = (k, v, cls = "") => [h("dt", {}, k), h("dd", { class: cls }, v)];
    return { name: name(p, u), waits: p.state === RUN && !open, stopping: !!p.ending && !p.ended,
      body: [h("dl", { class: "kv grid-kv" }, kv("Steps that bought and sold", String(p.rounds)), kv("Earned by them, after fees", `${veil(signed(p.gain))} tUSD`, tone(p.gain)),
        kv(p.ended ? "Left in your account" : "Coins it holds", holds(p, u)), gain === null ? null : kv("Result with these coins at the price now", `${veil(signed(gain))} tUSD`, tone(gain)),
        p.ended ? null : kv("Orders in the book", String(p.cells.filter((x) => x.seq).length + (p.first?.seq ? 1 : 0)))),
        [p.note, lost, p.why].some(Boolean) ? h("div", { class: "small muted" }, [p.note, lost, p.why].filter(Boolean).join(" ")) : null] };
  }

  // ---------------------------------------------------------------- purchases that were missed

  const settle = (p, buy) => async () => {
    try {
      if (buy) await unlock();
      if (!(await run.settle(p.id, buy))) throw new Error("Another tab of this browser runs this plan. Answer there.");
      if (buy) await run.step();
      else toast("Left out. The next purchase comes at its time.", "ok");
    } catch (e) { toast(e.message, "bad"); }
    draw();
  };
  function missed(p) {
    const { miss } = p, u = unitOf(p.fut), one = miss.n === 1;
    return h("div", { class: "note warn missed" }, h("div", {},
      h("b", {}, one ? `You missed a purchase: ${u.sym} for ${usd(p.money)} tUSD.` : `You missed ${miss.n} purchases: each ${u.sym} for ${usd(p.money)} tUSD.`), " ",
      one ? `It was due on ${day(miss.to)}.` : `They were due from ${day(miss.from)} to ${day(miss.to)}.`, " ",
      miss.why || "This page was closed then, or your trading key was locked.", " ",
      one ? "Nothing was bought." : "Nothing was bought. You can make up for one of them.", " ",
      p.ended ? "" : `The next purchase is on ${day(nextOf(p))}.`,
      h("div", { class: "links" }, h("button", { class: "btn-link", type: "button", onclick: settle(p, true) }, one ? "Buy it now" : "Buy one now"),
        h("button", { class: "btn-link", type: "button", onclick: settle(p, false) }, one ? "Leave it out" : "Leave them out"))));
  }

  // notice writes into `box`, which every page shows: purchases that were missed, one that waits for the trading key, and those
  // of the trader's other accounts, which nobody looks after while this one is open.
  function notice(box, open) {
    const plans = (list) => list.filter((p) => p.kind === REGULAR && p.state === RUN), now = Date.now();
    const list = plans(run.list()).filter((p) => p.miss || (p.want && !open));
    const away = plans(run.away()).filter((p) => p.miss || p.want || dueBy(p, now) > p.k).map((p) => ({ p, at: other(p) })).filter((o) => o.at);
    const key = JSON.stringify([document.documentElement.lang, list.map((p) => [p.id, p.miss, !!p.want && !open, p.k]), away.map((o) => [o.p.id, o.at.name])]);
    if (box.dataset.key === key) return; // written anew only when it says something else, so that a button never goes away under a finger
    box.dataset.key = key;
    box.hidden = !list.length && !away.length;
    box.replaceChildren(...[...list.flatMap((p) => [
      p.want && !open ? h("div", { class: "note warn" }, h("div", {}, h("b", {}, `A purchase is due now: ${unitOf(p.fut).sym} for ${usd(p.money)} tUSD.`), " ",
        p.want.late ? "" : `Unlock your trading key by ${day(p.want.due + LATE)}, or the purchase counts as missed.`,
        h("div", { class: "links" }, h("button", { class: "btn-link", type: "button", onclick: async () => { try { await unlock(); await run.step(); } catch (e) { toast(e.message, "bad"); } draw(); } }, "Unlock")))) : null,
      p.miss ? missed(p) : null]),
    ...away.map(({ p, at }) => h("div", { class: "note warn" }, h("div", {}, h("b", {}, `A purchase in ${at.name} is due or was missed: ${unitOf(p.fut).sym} for ${usd(p.money)} tUSD.`), " ",
      "Regular purchases run only while their account is open.",
      h("div", { class: "links" }, h("button", { class: "btn-link", type: "button", onclick: at.open }, "Open that account")))))].filter(Boolean));
  }

  return { form, row, told, notice, open: (kind) => { A.kind = kind; } };
}

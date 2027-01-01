// The page "Study": the reader puts a trading rule together with And and Or and tests it on past prices (specs/study.md).
// study.js counts, pastprices.js brings the prices. Nothing is signed, sent or traded here.
import { STEPS, even, ticks } from "./chart.js";
import * as fmt from "./format.js";
import { BadFile, EXAMPLES, LEAST, MOST, coarser, example, readFile, traded, whole } from "./pastprices.js";
import { stepper } from "./stepper.js";
import { ABOVE, AVERAGE, BANDS, BELOW, DOWN, GAIN, HELD, HIGH, LEVEL, LOSS, MACD, MOVE, RSI, TRAIL, TWO, UP, lines, run, thin, warmth } from "./study.js";

const STORE = "zycord.study", FILE = "file", OWN = "own:", FEW = 10, SHOWN = 20, BOXES = 6, IN_BOX = 6;
const BIGGEST = 60 * 1024 * 1024; // bytes of a file
const LENGTHS = STEPS.filter(([s]) => s >= 3600);

// ---------------------------------------------------------------- the studies

const CROSS = [[ABOVE, "is above"], [BELOW, "is below"], [UP, "crosses above"], [DOWN, "crosses below"]];
const four = (how, above, below, up, down) => ({ [ABOVE]: above, [BELOW]: below, [UP]: up, [DOWN]: down })[how];
const count = (name, label = "candles", top = 500, low = 1) => ({ name, label, dec: 0, low, top, by: "1" });
const percent = (name, top) => ({ name, label: "%", dec: 2, low: 0.1, top, by: "0.5" });

// Each study: its name and what it asks, what it starts with, the fields that the reader can change, and its sentence.
export const STUDIES = {
  [AVERAGE]: { name: "Price and average", what: "Is the price above or below its average? The average of 200 days is a well-known one.", start: { how: ABOVE, n: "200", exp: false }, how: CROSS, exp: true, nums: { n: count("Candles in the average") },
    says: (c) => (c.exp ? four(c.how, `The price is above its exponential average of ${c.n} candles`, `The price is below its exponential average of ${c.n} candles`, `The price crosses above its exponential average of ${c.n} candles`, `The price crosses below its exponential average of ${c.n} candles`) :
      four(c.how, `The price is above its average of ${c.n} candles`, `The price is below its average of ${c.n} candles`, `The price crosses above its average of ${c.n} candles`, `The price crosses below its average of ${c.n} candles`)) },
  [TWO]: { name: "Two averages", what: "Is a short average above or below a long one? It shows which way the market goes.", start: { how: ABOVE, n: "20", m: "50" }, how: CROSS, nums: { n: count("Candles in the first average"), m: count("Candles in the second average") },
    says: (c) => four(c.how, `The average of ${c.n} candles is above the average of ${c.m}`, `The average of ${c.n} candles is below the average of ${c.m}`, `The average of ${c.n} candles crosses above the average of ${c.m}`, `The average of ${c.n} candles crosses below the average of ${c.m}`) },
  [RSI]: { name: "RSI", what: "From 0 to 100: how strong the rises were against the falls. Below 30 many call a market oversold, above 70 overbought.", start: { how: BELOW, at: "30", n: "14" }, how: CROSS, nums: { at: { name: "RSI value", label: "", dec: 2, low: 1, top: 99, by: "1" }, n: count("Candles in the RSI", "candles", 200, 2) },
    says: (c) => four(c.how, `RSI of ${c.n} candles is above ${c.at}`, `RSI of ${c.n} candles is below ${c.at}`, `RSI of ${c.n} candles crosses above ${c.at}`, `RSI of ${c.n} candles crosses below ${c.at}`) },
  [MACD]: { name: "MACD", what: "Two averages of 12 and 26 candles and their distance, against a signal line of 9.", start: { how: UP }, how: CROSS, nums: {},
    says: (c) => four(c.how, "MACD is above its signal line", "MACD is below its signal line", "MACD crosses above its signal line", "MACD crosses below its signal line") },
  [BANDS]: { name: "Bollinger bands", what: "Has the price left its usual range? The bands lie around the average of 20 candles.", start: { how: BELOW }, how: [[BELOW, "below the lower band"], [ABOVE, "above the upper band"]], nums: {},
    says: (c) => (c.how === BELOW ? "The price is below the lower Bollinger band" : "The price is above the upper Bollinger band") },
  [MOVE]: { name: "Rise or fall in percent", what: "Has the price moved by so much within some candles?", start: { how: DOWN, pct: "10", n: "7" }, how: [[DOWN, "fell by"], [UP, "rose by"]], nums: { pct: percent("Percent", 1000), n: count("In how many candles") },
    says: (c) => (c.how === DOWN ? `The price is ${c.pct}% or more below where it was ${c.n} candles ago` : `The price is ${c.pct}% or more above where it was ${c.n} candles ago`) },
  [HIGH]: { name: "New high or new low", what: "Is the price higher, or lower, than at any time in the candles before?", start: { how: UP, n: "50" }, how: [[UP, "a new high"], [DOWN, "a new low"]], nums: { n: count("Candles to look back") },
    says: (c) => (c.how === UP ? `The price is above the highest price of the ${c.n} candles before` : `The price is below the lowest price of the ${c.n} candles before`) },
  [LEVEL]: { name: "A fixed price", what: "Is the price above or below a number that you choose?", start: { how: BELOW, at: "" }, how: CROSS.slice(0, 2), nums: { at: { name: "Price", label: "tUSD", dec: 8, low: 1e-8, top: 1e12, by: "1" } },
    says: (c) => (c.how === ABOVE ? `The price is above ${c.at || "…"} tUSD` : `The price is below ${c.at || "…"} tUSD`) },
  [LOSS]: { sell: true, name: "Stop a loss", what: "Sells when the price is so much below what you paid.", start: { pct: "5" }, nums: { pct: percent("Percent", 99) }, says: (c) => `The loss since buying reaches ${c.pct}%` },
  [GAIN]: { sell: true, name: "Take a gain", what: "Sells when the price is so much above what you paid.", start: { pct: "10" }, nums: { pct: percent("Percent", 10000) }, says: (c) => `The gain since buying reaches ${c.pct}%` },
  [TRAIL]: { sell: true, name: "Fall from the top", what: "Sells when the price falls so much from its highest since you bought.", start: { pct: "15" }, nums: { pct: percent("Percent", 99) }, says: (c) => `The price falls ${c.pct}% from its highest since buying` },
  [HELD]: { sell: true, name: "After some time", what: "Sells when you have held for so many candles.", start: { n: "30" }, nums: { n: count("Candles to hold", "candles", 5000) }, says: (c) => `${c.n} candles have passed since buying` },
};
const fresh = (kind, change) => ({ kind, ...STUDIES[kind].start, ...change });

// Rules to start from.
const READY = [
  ["dip", "Buy after a fall", { buy: [[fresh(RSI), fresh(AVERAGE)]], sell: [[fresh(RSI, { how: ABOVE, at: "70" })], [fresh(LOSS)]] }],
  ["trend", "Follow the trend", { buy: [[fresh(TWO)]], sell: [[fresh(TWO, { how: BELOW })]] }],
  ["new", "Buy a new high", { buy: [[fresh(HIGH)]], sell: [[fresh(TRAIL)]] }],
];

// numbers turns what stands in the fields of a condition into a condition of study.js, or says what is wrong: { bad }.
export function numbers(c) {
  const s = STUDIES[c.kind], out = { kind: c.kind, ...(s.how ? { how: c.how } : {}), ...(s.exp ? { exp: !!c.exp } : {}) };
  for (const [k, f] of Object.entries(s.nums)) {
    const u = fmt.toUnits(c[k], f.dec), v = u === null ? NaN : Number(u) / 10 ** f.dec;
    if (!(v >= f.low && v <= f.top)) return { bad: f.label === "tUSD" ? "Enter a price." : `Choose a number from ${f.low} to ${f.top.toLocaleString("en-US")}.` };
    out[k] = v;
  }
  return c.kind === TWO && out.n === out.m ? { bad: "Choose two different averages." } : out;
}

// known says whether a kept list of boxes is one that this page can show: what the browser kept may be from another version.
const known = (boxes, sell) => Array.isArray(boxes) && boxes.length <= BOXES && boxes.every((b) => Array.isArray(b) && b.length && b.length <= IN_BOX && b.every((c) => { const s = STUDIES[c?.kind]; return s && (sell || !s.sell) && (!s.how || s.how.some(([v]) => v === c.how)) && Object.keys(s.nums).every((k) => typeof c[k] === "string"); }));

// ---------------------------------------------------------------- how things read

const NS = "http://www.w3.org/2000/svg";
const node = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const dayOf = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const hourOf = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const when = (t, step) => { const d = new Date(t * 1000); return step % 86400 ? `${dayOf.format(d)}, ${hourOf.format(d)} UTC` : dayOf.format(d); };
const usd = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const priced = (v) => v.toLocaleString("en-US", v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 });
const share = (x) => { const v = Math.abs(x * 100), t = v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); return `${t === "0.0" ? "" : x < 0 ? "−" : "+"}${t}%`; };
const signed = (v) => `${Math.abs(v) < 0.005 ? "" : v < 0 ? "−" : "+"}${usd(Math.abs(v))} tUSD`;
const tone = (v) => (v > 0.00005 ? "gain" : v < -0.00005 ? "loss" : "");

const PRICES = 230, MONEY = 150, TOP = 10, GAP = 34, FOOT = 26, RIGHT = 78, TALL = TOP + PRICES + GAP + MONEY + FOOT;

// studyPage builds the page. api reads the exchange, unitOf(market) says how its prices read, and markets() lists what trades
// here: [[id, symbol]].
export function studyPage({ h, S, api, modal, unitOf, markets, store = globalThis.localStorage }) {
  const P = { buy: [], sell: [], source: EXAMPLES[0][0], step: 86400, money: "10000", fee: "", slip: "0.1", from: "", to: "", ...kept() };
  // got: the prices chosen, { base, step, candles, made, name }. R: the last test and what it was made with.
  let got = null, loading = 0, trouble = "", R = null, stale = false, all = false, at = null, wide = 0, file = null;

  function kept() {
    try {
      const k = JSON.parse(store.getItem(STORE) || "null");
      if (k && known(k.buy, false) && known(k.sell, true)) return { buy: k.buy, sell: k.sell, source: typeof k.source === "string" && k.source !== FILE ? k.source : EXAMPLES[0][0], step: LENGTHS.some(([s]) => s === k.step) ? k.step : 86400, ...(typeof k.money === "string" ? { money: k.money } : {}) };
    } catch { /* nothing readable */ }
    return structuredClone(READY[0][2]);
  }
  const keep = () => { try { store.setItem(STORE, JSON.stringify({ buy: P.buy, sell: P.sell, source: P.source, step: P.step, money: P.money })); } catch { /* a browser that keeps nothing */ } };
  const changed = () => { keep(); if (R) { stale = true; drawState(); } };

  // ------------------------------------------------------------ the rules

  const cards = { buy: h("div", { class: "card", id: "studyBuy" }), sell: h("div", { class: "card", id: "studySell" }) };
  const pick = (label, now, list, go) => h("select", { class: "coin", "aria-label": label, onchange: (e) => go(e.target.value) }, list.map(([v, text]) => h("option", { value: v, selected: v === now }, text)));

  // row is a condition: its sentence, and the fields to change it.
  function row(side, b, i) {
    const c = P[side][b][i], s = STUDIES[c.kind], says = h("b", { class: "study-says" }), err = h("div", { class: "err" });
    const look = () => { says.textContent = s.says(c); err.textContent = numbers(c).bad ?? ""; };
    const edit = (k, v) => { c[k] = v; look(); changed(); };
    const field = ([k, f]) => {
      const el = h("input", { inputmode: f.dec ? "decimal" : "numeric", value: c[k], placeholder: "0", "aria-label": f.name, "data-study": k, oninput: () => edit(k, el.value.trim()) });
      return h("div", { class: `input ${f.label === "tUSD" ? "long" : ""}` }, el, f.label ? h("span", { class: "unit" }, f.label) : null, stepper(h, el, f.name, f.label, () => ({ by: f.by, dec: f.dec, min: String(f.low) })));
    };
    look();
    return h("div", { class: "study-if", "data-kind": c.kind }, h("div", { class: "study-line" }, says,
      h("button", { class: "study-x", type: "button", title: "Remove", "aria-label": "Remove", onclick: () => { P[side][b].splice(i, 1); if (!P[side][b].length) P[side].splice(b, 1); drawSide(side); changed(); } }, "×")),
    h("div", { class: "study-fields" }, s.how ? pick("How", c.how, s.how, (v) => edit("how", v)) : null,
      s.exp ? pick("Kind of average", c.exp ? "exp" : "plain", [["plain", "plain average"], ["exp", "exponential average"]], (v) => edit("exp", v === "exp")) : null, Object.entries(s.nums).map(field)), err);
  }

  // choose lists the studies. put(kind) adds the one that is pressed.
  function choose(side, title, put) {
    const list = (sell) => h("div", { class: "study-list" }, Object.entries(STUDIES).filter(([, s]) => !!s.sell === sell).map(([kind, s]) =>
      h("button", { type: "button", "data-add": kind, onclick: () => { put(fresh(kind)); box.close(); drawSide(side); changed(); } }, h("b", {}, s.name), h("span", {}, s.what))));
    const box = modal(h("h2", {}, title), side === "sell" ? [h("h3", {}, "About what you bought"), list(true), h("h3", {}, "About the market")] : null, list(false),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel")));
    document.querySelector("#modal .study-list button")?.focus();
  }

  function drawSide(side) {
    const boxes = P[side], buy = side === "buy", most = Math.max(0, ...boxes.map((b) => b.length));
    const add = (word, id, title, put) => h("button", { class: `study-add ${id}`, type: "button", "data-join": id, onclick: () => choose(side, title, put) }, word);
    cards[side].replaceChildren(h("h2", {}, buy ? "Buy when" : "Sell when"),
      h("p", { class: "hint first study-how" }, !boxes.length ? (buy ? "Add the first study. Then join more of them with And or Or." : "Without a study here the test buys once and keeps.") :
        boxes.length > 1 ? (most > 1 ? "One box is enough. Inside a box everything has to be true at the same moment." : "One of these is enough.") : most > 1 ? "All of these have to be true at the same moment." : "This alone is enough. Join more studies with And or Or."),
      ...boxes.flatMap((b, k) => [k ? h("div", { class: "study-or" }, h("span", { "data-say": "Or, in a study" }, "Or")) : null,
        h("div", { class: "study-box", role: "group" }, b.flatMap((_, i) => [i ? h("div", { class: "study-and", "data-say": "And, in a study" }, "And") : null, row(side, k, i)]),
          b.length < IN_BOX ? add(h("span", { "data-say": "And, in a study" }, "And"), "and", "And: what else has to be true?", (c) => b.push(c)) : null)]).filter(Boolean),
      !boxes.length ? h("button", { class: "btn btn-ghost", type: "button", "data-join": "first", onclick: () => choose(side, "Add a study", (c) => boxes.push([c])) }, "Add a study") :
        boxes.length < BOXES ? add(h("span", { "data-say": "Or, in a study" }, "Or"), "or", buy ? "Or: what else is a reason to buy?" : "Or: what else is a reason to sell?", (c) => boxes.push([c])) : "");
  }

  const ready = h("div", { class: "study-ready" }, h("span", { class: "muted small" }, "Start from an example:"),
    READY.map(([id, name, rules]) => h("button", { type: "button", "data-ready": id, onclick: () => { Object.assign(P, structuredClone(rules)); drawSide("buy"); drawSide("sell"); changed(); } }, name)),
    h("button", { type: "button", "data-ready": "empty", onclick: () => { Object.assign(P, { buy: [], sell: [] }); drawSide("buy"); drawSide("sell"); changed(); } }, "Start empty"));

  // ------------------------------------------------------------ the prices

  const source = h("select", { class: "coin", id: "studySource", "aria-label": "Prices", onchange: () => { P.source = source.value; Object.assign(P, { from: "", to: "" }); load(); changed(); } });
  const fileIn = h("input", { type: "file", id: "studyFile", accept: ".csv,.txt,.tsv,text/csv,text/plain", "aria-label": "Price file", onchange: () => open(fileIn.files[0]) });
  const fileRow = h("div", { class: "field", id: "studyFileRow" }, fileIn, h("p", { class: "hint" }, "A table (CSV) with a line for each day or hour: its time and its price, or open, high, low and close. Many exchanges and price sites offer such files to download. Yours is read in this browser only: it is not sent and not kept."));
  const about = h("p", { class: "hint", id: "studyAbout" }), lengths = h("div", { class: "seg many", role: "group", "aria-label": "Length of a candle" });
  const date = (k, label, say) => h("label", { class: "field" }, h("span", { "data-say": say }, label), h("input", { type: "date", id: `study-${k}`, onchange: (e) => { P[k] = e.target.value; changed(); } }));
  const dates = [date("from", "From", "From this date"), date("to", "To", "To this date")];
  const money = h("input", { inputmode: "decimal", id: "studyMoney", value: P.money, "aria-label": "Money to start with", oninput: () => { P.money = money.value.trim(); changed(); } });
  const fee = h("input", { inputmode: "decimal", id: "studyFee", "aria-label": "Fee for each trade", oninput: () => { P.fee = fee.value.trim(); changed(); } });
  const slip = h("input", { inputmode: "decimal", id: "studySlip", value: P.slip, "aria-label": "Worse price for each trade", oninput: () => { P.slip = slip.value.trim(); changed(); } });
  const unit = (el, sym) => h("div", { class: "input" }, el, h("span", { class: "unit" }, sym));
  const go = h("button", { class: "btn btn-lg", type: "button", id: "studyGo", onclick: () => test() }, "Test it"), err = h("div", { class: "err", id: "studyErr", role: "alert" });
  const setup = h("div", { class: "card mt", id: "studySetup" }, h("h2", {}, "Test it on past prices"), h("div", { class: "study-setup" },
    h("div", {}, h("div", { class: "field" }, h("span", { class: "label" }, "Prices"), source), fileRow, about),
    h("div", {}, h("div", { class: "field" }, h("span", { class: "label" }, "Length of a candle"), lengths), h("div", { class: "study-dates" }, dates)),
    h("div", {}, h("div", { class: "field" }, h("span", { class: "label" }, "Money to start with"), unit(money, "tUSD")),
      h("details", { class: "field" }, h("summary", {}, "Fee and price of each trade"),
        h("div", { class: "field mt" }, h("span", { class: "label" }, "Fee for each trade"), unit(fee, "%")),
        h("div", { class: "field" }, h("span", { class: "label" }, "Worse price for each trade"), unit(slip, "%")),
        h("p", { class: "hint" }, "A market order takes the offers that are there, so it gets a slightly worse price than the chart shows.")))), err, go);

  const madeUp = () => EXAMPLES.some(([k]) => k === P.source);
  const sources = () => [...EXAMPLES.map(([k, name]) => [k, name, "Made-up prices"]), [FILE, "A price file that you open", "Your own prices"]];

  function drawSources() {
    const list = sources(), key = JSON.stringify(list);
    if (!list.some(([k]) => k === P.source)) P.source = EXAMPLES[0][0];
    if (source.dataset.key !== key) {
      source.dataset.key = key;
      source.replaceChildren(...[...new Set(list.map(([, , g]) => g))].map((g) => h("optgroup", { label: g }, list.filter((x) => x[2] === g).map(([k, name]) => h("option", { value: k, translate: k.startsWith(OWN) ? "no" : null }, madeOf(k) ? `${name} (made up)` : name)))));
    }
    source.value = P.source;
  }
  const madeOf = (k) => EXAMPLES.some(([e]) => e === k);

  function drawPrices() {
    const own = P.source.startsWith(OWN), base = own ? 3600 : got?.base;
    fileRow.hidden = P.source !== FILE;
    lengths.replaceChildren(...LENGTHS.map(([s, name]) => { const fits = !base || (s >= base && s % base === 0); return h("button", { type: "button", class: s === P.step ? "on" : "", "aria-pressed": String(s === P.step), disabled: fits ? null : true, onclick: () => { P.step = s; load(); changed(); } }, name); }));
    const c = got?.candles, [a, b] = c?.length ? [iso(c[0].time), iso(c.at(-1).time)] : ["", ""];
    dates.forEach((d, i) => { const el = d.lastChild, k = i ? "to" : "from"; Object.assign(el, { min: a, max: b, disabled: !a, value: P[k] || (i ? b : a) }); });
    about.textContent = loading ? "Reading the prices…" : trouble || (!c ? (P.source === FILE ? "Open a file to see what is in it." : "") :
      got.made ? "These prices are made up. They belong to no real coin." : `${c.length.toLocaleString("en-US")} candles, from ${dayOf.format(c[0].time * 1000)} to ${dayOf.format(c.at(-1).time * 1000)}.`);
    about.classList.toggle("err", !!trouble && !loading);
    go.disabled = !c || loading > 0;
  }

  // load brings the prices chosen, in candles of the length chosen.
  let turn = 0;
  async function load() {
    const mine = ++turn, src = P.source;
    got = null; trouble = ""; loading = 0;
    try {
      if (madeUp()) got = { made: true, base: 14400, name: EXAMPLES.find(([k]) => k === src)[1], ...fit(example(src), 14400) };
      else if (src === FILE) { if (file) got = { base: file.step, name: file.name, ...fit(file.candles, file.step) }; }
      else {
        const id = Number(src.slice(OWN.length)), u = unitOf(id);
        loading = 1;
        drawPrices();
        const candles = await traded({ api, market: id, step: P.step, price: (raw) => Number(u.price(raw).replace(/,/g, "")) });
        if (mine !== turn) return;
        if (candles.length < LEAST) trouble = `There are only ${candles.length} candles of ${u.sym} on this exchange so far. A test needs at least ${LEAST}. Shorter candles may be enough, or choose other prices.`;
        else got = { made: S.cfg.mode === "sandbox", base: 3600, name: u.sym, step: P.step, candles }; // a sandbox trades with itself
      }
    } catch (e) {
      if (mine !== turn) return;
      trouble = e instanceof BadFile ? e.message : "The prices could not be read. Try again in a moment.";
    }
    loading = 0;
    drawPrices();
  }

  // fit joins candles to the length chosen, or to the next longer one that the prices allow.
  function fit(candles, base) {
    const can = LENGTHS.map(([s]) => s).filter((s) => s >= base && s % base === 0), step = can.includes(P.step) ? P.step : can.find((s) => s > P.step) ?? can.at(-1);
    if (!step) throw new BadFile("Its prices are more than a day apart. Use a file with a price for each day or hour.");
    const list = coarser(candles, step), span = (list.at(-1).time - list[0].time) / step;
    if (span > MOST) throw new BadFile("That is too much for one test. Choose longer candles.");
    if (list.length < LEAST) throw new BadFile(`There are only ${list.length} candles of this length. A test needs at least ${LEAST}. Choose shorter candles.`);
    if (list.length < span * 0.5) throw new BadFile("More than half of its prices are missing.");
    P.step = step;
    return { step, candles: whole(list, step) };
  }

  async function open(f) {
    if (!f) return;
    file = null;
    Object.assign(P, { from: "", to: "" });
    try {
      if (f.size > BIGGEST) throw new BadFile("The file is too big. Use one with a price for each hour or day.");
      file = { name: f.name, ...readFile(await f.text()) };
    } catch (e) {
      got = null;
      trouble = e instanceof BadFile ? e.message : "The file could not be read.";
      drawPrices();
      changed();
      return;
    }
    await load();
    changed();
  }

  // ------------------------------------------------------------ the test

  const bad = (text) => { err.textContent = text; err.scrollIntoView({ block: "nearest" }); };
  function test() {
    err.textContent = "";
    if (!got) return;
    if (!P.buy.length) return bad("Say first when to buy.");
    const buy = P.buy.map((b) => b.map(numbers)), sell = P.sell.map((b) => b.map(numbers));
    if ([...buy, ...sell].flat().some((c) => c.bad)) return bad("Correct the fields marked in red first.");
    const read = (t, dec, low, top) => { const u = fmt.toUnits(t, dec), v = u === null ? NaN : Number(u) / 10 ** dec; return v >= low && v <= top ? v : null; };
    const start = read(P.money, 2, 1, 1e9), feeNow = read(P.fee, 4, 0, 10), slipNow = read(P.slip, 4, 0, 10);
    if (start === null) return bad("Enter how much money the test starts with, from 1 to 1,000,000,000 tUSD.");
    if (feeNow === null || slipNow === null) return bad("The fee and the worse price can be from 0% to 10%.");
    const at0 = P.from ? Date.parse(`${P.from}T00:00:00Z`) / 1000 : -Infinity, at1 = P.to ? Date.parse(`${P.to}T00:00:00Z`) / 1000 + 86399 : Infinity;
    if (at0 > at1) return bad("The first day is after the last one.");
    const r = run({ candles: got.candles, buy, sell, from: at0, to: at1, money: start, fee: feeNow / 100, slip: slipNow / 100 }), warm = warmth([...buy, ...sell]);
    if (!r || r.last - r.first < FEW) return bad(warm ? `Too few candles are left: the first ${warm} only prepare the averages. Choose an earlier start, a later end or shorter averages.` : "Too few candles are left. Choose an earlier start or a later end.");
    R = { ...r, money: start, sell: structuredClone(P.sell), got, lines: lines(got.candles, [...buy, ...sell]), late: got.candles[r.first].time > Math.max(at0, got.candles[0].time) ? warm : 0 };
    stale = all = false;
    at = null;
    drawResult();
    result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ------------------------------------------------------------ the result

  const state = h("div", { class: "note warn", id: "studyStale", hidden: true }, "You changed something since this test. Press “Test it” for the new result.");
  const head = h("div", {}), tiles = h("div", { class: "grid tiles", id: "studyTiles" }), notes = h("div", { class: "study-notes" });
  const svg = node("svg", { class: "chart", role: "img", height: TALL, tabindex: "0", id: "studyChart" }), reading = h("div", { class: "chart-read" }), legend = h("div", { class: "chart-more study-legend" });
  const years = h("div", { class: "card" }), trades = h("div", { class: "card", id: "studyTrades" });
  const body = h("div", {}, head, tiles, notes, h("div", { class: "card mt" }, h("h2", {}, "Every trade on the chart"), legend, reading, svg, h("p", { class: "hint" }, "▲ bought, ▼ sold. Move over the chart, or use the arrow keys, to read each candle.")), h("div", { class: "study-tables mt" }, trades, years));
  const result = h("section", { id: "studyResult", hidden: true, "aria-label": "Result" }, state, body);
  const drawState = () => { state.hidden = !stale; body.classList.toggle("old", stale); };

  function drawResult() {
    const { candles, step, made, name } = R.got, tile = (label, value, cls, ...subs) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: `value ${cls}` }, value), subs.filter(Boolean).map((s) => h("div", { class: "sub" }, s)));
    result.hidden = false;
    drawState();
    head.replaceChildren(h("h2", { class: "study-title" }, "Result"), made ? h("div", { class: "note bad", id: "studyMadeUp", "data-both": "" }, "Made-up prices: this result says nothing about Bitcoin, ZCD or any other real coin. It only shows how your rules work.") : "",
      h("p", { class: "muted" }, h("span", { translate: made ? null : "no" }, name), " · ", h("span", {}, `From ${when(candles[R.first].time, step)} to ${when(candles[R.last].time, step)}`)));
    const diff = R.end / R.money - 1, other = R.kept / R.money - 1, lost = R.closed - R.won, paper = made ? " (made up)" : "";
    tiles.replaceChildren(
      tile(`Your rules${paper}`, share(diff), tone(diff), `${usd(R.money)} tUSD became ${usd(R.end)} tUSD`),
      tile(`Buying once and keeping${paper}`, share(other), tone(other), `${usd(R.money)} tUSD became ${usd(R.kept)} tUSD`),
      tile("Biggest fall on the way", share(-R.fall), tone(-R.fall), `Buying once and keeping: ${share(-R.keptFall)}`),
      tile("Trades", String(R.trades.length), "", R.closed ? `${R.won} with a gain, ${lost} with a loss` : null, R.open ? "The last one is still open." : null),
      tile("Fees paid", `${usd(R.fees)} tUSD`, "", "Already taken off the result"),
      tile("Time with coins", `${Math.round(R.inside * 100)}%`, "", "The rest of the time it waits in tUSD."));
    Object.assign(tiles.dataset, { end: R.end, kept: R.kept, trades: R.trades.length }); // for the browser test
    notes.replaceChildren(...[
      !R.trades.length ? h("div", { class: "note info" }, "Your rules never bought in this time.") : R.trades.length < FEW ? h("div", { class: "note info" }, R.trades.length === 1 ? "Only one trade: too few to tell skill from luck." : `Only ${R.trades.length} trades: too few to tell skill from luck.`) : null,
      R.late ? h("div", { class: "note info" }, `The test starts on ${when(candles[R.first].time, step)}, because the first ${R.late} candles only prepare the averages.`) : null,
      h("div", { class: "note warn", "data-both": "" }, "Good results in the past do not promise a profit in the future. The more often you change your rules until they fit old prices, the less the result says about new ones."),
    ].filter(Boolean));
    legend.replaceChildren(key("worth", "Your rules"), key("keep", "Buying once and keeping"), key("plain", "Price"), ...R.lines.filter((l, i, a) => !l.band || a.findIndex((x) => x.band) === i).map((l, i) => key(l.band ? "i4" : `i${1 + (i % 3)}`, l.band ? "Bollinger bands" : l.exp ? `Exponential average of ${l.n} candles` : `Average of ${l.n} candles`)));
    drawChart();
    drawTrades();
    years.replaceChildren(h("h2", {}, "Year by year"), h("table", { id: "studyYears" }, h("tr", {}, h("th", {}, "Year"), h("th", { class: "num" }, "Your rules"), h("th", { class: "num" }, "Buying once and keeping")),
      R.years.map((y) => h("tr", {}, h("td", {}, String(y.year)), h("td", { class: `num ${tone(y.study)}` }, share(y.study)), h("td", { class: `num ${tone(y.keep)}` }, share(y.keep))))),
    h("p", { class: "hint" }, "Rules that gain in one year only may have been lucky. The first and the last year can be shorter than a year."));
  }
  const key = (cls, text) => h("span", { class: "study-key" }, h("i", { class: cls }), h("span", {}, text));

  function drawTrades() {
    const { candles, step } = R.got, list = R.trades.toReversed(), shown = all ? list : list.slice(0, SHOWN), cell = (...x) => h("td", {}, x), small = (t) => h("div", { class: "muted small" }, t);
    trades.replaceChildren(h("h2", {}, "Trades"), !list.length ? h("div", { class: "empty" }, "None.") : h("div", { class: "table-wrap" }, h("table", {},
      h("tr", {}, h("th", {}, "Bought"), h("th", {}, "Sold"), h("th", { class: "num" }, "Gain or loss"), h("th", {}, "Why it sold")),
      shown.map((t) => h("tr", { "data-trade": t.buyAt, onpointerenter: () => see(t.sellAt ?? t.buyAt), onpointerleave: () => see(null) },
        cell(when(candles[t.buyAt].time, step), small(`at ${priced(t.buyPrice)} tUSD`)), t.sellAt === null ? cell("Still open", small(`now ${priced(t.sellPrice)} tUSD`)) : cell(when(candles[t.sellAt].time, step), small(`at ${priced(t.sellPrice)} tUSD`)),
        h("td", { class: `num ${tone(t.part)}` }, share(t.part), small(signed(t.gain))), h("td", { class: "small" }, t.sold === null ? "–" : R.sell[t.sold].map((c) => h("div", {}, STUDIES[c.kind].says(c)))))))),
    list.length > shown.length ? h("button", { class: "btn-link small", type: "button", id: "studyAll", onclick: () => { all = true; drawTrades(); } }, `Show all ${list.length} trades`) : "");
  }

  // ------------------------------------------------------------ the chart

  // scaleOf fits values into a panel: its lowest and highest, and round numbers between them.
  function scaleOf(lists, top, tall) {
    let lo = Infinity, hi = -Infinity;
    for (const l of lists) for (const [, v] of l) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (hi <= lo) { hi = lo * 1.01 + 1e-9; lo *= 0.99; }
    const air = (hi - lo) * 0.05, k = 10 ** Math.max(0, 3 - Math.floor(Math.log10(hi - lo)));
    lo = Math.max(0, lo - air); hi += air;
    const marks = ticks(lo * k, hi * k, 4).map((v) => v / k);
    return { y: (v) => top + ((hi - v) / (hi - lo)) * tall, marks, names: even(marks.map((v) => v.toLocaleString("en-US", { maximumFractionDigits: 8 }))) };
  }
  // days are the first days of months or years at which a line stands below the chart, or single days in a short test.
  function days(from, to, most) {
    const span = (to - from) / 86400, d = new Date(from * 1000), out = [];
    if (span < 45 * most / 2) { const by = Math.max(1, Math.ceil(span / most)) * 86400; for (let t = Math.ceil(from / 86400) * 86400; t <= to; t += by) out.push(t); return out; }
    const by = [1, 2, 3, 6, 12, 24, 60, 120].find((m) => span / 30.4 / m <= most) ?? 240;
    for (let m = Math.ceil((d.getUTCFullYear() * 12 + d.getUTCMonth() + 1e-9) / by) * by; ; m += by) { const t = Date.UTC(Math.floor(m / 12), m % 12, 1) / 1000; if (t > to) return out; if (t >= from) out.push(t); }
  }

  let X = null; // the scales of the drawing that is there
  function drawChart() {
    if (!R || !wide) return;
    const { candles, step } = R.got, right = wide - RIGHT, n = R.last - R.first, x = (i) => 4 + (i / n) * (right - 8), g = [], most = Math.max(50, Math.floor(right / 2));
    const part = (v) => thin(v.slice(R.first, R.last + 1), most), price = part(candles.map((c) => c.close)), extra = R.lines.map((l) => ({ ...l, p: part(l.v) })), worth = thin(R.worth, most), keepLine = thin(R.keep, most);
    const a = scaleOf([price, R.trades.flatMap((t) => [[0, t.buyPrice], [0, t.sellPrice]])], TOP, PRICES), low = TOP + PRICES + GAP, b = scaleOf([worth, keepLine], low, MONEY);
    const draw = (p, y) => p.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    for (const s of [a, b]) s.marks.forEach((v, i) => g.push(node("line", { x1: 0, x2: right, y1: s.y(v), y2: s.y(v), class: "g" }), node("text", { x: right + 8, y: s.y(v) + 4, class: "t" }, s.names[i])));
    const from = candles[R.first].time, until = candles[R.last].time;
    for (const t of days(from, until, Math.max(2, Math.floor(right / 110)))) { const px = x((t - from) / step); if (px > 34 && px < right - 34) g.push(node("text", { x: px, y: TALL - 6, "text-anchor": "middle", class: "t" }, dayOf.format(t * 1000))); }
    const clip = node("clipPath", { id: "studyClip" });
    clip.append(node("rect", { x: 0, y: TOP - 4, width: right, height: PRICES + 8 }));
    g.push(clip);
    if (R.got.made) for (const y of [TOP + 14, low + 14]) g.push(node("text", { x: 8, y, class: "study-mark" }, "Made-up prices")); // a picture of the chart alone says it too
    let plain = 0;
    for (const l of extra) g.push(node("path", { d: draw(l.p, a.y), class: `ind ${l.band ? "i4" : `i${1 + (plain++ % 3)}`}`, "clip-path": "url(#studyClip)" }));
    g.push(node("path", { d: draw(price, a.y), class: "study-price" }));
    g.push(node("text", { x: 4, y: low - 12, class: "t" }, "Your money in tUSD"), node("path", { d: draw(keepLine, b.y), class: "study-keep" }), node("path", { d: draw(worth, b.y), class: "study-worth" }));
    const size = R.trades.length > 60 ? 4 : 6, mark = (i, v, buy) => { const px = x(i - R.first), y = a.y(v), s = buy ? 1 : -1; return node("path", { d: `M${px} ${y + s * 3}l${size} ${s * size * 1.6}h${-2 * size}z`, class: `trade ${buy ? "bought" : "sold"}` }); };
    for (const t of R.trades) { g.push(mark(t.buyAt, t.buyPrice, true)); if (t.sellAt !== null) g.push(mark(t.sellAt, t.sellPrice, false)); }
    const cross = node("g", {});
    g.push(cross);
    svg.replaceChildren(...g);
    svg.setAttribute("aria-label", `Chart of the price and of your money: ${R.trades.length} trades. The arrow keys read each candle.`);
    X = { x, a, b, n, right, cross };
    see(at);
  }

  // see moves the cross to a candle and reads it; null takes it away.
  function see(i) {
    if (!X) return;
    at = i === null ? null : Math.max(R.first, Math.min(R.last, i));
    const { candles, step } = R.got, k = at ?? R.last, c = candles[k], px = X.x(k - R.first), here = R.trades.filter((t) => t.buyAt === k || t.sellAt === k);
    X.cross.replaceChildren(...(at === null ? [] : [node("line", { x1: px, x2: px, y1: TOP, y2: TALL - FOOT, class: "cross" }), node("circle", { cx: px, cy: X.a.y(c.close), r: 4, class: "study-dot price" }), node("circle", { cx: px, cy: X.b.y(R.keep[k - R.first]), r: 4, class: "study-dot keep" }), node("circle", { cx: px, cy: X.b.y(R.worth[k - R.first]), r: 4, class: "study-dot" })]));
    const pair = (name, v) => h("span", {}, h("span", {}, name), " ", h("b", { translate: "no" }, v));
    reading.replaceChildren(h("span", {}, when(c.time, step)), pair("Price", priced(c.close)), pair("Your rules", usd(R.worth[k - R.first])), pair("Buying once and keeping", usd(R.keep[k - R.first])),
      ...(at === null ? [] : here.flatMap((t) => [t.buyAt === k ? h("span", { class: "gain" }, `▲ Bought at ${priced(t.buyPrice)}`) : null, t.sellAt === k ? h("span", { class: "loss" }, `▼ Sold at ${priced(t.sellPrice)}`) : null]).filter(Boolean)));
  }
  svg.addEventListener("pointermove", (e) => { if (X) see(R.first + Math.round(((e.clientX - svg.getBoundingClientRect().left - 4) / (X.right - 8)) * X.n)); });
  svg.addEventListener("pointerleave", () => see(null));
  svg.addEventListener("blur", () => see(null));
  svg.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
    if (!by || !R) return;
    e.preventDefault();
    see((at ?? R.last) + by);
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== wide) { wide = w; drawChart(); } }).observe(svg);

  // ------------------------------------------------------------ the page

  const counted = [
    "A candle is a piece of time: a day, or some hours. Every study is looked at when a candle ends, and the trade is made at the start of the next one. So the test never knows a price before its time.",
    "It buys with all its money and sells everything. It holds one purchase at a time, never borrows and never bets on a fall.",
    "“Stop a loss”, “Take a gain” and “Fall from the top” work like a waiting order when they stand alone in a box: they sell as soon as the price is there, and at the next price if the market jumps past it. Joined with And, they are looked at when a candle ends.",
    "If a loss and a gain were both reached within the same candle, the loss counts, because nobody can tell which came first.",
    "“Buying once and keeping” buys at the same first moment and with the same costs, and never sells.",
    "What is still open at the end counts at the last price, without the fee for selling it.",
    "The biggest fall is measured from the highest value to the lowest one after it, at the end of each candle.",
    "Real trading can go worse: in a fast market there may be too few offers, and the exchange or your connection may be down.",
  ];
  const root = h("div", { id: "study" }, h("h1", {}, "Study"),
    h("p", { class: "lead" }, "Put a trading idea together and test it on past prices before you risk money. Nothing is sent and nothing is traded."),
    ready, h("div", { class: "study-grid" }, cards.buy, cards.sell), setup, result,
    h("details", { class: "card mt" }, h("summary", {}, "How this is counted"), h("ul", { class: "small muted" }, counted.map((t) => h("li", {}, t)))));
  drawSide("buy");
  drawSide("sell");

  function update() {
    if (!P.fee) { const f = S.cfg.fees; P.fee = fee.value = String(+((Number(f.tiers[0].spotTaker) / Number(f.den)) * 100).toFixed(4)); }
    drawSources();
    if (!got && !trouble && !loading) load();
  }
  const view = () => { update(); return root; };
  view.again = () => root.isConnected; // it changes only when the reader does something
  return { view };
}

// The studies of the page "Study" and the card in which the reader joins them with And and Or (specs/study.md). study.js counts.
import * as fmt from "./format.js";
import { stepper } from "./stepper.js";
import { ABOVE, AVERAGE, BANDS, BELOW, DOWN, EXPONENTIAL, GAIN, HELD, HIGH, LEVEL, LOSS, MACD, MOVE, RSI, SIMPLE, TRAIL, TWO, UP, WEIGHTED } from "./study.js";

const BOXES = 6, IN_BOX = 6;
const CROSS = [[ABOVE, "is above"], [BELOW, "is below"], [UP, "crosses above"], [DOWN, "crosses below"]];
const KINDS = [[SIMPLE, "simple (SMA)"], [EXPONENTIAL, "exponential (EMA)"], [WEIGHTED, "weighted (WMA)"]];
const four = (how, above, below, up, down) => ({ [ABOVE]: above, [BELOW]: below, [UP]: up, [DOWN]: down })[how];
const count = (name, label = "candles", top = 500, low = 1) => ({ name, label, dec: 0, low, top, by: "1" });
const percent = (name, top) => ({ name, label: "%", dec: 2, low: 0.1, top, by: "0.5" });

const AVERAGE_SAYS = {
  [SIMPLE]: (c) => four(c.how, `The price is above its average of ${c.n} candles`, `The price is below its average of ${c.n} candles`, `The price crosses above its average of ${c.n} candles`, `The price crosses below its average of ${c.n} candles`),
  [EXPONENTIAL]: (c) => four(c.how, `The price is above its exponential average of ${c.n} candles`, `The price is below its exponential average of ${c.n} candles`, `The price crosses above its exponential average of ${c.n} candles`, `The price crosses below its exponential average of ${c.n} candles`),
  [WEIGHTED]: (c) => four(c.how, `The price is above its weighted average of ${c.n} candles`, `The price is below its weighted average of ${c.n} candles`, `The price crosses above its weighted average of ${c.n} candles`, `The price crosses below its weighted average of ${c.n} candles`),
};
const TWO_SAYS = {
  [SIMPLE]: (c) => four(c.how, `The average of ${c.n} candles is above the average of ${c.m}`, `The average of ${c.n} candles is below the average of ${c.m}`, `The average of ${c.n} candles crosses above the average of ${c.m}`, `The average of ${c.n} candles crosses below the average of ${c.m}`),
  [EXPONENTIAL]: (c) => four(c.how, `The exponential average of ${c.n} candles is above the one of ${c.m}`, `The exponential average of ${c.n} candles is below the one of ${c.m}`, `The exponential average of ${c.n} candles crosses above the one of ${c.m}`, `The exponential average of ${c.n} candles crosses below the one of ${c.m}`),
  [WEIGHTED]: (c) => four(c.how, `The weighted average of ${c.n} candles is above the one of ${c.m}`, `The weighted average of ${c.n} candles is below the one of ${c.m}`, `The weighted average of ${c.n} candles crosses above the one of ${c.m}`, `The weighted average of ${c.n} candles crosses below the one of ${c.m}`),
};

// Each study: its name and what it asks, what it starts with, the fields that the reader can change, and its sentence. `end` are those
// about the coins that were bought: they are for selling only.
export const STUDIES = {
  [AVERAGE]: { name: "Price and moving average", what: "Is the price above or below its average: simple, exponential or weighted? The average of 200 days is a well-known one.", start: { how: ABOVE, avg: SIMPLE, n: "200" }, how: CROSS, avg: true, nums: { n: count("Candles in the average") }, says: (c) => AVERAGE_SAYS[c.avg](c) },
  [TWO]: { name: "Two moving averages", what: "Is a short average above or below a long one: simple, exponential or weighted? It shows which way the market goes.", start: { how: ABOVE, avg: SIMPLE, n: "20", m: "50" }, how: CROSS, avg: true, nums: { n: count("Candles in the first average"), m: count("Candles in the second average") }, says: (c) => TWO_SAYS[c.avg](c) },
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
  [LOSS]: { end: true, name: "Stop a loss", what: "Sells when the price is so much below what you paid.", start: { pct: "5" }, nums: { pct: percent("Percent", 99) }, says: (c) => `The loss since buying reaches ${c.pct}%` },
  [GAIN]: { end: true, name: "Take a gain", what: "Sells when the price is so much above what you paid.", start: { pct: "10" }, nums: { pct: percent("Percent", 10000) }, says: (c) => `The gain since buying reaches ${c.pct}%` },
  [TRAIL]: { end: true, name: "Fall from the top", what: "Sells when the price falls so much from its highest since you bought.", start: { pct: "15" }, nums: { pct: percent("Percent", 99) }, says: (c) => `The price falls ${c.pct}% from its highest since buying` },
  [HELD]: { end: true, name: "After some time", what: "Sells when you have held for so many candles.", start: { n: "30" }, nums: { n: count("Candles to hold", "candles", 5000) }, says: (c) => `${c.n} candles have passed since buying` },
};
export const fresh = (kind, change) => ({ kind, ...STUDIES[kind].start, ...change });
export const says = (c) => STUDIES[c.kind].says(c);

// numbers turns what stands in the fields of a condition into a condition of study.js, or says what is wrong: { bad }.
export function numbers(c) {
  const s = STUDIES[c.kind], out = { kind: c.kind, ...(s.how ? { how: c.how } : {}), ...(s.avg ? { avg: c.avg } : {}) };
  for (const [k, f] of Object.entries(s.nums)) {
    const u = fmt.toUnits(c[k], f.dec), v = u === null ? NaN : Number(u) / 10 ** f.dec;
    if (!(v >= f.low && v <= f.top)) return { bad: f.label === "tUSD" ? "Enter a price." : `Choose a number from ${f.low} to ${f.top.toLocaleString("en-US")}.` };
    out[k] = v;
  }
  return c.kind === TWO && out.n === out.m ? { bad: "Choose two different averages." } : out;
}

// known reads a kept list of boxes, or gives null if this page cannot show it: what the browser kept may be from another version.
// `exp` is how an exponential average was kept until January 2027.
export function known(boxes, end) {
  const good = (c) => { const s = STUDIES[c?.kind]; return s && (end || !s.end) && (!s.how || s.how.some(([v]) => v === c.how)) && Object.keys(s.nums).every((k) => typeof c[k] === "string"); };
  if (!Array.isArray(boxes) || boxes.length > BOXES || !boxes.every((b) => Array.isArray(b) && b.length && b.length <= IN_BOX && b.every(good))) return null;
  return boxes.map((b) => b.map(({ exp, ...c }) => (STUDIES[c.kind].avg ? { ...c, avg: KINDS.some(([k]) => k === c.avg) ? c.avg : exp ? EXPONENTIAL : SIMPLE } : c)));
}

// ruleCard shows a list of boxes and lets the reader change it. asks() says how it reads now: { title, none, or, end }: its title, what
// stands there without a study, the question for one more box, and whether it is a rule for selling what was bought, so that the studies
// about that are offered too. changed() hears of every change.
export function ruleCard({ h, modal, id, boxes, asks, changed }) {
  const card = h("div", { class: "card", id });
  const pick = (label, now, list, go, cls = "") => h("select", { class: `coin ${cls}`, "aria-label": label, onchange: (e) => go(e.target.value) }, list.map(([v, text]) => h("option", { value: v, selected: v === now }, text)));

  // row is a condition: its sentence, and the fields to change it.
  function row(b, i) {
    const list = boxes(), c = list[b][i], s = STUDIES[c.kind], line = h("b", { class: "study-says" }), err = h("div", { class: "err" });
    const look = () => { line.textContent = s.says(c); err.textContent = numbers(c).bad ?? ""; };
    const edit = (k, v) => { c[k] = v; look(); changed(); };
    const field = ([k, f]) => {
      const el = h("input", { inputmode: f.dec ? "decimal" : "numeric", value: c[k], placeholder: "0", "aria-label": f.name, "data-study": k, oninput: () => edit(k, el.value.trim()) });
      return h("div", { class: `input ${f.label === "tUSD" ? "long" : ""}` }, el, f.label ? h("span", { class: "unit" }, f.label) : null, stepper(h, el, f.name, f.label, () => ({ by: f.by, dec: f.dec, min: String(f.low) })));
    };
    look();
    return h("div", { class: "study-if", "data-kind": c.kind }, h("div", { class: "study-line" }, line,
      h("button", { class: "study-x", type: "button", title: "Remove", "aria-label": "Remove", onclick: () => { list[b].splice(i, 1); if (!list[b].length) list.splice(b, 1); draw(); changed(); } }, "×")),
    h("div", { class: "study-fields" }, s.how ? pick("How", c.how, s.how, (v) => edit("how", v)) : null,
      s.avg ? pick("Kind of average", c.avg, KINDS, (v) => edit("avg", v), "long") : null, Object.entries(s.nums).map(field)), err);
  }

  // choose lists the studies. put(c) adds the one that is pressed.
  function choose(title, put) {
    const list = (about) => h("div", { class: "study-list" }, Object.keys(STUDIES).filter((kind) => !!STUDIES[kind].end === about).map((kind) => {
      const s = STUDIES[kind];
      return h("button", { type: "button", "data-add": kind, onclick: () => { put(fresh(kind)); box.close(); draw(); changed(); } }, h("b", {}, s.name), h("span", {}, s.what));
    }));
    const box = modal(h("h2", {}, title), asks().end ? [h("h3", {}, "About what you bought"), list(true), h("h3", {}, "About the market")] : null, list(false),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel")));
    document.querySelector("#modal .study-list button")?.focus();
  }

  function draw() {
    const list = boxes(), { title, none, or } = asks(), most = Math.max(0, ...list.map((b) => b.length));
    const add = (word, name, ask, put) => h("button", { class: `study-add ${name}`, type: "button", "data-join": name, onclick: () => choose(ask, put) }, word);
    card.replaceChildren(h("h2", {}, title),
      h("p", { class: "hint first study-how" }, !list.length ? none :
        list.length > 1 ? (most > 1 ? "One box is enough. Inside a box everything has to be true at the same moment." : "One of these is enough.") : most > 1 ? "All of these have to be true at the same moment." : "This alone is enough. Join more studies with And or Or."),
      ...list.flatMap((b, k) => [k ? h("div", { class: "study-or" }, h("span", { "data-say": "Or, in a study" }, "Or")) : null,
        h("div", { class: "study-box", role: "group" }, b.flatMap((_, i) => [i ? h("div", { class: "study-and", "data-say": "And, in a study" }, "And") : null, row(k, i)]),
          b.length < IN_BOX ? add(h("span", { "data-say": "And, in a study" }, "And"), "and", "And: what else has to be true?", (c) => b.push(c)) : null)]).filter(Boolean),
      !list.length ? h("button", { class: "btn btn-ghost", type: "button", "data-join": "first", onclick: () => choose("Add a study", (c) => list.push([c])) }, "Add a study") :
        list.length < BOXES ? add(h("span", { "data-say": "Or, in a study" }, "Or"), "or", or, (c) => list.push([c])) : "");
  }
  return { card, draw };
}

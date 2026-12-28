// The price chart and the list of the latest trades (specs/operator-v0.13.md), one pair for each page that has a
// market. Everything in it is public and comes from the operator; nothing depends on it.
//
// The trader can add indicators (chartmath.js), draw on it (drawings.js), go back in time and see their own trades and
// orders; the last come from the page, not from the operator.
//
// The page is drawn anew every few seconds. The chart's own nodes are kept from one time to the next, so that
// a pointer or a key on it is not interrupted.

import { average, bands, smooth, strength, trend } from "./chartmath.js";
import { drawings, moved, nearest } from "./drawings.js";
import { daysPath, dayWords } from "./settings.js";

export const STEPS = [[60, "1m"], [300, "5m"], [900, "15m"], [3600, "1h"], [14400, "4h"], [86400, "1d"]];
export const CANDLES = 90; // how many the chart starts with: a narrow window has fewer
const ZOOM = [30, 45, 60, CANDLES, 135, 200];
const WARM = 100; // candles before the first one shown, for the indicators
const LISTED = 14; // trades in the list

// fill puts the candles on an even row of steps that ends with the step of `now`. A step in which nothing
// traded stands at the price before it, with a quantity of 0. The row starts at the first trade.
export function fill(candles, step, now, count = CANDLES) {
  const out = [];
  const end = Math.max(now - (now % step), candles.at(-1)?.time ?? 0);
  const from = end - (count - 1) * step;
  let last = null, i = 0;
  for (; i < candles.length && candles[i].time < from; i++) last = candles[i].close;
  for (let t = from; t <= end; t += step) {
    if (i < candles.length && candles[i].time === t) {
      out.push(candles[i]);
      last = candles[i++].close;
    } else if (last !== null) out.push({ time: t, open: last, high: last, low: last, close: last, qty: 0, trades: 0 });
  }
  return out;
}

// ticks are at most n round numbers from lo to hi.
export function ticks(lo, hi, n) {
  let by = 1;
  for (let k = 0; Math.floor(hi / by) - Math.ceil(lo / by) + 1 > n; k++) by = [1, 2, 5][(k + 1) % 3] * 10 ** Math.floor((k + 1) / 3);
  const out = [];
  for (let v = Math.ceil(lo / by) * by; v <= hi; v += by) out.push(v);
  return out;
}

// change is how far a price moved since the one before it, in words: "+1.25%".
export function change(from, to) {
  if (!from) return "";
  const x = ((to - from) / from) * 100;
  return `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2)}%`;
}

// even gives prices the same number of decimals, so that they line up: "1.25" beside "1.252" is "1.250".
export function even(texts) {
  const dec = (t) => (t.split(".")[1] || "").length, most = Math.max(0, ...texts.map(dec));
  return texts.map((t) => (dec(t) < most ? t + (dec(t) ? "" : ".") + "0".repeat(most - dec(t)) : t));
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const seconds = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dateUTC = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// label is a candle's time: a day's candle is a day in UTC, the others start at the reader's own time.
export function label(t, step) {
  const d = new Date(t * 1000);
  return step >= 86400 ? `${dateUTC.format(d)} (UTC)` : `${date.format(d)}, ${clock.format(d)}`;
}

const NS = "http://www.w3.org/2000/svg";
export function svgNode(tag, attrs, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
const s = svgNode;

// indicators are what can be added: each says how it is made from the closing prices, as lines over the prices
// ({cls, v}) or in a panel of its own below.
export const INDICATORS = [
  { id: "ma20", name: "Average, 20", short: "Avg 20", over: (v) => [{ cls: "i1", v: average(v, 20) }] },
  { id: "ma50", name: "Average, 50", short: "Avg 50", over: (v) => [{ cls: "i2", v: average(v, 50) }] },
  { id: "ema20", name: "Exponential average, 20", short: "Exp 20", over: (v) => [{ cls: "i3", v: smooth(v, 20) }] },
  { id: "bb", name: "Bollinger bands, 20", short: "Bands", over: (v) => { const b = bands(v); return [{ cls: "i4", v: b.high }, { cls: "i4", v: b.low }]; } },
  { id: "rsi", name: "RSI, 14", short: "RSI 14", panel: (v) => ({ lines: [{ cls: "i3", v: strength(v) }], lo: 0, hi: 100, marks: [30, 70] }) },
  { id: "macd", name: "MACD, 12 26 9", short: "MACD", panel: (v) => { const t = trend(v); return { lines: [{ cls: "i1", v: t.line }, { cls: "i2", v: t.signal }], bars: t.bars, marks: [0] }; } },
];

// The drawing's measures, in pixels: the prices above, the amounts below on a scale of their own, then the panels.
const TOP = 10, PRICES = 218, GAP = 18, AMOUNTS = 52, RIGHT = 74, BASE = TOP + PRICES + GAP + AMOUNTS, PANEL = 58, FOOT = 32;

// marketChart makes the chart and the list for a page. api reads the operator. prefs (settings.js) keeps what is
// switched on, vault() names the exchange, and mine(market) is the trader's own: { trades: [{time, buy, price, qty}],
// lines: [{price, text, cls}] }.
export function marketChart({ h, api, prefs, money = null, vault = () => "", mine = () => ({ trades: [], lines: [] }) }) {
  const C = { market: null, u: null, step: 60, candles: null, day: null, words: dayWords(), trades: null, at: null, failed: false, wide: 0, zoom: ZOOM.indexOf(CANDLES), back: 0, since: Infinity, until: Infinity, tool: null, first: null, over: null, picked: -1 };
  let row = [], scale = null, height = 0;
  const kept = () => ({ on: [], mine: true, ...prefs?.get().chart });
  const keep = (change) => { prefs?.set({ chart: { ...kept(), ...change } }); draw(); };
  const drawn = () => drawings(vault()).of(C.market);
  const saveDrawn = (list) => drawings(vault()).save(C.market, list);

  const svg = s("svg", { class: "chart", tabindex: "0", role: "img" });
  const read = h("div", { class: "chart-read", "aria-live": "off" });
  const day = h("div", { class: "chart-day" });
  const steps = h("div", { class: "seg small-seg", role: "group", "aria-label": "Length of a candle" });
  const tools = h("div", { class: "chart-tools" });
  const extra = h("div", { class: "chart-more" });
  const tip = h("p", { class: "hint" });
  const table = h("div", { class: "chart-table" });
  const more = h("details", { class: "field", ontoggle: () => drawTable() }, h("summary", {}, "Show as a table"), table);
  const chart = h("div", { class: "card chart-card" }, h("div", { class: "card-head" }, day, steps), tools, read, extra, svg, tip, more);
  const list = h("div", { class: "book trades" });
  const trades = h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Latest trades")), list);

  // ---- the tools above the drawing. Its nodes stay, so that an open menu does.
  const box = (label, checked, go) => h("label", { class: "tick" }, h("input", { type: "checkbox", checked: checked ? true : null, onchange: (e) => { e.target.blur(); go(e.target.checked); } }), h("span", {}, label));
  const menu = h("details", { class: "menu" }, h("summary", { class: "tool" }, "Indicators"), h("div", { class: "menu-list" },
    INDICATORS.map((x) => box(x.name, kept().on.includes(x.id), (on) => keep({ on: on ? [...kept().on, x.id] : kept().on.filter((y) => y !== x.id) }))),
    h("hr"), box("My trades and orders", kept().mine, (on) => keep({ mine: on }))));
  document.addEventListener("pointerdown", (e) => { if (menu.open && !e.composedPath().includes(menu)) menu.open = false; });
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { menu.open = false; menu.firstChild.focus(); } });
  const tool = (label, title, go, sign) => h("button", { type: "button", class: "tool", title, "aria-label": title, onclick: go }, sign ? icon(sign) : label);
  const use = (name) => () => { C.tool = C.tool === name ? null : name; C.first = C.over = null; C.picked = -1; draw(); };
  const B = {
    line: tool("Line", "Draw a line between two points", use("line"), "M4 19L20 5M4 19m-2 0a2 2 0 104 0 2 2 0 10-4 0M20 5m-2 0a2 2 0 104 0 2 2 0 10-4 0"),
    level: tool("Level", "Draw a level at a price", use("level"), "M2 12h20M12 12m-2 0a2 2 0 104 0 2 2 0 10-4 0"),
    drop: tool("Delete", "Delete the drawing you picked", () => drop()),
    clear: tool("Delete all drawings", "Delete all drawings of this market", () => { saveDrawn([]); C.picked = -1; draw(); }),
    out: tool("−", "Show more candles", () => zoom(1)), in: tool("+", "Show fewer candles", () => zoom(-1)),
    now: tool("Back to now", "Back to the newest candle", () => go(0)),
  };
  tools.append(menu, B.line, B.level, B.drop, B.clear, h("span", { class: "tool-gap" }), B.now, B.out, B.in);

  function drop() {
    if (C.picked < 0) return;
    saveDrawn(drawn().filter((_, i) => i !== C.picked));
    C.picked = -1;
    draw();
  }
  function zoom(by) { C.zoom = Math.max(0, Math.min(ZOOM.length - 1, C.zoom + by)); C.at = null; draw(); need(); }
  function go(back) { C.back = Math.max(0, back); draw(); need(); }

  // see moves the cross to a candle: null takes it away. pointed says that the pointer put it there, not a key.
  let pointed = false;
  const see = (i, byPointer = false) => { pointed = byPointer; C.at = i === null ? null : Math.max(0, Math.min(row.length - 1, i)); draw(); };
  const many = () => Math.max(10, Math.min(ZOOM[C.zoom], Math.floor((C.wide - RIGHT) / (C.zoom > ZOOM.indexOf(CANDLES) ? 3 : 7))));
  const slot = () => (C.wide - RIGHT) / many();
  const under = (e) => Math.floor((e.clientX - svg.getBoundingClientRect().left) / slot()) - (many() - row.length);
  // spot is where a pointer is, as a candle's time and a price.
  const spot = (e) => { const r = svg.getBoundingClientRect(), i = under(e); return { x: e.clientX - r.left, y: e.clientY - r.top, t: row[0].time + i * C.step, p: scale.price(Math.max(TOP, Math.min(TOP + PRICES, e.clientY - r.top))) }; };
  let held = null; // what a pressed pointer does: { x, back } moves in time, { x, y, line } a drawing, { x, y, end } draws
  const add = (d) => { saveDrawn([...drawn(), d]); C.tool = C.first = C.over = null; C.picked = drawn().length - 1; };
  svg.addEventListener("pointerdown", (e) => {
    if (e.button || !row.length || !scale) return;
    const at = spot(e);
    if (at.x > C.wide - RIGHT) return;
    if (C.tool) e.preventDefault(); // no text gets selected
    if (C.tool === "level") { add({ kind: "level", p: at.p }); draw(); return; }
    if (C.tool === "line") {
      if (C.first) { add({ kind: "line", a: C.first, b: { t: at.t, p: at.p } }); draw(); return; }
      C.first = { t: at.t, p: at.p };
      held = { x: e.clientX, y: e.clientY, end: true };
    } else {
      C.picked = nearest(drawn(), scale, at.x, at.y);
      held = C.picked < 0 ? { x: e.clientX, back: C.back } : { x: e.clientX, y: e.clientY, t: at.t, p: at.p, line: drawn()[C.picked] };
    }
    try { svg.setPointerCapture(e.pointerId); } catch { /* it is gone already */ }
    draw();
  });
  svg.addEventListener("pointermove", (e) => {
    if (!row.length || !scale) return;
    if (held?.line) {
      const at = spot(e);
      const l = drawn();
      l[C.picked] = moved(held.line, at.t - held.t, at.p - held.p);
      saveDrawn(l);
    } else if (held && held.back !== undefined && Math.abs(e.clientX - held.x) > 4) {
      C.back = Math.max(0, held.back + Math.round((e.clientX - held.x) / slot()));
      need();
    } else if (C.first) { const at = spot(e); C.over = { t: at.t, p: at.p }; }
    see(under(e), true);
  });
  const release = (e) => {
    if (held?.end && C.first && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 12) { const at = spot(e); add({ kind: "line", a: C.first, b: { t: at.t, p: at.p } }); draw(); }
    held = null;
  };
  svg.addEventListener("pointerup", release);
  svg.addEventListener("pointercancel", () => { held = null; });
  svg.addEventListener("pointerleave", () => see(null));
  // A pointer that leaves just as the page is drawn anew leaves no chart, says the browser: it was off the page
  // for a moment. So a move anywhere else takes the pointer's cross away too.
  document.addEventListener("pointermove", (e) => { if (pointed && !e.composedPath().includes(svg)) see(null); });
  svg.addEventListener("focus", () => { if (row.length && C.at === null && !held && !C.tool) see(row.length - 1); });
  // Drawing the page anew takes the chart off it for a moment, and draw() in app.js then gives the focus back.
  svg.addEventListener("blur", () => queueMicrotask(() => { if (document.activeElement !== svg) see(null); }));
  svg.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (C.tool || C.picked >= 0)) { C.tool = C.first = C.over = null; C.picked = -1; draw(); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && C.picked >= 0) { e.preventDefault(); drop(); return; }
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || !row.length) return;
    e.preventDefault();
    const to = (C.at ?? row.length - 1) + by;
    if (to < 0 && row.length === many()) go(C.back + 1); // further back in time
    else if (to >= row.length && C.back) go(C.back - 1);
    see(to);
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== C.wide) { C.wide = w; draw(); } }).observe(svg);

  // ends is the time of the last candle shown.
  const ends = () => { const now = Math.floor(Date.now() / 1000); return now - (now % C.step) - C.back * C.step; };

  // drawTools shows what can be pressed now.
  function drawTools() {
    const n = drawn().length;
    for (const k of ["line", "level"]) { B[k].classList.toggle("on", C.tool === k); B[k].setAttribute("aria-pressed", String(C.tool === k)); }
    B.drop.hidden = C.picked < 0;
    B.clear.hidden = n < 1 || C.picked >= 0;
    B.now.hidden = !C.back;
    B.in.disabled = C.zoom === 0;
    B.out.disabled = C.zoom === ZOOM.length - 1;
    svg.classList.toggle("drawing", !!C.tool);
    const text = C.tool === "level" ? "Press on the chart at the price of your level." : C.tool === "line" ? (C.first ? "Press where the line ends." : "Press where the line starts.") :
      C.picked >= 0 ? "Drag the drawing to move it, or delete it." : "What traded in this simulation. A hollow candle ended higher than it began, a full one lower. Drag the chart to go back in time.";
    if (tip.textContent !== text) tip.textContent = text;
  }

  function draw() {
    const { u, step } = C;
    steps.replaceChildren(...STEPS.map(([n, name]) => h("button", { type: "button", class: n === step ? "on" : "", "aria-pressed": String(n === step),
      onclick: () => { C.step = n; C.candles = null; C.at = null; C.back = 0; draw(); refresh(); } }, name)));
    if (!u) return;
    drawTools();
    drawDay();
    drawTrades();
    drawTable();
    let all = row;
    if (C.candles) {
      const end = ends();
      all = fill(C.back ? C.candles.filter((c) => c.time <= end) : C.candles, step, end, many() + WARM);
      row = all.slice(-many());
    }
    svg.classList.toggle("old", !C.candles); // the last drawing stays until the new one is here
    if (!C.wide || (!C.candles && !C.failed)) return; // it is drawn when it has a place on the page
    const w = C.wide, right = w - RIGHT, g = [];
    const on = INDICATORS.filter((x) => kept().on.includes(x.id)), panels = on.filter((x) => x.panel);
    const foot = BASE + panels.length * (GAP + PANEL), tall = foot + FOOT;
    if (height !== tall) { height = tall; svg.setAttribute("height", tall); }
    if (!row.length) {
      const empty = C.failed ? "The chart is not available right now" : C.back ? "Nothing traded here so far back" : "Nothing has traded here yet";
      svg.replaceChildren(s("text", { x: w / 2, y: tall / 2, "text-anchor": "middle", class: "t" }, empty));
      svg.setAttribute("aria-label", "Price chart: no trades");
      read.replaceChildren();
      extra.replaceChildren();
      scale = null;
      return;
    }
    let lo = Math.min(...row.map((c) => c.low)), hi = Math.max(...row.map((c) => c.high));
    const air = Math.max(1, (hi - lo) * 0.06);
    lo -= air; hi += air;
    const y = (p) => TOP + ((hi - p) / (hi - lo)) * PRICES;
    const wide = slot(), x = (i) => right - (row.length - i) * wide + wide / 2;
    scale = { x: (t) => x((t - row[0].time) / step), y, price: (py) => hi - ((py - TOP) / PRICES) * (hi - lo) };
    const seen = (p) => p >= lo && p <= hi;
    const at = ticks(lo, hi, 5), names = even([...at, row.at(-1).close].map(u.price));
    at.forEach((p, i) => {
      g.push(s("line", { x1: 0, x2: right, y1: y(p), y2: y(p), class: "g" }));
      if (Math.abs(y(p) - y(row.at(-1).close)) > 14) g.push(s("text", { x: right + 8, y: y(p) + 4, class: "t" }, names[i])); // the last price has its own label
    });
    const base = BASE, most = Math.max(1, ...row.map((c) => c.qty));
    g.push(s("line", { x1: 0, x2: right, y1: base, y2: base, class: "g" }));
    g.push(s("text", { x: right + 8, y: base - AMOUNTS + 8, class: "t" }, `${short(u.amt(most))}`));
    g.push(s("text", { x: right + 8, y: base - AMOUNTS + 22, class: "t" }, u.sym));
    const each = Math.max(1, Math.ceil(84 / wide)); // a time every 84 pixels or more
    const every = [1, 2, 5, 10, 15, 30, 60].find((n) => n >= each) || each;
    const bw = Math.max(1, Math.min(14, wide - (wide < 6 ? 1 : 2)));
    const when = (t) => { const d = new Date(t * 1000); return step >= 86400 ? dateUTC.format(d) : step >= 3600 && every * step >= 43200 ? date.format(d) : clock.format(d); };
    let named = false;
    row.forEach((c, i) => {
      if (Math.round(c.time / step) % every === 0 && x(i) > 24 && x(i) < right - 20) {
        g.push(s("text", { x: x(i), y: foot + 18, "text-anchor": "middle", class: "t" }, when(c.time)));
        named = true;
      }
      if (!c.trades) { g.push(s("line", { x1: x(i) - bw / 2, x2: x(i) + bw / 2, y1: y(c.close), y2: y(c.close), class: "still" })); return; }
      const up = c.close >= c.open, cls = up ? "up" : "down", top = y(Math.max(c.open, c.close)), low = y(Math.min(c.open, c.close));
      g.push(s("line", { x1: x(i), x2: x(i), y1: y(c.high), y2: top, class: cls }));
      g.push(s("line", { x1: x(i), x2: x(i), y1: low, y2: y(c.low), class: cls }));
      g.push(s("rect", { x: x(i) - bw / 2, y: top, width: bw, height: Math.max(1.5, low - top), class: cls }));
      const tall = Math.max(1, (c.qty / most) * AMOUNTS);
      g.push(s("rect", { x: x(i) - bw / 2, y: base - tall, width: bw, height: tall, class: "amount" }));
    });

    // The indicators: over the prices, cut off at the edge of their part, then each panel on a scale of its own.
    const closes = all.map((c) => c.close), here = (v) => v.slice(-row.length), shown = C.at ?? row.length - 1, values = [];
    const path = (v, py) => v.map((p, i) => (p === null ? "" : `${i && v[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)} ${py(p).toFixed(1)}`)).join("");
    const over = s("svg", { x: 0, y: TOP, width: Math.max(0, right), height: PRICES, viewBox: `0 ${TOP} ${Math.max(0, right)} ${PRICES}` });
    for (const x of on.filter((x) => x.over)) {
      const lines = x.over(closes).map((l) => ({ ...l, v: here(l.v) }));
      lines.forEach((l) => over.append(s("path", { d: path(l.v, y), class: `ind ${l.cls}` })));
      values.push([x.short, lines[0].cls, lines.map((l) => l.v[shown]).map((p) => (p === null ? "–" : u.price(Math.round(p)))).join(" / ")]);
    }
    panels.forEach((x0, k) => {
      const p = x0.panel(closes), top = BASE + k * (GAP + PANEL) + GAP, lines = p.lines.map((l) => ({ ...l, v: here(l.v) })), bars = p.bars && here(p.bars);
      const far = Math.max(1e-9, ...[...lines.flatMap((l) => l.v), ...(bars || [])].map((q) => Math.abs(q ?? 0)));
      const low = p.lo ?? -far, high = p.hi ?? far, py = (q) => top + ((high - q) / (high - low)) * PANEL;
      for (const m of p.marks) {
        g.push(s("line", { x1: 0, x2: right, y1: py(m), y2: py(m), class: "g" }));
        if (m) g.push(s("text", { x: right + 8, y: py(m) + 4, class: "t" }, String(m)));
      }
      if (bars) bars.forEach((q, i) => { if (q !== null) g.push(s("rect", { x: x(i) - bw / 2, y: Math.min(py(q), py(0)), width: bw, height: Math.max(0.5, Math.abs(py(q) - py(0))), class: "amount" })); });
      lines.forEach((l) => g.push(s("path", { d: path(l.v, py), class: `ind ${l.cls}` })));
      if (!p.marks.some(Boolean)) g.push(s("text", { x: right + 8, y: top + PANEL / 2 + 4, class: "t" }, x0.short));
      const say = (q) => (q === null ? "–" : p.hi ? q.toFixed(1) : `${q < 0 ? "−" : ""}${u.price(Math.round(Math.abs(q)))}`);
      values.push([x0.short, lines[0].cls, lines.map((l) => say(l.v[shown])).join(" / ")]);
    });
    extra.replaceChildren(...values.map(([name, cls, v]) => h("span", {}, h("i", { class: `swatch ${cls}` }), `${name} `, h("b", {}, v))));

    const last = row.at(-1);
    if (!named) g.push(s("text", { x: right, y: foot + 18, "text-anchor": "end", class: "t" }, when(last.time)));
    g.push(s("line", { x1: 0, x2: right, y1: y(last.close), y2: y(last.close), class: "last" }));
    g.push(over);

    // The trader's own: a triangle at each trade that points the way it bet, and a line for each order that waits.
    if (kept().mine) {
      const own = mine(C.market);
      for (const o of own.lines.filter((o) => seen(o.price))) {
        const name = s("text", { x: 6, y: y(o.price) - 4, class: `mine ${o.cls}` }, o.text);
        g.push(s("line", { x1: 0, x2: right, y1: y(o.price), y2: y(o.price), class: `mine ${o.cls}` }), name);
      }
      const marks = new Map();
      for (const t of own.trades) {
        const i = Math.floor((t.time - row[0].time) / step);
        if (i < 0 || i >= row.length) continue;
        const k = `${i}${t.buy}`, m = marks.get(k) || { i, buy: t.buy, qty: 0, sum: 0 };
        m.qty += t.qty; m.sum += t.qty * t.price;
        marks.set(k, m);
      }
      for (const m of marks.values()) {
        const p = m.sum / m.qty, px = x(m.i), py = Math.max(TOP, Math.min(TOP + PRICES, y(p))), d = m.buy ? 1 : -1;
        const mark = s("path", { d: `M${px} ${py + d * 2}l6 ${d * 10}h-12z`, class: `trade ${m.buy ? "bought" : "sold"}` });
        mark.append(s("title", {}, `You ${m.buy ? "bought" : "sold"} ${u.amt(m.qty)} ${u.sym} at ${u.price(Math.round(p))} tUSD`));
        g.push(mark);
      }
    }

    // What the trader drew, and what they are drawing.
    const lay = s("svg", { x: 0, y: TOP, width: Math.max(0, right), height: PRICES, viewBox: `0 ${TOP} ${Math.max(0, right)} ${PRICES}` });
    const put = (d, cls) => {
      const a = d.kind === "level" ? [0, right, y(d.p), y(d.p)] : [scale.x(d.a.t), scale.x(d.b.t), y(d.a.p), y(d.b.p)];
      lay.append(s("line", { x1: a[0], x2: a[1], y1: a[2], y2: a[3], class: `drawn ${cls}` }));
      if (cls && d.kind === "line") lay.append(s("circle", { cx: a[0], cy: a[2], r: 4, class: "drawn" }), s("circle", { cx: a[1], cy: a[3], r: 4, class: "drawn" }));
      if (d.kind === "level" && seen(d.p)) g.push(s("text", { x: right - 4, y: y(d.p) - 4, "text-anchor": "end", class: "t" }, u.price(Math.round(d.p))));
    };
    drawn().forEach((d, i) => put(d, i === C.picked ? "picked" : ""));
    if (C.first) put({ kind: "line", a: C.first, b: C.over || C.first }, "picked");
    g.push(lay);

    g.push(s("rect", { x: right + 2, y: y(last.close) - 10, width: RIGHT - 2, height: 20, rx: 4, class: "tag" }));
    g.push(s("text", { x: right + 8, y: y(last.close) + 4, class: "tag" }, names.at(-1)));
    if (C.at !== null && C.at < row.length) {
      g.push(s("line", { x1: x(C.at), x2: x(C.at), y1: TOP, y2: foot, class: "cross" }));
      g.push(s("line", { x1: 0, x2: right, y1: y(row[C.at].close), y2: y(row[C.at].close), class: "cross" }));
    }
    svg.replaceChildren(...g);
    svg.setAttribute("aria-label", `Price chart of ${u.sym}, candles of ${STEPS.find(([n]) => n === step)[1]}: ${row.length} of them, from ${u.price(Math.min(...row.map((c) => c.low)))} to ${u.price(Math.max(...row.map((c) => c.high)))} tUSD, last ${u.price(last.close)}. The arrow keys read the candles.`);
    const c = row[shown] || last;
    const part = (k, v, say = null) => h("span", { "data-say": say }, `${k} `, h("b", {}, v));
    read.replaceChildren(h("span", {}, label(c.time, step)), part("Open", u.price(c.open), "Open price"), part("High", u.price(c.high)), part("Low", u.price(c.low)),
      part("Close", u.price(c.close), "Close price"), part("Amount", `${u.amt(c.qty)} ${u.sym}`));
  }

  function drawDay() {
    const { u, day: d } = C;
    if (!d) { day.replaceChildren(h("h2", {}, "Price")); return; }
    const by = d.trades ? change(d.open, d.last) : "", words = C.words, here = money?.price(Number(u.price(d.last).replace(/,/g, "")) * 1e6);
    day.replaceChildren(h("h2", {}, `${u.price(d.last)} tUSD`), ...(here ? [h("span", { class: "muted small", translate: "no" }, here)] : []), ...(by ? [h("span", { class: by.startsWith("−") ? "loss" : "gain" }, `${by} ${words.change}`)] : []),
      d.trades ? h("span", { class: "muted small" }, `High ${u.price(d.high)} · Low ${u.price(d.low)} · ${u.amt(d.qty)} ${u.sym} ${words.traded}`) : h("span", { class: "muted small" }, words.none));
  }

  function drawTrades() {
    const { u } = C;
    if (!C.trades) { list.replaceChildren(h("div", { class: "empty" }, C.failed ? "Not available right now" : "…")); return; }
    if (!C.trades.length) { list.replaceChildren(h("div", { class: "empty" }, "Nothing has traded here yet")); return; }
    const shown = C.trades.slice(0, LISTED), prices = even(shown.map((t) => u.price(t.price))), amounts = even(shown.map((t) => u.amt(t.qty)));
    list.replaceChildren(h("div", { class: "row head" }, h("span", {}, "Price"), h("span", {}, `Amount (${u.sym})`), h("span", {}, "Time")),
      ...shown.map((t, i) => h("div", { class: `row${t.waiting ? " waiting" : ""}`, title: t.waiting ? "Its batch is being proven: it is final when the batch settles" : `Settled in batch #${t.batch}` },
        h("span", {}, prices[i]), h("span", {}, amounts[i]), h("span", {}, seconds.format(new Date(t.time * 1000))))),
      ...(C.trades.some((t) => t.waiting) ? [h("p", { class: "hint" }, "The grey ones are not settled yet.")] : []));
  }

  function drawTable() {
    if (!more.open || !C.candles) return;
    const { u, step } = C;
    table.replaceChildren(h("table", {}, h("thead", {}, h("tr", {}, ["Time", "Open", "High", "Low", "Close", `Amount (${u.sym})`, "Trades"].map((t) => h("th", { "data-say": { Open: "Open price", Close: "Close price" }[t] ?? null }, t)))),
      h("tbody", {}, C.candles.slice(-CANDLES).reverse().map((c) => h("tr", {}, [label(c.time, step), u.price(c.open), u.price(c.high), u.price(c.low), u.price(c.close), u.amt(c.qty), c.trades].map((t) => h("td", {}, String(t))))))));
  }

  const since = () => ends() - (many() + WARM) * C.step;
  // need reads again if the trader went back to where there are no candles yet.
  let asked = null;
  function need() {
    if (!asked && C.candles && (since() < C.since || ends() > C.until)) asked = setTimeout(() => { asked = null; refresh(); }, 200);
  }

  // refresh reads the market again. An answer that comes after the reader went on to something else is dropped.
  async function refresh() {
    const { market, step } = C;
    if (market === null) return;
    const to = C.back ? ends() + many() * step : null; // an answer has at most 1,000 candles
    const which = prefs.get().day;
    const from = since(); // some before the chart, for the price it starts at and the indicators
    try {
      const [candles, days, list] = await Promise.all([api(`api/op/v1/candles/${market}?step=${step}&from=${Math.max(0, from)}${to === null ? "" : `&to=${to}`}`), api(daysPath(which)), api(`api/op/v1/trades/${market}?limit=${LISTED}`)]);
      if (market !== C.market) return;
      if (step === C.step) { C.candles = candles; C.since = from; C.until = to ?? Infinity; }
      C.day = days.find((d) => d.market === market) || null;
      C.words = dayWords(which);
      C.trades = list;
      C.failed = false;
    } catch { if (market === C.market) C.failed = C.trades === null; } // or keep what it shows
    draw();
  }

  return {
    refresh,
    // tell gives it the market's latest trades, from the live feed.
    tell(market, trades) {
      if (market !== C.market) return;
      C.trades = trades;
      draw();
    },
    // view is the chart and the list for a market, two cards. u says how its amounts and prices read.
    view(market, u) {
      C.u = u;
      if (market !== C.market) {
        Object.assign(C, { market, candles: null, day: null, trades: null, at: null, failed: false, back: 0, since: Infinity, until: Infinity, tool: null, first: null, over: null, picked: -1 });
        row = [];
        svg.replaceChildren();
        read.replaceChildren();
        refresh();
      }
      draw();
      return { chart, trades };
    },
  };
}

// short leaves out the decimals of a number over 100: it is a label.
export const short = (text) => (parseFloat(text.replace(/,/g, "")) >= 100 ? text.replace(/\..*$/, "") : text);

// icon is a small picture for a button.
export function icon(d) {
  const n = s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  n.append(s("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }));
  return n;
}

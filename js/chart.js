// The price chart and the list of the latest trades (specs/operator-v0.13.md), one pair for each page that has a
// market. Everything in it is public and comes from the operator; nothing depends on it.
//
// The page is drawn anew every few seconds. The chart's own nodes are kept from one time to the next, so that
// a pointer or a key on it is not interrupted.

export const STEPS = [[60, "1m"], [300, "5m"], [900, "15m"], [3600, "1h"], [14400, "4h"], [86400, "1d"]];
export const CANDLES = 90; // the most the chart shows: a narrow window has fewer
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
function s(tag, attrs, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

// The drawing's measures, in pixels: the prices above, the amounts below on a scale of their own.
const H = 330, TOP = 10, PRICES = 218, GAP = 18, AMOUNTS = 52, RIGHT = 74, AXIS = TOP + PRICES + GAP + AMOUNTS;

// marketChart makes the chart and the list for a page. api reads the operator.
export function marketChart({ h, api }) {
  const C = { market: null, u: null, step: 60, candles: null, day: null, trades: null, at: null, failed: false, wide: 0 };
  let row = [];

  const svg = s("svg", { class: "chart", tabindex: "0", role: "img", height: H });
  const read = h("div", { class: "chart-read", "aria-live": "off" });
  const day = h("div", { class: "chart-day" });
  const steps = h("div", { class: "seg small-seg", role: "group", "aria-label": "Length of a candle" });
  const table = h("div", { class: "chart-table" });
  const more = h("details", { class: "field", ontoggle: () => drawTable() }, h("summary", {}, "Show as a table"), table);
  const chart = h("div", { class: "card chart-card" }, h("div", { class: "card-head" }, day, steps), read, svg,
    h("p", { class: "hint" }, "What traded on this exchange. A hollow candle ended higher than it began, a full one lower."), more);
  const list = h("div", { class: "book trades" });
  const trades = h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Latest trades")), list);
  const node = h("div", { class: "chart-grid mt" }, chart, trades);

  // see moves the cross to a candle: null takes it away. pointed says that the pointer put it there, not a key.
  let pointed = false;
  const see = (i, byPointer = false) => { pointed = byPointer; C.at = i === null ? null : Math.max(0, Math.min(row.length - 1, i)); draw(); };
  const many = () => Math.max(10, Math.min(CANDLES, Math.floor((C.wide - RIGHT) / 7)));
  const slot = () => (C.wide - RIGHT) / many();
  const under = (e) => Math.floor((e.clientX - svg.getBoundingClientRect().left) / slot()) - (many() - row.length);
  svg.addEventListener("pointermove", (e) => { if (row.length) see(under(e), true); });
  svg.addEventListener("pointerleave", () => see(null));
  // A pointer that leaves just as the page is drawn anew leaves no chart, says the browser: it was off the page
  // for a moment. So a move anywhere else takes the pointer's cross away too.
  document.addEventListener("pointermove", (e) => { if (pointed && !e.composedPath().includes(svg)) see(null); });
  svg.addEventListener("focus", () => { if (row.length && C.at === null) see(row.length - 1); });
  svg.addEventListener("blur", () => see(null));
  svg.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || !row.length) return;
    e.preventDefault();
    see((C.at ?? row.length - 1) + by);
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== C.wide) { C.wide = w; draw(); } }).observe(svg);

  function draw() {
    const { u, step } = C;
    steps.replaceChildren(...STEPS.map(([n, name]) => h("button", { type: "button", class: n === step ? "on" : "", "aria-pressed": String(n === step),
      onclick: () => { C.step = n; C.candles = null; C.at = null; draw(); refresh(); } }, name)));
    if (!u) return;
    drawDay();
    drawTrades();
    drawTable();
    row = C.candles ? fill(C.candles, step, Math.floor(Date.now() / 1000), many()) : row;
    svg.classList.toggle("old", !C.candles); // the last drawing stays until the new one is here
    if (!C.wide || (!C.candles && !C.failed)) return; // it is drawn when it has a place on the page
    const w = C.wide, right = w - RIGHT, g = [];
    if (!row.length) {
      svg.replaceChildren(s("text", { x: w / 2, y: H / 2, "text-anchor": "middle", class: "t" }, C.failed ? "The chart is not available right now" : "Nothing has traded here yet"));
      svg.setAttribute("aria-label", "Price chart: no trades");
      read.replaceChildren();
      return;
    }
    let lo = Math.min(...row.map((c) => c.low)), hi = Math.max(...row.map((c) => c.high));
    const air = Math.max(1, (hi - lo) * 0.06);
    lo -= air; hi += air;
    const y = (p) => TOP + ((hi - p) / (hi - lo)) * PRICES;
    const wide = slot(), x = (i) => right - (row.length - i) * wide + wide / 2;
    const at = ticks(lo, hi, 5), names = even([...at, row.at(-1).close].map(u.price));
    at.forEach((p, i) => {
      g.push(s("line", { x1: 0, x2: right, y1: y(p), y2: y(p), class: "g" }));
      g.push(s("text", { x: right + 8, y: y(p) + 4, class: "t" }, names[i]));
    });
    const base = TOP + PRICES + GAP + AMOUNTS, most = Math.max(1, ...row.map((c) => c.qty));
    g.push(s("line", { x1: 0, x2: right, y1: base, y2: base, class: "g" }));
    g.push(s("text", { x: right + 8, y: base - AMOUNTS + 8, class: "t" }, `${short(u.amt(most))}`));
    g.push(s("text", { x: right + 8, y: base - AMOUNTS + 22, class: "t" }, u.sym));
    const each = Math.max(1, Math.ceil(84 / wide)); // a time every 84 pixels or more
    const every = [1, 2, 5, 10, 15, 30, 60].find((n) => n >= each) || each;
    const bw = Math.max(1, Math.min(14, wide - 2));
    const when = (t) => { const d = new Date(t * 1000); return step >= 86400 ? dateUTC.format(d) : step >= 3600 && every * step >= 43200 ? date.format(d) : clock.format(d); };
    let named = false;
    row.forEach((c, i) => {
      if (Math.round(c.time / step) % every === 0 && x(i) > 24 && x(i) < right - 20) {
        g.push(s("text", { x: x(i), y: AXIS + 18, "text-anchor": "middle", class: "t" }, when(c.time)));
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
    const last = row.at(-1);
    if (!named) g.push(s("text", { x: right, y: AXIS + 18, "text-anchor": "end", class: "t" }, when(last.time)));
    g.push(s("line", { x1: 0, x2: right, y1: y(last.close), y2: y(last.close), class: "last" }));
    g.push(s("rect", { x: right + 2, y: y(last.close) - 10, width: RIGHT - 2, height: 20, rx: 4, class: "tag" }));
    g.push(s("text", { x: right + 8, y: y(last.close) + 4, class: "tag" }, names.at(-1)));
    if (C.at !== null && C.at < row.length) {
      g.push(s("line", { x1: x(C.at), x2: x(C.at), y1: TOP, y2: base, class: "cross" }));
      g.push(s("line", { x1: 0, x2: right, y1: y(row[C.at].close), y2: y(row[C.at].close), class: "cross" }));
    }
    svg.replaceChildren(...g);
    svg.setAttribute("aria-label", `Price chart of ${u.sym}, candles of ${STEPS.find(([n]) => n === step)[1]}: ${row.length} of them, from ${u.price(Math.min(...row.map((c) => c.low)))} to ${u.price(Math.max(...row.map((c) => c.high)))} tUSD, last ${u.price(last.close)}. The arrow keys read the candles.`);
    const c = row[C.at ?? row.length - 1] || last;
    const part = (k, v) => h("span", {}, `${k} `, h("b", {}, v));
    read.replaceChildren(h("span", {}, label(c.time, step)), part("Open", u.price(c.open)), part("High", u.price(c.high)), part("Low", u.price(c.low)),
      part("Close", u.price(c.close)), part("Amount", `${u.amt(c.qty)} ${u.sym}`));
  }

  function drawDay() {
    const { u, day: d } = C;
    if (!d) { day.replaceChildren(h("h2", {}, "Price")); return; }
    const by = d.trades ? change(d.open, d.last) : "";
    day.replaceChildren(h("h2", {}, `${u.price(d.last)} tUSD`), ...(by ? [h("span", { class: by.startsWith("−") ? "loss" : "gain" }, `${by} in 24 h`)] : []),
      d.trades ? h("span", { class: "muted small" }, `High ${u.price(d.high)} · Low ${u.price(d.low)} · ${u.amt(d.qty)} ${u.sym} traded in 24 h`) : h("span", { class: "muted small" }, "No trades in the last 24 h"));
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
    table.replaceChildren(h("table", {}, h("thead", {}, h("tr", {}, ["Time", "Open", "High", "Low", "Close", `Amount (${u.sym})`, "Trades"].map((t) => h("th", {}, t)))),
      h("tbody", {}, C.candles.slice(-CANDLES).reverse().map((c) => h("tr", {}, [label(c.time, step), u.price(c.open), u.price(c.high), u.price(c.low), u.price(c.close), u.amt(c.qty), c.trades].map((t) => h("td", {}, String(t))))))));
  }

  // refresh reads the market again. An answer that comes after the reader went on to something else is dropped.
  async function refresh() {
    const { market, step } = C;
    if (market === null) return;
    const from = Math.floor(Date.now() / 1000) - CANDLES * step * 2; // some before the chart, for the price it starts at
    try {
      const [candles, days, list] = await Promise.all([api(`api/op/v1/candles/${market}?step=${step}&from=${Math.max(0, from)}`), api("api/op/v1/days"), api(`api/op/v1/trades/${market}?limit=${LISTED}`)]);
      if (market !== C.market) return;
      if (step === C.step) C.candles = candles;
      C.day = days.find((d) => d.market === market) || null;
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
    // view is the chart and the list for a market. u says how its amounts and prices read.
    view(market, u) {
      C.u = u;
      if (market !== C.market) {
        Object.assign(C, { market, candles: null, day: null, trades: null, at: null, failed: false });
        row = [];
        svg.replaceChildren();
        read.replaceChildren();
        refresh();
      }
      draw();
      return node;
    },
  };
}

// short leaves out the decimals of a number over 100: it is a label.
export const short = (text) => (parseFloat(text.replace(/,/g, "")) >= 100 ? text.replace(/\..*$/, "") : text);

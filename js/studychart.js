// The charts of the page "Study": panels one above the other on one axis of time, and a cross that reads a candle.
import { even, ticks } from "./chart.js";
import { thin } from "./study.js";

const TOP = 10, GAP = 34, FOOT = 26, RIGHT = 78, DAY = 86400;
const NS = "http://www.w3.org/2000/svg";
const node = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const dayOf = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const hourOf = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

// scaleOf fits values into a panel: its lowest and highest, and round numbers between them. Prices and money are never below 0.
function scaleOf(values, top, tall, { lo = Infinity, hi = -Infinity, below = false } = {}) {
  const fixed = lo < hi;
  for (const v of fixed ? [] : values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (hi <= lo) { const by = Math.abs(lo) * 0.01 + 1e-9; hi = lo + by; lo -= by; }
  const air = fixed ? 0 : (hi - lo) * 0.05, k = 10 ** Math.max(0, 3 - Math.floor(Math.log10(hi - lo)));
  lo = below ? lo - air : Math.max(0, lo - air); hi += air;
  const marks = ticks(lo * k, hi * k, 4).map((v) => v / k);
  return { y: (v) => top + ((hi - v) / (hi - lo)) * tall, marks, names: even(marks.map((v) => v.toLocaleString("en-US", { maximumFractionDigits: 8 }))) };
}

// times are the moments that are written below the chart: [[time, text]]. The first days of months or years, or single days, or in a
// short time hours and minutes.
export function times(from, to, most) {
  const span = to - from, out = [], day = (t) => dayOf.format(t * 1000);
  const by = [300, 900, 1800, 3600, 10800, 21600, 43200].find((s) => span / s <= most + 1);
  if (by) { for (let t = Math.ceil(from / by) * by; t <= to; t += by) out.push([t, t % DAY ? hourOf.format(t * 1000) : day(t)]); return out; }
  if (span < (45 * most * DAY) / 2) { const s = Math.max(1, Math.ceil(span / DAY / most)) * DAY; for (let t = Math.ceil(from / DAY) * DAY; t <= to; t += s) out.push([t, day(t)]); return out; }
  const d = new Date(from * 1000), months = [1, 2, 3, 6, 12, 24, 60, 120].find((m) => span / DAY / 30.4 / m <= most) ?? 240;
  for (let m = Math.ceil((d.getUTCFullYear() * 12 + d.getUTCMonth() + 1e-9) / months) * months; ; m += months) { const t = Date.UTC(Math.floor(m / 12), m % 12, 1) / 1000; if (t > to) return out; if (t >= from) out.push([t, day(t)]); }
}

// studyChart makes a chart. read(i) hears which candle the cross is on, or null.
//   draw({ from, step, n, panels, label, made })   n candles of `step` seconds from the time `from` on
//     panels: [{ tall, title, held, lines, fit, scale, levels, marks }]
//       held     [[first, last]]: stretches of candles that are shaded
//       lines    [{ v, cls, dot, free }]: a value for each candle; dot: the cross marks it; free: it may leave the panel
//       fit      more values that have to be inside; scale: { lo, hi } fixed, or { below: true } if it can be less than 0
//       levels   values with a line across; marks [{ at, v, up }]: triangles below (up) or above a value
//     made: a text that stands inside the first panels, so that a picture of the chart alone says it too
//   see(i)         moves the cross
export function studyChart({ id, read }) {
  const svg = node("svg", { class: "chart study-chart", role: "img", tabindex: "0", id });
  let D = null, X = null, wide = 0, at = null;

  function paint() {
    if (!D || !wide) return;
    const { from, step, n, panels, label, made } = D, right = wide - RIGHT, x = (i) => 4 + (n > 1 ? i / (n - 1) : 0.5) * (right - 8), most = Math.max(50, Math.floor(right / 2)), g = [], shown = [];
    let top = TOP;
    panels.forEach((p, k) => {
      const lines = p.lines.map((l) => ({ ...l, p: thin(l.v, most) })), s = scaleOf([...lines.filter((l) => !l.free).flatMap((l) => l.p.map(([, v]) => v)), ...(p.fit ?? [])], top, p.tall, p.scale), clip = `${id}Clip${k}`;
      const box = node("clipPath", { id: clip });
      box.append(node("rect", { x: 0, y: top - 4, width: right, height: p.tall + 8 }));
      g.push(box);
      s.marks.forEach((v, i) => g.push(node("line", { x1: 0, x2: right, y1: s.y(v), y2: s.y(v), class: "g" }), node("text", { x: right + 8, y: s.y(v) + 4, class: "t" }, s.names[i])));
      if (p.held?.length) g.push(node("path", { d: p.held.map(([a, b]) => `M${x(a).toFixed(1)} ${top}h${Math.max(1, x(b) - x(a)).toFixed(1)}v${p.tall}H${x(a).toFixed(1)}z`).join(""), class: "study-held" }));
      for (const v of p.levels ?? []) g.push(node("line", { x1: 0, x2: right, y1: s.y(v), y2: s.y(v), class: "study-level" }));
      if (p.title) g.push(node("text", { x: 4, y: top - 12, class: "t" }, p.title));
      if (made && k < 2) g.push(node("text", { x: 8, y: top + 14, class: "study-mark" }, made));
      for (const l of lines) g.push(node("path", { d: l.p.map(([i, v], j) => `${j ? "L" : "M"}${x(i).toFixed(1)} ${s.y(v).toFixed(1)}`).join(""), class: l.cls, ...(l.free ? { "clip-path": `url(#${clip})` } : {}) }));
      const size = (p.marks?.length ?? 0) > 120 ? 4 : 6;
      for (const m of p.marks ?? []) { const d = m.up ? 1 : -1; g.push(node("path", { d: `M${x(m.at)} ${s.y(m.v) + d * 3}l${size} ${d * size * 1.6}h${-2 * size}z`, class: `trade ${m.up ? "bought" : "sold"}` })); }
      shown.push({ s, lines });
      top += p.tall + GAP;
    });
    const tall = top - GAP + FOOT;
    for (const [t, text] of times(from, from + (n - 1) * step, Math.max(2, Math.floor(right / 110)))) { const px = x((t - from) / step); if (px > 34 && px < right - 34) g.push(node("text", { x: px, y: tall - 6, "text-anchor": "middle", class: "t" }, text)); }
    const cross = node("g", {});
    svg.setAttribute("height", tall);
    svg.setAttribute("aria-label", label);
    svg.replaceChildren(...g, cross);
    X = { x, right, tall, shown, cross };
    see(at);
  }

  function see(i) {
    if (!X) return;
    at = i === null ? null : Math.max(0, Math.min(D.n - 1, i));
    const px = at === null ? 0 : X.x(at);
    X.cross.replaceChildren(...(at === null ? [] : [node("line", { x1: px, x2: px, y1: TOP, y2: X.tall - FOOT, class: "cross" }),
      ...X.shown.flatMap(({ s, lines }) => lines.filter((l) => l.dot && l.v[at] !== null).map((l) => node("circle", { cx: px, cy: s.y(l.v[at]), r: 4, class: `study-dot ${l.dot}` })))]));
    read(at);
  }
  svg.addEventListener("pointermove", (e) => { if (X) see(Math.round(((e.clientX - svg.getBoundingClientRect().left - 4) / (X.right - 8)) * (D.n - 1))); });
  svg.addEventListener("pointerleave", () => see(null));
  svg.addEventListener("blur", () => see(null));
  svg.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
    if (!by || !D) return;
    e.preventDefault();
    see((at ?? D.n - 1) + by);
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== wide) { wide = w; paint(); } }).observe(svg);
  return { svg, see, draw: (d) => { D = d; at = null; paint(); } };
}

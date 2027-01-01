// Testing a trading idea on past prices, the part that only counts (specs/study.md). pastprices.js brings the prices,
// studypage.js shows the page. Nothing here is an order: numbers are plain ones, not the whole units that orders use.
//
// A list of conditions is a list of boxes, and a box a list of conditions: everything in a box has to be true at the same
// moment ("And"), and one box is enough ("Or").
import { average, bands, smooth, strength, trend, weighted } from "./chartmath.js";

export const AVERAGE = "average", TWO = "two", RSI = "rsi", MACD = "macd", BANDS = "bands", MOVE = "move", HIGH = "high", LEVEL = "level";
export const GAIN = "gain", LOSS = "loss", TRAIL = "trail", HELD = "held"; // about the coins that were bought: for selling only
export const SIMPLE = "simple", EXPONENTIAL = "exponential", WEIGHTED = "weighted"; // the kinds of average, `avg` of a condition
export const ABOVE = "above", BELOW = "below", UP = "up", DOWN = "down"; // up, down: it crosses

const WAITS = [GAIN, LOSS, TRAIL]; // alone in its box, such a condition is a waiting order
const sides = (how, a, b) => (i) => {
  if (a(i) === null || b(i) === null) return false;
  if (how === ABOVE) return a(i) > b(i);
  if (how === BELOW) return a(i) < b(i);
  if (!i || a(i - 1) === null || b(i - 1) === null) return false;
  return how === UP ? a(i - 1) <= b(i - 1) && a(i) > b(i) : a(i - 1) >= b(i - 1) && a(i) < b(i);
};
const of = (list) => (i) => list[i], level = (v) => () => v;

// Each study: `warm` is how many candles it needs before it says anything, and `make` gives a function that says for
// candle i, at its end, whether it is true. t is what was bought: { price, top, at }.
const RULES = {
  [AVERAGE]: { warm: (c) => c.n - 1, make: (c, d) => sides(c.how, of(d.close), of(d.line(c.avg, c.n))) },
  [TWO]: { warm: (c) => Math.max(c.n, c.m) - 1, make: (c, d) => sides(c.how, of(d.line(c.avg, c.n)), of(d.line(c.avg, c.m))) },
  [RSI]: { warm: (c) => c.n, make: (c, d) => sides(c.how, of(d.once(`rsi${c.n}`, () => strength(d.close, c.n))), level(c.at)) },
  [MACD]: { warm: () => 33, make: (c, d) => { const t = d.once("macd", () => trend(d.close)); return sides(c.how, of(t.line), of(t.signal)); } },
  [BANDS]: { warm: () => 19, make: (c, d) => { const b = d.once("bands", () => bands(d.close)); return sides(c.how, of(d.close), of(c.how === BELOW ? b.low : b.high)); } },
  [MOVE]: { warm: (c) => c.n, make: (c, d) => (i) => i >= c.n && (c.how === UP ? d.close[i] / d.close[i - c.n] - 1 : 1 - d.close[i] / d.close[i - c.n]) * 100 >= c.pct },
  [HIGH]: { warm: (c) => c.n, make: (c, d) => { // above (below) every price of the n candles before
    const edge = d.once(`${c.how}${c.n}`, () => edges(c.how === UP ? d.high : d.low, c.n, c.how === UP));
    return (i) => edge[i] !== null && (c.how === UP ? d.close[i] > edge[i] : d.close[i] < edge[i]);
  } },
  [LEVEL]: { warm: () => 0, make: (c, d) => sides(c.how, of(d.close), level(c.at)) },
  [GAIN]: { warm: () => 0, make: (c, d) => (i, t) => d.close[i] >= t.price * (1 + c.pct / 100) },
  [LOSS]: { warm: () => 0, make: (c, d) => (i, t) => d.close[i] <= t.price * (1 - c.pct / 100) },
  [TRAIL]: { warm: () => 0, make: (c, d) => (i, t) => d.close[i] <= t.top * (1 - c.pct / 100) },
  [HELD]: { warm: () => 0, make: (c) => (i, t) => i - t.at + 1 >= c.n },
};

// edges is, for each place, the highest (lowest) of the n values before it.
function edges(v, n, high) {
  const q = [], out = []; // q: places whose values can still be the edge, the best first
  for (let i = 0; i < v.length; i++) {
    out.push(i >= n ? v[q[0]] : null);
    while (q.length && (high ? v[q.at(-1)] <= v[i] : v[q.at(-1)] >= v[i])) q.pop();
    q.push(i);
    if (q[0] <= i - n) q.shift();
  }
  return out;
}

const MEANS = { [SIMPLE]: average, [EXPONENTIAL]: smooth, [WEIGHTED]: weighted };

// data are the columns of the candles, and what was made of them once.
function data(candles) {
  const made = new Map();
  const once = (key, make) => { if (!made.has(key)) made.set(key, make()); return made.get(key); };
  const d = { once, close: candles.map((c) => c.close), high: candles.map((c) => c.high), low: candles.map((c) => c.low) };
  d.line = (avg, n) => once(`${avg}${n}`, () => MEANS[avg](d.close, n));
  return d;
}

// lines are the averages and bands that a study looks at, for the chart.
export function lines(candles, boxes) {
  const d = data(candles), out = new Map();
  const put = (avg, n) => out.set(`${avg}${n}`, { avg, n, v: d.line(avg, n) });
  for (const c of boxes.flat()) {
    if (c.kind === AVERAGE || c.kind === TWO) put(c.avg, c.n);
    if (c.kind === TWO) put(c.avg, c.m);
    if (c.kind === BANDS) { const b = bands(d.close); out.set("high", { band: true, v: b.high }); out.set("low", { band: true, v: b.low }); }
  }
  return [...out.values()];
}

// panels are the studies with a scale of their own, for below the chart: RSI with the numbers it is held against, and MACD.
export function panels(candles, boxes) {
  const close = candles.map((c) => c.close), out = new Map();
  for (const c of boxes.flat()) {
    if (c.kind === MACD) out.set(MACD, { kind: MACD, ...trend(close) });
    if (c.kind !== RSI) continue;
    if (!out.has(c.n)) out.set(c.n, { kind: RSI, n: c.n, v: strength(close, c.n), levels: [] });
    if (!out.get(c.n).levels.includes(c.at)) out.get(c.n).levels.push(c.at);
  }
  return [...out.values()];
}

// warmth is how many candles have to be there before the first one that is judged. A crossing needs one more.
export const warmth = (boxes) => Math.max(0, ...boxes.flat().map((c) => RULES[c.kind].warm(c) + (c.how === UP || c.how === DOWN ? 1 : 0)));

const year = (t) => new Date(t * 1000).getUTCFullYear();

// signals looks at a study by itself: at the end of which candles it began to be true, and whether it is true at the end of the
// last one. from is the first candle that could be judged. null: there are too few.
export function signals(candles, boxes) {
  const d = data(candles), all = boxes.map((b) => b.map((c) => RULES[c.kind].make(c, d))), from = warmth(boxes), at = [];
  if (from >= candles.length) return null;
  let now = false;
  for (let i = from; i < candles.length; i++) {
    const was = now;
    now = all.some((b) => b.every((is) => is(i)));
    if (now && !was) at.push(i);
  }
  return { from, at, now };
}

// run tests a study. candles: [{ time, open, high, low, close }], oldest first, without gaps.
//   buy, sell     boxes of conditions; no box in sell: it buys once and keeps
//   from, to      seconds: the first and the last candle that count
//   money         what it starts with          fee, slip    shares of what trades: 0.001 is 0.1%
// It judges at the end of a candle and trades at the start of the next one, so it never knows a price before its time. It has
// one purchase at a time, with all its money. A gain, a loss or a fall from the top that stands alone in its box is a
// waiting order: it sells inside a candle, as soon as the price is there, or at the candle's start if that is worse or better already.
// If both a loss and a gain were inside the same candle, the loss counts.
// Buying and keeping begins at the same moment with the same costs. null: there are not at least 2 candles to judge.
export function run({ candles, buy, sell, from = -Infinity, to = Infinity, money, fee, slip }) {
  const d = data(candles), ready = (boxes) => boxes.map((b) => b.map((c) => RULES[c.kind].make(c, d)));
  const first = Math.max(candles.findIndex((c) => c.time >= from), warmth([...buy, ...sell])), last = candles.findLastIndex((c) => c.time <= to);
  if (candles.findIndex((c) => c.time >= from) < 0 || last - first < 1) return null;
  const waits = sell.map((b) => b.length === 1 && WAITS.includes(b[0].kind) && b[0]);
  const ins = ready(buy), outs = ready(sell), which = (boxes, i, t) => boxes.findIndex((b, k) => !(t && waits[k]) && b.every((is) => is(i, t)));
  const trades = [], worth = [], keep = [];
  let cash = money, fees = 0, t = null, next = null, inside = 0;

  const enter = (i, why) => {
    const price = candles[i].open * (1 + slip), qty = cash / (price * (1 + fee));
    t = { buyAt: i, price, qty, paid: cash, why, top: price, at: i };
    fees += cash - qty * price;
    cash = 0;
  };
  const leave = (i, at, why) => {
    const price = at * (1 - slip), got = t.qty * price * (1 - fee);
    fees += t.qty * price - got;
    cash = got;
    trades.push({ buyAt: t.buyAt, buyPrice: t.price, sellAt: i, sellPrice: price, gain: got - t.paid, part: got / t.paid - 1, why: t.why, sold: why });
    t = null;
  };
  // met sells what a waiting order reaches inside candle i. Falls come before gains.
  const met = (i) => {
    const c = candles[i], hits = [];
    waits.forEach((w, k) => {
      if (!w) return;
      const up = w.kind === GAIN, at = (w.kind === TRAIL ? t.top : t.price) * (1 + (up ? 1 : -1) * (w.pct / 100));
      if (up ? c.open >= at : c.open <= at) hits.push({ at: c.open, k, up });
      else if (up ? c.high >= at : c.low <= at) hits.push({ at, k, up });
    });
    if (!hits.length) return;
    hits.sort((a, b) => (b.at === c.open) - (a.at === c.open) || a.up - b.up || (a.up ? a.at - b.at : b.at - a.at)); // what is there at the start; then a fall before a gain; then the nearer one
    leave(i, hits[0].at, hits[0].k);
  };

  const held = money / (candles[first + 1].open * (1 + slip) * (1 + fee));
  for (let i = first; i <= last; i++) {
    const c = candles[i];
    if (next?.buy) enter(i, next.why);
    else if (next) leave(i, c.open, next.why);
    next = null;
    if (t) met(i);
    if (t) { inside++; t.top = Math.max(t.top, c.high); }
    worth.push(t ? t.qty * c.close : cash);
    keep.push(i === first ? money : held * c.close);
    if (i === last) break;
    const why = t ? which(outs, i, t) : which(ins, i, null);
    if (why >= 0) next = { buy: !t, why };
  }
  const open = t && { buyAt: t.buyAt, buyPrice: t.price, sellAt: null, sellPrice: candles[last].close, gain: worth.at(-1) - t.paid, part: worth.at(-1) / t.paid - 1, why: t.why, sold: null };
  return { first, last, trades: open ? [...trades, open] : trades, open: !!open, worth, keep, fees, inside: inside / (last - first),
    end: worth.at(-1), kept: keep.at(-1), won: trades.filter((x) => x.gain > 0).length, closed: trades.length, fall: fall(worth), keptFall: fall(keep), years: years(candles, first, worth, keep) };
}

// fall is the biggest fall from a top to a later low, as a share of that top.
export function fall(v) {
  let top = -Infinity, worst = 0;
  for (const x of v) { top = Math.max(top, x); worst = Math.max(worst, 1 - x / top); }
  return worst;
}

// years says how each calendar year (UTC) went: [{ year, study, keep }], as shares.
function years(candles, first, worth, keep) {
  const out = [];
  let a = worth[0], b = keep[0];
  worth.forEach((v, i) => {
    const y = year(candles[first + i].time);
    if (i + 1 < worth.length && year(candles[first + i + 1].time) === y) return;
    out.push({ year: y, study: v / a - 1, keep: keep[i] / b - 1 });
    a = v; b = keep[i];
  });
  return out;
}

// thin leaves of many values the lowest and the highest of each of `most` pieces, so that a narrow drawing loses no top and no
// low: [[place, value]].
export function thin(v, most) {
  if (v.length <= most * 2) return v.map((x, i) => [i, x]).filter(([, x]) => x !== null);
  const out = [], size = v.length / most;
  for (let k = 0; k < most; k++) {
    let lo = -1, hi = -1;
    for (let i = Math.floor(k * size); i < Math.floor((k + 1) * size); i++) {
      if (v[i] === null) continue;
      if (lo < 0 || v[i] < v[lo]) lo = i;
      if (hi < 0 || v[i] > v[hi]) hi = i;
    }
    for (const i of lo === hi ? [lo] : [Math.min(lo, hi), Math.max(lo, hi)]) if (i >= 0) out.push([i, v[i]]);
  }
  return out;
}

// Where past prices come from (specs/study.md): made-up ones, this exchange's own, or a file that the reader opens. The file is
// read in the browser and goes nowhere. Every source gives candles [{ time, open, high, low, close }], oldest first and
// without gaps; time is the start of a candle in seconds.

const DAY = 86400, WEEK = 7 * DAY;
export const MOST = 60_000; // candles in one test
export const LEAST = 60;    // fewer say nothing

// coarser joins candles into longer ones of `step` seconds, which start at whole steps (UTC). Weeks start on Monday.
const start = (t, step) => t - ((t - (step === WEEK ? 4 * DAY : 0)) % step); // 1 January 1970 was a Thursday
export function coarser(candles, step) {
  const out = [];
  for (const c of candles) {
    const time = start(c.time, step), last = out.at(-1);
    if (last?.time === time) { last.high = Math.max(last.high, c.high); last.low = Math.min(last.low, c.low); last.close = c.close; }
    else out.push({ time, open: c.open, high: c.high, low: c.low, close: c.close });
  }
  return out;
}

// whole fills the steps without a candle with the price before them.
export function whole(candles, step) {
  const out = [];
  for (const c of candles) {
    const last = out.at(-1);
    if (last) for (let t = last.time + step; t < c.time; t += step) out.push({ time: t, open: last.close, high: last.close, low: last.close, close: last.close });
    out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------- made-up prices

export const EXAMPLES = [["rising", "A rising market"], ["falling", "A falling market"], ["sideways", "A market that goes up and down"]];
const FROM = Date.UTC(2021, 0, 1) / 1000, TO = Date.UTC(2027, 0, 1) / 1000, H4 = 14400;
// Shorter candles than 4 hours are cut out of the longer ones: into how long ones, and for how many of the last days, so that they fit
// into one test.
const CUTS = [[3600, Infinity], [900, 600], [300, 200], [60, 40]];
const SEEDS = { rising: 15, falling: 32, sideways: 21 };

// dice gives chance with a fixed start: numbers around 0 that lie as on a bell curve, the same ones each time.
function dice(s) {
  const chance = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance());
}

// cut splits a candle into `parts` shorter ones that belong to it: they start and end where it does, and reach its highest and its
// lowest price, so that joined again they are the same candle. Between its two ends the price walks by chance.
function cut({ time, open, high, low, close }, parts, step, seed) {
  const bell = dice(Math.imul(seed + step, 0x9e3779b1) ^ Math.imul(time / 60, 0x85ebca6b)), far = (high - low) / 1.6 / Math.sqrt(parts); // 1.6: how much wider such a walk is than a usual step of it
  const walk = [0];
  for (let i = 0; i < parts; i++) walk.push(walk[i] + far * bell());
  const inside = (p) => Math.min(high, Math.max(low, p > high ? 2 * high - p : p < low ? 2 * low - p : p));
  const at = walk.map((w, i) => (i === 0 ? open : i === parts ? close : inside(open + ((close - open) * i) / parts + w - (walk[parts] * i) / parts)));
  const out = at.slice(1).map((end, i) => ({ time: time + i * step, open: at[i], close: end, high: Math.min(high, Math.max(at[i], end) + Math.abs(bell()) * far * 0.5), low: Math.max(low, Math.min(at[i], end) - Math.abs(bell()) * far * 0.5) }));
  out.reduce((a, b) => (Math.max(b.open, b.close) > Math.max(a.open, a.close) ? b : a)).high = high;
  out.reduce((a, b) => (Math.min(b.open, b.close) < Math.min(a.open, a.close) ? b : a)).low = low;
  return out;
}

// example makes the prices of a made-up market in candles of `step`: six years, or for short candles the last days of them. They
// are the same each time, and the same market whatever the length of its candles.
export function example(which, step) {
  const [base, days] = (step < H4 && CUTS.find(([s]) => step % s === 0)) || [H4, Infinity];
  let list = market(which).filter((c) => c.time >= TO - days * DAY), long = H4;
  for (const [s] of CUTS) {
    if (s < base) break;
    list = list.flatMap((c) => cut(c, long / s, s, SEEDS[which]));
    long = s;
  }
  return step === long ? list : coarser(list, step);
}

// market makes the six years in candles of 4 hours.
function market(which) {
  const bell = dice(SEEDS[which]), drift = { rising: 0.00013, falling: -0.0001, sideways: 0 }[which], out = [];
  let x = Math.log(1000), wild = 0.011, lean = 0;
  for (let time = FROM; time < TO; time += H4) {
    const open = Math.exp(x);
    wild = Math.max(0.005, Math.min(0.03, wild + 0.03 * (0.011 - wild) + 0.0009 * bell())); // quiet and restless times
    lean = 0.995 * lean + 0.00004 * bell();                                                // stretches that go one way
    x += drift + lean + wild * bell() + (which === "sideways" ? 0.0012 * (Math.log(1000) - x) : 0);
    const close = Math.exp(x), far = () => 1 + Math.abs(bell()) * wild * 0.5;
    out.push({ time, open, close, high: Math.max(open, close) * far(), low: Math.min(open, close) / far() });
  }
  return out;
}

// ---------------------------------------------------------------- this exchange's prices

const ASK = 1000; // the most candles of one answer (specs/operator-v0.13.md)
const HAS = [DAY, H4, 3600, 900, 300, 60]; // the lengths it has; the three shortest for the last week only

// traded reads a market's candles of `step` from the exchange, newest first, as many as a test takes. price(raw) turns the
// exchange's whole numbers into plain ones. A length that the exchange does not have is joined from the next shorter one. The
// candle that still runs is left out: nobody knows yet how it ends.
export async function traded({ api, market, step, price, now = Date.now() / 1000, most = 9 * ASK }) {
  const out = [], by = HAS.find((s) => step % s === 0), since = by < 3600 ? now - WEEK : 0;
  for (let to = Math.floor(now); out.length < most;) {
    const from = Math.max(0, to - ASK * by), part = await api(`api/op/v1/candles/${market}?step=${by}&from=${from}&to=${to}`);
    out.unshift(...part.filter((c) => !out.length || c.time < out[0].time));
    if (!from || (!part.length && (!since || from < since))) break; // in minutes a quiet night is no end
    to = from - 1;
  }
  const list = coarser(out.map((c) => ({ time: c.time, open: price(c.open), high: price(c.high), low: price(c.low), close: price(c.close) })), step), end = start(Math.floor(now), step), { close } = list.at(-1) ?? {};
  if (list.length && list.at(-1).time < end) list.push({ time: end, open: close, high: close, low: close, close });
  return whole(list, step).filter((c) => c.time < end);
}

// ---------------------------------------------------------------- a file of the reader's own

export class BadFile extends Error {}
const NAMES = { time: /^(unix|time|timestamp|date|datetime|date\/time|open ?time|time ?open|snapped_at)\b/i, open: /^open$|^open ?\(|^open price/i, high: /^high/i, low: /^low/i, close: /^(close|last|price)( price)?$|^close ?\(|^close\/last/i };

// split cuts a line into its fields, minding quotes.
function split(line, by) {
  const out = [""];
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === by && !quoted) out.push("");
    else out[out.length - 1] += ch;
  }
  return out.map((x) => x.trim());
}

// number reads 1234.5, 1,234.5, $1,234.5 and, in files with a decimal comma, 1.234,5. null: it is none.
function number(text, comma) {
  let t = (text ?? "").replace(/[$€£\s]/g, "");
  t = comma ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  return /^\d*\.?\d+(e[+-]?\d+)?$/i.test(t) ? Number(t) : null;
}

// stamps turns a column of times into seconds. Dates are UTC. For 3/4/2026 the whole column decides whether the day or the month
// comes first: the reading without an impossible month, and of two possible ones that whose steps are the most even.
function stamps(texts) {
  if (texts.every((t) => /^\d{9,19}(\.\d+)?$/.test(t))) return texts.map((t) => { let n = Number(t); while (n > 1e11) n /= 1000; return Math.floor(n); });
  const parts = texts.map((t) => /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(AM|PM)?\s*(Z|UTC|[+-]00:?00)?$/i.exec(t));
  const at = (y, m, d, p) => { const hour = p[7] ? (Number(p[4]) % 12) + (/pm/i.test(p[7]) ? 12 : 0) : Number(p[4] || 0), t = Date.UTC(y, m - 1, d, hour, Number(p[5] || 0), Number(p[6] || 0)) / 1000; return m >= 1 && m <= 12 && new Date(t * 1000).getUTCDate() === Number(d) && y > 1900 ? t : NaN; };
  if (parts.every(Boolean)) {
    if (parts.every((p) => p[1].length === 4)) return parts.map((p) => at(+p[1], +p[2], +p[3], p));
    const ways = [parts.map((p) => at(+p[3], +p[1], +p[2], p)), parts.map((p) => at(+p[3], +p[2], +p[1], p))].filter((w) => w.every((t) => !Number.isNaN(t)));
    const uneven = (w) => { const by = w.slice(1).map((t, i) => Math.abs(t - w[i])).sort((a, b) => a - b), mid = by[by.length >> 1]; return by.reduce((n, x) => n + (x !== mid), 0); };
    return ways.sort((a, b) => uneven(a) - uneven(b))[0] ?? [NaN];
  }
  return texts.map((t) => (/[a-z]{3}/i.test(t) && /\d{4}/.test(t) ? Date.parse(/\d:\d\d/.test(t) ? t : `${t} UTC`) / 1000 : NaN)); // "Dec 31, 2026"
}

// readFile turns the text of a price file into { step, candles }. It takes a table with a line for each candle, separated by commas,
// semicolons or tabs, in either order of time, with names above the columns, or without names in the order time, open, high,
// low, close. A file with one price a line is enough.
export function readFile(text) {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const by = [";", "\t", ","].find((ch) => rows.slice(0, 5).filter((l) => l.includes(ch)).length >= Math.min(rows.length, 5) - 1 && rows.at(-1)?.includes(ch));
  if (!by || rows.length < 2) throw new BadFile("This is no table of prices. It needs a line for each day or hour, with its time and its price.");
  const table = rows.map((l) => split(l, by)), head = table.slice(0, 5).findIndex((r) => r.some((x) => NAMES.time.test(x)) && r.some((x) => NAMES.close.test(x)));
  let col = { time: 0, open: 1, high: 2, low: 3, close: 4 }, body = table;
  if (head >= 0) {
    const find = (re) => table[head].findIndex((x) => re.test(x));
    col = Object.fromEntries(Object.entries(NAMES).map(([k, re]) => [k, find(re)]));
    body = table.slice(head + 1);
  } else if (table.at(-1).length < 5) col = { time: 0, open: -1, high: -1, low: -1, close: 1 };
  else if (table.slice(0, 2).some((r) => /[a-z]{3}/i.test(r[1]))) throw new BadFile("The names of its columns are not known. They have to say time or date, and close or price.");
  const comma = by !== "," && body.slice(0, 20).some((r) => /,\d+$/.test(r[col.close] ?? "")) && body.slice(0, 20).every((r) => !/,\d*\./.test(r[col.close] ?? ""));
  const good = body.filter((r) => r[col.time] && number(r[col.close], comma) > 0);
  if (good.length < body.length * 0.95) throw new BadFile("Too many of its lines have no price.");
  const times = stamps(good.map((r) => r[col.time]));
  if (!times.length || times.some((t) => !(t > 0))) throw new BadFile("The times in it could not be read. Use a date like 2026-12-31, or seconds since 1970.");
  const full = col.open >= 0 && col.high >= 0 && col.low >= 0, seen = new Map();
  good.forEach((r, i) => {
    const close = number(r[col.close], comma), [open, high, low] = full ? [col.open, col.high, col.low].map((k) => number(r[k], comma)) : [];
    seen.set(times[i], open && high && low ? { time: times[i], open, high: Math.max(open, high, low, close), low: Math.min(open, high, low, close), close } : { time: times[i], close });
  });
  const list = [...seen.values()].sort((a, b) => a.time - b.time);
  list.forEach((c, i) => { if (!c.open) { c.open = i ? list[i - 1].close : c.close; c.high = Math.max(c.open, c.close); c.low = Math.min(c.open, c.close); } });
  if (list.length < LEAST) throw new BadFile(`It has only ${list.length} prices. A test needs at least ${LEAST}.`);
  const gaps = list.slice(1).map((c, i) => c.time - list[i].time).sort((a, b) => a - b), step = gaps[gaps.length >> 1];
  if (step > 7 * DAY) throw new BadFile("Its prices are more than a week apart. Use a file with a price for each day or hour.");
  return { step, candles: list };
}

// The wallet page's graph of what the account was worth, and what it gained, over time. Nobody keeps that for the
// trader: the page works it out backwards, from what the account holds now, by undoing its trades, deposits,
// withdrawals and funding one after the other, with the prices the exchange traded at.
import { ticks } from "./chart.js";

const PERIODS = [["1d", "Day", 86400], ["7d", "Week", 7 * 86400], ["30d", "Month", 30 * 86400], ["1y", "Year", 365 * 86400]];
const STEPS = [60, 300, 900, 3600, 14400, 86400]; // that candles come in
const POINTS = 200;
const MOST = 20_000; // trades read for one graph
const FRESH = 60_000;

// stepFor is the finest step that covers a span with at most POINTS points.
export const stepFor = (span) => STEPS.find((s) => span / s <= POINTS) || STEPS.at(-1);

// priceAt makes a function of time out of candles (oldest first): the last close by then, or the first price there is.
export function priceAt(candles, step) {
  return (t) => {
    let lo = 0, hi = candles.length; // the first candle that ends after t
    while (lo < hi) { const mid = (lo + hi) >> 1; if (candles[mid].time + step <= t) lo = mid + 1; else hi = mid; }
    return lo ? candles[lo - 1].close : candles[0]?.open ?? null;
  };
}

// curve works out the points. `now` is { worth, base, pos, coins }: all dollars with gains and losses (futures included,
// coins not), lots of ZCD, contracts by market, and lots of the other spot coins by market. `price(market, t)` is a price
// per lot or contract. `events` are { at, market, buy, qty, quote, fee } (trades), { at, asset, amount } (paid in; below
// 0: taken out; coins in lots, assets as in coins.js) and { at, market, change } (funding index). Gives { t, value, gain } for each of `times`, oldest first.
export function curve({ times, now, price, events }) {
  const end = times.at(-1), pos = { ...now.pos }, coins = { ...now.coins };
  let base = now.base, cash = now.worth - Object.entries(pos).reduce((s, [m, q]) => s + q * (price(Number(m), end) ?? 0), 0);
  let flow = 0; // paid in after the point, at the prices of then
  const past = events.toSorted((a, b) => b.at - a.at), out = [];
  let i = 0;
  for (const t of times.toReversed()) {
    for (; i < past.length && past[i].at > t; i++) {
      const e = past[i];
      if (e.change !== undefined) cash += (pos[e.market] || 0) * e.change;
      else if (e.asset !== undefined) {
        const coin = e.asset > 1 ? e.asset - 1 : 0;
        flow += e.asset === 1 ? e.amount : e.amount * (price(coin, e.at) ?? 0);
        if (e.asset === 1) cash -= e.amount; else if (coin) coins[coin] = (coins[coin] || 0) - e.amount; else base -= e.amount;
      } else {
        const by = e.buy ? e.qty : -e.qty;
        if (e.market in coins) coins[e.market] -= by; else if (e.market) pos[e.market] = (pos[e.market] || 0) - by; else base -= by;
        cash += (e.buy ? e.quote : -e.quote) + e.fee;
      }
    }
    const value = cash + (base ? base * (price(0, t) ?? 0) : 0) + [...Object.entries(pos), ...Object.entries(coins)].reduce((s, [m, q]) => s + (q ? q * (price(Number(m), t) ?? 0) : 0), 0);
    out.push({ t, value, flow });
  }
  out.reverse();
  const near = (v) => (Math.abs(v) < 0.5 ? 0 : v); // what is left of adding fractions
  return out.map(({ t, value, flow }) => ({ t, value: near(value), gain: near(value + flow - (out[0].value + out[0].flow)) }));
}

const NS = "http://www.w3.org/2000/svg";
const node = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const H = 220, TOP = 12, LOW = H - 26, RIGHT = 84;
const long = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }), date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

// valueGraph makes the card. holdings() is the wallet page's rows (holdings.js), moves() its deposits and withdrawals.
export function valueGraph({ h, S, api, tusd, currency, holdings, moves, futures, worthOf }) {
  const V = { period: "1d", what: "value", points: null, note: "", at: null, asked: 0, busy: false, index: null, wide: 0 };
  const money = (v) => `${S.veil(`${v < 0 ? "−" : ""}${tusd(BigInt(Math.round(Math.abs(v) / 10000)) * 10000n)}`)} tUSD`;
  const svg = node("svg", { class: "chart", role: "img", height: H, tabindex: "0" });
  const head = h("div", { class: "chart-day" }), note = h("p", { class: "hint" }), periods = h("div", { class: "seg small-seg", role: "group", "aria-label": "Period" }), whats = h("div", { class: "seg small-seg", role: "group", "aria-label": "What the graph shows" });
  const el = h("div", { class: "card mt", id: "valueGraph" }, h("div", { class: "card-head wrap" }, h("h2", {}, "Account value over time"), h("div", { class: "row-btns" }, whats, periods)), head, svg, note);
  const see = (i) => { V.at = i; draw(); };
  svg.addEventListener("pointermove", (e) => { if (V.points) see(Math.max(0, Math.min(V.points.length - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left) / (V.wide - RIGHT)) * (V.points.length - 1))))); });
  svg.addEventListener("pointerleave", () => see(null));
  svg.addEventListener("blur", () => see(null));
  svg.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || !V.points) return;
    e.preventDefault();
    see(Math.max(0, Math.min(V.points.length - 1, (V.at ?? V.points.length - 1) + by)));
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== V.wide) { V.wide = w; draw(); } }).observe(svg);

  async function trades(from) {
    const out = [];
    for (;;) {
      const p = await api(`api/trades?x=${S.box.x}&y=${S.box.y}&from=${from}&to=${2 ** 50}`);
      out.push(...p.trades);
      if (!p.more) return out;
      if (out.length > MOST) return null;
      from = p.trades.at(-1).time + 1;
    }
  }

  async function load() {
    const m = moves(), rows = holdings(), pnl = S.pnl, { index } = S.account;
    if (!m || !pnl || pnl.index !== index) return; // asked again with the next drawing
    V.busy = true;
    V.asked = Date.now();
    const { period } = V, now = Math.floor(Date.now() / 1000), span = PERIODS.find(([p]) => p === period)[2];
    try {
      const all = await trades(now - span);
      if (!all) throw new Error("There are too many trades in this period to draw. Choose a shorter one.");
      const first = Math.min(...m.moves.map((x) => x.at || now), ...(all.length ? [all[0].time] : []), now - 600);
      const from = Math.max(now - span, m.cut || !m.complete ? 0 : first - 60, pnl.since || 0), step = stepFor(now - from);
      const lot = Number(S.cfg.assets.spotLot || 1), pos = {}, total = (asset) => Number(rows.find((r) => r.asset === asset).total);
      const coins = Object.fromEntries((S.cfg.coins || []).map((c) => [c.id, total(1 + c.id)]));
      const counted = new Set(), add = (acct, k, n) => { counted.add(`${acct}/${k}`); pos[k] = (pos[k] || 0) + n; };
      for (const [k, o] of Object.entries(pnl.open || {})) add(index, k, o.pos);
      for (const [acct, open] of Object.entries(pnl.pockets || {})) for (const [k, o] of Object.entries(open)) add(acct, k, o.pos);
      if (pnl.since) for (const p of futures.positionsNow() || []) if (!counted.has(`${index + (p.pocket || 0)}/${p.market}`)) add(index + (p.pocket || 0), p.market, p.pos); // open since before the count
      const used = [...new Set([0, ...Object.keys(coins).filter((k) => coins[k]).map(Number), ...Object.keys(pos).map(Number), ...all.map((t) => t.market), ...m.moves.filter((x) => x.asset > 1).map((x) => x.asset - 1)])];
      const back = Math.max(0, from - 100 * step);
      const [prices, funds] = await Promise.all([
        Promise.all(used.map((k) => api(`api/op/v1/candles/${k}?step=${step}&from=${back}`).then((c) => [k, priceAt(c, step)]))).then((l) => new Map(l)),
        Promise.all(used.filter((k) => k && !(k in coins)).map((k) => api(`api/op/v1/funding/${k}?from=${from - (from % 3600)}`).then((l) => l.map((f) => ({ market: k, change: f.change, at: Math.min(f.time + 3600, now) }))))).then((l) => l.flat())]);
      const times = [];
      for (let t = now; t > from; t -= step) times.unshift(t);
      times.unshift(from);
      const events = [...all.map((t) => ({ ...t, at: t.time })), ...funds,
        ...m.moves.map((x) => ({ at: x.at, asset: x.asset, amount: (x.kind === "deposit" ? 1 : -1) * Number(x.amount) / (x.asset ? 1 : lot) }))];
      const nowOf = (k) => { const v = k ? worthOf(k) : null; return v === null ? null : Number(v); };
      const points = curve({ times, now: { worth: total(1), base: total(0) / lot, pos, coins }, events,
        price: (k, t) => (t >= now ? nowOf(k) : null) ?? prices.get(k)?.(t) ?? null });
      if (period !== V.period || S.account?.index !== index) return;
      Object.assign(V, { points, index, note: pnl.since > now - span ? `Trades are counted from ${long.format(new Date(pnl.since * 1000))}.` : m.complete ? "" : "Still reading older deposits, so the graph may change." });
    } catch (e) {
      if (period === V.period) Object.assign(V, { points: null, note: e.message });
    } finally { V.busy = false; draw(); }
  }

  function draw() {
    const pick = (list, key) => list.map(([id, label]) => h("button", { type: "button", class: V[key] === id ? "on" : "", "aria-pressed": String(V[key] === id), onclick: () => { V[key] = id; if (key === "period") { V.asked = 0; V.points = null; V.at = null; load(); } draw(); } }, label));
    periods.replaceChildren(...pick(PERIODS, "period"));
    whats.replaceChildren(...pick([["value", "Value"], ["gain", "Gain or loss"]], "what"));
    note.textContent = `${V.note ? `${V.note} ` : ""}The gain or loss leaves out what you paid in and took out. Older points use the prices at which this exchange traded.`;
    const list = V.points, w = V.wide, right = w - RIGHT, g = [];
    if (!w) return;
    if (!list || list.length < 2) {
      head.replaceChildren();
      svg.replaceChildren(node("text", { x: w / 2, y: H / 2, "text-anchor": "middle", class: "t" }, V.busy || !V.asked ? "…" : "Nothing to show yet"));
      return;
    }
    const v = list.map((p) => p[V.what]);
    let lo = Math.min(...v), hi = Math.max(...v);
    const air = Math.max((hi - lo) * 0.08, Math.abs(hi) * 0.0005, 10000);
    lo -= air; hi += air;
    const x = (i) => (i / (list.length - 1)) * right, y = (q) => TOP + ((hi - q) / (hi - lo)) * (LOW - TOP);
    // tenths of a dollar where they matter, whole ones where they do not
    const unit = hi - lo < 5e6 ? 1e4 : 1e6, dec = unit === 1e4 ? 2 : 0;
    for (const n of ticks(lo / unit, hi / unit, 5)) {
      g.push(node("line", { x1: 0, x2: right, y1: y(n * unit), y2: y(n * unit), class: "g" }), node("text", { x: right + 8, y: y(n * unit) + 4, class: "t" }, S.hides() ? "•••" : ((n * unit) / 1e6 + 0).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })));
    }
    const line = v.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(q).toFixed(1)}`).join("");
    const floor = V.what === "gain" ? Math.max(TOP, Math.min(LOW, y(0))) : LOW;
    g.push(node("path", { d: `${line}L${right} ${floor}L0 ${floor}Z`, class: "worth-fill" }), node("path", { d: line, class: "worth-line" }));
    if (V.what === "gain") g.push(node("line", { x1: 0, x2: right, y1: floor, y2: floor, class: "last" }));
    const span = list.at(-1).t - list[0].t, says = (t) => (span > 2 * 86400 ? date : clock).format(new Date(t * 1000));
    const every = Math.max(1, Math.ceil(list.length / Math.max(2, Math.floor(right / 110))));
    for (let i = every; i < list.length - every / 2; i += every) g.push(node("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "t" }, says(list[i].t)));
    const at = V.at === null ? null : Math.min(V.at, list.length - 1), p = list[at ?? list.length - 1];
    if (at !== null) g.push(node("line", { x1: x(at), x2: x(at), y1: TOP, y2: LOW, class: "cross" }), node("circle", { cx: x(at), cy: y(v[at]), r: 4, class: "worth-dot" }));
    svg.replaceChildren(...g);
    const signed = (q) => (S.hides() ? money(q) : `${q > 0 ? "+" : ""}${money(q)}`), tone = (q) => (Math.round(q / 1e4) ? (q > 0 ? "gain" : "loss") : "");
    const here = currency.show(p[V.what], { sign: V.what === "gain" });
    head.replaceChildren(h("h2", {}, V.what === "value" ? money(p.value) : h("span", { class: tone(p.gain) }, signed(p.gain))),
      ...(here ? [h("span", { class: "muted small", translate: "no" }, S.veil(here))] : []), h("span", { class: "muted small" }, at === null ? "now" : long.format(new Date(p.t * 1000))),
      V.what === "value" ? h("span", { class: `small ${tone(p.gain)}` }, `${signed(p.gain)} gained since ${long.format(new Date(list[0].t * 1000))}`) : h("span", { class: "muted small" }, `since ${long.format(new Date(list[0].t * 1000))}`));
    svg.setAttribute("aria-label", `${V.what === "value" ? "Account value" : "Gain or loss"} from ${long.format(new Date(list[0].t * 1000))} to now: from ${money(v[0])} to ${money(v.at(-1))}, lowest ${money(Math.min(...v))}, highest ${money(Math.max(...v))}. The arrow keys read the points.`);
  }

  return { view() {
    if (V.index !== null && V.index !== S.account?.index) Object.assign(V, { points: null, asked: 0, index: null });
    if (!V.busy && Date.now() - V.asked > FRESH) load();
    draw();
    return el;
  } };
}

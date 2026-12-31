// Funding: what longs and shorts of a futures market pay each other. The price signers sign an index with every
// batch; a long owes its growth on each contract and a short gets it (specs/funding-display.md).

const YEAR = 24 * 365;
const SOON = 60; // seconds of index before a rate is worth showing

// rate is the funding of an hour as a share of the price: above 0 longs pay shorts. null: not known yet.
export function rate(f) {
  return !f || f.seconds < SOON || !f.mark ? null : (f.change / f.mark) * (3600 / f.seconds);
}

const percent = (x, dec) => `${x < 0 ? "−" : "+"}${(Math.abs(x) * 100).toFixed(dec)}%`;
export const hourly = (r) => (r === null ? "–" : percent(r, 4));
export const yearly = (r) => (r === null ? "–" : percent(r * YEAR, Math.abs(r * YEAR) < 0.1 ? 1 : 0));

// who says which side pays.
export const who = (r) => (r === null ? "" : r > 0 ? "longs pay shorts" : r < 0 ? "shorts pay longs" : "nobody pays");

// owed is what a position has paid so far, in quote units: below 0 it has received. `open` is its line in
// GET /v1/pnl, `index` the market's funding index now.
export function owed(open, index) {
  if (!open) return 0n;
  return BigInt(open.paid || 0) + (open.at ? BigInt(open.pos) * (BigInt(index) - BigInt(open.index || 0)) : 0n);
}

// paidInAll is the funding of all positions there were and are, isolated ones too. index(market) is null if it is not known.
export function paidInAll(pnl, index) {
  let t = BigInt(pnl?.paid || 0);
  for (const [m, o] of [pnl?.open, ...Object.values(pnl?.pockets || {})].flatMap((x) => Object.entries(x || {}))) {
    const now = index(Number(m));
    if (o.at && now !== null) t += BigInt(o.pos) * (BigInt(now) - BigInt(o.index || 0));
  }
  return t;
}

const NS = "http://www.w3.org/2000/svg";
const node = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const at = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// bars draws a rate for each hour, up for longs paying and down for shorts paying.
function bars(list) {
  const W = 640, H = 150, M = H / 2, top = Math.max(...list.map((x) => Math.abs(x.rate)), 1e-9);
  const slot = W / Math.max(list.length, 24), svg = node("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Funding of the last ${list.length} hours` });
  svg.append(node("line", { x1: 0, x2: W, y1: M, y2: M, class: "g" }));
  list.forEach((x, i) => {
    const tall = Math.max(1, (Math.abs(x.rate) / top) * (M - 18));
    const bar = node("rect", { x: W - (list.length - i) * slot + 1, y: x.rate >= 0 ? M - tall : M, width: Math.max(1, slot - 2), height: tall, class: x.rate >= 0 ? "pay-long" : "pay-short" });
    bar.append(node("title", {}, `${at.format(new Date(x.time * 1000))}: ${hourly(x.rate)}`));
    svg.append(bar);
  });
  svg.append(node("text", { x: 0, y: 12, class: "t" }, percent(top, 4)), node("text", { x: 0, y: H - 3, class: "t" }, percent(-top, 4)));
  return svg;
}

// fundingDialog shows a market's funding: now, hour by hour, and what it means. `now()` is its line in GET /v1/funding.
export function fundingDialog({ h, api, modal, toast }) {
  return async (m, now) => {
    let hours;
    try { hours = await api(`api/op/v1/funding/${m.id}?from=${Math.max(0, Math.floor(Date.now() / 1000) - 7 * 86400)}`); } catch (e) { toast(e.message, "bad"); return; }
    const list = hours.filter((x) => x.mark).map((x) => ({ time: x.time, rate: x.change / x.mark }));
    const r = rate(now), mean = list.length ? list.reduce((t, x) => t + x.rate, 0) / list.length : null;
    const box = modal(h("h2", {}, `Funding of ${m.symbol} futures`),
      h("p", {}, "It keeps the futures price near the price of the coin itself. When it is above zero, longs pay it to shorts; below zero, shorts pay longs. The exchange keeps none of it."),
      h("dl", { class: "kv", id: "fundingNow" },
        h("dt", {}, "Now, for an hour"), h("dd", {}, r === null ? "–" : `${hourly(r)}, ${who(r)}`),
        h("dt", {}, "At that rate, in a year"), h("dd", {}, yearly(r)),
        mean === null ? null : [h("dt", {}, `Average of the last ${list.length} ${list.length === 1 ? "hour" : "hours"}`), h("dd", {}, hourly(mean))],
        r === null ? null : [h("dt", {}, "On a long worth 1,000 tUSD, in a day"), h("dd", {}, `${r < 0 ? "gets" : "pays"} ${(Math.abs(r) * 24000).toFixed(2)} tUSD`)]),
      list.length ? h("div", { class: "mt" }, bars(list.slice(-72))) : h("div", { class: "empty" }, "No hour has passed yet."),
      list.length ? h("details", { class: "field mt" }, h("summary", {}, "Hour by hour"), h("div", { class: "chart-table" }, h("table", { id: "fundingHours" },
        h("tr", {}, h("th", {}, "Hour from"), h("th", { class: "num" }, "Rate"), h("th", {}, "Who paid")),
        list.toReversed().map((x) => h("tr", {}, h("td", {}, at.format(new Date(x.time * 1000))), h("td", { class: "num" }, hourly(x.rate)), h("td", {}, who(x.rate))))))) : null,
      h("p", { class: "hint" }, "There is no hour of payment to wait for: every batch charges what has added up since the one before."),
      h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => box.close() }, "Close")));
  };
}

// The depth chart: how much waits in the order book, added up from the best price outwards. Buyers are on the left,
// sellers on the right, so nothing depends on telling green from red. The book has every price in it; the live feed
// tells only the best ones of each side, and the rest stays as it was last read.
import { even, short, svgNode as s, ticks } from "./chart.js";

export const FED = 25; // prices of each side in the live feed (specs/operator-v0.14.md)
export const RANGES = [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100]; // how far from the middle it shows, in percent

// joined is the feed's book with the prices beyond the feed's from `last`, the whole book read before.
export function joined(last, fed) {
  const side = (best, all, beyond) => (best.length < FED ? best : [...best, ...all.filter((l) => beyond(l.price, best.at(-1).price))]);
  return { ...fed, bids: side(fed.bids, last?.bids || [], (p, end) => p < end), asks: side(fed.asks, last?.asks || [], (p, end) => p > end) };
}

// middle is halfway between the best two prices, or the best price if only one side is there. 0: an empty book.
export function middle({ bids, asks }) {
  const a = asks[0]?.price, b = bids[0]?.price;
  return a && b ? (a + b) / 2 : a || b || 0;
}

// rangeFor is the narrowest range that shows four out of five prices of each side.
export function rangeFor(book) {
  const mid = middle(book), far = (l) => (l.length ? Math.abs(l[Math.ceil(l.length * 0.8) - 1].price / mid - 1) * 100 : 0);
  const need = Math.max(far(book.bids), far(book.asks)) * 1.05, i = RANGES.findIndex((r) => r > need);
  return i < 0 ? RANGES.length - 1 : i;
}

// upTo adds up the orders of one side from the best one to price p: { qty, worth }.
export function upTo({ bids, asks }, buy, p) {
  let qty = 0, worth = 0;
  for (const l of buy ? bids : asks) {
    if (buy ? l.price < p : l.price > p) break;
    qty += l.qty;
    worth += l.qty * l.price;
  }
  return { qty, worth };
}

const H = 236, TOP = 24, LOW = H - 26, RIGHT = 62;

export function depthChart({ h, tusd }) {
  const C = { market: null, u: null, book: null, at: null, pointed: false, wide: 0, auto: 0, scale: null };
  const chosen = new Map(); // the range the reader chose for a market
  const svg = s("svg", { class: "chart", tabindex: "0", role: "img", height: H, "data-act": "depth" });
  const read = h("div", { class: "chart-read" });
  const name = h("span", { title: "Price range" });
  const button = (by, label, sign) => h("button", { type: "button", "aria-label": label, onclick: () => { chosen.set(C.market, range() + by); C.at = null; draw(); } }, sign);
  const less = button(-1, "Narrower price range", "−"), more = button(1, "Wider price range", "+");
  const card = h("div", { class: "card", id: "depth" },
    h("div", { class: "card-head" }, h("h2", {}, "Depth chart"), h("div", { class: "grouper", role: "group", "aria-label": "Price range of the depth chart" }, less, name, more)),
    read, svg, h("p", { class: "hint" }, "All waiting orders, added up from the middle price outwards. A high step means that a lot waits at that price."));

  const range = () => chosen.get(C.market) ?? C.auto;
  const see = (p, pointed = false) => { Object.assign(C, { at: p, pointed }); draw(); };
  const point = (e) => {
    const { scale } = C, x = e.clientX - svg.getBoundingClientRect().left;
    if (scale) see(x > C.wide - RIGHT ? null : Math.round(scale.lo + (Math.max(0, x) / (C.wide - RIGHT)) * (scale.hi - scale.lo)), true);
  };
  for (const name of ["pointerdown", "pointermove"]) svg.addEventListener(name, point);
  svg.addEventListener("pointerleave", () => see(null));
  document.addEventListener("pointermove", (e) => { if (C.pointed && !e.composedPath().includes(svg)) see(null); }); // it left while the page was drawn anew
  svg.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== svg) see(null); })); // a page that is drawn anew gives the focus back
  svg.addEventListener("keydown", (e) => { // from one price with orders to the next
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || !C.scale) return;
    e.preventDefault();
    const { lo, hi, mid } = C.scale, from = C.at ?? mid, all = [...C.book.bids, ...C.book.asks].map((l) => l.price).filter((p) => p >= lo && p <= hi && (p - from) * by > 0);
    if (all.length) see(by > 0 ? Math.min(...all) : Math.max(...all));
  });
  new ResizeObserver(() => { const w = svg.clientWidth; if (w && w !== C.wide) { C.wide = w; draw(); } }).observe(svg);

  function draw() {
    const { u, book, wide } = C, mid = book && middle(book);
    less.disabled = !mid || range() === 0;
    more.disabled = !mid || range() === RANGES.length - 1;
    if (!u || !wide) return; // it is drawn when it has a place on the page
    if (!mid) {
      C.scale = null;
      read.replaceChildren();
      name.textContent = "–";
      svg.replaceChildren(s("text", { x: wide / 2, y: H / 2, "text-anchor": "middle", class: "t" }, book ? "No orders in the book right now" : "…"));
      svg.setAttribute("aria-label", "Depth chart: no orders");
      return;
    }
    const part = RANGES[range()] / 100, right = wide - RIGHT, lo = mid * (1 - part), hi = mid * (1 + part);
    C.scale = { lo, hi, mid };
    name.textContent = `±${RANGES[range()]}%`;
    const buys = upTo(book, true, lo), sells = upTo(book, false, hi), most = Math.max(1, buys.qty, sells.qty) * 1.08;
    const x = (p) => ((p - lo) / (hi - lo)) * right, y = (q) => LOW - (q / most) * (LOW - TOP), g = [];
    for (const q of ticks(0, most, 5).slice(1)) g.push(s("line", { x1: 0, x2: right, y1: y(q), y2: y(q), class: "g" }), s("text", { x: right + 8, y: y(q) + 4, class: "t" }, short(u.amt(q))));
    g.push(s("line", { x1: 0, x2: right, y1: LOW, y2: LOW, class: "g" }), s("text", { x: right + 8, y: LOW + 4, class: "t" }, u.sym));
    const at = ticks(Math.ceil(lo), Math.floor(hi), Math.max(2, Math.floor(right / 84))), names = even(at.map(u.price));
    at.forEach((p, i) => { if (x(p) > 26 && x(p) < right - 22) g.push(s("text", { x: x(p), y: H - 7, "text-anchor": "middle", class: "t" }, names[i])); });
    g.push(s("line", { x1: x(mid), x2: x(mid), y1: TOP - 6, y2: LOW, class: "g" }), s("text", { x: x(mid), y: TOP - 11, "text-anchor": "middle", class: "t" }, u.price(Math.round(mid))));

    const side = (levels, cls, edge) => {
      let q = 0, d = "", from = null;
      for (const l of levels) {
        if (cls === "buy" ? l.price < lo : l.price > hi) break;
        const px = x(l.price).toFixed(1);
        d += d ? `H${px}` : `M${px} ${LOW}`;
        from ??= px;
        q += l.qty;
        d += `V${y(q).toFixed(1)}`;
      }
      if (d) g.push(s("path", { d: `${d}H${edge}V${LOW}H${from}Z`, class: `deep-fill ${cls}` }), s("path", { d: `${d}H${edge}`, class: `deep ${cls}` }));
    };
    side(book.bids, "buy", 0);
    side(book.asks, "sell", right.toFixed(1));
    g.push(s("text", { x: 4, y: TOP - 11, class: "t" }, "Buyers"), s("text", { x: right - 4, y: TOP - 11, "text-anchor": "end", class: "t" }, "Sellers"));

    const amount = (v) => `${u.amt(v)} ${u.sym}`, fact = (cls, k, v) => h("span", {}, cls ? h("i", { class: `swatch ${cls}` }) : null, `${k} `, h("b", {}, v));
    // Always three facts, so that the drawing does not move under the pointer.
    const p = C.at === null ? null : Math.max(Math.ceil(lo), Math.min(Math.floor(hi), C.at));
    if (p === null) read.replaceChildren(fact("", "Middle price", `${u.price(Math.round(mid))} tUSD`), fact("buy", "Buy orders", amount(buys.qty)), fact("sell", "Sell orders", amount(sells.qty)));
    else {
      const buy = p <= mid, sum = upTo(book, buy, p), off = (p / mid - 1) * 100, px = x(p);
      g.push(s("line", { x1: px, x2: px, y1: TOP, y2: LOW, class: "cross" }), s("circle", { cx: px, cy: y(sum.qty), r: 4, class: `deep-dot ${buy ? "buy" : "sell"}` }));
      read.replaceChildren(fact("", "Price", `${u.price(p)} (${off < 0 ? "−" : "+"}${Math.abs(off).toFixed(2)}%)`),
        fact(buy ? "buy" : "sell", buy ? "Buyers down to this price" : "Sellers up to this price", amount(sum.qty)), fact("", "Worth", `${tusd(BigInt(Math.round(sum.worth / 10000)) * 10000n)} tUSD`));
    }
    svg.replaceChildren(...g);
    svg.setAttribute("aria-label", `Depth chart of ${u.sym}, up to ${RANGES[range()]}% from the middle price of ${u.price(Math.round(mid))} tUSD: buy orders for ${amount(buys.qty)}, sell orders for ${amount(sells.qty)}. The arrow keys read the prices.`);
  }

  // show takes a book. The range it chose itself only ever gets wider: a chart that jumps in and out cannot be read.
  function show(book) {
    if (book.market !== C.market) Object.assign(C, { market: book.market, at: null, auto: 0 });
    C.book = book;
    if (middle(book)) C.auto = Math.max(C.auto, rangeFor(book));
    if (svg.isConnected) draw();
  }

  return {
    whole: show, // a book that was read, with all its prices
    tell: (book) => show(joined(book.market === C.market ? C.book : null, book)), // one from the live feed
    view(market, u) {
      if (market !== C.market) Object.assign(C, { market, book: null, at: null, auto: 0 });
      C.u = u;
      draw();
      return card;
    },
  };
}

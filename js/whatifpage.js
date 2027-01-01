// The page "What if" lab: the trader moves prices and sees what would become of their money, their margin and their
// positions (specs/what-if.md). It only reckons, with the exchange's own rules (whatif.js): nothing is sent.
import { change, ticks } from "./chart.js";
import * as fmt from "./format.js";
import { contracts } from "./futures.js";
import { FAMILY } from "./isolated.js";
import { after, closingPrice, fits, level } from "./margin.js";
import { mostLots } from "./sizebar.js";
import { AMOUNT_STEP, stepper } from "./stepper.js";
import { LOSS, stopsOf } from "./stops.js";
import { left } from "./ticket.js";
import { curve, forced, joined, moved, reckon, rescue, riskOf } from "./whatif.js";

const RATE = 10000n, ALL = "", MOST = 80, ROOM = 8; // moves go to 80% either way; an account holds eight things at a time
const SHOWN = 6; // so many prices to move before "Show all markets"
const START = -20; // the scenario the page opens with
const PRESETS = [-50, -20, -10, 10, 20, 50];
const abs = (x) => (x < 0n ? -x : x);
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0n);
const percent = (n) => `${n < 0 ? "−" : n > 0 ? "+" : ""}${Math.abs(n)}%`;

const NS = "http://www.w3.org/2000/svg";
const node = (tag, attrs, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
};
const H = 300, TOP = 30, LOW = H - 26, RIGHT = 74;

// whatIfPage builds the page out of what app.js hands it. `spot` is how amounts and prices of ZCD read; `rows` are the
// wallet page's (holdings.js), `orders` the trader's own.
export function whatIfPage({ h, S, tusd, currency, modal, futures, orders, rows, spot, worthOf }) {
  const W = { moves: new Map(), last: ALL, sudden: false, stops: true, tries: [], every: false, sample: null, index: null, held: false, hover: null, wide: 0, curve: null, next: 0 };
  const cents = (v) => `${S.veil(tusd((v / 10000n) * 10000n))} tUSD`;
  const signed = (v) => S.veil(`${v > 0n ? "+" : v < 0n ? "−" : ""}${tusd((abs(v) / 10000n) * 10000n)}`) + " tUSD";
  const tone = (v) => (v / 10000n > 0n ? "gain" : v / 10000n < 0n ? "loss" : "");
  const about = (v, more) => { const t = currency.show(v, more); return t ? h("div", { class: "sub also", translate: "no" }, S.veil(t)) : null; };
  const fee = () => BigInt(S.cfg.fees.tiers[0].perpTaker), den = () => BigInt(S.cfg.fees.den);
  const byId = (id) => S.cfg.futures.find((m) => m.id === id) || { id, symbol: `market ${id}`, amountDecimals: 0, priceDecimals: 6 };
  const side = (pos) => (pos > 0n ? "long" : "short");

  // ------------------------------------------------------------ what there is

  // prices lists what can be moved, each symbol once: { sym, u, now, ids } with its futures market, and the coin of that name.
  function prices(quotes) {
    const out = S.cfg.futures.filter((m) => quotes.has(m.id)).map((m) => ({ sym: m.symbol, u: contracts(m), now: quotes.get(m.id).mark, id: m.id }));
    for (const [sym, u, now] of [["ZCD", spot, worthOf(0)], ...(S.cfg.coins || []).map((m) => [m.symbol, contracts(m), worthOf(m.id)])]) {
      if (now && !out.some((p) => p.sym === sym)) out.push({ sym, u, now: BigInt(now), id: null });
    }
    return out;
  }

  // example is what the page shows to somebody without an account, or without anything in it: made-up money.
  function example(quotes) {
    if (W.sample) return W.sample;
    const [one, two] = S.cfg.futures.filter((m) => quotes.has(m.id)), usd = (n) => BigInt(n) * 1000000n;
    const open = (m, put) => ({ market: m.id, pos: (usd(put) * 5n) / quotes.get(m.id).mark });
    const accts = [{ pocket: 0, equity: usd(10000), positions: [open(one, 5000)] }], zcd = worthOf(0), lots = zcd && usd(2000) / BigInt(zcd) + 1n;
    if (two) accts.push({ pocket: 1, equity: usd(1000), positions: [open(two, 1000)] });
    return (W.sample = { accts, at: new Map([...quotes].map(([id, q]) => [id, q.mark])), coins: zcd ? [{ sym: "ZCD", asset: 0, total: lots * BigInt(S.cfg.assets.spotLot || 1), lots }] : [] });
  }

  // world gathers what is reckoned with: the accounts (the shared margin first, then the isolated positions), the coins,
  // what all of it is worth now, and the positions to try, already in it. null: there are no prices yet.
  function world() {
    const d = futures.standing(), priced = (d.markets || []).filter((m) => Number(m.mark) > 0); // a new market has none yet
    if (!S.cfg.futures.some((m) => priced.some((x) => x.id === m.id))) return null;
    const quotes = riskOf(priced), list = d.account && S.account?.found ? rows() : null;
    const own = !!list?.some((r) => r.total > 0n);
    let accts, coins, before, blind = [];
    if (own) {
      accts = [{ pocket: 0, ...d.shared }, ...d.pockets.filter((k) => k.positions.length || k.orders.length).map(({ pocket, equity, positions }) => ({ pocket, equity, positions }))];
      coins = list.filter((r) => r.asset !== 1 && r.total > 0n);
      blind = coins.filter((r) => r.worth === null);
      coins = coins.filter((r) => r.worth !== null);
      before = sum(list, (r) => r.worth ?? 0n);
    } else {
      const x = example(quotes), zcd = worthOf(0);
      accts = x.accts.map((a) => ({ ...a, equity: a.equity + sum(a.positions, (p) => p.pos * (quotes.get(p.market).mark - x.at.get(p.market))) }));
      coins = x.coins.map((c) => ({ ...c, worth: zcd ? c.lots * BigInt(zcd) : 0n }));
      before = sum(accts, (a) => a.equity) + sum(coins, (c) => c.worth);
    }
    const syms = new Map((S.cfg.coins || []).map((m) => [1 + m.id, m]));
    coins = coins.map((c) => { const m = syms.get(c.asset); return { sym: m?.symbol ?? "ZCD", asset: c.asset, total: c.total, worth: c.worth }; });
    blind = blind.map((c) => syms.get(c.asset)?.symbol ?? "ZCD");
    const w = { own, quotes, accts, coins, before, blind, prices: prices(quotes), fees: 0n };
    for (const t of W.tries) add(w, t);
    return w;
  }

  // add puts a position to try into w, opened at the price now.
  function add(w, { market, side, qty, isolated, put }) {
    const order = { market, side, qty, price: w.quotes.get(market).mark, fee: fee(), den: den() }, [shared] = w.accts;
    let acct = shared;
    if (isolated) {
      acct = w.accts.find((a) => a.pocket && a.positions.some((p) => p.market === market));
      if (!acct) w.accts.push(acct = { pocket: Math.max(...w.accts.map((a) => a.pocket)) + 1, equity: 0n, positions: [] });
      shared.equity -= put;
      acct.equity += put;
    }
    const was = acct.equity, place = acct.positions.map((p) => p.market), at = (p) => (place.indexOf(p.market) + 1 || ROOM + 1);
    Object.assign(acct, after(acct, w.quotes, order));
    acct.positions.sort((a, b) => at(a) - at(b)); // a position that was there keeps its place: the exchange closes in that order
    w.fees += was - acct.equity;
  }

  // stopsIn are the waiting stop-loss and take-profit orders of an account's positions. One whose price was reached
  // already is in the book, and trades whenever somebody takes it.
  const stopsIn = (a) => a.positions.flatMap((p) => stopsOf(orders(), p.market, p.pos, a.pocket).filter(({ o }) => o.book?.state !== "resting")
    .map(({ o, kind }) => ({ market: p.market, kind, trig: BigInt(o.trig), below: !!o.below, limit: BigInt(o.price), qty: BigInt(left(o)) })));

  const moveOf = (sym) => W.moves.get(sym) ?? 0;
  // plan is the whole question: what there is, and where each price goes.
  function plan(w, moves = moveOf) {
    const to = new Map(w.prices.filter((p) => p.id !== null).map((p) => [p.id, moved(p.now, moves(p.sym) * 100)]));
    const accts = w.accts.map((a) => ({ ...a, stops: w.own && W.stops ? stopsIn(a) : [] }));
    return { accts, quotes: w.quotes, to, options: { sudden: W.sudden, fee: fee(), den: den() }, coins: w.coins.map((c) => ({ worth: c.worth, bps: moves(c.sym) * 100 })) };
  }

  // ------------------------------------------------------------ the prices to move

  const sliders = new Map(); // by symbol, ALL for the one that moves all
  function slider(sym, name) {
    const s = { price: h("span", { class: "muted small slide-price", translate: "no" }), out: h("output", {}) };
    s.range = h("input", { type: "range", min: -MOST, max: MOST, step: 1, "aria-label": name, "data-move": sym || "all",
      oninput: () => set(sym, Number(s.range.value)),
      onpointerdown: () => { W.held = true; }, onpointerup: () => { W.held = false; s.range.blur(); }, onpointercancel: () => { W.held = false; } });
    s.el = h("div", { class: "slide" }, h("div", { class: "slide-line" }, h("b", { translate: sym ? "no" : null }, name), s.price, s.out), s.range);
    sliders.set(sym, s);
    return s;
  }
  function show(s, at, mixed) {
    const v = `${at}`, a = `${50 + (Math.min(at, 0) / MOST) * 50}%`, b = `${50 + (Math.max(at, 0) / MOST) * 50}%`;
    if (s.range.value !== v) s.range.value = v;
    s.range.style.setProperty("--from", a);
    s.range.style.setProperty("--to", b);
    s.range.setAttribute("aria-valuetext", percent(at));
    s.out.textContent = mixed ? "mixed" : percent(at);
    s.out.className = mixed ? "" : at < 0 ? "loss" : at > 0 ? "gain" : "";
  }
  // set moves one price, or all of them, and draws the rest of the page with the next frame.
  function set(sym, at) {
    W.last = sym;
    if (sym === ALL) for (const k of W.moves.keys()) W.moves.set(k, at);
    W.moves.set(sym, at);
    cancelAnimationFrame(W.next);
    W.next = requestAnimationFrame(update);
  }

  const bySym = h("div", {}), all = slider(ALL, "All prices together");
  W.moves.set(ALL, START);
  const more = h("button", { class: "btn-link small", type: "button", onclick: () => { W.every = !W.every; update(); } });
  const pick = (label, on, go) => { const b = h("button", { type: "button", onclick: () => { go(); update(); } }, label); b.look = () => { b.className = on() ? "on" : ""; b.setAttribute("aria-pressed", String(on())); }; return b; };
  const ways = [pick("Step by step", () => !W.sudden, () => { W.sudden = false; }), pick("In one jump", () => W.sudden, () => { W.sudden = true; })];
  const wayHint = h("p", { class: "hint" }), tried = h("ul", { class: "tries", id: "tries" });
  const useStops = h("label", { class: "check" }, h("input", { type: "checkbox", id: "countStops", checked: true, onchange: (e) => { W.stops = e.target.checked; update(); } }),
    h("span", {}, "Count my waiting stop-loss and take-profit orders"));
  const tryIt = h("button", { class: "btn btn-ghost", type: "button", id: "tryPosition", onclick: () => tryOne() }, "Add a position to try");
  const controls = h("div", { class: "card", id: "moves-card" }, h("div", { class: "card-head" }, h("h2", {}, "Move the prices"),
    h("button", { class: "btn-link small", type: "button", id: "backToNow", onclick: () => set(ALL, 0) }, "Back to now")),
    all.el, h("div", { class: "presets" }, PRESETS.map((n) => h("button", { type: "button", "data-preset": n, onclick: () => set(ALL, n) }, percent(n)))),
    bySym, more,
    h("div", { class: "field mt" }, h("span", { class: "label" }, "How the prices get there"), h("div", { class: "seg", role: "group", "aria-label": "How the prices get there" }, ways)), wayHint,
    useStops, tried, tryIt);

  // ------------------------------------------------------------ the page

  const note = h("div", {}), says = h("p", { class: "whatif-says", id: "scenario" }), tiles = h("div", { class: "grid tiles", id: "whatifTiles" });
  const svg = node("svg", { class: "chart", role: "img", height: H, tabindex: "0", id: "whatifGraph" });
  const graphHead = h("div", { class: "chart-day" }), graphTitle = h("h2", {}), graphNote = h("p", { class: "hint" });
  const graph = h("div", { class: "card" }, graphTitle, graphHead, svg, graphNote);
  const list = h("div", { class: "card mt", id: "whatifPositions" }), order = h("div", { class: "card mt", id: "whatifOrder" });
  const rules = h("ul", { class: "small muted" });
  const root = h("div", { id: "whatif" }, h("h1", {}, "“What if” lab"),
    h("p", { class: "lead" }, "Move the prices and see what would become of your money, your margin and your positions. Nothing is sent and nothing is traded."),
    note, says, tiles, h("div", { class: "whatif-grid mt" }, controls, graph), list, order,
    h("details", { class: "card mt" }, h("summary", {}, "How this is counted"), rules));

  // drawRules says how it is counted. The penalty and the room for a worse price are the council's to set.
  function drawRules(pen, band) {
    const said = [
      "The page uses the exchange's own rules. When the money behind your positions falls below the minimum margin, the exchange closes a quarter of a large position at a time, and all of one worth up to 10,000 tUSD.",
      `Each closing by the exchange costs a penalty of ${pen} of what is closed. If the money is gone, the exchange closes everything and its insurance fund pays what is missing: you never owe anything.`,
      "All the tUSD in your account stand behind all positions on shared margin. An isolated position can lose only the money behind it.",
      "Step by step means that all prices move to their new place together, in a straight line, and each closing trades at the price of that moment.",
      `In one jump means that nobody can trade on the way, and that a closing gets a price up to ${band} worse than the new one.`,
      "ZCD and other coins change what you are worth, but they do not count as margin.",
      "Not counted: funding, orders that would open a position, and advanced orders that this page carries out.",
      "In a very fast market the exchange can also reduce a winning position, if the other side has run out of money and the insurance fund is empty.",
      "This is a calculation, not a promise. Real prices do not move in a straight line.",
    ];
    if (rules.children.length !== said.length || said.some((t, i) => rules.children[i].said !== t)) rules.replaceChildren(...said.map((t) => Object.assign(h("li", {}, t), { said: t })));
  }

  // nameOf says which position it is.
  const nameOf = (a, p) => { const u = contracts(byId(p.market)); return [h("span", { class: `tag ${p.pos > 0n ? "buy" : "sell"}` }, p.pos > 0n ? "Long" : "Short"), ` ${u.sym}`, a.pocket ? h("div", { class: "muted small" }, "Isolated") : null]; };

  function drawTiles(w, r) {
    const diff = r.after - w.before, positions = sum(w.accts, (a) => BigInt(a.positions.length)), hit = new Set(r.closings.filter(forced).map((c) => `${c.acct}/${c.market}`)).size;
    const tile = (label, value, cls, ...subs) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: `value ${cls || ""}` }, value), subs.map((s) => (s && !(s instanceof Node) ? h("div", { class: "sub" }, s) : s)));
    const rate = (a, quotes) => { const l = a.positions.length ? level(a, quotes) : null; return l === null ? null : `${(Number(l) / 100).toFixed(1)}%`; };
    const [shared] = w.accts, then = r.accts[0], was = rate(shared, w.quotes), is = rate(then, r.quotes);
    const worth = sum(shared.positions, (p) => abs(p.pos) * w.quotes.get(p.market).mark), least = worth && fmt.pct(sum(shared.positions, (p) => abs(p.pos) * w.quotes.get(p.market).mark * w.quotes.get(p.market).mm) / worth, RATE);
    tiles.replaceChildren(
      tile("Your money then", cents(r.after), "", `Now: ${cents(w.before)}`, about(r.after)),
      tile("Gain or loss", signed(diff), tone(diff), w.before && diff ? change(Number(w.before), Number(r.after)) : null, about(diff, { sign: true })),
      tile("Your margin then", is ?? "–", "", was === null ? "No position uses your shared margin." : is === null ? `Now: ${was}. Nothing is open on it any more.` : `Now: ${was}. Below ${least} the exchange starts closing.`),
      tile("Closed by the exchange", hit ? `${hit} of ${positions}` : "None", hit ? "loss" : "", !positions ? "You have no open positions." : hit ? "positions, whole or in part" : "All your positions stay out of its reach."));
    tiles.dataset.after = String(r.after); // for the browser test, which compares it with what then happens
  }

  function drawPositions(w, r) {
    const price = (sym) => w.prices.find((p) => p.sym === sym), then = (p) => moved(p.now, moveOf(p.sym) * 100);
    const num = (...x) => h("td", { class: "num" }, x), gain = (v) => h("td", { class: `num ${tone(v)}` }, signed(v));
    const lines = [];
    let paid = 0n;
    w.accts.forEach((a, i) => {
      const end = r.accts[i], mine = r.closings.filter((c) => c.acct === a.pocket);
      let moves = 0n;
      for (const p of a.positions) {
        const m = byId(p.market), u = contracts(m), now = w.quotes.get(p.market).mark, to = r.quotes.get(p.market).mark;
        const closed = mine.filter((c) => c.market === p.market), still = end.positions.find((x) => x.market === p.market), way = p.pos > 0n ? 1n : -1n;
        const v = sum(closed, (c) => way * c.qty * (c.price - now) - c.cost) + (still ? still.pos * (to - now) : 0n), by = closed.filter(forced), missed = end.missed.find((s) => s.market === p.market);
        moves += v;
        const said = by.length ? [still ? "warn" : "bad", still ? "Closed in part by the exchange" : closed.length > by.length ? "Your order closes a part, the exchange the rest" : "Closed by the exchange"] :
          closed.length ? ["blue", closed.at(-1).kind === LOSS ? (still ? "Closed in part by your stop-loss" : "Closed by your stop-loss") : still ? "Closed in part by your take-profit" : "Closed by your take-profit"] : ["ok", "Stays open"];
        const near = still && closingPrice(end, r.quotes, p.market);
        lines.push(h("tr", { "data-result": by.length ? (still ? "part" : "closed") : closed.length ? "stop" : "open", "data-position": `${a.pocket}/${p.market}` }, h("td", {}, nameOf(a, p)), num(`${S.veil(u.amt(abs(p.pos)))} ${u.sym}`), num(u.price(now)), num(u.price(to)), gain(v),
          h("td", {}, h("span", { class: `pill ${said[0]}` }, said[1]), closed.length && still ? h("div", { class: "muted small" }, `${S.veil(u.amt(abs(still.pos)))} ${u.sym} stay open`) : null,
            missed ? h("div", { class: "muted small" }, `The price jumps past your ${missed.kind === LOSS ? "stop-loss" : "take-profit"} at ${u.price(missed.trig)}: it waits in the book.`) : null),
          num(near ? u.price(near) : "–")));
      }
      paid += end.equity - a.equity - moves;
    });
    for (const c of w.coins) {
      const p = price(c.sym), to = then(p), v = (c.worth * to) / p.now - c.worth, unit = c.asset ? contracts(S.cfg.coins.find((m) => 1 + m.id === c.asset)) : null;
      const total = unit ? unit.amt(c.total) : fmt.fromUnits(c.total, S.cfg.assets.base.decimals);
      lines.push(h("tr", {}, h("td", {}, c.sym, h("div", { class: "muted small" }, "Coins")), num(`${S.veil(total)} ${c.sym}`), num(p.u.price(p.now)), num(p.u.price(to)), gain(v), h("td", {}, h("span", { class: "pill grey" }, "Stay yours")), num("–")));
    }
    const extra = (text, v) => (v / 10000n ? h("tr", {}, h("td", { colspan: 4, class: "muted" }, text), gain(v), h("td", { colspan: 2 })) : null);
    list.replaceChildren(h("h2", {}, "What happens to each position"),
      lines.length ? h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Position"), h("th", { class: "num" }, "Size"), h("th", { class: "num" }, "Price now"), h("th", { class: "num" }, "Price then"), h("th", { class: "num" }, "Gain or loss"), h("th", {}, "What happens"), h("th", { class: "num" }, "Exchange closes near")),
        lines, extra("Paid by the exchange's insurance fund, because an account cannot fall below zero", paid), extra("Fees for opening what you try", -w.fees),
        h("tr", { class: "sum" }, h("td", { colspan: 4 }, "Together"), gain(r.after - w.before), h("td", { colspan: 2 })))) : h("div", { class: "empty" }, "You have no open positions and no coins that a price could change."),
      ...(w.blind.length ? [h("p", { class: "hint" }, `Nobody quotes a price for ${w.blind.join(", ")} right now, so it is left out here.`)] : []));
  }

  function drawOrder(w, q, r) {
    const why = (c) => (c.kind === "broke" ? "The money behind it is gone. The insurance fund pays what is missing, and you owe nothing." :
      c.acct ? "The money behind this isolated position falls below the minimum margin." : "Your account falls below its minimum margin.");
    const steps = joined(r.closings.toSorted((a, b) => a.at - b.at)).map((c) => {
      const u = contracts(byId(c.market)), now = w.quotes.get(c.market).mark, move = (p) => change(Number(now), Number(p)), one = c.from === c.to || W.sudden;
      const what = `${S.veil(u.amt(c.qty))} ${u.sym}`, kind = `${c.acct ? "isolated " : ""}${c.long ? "long" : "short"}`;
      return h("li", { "data-step": c.kind }, h("div", {}, h("b", {}, forced(c) ? `The exchange closes ${what} of your ${kind}` : `Your ${c.kind === LOSS ? "stop-loss" : "take-profit"} closes ${what} of your ${kind}`),
        h("div", { class: "small" }, one ? `At ${u.price(c.from)} tUSD (${move(c.from)}).` : `From ${u.price(c.from)} to ${u.price(c.to)} tUSD (${move(c.from)} to ${move(c.to)}), a part at a time.`, " ", forced(c) ? why(c) : null)),
      h("div", { class: "step-side small" }, c.cost / 10000n ? h("div", {}, forced(c) ? `Penalty ${cents(c.cost)}` : `Fee ${cents(c.cost)}`) : null, h("div", {}, c.acct ? `${cents(c.equity)} left behind it` : `${cents(c.equity)} left in the account`)));
    });
    const help = w.accts.map((a, i) => {
      if (!r.accts[i].closings.some(forced)) return null;
      const need = rescue(a, w.quotes, q.to, { ...q.options, stops: q.accts[i].stops }), [p] = a.positions;
      return need && h("p", { class: "note info", "data-rescue": String(need) }, a.pocket ? `With ${cents(need)} more behind your isolated ${side(p.pos)} in ${byId(p.market).symbol}, the exchange would not close it here.` : `With ${cents(need)} more in your account, the exchange would close none of your positions on shared margin here.`);
    });
    order.hidden = w.accts.every((a) => !a.positions.length);
    order.replaceChildren(h("h2", {}, "What is closed, in order"), steps.length ? h("ol", { class: "whatif-steps" }, steps) : h("div", { class: "empty" }, "Nothing is closed. Every position stays open."), ...help.filter(Boolean));
  }

  // ------------------------------------------------------------ the graph

  // points is the money at every move of the price last touched, the others staying where they are. It is only reckoned
  // again if something else than that price has changed.
  const question = (at) => (sym) => (W.last === ALL || sym === W.last ? at : moveOf(sym));
  function points(w) {
    const key = JSON.stringify([W.last, W.sudden, W.last === ALL ? 0 : [...W.moves].filter(([k]) => k !== W.last && k !== ALL), [...w.quotes].map(([, q]) => q.mark), plan(w).accts, w.coins], (_, v) => (typeof v === "bigint" ? String(v) : v));
    if (W.curve?.key !== key) W.curve = { key, ...curve((at) => plan(w, question(at)), MOST) };
    const start = Number(w.before - w.fees);
    return { marks: W.curve.marks, list: W.curve.list.map((p) => ({ at: p.at, after: start + p.change })), exactly: (at) => start + Number(reckon(plan(w, question(at))).change) };
  }

  function drawGraph(w) {
    const wide = W.wide, right = wide - RIGHT, g = [], one = W.last === ALL ? null : W.last;
    graphTitle.textContent = one ? `Your money if ${one} moves` : "Your money if all prices move";
    if (!wide) return;
    const { list: line, marks, exactly } = points(w), hi = Math.max(...line.map((p) => p.after), 1e6) * 1.06;
    const x = (at) => ((at + MOST) / (2 * MOST)) * right, y = (v) => LOW - (v / hi) * (LOW - TOP), here = W.hover ?? moveOf(W.last);
    for (const n of ticks(0, hi / 1e6, 5)) g.push(node("line", { x1: 0, x2: right, y1: y(n * 1e6), y2: y(n * 1e6), class: "g" }), node("text", { x: right + 8, y: y(n * 1e6) + 4, class: "t" }, S.hides() ? "•••" : n.toLocaleString("en-US")));
    const d = line.map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)} ${y(p.after).toFixed(1)}`).join("");
    g.push(node("path", { d: `${d}L${right} ${LOW}L0 ${LOW}Z`, class: "worth-fill" }), node("path", { d, class: "worth-line" }));
    for (const at of wide < 420 ? [-60, -30, 0, 30, 60] : [-60, -40, -20, 0, 20, 40, 60]) g.push(node("text", { x: x(at), y: H - 6, "text-anchor": "middle", class: "t" }, at ? percent(at) : "now"));
    g.push(node("line", { x1: x(0), x2: x(0), y1: TOP, y2: LOW, class: "last" }));
    // A dashed line where the exchange starts to close a position, its name above; names that would touch are left out.
    const taken = [];
    for (const { at, acct, market } of marks) {
      const p = w.accts.find((a) => a.pocket === acct).positions.find((z) => z.market === market), left = at > 0, tx = x(at) + (left ? -5 : 5);
      g.push(node("line", { x1: x(at), x2: x(at), y1: TOP, y2: LOW, class: "mine warn" }));
      const row = [0, 1].find((n) => !taken.some((t) => t.row === n && Math.abs(t.x - tx) < 78 + (t.left !== left ? 78 : 0)));
      if (row === undefined || taken.some((t) => Math.abs(t.x - tx) < 2 && t.sym === market)) continue;
      taken.push({ x: tx, row, left, sym: market });
      g.push(node("text", { x: tx, y: 12 + row * 14, "text-anchor": left ? "end" : "start", class: "mine warn" }, `${byId(market).symbol} ${side(p.pos)}`));
    }
    const then = exactly(here), diff = BigInt(then) - w.before;
    g.push(node("line", { x1: x(here), x2: x(here), y1: TOP, y2: LOW, class: "cross" }), node("circle", { cx: x(here), cy: y(then), r: 5, class: "worth-dot" }));
    graphHead.replaceChildren(h("b", {}, cents(BigInt(then))), h("span", { class: `small ${tone(diff)}` }, signed(diff)), h("span", { class: "muted small" }, here ? `at ${percent(here)}` : "at the prices now"));
    svg.replaceChildren(...g);
    const lowest = Math.min(...line.map((p) => p.after)), highest = Math.max(...line.map((p) => p.after));
    svg.setAttribute("aria-label", `Your money for moves from −80% to +80%: lowest ${cents(BigInt(lowest))}, highest ${cents(BigInt(highest))}. The arrow keys move the price.`);
    graphNote.textContent = `${one ? "The other prices stay where you put them. " : ""}${marks.length ? "Beyond a dashed line the exchange closes that position. " : ""}Press anywhere in the graph to go there.`;
  }

  const moveAt = (e) => Math.max(-MOST, Math.min(MOST, Math.round(((e.clientX - svg.getBoundingClientRect().left) / (W.wide - RIGHT)) * 2 * MOST - MOST)));
  const look = (at) => { if (at !== W.hover) { W.hover = at; const w = world(); if (w) drawGraph(w); } };
  svg.addEventListener("pointermove", (e) => { if (e.buttons && W.drag) { W.hover = null; set(W.last, moveAt(e)); } else if (e.pointerType !== "touch") look(moveAt(e)); });
  svg.addEventListener("pointerdown", (e) => { W.drag = W.held = true; svg.setPointerCapture(e.pointerId); W.hover = null; set(W.last, moveAt(e)); });
  for (const end of ["pointerup", "pointercancel"]) svg.addEventListener(end, () => { W.drag = W.held = false; });
  svg.addEventListener("pointerleave", () => look(null));
  svg.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -10, PageUp: 10 }[e.key];
    if (!by) return;
    e.preventDefault();
    set(W.last, Math.max(-MOST, Math.min(MOST, moveOf(W.last) + by)));
  });
  new ResizeObserver(() => { const n = svg.clientWidth; if (n && n !== W.wide) { W.wide = n; const w = world(); if (w) drawGraph(w); } }).observe(svg);

  // ------------------------------------------------------------ a position to try

  function tryOne() {
    const w = world();
    if (!w) return;
    const markets = S.cfg.futures.filter((m) => w.quotes.has(m.id) && futures.standing().markets.find((x) => x.id === m.id)?.open !== false);
    if (!markets.length) return;
    const T = { m: markets.find((m) => m.symbol === W.last) || markets[0], side: 1, lev: 5n, isolated: false };
    let money, err, found = null;
    const kv = h("dl", { class: "kv sum" }), go = h("button", { class: "btn", type: "button", id: "tryGo", onclick: () => { if (!found) return; W.tries.push(found); box.close(); update(); } }, "Add it");
    const levels = h("div", { class: "seg many", role: "group", "aria-label": "Leverage" }), looks = [];
    const read = () => {
      err.textContent = "";
      kv.replaceChildren();
      found = null;
      go.disabled = true;
      const u = contracts(T.m), q = w.quotes.get(T.m.id), top = RATE / q.im;
      if (T.lev > top) T.lev = top;
      for (const b of looks) b.look();
      levels.replaceChildren(...[1n, 2n, 3n, 5n, 10n, 20n, 50n].filter((l) => l <= top).map((l) => h("button", { type: "button", class: T.lev === l ? "on" : "", "aria-pressed": String(T.lev === l), onclick: () => { T.lev = l; read(); } }, `${l}x`)));
      const put = money.value ? fmt.toUnits(money.value, 6) : 0n, [shared] = w.accts;
      if (put === null) { err.textContent = "Enter an amount in tUSD."; return; }
      if (!put) return;
      const base = { market: T.m.id, side: T.side, price: q.mark, fee: fee(), den: den() };
      const pocket = T.isolated ? w.accts.find((a) => a.pocket && a.positions.some((p) => p.market === T.m.id)) : null, acct = T.isolated ? { equity: (pocket?.equity ?? 0n) + put, positions: pocket?.positions ?? [] } : shared;
      const qty = mostLots((put * T.lev) / q.mark, (n) => !n || !T.isolated || fits(acct, w.quotes, { ...base, qty: n }));
      if (!qty) { err.textContent = `That is less than the smallest position, ${u.amt(1)} ${u.sym}.`; return; }
      const held = sum(shared.positions, (p) => abs(p.pos) * w.quotes.get(p.market).mark * w.quotes.get(p.market).im);
      if (T.isolated ? put > shared.equity || (shared.equity - put) * RATE < held : !fits(shared, w.quotes, { ...base, qty })) { err.textContent = "You do not have enough free tUSD for that."; return; }
      if (T.isolated && !pocket && w.accts.length >= FAMILY) { err.textContent = "You have seven isolated positions and orders, which is the most. Close one first, or use shared margin."; return; }
      if (!T.isolated && !shared.positions.some((p) => p.market === T.m.id) && shared.positions.length + w.coins.filter((c) => c.asset > 1).length >= ROOM) { err.textContent = "Your account has room for eight things at a time, coins and futures positions on shared margin counted together."; return; }
      const then = after(acct, w.quotes, { ...base, qty }), near = closingPrice(then, w.quotes, T.m.id), line = (k, v) => kv.append(h("dt", {}, k), h("dd", {}, v));
      line("Position", `${u.amt(qty)} ${u.sym}`);
      line("Worth", `${tusd(((qty * q.mark) / 10000n) * 10000n)} tUSD`);
      line("The exchange closes it near", near ? `${u.price(near)} tUSD` : "no price: fully paid for");
      found = { market: T.m.id, side: T.side, qty, put, lev: T.lev, isolated: T.isolated };
      go.disabled = false;
    };
    const choice = (label, cls, on, set) => { const b = h("button", { type: "button", onclick: () => { set(); read(); } }, label); b.look = () => { b.className = on() ? `on ${cls}` : ""; b.setAttribute("aria-pressed", String(on())); }; looks.push(b); return b; };
    const box = modal(h("h2", {}, "Add a position to try"), h("p", { class: "muted small" }, "It exists only on this page. Nothing is ordered."),
      h("label", { class: "field" }, h("span", {}, "Market"), h("select", { class: "coin", id: "tryMarket", onchange: (e) => { T.m = markets.find((m) => m.id === Number(e.target.value)); read(); } }, markets.map((m) => h("option", { value: m.id, selected: m === T.m, translate: "no" }, m.symbol)))),
      h("div", { class: "seg", role: "group", "aria-label": "Long or short" }, choice("Long (price up)", "buy", () => T.side === 1, () => { T.side = 1; }), choice("Short (price down)", "sell", () => T.side === 0, () => { T.side = 0; })),
      h("label", { class: "field" }, h("span", {}, "Your money in this trade"), h("div", { class: "input" }, money = h("input", { inputmode: "decimal", placeholder: "0.00", value: "1000", id: "tryMoney", oninput: read }), h("span", { class: "unit" }, "tUSD"),
        stepper(h, money, "Your money", "tUSD", () => ({ by: AMOUNT_STEP, dec: 6 })))),
      h("div", { class: "field" }, h("span", { class: "label" }, "Leverage"), levels),
      h("div", { class: "field" }, h("span", { class: "label" }, "Margin"), h("div", { class: "seg", role: "group", "aria-label": "Margin" }, choice("Shared", "", () => !T.isolated, () => { T.isolated = false; }), choice("Isolated", "", () => T.isolated, () => { T.isolated = true; }))),
      err = h("div", { class: "err" }), kv,
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel"), go));
    read();
  }

  // ------------------------------------------------------------ drawing

  // update writes everything anew but the controls, which stay in the trader's hand.
  function update() {
    const index = S.account?.found ? S.account.index : null;
    if (index !== W.index) Object.assign(W, { index, tries: [] });
    const w = world();
    for (const el of [says, tiles, graph, controls, list, order]) el.hidden = !w;
    if (!w) { note.replaceChildren(h("div", { class: "note info" }, "Waiting for the prices.")); return; }
    // The prices that matter to the trader come first.
    const used = new Set([...w.accts.flatMap((a) => a.positions.map((p) => byId(p.market).symbol)), ...w.coins.map((c) => c.sym)]);
    const sorted = [...w.prices.filter((p) => used.has(p.sym)), ...w.prices.filter((p) => !used.has(p.sym))], few = Math.max(used.size, Math.min(SHOWN, used.size ? 0 : SHOWN));
    for (const p of sorted) if (!W.moves.has(p.sym)) W.moves.set(p.sym, W.moves.get(ALL));
    const shown = W.every ? sorted : sorted.slice(0, few);
    const els = shown.map((p) => (sliders.get(p.sym) || slider(p.sym, p.sym)).el);
    if (els.length !== bySym.children.length || els.some((e, i) => bySym.children[i] !== e)) bySym.replaceChildren(...els);
    more.hidden = sorted.length <= few;
    more.textContent = W.every ? "Show fewer markets" : "Show all markets";
    const moves = sorted.map((p) => moveOf(p.sym)), same = moves.every((m) => m === moves[0]);
    if (same && moves.length) W.moves.set(ALL, moves[0]);
    show(all, moveOf(ALL), !same);
    for (const p of shown) { const s = sliders.get(p.sym), at = moveOf(p.sym); show(s, at); s.price.textContent = at ? `${p.u.price(p.now)} → ${p.u.price(moved(p.now, at * 100))} tUSD` : `${p.u.price(p.now)} tUSD`; }
    for (const b of ways) b.look();
    const most = (k) => fmt.pct([...w.quotes.values()].reduce((t, q) => (q[k] > t ? q[k] : t), 0n), RATE);
    drawRules(most("pen"), most("band"));
    wayHint.textContent = W.sudden ? `The prices are there at once, as in a crash: nobody can trade on the way, and what is closed gets a price up to ${most("band")} worse.` : "The prices move there one step after the other, and what is closed trades on the way.";
    useStops.hidden = !w.own || !w.accts.some((a) => stopsIn(a).length);
    tried.replaceChildren(...W.tries.map((t) => { const u = contracts(byId(t.market)), rest = `${t.side === 1 ? "long" : "short"} of ${u.amt(t.qty)} ${u.sym}, ${t.lev}x`; return h("li", {}, h("span", {}, t.isolated ? `You try: isolated ${rest}` : `You try: ${rest}`), h("button", { class: "btn-link small", type: "button", onclick: () => { W.tries = W.tries.filter((x) => x !== t); update(); } }, "Remove")); }));
    note.replaceChildren(...(!w.own ? [h("div", { class: "note info", id: "whatifExample" }, h("div", {}, h("b", {}, "This is an example with made-up money. "), S.account?.found ? "Your account is empty: once you hold something, you see your own money here." : "Once you have an account here, you see your own money and positions.", " ", S.account?.found ? h("a", { href: "#/funds" }, "Deposit") : h("a", { href: "#/start" }, "Get started")))] :
      w.accts.every((a) => !a.positions.length) ? [h("div", { class: "note info" }, "You have no open positions, so only your coins gain or lose. Add a position to try below.")] : []));
    says.textContent = !same ? "If the prices move as you set them below:" : !moves[0] ? "At the prices now:" : moves[0] < 0 ? `If all prices fall by ${-moves[0]}%:` : `If all prices rise by ${moves[0]}%:`;
    const q = plan(w), r = reckon(q);
    r.after = w.before - w.fees + r.change;
    drawTiles(w, r);
    drawPositions(w, r);
    drawOrder(w, q, r);
    drawGraph(w);
  }

  const view = () => { update(); return root; };
  // again brings the page up to date where it stands (app.js draw), unless a slider is in the trader's hand.
  view.again = () => { if (!root.isConnected) return false; if (!W.held) update(); return true; };
  return { view };
}

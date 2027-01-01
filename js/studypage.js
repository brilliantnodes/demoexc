// The page "Study" (specs/study.md). Above, the reader joins technical indicators with And and Or and sees when they say buy or
// sell. Below, "Back Testing" has the same menus and indicators and tests a rule for buying and one for selling on past prices: it buys,
// sells, buys again, and so on.
// study.js counts, studies.js has the indicators, studychart.js draws, pastprices.js brings the prices. Nothing is signed, sent or
// traded here.
import * as fmt from "./format.js";
import { BadFile, EXAMPLES, LEAST, MOST, coarser, example, readFile, traded, whole } from "./pastprices.js";
import { fresh, known, numbers, ruleCard, says } from "./studies.js";
import { ABOVE, AVERAGE, BELOW, EXPONENTIAL, HIGH, LOSS, RSI, TRAIL, TWO, UP, WEIGHTED, lines, panels, run, signals, warmth } from "./study.js";
import { studyChart } from "./studychart.js";

const STORE = "zycord.study", FILE = "file", OWN = "own:", BUY = "buy", SELL = "sell";
const FEW = 10, SHOWN = 20;  // trades: fewer say little; so many are listed at first
const SEEN = 250;            // candles on the chart of a study
const BIGGEST = 60 * 1024 * 1024; // bytes of a file
// The time frames: how many seconds a candle has.
const FRAMES = [
  ["Minutes", [[60, "1 minute"], [300, "5 minutes"], [900, "15 minutes"], [1800, "30 minutes"]]],
  ["Hours", [[3600, "1 hour"], [14400, "4 hours"]]],
  ["Days", [[86400, "1 day"], [259200, "3 days"], [604800, "1 week"]]],
];
const LENGTHS = FRAMES.flatMap(([, l]) => l.map(([s]) => s));

// Rules to start from.
const READY = [
  ["trend", "Follow the trend", { buy: [[fresh(TWO)]], sell: [[fresh(TWO, { how: BELOW })]] }],
  ["dip", "Buy after a fall", { buy: [[fresh(RSI), fresh(AVERAGE)]], sell: [[fresh(RSI, { how: ABOVE, at: "70" })], [fresh(LOSS)]] }],
  ["new", "Buy a new high", { buy: [[fresh(HIGH)]], sell: [[fresh(TRAIL)]] }],
  ["empty", "Start empty", { buy: [], sell: [] }],
];

// ---------------------------------------------------------------- how things read

const dayOf = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const hourOf = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const when = (t, step) => { const d = new Date(t * 1000); return step % 86400 ? `${dayOf.format(d)}, ${hourOf.format(d)} UTC` : dayOf.format(d); };
const usd = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const priced = (v) => v.toLocaleString("en-US", v >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 });
const share = (x) => { const v = Math.abs(x * 100), t = v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }); return `${t === "0.0" ? "" : x < 0 ? "−" : "+"}${t}%`; };
const signed = (v) => `${Math.abs(v) < 0.005 ? "" : v < 0 ? "−" : "+"}${usd(Math.abs(v))}`;
const tone = (v) => (v > 0.00005 ? "gain" : v < -0.00005 ? "loss" : "");
const averageOf = (l) => (l.avg === WEIGHTED ? `Weighted average of ${l.n} candles` : l.avg === EXPONENTIAL ? `Exponential average of ${l.n} candles` : `Average of ${l.n} candles`);
const readRules = (boxes) => boxes.map((b) => b.map(numbers));
const wrong = (...rules) => rules.flat(2).some((c) => c.bad);

// studyPage builds the page. api reads the exchange, unitOf(market) says how its prices read, and markets() lists what trades
// here: [[id, symbol]].
export function studyPage({ h, S, api, modal, unitOf, markets, store = globalThis.localStorage }) {
  // A: the study. B: the back test. Each has its own prices, time frame and side; in B the side is the rule that is open for changes.
  const { A, B } = kept();
  let file = null; // what the reader opened, for both

  function kept() {
    const A = { source: EXAMPLES[0][0], step: 86400, side: BUY, rule: [[fresh(TWO, { how: UP, avg: WEIGHTED, n: "10", m: "30" }), fresh(RSI, { at: "70" })]] };
    const B = { source: EXAMPLES[0][0], step: 86400, side: BUY, ...structuredClone(READY[0][2]), money: "10000", fee: "", slip: "0.1", from: "", to: "" };
    try {
      const k = JSON.parse(store.getItem(STORE) || "null") ?? {}, old = k.buy ? k : k.back; // until January 2027 there was the back test only
      for (const [X, x] of [[A, k.study], [B, old]]) {
        if (!x) continue;
        if (typeof x.source === "string" && x.source !== FILE) X.source = x.source;
        if (LENGTHS.includes(x.step)) X.step = x.step;
        if (x.side === SELL) X.side = SELL;
      }
      A.rule = known(k.study?.rule, false) ?? A.rule;
      const buy = known(old?.buy, false), sell = known(old?.sell, true);
      if (buy && sell) Object.assign(B, { buy, sell }, typeof old.money === "string" ? { money: old.money } : {});
    } catch { /* nothing readable */ }
    return { A, B };
  }
  const keep = () => { try { store.setItem(STORE, JSON.stringify({ study: { source: A.source, step: A.step, side: A.side, rule: A.rule }, back: { source: B.source, step: B.step, side: B.side, buy: B.buy, sell: B.sell, money: B.money } })); } catch { /* a browser that keeps nothing */ } };

  // ------------------------------------------------------------ the menus, and the prices they choose

  const madeOf = (k) => EXAMPLES.some(([e]) => e === k);
  const sources = () => [...EXAMPLES.map(([k, name]) => [k, name, "Made-up prices"]), [FILE, "A price file that you open", "Your own prices"]];
  const grouped = (list) => [...new Set(list.map(([, , g]) => g))].map((g) => h("optgroup", { label: g }, list.filter((x) => x[2] === g).map(([k, name]) => h("option", { value: k, translate: String(k).startsWith(OWN) ? "no" : null }, madeOf(k) ? `${name} (made up)` : name))));

  // menus makes the three menus of a part, for X (A or B), and brings its prices. picked() hears of a choice, came() of prices that are
  // there, or are not: got is { made, base, step, name, candles } or null.
  const parts = [];
  function menus(id, X, { picked, came, side: hint }) {
    const M = { got: null, loading: false, trouble: "", read: 0 };
    let turn = 0;
    const source = h("select", { class: "coin", id: `${id}Source`, "aria-label": "Prices", onchange: () => { X.source = source.value; M.load(); picked("prices"); } });
    const frame = h("select", { class: "coin", id: `${id}Frame`, "aria-label": "Time frame", onchange: () => { X.step = Number(frame.value); M.load(); picked("frame"); } },
      FRAMES.map(([name, list]) => h("optgroup", { label: name }, list.map(([s, text]) => h("option", { value: s }, text)))));
    const side = h("select", { class: `coin study-side`, id: `${id}Side`, "aria-label": "Buy or Sell", onchange: () => { X.side = side.value; drawSide(); picked("side"); } }, h("option", { value: BUY }, "Buy"), h("option", { value: SELL }, "Sell"));
    const way = h("p", { class: "hint" }), about = h("p", { class: "hint", id: `${id}About` });
    const fileIn = h("input", { type: "file", id: `${id}File`, class: "study-file", accept: ".csv,.txt,.tsv,text/csv,text/plain", "aria-label": "Price file", onchange: () => open(fileIn.files[0]) });
    const fileRow = h("div", { class: "field" }, fileIn, h("p", { class: "hint" }, "A table (CSV) with a line for each minute, hour or day: its time and its price, or open, high, low and close. Many exchanges and price sites offer such files to download. Yours is read in this browser only: it is not sent and not kept."));
    const again = h("button", { class: "btn-link small", type: "button", id: `${id}Again`, onclick: () => M.load() }, "Read the newest prices");
    const field = (label, ...x) => h("div", {}, h("div", { class: "field" }, h("span", { class: "label" }, label), x[0]), x.slice(1));
    M.el = h("div", { class: "study-setup" }, field("Prices", source, fileRow, about, again), field("Time frame", frame, h("p", { class: "hint" }, "How much time one candle has. An average of 20 candles is one of 20 minutes, or of 20 days.")), field("Buy or Sell", side, way));

    const drawSide = () => { side.value = X.side; side.dataset.side = X.side; way.textContent = hint(X.side); };
    function draw() {
      const list = sources(), key = JSON.stringify(list), own = X.source.startsWith(OWN), base = M.got?.base;
      if (source.dataset.key !== key) { source.dataset.key = key; source.replaceChildren(...grouped(list)); }
      source.value = X.source;
      for (const o of frame.querySelectorAll("option")) o.disabled = !!base && !(o.value >= base && o.value % base === 0);
      frame.value = X.step;
      fileRow.hidden = X.source !== FILE;
      again.hidden = !own || M.loading;
      const c = M.got?.candles;
      about.textContent = M.loading ? "Reading the prices…" : M.trouble || (!c ? (X.source === FILE ? "Open a file to see what is in it." : "") :
        M.got.made ? "These prices are made up. They belong to no real coin." : X.step % 86400 ? `${c.length.toLocaleString("en-US")} candles, until ${when(c.at(-1).time + X.step, X.step)}.` : `${c.length.toLocaleString("en-US")} candles, from ${dayOf.format(c[0].time * 1000)} to ${dayOf.format(c.at(-1).time * 1000)}.`);
      about.classList.toggle("err", !!M.trouble && !M.loading);
    }

    // load brings the prices chosen, in candles of the length chosen.
    M.load = async () => {
      const mine = ++turn;
      Object.assign(M, { got: null, trouble: "", loading: false, read: Date.now() });
      if (!sources().some(([k]) => k === X.source)) X.source = EXAMPLES[0][0];
      const src = X.source;
      try {
        if (madeOf(src)) M.got = { made: true, base: 60, name: EXAMPLES.find(([k]) => k === src)[1], step: X.step, candles: example(src, X.step) };
        else if (src === FILE) { if (file) M.got = { base: file.step, name: file.name, ...fit(file.candles, file.step) }; }
        else {
          const market = Number(src.slice(OWN.length)), u = unitOf(market);
          M.loading = true;
          draw();
          came();
          const candles = await traded({ api, market, step: X.step, price: (raw) => Number(u.price(raw).replace(/,/g, "")) });
          if (mine !== turn) return;
          if (candles.length < LEAST) M.trouble = `There are only ${candles.length} candles of ${u.sym} on this exchange so far. A test needs at least ${LEAST}. Shorter candles may be enough, or choose other prices.`;
          else M.got = { made: S.cfg.mode === "sandbox", base: 60, name: u.sym, step: X.step, candles }; // a sandbox trades with itself
        }
      } catch (e) {
        if (mine !== turn) return;
        M.trouble = e instanceof BadFile ? e.message : "The prices could not be read. Try again in a moment.";
      }
      M.loading = false;
      draw();
      came();
    };

    // fit joins candles to the length chosen, or to the next longer one that the prices allow.
    function fit(candles, base) {
      const can = LENGTHS.filter((s) => s >= base && s % base === 0), step = can.includes(X.step) ? X.step : can.find((s) => s > X.step) ?? can.at(-1);
      if (!step) throw new BadFile("Its prices do not fit any time frame. Use a file with a price for each minute, hour or day.");
      const list = coarser(candles, step), span = (list.at(-1).time - list[0].time) / step;
      if (span > MOST) throw new BadFile("That is too much for one test. Choose longer candles.");
      if (list.length < LEAST) throw new BadFile(`There are only ${list.length} candles of this length. A test needs at least ${LEAST}. Choose shorter candles.`);
      if (list.length < span * 0.5) throw new BadFile("More than half of its prices are missing.");
      X.step = step;
      return { step, candles: whole(list, step) };
    }

    async function open(f) {
      if (!f) return;
      file = null;
      let trouble = "";
      try {
        if (f.size > BIGGEST) throw new BadFile("The file is too big. Use one with a price for each hour or day.");
        file = { name: f.name, ...readFile(await f.text()) };
      } catch (e) {
        trouble = e instanceof BadFile ? e.message : "The file could not be read.";
      }
      for (const part of parts) part.opened(trouble, part === M);
    }
    // opened hears of a file, also of one that was opened in the other part.
    M.opened = (trouble, here) => {
      if (X.source !== FILE) return;
      M.load();
      if (trouble && here) { M.trouble = trouble; draw(); came(); }
      picked("prices");
    };
    M.start = () => { if ((!M.got && !M.trouble && !M.loading) || (X.source.startsWith(OWN) && !M.loading && Date.now() - M.read > 60000)) M.load(); };
    M.draw = () => { drawSide(); draw(); };
    parts.push(M);
    return M;
  }

  // ------------------------------------------------------------ the study

  const studyMenus = menus("study", A, { picked: (what) => { if (what === "side") studyRule.draw(); keep(); drawStudy(); }, came: () => drawStudy(), side: (s) => (s === BUY ? "What your study says when it is true: buy." : "What your study says when it is true: sell.") });
  const studyRule = ruleCard({ h, modal, id: "studyRule", boxes: () => A.rule, changed: () => { keep(); drawStudy(); },
    asks: () => ({ title: A.side === BUY ? "Buy when" : "Sell when", none: "Add the first study. Then join more of them with And or Or.", or: A.side === BUY ? "Or: what else is a reason to buy?" : "Or: what else is a reason to sell?" }) });
  const answer = h("div", { class: "study-answer", id: "studyAnswer", role: "status" }), answerHint = h("p", { class: "hint", id: "studyCount" }), studyLegend = h("div", { class: "chart-more study-legend" }), studyRead = h("div", { class: "chart-read" });
  const key = (cls, text) => h("span", { class: "study-key" }, h("i", { class: cls }), h("span", {}, text));
  const keys = (list) => list.filter((l, i, a) => !l.band || a.findIndex((x) => x.band) === i).map((l, i) => key(l.band ? "i4" : `i${1 + (i % 3)}`, l.band ? "Bollinger bands" : averageOf(l)));
  const overlays = (list, from, to) => { let plain = 0; return list.map((l) => ({ v: l.v.slice(from, to), cls: `ind ${l.band ? "i4" : `i${1 + (plain++ % 3)}`}`, free: true })); };
  const pair = (name, v) => h("span", {}, h("span", {}, name), " ", h("b", { translate: "no" }, v));
  let Z = null; // what the chart of the study shows
  const studyDraw = studyChart({ id: "studyChart", read: (i) => {
    if (!Z) return;
    const c = Z.candles[i ?? Z.candles.length - 1], k = i ?? Z.candles.length - 1;
    studyRead.replaceChildren(h("span", {}, when(c.time, Z.step)), pair("Price", priced(c.close)), ...Z.values.filter((x) => x.v[k] !== null).map((x) => pair(x.name, x.v[k].toLocaleString("en-US", { maximumFractionDigits: 2 }))), Z.at.has(k) ? h("span", { class: A.side === BUY ? "gain" : "loss" }, A.side === BUY ? "▲ It said buy" : "▼ It said sell") : "");
  } });
  const take = h("button", { class: "btn", type: "button", id: "studyTake", onclick: () => {
    Object.assign(B, { source: A.source, step: A.step, side: A.side, [A.side]: structuredClone(A.rule), from: "", to: "" }); // BUY and SELL are the names of its rules
    drawBack();
    backMenus.draw();
    backMenus.load();
    backChanged();
    backTitle.scrollIntoView({ behavior: "smooth", block: "start" });
  } }, "Take this study to Back Testing");
  const studyFigure = h("div", {}, studyLegend, studyRead, studyDraw.svg, h("p", { class: "hint" }, "▲ buy, ▼ sell: where your study began to be true. Move over the chart, or use the arrow keys, to read each candle."));
  const studyCard = h("div", { class: "card", id: "studySays" }, h("h2", {}, "What your study says"), answer, answerHint, studyFigure, h("div", { class: "note warn", "data-both": "" }, "This is no advice. It only says whether the conditions that you chose are true. Nothing is ordered."), take);

  function drawStudy() {
    const got = studyMenus.got, rule = readRules(A.rule), buy = A.side === BUY, paper = got?.made ? " (made up)" : "";
    const fine = got && !wrong(rule), r = fine && rule.length ? signals(got.candles, rule) : null, tell = (cls, head, text) => { answer.className = `study-answer ${cls}`; answer.replaceChildren(head ? h("b", {}, head) : "", h("span", {}, text)); };
    take.disabled = !rule.length || wrong(rule);
    studyFigure.hidden = !fine;
    answerHint.textContent = "";
    answer.dataset.now = r ? (r.now ? A.side : "none") : ""; // for the browser test
    if (studyMenus.loading) tell("", "", "Reading the prices…");
    else if (!got) tell("", "", studyMenus.trouble ? "There are no prices to look at. Choose others above." : "Open a file to see what your study says.");
    else if (!fine) tell("", "", "Correct the fields marked in red first.");
    else if (!rule.length) tell("", "", "Add a study to see when it says something.");
    else if (!r) tell("", "", `Too few candles: your study needs ${warmth(rule) + 1} before it says anything. Choose a shorter time frame or shorter averages.`);
    else {
      const last = when(got.candles.at(-1).time, got.step);
      tell(r.now ? A.side : "none", r.now ? (buy ? `Buy${paper}` : `Sell${paper}`) : `No signal${paper}`, r.now ? `Your study is true at the end of the last candle, which began on ${last}.` : `Your study is not true at the end of the last candle, which began on ${last}.`);
    }
    if (!fine) return;
    const n = got.candles.length, from = Math.max(0, n - SEEN), candles = got.candles.slice(from), at = (r?.at ?? []).filter((i) => i >= from).map((i) => i - from), over = lines(got.candles, rule), own = panels(got.candles, rule);
    if (r) answerHint.textContent = !at.length ? `On the chart, the last ${candles.length} candles, it never began to be true.` : at.length === 1 ? `On the chart, the last ${candles.length} candles, it began to be true once.` : `On the chart, the last ${candles.length} candles, it began to be true ${at.length} times.`;
    Z = { candles, step: got.step, at: new Set(at), values: own.map((p) => (p.kind === RSI ? { name: "RSI", v: p.v.slice(from) } : { name: "MACD", v: p.line.slice(from) })) };
    studyLegend.replaceChildren(key("plain", "Price"), ...keys(over));
    studyDraw.draw({ from: candles[0].time, step: got.step, n: candles.length, made: got.made ? "Made-up prices" : "", label: `Chart of the price: your study began to be true ${at.length} times. The arrow keys read each candle.`, panels: [
      { tall: 230, lines: [...overlays(over, from), { v: candles.map((c) => c.close), cls: "study-price", dot: "price" }], marks: at.map((i) => ({ at: i, v: candles[i].close, up: buy })) },
      ...own.map((p) => (p.kind === RSI ? { tall: 90, title: `RSI of ${p.n} candles`, scale: { lo: 0, hi: 100 }, levels: p.levels, lines: [{ v: p.v.slice(from), cls: "ind i3", dot: "i3" }] } :
        { tall: 90, title: "MACD and its signal line", scale: { below: true }, levels: [0], lines: [{ v: p.signal.slice(from), cls: "ind i2" }, { v: p.line.slice(from), cls: "ind i1", dot: "i1" }] })),
    ] });
  }

  // ------------------------------------------------------------ the back test

  let R = null, stale = false, all = false; // R: the last test and what it was made with
  const backChanged = () => { keep(); if (R) { stale = true; drawState(); } };
  const backMenus = menus("back", B, { picked: (what) => { if (what === "side") { keep(); return drawBack(); } if (what === "prices") Object.assign(B, { from: "", to: "" }); backChanged(); }, came: () => drawDates(),
    side: (s) => (s === BUY ? "Here you see and change your rule for buying." : "Here you see and change your rule for selling.") });
  const backRule = ruleCard({ h, modal, id: "backRule", boxes: () => B[B.side], changed: () => { drawRound(); backChanged(); },
    asks: () => (B.side === BUY ? { title: "Buy when", none: "Add the first study. Then join more of them with And or Or.", or: "Or: what else is a reason to buy?" } :
      { title: "Sell when", none: "Without a study here the test buys once and keeps.", or: "Or: what else is a reason to sell?", end: true }) });
  // turn opens one of the two rules for changes. The result stays: nothing in the test has changed.
  const turn = (side) => { B.side = side; keep(); backMenus.draw(); drawBack(); };

  // show brings the open rule into view: on a phone it stands above the button that was pressed, which is gone now.
  const show = () => { const c = backRule.card; c.tabIndex = -1; c.focus({ preventScroll: true }); if (c.getBoundingClientRect().top < parseFloat(getComputedStyle(c).scrollMarginTop)) c.scrollIntoView({ behavior: "smooth", block: "start" }); };

  // The round says what the test does, one thing after the other, so that both rules can be read whichever is open.
  const round = h("div", { class: "card", id: "backRound" });
  function drawRound() {
    const join = (word, say) => h("span", { class: "study-join", "data-say": say }, word);
    const rule = (boxes) => boxes.flatMap((b, k) => [k ? join("Or", "Or, in a study") : null, h("div", { class: "study-read" }, b.flatMap((c, i) => [i ? join("And", "And, in a study") : null, h("span", {}, says(c))]).filter(Boolean))]).filter(Boolean);
    const part = (side, title, none, change) => h("li", { class: `${side} ${B.side === side ? "open" : ""}`, "data-turn": side }, h("div", { class: "study-line" }, h("b", {}, title),
      B.side === side ? null : h("button", { class: "btn-link small", type: "button", "aria-label": change, onclick: () => { turn(side); show(); } }, "Change")), B[side].length ? rule(B[side]) : h("p", { class: "hint" }, none));
    round.replaceChildren(h("h2", {}, "How the test goes"), h("ol", { class: "study-round" }, part(BUY, "Buy when", "Say first when to buy.", "Change the rule for buying"),
      part(SELL, "Then sell when", "Without a study here the test buys once and keeps.", "Change the rule for selling"),
      B.sell.length ? h("li", { "data-turn": "again" }, h("span", {}, "Then buy again as soon as the rule for buying is true, and so on until the last day.")) : null));
  }

  const ready = h("div", { class: "study-ready" });
  function drawBack() {
    ready.replaceChildren(h("span", { class: "muted small" }, "Start from an example:"), ...READY.map(([id, name, rules]) => h("button", { type: "button", "data-ready": id, onclick: () => { Object.assign(B, structuredClone(rules)); drawBack(); backChanged(); } }, name)));
    backRule.draw();
    drawRound();
  }

  const date = (k, label, say) => h("label", { class: "field" }, h("span", { "data-say": say }, label), h("input", { type: "date", id: `back-${k}`, onchange: (e) => { B[k] = e.target.value; backChanged(); } }));
  const dates = [date("from", "From", "From this date"), date("to", "To", "To this date")];
  const money = h("input", { inputmode: "decimal", id: "backMoney", value: B.money, "aria-label": "Money to start with", oninput: () => { B.money = money.value.trim(); backChanged(); } });
  const fee = h("input", { inputmode: "decimal", id: "backFee", "aria-label": "Fee for each trade", oninput: () => { B.fee = fee.value.trim(); backChanged(); } });
  const slip = h("input", { inputmode: "decimal", id: "backSlip", value: B.slip, "aria-label": "Worse price for each trade", oninput: () => { B.slip = slip.value.trim(); backChanged(); } });
  const unit = (el, sym) => h("div", { class: "input" }, el, h("span", { class: "unit" }, sym));
  const go = h("button", { class: "btn btn-lg", type: "button", id: "backGo", onclick: () => test() }, "Test it"), err = h("div", { class: "err", id: "backErr", role: "alert" });
  const setup = h("div", { class: "card mt", id: "backSetup" }, h("div", { class: "study-setup two" },
    h("div", { class: "study-dates" }, dates),
    h("div", {}, h("div", { class: "field" }, h("span", { class: "label" }, "Money to start with"), unit(money, "tUSD")),
      h("details", { class: "field" }, h("summary", {}, "Fee and price of each trade"),
        h("div", { class: "field mt" }, h("span", { class: "label" }, "Fee for each trade"), unit(fee, "%")),
        h("div", { class: "field" }, h("span", { class: "label" }, "Worse price for each trade"), unit(slip, "%")),
        h("p", { class: "hint" }, "A market order takes the offers that are there, so it gets a slightly worse price than the chart shows.")))), err, go);

  function drawDates() {
    const c = backMenus.got?.candles, [a, b] = c?.length ? [iso(c[0].time), iso(c.at(-1).time)] : ["", ""];
    dates.forEach((d, i) => { const k = i ? "to" : "from"; Object.assign(d.lastChild, { min: a, max: b, disabled: !a, value: B[k] || (i ? b : a) }); });
    go.disabled = !c || backMenus.loading;
  }

  const bad = (text) => { err.textContent = text; err.scrollIntoView({ block: "nearest" }); };
  function test() {
    const got = backMenus.got, buy = readRules(B.buy), sell = readRules(B.sell);
    err.textContent = "";
    if (!got) return;
    if (!buy.length) { turn(BUY); return bad("Say first when to buy."); }
    if (wrong(buy, sell)) { turn(wrong(buy) ? BUY : SELL); return bad("Correct the fields marked in red first."); }
    const read = (t, dec, low, top) => { const u = fmt.toUnits(t, dec), v = u === null ? NaN : Number(u) / 10 ** dec; return v >= low && v <= top ? v : null; };
    const start = read(B.money, 2, 1, 1e9), feeNow = read(B.fee, 4, 0, 10), slipNow = read(B.slip, 4, 0, 10);
    if (start === null) return bad("Enter how much money the test starts with, from 1 to 1,000,000,000 tUSD.");
    if (feeNow === null || slipNow === null) return bad("The fee and the worse price can be from 0% to 10%.");
    const at0 = B.from ? Date.parse(`${B.from}T00:00:00Z`) / 1000 : -Infinity, at1 = B.to ? Date.parse(`${B.to}T00:00:00Z`) / 1000 + 86399 : Infinity;
    if (at0 > at1) return bad("The first day is after the last one.");
    const r = run({ candles: got.candles, buy, sell, from: at0, to: at1, money: start, fee: feeNow / 100, slip: slipNow / 100 }), warm = warmth([...buy, ...sell]);
    if (!r || r.last - r.first < FEW) return bad(warm ? `Too few candles are left: the first ${warm} only prepare the averages. Choose an earlier start, a later end or shorter averages.` : "Too few candles are left. Choose an earlier start or a later end.");
    R = { ...r, money: start, sell: structuredClone(B.sell), got, lines: lines(got.candles, [...buy, ...sell]), late: got.candles[r.first].time > Math.max(at0, got.candles[0].time) ? warm : 0 };
    stale = all = false;
    drawResult();
    result.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ------------------------------------------------------------ its result

  const state = h("div", { class: "note warn", id: "backStale", hidden: true }, "You changed something since this test. Press “Test it” for the new result.");
  const head = h("div", {}), tiles = h("div", { class: "grid tiles", id: "backTiles" }), notes = h("div", { class: "study-notes" });
  const reading = h("div", { class: "chart-read" }), legend = h("div", { class: "chart-more study-legend" }), years = h("div", { class: "card" }), trades = h("div", { class: "card", id: "backTrades" }), tables = h("div", { class: "study-tables mt" }, trades, years);
  const chart = studyChart({ id: "backChart", read: (i) => {
    if (!R) return;
    const { candles, step } = R.got, k = i ?? R.last - R.first, c = candles[R.first + k], here = i === null ? [] : R.trades.flatMap((t) => [[t.buyAt, t.buyPrice, true], [t.sellAt, t.sellPrice, false]]).filter(([j]) => j === R.first + k);
    reading.replaceChildren(h("span", {}, when(c.time, step)), pair("Price", priced(c.close)), pair("Your rules", usd(R.worth[k])), pair("Buying once and keeping", usd(R.keep[k])),
      ...here.map(([, price, bought]) => (bought ? h("span", { class: "gain" }, `▲ Bought at ${priced(price)}`) : h("span", { class: "loss" }, `▼ Sold at ${priced(price)}`))));
  } });
  const body = h("div", {}, head, tiles, notes, h("div", { class: "card mt" }, h("h2", {}, "Every trade on the chart"), legend, reading, chart.svg, h("p", { class: "hint" }, "▲ bought, ▼ sold. Shaded: the time with coins. Move over the chart, or use the arrow keys, to read each candle.")), tables);
  const result = h("section", { id: "backResult", class: "study-result", hidden: true, "aria-label": "Result" }, state, body);
  const drawState = () => { state.hidden = !stale; body.classList.toggle("old", stale); };

  function drawResult() {
    const { candles, step, made, name } = R.got, tile = (label, value, cls, ...subs) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: `value ${cls}` }, value), subs.filter(Boolean).map((s) => h("div", { class: "sub" }, s)));
    result.hidden = false;
    drawState();
    head.replaceChildren(h("h2", { class: "study-title" }, "Result"), made ? h("div", { class: "note bad", id: "backMadeUp", "data-both": "" }, "Made-up prices: this result says nothing about Bitcoin, ZCD or any other real coin. It only shows how your rules work.") : "",
      h("p", { class: "muted" }, h("span", { translate: made ? null : "no" }, name), " · ", h("span", {}, `From ${when(candles[R.first].time, step)} to ${when(candles[R.last].time, step)}`)));
    const diff = R.end / R.money - 1, other = R.kept / R.money - 1, lost = R.closed - R.won, paper = made ? " (made up)" : "";
    tiles.replaceChildren(
      tile(`Your rules${paper}`, share(diff), tone(diff), `${usd(R.money)} tUSD became ${usd(R.end)} tUSD`),
      tile(`Buying once and keeping${paper}`, share(other), tone(other), `${usd(R.money)} tUSD became ${usd(R.kept)} tUSD`),
      tile("Biggest fall on the way", share(-R.fall), tone(-R.fall), `Buying once and keeping: ${share(-R.keptFall)}`),
      tile("Trades", String(R.trades.length), "", R.trades.length ? `Bought ${R.trades.length}×, sold ${R.closed}×` : null, R.closed ? `${R.won} with a gain, ${lost} with a loss` : null, R.open ? "The last one is still open." : null),
      tile("Fees paid", `${usd(R.fees)} tUSD`, "", "Already taken off the result"),
      tile("Time with coins", `${Math.round(R.inside * 100)}%`, "", "The rest of the time it waits in tUSD."));
    Object.assign(tiles.dataset, { end: R.end, kept: R.kept, trades: R.trades.length }); // for the browser test
    notes.replaceChildren(...[
      !R.trades.length ? h("div", { class: "note info" }, "Your rules never bought in this time.") : R.trades.length < FEW ? h("div", { class: "note info" }, R.trades.length === 1 ? "Only one trade: too few to tell skill from luck." : `Only ${R.trades.length} trades: too few to tell skill from luck.`) : null,
      R.late ? h("div", { class: "note info" }, `The test starts on ${when(candles[R.first].time, step)}, because the first ${R.late} candles only prepare the averages.`) : null,
      h("div", { class: "note warn", "data-both": "" }, "Good results in the past do not promise a profit in the future. The more often you change your rules until they fit old prices, the less the result says about new ones."),
    ].filter(Boolean));
    legend.replaceChildren(key("worth", "Your rules"), key("keep", "Buying once and keeping"), key("plain", "Price"), ...keys(R.lines));
    const at = (i) => i - R.first, seen = candles.slice(R.first, R.last + 1), held = R.trades.map((t) => [at(t.buyAt), at(t.sellAt ?? R.last)]);
    chart.draw({ from: seen[0].time, step, n: seen.length, made: made ? "Made-up prices" : "", label: `Chart of the price and of your money: ${R.trades.length} trades. The arrow keys read each candle.`, panels: [
      { tall: 230, held, lines: [...overlays(R.lines, R.first, R.last + 1), { v: seen.map((c) => c.close), cls: "study-price", dot: "price" }], fit: R.trades.flatMap((t) => [t.buyPrice, t.sellPrice]),
        marks: R.trades.flatMap((t) => [{ at: at(t.buyAt), v: t.buyPrice, up: true }, ...(t.sellAt === null ? [] : [{ at: at(t.sellAt), v: t.sellPrice, up: false }])]) },
      { tall: 150, held, title: "Your money in tUSD", lines: [{ v: R.keep, cls: "study-keep", dot: "keep" }, { v: R.worth, cls: "study-worth", dot: "worth" }] },
    ] });
    drawTrades();
    years.hidden = R.years.length < 2;
    tables.classList.toggle("one", years.hidden);
    years.replaceChildren(h("h2", {}, "Year by year"), h("table", { id: "backYears" }, h("tr", {}, h("th", {}, "Year"), h("th", { class: "num" }, "Your rules"), h("th", { class: "num" }, "Buying once and keeping")),
      R.years.map((y) => h("tr", {}, h("td", {}, String(y.year)), h("td", { class: `num ${tone(y.study)}` }, share(y.study)), h("td", { class: `num ${tone(y.keep)}` }, share(y.keep))))),
    h("p", { class: "hint" }, "Rules that gain in one year only may have been lucky. The first and the last year can be shorter than a year."));
  }

  // The trades stand in the order in which they were made, each with what the test had after it: with that it bought the next time.
  function drawTrades() {
    const { candles, step } = R.got, shown = all ? R.trades : R.trades.slice(0, SHOWN), cell = (...x) => h("td", {}, x), small = (t) => h("div", { class: "muted small" }, t);
    const cross = (i) => chart.see(i === null ? null : i - R.first), why = (t) => (t.sold === null ? "–" : R.sell[t.sold].map((c) => h("div", {}, says(c))));
    let money = R.money;
    trades.replaceChildren(h("h2", {}, "Trades"), !shown.length ? h("div", { class: "empty" }, "None.") : h("div", { class: "table-wrap" }, h("table", {},
      h("tr", {}, h("th", { translate: "no" }, "#"), h("th", {}, "Bought"), h("th", {}, "Sold"), h("th", { class: "num" }, "Gain or loss"), h("th", { class: "num" }, "Money after"), h("th", {}, "Why it sold")),
      shown.map((t, i) => h("tr", { "data-trade": t.buyAt, onpointerenter: () => cross(t.sellAt ?? t.buyAt), onpointerleave: () => cross(null) }, h("td", { class: "muted" }, String(i + 1)),
        cell(when(candles[t.buyAt].time, step), small(`at ${priced(t.buyPrice)} tUSD`)), t.sellAt === null ? cell("Still open", small(`now ${priced(t.sellPrice)} tUSD`)) : cell(when(candles[t.sellAt].time, step), small(`at ${priced(t.sellPrice)} tUSD`)),
        h("td", { class: `num ${tone(t.part)}` }, share(t.part), small(signed(t.gain))), h("td", { class: "num" }, usd(money += t.gain)), h("td", { class: "small" }, why(t)))))),
    R.trades.length > shown.length ? h("button", { class: "btn-link small", type: "button", id: "backAll", onclick: () => { all = true; drawTrades(); } }, `Show all ${R.trades.length} trades`) : "");
  }

  // ------------------------------------------------------------ the page

  const counted = [
    "A candle is a piece of time as long as the time frame. Every study is looked at when a candle ends, and the trade is made at the start of the next one. So the test never knows a price before its time.",
    "It buys with all its money and sells everything. It holds one purchase at a time, never borrows and never bets on a fall.",
    "After selling, it waits until the rule for buying is true again, and then buys with all the money that it has by then. So gains and losses add up from trade to trade.",
    "“Stop a loss”, “Take a gain” and “Fall from the top” work like a waiting order when they stand alone in a box: they sell as soon as the price is there, and at the next price if the market jumps past it. Joined with And, they are looked at when a candle ends.",
    "If a loss and a gain were both reached within the same candle, the loss counts, because nobody can tell which came first.",
    "“Buying once and keeping” buys at the same first moment and with the same costs, and never sells.",
    "What is still open at the end counts at the last price, without the fee for selling it.",
    "The biggest fall is measured from the highest value to the lowest one after it, at the end of each candle.",
    "Real trading can go worse: in a fast market there may be too few offers, and the exchange or your connection may be down.",
  ];
  const backTitle = h("h2", { class: "study-part", id: "backTitle" }, "Back Testing");
  const root = h("div", { id: "study" }, h("h1", {}, "Study"),
    h("p", { class: "lead" }, "Put a trading idea together from technical indicators and see when it says buy or sell. Then test it on past prices before you risk money. Nothing is sent and nothing is traded."),
    h("div", { class: "card", id: "studyMenus" }, studyMenus.el), h("div", { class: "study-now mt" }, studyRule.card, studyCard),
    backTitle, h("p", { class: "lead" }, "The same menus and technical indicators, tested on past prices. The test buys, sells later, buys again, and so on: what would your idea have earned?"),
    ready, h("div", { class: "card", id: "backMenus" }, backMenus.el), h("div", { class: "study-grid mt" }, backRule.card, round), setup, result,
    h("details", { class: "card mt" }, h("summary", {}, "How this is counted"), h("ul", { class: "small muted" }, counted.map((t) => h("li", {}, t)))));
  studyRule.draw();
  drawBack(); // the menus wait for the settings that view() has

  const view = () => {
    if (!B.fee) { const f = S.cfg.fees; B.fee = fee.value = String(+((Number(f.tiers[0].spotTaker) / Number(f.den)) * 100).toFixed(4)); }
    for (const part of parts) { part.draw(); part.start(); }
    return root;
  };
  view.again = () => root.isConnected; // it changes only when the reader does something
  return { view };
}

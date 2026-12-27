// The futures page: a long or short with a chosen leverage, the open positions, and the price at
// which the exchange would close them. What an order does to the account comes from margin.js.
import { marketChart } from "./chart.js";
import * as fmt from "./format.js";
import { accountOf, after, closingPrice, fits, level, quotesOf } from "./margin.js";
import { marketOrder, worse } from "./ticket.js";
import { AMOUNT_STEP, stepper } from "./stepper.js";
import { LOSS, PROFIT, stopOrder, stopsOf, wrong } from "./stops.js";
import { margin as marginOf, title } from "./warnings.js";

// contracts says how amounts and prices of a futures market read (see demo.FuturesMarket).
export const contracts = (m) => ({
  sym: m.symbol,
  amt: (q) => fmt.fromUnits(q, m.amountDecimals, 2),
  price: (raw) => fmt.fromUnits(raw, m.priceDecimals, 2),
  parseAmt: (t) => fmt.toUnits(t, m.amountDecimals),
  parsePrice: (t) => fmt.toUnits(t, m.priceDecimals),
  badAmount: () => `Amounts move in steps of ${fmt.fromUnits(1, m.amountDecimals)} ${m.symbol}.`,
  badPrice: () => `Prices move in steps of ${fmt.fromUnits(1, m.priceDecimals)} tUSD.`,
  priceSteps: () => ({ by: one(m.priceDecimals), dec: m.priceDecimals, min: one(m.priceDecimals) }),
  amtSteps: () => ({ by: one(m.amountDecimals), dec: m.amountDecimals }), // 0.1 BTC would be a big step
});
const one = (dec) => fmt.fromUnits(1, dec, 0);

// futuresPage builds the page out of what app.js hands it.
export function futuresPage({ h, S, tusd, api, post, toast, ask, draw, needAccount, placeOrder, myOrders, modal, cancelOrder, loadOrders, redraw }) {
  const F = { market: null, side: 1, type: "market", lev: 2n, price: "", money: "", loss: "", profit: "", more: false, only: false, data: null, book: null, seen: null };
  const chart = marketChart({ h, api });
  const markets = () => S.cfg.futures;
  const now = () => markets().find((m) => m.id === F.market) || markets()[0];
  // A market the server gave no name still has to show: its contracts and raw prices do.
  const byId = (id) => markets().find((m) => m.id === id) || { id, symbol: `market ${id}`, amountDecimals: 0, priceDecimals: 6 };
  const fee = () => BigInt(S.cfg.fees.tiers[0].perpTaker), den = () => BigInt(S.cfg.fees.den);
  const quotes = () => quotesOf(F.data?.markets);
  const account = () => accountOf(F.data?.account);
  // best is what the other side of the book asks or bids, where an empty price field starts.
  const best = (u) => { const l = (F.side === 1 ? F.book?.asks : F.book?.bids)?.[0]; return l ? u.price(l.price).replace(/,/g, "") : ""; };
  const long = (side) => (side === 1 ? "long" : "short");

  async function refresh() {
    if (!markets().length) return;
    if (F.market === null) F.market = markets()[0].id;
    const key = S.box ? `?x=${S.box.x}&y=${S.box.y}` : "";
    const want = F.market;
    if (S.route === "futures") chart.refresh();
    const [data, book] = await Promise.all([api(`api/futures${key}`).catch(() => null),
      S.route === "futures" ? api(`api/op/v1/book/${want}`).catch(() => null) : null]);
    if (data) { F.data = data; tellClosings(); }
    if (book && want === F.market) F.book = book;
  }

  // tellClosings announces what the exchange closed since the last look.
  function tellClosings() {
    const list = F.data.account?.closed || [];
    const newest = list[0]?.batch || 0;
    if (F.seen !== null) {
      for (const c of list.filter((c) => c.batch > F.seen).slice(0, 2).reverse()) toast(closing(c), "bad");
    }
    if (F.data.account) F.seen = Math.max(F.seen || 0, newest);
  }

  const closing = (c) => {
    const m = byId(c.market), u = contracts(m);
    const what = `${u.amt(c.qty)} ${u.sym} of your ${c.long ? "long" : "short"} at ${u.price(c.price)}`;
    if (c.kind === "delisted") return `The exchange settled ${what}: the market was closed.`;
    if (c.kind === "deleverage") return `The exchange reduced ${what}, to close the other side of a trader who had run out of money. You keep the gain up to that price.`;
    if (c.kind === "backstop") return `The exchange closed ${what}: your account had run out of money.`;
    return `The exchange closed ${what}: your account had fallen below its minimum margin.`;
  };

  // held is what positions need; free is what is left for new ones or to withdraw; waiting is what
  // the orders in the book would need on top if they traded.
  function money() {
    const a = F.data?.account;
    if (!a) return null;
    const free = BigInt(a.equity) - BigInt(a.held);
    return { equity: BigInt(a.equity), held: BigInt(a.held), free: free > 0n ? free : 0n, waiting: BigInt(a.waiting || 0), open: a.positions.length > 0 };
  }

  // room is what a new order may use. One that rests also has to leave the waiting orders theirs.
  const room = (rests) => { const x = money(), left = x.free - (rests ? x.waiting : 0n); return left > 0n ? left : 0n; };

  const side = (s, label, cls) => h("button", { type: "button", class: F.side === s ? `on ${cls}` : "", onclick: () => { F.side = s; draw(); } }, label);
  const pick = (cls, on, label, go) => h("button", { type: "button", class: on ? `on ${cls}` : "", onclick: go }, label);

  function choose(id) {
    F.market = id;
    F.book = null;
    F.price = F.loss = F.profit = "";
    refresh().then(() => draw());
  }

  function bookCard(m, u) {
    const b = F.book || { bids: [], asks: [] };
    const asks = b.asks.slice(0, 6).reverse(), bids = b.bids.slice(0, 6);
    const maxQ = Math.max(1, ...asks.map((l) => l.qty), ...bids.map((l) => l.qty));
    const row = (l, cls) => {
      const bar = h("div", { class: "bar" });
      bar.style.width = `${Math.round((l.qty / maxQ) * 100)}%`;
      return h("div", { class: `row ${cls}`, title: "Use this price", onclick: () => { F.price = u.price(l.price).replace(/,/g, ""); F.type = "limit"; F.side = cls === "ask" ? 1 : 0; draw(); } },
        bar, h("span", { class: "p" }, u.price(l.price)), h("span", {}, u.amt(l.qty)), h("span", {}, tusd(((BigInt(l.qty) * BigInt(l.price)) / 1000000n) * 1000000n, 0)));
    };
    return h("div", { class: "card", id: "futuresBook" },
      h("div", { class: "card-head" }, h("h2", {}, "Order book"), h("span", { class: "pill grey" }, `${m.symbol} futures`)),
      h("div", { class: "book" },
        h("div", { class: "row head" }, h("span", {}, "Price (tUSD)"), h("span", {}, `Amount (${m.symbol})`), h("span", {}, "Total")),
        asks.length ? asks.map((l) => row(l, "ask")) : h("div", { class: "empty" }, "No one is selling right now"),
        h("div", { class: "spread" }, "Price now ", h("b", {}, F.data ? u.price(quotes().get(m.id).mark) : "…")),
        bids.length ? bids.map((l) => row(l, "bid")) : h("div", { class: "empty" }, "No one is buying right now")),
      h("p", { class: "hint" }, "Margin and closing use the price now, which the price signers set, not the last trade."));
  }

  function ticket(m, u) {
    const buy = F.side === 1, market = F.type === "market";
    const ready = S.account?.found && S.account.inTree && F.data?.account;
    const im = F.data ? quotes().get(m.id).im : 2000n;
    const shut = F.data?.markets.find((x) => x.id === m.id)?.open === false; // reduce-only
    const top = 10000n / im;
    const levels = [1n, 2n, 3n, 5n, 10n, 20n, 50n].filter((l) => l <= top);
    if (F.lev > top) F.lev = top;
    let amount, price, err, loss, profit;
    let shown = null;
    const sum = h("dl", { class: "kv sum" });
    const line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const spot = h("p", { class: "hint" });

    // plan turns `put` tUSD, and the price typed, into an order.
    const plan = (put) => {
      let ref, limit;
      if (market) {
        const o = marketOrder(F.book, F.side, 1n);
        if (!o) return { bad: `No one is ${buy ? "selling" : "buying"} right now.` };
        ref = BigInt((buy ? F.book.asks : F.book.bids)[0].price);
        limit = o.limit;
      } else {
        limit = price.value ? u.parsePrice(price.value) : 0n;
        if (limit === null) return { bad: u.badPrice() };
        if (!limit) return {};
        ref = limit;
      }
      const qty = (put * F.lev) / ref;
      const base = { market: m.id, side: F.side, fee: fee(), den: den() };
      let at = limit, filled = qty;
      if (market && qty) {
        const o = marketOrder(F.book, F.side, qty);
        filled = o.filled;
        at = (o.total + (buy ? o.filled - 1n : 0n)) / o.filled; // the average, rounded against the trader
      }
      return { qty, limit, at, filled, ref, order: { ...base, qty, price: at } };
    };

    const had = (acct) => acct.positions.find((x) => x.market === m.id)?.pos || 0n;
    const turning = (acct) => had(acct) !== 0n && had(acct) > 0n !== buy; // against an open position: frees margin first

    // mostMoney is the most tUSD that can go into this trade: a little less than the rules allow,
    // because the price moves while the trader reads.
    const mostMoney = (acct, q) => {
      let lo = 0n, hi = (turning(acct) ? (money().equity + money().held) * 2n : room(!market)) + 1n;
      while (hi - lo > 1n) {
        const mid = (lo + hi) / 2n, p = plan(mid);
        if (p.order && (!p.qty || fits(acct, q, p.order))) lo = mid; else hi = mid;
      }
      return (lo * 998n) / 1000n;
    };

    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      spot.replaceChildren();
      shown = null;
      F.money = amount.value;
      if (!market) F.price = price.value;
      else [F.loss, F.profit] = [loss.value, profit.value];
      if (!ready) return;
      const put = amount.value ? fmt.toUnits(amount.value, 6) : 0n;
      if (put === null) { err.textContent = "Enter an amount in tUSD."; return; }
      const p = plan(put);
      if (p.bad) { err.textContent = p.bad; return; }
      const acct = account(), q = quotes();
      if (p.order) {
        const text = fmt.fromUnits(mostMoney(acct, q) / 10000n, 2).replace(/,/g, "");
        spot.append(`Free for new positions: ${tusd((room(!market) / 10000n) * 10000n)} tUSD. `,
          h("button", { class: "btn-link", type: "button", onclick: () => { amount.value = text; update(); } }, `Use the most (${text})`));
      }
      if (!put || !p.order) return;
      if (!p.qty) { err.textContent = `That is less than the smallest position, ${u.amt(1)} ${u.sym}.`; return; }
      const then = after(acct, q, p.order), open = had(acct);
      if (shut && (!turning(acct) || p.qty > (open < 0n ? -open : open))) { err.textContent = "This market takes only orders that make a position smaller."; return; }
      line("Position", `${u.amt(p.qty)} ${u.sym}`);
      line("Worth", `${tusd(((p.qty * p.at) / 10000n) * 10000n)} tUSD`);
      if (market) line(buy ? "Worst price you can pay" : "Worst price you can get", `${u.price(p.limit)} tUSD`);
      if (market && p.filled < p.qty) line("Can trade now, about", `${u.amt(p.filled)} ${u.sym}`);
      line(market ? "Fee, about" : "Fee, at most", `${tusd((p.qty * p.at * fee()) / den() / 10000n * 10000n)} tUSD (${fmt.pct(fee(), den())})`);
      const stop = closingPrice(then, q, m.id), pos = then.positions.find((x) => x.market === m.id)?.pos || 0n;
      line("The exchange closes it near", !pos ? "nothing left to close" : stop ? `${u.price(stop)} tUSD` : "no price: fully paid for");
      if (turning(acct)) {
        sum.append(h("dt", { class: "wide" }, `You already have a ${open > 0n ? "long" : "short"} of ${u.amt(open < 0n ? -open : open)} ${u.sym}: this order makes it smaller first.`), h("dd", {}));
      }
      if (!fits(acct, q, p.order) || (put > room(!market) && !turning(acct))) { err.textContent = `You do not have enough free tUSD for that. The most at ${F.lev}x is above.`; return; }
      p.stops = [];
      for (const [kind, text] of market ? [[LOSS, F.loss], [PROFIT, F.profit]] : []) {
        if (!text) continue;
        if (turning(acct)) { err.textContent = "This order makes an open position smaller. Set the stop-loss at the position below."; return; }
        const trig = u.parsePrice(text);
        if (!trig) { err.textContent = u.badPrice(); return; }
        const bad = wrong({ pos: buy ? 1n : -1n, kind, trig, mark: q.get(m.id).mark, ends: stop || 0n });
        if (bad) { err.textContent = bad; return; }
        line(kind === LOSS ? "Stop-loss" : "Take-profit", `at ${u.price(trig)} tUSD`);
        p.stops.push({ kind, trig });
      }
      shown = p;
    };

    const submit = async () => {
      if (!amount.value || (!market && !price.value)) { err.textContent = market ? "Enter how much to put in." : "Enter a price and how much to put in."; return; }
      try {
        const before = shown;
        await refresh();
        update();
        if (!shown) return;
        if (market && (!before || worse(F.side, shown.ref, before.limit))) { // nothing left within it
          err.textContent = "The price just moved. Check the new worst price and press again.";
          return;
        }
        const { qty, limit, stops } = before || shown;
        const size = () => { const n = had(account()); return n < 0n ? -n : n; };
        const was = size();
        toast(await placeOrder({ side: F.side, limit, qty, rest: !market, market, fut: m.id, only: !market && F.only }), "ok");
        amount.value = F.money = F.loss = F.profit = "";
        await refresh();
        if (stops.length && size() > was) await protect(had(account()), m, stops.map((x) => ({ ...x, qty: size() - was })));
        draw();
      } catch (e) { toast(e.message, "bad"); }
    };

    const lev = h("div", { class: "seg many", role: "tablist" }, levels.map((l) => pick("", F.lev === l, `${l}x`, () => { F.lev = l; draw(); })));
    const card = h("div", { class: "card" },
      h("div", { class: "seg", role: "tablist" }, side(1, "Long (price up)", "buy"), side(0, "Short (price down)", "sell")),
      h("div", { class: "seg", role: "tablist" }, pick("", market, "Market order", () => { F.type = "market"; draw(); }), pick("", !market, "Limit order", () => { F.type = "limit"; draw(); })),
      market ? null : h("label", { class: "field" }, h("span", {}, `Price per ${u.sym}`),
        h("div", { class: "input" }, price = h("input", { inputmode: "decimal", placeholder: "0", value: F.price, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"),
          stepper(h, price, "Price", "tUSD", () => ({ ...u.priceSteps(), start: best(u) })))),
      h("label", { class: "field" }, h("span", {}, "Your money in this trade"),
        h("div", { class: "input" }, amount = h("input", { inputmode: "decimal", placeholder: "0.00", value: F.money, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"),
          stepper(h, amount, "Your money", "tUSD", () => ({ by: AMOUNT_STEP, dec: 6 }))), spot),
      !market ? null : h("details", { class: "field", open: F.more ? true : null, ontoggle: (e) => { F.more = e.target.open; } }, h("summary", {}, "Stop-loss and take-profit"),
        loss = stopField(u, "Stop-loss: close it if the price gets this bad", F.loss, () => update()), profit = stopField(u, "Take-profit: close it if the price gets this good", F.profit, () => update())),
      market ? null : h("label", { class: "check" }, h("input", { type: "checkbox", checked: F.only ? true : null, onchange: (e) => { F.only = e.target.checked; } }),
        h("span", {}, "Only wait in the book, never trade right away", h("br"), h("span", { class: "muted small" }, "It is refused if it would match now. An order that waits pays the lower maker fee."))),
      h("div", { class: "field" }, h("span", { class: "label" }, "Leverage"), lev),
      err = h("div", { class: "err" }),
      sum,
      h("button", { class: `btn btn-lg ${buy ? "btn-buy" : "btn-sell"} mt`, type: "button", disabled: ready ? null : true, onclick: submit }, `Open ${long(F.side)}`),
      h("p", { class: "hint" }, "All your tUSD stands behind all your positions, so a loss can take more than you put into this one trade. ZCD does not count as margin."),
      h("p", { class: "hint" }, S.cfg.mode === "sandbox" ? "On the exchange, longs and shorts also pay each other a small funding rate over time. This test version charges none."
        : "Longs and shorts also pay each other a small funding rate over time. It is counted in your tUSD, not in a position's gain or loss."));
    S.refreshTicket = update;
    setTimeout(update, 0);
    return card;
  }

  // stopField is an input for a trigger price; its value is the text typed.
  function stopField(u, label, value, oninput) {
    let input;
    const el = h("label", { class: "field" }, h("span", {}, label),
      h("div", { class: "input" }, input = h("input", { inputmode: "decimal", placeholder: "none", value, oninput }), h("span", { class: "unit" }, "tUSD")));
    Object.defineProperty(el, "value", { get: () => input.value.trim() });
    return el;
  }

  // protect places stops for position `pos`, and says so if one of them could not be placed.
  async function protect(pos, m, stops) {
    const u = contracts(m);
    for (const { kind, trig, qty } of stops) {
      const name = kind === LOSS ? "stop-loss" : "take-profit";
      try {
        await placeOrder(stopOrder({ pos, kind, trig, qty, fut: m.id }));
        toast(`Your ${name} at ${u.price(trig)} tUSD is set.`, "ok");
      } catch (e) {
        toast(`Your position is open, but its ${name} is not set. ${e.message}`, "bad");
        return false;
      }
    }
    return true;
  }

  // setStops asks for the trigger prices of an open position. The new stop is placed before the old one is
  // cancelled, so the position is never without.
  function setStops(p) {
    const m = byId(p.market), u = contracts(m);
    const plain = (t) => t.replace(/,/g, "");
    const now = stopsOf(loadOrders(), p.market, p.pos);
    const old = (kind) => now.filter((x) => x.kind === kind).map((x) => x.o);
    const first = (kind) => { const o = old(kind)[0]; return o ? plain(u.price(o.trig)) : ""; };
    let err, go;
    const fields = { [LOSS]: null, [PROFIT]: null };
    const save = async () => {
      err.textContent = "";
      const pos = F.data?.account?.positions.find((x) => x.market === p.market)?.pos;
      if (!pos || pos > 0 !== p.pos > 0) { err.textContent = "This position is no longer open."; return; }
      const qty = Math.abs(pos), place = [], drop = [];
      for (const kind of [LOSS, PROFIT]) {
        const text = fields[kind].value, have = old(kind);
        const trig = text ? u.parsePrice(text) : 0n;
        if (text && !trig) { err.textContent = u.badPrice(); return; }
        if (have.length === 1 && BigInt(have[0].trig) === trig && have[0].qty === qty) continue;
        if (trig) {
          const bad = wrong({ pos, kind, trig, mark: quotes().get(p.market).mark, ends: closingPrice(account(), quotes(), p.market) || 0n });
          if (bad) { err.textContent = bad; return; }
          place.push({ kind, trig, qty });
        }
        drop.push(...have);
      }
      go.disabled = true;
      box.close();
      try {
        if (!(await protect(pos, m, place))) return;
        for (const o of drop) await cancelOrder(o);
        if (drop.length && !place.length) toast("Removed.", "ok");
      } catch (e) { toast(e.message, "bad"); }
      await refresh();
      draw();
    };
    const box = modal(h("h2", {}, `Stop-loss and take-profit for your ${p.pos > 0 ? "long" : "short"}`),
      h("p", { class: "muted small" }, `Your ${u.amt(Math.abs(p.pos))} ${u.sym} were opened at ${p.entry ? u.price(p.entry) : "–"} tUSD, the price now is ${u.price(quotes().get(p.market).mark)} tUSD.`),
      fields[LOSS] = stopField(u, "Stop-loss: close it if the price gets this bad", first(LOSS)),
      fields[PROFIT] = stopField(u, "Take-profit: close it if the price gets this good", first(PROFIT)),
      h("p", { class: "hint" }, "Leave a field empty for none. At that price the position is closed against the best offers in the book, a stop-loss at up to 5% beyond it and a take-profit at up to 1%. In a very fast market the price can jump past that: then the order waits in the book, and the position stays open."),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Leave it as it is"),
        go = h("button", { class: "btn", type: "button", onclick: save }, "Save")));
  }

  // stopsLine says under a position which stops it has.
  function stopsLine(p, u) {
    const list = stopsOf(loadOrders(), p.market, p.pos), size = Math.abs(p.pos);
    const say = ({ o, kind }) => `${kind === LOSS ? "Stop-loss" : "Take-profit"} at ${u.price(o.trig)}${o.qty < size ? ` for ${u.amt(o.qty)} ${u.sym}` : ""}`;
    return h("tr", { class: "stops" }, h("td", { colspan: 7, class: "small" }, h("span", { class: "muted" }, list.length ? `${list.map(say).join(", ")}. ` : "No stop-loss. "),
      h("button", { class: "btn-link small", type: "button", onclick: () => setStops(p) }, list.length ? "Change" : "Set a stop-loss or take-profit")));
  }

  async function close(p) {
    const m = byId(p.market), u = contracts(m), out = p.pos > 0 ? 0 : 1;
    const qty = BigInt(Math.abs(p.pos));
    try {
      const book = await api(`api/op/v1/book/${p.market}`);
      const o = marketOrder(book, out, qty);
      if (!o) throw new Error(`No one is ${out === 1 ? "selling" : "buying"} right now. Try again in a moment.`);
      const ok = await ask(`Close your ${p.pos > 0 ? "long" : "short"}?`, [
        h("p", {}, `This ${out === 1 ? "buys" : "sells"} ${u.amt(qty)} ${u.sym} right away, at ${u.price(o.limit)} tUSD or better.`),
        o.filled < qty ? h("p", { class: "muted small" }, `About ${u.amt(o.filled)} ${u.sym} can trade right now. The rest stays open.`) : null], { confirm: "Close position" });
      if (!ok) return;
      toast(await placeOrder({ side: out, limit: o.limit, qty, rest: false, market: true, fut: p.market, reduce: true }), "ok");
      await refresh();
      draw();
    } catch (e) { toast(e.message, "bad"); }
  }

  const signed = (v) => `${v > 0n ? "+" : ""}${tusd((BigInt(v) / 10000n) * 10000n)}`;

  // unproven says how the last published batch differs from what the exchange has agreed since.
  function unproven(a) {
    if (!a?.settledKnown) return null;
    const settled = a.settled || [], was = (m) => settled.find((s) => s.market === m)?.pos || 0, is = (m) => a.positions.find((p) => p.market === m)?.pos || 0;
    const ids = [...new Set([...settled, ...a.positions].map((p) => p.market))].filter((m) => was(m) !== is(m));
    if (!ids.length) return null;
    const say = (m) => { const u = contracts(byId(m)), n = was(m); return n ? `a ${n > 0 ? "long" : "short"} of ${u.amt(Math.abs(n))} ${u.sym}` : `no ${u.sym} position`; };
    return h("p", { class: "note info", id: "unproven" }, `Your latest trades are agreed and wait for their proof. The last published batch still shows ${ids.map(say).join(" and ")}.`);
  }

  function positions() {
    const a = F.data?.account, list = a?.positions || [];
    const acct = account(), q = quotes();
    return h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Your positions")),
      list.length ? h("div", { class: "table-wrap" }, h("table", { id: "positions" },
        h("tr", {}, h("th", {}, "Position"), h("th", { class: "num" }, "Size"), h("th", { class: "num" }, "Opened at"), h("th", { class: "num" }, "Price now"),
          h("th", { class: "num" }, "Gain or loss"), h("th", { class: "num" }, "Exchange closes near"), h("th", {})),
        list.flatMap((p) => {
          const u = contracts(byId(p.market)), stop = closingPrice(acct, q, p.market);
          return [h("tr", {},
            h("td", {}, h("span", { class: `tag ${p.pos > 0 ? "buy" : "sell"}` }, p.pos > 0 ? "Long" : "Short"), ` ${u.sym}`),
            h("td", { class: "num" }, `${u.amt(Math.abs(p.pos))} ${u.sym}`),
            h("td", { class: "num" }, p.entry ? u.price(p.entry) : "–"), h("td", { class: "num" }, u.price(q.get(p.market).mark)),
            h("td", { class: `num ${!p.entry ? "" : p.pnl < 0 ? "loss" : "gain"}` }, p.entry ? `${signed(BigInt(p.pnl))} tUSD` : "–"),
            h("td", { class: "num" }, stop ? u.price(stop) : "–"),
            h("td", {}, h("button", { class: "btn-link small", type: "button", onclick: () => close(p) }, "Close"))), stopsLine(p, u)];
        }))) : h("div", { class: "empty" }, "No open positions."),
      unproven(a),
      a?.closed.length ? h("div", {}, h("h3", { class: "mt" }, "Closed by the exchange"),
        h("ul", { class: "small", id: "closings" }, a.closed.slice(0, 6).map((c) => h("li", {}, `${fmt.when(c.time)}, batch #${c.batch}: ${closing(c)}${c.waiting ? " This waits for its proof." : ""}`)))) : null,
      h("p", { class: "hint" }, "The closing price moves when you add, close or withdraw. If the account falls below its minimum margin, the exchange closes a quarter of a large position at a time, and all of a small one."));
  }

  function marginCard() {
    const x = money();
    const row = (k, v) => [h("dt", {}, k), h("dd", {}, x ? `${tusd((v / 10000n) * 10000n)} tUSD` : "–")];
    const l = x && level(account(), quotes());
    const mm = F.data ? quotes().get(now().id).mm : 1000n;
    const low = l !== null && l !== undefined && l < 2n * mm;
    return h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Your margin"), h("a", { href: "#/funds", class: "small" }, "Deposit")),
      h("dl", { class: "kv" }, row("Your tUSD, gains and losses included", x?.equity), row("Set aside for open positions", x?.held), row("Free", x?.free),
        x?.waiting ? row("Of that, needed by your waiting orders", x.waiting < x.free ? x.waiting : x.free) : null),
      l !== null && l !== undefined && l !== false ? h("div", { class: `note ${low ? "warn" : "info"} mt` }, h("div", {}, "Your tUSD is ", h("b", {}, fmt.pct(l, 10000n).replace(/(\.\d)\d*%/, "$1%")),
        ` of what your positions are worth. Below ${fmt.pct(mm, 10000)} the exchange starts closing them.`)) : null);
  }

  // margin is what the warnings go by; null without an account or prices.
  const margin = () => (F.data?.account ? marginOf(account(), quotes()) : null);

  // messages lists what the compliance desk has sent to this account, if there is a desk.
  function messages() {
    const list = S.notices?.list || [];
    if (!list.length) return null;
    return h("div", { class: "card mt", id: "notices" }, h("h2", {}, "Messages from the exchange about your margin"),
      h("ul", { class: "small" }, list.slice(0, 6).map((n) => h("li", {}, h("b", {}, `${fmt.when(Date.parse(n.time) / 1000)}: `), n.text || `${title(n.level)}.`))));
  }

  // mover is the sandbox's own tool: it sends the made-up price somewhere.
  function mover(m) {
    if (S.cfg.mode !== "sandbox") return null;
    const go = (bps) => async () => {
      try {
        await post("api/sandbox/price", { market: m.id, bps });
        toast(`The ${m.symbol} price moves ${bps > 0 ? "up" : "down"} ${Math.abs(bps) / 100}% over the next ${Math.round(Math.abs(bps) / 25)} seconds or so.`, "ok");
      } catch (e) { toast(e.message, "bad"); }
    };
    return h("div", { class: "card" }, h("h2", {}, "Try a price move"),
      h("p", { class: "muted small" }, `Only in this test version: prices here are made up. Move the ${m.symbol} price and watch what happens to a position.`),
      h("div", { class: "moves" }, [[-1000, "−10%"], [-500, "−5%"], [500, "+5%"], [1000, "+10%"]].map(([bps, label]) => h("button", { class: "btn btn-ghost", type: "button", onclick: go(bps) }, label))));
  }

  function view() {
    if (!markets().length) return h("div", {}, h("h1", {}, "Futures"), h("div", { class: "note info" }, "Futures are not open on this exchange."));
    const m = now(), u = contracts(m);
    return h("div", {},
      h("h1", {}, "Futures"),
      h("p", { class: "lead" }, "Trade on a price going up (long) or down (short) without owning the coin, with your tUSD as margin. Leverage makes gains and losses bigger. These futures never expire."),
      needAccount(),
      F.data?.note ? h("div", { class: "note warn mt" }, F.data.note) : null,
      F.data?.markets.find((x) => x.id === m.id)?.open === false ? h("div", { class: "note warn mt" }, `${m.symbol} futures take only orders that make a position smaller right now.`) : null,
      h("div", { class: "seg wide-tabs mt", role: "tablist" }, markets().map((x) => pick("", x.id === m.id, x.symbol + (F.data ? `  ${contracts(x).price(quotes().get(x.id).mark)}` : ""), () => choose(x.id)))),
      chart.view(m.id, u),
      h("div", { class: "trade-grid mt" }, bookCard(m, u), ticket(m, u), h("div", { class: "stack" }, marginCard(), mover(m))),
      h("div", { class: "mt" }, positions()),
      messages(),
      h("div", { class: "mt" }, myOrders(true)));
  }

  // tell takes an event of the live feed (feed.js).
  function tell(name, data) {
    if (name === "trades") chart.tell(data.market, data.trades);
    else if (data.market === F.market) {
      F.book = data;
      redraw("futuresBook", () => bookCard(now(), contracts(now())));
    }
  }

  return { view, refresh, money, margin, tell, positions, positionsNow: () => F.data?.account?.positions, market: () => now()?.id ?? null };
}

// The futures page: a long or short with a chosen leverage, the open positions, and the price at
// which the exchange would close them. What an order does to the account comes from margin.js.
import { marketChart } from "./chart.js";
import { depthChart } from "./depth.js";
import * as fmt from "./format.js";
import { owed } from "./funding.js";
import { group, grouper } from "./grouping.js";
import { accountOf, after, closingPrice, fits, level, quotesOf } from "./margin.js";
import { marketOrder, worse } from "./ticket.js";
import { AMOUNT_STEP, stepper } from "./stepper.js";
import { calculator } from "./calculator.js";
import { closing as closingOf } from "./closing.js";
import { endField } from "./enddate.js";
import { mostLots, share, sizeBar } from "./sizebar.js";
import { TRAIL } from "./programs.js";
import { arranger } from "./panels.js";
import { LOSS, PROFIT, stopOrder, stopsOf, wrong } from "./stops.js";
import { atPrice, lostStops, triggerOrder } from "./trigger.js";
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
export function futuresPage({ h, clock, advanced, programs, placeMany, S, tusd, api, post, toast, sure, currency, draw, needAccount, placeOrder, myOrders, modal, cancelOrder, loadOrders, redraw, alerts, phone, bar, prefs, mine }) {
  const F = { market: null, side: 1, type: "market", lev: 2n, price: "", money: "", trig: "", then: "market", part: "", loss: "", profit: "", more: false, only: false, reduce: false, end: { choice: "", text: "" }, data: null, book: null, seen: null };
  const calculate = calculator({ h, S, api, modal, tusd });
  const chart = marketChart({ h, api, prefs, money: currency, vault: () => S.cfg.vault, mine });
  const depth = depthChart({ h, tusd });
  const steps = grouper(h, () => redraw("futuresBook", () => bookCard(now(), contracts(now()))));
  // usual starts the order form with what the trader set as their usual order.
  function usual() { const u = prefs.get().usual; Object.assign(F, { type: u.futures, lev: BigInt(u.lev), money: u.money }); }
  usual();
  const veil = S.veil; // for the trader's own amounts (app.js)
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
    if (book && want === F.market) depth.whole(F.book = book);
  }

  // forget drops what is one account's, before the page changes to another.
  const forget = () => { F.data = null; F.seen = null; };

  // tellClosings announces what the exchange closed since the last look.
  function tellClosings() {
    const list = F.data.account?.closed || [];
    const newest = list[0]?.batch || 0;
    if (F.seen !== null) {
      for (const c of list.filter((c) => c.batch > F.seen).slice(0, 2).reverse()) { toast(closing(c), "bad"); alerts.tell("bad", closing(c), "margin"); }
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
    F.price = F.trig = F.part = F.loss = F.profit = "";
    refresh().then(() => draw());
  }

  function bookCard(m, u) {
    const b = F.book || { bids: [], asks: [] };
    const { step, el } = steps.of(m.id, (b.asks[0] || b.bids[0])?.price, (n) => u.price(n));
    const asks = group(b.asks, step, true).slice(0, 6).reverse(), bids = group(b.bids, step, false).slice(0, 6);
    const maxQ = Math.max(1, ...asks.map((l) => l.qty), ...bids.map((l) => l.qty));
    const row = (l, cls) => {
      const bar = h("div", { class: "bar" });
      bar.style.width = `${Math.round((l.qty / maxQ) * 100)}%`;
      return h("div", { class: `row ${cls}`, title: "Use this price", onclick: () => { F.price = u.price(l.price).replace(/,/g, ""); if (F.type === "stop") F.then = "limit"; else F.type = "limit"; F.side = cls === "ask" ? 1 : 0; draw(); } },
        bar, h("span", { class: "p" }, u.price(l.price)), h("span", {}, u.amt(l.qty)), h("span", {}, tusd(((BigInt(l.qty) * BigInt(l.price)) / 1000000n) * 1000000n, 0)));
    };
    return h("div", { class: "card", id: "futuresBook" },
      h("div", { class: "card-head" }, h("h2", {}, "Order book"), el),
      h("div", { class: "book" },
        h("div", { class: "row head" }, h("span", {}, "Price (tUSD)"), h("span", {}, `Amount (${m.symbol})`), h("span", {}, "Total")),
        asks.length ? asks.map((l) => row(l, "ask")) : h("div", { class: "empty" }, "No one is selling right now"),
        h("div", { class: "spread" }, "Price now ", h("b", {}, F.data ? u.price(quotes().get(m.id).mark) : "…")),
        bids.length ? bids.map((l) => row(l, "bid")) : h("div", { class: "empty" }, "No one is buying right now")),
      h("p", { class: "hint" }, "Margin and closing use the price now, which the price signers set, not the last trade."));
  }

  function ticket(m, u) {
    const buy = F.side === 1, market = F.type === "market", waits = F.type === "stop"; // waits: for its trigger
    const byMarket = market || (waits && F.then === "market"); // no price of the trader's own
    const ready = S.account?.found && S.account.inTree && F.data?.account;
    const im = F.data ? quotes().get(m.id).im : 2000n;
    const shut = F.data?.markets.find((x) => x.id === m.id)?.open === false; // reduce-only
    const top = 10000n / im;
    const levels = [1n, 2n, 3n, 5n, 10n, 20n, 50n].filter((l) => l <= top);
    if (F.lev > top) F.lev = top;
    const had = (acct) => acct.positions.find((x) => x.market === m.id)?.pos || 0n;
    const open = F.data?.account ? had(account()) : 0n, size = open < 0n ? -open : open;
    if (!open) F.reduce = false;
    const reduce = F.reduce;
    let amount, price, trigger, err, loss, profit;
    let shown = null, most = 0n;
    const end = market ? null : endField(h, F.end, { now: clock, changed: () => update() });
    const sum = h("dl", { class: "kv sum" });
    const line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const spot = h("p", { class: "hint" });
    const plain = (t) => t.replace(/,/g, "");

    // plan turns `put`, and the prices typed, into an order. `put` is tUSD of margin, or contracts if the
    // order only makes a position smaller.
    const plan = (put) => {
      let ref, limit = 0n, wait;
      if (!byMarket) {
        limit = price.value ? u.parsePrice(price.value) : 0n;
        if (limit === null) return { bad: u.badPrice() };
        if (!limit) return {};
        ref = limit;
      }
      if (waits) {
        const trig = trigger.value ? u.parsePrice(trigger.value) : 0n;
        if (trig === null) return { bad: u.badPrice() };
        if (!trig) return {};
        wait = triggerOrder({ side: F.side, qty: 0n, trig, mark: quotes().get(m.id).mark, limit, reduce, fut: m.id });
        if (!wait) return { bad: "The price is there already. Use a market order, or another trigger price." };
        ref = limit = wait.limit;
      } else if (market) {
        const o = marketOrder(F.book, F.side, 1n);
        if (!o) return { bad: `No one is ${buy ? "selling" : "buying"} right now.` };
        ref = BigInt((buy ? F.book.asks : F.book.bids)[0].price);
        limit = o.limit;
      }
      const qty = reduce ? put : (put * F.lev) / ref;
      const base = { market: m.id, side: F.side, fee: fee(), den: den() };
      let at = limit, filled = qty;
      if (market && qty) {
        const o = marketOrder(F.book, F.side, qty);
        filled = o.filled;
        at = (o.total + (buy ? o.filled - 1n : 0n)) / o.filled; // the average, rounded against the trader
      }
      return { qty, limit, at, filled, ref, wait, order: { ...base, qty, price: at } };
    };

    // when is the account at the price where the order trades: the price now, or its trigger.
    const when = (p) => (p.wait ? atPrice(account(), quotes(), m.id, p.wait.trig) : { acct: account(), quotes: quotes() });

    const turning = (acct) => had(acct) !== 0n && had(acct) > 0n !== buy; // against an open position: frees margin first

    // mostMoney is the most tUSD that can go into this trade: a little less than the rules allow,
    // because the price moves while the trader reads.
    const mostMoney = (acct) => {
      const top = turning(acct) ? (money().equity + money().held) * 2n : room(!market);
      return (mostLots(top, (put) => { const p = plan(put); if (!p.order) return false; const w = when(p); return !p.qty || fits(w.acct, w.quotes, p.order); }) * 998n) / 1000n;
    };
    const cents = (v) => plain(fmt.fromUnits(v / 10000n, 2));

    const bar = sizeBar(h, "Size", (pct) => {
      amount.value = !most ? "" : reduce ? plain(u.amt(share(most, pct))) : cents(share(most / 10000n, pct) * 10000n);
      update();
    });

    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      spot.replaceChildren();
      shown = null;
      if (reduce) F.part = amount.value; else F.money = amount.value;
      if (!byMarket) F.price = price.value;
      if (waits) F.trig = trigger.value;
      if (!reduce) [F.loss, F.profit] = [loss.value, profit.value];
      if (!ready) return;
      const put = amount.value ? (reduce ? u.parseAmt(amount.value) : fmt.toUnits(amount.value, 6)) : 0n;
      if (put === null) { err.textContent = reduce ? u.badAmount() : "Enter an amount in tUSD."; return; }
      const p = plan(put);
      if (p.bad) { err.textContent = p.bad; return; }
      const open = had(account()), size = open < 0n ? -open : open;
      if (reduce) {
        most = size;
        spot.append(`Your ${open > 0n ? "long" : "short"} is ${veil(u.amt(size))} ${u.sym}.`);
      } else if (p.order) {
        most = mostMoney(account());
        spot.append(`Free for new positions: ${veil(tusd((room(!market) / 10000n) * 10000n))} tUSD. `,
          h("button", { class: "btn-link", type: "button", onclick: () => { amount.value = cents(most); update(); } }, `Use the most (${veil(cents(most))})`));
      }
      if (reduce) bar.at(most, put); else bar.at(most / 10000n, put / 10000n);
      if (!put || !p.order) return;
      if (!p.qty) { err.textContent = `That is less than the smallest position, ${u.amt(1)} ${u.sym}.`; return; }
      if (reduce && !turning(account())) { err.textContent = `To make your ${open > 0n ? "long" : "short"} smaller, choose ${open > 0n ? "Short" : "Long"} above.`; return; }
      if (reduce && p.qty > size) { err.textContent = `That is more than your position of ${veil(u.amt(size))} ${u.sym}.`; return; }
      const { acct, quotes: q } = when(p), then = after(acct, q, p.order);
      if (shut && (!turning(acct) || p.qty > size)) { err.textContent = "This market takes only orders that make a position smaller."; return; }
      if (p.wait) line("Waits until the price now is", `${p.wait.below ? "at or below" : "at or above"} ${u.price(p.wait.trig)} tUSD`);
      line(reduce ? "Closes" : "Position", `${u.amt(p.qty)} ${u.sym}`);
      line("Worth", `${tusd(((p.qty * p.at) / 10000n) * 10000n)} tUSD`);
      if (byMarket) line(buy ? "Worst price you can pay" : "Worst price you can get", `${u.price(p.limit)} tUSD`);
      if (market && p.filled < p.qty) line("Can trade now, about", `${u.amt(p.filled)} ${u.sym}`);
      line(market ? "Fee, about" : "Fee, at most", `${tusd((p.qty * p.at * fee()) / den() / 10000n * 10000n)} tUSD (${fmt.pct(fee(), den())})`);
      const stop = closingPrice(then, q, m.id), pos = then.positions.find((x) => x.market === m.id)?.pos || 0n;
      line("The exchange closes it near", !pos ? "nothing left to close" : stop ? `${u.price(stop)} tUSD` : "no price: fully paid for");
      if (turning(acct) && !reduce) {
        sum.append(h("dt", { class: "wide" }, `You already have a ${open > 0n ? "long" : "short"} of ${veil(u.amt(size))} ${u.sym}: this order makes it smaller first.`), h("dd", {}));
      }
      if (!reduce && (!fits(acct, q, p.order) || (put > room(!market) && !turning(acct)))) { err.textContent = `You do not have enough free tUSD for that. The most at ${F.lev}x is above.`; return; }
      p.stops = [];
      for (const [kind, text] of reduce ? [] : [[LOSS, F.loss], [PROFIT, F.profit]]) {
        if (!text) continue;
        if (turning(acct)) { err.textContent = "This order makes an open position smaller. Set the stop-loss at the position below."; return; }
        const trig = u.parsePrice(text);
        if (!trig) { err.textContent = u.badPrice(); return; }
        const side = buy ? 1n : -1n, mark = quotes().get(m.id).mark;
        // One that opens later has its stops around its own price; if there is a position already, they
        // stand behind that too, so the price now must not have reached them.
        const bad = (market ? "" : wrong({ pos: side, kind, trig, mark: p.wait ? p.wait.trig : p.limit, ends: stop || 0n, from: "the price of your order" }))
          || (market || open ? wrong({ pos: side, kind, trig, mark, ends: stop || 0n }) : "");
        if (bad) { err.textContent = bad; return; }
        line(kind === LOSS ? "Stop-loss" : "Take-profit", `at ${u.price(trig)} tUSD`);
        p.stops.push({ kind, trig });
      }
      shown = p;
    };

    const submit = async () => {
      if (!amount.value || (!byMarket && !price.value) || (waits && !trigger.value)) {
        err.textContent = `Enter ${[waits && "a trigger price", !byMarket && "a price", reduce ? "how much to close" : "how much to put in"].filter(Boolean).join(" and ").replace(" and ", waits && !byMarket ? ", " : " and ")}.`;
        return;
      }
      try {
        const before = shown, name = buy ? "long" : "short";
        const agreed = () => sure(market ? "market" : "limit", reduce ? `Make your ${buy ? "short" : "long"} in ${u.sym} smaller?` : `Open a ${name} in ${u.sym}?`, sum.cloneNode(true), { confirm: reduce ? `Reduce ${long(1 - F.side)}` : `Open ${name}` });
        if (before && !(await agreed())) return;
        await refresh();
        update();
        if (!shown) return;
        if (market && (!before || worse(F.side, shown.ref, before.limit))) { // nothing left within it
          err.textContent = "The price just moved. Check the new worst price and press again.";
          return;
        }
        if (!before && !(await agreed())) return;
        const { until, bad } = end ? end.read() : { until: 0 };
        if (bad) { err.textContent = bad; return; }
        const { qty, limit, stops, wait } = before || shown;
        if (wait && wait.below !== shown.wait.below) { err.textContent = "The price just went past your trigger. Check it and press again."; return; }
        const size = () => { const n = had(account()); return n < 0n ? -n : n; };
        const was = size();
        toast(await placeOrder({ side: F.side, limit, qty, rest: wait ? wait.rest : !market, market: byMarket, fut: m.id, reduce, only: F.type === "limit" && F.only, until,
          ...(wait ? { trig: wait.trig, below: wait.below } : {}) }), "ok");
        amount.value = F.part = F.trig = F.loss = F.profit = "";
        F.money = prefs.get().usual.money;
        if (trigger) trigger.value = "";
        if (!reduce) loss.clear(), profit.clear();
        await refresh();
        const now = market ? size() - was : qty; // an order that waits has its stops from the start
        if (stops.length && now > 0n) await protect(buy ? 1n : -1n, m, stops.map((x) => ({ ...x, qty: now })), market ? "position is open" : "order is placed");
        draw();
      } catch (e) { toast(e.message, "bad"); }
    };

    const type = (t, label) => pick("", F.type === t, label, () => { F.type = t; draw(); });
    const priceField = (label) => h("label", { class: "field" }, h("span", {}, label),
      h("div", { class: "input" }, price = h("input", { inputmode: "decimal", placeholder: "0", "data-field": "price", value: F.price, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"),
        stepper(h, price, "Price", "tUSD", () => ({ ...u.priceSteps(), start: best(u) }))));
    const lev = h("div", { class: "seg many", role: "tablist" }, levels.map((l) => pick("", F.lev === l, `${l}x`, () => { F.lev = l; draw(); })));
    const head = [h("div", { class: "seg", role: "tablist" }, side(1, "Long (price up)", "buy"), side(0, "Short (price down)", "sell")),
      h("div", { class: "seg many", role: "tablist" }, type("market", "Market order"), type("limit", "Limit order"), type("stop", "Stop order"), type("more", "Advanced"))];
    // The calculator starts from what the ticket says, and can put its trade back into it as a limit order.
    head.push(h("button", { class: "btn-link small calc-open", type: "button", id: "calcOpen", disabled: F.data ? null : true, onclick: () => calculate({ m, u, levels, quotes, account: () => (ready ? account() : null),
      start: { side: F.side, lev: F.lev, money: reduce ? "" : F.money, price: (F.type === "limit" && F.price) || plain(u.price(quotes().get(m.id).mark)) },
      use: (c) => { Object.assign(F, { type: "limit", reduce: false }, c); draw(); } }) }, "Calculator: gain, loss and closing price"));
    if (F.type === "more") return moreTicket(m, u, head, { ready, had, shut });
    const card = h("div", { class: "card", id: "futuresTicket" }, head,
      waits ? [h("p", { class: "hint first" }, "It waits, out of the book, until the price now reaches your trigger. The trigger can be above or below."),
        h("label", { class: "field" }, h("span", {}, "Trigger price"),
          h("div", { class: "input" }, trigger = h("input", { inputmode: "decimal", placeholder: "0", value: F.trig, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"),
            stepper(h, trigger, "Trigger price", "tUSD", () => ({ ...u.priceSteps(), start: F.data ? plain(u.price(quotes().get(m.id).mark)) : "" })))),
        h("div", { class: "field" }, h("span", { class: "label" }, "Then trade"), h("div", { class: "seg", role: "tablist" },
          pick("", F.then === "market", "At the market price", () => { F.then = "market"; draw(); }), pick("", F.then === "limit", "At my price", () => { F.then = "limit"; draw(); })))] : null,
      byMarket ? null : priceField(`Price per ${u.sym}`),
      h("label", { class: "field" }, h("span", {}, reduce ? "How much to close" : "Your money in this trade"),
        h("div", { class: "input" }, amount = h("input", { inputmode: "decimal", placeholder: "0.00", "data-field": "amount", value: reduce ? F.part : F.money, oninput: () => update() }), h("span", { class: "unit" }, reduce ? u.sym : "tUSD"),
          stepper(h, amount, reduce ? "Amount" : "Your money", reduce ? u.sym : "tUSD", () => (reduce ? u.amtSteps() : { by: AMOUNT_STEP, dec: 6 }))), spot),
      bar.el,
      reduce ? null : h("details", { class: "field", open: F.more ? true : null, ontoggle: (e) => { F.more = e.target.open; } }, h("summary", {}, "Stop-loss and take-profit"),
        loss = stopField(u, "Stop-loss: close it if the price gets this bad", F.loss, () => update()), profit = stopField(u, "Take-profit: close it if the price gets this good", F.profit, () => update()),
        market ? null : h("p", { class: "hint" }, "They wait together with your order and close what it opens. If you cancel the order before it trades, they go too.")),
      open || reduce ? h("label", { class: "check" }, h("input", { type: "checkbox", id: "reduceOnly", checked: reduce ? true : null, onchange: (e) => { F.reduce = e.target.checked; if (F.reduce) F.side = open > 0n ? 0 : 1; draw(); } }),
        h("span", {}, "Reduce only", h("br"), h("span", { class: "muted small" }, `Never more than closing your ${open > 0n ? "long" : "short"} of ${veil(u.amt(size))} ${u.sym}.`))) : null,
      F.type !== "limit" ? null : h("label", { class: "check" }, h("input", { type: "checkbox", checked: F.only ? true : null, onchange: (e) => { F.only = e.target.checked; } }),
        h("span", {}, "Only wait in the book, never trade right away", h("br"), h("span", { class: "muted small" }, "It is refused if it would match now. An order that waits pays the lower maker fee."))),
      end?.el,
      reduce ? null : h("div", { class: "field" }, h("span", { class: "label" }, "Leverage"), lev),
      err = h("div", { class: "err" }),
      sum,
      h("button", { class: `btn btn-lg ${buy ? "btn-buy" : "btn-sell"} mt`, type: "button", disabled: ready ? null : true, onclick: submit }, reduce ? `Reduce ${long(1 - F.side)}` : `Open ${long(F.side)}`),
      h("p", { class: "hint" }, "All your tUSD stands behind all your positions, so a loss can take more than you put into this one trade. ZCD does not count as margin."),
      h("p", { class: "hint" }, `Longs and shorts also pay each other a small funding rate over time. It is counted in your tUSD, not in a position's gain or loss.${S.cfg.mode === "sandbox" ? " In this test version the rate is made up." : ""}`));
    S.refreshTicket = update;
    setTimeout(update, 0);
    return card;
  }

  // moreTicket is the ticket for the advanced orders (advanced.js). Here amounts are in the coin.
  function moreTicket(m, u, head, { ready, had, shut }) {
    const side = F.side, pos = ready ? had(account()) : 0n;
    const order = (qty, price) => ({ market: m.id, side, qty, price, fee: fee(), den: den() });
    const pays = (qty, price) => {
      const acct = account(), q = quotes(), grows = !had(acct) || had(acct) > 0n === (side === 1);
      const value = qty * price * q.get(m.id).im;
      return fits(acct, q, order(qty, price)) && (!grows || value <= room(true) * 10000n);
    };
    const most = (price) => {
      const all = (money().equity * 10000n) / quotes().get(m.id).im / price, open = had(account());
      return (mostLots(all + (open < 0n ? -open : open), (q) => !q || pays(q, price)) * 998n) / 1000n;
    };
    const { el, update } = advanced.form({ id: m.id, u, side, ready, book: () => F.book, mark: () => (F.data ? quotes().get(m.id).mark : null), most, pos,
      bad: ({ qty, price }) => (shut ? "This market takes only orders that make a position smaller." : pays(qty, price) ? "" : "You do not have enough free tUSD for that. Max above is the most."),
      place: placeMany, done: () => { refresh().then(() => draw()); } });
    S.refreshTicket = update;
    setTimeout(update, 0);
    return h("div", { class: "card", id: "futuresTicket" }, head, el);
  }

  // stopField is an input for a trigger price; its value is the text typed.
  function stopField(u, label, value, oninput) {
    let input;
    const el = h("label", { class: "field" }, h("span", {}, label),
      h("div", { class: "input" }, input = h("input", { inputmode: "decimal", placeholder: "none", value, oninput }), h("span", { class: "unit" }, "tUSD")));
    Object.defineProperty(el, "value", { get: () => input.value.trim() });
    el.clear = () => { input.value = ""; };
    return el;
  }

  // protect places stops for position `pos`, or for an order that is to open it, and says so if one of
  // them could not be placed.
  async function protect(pos, m, stops, what = "position is open") {
    const u = contracts(m);
    for (const { kind, trig, qty } of stops) {
      const name = kind === LOSS ? "stop-loss" : "take-profit";
      try {
        await placeOrder(stopOrder({ pos, kind, trig, qty, fut: m.id }));
        toast(`Your ${name} at ${u.price(trig)} tUSD is set.`, "ok");
      } catch (e) {
        toast(`Your ${what}, but its ${name} is not set. ${e.message}`, "bad");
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
      h("p", { class: "muted small" }, `Your ${veil(u.amt(Math.abs(p.pos)))} ${u.sym} were opened at ${p.entry ? u.price(p.entry) : "–"} tUSD, the price now is ${u.price(quotes().get(p.market).mark)} tUSD.`),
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
    const say = ({ o, kind }) => `${kind === LOSS ? "Stop-loss" : "Take-profit"} at ${u.price(o.trig)}${o.qty < size ? ` for ${veil(u.amt(o.qty))} ${u.sym}` : ""}`;
    return h("tr", { class: "stops" }, h("td", { colspan: 8, class: "small" }, h("span", { class: "muted" }, list.length ? `${list.map(say).join(", ")}. ` : "No stop-loss. "),
      h("button", { class: "btn-link small", type: "button", onclick: () => setStops(p) }, list.length ? "Change" : "Set a stop-loss or take-profit"), " ",
      h("button", { class: "btn-link small", type: "button", onclick: () => { choose(p.market); F.type = "more"; advanced.open(TRAIL); draw(); document.getElementById("futuresTicket")?.scrollIntoView({ block: "center" }); } }, "Trailing stop")));
  }

  const { close, reverse, closeAll } = closingOf({ h, api, sure, modal, toast, placeOrder, fee, den,
    market: (id) => ({ u: contracts(byId(id)) }), now: () => F.data?.account?.positions || [], state: () => ({ acct: account(), quotes: quotes() }),
    done: async () => { await refresh(); draw(); } });

  // keepStops places the stops of an order that is to open a position again, after a new order took its
  // place: the exchange drops them together with the old one (editOrder in app.js).
  const stopsFor = (o) => (o.fut && !o.reduce ? stopsOf(loadOrders(), o.fut, o.side === 1 ? 1 : -1) : []);
  async function keepStops(o, stops, was, now) {
    if (!stops.length) return;
    const states = await api(`api/op/v1/orders?seq=${stops.map((x) => x.o.seq).join(",")}`);
    const again = lostStops(stops, states, { was, now, pos: F.data?.account?.positions.find((x) => x.market === o.fut)?.pos || 0 });
    if (again.length) await protect(o.side === 1 ? 1 : -1, byId(o.fut), again, "order is changed");
  }

  const signed = (v) => veil(`${v > 0n ? "+" : ""}${tusd((BigInt(v) / 10000n) * 10000n)}`);
  // about is an amount of tUSD in the reader's own currency, on a line of its own; null without one.
  const about = (v, more) => { const t = v === null || v === undefined ? null : currency.show(v, more); return t ? h("div", { class: "muted small", translate: "no" }, veil(t)) : null; };

  // unproven says how the last published batch differs from what the exchange has agreed since.
  function unproven(a) {
    if (!a?.settledKnown) return null;
    const settled = a.settled || [], was = (m) => settled.find((s) => s.market === m)?.pos || 0, is = (m) => a.positions.find((p) => p.market === m)?.pos || 0;
    const ids = [...new Set([...settled, ...a.positions].map((p) => p.market))].filter((m) => was(m) !== is(m));
    if (!ids.length) return null;
    const say = (m) => { const u = contracts(byId(m)), n = was(m); return n ? `a ${n > 0 ? "long" : "short"} of ${veil(u.amt(Math.abs(n)))} ${u.sym}` : `no ${u.sym} position`; };
    return h("p", { class: "note info", id: "unproven" }, `Your latest trades are agreed and wait for their proof. The last published batch still shows ${ids.map(say).join(" and ")}.`);
  }

  // fundingCell is what a position has paid or got as funding, as far as its trades are settled.
  function fundingCell(p) {
    const open = S.pnl?.index === S.account?.index ? S.pnl?.open?.[p.market] : null, m = F.data.markets.find((x) => x.id === p.market);
    if (!open || !m || open.pos > 0 !== p.pos > 0) return h("td", { class: "num" }, "–");
    const got = -owed(open, m.fund);
    return h("td", { class: `num ${got < 0n ? "loss" : got > 0n ? "gain" : ""}` }, `${veil(`${got > 0n ? "+" : ""}${tusd((got / 100n) * 100n)}`)} tUSD`);
  }

  function positions() {
    const a = F.data?.account, list = a?.positions || [];
    const acct = account(), q = quotes();
    return h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Your positions"),
      list.length > 1 ? h("button", { class: "btn-link small", type: "button", onclick: closeAll }, "Close all") : null),
      list.length ? h("div", { class: "table-wrap" }, h("table", { id: "positions" },
        h("tr", {}, h("th", {}, "Position"), h("th", { class: "num" }, "Size"), h("th", { class: "num" }, "Opened at"), h("th", { class: "num" }, "Price now"),
          h("th", { class: "num" }, "Gain or loss"), h("th", { class: "num" }, "Funding"), h("th", { class: "num" }, "Exchange closes near"), h("th", {})),
        list.flatMap((p) => {
          const u = contracts(byId(p.market)), stop = closingPrice(acct, q, p.market);
          return [h("tr", {},
            h("td", {}, h("span", { class: `tag ${p.pos > 0 ? "buy" : "sell"}` }, p.pos > 0 ? "Long" : "Short"), ` ${u.sym}`),
            h("td", { class: "num" }, `${veil(u.amt(Math.abs(p.pos)))} ${u.sym}`),
            h("td", { class: "num" }, p.entry ? u.price(p.entry) : "–"), h("td", { class: "num" }, u.price(q.get(p.market).mark)),
            h("td", { class: `num ${!p.entry ? "" : p.pnl < 0 ? "loss" : "gain"}` }, p.entry ? [`${signed(BigInt(p.pnl))} tUSD`, about(p.pnl, { sign: true })] : "–"),
            fundingCell(p),
            h("td", { class: "num" }, stop ? u.price(stop) : "–"),
            h("td", {}, h("button", { class: "btn-link small", type: "button", "data-say": "Close position", onclick: () => close(p) }, "Close"), " ",
              h("button", { class: "btn-link small", type: "button", onclick: () => reverse(p) }, "Reverse"))), stopsLine(p, u)];
        }))) : h("div", { class: "empty" }, "No open positions."),
      unproven(a),
      a?.closed.length ? h("div", {}, h("h3", { class: "mt" }, "Closed by the exchange"),
        h("ul", { class: "small", id: "closings" }, a.closed.slice(0, 6).map((c) => h("li", {}, `${fmt.when(c.time)}, batch #${c.batch}: ${closing(c)}${c.waiting ? " This waits for its proof." : ""}`)))) : null,
      h("p", { class: "hint" }, "The closing price moves when you add, close or withdraw. If the account falls below its minimum margin, the exchange closes a quarter of a large position at a time, and all of a small one."));
  }

  function marginCard() {
    const x = money();
    const row = (k, v) => [h("dt", {}, k), h("dd", {}, x ? [`${veil(tusd((v / 10000n) * 10000n))} tUSD`, about(v)] : "–")];
    const l = x && level(account(), quotes());
    const mm = F.data ? quotes().get(now().id).mm : 1000n;
    const low = l !== null && l !== undefined && l < 2n * mm;
    return h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Your margin"), h("a", { href: "#/funds", class: "small" }, "Deposit")),
      h("dl", { class: "kv" }, row("Your tUSD, gains and losses included", x?.equity), row("Set aside for open positions", x?.held), row("Free", x?.free),
        x?.waiting ? row("Of that, needed by your waiting orders", x.waiting < x.free ? x.waiting : x.free) : null),
      l !== null && l !== undefined && l !== false ? h("div", { class: `note ${low ? "warn" : "info"} mt` }, h("div", {}, "Your tUSD is ", h("b", {}, fmt.pct(l, 10000n).replace(/(\.\d)\d*%/, "$1%")),
        ` of what your positions are worth. Below ${fmt.pct(mm, 10000)} the exchange starts closing them.`)) : null,
      x && phone.offered() && !phone.on() ? h("p", { class: "mt" }, h("button", { class: "btn-link small", type: "button", onclick: () => phone.open() }, "Warn me on my phone when it runs low")) : null);
  }

  // margin is what the warnings go by; null without an account or prices.
  // lines are an open position's prices for the chart: where it was opened, and where the exchange closes it.
  function lines(market) {
    const p = F.data?.account?.positions.find((x) => x.market === market);
    if (!p) return [];
    const u = contracts(byId(market)), stop = closingPrice(account(), quotes(), market), out = [];
    if (p.entry) out.push({ price: p.entry, text: `Your ${p.pos > 0 ? "long" : "short"}, ${veil(u.amt(Math.abs(p.pos)))} ${u.sym}`, cls: p.pos > 0 ? "buy" : "sell" });
    if (stop) out.push({ price: Number(stop), text: "The exchange closes it near here", cls: "warn" });
    return out;
  }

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

  // tabs are the markets one press away: all of them if they are few. The list has the others.
  const tabs = (m) => (markets().length <= 5 ? markets() : [...new Set([m, ...markets()])].slice(0, 5));

  // The ticket, the margin, the positions and the orders cannot be hidden: a trader has to see what is at stake.
  const at = (f) => () => { const m = now(); return f(m, contracts(m)); };
  const panels = arranger({ h, prefs, draw, page: "futures", extra: "depth",
    start: { rows: [[{ p: ["chart"] }, { p: ["trades"] }], [{ p: ["book"] }, { p: ["ticket"] }, { p: ["margin", "depth"] }], [{ p: ["positions"] }], [{ p: ["orders"] }]], off: ["depth"] },
    all: {
      chart: { name: "Price chart", w: 3, min: 380, wide: true, hides: true, el: at((m, u) => chart.view(m.id, u).chart) },
      trades: { name: "Latest trades", w: 1, min: 300, hides: true, el: at((m, u) => chart.view(m.id, u).trades) },
      book: { name: "Order book", w: 1, min: 260, hides: true, el: at(bookCard) },
      ticket: { name: "Order form", w: 1.15, min: 300, el: at(ticket) },
      margin: { name: "Your margin", w: 1, min: 280, el: at((m) => [marginCard(), mover(m)]) },
      depth: { name: "Depth chart", w: 1, min: 280, hides: true, el: at((m, u) => depth.view(m.id, u)) },
      positions: { name: "Your positions", w: 3, min: 380, wide: true, el: () => [positions(), messages()] },
      orders: { name: "Your futures orders", w: 3, min: 380, wide: true, el: () => [programs(), myOrders(true)] },
    } });

  function view() {
    if (!markets().length) return h("div", {}, h("h1", {}, "Futures"), h("div", { class: "note info" }, "Futures are not open on this exchange."));
    const m = now(), u = contracts(m);
    return h("div", {},
      h("h1", {}, "Futures"),
      h("p", { class: "lead" }, "Trade on a price going up (long) or down (short) without owning the coin, with your tUSD as margin. Leverage makes gains and losses bigger. These futures never expire."),
      needAccount(),
      F.data?.note ? h("div", { class: "note warn mt" }, F.data.note) : null,
      F.data?.markets.find((x) => x.id === m.id)?.open === false ? h("div", { class: "note warn mt" }, `${m.symbol} futures take only orders that make a position smaller right now.`) : null,
      bar(m.id, panels.tools()),
      h("div", { class: "seg wide-tabs mt", role: "tablist" }, tabs(m).map((x) => pick("", x.id === m.id, x.symbol + (F.data ? `  ${contracts(x).price(quotes().get(x.id).mark)}` : ""), () => choose(x.id)))),
      panels.view());
  }

  // tell takes an event of the live feed (feed.js).
  function tell(name, data) {
    if (name === "trades") chart.tell(data.market, data.trades);
    else if (data.market === F.market) {
      F.book = data;
      depth.tell(data);
      redraw("futuresBook", () => bookCard(now(), contracts(now())));
    }
  }

  // set changes the order form from outside: a keyboard shortcut.
  const set = (c) => { Object.assign(F, c); draw(); };

  return { held: () => panels.held(), usual, set, choose, lines, marketsNow: () => F.data?.markets, view, refresh, forget, money, margin, tell, positions, stopsFor, keepStops, positionsNow: () => F.data?.account?.positions, market: () => now()?.id ?? null };
}

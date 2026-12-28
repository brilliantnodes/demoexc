// The futures calculator: what a position would gain or lose, and where the exchange would close it, before anything
// is ordered (specs/order-tools.md). It reckons with the rules of margin.js, as the ticket does.
import * as fmt from "./format.js";
import { hourly, rate } from "./funding.js";
import { after, closingPrice, fits } from "./margin.js";
import { stepper } from "./stepper.js";
import { atPrice } from "./trigger.js";

const up = (a, b) => (a + b - 1n) / b;

// outcome is what a position of `qty` opened at `open` and closed at `close` brings. Both fees are rounded against
// the trader. `even` is the price at which it brings nothing.
export function outcome({ side, qty, open, close, fee, den }) {
  const d = side === 1 ? 1n : -1n, value = qty * open;
  const openFee = up(value * fee, den), closeFee = up(qty * close * fee, den);
  const gain = d * qty * (close - open);
  const even = side === 1 ? up((value + openFee) * den, qty * (den - fee)) : ((value - openFee) * den) / (qty * (den + fee));
  return { value, openFee, closeFee, gain, net: gain - openFee - closeFee, even };
}

// closingAlone is where the exchange closes the position if the account holds nothing but the money for it and the
// fee; null if no price does.
export function closingAlone({ market, side, qty, open, margin, fee, den }, quotes) {
  const at = new Map([[market, { ...quotes.get(market), mark: open }]]);
  const order = { market, side, qty, price: open, fee, den };
  return closingPrice(after({ equity: margin + up(qty * open * fee, den), positions: [] }, at, order), at, market);
}

// closingWith is the same for the account as it is, once the price has come to `open`: { price, fits }.
export function closingWith(acct, { market, side, qty, open, fee, den }, quotes) {
  const now = atPrice(acct, quotes, market, open), order = { market, side, qty, price: open, fee, den };
  const then = after(now.acct, now.quotes, order);
  return { price: closingPrice(then, now.quotes, market), fits: fits(now.acct, now.quotes, order), left: then.positions.find((p) => p.market === market)?.pos || 0n };
}

// closedBefore: is a position of `pos` contracts closed by the exchange, at `at`, before the price gets to `to`?
export const closedBefore = (pos, at, to) => !!at && !!to && (pos > 0n ? to <= at : to >= at);

// calculator returns the function that opens the window.
//   m, u          the market and how its amounts and prices read
//   start         { side, lev, money, price } to begin with, as text but for side and lev
//   levels, quotes, account   the leverages offered, the prices, and the account (null if there is none)
//   use(plan)     puts the plan into the ticket
export function calculator({ h, S, api, modal, tusd }) {
  const cents = (v) => `${tusd((v / 10000n) * 10000n)} tUSD`;
  const signed = (v) => `${v > 0n ? "+" : ""}${cents(v)}`;
  const plain = (t) => t.replace(/,/g, "");

  return function open({ m, u, start, levels, quotes, account, use }) {
    const fee = BigInt(S.cfg.fees.tiers[0].perpTaker), den = BigInt(S.cfg.fees.den);
    const C = { side: start.side, lev: start.lev };
    let money, entry, exit, err, funding = null, plan = null;
    const sum = h("dl", { class: "kv sum", id: "calcSum" }), warn = h("div", { class: "note warn", hidden: true });
    const line = (k, v, cls) => sum.append(h("dt", {}, k), h("dd", { class: cls || null }, v));

    const update = () => {
      err.textContent = "";
      sum.replaceChildren();
      warn.hidden = true;
      plan = null;
      go.disabled = true;
      for (const [el, on] of buttons) el.className = on() || "";
      const margin = money.value ? fmt.toUnits(money.value, 6) : 0n, from = entry.value ? u.parsePrice(entry.value) : 0n, to = exit.value ? u.parsePrice(exit.value) : 0n;
      if (margin === null) { err.textContent = "Enter an amount in tUSD."; return; }
      if (from === null || to === null) { err.textContent = u.badPrice(); return; }
      if (!margin || !from) return;
      const qty = (margin * C.lev) / from;
      if (!qty) { err.textContent = `That is less than the smallest position, ${u.amt(1)} ${u.sym}.`; return; }
      const order = { market: m.id, side: C.side, qty, open: from, margin, fee, den }, long = C.side === 1;
      const r = outcome({ ...order, close: to || from }), stop = closingAlone(order, quotes());
      plan = { side: C.side, lev: C.lev, money: plain(money.value), price: plain(entry.value) };
      go.disabled = false;
      line("Position", `${u.amt(qty)} ${u.sym}, worth ${cents(r.value)}`);
      if (to) {
        const share = Number((r.net * 1000n) / margin) / 10;
        line(r.net < 0n ? "You lose" : "You gain", `${signed(r.net)} (${share > 0 ? "+" : ""}${share.toFixed(1)}%)`, r.net < 0n ? "loss big" : "gain big");
        line("Before fees", signed(r.gain));
        line("Fees for opening and closing", cents(r.openFee + r.closeFee));
      } else line("Fee for opening", cents(r.openFee));
      line("No gain and no loss at", `${u.price(r.even)} tUSD`);
      const near = (p) => (p ? `${u.price(p)} tUSD` : "no price: fully paid for");
      line("The exchange closes it near", near(stop));
      const acct = account(), own = acct && closingWith(acct, order, quotes());
      if (own) line("With all the tUSD you have here", !own.fits ? "not enough free tUSD now" : own.left ? near(own.price) : "nothing left to close");
      line("Needed to open it, with the fee", cents(up(margin + r.openFee, 10000n) * 10000n));
      const hour = rate(funding);
      if (hour !== null) {
        const day = (long ? -1 : 1) * hour * 24 * Number(r.value) / 1e6;
        line("Funding for a day, at the rate now", `${day > 0 ? "+" : ""}${day.toFixed(2)} tUSD (${hourly(hour)} an hour)`);
      }
      // The account may already hold more the other way, and then it is that position which stays open.
      const [ends, pos] = own?.fits && own.left ? [own.price, own.left] : [stop, long ? qty : -qty];
      if (closedBefore(pos, ends, to)) {
        warn.textContent = `The price does not get there with your position open: the exchange closes it near ${u.price(ends)} tUSD.`;
        warn.hidden = false;
      }
    };

    const buttons = []; // each with what its class is now
    const pick = (label, cls, on, set) => {
      const b = h("button", { type: "button", onclick: () => { set(); update(); } }, label);
      buttons.push([b, () => (on() ? `on ${cls}` : "")]);
      return b;
    };
    const field = (label, sym, value, steps, name) => {
      let el;
      const box = h("label", { class: "field" }, h("span", {}, label), h("div", { class: "input" },
        el = h("input", { inputmode: "decimal", placeholder: "0", value, "data-calc": name, oninput: () => update() }), h("span", { class: "unit" }, sym), stepper(h, el, label, sym, steps)));
      return [box, el];
    };
    const steps = (from) => () => ({ ...u.priceSteps(), start: from() });
    let moneyField, entryField, exitField;
    [moneyField, money] = field("Your money in this trade", "tUSD", start.money, () => ({ by: "10", dec: 6 }), "money");
    [entryField, entry] = field("Price when you open", "tUSD", start.price, steps(() => start.price), "entry");
    [exitField, exit] = field("Price when you close", "tUSD", "", steps(() => plain(entry.value) || start.price), "exit");
    // move puts the closing price a few percent from the opening price.
    const move = (pct) => h("button", { type: "button", onclick: () => {
      const from = entry.value ? u.parsePrice(entry.value) : 0n;
      if (from) exit.value = plain(u.price((from * BigInt(100 + pct)) / 100n));
      update();
    } }, `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`);
    const go = h("button", { class: "btn", type: "button", onclick: () => { box.close(); use(plan); } }, "Put it into the order");
    const box = modal(h("h2", {}, `${u.sym} futures calculator`),
      h("p", { class: "muted small" }, "See what a trade could bring before you order. Nothing is sent."),
      h("div", { class: "seg", role: "group", "aria-label": "Long or short" }, pick("Long (price up)", "buy", () => C.side === 1, () => { C.side = 1; }), pick("Short (price down)", "sell", () => C.side === 0, () => { C.side = 0; })),
      h("div", { class: "calc-grid" }, moneyField,
        h("div", { class: "field" }, h("span", { class: "label" }, "Leverage"), h("div", { class: "seg many", role: "group", "aria-label": "Leverage" }, levels.map((l) => pick(`${l}x`, "", () => C.lev === l, () => { C.lev = l; })))),
        entryField, exitField),
      h("div", { class: "seg many moves-seg", role: "group", "aria-label": "Move of the price" }, [-10, -5, -2, 2, 5, 10].map(move)),
      err = h("div", { class: "err" }), sum, warn,
      h("details", { class: "field mt" }, h("summary", {}, "How this is counted"),
        h("ul", { class: "small muted" },
          h("li", {}, `Fees are counted at ${fmt.pct(fee, den)} of the position's value each time, the most you pay. Orders that wait in the book pay less.`),
          h("li", {}, "Funding is not in the gain or loss, because its rate changes every hour. Below zero you pay it, above zero you get it."),
          h("li", {}, "The closing price counts only the money for this trade. More tUSD in your account moves it further away, and losses of other positions bring it nearer."),
          h("li", {}, "When the exchange closes a position it takes a penalty as well, and the price can be worse in a fast market."))),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Close"), go));
    update();
    setTimeout(() => { if (!document.activeElement?.matches("input")) (money.value ? exit : money).focus(); }, 30);
    api("api/op/v1/funding").then((list) => { funding = list.find((f) => f.market === m.id) || null; if (sum.isConnected) update(); }, () => { /* shown without it */ });
  };
}

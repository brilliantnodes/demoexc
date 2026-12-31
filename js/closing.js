// Closing positions: all of one or a part, now or at a price; turning one round; and closing every one.
import { fits } from "./margin.js";
import { mostLots, share, sizeBar } from "./sizebar.js";
import { stepper } from "./stepper.js";
import { marketOrder } from "./ticket.js";

const size = (p) => BigInt(Math.abs(p.pos));
const out = (p) => (p.pos > 0 ? 0 : 1); // the side that closes it
const word = (p) => (p.pos > 0 ? "long" : "short");

// closing builds the three out of what futures.js hands it. `now()` is the account's positions,
// `state(p)` the margin account p is in and the quotes, `done()` reads everything again and draws.
export function closing({ h, api, sure, modal, toast, placeOrder, market, now, state, done, fee, den }) {
  const bookOf = (id) => api(`api/op/v1/book/${id}`);
  const nobody = (side) => new Error(`No one is ${side === 1 ? "selling" : "buying"} right now. Try again in a moment.`);
  const still = (p) => { const x = now().find((y) => y.market === p.market && (y.pocket || 0) === (p.pocket || 0)); return x && x.pos > 0 === p.pos > 0 ? x : null; };

  // atOnce closes `qty` of p in the book as it is now.
  async function atOnce(p, qty, limit) {
    return placeOrder({ side: out(p), limit, qty, rest: false, market: true, fut: p.market, pocket: p.pocket, reduce: true });
  }

  function close(p) {
    const { u } = market(p.market), side = out(p), all = size(p);
    let qty = all, type = "market", book = null, box, amount, price, err, go, says, priceField;
    const plain = (t) => t.replace(/,/g, "");
    const read = () => {
      err.textContent = "";
      says.replaceChildren();
      go.disabled = true;
      qty = amount.value ? u.parseAmt(amount.value) : 0n;
      if (qty === null) { err.textContent = u.badAmount(); return null; }
      bar.at(all, qty);
      if (!qty) return null;
      if (qty > all) { err.textContent = `You have ${u.amt(all)} ${u.sym}.`; return null; }
      let limit;
      if (type === "market") {
        if (!book) return null;
        const o = marketOrder(book, side, qty);
        if (!o) { err.textContent = nobody(side).message; return null; }
        limit = o.limit;
        says.append(h("p", {}, `This ${side === 1 ? "buys" : "sells"} ${u.amt(qty)} ${u.sym} right away, at ${u.price(limit)} tUSD or better.`));
        if (o.filled < qty) says.append(h("p", { class: "muted small" }, `About ${u.amt(o.filled)} ${u.sym} can trade right now. The rest stays open.`));
      } else {
        limit = price.value ? u.parsePrice(price.value) : 0n;
        if (limit === null) { err.textContent = u.badPrice(); return null; }
        if (!limit) return null;
        says.append(h("p", {}, `This ${side === 1 ? "buys" : "sells"} ${u.amt(qty)} ${u.sym} at ${u.price(limit)} tUSD or better. What does not match right away waits in the book.`));
      }
      go.disabled = false;
      return { qty, limit };
    };
    const send = async () => {
      const o = read();
      if (!o) return;
      box.close();
      try {
        const x = still(p);
        if (!x) throw new Error("This position is no longer open.");
        const n = o.qty === all || o.qty > size(x) ? size(x) : o.qty; // all of it, also if it changed meanwhile
        toast(type === "market" ? await atOnce(p, n, o.limit) : await placeOrder({ side, limit: o.limit, qty: n, rest: true, fut: p.market, pocket: p.pocket, reduce: true }), "ok");
        await done();
      } catch (e) { toast(e.message, "bad"); }
    };
    const tab = (t, label) => h("button", { type: "button", class: type === t ? "on" : "", onclick: (e) => {
      type = t;
      for (const b of e.target.parentNode.children) b.classList.toggle("on", b === e.target);
      priceField.hidden = t !== "limit";
      read();
    } }, label);
    const bar = sizeBar(h, "Part to close", (pct) => { amount.value = plain(u.amt(share(all, pct))); read(); });
    box = modal(h("h2", {}, `Close your ${word(p)}?`),
      h("div", { class: "seg", role: "tablist" }, tab("market", "At the market price"), tab("limit", "At my price")),
      priceField = h("label", { class: "field", hidden: true }, h("span", {}, `Price per ${u.sym}`),
        h("div", { class: "input" }, price = h("input", { inputmode: "decimal", placeholder: "0", oninput: read }), h("span", { class: "unit" }, "tUSD"),
          stepper(h, price, "Price", "tUSD", () => ({ ...u.priceSteps(), start: plain(u.price(state(p).quotes.get(p.market).mark)) })))),
      h("label", { class: "field" }, h("span", {}, `How much of your ${u.amt(all)} ${u.sym}`),
        h("div", { class: "input" }, amount = h("input", { inputmode: "decimal", value: plain(u.amt(all)), oninput: read }), h("span", { class: "unit" }, u.sym), stepper(h, amount, "Amount", u.sym, u.amtSteps))),
      bar.el, says = h("div", {}), err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel"),
        go = h("button", { class: "btn", type: "button", disabled: true, onclick: send }, "Close position")));
    bar.at(all, all);
    bookOf(p.market).then((b) => { book = b; read(); }, (e) => { err.textContent = e.message; });
  }

  // reverse closes a position and opens one of the same size the other way, with one order.
  async function reverse(p) {
    const { u } = market(p.market), side = out(p), qty = 2n * size(p);
    try {
      const o = marketOrder(await bookOf(p.market), side, qty);
      if (!o) throw nobody(side);
      const { acct, quotes } = state(p);
      const at = (q) => ({ market: p.market, side, qty: q, price: o.limit, fee: fee(), den: den() });
      if (!fits(acct, quotes, at(qty))) {
        const most = mostLots(size(p), (q) => fits(acct, quotes, at(size(p) + q)));
        throw new Error(`You do not have enough free tUSD to turn it round.${most ? ` Close it, and a ${side === 1 ? "long" : "short"} of up to ${u.amt(most)} ${u.sym} can follow.` : ""}`);
      }
      const ok = await sure("reverse", `Turn your ${word(p)} into a ${side === 1 ? "long" : "short"}?`, [
        h("p", {}, `This ${side === 1 ? "buys" : "sells"} ${u.amt(qty)} ${u.sym} right away, at ${u.price(o.limit)} tUSD or better: the first half closes your ${word(p)}, the second opens a ${side === 1 ? "long" : "short"} of the same size.`),
        o.filled < qty ? h("p", { class: "note warn" }, `Only about ${u.amt(o.filled)} ${u.sym} can trade right now, so you would end with less than that${o.filled <= size(p) ? ", or with a part of what you have" : ""}.`) : null,
        h("p", { class: "muted small" }, `The stop-loss and take-profit of your ${word(p)} go with it. Set new ones afterwards.`)], { confirm: "Reverse" });
      if (!ok) return;
      const x = still(p);
      if (!x || size(x) !== size(p)) throw new Error("Your position has changed meanwhile. Look at it and try again.");
      toast(await placeOrder({ side, limit: o.limit, qty, rest: false, market: true, fut: p.market, pocket: p.pocket }), "ok");
      await done();
    } catch (e) { toast(e.message, "bad"); }
  }

  // closeAll closes every position at the market price, one after the other.
  async function closeAll() {
    const list = now();
    if (!list.length) return;
    const ok = await sure("closeAll", "Close all your positions?", [h("p", {}, "Each is closed right away against the best offers in the book, at most 1% from the best one:"),
      h("ul", {}, list.map((p) => { const { u } = market(p.market); return h("li", {}, `${word(p)} of ${u.amt(size(p))} ${u.sym}`); })),
      h("p", { class: "muted small" }, "What finds nobody at such a price stays open. Your other waiting orders stay in the book.")], { confirm: "Close all", danger: true });
    if (!ok) return;
    for (const p of list) {
      const { u } = market(p.market);
      try {
        const x = still(p);
        if (!x) continue;
        const o = marketOrder(await bookOf(p.market), out(x), size(x));
        if (!o) throw nobody(out(x));
        toast(await atOnce(x, size(x), o.limit), "ok");
      } catch (e) { toast(`Your ${word(p)} in ${u.sym} is still open. ${e.message}`, "bad"); }
    }
    await done();
  }

  return { close, reverse, closeAll };
}

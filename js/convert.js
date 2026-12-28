// The Convert page: ZCD into tUSD or back in one step, for someone who has never seen an order book
// (specs/order-tools.md). It is a market order: signed with a worst price, traded at once, and never left waiting. So
// what comes out is an estimate until it has traded, and the page says so.
import * as fmt from "./format.js";
import { mostLots } from "./sizebar.js";
import { marketOrder, worse } from "./ticket.js";

// quote works out what `amount` (drops of ZCD, or tUSD micro-units) turns into with the order book as it is now.
// side 0 gives ZCD, side 1 gives tUSD. null if nobody is on the other side.
//   lots, limit   the order: its amount, and the worst price it may trade at
//   pay, get      what goes and what comes, the fee counted
//   edge          the most to pay (side 1) or the least to get (side 0) if the price moves as far as the limit
//   short         the book has less than that within the worst price; the rest of the figures are for what it has
export function quote({ book, side, amount, lot, fee, den }) {
  const [f, d, l] = [BigInt(fee), BigInt(den), BigInt(lot)], cut = (v) => (v * f) / d;
  const all = marketOrder(book, side, 1n << 62n);
  if (!all) return null;
  let lots;
  if (side === 0) lots = min(amount / l, all.filled);
  else lots = mostLots(all.filled, (q) => { if (!q) return true; const { total } = marketOrder(book, 1, q); return total + cut(total) <= amount; });
  const short = side === 0 ? amount / l > all.filled : lots === all.filled && all.total + cut(all.total) + BigInt(all.limit) <= amount;
  if (!lots) return { lots, limit: all.limit, short, pay: 0n, get: 0n, fee: 0n, total: 0n, edge: 0n };
  const { total, limit } = marketOrder(book, side, lots), paid = cut(total), far = lots * limit;
  return { lots, limit, short, total, fee: paid, ...(side === 0 ? { pay: lots * l, get: total - paid, edge: far - cut(far) } : { pay: total + paid, get: lots * l, edge: far + cut(far) }) };
}
const min = (a, b) => (a < b ? a : b);

// result is what an order for `asked` lots came to: whether "all", "part" or "none" of it traded, how much, for how
// much, and the most its fee can be. The exchange rounds the fee of each fill down, and a discount makes it smaller.
export function result({ asked, fills, fee, den }) {
  const lots = fills.reduce((t, f) => t + BigInt(f.qty), 0n), total = fills.reduce((t, f) => t + BigInt(f.qty) * BigInt(f.price), 0n);
  return { state: !lots ? "none" : lots < BigInt(asked) ? "part" : "all", lots, total, fee: (total * BigInt(fee)) / BigInt(den) };
}

// convertPage builds the page out of what app.js hands it. rows() are the account's coins (holdings.js), least() is
// the smallest order the exchange takes, unlock() asks for the trading key, and place(order) signs the order, sends it
// and gives { fills, why }: what traded, and why the rest did not if the trader's own order was in the way.
export function convertPage({ h, S, coins, tusd, needAccount, rows, book, refreshBook, least, ask, modal, waiting, unlock, unopened, place, draw }) {
  const V = { side: 1, text: "" };
  const A = () => S.cfg.assets;
  const unitsOf = (asset, v) => fmt.fromUnits(v, coins()[asset].decimals), plain = (t) => t.replace(/,/g, "");
  const micro = (v) => tusd((v / 100n) * 100n), most = (v) => micro(v + 99n); // to four places, the most rounded up
  const work = (amount) => quote({ book: book(), side: V.side, amount, lot: A().spotLot || 1, fee: S.cfg.maxFee, den: S.cfg.fees.den });
  const priceOf = (q) => fmt.rawToPrice(q.total / q.lots, A());

  // report says in a window, until it is closed, whether the order was executed. A short message in the corner was
  // easy to miss, and the balance on the page follows only with the next batch.
  const MARKS = { all: ["ok", "✓", "Converted"], part: ["warn", "!", "Partly converted"], none: ["bad", "✕", "Not converted"], lost: ["warn", "?", "It is not known yet"] };
  const report = (state, ...body) => {
    const [kind, sign, title] = MARKS[state], done = h("button", { class: "btn", type: "button", onclick: () => box.close() }, state === "all" || state === "part" ? "Done" : "Close");
    const box = modal(h("div", { class: `mark ${kind}`, "aria-hidden": "true" }, sign), h("h2", { class: "center" }, title), h("div", { id: "convertResult", "data-state": state, role: "status" }, body), h("div", { class: "actions" }, done));
    done.focus();
  };
  const traded = (side, asked, { fills, why }) => {
    const r = result({ asked, fills, fee: S.cfg.maxFee, den: S.cfg.fees.den }), lot = BigInt(A().spotLot || 1), zcd = (n) => `${unitsOf(0, n * lot)} ZCD`;
    if (r.state === "none") return report("none", h("p", {}, "Your order was not executed. Nothing was taken from your account."),
      h("p", { class: "muted" }, why || "When it arrived, nobody was left within 1% of the best price. You can try again at the price now."));
    const row = (k, v) => [h("dt", {}, k), h("dd", {}, v)];
    report(r.state, h("p", {}, r.state === "all" ? "Your order was executed in full." : `Only a part of your order was executed: ${zcd(r.lots)} of ${zcd(asked)}. The rest stays in your account.`),
      r.state === "part" && why ? h("p", { class: "muted" }, why) : null,
      h("dl", { class: "kv" }, side === 1 ? [row("You got", h("b", {}, zcd(r.lots))), row("You paid at most", `${most(r.total + r.fee)} tUSD`)] : [row("You gave", zcd(r.lots)), row("You got at least", h("b", {}, `${micro(r.total - r.fee)} tUSD`))],
        row("Price", `1 ZCD = ${priceOf(r)} tUSD`), row("Fee, at most", `${most(r.fee)} tUSD`)),
      h("p", { class: "muted small" }, "Your balance shows it after the next batch."), h("p", { class: "muted small" }, "A trade is final once its batch is proven and settled on chain."));
  };
  const failed = (e) => (e.lost ? report("lost", h("p", {}, "The connection broke while your order was being sent, so it may or may not have been executed. Look at your balance after the next batch before you try again.")) :
    report("none", h("p", {}, "Your order was not executed. Nothing was taken from your account."), h("p", { class: "muted" }, e.message)));

  return () => {
    const from = V.side === 1 ? 1 : 0, to = 1 - from, give = coins()[from].symbol, take = coins()[to].symbol;
    const ready = S.account?.found && S.account.inTree && !S.account.lock?.own;
    const row = ready ? rows()?.[from] : null, free = row ? BigInt(row.free) : 0n;
    let amount, now = null;
    const out = h("output", { id: "convertGet" }, "0.00"), err = h("div", { class: "err" }), sum = h("dl", { class: "kv sum" });
    const line = (k, v) => sum.append(h("dt", {}, k), h("dd", {}, v));
    const put = (label, v) => h("button", { class: "btn-link", type: "button", onclick: () => { amount.value = plain(fmt.fromUnits(v, coins()[from].decimals, 0)); update(); } }, label);
    const useAll = () => (free ? put("Use all", free) : h("a", { href: "#/funds" }, "Deposit"));

    const update = () => {
      V.text = amount.value;
      now = null;
      err.replaceChildren();
      sum.replaceChildren();
      out.textContent = "0.00";
      go.disabled = true;
      const v = amount.value ? fmt.toUnits(amount.value, coins()[from].decimals) : 0n;
      if (v === null) { err.textContent = "Enter an amount."; return; }
      if (!v) return;
      const q = work(v);
      if (!q) { err.textContent = `No one is ${V.side === 1 ? "selling" : "buying"} right now.`; return; }
      now = q;
      if (q.short) {
        err.append(q.lots ? `Right now only about ${unitsOf(from, q.pay)} ${give} can be converted near the best price. ` : "Nothing can be converted right now.", q.lots ? put("Convert that much", q.pay) : "");
        return;
      }
      if (!q.lots) { err.textContent = `That is too little to convert. The smallest step is ${unitsOf(0, A().spotLot || 1)} ZCD.`; return; }
      out.textContent = to === 1 ? micro(q.get) : unitsOf(0, q.get);
      line("Price", `1 ZCD = ${priceOf(q)} tUSD`);
      line("Fee, included", `${micro(q.fee)} tUSD (${fmt.pct(S.cfg.maxFee, S.cfg.fees.den)})`);
      if (V.side === 1) line("You pay at most", `${most(q.edge)} tUSD`); else line("You receive at least", `${micro(q.edge)} tUSD`);
      if (V.side === 0 && q.pay < v) line("Stays in your account", `${unitsOf(0, v - q.pay)} ZCD`);
      if (q.total < BigInt(least())) { err.textContent = `That is too little to convert. It has to be worth at least ${micro(BigInt(least()))} tUSD.`; return; }
      if (ready && v > free) {
        err.textContent = `That is more than the ${give} you have free.`;
        return;
      }
      go.disabled = !ready;
    };

    const submit = async () => {
      const q = now, side = V.side;
      if (!q) return;
      const gets = side === 1 ? `${unitsOf(0, q.get)} ZCD` : `${micro(q.get)} tUSD`, gives = side === 1 ? `${micro(q.pay)} tUSD` : `${unitsOf(0, q.pay)} ZCD`;
      if (!(await ask(`Convert ${give} to ${take}?`, [
        h("dl", { class: "kv", id: "convertCheck" }, h("dt", {}, "You give, about"), h("dd", {}, gives), h("dt", {}, "You get, about"), h("dd", {}, h("b", {}, gets)),
          h("dt", {}, side === 1 ? "You pay at most" : "You receive at least"), h("dd", {}, `${side === 1 ? most(q.edge) : micro(q.edge)} tUSD`)),
        h("p", { class: "muted small" }, "This is an estimate, not a fixed price. Prices can move until your order arrives. What cannot trade within 1% of the best price stays as it is, in your account.")], { confirm: "Convert" }))) return;
      try { await unlock(); } catch (e) { unopened(e); return; }
      waiting("Converting…", "Your order is on its way to the exchange.");
      let tell, sent = false;
      try {
        await refreshBook();
        const best = (side === 1 ? book()?.asks : book()?.bids)?.[0];
        if (!best || worse(side, BigInt(best.price), q.limit)) throw new Error("The price just moved. Look at the new amounts and try again.");
        const t = await place({ side, limit: q.limit, qty: q.lots, rest: false, market: true });
        sent = t.fills.length > 0;
        tell = () => traded(side, q.lots, t);
      } catch (e) {
        sent = !!e.lost; // so that it is not sent a second time by a press
        tell = () => failed(e);
      }
      await refreshBook();
      if (sent) V.text = ""; // only now: prices that came in meanwhile have read the field again
      draw();
      tell(); // after the page behind it is drawn, so that the window keeps the focus
    };

    const go = h("button", { class: "btn btn-lg mt", type: "button", id: "convertGo", disabled: true, onclick: submit }, `Convert ${give} to ${take}`);
    const flip = () => {
      // What came out is what goes in the other way.
      const back = now?.lots && !now.short ? plain(fmt.fromUnits(V.side === 1 ? now.get : (now.get / 10000n) * 10000n, coins()[to].decimals, 0)) : "";
      V.side = 1 - V.side;
      V.text = back;
      draw();
    };
    const page = h("div", {},
      h("h1", {}, "Convert"),
      h("p", { class: "lead" }, "Turn tUSD into ZCD, or ZCD into tUSD, in one step."),
      needAccount(),
      S.account?.lock?.own ? h("div", { class: "note warn mt" }, "Your account is locked: spot trading is off. Withdrawals and exits still work.") : null,
      h("div", { class: "card mt convert", id: "convert" },
        h("label", { class: "field" }, h("span", {}, "You give"),
          h("div", { class: "input" }, amount = h("input", { inputmode: "decimal", placeholder: "0.00", value: V.text, id: "convertGive", autocomplete: "off", oninput: () => update() }), h("span", { class: "unit" }, give))),
        row ? h("p", { class: "hint" }, `You have ${S.veil(unitsOf(from, free))} ${give} free. `, useAll()) : null,
        h("div", { class: "flip" }, h("button", { type: "button", class: "tool", id: "convertFlip", title: "The other way round", "aria-label": "The other way round", onclick: flip }, "⇅")),
        h("div", { class: "field" }, h("span", { class: "label" }, "You get, about"), h("div", { class: "input" }, out, h("span", { class: "unit" }, take))),
        err, sum, go,
        h("p", { class: "hint" }, "It trades at once against the orders of other traders. To choose your own price, use ", h("a", { href: "#/trade" }, "Trade"), ".")));
    S.refreshTicket = update;
    update();
    return page;
  };
}

// The page Trade quality (specs/trade-quality.md): for each of the trader's orders, how close its price came to the fair
// price when the order arrived, what the difference is made of, and which of the figures anybody can check.
import { fromUnits, when } from "./format.js";
import { placeOf } from "./isolated.js";
import { judge, seenBy, share, total, verdict } from "./quality.js";

const SHOWN = 15; // orders before "Show more"
const PERIODS = [[7, "7 days"], [30, "30 days"], [0, "All"]];
const HOW = { once: "At once", waited: "Waited in the book", both: "At once, and the rest later", stop: "Stop order" };

const exact = (ms) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" });

// qualityPage builds the page out of what app.js hands it. `sent` is this browser's list of orders, `clock` the time now.
export function qualityPage({ h, S, api, tusd, needAccount, sent, clock, draw }) {
  const V = { of: null, got: null, failed: false, days: 30, rows: SHOWN, open: null };

  async function refresh() {
    if (!S.box || !S.account?.found) return;
    const { x, y } = S.box;
    if (V.of !== x) Object.assign(V, { of: x, got: null, rows: SHOWN, open: null });
    try {
      const got = await api(`api/quality?x=${x}&y=${y}`);
      if (V.of === x) { V.got = got && { ...got, orders: judge(got.trades, S.cfg, got.priceOf) }; V.failed = false; }
    } catch { if (V.of === x) V.failed = true; } // and what the page last knew stays
  }
  const got = () => (S.account?.found && V.of === S.box?.x ? V.got : null);
  const chain = () => S.cfg.mode === "live"; // else there is no blockchain on which anything could be looked up

  const tone = (x) => { const n = share(x); return n > 0n ? "loss" : n < 0n ? "gain" : ""; };
  // cents leaves out what is less than a cent once there is a dollar of it.
  const cents = (v) => { const n = v < 0n ? -v : v; return `${S.veil(tusd(n >= 1_000_000n ? (n / 10_000n) * 10_000n : n))} tUSD`; };
  const money = (cost) => (cost > 0n ? `cost you ${cents(cost)}` : cost < 0n ? `saved you ${cents(cost)}` : "no difference");

  function tiles(orders) {
    const tile = (id, label, x, none, note) => h("div", { class: "tile", id }, h("div", { class: "label" }, label),
      h("div", { class: `value ${x ? tone(x) : ""}` }, x ? verdict(x) : "–"), h("div", { class: "sub" }, x ? money(x.cost) : none), x && note ? h("div", { class: "sub" }, note) : null);
    const once = total(orders.filter((o) => o.how === "once"), "fair"), waited = total(orders.filter((o) => o.how === "waited"), "fair");
    return h("div", { class: "grid g4 mb", id: "qualityTiles" },
      tile("q-fair", "All against the fair price", total(orders, "fair"), "no trades to compare"),
      tile("q-once", "Orders that traded at once", once, "none in this time", "taking an offer costs half the gap at least"),
      tile("q-waited", "Orders that waited", waited, "none in this time", "waiting can earn the gap"),
      tile("q-signed", "All against the signed price", total(orders, "signed"), "no signed price"));
  }

  const price = (v) => (v === null || v === undefined ? "–" : tusd(v));

  function row(o) {
    const open = V.open === o.seq, x = o.fair;
    return [h("tr", { class: open ? "order open" : "order" },
      h("td", { class: "small at" }, when(Math.floor(o.at / 1000))),
      h("td", { class: "what" }, h("span", { class: `tag ${o.buy ? "buy" : "sell"}` }, o.buy ? "Buy" : "Sell"), h("span", { class: "nowrap" }, ` ${o.name}`), h("div", { class: "muted small" }, HOW[o.how]), o.acct && placeOf(o.acct) > 0 ? h("div", { class: "muted small" }, "Isolated") : null),
      h("td", { class: "num amt" }, `${S.veil(fromUnits(o.qty, o.dec))} ${o.sym}`),
      h("td", { class: "num fair" }, price(x?.price)), h("td", { class: "num paid" }, price(o.price)),
      h("td", { class: `num diff ${x ? tone(x) : ""}` }, x ? [h("b", {}, verdict(x)), h("div", { class: "small" }, money(x.cost))] : "–"),
      h("td", { class: "act" }, h("button", { class: "btn-link small", type: "button", "aria-expanded": String(open), onclick: () => { V.open = open ? null : o.seq; draw(true); } }, open ? "Close" : "Details"))),
    open ? h("tr", { class: "more" }, h("td", { colspan: "7" }, details(o))) : null];
  }

  // details lists every figure of an order with who vouches for it.
  function details(o) {
    const many = o.batches.length > 1, batches = o.batches.map((n) => `#${n}`).join(", ");
    const check = chain() ? h("span", { class: "pill ok" }, "You can check it") : h("span", { class: "pill grey" }, "Our word here"), ours = h("span", { class: "pill warn" }, "Our word");
    const line = (what, value, mark, why) => h("tr", {}, h("td", {}, what), h("td", { class: "num" }, value), h("td", {}, mark, h("div", { class: "muted small" }, why)));
    const seen = seenBy(sent(), o, S.cfg), x = o.fair, stop = o.how === "stop";
    const offers = (b) => `${price(b.bid)} / ${price(b.ask)}`;
    const parts = x && o.how === "once" && x.gap >= 0n;
    return h("div", { id: "qualityDetails" },
      h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Figure"), h("th", { class: "num" }, "Value"), h("th", {}, "Where it comes from")),
        line("Your price", `${price(o.price)} tUSD`, check.cloneNode(true), many ? `It traded in batches ${batches}, and this is the average. The change of your account in each is public: the amount, and the price and the fee in one sum.` :
          `The change of your account in batch ${batches} is public: the amount, and the price and the fee in one sum. Several trades in one batch add up in it too.`),
        line("Your limit", `${price(o.limit)} tUSD`, check.cloneNode(true), "You signed it. The proof does not let an order trade at a worse price."),
        line("The fee", `${S.veil(tusd(o.fee))} tUSD`, check.cloneNode(true), "It is in the same sum, and the proof lets nobody charge more than you signed. It is not in the difference above."),
        line("The signed price", o.signed ? `${price(o.signed.price)} tUSD` : "–", check.cloneNode(true), "The price signers sign it, the proof checks their signatures, and it is published with the batch."),
        line(stop ? "Its trigger was reached" : "It arrived", exact(o.at), ours.cloneNode(true), stop ? "It is the time of the signed prices that reached it." : seen ? `Your browser sent it with offers it had read by ${exact(seen.at)}.` : "The exchange noted it."),
        line("Best offers to buy and sell then", o.met ? (x ? offers(x) : "–") : "–", ours.cloneNode(true),
          !o.met ? "The order is older than this record." : !x ? "One side of the book was empty, so there was no fair price." :
            stop || !seen ? "The exchange noted them just before the order." : seen.same ? "Your browser saw the same offers when it sent the order." : `Your browser saw ${offers(seen)} when it sent the order. Offers change all the time, so a small difference is normal.`),
        x ? line("Fair price then", `${price(x.price)} tUSD`, ours.cloneNode(true), "It is the middle between those two offers.") : null)),
      parts ? h("dl", { class: "kv mt" },
        h("dt", {}, "Half the gap between the best offers"), h("dd", {}, signed(x.gap)),
        h("dt", {}, "The rest: the size of your order, or offers that changed"), h("dd", {}, signed(x.cost - x.gap)),
        h("dt", {}, h("b", {}, "Difference from the fair price")), h("dd", {}, h("b", {}, signed(x.cost)))) : null);
  }
  const signed = (v) => `${S.veil(`${v > 0n ? "+" : ""}${tusd(v)}`)} tUSD`;

  function listCard(g, orders) {
    return h("div", { class: "card", id: "qualityList" }, h("h2", {}, "Your orders"),
      orders.length ? h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Arrived"), h("th", {}, "Order"), ["Amount", "Fair price then", "Your price", "Difference"].map((t) => h("th", { class: "num" }, t)), h("th", {})),
        orders.slice(0, V.rows).map(row))) :
        h("div", { class: "empty" }, V.failed && !g ? "The report cannot be read right now. This page keeps trying." : !g ? "Loading…" : g.orders.length ? "No trades in this time." : "Your trades show here once their batch is settled."),
      orders.length > V.rows ? h("button", { class: "btn btn-ghost mt", type: "button", onclick: () => { V.rows += 2 * SHOWN; draw(true); } }, "Show more") : null,
      orders.length ? h("p", { class: "hint" }, "Prices in tUSD. The difference is before the fee. Positions that the exchange closed are not in the list, because no order of yours arrived.") : null,
      g?.more ? h("p", { class: "hint" }, "Only your latest trades are here. Your full history is on the page Wallet.") : null,
      g?.since ? h("p", { class: "hint", id: "qualitySince" }, `The record starts on ${when(g.since)}. Trades before that are not in the list.`) : null);
  }

  function trustCard() {
    return h("div", { class: "card mt", id: "qualityTrust" }, h("h2", {}, "What you can check, and what rests on our word"),
      chain() ? null : h("div", { class: "note info" }, "This demo has no blockchain, and its prices are made up, so nothing here can be looked up. On an exchange built with this software, it would be as follows."),
      h("div", { class: "grid g2" },
        h("div", {}, h("h3", {}, "You can check"), h("ul", {},
          h("li", {}, "What you traded and paid: the change of your account in each batch is public."),
          h("li", {}, "That no order traded at a worse price than its limit. The proof makes sure of it."),
          h("li", {}, "The signed price. It comes from the prices on other exchanges, not from the book here."))),
        h("div", {}, h("h3", {}, "Our word"), h("ul", {},
          h("li", {}, "When your order arrived."),
          h("li", {}, "The best offers in the book at that moment, and so the fair price."),
          h("li", {}, "Whether an order traded at once or waited.")))),
      h("p", { class: "hint" }, "That is why the signed price stands beside the fair price: if the two tell very different stories, ask us why. For an order sent from this browser, the details also show the offers that your browser saw."));
  }

  const howCard = () => h("div", { class: "card mt", id: "qualityHow" }, h("h2", {}, "How it is worked out"), h("ul", {},
    h("li", {}, "The fair price is the middle between the best offer to buy and the best offer to sell, just before your order arrived. Your own offers count too."),
    h("li", {}, "For a stop order, it is the middle at the moment its trigger was reached."),
    h("li", {}, "If one side of the book was empty, there is no fair price, and the order is left out of the totals."),
    h("li", {}, "The totals weigh each order by its value, so a large order counts more than a small one."),
    h("li", {}, "The signed price is that of the batch in which the order traded. For an order that waited long, it says little about the moment it arrived.")),
    h("p", { class: "hint" }, "A good result in the past does not promise the same for your next order."));

  function view() {
    const stop = needAccount(), g = got(), from = V.days ? clock() - V.days * 86_400 : 0;
    const orders = (g?.orders || []).filter((o) => o.last >= from);
    return h("div", { id: "quality" }, h("h1", {}, "Trade quality"),
      h("p", { class: "lead" }, "How close your prices came to the fair price at the moment each order arrived."),
      stop ? h("div", { class: "mb" }, stop) : [
        h("div", { class: "quality-top mb" }, h("div", { class: "seg small-seg", role: "group", "aria-label": "Period" },
          PERIODS.map(([d, t]) => h("button", { type: "button", class: V.days === d ? "on" : "", "aria-pressed": String(V.days === d), onclick: () => { V.days = d; V.rows = SHOWN; draw(true); } }, t)))),
        g ? tiles(orders) : null, listCard(g, orders)],
      trustCard(), howCard());
  }

  return { view, refresh };
}

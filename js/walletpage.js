// The wallet page: every coin the account holds, its open positions, profit and loss, and every deposit and
// withdrawal with its status.
import { checkCard } from "./checkpage.js";
import * as fmt from "./format.js";
import { holdings, mid, movements, status } from "./holdings.js";
import { valueGraph } from "./valuegraph.js";
import { walletGains } from "./walletgains.js";

const SHOWN = 20; // rows of the list before "Show more"

// walletPage builds the page out of what app.js hands it.
export function walletPage({ h, S, assets, worthOf, tusd, needAccount, money, currency, orders, rates, sent, draw, api, toast, futures, ownCard }) {
  const V = { show: "all", rows: SHOWN };
  const gains = walletGains({ h, S, api, tusd, toast, futures, sent, price: (market) => (market ? worthOf(market) : mid(S.book)), draw, currency });
  const assetOf = (asset) => assets().find((c) => c.asset === asset) || { asset, symbol: `coin ${asset - 1}`, decimals: 0 };
  const amount = (asset, v) => S.veil(fmt.fromUnits(v, assetOf(asset).decimals));
  const cents = (v) => S.veil(tusd((v / 10000n) * 10000n)); // whole cents
  const about = (v) => { const t = v === null ? null : currency.show(v); return t && S.veil(t); }; // in the reader's own currency
  const graph = valueGraph({ h, S, api, tusd, currency, futures, worthOf, holdings: () => rowsNow(), moves: () => (S.moves?.index === S.account?.index ? S.moves : null) });
  const rowsNow = () => holdings(S.account, orders(), money(), rates(), mid(S.book), assets().filter((c) => c.market).map((c) => ({ ...c, price: worthOf(c.market) })));

  // coinSelect is the drop-down menu for a coin; `note(asset)` is what each entry says beside its name.
  function coinSelect(name, asset, note, pick) {
    const s = h("select", { class: "coin", "aria-label": name, "data-coin": name,
      onchange: () => pick(Number(s.value)),
      // While the menu may be open the page does not draw itself again (app.js tick).
      onmousedown: () => { s.dataset.open = "1"; },
      onkeydown: (e) => { if (e.key === "Escape") delete s.dataset.open; else if (e.key !== "Tab") s.dataset.open = "1"; },
      onblur: () => { delete s.dataset.open; } }, assets().map((c) => h("option", { value: String(c.asset), selected: c.asset === asset }, [c.symbol, note(c.asset)].filter(Boolean).join(" · "))));
    return s;
  }

  const go = (asset, what) => () => {
    S[what === "deposit" ? "depositAsset" : "withdrawAsset"] = asset;
    location.hash = "#/funds";
  };

  function holdingsCard(rows, open) {
    const cell = (asset, v) => h("td", { class: "num" }, v ? amount(asset, v) : "–");
    return h("div", { class: "card mt", id: "holdings" }, h("h2", {}, "Your coins"),
      h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Coin"), ["Total", "Available", "In open orders", "Backing futures", "Worth (tUSD)"].map((t) => h("th", { class: "num" }, t)), h("th", {})),
        rows.map((r) => h("tr", { "data-coin-row": assetOf(r.asset).symbol },
          h("td", {}, h("span", { class: `coin-dot c${Math.min(r.asset, 2)}`, "aria-hidden": "true" }, assetOf(r.asset).symbol[0].toUpperCase()), h("b", {}, assetOf(r.asset).symbol)),
          h("td", { class: "num" }, h("b", {}, amount(r.asset, r.total)), r.arriving ? h("div", { class: "muted small" }, `${amount(r.asset, r.arriving)} arriving`) : null),
          h("td", { class: "num" }, amount(r.asset, r.free)), cell(r.asset, r.orders), cell(r.asset, r.futures),
          h("td", { class: "num" }, r.worth === null ? "no price" : cents(r.worth), about(r.worth) ? h("div", { class: "muted small", translate: "no" }, about(r.worth)) : null),
          h("td", { class: "num" }, h("div", { class: "row-btns" },
            h("button", { class: "btn-link", type: "button", disabled: !open, onclick: go(r.asset, "deposit") }, "Deposit"),
            h("button", { class: "btn-link", type: "button", disabled: !open, onclick: go(r.asset, "withdraw") }, "Withdraw"))))))),
      ownCard() ? null : h("p", { class: "hint" }, S.account.wallet ?
        `Outside your demo account, your made-up wallet holds ${amount(0, S.account.wallet.base)} ZCD and ${amount(1, S.account.wallet.quote)} tUSD.${(S.account.walletCoins || []).filter((c) => c.lots).map((c) => ` It also holds ${amount(1 + c.market, c.lots)} ${assetOf(1 + c.market).symbol}.`).join("")}` :
        "This is what you hold on the exchange. The page cannot see your own wallet: open your Zycord wallet for what it holds."));
  }

  // movesCard is the list, whole on the wallet page and the last `few` elsewhere.
  function movesCard(few = 0) {
    const all = S.account?.found ? movements(S.moves?.index === S.account.index ? S.moves.moves : null, sent()) : [];
    const kind = V.show;
    const list = few ? all : all.filter((m) => kind === "all" || (kind === "deposit") === (m.kind === "deposit"));
    const n = few || V.rows;
    const seg = (id, label) => h("button", { type: "button", class: kind === id ? "on" : "", "aria-pressed": String(kind === id), onclick: () => { V.show = id; V.rows = SHOWN; draw(true); } }, label);
    const tr = (m) => {
      const { result, note, tone } = status(m, fmt.when);
      return [h("tr", {},
        h("td", { class: "small" }, m.at ? fmt.when(m.at) : "–"),
        h("td", {}, { deposit: "Deposit", exit: "Exit" }[m.kind] || "Withdrawal"),
        h("td", {}, assetOf(m.asset).symbol),
        h("td", { class: "num" }, `${m.kind === "deposit" ? "+" : "−"}${amount(m.asset, m.amount)}`),
        h("td", {}, h("span", { class: `pill ${tone}` }, result))),
      note ? h("tr", { class: "stops" }, h("td", { colspan: 5 }, h("div", { class: `note ${tone === "bad" ? "bad" : "warn"}` }, note))) : null];
    };
    return h("div", { class: "card mt", id: "moves" },
      h("div", { class: "card-head" }, h("h2", {}, few ? "Latest deposits and withdrawals" : "Deposits and withdrawals"),
        few ? h("a", { href: "#/wallet" }, "See all") : h("div", { class: "seg small-seg" }, seg("all", "All"), seg("deposit", "Deposits"), seg("withdrawal", "Withdrawals"))),
      list.length ? h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Time"), h("th", {}, "Type"), h("th", {}, "Coin"), h("th", { class: "num" }, "Amount"), h("th", {}, "Status")),
        list.slice(0, n).flatMap(tr))) :
        h("div", { class: "empty" }, all.length ? "None of this kind yet." : "Your deposits and withdrawals show here."),
      !few && list.length > n ? h("button", { class: "btn btn-ghost mt", type: "button", onclick: () => { V.rows += SHOWN; draw(true); } }, "Show more") : null,
      S.account?.found && S.moves && !S.moves.complete ? h("p", { class: "hint" }, "Still reading older blocks, so this list may not be complete yet.") : null);
  }

  function view() {
    const stop = needAccount();
    const found = S.account?.found;
    const head = [h("h1", {}, "Wallet"), h("p", { class: "lead" }, "Everything you hold in this demo, what you gained or lost, and every deposit and withdrawal with its status."), stop];
    if (!found) return h("div", {}, head, checkCard(h), ownCard() ? h("div", { class: "mt" }, ownCard()) : null);
    const rows = rowsNow();
    const priced = rows.every((r) => r.worth !== null), more = rows.some((r) => r.asset > 1 && r.total);
    const worth = (f) => rows.reduce((t, r) => t + (r.worth === null || r.total === 0n ? 0n : (r.worth * f(r)) / r.total), 0n);
    const tile = (label, v, sub) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, `${cents(v)} tUSD`), about(v) ? h("div", { class: "sub also", translate: "no" }, about(v)) : null, h("div", { class: "sub" }, sub));
    return h("div", {}, head,
      h("div", { class: "grid g3 mt", id: "worth" },
        tile("Total worth", worth((r) => r.total), priced ? (more ? "coins counted at their current market prices" : "ZCD counted at the current market price") : more ? "without the coins that nobody quotes a price for now" : "without ZCD: nobody quotes a price now"),
        tile("Available", worth((r) => r.free), "to trade or withdraw"),
        tile("In use", worth((r) => r.orders + r.futures), "in open orders and backing futures")),
      currency.about() ? h("p", { class: "hint", id: "rateNote" }, h("span", {}, currency.about()), " ", h("a", { href: "#/settings" }, "Settings")) : null,
      checkCard(h),
      holdingsCard(rows, !stop),
      ownCard() ? h("div", { class: "mt" }, ownCard()) : null,
      S.cfg.futures?.length ? h("div", { class: "mt" }, futures.positions()) : null,
      stop ? null : graph.view(),
      gains.gainsCard(),
      gains.tradesCard(),
      movesCard(),
      gains.downloadCard());
  }

  return { view, movesCard, coinSelect, rows: rowsNow, refreshGains: gains.refresh };
}

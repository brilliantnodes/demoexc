// The wallet page's second half: open positions, profit and loss, the account's trades, and the file with all of it
// for a chosen period.
import { assetsOf } from "./coins.js";
import * as fmt from "./format.js";
import { paidInAll } from "./funding.js";
import { movements } from "./holdings.js";
import { dateText, movesSheet, period, trade, tradesSheet } from "./report.js";
import { workbook } from "./xlsx.js";

const SHOWN = 10;       // trades before "Show more"
const MOST = 500_000;   // trades in one file: Excel takes a million rows
const FOREVER = 2 ** 50;

// walletGains builds the cards out of what app.js hands it. `price(market)` is what a lot of a coin counts as now (0: ZCD),
// or null.
export function walletGains({ h, S, api, tusd, toast, futures, sent, price, draw, currency }) {
  const today = new Date();
  const V = { rows: SHOWN, what: "both", to: dateText(today), from: dateText(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)), busy: false };
  const cents = (v) => tusd((v / 10000n) * 10000n);
  const signed = (v) => `${S.veil(`${v > 0n ? "+" : ""}${cents(v)}`)} tUSD`;
  const about = (v) => { const t = v === null ? null : currency.show(v, { sign: true }); return t && S.veil(t); };
  const tone = (v) => (v < 0n ? "loss" : v > 0n ? "gain" : "");
  const key = () => `x=${S.box.x}&y=${S.box.y}`;
  const markets = () => S.cfg.futures || [];
  const coins = () => S.cfg.coins || [];
  const words = (t) => trade(t, S.cfg.assets, markets(), coins());

  async function refresh() {
    if (!S.box || !S.account?.found) return;
    const { index } = S.account;
    try { S.pnl = { ...await api(`api/pnl?${key()}`), index }; } catch { /* keep the last */ }
  }
  const pnl = () => (S.pnl?.index === S.account?.index ? S.pnl : null);

  // bought is the ZCD (or another coin) bought here: what it cost and what it is worth now, null without any.
  function bought(market = 0) {
    const b = market ? pnl()?.coins?.[market] : pnl()?.bought, p = price(market);
    if (!b?.pos) return null;
    const row = words({ market, buy: true, qty: b.pos, quote: b.cost, fee: b.fee });
    return { ...row, gain: p === null ? null : p * BigInt(b.pos) - row.value };
  }

  function gainsCard() {
    const p = pnl();
    const open = (futures.positionsNow() || []).filter((x) => x.entry).reduce((t, x) => t + BigInt(x.pnl), 0n);
    const index = (m) => futures.marketsNow()?.find((x) => x.id === m)?.fund ?? null;
    const funding = p ? -paidInAll(p, index) : null; // above 0: received
    const b = bought(), zcd = S.cfg.assets.base.symbol, more = coins().map((c) => [c, bought(c.id)]).filter(([, x]) => x);
    const held = (x, sym) => `${S.veil(fmt.fromUnits(x.qty, x.dec))} ${sym}, bought at ${tusd(x.price)} on average`;
    const tile = (id, label, v, sub) => h("div", { class: "tile", id }, h("div", { class: "label" }, label), h("div", { class: `value ${v === null ? "" : tone(v)}` }, v === null ? "–" : signed(v)), about(v) ? h("div", { class: "sub also", translate: "no" }, about(v)) : null, h("div", { class: "sub" }, sub));
    return h("div", { class: "card mt", id: "gains" }, h("h2", {}, "Profit and loss"),
      h("div", { class: "grid tiles" },
        tile("gain-all", "All together", p ? open + BigInt(p.gain) + (b?.gain ?? 0n) + more.reduce((t, [, x]) => t + (x.gain ?? 0n), 0n) + funding : null, "open and closed"),
        markets().length ? tile("gain-open", "Open positions", open, "futures, at the price now") : null,
        tile("gain-closed", "Closed trades", p ? BigInt(p.gain) : null, "after fees"),
        markets().length ? tile("gain-funding", "Funding", funding, "of all your futures positions") : null,
        tile("gain-coins", `${zcd} bought here`, b ? b.gain : p ? 0n : null, b ? held(b, zcd) : "none held now"),
        more.map(([c, x]) => tile(`gain-coin-${c.id}`, `${c.symbol} bought here`, x.gain, held(x, c.symbol)))),
      h("p", { class: "hint" }, coins().length ? "Coins that you deposited have no purchase price here, so they count only in your total worth. What is still open does not include the fee you paid to open it; that comes off when it closes." : `${zcd} that you deposited has no purchase price here, so it counts only in your total worth. What is still open does not include the fee you paid to open it; that comes off when it closes.`,
        markets().length ? " Funding is what longs and shorts pay each other; above zero you received it." : "",
        p?.since ? ` Trades are counted from ${fmt.when(p.since)}.` : ""));
  }

  function tradesCard() {
    const list = (pnl()?.trades || []).map(words);
    return h("div", { class: "card mt", id: "mytrades" }, h("h2", {}, "Your trades"),
      list.length ? h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Time"), h("th", {}, "What"), ["Amount", "Price", "Fee (tUSD)", "Gain or loss"].map((t) => h("th", { class: "num" }, t))),
        list.slice(0, V.rows).map((t) => h("tr", {},
          h("td", { class: "small" }, fmt.when(t.at)),
          h("td", {}, h("span", { class: `tag ${t.buy ? "buy" : "sell"}` }, t.side), ` ${t.market}`, t.kind === "Your order" ? null : h("div", { class: "muted small" }, t.kind), t.isolated ? h("div", { class: "muted small" }, "Isolated") : null),
          h("td", { class: "num" }, `${S.veil(fmt.fromUnits(t.qty, t.dec))} ${t.sym}`), h("td", { class: "num" }, tusd(t.price)), h("td", { class: "num" }, S.veil(tusd(t.fee))),
          h("td", { class: `num ${t.gain === null ? "" : tone(t.gain)}` }, t.gain === null ? "–" : signed(t.gain)))))) :
        h("div", { class: "empty" }, "Your trades show here once their batch is settled."),
      list.length > V.rows ? h("button", { class: "btn btn-ghost mt", type: "button", onclick: () => { V.rows += 2 * SHOWN; draw(true); } }, "Show more") : null,
      list.length ? h("p", { class: "hint" }, "Trades of one batch in the same market are one line, at their average price. The gain or loss is after the fees of buying and selling.") : null,
      list.length ? h("p", { class: "hint" }, h("a", { href: "#/quality" }, "How good were your prices?")) : null);
  }

  // allTrades reads the period's trades, part by part.
  async function allTrades({ from, to }) {
    const out = [];
    for (let since = 0; ;) {
      const p = await api(`api/trades?${key()}&from=${from}&to=${to}`);
      since = p.since;
      for (const t of p.trades) out.push(words(t));
      if (!p.more) return { rows: out, since };
      if (out.length > MOST) throw new Error("There are too many trades in this period for one file. Choose a shorter one.");
      from = p.trades.at(-1).time + 1;
    }
  }

  async function download() {
    const when = period(V.from, V.to);
    if (!when) { toast("Choose a start date and an end date, the start first.", "bad"); return; }
    V.busy = true;
    draw(true);
    try {
      const day = (unix) => new Date(unix * 1000).toLocaleDateString("en-GB", { dateStyle: "medium" });
      const about = [`${S.cfg.mode === "sandbox" ? "Zycord software demo, made-up tokens and prices, not an exchange" : "Zycord exchange"}, account ${S.account.index}`,
        `From ${day(when.from)} to ${day(when.to)}, times of ${Intl.DateTimeFormat().resolvedOptions().timeZone || "this computer"}`];
      const sheets = [];
      if (V.what !== "moves") {
        const { rows, since } = await allTrades(when);
        const notes = ["Trades of one batch in the same market are one line, at their average price. Funding payments of futures are not included: the page Tax records has them."];
        if (since > when.from) notes.push(`Trades are counted from ${fmt.when(since)}.`);
        sheets.push(tradesSheet(rows, S.cfg.assets, [...about, ...notes]));
      }
      if (V.what !== "trades") {
        // Up to now, not to the end of the period: a withdrawal sent before that and paid after it is listed once.
        const m = await api(`api/moves?${key()}&from=${when.from}&to=${FOREVER}`);
        const rows = movements(m.moves, sent()).filter((r) => r.at >= when.from && r.at <= when.to).reverse();
        const notes = m.complete ? [] : ["The exchange is still reading older blocks, so this list may not be complete. Download it again later."];
        if (m.cut) notes.push("There are older deposits and withdrawals than this list goes back.");
        sheets.push(movesSheet(rows, assetsOf(S.cfg), [...about, ...notes], fmt.when));
      }
      const url = URL.createObjectURL(new Blob([workbook(sheets)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = h("a", { href: url, download: `zycord-demo-${V.from}-to-${V.to}.xlsx` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast("The file is in your downloads. It opens in Excel.", "ok");
    } catch (e) { toast(e.message, "bad"); }
    V.busy = false;
    draw(true);
  }

  function downloadCard() {
    const now = new Date(), y = now.getFullYear(), m = now.getMonth();
    const quick = [["This month", new Date(y, m, 1), now], ["Last month", new Date(y, m - 1, 1), new Date(y, m, 0)], ["This year", new Date(y, 0, 1), now], ["Last year", new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)]];
    const date = (id, label) => h("label", { class: "field" }, h("span", { "data-say": id === "to" ? "To this date" : "From this date" }, label), h("input", { type: "date", id: `dl-${id}`, value: V[id], max: dateText(now), onchange: (e) => { V[id] = e.target.value; } }));
    const what = h("select", { id: "dl-what", onchange: () => { V.what = what.value; delete what.dataset.open; }, onmousedown: () => { what.dataset.open = "1"; }, onblur: () => { delete what.dataset.open; } },
      [["both", "Trades, deposits and withdrawals"], ["trades", "Trades only"], ["moves", "Deposits and withdrawals only"]].map(([v, t]) => h("option", { value: v, selected: v === V.what }, t)));
    return h("div", { class: "card mt", id: "download" }, h("h2", {}, "Download your history"),
      h("p", { class: "muted small" }, "Choose a period and get everything in one file that opens in Excel. For a tax authority or an accountant, ", h("a", { href: "#/tax" }, "Tax records"), " has funding payments and proofs too."),
      h("div", { class: "dl-row" }, date("from", "From"), date("to", "To"), h("label", { class: "field" }, h("span", {}, "What"), what),
        h("button", { class: "btn", type: "button", id: "dl-go", disabled: V.busy, onclick: download }, V.busy ? "Preparing…" : "Download")),
      h("div", { class: "row-btns dl-quick" }, quick.map(([label, a, b]) => h("button", { class: "btn-link small", type: "button", onclick: () => { V.from = dateText(a); V.to = dateText(b); draw(true); } }, label))));
  }

  return { refresh, gainsCard, tradesCard, downloadCard };
}

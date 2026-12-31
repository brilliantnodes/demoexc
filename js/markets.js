// The line above the chart (which market, open interest, funding) and the list of all markets with its search,
// favourites and price alerts. Everything it shows is public.
import { change, short } from "./chart.js";
import { isCoin } from "./coins.js";
import { fundingDialog, hourly, rate, who, yearly } from "./funding.js";
import { daysPath, dayWords } from "./settings.js";
import { stepper } from "./stepper.js";

const FRESH = 8000; // milliseconds between two looks, unless a price alert waits
const TABS = [["all", "All"], ["stars", "Favourites"], ["spot", "Coins"], ["futures", "Futures"]];

// find keeps the rows that a search and a tab ask for. A row has name, words, spot and star.
export function find(rows, text, tab) {
  const want = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => (tab === "all" || (tab === "stars" ? r.star : (tab === "spot") === r.spot)) && want.every((w) => r.words.includes(w)));
}

// order sorts by a column, rows without a value last. The same column again turns it round.
export function order(rows, by, down) {
  const v = (r) => r[by];
  return rows.toSorted((a, b) => {
    const x = v(a), y = v(b);
    if (x === null || y === null) return (x === null) - (y === null);
    return (typeof x === "string" ? x.localeCompare(y) : x < y ? -1 : x > y ? 1 : 0) * (down ? -1 : 1);
  });
}

// marketInfo is built out of what app.js hands it: unitOf(market) says how a market's prices read (0 is ZCD),
// futures is futures.js, and pick(market) goes to one.
export function marketInfo({ h, S, api, modal, toast, tusd, unitOf, futures, pick, prefs, alerts, phone }) {
  const I = { days: [], words: dayWords(), funding: [], at: 0, tab: "all", text: "", by: "volume", down: true, open: false };
  const showFunding = fundingDialog({ h, api, modal, toast });
  const list = () => S.cfg.futures || [], coins = () => S.cfg.coins || [];
  const spot = (m) => !m || isCoin(S.cfg, m);
  const line = (m) => futures.marketsNow()?.find((x) => x.id === m) || null;
  const dayOf = (m) => I.days.find((d) => d.market === m) || null;
  const fundOf = (m) => I.funding.find((f) => f.market === m) || null;
  const book = () => alerts.book(S.cfg.vault);
  // price is the one that counts: what the price signers say, and the last trade for ZCD, whose price nobody signs.
  const price = (m) => (m ? line(m)?.mark : dayOf(m)?.last) || null;
  const dollars = (units) => { const v = Number(units) / 1e6; return v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `${(v / 1e3).toFixed(1)}K` : tusd(units, 0).replace(/\..*$/, ""); };

  async function refresh() {
    const wait = book().list().length ? 2000 : FRESH;
    if (Date.now() - I.at < wait) return;
    I.at = Date.now();
    const { day } = prefs.get();
    const [days, funding] = await Promise.all([api(daysPath(day)).catch(() => null), list().length ? api("api/op/v1/funding").catch(() => null) : null]);
    if (days) Object.assign(I, { days, words: dayWords(day) });
    if (funding) I.funding = funding;
    for (const a of book().due(price)) {
      const u = unitOf(a.market), text = `${name(a.market)} is ${a.above ? "at or above" : "at or below"} ${u.price(a.at)} tUSD.`;
      toast(`Price alert: ${text}`, "ok");
      alerts.tell("price", text, "prices");
      phone.done(a);
    }
    if (I.open) fillList();
  }

  const name = (m) => (spot(m) ? `${unitOf(m).sym} / ${S.cfg.assets.quote.symbol}` : `${unitOf(m).sym} futures`);

  function rows() {
    const stars = prefs.get().stars || [];
    return [0, ...coins().map((m) => m.id), ...list().map((m) => m.id)].map((m) => {
      const d = dayOf(m), p = price(m), l = spot(m) ? null : line(m), r = l ? rate(fundOf(m)) : null;
      return { id: m, name: name(m), words: `${name(m)} ${unitOf(m).sym} ${spot(m) ? "spot coin" : "perp perpetual"}`.toLowerCase(), spot: spot(m), star: stars.includes(m), price: p,
        move: d?.trades && d.open ? (d.last - d.open) / d.open : null, day: d,
        volume: d ? d.qty * d.last : 0, oi: l ? l.oi * l.mark : null, funding: r };
    });
  }

  function star(m) {
    const stars = prefs.get().stars || [];
    prefs.set({ stars: stars.includes(m) ? stars.filter((x) => x !== m) : [...stars, m] });
    fillList();
  }

  let body, heads, box;
  function fillList() {
    if (!body?.isConnected) { I.open = false; return; }
    const shown = order(find(rows(), I.text, I.tab), I.by, I.down);
    const go = (r) => { box.close(); I.open = false; pick(r.id); };
    const focus = document.activeElement?.dataset?.m; // a row drawn anew keeps the keyboard's place
    body.replaceChildren(...(shown.length ? shown.map((r) => { const u = unitOf(r.id); return h("tr", { class: "pick", onclick: () => go(r) },
      h("td", {}, h("button", { type: "button", class: `star${r.star ? " on" : ""}`, "data-m": `s${r.id}`, "aria-pressed": String(r.star), "aria-label": `${r.name}: favourite`, onclick: (e) => { e.stopPropagation(); star(r.id); } }, r.star ? "★" : "☆")),
      h("td", {}, h("button", { type: "button", class: "btn-link name", "data-m": `n${r.id}` }, r.name)),
      h("td", { class: "num" }, r.price ? u.price(r.price) : "–"),
      h("td", { class: `num ${r.move === null ? "" : r.move < 0 ? "loss" : "gain"}` }, r.move === null ? "–" : change(r.day.open, r.day.last)),
      h("td", { class: "num" }, dollars(r.volume)), h("td", { class: "num" }, r.oi === null ? "–" : dollars(r.oi)), h("td", { class: "num" }, hourly(r.funding))); }) :
      [h("tr", {}, h("td", { colspan: 7, class: "empty" }, I.tab === "stars" && !I.text ? "Press the star beside a market to keep it here." : "No market matches."))]));
    if (focus) body.querySelector(`[data-m="${focus}"]`)?.focus();
    heads.replaceChildren(h("th", {}), ...[["name", "Market"], ["price", "Price"], ["move", I.words.head], ["volume", I.words.volume], ["oi", "Open interest"], ["funding", "Funding, 1 h"]].map(([by, label]) =>
      h("th", { class: by === "name" ? "" : "num", "aria-sort": I.by === by ? (I.down ? "descending" : "ascending") : null },
        h("button", { type: "button", class: "sorter", onclick: () => { I.down = I.by === by ? !I.down : by !== "name"; I.by = by; fillList(); } }, label, I.by === by ? (I.down ? " ↓" : " ↑") : ""))));
  }

  // open shows the list.
  function open() {
    let search;
    I.text = "";
    const tabs = h("div", { class: "seg many", role: "group", "aria-label": "Which markets" }, TABS.filter(([t]) => list().length || (t === "spot" && coins().length) || t === "all" || t === "stars").map(([t, label]) => h("button", { type: "button", class: I.tab === t ? "on" : "", "aria-pressed": String(I.tab === t),
      onclick: (e) => { I.tab = t; for (const b of tabs.children) { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-pressed", String(b === e.currentTarget)); } fillList(); } }, label)));
    box = modal(h("div", { class: "card-head" }, h("h2", {}, "Markets"), h("button", { class: "btn btn-ghost", type: "button", onclick: () => { I.open = false; box.close(); } }, "Close")),
      h("div", { class: "input" }, search = h("input", { type: "search", placeholder: "Search", "aria-label": "Search markets", autocomplete: "off", oninput: () => { I.text = search.value; fillList(); },
        onkeydown: (e) => { if (e.key !== "Enter") return; const first = order(find(rows(), I.text, I.tab), I.by, I.down)[0]; if (first) { I.open = false; box.close(); pick(first.id); } } })),
      tabs, h("div", { class: "table-wrap" }, h("table", { class: "market-list" }, h("thead", {}, heads = h("tr", {})), body = h("tbody", {}))),
      h("p", { class: "hint" }, "Volume and open interest are in tUSD. Open interest is what all open positions are worth."));
    I.open = true;
    I.at = 0;
    fillList();
    refresh();
    setTimeout(() => search.focus(), 30);
  }

  // askAlert is the window for price alerts, of all markets.
  function askAlert(m) {
    const u = unitOf(m), plain = (t) => t.replace(/,/g, "");
    let at, err, all, note, left = false;
    const told = (a, on) => h("li", {}, `${name(a.market)} ${a.above ? "at or above" : "at or below"} ${unitOf(a.market).price(a.at)} tUSD `,
      h("button", { class: "btn-link small", type: "button", onclick: () => remove(a, on) }, "Remove"));
    const fill = () => {
      const mine = book().list(), far = phone.others(mine), on = phone.reaches();
      note.replaceChildren(on ? "Your devices get a message too, even while this page is closed." : "This page watches the price, so it has to stay open.", " An alert places no order. Sounds and messages in the background are under Settings.");
      all.replaceChildren(...(mine.length + far.length ? [h("h3", {}, "Waiting"), h("ul", { class: "small", id: "priceAlerts" }, mine.map((a) => told(a, a.far)), far.map((a) => told(a, true)))] : []));
    };
    // The trading key may have to be unlocked for the devices, and its window takes this one's place.
    const devices = async (f, sorry) => {
      try { await f(); } catch (e) { toast(`${sorry} ${e.message}`, "bad"); }
      if (note.isConnected) fill(); else if (!left) askAlert(m);
    };
    const remove = (a, on) => {
      book().drop(a);
      fill();
      if (on) devices(() => phone.drop(a), "Your devices may still get this alert.");
    };
    const add = () => {
      err.textContent = "";
      const p = price(m), raw = at.value ? u.parsePrice(at.value) : 0n;
      if (raw === null) { err.textContent = u.badPrice(); return; }
      if (!raw) { err.textContent = "Enter a price."; return; }
      if (!p) { err.textContent = "The price now is not known. Try again in a moment."; return; }
      if (raw === BigInt(p)) { err.textContent = "The price is there already."; return; }
      const a = { market: m, at: String(raw), above: raw > BigInt(p) };
      book().add(a);
      at.value = "";
      fill();
      if (phone.reaches()) devices(() => phone.far(a), "The alert is set in this page only.");
    };
    const box = modal(h("h2", {}, `Price alert for ${name(m)}`),
      h("p", { class: "muted small" }, price(m) ? `The price now is ${u.price(price(m))} tUSD.` : "The price now is not known."),
      h("label", { class: "field" }, h("span", {}, "Tell me when the price gets to"), h("div", { class: "input" }, at = h("input", { inputmode: "decimal", placeholder: "0", onkeydown: (e) => e.key === "Enter" && add() }), h("span", { class: "unit" }, "tUSD"),
        stepper(h, at, "Price", "tUSD", () => ({ ...u.priceSteps(), start: price(m) ? plain(u.price(price(m))) : "" })))),
      err = h("div", { class: "err" }), all = h("div", {}),
      note = h("p", { class: "hint" }),
      phone.offered() && !phone.reaches() ? h("p", {}, h("button", { class: "btn-link small", type: "button", onclick: () => phone.open() }, "Get alerts on your phone, or with the page closed")) : null,
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => { left = true; box.close(); } }, "Done"), h("button", { class: "btn", type: "button", onclick: add }, "Set the alert")));
    fill();
    phone.look().then(() => note.isConnected && fill());
  }

  // bar is the line above the chart.
  function bar(m, ...tools) {
    const fut = !spot(m), l = line(m), f = fut ? fundOf(m) : null, r = rate(f), many = book().list().filter((a) => a.market === m).length;
    const fact = (label, ...v) => h("div", { class: "fact" }, h("span", { class: "muted small" }, label), h("b", {}, ...v));
    return h("div", { class: "market-bar mt", id: "marketBar" },
      h("button", { type: "button", class: "btn btn-ghost market-pick", "data-sym": unitOf(m).sym, "aria-haspopup": "dialog", onclick: open }, name(m), h("span", { "aria-hidden": "true" }, "▾")),
      m && !fut && l ? fact("Price now", `${unitOf(m).price(l.mark)} tUSD`) : null,
      fut && l ? fact("Open interest", `${dollars(l.oi * l.mark)} tUSD`, h("span", { class: "muted small" }, ` ${short(unitOf(m).amt(l.oi))} ${unitOf(m).sym}`)) : null,
      fut ? fact("Funding, 1 h", hourly(r), r === null ? "" : h("span", { class: "muted small" }, ` ${who(r)}, ${yearly(r)} a year`)) : null,
      fut ? h("button", { class: "btn-link small", type: "button", onclick: () => showFunding(list().find((x) => x.id === m), fundOf(m)) }, "Funding history") : null,
      h("button", { class: "btn-link small", type: "button", onclick: () => askAlert(m) }, many ? `Price alerts (${many})` : "Price alert"), tools);
  }

  // again reads everything anew, because the day it counts is another one now.
  const again = () => { I.at = 0; return refresh(); };

  return { refresh, again, bar, open, price, alertFor: askAlert };
}

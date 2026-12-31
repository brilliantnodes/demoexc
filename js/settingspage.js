// The settings page: groups of settings, one line each, with what is set now and a button or a switch. settings.js
// keeps the choices, and specs/settings-page.md says what each one does.
import { LANGUAGES } from "./lang.js";
import { DAYS, LOCKS, named, THEMES, TINTS, upDown, USUAL } from "./settings.js";
import { ACTIONS, change as changeKey, HELP, keysOf, usable } from "./shortcuts.js";

// What can ask once more before it is sent, with the words of the window that chooses.
const STEPS = [
  ["market", "Placing a market order"], ["limit", "Placing a limit or stop order"], ["more", "Starting an advanced order"], ["cancel", "Cancelling one order"],
  ["cancelAll", "Cancelling all orders"], ["closeAll", "Closing all positions"], ["reverse", "Turning a position round"]];
const LEVERS = [1, 2, 3, 5, 10, 20, 50];
const SPOT = [["limit", "Limit order"], ["market", "Market order"]], FUTURES = [["market", "Market order"], ["limit", "Limit order"], ["stop", "Stop order"]];

// settingsPage builds the page out of what app.js hands it. key is about the trading key: state(), lock(), unlock(),
// second(), backup(), waits() (it would be locked but for orders at work). go is where a line leads to.
export function settingsPage({ h, S, modal, toast, draw, prefs, language, money, alerts, phone, priceAlerts, key, privacy, changed }) {
  const save = (c) => { if (!prefs.set(c)) { toast("This browser does not keep settings.", "bad"); return false; } changed(c); draw(); return true; };
  const button = (label, onclick, { id = null, cls = "btn btn-ghost" } = {}) => h("button", { class: cls, type: "button", id, onclick }, label);
  const link = (label, href, id = null) => h("a", { class: "btn btn-ghost", href, id }, label);
  const toggle = (id, on, name, turn) => h("button", { class: "switch", type: "button", role: "switch", id, "aria-checked": String(on), "aria-label": name, onclick: () => turn(!on) });
  const swatch = (tint, up) => h("span", { class: "tint", "data-is": tint, "data-way": up, "aria-hidden": "true" }, h("i", { class: "rise" }, "▲"), h("i", { class: "fall" }, "▼"));
  const done = (box) => h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => box().close() }, "Done"));

  // ---------------------------------------------------------------- windows

  // pick is a window with one list, of which one is chosen. An entry is [value, label, what stands at its right].
  function pick({ title, note, list, now, search = false, plain = false, take }) {
    let box, field, rows;
    const entry = ([v, label, more]) => h("button", { type: "button", role: "radio", class: `option${v === now ? " on" : ""}`, "aria-checked": String(v === now), "data-value": String(v), translate: plain ? "no" : null,
      onclick: () => { box.close(); if (v !== now) take(v); } }, h("span", {}, label), more ? h("span", { class: "muted small" }, more) : null);
    const fill = () => {
      const want = (field?.value || "").trim().toLowerCase(), hits = list.filter(([v, label, more]) => `${v} ${label} ${typeof more === "string" ? more : ""}`.toLowerCase().includes(want));
      rows.replaceChildren(...(hits.length ? hits.map(entry) : [h("div", { class: "empty" }, "Nothing matches.")]));
    };
    box = modal(h("h2", {}, title), note ? h("p", { class: "hint" }, note) : null,
      search ? h("div", { class: "input" }, field = h("input", { type: "search", placeholder: "Search", "aria-label": "Search", autocomplete: "off", oninput: () => fill(), onkeydown: (e) => { if (e.key === "Enter") rows.querySelector("button")?.click(); } })) : null,
      rows = h("div", { class: "options", role: "radiogroup", "aria-label": title }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Close")));
    fill();
    setTimeout(() => (field || rows.querySelector(".on"))?.focus(), 30);
  }

  const pickLanguage = () => pick({ title: "Language", note: "Translated by machine. If in doubt, the English text counts.", list: LANGUAGES, now: prefs.get().lang, plain: true, search: LANGUAGES.length > 8,
    take: async (v) => { if (await language.use(v)) save({ lang: v }); else toast("The language did not load. Try again.", "bad"); } });

  async function pickCurrency() {
    await money.refresh(true);
    const list = money.list().map((c) => [c, money.name(c, prefs.get().lang), c]);
    pick({ title: "Display currency", note: list.length > 1 ? "Your money is also shown in this currency. You still trade in tUSD, and one tUSD counts as one US dollar." : "There are no exchange rates right now. Try again later.",
      list, now: prefs.get().currency, search: list.length > 8, plain: true, take: (currency) => { if (save({ currency })) money.refresh().then(() => draw()); } });
  }

  const pickTheme = () => pick({ title: "Light or dark", list: THEMES, now: prefs.get().theme, take: (theme) => save({ theme }) });
  const pickDay = () => pick({ title: "Start of the day", note: "From when the change, the high, the low and the volume of a market are counted.", list: DAYS, now: prefs.get().day, take: (day) => save({ day }) });
  const pickUp = () => pick({ title: "Rising and falling prices", note: "In some countries red stands for rising prices. The colours of Buy and Sell change with them.", list: ["green", "red"].map((v) => [v, upDown(v, prefs.get().tint), swatch(prefs.get().tint, v)]), now: prefs.get().up, take: (up) => save({ up }) });
  const pickTint = () => pick({ title: "Colour style", note: "Blue and orange are easier to tell apart for eyes that do not see red and green well.", list: TINTS.map(([v, label]) => [v, label, swatch(v, prefs.get().up)]), now: prefs.get().tint, take: (tint) => save({ tint }) });
  const pickLock = () => pick({ title: "Lock the trading key by itself", note: "Counted from your last key press or movement of the mouse in this page. Orders over time, chasing orders and trailing stops need the key: while one of them runs in this page the key stays open, and it locks when they have ended.",
    list: LOCKS, now: prefs.get().lock, take: (lock) => save({ lock }) });

  const tick = (id, label, on, turn, off = false) => h("label", { class: "check" }, h("input", { type: "checkbox", id, checked: on ? true : null, disabled: off ? true : null, onchange: (e) => turn(e.target.checked) }), h("span", {}, label));

  function chooseSure() {
    const box = modal(h("h2", {}, "Ask before"), h("p", { class: "hint" }, "A ticked step shows what it will do and waits for your yes."),
      STEPS.filter(([k]) => S.cfg.futures.length || !["closeAll", "reverse"].includes(k)).map(([k, label]) => tick(`sure-${k}`, label, prefs.get().sure[k], (on) => save({ sure: { ...prefs.get().sure, [k]: on } }))),
      h("p", { class: "hint" }, "Deposits, withdrawals, conversions and your exit always ask. So does cancelling all orders if it would take away the stop of an open position."), done(() => box));
  }

  function chooseNews() {
    const box = modal(h("h2", {}, "What to tell me"), h("p", { class: "hint" }, "For the sounds and messages of this page. A device that gets alerts with the page closed has its own choice."),
      tick("tell-orders", "My orders and trades", prefs.get().tellOrders, (on) => save({ tellOrders: on })),
      tick("tell-prices", "Price alerts", prefs.get().tellPrices, (on) => save({ tellPrices: on })),
      S.cfg.futures.length ? tick("tell-margin", "My futures margin runs low, or the exchange closes a position (always on)", true, () => {}, true) : null, done(() => box));
  }

  function chooseUsual() {
    let amount, cash, err;
    const u = { ...prefs.get().usual }, fut = S.cfg.futures.length > 0;
    const group = (k, list, name) => h("div", { class: "seg many", role: "group", "aria-label": name }, list.map(([v, label]) => h("button", { type: "button", class: u[k] === v ? "on" : "", "aria-pressed": String(u[k] === v), "data-usual": `${k}-${v}`,
      onclick: (e) => { u[k] = v; for (const b of e.currentTarget.parentNode.children) { const on = b === e.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); } } }, label)));
    const field = (label, unit, value, id) => { const input = h("input", { inputmode: "decimal", placeholder: "none", value, id }); return [h("label", { class: "field" }, h("span", {}, label), h("div", { class: "input" }, input, h("span", { class: "unit" }, unit))), input]; };
    const [spotField, spotInput] = field("Amount", "ZCD", u.amount, "usualAmount"), [cashField, cashInput] = field("Your money in a trade", "tUSD", u.money, "usualMoney");
    amount = spotInput; cash = cashInput;
    const store = () => {
      const [a, m] = [amount, cash].map((i) => i.value.trim());
      if (![a, m].every((t) => t === "" || (/^\d*\.?\d*$/.test(t) && Number(t) > 0))) { err.textContent = "Enter an amount, or leave it empty."; return; }
      box.close();
      if (save({ usual: { ...u, amount: a, money: m } })) toast("The order forms start with this from now on.", "ok");
    };
    const box = modal(h("h2", {}, "Usual order"), h("p", { class: "hint" }, "The order forms start with this. You can change it in every order."),
      h("h3", {}, "Trade ZCD"), group("spot", SPOT, "Order type"), spotField,
      fut ? [h("h3", {}, "Futures"), group("futures", FUTURES, "Order type"), cashField, h("div", { class: "field" }, h("span", { class: "label" }, "Leverage"), group("lev", LEVERS.map((n) => [n, `${n}x`]), "Leverage"))] : null,
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-link", type: "button", onclick: () => { box.close(); save({ usual: USUAL }); } }, "Reset"), h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel"), h("button", { class: "btn", type: "button", id: "usualSave", onclick: store }, "Save")));
  }

  // chooseKeys shows the shortcuts, and lets the trader press another key for each.
  function chooseKeys() {
    let waits = null, table, err;
    const stop = () => { removeEventListener("keydown", hear, true); };
    const fill = () => table.replaceChildren(...ACTIONS.filter(([id]) => id !== "futures" || S.cfg.futures.length).map(([id, , label]) => h("tr", {}, h("td", {}, label),
      h("td", { class: "num" }, h("button", { type: "button", class: `keycap${waits === id ? " on" : ""}`, "data-key-of": id, "aria-label": waits === id ? "Press a key" : null, onclick: () => { err.textContent = ""; waits = waits === id ? null : id; fill(); table.querySelector(`[data-key-of="${id}"]`).focus(); } },
        waits === id ? "Press a key" : h("kbd", { translate: "no" }, keysOf(prefs.get().keymap)[id].toUpperCase()))))),
      h("tr", {}, h("td", {}, "Show this list"), h("td", { class: "num" }, h("span", { class: "keycap" }, h("kbd", { translate: "no" }, HELP)))));
    const hear = (e) => {
      if (!table.isConnected) { stop(); return; }
      if (!waits || e.key === "Tab" || e.key === "Shift") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = waits, k = e.key.toLowerCase();
      if (e.key !== "Escape" && !usable(k)) { err.textContent = "Choose a letter from A to Z or a digit."; return; }
      waits = null;
      if (e.key !== "Escape") save({ keymap: changeKey(prefs.get().keymap, id, k) });
      fill();
      table.querySelector(`[data-key-of="${id}"]`).focus();
    };
    const box = modal(h("h2", {}, "Keyboard shortcuts"), h("p", { class: "hint" }, "No key sends an order. Press Escape to leave a field, then the keys work again. Press a key's button to choose another one."),
      h("div", { class: "table-wrap" }, h("table", { id: "shortcuts" }, table = h("tbody", {}))), err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-link", type: "button", onclick: () => { waits = null; save({ keymap: {} }); fill(); } }, "Reset"), h("button", { class: "btn", type: "button", onclick: () => { stop(); box.close(); } }, "Done")));
    fill();
    addEventListener("keydown", hear, true);
  }

  function leaving() {
    const to = (href, label) => h("a", { href, onclick: () => box.close() }, label);
    const box = modal(h("h2", {}, "Leave the exchange"),
      h("p", {}, "There is no account with us that has to be closed, and nobody has to agree. Take your money out and you are done."),
      h("ol", {}, h("li", {}, "Close your positions and cancel your orders, then ", to("#/funds", "withdraw everything"), ". It is paid to your own wallet."),
        h("li", {}, "If your withdrawal is not carried out, ", to("#/safety", "request your exit"), ". The exchange then has to pay you within a set time."),
        h("li", {}, "If the exchange has stopped, you can ", to("#/escape", "leave on your own"), "."),
        h("li", {}, "At the end you can ", h("button", { class: "btn-link", type: "button", onclick: () => { box.close(); privacy.forget(); } }, "delete what this browser keeps"), ". Save a backup of your trading key first.")),
      h("p", { class: "hint" }, "What is on the chain stays public. Nobody can delete it."), done(() => box));
  }

  // ---------------------------------------------------------------- the page

  const on = (yes) => (yes ? "On" : "Off");
  // lines is the page as a list of groups: [name, [id, title, note, value, control]]. The control is made when the page is.
  function lines() {
    const p = prefs.get(), fut = S.cfg.futures.length > 0, k = key.state(), asks = STEPS.filter(([id]) => fut || !["closeAll", "reverse"].includes(id));
    const waiting = priceAlerts.count();
    return [
      ["General", [
        LANGUAGES.length > 1 && ["lang", "Language", "Translated by machine. If in doubt, the English text counts.", { plain: named(LANGUAGES, p.lang) }, () => button("Change", pickLanguage, { id: "setLang" })],
        S.cfg.rates && ["currency", "Display currency", "Also shows what your money is worth in another currency. You still trade in tUSD.", { plain: `${money.name(p.currency, p.lang)} (${p.currency})` }, () => button("Change", pickCurrency, { id: "setCurrency" })],
        ["day", "Start of the day", "From when a market's change, high, low and volume are counted.", named(DAYS, p.day), () => button("Change", pickDay, { id: "setDay" })]]],
      ["Colours", [
        ["theme", "Light or dark", "The colours of the whole page.", null, () => h("div", { class: "seg small-seg", role: "group", "aria-label": "Light or dark" }, THEMES.map(([v, label]) => h("button", { type: "button", id: `theme-${v}`, class: p.theme === v ? "on" : "", "aria-pressed": String(p.theme === v), onclick: () => save({ theme: v }) }, label)))],
        ["up", "Rising and falling prices", "In some countries red stands for rising prices.", upDown(p.up, p.tint), () => button("Change", pickUp, { id: "setUp" }), () => swatch(p.tint, p.up)],
        ["tint", "Colour style", "The two colours of prices, Buy and Sell.", named(TINTS, p.tint), () => button("Change", pickTint, { id: "setTint" })]]],
      ["Notifications", [
        ["sound", "Play sounds", "When an order of yours trades, a price alert is reached, or your futures margin runs low.", null, () => toggle("setSound", p.sound, "Play sounds", (sound) => { if (save({ sound }) && sound) alerts.play("good"); })],
        ["notify", "Tell me when this page is in the background", "Your browser then shows a message on your screen. The page has to stay open in a tab.", null, () => toggle("setNotify", p.notify, "Tell me when this page is in the background", async (notify) => {
          const no = notify ? await alerts.allow() : "";
          if (no) toast(no, "bad"); else save({ notify });
        })],
        ["news", "What to tell me", "Which news makes a sound or a message.", p.tellOrders && p.tellPrices ? "Everything" : p.tellOrders ? "All but price alerts" : p.tellPrices ? "All but orders and trades" : "Margin warnings only", () => button("Choose", chooseNews, { id: "setNews" })],
        ["prices", "Price alerts", "A message when a market reaches the price you choose.", waiting ? `${waiting} waiting` : "None", () => button("Open", priceAlerts.open, { id: "setPrices" })],
        phone.offered() && ["phone", "Alerts with the page closed", "On your phone or on this computer. No email address and no phone number is needed.", on(phone.on()), () => (S.box ? button("Open", phone.open, { id: "setPhone" }) : link("Open", "#/phone", "setPhone"))]]],
      ["Trading", [
        ["sure", "Ask before", "Which steps show what they do and wait for your yes.", `${asks.filter(([id]) => p.sure[id]).length} of ${asks.length}`, () => button("Choose", chooseSure, { id: "setSure" })],
        ["usual", "Usual order", "What the order forms start with.", [`ZCD: ${named(SPOT, p.usual.spot)}`, fut ? `Futures: ${named(FUTURES, p.usual.futures)}` : ""].filter(Boolean).join(" · "), () => button("Change", chooseUsual, { id: "setUsual" })],
        ["keys", "Keyboard shortcuts", "One key for buy, sell, the order type and more. No key sends an order.", null, () => [button("Show and change", chooseKeys, { id: "setKeymap" }), toggle("setKeys", p.keys, "Keyboard shortcuts", (keys) => save({ keys }))]]]],
      ["Security", [
        ["lock", "Lock the trading key by itself", key.waits() ? "It is time, but orders at work in this page need the key. It locks when they have ended." : "When you have not used the page for a while. Orders at work in this page are not stopped.", named(LOCKS, p.lock), () => button("Change", pickLock, { id: "setLock" })],
        ["key", "Trading key", "It signs your orders and never leaves this browser.", !k.box ? "None in this browser" : k.open ? "Unlocked in this tab" : "Locked", () => (!k.box ? link("Get started", "#/start", "setKey") : k.open ? button("Lock now", key.lock, { id: "setKey" }) : button("Unlock", key.unlock, { id: "setKey" }))],
        k.box && ["second", "Second factor (2FA)", "Something you have, on top of your passcode.", k.second, () => link("Open", "#/safety", "setSecond")],
        k.box && (k.owned ? ["words", "Your 24 words", "They open your wallet on any device. Keep them on paper.", null, () => link("Open", "#/wallet", "setWords")] :
          ["backup", "Backup of your trading key", "A file that opens with your passcode, in case this browser is lost.", null, () => button("Download backup", key.backup, { id: "setBackup" })]),
        ["stolen", "Lock your account", "If somebody may have your trading key. Trading stops, withdrawals to your wallet still work.", k.account, () => link("Open", "#/safety", "setStolen")]]],
      ["Privacy", [
        ["hide", "Hide my balances", "Dots in place of your amounts. The eye at the top of every page does the same.", null, () => toggle("setHide", p.hide, "Hide my balances", (hide) => save({ hide }))],
        ["know", "What we know about you", "What is stored, where, and what everybody can see.", null, () => link("Read", "#/privacy", "setKnow")],
        ["wipe", "Delete what this browser keeps", "Your settings, your order list and, if you want, your trading key.", null, () => button("Delete…", privacy.forget, { id: "setWipe" })]]],
      ["Records and leaving", [
        ["records", "Download your history", "Trades, deposits and withdrawals of any period, in one file for Excel.", null, () => link("Open", "#/wallet/download", "setRecords")],
        S.cfg.records && ["tax", "Tax records", "Everything your account did in a period, with proofs, for your accountant or a tax authority.", null, () => link("Open", "#/tax", "setTax")],
        ["leave", "Leave the exchange", "Take everything out. There is no account that has to be closed.", null, () => button("How it works", leaving, { id: "setLeave" })]]],
    ].map(([name, list]) => [name, list.filter(Boolean)]);
  }

  let shown = null, wrote = "";
  // view builds the page. Nothing on it changes by itself, so the drawing of every few seconds gets the same page again,
  // and the button that has the keyboard's focus keeps it.
  function view() {
    const all = lines(), text = JSON.stringify([all, prefs.get()]);
    if (shown && text === wrote) return shown;
    const had = shown?.contains(document.activeElement) ? document.activeElement.id : "";
    wrote = text;
    shown = h("div", { class: "reading", id: "settings" }, h("h1", {}, "Settings"), h("p", { class: "lead" }, "How the page looks, what it tells you, and how it keeps your trading key safe."),
      all.map(([name, list]) => h("section", { class: "card set-group" }, h("h2", {}, name), list.map(([id, title, note, value, control, extra]) => {
        const act = control();
        return h("div", { class: `set-row${value || Array.isArray(act) || id === "theme" ? "" : " bare"}`, "data-row": id }, // bare: on a phone its button stays beside the text
          h("div", { class: "set-text" }, h("b", {}, title), h("div", { class: "muted small" }, note)),
          h("div", { class: "set-now" }, extra?.() || null, value?.plain ? h("span", { translate: "no" }, value.plain) : value ? h("span", {}, value) : null), h("div", { class: "set-act" }, act));
      }))),
      h("p", { class: "hint" }, "These settings are kept in this browser only."));
    if (had) queueMicrotask(() => document.getElementById(had)?.focus({ preventScroll: true }));
    return shown;
  }

  // chosen is for other parts of the page, such as its foot: the same choices without the page.
  const parts = {
    lang: { offered: () => LANGUAGES.length > 1, pick: pickLanguage, now: () => named(LANGUAGES, prefs.get().lang) },
    currency: { offered: () => Boolean(S.cfg?.rates), pick: pickCurrency, now: () => `${money.name(prefs.get().currency, prefs.get().lang)} (${prefs.get().currency})` },
    theme: { offered: () => true, pick: pickTheme, now: () => named(THEMES, prefs.get().theme) },
  };
  const chosen = { offered: (what) => parts[what].offered(), pick: (what) => parts[what].pick(), now: (what) => parts[what].now() };

  return { view, chosen, keys: chooseKeys };
}

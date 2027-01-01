// The page "What we know about you" (specs/settings-page.md), and what this browser keeps: a list of it, a copy to
// save, and deleting it. The page has to say what the programs really do: whoever changes what is stored, on a server or
// in the browser, changes the words here.

// What the page keeps in this browser, by the names it stores things under. A kind with `key` is needed to trade or to
// open the wallet, so it is deleted only when the trader ticks it.
export const KINDS = [
  { id: "keys", key: true, names: ["zycord.tradingKey.", "zycord.accounts.", "zycord.accountNumbers."], label: "Your trading keys", what: "Locked with your passcode. Without a backup they are gone for good." },
  { id: "wallet", key: true, names: ["zycord.passkeyWallet.", "zycord.shared.wallet.", "zycord.walletToken."], label: "Your wallet's connection", what: "Its address, and what its passkey needs to open it. Never the 24 words." },
  { id: "phrase", key: true, names: ["zycord.secretPhrase"], label: "Your anti-phishing phrase", what: "It shows you that this is the real page. After deleting it, you choose a new one." },
  { id: "orders", names: ["zycord.orders.", "zycord.program."], label: "Your orders and their receipts", what: "Orders that still wait stay in the book, and show again once your trading key is unlocked." },
  { id: "moves", names: ["zycord.withdrawals.", "zycord.between."], label: "Withdrawals and transfers on their way", what: "They are paid all the same. This page then cannot show how far they are." },
  { id: "heir", names: ["zycord.heirs."], label: "Your heir's address", what: "The exchange's contract keeps only a short form of it. Without this note, the page shows that one." },
  { id: "alerts", names: ["zycord.pricealerts.", "zycord.phonealerts"], label: "Price alerts", what: "Alerts that you set, and whether this device gets messages." },
  { id: "drawings", names: ["zycord.drawings."], label: "Lines you drew in charts", what: "" },
  { id: "referral", names: ["zycord.referral."], label: "The invitation you came with", what: "The code in the link that you opened." },
  { id: "proofs", names: ["zycord.proofs."], label: "Your proofs without a name", what: "What they say, so that your next proof does not give you away together with them." },
  { id: "study", names: ["zycord.study"], label: "Your rules on the page Study", what: "The rules, and the prices and the money that you test them with. A price file that you open there is not kept." },
  { id: "settings", names: ["zycord.settings"], label: "Your settings", what: "Also your favourite markets and how you arranged the pages." },
  { id: "other", names: ["zycord."], label: "Other notes of this page", what: "" },
];

const kindOf = (name) => KINDS.find((k) => k.names.some((n) => name.startsWith(n))) || null;

// kept lists what a store holds: each kind that is there, with its names and how many letters it takes.
export function kept(store) {
  const by = new Map();
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i), kind = kindOf(name);
    if (!kind) continue; // of another page at this address
    const e = by.get(kind.id) || { ...kind, stored: [], size: 0 };
    e.stored.push(name);
    e.size += name.length + (store.getItem(name) || "").length;
    by.set(kind.id, e);
  }
  return KINDS.map((k) => by.get(k.id)).filter(Boolean);
}

// wipe deletes the kinds with these ids and says how many entries went.
export function wipe(store, ids) {
  const names = kept(store).filter((k) => ids.includes(k.id)).flatMap((k) => k.stored);
  names.forEach((n) => store.removeItem(n));
  return names.length;
}

// copy is what a trader can save: everything but what opens a key or a wallet, which has a backup of its own.
export function copy(store) {
  const out = {};
  for (const n of kept(store).filter((k) => !k.key).flatMap((k) => k.stored)) {
    const v = store.getItem(n);
    try { out[n] = JSON.parse(v); } catch { out[n] = v; }
  }
  return out;
}

const size = (n) => (n < 1000 ? `${n} B` : `${(n / 1000).toFixed(1)} KB`);

// privacyPage builds the page and the window that deletes. backup() downloads the backup of the trading key, atWork() says
// whether orders need this page now, leave() gives this device's address for alerts back.
export function privacyPage({ h, S, modal, toast, backup, owned, atWork, leave, phone, reload = () => location.reload(), store = globalThis.localStorage, session = globalThis.sessionStorage }) {
  const list = (...items) => h("ul", { class: "plain" }, items.filter(Boolean).map((x) => h("li", {}, x)));
  const card = (title, ...kids) => h("div", { class: "card mt" }, h("h2", {}, title), kids);
  const live = () => S.cfg.mode === "live";

  function save() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(copy(store), null, 1)], { type: "application/json" }));
    const a = h("a", { href: url, download: `zycord-browser-data-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // forget is the window that deletes what the browser keeps.
  function forget() {
    if (atWork()) { toast("Orders at work in this page need what it keeps. Stop them first.", "bad"); return; }
    const all = kept(store);
    if (!all.length) { toast("This browser keeps nothing of this page."); return; }
    const picked = new Set(all.filter((k) => !k.key).map((k) => k.id));
    let go, typed, danger;
    const update = () => {
      const key = all.some((k) => k.key && picked.has(k.id));
      danger.hidden = !key;
      go.disabled = !picked.size || (key && typed.value.trim().toUpperCase() !== "DELETE");
    };
    const row = (k) => h("label", { class: "check" }, h("input", { type: "checkbox", id: `wipe-${k.id}`, checked: picked.has(k.id) ? true : null, onchange: (e) => { if (e.target.checked) picked.add(k.id); else picked.delete(k.id); update(); } }),
      h("span", {}, k.label, k.what ? [h("br"), h("span", { class: "muted small" }, k.what)] : null));
    const box = modal(h("h2", {}, "Delete what this browser keeps?"),
      h("p", { class: "muted" }, "This changes nothing at the exchange: your account, your money and your waiting orders stay as they are."),
      all.filter((k) => !k.key).map(row),
      all.some((k) => k.key) ? h("h3", {}, "Needed to trade and to open your wallet") : null,
      all.filter((k) => k.key).map(row),
      danger = h("div", { class: "note bad", hidden: true }, h("div", {},
        h("p", {}, h("b", {}, "Save your backup first.")), h("p", { "data-both": "" }, "Nobody can restore a trading key, and without it you cannot trade with this account again. Your money can still leave through your wallet."),
        owned() ? h("p", { "data-both": "" }, "This page is your wallet too: write down its 24 words before you go on. Without them and without your passkey, your money is lost.") : null,
        h("div", { class: "row-btns" }, S.box && !owned() ? h("button", { class: "btn btn-ghost", type: "button", onclick: () => backup() }, "Download backup") : null,
          owned() ? h("a", { href: "#/wallet", onclick: () => box.close() }, "Show my 24 words") : null),
        h("label", { class: "field" }, h("span", {}, "Type DELETE to confirm"), h("div", { class: "input" }, typed = h("input", { autocomplete: "off", id: "wipeTyped", oninput: () => update() }))))),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => box.close() }, "Cancel"),
        go = h("button", { class: "btn btn-warn", type: "button", id: "wipeGo", onclick: async () => {
          go.disabled = true;
          if (picked.has("alerts")) await leave().catch(() => {});
          for (const s of [store, session]) if (s) wipe(s, [...picked]);
          reload();
        } }, "Delete")));
    update();
  }

  // table lists what the browser keeps now.
  function table() {
    const all = kept(store);
    if (!all.length) return h("p", { class: "muted" }, "Nothing yet.");
    return h("div", { class: "table-wrap" }, h("table", { id: "keptHere" }, h("tr", {}, h("th", {}, "What"), h("th", { class: "num", "data-say": "Size of the notes" }, "Size")),
      all.map((k) => h("tr", {}, h("td", {}, h("b", {}, k.label), k.what ? h("div", { class: "muted small" }, k.what) : null), h("td", { class: "num" }, size(k.size))))));
  }

  function view() {
    return h("div", { class: "reading" },
      h("h1", {}, "What we know about you"),
      h("p", { class: "lead" }, "This demo has no server and no customers: nothing you do here leaves your browser. Below is what an exchange built this way would store, and what everybody could see."),
      card("What we do not ask", list(
        "No name, no email address, no phone number and no documents. Your account is a number that belongs to your wallet.",
        "No cookies, no advertising and no counting of your visits. This page loads nothing from other companies.",
        "Your passcode, your trading key and your wallet's 24 words never leave your browser.")),
      card("What everybody can see", h("p", {}, "The exchange publishes every batch of trades, so that anyone can check it and you can take your money out without us. That makes these things public for good, and nobody can delete them:"), list(
        "your account's number, the public half of its trading key, and the wallet that owns it;",
        "your deposits, withdrawals and exits, with their amounts;",
        "what your account holds after each batch, its futures positions included. Your trades can be worked out from that."),
        h("p", { class: "note info" }, "Whoever knows that a wallet is yours can look all of this up. All accounts of one wallet can be seen to belong together: use another wallet for what should stay apart.")),
      card("What the exchange's server keeps", list(
        "Your waiting orders, until they are done. The order book shows their amounts and prices, never whose they are.",
        "Your settled trades, your gains and losses, and what you saved on fees each day, by the number of your account, to show them to you.",
        S.cfg.records ? "For tax records: what your account had before and after each batch. It comes from the published batches, which everybody can read." : null,
        "When each of your orders arrived and the best offers in the book at that moment, to show you how good your prices were.",
        "Who invited whom, if you used an invitation, because it changes the fees.",
        S.cfg.record ? "If you show your track record: its name, account and signature. A proof without a name that you make public, and when. The proof does not say whose it is, but the server could guess it from your connection." : null,
        S.cfg.authenticator ? "For an authenticator app: its secret and half of what opens your key. Neither your passcode nor your key." : null,
        phone.offered() ? "For alerts with the page closed: the address that your browser gave for messages, the kind of device, its language, and your price alerts. The message goes through the service of your browser's maker, who cannot read it." : null,
        "Your internet address is used while you are connected, to stop floods of requests. If the exchange watches for market abuse, a scrambled mark of it is kept with each order, and never the address itself."),
        live() ? h("p", { class: "muted small" }, "A company that carries the page over the internet, such as Cloudflare, sees your internet address like that of every visitor of a website.") : null),
      h("div", { class: "card mt", id: "here" }, h("h2", {}, "What this browser keeps"),
        h("p", { class: "muted" }, "Only here, on this device. Nobody else has it, so nobody can bring it back."),
        table(),
        h("div", { class: "row-btns mt" }, h("button", { class: "btn btn-ghost", type: "button", id: "saveCopy", onclick: save }, "Save a copy"),
          h("button", { class: "btn btn-warn", type: "button", id: "wipeOpen", onclick: forget }, "Delete…")),
        h("p", { class: "hint" }, "The copy leaves out your keys. They have their own backup, under Account safety.")),
      h("p", { class: "hint" }, h("a", { href: "#/settings" }, "Back to the settings")));
  }

  return { view, forget, kept: () => kept(store) };
}

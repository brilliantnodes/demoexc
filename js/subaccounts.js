// Several accounts of one wallet: each has its own coins, positions and trading key, so a loss or a stolen key of one
// does not reach the others. A trading program gets an account of its own, with its key in a file. The keys of all
// accounts stay in this browser, each sealed like the first one (keystore.js, secondfactor.js).
//
// Nothing here is new to the vault: a wallet can register any number of trading keys. Money goes from one account to
// another through the wallet, because a withdrawal only ever pays the account's owner.
import * as fmt from "./format.js";
import { applyWithdrawals, describe, isFinal } from "./withdrawals.js";

const STORE = "zycord.accounts.v1";
const NAME = 24; // letters in a name
const SENT = 10 * 60 * 1000; // how long a registration that was sent is not offered again
const EVERY = 8000; // between two looks at all accounts

// ---------------------------------------------------------------- the list, as it is stored

// put adds the key `box` to `list`, or replaces the one with the same public key; `more` is { name, program, sent }.
export function put(list, box, more = {}) {
  const i = list.findIndex((e) => e.box.x === box.x);
  if (i < 0) return [...list, { name: "", program: false, ...more, box }];
  return list.map((e, j) => (j === i ? { ...e, ...more, box } : e));
}

export const cleanName = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, NAME);

// label is what an account is called: its name and number, as far as there are any.
export function label(e, index) {
  const no = index === undefined || index === null ? "" : `#${index}`;
  return e?.name ? `${e.name}${no ? ` · ${no}` : ""}` : no ? `Account ${no}` : "New account";
}

// command starts the exchange's own terminal program with an account's key file.
export const command = (origin, cfg, index) =>
  `bntrade -api ${origin}/api/op -chain-id ${cfg.chainId} -vault ${cfg.vault} -account ${index} -key ${keyFile(index)} orders`;
export const keyFile = (index) => `zycord-account-${index}.key`;

// ---------------------------------------------------------------- money on its way from one account to another

// stateOf says where the money of a move is. `withdrawals` are the ones kept for the account it leaves, `late` what the
// vault keeps back for that account's owner because of the daily limit.
export function stateOf(move, withdrawals, late) {
  const w = withdrawals.find((x) => x.nonce === move.nonce && x.seq === move.seq);
  if (!w) return { at: "lost" };
  if (w.paid) {
    const held = (late || []).find((l) => BigInt((move.asset === 0 ? l.base : l.quote) || 0) >= BigInt(move.amount));
    return held ? { at: "late", until: held.from } : { at: "wallet" };
  }
  return w.voided && (!w.skipped || w.final) ? { at: "undone", why: describe(w).note } : { at: "batch", batch: w.batch };
}

// ---------------------------------------------------------------- the page

// subAccounts builds the page out of what app.js hands it.
export function subAccounts({ h, S, api, act, ask, modal, toast, draw, coins, openKey, seal, generate, validBox, owned, secondFactor, backup, switchTo, restore,
  rows, withdraw, loadWithdrawals, saveWithdrawals, store = globalThis.localStorage }) {
  const V = { seen: new Map(), others: [], at: 0, busy: false }; // seen: what each account holds, by its public key
  const get = (key) => { try { const v = JSON.parse(store.getItem(key) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  const all = () => get(STORE).filter((e) => e && validBox(e.box));
  const save = (list) => store.setItem(STORE, JSON.stringify(list));
  const list = () => all().filter((e) => e.box.vault === S.cfg.vault);
  const keep = (box, more) => save(put(all(), box, more));
  const current = () => list().find((e) => e.box.x === S.box?.x);
  const seen = (e) => (e.box.x === S.box?.x && S.account?.found ? S.account : V.seen.get(e.box.x)?.account);
  const called = (e) => label(e, seen(e)?.found ? seen(e).index : null);

  const movesKey = () => `zycord.between.${S.cfg.vault}`;
  const moves = () => get(movesKey());
  const saveMoves = (m) => store.setItem(movesKey(), JSON.stringify(m));
  const drop = (m) => { saveMoves(moves().filter((x) => !(x.from === m.from && x.seq === m.seq && x.nonce === m.nonce))); draw(); };

  async function refresh(now = false) {
    if (V.busy || (!now && Date.now() - V.at < EVERY)) return;
    V.busy = true;
    try {
      await Promise.all(list().map(async ({ box }) => {
        const key = `x=${box.x}&y=${box.y}`;
        try {
          const [account, futures] = await Promise.all([api(`api/account?${key}`), S.cfg.futures.length ? api(`api/futures?${key}`).catch(() => null) : null]);
          V.seen.set(box.x, { account, futures: futures?.account });
        } catch { /* keep what the page last knew */ }
      }));
      V.at = Date.now();
      await follow();
      if (S.box && S.account?.found) {
        const mine = await api(`api/fees?x=${S.box.x}&y=${S.box.y}`).catch(() => null);
        const here = new Set(list().map((e) => seen(e)?.index));
        if (mine?.accounts) V.others = mine.accounts.filter((i) => !here.has(i));
      }
    } finally { V.busy = false; }
  }

  // follow brings the withdrawals of the other accounts up to date while a move waits for them. app.js does the same
  // for the account in use.
  async function follow() {
    const from = new Set(moves().map((m) => m.from));
    const due = list().map((e) => [e, V.seen.get(e.box.x)?.account]).filter(([e, a]) => e.box.x !== S.box?.x && a?.found && from.has(a.index) && loadWithdrawals(a.index).some((w) => !isFinal(w)));
    if (!due.length) return;
    let receipts;
    try { receipts = await api("api/op/v1/voided"); } catch { return; }
    for (const [, a] of due) {
      const wds = loadWithdrawals(a.index);
      applyWithdrawals(wds, receipts, a.balanceAt <= S.status?.batch ? a.nonce : 0, !!a.exitAt);
      saveWithdrawals(wds, a.index);
    }
  }

  // ---- a new account

  function create() {
    let name, program = false, own, bot;
    const pick = (p) => () => { program = p; own.className = p ? "" : "on"; bot.className = p ? "on" : ""; };
    const m = modal(
      h("h2", {}, "Open another account"),
      h("p", { class: "muted" }, "It belongs to the same wallet and starts empty. Its coins, positions and trading key are its own."),
      h("label", { class: "field" }, h("span", {}, "Name, only for you"),
        h("div", { class: "input" }, name = h("input", { maxlength: NAME, autocomplete: "off", placeholder: "Long term" }))),
      h("div", { class: "field" }, h("span", {}, "Who trades with it?"),
        h("div", { class: "seg" }, own = h("button", { type: "button", class: "on", onclick: pick(false) }, "I do"), bot = h("button", { type: "button", onclick: pick(true) }, "A trading program"))),
      h("div", { class: "actions" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        h("button", { class: "btn", type: "button", onclick: () => { m.close(); make(cleanName(name.value), program); } }, "Continue")));
    setTimeout(() => name.focus(), 30);
  }

  async function make(name, program) {
    try {
      const { pass } = await openKey({ title: "Your passcode", confirm: "Open the account",
        text: `The new account gets its own trading key, kept in this browser under the same passcode.${secondFactor() ? " It starts without your second factor: open it and turn it on under Account safety." : ""}` });
      const k = await generate();
      const box = await seal(k.key, { x: k.x, y: k.y }, pass, S.cfg.vault);
      keep(box, { name, program }); // before the wallet hears of it: a registered key must not get lost
      await register(box);
    } catch (e) { toast(e.message, "bad"); }
    draw();
  }

  async function register(box) {
    try {
      const out = await act("register", { x: box.x, y: box.y }, "Open another account", "Your wallet opens the account and becomes its owner.");
      keep(box, { sent: Date.now() });
      toast(`${out?.index !== undefined ? `Opened as account #${out.index}. You can use it from the next batch on.` : "Registration sent."}${owned(box) ? "" : " Download a backup of its key."}`, "ok");
    } catch (e) { toast(`The account is not open yet: ${e.message}`, "bad"); }
    await refresh(true);
    draw();
  }

  function rename(e) {
    let name;
    const done = () => { m.close(); keep(e.box, { name: cleanName(name.value) }); draw(); };
    const m = modal(h("h2", {}, `Name ${called(e)}`), h("p", { class: "muted" }, "Only this browser knows the name."),
      h("div", { class: "field input" }, name = h("input", { maxlength: NAME, value: e.name, autocomplete: "off", "aria-label": "Name", onkeydown: (k) => k.key === "Enter" && done() })),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        h("button", { class: "btn", type: "button", onclick: done }, "Save")));
    setTimeout(() => name.select(), 30);
  }

  // ---- the key of a trading program

  async function exportKey(e) {
    const { index } = seen(e);
    try {
      if (!(await ask(`Download the key of ${called(e)}?`, [
        h("p", {}, "The program signs with this file. It is not protected by your passcode: whoever has it can trade with this account, and lose its money in bad trades."),
        h("p", {}, "It reaches none of your other accounts, and a withdrawal still only pays your own wallet."),
        h("div", { class: "note warn" }, h("div", { "data-both": "" }, "Keep the file only on the computer where the program runs, and put into the account only what the program may use."))], { confirm: "Download the key", danger: true }))) return;
      const { secret } = await openKey({ box: e.box, title: `Unlock ${called(e)}`, confirm: "Unlock", text: "Enter the passcode of this account." });
      const a = h("a", { href: URL.createObjectURL(new Blob([`${secret}\n`], { type: "text/plain" })), download: keyFile(index) });
      document.body.append(a);
      a.click();
      a.remove();
      keep(e.box, { program: true });
      draw();
      const m = modal(h("h2", {}, "Start the program"),
        h("p", {}, "This lists the account's waiting orders with the exchange's terminal program. Your own program needs the same address, account number and file."),
        h("pre", { class: "cli", id: "botCommand" }, command(location.origin, S.cfg, index)),
        h("p", { class: "hint" }, `On Linux and Mac, first make the file yours alone: chmod 600 ${keyFile(index)}`),
        h("p", { class: "hint" }, "If the file may have been stolen: open the account here, cancel its orders, withdraw everything and use a new account. You can also lock it under Account safety."),
        h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => m.close() }, "Done")));
    } catch (err) { toast(err.message, "bad"); }
  }

  // ---- money between accounts

  // The vault takes a deposit only from the account's owner, so both have to be the same wallet's.
  const targets = () => list().filter((e) => e.box.x !== S.box?.x && seen(e)?.found && seen(e).inTree && seen(e).owner === S.account?.owner);

  function move() {
    let to, asset, amt, err, hint, unit, btn;
    const free = () => rows()[Number(asset.value)].free;
    const show = (v, i = Number(asset.value)) => fmt.fromUnits(v, coins()[i].decimals);
    const say = () => { hint.textContent = `Available: ${S.veil(show(free()))} ${coins()[Number(asset.value)].symbol}`; unit.textContent = coins()[Number(asset.value)].symbol; };
    const go = async () => {
      const i = Number(asset.value), v = fmt.toUnits(amt.value, coins()[i].decimals), t = targets().find((e) => e.box.x === to.value);
      if (!v) { err.textContent = "Enter an amount."; return; }
      if (v > free()) { err.textContent = "That is more than is available."; return; }
      if (!t) { err.textContent = "Choose the account it goes to."; return; }
      btn.disabled = true;
      m.close();
      try {
        const from = S.account.index, { w, rc } = await withdraw(i, v);
        saveMoves([...moves(), { from, to: seen(t).index, toX: t.box.x, asset: i, amount: v.toString(), nonce: w.nonce, seq: rc.seq }]);
        toast(`On its way to your wallet with batch #${rc.batch}. Then deposit it here with one click.`, "ok");
        draw();
      } catch (e) { toast(e.message, "bad"); }
    };
    const m = modal(h("h2", {}, `Move money out of ${called(current())}`),
      h("p", { class: "muted" }, "Two steps: the money is paid to your wallet with the next batch, then your wallet deposits it into the other account. It never leaves your hands."),
      h("label", { class: "field" }, h("span", {}, "To"), to = h("select", { class: "coin", "aria-label": "To account" }, targets().map((e) => h("option", { value: e.box.x }, called(e))))),
      h("label", { class: "field" }, h("span", {}, "Coin"), asset = h("select", { class: "coin", "aria-label": "Coin to move", onchange: () => say() }, coins().map((c, i) => h("option", { value: String(i), selected: i === 1 }, c.symbol)))),
      h("label", { class: "field" }, h("span", {}, "Amount"), h("div", { class: "input" }, amt = h("input", { inputmode: "decimal", placeholder: "0.00" }), unit = h("span", { class: "unit" }))),
      hint = h("p", { class: "hint" }), err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        btn = h("button", { class: "btn", type: "button", onclick: go }, "Move")));
    say();
  }

  async function arrive(m, name) {
    try {
      await act(m.asset === 0 ? "deposit" : "deposit-token", { index: m.to, amount: m.amount }, `Deposit into ${name}`, "");
      drop(m);
      toast(`Sent to ${name}. It counts once the next batch includes it.`, "ok");
      await refresh(true);
      draw();
    } catch (e) { toast(e.message, "bad"); }
  }

  function movesCard() {
    const ms = moves();
    if (!ms.length) return null;
    return h("div", { class: "mt" }, h("div", { class: "card", id: "between" }, h("h2", {}, "Money between your accounts"), ms.map((m) => {
      const e = list().find((x) => x.box.x === m.toX), name = e ? called(e) : `account #${m.to}`;
      const from = list().find((x) => seen(x)?.index === m.from);
      const st = stateOf(m, loadWithdrawals(m.from), from && seen(from).late);
      const close = h("button", { class: "btn-link", type: "button", onclick: () => drop(m) }, "Remove from this list");
      const text = { batch: `Step 1 of 2: waits for batch #${st.batch}, which pays it to your wallet.`,
        late: `It went over the exchange's daily limit. ${st.until ? `It is paid to your wallet from ${fmt.when(st.until)} on.` : "It is paid to your wallet later."}`,
        wallet: "Step 2 of 2: it is in your wallet.",
        undone: `Nothing was moved. ${st.why || ""}`, lost: "This browser no longer knows this withdrawal. Look at your wallet, then deposit it by hand." }[st.at];
      return h("div", { class: "between" },
        h("div", {}, h("b", {}, `${S.veil(fmt.fromUnits(m.amount, coins()[m.asset].decimals))} ${coins()[m.asset].symbol}`), ` from ${from ? called(from) : `account #${m.from}`} to ${name}`, h("div", { class: "muted small" }, text)),
        st.at === "wallet" ? h("div", { class: "row-btns" }, h("button", { class: "btn", type: "button", onclick: () => arrive(m, name) }, `Deposit into ${name}`), close) : st.at === "undone" || st.at === "lost" ? close : null);
    })));
  }

  // ---- the page itself

  function row(e) {
    const a = seen(e), f = V.seen.get(e.box.x)?.futures, used = e.box.x === S.box?.x, [zcd, usd] = coins(), shared = e.round || a?.round !== undefined;
    const amount = (k, c) => (a?.found ? [S.veil(fmt.fromUnits(a.balance[k], c.decimals)), BigInt(a.inbox[k]) > 0n ? h("div", { class: "muted small" }, `+ ${S.veil(fmt.fromUnits(a.inbox[k], c.decimals))} arriving`) : null] : "–");
    const state = !a ? "Checking…" : !a.found ? (shared ? "Opens when you pay in" : Date.now() - (e.sent || 0) < SENT ? "Registration sent" : "Not open yet") : !a.inTree ? "Opens with the next batch" : a.guard?.stop ? "Stopped: open it to see why" : a.exitAt ? "Leaving" : a.lock?.own ? "Locked" : "";
    const opening = async (ev) => { ev.target.disabled = true; await switchTo(e.box); };
    return h("tr", { class: used ? "mine" : "", "data-account": e.box.x },
      h("td", {}, h("div", {}, called(e)), shared ? h("a", { class: "pill blue", href: "#/vaults" }, "Shared vault") : null, e.program ? h("span", { class: "pill grey" }, "Trading program") : null, state ? h("div", { class: "muted small" }, state) : null),
      h("td", { class: "num" }, amount("base", zcd)),
      h("td", { class: "num" }, amount("quote", usd), f?.positions?.length ? h("div", { class: "muted small" }, `${S.veil(fmt.fromUnits((BigInt(f.equity) / 10000n) * 10000n, usd.decimals))} with ${f.positions.length === 1 ? "its open position" : `${f.positions.length} open positions`}`) : null),
      h("td", { class: "num" }, h("div", { class: "row-btns" },
        a && !a.found && state === "Not open yet" ? h("button", { class: "btn-link", type: "button", onclick: () => register(e.box) }, "Register") : null,
        false ? h("button", { class: "btn-link", type: "button", onclick: () => exportKey(e) }, "Key file") : null,
        a?.found && !owned(e.box) ? h("button", { class: "btn-link", type: "button", onclick: () => backup(e.box) }, "Backup") : null,
        h("button", { class: "btn-link", type: "button", onclick: () => rename(e) }, "Rename"),
        used ? h("span", { class: "pill ok" }, "In use") : h("button", { class: "btn btn-ghost", type: "button", onclick: opening }, "Open"))));
  }

  function view() {
    const es = list(), can = S.account?.found && S.account.inTree;
    return h("div", {},
      h("h1", {}, "Accounts"),
      h("p", { class: "lead" }, "Your wallet can own several accounts. Each has its own coins and positions, so a loss in one does not touch the others."),
      !es.length ? h("div", { class: "note info" }, h("div", {}, "Create your first trading key to begin. ", h("a", { href: "#/start" }, "Get started"))) :
        h("div", { class: "card", id: "accounts" }, h("div", { class: "card-head" }, h("h2", {}, "Your accounts"),
          h("div", { class: "row-btns" },
            targets().length && can ? h("button", { class: "btn btn-ghost", type: "button", onclick: move }, "Move money") : null,
            h("button", { class: "btn", type: "button", disabled: can ? null : true, onclick: create }, "Open another account"))),
          h("div", { class: "table-wrap" }, h("table", {},
            h("tr", {}, h("th", {}, "Account"), h("th", { class: "num" }, coins()[0].symbol), h("th", { class: "num" }, coins()[1].symbol), h("th", {})), es.map(row))),
          h("p", { class: "hint" }, "Orders, deposits and withdrawals on the other pages are for the account in use."),
          V.others.length ? h("p", { class: "hint", id: "elsewhere" }, `Your wallet also owns ${V.others.length === 1 ? "account" : "accounts"} ${V.others.map((i) => `#${i}`).join(", ")}, whose trading ${V.others.length === 1 ? "key is" : "keys are"} not in this browser. `,
            h("button", { class: "btn-link", type: "button", onclick: restore }, "Restore a backup")) : null),
      movesCard(),
      h("div", { class: "grid g2 mt" },
        h("div", { class: "card" }, h("h3", {}, "Keep a backup of each"),
          h("p", { class: "muted small" }, "Every account has its own trading key, so each needs its own backup. For a second factor, open the account and go to ", h("a", { href: "#/safety" }, "Account safety"), ".")),
        h("div", { class: "card" }, h("h3", {}, "Trading programs"),
          h("p", { class: "muted small" }, "Give each program an account of its own. Its key trades only there, and you limit what it can lose by what you put in. Its key file is left out here: a program cannot reach this demo, which runs only in your browser."))));
  }

  const letGo = (xs) => save(all().filter((e) => !xs.includes(e.box.x)));

  return { view, refresh, keep, letGo, list, label: () => label(current(), S.account?.found ? S.account.index : null), several: () => list().length > 1 };
}

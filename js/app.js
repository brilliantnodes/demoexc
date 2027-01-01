// Zycord Exchange front end (Stage 2, spot). Plain modules, no build step, no third-party code.
import * as fmt from "./format.js";
import * as ks from "./keystore.js";
import * as sf from "./secondfactor.js";
import { authenticators, codeInput, digits } from "./authenticator.js";
import * as signer from "./signer.js";
import { ZcdWallet, SandboxWallet, sleep } from "./wallet.js";
import { render as renderMarkdown } from "./markdown.js";
import { applyReceipts } from "./receipts.js";
import { applyStates, describe, orderNumbers, waiting as waitingOrders } from "./orders.js";
import { advanced as advancedOrders } from "./advanced.js";
import { automatic as automaticTrading } from "./automatic.js";
import { GRID, REGULAR, hurry } from "./autoplan.js";
import { runner } from "./runner.js";
import { RULE } from "./rules.js";
import { rulesForm } from "./rulesform.js";
import { TRAIL } from "./programs.js";
import { across, assetsOf, isCoin, lotsIn, marketOf, named } from "./coins.js";
import { adopt, ask as askWaiting, keep } from "./elsewhere.js";
import { mainOf, placeOf, send as sendMove } from "./isolated.js";
import { covers, left, marketOrder, needs, replacement, worse } from "./ticket.js";
import { ownInTheWay } from "./ownorder.js";
import { AMOUNT_STEP, stepper } from "./stepper.js";
import { cancelAll, inParts } from "./bulk.js";
import { convertPage } from "./convert.js";
import { choiceOf, endField, localText } from "./enddate.js";
import { mostLots, share, sizeBar } from "./sizebar.js";
import { kindOf, LOSS } from "./stops.js";
import { marketChart } from "./chart.js";
import { depthChart } from "./depth.js";
import { arranger } from "./panels.js";
import { words } from "./reasons.js";
import { live as liveFeed } from "./feed.js";
import { contracts, futuresPage } from "./futures.js";
import { words as guardWords } from "./guard.js";
import { sharedVaults } from "./sharedvaults.js";
import { inheritance } from "./heirs.js";
import { dollarBridge } from "./bridge.js";
import { checkPage } from "./checkpage.js";
import { proofsPage } from "./proofspage.js";
import { taxPage } from "./taxpage.js";
import { passkeyWallet } from "./passkeywallet.js";
import { requests } from "./requests.js";
import { ask as askNotices, BELOW, FINE, look, RISK, RISK_ALONE, WARN, words as warningWords } from "./warnings.js";
import { alerts as makeAlerts } from "./alerts.js";
import { phoneAlerts } from "./phonealerts.js";
import { settings } from "./settings.js";
import { secretPhrase } from "./phrase.js";
import { settingsPage } from "./settingspage.js";
import { privacyPage } from "./privacy.js";
import { currencies } from "./currency.js";
import { autoLock } from "./autolock.js";
import { shortcuts } from "./shortcuts.js";
import { translation } from "./lang.js";
import { languageButton } from "./langbutton.js";
import { wordingReport } from "./wording.js";
import { footer } from "./footer.js";
import { infoPages } from "./infopages.js";
import { group, grouper } from "./grouping.js";
import { marketInfo } from "./markets.js";
import { mid } from "./holdings.js";
import { walletPage } from "./walletpage.js";
import { whatIfPage } from "./whatifpage.js";
import { studyPage } from "./studypage.js";
import { referralsPart } from "./referrals.js";
import { recordPage } from "./record.js";
import { rewardsPage } from "./rewards.js";
import { qualityPage } from "./qualitypage.js";
import { label as accountLabel, subAccounts } from "./subaccounts.js";
import { triggerOrder } from "./trigger.js";
import { applyWithdrawals, describe as describeWithdrawal, isFinal, record as withdrawalRecord } from "./withdrawals.js";

// ---------------------------------------------------------------- tiny DOM helper

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- state

const prefs = settings();
const S = {
  cfg: null,
  wallet: null,
  box: null, // sealed trading key
  key: null, // unlocked key (hex), memory only
  account: null,
  book: { bids: [], asks: [] }, // of ZCD
  books: {}, // of the other coins, by market
  spot: 0, // the coin on the Trade page: 0 is ZCD, any other its market's number
  status: null,
  side: 1,
  orderPrice: "",
  orderType: prefs.get().usual.spot, // "limit", "market", "stop" or "more"
  stop: { trig: "", then: "market" }, // a stop order's trigger, and whether it trades "market" or at a price of the trader's own ("limit")
  end: { choice: "", text: "" }, // how long a limit order waits (enddate.js)
  route: "start",
  depositAsset: 0, // the coin chosen in each menu, by its asset number (coins.js)
  withdrawAsset: 0,
  moves: null, // deposits and withdrawals the server read from the vault
  // veil is what stands on the page for an amount that is the trader's own: dots while they hide their balances.
  hides: () => prefs.get().hide,
  veil: (text) => (S.hides() ? "••••••" : text),
};

let asking = 0; // requests without an answer yet
const api = async (path, opts = {}) => {
  let resp, out;
  asking++;
  try {
    resp = await fetch(path, opts);
    out = await resp.json().catch(() => ({}));
  } finally { asking--; }
  if (!resp.ok && resp.status !== 422) throw Object.assign(new Error(out.error || out.reason || `${path}: ${resp.status}`), { status: resp.status });
  return out;
};
const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const A = () => S.cfg.assets;
const zcd = (v, keep = 2) => fmt.fromUnits(v, A().base.decimals, keep);
const tusd = (v, keep = 2) => fmt.fromUnits(v, A().quote.decimals, keep);
const live = () => S.cfg.mode === "live";
const coins = () => [A().base, A().quote]; // the pair
const assets = () => assetsOf(S.cfg); // with the other coins
const assetOf = (asset) => assets().find((c) => c.asset === asset);

// ---------------------------------------------------------------- toasts and modals

function toast(msg, kind = "") {
  const t = h("div", { class: `toast ${kind}` }, msg);
  $("toasts").append(t);
  setTimeout(() => t.remove(), kind === "bad" ? 9000 : 5000);
}

function modal(...content) {
  const wrap = $("modal");
  wrap.replaceChildren(h("div", { class: "modal", role: "dialog", "aria-modal": "true" }, ...content));
  wrap.hidden = false;
  return { close: () => { wrap.hidden = true; wrap.replaceChildren(); } };
}

function ask(title, body, { confirm = "Continue", danger = false, typed = null } = {}) {
  return new Promise((resolve) => {
    let input = null;
    const ok = h("button", { class: `btn ${danger ? "btn-warn" : ""}`, type: "button", disabled: typed ? true : null }, confirm);
    const m = modal(
      h("h2", {}, title),
      ...(Array.isArray(body) ? body : [body]),
      typed ? h("label", { class: "field" }, h("span", {}, `Type ${typed} to confirm`),
        h("div", { class: "input" }, input = h("input", { autocomplete: "off", oninput: () => { ok.disabled = input.value.trim().toUpperCase() !== typed; } }))) : null,
      h("div", { class: "actions" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); resolve(false); } }, "Cancel"), ok));
    ok.addEventListener("click", () => { m.close(); resolve(true); });
  });
}

function waiting(title, text) {
  const p = h("p", { class: "muted" }, text);
  const m = modal(h("div", { class: "spinner" }), h("h2", { class: "center" }, title), p);
  return { ...m, say: (t) => { p.textContent = t; } };
}

// sure asks once more before a step, if the trader wants that (settings.js SURE). `always` asks in any case.
const sure = (step, title, body, options, always = false) => (always || prefs.get().sure[step] ? ask(title, body, options) : Promise.resolve(true));

const language = translation();
language.use(prefs.get().lang);
languageButton({ button: $("langBtn"), h, prefs, language, toast });
// Somebody whose language has a decimal comma types 1,5. The page writes 1.5, so the comma turns into that as it is typed.
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.inputMode !== "decimal" || !el.value.includes(",") || !fmt.commaDecimal(document.documentElement.lang)) return;
  const at = el.selectionStart, was = el.value;
  el.value = fmt.typedAmount(was);
  if (el.value.length === was.length) el.setSelectionRange(at, at);
}, true);
const alerts = makeAlerts({ prefs, name: () => document.title, say: language.say });
const phone = phoneAlerts({ h, S, post, modal, toast, prefs, book: () => alerts.book(S.cfg.vault), unlock: () => unlockKey(), draw: (soft) => draw(soft),
  sign: (key, r) => signer.signAlerts(key, S.cfg.chainId, S.cfg.vault, r) });
const money = currencies({ api, prefs, offered: () => !!S.cfg?.rates });

// The phrase must not be a passcode. Only a key without a second factor can be tried here; openKey looks at the others.
const phrase = secretPhrase({ h, modal, ask, toast, draw: () => draw(), opens: async (text) => {
  for (const { box } of accounts.list()) if (ks.valid(box) && !own.owns(box) && await ks.open(box, text).then(() => true, () => false)) return true;
  return false;
} });

// ---------------------------------------------------------------- trading key

const validBox = (box) => ks.valid(box) || (sf.valid(box) && ks.valid({ ...box, v: 1 }));

// openKey asks for what opens a stored trading key, the one in use unless `box` is another account's:
// the passcode, and with the second factor on the authenticator's code or the passkey (or the recovery code).
function openKey({ title, text, confirm, box = S.box }) {
  if (own.owns(box)) return own.openKey(box);
  const second = sf.method(box), app = second === "authenticator", phone = box.passkey?.phone && !sf.handheld();
  const without = app ? "I do not have my authenticator: use the recovery code" : "I do not have my passkey: use the recovery code";
  return new Promise((resolve, reject) => {
    let pass, now, nowField, code, codeField, scan, other, err, btn;
    let recovery = false, share = null, mine = 0;
    const label = () => (second === "passkey" && !recovery ? `${confirm} with passkey` : confirm);
    const go = async () => {
      err.textContent = "";
      if (!pass.value) { err.textContent = "Enter your passcode."; return; }
      if (recovery && !sf.plainCode(code.value)) { err.textContent = "A recovery code has 25 letters and digits."; return; }
      const six = digits(now?.value);
      if (app && !recovery && !share && !six) { err.textContent = "The code has six digits."; return; }
      btn.disabled = true;
      btn.textContent = second === "passkey" && !recovery ? "Follow your device…" : "Opening…";
      try {
        if (app && !recovery && !share) { // once only: after a mistyped passcode the code need not be given again
          const got = await codes.open(box.authenticator.id, six).catch((e) => { mine++; throw e; });
          share = got.share;
          now.disabled = true;
          if (got.wrong > mine) toast(`${got.wrong} wrong codes were tried since you last opened this key. If that was not you, somebody has a copy of the key's file: turn the second factor off and on again.`, "bad");
        }
        const key = second ? await sf.openProtected(box, pass.value, recovery ? { code: code.value } : { share }) : { secret: await ks.open(box, pass.value) };
        const pub = await signer.publicKey(key.secret);
        if (pub.x !== box.x || pub.y !== box.y) throw new Error("The stored key does not match its public key.");
        const out = { ...key, pass: pass.value };
        m.close();
        if (phrase.is(out.pass)) toast("Your anti-phishing phrase is also your passcode, and it is shown on the screen. Change the phrase under Account safety.", "bad");
        resolve(out);
      } catch (e) { err.textContent = e.message; }
      btn.disabled = false;
      btn.textContent = label();
    };
    const enter = (e) => e.key === "Enter" && !btn.disabled && go();
    const m = modal(
      h("h2", {}, title), phrase.strip(), h("p", { class: "muted" }, text),
      h("label", { class: "field" }, h("span", {}, "Passcode"),
        h("div", { class: "input" }, pass = h("input", { type: "password", autocomplete: "current-password", onkeydown: enter }))),
      app ? nowField = h("label", { class: "field" }, h("span", {}, "Six digits from your authenticator app"),
        h("div", { class: "input" }, now = codeInput(h, enter))) : null,
      scan = h("p", { class: "hint", hidden: !phone }, sf.PHONE),
      codeField = h("label", { class: "field", hidden: true }, h("span", {}, "Recovery code"),
        h("div", { class: "input" }, code = h("input", { class: "mono", autocomplete: "off", spellcheck: "false", placeholder: "XXXXX-XXXXX-XXXXX-XXXXX-XXXXX", onkeydown: enter }))),
      err = h("div", { class: "err" }),
      second ? other = h("button", { class: "btn-link small", type: "button", onclick: () => {
        recovery = !recovery;
        codeField.hidden = !recovery;
        if (app) nowField.hidden = recovery;
        scan.hidden = !phone || recovery;
        other.textContent = !recovery ? without : app ? "Use the authenticator app" : "Use the passkey";
        btn.textContent = label();
        err.textContent = "";
      } }, without) : null,
      h("div", { class: "actions" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); reject(new Error("The trading key stays locked.")); } }, "Cancel"),
        btn = h("button", { class: "btn", type: "button", onclick: go }, label())));
    setTimeout(() => { if (document.activeElement !== now) pass.focus(); }, 30); // not from under someone who types already
  });
}

// The passcode's window has said itself why the key stays locked; a passkey has no window here.
const notOpened = (e) => { if (own.owns(S.box)) toast(e.message, "bad"); };

async function unlockKey() {
  if (S.key) return S.key;
  if (!S.box) throw new Error("Create your trading key first.");
  const { secret } = await openKey({ title: "Unlock your trading key", confirm: "Unlock",
    text: "Enter the passcode you chose when you created it. The key stays in this browser and is kept in memory only while this page is open." });
  S.key = secret;
  renderChrome();
  refreshElsewhere().then(() => draw(true));
  return secret;
}

function keepBox(box) {
  ks.save(box);
  accounts.keep(box);
  S.box = box;
  draw();
}

const unlocked = new Map(); // the keys of accounts that were in use and unlocked, memory only

// useAccount changes to another account of this browser. It waits until nothing asked for the old one is still on
// its way, so that no answer is taken for the new one's.
async function useAccount(box) {
  while (ticking || asking) await new Promise((r) => setTimeout(r, 30));
  ticking = true;
  const waits = run.running().length > 0;
  try {
    if (S.key) unlocked.set(S.box.x, S.key);
    ks.save(box);
    S.box = box;
    S.key = unlocked.get(box.x) || null;
    S.account = null;
    S.pnl = null;
    listedAt = noticesAt = pnlAt = 0;
    futures.forget();
    await Promise.all([refreshAccount(), futures.refresh(), refreshPnl()]);
  } finally { ticking = false; }
  draw();
  toast(`You now use ${accounts.label()}.`, "ok");
  if (waits) toast("The orders at work in the other account wait until you open it again.");
}

function lockKeys(why = "Trading key locked.") {
  S.key = null;
  unlocked.clear();
  draw();
  toast(why);
}

// The key locks itself after a time without use (autolock.js), but never under orders at work in this page.
const after = (m) => (m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);
const idle = autoLock({ minutes: () => prefs.get().lock, open: () => !!S.key || unlocked.size > 0, busy: () => run.needy().length > 0,
  lock: (m) => lockKeys(`Your trading key is locked: nobody used this page for ${after(m)}. You can change that time under Settings.`),
  stays: () => { toast("Your trading key stays unlocked, because orders at work in this page need it. It locks when they have ended."); draw(true); } });

const codes = authenticators({ h, modal, post, on: () => S.cfg.authenticator, test: () => !live() });

// What this site and the key are called on the trader's device.
const siteName = () => ("Zycord software demo");
const keyName = () => `Trading key ${S.box.x.slice(2, 10)}`;

// addAuthenticator turns the second factor on with an authenticator app, addPasskey with a passkey. Then
// comes a recovery code. Nothing is stored until the trader has shown that they wrote it down.
async function addAuthenticator() {
  try {
    if (!(await ask("Protect your trading key with an authenticator app?", [
      h("p", {}, "From then on it takes two things to unlock your trading key: your passcode, and the six digits that an app on your phone shows. Someone who copies this browser's files and knows your passcode still cannot trade for you."),
      h("p", { class: "muted" }, "You need an authenticator app: Google Authenticator, Microsoft Authenticator, Authy or another one. They are free.")], { confirm: "Continue" }))) return;
    const { secret, pass } = await openKey({ title: "Your passcode first", confirm: "Continue", text: "The app's code is added to it, so you will need both." });
    const app = await codes.setUp(siteName(), keyName());
    if (!app) return;
    const code = sf.newCode();
    const box = await sf.protectWithCode(secret, S.box, pass, app, code);
    if (!(await showCode(code, true))) {
      codes.forget(app.id, app.share);
      toast("The second factor is not on. You can delete the new entry in your authenticator app.", "bad");
      return;
    }
    keepBox(box);
    toast("The second factor is on. Download a new backup and delete older ones: they open with the passcode alone.", "ok");
  } catch (e) { toast(e.message, "bad"); }
}

// wherePasskey asks for the place of the new passkey: true for a phone, false for here, null for none.
const wherePasskey = () => new Promise((resolve) => {
  const pick = (v) => () => { m.close(); resolve(v); };
  const m = modal(h("h2", {}, "Protect your trading key with a passkey?"),
    h("p", {}, "From then on it takes two things to unlock your trading key: your passcode, and this computer's own screen lock, your phone or a security key. Someone who copies this browser's files and knows your passcode still cannot trade for you."),
    h("p", {}, "You will be asked twice: once to make it, once to check that it works."),
    sf.handheld() ? h("div", { class: "choices" }, h("button", { class: "btn", type: "button", onclick: pick(false) }, "Continue")) : [h("p", {}, "Where do you want to keep it?"), h("div", { class: "choices" },
      h("button", { class: "btn", type: "button", onclick: pick(true) }, "On my phone, with a QR code"),
      h("button", { class: "btn btn-ghost", type: "button", onclick: pick(false) }, "On this computer or a security key"))],
    h("p", { class: "hint" }, "The phone needs a screen lock, and an iPhone needs iOS 18.4 or newer."),
    h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: pick(null) }, "Cancel")));
});

async function addPasskey() {
  const no = sf.obstacle();
  if (no) { toast(no, "bad"); return; }
  try {
    const phone = await wherePasskey();
    if (phone === null) return;
    const { secret, pass } = await openKey({ title: "Your passcode first", confirm: "Continue", text: "The passkey is added to it, so you will need both." });
    const w = waiting("Follow your browser and device", phone ? sf.PHONE : "Choose this computer or a security key.");
    let passkey;
    try {
      passkey = await sf.createPasskey(keyName(), siteName(), phone);
    } finally { w.close(); }
    const code = sf.newCode();
    const box = await sf.protect(secret, S.box, pass, passkey, code);
    if (!(await showCode(code))) { toast("The second factor is not on. You can delete the new passkey on your device.", "bad"); return; }
    keepBox(box);
    toast("The second factor is on. Download a new backup and delete older ones: they open with the passcode alone.", "ok");
  } catch (e) { toast(e.message, "bad"); }
}

function showCode(code, app = false) {
  return new Promise((resolve) => {
    let again, err;
    const m = modal(h("h2", {}, "Write down your recovery code"),
      h("p", {}, app ? "If you lose your phone or the app, this code and your passcode open your trading key. Keep it on paper, away from this computer. It is shown only now." :
        "If you lose the passkey, this code and your passcode open your trading key. Keep it on paper, away from this computer. It is shown only now."),
      h("p", { class: "code mono", id: "recoveryCode" }, code),
      h("label", { class: "field" }, h("span", {}, "Type its last five characters"),
        h("div", { class: "input" }, again = h("input", { class: "mono", autocomplete: "off", spellcheck: "false" }))),
      err = h("div", { class: "err" }),
      h("p", { class: "hint" }, app ? "Without the app and the code, the key is lost, but not your money: your wallet can ask for your exit from Account safety." :
        "Without the passkey and the code, the key is lost, but not your money: your wallet can ask for your exit from Account safety."),
      h("div", { class: "actions" },
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); resolve(false); } }, "Cancel"),
        h("button", { class: "btn", type: "button", onclick: () => {
          if (again.value.trim().toUpperCase() !== code.slice(-5)) { err.textContent = "Those are not its last five characters."; return; }
          m.close();
          resolve(true);
        } }, "I wrote it down")));
  });
}

async function removeSecond() {
  const app = S.box.authenticator;
  try {
    const { secret, pass, share } = await openKey({ title: "Turn off the second factor?", confirm: "Turn off",
      text: "Your passcode alone will then unlock your trading key. To move to another phone or security key, turn it off here and on again." });
    keepBox({ ...(await ks.seal(secret, S.box, pass, S.box.vault)), created: S.box.created });
    if (app) codes.forget(app.id, share);
    toast(app ? "The second factor is off. You can delete the entry in your authenticator app." : "The second factor is off. You can delete the passkey on your device.", "ok");
  } catch (e) { toast(e.message, "bad"); }
}

function createKey() {
  if (own.on()) { own.again(); return; }
  let p1, p2, err, btn;
  const go = async () => {
    if (p1.value.length < 10) { err.textContent = "Use at least 10 characters."; return; }
    if (p1.value !== p2.value) { err.textContent = "The two passcodes differ."; return; }
    if (phrase.is(p1.value)) { err.textContent = "That is your anti-phishing phrase, which is shown on the screen. Choose another passcode."; return; }
    btn.disabled = true;
    btn.textContent = "Creating…";
    try {
      const k = await signer.generate();
      const box = await ks.seal(k.key, { x: k.x, y: k.y }, p1.value, S.cfg.vault);
      S.key = k.key;
      m.close();
      keepBox(box);
      toast("Trading key created. Download a backup and turn on the second factor in Account safety.", "ok");
      refreshAccount();
      draw();
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = "Create trading key";
    }
  };
  const m = modal(
    h("h2", {}, "Create your trading key"), phrase.strip(),
    h("p", {}, "Your trading key signs your orders and withdrawals right here in your browser. It is not your wallet key."),
    h("ul", { class: "small muted" },
      h("li", {}, "It can trade for your account, but withdrawals and exits always pay your own wallet."),
      h("li", {}, "It is stored in this browser, locked with a passcode only you know."),
      h("li", {}, "If you think it was stolen, lock your account from Account safety.")),
    h("label", { class: "field" }, h("span", {}, "Choose a passcode"), h("div", { class: "input" }, p1 = h("input", { type: "password", autocomplete: "new-password" }))),
    h("label", { class: "field" }, h("span", {}, "Repeat it"), h("div", { class: "input" }, p2 = h("input", { type: "password", autocomplete: "new-password", onkeydown: (e) => e.key === "Enter" && go() }))),
    err = h("div", { class: "err" }),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
      btn = h("button", { class: "btn", type: "button", onclick: go }, "Create trading key")));
  setTimeout(() => { if (document.activeElement !== p2) p1.focus(); }, 30); // not from under someone who types already
}

function restoreKey() {
  const file = h("input", { type: "file", accept: "application/json,.json" });
  let err;
  const m = modal(
    h("h2", {}, "Restore a trading key"), phrase.strip(),
    h("p", { class: "muted" }, "Choose the backup file you downloaded. You will need its passcode to use it."),
    file, err = h("div", { class: "err" }),
    h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Close")));
  file.addEventListener("change", async () => {
    try {
      const box = JSON.parse(await file.files[0].text());
      if (!validBox(box)) throw new Error("This is not a Zycord trading key backup.");
      if (box.vault !== S.cfg.vault) throw new Error("This backup is for another vault. It opens no account here.");
      m.close();
      accounts.keep(box);
      unlocked.delete(box.x); // the backup may have another passcode
      if (S.box?.x === box.x) S.key = null;
      if (S.box) await useAccount(box);
      else { keepBox(box); refreshAccount().then(() => draw()); }
      toast("Backup restored. Unlock it to trade.", "ok");
    } catch (e) { err.textContent = e.message; }
  });
}

function downloadBackup(box = S.box) {
  const blob = new Blob([JSON.stringify(box, null, 2)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `zycord-trading-key-${box.x.slice(2, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  toast({ authenticator: "Backup downloaded. It opens with your passcode and your authenticator or recovery code.",
    passkey: "Backup downloaded. It opens with your passcode and your passkey or recovery code." }[sf.method(box)] || "Backup downloaded. It is encrypted with your passcode; keep both safe.");
}

// ---------------------------------------------------------------- owner wallet actions

async function connectWallet() {
  if (!live()) return;
  if (S.wallet.connected) {
    if (await ask("Disconnect your wallet?", h("p", {}, "This site will no longer be able to ask your wallet for anything until you connect again."), { confirm: "Disconnect" })) {
      await S.wallet.disconnect().catch(() => {});
      renderChrome();
      draw();
    }
    return;
  }
  const w = waiting("Approve in your Zycord wallet", "Asking your wallet…");
  try {
    await S.wallet.connect(() => w.say("Your Zycord wallet now shows a connection request from this site. Check the address shown there and approve it. To let this site ask for registrations, locks and exit requests, also allow intents for it in Settings, Site connections."));
    w.close();
    toast("Wallet connected.", "ok");
  } catch (e) {
    w.close();
    modal(h("h2", {}, "Could not connect"), h("p", {}, e.message), howToConnect(),
      h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => $("modal").hidden = true }, "OK")));
  }
  renderChrome();
  draw();
}

function howToConnect() {
  return h("div", { class: "note info" }, h("div", {},
    h("b", {}, "How to connect: "),
    "start your wallet with ", h("code", {}, "zcd ui --key YOUR.key"), ", unlock it, open Settings and turn on ",
    h("b", {}, "Site connections"), ". Then press Connect wallet here and approve the request on the wallet's screen."));
}

// commandOnly shows the command for a call that the wallet program cannot take from a page.
const commandOnly = (req) => new Promise((_, reject) => {
  const m = modal(h("h2", {}, req.title),
    h("div", { class: "note warn" }, "Your Zycord wallet cannot take this step from a page yet. This does it from the command line."),
    h("pre", { class: "cli" }, req.cli),
    h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => { m.close(); reject(new Error("Not sent from this page.")); } }, "Close")));
});

const asks = requests({ api, cfg: () => S.cfg });

// act runs one owner-wallet action and resolves when the wallet (or the sandbox) has sent it.
// An heir's steps are for an account that is not the one in use (other).
async function act(action, params, title, explain, { other = false } = {}) {
  if (live() && !other && params.index !== undefined && S.box) asks.sameAccount(S.box.x, params.index);
  if (own.on()) return own.act(action, params);
  if (!live()) {
    const nums = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v]));
    return S.wallet.act({ action, ...nums });
  }
  const req = await asks.get(action, params);
  if (title) req.title = title;
  if (!req.body) await commandOnly(req); // it goes on no further
  if (!S.wallet.connected) {
    await new Promise((resolve, reject) => {
      const m = modal(h("h2", {}, req.title), h("p", {}, explain),
        h("div", { class: "note warn" }, "Your Zycord wallet is not connected, so this page cannot ask it to sign."), howToConnect(),
        h("details", { class: "cli" }, h("summary", {}, "Or do it from the command line"), h("pre", {}, req.cli)),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); reject(new Error("Not sent.")); } }, "Close"),
          h("button", { class: "btn", type: "button", onclick: () => { m.close(); connectWallet().then(() => S.wallet.connected ? resolve() : reject(new Error("Not sent."))); } }, "Connect wallet")));
    });
  }
  const w = waiting("Approve in your Zycord wallet", "Sending the request to your wallet…");
  try {
    const out = await S.wallet.send(req.body, () => w.say(`Your wallet shows "${req.title}". Check what it says will happen, then approve it there.`));
    w.close();
    if (out.uncertain) toast("Sent, but the wallet got no clear answer. It may still go through: check again in a minute.");
    return out;
  } catch (e) {
    w.close();
    throw e;
  }
}

// ---------------------------------------------------------------- data refresh

let asked = 0, told = 0; // refreshAccount's questions in their order, and the newest one that was answered

async function refreshAccount() {
  if (!S.box) { S.account = null; return; }
  const { x } = S.box, turn = ++asked;
  let next;
  try {
    const [account] = await Promise.all([api(`api/account?x=${x}&y=${S.box.y}`), own.refresh()]);
    // Somebody else may have registered this wallet's trading key first. Such an account is not the customer's.
    next = own.owns(S.box) && account.found && !own.mine(account) ? { found: false, taken: true, x, heir: account.heir } : { ...account, x };
    next.wallet ||= own.holds();
  } catch (e) {
    // Nothing was learned about the account: keep what this page last knew of it.
    next = S.account?.x === x ? { ...S.account, error: e.message } : { found: false, x, error: e.message };
  }
  // An answer that was overtaken says what was true before: "no account" to somebody who has just registered.
  if (turn < told) return;
  told = turn;
  S.account = next;
}

// refreshBook reads ZCD's book, whose middle says what ZCD is worth, and that of the coin on the Trade page.
async function refreshBook() {
  const id = S.route === "trade" ? S.spot : 0;
  const read = (m) => api(`api/op/v1/book/${m}`).then((b) => b && { ...b, readAt: Date.now() }).catch(() => null); // null: keep the last book
  const [zcdBook, other] = await Promise.all([read(0), id ? read(id) : null]);
  if (zcdBook) S.book = zcdBook;
  if (other) S.books[id] = other;
  if (id === S.spot && (id ? other : zcdBook)) spotDepth.whole(book());
}
const book = () => (S.spot ? S.books[S.spot] || { bids: [], asks: [] } : S.book);

// markOf is the price now of a market, which the price signers sign; null if it has none.
const markOf = (market) => futures.marketsNow()?.find((m) => m.id === market)?.mark || null;
// worthOf is what one of a coin's lots counts as in tUSD units: the price now, or the middle of its book. null: nobody says.
const worthOf = (market) => { const mark = market && markOf(market); return mark ? BigInt(mark) : mid(market ? S.books[market] : S.book); };

// feed brings the book and the trades of the market on the screen as they change.
const feed = liveFeed("api/op/v1/feed", (name, data) => {
  if (S.route === "futures") futures.tell(name, data);
  else if (name === "trades") spotChart.tell(data.market, data.trades);
  else {
    data.readAt = Date.now();
    if (data.market) S.books[data.market] = data; else S.book = data;
    if (S.route === "convert") S.refreshTicket?.();
    else if (data.market === S.spot) { spotDepth.tell(data); redraw("book", spotBook); }
  }
});

// redraw draws one card again, unless the trader is pressing something in it.
function redraw(id, card) {
  const old = document.getElementById(id);
  if (old && !old.matches(":active")) old.replaceWith(card());
}

// refreshMarket reads the book of the page that shows one.
const refreshMarket = () => (S.route === "heir" ? heirs.refresh() : S.route === "check" ? check.refresh() : S.route === "proofs" ? proofs.refresh() : S.route === "accounts" ? accounts.refresh() : S.route === "vaults" ? Promise.all([vaults.refresh(), record.refreshRounds()]) : S.route === "record" ? record.refresh() : S.route === "trade" || S.route === "convert" || S.route === "whatif" ? refreshBook() : S.route === "futures" ? futures.refresh() : S.route === "fees" ? referrals.refresh() : S.route === "rewards" ? rewards.refresh() : S.route === "quality" ? quality.refresh() : showsMoves() ? Promise.all([refreshBook(), refreshMoves(), S.route === "wallet" ? wallet.refreshGains() : bridge.refresh()]) : null);

// refreshMoves reads the account's deposits and withdrawals, for the pages that list them.
const showsMoves = () => S.route === "wallet" || S.route === "funds";
async function refreshMoves() {
  if (!S.box || !S.account?.found) return;
  const { index } = S.account;
  try {
    const out = await api(`api/moves?x=${S.box.x}&y=${S.box.y}`);
    if (out.found) S.moves = { ...out, index };
  } catch { /* keep the last list */ }
}

// refreshPnl reads what the account traded and paid as funding, for the chart, the positions and the wallet page.
let pnlAt = 0;
async function refreshPnl() {
  if (!S.box || !S.account?.found || Date.now() - pnlAt < 8000) return;
  pnlAt = Date.now();
  const { index } = S.account;
  try { S.pnl = { ...await api(`api/pnl?x=${S.box.x}&y=${S.box.y}`), index }; } catch { /* keep the last */ }
}

// refreshVoided asks the operator which accepted orders and withdrawals it has voided or filled
// otherwise since, and tells the trader about their own.
async function refreshVoided() {
  if (!S.account?.found || !(loadOrders().length || loadWithdrawals().some((w) => !isFinal(w)))) return;
  // Read before the question, and only from a settled batch (withdrawals.js).
  const { balanceAt, exitAt } = S.account;
  const nonce = balanceAt <= S.status?.batch ? S.account.nonce : 0;
  let receipts;
  try { receipts = await api("api/op/v1/voided"); } catch { return; /* asked again at the next tick */ }
  const wds = loadWithdrawals();
  if (wds.some((w) => !isFinal(w))) {
    const undone = applyWithdrawals(wds, receipts, nonce, !!exitAt);
    saveWithdrawals(wds);
    for (const w of undone.slice(-3)) toast(`Your withdrawal of ${withdrawn(w)}: ${describeWithdrawal(w).note}`, w.voided ? "bad" : "ok");
  }
  const orders = loadOrders();
  const news = applyReceipts(orders, receipts);
  if (!news.length) return;
  news.forEach((o) => { delete o.book; }); // asked again right after (refreshWaiting)
  saveOrders(orders);
  for (const o of news.slice(-3)) {
    const u = unit(o);
    toast(`Your order to ${o.side === 1 ? "buy" : "sell"} ${u.amt(o.qty)} ${u.sym} changed. ${describe(o, u.amt, u.sym).note}`, "bad");
  }
}

// refreshWaiting asks the operator what became of the trader's orders that rested in the book.
async function refreshWaiting() {
  const seqs = S.account?.found ? waitingOrders(loadOrders()).map((o) => o.seq) : [];
  if (!seqs.length) return;
  const settled = S.status?.batch; // read before the question: what it covers cannot change any more
  const states = [];
  try { for (let i = 0; i < seqs.length; i += 100) states.push(...await api(`api/op/v1/orders?seq=${seqs.slice(i, i + 100).join(",")}`)); } catch { return; /* asked again at the next tick */ }
  const orders = loadOrders();
  const news = applyStates(orders, states, seqs, settled).filter(({ o }) => !gridOf(o)); // its card counts what a grid trades
  saveOrders(orders);
  for (const { o, good, ended } of news.slice(-3)) {
    const u = unit(o);
    const { result, note } = describe(o, u.amt, u.sym);
    const text = `Your order to ${o.side === 1 ? "buy" : "sell"} ${u.amt(o.qty)} ${u.sym}: ${note || result}`;
    toast(text, good ? "ok" : ended ? "" : "bad");
    alerts.tell(good || ended ? "good" : "bad", text, "orders");
  }
}

// refreshElsewhere asks the operator for the account's waiting orders, which may have been placed
// from another device. The request is signed, so it needs the unlocked trading key.
let listedAt = 0;
async function refreshElsewhere() {
  const acct = S.account?.inTree ? S.account.index : null; // before that the operator may not know it yet
  if (!S.key || acct === null || Date.now() - listedAt < 30000) return;
  listedAt = Date.now();
  const key = S.key;
  try {
    const listed = await askWaiting(acct, Math.floor(Date.now() / 1000),
      async (time) => (await signer.signWaiting(key, S.cfg.chainId, S.cfg.vault, { acct, time })).sig, (body) => post("api/op/v1/waiting", body));
    const orders = loadOrders();
    if (S.account?.index === acct && adopt(orders, listed, (m) => named(S.cfg, m)).length) saveOrders(orders);
  } catch { /* asked again later */ }
}

// refreshNotices asks for the messages the compliance desk has sent to this account. It is signed
// too. An exchange without the desk has no such list: then the page asks only now and then.
let noticesAt = 0;
async function refreshNotices() {
  const acct = S.account?.inTree ? S.account.index : null;
  if (S.notices && S.notices.acct !== acct) S.notices = null;
  if (!live() || !S.key || acct === null || !S.cfg.futures.length || Date.now() < noticesAt) return; // the sandbox has no desk
  noticesAt = Date.now() + 30000;
  const key = S.key;
  try {
    const list = await askNotices(acct, Math.floor(Date.now() / 1000),
      async (time) => (await signer.signWaiting(key, S.cfg.chainId, S.cfg.vault, { acct, time })).sig, (body) => post("api/op/v1/notices", body));
    if (S.account?.index === acct) S.notices = { acct, list };
  } catch { noticesAt = Date.now() + 300000; }
}

async function refreshStatus() {
  try { S.status = await api("api/status"); } catch (e) { S.status = { error: e.message }; }
}

// Fresh data draws the page again, but never under somebody who types: the field would lose the cursor.
const typing = () => !!document.activeElement?.matches("input, select[data-open]");
const fresh = () => { if (!typing()) draw(true); }; // otherwise a later tick draws it

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    await Promise.all([refreshAccount(), S.route === "trade" ? Promise.all([refreshBook(), spotChart.refresh()]) : null, futures.refresh(), refreshStatus(), refreshPnl(), info.refresh(), money.refresh(), showsMoves() || S.route === "fees" || S.route === "rewards" || S.route === "quality" || S.route === "accounts" || S.route === "vaults" || S.route === "heir" || S.route === "record" || S.route === "check" || S.route === "proofs" || S.route === "convert" || S.route === "whatif" ? refreshMarket() : null]);
    await refreshElsewhere();
    await refreshNotices();
    await heirs.watch();
    await refreshVoided();
    await run.step().catch(() => {}); // a browser that keeps nothing
    await refreshWaiting();
    renderChrome();
    if (Date.now() - scrolled < 400) { /* never under a moving page: the next tick draws it */ }
    else if (!document.querySelector(".modal-wrap:not([hidden])") && !typing()) draw(true);
    else if (views[S.route].again) views[S.route].again();
    else if (S.route === "trade" || S.route === "futures" || S.route === "convert") { // typing: keep the form, but not old prices
      S.refreshTicket?.();
      redraw("programs", programs);
    }
  } finally { ticking = false; }
}

// ---------------------------------------------------------------- chrome

// renderWarning shows on every page that the futures margin is running low, and calls out when it
// gets worse. The box is only written anew when its text changes.
const warned = { acct: null, seen: {}, text: "" };
function renderWarning() {
  const acct = S.account?.found ? S.account.index : null;
  const list = acct === null || S.status?.frozen ? null : futures.margins();
  if (acct !== warned.acct) Object.assign(warned, { acct, seen: {} });
  let w = null, level = FINE; // the worst: of the shared margin or of an isolated position
  if (list) {
    const seen = {};
    for (const { pocket, m, name } of list) {
      const now = look(m, warned.seen[pocket] ?? null);
      seen[pocket] = now.seen;
      if (now.level === FINE) continue;
      const said = warningWords(now.level, m, (v) => tusd((v / 10000n) * 10000n), name);
      if (now.news) { toast(`${said.title}.`, "bad"); alerts.tell("bad", `${said.title}. ${said.act}`, "margin"); }
      if (now.level > level) { level = now.level; w = { ...said, risk: name ? RISK_ALONE : RISK }; }
    }
    warned.seen = seen;
  }
  const text = w ? `${w.title}. ${w.have} ${w.act}` : "";
  const paused = S.status?.paused || 0;
  const pb = $("pausedAlert");
  if (pb.dataset.until !== String(paused)) {
    pb.dataset.until = String(paused);
    pb.hidden = !paused;
    pb.replaceChildren(...(paused ? [h("div", { class: "note bad" }, h("div", {}, h("b", {}, `The exchange is paused until ${fmt.when(paused)}. `),
      "The risk council has stopped trading and payouts for safety. You can still cancel orders and ask for your exit. The clocks of exit requests stand still meanwhile."))] : []));
  }
  renderGuard();
  heirs.alert($("heirAlert"));
  auto.notice($("autoAlert"), !!S.key);
  if (text === warned.text) return;
  warned.text = text;
  const box = $("marginAlert");
  box.hidden = !w;
  box.replaceChildren(...(w ? [h("div", { class: `note ${level === WARN ? "warn" : "bad"}`, "data-level": level }, h("div", {},
    h("b", {}, `${w.title}. `), w.have, " ", w.act, h("div", { class: "small", "data-both": "" }, w.risk),
    h("div", { class: "links" }, h("a", { href: "#/futures" }, level === BELOW ? "See your positions" : "Close part of a position"), h("a", { href: "#/funds" }, "Deposit"), phone.offered() && !phone.on() ? h("button", { class: "btn-link", type: "button", onclick: () => phone.open() }, "Warn me on my phone too") : null)))] : []));
}

// renderGuard says that the exchange has stopped the account, and what its owner can do: both ways out.
function renderGuard() {
  const stop = S.account?.found ? S.account.guard?.stop : null;
  const box = $("guardAlert"), code = String(stop?.code ?? "");
  if (box.dataset.code === code) return;
  box.dataset.code = code;
  box.hidden = !stop;
  if (!stop) { box.replaceChildren(); return; }
  const w = guardWords(stop, zcd, S.account.round !== undefined);
  box.replaceChildren(h("div", { class: "note bad" }, h("div", {},
    h("b", {}, `${w.title} `), w.what, h("p", {}, w.theirs), w.mine ? h("p", {}, w.mine) : null,
    h("div", { class: "links" }, w.mine ? h("a", { href: "#/funds" }, "Take everything out") : h("a", { href: "#/vaults" }, "Open Shared vaults"),
      !w.mine ? null :
      h("button", { class: "btn-link", type: "button", onclick: () => confirmTrades(stop) }, "It was me, trade again")))));
}

// confirmTrades has the owner's wallet say that the trades which stopped the account were its owner's.
async function confirmTrades(stop) {
  const w = guardWords(stop, zcd);
  try {
    if (!(await ask("Did you make these trades yourself?", [h("p", {}, w.mine),
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, "Go on only if you know these trades. If you do not, somebody has your trading key and would go on taking your money."))], { confirm: "It was me", danger: true }))) return;
    await act("deposit", { index: S.account.index, amount: String(stop.code) }, "Say that it was you", "");
    toast("Sent. You can trade again once the deposit is in a block, usually within a minute.", "ok");
    await refreshAccount();
    draw();
  } catch (e) { toast(e.message, "bad"); }
}

function renderChrome() {
  renderWarning();
  phrase.show($("phraseBar"), !S.key);
  $("net").replaceChildren(h("span", { class: "dot" }), S.cfg.mode === "sandbox" ? "Sandbox · test tokens" : `${S.cfg.network} · test tokens`);
  const wb = $("walletBtn");
  if (own.on()) { wb.textContent = "Your wallet ✓"; wb.disabled = false; wb.title = "It opens with your passkey."; wb.onclick = () => { location.hash = "#/wallet"; }; }
  else if (!live()) { wb.textContent = "Sandbox wallet"; wb.disabled = true; wb.title = "In this demo the page plays your wallet."; }
  else { wb.textContent = S.wallet.connected ? "Wallet connected ✓" : "Connect wallet"; wb.onclick = connectWallet; }
  const chip = $("keyChip");
  chip.hidden = !S.box;
  if (S.box) {
    const acct = S.account?.found ? accounts.label() : S.account?.error ? "Account not read yet" : "Not registered";
    chip.replaceChildren(S.key ? `🔓 ${acct}` : `🔒 ${acct} · unlock`);
    chip.onclick = () => (S.key ? (location.hash = "#/accounts") : unlockKey().catch(notOpened));
  }
  const eye = $("hideBtn"), hides = prefs.get().hide, name = hides ? "Show my balances" : "Hide my balances";
  if (eye.getAttribute("aria-pressed") !== String(hides) || !eye.title) {
    eye.setAttribute("aria-pressed", String(hides));
    eye.title = name;
    eye.setAttribute("aria-label", name);
  }
  const st = S.status;
  $("sideFoot").replaceChildren(
    h("div", {}, h("b", {}, "Batch "), st && !st.error ? `#${st.batch}` : "…"),
    h("div", {}, st?.frozen ? "Vault frozen" : st?.paused ? "Paused" : st && !st.error && st.batchTime ? `Updated ${fmt.ago(Date.now() / 1000 - st.batchTime)} ago` : ""),
    h("div", { class: "mono" }, fmt.shortHex(S.cfg.vault, 4)));
  $("futuresLink").hidden = $("whatifLink").hidden = !S.cfg.futures.length;
  $("vaultsLink").hidden = !S.cfg.vaults;
  $("recordLink").hidden = !S.cfg.record;
  $("proofsLink").hidden = !S.cfg.proofs;
  document.querySelectorAll(".side a").forEach((a) => a.classList.toggle("active", a.dataset.route === S.route));
  showEntry();
}
// showEntry scrolls the menu to the open page's entry if that is out of view: on a phone few of them fit beside each other.
// Only when the page changed or an entry came or went, so that the menu stays where a reader scrolled it.
let entry = "";
function showEntry() {
  const menu = document.querySelector(".side"), a = menu.querySelector("a.active"), now = `${S.route} ${menu.querySelectorAll("a:not([hidden])").length}`;
  if (now === entry) return;
  entry = now;
  if (!a) return;
  const m = menu.getBoundingClientRect(), e = a.getBoundingClientRect();
  if (e.left < m.left || e.right > m.right || e.top < m.top || e.bottom > m.bottom) menu.scrollBy(e.left - m.left - (m.width - e.width) / 2, e.top - m.top - (m.height - e.height) / 2);
}

// ---------------------------------------------------------------- views

const views = {};

function stage() {
  if (!S.wallet.connected && !own.on()) return 1;
  if (!S.box) return 2;
  if (!S.account?.found) return 3;
  if (!S.account.inTree) return 3.5;
  const a = S.account;
  if (BigInt(a.balance.base) + BigInt(a.balance.quote) + BigInt(a.inbox.base) + BigInt(a.inbox.quote) === 0n && !a.coins?.length && !a.inboxCoins?.length) return 4;
  return 5;
}

views.start = () => {
  const s = stage();
  const st = (n) => (s > n ? "done" : Math.floor(s) === n ? "now" : "");
  const step = (n, title, text, action) => h("div", { class: `step ${st(n)}` },
    h("div", { class: "n" }, s > n ? "✓" : String(n)), h("div", {}, h("h3", {}, title), h("p", {}, text)), action || h("span"));
  return h("div", {},
    hero(h("h1", {}, "Zycord software demo"),
    h("p", { class: "lead" }, "Try the software of a trading page with made-up tokens. This is not an exchange: nobody runs a market here, the other traders are simulated, and nothing you do leaves your browser. The Zycord project did not make this demo.")),
    referrals.reminder(),
    h("div", { class: "steps" },
      step(1, "Connect your wallet", own.on() ? "This page is your wallet. It opens with your passkey, and it owns your account: withdrawals and exits are paid to it." : live() ? "Your Zycord wallet (zcd ui) owns your account. Withdrawals and exits are paid to it, and only it can ask for an exit." : "In this demo, the page plays your wallet. It starts with 1,000 test ZCD and 25,000 test tUSD.",
        own.on() ? null : h("div", { class: "row-btns" }, live() && !S.wallet.connected ? h("button", { class: "btn", type: "button", onclick: connectWallet }, "Connect wallet") : null,
          false ? h("button", { class: "btn btn-ghost", type: "button", id: "passkeyStart", onclick: own.start }, live() ? "No wallet? Use a passkey" : "Or sign in with a passkey") : null)),
      step(2, "Create your trading key", own.on() ? "A key that signs your orders. It belongs to your wallet and opens with the same passkey." : "A key made in this browser that signs your orders. Protected by a passcode, never sent anywhere.",
        !S.box ? h("div", { class: "row-btns" }, h("button", { class: "btn", type: "button", onclick: createKey }, "Create key"), " ",
          h("button", { class: "btn btn-link", type: "button", onclick: restoreKey }, "Restore a backup")) : null),
      step(3, "Register it in the demo", s === 3.5 ? "Registered. Waiting for the next batch to open your account (usually a few seconds on the sandbox)." : "Your wallet tells the simulated exchange that this trading key belongs to it. This opens your account.",
        s === 3 && S.account?.error ? h("span", { class: "pill blue" }, "Checking your account…") : s === 3 && S.box ? h("button", { class: "btn", type: "button", onclick: register }, "Register") : s === 3.5 ? h("span", { class: "pill blue" }, "Waiting for batch") : null),
      step(4, "Deposit", "Move ZCD or tUSD from your wallet into your account. Deposits count once the next batch includes them.",
        s === 4 ? h("a", { class: "btn", href: "#/funds" }, "Deposit") : null),
      step(5, "Start trading", "Buy and sell ZCD, or simply convert one coin into the other. Your orders are signed in this browser and matched by the operator.",
        s >= 5 ? h("div", { class: "row-btns" }, h("a", { class: "btn", href: "#/trade" }, "Trade"), h("a", { class: "btn btn-ghost", href: "#/convert" }, "Convert")) : null)),
    h("div", { class: "grid g3 mt" },
      infoCard("What it shows", "How the software is designed to work on a blockchain: balances there would only change with a valid proof. This demo simulates the chain and makes no proofs."),
      infoCard("Only you are here", "Every open page is its own simulation. No customers, no accounts on a server, no trades between people."),
      infoCard("Nothing to lose", "The tokens are made up and have no value. No blockchain, no real wallet and no real money are involved.")));
};

// hero is the picture at the top of the first page. The page is drawn anew every few seconds, so its waves are told
// how long they have been moving.
function hero(...kids) {
  const el = h("section", { class: "hero" }, kids);
  el.style.setProperty("--since", `-${(performance.now() / 1000).toFixed(2)}s`);
  return el;
}

function infoCard(t, p) { return h("div", { class: "card" }, h("h3", {}, t), h("p", { class: "muted small" }, p)); }

async function register() {
  try {
    if (S.account?.taken) {
      const gone = S.account.heir?.inherited;
      await own.again();
      toast(gone ? "Your old account has gone to your heir, so you have a new trading key. Register it now." : "Somebody else had registered your trading key, so you have a new one. Register it now.");
      return;
    }
    await unlockKey();
    const ok = own.on() || await ask("Register your trading key?", [ // the page's own wallet shows its own question
      h("p", {}, S.cfg.heirs ? "Your wallet will ask the exchange to open an account for this trading key. Your wallet becomes the account's owner: every withdrawal and exit is paid to it. Only an heir that you name yourself can ever take its place."
        : "Your wallet will ask the exchange to open an account for this trading key. Your wallet becomes the account's owner: every withdrawal and exit is paid to it, and that cannot be changed."),
      h("dl", { class: "kv" }, h("dt", {}, "Trading key"), h("dd", { class: "mono" }, fmt.shortHex(S.box.x, 8)))], { confirm: "Register" });
    if (!ok) return;
    const out = await act("register", { x: S.box.x, y: S.box.y }, "Register your trading key", "");
    toast(out?.index !== undefined ? `Registered as account #${out.index}. Waiting for the next batch.` : "Registration sent.", "ok");
    await refreshAccount();
    draw();
  } catch (e) { toast(e.message, "bad"); }
}

function needAccount() {
  if (!S.box) return h("div", { class: "note info" }, h("div", {}, "Create your trading key and register it first. ", h("a", { href: "#/start" }, "Get started")));
  if (!S.account?.found && S.account?.error) return h("div", { class: "note warn" }, "Your account could not be read just now. This page keeps trying.");
  if (!S.account?.found) return h("div", { class: "note info" }, h("div", {}, "Register your trading key first. ", h("a", { href: "#/start" }, "Get started")));
  if (!S.account.inTree) return h("div", { class: "note info" }, "Your account opens with the next batch. This page updates by itself.");
  return null;
}

// balanceCards shows what the account holds of ZCD and tUSD, of the coin on the Trade page and of any other coin there is some of.
function balanceCards() {
  const a = S.account?.found ? S.account : null;
  const m = a && futures.money();
  const rows = a ? wallet.rows() : [];
  const set = (asset) => { const r = rows.find((x) => x.asset === asset); return r?.orders ? `${S.veil(fmt.fromUnits(r.orders, assetOf(asset).decimals))} of it set aside for open orders` : ""; };
  const card = (sym, v, inbox, dec, note, one) => { // one: what so many units are worth, [tUSD units, units]
    const per = one && money.show((BigInt(v) * one[0]) / one[1]);
    return h("div", { class: "bal" }, h("div", { class: "sym" }, sym),
      h("div", { class: "amt" }, a ? S.veil(fmt.fromUnits(v, dec)) : "–"),
      a && per ? h("div", { class: "sub", translate: "no" }, S.veil(per)) : null,
      h("div", { class: "sub" }, a && BigInt(inbox) > 0n ? `+ ${S.veil(fmt.fromUnits(inbox, dec))} arriving` : note || "available"));
  };
  const price = (market, lot) => { const p = worthOf(market); return p && [p, BigInt(lot)]; };
  const more = assets().filter((c) => c.market && ((S.route === "trade" && c.market === S.spot) || rows.some((r) => r.asset === c.asset && r.total)));
  return h("div", { class: "balances" },
    card("ZCD", a?.balance.base ?? 0, a?.inbox.base ?? 0, A().base.decimals, set(0), price(0, A().spotLot || 1)),
    m?.open ? card("tUSD", m.free, a.inbox.quote, A().quote.decimals, `free; ${S.veil(tusd((m.held / 10000n) * 10000n))} backs your futures`, [1n, 1n]) :
      card("tUSD", a?.balance.quote ?? 0, a?.inbox.quote ?? 0, A().quote.decimals, set(1), [1n, 1n]),
    more.map((c) => card(c.symbol, lotsIn(a?.coins, c.market), lotsIn(a?.inboxCoins, c.market), c.decimals, set(c.asset), price(c.market, 1))));
}

// ---------------------------------------------------------------- trade

const ordersKey = (acct = S.account?.index) => `zycord.orders.${S.cfg.vault}.${acct}`;
const loadOrders = (acct) => { try { return JSON.parse(localStorage.getItem(ordersKey(acct)) || "[]"); } catch { return []; } };
const lots = (q) => zcd(fmt.lotsToDrops(q, A()));
// unit says how an order's amounts and prices read: ZCD, or the coin or future it names (o.coin, o.fut).
const SPOT = { sym: "ZCD", amt: lots, brief: (q) => zcd(fmt.lotsToDrops(q, A()), 1), price: (raw) => fmt.rawToPrice(raw, A()), parseAmt: (t) => fmt.lotsFromText(t, A()), parsePrice: (t) => fmt.priceToRaw(t, A()),
  badAmount: () => badAmount(), badPrice: () => badPrice(), priceSteps: () => priceSteps(), amtSteps: () => zcdSteps(), get per() { return fmt.units(A().base.decimals) / fmt.lotOf(A()); } };
const marketNamed = (id) => [...S.cfg.futures, ...(S.cfg.coins || []), ...Object.values(S.cfg.stopBy || {})].find((m) => m.id === id);
const unit = (o) => { const m = marketOf(o) && marketNamed(marketOf(o)); return m ? contracts(m) : SPOT; };
const trigUnit = (o) => (o.trigMkt ? contracts(marketNamed(o.trigMkt) || { id: o.trigMkt, symbol: `market ${o.trigMkt}`, amountDecimals: 0, priceDecimals: 6 }) : unit(o)); // of its trigger price
const spotUnit = () => unit({ coin: S.spot });
// stopBy is the market whose signed price a stop order for the coin on the Trade page waits for; undefined: it has none.
const stopBy = () => S.cfg.stopBy?.[S.spot];
const priceNow = () => { const by = stopBy(), mark = by && markOf(by.id); return mark ? contracts(by).price(mark) : ""; };
// isFut: a program (runner.js) keeps the number of its market in fut, also a coin's.
const isFut = (p) => !!p.fut && !isCoin(S.cfg, p.fut);
const saveOrders = (o, acct) => localStorage.setItem(ordersKey(acct), JSON.stringify(keep(o)));

const withdrawalsKey = (acct = S.account?.index) => `zycord.withdrawals.${S.cfg.vault}.${acct}`;
const loadWithdrawals = (acct) => { try { return JSON.parse(localStorage.getItem(withdrawalsKey(acct)) || "[]"); } catch { return []; } };
const saveWithdrawals = (w, acct) => localStorage.setItem(withdrawalsKey(acct), JSON.stringify(w.slice(-50)));
const coinText = (market, amount) => { const c = assetOf(1 + market); return `${c ? fmt.fromUnits(amount, c.decimals) : amount} ${c ? c.symbol : `of coin ${market}`}`; };
const withdrawn = (w) => (w.coin ? coinText(w.coin, w.base) : [w.base ? `${zcd(w.base)} ZCD` : "", w.quote ? `${tusd(w.quote)} tUSD` : ""].filter(Boolean).join(" and "));

const spotChart = marketChart({ h, api, prefs, money, vault: () => S.cfg.vault, mine });

// mine is what the chart of a market shows of the trader's own: trades that are settled, waiting orders, a position.
function mine(market) {
  if (!S.account?.found) return { trades: [], lines: [] };
  const trades = (S.pnl?.index === S.account.index ? S.pnl.trades : []).filter((t) => t.market === market && t.qty).map((t) => ({ time: t.time, buy: !!t.buy, qty: t.qty, price: t.quote / t.qty }));
  const u = unit(named(S.cfg, market));
  const orders = loadOrders().filter((o) => marketOf(o) === market && (!o.market || o.trig) && describe(o, String).open).map((o) => (o.trig ?
    { price: Number(across(o.trig, trigUnit(o), u)), text: `${!o.reduce ? "Stop order" : kindOf(o) === LOSS ? "Stop-loss" : "Take-profit"}, ${u.amt(o.qty)} ${u.sym}`, cls: "warn" } :
    { price: o.price, text: `${o.side === 1 ? "Buy" : "Sell"} ${u.amt(o.qty)} ${u.sym}`, cls: o.side === 1 ? "buy" : "sell" }));
  return { trades, lines: [...futures.lines(market), ...orders] };
}
const spotDepth = depthChart({ h, tusd });
const spotSteps = grouper(h, () => redraw("book", spotBook));
function spotBook() {
  const b = book(), u = spotUnit();
  const { step, el: steps } = spotSteps.of(S.spot, (b.asks?.[0] || b.bids?.[0])?.price, (n) => u.price(n));
  const asks = group(b.asks || [], step, true).slice(0, 8).reverse();
  const bids = group(b.bids || [], step, false).slice(0, 8);
  const maxQ = Math.max(1, ...asks.map((l) => l.qty), ...bids.map((l) => l.qty));
  const row = (l, cls) => {
    const bar = h("div", { class: "bar" });
    bar.style.width = `${Math.round((l.qty / maxQ) * 100)}%`;
    return h("div", { class: `row ${cls}`, title: "Use this price", onclick: () => { S.orderPrice = u.price(l.price).replace(/,/g, ""); if (S.orderType === "stop") S.stop.then = "limit"; S.side = cls === "ask" ? 1 : 0; draw(); } },
      bar, h("span", { class: "p" }, u.price(l.price)), h("span", {}, u.brief(l.qty)), h("span", {}, tusd(BigInt(l.qty) * BigInt(l.price), 0)));
  };
  const bestAsk = b.asks?.[0]?.price, bestBid = b.bids?.[0]?.price;
  return h("div", { class: "card", id: "book" },
    h("div", { class: "card-head" }, h("h2", {}, "Order book"), steps),
    h("div", { class: "book" },
      h("div", { class: "row head" }, h("span", {}, "Price (tUSD)"), h("span", {}, `Amount (${u.sym})`), h("span", {}, "Total")),
      asks.length ? asks.map((l) => row(l, "ask")) : h("div", { class: "empty" }, "No one is selling yet"),
      h("div", { class: "spread" }, bestAsk && bestBid ? `Spread ${u.price(bestAsk - bestBid)} tUSD` : "—"),
      bids.length ? bids.map((l) => row(l, "bid")) : h("div", { class: "empty" }, "No one is buying yet")),
    h("p", { class: "hint" }, "Tap a price to use it. The book shows amounts only, never who placed them."));
}

const spotPanels = arranger({ h, prefs, draw: () => draw(), page: "spot", extra: "depth",
  start: { rows: [[{ p: ["chart"] }, { p: ["trades"] }], [{ p: ["book"] }, { p: ["ticket"] }, { p: ["balances", "depth"] }], [{ p: ["orders"] }]], off: ["depth"] },
  all: {
    chart: { name: "Price chart", w: 3, min: 380, wide: true, hides: true, el: () => spotChart.view(S.spot, spotUnit()).chart },
    trades: { name: "Latest trades", w: 1, min: 300, hides: true, el: () => spotChart.view(S.spot, spotUnit()).trades },
    book: { name: "Order book", w: 1, min: 260, hides: true, el: spotBook },
    ticket: { name: "Order form", w: 1.15, min: 300, el: orderForm },
    balances: { name: "Your balances", w: 1, min: 280, hides: true, el: () => [h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, "Your balances"), h("a", { href: "#/funds", class: "small" }, "Deposit")), balanceCards(),
      S.account?.lock?.own ? h("div", { class: "note warn mt" }, "Your account is locked: spot trading is off. Withdrawals and exits still work.") : null), stopBy() ? futures.mover(stopBy(), "a stop order") : null] },
    depth: { name: "Depth chart", w: 1, min: 280, hides: true, el: () => spotDepth.view(S.spot, spotUnit()) },
    orders: { name: "Your orders", w: 3, min: 380, wide: true, el: () => [programs(), myOrders()] },
  } });

views.trade = () => {
  const { sym } = spotUnit(), more = S.cfg.coins || [];
  const tab = (id, u, p) => h("button", { type: "button", class: S.spot === id ? "on" : "", "data-spot": id, onclick: () => chooseCoin(id) }, u.sym + (p ? `  ${u.price(p)}` : ""));
  return h("div", {},
    h("h1", {}, `Trade ${sym}`),
    h("p", { class: "lead" }, `Spot trading of ${sym} against tUSD. Orders settle in the next proven batch.`),
    needAccount(),
    info.bar(S.spot, spotPanels.tools()),
    more.length ? h("div", { class: "seg wide-tabs mt", role: "tablist" }, tab(0, SPOT, worthOf(0)), more.map((m) => tab(m.id, contracts(m), worthOf(m.id)))) : null,
    spotPanels.view());
};

// chooseCoin puts another coin on the Trade page. What was typed was for the old one.
function chooseCoin(id) {
  Object.assign(S, { spot: id, orderPrice: "" });
  S.stop.trig = "";
  if (S.route !== "trade") return;
  draw();
  Promise.all([refreshBook(), spotChart.refresh()]).then(fresh);
}

// clock is the time the end of an order is counted from. The exchange goes by its batches, and a test network's may
// be ahead of this device.
const clock = () => Math.max(Date.now() / 1000, S.status?.batchTime || 0);

// signOrders signs orders: for each what the operator gets (body) and what this browser keeps of it (kept). `by` is the
// advanced order it belongs to (runner.js).
// The orders of one list are all of the account itself or all of the same isolated position (pocket).
const numbers = orderNumbers((acct, n) => api(`api/op/v1/nonce/${acct}${n > 1 ? `?ids=${n}` : ""}`));
async function signOrders(list) {
  const key = await unlockKey();
  const acct = S.account.index + (list[0].pocket || 0);
  const { ids, epoch } = await numbers.take(acct, list.length);
  if (ids.length < list.length) throw new Error(`Your account has room for ${ids.length} more orders right now. Cancel some first.`);
  const out = [];
  for (const [i, x] of list.entries()) out.push(await signOrder(key, acct, x, ids[i], epoch));
  return out;
}
async function signOrder(key, acct, x, id, epoch) {
  const { side, limit, qty, rest, market, trig, below, trigMkt, reduce, only, by, until, pocket } = x, number = marketOf(x), where = named(S.cfg, number);
  const maxFee = Number(where.fut ? S.cfg.fees.tiers[0].perpTaker : S.cfg.maxFee);
  const other = trig && trigMkt && trigMkt !== number ? { trigMkt } : {}; // whose price it waits for, if not its own market's
  const o = { acct, market: number, side, limit: Number(limit), qty: Number(qty), maxFee, expiry: until || 0, rest, id, ...(trig ? { trig: Number(trig), below: !!below, ...other } : {}), ...(reduce ? { reduce: true } : {}) };
  // The epoch is signed too: after another operator took over, the orders from before are worth nothing.
  const { sig } = await signer.signOrder(key, S.cfg.chainId, S.cfg.vault, { ...o, epoch });
  return { body: { ...o, sig, ...(only ? { post: true } : {}) },
    kept: { side, price: o.limit, qty: o.qty, ...(market ? { market } : {}), ...where, ...(pocket ? { pocket } : {}), ...(trig ? { trig: o.trig, below: o.below, ...other } : {}), ...(reduce ? { reduce: true } : {}), ...(by ? { by } : {}), ...(until ? { until } : {}), ...(trig ? {} : saw(number)) } };
}
// saw is the best offers of a market's book as this browser last read it, for the page Trade quality. An old book says
// nothing about now.
const FRESH = 10_000;
function saw(number) {
  const b = !number ? S.book : isCoin(S.cfg, number) ? S.books[number] : futures.market() === number ? futures.book() : null;
  return b?.bids?.length && b.asks?.length && Date.now() - b.readAt < FRESH ? { seen: { bid: b.bids[0].price, ask: b.asks[0].price, at: b.readAt } } : {};
}
// keepReceipts puts sent orders into this browser's list. refreshElsewhere may have listed them in the meantime.
// They belong to the account that signed them, also if another one is open by now.
function keepReceipts(signed, rcs) {
  numbers.answered(signed[0].body.acct, signed.map(({ body }) => body.id));
  const acct = mainOf(signed[0].body.acct);
  saveOrders([...loadOrders(acct).filter((x) => !(x.elsewhere && rcs.some((rc) => rc.ok && x.seq === rc.seq))), ...signed.map(({ kept }, i) => ({ ...rcs[i], ...kept, at: Date.now() }))], acct);
}
async function sendOrder(signed) {
  try {
    const rc = await post("api/op/v1/orders", signed.body);
    if (rc.ok === undefined && !rc.reason && !rc.error) throw new Error("The exchange's answer did not arrive in full.");
    keepReceipts([signed], [rc]);
    return rc;
  } catch (e) { // unless the server turned it away, nobody knows here whether the order arrived: `lost`
    throw Object.assign(e, { lost: !(e.status >= 400 && e.status < 500) });
  }
}

// placeMany sends limit orders in one request: { good, why } is how many the exchange took and why not the others.
async function placeMany(list) {
  const signed = await signOrders(list);
  const rcs = await inParts(signed.map(({ body }) => ({ order: body })), (part) => post("api/op/v1/batch", part));
  keepReceipts(signed, rcs);
  const no = rcs.findIndex((rc) => !rc.ok);
  return { good: rcs.filter((rc) => rc.ok).length, why: no < 0 ? "" : `${words(rcs[no].reason, list[no], unit(list[no]).sym)}.` };
}

// placeOrder signs an order, sends it, keeps its receipt in this browser, and says in words what became of it.
const placeOrder = async (x) => (await sendOne(x)).text;
// sendOne gives the fills as well, and `why` if the trader's own order kept it from trading.
async function sendOne(x) {
  const { side, trig, until } = x, [signed] = await signOrders([x]), o = signed.body;
  const rc = await sendOrder(signed);
  const u = unit(x);
  if (!rc.ok) throw new Error(`Order refused: ${words(rc.reason, x, u.sym)}.`);
  const filled = (rc.fills || []).reduce((s, f) => s + f.qty, 0);
  const did = side === 1 ? "Bought" : "Sold";
  const own = !rc.rested && filled < o.qty && ownInTheWay(loadOrders().filter((x) => x.seq !== rc.seq), { side, limit: o.limit, ...named(S.cfg, o.market) });
  const why = own ? `Your own order to ${own.side === 1 ? "buy" : "sell"} at ${u.price(own.price)} tUSD is next in the book, and nobody trades with themselves: cancel or change it first.` : "", and = why && ` ${why}`;
  const text = !filled ? (rc.rested ? (until ? `Your order waits until ${fmt.when(until)}.` : trig ? "Your order waits for its price." : "Your order is in the book.") : `${own ? "Nothing traded" : "Nothing matched"}, so the order was dropped.${and}`) :
    rc.rested ? `${did} ${u.amt(filled)} ${u.sym}, the rest is in the book.` :
    filled < o.qty ? `${did} ${u.amt(filled)} of ${u.amt(o.qty)} ${u.sym}. The rest was dropped.${and}` : `${did} ${u.amt(filled)} ${u.sym}.`;
  return { text, why, fills: rc.fills || [] };
}

// cancelOrder takes an order out of the book.
async function cancelOrder(o) {
  const key = await unlockKey();
  const known = loadOrders().find((y) => y.seq === o.seq);
  const c = { acct: S.account.index + (o.pocket || known?.pocket || 0), seq: o.seq };
  const { sig } = await signer.signCancel(key, S.cfg.chainId, S.cfg.vault, c);
  const rc = await post("api/op/v1/cancels", { ...c, sig });
  if (!rc.ok) throw Object.assign(new Error(`Cancel refused: ${words(rc.reason)}.`), { refused: true });
  const all = loadOrders();
  const x = all.find((y) => y.seq === o.seq);
  if (x) Object.assign(x, { cancelled: true, cancelSeq: rc.seq, cancelUndone: undefined });
  saveOrders(all);
}

// payable: does the balance pay for this spot order and the trader's others on that side? `except`
// is the order it replaces. The balance shown is the last published batch's, so a sale of a moment
// ago is not in it yet.
const others = (except) => loadOrders().filter((x) => x !== except && x.seq !== except?.seq);
const rates = (coin) => ({ lot: coin ? 1 : A().spotLot, fee: S.cfg.maxFee, den: S.cfg.fees.den });
const held = ({ side, coin }) => (side === 1 ? S.account.balance.quote : coin ? lotsIn(S.account.coins, coin) : S.account.balance.base);
const payable = (o, except) => covers(others(except), o, held(o), rates(o.coin));
const tooMuch = (o, orders) => {
  const buy = o.side === 1, u = unit(o), show = buy ? tusd : o.coin ? u.amt : zcd, sym = buy ? "tUSD" : u.sym;
  const { own, waiting } = needs(orders, o, rates(o.coin));
  return `Not enough ${sym}: this order needs ${buy ? "up to " : ""}${show(own)} ${sym}${waiting ? `, your other ${buy ? "buy" : "sell"} orders ${show(waiting)}` : ""}, and you have ${S.veil(show(held(o)))} (as of batch #${S.account.balanceAt}). Deposit more or lower the amount.`;
};

// The up and down buttons: a price moves by the smallest step there is, an amount by 0.1.
const priceSteps = () => {
  const tick = fmt.priceTick(A()).replace(/,/g, "");
  return { by: tick, dec: tick.length - tick.indexOf(".") - 1, min: tick };
};
const zcdSteps = () => ({ by: AMOUNT_STEP, unit: zcd(fmt.lotsToDrops(1, A())).replace(/,/g, ""), dec: A().base.decimals });
const moneySteps = (asset) => () => ({ by: AMOUNT_STEP, dec: assetOf(asset).decimals });
// bestPrice is what the other side of the book asks or bids, where an empty price field starts.
const bestPrice = () => { const l = (S.side === 1 ? book().asks : book().bids)?.[0]; return l ? spotUnit().price(l.price) : ""; };

const badAmount = () => `Amounts move in steps of ${zcd(fmt.lotsToDrops(1, A()))} ZCD.`;
const badPrice = () => `Prices move in steps of ${fmt.priceTick(A())} tUSD per ZCD.`;

function orderForm() {
  const id = S.spot, u = spotUnit(), sym = u.sym, coin = id || undefined;
  if (S.orderType === "stop" && !stopBy()) S.orderType = "limit";
  const buy = S.side === 1, market = S.orderType === "market", stop = S.orderType === "stop";
  const byMarket = market || (stop && S.stop.then === "market"); // no price of the trader's own
  const ready = S.account?.found && S.account.inTree && !S.account.lock?.own;
  let price, qty, rest, only, trigger, tail, err;
  const end = endField(h, S.end, { now: clock, changed: () => update() });
  const waits = () => { end.el.hidden = !stop && !rest.checked; }; // an order that never waits needs no end
  let shown = null; // the market order the trader sees described
  const fee = Number(S.cfg.maxFee);
  const summary = h("dl", { class: "kv sum" });
  const line = (k, v) => summary.append(h("dt", {}, k), h("dd", {}, v));
  const lines = (total, about) => {
    const f = (total * BigInt(fee)) / BigInt(S.cfg.fees.den);
    line(about || (buy ? "You pay at most" : "You receive at least"), `${tusd(buy ? total + f : total - f)} tUSD`);
    line(market ? "Fee, about" : "Fee, at most", `${tusd(f, 2)} tUSD (${fmt.pct(fee, S.cfg.fees.den)})`);
  };
  const updateMarket = (q) => {
    shown = q ? marketOrder(book(), S.side, q) : null;
    if (!q) return;
    if (!shown) { err.textContent = `No one is ${buy ? "selling" : "buying"} right now.`; return; }
    line(buy ? "Worst price you can pay" : "Worst price you can get", `${u.price(shown.limit)} tUSD`);
    if (shown.filled < q) line("Can trade now, about", `${u.amt(shown.filled)} of ${u.amt(q)} ${sym}`);
    lines(shown.total, buy ? "You pay about" : "You receive about");
    const now = buy ? { side: 1, lots: 1n, price: shown.total } : { side: 0, lots: shown.filled, coin }; // it never waits in the book: only its own cost counts
    if (ready && shown.filled && !covers([], now, held(now), rates(coin))) err.textContent = tooMuch(now, []);
  };
  // wait is the stop order that the fields say, without its amount: { bad } if something is wrong, null if one is empty.
  const wait = () => {
    const by = contracts(stopBy()), mark = markOf(stopBy().id);
    const trig = trigger.value ? by.parsePrice(trigger.value) : 0n, limit = byMarket || !price.value ? 0n : u.parsePrice(price.value);
    if (trig === null) return { bad: by.badPrice() };
    if (limit === null) return { bad: u.badPrice() };
    if (!mark) return { bad: "The price now is not known. Try again in a moment." };
    if (!trig || (!byMarket && !limit)) return null;
    return triggerOrder({ side: S.side, qty: 0n, trig, mark: BigInt(mark), limit, coin: true, own: across(trig, by, u) }) || { bad: "The price is there already. Use a market order, or another trigger price." };
  };
  // tells says under the form what happens once the price is there. loss: it sells after a fall.
  const tells = (loss) => { tail.textContent = `${!byMarket ? "At its price it goes into the book at your own price, and what does not trade right away waits there." :
    loss ? "At its price it trades against the best offers in the book, at up to 5% below the trigger. What finds nobody waits in the book." :
    "At its price it trades against the best offers in the book, at most 2% worse than the trigger. What finds nobody is dropped."} No money is set aside for it while it waits.`; };
  const updateStop = (q) => {
    const w = wait();
    shown = null;
    tells(!!w && !buy && w.below);
    if (w?.bad) { err.textContent = w.bad; return; }
    if (!w || !q) return;
    line("Waits until the price now is", `${w.below ? "at or below" : "at or above"} ${contracts(stopBy()).price(w.trig)} tUSD`);
    if (byMarket) line(buy ? "Worst price you can pay" : "Worst price you can get", `${u.price(w.limit)} tUSD`);
    lines(q * w.limit);
    // Nothing is set aside for it while it waits, so it is compared with all there is.
    const now = { side: S.side, lots: q, price: w.limit, coin };
    if (ready && !covers([], now, held(now), rates(coin))) { err.textContent = tooMuch(now, []); return; }
    shown = w;
  };
  // most is the largest amount the balance pays for at `price`, or right now at the market, next to
  // the trader's other orders on this side (`alone`: without them).
  const most = (price, alone) => {
    const free = held({ side: S.side, coin }), fut = buy && futures.money(), beside = alone ? [] : others();
    const have = fut?.open && fut.free < BigInt(free) ? fut.free : free; // positions need the rest as margin
    const pays = (q) => {
      if (price) return covers(beside, { side: S.side, lots: q, price, coin }, have, rates(coin));
      const o = marketOrder(book(), S.side, q);
      return !!o && o.filled === q && covers(beside, buy ? { side: 1, lots: 1n, price: o.total } : { side: 0, lots: q, coin }, have, rates(coin));
    };
    const top = buy ? (price ? BigInt(have) / price : (book()?.asks || []).reduce((t, l) => t + BigInt(l.qty), 0n)) : BigInt(have) / BigInt(rates(coin).lot);
    return mostLots(top, (q) => q === 0n || pays(q));
  };
  let top = 0n; // the most, as last shown
  const measure = () => {
    if (stop) { const w = wait(); top = w?.limit ? most(w.limit, true) : buy ? 0n : most(1n, true); return; }
    const raw = market ? 0n : u.parsePrice(price.value);
    top = market || raw || !buy ? most(raw || (market ? 0n : 1n)) : 0n;
  };
  const bar = sizeBar(h, "Size", (pct) => {
    if (ready && !byMarket && !stop && !price.value) { price.value = bestPrice().replace(/,/g, ""); measure(); } // not update: it would put the slider back to 0
    qty.value = top ? u.amt(share(top, pct)).replace(/,/g, "") : "";
    update();
  });
  const update = () => {
    const q = u.parseAmt(qty.value);
    err.textContent = "";
    summary.replaceChildren();
    if (ready) {
      measure();
      bar.at(top, q || 0n);
    }
    if (trigger) S.stop.trig = trigger.value;
    if (price) S.orderPrice = price.value;
    if (qty.value && q === null) err.textContent = u.badAmount();
    if (market) return updateMarket(q);
    if (stop) return updateStop(q);
    const raw = u.parsePrice(price.value);
    if (price.value && raw === null) err.textContent = u.badPrice();
    if (raw && q) {
      const o = { side: S.side, lots: q, price: raw, coin };
      lines(q * raw);
      if (ready && !payable(o)) err.textContent = tooMuch(o, others());
    }
  };
  const submit = async () => {
    const q = u.parseAmt(qty.value);
    const raw = byMarket ? null : u.parsePrice(price.value);
    if (!q || (!byMarket && !raw) || (stop && !trigger.value)) {
      err.textContent = stop ? "Enter a trigger price, an amount and, if you chose your own, a price." : market ? "Enter an amount." : "Enter a price and an amount.";
      return;
    }
    if (stop && !shown) return; // the form says why
    try {
      let limit = raw;
      const before = shown;
      const what = market ? "A market order: it trades right away." : stop ? "A stop order: it waits, out of the book, until the price now reaches its trigger." : `A limit order at ${u.price(raw)} tUSD per ${sym}.`;
      // A market order that the form has not described yet is not asked about: it is stopped below.
      if ((!market || before) && !(await sure(market ? "market" : "limit", `${buy ? "Buy" : "Sell"} ${u.amt(q)} ${sym}?`, [h("p", {}, what), summary.cloneNode(true)], { confirm: buy ? `Buy ${sym}` : `Sell ${sym}` }))) return;
      if (market) {
        await refreshBook();
        update();
        if (!shown) return;
        const best = BigInt((buy ? book().asks : book().bids)[0].price);
        if (!before || worse(S.side, best, before.limit)) { // nothing left within it
          err.textContent = "The price just moved. Check the new worst price and press again.";
          return;
        }
        limit = before.limit; // what the trader agreed to
      }
      if (stop) {
        await futures.refresh(); // the price now
        update();
        if (!shown) return;
        if (shown.below !== before.below) { err.textContent = "The price just went past your trigger. Check it and press again."; return; }
        const { until, bad } = end.read();
        if (bad) { err.textContent = bad; return; }
        toast(await placeOrder({ side: S.side, limit: before.limit, qty: q, rest: before.rest, market: byMarket, coin, trig: before.trig, below: before.below, trigMkt: stopBy().id, until }), "ok");
        qty.value = trigger.value = S.stop.trig = "";
        refreshBook().then(() => draw());
        return;
      }
      const stays = !market && (rest.checked || only.checked), { until, bad } = stays ? end.read() : { until: 0 };
      if (bad) { err.textContent = bad; return; }
      toast(await placeOrder({ side: S.side, limit, qty: q, rest: stays, market, only: !market && only.checked, until, coin }), "ok");
      qty.value = "";
      refreshBook().then(() => draw());
    } catch (e) { toast(e.message, "bad"); }
  };
  // spare is what is free on one side: tUSD for a buy, lots of the coin for a sale.
  const spare = (side) => {
    const o = { side, coin }, free = BigInt(held(o)), fut = side === 1 && futures.money(), have = fut?.open && fut.free < free ? fut.free : free;
    const left = have - needs(others(), { ...o, lots: 0n, price: 0n }, rates(coin)).waiting;
    return left <= 0n ? 0n : side === 1 ? left : left / BigInt(rates(coin).lot);
  };
  const type = (t, label) => h("button", { type: "button", class: S.orderType === t ? "on" : "", onclick: () => { S.orderType = t; draw(); } }, label);
  const sides = h("div", { class: "seg", role: "tablist" },
      h("button", { type: "button", class: buy ? "on buy" : "", onclick: () => { S.side = 1; draw(); } }, `Buy ${sym}`),
      h("button", { type: "button", class: !buy ? "on sell" : "", onclick: () => { S.side = 0; draw(); } }, `Sell ${sym}`));
  const kinds = h("div", { class: "seg many", role: "tablist" }, type("limit", "Limit order"), type("market", "Market order"), stopBy() ? type("stop", "Stop order") : null, type("more", "Advanced"), type("auto", "Automatic"));
  if (S.orderType === "auto") {
    const { el, update: again } = auto.form({ id, u, key: S.box?.x, ready, book, spare, done: () => { refreshBook().then(() => draw()); },
      own: () => waitingOrders(loadOrders()).filter((o) => !o.cancelled && !o.trig && marketOf(o) === id && describe(o, String).open) });
    S.refreshTicket = again;
    setTimeout(again, 0);
    return h("div", { class: "card", id: "ticket" }, kinds, el);
  }
  if (S.orderType === "more") {
    const { el, update: again } = advanced.form({ id, u, side: S.side, ready, spot: true, book, mark: () => null, most, pos: 0n,
      bad: ({ qty: q, price: p }) => { const o = { side: S.side, lots: q, price: p, coin }; return payable(o) ? "" : tooMuch(o, others()); },
      place: placeMany, done: () => { refreshBook().then(() => draw()); } });
    S.refreshTicket = again;
    setTimeout(again, 0);
    return h("div", { class: "card", id: "ticket" }, sides, kinds, el);
  }
  const then = (t, label) => h("button", { type: "button", class: S.stop.then === t ? "on" : "", onclick: () => { S.stop.then = t; draw(); } }, label);
  const form = h("div", { class: "card", id: "ticket" },
    sides,
    kinds,
    stop ? [h("p", { class: "hint first" }, "It waits, out of the book, until the price now reaches your trigger. The trigger can be above or below."),
      h("label", { class: "field" }, h("span", {}, "Trigger price"),
        h("div", { class: "input" }, trigger = h("input", { inputmode: "decimal", placeholder: "0", "data-field": "trigger", value: S.stop.trig, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"),
          stepper(h, trigger, "Trigger price", "tUSD", () => ({ ...contracts(stopBy()).priceSteps(), start: priceNow().replace(/,/g, "") })))),
      h("p", { class: "hint", id: "priceNow" }, `The price now is ${priceNow() || "…"} tUSD. The price signers set it, not the last trade.`),
      h("div", { class: "field" }, h("span", { class: "label" }, "Then trade"), h("div", { class: "seg", role: "tablist" }, then("market", "At the market price"), then("limit", "At my price")))] : null,
    byMarket ? null : h("label", { class: "field" }, h("span", {}, `Price per ${sym}`),
      h("div", { class: "input" }, price = h("input", { inputmode: "decimal", placeholder: "0", "data-field": "price", value: S.orderPrice, oninput: () => update() }), h("span", { class: "unit" }, "tUSD"), stepper(h, price, "Price", "tUSD", () => ({ ...u.priceSteps(), start: bestPrice().replace(/,/g, "") })))),
    h("label", { class: "field" }, h("span", {}, "Amount"),
      h("div", { class: "input" }, qty = h("input", { inputmode: "decimal", placeholder: "0.00", "data-keep": "qty", "data-field": "amount", value: id ? "" : prefs.get().usual.amount, oninput: () => update() }), h("span", { class: "unit" }, sym), stepper(h, qty, "Amount", sym, u.amtSteps))),
    bar.el,
    market ? h("p", { class: "hint" }, "Trades right away at the best prices in the book, up to 1% from the best one. What cannot trade within that is dropped.") : stop ? end.el : [
      h("label", { class: "check" }, rest = h("input", { type: "checkbox", checked: true, "data-keep": "rest", onchange: () => { if (!rest.checked) only.checked = false; waits(); }, oninput: () => waits() }),
        h("span", {}, "Keep what does not match right away in the book", h("br"), h("span", { class: "muted small" }, "Untick to drop what does not match right away."))),
      h("label", { class: "check" }, only = h("input", { type: "checkbox", "data-keep": "only", onchange: () => { if (only.checked) rest.checked = true; waits(); } }),
        h("span", {}, "Only wait in the book, never trade right away", h("br"), h("span", { class: "muted small" }, "It is refused if it would match now. An order that waits pays the lower maker fee."))),
      end.el],
    err = h("div", { class: "err" }),
    summary,
    h("button", { class: `btn btn-lg ${buy ? "btn-buy" : "btn-sell"} mt`, type: "button", disabled: ready ? null : true, onclick: submit }, buy ? `Buy ${sym}` : `Sell ${sym}`),
    stop ? tail = h("p", { class: "hint" }) : h("p", { class: "hint" }, "Signed with your trading key in this browser. The operator checks the signature before matching."));
  if (stop) tells(false);
  S.refreshTicket = update;
  setTimeout(update, 0);
  return form;
}

// editOrder changes the price or amount of an order in the book: a cancel and a new order.
function editOrder(o) {
  const before = left(o), u = unit(o);
  const plain = (t) => t.replace(/,/g, "");
  const end = endField(h, choiceOf(o.until), { now: clock, changed: () => { err.textContent = ""; } });
  let price, qty, err;
  const save = async () => {
    const raw = u.parsePrice(price.value), q = u.parseAmt(qty.value);
    if (!raw || !q) { err.textContent = !raw ? u.badPrice() : u.badAmount(); return; }
    const { until, bad } = end.read();
    if (bad) { err.textContent = bad; return; }
    const same = localText(until) === localText(o.until || 0); // the field has no seconds
    if (Number(raw) === o.price && Number(q) === before && same) { m.close(); return; }
    // Asked before the old order is cancelled: the operator would refuse the new one.
    const want = { side: o.side, lots: q, price: raw, coin: o.coin };
    if (!o.fut && !payable(want, o)) { err.textContent = tooMuch(want, others(o)); return; }
    if (o.pocket && !futures.covered(o, q, raw)) { err.textContent = "The money behind this isolated position does not cover that. Cancel the order and place a new one."; return; }
    m.close();
    let gone = false;
    const stops = futures.stopsFor(o); // those that wait for what it opens
    try {
      await cancelOrder(o);
      gone = true;
      const [st] = await api(`api/op/v1/orders?seq=${o.seq}`);
      if (!st) throw new Error("the operator did not say how much of it had traded.");
      const n = replacement(Number(q), before, o.qty - st.filled);
      if (n) toast(`Order changed. ${await placeOrder({ side: o.side, limit: raw, qty: n, rest: true, fut: o.fut, coin: o.coin, pocket: o.pocket, reduce: o.reduce, until: same ? o.until : until })}`, "ok");
      else toast("The order traded before it could be changed, so there is no new order.", "ok");
      await futures.keepStops(o, stops, before, n);
    } catch (e) {
      toast(gone ? `Your old order is cancelled, but there is no new one: ${e.message}` : `Your order was not changed. ${e.message}`, "bad");
    }
    refreshMarket()?.then(() => draw());
  };
  const m = modal(h("h2", {}, `Change your ${o.side === 1 ? "buy" : "sell"} order`),
    h("label", { class: "field" }, h("span", {}, `Price per ${u.sym}`),
      h("div", { class: "input" }, price = h("input", { inputmode: "decimal", value: plain(u.price(o.price)) }), h("span", { class: "unit" }, "tUSD"), stepper(h, price, "Price", "tUSD", u.priceSteps))),
    h("label", { class: "field" }, h("span", {}, before < o.qty ? "Amount still to trade" : "Amount"),
      h("div", { class: "input" }, qty = h("input", { inputmode: "decimal", value: plain(u.amt(before)) }), h("span", { class: "unit" }, u.sym), stepper(h, qty, "Amount", u.sym, u.amtSteps))),
    end.el,
    h("p", { class: "hint" }, "This cancels the order and places a new one, which goes behind the others at its price. What has traded already stays traded."),
    err = h("div", { class: "err" }),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Keep it as it is"),
      h("button", { class: "btn", type: "button", onclick: save }, "Change order")));
}

// cancelMany takes all waiting orders of one page out of the book, after asking. On the futures page the
// stops that protect an open position stay, unless the trader wants them gone too.
async function cancelMany(fut, always = false) {
  const open = () => waitingOrders(loadOrders()).filter((o) => !!o.fut === fut && !o.cancelled && describe(o, String).open);
  const protects = (o) => o.fut && o.trig && o.reduce && !!futures.positionsNow()?.some((p) => p.market === o.fut && (p.pocket || 0) === (o.pocket || 0) && p.pos > 0 === (o.side === 0));
  try {
    await unlockKey(); // the orders of the trader's other devices are only known after that
    const list = open(), stops = list.filter(protects), works = run.list().filter((p) => inBook(p, fut)), grids = works.filter((p) => p.kind === GRID), rules = works.filter((p) => p.kind === RULE);
    if (!list.length && !works.length) { toast("You have no orders waiting."); return; }
    let too = null;
    const n = list.length - stops.length, count = (k, what) => `${k} ${what}${k === 1 ? "" : "s"}`;
    if (!(await sure("cancelAll", "Cancel all your waiting orders?", [
      !list.length ? null : h("p", {}, `This takes your ${fut ? "futures" : S.cfg.coins?.length ? "spot" : "ZCD"} orders out of the book: ${count(n, "order")}${stops.length ? `, and ${count(stops.length, "stop")} of open positions only if you say so` : ""}. What has traded already stays traded.`),
      works.length > grids.length + rules.length ? h("p", {}, "Your orders over time and your chasing orders stop too.") : null,
      grids.length ? h("p", {}, "Your grids stop too. The coins they hold stay in your account.") : null,
      rules.length ? h("p", {}, "Your rules that buy or sell stop too. Rules that only make a position smaller stay.") : null,
      stops.length ? h("label", { class: "check" }, too = h("input", { type: "checkbox", checked: n ? null : true }), h("span", {}, "Also cancel the stop-loss and take-profit of my open positions")) : null], { confirm: "Cancel them" }, always || stops.length > 0))) return; // a stop never goes without a question
    for (const p of works) await run.stop(p.id);
    const key = await unlockKey(), acct = S.account.index, sign = (f) => async (q) => (await f(key, S.cfg.chainId, S.cfg.vault, q)).sig;
    const send = (path) => (body) => post(path, body);
    let gone = [];
    if (!fut || !stops.length || too.checked) {
      const markets = [...new Set(list.map(marketOf))];
      for (const market of markets) gone.push(...await cancelAll({ acct, market, sign: sign(signer.signCancelAll), send: send("api/op/v1/cancels/all") }));
    } else {
      const mine = list.filter((o) => !protects(o)), parts = [];
      for (const o of mine) { const c = { acct: acct + (o.pocket || 0), seq: o.seq }; parts.push({ cancel: { ...c, sig: await sign(signer.signCancel)(c) } }); }
      const rs = await inParts(parts, send("api/op/v1/batch"));
      gone = mine.filter((o, i) => rs[i].ok).map((o) => o.seq);
    }
    const all = loadOrders();
    for (const o of all) if (gone.includes(o.seq) && list.some((x) => x.seq === o.seq)) Object.assign(o, { cancelled: true, cancelUndone: undefined });
    saveOrders(all);
    const done = all.filter((o) => o.cancelled && list.some((x) => x.seq === o.seq)).length; // also those that a grid took out
    toast(!list.length ? "Stopped." : done === 1 ? "One order cancelled." : `${done} orders cancelled.`, "ok");
    refreshMarket()?.then(() => draw());
  } catch (e) { toast(e.message, "bad"); }
}

function myOrders(fut = false) {
  const orders = S.account?.found ? loadOrders().filter((o) => !!o.fut === fut && (!o.by || describe(o, String).open)).reverse() : []; // the parts of an advanced order are counted on its own card
  const cancel = async (o) => {
    const u = unit(o);
    try {
      if (!(await sure("cancel", "Cancel this order?", h("p", {}, `${o.side === 1 ? "Buy" : "Sell"} ${u.amt(o.qty)} ${u.sym} at ${u.price(o.price)} tUSD`), { confirm: "Cancel the order" }))) return;
      await cancelOrder(o);
      toast("Order cancelled.", "ok");
      refreshMarket()?.then(() => draw());
    } catch (e) { toast(e.message, "bad"); }
  };
  return h("div", { class: "card" }, h("div", { class: "card-head" }, h("h2", {}, fut ? "Your futures orders" : "Your orders"),
      orders.some((o) => describe(o, String).open) || run.list().some((p) => inBook(p, fut)) ? h("button", { class: "btn-link small", type: "button", onclick: () => cancelMany(fut) }, "Cancel all") : null),
    orders.length ? h("div", { class: "table-wrap" }, h("table", {},
      h("tr", {}, h("th", {}, "Side"), h("th", { class: "num" }, "Price"), h("th", { class: "num" }, "Amount"), h("th", {}, "Result"), h("th", {})),
      orders.map((o) => ({ o, u: unit(o), ...describe(o, unit(o).amt, unit(o).sym) })).filter((x, i) => i < 10 || x.open || x.note).flatMap(({ o, u, result, note, open, batch }) => {
        return [h("tr", {},
          h("td", {}, h("span", { class: `tag ${o.side === 1 ? "buy" : "sell"}` }, o.side === 1 ? "Buy" : "Sell"),
            o.trig ? h("div", { class: "muted small" }, !o.reduce ? "Stop order" : kindOf(o) === LOSS ? (o.by ? "Trailing stop" : "Stop-loss") : "Take-profit") : o.by ? h("div", { class: "muted small" }, gridOf(o) ? "Grid" : "Chase") : o.reduce && !o.market ? h("div", { class: "muted small" }, "Reduce only") : null,
            o.pocket ? h("div", { class: "muted small" }, "Isolated") : null),
          h("td", { class: "num" }, o.trig ? h("div", {}, `${o.below ? "at or below" : "at or above"} ${trigUnit(o).price(o.trig)}`) : o.market ? h("div", { "data-say": "Market order" }, "Market") : null,
            h("div", { class: o.market || o.trig ? "muted small" : "" }, `${o.market || o.trig ? "worst " : ""}${u.price(o.price)}`)), h("td", { class: "num" }, fut || S.cfg.coins?.length ? `${u.amt(o.qty)} ${u.sym}` : u.amt(o.qty)),
          h("td", { class: "small" }, result, batch ? h("div", { class: "muted" }, `batch #${batch}`) : null, open && o.until ? h("div", { class: "muted" }, `until ${fmt.when(o.until)}`) : null),
          h("td", {}, open ? [o.trig || o.by ? null : h("button", { class: "btn-link small", type: "button", onclick: () => editOrder(o) }, "Edit"), " ",
            h("button", { class: "btn-link small", type: "button", onclick: () => cancel(o) }, "Cancel")] : null)),
          note ? h("tr", {}, h("td", { colspan: 5 }, h("div", { class: "note warn" }, note))) : null];
      }))) : h("div", { class: "empty" }, "Orders you place show here."),
    S.account?.found && !S.key ? h("p", { class: "hint" }, "Orders you placed from another device show here once your trading key is unlocked. ",
      h("button", { class: "btn-link", type: "button", onclick: () => unlockKey().catch(notOpened) }, "Unlock")) : null,
    h("p", { class: "hint" }, "A trade is final once its batch is proven and settled on chain."));
}

// ---------------------------------------------------------------- advanced orders

let least = null; // the smallest order, in quote units
const smallest = async () => {
  if (least === null) try { least = (await api("api/op/v1/limits")).small?.order ?? 0; } catch { /* asked again */ }
  return least ?? 1_000_000;
};
const run = runner({ store: localStorage, locks: navigator.locks, words: (reason, p) => { const o = p && { ...p, fut: 0, ...named(S.cfg, p.fut) }; return words(reason, o, o && unit(o).sym); },
  place: () => (S.account?.found ? `zycord.program.${S.cfg.vault}.${S.account.index}` : null), open: () => !!S.key && !!S.account?.inTree,
  tell: ({ p, good, what }) => { const text = advanced.told(p, what); if (what !== "missed" && what !== "due") toast(text, good ? "ok" : "bad"); /* those two show above every page */ alerts.tell(good ? "good" : "bad", text, "orders"); },
  x: {
    sign: async (o) => (await signOrders([o]))[0],
    send: sendOrder,
    cancel: async (seq) => { try { await cancelOrder({ seq }); } catch (e) { if (!e.refused) throw e; } }, // it has traded or is cancelled already
    state: async (seq) => (await api(`api/op/v1/orders?seq=${seq}`))?.[0] || null,
    find: async ({ body, kept }) => {
      listedAt = 0;
      await refreshElsewhere();
      return loadOrders().find((o) => o.elsewhere && o.side === kept.side && o.price === kept.price && o.qty === kept.qty && marketOf(o) === body.market && (o.pocket || 0) === placeOf(body.acct) && (o.trig || 0) === (body.trig || 0)) || null;
    },
    book: (market) => api(`api/op/v1/book/${market}`),
    mark: markOf,
    pos: (market, pocket = 0) => { const list = futures.positionsNow(); return list ? list.find((p) => p.market === market && (p.pocket || 0) === pocket)?.pos || 0 : null; },
    least: smallest,
    signMany: signOrders,
    sendMany: async (signed) => { const rcs = await inParts(signed.map(({ body }) => ({ order: body })), (part) => post("api/op/v1/batch", part)); keepReceipts(signed, rcs); return rcs; },
    cancelMany: async (seqs) => {
      const key = await unlockKey(), acct = S.account.index, parts = [];
      for (const seq of seqs) { const c = { acct, seq }; parts.push({ cancel: { ...c, sig: (await signer.signCancel(key, S.cfg.chainId, S.cfg.vault, c)).sig } }); }
      const rcs = await inParts(parts, (part) => post("api/op/v1/batch", part)), all = loadOrders(acct);
      for (const o of all) if (seqs.some((seq, i) => seq === o.seq && rcs[i].ok)) Object.assign(o, { cancelled: true, cancelUndone: undefined });
      saveOrders(all, acct);
    },
    states: async (seqs) => { const out = []; for (let i = 0; i < seqs.length; i += 100) out.push(...await api(`api/op/v1/orders?seq=${seqs.slice(i, i + 100).join(",")}`)); return out; },
    waiting: async (market) => {
      const key = await unlockKey(), acct = S.account.index;
      const listed = await askWaiting(acct, Math.floor(Date.now() / 1000), async (time) => (await signer.signWaiting(key, S.cfg.chainId, S.cfg.vault, { acct, time })).sig, (body) => post("api/op/v1/waiting", body));
      const known = new Set(loadOrders(acct).filter((o) => o.ok && !o.elsewhere).map((o) => o.seq));
      return (listed || []).filter((w) => w.market === market && !placeOf(w.acct || 0) && !w.trig && !known.has(w.seq));
    },
    traded: async (market, since) => {
      const { x, y } = S.box, out = { bought: 0, sold: 0 };
      for (let from = Math.max(0, Math.floor(since / 1000)); ;) {
        const p = await api(`api/trades?x=${x}&y=${y}&from=${from}&to=${2 ** 50}`);
        for (const t of p.trades || []) if (t.market === market) out[t.buy ? "bought" : "sold"] += t.qty;
        if (!p.more) return out;
        from = p.trades.at(-1).time + 1;
      }
    },
    own: async ({ side, limit, fut }) => ownInTheWay(loadOrders(), { side, limit: Number(limit), ...named(S.cfg, fut) }),
    fees: () => spotFees(),
    time: () => clock(),
    look: (pocket) => futures.look(pocket),
  } });
const spotFees = () => ({ maker: S.cfg.fees.tiers[0].spotMaker, taker: S.cfg.fees.tiers[0].spotTaker, den: S.cfg.fees.den });
// inBook: "Cancel all" stops it. Regular purchases have nothing in the book, and a trailing stop or a rule that makes a position smaller protects it.
const inBook = (p, fut) => !p.ended && isFut(p) === fut && p.kind !== TRAIL && p.kind !== REGULAR && !(p.kind === RULE && p.reduce);
const gridOf = (o) => !!o.by && run.list().some((p) => p.id === o.by && p.kind === GRID);
const auto = automaticTrading({ h, toast, run, sure, unitOf: (market) => unit(named(S.cfg, market)), tusd, limits: () => least ?? 1_000_000, fees: spotFees, worth: worthOf, dec: () => A().quote.decimals, veil: S.veil, unlock: unlockKey, draw: () => draw(),
  other: (p) => { const e = accounts.list().find((a) => a.box.x === p.x); return e && { name: accountLabel(e, p.place.split(".").at(-1)), open: () => useAccount(e.box) }; } });
// The markets whose price a rule can wait for: each coin once, though it can be a future and a coin to hold.
const watched = () => (futures.marketsNow() || []).filter((m) => m.mark && marketNamed(m.id)).filter((m, i, all) => all.findIndex((x) => marketNamed(x.id).symbol === marketNamed(m.id).symbol) === i).map((m) => m.id);
const rule = rulesForm({ h, toast, run, sure, unitOf: (market) => unit(named(S.cfg, market)), tusd, limits: () => least ?? 1_000_000, unlock: unlockKey, draw: () => draw(), veil: S.veil, watched, look: (pocket) => futures.look(pocket) });
const advanced = advancedOrders({ h, toast, run, sure, clock, unitOf: (market) => unit(named(S.cfg, market)), tusd, limits: () => least ?? 1_000_000, unlock: unlockKey, draw: () => draw(), own: { [REGULAR]: auto, [GRID]: auto, [RULE]: rule } });
const programs = () => advanced.card(!!S.key);

const convert = convertPage({ h, S, coins, tusd, needAccount, rows: () => wallet.rows(), book: () => S.book, refreshBook, least: () => least ?? 0, ask, modal, waiting, unlock: unlockKey, unopened: notOpened, place: sendOne, draw: () => draw() });
views.convert = () => { smallest(); return convert(); };
addEventListener("beforeunload", (e) => { if (S.key && run.running().some((p) => p.kind !== REGULAR || hurry(p, Date.now()))) e.preventDefault(); }); // the browser asks before it closes the page

// ---------------------------------------------------------------- futures

// move brings dollars of the account to a pocket of its own or back (isolated.js). back: the exchange may return what is
// left once the pocket is done.
async function move({ pocket, amount, out = false, back = false }) {
  const key = await unlockKey(), acct = S.account.index;
  const rc = await sendMove({ nonce: async () => (await api(`api/op/v1/nonce/${acct}`)).next,
    sign: async (nonce) => { const m = { acct, pocket, amount: Number(amount), out, back, nonce }; return { ...m, sig: (await signer.signMove(key, S.cfg.chainId, S.cfg.vault, m)).sig }; },
    post: (body) => post("api/op/v1/moves", body), wait: (ms) => new Promise((r) => setTimeout(r, ms)) });
  if (!rc.ok) throw new Error(`The money was not moved: ${words(rc.reason)}.`);
  return rc;
}

const futures = futuresPage({ h, clock, advanced, programs, placeMany, S, tusd, api, post, toast, sure, currency: money, draw: () => draw(), needAccount, placeOrder, myOrders, modal, cancelOrder, redraw, alerts, phone, prefs, mine, bar: (...x) => info.bar(...x), move, loadOrders: () => (S.account?.found ? loadOrders() : []) });
views.futures = futures.view;

const info = marketInfo({ h, S, api, modal, toast, tusd, futures, prefs, alerts, phone, unitOf: (m) => unit(named(S.cfg, m)),
  pick: (m) => { const fut = !!named(S.cfg, m).fut; if (fut) futures.choose(m); else chooseCoin(m); location.hash = fut ? "#/futures" : "#/trade"; } });

// ---------------------------------------------------------------- funds

const wallet = walletPage({ h, S, assets, worthOf, tusd, needAccount, currency: money, money: () => futures.money(), orders: () => loadOrders(), rates, sent: () => loadWithdrawals(), draw, api, toast, futures, alerts, ownCard: () => own.card() });
views.wallet = wallet.view;
views.whatif = whatIfPage({ h, S, tusd, currency: money, modal, futures, orders: () => loadOrders(), rows: () => wallet.rows(), spot: SPOT, worthOf }).view;
views.study = studyPage({ h, S, api, modal, unitOf: (market) => unit(named(S.cfg, market)), markets: () => [[0, "ZCD"], ...(S.cfg.coins || []).map((m) => [m.id, m.symbol])] }).view;
views.phone = phone.view;

// sendWithdrawal signs a withdrawal of `v` units of one asset, sends it and keeps it. A coin's are lots.
async function sendWithdrawal(asset, v) {
  const key = await unlockKey(), acct = S.account.index;
  const { next } = await api(`api/op/v1/nonce/${acct}`);
  const w = { acct, base: asset === 1 ? 0 : Number(v), quote: asset === 1 ? Number(v) : 0, ...(asset > 1 ? { coin: asset - 1 } : {}), nonce: next };
  const { sig } = await signer.signWithdrawal(key, S.cfg.chainId, S.cfg.vault, w);
  const rc = await post("api/op/v1/withdrawals", { ...w, sig });
  if (!rc.ok) throw new Error(`Withdrawal refused: ${words(rc.reason)}`);
  saveWithdrawals([...loadWithdrawals(acct), { ...withdrawalRecord(w, rc), at: Math.floor(Date.now() / 1000) }], acct);
  return { w, rc };
}

views.funds = () => {
  const a = S.account;
  const dc = assetOf(S.depositAsset), wc = assetOf(S.withdrawAsset);
  const mine = a?.wallet ? (asset) => (asset === 0 ? a.wallet.base : asset === 1 ? a.wallet.quote : lotsIn(a.walletCoins, asset - 1)) : null; // the sandbox wallet
  const rows = a?.found ? wallet.rows() : null, rowOf = (asset) => rows?.find((r) => r.asset === asset);
  const units = (asset, v) => fmt.fromUnits(v, assetOf(asset).decimals);
  const plain = (asset, v) => fmt.fromUnits(v, assetOf(asset).decimals, 0).replace(/,/g, "");
  const useAll = (input, asset, v) => (BigInt(v) > 0n ? h("button", { class: "btn-link", type: "button", onclick: () => { input.value = plain(asset, v); } }, "Use all") : null);
  let amt, err;
  const deposit = async () => {
    const v = fmt.toUnits(amt.value, dc.decimals), sym = dc.symbol;
    if (!v || v === 0n) { err.textContent = "Enter an amount."; return; }
    try {
      if (!(await ask(`Deposit ${amt.value} ${sym}?`, [h("p", {}, `Your wallet sends ${amt.value} ${sym} to the exchange vault for account #${a.index}. It shows in your balance once the next batch includes it.`)], { confirm: "Deposit" }))) return;
      await act(dc.market ? "deposit-coin" : S.depositAsset === 0 ? "deposit" : "deposit-token", { index: a.index, ...(dc.market ? { market: dc.market } : {}), amount: v.toString() }, `Deposit ${sym}`, "");
      toast("Deposit sent. It counts once the next batch includes it.", "ok");
      amt.value = "";
      await Promise.all([refreshAccount(), refreshMoves()]);
      draw();
    } catch (e) { toast(e.message, "bad"); }
  };
  const spendable = () => { const m = futures.money(); return m?.open ? m.free : BigInt(a.balance.quote); };
  let wa, werr;
  const withdraw = async () => {
    const v = fmt.toUnits(wa.value, wc.decimals);
    if (!v || v === 0n) { werr.textContent = "Enter an amount."; return; }
    if (v > (wc.market ? lotsIn(a.coins, wc.market) : S.withdrawAsset === 0 ? BigInt(a.balance.base) : spendable())) { werr.textContent = "That is more than your available balance."; return; }
    try {
      if (!(await ask(`Withdraw ${wa.value} ${wc.symbol} to your wallet?`, [h("p", {}, "The exchange pays this to your account's owner wallet with the next batch. It always goes to your own wallet, never anywhere else."),
        h("dl", { class: "kv" }, h("dt", {}, wc.symbol), h("dd", {}, units(S.withdrawAsset, v)))], { confirm: "Withdraw" }))) return;
      const { rc } = await sendWithdrawal(S.withdrawAsset, v);
      toast(`Withdrawal accepted for batch #${rc.batch}. It is paid when that batch settles.`, "ok");
      wa.value = "";
      draw();
    } catch (e) { toast(e.message, "bad"); }
  };
  const blocked = needAccount();
  const free = rowOf(S.withdrawAsset);
  return h("div", {},
    h("h1", {}, "Deposit & withdraw"),
    h("p", { class: "lead" }, S.cfg.coins?.length ? "Move test coins between your wallet and your exchange account." : "Move test ZCD and tUSD between your wallet and your exchange account."),
    blocked, vaults.notice(),
    a?.round !== undefined ? null : h("div", { class: "grid g2 mt" },
      h("div", { class: "card" }, h("h2", {}, "Deposit"),
        h("label", { class: "field" }, h("span", {}, "Coin"),
          wallet.coinSelect("Coin to deposit", S.depositAsset, (i) => (mine ? `${S.veil(units(i, mine(i)))} in your wallet` : ""), (i) => { S.depositAsset = i; amt.value = ""; draw(true); })),
        live() ? h("p", { class: "muted small" }, "Pay in from the wallet that opened this account. The vault refuses money from any other.") : null,
        h("label", { class: "field" }, h("span", {}, "Amount"),
          h("div", { class: "input" }, amt = h("input", { inputmode: "decimal", placeholder: "0.00", "data-keep": "dep" }), h("span", { class: "unit" }, dc.symbol), stepper(h, amt, "Amount", dc.symbol, moneySteps(S.depositAsset)))),
        mine ? h("p", { class: "hint" }, `Your sandbox wallet holds ${S.veil(units(S.depositAsset, mine(S.depositAsset)))} ${dc.symbol}. `, useAll(amt, S.depositAsset, mine(S.depositAsset))) : null,
        err = h("div", { class: "err" }),
        h("button", { class: "btn btn-lg", type: "button", disabled: a?.found && !blocked ? null : true, onclick: deposit }, "Deposit"),
        live() && dc.market ? h("p", { class: "hint" }, `First ${dc.symbol} deposit from this wallet? `,
          h("button", { class: "btn-link", type: "button", onclick: () => act("approve-coin", { market: dc.market }, `Allow ${dc.symbol} deposits`, "").then(() => toast(`${dc.symbol} deposits allowed.`, "ok"), (e) => toast(e.message, "bad")) }, `Allow ${dc.symbol} deposits`), " once first.") : null,
        live() && S.depositAsset === 1 ? h("p", { class: "hint" }, "First tUSD deposit from this wallet? ",
          h("button", { class: "btn-link", type: "button", onclick: () => act("approve", {}, "Allow tUSD deposits", "").then(() => toast("tUSD deposits allowed.", "ok"), (e) => toast(e.message, "bad")) }, "Allow tUSD deposits"), " once first.") : null),
      h("div", { class: "card" }, h("h2", {}, "Withdraw"),
        h("label", { class: "field" }, h("span", {}, "Coin"),
          wallet.coinSelect("Coin to withdraw", S.withdrawAsset, (i) => (rows ? `${S.veil(units(i, rowOf(i).free))} available` : ""), (i) => { S.withdrawAsset = i; wa.value = ""; draw(true); })),
        h("label", { class: "field" }, h("span", {}, "Amount"),
          h("div", { class: "input" }, wa = h("input", { inputmode: "decimal", placeholder: "0.00", "data-keep": "wd" }), h("span", { class: "unit" }, wc.symbol), stepper(h, wa, "Amount", wc.symbol, moneySteps(S.withdrawAsset)))),
        free ? h("p", { class: "hint" }, `Available: ${S.veil(units(S.withdrawAsset, free.free))} ${wc.symbol}. `, useAll(wa, S.withdrawAsset, free.free),
          free.orders ? ` Another ${S.veil(units(S.withdrawAsset, free.orders))} is set aside for your open orders.` : "") : null,
        werr = h("div", { class: "err" }),
        h("button", { class: "btn btn-lg btn-ghost", type: "button", disabled: a?.found && !blocked ? null : true, onclick: withdraw }, "Withdraw"),
        h("p", { class: "muted small" }, "Paid to your own wallet with the next batch. Signed with your trading key. The exchange pays out a limited amount in a day, as a protection against theft. A large withdrawal that goes over it is paid on the second day after."))),
    bridge.card(),
    h("div", { class: "card mt" }, h("div", { class: "card-head" }, h("h2", {}, "Your account"), h("a", { href: "#/wallet" }, "Open your wallet")), balanceCards(),
      a?.found ? h("p", { class: "hint" }, `Balances as of batch #${a.balanceAt}. Amounts arriving are deposits the next batch will credit.`) : null,
      (a?.late || []).map((l) => h("div", { class: "note warn" }, h("div", {}, h("b", {}, `${[l.base ? `${S.veil(zcd(l.base))} ZCD` : "", l.quote ? `${S.veil(tusd(l.quote))} tUSD` : "", ...(l.coins || []).map((c) => S.veil(coinText(c.market, c.lots)))].filter(Boolean).join(" and ")} is on its way to your wallet. `),
        `It went over the exchange's daily limit, so the vault keeps it for you until ${fmt.when(l.from)}. Then it is paid by itself.`)))),
    wallet.movesCard(5));
};

// ---------------------------------------------------------------- account safety

views.safety = () => {
  const a = S.account;
  const lockOp = async (action) => {
    try {
      const lock = action === "lock";
      const ok = await ask(lock ? "Lock your account?" : "Ask to unlock?", lock ? [
        h("p", {}, "Use this if you think your trading key was stolen. While your account is locked:"),
        h("ul", {}, h("li", {}, "nobody can trade spot with it, not even you;"), h("li", {}, "withdrawals and exits still work, and always pay your own wallet.")),
        h("p", { class: "muted small" }, "Unlocking takes 7 days from when you ask. Your wallet sends this request.")] :
        [h("p", {}, "Your account unlocks 7 days after this request. You can keep withdrawing meanwhile.")], { confirm: lock ? "Lock account" : "Ask to unlock", danger: lock });
      if (!ok) return;
      await (a.round !== undefined ? vaults.lockIt() : act(action, { index: a.index }, lock ? "Lock your account" : "Ask to unlock", ""));
      toast(lock ? "Lock requested. It applies with the next batch." : "Unlock requested.", "ok");
      await refreshAccount();
      draw();
    } catch (e) { toast(e.message, "bad"); }
  };
  const exit = async () => {
    try {
      const ok = await ask("Request your exit?", [
        h("p", { "data-both": "" }, `This asks the exchange to close your positions and pay your whole balance to your wallet. The operators must do it within ${fmt.ago(S.cfg.exitDelay)}, or a little longer if many people ask at once or your positions take several batches to close. You cannot place new orders while you wait.`),
        h("div", { class: "note warn" }, h("div", { "data-both": "" }, h("b", {}, "If they do not, "), "anyone may freeze the exchange. A freeze is permanent and stops trading for everyone; every account then leaves from the last proven balances with the escape tool. Read ", h("a", { href: "#/escape" }, "Leaving on your own"), " first.")),
        h("p", { class: "muted small" }, "For a normal withdrawal, use Deposit & withdraw instead.")], { confirm: "Request exit", danger: true, typed: "EXIT" });
      if (!ok) return;
      await act("exit", { index: a.index }, "Request your exit", "");
      toast("Exit requested.", "ok");
      await refreshAccount();
      draw();
    } catch (e) { toast(e.message, "bad"); }
  };
  return h("div", {},
    h("h1", {}, "Account safety"),
    h("p", { class: "lead" }, "Your trading key, locking your account, and asking for your exit.",
      accounts.several() ? [" This page is for ", h("b", {}, accounts.label()), ". ", h("a", { href: "#/accounts" }, "Change the account")] : null),
    vaults.notice(),
    h("div", { class: "grid g2" },
      h("div", { class: "card" }, h("h2", {}, "Trading key"),
        S.box ? h("div", {},
          h("dl", { class: "kv" },
            h("dt", {}, "Status"), h("dd", {}, S.key ? "Unlocked in this tab" : "Locked"),
            h("dt", {}, "Second factor"), h("dd", {}, own.owns(S.box) ? h("span", { class: "pill ok" }, "Opens with your passkey") : sf.isProtected(S.box) ? h("span", { class: "pill ok" }, sf.method(S.box) === "passkey" ? "On: passkey" : "On: authenticator app") : h("span", { class: "pill grey" }, "Off")),
            h("dt", {}, "Account"), h("dd", {}, a?.found ? `#${a.index}` : "not registered"),
            h("dt", {}, "Public key"), h("dd", { class: "mono" }, fmt.shortHex(S.box.x, 6)),
            h("dt", {}, "Created"), h("dd", {}, new Date(S.box.created).toLocaleDateString("en-GB", { dateStyle: "medium" }))),
          h("div", { class: "mt key-btns" },
            own.owns(S.box) ? null : h("button", { class: "btn btn-ghost", type: "button", onclick: () => downloadBackup() }, "Download backup"),
            own.owns(S.box) ? null : sf.isProtected(S.box) ? h("button", { class: "btn btn-ghost", type: "button", onclick: removeSecond }, "Turn off second factor") :
              [S.cfg.authenticator ? h("button", { class: "btn", type: "button", onclick: addAuthenticator }, "Add an authenticator app (2FA)") : null,
                h("button", { class: S.cfg.authenticator ? "btn btn-ghost" : "btn", type: "button", onclick: addPasskey }, "Add a passkey (2FA)")],
            S.key ? h("button", { class: "btn btn-ghost", type: "button", onclick: () => lockKeys() }, "Lock key now") :
              h("button", { class: "btn btn-ghost", type: "button", onclick: () => unlockKey().then(draw, notOpened) }, "Unlock")),
          h("p", { class: "hint" }, own.owns(S.box) ? "The key belongs to your wallet: the passkey or the 24 words bring it back. It is asked for when the key is unlocked, not for every order, so lock the key when you leave." : sf.method(S.box) === "authenticator" ?
            "The key and its backups open with your passcode and a code from your authenticator app, or the recovery code. It is asked for when the key is unlocked, not for every order, so lock the key when you leave. If you lose them, your funds can still leave through your wallet's exit request." : sf.isProtected(S.box) ?
            "The key and its backups open with your passcode and your passkey or recovery code. It is asked for when the key is unlocked, not for every order, so lock the key when you leave. If you lose them, your funds can still leave through your wallet's exit request." :
            "The backup is encrypted with your passcode. The second factor (2FA) adds another lock: a code from an authenticator app, or a passkey. Without the backup and the passcode, the key cannot be recovered; your funds can still leave through your wallet's exit request.")) :
          h("div", {}, h("p", { class: "muted" }, "No trading key in this browser yet."), h("button", { class: "btn", type: "button", onclick: createKey }, "Create key"), " ",
            h("button", { class: "btn btn-link", type: "button", onclick: restoreKey }, "Restore a backup"))),
      h("div", { class: "card" }, h("h2", {}, "Lock your account"),
        h("p", { class: "muted small" }, "If your trading key may have been stolen, lock your account. Trading stops; withdrawals and exits to your own wallet still work. Unlocking takes 7 days."),
        h("dl", { class: "kv" }, h("dt", {}, "Now"), h("dd", {}, lockState(a))),
        h("div", { class: "mt" }, a?.lock?.own && a.round !== undefined ? h("p", { class: "hint" }, "The account of a round stays locked. It can still close its positions.") : a?.lock?.own ?
          h("button", { class: "btn btn-ghost", type: "button", disabled: a?.found && a.inTree ? null : true, onclick: () => lockOp("unlock") }, "Ask to unlock") :
          h("button", { class: "btn btn-warn", type: "button", disabled: a?.found && a.inTree ? null : true, onclick: () => lockOp("lock") }, "Lock account")),
        h("p", { class: "hint" }, "The exchange also watches for you: it takes no order far worse than the market price, and stops an account that loses a large part of its value in one day at bad prices until your wallet confirms."),
        S.status?.locks && !S.status.locks.on ? h("p", { class: "hint" }, "The council has switched new self-locks off; unlocks still work.") : null)),
    phrase.card(),
    heirs.card(),
    a?.round !== undefined ? null : h("div", { class: "card mt" }, h("h2", {}, "Request your exit"),
      a?.exitAt ? h("div", { class: "note warn" }, h("div", {}, `You asked for your exit on ${fmt.when(a.exitAt)}. If no batch pays it by ${fmt.when(a.freezeAt)}, anyone may freeze the exchange and you can leave with the escape tool.`)) :
        h("p", { class: "muted" }, "Asks for your whole balance to be paid to your wallet. Use this if the operators will not process your withdrawals. If your wallet's request is not carried, the escape tool sends it on the open path that no operator can filter."),
      h("button", { class: "btn btn-warn", type: "button", disabled: a?.found && !a.exitAt ? null : true, onclick: exit }, "Request exit"), " ",
      h("a", { class: "btn btn-ghost", href: "#/escape" }, "How leaving on your own works")));
};

// ---------------------------------------------------------------- several accounts

// The keys of further accounts: from the page's own wallet, if that is the one in use.
const seal = async (...a) => own.mark(await ks.seal(...a));
const generate = async () => (own.on() ? own.generate() : signer.generate());
const accounts = subAccounts({ h, S, api, act, ask, modal, toast, draw, coins, openKey, seal, generate, validBox, owned: (box) => own.owns(box),
  secondFactor: () => sf.isProtected(S.box), backup: downloadBackup, switchTo: useAccount, restore: () => restoreKey(), rows: () => wallet.rows(), withdraw: sendWithdrawal, loadWithdrawals, saveWithdrawals });
views.accounts = accounts.view;

const vaults = sharedVaults({ h, S, api, act, ask, modal, toast, draw, coins, live, accounts, openKey, seal, generate, switchTo: useAccount, ownWallet: () => own.on(), more: (r) => record.ofRound(r) });
views.vaults = vaults.view;

const check = checkPage({ h, S, api, draw: () => draw(true), toast, assets, live, contracts });
views.check = check.view;
views.tax = taxPage({ h, S, api, draw: () => draw(true), toast, live }).view;

const proofs = proofsPage({ h, S, api, draw: () => fresh(), toast, contracts, live });
views.proofs = proofs.view;

const own = passkeyWallet({ h, S, api, ask, modal, waiting, toast, draw, live, assets, seal: ks.seal, keep: accounts, phrase,
  signedIn: async (box, key) => { keepBox(box); S.key = key; await refreshAccount(); draw(); },
  signedOut: (gone) => {
    accounts.letGo(gone);
    gone.forEach((x) => unlocked.delete(x));
    if (gone.includes(S.box?.x)) {
      ks.forget();
      Object.assign(S, { box: null, key: null, account: null, pnl: null, moves: null });
      futures.forget();
    }
    location.hash = "#/start";
    draw();
  } });

const heirs = inheritance({ h, S, api, act, ask, modal, toast, draw, live, accounts, switchTo: useAccount, own, say: language.say, refreshAccount, tell: alerts.tell,
  amounts: (p, more) => [Number(p.base) ? `${S.veil(zcd(p.base))} ZCD` : null, Number(p.quote) ? `${S.veil(tusd(p.quote))} tUSD` : null, ...(more || []).map((c) => S.veil(coinText(c.market, c.lots)))].filter(Boolean) });
views.heir = heirs.view;

const bridge = dollarBridge({ h, S, api, act, ask, waiting, toast, draw, coins, live, refreshAccount, ownWallet: () => own.on() });

// ---------------------------------------------------------------- escape guide (draft)

views.escape = () => h("div", {},
  h("h1", {}, "Leaving on your own"),
  h("div", { class: "card" },
    h("p", {}, "The vault is designed to let you take your funds out without the operators, if they ever stop."),
    h("p", { class: "muted" }, "The guide for it is still being written and is not part of this demo.")));

// ---------------------------------------------------------------- fees

const referrals = referralsPart({ h, S, api, post, zcd, tusd, unlockKey, toast, draw,
  sign: (key, r) => signer.signReferral(key, S.cfg.chainId, S.cfg.vault, r) });
const rewards = rewardsPage({ h, S, api, tusd, referrals, needAccount, draw });
views.rewards = rewards.view;
const record = recordPage({ h, S, api, post, ask, modal, toast, draw, signer, unlockKey, needAccount, tusd, live });
views.record = record.view;
const quality = qualityPage({ h, S, api, tusd, needAccount, sent: () => loadOrders(), clock, draw });
views.quality = quality.view;

views.fees = () => {
  const den = S.cfg.fees.den;
  const tiers = S.cfg.fees.tiers, fut = S.cfg.futures.length > 0;
  const ex = 1000;
  return h("div", {},
    h("h1", {}, "Fees"),
    h("p", { class: "lead" }, "You pay a small share of each trade's value, in tUSD. A taker's order fills against one already in the book; a maker's order was in the book first."),
    referrals.feesCard(),
    referrals.any() && h("div", { class: "note info" }, h("div", {}, "Keeping ZCD here or bringing a friend lowers your fees. ", h("a", { href: "#/rewards" }, "Open Rewards"))),
    h("div", { class: "card mt" }, h("h2", {}, "Fee schedule"),
      h("div", { class: "table-wrap" }, h("table", { id: "tiers" },
        h("tr", {}, h("th", {}, "Your 14-day volume"), h("th", { class: "num" }, "Spot taker"), h("th", { class: "num" }, "Spot maker"),
          fut ? [h("th", { class: "num" }, "Futures taker"), h("th", { class: "num" }, "Futures maker")] : null),
        tiers.map((t, i) => h("tr", {},
          h("td", {}, i === 0 ? "Everyone" : `From ${tusd(t.minVolume, 0)} tUSD`),
          [t.spotTaker, t.spotMaker, ...(fut ? [t.perpTaker, t.perpMaker] : [])].map((r) => h("td", { class: "num" }, fmt.pct(r, den))))))),
      h("p", { class: "hint" }, `Volume counts spot trades twice, and all accounts of your wallet together.${fut ? " Futures fees are a share of the position's full value, not of the margin you put in." : ""}`)),
    h("div", { class: "grid g2 mt" },
      h("div", { class: "card" }, h("h2", {}, "Example"),
        h("p", {}, `Buying ${ex.toLocaleString()} tUSD worth of ZCD as a taker costs at most `, h("b", {}, `${(ex * tiers[0].spotTaker / den).toFixed(2)} tUSD`), " in fees."),
        h("p", { class: "muted small" }, "Every order states the most it lets the operator charge (its fee cap), and the proof checks it.")),
      h("div", { class: "card" }, h("h2", {}, "Where fees go"),
        h("p", { class: "muted small" }, "The vault splits the fees it collects: 30% to the SAFU fund, 40% to buying back ZCD under a fixed rule, and 30% to the Zycord Foundation. Nobody else can take them."),
        h("p", { class: "muted small" }, "Deposits, withdrawals and exits pay only the network's own fees, from your wallet."))));
};

// ---------------------------------------------------------------- settings and privacy

const lockState = (a) => (!a?.found ? "–" : a.lock?.own ? (a.lock.unlockAt ? `Locked until ${fmt.when(a.lock.unlockAt)}` : "Locked") : a.lockQueued?.length ? "Change waiting for the next batch" : "Not locked");
const privacy = privacyPage({ h, S, modal, toast, phone, backup: () => downloadBackup(), owned: () => own.on(), atWork: () => run.running().length > 0, leave: () => phone.end() });
views.privacy = privacy.view;

const settingsView = settingsPage({ h, S, modal, toast, draw: () => draw(), prefs, language, money, alerts, phone, privacy,
  priceAlerts: { count: () => alerts.book(S.cfg.vault).list().length, open: () => info.alertFor(0) },
  key: { waits: () => idle.waits(), lock: () => lockKeys(), unlock: () => unlockKey().then(() => draw(), notOpened), backup: () => downloadBackup(),
    state: () => ({ box: !!S.box, open: !!S.key, owned: own.owns(S.box), account: lockState(S.account),
      second: !S.box ? "" : own.owns(S.box) ? "Your passkey" : !sf.isProtected(S.box) ? "Off" : sf.method(S.box) === "passkey" ? "On: passkey" : "On: authenticator app" }) },
  changed: (c) => { if (c.usual) { S.orderType = c.usual.spot; futures.usual(); } if (c.day) info.again(); } });
views.settings = settingsView.view;
// chosen is the language, the currency and the theme for other parts of the page: pick(what) opens the window that
// chooses, now(what) says what is chosen, offered(what) whether there is a choice. A change fires "zycord-settings".
const { chosen } = settingsView;

const route = (to) => () => { location.hash = `#/${to}`; };
const flip = () => { if (!prefs.set({ hide: !prefs.get().hide })) toast("This browser does not keep settings.", "bad"); draw(); };
const here = () => (S.route === "futures" ? "futuresTicket" : S.route === "trade" ? "ticket" : null);
const toSide = (side) => () => { if (S.route === "futures") futures.set({ side }); else if (here()) { S.side = side; draw(); } };
const toType = (type) => () => { if (S.route === "futures") futures.set({ type }); else if (here()) { S.orderType = type; draw(); } };
const toField = (name) => () => { const i = here() && $(here())?.querySelector(`[data-field="${name}"], [data-adv="${name === "price" ? "worst" : name}"]`); i?.focus(); i?.select(); };
shortcuts({ prefs, free: () => S.cfg && $("modal").hidden && !document.querySelector(".arranging") && !spotPanels.held() && !futures.held(),
  does: { buy: toSide(1), sell: toSide(0), market: toType("market"), limit: toType("limit"), amount: toField("amount"), price: toField("price"),
    cancel: () => { if (here() && S.account?.found) cancelMany(S.route === "futures", true); },
    hide: flip, trade: route("trade"), futures: () => { if (S.cfg.futures.length) route("futures")(); }, wallet: route("wallet"), help: () => settingsView.keys() } });

// ---------------------------------------------------------------- status

views.status = () => {
  const st = S.status;
  if (!st) return h("div", { class: "loading" }, "Loading…");
  if (st.error) return h("div", {}, h("h1", {}, "Demo status"), h("div", { class: "note bad" }, st.error));
  const tile = (label, value, sub, extra) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), sub ? h("div", { class: "sub" }, sub) : null, extra || null);
  const meter = (num, den, cls) => {
    const m = h("div", { class: `meter ${cls}` }, h("div"));
    const d = Number(den) || 0;
    m.firstChild.style.width = `${d ? Math.min(100, (Number(num) / d) * 100) : 0}%`;
    return m;
  };
  const ins = st.insurance;
  const exitsOld = (st.exits || []).filter((e) => e.age > (e.freezeAt - e.at) / 2);
  return h("div", {},
    h("h1", {}, "Demo status"),
    h("p", { class: "lead" }, `What anyone could check about an exchange built this way, read from the ${st.source === "sandbox" ? "sandbox" : "chain"} at block ${st.height}.`),
    (st.notes || []).map((n) => h("div", { class: "note info mb" }, n)),
    st.frozen ? h("div", { class: "note bad mb" }, h("div", {}, h("b", {}, "The vault is frozen. "), "No more batches. Every account leaves from the last proven balances with the escape tool.")) : null,
    h("div", { class: "grid g4" },
      tile("Vault", st.frozen ? "Frozen" : st.paused ? "Paused" : "Running", st.frozen ? "escape only" : st.paused ? `until ${fmt.when(st.paused)}` : "taking batches"),
      tile("Last batch", `#${st.batch}`, st.batchTime ? `${fmt.ago(st.beacon - st.batchTime)} ago` : "none yet"),
      tile("Accounts", String(Math.max(0, st.nextIdx - 1)), `${st.nextIdx - st.regDone} waiting to open`),
      tile("Open exit requests", String((st.exits || []).length), exitsOld.length ? `${exitsOld.length} past half the delay` : `freeze possible after ${fmt.ago(st.exitDelay)}`)),
    h("div", { class: "grid g3 mt" },
      h("div", { class: "card" }, h("h2", { "data-say": "Leading operator" }, "Leader"),
        h("dl", { class: "kv" },
          h("dt", {}, "Operator"), h("dd", { class: "mono" }, fmt.shortHex(st.leader.address, 4) || "–"),
          h("dt", {}, "Slot"), h("dd", {}, String(st.leader.slot)),
          h("dt", {}, "Leading since"), h("dd", {}, fmt.when(st.leader.since)),
          h("dt", {}, "Came in by"), h("dd", {}, st.leader.takeover ? "fallback takeover" : "rotation"),
          st.leader.fallbackAt ? [h("dt", {}, "Fallback possible"), h("dd", {}, fmt.when(st.leader.fallbackAt))] : null),
        st.operator ? h("p", { class: "hint" }, `Operator daemon: batch #${st.operator.open} open, ${st.operator.sealed.length} sealed and waiting for proof.`) : null,
        st.published !== undefined && st.published !== null ? h("p", { class: "hint" }, `Data published up to batch #${st.published}.`) : null),
      h("div", { class: "card" }, h("h2", {}, "Insurance fund"),
        h("p", { class: "muted small" }, "The perps insurance fund (account 0). Open interest may grow only while it holds at least the minimum."),
        h("dl", { class: "kv" }, h("dt", {}, "Holds"), h("dd", {}, `${tusd(ins.balance)} tUSD`), h("dt", {}, "Minimum"), h("dd", {}, `${tusd(ins.min)} tUSD`)),
        meter(ins.balance, ins.min || ins.balance || 1, ins.atMin ? "ok" : "bad"),
        h("p", { class: "hint" }, ins.atMin ? "At or above the minimum." : "Below the minimum: open interest cannot grow.")),
      h("div", { class: "card" }, h("h2", {}, "SAFU fund"),
        h("p", { class: "muted small" }, "A reserve the SAFU council may pay hack claims from, by a 3-of-5 vote after a timelock. It promises nothing to anyone."),
        st.safu.known ? h("div", {},
          h("dl", { class: "kv" }, h("dt", {}, "Holds"), h("dd", {}, st.safu.balance ? `${tusd(st.safu.balance)} tUSD` : "–"),
            h("dt", {}, "Cap"), h("dd", {}, `${tusd(st.safu.cap)} tUSD`), h("dt", {}, "Attested periods"), h("dd", {}, String(st.safu.periods))),
          meter(st.safu.balance || 0, st.safu.cap || 0, ""),
          h("p", { class: "hint" }, "The cap is 120% of the average user assets the council attested over the last 30 periods. Anything above it goes to buybacks."),
          st.safu.claim ? h("div", { class: "note warn" }, `A claim of ${tusd(st.safu.claim)} tUSD is open.`) : null) :
          h("p", { class: "muted" }, "The server was not told the fund's address."))),
    (st.outflow || []).every((o) => !o.cap) ? null : h("div", { class: "card mt" }, h("h2", {}, "Daily limit"),
      h("p", { class: "muted small" }, "Batches pay out at most this much in a day. What goes over it waits in the vault for its owner and is paid on the second day after. Small payments have some room of their own."),
      h("div", { class: "grid g2" }, [["ZCD", zcd], ["tUSD", tusd]].map(([unit, f], i) => {
        const o = (st.outflow || [])[i] || { out: 0, cap: 0 };
        return h("div", {}, h("dl", { class: "kv" }, h("dt", {}, unit), h("dd", {}, `${f(o.out)} of ${f(o.cap)} used today`)), meter(o.out, o.cap, ""));
      }))),
    h("div", { class: "grid g2 mt" },
      h("div", { class: "card" }, h("h2", {}, "Open exit requests"),
        (st.exits || []).length ? h("table", {}, h("tr", {}, h("th", {}, "Account"), h("th", {}, "Asked"), h("th", { class: "num" }, "Age"), h("th", {}, "Anyone may freeze from")),
          st.exits.map((e) => h("tr", {}, h("td", {}, `#${e.index}`), h("td", {}, fmt.when(e.at)), h("td", { class: "num" }, fmt.ago(e.age)), h("td", {}, fmt.when(e.freezeAt))))) :
          h("div", { class: "empty" }, "None open right now.")),
      h("div", { class: "card" }, h("h2", {}, "Council proposals"),
        (st.proposals || []).length ? h("table", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "What"), h("th", { class: "num" }, "Votes"), h("th", {}, "Lapses")),
          st.proposals.map((p) => h("tr", {}, h("td", {}, String(p.id)), h("td", {}, p.kindName || `kind ${p.kind}`), h("td", { class: "num" }, `${p.votes} of ${p.needed}`), h("td", {}, fmt.when(p.lapsesAt))))) :
          h("div", { class: "empty" }, "No open proposals."))),
    h("div", { class: "grid g2 mt" },
      h("div", { class: "card" }, h("h2", {}, "Appointments waiting"),
        (() => {
          const rows = [...(st.operators || []).filter((o) => o.pending).map((o) => ["Operator", o]), ...(st.signers || []).filter((o) => o.pending).map((o) => ["Price signer", o])];
          return rows.length ? h("table", {}, h("tr", {}, h("th", {}, "Role"), h("th", {}, "Slot"), h("th", {}, "New holder"), h("th", {}, "Applies")),
            rows.map(([r, o]) => h("tr", {}, h("td", {}, r), h("td", {}, String(o.slot)), h("td", { class: "mono" }, o.pending.address ? fmt.shortHex(o.pending.address, 4) : "removal"), h("td", {}, fmt.when(o.pending.at))))) :
            h("div", { class: "empty" }, "None. A new one waits 7 days, longer than you need to leave. The council can remove an operator at once.");
        })(),
        (st.waits || []).length ? h("table", {}, h("tr", {}, h("th", {}, "Voted by the council"), h("th", {}, "To"), h("th", {}, "Applies")),
          st.waits.map((x) => h("tr", {}, h("td", {}, x.what), h("td", { class: "mono" }, x.address ? fmt.shortHex(x.address, 4) : "–"), h("td", {}, fmt.when(x.at))))) : null,
        h("p", { class: "hint" }, (() => { const n = (st.operators || []).filter((o) => o.address).length, m = (st.signers || []).filter((o) => o.address).length; return `${n} ${n === 1 ? "operator" : "operators"} and ${m} ${m === 1 ? "price signer" : "price signers"} in office.`; })())),
      h("div", { class: "card" }, h("h2", {}, "Blocked wallets"),
        st.blocked.wallets.length ? h("table", {}, h("tr", {}, h("th", {}, "Wallet"), h("th", {}, "Reason"), h("th", {}, "Accounts")),
          st.blocked.wallets.map((b) => h("tr", {}, h("td", { class: "mono" }, fmt.shortHex(b.wallet, 4)), h("td", {}, ["", "Sanctions list", "Police order", "Court order", "Other authority", "Quick hold, 3 days"][b.reason] || `reason ${b.reason}`),
            h("td", {}, b.accounts.map((x) => `#${x}`).join(", "))))) : h("div", { class: "empty" }, "None."),
        h("p", { class: "hint" }, `${st.blocked.complete ? "Complete" : "Still reading the chain"}. A blocked wallet cannot register or deposit. In vaults of the hold version, what it withdraws is held until it is unblocked; in older vaults it is paid. Self-locks: ${st.locks.queued - st.locks.applied} waiting.`))));
};

// ---------------------------------------------------------------- the foot of the page and what it leads to

const has = (route) => Boolean(views[route]) && ((route !== "futures" && route !== "whatif") || S.cfg.futures.length > 0) && (route !== "vaults" || Boolean(S.cfg.vaults)) && (route !== "heir" || Boolean(S.cfg.heirs)) && (route !== "record" || Boolean(S.cfg.record)) && (route !== "proofs" || Boolean(S.cfg.proofs)) && (route !== "phone" || phone.offered());
Object.assign(views, infoPages({ h, has, days: () => fmt.ago(S.cfg.exitDelay) }));

// ---------------------------------------------------------------- router

// The page keeps the place it is scrolled to by itself: a browser that puts back an old place after a reload, while
// the page is still filling, would leave the trader at its lower end.
history.scrollRestoration = "manual";
let scrolled = 0; // when the trader last scrolled
for (const e of ["wheel", "touchmove", "scroll"]) addEventListener(e, () => { scrolled = Date.now(); }, { passive: true });
document.addEventListener("click", (e) => { // the menu's entry of the page that is open goes to its top
  const a = e.target.closest?.('a[href^="#/"]');
  if (a && a.getAttribute("href") === location.hash) window.scrollTo(0, 0);
});

let lastRoute = "";
function draw(soft = false) {
  if (spotPanels.held() || futures.held()) return; // a panel in the reader's hand stays there: the next tick draws the page
  const view = $("view");
  const [r, part] = (location.hash.replace(/^#\/?/, "") || "start").split(/[?/]/);
  S.route = views[r] && (r !== "record" || S.cfg?.record) && (r !== "heir" || S.cfg?.heirs) ? r : "start";
  if (soft && (S.route === "escape" || views[S.route].still)) return; // a text that does not change
  if (soft && views[S.route].again?.()) return; // it brings itself up to date where it stands
  const y = window.scrollY;
  const had = document.activeElement, focusVisible = had?.matches(":focus-visible"), kept = {}, menu = had?.dataset?.coin;
  if (soft) view.querySelectorAll("input[data-keep]").forEach((i) => { kept[i.dataset.keep] = i.type === "checkbox" ? i.checked : i.value; });
  view.replaceChildren(views[S.route]());
  for (const [k, v] of Object.entries(kept)) {
    const i = view.querySelector(`input[data-keep="${k}"]`);
    if (!i) continue;
    if (i.type === "checkbox") i.checked = v; else i.value = v;
    i.dispatchEvent(new Event("input"));
  }
  if (menu) view.querySelector(`select[data-coin="${menu}"]`)?.focus({ preventScroll: true });
  else if (had !== document.activeElement && view.contains(had)) had.focus({ preventScroll: true, focusVisible }); // the chart, for the arrow keys
  if (S.route !== lastRoute) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); lastRoute = S.route; if (part) $(part)?.scrollIntoView(); } // #/wallet/download
  else if (Math.abs(window.scrollY - y) >= 1) window.scrollTo(0, y); // only if it moved: scrollTo ends a scroll that is under way
  renderChrome();
  feed.follow(S.route === "trade" ? S.spot : S.route === "convert" ? 0 : S.route === "futures" ? futures.market() : null);
}

async function main() {
  $("settingsBtn").onclick = route("settings"); // from the start: it can be pressed before the first answers are here
  phrase.show($("phraseBar"), true); // also when the server does not answer
  try {
    S.cfg = await api("api/config");
  } catch (e) {
    $("view").replaceChildren(h("div", { class: "note bad" }, e.refused ? `Stop: the server says something else about the exchange than this version of the page ("${e.refused}"). Do not sign anything.` : `The exchange server is not answering: ${e.message}`));
    return;
  }
  S.wallet = S.cfg.mode === "live" ? new ZcdWallet(S.cfg.connector) : new SandboxWallet();
  const box = ks.load();
  if (box && validBox(box)) accounts.keep(box); // also a key from before there were several
  S.box = box && validBox(box) && box.vault === S.cfg.vault ? box : accounts.list()[0]?.box || null;
  signer.loadSigner().then(async () => {
    // The page checks the server's domain against its own: a signature is only ever made for the
    // vault shown here.
    const d = await signer.domain(S.cfg.chainId, S.cfg.vault);
    if (d !== S.cfg.domain) toast("Warning: the server's vault domain differs from the one this page computes.", "bad");
  }).catch((e) => toast(`The signer did not load: ${e.message}`, "bad"));
  own.prepare();
  referrals.arrive(location.hash);
  window.addEventListener("hashchange", () => { referrals.arrive(location.hash); draw(); refreshMarket()?.then(fresh); });
  $("hideBtn").onclick = flip;
  await Promise.all([refreshAccount(), refreshStatus(), refreshBook(), futures.refresh()]);
  await refreshVoided();
  await refreshWaiting();
  await Promise.all([info.refresh(), refreshPnl()]);
  if (!location.hash && phone.atHome()) history.replaceState(null, "", "#/phone");
  draw();
  phone.begin().then(fresh);
  refreshMarket()?.then(fresh);
  money.refresh().then(fresh);
  footer({ h, el: $("foot"), has, choices: [["lang", "Language"], ["currency", "Currency"], ["theme", "Colours"]].filter(([what]) => chosen.offered(what)), pick: chosen.pick, now: chosen.now });
  wordingReport({ h, el: $("foot"), modal, toast, post, prefs, on: S.cfg.wording });
  $("foot").hidden = false;
  // In the background a browser slows a page's own timers down to one a minute.
  const byItself = () => setInterval(tick, 3000);
  try {
    const clock = new Worker("js/clock.js");
    clock.onmessage = tick;
    clock.onerror = byItself;
  } catch { byItself(); }
}

main();

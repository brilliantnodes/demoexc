// The page's own wallet, for customers without the Zycord wallet program (specs/passkey-wallet.md). A passkey opens it: the
// device's fingerprint, face or PIN. Its key is worked out only while something is signed; 24 words are the way back.
//
// The key and everything that is signed are the work of a WebAssembly program (web/pagewallet). This file shows what the
// program read in a call, asks the passkey and keeps the wallet's address.
import { lotsIn } from "./coins.js";
import * as fmt from "./format.js";
import { handheld, obstacle, onPhone, PHONE } from "./secondfactor.js";

const STORE = "zycord.passkeyWallet.v1";
const WHO = "zycord.shared.wallet.v1"; // where the pages of shared vaults and the bridge look for the wallet's address
const FROM_PASSKEY = 1, IN_BROWSER = 2; // the first byte of a passkey's user handle: where the wallet key comes from
const LOOK = 5; // this many trading keys in a row without an account end the search for accounts
const ADDRESS = /^0x0[1267][0-9a-f]{62}$/;

const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

// ---------------------------------------------------------------- the passkey

const salt = async () => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("zycord wallet passkey 1")));

const said = (e) => new Error(e.name === "NotAllowedError" ? "The passkey was cancelled or took too long. Nothing has changed." :
  e.name === "SecurityError" ? "The browser does not allow passkeys at this address." : e.message);

const NO_SECRET = "This passkey cannot hold a wallet. Try again and choose your phone, this computer's screen lock or a security key, or update the device and the browser.";
// The browser or Windows draws the QR code for a passkey on a phone; the page can only ask for it (secondfactor.js).
const ON_PHONE = "If it is on your phone, choose the phone and scan the QR code with its camera. Bluetooth has to be on, on both.";

const NOT_HERE = "This device cannot open the wallet with this passkey. Nothing has changed and your money is safe. Open the wallet with your 24 words.";

const secretOf = (c) => { const v = c.getClientExtensionResults().prf?.results?.first; return v ? new Uint8Array(v) : null; };

// usePasskey asks for a passkey: the one with `id`, or whichever the customer picks. It answers its secret and its kind.
// phone: it is on a phone, so the browser is asked for its QR code.
async function usePasskey(id, transports, without = NOT_HERE, phone = false) {
  let c;
  try {
    c = await navigator.credentials.get({ publicKey: { challenge: random(32), userVerification: "required", timeout: phone ? 300000 : 120000, ...(phone ? onPhone : {}),
      allowCredentials: id ? [{ type: "public-key", id: unb64(id), transports: transports?.length ? transports : undefined }] : [],
      extensions: { prf: { eval: { first: await salt() } } } } });
  } catch (e) { throw said(e); }
  const secret = secretOf(c);
  if (!secret) throw new Error(without);
  const handle = c.response.userHandle ? new Uint8Array(c.response.userHandle) : [];
  return { id: b64(c.rawId), secret, kind: handle[0] };
}

// makePasskey makes one and uses it once: some devices make a passkey that later gives no secret, or another one. A browser
// that wants a press of a button before each use gets one from `press`.
async function makePasskey(kind, site, press, phone) {
  const handle = random(32); // never the same twice, so a new passkey replaces no older one
  handle[0] = kind;
  const name = `Zycord wallet ${new Date().toISOString().slice(0, 10)}`;
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: { rp: { name: site }, user: { id: handle, name, displayName: name }, challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], timeout: phone ? 300000 : 120000, ...(phone ? onPhone : {}),
      authenticatorSelection: { residentKey: "required", userVerification: "required", ...(phone ? { authenticatorAttachment: "cross-platform" } : {}) }, extensions: { prf: { eval: { first: await salt() } } } } });
  } catch (e) { throw said(e); }
  if (c.getClientExtensionResults().prf?.enabled === false) throw new Error(NO_SECRET);
  const first = secretOf(c), id = b64(c.rawId), transports = c.response.getTransports?.() || [];
  const { secret } = await usePasskey(id, transports, NO_SECRET, phone).catch(async (e) => {
    if (!(await press())) throw e;
    return usePasskey(id, transports, NO_SECRET, phone);
  });
  if (first && b64(first) !== b64(secret)) throw new Error("This device gave two different secrets for the same passkey, so no wallet can be built on it. Use another device.");
  return { id, transports, phone, secret };
}

// ---------------------------------------------------------------- a wallet key that is kept in the browser

async function boxKey(secret) {
  const k = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("zycord wallet box 1") }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function wrap(key, secret) {
  const iv = random(12);
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(secret), key)) };
}

export async function unwrap(box, secret) {
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv) }, await boxKey(secret), unb64(box.ct)));
  } catch { return null; }
}

// ---------------------------------------------------------------- the WebAssembly program

let ready = null;
export function program() {
  ready ||= (async () => {
    if (typeof Go === "undefined") throw new Error("wasm_exec.js did not load");
    const resp = await fetch("build/zywallet.wasm.gz");
    if (!resp.ok) throw new Error("the wallet program is missing: run web/build.sh");
    const code = await new Response(resp.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const go = new Go();
    const up = new Promise((res) => { globalThis.zyWalletReady = res; });
    const { instance } = await WebAssembly.instantiate(code, go.importObject);
    go.run(instance);
    await up;
    return globalThis.zyWallet;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export function got(out) {
  if (out instanceof Uint8Array) return out;
  const v = JSON.parse(out);
  if (v.error) throw new Error(`${v.error[0].toUpperCase()}${v.error.slice(1).replace(/\.$/, "")}.`);
  return v;
}

// ---------------------------------------------------------------- what a step does, in words

// SAYS has a title and a sentence for every step the wallet knows; amounts, accounts and addresses are lines below them.
export const SAYS = {
  register: ["Open your account", "The exchange opens an account for this trading key. This wallet becomes its owner."],
  deposit: ["Deposit ZCD", "The coins go from this wallet into your account at the exchange."],
  "deposit-token": ["Deposit dollars", "The dollars go from this wallet into your account at the exchange."],
  approve: ["Allow deposits of dollars", "The exchange's contract may then take the dollars of the deposits that you make."],
  lock: ["Lock your account", "Trading stops. Withdrawals and exits to this wallet still work."],
  unlock: ["Ask to unlock your account", "Trading is possible again after 7 days."],
  exit: ["Request your exit", "The exchange closes your positions and pays everything to this wallet."],
  heir: ["Name your heir", "Compare the whole address. This wallet can take the account over if you do not answer it in time."],
  "heir-remove": ["Remove your heir", "Nobody can take the account over then."],
  alive: ["Say that you are here", "The request of your heir ends, and the account stays yours."],
  "heir-ask": ["Ask for the account", "The owner gets the time to answer that they laid down. If they do not, you can take the account over."],
  "heir-take": ["Take the account over", "It belongs to this wallet from now on, with everything in it."],
  "approve-coin": ["Allow deposits of this coin", "The exchange's contract may then take the coins of the deposits that you make."],
  "deposit-coin": ["Deposit coins", "The coins go from this wallet into your account at the exchange."],
  "send-coin": ["Send coins", "Compare the whole address. Nobody can bring back coins that went to a wrong one."],
  "send-zcd": ["Send ZCD", "Compare the whole address. Nobody can bring back coins that went to a wrong one."],
  "send-dollars": ["Send dollars", "Compare the whole address. Nobody can bring back coins that went to a wrong one."],
  "bridge-burn": ["Send dollars to the other chain", "They leave this wallet at once and arrive at the address on the other chain."],
  "bridge-lock": ["Bring in dollars", "They leave your wallet on the other chain and arrive in this one."],
  "round-create": ["Lead a round", "You make a round of a shared vault. Nothing is paid yet."],
  "round-approve": ["Allow the round to take dollars", "This round may take this amount from your wallet when you pay in."],
  "round-pay": ["Pay into the round", "The dollars stay in the round until it ends."],
  "round-leave": ["Take your money back", "What you paid in comes back to this wallet."],
  "round-start": ["Start the round", "From now on nobody can pay in or leave until it ends."],
  "round-end": ["End the round", "The exchange closes the round's positions and pays its money back to the round."],
  "round-claim": ["Get your part", "The round pays your part to this wallet."],
  "round-lock": ["Lock the round's account", "The round can then only close its positions."],
  "round-cancel": ["Call the round off", "Everybody gets back what they paid in."],
};

const days = (n) => (String(n) === "1" ? "1 day" : `${n} days`);

// lines are the facts of a step: [label, value, whole address]. `money(asset, units)` writes an amount; asset is 0 for
// ZCD, 1 for the dollars and 1 + its market for a coin (coins.js), and without units it is the asset's name.
export function lines(name, a, money) {
  const out = [];
  const asset = a.market !== undefined ? 1 + Number(a.market) : name === "deposit" || name === "send-zcd" ? 0 : 1;
  if (name === "approve-coin") out.push(["Coin", money(asset)]);
  else if (a.amount !== undefined && name !== "round-claim" && name !== "approve") out.push(["Amount", money(asset, a.amount)]);
  if (name === "round-claim") out.push(["Coin", String(a.amount) === "1" ? "ZCD" : "tUSD"]);
  if (a.index !== undefined) out.push(["Account", `#${a.index}`]);
  if (a.x) out.push(["Trading key", fmt.shortHex(a.x, 8)]);
  if (a.to) out.push([name === "heir" ? "Your heir's wallet" : "To", a.to, true]);
  if (a.days) out.push(["Time to answer", days(a.days)]);
  if (a.payDays) out.push(["Paying in ends after", days(a.payDays)], ["The round trades for", days(a.length)]);
  if (a.at) out.push(["Shared vault", fmt.shortHex(a.at, 8)]);
  return out;
}

// isAsked: the program calls both permissions "approve", the page asks for one or the other.
export const isAsked = (action, name) => name === (action === "round-approve" ? "approve" : action);

// places are three different places of the 24 words, in order, for the customer to repeat.
export function places(rand = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  const s = new Set();
  while (s.size < 3) s.add(rand() % 24);
  return [...s].sort((a, b) => a - b);
}

export const cleanWords = (text) => String(text ?? "").toLowerCase().replace(/[^a-z\s]/g, " ").trim().split(/\s+/).filter(Boolean);

// ---------------------------------------------------------------- the wallet on the page

// passkeyWallet builds it out of what app.js hands it.
export function passkeyWallet({ h, S, api, ask, modal, waiting, toast, draw, live, assets, seal, keep, phrase, signedIn, signedOut, store = globalThis.localStorage }) {
  const V = { rec: undefined, setup: null, holds: null, at: 0, next: null, made: null };
  const rec = () => {
    if (V.rec === undefined) try { V.rec = JSON.parse(store.getItem(STORE) || "null"); } catch { V.rec = null; }
    return V.rec;
  };
  const save = (r) => { V.rec = r; store.setItem(STORE, JSON.stringify(r)); store.setItem(WHO, r.address); };
  const on = () => !!(S.cfg?.passkey && rec());
  const here = () => [String(S.cfg.chainId), S.cfg.vault];
  const assetOf = (asset) => assets().find((c) => c.asset === asset) || { symbol: `coin ${asset - 1}`, decimals: 0 };
  const money = (asset, v) => (v === undefined ? assetOf(asset).symbol : `${fmt.fromUnits(v, assetOf(asset).decimals)} ${assetOf(asset).symbol}`);

  // key gives the wallet key, after the passkey. The caller overwrites it when done.
  async function key() {
    const r = rec(), z = await program();
    const { secret } = await usePasskey(r.id, r.transports, NOT_HERE, r.phone && !handheld());
    const k = r.kind === FROM_PASSKEY ? got(z.fromSecret(secret)) : await unwrap(r.box, secret);
    secret.fill(0);
    if (!k || got(z.address(k)).address !== r.address) {
      k?.fill(0);
      throw new Error("The passkey opened another wallet than yours, so nothing was done. Your money is safe. Remove the wallet from this browser and open it again with your 24 words.");
    }
    return k;
  }

  async function withKey(use) {
    const k = await key();
    try { return await use(k, await program()); } finally { k.fill(0); }
  }

  const trading = (z, k, n) => got(z.tradingKey(k, ...here(), String(n)));
  const boxes = () => keep.list().filter((e) => e.box.wallet === rec()?.address);

  async function sealed(z, k, t, n) {
    const { pass } = got(z.boxPass(k, ...here()));
    return { ...(await seal(t.key, { x: t.x, y: t.y }, pass, S.cfg.vault)), wallet: got(z.address(k)).address, n };
  }

  // mine tells this wallet's accounts from others: the vault lets anybody register anybody's public key.
  const mine = (a, name = rec()?.name) => !live() || a.owner === name || a.round !== undefined;

  // uses asks what the trading keys of a wallet trade for: "account", "round" (also one that has not started), "other"
  // (somebody else has registered the key, so this wallet leaves it alone) or nothing.
  async function uses(at) {
    const rounds = new Set(S.cfg.vaults ? (await api(`api/rounds${live() ? `?who=${at.address}` : ""}`)).rounds.filter((r) => r.mine).map((r) => r.key) : []);
    return async (t) => {
      const a = await api(`api/account?x=${t.x}&y=${t.y}`);
      return rounds.has(t.x) ? "round" : !a.found ? "" : a.round === undefined && mine(a, at.name) ? "account" : "other";
    };
  }

  // find looks for this wallet's accounts at the exchange, by its trading keys in order.
  async function find(z, k) {
    const out = [], use = await uses(got(z.address(k)));
    for (let n = 0, none = 0; none < LOOK; n++) {
      const t = trading(z, k, n), as = await use(t);
      none = as ? 0 : none + 1;
      if (as && as !== "other") out.push({ ...t, n, round: as === "round" });
    }
    return out;
  }

  // unused is the first trading key from number n on that nobody has used.
  async function unused(z, k, n) {
    const use = await uses(got(z.address(k)));
    for (;; n++) {
      const t = { ...trading(z, k, n), n };
      if (!(await use(t))) return t;
    }
  }

  // enter puts the wallet to use in this browser: its accounts' trading keys, the first one unlocked.
  async function enter(z, k, r, found) {
    save(r);
    const list = found.some((t) => !t.round) ? found : [...found, await unused(z, k, 0)];
    for (const t of list) keep.keep(await sealed(z, k, t, t.n), t.round ? { name: "Shared vault", round: true } : {});
    V.at = 0;
    await refresh();
    const first = list.find((t) => !t.round);
    await signedIn(keep.list().find((e) => e.box.x === first.x).box, first.key);
  }

  // again makes the trading keys of an open wallet once more, for example when the exchange has moved to a new vault.
  async function again() {
    const w = waiting("Use your passkey", "Your fingerprint, face or PIN brings your trading key back.");
    try { await withKey(async (k, z) => enter(z, k, rec(), await find(z, k))); } catch (e) { toast(e.message, "bad"); } finally { w.close(); }
  }

  // ---- signing in

  function start() {
    const no = obstacle();
    if (no) { toast(no, "bad"); return; }
    const go = (f) => () => { m.close(); f().catch((e) => { toast(e.message, "bad"); draw(); }); };
    const m = modal(h("h2", {}, "Sign in with a passkey"), phrase.strip(),
      h("p", {}, "This page can be your wallet. Your fingerprint, face or PIN opens it. No name, no e-mail address, no password."),
      h("div", { class: "choices" },
        h("button", { class: "btn btn-lg", type: "button", id: "passkeyNew", onclick: go(create) }, "Make a new wallet"),
        h("button", { class: "btn btn-lg btn-ghost", type: "button", id: "passkeyOpen", onclick: go(open) }, "I have one: open it"),
        h("button", { class: "btn-link", type: "button", id: "passkeyWords", onclick: go(restore) }, "Open it with my 24 words")),
      h("p", { class: "hint" }, "For larger amounts use the Zycord wallet program: there, nobody who gets hold of this website can reach your coins."),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Close")));
    program().catch(() => {}); // it is large: start while the customer reads
  }

  const site = () => (live() ? "Zycord Exchange" : "Zycord Exchange (test)");
  const press = () => ask("Now use the passkey once", h("p", {}, "The wallet is made only after the passkey has worked."), { confirm: "Use the passkey" });
  const busy = (text) => waiting("Follow your browser and device", text);

  // where asks for the place of the new passkey: true for a phone, false for here, null for none. On a phone it is there.
  const where = () => (handheld() ? Promise.resolve(false) : new Promise((resolve) => {
    const pick = (v) => () => { m.close(); resolve(v); };
    const m = modal(h("h2", {}, "Where do you want to keep it?"),
      h("p", {}, "You will be asked twice: once to make it, once to check that it works."),
      h("div", { class: "choices" },
        h("button", { class: "btn", type: "button", id: "passkeyPhone", onclick: pick(true) }, "On my phone, with a QR code"),
        h("button", { class: "btn btn-ghost", type: "button", id: "passkeyHere", onclick: pick(false) }, "On this computer or a security key")),
      h("p", { class: "hint" }, "The phone needs a screen lock, and an iPhone needs iOS 18.4 or newer."),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: pick(null) }, "Cancel")));
  }));

  async function create() {
    if (!(await ask("Only you can open this wallet", [
      h("p", {}, "The exchange does not know your key and cannot restore it. You get 24 words. With them you open the wallet on any device."),
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, h("b", {}, "If you lose the device and the words, the money is gone. "), "Have paper and a pen ready."))], { confirm: "Go on" }))) return;
    const phone = await where();
    if (phone === null) return;
    let w = busy(phone ? PHONE : "Your browser makes the passkey, and then asks once more to check that it works.");
    let k, r, z;
    try {
      z = await program();
      const p = await makePasskey(FROM_PASSKEY, site(), press, phone);
      k = got(z.fromSecret(p.secret));
      p.secret.fill(0);
      r = { v: 1, kind: FROM_PASSKEY, id: p.id, transports: p.transports, phone: p.phone, ...got(z.address(k)), created: new Date().toISOString() };
    } finally { w.close(); }
    try {
      if (!(await teach(got(z.words(k)).words.split(" ")))) { toast("No wallet was made. You can delete the new passkey on your device.", "bad"); return; }
      w = waiting("One moment", "Your wallet is getting ready…");
      try { await enter(z, k, r, []); } finally { w.close(); }
      toast("Your wallet is ready.", "ok");
    } finally { k.fill(0); }
  }

  const grid = (words) => h("ol", { class: "words", translate: "no" }, words.map((x) => h("li", { class: "mono" }, x)));

  // teach shows the words and asks for three of them.
  function teach(words) {
    return new Promise((resolve) => {
      const ask3 = () => {
        const at = places(), fields = at.map(() => h("input", { class: "mono", autocomplete: "off", autocapitalize: "none", spellcheck: "false" }));
        const err = h("div", { class: "err" });
        const m = modal(h("h2", {}, "Repeat three of your words"),
          at.map((n, i) => h("label", { class: "field" }, h("span", {}, `Word number ${n + 1}`), h("div", { class: "input" }, fields[i]))), err,
          h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); show(); } }, "Show the words again"),
            h("button", { class: "btn", type: "button", id: "wordsDone", onclick: () => {
              if (at.some((n, i) => cleanWords(fields[i].value).join() !== words[n])) { err.textContent = "Not all three are right. Look at your paper again."; return; }
              m.close();
              resolve(true);
            } }, "Open my wallet")));
        setTimeout(() => { if (!fields.includes(document.activeElement)) fields[0].focus(); }, 30); // not from under someone who types already
      };
      const show = () => {
        const m = modal(h("h2", {}, "Write down these 24 words"),
          h("p", { "data-both": "" }, "On paper, in this order, and keep them where nobody finds them. Whoever has these words has your money. Do not photograph them and do not send them to anybody: nobody from the exchange ever asks for them."),
          grid(words),
          h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); resolve(false); } }, "Cancel"),
            h("button", { class: "btn", type: "button", id: "wordsWritten", onclick: () => { m.close(); ask3(); } }, "I wrote them down")));
      };
      show();
    });
  }

  // known says whether anybody has seen this wallet: it holds something, or it has an account.
  async function known(address, found) {
    if (found.length) return true;
    if (!live()) return false;
    const has = await api(`api/wallet?who=${address}`);
    return BigInt(has.zcd) > 0n || BigInt(has.dollars) > 0n;
  }

  async function open() {
    let w = busy(handheld() ? "Choose the passkey of your Zycord wallet." : `Choose the passkey of your Zycord wallet. ${ON_PHONE}`), p, z, k;
    try { z = await program(); p = await usePasskey(); } finally { w.close(); }
    try {
      if (p.kind === IN_BROWSER) throw new Error("This passkey belongs to a wallet that was opened with its 24 words in another browser. Use the words here too.");
      k = got(z.fromSecret(p.secret));
      const at = got(z.address(k));
      w = waiting("One moment", "Looking for your accounts…");
      let found;
      try {
        found = await find(z, k);
        // A device can give another secret than the one where the wallet was made. That would be an empty wallet of nobody.
        if (!(await known(at.address, found))) throw new Error("This passkey opens no wallet that the exchange knows. If yours was never used, or this device gives another answer than your first one, open it with your 24 words.");
        await enter(z, k, { v: 1, kind: FROM_PASSKEY, id: p.id, transports: [], ...at, created: new Date().toISOString() }, found);
      } finally { w.close(); }
      toast("Welcome back.", "ok");
    } finally { p.secret.fill(0); k?.fill(0); }
  }

  async function restore() {
    const z = await program();
    const k = await new Promise((resolve) => {
      let text, err;
      const m = modal(h("h2", {}, "Your 24 words"), phrase.strip(), h("p", { class: "muted" }, "In the right order, with a space between them. They stay in this browser."),
        h("label", { class: "field" }, h("span", {}, "Words"), text = h("textarea", { class: "mono", rows: 5, autocomplete: "off", autocapitalize: "none", spellcheck: "false", id: "wordsIn" })),
        err = h("div", { class: "err" }),
        h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => { m.close(); resolve(null); } }, "Cancel"),
          h("button", { class: "btn", type: "button", id: "wordsGo", onclick: () => {
            try {
              const out = got(z.fromWords(cleanWords(text.value).join(" ")));
              text.value = "";
              m.close();
              resolve(out);
            } catch (e) { err.textContent = e.message; }
          } }, "Continue")));
      setTimeout(() => text.focus(), 30);
    });
    if (!k) return;
    try {
      const phone = await where();
      if (phone === null) return;
      let w = busy(phone ? PHONE : "Your browser makes a new passkey, so that you do not need the words every time.");
      let r;
      try {
        const p = await makePasskey(IN_BROWSER, site(), press, phone);
        r = { v: 1, kind: IN_BROWSER, id: p.id, transports: p.transports, phone: p.phone, ...got(z.address(k)), box: await wrap(k, p.secret), created: new Date().toISOString() };
        p.secret.fill(0);
      } finally { w.close(); }
      w = waiting("One moment", "Looking for your accounts…");
      try { await enter(z, k, r, await find(z, k)); } finally { w.close(); }
      toast("Your wallet is open.", "ok");
    } finally { k.fill(0); }
  }

  // openKey unlocks a trading key of this wallet. It also has the next one ready, for a caller that opens another account.
  async function openKey(box) {
    const w = waiting("Use your passkey", "Your fingerprint, face or PIN unlocks your trading key.");
    try {
      return await withKey(async (k, z) => {
        const t = trading(z, k, box.n);
        if (t.x !== box.x) throw new Error("The stored key does not match its public key.");
        V.next = await unused(z, k, Math.max(-1, ...boxes().map((e) => e.box.n)) + 1); // another device may have used some
        return { secret: t.key, pass: got(z.boxPass(k, ...here())).pass };
      });
    } finally { w.close(); }
  }

  function generate() {
    const t = V.next;
    V.next = null;
    if (!t) throw new Error("Use your passkey first.");
    V.made = t;
    return t;
  }

  // mark notes in a sealed trading key which wallet and number it belongs to, if generate made it.
  const mark = (box) => (on() && V.made?.x === box.x ? { ...box, wallet: rec().address, n: V.made.n } : box);

  // ---- steps of the wallet

  const STEPS = { reading: "Reading the network…", gathering: "First your ZCD is brought together at one address. This takes a block longer.", filling: "First some ZCD is set aside for the network's fees. This takes a block longer.", waiting: "Sent. Waiting for a block…" };

  async function confirmed(name, args) {
    const [title, text] = SAYS[name] || [];
    if (!title) throw new Error("This wallet does not know that step.");
    const kv = lines(name, args, money);
    if (live()) kv.push(["Network's fee", `at most ${money(0, V.setup.most)}`]);
    return ask(title, [h("p", {}, text), h("dl", { class: "kv", id: "stepFacts" }, kv.map(([a, b, whole]) => [h("dt", {}, a), h("dd", { class: whole ? "mono wrap" : "" }, b)]))], { confirm: "Confirm with passkey" });
  }

  async function setup() {
    V.setup ||= await api("api/wallet/setup");
    return JSON.stringify({ params: V.setup.params, chainId: S.cfg.chainId, node: new URL("api/node", document.baseURI).href, book: V.setup.book });
  }

  // carry asks the passkey and shows how far the step is.
  async function carry(send) {
    const w = waiting("Use your passkey", "Your fingerprint, face or PIN signs this step.");
    try {
      const out = await withKey((k, z) => send(k, z, (s) => w.say(STEPS[s] || s)));
      V.at = 0;
      await refresh();
      return out;
    } finally { w.close(); }
  }

  // act does what app.js otherwise asks of the Zycord wallet program.
  async function act(action, params) {
    const want = Object.fromEntries(Object.entries(params).map(([a, v]) => [a, String(v)]));
    if (want.who !== undefined) want.who = rec().address; // a round pays this wallet, whatever address was typed in before
    if (!live()) {
      if (!(await confirmed(action, want))) throw new Error("Not sent.");
      const body = Object.fromEntries(Object.entries(want).map(([a, v]) => [a, /^\d+$/.test(v) ? Number(v) : v]));
      return carry(() => S.wallet.act({ action, ...body }));
    }
    const say = waiting("One moment", "The step is being checked…");
    let about, req, call;
    try {
      about = await setup();
      if (action !== "send-zcd") {
        req = JSON.stringify(await api(`api/tx/${action}?${new URLSearchParams(want)}`));
        call = got(await (await program()).read(about, req, JSON.stringify(want)));
        if (!isAsked(action, call.name)) throw new Error("The exchange's server answered with another step than the one you chose, so nothing was signed.");
      }
    } finally { say.close(); }
    if (!(await confirmed(action, call ? { ...call.args, ...(action === "round-approve" ? { at: want.at } : {}) } : want))) throw new Error("Not sent.");
    return carry(async (k, z, tell) => got(await (call ? z.send(k, about, req, JSON.stringify(want), tell) : z.pay(k, about, want.to, want.amount, tell))));
  }

  // ---- the card

  async function refresh() {
    if (!on() || !live() || Date.now() - V.at < 4000) return;
    V.at = Date.now();
    try { V.holds = await api(`api/wallet?who=${rec().address}`); } catch { /* keep the last */ }
  }

  // holds is what the wallet has outside the exchange, in the form of an account's `wallet`.
  const holds = () => (on() && V.holds ? { base: V.holds.zcd, quote: V.holds.dollars } : null);

  // inWallet is how much of an asset it has; null: not known.
  const inWallet = (asset) => {
    const w = live() ? holds() : S.account?.wallet;
    return !w ? null : BigInt(asset === 0 ? w.base : asset === 1 ? w.quote : lotsIn(live() ? V.holds.coins : S.account.walletCoins, asset - 1));
  };

  async function send() {
    let coin, to, amt, err, unit;
    const m = modal(h("h2", {}, "Send coins"),
      h("label", { class: "field" }, h("span", {}, "Coin"), coin = h("select", { class: "coin", "aria-label": "Coin to send", onchange: () => { unit.textContent = money(Number(coin.value)); } }, assets().map((c) => h("option", { value: String(c.asset) }, c.symbol)))),
      h("label", { class: "field" }, h("span", {}, "To this Zycord wallet"), h("div", { class: "input" }, to = h("input", { class: "mono small", autocomplete: "off", spellcheck: "false", placeholder: "0x02…", id: "sendTo" }))),
      h("label", { class: "field" }, h("span", {}, "Amount"), h("div", { class: "input" }, amt = h("input", { inputmode: "decimal", placeholder: "0.00", id: "sendAmount" }), unit = h("span", { class: "unit" }, money(0)))),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"),
        h("button", { class: "btn", type: "button", id: "sendGo", onclick: async () => {
          const i = Number(coin.value), v = fmt.toUnits(amt.value, assetOf(i).decimals), a = to.value.trim().toLowerCase(), has = inWallet(i);
          if (!ADDRESS.test(a)) { err.textContent = "A Zycord wallet's address is 0x02 or 0x07 and 62 more letters and digits."; return; }
          if (a === rec().address) { err.textContent = "That is this wallet's own address."; return; }
          if (!v) { err.textContent = "Enter an amount."; return; }
          if (has !== null && v > has) { err.textContent = "Your wallet does not hold that much."; return; }
          m.close();
          try {
            await act(i > 1 ? "send-coin" : i ? "send-dollars" : "send-zcd", { ...(i > 1 ? { market: i - 1 } : {}), to: a, amount: v.toString() });
            toast("Sent.", "ok");
          } catch (e) { toast(e.message, "bad"); }
          draw();
        } }, "Continue")));
  }

  async function showWords() {
    try {
      const w = waiting("Use your passkey", "Look around first: nobody else should see the words.");
      let words;
      try { words = await withKey((k, z) => got(z.words(k)).words.split(" ")); } finally { w.close(); }
      const m = modal(h("h2", {}, "Your 24 words"), h("p", { "data-both": "" }, "Whoever has these words has your money. Nobody from the exchange ever asks for them."), grid(words),
        h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => m.close() }, "Close")));
    } catch (e) { toast(e.message, "bad"); }
  }

  async function remove() {
    if (!(await ask("Remove the wallet from this browser?", [h("p", {}, "Your money stays where it is. To open the wallet again you need your passkey or your 24 words."),
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, rec().kind === FROM_PASSKEY ? "Do you have the 24 words on paper? A passkey can be lost with the device." : "On this wallet the passkey alone is not enough afterwards: you need the 24 words."))], { confirm: "Remove", danger: true, typed: "REMOVE" }))) return;
    const gone = boxes().map((e) => e.box.x);
    store.removeItem(STORE);
    store.removeItem(WHO);
    Object.assign(V, { rec: null, holds: null, next: null, made: null });
    signedOut(gone);
  }

  function card() {
    if (!on()) return null;
    const w = live() ? holds() : S.account?.wallet, r = rec();
    const copy = async () => { try { await navigator.clipboard.writeText(r.address); toast("Address copied.", "ok"); } catch { toast("Mark the address and copy it.", "bad"); } };
    return h("div", { class: "card", id: "ownWallet" },
      h("div", { class: "card-head" }, h("h2", {}, "Your own wallet"), h("span", { class: "pill ok" }, "Opens with your passkey")),
      h("dl", { class: "kv" }, h("dt", {}, "Address"), h("dd", { class: "mono wrap", id: "ownAddress" }, r.address),
        assets().map((c) => [h("dt", {}, c.symbol), h("dd", {}, w ? S.veil(fmt.fromUnits(inWallet(c.asset), c.decimals)) : "…")])),
      live() && w && BigInt(w.base) < 6_000_000n ? h("div", { class: "note warn" }, "Every step on the network costs a little ZCD, and your wallet has too little. Have somebody send ZCD to the address above.") : null,
      h("div", { class: "row-btns mt" }, h("button", { class: "btn btn-ghost", type: "button", onclick: copy }, "Copy address"), h("button", { class: "btn btn-ghost", type: "button", id: "ownSend", onclick: send }, "Send"),
        h("button", { class: "btn-link", type: "button", id: "ownWords", onclick: showWords }, "Show my 24 words"), h("button", { class: "btn-link", type: "button", id: "ownRemove", onclick: remove }, "Remove from this browser")),
      h("p", { class: "hint" }, "This is outside the exchange. The 24 words open the same wallet in the Zycord wallet program, which is the safer place for larger amounts."));
  }

  // prepare fetches the program ahead of the first press of a button: a browser may refuse a passkey long after it.
  const prepare = () => { if (on()) program().catch(() => {}); };

  // address is the wallet's whole address, and name the short one by which contracts know it ("" without a wallet).
  return { address: () => (on() ? rec().address : ""), name: () => (on() ? rec().name : ""), on, start, again, prepare, openKey, generate, mark, act, refresh, holds, card, owns: (box) => on() && box?.wallet === rec().address, mine };
}

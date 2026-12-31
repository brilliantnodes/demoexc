// The dollar bridge (specs/dollar-bridge.md): dollars come from another chain and go back. The customer's wallet on that
// chain (an extension that puts window.ethereum into the page, EIP-1193) signs there; the Zycord wallet signs here. The page
// holds no key of either, and shows how far each transfer is.
import * as fmt from "./format.js";

const WHO = "zycord.shared.wallet.v1"; // the Zycord wallet's address, the same as on the page of shared vaults
const EVERY = 4000, RECEIPT = 3000, PATIENCE = 200; // ms, and how many times to look for a transaction

const WALLET = /^0x0[27][0-9a-f]{62}$/;

const big = (v) => BigInt(v ?? 0);
const least = (...v) => v.reduce((a, b) => (b < a ? b : a));

// room is the most that one transfer can be right now.
export function room(d, way) {
  const day = big(d.daily) - big(way === "in" ? d.todayIn : d.todayOut);
  const v = least(big(d.most), day, way === "in" ? big(d.cap) - big(d.locked) : big(d.locked));
  return v > 0n ? v : 0n;
}

// problem says what is wrong with an amount, or "".
export function problem(d, way, v, usd, symbol) {
  if (!v || v < big(d.least) || v > big(d.most)) return `Enter an amount from ${usd(d.least, 0)} to ${usd(d.most, 0)} ${symbol}.`;
  const free = room(d, way);
  if (v <= free) return "";
  return free < big(d.least) ? "The bridge takes no more today. Try again tomorrow." : `The bridge has room for ${usd(free)} ${symbol} right now.`;
}

// stage puts a transfer's step into words, and into a part of the way from 0 to 1.
export function stage(m, d) {
  const part = (i, f = 0) => (i + f) / (m.way === "in" ? 3 : 4);
  switch (m.step) {
    case "waiting": return { part: part(0, 0.3), text: "Waiting until nothing can undo it" };
    case "signing": return { part: part(1, m.signed / d.needed), text: `${m.signed} of ${d.needed} checkers have confirmed it` };
    case "sent": return { part: part(2, 0.3), text: "Confirmed, on its way" };
    case "announced": return { part: part(3, 0.3), text: m.due > d.now ? `Announced. Paid in ${wait(m.due - d.now)}` : "Being paid now" };
    default: return { part: 1, text: m.way === "in" ? "In your wallet" : "Paid" };
  }
}

export const wait = (s) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);

// address reads an address of the other chain; its small and capital letters are checked by the server.
export const address = (s) => (/^0x[0-9a-fA-F]{40}$/.test(s.trim()) && !/^0x0{40}$/.test(s.trim()) ? s.trim() : "");

const word = (hex) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");

// Purse is the wallet on the other chain.
export class Purse {
  constructor(eth, chain, pause = (ms) => new Promise((r) => setTimeout(r, ms))) { Object.assign(this, { eth, chain, pause, at: "" }); }

  async ask(method, params = []) {
    try {
      return await this.eth.request({ method, params });
    } catch (e) {
      if (e?.code === 4001) throw new Error("You declined it in the wallet.");
      throw new Error(e?.data?.message || e?.message || "The wallet did not answer.");
    }
  }

  async connect() {
    [this.at = ""] = await this.ask("eth_requestAccounts");
    if (!this.at) throw new Error("The wallet gave no address.");
    return this.at;
  }

  // here makes sure that the wallet is on the right chain: a transaction on another one is lost money.
  async here() {
    const id = `0x${this.chain.toString(16)}`, on = async () => BigInt(await this.ask("eth_chainId")) === BigInt(this.chain);
    if (await on()) return;
    await this.ask("wallet_switchEthereumChain", [{ chainId: id }]);
    if (!(await on())) throw new Error("Your wallet is on another chain.");
  }

  async read(to, data) { return BigInt(await this.ask("eth_call", [{ to, data }, "latest"])); }
  has(dollar) { return this.read(dollar, `0x70a08231${word(this.at)}`); }
  allowed(dollar, by) { return this.read(dollar, `0xdd62ed3e${word(this.at)}${word(by)}`); }

  // send signs and sends a call, and waits until it is in a block.
  async send({ to, data }) {
    await this.here();
    const tx = await this.ask("eth_sendTransaction", [{ from: this.at, to, data, chainId: `0x${this.chain.toString(16)}` }]);
    for (let i = 0; i < PATIENCE; i++) {
      const r = await this.ask("eth_getTransactionReceipt", [tx]);
      if (r?.blockNumber) {
        if (BigInt(r.status) !== 1n) throw new Error("The other chain refused it. No dollars have moved.");
        return tx;
      }
      await this.pause(RECEIPT);
    }
    throw new Error("It is sent, but not in a block yet. Look in your wallet, and do not send it again.");
  }

  // bringIn lets the lock take exactly the amount, if it may not yet, and has it taken.
  async bringIn(calls, amount, say) {
    await this.here();
    if ((await this.has(calls.approve.to)) < amount) throw new Error("Your wallet there does not hold that much.");
    if ((await this.allowed(calls.approve.to, calls.lock.to)) < amount) {
      say("First your wallet asks whether the bridge may take exactly this amount.");
      await this.send(calls.approve);
    }
    say("Now your wallet asks you to send the dollars.");
    return this.send(calls.lock);
  }
}

// dollarBridge builds the card out of what app.js hands it.
export function dollarBridge({ h, S, api, act, ask, waiting, toast, draw, coins, live, refreshAccount, ownWallet = () => false, store = globalThis.localStorage, eth = () => globalThis.ethereum }) {
  const V = { data: null, at: 0, error: "", way: "in", purse: null, has: null, busy: false, open: false };
  const usd = (v, keep = 2) => fmt.fromUnits(v, coins()[1].decimals, keep);
  const who = () => { try { return store.getItem(WHO) || ""; } catch { return ""; } };

  async function refresh(now = false) {
    if (!S.cfg.bridge || (!now && Date.now() - V.at < EVERY)) return;
    V.at = Date.now();
    try {
      const moving = V.data?.moves.filter((m) => m.step !== "done").length;
      V.data = await api(`api/bridge${live() && who() ? `?who=${who()}` : ""}`);
      V.error = "";
      if (moving && moving !== V.data.moves.filter((m) => m.step !== "done").length) await refreshAccount();
      if (V.purse?.at) V.has = await V.purse.has(V.data.dollar).catch(() => null);
    } catch (e) { V.error = e.message; }
  }

  // run carries out one step, once at a time, and says what came of it.
  async function run(done, steps) {
    if (V.busy) return;
    V.busy = true;
    draw(true);
    try {
      await steps();
      toast(done, "ok");
    } catch (e) { toast(e.message, "bad"); }
    V.busy = false;
    await Promise.all([refresh(true), refreshAccount()]);
    draw(true);
  }

  async function connect() {
    try {
      const p = new Purse(eth(), V.data.chain);
      await p.connect();
      await p.here();
      V.purse = p;
      V.has = await p.has(V.data.dollar).catch(() => null);
    } catch (e) { toast(e.message, "bad"); }
    draw(true);
  }

  // mine keeps the address of the Zycord wallet, once it is one.
  async function mine(s) {
    const v = s.trim().toLowerCase();
    if (!WALLET.test(v) || v === who()) return;
    store.setItem(WHO, v);
    await refresh(true);
    draw();
  }

  const kv = (...rows) => h("dl", { class: "kv" }, rows.map(([a, b, mono]) => [h("dt", {}, a), h("dd", { class: mono ? "mono wrap" : "" }, b)]));

  async function bringIn(v, to) {
    const d = V.data, sym = d.symbol;
    let calls;
    if (live()) {
      calls = await api(`api/bridge/in?amount=${v}&who=${to}`);
      if (calls.owner !== S.account.owner) throw new Error("This is not the address of the wallet that opened your account. Copy it from your Zycord wallet.");
    }
    if (!(await ask(`Bring in ${usd(v)} ${sym}?`, [
      kv(["From", d.name], ["To your Zycord wallet", live() ? to : "Your sandbox wallet", live()], ["You get", `${usd(v)} ${coins()[1].symbol}`]),
      h("p", {}, `It takes about ${d.minutesIn} min. The dollars arrive in your wallet; then you deposit them into your account.`)], { confirm: "Bring in" }))) return false;
    if (!live()) return act("bridge-lock", { amount: v.toString() }, "", "");
    const w = waiting("Approve in your other wallet", "Asking your wallet…");
    try { return await V.purse.bringIn(calls, v, w.say); } finally { w.close(); }
  }

  async function sendOut(v, to) {
    const d = V.data;
    if (!(await ask(`Send ${usd(v)} ${coins()[1].symbol} to ${d.name}?`, [
      kv(["To this address", to, true], ["It gets", `${usd(v)} ${d.symbol}`]),
      h("p", {}, "Compare the whole address with the one in your other wallet. Nobody can bring back dollars that went to a wrong address."),
      h("p", {}, "Do not use the address of another exchange unless it says that it takes payments from a program.")], { confirm: "Send" }))) return false;
    return act("bridge-burn", { amount: v.toString(), to }, "Send dollars to the other chain", "The dollars leave your Zycord wallet at once.");
  }

  // ---- what is shown

  function form() {
    const d = V.data, inward = V.way === "in", sym = inward ? d.symbol : coins()[1].symbol, a = S.account;
    const have = inward ? (live() ? V.has : big(d.there)) : a?.wallet ? big(a.wallet.quote) : null;
    let amt, own, to, err;
    const clear = () => { err.textContent = ""; };
    const go = async () => {
      const v = fmt.toUnits(amt.value, coins()[1].decimals), bad = problem(d, V.way, v, usd, sym);
      const where = inward ? (own ? own.value.trim().toLowerCase() : who()) : address(to.value);
      if (bad) { err.textContent = bad; return; }
      if (have !== null && v > have) { err.textContent = "Your wallet does not hold that much."; return; }
      if (inward && live() && !WALLET.test(where)) { err.textContent = "A Zycord wallet's address is 0x02 or 0x07 and 62 more letters and digits."; return; }
      if (!inward && !where) { err.textContent = "An address there is 0x and 40 letters and digits."; return; }
      err.textContent = "";
      await run(inward ? "The dollars are on their way to your Zycord wallet." : "The dollars are on their way out.", async () => {
        if (!(await (inward ? bringIn(v, where) : sendOut(v, where)))) throw new Error("Not sent.");
        amt.value = "";
      });
    };
    const need = inward && live() && !V.purse;
    if (inward && !a?.found) return h("p", { class: "muted" }, "Open your account first: the bridge pays only the wallet that opened it. ", h("a", { href: "#/start" }, "Get started"));
    if (need) {
      return h("div", {}, h("p", { class: "muted" }, eth() ? `Connect the wallet that holds your ${d.symbol} on ${d.name}. The page can only ask it; you approve every step there.` :
        `This browser has no wallet for ${d.name}. Install the extension of your wallet there, then open this page again.`),
      eth() ? h("button", { class: "btn", type: "button", id: "bridgeConnect", onclick: connect }, `Connect your ${d.name} wallet`) : null);
    }
    return h("div", {},
      inward && live() ? h("p", { class: "hint first" }, "Connected: ", h("span", { class: "mono" }, fmt.shortHex(V.purse.at, 4)), " ", h("button", { class: "btn-link", type: "button", onclick: connect }, "Change")) : null,
      h("label", { class: "field" }, h("span", {}, "Amount"), h("div", { class: "input" },
        amt = h("input", { inputmode: "decimal", placeholder: "0.00", autocomplete: "off", "data-keep": `bridge-${V.way}`, "aria-label": "Amount for the bridge", oninput: clear }), h("span", { class: "unit" }, sym))),
      have === null ? null : h("p", { class: "hint" }, `Your wallet holds ${S.veil(usd(have))} ${sym}.`),
      inward ? null : h("label", { class: "field" }, h("span", {}, `Address on ${d.name}`), h("div", { class: "input" },
        to = h("input", { class: "mono small", autocomplete: "off", spellcheck: "false", placeholder: "0x…", "data-keep": "bridge-to", value: V.purse?.at || d.home || "", oninput: clear }))),
      !live() || ownWallet() ? null : h("label", { class: "field" }, h("span", {}, inward ? "Your Zycord wallet's address" : "Your Zycord wallet's address, to follow the transfer"), h("div", { class: "input" },
        own = h("input", { class: "mono small", autocomplete: "off", spellcheck: "false", placeholder: "0x02…", "data-keep": "bridge-own", value: who(), oninput: clear, onchange: () => mine(own.value) }))),
      err = h("div", { class: "err" }),
      h("button", { class: "btn btn-lg", type: "button", id: "bridgeGo", disabled: V.busy || (d.stopped && inward) ? true : null, onclick: go }, inward ? "Bring in" : "Send out"),
      h("p", { class: "hint" }, `One transfer: ${usd(d.least, 0)} to ${usd(d.most, 0)}. Room right now: ${usd(room(d, V.way), 0)} ${sym}.`));
  }

  function move(m) {
    const d = V.data, s = stage(m, d), inward = m.way === "in";
    return h("li", { class: "crossing", "data-step": m.step, "data-way": m.way },
      h("div", { class: "crossing-head" }, h("b", {}, `${usd(m.amount)} ${inward ? coins()[1].symbol : d.symbol}`), h("span", { class: "muted small" }, inward ? `Comes from ${d.name}` : `Goes to ${fmt.shortHex(m.to, 4)}`)),
      h("progress", { max: "1", value: String(s.part), "aria-label": s.text }), h("span", { class: "small" }, s.text));
  }

  function card() {
    const d = V.data;
    if (!S.cfg.bridge || S.account?.round !== undefined) return null;
    const tab = (way, text) => h("button", { type: "button", class: V.way === way ? "on" : "", onclick: () => { V.way = way; draw(true); } }, text);
    return h("div", { class: "card mt", id: "bridge" },
      h("div", { class: "card-head" }, h("h2", {}, "Dollars from another chain (made up)"), d ? h("span", { class: `pill ${d.stopped ? "bad" : d.old || d.checkers < d.needed ? "warn" : "ok"}`, "data-say": d.stopped ? "The bridge is stopped" : null }, d.stopped ? "Stopped" : d.old || d.checkers < d.needed ? "Slow" : "Working") : null),
      h("p", { class: "muted" }, "In this demo both chains, both wallets and the dollars are made up. Never send real money for it: nothing can receive it."),
      V.error ? h("div", { class: "note bad mb" }, V.error) : null,
      !d ? (V.error ? null : h("div", { class: "loading" }, "Loading…")) : [
        d.stopped ? h("div", { class: "note warn mb" }, h("div", {}, h("b", {}, `The checkers have stopped the bridge until ${fmt.when(d.until)}. `), "They do that when something looks wrong. Transfers wait until then.")) :
          d.old || d.checkers < d.needed ? h("div", { class: "note info mb" }, h("div", {}, "Too few checkers answer at the moment. Transfers wait, and no money is lost.")) : null,
        h("div", { class: "grid g2" },
          h("div", {}, h("div", { class: "seg" }, tab("in", "Bring in"), tab("out", "Send out")), form()),
          h("div", {}, h("h3", {}, "Your transfers"),
            d.moves.length ? h("ul", { class: "crossings" }, d.moves.slice(0, 6).map(move)) : h("p", { class: "muted small" }, live() && !who() ? "Enter your Zycord wallet's address to see them." : "None yet."),
            h("details", { open: V.open ? true : null, ontoggle: (e) => { V.open = e.target.open; } }, h("summary", {}, "How the bridge works, and what can go wrong"),
              h("ul", { class: "small" }, h("li", {}, `A program on ${d.name} locks your ${d.symbol}, and another makes as many ${coins()[1].symbol} on Zycord. On the way back it is the other way round.`),
                h("li", {}, `Six independent checkers watch both chains. ${d.needed} of them must confirm a transfer. If ${d.needed} were hacked together, locked dollars could be stolen.`),
                h("li", {}, `At most ${usd(d.daily, 0)} dollars cross in a day in each direction, and at most ${usd(d.cap, 0)} are locked. That limits what a theft can take.`),
                h("li", {}, `The company behind ${d.symbol} can block addresses, this bridge's too.`),
                h("li", {}, `In takes about ${d.minutesIn} min, out about ${d.minutesOut} min.`)))))]);
  }

  return { card, refresh };
}

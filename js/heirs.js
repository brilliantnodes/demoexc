// Inheritance (specs/inheritance.md). An account's owner names a second wallet. That wallet may ask for the account at any
// time; if the owner's wallet then stays silent for as long as its owner laid down, the account is the heir's. The owner's
// side is a card under Account safety and a notice on every page while a request runs. The heir's side is a page of its own,
// which works with the account's number: an heir has no trading key.
import * as fmt from "./format.js";
import { got, program } from "./passkeywallet.js";

const STORE = "zycord.heirs.v1"; // the whole address as the owner entered it: the vault keeps only a short name of it
const DAY = 86_400;
const WATCH = 5 * 60_000; // between two looks at the owner's other accounts
const YOU = "0x5a4e000000000000000000000000000000000001"; // in the sandbox (web/internal/demo/heirs.go)
export const ADDRESS = /^0x0[27][0-9a-f]{62}$/;
export const TIMES = [[180, "6 months"], [365, "1 year"], [730, "2 years"], [1095, "3 years"]];
export const span = (days) => TIMES.find(([d]) => d === days)?.[1] || `${days} days`;
const left = (secs) => (secs >= 2 * DAY ? `${Math.floor(secs / DAY)} days` : fmt.ago(Math.max(secs, 0)));

// stateOf says where an account stands with its heir: "" (this exchange has no inheritance), "none", "named", "asked" or
// "due" (the heir can take it now).
export const stateOf = (heir, now) => (!heir ? "" : !heir.wallet ? "none" : !heir.asked ? "named" : now >= heir.due ? "due" : "asked");

// stops is why an heir whose time has come cannot take the account over yet, in the words of the page.
export function stops(e, now) {
  if (e.heir.off) return "The council has stopped inheritance for now. The waiting time goes on, and you can take the account over once it is allowed again.";
  if (e.paused > now) return `The council has paused the exchange until ${fmt.when(e.paused)}. You can take the account over after that.`;
  if (e.held) return "The account is on hold, or one of the two wallets is blocked. You can take the account over once that has ended.";
  if (e.approval) return "The exchange now has to approve a wallet first, and yours has no approval yet. Ask for it, and take the account over then.";
  return "";
}

const holds = (p) => [p.balance.base, p.balance.quote, p.inbox.base, p.inbox.quote].some(Number) || !!(p.positions || p.coins?.length || p.inboxCoins?.length);

// paying says how far the money of an account that was taken over is: { at: "first" (not locked yet), "part" (which can be
// asked for), "coming" (which is on its way), "late" or "done" }.
export function paying(e) {
  if (e.exit) return { at: "coming", part: e.exit.index };
  const part = e.parts.find(holds);
  if (part) return { at: e.lock.own || e.lockQueued?.includes(1) ? "part" : "first", part: part.index };
  return { at: e.late?.length ? "late" : "done" };
}

// letter is what an owner gives to the heir. Nothing in it is a secret, and it says what such a letter must never ask for.
export const letter = ({ site, network, vault, index, heir, days, today }) => [
  "How to reach my account at Zycord Exchange",
  `Written on ${today}. This letter contains no secret. Keep it with your other papers.`,
  `I named your wallet as the heir of my account. If I no longer answer, you can take the account over with everything in it.`,
  `The page of the exchange: ${site}`,
  `The number of my account: ${index}`,
  `Your wallet, which I named: ${heir}`,
  `How long you wait after you have asked: ${days} days`,
  "What you do:",
  "1. Open the page of the exchange yourself, not through a link that somebody sends you. Choose Inheritance at the foot of the page.",
  "2. Enter the number of my account and press Ask. Your wallet signs it, and it needs a little ZCD for the network's fees.",
  "3. Wait. If I am still there, I answer, and nothing happens.",
  "4. After the waiting time press Take it over. Then lock it, and have the money paid out to your wallet.",
  "Nobody has to help you with this, and nobody from the exchange will write to you about it. Whoever asks you for the words or the key of your wallet, or for money in advance, wants to rob you.",
  "This letter is not a will. Who inherits is a matter of the law where I live.",
  `For somebody who knows Zycord well: network ${network}, contract ${vault}, calls askAccount(${index}) and takeAccount(${index}).`,
];

// inheritance builds both sides out of what app.js hands it.
export function inheritance({ h, S, api, act, ask, modal, toast, draw, amounts, live, own, accounts, switchTo, say, tell, refreshAccount, store = globalThis.localStorage, load = program, clock = () => Date.now() / 1000 }) {
  const V = { index: null, estate: null, list: null, err: "", names: new Map(), at: 0, busy: false, for: null, others: [], watched: 0, told: new Set() };
  const now = () => clock();
  const me = () => (live() ? own.name() : YOU); // how contracts call the visitor's wallet; "": the page does not know

  // ---- the whole address

  const known = () => { try { return JSON.parse(store.getItem(STORE)) || {}; } catch { return {}; } };
  const place = (index) => `${S.cfg.vault}/${index}`;
  const remember = (index, address) => { try { store.setItem(STORE, JSON.stringify({ ...known(), [place(index)]: address })); } catch { /* a browser that keeps nothing */ } };
  const nameOf = async (address) => got((await load()).nameOf(address)).name;

  // whole is the address that this browser remembers for the account, if it is the one that the vault has. The page works
  // that out itself, because the server could name somebody else's.
  function whole(index, heir) {
    const a = known()[place(index)];
    if (!a || !ADDRESS.test(a)) return null;
    if (!V.names.has(a)) {
      V.names.set(a, null);
      nameOf(a).then((n) => { V.names.set(a, n); draw(true); }, () => V.names.delete(a));
    }
    return V.names.get(a) === heir.wallet ? a : null;
  }

  async function compare(heir) {
    let field, out;
    const m = modal(h("h2", {}, "Is this the wallet you named?"),
      h("p", { class: "muted" }, "The exchange's contract keeps a short form of the address. Enter the address of your heir's wallet, and this page compares the two."),
      h("label", { class: "field" }, h("span", {}, "Your heir's address"), h("div", { class: "input" }, field = h("input", { class: "mono small", autocomplete: "off", spellcheck: "false", placeholder: "0x02…", id: "heirCompare" }))),
      out = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Close"),
        h("button", { class: "btn", type: "button", onclick: async () => {
          const a = field.value.trim().toLowerCase();
          if (!ADDRESS.test(a)) { out.textContent = "A lasting address is 0x02 or 0x07 and 62 more letters and digits."; return; }
          try {
            if (await nameOf(a) !== heir.wallet) { out.textContent = "No. Another wallet is named. If you did not name it, change it now."; return; }
            remember(S.account.index, a);
            m.close();
            toast("Yes, this is the wallet you named.", "ok");
            draw();
          } catch (e) { out.textContent = e.message; }
        } }, "Compare")));
  }

  // ---- the owner

  async function step(run, done) {
    try {
      if ((await run()) === false) return;
      toast(done, "ok");
      await refreshAccount();
    } catch (e) { toast(e.message, "bad"); }
    draw();
  }

  function name() {
    const { index, heir } = S.account, was = heir.wallet ? whole(index, heir) : null;
    let days = heir.wallet && TIMES.some(([d]) => d === heir.days) ? heir.days : 365, to, err;
    const picks = TIMES.map(([d, text]) => h("button", { type: "button", class: d === days ? "on" : "", onclick: () => { days = d; picks.forEach((b, i) => { b.className = TIMES[i][0] === d ? "on" : ""; }); } }, text));
    const go = async () => {
      const a = to.value.trim().toLowerCase();
      if (/^0x0[16][0-9a-f]{62}$/.test(a)) { err.textContent = "This address can be used only once. Ask your heir for the lasting address of the wallet, which starts with 0x02 or 0x07."; return; }
      if (!ADDRESS.test(a)) { err.textContent = "A lasting address is 0x02 or 0x07 and 62 more letters and digits."; return; }
      if (a === own.address()) { err.textContent = "That is this wallet's own address. Name another one."; return; }
      m.close();
      await step(async () => {
        await act("heir", { index, to: a, days }, "Name your heir", "Your wallet names the heir of your account.");
        remember(index, a);
      }, "Sent. Your heir is named once it is in a block, usually within a minute.");
    };
    const m = modal(h("h2", {}, heir.wallet ? "Change your heir" : "Name your heir"),
      h("p", { class: "muted" }, "Your heir can take over this account with everything in it, if you no longer answer. Until then your heir can do nothing with it."),
      h("label", { class: "field" }, h("span", {}, "Your heir's address"), h("div", { class: "input" }, to = h("input", { class: "mono small", autocomplete: "off", spellcheck: "false", placeholder: "0x02…", id: "heirTo", value: was || null }))),
      h("div", { class: "field" }, h("span", { class: "label" }, "How long you have to answer, once your heir asks"), h("div", { class: "seg", id: "heirDays" }, picks)),
      h("div", { class: "note warn" }, h("div", {}, h("b", {}, "Before you go on: "),
        h("ul", {},
          h("li", { "data-both": "" }, "Compare the whole address with your heir. A wrong one could take your money, and nobody can bring it back."),
          h("li", {}, "It has to be a wallet of its own, whose words or key only your heir has. A wallet of another exchange does not work."),
          h("li", {}, "Everybody can see on the network that this wallet was named for this account."),
          h("li", {}, "It is not a will, and it does not replace one.")))),
      h("p", { class: "hint" }, "One account goes to one wallet. For two children, open two accounts and name one child in each."),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"), h("button", { class: "btn", type: "button", id: "heirGo", onclick: go }, "Continue")));
    setTimeout(() => to.focus(), 30);
  }

  const remove = () => step(async () => {
    if (!(await ask("Remove your heir?", [h("p", {}, "Nobody can take over your account then. If you lose your wallet, or are no longer there, the money stays where it is for good.")], { confirm: "Remove", danger: true }))) return false;
    return act("heir-remove", { index: S.account.index }, "Remove your heir", "Your wallet removes the heir of your account.");
  }, "Sent. Nobody is named once it is in a block, usually within a minute.");

  const here = () => step(() => act("alive", { index: S.account.index }, "Say that you are here", "Your wallet answers, and the request of your heir ends."),
    "Sent. The request ends once your answer is in a block, usually within a minute.");

  function showLetter(address) {
    const { index, heir } = S.account;
    const text = letter({ site: globalThis.location.href.split(/[#?]/)[0], network: S.cfg.network, vault: S.cfg.vault, index, heir: address, days: heir.days,
      today: new Date(now() * 1000).toLocaleDateString("en-GB", { dateStyle: "long" }) });
    const file = [text.map((l) => say(l) || l).join("\n\n"), ...(say(text[0]) ? [text.join("\n\n")] : [])].join("\n\n----------------\n\n"); // the English counts, so it goes with every translation
    const m = modal(h("h2", {}, "A letter for your heir"), h("p", { class: "muted" }, "Your heir needs the number of your account and has to know what to do. The letter contains no secret. Give it to your heir, or keep it where it will be found."),
      h("div", { class: "letter", id: "heirLetter" }, text.map((l) => h("p", {}, l))),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Close"),
        h("a", { class: "btn", id: "heirSave", href: URL.createObjectURL(new Blob([`${file}\n`], { type: "text/plain;charset=utf-8" })), download: `zycord-account-${index}-letter.txt` }, "Save the letter")));
  }

  // tries lets the visitor of the sandbox see the other side.
  const tries = (state, index) => (live() ? null : h("div", { class: "note info mt", id: "heirTry" }, h("div", {}, h("b", {}, "Only in the sandbox: "), "see what your heir would do. ",
    ...{ named: [["heir-ask", "Let your heir ask"]], asked: [["heir-skip", "Let the waiting time pass"]], due: [["heir-take", "Let your heir take it"]] }[state].map(([action, text]) =>
      h("button", { class: "btn-link", type: "button", "data-try": action, onclick: () => step(() => S.wallet.act({ action, index }), "Done.") }, text)))));

  function card() {
    const a = S.account, heir = a?.heir, state = stateOf(heir, now());
    if (!S.cfg.heirs || a?.round !== undefined) return null;
    const head = h("div", { class: "card-head" }, h("h2", {}, "Inheritance"), h("a", { href: "#/heir" }, "Somebody named my wallet"));
    const what = h("p", { class: "muted" }, "Name a second wallet, for example your partner's or your child's. If you no longer answer, it can take over this account with everything in it. Nobody else can help your family: without your wallet the money stays where it is.");
    if (!a?.found || !state) return h("div", { class: "card mt", id: "heirCard" }, head, passed(), what, h("p", { class: "hint" }, "You can name an heir once your account is open."));
    if (state === "none") return h("div", { class: "card mt", id: "heirCard" }, head, passed(), what,
      heir.off ? h("div", { class: "note warn" }, "The council has stopped inheritance for now: nobody can take over an account. You can name an heir all the same.") : null,
      h("button", { class: "btn", type: "button", id: "heirName", onclick: name }, "Name an heir"));
    const address = whole(a.index, heir);
    return h("div", { class: "card mt", id: "heirCard", "data-state": state }, head, passed(),
      state === "named" ? null : notice(heir, state),
      h("dl", { class: "kv" },
        h("dt", {}, "Your heir's wallet"), h("dd", { class: "mono wrap", id: "heirIs" }, address || [`${fmt.shortHex(heir.wallet, 6)} `, h("button", { class: "btn-link small", type: "button", onclick: () => compare(heir) }, "Compare with an address")]),
        h("dt", {}, "Time to answer"), h("dd", {}, span(heir.days)),
        h("dt", {}, "Now"), h("dd", {}, state === "named" ? "Your heir has not asked." : `Your heir asked on ${fmt.when(heir.asked)}.`)),
      heir.off ? h("div", { class: "note warn" }, "The council has stopped inheritance for now: nobody can take over an account.") : null,
      h("p", { class: "hint" }, "If your heir asks, this page tells you wherever you are in it, and so do the alerts on your phone. Any step of your own wallet at the exchange is an answer: a deposit, a lock, or I'm here. Coins that you send to somebody else are not. Trades and withdrawals are not either, because they only need the trading key."),
      h("div", { class: "row-btns mt" }, h("button", { class: "btn btn-ghost", type: "button", onclick: name }, "Change"),
        address ? h("button", { class: "btn btn-ghost", type: "button", id: "heirLetterBtn", onclick: () => showLetter(address) }, "A letter for your heir") : null,
        h("button", { class: "btn-link", type: "button", id: "heirRemove", onclick: remove }, "Remove")),
      tries(state, a.index));
  }

  // A request that is misread costs the whole account: its English stands under a translation (data-both).
  const asked = (title, heir, state) => h("p", { "data-both": "" }, h("b", {}, title),
    state === "due" ? "The time to answer is over, and your heir can take the account over at any moment." : `Answer by ${fmt.when(heir.due)}, or your heir can take it over with everything in it.`);
  const notice = (heir, state) => h("div", { class: "note bad mb" }, h("div", {}, asked("Your heir has asked for this account. ", heir, state),
    h("div", { class: "links" }, h("button", { class: "btn", type: "button", "data-here": "", onclick: here }, "I'm here"))));

  // passed is what somebody with the old trading key reads after the account went to the heir. The heir reads it too.
  const passed = () => (S.account?.heir?.inherited ? h("div", { class: "note warn mb", id: "heirPassed" }, h("div", {}, h("b", {}, "This account has gone to an heir. "),
    "It belongs to another wallet than the one that opened it, and all its money is paid out there. ", h("a", { href: `#/heir` }, "What the heir does now"))) : null);

  // runs lists the accounts of this browser that an heir has asked for: { index, heir, state, box } (box: not the one in use).
  function runs() {
    const of = (a, box) => { const state = stateOf(a.heir, now()); return a.found && a.round === undefined && (state === "asked" || state === "due") ? [{ index: a.index, heir: a.heir, state, box }] : []; };
    return [...(S.account ? of(S.account) : []), ...V.others.filter((o) => o.box.x !== S.box?.x).flatMap((o) => of(o.account, o.box))];
  }

  // alert fills the bar above every page while requests run.
  function alert(el) {
    const list = runs(), key = list.map((r) => `${r.index} ${r.state} ${r.heir.due} ${!!r.box}`).join();
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.hidden = !key;
    el.replaceChildren(...list.map((r) => (!r.box ? notice(r.heir, r.state) : h("div", { class: "note bad mb" }, h("div", {}, asked(`Your heir has asked for your account #${r.index}. `, r.heir, r.state),
      h("div", { class: "links" }, h("button", { class: "btn-link", type: "button", onclick: () => switchTo(r.box) }, "Open this account")))))));
    for (const r of list) {
      const once = `${r.index} ${r.heir.asked}`;
      if (V.told.has(once)) continue;
      V.told.add(once);
      tell("bad", `Your heir has asked for your account #${r.index}. Answer by ${fmt.when(r.heir.due)}, or your heir can take it over with everything in it.`, "heir");
    }
  }

  // watch looks at the owner's other accounts now and then: each can have an heir of its own.
  async function watch() {
    if (!S.cfg.heirs || Date.now() - V.watched < WATCH) return;
    V.watched = Date.now();
    const boxes = accounts.list().map((e) => e.box).filter((b) => b.x !== S.box?.x), out = [];
    for (const box of boxes) {
      try { out.push({ box, account: await api(`api/account?x=${box.x}&y=${box.y}`) }); } catch { out.push(...V.others.filter((o) => o.box.x === box.x)); }
    }
    V.others = out;
  }

  // ---- the heir

  async function look(index = V.index) {
    if (index === null || V.busy) return;
    V.busy = true;
    try {
      const e = await api(`api/heir/${index}`);
      if (V.index === index) Object.assign(V, { estate: e, err: e.found ? "" : `There is no account with the number ${index}.` });
    } catch (e) { if (V.index === index) V.err = e.message; } finally { V.busy = false; V.at = Date.now(); }
  }

  async function find(wallet) {
    try {
      const out = await api(`api/heirs?wallet=${wallet}`);
      Object.assign(V, { list: out, for: wallet, err: out.accounts.length ? "" : out.complete ? "No account names this wallet." : "No account so far names this wallet. The exchange is still reading the network: try again in a few minutes." });
      if (out.accounts.length === 1) await open(out.accounts[0].index);
    } catch (e) { V.err = e.message; }
  }

  async function open(index) {
    Object.assign(V, { index, estate: null, err: "" });
    await look(index);
    draw();
  }

  // refresh keeps the heir's page up to date.
  async function refresh() {
    if (own.address() && V.for !== own.address()) await find(own.address());
    if (V.index !== null && Date.now() - V.at > 2500) await look();
  }

  const does = (action, title, explain, done, index = V.index) => step(async () => { await act(action, { index }, title, explain, { other: true }); await look(); }, done);

  const what = (p) => [...amounts(p.balance, p.coins), ...amounts(p.inbox, p.inboxCoins).map((t) => `${t} on its way in`), p.positions === 1 ? "1 open futures position" : p.positions ? `${p.positions} open futures positions` : null].filter(Boolean);

  function steps(e) {
    const t = now(), state = stateOf(e.heir, t), took = e.heir.inherited && (!me() || e.owner === me());
    const mine = !me() || e.heir.wallet === me();
    const row = (n, at, title, text, action) => h("div", { class: `step ${at}` }, h("div", { class: "n" }, at === "done" ? "✓" : String(n)), h("div", {}, h("h3", {}, title), h("p", {}, text)), action || h("span"));
    const btn = (text, on, id) => h("button", { class: "btn", type: "button", id, onclick: on }, text);
    const out = [];
    if (e.heir.wallet && mine) {
      const why = state === "due" ? stops(e, t) : "";
      out.push(h("div", { class: "steps", id: "heirSteps", "data-state": state },
        row(1, state === "named" ? "now" : "done", "Ask for the account", state === "named" ? `The owner then has ${span(e.heir.days)} to answer. If you know that the owner is well, there is no reason to ask.` : `You asked on ${fmt.when(e.heir.asked)}.`,
          state !== "named" ? null : e.heir.off ? h("span", { class: "pill grey" }, "Stopped by the council") :
            btn("Ask", () => does("heir-ask", "Ask for the account", "Your wallet asks for the account.", "Sent. The waiting time starts once it is in a block."), "heirAsk")),
        row(2, state === "asked" ? "now" : state === "due" ? "done" : "", "Wait", state === "asked" ? `The owner can answer until ${fmt.when(e.heir.due)}. That is another ${left(e.heir.due - t)}. If they do, the request ends.` : state === "due" ? "The owner did not answer." : `${span(e.heir.days)} from the day you ask.`,
          state === "asked" && !live() ? h("button", { class: "btn btn-ghost", type: "button", id: "heirSkip", onclick: () => step(async () => { await S.wallet.act({ action: "heir-skip", index: V.index }); await look(); }, "Done.") }, "Skip the wait (sandbox only)") : null),
        row(3, state === "due" ? "now" : "", "Take the account over", why || "It is yours then, with everything in it. The next steps bring the money to your wallet.",
          state === "due" && !why ? btn("Take it over", () => does("heir-take", "Take the account over", "Your wallet takes the account over.", "Sent. The account is yours once it is in a block."), "heirTake") : null)));
    }
    if (took) out.push(payout(e, t));
    if (!out.length) out.push(h("div", { class: "note info" }, e.heir.wallet || e.heir.inherited ? "This account names another wallet than yours." : "The owner of this account has named nobody."));
    return out;
  }

  function payout(e, t) {
    const p = paying(e), late = e.late || [];
    const part = (i) => (i === e.index ? "the account" : `isolated position ${i - e.index}`);
    const row = (n, at, title, text, action) => h("div", { class: `step ${at}` }, h("div", { class: "n" }, at === "done" ? "✓" : String(n)), h("div", {}, h("h3", {}, title), h("p", {}, text)), action || h("span"));
    const locked = e.lock.own || e.lockQueued?.includes(1);
    return h("div", { class: "mt", id: "heirPay", "data-at": p.at }, h("h2", {}, "The account is yours. Bring the money to your wallet"),
      e.frozen ? h("div", { class: "note warn mb" }, h("div", {}, "The exchange is frozen for good. The money leaves with the escape tool, from your wallet. ", h("a", { href: "#/escape" }, "How leaving on your own works"))) : null,
      h("div", { class: "steps" },
        row(1, locked ? "done" : p.at === "done" ? "" : "now", "Lock the account", "The old trading key still works. After the lock nobody can buy or sell with it.",
          locked || p.at === "done" || e.frozen ? null : h("button", { class: "btn", type: "button", id: "heirLock", onclick: () => does("lock", "Lock the account", "Your wallet locks the account you took over.", "Lock requested. It applies with the next batch.") }, "Lock it")),
        row(2, p.at === "done" ? "done" : p.at === "first" ? "" : "now", "Have everything paid out",
          p.at === "coming" ? `You asked for ${part(p.part)} on ${fmt.when(e.exit.at)}. The operators have to pay it by ${fmt.when(e.exit.freezeAt)}.` : p.at === "done" ? "Everything has been paid to your wallet." :
            p.at === "late" ? "The rest went over the exchange's daily limit. It is paid by itself." : "Open positions are closed first. You ask for each isolated position separately, one after the other.",
          p.at !== "part" || e.frozen ? null : h("button", { class: "btn", type: "button", id: "heirPayGo", onclick: () => does("exit", "Have everything paid out", "Your wallet asks for the money of the account you took over.", "Asked. The next batches pay it to your wallet.", p.part) }, `Pay out ${part(p.part)}`))),
      late.map((l) => h("p", { class: "hint" }, `${amounts(l, l.coins).join(" and ")} will be paid from ${fmt.when(l.from)}.`)));
  }

  function estate(e) {
    const full = e.parts?.filter(holds) || [];
    return h("div", { id: "estate", "data-index": String(e.index) },
      h("div", { class: "card mt" }, h("h2", {}, `Account #${e.index}`),
        !e.parts ? null : full.length ? h("table", {}, h("tr", {}, h("th", {}, "Part"), h("th", {}, "What is in it")),
          full.map((p) => h("tr", {}, h("td", {}, p.index === e.index ? "The account" : `Isolated position ${p.index - e.index}`), h("td", {}, what(p).join(", "))))) : e.note ? h("p", { class: "muted" }, "What is in it cannot be shown right now.") : h("p", { class: "muted" }, "Nothing is in it now."),
        full.length ? h("p", { class: "hint" }, `As of batch #${e.balanceAt}. What open positions earn or lose is not in these amounts.`) : null),
      h("div", { class: "mt" }, steps(e)));
  }

  function view() {
    let field, err;
    const go = async () => {
      const v = field.value.trim().toLowerCase().replace(/^#/, "");
      if (/^\d{1,9}$/.test(v)) await open(Number(v));
      else if (ADDRESS.test(v)) { Object.assign(V, { index: null, estate: null }); await find(v); draw(); } else err.textContent = "Enter the number of the account, or the address of your wallet, which starts with 0x02 or 0x07.";
    };
    const list = V.list?.accounts || [];
    return h("div", {},
      h("h1", {}, "Inheritance"),
      h("p", { class: "lead" }, "For heirs. If somebody named your wallet and no longer answers, you take over their account here."),
      h("div", { class: "card" },
        h("label", { class: "field" }, h("span", {}, "The number of the account, or your wallet's address"),
          h("div", { class: "input" }, field = h("input", { autocomplete: "off", spellcheck: "false", placeholder: "24", id: "heirFind", "data-keep": "heirFind", onkeydown: (e) => e.key === "Enter" && go() }))),
        err = h("div", { class: "err", id: "heirErr" }, V.err),
        h("div", { class: "row-btns" }, h("button", { class: "btn", type: "button", id: "heirOpen", onclick: go }, "Open"),
          live() ? null : h("button", { class: "btn btn-ghost", type: "button", id: "heirExample", onclick: async () => {
            try { await open((await S.wallet.act({ action: "heir-example" })).index); } catch (e) { toast(e.message, "bad"); }
          } }, "Show me an example (sandbox only)")),
        list.length > 1 ? h("div", { class: "mt" }, h("p", { class: "muted small" }, "These accounts name your wallet:"), h("div", { class: "row-btns" }, list.map((b) => h("button", { class: "btn btn-ghost", type: "button", onclick: () => open(b.index) }, `Account #${b.index}`)))) : null,
        h("p", { class: "hint" }, "You need the wallet that was named, with a little ZCD in it for the network's fees. Asking costs nothing else, and nobody from the exchange will ever contact you about an inheritance.")),
      V.estate?.found ? estate(V.estate) : null,
      h("p", { class: "hint" }, "Do you want to name an heir yourself? ", h("a", { href: "#/safety" }, "Open Account safety")));
  }

  return { card, alert, watch, view, refresh };
}

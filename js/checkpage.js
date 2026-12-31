// "Check it yourself" (specs/check-it-yourself.md): what the vault holds, what it owes, the last proven batch, and the
// customer's own balance in it. Each part says what it shows and what it does not, because a page that a customer opens
// to stop trusting the exchange must not ask for more trust than it has earned.
//
// The server reads the chain and adds up. Only the check of the own balance is done here, in the browser, from the
// trading key that this browser has and not from one the server names.
import { isCoin } from "./coins.js";
import * as fmt from "./format.js";
import { mainOf } from "./isolated.js";
import { loadSigner } from "./signer.js";

const EVERY = 10_000;
const NODE = "http://127.0.0.1:9420"; // where a Zycord node answers its own computer

const big = (v) => BigInt(v ?? 0);

// totals is, for one asset (0 ZCD, 1 dollars), what the vault owes, what it holds (null: not known) and what is left.
// short is what customers would miss although the sum is right: accounts that lost more than they had, beyond what the
// insurance fund has.
export function totals(c, a) {
  const b = c.books, of = (k) => big(b[k][a]);
  const owed = of("customers") + of("insurance") - of("below") + of("deposits") + of("fees") + of("kept");
  const holds = c.holds[a] === null || c.holds[a] === undefined ? null : big(c.holds[a]);
  const short = of("below") - of("insurance");
  return { owed, holds, left: holds === null ? null : holds - owed, short: short > 0n ? short : 0n };
}

// coinTotals is the same for one of the other spot coins, which nobody can owe the exchange. The vault counts them in lots,
// and what it holds is in the coin's smallest units: left is rounded towards nothing if there is more, away from it if
// there is less.
export function coinTotals(x) {
  const unit = big(x.unit), owed = big(x.customers) + big(x.deposits) + big(x.kept);
  if (x.holds === null || x.holds === undefined || unit <= 0n) return { owed, holds: null, left: null, short: 0n };
  const holds = big(x.holds), left = holds - owed * unit;
  return { owed, holds: holds / unit, left: left < 0n ? -((-left + unit - 1n) / unit) : left / unit, short: 0n };
}

// checkCard leads to the page from where somebody wonders about their money.
export const checkCard = (h) => h("div", { class: "card mt check-card", id: "checkCard" },
  h("div", {}, h("h2", {}, "Is the money really there?"), h("p", { class: "muted" }, "See what the vault holds against everything the exchange owes its customers, and check your own balance in your browser.")),
  h("a", { class: "btn", href: "#/check" }, "Check it yourself"));

// verdict is what can be said in one line: "ok", "bad", "wait" (it is still reading) or "none" (it cannot tell).
export function verdict(c) {
  if (c.state === "differs") return { state: "bad", why: "count" };
  if (c.frozen) return { state: "none", why: "frozen" };
  if (c.state === "reading") return { state: "wait", why: "batches" };
  if (c.state !== "same") return { state: "none", why: "missing" };
  if (!c.complete) return c.why ? { state: "none", why: "missing" } : { state: "wait", why: "events" };
  const t = [totals(c, 0), totals(c, 1), ...(c.coins || []).map(coinTotals)];
  if (t.some((x) => x.left !== null && x.left < 0n)) return { state: "bad", why: "money", missing: t.map((x) => (x.left !== null && x.left < 0n ? -x.left : 0n)) };
  if (t.some((x) => x.short > 0n)) return { state: "bad", why: "short", missing: t.map((x) => x.short) };
  if (t.some((x) => x.left === null)) return { state: "none", why: "holds" };
  return { state: "ok", more: t.map((x) => x.left) };
}

// ownLeaf is what the browser hashes: the server's figures under the customer's own key.
export const ownLeaf = (p, box) => ({ x: box.x.toLowerCase(), y: box.y.toLowerCase(), index: p.index, base: p.base, quote: p.quote, nonce: p.nonce, lock: p.lock, back: !!p.back, slots: p.slots, siblings: p.siblings });

// allOne says whether the isolated positions of the account belong to it and lead to the same root as the rest of it.
export function allOne(p, root, others) {
  const list = p.pockets || [], at = new Set(list.map((q) => Number(q.index)));
  return at.size === list.length && list.every((q, i) => Number(q.index) !== Number(p.index) && mainOf(Number(q.index)) === Number(p.index) && others[i] === root);
}

// judge says what came of the own check. root is what the browser worked out. It has to be the root that the rest of the
// page shows as the vault's: a server could make up a tree for the customer and name the true root elsewhere. "moved": the
// two answers are of different batches, so ask again.
export function judge(p, root, c) {
  const vault = p.root.toLowerCase();
  if (root !== vault) return "bad";
  if (c.batch !== p.batch) return "moved";
  return c.root.toLowerCase() === vault ? "ok" : "bad";
}

async function climb(leaf) {
  const s = await loadSigner(), out = JSON.parse(s.climb(JSON.stringify(leaf)));
  if (out.error) throw new Error(out.error);
  return out.root;
}

// decimal writes a root as the node does.
export const decimal = (root) => BigInt(root).toString();

export function checkPage({ h, S, api, draw, toast, assets, live, contracts }) {
  const V = { data: null, at: 0, error: "", mine: null, busy: false };
  const assetOf = (a) => assets().find((x) => x.asset === a) || { symbol: `coin ${a - 1}`, decimals: 0 };
  const amt = (v, a) => fmt.fromUnits(v, assetOf(a).decimals);
  const sym = (a) => assetOf(a).symbol;
  // both writes the amounts above nothing out of a verdict's list, whose places after the first two are c.coins.
  const both = (v, c) => v.map((x, i) => [x, i < 2 ? i : 1 + c.coins[i - 2].market]).filter(([x]) => x > 0n).map(([x, a]) => `${amt(x, a)} ${sym(a)}`).join(" and ");

  async function refresh(now = false) {
    if (!now && Date.now() - V.at < EVERY) return;
    V.at = Date.now();
    try {
      V.data = await api("api/check");
      V.error = "";
    } catch (e) { V.error = e.message; }
  }

  async function checkMine() {
    const box = S.box;
    V.busy = true;
    draw();
    try {
      let mine = null;
      for (let i = 0; i < 4 && (!mine || mine.state === "moved"); i++) {
        const p = await api(`api/check/proof?x=${box.x}&y=${box.y}`);
        const root = p.found ? await climb(ownLeaf(p, box)) : "", others = [];
        for (const q of p.found ? p.pockets || [] : []) others.push(await climb(ownLeaf(q, box)));
        await refresh(true);
        if (V.error) throw new Error(V.error);
        mine = { x: box.x, p, root, state: !p.found ? "none" : allOne(p, root, others) ? judge(p, root, V.data) : "bad" };
      }
      if (mine.state === "moved") throw new Error("New batches came during the check. Try again.");
      V.mine = mine;
    } catch (e) { V.mine = { x: box.x, error: e.message }; }
    V.busy = false;
    draw();
  }

  // ---- parts of the page

  const limits = (shows, not) => h("div", { class: "small mt" },
    h("h3", {}, "What this shows"), h("ul", { class: "muted" }, shows.map((t) => h("li", {}, t))),
    h("h3", {}, "What it does not show"), h("ul", { class: "muted" }, not.map((t) => h("li", {}, t))));
  const long = (v) => h("dd", { class: "mono wrap", translate: "no" }, v);
  const note = (cls, title, ...text) => h("div", { class: `note ${cls} mb`, id: "verdict" }, h("div", {}, h("b", {}, title), " ", text));

  function banner(c) {
    const v = verdict(c);
    if (v.state === "ok") return note("ok", "The vault holds everything it owes.", v.more.some((x) => x > 0n) ? `It holds ${both(v.more, c)} more than that. Anybody can send money to it.` : "To the last unit.");
    if (v.why === "count") return note("bad", "The published batches do not lead to what the vault has.", "So nobody can say from them what the vault owes. Do not pay anything in until this is explained. ", h("span", { class: "small" }, c.why));
    if (v.why === "money") return note("bad", "The vault holds less than it owes.", `${both(v.missing, c)} missing. Do not pay anything in until this is explained.`);
    if (v.why === "short") return note("bad", "Some accounts lost more than they had.", `The insurance fund is too small to make up for it: ${both(v.missing, c)} short.`);
    if (v.why === "batches") return note("info", "Still counting.", `The server has read ${c.read} of ${c.batch} batches. The answer comes when it has read them all.`);
    if (v.why === "events") return note("info", "Still counting.", "The server is reading older blocks, to find payments that the vault keeps for their owners.");
    if (v.why === "frozen") return note("warn", "The vault is frozen.", "Accounts are paid out one by one now. This page does not follow those payments, so it does not compare the sums.");
    if (v.why === "holds") return note("info", "Only part of it can be compared.", `This server was not told where the ${c.holds[1] === null ? sym(1) : sym(1 + c.coins.find((x) => x.holds === null).market)} contract is.`);
    return note("warn", "This server cannot say what the vault owes.", h("span", { class: "small" }, c.why));
  }

  function holdsCard(c) {
    const tile = (a, v) => h("div", { class: "bal" }, h("div", { class: "sym" }, sym(a)), h("div", { class: "amt", id: `holds-${a}` }, v === null ? "–" : amt(v, a)));
    return h("div", { class: "card", id: "checkHolds" }, h("h2", {}, "1. What the vault holds"),
      h("div", { class: "balances" }, tile(0, c.holds[0]), tile(1, c.holds[1]), (c.coins || []).map((x) => tile(1 + x.market, coinTotals(x).holds))),
      h("dl", { class: "kv longs mt" }, h("dt", {}, "Read at block"), h("dd", {}, `${c.height}, ${fmt.when(c.time)}`), h("dt", {}, "Vault"), long(c.vault)),
      limits(["The money that lay in the vault's contract at the block above.", "Everybody can read these numbers on the chain, not only this server."],
        ["Whether it is enough. That is part 2.", `What a ${sym(1)} is worth, or whether the company behind it pays for it or freezes it.`, "Money outside the vault, such as the SAFU fund. It is not counted here."]));
  }

  // coinBooks are the same rows for the other coins, two of them side by side.
  function coinBooks(c) {
    const other = c.coins.filter((x) => x.counted !== undefined && x.counted !== "" && x.counted !== x.customers);
    const pairs = c.coins.flatMap((_, i) => (i % 2 ? [] : [c.coins.slice(i, i + 2)]));
    const table = (list) => {
      const t = list.map(coinTotals), num = (v, a, strong) => h("td", { class: "num" }, v === null ? "–" : h(strong ? "b" : "span", { class: v < 0n ? "loss" : "" }, `${v < 0n ? "−" : ""}${amt(v < 0n ? -v : v, a)}`));
      const row = (name, of, strong) => h("tr", {}, h("td", {}, strong ? h("b", {}, name) : name), list.map((x, i) => num(of(x, t[i]), 1 + x.market, strong)));
      return h("table", { class: "coin-books" }, h("tr", {}, h("th", {}, "Owed to"), list.map((x) => h("th", { class: "num" }, sym(1 + x.market)))),
        row("Customers", (x) => big(x.customers)),
        list.some((x) => big(x.deposits)) ? row("Deposits waiting for a batch", (x) => big(x.deposits)) : null,
        list.some((x) => big(x.kept)) ? row("Payments kept for their owners", (x) => big(x.kept)) : null,
        row("Owed in all", (_, y) => y.owed, true), row("Held", (_, y) => y.holds), row("Held beyond what is owed", (_, y) => y.left));
    };
    return h("div", { id: "coinBooks" }, pairs.map((l) => h("div", { class: "table-wrap mt" }, table(l))),
      other.map((x) => h("div", { class: "note warn mt" }, `The vault's contract keeps its own running total of the ${sym(1 + x.market)} in all accounts, and it is another one: ${amt(x.counted, 1 + x.market)}.`)));
  }

  function owesCard(c) {
    const b = c.books;
    const row = (name, v, sub) => h("tr", {}, h("td", {}, name, sub ? h("div", { class: "muted small" }, sub) : null), h("td", { class: "num" }, amt(v[0], 0)), h("td", { class: "num" }, amt(v[1], 1)));
    const body = () => {
      const t = [totals(c, 0), totals(c, 1)], some = (v) => big(v[0]) > 0n || big(v[1]) > 0n;
      const left = (x, a) => (x.left === null ? "–" : h("span", { class: x.left < 0n ? "loss" : "" }, `${x.left < 0n ? "−" : ""}${amt(x.left < 0n ? -x.left : x.left, a)}`));
      const inTree = [0, 1].map((a) => big(b.customers[a]) + big(b.insurance[a]) - big(b.below[a]));
      const agrees = c.counted && inTree.every((x, a) => x === big(c.counted[a]));
      return [h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Owed to"), h("th", { class: "num" }, sym(0)), h("th", { class: "num" }, sym(1))),
        row("Customers", b.customers, b.accounts === 1 ? "1 account" : `${b.accounts} accounts`),
        some(b.deposits) ? row("Deposits waiting for a batch", b.deposits) : null,
        some(b.kept) ? row("Payments kept for their owners", b.kept, "Over the daily limit, or the wallet did not take them") : null,
        row("Insurance fund", b.insurance),
        some(b.fees) ? row("Fees not yet collected", b.fees) : null,
        some(b.below) ? row("Less: lost beyond their balance", b.below.map((x) => -big(x)), "Accounts below zero, for which the insurance fund pays") : null,
        h("tr", { id: "owed" }, h("td", {}, h("b", {}, "Owed in all")), t.map((x, a) => h("td", { class: "num" }, h("b", {}, amt(x.owed, a))))),
        h("tr", {}, h("td", {}, "Held"), t.map((x, a) => h("td", { class: "num" }, x.holds === null ? "–" : amt(x.holds, a)))),
        h("tr", { id: "left" }, h("td", {}, "Held beyond what is owed"), t.map((x, a) => h("td", { class: "num" }, left(x, a)))))),
      !c.counted ? null : agrees ? h("p", { class: "hint", id: "counted" }, "The vault's contract keeps its own running total of what all accounts own. It is the same.") :
        h("div", { class: "note warn mt", id: "counted" }, `The vault's contract keeps its own running total of what all accounts own, and it is another one: ${amt(c.counted[0], 0)} ${sym(0)} and ${amt(c.counted[1], 1)} ${sym(1)}.`), c.coins?.length ? coinBooks(c) : null];
    };
    return h("div", { class: "card", id: "checkOwes" }, h("h2", {}, "2. What it owes in all"),
      b ? body() : h("div", { class: "empty" }, "Not known right now."),
      limits([live() ? "The server read every batch since the first and worked out every account again. The result has the same root as the vault. One account more, less or different would give another root." : "The sandbox adds up every account and what waits in its queues, and compares that with the money that went in and out.",
        "Open futures positions count with their profit or loss at the last proven prices."],
      ["What comes later. It is true for the block above, and worked out again every few seconds.", "What the exchange owes outside the vault, for example to suppliers.", "Whether the insurance fund is large enough for the next price jump."]));
  }

  function proofCard(c) {
    return h("div", { class: "card", id: "checkProof" }, h("h2", {}, "3. The latest proof"),
      c.batch ? h("dl", { class: "kv longs" }, h("dt", {}, "Batch"), h("dd", {}, `#${c.batch}`), h("dt", {}, "Made"), h("dd", {}, fmt.when(c.batchTime)),
        h("dt", {}, "Proof"), h("dd", {}, live() ? h("span", { class: "pill ok" }, "Accepted by the vault") : h("span", { class: "pill grey" }, "Simulated")),
        h("dt", {}, "Root"), long(c.root)) : h("div", { class: "empty" }, "No batch yet."),
      S.cfg.proofs ? h("p", {}, h("a", { href: "#/proofs", id: "toProofs" }, "Let your own browser check the proofs")) : null,
      limits(["The vault takes a batch only with a mathematical proof that it follows the rules: no balance out of nothing, and no order or withdrawal without the signature of the account's trading key. The contract checks the proof itself.",
        "Two things need no such signature: an exit that the owner's wallet asked the vault for, and the forced closing of futures positions under the rules.",
        "The root is one number that stands for all accounts and balances after the batch."],
      ["That the rules and programs have no mistakes.", "That the secret from setting up the proofs was destroyed. Whoever kept it could make false ones.", "That every order reached the book, or in which order. The operator could leave one out."]));
  }

  const own = () => (V.mine && V.mine.x === S.box?.x ? V.mine : null);

  function mineCard() {
    const m = own();
    const button = h("button", { class: "btn", type: "button", id: "checkMine", disabled: V.busy ? true : null, onclick: checkMine }, V.busy ? "Checking…" : m ? "Check again" : "Check my balance");
    const slots = (p) => p.slots.filter((s) => s.market !== "0" && s.pos !== "0").map((s) => {
      if (isCoin(S.cfg, Number(s.market))) return [h("dt", {}, sym(1 + Number(s.market))), h("dd", {}, S.veil(amt(s.pos, 1 + Number(s.market))))];
      const f = (S.cfg.futures || []).find((x) => String(x.id) === s.market), n = BigInt(s.pos), size = n < 0n ? -n : n;
      return [h("dt", {}, f ? `${f.symbol} futures` : `Market ${s.market}`), h("dd", {}, n < 0n ? "short" : "long", " ", S.veil(f ? contracts(f).amt(size) : size.toString()))];
    });
    const result = () => {
      const p = m.p;
      if (m.error) return h("div", { class: "note bad mt", id: "mine" }, m.error);
      if (p.state !== "same") return h("div", { class: "note warn mt", id: "mine" }, p.state === "reading" ? "The server is still reading the batches. Try again in a moment." : "The server's count does not lead to the vault's root, so there is no way to show your balance in it.");
      if (!p.found) return h("div", { class: "note info mt", id: "mine" }, "No batch has your account yet. Try again after the next one.");
      return h("div", { class: "mt", id: "mine", "data-state": m.state },
        m.state === "ok" ? h("div", { class: "note ok mb" }, h("div", {}, h("b", {}, "Your balance is in the vault's record."), " ", `Your browser came to the same root as the vault has after batch #${p.batch}.`)) :
          h("div", { class: "note bad mb" }, h("div", { "data-both": "" }, h("b", {}, "This does not lead to the vault's root."), " ", "The balance the server gave for you is not the one the vault has. Ask the exchange, and do not pay anything in until this is explained.")),
        h("dl", { class: "kv longs" }, h("dt", {}, "Account"), h("dd", {}, `#${p.index}`), [0, 1].map((a) => [h("dt", {}, sym(a)), h("dd", {}, S.veil(amt([p.base, p.quote][a], a)))]), slots(p),
          (p.pockets || []).map((q) => [h("dt", {}, "Isolated margin"), h("dd", { "data-pocket": "" }, S.veil(amt(q.quote, 1)), " ", sym(1)), slots(q)]),
          h("dt", {}, "Your browser's root"), long(m.root), h("dt", {}, "The vault's root"), long(p.root)),
        h("p", { class: "hint" }, "Compare the amounts with your ", h("a", { href: "#/wallet" }, "Wallet"), ". What you did after this batch is not in them, nor the profit or loss that an open position has made since it was last counted."));
    };
    return h("div", { class: "card", id: "checkOwn" }, h("h2", {}, "4. Your own balance in it"),
      h("p", { class: "muted" }, "Your browser works out the root from your trading key, your balance and 24 numbers that stand for everybody else, and compares it with the vault's. You do not need your passcode for it."),
      S.box ? button : h("p", { class: "hint" }, h("a", { href: "#/start" }, "Create a trading key"), " first, and an account with it."),
      m ? result() : null,
      limits(["That exactly this balance, under your key, is one of those that the vault's root stands for. One digit more or less gives another root."],
        ["That others are counted too. That is part 2.", "That the root is the vault's. This server says so. You can ask the chain yourself, see part 5."]));
  }

  function aloneCard(c) {
    const line = (what, cmd, answer) => [h("p", { class: "small step-by" }, what), h("pre", { class: "cli", translate: "no" }, cmd),
      h("button", { class: "btn-link small", type: "button", onclick: () => navigator.clipboard.writeText(cmd).then(() => toast("Command copied.", "ok"), () => toast("Mark the command and copy it.", "bad")) }, "Copy"), answer ? h("p", { class: "hint mb" }, "The answer has to contain: ", h("code", { translate: "no" }, answer)) : null];
    const key = `0x${"1".padStart(64, "0")}`, mine = own()?.state === "ok" ? own() : null;
    const rootOf = `curl "${NODE}/storage?addr=${c.vault}&key=${key}"`;
    return h("div", { class: "card mt", id: "checkAlone" }, h("h2", {}, "5. Without trusting this page"),
      h("p", { class: "muted" }, "On a real exchange, everything above would come from its own server, and a dishonest server could show any numbers. With a Zycord node on their own computer, customers could ask the chain instead."),
      !live() ? h("p", { class: "hint" }, "There is no chain here to ask. On a real vault, this part lists the commands, with the answers they have to give.") : [
        h("p", { class: "muted" }, "Take the vault's address from your wallet's record of your deposit, not from here. Money and batches move, so an answer can already be newer than this page."),
        line(`The vault's ${sym(0)}, in its smallest unit:`, `curl "${NODE}/balance?addr=${c.vault}"`, c.holds[0]),
        c.token ? line(`The vault's ${sym(1)}, in its smallest unit:`, `curl "${NODE}/storage?addr=${c.token}&key=${c.tokenKey}"`, c.holds[1]) : null,
        c.token ? h("p", { class: "hint" }, `For this one you still rely on this page: it names the ${sym(1)} contract and the place in it where the vault's balance stands.`) : null,
        (c.coins || []).filter((x) => x.tokenKey).map((x) => [line(`The vault's ${sym(1 + x.market)}, in its smallest unit:`, `curl "${NODE}/storage?addr=${x.token}&key=${x.tokenKey}"`, x.holds),
          h("p", { class: "hint" }, `For this one you still rely on this page: it names the ${sym(1 + x.market)} contract and the place in it where the vault's balance stands.`)]),
        mine ? line(`The vault's root. Your browser worked out this number in part 4, for batch #${mine.p.batch}. If the vault has a newer batch, check again there first:`, rootOf, decimal(mine.root)) :
          line("The vault's root, as this server gives it. After part 4, the number that your own browser worked out stands here:", rootOf, decimal(c.root)),
        line("All accounts again, from the batches in the chain alone. The program bnescape belongs to the exchange's source code. At the end it says whether the vault's root matches. PARAMS.json stands for the file with the network's settings:", `bnescape rebuild --params PARAMS.json --node ${NODE} --vault ${c.vault} --from ${c.from || 1}`),
        S.account?.found ? line("What the vault would pay your account:", `bnescape status --params PARAMS.json --node ${NODE} --vault ${c.vault} --from ${c.from || 1} --accounts ${S.account.index}`) : null],
      h("p", { class: "hint" }, "No check can tell you what happens tomorrow. If you doubt the exchange, ", h("a", { href: "#/funds" }, "withdraw"), " a part of your money: that shows more than any page."));
  }

  function view() {
    const c = V.data;
    const head = [h("h1", {}, "Check it yourself"),
      h("p", { class: "lead" }, "An exchange has to hold at least what it owes its customers. Here you can see how an exchange built this way could be checked by anybody. Each part says what it shows and what it does not."),
      live() ? null : h("div", { class: "note info mb" }, "This is a demo. The chain, the money and the proofs are made up. Your browser really works out the sums and the check of your own balance, but nobody holds or owes any real money here."),
      V.error ? h("div", { class: "note bad mb" }, `This could not be read just now: ${V.error}`) : null];
    if (!c) return h("div", {}, head, V.error ? null : h("div", { class: "loading" }, "Reading the vault…"));
    return h("div", {}, head, banner(c),
      h("div", { class: "grid g2" }, holdsCard(c), owesCard(c)),
      h("div", { class: "grid g2 mt" }, proofCard(c), mineCard()),
      aloneCard(c));
  }

  return { view, refresh };
}

// "Live proofs" (specs/live-proofs.md): every batch as it settles, with its proof, which this browser checks itself. The
// server only hands on what was published. The check runs the vault's own checking contract (web/proofcheck), so a new
// circuit changes nothing here.
//
// Two rules for whoever changes this page. A batch counts as checked only after the browser has checked it: nothing the
// server says makes it so. And a proof that is not of the visitor's own exchange, or a batch that has none, is called that.
import * as fmt from "./format.js";
import { mainOf } from "./isolated.js";
import { loadSigner } from "./signer.js";

const FIRST = 10, MOST = 60; // batches at the start, and in the list
const AGAIN = 10_000; // until a batch that was not there is asked for again
const NODE = "http://127.0.0.1:9420"; // where a Zycord node answers its own computer
const ROOT = `0x${"1".padStart(64, "0")}`; // the place of the root in the vault

const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

// judge says what is known of a batch from the browser's own check c. before is the batch before it, if there is one here;
// its result was compared with this one's start. what: domain is what the batches of the vault name, and root is the
// vault's root if this is its latest batch.
export function judge(b, c, before, { domain, root }) {
  if (b.missing) return { state: "none", why: "missing" };
  if (c.error) return { state: "none", why: "unread" };
  if (!b.proof) return { state: "none", why: "noproof" };
  const g = c.group;
  const says = {
    holds: c.holds,
    data: c.data,
    here: same(c.domain, domain),
    follows: !before || before.missing ? null : same(b.input[0], before.input[1]) && (!before.group || !g || g.time >= before.group.time && (same(g.oldOrders, before.group.newOrders) || g.epoch > before.group.epoch && !!g.restarted)),
    vault: root === undefined ? null : same(b.input[1], root),
  };
  return { state: Object.values(says).includes(false) ? "bad" : "ok", says };
}

// verdict is what can be said of the whole list, the oldest first: "bad" if one is wrong, "none" if one could not be checked,
// "wait" while the browser is at it, "ok". The last one has to be the vault's latest: only that one is tied to the vault itself,
// and the others through it.
export function verdict(rows, settled) {
  const n = rows.filter((r) => r.state === "ok" || r.state === "bad").length;
  const state = ["bad", "none", "wait"].find((s) => rows.some((r) => r.state === s)) || (rows.length && rows.at(-1).n === settled ? "ok" : "wait");
  return { state, checked: n, from: rows[0]?.n, to: rows.at(-1)?.n };
}

// mine lists what a batch did with the account: its number or that of one of its pockets is among those that the data names.
export function mine(g, account) {
  const kinds = [["new", "opened"], ["deposits", "deposit"], ["traded", "trading"], ["moves", "money moved between your own accounts"], ["withdrawals", "withdrawal"], ["exits", "exit"], ["locks", "lock"]];
  return g ? kinds.filter(([k]) => g[k].some((i) => mainOf(i) === account)).map(([, name]) => name) : [];
}

export function proofsPage({ h, S, api, draw, toast, contracts, live }) {
  const V = { rows: [], settled: 0, root: "", error: "", prog: null, broken: "", open: null, forged: null, recording: null, busy: false, older: false, reset: false, asked: 0 };
  const facts = () => S.cfg.proofs;
  const what = (r) => ({ domain: live() ? S.cfg.domain : V.recording.domain, root: live() && r.n === V.settled ? V.root : undefined }); // a recording has no vault to compare with

  // program gets the contract once. Its code has to be the one that the vault's code names, with the fingerprint that the
  // page's settings give. A recording that was not made on a network comes without a vault.
  async function program() {
    if (V.prog) return V.prog;
    const [s, p] = await Promise.all([loadSigner(), api("api/proofs/contract")]);
    let trace = null;
    if (live() || p.vaultCode) {
      trace = JSON.parse(s.traceProof(p.vaultCode, p.code, facts().verifier));
      if (trace.error || trace.verifier !== facts().code) throw Object.assign(new Error(trace.error || "it is not the one that this version of the page knows"), { contract: true });
    }
    return (V.prog = { code: p.code, trace });
  }

  const row = (b) => ({ n: b.batch, b, state: "wait" });
  const index = (n) => V.rows.findIndex((r) => r.n === n);

  function take(p) {
    Object.assign(V, { settled: p.settled, root: p.root, recording: p.recording || null });
    for (const b of p.batches) {
      const i = index(b.batch);
      if (i >= 0) V.rows[i] = row(b);
      else V.rows.push(row(b));
    }
    V.rows.sort((a, b) => a.n - b.n);
  }

  let reading = false;
  async function refresh() {
    if (reading || !facts()) return;
    reading = true;
    try {
      const last = V.rows.at(-1);
      if (!last || live()) {
        const p = await api(last ? `api/proofs?from=${last.n + 1}&n=20` : `api/proofs?n=${FIRST}`);
        if (last && p.settled < last.n) { V.rows = []; V.settled = 0; } // the chain took blocks back
        else {
          take(p);
          const end = V.rows.at(-1);
          if (end?.says && end.n === V.settled && !same(end.b.input[1], V.root)) { // the vault has another result for it now
            if (V.reset) settle(end);
            else Object.assign(V, { rows: [], settled: 0, reset: true });
          }
          if (V.rows.length > MOST && !V.older) V.rows.splice(0, V.rows.length - MOST);
        }
        const gap = V.rows.find((r) => r.state === "none");
        if (gap && Date.now() - V.asked > AGAIN) {
          V.asked = Date.now();
          const b = (await api(`api/proofs?from=${gap.n}&n=1`)).batches[0];
          if (b?.batch === gap.n && b.proof && V.rows.includes(gap)) V.rows[V.rows.indexOf(gap)] = row(b);
        }
      }
      V.error = "";
    } catch (e) { V.error = e.message; }
    reading = false;
    work();
  }

  const breath = () => new Promise((go) => setTimeout(go, 0)); // the page stays alive between two proofs

  // work checks what is waiting, one batch after another.
  async function work() {
    if (V.busy) return;
    V.busy = true;
    try {
      while (S.route === "proofs") {
        const i = V.rows.findIndex((r) => r.state === "wait");
        if (i < 0) break;
        const r = V.rows[i], prog = await program();
        if (!r.b.missing && r.b.proof) {
          draw();
          await breath();
          const s = await loadSigner(), t = performance.now();
          const c = JSON.parse(s.checkProof(prog.code, JSON.stringify(r.b), ""));
          if (/accepts everything/.test(c.error)) throw Object.assign(new Error(c.error), { contract: true });
          if (!c.error) r.ms = performance.now() - t;
          r.c = c;
        }
        settle(r);
        if ((r.says?.follows === false || r.says?.vault === false) && !V.reset) { // blocks may have been taken back since the older ones were read: once more, all of it
          Object.assign(V, { rows: [], settled: 0, reset: true });
          setTimeout(refresh, 0);
          break;
        }
      }
      if (V.rows.length && !V.rows.some((r) => r.state === "bad")) V.reset = false;
      V.broken = "";
    } catch (e) { V.broken = e.contract ? { contract: e.message } : { other: e.message }; }
    V.busy = false;
    draw();
  }

  // settle writes what came of r, and of the one after it, which may have waited for r.
  function settle(r) {
    const i = V.rows.indexOf(r), next = V.rows[i + 1];
    if (i < 0) return;
    const past = (x) => (x && x.n + 1 === r.n ? { ...x.b, group: x.c?.group } : null);
    Object.assign(r, judge(r.b, r.c || {}, past(V.rows[i - 1]), what(r)));
    if (next?.c && next.n === r.n + 1) Object.assign(next, judge(next.b, next.c, { ...r.b, group: r.c?.group }, what(next)));
  }

  async function older() {
    const first = V.rows[0].n, n = Math.min(FIRST, first - 1);
    V.older = true;
    try {
      const p = await api(`api/proofs?from=${first - n}&n=${n}`);
      take({ ...p, settled: V.settled, root: V.root, batches: p.batches.filter((b) => b.batch < first) });
    } catch (e) { toast(e.message, "bad"); }
    draw();
    work();
  }

  function again() {
    for (const r of V.rows) if (r.state !== "none") Object.assign(r, { state: "wait", c: null, says: null });
    V.forged = null;
    work();
  }

  async function forge(r) {
    const s = await loadSigner(), prog = await program();
    const c = JSON.parse(s.checkProof(prog.code, JSON.stringify(r.b), "1"));
    if (c.error) return toast(c.error, "bad");
    V.forged = { n: r.n, holds: !!c.holds, digit: r.b.input[1].at(-1) };
    draw();
  }

  function save(r) {
    const { missing, ...b } = r.b;
    const url = URL.createObjectURL(new Blob([`${JSON.stringify({ ...b, domain: what(r).domain, verifier: facts().verifier }, null, 1)}\n`], { type: "application/json" }));
    h("a", { href: url, download: `batch-${r.n}-proof.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- parts of the page

  const long = (...v) => h("dd", { class: "mono wrap", translate: "no" }, v);
  const note = (cls, title, ...text) => h("div", { class: `note ${cls} mb`, id: "proofVerdict", "data-state": cls }, h("div", {}, h("b", {}, title), " ", text));

  function banner() {
    const v = verdict(V.rows, V.settled);
    if (V.broken) return V.broken.contract ? note("bad", "This is not the contract that checks the vault's proofs.", h("span", { "data-both": "" }, "So nothing on this page can be relied on. Do not pay anything in until this is explained."), " ", h("span", { class: "small" }, V.broken.contract)) :
      note("warn", "Your browser could not run the check.", h("span", { class: "small" }, V.broken.other));
    if (!V.rows.length) return V.settled || V.error ? null : note("info", "No batch yet.", "The first one shows here as soon as it settles.");
    if (v.state === "bad") return note("bad", "Something is wrong with a batch.", h("span", { "data-both": "" }, "Open the red one to see what. Do not pay anything in until this is explained."));
    if (v.state === "wait") return note("info", "Your browser is checking.", `Batch #${V.rows.find((r) => r.state === "wait")?.n ?? V.settled}`);
    if (v.state === "none") return note("warn", "Not every batch could be checked.", "The grey ones came without something that the check needs. The page asks for it again.");
    return note("ok", "Every proof holds.", v.checked === 1 ? `Your browser checked batch #${v.to} itself.` : `Your browser checked ${v.checked} batches itself, #${v.from} to #${v.to}. Each one starts where the one before it ended.`);
  }

  const PILL = { ok: ["ok", "Proof holds"], bad: ["bad", "Wrong"], none: ["grey", "Cannot be checked"], wait: ["blue", "Checking…"] };
  const acct = () => (live() && S.account?.found ? S.account.index : null);

  function rowOf(r) {
    const g = r.c?.group, on = V.open === r.n, num = (k) => h("td", { class: "num wide" }, g ? String(g[k].length) : "–");
    const own = acct() !== null && mine(g, acct()).length > 0;
    const main = h("tr", { class: `batch-row ${on ? "on" : ""}`, "data-batch": r.n, "data-state": r.state, onclick: (e) => { if (!e.target.closest("button, a")) toggle(r.n); } },
      h("td", {}, h("button", { class: "btn-link", type: "button", id: `batch-${r.n}`, "aria-expanded": String(on), "aria-label": `Batch #${r.n}`, onclick: () => toggle(r.n) }, `#${r.n}`), own ? h("span", { class: "pill blue own" }, "Yours") : null),
      h("td", {}, g ? fmt.when(g.time) : "–"), num("traded"), num("deposits"), num("withdrawals"),
      h("td", { class: "says" }, h("span", { class: `pill ${PILL[r.state][0]}` }, PILL[r.state][1])));
    return on ? [main, h("tr", { class: "batch-more" }, h("td", { colspan: "6" }, more(r)))] : main;
  }
  const toggle = (n) => { V.open = V.open === n ? null : n; V.forged = null; draw(); };

  function more(r) {
    if (r.state === "wait") return h("p", { class: "muted" }, "Your browser has not come to this one yet.");
    if (r.why === "missing") return h("p", { class: "muted" }, "The server does not have this batch: ", h("span", { class: "small" }, r.b.missing));
    if (r.why === "noproof") return h("p", { class: "muted" }, "This batch was published without its proof, so your browser has nothing to check. The page asks for it again.");
    if (r.why === "unread") return h("p", { class: "muted" }, "What the server sent for this batch cannot be read: ", h("span", { class: "small" }, r.c.error));
    const g = r.c.group, s = r.says, f = V.forged?.n === r.n ? V.forged : null;
    const tick = (ok, yes, no) => (ok === null ? null : h("li", { class: ok ? "yes" : "no" }, ok ? yes : no));
    const prices = g ? g.marks.map((v, i) => [S.cfg.futures.find((m) => m.id === i + 1), v]).filter(([m, v]) => m && v !== "0" && live()) : [];
    const count = (name, k) => (g[k].length ? [h("dt", {}, name), h("dd", {}, String(g[k].length))] : null);
    const own = acct() !== null ? mine(g, acct()) : [];
    return h("div", { class: "batch-in" },
      h("ul", { class: "ticks" },
        tick(s.holds, "The proof holds: the contract accepts it.", `The contract refuses the proof: ${r.c.why}.`),
        tick(s.data, "The published data is what the proof is about.", "The proof is about other data than was published."),
        tick(s.here, "It is for this vault on this chain, and for no other.", "It is for another vault or another chain."),
        tick(s.follows, "It starts where the batch before it ended.", "It does not start where the batch before it ended."),
        tick(s.vault, "It ends with the root that the vault has now.", "It ends with another root than the vault has.")),
      h("dl", { class: "kv longs" }, h("dt", {}, "Checked in"), h("dd", {}, `${Math.max(1, Math.round(r.ms))} ms on this device`),
        g ? [count("Accounts changed by trading", "traded"), count("Accounts opened", "new"), count("Deposits", "deposits"), count("Withdrawals", "withdrawals"), count("Exits", "exits"),
          h("dt", {}, "Trading fees"), h("dd", {}, `${fmt.fromUnits(g.fees, S.cfg.assets.quote.decimals)} tUSD`),
          prices.map(([m, v]) => [h("dt", {}, `Signed price of ${m.symbol}`), h("dd", {}, `${contracts(m).price(v)} tUSD`)])] : null,
        own.length ? [h("dt", {}, "Your account in it"), h("dd", { id: "ownIn" }, own.map((x, i) => [i ? ", " : null, h("span", {}, x)]))] : null,
        h("dt", {}, "Root before"), long(r.b.input[0]), h("dt", {}, "Root after"), long(r.b.input[1])),
      h("div", { class: "row-btns start" }, s.holds ? h("button", { class: "btn", type: "button", id: "forge", onclick: () => forge(r) }, "Change one digit and check") : null,
        h("button", { class: "btn btn-ghost", type: "button", id: "saveProof", onclick: () => save(r) }, "Save this proof as a file")),
      f ? h("div", { class: `note ${f.holds ? "bad" : "ok"} mt`, id: "forged", "data-holds": String(f.holds) }, h("div", {},
        f.holds ? h("b", {}, "The contract accepted a false result. Its checks are worth nothing.") : [h("b", {}, "Refused, as it should be."), " ", "The last digit of the root after the batch was changed, as if somebody had other balances in mind. The same proof does not hold for it."],
        h("div", { class: "mono wrap small mt", translate: "no" }, r.b.input[1].slice(0, -1), h("mark", {}, f.digit === "0" ? "1" : "0")))) :
        s.holds && h("p", { class: "hint" }, "See for yourself that the check can say no: change one digit of the result and try the same proof."));
  }

  function listCard() {
    const first = V.rows[0]?.n;
    const busy = V.rows.some((r) => r.state === "wait");
    const timed = V.rows.filter((r) => r.ms), avg = timed.length ? Math.max(1, Math.round(timed.reduce((t, r) => t + r.ms, 0) / timed.length)) : 0;
    const words = V.rows.findLast((r) => r.b.proof)?.b, size = words ? 32 * [words.proof, words.commitments, words.commitmentPok].flat().filter(Boolean).length : 0;
    const v = verdict(V.rows, V.settled);
    const tile = (name, value, id) => h("div", { class: "proof-tile" }, h("div", { class: "small muted" }, name), h("div", { class: "figure", id }, value));
    return h("div", { class: "card", id: "proofList" }, h("h2", {}, live() ? "Batches as they settle" : "Recorded batches"),
      h("div", { class: "proof-tiles" }, tile("Checked by your browser", String(v.checked), "proofCount"), tile("Latest batch", V.settled ? `#${V.settled}` : "–"), tile("Time for one proof", avg ? `${avg} ms` : "–"), tile("Length of a proof", size ? `${size} bytes` : "–")),
      live() ? h("p", { class: "hint live-dot" }, "The next batch shows here by itself. Your browser checks it as soon as it is there.") : null,
      V.rows.length ? h("div", { class: "table-wrap" }, h("table", { id: "batches" },
        h("tr", {}, h("th", {}, "Batch"), h("th", {}, "Made"), h("th", { class: "num wide" }, "Accounts traded"), h("th", { class: "num wide" }, "Deposits"), h("th", { class: "num wide" }, "Withdrawals"), h("th", {}, "Your browser says")),
        [...V.rows].reverse().map(rowOf))) : h("div", { class: "empty" }, "No batch yet."),
      h("div", { class: "row-btns start mt" }, h("button", { class: "btn btn-ghost", type: "button", id: "checkAgain", disabled: busy || !V.rows.length ? true : null, onclick: again }, "Check all of them again"),
        live() && first > 1 ? h("button", { class: "btn btn-ghost", type: "button", id: "checkOlder", disabled: busy ? true : null, onclick: older }, "Check older ones, too") : null));
  }

  const SETUP = {
    alone: "One party made the key of these proofs. That is good for tests and not for real money: whoever made it could have kept what false proofs are made with.",
    many: "Many parties made the key of these proofs together. False proofs would need all of them to have worked together.",
    practice: "The key of these proofs comes from a practice in which one party played all the others. That is good for tests and not for real money.",
    unknown: "This server does not say how the key of these proofs was made. Do not take it for safe.",
  };

  const meansCard = () => h("div", { class: "card", id: "proofMeans" }, h("h2", {}, "What this shows"),
    h("p", { class: "muted" }, "A batch is a group of trades, deposits and withdrawals that the vault takes in one step. It comes with a proof, a short piece of mathematics that cannot be made if a single rule was broken. The vault asks a contract whether it holds. Your browser runs the same contract, digit for digit, on its own."),
    h("ul", { class: "muted small" }, [
      "No balance came out of nothing, and nobody's money went to somebody else outside the rules.",
      "Every order and every withdrawal in the batch had the signature of the account's trading key. Only an exit that the owner's wallet asked the vault for, and the forced closing of futures positions under the rules, need none.",
      "The batches form a chain without a gap. Who changes one of them breaks all that follow."].map((t) => h("li", {}, t))),
    h("h3", {}, "What it does not show"),
    h("ul", { class: "muted small" }, [
      "The single trades. The published data says what each account has afterwards, and which accounts changed.",
      "That every order reached the book, or in which order. The operator could leave one out.",
      "That the rules and programs have no mistakes."].map((t) => h("li", {}, t)), h("li", { id: "keyMade", "data-setup": facts().setup }, SETUP[facts().setup] || SETUP.unknown)),
    h("p", { class: "hint" }, "Is the money really there? That is another question. ", h("a", { href: "#/check" }, "Check it yourself")));

  function aloneCard() {
    const last = [...V.rows].reverse().find((r) => r.state === "ok"), t = V.prog?.trace;
    const line = (text, path, answer) => {
      const cmd = `curl "${NODE}/${path}"`;
      return [h("p", { class: "small step-by" }, text), h("pre", { class: "cli", translate: "no" }, cmd),
        h("button", { class: "btn-link small", type: "button", onclick: () => navigator.clipboard.writeText(cmd).then(() => toast("Command copied.", "ok"), () => toast("Mark the command and copy it.", "bad")) }, "Copy"),
        h("p", { class: "hint mb" }, "The answer has to contain: ", h("code", { translate: "no" }, answer))];
    };
    return h("div", { class: "card", id: "proofAlone" }, h("h2", {}, "Without trusting this page"),
      h("p", { class: "muted" }, "On a real exchange, the batches, the contract and the page itself would come from its own server. With a Zycord node on their own computer, customers could ask the chain whether they are the true ones."),
      !live() ? h("p", { class: "hint" }, "There is no chain here to ask. On a real vault, this part lists the commands, with the answers they have to give.") : !t || !last ? h("p", { class: "hint" }, "The commands show here after the first check.") : [
        h("p", { class: "muted" }, "Take the vault's address from your wallet's record of your deposit, not from here. Your browser worked out the answers itself."),
        line("The fingerprint of the vault's program. Your browser found in this program which contract it asks about proofs:", `code?addr=${S.cfg.vault}`, t.vault),
        line("The fingerprint of that contract. It is the one your browser ran:", `code?addr=${facts().verifier}`, t.verifier),
        line(`The vault's root, which has to be the result of the latest batch. This is the one of batch #${last.n}. If the vault has a newer batch by now, look here again:`, `storage?addr=${S.cfg.vault}&key=${ROOT}`, BigInt(last.b.input[1]).toString())]);
  }

  function view() {
    if (!facts()) return h("div", { class: "note info" }, "This server has no proofs to show.");
    const head = [h("h1", {}, "Live proofs"),
      h("p", { class: "lead" }, "An exchange built this way would not ask you to believe that it keeps to its rules. Each group of trades comes with a mathematical proof, and your own browser checks it here."),
      V.error ? h("div", { class: "note bad mb" }, `This could not be read just now: ${V.error}`) : null];
    if (!live()) head.push(h("div", { class: "note info mb", id: "recorded" }, h("div", {}, h("b", {}, "Real proofs, but not of your trades."), " ",
      V.recording ? `They were recorded on ${fmt.when(Date.parse(`${V.recording.made}T12:00:00Z`) / 1000).split(",")[0]}, from test runs of the exchange with made-up accounts.` : null, " ",
      "What you trade here is not proven: a proof takes a strong computer about half a minute, and this test version makes none.")));
    if (!V.rows.length && !V.settled && !V.error && !V.broken) return h("div", {}, head, h("div", { class: "loading" }, "Reading the batches…"));
    return h("div", { id: "proofs" }, head, banner(), listCard(), h("div", { class: "grid g2 mt" }, meansCard(), aloneCard()));
  }

  return { view, refresh };
}

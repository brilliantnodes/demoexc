// "Tax records" (specs/tax-records.md): everything that an account did in a period, with the proofs, for an accountant or a
// tax authority. Whoever is given the proof file checks it on the same page, without an account.
import * as fmt from "./format.js";
import { dateText, period } from "./report.js";
import { checkRecords } from "./signer.js";
import { compare, gather, nameOf, readFile, sheets, words } from "./taxfile.js";
import { workbook } from "./xlsx.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function taxPage({ h, S, api, draw, toast, live }) {
  const now = new Date(), y = now.getFullYear();
  const V = { from: dateText(new Date(y, 0, 1)), to: dateText(now), busy: "", done: 0, of: 0, mine: null, given: null };

  function save(content, type, name) {
    const url = URL.createObjectURL(new Blob([content], { type })), a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    toast("The file is in your downloads.", "ok");
  }

  // run does one long piece of work at a time and shows how far it is.
  async function run(what, work) {
    if (V.busy) return;
    Object.assign(V, { busy: what, done: 0, of: 0, [what]: null });
    draw();
    let shown = 0;
    const step = (of) => (done) => { V.done = done; V.of = of; if (Date.now() - shown > 300) { shown = Date.now(); draw(); } };
    try { V[what] = await work(step); } catch (e) { V[what] = { error: e.message, told: e.told }; }
    V.busy = "";
    draw();
  }

  const check = (file, step) => checkRecords(file, S.cfg.chainId, S.cfg.vault, step(file.batches.length));

  function make() {
    const when = period(V.from, V.to), box = S.box, days = [V.from, V.to];
    if (!when) { toast("Choose a start date and an end date, the start first.", "bad"); return; }
    run("mine", async (step) => {
      const file = await gather({ api, cfg: S.cfg, x: box.x, y: box.y, ...when, progress: step(0) });
      return { x: box.x, file, days, st: await check(file, step) };
    });
  }

  function take(given) {
    if (!given) return;
    run("given", async (step) => {
      const file = readFile(await given.text(), S.cfg);
      let st = await check(file, step), asked;
      try { asked = await compare({ api, file, statement: st }); } catch (e) { asked = { batches: "unknown", trades: "unknown", why: e.message, wrong: [], known: new Map() }; }
      if (asked.trades === "differ") st = await check({ ...file, trades: [] }, step); // then what the batches show alone
      return { name: given.name, file, st, asked, days: [st.from, st.to].map((t) => dateText(new Date(t * 1000))) };
    });
  }

  // ---- parts of the page

  const note = (cls, id, title, ...text) => h("div", { class: `note ${cls} mb`, id }, h("div", {}, h("b", {}, title), " ", text));
  const list = (...items) => h("ul", { class: "muted small" }, items.filter(Boolean).map((t) => h("li", {}, t)));
  const waiting = (what) => (V.busy === what ? h("p", { class: "muted", id: "taxBusy", role: "status" }, V.of ? `Checking batch ${V.done} of ${V.of}…` : V.done ? `${V.done} batches read…` : "Reading…") : null);

  // figures are what a file comes to. hide: whether "Hide my balances" counts, which it does for one's own.
  function figures(st, hide) {
    const w = words(st, S.cfg), veil = (t) => (hide ? S.veil(t) : t), q = w.quote, D = w.dollars;
    const usd = (v) => veil(`${v < 0n ? "−" : ""}${fmt.fromUnits(v < 0n ? -v : v, q.decimals)}`);
    const row = (name, v, cls = "") => [h("dt", { class: cls }, name), h("dd", { class: cls }, usd(v))];
    const rough = w.trades.filter((t) => !t.exact).length;
    return [
      h("div", { class: "grid g2" },
        h("div", {}, h("h3", {}, `${q.symbol} in the account`), h("dl", { class: "kv sums", "data-dollars": "" },
          row("At the start", D.open, "total"), row("Deposits", D.deposits), row("Withdrawals", D.paid), row("Coins bought and sold", D.spot), row("Futures: change in price", D.futures), row("Funding payments", D.funding), row("Fees", D.fees),
          D.rest ? row("Other", D.rest) : null, row("At the end", D.close, "total"))),
        h("div", {}, h("h3", {}, "What is in the files"), h("dl", { class: "kv sums" },
          h("dt", {}, "Trades"), h("dd", { "data-trades": "" }, String(w.trades.length)), h("dt", {}, "Funding payments"), h("dd", {}, String(w.funding.length)), h("dt", {}, "Deposits and withdrawals"), h("dd", {}, String(w.moves.length)),
          h("dt", {}, "Futures open at the end"), h("dd", {}, String(w.open.length)), h("dt", {}, "Batches with proofs"), h("dd", {}, String(st.settled.length))))),
      h("div", { class: "table-wrap mt" }, h("table", {}, h("tr", {}, h("th", {}, "Coin"), ["At the start", "Deposits", "Bought", "Sold", "Withdrawals", "At the end"].map((t) => h("th", { class: "num" }, t))),
        w.holdings.map((x) => h("tr", {}, h("td", { translate: "no" }, x.coin.symbol), ["open", "deposits", "bought", "sold", "paid", "close"].map((k) => h("td", { class: "num" }, veil(fmt.fromUnits(x[k], x.coin.decimals)))))))),
      rough ? h("p", { class: "note warn mt" }, `For ${rough} of the trades there is no record of the exchange that adds up. The files show what the batch did in all, and mark these trades "Worked out".`) : null];
  }

  const buttons = (r, own) => h("div", { class: "row-btns mt" },
    h("button", { class: "btn", type: "button", id: own ? "taxExcel" : "givenExcel", onclick: () => save(workbook(sheets({ st: r.st, cfg: S.cfg, file: r.file, asked: r.asked })), XLSX, nameOf("xlsx", r.st.account, ...r.days)) }, "Download for Excel"),
    own ? h("button", { class: "btn btn-ghost", type: "button", id: "taxProofs", onclick: () => save(JSON.stringify(r.file), "application/json", nameOf("json", r.st.account, ...r.days)) }, "Download the proof file") : null);

  const result = () => (V.mine && (V.mine.error || V.mine.x === S.box?.x) ? V.mine : null);

  function makeCard() {
    const r = result(), last = y - 1, month = now.getMonth();
    const quick = [["This year", new Date(y, 0, 1), now], ["Last year", new Date(last, 0, 1), new Date(last, 11, 31)], ["Last month", new Date(y, month - 1, 1), new Date(y, month, 0)]];
    const date = (id, label) => h("label", { class: "field" }, h("span", { "data-say": id === "to" ? "To this date" : "From this date" }, label), h("input", { type: "date", id: `tax-${id}`, value: V[id], max: dateText(new Date()), onchange: (e) => { V[id] = e.target.value; } }));
    const done = () => (r.error ? h("div", { class: "note bad mt", id: "taxResult", "data-state": "error" }, r.error) : h("div", { class: "mt", id: "taxResult", "data-state": "ok" },
      note("ok", "taxChecked", "Ready and checked.", `Your browser followed your account from batch to batch up to ${fmt.when(r.st.upto)} (${r.st.touched} in all). Each leads to the next, to the last unit.`),
      r.st.upto < r.st.to ? h("p", { class: "hint" }, "The period is not over yet. Make the files again when it is.") : null,
      figures(r.st, true), buttons(r, true),
      h("p", { class: "hint" }, "Give both files to your accountant. The Excel file is for reading and adding up, the proof file is for checking that it is true."),
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, "Whoever has these files sees everything your account did in the period, and can look up what it does later. Send them only to people you trust with that."))));
    return h("div", { class: "card", id: "taxMake" }, h("h2", {}, "1. Make your records"),
      h("p", { class: "muted" }, "Choose a period. You get one file for Excel and one with the proofs. You do not need your passcode for it."),
      !S.cfg.records ? h("div", { class: "note info" }, "This server does not keep what is needed for records with proofs. The Excel file on the ", h("a", { href: "#/wallet/download" }, "Wallet"), " page has your trades, deposits and withdrawals without them.") :
        !S.box ? h("p", { class: "hint" }, h("a", { href: "#/start" }, "Create a trading key"), " first, and an account with it.") : [
          h("div", { class: "dl-row" }, date("from", "From"), date("to", "To"), h("button", { class: "btn", type: "button", id: "taxGo", disabled: V.busy ? true : null, onclick: make }, V.busy === "mine" ? "Preparing…" : "Prepare")),
          h("div", { class: "row-btns dl-quick" }, quick.map(([label, a, b]) => h("button", { class: "btn-link small", type: "button", onclick: () => { V.from = dateText(a); V.to = dateText(b); draw(); } }, label))),
          waiting("mine"), r ? done() : null]);
  }

  const bad = (r) => ["differ", "lacks"].includes(r.asked.batches);

  function verdicts(r) {
    const a = r.asked;
    return [note("ok", "givenChecked", "The file fits together.", `This browser followed account #${r.st.account} from batch to batch (${r.st.touched} in all), from ${fmt.when(r.st.from)} to ${fmt.when(r.st.upto)}. Each leads to the next, to the last unit.`),
      a.batches === "same" ? note("ok", "givenBatches", "It is complete, and its batches are the vault's.", live() ? "The exchange's server has the same ones, and no others with this account. To ask the chain instead of the exchange, see part 3." : "The test version has the same ones, and no others with this account.") :
        a.batches === "lacks" ? h("div", { class: "note bad mb", id: "givenBatches" }, h("div", { "data-both": "" }, h("b", {}, "Something was left out of this file."), " ", `Batch ${a.wrong[0]} has entries of this account and is not in it.`)) :
        a.batches === "differ" ? h("div", { class: "note bad mb", id: "givenBatches" }, h("div", { "data-both": "" }, h("b", {}, "Do not rely on this file."), " ", `The exchange's server does not have batch ${a.wrong[0]} as the file has it. Either the file was made up, or it is of another vault.`)) :
          note("warn", "givenBatches", "It is not known yet whether its batches are the vault's.", a.why),
      a.batches !== "same" ? null : a.trades === "same" ? note("ok", "givenTrades", "Its trades are those in the exchange's record.", "Prices, fees and gains are the same there.") :
        a.trades === "part" ? note("warn", "givenTrades", "Only a part of its trades could be compared.", `The exchange's record begins on ${fmt.when(a.since)}. From then on they are the same.`) :
          a.trades === "differ" ? note("bad", "givenTrades", "Its trades are not those in the exchange's record.", "The balances are right, but somebody may have changed the prices, fees and gains. They are left out below, and the trades are worked out from the batches.") : null];
  }

  function givenCard() {
    const r = V.given;
    const pick = h("input", { type: "file", id: "taxFile", accept: ".json,application/json", disabled: V.busy ? true : null, onchange: (e) => take(e.target.files[0]) });
    return h("div", { class: "card mt", id: "taxCheck" }, h("h2", {}, "2. Check a file that somebody gave you"),
      h("p", { class: "muted" }, "On a real exchange, accountants and tax authorities could check a file here without an account. In this demo everything stays in your browser, and a file can only be checked until you reload the page."),
      h("label", { class: "field" }, h("span", {}, "Proof file (.json)"), pick), waiting("given"),
      !r ? null : r.error ? h("div", { class: "note bad mt", id: "givenResult", "data-state": "error" }, h("div", {}, r.told ? null : [h("b", {}, "This file does not hold."), " "], r.error[0].toUpperCase() + r.error.slice(1))) :
        h("div", { class: "mt", id: "givenResult", "data-state": bad(r) ? "bad" : "ok" }, h("p", { class: "muted small", translate: "no" }, r.name), verdicts(r), bad(r) ? null : [figures(r.st, false), buttons(r, false),
          h("p", { class: "hint" }, "Make the Excel file here, from the checked file, rather than rely on one that came with it.")]));
  }

  const limits = () => h("div", { class: "grid g2 mt" },
    h("div", { class: "card" }, h("h2", {}, "What this shows"), list(
      "What the account had at the start and at the end, and every deposit, withdrawal, trade and funding payment in between.",
      "That nothing was changed or left out: each batch leads to the next, to the last unit. Only entries that cancel each other out exactly would leave no trace, so part 2 also asks which batches had the account.",
      "Each batch was accepted by the vault only with a mathematical proof that it follows the rules.")),
    h("div", { class: "card" }, h("h2", {}, "What it does not show"), list(
      "What tax is due. Countries have different rules, so this is a complete record and not a tax calculation.",
      "Whose account it is, or whether the same person has others. Each account has files of its own.",
      "What deposited coins once cost. The Excel file has an empty column for that.",
      "How a batch's cost divides into price, fee and gain. That is the exchange's own record. It has to add up to the proven change to the last unit.",
      S.cfg.vaults ? "Money in shared vaults. It is outside the account while it is there." : null)));

  function aloneCard() {
    const cmd = `bnescape records --params PARAMS.json --node http://127.0.0.1:9420 --vault ${S.cfg.vault} --file FILE.json`;
    return h("div", { class: "card mt", id: "taxAlone" }, h("h2", {}, "3. Without trusting the exchange"),
      h("p", { class: "muted" }, "Part 2 asks the exchange's own server whether the vault has these batches. With a Zycord node on your own computer you can ask the chain instead."),
      !live() ? h("p", { class: "hint" }, "There is no chain here to ask. On a real vault, this part has the command.") : [
        h("p", { class: "small" }, "The program bnescape belongs to the exchange's source code. PARAMS.json stands for the file with the network's settings, FILE.json for the proof file:"),
        h("pre", { class: "cli", translate: "no" }, cmd),
        h("button", { class: "btn-link small", type: "button", onclick: () => navigator.clipboard.writeText(cmd).then(() => toast("Command copied.", "ok"), () => toast("Mark the command and copy it.", "bad")) }, "Copy")]);
  }

  function view() {
    return h("div", { class: "tax" }, h("h1", {}, "Tax records"),
      h("p", { class: "lead" }, "Everything your account did in a period, with proofs, for your accountant or a tax authority."),
      live() ? null : h("div", { class: "note info mb" }, "The money, the chain and the proofs are made up here, so these files are only for trying it out. The check of the files is the real one."),
      makeCard(), givenCard(), aloneCard(), limits());
  }

  return { view };
}

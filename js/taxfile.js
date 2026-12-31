// An account's records with their proofs (specs/tax-records.md): putting the file together from the server's parts, asking
// about somebody else's file, and the Excel workbook of what the check of a file came to. The check itself is in the
// WebAssembly signer (internal/ledger), so that the browser and the program for a node of one's own do the same.
import * as fmt from "./format.js";
import { mainOf, placeOf } from "./isolated.js";
import { trade, units } from "./report.js";
import { count, head, num, time, utc } from "./xlsx.js";

export const FORMAT = "zycord-account-records/1";
export const MOST = 10_000; // batches in one file, about 50 MB

// Problem is something the reader can be told as it is.
class Problem extends Error { told = true; }

const reading = (r) => new Problem(r.state === "reading" ? `The server has read ${r.read} of ${r.newest} batches. Try again when it has read them all.` : `The server has no records to give right now. ${r.why || ""}`.trim());

// tradesOf reads the operator's record of trades from time from to time to.
async function tradesOf(api, { x, y, from, to }) {
  const out = [];
  for (let at = from, since = 0; ;) {
    const p = await api(`api/trades?x=${x}&y=${y}&from=${at}&to=${to}`);
    since = p.since;
    out.push(...p.trades);
    if (!p.more) return { trades: out, since };
    at = p.trades.at(-1).time + 1;
  }
}

// gather makes the file for the trading key { x, y } from time from to time to. progress(n) hears how many batches are here.
export async function gather({ api, cfg, x, y, from, to, progress = () => {} }) {
  const f = { format: FORMAT, source: "", chain: String(cfg.chainId), vault: cfg.vault, account: 0, x, y, from, to, start: [], batches: [], end: null };
  for (let after = 0; !f.end;) {
    const r = await api(`api/records?x=${x}&y=${y}&from=${from}&to=${to}${after ? `&after=${after}` : ""}`);
    if (r.state !== "same") throw reading(r);
    if (!r.found) throw new Problem("No batch had your account by the end of this period. Choose a later one, or try again after the next batch.");
    if (!after) Object.assign(f, { source: r.source, account: r.account, start: r.start, before: r.before });
    f.batches.push(...r.batches);
    if (r.end) Object.assign(f, { end: r.end, last: r.last });
    else if (!r.batches.length) throw new Problem("The server's answer is not complete. Try again.");
    else after = r.batches.at(-1).batch;
    progress(f.batches.length);
    if (f.batches.length > MOST) throw new Problem("There is too much in this period for one file. Choose a shorter one.");
  }
  const t = await tradesOf(api, f);
  // A batch that came while the parts were on their way is in the next file.
  return { ...f, trades: t.trades.filter((v) => !f.end.after || v.batch <= f.end.batch), since: t.since };
}

const pick = (o, names) => Object.fromEntries(names.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

const line = (t, account) => [t.time, t.batch, t.market, t.buy ? 1 : 0, t.qty, t.quote, t.fee, t.closed || 0, t.opened || 0, t.gain || 0, t.kind || "", t.acct || account].join(" ");

// compare asks the exchange's server about a file that somebody was given. batches: "same", "differ", "lacks" when batches
// that touched the account are not in it, or "unknown" when the server cannot tell (why). wrong: those that differ or lack.
// trades: "same", "part" when the exchange's own list begins only at since, "differ", or "unknown". known has the server's
// block of each batch. What the file says about itself, such as since when it has trades, counts for nothing here.
export async function compare({ api, file, statement }) {
  const known = new Map(), out = { batches: "same", trades: "unknown", since: 0, why: "", wrong: [], known };
  for (let i = 0; i < statement.settled.length; i += 100) {
    const part = statement.settled.slice(i, i + 100);
    const r = await api(`api/records/known?batches=${part.map((s) => s.batch).join(",")}`);
    if (r.state !== "same") return { ...out, batches: "unknown", why: reading(r).message };
    for (const k of r.known) known.set(k.batch, k);
  }
  out.wrong = statement.settled.filter((s) => { const k = known.get(s.batch); return !k || k.commitment !== s.commitment || k.old !== s.old || k.new !== s.new; }).map((s) => s.batch);
  if (out.wrong.length) return { ...out, batches: "differ" };
  // Entries that cancel each other out leave no trace in the rest of the file, so ask which batches had the account.
  const r = await api(`api/records/between?account=${statement.account}&first=${statement.has[0]}&last=${statement.newest}`), has = new Set(statement.has);
  if (r.state !== "same") return { ...out, batches: "unknown", why: reading(r).message };
  out.wrong = r.batches.filter((n) => !has.has(n));
  if (out.wrong.length) return { ...out, batches: "lacks" };
  // The file's own list, against the operator's as far back as that goes.
  const own = await tradesOf(api, file), theirs = file.trades || [], last = file.end.after ? file.end.batch : Infinity;
  const of = (list) => list.filter((t) => t.time >= own.since && t.batch <= last).map((t) => line(t, file.account)).sort().join("\n");
  out.trades = of(own.trades) !== of(theirs) ? "differ" : theirs.some((t) => t.time < own.since) ? "part" : "same";
  return { ...out, since: own.since };
}

const FILE = ["format", "source", "chain", "vault", "account", "x", "y", "from", "to", "start", "batches", "end", "before", "last", "trades", "since"];
const TRADE = ["time", "batch", "market", "buy", "qty", "quote", "fee", "closed", "opened", "gain", "kind", "acct"];

// readFile takes the text of a file that somebody was given. Only the names above are kept: the check reads "Gain" as
// "gain", so a file with both could show one to the check and the other to compare.
export function readFile(text, cfg) {
  let f = null;
  try { f = JSON.parse(text); } catch { /* below */ }
  if (f?.format !== FORMAT || !Array.isArray(f.batches) || !f.end) throw new Problem("This is not a proof file of this exchange. A proof file ends in .json, not in .xlsx.");
  if (String(f.vault).toLowerCase() !== cfg.vault.toLowerCase() || String(f.chain) !== String(cfg.chainId)) throw new Problem("This file is about another exchange or another version of this one. Open that one's page to check it.");
  return { ...pick(f, FILE), trades: (Array.isArray(f.trades) ? f.trades : []).map((t) => pick(t, TRADE)) };
}

// words are the statement's figures as the page and the workbook name them.
export function words(st, cfg) {
  const markets = cfg.futures || [], coins = cfg.coins || [], { base, quote } = cfg.assets;
  const unit = (m) => units(m, cfg.assets, markets, coins);
  const coinOf = (asset) => (asset === 0 ? base : asset === 1 ? quote : { symbol: unit(asset - 1).sym || `coin ${asset - 1}`, decimals: unit(asset - 1).dec });
  const at = (r) => (r.acct && placeOf(r.acct) ? "isolated" : "");
  const rows = (...kinds) => st.rows.filter((r) => kinds.includes(r.kind));
  const trades = rows("trade", "net").map((r) => {
    const t = trade({ time: r.time, batch: r.batch, market: r.market || 0, buy: r.buy, qty: BigInt(r.qty), quote: BigInt(r.quote), fee: BigInt(r.fee), closed: BigInt(r.closed), opened: BigInt(r.opened), gain: BigInt(r.gain), kind: r.why, acct: r.acct }, cfg.assets, markets, coins);
    return r.kind === "trade" ? { ...t, exact: true } : { ...t, exact: false, apart: !!r.apart, fee: null, gain: null, side: r.buy ? "Bought" : "Sold", kind: "" };
  });
  return {
    quote, unit, coinOf, trades,
    funding: rows("funding").map((r) => ({ at: r.time, batch: r.batch, market: unit(r.market).name, sym: unit(r.market).sym, dec: unit(r.market).dec, pos: BigInt(r.pos), amount: -BigInt(r.amount), isolated: at(r) })),
    moves: rows("deposit", "withdrawal", "exit").map((r) => ({ at: r.time, batch: r.batch, kind: r.kind, coin: coinOf(r.asset || 0), amount: BigInt(r.amount), isolated: at(r) })),
    other: rows("in", "out", "rest").map((r) => ({ at: r.time, batch: r.batch, kind: r.kind, amount: BigInt(r.amount), isolated: at(r) })),
    dollars: Object.fromEntries(Object.entries(st.dollars).map(([k, v]) => [k, BigInt(v)])),
    holdings: st.holdings.map((x) => ({ coin: coinOf(x.asset), ...Object.fromEntries(["open", "deposits", "bought", "sold", "paid", "close"].map((k) => [k, BigInt(x[k])])) }))
      .filter((x) => x.coin === base || ["open", "deposits", "bought", "close"].some((k) => x[k])),
    open: st.open.map((p) => { const u = unit(p.market), pos = BigInt(p.pos); return { market: u.name, sym: u.sym, dec: u.dec, long: pos > 0n, size: pos < 0n ? -pos : pos, price: BigInt(p.price) * u.per, mark: BigInt(p.mark) * u.per, coming: BigInt(p.coming), isolated: at(p) }; }),
    // A signed price is of one lot. The market of a coin, or one that is there for ZCD's price, gives that coin's.
    prices: (list) => list.map((p) => {
      const u = unit(p.market), zcd = cfg.stopBy?.[0];
      if (p.market === zcd?.id) return { name: base.symbol, price: BigInt(p.price) * 10n ** BigInt(zcd.amountDecimals) };
      return u.sym ? { name: u.name, price: BigInt(p.price) * u.per } : null;
    }).filter(Boolean),
  };
}

const plain = (v, dec) => num(fmt.fromUnits(v, dec, 0).replace(/,/g, ""));
const day = (unix) => new Date(unix * 1000).toISOString().replace("T", " ").slice(0, 19);
const here = (unix) => day(unix - new Date(unix * 1000).getTimezoneOffset() * 60);
const OF = { period: "In the period", before: "The last one before the period: what the account had at the start", after: "Shows that nothing is missing at the end", price: "For the prices" };

// sheets is the workbook for an accountant. The words in it are English in every language of the page. asked is what
// compare() said, null for a file that this page has just made.
export function sheets({ st, cfg, file, asked = null, zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "this computer" }) {
  const w = words(st, cfg), q = w.quote.symbol, d = w.quote.decimals, usd = (v) => plain(v, d), when = (r) => [utc(r.at), time(r.at)];
  const TIMES = ["Time (UTC)", `Time (this computer, ${zone})`], pocket = (name, r) => (r.isolated ? `${name}, isolated` : name);
  const table = (name, widths, notes, titles, rows, none) => ({ name, widths, freeze: notes.length + 2, rows: [...notes.map((n) => [n]), [], titles.map(head), ...(rows.length ? rows : [[none]])] });
  const sum = (list, of) => list.reduce((t, x) => t + (of(x) ?? 0n), 0n), rough = w.trades.some((t) => !t.exact);
  const checked = !asked ? ["The browser that made this file checked it against the batches that the exchange's server gave. Whoever has the proof file can check it again."] :
    asked.batches !== "same" ? ["The proof file was checked in itself. Nobody has confirmed yet that its batches are the vault's, and that its trades are those in the exchange's record."] :
      ["The proof file was checked. The exchange's server confirmed that its batches are the vault's and that none of the account's is missing.",
        { same: "Its trades are those in the exchange's record.", part: `Its trades since ${day(asked.since || 0)} UTC are those in the exchange's record. That begins then, so nobody has confirmed the earlier ones.`,
          differ: "Its list of trades was not that of the exchange, so it was not used. The trades here are worked out from the batches." }[asked.trades] || "Nobody has confirmed yet that its trades are those in the exchange's record."];
  const D = w.dollars, S = [];

  S.push({ name: "Read first", widths: [28, 110], rows: [
    [head(cfg.mode === "sandbox" ? "Zycord software demo, made-up tokens and prices, not an exchange" : "Zycord exchange: records of one account")], [],
    ["Account", count(st.account)], ["Its public trading key", `${file.x} ${file.y}`], ["Vault", file.vault], ["Chain", String(file.chain)],
    ["Period (UTC)", `${day(st.from)} to ${day(st.to)}`], ...(zone === "UTC" ? [] : [[`Period (${zone})`, `${here(st.from)} to ${here(st.to)}`]]), ["Complete up to (UTC)", utc(st.upto)],
    ["Account opened (UTC)", st.opened ? utc(st.opened) : "Before this period"], [],
    [head("What this is")],
    ["", "Everything that happened in this account in the period: trades, funding payments, deposits, withdrawals, and what it had at the start and at the end."],
    ["", "It is a record, not a tax calculation. Which of it is taxed, and how, depends on the country. Gains are worked out as below; a country may want another way."],
    ...checked.map((t) => ["", t]), [],
    [head("What the proofs show")],
    ["", "Every batch of trades is accepted by the vault's contract on the Zycord chain only with a mathematical proof. The sheet \"Proofs\" lists the batches that touched this account."],
    ["", "Balances, deposits, withdrawals, funding payments, and what the trades of each batch changed and cost in all, follow from those batches. Each one leads to the next, so one that is changed or missing gives another result."],
    ["", "Only entries that cancel each other out to the last unit could be missing without that, such as a deposit and then a loss of as much. So a check also asks the exchange's server, or a Zycord node, which batches touched the account."], [],
    [head("What they do not show")],
    ["", "Whose account it is, and whether the same person has more accounts, here or elsewhere."],
    ["", "How the cost of a batch divides into price and fee, and the gain of each trade. That is the exchange's own record. It adds up to the proven change to the last unit."],
    ["", "Money in shared vaults, and what happened to coins before they came here or after they left."],
    ...(rough ? [["", "For some batches the exchange's record is missing or does not add up. Their trades are worked out from the batch: marked \"Worked out\", with the fee inside the value."]] : []), [],
    [head("How to read it")],
    ["", `All amounts of money are in ${q}. The time of an entry is its batch's.`],
    ["", "Gain or loss: against the average price of what was bought here, after the fees of buying and selling. Coins that were deposited have no purchase price here, so selling them shows none. The sheet \"Deposits and withdrawals\" has an empty column for what they cost you."],
    ["", "Futures: \"Gain or loss\" is without funding, which has a sheet of its own."],
    ["", "Isolated: a position with money of its own, kept in a part of the same account."],
  ] });

  const parts = [["At the start", D.open], ["Deposits", D.deposits], ["Withdrawals", D.paid], ["Coins bought and sold", D.spot], ["Futures: change in price", D.futures], ["Funding payments", D.funding], ["Fees", D.fees],
    ...(D.rest ? [[rough ? "Other, and trades that could not be divided" : "Other", D.rest]] : []), ["At the end", D.close]];
  const prices = (title, list) => (list.length ? [[], [head(title), head(`Price (${q})`)], ...list.map((p) => [p.name, usd(p.price)])] : []);
  S.push({ name: "Summary", widths: [44, 20, 20, 20, 20, 20, 24], rows: [
    [head(`Dollars (${q})`), head("Amount")], ...parts.map(([k, v]) => [k, usd(v)]), [],
    ["Coin", "At the start", "Deposits", "Bought", "Sold", "Withdrawals", "At the end"].map(head),
    ...w.holdings.map((x) => [x.coin.symbol, ...["open", "deposits", "bought", "sold", "paid", "close"].map((k) => plain(x[k], x.coin.decimals))]), [],
    ["Futures open at the end", "Direction", "Amount", "Coin", `Price then (${q})`, `Counted up to price (${q})`, `Not yet in the balance (${q})`].map(head),
    ...(w.open.length ? w.open.map((p) => [pocket(p.market, p), p.long ? "Long" : "Short", plain(p.size, p.dec), p.sym, p.price ? usd(p.price) : null, usd(p.mark), p.price ? usd(p.coming) : null]) : [["None"]]), [],
    [head("Gain or loss of closed trades, after fees"), usd(sum(w.trades, (t) => t.gain))], ...(rough ? [["Without the trades that are worked out"]] : []),
    ...prices("Signed prices before the period", w.prices(st.pricesBefore)), ...prices(`Signed prices at the end${st.endPrice ? `, ${day(st.endPrice)} UTC` : ""}`, w.prices(st.prices)),
  ] });

  S.push(table("Trades", [20, 20, 24, 24, 16, 8, 16, 18, 14, 18, 18, 20, 40, 10, 14], ["Trades of one batch in the same market are one line, at their average price."],
    [...TIMES, "Market", "What", "Amount", "Coin", `Price (${q})`, `Value (${q})`, `Fee (${q})`, "Amount closed", `Average entry (${q})`, `Gain or loss (${q})`, "Reason", "Batch", "Record"],
    w.trades.length ? [...w.trades.map((t) => [...when(t), pocket(t.market, t), t.side, plain(t.qty, t.dec), t.sym, t.apart ? null : usd(t.price), t.apart ? null : usd(t.value), t.fee === null ? null : usd(t.fee),
      t.gain === null ? null : plain(t.closed, t.dec), t.gain === null ? null : usd(t.entry), t.gain === null ? null : usd(t.gain), t.kind, count(t.batch), t.exact ? "Adds up" : "Worked out"]),
    [head("Total"), null, null, null, null, null, null, null, usd(sum(w.trades, (t) => t.fee)), null, null, usd(sum(w.trades, (t) => t.gain))]] : [], "No trades in this period."));

  S.push(table("Funding", [20, 20, 24, 12, 16, 8, 22, 10], ["What longs and shorts of futures pay each other. Above zero the account received it, below zero it paid.", "The position is as it was before the batch. A payment counts since the batch that last touched the position."],
    [...TIMES, "Market", "Direction", "Position", "Coin", `Received or paid (${q})`, "Batch"],
    w.funding.length ? [...w.funding.map((r) => [...when(r), pocket(r.market, r), r.pos > 0n ? "Long" : "Short", plain(r.pos < 0n ? -r.pos : r.pos, r.dec), r.sym, usd(r.amount), count(r.batch)]),
      [head("Total"), null, null, null, null, null, usd(sum(w.funding, (r) => r.amount))]] : [], "No funding payments in this period."));

  S.push(table("Deposits and withdrawals", [20, 20, 14, 18, 8, 10, 34, 40], ["When the batch counted it in the account. The wallet's own transfer can be earlier for a deposit and later for a withdrawal."],
    [...TIMES, "Type", "Amount", "Coin", "Batch", "What it cost you, if you know", "Your note"],
    w.moves.map((r) => [...when(r), { deposit: "Deposit", exit: "Exit" }[r.kind] || "Withdrawal", plain(r.kind === "deposit" ? r.amount : -r.amount, r.coin.decimals), r.coin.symbol, count(r.batch)]), "No deposits or withdrawals in this period."));

  if (w.other.length) S.push(table("Other entries", [20, 20, 60, 20, 10], ["Moves between the account and its isolated positions change nothing in what the account has in all."],
    [...TIMES, "What", `Amount (${q})`, "Batch"],
    w.other.map((r) => [...when(r), { in: "Set aside for an isolated position", out: "Back from an isolated position" }[r.kind] || "Trading: not explained by the exchange's record, or by closing at a loss beyond the money there was", usd(r.amount), count(r.batch)]), ""));

  S.push(table("Proofs", [10, 12, 20, 60, 70, 70, 70], [`Vault ${file.vault}. The commitment is the SHA-256 of the batch's data without its last 8 bits, the third public number of its proof. The first two are the roots.`],
    ["Batch", "Block", "Time (UTC)", "Why it is here", "Commitment", "Root before", "Root after"],
    st.settled.toSorted((a, b) => a.batch - b.batch).map((s) => { const block = asked ? asked.known.get(s.batch)?.height : s.height; return [count(s.batch), block ? count(block) : null, utc(s.time), OF[s.of] || s.of, s.commitment, s.old, s.new]; }), ""));
  return S;
}

// nameOf is what a file is saved as. Its days are those that were chosen.
export const nameOf = (kind, account, from, to) => `zycord-demo-${kind === "xlsx" ? "tax-records" : "proofs"}-account-${mainOf(account)}-${from}-to-${to}.${kind}`;

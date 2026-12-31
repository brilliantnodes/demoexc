// What the wallet page shows: how much of each coin the account holds and what it is tied up in, and
// one list of everything paid in and taken out.
import { lotsIn } from "./coins.js";
import { needs } from "./ticket.js";
import { describe } from "./withdrawals.js";

const pos = (v) => (v > 0n ? v : 0n);

// mid is the price in the middle of the book (or its only side), as the book counts prices; null if
// nobody quotes.
export function mid(book) {
  const b = book?.bids?.[0]?.price, a = book?.asks?.[0]?.price;
  if (b === undefined && a === undefined) return null;
  return (BigInt(b ?? a) + BigInt(a ?? b)) / 2n;
}

// holdings is one row for each coin, amounts in its smallest units: `total` (with what is `arriving`),
// and of that `orders` set aside for waiting orders, `futures` backing open positions, and `free`.
// `worth` is in dollar-token units, null without a price. `money` is the futures page's account
// (futures.money()): with positions open, the dollars are what they and the balance are worth together.
// `coins` are the further spot coins, [{ asset, market, price }] with the price of a lot.
export function holdings(account, orders, money, rates, price, coins = []) {
  const bal = account.balance, inbox = account.inbox;
  const waits = (side, coin) => needs(orders, { side, lots: 0, price: 0, coin }, coin ? { ...rates, lot: 1 } : rates).waiting;
  const base = BigInt(bal.base), quote = money?.open ? money.equity : BigInt(bal.quote);
  const held = money?.open ? money.held : 0n;
  const row = (asset, have, wanted, futures) => {
    const orders = wanted < pos(have - futures) ? wanted : pos(have - futures);
    const arriving = asset > 1 ? lotsIn(account.inboxCoins, asset - 1) : BigInt(asset ? inbox.quote : inbox.base);
    return { asset, total: have + arriving, arriving, orders, futures, free: pos(have - futures - orders) };
  };
  const rows = [row(0, base, waits(0), 0n), row(1, quote, waits(1) + (money?.waiting || 0n), held)];
  rows[0].worth = price === null ? (rows[0].total === 0n ? 0n : null) : (rows[0].total * price) / BigInt(rates.lot);
  rows[1].worth = rows[1].total;
  for (const c of coins) {
    const r = row(c.asset, lotsIn(account.coins, c.market), waits(0, c.market), 0n);
    rows.push({ ...r, worth: c.price === null ? (r.total === 0n ? 0n : null) : r.total * c.price });
  }
  return rows;
}

// movements joins what the server read from the vault (`moves`, oldest first) with the withdrawals this
// browser sent (`sent`, withdrawals.js), which the vault does not know until they are paid, and never
// if they were voided. Newest first, one row for each coin.
export function movements(moves, sent) {
  const rows = (moves || []).map((m, i) => ({ ...m, i, amount: BigInt(m.amount) }));
  const taken = new Set();
  const extra = [];
  for (const w of [...sent].reverse()) {
    for (const [asset, amount] of [[w.coin ? 1 + w.coin : 0, BigInt(w.base || 0)], [1, BigInt(w.quote || 0)]]) {
      if (amount === 0n) continue;
      if (!w.voided) {
        const same = (r) => r.kind === "withdrawal" && !taken.has(r) && r.asset === asset && r.amount === amount;
        // The same amount alone proves nothing while this one still waits: it may be an earlier one.
        const hit = rows.findLast((r) => same(r) && r.batch === w.batch) || (w.paid ? rows.findLast(same) : null);
        if (hit) { taken.add(hit); continue; }
      }
      extra.push({ kind: "withdrawal", asset, amount, at: w.at, batch: w.batch, sent: w });
    }
  }
  // Those without a time are from an older version of the page.
  return [...rows.reverse(), ...extra].sort((a, b) => (b.at || 0) - (a.at || 0));
}

// status puts a row's state in words: the result, a colour and, where something went wrong, a note.
export function status(m, when) {
  if (m.sent) {
    const { result, note } = describe(m.sent);
    return { result, note, tone: m.sent.paid ? "ok" : m.sent.voided ? (m.sent.exit ? "grey" : "bad") : "blue" };
  }
  switch (m.status) {
    case "waiting": return { result: "Waiting for the next batch", note: "", tone: "blue" };
    case "credited": return { result: "Credited to your account", note: "", tone: "ok" };
    case "sending": return { result: "On its way to your account", note: "", tone: "blue" };
    case "paid": return { result: "Paid to your wallet", note: "", tone: "ok" };
    case "late": return { result: "Held by the daily limit", tone: "warn",
      note: `This went over the exchange's daily limit, so the vault keeps it for you until ${when(m.from)}. Then it is paid to your wallet by itself.` };
    case "held": return { result: "Kept for you in the vault", tone: "warn",
      note: "Your wallet could not be paid, because it is blocked or did not accept the payment. The money stays yours in the vault." };
    default: return { result: m.status, note: "", tone: "grey" };
  }
}

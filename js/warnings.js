// Margin warnings (specs/web-margin-warnings.md): how near an account is to being closed by the
// exchange, in the same three steps as the compliance desk (internal/compliance/margin.go). The page
// works them out itself, so they show at once and without a desk; the desk's own messages come
// from ask. Amounts are tUSD micro-units, everything is BigInt.
import { ask as signedAsk } from "./elsewhere.js";

export const FINE = 0, WARN = 1, CALL = 2, BELOW = 3;

const RATE = 10000n;
const AT = [[BELOW, 10000n], [CALL, 12000n], [WARN, 15000n]]; // shares of the maintenance margin
const CLEAR = 500n; // a step is over once the margin is this much above it
const abs = (x) => (x < 0n ? -x : x);
const up = (a, b) => (a + b - 1n) / b;

const at = (equity, need, more = 0n) => (need ? AT.find(([, bps]) => equity * RATE < need * (bps + more))?.[0] || FINE : FINE);

// margin is the account's money and what its positions need so as not to be closed; null while a
// position's market has no price here.
export function margin(acct, quotes) {
  let t = 0n;
  for (const p of acct.positions) {
    const q = quotes.get(p.market);
    if (!q) return null;
    t += abs(p.pos) * q.mark * q.mm;
  }
  return { equity: acct.equity, need: up(t, RATE) };
}

// look compares the margin with the worst step this trader has been told of (`seen`, null at the
// first look). `level` is what to show, `news` whether to call the trader's attention to it, and
// `seen` goes into the next look. At the edge of a step the page neither blinks nor repeats itself.
export function look(m, seen) {
  const now = at(m.equity, m.need), clear = at(m.equity, m.need, CLEAR);
  const next = seen === null || now > seen || clear < seen ? now : seen;
  return { level: now || (next ? WARN : FINE), seen: next, news: seen !== null && now > seen };
}

// remedy is what ends the warning: money to add, or the share of all positions to close (in
// percent, prices as they are and before fees; null if closing cannot do it).
export function remedy({ equity, need }) {
  const want = AT[2][1] + CLEAR;
  const add = up(need * want, RATE) - equity;
  const share = equity > 0n && need ? 100n - (equity * RATE * 100n) / (need * want) : null;
  return { add: add > 0n ? add : 0n, share };
}

export const RISK = "With futures you can lose all the tUSD in this account quickly. The exchange closes positions without asking, and prices can jump past the level at which you expected to be closed.";

export const RISK_ALONE = "Only the money behind this position is at stake. The exchange closes it without asking, and prices can jump past the level at which you expected it to be closed.";

const TITLE = ["Your margin has recovered", "Early warning: your margin is getting low", "Margin call: act now", "Your margin is too low and the exchange is closing positions"];
export const title = (level) => TITLE[level] || "Message";

// words is the warning's text; usd writes an amount. `name` is that of an isolated position, if it is about one.
export function words(level, m, usd, name) {
  const { add, share } = remedy(m);
  if (name) {
    const more = usd(up(add, 10000n) * 10000n);
    return { title: level === BELOW ? `The margin of your isolated ${name} is too low and the exchange is closing it` : level === CALL ? `Margin call: act now on your isolated ${name}` : `Early warning: the margin of your isolated ${name} is getting low`,
      have: `It has ${usd(m.equity)} tUSD behind it, gains and losses included. ` + (level === BELOW ? `It needs at least ${usd(m.need)} tUSD.` : `Below ${usd(m.need)} tUSD the exchange starts closing it.`),
      act: `To end this warning, ${share === null ? "" : `close about ${share}% of it or `}add about ${more} tUSD to it. The rest of your money is not at stake.` };
  }
  const have = `You have ${usd(m.equity)} tUSD of margin, gains and losses included. `
    + (level === BELOW ? `Your open positions need at least ${usd(m.need)} tUSD.` : `Below ${usd(m.need)} tUSD the exchange starts closing your positions.`);
  const cent = 10000n;
  return { title: title(level), have,
    act: `To end this warning, ${share === null ? "" : `close about ${share}% of your positions or `}add about ${usd(up(add, cent) * cent)} tUSD. A deposit counts only once a batch includes it, so closing is faster.` };
}

// ask fetches the desk's messages to the account, newest first. An exchange that runs without the
// desk has none and the request fails.
export const ask = (acct, time, sign, send) => signedAsk(acct, time, sign, async (body) => {
  const out = await send(body);
  return { ...out, orders: out.notices || [] };
});

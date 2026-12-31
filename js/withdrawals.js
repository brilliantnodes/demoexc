// The trader's withdrawals, kept in this browser as the operator accepted them. A withdrawal is
// paid when its batch settles; until then a rebuild can still void it, which the operator says in
// GET /v1/voided (specs/operator-v0.3.md), by event number only. A withdrawal the account can no
// longer pay goes in skipped (specs/operator-v0.9.md): nothing is paid and its nonce is used. Until
// that settles a later rebuild can still pay it after all.

import { words } from "./reasons.js";

// record is what to keep of an accepted withdrawal `w` with receipt `rc`. With `coin`, a market, `base` counts its lots.
export const record = (w, rc) => ({ seq: rc.seq, batch: rc.batch, base: w.base, quote: w.quote, ...(w.coin ? { coin: w.coin } : {}), nonce: w.nonce });

// applyWithdrawals brings `list` (oldest first) up to date in place and returns the withdrawals
// whose outcome changed since the last call: voided, skipped, or paid after all.
//
// `nonce` is the account's settled nonce, read BEFORE `receipts` was asked for: a settled nonce
// above a withdrawal's own means that a message with that nonce settled. If it was another
// message, the withdrawal had been voided before that one was signed, so the receipts say so.
// A proven batch is published before it settles and can still be replaced, so pass 0 while the
// nonce comes from a batch that has not settled. `exiting`: the account has asked to leave.
// An operator that starts afresh counts from the beginning again, so a number counts only while
// it is below every later withdrawal's, and only for withdrawals not final yet.
export function applyWithdrawals(list, receipts, nonce, exiting = false) {
  // The newest receipt of each event counts. Those that name fills belong to orders.
  const last = new Map();
  for (const r of receipts || []) if ((r.voided || r.changed) && !r.was?.length && !r.fills?.length) last.set(r.seq, r);
  const news = [];
  let next = Infinity;
  for (let i = list.length - 1; i >= 0; i--) {
    const w = list[i];
    const current = w.seq < next;
    next = Math.min(next, w.seq);
    if (isFinal(w)) continue;
    const r = current && last.get(w.seq);
    if (r?.voided) {
      const skipped = !!r.kept;
      if (!w.voided || !!w.skipped !== skipped) news.unshift(w);
      w.voided = true;
      w.skipped = skipped;
      w.why = (r.reason || "").replace(SKIPPED, "");
      w.exit = exiting && !skipped || / is exiting$/.test(w.why);
      if (r.batch) w.batch = r.batch;
    } else if (r?.changed && w.skipped) {
      w.voided = w.skipped = false;
      w.batch = r.batch || w.batch;
      news.unshift(w);
    }
    if (nonce > w.nonce) {
      if (w.skipped) w.final = true;
      else if (!w.voided) w.paid = true;
    }
  }
  return news;
}

const SKIPPED = /; skipped without paying so the account's later messages stay valid$/;

// isFinal: nothing can change this withdrawal any more. A skipped one can still be paid until the
// batch it is in settles.
export const isFinal = (w) => !!(w.paid || (w.voided && (!w.skipped || w.final)));

// describe puts a withdrawal's state in words: the result, and a note if it was voided.
export function describe(w) {
  if (w.paid) return { result: "Paid to your wallet", note: "" };
  if (!w.voided) {
    return { result: `Accepted, waiting for batch #${w.batch}`, note: w.skipped === false ? "Your account can cover this withdrawal after all, so it is being paid." : "" };
  }
  if (w.skipped) {
    return { result: w.final ? "Not paid" : "Not paid so far",
      note: `Your account could no longer cover this withdrawal${w.why ? ` (${words(w.why)})` : ""}, so nothing was sent to your wallet and the money is still in your account. ` +
        "Your later orders are not affected. Withdraw again, or withdraw less, if you still want it." };
  }
  if (w.exit) {
    return { result: "Replaced by your exit", note: "You asked to leave the exchange before this withdrawal was paid. Nothing was sent for it: your exit pays out the whole account instead." };
  }
  // The operator explains, for programs, which event it follows and which nonce to sign next.
  const why = /^(follows event|nonce) /.test(w.why) ? "an earlier request of your account was undone first" : words(w.why);
  return { result: "Voided", note: `The operator undid this withdrawal before it was paid${why ? ` (${why})` : ""}. ` +
    "Nothing was sent to your wallet. Withdraw again if you still want it." };
}

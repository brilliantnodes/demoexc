// Several orders at once: every waiting order out of the book with one signature, or up to 50 orders
// and cancels in one request (docs/trading-api.md).

const SKEW = 60; // seconds this page's clock may be off before it signs with the operator's
export const MOST = 50;
let last = 0; // each such request has to be signed for a later second than the one before

// cancelAll takes the account's waiting orders out of the book, those of one market or, without
// `market`, all. sign(request) gives the signature, send(body) the operator's answer, `clock` this
// device's time in Unix seconds. It returns the numbers of the orders it cancelled.
export async function cancelAll({ acct, market, sign, send, clock = () => Math.floor(Date.now() / 1000) }) {
  let out;
  for (const now of [clock(), null]) {
    const time = last = Math.max(now === null ? out.now : now, now === null ? 0 : last + 1);
    const q = { acct, ...(market === undefined ? {} : { market }), time };
    out = await send({ ...q, sig: await sign(q) });
    if (out.ok) return out.cancelled || [];
    if (!out.now || Math.abs(out.now - time) < SKEW) break;
  }
  throw new Error(out.reason || "the operator did not cancel them");
}

// inParts sends `parts` in as few requests as there may be, one after the other, and returns a
// receipt for each.
export async function inParts(parts, send) {
  const out = [];
  for (let i = 0; i < parts.length; i += MOST) out.push(...await send(parts.slice(i, i + MOST)));
  return out;
}

// What a trader saved on fees, and how far the next fee level and the next ZCD discount are: the counting behind the
// page Rewards (specs/rewards.md). Amounts are whole numbers of the smallest unit.

// saved is all that came off the standard fee in a day or in all days.
export const saved = (s) => BigInt(s.level) + BigInt(s.hold) + BigInt(s.refer) + BigInt(s.credit);

// level is where a 14-day volume stands in the fee schedule: the level's number from 1, how many there are, the next
// one (null at the top), what is left to it, and how much of the way from this level's start is done, from 0 to 1.
export function level(tiers, volume) {
  const v = BigInt(volume);
  let i = 0;
  while (i + 1 < tiers.length && v >= BigInt(tiers[i + 1].minVolume)) i++;
  const next = tiers[i + 1] || null;
  return { number: i + 1, of: tiers.length, next, ...(next ? way(BigInt(tiers[i].minVolume), v, BigInt(next.minVolume)) : { left: 0n, done: 1 }) };
}

function way(from, now, to) {
  const left = to > now ? to - now : 0n, all = to - from;
  return { left, done: all > 0n ? Number(((all - (left < all ? left : all)) * 10000n) / all) / 10000 : 1 };
}

// coins is where a wallet stands in the discount for keeping ZCD. `have` is there now, `held` counts already: what was
// there all week. waits is the better step that `have` is enough for, null if none is; next is the first step
// that needs more coins, with what is left to it.
export function coins(hold, have, held) {
  const h = BigInt(have), now = [...hold].reverse().find((t) => BigInt(held) >= BigInt(t.least)) || null;
  const enough = [...hold].reverse().find((t) => h >= BigInt(t.least)) || null;
  const next = hold.find((t) => BigInt(t.least) > h) || null;
  return { now, waits: enough && enough.off > (now?.off ?? 0) ? enough : null, next, ...(next ? way(0n, h, BigInt(next.least)) : { left: 0n, done: 1 }) };
}

// dayText is a day of the history, which goes by UTC like the exchange's own days.
export const dayText = (unix) => new Date(Number(unix) * 1000).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });

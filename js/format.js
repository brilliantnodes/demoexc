// Units and formatting. Amounts travel as integers (drops for ZCD, micro-units for tUSD) and are
// only turned into decimals for display, with BigInt so nothing is rounded on the way.

export function units(dec) {
  return 10n ** BigInt(dec);
}

// toUnits parses a decimal string ("12.5") into integer units, or returns null if it has more
// decimals than the asset or is not a number.
export function toUnits(text, dec) {
  const s = String(text ?? "").trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") return null;
  const [w, f = ""] = s.split(".");
  if (f.length > dec) return null;
  return BigInt(w || "0") * units(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0");
}

// fromUnits shows integer units as a decimal with thousands separators, trimming zeros but
// keeping at least `keep` decimals.
export function fromUnits(v, dec, keep = 2) {
  let n = BigInt(v ?? 0);
  const neg = n < 0n;
  if (neg) n = -n;
  const u = units(dec);
  const w = (n / u).toLocaleString("en-US");
  let f = (n % u).toString().padStart(dec, "0").replace(/0+$/, "");
  if (f.length < keep) f = f.padEnd(Math.min(keep, dec), "0");
  return (neg ? "-" : "") + w + (f ? "." + f : "");
}

// Spot lots (B15): spot order quantities count lots of `assets.spotLot` drops, and the circuit's
// spot price is tUSD micro-units per lot. People see amounts in ZCD and prices in tUSD per ZCD,
// so these convert both ways exactly (BigInt), refusing values that are not whole lots or not on
// the price step. A spot lot of 1 (no lot set) is the old rule: price per drop.
export function lotOf(assets) {
  return BigInt(assets.spotLot || 1);
}

// lotsFromText: a ZCD amount ("2.5") as lots, or null if it has too many decimals or is not a
// whole number of lots.
export function lotsFromText(text, assets) {
  const drops = toUnits(text, assets.base.decimals);
  if (drops === null) return null;
  const lot = lotOf(assets);
  return drops % lot === 0n ? drops / lot : null;
}

// lotsToDrops: lots as drops (for display with fromUnits).
export function lotsToDrops(lots, assets) {
  return BigInt(lots ?? 0) * lotOf(assets);
}

// priceToRaw: a price in tUSD per ZCD ("1.2345") as the circuit's price per lot, or null if it is
// not on the price step.
export function priceToRaw(text, assets) {
  const micro = toUnits(text, assets.quote.decimals); // micro-tUSD per ZCD
  if (micro === null) return null;
  const n = micro * lotOf(assets);
  const one = units(assets.base.decimals);
  return n % one === 0n ? n / one : null;
}

// rawToPrice: a price per lot shown in tUSD per ZCD, exactly (extra decimals when a lot is bigger
// than a whole ZCD).
export function rawToPrice(raw, assets) {
  const num = BigInt(raw) * units(assets.base.decimals); // micro-tUSD per ZCD, times lot
  const lot = lotOf(assets);
  if (num % lot === 0n) return fromUnits(num / lot, assets.quote.decimals, 2);
  const k = lot.toString().length;
  return fromUnits((num * 10n ** BigInt(k)) / lot, assets.quote.decimals + k, 2);
}

// priceTick: the smallest price step in tUSD per ZCD, as text.
export function priceTick(assets) {
  return rawToPrice(1, assets);
}

export function shortHex(h, n = 6) {
  if (!h) return "";
  return h.length > 2 * n + 4 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h;
}

export function ago(sec) {
  sec = Number(sec);
  if (!isFinite(sec) || sec < 0) return "";
  if (sec < 90) return `${Math.round(sec)} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 172800) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} days`;
}

export function when(unix) {
  if (!unix) return "never";
  return new Date(Number(unix) * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

export function pct(rate, den) {
  return `${((Number(rate) / Number(den)) * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

// A slider with buttons for a quarter, a half, three quarters and all of what a trader can use.

// share is `pct` percent of `most`, rounded down.
export const share = (most, pct) => (BigInt(most) * BigInt(Math.round(pct))) / 100n;

// shareOf says how many percent of `most` an amount is, 0 to 100.
export const shareOf = (most, amount) => (BigInt(most) <= 0n ? 0 : Math.max(0, Math.min(100, Number((BigInt(amount) * 100n) / BigInt(most)))));

// mostLots is the largest quantity for which `ok` holds, at most `top`.
export function mostLots(top, ok) {
  let lo = 0n, hi = BigInt(top) + 1n;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

// sizeBar returns the control; `pick` gets the percentage chosen, and at(most, amount) moves the slider to
// where an amount is. It stays where the trader put it if that gives the amount: half of 9 is 4.
export function sizeBar(h, name, pick) {
  const range = h("input", { type: "range", min: 0, max: 100, step: 1, value: 0, "aria-label": `${name}, percent of the most`,
    oninput: () => { show(); pick(Number(range.value)); },
    onpointerup: () => range.blur() }); // so that the page goes on drawing itself
  const out = h("output", {}, "0%");
  const show = () => { out.textContent = `${range.value}%`; range.style.setProperty("--at", `${range.value}%`); };
  const el = h("div", { class: "sizebar" }, h("div", { class: "sizebar-line" }, range, out),
    h("div", { class: "sizebar-steps" }, [25, 50, 75, 100].map((p) => h("button", { type: "button", onclick: () => { range.value = p; show(); pick(p); } }, p === 100 ? "Max" : `${p}%`))));
  return { el, at: (most, amount) => { if (!amount || share(most, range.value) !== BigInt(amount)) range.value = String(shareOf(most, amount)); show(); } };
}

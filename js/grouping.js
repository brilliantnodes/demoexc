// The order book in bigger price steps: the orders between two steps show as one line.

const TIMES = [1, 10, 100, 1000, 10000, 100000, 1000000];

// stepsFor are the steps worth offering at a price: from the smallest up to about a hundredth of it.
export const stepsFor = (price) => TIMES.filter((n) => n === 1 || n * 100 <= Number(price));

// group adds up levels ({price, qty}, best first) by step. Buyers are rounded down and sellers up, so that a
// line never promises a better price than its orders have.
export function group(levels, step, ask) {
  if (step <= 1) return levels;
  const out = [];
  for (const l of levels) {
    const price = (ask ? Math.ceil(l.price / step) : Math.floor(l.price / step)) * step;
    if (out.at(-1)?.price === price) out.at(-1).qty += l.qty; else out.push({ ...l, price, qty: l.qty });
  }
  return out;
}

// grouper keeps the step of each market's book and makes its two buttons. draw() draws the book again.
export function grouper(h, draw) {
  const chosen = new Map();
  return {
    // of gives the step and its control for a market; `price` is any price near the best, `name` writes one.
    of(market, price, name) {
      const steps = price ? stepsFor(price) : [1];
      const i = Math.min(chosen.get(market) || 0, steps.length - 1), step = steps[i];
      const go = (by, label, sign) => h("button", { type: "button", "aria-label": label, disabled: steps[i + by] === undefined ? true : null, onclick: () => { chosen.set(market, i + by); draw(); } }, sign);
      return { step, el: h("div", { class: "grouper", role: "group", "aria-label": "Price step of the order book" }, go(-1, "Smaller price step", "−"), h("span", { title: "Price step" }, name(step)), go(1, "Bigger price step", "+")) };
    },
  };
}

// Up and down buttons beside a price or an amount. One click moves the number by one step, holding
// a button keeps it moving, ten steps at a time after a while, and the arrow keys do the same.
import { fromUnits, toUnits } from "./format.js";

export const AMOUNT_STEP = "0.1"; // for every amount of ZCD and tUSD

// stepped is what the field says after `n` steps of `by` from `text` (n < 0: down). All in decimal
// text with at most `dec` decimals. The result is a multiple of `unit`, the smallest step the
// exchange takes, and at least `min`. An empty field goes to `start`, if there is one. Text that is
// not a number stays as it is.
export function stepped(text, n, { by, unit = by, dec, min = "0", start = "" }) {
  const u = toUnits(unit, dec), low = toUnits(min, dec);
  let v;
  if (String(text ?? "").trim() === "") {
    v = toUnits(start, dec);
    if (v === null) v = BigInt(n) * step(by, unit, dec);
  } else {
    v = toUnits(text, dec);
    if (v === null) return text;
    v = v - (v % u) + BigInt(n) * step(by, unit, dec);
  }
  return fromUnits(v < low ? low : v, dec, 0).replace(/,/g, "");
}

// step is `by` in integer units, or the closest whole number of `unit` below it, at least one.
function step(by, unit, dec) {
  const b = toUnits(by, dec), u = toUnits(unit, dec);
  return b < u ? u : b - (b % u);
}

// stepText is the step as the buttons announce it.
export const stepText = ({ by, unit = by, dec }) => fromUnits(step(by, unit, dec), dec, 0);

const WAIT = 400, EVERY = 90, FAST = 20; // ms before it repeats, ms between steps, steps before it speeds up

// stepper returns the buttons for `input`. `name` and `sym` say what they change; `opts` is read at
// every step, because the best price moves.
export function stepper(h, input, name, sym, opts) {
  const move = (n) => {
    const was = input.value;
    input.value = stepped(was, n, opts());
    if (input.value !== was) input.dispatchEvent(new Event("input"));
  };
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; };
  const hold = (dir) => {
    let done = 0;
    const again = () => {
      if (!input.isConnected) return stop(); // the page drew itself again
      move(++done > FAST ? dir * 10 : dir);
      timer = setTimeout(again, done === 1 ? WAIT : EVERY);
    };
    again();
  };
  input.addEventListener("keydown", (e) => {
    const dir = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (dir) { e.preventDefault(); move(dir); }
  });
  const button = (dir, label, sign) => h("button", {
    type: "button", tabindex: "-1", "aria-label": `${name} ${label}`, title: `${label === "up" ? "+" : "−"}${stepText(opts())} ${sym}. Hold to go on.`,
    onpointerdown: (e) => {
      if (e.button) return;
      e.preventDefault();
      // With a mouse the field takes the focus, so the page does not draw itself again meanwhile. On
      // a phone that would open the keyboard.
      if (e.pointerType === "mouse") input.focus();
      stop();
      hold(dir);
    },
    onpointerup: stop, onpointerleave: stop, onpointercancel: stop,
    onclick: (e) => { e.preventDefault(); if (e.detail === 0 && !timer) move(dir); }, // from a keyboard or a screen reader
  }, sign);
  return h("span", { class: "stepper" }, button(1, "up", "▲"), button(-1, "down", "▼"));
}

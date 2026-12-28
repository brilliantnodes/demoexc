// Keyboard shortcuts, off until the trader turns them on. No key sends an order, a cancel or a payment: a key chooses
// or fills in, and the button is still pressed by hand. "Cancel all" opens its question and nothing more.

// What a key does: its name in the settings, the key it starts with, and what it says in the list.
export const ACTIONS = [
  ["buy", "b", "Choose Buy, or Long"], ["sell", "s", "Choose Sell, or Short"], ["market", "m", "Market order"], ["limit", "l", "Limit order"],
  ["amount", "a", "Type the amount"], ["price", "p", "Type the price"], ["cancel", "c", "Cancel all waiting orders (it asks first)"],
  ["hide", "h", "Hide or show my balances"], ["trade", "t", "Open Trade"], ["futures", "f", "Open Futures"], ["wallet", "w", "Open the wallet"]];
export const HELP = "?";

export const keysOf = (map = {}) => Object.fromEntries(ACTIONS.map(([id, key]) => [id, map[id] || key]));
export const usable = (key) => /^[a-z0-9]$/.test(key);

// change gives an action another key. The action that had it gets the old one in return, so none is ever lost.
export function change(map, id, key) {
  const now = keysOf(map), had = Object.keys(now).find((k) => now[k] === key);
  return { ...now, ...(had && had !== id ? { [had]: now[id] } : {}), [id]: key };
}

// wanted is the action that a key press asks for, null for none: not while somebody types, and not together with
// Ctrl, Alt or the Windows key, which belong to the browser.
export function wanted(e, map) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || e.defaultPrevented) return null;
  if (e.target?.closest?.("input, select, textarea, [contenteditable]")) return null;
  if (e.key === HELP) return "help";
  const key = String(e.key || "").toLowerCase(), now = keysOf(map);
  return Object.keys(now).find((id) => now[id] === key) || null;
}

// shortcuts listens. on() says whether they are turned on, free() whether the page can take one now (no window is open and
// nothing is being moved), and does() is what each action does.
export function shortcuts({ prefs, free, does, win = globalThis }) {
  win.addEventListener("keydown", (e) => {
    const now = prefs.get();
    if (!now.keys) return;
    if (e.key === "Escape" && free() && e.target?.matches?.("#view input:not([type=checkbox])")) { e.target.blur(); return; } // out of a field, so that the keys work again
    const id = wanted(e, now.keymap);
    if (!id || !free()) return;
    e.preventDefault(); // the letter does not land in the field that gets the cursor
    does[id]();
  });
}

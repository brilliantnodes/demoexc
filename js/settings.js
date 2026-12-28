// What the reader set for this browser. Kept here only, never sent anywhere. settingspage.js shows it, and
// specs/settings-page.md says what each setting changes.

const STORE = "zycord.settings";

// What asks once more before it is sent. true: it asks unless the trader has turned that off.
export const SURE = { market: false, limit: false, more: false, cancel: false, cancelAll: true, closeAll: true, reverse: true };
// What the order forms start with. amount is in the coin and money in tUSD, both as typed.
export const USUAL = { spot: "limit", amount: "", futures: "market", money: "", lev: 2 };
const START = {
  lang: "en", currency: "USD", day: "24h",
  theme: "device", up: "green", tint: "zycord",
  sound: false, notify: false, tellOrders: true, tellPrices: true,
  sure: SURE, usual: USUAL, keys: false, keymap: {},
  lock: 60, // minutes without use until the trading key locks itself, 0: never
  hide: false,
};

export const THEMES = [["device", "As my device"], ["light", "Light"], ["dark", "Dark"]];
export const DAYS = [["24h", "Last 24 hours"], ["here", "Since midnight, my time"], ["utc", "Since midnight, UTC"]];
export const LOCKS = [[5, "After 5 minutes"], [15, "After 15 minutes"], [30, "After 30 minutes"], [60, "After 1 hour"], [240, "After 4 hours"], [0, "Never"]];
// The colour styles, with what they look like as they are and turned round. css/tints.css has the colours.
export const TINTS = [["zycord", "Zycord", "Green up, red down", "Red up, green down"], ["classic", "Traditional", "Green up, red down", "Red up, green down"],
  ["eyes", "Blue and orange", "Blue up, orange down", "Orange up, blue down"]];
export const upDown = (up, tint) => (TINTS.find(([t]) => t === tint) || TINTS[0])[up === "red" ? 3 : 2];
export const named = (list, value) => (list.find(([v]) => v === value) || list[0])[1];

export function settings(store = globalThis.localStorage) {
  const read = () => {
    let kept = {};
    try { kept = JSON.parse(store.getItem(STORE) || "{}") || {}; } catch { /* nothing readable */ }
    return { ...START, ...kept, sure: { ...SURE, ...kept.sure }, usual: { ...USUAL, ...kept.usual } };
  };
  return {
    get: read,
    set(change) {
      let kept = {};
      try { kept = JSON.parse(store.getItem(STORE) || "{}") || {}; } catch { /* written anew */ }
      try { store.setItem(STORE, JSON.stringify({ ...kept, ...change })); } catch { return false; } // a browser that keeps nothing
      globalThis.dispatchEvent?.(new Event("zycord-settings"));
      return true;
    },
  };
}

// The day that the change, the high, the low and the volume of a market are counted for.
export function dayStart(choice, now = new Date()) {
  if (choice === "utc") return Math.floor(now.getTime() / 86_400_000) * 86_400;
  if (choice === "here") return Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000);
  return null; // the last 24 hours
}
export const daysPath = (choice) => { const from = dayStart(choice); return `api/op/v1/days${from === null ? "" : `?since=${from}`}`; };
// dayWords are the ends of the sentences about that day.
export const dayWords = (choice) => (choice === "here" ? { change: "since midnight", traded: "traded since midnight", none: "No trades since midnight", head: "Today", volume: "Volume today" } :
  choice === "utc" ? { change: "since midnight UTC", traded: "traded since midnight UTC", none: "No trades since midnight UTC", head: "Today, UTC", volume: "Volume today, UTC" } :
    { change: "in 24 h", traded: "traded in 24 h", none: "No trades in the last 24 h", head: "24 h", volume: "Volume, 24 h" });

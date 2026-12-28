// What the page asks the customer's own wallet program for (zcd ui). The server builds each request, because it knows the
// contracts' code; the page reads it and passes on only what the customer asked for (web/pagewallet/asked.go). So a server
// that somebody has broken into can refuse a deposit, but not turn it into a payment to somebody else. What the
// wallet program gets, and the command shown instead, are written here and not taken from the server.
import { got, isAsked, program, SAYS } from "./passkeywallet.js";

const NUMBERS = "zycord.accountNumbers.v1"; // which account belongs to a trading key, as this browser first heard it

export function requests({ api, cfg, store = globalThis.localStorage, load = program }) {
  // get answers { title, body, cli } for a step; body is missing if the wallet program cannot take it from a page.
  async function get(action, params) {
    const want = Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const { book } = cfg();
    if (!book?.vault) throw new Error("The server does not say which contracts belong to the exchange, so nothing can be checked.");
    const raw = JSON.stringify(await api(`api/tx/${action}?${new URLSearchParams(want)}`));
    let a;
    try { a = got((await load()).ask(JSON.stringify(book), raw, JSON.stringify(want))); } catch (e) { throw new Error(`Nothing was sent to your wallet. ${e.message}`); }
    if (!isAsked(action, a.name)) throw new Error("Nothing was sent to your wallet. The exchange's server answered with another step than the one you chose.");
    return { title: SAYS[action][0], body: a.body, cli: a.cli };
  }

  // sameAccount remembers the number of the account of trading key x. It never changes, so a server that later names
  // another one would have the customer pay into somebody else's account.
  function sameAccount(x, index) {
    let all;
    try { all = JSON.parse(store.getItem(NUMBERS)) || {}; } catch { all = {}; }
    const mine = all[cfg().vault] ||= {}, was = mine[x];
    if (was !== undefined && was !== Number(index)) throw new Error(`Stop: the server says that your account has the number ${index}. It was ${was} before, and an account keeps its number. Do not pay anything in. Ask the exchange, and not through this page.`);
    if (was !== undefined) return;
    mine[x] = Number(index);
    try { store.setItem(NUMBERS, JSON.stringify(all)); } catch { /* a browser that keeps nothing */ }
  }

  return { get, sameAccount };
}

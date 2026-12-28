// Values in the currency the reader counts in. Only shown, never traded: orders, balances and payments stay in tUSD,
// and one tUSD counts as one US dollar. The rates come from the exchange's own server (/api/rates), which reads them
// once a day for everybody, so no other company learns who looks.

const FRESH = 3_600_000, AGAIN = 60_000; // milliseconds until the rates are asked for anew, and after an answer without

export function currencies({ api, prefs, offered, changed = () => {}, now = Date.now }) {
  let table = null, next = 0, busy = false;
  const code = () => prefs.get().currency;
  const other = () => offered() && code() !== "USD";
  const rate = () => (other() && table?.rates?.[code()]) || null;

  // refresh asks for the rates if they are needed. The window with the list needs them before one is chosen.
  async function refresh(always = false) {
    if (busy || !offered() || (!always && !other()) || now() < next) return;
    busy = true;
    try {
      table = await api("api/rates");
      next = now() + FRESH;
    } catch {
      next = now() + AGAIN;
      if (now() - (table?.read || now()) > 24 * FRESH) table = null; // the server has none any more
    } finally { busy = false; }
    if (table) table.read ??= now();
    changed();
  }

  const form = (value, digits) => new Intl.NumberFormat("en-US", { style: "currency", currency: code(), ...digits }).format(value);
  // show turns millionths of a dollar into "≈ €12.34", or null: nothing to show, because the dollar is chosen or no rate is known.
  function show(micro, { sign = false } = {}) {
    const r = rate();
    if (!r || micro === null || micro === undefined) return null;
    const v = (Number(micro) / 1e6) * r, text = form(Object.is(v, -0) ? 0 : v);
    return `≈ ${sign && v > 0 && /[1-9]/.test(text) ? "+" : ""}${text}`;
  }
  // price is the same for the price of one coin, which may need more digits.
  function price(micro) {
    const r = rate();
    if (!r || !micro) return null;
    const v = (Number(micro) / 1e6) * r;
    return `≈ ${form(v, v < 10 ? { minimumSignificantDigits: 4, maximumSignificantDigits: 4 } : {})}`;
  }

  // name is what a currency is called in the page's language, by the browser's own list.
  const name = (c, lang = "en") => { try { return new Intl.DisplayNames([lang], { type: "currency" }).of(c); } catch { return c; } };
  const list = () => ["USD", ...Object.keys(table?.rates || {}).sort()];

  // about says where the rate is from: null if none is in use.
  function about() {
    if (!other()) return null;
    const r = rate();
    if (!r) return "There is no exchange rate right now, so values are shown in tUSD.";
    const one = `1 tUSD counts as ${r >= 100 ? r.toFixed(1) : Number(r.toPrecision(5))} ${code()}`;
    return table.source === "test" ? `${one}: a fixed rate for testing, not today's. You trade in tUSD.` :
      `${one}, the European Central Bank's reference rate of ${new Date(`${table.day}T12:00:00Z`).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" })}. You trade in tUSD.`;
  }

  return { refresh, show, price, name, list, about, code, other, known: () => rate() !== null };
}

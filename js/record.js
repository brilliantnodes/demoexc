// The page "Track record" (specs/track-record.md): a trader's results, counted from the published batches, and two ways to show
// them: with a name, or as a proof that does not say whose it is. What a record does not prove stands next to every one.
//
// The proof is made and checked in the browser. The list of wallets it speaks of comes from the server; bntrack counts for itself.
import * as fmt from "./format.js";

const EVERY = 10_000;
const MADE = "zycord.proofs.v1"; // what this browser proved: two proofs of one key can be seen to belong together
const PPM = 1_000_000;
const DAY = 86_400;

// gain and fall write a result in PPM, rounded against the trader.
export const gain = (ppm) => { const v = Math.floor(ppm / 1000) / 10; return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`; };
export const fall = (ppm) => `${(Math.ceil(ppm / 1000) / 10).toFixed(1)}%`;

// can lists the claims for a period that hide their maker, the strongest first, as the server sends them.
export const can = (mine, days) => mine.offers.filter((o) => o.days === days);

// keep changes one part of a choice and brings the others as near to it as there is an offer.
export function choose(list, now, key, value) {
  const want = { ...now, [key]: value }, off = (o) => ["floor", "gain", "fall"].reduce((n, k) => n + (String(o[k]) === String(want[k]) ? 0 : 1), 0);
  return list.filter((o) => String(o[key]) === String(value)).sort((a, b) => off(a) - off(b))[0] || now;
}

// hidden are the keys that a proof's maker can well have: most people claim the most they can, so it is those of its part for whom this
// is the strongest claim.
export const hidden = (crowd, places) => new Set(places.filter((i) => crowd.best[i]).map((i) => crowd.keys[i]));

// together are the keys that fit all of the proofs.
export const together = (sets) => new Set([...(sets[0] || [])].filter((k) => sets.every((s) => s.has(k))));

// proofOf takes over from a stranger's proof only what belongs in one. The checking program reads "Name" as "name", so with both in it, the
// page would show one name and the signature could be right for the other.
export function proofOf(raw) {
  const whole = ["day", "days", "floor", "gain", "fall", "part"], text = ["name", "t", "c"];
  if (!whole.every((k) => Number.isSafeInteger(raw?.[k])) || !text.every((k) => typeof raw[k] === "string") || !Array.isArray(raw.s) || !raw.s.every((v) => typeof v === "string")) throw new SyntaxError("This file is not a proof.");
  return Object.fromEntries([...whole, ...text, "s"].map((k) => [k, raw[k]]));
}

// sentence makes one of a reason that a program gave.
export const sentence = (t) => { const s = String(t).trim(); return s && s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : "."); };

const same = (a, b) => Boolean(b) && a.toLowerCase() === b.toLowerCase();

export const period = (s) => [(s.day - s.days + 1) * DAY, s.day * DAY];
const dayText = (unix) => new Date(unix * 1000).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });

// where reads the page's address: #/record/ID shows one.
export const where = (hash) => /^#\/?record\/([0-9a-f]+)$/.exec(hash)?.[1] || null;

export function recordPage({ h, S, api, post, ask, modal, toast, draw, signer, unlockKey, needAccount, tusd, live, store = globalThis.localStorage }) {
  const V = { at: 0, list: null, mine: null, of: null, error: "", wait: null, one: null, id: null, rounds: {}, roundsAt: 0, signedAt: 0, floor: 1, days: 0, pick: null, more: false, busy: false, saved: null, files: 0, typed: { recordName: "", proofName: "" } }; // typed: a redraw must not empty a field
  const vault = () => [S.cfg.chainId, S.cfg.vault];
  const usd = (v) => `${tusd(v, 0)} tUSD`;
  const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${tusd(Math.abs(v))} tUSD`;

  // ask the server; while it still counts, there is no answer, and the page says how far it is.
  async function get(path) {
    const out = await api(path);
    if (out.reading) { V.wait = out; throw new Error("The server is still counting. Try again in a moment."); }
    V.wait = null;
    if (out.error) throw new Error(out.error);
    return out;
  }

  async function refresh(now = false) {
    const id = where(location.hash);
    if (id !== V.id) { V.id = id; V.one = null; V.at = 0; }
    if (!now && Date.now() - V.at < EVERY) return;
    V.at = Date.now();
    try {
      if (id) return await readOne(id);
      V.list = await get("api/record/list");
      if (S.box && S.account?.found) {
        const { x, y } = S.box, got = await get(`api/record?x=${x}&y=${y}`);
        if (S.box?.x === x) { if (V.of !== x) { V.of = x; V.pick = null; V.days = 0; } V.mine = got; if (!got.found) V.at = Date.now() - EVERY + 3000; } // a new account comes with the next batch
      }
      V.error = "";
    } catch (e) { V.error = V.wait ? "" : e.message; }
  }

  async function readOne(id) {
    if (V.one?.id === id && V.one.state) return;
    let one;
    try {
      one = { id, e: await get(`api/record/${id}`) };
    } catch (e) { if (V.id === id && !V.wait) V.one = { id, state: "none", why: e.message }; return; }
    try {
      if (one.e.proof) {
        one.e.proof = proofOf(one.e.proof);
        one.size = (await signer.checkUnnamed(...vault(), { proof: one.e.proof, keys: one.e.keys || [] })).size;
      } else await signer.checkNamed(...vault(), one.e.shown);
      one.state = "ok";
    } catch (e) { one.state = "bad"; one.why = e.message; }
    if (V.id === id) V.one = one;
  }

  const mine = () => (S.account?.found && V.of === S.box?.x ? V.mine : null);
  const made = () => { try { return JSON.parse(store.getItem(MADE)) || []; } catch { return []; } };

  // ---- making a proof

  const query = (s) => `api/record/crowd?${["day", "days", "floor", "gain", "fall"].map((k) => `${k}=${Number(s[k])}`).join("&")}`;
  const only = ({ day, days, floor, gain, fall, part = 0, name }) => ({ day, days, floor, gain, fall, part, name });

  // enough works out who fits this proof and all the earlier ones of the same key.
  async function enough(s, crowd, key) {
    const { mark } = await signer.mark(key, ...vault());
    const seen = new Map();
    for (const o of [...V.list.filter((e) => e.mark === mark).map((e) => e.say), ...made().filter((e) => e.mark === mark).map((e) => e.say)]) seen.set(JSON.stringify(only(o)), only(o));
    const sets = [], add = async (say, c) => sets.push(hidden(c, (await signer.crowdPart(...vault(), { proof: say, keys: c.keys })).places));
    await add(s, crowd);
    for (const o of seen.values()) await add(o, await get(query(o)));
    return { mark, left: together(sets).size, earlier: seen.size };
  }

  async function prove(name) {
    const m = mine(), o = V.pick;
    if (!name) { toast("Enter the name for the proof: the one your readers know you by.", "bad"); return; }
    if (!(await ask("Make this proof?", [h("p", {}, claim({ ...o, day: m.day })),
      h("ul", {}, h("li", {}, "Nobody learns from it which of these wallets is yours. But whoever knows more about you may rule out some of them."),
        h("li", {}, "Your next proofs with this account can be seen to come from the same person as this one. This page makes none that would give you away together, but it only knows those that are public or were made in this browser."),
        h("li", {}, "Once somebody has it, it cannot be called back. If computers become strong enough one day, they could find out from it who made it.")),
      same(name, m.shown?.name) || same(name, m.wallet) ? h("div", { class: "note bad" }, "This name belongs to your wallet itself. It would tell everybody which wallet is yours.") : null], { confirm: "Make the proof" }))) return;
    V.busy = true;
    try {
      const key = await unlockKey(), s = only({ ...o, day: m.day, name });
      draw();
      const crowd = await get(query(s));
      const placed = await signer.prove(key, ...vault(), { proof: s, keys: crowd.keys });
      const fits = await enough({ ...s, part: placed.proof.part }, crowd, key);
      if (fits.left < crowd.few) throw new Error(fits.earlier ? `Together with your earlier proofs only ${fits.left} wallets fit, and at least ${crowd.few} are needed. Choose the same period and result as before.` : `Only ${fits.left} wallets fit now, and at least ${crowd.few} are needed. Choose a lower result.`);
      await signer.checkUnnamed(...vault(), { proof: placed.proof, keys: crowd.keys });
      try { store.setItem(MADE, JSON.stringify([...made(), { mark: fits.mark, say: only(placed.proof) }].slice(-50))); } catch { /* full: the server still knows the public ones */ }
      done(placed);
    } catch (e) { toast(sentence(e.message), "bad"); }
    V.busy = false;
    draw();
  }

  function save(proof, id) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(proof)], { type: "application/json" }));
    const a = h("a", { href: url, download: `zycord-demo-proof-${id.slice(0, 8)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function done({ proof, id }) {
    const m = modal(h("h2", {}, "Your proof is ready"), h("p", {}, claim(proof)),
      h("p", { class: "muted" }, "On a real exchange, everybody could open a public proof by its address. Here only you see it, until you reload the page. You can also save it as a file."),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", id: "saveProof", onclick: () => save(proof, id) }, "Save the proof"),
        h("button", { class: "btn", type: "button", id: "publishProof", onclick: async (e) => {
          e.target.disabled = true;
          try {
            const out = await post("api/record", { proof });
            if (out.error || out.reading) throw new Error(out.error || "The server is still counting. Try again in a moment.");
            m.close();
            V.at = 0;
            location.hash = `#/record/${out.id}`;
          } catch (err) { toast(sentence(err.message), "bad"); e.target.disabled = false; }
        } }, "Make it public"), h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Close")));
  }

  // open checks a proof from a file.
  async function open(file) {
    const n = ++V.files;
    let says;
    try {
      const proof = proofOf(JSON.parse(await file.text()));
      const crowd = await get(query(proof));
      const { id, size } = await signer.checkUnnamed(...vault(), { proof, keys: crowd.keys });
      says = { say: proof, crowd: size, id };
    } catch (e) { says = { why: e instanceof SyntaxError ? "This file is not a proof." : e.message }; }
    if (n !== V.files) return; // another file was opened meanwhile
    V.saved = { ...says, n };
    draw();
  }

  // ---- a record with a name

  async function show(name) {
    const m = mine();
    if (name === "" && !m.shown) { toast("Enter a name first.", "bad"); return; }
    if (name && !(await ask("Show your record to everybody?", [h("p", {}, `Everybody will see the results of your wallet from its first day on, under the name "${name}", and later losses too.`),
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, "It says which account is yours. Whoever knows that can work out all your trades and positions from the public data, the past ones and those to come. Taking the record down does not take that back."))], { confirm: "Show it" }))) return;
    try {
      const key = await unlockKey(), named = { acct: S.account.index, name, at: Math.max(Math.floor(Date.now() / 1000), (m.shown?.at || 0) + 1, V.signedAt + 1) }; // the later one counts, also within one second
      const { sig } = await signer.signNamed(key, ...vault(), named);
      const out = await post("api/record", { named, sig });
      if (out.error || out.reading) throw new Error(out.error || "The server is still counting. Try again in a moment.");
      V.signedAt = named.at;
      toast(name ? "Your record is public." : "Your record is taken down.", "ok");
      await refresh(true);
    } catch (e) { toast(sentence(e.message), "bad"); }
    draw();
  }

  // ---- what is shown

  const sign = (v) => (v > 0 ? "gain" : v < 0 ? "loss" : "");
  function claim(s) {
    const [from, to] = period(s);
    return `At least ${s.gain}% in the ${s.days} days from ${dayText(from)} to ${dayText(to)}, ${s.fall < 100 ? `never more than ${s.fall}% below its highest point in that time` : "whatever the falls on the way"}, counted on at least ${usd(s.floor)}.`;
  }

  // limits stands next to every record: what it does not prove.
  const limits = (named) => h("div", { class: "small mt limits" }, h("h3", {}, "What this does not prove"), h("ul", { class: "muted" },
    h("li", { "data-both": "" }, "That this person has no other wallet. Anybody can have ten and show the best one."),
    h("li", { "data-both": "" }, "That the profit was won from others. Somebody with two wallets can bet both ways, and one of them wins. A long time says more than a short one."),
    h("li", { "data-both": "" }, "That they traded themselves. A key can be lent or sold."),
    h("li", { "data-both": "" }, named ? "That the name is right. Nobody checks it." : "That the name it is made out to is right. Nobody checks it."),
    h("li", { "data-both": "" }, "What comes next. Good results in the past say nothing about the future.")));

  const seg = (id, label, options, now, pick) => h("div", { class: "seg many", id, role: "group", "aria-label": label }, options.map(([v, text]) =>
    h("button", { type: "button", class: String(v) === String(now) ? "on" : "", "aria-pressed": String(String(v) === String(now)), onclick: () => { pick(v); draw(); } }, text)));

  function results(r, own) {
    if (!r.since) return h("div", { class: "empty" }, "There is nothing to count yet. A record begins with the first money in the account, and shows once that day is over (UTC).");
    const veil = own ? S.veil : (t) => t, f = V.floor;
    const line = (name, x) => h("tr", {}, h("td", {}, name), x ? [h("td", { class: `num ${sign(x.gain)}` }, gain(x.gain)), h("td", { class: "num" }, fall(x.fall)), h("td", { class: "num" }, h("span", {}, veil(signed(x.dollars))))] : h("td", { class: "muted", colspan: "3" }, "the record is not that old"));
    const months = r.months[f], shown = V.more ? months : months.slice(0, 6);
    return [h("div", { class: "row-btns start mb" }, h("span", { class: "muted small" }, "Counted on at least"), seg("recordFloor", "Counted on at least", r.floors.map((v, i) => [i, usd(v)]), f, (i) => { V.floor = i; })),
      h("div", { class: "table-wrap" }, h("table", { id: "results" },
        h("tr", {}, h("th", {}, "Period"), h("th", { class: "num" }, "Result"), h("th", { class: "num" }, "Deepest fall"), h("th", { class: "num" }, "Won or lost")),
        line(`Since ${dayText(r.since)}`, r.all[f]),
        [30, 90, 180, 365].map((n, i) => line(`The last ${n} days`, r.last[i]?.[f])),
        shown.map((m) => line(new Date(m.time * 1000).toISOString().slice(0, 7), m)))),
      months.length > shown.length ? h("button", { class: "btn btn-ghost mt", type: "button", onclick: () => { V.more = true; draw(); } }, "Show more") : null,
      r.earlier.length ? h("p", { class: "hint", id: "earlier" }, "An earlier record ended because the price of something in the wallet was missing or jumped. It is not counted here: ", h("span", {}, r.earlier.map((x, i) => [i ? " · " : "", h("span", {}, dayText(x.from)), " – ", h("span", {}, dayText(x.to - 1))])), ".") : null,
      h("p", { class: "hint" }, `Up to ${dayText(r.to - 1)}. Money paid in or taken out is no result. Fees, funding and open positions are in it. ${r.accounts > 1 ? `All ${r.accounts} accounts of the wallet count together. ` : ""}Its accounts traded, paid or were paid on ${r.active} days.`),
      h("p", { class: "hint" }, "With less money than the amount above, the rest counts as if it lay idle. The deepest fall is how far the result was at worst below its own highest point in the same time.")];
  }

  function nameCard(m) {
    let input;
    return h("div", { class: "card", id: "withName" }, h("h2", {}, "With a name"),
      h("p", { class: "muted" }, "Everybody sees the exact results of your wallet from its first day on, and what comes later. Nothing can be left out."),
      m.shown ? h("p", {}, "Public as ", h("b", { translate: "no" }, m.shown.name), ". ", h("a", { href: `#/record/${m.home}` }, "Open it")) : null,
      h("div", { class: "note warn" }, h("div", { "data-both": "" }, "It tells everybody which account is yours, and with that all your trades.")),
      h("label", { class: "field mt" }, h("span", {}, "The name to show"), h("div", { class: "input" }, input = h("input", { maxlength: "60", autocomplete: "off", "data-keep": "recordName", value: V.typed.recordName, oninput: () => { V.typed.recordName = input.value; }, placeholder: "Your name or nickname" }))),
      h("div", { class: "row-btns" }, h("button", { class: "btn btn-ghost", type: "button", id: "showRecord", onclick: () => show(input.value.trim()) }, m.shown ? "Change the name" : "Show my record"),
        m.shown ? h("button", { class: "btn btn-ghost", type: "button", id: "hideRecord", onclick: () => show("") }, "Take it down") : null));
  }

  function proofCard(m) {
    const lengths = [365, 180, 90, 30].filter((d) => can(m, d).length);
    const head = [h("h2", {}, "Without a name"), h("p", { class: "muted" }, "Your readers learn that one of many wallets is yours, and that every one of them did at least this well. They do not learn which one, so your trades stay unknown.")];
    if (!lengths.length) {
      return h("div", { class: "card", id: "withoutName" }, head, h("div", { class: "note info" }, m.alone ? `No proof would hide you right now. For each one that you could make, fewer than ${m.few} wallets would make the same.` :
        "There is nothing to prove yet. It takes 30 whole days with money in the account before them, and no loss."));
    }
    if (!lengths.includes(V.days)) { V.pick = m.offers.find((o) => o.best) || m.offers[0]; V.days = V.pick.days; }
    const list = can(m, V.days);
    V.pick = list.find((o) => V.pick && ["floor", "gain", "fall"].every((k) => o[k] === V.pick[k])) || list[0];
    const o = V.pick, set = (k, v) => { V.pick = choose(list, o, k, v); draw(); };
    const values = (k) => [...new Set(list.map((x) => x[k]))].sort((a, b) => Number(a) - Number(b));
    const select = (id, label, k, text) => h("label", { class: "field" }, h("span", {}, label), h("select", { class: "coin", id, "data-coin": id, onchange: (e) => set(k, Number(e.target.value)) }, values(k).map((v) => h("option", { value: String(v), selected: v === o[k] ? true : null }, text(v)))));
    let input;
    const other = m.face !== S.account.index;
    return h("div", { class: "card", id: "withoutName" }, head,
      h("div", { class: "field mb" }, h("div", { class: "label" }, "Period"), seg("proofDays", "Period", [...lengths].reverse().map((d) => [d, `${d} days`]), V.days, (d) => { V.days = d; V.pick = null; })),
      h("div", { class: "grid g3" }, select("proofGain", "Result, at least", "gain", (v) => `${v}%`), select("proofFall", "Fall, at most", "fall", (v) => (v < 100 ? `${v}%` : "not said")), select("proofFloor", "Counted on at least", "floor", usd)),
      h("p", { id: "proofCrowd" }, h("b", {}, `${o.crowd} wallets`), ` meet this. For ${o.hides} of them it is the strongest proof that they can make here.`),
      h("label", { class: "field" }, h("span", {}, "Made out to"), h("div", { class: "input" }, input = h("input", { maxlength: "60", autocomplete: "off", "data-keep": "proofName", value: V.typed.proofName, oninput: () => { V.typed.proofName = input.value; }, placeholder: "The name your readers know" }))),
      h("p", { class: "hint" }, "Nobody else can use the proof under another name. To have it beside the rounds of shared vaults that you lead with another wallet, enter that wallet's full address."),
      other ? h("div", { class: "note info" }, `Your wallet's proofs are made with the key of account #${m.face}. Switch to it under Accounts.`) : null,
      h("button", { class: "btn", type: "button", id: "makeProof", disabled: V.busy || other || !m.face ? true : null, onclick: () => prove(input.value.trim()) }, V.busy ? "Making the proof…" : "Make the proof"));
  }

  const waiting = () => h("div", { class: "note info", id: "recordWait" }, `The server is counting the published batches: ${V.wait.read} of ${V.wait.of} so far. The records show when it is done.`);
  const sandbox = () => (live() ? null : h("div", { class: "note info mb" }, "Only in this demo: the other traders and the time before today are made up, for your wallet too. The proofs are really worked out, but they say nothing about real trading. Nobody else sees what you make public here, and a saved proof can only be checked until you reload the page."));

  function entries() {
    if (!V.list) return h("div", { class: "loading" }, "Loading…");
    if (!V.list.length) return h("p", { class: "muted" }, "Nobody has made anything public yet.");
    return h("div", { class: "table-wrap" }, h("table", { id: "recordList" }, h("tr", {}, h("th", {}, "Name"), h("th", {}, "What it shows"), h("th", {}, "")),
      V.list.map((e) => h("tr", {}, h("td", { translate: "no" }, h("b", {}, e.say ? e.say.name : e.shown.name)),
        h("td", {}, e.say ? [h("span", { class: "pill blue" }, "Without account"), ` ${claim(e.say)} One of ${e.crowd} wallets.`] :
          [h("span", { class: "pill ok" }, "With account"), " ", e.record.since ? `${gain(e.record.all[V.floor].gain)} since ${dayText(e.record.since)}, deepest fall ${fall(e.record.all[V.floor].fall)}.` : "Nothing counted yet."]),
        h("td", {}, h("a", { href: `#/record/${e.id || e.shown.home}` }, "Open"))))));
  }

  function fileCard() {
    const input = h("input", { type: "file", id: "proofFile", accept: ".json,application/json", hidden: true, onchange: (e) => { const f = e.target.files[0]; if (f) open(f); } });
    const v = V.saved;
    return h("div", { class: "card", id: "openProof" }, h("h2", {}, "Somebody sent you a proof?"), h("p", { class: "muted" }, "Open the file, and your browser checks it."), input,
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => input.click() }, "Open a file"),
      v ? (v.why ? h("div", { class: "note bad mt", id: "fileSays", "data-n": v.n }, h("div", {}, h("b", {}, "This proves nothing. "), sentence(v.why))) : h("div", { class: "mt", id: "fileSays", "data-n": v.n }, proofSays(v.say, v.crowd), limits(false))) : null);
  }

  const proofSays = (say, crowd) => [h("div", { class: "note ok" }, h("div", {}, h("b", {}, "The proof is right. "), "Your browser checked the signature.")),
    h("dl", { class: "kv mt says" }, h("dt", {}, "Made out to"), h("dd", { translate: "no" }, say.name),
      h("dt", {}, "Result"), h("dd", {}, `at least ${say.gain}%`), h("dt", {}, "Period"), h("dd", {}, `${say.days} days, ${dayText(period(say)[0])} to ${dayText(period(say)[1])}`),
      h("dt", {}, "Deepest fall"), h("dd", {}, say.fall < 100 ? `at most ${say.fall}%` : "not said"), h("dt", {}, "Counted on at least"), h("dd", {}, usd(say.floor)),
      h("dt", {}, "Whose it is"), h("dd", {}, `one of ${crowd} wallets`)),
    h("p", { class: "hint" }, `${crowd} wallets did at least this well in that time. The proof shows that its maker holds the key of one of them, and it does not say which.`)];

  function oneView() {
    const o = V.one, back = h("p", {}, h("a", { href: "#/record" }, "All records"));
    if (V.wait) return h("div", { id: "record" }, h("h1", {}, "Track record"), waiting());
    if (!o) return h("div", { id: "record" }, h("h1", {}, "Track record"), h("div", { class: "loading" }, "Checking…"));
    if (o.state === "none") return h("div", { id: "record" }, h("h1", {}, "Track record"), h("div", { class: "note bad" }, sentence(o.why)), back);
    const e = o.e, bad = o.state === "bad" ? h("div", { class: "note bad", id: "oneSays" }, h("div", {}, h("b", {}, "This proves nothing. "), sentence(o.why))) : null;
    if (e.proof) {
      return h("div", { id: "record", "data-state": o.state }, h("h1", {}, "A proof without a name"), sandbox(),
        h("div", { class: "card", id: "one" }, bad || proofSays(e.proof, o.size),
          !bad && e.same?.length ? h("div", { class: "note info", id: "sameMaker" }, h("div", {}, "The same person also made: ", h("span", { translate: "no" }, e.same.map((id, i) => [i ? ", " : "", h("a", { class: "mono", href: `#/record/${id}` }, id.slice(0, 6))])), ". If the names differ, ask why.")) : null,
          limits(false),
          h("h3", { class: "mt" }, "Do not believe this server?"), h("p", { class: "muted small" }, "The list of these wallets comes from this server. The program bntrack works it out by itself from the published batches and checks this proof."),
          bad ? null : h("button", { class: "btn btn-ghost", type: "button", onclick: () => save(e.proof, e.id) }, "Save the proof")), back);
    }
    return h("div", { id: "record", "data-state": o.state }, h("h1", { translate: "no" }, e.shown.name), sandbox(),
      h("div", { class: "card", id: "one" }, bad || [h("div", { class: "note ok mb" }, h("div", {}, h("b", {}, "Signed by the account's owner. "), `Account #${e.shown.acct}, wallet `, h("span", { class: "mono wrap", translate: "no" }, e.wallet), ".")), results(e.record, false)],
        limits(true),
        h("h3", { class: "mt" }, "Do not believe this server?"), h("p", { class: "muted small" }, "Your browser checked who signed, but the results come from this server. The program bntrack works them out by itself from the published batches.")), back);
  }

  function view() {
    const id = where(location.hash);
    if (id) return id === V.id ? oneView() : h("div", { id: "record" }, h("div", { class: "loading" }, "Checking…"));
    const m = mine(), stop = needAccount();
    return h("div", { id: "record" }, h("h1", {}, "Track record"),
      h("p", { class: "lead" }, "Show how well you really traded. The results are counted from the published batches, so nobody has to take your word for it."),
      sandbox(), V.error ? h("div", { class: "note bad mb" }, sentence(V.error)) : null, V.wait ? waiting() : [
        stop ? h("div", { class: "mb" }, stop) : !m ? h("div", { class: "loading" }, "Loading…") : m.round ? h("div", { class: "note info mb" }, "This is the account of a shared vault's round. Its results stand on the page Shared vaults.") :
          !m.found ? h("div", { class: "note info mb" }, "Your account shows here once a batch has it.") : [
            h("div", { class: "card mb", id: "ownRecord" }, h("h2", {}, "Your results"), h("p", { class: "muted small" }, "Only you see this here, as long as you do not show it."), results(m.record, true)),
            h("div", { class: "grid g2" }, proofCard(m), nameCard(m))],
        h("div", { class: "card mt" }, h("h2", {}, "What traders show"), entries(), V.list?.filter((e) => e.shown).length >= 200 ? h("p", { class: "hint" }, "Of the records with a name only the newest 200 are listed. The others open by their address.") : null, V.list?.length ? limits(false) : null), fileCard()]);
  }

  // ---- for the page Shared vaults

  async function refreshRounds() {
    if (!S.cfg.record || Date.now() - V.roundsAt < EVERY) return;
    V.roundsAt = Date.now();
    try { const out = await api("api/record/rounds"); if (!out.reading && !out.error) V.rounds = out; } catch { /* what it last knew stays */ }
  }

  // ofRound is what is known of a round beyond what the round's contract says.
  function ofRound(r) {
    const x = V.rounds[r.n];
    if (!x) return null;
    return [x.result && r.state !== "open" ? [h("dt", {}, "Deepest fall on the way"), h("dd", { "data-fall": "" }, fall(x.result.fall))] : null,
      x.record ? [h("dt", {}, "The leader's results"), h("dd", { "data-shows": "" }, h("a", { href: `#/record/${x.record}` }, "Track record"))] : null,
      x.proofs?.length ? [h("dt", {}, "Proofs made out to the leader"), h("dd", { "data-told": "" }, x.proofs.map((id, i) => [i ? ", " : "", h("a", { href: `#/record/${id}` }, "Proof without a name")]))] : null];
  }

  return { view, refresh, refreshRounds, ofRound };
}

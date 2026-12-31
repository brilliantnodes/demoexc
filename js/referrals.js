// What the trader pays and why, the discount for keeping ZCD in your account, and referrals
// (specs/operator-v0.19.md). A referral code is the number of an account of whoever refers. The first is on the page on
// fees, the other two are on the page Rewards (rewards.js).
import { coins } from "./savings.js";

const STORE = "zycord.referral.v1";

// codeIn is the referral code in a link's hash ("#/start?ref=12") or in what somebody typed, "" if there is none.
export function codeIn(text) {
  const s = String(text ?? "").trim();
  const m = /[?&]ref=([1-9]\d{0,7})(?:&|$)/.exec(s) || /^#?([1-9]\d{0,7})$/.exec(s);
  return m ? m[1] : "";
}

// percent shows basis points: 500 is 5%.
export const percent = (bps) => `${Number(bps) / 100}%`;

// rate shows a fee exactly: 6720 of 10,000,000 is 0.0672%.
export const rate = (r, den) => `${Number(((Number(r) / Number(den)) * 100).toFixed(5))}%`;

// referralsPart builds the cards out of what app.js hands it.
export function referralsPart({ h, S, api, post, zcd, tusd, unlockKey, sign, toast, draw, store = globalThis.localStorage }) {
  const R = { table: null, mine: null, of: null, busy: false, err: "", errOf: null }; // err: why account errOf's last code was not taken
  const code = () => { try { return codeIn(store.getItem(STORE)); } catch { return ""; } };
  const forget = () => { try { store.removeItem(STORE); } catch { /* it is asked again */ } };

  // arrive keeps the code of the link that brought the visitor, until they have an account to use it with.
  function arrive(hash) {
    const c = codeIn(hash);
    if (!c) return;
    try { store.setItem(STORE, c); } catch { /* they can type it */ }
  }

  async function refresh() {
    try {
      R.table ||= await api("api/op/v1/fees");
      if (!S.box || !S.account?.found) { R.mine = null; return; }
      const { x, y } = S.box;
      const mine = await api(`api/fees?x=${x}&y=${y}`);
      if (S.box?.x === x) { R.mine = mine; R.of = x; }
      if (mine?.referral) forget();
    } catch { /* keep what the page last knew */ }
  }

  const mine = () => (S.account?.found && R.of === S.box?.x ? R.mine : null);

  // The page may draw the card anew before the answer is here, so what became of it is kept in R.
  const failed = () => (R.errOf === S.account?.index ? R.err : "");
  let err, btn; // of the card on the page
  const say = (busy, text) => { Object.assign(R, { busy, err: text, errOf: S.account?.index }); err.textContent = text; btn.disabled = busy; };
  async function use(input) {
    const c = codeIn(input.value);
    if (!c) { say(false, "A referral code is a number, such as 12."); return; }
    say(true, "");
    try {
      const key = await unlockKey();
      const acct = S.account.index, by = Number(c);
      const { sig } = await sign(key, { acct, by });
      const rc = await post("api/op/v1/referral", { acct, by, sig });
      if (!rc.ok) throw new Error(`Not accepted: ${rc.reason}.`);
      forget();
      toast(`Code ${c} is in use. You pay less from now on.`, "ok");
      await refresh();
      R.busy = false;
      draw();
    } catch (e) { say(false, e.message); }
  }

  function mineCard(f) {
    const den = S.cfg.fees.den;
    const pair = (t, m) => `${rate(t, den)} / ${rate(m, den)}`;
    const off = [f.holdOff ? `${percent(f.holdOff)} for the ZCD you keep here` : "", f.refOff ? `${percent(f.refOff)} for your referral code` : ""].filter(Boolean);
    return h("div", { class: "card", id: "myFees" }, h("h2", {}, "What you pay now"),
      h("dl", { class: "kv" },
        h("dt", {}, "Spot, taker / maker"), h("dd", {}, pair(f.spotTaker, f.spotMaker)),
        S.cfg.futures.length ? [h("dt", {}, "Futures, taker / maker"), h("dd", {}, pair(f.perpTaker, f.perpMaker))] : null,
        h("dt", {}, "Your 14-day volume"), h("dd", {}, `${S.veil(tusd(f.volume, 0))} tUSD`)),
      h("p", { class: "hint" }, off.length ? `Already taken off: ${off.join(" and ")}.` : "No discount yet.",
        f.accounts.length > 1 ? ` Your ${f.accounts.length} accounts count together.` : "", " ", h("a", { href: "#/rewards" }, "What else lowers your fees")));
  }

  // holdCard is the discount for keeping ZCD. meter(done, label) draws how much of the way to the next step is there.
  function holdCard(meter) {
    const hold = R.table.hold || [], f = mine(), have = f?.have ?? f?.held; // an older operator does not say what is there
    if (!hold.length) return null;
    const c = f ? coins(hold, have, f.held) : null;
    return h("div", { class: "card", id: "holding" }, h("h2", {}, "Keep ZCD, pay less"),
      f ? [h("dl", { class: "kv" },
        h("dt", {}, "ZCD you keep here"), h("dd", {}, S.veil(zcd(have))),
        h("dt", {}, "Of these count today"), h("dd", {}, S.veil(zcd(f.held))),
        h("dt", {}, "Off your fees now"), h("dd", { id: "holdNow" }, percent(f.holdOff)),
        c.next ? [h("dt", {}, `Still missing for ${percent(c.next.off)}`), h("dd", { id: "holdLeft" }, `${S.veil(zcd(c.left))} ZCD`)] : null),
        meter(c.done, "The way to the next discount"),
        c.waits ? h("p", { class: "hint", id: "holdWaits" }, `You keep enough for ${percent(c.waits.off)}. It comes off once the coins have been here for a week.`) : null,
        c.next ? null : h("p", { class: "hint" }, "There is no higher discount.")] : null,
      h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "ZCD in your account"), h("th", { class: "num" }, "Off your fees")),
        hold.map((t) => h("tr", { class: f && f.holdOff === t.off ? "mine" : "" }, h("td", {}, `From ${zcd(t.least, 0)}`), h("td", { class: "num" }, percent(t.off)))))),
      h("p", { class: "hint" }, "The smallest amount you held in the last seven days counts, so new coins count after a week. Nothing is locked: you can trade or withdraw them at any time."));
  }

  function referCard() {
    const t = R.table, f = mine();
    if (!t.refereeOff && !t.referrerShare) return null;
    const open = f && S.account.inTree;
    const link = f ? `${location.origin}${location.pathname}#/start?ref=${f.accounts[0]}` : "";
    let input;
    return h("div", { class: "card", id: "referral" }, h("h2", {}, "Bring a friend"),
      h("p", { class: "muted" }, "This only shows how the software would do it. A link from this demo opens another empty demo: nobody pays or earns anything."),
      h("p", {}, `Your friend pays ${percent(t.refereeOff)} less on the first ${tusd(t.refereeVolume, 0)} tUSD of trades. You get ${percent(t.referrerShare)} of the fees they pay, as credit against your own.`),
      f ? h("div", {},
        h("label", { class: "field" }, h("span", {}, `Your link. Your code is ${f.accounts[0]}`),
          h("div", { class: "input" }, h("input", { class: "mono small", readonly: true, value: link, id: "refLink", "aria-label": "Your referral link", onfocus: (e) => e.target.select() }),
            h("button", { class: "btn-link", type: "button", onclick: () => navigator.clipboard.writeText(link).then(() => toast("Link copied.", "ok"), () => toast("Select the link and copy it.", "bad")) }, "Copy"))),
        h("dl", { class: "kv" },
          h("dt", {}, "Friends"), h("dd", {}, String(f.credit.friends)),
          h("dt", {}, "Credit earned"), h("dd", {}, `${S.veil(tusd(f.credit.earned))} tUSD`),
          h("dt", {}, "Still to use"), h("dd", {}, `${S.veil(tusd(Math.max(0, f.credit.left)))} tUSD`)),
        h("p", { class: "hint" }, "Credit pays your taker fees by itself. It cannot be withdrawn.")) : h("p", { class: "muted" }, "Open an account to get your own link."),
      f?.referral ? h("div", { class: "note ok mt" }, h("div", {}, `You used code ${f.referral.by}. `, f.refOff ? `${S.veil(tusd(Math.max(0, t.refereeVolume - f.referral.volume), 0))} tUSD of trades are left at the lower fee.` : "You have traded all that it was good for.")) :
        open ? h("div", { class: "mt" },
          h("label", { class: "field" }, h("span", {}, "Somebody brought you? Their code"),
            h("div", { class: "input" }, input = h("input", { inputmode: "numeric", autocomplete: "off", placeholder: "12", value: code(), "data-keep": "refCode" }),
              btn = h("button", { class: "btn-link", type: "button", disabled: R.busy || null, onclick: () => use(input) }, "Use it"))),
          err = h("div", { class: "err" }, failed()), h("p", { class: "hint" }, "Once for each wallet. It cannot be changed later.")) :
          code() ? h("p", { class: "hint" }, `You came with code ${code()}. You can use it here once your account is open.`) : null);
  }

  // feesCard is for the page on fees; reminder is a line for other pages while a code waits to be used.
  const ready = () => !!R.table;
  const any = () => !!(R.table?.hold?.length || R.table?.refereeOff || R.table?.referrerShare); // the exchange may have none
  const feesCard = () => { const f = mine(); return f ? h("div", { class: "mb" }, mineCard(f)) : null; };
  const reminder = () => (code() && S.account?.inTree && !mine()?.referral ?
    h("div", { class: "note info mb", id: "refReminder" }, h("div", {}, `You came with referral code ${code()}. `, h("a", { href: "#/rewards" }, "Use it to pay less"))) : null);

  return { arrive, refresh, ready, any, mine, feesCard, holdCard, referCard, reminder };
}

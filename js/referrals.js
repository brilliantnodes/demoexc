// What the trader pays and why, the discount for keeping ZCD in your account, and referrals
// (specs/operator-v0.19.md). A referral code is the number of an account of whoever refers.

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

// next is the step of the holding discount above what counts now, null at the top.
export function next(hold, held) {
  return (hold || []).find((t) => BigInt(t.least) > BigInt(held)) || null;
}

// referralsPart builds the cards for the page on fees out of what app.js hands it.
export function referralsPart({ h, S, api, post, zcd, tusd, unlockKey, sign, toast, draw, store = globalThis.localStorage }) {
  const R = { table: null, mine: null, of: null };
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

  async function use(input, err, btn) {
    const c = codeIn(input.value);
    err.textContent = "";
    if (!c) { err.textContent = "A referral code is a number, such as 12."; return; }
    btn.disabled = true;
    try {
      const key = await unlockKey();
      const acct = S.account.index, by = Number(c);
      const { sig } = await sign(key, { acct, by });
      const rc = await post("api/op/v1/referral", { acct, by, sig });
      if (!rc.ok) throw new Error(`Not accepted: ${rc.reason}.`);
      forget();
      toast(`Code ${c} is in use. You pay less from now on.`, "ok");
      await refresh();
      draw();
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  }

  function mineCard(f) {
    const den = S.cfg.fees.den;
    const pair = (t, m) => `${rate(t, den)} / ${rate(m, den)}`;
    const off = [f.holdOff ? `${percent(f.holdOff)} for the ZCD you keep here` : "", f.refOff ? `${percent(f.refOff)} for your referral code` : ""].filter(Boolean);
    return h("div", { class: "card", id: "myFees" }, h("h2", {}, "What you pay now"),
      h("dl", { class: "kv" },
        h("dt", {}, "Spot, taker / maker"), h("dd", {}, pair(f.spotTaker, f.spotMaker)),
        S.cfg.futures.length ? [h("dt", {}, "Futures, taker / maker"), h("dd", {}, pair(f.perpTaker, f.perpMaker))] : null,
        h("dt", {}, "Your 14-day volume"), h("dd", {}, `${tusd(f.volume, 0)} tUSD`)),
      h("p", { class: "hint" }, off.length ? `Already taken off: ${off.join(" and ")}.` : "No discount yet.",
        f.accounts.length > 1 ? ` Your ${f.accounts.length} accounts count together.` : ""));
  }

  function holdCard(f) {
    const hold = R.table.hold || [];
    if (!hold.length) return null;
    const up = f ? next(hold, f.held) : null;
    return h("div", { class: "card", id: "holding" }, h("h2", {}, "Keep ZCD, pay less"),
      h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "ZCD in your account"), h("th", { class: "num" }, "Off your fees")),
        hold.map((t) => h("tr", { class: f && f.holdOff === t.off ? "mine" : "" }, h("td", {}, `From ${zcd(t.least, 0)}`), h("td", { class: "num" }, percent(t.off)))))),
      f ? h("p", { class: "hint" }, `${zcd(f.held)} ZCD of yours count.`, up ? ` From ${zcd(up.least, 0)} you pay ${percent(up.off)} less.` : "") : null,
      h("p", { class: "hint" }, "The smallest amount you held in the last seven days counts, so new coins count after a week. Nothing is locked: you can trade or withdraw them at any time."));
  }

  function referCard(f) {
    const t = R.table;
    if (!t.refereeOff && !t.referrerShare) return null;
    const open = f && S.account.inTree;
    const link = f ? `${location.origin}${location.pathname}#/start?ref=${f.accounts[0]}` : "";
    let input, err, btn;
    return h("div", { class: "card", id: "referral" }, h("h2", {}, "Bring a friend"),
      h("p", { class: "muted" }, "This only shows how the software would do it. A link from this demo opens another empty demo: nobody pays or earns anything."),
      h("p", {}, `Your friend pays ${percent(t.refereeOff)} less on the first ${tusd(t.refereeVolume, 0)} tUSD of trades. You get ${percent(t.referrerShare)} of the fees they pay, as credit against your own.`),
      f ? h("div", {},
        h("label", { class: "field" }, h("span", {}, `Your link. Your code is ${f.accounts[0]}`),
          h("div", { class: "input" }, h("input", { class: "mono small", readonly: true, value: link, id: "refLink", "aria-label": "Your referral link", onfocus: (e) => e.target.select() }),
            h("button", { class: "btn-link", type: "button", onclick: () => navigator.clipboard.writeText(link).then(() => toast("Link copied.", "ok"), () => toast("Select the link and copy it.", "bad")) }, "Copy"))),
        h("dl", { class: "kv" },
          h("dt", {}, "Friends"), h("dd", {}, String(f.credit.friends)),
          h("dt", {}, "Credit earned"), h("dd", {}, `${tusd(f.credit.earned)} tUSD`),
          h("dt", {}, "Still to use"), h("dd", {}, `${tusd(Math.max(0, f.credit.left))} tUSD`)),
        h("p", { class: "hint" }, "Credit pays your taker fees by itself. It cannot be withdrawn.")) : h("p", { class: "muted" }, "Open an account to get your own link."),
      f?.referral ? h("div", { class: "note ok mt" }, h("div", {}, `You used code ${f.referral.by}. `, f.refOff ? `${tusd(Math.max(0, t.refereeVolume - f.referral.volume), 0)} tUSD of trades are left at the lower fee.` : "You have traded all that it was good for.")) :
        open ? h("div", { class: "mt" },
          h("label", { class: "field" }, h("span", {}, "Somebody brought you? Their code"),
            h("div", { class: "input" }, input = h("input", { inputmode: "numeric", autocomplete: "off", placeholder: "12", value: code(), "data-keep": "refCode" }),
              btn = h("button", { class: "btn-link", type: "button", onclick: () => use(input, err, btn) }, "Use it"))),
          err = h("div", { class: "err" }), h("p", { class: "hint" }, "Once for each wallet. It cannot be changed later.")) :
          code() ? h("p", { class: "hint" }, `You came with code ${code()}. You can use it here once your account is open.`) : null);
  }

  // cards are the page's part; reminder is a line for other pages while a code waits to be used.
  const cards = () => {
    if (!R.table) return h("div", { class: "loading" }, "Loading your fees…");
    const f = mine();
    return h("div", {}, f ? h("div", { class: "mb" }, mineCard(f)) : null, h("div", { class: "grid g2" }, referCard(f), holdCard(f)));
  };
  const reminder = () => (code() && S.account?.inTree && !mine()?.referral ?
    h("div", { class: "note info mb", id: "refReminder" }, h("div", {}, `You came with referral code ${code()}. `, h("a", { href: "#/fees" }, "Use it to pay less"))) : null);

  return { arrive, refresh, cards, reminder };
}

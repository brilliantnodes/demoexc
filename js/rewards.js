// The page Rewards (specs/rewards.md): what lowers a trader's fees, in one place. The fee level, the discount for
// keeping ZCD, referrals and their credit, and day by day what all of it saved. All of it works by itself.
import { rate } from "./referrals.js";
import { dayText, level, saved } from "./savings.js";
import { when } from "./format.js";

const SHOWN = 14; // days before "Show more"

// rewardsPage builds the page out of what app.js hands it.
export function rewardsPage({ h, S, api, tusd, referrals, needAccount, draw }) {
  const V = { days: SHOWN, of: null, got: null, failed: false };

  async function refresh() {
    await referrals.refresh();
    if (!S.box || !S.account?.found) return;
    const { x, y } = S.box;
    if (V.of !== x) { V.of = x; V.got = null; V.days = SHOWN; }
    try {
      const got = await api(`api/savings?x=${x}&y=${y}`);
      if (V.of === x) { V.got = got; V.failed = false; }
    } catch { if (V.of === x) V.failed = true; } // and what the page last knew stays
  }
  const got = () => (S.account?.found && V.of === S.box?.x ? V.got : null);

  // short is an amount of the trader's own, without what is less than a cent once there is a dollar of it.
  const short = (v) => { const n = BigInt(v); return S.veil(tusd(n >= 1_000_000n ? (n / 10_000n) * 10_000n : n)); };

  function meter(done, label) {
    if (S.hides()) return null; // its length tells the amount
    const m = h("div", { class: "meter", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.floor(done * 100)) }, h("div"));
    m.firstChild.style.width = `${done * 100}%`;
    return m;
  }

  function tiles(f) {
    const g = got(), first = S.cfg.fees.tiers[0], den = S.cfg.fees.den;
    const tile = (id, label, value, sub) => h("div", { class: "tile", id }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), h("div", { class: "sub" }, sub));
    return h("div", { class: "grid g3 mb", id: "rewardTiles" },
      tile("savedAll", "Saved on fees so far", g ? `${short(saved(g.total))} tUSD` : "–", g ? `you paid ${short(g.total.paid)} tUSD` : "not counted yet"),
      tile("creditLeft", "Credit to use", `${short(Math.max(0, f.credit.left))} tUSD`, `earned so far: ${short(f.credit.earned)} tUSD`),
      tile("rateNow", "Your spot fee now", rate(f.spotTaker, den), Number(f.spotTaker) < Number(first.spotTaker) ? `instead of ${rate(first.spotTaker, den)}` : "the standard fee"));
  }

  function levelCard(f) {
    const { tiers, den } = S.cfg.fees;
    const l = level(tiers, f.volume), futures = S.cfg.futures.length > 0;
    const pair = (t, m) => `${rate(t, den)} / ${rate(m, den)}`;
    return h("div", { class: "card", id: "feeLevel" }, h("div", { class: "card-head" }, h("h2", {}, "Your fee level"), h("span", { class: "pill blue" }, `${l.number} of ${l.of}`)),
      h("dl", { class: "kv" },
        h("dt", {}, "Your 14-day volume"), h("dd", {}, `${S.veil(tusd((BigInt(f.volume) / 1_000_000n) * 1_000_000n, 0))} tUSD`),
        l.next ? [h("dt", {}, "The next level starts at"), h("dd", {}, `${tusd(l.next.minVolume, 0)} tUSD`),
          h("dt", {}, "Still to go"), h("dd", { id: "levelLeft" }, `${S.veil(tusd(((l.left + 999_999n) / 1_000_000n) * 1_000_000n, 0))} tUSD`)] : null),
      meter(l.done, "The way to the next fee level"),
      l.next ? h("p", { class: "hint" }, `There, before your other discounts, spot costs ${pair(l.next.spotTaker, l.next.spotMaker)}`, futures ? ` and futures ${pair(l.next.perpTaker, l.next.perpMaker)}` : "", " (taker / maker).") :
        h("p", { class: "hint" }, "This is the highest level."),
      h("p", { class: "hint" }, "The last 14 days count, for all accounts of your wallet together, and spot trades count twice. ", h("a", { href: "#/fees" }, "See all levels")));
  }

  function historyCard() {
    const g = got();
    const cell = (v) => h("td", { class: "num" }, BigInt(v) === 0n ? "–" : short(v));
    const row = (name, s, all) => h("tr", { class: all ? "sum" : "" }, h("td", {}, name), h("td", { class: "num" }, h("b", {}, short(saved(s)))), cell(s.level), cell(s.hold), cell(s.refer), cell(s.credit), h("td", { class: "num" }, short(s.paid)));
    const days = g?.days || [];
    return h("div", { class: "card mt", id: "savings" }, h("h2", {}, "What you saved"),
      days.length ? h("div", { class: "table-wrap" }, h("table", {},
        h("tr", {}, h("th", {}, "Day"), ["Saved", "Fee level", "ZCD kept here", "Referral code", "Credit", "Fees paid"].map((t) => h("th", { class: "num" }, t))),
        row("All days", g.total, true),
        days.slice(0, V.days).map((d) => row(dayText(d.time), d)))) :
        h("div", { class: "empty" }, V.failed ? "The history cannot be read right now. This page keeps trying." : !g ? "Loading…" : "Your savings show here once your first trade is settled."),
      days.length > V.days ? h("button", { class: "btn btn-ghost mt", type: "button", onclick: () => { V.days += 2 * SHOWN; draw(true); } }, "Show more") : null,
      days.length ? h("p", { class: "hint" }, "All amounts in tUSD, compared with the standard fee that a new trader pays. A trade is counted once its batch is settled, and a day begins at midnight UTC.") : null,
      g?.since ? h("p", { class: "hint", id: "savingsSince" }, `Savings are counted from ${when(g.since)}. What you saved before that is not in the list.`) : null);
  }

  function view() {
    const f = referrals.mine(), stop = needAccount();
    return h("div", { id: "rewards" }, h("h1", {}, "Rewards"),
      h("p", { class: "lead" }, "Everything that lowers your fees here. It all works by itself: there is nothing to collect."),
      stop ? h("div", { class: "mb" }, stop) : null,
      !referrals.ready() ? h("div", { class: "loading" }, "Loading your fees…") : [
        f ? tiles(f) : null,
        h("div", { class: "grid g2" }, h("div", { class: "stack" }, f ? levelCard(f) : null, referrals.referCard()), h("div", { class: "stack" }, referrals.holdCard(meter))),
        f ? historyCard() : null,
        h("p", { class: "hint mt" }, "Lower fees are no reason to trade more than you planned.")]);
  }

  return { view, refresh };
}

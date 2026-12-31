// Shared vaults (specs/shared-vaults.md): somebody trades with money that several people paid in, for a fixed number of
// days, and then what came back is divided. The page shows every round, with its losses, and promises nothing.
//
// The leader's trading key of a round is one of the accounts of this browser (subaccounts.js), so the pages for trading
// work for a round as for any account. Money goes in and out only here, through the round.
import * as fmt from "./format.js";

const WHO = "zycord.shared.wallet.v1"; // the wallet's address, which only its owner can tell the page
const EVERY = 4000;
const LENGTHS = [7, 14, 30];
const TIMES = 9n; // the others may have this many times the leader's money in a round

const big = (v) => BigInt(v ?? 0);

// result is what those who paid in gained or lost, in percent, after the leader's tenth of a profit. Only dollars count.
export function result(r) {
  const total = big(r.lead) + big(r.others), back = big(r.back);
  if (total === 0n) return 0;
  const gain = Number(((back - total) * 1_000_000n) / total) / 10_000;
  return gain > 0 ? gain * 0.9 : gain;
}

export const percent = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;

// room is how much this person can still pay in.
export function room(r) {
  const paid = big(r.lead) + big(r.others), left = big(r.most) - paid;
  const mine = r.mine ? left : TIMES * big(r.lead) - big(r.others);
  const v = mine < left ? mine : left;
  return v > 0n ? v : 0n;
}

// record says how the finished rounds of a round's leader went, the newest first.
export const record = (rounds, leader) => rounds.filter((r) => r.leader === leader && r.state === "done").sort((a, b) => b.n - a.n);

// span writes a time that is still to come.
export function span(sec) {
  const s = Math.max(0, Math.round(sec));
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} days`;
}

// sharedVaults builds the page out of what app.js hands it.
export function sharedVaults({ h, S, api, act, ask, modal, toast, draw, coins, live, accounts, openKey, seal, generate, switchTo, ownWallet = () => false, more = () => null, store = globalThis.localStorage }) {
  const V = { data: null, at: 0, error: "" };
  const usd = (v, keep = 2) => fmt.fromUnits(v, coins()[1].decimals, keep);
  const zcd = (v) => fmt.fromUnits(v, coins()[0].decimals);
  const who = () => { try { return store.getItem(WHO) || ""; } catch { return ""; } };
  const rounds = () => V.data?.rounds || [];
  const box = (r) => accounts.list().find((e) => e.box.x.toLowerCase() === r.key.toLowerCase())?.box;

  async function refresh(now = false) {
    if (!S.cfg.vaults || (!now && Date.now() - V.at < EVERY)) return;
    V.at = Date.now();
    try {
      V.data = await api(`api/rounds${live() && who() ? `?who=${who()}` : ""}`);
      V.error = "";
    } catch (e) { V.error = e.message; }
  }

  const call = (action, r, more = {}) => act(`round-${action}`, live() ? { at: r.address, who: who(), mine: r.mine, ...more } : { round: r.n, ...more }, "", "");

  // run carries out one step on a round and says what came of it.
  async function run(done, steps) {
    try {
      await steps();
      toast(done, "ok");
    } catch (e) { toast(e.message, "bad"); }
    await refresh(true);
    draw();
  }

  // ---- a new round

  function create() {
    const d = V.data;
    let most, days, err, length = LENGTHS[0];
    const seg = LENGTHS.map((n) => h("button", { type: "button", class: n === length ? "on" : "", onclick: () => { length = n; seg.forEach((b, i) => { b.className = LENGTHS[i] === n ? "on" : ""; }); } }, `${n} days`));
    const go = async () => {
      const v = fmt.toUnits(most.value, coins()[1].decimals);
      if (!v || v < big(d.least) || v > big(d.most)) { err.textContent = `Enter an amount from ${usd(d.least, 0)} to ${usd(d.most, 0)} ${coins()[1].symbol}.`; return; }
      m.close();
      await make(v, Number(days.value), length);
    };
    const m = modal(h("h2", {}, "Lead a round"),
      h("p", { class: "muted" }, "You trade for everybody who pays in. You put in a tenth of the money yourself and cannot take it out early. You get 10% of the others' profit, and nothing after a loss."),
      h("label", { class: "field" }, h("span", {}, "The most it takes in, your own money included"),
        h("div", { class: "input" }, most = h("input", { inputmode: "decimal", placeholder: "10,000", autocomplete: "off" }), h("span", { class: "unit" }, coins()[1].symbol))),
      h("label", { class: "field" }, h("span", {}, "People can pay in for"), days = h("select", { class: "coin", "aria-label": "People can pay in for" }, [1, 2, 3, 5, 7, 14].map((n) => h("option", { value: String(n), selected: n === 3 }, n === 1 ? "1 day" : `${n} days`)))),
      h("div", { class: "field" }, h("span", {}, "You trade for"), h("div", { class: "seg many" }, seg)),
      h("p", { class: "hint" }, "Nobody can change a round once it is made, neither you nor the exchange. You start it yourself; if you do not start it in time, everybody gets their money back."),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"), h("button", { class: "btn", type: "button", onclick: go }, "Continue")));
    setTimeout(() => most.focus(), 30);
  }

  async function make(most, payDays, length) {
    await run("The round is made. Now pay in your own part, then others can follow.", async () => {
      const { pass } = await openKey({ title: "Your passcode", confirm: "Make the round", text: "The round gets its own trading key, kept in this browser under the same passcode." });
      const k = await generate();
      const b = await seal(k.key, { x: k.x, y: k.y }, pass, S.cfg.vault);
      accounts.keep(b, { name: "Shared vault", round: true }); // before the wallet hears of it: the key of a round must not get lost
      await act("round-create", { x: b.x, y: b.y, amount: most.toString(), payDays, length }, "Lead a round", "");
    });
  }

  // ---- paying in

  function pay(r) {
    const [, c] = coins(), free = room(r);
    let amt, err, sure;
    const go = async () => {
      const v = fmt.toUnits(amt.value, c.decimals);
      if (!v || v < big(V.data.least)) { err.textContent = `The least is ${usd(V.data.least, 0)} ${c.symbol}.`; return; }
      if (v > free) { err.textContent = `There is room for ${usd(free)} ${c.symbol}.`; return; }
      if (!r.mine && !sure.checked) { err.textContent = "Tick the box if you agree."; return; }
      m.close();
      await run("Your money is in the round.", async () => {
        if (live()) await call("approve", r, { amount: v.toString() });
        await call("pay", r, { amount: v.toString() });
      });
    };
    const m = modal(h("h2", {}, `Pay into round ${r.n + 1}`),
      r.mine ? h("p", { class: "muted" }, `The others can pay in nine times what you put in. You cannot take your part out again, only call the round off.`) :
        h("ul", {}, h("li", {}, `One person trades with your money for ${r.length} days. You cannot stop them.`),
          h("li", {}, "You can lose money, up to all of it. Nobody makes up for a loss."),
          h("li", {}, "Until the round starts you can take your money back. After that it stays in until the end."),
          h("li", {}, "The leader gets 10% of your profit."),
          h("li", {}, "The leader cannot send the money anywhere. They can still lose it in bad trades.")),
      h("label", { class: "field" }, h("span", {}, "Amount"), h("div", { class: "input" }, amt = h("input", { inputmode: "decimal", placeholder: "0.00", autocomplete: "off", "aria-label": "Amount to pay in", oninput: () => { err.textContent = ""; } }), h("span", { class: "unit" }, c.symbol))),
      h("p", { class: "hint" }, `There is room for ${usd(free)} ${c.symbol}.`, S.account?.wallet ? ` Your wallet holds ${S.veil(usd(S.account.wallet.quote))} ${c.symbol}.` : ""),
      r.mine ? null : h("label", { class: "check" }, sure = h("input", { type: "checkbox" }), h("span", {}, "I can afford to lose this money.")),
      err = h("div", { class: "err" }),
      h("div", { class: "actions" }, h("button", { class: "btn btn-ghost", type: "button", onclick: () => m.close() }, "Cancel"), h("button", { class: "btn", type: "button", onclick: go }, "Pay in")));
    setTimeout(() => amt.focus(), 30);
  }

  // ---- the other steps

  const leave = (r) => run("Your money is back in your wallet.", () => call("leave", r));

  async function cancel(r) {
    if (!(await ask("Call the round off?", [h("p", {}, "It cannot start any more, and everybody gets their money back.")], { confirm: "Call it off", danger: true }))) return;
    await run("The round is called off.", () => call("cancel", r));
  }

  async function start(r) {
    if (!(await ask("Start the round?", [h("p", {}, `${usd(big(r.lead) + big(r.others))} ${coins()[1].symbol} go to the round's account with the next batch. From then on nobody can pay in or leave, for ${r.length} days.`)], { confirm: "Start" }))) return;
    await run("The round has started. The money arrives with the next batch.", () => call("start", r));
  }

  async function end(r) {
    const early = V.data.now < r.ends;
    if (!(await ask("End the round?", [h("p", {}, "The exchange closes its positions at the market price and pays everything back to the round."), h("p", {}, "ZCD in the account is not sold: everybody gets their part of it as ZCD. If you want dollars, sell it first."),
      early ? h("p", {}, "This is before the last day. You can do that at any time.") : null], { confirm: "End the round", danger: true }))) return;
    await run("The round is over. The money is on its way back.", () => call("end", r));
  }

  const claim = (r) => run("Your part is in your wallet.", async () => {
    if (!live()) return call("claim", r);
    if (big(r.you.due)) await call("claim", r, { amount: 2 });
    if (big(r.you.dueZcd)) await call("claim", r, { amount: 1 });
  });

  async function trade(r) {
    await switchTo(box(r));
    location.hash = "#/trade";
  }

  // ---- what is shown

  const words = { open: ["People can pay in", "blue"], off: ["Did not take place", "grey"], trading: ["Trading", "ok"], closing: ["Money on its way back", "warn"], done: ["Finished", "grey"] };
  const outcome = (r) => percent(result(r)) + (big(r.backZcd) ? ` + ${coins()[0].symbol}` : ""); // the ZCD is not in the percentage
  const total = (r) => big(r.lead) + big(r.others);
  const sign = (v) => (v > 0 ? "gain" : v < 0 ? "loss" : "");
  const leader = (r) => (r.mine ? "You" : /^0x/.test(r.leader) ? fmt.shortHex(r.leader, 4) : r.leader);

  function past(r) {
    const all = record(rounds(), r.leader);
    if (!all.length) return "no finished round yet";
    return [`${all.length} finished: `, all.slice(0, 5).map((x, i) => [i ? ", " : "", h("span", { class: sign(result(x)) }, outcome(x))])];
  }

  function when(r) {
    const left = (t) => span(t - V.data.now);
    if (r.state === "open") return [h("dt", {}, "Starts within"), h("dd", {}, left(r.startBy))];
    if (r.state === "trading") return V.data.now < r.ends ? [h("dt", {}, "Ends in"), h("dd", {}, left(r.ends))] : [h("dt", {}, "Ends"), h("dd", {}, "now")];
    return null;
  }

  function buttons(r) {
    const b = (text, f, kind = "btn-ghost") => h("button", { class: `btn ${kind}`, type: "button", onclick: () => f(r) }, text);
    const you = r.you, some = big(you.stake) > 0n;
    if (r.state === "open") {
      const can = room(r) >= big(V.data.least);
      return [can && (r.mine || big(r.lead)) ? b("Pay in", pay, r.mine && some ? "btn-ghost" : "") : null,
        r.mine && some ? b("Start", start, "") : null, r.mine ? b("Call it off", cancel) : some ? b("Take my money back", leave) : null];
    }
    if (r.state === "trading") {
      return [r.mine && box(r) ? b("Trade with it", trade, "") : null, r.mine || V.data.now >= r.ends ? b("End the round", end) : null];
    }
    return [big(you.due) || big(you.dueZcd) ? b("Get my part", claim, "") : null];
  }

  function card(r) {
    const [text, tone] = words[r.state], c = coins(), y = r.you, ways = buttons(r).filter(Boolean);
    const both = (d, z) => (big(z) ? `${zcd(z)} ${c[0].symbol} and ${usd(d)} ${c[1].symbol}` : `${usd(d)} ${c[1].symbol}`);
    return h("div", { class: "card round", "data-round": r.n, "data-state": r.state },
      h("div", { class: "card-head" }, h("h2", {}, `Round ${r.n + 1}`), h("span", { class: `pill ${tone}`, "data-say": r.state === "trading" ? "Trading now" : null }, text)),
      h("dl", { class: "kv" },
        h("dt", {}, "Leader"), h("dd", {}, leader(r)),
        r.mine ? null : [h("dt", {}, "Their rounds before"), h("dd", {}, past(r))],
        more(r),
        h("dt", {}, "Trades for"), h("dd", {}, `${r.length} days`),
        when(r),
        h("dt", {}, "Paid in"), h("dd", {}, r.state === "open" ? `${usd(total(r), 0)} of ${usd(r.most, 0)} ${c[1].symbol}` : `${usd(total(r), 0)} ${c[1].symbol}`),
        h("dt", {}, "Of that by the leader"), h("dd", {}, `${usd(r.lead, 0)} ${c[1].symbol}`),
        r.has ? [h("dt", {}, "In its account now"), h("dd", {}, both(r.has.quote, r.has.base))] : null,
        r.state === "done" ? [h("dt", {}, "Came back"), h("dd", {}, both(r.back, r.backZcd)), h("dt", {}, "Result after the leader's part"), h("dd", { class: sign(result(r)) }, outcome(r))] : null,
        big(y.stake) ? [h("dt", {}, "Your money in it"), h("dd", {}, `${S.veil(usd(y.stake))} ${c[1].symbol}`)] : null,
        big(y.due) || big(y.dueZcd) ? [h("dt", {}, "Waits for you"), h("dd", {}, S.veil(both(y.due, y.dueZcd)))] : null,
        big(y.paid) || big(y.paidZcd) ? [h("dt", {}, "Paid to your wallet"), h("dd", {}, S.veil(both(y.paid, y.paidZcd)))] : null),
      r.has && !r.mine ? h("p", { class: "hint" }, "Open positions are not counted here. What counts is what comes back at the end.") : null,
      r.mine && r.state === "trading" && !box(r) ? h("p", { class: "hint" }, "Its trading key is not in this browser. Restore its backup under Accounts to trade.") : null,
      ways.length ? h("div", { class: "row-btns mt" }, ways) : null);
  }

  function table(list) {
    const c = coins();
    return h("div", { class: "table-wrap" }, h("table", { id: "finishedRounds" },
      h("tr", {}, h("th", {}, "Round"), h("th", {}, "Leader"), h("th", { class: "num" }, "Paid in"), h("th", { class: "num" }, "Came back"), h("th", { class: "num" }, "Result")),
      list.map((r) => h("tr", {}, h("td", {}, `${r.n + 1}`, h("div", { class: "muted small" }, `${r.length} days`)), h("td", {}, leader(r)), h("td", { class: "num" }, usd(total(r))),
        h("td", { class: "num" }, usd(r.back), big(r.backZcd) ? h("div", { class: "muted small" }, `+ ${zcd(r.backZcd)} ${c[0].symbol}`) : null),
        h("td", { class: `num ${sign(result(r))}` }, outcome(r))))));
  }

  // whose asks in live mode for the wallet's address, because a wallet does not tell a page its own.
  function whose() {
    if (!live() || ownWallet()) return null;
    let input, err;
    const save = async () => {
      const v = input.value.trim().toLowerCase();
      if (v && !/^0x[0-9a-f]{64}$/.test(v)) { err.textContent = "An address is 0x and 64 letters and digits."; return; }
      store.setItem(WHO, v);
      await refresh(true);
      draw();
    };
    return h("div", { class: "card mt" }, h("h3", {}, "Your wallet's address"),
      h("p", { class: "muted small" }, "Your wallet does not tell the page its address. Enter it to see your own rounds."),
      h("div", { class: "field" }, h("div", { class: "input" }, input = h("input", { class: "mono small", value: who(), autocomplete: "off", "data-keep": "sharedWho", "aria-label": "Your wallet's address" }), h("button", { class: "btn-link", type: "button", onclick: save }, "Save"))),
      err = h("div", { class: "err" }));
  }

  function view() {
    const d = V.data;
    const all = [...rounds()].reverse(), own = (r) => r.mine || big(r.you.stake) > 0n || big(r.you.paid) > 0n;
    const going = (r) => r.state !== "done" && r.state !== "off";
    const mine = all.filter((r) => own(r) && (going(r) || big(r.you.due) || big(r.you.dueZcd) || (r.state === "done" && d.now - r.ends < 7 * d.day)));
    const others = all.filter((r) => !own(r)), open = others.filter((r) => r.state === "open" && big(r.lead)), run = others.filter((r) => r.state === "trading" || r.state === "closing");
    const done = all.filter((r) => r.state === "done");
    const section = (title, list, none) => (list.length || none ? [h("h2", { class: "mt" }, title), list.length ? h("div", { class: "grid g2" }, list.map(card)) : h("p", { class: "muted" }, none)] : null);
    return h("div", { id: "sharedVaults" },
      h("h1", {}, "Shared vaults"),
      h("p", { class: "lead" }, "One person trades for some days with money that several people paid in. Then everything is closed, and what came back is divided."),
      h("div", { class: "note warn mb" }, h("div", { "data-both": "" }, h("b", {}, "You can lose money, up to all of it. "), "How a leader did before says nothing about the next round.")),
      d && d.day < 3600 ? h("div", { class: "note info mb" }, h("div", {}, `Everything here is made up: no real leaders, customers or money. Here a round's day lasts ${span(d.day)}, so that you can try a whole round.`)) : null,
      V.error ? h("div", { class: "note bad mb" }, V.error) : d?.note ? h("div", { class: "note info mb" }, d.note) : null,
      !d ? h("div", { class: "loading" }, "Loading…") : [
        section("Your rounds", mine),
        section("Open to pay in", open, "No round takes money in right now."),
        section("Trading now", run),
        h("div", { class: "grid g2 mt" },
          h("div", { class: "card" }, h("h3", {}, "Lead a round yourself"),
            h("p", { class: "muted small" }, "Others pay into your round and you trade for all of you. The money can only go back to those who paid in."),
            h("button", { class: "btn btn-ghost", type: "button", id: "leadRound", disabled: S.box ? null : true, onclick: create }, "Lead a round"),
            S.box ? null : h("p", { class: "hint" }, "Create your first trading key to begin. ", h("a", { href: "#/start" }, "Get started"))),
          h("div", { class: "card" }, h("h3", {}, "Who holds the money"),
            h("p", { class: "muted small" }, "A program on the chain that nobody can change, not even the exchange. The leader's key can trade and cannot send money anywhere. If the leader disappears, anybody can end the round after its last day."))),
        done.length ? h("div", { class: "card mt" }, h("h2", {}, "All finished rounds"), table(done), h("p", { class: "hint" }, "In dollars, for those who paid in, after the leader's part. ZCD that was left over is divided too and not counted in the result.")) : null,
        whose()]);
  }

  // notice stands on pages that move money, for an account that belongs to a round.
  const notice = () => (S.account?.round === undefined ? null : h("div", { class: "note info mb", id: "roundNotice" }, h("div", {}, h("b", {}, `This is the account of round ${S.account.round + 1} of a shared vault. `),
    "Its money goes in and out only through the round. ", h("a", { href: "#/vaults" }, "Open Shared vaults"))));

  // lockIt locks the account of the round in use, which only the round can ask for.
  const lockIt = async () => { const r = rounds().find((x) => x.n === S.account.round) || (await refresh(true), rounds().find((x) => x.n === S.account.round)); return call("lock", r); };

  return { view, refresh, notice, lockIt };
}

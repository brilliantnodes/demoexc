// The pages behind the links at the foot of the page (footer.js): how the exchange works, questions, scams, risks, and
// the drafts of the rules. They do not change while they are read, so the page does not draw them again (`still`).
// Rules for the wording: no names, no promise, nothing the software does not do, and the SAFU fund protects nobody.
export function infoPages({ h, has, days }) {
  const to = (route, text) => h("a", { href: `#/${route}` }, text);
  const p = (...kids) => h("p", {}, ...kids);
  const list = (...items) => h("ul", {}, items.map((x) => h("li", {}, x)));
  const card = (title, ...kids) => h("section", { class: "card" }, h("h2", {}, title), ...kids);
  const pageOf = (title, lead, ...kids) => h("div", { class: "info stack" }, h("div", {}, h("h1", {}, title), h("p", { class: "lead" }, lead)), ...kids);
  // A draft is in English only: a machine's translation of a rule could say something else.
  const draft = (...kids) => {
    const el = h("div", {}, h("div", { class: "draft-banner", role: "note" }, h("strong", {}, "DRAFT: not in force"),
      "This text shows what such a page would say. It is not finished, nobody has approved it, and it binds nobody. It is in English only."),
    h("div", { lang: "en", translate: "no" }, kids));
    return el;
  };
  const open = (...items) => card("Still to be decided", list(...items));

  const about = () => pageOf("How it works", "How the software is designed: a contract on the Zycord chain would hold the money, and a mathematical proof would check every trade. This demo makes up both.",
    card("Who holds your money", p("A contract called the vault. The people who run the exchange cannot send your money anywhere. A withdrawal can only go to the wallet that owns the account.")),
    card("The way of an order", h("ol", {}, [
      "You sign the order in your browser, with your trading key.",
      "The operator checks it and matches it: the best price first, then the earliest order.",
      "Trades, deposits and withdrawals are put together in a batch.",
      "A proof shows that the whole batch kept to the rules.",
      "The vault checks the proof. From then on the trades are final.",
    ].map((x) => h("li", {}, x))), p("Until then a trade can still be undone, and the page tells you if that happens.")),
    card("Who decides", p("A council of seven seats sets the markets and the limits, appoints the operators, and can pause the exchange or block a wallet. It cannot send your money to anybody else, and it cannot change the vault's program.")),
    card("How far it is", p("This is a demo of software in development, not an exchange. The tokens are made up, there was no outside audit, and nobody runs an exchange with it."),
      h("div", { class: "row-btns start" }, to("status", "Demo status"), has("check") ? to("check", "Check it yourself") : null, has("proofs") ? to("proofs", "Live proofs") : null, to("risk", "Risk warning"))));

  const qa = (question, ...answer) => h("details", {}, h("summary", {}, question), p(...answer));
  const questions = () => pageOf("Questions and answers", "Short answers about an exchange built with this software. This demo is not one.",
    card("Your account",
      qa("Do I have to say who I am?", "No. Any wallet that is not blocked can open an account. The council can require approval later. Whoever is inside by then can still trade and withdraw."),
      qa("I forgot my passcode. What now?", "Nobody can bring it back, and a backup needs it too. Your money is not lost: your wallet can ask for your exit, and everything is paid to that wallet."),
      qa("I lost my wallet. Can you help?", has("heir") ? "No. The account only pays that one wallet, and nobody at the exchange can change this. Only an heir that you named before can still take the account over. Write down your wallet's words and keep them safe." : "No. The account only pays that one wallet, and nobody can change this. Write down your wallet's words and keep them safe."),
      qa("Can others see my balance?", "Yes. The data of every account is public on the chain, so that anybody can check the exchange. Your name is not in it, but whoever knows your wallet may find your account.")),
    card("Money and trading",
      qa("Where is my withdrawal?", "It is paid when its batch settles. A large one that goes over the daily limit is paid on the second day after. You see where it stands under ", to("wallet", "Wallet"), "."),
      qa("What does trading cost?", "A small share of what you trade. The table is under ", to("fees", "Fees"), "."),
      qa("Can the exchange close my futures position?", "Yes, when too little of your money is left behind it. Read the ", to("risk", "Risk warning"), " first.")),
    card("When something is wrong",
      qa("What if the exchange stops?", `Ask for your exit. If it is not paid within ${days()}, or a little longer when many ask at once, anyone may freeze the vault, and everyone takes out their last proven balance. See `, to("escape", "Leaving on your own"), "."),
      qa("Who can I write to?", "Nobody: this is a demo, and there is no exchange behind it. Whoever writes to you as its support is not from here. See ", to("scams", "Spot a scam"), ".")));

  const scams = () => pageOf("Spot a scam", "Most stolen coins are not taken by breaking in. Their owners are talked into handing them over.",
    card("What nobody else needs", p("No helper, no operator and no council member needs any of this. Whoever asks for it wants your money."),
      list("Your passcode, your backup file or your recovery code", "The words of your wallet", "A code from your authenticator app", "Control of your screen", "A payment to unlock, check or save your account")),
    card("Before you go on", list("Look at the address of the page, letter by letter. Open it from your own bookmark, not from a message or an advertisement.",
      "Read what your wallet shows before you approve it.",
      "Pay in only from this page, under Deposit & withdraw. Never send coins to an address that somebody gives you.",
      "Nobody can promise you a profit.")),
    card("If it happened", p("Lock your account at once under ", to("safety", "Account safety"), ". Trading then stops, and withdrawals still go only to your own wallet. If the words of your wallet are known to somebody else, this does not help: move what the wallet holds to a new one."),
      p("What has left your wallet cannot be called back by anybody.")));

  const risk = () => pageOf("Risk warning", "What a customer of an exchange built with this software would have to know. In this demo there is no money to lose.",
    card("Prices", p("The price of ZCD and of the futures can fall or jump within minutes. At times there may be nobody to trade with at a fair price.")),
    card("Futures", list("Leverage makes losses larger in the same way as gains. A small move against you can cost all you put behind a position.",
      "When too little is left, the exchange closes the position without asking, and takes a penalty. A warning can come too late or not at all.",
      "A position in profit can be closed early, when nobody else can take the other side.",
      "While a position is open, you may have to pay funding.")),
    card("The software", list("There was no outside audit. A mistake in the vault, the proof or this page could cost you money.",
      "The exchange or the chain can stop. Leaving on your own takes days, and you cannot trade meanwhile.",
      "The council can pause trading, change limits and block wallets.")),
    card("Coins and keys", list("The dollar token can lose its value. So can dollars that came over from another chain, if the bridge fails.",
      "Whoever loses their wallet loses the money in it and in the account.")),
    card("Nobody has to pay you back", p("The SAFU fund is a reserve. After a hack its council may pay claims from it, but it promises nothing to anyone, and it may hold far less than the loss. It never pays for losses from trading or for lost keys.")),
    card("No advice", p("Nothing on this page is advice to buy, sell or hold anything.")));

  const pages = { about, questions, scams, risk };
  for (const view of Object.values(pages)) view.still = true;
  return pages;
}

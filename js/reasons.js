// The operator's reasons, written for programs and logs, in a trader's words. One this file does
// not know is shown as it came.
export const KNOWN = [
  [/^no (resting|waiting) order /, "it is no longer in the book: it has traded or was cancelled"],
  [/^account \d+ cannot cover its resting (buy|sell) orders/, (m, coin) => `you do not have enough ${m[1] === "buy" ? "tUSD" : coin} for it, counting your other ${m[1]} orders in the book`],
  [/^account \d+ cannot cover its resting futures orders/, "you do not have enough free tUSD for it, counting your open positions and your other orders in the book"],
  [/^market \d+: open interest may not grow/, "the exchange takes no larger positions in this market right now; you can still make yours smaller"],
  [/^market \d+ does not trade/, "this market is closed"],
  [/^account \d+ short( of coin \d+)?$/, (m, coin) => `you do not have enough ${coin} for it`],
  [/^its account short( of coin \d+)?$/, (m, coin) => `when someone took it, your account did not have enough ${coin} to pay for it. Nothing was charged for it`],
  [/^(account \d+|its account) below initial margin$/, "your margin is too small for it"],
  [/^(account \d+|its account) below initial margin, and the trade does not improve it$/, "your margin is too small for it. A trade that makes a position smaller goes through if its price does not cost you too much"],
  [/^(account \d+|its account) is being liquidated: /, "your account is being liquidated, so your own orders cannot trade at the moment"],
  [/^withdraw \d+: below initial margin$/, "your open positions need the money as margin"],
  [/^withdraw \d+: short /, "your account did not have enough money for it"],
  [/^(account \d+|its account) is locked: it may only reduce positions$/, "your account is locked, so it can only make positions smaller"],
  [/^(account \d+|its account) is locked: it may not trade coins$/, "your account is locked, so it cannot buy or sell coins"],
  [/no free position slot for (market|coin) \d+/, "your account has room for eight things at a time, coins and futures positions counted together. Close a position or take a coin out first, or use isolated margin"],
  [/^market \d+ has no price that a trigger could wait for$/, "there is no signed price for it to wait for right now"],
  [/^account \d+ can move (\d+) of its \d+ dollar units/, (m) => `only ${m[1] / 1e6} tUSD can be moved right now, because the rest is needed as margin`],
  [/^the move is too small: the least is (\d+)/, (m) => `it is too small: move at least ${m[1] / 1e6} tUSD, or all there is`],
  [/^account \d+ (has \d+ moves in this batch|has a withdrawal in this batch: send the move|cannot make this move in the present batch)/, "the exchange is still working on your last request; try again in a few seconds"],
  [/^account \d+ has no pocket \d+/, "there is no money for this isolated position yet"],
  [/^(account \d+|its account) is exiting$|^account exits$/, "you asked for your exit, so your account is being closed and paid out"],
  [/^account \d+ is not in the account tree yet$/, "your registration is not in a batch yet; try again in a moment"],
  [/^nonce \d+, the account's next is \d+$/, "another order of yours went first; send it again"],
  [/^order number \d+ is used up/, "another order of yours went first; send it again"],
  [/^account \d+ has a withdrawal in this batch/, "another withdrawal of yours is on its way; send this one again in a few seconds"],
  [/^this account cannot trade at the moment$/, "your account cannot trade at the moment. You can still cancel orders and ask for a withdrawal"],
  [/^the order is worth \d+, the least is (\d+)$/, (m) => `it is too small: an order is worth at least ${m[1] / 1e6} tUSD. An order that makes a position smaller can be of any size`],
  [/^the withdrawal is too small: the least is (\d+) of the dollar or (\d+) of the coin/, (m) => `it is too small: take out at least ${m[1] / 1e6} tUSD or ${m[2] / 1e8} ZCD, or all you have of one`],
  [/^the withdrawal is worth \d+ of the dollar, the least is (\d+), or all there is of the coin$/, (m) => `it is too small: take out coins worth at least ${m[1] / 1e6} tUSD, or all you have`],
  [/^too many orders: account \d+ can send (\S+) a second$/, "you are sending orders too fast; wait a few seconds and send it again"],
  [/^\d+ batches wait to be settled; /, "the exchange is very busy; try again in a minute"],
  [/^account \d+ can close \d+ contracts of market \d+ this way/, "it is for more than your open position. Your position may have changed: look at it and try again"],
  [/^it is post-only and would trade at once$/, "it would match an order in the book right now, and you asked it to only wait. Choose a price further from the other side, or untick that"],
  [/^expired$/, "the date at which it was to end has come"],
  [/^its position is closed$/, "the position it was for is closed"],
  [/^the order it was for is gone$/, "the order it came with is no longer in the book, and there is no position it could close"],
  [/^its trigger was reached, and nothing more was in the book for it$/, "its price was reached, and nobody took the rest at your worst price"],
  [/^the exchange is paused by its risk council until ([^;]+);/, (m) => `the risk council has paused the exchange until ${m[1]}. You can still cancel orders, and your funds stay yours`],
  [/^the price \d+ is more than (\S+)% worse than the market price \d+$/, (m) => `its price is more than ${m[1]}% worse for you than the market price. The exchange takes no such orders, so that nobody can give your money away with a stolen trading key. Choose a price nearer to the market`],
  [/^at the price \d+ account \d+ would lose more than (\S+)% of its value in this round/, (m) => `at the prices in the book this round would lose more than ${m[1]}% of its value. The exchange stops that as a protection for the people who paid in. Try a smaller amount or a better price`],
  [/^account \d+ is stopped: this round of a shared vault lost (\S+)% in trades/, (m) => `trading is stopped in this round, which lost ${m[1]}% of its value at bad prices. It can still close its positions. End the round to pay everybody back`],
  [/^a round of a shared vault takes no referral code$/, "the account of a shared vault takes no referral code"],
  [/^at the price \d+ account \d+ would lose more than (\S+)% of its value in a day/, (m) => `at the prices in the book your account would lose more than ${m[1]}% of its value in a day. The exchange stops that as a protection against stolen trading keys. Try a smaller amount or a better price`],
  [/^account \d+ is stopped: it lost (\S+)% in a day/, (m) => `trading is stopped on your account, which lost ${m[1]}% of its value in a day at bad prices. The notice on this page says how to go on`],
  [/^the account is stopped$/, "your account was stopped after trades at bad prices, and its waiting orders were taken out of the book"],
  [/^no batch (is open|was open when its wait was over) \(/, "the exchange is getting its next prices; try again in a moment"],
];

// `o` is the order it is about, if there is one: its side says which coin was missing. `sym` is the coin it is in.
export function words(reason, o, sym = "ZCD") {
  const coin = !o ? "money" : o.side === 1 || o.fut ? "tUSD" : sym;
  for (const [re, say] of KNOWN) {
    const m = re.exec(reason || "");
    if (m) return typeof say === "string" ? say : say(m, coin);
  }
  return reason || "";
}

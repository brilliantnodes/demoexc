// The price guard on the page (specs/operator-v0.16.md): an account that lost too much in a day in trades at bad
// prices is stopped, because that is how somebody with a stolen trading key takes money out. `stop` is what the
// operator says of it (GET /v1/guard/{acct}), null if the account is not stopped.

// share writes basis points as a percentage.
export const share = (bps) => `${Math.round(bps / 10) / 10}%`;

// words are the parts of the notice. coin writes an amount of the coin.
export function words(stop, coin) {
  const amount = `${coin(BigInt(stop.code))} ZCD`;
  return {
    title: "Trading is stopped on your account.",
    what: `It lost ${share(stop.lost)} of its value within a day in trades at prices worse than the market price. That is what it looks like when somebody else has your trading key.`,
    theirs: "If you did not make these trades: close your positions and take everything out now. It can only be paid to your own wallet. Then open a new account with a new trading key, and never use this one again.",
    mine: `If you made them yourself: your wallet says so with a deposit of exactly ${amount} into your account, which stays yours. Nobody else can pay into it, so the exchange knows that it is you.`,
    amount,
  };
}

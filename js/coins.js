// The coins that people hold here: ZCD, the dollar token, and any of the numbered markets that the council has made a spot
// coin (specs/web-pockets-coins.md). An asset's number is 0 for ZCD, 1 for the dollars and 1 + its market for a coin.
// Amounts of a coin are in lots, the smallest amount that trades.

// assetsOf lists them, in the order of the menus.
export const assetsOf = (cfg) => [{ ...cfg.assets.base, asset: 0, market: 0 }, { ...cfg.assets.quote, asset: 1 },
  ...(cfg.coins || []).map((c) => ({ asset: 1 + c.id, market: c.id, symbol: c.symbol, decimals: c.amountDecimals }))];

export const isCoin = (cfg, market) => (cfg.coins || []).some((c) => c.id === market);

// marketOf is the number of the market that an order is in. The page keeps fut for a future, coin for a coin, neither for ZCD.
export const marketOf = (o) => o.fut || o.coin || 0;

// named is that the other way round: what an order in this market carries.
export const named = (cfg, market) => (!market ? {} : isCoin(cfg, market) ? { coin: market } : { fut: market });

// lotsIn is how much of a coin a list such as /api/account's has.
export const lotsIn = (list, market) => BigInt((list || []).find((c) => c.market === market)?.lots || 0);

// across is a price of one market in another's units: `per` is how many of its lots or contracts make one coin. It rounds
// down, to at least 1.
export function across(raw, from, to) {
  const v = (BigInt(raw) * from.per) / to.per;
  return v || (raw ? 1n : 0n);
}

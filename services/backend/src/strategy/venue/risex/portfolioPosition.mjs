const POSITION_SIZE = /^-?\d+(?:\.\d+)?$/;

export function portfolioPosition(portfolio, { account, marketId }) {
  if (typeof portfolio?.account !== "string" || portfolio.account.toLowerCase() !== account.toLowerCase()) {
    throw new Error("Unverifiable RISEx portfolio: account mismatch.");
  }
  if (!Array.isArray(portfolio.positions)) throw new Error("Unverifiable RISEx portfolio: positions missing.");
  const matches = portfolio.positions.filter(row => row?.market_id === String(marketId));
  if (matches.length !== 1) throw new Error("Unverifiable RISEx portfolio: expected one position for the market.");
  const position = matches[0];
  if (typeof position.size !== "string" || !POSITION_SIZE.test(position.size)) {
    throw new Error("Unverifiable RISEx portfolio: position size.");
  }
  return position;
}

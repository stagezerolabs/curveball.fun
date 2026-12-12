export function quotePriceMultiplier(decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36)
    throw new Error("Invalid quote decimals.");
  return 10n ** BigInt(36 - decimals);
}

export function quotePriceX18(quoteAmount, tokenAmount, quoteDecimals) {
  if (tokenAmount <= 0n) throw new Error("Token amount must be positive.");
  return (quoteAmount * quotePriceMultiplier(quoteDecimals)) / tokenAmount;
}

import { formatUnits } from "viem";

export function strategyTokenAmount(value: bigint | undefined) {
  return value === undefined ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Number(formatUnits(value, 18)));
}

export function strategySupplyShare(tokens: bigint | undefined, supply: bigint | undefined) {
  return tokens === undefined || !supply || supply <= 0n ? "—" : `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(tokens * 10_000n / supply) / 100)}%`;
}

export function strategyQuoteAmount(value: bigint | undefined) {
  if (value === undefined) return "—";
  const [whole, decimals] = formatUnits(value, 6).split(".");
  const grouped = BigInt(whole).toLocaleString("en-US");
  return `${grouped}${decimals ? `.${decimals}` : ""} USDC.e`;
}

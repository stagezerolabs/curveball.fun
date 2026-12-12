import type { Address } from "viem";

/** Quote per token for Curveball’s volatile pools. The market token has 18 decimals. */
export function poolPriceWeth({
  marketToken,
  quoteToken,
  token0,
  token1,
  reserves,
  quoteDecimals = 18,
}: {
  marketToken: Address;
  quoteToken?: Address;
  token0?: Address;
  token1?: Address;
  quoteDecimals?: number;
  reserves?: readonly [bigint, bigint, bigint];
}): number | null {
  if (!quoteToken || !token0 || !token1 || !reserves) return null;
  const market = marketToken.toLowerCase();
  const quote = quoteToken.toLowerCase();
  const first = token0.toLowerCase();
  const second = token1.toLowerCase();
  if (market === quote) return null;
  const marketFirst = first === market && second === quote;
  if (!marketFirst && !(first === quote && second === market)) return null;
  const [tokenReserve, quoteReserve] = marketFirst
    ? [reserves[0], reserves[1]]
    : [reserves[1], reserves[0]];
  if (tokenReserve <= 0n || quoteReserve <= 0n) return null;
  return (Number(quoteReserve) / Number(tokenReserve)) * 10 ** (18 - quoteDecimals);
}

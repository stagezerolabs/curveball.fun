import { parseAbi } from "viem";
import { quotePriceX18 } from "../../../indexing/quoteUnits.mjs";

const poolAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint256,uint256,uint256)",
]);
const cacheMs = 10_000;
const maxStaleMs = 60_000;

export function createMarketValuator({ client, now = Date.now }) {
  const pools = new Map();

  async function poolPrice(market) {
    if (!market.poolAddress || !market.quoteTokenAddress) return null;
    const key = `${market.poolAddress}:${market.tokenAddress}:${market.quoteTokenAddress}:${market.quoteDecimals}`.toLowerCase();
    let entry = pools.get(key);
    if (!entry) {
      entry = { value: null, retryAt: 0, pending: null };
      pools.set(key, entry);
      if (pools.size > 1024) pools.delete(pools.keys().next().value);
    }
    if (!entry.pending && now() >= entry.retryAt) {
      entry.pending = (async () => {
        try {
          const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
          const [token0, token1, reserves] = await Promise.all(
            ["token0", "token1", "getReserves"].map((functionName) =>
              client.readContract({ address: market.poolAddress, abi: poolAbi, functionName, blockNumber }),
            ),
          );
          const token = market.tokenAddress.toLowerCase();
          const quote = market.quoteTokenAddress.toLowerCase();
          const first = token0.toLowerCase() === token && token1.toLowerCase() === quote;
          if (token === quote || (!first && !(token1.toLowerCase() === token && token0.toLowerCase() === quote)))
            throw new Error("Pool assets do not match the market.");
          const tokenReserve = reserves[first ? 0 : 1];
          const quoteReserve = reserves[first ? 1 : 0];
          if (tokenReserve <= 0n || quoteReserve <= 0n) throw new Error("Pool has no liquidity.");
          entry.value = {
            price: quotePriceX18(quoteReserve, tokenReserve, market.quoteDecimals ?? 18).toString(),
            block: blockNumber.toString(),
            at: now(),
          };
          entry.retryAt = now() + cacheMs;
        } catch {
          // Keep a bounded last known spot price; never relabel a fill as current spot.
          entry.retryAt = now() + 5_000;
        } finally {
          entry.pending = null;
        }
      })();
    }
    if (entry.pending) await entry.pending;
    return entry.value && now() - entry.value.at < maxStaleMs ? entry.value : null;
  }

  return async function valueMarket(market) {
    let price = null;
    let source = null;
    let valuation = null;
    if (market.isGraduated) {
      valuation = await poolPrice(market);
      price = valuation?.price ?? null;
      if (price !== null) source = "pool";
    } else if (market.metrics.virtualQuote != null && market.metrics.virtualToken != null) {
      const tokens = BigInt(market.metrics.virtualToken);
      if (tokens > 0n) {
        price = quotePriceX18(BigInt(market.metrics.virtualQuote), tokens, market.quoteDecimals ?? 18).toString();
        source = "curve";
      }
    }
    return {
      ...market,
      metrics: {
        ...market.metrics,
        lastExecutionPriceX18: market.isGraduated ? market.metrics.currentPriceX18 : null,
        currentPriceX18: price,
        priceSource: source,
        valuationBlock: valuation?.block ?? null,
        valuationAt: valuation ? new Date(valuation.at).toISOString() : null,
      },
    };
  };
}

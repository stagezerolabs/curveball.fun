import { expect, test } from "bun:test";
import { marketRowToToken } from "./api";

const row = {
  factoryAddress: "0xc2c337301303d8be4803042425aa5a325d30e6d7",
  tokenAddress: "0x65014edd6ea4a53152780742360fb4685abab689",
  launchpadAddress: "0xc2c337301303d8be4803042425aa5a325d30e6d7",
  creatorAddress: "0x7e6b1befc7dd622c20961140779ef61cd9c62ce4",
  name: "Curveball", symbol: "CURVE", slug: "curve", metadataUri: "",
  imageUrl: null, bio: null, description: null, website: null, xUrl: null,
  telegramUrl: null, discordUrl: null, socialsEdited: false,
  state: "graduated" as const, readyAt: null, isGraduated: true,
  poolAddress: "0x79d88ddf6b20424cb735886405fe17852995b620",
  launchedAt: "2026-11-25T18:01:21.000Z", launchBlock: "28023922",
  policy: {
    totalSupply: "1000000000000000000000000000", curveSupply: "800000000000000000000000000",
    initialVirtualQuote: "1000000000000000000", graduationTargetQuote: "4000000000000000000",
    feeBps: 75, creatorFeeShareBps: 5000, buybackFeeShareBps: 2500, creatorTaxBps: 0,
  },
  metrics: {
    virtualQuote: "5000000000000000000", virtualToken: "200000000000000000000000000",
    sold: "800000000000000000000000000", currentPriceX18: "42921214358",
    tradeCount: 1597, uniqueTraderCount: 88, recentGrossQuoteVolume: "1200000000000000000",
    buyQuoteVolume24h: "1000000000000000000", sellQuoteVolume24h: "200000000000000000",
    athPriceX18: "127559328843", change1hBps: 3820, change6hBps: 3360, change24hBps: 2860,
    latestTradeAt: "2026-12-21T11:10:43.000Z",
  },
};

test("current FDV and activity stats come from the same market snapshot", async () => {
  const token = await marketRowToToken(row as Parameters<typeof marketRowToToken>[0]);
  expect(token.marketCap).toBeCloseTo(42.921214358, 8);
  expect(token.price).toBeCloseTo(4.2921214358e-8, 15);
  expect(token.previewStats).toMatchObject({
    transactions: 1597, volume24h: 1.2, buyVolume24h: 1, sellVolume24h: 0.2,
    change1h: 38.2, change6h: 33.6, change24h: 28.6,
    lastTradeAt: "2026-12-21T11:10:43.000Z",
  });
});

test("missing spot valuation stays unavailable rather than using an execution FDV", async () => {
  const token = await marketRowToToken({ ...row, metrics: { ...row.metrics, currentPriceX18: null } } as Parameters<typeof marketRowToToken>[0]);
  expect(token.price).toBeNull();
  expect(token.marketCap).toBeNull();
  expect(token.previewStats?.transactions).toBe(1597);
});

test("USDC activity volumes use six decimals", async () => {
  const token = await marketRowToToken({ ...row, quoteSymbol: "USDC.e", quoteDecimals: 6,
    metrics: { ...row.metrics, recentGrossQuoteVolume: "1200000", buyQuoteVolume24h: "1000000", sellQuoteVolume24h: "200000" },
  } as Parameters<typeof marketRowToToken>[0]);
  expect(token.previewStats?.volume24h).toBe(1.2);
  expect(token.previewStats?.buyVolume24h).toBe(1);
});

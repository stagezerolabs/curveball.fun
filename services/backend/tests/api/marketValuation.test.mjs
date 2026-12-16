import { expect, test } from "bun:test";
import { aggregateUsdCandles, historicalQuoteRates } from "../../src/api/features/markets/valuation.mjs";

const rows = [
  { time: 60, open_price_x18: "10", high_price_x18: "20", low_price_x18: "9", close_price_x18: "15", gross_quote_volume: "3" },
  { time: 120, open_price_x18: "8", high_price_x18: "15", low_price_x18: "7", close_price_x18: "10", gross_quote_volume: "4" },
  { time: 300, open_price_x18: "9", high_price_x18: "14", low_price_x18: "8", close_price_x18: "11", gross_quote_volume: "5" },
];

test("converts each minute before taking the USD high and rolling up OHLC", () => {
  const rates = new Map([[60, 100n], [120, 200n], [300, 100n]]);
  const result = aggregateUsdCandles(rows, rates, 300, null, 2);
  expect(result.athPriceX18).toBe("30");
  expect(result.athAt).toBe(120);
  expect(result.items[0]).toEqual({
    bucketStart: "1970-01-01T00:00:00.000Z",
    openPriceX18: "10",
    highPriceX18: "30",
    lowPriceX18: "9",
    closePriceX18: "20",
    grossQuoteVolume: "7",
  });
  expect(aggregateUsdCandles(rows, rates, 300, 300, 1)).toMatchObject({
    athPriceX18: "30",
    athAt: 120,
    items: [{ highPriceX18: "14" }],
  });
});

test("uses USDC.e at par across every candle", async () => {
  const rates = await historicalQuoteRates("usdc", [60, 120, 300]);
  const result = aggregateUsdCandles(rows, rates, 300, null, 2);
  expect(result.athPriceX18).toBe("20");
  expect(result.athAt).toBe(60);
});

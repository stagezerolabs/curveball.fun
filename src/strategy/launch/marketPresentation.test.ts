import { expect, test } from "bun:test";
import { marketChange24h, formatMarketChange, marketReferenceStale } from "./marketPresentation";
import type { RisexCatalog, RisexMarket } from "../useRisexMarkets";

const market: RisexMarket = { id: "1", name: "BTC/USDC", symbol: "BTC", referencePrice: "999", maxLeverage: "50", active: true, unlocked: true, postOnly: false, reduceOnly: false };

test("cached reference statistics expire by source age even while a request hangs", () => {
  const now = Date.parse("2026-12-18T22:00:00Z");
  const catalog: RisexCatalog = { source: "RISEx", environment: "mainnet", priceKind: "reference", observedAt: new Date(now).toISOString(), stale: false, lastError: null, markets: [market] };
  expect(marketReferenceStale(catalog, now + 360_000)).toBe(false);
  expect(marketReferenceStale(catalog, now + 360_001)).toBe(true);
  expect(marketReferenceStale({ ...catalog, stale: true }, now)).toBe(true);
  expect(marketReferenceStale({ ...catalog, observedAt: "invalid" }, now)).toBe(true);
  expect(marketReferenceStale(catalog, now - 10_001)).toBe(true);
  expect(marketReferenceStale(undefined, now)).toBe(true);
});

test("24-hour percentage uses the matching REST last price and price delta, not the oracle mark", () => {
  expect(marketChange24h({ ...market, price: "120", lastPrice: "110", priceChange24h: "10" })).toBe(10);
  expect(marketChange24h({ ...market, lastPrice: "90", priceChange24h: "-10" })).toBe(-10);
  expect(marketChange24h({ ...market, lastPrice: "0.0005", priceChange24h: "0.0001" })).toBe(25);
  expect(marketChange24h({ ...market, lastPrice: "100.05", priceChange24h: "0.05" })).toBe(0.1);
  expect(marketChange24h({ ...market, lastPrice: "99.95", priceChange24h: "-0.05" })).toBe(-0.1);
});

test("unknown and invalid history does not become a fabricated zero or a percentage", () => {
  for (const fields of [{}, { lastPrice: "0", priceChange24h: "0" }, { lastPrice: "1", priceChange24h: "1" }, { lastPrice: "1", priceChange24h: "2" }, { lastPrice: "1e2", priceChange24h: "1" }, { lastPrice: "1", priceChange24h: "NaN" }, { lastPrice: "1", priceChange24h: "0.999999999999999999999999999999" }]) {
    expect(marketChange24h({ ...market, ...fields })).toBeNull();
  }
  expect(marketChange24h({ ...market, lastPrice: "100", priceChange24h: "0" })).toBe(0);
  expect(formatMarketChange(null)).toBe("—");
  expect(formatMarketChange(0)).toBe("0.0%");
  expect(formatMarketChange(1.2)).toBe("+1.2%");
  expect(formatMarketChange(-1.2)).toBe("-1.2%");
});

import { expect, test } from "bun:test";
import { compareMarketAttention } from "./marketAttention";
import type { MarketPreviewStats } from "./marketPreviewStats";

const now = Date.parse("2026-12-16T00:00:00Z");
const base: MarketPreviewStats = {
  athMarketCap: null,
  transactions: 0,
  traders: 0,
  volume24h: 0,
  change1h: null,
  change6h: null,
  change24h: null,
};

test("markets with more active wallets rank first regardless of buy or sell direction", () => {
  const sellOff = { ...base, buyVolume24h: 0, sellVolume24h: 50, activeWallets24h: 20 };
  const gaining = { ...base, buyVolume24h: 5, sellVolume24h: 2, activeWallets24h: 2 };
  expect(compareMarketAttention(sellOff, gaining, now)).toBeLessThan(0);
});

test("volume then trade recency break ties between equally active wallets", () => {
  const older = { ...base, activeWallets24h: 2, volume24h: 5, lastTradeAt: "2026-12-15T22:00:00Z" };
  const newer = { ...older, lastTradeAt: "2026-12-15T23:00:00Z" };
  expect(compareMarketAttention(newer, older, now)).toBeLessThan(0);
  expect(compareMarketAttention({ ...older, volume24h: 6 }, newer, now)).toBeLessThan(0);
});

test("legacy snapshots fall back to recent volume and trade recency", () => {
  const active = { ...base, volume24h: 1, lastTradeAt: "2026-12-15T23:00:00Z" };
  const quiet = { ...base, volume24h: 50, lastTradeAt: "2026-12-10T00:00:00Z" };
  expect(compareMarketAttention(active, quiet, now)).toBeLessThan(0);
  expect(compareMarketAttention(quiet, undefined, now)).toBeLessThan(0);
});

test("a market with a recent trade and no attributed wallets outranks quiet markets", () => {
  const active = { ...base, activeWallets24h: 0, lastTradeAt: "2026-12-15T23:00:00Z" };
  const quiet = { ...base, activeWallets24h: 0, lastTradeAt: "2026-12-13T23:00:00Z" };
  expect(compareMarketAttention(active, quiet, now)).toBeLessThan(0);
});

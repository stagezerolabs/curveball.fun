import { expect, test } from "bun:test";
import { fundingBudget, isMarketFundingIntent } from "./marketFunding";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";

test("ETH funding reserves RISE gas without creating a negative purchase budget", () => {
  expect(fundingBudget(10n ** 15n, "ETH")).toBe(
    10n ** 15n - NATIVE_GAS_RESERVE,
  );
  expect(fundingBudget(NATIVE_GAS_RESERVE, "ETH")).toBe(0n);
  expect(fundingBudget(1n, "ETH")).toBe(0n);
  expect(fundingBudget(10_000_000n, "USDC")).toBe(10_000_000n);
});

test("saved purchases reject malformed identities, budgets, and unknown phases", () => {
  const intent = {
    version: 1,
    chainId: 4153,
    account: `0x${"11".repeat(20)}`,
    market: `0x${"22".repeat(20)}`,
    factory: `0x${"33".repeat(20)}`,
    symbol: "TEST",
    quoteId: `0x${"44".repeat(32)}`,
    sourceChainId: 8453,
    asset: "USDC",
    outputAsset: "ETH",
    inputAmount: "10000000",
    budget: "1000000000000000",
    phase: "funding",
    purpose: "purchase",
    purchaseHash: null,
  };
  expect(isMarketFundingIntent(intent)).toBe(true);
  for (const patch of [
    { chainId: 1 },
    { account: "wrong" },
    { budget: "0" },
    { budget: "-1" },
    { phase: "auto-buy" },
    { outputAsset: "USD" },
    { purchaseHash: "0x123" },
    { quoteId: "0x123" },
  ])
    expect(isMarketFundingIntent({ ...intent, ...patch })).toBe(false);
});

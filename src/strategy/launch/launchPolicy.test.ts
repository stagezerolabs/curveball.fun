import { expect, test } from "bun:test";
import { minimumStrategyInitialBuy, strategyInitialBuyTokens, strategyInitialBuyQuote, strategyFeeBreakdown, type OpeningCurvePolicy } from "./launchPolicy";

const policy: OpeningCurvePolicy = {
  graduationTarget: 5_815_252_696n,
  tokenSupply: 1_000_000_000n * 10n ** 18n,
  curveSupply: 800_000_000n * 10n ** 18n,
  feeBps: 75,
  creatorTaxBps: 0,
};

test("minimum initial buy acquires 10% of curve tokens, including opening fees and rounding", () => {
  for (const creatorTaxBps of [0, 1, 50]) {
    const curve = { ...policy, creatorTaxBps };
    const minimum = minimumStrategyInitialBuy(curve);
    expect(minimum.tokens).toBe(80_000_000n * 10n ** 18n);
    expect(strategyInitialBuyTokens(curve, minimum.spend)).toBeGreaterThanOrEqual(minimum.tokens);
    expect(strategyInitialBuyTokens(curve, minimum.spend - 1n)).toBeLessThan(minimum.tokens);
    expect(minimum.spend).not.toBe(policy.graduationTarget / 10n);
  }
});

test("minimum calculation rejects missing reserves and does not repurpose the deployed wallet cap", () => {
  expect(() => minimumStrategyInitialBuy({ ...policy, curveSupply: policy.tokenSupply })).toThrow();
  expect(() => minimumStrategyInitialBuy({ ...policy, graduationTarget: 0n })).toThrow();
  expect(() => minimumStrategyInitialBuy({ ...policy, graduationTarget: 1n })).toThrow();
  expect(() => minimumStrategyInitialBuy({ ...policy, feeBps: -1 })).toThrow();
  expect(strategyInitialBuyTokens(policy, 0n)).toBe(0n);
});

test("initial buy quotes conserve the budget and cap received tokens at the curve supply", () => {
  for (const feeBps of [0, 75, 250]) {
    for (const creatorTaxBps of [0, 50]) {
      const curve = { ...policy, feeBps, creatorTaxBps };
      for (const spend of [0n, 1n, 1000n, minimumStrategyInitialBuy(curve).spend, curve.graduationTarget * 10n]) {
        const quote = strategyInitialBuyQuote(curve, spend);
        expect(quote.curveQuote + quote.tradingFee + quote.creatorTax + quote.openingTax).toBe(quote.spent);
        expect(quote.spent + quote.unused).toBe(spend);
        expect(quote.unused).toBeGreaterThanOrEqual(0n);
        expect(quote.tokensOut).toBeGreaterThanOrEqual(0n);
        expect(quote.tokensOut).toBeLessThanOrEqual(curve.curveSupply);
        expect(quote.curveQuote).toBeLessThanOrEqual(curve.graduationTarget);
      }
    }
  }
  const full = strategyInitialBuyQuote(policy, policy.graduationTarget * 10n);
  expect(full.tokensOut).toBe(policy.curveSupply);
  expect(full.curveQuote).toBe(policy.graduationTarget);
  expect(full.unused).toBeGreaterThan(0n);
  const minimum = strategyInitialBuyQuote(policy, minimumStrategyInitialBuy(policy).spend);
  expect(minimum.tradingFee).toBe(minimum.curveQuote * 75n / 10_000n);
  expect(minimum.openingTax).toBe(minimum.curveQuote * 9900n / 10_000n);
});

const fees = { feeBps: 75, creatorShareBps: 5000, buybackShareBps: 2500, creatorTaxBps: 0 };
test("fee example conserves the existing four buckets, including creator tax", () => {
  expect(strategyFeeBreakdown(100_000n, 2500, fees)).toEqual({ perp: 12_500n, creator: 37_500n, curve: 25_000n, protocol: 25_000n });
  expect(strategyFeeBreakdown(100_000n, 2500, { ...fees, creatorTaxBps: 50 })).toEqual({ perp: 17_500n, creator: 52_500n, curve: 15_000n, protocol: 15_000n });
  for (const total of [0n, 1n, 10n, 100_001n, 1_000_000_000n]) {
    for (const allocation of [0, 25, 2500, 5000]) {
      const split = strategyFeeBreakdown(total, allocation, { ...fees, creatorTaxBps: 37 });
      expect(Object.values(split).reduce((sum, value) => sum + value, 0n)).toBe(total);
      expect(split.perp).toBeGreaterThanOrEqual(0n);
      expect(split.protocol).toBeGreaterThanOrEqual(0n);
    }
  }
});

test("fee policy honors runtime shares and rejects unsupported allocations", () => {
  expect(strategyFeeBreakdown(100_000n, 5000, { ...fees, creatorShareBps: 4000, buybackShareBps: 1000 })).toEqual({ perp: 20_000n, creator: 20_000n, curve: 10_000n, protocol: 50_000n });
  expect(() => strategyFeeBreakdown(100n, 5001, fees)).toThrow();
  expect(() => strategyFeeBreakdown(100n, 2500, { ...fees, creatorShareBps: 9000 })).toThrow();
  expect(() => strategyFeeBreakdown(100n, 2500, { ...fees, feeBps: 0 })).toThrow();
});

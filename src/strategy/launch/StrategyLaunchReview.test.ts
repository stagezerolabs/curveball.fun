import { expect, test } from "bun:test";
import { readStrategyPreviewDraft } from "../previewModel";
import { strategyLaunchReviewHref } from "./StrategyLaunchReview";
import type { RisexMarket } from "../useRisexMarkets";

const market: RisexMarket = {
  id: "72", symbol: "TEST/USDC", name: "TEST/USDC", referencePrice: "1", maxLeverage: "3",
  active: true, unlocked: true, postOnly: false, reduceOnly: false,
};
const draft = { ...readStrategyPreviewDraft("?market=72&marketLabel=FAKE%2FUSDC&name=Example&symbol=EX&leverage=3"), spotBuy: "100" };

test("review rejects buys below the required curve allocation and disallowed venue policies", () => {
  expect(strategyLaunchReviewHref({ ...draft, spotBuy: "99.999999" }, 100_000_000n, market)).toBeNull();
  expect(strategyLaunchReviewHref(draft, 0n, market)).toBeNull();
  expect(strategyLaunchReviewHref(draft, 100_000_000n, undefined)).toBeNull();
  for (const change of [{ active: false }, { unlocked: false }, { postOnly: true }, { reduceOnly: true }, { maxLeverage: "2" }, { maxLeverage: "NaN" }, { id: "73" }]) {
    expect(strategyLaunchReviewHref(draft, 100_000_000n, { ...market, ...change })).toBeNull();
  }
});

test("review binds one catalog market and carries the verified label rather than a client label", () => {
  const href = strategyLaunchReviewHref(draft, 100_000_000n, market);
  expect(href).not.toBeNull();
  const params = new URL(href!, "http://localhost").searchParams;
  expect(params.get("market")).toBe("72");
  expect(params.get("marketLabel")).toBe("TEST/USDC");
  expect(params.get("spotBuy")).toBe("100");
});

test("the removed funding field cannot carry a hidden seed from an old draft", () => {
  const href = strategyLaunchReviewHref({ ...draft, seed: "25" }, 100_000_000n, market);
  expect(new URL(href!, "http://localhost").searchParams.get("seed")).toBe("0");
  expect(readStrategyPreviewDraft("").seed).toBe("0");
});

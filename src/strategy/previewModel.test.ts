import { expect, test } from "bun:test";
import {
  readStrategyPreviewDraft,
  strategyFeeExample,
  strategyPreviewHref,
  strategyPreviewScenarios,
} from "./previewModel";

test("the 10,000 USDC.e policy example uses only the eligible creator share", () => {
  expect(strategyFeeExample(10_000_000_000n, 2_500)).toEqual({
    baseFee: 75_000_000n,
    tax: 0n,
    eligibleCreator: 37_500_000n,
    creator: 28_125_000n,
    sharedBuyback: 18_750_000n,
    protocol: 18_750_000n,
    strategy: 9_375_000n,
  });
});

test("creator tax increases the eligible credit while protocol and CURVE keep their allocations", () => {
  const split = strategyFeeExample(10_000_000_000n, 2_500, 50);
  expect(split.tax).toBe(50_000_000n);
  expect(split.strategy).toBe(21_875_000n);
  expect(split.protocol).toBe(18_750_000n);
  expect(split.sharedBuyback).toBe(18_750_000n);
  expect(split.creator + split.strategy + split.protocol + split.sharedBuyback)
    .toBe(split.baseFee + split.tax);
  expect(() => strategyFeeExample(100n, 5_001)).toThrow(RangeError);
});

test("review links carry the draft and add the launch edit mode on return", () => {
  const draft = readStrategyPreviewDraft("?market=2&side=short&feeBps=5000&seed=90.50&name=A%26B&symbol=abc&taxBps=8");
  expect(draft).toMatchObject({ market: "2", side: "short", feeBps: 5_000, seed: "90.50", name: "A&B", symbol: "ABC", taxBps: 8 });
  const edit = new URL(strategyPreviewHref(draft, true), "http://localhost");
  expect(edit.pathname).toBe("/launch");
  expect(edit.searchParams.get("type")).toBe("strategy");
  expect(readStrategyPreviewDraft(edit.search)).toEqual(draft);
});

test("the replay caps credited margin and tracks principal separately from the buyback budget", () => {
  const draft = readStrategyPreviewDraft("?market=4&side=short&feeBps=5000&seed=100&taxBps=50");
  const replay = strategyPreviewScenarios(draft);
  expect(replay.find(({ id }) => id === "opening")?.position).toBeNull();
  expect(replay.find(({ id }) => id === "live")?.position).toMatchObject({
    market: "SOL/USDC", side: "Short", margin: "100 USDC.e", notional: "200 USDC.e",
  });
  expect(replay.find(({ id }) => id === "closed")?.balances).toMatchObject({
    returnedPrincipal: "100 USDC.e", returnedProfit: "20 USDC.e", buybackBudget: "20 USDC.e",
  });
  expect(replay.find(({ id }) => id === "burn-confirmed")?.balances).toMatchObject({
    returnedPrincipal: "100 USDC.e", buybackBudget: "15 USDC.e", burnedTokens: "5000",
  });
});

test("a draft with neither seed nor fee allocation only has an unfunded replay state", () => {
  const draft = readStrategyPreviewDraft("?feeBps=0&seed=0");
  expect(strategyPreviewScenarios(draft).map(({ id }) => id)).toEqual(["awaiting-funding"]);
});

test("verified RISEx assets and selected preview leverage survive review and edit links", () => {
  const draft = readStrategyPreviewDraft("?market=54&leverage=5&seed=10&feeBps=0");
  expect(draft.market).toBe("54");
  expect(draft.leverage).toBe(5);
  expect(readStrategyPreviewDraft(new URL(strategyPreviewHref(draft, true), "http://localhost").search)).toEqual(draft);
  expect(strategyPreviewScenarios(draft).find(({ id }) => id === "live")?.position?.notional).toBe("50 USDC.e");
  expect(readStrategyPreviewDraft("?leverage=100").leverage).toBe(2);
});

test("other venue market identities and labels survive review without adding positions", () => {
  const draft = readStrategyPreviewDraft("?market=72&marketLabel=TEST%2FUSDC&side=short&seed=10");
  expect(draft.market).toBe("72");
  expect(draft.marketLabel).toBe("TEST/USDC");
  expect(readStrategyPreviewDraft(new URL(strategyPreviewHref(draft, true), "http://localhost").search)).toEqual(draft);
  expect(strategyPreviewScenarios(draft).find(({ id }) => id === "live")?.position?.market).toBe("TEST/USDC");
  expect(readStrategyPreviewDraft("?market=../1").market).toBe("1");
  expect(readStrategyPreviewDraft("?market=65536").market).toBe("1");
});

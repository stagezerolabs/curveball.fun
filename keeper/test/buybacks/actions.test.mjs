import { test } from "node:test";
import assert from "node:assert/strict";
import {
  harness,
  DAY,
  NOW,
  idleBuyback,
  token,
} from "../support/keeper-harness.mjs";

test("a skipped conversion backs off instead of retrying every sweep", async () => {
  const { keeper, writes, logs, advance } = harness({
    market: { state: "graduated", soldOut: true },
    buyback: { ...idleBuyback, balance: 5n },
    buybackSkips: true,
  });
  await keeper.tick();
  await keeper.tick();
  assert.deepEqual(writes, ["convert"]);
  assert.match(logs[0], /Buyback skipped \(price outside the band\)/);
  advance(3_600_000);
  await keeper.tick();
  assert.deepEqual(writes, ["convert", "convert"]);
});

test("a completed conversion empties the market credit", async () => {
  const { keeper, writes } = harness({
    market: { state: "graduated", soldOut: true },
    buyback: { ...idleBuyback, balance: 5n },
  });
  await keeper.tick();
  await keeper.tick();
  assert.deepEqual(writes, ["convert"]);
});

test("a below-minimum conversion is not submitted", async () => {
  const buyback = { ...idleBuyback, balance: 5n };
  const { keeper, writes, advance } = harness({
    market: { state: "graduated", soldOut: true },
    buyback,
    conversionQuote: 2_500_000_000_000_000n - 1n,
  });
  await keeper.tick();
  advance(3_599_999);
  await keeper.tick();
  assert.deepEqual(writes, []);
  advance(1);
  await keeper.tick();
  assert.deepEqual(writes, []);
});

test("a successful conversion waits one hour before another", async () => {
  const buyback = { ...idleBuyback, balance: 5n };
  const { keeper, writes, advance } = harness({
    market: { state: "graduated", soldOut: true },
    buyback,
  });
  await keeper.tick();
  buyback.balance = 5n;
  advance(3_599_999);
  await keeper.tick();
  assert.deepEqual(writes, ["convert"]);
  advance(1);
  await keeper.tick();
  assert.deepEqual(writes, ["convert", "convert"]);
});

test("a shared CURVE buyback runs once when stale", async () => {
  const { keeper, writes, advance } = harness({
    market: { state: "graduated", soldOut: true },
    buyback: { ...idleBuyback, last: NOW - DAY + 1n },
    quoteBudget: 5n,
    curveTarget: token,
  });
  await keeper.tick();
  assert.deepEqual(writes, []);
  advance(1_000);
  await keeper.tick();
  await keeper.tick();
  assert.deepEqual(writes, ["buyback"]);
});

test("USDC.e fees convert through WETH before the shared CURVE burn", async () => {
  const { keeper, writes } = harness({
    market: { state: "graduated", soldOut: true },
    quoteKind: "usdc",
    quoteBudget: 5_000_000n,
    curveTarget: token,
  });
  await keeper.tick();
  assert.deepEqual(writes, ["convertQuote", "buyback"]);
});

test("a buyback above the ceiling waits and submits once it reaches the ceiling", async () => {
  const tokensBurned = 1_000_000n * 10n ** 18n;
  let quoteSpent = 101n;
  const { keeper, writes, logs, advance } = harness({
    market: { state: "graduated", soldOut: true },
    quoteBudget: 500n,
    curveTarget: token,
    maxBuybackWethPerMillionCurve: 100n,
    simulateBuyback: () => ({ quoteSpent, tokensBurned }),
  });
  await keeper.tick();
  assert.deepEqual(writes, []);
  assert.match(logs[0], /simulated price exceeds/);
  quoteSpent = 100n;
  advance(3_599_999);
  await keeper.tick();
  assert.deepEqual(writes, []);
  advance(1);
  await keeper.tick();
  assert.deepEqual(writes, ["buyback"]);
});

test("a guarded USDC.e treasury only buys CURVE with a confirmed simulation quote", async () => {
  const { keeper, writes, logs } = harness({
    market: { state: "graduated", soldOut: true },
    quoteKind: "usdc",
    quoteBudget: 5_000_000n,
    curveTarget: token,
    maxBuybackWethPerMillionCurve: 100n,
    simulateBuyback: () => null,
  });
  await keeper.tick();
  assert.deepEqual(writes, ["convertQuote"]);
  assert.match(logs[0], /did not confirm WETH spent and CURVE burned/);
});

test("shadow logs the lower ceiling and enforcement applies it", async () => {
  for (const mode of ["shadow", "enforce"]) {
    const { keeper, writes, historyLogs } = harness({
      market: { state: "graduated", soldOut: true },
      quoteBudget: 500n,
      curveTarget: token,
      maxBuybackWethPerMillionCurve: 100n,
      simulateBuyback: () => ({ quoteSpent: 90n, tokensBurned: 1_000_000n * 10n ** 18n }),
      buybackHistory: { mode, days: 14, read: async () => ({ samples: 14, discountedMedian: 80n }) },
    });
    await keeper.tick();
    assert.deepEqual(writes, mode === "shadow" ? ["buyback"] : []);
    assert.match(historyLogs[0], /fixed .*\(allow\); dynamic .*\(defer\)/);
  }
});

test("missing price history leaves the fixed shadow ceiling active and defers in enforcement mode", async () => {
  for (const mode of ["shadow", "enforce"]) {
    const { keeper, writes } = harness({
      market: { state: "graduated", soldOut: true },
      quoteBudget: 500n,
      curveTarget: token,
      maxBuybackWethPerMillionCurve: 100n,
      simulateBuyback: () => ({ quoteSpent: 90n, tokensBurned: 1_000_000n * 10n ** 18n }),
      buybackHistory: { mode, days: 14, read: async () => ({ samples: 5 }) },
    });
    await keeper.tick();
    assert.deepEqual(writes, mode === "shadow" ? ["buyback"] : []);
  }
});

test("a USDC.e market token fee uses the USDC.e conversion minimum", async () => {
  const { keeper, writes } = harness({
    market: { state: "graduated", soldOut: true },
    quoteKind: "usdc",
    buyback: { ...idleBuyback, balance: 5n },
    conversionQuote: 1_000_000n,
  });
  await keeper.tick();
  assert.deepEqual(writes, ["convert"]);
});

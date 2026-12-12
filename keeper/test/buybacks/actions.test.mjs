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

import { expect, test } from "bun:test";
import { getAddress } from "viem";
import { parsePaymentAmount } from "./stablecoinTrading";
import { parsePendingStablecoinBuy } from "./pendingStablecoinBuy";

test("USDC.e amounts and Max retain all six decimal places", () => {
  expect(parsePaymentAmount("100", 6)).toBe(100_000_000n);
  expect(parsePaymentAmount("12.345678", 6)).toBe(12_345_678n);
  expect(parsePaymentAmount("0.000001", 6)).toBe(1n);
  expect(parsePaymentAmount("0", 6)).toBe(0n);
});

test("payments reject excess precision, negative input, and scientific notation", () => {
  for (const amount of ["1.0000001", "-1", "1e6", "NaN", ".", ""]) {
    expect(() => parsePaymentAmount(amount, 6)).toThrow();
  }
});

test("pending buys restore the submitted identity without payment amounts or private data", () => {
  const pending = {
    batchId: "batch-123",
    chainId: 4153,
    account: getAddress("0x0000000000000000000000000000000000000001"),
    launchpad: getAddress("0x0000000000000000000000000000000000000002"),
    token: getAddress("0x0000000000000000000000000000000000000003"),
  };
  expect(
    parsePendingStablecoinBuy(JSON.parse(JSON.stringify(pending))),
  ).toEqual({ ...pending, venue: "curve" });
  expect(parsePendingStablecoinBuy({ ...pending, venue: "pool" })).toEqual({
    ...pending,
    venue: "pool",
  });
  expect(
    parsePendingStablecoinBuy({ ...pending, account: "invalid" }),
  ).toBeNull();
  expect(parsePendingStablecoinBuy({ ...pending, batchId: "" })).toBeNull();
  expect(parsePendingStablecoinBuy({ ...pending, chainId: "4153" })).toBeNull();
  expect(parsePendingStablecoinBuy(null)).toBeNull();
});

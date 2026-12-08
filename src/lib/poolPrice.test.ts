import { expect, test } from "bun:test";
import { poolPriceWeth } from "./poolPrice";

const marketToken = "0x0000000000000000000000000000000000000001";
const quoteToken = "0x0000000000000000000000000000000000000002";
const pair = { marketToken, quoteToken } as const;

test("prices a token in WETH regardless of pool token order", () => {
  expect(poolPriceWeth({
    ...pair,
    token0: marketToken,
    token1: quoteToken,
    reserves: [1000000000000000000000n, 2000000000000000000n, 0n],
  })).toBe(0.002);
  expect(poolPriceWeth({
    ...pair,
    token0: quoteToken,
    token1: marketToken,
    reserves: [2000000000000000000n, 1000000000000000000000n, 0n],
  })).toBe(0.002);
});

test("missing, empty, and unrelated pools have no price", () => {
  expect(poolPriceWeth(pair)).toBeNull();
  expect(poolPriceWeth({
    ...pair, token0: marketToken, token1: quoteToken, reserves: [0n, 1n, 0n],
  })).toBeNull();
  expect(poolPriceWeth({
    ...pair, token0: marketToken, token1: quoteToken, reserves: [1n, 0n, 0n],
  })).toBeNull();
  expect(poolPriceWeth({
    ...pair, token0: marketToken, token1: marketToken, reserves: [1n, 1n, 0n],
  })).toBeNull();
});

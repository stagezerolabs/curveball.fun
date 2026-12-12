import { expect, test } from "bun:test";
import { quotePriceMultiplier, quotePriceX18 } from "../../src/indexing/quoteUnits.mjs";

test("one WETH and one six-decimal USDC.e per token produce the same x18 price", () => {
  const tokenAmount = 10n ** 18n;
  expect(quotePriceX18(10n ** 18n, tokenAmount, 18)).toBe(10n ** 18n);
  expect(quotePriceX18(10n ** 6n, tokenAmount, 6)).toBe(10n ** 18n);
  expect(quotePriceMultiplier(6)).toBe(10n ** 30n);
});

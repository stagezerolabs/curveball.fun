import { expect, test } from "bun:test";
import { createMarketValuator } from "../../src/api/features/markets/currentValuation.mjs";

const token = "0x65014edd6ea4a53152780742360fb4685abab689";
const quote = "0x4200000000000000000000000000000000000006";
const market = {
  tokenAddress: token, quoteTokenAddress: quote, quoteDecimals: 18,
  isGraduated: true, poolAddress: "0x79d88ddf6b20424cb735886405fe17852995b620",
  metrics: { currentPriceX18: "38943674965", virtualQuote: "5", virtualToken: "2" },
};
const reserves = [BigInt("0x4cba761ee96a413a"), BigInt("0x6a8d771d280e7becb7dd56"), 0n];

function fixture({ reversed = false, decimals = 18 } = {}) {
  let reads = 0;
  let failing = false;
  let time = 100_000;
  const client = {
    getBlockNumber: async () => 30245684n,
    readContract: async ({ functionName, blockNumber }) => {
      reads++;
      expect(blockNumber).toBe(30245684n);
      if (failing) throw Error("RPC unavailable");
      if (functionName === "token0") return reversed ? token : quote;
      if (functionName === "token1") return reversed ? quote : token;
      const values = decimals === 6 ? [2_000_000n, 10n ** 18n, 0n] : reserves;
      return reversed ? [values[1], values[0], values[2]] : values;
    },
  };
  return {
    value: createMarketValuator({ client, now: () => time }),
    reads: () => reads,
    advance: (ms) => { time += ms; },
    fail: () => { failing = true; },
  };
}

test("the reported large buy uses post-trade reserves for current FDV, preserving execution price", async () => {
  const { value } = fixture();
  const row = await value(market);
  expect(row.metrics.currentPriceX18).toBe("42921214358");
  expect(row.metrics.lastExecutionPriceX18).toBe("38943674965");
  expect(Number(row.metrics.currentPriceX18) / Number(market.metrics.currentPriceX18) - 1).toBeCloseTo(0.102135697, 7);
  expect(row.metrics.valuationBlock).toBe("30245684");
  expect(row.metrics.priceSource).toBe("pool");
  expect(market.metrics.currentPriceX18).toBe("38943674965");
});

test("both pool token orderings give the same price", async () => {
  expect((await fixture({ reversed: true }).value(market)).metrics.currentPriceX18).toBe("42921214358");
});

test("six-decimal quote reserves produce a normalized quote price", async () => {
  const { value } = fixture({ decimals: 6 });
  expect((await value({ ...market, quoteDecimals: 6 })).metrics.currentPriceX18).toBe("2000000000000000000");
});

test("curve price uses virtual reserves without RPC", async () => {
  const f = fixture();
  const row = await f.value({ ...market, isGraduated: false });
  expect(row.metrics.currentPriceX18).toBe("2500000000000000000");
  expect(row.metrics.priceSource).toBe("curve");
  expect(row.metrics.lastExecutionPriceX18).toBeNull();
  expect(f.reads()).toBe(0);
});

test("overlapping list/detail requests share reads, then refresh after expiry", async () => {
  const f = fixture();
  await Promise.all([f.value(market), f.value(market)]);
  expect(f.reads()).toBe(3);
  await f.value(market);
  expect(f.reads()).toBe(3);
  f.advance(15_000);
  await f.value(market);
  expect(f.reads()).toBe(6);
});

test("RPC failure retains only a recent spot price and never substitutes execution price", async () => {
  const f = fixture();
  await f.value(market);
  f.advance(15_000);
  f.fail();
  expect((await f.value(market)).metrics.currentPriceX18).toBe("42921214358");
  f.advance(60_000);
  const row = await f.value(market);
  expect(row.metrics.currentPriceX18).toBeNull();
  expect(row.metrics.lastExecutionPriceX18).toBe("38943674965");
  expect(row.metrics.priceSource).toBeNull();
});

test("unavailable pools do not prevent other markets from loading", async () => {
  const f = fixture();
  f.fail();
  expect((await f.value(market)).metrics.currentPriceX18).toBeNull();
  expect((await f.value({ ...market, poolAddress: null })).metrics.currentPriceX18).toBeNull();
  expect((await f.value({ ...market, quoteTokenAddress: token })).metrics.currentPriceX18).toBeNull();
});

test("empty reserves and unrelated assets never become current valuations", async () => {
  for (const invalid of ["empty", "unrelated"]) {
    const value = createMarketValuator({
      client: {
        getBlockNumber: async () => 1n,
        readContract: async ({ functionName }) => {
          if (functionName === "token0") return quote;
          if (functionName === "token1") return invalid === "unrelated" ? quote : token;
          return [0n, 1n, 0n];
        },
      },
    });
    expect((await value(market)).metrics.currentPriceX18).toBeNull();
  }
});

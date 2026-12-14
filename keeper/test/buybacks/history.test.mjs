import { test } from "node:test";
import assert from "node:assert/strict";
import { createBuybackHistory, readBuybackHistorySettings } from "../../src/features/buybacks/history.mjs";

const target = "0x0000000000000000000000000000000000000001";
const settings = {
  KEEPER_BUYBACK_HISTORY_MODE: "shadow",
  KEEPER_BUYBACK_HISTORY_API_URL: "https://api.example.com",
  KEEPER_BUYBACK_HISTORY_DAYS: "2",
  KEEPER_BUYBACK_HISTORY_START_UTC: "2026-12-09",
};
const candle = (day, closePriceX18) => ({ bucketStart: `${day}T00:00:00.000Z`, closePriceX18, tradeCount: 1 });

test("price history discounts the median of completed daily closes and refreshes at midnight", async () => {
  let time = Date.parse("2026-12-11T23:59:59Z");
  let requests = 0;
  const history = createBuybackHistory(readBuybackHistorySettings(settings), {
    now: () => time,
    fetchCandles: async (url) => {
      requests++;
      assert.equal(url.searchParams.get("interval"), "86400");
      return Response.json({ intervalSeconds: 86400, items: [
        candle("2026-12-08", "99000000000"),
        candle("2026-12-09", "34000000000"),
        candle("2026-12-10", "36000000000"),
        candle("2026-12-11", "44000000000"),
      ] });
    },
  });
  assert.deepEqual(await history.read(target), { samples: 2, discountedMedian: 33_250_000_000_000_000n });
  await history.read(target);
  assert.equal(requests, 1);
  time += 1_000;
  assert.deepEqual(await history.read(target), { samples: 2, discountedMedian: 38_000_000_000_000_000n });
  assert.equal(requests, 2);
});

test("price gaps and candles before the start date leave the dynamic ceiling unavailable", async () => {
  const history = createBuybackHistory(readBuybackHistorySettings(settings), {
    now: () => Date.parse("2026-12-10T12:00:00Z"),
    fetchCandles: async () => Response.json({ intervalSeconds: 86400, items: [
      candle("2026-12-08", "34000000000"),
      candle("2026-12-09", "36000000000"),
      candle("2026-12-10", "44000000000"),
    ] }),
  });
  assert.deepEqual(await history.read(target), { samples: 1 });
});

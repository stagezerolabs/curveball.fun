const DAY_MS = 86_400_000;
const CACHE_MS = 10 * 60_000;
const BPS = 10_000n;

export function readBuybackHistorySettings(env) {
  const mode = env.KEEPER_BUYBACK_HISTORY_MODE?.trim() || "off";
  if (mode === "off") return undefined;
  if (mode !== "shadow" && mode !== "enforce") {
    throw new Error("KEEPER_BUYBACK_HISTORY_MODE must be off, shadow, or enforce.");
  }

  const apiUrl = env.KEEPER_BUYBACK_HISTORY_API_URL?.trim() || "";
  const origin = URL.canParse(apiUrl) ? new URL(apiUrl) : null;
  if (!origin || !["http:", "https:"].includes(origin.protocol) ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("KEEPER_BUYBACK_HISTORY_API_URL must be an HTTP(S) origin.");
  }
  const days = Number(env.KEEPER_BUYBACK_HISTORY_DAYS?.trim() || "14");
  if (!Number.isSafeInteger(days) || days < 1 || days > 1999) {
    throw new Error("KEEPER_BUYBACK_HISTORY_DAYS must be an integer from 1 to 1999.");
  }
  const discountBps = Number(env.KEEPER_BUYBACK_HISTORY_DISCOUNT_BPS?.trim() || "500");
  if (!Number.isSafeInteger(discountBps) || discountBps < 0 || discountBps >= Number(BPS)) {
    throw new Error("KEEPER_BUYBACK_HISTORY_DISCOUNT_BPS must be an integer from 0 to 9999.");
  }
  const start = env.KEEPER_BUYBACK_HISTORY_START_UTC?.trim();
  const startMs = start ? Date.parse(start) : 0;
  if (start && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(startMs) ||
      new Date(startMs).toISOString().slice(0, 10) !== start)) {
    throw new Error("KEEPER_BUYBACK_HISTORY_START_UTC must be a UTC date in YYYY-MM-DD format.");
  }
  return { mode, origin, days, discountBps, startMs };
}

export function createBuybackHistory(settings, { now = Date.now, fetchCandles = fetch } = {}) {
  const cache = new Map();

  async function read(target) {
    const currentTime = now();
    const today = Math.floor(currentTime / DAY_MS) * DAY_MS;
    const from = Math.max(today - settings.days * DAY_MS, settings.startMs);
    if (from >= today) return { samples: 0 };

    const token = target.toLowerCase();
    const previous = cache.get(token);
    if (previous?.today === today && currentTime < previous.refreshAt) return previous.result;

    const url = new URL(`/v1/markets/${token}/candles`, settings.origin);
    url.searchParams.set("interval", "86400");
    url.searchParams.set("from", new Date(from).toISOString());
    url.searchParams.set("limit", String(settings.days + 1));
    const response = await fetchCandles(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Price history API returned HTTP ${response.status}.`);
    const { intervalSeconds, items } = await response.json();
    if (intervalSeconds !== 86400 || !Array.isArray(items)) {
      throw new Error("Price history API returned invalid daily candles.");
    }

    const closes = new Map();
    for (const { bucketStart, closePriceX18, tradeCount } of items) {
      const day = Date.parse(bucketStart);
      if (!Number.isFinite(day) || day % DAY_MS !== 0) throw new Error("Invalid daily candle date.");
      if (day < from || day >= today || tradeCount === 0) continue;
      if (!Number.isSafeInteger(tradeCount) || tradeCount < 1 || closes.has(day) ||
          typeof closePriceX18 !== "string" || !/^[1-9]\d*$/.test(closePriceX18)) {
        throw new Error("Invalid daily candle close.");
      }
      closes.set(day, BigInt(closePriceX18));
    }

    const result = { samples: closes.size };
    if (closes.size === settings.days) {
      const prices = [...closes.values()].sort((a, b) => a < b ? -1 : a === b ? 0 : 1);
      const middle = prices[Math.floor(prices.length / 2)];
      const lowerMiddle = prices[Math.floor((prices.length - 1) / 2)];
      result.discountedMedian = (middle + lowerMiddle) * 1_000_000n *
        (BPS - BigInt(settings.discountBps)) / (2n * BPS);
    }
    cache.set(token, { today, refreshAt: currentTime + CACHE_MS, result });
    return result;
  }

  return { mode: settings.mode, days: settings.days, read };
}

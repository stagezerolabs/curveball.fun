const minute = 60;
const windowSeconds = 290 * minute;
const maxCachedWindows = 1024;
const ethUsdWindows = new Map();
let nextRequestAt = 0;

async function fetchEthUsdWindow(start) {
  const scheduledAt = Math.max(Date.now(), nextRequestAt);
  nextRequestAt = scheduledAt + 200;
  await new Promise((resolve) => setTimeout(resolve, scheduledAt - Date.now()));

  const url = new URL("https://api.exchange.coinbase.com/products/ETH-USD/candles");
  // Include the preceding five minutes in case a candle is missing.
  url.searchParams.set("start", new Date((start - 5 * minute) * 1000).toISOString());
  url.searchParams.set("end", new Date((start + windowSeconds) * 1000).toISOString());
  url.searchParams.set("granularity", String(minute));
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`ETH/USD history returned HTTP ${response.status}.`);
  const candles = await response.json();
  const rates = new Map();
  for (const [time, , , , close] of candles) {
    if (Number.isInteger(time) && Number.isFinite(close) && close > 0) {
      rates.set(time, BigInt(Math.round(close * 100)));
    }
  }
  return rates;
}

function ethUsdWindow(start) {
  const cached = ethUsdWindows.get(start);
  if (cached && cached.expiresAt > Date.now()) {
    ethUsdWindows.delete(start);
    ethUsdWindows.set(start, cached);
    return cached.rates;
  }

  const entry = { expiresAt: Infinity, rates: null };
  entry.rates = fetchEthUsdWindow(start).then((rates) => {
    const lastMinute = start + windowSeconds;
    entry.expiresAt = Date.now() + (rates.has(lastMinute - minute) ? 86_400_000 : 45_000);
    return rates;
  }).catch((error) => {
    ethUsdWindows.delete(start);
    throw error;
  });
  ethUsdWindows.set(start, entry);
  if (ethUsdWindows.size > maxCachedWindows) {
    const oldest = ethUsdWindows.keys().next().value;
    ethUsdWindows.delete(oldest);
  }
  return entry.rates;
}

export async function historicalQuoteRates(quoteKind, minutes) {
  if (quoteKind === "usdc") return new Map(minutes.map((time) => [time, 100n]));
  if (quoteKind !== "weth") throw new Error("Unsupported historical quote asset.");
  const windowFor = (time) => Math.floor(time / windowSeconds) * windowSeconds;
  const starts = [...new Set(minutes.map(windowFor))];
  const windows = new Map(await Promise.all(starts.map(async (start) => [
    start,
    await ethUsdWindow(start),
  ])));

  return new Map(minutes.map((time) => {
    const rates = windows.get(windowFor(time));
    for (let offset = 0; offset <= 5 * minute; offset += minute) {
      const rate = rates.get(time - offset);
      if (rate != null) return [time, rate];
    }
    throw new Error("Historical ETH/USD coverage is incomplete.");
  }));
}

export function aggregateUsdCandles(rows, rates, interval, from, limit) {
  const buckets = [];
  let athPriceX18 = null;
  let athAt = null;
  for (const row of rows) {
    const time = Number(row.time);
    const rate = rates.get(time);
    const open = BigInt(row.open_price_x18) * rate / 100n;
    const high = BigInt(row.high_price_x18) * rate / 100n;
    const low = BigInt(row.low_price_x18) * rate / 100n;
    const close = BigInt(row.close_price_x18) * rate / 100n;
    if (athPriceX18 == null || high > athPriceX18) {
      athPriceX18 = high;
      athAt = time;
    }

    const bucketTime = Math.floor(time / interval) * interval;
    if (from != null && bucketTime < from) continue;
    const current = buckets.at(-1);
    if (current?.time === bucketTime) {
      if (high > current.high) current.high = high;
      if (low < current.low) current.low = low;
      current.close = close;
      current.volume += BigInt(row.gross_quote_volume);
    } else {
      buckets.push({ time: bucketTime, open, high, low, close, volume: BigInt(row.gross_quote_volume) });
    }
  }

  return {
    intervalSeconds: interval,
    currency: "usd",
    athPriceX18: athPriceX18?.toString() ?? null,
    athAt,
    items: buckets.slice(-limit).map(({ time, open, high, low, close, volume }) => ({
      bucketStart: new Date(time * 1000).toISOString(),
      openPriceX18: open.toString(),
      highPriceX18: high.toString(),
      lowPriceX18: low.toString(),
      closePriceX18: close.toString(),
      grossQuoteVolume: volume.toString(),
    })),
  };
}

// Run against the local preview. Market prices are fixtures; no wallet is connected.
import assert from "node:assert/strict";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const baseUrl = process.env.MARKET_PREVIEW_URL || "http://127.0.0.1:5173";
const apiUrl = process.env.MARKET_PREVIEW_API_URL || "http://127.0.0.1:8787";
const address = "0x65014edd6ea4a53152780742360fb4685abab689";
const response = await fetch(`${apiUrl}/v1/markets/${address}`);
assert.equal(response.status, 200);
const market = await response.json();
market.metrics.currentPriceX18 = "42921214358";
market.metrics.lastExecutionPriceX18 = "38943674965";
market.metrics.change24hBps = 2860;
market.metrics.latestTradeAt = new Date().toISOString();
let directoryReads = 0;
let detailReads = 0;
let quoteCandleReads = 0;
let usdCandleReads = 0;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : { channel: "chromium" }),
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await page.addInitScript((origin) => {
    if (location.origin === origin) localStorage.setItem("curveball-theme", "dark");
  }, new URL(baseUrl).origin);
  await page.route("**/api.coingecko.com/**", (route) => route.fulfill({ json: { ethereum: { usd: 1490 } } }));
  await page.route("**/v1/markets**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/v1/markets") {
      if (url.searchParams.get("quote") === "usdc")
        return route.fulfill({ json: { items: [], nextCursor: null } });
      directoryReads++;
      return route.fulfill({ json: { items: [market], nextCursor: null } });
    }
    if (url.pathname === "/v1/markets/slug/curve")
      return route.fulfill({ json: { tokenAddress: address } });
    if (url.pathname.toLowerCase() === `/v1/markets/${address}`) {
      detailReads++;
      return route.fulfill({ json: market });
    }
    if (url.pathname.endsWith("/candles")) {
      const usd = url.searchParams.get("currency") === "usd";
      if (usd) usdCandleReads++; else quoteCandleReads++;
      const price = usd ? "58000000000000" : "38943674965";
      return route.fulfill({ json: {
        currency: usd ? "usd" : "quote",
        items: [{ bucketStart: "2026-12-21T11:10:00.000Z", openPriceX18: price,
          highPriceX18: price, lowPriceX18: price, closePriceX18: price,
          grossQuoteVolume: "529000000000000000" }],
      } });
    }
    return route.continue();
  });
  await page.goto(`${baseUrl}/markets`, { waitUntil: "domcontentloaded" });
  const card = page.locator("article.market-card").filter({ has: page.getByText("Curveball", { exact: true }) });
  await card.getByText("$64K", { exact: true }).waitFor();
  assert.equal(directoryReads, 1, "stats should reuse the initial directory response");
  await page.clock.fastForward(15_100);
  await page.waitForFunction(() => document.querySelector(".market-refresh")?.getAttribute("aria-busy") === "false");
  assert.equal(directoryReads, 2, "a directory with only graduated markets must refresh automatically");
  market.metrics.currentPriceX18 = "50000000000";
  market.metrics.change24hBps = 4000;
  await page.clock.fastForward(15_100);
  await card.getByText("$74.5K", { exact: true }).waitFor();
  await card.getByText("+40.0%", { exact: true }).waitFor();
  assert.equal(directoryReads, 3, "one directory request per refresh, including statistics");
  const readsBeforeHidden = directoryReads;
  await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await page.clock.fastForward(15_100);
  assert.equal(directoryReads, readsBeforeHidden, "hidden directory should not poll");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(() => document.querySelector(".market-refresh")?.getAttribute("aria-busy") === "false");
  assert.equal(directoryReads, readsBeforeHidden + 1, "returning to the page should refresh immediately");
  await page.screenshot({ path: "/tmp/curveball-market-pricing-cards.png", fullPage: true });
  await card.locator(".market-card-link").click();
  const headline = page.locator(".market-stat-cap");
  await headline.getByText("$74.5K", { exact: true }).waitFor();
  await page.getByText("Candle FDV", { exact: true }).waitFor();
  await page.locator(".market-chart-ohlc").getByText("$58K", { exact: true }).waitFor();
  const beforePoll = { detailReads, quoteCandleReads, usdCandleReads };
  market.metrics.currentPriceX18 = "60000000000";
  await page.clock.fastForward(15_100);
  await headline.getByText("$89.4K", { exact: true }).waitFor();
  assert.ok(detailReads > beforePoll.detailReads, "graduated token detail must refresh automatically");
  assert.equal(quoteCandleReads, beforePoll.quoteCandleReads, "unused quote candles must stop polling once USD history exists");
  assert.ok(usdCandleReads > beforePoll.usdCandleReads, "visible USD chart must refresh");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "mobile page must fit the viewport");
  assert.deepEqual(errors, []);
  await page.screenshot({ path: "/tmp/curveball-market-pricing-detail.png", fullPage: true });
  console.log(JSON.stringify({ result: "PASS", directoryReads, detailReads, quoteCandleReads, usdCandleReads,
    checks: ["card/header share spot FDV", "activity updates with valuation", "graduated markets poll", "hidden directory pauses", "returning tab refreshes", "unused candles stop polling", "mobile layout fits", "no page errors"] }, null, 2));
} finally {
  await browser.close();
}

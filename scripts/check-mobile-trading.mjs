// Requires Playwright and Chromium. Exercises reads and UI only; never sends transactions.
import assert from "node:assert/strict";
import { toFunctionSelector } from "viem";

const { chromium, devices } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const baseUrl = process.env.TRADE_PREVIEW_URL || "http://localhost:5174";
const browser = await chromium.launch({ headless: true, channel: "chromium" });
const marketSelector = toFunctionSelector("market(address)");

try {
  const page = await browser.newPage({ ...devices["iPhone 13"] });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${baseUrl}/markets/curve`, { waitUntil: "domcontentloaded" });
  const panel = page.locator(".trade-panel");
  await panel.waitFor();

  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await panel.getByRole("button", { name: "Sell", exact: true }).tap();
    assert.equal(
      await panel.getByRole("button", { name: "Sell", exact: true }).getAttribute("aria-pressed"),
      "true",
    );
    await panel.getByLabel("You pay", { exact: true }).fill("1000");
    await panel.getByRole("button", { name: "Buy", exact: true }).tap();
    assert.equal(await panel.getByLabel("You pay", { exact: true }).inputValue(), "");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `The page must fit a ${width}px viewport`,
    );
  }
  console.log("PASS: mobile taps, amount entry, side changes, and widths 320–430px");

  let failQuotes = false;
  let quoteDelayMs = 8_500;
  let marketResult;
  let failedRequests = 0;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    let body;
    try {
      body = request.postDataJSON();
    } catch {
      return route.continue();
    }
    const calls = Array.isArray(body) ? body : [body];
    if (!calls.some((call) => call.method === "eth_call")) return route.continue();
    if (calls.some((call) => call.params?.[0]?.data?.startsWith(marketSelector))) {
      if (!failQuotes) {
        const response = await route.fetch();
        const payload = await response.json();
        marketResult = (Array.isArray(payload) ? payload[0] : payload).result;
        return route.fulfill({ response });
      }
      await new Promise((resolve) => setTimeout(resolve, quoteDelayMs));
      const replies = calls.map((call) => ({ jsonrpc: "2.0", id: call.id, result: marketResult }));
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(Array.isArray(body) ? replies : replies[0]),
      });
    }
    if (!failQuotes) return route.continue();
    failedRequests++;
    await new Promise((resolve) => setTimeout(resolve, quoteDelayMs));
    const replies = calls.map((call) => ({
      jsonrpc: "2.0",
      id: call.id,
      error: { code: -32602, message: "Quote unavailable" },
    }));
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(Array.isArray(body) ? replies : replies[0]),
    });
  });
  await panel.getByLabel("You pay", { exact: true }).fill("0.00009");
  await page.waitForFunction(
    () => document.querySelector(".trade-summary .trade-row strong")?.textContent.includes("CURVE"),
    null,
    { timeout: 45_000 },
  );
  assert.ok(marketResult, "The delayed read must use a real market response");
  failQuotes = true;
  await panel.getByLabel("You pay", { exact: true }).fill("0.0001");
  await panel.locator(".trade-quote-error").waitFor({ timeout: 25_000 });
  quoteDelayMs = 0;
  assert.ok(failedRequests > 0, "The test must exercise a failed RPC request");
  assert.match(await panel.getByRole("alert").innerText(), /Could not get a quote/);
  failQuotes = false;
  await panel.getByRole("button", { name: "Retry quote", exact: true }).tap();
  await panel.locator(".trade-quote-error").waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => document.querySelector(".trade-summary .trade-row strong")?.textContent.includes("CURVE"),
    null,
    { timeout: 45_000 },
  );
  assert.equal(await panel.getByLabel("You pay", { exact: true }).inputValue(), "0.0001");
  console.log("PASS: a quote slower than the refresh interval settles; errors are explained; retry restores a live quote");

  failQuotes = true;
  await panel.getByLabel("You pay", { exact: true }).fill("0.0002");
  await panel.locator(".trade-quote-error").waitFor();
  await panel.getByRole("button", { name: "Sell", exact: true }).tap();
  assert.equal(await panel.locator(".trade-quote-error").count(), 0);
  assert.equal(await panel.getByLabel("You pay", { exact: true }).inputValue(), "");
  console.log("PASS: switching sides clears an obsolete quote error");

  await panel.getByRole("button", { name: "Connect wallet to trade", exact: true }).tap();
  await page.getByRole("dialog").waitFor();
  assert.match(await page.getByRole("dialog").innerText(), /Connect a Wallet/);
  assert.deepEqual(errors, []);
  console.log("PASS: wallet picker opens on mobile; no JavaScript errors; no transactions sent");
} finally {
  await browser.close();
}

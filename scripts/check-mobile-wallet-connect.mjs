// Requires Playwright. Checks mobile handoff only; never approves a wallet or sends a transaction.
import assert from "node:assert/strict";
const { chromium, webkit, devices } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const baseUrl = process.env.WALLET_PREVIEW_URL || "http://localhost:5182";
for (const [name, engine, device] of [["Chrome", chromium, "Pixel 7"], ["Safari", webkit, "iPhone 13"]]) {
  const browser = await engine.launch({ headless: true, ...(name === "Chrome" ? { channel: "chromium" } : {}) });
  const upstreams = [];
  try {
    const page = await browser.newPage({ ...devices[device] });
    // Some local WebKit builds cannot use the host TLS/network configuration.
    if (name === "Safari" && process.env.WEBKIT_HOST_NETWORK === "1") {
      await page.route("https://**/*", async (route) => {
        try { await route.fulfill({ response: await route.fetch({ timeout: 10_000 }) }); }
        catch { await route.abort().catch(() => {}); }
      });
      await page.routeWebSocket(/wss:\/\/relay\.walletconnect\.org\//, (socket) => {
        const upstream = new WebSocket(socket.url());
        upstreams.push(upstream);
        const queued = [];
        socket.onMessage((message) => {
          if (upstream.readyState === WebSocket.OPEN) upstream.send(message);
          else queued.push(message);
        });
        upstream.addEventListener("open", () => { for (const message of queued) upstream.send(message); });
        upstream.addEventListener("message", (event) => socket.send(event.data));
        upstream.addEventListener("error", () => socket.close());
        socket.onClose(() => upstream.close());
      });
    }
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${baseUrl}/markets`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Connect wallet to Curveball", exact: true }).tap();
    await page.getByRole("button", { name: "MetaMask", exact: true }).tap();
    const open = page.getByRole("link", { name: "Open MetaMask", exact: true });
    await open.waitFor({ timeout: 20_000 });
    const href = new URL(await open.getAttribute("href"));
    assert.equal(href.origin, "https://metamask.app.link");
    assert.match(href.searchParams.get("uri"), /^wc:[a-f0-9]+@2\?/);
    if (process.env.WALLET_SCREENSHOT_DIR) {
      await page.screenshot({ path: `${process.env.WALLET_SCREENSHOT_DIR}/mobile-wallet-${name.toLowerCase()}.png` });
    }
    await open.evaluate((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        link.dataset.userActivated = String(navigator.userActivation.isActive);
      }, { once: true });
    });
    await open.tap();
    assert.equal(await open.getAttribute("data-user-activated"), "true", "Wallet launch retains the user's tap");
    assert.deepEqual(errors, []);
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    assert.equal(await open.count(), 0, "Closing the picker clears the handoff");
    await page.getByRole("button", { name: "Connect wallet to Curveball", exact: true }).tap({ timeout: 3_000 });
    await page.getByRole("dialog").waitFor();
    console.log(`PASS: ${name} mobile tap prepares a real WalletConnect link and an explicit wallet launch`);
  } finally {
    for (const context of browser.contexts()) {
      await context.request.dispose();
      await context.close();
    }
    for (const upstream of upstreams) upstream.close();
    await browser.close();
  }
}

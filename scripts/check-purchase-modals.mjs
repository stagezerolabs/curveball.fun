// Start Vite on port 5175 first. Tests the real components with fixture quotes; never broadcasts.
import assert from "node:assert/strict";
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const engine = process.env.MODAL_BROWSER || "chromium";
const browser = await (engine === "webkit" ? webkit : chromium).launch({
  headless: true,
  ...(engine === "webkit" ? {} : { channel: "chromium" }),
});
const base = process.env.MODAL_PREVIEW_URL || "http://127.0.0.1:5175";
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/scripts/fixtures/trade-review.html`, { waitUntil: "domcontentloaded" });
  const currency = page.getByRole("combobox", { name: "Payment currency" });
  await currency.tap();
  await page.getByRole("option", { name: "USDC.e", exact: true }).tap();
  assert.match(await currency.innerText(), /USDC.e/);
  assert.ok((await currency.boundingBox()).height >= 44);
  await page.getByRole("button", { name: "Open purchase", exact: true }).tap();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  const sizes = [
    { width: 320, height: 568 }, { width: 375, height: 667 },
    { width: 390, height: 420 }, { width: 667, height: 375 },
    { width: 320, height: 480 }, { width: 1440, height: 1000 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    for (const state of ["review", "error", "pending", "complete"]) {
      await page.evaluate((state) => {
        const harness = window.modalHarness;
        harness.update({
          open: true, symbol: "SUPERCALIFRAGILISTICEXPIALIDOCIOUS",
          error: state === "error" ? "The network did not respond. Check your connection and try again. ".repeat(12) : "",
          pending: state === "pending", complete: state === "complete",
          phase: state === "pending" ? "tradeWallet" : null,
          flow: state === "error" || state === "pending" ? {
            stage: "buy", pendingHash: null, swapHash: `0x${"1".repeat(64)}`,
            receivedWeth: harness.quote.quotedWeth, quote: harness.quote,
          } : null,
        });
      }, state);
      await page.waitForFunction((state) => {
        const title = document.querySelector(".trade-review-header h2")?.textContent;
        const alert = document.querySelector(".trade-review-error");
        const button = document.querySelector(".trade-payment-modal-primary");
        return (state === "complete" ? title === "Purchase complete" : title === "Review purchase") &&
          (state === "error" ? Boolean(alert) : !alert) && Boolean(button?.disabled) === (state === "pending");
      }, state);
      const check = async () => {
        const result = await dialog.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return {
            bounds: { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom },
            overflow: element.scrollWidth > element.clientWidth + 1 ||
              [...element.querySelectorAll(".trade-review-body, .trade-review-footer")].some((el) => el.scrollWidth > el.clientWidth + 1),
            controls: [...element.querySelectorAll("button, a")].map((control) => {
              const rect = control.getBoundingClientRect();
              const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return {
                name: control.getAttribute("aria-label") || control.textContent.trim(),
                width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom,
                reachable: control === hit || control.contains(hit),
              };
            }),
          };
        });
        const label = `${engine} ${size.width}x${size.height} ${state}`;
        assert.ok(result.bounds.left >= 0 && result.bounds.right <= size.width + 1, `${label}: dialog fits width`);
        assert.ok(result.bounds.top >= 0 && result.bounds.bottom <= size.height + 1, `${label}: dialog fits height`);
        assert.equal(result.overflow, false, `${label}: no sideways scrolling`);
        for (const control of result.controls) {
          assert.ok(control.width >= 44 && control.height >= 44, `${label}: ${control.name} needs a 44px touch target`);
          assert.ok(control.top >= result.bounds.top && control.bottom <= result.bounds.bottom, `${label}: ${control.name} must stay visible`);
          assert.equal(control.reachable, true, `${label}: ${control.name} must receive taps`);
        }
      };
      await check();
      await dialog.locator(".trade-review-body").evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await check();
      if (size.width === 375 || (size.width === 1440 && state === "review")) {
        await page.screenshot({ path: `/tmp/curveball-purchase-${engine}-${size.width}-${state}.png` });
      }
      if (state === "error") {
        await page.getByRole("button", { name: "Continue purchase", exact: true }).tap();
        await page.getByRole("button", { name: "Keep WETH", exact: true }).tap();
        await dialog.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "Open purchase", exact: true }).tap();
      }
      if (state === "pending") {
        assert.equal(await page.getByRole("button", { name: "In progress…", exact: true }).isDisabled(), true);
        await page.keyboard.press("Escape");
        assert.equal(await dialog.isVisible(), true);
      }
      if (state === "complete") {
        await page.getByRole("button", { name: "Done", exact: true }).tap();
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.activeElement?.id === "open-purchase");
        await page.getByRole("button", { name: "Open purchase", exact: true }).tap();
      }
    }
    console.log(`PASS ${engine} ${size.width}x${size.height}: review, retry/resume, pending, completion; controls stay visible while details scroll`);
  }
  assert.equal(await page.evaluate(() => window.modalHarness.confirmations), sizes.length);
  assert.equal(await page.evaluate(() => window.modalHarness.cancellations), sizes.length);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => window.modalHarness.update({
    complete: false, pending: false, flow: null,
    error: "Check your connection and try again. ".repeat(20),
  }));
  await dialog.getByRole("alert").waitFor();
  await dialog.evaluate((element) => {
    const sizes = [element, ...element.querySelectorAll("*")].map((el) => [el, getComputedStyle(el).fontSize]);
    for (const [el, size] of sizes) el.style.fontSize = `${parseFloat(size) * 1.5}px`;
    element.querySelector(".trade-review-body").scrollTop = 0;
  });
  const details = dialog.getByRole("region", { name: "Purchase details" });
  if (engine === "webkit") {
    await details.focus();
    await page.keyboard.press("PageDown");
  } else {
    await details.hover();
    await page.mouse.wheel(0, 400);
  }
  await page.waitForFunction(() => document.querySelector(".trade-review-body").scrollTop > 0);
  const largeText = await dialog.evaluate((element) => ({
    overflow: element.scrollWidth > element.clientWidth + 1,
    buttons: [...element.querySelectorAll("button")].map((button) => {
      const rect = button.getBoundingClientRect();
      return { width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom };
    }),
  }));
  assert.equal(largeText.overflow, false, "Larger text must not introduce sideways scrolling");
  for (const bounds of largeText.buttons) {
    assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.top >= 0 && bounds.bottom <= 568,
      "Controls must remain visible and usable with 150% text");
  }
  await page.screenshot({ path: `/tmp/curveball-purchase-${engine}-large-text.png` });
  assert.deepEqual(errors, []);
  console.log("PASS currency selection, touch targets, long symbols/errors, 150% text, scrolling, dismissal and focus restoration; no JavaScript errors or transactions");
} finally {
  await browser.close();
}

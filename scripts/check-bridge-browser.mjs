// Requires Playwright and Chromium. Uses a synthetic wallet; never broadcasts.
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import {
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
} from "viem";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const baseUrl = process.env.BRIDGE_PREVIEW_URL || "http://localhost:5174";
const origin = new URL(baseUrl).origin;
const account = privateKeyToAccount(`0x${"44".repeat(32)}`);
const balanceSelector = encodeFunctionData({
  abi: multicall3Abi,
  functionName: "getEthBalance",
  args: [account.address],
}).slice(0, 10);
const browser = await chromium.launch({ headless: true, channel: "chromium" });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1050 },
});
const page = await context.newPage();
const errors = [];
let sends = 0;
page.on("pageerror", (error) => errors.push(error.message));
await page.exposeFunction("bridgeTestSignMessage", (hex) =>
  account.signMessage({ message: { raw: hex } }),
);
await page.exposeFunction("bridgeTestRejectSend", () => {
  sends++;
});
await page.addInitScript(
  ({ address, origin }) => {
    if (window.location.origin !== origin) return;
    let connected = localStorage.getItem("bridgeTestConnected") === "true";
    let chainId = localStorage.getItem("bridgeTestChain") || "0x1039";
    const listeners = new Map();
    const emit = (name, value) => {
      for (const callback of listeners.get(name) || []) callback(value);
    };
    const provider = {
      on(name, callback) {
        listeners.set(name, [...(listeners.get(name) || []), callback]);
        return provider;
      },
      removeListener(name, callback) {
        listeners.set(
          name,
          (listeners.get(name) || []).filter((value) => value !== callback),
        );
        return provider;
      },
      async request({ method, params }) {
        if (method === "eth_accounts") return connected ? [address] : [];
        if (method === "eth_requestAccounts") {
          connected = true;
          localStorage.setItem("bridgeTestConnected", "true");
          emit("accountsChanged", [address]);
          return [address];
        }
        if (method === "eth_chainId") return chainId;
        if (method === "net_version") return String(Number(chainId));
        if (method === "wallet_getCapabilities") return {};
        if (method === "wallet_getPermissions")
          return connected ? [{ parentCapability: "eth_accounts" }] : [];
        if (method === "wallet_requestPermissions") {
          connected = true;
          return [{ parentCapability: "eth_accounts" }];
        }
        if (method === "wallet_revokePermissions") {
          connected = false;
          return null;
        }
        if (method === "wallet_switchEthereumChain") {
          chainId = params[0].chainId;
          localStorage.setItem("bridgeTestChain", chainId);
          emit("chainChanged", chainId);
          return null;
        }
        if (method === "personal_sign")
          return window.bridgeTestSignMessage(params[0]);
        if (
          method === "eth_sendTransaction" ||
          method === "wallet_sendTransaction"
        ) {
          await window.bridgeTestRejectSend();
          throw Object.assign(
            new Error("User rejected this test transaction"),
            { code: 4001 },
          );
        }
        throw new Error(`Unhandled synthetic wallet method: ${method}`);
      },
    };
    window.ethereum = provider;
    const announce = () =>
      window.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: {
            info: {
              uuid: "f26b1e11-26d7-40bb-a911-d71b223159af",
              name: "Bridge Test Wallet",
              icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
              rdns: "fun.curveball.bridge-test",
            },
            provider,
          },
        }),
      );
    window.addEventListener("eip6963:requestProvider", announce);
    announce();
  },
  { address: account.address, origin },
);
// Supply synthetic source balances and fee-estimation RPC responses only.
await page.route("**/*", async (route) => {
  const request = route.request();
  if (request.method() !== "POST" || request.url().includes("/v1/"))
    return route.continue();
  let raw;
  try {
    raw = request.postDataJSON();
  } catch {
    return route.continue();
  }
  const calls = Array.isArray(raw) ? raw : [raw];
  if (!calls.every((call) => typeof call?.method === "string"))
    return route.continue();
  const overrides = (call) => {
    if (call.method === "eth_getBalance")
      return "0x" + (10n ** 18n).toString(16);
    if (call.method === "eth_estimateGas") return "0x7a120";
    if (
      call.method === "eth_gasPrice" ||
      call.method === "eth_maxPriorityFeePerGas"
    )
      return "0x3b9aca00";
    if (call.method === "eth_getTransactionCount") return "0x0";
    if (call.method === "eth_call") {
      const data = call.params?.[0]?.data;
      if (data?.startsWith("0x82ad56cb")) {
        const decoded = decodeFunctionData({ abi: multicall3Abi, data });
        return encodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          result: decoded.args[0].map((entry) => ({
            success: true,
            returnData:
              "0x" +
              (entry.callData.startsWith(balanceSelector) ? 10n ** 18n : 1n)
                .toString(16)
                .padStart(64, "0"),
          })),
        });
      }
      return "0x" + "1".padStart(64, "0");
    }
    return undefined;
  };
  if (!calls.some((call) => overrides(call) !== undefined))
    return route.continue();
  let original = [];
  if (calls.some((call) => overrides(call) === undefined)) {
    const response = await route.fetch();
    const body = await response.json();
    original = Array.isArray(body) ? body : [body];
  }
  const response = calls.map((call) =>
    overrides(call) === undefined
      ? original.find((item) => item.id === call.id)
      : { jsonrpc: "2.0", id: call.id, result: overrides(call) },
  );
  return route.fulfill({
    contentType: "application/json",
    body: JSON.stringify(Array.isArray(raw) ? response : response[0]),
  });
});
try {
  await page.goto(`${baseUrl}/bridge`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("region", { name: "Bridge ETH", exact: true })
    .waitFor({ timeout: 30000 });
  const formBounds = await page.locator(".bridge-card").boundingBox();
  const mainBounds = await page.locator(".bridge-page").boundingBox();
  assert.ok(formBounds && mainBounds);
  assert.ok(
    Math.abs(
      formBounds.x + formBounds.width / 2 - mainBounds.x - mainBounds.width / 2,
    ) < 2,
    "Bridge form should be horizontally centered",
  );
  assert.ok(
    Math.abs(
      formBounds.y +
        formBounds.height / 2 -
        mainBounds.y -
        mainBounds.height / 2,
    ) < 2,
    "Bridge form should be vertically centered",
  );
  assert.equal(
    await page.getByRole("heading", { name: "Fund your wallet" }).count(),
    0,
  );
  assert.equal(await page.locator(".bridge-details-button").count(), 0);
  await page.screenshot({
    path: "/tmp/curveball-bridge-desktop.png",
    fullPage: true,
  });
  const originalTheme = await page.locator("html").getAttribute("data-theme");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  assert.equal(
    await page.locator(".bridge-provider .bridge-brand-dark").isVisible(),
    true,
  );
  assert.equal(
    await page.locator(".bridge-provider .bridge-brand-light").isVisible(),
    false,
  );
  await page.screenshot({
    path: "/tmp/curveball-bridge-dark-desktop.png",
    fullPage: true,
  });
  await page.evaluate((theme) => {
    document.documentElement.dataset.theme = theme || "light";
  }, originalTheme);
  await page
    .getByRole("button", { name: "Connect wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Bridge Test Wallet", exact: true })
    .click();
  const signButton = page.getByRole("button", {
    name: "Sign message",
    exact: true,
  });
  await signButton.click({ timeout: 15000 });
  await page.waitForFunction(() =>
    Boolean(sessionStorage.getItem("curveball:wallet-session")),
  );
  await page
    .getByRole("textbox", { name: "You pay", exact: true })
    .fill("0.01");
  await page.getByRole("button", { name: "Get quote", exact: true }).click();
  await page.getByRole("dialog").waitFor({ timeout: 30000 });
  assert.equal(
    await page.getByRole("heading", { name: "Fund your wallet" }).count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm bridge", exact: true })
      .count(),
    1,
  );
  assert.match(
    await page.locator(".bridge-review").innerText(),
    /Minimum received/,
  );
  assert.equal(await page.locator("#bridge-route").evaluate((el) => el.tagName), "BUTTON", "Route needs a structured selector instead of a native single-line select");
  const refreshQuote = page.getByRole("button", { name: "Refresh quote", exact: true });
  assert.equal(await refreshQuote.innerText(), "");
  await refreshQuote.click();
  await page.waitForFunction(() => document.querySelector(".bridge-refresh")?.getAttribute("aria-busy") === "false");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  const routeTrigger = page.getByRole("combobox", { name: "Route", exact: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await routeTrigger.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "Route text should fit the trigger");
    await routeTrigger.click();
    await page.locator(".bridge-route-option").first().waitFor();
    const menuBounds = await page.locator(".bridge-route-menu").boundingBox();
    assert.ok(menuBounds && menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= width, "Route options should fit the viewport");
    await page.screenshot({ path: `/tmp/curveball-bridge-route-${width}.png`, fullPage: true });
    await page.getByRole("option").first().click();
    await page.getByRole("listbox").waitFor({ state: "hidden" });
  }
  await page.screenshot({ path: "/tmp/curveball-bridge-review-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.screenshot({
    path: "/tmp/curveball-bridge-quote-desktop.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Confirm bridge", exact: true })
    .click();
  await page.waitForFunction(
    () => !document.querySelector(".bridge-fields")?.disabled,
  );
  assert.equal(
    sends,
    1,
    `Expected a cancelled Base send. Page: ${await page.locator(".bridge-card").innerText()}`,
  );
  await page
    .getByRole("button", { name: "Close bridge details", exact: true })
    .click();
  // Exercise Arbitrum source signing separately.
  await page.getByRole("combobox", { name: "From", exact: true }).click();
  await page.getByRole("option", { name: "Arbitrum", exact: true }).click();
  await page.getByRole("button", { name: "Get quote", exact: true }).click();
  await page
    .getByRole("button", { name: "Confirm bridge", exact: true })
    .click({ timeout: 30000 });
  await page.waitForFunction(
    () => !document.querySelector(".bridge-fields")?.disabled,
    { timeout: 30000 },
  );
  assert.equal(
    sends,
    2,
    `Expected a cancelled synthetic send. Page: ${await page.locator(".bridge-card").innerText()}`,
  );
  assert.equal(
    await page.evaluate(
      (address) =>
        localStorage.getItem(`curveball:bridge:v1:${address.toLowerCase()}`),
      account.address,
    ),
    null,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Switch wallet to the Curveball network" })
      .count(),
    0,
  );
  await page
    .getByRole("button", { name: "Close bridge details", exact: true })
    .click();
  // Persist an interrupted transfer. Real status calls are replaced only for this recovery case.
  const quote = await page.evaluate(async (address) => {
    const response = await fetch("/v1/bridge/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceChainId: 8453,
        address,
        amount: "10000000000000000",
      }),
    });
    return (await response.json()).routes[0];
  }, account.address);
  assert.ok(quote, "Expected a fresh route for recovery test");
  const pending = {
    version: 1,
    quoteId: quote.quoteId,
    address: account.address,
    sourceChainId: 8453,
    destinationChainId: 4153,
    inputAmount: "10000000000000000",
    createdAt: Date.now(),
    sourceHash: null,
  };
  let recoveryStatus = "IN_PROGRESS";
  let unavailable = false;
  await page.route("**/v1/bridge/status?*", (route) =>
    route.fulfill({
      status: unavailable ? 502 : 200,
      contentType: "application/json",
      body: JSON.stringify({
        quoteId: pending.quoteId,
        address: pending.address.toLowerCase(),
        sourceChainId: 8453,
        status: recoveryStatus,
        sourceHash: null,
        destinationHash: null,
      }),
    }),
  );
  await page.evaluate(
    (pending) =>
      localStorage.setItem(
        `curveball:bridge:v1:${pending.address.toLowerCase()}`,
        JSON.stringify(pending),
      ),
    pending,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByRole("heading", { name: "Your ETH is on its way to RISE" })
    .waitFor({ timeout: 30000 });
  assert.equal(
    await page
      .locator(".bridge-card .bridge-submit-actions button")
      .first()
      .isDisabled(),
    true,
  );
  assert.equal(sends, 2, "Reload must not send another transaction");
  await page
    .getByRole("button", { name: "Close bridge details", exact: true })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "/tmp/curveball-bridge-mobile.png",
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    ),
    false,
  );
  await page.getByRole("button", { name: /View transfer/ }).click();
  unavailable = true;
  await page.getByRole("button", { name: "Check status", exact: true }).click();
  await page
    .getByText(
      "Status is temporarily unavailable. Your transfer has not been resubmitted.",
      { exact: true },
    )
    .waitFor();
  assert.equal(sends, 2);
  unavailable = false;
  recoveryStatus = "REFUNDING";
  await page.getByRole("button", { name: "Check status", exact: true }).click();
  await page
    .getByRole("heading", { name: "A refund is in progress" })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Dismiss transfer", exact: true })
      .count(),
    0,
  );
  recoveryStatus = "COMPLETED";
  await page.getByRole("button", { name: "Check status", exact: true }).click();
  await page
    .getByRole("heading", { name: "Your ETH has arrived on RISE" })
    .waitFor();
  await page
    .getByRole("button", { name: "Dismiss transfer", exact: true })
    .click();
  assert.equal(await page.locator(".bridge-fields").isDisabled(), false);
  assert.equal(sends, 2, "Completion and dismissal must not resubmit");
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Explore", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Switch wallet to the Curveball network",
      exact: true,
    })
    .waitFor();
  await page
    .getByRole("button", {
      name: "Switch wallet to the Curveball network",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: /Open profile and account menu/ })
    .waitFor();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      checks: [
        "desktop",
        "live Base quote",
        "live Arbitrum quote",
        "cancelled Base and Arbitrum source transactions",
        "source-chain navigation",
        "reload recovery",
        "status outage without resubmission",
        "refund pending",
        "completion and dismissal",
        "trading network guard",
        "mobile",
      ],
      syntheticSendAttempts: sends,
      broadcastTransactions: 0,
      pageErrors: errors,
    }),
  );
} finally {
  await browser.close();
}

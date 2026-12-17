// Requires Playwright and Chromium. Uses a synthetic wallet; never broadcasts.
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import {
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  multicall3Abi,
  parseAbi,
} from "viem";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const baseUrl = process.env.BRIDGE_PREVIEW_URL || "http://localhost:5173";
const origin = new URL(baseUrl).origin;
const account = privateKeyToAccount(`0x${"44".repeat(32)}`);
const balanceSelector = encodeFunctionData({
  abi: multicall3Abi,
  functionName: "getEthBalance",
  args: [account.address],
}).slice(0, 10);
const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : { channel: "chromium" }),
});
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
          window.bridgeTestSendCount = (window.bridgeTestSendCount || 0) + 1;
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
      if (
        data?.startsWith(buySelector) &&
        call.params?.[0]?.to?.toLowerCase() === factory
      )
        return "0x" + (10n ** 18n).toString(16).padStart(64, "0");
      if (data?.startsWith("0x82ad56cb")) {
        const decoded = decodeFunctionData({ abi: multicall3Abi, data });
        if (
          !decoded.args[0].every((entry) =>
            [balanceSelector, "0x70a08231", "0xdd62ed3e"].some((selector) =>
              entry.callData.startsWith(selector),
            ),
          )
        )
          return undefined;
        return encodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          result: decoded.args[0].map(() => ({
            success: true,
            returnData: "0x" + (10n ** 20n).toString(16).padStart(64, "0"),
          })),
        });
      }
      if (
        ["0x70a08231", "0xdd62ed3e"].some((selector) =>
          data?.startsWith(selector),
        )
      )
        return "0x" + (10n ** 20n).toString(16).padStart(64, "0");
      return undefined;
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
const marketAddress = "0x108766a739f975b43c26f71bd35e40943cf88696";
const factory = "0xc2c337301303d8be4803042425aa5a325d30e6d7";
const buySelector = encodeFunctionData({
  abi: parseAbi([
    "function buy(address token,uint256 maxSpend,uint256 minOut,uint256 deadline) returns (uint256)",
  ]),
  functionName: "buy",
  args: [marketAddress, 1n, 1n, 1n],
}).slice(0, 10);
const marketUrl = `${baseUrl}/markets/${marketAddress}`;
try {
  await page.goto(marketUrl, { waitUntil: "domcontentloaded" });
  const trade = page.getByRole("region", { name: "Trade", exact: true });
  await trade.waitFor({ timeout: 30000 });
  const selector = trade.getByRole("combobox", {
    name: "Payment asset and network",
    exact: true,
  });
  await selector.waitFor();
  assert.equal(
    await page.getByRole("link", { name: "Bridge", exact: true }).count(),
    0,
  );
  await page.screenshot({
    path: "/tmp/curveball-market-buy-desktop.png",
    fullPage: true,
  });
  await selector.click();
  await page.getByRole("option", { name: /ETH on Base/ }).click();
  await trade
    .getByRole("textbox", { name: "You pay", exact: true })
    .fill("0.01");
  await trade
    .getByRole("button", { name: "Connect wallet to trade", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Bridge Test Wallet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Sign message", exact: true })
    .click({ timeout: 15000 });
  await page.waitForFunction(() =>
    Boolean(localStorage.getItem("curveball:wallet-session")),
  );
  await trade.getByRole("button", { name: /Bridge & buy/ }).click();
  const review = page.getByRole("dialog");
  await review
    .getByRole("button", { name: "Confirm funding", exact: true })
    .waitFor({ timeout: 30000 });
  await page.waitForFunction(
    () =>
      !document.querySelector(".market-funding-review .trade-submit")?.disabled,
  );
  assert.match(await review.innerText(), /Minimum funding on RISE/);
  assert.match(await review.innerText(), /fresh purchase on RISE/);
  await page.screenshot({
    path: "/tmp/curveball-market-funding-review.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  await page.screenshot({
    path: "/tmp/curveball-market-funding-review-mobile.png",
    fullPage: true,
  });
  await review
    .getByRole("button", { name: "Confirm funding", exact: true })
    .click();
  await page.waitForFunction(
    () => !document.querySelector(".market-payment-trigger")?.disabled,
  );
  assert.equal(
    sends,
    1,
    "Source wallet rejects the send; no transfer is broadcast",
  );
  assert.equal(
    await page.evaluate(
      (a) => localStorage.getItem(`curveball:bridge:v1:${a.toLowerCase()}`),
      account.address,
    ),
    null,
  );
  assert.equal(
    await page.evaluate(
      (a) =>
        localStorage.getItem(
          `curveball:market-funding:4153:${a.toLowerCase()}`,
        ),
      account.address,
    ),
    null,
  );
  if (
    await page
      .getByRole("button", { name: "Close funding review", exact: true })
      .count()
  )
    await page
      .getByRole("button", { name: "Close funding review", exact: true })
      .click();
  await selector.click();
  await page.getByRole("option", { name: /USDC on Base/ }).click();
  await trade.getByRole("textbox", { name: "You pay", exact: true }).fill("10");
  await trade.getByRole("button", { name: /Bridge & buy/ }).click();
  await page.waitForFunction(
    () =>
      !document.querySelector(".market-funding-review .trade-submit")?.disabled,
  );
  assert.match(await page.locator(".market-funding-review").innerText(), /ETH/);
  await page
    .getByRole("button", { name: "Close funding review", exact: true })
    .click();
  const quoteId = `0x${"bb".repeat(32)}`;
  const pending = {
    version: 2,
    asset: "ETH",
    outputAsset: "ETH",
    quoteId,
    address: account.address,
    sourceChainId: 8453,
    destinationChainId: 4153,
    inputAmount: "10000000000000000",
    createdAt: Date.now(),
    sourceHash: null,
  };
  const intent = {
    version: 1,
    chainId: 4153,
    account: account.address,
    market: marketAddress,
    factory,
    symbol: "RISERBOT",
    quoteId,
    sourceChainId: 8453,
    asset: "ETH",
    outputAsset: "ETH",
    inputAmount: pending.inputAmount,
    budget: "9000000000000000",
    phase: "funding",
    purpose: "purchase",
    purchaseHash: null,
  };
  let status = "IN_PROGRESS";
  let unavailable = false;
  await page.route("**/v1/bridge/status?*", (route) =>
    route.fulfill({
      status: unavailable ? 502 : 200,
      json: unavailable
        ? { error: "Temporarily unavailable" }
        : {
            quoteId,
            address: account.address.toLowerCase(),
            sourceChainId: 8453,
            destinationChainId: 4153,
            status,
            sourceHash: null,
            destinationHash: null,
          },
    }),
  );
  await page.evaluate(
    ({ pending, intent }) => {
      localStorage.setItem(
        `curveball:bridge:v1:${pending.address.toLowerCase()}`,
        JSON.stringify(pending),
      );
      localStorage.setItem(
        `curveball:market-funding:4153:${pending.address.toLowerCase()}`,
        JSON.stringify(intent),
      );
    },
    { pending, intent },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .getByText("Bringing your funds to RISE", { exact: true })
    .waitFor({ timeout: 30000 });
  assert.equal(sends, 1, "Reload must not send funds or purchase tokens");
  await page.goto(`${baseUrl}/markets`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "View market", exact: true }).click();
  await page
    .getByText("Bringing your funds to RISE", { exact: true })
    .waitFor();
  unavailable = true;
  await page
    .getByRole("button", { name: "Check funding status", exact: true })
    .click();
  await page
    .getByText(
      "Status is temporarily unavailable. Your transfer has not been resubmitted.",
      { exact: true },
    )
    .waitFor();
  unavailable = false;
  status = "REFUNDING";
  await page
    .getByRole("button", { name: "Check funding status", exact: true })
    .click();
  await page.getByText("A refund is in progress", { exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Keep funds and close", exact: true })
      .count(),
    0,
  );
  status = "COMPLETED";
  await page
    .getByRole("button", { name: "Check funding status", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Review purchase on RISE", exact: true })
    .waitFor();
  assert.equal(
    sends,
    1,
    "Destination delivery must not automatically buy tokens",
  );
  await page
    .getByRole("button", { name: "Review purchase on RISE", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm buy RISERBOT", exact: true })
    .waitFor();
  assert.equal(
    await page.getByRole("textbox", { name: "You pay", exact: true }).count(),
    0,
  );
  assert.equal(await page.locator("#trade-amount").inputValue(), "0.009");
  await page.waitForFunction(
    () => document.querySelector(".trade-submit.buy")?.disabled === false,
  );
  await page
    .locator(".amount-presets")
    .getByRole("button", { name: "Max", exact: true })
    .click();
  assert.equal(
    await page.locator("#trade-amount").inputValue(),
    "0.009",
    "Max stays inside the funded budget",
  );
  assert.equal(sends, 1);
  await page.screenshot({
    path: "/tmp/curveball-market-funded-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.screenshot({
    path: "/tmp/curveball-market-funded-desktop.png",
    fullPage: true,
  });
  const destinationAttemptsBefore = await page.evaluate(() => window.bridgeTestSendCount || 0);
  await page
    .getByRole("button", { name: "Confirm buy RISERBOT", exact: true })
    .click();
  await page.waitForFunction((expected) => window.bridgeTestSendCount === expected, destinationAttemptsBefore + 1);
  await page.waitForFunction((address) => {
    const raw = localStorage.getItem(
      `curveball:market-funding:4153:${address.toLowerCase()}`,
    );
    return (
      raw &&
      JSON.parse(raw).phase === "ready" &&
      !document.querySelector(".trade-submit.buy")?.disabled
    );
  }, account.address);
  assert.equal(
    sends,
    2,
    "The destination purchase signature is rejected without broadcasting",
  );
  await page
    .getByRole("button", { name: "Keep funds without buying", exact: true })
    .click();
  await page.locator(".market-funded-purchase").waitFor({ state: "hidden" });
  assert.equal(sends, 2);
  await page.evaluate(
    ({ pending, intent }) => {
      localStorage.setItem(
        `curveball:bridge:v1:${pending.address.toLowerCase()}`,
        JSON.stringify(pending),
      );
      localStorage.setItem(
        `curveball:market-funding:4153:${pending.address.toLowerCase()}`,
        JSON.stringify({ ...intent, phase: "buying" }),
      );
    },
    { pending, intent },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page
    .locator(".market-funding-progress strong")
    .filter({ hasText: "Checking your purchase" })
    .waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Review purchase on RISE", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .getByRole("button", { name: "Keep funds and close", exact: true })
      .count(),
    0,
  );
  assert.equal(
    sends,
    2,
    "An ambiguous purchase must not be retried after reload",
  );
  await page.goto(`${baseUrl}/bridge`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(`${baseUrl}/markets`);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      checks: [
        "market payment selector",
        "live Base ETH quote",
        "live USDC to ETH funding quote",
        "cancelled source signature",
        "cancelled destination purchase",
        "mobile review",
        "reload recovery",
        "activity navigation",
        "status outage",
        "refund pending",
        "fresh buy confirmation after delivery",
        "bounded funding budget",
        "keep funded balance",
        "ambiguous purchase blocks retry",
        "legacy bridge URL redirect",
      ],
      syntheticSendAttempts: sends,
      broadcastTransactions: 0,
      pageErrors: errors,
    }),
  );
} catch (error) {
  await page.screenshot({
    path: "/tmp/curveball-market-funding-failure.png",
    fullPage: true,
  });
  console.error((await page.locator("body").innerText()).slice(-5500));
  throw error;
} finally {
  await browser.close();
}

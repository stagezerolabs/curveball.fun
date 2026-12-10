// Simulates an EIP-1193 wallet browser; never signs or sends transactions.
import assert from "node:assert/strict";
const { chromium, devices } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ headless: true, channel: "chromium" });
try {
  for (const [flag, wallet] of [["isMetaMask", "MetaMask"], ["isCoinbaseWallet", "Coinbase"], ["isTrust", "Browser Wallet"]]) {
    const page = await browser.newPage({ ...devices["Pixel 7"], userAgent: `${devices["Pixel 7"].userAgent} ${flag === "isMetaMask" ? "MetaMaskMobile" : ""}` });
    const calls = [];
    await page.exposeFunction("recordWalletMethod", (method) => calls.push(method));
    await page.addInitScript(({ flag }) => {
      const address = "0x1111111111111111111111111111111111111111";
      const listeners = new Map();
      let connected = false;
      const provider = {
        [flag]: true,
        isConnected: () => connected,
        _metamask: { isUnlocked: async () => true },
        chainId: "0x1039",
        once(name, listener) {
          const once = (...args) => { provider.removeListener(name, once); listener(...args); };
          return provider.on(name, once);
        },
        on(name, listener) { listeners.set(name, [...(listeners.get(name) || []), listener]); return provider; },
        removeListener(name, listener) { listeners.set(name, (listeners.get(name) || []).filter((item) => item !== listener)); return provider; },
        async request({ method }) {
          await window.recordWalletMethod(method);
          if (method === "eth_accounts") return connected ? [address] : [];
          if (method === "eth_requestAccounts") { connected = true; return [address]; }
          if (method === "eth_chainId") return "0x1039";
          if (method === "net_version") return "4153";
          if (method === "wallet_getPermissions") return connected ? [{ parentCapability: "eth_accounts" }] : [];
          if (method === "wallet_requestPermissions") { connected = true; return [{ parentCapability: "eth_accounts" }]; }
          if (method === "wallet_getCapabilities") return {};
          throw Object.assign(new Error("Test does not approve signatures or transactions"), { code: 4001 });
        },
      };
      window.ethereum = provider;
    }, { flag });
    await page.goto(`${process.env.WALLET_PREVIEW_URL || "http://localhost:5182"}/markets`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Connect wallet to Curveball", exact: true }).tap();
    await page.getByRole("button", { name: wallet, exact: true }).tap();
    await page.getByRole("button", { name: "Sign message", exact: true }).waitFor({ timeout: 10_000 });
    assert.ok(calls.includes("eth_requestAccounts"), `${wallet} must request accounts from the browser's wallet`);
    assert.ok(!calls.includes("personal_sign"), "The test must stop before signing");
    console.log(`PASS: mobile ${wallet} requests accounts from the injected provider and reaches sign-in`);
    await page.close();
  }
} finally {
  await browser.close();
}

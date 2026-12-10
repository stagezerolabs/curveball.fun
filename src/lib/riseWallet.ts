import type { Wallet } from "@rainbow-me/rainbowkit";
import { riseWallet as createRiseWalletConnector } from "rise-wallet/wagmi";
import { createConnector } from "wagmi";

export class RiseWalletUnavailableError extends Error {
  constructor() {
    super(
      "RISE Wallet is unavailable right now. Try another wallet or try again later.",
    );
    this.name = "RiseWalletUnavailableError";
  }
}

async function checkRiseWalletAvailability() {
  try {
    await Promise.all(
      [
        "https://wallet.risechain.com/dialog",
        "https://relay.wallet.risechain.com",
      ].map(async (url) => {
        const response = await fetch(url, {
          method: "HEAD",
          mode: "no-cors",
          cache: "no-store",
          signal: AbortSignal.timeout(5_000),
        });
        if (response.type !== "opaque" && !response.ok)
          throw new RiseWalletUnavailableError();
      }),
    );
  } catch {
    throw new RiseWalletUnavailableError();
  }
}

export const riseWallet = (): Wallet => ({
  id: "com.risechain.wallet",
  name: "RISE Wallet",
  rdns: "com.risechain.wallet",
  iconUrl: "/rise-wallet.png",
  iconBackground: "#ffffff",
  installed: true,
  createConnector: (walletDetails) =>
    createConnector((config) => {
      const connector = createRiseWalletConnector()(config);
      return {
        ...connector,
        ...walletDetails,
        async connect(parameters) {
          await checkRiseWalletAvailability();
          return connector.connect(parameters);
        },
      };
    }),
});

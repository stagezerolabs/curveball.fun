import { useSyncExternalStore } from "react";
import { createConnector } from "wagmi";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { getWalletConnectConnector, type WalletList } from "@rainbow-me/rainbowkit";

type WalletFactory = WalletList[number]["wallets"][number];
type WalletLink = { name: string; href: string } | null;
let walletLink: WalletLink = null;
const listeners = new Set<() => void>();

export function clearMobileWalletLink() {
  walletLink = null;
  for (const listener of listeners) listener();
}

export function useMobileWalletLink() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => walletLink,
    () => null,
  );
}

export function withMobileWalletLink(factory: WalletFactory): WalletFactory {
  return (options) => {
    const wallet = factory(options);
    const mobile = typeof navigator !== "undefined" && (
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
    if (!mobile) return wallet;
    const provider = typeof window !== "undefined" ? window.ethereum : undefined;
    const coinbaseBrowser = provider && typeof provider === "object" &&
      "isCoinbaseWallet" in provider && provider.isCoinbaseWallet === true;
    if (wallet.installed && (wallet.id !== "coinbase" || coinbaseBrowser)) {
      return { ...wallet, mobile: undefined, qrCode: undefined, desktop: undefined, createConnector: injectedWallet().createConnector };
    }
    if (wallet.installed) return wallet;

    // MetaMask's SDK launches its app after async initialization, losing the tap.
    // Use the same WalletConnect transport as the desktop and QR flow on mobile.
    if (wallet.id === "metaMask") {
      wallet.createConnector = getWalletConnectConnector(options);
      wallet.mobile = {
        getUri: (uri) => `https://metamask.app.link/wc?uri=${encodeURIComponent(uri)}`,
      };
    }
    const getUri = wallet.mobile?.getUri;
    if (!getUri) return wallet;
    const createWalletConnector = wallet.createConnector;
    return {
      ...wallet,
      createConnector: (details) => createConnector((config) => {
        const connector = createWalletConnector(details)(config);
        return {
          ...connector,
          async connect(parameters) {
            clearMobileWalletLink();
            return connector.connect(parameters);
          },
        };
      }),
      mobile: {
        getUri: (uri) => {
          const href = getUri(uri);
          walletLink = { name: wallet.name, href };
          for (const listener of listeners) listener();
          return href;
        },
      },
    };
  };
}

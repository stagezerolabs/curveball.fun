import { useEffect, useState, type ReactNode } from "react";
import {
  createAuthenticationAdapter,
  RainbowKitAuthenticationProvider,
  RainbowKitProvider,
  lightTheme,
} from "@rainbow-me/rainbowkit";
import { createSiweMessage } from "viem/siwe";
import { getAccount } from "@wagmi/core";
import { useAccount } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { activeChain, wagmiConfig } from "./web3";
import { MobileWalletHandoff } from "./MobileWalletHandoff";
import { WalletConnectionNotice } from "./WalletConnectionNotice";
import { socialApiConfigured } from "../social/config";
import {
  WalletAuthStatusContext,
  deferWalletSessionSignOut,
  getWalletSession,
  parseWalletSession,
  restoreWalletSession,
  setWalletSession,
  useWalletSession,
  walletAuthRequest,
} from "./walletSession";

const adapter = createAuthenticationAdapter({
  getNonce: async () => {
    const payload = await walletAuthRequest("nonce", {});
    if (
      !payload ||
      typeof payload !== "object" ||
      !("nonce" in payload) ||
      typeof payload.nonce !== "string"
    )
      throw new Error("Could not obtain a wallet sign-in challenge.");
    return payload.nonce;
  },
  createMessage: ({ nonce, address, chainId }) =>
    createSiweMessage({
      domain: window.location.host,
      address,
      statement: "Sign in to Curveball.",
      uri: window.location.origin,
      version: "1",
      chainId,
      nonce,
    }),
  verify: async ({ message, signature }) => {
    const next = parseWalletSession(
      await walletAuthRequest("verify", { message, signature }),
    );
    if (
      !next ||
      next.address.toLowerCase() !==
        getAccount(wagmiConfig).address?.toLowerCase()
    )
      return false;
    setWalletSession(next);
    return true;
  },
  signOut: async () => deferWalletSessionSignOut(() => getAccount(wagmiConfig)),
});

export function WalletProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { address, isReconnecting } = account;
  const session = useWalletSession();
  const [restoring, setRestoring] = useState(
    socialApiConfigured && Boolean(getWalletSession()),
  );
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!restoring) return;
    let cancelled = false;
    void restoreWalletSession().finally(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, [restoring]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => {
        const current = getWalletSession();
        if (!current || current.token === session.token) setWalletSession(null);
      },
      Math.max(0, session.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session]);
  useEffect(() => {
    if (account.status === "connected" && session && !getWalletSession(address)) {
      deferWalletSessionSignOut(() => getAccount(wagmiConfig));
    }
  }, [account.status, address, session]);
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["social"] });
  }, [address, session, queryClient]);
  const status =
    restoring || isReconnecting
      ? "loading"
      : getWalletSession(address) && address
        ? "authenticated"
        : "unauthenticated";
  return (
    <WalletAuthStatusContext.Provider value={status}>
      <RainbowKitAuthenticationProvider
        adapter={adapter}
        status={status}
        enabled={socialApiConfigured}
      >
        <RainbowKitProvider
          initialChain={activeChain}
          appInfo={{ appName: "Curveball", disclaimer: MobileWalletHandoff }}
          theme={lightTheme({
            accentColor: "#c8f135",
            accentColorForeground: "#171a13",
            borderRadius: "medium",
          })}
        >
          {children}
          <WalletConnectionNotice />
        </RainbowKitProvider>
      </RainbowKitAuthenticationProvider>
    </WalletAuthStatusContext.Provider>
  );
}

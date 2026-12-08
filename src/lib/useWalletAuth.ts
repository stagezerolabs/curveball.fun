import { useContext } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { socialApiConfigured } from "../social/config";
import { WalletAuthStatusContext } from "./walletSession";

export function useWalletAuth() {
  const { isConnected, isConnecting, isReconnecting } = useAccount();
  const { openConnectModal } = useConnectModal();
  const status = useContext(WalletAuthStatusContext);
  const authenticated =
    isConnected && (!socialApiConfigured || status === "authenticated");
  return {
    ready: status !== "loading" && !isConnecting && !isReconnecting,
    authenticated,
    login: () => openConnectModal?.(),
  };
}

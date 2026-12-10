import { useMutationState } from "@tanstack/react-query";
import { useEffect } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { clearMobileWalletLink, useMobileWalletLink } from "./mobileWallet";

export function MobileWalletHandoff() {
  const { connectModalOpen } = useConnectModal();
  const link = useMobileWalletLink();
  const connections = useMutationState({
    filters: { mutationKey: ["connect"] },
    select: (mutation) => mutation.state.status,
  });
  const status = connections.at(-1);
  useEffect(() => {
    if (!connectModalOpen) clearMobileWalletLink();
    return clearMobileWalletLink;
  }, [connectModalOpen]);
  if (!connectModalOpen) return null;
  if (status === "error") {
    return <p role="alert">Could not connect. Tap your wallet to try again, or choose WalletConnect.</p>;
  }
  if (!link) {
    return status === "pending" ? <p role="status">Preparing your wallet connection…</p> : null;
  }
  return (
    <div className="mobile-wallet-handoff" role="status">
      <p>Continue in {link.name} to approve the connection.</p>
      <a href={link.href} target="_blank" rel="noopener noreferrer">
        Open {link.name}
      </a>
    </div>
  );
}

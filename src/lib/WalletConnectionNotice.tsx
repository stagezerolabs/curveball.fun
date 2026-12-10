import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useMutationState } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { RiseWalletUnavailableError } from "./riseWallet";

export function WalletConnectionNotice() {
  const { connectModalOpen } = useConnectModal();
  const errors = useMutationState({
    filters: { mutationKey: ["connect"] },
    select: (mutation) => mutation.state.error,
  });
  const error = errors.at(-1);
  if (!connectModalOpen || !(error instanceof RiseWalletUnavailableError))
    return null;
  return createPortal(
    <div className="toast-stack wallet-connection-notice">
      <div className="trade-toast error" role="alert">
        <span className="trade-toast-text">{error.message}</span>
      </div>
    </div>,
    document.body,
  );
}

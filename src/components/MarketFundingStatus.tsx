import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { useMarketFunding } from "../bridge/MarketFundingProvider";
import { bridgeSources } from "../bridge/model";
import type { Navigate } from "../types";

export function MarketFundingActivity({
  navigate,
  marketAddress,
}: {
  navigate: Navigate;
  marketAddress?: string;
}) {
  const funding = useMarketFunding();
  const { bridge, intent, storageError } = funding;
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  if (!bridge.pending && !intent && !storageError && !bridge.recoveryError)
    return null;
  const currentMarket =
    intent &&
    (marketAddress?.toLowerCase() === intent.market.toLowerCase() ||
      Boolean(intent.slug && marketAddress === intent.slug));
  const label =
    intent?.phase === "completed"
      ? "Purchase complete"
      : intent?.phase === "buying"
        ? "Checking your purchase"
        : bridge.status.data?.status === "COMPLETED"
          ? "Funds arrived on RISE"
          : "Funding activity";
  const source = bridgeSources.find(
    (network) => network.id === bridge.pending?.sourceChainId,
  );
  return (
    <>
      {!currentMarket && (
        <aside className="funding-activity wrap" aria-label="Funding activity">
          <span className="funding-activity-dot" />
          <span>
            {storageError || label}
            {intent ? ` · ${intent.symbol}` : ""}
          </span>
          {intent && (
            <button
              type="button"
              onClick={() => navigate("market", { address: intent.market })}
            >
              View market
            </button>
          )}
          <button type="button" onClick={() => setOpen(true)}>
            Details
          </button>
        </aside>
      )}
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="bridge-modal-backdrop" />
          <Dialog.Popup className="bridge-modal">
            <header className="bridge-modal-header">
              <Dialog.Title>{label}</Dialog.Title>
              <Dialog.Close aria-label="Close funding activity">×</Dialog.Close>
            </header>
            <Dialog.Description className="bridge-modal-description">
              Submitted transfers stay tracked when you leave a market or
              reload.
            </Dialog.Description>
            <div className="market-funding-status">
              <p>
                {storageError ||
                  bridge.error ||
                  bridge.status.data?.status ||
                  (intent?.phase === "completed"
                    ? "Your purchase is confirmed."
                    : "Checking the saved transfer…")}
              </p>
              {intent && <p>Market: {intent.symbol}</p>}
              {bridge.pending && (
                <>
                  <p>Transfer reference</p>
                  <code>{bridge.pending.quoteId}</code>
                </>
              )}
              {bridge.pending?.sourceHash && source && (
                <a
                  href={`${source.explorer}/tx/${bridge.pending.sourceHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View source transaction
                </a>
              )}
              {intent?.purchaseHash && (
                <a
                  href={`https://explorer.risechain.com/tx/${intent.purchaseHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View purchase
                </a>
              )}
              <button
                type="button"
                className="market-funding-secondary"
                disabled={bridge.status.isFetching}
                onClick={() => void bridge.status.refetch()}
              >
                Check transfer status
              </button>
              {(bridge.finished ||
                (intent && !bridge.pending && intent.phase !== "buying")) && (
                <button
                  type="button"
                  className="market-funding-secondary"
                  onClick={() =>
                    void funding
                      .release()
                      .then(() => setOpen(false))
                      .catch((cause: Error) => setError(cause.message))
                  }
                >
                  {intent?.phase === "completed"
                    ? "Dismiss"
                    : "Keep funds and close"}
                </button>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

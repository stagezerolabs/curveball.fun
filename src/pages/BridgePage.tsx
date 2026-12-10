import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { formatEther, formatUnits } from "viem";
import { useBalance, useSwitchChain } from "wagmi";
import type { Navigate } from "../types";
import { useWalletAuth } from "../lib/useWalletAuth";
import {
  bridgeSources,
  assetSymbol,
  bridgeAmount,
  destinationFor,
  usdcTokens,
  type BridgeAsset as BridgeAssetKind,
  type BridgeStatus,
} from "../bridge/model";
import { useBridge } from "../bridge/useBridge";
import { BridgeAsset, BridgeNetworkSelect } from "../components/BridgeNetworkSelect";
import { BridgeRouteSelect } from "../components/BridgeRouteSelect";
import "./bridge.css";

const labels: Record<BridgeStatus, string> = {
  PENDING: "Waiting for the source transaction",
  IN_PROGRESS: "Your asset is on its way",
  COMPLETED: "Your asset has arrived",
  FAILED: "The bridge could not complete",
  EXPIRED: "The route expired. Check your wallet activity",
  REFUNDING: "A refund is in progress",
  REFUNDED: "Your transfer was refunded",
  REFUND_FAILED: "Your refund needs attention",
  MANUAL_REVIEW_REQUIRED: "Your transfer needs a provider review",
  UNKNOWN: "Checking your transfer",
};
function eth(wei: string | bigint) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(
    Number(formatEther(BigInt(wei))),
  );
}
function amount(value: string | bigint, asset: BridgeAssetKind) {
  return asset === "ETH" ? eth(value) : new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 }).format(Number(formatUnits(BigInt(value), 6)));
}

export function BridgePage({ navigate }: { navigate: Navigate }) {
  const bridge = useBridge();
  const [panel, setPanel] = useState<"review" | "transfer" | "details" | null>(
    null,
  );
  const { ready: walletReady, authenticated, login } = useWalletAuth();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const balance = useBalance({
    address: bridge.address,
    chainId: bridge.source,
    token: bridge.asset === "USDC" ? usdcTokens[bridge.source] : undefined,
    query: { enabled: Boolean(bridge.address), refetchInterval: 15000 },
  });
  const destination = destinationFor(bridge.source);
  const destinationName = destination === 4153 ? "RISE" : "Ethereum";
  const destinationBalance = useBalance({
    address: bridge.address,
    chainId: destination,
    token: bridge.asset === "USDC" ? usdcTokens[destination] : undefined,
    query: {
      enabled: Boolean(bridge.address),
      refetchInterval: bridge.pending ? 10000 : false,
    },
  });
  const route = bridge.route;
  const pending = bridge.pending;
  const status = bridge.status.data;
  const source =
    bridgeSources.find((item) => item.id === bridge.source) ?? bridgeSources[0];
  const savedSource = bridgeSources.find(
    (item) => item.id === pending?.sourceChainId,
  );
  const savedDestination = bridgeSources.find(
    (item) => item.id === pending?.destinationChainId,
  );
  const sourceHash = status?.sourceHash ?? pending?.sourceHash;
  const finished = bridge.finished;
  useEffect(() => {
    if (route?.quoteId) setPanel("review");
  }, [route?.quoteId]);
  useEffect(() => {
    if (pending?.quoteId && !bridge.busy) setPanel("transfer");
  }, [pending?.quoteId, bridge.busy]);
  return (
    <main className="page-main wrap bridge-page" aria-label="Bridge assets">
      <section className="bridge-card" aria-label="Bridge assets">
        {bridge.config.isPending ? (
          <p role="status">Checking bridge availability…</p>
        ) : bridge.config.isError ? (
          <div className="bridge-notice" role="alert">
            <p>Bridge availability could not be checked.</p>
            <button type="button" onClick={() => void bridge.config.refetch()}>
              Try again
            </button>
          </div>
        ) : !bridge.enabled ? (
          <p className="bridge-notice">
            Bridging is not available on this deployment.
          </p>
        ) : null}
        {pending && (
          <button
            className="bridge-status-summary"
            type="button"
            onClick={() => setPanel("transfer")}
          >
            <span>{labels[status?.status ?? "UNKNOWN"]}</span>
            <span>View transfer</span>
          </button>
        )}
        <fieldset
          disabled={
            !bridge.enabled ||
            bridge.busy ||
            bridge.unresolved ||
            Boolean(bridge.pending)
          }
          className="bridge-fields"
        >
          <div className="bridge-asset-tabs" role="group" aria-label="Asset to bridge">
            <button type="button" aria-pressed={bridge.asset === "ETH"} onClick={() => bridge.setAsset("ETH")}>ETH</button>
            <button type="button" aria-pressed={bridge.asset === "USDC"} onClick={() => bridge.setAsset("USDC")}>USDC</button>
          </div>
          <section className="bridge-transfer-panel" aria-label="You pay">
            <div className="bridge-amount-heading">
              <label htmlFor="bridge-amount">You pay</label>
              <span>
                Balance:{" "}
                {bridge.address
                  ? balance.data
                    ? `${amount(balance.data.value, bridge.asset)} ${assetSymbol(bridge.asset, bridge.source)}`
                    : "Checking…"
                  : `— ${assetSymbol(bridge.asset, bridge.source)}`}
              </span>
            </div>
            <div className="bridge-token-row">
              <input
                id="bridge-amount"
                className={bridge.amount.length > 7 ? "bridge-long-amount" : undefined}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                aria-describedby="bridge-gas-hint"
                value={bridge.amount}
                onChange={(event) => bridge.setAmount(event.target.value)}
              />
              <BridgeNetworkSelect
                value={bridge.source}
                asset={bridge.asset}
                disabled={!bridge.enabled || bridge.busy || bridge.unresolved || Boolean(bridge.pending)}
                onChange={bridge.setSource}
              />
            </div>
            <p className="bridge-gas-hint" id="bridge-gas-hint">
              Leave ETH on {source.name} for network fees.
            </p>
          </section>
          <button
            className="bridge-direction"
            type="button"
            aria-label="Reverse bridge direction"
            title="Reverse bridge direction"
            onClick={() => bridge.setSource(bridge.source === 4153 ? 1 : 4153)}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 16V4m-3 3 3-3 3 3" />
              <path d="M14 4v12m-3-3 3 3 3-3" />
            </svg>
          </button>
          <section className="bridge-transfer-panel" aria-label="You receive">
            <div className="bridge-amount-heading">
              <span>You receive</span>
              <span>
                Balance:{" "}
                {bridge.address
                  ? destinationBalance.data
                    ? `${amount(destinationBalance.data.value, bridge.asset)} ${assetSymbol(bridge.asset, destination)}`
                    : "Checking…"
                  : `— ${assetSymbol(bridge.asset, destination)}`}
              </span>
            </div>
            <div className="bridge-token-row">
              <output className={`bridge-output${route && amount(route.outputAmount, route.asset).length > 7 ? " bridge-long-amount" : ""}`} aria-live="polite">
                {route ? amount(route.outputAmount, route.asset) : "0"}
              </output>
              <div className="bridge-token-selector bridge-token-destination">
                <BridgeAsset network={destinationName} asset={bridge.asset} />
              </div>
            </div>
            <p className="bridge-recipient">
              <span className="bridge-wallet-label">
                <svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M15 6V4H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h13V6H4m13 4h-4v3h4" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
                Your connected wallet
              </span>
              {bridge.address && (
                <code title={bridge.address}>
                  {bridge.address.slice(0, 6)}…{bridge.address.slice(-4)}
                </code>
              )}
            </p>
          </section>
        </fieldset>
        {!panel && bridge.error && (
          <p role="alert" className="bridge-error">
            {bridge.error}
          </p>
        )}
        {bridge.unsupportedWallet && (
          <p className="bridge-notice">
            Connect a wallet that supports the source network. RISE Wallet
            bridge signing has not been verified.
          </p>
        )}
        {!bridge.address ? (
          <button
            className="bridge-primary"
            type="button"
            disabled={!bridge.enabled || !walletReady || authenticated}
            onClick={login}
          >
            {authenticated ? "Connecting session…" : "Connect wallet"}
          </button>
        ) : (
          <div className="bridge-submit-actions">
            {(!route || bridge.expired) && (
              <button
                className="bridge-primary"
                type="button"
                disabled={
                  !bridge.enabled ||
                  !bridgeAmount(bridge.amount, bridge.asset) ||
                  bridge.quoting ||
                  bridge.busy ||
                  Boolean(pending) ||
                  bridge.unsupportedWallet
                }
                onClick={() => void bridge.quote()}
              >
                {bridge.quoting
                  ? "Finding routes…"
                  : route
                    ? "Refresh quote"
                    : "Get quote"}
              </button>
            )}
            {route && !bridge.expired && (
              <button
                className="bridge-primary"
                type="button"
                disabled={
                  !bridge.enabled ||
                  bridge.busy ||
                  Boolean(pending) ||
                  bridge.unsupportedWallet
                }
                onClick={() => setPanel("review")}
              >
                {bridge.busy ? bridge.busyStep : "Review bridge"}
              </button>
            )}
          </div>
        )}
        <footer>
          <a
            className="bridge-provider"
            href="https://www.bungee.exchange/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Powered by Bungee"
          >
            <span>Powered by</span>
            <img
              className="bridge-brand-dark"
              src="/bungee-wordmark.svg"
              alt="Bungee"
              width="102"
              height="21"
            />
            <img
              className="bridge-brand-light"
              src="/bungee-wordmark-light.svg"
              alt="Bungee"
              width="102"
              height="21"
            />
          </a>
        </footer>
      </section>
      <Dialog.Root
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open && !bridge.busy) setPanel(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="bridge-modal-backdrop" />
          <Dialog.Popup className="bridge-modal">
            <header className="bridge-modal-header">
              <Dialog.Title>
                {panel === "review"
                  ? "Review bridge"
                  : panel === "transfer"
                    ? "Your transfer"
                    : "Bridge details"}
              </Dialog.Title>
              <Dialog.Close
                className="bridge-modal-close"
                aria-label="Close bridge details"
                disabled={bridge.busy}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="m5 5 10 10M15 5 5 15"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </Dialog.Close>
            </header>
            <Dialog.Description className="bridge-modal-description">
              {panel === "review"
                ? "Check amounts and fees."
                : panel === "transfer"
                  ? "Track your transfer. You can close this window and check again later."
                  : `Send ${assetSymbol(bridge.asset, bridge.source)} from ${source.name} to the same wallet on ${destinationName}.`}
            </Dialog.Description>
            {panel === "review" && (
              <>
                {route && (
                  <div className="bridge-review">
                    <div className="bridge-review-amounts">
                      <div>
                        <span>Pay · {source.name}</span>
                        <strong>{amount(route.inputAmount, route.asset)} {assetSymbol(route.asset, route.sourceChainId)}</strong>
                      </div>
                      <div>
                        <span>Receive · {destinationName}</span>
                        <strong>{amount(route.outputAmount, route.asset)} {assetSymbol(route.asset, route.destinationChainId)}</strong>
                      </div>
                    </div>
                    <label htmlFor="bridge-route">Route</label>
                    <BridgeRouteSelect
                      route={route}
                      routes={bridge.routes}
                      disabled={bridge.busy || Boolean(pending)}
                      onChange={bridge.setSelected}
                    />
                    <dl>
                      <div>
                        <dt>Minimum received</dt>
                        <dd>{amount(route.minAmountOut, route.asset)} {assetSymbol(route.asset, route.destinationChainId)}</dd>
                      </div>
                      <div>
                        <dt>Slippage</dt>
                        <dd>0.5%</dd>
                      </div>
                      <div>
                        <dt>Bridge fee · included</dt>
                        <dd>
                          {route.fee
                            ? `${formatUnits(BigInt(route.fee.amount), route.fee.decimals)} ${route.fee.symbol} (${route.fee.bps / 100}%)`
                            : "Included in quote"}
                        </dd>
                      </div>
                      <div>
                        <dt>Network fee · est.</dt>
                        <dd>{eth(route.gasFee)} ETH</dd>
                      </div>
                      {route.approval && <div><dt>USDC approval</dt><dd>Exact amount, separate wallet confirmation</dd></div>}
                      <div><dt>Recipient</dt><dd><code>{route.address.slice(0, 6)}…{route.address.slice(-4)}</code> on {destinationName}</dd></div>
                      <div>
                        <dt>Arrival</dt>
                        <dd>~{Math.ceil(route.estimatedSeconds)} sec</dd>
                      </div>
                      <div>
                        <dt>Expires in</dt>
                        <dd className={bridge.expired ? "bridge-error" : ""}>
                          {bridge.expired
                            ? "Refresh quote"
                            : `${bridge.secondsLeft} sec`}
                        </dd>
                      </div>
                    </dl>
                    <p>
                      Bridge fees included. Network fees are paid in ETH on {source.name}{route.approval ? " for both approval and bridging" : ""}.
                    </p>
                  </div>
                )}

                {route && (
                  <div className="bridge-submit-actions">
                    <button
                      className="bridge-refresh"
                      aria-label={bridge.quoting ? "Refreshing quote" : "Refresh quote"}
                      title="Refresh quote"
                      aria-busy={bridge.quoting}
                      type="button"
                      disabled={
                        bridge.quoting || bridge.busy || Boolean(pending)
                      }
                      onClick={() => void bridge.quote()}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M20 7v5h-5M4 17v-5h5M6.1 6.1A8 8 0 0 1 20 12M4 12a8 8 0 0 0 13.9 5.9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <button
                      className="bridge-primary"
                      type="button"
                      disabled={
                        !bridge.enabled ||
                        bridge.busy ||
                        bridge.expired ||
                        Boolean(pending) ||
                        bridge.unsupportedWallet
                      }
                      onClick={() => void bridge.submit()}
                    >
                      {bridge.busy
                        ? bridge.busyStep
                        : bridge.expired
                          ? "Quote expired"
                          : "Confirm bridge"}
                    </button>
                  </div>
                )}
                {!route && <p>Request a new quote to see current rates.</p>}
              </>
            )}
            {panel === "transfer" && (
              <>
                {pending && (
                  <section
                    className="bridge-progress"
                    aria-label="Saved transfer"
                    aria-live="polite"
                  >
                    <span className="bridge-eyebrow">
                      {finished ? "TRANSFER UPDATE" : "TRANSFER IN PROGRESS"}
                    </span>
                    <h3>
                      {bridge.receipt.data?.status === "reverted"
                        ? "The source transaction reverted"
                        : labels[status?.status ?? "UNKNOWN"]}
                    </h3>
                    <p>
                      {amount(pending.inputAmount, pending.asset ?? "ETH")} {assetSymbol(pending.asset ?? "ETH", pending.sourceChainId)} · {savedSource?.name} to {savedDestination?.name}
                    </p>
                    {!finished && (
                      <p>
                        You can leave this page. Your transfer is saved in this
                        browser. Check its status before sending again.
                      </p>
                    )}
                    {bridge.status.isError && (
                      <p className="bridge-error">
                        Status is temporarily unavailable. Your transfer has not
                        been resubmitted.
                      </p>
                    )}
                    <div className="bridge-transfer-links">
                      {!sourceHash && savedSource && (
                        <a
                          href={`${savedSource.explorer}/address/${pending.address}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Check source wallet activity
                        </a>
                      )}
                      {sourceHash && savedSource && (
                        <a
                          href={`${savedSource.explorer}/tx/${sourceHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Source transaction
                        </a>
                      )}
                      {status?.destinationHash && (
                        <a
                          href={`${savedDestination?.explorer}/tx/${status.destinationHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {savedDestination?.name} transaction
                        </a>
                      )}
                    </div>
                    {bridge.receipt.data?.status === "success" && !finished && (
                      <p>Source confirmed. Waiting for destination delivery.</p>
                    )}
                    <details>
                      <summary>Transfer reference</summary>
                      <code>{pending.quoteId}</code>
                      <p>Keep this reference if you contact Socket support.</p>
                    </details>
                    <div className="bridge-progress-actions">
                      <button
                        type="button"
                        disabled={bridge.status.isFetching}
                        onClick={() => void bridge.status.refetch()}
                      >
                        {bridge.status.isFetching
                          ? "Checking…"
                          : "Check status"}
                      </button>
                      {finished && (
                        <button
                          type="button"
                          disabled={bridge.busy}
                          onClick={() => {
                            void bridge.dismiss();
                            setPanel(null);
                          }}
                        >
                          Dismiss transfer
                        </button>
                      )}
                      {status?.status === "COMPLETED" && pending.destinationChainId === 4153 && (
                        <button
                          type="button"
                          disabled={switching}
                          onClick={() =>
                            void switchChainAsync({ chainId: 4153 })
                              .then(() => navigate("markets"))
                              .catch(() => {})
                          }
                        >
                          Explore on RISE
                        </button>
                      )}
                    </div>
                  </section>
                )}
              </>
            )}
            {panel === "details" && (
              <div className="bridge-explanation">
                <p>
                  Choose ETH or USDC and a source network. Enter an amount and get a quote
                  to review the minimum received, fees, and estimated arrival
                  time.
                </p>
                <p>
                  Keep ETH on the source network for gas. USDC arrives on RISE as USDC.e; ETH arrives as native ETH. The connected wallet receives the funds.
                </p>
                <p>
                  Routing is provided by Bungee. Transfers use real mainnet
                  funds. Pending transfers are saved in this browser and never
                  retried automatically.
                </p>
              </div>
            )}
            {bridge.error && (
              <p className="bridge-error" role="alert">
                {bridge.error}
              </p>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}

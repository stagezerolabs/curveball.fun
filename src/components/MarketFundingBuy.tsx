import { useEffect, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { useBalance, useReadContract, useSwitchChain } from "wagmi";
import { formatUnits } from "viem";
import { useMarketFunding } from "../bridge/MarketFundingProvider";
import {
  assetSymbol,
  bridgeAmount,
  bridgeSources,
  usdcTokens,
  type BridgeAsset,
} from "../bridge/model";
import { fundingBudget } from "../bridge/marketFunding";
import { sdkForMarket } from "../lib/marketFactories";
import { tradeVenueForMarket } from "../lib/marketState";
import { useWalletAuth } from "../lib/useWalletAuth";
import { erc20Abi } from "../sdk/contracts";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";
import { BridgeRouteSelect } from "./BridgeRouteSelect";
import type { MarketPayment } from "./MarketPaymentSelect";
import type { Token } from "../types";
import "../pages/bridge.css";

const display = (value: string | bigint, asset: BridgeAsset) =>
  new Intl.NumberFormat("en-US", {
    maximumFractionDigits: asset === "ETH" ? 7 : 4,
  }).format(Number(formatUnits(BigInt(value), asset === "ETH" ? 18 : 6)));
const Arrow = () => (
  <svg
    aria-hidden="true"
    width="12"
    height="12"
    viewBox="0 0 20 20"
    fill="none"
  >
    <path
      d="M3 10h14m-5-5 5 5-5 5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
const states: Record<string, string> = {
  PENDING: "Waiting for source confirmation",
  IN_PROGRESS: "Bringing your funds to RISE",
  COMPLETED: "Funds arrived on RISE",
  FAILED: "Funding could not complete",
  REFUNDING: "A refund is in progress",
  REFUNDED: "Your transfer was refunded",
  EXPIRED: "Check your transfer with the provider",
  REFUND_FAILED: "Your refund needs attention",
  MANUAL_REVIEW_REQUIRED: "Your transfer needs a provider review",
};

export function MarketFundingBuy({
  token,
  payment,
  outputAsset,
  marketOpen,
  onContinue,
}: {
  token: Token;
  payment: MarketPayment;
  outputAsset: BridgeAsset;
  marketOpen: boolean;
  onContinue: (amount: string) => void;
}) {
  const funding = useMarketFunding();
  const { bridge, intent } = funding;
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [gasOnly, setGasOnly] = useState(false);
  const { ready, login } = useWalletAuth();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const destinationAsset = gasOnly ? "ETH" : outputAsset;
  const network = bridgeSources.find((item) => item.id === payment.chainId)!;
  const native = useBalance({
    address: bridge.address,
    chainId: payment.chainId,
    query: { enabled: Boolean(bridge.address), refetchInterval: 15000 },
  });
  const usdc = useReadContract({
    address: usdcTokens[payment.chainId],
    abi: erc20Abi,
    functionName: "balanceOf",
    args: bridge.address ? [bridge.address] : undefined,
    chainId: payment.chainId,
    query: {
      enabled: Boolean(bridge.address && payment.asset === "USDC"),
      refetchInterval: 15000,
    },
  });
  const riseGas = useBalance({
    address: bridge.address,
    chainId: 4153,
    query: { enabled: Boolean(bridge.address), refetchInterval: 10000 },
  });
  const riseUsdc = useReadContract({
    address: usdcTokens[4153],
    abi: erc20Abi,
    functionName: "balanceOf",
    args: bridge.address ? [bridge.address] : undefined,
    chainId: 4153,
    query: {
      enabled: Boolean(
        bridge.address &&
        (outputAsset === "USDC" || intent?.outputAsset === "USDC"),
      ),
      refetchInterval: 10000,
    },
  });
  const balance = payment.asset === "ETH" ? native.data?.value : usdc.data;
  const input = bridgeAmount(bridge.amount, payment.asset);
  const route =
    bridge.route &&
    bridge.route.sourceChainId === payment.chainId &&
    bridge.route.asset === payment.asset &&
    (bridge.route.outputAsset ?? bridge.route.asset) === destinationAsset &&
    bridge.route.inputAmount === input?.toString()
      ? bridge.route
      : undefined;
  const budget = route
    ? fundingBudget(BigInt(route.minAmountOut), destinationAsset)
    : 0n;
  const estimate = useQuery({
    queryKey: [
      "market-funding",
      "estimate",
      token.factory,
      token.address,
      token.pool,
      route?.quoteId,
      budget.toString(),
    ],
    enabled: Boolean(route && budget > 0n && !gasOnly && marketOpen),
    queryFn: () => {
      const sdk = sdkForMarket(token.factory);
      return tradeVenueForMarket(token) === "pool"
        ? sdk.quotePoolTrade("buy", token.address, token.pool!, budget)
        : sdk.quoteTrade("buy", token.address, budget);
    },
    retry: false,
    staleTime: 10000,
  });
  useEffect(() => {
    if (bridge.pending) return;
    bridge.setSource(payment.chainId);
    bridge.setAsset(payment.asset);
    bridge.setOutputAsset(destinationAsset);
    setReview(false);
    setError("");
  }, [
    payment.chainId,
    payment.asset,
    destinationAsset,
    token.address,
    token.factory,
    bridge.pending?.quoteId,
  ]);
  useEffect(() => {
    if (route?.quoteId) setReview(true);
  }, [route?.quoteId]);
  const sameIntent =
    intent?.market.toLowerCase() === token.address.toLowerCase();
  const delivered =
    sameIntent &&
    bridge.status.data?.status === "COMPLETED" &&
    bridge.receipt.data?.status !== "reverted";
  const matched = sameIntent && bridge.pending?.quoteId === intent?.quoteId;
  const needsGas =
    destinationAsset === "USDC" &&
    riseGas.data !== undefined &&
    riseGas.data.value < NATIVE_GAS_RESERVE;
  const insufficient = Boolean(
    input && balance !== undefined && input > balance,
  );
  const blocked =
    !marketOpen ||
    !bridge.enabled ||
    Boolean(funding.storageError) ||
    Boolean(intent) ||
    Boolean(bridge.pending) ||
    bridge.unsupportedWallet;

  async function start() {
    setError("");
    try {
      await funding.begin(token, gasOnly ? "gas" : "purchase");
      setReview(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Funding could not start.",
      );
    }
  }
  async function continuePurchase() {
    if (!intent || !sameIntent || !delivered || !matched) return;
    setError("");
    try {
      const gas = await riseGas.refetch();
      if (intent.purpose === "gas") {
        await funding.release();
        setGasOnly(false);
        bridge.setAmount("");
        return;
      }
      if (!gas.data || gas.data.value < NATIVE_GAS_RESERVE)
        throw new Error(
          "Add ETH on RISE for network fees before buying. Your funded balance is still in your wallet.",
        );
      const available =
        intent.outputAsset === "ETH"
          ? gas.data.value - NATIVE_GAS_RESERVE
          : (await riseUsdc.refetch()).data;
      if (available === undefined || available < BigInt(intent.budget))
        throw new Error(
          "The funded balance is not available yet. Check your RISE wallet and try again.",
        );
      await switchChainAsync({ chainId: 4153 });
      funding.update({ ...intent, phase: "ready" });
      onContinue(
        formatUnits(
          BigInt(intent.budget),
          intent.outputAsset === "ETH" ? 18 : 6,
        ),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not prepare your purchase.",
      );
    }
  }

  if (bridge.pending || intent)
    return (
      <div className="market-funding-flow">
        <ol className="market-funding-steps" aria-label="Purchase progress">
          <li className={delivered ? "done" : "active"}>
            <span>1</span>
            {intent?.sourceChainId === 4153 ? "Convert funds" : "Bridge funds"}
          </li>
          <li className={intent?.phase === "buying" ? "active" : ""}>
            <span>2</span>Buy {sameIntent ? intent?.symbol : token.symbol}
          </li>
        </ol>
        <div className="market-funding-progress" role="status">
          <span
            className={`market-funding-orbit${delivered ? " arrived" : ""}`}
            aria-hidden="true"
          >
            {delivered ? "✓" : ""}
          </span>
          <strong>
            {intent?.phase === "buying"
              ? "Checking your purchase"
              : (states[bridge.status.data?.status ?? ""] ??
                "Checking your funding transfer")}
          </strong>
          <p>
            {!sameIntent
              ? "A transfer is already saved for this wallet. Open Funding activity to return to it."
              : intent?.phase === "buying"
                ? "Check the purchase transaction before buying again. Nothing will be resubmitted automatically."
                : delivered
                  ? intent?.purpose === "gas"
                    ? "Your ETH is ready for RISE network fees."
                    : "Review a fresh market quote to finish buying. Your funds are in your wallet."
                  : "You can leave this market and return. Your transfer stays tracked."}
          </p>
          {bridge.pending && (
            <small>
              {display(
                bridge.pending.inputAmount,
                bridge.pending.asset ?? "ETH",
              )}{" "}
              {assetSymbol(
                bridge.pending.asset ?? "ETH",
                bridge.pending.sourceChainId,
              )}{" "}
              ·{" "}
              {
                bridgeSources.find(
                  (item) => item.id === bridge.pending?.sourceChainId,
                )?.name
              }{" "}
              to RISE
            </small>
          )}
        </div>
        {bridge.status.isError && (
          <p className="market-funding-note">
            Status is temporarily unavailable. Your transfer has not been
            resubmitted.
          </p>
        )}
        {(error || bridge.error || funding.storageError) && (
          <p role="alert" className="market-funding-error">
            {error || bridge.error || funding.storageError}
          </p>
        )}
        {delivered && matched && intent?.phase !== "buying" && (
          <button
            className="trade-submit buy"
            type="button"
            disabled={switching || (!marketOpen && intent?.purpose !== "gas")}
            onClick={() => void continuePurchase()}
          >
            {switching
              ? "Switching to RISE…"
              : intent?.purpose === "gas"
                ? "Continue purchase"
                : "Review purchase on RISE"}
          </button>
        )}
        {intent?.purchaseHash && (
          <a
            className="market-funding-explorer"
            href={`https://explorer.risechain.com/tx/${intent.purchaseHash}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View purchase transaction
          </a>
        )}
        {bridge.pending?.sourceHash && (
          <a
            className="market-funding-explorer"
            href={`${bridgeSources.find((item) => item.id === bridge.pending?.sourceChainId)?.explorer}/tx/${bridge.pending.sourceHash}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View source transaction
          </a>
        )}
        <button
          className="market-funding-secondary"
          type="button"
          disabled={bridge.status.isFetching}
          onClick={() => void bridge.status.refetch()}
        >
          Check funding status
        </button>
        {(bridge.finished ||
          (!bridge.pending && intent?.phase === "funding")) &&
          intent?.phase !== "buying" && (
            <button
              className="market-funding-secondary"
              type="button"
              onClick={() =>
                void funding
                  .release()
                  .catch((cause: Error) => setError(cause.message))
              }
            >
              Keep funds and close
            </button>
          )}
        {intent?.phase === "buying" && !intent.purchaseHash && (
          <a
            className="market-funding-explorer"
            href={`https://explorer.risechain.com/address/${intent.account}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Check wallet activity
          </a>
        )}
      </div>
    );

  return (
    <div className="market-funding-flow">
      <div className="trade-entry">
        <div className="amount-head">
          <label htmlFor="funding-amount">You pay</label>
          <div className="amount-presets">
            {[25, 50, 100].map((percent) => (
              <button
                key={percent}
                type="button"
                disabled={balance === undefined || bridge.busy}
                onClick={() => {
                  if (balance === undefined) return;
                  const reserve =
                    payment.asset === "ETH"
                      ? route
                        ? BigInt(route.gasFee) * 2n + NATIVE_GAS_RESERVE
                        : NATIVE_GAS_RESERVE * 10n
                      : 0n;
                  const spendable = balance > reserve ? balance - reserve : 0n;
                  bridge.setAmount(
                    formatUnits(
                      (spendable * BigInt(percent)) / 100n,
                      payment.asset === "ETH" ? 18 : 6,
                    ),
                  );
                }}
              >
                {percent === 100 ? "Max" : `${percent}%`}
              </button>
            ))}
          </div>
        </div>
        <div className="amount-shell">
          <input
            id="funding-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={bridge.amount}
            onChange={(event) => bridge.setAmount(event.target.value)}
            disabled={bridge.busy}
          />
          <span className="amount-unit">
            {assetSymbol(payment.asset, payment.chainId)}
          </span>
        </div>
        <div className="market-funding-source-balance">
          {bridge.address
            ? balance === undefined
              ? "Checking balance…"
              : `${display(balance, payment.asset)} ${assetSymbol(payment.asset, payment.chainId)} available on ${network.name}`
            : `Pay from ${network.name}`}
        </div>
      </div>
      <div className="market-funding-preview">
        <span>{gasOnly ? "Receive for network fees" : "You receive"}</span>
        <strong>
          {gasOnly
            ? route
              ? `${display(route.minAmountOut, "ETH")} ETH on RISE`
              : "ETH on RISE"
            : estimate.data !== undefined
              ? `≈ ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(Number(formatUnits(estimate.data, 18)))} ${token.symbol}`
              : `— ${token.symbol}`}
        </strong>
        <small>
          {gasOnly
            ? "This step adds ETH to your wallet before the USDC purchase."
            : "Final token amount is quoted again after funding arrives."}
        </small>
      </div>
      <div className="market-funding-path">
        <span>{network.name}</span>
        <Arrow />
        <span>RISE</span>
        <Arrow />
        <span>{gasOnly ? "Network fees" : token.symbol}</span>
      </div>
      {needsGas && payment.chainId !== 4153 && (
        <div className="market-funding-gas">
          <strong>A little ETH for RISE fees</strong>
          <p>Fund network fees first, then continue your USDC purchase here.</p>
          <button
            type="button"
            onClick={() => {
              setGasOnly(true);
              bridge.setAmount(payment.asset === "USDC" ? "2" : "0.0001");
            }}
          >
            Add ETH for network fees
          </button>
        </div>
      )}
      {gasOnly && (
        <button
          className="market-funding-secondary"
          type="button"
          onClick={() => {
            setGasOnly(false);
            bridge.setAmount("");
          }}
        >
          Back to purchase
        </button>
      )}
      {!marketOpen && (
        <p className="market-funding-note">
          This market is not accepting purchases right now. No funding will be
          submitted.
        </p>
      )}
      {!bridge.config.isPending && !bridge.enabled && (
        <p className="market-funding-note">
          Cross-chain funding is unavailable right now.
        </p>
      )}
      {bridge.unsupportedWallet && (
        <p className="market-funding-note">
          Choose a wallet that supports the payment network to fund this
          purchase.
        </p>
      )}
      {(error || bridge.error || funding.storageError || insufficient) && (
        <p className="market-funding-error" role="alert">
          {error ||
            bridge.error ||
            funding.storageError ||
            `Not enough ${assetSymbol(payment.asset, payment.chainId)} on ${network.name}.`}
        </p>
      )}
      <button
        className="trade-submit buy"
        type="button"
        disabled={
          !ready ||
          Boolean(
            bridge.address &&
            (blocked || !input || insufficient || needsGas || bridge.quoting),
          )
        }
        onClick={() => {
          if (!bridge.address) {
            login();
            return;
          }
          if (route && !bridge.expired) setReview(true);
          else void bridge.quote();
        }}
      >
        {!bridge.address
          ? "Connect wallet to trade"
          : bridge.quoting
            ? "Finding a route…"
            : gasOnly
              ? "Review gas funding"
              : payment.chainId === 4153
                ? `Convert & buy ${token.symbol}`
                : `Bridge & buy ${token.symbol}`}
      </button>
      <div className="market-funding-brand">
        Funding powered by{" "}
        <img
          src="/bungee-wordmark-light.svg"
          className="bridge-brand-light"
          alt="Bungee"
        />
        <img
          src="/bungee-wordmark.svg"
          className="bridge-brand-dark"
          alt="Bungee"
        />
      </div>
      <Dialog.Root
        open={review && Boolean(route)}
        onOpenChange={(open) => {
          if (!bridge.busy) setReview(open);
        }}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="bridge-modal-backdrop" />
          <Dialog.Popup className="bridge-modal market-funding-review">
            <header className="bridge-modal-header">
              <Dialog.Title>
                {gasOnly
                  ? "Review gas funding"
                  : `Review funding for ${token.symbol}`}
              </Dialog.Title>
              <Dialog.Close
                disabled={bridge.busy}
                aria-label="Close funding review"
              >
                ×
              </Dialog.Close>
            </header>
            <Dialog.Description className="bridge-modal-description">
              {gasOnly
                ? "Add ETH for network fees. Your purchase comes next."
                : "Fund your wallet, then confirm a fresh purchase on RISE."}
            </Dialog.Description>
            {route && (
              <>
                <div className="market-funding-review-pay">
                  <small>You pay on {network.name}</small>
                  <strong>
                    {display(route.inputAmount, route.asset)}{" "}
                    {assetSymbol(route.asset, route.sourceChainId)}
                  </strong>
                </div>
                <BridgeRouteSelect
                  route={route}
                  routes={bridge.routes}
                  disabled={bridge.busy || bridge.quoting}
                  onChange={bridge.setSelected}
                />
                <dl className="market-funding-review-details">
                  <div>
                    <dt>Minimum funding on RISE</dt>
                    <dd>
                      {display(route.minAmountOut, destinationAsset)}{" "}
                      {assetSymbol(destinationAsset, 4153)}
                    </dd>
                  </div>
                  {destinationAsset === "ETH" && (
                    <div>
                      <dt>Reserved for RISE fees</dt>
                      <dd>{display(NATIVE_GAS_RESERVE, "ETH")} ETH</dd>
                    </div>
                  )}
                  {!gasOnly && (
                    <div>
                      <dt>Estimated purchase</dt>
                      <dd>
                        {estimate.data !== undefined
                          ? `≈ ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(Number(formatUnits(estimate.data, 18)))}`
                          : "Quoted after delivery"}{" "}
                        {token.symbol}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>Funding fee · included</dt>
                    <dd>
                      {route.fee
                        ? `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(Number(formatUnits(BigInt(route.fee.amount), route.fee.decimals)))} ${route.fee.symbol}`
                        : "No separate fee quoted"}
                    </dd>
                  </div>
                  <div>
                    <dt>Source network fee · est.</dt>
                    <dd>
                      {display(route.gasFee, "ETH")} ETH
                      {route.approval ? " + approval" : ""}
                    </dd>
                  </div>
                  <div>
                    <dt>Arrival estimate</dt>
                    <dd>~{Math.ceil(route.estimatedSeconds)} sec</dd>
                  </div>
                  <div>
                    <dt>Funding slippage</dt>
                    <dd>0.5%</dd>
                  </div>
                  <div>
                    <dt>Quote expires in</dt>
                    <dd>{bridge.secondsLeft} sec</dd>
                  </div>
                </dl>
                <p className="market-funding-note">
                  {gasOnly
                    ? "ETH stays in your connected wallet on RISE."
                    : "The market price can change during funding. Purchase fees, the current price, and the 3% trade slippage limit are reviewed on RISE before you buy. Approvals and wrapping may need additional wallet confirmations."}
                </p>
                {!gasOnly && estimate.isError && (
                  <p role="alert" className="market-funding-error">
                    A current market quote is unavailable. Refresh the quote
                    before funding; nothing has been submitted.
                  </p>
                )}
                {(error || bridge.error) && (
                  <p role="alert" className="market-funding-error">
                    {error || bridge.error}
                  </p>
                )}
                <button
                  className="trade-submit buy"
                  type="button"
                  disabled={
                    blocked ||
                    bridge.busy ||
                    bridge.expired ||
                    needsGas ||
                    budget <= 0n ||
                    (!gasOnly && estimate.data === undefined)
                  }
                  onClick={() => void start()}
                >
                  {bridge.busy
                    ? bridge.busyStep
                    : bridge.expired
                      ? "Quote expired"
                      : gasOnly
                        ? "Confirm gas funding"
                        : "Confirm funding"}
                </button>
                <button
                  className="market-funding-secondary"
                  type="button"
                  disabled={bridge.busy || bridge.quoting}
                  onClick={() => void bridge.quote()}
                >
                  Refresh quote
                </button>
              </>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

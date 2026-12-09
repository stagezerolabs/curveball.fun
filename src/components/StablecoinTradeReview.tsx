import { Dialog } from "@base-ui/react/dialog";
import { formatEther, formatUnits } from "viem";
import type { StablecoinBuyQuote } from "../sdk/stablecoinBuy";
import type { StablecoinStepFlow } from "../sdk/stablecoinSteps";
import type { TradePhase } from "../sdk/sdk";
import { formatTradeAmount } from "../lib/format.js";

function TradeArrow() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 8h10m-4-4 4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function StablecoinTradeReview({
  open,
  onOpenChange,
  quote,
  flow,
  symbol,
  atomic,
  pending,
  phase,
  error,
  complete,
  message,
  batchPending,
  onConfirm,
  onRefresh,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quote: StablecoinBuyQuote | null;
  flow: StablecoinStepFlow | null;
  symbol: string;
  atomic: boolean;
  pending: boolean;
  phase: TradePhase | null;
  error: string;
  complete: boolean;
  message: string;
  batchPending: boolean;
  onConfirm: () => void;
  onRefresh: () => void;
  onCancel: () => void;
}) {
  const swapped = complete || Boolean(flow && "receivedWeth" in flow);
  const firstActive = pending && !swapped && Boolean(flow);
  const secondActive = pending && swapped;
  const receivedWeth =
    flow && "receivedWeth" in flow ? flow.receivedWeth : quote?.quotedWeth;
  const swapRate = quote
    ? Number(formatEther(quote.quotedWeth)) /
      Number(formatUnits(quote.amountIn, 6))
    : 0;
  const curveRate = quote
    ? Number(formatEther(quote.quotedTokens)) /
      Number(formatEther(quote.wethBudget))
    : 0;
  const phaseText =
    flow?.stage === "approve-stable"
      ? phase === "approveConfirming"
        ? "Waiting for USDC.e approval…"
        : "Approve USDC.e in your wallet"
      : flow?.stage === "approve-weth"
        ? phase === "approveConfirming"
          ? "Waiting for WETH approval…"
          : "Approve WETH in your wallet"
        : flow?.stage === "swap"
          ? phase === "tradeWallet"
            ? "Confirm swap in your wallet"
            : "Waiting for the swap to confirm…"
          : flow?.stage === "buy"
            ? phase === "tradeWallet"
              ? "Confirm purchase in your wallet"
              : "Waiting for the purchase to confirm…"
            : phase === "tradeWallet"
              ? "Confirm the trade in your wallet"
              : "Waiting for confirmation…";
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="trade-payment-backdrop" />
        <Dialog.Popup className="trade-payment-modal stablecoin-trade-review">
          <Dialog.Title>
            {complete ? "Purchase complete" : "Review purchase"}
          </Dialog.Title>
          <Dialog.Description>
            {complete
              ? message
              : atomic && !flow
                ? "Review both steps, then confirm the trade in your wallet."
                : "Review the rates, then confirm each step in your wallet."}
          </Dialog.Description>
          {quote && (
            <>
              <ol className="trade-review-steps">
                <li
                  data-status={
                    swapped ? "complete" : firstActive ? "active" : "waiting"
                  }
                >
                  <span className="trade-review-number">
                    {swapped ? "✓" : "1"}
                  </span>
                  <div>
                    <strong>Swap USDC.e to WETH</strong>
                    <div className="trade-review-amounts">
                      <span>{formatUnits(quote.amountIn, 6)} USDC.e</span>
                      <TradeArrow />
                      <span>
                        {formatTradeAmount(
                          Number(formatEther(receivedWeth ?? 0n)),
                        )}{" "}
                        WETH
                      </span>
                    </div>
                    <small>
                      1 USDC.e ≈ {formatTradeAmount(swapRate)} WETH · Icarus
                    </small>
                    {swapped ? (
                      <small className="trade-review-status">
                        Swap confirmed
                      </small>
                    ) : (
                      firstActive && (
                        <small className="trade-review-status">
                          {phaseText}
                        </small>
                      )
                    )}
                  </div>
                </li>
                <li
                  data-status={
                    complete ? "complete" : secondActive ? "active" : "waiting"
                  }
                >
                  <span className="trade-review-number">
                    {complete ? "✓" : "2"}
                  </span>
                  <div>
                    <strong>Buy {symbol}</strong>
                    <div className="trade-review-amounts">
                      <span>
                        Up to{" "}
                        {formatTradeAmount(
                          Number(formatEther(quote.wethBudget)),
                        )}{" "}
                        WETH
                      </span>
                      <TradeArrow />
                      <span>
                        {formatTradeAmount(
                          Number(formatEther(quote.quotedTokens)),
                        )}{" "}
                        {symbol}
                      </span>
                    </div>
                    <small>
                      1 WETH ≈ {formatTradeAmount(curveRate)} {symbol} · Curve
                    </small>
                    {complete ? (
                      <small className="trade-review-status">
                        Purchase confirmed
                      </small>
                    ) : (
                      secondActive && (
                        <small className="trade-review-status">
                          {phaseText}
                        </small>
                      )
                    )}
                  </div>
                </li>
              </ol>
              <div className="trade-review-totals">
                <div>
                  <span>Minimum received</span>
                  <strong>
                    {formatTradeAmount(
                      Number(formatEther(quote.minimumTokens)),
                    )}{" "}
                    {symbol}
                  </strong>
                </div>
                <div>
                  <span>WETH left in wallet (est.)</span>
                  <strong>
                    {formatTradeAmount(
                      Number(formatEther(quote.quotedWethRemainder)),
                    )}
                  </strong>
                </div>
              </div>
            </>
          )}
          {!complete && (
            <p className="trade-review-note">
              {swapped
                ? "The swap is complete. Continuing uses its WETH without swapping USDC.e again."
                : atomic && !flow
                  ? "Your wallet combines both steps in one transaction."
                  : "These are separate transactions. If the purchase stops after the swap, the WETH stays in your wallet."}
            </p>
          )}
          {error && !complete && (
            <p className="trade-review-error" role="alert">
              {error}
            </p>
          )}
          {pending && !flow && (
            <p className="trade-review-status" role="status">
              {phaseText}
            </p>
          )}
          <div className="trade-payment-modal-actions">
            {flow && !pending && !flow.pendingHash && (
              <button
                type="button"
                className="trade-payment-modal-cancel"
                onClick={onCancel}
              >
                {swapped ? "Keep WETH" : "Cancel purchase"}
              </button>
            )}
            {!pending && !complete && !flow?.pendingHash && !batchPending && (
              <button
                type="button"
                className="trade-payment-modal-cancel"
                onClick={onRefresh}
              >
                Refresh rates
              </button>
            )}
            <Dialog.Close
              disabled={pending}
              className="trade-payment-modal-cancel"
            >
              {complete ? "Done" : "Close"}
            </Dialog.Close>
            {!complete && (
              <button
                type="button"
                className="trade-payment-modal-primary"
                disabled={pending || !quote}
                onClick={onConfirm}
              >
                {pending
                  ? "In progress…"
                  : flow?.pendingHash || batchPending
                    ? "Check transaction"
                    : swapped
                      ? "Continue purchase"
                      : "Confirm trade"}
              </button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

import { Dialog } from "@base-ui/react/dialog";
import type { RefObject } from "react";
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
  returnFocusRef,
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
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef: RefObject<HTMLButtonElement>;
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
  onCancel: () => void;
}) {
  const swapped = complete || Boolean(flow && "receivedWeth" in flow);
  const firstActive = pending && !swapped && Boolean(flow);
  const secondActive = pending && swapped;
  const receivedWeth =
    flow && "receivedWeth" in flow ? flow.receivedWeth : quote?.quotedWeth;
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
        <Dialog.Popup
          className="trade-payment-modal stablecoin-trade-review"
          finalFocus={returnFocusRef}
        >
          <header className="trade-review-header">
            <Dialog.Title>
              {complete ? "Purchase complete" : "Review purchase"}
            </Dialog.Title>
            <Dialog.Close
              className="trade-review-close"
              aria-label="Close review"
              disabled={pending}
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
          <div
            className="trade-review-body"
            role="region"
            aria-label="Purchase details"
            tabIndex={0}
          >
            <Dialog.Description
              className={complete ? undefined : "visually-hidden"}
            >
              {complete
                ? message
                : atomic && !flow
                  ? "Review both steps, then confirm the trade in your wallet."
                  : "Review the rates, then confirm each step in your wallet."}
            </Dialog.Description>
            {quote && (
              <>
                <ol className="trade-review-progress" aria-label="Purchase progress">
                  <li
                    data-status={swapped ? "complete" : "active"}
                    data-current={!swapped}
                    aria-current={!swapped ? "step" : undefined}
                  >
                    <span className="trade-review-number" aria-hidden="true">
                      {swapped && !complete ? "✓" : "1"}
                    </span>
                    <strong>Swap</strong>
                    <span className="trade-review-venue">Icarus</span>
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
                    <span className="trade-review-progress-status">
                      {swapped ? "Completed" : firstActive ? phaseText : pending ? "In progress" : "Ready"}
                    </span>
                  </li>
                  <li
                    data-status={complete ? "complete" : swapped ? "active" : "waiting"}
                    data-current={swapped}
                    aria-current={swapped && !complete ? "step" : undefined}
                  >
                    <span className="trade-review-number" aria-hidden="true">
                      {complete ? "✓" : "2"}
                    </span>
                    <strong>Buy {symbol}</strong>
                    <span className="trade-review-venue">
                      {quote.venue === "pool" ? "Icarus" : "Curve"}
                    </span>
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
                    <span className="trade-review-progress-status">
                      {complete ? "Completed" : secondActive ? phaseText : swapped ? "Ready" : "Waiting"}
                    </span>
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
                </div>
              </>
            )}
            {!complete &&
              (swapped ||
                (!atomic && !flow) ||
                (quote &&
                  quote.quotedWethRemainder * 100n > quote.quotedWeth)) && (
                <p className="trade-review-note">
                  {swapped
                    ? "Swap confirmed. Continue with the WETH received."
                    : quote && quote.quotedWethRemainder * 100n > quote.quotedWeth
                      ? `About ${formatTradeAmount(Number(formatEther(quote.quotedWethRemainder)))} WETH will stay in your wallet.`
                      : "Swap and buy confirm separately."}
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
          </div>
          <footer className="trade-review-footer">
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
              {complete && (
                <Dialog.Close className="trade-payment-modal-primary">
                  Done
                </Dialog.Close>
              )}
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
            <div className="trade-powered-by trade-review-attribution">
              <span>Powered by</span>
              <a
                href="https://icarus.finance/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Visit Icarus Finance (opens in a new tab)"
              >
                <span className="trade-powered-mark" aria-hidden="true">
                  <img src="/icarus-mark.svg" alt="" />
                </span>
                <strong>Icarus</strong>
              </a>
            </div>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

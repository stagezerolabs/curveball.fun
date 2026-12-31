import { useEffect, useRef, useState } from "react";
import { InlineArrow } from "./ArrowIcon";
import { Dialog } from "@base-ui/react/dialog";
import { useWalletAuth } from "../lib/useWalletAuth";
import type { MouseEvent, ReactNode } from "react";
import { formatEther, formatUnits, parseAbi, type Hex } from "viem";
import { getAccount } from "@wagmi/core";
import { useBalance, useReadContract } from "wagmi";
import { curveLaunchpadAbi, erc20Abi } from "../sdk/contracts";
import {
  activeChainId,
  activeSwapAdapterAddress,
  usdcSwapAdapterAddress,
  launchpadAddress,
  wagmiConfig,
} from "../lib/web3";
import { factoryForToken, isUsdcFactory } from "../lib/marketFactories";
import {
  poolTradeAvailability,
  selectTradeState,
  tradeQuoteKey,
  tradeVenueForMarket,
} from "../lib/marketState";
import { useStore } from "../app/useStore.js";
import { formatPercent, formatTradeAmount } from "../lib/format.js";
import { getBuyFundingState, TradeFundingStatus } from "./TradeFundingStatus";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";
import { useMarketFunding } from "../bridge/MarketFundingProvider";
import { isUserRejection } from "../bridge/execution";
import {
  isMarketFundingIntent,
  marketFundingKey,
} from "../bridge/marketFunding";
import { MarketPaymentSelect, type MarketPayment } from "./MarketPaymentSelect";
import { MarketFundingBuy } from "./MarketFundingBuy";
import type { Address } from "viem";
import type { Token } from "../types";
import { tradeButtonLabel } from "../lib/tradeProgress";
import { formatUsd, useEthUsdRate } from "./UsdAmount";
import { parsePaymentAmount, stablecoinBuySdk } from "../lib/stablecoinTrading";
import { useStablecoinQuote } from "../lib/useStablecoinQuote";
import { useQueryClient } from "@tanstack/react-query";
import { routeHref } from "../app/routeTree";
import { StablecoinTradeReview } from "./StablecoinTradeReview";
import type { StablecoinBuyQuote } from "../sdk/stablecoinBuy";
import {
  PaymentCurrencySelect,
  type PaymentCurrency,
} from "./PaymentCurrencySelect";

const SLIPPAGE_BPS = 300; // useStore sends minOut at 97% of the quote.
const PRESETS = [25, 50, 100];
const icarusFactoryAbi = parseAbi([
  "function isPaused() view returns (bool)",
  "function getFee(address pool, bool stable) view returns (uint256)",
]);

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: string;
}) {
  return (
    <div className="trade-row">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  );
}

function UsdHint({ weth }: { weth: number }) {
  const usdPerEth = useEthUsdRate();
  if (usdPerEth == null) return null;
  const usd = weth * usdPerEth;
  return (
    <small className="trade-usd">
      ≈ {usd > 0 && usd < 0.01 ? "<$0.01" : formatUsd(usd)}
    </small>
  );
}

function TokenAmount({ value, symbol }: { value: number; symbol: string }) {
  return (
    <span className="trade-amount" title={`${value} ${symbol}`}>
      {formatTradeAmount(value)} <span>{symbol}</span>
    </span>
  );
}

export function TradePanel({
  token,
  address,
}: {
  token: Token;
  address?: Address;
}) {
  const {
    amount,
    setAmount,
    side,
    setSide,
    trade,
    isPending,
    tradeProgress,
    quotePreview,
    quoteContext,
    quoteError,
    quoting,
    fetchQuote,
    buyWithStablecoin,
    checkStablecoinBuy,
    pendingStablecoinBuy,
    stablecoinStepFlow,
    buyWithStablecoinSteps,
    refreshStablecoinSteps,
    cancelStablecoinSteps,
    actionError,
    tradeMessage,
    setActionError,
  } = useStore();
  const [payment, setPayment] = useState<PaymentCurrency>("weth");
  const [fundingPayment, setFundingPayment] = useState<MarketPayment | null>(
    null,
  );
  const funding = useMarketFunding();
  const [fundingOpen, setFundingOpen] = useState(false);
  const [fundingNoticeOpen, setFundingNoticeOpen] = useState(false);
  const restoredFunding = useRef("");
  const [tradeReviewOpen, setTradeReviewOpen] = useState(false);
  const reviewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [reviewQuote, setReviewQuote] = useState<StablecoinBuyQuote | null>(
    null,
  );
  const [reviewComplete, setReviewComplete] = useState(false);
  const queryClient = useQueryClient();
  const { ready: walletReady, authenticated, login } = useWalletAuth();
  const marketFactory = launchpadAddress
    ? factoryForToken(token.factory)
    : undefined;
  const usesUsdc = isUsdcFactory(token.factory);
  const quoteDecimals = usesUsdc ? 6 : 18;
  const venue = tradeVenueForMarket(token);
  const poolMode = venue === "pool";
  const graduatedVenue = venue !== "curve";
  const stablecoinAvailable =
    !usesUsdc &&
    Boolean(stablecoinBuySdk) &&
    (venue === "curve" ||
      (venue === "pool" && Boolean(activeSwapAdapterAddress)));
  const selectedPayment: MarketPayment = fundingPayment ?? {
    chainId: 4153,
    asset: usesUsdc ? "USDC" : "ETH",
  };
  const sameFunding =
    funding.intent?.market.toLowerCase() === token.address.toLowerCase() &&
    funding.intent?.factory.toLowerCase() === marketFactory?.toLowerCase();
  const fundedPurchase =
    side === "buy" && sameFunding && funding.intent?.phase === "ready";
  const completedPurchase =
    side === "buy" && sameFunding && funding.intent?.phase === "completed";
  const fundingMode =
    activeChainId === 4153 &&
    side === "buy" &&
    !fundedPurchase &&
    !completedPurchase &&
    (selectedPayment.chainId !== 4153 ||
      (usesUsdc && selectedPayment.asset === "ETH") ||
      (sameFunding &&
        (funding.intent?.phase === "funding" ||
          funding.intent?.phase === "buying")));
  useEffect(() => {
    setFundingOpen(fundingMode);
  }, [fundingMode, token.address]);
  useEffect(() => {
    setFundingNoticeOpen(Boolean(fundedPurchase || completedPurchase));
  }, [fundedPurchase, completedPurchase]);
  const fundingLocked =
    side === "buy" &&
    Boolean(
      funding.storageError ||
      funding.bridge.busy ||
      (funding.intent && !fundedPurchase) ||
      (!funding.intent && funding.bridge.pending),
    );
  useEffect(() => {
    funding.setSourceSelectionActive(fundingMode);
    return () => funding.setSourceSelectionActive(false);
  }, [fundingMode, funding.setSourceSelectionActive]);
  useEffect(() => {
    if (
      !fundedPurchase ||
      !funding.intent ||
      restoredFunding.current === funding.intent.quoteId
    )
      return;
    restoredFunding.current = funding.intent.quoteId;
    setFundingPayment({ chainId: 4153, asset: funding.intent.outputAsset });
    setPayment("weth");
    setAmount(
      formatUnits(
        BigInt(funding.intent.budget),
        funding.intent.outputAsset === "ETH" ? 18 : 6,
      ),
    );
  }, [fundedPurchase, funding.intent?.quoteId, setAmount]);
  const stablecoinSelected =
    stablecoinAvailable && side === "buy" && payment === "usdc";
  const stable = useStablecoinQuote({
    token: token.address,
    amount,
    venue: poolMode ? "pool" : "curve",
    enabled:
      stablecoinSelected &&
      stablecoinAvailable &&
      !isPending &&
      !pendingStablecoinBuy,
  });
  const paymentDecimals = stablecoinSelected
    ? (stablecoinBuySdk?.route.decimals ?? 6)
    : side === "buy"
      ? quoteDecimals
      : 18;

  useEffect(() => {
    if (side === "sell") setPayment("weth");
    else if (selectedPayment.chainId === 4153)
      setPayment(
        selectedPayment.asset === "USDC" && !usesUsdc ? "usdc" : "weth",
      );
  }, [side, selectedPayment.chainId, selectedPayment.asset, usesUsdc]);
  const { data: antiSnipeBps } = useReadContract({
    address: marketFactory,
    abi: curveLaunchpadAbi,
    functionName: "antiSnipeTaxBps",
    args: [token.address],
    chainId: activeChainId,
    query: {
      enabled: venue === "curve" && Boolean(marketFactory),
      refetchInterval: 1_000,
    },
  });
  const { data: walletCapacity } = useReadContract({
    address: marketFactory,
    abi: curveLaunchpadAbi,
    functionName: "remainingWalletCapacity",
    args: address ? [token.address, address] : undefined,
    chainId: activeChainId,
    query: {
      enabled: venue === "curve" && Boolean(marketFactory && address),
      refetchInterval: 10_000,
    },
  });
  const { data: paused } = useReadContract({
    address: marketFactory,
    abi: curveLaunchpadAbi,
    functionName: "paused",
    chainId: activeChainId,
    query: { enabled: Boolean(marketFactory), refetchInterval: 30_000 },
  });
  const { data: quoteToken } = useReadContract({
    address: marketFactory,
    abi: curveLaunchpadAbi,
    functionName: "quoteToken",
    chainId: activeChainId,
    query: { enabled: Boolean(marketFactory) },
  });
  const { data: icarusFactory } = useReadContract({
    address: marketFactory,
    abi: curveLaunchpadAbi,
    functionName: "icarusFactory",
    chainId: activeChainId,
    query: { enabled: venue !== "curve" && Boolean(marketFactory) },
  });
  const { data: poolPaused, isError: poolPauseError } = useReadContract({
    address: icarusFactory,
    abi: icarusFactoryAbi,
    functionName: "isPaused",
    chainId: activeChainId,
    query: {
      enabled: poolMode && Boolean(icarusFactory),
      refetchInterval: 15_000,
    },
  });
  const { data: poolFeeBps } = useReadContract({
    address: icarusFactory,
    abi: icarusFactoryAbi,
    functionName: "getFee",
    args: token.pool ? [token.pool, false] : undefined,
    chainId: activeChainId,
    query: {
      enabled: poolMode && Boolean(icarusFactory && token.pool),
      refetchInterval: 30_000,
    },
  });
  const { state, canBuy, canSell, sellAborts } = selectTradeState({
    ...token,
    paused: paused === true,
    nowSeconds: Math.floor(Date.now() / 1_000),
  });
  const poolAvailability = poolTradeAvailability({
    venue,
    paused: poolPauseError ? undefined : poolPaused,
    adapter: usesUsdc ? usdcSwapAdapterAddress : activeSwapAdapterAddress,
  });
  const poolQuoteReady =
    poolMode &&
    quotePreview !== null &&
    !quoting &&
    quoteContext === tradeQuoteKey(token, side, amount);
  const canBuyNow = graduatedVenue
    ? poolAvailability === "open" &&
      (stablecoinSelected ? Boolean(stable.quote) : poolQuoteReady)
    : canBuy && walletCapacity !== 0n;
  const canSellNow = graduatedVenue
    ? poolAvailability === "open" && poolQuoteReady
    : canSell;

  const quoteSymbol = token.quoteSymbol ?? "WETH";
  const payingWith =
    side === "buy"
      ? stablecoinSelected
        ? "USDC.e"
        : quoteSymbol === "WETH"
          ? "ETH"
          : quoteSymbol
      : token.symbol;
  const receiving = side === "buy" ? token.symbol : quoteSymbol;

  // Buying spends the quote token, selling spends the token itself.
  const balanceOf =
    side === "buy"
      ? stablecoinSelected
        ? stablecoinBuySdk?.route.asset
        : quoteToken
      : token.address;
  const { data: assetBalance } = useReadContract({
    address: balanceOf ?? undefined,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: activeChainId,
    query: { enabled: Boolean(balanceOf && address), refetchInterval: 15_000 }, // indexer-backed app: 5s RPC polling is churn, not freshness
  });
  const { data: nativeBalance } = useBalance({
    address,
    chainId: activeChainId,
  });

  useEffect(() => {
    if (stablecoinSelected) return;
    const timeout = setTimeout(() => fetchQuote(token), 300);
    const refresh = poolMode
      ? setInterval(() => fetchQuote(token), 15_000)
      : venue === "curve" &&
          side === "buy" &&
          antiSnipeBps !== undefined &&
          antiSnipeBps > 0n
        ? setInterval(() => fetchQuote(token), 1_000)
        : undefined;
    return () => {
      clearTimeout(timeout);
      if (refresh !== undefined) clearInterval(refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    amount,
    side,
    token.address,
    token.pool,
    venue,
    antiSnipeBps,
    stablecoinSelected,
  ]);

  const visibleQuote = stablecoinSelected
    ? (stable.quote?.quotedTokens ?? null)
    : graduatedVenue && !poolQuoteReady
      ? null
      : quotePreview;
  const quoteFailed =
    !stablecoinSelected && quoteError === tradeQuoteKey(token, side, amount);
  const received =
    visibleQuote !== null
      ? Number(formatUnits(visibleQuote, side === "sell" ? quoteDecimals : 18))
      : null;
  const atLeast = stablecoinSelected
    ? stable.quote
      ? Number(formatEther(stable.quote.minimumTokens))
      : null
    : received === null
      ? null
      : received * (1 - SLIPPAGE_BPS / 10_000);

  // Compare the execution rate with the current curve rate to show order impact.
  const input = Number(amount);
  let inputWei = 0n;
  try {
    inputWei = stablecoinSelected
      ? stable.amountIn
      : parsePaymentAmount(amount || "0", paymentDecimals);
  } catch {
    /* Invalid input remains disabled. */
  }
  const buyFunding =
    side === "buy" && !stablecoinSelected && !usesUsdc
      ? getBuyFundingState(amount, assetBalance, nativeBalance?.value)
      : null;
  const walletPresetBalance =
    side === "buy" &&
    !stablecoinSelected &&
    !usesUsdc &&
    assetBalance !== undefined &&
    nativeBalance
      ? assetBalance +
        (nativeBalance.value > NATIVE_GAS_RESERVE
          ? nativeBalance.value - NATIVE_GAS_RESERVE
          : 0n)
      : assetBalance;
  const presetBalance =
    fundedPurchase && funding.intent && walletPresetBalance !== undefined
      ? walletPresetBalance < BigInt(funding.intent.budget)
        ? walletPresetBalance
        : BigInt(funding.intent.budget)
      : walletPresetBalance;
  const executionRate =
    received && input > 0
      ? side === "buy"
        ? (stablecoinSelected
            ? Number(formatEther(stable.quote?.quotedWethSpent ?? 0n))
            : input) / received
        : received / input
      : null;
  const tradeImpact =
    !graduatedVenue && executionRate && token.price
      ? Math.abs(executionRate / token.price - 1) * 100
      : null;

  function applyPreset(percent: number) {
    if (presetBalance === undefined) return;
    const portion = (presetBalance * BigInt(percent)) / 100n;
    setAmount(formatUnits(portion, paymentDecimals));
  }

  async function openReview(
    quote: StablecoinBuyQuote,
    trigger: HTMLButtonElement,
  ) {
    reviewTriggerRef.current = trigger;
    setActionError("");
    if (stablecoinStepFlow && !stablecoinStepFlow.pendingHash) {
      await refreshStablecoinSteps(token);
      quote = useStore.getState().stablecoinStepFlow?.quote ?? quote;
    }
    setReviewQuote(quote);
    setReviewComplete(false);
    setTradeReviewOpen(true);
  }
  async function submitTrade(event: MouseEvent<HTMLButtonElement>) {
    if (fundedPurchase && funding.intent) {
      const original = funding.intent;
      let purchasePromptOpened = false;
      let purchaseHash: Hex | null = null;
      try {
        if (!navigator.locks)
          throw new Error(
            "Use a browser with Web Locks support to finish this purchase.",
          );
        await navigator.locks.request(
          `curveball:bridge:${original.account.toLowerCase()}`,
          { ifAvailable: true },
          async (lock) => {
            if (!lock)
              throw new Error("A confirmation is already open in another tab.");
            const current: unknown = JSON.parse(
              localStorage.getItem(marketFundingKey(original.account)) ||
                "null",
            );
            if (
              !isMarketFundingIntent(current) ||
              current.quoteId !== original.quoteId ||
              current.phase !== "ready"
            )
              throw new Error(
                "This purchase changed in another tab. Check its status first.",
              );
            if (
              getAccount(wagmiConfig).address?.toLowerCase() !==
              original.account.toLowerCase()
            )
              throw new Error(
                "Reconnect the wallet used to fund this purchase.",
              );
            if (inputWei <= 0n || inputWei > BigInt(original.budget))
              throw new Error(
                "Keep this purchase within the reviewed funding budget.",
              );
            await trade("buy", token, {
              requireDisplayedQuote: true,
              onProgress: (phase: string, hash?: Hex) => {
                if (phase === "tradeWallet") {
                  funding.update({ ...original, phase: "buying" });
                  purchasePromptOpened = true;
                }
                if (phase === "tradeConfirming" && hash) {
                  purchaseHash = hash;
                  funding.update({
                    ...original,
                    phase: "buying",
                    purchaseHash: hash,
                  });
                }
              },
              onConfirmed: (result: { hash: Hex }) =>
                funding.update({
                  ...original,
                  phase: "completed",
                  purchaseHash: result.hash,
                }),
              onError: (cause: unknown) => {
                if (!purchasePromptOpened || isUserRejection(cause))
                  funding.update({
                    ...original,
                    phase: "ready",
                    purchaseHash: null,
                  });
                else
                  funding.update({
                    ...original,
                    phase: "buying",
                    purchaseHash,
                  });
              },
            });
          },
        );
      } catch (cause) {
        setActionError(
          cause instanceof Error
            ? cause.message
            : "Could not confirm your purchase.",
        );
      }
      return;
    }
    if (stablecoinSelected) {
      const quote = stablecoinStepFlow?.quote ?? stable.quote;
      if (quote) await openReview(quote, event.currentTarget);
    } else await trade(side, token);
  }
  async function confirmReview() {
    const quote = stablecoinStepFlow?.quote ?? reviewQuote;
    if (!quote) return;
    if (pendingStablecoinBuy) {
      await checkStablecoinBuy(token);
      if (
        !useStore.getState().pendingStablecoinBuy &&
        !useStore.getState().actionError
      )
        setReviewComplete(true);
    } else {
      const completed =
        stablecoinStepFlow || !stable.atomicSupported
          ? await buyWithStablecoinSteps(token, quote)
          : await buyWithStablecoin(token, quote);
      if (completed) {
        setReviewQuote(completed.quote);
        setReviewComplete(true);
      }
    }
    void queryClient.invalidateQueries({ queryKey: ["readContract"] });
    void queryClient.invalidateQueries({ queryKey: ["balance"] });
    void queryClient.invalidateQueries({ queryKey: ["stablecoin-buy-quote"] });
  }

  const paymentPicker = (
    <MarketPaymentSelect
      value={selectedPayment}
      address={address}
      disabled={
        isPending ||
        funding.bridge.busy ||
        Boolean(funding.intent || funding.bridge.pending)
      }
      localUsdcAvailable={usesUsdc || stablecoinAvailable}
      onChange={(next) => {
        setFundingPayment(next);
        setFundingOpen(next.chainId !== 4153 || (usesUsdc && next.asset === "ETH"));
        setAmount("0");
        funding.bridge.setAmount("");
        setPayment(next.asset === "USDC" && !usesUsdc ? "usdc" : "weth");
      }}
    />
  );

  return (
    <section className="trade-panel" aria-label="Trade">
      <div className="side-toggle" role="group" aria-label="Buy or sell">
        <button
          type="button"
          className={side === "buy" ? "active buy" : ""}
          aria-pressed={side === "buy"}
          disabled={isPending || funding.bridge.busy}
          onClick={() => setSide("buy")}
        >
          Buy
        </button>
        <button
          type="button"
          className={side === "sell" ? "active sell" : ""}
          aria-pressed={side === "sell"}
          disabled={isPending || funding.bridge.busy}
          onClick={() => setSide("sell")}
        >
          Sell
        </button>
      </div>

      {fundingMode ? (
        <div className="market-funding-entry">
          <div className="trade-entry">
            <div className="amount-head"><label htmlFor="funding-entry-amount">You pay</label></div>
            <div className="amount-shell">
              <input id="funding-entry-amount" inputMode="decimal" autoComplete="off" placeholder="0" value={funding.bridge.amount} disabled={funding.bridge.busy || Boolean(funding.intent || funding.bridge.pending)} onChange={(event) => funding.bridge.setAmount(event.target.value)} />
              {paymentPicker}
            </div>
          </div>
          <Dialog.Root open={fundingOpen} onOpenChange={(open) => { if (!funding.bridge.busy) setFundingOpen(open); }}>
            <Dialog.Trigger className="trade-submit buy">{funding.intent || funding.bridge.pending ? "View transfer" : "Continue"}</Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Backdrop className="bridge-modal-backdrop" />
              <Dialog.Popup className="bridge-modal market-funding-dialog">
                <header className="bridge-modal-header">
                  <Dialog.Title>{funding.intent || funding.bridge.pending ? "Transfer status" : "Fund your buy"}</Dialog.Title>
                  <Dialog.Close disabled={funding.bridge.busy} aria-label="Close funding">×</Dialog.Close>
                </header>
                <Dialog.Description className="bridge-modal-description">{selectedPayment.chainId === 4153 ? "Convert to your market’s payment asset." : "Bridge to RISE, then confirm your buy."}</Dialog.Description>
                <MarketFundingBuy
                  token={token}
                  payment={selectedPayment}
                  outputAsset={usesUsdc ? "USDC" : "ETH"}
                  marketOpen={
                    graduatedVenue
                      ? poolAvailability === "open"
                      : canBuy && walletCapacity !== 0n
                  }
                  onContinue={(value) => {
                    setFundingOpen(false);
                    setFundingPayment({
                      chainId: 4153,
                      asset: usesUsdc ? "USDC" : "ETH",
                    });
                    setPayment("weth");
                    setAmount(value);
                  }}
                />

              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      ) : (
        <>
          {(fundedPurchase || completedPurchase) && (
            <Dialog.Root open={fundingNoticeOpen} onOpenChange={setFundingNoticeOpen}>
              <Dialog.Trigger className="market-funding-status-trigger">{completedPurchase ? "View purchase" : "Funds ready on RISE"} <InlineArrow /></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Backdrop className="bridge-modal-backdrop" />
                <Dialog.Popup className="bridge-modal">
                  <header className="bridge-modal-header">
                    <Dialog.Title>{completedPurchase ? "Purchase complete" : "Funds ready"}</Dialog.Title>
                    <Dialog.Close aria-label="Close purchase status">×</Dialog.Close>
                  </header>
                  <Dialog.Description className="bridge-modal-description">{completedPurchase ? "Your tokens are in your wallet." : "Review the latest quote, then confirm your buy."}</Dialog.Description>
                  {funding.intent?.purchaseHash && <a className="market-funding-explorer" href={`https://explorer.risechain.com/tx/${funding.intent.purchaseHash}`} target="_blank" rel="noopener noreferrer">View transaction</a>}
                  {!completedPurchase && <Dialog.Close className="trade-submit buy">Review buy</Dialog.Close>}
                  <button type="button" className="market-funding-secondary" disabled={isPending} onClick={() => void funding.release().then(() => setFundingNoticeOpen(false)).catch((cause: Error) => setActionError(cause.message))}>{completedPurchase ? "Done" : "Keep funds without buying"}</button>
                </Dialog.Popup>
              </Dialog.Portal>
            </Dialog.Root>
          )}
          {side === "buy" && fundingLocked && !completedPurchase && (
            <p className="market-funding-note">
              Resolve your saved funding activity before starting another
              purchase.
            </p>
          )}
          {fundedPurchase &&
            funding.intent &&
            inputWei > BigInt(funding.intent.budget) && (
              <p className="market-funding-note">
                This purchase is limited to your reviewed funding budget. Choose
                a smaller amount, or keep the funds to start a new purchase.
              </p>
            )}
          {stablecoinSelected &&
            (stable.error ||
              (assetBalance !== undefined &&
                stable.amountIn > assetBalance)) && (
              <div className="stablecoin-payment-details">
                {stable.error && (
                  <p className="trade-hint" role="status">
                    {stable.error}
                  </p>
                )}
                {assetBalance !== undefined &&
                  stable.amountIn > assetBalance && (
                    <p className="trade-hint warn" role="alert">
                      Not enough USDC.e for this buy.
                    </p>
                  )}
              </div>
            )}

          {stablecoinStepFlow && (
            <div className="stablecoin-pending" role="status">
              <p>
                {"receivedWeth" in stablecoinStepFlow
                  ? "Your USDC.e swap is complete. Continue the purchase with the WETH received."
                  : "A USDC.e purchase is in progress."}
              </p>
              {stablecoinStepFlow.quote.token.toLowerCase() ===
              token.address.toLowerCase() ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={(event) =>
                    openReview(stablecoinStepFlow.quote, event.currentTarget)
                  }
                >
                  Continue purchase
                </button>
              ) : (
                <a
                  href={routeHref("market", {
                    address: stablecoinStepFlow.quote.token,
                  })}
                >
                  View purchase in progress
                </a>
              )}
            </div>
          )}

          {pendingStablecoinBuy && (
            <div className="stablecoin-pending" role="status">
              <p>
                A USDC.e buy was submitted. Check its status before buying
                again.
              </p>
              <span>
                Batch: <code>{pendingStablecoinBuy.batchId}</code>
              </span>
              {pendingStablecoinBuy.token.toLowerCase() ===
              token.address.toLowerCase() ? (
                <button
                  type="button"
                  disabled={
                    isPending ||
                    address?.toLowerCase() !==
                      pendingStablecoinBuy.account.toLowerCase()
                  }
                  onClick={async () => {
                    await checkStablecoinBuy(token);
                    void queryClient.invalidateQueries({
                      queryKey: ["readContract"],
                    });
                  }}
                >
                  Check buy status
                </button>
              ) : (
                <a
                  href={routeHref("market", {
                    address: pendingStablecoinBuy.token,
                  })}
                >
                  View pending buy
                </a>
              )}
              {address?.toLowerCase() !==
                pendingStablecoinBuy.account.toLowerCase() && (
                <p>
                  Reconnect {pendingStablecoinBuy.account} to check this buy.
                </p>
              )}
            </div>
          )}

          {poolAvailability === "pool-pending" && (
            <p className="notice" role="status">
              Graduation is complete. Waiting for the Icarus pool address before
              trading opens.
            </p>
          )}
          {poolAvailability === "adapter-unavailable" && (
            <p className="notice" role="status">
              Icarus trading is not configured here yet. The pool can be viewed
              in Icarus.
            </p>
          )}
          {poolAvailability === "paused" && (
            <p className="notice" role="status">
              Icarus has paused basic-pool swaps. Trading will resume when the
              pool is unpaused.
            </p>
          )}
          {poolAvailability === "checking" && (
            <p className="notice" role="status">
              {poolPauseError
                ? "Could not verify Icarus swap availability."
                : "Checking Icarus swap availability…"}
            </p>
          )}
          {state === "ready" && (
            <p className="notice" role="status">
              Bonding is complete. Trading pauses while the pool is seeded; this
              market moves to its pool once graduation is confirmed.
            </p>
          )}
          {sellAborts && (
            <p className="notice" role="status">
              Graduation is overdue. Selling is open again: your sale also
              aborts the stuck graduation, and the market graduates on its next
              sellout.
            </p>
          )}
          {state === "aborted" && (
            <p className="notice" role="status">
              Graduation was aborted after its timeout. Trading continues, and
              the market graduates on its next sellout.
            </p>
          )}
          {venue === "curve" &&
            paused === true &&
            side === "buy" &&
            state !== "ready" && (
              <p className="notice" role="status">
                Buying is paused by the guardian. Selling stays open.
              </p>
            )}

          <div className="trade-entry">
            <div className="amount-head">
              <label htmlFor="trade-amount">You pay</label>
              <div className="amount-presets">
                {PRESETS.map((percent) => (
                  <button
                    key={percent}
                    type="button"
                    disabled={isPending || presetBalance === undefined}
                    onClick={() => applyPreset(percent)}
                  >
                    {percent === 100 ? "Max" : `${percent}%`}
                  </button>
                ))}
              </div>
            </div>

            <div className="amount-shell">
              <input
                id="trade-amount"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                autoComplete="off"
                disabled={isPending}
                placeholder="0"
                value={amount === "0" ? "" : amount}
                style={{
                  fontSize:
                    amount.length > 16
                      ? "18px"
                      : amount.length > 12
                        ? "22px"
                        : amount.length > 9
                          ? "26px"
                          : undefined,
                }}
                onChange={(event) => setAmount(event.target.value)}
              />
              {side === "buy" && activeChainId === 4153 ? paymentPicker : side === "buy" &&
              activeChainId !== 4153 &&
              (stablecoinAvailable || stablecoinSelected) ? (
                <PaymentCurrencySelect
                  value={payment}
                  quoteSymbol={quoteSymbol}
                  disabled={isPending}
                  stablecoinAvailable={stablecoinAvailable}
                  onChange={(next) => {
                    setAmount("0");
                    setPayment(next);
                  }}
                />
              ) : (
                <span className="amount-unit">{payingWith}</span>
              )}
            </div>
            {side === "buy" &&
              !stablecoinSelected &&
              quoteSymbol === "WETH" &&
              Number.isFinite(input) &&
              input > 0 && <UsdHint weth={input} />}
          </div>

          {side === "buy" && !stablecoinSelected && !usesUsdc && (
            <TradeFundingStatus
              amount={amount}
              wethBalance={assetBalance}
              nativeBalance={nativeBalance?.value}
              onFund={
                activeChainId === 4153
                  ? () => {
                      setFundingPayment({ chainId: 8453, asset: "ETH" });
                      setFundingOpen(true);
                      setAmount("0");
                    }
                  : undefined
              }
            />
          )}
          <div className="trade-summary" aria-live="polite">
            <Row
              label="You receive"
              value={
                (stablecoinSelected ? stable.loading : quoting) ? (
                  "…"
                ) : received === null ? (
                  "—"
                ) : (
                  <>
                    <TokenAmount value={received} symbol={receiving} />
                    {side === "sell" && !usesUsdc && (
                      <UsdHint weth={received} />
                    )}
                  </>
                )
              }
            />
            <Row
              label="At least"
              value={
                atLeast === null ? (
                  "—"
                ) : (
                  <TokenAmount value={atLeast} symbol={receiving} />
                )
              }
            />
            <Row label="Slippage limit" value={`${SLIPPAGE_BPS / 100}%`} />
            {stablecoinSelected && (
              <Row
                label="WETH left (est.)"
                value={
                  stable.quote ? (
                    <TokenAmount
                      value={Number(
                        formatEther(stable.quote.quotedWethRemainder),
                      )}
                      symbol="WETH"
                    />
                  ) : (
                    "—"
                  )
                }
              />
            )}
            <Row
              label={graduatedVenue ? "Pool fee" : "Curve fee + creator tax"}
              value={
                graduatedVenue
                  ? poolFeeBps === undefined
                    ? "—"
                    : `${(Number(poolFeeBps) / 100).toFixed(2)}%`
                  : token.feeBps == null
                    ? "—"
                    : `${((token.feeBps + (token.creatorTaxBps ?? 0)) / 100).toFixed(2)}%`
              }
            />
            {!graduatedVenue && (
              <Row
                label="Trade impact"
                value={tradeImpact === null ? "—" : formatPercent(tradeImpact)}
                tone={
                  tradeImpact !== null && tradeImpact > 5 ? "warn" : undefined
                }
              />
            )}
          </div>

          {quoteFailed && (
            <div className="trade-quote-error" role="alert">
              <p>
                Could not get a quote. Check your connection or try a different
                amount.
              </p>
              <button
                type="button"
                disabled={isPending || quoting}
                onClick={() => {
                  void queryClient.invalidateQueries({
                    queryKey: ["readContract"],
                  });
                  void queryClient.invalidateQueries({ queryKey: ["balance"] });
                  void fetchQuote(token);
                }}
              >
                Retry quote
              </button>
            </div>
          )}

          {address ? (
            <button
              type="button"
              className={`trade-submit ${tradeProgress?.side ?? side}${tradeProgress ? " processing" : ""}`}
              aria-busy={Boolean(tradeProgress)}
              disabled={
                isPending ||
                funding.bridge.busy ||
                fundingLocked ||
                (fundedPurchase &&
                  (visibleQuote === null ||
                    quoting ||
                    quoteContext !== tradeQuoteKey(token, side, amount))) ||
                (fundedPurchase &&
                  funding.intent !== null &&
                  inputWei > BigInt(funding.intent.budget)) ||
                inputWei <= 0n ||
                buyFunding?.canFund === false ||
                (usesUsdc &&
                  (assetBalance === undefined || inputWei > assetBalance)) ||
                (stablecoinSelected &&
                  (!stablecoinAvailable ||
                    !stable.quote ||
                    assetBalance === undefined ||
                    stable.amountIn > assetBalance ||
                    Boolean(pendingStablecoinBuy) ||
                    Boolean(stablecoinStepFlow))) ||
                (side === "buy" ? !canBuyNow : !canSellNow)
              }
              onClick={submitTrade}
            >
              <span aria-live="polite" aria-atomic="true">
                {tradeProgress
                  ? tradeButtonLabel(tradeProgress.side, tradeProgress.phase)
                  : fundedPurchase
                    ? `Confirm buy ${token.symbol}`
                    : stablecoinSelected
                      ? stable.walletStatus === "wrong-network"
                        ? "Switch to RISE mainnet"
                        : stable.walletStatus === "checking"
                          ? "Checking wallet…"
                          : stable.loading
                            ? "Getting USDC.e quote…"
                            : "Buy with USDC.e"
                      : tradeButtonLabel(side, null)}
              </span>
            </button>
          ) : authenticated ? (
            // Wait until the connected wallet address is available.
            <button
              className={`trade-submit ${side}`}
              type="button"
              disabled
              aria-busy="true"
            >
              Connecting session…
            </button>
          ) : (
            <button
              className={`trade-submit ${side}`}
              type="button"
              disabled={!walletReady}
              onClick={login}
            >
              Connect wallet to trade
            </button>
          )}
        </>
      )}
      <StablecoinTradeReview
        open={tradeReviewOpen}
        onOpenChange={setTradeReviewOpen}
        returnFocusRef={reviewTriggerRef}
        quote={stablecoinStepFlow?.quote ?? reviewQuote}
        flow={stablecoinStepFlow}
        symbol={token.symbol}
        atomic={stable.atomicSupported}
        pending={isPending}
        phase={tradeProgress?.phase ?? null}
        error={actionError}
        complete={reviewComplete}
        message={tradeMessage}
        batchPending={Boolean(pendingStablecoinBuy)}
        onConfirm={confirmReview}
        onCancel={() => {
          cancelStablecoinSteps();
          setTradeReviewOpen(false);
        }}
      />
      {graduatedVenue && (
        <div className="trade-powered-by">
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
      )}
    </section>
  );
}

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getPublicClient } from "@wagmi/core";
import { activeChainId, wagmiConfig } from "../lib/web3";
import { useBridge } from "./useBridge";
import { readTransfer } from "./storage";
import {
  clearMarketFunding,
  fundingBudget,
  isMarketFundingIntent,
  marketFundingEvent,
  marketFundingKey,
  writeMarketFunding,
  type MarketFundingIntent,
} from "./marketFunding";
import { factoryForToken, isUsdcFactory } from "../lib/marketFactories";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";
import type { Token } from "../types";

function useMarketFundingService() {
  const bridge = useBridge({ destinationChainId: 4153 });
  const queryClient = useQueryClient();
  const [sourceSelectionActive, setSourceSelectionActive] = useState(false);
  const raw = useSyncExternalStore(
    (notify) => {
      window.addEventListener("storage", notify);
      window.addEventListener(marketFundingEvent, notify);
      return () => {
        window.removeEventListener("storage", notify);
        window.removeEventListener(marketFundingEvent, notify);
      };
    },
    () => {
      try {
        return activeChainId === 4153 && bridge.address
          ? localStorage.getItem(marketFundingKey(bridge.address))
          : null;
      } catch {
        return "storage-unavailable";
      }
    },
    () => null,
  );
  let intent: MarketFundingIntent | null = null;
  let storageError = "";
  if (raw) {
    try {
      const value: unknown = JSON.parse(raw);
      if (
        !isMarketFundingIntent(value) ||
        value.account.toLowerCase() !== bridge.address?.toLowerCase()
      )
        throw new Error();
      intent = value;
    } catch {
      storageError =
        "Saved purchase details could not be read. Check wallet activity before starting another purchase.";
    }
  }
  const purchaseReceipt = useQuery({
    queryKey: ["market-funding", "purchase", intent?.purchaseHash],
    enabled: intent?.phase === "buying" && Boolean(intent.purchaseHash),
    queryFn: async () => {
      const client = getPublicClient(wagmiConfig, { chainId: 4153 });
      if (!client || !intent?.purchaseHash)
        throw new Error("Purchase hash is not known yet.");
      return client.getTransactionReceipt({ hash: intent.purchaseHash });
    },
    retry: false,
    refetchInterval: (query) => (query.state.data ? false : 5000),
  });
  useEffect(() => {
    if (intent?.phase !== "buying" || !purchaseReceipt.data) return;
    try {
      writeMarketFunding({
        ...intent,
        phase:
          purchaseReceipt.data.status === "success" ? "completed" : "ready",
        purchaseHash:
          purchaseReceipt.data.status === "success"
            ? intent.purchaseHash
            : null,
      });
    } catch {
      /* Keep the persisted purchase blocked if storage is unavailable. */
    }
  }, [intent?.phase, intent?.purchaseHash, purchaseReceipt.data]);
  useEffect(() => {
    if (intent?.phase !== "completed") return;
    void queryClient.invalidateQueries({ queryKey: ["balance"] });
    void queryClient.invalidateQueries({ queryKey: ["readContract"] });
  }, [intent?.phase, intent?.quoteId, queryClient]);

  async function begin(token: Token, purpose: "purchase" | "gas" = "purchase") {
    if (storageError) throw new Error(storageError);
    if (intent)
      throw new Error(
        "Finish the current funding operation before starting another.",
      );
    const route = bridge.route;
    if (!route || !bridge.address)
      throw new Error("Request a current funding quote.");
    const outputAsset = route.outputAsset ?? route.asset;
    if (
      purpose === "purchase" &&
      outputAsset !== (isUsdcFactory(token.factory) ? "USDC" : "ETH")
    )
      throw new Error(
        "The funding quote does not match this market's payment asset.",
      );
    const budget = fundingBudget(BigInt(route.minAmountOut), outputAsset);
    if (budget <= 0n)
      throw new Error(
        "Increase the funding amount to leave enough ETH for RISE fees.",
      );
    if (outputAsset === "USDC") {
      const client = getPublicClient(wagmiConfig, { chainId: 4153 });
      if (!client) throw new Error("RISE is unavailable.");
      const nativeBalance = await client.getBalance({
        address: bridge.address,
      });
      const sourceSpend =
        route.sourceChainId === 4153 && route.asset === "ETH"
          ? BigInt(route.inputAmount) + BigInt(route.gasFee) * 2n
          : 0n;
      if (nativeBalance < NATIVE_GAS_RESERVE + sourceSpend)
        throw new Error(
          "Add ETH for RISE network fees before funding a USDC purchase.",
        );
    }
    try {
      await bridge.submit((selected) =>
        writeMarketFunding({
          version: 1,
          chainId: 4153,
          account: selected.address,
          market: token.address,
          factory: factoryForToken(token.factory),
          symbol: token.symbol,
          ...(token.slug ? { slug: token.slug } : {}),
          quoteId: selected.quoteId,
          sourceChainId: selected.sourceChainId,
          asset: selected.asset,
          outputAsset,
          inputAmount: selected.inputAmount,
          budget: budget.toString(),
          phase: "funding",
          purpose,
          purchaseHash: null,
        }),
      );
    } finally {
      if (!readTransfer(bridge.address)) clearMarketFunding(bridge.address);
    }
  }

  async function release() {
    if (bridge.busy || intent?.phase === "buying")
      throw new Error("Check the pending transaction before continuing.");
    if (bridge.pending && !bridge.finished)
      throw new Error("The funding transfer is still unresolved.");
    await bridge.dismiss();
    if (bridge.address && !readTransfer(bridge.address))
      clearMarketFunding(bridge.address);
  }

  return {
    bridge,
    intent,
    storageError,
    begin,
    release,
    update: writeMarketFunding,
    purchaseReceipt,
    sourceSelectionActive,
    setSourceSelectionActive,
  };
}

const FundingContext = createContext<ReturnType<
  typeof useMarketFundingService
> | null>(null);
export function MarketFundingProvider({ children }: { children: ReactNode }) {
  const value = useMarketFundingService();
  return (
    <FundingContext.Provider value={value}>{children}</FundingContext.Provider>
  );
}
export function useMarketFunding() {
  const context = useContext(FundingContext);
  if (!context) throw new Error("Market funding provider is missing.");
  return context;
}

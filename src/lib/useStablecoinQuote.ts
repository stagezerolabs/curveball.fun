import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useCapabilities } from "wagmi";
import type { Address } from "viem";
import { activeChainId } from "./web3";
import { supportsAtomicBuy } from "../sdk/stablecoinBuy";
import { readableError } from "./errors";
import { parsePaymentAmount, stablecoinBuySdk } from "./stablecoinTrading";

export function useStablecoinQuote({
  token,
  amount,
  enabled,
}: {
  token: Address;
  amount: string;
  enabled: boolean;
}) {
  const { address, chainId, connector } = useAccount();
  const [debouncedAmount, setDebouncedAmount] = useState(amount);
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedAmount(amount), 300);
    return () => clearTimeout(timeout);
  }, [amount]);
  const capabilities = useCapabilities({
    account: address,
    chainId: activeChainId,
    connector,
    query: {
      enabled: enabled && Boolean(address),
      retry: false,
      staleTime: 30_000,
    },
  });
  const atomicSupported = supportsAtomicBuy(capabilities.data?.atomic?.status);
  let amountIn = 0n;
  let amountError = "";
  try {
    amountIn = parsePaymentAmount(
      amount || "0",
      stablecoinBuySdk?.route.decimals ?? 6,
    );
  } catch (error) {
    if (error instanceof Error) amountError = error.message;
  }
  const quote = useQuery({
    queryKey: [
      "stablecoin-buy-quote",
      activeChainId,
      address,
      connector?.uid,
      token,
      amount,
    ],
    queryFn: async () => {
      if (!stablecoinBuySdk)
        throw new Error("Stablecoin buys are unavailable on this network.");
      const result = await stablecoinBuySdk.quoteBuy({ token, amountIn });
      if (result.account.toLowerCase() !== address?.toLowerCase())
        throw new Error("Your wallet changed. Refresh the quote.");
      return result;
    },
    enabled:
      enabled &&
      Boolean(address) &&
      chainId === activeChainId &&
      atomicSupported &&
      amountIn > 0n &&
      debouncedAmount === amount,
    retry: false,
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
  const currentQuote =
    enabled &&
    chainId === activeChainId &&
    atomicSupported &&
    !quote.isFetching &&
    !quote.isError &&
    !amountError &&
    quote.data?.amountIn === amountIn &&
    quote.data.account.toLowerCase() === address?.toLowerCase() &&
    quote.data.deadline > BigInt(Math.floor(Date.now() / 1000))
      ? quote.data
      : null;
  const walletMessage = !address
    ? "Connect a wallet to get a USDC.e quote."
    : chainId !== activeChainId
      ? "Switch your wallet to RISE mainnet."
      : capabilities.isPending
        ? "Checking wallet support…"
        : !atomicSupported
          ? "USDC.e buys require a wallet with atomic batch support. Choose WETH to use this wallet."
          : capabilities.data?.atomic?.status === "ready"
            ? "Your wallet will ask to enable atomic batching before this purchase."
            : "";
  return {
    quote: currentQuote,
    amountIn,
    atomicSupported,
    loading: quote.isFetching || (amountIn > 0n && debouncedAmount !== amount),
    error:
      amountError ||
      (quote.error ? readableError(quote.error) : "") ||
      walletMessage,
  };
}

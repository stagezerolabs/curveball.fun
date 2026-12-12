import { useReadContract, useReadContracts } from "wagmi";
import { curveLaunchpadAbi, icarusPoolAbi } from "../sdk/contracts";
import type { Token } from "../types";
import { activeChainId, launchpadAddress } from "./web3";
import { getMarketDisplayStatus } from "./marketState";
import { poolPriceWeth } from "./poolPrice";

export function useGraduatedPoolPrice(token: Token | null | undefined) {
  const enabled = Boolean(
    token && getMarketDisplayStatus(token).kind === "graduated" && token.pool,
  );
  const { data: quoteToken } = useReadContract({
    address: token?.factory ?? launchpadAddress ?? undefined,
    abi: curveLaunchpadAbi,
    functionName: "quoteToken",
    chainId: activeChainId,
    query: { enabled },
  });
  const { data } = useReadContracts({
    contracts: [
      {
        address: token?.pool ?? undefined,
        abi: icarusPoolAbi,
        functionName: "token0",
        chainId: activeChainId,
      },
      {
        address: token?.pool ?? undefined,
        abi: icarusPoolAbi,
        functionName: "token1",
        chainId: activeChainId,
      },
      {
        address: token?.pool ?? undefined,
        abi: icarusPoolAbi,
        functionName: "getReserves",
        chainId: activeChainId,
      },
    ],
    query: { enabled, staleTime: 10_000, refetchInterval: 15_000 },
  });
  if (!enabled || !token) return null;
  return poolPriceWeth({
    marketToken: token.address,
    quoteToken,
    quoteDecimals: token.quoteDecimals,
    token0: data?.[0].result,
    token1: data?.[1].result,
    reserves: data?.[2].result,
  });
}

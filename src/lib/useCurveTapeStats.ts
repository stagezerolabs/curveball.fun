import { useQuery } from "@tanstack/react-query";
import { formatEther, getAddress, zeroAddress } from "viem";
import { useReadContract } from "wagmi";
import mainnetCurveActivation from "../../deployments/4153/curve-activation-schedule.json";
import {
  curveLaunchpadAbi,
  curveFeeEscrowAbi,
  curveBuybackTreasuryAbi,
} from "../sdk/contracts";
import { launchpadAddress } from "./web3";
import type { CurveTapeDisplay } from "../components/MarketTape";
import { formatCompactUsd, useEthUsdRate } from "../components/UsdAmount";
import { activeChainId } from "./web3";
import { fetchMarket, fetchMarketTapeStats, type MarketTapeStats } from "../markets/api";
import { socialApiBaseUrl } from "../social/api";

const mainnetCurveToken = getAddress(mainnetCurveActivation.curveToken);

function formatTokenAmount(wei: string) {
  const amount = Number(formatEther(BigInt(wei)));
  if (!Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("en-US", {
    notation: amount >= 1_000 ? "compact" : "standard",
    maximumFractionDigits: amount >= 1_000 ? 1 : 2,
  }).format(amount);
}

function displayStats(
  stats: MarketTapeStats,
  usdPerEth: number | null,
  marketCap: number | null | undefined,
): CurveTapeDisplay {
  return {
    marketCap:
      usdPerEth == null || marketCap == null
        ? "—"
        : formatCompactUsd(marketCap * usdPerEth),
    volume24h:
      usdPerEth === null
        ? "—"
        : formatCompactUsd(
            Number(formatEther(BigInt(stats.volume24hWei))) * usdPerEth,
          ),
    burnedTotal: formatTokenAmount(stats.burnedTotalWei),
  };
}

export function useCurveTapeStats() {
  const usdPerEth = useEthUsdRate();
  const useTreasuryToken = activeChainId !== 4153;
  const { data: escrow } = useReadContract({
    address: launchpadAddress ?? undefined,
    abi: curveLaunchpadAbi,
    functionName: "escrow",
    chainId: activeChainId,
    query: { enabled: useTreasuryToken && Boolean(launchpadAddress) },
  });
  const { data: treasury } = useReadContract({
    address: escrow,
    abi: curveFeeEscrowAbi,
    functionName: "buybackTreasury",
    chainId: activeChainId,
    query: { enabled: useTreasuryToken && Boolean(escrow) },
  });
  const { data: treasuryToken } = useReadContract({
    address: treasury,
    abi: curveBuybackTreasuryAbi,
    functionName: "curveToken",
    chainId: activeChainId,
    query: { enabled: useTreasuryToken && Boolean(treasury) },
  });
  const token = useTreasuryToken ? treasuryToken : mainnetCurveToken;
  const query = useQuery({
    queryKey: ["market-tape", activeChainId, token],
    queryFn: ({ signal }) => fetchMarketTapeStats(token ?? zeroAddress, signal),
    enabled: Boolean(token && token !== zeroAddress && socialApiBaseUrl),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const marketQuery = useQuery({
    queryKey: ["curve-tape-market", activeChainId, token],
    queryFn: ({ signal }) => fetchMarket(token ?? zeroAddress, signal),
    enabled: Boolean(token && token !== zeroAddress && socialApiBaseUrl),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  return query.data
    ? displayStats(query.data, usdPerEth, marketQuery.data?.marketCap)
    : undefined;
}

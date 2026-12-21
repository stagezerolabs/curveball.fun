import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Token } from "../types";
import { socialApiBaseUrl } from "../social/api";
import {
  loadMarketPreviewStats,
  type MarketPreviewStatsClient,
} from "./marketPreviewStats";
import { activeDeploymentBlock } from "./web3";

// Indexed statistics arrive with the token valuation. Only the RPC fallback
// needs a separate query; refreshKey stays out of that query key.
export function useMarketPreviewStats(
  client: MarketPreviewStatsClient | undefined,
  tokens: readonly Token[],
  _refreshKey: number,
  options: { refetchInterval?: number | false; staleTime?: number } = {},
) {
  // Keep fallback statistics visible while market prices refresh.
  const tokenSignature = useMemo(
    () =>
      tokens
        .map((token) => `${token.address}:${token.factory ?? ""}`)
        .join("|"),
    [tokens],
  );

  const backendEnabled = Boolean(socialApiBaseUrl);
  const indexedStats = useMemo(() => Object.fromEntries(
    tokens.filter((token) => token.previewStats).map((token) => [token.address.toLowerCase(), token.previewStats!]),
  ), [tokens]);
  const query = useQuery({
    queryKey: [
      "markets",
      "preview-stats",
      tokenSignature,
      backendEnabled ? "backend" : "rpc",
    ],
    queryFn: () =>
      loadMarketPreviewStats(client!, tokens, activeDeploymentBlock),
    enabled: !backendEnabled && tokens.length > 0 && Boolean(client),
    staleTime: options.staleTime ?? 30_000,
    refetchInterval: options.refetchInterval ?? 60_000,
    retry: 1,
    placeholderData: (previous) => previous,
  });
  return backendEnabled ? indexedStats : query.data ?? {};
}

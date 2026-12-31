import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { socialApiBaseUrl } from "../social/config";

export type RisexMarket = {
  id: string;
  symbol: string;
  name: string;
  referencePrice: string | null;
  lastPrice?: string | null;
  priceChange24h?: string | null;
  price?: string | null;
  priceKind?: "live" | "reference" | "unavailable";
  sourceAt?: string | null;
  receivedAt?: string | null;
  maxLeverage: string;
  active: boolean;
  unlocked: boolean;
  postOnly: boolean;
  reduceOnly: boolean;
};
export type RisexCatalog = {
  source: "RISEx";
  environment: "mainnet";
  priceKind: "reference";
  observedAt: string | null;
  stale: boolean;
  lastError: string | null;
  markets: RisexMarket[];
};
export function eligibleStrategyMarket(market: RisexMarket | undefined) {
  return Boolean(market && market.active && market.unlocked && !market.postOnly && !market.reduceOnly && Number.isFinite(Number(market.maxLeverage)) && Number(market.maxLeverage) >= 2);
}
export function useRisexMarkets(enabled: boolean) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  const query = useQuery<RisexCatalog>({
    queryKey: ["risex", "markets"],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${socialApiBaseUrl}/v1/strategy/markets?refresh=1`, { signal });
      if (!response.ok) throw new Error("RISEx prices unavailable");
      const data = await response.json();
      if (data.source !== "RISEx" || data.environment !== "mainnet" || data.priceKind !== "reference" || !Array.isArray(data.markets)) throw new Error("Invalid RISEx catalog");
      return data;
    },
    staleTime: 5000,
    refetchInterval: 5000,
    retry: 1,
  });
  const data = useMemo(() => query.data ? {
    ...query.data,
    markets: query.data.markets.map((market) => {
      const age = market.sourceAt ? clock - new Date(market.sourceAt).getTime() : Infinity;
      return market.priceKind === "live" && (query.isError || age > 30_000 || age < -10_000)
        ? { ...market, price: market.referencePrice, priceKind: market.referencePrice ? "reference" as const : "unavailable" as const }
        : market;
    }),
  } : undefined, [query.data, query.isError, clock]);
  return { ...query, data };
}
export function referencePrice(value: string | null | undefined) {
  if (!value || !Number.isFinite(Number(value)) || Number(value) <= 0) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Number(value) < 1 ? 6 : 2 }).format(Number(value));
}

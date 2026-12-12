import { formatEther, formatUnits, isAddress, isHash } from "viem";
import { socialApiBaseUrl } from "../social/config";

export type AnalyticsToken = {
  address: string;
  name: string;
  symbol: string;
  slug: string;
  createdAt: string;
  state: string;
  graduated: boolean;
  imageUrl: string | null;
  quoteSymbol: "WETH" | "USDC.e";
  volumeWei: string;
  volume24hWei: string;
  volumeUsdcMicros: string;
  volume24hUsdcMicros: string;
  trades: number;
  change24hBps: number | null;
};
export type AnalyticsDay = {
  day: string;
  volumeWei: string;
  volumeUsdcMicros: string;
  trades: number;
  launches: number;
};
export type AnalyticsBuyback = {
  id: string;
  transactionHash: string;
  spentWethWei: string;
  burnedCurveWei: string;
};
export type PlatformAnalytics = {
  asOf: string;
  indexedAt: string | null;
  includesUsdc: boolean;
  totals: {
    tokens: number;
    graduated: number;
    creators: number;
    volumeWei: string;
    curveVolumeWei: string;
    poolVolumeWei: string;
    volume24hWei: string;
    previousVolume24hWei: string;
    creatorFeesWei: string;
    volumeUsdcMicros: string;
    curveVolumeUsdcMicros: string;
    poolVolumeUsdcMicros: string;
    volume24hUsdcMicros: string;
    previousVolume24hUsdcMicros: string;
    creatorFeesUsdcMicros: string;
    trades: number;
    trades24h: number;
    buys24h: number;
    sells24h: number;
    activeTokens24h: number;
    launches24h: number;
  };
  daily: AnalyticsDay[];
  tokens: AnalyticsToken[];
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid analytics response.");
  return Object.fromEntries(Object.entries(value));
}
function string(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid analytics text.");
  return value;
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid analytics count.");
  return value;
}
function atomicAmount(value: unknown): string {
  const text = string(value);
  if (!/^\d+$/.test(text)) throw new Error("Invalid analytics amount.");
  return text;
}
function date(value: unknown): string {
  const text = string(value);
  if (!Number.isFinite(Date.parse(text)))
    throw new Error("Invalid analytics date.");
  return text;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Invalid analytics list.");
  return value;
}
function parseBuyback(item: unknown): AnalyticsBuyback {
  const execution = record(item);
  const transactionHash = string(execution.transactionHash);
  if (!isHash(transactionHash)) throw new Error("Invalid buyback transaction.");
  return {
    id: string(execution.id),
    transactionHash,
    spentWethWei: atomicAmount(execution.spentWethWei),
    burnedCurveWei: atomicAmount(execution.burnedCurveWei),
  };
}
export function parsePlatformAnalytics(value: unknown): PlatformAnalytics {
  const data = record(value);
  const t = record(data.totals);
  return {
    asOf: date(data.asOf),
    indexedAt: data.indexedAt === null ? null : date(data.indexedAt),
    includesUsdc: data.includesUsdc === true,
    totals: {
      tokens: count(t.tokens),
      graduated: count(t.graduated),
      creators: count(t.creators),
      volumeWei: atomicAmount(t.volumeWei),
      curveVolumeWei: atomicAmount(t.curveVolumeWei),
      poolVolumeWei: atomicAmount(t.poolVolumeWei),
      volume24hWei: atomicAmount(t.volume24hWei),
      previousVolume24hWei: atomicAmount(t.previousVolume24hWei),
      creatorFeesWei: atomicAmount(t.creatorFeesWei),
      volumeUsdcMicros: atomicAmount(t.volumeUsdcMicros ?? "0"),
      curveVolumeUsdcMicros: atomicAmount(t.curveVolumeUsdcMicros ?? "0"),
      poolVolumeUsdcMicros: atomicAmount(t.poolVolumeUsdcMicros ?? "0"),
      volume24hUsdcMicros: atomicAmount(t.volume24hUsdcMicros ?? "0"),
      previousVolume24hUsdcMicros: atomicAmount(t.previousVolume24hUsdcMicros ?? "0"),
      creatorFeesUsdcMicros: atomicAmount(t.creatorFeesUsdcMicros ?? "0"),
      trades: count(t.trades),
      trades24h: count(t.trades24h),
      buys24h: count(t.buys24h),
      sells24h: count(t.sells24h),
      activeTokens24h: count(t.activeTokens24h),
      launches24h: count(t.launches24h),
    },
    daily: array(data.daily).map((item) => {
      const d = record(item);
      return {
        day: date(d.day),
        volumeWei: atomicAmount(d.volumeWei),
        volumeUsdcMicros: atomicAmount(d.volumeUsdcMicros ?? "0"),
        trades: count(d.trades),
        launches: count(d.launches),
      };
    }),
    tokens: array(data.tokens).map((item) => {
      const t = record(item);
      const address = string(t.address);
      const quoteSymbol = t.quoteSymbol ?? "WETH";
      if (
        !isAddress(address) ||
        (quoteSymbol !== "WETH" && quoteSymbol !== "USDC.e") ||
        typeof t.graduated !== "boolean" ||
        !(
          t.change24hBps === null ||
          (typeof t.change24hBps === "number" &&
            Number.isFinite(t.change24hBps))
        )
      ) {
        throw new Error("Invalid analytics token.");
      }
      return {
        address,
        name: string(t.name),
        symbol: string(t.symbol),
        slug: string(t.slug),
        createdAt: date(t.createdAt),
        state: string(t.state),
        graduated: t.graduated,
        imageUrl: t.imageUrl === null ? null : string(t.imageUrl),
        quoteSymbol,
        volumeWei: atomicAmount(t.volumeWei),
        volume24hWei: atomicAmount(t.volume24hWei),
        volumeUsdcMicros: atomicAmount(t.volumeUsdcMicros ?? "0"),
        volume24hUsdcMicros: atomicAmount(t.volume24hUsdcMicros ?? "0"),
        trades: count(t.trades),
        change24hBps: t.change24hBps,
      };
    }),
  };
}
export async function fetchPlatformAnalytics(signal?: AbortSignal) {
  if (!socialApiBaseUrl) throw new Error("The indexer is not configured.");
  const response = await fetch(`${socialApiBaseUrl}/v1/protocol/analytics`, {
    signal,
    credentials: "include",
  });
  if (!response.ok) throw new Error("Could not load platform analytics.");
  return parsePlatformAnalytics(await response.json());
}
export async function fetchProtocolBuybacks(cursor: string | null, signal?: AbortSignal) {
  if (!socialApiBaseUrl) throw new Error("The indexer is not configured.");
  const params = cursor ? `?${new URLSearchParams({ cursor })}` : "";
  const url = `${socialApiBaseUrl}/v1/protocol/buybacks${params}`;
  const response = await fetch(url, { signal, credentials: "include" });
  if (!response.ok) throw new Error("Could not load buybacks.");
  const data = record(await response.json());
  return {
    items: array(data.items).map(parseBuyback),
    nextCursor: data.nextCursor === null ? null : string(data.nextCursor),
  };
}
export function eth(wei: string) {
  return Number(formatEther(BigInt(wei)));
}
function usdc(micros: string) {
  return Number(formatUnits(BigInt(micros), 6));
}
export function usdValue(wei: string, micros: string, ethUsd: number) {
  return eth(wei) * ethUsd + usdc(micros);
}
export function volumeChange(current: number, previous: number): number | null {
  return previous ? (current / previous - 1) * 100 : null;
}
export function analyticsTimeline(
  data: Pick<PlatformAnalytics, "daily" | "asOf">,
  value: (wei: string, micros: string) => number = eth,
) {
  const byDate = new Map(data.daily.map((day) => [day.day, day]));
  const end = Date.parse(data.asOf.slice(0, 10));
  const start = Math.min(
    end - 6 * 86_400_000,
    ...data.daily.map((day) => Date.parse(day.day)),
  );
  const points = [];
  let cumulativeVolume = 0;
  let cumulativeLaunches = 0;
  for (let time = start; time <= end; time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    const row = byDate.get(day);
    const volume = row ? value(row.volumeWei, row.volumeUsdcMicros) : 0;
    cumulativeVolume += volume;
    cumulativeLaunches += row?.launches ?? 0;
    points.push({
      day,
      volume,
      cumulativeVolume,
      launches: row?.launches ?? 0,
      cumulativeLaunches,
      trades: row?.trades ?? 0,
    });
  }
  return points;
}

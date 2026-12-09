import { formatEther, isAddress } from "viem";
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
  volumeWei: string;
  volume24hWei: string;
  trades: number;
  change24hBps: number | null;
};
export type AnalyticsDay = {
  day: string;
  volumeWei: string;
  trades: number;
  launches: number;
};
export type PlatformAnalytics = {
  asOf: string;
  indexedAt: string | null;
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
function wei(value: unknown): string {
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
export function parsePlatformAnalytics(value: unknown): PlatformAnalytics {
  const data = record(value);
  const t = record(data.totals);
  return {
    asOf: date(data.asOf),
    indexedAt: data.indexedAt === null ? null : date(data.indexedAt),
    totals: {
      tokens: count(t.tokens),
      graduated: count(t.graduated),
      creators: count(t.creators),
      volumeWei: wei(t.volumeWei),
      curveVolumeWei: wei(t.curveVolumeWei),
      poolVolumeWei: wei(t.poolVolumeWei),
      volume24hWei: wei(t.volume24hWei),
      previousVolume24hWei: wei(t.previousVolume24hWei),
      creatorFeesWei: wei(t.creatorFeesWei),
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
        volumeWei: wei(d.volumeWei),
        trades: count(d.trades),
        launches: count(d.launches),
      };
    }),
    tokens: array(data.tokens).map((item) => {
      const t = record(item);
      const address = string(t.address);
      if (
        !isAddress(address) ||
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
        volumeWei: wei(t.volumeWei),
        volume24hWei: wei(t.volume24hWei),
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
export function eth(wei: string) {
  return Number(formatEther(BigInt(wei)));
}
export function volumeChange(current: string, previous: string): number | null {
  const baseline = eth(previous);
  return baseline ? (eth(current) / baseline - 1) * 100 : null;
}
export function analyticsTimeline(
  data: Pick<PlatformAnalytics, "daily" | "asOf">,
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
    const volume = row ? eth(row.volumeWei) : 0;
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

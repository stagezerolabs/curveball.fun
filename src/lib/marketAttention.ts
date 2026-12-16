import type { MarketPreviewStats } from "./marketPreviewStats";

const dayInMs = 24 * 60 * 60 * 1_000;

function tradedInLastDay(stats: MarketPreviewStats | undefined, lastTrade: number, now: number) {
  // The newer API computes both metrics from the rolling window. An older
  // API can serve stale volume, so confirm activity with the last trade time.
  return (lastTrade > now - dayInMs && lastTrade <= now) || (
    stats?.activeWallets24h != null && (stats.activeWallets24h > 0 || stats.volume24h > 0)
  );
}

export function compareMarketAttention(
  a: MarketPreviewStats | undefined,
  b: MarketPreviewStats | undefined,
  now: number,
) {
  const aLastTrade = Date.parse(a?.lastTradeAt ?? "") || 0;
  const bLastTrade = Date.parse(b?.lastTradeAt ?? "") || 0;
  const aActive = tradedInLastDay(a, aLastTrade, now);
  const bActive = tradedInLastDay(b, bLastTrade, now);
  if (aActive !== bActive) return Number(bActive) - Number(aActive);
  if (aActive && bActive) {
    return (
      (b?.activeWallets24h ?? 0) - (a?.activeWallets24h ?? 0) ||
      (b?.volume24h ?? 0) - (a?.volume24h ?? 0) ||
      bLastTrade - aLastTrade
    );
  }
  return bLastTrade - aLastTrade;
}

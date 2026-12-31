import { parseUnits } from "viem";
import type { RisexCatalog, RisexMarket } from "../useRisexMarkets";

export function marketReferenceStale(catalog: RisexCatalog | undefined, now = Date.now()) {
  const age = now - Date.parse(catalog?.observedAt ?? "");
  return Boolean(catalog?.stale) || !Number.isFinite(age) || age < -10_000 || age > 6 * 60_000;
}

// RISEx change_24h is a price delta, paired with the REST last traded price.
// Keep that snapshot pair together rather than mixing it with an oracle mark.
export function marketChange24h(market: RisexMarket | undefined): number | null {
  const last = market?.lastPrice;
  const change = market?.priceChange24h;
  if (!last || change == null || !/^\d{1,48}(?:\.\d{1,30})?$/.test(last) || !/^-?\d{1,48}(?:\.\d{1,30})?$/.test(change)) return null;
  const current = parseUnits(last, 30);
  const delta = parseUnits(change, 30);
  const previous = current - delta;
  if (current <= 0n || previous <= 0n) return null;
  const scaled = (delta < 0n ? -delta : delta) * 1000n;
  const tenths = (scaled + previous / 2n) / previous;
  if (tenths > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return (delta < 0n ? -Number(tenths) : Number(tenths)) / 10;
}

export function formatMarketChange(value: number | null) {
  return value === null ? "—" : `${new Intl.NumberFormat("en-US", { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)}%`;
}

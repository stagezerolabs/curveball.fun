import { UsdAmount } from "./UsdAmount";

export function formatUsdcAmount(value?: number | null, compact = false) {
  if (value == null || !Number.isFinite(value)) return "—";
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 1e-12) return "<0.000000000001 USDC.e";
  const formatted = new Intl.NumberFormat("en-US", {
    notation: compact && magnitude >= 1000 ? "compact" : "standard",
    maximumFractionDigits: magnitude >= 1 ? 2 : 12,
  }).format(value);
  return `${formatted} USDC.e`;
}

export function QuoteAmount({
  value,
  symbol,
  compact,
}: {
  value?: number | null;
  symbol?: string | null;
  compact?: boolean;
}) {
  return symbol === "USDC.e"
    ? <>{formatUsdcAmount(value, compact)}</>
    : <UsdAmount weth={value} compact={compact} />;
}

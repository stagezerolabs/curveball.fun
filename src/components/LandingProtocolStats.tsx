import { useQuery } from "@tanstack/react-query";
import { useEthUsdRate, UsdAmount } from "./UsdAmount";
import { eth, fetchPlatformAnalytics } from "../lib/platformAnalytics";
import { activeChainId, launchpadAddress } from "../lib/web3";
import { socialApiBaseUrl } from "../social/config";

export function LandingProtocolStats() {
  const { data, isPending } = useQuery({
    queryKey: ["platform-analytics", activeChainId, launchpadAddress],
    queryFn: ({ signal }) => fetchPlatformAnalytics(signal),
    enabled: Boolean(socialApiBaseUrl),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: 1,
  });
  const rate = useEthUsdRate();
  const totals = data?.totals;
  const loading = isPending && Boolean(socialApiBaseUrl);
  const fallback = loading ? "Loading" : "—";
  const creatorFees = totals ? eth(totals.creatorFeesWei) : null;

  return (
    <section className="landing-proof" aria-label="Platform stats">
      <div className="landing-proof-inner wrap">
        <dl className="landing-proof-stats" aria-busy={loading}>
          <div>
            <dt>Tokens launched</dt>
            <dd className={totals ? undefined : "landing-stat-unavailable"}>
              {totals ? totals.tokens.toLocaleString() : fallback}
            </dd>
          </div>
          <div>
            <dt>Markets graduated</dt>
            <dd className={totals ? undefined : "landing-stat-unavailable"}>
              {totals ? totals.graduated.toLocaleString() : fallback}
            </dd>
          </div>
          <div>
            <dt>Creator earnings</dt>
            <dd className={totals ? undefined : "landing-stat-unavailable"}>
              {creatorFees === null
                ? fallback
                : rate === null && creatorFees !== 0
                  ? `${creatorFees.toLocaleString("en", { maximumFractionDigits: 6 })} ETH`
                  : <UsdAmount weth={creatorFees} compact />}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { InlineArrow } from "../components/ArrowIcon";
import { AppLink } from "../components/Navigation";
import { ProtocolTrendChart } from "../components/ProtocolTrendChart";
import { UsdAmount, useEthUsdRate } from "../components/UsdAmount";
import { publicContentUrl } from "../lib/tokenMetadata";
import {
  analyticsTimeline,
  eth,
  fetchPlatformAnalytics,
  volumeChange,
  type AnalyticsToken,
} from "../lib/platformAnalytics";
import {
  activeChainId,
  activeExplorerUrl,
  launchpadAddress,
} from "../lib/web3";
import { socialApiBaseUrl } from "../social/config";
import type { Navigate } from "../types";
import "./stats.css";

const count = (n: number | undefined) =>
  n === undefined ? "—" : n.toLocaleString();
const date = (value: string) =>
  new Date(value).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const status = (token: AnalyticsToken) =>
  token.graduated
    ? "Graduated"
    : token.state === "ready"
      ? "Awaiting pool"
      : token.state === "aborted"
        ? "Aborted"
        : "On curve";
function Amount({ value }: { value?: string }) {
  return <QuoteAmount value={value === undefined ? undefined : eth(value)} />;
}
function QuoteAmount({ value }: { value?: number }) {
  const rate = useEthUsdRate();
  if (value !== undefined && rate === null)
    return <>{value.toLocaleString("en", { maximumFractionDigits: 6 })} ETH</>;
  return value === undefined ? <>—</> : <UsdAmount weth={value} compact />;
}
function TokenName({
  token,
  navigate,
}: {
  token: AnalyticsToken;
  navigate: Navigate;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const image = token.imageUrl ? publicContentUrl(token.imageUrl) : null;
  return (
    <AppLink
      className="stats-token-name"
      route="market"
      params={{ address: token.slug || token.address }}
      navigate={navigate}
    >
      {image && image !== failedImage ? (
        <img
          className="stats-token-monogram"
          src={image}
          alt=""
          loading="lazy"
          onError={() => setFailedImage(image)}
        />
      ) : (
        <span className="stats-token-monogram" aria-hidden="true">
          {token.symbol.slice(0, 2)}
        </span>
      )}
      <span>
        <strong>{token.name || token.address.slice(0, 8)}</strong>
        <small>${token.symbol}</small>
      </span>
    </AppLink>
  );
}
export function StatsPage({ navigate }: { navigate: Navigate }) {
  const query = useQuery({
    queryKey: ["platform-analytics", activeChainId, launchpadAddress],
    queryFn: ({ signal }) => fetchPlatformAnalytics(signal),
    enabled: Boolean(socialApiBaseUrl),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: 1,
  });
  const { data } = query;
  const totals = data?.totals;
  const rate = useEthUsdRate();
  const [range, setRange] = useState(30);
  const [mode, setMode] = useState<"cumulative" | "daily">("cumulative");
  const points = useMemo(() => (data ? analyticsTimeline(data) : []), [data]);
  const visiblePoints = useMemo(
    () => (range ? points.slice(-range) : points),
    [points, range],
  );
  const tokens = data?.tokens ?? [];
  const newest = [...tokens]
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        a.address.localeCompare(b.address),
    )
    .slice(0, 3);
  const delta = totals
    ? volumeChange(totals.volume24hWei, totals.previousVolume24hWei)
    : null;
  const graduationRate = totals?.tokens
    ? (totals.graduated / totals.tokens) * 100
    : 0;
  const stale =
    data &&
    (!data.indexedAt ||
      Date.parse(data.asOf) - Date.parse(data.indexedAt) > 180_000 ||
      Date.now() - Date.parse(data.asOf) > 180_000);
  const buyShare = totals?.trades24h
    ? (totals.buys24h / totals.trades24h) * 100
    : 0;
  return (
    <main
      className="page-main wrap stats-dashboard"
      aria-label="Platform stats"
    >
      {(!socialApiBaseUrl || query.isError) && (
        <p role="alert" className="notice">
          {data
            ? "Could not refresh. Showing the last successful snapshot."
            : "Platform stats are temporarily unavailable."}
        </p>
      )}
      {stale && (
        <p className="notice" role="status">
          The indexer is catching up. These totals reflect the latest indexed
          activity.
        </p>
      )}
      <section className="stats-overview" aria-label="Platform overview">
        <dl
          className="stats-kpis"
          aria-busy={query.isPending && Boolean(socialApiBaseUrl)}
        >
          <div className="stats-kpi-featured">
            <dt>Cumulative volume</dt>
            <dd>
              <Amount value={totals?.volumeWei} />
            </dd>
            <small>
              {totals
                ? `${eth(totals.volumeWei).toLocaleString("en", { maximumFractionDigits: 4 })} ETH · all time`
                : "Curve + pool trading"}
            </small>
          </div>
          <div>
            <dt>Volume · 24h</dt>
            <dd>
              <Amount value={totals?.volume24hWei} />
            </dd>
            <small
              className={delta !== null && delta < 0 ? "stats-negative" : ""}
            >
              {delta === null
                ? "No prior 24h volume to compare"
                : `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs previous 24h`}
            </small>
          </div>
          <div>
            <dt>Tokens launched</dt>
            <dd>{count(totals?.tokens)}</dd>
            <small>
              {totals
                ? `+${totals.launches24h} in the last 24h`
                : "All platform launches"}
            </small>
          </div>
          <div>
            <dt>Creator earnings</dt>
            <dd>
              <Amount value={totals?.creatorFeesWei} />
            </dd>
            <small>All time · includes unclaimed fees</small>
          </div>
        </dl>
        <div className="stats-health-grid">
          <section className="stats-panel">
            <div className="stats-panel-head">
              <h3>From curve to pool</h3>
              <strong>{totals ? `${graduationRate.toFixed(1)}%` : "—"}</strong>
            </div>
            <div
              className="stats-meter"
              role="progressbar"
              aria-label="Graduated share of launches"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={totals ? graduationRate : undefined}
            >
              <span style={{ width: `${graduationRate}%` }} />
            </div>
            <p>
              {count(totals?.graduated)} graduated ·{" "}
              {totals ? count(totals.tokens - totals.graduated) : "—"} not
              graduated
            </p>
          </section>
          <section className="stats-panel">
            <div className="stats-panel-head">
              <h3>Buy / sell activity</h3>
              <span>24h</span>
            </div>
            <div className="stats-meter stats-buy-sell">
              <span style={{ width: `${buyShare}%` }} />
            </div>
            <p>
              {count(totals?.buys24h)} buys{" "}
              <span className="stats-inline-separator">/</span>{" "}
              {count(totals?.sells24h)} sells · trade events
            </p>
          </section>
        </div>
      </section>
      <section className="stats-trends" aria-label="Platform trajectory">
        <div className="stats-section-heading">
          <div>
            <h2>Watch the platform grow.</h2>
          </div>
          <div className="stats-segments" aria-label="Chart time range">
            {[
              { label: "7D", days: 7 },
              { label: "30D", days: 30 },
              { label: "90D", days: 90 },
              { label: "All", days: 0 },
            ].map((r) => (
              <button
                key={r.days}
                type="button"
                aria-pressed={range === r.days}
                onClick={() => setRange(r.days)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div className="stats-chart-grid">
          <section className="stats-panel stats-volume-panel">
            <div className="stats-panel-head">
              <h3>Trading volume</h3>
              <div className="stats-segments" aria-label="Volume chart mode">
                {(
                  ["cumulative", "daily"] satisfies ("cumulative" | "daily")[]
                ).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                  >
                    {m === "daily" ? "Daily" : "Cumulative"}
                  </button>
                ))}
              </div>
            </div>
            <p>
              {mode === "cumulative"
                ? "Lifetime volume, including activity before the selected window."
                : "Gross trading volume per UTC day. Today is still in progress."}
            </p>
            {data ? (
              <ProtocolTrendChart
                points={visiblePoints}
                mode={mode}
                rate={rate}
              />
            ) : (
              <div className="stats-chart-placeholder" role="status">
                {query.isPending
                  ? "Loading volume history…"
                  : "Volume history unavailable."}
              </div>
            )}
          </section>
          <section className="stats-panel">
            <div className="stats-panel-head">
              <h3>Launch momentum</h3>
              <span>{count(totals?.tokens)} total</span>
            </div>
            <p>
              <span className="stats-legend-line" /> Total launched{" "}
              <span className="stats-legend-bar" /> New launches / day
            </p>
            {data ? (
              <ProtocolTrendChart
                points={visiblePoints}
                mode="launches"
                rate={rate}
              />
            ) : (
              <div className="stats-chart-placeholder">
                Launch history unavailable.
              </div>
            )}
          </section>
        </div>
        {data && (
          <details className="stats-chart-data">
            <summary>
              View chart data · UTC ·{" "}
              {rate === null ? "ETH" : "USD at current ETH price"}
            </summary>
            <div className="stats-table-scroll">
              <table>
                <caption className="visually-hidden">
                  Exact chart values for the selected time range
                </caption>
                <thead>
                  <tr>
                    <th>Date (UTC)</th>
                    <th>Daily volume</th>
                    <th>Cumulative volume</th>
                    <th>New launches</th>
                    <th>Total launches</th>
                    <th>Trades</th>
                  </tr>
                </thead>
                <tbody>
                  {[...visiblePoints].reverse().map((p) => (
                    <tr key={p.day}>
                      <td>{p.day}</td>
                      <td>
                        <QuoteAmount value={p.volume} />
                      </td>
                      <td>
                        <QuoteAmount value={p.cumulativeVolume} />
                      </td>
                      <td>{p.launches}</td>
                      <td>{p.cumulativeLaunches}</td>
                      <td>{p.trades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>
      <div className="stats-rankings">
        {[
          {
            title: "Highest volume",
            list: tokens.slice(0, 3),
            recent: false,
          },
          {
            title: "Fresh off the launchpad",
            list: newest,
            recent: true,
          },
        ].map((group) => (
          <section key={group.title}>
            <div className="stats-section-heading">
              <h2>{group.title}</h2>
            </div>
            <ol className="stats-ranking-list">
              {group.list.map((t, i) => (
                <li key={t.address}>
                  <span className="stats-rank">0{i + 1}</span>
                  <TokenName token={t} navigate={navigate} />
                  <div className="stats-ranking-value">
                    <strong>
                      {group.recent ? (
                        status(t)
                      ) : (
                        <Amount value={t.volumeWei} />
                      )}
                    </strong>
                    <small>
                      {group.recent
                        ? date(t.createdAt)
                        : `${totals && BigInt(totals.volumeWei) > 0n ? Number((BigInt(t.volumeWei) * 1000n) / BigInt(totals.volumeWei)) / 10 : 0}%`}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
            {!group.list.length && (
              <p className="stats-empty">
                {data
                  ? "No tokens launched yet."
                  : query.isPending
                    ? "Loading launches…"
                    : "Launch data unavailable."}
              </p>
            )}
          </section>
        ))}
      </div>
      <footer className="stats-source">
        <div>
          <p>
            Volume is the total value of buys and sells across tokens launched
            on Curveball. Dollar values use the current ETH price, including for
            past trades.
          </p>
          <p>
            24h means the last 24 hours. Daily charts use UTC, and today’s
            totals are still updating.
          </p>
          {rate === null && (
            <p>
              Dollar prices are unavailable right now. Amounts are shown in ETH.
            </p>
          )}
        </div>
        {launchpadAddress && (
          <a
            href={`${activeExplorerUrl}/address/${launchpadAddress}`}
            target="_blank"
            rel="noreferrer"
            className="text-link"
          >
            View launchpad <InlineArrow />
          </a>
        )}
      </footer>
    </main>
  );
}

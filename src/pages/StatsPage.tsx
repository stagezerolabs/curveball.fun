import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowIcon, InlineArrow } from "../components/ArrowIcon";
import { AppLink } from "../components/Navigation";
import { ProtocolBuybacks } from "../components/ProtocolBuybacks";
import { ProtocolTrendChart } from "../components/ProtocolTrendChart";
import { formatCompactUsd, formatUsd, useEthUsdRate } from "../components/UsdAmount";
import { publicContentUrl } from "../lib/tokenMetadata";
import {
  analyticsTimeline,
  fetchPlatformAnalytics,
  usdValue,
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
function Amount({ value }: { value?: number }) {
  if (value === undefined) return <>—</>;
  const full = formatUsd(value);
  return <span title={full} aria-label={full}>{formatCompactUsd(value)}</span>;
}
function VolumeComparison({ change }: { change: number }) {
  const direction = change < 0 ? "down" : change > 0 ? "up" : "steady";
  const magnitude = Math.abs(change);
  const percent = magnitude < 0.1 ? "<0.1" : magnitude.toFixed(1);
  return (
    <dd className="stats-kpi-detail">
      <span className="stats-kpi-badge" data-direction={direction}>
        {direction !== "steady" && (
          <ArrowIcon direction={direction === "down" ? "down-right" : "up-right"} />
        )}
        {direction === "steady"
          ? "No change"
          : `${percent}% ${direction === "down" ? "lower" : "higher"}`}
      </span>
    </dd>
  );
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
  const value = useMemo(
    () => rate === null ? null : (wei: string, micros: string) => usdValue(wei, micros, rate),
    [rate],
  );
  const [range, setRange] = useState(30);
  const [mode, setMode] = useState<"cumulative" | "daily">("cumulative");
  const points = useMemo(
    () => data ? analyticsTimeline(data, value ?? (() => 0)) : [],
    [data, value],
  );
  const visiblePoints = useMemo(
    () => (range ? points.slice(-range) : points),
    [points, range],
  );
  const tokens = data?.tokens ?? [];
  const highestVolume = value
    ? tokens
        .map((token) => ({ token, volume: value(token.volumeWei, token.volumeUsdcMicros) }))
        .sort((a, b) => b.volume - a.volume || a.token.address.localeCompare(b.token.address))
        .slice(0, 3)
        .map(({ token }) => token)
    : [];
  const newest = [...tokens]
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        a.address.localeCompare(b.address),
    )
    .slice(0, 3);
  const lifetimeVolume = totals && value?.(totals.volumeWei, totals.volumeUsdcMicros);
  const recentVolume = totals && value?.(totals.volume24hWei, totals.volume24hUsdcMicros);
  const delta = totals && value && recentVolume !== undefined
    ? volumeChange(recentVolume, value(totals.previousVolume24hWei, totals.previousVolume24hUsdcMicros))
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
              <Amount value={lifetimeVolume} />
            </dd>
          </div>
          <div>
            <dt>Volume · 24h</dt>
            <dd>
              <Amount value={recentVolume} />
            </dd>
            {delta !== null && <VolumeComparison change={delta} />}
          </div>
          <div>
            <dt>Tokens launched</dt>
            <dd>{count(totals?.tokens)}</dd>
            {totals && (
              <dd className="stats-kpi-detail">
                <span className="stats-kpi-badge" data-direction={totals.launches24h ? "up" : "steady"}>
                  {totals.launches24h ? "+" : ""}{count(totals.launches24h)} in 24h
                </span>
              </dd>
            )}
          </div>
          <div>
            <dt>Creator earnings</dt>
            <dd>
              <Amount
                value={totals && value?.(totals.creatorFeesWei, totals.creatorFeesUsdcMicros)}
              />
            </dd>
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
            {data && value ? (
              <ProtocolTrendChart points={visiblePoints} mode={mode} />
            ) : (
              <div className="stats-chart-placeholder" role="status">
                {query.isPending
                  ? "Loading volume history…"
                  : data ? "Waiting for the ETH price." : "Volume history unavailable."}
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
              <ProtocolTrendChart points={visiblePoints} mode="launches" />
            ) : (
              <div className="stats-chart-placeholder">
                Launch history unavailable.
              </div>
            )}
          </section>
        </div>
        {data && (
          <details className="stats-chart-data">
            <summary>View chart data · UTC · USD</summary>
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
                        <Amount value={value ? p.volume : undefined} />
                      </td>
                      <td>
                        <Amount value={value ? p.cumulativeVolume : undefined} />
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
      <ProtocolBuybacks />
      <div className="stats-rankings">
        {[
          {
            title: "Highest volume",
            list: highestVolume,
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
                        <Amount value={value?.(t.volumeWei, t.volumeUsdcMicros)} />
                      )}
                    </strong>
                    <small>
                      {group.recent
                        ? date(t.createdAt)
                        : `${lifetimeVolume && value ? ((value(t.volumeWei, t.volumeUsdcMicros) / lifetimeVolume) * 100).toFixed(1) : "0"}%`}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
            {!group.list.length && (
              <p className="stats-empty">
                {data?.tokens.length && !group.recent && !value
                  ? "Waiting for the ETH price."
                  : data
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
            on Curveball. Dollar values use the current ETH price for WETH,
            including for past trades{data?.includesUsdc ? ", and value USDC.e at $1" : ""}.
          </p>
          <p>
            Creator earnings include unclaimed fees. Daily charts use UTC, and
            today’s totals are still updating.
          </p>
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

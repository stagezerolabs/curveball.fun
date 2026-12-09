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
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("volume");
  const [page, setPage] = useState(0);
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
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.tokens ?? [])
      .filter((t) =>
        `${t.name} ${t.symbol} ${t.address}`.toLowerCase().includes(needle),
      )
      .sort((a, b) => {
        if (sort === "newest")
          return (
            Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
            a.address.localeCompare(b.address)
          );
        const av = BigInt(sort === "24h" ? a.volume24hWei : a.volumeWei);
        const bv = BigInt(sort === "24h" ? b.volume24hWei : b.volumeWei);
        return av === bv
          ? a.address.localeCompare(b.address)
          : av > bv
            ? -1
            : 1;
      });
  }, [data, search, sort]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / 10) - 1);
  const currentPage = Math.min(page, lastPage);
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
    <main className="page-main wrap stats-dashboard">
      <header className="stats-header">
        <div>
          <p className="stats-eyebrow">THE PLATFORM, AT A GLANCE</p>
          <h1>Every launch. Every trade.</h1>
          <p>
            Follow the activity behind Curveball, from the first curve to the
            pool.
          </p>
        </div>
        <div className="stats-refresh-group">
          <span
            className={`stats-sync ${stale || query.isError ? "is-stale" : ""}`}
          >
            <i />
            {query.isFetching
              ? "Updating…"
              : query.isError
                ? "Update failed"
                : stale
                  ? "Indexer delayed"
                  : data
                    ? "Auto-updates · 30s"
                    : "Connecting…"}
          </span>
          <button
            type="button"
            className="market-refresh"
            disabled={query.isFetching || !socialApiBaseUrl}
            onClick={() => void query.refetch()}
            aria-label="Refresh stats"
            title="Refresh stats"
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M16.8 8A7 7 0 1 0 17 11M17 3.5V8h-4.5" />
            </svg>
          </button>
        </div>
      </header>
      {(!socialApiBaseUrl || query.isError) && (
        <p role="alert" className="notice">
          {data
            ? "Could not refresh. Showing the last successful snapshot."
            : "Platform stats are temporarily unavailable. Try refreshing."}
        </p>
      )}
      {stale && (
        <p className="notice" role="status">
          The indexer is catching up. These totals reflect the latest indexed
          activity.
        </p>
      )}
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
          <dt>Trading activity</dt>
          <dd>{count(totals?.trades24h)}</dd>
          <small>
            {totals
              ? `${count(totals.activeTokens24h)} active tokens · 24h`
              : "Trade events · 24h"}
          </small>
        </div>
      </dl>
      <section className="stats-trends" aria-label="Platform trajectory">
        <div className="stats-section-heading">
          <div>
            <p className="stats-eyebrow">THE TRAJECTORY</p>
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
        <section className="stats-panel stats-earnings">
          <div className="stats-panel-head">
            <h3>Creator earnings</h3>
            <span>All time</span>
          </div>
          <strong>
            <Amount value={totals?.creatorFeesWei} />
          </strong>
          <p>
            Fees credited to {count(totals?.creators)} launch creators,
            including unclaimed fees.
          </p>
        </section>
      </div>
      <div className="stats-rankings">
        {[
          {
            title: "Highest volume",
            label: "TOP THREE · ALL TIME",
            list: tokens.slice(0, 3),
            recent: false,
          },
          {
            title: "Fresh off the launchpad",
            label: "THREE MOST RECENT",
            list: newest,
            recent: true,
          },
        ].map((group) => (
          <section key={group.title}>
            <p className="stats-eyebrow">{group.label}</p>
            <div className="stats-section-heading">
              <h2>{group.title}</h2>
              <InlineArrow direction="right" />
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
                        : `${totals && BigInt(totals.volumeWei) > 0n ? Number((BigInt(t.volumeWei) * 1000n) / BigInt(totals.volumeWei)) / 10 : 0}% of platform volume`}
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
      <section className="stats-directory" aria-labelledby="stats-all-title">
        <div className="stats-section-heading">
          <div>
            <p className="stats-eyebrow">THE COMPLETE PICTURE</p>
            <h2 id="stats-all-title">
              All launched tokens{" "}
              <span className="stats-count">{count(totals?.tokens)}</span>
            </h2>
          </div>
          <AppLink route="markets" navigate={navigate} className="text-link">
            Explore markets <InlineArrow direction="right" />
          </AppLink>
        </div>
        <div className="stats-table-toolbar">
          <input
            type="search"
            aria-label="Search launched tokens"
            placeholder="Search name, symbol or address"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
          <label>
            Sort by{" "}
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(0);
              }}
            >
              <option value="volume">All-time volume</option>
              <option value="24h">24h volume</option>
              <option value="newest">Newest launch</option>
            </select>
          </label>
        </div>
        <div className="stats-table-scroll">
          <table>
            <caption className="visually-hidden">
              All tokens launched on the platform, ranked by the selected sort
            </caption>
            <thead>
              <tr>
                <th>Token</th>
                <th>Status</th>
                <th>Total volume</th>
                <th>24h volume</th>
                <th>Price · 24h</th>
                <th>Trades</th>
                <th>Launched (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {filtered
                .slice(currentPage * 10, currentPage * 10 + 10)
                .map((t) => (
                  <tr key={t.address}>
                    <td>
                      <TokenName token={t} navigate={navigate} />
                    </td>
                    <td>
                      <span
                        className={`stats-status ${t.graduated ? "is-graduated" : ""}`}
                      >
                        {status(t)}
                      </span>
                    </td>
                    <td>
                      <Amount value={t.volumeWei} />
                    </td>
                    <td>
                      <Amount value={t.volume24hWei} />
                    </td>
                    <td
                      className={
                        t.change24hBps !== null && t.change24hBps < 0
                          ? "stats-negative"
                          : "stats-positive"
                      }
                    >
                      {t.change24hBps === null
                        ? "—"
                        : `${t.change24hBps >= 0 ? "+" : ""}${(t.change24hBps / 100).toFixed(2)}%`}
                    </td>
                    <td>{count(t.trades)}</td>
                    <td>{date(t.createdAt)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <p className="stats-empty" role="status">
            {data
              ? search
                ? "No tokens match your search."
                : "The first launch will appear here automatically."
              : query.isPending
                ? "Loading tokens…"
                : "Token data unavailable."}
          </p>
        )}
        <div className="stats-table-footer">
          <span>
            {filtered.length
              ? `${currentPage * 10 + 1}–${Math.min(currentPage * 10 + 10, filtered.length)} of ${filtered.length} tokens`
              : "0 tokens"}
          </span>
          <div>
            <button
              type="button"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= lastPage}
              onClick={() => setPage(currentPage + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </section>
      <footer className="stats-source">
        <div>
          <p className="stats-eyebrow">BEHIND THE NUMBERS</p>
          <p>
            Volume counts each indexed curve trade and pool swap once, in WETH.
            Only tokens from this launchpad are included; orphaned events are
            excluded. USD values use the current ETH price, including historical
            charts. Trade counts represent events, not unique transactions or
            people.
          </p>
          <p>
            24h metrics use a rolling window. Charts use UTC days; today is
            partial. Pool activity reflects indexed pools. Price changes for
            tokens with less than 24 hours of trading use their first indexed
            trade.
          </p>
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
        </div>
        <div>
          {data && (
            <>
              <p>
                Snapshot{" "}
                <time dateTime={data.asOf}>
                  {new Date(data.asOf).toLocaleString()}
                </time>
              </p>
              <p>
                Indexer checked{" "}
                {data.indexedAt ? (
                  <time dateTime={data.indexedAt}>
                    {new Date(data.indexedAt).toLocaleString()}
                  </time>
                ) : (
                  "not yet available"
                )}
              </p>
            </>
          )}
          <p>Refreshes every 30 seconds.</p>
          {rate === null && <p>USD price is unavailable. Charts show ETH.</p>}
        </div>
      </footer>
    </main>
  );
}

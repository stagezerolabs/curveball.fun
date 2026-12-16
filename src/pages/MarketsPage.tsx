import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePublicClient } from "wagmi";
import { Featured } from "../components/Featured";
import { MarketQuoteAssetSelect, type PaymentCurrency } from "../components/PaymentCurrencySelect";
import { MarketList } from "../components/MarketList";
import {
  MarketStatusFilter,
  type MarketStatusFilterValue,
} from "../components/MarketStatusFilter";
import {
  MarketViewSwitch,
  type MarketView,
} from "../components/MarketViewSwitch";
import { useStore } from "../app/useStore.js";
import type { CreatorTokenClient } from "../creatorTokens";
import { activeChainId } from "../lib/web3";
import { compareMarketAttention } from "../lib/marketAttention";
import { useMarketPreviewStats } from "../lib/useMarketPreviewStats";
import { useGraduatedPoolLiquidity } from "../lib/useGraduatedPoolLiquidity";
import type {
  MarketPreviewStatsByToken,
  MarketPreviewStatsClient,
} from "../lib/marketPreviewStats";
import type { Navigate, Token } from "../types";
import type { FollowingActivity } from "../social/types";
import { socialApiConfigured } from "../social/api";
import { useFollowingActivity } from "../social/useFollowingActivity";

type MarketSort = "attention" | "market-cap" | "new" | "trending" | "volume-24h" | "wallets-24h";

const rowsPerPage = 3;
// Keep these breakpoints aligned with the market grid in style.css.
const phoneWidth = "(max-width: 640px)";
const tabletWidth = "(max-width: 1100px)";

function subscribeToMarketGrid(onChange: () => void) {
  const queries = [window.matchMedia(phoneWidth), window.matchMedia(tabletWidth)];
  queries.forEach((query) => query.addEventListener("change", onChange));
  return () => queries.forEach((query) => query.removeEventListener("change", onChange));
}

function marketGridColumns() {
  if (window.matchMedia(phoneWidth).matches) return 1;
  return window.matchMedia(tabletWidth).matches ? 2 : 3;
}

/** Distinct followed wallets that last acted on each market, keyed by lowercase token address. */
function followSignal(
  items: readonly FollowingActivity[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.tokenAddress.toLowerCase()] = new Set(
      item.actors.map((actor) => actor.address.toLowerCase()),
    ).size;
  }
  return counts;
}

function sortMarkets(
  tokens: Token[],
  sort: MarketSort,
  stats: MarketPreviewStatsByToken,
) {
  const now = Date.now();
  return [...tokens].sort((a, b) => {
    const aStats = stats[a.address.toLowerCase()];
    const bStats = stats[b.address.toLowerCase()];
    let difference = 0;
    switch (sort) {
      case "attention":
        difference = compareMarketAttention(aStats, bStats, now) ||
          (b.marketCap ?? -1) - (a.marketCap ?? -1);
        break;
      case "new":
        difference = Date.parse(b.createdAt) - Date.parse(a.createdAt);
        break;
      case "trending":
        difference =
          (bStats?.change24h ?? -Infinity) - (aStats?.change24h ?? -Infinity);
        break;
      case "volume-24h":
        difference = (bStats?.volume24h ?? -1) - (aStats?.volume24h ?? -1);
        break;
      case "wallets-24h":
        difference = (bStats?.activeWallets24h ?? -1) - (aStats?.activeWallets24h ?? -1);
        break;
      default:
        difference =
          (b.marketCap ?? -1) - (a.marketCap ?? -1) ||
          (Date.parse(bStats?.lastTradeAt ?? "") || 0) - (Date.parse(aStats?.lastTradeAt ?? "") || 0) ||
          (bStats?.volume24h ?? -1) - (aStats?.volume24h ?? -1);
    }
    return difference || Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

export function MarketsPage({ navigate }: { navigate: Navigate }) {
  const publicClient = usePublicClient({ chainId: activeChainId });
  const {
    tokens,
    loading,
    marketsFetchedAt,
    marketError: error,
    lastCreatedToken,
    loadMarkets,
  } = useStore() as {
    tokens: Token[];
    marketsFetchedAt: number;
    marketError: string;
    lastCreatedToken: string | null;
    loading: boolean;
    loadMarkets: (
      client?: CreatorTokenClient,
      options?: { force?: boolean },
    ) => Promise<Token[]>;
  };
  const [quoteFilter, setQuoteFilter] = useState<PaymentCurrency>(
    () => tokens.find((token) => token.address === lastCreatedToken)?.quoteSymbol === "USDC.e" ? "usdc" : "weth",
  );
  const [filter, setFilter] = useState<MarketStatusFilterValue>("all");
  const following = useFollowingActivity(socialApiConfigured);
  // Only badge cards from the viewer's own follow graph, never the no-backend wallet scan.
  const marketFollowSignal =
    following.data?.scope === "following"
      ? followSignal(following.data.items.map((item) => item.activity))
      : {};
  const [sort, setSort] = useState<MarketSort>(
    lastCreatedToken ? "new" : "attention",
  );
  const [view, setView] = useState<MarketView>("cards");
  const [search, setSearch] = useState("");
  const [pageAnchor, setPageAnchor] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const columns = useSyncExternalStore(subscribeToMarketGrid, marketGridColumns, () => 3);
  const pageSize = rowsPerPage * (view === "rows" ? 1 : columns);
  const previewStats = useMarketPreviewStats(
    publicClient as unknown as MarketPreviewStatsClient | undefined,
    tokens,
    marketsFetchedAt,
  );
  const matchingMarkets = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = tokens.filter((token) => {
      if ((token.quoteSymbol === "USDC.e" ? "usdc" : "weth") !== quoteFilter) return false;
      if (filter === "curve" && token.graduated) return false;
      if (filter === "graduated" && !token.graduated) return false;
      return (
        !query ||
        token.name.toLowerCase().includes(query) ||
        token.symbol.toLowerCase().includes(query) ||
        token.address.toLowerCase().includes(query)
      );
    });
    return sortMarkets(filtered, sort, previewStats);
  }, [tokens, filter, search, sort, previewStats, quoteFilter]);
  const pageCount = Math.max(1, Math.ceil(matchingMarkets.length / pageSize));
  const page = Math.min(Math.floor(pageAnchor / pageSize), pageCount - 1);
  const pageMarkets = useMemo(
    () => matchingMarkets.slice(page * pageSize, (page + 1) * pageSize),
    [matchingMarkets, page, pageSize],
  );
  const poolLiquidityWeth = useGraduatedPoolLiquidity(pageMarkets);
  const initialLoading = !marketsFetchedAt && !tokens.length && !error;
  const awaitingPool = tokens.some(
    (token) =>
      !token.graduated && (token.pending || (token.progress ?? 0) >= 100),
  );

  useEffect(() => {
    const client = publicClient as unknown as CreatorTokenClient | undefined;
    const refresh = () => {
      if (document.visibilityState === "visible")
        void loadMarkets(client).catch(() => undefined);
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadMarkets, publicClient]);

  useEffect(() => {
    if (!awaitingPool) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadMarkets(
          publicClient as unknown as CreatorTokenClient | undefined,
          { force: true },
        ).catch(() => undefined);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [awaitingPool, loadMarkets, publicClient]);

  function changePage(nextPage: number) {
    setPageAnchor(nextPage * pageSize);
    results.current?.focus();
  }

  return (
    <main className="page-main">
      <section className="markets-page wrap" aria-labelledby="markets-title">
        <h1 id="markets-title" className="visually-hidden">
          Explore markets
        </h1>
        {lastCreatedToken && (
          <p className="market-created-note" role="status">
            Your new token is listed below. Market data may take a moment to
            appear.
          </p>
        )}
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <Featured
          tokens={tokens}
          loading={initialLoading}
          navigate={navigate}
        />
        <div className="market-directory-controls">
          <label className="market-search">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="m13 13 4 4" />
            </svg>
            <span className="visually-hidden">
              Search markets by name, ticker, or address
            </span>
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPageAnchor(0);
              }}
              placeholder="Name, ticker or mint"
            />
          </label>
          {tokens.some((token) => token.quoteSymbol === "USDC.e") && (
            <MarketQuoteAssetSelect
              value={quoteFilter}
              onChange={(quote) => {
                setQuoteFilter(quote);
                setPageAnchor(0);
              }}
            />
          )}
          <MarketStatusFilter
            value={filter}
            onChange={(status) => {
              setFilter(status);
              setPageAnchor(0);
            }}
          />
          <div className="market-directory-actions">
            <label className="market-sort">
              <span>Sort</span>
              <select
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value as MarketSort);
                  setPageAnchor(0);
                }}
              >
                <option value="attention">Most active</option>
                <option value="market-cap">FDV</option>
                <option value="new">New</option>
                <option value="trending">Trending</option>
                <option value="volume-24h">Volume 24h</option>
                <option value="wallets-24h">Active wallets 24h</option>
              </select>
            </label>
            <MarketViewSwitch value={view} onChange={setView} />
            <button
              type="button"
              className="market-refresh"
              onClick={() =>
                void loadMarkets(
                  publicClient as unknown as CreatorTokenClient | undefined,
                  { force: true },
                ).catch(() => undefined)
              }
              disabled={loading || !publicClient}
              aria-label={loading ? "Refreshing markets" : "Refresh markets"}
              aria-busy={loading}
              title="Refresh markets"
            >
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M16.8 8A7 7 0 1 0 17 11" />
                <path d="M17 3.5V8h-4.5" />
              </svg>
            </button>
          </div>
        </div>
        <div
          className="market-directory-results"
          ref={results}
          tabIndex={-1}
          role="region"
          aria-label="Market results"
        >
          <MarketList
            tokens={pageMarkets}
            poolLiquidityWeth={poolLiquidityWeth}
            loading={initialLoading}
            navigate={navigate}
            highlightedToken={lastCreatedToken}
            previewStats={previewStats}
            followSignal={marketFollowSignal}
            view={view}
            skeletonCount={Math.min(6, pageSize)}
          />
        </div>
        {pageCount > 1 && (
          <nav className="market-pagination" aria-label="Market pages">
            <button type="button" onClick={() => changePage(page - 1)} disabled={page === 0}>
              Previous
            </button>
            <span role="status">Page {page + 1} of {pageCount}</span>
            <button type="button" onClick={() => changePage(page + 1)} disabled={page === pageCount - 1}>
              Next
            </button>
          </nav>
        )}
      </section>
    </main>
  );
}

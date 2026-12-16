import { QuoteAmount } from "./QuoteAmount";
import { AppLink } from "./Navigation";
import { TokenAvatar } from "./TokenAvatar";

import { getMarketDisplayStatus } from "../lib/marketState";
import { useTraderName } from "../social/useTraderName";
import type { MarketPreviewStatsByToken } from "../lib/marketPreviewStats";
import { graduationPercent } from "../lib/graduationStats";
import { formatMarketAge } from "../lib/marketDisplay";
import type { Navigate, Token } from "../types";

function MarketCardCreator({ address }: { address: Token["creator"] }) {
  const { label } = useTraderName(address);
  return (
    <span className="market-card-creator" title={address}>
      Creator <strong>{label}</strong>
    </span>
  );
}

function formatChange(value: number | null | undefined) {
  return value == null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function changeClass(value: number | null | undefined) {
  return value == null || value === 0
    ? ""
    : value > 0
      ? "positive"
      : "negative";
}

export function MarketList({
  tokens,
  loading,
  navigate,
  highlightedToken,
  previewStats = {},
  poolLiquidityWeth = {},
  followSignal = {},
  view = "cards",
  skeletonCount = 6,
}: {
  tokens: Token[];
  loading: boolean;
  navigate: Navigate;
  highlightedToken?: string | null;
  previewStats?: MarketPreviewStatsByToken;
  /** Live total basic-pool value in WETH, keyed by lowercase market token address. */
  poolLiquidityWeth?: Record<string, number>;
  /** Wallets the viewer last acted on each market, keyed by lowercase token address. */
  followSignal?: Record<string, number>;
  view?: "cards" | "rows";
  skeletonCount?: number;
}) {
  const layoutClass = view === "rows" ? " market-card-grid-rows" : "";
  return (
    <div className="market-list" aria-live="polite">
      {loading && (
        <div
          className={`market-list-skeleton${layoutClass}`}
          aria-busy="true"
          aria-label="Loading markets"
        >
          {Array.from({ length: skeletonCount }, (_, index) => (
            <div className="market-card-skeleton" key={index}>
              <span className="skeleton market-card-skeleton-image" />
              <span className="skeleton market-card-skeleton-line" />
              <span className="skeleton market-card-skeleton-line short" />
            </div>
          ))}
        </div>
      )}
      {!loading && !tokens.length && (
        <div className="empty-state" role="status">
          <span className="empty-orbit" aria-hidden="true" />
          <strong>No markets found.</strong>
          <p>Try another search or filter.</p>
        </div>
      )}
      {!loading && tokens.length > 0 && (
        <ul className={`market-card-grid${layoutClass}`}>
          {tokens.map((token, index) => {
            const status = getMarketDisplayStatus(token);
            const stats = previewStats[token.address.toLowerCase()];
            const raisedPercent = graduationPercent(token) ?? 0;
            const lastTradeTime = Date.parse(stats?.lastTradeAt ?? "");
            const lastTrade = Number.isFinite(lastTradeTime) ? new Date(lastTradeTime) : null;
            const lastTradeAge = lastTrade ? formatMarketAge(lastTrade.toISOString()) : null;
            return (
              <li key={token.address}>
                <article
                  className={`market-card ${highlightedToken?.toLowerCase() === token.address.toLowerCase() ? "market-card-created" : ""}`}
                >
                  <AppLink
                    route="market"
                    params={{ address: token.slug ?? token.address }}
                    navigate={navigate}
                    className="market-card-link"
                    aria-label={`View ${token.name} market`}
                  >
                    <span className="visually-hidden">
                      View {token.name} market
                    </span>
                  </AppLink>
                  <div className="market-card-top">
                    <TokenAvatar token={token} index={index} />
                    <div className="market-card-identity-copy">
                      <strong className="market-card-name">{token.name}</strong>
                      <div className="market-card-byline">
                        <span className="market-card-symbol">
                          ${token.symbol}
                        </span>
                        <MarketCardCreator address={token.creator} />
                      </div>
                    </div>
                  </div>
                  {highlightedToken?.toLowerCase() ===
                    token.address.toLowerCase() && (
                    <span className="market-new-tag">Just launched</span>
                  )}
                  <dl className="market-card-metrics">
                    <div>
                      <dt>1H</dt>
                      <dd className={changeClass(stats?.change1h)}>
                        {formatChange(stats?.change1h)}
                      </dd>
                    </div>
                    <div>
                      <dt>6H</dt>
                      <dd className={changeClass(stats?.change6h)}>
                        {formatChange(stats?.change6h)}
                      </dd>
                    </div>
                    <div>
                      <dt>24H</dt>
                      <dd className={changeClass(stats?.change24h)}>
                        {formatChange(stats?.change24h)}
                      </dd>
                    </div>
                    <div>
                      <dt>Volume 24h</dt>
                      <dd>
                        <QuoteAmount symbol={token.quoteSymbol} value={stats?.volume24h} compact />
                      </dd>
                    </div>
                    <div>
                      <dt
                        title={
                          token.graduated
                            ? "Both sides of the Icarus pool at its current reserve price"
                            : `${token.quoteSymbol ?? "WETH"} deposited on the bonding curve`
                        }
                      >
                        Liquidity
                      </dt>
                      <dd>
                        <QuoteAmount
                          symbol={token.quoteSymbol}
                          value={
                            token.graduated
                              ? poolLiquidityWeth[token.address.toLowerCase()]
                              : token.curveLiquidityWeth
                          }
                          compact
                        />
                      </dd>
                    </div>
                    <div>
                      <dt>FDV</dt>
                      <dd>
                        <QuoteAmount symbol={token.quoteSymbol} value={token.marketCap} compact />
                      </dd>
                    </div>
                  </dl>
                  {followSignal[token.address.toLowerCase()] ? (
                    <p className="market-card-follows">
                      {followSignal[token.address.toLowerCase()]}{" "}
                      {followSignal[token.address.toLowerCase()] === 1
                        ? "follow"
                        : "follows"}{" "}
                      active here
                    </p>
                  ) : null}
                  <progress
                    className="market-card-progress-track"
                    value={raisedPercent}
                    max={100}
                    aria-label={`${token.name} ${token.quoteSymbol ?? "WETH"} raised toward graduation`}
                  />
                  <div className="market-card-footer">
                    <span className="market-card-fee">
                      {token.feeBps == null
                        ? "Fee unavailable"
                        : `Fee ${(token.feeBps / 100).toFixed(2)}%`}
                    </span>
                    {lastTrade ? (
                      <time className="market-card-last-trade" dateTime={lastTrade.toISOString()} title={lastTrade.toLocaleString()}>
                        Last trade {lastTradeAge === "now" ? "just now" : `${lastTradeAge} ago`}
                      </time>
                    ) : stats?.lastTradeAt === null ? (
                      <span className="market-card-last-trade">No trades yet</span>
                    ) : null}
                    <span className="market-card-curve">
                      {status.kind === "live"
                        ? `${raisedPercent.toFixed(1)}% raised`
                        : status.kind === "graduated"
                          ? "Graduated · 100%"
                          : status.label}
                    </span>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

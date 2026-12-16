import { QuoteAmount } from "./QuoteAmount";
import { formatUsd, UsdAmount } from "./UsdAmount";
import { curveToken } from "../../deployments/4153/curve-activation-schedule.json";
import { ArrowIcon } from "./ArrowIcon";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { TokenAvatar } from "./TokenAvatar";
import { formatAddress, formatEthAmount } from "../lib/format.js";
import type { Navigate, Token } from "../types";
import { activeExplorerUrl } from "../lib/web3";
import { AppLink } from "./Navigation";
import { getMarketDisplayStatus } from "../lib/marketState";

import type { MarketPriceChange } from "../lib/marketChart";
import type { MarketPreviewStats } from "../lib/marketPreviewStats";
import { formatMarketAge, formatMarketCount } from "../lib/marketDisplay";
import { graduationPercent, graduationStats } from "../lib/graduationStats";
import { useTraderName } from "../social/useTraderName";
import { tokenSupply } from "../markets/api";

function Socials({ token }: { token: Token }) {
  const links = [
    token.website && { href: token.website, label: "Website", icon: "globe" },
    token.xUrl && {
      href: token.xUrl,
      label: "X",
      icon: "x",
    },
    token.telegramUrl && {
      href: token.telegramUrl,
      label: "Telegram",
      icon: "telegram",
    },
    token.discordUrl && {
      href: token.discordUrl,
      label: "Discord",
      icon: "discord",
    },
  ].filter(Boolean) as { href: string; label: string; icon: string }[];

  if (!links.length) return null;

  return (
    <nav
      className="market-socials market-header-details"
      aria-label="Token links"
    >
      {links.map((link) => (
        <a
          key={link.label}
          className="market-social-link"
          href={link.href}
          target="_blank"
          rel="noreferrer"
        >
          {link.icon !== "x" && (
            <svg viewBox="0 0 20 20" aria-hidden="true">
              {link.icon === "globe" && (
                <>
                  <circle cx="10" cy="10" r="7" />
                  <path d="M3 10h14M10 3c2 2.3 2 11.7 0 14M10 3c-2 2.3-2 11.7 0 14" />
                </>
              )}
              {link.icon === "telegram" && (
                <path d="M17 4 3 9.6l4 1.4 1.4 4.5L11 12l4 4 2-12Z" />
              )}
              {link.icon === "discord" && (
                <path d="M5 6.5c3.2-1.8 6.8-1.8 10 0l1.4 7c-1.8 1.4-3.7 2.2-5.6 2.5l-.7-1.1c.8-.2 1.5-.5 2.2-.9-.6.3-1.4.5-2.3.5s-1.7-.2-2.3-.5c.7.4 1.4.7 2.2.9L9.2 16c-1.9-.3-3.8-1.1-5.6-2.5L5 6.5ZM7.5 11.5h.1m4.8 0h.1" />
              )}
            </svg>
          )}
          {link.label}
        </a>
      ))}
    </nav>
  );
}

export function MarketHeader({
  token,
  navigate,
  marketCapChange,
  activityStats,
  poolPrice,
}: {
  token: Token;
  navigate: Navigate;
  marketCapChange?: MarketPriceChange | null;
  activityStats?: MarketPreviewStats;
  poolPrice?: number | null;
}) {
  const quoteSymbol = token.quoteSymbol ?? "WETH";
  const { quoteRaised, quoteTarget } = graduationStats(token);
  const raisedPercent = graduationPercent(token) ?? 0;
  const status = getMarketDisplayStatus(token);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeId = useId();
  const buyVolume = activityStats?.buyVolume24h;
  const sellVolume = activityStats?.sellVolume24h;
  const hasVolumeSplit = buyVolume != null && sellVolume != null;
  const totalVolume = hasVolumeSplit ? buyVolume + sellVolume : 0;
  const buyShare = hasVolumeSplit && totalVolume > 0 ? buyVolume / totalVolume * 100 : 0;
  const volumeInUsd = (volume: number) =>
    quoteSymbol === "USDC.e" ? formatUsd(volume) : <UsdAmount weth={volume} />;
  const price = status.kind === "graduated" ? poolPrice : token.price;
  const supply = tokenSupply(token);
  const fdv = price != null && supply != null ? price * supply : token.marketCap;
  const { label: creatorName } = useTraderName(token.creator);
  const [copyFeedback, setCopyFeedback] = useState<{
    kind: "success" | "error";
    id: number;
  } | null>(null);
  useEffect(() => {
    if (!copyFeedback) return;
    const timeout = window.setTimeout(() => setCopyFeedback(null), 3_000);
    return () => window.clearTimeout(timeout);
  }, [copyFeedback]);
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(token.address);
      setCopyFeedback((previous) => ({
        kind: "success",
        id: (previous?.id ?? 0) + 1,
      }));
    } catch {
      setCopyFeedback((previous) => ({
        kind: "error",
        id: (previous?.id ?? 0) + 1,
      }));
    }
  }
  const prefersReducedMotion = useReducedMotion();
  const pulseBondingProgress =
    !prefersReducedMotion &&
    status.kind === "live" &&
    raisedPercent > 0 &&
    raisedPercent < 100;
  const pulseDuration = 2.6 - raisedPercent * 0.017;
  const pulseDim = 0.9 - raisedPercent * 0.0015;
  const headlinePercent = activityStats ? activityStats.change24h : marketCapChange?.percent;
  const sinceFirstTrade = !activityStats && marketCapChange?.period === "since first trade";
  const direction =
    headlinePercent == null
      ? "unavailable"
      : headlinePercent > 0
        ? "up"
        : headlinePercent < 0
          ? "down"
          : "flat";
  const magnitude = Math.abs(headlinePercent ?? 0);
  const formattedChange =
    magnitude > 0 && magnitude < 0.01
      ? "<0.01"
      : magnitude.toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  return (
    <header className="market-header">
      <div className="market-header-left">
        <div className="market-header-content">
          <div className="market-token-summary">
            <TokenAvatar
              token={token}
              className={token.address.toLowerCase() === curveToken.toLowerCase()
                ? "market-avatar market-avatar-curve"
                : "market-avatar"}
            />
            <div className="market-identity">
              <div className="market-title-row">
                <h1>{token.name}</h1>
                <span className="market-ticker">${token.symbol}</span>
                <span className={`market-status ${status.kind}`}>
                  {status.label}
                </span>
              </div>
              <div className="market-identity-row">
                <span className="market-contract">
                  CA <span title={token.address}>{formatAddress(token.address)}</span>
                  <button
                    type="button"
                    className="market-contract-action"
                    aria-label={
                      copyFeedback?.kind === "success"
                        ? "Contract address copied"
                        : "Copy token contract address"
                    }
                    title={
                      copyFeedback?.kind === "success"
                        ? "Copied"
                        : "Copy contract address"
                    }
                    onClick={() => void copyAddress()}
                  >
                    {copyFeedback?.kind === "success" ? (
                      <svg
                        key={copyFeedback.id}
                        className="market-copy-confirmed"
                        viewBox="0 0 20 20"
                        aria-hidden="true"
                      >
                        <path d="m3.5 10 4.2 4.2L16.5 5" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="5" width="10" height="12" rx="1" /><path d="M4 14H3V3h11v1" /></svg>
                    )}
                  </button>
                  <a
                    className="market-contract-action"
                    href={`${activeExplorerUrl}/address/${token.address}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="View token contract in block explorer"
                    title="View in block explorer"
                  >
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11 4h5v5M16 4l-8 8M15 12v3.5A1.5 1.5 0 0 1 13.5 17h-9A1.5 1.5 0 0 1 3 15.5v-9A1.5 1.5 0 0 1 4.5 5H8" /></svg>
                  </a>
                </span>
                <span className="market-created-by">by <AppLink route="trader" params={{ address: token.creator }} navigate={navigate} title={token.creator}>{creatorName}</AppLink></span>
                <span className="market-age">{formatMarketAge(token.createdAt) === "now" ? "just now" : `${formatMarketAge(token.createdAt)} ago`}</span>
              </div>
              <div className="market-identity-row">
                <span className="market-pair">
                  {token.symbol} / {quoteSymbol}
                </span>
                {token.feeBps != null && (
                  <span className="market-data-chip">
                    Fee <strong>{(token.feeBps / 100).toFixed(2)}%</strong>
                  </span>
                )}
                {token.creatorTaxBps != null && token.creatorTaxBps > 0 && (
                  <span className="market-data-chip">
                    Creator tax{" "}
                    <strong>{(token.creatorTaxBps / 100).toFixed(2)}%</strong>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <Socials token={token} />
      </div>
      {copyFeedback &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="toast-stack">
            <div
              key={copyFeedback.id}
              className={`trade-toast ${copyFeedback.kind === "success" ? "claim" : "error"}`}
              role={copyFeedback.kind === "success" ? "status" : "alert"}
            >
              <span className="trade-toast-dot" aria-hidden="true" />
              <span className="trade-toast-text">
                {copyFeedback.kind === "success"
                  ? "Contract address copied"
                  : "Couldn't copy contract address"}
              </span>
            </div>
          </div>,
          document.body,
        )}
      <div className="market-headline-stats">
        <dl className="market-stat-summary">
          <div className="market-stat-cap">
            <dt title="Fully diluted valuation: token price × total supply">FDV</dt>
            <dd>
              <QuoteAmount symbol={token.quoteSymbol} value={fdv} compact />
            </dd>
            <dd
              className={`market-cap-change ${direction}`}
              aria-label={
                headlinePercent != null
                  ? `Price in ${quoteSymbol} ${direction} ${formattedChange} percent ${sinceFirstTrade ? "since the first trade" : "in the last 24 hours"}`
                  : "Price change unavailable until trade history loads"
              }
            >
              <strong aria-hidden="true">
                {direction === "up" ||
                direction === "down" ||
                direction === "flat" ? (
                  <ArrowIcon
                    direction={trendDirection[direction]}
                    className="trend-arrow"
                  />
                ) : null}
                {headlinePercent != null ? `${formattedChange}%` : "—"}
              </strong>
              <span>
                {sinceFirstTrade ? "since launch" : "24H"}
              </span>
            </dd>
          </div>
          <div className="market-stat-price">
            <dt>Token price</dt>
            <dd>
              <QuoteAmount symbol={token.quoteSymbol} value={price} />
            </dd>
          </div>
          {status.kind !== "graduated" && (
            <div className="market-stat-progress">
              <dt>Total deposits</dt>
              <dd>
                <QuoteAmount symbol={token.quoteSymbol} value={quoteRaised} compact />
              </dd>
              <dd className="market-stat-progress-track">
                <progress
                  className="visually-hidden"
                  aria-label={`${token.quoteSymbol ?? "WETH"} raised toward graduation`}
                  value={Math.round(raisedPercent * 100) / 100}
                  max={100}
                />
                <span className="market-bonding-track" aria-hidden="true">
                  <motion.span
                    className="market-bonding-fill"
                    style={{ width: `${raisedPercent}%` }}
                    initial={false}
                    animate={
                      pulseBondingProgress
                        ? {
                            opacity: [1, pulseDim, 1, 1, 1],
                            filter: [
                              "brightness(1)",
                              "brightness(0.9)",
                              "brightness(1.18)",
                              "brightness(1)",
                              "brightness(1)",
                            ],
                          }
                        : { opacity: 1, filter: "brightness(1)" }
                    }
                    transition={
                      pulseBondingProgress
                        ? {
                            duration: pulseDuration,
                            times: [0, 0.07, 0.16, 0.28, 1],
                            ease: "easeOut",
                            repeat: Infinity,
                          }
                        : { duration: 0 }
                    }
                  />
                </span>
              </dd>
              <dd className="market-stat-note">
                {status.kind === "live" && quoteTarget !== null
                  ? `${formatEthAmount(quoteRaised)} / ${formatEthAmount(quoteTarget)} ${quoteSymbol} to graduation`
                  : status.label}
              </dd>
            </div>
          )}
        </dl>
      </div>
      <dl
        className={`market-detail-activity${status.kind === "graduated" ? " is-graduated" : ""}`}
        aria-label="Market activity"
      >
        <div>
          <dt>1H</dt>
          <dd className={changeClass(activityStats?.change1h)}>
            {formatChange(activityStats?.change1h)}
          </dd>
        </div>
        <div>
          <dt>6H</dt>
          <dd className={changeClass(activityStats?.change6h)}>
            {formatChange(activityStats?.change6h)}
          </dd>
        </div>
        <div>
          <dt>24H</dt>
          <dd className={changeClass(activityStats?.change24h)}>
            {formatChange(activityStats?.change24h)}
          </dd>
        </div>
        <div>
          <dt>24HR VOL</dt>
          <dd>
            {hasVolumeSplit ? (
              <button className="market-volume-toggle" type="button"
                aria-expanded={volumeOpen} aria-controls={volumeId}
                onClick={() => setVolumeOpen((open) => !open)}>
                <QuoteAmount symbol={token.quoteSymbol} value={activityStats?.volume24h} compact />
                <span className="visually-hidden"> 24-hour volume breakdown</span>
                <svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true">
                  <path d="m3 4.5 3 3 3-3" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </button>
            ) : <QuoteAmount symbol={token.quoteSymbol} value={activityStats?.volume24h} compact />}
          </dd>
        </div>
        <div>
          <dt>TXNS</dt>
          <dd>{formatMarketCount(activityStats?.transactions)}</dd>
        </div>
        {status.kind !== "graduated" && (
          <div>
            <dt>TRADERS</dt>
            <dd>{formatMarketCount(activityStats?.traders)}</dd>
          </div>
        )}
        {hasVolumeSplit && (
          <div id={volumeId} className="market-volume-breakdown" hidden={!volumeOpen}>
            <dt>24-hour volume breakdown</dt>
            <dd>
              <div className="market-volume-values">
                <span>Buys <strong>{volumeInUsd(buyVolume)}</strong></span>
                <span>Sells <strong>{volumeInUsd(sellVolume)}</strong></span>
              </div>
              <div className="market-volume-track" aria-hidden="true">
                {totalVolume > 0 && (
                  <>
                    <span className="market-volume-buy" style={{ width: `${buyShare}%` }} />
                    <span className="market-volume-sell" style={{ width: `${100 - buyShare}%` }} />
                  </>
                )}
              </div>
            </dd>
          </div>
        )}
      </dl>
    </header>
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

const trendDirection = {
  up: "up-right",
  flat: "right",
  down: "down-right",
} as const;

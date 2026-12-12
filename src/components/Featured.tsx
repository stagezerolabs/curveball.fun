import { useMemo } from "react";
import { AppLink } from "./Navigation";
import { TokenAvatar } from "./TokenAvatar";
import { QuoteAmount } from "./QuoteAmount";
import { formatPercent } from "../lib/format.js";
import { graduationPercent } from "../lib/graduationStats";
import type { Navigate, Token } from "../types";

export function Featured({
  tokens,
  loading,
  navigate,
}: {
  tokens: Token[];
  loading: boolean;
  navigate: Navigate;
}) {
  const featured = useMemo(
    () =>
      [...tokens]
        .filter((token) => !token.graduated)
        .sort(
          (a, b) =>
            (graduationPercent(b) ?? -1) - (graduationPercent(a) ?? -1),
        )
        .slice(0, 3),
    [tokens],
  );
  if (loading && !tokens.length)
    return (
      <section className="featured" aria-label="Closest to graduation">
        <h2 className="section-label">Closest to graduation</h2>
        <div className="featured-leader skeleton" aria-busy="true" />
      </section>
    );
  if (!featured.length) return null;
  const [leader, ...contenders] = featured;
  return (
    <section className="featured" aria-label="Closest to graduation">
      <h2 className="section-label">Closest to graduation</h2>
      <div className="featured-grid">
        <AppLink
          className="featured-leader"
          route="market"
          params={{ address: leader.slug ?? leader.address }}
          navigate={navigate}
        >
          <span className="featured-leader-content">
            <span className="featured-leader-identity">
              <span className="featured-leader-artwork">
                <TokenAvatar token={leader} />
                <span className="featured-halo" aria-hidden="true">
                  <svg viewBox="0 0 120 100" fill="none">
                    <defs>
                      <linearGradient id="featured-halo-ring" x1="22" y1="48" x2="99" y2="68" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#9FE746" />
                        <stop offset="0.48" stopColor="#F3FFA3" />
                        <stop offset="1" stopColor="#B9F35A" />
                      </linearGradient>
                    </defs>
                    <path className="featured-halo-star featured-halo-star-one" d="M13 29V18M7.5 23.5h11M9 19l8 9M17 19l-8 9" stroke="#DFFF71" strokeWidth="2" strokeLinecap="round" />
                    <path className="featured-halo-star featured-halo-star-two" d="M104 20V9M98.5 14.5h11M100 10l8 9M108 10l-8 9" stroke="#E8FF91" strokeWidth="2" strokeLinecap="round" />
                    <path className="featured-halo-star featured-halo-star-three" d="M111 58v-8M107 54h8" stroke="#C9F85E" strokeWidth="2" strokeLinecap="round" />
                    <ellipse cx="60" cy="55" rx="39" ry="15" transform="rotate(-10 60 55)" stroke="url(#featured-halo-ring)" strokeWidth="9" />
                    <ellipse cx="60" cy="55" rx="39" ry="15" transform="rotate(-10 60 55)" stroke="#F3FFA3" strokeWidth="1.5" />
                    <ellipse cx="60" cy="55" rx="34" ry="10" transform="rotate(-10 60 55)" stroke="#FFFFFF" strokeOpacity=".5" strokeWidth="1.5" />
                  </svg>
                </span>
              </span>
              <span className="featured-leader-name">
                <strong>${leader.symbol}</strong>
                <small>{leader.name}</small>
              </span>
            </span>
            <span className="featured-leader-cap">
              <small>MCAP</small>
              <strong>
                <QuoteAmount value={leader.marketCap} symbol={leader.quoteSymbol} />
              </strong>
            </span>
            <span className="featured-leader-value">
              <strong>{formatPercent(graduationPercent(leader))}</strong>
              <small>raised</small>
            </span>
          </span>
        </AppLink>
        {contenders.length > 0 && (
          <div className="featured-contenders">
            {contenders.map((token, index) => (
              <AppLink
                className={`featured-contender ${index === 0 ? "featured-contender-next" : "featured-contender-last"}`}
                route="market"
                params={{ address: token.slug ?? token.address }}
                navigate={navigate}
                key={token.address}
              >
                <TokenAvatar token={token} index={index + 1} />
                <span className="featured-contender-name">
                  <strong>${token.symbol}</strong>
                  <small>{token.name}</small>
                </span>
                <span className="featured-contender-value">
                  <strong>{formatPercent(graduationPercent(token))}</strong>
                  <small>raised</small>
                </span>
              </AppLink>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

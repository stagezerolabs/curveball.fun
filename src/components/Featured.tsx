import { useMemo } from "react";
import { AppLink } from "./Navigation";
import { TokenAvatar } from "./TokenAvatar";
import { UsdAmount } from "./UsdAmount";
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
          <span className="featured-crown" aria-hidden="true">
            <svg viewBox="0 0 120 100" fill="none">
              <defs>
                <linearGradient id="featured-crown-fill" x1="20" y1="20" x2="95" y2="82" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#F4FF9A" />
                  <stop offset="0.42" stopColor="#CFF65E" />
                  <stop offset="1" stopColor="#65C94B" />
                </linearGradient>
                <linearGradient id="featured-crown-band" x1="27" y1="70" x2="92" y2="82" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#9DE841" />
                  <stop offset="0.5" stopColor="#E7FF7C" />
                  <stop offset="1" stopColor="#79D94D" />
                </linearGradient>
              </defs>
              <path className="featured-crown-star featured-crown-star-one" d="M13 29V18M7.5 23.5h11M9 19l8 9M17 19l-8 9" stroke="#DFFF71" strokeWidth="2" strokeLinecap="round" />
              <path className="featured-crown-star featured-crown-star-two" d="M104 20V9M98.5 14.5h11M100 10l8 9M108 10l-8 9" stroke="#E8FF91" strokeWidth="2" strokeLinecap="round" />
              <path className="featured-crown-star featured-crown-star-three" d="M111 58v-8M107 54h8" stroke="#C9F85E" strokeWidth="2" strokeLinecap="round" />
              <path d="M23 71 17 35l23 18 20-31 20 31 23-18-6 36H23Z" fill="url(#featured-crown-fill)" stroke="#E9FF91" strokeWidth="2.5" strokeLinejoin="round" />
              <path d="M26 67 21 40l19 17 20-30 20 30 19-17-5 27" stroke="#FFFFFF" strokeOpacity=".54" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="m42 55 18-27 18 27-18 11-18-11Z" fill="#F1FF98" fillOpacity=".35" />
              <path d="m56 53 4-6 4 6-4 6-4-6Z" fill="#FFFFFF" />
              <rect x="23" y="68" width="74" height="14" rx="5" fill="url(#featured-crown-band)" stroke="#E9FF91" strokeWidth="2" />
              <path d="M30 73h60" stroke="#FFFFFF" strokeOpacity=".6" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <span className="featured-leader-content">
            <span className="featured-leader-identity">
              <TokenAvatar token={leader} />
              <span className="featured-leader-name">
                <strong>${leader.symbol}</strong>
                <small>{leader.name}</small>
              </span>
            </span>
            <span className="featured-leader-cap">
              <small>MCAP</small>
              <strong>
                <UsdAmount weth={leader.marketCap} />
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

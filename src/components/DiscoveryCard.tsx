import { AppLink } from "./Navigation";
import { TokenAvatar } from "./TokenAvatar";
import { QuoteAmount } from "./QuoteAmount";
import { formatAddress, formatPercent } from "../lib/format.js";
import { getMarketDisplayStatus } from "../lib/marketState";
import { graduationPercent } from "../lib/graduationStats";
import type { Navigate, Token } from "../types";

export function DiscoveryCard({
  token,
  index,
  navigate,
}: {
  token: Token;
  index: number;
  navigate: Navigate;
}) {
  const progress = graduationPercent(token) ?? 0;
  const status = getMarketDisplayStatus(token);

  return (
    <li>
      <AppLink
        className="discovery-card"
        route="market"
        params={{ address: token.slug ?? token.address }}
        navigate={navigate}
      >
        <span className="discovery-card-art">
          <TokenAvatar token={token} index={index} />
          <span className={`discovery-card-status ${status.kind}`}>
            {status.label}
          </span>
        </span>
        <span className="discovery-card-info">
          <strong className="discovery-card-name">{token.name}</strong>
          <span className="discovery-card-symbol">${token.symbol}</span>
          <code>{formatAddress(token.address)}</code>
          <span className="discovery-card-rule" />
          <span className="discovery-card-cap">
            <strong>
              <QuoteAmount symbol={token.quoteSymbol} value={token.marketCap} compact />
            </strong>
            <small>FDV</small>
          </span>
          <span
            className="discovery-card-progress"
            aria-label={`${formatPercent(progress)} of graduation target raised`}
          >
            <span style={{ width: `${progress}%` }} />
          </span>
          <span className="discovery-card-progress-label">
            {token.graduated ? "Graduated" : `${formatPercent(progress)} raised`}
          </span>
        </span>
      </AppLink>
    </li>
  );
}

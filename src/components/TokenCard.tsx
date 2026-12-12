import { QuoteAmount } from "./QuoteAmount";
import { AppLink } from "./Navigation";
import { TokenAvatar } from "./TokenAvatar";

import {
  formatAddress,
  formatPercent,
  formatRelativeTime,
} from "../lib/format.js";
import { getMarketDisplayStatus } from "../lib/marketState";
import { graduationPercent } from "../lib/graduationStats";
import type { Navigate, Token } from "../types";

export function TokenCard({
  token,
  index,
  navigate,
}: {
  token: Token;
  index: number;
  navigate: Navigate;
}) {
  const status = getMarketDisplayStatus(token);
  return (
    <li>
      <AppLink
        className="tcard"
        route="market"
        params={{ address: token.slug ?? token.address }}
        navigate={navigate}
      >
        <span className="tcard-head">
          <TokenAvatar token={token} index={index} className="tcard-image" />
          <span className="tcard-identity">
            <strong>{token.name}</strong>
            <small>${token.symbol}</small>
          </span>
          {token.quoteSymbol && (
            <span className="tcard-paired">{token.quoteSymbol}</span>
          )}
          <span className={`tcard-status ${status.kind}`}>{status.label}</span>
        </span>

        <span className="tcard-body">
          <span className="tcard-figures">
            <span>
              <small>Market cap</small>
              <strong>
                <QuoteAmount symbol={token.quoteSymbol} value={token.marketCap} />
              </strong>
            </span>
            <span className="tcard-figure-end">
              <small>{token.graduated ? "Status" : "Raised"}</small>
              <strong>
                {token.graduated
                  ? "Complete"
                  : formatPercent(graduationPercent(token))}
              </strong>
            </span>
          </span>

          {!token.graduated && (
            <span className="tcard-progress" aria-hidden="true">
              <span style={{ width: formatPercent(graduationPercent(token)) }} />
            </span>
          )}

          <span className="tcard-footer">
            <span>{formatAddress(token.address)}</span>
            <span>{formatRelativeTime(token.createdAt)}</span>
          </span>
        </span>
      </AppLink>
    </li>
  );
}

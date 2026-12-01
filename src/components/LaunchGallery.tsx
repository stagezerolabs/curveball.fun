import { UsdAmount } from "./UsdAmount";
import { formatEthAmount, formatPercent } from "../lib/format.js";
import { graduationPercent, graduationStats } from "../lib/graduationStats";
import { getMarketDisplayStatus } from "../lib/marketState";
import type { Token } from "../types";

/** A creator's launches by name; the grid wraps so any count fits. */
export function LaunchGallery({
  tokens,
  selected,
  onSelect,
}: {
  tokens: Token[];
  selected: string | undefined;
  onSelect: (token: Token) => void;
}) {
  return (
    <ul className="launch-gallery" aria-label="Your launches">
      {tokens.map((token) => {
        const isSelected =
          selected?.toLowerCase() === token.address.toLowerCase();
        return (
          <li key={token.address}>
            <button
              type="button"
              className={isSelected ? "launch-tile selected" : "launch-tile"}
              aria-pressed={isSelected}
              onClick={() => onSelect(token)}
            >
              {token.name}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Graduation progress for the selected launch, the same figures the market shows. */
export function LaunchSummary({ token }: { token: Token }) {
  const status = getMarketDisplayStatus(token);
  const { quoteTarget, quoteRaised, quoteProgress, targetMarketCap } =
    graduationStats(token);
  const raisedPercent = graduationPercent(token) ?? 0;
  return (
    <section className="launch-summary" aria-label={token.name}>
      <p className="launch-summary-meta">
        <span>${token.symbol}</span>
        <span className={`launch-status ${status.kind}`}>{status.label}</span>
      </p>
      {token.graduated ? null : (
        <div className="launch-summary-progress">
          <span>
            WETH raised
            <strong>
              {quoteTarget !== null
                ? `${formatEthAmount(quoteRaised)} / ${formatEthAmount(quoteTarget)} WETH`
                : "—"}
            </strong>
          </span>
          <span
            className="milestone-bar"
            role="progressbar"
            aria-valuenow={Math.round(raisedPercent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="WETH raised toward graduation"
          >
            <span style={{ width: formatPercent(raisedPercent) }} />
          </span>
        </div>
      )}
      <dl className="launch-summary-stats">
        <div>
          <dt>Current cap</dt>
          <dd>
            <UsdAmount weth={token.marketCap} compact />
          </dd>
        </div>
        {token.graduated ? null : quoteTarget !== null &&
          quoteProgress !== null ? (
          <div>
            <dt>Target filled</dt>
            <dd>{formatPercent(quoteProgress)}</dd>
          </div>
        ) : quoteTarget !== null ? (
          <div>
            <dt>Graduation target</dt>
            <dd>{formatEthAmount(quoteTarget)} WETH</dd>
          </div>
        ) : null}
        {token.graduated ? null : (
          <div>
            <dt>Market cap at graduation</dt>
            <dd>
              <UsdAmount weth={targetMarketCap} compact />
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

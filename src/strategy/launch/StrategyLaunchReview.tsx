import { useState } from "react";
import { formatUnits } from "viem";
import RubberSegment from "../../components/RubberSegment";
import { parsePaymentAmount } from "../../lib/stablecoinTrading";
import {
  STRATEGY_REVIEW_LIMITS,
  strategyPreviewHref,
  strategyPreviewMarkets,
  strategyPreviewLeverages,
  type StrategyPreviewDraft,
} from "../previewModel";
import { eligibleStrategyMarket, type RisexCatalog, type RisexMarket } from "../useRisexMarkets";
import { teamPilotMaxLeverage, type PilotMarket } from "./pilotPlan";
import { RisexMarketCard } from "./RisexMarketCard";
import { marketReferenceStale } from "./marketPresentation";
import "./strategyLaunchReview.css";

function DirectionIcon({ side }: { side: "long" | "short" }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path className="strategy-direction-guide" d="M8 12H40M8 24H40M8 36H40" />
      <g transform={side === "short" ? "translate(0 48) scale(1 -1)" : undefined}>
        <path d="M8 34L19 23L27 29L40 13M29 13H40V24" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function strategyLaunchReviewHref(draft: StrategyPreviewDraft, minimumSpotBuy: bigint, market: RisexMarket | undefined): string | null {
  if (minimumSpotBuy <= 0n || !eligibleStrategyMarket(market) || market?.id !== draft.market) return null;
  if (!strategyPreviewLeverages.includes(draft.leverage ?? 2)) return null;
  if (!Number.isFinite(Number(market?.maxLeverage)) || (draft.leverage ?? 2) > Number(market?.maxLeverage)) return null;
  const name = draft.name.trim();
  const symbol = draft.symbol.trim().toUpperCase();
  if (!name || new TextEncoder().encode(name).length > 64 || !/^[A-Z0-9]{1,12}$/.test(symbol)) return null;
  if (!Number.isInteger(draft.feeBps) || draft.feeBps < 0 || draft.feeBps > STRATEGY_REVIEW_LIMITS.maxAllocationBps) return null;
  if (!Number.isInteger(draft.taxBps ?? 0) || (draft.taxBps ?? 0) < 0 || (draft.taxBps ?? 0) > STRATEGY_REVIEW_LIMITS.maxCreatorTaxBps) return null;
  try {
    const spotBuy = parsePaymentAmount(draft.spotBuy?.trim() || "0", 6);
    if (spotBuy < minimumSpotBuy || spotBuy > parsePaymentAmount("1000000000", 6)) return null;
    return strategyPreviewHref({ ...draft, marketLabel: market!.name, name, symbol, seed: "0", spotBuy: formatUnits(spotBuy, 6) });
  } catch {
    return null;
  }
}

export type StrategyLaunchSelection = { marketId: string; side: string; leverage: string };
const marketsPerPage = 5;

export function StrategyLaunchControls({ selection, onChange, catalog, markets, status, disabled }: {
  selection: StrategyLaunchSelection;
  onChange: (patch: Partial<StrategyLaunchSelection>) => void;
  catalog?: RisexCatalog;
  markets: PilotMarket[];
  status?: string;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [requestedPage, setRequestedPage] = useState<number>();
  const byId = new Map(markets.map((market) => [market.id, market]));
  const venueById = new Map(catalog?.markets.map(market => [market.id, market]));
  const preferred = strategyPreviewMarkets.flatMap(({ id }) => byId.get(id) ?? []);
  const preferredIds = new Set(preferred.map(market => market.id));
  const options = [...preferred, ...markets.filter(market => !preferredIds.has(market.id))];
  const query = search.trim().toLowerCase();
  const matches = query ? options.filter(market =>
    market.name.toLowerCase().includes(query) || venueById.get(market.id)?.symbol.toLowerCase().includes(query),
  ) : options;
  const pageCount = Math.ceil(matches.length / marketsPerPage);
  const selectedIndex = matches.findIndex(market => market.id === selection.marketId);
  const selectedPage = Math.floor(Math.max(0, selectedIndex) / marketsPerPage);
  const page = Math.min(requestedPage ?? selectedPage, Math.max(0, pageCount - 1));
  const visibleMarkets = matches.slice(page * marketsPerPage, (page + 1) * marketsPerPage);
  const selected = byId.get(selection.marketId);
  const referenceStale = marketReferenceStale(catalog);

  function chooseMarket(market: PilotMarket) {
    const leverage = Number(selection.leverage);
    const allowed = Number.isInteger(leverage) && leverage >= 1 && leverage <= market.maxLeverage;
    onChange({ marketId: market.id, leverage: allowed ? selection.leverage : "1" });
  }

  return (
    <>
      <div className="launch-group-heading">
        <h2 id="strategy-market-label">Choose your perp</h2>
      </div>
      <div className="launch-strategy-field" role="group" aria-labelledby="strategy-market-label">
        <input type="search" aria-label="Search RISEx markets" placeholder="Search RISEx markets" value={search}
          onChange={event => { setSearch(event.target.value); setRequestedPage(0); }} />
        <div className="strategy-market-grid">
          {visibleMarkets.map(option => <RisexMarketCard key={option.id} option={option}
            market={venueById.get(option.id)} selected={selection.marketId === option.id}
            stale={referenceStale} onSelect={() => chooseMarket(option)} />)}
        </div>
        {query && matches.length === 0 && <p className="launch-field-help" role="status">No markets match your search.</p>}
        {pageCount > 1 && (
          <nav className="market-pagination pilot-market-pagination" aria-label="Perp market pages">
            <button type="button" disabled={page === 0} onClick={() => setRequestedPage(page - 1)}>Previous</button>
            <span role="status">Page {page + 1} of {pageCount}</span>
            <button type="button" disabled={page === pageCount - 1} onClick={() => setRequestedPage(page + 1)}>Next</button>
          </nav>
        )}
        {status && <p className="launch-field-help" role="status">{status}</p>}
      </div>
      <div className="launch-strategy-options strategy-direction-cards" role="group" aria-label="Position direction">
        {(["long", "short"] as const).map(side => (
          <button type="button" key={side} className={`launch-strategy-choice launch-strategy-${side}`}
            aria-pressed={selection.side === side} onClick={() => onChange({ side })}>
            <span className="strategy-direction-heading">
              <span className="strategy-direction-icon"><DirectionIcon side={side} /></span>
              <span>{side === "long" ? "Long" : "Short"}</span>
              <span className="strategy-choice-indicator" aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
      <div className="launch-strategy-field">
        <span className="strategy-control-heading">Target leverage</span>
        <RubberSegment
          aria-label="Target leverage"
          items={Array.from({ length: teamPilotMaxLeverage }, (_, index) => ({
            value: String(index + 1), label: `${index + 1}×`, disabled: !selected || index + 1 > selected.maxLeverage,
          }))}
          value={selection.leverage}
          onChange={leverage => onChange({ leverage })}
          disabled={disabled || !selected}
          className="pilot-leverage-options"
          trackColor="var(--surface)"
          thumbColor="var(--lime)"
          textColor="var(--muted)"
          activeTextColor="#10170f"
          equalSlots
        />
      </div>
    </>
  );
}

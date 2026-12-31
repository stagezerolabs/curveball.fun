import type { StrategyPreviewDraft } from "../previewModel";
import { strategyMarketLabel } from "../previewModel";
import type { RisexCatalog } from "../useRisexMarkets";
import type { StrategyInitialBuyQuote } from "./launchPolicy";
import { strategyQuoteAmount, strategySupplyShare, strategyTokenAmount } from "./initialBuyFormatting";

export function StrategyTokenIdentity({ name, symbol, imageUrl }: { name: string; symbol: string; imageUrl?: string }) {
  const ticker = symbol.trim().toUpperCase();
  return (
    <div className="strategy-token-identity">
      <span className="strategy-token-avatar" aria-hidden="true">{imageUrl ? <img src={imageUrl} alt="" /> : ticker[0] || "T"}</span>
      <div><strong>{name.trim() || "Your token"}</strong><span>${ticker || "TICKER"}</span></div>
    </div>
  );
}

export function StrategyTokenPreview({ draft, name, symbol, imageUrl, catalog, initialBuy, initialQuote, supply, curveSupply }: {
  draft: StrategyPreviewDraft;
  name: string;
  symbol: string;
  imageUrl?: string;
  catalog?: RisexCatalog;
  initialBuy?: bigint;
  initialQuote?: StrategyInitialBuyQuote;
  supply?: bigint;
  curveSupply?: bigint;
}) {
  const market = catalog?.markets.find(({ id }) => id === draft.market);
  const asset = (market?.name ?? strategyMarketLabel(draft)).split("/")[0];
  const leverage = draft.leverage ?? 2;
  const ticker = symbol.trim().toUpperCase() || "TICKER";
  const supplyShare = strategySupplyShare(initialQuote?.tokensOut, supply);
  const curveShare = strategySupplyShare(initialQuote?.tokensOut, curveSupply);
  const shares = [
    supplyShare !== "—" ? `${supplyShare} of supply` : null,
    curveShare !== "—" ? `${curveShare} of curve` : null,
  ].filter(Boolean).join(" · ");
  const creatorShare = 100 - draft.feeBps / 100;
  const strategyShare = draft.feeBps / 100;
  return (
    <div className="strategy-token-preview" role="region" aria-label="Strategy launch preview" tabIndex={0}>
      <StrategyTokenIdentity name={name} symbol={symbol} imageUrl={imageUrl} />
      <dl className="strategy-preview-summary">
        <div><dt>Strategy</dt><dd className={`strategy-preview-direction ${draft.side}`}>{leverage}× {draft.side} {asset}</dd></div>
        <div><dt>Initial buy</dt><dd>{strategyQuoteAmount(initialBuy)}</dd></div>
        <div><dt>You receive</dt><dd>{strategyTokenAmount(initialQuote?.tokensOut)} <small>${ticker}</small>{shares && <span className="strategy-preview-secondary">{shares} · estimated</span>}</dd></div>
        <div><dt>Creator proceeds</dt><dd>{creatorShare}% to you<span className="strategy-preview-secondary">{strategyShare}% to strategy</span></dd></div>
      </dl>
    </div>
  );
}

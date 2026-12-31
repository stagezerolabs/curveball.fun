import type { CSSProperties } from "react";
import { percentToBps } from "../../lib/launchForm";
import { STRATEGY_REVIEW_LIMITS, type StrategyPreviewDraft } from "../previewModel";

export function StrategyFeeFlywheel({ draft, onChange }: {
  draft: StrategyPreviewDraft;
  onChange: (draft: StrategyPreviewDraft) => void;
}) {
  const strategyShare = draft.feeBps / 100;
  const creatorShare = 100 - strategyShare;
  return (
    <section className="strategy-fee-section strategy-flywheel" aria-labelledby="strategy-flywheel-heading">
      <div className="launch-group-heading"><h2 id="strategy-flywheel-heading">Creator fee split</h2></div>
      <div className="strategy-allocation" style={{ "--strategy-share": `${strategyShare}%` } as CSSProperties}>
        <div className="strategy-allocation-values" aria-live="polite">
          <div><span>Strategy</span><strong>{strategyShare}<small>%</small></strong></div>
          <div><span>You</span><strong>{creatorShare}<small>%</small></strong></div>
        </div>
        <div className="strategy-slider strategy-allocation-slider">
          <div className="strategy-allocation-track" aria-hidden="true" />
          <input type="range" aria-label="Strategy share" aria-valuetext={`${strategyShare}% of creator proceeds to strategy, ${creatorShare}% to creator`} min="0" max={STRATEGY_REVIEW_LIMITS.maxAllocationBps / 100} step="0.25" value={strategyShare} onChange={(event) => onChange({ ...draft, feeBps: percentToBps(event.target.value) ?? 0 })} />
        </div>
      </div>
    </section>
  );
}

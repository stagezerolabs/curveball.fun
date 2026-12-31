import { referencePrice, type RisexMarket } from "../useRisexMarkets";
import type { PilotMarket } from "./pilotPlan";
import { formatMarketChange, marketChange24h } from "./marketPresentation";

const artwork: Record<string, string> = { BTC: "btc", ETH: "eth", SOL: "sol", HYPE: "hype", ZEC: "zec", "1000PEPE": "pepe", PUMP: "pump" };

export function RisexMarketCard({ market, option, selected, stale, onSelect }: {
  market?: RisexMarket;
  option: PilotMarket;
  selected: boolean;
  stale: boolean;
  onSelect: () => void;
}) {
  const symbol = option.name.split("/")[0];
  const change = stale ? null : marketChange24h(market);
  const price = stale ? market?.referencePrice : market?.price ?? market?.referencePrice;

  return (
    <button type="button" className="risex-market-card" aria-pressed={selected} aria-label={option.name} onClick={onSelect}>
      <span className="risex-market-avatar" aria-hidden="true">
        {artwork[symbol] ? <img src={`/strategy/assets/${artwork[symbol]}.svg`} alt="" width="32" height="32" /> : <span>{symbol.slice(0, 2)}</span>}
      </span>
      <span className="risex-market-info">
        <strong>{symbol}</strong>
        <span className="risex-market-quote">
          <span>{referencePrice(price)}</span>
          <span className="risex-market-change" data-direction={change === null || change === 0 ? "flat" : change > 0 ? "up" : "down"}>
            {change === null ? "—" : formatMarketChange(change)}
          </span>
        </span>
      </span>
      <span className="risex-market-leverage" title={`Pilot leverage up to ${option.maxLeverage}×`}>{option.maxLeverage}×</span>
    </button>
  );
}

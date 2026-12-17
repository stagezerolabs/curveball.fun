import { Select } from "@base-ui/react/select";
import { formatUnits } from "viem";
import { assetSymbol, type BridgeRoute } from "../bridge/model";
import "./bridge-route-select.css";

function RouteSummary({ route }: { route: BridgeRoute }) {
  const outputAsset = route.outputAsset ?? route.asset;
  const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: outputAsset === "USDC" ? 6 : 8 }).format(
    Number(formatUnits(BigInt(route.outputAmount), outputAsset === "USDC" ? 6 : 18)),
  );
  return (
    <span className="bridge-route-copy">
      <span className="bridge-route-provider">
        <span>{route.provider}</span>
        {route.suggested && <span className="bridge-route-badge">Suggested</span>}
      </span>
      <span className="bridge-route-amount">{amount} {assetSymbol(outputAsset, route.destinationChainId)}</span>
    </span>
  );
}

export function BridgeRouteSelect({ route, routes, disabled, onChange }: {
  route: BridgeRoute;
  routes: BridgeRoute[];
  disabled: boolean;
  onChange: (quoteId: string) => void;
}) {
  return (
    <Select.Root value={route.quoteId} disabled={disabled} onValueChange={(next) => {
      if (typeof next === "string") onChange(next);
    }}>
      <Select.Trigger id="bridge-route" className="bridge-route-trigger" aria-label="Route">
        <RouteSummary route={route} />
        <Select.Icon className="bridge-route-chevron">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m6 8 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner side="bottom" align="start" sideOffset={6} alignItemWithTrigger={false} className="bridge-route-positioner">
          <Select.Popup className="bridge-route-menu">
            <Select.List>
              {routes.map((item) => (
                <Select.Item key={item.quoteId} value={item.quoteId} label={item.provider} className="bridge-route-option">
                  <Select.ItemText><RouteSummary route={item} /></Select.ItemText>
                  <Select.ItemIndicator className="bridge-route-check">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="m3.5 8 3 3 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

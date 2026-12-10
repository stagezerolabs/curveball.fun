import { Select } from "@base-ui/react/select";
import { assetSymbol, bridgeSources, isSourceChainId, type BridgeAsset as BridgeAssetKind, type SourceChainId } from "../bridge/model";
import "./bridge-network-select.css";

export function BridgeAsset({ network, asset = "ETH" }: { network: "Base" | "Arbitrum" | "Ethereum" | "RISE"; asset?: BridgeAssetKind }) {
  return (
    <span className="bridge-asset">
      <span className="bridge-token-art" aria-hidden="true">
        <img src={asset === "USDC" ? "/usdc.svg" : "/eth.svg"} alt="" width="32" height="32" />
        <span className={`bridge-network-mark bridge-network-${network.toLowerCase()}`}>
          <img
            src={network === "RISE" ? "/rise-wallet.png" : network === "Base" ? "/base-network.png" : network === "Ethereum" ? "/eth.svg" : "/arbitrum-network.png"}
            alt=""
          />
        </span>
      </span>
      <span className="bridge-asset-copy">
        <strong>{assetSymbol(asset, network === "RISE" ? 4153 : 1)}</strong>
        <span>{network}</span>
      </span>
    </span>
  );
}

export function BridgeNetworkSelect({ value, asset = "ETH", disabled, onChange }: {
  value: SourceChainId;
  asset?: BridgeAssetKind;
  disabled: boolean;
  onChange: (value: SourceChainId) => void;
}) {
  return (
    <Select.Root value={value} disabled={disabled} onValueChange={(next) => {
      if (isSourceChainId(next)) onChange(next);
    }}>
      <Select.Trigger className="bridge-token-selector bridge-network-trigger" aria-label="From">
        <BridgeAsset network={value === 8453 ? "Base" : value === 42161 ? "Arbitrum" : value === 1 ? "Ethereum" : "RISE"} asset={asset} />
        <Select.Icon className="bridge-selector-chevron">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m6 8 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner side="bottom" align="end" sideOffset={6} alignItemWithTrigger={false} className="bridge-network-positioner">
          <Select.Popup className="bridge-network-menu">
            <div className="bridge-network-menu-label">Pay from</div>
            <Select.List>
              {bridgeSources.map((chain) => (
                <Select.Item key={chain.id} value={chain.id} className="bridge-network-option">
                  <img
                    src={chain.id === 4153 ? "/rise-wallet.png" : chain.id === 8453 ? "/base-network.png" : chain.id === 1 ? "/eth.svg" : "/arbitrum-network.png"}
                    className={chain.id === 4153 ? "bridge-network-menu-rise" : undefined}
                    width="28"
                    height="28"
                    alt=""
                  />
                  <Select.ItemText>{chain.name}</Select.ItemText>
                  <Select.ItemIndicator className="bridge-network-check">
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

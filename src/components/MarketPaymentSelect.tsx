import { useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { formatUnits, type Address } from "viem";
import { useBalance, useReadContract } from "wagmi";
import { erc20Abi } from "../sdk/contracts";
import {
  assetSymbol,
  bridgeSources,
  usdcTokens,
  type BridgeAsset,
  type SourceChainId,
} from "../bridge/model";
import { BridgeAsset as AssetIcon } from "./BridgeNetworkSelect";
import "./market-funding.css";
import "../pages/bridge.css";

export type MarketPayment = { chainId: SourceChainId; asset: BridgeAsset };
const networks = [...bridgeSources].sort(
  (a, b) => Number(b.id === 4153) - Number(a.id === 4153),
);

function PaymentOption({
  chainId,
  asset,
  address,
  disabled,
  selected,
  onSelect,
}: MarketPayment & { address?: Address; disabled: boolean; selected: boolean; onSelect: () => void }) {
  const native = useBalance({
    address,
    chainId,
    query: { enabled: Boolean(address && asset === "ETH"), staleTime: 15000 },
  });
  const token = useReadContract({
    address: usdcTokens[chainId],
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId,
    query: { enabled: Boolean(address && asset === "USDC"), staleTime: 15000 },
  });
  const weth = useReadContract({
    address: "0x4200000000000000000000000000000000000006",
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: 4153,
    query: {
      enabled: Boolean(address && chainId === 4153 && asset === "ETH"),
      staleTime: 15000,
    },
  });
  const balance =
    asset === "ETH"
      ? native.data === undefined
        ? undefined
        : native.data.value + (chainId === 4153 ? (weth.data ?? 0n) : 0n)
      : token.data;
  const network = networks.find((item) => item.id === chainId)!;
  return (
    <button
      type="button"
      className="market-payment-option"
      disabled={disabled}
      aria-label={`${assetSymbol(asset, chainId)} on ${network.name}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <AssetIcon
        network={network.name as "Base" | "Arbitrum" | "Ethereum" | "RISE"}
        asset={asset}
      />
      <span className="market-payment-balance">
        {!address
          ? ""
          : balance === undefined
            ? "—"
            : new Intl.NumberFormat("en-US", {
                maximumFractionDigits: asset === "ETH" ? 5 : 2,
              }).format(Number(formatUnits(balance, asset === "ETH" ? 18 : 6)))}
      </span>
      <span className="market-payment-check" aria-hidden="true">{selected ? "✓" : ""}</span>
    </button>
  );
}

export function MarketPaymentSelect({
  value,
  onChange,
  disabled = false,
  address,
  localUsdcAvailable = true,
}: {
  value: MarketPayment;
  onChange: (value: MarketPayment) => void;
  disabled?: boolean;
  address?: Address;
  localUsdcAvailable?: boolean;
}) {
  const network = networks.find((item) => item.id === value.chainId)!;
  const [open, setOpen] = useState(false);
  const [otherNetworks, setOtherNetworks] = useState(false);
  const [expandedNetwork, setExpandedNetwork] = useState<number | null>(null);
  const id = useId();
  const options = (chainId: SourceChainId) => (["ETH", "USDC"] as const).map((asset) => (
    <PaymentOption
      key={asset}
      chainId={chainId}
      asset={asset}
      address={address}
      selected={value.chainId === chainId && value.asset === asset}
      disabled={chainId === 4153 && asset === "USDC" && !localUsdcAvailable}
      onSelect={() => {
        onChange({ chainId, asset });
        setOpen(false);
      }}
    />
  ));
  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) {
        setOtherNetworks(value.chainId !== 4153);
        setExpandedNetwork(value.chainId === 4153 ? null : value.chainId);
      }
    }}>
      <Dialog.Trigger className="market-payment-trigger" aria-label="Payment asset and network" disabled={disabled}>
        <AssetIcon network={network.name as "Base" | "Arbitrum" | "Ethereum" | "RISE"} asset={value.asset} />
        <Chevron />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="bridge-modal-backdrop" />
        <Dialog.Popup className="bridge-modal market-payment-dialog">
          <header className="bridge-modal-header">
            <Dialog.Title>Pay with</Dialog.Title>
            <Dialog.Close aria-label="Close payment options">×</Dialog.Close>
          </header>
          <Dialog.Description className="market-payment-description">Choose your asset and network.</Dialog.Description>
          <div role="group" aria-label="On RISE">
            <p className="market-payment-group">On RISE</p>
            {options(4153)}
          </div>
          <div className="market-payment-other">
            <button type="button" className="market-payment-disclosure" aria-expanded={otherNetworks} aria-controls={`${id}-networks`} onClick={() => setOtherNetworks(!otherNetworks)}>
              <span><strong>Use another network</strong><small>Base, Arbitrum, Ethereum</small></span>
              <Chevron />
            </button>
            {otherNetworks && <div id={`${id}-networks`}>
              <p className="market-payment-bridge-note">Bridge to RISE, then confirm your buy.</p>
              {networks.filter((chain) => chain.id !== 4153).map((chain) => (
                <div key={chain.id} className="market-payment-network">
                  <button type="button" className="market-payment-network-trigger" aria-expanded={expandedNetwork === chain.id} aria-controls={`${id}-${chain.id}`} onClick={() => setExpandedNetwork(expandedNetwork === chain.id ? null : chain.id)}>
                    <img src={chain.id === 8453 ? "/base-network.png" : chain.id === 42161 ? "/arbitrum-network.png" : "/eth.svg"} width="22" height="22" alt="" />
                    <span>{chain.name}</span>
                    <Chevron />
                  </button>
                  {expandedNetwork === chain.id && <div id={`${id}-${chain.id}`} role="group" aria-label={chain.name}>{options(chain.id as SourceChainId)}</div>}
                </div>
              ))}
            </div>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Chevron() {
  return <svg className="market-payment-chevron" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"><path d="m5 7 5 5 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

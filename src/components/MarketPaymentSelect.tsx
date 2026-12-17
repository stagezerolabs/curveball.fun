import { Select } from "@base-ui/react/select";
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

export type MarketPayment = { chainId: SourceChainId; asset: BridgeAsset };
const networks = [...bridgeSources].sort(
  (a, b) => Number(b.id === 4153) - Number(a.id === 4153),
);

function PaymentOption({
  chainId,
  asset,
  address,
  disabled,
}: MarketPayment & { address?: Address; disabled: boolean }) {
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
    <Select.Item
      value={`${chainId}:${asset}`}
      className="market-payment-option"
      disabled={disabled}
    >
      <AssetIcon
        network={network.name as "Base" | "Arbitrum" | "Ethereum" | "RISE"}
        asset={asset}
      />
      <Select.ItemText className="sr-only">
        {assetSymbol(asset, chainId)} on {network.name}
      </Select.ItemText>
      <span className="market-payment-balance">
        {!address
          ? "Connect wallet"
          : balance === undefined
            ? "—"
            : new Intl.NumberFormat("en-US", {
                maximumFractionDigits: asset === "ETH" ? 5 : 2,
              }).format(Number(formatUnits(balance, asset === "ETH" ? 18 : 6)))}
      </span>
      <Select.ItemIndicator aria-hidden="true">✓</Select.ItemIndicator>
    </Select.Item>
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
  return (
    <div className="market-payment">
      <span className="market-payment-label">Pay with</span>
      <Select.Root
        value={`${value.chainId}:${value.asset}`}
        disabled={disabled}
        onValueChange={(next) => {
          for (const chain of networks)
            for (const asset of ["ETH", "USDC"] as const)
              if (next === `${chain.id}:${asset}`)
                onChange({ chainId: chain.id as SourceChainId, asset });
        }}
      >
        <Select.Trigger
          className="market-payment-trigger"
          aria-label="Payment asset and network"
        >
          <AssetIcon
            network={network.name as "Base" | "Arbitrum" | "Ethereum" | "RISE"}
            asset={value.asset}
          />
          <svg
            className="market-payment-chevron"
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 20 20"
            fill="none"
          >
            <path
              d="m5 7 5 5 5-5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner
            side="bottom"
            align="end"
            sideOffset={8}
            collisionPadding={12}
            className="market-payment-positioner"
          >
            <Select.Popup className="market-payment-menu">
              <div className="market-payment-menu-heading">
                Choose where to pay from
                <span>Funds arrive in your wallet on RISE</span>
              </div>
              <Select.List>
                {networks.map((chain) => (
                  <Select.Group key={chain.id}>
                    <Select.GroupLabel className="market-payment-group">
                      {chain.name}
                      {chain.id === 4153
                        ? " · Trade directly"
                        : " · Bridge & buy"}
                    </Select.GroupLabel>
                    {(["ETH", "USDC"] as const).map((asset) => (
                      <PaymentOption
                        key={asset}
                        chainId={chain.id as SourceChainId}
                        asset={asset}
                        address={address}
                        disabled={
                          chain.id === 4153 &&
                          asset === "USDC" &&
                          !localUsdcAvailable
                        }
                      />
                    ))}
                  </Select.Group>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

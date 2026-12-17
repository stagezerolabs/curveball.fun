import { isAddress, type Address, type Hex } from "viem";
import { activeChainId } from "../lib/web3";
import {
  isHash,
  isSourceChainId,
  record,
  type BridgeAsset,
  type BridgeRoute,
} from "./model";
import { NATIVE_GAS_RESERVE } from "../sdk/sdk";

export type MarketFundingIntent = {
  version: 1;
  chainId: 4153;
  account: Address;
  market: Address;
  factory: Address;
  symbol: string;
  slug?: string;
  quoteId: Hex;
  sourceChainId: BridgeRoute["sourceChainId"];
  asset: BridgeAsset;
  outputAsset: BridgeAsset;
  inputAmount: string;
  budget: string;
  phase: "funding" | "ready" | "buying" | "completed";
  purpose: "purchase" | "gas";
  purchaseHash: Hex | null;
};

const uint = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[1-9]\d{0,77}$/.test(value) &&
  BigInt(value) < 2n ** 256n;
const asset = (value: unknown): value is BridgeAsset =>
  value === "ETH" || value === "USDC";
export const marketFundingKey = (account: string) =>
  `curveball:market-funding:${activeChainId}:${account.toLowerCase()}`;
export const marketFundingEvent = "curveball:market-funding-change";

export function isMarketFundingIntent(
  value: unknown,
): value is MarketFundingIntent {
  return (
    record(value) &&
    value.version === 1 &&
    value.chainId === 4153 &&
    typeof value.account === "string" &&
    isAddress(value.account, { strict: false }) &&
    typeof value.market === "string" &&
    isAddress(value.market, { strict: false }) &&
    typeof value.factory === "string" &&
    isAddress(value.factory, { strict: false }) &&
    typeof value.symbol === "string" &&
    value.symbol.length <= 80 &&
    (value.slug === undefined ||
      (typeof value.slug === "string" &&
        /^[a-z0-9-]{1,120}$/.test(value.slug))) &&
    isHash(value.quoteId) &&
    isSourceChainId(value.sourceChainId) &&
    asset(value.asset) &&
    asset(value.outputAsset) &&
    uint(value.inputAmount) &&
    uint(value.budget) &&
    (value.purpose === "purchase" || value.purpose === "gas") &&
    ["funding", "ready", "buying", "completed"].includes(String(value.phase)) &&
    (value.purchaseHash === null || isHash(value.purchaseHash))
  );
}

export function fundingBudget(minimumOutput: bigint, outputAsset: BridgeAsset) {
  return outputAsset === "ETH"
    ? minimumOutput > NATIVE_GAS_RESERVE
      ? minimumOutput - NATIVE_GAS_RESERVE
      : 0n
    : minimumOutput;
}

export function writeMarketFunding(value: MarketFundingIntent) {
  if (!isMarketFundingIntent(value))
    throw new Error("The saved purchase details are invalid.");
  localStorage.setItem(marketFundingKey(value.account), JSON.stringify(value));
  window.dispatchEvent(new Event(marketFundingEvent));
}

export function clearMarketFunding(account: Address) {
  localStorage.removeItem(marketFundingKey(account));
  window.dispatchEvent(new Event(marketFundingEvent));
}

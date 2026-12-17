import { isAddress, isHex, parseUnits, type Address, type Hex } from "viem";

export type BridgeAsset = "ETH" | "USDC";
export const usdcTokens: Record<SourceChainId, Address> = {
  1: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  8453: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  4153: "0xe436820ba0c69702c1d3e601d421c0ef38262739",
};
const socketTargets = new Set([
  "0x50c4e75a512f2a14a7b304787adf79c4531a5909",
  "0x50cfe7c1938db66a1a6d2e86d36f39fbef3d5c4a",
]);
export function assetSymbol(asset: BridgeAsset, chainId: number) {
  return asset === "USDC" && chainId === 4153 ? "USDC.e" : asset;
}

export const bridgeSources = [
  { id: 8453, name: "Base", explorer: "https://basescan.org" },
  { id: 42161, name: "Arbitrum", explorer: "https://arbiscan.io" },
  { id: 1, name: "Ethereum", explorer: "https://etherscan.io" },
  { id: 4153, name: "RISE", explorer: "https://explorer.risechain.com" },
];
export type SourceChainId = 8453 | 42161 | 1 | 4153;
export type DestinationChainId = 4153 | 1;
export function destinationFor(source: SourceChainId): DestinationChainId {
  return source === 4153 ? 1 : 4153;
}
export function isBridgePair(source: unknown, destination: unknown): source is SourceChainId {
  return isSourceChainId(source) && (destination === destinationFor(source) || (source === 4153 && destination === 4153));
}
export function isSourceChainId(value: unknown): value is SourceChainId {
  return value === 8453 || value === 42161 || value === 1 || value === 4153;
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isHash(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}
const uint = (value: unknown): value is string =>
  typeof value === "string" &&
  /^(0|[1-9]\d{0,77})$/.test(value) &&
  BigInt(value) < 2n ** 256n;
const positive = (value: unknown): value is string =>
  uint(value) && BigInt(value) > 0n;
export function bridgeAmount(value: string, asset: BridgeAsset): bigint | null {
  const decimals = asset === "USDC" ? 6 : 18;
  if (!new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${decimals}})?$`).test(value) || value.length > 78)
    return null;
  const amount = parseUnits(value, decimals);
  return amount > 0n && amount < 2n ** 256n ? amount : null;
}
export const ethAmount = (value: string) => bridgeAmount(value, "ETH");
export type BridgeRoute = {
  quoteId: Hex;
  expiresAt: number;
  sourceChainId: SourceChainId;
  destinationChainId: DestinationChainId;
  address: Address;
  inputAmount: string;
  asset: BridgeAsset;
  outputAsset?: BridgeAsset;
  outputAmount: string;
  minAmountOut: string;
  provider: string;
  estimatedSeconds: number;
  suggested: boolean;
  gasFee: string;
  gasLimit: string;
  fee: { amount: string; symbol: string; decimals: number; bps: number } | null;
  transaction: { to: Address; data: Hex; value: string };
  approval: { token: Address; spender: Address; amount: string } | null;
};
export function isBridgeRoute(value: unknown): value is BridgeRoute {
  if (!record(value) || !record(value.transaction)) return false;
  const tx = value.transaction;
  const fee = value.fee;
  return (
    isHash(value.quoteId) &&
    typeof value.expiresAt === "number" &&
    Number.isSafeInteger(value.expiresAt) &&
    isSourceChainId(value.sourceChainId) &&
    isBridgePair(value.sourceChainId, value.destinationChainId) &&
    typeof value.address === "string" &&
    isAddress(value.address, { strict: false }) &&
    (value.asset === "ETH" || value.asset === "USDC") &&
    (value.outputAsset === undefined || value.outputAsset === "ETH" || value.outputAsset === "USDC") &&
    (value.sourceChainId !== value.destinationChainId || (value.outputAsset !== undefined && value.outputAsset !== value.asset)) &&
    positive(value.inputAmount) &&
    positive(value.outputAmount) &&
    positive(value.minAmountOut) &&
    BigInt(value.minAmountOut) <= BigInt(value.outputAmount) &&
    typeof value.provider === "string" &&
    typeof value.estimatedSeconds === "number" &&
    Number.isFinite(value.estimatedSeconds) &&
    value.estimatedSeconds >= 0 &&
    typeof value.suggested === "boolean" &&
    positive(value.gasFee) &&
    positive(value.gasLimit) &&
    typeof tx.to === "string" &&
    isAddress(tx.to, { strict: false }) &&
    socketTargets.has(tx.to.toLowerCase()) &&
    typeof tx.data === "string" &&
    isHex(tx.data, { strict: true }) &&
    tx.value === (value.asset === "USDC" ? "0" : value.inputAmount) &&
    (value.asset === "ETH"
      ? value.approval === null
      : record(value.approval) &&
        typeof value.approval.token === "string" &&
        value.approval.token.toLowerCase() === usdcTokens[value.sourceChainId].toLowerCase() &&
        typeof value.approval.spender === "string" &&
        isAddress(value.approval.spender, { strict: false }) &&
        socketTargets.has(value.approval.spender.toLowerCase()) &&
        value.approval.spender.toLowerCase() === tx.to.toLowerCase() &&
        value.approval.amount === value.inputAmount) &&
    (fee === null ||
      (record(fee) &&
        uint(fee.amount) &&
        typeof fee.symbol === "string" &&
        typeof fee.decimals === "number" &&
        Number.isInteger(fee.decimals) &&
        fee.decimals >= 0 &&
        fee.decimals <= 36 &&
        typeof fee.bps === "number" &&
        Number.isInteger(fee.bps) &&
        fee.bps >= 0 &&
        fee.bps <= 10000))
  );
}
export const bridgeStatuses = [
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "FAILED",
  "EXPIRED",
  "REFUNDING",
  "REFUNDED",
  "REFUND_FAILED",
  "MANUAL_REVIEW_REQUIRED",
  "UNKNOWN",
] as const;
export type BridgeStatus = (typeof bridgeStatuses)[number];
function isStatus(value: unknown): value is BridgeStatus {
  return bridgeStatuses.some((status) => status === value);
}
export type TransferStatus = {
  quoteId: Hex;
  sourceChainId: SourceChainId;
  destinationChainId: DestinationChainId;
  address: Address;
  status: BridgeStatus;
  sourceHash: Hex | null;
  destinationHash: Hex | null;
};
export function isTransferStatus(value: unknown): value is TransferStatus {
  return (
    record(value) &&
    isHash(value.quoteId) &&
    isBridgePair(value.sourceChainId, value.destinationChainId) &&
    typeof value.address === "string" &&
    isAddress(value.address, { strict: false }) &&
    isStatus(value.status) &&
    (value.sourceHash === null || isHash(value.sourceHash)) &&
    (value.destinationHash === null || isHash(value.destinationHash))
  );
}
export type PendingTransfer = {
  version: 1 | 2;
  asset?: BridgeAsset;
  outputAsset?: BridgeAsset;
  quoteId: Hex;
  address: Address;
  sourceChainId: SourceChainId;
  destinationChainId: DestinationChainId;
  inputAmount: string;
  createdAt: number;
  sourceHash: Hex | null;
};
export function isPendingTransfer(value: unknown): value is PendingTransfer {
  return (
    record(value) &&
    (value.version === 1 || value.version === 2) &&
    (value.version === 1 ? value.asset === undefined : value.asset === "ETH" || value.asset === "USDC") &&
    (value.outputAsset === undefined || value.outputAsset === "ETH" || value.outputAsset === "USDC") &&
    (value.sourceChainId !== value.destinationChainId || (value.outputAsset !== undefined && value.outputAsset !== value.asset)) &&
    isHash(value.quoteId) &&
    typeof value.address === "string" &&
    isAddress(value.address, { strict: false }) &&
    isSourceChainId(value.sourceChainId) &&
    isBridgePair(value.sourceChainId, value.destinationChainId) &&
    positive(value.inputAmount) &&
    typeof value.createdAt === "number" &&
    Number.isSafeInteger(value.createdAt) &&
    value.createdAt > 0 &&
    (value.sourceHash === null || isHash(value.sourceHash))
  );
}
export function transferFinished(status: BridgeStatus | undefined) {
  return status === "COMPLETED" || status === "REFUNDED" || status === "FAILED";
}
export function assertRouteCurrent(
  route: BridgeRoute,
  address: Address,
  chainId: number,
  now = Date.now(),
) {
  if (route.address.toLowerCase() !== address.toLowerCase())
    throw new Error("Your wallet changed. Request a new quote.");
  if (chainId !== route.sourceChainId)
    throw new Error("Switch to the source network before bridging.");
  if (route.expiresAt * 1000 <= now + 10000)
    throw new Error("This quote expired. Request a new quote.");
}
export function reserveGas(fee: bigint, quotedFee: bigint) {
  return ((fee > quotedFee ? fee : quotedFee) * 125n) / 100n;
}

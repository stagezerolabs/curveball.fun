import { isAddress, isHex, parseEther, type Address, type Hex } from "viem";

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
  return isSourceChainId(source) && destination === destinationFor(source);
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
export function ethAmount(value: string): bigint | null {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(value) || value.length > 78)
    return null;
  const amount = parseEther(value);
  return amount > 0n && amount < 2n ** 256n ? amount : null;
}
export type BridgeRoute = {
  quoteId: Hex;
  expiresAt: number;
  sourceChainId: SourceChainId;
  destinationChainId: DestinationChainId;
  address: Address;
  inputAmount: string;
  outputAmount: string;
  minAmountOut: string;
  provider: string;
  estimatedSeconds: number;
  suggested: boolean;
  gasFee: string;
  gasLimit: string;
  fee: { amount: string; symbol: string; decimals: number; bps: number } | null;
  transaction: { to: Address; data: Hex; value: string };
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
    typeof tx.data === "string" &&
    isHex(tx.data, { strict: true }) &&
    tx.value === value.inputAmount &&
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
  version: 1;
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
    value.version === 1 &&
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

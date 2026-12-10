import type { Address, Hex } from "viem";
import {
  assertRouteCurrent,
  reserveGas,
  type BridgeRoute,
  type PendingTransfer,
} from "./model";

type WalletIdentity = {
  address: Address;
  chainId: number;
  connectorId: string;
};
type ExecutionActions = {
  wallet: () => Promise<WalletIdentity>;
  switchChain: (chainId: number) => Promise<unknown>;
  estimate: (route: BridgeRoute) => Promise<{ balance: bigint; fee: bigint }>;
  persist: (transfer: PendingTransfer) => void;
  send: (route: BridgeRoute) => Promise<Hex>;
};
export function isUserRejection(error: unknown): boolean {
  let cause: unknown = error;
  for (
    let depth = 0;
    depth < 8 && cause && typeof cause === "object";
    depth++
  ) {
    if ("code" in cause && cause.code === 4001) return true;
    cause = "cause" in cause ? cause.cause : null;
  }
  return false;
}
export async function executeTransfer(
  route: BridgeRoute,
  actions: ExecutionActions,
) {
  let wallet = await actions.wallet();
  if (wallet.connectorId === "com.risechain.wallet")
    throw new Error(
      "Use a wallet that supports the source network. RISE Wallet bridge signing has not been verified.",
    );
  if (wallet.address.toLowerCase() !== route.address.toLowerCase())
    throw new Error("Your wallet changed. Request a new quote.");
  if (wallet.chainId !== route.sourceChainId)
    await actions.switchChain(route.sourceChainId);
  wallet = await actions.wallet();
  assertRouteCurrent(route, wallet.address, wallet.chainId);
  const cost = await actions.estimate(route);
  if (
    cost.balance <
    BigInt(route.inputAmount) + reserveGas(cost.fee, BigInt(route.gasFee))
  )
    throw new Error(
      "Keep more ETH on the source network for gas, or lower the bridge amount.",
    );
  const latest = await actions.wallet();
  if (latest.connectorId !== wallet.connectorId)
    throw new Error("Your wallet connection changed. Request a new quote.");
  assertRouteCurrent(route, latest.address, latest.chainId);
  const transfer: PendingTransfer = {
    version: 1,
    quoteId: route.quoteId,
    address: route.address,
    sourceChainId: route.sourceChainId,
    destinationChainId: route.destinationChainId,
    inputAmount: route.inputAmount,
    createdAt: Date.now(),
    sourceHash: null,
  };
  actions.persist(transfer);
  const sourceHash = await actions.send(route);
  const submitted = { ...transfer, sourceHash };
  actions.persist(submitted);
  return submitted;
}

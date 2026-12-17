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
  estimate: (route: BridgeRoute) => Promise<{ balance: bigint; fee: bigint; tokenBalance?: bigint; allowance?: bigint; approvalFee?: bigint }>;
  approve?: (route: BridgeRoute) => Promise<void>;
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
  const needsApproval = route.asset === "USDC" && (cost.allowance ?? 0n) < BigInt(route.inputAmount);
  if (route.asset === "USDC" && (cost.tokenBalance ?? 0n) < BigInt(route.inputAmount))
    throw new Error("Your USDC balance is below the bridge amount.");
  if (cost.balance <
    BigInt(route.transaction.value) +
    reserveGas(cost.fee, BigInt(route.gasFee)) +
    (needsApproval ? (cost.approvalFee ?? reserveGas(cost.fee, BigInt(route.gasFee))) : 0n))
    throw new Error(
      "Keep more ETH on the source network for gas, or lower the bridge amount.",
    );
  if (needsApproval) {
    if (!route.approval || !actions.approve)
      throw new Error("This USDC route cannot be approved safely.");
    await actions.approve(route);
    wallet = await actions.wallet();
    assertRouteCurrent(route, wallet.address, wallet.chainId);
    const afterApproval = await actions.estimate(route);
    if ((afterApproval.allowance ?? 0n) < BigInt(route.inputAmount))
      throw new Error("USDC approval has not appeared on the source network. Check the wallet transaction and refresh the quote.");
    if (afterApproval.balance < BigInt(route.transaction.value) + reserveGas(afterApproval.fee, BigInt(route.gasFee)))
      throw new Error("Keep more ETH on the source network for bridge gas.");
  }
  const latest = await actions.wallet();
  if (latest.connectorId !== wallet.connectorId)
    throw new Error("Your wallet connection changed. Request a new quote.");
  assertRouteCurrent(route, latest.address, latest.chainId);
  const transfer: PendingTransfer = {
    version: 2,
    asset: route.asset,
    ...(route.outputAsset ? { outputAsset: route.outputAsset } : {}),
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

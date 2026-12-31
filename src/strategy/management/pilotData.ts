import { isAddress, zeroAddress, type Address, type PublicClient } from "viem";
import { erc20Abi, curveLaunchpadAbi } from "../../sdk/contracts";
import { getWalletSession } from "../../lib/walletSession";
import { socialApiBaseUrl } from "../../social/config";
import { pilotAbi, type PilotDeployment, type PilotPlan } from "../launch/pilotPlan";
import { pilotVaultAbi, same, venueCollateralAbi, type PilotState } from "./pilotActions";

type Row = Record<string, unknown>;
export type PilotVenue = {
  account: Address;
  observedAt: string;
  maintenance: boolean;
  contracts: { collateralManager: Address };
  collateralBalance: string;
  summary: Row;
  position: Row | null;
  positions: Row[];
  positionsComplete: boolean;
  orders: Row[];
  ordersComplete: boolean;
  orderHistory: Row[] | null;
  market: Row & { config: Row };
};

export async function readPilotVenue(plan: PilotPlan, signal?: AbortSignal): Promise<PilotVenue> {
  const session = getWalletSession();
  if (!session || session.expiresAt <= Date.now()) throw new Error("Sign in with an authorized wallet to read RISEx activity.");
  const response = await fetch(`${socialApiBaseUrl}/v1/strategy/pilot/venue`, {
    signal,
    credentials: "omit",
    headers: { Authorization: `Bearer ${session.token}`, "X-Curveball-Wallet-Address": session.address },
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error("RISEx activity requires a signed-in pilot wallet.");
    throw new Error("RISEx account activity is unavailable. Refresh before signing venue or settlement actions.");
  }
  const state = await response.json() as PilotVenue;
  if (!same(state.account, plan.venueAccount) || !isAddress(state.contracts?.collateralManager) ||
      !Number.isFinite(Date.parse(state.observedAt)) || !Array.isArray(state.positions) || !Array.isArray(state.orders)) {
    throw new Error("The RISEx update did not match this pilot.");
  }
  return state;
}

export function venueFlatAndClear(venue: PilotVenue | undefined) {
  return Boolean(venue && !venue.maintenance && venue.positionsComplete && venue.ordersComplete &&
    venue.positions.length === 0 && venue.orders.length === 0 && Date.now() - Date.parse(venue.observedAt) <= 30_000);
}

export async function readLaunchedPilot(client: PublicClient, deployment: PilotDeployment): Promise<PilotPlan | null> {
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const token = await client.readContract({
    address: deployment.launchpad, abi: pilotAbi, functionName: "pilotToken", blockNumber,
  });
  if (same(token, zeroAddress)) return null;
  if (!same(token, deployment.expectedToken)) throw new Error("The launched token differs from the verified pilot deployment.");
  const [policy, name, symbol] = await Promise.all([
    client.readContract({ address: deployment.vault, abi: pilotVaultAbi, functionName: "policies", args: [token], blockNumber }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "name", blockNumber }),
    client.readContract({ address: token, abi: erc20Abi, functionName: "symbol", blockNumber }),
  ]);
  const [account, market, short, allocation, leverage, cap, notional] = policy;
  if (!same(account, deployment.venueAccount) || market !== 1 || allocation !== 0 || leverage !== 10_000 ||
      cap === 0n || cap > BigInt(deployment.maxPilotMarginRaw) || notional !== cap) {
    throw new Error("The launched policy differs from the verified pilot limits.");
  }
  return { ...deployment, expectedToken: token, side: short ? "short" : "long", marginCapRaw: cap.toString(), metadata: { name, symbol } };
}

export async function readPilotState(client: PublicClient, plan: PilotPlan, collateralManager: Address | null) {
  const block = await client.getBlockNumber({ cacheTime: 0 });
  const launch = { address: plan.launchpad, abi: pilotAbi, blockNumber: block } as const;
  const vault = { address: plan.vault, abi: pilotVaultAbi, blockNumber: block } as const;
  const quote = { address: plan.collateral, abi: erc20Abi, blockNumber: block } as const;
  const [token, venueWallet, vaultAddress, creator, collateral, operator, vaultLaunchpad, vaultCollateral] = await Promise.all([
    client.readContract({ ...launch, functionName: "pilotToken" }),
    client.readContract({ ...launch, functionName: "pilotVenueAccount" }),
    client.readContract({ ...launch, functionName: "strategyVault" }),
    client.readContract({ ...launch, functionName: "pilotCreator" }),
    client.readContract({ ...launch, functionName: "quoteToken" }),
    client.readContract({ ...vault, functionName: "operator" }),
    client.readContract({ ...vault, functionName: "launchpad" }),
    client.readContract({ ...vault, functionName: "quoteToken" }),
  ]);
  if (!same(venueWallet, plan.venueAccount) || !same(vaultAddress, plan.vault) || !same(creator, plan.creator) ||
      !same(collateral, plan.collateral) || !same(vaultLaunchpad, plan.launchpad) || !same(vaultCollateral, plan.collateral)) {
    throw new Error("The deployed launchpad and vault do not match this pilot configuration.");
  }
  if (same(token, zeroAddress)) return null;
  if (!same(token, plan.expectedToken)) throw new Error("The launched token differs from the approved pilot.");

  const venue = collateralManager ? { address: collateralManager, abi: venueCollateralAbi, blockNumber: block } as const : null;
  const [policy, balances, creatorBalance, venueWalletBalance, seedAllowance, exitAllowance, pool, depositAllowance, venueBalance, pending] = await Promise.all([
    client.readContract({ ...vault, functionName: "policies", args: [token] }),
    client.readContract({ ...vault, functionName: "marketBalances", args: [token] }),
    client.readContract({ ...quote, functionName: "balanceOf", args: [creator] }),
    client.readContract({ ...quote, functionName: "balanceOf", args: [venueWallet] }),
    client.readContract({ ...quote, functionName: "allowance", args: [creator, plan.vault] }),
    client.readContract({ ...quote, functionName: "allowance", args: [venueWallet, plan.vault] }),
    client.readContract({ ...launch, abi: curveLaunchpadAbi, functionName: "poolOf", args: [token] }),
    collateralManager ? client.readContract({ ...quote, functionName: "allowance", args: [venueWallet, collateralManager] }) : 0n,
    venue ? client.readContract({ ...venue, functionName: "getTokenBalance", args: [venueWallet, collateral] }) : null,
    venue ? client.readContract({ ...venue, functionName: "getPendingWithdrawal", args: [venueWallet, collateral] }).catch(() => null) : null,
  ]);
  const [account, market, short, allocation, leverage, cap, notional] = policy;
  if (!same(account, venueWallet) || market !== 1 || short !== (plan.side === "short") || allocation !== 0 ||
      leverage !== 10_000 || cap !== BigInt(plan.marginCapRaw) || notional !== cap) {
    throw new Error("The on-chain BTC policy differs from the reviewed pilot plan.");
  }
  const [funding, deployed, lossCarry, buybackBudget] = balances;
  return {
    operator, funding, deployed, lossCarry, buybackBudget, creatorBalance, venueWalletBalance,
    seedAllowance, exitAllowance, depositAllowance, venueBalance, pendingWithdrawal: pending?.amount ?? null,
    collateralManager, pool, cap, block,
  } satisfies PilotState;
}

export function readPilotEvents(client: PublicClient, plan: PilotPlan, block: bigint) {
  const first = BigInt(plan.indexFromBlock);
  const fromBlock = block - 2000n > first ? block - 2000n : first;
  if (fromBlock > block) return [];
  return client.getContractEvents({
    abi: pilotVaultAbi,
    address: plan.vault,
    fromBlock, toBlock: block,
    strict: true,
  }).then(logs => logs.filter(log => "token" in log.args && same(log.args.token, plan.expectedToken)).reverse().slice(0, 20));
}

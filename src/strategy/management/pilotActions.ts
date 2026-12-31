import { encodeFunctionData, parseAbi, parseUnits, zeroAddress, type Address, type Hex } from "viem";
import { erc20Abi } from "../../sdk/contracts";
import type { PilotPlan } from "../launch/pilotPlan";

export const pilotVaultAbi = parseAbi([
  "function operator() view returns (address)",
  "function launchpad() view returns (address)",
  "function quoteToken() view returns (address)",
  "function policies(address) view returns (address,uint16,bool,uint16,uint16,uint64,uint64)",
  "function marketBalances(address) view returns (uint256,uint256,uint256,uint256,uint256)",
  "function seed(address token,uint256 amount)",
  "function sendMargin(address token,bytes32 operation,uint256 amount)",
  "function settleExit(address token,bytes32 operation,uint256 returnedQuote,int256 netPnl)",
  "function returnIdleFunding() returns (uint256)",
  "function buyback(address token,bytes32 operation,uint256 amountIn,uint256 minTokensOut,uint256 deadline) returns (uint256)",
  "event SeedDeposited(address indexed token,address indexed creator,uint256 amount)",
  "event MarginSent(address indexed token,bytes32 indexed operation,uint256 amount)",
  "event ExitSettled(address indexed token,bytes32 indexed operation,uint256 returnedQuote,int256 netPnl,uint256 profitAllocated,uint256 lossCarry)",
  "event IdleFundingReturned(address indexed token,address indexed creator,uint256 amount)",
  "event BuybackBurned(address indexed token,address indexed pool,bytes32 indexed operation,uint256 quoteSpent,uint256 burned)",
]);

export const venueCollateralAbi = parseAbi([
  "function deposit(address account,address token,uint256 amount)",
  "function withdraw(address account,address token,uint256 amount)",
  "function getTokenBalance(address account,address token) view returns (int256)",
  "function getPendingWithdrawal(address account,address token) view returns ((uint128 amount,uint64 requestedAt))",
  "function releasePendingWithdrawal(address account,address token)",
]);

export const QUOTE_SCALE = 1_000_000_000_000n;
export const same = (a?: string, b?: string) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

export type PilotState = {
  operator: Address;
  funding: bigint;
  deployed: bigint;
  lossCarry: bigint;
  buybackBudget: bigint;
  creatorBalance: bigint;
  venueWalletBalance: bigint;
  seedAllowance: bigint;
  exitAllowance: bigint;
  depositAllowance: bigint;
  venueBalance: bigint | null;
  pendingWithdrawal: bigint | null;
  collateralManager: Address | null;
  pool: Address;
  cap: bigint;
  block: bigint;
};

export const pilotActions = {
  seed: { label: "Fund the vault", role: "Creator", amount: true, detail: "Move USDC.e from the creator wallet into this token’s vault. Review the exact allowance first." },
  margin: { label: "Send margin to RISEx wallet", role: "Vault operator", amount: true, detail: "Move vault funds to the dedicated wallet and record them as deployed principal. The next action deposits them into RISEx." },
  deposit: { label: "Deposit collateral on RISEx", role: "RISEx wallet owner", amount: true, detail: "Move USDC.e from the dedicated wallet into its venue account. This deposit alone opens no position." },
  withdraw: { label: "Withdraw collateral from RISEx", role: "RISEx wallet owner", amount: true, detail: "After all positions and orders are closed, return available collateral to the dedicated wallet. RISEx may settle directly or queue release." },
  release: { label: "Release pending withdrawal", role: "RISEx wallet owner", amount: false, detail: "Ask RISEx to release the queued withdrawal to the dedicated wallet." },
  approveExit: { label: "Approve returned funds for settlement", role: "RISEx wallet owner", amount: true, detail: "Authorize the vault to pull exactly the amount returned by RISEx. Use the same amount for settlement." },
  settle: { label: "Settle the exit", role: "Vault operator", amount: true, detail: "The vault pulls the returned funds and calculates how much is returned principal, outstanding loss, or eligible buyback budget." },
  returnIdle: { label: "Return idle funding to creator", role: "Creator", amount: false, detail: "Return all idle funding once no principal remains deployed. Any eligible buyback budget stays in the vault." },
  buyback: { label: "Buy back and burn", role: "Vault operator", amount: true, detail: "Spend part of the settled buyback budget in the token’s graduated Icarus pool. The vault checks liquidity and its price limits before burning the output." },
} as const;

export type PilotAction = keyof typeof pilotActions;
export type PilotCall = {
  to: Address; data: Hex; account: Address; title: string; amount: bigint | null; netPnl?: bigint;
  beneficiary?: { label: string; address: Address };
};

export function requiredPilotWallet(action: PilotAction, plan: PilotPlan, state: PilotState) {
  const role = pilotActions[action].role;
  return role === "Creator" ? plan.creator : role === "Vault operator" ? state.operator : plan.venueAccount;
}

export function pilotAmount(value: string, decimals = 6) {
  const input = value.trim();
  if (!/^(0|[1-9][0-9]{0,29})(\.[0-9]+)?$/.test(input) || (input.split(".")[1]?.length ?? 0) > decimals) {
    throw new Error(`Enter a decimal amount with at most ${decimals} decimal places.`);
  }
  return parseUnits(input, decimals);
}

export function preparePilotCall(
  action: PilotAction, plan: PilotPlan, state: PilotState,
  input: { amountText: string; minTokensText: string; flatAndClear: boolean; reconciled: boolean; operation: Hex; deadline: bigint },
): PilotCall {
  const { amountText, minTokensText, flatAndClear, reconciled, operation, deadline } = input;
  const { funding, deployed, buybackBudget, cap, collateralManager, venueBalance, venueWalletBalance } = state;
  const { vault, collateral, venueAccount, expectedToken: token } = plan;
  const amount = pilotActions[action].amount ? pilotAmount(amountText) : 0n;
  const account = requiredPilotWallet(action, plan, state);
  const title = pilotActions[action].label;
  const receive = {
    seed: vault, margin: venueAccount, deposit: venueAccount, withdraw: venueAccount, release: venueAccount,
    approveExit: vault, settle: vault, returnIdle: plan.creator, buyback: state.pool,
  }[action];
  const tx = (to: Address, data: Hex, value: bigint | null = amount, netPnl?: bigint): PilotCall =>
    ({ to, data, account, title, amount: value, netPnl, beneficiary: {
      label: action === "deposit" ? "RISEx account credited" : action === "buyback" ? "Icarus pool" : "Funds recipient",
      address: receive,
    } });
  const approval = (spender: Address): PilotCall => ({
    ...tx(collateral, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] })),
    title: "Approve exact USDC.e allowance",
    beneficiary: { label: "Spender approved", address: spender },
  });
  const requireFlat = () => {
    if (!flatAndClear || venueBalance === null) throw new Error("Refresh RISEx. This step needs a confirmed flat account with zero open orders.");
  };
  if (pilotActions[action].amount && amount === 0n && action !== "settle") throw new Error("Enter an amount greater than zero.");

  switch (action) {
    case "seed":
      if (amount > state.creatorBalance || amount + funding + deployed > cap) throw new Error("The amount exceeds your available wallet balance or remaining pilot capacity.");
      return state.seedAllowance !== amount ? approval(vault) : tx(vault, encodeFunctionData({ abi: pilotVaultAbi, functionName: "seed", args: [token, amount] }));
    case "margin":
      requireFlat();
      if (deployed || venueBalance !== 0n || amount > funding || amount > cap) throw new Error("Finish the current funding cycle first. Available vault funding and the pilot cap limit the next transfer.");
      return tx(vault, encodeFunctionData({ abi: pilotVaultAbi, functionName: "sendMargin", args: [token, operation, amount] }));
    case "deposit":
      requireFlat();
      if (!collateralManager || venueBalance === null || venueBalance < 0n || amount > venueWalletBalance ||
          venueBalance + amount * QUOTE_SCALE > deployed * QUOTE_SCALE || (state.pendingWithdrawal ?? 0n) > 0n) {
        throw new Error("The deposit exceeds the wallet balance or the margin recorded by the vault, or a withdrawal is pending.");
      }
      return state.depositAllowance !== amount ? approval(collateralManager) : tx(collateralManager, encodeFunctionData({
        abi: venueCollateralAbi, functionName: "deposit", args: [venueAccount, collateral, amount],
      }));
    case "withdraw":
      requireFlat();
      if (!collateralManager || venueBalance === null || amount * QUOTE_SCALE > venueBalance || (state.pendingWithdrawal ?? 0n) > 0n) {
        throw new Error("The withdrawal exceeds venue collateral or a withdrawal is already pending.");
      }
      return tx(collateralManager, encodeFunctionData({ abi: venueCollateralAbi, functionName: "withdraw", args: [venueAccount, collateral, amount] }));
    case "release":
      if (!collateralManager || !state.pendingWithdrawal) throw new Error("RISEx has no confirmed pending withdrawal to release.");
      return tx(collateralManager, encodeFunctionData({ abi: venueCollateralAbi, functionName: "releasePendingWithdrawal", args: [venueAccount, collateral] }));
    case "approveExit":
    case "settle": {
      requireFlat();
      if (!reconciled || deployed === 0n || amount > venueWalletBalance || (venueBalance ?? 0n) >= QUOTE_SCALE ||
          (state.pendingWithdrawal ?? 0n) > 0n || (amount === 0n && venueWalletBalance > 0n)) {
        throw new Error("Reconcile fills, funding, fees and withdrawals first. The account must have no withdrawable collateral and the wallet must hold the amount being settled.");
      }
      if (action === "approveExit") return approval(vault);
      if (amount !== 0n && amount !== state.exitAllowance) throw new Error("The RISEx wallet must approve this exact returned amount first.");
      const netPnl = amount - deployed;
      return tx(vault, encodeFunctionData({ abi: pilotVaultAbi, functionName: "settleExit", args: [token, operation, amount, netPnl] }), amount, netPnl);
    }
    case "returnIdle":
      if (deployed || !funding) throw new Error("Idle funding is available after the vault settles all deployed principal.");
      return tx(vault, encodeFunctionData({ abi: pilotVaultAbi, functionName: "returnIdleFunding" }), funding);
    case "buyback": {
      const maxTranche = buybackBudget / 4n || 1n;
      const minTokens = pilotAmount(minTokensText, 18);
      if (state.pool === zeroAddress || amount > buybackBudget || amount > maxTranche || minTokens <= 0n) {
        throw new Error("A buyback needs a graduated pool, available budget, a positive minimum token output, and a spend within the vault’s tranche limit.");
      }
      return tx(vault, encodeFunctionData({ abi: pilotVaultAbi, functionName: "buyback", args: [token, operation, amount, minTokens, deadline] }));
    }
  }
}

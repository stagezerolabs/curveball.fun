import { expect, test } from "bun:test";
import { decodeFunctionData, zeroAddress, type Address, type Hex } from "viem";
import { erc20Abi } from "../../sdk/contracts";
import type { PilotPlan } from "../launch/pilotPlan";
import { pilotAmount, pilotVaultAbi, preparePilotCall, QUOTE_SCALE, venueCollateralAbi, type PilotState } from "./pilotActions";

const addr = (digit: string) => `0x${digit.repeat(40)}` as Address;
const plan: PilotPlan = {
  chainId: 4153, creator: addr("1"), venueAccount: addr("2"), vault: addr("3"), collateral: addr("4"),
  launchpad: addr("5"), expectedToken: addr("6"), inviteHash: `0x${"a".repeat(64)}`, indexFromBlock: "1",
  side: "long", marginCapRaw: "10000000", maxLaunchFeeRaw: "1000000", metadata: { name: "Test", symbol: "TEST" },
};
const state: PilotState = {
  operator: addr("7"), collateralManager: addr("8"), funding: 0n, deployed: 0n, lossCarry: 0n,
  buybackBudget: 0n, creatorBalance: 10_000_000n, venueWalletBalance: 0n, seedAllowance: 0n, exitAllowance: 0n,
  depositAllowance: 0n, venueBalance: 0n, pendingWithdrawal: 0n, pool: zeroAddress, block: 1n, cap: 10_000_000n,
};
const operation: Hex = `0x${"b".repeat(64)}`;
const input = { amountText: "5", minTokensText: "", flatAndClear: true, reconciled: false, operation, deadline: 123n };

test("accepts exact multi-digit and decimal amounts without rounding", () => {
  expect(pilotAmount("10.123456")).toBe(10_123_456n);
  expect(() => pilotAmount("10.1234567")).toThrow("decimal places");
});

test("seed and deposit use exact spender allowances and distinct wallets", () => {
  const approval = preparePilotCall("seed", plan, { ...state, seedAllowance: 9_000_000n }, input);
  expect(approval.account).toBe(plan.creator);
  expect(decodeFunctionData({ abi: erc20Abi, data: approval.data }).args).toEqual([plan.vault, 5_000_000n]);
  const funded = { ...state, deployed: 5_000_000n, depositAllowance: 5_000_000n, venueWalletBalance: 5_000_000n };
  const deposit = preparePilotCall("deposit", plan, funded, input);
  expect(deposit.account).toBe(plan.venueAccount);
  expect(deposit.to).toBe(state.collateralManager!);
  expect(decodeFunctionData({ abi: venueCollateralAbi, data: deposit.data }).args).toEqual([plan.venueAccount, plan.collateral, 5_000_000n]);
  expect(() => preparePilotCall("deposit", plan, { ...funded, venueBalance: QUOTE_SCALE }, input)).toThrow("exceeds");
});

test("settlement needs a clear venue and the exact returning allowance", () => {
  const exited = { ...state, deployed: 6_000_000n, venueWalletBalance: 5_000_000n, exitAllowance: 5_000_000n };
  expect(() => preparePilotCall("settle", plan, exited, input)).toThrow("Reconcile");
  expect(() => preparePilotCall("settle", plan, exited, { ...input, reconciled: true, flatAndClear: false })).toThrow("flat");
  expect(() => preparePilotCall("settle", plan, { ...exited, pendingWithdrawal: 1n }, { ...input, reconciled: true })).toThrow("Reconcile");
  const settle = preparePilotCall("settle", plan, exited, { ...input, reconciled: true });
  expect(settle.account).toBe(state.operator);
  expect(decodeFunctionData({ abi: pilotVaultAbi, data: settle.data }).args).toEqual([plan.expectedToken, operation, 5_000_000n, -1_000_000n]);
});

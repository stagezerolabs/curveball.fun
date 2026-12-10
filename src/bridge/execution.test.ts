import { describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";
import fixture from "../../services/backend/tests/api/bridge/fixtures/base-eth-quote.json";
import usdcFixture from "../../services/backend/tests/api/bridge/fixtures/ethereum-usdc-quote.json";
import { normalizeQuote } from "../../services/backend/src/api/features/bridge/socket.mjs";
import { executeTransfer, isUserRejection } from "./execution";
import {
  ethAmount,
  isBridgeRoute,
  isPendingTransfer,
  reserveGas,
  transferFinished,
  type BridgeRoute,
  type PendingTransfer,
} from "./model";

function route(): BridgeRoute {
  const raw = structuredClone(fixture);
  raw.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
  const result: unknown = normalizeQuote(raw, {
    sourceChainId: 8453,
    destinationChainId: 4153,
    address: raw.result.userAddress,
    amount: raw.result.input.amount,
  }).routes[0];
  if (!isBridgeRoute(result)) throw new Error("Invalid quote fixture");
  return result;
}
function usdcRoute(): BridgeRoute {
  const raw = structuredClone(usdcFixture);
  raw.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
  const result: unknown = normalizeQuote(raw, {
    sourceChainId: 1,
    destinationChainId: 4153,
    address: raw.result.userAddress,
    amount: raw.result.input.amount,
    asset: "USDC",
  }).routes[0];
  if (!isBridgeRoute(result)) throw new Error("Invalid USDC quote fixture");
  return result;
}
const txHash: Hex = `0x${"11".repeat(32)}`;
const otherAddress: Address = "0x0000000000000000000000000000000000000001";
function harness(selected: BridgeRoute) {
  const persisted: PendingTransfer[] = [];
  let sent = 0;
  let chainId = 8453;
  const actions = {
    wallet: async () => ({
      address: selected.address,
      chainId,
      connectorId: "injected",
    }),
    switchChain: async (next: number) => {
      chainId = next;
    },
    estimate: async () => ({ balance: 10n ** 18n, fee: 10n ** 13n }),
    approve: async () => {},
    persist: (value: PendingTransfer) => {
      persisted.push(value);
    },
    send: async () => {
      sent++;
      return txHash;
    },
  };
  return {
    actions,
    persisted,
    sends: () => sent,
    setChain: (value: number) => {
      chainId = value;
    },
  };
}
describe("bridge transaction behavior", () => {
  test("USDC approval confirms before bridge submission and preserves the asset", async () => {
    const selected = usdcRoute();
    const h = harness(selected);
    h.setChain(1);
    let allowance = 0n;
    let approved = false;
    h.actions.estimate = async () => ({ balance: 10n ** 18n, fee: 10n ** 13n, tokenBalance: 20_000_000n, allowance, approvalFee: 10n ** 13n });
    h.actions.approve = async () => { approved = true; allowance = BigInt(selected.inputAmount); };
    h.actions.send = async () => { expect(approved).toBe(true); return txHash; };
    const result = await executeTransfer(selected, h.actions);
    expect(result.asset).toBe("USDC");
    expect(result.version).toBe(2);
  });
  test("USDC balance below the quote never requests approval", async () => {
    const selected = usdcRoute();
    const h = harness(selected);
    h.setChain(1);
    let approvals = 0;
    h.actions.estimate = async () => ({ balance: 10n ** 18n, fee: 10n ** 13n, tokenBalance: 1n, allowance: 0n, approvalFee: 10n ** 13n });
    h.actions.approve = async () => { approvals++; };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow("USDC balance");
    expect(approvals).toBe(0);
    expect(h.persisted).toEqual([]);
  });
  test("persists recovery data before sending and saves the returned hash", async () => {
    const selected = route();
    const h = harness(selected);
    h.actions.send = async () => {
      expect(h.persisted).toHaveLength(1);
      expect(h.persisted[0].sourceHash).toBeNull();
      return txHash;
    };
    const submitted = await executeTransfer(selected, h.actions);
    expect(h.persisted).toHaveLength(2);
    expect(submitted.sourceHash).toBe(txHash);
    expect(isPendingTransfer(JSON.parse(JSON.stringify(submitted)))).toBe(true);
  });
  test("switches to the origin before estimation and submission", async () => {
    const selected = route();
    const h = harness(selected);
    h.setChain(4153);
    h.actions.estimate = async () => {
      expect((await h.actions.wallet()).chainId).toBe(8453);
      return { balance: 10n ** 18n, fee: 1n };
    };
    await executeTransfer(selected, h.actions);
    expect(h.sends()).toBe(1);
  });
  test("cancelled network switching never persists or sends", async () => {
    const selected = route();
    const h = harness(selected);
    h.setChain(4153);
    h.actions.switchChain = async () => {
      throw { code: 4001 };
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toMatchObject({
      code: 4001,
    });
    expect(h.sends()).toBe(0);
    expect(h.persisted).toEqual([]);
  });
  test("gas reserve prevents spending the full native balance", async () => {
    const selected = route();
    const h = harness(selected);
    h.actions.estimate = async () => ({
      balance: BigInt(selected.inputAmount),
      fee: 1n,
    });
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow("gas");
    expect(h.sends()).toBe(0);
    expect(h.persisted).toEqual([]);
  });
  test("account changes during estimation prevent submission", async () => {
    const selected = route();
    const h = harness(selected);
    let changed = false;
    h.actions.wallet = async () => ({
      address: changed ? otherAddress : selected.address,
      chainId: 8453,
      connectorId: "injected",
    });
    h.actions.estimate = async () => {
      changed = true;
      return { balance: 10n ** 18n, fee: 1n };
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "wallet changed",
    );
    expect(h.sends()).toBe(0);
  });
  test("connection changes during estimation prevent submission", async () => {
    const selected = route();
    const h = harness(selected);
    let changed = false;
    h.actions.wallet = async () => ({
      address: selected.address,
      chainId: 8453,
      connectorId: changed ? "new-wallet" : "injected",
    });
    h.actions.estimate = async () => {
      changed = true;
      return { balance: 10n ** 18n, fee: 1n };
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "connection changed",
    );
    expect(h.sends()).toBe(0);
  });
  test("quote expiry during estimation prevents submission", async () => {
    const selected = route();
    const h = harness(selected);
    h.actions.estimate = async () => {
      selected.expiresAt = 1;
      return { balance: 10n ** 18n, fee: 1n };
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "expired",
    );
    expect(h.sends()).toBe(0);
  });
  test("storage failure prevents a transaction without recovery data", async () => {
    const selected = route();
    const h = harness(selected);
    h.actions.persist = () => {
      throw new Error("Storage disabled");
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "Storage disabled",
    );
    expect(h.sends()).toBe(0);
  });
  test("an ambiguous send failure retains recovery data and never retries", async () => {
    const selected = route();
    const h = harness(selected);
    let sends = 0;
    h.actions.send = async () => {
      sends++;
      throw new Error("RPC timeout");
    };
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "RPC timeout",
    );
    expect(h.persisted).toHaveLength(1);
    expect(sends).toBe(1);
  });
  test("RISE Wallet cannot enter an unverified source-chain flow", async () => {
    const selected = route();
    const h = harness(selected);
    h.actions.wallet = async () => ({
      address: selected.address,
      chainId: 8453,
      connectorId: "com.risechain.wallet",
    });
    await expect(executeTransfer(selected, h.actions)).rejects.toThrow(
      "not been verified",
    );
    expect(h.sends()).toBe(0);
  });
  test("only an explicit user rejection releases pre-submission recovery", () => {
    expect(isUserRejection({ cause: { code: 4001 } })).toBe(true);
    expect(isUserRejection(new Error("Network failed"))).toBe(false);
  });
  test("uses a buffer on the larger actual or provider fee estimate", () => {
    expect(reserveGas(100n, 200n)).toBe(250n);
    expect(reserveGas(400n, 200n)).toBe(500n);
  });
  test.each([
    "0",
    "-1",
    "1e3",
    "0.0000000000000000001",
    "1.2.3",
    " 1",
    "01",
    "Infinity",
  ])("rejects ambiguous ETH input %s", (value) =>
    expect(ethAmount(value)).toBeNull(),
  );
  test("parses wei without floating point rounding", () =>
    expect(ethAmount("0.123456789012345678")).toBe(123456789012345678n));
  test("keeps refunds, expiry, and unknown outcomes unresolved", () => {
    expect(transferFinished("COMPLETED")).toBe(true);
    expect(transferFinished("REFUNDED")).toBe(true);
    for (const status of [
      "EXPIRED",
      "REFUNDING",
      "UNKNOWN",
      "MANUAL_REVIEW_REQUIRED",
    ] as const)
      expect(transferFinished(status)).toBe(false);
  });
  test("invalid saved identities cannot become recoverable transfers", () => {
    expect(
      isPendingTransfer({
        version: 1,
        quoteId: txHash,
        address: otherAddress,
        sourceChainId: 1,
        destinationChainId: 1,
        inputAmount: "1",
        createdAt: Date.now(),
        sourceHash: null,
      }),
    ).toBe(false);
    expect(isPendingTransfer(null)).toBe(false);
  });
});

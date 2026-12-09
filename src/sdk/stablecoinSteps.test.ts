import { expect, test } from "bun:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  keccak256,
  parseAbi,
  stringToHex,
} from "viem";
import { createConfig, createConnector, http } from "wagmi";
import { mainnet } from "viem/chains";
import {
  createStablecoinStepSdk,
  type StablecoinStepFlow,
} from "./stablecoinSteps";
import { defineCurveballDeployment } from "./curveballSdk";
import { curveLaunchpadAbi } from "./contracts";
import { PendingTransactionError } from "./sdk";
import type {
  createStablecoinBuySdk,
  StablecoinBuyQuote,
} from "./stablecoinBuy";
import { parseStablecoinStepFlow } from "../lib/stablecoinStepStorage";

const account = getAddress("0x0000000000000000000000000000000000000001");
const token = getAddress("0x0000000000000000000000000000000000000002");
const launchpad = getAddress("0x0000000000000000000000000000000000000003");
const asset = getAddress("0x0000000000000000000000000000000000000004");
const weth = getAddress("0x0000000000000000000000000000000000000005");
const router = getAddress("0x0000000000000000000000000000000000000006");
const transferAbi = parseAbi([
  "event Transfer(address indexed from,address indexed to,uint256 value)",
]);
const quote: StablecoinBuyQuote = {
  chainId: 31337,
  launchpad,
  account,
  paymentAsset: asset,
  token,
  amountIn: 1_000_000n,
  quotedWeth: 1_000_000_000_000_000n,
  wethBudget: 995_000_000_000_000n,
  quotedWethSpent: 995_000_000_000_000n,
  quotedWethRemainder: 5_000_000_000_000n,
  quotedTokens: 1_000_000n,
  minimumTokens: 970_000n,
  deadline: 1n,
};
function fixture() {
  const config = createConfig({
    chains: [mainnet],
    transports: { [mainnet.id]: http() },
  });
  const connector = config._internal.connectors.setup(
    createConnector(() => ({
      id: "ordinary-wallet",
      name: "Ordinary wallet",
      type: "mock",
      connect: async () => {
        throw new Error("unused");
      },
      disconnect: async () => {},
      getAccounts: async () => [account],
      getChainId: async () => 31337,
      getProvider: async () => ({}),
      isAuthorized: async () => true,
      onAccountsChanged() {},
      onChainChanged() {},
      onDisconnect() {},
    })),
  );
  const state = {
    writes: [] as string[],
    failBuy: false,
    pendingSwap: false,
    pendingBuy: false,
    currentAccount: account,
    curveOutput: 1_000_000n,
    flow: {
      quote,
      stage: "approve-stable",
      pendingHash: null,
    } as StablecoinStepFlow,
    stable: quote.amountIn,
    weth: 500_000_000_000_000_000n,
  };
  const receipts = new Map();
  const actions = {
    getAccount: () => ({
      address: state.currentAccount,
      chainId: 31337,
      connector,
    }),
    readContract: async (
      _: unknown,
      request: { address: string; functionName: string },
    ) => {
      if (request.functionName === "allowance") return 0n;
      if (request.functionName === "balanceOf")
        return request.address === asset ? state.stable : state.weth;
      if (request.functionName === "previewBuyFor")
        return { tokensOut: state.curveOutput, spent: quote.wethBudget };
      if (request.functionName === "market") return { state: 1 };
      if (request.functionName === "paused") return false;
      throw Error("Unexpected read");
    },
    simulateContract: async (_: unknown, request: { functionName: string }) => {
      if (request.functionName === "buy" && state.failBuy)
        throw Error("User rejected the buy");
      return { request, result: true };
    },
    writeContract: async (
      _: unknown,
      request: { functionName: string; args: readonly unknown[] },
    ) => {
      state.writes.push(request.functionName);
      const hash = keccak256(stringToHex(String(state.writes.length)));
      const logs = [];
      if (request.functionName === "swapExactTokensForTokens") {
        expect(request.args[0]).toBe(1_000_000n);
        expect(request.args[1]).toBe(quote.wethBudget);
        state.stable = 0n;
        state.weth += quote.quotedWeth;
        logs.push({
          address: weth,
          topics: encodeEventTopics({
            abi: transferAbi,
            eventName: "Transfer",
            args: { from: router, to: account },
          }),
          data: encodeAbiParameters([{ type: "uint256" }], [quote.quotedWeth]),
        });
      }
      if (request.functionName === "buy") {
        expect(request.args[1]).toBe(quote.wethBudget);
        expect(request.args[2]).toBe(state.flow.quote.minimumTokens);
        state.weth -= quote.wethBudget;
        logs.push({
          address: launchpad,
          topics: encodeEventTopics({
            abi: curveLaunchpadAbi,
            eventName: "Trade",
            args: { token, trader: account },
          }),
          data: encodeAbiParameters(
            [
              { type: "bool" },
              ...Array.from({ length: 7 }, () => ({ type: "uint256" })),
            ],
            [
              true,
              quote.wethBudget,
              1_000_000n,
              0n,
              0n,
              0n,
              10_000_000n,
              1_000_000n,
            ],
          ),
        });
      }
      receipts.set(hash, {
        transactionHash: hash,
        status: "success",
        logs,
        swap: request.functionName === "swapExactTokensForTokens",
        buy: request.functionName === "buy",
      });
      return hash;
    },
    waitForTransactionReceipt: async (
      _: unknown,
      { hash }: { hash: string },
    ) => {
      const receipt = receipts.get(hash);
      if (
        (state.pendingSwap && receipt.swap) ||
        (state.pendingBuy && receipt.buy)
      )
        throw Error("timeout");
      return receipt;
    },
    getTransactionReceipt: async (_: unknown, { hash }: { hash: string }) => {
      const receipt = receipts.get(hash);
      if (
        (state.pendingSwap && receipt.swap) ||
        (state.pendingBuy && receipt.buy)
      )
        throw Error("not found");
      return receipt;
    },
  } as unknown as Parameters<typeof createStablecoinStepSdk>[3];
  const atomic = {
    route: { asset, weth, router },
    verifyRoute: async () => {},
  } as unknown as ReturnType<typeof createStablecoinBuySdk>;
  const sdk = createStablecoinStepSdk(
    config,
    defineCurveballDeployment({ chainId: 31337, launchpad }),
    atomic,
    actions,
  );
  return {
    sdk,
    state,
    run: () =>
      sdk.run(state.flow, (next) => {
        state.flow = next;
      }),
  };
}

test("a regular wallet approves, swaps through Icarus, and buys without batching", async () => {
  const f = fixture();
  const result = await f.run();
  expect(f.state.writes).toEqual([
    "approve",
    "swapExactTokensForTokens",
    "approve",
    "buy",
  ]);
  expect(result.trade.trader).toBe(account);
  expect(f.state.weth).toBe(500_005_000_000_000_000n);
});

test("after a cancelled buy, resuming uses the confirmed WETH and never swaps again", async () => {
  const f = fixture();
  f.state.failBuy = true;
  await expect(f.run()).rejects.toThrow("User rejected");
  expect(f.state.flow.stage).toBe("buy");
  expect(f.state.flow.pendingHash).toBeNull();
  expect(f.state.stable).toBe(0n);
  f.state.failBuy = false;
  await f.run();
  expect(
    f.state.writes.filter((name) => name === "swapExactTokensForTokens"),
  ).toHaveLength(1);
  expect(f.state.writes.filter((name) => name === "buy")).toHaveLength(1);
});

test("a timed-out swap is checked by hash on resume, without resubmission", async () => {
  const f = fixture();
  f.state.pendingSwap = true;
  await expect(f.run()).rejects.toBeInstanceOf(PendingTransactionError);
  expect(f.state.flow.stage).toBe("swap");
  expect(f.state.flow.pendingHash).not.toBeNull();
  f.state.pendingSwap = false;
  await f.run();
  expect(
    f.state.writes.filter((name) => name === "swapExactTokensForTokens"),
  ).toHaveLength(1);
});

test("step progress round-trips through session storage, including bigint amounts", async () => {
  const f = fixture();
  f.state.failBuy = true;
  await expect(f.run()).rejects.toThrow();
  const json = JSON.stringify(f.state.flow, (_, value) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  expect(parseStablecoinStepFlow(JSON.parse(json))).toEqual(f.state.flow);
  expect(parseStablecoinStepFlow({ stage: "buy", quote: {} })).toBeNull();
});

test("a timed-out curve buy is confirmed on resume without buying twice", async () => {
  const f = fixture();
  f.state.pendingBuy = true;
  await expect(f.run()).rejects.toBeInstanceOf(PendingTransactionError);
  expect(f.state.flow.stage).toBe("buy");
  expect(f.state.flow.pendingHash).not.toBeNull();
  f.state.pendingBuy = false;
  await f.run();
  expect(f.state.writes.filter((name) => name === "buy")).toHaveLength(1);
});

test("changing wallets blocks progress before another transaction is sent", async () => {
  const f = fixture();
  f.state.currentAccount = token;
  await expect(f.run()).rejects.toThrow("Reconnect");
  expect(f.state.writes).toHaveLength(0);
});

test("refreshing a post-swap quote changes only the curve minimum", async () => {
  const f = fixture();
  f.state.failBuy = true;
  await expect(f.run()).rejects.toThrow();
  f.state.curveOutput = 900_000n;
  const refreshed = await f.sdk.refresh(f.state.flow);
  expect(refreshed.stage).toBe("buy");
  expect(refreshed.quote.minimumTokens).toBe(873_000n);
  expect(refreshed.quote.amountIn).toBe(quote.amountIn);
  expect(
    f.state.writes.filter((name) => name === "swapExactTokensForTokens"),
  ).toHaveLength(1);
});

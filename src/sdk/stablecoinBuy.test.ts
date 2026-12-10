import { expect, test } from "bun:test";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  keccak256,
} from "viem";
import { createConfig, createConnector, http } from "wagmi";
import { mainnet } from "viem/chains";
import * as wagmiActions from "wagmi/actions";
import { defineCurveballDeployment } from "./curveballSdk";
import { curveLaunchpadAbi, erc20Abi, icarusSwapAdapterAbi } from "./contracts";
import {
  buildStablecoinBuyCalls,
  createStablecoinBuySdk,
  PendingStablecoinBuyError,
  stablecoinRouterAbi,
  supportsAtomicBuy,
  type StablecoinRoute,
} from "./stablecoinBuy";

const account = getAddress("0x0000000000000000000000000000000000000001");
const token = getAddress("0x0000000000000000000000000000000000000002");
const launchpad = getAddress("0x0000000000000000000000000000000000000003");
const adapter = getAddress("0x0000000000000000000000000000000000000008");
const bytecode = "0x60006000";
const route: StablecoinRoute = {
  chainId: 31337,
  asset: "0x0000000000000000000000000000000000000004",
  weth: "0x0000000000000000000000000000000000000005",
  factory: "0x0000000000000000000000000000000000000006",
  router: "0x0000000000000000000000000000000000000007",
  symbol: "USDC",
  decimals: 6,
  routerCodeHash: keccak256(bytecode),
};
const deployment = defineCurveballDeployment({ chainId: 31337, launchpad });
const config = createConfig({
  chains: [mainnet],
  transports: { [mainnet.id]: http() },
});
const hash = keccak256("0x1234");

function fixture(pooled = false) {
  const currentDeployment = pooled
    ? defineCurveballDeployment({ chainId: 31337, launchpad, swapAdapter: adapter, swapAdapterCodeHash: keccak256(bytecode) })
    : deployment;
  const connector = config._internal.connectors.setup(
    createConnector(() => ({
      id: "test-wallet",
      name: "Test wallet",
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
    account,
    chainId: 31337,
    atomic: true,
    balance: 100_000_000n,
    paused: false,
    code: bytecode,
    marketState: pooled ? 3 : 1,
    timeout: false,
    switchedDuringCheck: false,
    missingTrade: false,
    receiptStatus: "success",
    statusAtomic: true,
    status: "success",
    sends: 0,
    sent: null as Parameters<typeof wagmiActions.sendCalls>[1] | null,
  };
  const actions = {
    getAccount: () => ({
      address: state.account,
      connector,
      chainId: state.chainId,
    }),
    getBytecode: async () => state.code,
    readContract: async (
      _: unknown,
      request: { functionName: string; args?: readonly unknown[] },
    ) => {
      switch (request.functionName) {
        case "defaultFactory":
        case "icarusFactory":
          return route.factory;
        case "weth":
        case "quoteToken":
          return route.weth;
        case "launchpad":
          return launchpad;
        case "poolOf":
          return token;
        case "quoteExactIn":
          return 2_000_000n;
        case "getPool":
          return token;
        case "isPaused":
          return state.paused;
        case "decimals":
          return 6;
        case "market":
          return { creator: account, state: state.marketState };
        case "getAmountsOut":
          return [100_000_000n, 1_000_000_000_000_000n];
        case "previewBuyFor": {
          expect(request.args?.[1]).toBe(account);
          expect(request.args?.[2]).toBe(995_000_000_000_000n);
          return { tokensOut: 1_000_000n, spent: 990_000_000_000_000n };
        }
        case "balanceOf":
          return state.balance;
        default:
          throw new Error(`Unexpected read: ${request.functionName}`);
      }
    },
    getCapabilities: async () => {
      if (state.switchedDuringCheck) state.account = token;
      return { atomic: { status: state.atomic ? "supported" : "unsupported" } };
    },
    sendCalls: async (
      _: unknown,
      request: Parameters<typeof wagmiActions.sendCalls>[1],
    ) => {
      state.sends++;
      state.sent = request;
      return { id: "batch-1" };
    },
    waitForCallsStatus: async () => {
      if (state.timeout) throw new Error("timeout");
      return {
        status: state.status,
        atomic: state.statusAtomic,
        chainId: 31337,
        receipts: [{ transactionHash: hash }],
      };
    },
    getTransactionReceipt: async () => ({
      transactionHash: hash,
      status: state.receiptStatus,
      logs: state.missingTrade
        ? []
        : [
            {
              address: pooled ? adapter : launchpad,
              topics: pooled
                ? encodeEventTopics({ abi: icarusSwapAdapterAbi, eventName: "SwapExecuted", args: { token, trader: account, pool: token } })
                : encodeEventTopics({ abi: curveLaunchpadAbi, eventName: "Trade", args: { token, trader: account } }),
              data: pooled
                ? encodeAbiParameters([{ type: "bool" }, { type: "uint256" }, { type: "uint256" }], [true, 995_000_000_000_000n, 2_000_000n])
                : encodeAbiParameters(
                [
                  { type: "bool" },
                  ...Array.from({ length: 8 }, () => ({ type: "uint256" })),
                ],
                [
                  true,
                  995_000_000_000_000n,
                  1_000_000n,
                  0n,
                  0n,
                  0n,
                  0n,
                  0n,
                  0n,
                ],
              ),
            },
          ],
    }),
  } as unknown as Parameters<typeof createStablecoinBuySdk>[3];
  const sdk = createStablecoinBuySdk(config, currentDeployment, route, actions);
  return {
    sdk,
    state,
    quote: () => sdk.quoteBuy({ token, amountIn: 100_000_000n, venue: pooled ? "pool" : "curve" }),
  };
}

test("quotes in six-decimal stablecoin units and reserves WETH conversion slippage", async () => {
  const f = fixture();
  const quote = await f.quote();
  expect(quote.amountIn).toBe(100_000_000n);
  expect(quote.wethBudget).toBe(995_000_000_000_000n);
  expect(quote.minimumTokens).toBe(975_000n);
  expect(quote.quotedWethRemainder).toBe(10_000_000_000_000n);
  expect(Object.isFrozen(quote)).toBe(true);
});

test("graduated USDC.e buy quotes and executes through the verified Icarus adapter", async () => {
  const f = fixture(true);
  const quote = await f.quote();
  expect(quote.venue).toBe("pool");
  expect(quote.quotedTokens).toBe(2_000_000n);
  expect(quote.minimumTokens).toBe(1_950_000n);
  const calls = buildStablecoinBuyCalls(route, quote, adapter);
  expect(calls[6].to).toBe(adapter);
  expect(decodeFunctionData({ abi: icarusSwapAdapterAbi, data: calls[6].data }).args).toEqual([
    token, true, quote.wethBudget, quote.minimumTokens, quote.deadline,
  ]);
  const result = await f.sdk.buy(quote);
  expect(result.trade.tokenAmount).toBe(2_000_000n);
  expect(result.trade.trader).toBe(account);
});

test("accepts atomic-ready wallets while rejecting wallets without atomic guarantees", () => {
  expect(supportsAtomicBuy("ready")).toBe(true);
  expect(supportsAtomicBuy("supported")).toBe(true);
  expect(supportsAtomicBuy("unsupported")).toBe(false);
  expect(supportsAtomicBuy(undefined)).toBe(false);
});

test("builds a wallet-directed swap, capped buy, and allowance cleanup", async () => {
  const f = fixture();
  const quote = await f.quote();
  const calls = buildStablecoinBuyCalls(route, quote);
  expect(calls).toHaveLength(8);
  const swap = decodeFunctionData({
    abi: stablecoinRouterAbi,
    data: calls[2].data,
  });
  expect(swap.functionName).toBe("swapExactTokensForTokens");
  expect(swap.args).toEqual([
    quote.amountIn,
    quote.wethBudget,
    [
      {
        from: route.asset,
        to: route.weth,
        stable: false,
        factory: route.factory,
      },
    ],
    account,
    quote.deadline,
  ]);
  const buy = decodeFunctionData({
    abi: curveLaunchpadAbi,
    data: calls[6].data,
  });
  expect(buy.args).toEqual([
    token,
    quote.wethBudget,
    quote.minimumTokens,
    quote.deadline,
  ]);
  for (const index of [0, 3, 4, 7]) {
    expect(
      decodeFunctionData({ abi: erc20Abi, data: calls[index].data }).args?.[1],
    ).toBe(0n);
  }
});

test("submits atomically with sequential fallback disabled and verifies the actual Trade receipt", async () => {
  const f = fixture();
  const result = await f.sdk.buy(await f.quote());
  expect(f.state.sent?.forceAtomic).toBe(true);
  expect(f.state.sent?.experimental_fallback).toBe(false);
  expect(f.state.sent?.account).toBe(account);
  expect(result.trade.trader).toBe(account);
  expect(result.hash).toBe(hash);
});

for (const [name, mutate, message] of [
  [
    "unsupported batching",
    (s: ReturnType<typeof fixture>["state"]) => {
      s.atomic = false;
    },
    "atomic stablecoin buy",
  ],
  [
    "insufficient stablecoins",
    (s: ReturnType<typeof fixture>["state"]) => {
      s.balance = 1n;
    },
    "balance is too low",
  ],
  [
    "account changed during preflight",
    (s: ReturnType<typeof fixture>["state"]) => {
      s.switchedDuringCheck = true;
    },
    "wallet changed",
  ],
  [
    "wrong wallet chain",
    (s: ReturnType<typeof fixture>["state"]) => {
      s.chainId = 1;
    },
    "Switch your wallet",
  ],
] as const) {
  test(`rejects ${name} before submitting`, async () => {
    const f = fixture();
    const quote = await f.quote();
    mutate(f.state);
    await expect(f.sdk.buy(quote)).rejects.toThrow(message);
    expect(f.state.sends).toBe(0);
  });
}

test("rejects expired and foreign quotes before submitting", async () => {
  const f = fixture();
  const quote = await f.quote();
  await expect(f.sdk.buy({ ...quote, deadline: 1n })).rejects.toThrow(
    "Refresh",
  );
  await expect(f.sdk.buy({ ...quote, account: token })).rejects.toThrow(
    "another wallet",
  );
  await expect(f.sdk.buy({ ...quote, launchpad: token })).rejects.toThrow(
    "another wallet",
  );
  await expect(f.sdk.buy({ ...quote, paymentAsset: token })).rejects.toThrow(
    "another wallet",
  );
  expect(f.state.sends).toBe(0);
});

test("rejects changed router code, a paused pool, and closed curves", async () => {
  const f = fixture();
  f.state.code = "0x6001";
  await expect(f.quote()).rejects.toThrow("bytecode verification");
  f.state.code = bytecode;
  f.state.paused = true;
  await expect(f.quote()).rejects.toThrow("paused");
  f.state.paused = false;
  f.state.marketState = 3;
  await expect(f.quote()).rejects.toThrow("not open");
});

test("preserves the submitted batch ID on timeout and does not resubmit", async () => {
  const f = fixture();
  f.state.timeout = true;
  try {
    await f.sdk.buy(await f.quote());
    throw new Error("Expected an uncertain submission");
  } catch (error) {
    expect(error).toBeInstanceOf(PendingStablecoinBuyError);
    if (error instanceof PendingStablecoinBuyError)
      expect(error.batchId).toBe("batch-1");
  }
  expect(f.state.sends).toBe(1);
});

test("rechecks a submitted buy after timeout without sending another batch", async () => {
  const f = fixture();
  const quote = await f.quote();
  const submitted: string[] = [];
  const phases: string[] = [];
  f.state.timeout = true;
  await expect(
    f.sdk.buy(quote, {
      onSubmitted: (id) => submitted.push(id),
      onProgress: (phase) => phases.push(phase),
    }),
  ).rejects.toBeInstanceOf(PendingStablecoinBuyError);
  expect(submitted).toEqual(["batch-1"]);
  expect(phases).toEqual(["preparing", "tradeWallet", "tradeConfirming"]);
  f.state.timeout = false;
  const confirmed = await f.sdk.confirmBuy(quote, submitted[0]);
  expect(confirmed.hash).toBe(hash);
  expect(f.state.sends).toBe(1);
});

test("does not report success without a matching Trade event or atomic status", async () => {
  const f = fixture();
  const quote = await f.quote();
  f.state.missingTrade = true;
  await expect(f.sdk.buy(quote)).rejects.toBeInstanceOf(
    PendingStablecoinBuyError,
  );
  f.state.missingTrade = false;
  f.state.statusAtomic = false;
  await expect(f.sdk.buy(quote)).rejects.toBeInstanceOf(
    PendingStablecoinBuyError,
  );
});

test("reports an atomic revert and treats non-atomic failure as uncertain", async () => {
  const f = fixture();
  const quote = await f.quote();
  f.state.status = "failure";
  await expect(f.sdk.buy(quote)).rejects.toThrow("reverted");
  f.state.statusAtomic = false;
  await expect(f.sdk.buy(quote)).rejects.toBeInstanceOf(
    PendingStablecoinBuyError,
  );
});

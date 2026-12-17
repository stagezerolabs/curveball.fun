import { expect, test } from "bun:test";
import {
  encodeAbiParameters,
  encodeEventTopics,
  keccak256,
  parseEther,
  WaitForTransactionReceiptTimeoutError,
  type Address,
  type Hash,
  type Log,
  type TransactionReceipt,
} from "viem";
import type { Config } from "wagmi";
import {
  createCurveballSdk,
  quoteFirstBuy,
  CURVE_SUPPLY,
  TOKEN_SUPPLY,
} from "./sdk";
import {
  defineCurveballDeployment,
  maximumLaunchFee,
  RISE_TESTNET_CHAIN_ID,
  RISE_USDC_E,
} from "./curveballSdk";
import type { WagmiActions } from "./sdk";
import { curveLaunchpadAbi } from "./contracts";

const wallet = "0x0000000000000000000000000000000000000001" as Address;
const token = "0x0000000000000000000000000000000000000003" as Address;
const quote = "0x0000000000000000000000000000000000000005" as Address;
const pool = "0x0000000000000000000000000000000000000004" as Address;
const factory = "0x0000000000000000000000000000000000000006" as Address;
const adapter = "0x0000000000000000000000000000000000000007" as Address;
const adapterBytecode = "0x60016000" as const;
const hash = `0x${"ab".repeat(32)}` as Hash;
const uri =
  "ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
const deployment = defineCurveballDeployment({
  chainId: RISE_TESTNET_CHAIN_ID,
  launchpad: "0x0000000000000000000000000000000000000002",
  slippageBps: 300,
  deadlineSeconds: 300,
});
const market = {
  creator: wallet,
  feeBps: 75,
  creatorShareBps: 5_000,
  buybackShareBps: 2_500,
  taxBps: 0,
  state: 1,
  virtualToken: TOKEN_SUPPLY,
  virtualQuote: 2_500_000_000_000_000n,
  initialVirtualQuote: 2_500_000_000_000_000n,
  realQuote: 0n,
  readyAt: 0,
  pool: "0x0000000000000000000000000000000000000000",
};

function tradeLog(
  isBuy: boolean,
  quoteAmount: bigint,
  tokenAmount: bigint,
  virtualToken: bigint,
  virtualQuote: bigint,
) {
  return {
    address: deployment.launchpad,
    topics: encodeEventTopics({
      abi: curveLaunchpadAbi,
      eventName: "Trade",
      args: { token, trader: wallet },
    }),
    data: encodeAbiParameters(
      [
        { type: "bool" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
      ],
      [isBuy, quoteAmount, tokenAmount, 3n, 2n, 0n, virtualToken, virtualQuote],
    ),
  } as unknown as Log;
}

function launchLog() {
  return {
    address: deployment.launchpad,
    topics: encodeEventTopics({
      abi: curveLaunchpadAbi,
      eventName: "LaunchCreated",
      args: { token, creator: wallet },
    }),
    data: encodeAbiParameters(
      [
        { type: "string" },
        { type: "string" },
        { type: "string" },
        { type: "uint16" },
        { type: "uint16" },
        { type: "uint16" },
        { type: "uint16" },
      ],
      ["Test", "TST", uri, 75, 5_000, 2_500, 0],
    ),
  } as unknown as Log;
}

/** Reads the launchpad's launch policy plus any overrides. */
function reads(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    market,
    quoteToken: quote,
    quoteLaunchFee: [0n, parseEther("2000"), 0n],
    graduationTarget: parseEther("0.01"),
    SUPPLY: TOKEN_SUPPLY,
    CURVE_SUPPLY,
    walletCapBps: 500,
    feeDefaults: [75, 5_000, 2_500, 50],
    ...overrides,
  };
  return async (_config: unknown, request: { functionName: string }) => {
    if (!(request.functionName in values))
      throw new Error(`Unexpected ${request.functionName}`);
    const value = values[request.functionName];
    return typeof value === "function" ? value() : value;
  };
}

test("first-buy quote respects a five-percent curve wallet cap", () => {
  expect(
    quoteFirstBuy(
      parseEther("100"),
      parseEther("4"),
      75,
      0,
      1_000_000_000n * 10n ** 18n,
      800_000_000n * 10n ** 18n,
      9_900,
      500,
    ),
  ).toBe(40_000_000n * 10n ** 18n);
});

test("a graduated market quotes the canonical Icarus pool and rejects a paused factory", async () => {
  let paused = false;
  const actions = {
    readContract: reads({
      market: { ...market, state: 3, pool },
      icarusFactory: factory,
      getPool: pool,
      isPaused: () => paused,
      token0: quote,
      token1: token,
      getAmountOut: 1_000n,
    }),
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);
  expect(await sdk.quotePoolTrade("buy", token, pool, 100n)).toBe(1_000n);
  paused = true;
  await expect(sdk.quotePoolTrade("buy", token, pool, 100n)).rejects.toThrow(
    "Icarus pool swaps are currently paused",
  );
});

test("pool buy approves only the bytecode-pinned adapter and uses the displayed quote as minOut", async () => {
  const poolDeployment = defineCurveballDeployment({
    chainId: RISE_TESTNET_CHAIN_ID,
    launchpad: deployment.launchpad,
    swapAdapter: adapter,
    swapAdapterCodeHash: keccak256(adapterBytecode),
    slippageBps: 300,
  });
  const simulations: Array<{
    address?: Address;
    functionName: string;
    args?: readonly unknown[];
  }> = [];
  let approved = false;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBytecode: async () => adapterBytecode,
    getBalance: async () => ({ value: 10n ** 18n }),
    readContract: reads({
      market: { ...market, state: 3, pool },
      icarusFactory: factory,
      getPool: pool,
      isPaused: false,
      token0: quote,
      token1: token,
      getAmountOut: 1_000n,
      launchpad: deployment.launchpad,
      balanceOf: 0n,
      allowance: () => (approved ? 100n : 0n),
    }),
    simulateContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      simulations.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () => ({ status: "success", logs: [] }),
  } as unknown as WagmiActions;
  const result = await createCurveballSdk(
    {} as Config,
    poolDeployment,
    actions,
  ).tradePool("buy", token, pool, 100n, undefined, 1_000n);
  expect(simulations.map((request) => request.functionName)).toEqual([
    "deposit",
    "approve",
    "swapExactIn",
  ]);
  expect(simulations[1].args).toEqual([adapter, 100n]);
  expect(simulations[2].address).toBe(adapter);
  expect(simulations[2].args?.slice(0, 4)).toEqual([token, true, 100n, 970n]);
  expect(result.minimumOutput).toBe(970n);
  expect(result.marketState).toBeNull();
});

test("a spoofed adapter bytecode cannot receive a pool-trade approval", async () => {
  const poolDeployment = defineCurveballDeployment({
    chainId: RISE_TESTNET_CHAIN_ID,
    launchpad: deployment.launchpad,
    swapAdapter: adapter,
    swapAdapterCodeHash: keccak256(adapterBytecode),
  });
  let walletSpendingStarted = false;
  const actions = {
    getBytecode: async () => "0x6002",
    getAccount: () => {
      walletSpendingStarted = true;
      throw new Error("Wallet should not be opened");
    },
  } as unknown as WagmiActions;
  await expect(
    createCurveballSdk({} as Config, poolDeployment, actions).tradePool(
      "buy",
      token,
      pool,
      100n,
      undefined,
      1_000n,
    ),
  ).rejects.toThrow("failed bytecode verification");
  expect(walletSpendingStarted).toBe(false);
});

test("buy progress follows each wallet prompt and its network confirmation, approving the launchpad", async () => {
  const phases: string[] = [];
  const simulations: Array<{
    functionName: string;
    args?: readonly unknown[];
    address?: Address;
  }> = [];
  let approved = false;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBalance: async () => ({ value: 10n ** 18n }),
    readContract: reads({
      balanceOf: 0n,
      allowance: () => (approved ? 100n : 0n),
      previewBuyFor: {
        tokensOut: 100n,
        spent: 100n,
        curveQuote: 99n,
        fee: 1n,
        tax: 0n,
      },
    }),
    simulateContract: async (
      _config: unknown,
      request: {
        functionName: string;
        args?: readonly unknown[];
        address?: Address;
      },
    ) => {
      simulations.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () => ({ status: "success", logs: [] }),
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).trade("buy", token, 100n, (phase) => phases.push(phase));
  expect(phases).toEqual([
    "preparing",
    "wrapWallet",
    "wrapConfirming",
    "approveWallet",
    "approveConfirming",
    "tradeWallet",
    "tradeConfirming",
  ]);
  expect(simulations.map((call) => call.functionName)).toEqual([
    "deposit",
    "approve",
    "buy",
  ]);
  expect(simulations[1].args).toEqual([deployment.launchpad, 100n]);
  expect(simulations[2].address).toBe(deployment.launchpad);
  expect(simulations[2].args?.slice(0, 3)).toEqual([token, 100n, 97n]);
  expect(result.wrappedAmount).toBe(100n);
});

test("a funded purchase rejects a market quote below the reviewed minimum before sending", async () => {
  let sent = false;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBalance: async () => ({ value: 10n ** 18n }),
    readContract: reads({ balanceOf: 100n, allowance: 100n, previewBuyFor: { tokensOut: 50n, spent: 100n, curveQuote: 99n, fee: 1n, tax: 0n } }),
    writeContract: async () => { sent = true; return hash; },
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);
  await expect(sdk.trade("buy", token, 100n, undefined, 100n)).rejects.toThrow("market price moved");
  expect(sent).toBe(false);
});

test("sell all for ETH approves the full balance, sells, then unwraps only the sale proceeds", async () => {
  const balance = 123n;
  const net = 45n;
  const calls: Array<{
    functionName: string;
    args?: readonly unknown[];
    address?: Address;
  }> = [];
  let approved = false;
  const saleReceipt = {
    status: "success",
    logs: [tradeLog(false, net, balance, 900n, 100n)],
  } as unknown as TransactionReceipt;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({
      balanceOf: balance,
      allowance: () => (approved ? balance : 0n),
      previewSell: { net, gross: 50n, fee: 3n, tax: 2n },
    }),
    simulateContract: async (
      _config: unknown,
      request: {
        functionName: string;
        args?: readonly unknown[];
        address?: Address;
      },
    ) => {
      calls.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () =>
      calls.at(-1)?.functionName === "sell"
        ? saleReceipt
        : { status: "success", logs: [] },
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).sellAllForEth(token, quote);
  expect(result.amount).toBe(net);
  expect(result.sale.marketState).toEqual({
    sold: TOKEN_SUPPLY - 900n,
    virtualQuote: 100n,
    virtualToken: 900n,
  });
  expect(calls.map((call) => call.functionName)).toEqual([
    "approve",
    "sell",
    "withdraw",
  ]);
  expect(calls[0].address).toBe(token);
  expect(calls[0].args).toEqual([deployment.launchpad, balance]);
  expect(calls[1].args?.slice(0, 2)).toEqual([token, balance]);
  expect(calls[2].address).toBe(quote);
  expect(calls[2].args).toEqual([net]);
});

test("a rejected unwrap reports the confirmed sale and can be retried without selling twice", async () => {
  const net = 45n;
  const writes: string[] = [];
  const phases: string[] = [];
  let rejectUnwrap = true;
  const saleReceipt = {
    status: "success",
    logs: [tradeLog(false, net, 123n, 900n, 100n)],
  } as unknown as TransactionReceipt;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({
      balanceOf: 123n,
      allowance: 123n,
      previewSell: { net, gross: 50n, fee: 3n, tax: 2n },
    }),
    simulateContract: async (_config: unknown, request: object) => ({
      request,
    }),
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      writes.push(request.functionName);
      if (request.functionName === "withdraw" && rejectUnwrap)
        throw new Error("User rejected unwrap");
      return hash;
    },
    waitForTransactionReceipt: async () =>
      writes.at(-1) === "sell" ? saleReceipt : { status: "success", logs: [] },
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);
  let saleAmount: bigint | undefined;
  await expect(
    sdk.sellAllForEth(token, quote, (phase, amount) => {
      phases.push(phase);
      if (phase === "sold") saleAmount = amount;
    }),
  ).rejects.toThrow("User rejected unwrap");

  expect(saleAmount).toBe(net);
  expect(phases).toContain("sold");
  rejectUnwrap = false;
  await sdk.unwrapWeth(saleAmount!, quote);
  expect(writes).toEqual(["sell", "withdraw", "withdraw"]);
});

test("a missing launch transaction cannot leave confirmation waiting forever", async () => {
  let receiptChecked = false;
  let requestedTimeout: number | undefined;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads(),
    simulateContract: async () => ({ request: {} }),
    writeContract: async () => hash,
    waitForTransactionReceipt: async (
      _config: unknown,
      options: { timeout?: number },
    ) => {
      requestedTimeout = options.timeout;
      if (!options.timeout) return new Promise<never>(() => {});
      throw new WaitForTransactionReceiptTimeoutError({ hash });
    },
    getTransactionReceipt: async () => {
      receiptChecked = true;
      throw new Error("Transaction not found");
    },
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);

  const outcome = await Promise.race([
    sdk
      .createToken({ name: "Test", symbol: "TST", uri, maxLaunchFeeWei: 0n })
      .then(
        () => "confirmed",
        (error: Error) => error.name,
      ),
    new Promise<string>((resolve) =>
      setTimeout(() => resolve("still waiting"), 100),
    ),
  ]);

  expect(outcome).toBe("PendingTransactionError");
  expect(receiptChecked).toBe(true);
  expect(requestedTimeout).toBe(120_000);
});

test("a receipt found after the waiter fails still completes the launch", async () => {
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads(),
    simulateContract: async () => ({ request: {} }),
    writeContract: async () => hash,
    waitForTransactionReceipt: async () => {
      throw new WaitForTransactionReceiptTimeoutError({ hash });
    },
    getTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).createToken({ name: "Test", symbol: "TST", uri, maxLaunchFeeWei: 0n });
  expect(result.token).toBe(token);
  expect(result.creator).toBe(wallet);
  expect(result.hash).toBe(hash);
});

test("a reverted receipt found after the waiter fails is reported as a failure", async () => {
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads(),
    simulateContract: async () => ({ request: {} }),
    writeContract: async () => hash,
    waitForTransactionReceipt: async () => {
      throw new WaitForTransactionReceiptTimeoutError({ hash });
    },
    getTransactionReceipt: async () => ({ status: "reverted", logs: [] }),
  } as unknown as WagmiActions;

  await expect(
    createCurveballSdk({} as Config, deployment, actions).createToken({
      name: "Test",
      symbol: "TST",
      uri,
      maxLaunchFeeWei: 0n,
    }),
  ).rejects.toThrow(`Transaction ${hash} reverted.`);
});

test("a launch wraps and approves the fee plus the first buy, then calls launch once", async () => {
  const fee = parseEther("0.001");
  const initialBuy = parseEther("0.003");
  const simulations: Array<{
    functionName: string;
    args?: readonly unknown[];
    value?: bigint;
  }> = [];
  let approved = false;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBalance: async () => ({ value: 10n ** 18n }),
    readContract: reads({
      quoteLaunchFee: [fee, parseEther("2000"), 0n],
      balanceOf: 0n,
      allowance: () => (approved ? fee + initialBuy : 0n),
    }),
    simulateContract: async (
      _config: unknown,
      request: {
        functionName: string;
        args?: readonly unknown[];
        value?: bigint;
      },
    ) => {
      simulations.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).launchAndBuy(
    { name: "Test", symbol: "TST", uri, maxLaunchFeeWei: fee },
    initialBuy,
  );
  expect(simulations.map((request) => request.functionName)).toEqual([
    "deposit",
    "approve",
    "launch",
  ]);
  expect(simulations[0].value).toBe(fee + initialBuy);
  expect(simulations[1].args).toEqual([deployment.launchpad, fee + initialBuy]);
  const expectedMinOut =
    (quoteFirstBuy(
      initialBuy,
      parseEther("0.01"),
      75,
      0,
      TOKEN_SUPPLY,
      CURVE_SUPPLY,
      9_900,
      500,
    ) *
      9_700n) /
    10_000n;
  expect(simulations[2].args).toEqual([
    { name: "Test", symbol: "TST", uri },
    0,
    initialBuy,
    expectedMinOut,
    fee,
  ]);
  expect(result.minimumOutput).toBe(expectedMinOut);
});

test("oracle launch approves the reviewed cap and passes it to the contract", async () => {
  const fee = parseEther("0.0006");
  const cap = maximumLaunchFee(fee);
  const initialBuy = parseEther("0.003");
  let approved = false;
  const requests: Array<{
    functionName: string;
    args?: readonly unknown[];
    value?: bigint;
  }> = [];
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBalance: async () => ({ value: 1n * 10n ** 18n }),
    readContract: reads({
      quoteLaunchFee: [fee, parseEther("1666"), 1_795_539_000_000_000_000n],
      balanceOf: 0n,
      allowance: () => (approved ? cap + initialBuy : 0n),
    }),
    simulateContract: async (
      _config: unknown,
      request: {
        functionName: string;
        args?: readonly unknown[];
        value?: bigint;
      },
    ) => {
      requests.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string },
    ) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;
  const oracleDeployment = defineCurveballDeployment({
    chainId: RISE_TESTNET_CHAIN_ID,
    launchpad: deployment.launchpad,
  });
  await createCurveballSdk(
    {} as Config,
    oracleDeployment,
    actions,
  ).launchAndBuy(
    { name: "Test", symbol: "TST", uri, maxLaunchFeeWei: cap },
    initialBuy,
  );
  expect(requests.map((request) => request.functionName)).toEqual([
    "deposit",
    "approve",
    "launch",
  ]);
  expect(requests[0].value).toBe(cap + initialBuy);
  expect(requests[1].args).toEqual([deployment.launchpad, cap + initialBuy]);
  expect(requests[2].args?.at(-1)).toBe(cap);
});

test("oracle launch rejects a quote above the reviewed cap before asking for funds", async () => {
  const fee = parseEther("0.0007");
  const reviewedCap = maximumLaunchFee(parseEther("0.0006"));
  let simulated = false;
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({
      quoteLaunchFee: [fee, parseEther("1428"), 1_795_539_000_000_000_000n],
    }),
    simulateContract: async () => {
      simulated = true;
      return { request: {} };
    },
  } as unknown as WagmiActions;
  const oracleDeployment = defineCurveballDeployment({
    chainId: RISE_TESTNET_CHAIN_ID,
    launchpad: deployment.launchpad,
  });
  await expect(
    createCurveballSdk({} as Config, oracleDeployment, actions).createToken({
      name: "Test",
      symbol: "TST",
      uri,
      maxLaunchFeeWei: reviewedCap,
    }),
  ).rejects.toThrow("The launch fee changed");
  expect(simulated).toBe(false);
});

test("a launch retry reuses WETH after wrapping when approval was rejected", async () => {
  const fee = parseEther("0.001");
  const initialBuy = parseEther("0.003");
  const total = fee + initialBuy;
  let wethBalance = parseEther("0.002");
  let approvalAttempts = 0;
  let approved = false;
  const simulations: Array<{ functionName: string; value?: bigint }> = [];
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    getBalance: async () => ({ value: parseEther("0.01") }),
    readContract: reads({
      quoteLaunchFee: [fee, parseEther("2000"), 0n],
      balanceOf: () => wethBalance,
      allowance: () => (approved ? total : 0n),
    }),
    simulateContract: async (
      _config: unknown,
      request: { functionName: string; value?: bigint },
    ) => {
      simulations.push(request);
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { functionName: string; value?: bigint },
    ) => {
      if (request.functionName === "deposit")
        wethBalance += request.value ?? 0n;
      if (request.functionName === "approve") {
        approvalAttempts++;
        if (approvalAttempts === 1) throw new Error("User rejected approval");
        approved = true;
      }
      return hash;
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);

  await expect(
    sdk.launchAndBuy(
      { name: "Test", symbol: "TST", uri, maxLaunchFeeWei: fee },
      initialBuy,
    ),
  ).rejects.toThrow("User rejected approval");
  expect(wethBalance).toBe(total);
  await sdk.launchAndBuy(
    { name: "Test", symbol: "TST", uri, maxLaunchFeeWei: fee },
    initialBuy,
  );
  expect(simulations.map(({ functionName }) => functionName)).toEqual([
    "deposit",
    "approve",
    "approve",
    "launch",
  ]);
  expect(simulations[0].value).toBe(total - parseEther("0.002"));
});

test("launch limits come from the launchpad: tax cap and a required metadata URI", async () => {
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads(),
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);
  await expect(
    sdk.createToken({ name: "Test", symbol: "TST", uri, creatorTaxBps: 51 }),
  ).rejects.toThrow("0–0.5%");
  await expect(
    sdk.createToken({ name: "Test", symbol: "TST", uri: "" }),
  ).rejects.toThrow("metadata URI is required");
});

test("claims and keeper actions go to the singleton that owns them", async () => {
  const escrow = "0x00000000000000000000000000000000000000e1" as Address;
  const buybackTreasury =
    "0x00000000000000000000000000000000000000e3" as Address;
  const locker = "0x00000000000000000000000000000000000000e2" as Address;
  const pool = "0x00000000000000000000000000000000000000f1" as Address;
  const calls: Array<{
    address: Address;
    functionName: string;
    args: readonly unknown[];
  }> = [];
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({ escrow, locker, buybackTreasury, tokenOf: token }),
    simulateContract: async (
      _config: unknown,
      request: {
        address: Address;
        functionName: string;
        args: readonly unknown[];
      },
    ) => {
      calls.push(request);
      return { request };
    },
    writeContract: async () => hash,
    waitForTransactionReceipt: async () => ({ status: "success", logs: [] }),
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, deployment, actions);

  await sdk.claimEscrow(quote);
  await sdk.claimPoolFees(pool);
  await sdk.buyback();
  await sdk.graduate(token);
  await sdk.abortGraduation(token);
  expect(
    calls.map(({ address, functionName, args }) => [
      address,
      functionName,
      args,
    ]),
  ).toEqual([
    [escrow, "claim", [quote]],
    [locker, "claim", [pool]],
    [buybackTreasury, "buyback", []],
    [deployment.launchpad, "graduate", [token]],
    [deployment.launchpad, "abortGraduation", [token]],
  ]);
});

test("a wallet whose provider is still on chain 1 is switched before the launch is sent", async () => {
  // The connected wallet provider starts on chain 1 while Wagmi's cached connection can already say RISE.
  let providerChainId = 1;
  const switched: number[] = [];
  const actions = {
    getAccount: () => ({
      address: wallet,
      chainId: RISE_TESTNET_CHAIN_ID,
      connector: { getChainId: async () => providerChainId },
    }),
    switchChain: async (_config: Config, { chainId }: { chainId: number }) => {
      switched.push(chainId);
      providerChainId = chainId;
      return { id: chainId };
    },
    readContract: reads(),
    simulateContract: async () => ({ request: {} }),
    writeContract: async () => {
      if (providerChainId !== RISE_TESTNET_CHAIN_ID) {
        throw new Error(
          `The current chain of the wallet (id: ${providerChainId}) does not match the target chain for the transaction (id: ${RISE_TESTNET_CHAIN_ID} – RISE Testnet).`,
        );
      }
      return hash;
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).createToken({ name: "Test", symbol: "TST", uri, maxLaunchFeeWei: 0n });
  expect(switched).toEqual([RISE_TESTNET_CHAIN_ID]);
  expect(result.token).toBe(token);
});

test("a launch rechecks the same wallet connector when its provider changes before signing", async () => {
  let providerChainId: number = RISE_TESTNET_CHAIN_ID;
  const connector = {
    uid: "launch-wallet",
    getChainId: async () => providerChainId,
  };
  const switched: Array<{ chainId: number; connector?: unknown }> = [];
  const actions = {
    getAccount: () => ({
      address: wallet,
      chainId: RISE_TESTNET_CHAIN_ID,
      connector,
    }),
    switchChain: async (
      _config: Config,
      request: { chainId: number; connector?: unknown },
    ) => {
      switched.push(request);
      if (request.connector === connector) providerChainId = request.chainId;
      return { id: request.chainId };
    },
    readContract: reads(),
    simulateContract: async (_config: unknown, request: object) => {
      // The wallet provider can finish initializing after the SDK's initial check and fall back to chain 1.
      providerChainId = 1;
      return { request };
    },
    writeContract: async (
      _config: unknown,
      request: { connector?: unknown },
    ) => {
      if (
        request.connector !== connector ||
        providerChainId !== RISE_TESTNET_CHAIN_ID
      ) {
        throw new Error(
          `The current chain of the wallet (id: ${providerChainId}) does not match the target chain for the transaction (id: ${RISE_TESTNET_CHAIN_ID} – undefined).`,
        );
      }
      return hash;
    },
    waitForTransactionReceipt: async () => ({
      status: "success",
      logs: [launchLog()],
    }),
  } as unknown as WagmiActions;

  const result = await createCurveballSdk(
    {} as Config,
    deployment,
    actions,
  ).createToken({ name: "Test", symbol: "TST", uri, maxLaunchFeeWei: 0n });
  expect(switched).toEqual([{ chainId: RISE_TESTNET_CHAIN_ID, connector }]);
  expect(result.token).toBe(token);
});

test("USDC.e launch approves the fixed fee and initial buy in micro-USDC without wrapping", async () => {
  const fee = 1_000_000n;
  const firstBuy = 25_000_000n;
  const approval = fee + firstBuy;
  let approved = false;
  const calls: Array<{ functionName: string; address: Address; args: readonly unknown[] }> = [];
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({
      quoteToken: RISE_USDC_E,
      quoteLaunchFee: fee,
      graduationTarget: 8_000_000_000n,
      balanceOf: approval,
      allowance: () => approved ? approval : 0n,
    }),
    simulateContract: async (_config: unknown, request: typeof calls[number]) => {
      calls.push(request);
      return { request };
    },
    writeContract: async (_config: unknown, request: typeof calls[number]) => {
      if (request.functionName === "approve") approved = true;
      return hash;
    },
    waitForTransactionReceipt: async () => ({ status: "success", logs: [launchLog()] }),
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, { ...deployment, quoteKind: "usdc" }, actions);

  const result = await sdk.launchAndBuy({ name: "Test", symbol: "TST", uri, maxLaunchFeeWei: fee }, firstBuy);
  expect(result.token).toBe(token);
  expect(calls.map((call) => [call.functionName, call.address])).toEqual([
    ["approve", RISE_USDC_E],
    ["launch", deployment.launchpad],
  ]);
  expect(calls[0].args).toEqual([deployment.launchpad, approval]);
  expect(calls[1].args.slice(2)).toEqual([firstBuy, result.minimumOutput, fee]);
});

test("USDC.e curve buys with an insufficient token balance never request a wrap", async () => {
  const actions = {
    getAccount: () => ({ address: wallet, chainId: RISE_TESTNET_CHAIN_ID }),
    readContract: reads({ quoteToken: RISE_USDC_E, balanceOf: 1_000_000n }),
    getBalance: () => { throw new Error("USDC.e buy attempted to wrap ETH"); },
  } as unknown as WagmiActions;
  const sdk = createCurveballSdk({} as Config, { ...deployment, quoteKind: "usdc" }, actions);
  await expect(sdk.trade("buy", token, 2_000_000n)).rejects.toThrow("token balance is too low");
});

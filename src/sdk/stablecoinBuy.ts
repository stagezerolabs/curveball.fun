import {
  encodeFunctionData,
  getAddress,
  keccak256,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import {
  getAccount,
  getBytecode,
  getCapabilities,
  getTransactionReceipt,
  readContract,
  sendCalls,
  waitForCallsStatus,
} from "wagmi/actions";
import type { Config } from "wagmi";
import type { TradeProgress } from "./sdk";
import { decodeEventLog } from "viem";
import {
  applySlippage,
  createDeadline,
  type CurveballDeployment,
} from "./curveballSdk";
import { curveLaunchpadAbi, erc20Abi, icarusFactoryAbi, icarusSwapAdapterAbi } from "./contracts";

export const stablecoinRouterAbi = parseAbi([
  "function defaultFactory() view returns (address)",
  "function weth() view returns (address)",
  "function getAmountsOut(uint256 amountIn, (address from, address to, bool stable, address factory)[] routes) view returns (uint256[] amounts)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable, address factory)[] routes, address to, uint256 deadline) returns (uint256[] amounts)",
]);

export type StablecoinRoute = Readonly<{
  chainId: number;
  asset: Address;
  symbol: string;
  decimals: number;
  weth: Address;
  factory: Address;
  router: Address;
  routerCodeHash: Hex;
}>;

export type StablecoinBuyQuote = Readonly<{
  venue?: "curve" | "pool";
  chainId: number;
  launchpad: Address;
  paymentAsset: Address;
  account: Address;
  token: Address;
  amountIn: bigint;
  quotedWeth: bigint;
  wethBudget: bigint;
  quotedWethSpent: bigint;
  quotedWethRemainder: bigint;
  quotedTokens: bigint;
  minimumTokens: bigint;
  deadline: bigint;
}>;

export type StablecoinBuyCall = Readonly<{ to: Address; data: Hex }>;

function path(route: StablecoinRoute) {
  return [
    {
      from: route.asset,
      to: route.weth,
      stable: false,
      factory: route.factory,
    },
  ];
}

/** Every call executes from the buyer's smart account. Surplus WETH stays there. */
export function buildStablecoinBuyCalls(
  route: StablecoinRoute,
  quote: StablecoinBuyQuote,
  swapAdapter?: Address,
): readonly StablecoinBuyCall[] {
  if (
    route.chainId !== quote.chainId ||
    getAddress(route.asset) !== getAddress(quote.paymentAsset) ||
    quote.amountIn <= 0n ||
    quote.wethBudget <= 0n ||
    quote.minimumTokens <= 0n ||
    quote.wethBudget > quote.quotedWeth ||
    quote.minimumTokens > quote.quotedTokens
  )
    throw new Error("Invalid stablecoin buy quote.");
  const approve = (asset: Address, spender: Address, amount: bigint) => ({
    to: asset,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [spender, amount],
    }),
  });
  const poolBuy = quote.venue === "pool";
  if (poolBuy && !swapAdapter)
    throw new Error("Icarus swap adapter is unavailable.");
  const spender = poolBuy ? swapAdapter! : quote.launchpad;
  return Object.freeze(
    [
      approve(route.asset, route.router, 0n),
      approve(route.asset, route.router, quote.amountIn),
      {
        to: route.router,
        data: encodeFunctionData({
          abi: stablecoinRouterAbi,
          functionName: "swapExactTokensForTokens",
          args: [
            quote.amountIn,
            quote.wethBudget,
            path(route),
            quote.account,
            quote.deadline,
          ],
        }),
      },
      approve(route.asset, route.router, 0n),
      approve(route.weth, spender, 0n),
      approve(route.weth, spender, quote.wethBudget),
      {
        to: spender,
        data: encodeFunctionData({
          abi: poolBuy ? icarusSwapAdapterAbi : curveLaunchpadAbi,
          functionName: poolBuy ? "swapExactIn" : "buy",
          args: poolBuy
            ? [quote.token, true, quote.wethBudget, quote.minimumTokens, quote.deadline]
            : [quote.token, quote.wethBudget, quote.minimumTokens, quote.deadline],
        }),
      },
      approve(route.weth, spender, 0n),
    ].map((call) => Object.freeze(call)),
  );
}

export class PendingStablecoinBuyError extends Error {
  constructor(
    readonly batchId: string,
    readonly cause?: unknown,
  ) {
    super(
      "Could not verify this buy. Check the submitted batch before retrying.",
    );
    this.name = "PendingStablecoinBuyError";
  }
}

export class RevertedStablecoinBuyError extends Error {
  constructor(readonly batchId: string) {
    super("Stablecoin buy reverted. No conversion or purchase completed.");
    this.name = "RevertedStablecoinBuyError";
  }
}

export type StablecoinBuyIdentity = Pick<
  StablecoinBuyQuote,
  "chainId" | "launchpad" | "account" | "token" | "venue"
>;

export function supportsAtomicBuy(status: string | undefined) {
  return status === "supported" || status === "ready";
}

const defaultActions = {
  getAccount,
  getBytecode,
  getCapabilities,
  getTransactionReceipt,
  readContract,
  sendCalls,
  waitForCallsStatus,
};

/** An opt-in SDK entry point. No stablecoin route is enabled in the app by default. */
export function createStablecoinBuySdk(
  config: Config,
  deployment: CurveballDeployment,
  route: StablecoinRoute,
  actions: typeof defaultActions = defaultActions,
) {
  if (route.chainId !== deployment.chainId)
    throw new Error("Stablecoin route is on another network.");
  if (getAddress(route.asset) === getAddress(route.weth))
    throw new Error("Choose a stablecoin payment asset.");
  // Own these values so caller mutation cannot change a quote's execution route.
  route = Object.freeze({ ...route });
  deployment = Object.freeze({ ...deployment });
  const { chainId, launchpad } = deployment;

  async function verifyRoute() {
    const [
      code,
      factory,
      weth,
      quoteToken,
      launchpadFactory,
      pool,
      paused,
      decimals,
    ] = await Promise.all([
      actions.getBytecode(config, { address: route.router, chainId }),
      actions.readContract(config, {
        address: route.router,
        abi: stablecoinRouterAbi,
        functionName: "defaultFactory",
        chainId,
      }),
      actions.readContract(config, {
        address: route.router,
        abi: stablecoinRouterAbi,
        functionName: "weth",
        chainId,
      }),
      actions.readContract(config, {
        address: launchpad,
        abi: curveLaunchpadAbi,
        functionName: "quoteToken",
        chainId,
      }),
      actions.readContract(config, {
        address: launchpad,
        abi: curveLaunchpadAbi,
        functionName: "icarusFactory",
        chainId,
      }),
      actions.readContract(config, {
        address: route.factory,
        abi: icarusFactoryAbi,
        functionName: "getPool",
        args: [route.asset, route.weth, false],
        chainId,
      }),
      actions.readContract(config, {
        address: route.factory,
        abi: icarusFactoryAbi,
        functionName: "isPaused",
        chainId,
      }),
      actions.readContract(config, {
        address: route.asset,
        abi: erc20Abi,
        functionName: "decimals",
        chainId,
      }),
    ]);
    if (!code || keccak256(code) !== route.routerCodeHash)
      throw new Error("Stablecoin router failed bytecode verification.");
    if (
      getAddress(factory) !== getAddress(route.factory) ||
      getAddress(launchpadFactory) !== getAddress(route.factory) ||
      getAddress(weth) !== getAddress(route.weth) ||
      getAddress(quoteToken) !== getAddress(route.weth) ||
      decimals !== route.decimals ||
      pool === zeroAddress
    )
      throw new Error("Stablecoin route does not match this deployment.");
    if (paused) throw new Error("Stablecoin swaps are paused.");
  }

  function wallet() {
    const account = actions.getAccount(config);
    if (!account.address || !account.connector)
      throw new Error("Connect a wallet to buy with stablecoins.");
    if (account.chainId !== chainId)
      throw new Error("Switch your wallet to the Curveball network.");
    return {
      address: getAddress(account.address),
      connector: account.connector,
    };
  }

  async function quoteBuy({
    token,
    amountIn,
    venue = "curve",
  }: {
    token: Address;
    amountIn: bigint;
    venue?: "curve" | "pool";
  }): Promise<StablecoinBuyQuote> {
    if (amountIn <= 0n)
      throw new Error("Enter a stablecoin amount greater than zero.");
    const account = wallet();
    await verifyRoute();
    const market = await actions.readContract(config, {
      address: launchpad,
      abi: curveLaunchpadAbi,
      functionName: "market",
      args: [token],
      chainId,
    });
    if (market.creator === zeroAddress)
      throw new Error("This market is unavailable.");
    if (venue === "curve" && market.state !== 1 && market.state !== 4)
      throw new Error("This curve is not open for buys.");
    if (venue === "pool") {
      if (market.state !== 3 || !deployment.swapAdapter || !deployment.swapAdapterCodeHash)
        throw new Error("Icarus buying is unavailable for this market.");
      const [pool, adapterCode, adapterLaunchpad, adapterQuote, adapterFactory] = await Promise.all([
        actions.readContract(config, { address: launchpad, abi: curveLaunchpadAbi, functionName: "poolOf", args: [token], chainId }),
        actions.getBytecode(config, { address: deployment.swapAdapter, chainId }),
        actions.readContract(config, { address: deployment.swapAdapter, abi: icarusSwapAdapterAbi, functionName: "launchpad", chainId }),
        actions.readContract(config, { address: deployment.swapAdapter, abi: icarusSwapAdapterAbi, functionName: "quoteToken", chainId }),
        actions.readContract(config, { address: deployment.swapAdapter, abi: icarusSwapAdapterAbi, functionName: "icarusFactory", chainId }),
      ]);
      if (pool === zeroAddress || !adapterCode || keccak256(adapterCode).toLowerCase() !== deployment.swapAdapterCodeHash ||
          getAddress(adapterLaunchpad) !== launchpad || getAddress(adapterQuote) !== route.weth || getAddress(adapterFactory) !== route.factory)
        throw new Error("Icarus swap adapter does not match this market.");
    }
    const amounts = await actions.readContract(config, {
      address: route.router,
      abi: stablecoinRouterAbi,
      functionName: "getAmountsOut",
      args: [amountIn, path(route)],
      chainId,
    });
    const quotedWeth = amounts[1];
    if (amounts.length !== 2 || amounts[0] !== amountIn || !quotedWeth)
      throw new Error("No stablecoin swap quote is available.");
    // Reserve up to 0.5% for the conversion, within the existing total token slippage limit.
    const wethBudget = applySlippage(
      quotedWeth,
      Math.min(50, deployment.slippageBps),
    );
    const preview = venue === "pool"
      ? { tokensOut: await actions.readContract(config, { address: deployment.swapAdapter!, abi: icarusSwapAdapterAbi, functionName: "quoteExactIn", args: [token, true, wethBudget], chainId }), spent: wethBudget }
      : await actions.readContract(config, {
          address: launchpad,
          abi: curveLaunchpadAbi,
          functionName: "previewBuyFor",
          args: [token, account.address, wethBudget],
          chainId,
        });
    const minimumTokens = applySlippage(
      preview.tokensOut,
      deployment.slippageBps - Math.min(50, deployment.slippageBps),
    );
    if (
      minimumTokens <= 0n ||
      preview.spent <= 0n ||
      preview.spent > wethBudget
    ) {
      throw new Error(
        venue === "pool"
          ? "This Icarus buy is too small."
          : "This buy is too small or exceeds your curve wallet cap.",
      );
    }
    return Object.freeze({
      venue,
      chainId,
      launchpad,
      paymentAsset: route.asset,
      account: account.address,
      token: getAddress(token),
      amountIn,
      quotedWeth,
      wethBudget,
      quotedWethSpent: preview.spent,
      quotedWethRemainder: quotedWeth - preview.spent,
      quotedTokens: preview.tokensOut,
      minimumTokens,
      deadline: createDeadline(
        Date.now(),
        Math.min(60, deployment.deadlineSeconds),
      ),
    });
  }

  async function buy(
    quote: StablecoinBuyQuote,
    options: {
      onProgress?: TradeProgress;
      onSubmitted?: (batchId: string) => void;
    } = {},
  ) {
    options.onProgress?.("preparing");
    const account = wallet();
    if (
      quote.chainId !== chainId ||
      getAddress(quote.launchpad) !== getAddress(launchpad) ||
      getAddress(quote.account) !== account.address ||
      getAddress(quote.paymentAsset) !== getAddress(route.asset)
    ) {
      throw new Error(
        "This buy quote belongs to another wallet or deployment.",
      );
    }
    if (quote.deadline <= BigInt(Math.floor(Date.now() / 1000)))
      throw new Error("Refresh this buy quote before continuing.");
    await verifyRoute();
    if (quote.venue === "pool") {
      const adapter = deployment.swapAdapter;
      const expectedHash = deployment.swapAdapterCodeHash;
      if (!adapter || !expectedHash)
        throw new Error("Icarus buying is unavailable for this market.");
      const [code, currentOutput] = await Promise.all([
        actions.getBytecode(config, { address: adapter, chainId }),
        actions.readContract(config, {
          address: adapter,
          abi: icarusSwapAdapterAbi,
          functionName: "quoteExactIn",
          args: [quote.token, true, quote.wethBudget],
          chainId,
        }),
      ]);
      if (!code || keccak256(code).toLowerCase() !== expectedHash)
        throw new Error("Icarus swap adapter failed bytecode verification.");
      if (currentOutput < quote.minimumTokens)
        throw new Error("The Icarus price moved. Refresh the buy quote.");
    }
    const [capabilities, balance] = await Promise.all([
      actions.getCapabilities(config, {
        account: account.address,
        connector: account.connector,
        chainId,
      }),
      actions.readContract(config, {
        address: route.asset,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [account.address],
        chainId,
      }),
    ]);
    if (!supportsAtomicBuy(capabilities.atomic?.status))
      throw new Error("This wallet cannot execute an atomic stablecoin buy.");
    if (balance < quote.amountIn)
      throw new Error("Your stablecoin balance is too low for this buy.");
    const current = wallet();
    if (
      current.address !== account.address ||
      current.connector.uid !== account.connector.uid ||
      (await account.connector.getChainId()) !== chainId
    ) {
      throw new Error("Your wallet changed. Refresh this buy quote.");
    }
    options.onProgress?.("tradeWallet");
    const batch = await actions.sendCalls(config, {
      account: account.address,
      connector: account.connector,
      chainId,
      calls: buildStablecoinBuyCalls(route, quote, deployment.swapAdapter),
      forceAtomic: true,
      experimental_fallback: false,
    });
    options.onSubmitted?.(batch.id);
    options.onProgress?.("tradeConfirming");
    return confirmBuy(quote, batch.id);
  }

  async function confirmBuy(quote: StablecoinBuyIdentity, batchId: string) {
    const account = wallet();
    if (
      quote.chainId !== chainId ||
      getAddress(quote.launchpad) !== getAddress(launchpad) ||
      getAddress(quote.account) !== account.address
    ) {
      throw new PendingStablecoinBuyError(
        batchId,
        new Error("Reconnect the wallet that submitted this buy."),
      );
    }
    let status;
    try {
      status = await actions.waitForCallsStatus(config, {
        id: batchId,
        connector: account.connector,
        timeout: 120_000,
      });
    } catch (error) {
      throw new PendingStablecoinBuyError(batchId, error);
    }
    if (status.status === "failure" && status.atomic)
      throw new RevertedStablecoinBuyError(batchId);
    const receipts = status.receipts;
    if (
      status.status !== "success" ||
      !status.atomic ||
      status.chainId !== chainId ||
      !receipts ||
      receipts.length !== 1
    ) {
      throw new PendingStablecoinBuyError(batchId);
    }
    let receipt;
    try {
      receipt = await actions.getTransactionReceipt(config, {
        hash: receipts[0].transactionHash,
        chainId,
      });
    } catch (error) {
      throw new PendingStablecoinBuyError(batchId, error);
    }
    if (receipt.status !== "success")
      throw new RevertedStablecoinBuyError(batchId);
    const poolBuy = quote.venue === "pool";
    const eventSource = poolBuy ? deployment.swapAdapter : launchpad;
    if (!eventSource) throw new PendingStablecoinBuyError(batchId);
    for (const log of receipt.logs) {
      if (getAddress(log.address) !== getAddress(eventSource)) continue;
      try {
        const event = decodeEventLog({
          abi: poolBuy ? icarusSwapAdapterAbi : curveLaunchpadAbi,
          eventName: poolBuy ? "SwapExecuted" : "Trade",
          data: log.data,
          topics: log.topics,
          strict: true,
        });
        if (
          getAddress(event.args.token) === getAddress(quote.token) &&
          getAddress(event.args.trader) === account.address &&
          ("buy" in event.args ? event.args.buy : event.args.isBuy)
        ) {
          return {
            batchId,
            hash: receipt.transactionHash,
            receipt,
            trade: { ...event.args, tokenAmount: "amountOut" in event.args ? event.args.amountOut : event.args.tokenAmount },
          };
        }
      } catch {
        /* Other launchpad events are not proof of this buy. */
      }
    }
    throw new PendingStablecoinBuyError(batchId);
  }

  return Object.freeze({ route, quoteBuy, buy, confirmBuy, verifyRoute });
}

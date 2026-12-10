import { decodeEventLog, getAddress, parseAbi, type Hash } from "viem";
import type { Config } from "wagmi";
import {
  getAccount,
  readContract,
  simulateContract,
  writeContract,
  waitForTransactionReceipt,
  getTransactionReceipt,
} from "wagmi/actions";
import { curveLaunchpadAbi, erc20Abi, icarusSwapAdapterAbi } from "./contracts";
import {
  applySlippage,
  createDeadline,
  type CurveballDeployment,
} from "./curveballSdk";
import {
  stablecoinRouterAbi,
  type createStablecoinBuySdk,
  type StablecoinBuyQuote,
} from "./stablecoinBuy";
import { PendingTransactionError, type TradeProgress } from "./sdk";

type BeforeSwap = {
  stage: "approve-stable" | "swap";
  pendingHash: Hash | null;
};
type AfterSwap = {
  stage: "approve-weth" | "buy";
  pendingHash: Hash | null;
  swapHash: Hash;
  receivedWeth: bigint;
};
export type StablecoinStepFlow = { quote: StablecoinBuyQuote } & (
  | BeforeSwap
  | AfterSwap
);
const transferAbi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const defaultActions = {
  getAccount,
  readContract,
  simulateContract,
  writeContract,
  waitForTransactionReceipt,
  getTransactionReceipt,
};

export function createStablecoinStepSdk(
  config: Config,
  deployment: CurveballDeployment,
  sdk: ReturnType<typeof createStablecoinBuySdk>,
  actions: typeof defaultActions = defaultActions,
) {
  const { route } = sdk;
  const { chainId, launchpad } = deployment;
  function buySpender(quote: StablecoinBuyQuote) {
    if (quote.venue === "pool") {
      if (!deployment.swapAdapter) throw new Error("Icarus trading is not configured.");
      return deployment.swapAdapter;
    }
    return launchpad;
  }

  async function previewBuy(quote: StablecoinBuyQuote) {
    if (quote.venue === "pool") {
      const tokensOut = await actions.readContract(config, {
        address: buySpender(quote), abi: icarusSwapAdapterAbi,
        functionName: "quoteExactIn",
        args: [quote.token, true, quote.wethBudget], chainId,
      });
      return { tokensOut, spent: quote.wethBudget };
    }
    return actions.readContract(config, {
      address: launchpad, abi: curveLaunchpadAbi,
      functionName: "previewBuyFor",
      args: [quote.token, quote.account, quote.wethBudget], chainId,
    });
  }

  async function run(
    initial: StablecoinStepFlow,
    onUpdate: (flow: StablecoinStepFlow) => void,
    onProgress?: TradeProgress,
  ) {
    let flow = initial;
    function update(next: StablecoinStepFlow) {
      flow = next;
      onUpdate(next);
    }
    async function wallet() {
      const current = actions.getAccount(config);
      if (
        !current.address ||
        !current.connector ||
        getAddress(current.address) !== getAddress(flow.quote.account) ||
        current.chainId !== chainId ||
        (await current.connector.getChainId()) !== chainId ||
        flow.quote.chainId !== chainId ||
        getAddress(flow.quote.launchpad) !== getAddress(launchpad) ||
        getAddress(flow.quote.paymentAsset) !== getAddress(route.asset)
      ) {
        throw new Error(
          "Reconnect the wallet and network that started this purchase.",
        );
      }
      return {
        account: current.address,
        connector: current.connector,
        chainId,
      };
    }
    async function confirm(hash: Hash) {
      let receipt;
      try {
        receipt = await actions.waitForTransactionReceipt(config, {
          chainId,
          hash,
          confirmations: 1,
          timeout: 120_000,
        });
      } catch (error) {
        try {
          receipt = await actions.getTransactionReceipt(config, {
            chainId,
            hash,
          });
        } catch {
          throw new PendingTransactionError(hash, error);
        }
      }
      if (receipt.status !== "success") {
        update({ ...flow, pendingHash: null });
        throw new Error(
          "This step reverted. Review the rates before trying this step again.",
        );
      }
      return receipt;
    }
    async function approve(
      asset: typeof route.asset,
      spender: typeof route.router,
      amount: bigint,
    ) {
      if (flow.pendingHash) {
        await confirm(flow.pendingHash);
        return;
      }
      const balance = await actions.readContract(config, {
        address: asset,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [flow.quote.account],
        chainId,
      });
      if (balance < amount)
        throw new Error(
          `Not enough ${asset === route.asset ? route.symbol : "WETH"} to continue this purchase.`,
        );
      const allowance = await actions.readContract(config, {
        address: asset,
        abi: erc20Abi,
        functionName: "allowance",
        args: [flow.quote.account, spender],
        chainId,
      });
      if (allowance >= amount) return;
      const simulation = await actions.simulateContract(config, {
        ...(await wallet()),
        address: asset,
        abi: erc20Abi,
        functionName: "approve",
        args: [spender, amount],
      });
      if (!simulation.result)
        throw new Error("The token approval could not be completed.");
      onProgress?.("approveWallet");
      const hash = await actions.writeContract(config, {
        ...simulation.request,
        ...(await wallet()),
      });
      update({ ...flow, pendingHash: hash });
      onProgress?.("approveConfirming");
      await confirm(hash);
    }

    await wallet();
    if (
      (flow.stage === "approve-stable" || flow.stage === "swap") &&
      !flow.pendingHash
    )
      await sdk.verifyRoute();
    onUpdate(flow);
    for (;;) {
      switch (flow.stage) {
        case "approve-stable": {
          await approve(route.asset, route.router, flow.quote.amountIn);
          update({ quote: flow.quote, stage: "swap", pendingHash: null });
          break;
        }
        case "swap": {
          let hash = flow.pendingHash;
          if (!hash) {
            const [market, paused, preview] = await Promise.all([
              actions.readContract(config, {
                address: launchpad,
                abi: curveLaunchpadAbi,
                functionName: "market",
                args: [flow.quote.token],
                chainId,
              }),
              actions.readContract(config, {
                address: launchpad,
                abi: curveLaunchpadAbi,
                functionName: "paused",
                chainId,
              }),
              previewBuy(flow.quote),
            ]);
            if ((flow.quote.venue === "pool" ? market.state !== 3 : paused || (market.state !== 1 && market.state !== 4)))
              throw new Error(
                "This market is not open for buys. Your USDC.e has not been swapped.",
              );
            if (preview.tokensOut < flow.quote.minimumTokens)
              throw new Error("The market rate changed. Refresh the rates before swapping your USDC.e.");
            const simulation = await actions.simulateContract(config, {
              ...(await wallet()),
              address: route.router,
              abi: stablecoinRouterAbi,
              functionName: "swapExactTokensForTokens",
              args: [
                flow.quote.amountIn,
                flow.quote.wethBudget,
                [
                  {
                    from: route.asset,
                    to: route.weth,
                    stable: false,
                    factory: route.factory,
                  },
                ],
                flow.quote.account,
                createDeadline(Date.now(), deployment.deadlineSeconds),
              ],
            });
            onProgress?.("tradeWallet");
            hash = await actions.writeContract(config, {
              ...simulation.request,
              ...(await wallet()),
            });
            update({ ...flow, pendingHash: hash });
          }
          onProgress?.("tradeConfirming");
          const receipt = await confirm(hash);
          let receivedWeth = 0n;
          for (const log of receipt.logs) {
            if (getAddress(log.address) !== getAddress(route.weth)) continue;
            try {
              const event = decodeEventLog({
                abi: transferAbi,
                eventName: "Transfer",
                data: log.data,
                topics: log.topics,
                strict: true,
              });
              if (getAddress(event.args.to) === getAddress(flow.quote.account))
                receivedWeth += event.args.value;
              if (
                getAddress(event.args.from) === getAddress(flow.quote.account)
              )
                receivedWeth -= event.args.value;
            } catch {
              /* Other WETH events do not establish swap output. */
            }
          }
          if (receivedWeth < flow.quote.wethBudget)
            throw new PendingTransactionError(hash);
          update({
            quote: {
              ...flow.quote,
              quotedWeth: receivedWeth,
              quotedWethRemainder: receivedWeth - flow.quote.quotedWethSpent,
            },
            stage: "approve-weth",
            pendingHash: null,
            swapHash: hash,
            receivedWeth,
          });
          break;
        }
        case "approve-weth": {
          await approve(route.weth, buySpender(flow.quote), flow.quote.wethBudget);
          if (!("receivedWeth" in flow))
            throw new Error("Missing confirmed swap output.");
          update({ ...flow, stage: "buy", pendingHash: null });
          break;
        }
        case "buy": {
          let hash = flow.pendingHash;
          if (!hash) {
            const balance = await actions.readContract(config, {
              address: route.weth,
              abi: erc20Abi,
              functionName: "balanceOf",
              args: [flow.quote.account],
              chainId,
            });
            if (balance < flow.quote.wethBudget)
              throw new Error(
                "The WETH from this swap is no longer available in your wallet.",
              );
            const poolBuy = flow.quote.venue === "pool";
            const simulation = await actions.simulateContract(config, {
              ...(await wallet()),
              address: buySpender(flow.quote),
              abi: poolBuy ? icarusSwapAdapterAbi : curveLaunchpadAbi,
              functionName: poolBuy ? "swapExactIn" : "buy",
              args: poolBuy
                ? [flow.quote.token, true, flow.quote.wethBudget, flow.quote.minimumTokens, createDeadline(Date.now(), deployment.deadlineSeconds)]
                : [flow.quote.token, flow.quote.wethBudget, flow.quote.minimumTokens, createDeadline(Date.now(), deployment.deadlineSeconds)],
            });
            onProgress?.("tradeWallet");
            hash = await actions.writeContract(config, {
              ...simulation.request,
              ...(await wallet()),
            });
            update({ ...flow, pendingHash: hash });
          }
          onProgress?.("tradeConfirming");
          const receipt = await confirm(hash);
          const poolBuy = flow.quote.venue === "pool";
          for (const log of receipt.logs) {
            if (getAddress(log.address) !== getAddress(buySpender(flow.quote))) continue;
            try {
              const event = decodeEventLog({
                abi: poolBuy ? icarusSwapAdapterAbi : curveLaunchpadAbi,
                eventName: poolBuy ? "SwapExecuted" : "Trade",
                data: log.data,
                topics: log.topics,
                strict: true,
              });
              if (
                getAddress(event.args.token) === getAddress(flow.quote.token) &&
                getAddress(event.args.trader) ===
                  getAddress(flow.quote.account) &&
                ("buy" in event.args ? event.args.buy : event.args.isBuy)
              ) {
                return { hash, receipt, trade: { ...event.args, tokenAmount: "amountOut" in event.args ? event.args.amountOut : event.args.tokenAmount }, quote: flow.quote };
              }
            } catch {
              /* Only this buyer's Trade confirms completion. */
            }
          }
          throw new PendingTransactionError(hash);
        }
      }
    }
  }

  async function refresh(
    flow: StablecoinStepFlow,
  ): Promise<StablecoinStepFlow> {
    if (flow.pendingHash)
      throw new Error("Check the submitted transaction before changing rates.");
    if (flow.stage === "approve-stable" || flow.stage === "swap") {
      return {
        ...flow,
        quote: await sdk.quoteBuy({
          token: flow.quote.token,
          amountIn: flow.quote.amountIn,
          venue: flow.quote.venue,
        }),
      };
    }
    const preview = await previewBuy(flow.quote);
    if (preview.tokensOut <= 0n)
      throw new Error("This market cannot fill the remaining buy.");
    return {
      ...flow,
      quote: {
        ...flow.quote,
        quotedTokens: preview.tokensOut,
        minimumTokens: applySlippage(preview.tokensOut, deployment.slippageBps),
        quotedWethSpent: preview.spent,
        quotedWethRemainder: flow.quote.quotedWeth - preview.spent,
      },
    };
  }
  return { run, refresh };
}

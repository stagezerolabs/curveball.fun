import { parseUnits, type Address } from "viem";
import { createStablecoinBuySdk } from "../sdk/stablecoinBuy";
import { riseUsdcRoute } from "../sdk/stablecoinRoutes";
import { activeChainId, curveballSdk, wagmiConfig } from "./web3";
import { factoryForToken, isUsdcFactory } from "./marketFactories";
import { createStablecoinStepSdk } from "../sdk/stablecoinSteps";

export const stablecoinBuySdk =
  curveballSdk && activeChainId === riseUsdcRoute.chainId
    ? createStablecoinBuySdk(
        wagmiConfig,
        curveballSdk.deployment,
        riseUsdcRoute,
      )
    : null;

export function stablecoinSdkForMarket(factory?: Address | null) {
  factoryForToken(factory);
  if (isUsdcFactory(factory))
    throw new Error("USDC.e markets accept USDC.e directly.");
  if (!stablecoinBuySdk)
    throw new Error("Stablecoin buys are available on RISE mainnet markets.");
  return stablecoinBuySdk;
}

const stablecoinStepSdk =
  stablecoinBuySdk && curveballSdk
    ? createStablecoinStepSdk(
        wagmiConfig,
        curveballSdk.deployment,
        stablecoinBuySdk,
      )
    : null;
export function stablecoinStepsForMarket(factory?: Address | null) {
  factoryForToken(factory);
  if (isUsdcFactory(factory))
    throw new Error("USDC.e markets accept USDC.e directly.");
  if (!stablecoinStepSdk)
    throw new Error("Stablecoin buys are unavailable on this network.");
  return stablecoinStepSdk;
}

/** Reject excess precision instead of silently rounding a user's payment. */
export function parsePaymentAmount(amount: string, decimals: number): bigint {
  if (
    !/^\d+(?:\.\d*)?$/.test(amount) ||
    (amount.split(".")[1]?.length ?? 0) > decimals
  ) {
    throw new Error(`Enter an amount with at most ${decimals} decimal places.`);
  }
  return parseUnits(amount, decimals);
}

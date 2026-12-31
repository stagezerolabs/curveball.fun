import { type Address } from "viem";
import { launchpadAddress, pilotCurveballSdk, pilotLaunchpadAddress, requireCurveballSdk, teamPilotCurveballSdk, teamPilotLaunchpadAddress, usdcCurveballSdk, usdcLaunchpadAddress } from "./web3";

export function factoryForToken(factory?: Address | null): Address {
  if (teamPilotLaunchpadAddress && factory?.toLowerCase() === teamPilotLaunchpadAddress.toLowerCase()) return teamPilotLaunchpadAddress;
  if (pilotLaunchpadAddress && factory?.toLowerCase() === pilotLaunchpadAddress.toLowerCase()) return pilotLaunchpadAddress;
  if (usdcLaunchpadAddress && factory?.toLowerCase() === usdcLaunchpadAddress.toLowerCase()) return usdcLaunchpadAddress;
  if (!launchpadAddress)
    throw new Error("Curveball deployment is not configured.");
  if (!factory || factory.toLowerCase() === launchpadAddress.toLowerCase())
    return launchpadAddress;
  throw new Error("This market does not belong to the configured launchpad.");
}

export function sdkForMarket(factory?: Address | null) {
  const resolved = factoryForToken(factory);
  if (resolved === teamPilotLaunchpadAddress && teamPilotCurveballSdk) return teamPilotCurveballSdk;
  if (resolved === pilotLaunchpadAddress && pilotCurveballSdk) return pilotCurveballSdk;
  if (isUsdcFactory(factory) && usdcCurveballSdk) return usdcCurveballSdk;
  return requireCurveballSdk();
}

export function isUsdcFactory(factory?: Address | null) {
  return isPilotFactory(factory) || Boolean(factory && factory.toLowerCase() === usdcLaunchpadAddress?.toLowerCase());
}

export function isPilotFactory(factory?: Address | null) {
  const address = factory?.toLowerCase();
  return Boolean(address && (address === pilotLaunchpadAddress?.toLowerCase() || address === teamPilotLaunchpadAddress?.toLowerCase()));
}

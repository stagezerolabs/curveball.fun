import { getAddress, isHex } from "viem";
import record from "../../deployments/4153/stablecoin-route.json";
import type { StablecoinRoute } from "./stablecoinBuy";

const routerCodeHash = record.routerCodeHash;
if (!isHex(routerCodeHash) || routerCodeHash.length !== 66) {
  throw new Error("Invalid stablecoin router bytecode hash.");
}

/** Verified mainnet route metadata. Importing this does not enable a payment option. */
export const riseUsdcRoute = Object.freeze({
  chainId: record.chainId,
  asset: getAddress(record.asset),
  symbol: record.symbol,
  decimals: record.decimals,
  weth: getAddress(record.weth),
  factory: getAddress(record.factory),
  router: getAddress(record.router),
  routerCodeHash,
}) satisfies StablecoinRoute;

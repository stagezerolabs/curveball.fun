import { isAddress } from "viem";
import type { StablecoinBuyIdentity } from "../sdk/stablecoinBuy";

export type PendingStablecoinBuy = StablecoinBuyIdentity & { batchId: string };
const key = "curveball:pending-stablecoin-buy";

export function parsePendingStablecoinBuy(
  value: unknown,
): PendingStablecoinBuy | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("batchId" in value) ||
    typeof value.batchId !== "string" ||
    !value.batchId ||
    !("chainId" in value) ||
    typeof value.chainId !== "number" ||
    !Number.isSafeInteger(value.chainId) ||
    !("account" in value) ||
    typeof value.account !== "string" ||
    !isAddress(value.account) ||
    !("launchpad" in value) ||
    typeof value.launchpad !== "string" ||
    !isAddress(value.launchpad) ||
    !("token" in value) ||
    typeof value.token !== "string" ||
    !isAddress(value.token)
  )
    return null;
  return {
    venue: "venue" in value && value.venue === "pool" ? "pool" : "curve",
    batchId: value.batchId,
    chainId: value.chainId,
    account: value.account,
    launchpad: value.launchpad,
    token: value.token,
  };
}

export function readPendingStablecoinBuy() {
  try {
    return parsePendingStablecoinBuy(
      JSON.parse(sessionStorage.getItem(key) || "null"),
    );
  } catch {
    return null;
  }
}

export function savePendingStablecoinBuy(pending: PendingStablecoinBuy | null) {
  try {
    if (pending) sessionStorage.setItem(key, JSON.stringify(pending));
    else sessionStorage.removeItem(key);
  } catch {
    /* The active store still retains the batch if storage is unavailable. */
  }
}

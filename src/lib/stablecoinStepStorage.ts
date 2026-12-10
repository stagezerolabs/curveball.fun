import { getAddress, isAddress, isHash, type Address, type Hash } from "viem";
import type { StablecoinStepFlow } from "../sdk/stablecoinSteps";
import type { StablecoinBuyQuote } from "../sdk/stablecoinBuy";

const key = "curveball:stablecoin-purchase-steps";
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function address(value: unknown): Address {
  if (typeof value !== "string" || !isAddress(value))
    throw new Error("Invalid purchase address.");
  return getAddress(value);
}
function unsigned(value: unknown): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value))
    throw new Error("Invalid purchase amount.");
  return BigInt(value);
}
function hash(value: unknown): Hash {
  if (typeof value !== "string" || !isHash(value))
    throw new Error("Invalid transaction hash.");
  return value;
}
export function parseStablecoinStepFlow(
  value: unknown,
): StablecoinStepFlow | null {
  try {
    if (!record(value) || !record(value.quote)) return null;
    const q = value.quote;
    if (
      typeof q.chainId !== "number" ||
      !Number.isSafeInteger(q.chainId) ||
      q.chainId <= 0 ||
      (q.venue !== undefined && q.venue !== "curve" && q.venue !== "pool")
    )
      return null;
    const quote: StablecoinBuyQuote = {
      ...(q.venue === "pool" ? { venue: "pool" as const } : {}),
      chainId: q.chainId,
      launchpad: address(q.launchpad),
      paymentAsset: address(q.paymentAsset),
      account: address(q.account),
      token: address(q.token),
      amountIn: unsigned(q.amountIn),
      quotedWeth: unsigned(q.quotedWeth),
      wethBudget: unsigned(q.wethBudget),
      quotedWethSpent: unsigned(q.quotedWethSpent),
      quotedWethRemainder: unsigned(q.quotedWethRemainder),
      quotedTokens: unsigned(q.quotedTokens),
      minimumTokens: unsigned(q.minimumTokens),
      deadline: unsigned(q.deadline),
    };
    if (
      quote.amountIn <= 0n ||
      quote.wethBudget <= 0n ||
      quote.minimumTokens <= 0n ||
      quote.wethBudget > quote.quotedWeth
    )
      return null;
    const pendingHash =
      value.pendingHash === null ? null : hash(value.pendingHash);
    switch (value.stage) {
      case "approve-stable":
      case "swap":
        return { quote, stage: value.stage, pendingHash };
      case "approve-weth":
      case "buy": {
        const receivedWeth = unsigned(value.receivedWeth);
        if (receivedWeth < quote.wethBudget) return null;
        return {
          quote,
          stage: value.stage,
          pendingHash,
          receivedWeth,
          swapHash: hash(value.swapHash),
        };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}
export function readStablecoinStepFlow() {
  try {
    return parseStablecoinStepFlow(
      JSON.parse(sessionStorage.getItem(key) || "null"),
    );
  } catch {
    return null;
  }
}
export function saveStablecoinStepFlow(flow: StablecoinStepFlow | null) {
  try {
    if (flow)
      sessionStorage.setItem(
        key,
        JSON.stringify(flow, (_, value: unknown) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
      );
    else sessionStorage.removeItem(key);
  } catch {
    /* The active store retains progress if storage is unavailable. */
  }
}

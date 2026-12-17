import { socialApiBaseUrl } from "../social/config";
import {
  isBridgeRoute,
  isBridgePair,
  isSourceChainId,
  isTransferStatus,
  record,
  type BridgeRoute,
  type BridgeAsset,
  type SourceChainId,
} from "./model";
import type { Address, Hex } from "viem";

async function request(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const response = await fetch(`${socialApiBaseUrl}/v1/bridge/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: signal ?? AbortSignal.timeout(25000),
    credentials: "omit",
  });
  const payload: unknown = await response.json();
  if (!response.ok)
    throw new Error(
      record(payload) && typeof payload.error === "string"
        ? payload.error
        : "Bridge request failed. Try again shortly.",
    );
  return payload;
}
export async function fetchBridgeConfig(signal: AbortSignal) {
  const value = await request("config", undefined, signal);
  if (
    !record(value) ||
    typeof value.enabled !== "boolean" ||
    !["off", "public", "dedicated"].includes(String(value.mode)) ||
    !Array.isArray(value.sourceChainIds) ||
    !value.sourceChainIds.every(isSourceChainId) ||
    value.destinationChainId !== 4153 ||
    !Array.isArray(value.destinationChainIds) ||
    !value.destinationChainIds.includes(1)
  )
    throw new Error("Bridge configuration is unavailable.");
  return { enabled: value.enabled, mode: String(value.mode) };
}
export async function fetchRoutes(
  body: { sourceChainId: SourceChainId; destinationChainId: 4153 | 1; address: Address; amount: string; asset: BridgeAsset; outputAsset?: BridgeAsset },
  signal?: AbortSignal,
) {
  const value = await request("quote", body, signal);
  if (
    !record(value) ||
    !Array.isArray(value.routes) ||
    !value.routes.every(isBridgeRoute)
  )
    throw new Error("Bridge quote is invalid.");
  const routes: BridgeRoute[] = value.routes;
  if (
    routes.some(
      (route) =>
        route.address.toLowerCase() !== body.address.toLowerCase() ||
        route.sourceChainId !== body.sourceChainId ||
        route.destinationChainId !== body.destinationChainId ||
        route.inputAmount !== body.amount ||
        route.asset !== body.asset ||
        (route.outputAsset ?? route.asset) !== (body.outputAsset ?? body.asset),
    )
  )
    throw new Error("The bridge quote does not match your request.");
  return routes.sort((a, b) => Number(b.suggested) - Number(a.suggested));
}
export async function fetchTransferStatus(quoteId: Hex, signal: AbortSignal) {
  const value = await request(
    `status?quoteId=${encodeURIComponent(quoteId)}`,
    undefined,
    signal,
  );
  if (
    !isTransferStatus(value) ||
    !isBridgePair(value.sourceChainId, value.destinationChainId) ||
    value.quoteId.toLowerCase() !== quoteId.toLowerCase()
  )
    throw new Error("Bridge status is unavailable.");
  return value;
}

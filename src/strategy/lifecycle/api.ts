import { getWalletSession } from "../../lib/walletSession";
import { socialApiBaseUrl } from "../../social/config";
import type { Strategy, StrategyAction } from "./model";
import { createStrategyTransport } from "./transport";

const transport = createStrategyTransport({ baseUrl: socialApiBaseUrl, getSession: getWalletSession });

export async function readStrategy(token: string, signal: AbortSignal): Promise<{ strategy: Strategy | null }> {
  return transport.read(token, signal);
}

export async function requestStrategyAction(strategyId: string, wallet: string, action: StrategyAction, idempotencyKey: string) {
  return transport.request(strategyId, wallet, action, idempotencyKey);
}

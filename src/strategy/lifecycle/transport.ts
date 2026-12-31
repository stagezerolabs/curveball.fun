import type { Strategy, StrategyAction } from "./model";

type Session = { token: string; address: string; expiresAt: number };
export function createStrategyTransport({ baseUrl, fetchImpl = fetch, getSession }: {
  baseUrl: string;
  fetchImpl?: (input: string, options: RequestInit) => Promise<Response>;
  getSession: (wallet: string) => Session | null;
}) {
  return {
    async read(token: string, signal: AbortSignal): Promise<{ strategy: Strategy | null }> {
      const response = await fetchImpl(`${baseUrl}/v1/markets/${encodeURIComponent(token)}/strategy`, { signal, credentials: "omit" });
      if (!response.ok) throw new Error("Strategy status is unavailable. Spot trading remains available.");
      return response.json();
    },
    async request(strategyId: string, wallet: string, action: StrategyAction, idempotencyKey: string) {
      const session = getSession(wallet);
      if (!session || session.address.toLowerCase() !== wallet.toLowerCase() || session.expiresAt <= Date.now()) throw new Error("Sign in with the creator wallet to manage this strategy.");
      const response = await fetchImpl(`${baseUrl}/v1/strategy/${encodeURIComponent(strategyId)}/requests`, {
        method: "POST", credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}`, "X-Curveball-Wallet-Address": wallet },
        body: JSON.stringify({ action, idempotencyKey }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "The strategy request could not be submitted.");
      return result;
    },
  };
}

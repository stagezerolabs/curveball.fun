import { expect, test } from "bun:test";
import { createStrategyTransport } from "./transport";

const wallet = "0x1111111111111111111111111111111111111111";
const session = { address: wallet, token: "session-token", expiresAt: Date.now() + 60_000 };

test("public strategy reads are mainnet scoped and abortable without credentials", async () => {
  const controller = new AbortController();
  let captured: RequestInit | undefined;
  const api = createStrategyTransport({ baseUrl: "https://local.invalid", getSession: () => session, fetchImpl: (async (url, options) => {
    expect(String(url)).toEndWith("/v1/markets/token%2Fother/strategy");
    captured = options;
    return Response.json({ strategy: null });
  }) });
  expect(await api.read("token/other", controller.signal)).toEqual({ strategy: null });
  expect(captured?.signal).toBe(controller.signal);
  expect(captured?.credentials).toBe("omit");
  expect(captured?.headers).toBeUndefined();
});

test("creator requests bind the bearer session to the selected wallet and preserve action identity", async () => {
  const api = createStrategyTransport({ baseUrl: "https://local.invalid", getSession: () => session, fetchImpl: (async (url, options) => {
    expect(String(url)).toEndWith("/v1/strategy/strategy%2F1/requests");
    expect(options?.method).toBe("POST");
    expect(options?.credentials).toBe("omit");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer session-token");
    expect(new Headers(options?.headers).get("X-Curveball-Wallet-Address")).toBe(wallet);
    expect(JSON.parse(String(options?.body))).toEqual({ action: "close", idempotencyKey: "stable-request" });
    return Response.json({ operation: { status: "queued" } }, { status: 202 });
  }) });
  expect(await api.request("strategy/1", wallet, "close", "stable-request")).toEqual({ operation: { status: "queued" } });
});

test("absent, expired and wrong-wallet sessions never send creator requests", async () => {
  for (const value of [null, { ...session, expiresAt: 1 }, { ...session, address: "0x2222222222222222222222222222222222222222" }]) {
    let calls = 0;
    const api = createStrategyTransport({ baseUrl: "https://local.invalid", getSession: () => value, fetchImpl: (async () => { calls++; return Response.json({}); }) });
    await expect(api.request("s", wallet, "restart", "key")).rejects.toThrow("Sign in");
    expect(calls).toBe(0);
  }
});

test("rejected and unknown submissions do not retry or report completion", async () => {
  for (const failure of ["rejected", "unknown"]) {
    let calls = 0;
    const api = createStrategyTransport({ baseUrl: "https://local.invalid", getSession: () => session, fetchImpl: (async () => {
      calls++;
      if (failure === "unknown") throw new Error("connection lost");
      return Response.json({ error: "Custody proof required." }, { status: 409 });
    }) });
    await expect(api.request("s", wallet, "restart", "same-key")).rejects.toThrow(failure === "unknown" ? "connection lost" : "Custody proof required.");
    expect(calls).toBe(1);
  }
});

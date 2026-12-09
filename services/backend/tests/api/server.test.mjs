import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureTestEnvironment } from "../helpers/environment.mjs";

configureTestEnvironment();
const { createSocialServer } = await import("../../src/api/server.mjs");
const { ACTIVE_WALLET_HEADER } =
  await import("../../src/api/auth/walletAuth.mjs");

describe("HTTP dispatch", () => {
  let server;
  let baseUrl;
  beforeAll(async () => {
    server = createSocialServer();
    baseUrl = await server.listen({ port: 0, host: "127.0.0.1" });
  });
  afterAll(async () => {
    await server.close();
  });

  test("routes unauthenticated viewer and unknown paths", async () => {
    const me = await fetch(`${baseUrl}/v1/me`);
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ address: null });
    const unknown = await fetch(`${baseUrl}/v1/missing`);
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "Endpoint not found." });
  });

  test("keeps validation and origin errors on their routes", async () => {
    const pulse = await fetch(`${baseUrl}/v1/pulse?scope=invalid`);
    expect(pulse.status).toBe(400);
    expect(await pulse.json()).toEqual({
      error: "Choose a supported Pulse scope and period.",
    });
    const claim = await fetch(`${baseUrl}/v1/me`, { method: "POST" });
    expect(claim.status).toBe(403);
    expect(await claim.json()).toEqual({
      error: "Request origin is not allowed.",
    });
  });

  test("dispatches the feature routes", async () => {
    const market = await fetch(`${baseUrl}/v1/markets?tab=invalid`);
    expect(market.status).toBe(400);
    const candles = await fetch(
      `${baseUrl}/v1/markets/0x0000000000000000000000000000000000000011/candles?interval=7`,
    );
    expect(candles.status).toBe(400);
    const leaderboard = await fetch(`${baseUrl}/v1/leaderboards/invalid`);
    expect(leaderboard.status).toBe(404);
    const notifications = await fetch(`${baseUrl}/v1/notifications`);
    expect(notifications.status).toBe(401);
  });

  test("bridge config and validation do not require a social session", async () => {
    const configuration = await fetch(`${baseUrl}/v1/bridge/config`);
    expect(configuration.status).toBe(200);
    const body = await configuration.json();
    expect(body.destinationChainId).toBe(4153);
    expect(body).not.toHaveProperty("apiKey");
    const invalid = await fetch(`${baseUrl}/v1/bridge/quote`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceChainId: 1 }),
    });
    expect(invalid.status).toBe(400);
  });

  test("preflight retains allowed methods and active wallet header", async () => {
    const response = await fetch(`${baseUrl}/v1/me`, { method: "OPTIONS" });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toContain(
      "PATCH",
    );
    expect(response.headers.get("access-control-allow-headers")).toContain(
      ACTIVE_WALLET_HEADER,
    );
  });
});

// Exercise the actual HTTP routes and production signature verifier with a local test key.
test("wallet sign-in verifies ownership over HTTP and revokes the bearer session", async () => {
  const { privateKeyToAccount } = await import("viem/accounts");
  const { createSiweMessage } = await import("viem/siwe");
  const { config } = await import("../../src/platform/config.mjs");
  const wallet = privateKeyToAccount(`0x${"33".repeat(32)}`);
  const origin = [...config.allowedOrigins][0];
  const app = createSocialServer();
  const url = await app.listen({ port: 0, host: "127.0.0.1" });
  try {
    const headers = { Origin: origin, "Content-Type": "application/json" };
    const denied = await fetch(`${url}/v1/auth/nonce`, { method: "POST" });
    expect(denied.status).toBe(403);
    const challenge = await fetch(`${url}/v1/auth/nonce`, {
      method: "POST",
      headers,
    });
    expect(challenge.status).toBe(200);
    const { nonce } = await challenge.json();
    const message = createSiweMessage({
      address: wallet.address,
      chainId: config.chainId,
      domain: new URL(origin).host,
      uri: origin,
      nonce,
      version: "1",
    });
    const signature = await wallet.signMessage({ message });
    const verified = await fetch(`${url}/v1/auth/verify`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message, signature }),
    });
    expect(verified.status).toBe(200);
    const session = await verified.json();
    const authorized = {
      ...headers,
      Authorization: `Bearer ${session.token}`,
      [ACTIVE_WALLET_HEADER]: wallet.address,
    };
    const restored = await fetch(`${url}/v1/auth/session`, {
      headers: authorized,
    });
    expect(restored.status).toBe(200);
    expect((await restored.json()).address).toBe(wallet.address.toLowerCase());
    const logout = await fetch(`${url}/v1/auth/logout`, {
      method: "POST",
      headers: authorized,
    });
    expect(logout.status).toBe(200);
    const revoked = await fetch(`${url}/v1/auth/session`, {
      headers: authorized,
    });
    expect(revoked.status).toBe(401);
  } finally {
    await app.close();
  }
}, 20_000);

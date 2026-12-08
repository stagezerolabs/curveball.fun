import { describe, expect, test } from "bun:test";
import { verifyMessage } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import {
  createWalletAuthenticator,
  ACTIVE_WALLET_HEADER,
} from "../../../src/api/auth/walletAuth.mjs";

const account = privateKeyToAccount(`0x${"11".repeat(32)}`);
const other = privateKeyToAccount(`0x${"22".repeat(32)}`);
const origin = "https://curveball.fun";
function setup() {
  let time = Date.now();
  const auth = createWalletAuthenticator({
    chainId: 4153,
    verifyMessage,
    now: () => time,
  });
  async function sign(overrides = {}, signer = account) {
    const { nonce } = auth.challenge(origin);
    const message = createSiweMessage({
      address: account.address,
      chainId: 4153,
      domain: "curveball.fun",
      uri: origin,
      version: "1",
      nonce,
      issuedAt: new Date(time),
      ...overrides,
    });
    return { message, signature: await signer.signMessage({ message }) };
  }
  const request = (token, address = account.address) => ({
    headers: {
      authorization: `Bearer ${token}`,
      [ACTIVE_WALLET_HEADER]: address,
    },
  });
  return {
    auth,
    sign,
    request,
    advance: (ms) => {
      time += ms;
    },
  };
}

describe("wallet signature authentication", () => {
  test("requires a verified signature, binds the session to the wallet, and revokes on logout", async () => {
    const { auth, sign, request } = setup();
    expect(await auth.authenticate({ headers: {} })).toBeNull();
    const session = await auth.verify(origin, await sign());
    expect(await auth.authenticate(request(session.token))).toEqual({
      address: account.address.toLowerCase(),
      expiresAt: session.expiresAt,
    });
    await expect(
      auth.authenticate(request(session.token, other.address)),
    ).rejects.toMatchObject({ status: 403 });
    auth.logout(request(session.token));
    await expect(
      auth.authenticate(request(session.token)),
    ).rejects.toMatchObject({ status: 401 });
  });
  test("rejects signatures from another wallet", async () => {
    const { auth, sign } = setup();
    await expect(
      auth.verify(origin, await sign({}, other)),
    ).rejects.toMatchObject({ status: 401 });
  });
  test("consumes a challenge once, including concurrent verification attempts", async () => {
    const { auth, sign } = setup();
    const body = await sign();
    const results = await Promise.allSettled([
      auth.verify(origin, body),
      auth.verify(origin, body),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    await expect(auth.verify(origin, body)).rejects.toMatchObject({
      status: 401,
    });
  });
  test("rejects an expired challenge and an expired session", async () => {
    const { auth, sign, request, advance } = setup();
    const body = await sign();
    advance(6 * 60_000);
    await expect(auth.verify(origin, body)).rejects.toMatchObject({
      status: 401,
    });
    const session = await auth.verify(origin, await sign());
    advance(24 * 60 * 60_000);
    await expect(
      auth.authenticate(request(session.token)),
    ).rejects.toMatchObject({ status: 401 });
  });
  test.each([
    { chainId: 1 },
    { domain: "evil.example" },
    { uri: "https://evil.example" },
    { issuedAt: new Date(Date.now() + 60_000) },
    { expirationTime: new Date(Date.now() - 1) },
  ])("rejects mismatched or expired SIWE fields: %j", async (overrides) => {
    const { auth, sign } = setup();
    await expect(
      auth.verify(origin, await sign(overrides)),
    ).rejects.toMatchObject({ status: 401 });
  });
  test("binds challenges to their requesting origin", async () => {
    const { auth, sign } = setup();
    await expect(
      auth.verify("https://other.example", await sign()),
    ).rejects.toMatchObject({ status: 401 });
  });
  test("rejects malformed input and limits sign-in attempts", async () => {
    const { auth } = setup();
    await expect(auth.verify(origin, { message: 42 })).rejects.toMatchObject({
      status: 400,
    });
    for (let i = 0; i < 60; i++) auth.limit("127.0.0.1");
    expect(() => auth.limit("127.0.0.1")).toThrow("Too many sign-in attempts");
  });
});

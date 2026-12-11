import { afterEach, beforeEach, expect, test } from "bun:test";
import { deferWalletSessionSignOut, getWalletSession, setWalletSession, signOutWalletSession, restoreWalletSession, parseWalletSession } from "./walletSession";

const storageKey = "curveball:wallet-session";
const session = {
  token: "a".repeat(64),
  address: "0x1111111111111111111111111111111111111111",
  expiresAt: Date.now() + 60_000,
} as const;
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
const originalFetch = globalThis.fetch;
let persistent: Map<string, string>;
let tab: Map<string, string>;
function storage(values: Map<string, string>) {
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}
beforeEach(() => {
  persistent = new Map();
  tab = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage(persistent) });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage(tab) });
});
afterEach(() => {
  setWalletSession(null);
  globalThis.fetch = originalFetch;
  for (const [name, descriptor] of [
    ["localStorage", originalLocalStorage],
    ["sessionStorage", originalSessionStorage],
  ] as const) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});
test("one sign-in is available to other tabs and future visits", () => {
  setWalletSession(session);
  expect(JSON.parse(persistent.get(storageKey) ?? "null")).toEqual(session);
  expect(getWalletSession(session.address)).toEqual(session);
});
test("a different wallet cannot reuse the signed-in identity", () => {
  setWalletSession(session);
  expect(getWalletSession("0x2222222222222222222222222222222222222222")).toBeNull();
});
test("logout removes both persistent and legacy tab credentials", () => {
  setWalletSession(session);
  tab.set(storageKey, JSON.stringify(session));
  setWalletSession(null);
  expect(persistent.has(storageKey)).toBe(false);
  expect(tab.has(storageKey)).toBe(false);
  expect(getWalletSession()).toBeNull();
});

test("duplicate wallet events, chain switches, and reconnection retain the same sign-in", async () => {
  setWalletSession(session);
  for (const account of [
    { status: "connected", address: session.address },
    { status: "connected", address: session.address.toUpperCase() },
    { status: "reconnecting" },
    { status: "connecting" },
  ] as const) {
    await signOutWalletSession(account);
    expect(getWalletSession()).toEqual(session);
  }
});
test("disconnect revokes the shared session", async () => {
  globalThis.fetch = Object.assign(async () => new Response("{}"), { preconnect: originalFetch.preconnect });
  setWalletSession(session);
  await signOutWalletSession({ status: "disconnected" });
  expect(getWalletSession()).toBeNull();
  expect(persistent.has(storageKey)).toBe(false);
});
test("switching wallets clears the previous authenticated identity", async () => {
  globalThis.fetch = Object.assign(async () => new Response("{}"), { preconnect: originalFetch.preconnect });
  setWalletSession(session);
  await signOutWalletSession({ status: "connected", address: "0x2222222222222222222222222222222222222222" });
  expect(getWalletSession()).toBeNull();
});
test("a wallet disconnect event after verification does not immediately revoke the session", async () => {
  globalThis.fetch = Object.assign(async () => new Response("{}"), { preconnect: originalFetch.preconnect });
  setWalletSession(session);
  let finish: (() => void) | undefined;
  let account: { status: "connected" | "disconnected"; address?: string } = { status: "disconnected" };
  deferWalletSessionSignOut(() => account, (callback) => { finish = callback; });
  expect(getWalletSession()).toEqual(session);
  account = { status: "connected", address: session.address };
  finish?.();
  expect(getWalletSession()).toEqual(session);
});
test("a confirmed wallet change revokes the previous session after the grace period", async () => {
  globalThis.fetch = Object.assign(async () => new Response("{}"), { preconnect: originalFetch.preconnect });
  setWalletSession(session);
  let finish: (() => void) | undefined;
  deferWalletSessionSignOut(
    () => ({ status: "connected", address: "0x2222222222222222222222222222222222222222" }),
    (callback) => { finish = callback; },
  );
  expect(getWalletSession()).toEqual(session);
  finish?.();
  expect(getWalletSession()).toBeNull();
});
test("a delayed wallet event cannot revoke a newer verification", () => {
  setWalletSession(session);
  let finish: (() => void) | undefined;
  deferWalletSessionSignOut(
    () => ({ status: "disconnected" }),
    (callback) => { finish = callback; },
  );
  const newerSession = { ...session, token: "b".repeat(64) };
  setWalletSession(newerSession);
  finish?.();
  expect(getWalletSession()).toEqual(newerSession);
});
test("temporary API and network failures do not require another signature", async () => {
  for (const status of [500, 502, 503]) {
    setWalletSession(session);
    globalThis.fetch = Object.assign(async () => new Response("unavailable", { status }), { preconnect: originalFetch.preconnect });
    await restoreWalletSession();
    expect(getWalletSession()).toEqual(session);
  }
  globalThis.fetch = Object.assign(async () => { throw new TypeError("Network unavailable"); }, { preconnect: originalFetch.preconnect });
  await restoreWalletSession();
  expect(getWalletSession()).toEqual(session);
});
test("a session rejected by the API must be signed in again", async () => {
  setWalletSession(session);
  globalThis.fetch = Object.assign(async () => new Response("{}", { status: 401 }), { preconnect: originalFetch.preconnect });
  await restoreWalletSession();
  expect(getWalletSession()).toBeNull();
});
test("a late rejection cannot clear a newer sign-in", async () => {
  setWalletSession(session);
  let respond: (response: Response) => void = () => {};
  globalThis.fetch = Object.assign(() => new Promise<Response>((resolve) => { respond = resolve; }), { preconnect: originalFetch.preconnect });
  const restoring = restoreWalletSession();
  const next = { ...session, token: "b".repeat(64) };
  setWalletSession(next);
  respond(new Response("{}", { status: 401 }));
  await restoring;
  expect(getWalletSession()).toEqual(next);
});
test("sessions still work in memory when browser storage is blocked", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("Storage disabled"); } });
  setWalletSession(session);
  expect(getWalletSession()).toEqual(session);
});
test("expired and invalid expiration values cannot authenticate", () => {
  for (const expiresAt of [Date.now() - 1, NaN, Infinity]) {
    expect(parseWalletSession({ ...session, expiresAt })).toBeNull();
  }
});

test("a fresh page migrates the old session and follows sign-in/logout from other tabs", () => {
  const result = Bun.spawnSync([process.execPath, "--eval", `
    import { strict as assert } from "node:assert";
    const key = "curveball:wallet-session";
    const saved = ${JSON.stringify(session)};
    const persistent = new Map([[key, JSON.stringify({ ...saved, expiresAt: 0 })]]);
    const legacy = new Map([[key, JSON.stringify(saved)]]);
    const storage = (values) => ({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    });
    globalThis.localStorage = storage(persistent);
    globalThis.sessionStorage = storage(legacy);
    const window = new EventTarget();
    window.localStorage = globalThis.localStorage;
    globalThis.window = window;
    const { getWalletSession } = await import(${JSON.stringify(import.meta.dir + "/walletSession.ts")});
    assert.deepEqual(getWalletSession(), saved);
    assert.deepEqual(JSON.parse(persistent.get(key)), saved);
    assert.equal(legacy.has(key), false);
    const update = (value, eventKey = key) => {
      const event = new Event("storage");
      Object.assign(event, { storageArea: localStorage, key: eventKey, newValue: value });
      window.dispatchEvent(event);
    };
    const next = { ...saved, token: "b".repeat(64) };
    update(JSON.stringify(next));
    assert.deepEqual(getWalletSession(), next);
    update(null, "unrelated-key");
    assert.deepEqual(getWalletSession(), next);
    update(null);
    assert.equal(getWalletSession(), null);
    update(JSON.stringify(saved));
    update(null, null);
    assert.equal(getWalletSession(), null);
  `]);
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});

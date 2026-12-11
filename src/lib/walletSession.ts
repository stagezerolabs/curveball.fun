import { createContext, useSyncExternalStore } from "react";
import { isAddress, type Address } from "viem";
import { socialApiBaseUrl } from "../social/config";

export const WalletAuthStatusContext = createContext<
  "loading" | "authenticated" | "unauthenticated"
>("loading");

type WalletSession = { token: string; address: Address; expiresAt: number };
const storageKey = "curveball:wallet-session";
const listeners = new Set<() => void>();
let session: WalletSession | null = null;
try {
  session = parseWalletSession(JSON.parse(localStorage.getItem(storageKey) || "null"));
} catch {
  /* Storage can be disabled. */
}
if (!session) {
  try {
    session = parseWalletSession(JSON.parse(sessionStorage.getItem(storageKey) || "null"));
  } catch {
    /* Legacy tab storage can also be disabled. */
  }
}
if (session) setWalletSession(session);

export function parseWalletSession(value: unknown): WalletSession | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("token" in value) ||
    !("address" in value) ||
    !("expiresAt" in value) ||
    typeof value.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.token) ||
    typeof value.address !== "string" ||
    !isAddress(value.address) ||
    typeof value.expiresAt !== "number" ||
    !Number.isFinite(value.expiresAt) ||
    value.expiresAt <= Date.now()
  )
    return null;
  return {
    token: value.token,
    address: value.address,
    expiresAt: value.expiresAt,
  };
}
export function setWalletSession(next: WalletSession | null) {
  session = next;
  try {
    if (next) localStorage.setItem(storageKey, JSON.stringify(next));
    else localStorage.removeItem(storageKey);
  } catch {
    /* The session still works in memory. */
  }
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    /* Legacy tab storage can also be disabled. */
  }
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.storageArea !== window.localStorage) return;
    if (event.key !== storageKey && event.key !== null) return;
    try {
      session = parseWalletSession(JSON.parse(event.newValue || "null"));
    } catch {
      session = null;
    }
    for (const listener of listeners) listener();
  });
}

export async function signOutWalletSession(account: {
  address?: string;
  status: "connected" | "connecting" | "reconnecting" | "disconnected";
}) {
  const current = getWalletSession();
  if (!current) return;
  // RainbowKit also calls signOut for duplicate account events and connector changes.
  if (
    account.status !== "disconnected" &&
    (!account.address || current.address.toLowerCase() === account.address.toLowerCase())
  ) return;
  const request = walletAuthRequest("logout", {}).catch(() => {});
  setWalletSession(null);
  await request;
}

export function deferWalletSessionSignOut(
  getAccount: () => {
    address?: string;
    status: "connected" | "connecting" | "reconnecting" | "disconnected";
  },
  schedule: (callback: () => void, delay: number) => void = setTimeout,
) {
  const current = getWalletSession();
  if (!current) return;
  schedule(() => {
    if (getWalletSession()?.token !== current.token) return;
    void signOutWalletSession(getAccount());
  }, 3_000);
}

export async function restoreWalletSession() {
  const current = getWalletSession();
  if (!current) return;
  try {
    await walletAuthRequest("session");
  } catch (error) {
    if (
      error instanceof WalletAuthError && error.status === 401 &&
      getWalletSession()?.token === current.token
    ) setWalletSession(null);
  }
}

class WalletAuthError extends Error {
  constructor(readonly status: number) {
    super("Wallet sign-in failed. Please reconnect and try again.");
  }
}
export function getWalletSession(address?: string) {
  return session &&
    session.expiresAt > Date.now() &&
    (!address || session.address.toLowerCase() === address.toLowerCase())
    ? session
    : null;
}
export function useWalletSession() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => session,
    () => null,
  );
}
export async function walletAuthRequest(path: string, body?: unknown) {
  const current = getWalletSession();
  const response = await fetch(`${socialApiBaseUrl}/v1/auth/${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      ...(current
        ? {
            Authorization: `Bearer ${current.token}`,
            "X-Curveball-Wallet-Address": current.address,
          }
        : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new WalletAuthError(response.status);
  const payload: unknown = await response.json();
  return payload;
}

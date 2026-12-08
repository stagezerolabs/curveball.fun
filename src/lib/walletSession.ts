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
  const stored: unknown = JSON.parse(
    sessionStorage.getItem(storageKey) || "null",
  );
  session = parseWalletSession(stored);
} catch {
  /* Storage can be disabled. */
}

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
    if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* The session still works in memory. */
  }
  for (const listener of listeners) listener();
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
  const payload: unknown = await response.json();
  if (!response.ok)
    throw new Error("Wallet sign-in failed. Please reconnect and try again.");
  return payload;
}

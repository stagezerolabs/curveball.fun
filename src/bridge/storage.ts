import { useSyncExternalStore } from "react";
import { isPendingTransfer, type PendingTransfer } from "./model";
import type { Address } from "viem";

const eventName = "curveball:bridge-change";
const key = (address: Address) =>
  `curveball:bridge:v1:${address.toLowerCase()}`;
export function readTransfer(address: Address): PendingTransfer | null {
  const raw = localStorage.getItem(key(address));
  if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  if (
    !isPendingTransfer(value) ||
    value.address.toLowerCase() !== address.toLowerCase()
  )
    throw new Error(
      "Saved bridge data could not be read. Resolve the saved transfer before sending again.",
    );
  return value;
}
export function saveTransfer(value: PendingTransfer) {
  localStorage.setItem(key(value.address), JSON.stringify(value));
  window.dispatchEvent(new Event(eventName));
}
export function removeTransfer(address: Address) {
  localStorage.removeItem(key(address));
  window.dispatchEvent(new Event(eventName));
}
export function useSavedTransfer(address: Address | undefined) {
  const raw = useSyncExternalStore(
    (notify) => {
      window.addEventListener("storage", notify);
      window.addEventListener(eventName, notify);
      return () => {
        window.removeEventListener("storage", notify);
        window.removeEventListener(eventName, notify);
      };
    },
    () => {
      try {
        return address ? localStorage.getItem(key(address)) : null;
      } catch {
        return "storage-unavailable";
      }
    },
    () => null,
  );
  if (!raw) return { transfer: null, error: "" };
  try {
    const value: unknown = JSON.parse(raw);
    if (
      isPendingTransfer(value) &&
      address &&
      value.address.toLowerCase() === address.toLowerCase()
    )
      return { transfer: value, error: "" };
  } catch {
    /* The saved value remains intact for recovery. */
  }
  return {
    transfer: null,
    error:
      "Saved bridge data is unavailable. Sending is disabled to prevent a duplicate transfer.",
  };
}

import { expect, test } from "bun:test";
import { createRequire } from "node:module";

// Exercise RainbowKit's QR renderer so incompatible transitive updates fail here.
const requireRainbowKit = createRequire(import.meta.resolve("@rainbow-me/rainbowkit"));
const { create } = await import(requireRainbowKit.resolve("cuer/QrCode"));

test("RainbowKit can generate a WalletConnect QR code", () => {
  const uri = `wc:${"a".repeat(64)}@2?relay-protocol=irn&symKey=${"b".repeat(64)}`;
  const qr = create(uri);
  expect(qr.edgeLength).toBeGreaterThan(0);
  expect(qr.grid).toHaveLength(qr.edgeLength);
  expect(qr.grid.flat().some(Boolean)).toBe(true);
});

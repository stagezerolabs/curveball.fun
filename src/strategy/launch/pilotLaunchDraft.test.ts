import { expect, test } from "bun:test";
import { pilotLaunchDraft } from "./pilotLaunchDraft";

const base = { name: " Example ", symbol: "ex1", side: "short", margin: "99.000001", uri: "ipfs://metadata", artwork: null };
const cap = 100_000_000n;

test("keeps the creator's side, exact cap and normalized token identity", () => {
  expect(pilotLaunchDraft(base, cap)).toEqual({
    name: "Example", symbol: "EX1", side: "short", marginCap: 99_000_001n, uri: "ipfs://metadata",
  });
});

test("rejects missing side, over-cap margin and unsafe metadata", () => {
  expect(() => pilotLaunchDraft({ ...base, side: "" }, cap)).toThrow("direction");
  expect(() => pilotLaunchDraft({ ...base, margin: "100.000001" }, cap)).toThrow("pilot limit");
  expect(() => pilotLaunchDraft({ ...base, margin: "1.0000001" }, cap)).toThrow("up to 6 decimals");
  expect(() => pilotLaunchDraft({ ...base, uri: "https://person:secret@example.com/metadata" }, cap)).toThrow("public");
  expect(() => pilotLaunchDraft({ ...base, uri: "javascript:alert(1)" }, cap)).toThrow("public");
});

import { describe, expect, test } from "bun:test";
import { encodeAbiParameters, parseAbiParameters } from "viem";
import { namehash } from "viem/ens";
import { createOnchainRnsResolver } from "../../../../src/api/features/rns/onchain.mjs";

const address = "0x980aa86e37dbfb41b052a387d33d30d59ea3cd05";

function fixture(labels, { wrapped = false, resolvedAddress = address, onIndexRead = () => {} } = {}) {
  const registrations = labels.map((label, index) => ({
    decoded: { method_call: "NameRegistered(string,bytes32,address,uint256)" },
    topics: [null, null, namehash(`${label}.rise`)],
    transaction_hash: `0x${String(index + 1).repeat(64)}`,
  }));
  const fetchImpl = async (url) => {
    if (url.endsWith("/logs")) {
      onIndexRead();
      return Response.json({ items: registrations, next_page_params: null });
    }
    const index = Number.parseInt(url.slice(-64, -63), 10) - 1;
    return Response.json(wrapped
      ? { raw_input: `0xdeadbeef${"fae2253b"}${encodeAbiParameters(parseAbiParameters("string"), [labels[index]]).slice(2)}` }
      : { decoded_input: { parameters: [{ name: "name", value: labels[index] }] } });
  };
  const client = {
    multicall: async ({ contracts }) =>
      contracts.map(({ functionName }) => ({
        status: "success",
        result: functionName === "resolver"
          ? "0x36D6383774631565AB0D8F3710748610631A675d"
          : functionName === "addr" ? resolvedAddress : address,
      })),
    readContract: async () => 1821768511n,
  };
  return createOnchainRnsResolver({
    fetchImpl,
    client,
    now: () => 1796900000000,
  });
}

describe("RNS onchain resolver", () => {
  test("shares the discovered name index across wallet lookups", async () => {
    let indexReads = 0;
    const resolve = fixture(["gigachad"], { onIndexRead: () => { indexReads += 1; } });
    await resolve(address);
    await resolve("0x0000000000000000000000000000000000000001");
    expect(indexReads).toBe(1);
  });

  test("resolves a single name verified against registry ownership and resolver address", async () => {
    expect(await fixture(["gigachad"])(address)).toEqual({
      primaryName: "gigachad.rise",
      expiry: 1821768511,
    });
  });

  test("does not guess a primary name when a wallet has multiple active names", async () => {
    expect(await fixture(["gigachad", "another"])(address)).toBeNull();
  });

  test("recovers a label from wrapped registration calldata", async () => {
    expect((await fixture(["gigachad"], { wrapped: true })(address))?.primaryName)
      .toBe("gigachad.rise");
  });

  test("rejects a name that resolves to a different wallet", async () => {
    const other = "0x0000000000000000000000000000000000000001";
    expect(await fixture(["gigachad"], { resolvedAddress: other })(address)).toBeNull();
  });
});

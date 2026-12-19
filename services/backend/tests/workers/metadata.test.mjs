import { afterEach, expect, test } from "bun:test";

process.env.SOCIAL_DATABASE_URL ||= "postgres://unused:unused@localhost:5432/unused";
process.env.SOCIAL_LAUNCHPAD_ADDRESS ||= "0x5cc42e772f67089b4670eec4dcd904be2f2d511c";
process.env.SOCIAL_DEPLOYMENT_BLOCK ||= "1";
const { fetchMetadata } = await import("../../src/workers/metadata.mjs");
const { config } = await import("../../src/platform/config.mjs");
const cid = `bafy${"a".repeat(55)}`;
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("legacy IPFS metadata uses public gateway after primary misses", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return url === `${config.ipfsGateway}${cid}`
      ? new Response(null, { status: 404 })
      : Response.json({ name: "Legacy", image: `ipfs://${cid}` });
  };
  const metadata = await fetchMetadata(`ipfs://${cid}`);
  expect(calls).toEqual([
    `${config.ipfsGateway}${cid}`, `https://ipfs.filebase.io/ipfs/${cid}`,
  ]);
  expect(metadata.imageUrl).toBe(`https://ipfs.filebase.io/ipfs/${cid}`);
});

test("does not fetch untrusted metadata or resolve hostile image URLs", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ image: "https://attacker.example/track.png" });
  };
  expect(await fetchMetadata("https://attacker.example/metadata.json")).toBeNull();
  expect(calls).toBe(0);
  expect((await fetchMetadata(`ipfs://${cid}`)).imageUrl).toBeNull();
});

import { afterEach, expect, test } from "bun:test";
import {
  publicContentUrl,
  tokenArtworkUrl,
  tokenDescription,
} from "./tokenMetadata";

const cid = `bafy${"a".repeat(55)}`;
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("only resolves HTTPS and valid IPFS paths", () => {
  expect(publicContentUrl(`ipfs://${cid}`)).toBe(
    `https://gateway.pinata.cloud/ipfs/${cid}`,
  );
  expect(publicContentUrl("javascript:alert(1)")).toBeNull();
  expect(publicContentUrl("ipfs://bad-cid")).toBeNull();
  expect(publicContentUrl("https://gateway.pinata.cloud/ipfs/test")).toBe(
    "https://gateway.pinata.cloud/ipfs/test",
  );
  expect(publicContentUrl("https://attacker.example/track.png")).toBeNull();
  expect(
    publicContentUrl("https://gateway.pinata.cloud@attacker.example/track.png"),
  ).toBeNull();
  expect(
    publicContentUrl("https://user:password@gateway.pinata.cloud/ipfs/test"),
  ).toBeNull();
});

test("uses the configured gateway while retaining existing Pinata HTTPS links", () => {
  const result = Bun.spawnSync([process.execPath, "-e", `
    import { publicContentUrl } from "./src/lib/tokenMetadata.ts";
    console.log(JSON.stringify([
      publicContentUrl("ipfs://${cid}"),
      publicContentUrl("https://assets.example/ipfs/${cid}"),
      publicContentUrl("https://gateway.pinata.cloud/ipfs/${cid}"),
      publicContentUrl("https://assets.example.attacker.test/track.png"),
    ]));
  `], {
    cwd: new URL("../../", import.meta.url).pathname,
    env: { ...process.env, VITE_IPFS_GATEWAY: "https://assets.example/ipfs/" },
  });
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toEqual([
    `https://assets.example/ipfs/${cid}`,
    `https://assets.example/ipfs/${cid}`,
    `https://gateway.pinata.cloud/ipfs/${cid}`,
    null,
  ]);
});

test("reads the image recorded in token metadata", async () => {
  let calls = 0;
  globalThis.fetch = (async (url) => {
    calls += 1;
    expect(url).toBe(`https://gateway.pinata.cloud/ipfs/${cid}`);
    return Response.json({
      image: `ipfs://${cid}`,
      description: "A test market",
    });
  }) as typeof fetch;
  expect(await tokenArtworkUrl(`ipfs://${cid}`)).toBe(
    `https://gateway.pinata.cloud/ipfs/${cid}`,
  );
  expect(await tokenDescription(`ipfs://${cid}`)).toBe("A test market");
  expect(await tokenArtworkUrl(`ipfs://${cid}`)).toBe(
    `https://gateway.pinata.cloud/ipfs/${cid}`,
  );
  expect(calls).toBe(1);
});

test("ignores oversized or unsafe metadata", async () => {
  globalThis.fetch = (async () =>
    new Response("x".repeat(32_001))) as unknown as typeof fetch;
  expect(await tokenArtworkUrl(`ipfs://bafy${"c".repeat(55)}`)).toBeNull();
  globalThis.fetch = (async () =>
    Response.json({ image: "javascript:alert(1)" })) as unknown as typeof fetch;
  expect(await tokenArtworkUrl(`ipfs://bafy${"d".repeat(55)}`)).toBeNull();
});

test("falls back for legacy IPFS metadata and resolves its image on the public gateway", async () => {
  const legacyCid = `bafy${"e".repeat(55)}`;
  const calls: string[] = [];
  globalThis.fetch = (async (url) => {
    calls.push(String(url));
    if (String(url).startsWith("https://gateway.pinata.cloud/"))
      return new Response(null, { status: 404 });
    return Response.json({ image: `ipfs://${legacyCid}` });
  }) as typeof fetch;
  expect(await tokenArtworkUrl(`ipfs://${legacyCid}`)).toBe(
    `https://ipfs.filebase.io/ipfs/${legacyCid}`,
  );
  expect(calls).toEqual([
    `https://gateway.pinata.cloud/ipfs/${legacyCid}`,
    `https://ipfs.filebase.io/ipfs/${legacyCid}`,
  ]);
});

test("fallback metadata cannot point images at arbitrary HTTPS hosts", async () => {
  const legacyCid = `bafy${"f".repeat(55)}`;
  globalThis.fetch = (async (url) =>
    String(url).startsWith("https://gateway.pinata.cloud/")
      ? new Response(null, { status: 404 })
      : Response.json({ image: "https://attacker.example/track.png" })) as typeof fetch;
  expect(await tokenArtworkUrl(`ipfs://${legacyCid}`)).toBeNull();
});

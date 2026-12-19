import { afterEach, beforeEach, expect, test } from "bun:test";
import { POST } from "./artwork.js";

const png = new File(
  [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0])],
  "test.png",
  { type: "image/png" },
);
const originalFetch = globalThis.fetch;
const configuration = {
  FILEBASE_ACCESS_KEY_ID: "test-key",
  FILEBASE_SECRET_ACCESS_KEY: "test-secret",
  FILEBASE_BUCKET: "curveball-assets",
  FILEBASE_ENDPOINT: "https://s3.filebase.com",
  FILEBASE_REGION: "us-east-1",
};
const originalConfiguration = Object.fromEntries(
  Object.keys(configuration).map((key) => [key, process.env[key]]),
);

beforeEach(() => {
  Object.assign(process.env, configuration);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalConfiguration)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function request(fields, origin = "https://curveball.test", signal) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return POST(
    new Request("https://curveball.test/api/artwork", {
      method: "POST",
      headers: { Origin: origin },
      body: form,
      signal,
    }),
  );
}

test("rejects cross-origin and invalid image uploads before storage", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({});
  };
  expect(
    (await request({ kind: "image", artwork: png }, "https://elsewhere.test"))
      .status,
  ).toBe(403);
  const fake = new File(["not an image"], "fake.png", { type: "image/png" });
  expect((await request({ kind: "image", artwork: fake })).status).toBe(400);
  expect(calls).toBe(0);
});

test("pins an image without a wallet signature, then pins its token metadata", async () => {
  const imageCid = "bafk" + "a".repeat(55);
  const metadataCid = "bafk" + "b".repeat(55);
  const uploads = [];
  globalThis.fetch = async (upload) => {
    expect(upload.url).toMatch(/^https:\/\/s3\.filebase\.com\/curveball-assets\/(artwork|metadata)\/[a-f0-9]{64}\./);
    expect(upload.method).toBe("PUT");
    expect(upload.headers.get("authorization")).toContain("Credential=test-key/");
    expect(upload.headers.get("authorization")).toContain("/us-east-1/s3/aws4_request");
    expect(upload.redirect).toBe("error");
    uploads.push(await upload.blob());
    return new Response(null, {
      headers: { "x-amz-meta-cid": uploads.length === 1 ? imageCid : metadataCid },
    });
  };

  const imageResponse = await request({ kind: "image", artwork: png });
  expect(imageResponse.status).toBe(200);
  expect(await imageResponse.json()).toEqual({ cid: imageCid });

  const metadataResponse = await request({
    kind: "metadata",
    imageCid,
    name: "Demo",
    symbol: "demo",
    bio: "A short introduction",
    description: "A longer story about Demo.",
    website: "https://demo.example",
    xUrl: "https://x.com/demo",
    telegramUrl: "https://t.me/demo",
    discordUrl: "https://discord.gg/demo",
  });
  expect(metadataResponse.status).toBe(200);
  expect(await metadataResponse.json()).toEqual({
    uri: `ipfs://${metadataCid}`,
  });
  expect(JSON.parse(await uploads[1].text())).toEqual({
    name: "Demo",
    symbol: "DEMO",
    image: `ipfs://${imageCid}`,
    bio: "A short introduction",
    description: "A longer story about Demo.",
    website: "https://demo.example/",
    external_url: "https://demo.example/",
    xUrl: "https://x.com/demo",
    telegramUrl: "https://t.me/demo",
    discordUrl: "https://discord.gg/demo",
  });
});

test("metadata requires a valid pinned image CID and token details", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({});
  };
  expect(
    (
      await request({
        kind: "metadata",
        imageCid: "invalid",
        name: "Demo",
        symbol: "DEMO",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await request({
        kind: "metadata",
        imageCid: "bafy" + "a".repeat(55),
        name: "",
        symbol: "DEMO",
      })
    ).status,
  ).toBe(400);
  expect(calls).toBe(0);
});

test("rejects unsafe social links before storage", async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return Response.json({});
  };
  const response = await request({
    kind: "metadata",
    imageCid: "bafy" + "a".repeat(55),
    name: "Demo",
    symbol: "DEMO",
    xUrl: "https://x.com.evil.example/demo",
  });
  expect(response.status).toBe(400);
  expect(called).toBe(false);
});

test("requires Filebase credentials and an IPFS endpoint", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response();
  };
  delete process.env.FILEBASE_SECRET_ACCESS_KEY;
  expect((await request({ kind: "image", artwork: png })).status).toBe(503);
  process.env.FILEBASE_SECRET_ACCESS_KEY = "test-secret";
  process.env.FILEBASE_ENDPOINT = "https://s3.filebase.io";
  expect((await request({ kind: "image", artwork: png })).status).toBe(503);
  expect(calls).toBe(0);
});

test("reads the CID from HEAD when PUT omits it", async () => {
  const cid = "bafy" + "a".repeat(55);
  const calls = [];
  globalThis.fetch = async (upload) => {
    calls.push({ method: upload.method, url: upload.url });
    return new Response(null, {
      headers: upload.method === "HEAD" ? { "x-amz-meta-cid": cid } : {},
    });
  };
  const response = await request({ kind: "image", artwork: png });
  expect(await response.json()).toEqual({ cid });
  expect(calls.map((call) => call.method)).toEqual(["PUT", "HEAD"]);
  expect(calls[0].url).toBe(calls[1].url);
});

test("retries identical content at the same object key", async () => {
  const urls = [];
  globalThis.fetch = async (upload) => {
    urls.push(upload.url);
    return new Response(null, {
      headers: { "x-amz-meta-cid": "bafy" + "a".repeat(55) },
    });
  };
  expect((await request({ kind: "image", artwork: png })).status).toBe(200);
  expect((await request({ kind: "image", artwork: png })).status).toBe(200);
  expect(urls[0]).toBe(urls[1]);
});

test("rejects a malformed storage CID", async () => {
  globalThis.fetch = async () => new Response(null, {
    headers: { "x-amz-meta-cid": "not-a-cid" },
  });
  const response = await request({ kind: "image", artwork: png });
  expect(response.status).toBe(502);
  expect((await response.json()).error).toContain("valid content identifier");
});

test("reports provider quota and credential failures without leaking its response", async () => {
  for (const status of [402, 429, 507, 401, 403, 404]) {
    globalThis.fetch = async () => new Response("sensitive upstream details", { status });
    const response = await request({ kind: "image", artwork: png });
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("sensitive");
  }
});

test("reports network failures without exposing credentials", async () => {
  globalThis.fetch = async () => { throw new Error("test-secret"); };
  const response = await request({ kind: "image", artwork: png });
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: "Artwork upload failed. Try again." });
});

test("passes cancellation to the provider and reports an interrupted upload", async () => {
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = async (upload) => {
    expect(upload.signal.aborted).toBe(true);
    upload.signal.throwIfAborted();
  };
  const response = await request({ kind: "image", artwork: png }, "https://curveball.test", controller.signal);
  expect(response.status).toBe(504);
});

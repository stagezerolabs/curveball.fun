import { describe, expect, test } from "bun:test";
import { decodeFunctionData, encodeFunctionData, parseAbi } from "viem";
import fixture from "./fixtures/base-eth-quote.json";
import usdcFixture from "./fixtures/ethereum-usdc-quote.json";
import {
  createBridgeService,
  normalizeQuote,
  normalizeStatus,
  parseQuoteRequest,
} from "../../../src/api/features/bridge/socket.mjs";

const address = fixture.result.userAddress;
const body = {
  sourceChainId: 8453,
  destinationChainId: 4153,
  address,
  amount: fixture.result.input.amount,
};
const quoteId = fixture.result.routes[0].quoteId;
function quote() {
  const value = structuredClone(fixture);
  value.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
  return value;
}
function status(state = "PENDING") {
  return {
    success: true,
    result: {
      quoteId,
      status: state,
      origin: { chainId: 8453, userAddress: address, txHash: null },
      destination: { chainId: 4153, receiverAddress: address, txHash: null },
    },
  };
}
describe("Socket bridge boundary", () => {
  test("allows only explicit ETH/USDC conversions for same-chain RISE funding", () => {
    expect(parseQuoteRequest({ ...body, sourceChainId: 4153, destinationChainId: 4153, asset: "ETH", outputAsset: "USDC" })).toMatchObject({ asset: "ETH", outputAsset: "USDC" });
    expect(() => parseQuoteRequest({ ...body, sourceChainId: 4153, destinationChainId: 4153, asset: "ETH" })).toThrow();
    expect(() => parseQuoteRequest({ ...body, outputAsset: "USD" })).toThrow();
    expect(() => parseQuoteRequest({ ...body, sourceChainId: 8453, destinationChainId: 8453, asset: "ETH", outputAsset: "USDC" })).toThrow();
  });
  test("validates the requested output asset independently from the source asset", () => {
    const raw = quote();
    const output = raw.result.routes[0].output.token;
    Object.assign(output, { address: "0xe436820ba0c69702c1d3e601d421c0ef38262739", decimals: 6, symbol: "USDC.e" });
    expect(normalizeQuote(raw, body).routes).toEqual([]);
    expect(normalizeQuote(raw, { ...body, outputAsset: "USDC" }).routes[0]).toMatchObject({ asset: "ETH", outputAsset: "USDC" });
  });
  test("normalizes a same-chain RISE conversion using its DEX provider", () => {
    const raw = quote();
    raw.result.originChainId = 4153;
    raw.result.input.token.chainId = 4153;
    const route = raw.result.routes[0];
    route.txData.object.chainId = 4153;
    route.gasFee.gasToken.chainId = 4153;
    Object.assign(route.output.token, { address: "0xe436820ba0c69702c1d3e601d421c0ef38262739", decimals: 6, symbol: "USDC.e" });
    route.routeDetails.dexDetails = { protocol: { displayName: "Kyberswap" } };
    route.routeDetails.bridgeDetails = null;
    expect(normalizeQuote(raw, { ...body, sourceChainId: 4153, outputAsset: "USDC" }).routes[0]).toMatchObject({ provider: "Kyberswap", outputAsset: "USDC" });
  });
  test("rejects altered outer token and amount or inner wallet while metadata stays valid", () => {
    const request = {
      sourceChainId: 1,
      destinationChainId: 4153,
      address: usdcFixture.result.userAddress,
      amount: usdcFixture.result.input.amount,
      asset: "USDC",
    };
    const holderAbi = parseAbi(["function exec(address operator,address token,uint256 amount,address target,bytes data) payable returns (bytes)"]);
    const routerAbi = parseAbi(["function bridge(bytes32 quoteId,(address user,address inputToken,uint256 inputAmount) input,(address receiver,uint256 amount) fee,(address target,address approvalSpender,uint256 value) bridgeData,bytes bridgeCallData) payable"]);
    for (const kind of ["token", "amount", "recipient"]) {
      const raw = structuredClone(usdcFixture);
      raw.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
      const original = raw.result.routes[0].txData.object.data;
      const holder = decodeFunctionData({ abi: holderAbi, data: original });
      const args = [...holder.args];
      if (kind === "token") args[1] = request.address;
      if (kind === "amount") args[2] = 1n;
      if (kind === "recipient") {
        const router = decodeFunctionData({ abi: routerAbi, data: args[4] });
        const inner = [...router.args];
        inner[1] = { ...inner[1], user: "0x0000000000000000000000000000000000000001" };
        args[4] = encodeFunctionData({ abi: routerAbi, functionName: "bridge", args: inner });
      }
      raw.result.routes[0].txData.object.data = encodeFunctionData({ abi: holderAbi, functionName: "exec", args });
      expect(normalizeQuote(raw, request).routes).toEqual([]);
    }
  });
  test("accepts a live USDC to USDC.e route and rejects a changed approval or recipient", () => {
    const raw = structuredClone(usdcFixture);
    raw.result.routes[0].expiresAt = Math.floor(Date.now() / 1000) + 120;
    const request = {
      sourceChainId: 1,
      destinationChainId: 4153,
      address: raw.result.userAddress,
      amount: raw.result.input.amount,
      asset: "USDC",
    };
    expect(normalizeQuote(raw, request).routes[0]).toMatchObject({
      asset: "USDC",
      approval: { amount: request.amount },
      transaction: { value: "0" },
    });
    const badSpender = structuredClone(raw);
    badSpender.result.routes[0].approval.spenderAddress = request.address;
    expect(normalizeQuote(badSpender, request).routes).toEqual([]);
    const badToken = structuredClone(raw);
    badToken.result.routes[0].output.token.address = request.address;
    expect(normalizeQuote(badToken, request).routes).toEqual([]);
    const badRecipient = structuredClone(raw);
    badRecipient.result.receiverAddress = "0x0000000000000000000000000000000000000001";
    expect(() => normalizeQuote(badRecipient, request)).toThrow();
  });
  test("normalizes a captured live ETH quote without changing calldata", () => {
    const raw = quote();
    const result = normalizeQuote(raw, body);
    expect(result.routes).toHaveLength(1);
    expect(result.routes[0].transaction).toEqual({
      to: raw.result.routes[0].txData.object.to,
      data: raw.result.routes[0].txData.object.data,
      value: body.amount,
    });
    expect(result.routes[0].fee.bps).toBe(20);
    expect(result.routes[0].destinationChainId).toBe(4153);
  });
  test("fixes recipient, tokens, and user operation in the upstream request", async () => {
    let requested;
    const service = createBridgeService({
      mode: "public",
      chainId: 4153,
      fetchImpl: async (url) => {
        requested = new URL(url);
        return Response.json(quote());
      },
    });
    await service.quote(
      {
        ...body,
        receiverAddress: "0x0000000000000000000000000000000000000001",
      },
      "client",
    );
    expect(requested.origin).toBe("https://public-backend.socket.tech");
    expect(requested.searchParams.get("destinationChainId")).toBe("4153");
    expect(requested.searchParams.get("receiverAddress")).toBe(address);
    expect(requested.searchParams.get("userOps")).toBe("tx");
  });
  test.each([
    { sourceChainId: 10 },
    { sourceChainId: 4153 },
    { destinationChainId: 1 },
    { amount: "0" },
    { amount: "1.2" },
    { amount: "-1" },
    { amount: String(2n ** 256n) },
    { amount: "1e18" },
    { amount: 100 },
    { address: "0x0000000000000000000000000000000000000000" },
  ])("rejects invalid user input %j", (bad) =>
    expect(() => parseQuoteRequest({ ...body, ...bad })).toThrow(),
  );
  test.each([
    (r) => {
      r.expiresAt = 1;
    },
    (r) => {
      r.txData.object.to = address;
    },
    (r) => {
      r.txData.object.to = 123;
    },
    (r) => {
      r.txData.object.chainId = 1;
    },
    (r) => {
      r.txData.object.value = "100";
    },
    (r) => {
      r.txData.kind = "svm_instructions";
    },
    (r) => {
      r.output.token.chainId = 1;
    },
    (r) => {
      r.output.token.address = address;
    },
    (r) => {
      r.output.minAmountOut = "99999999999999999999";
    },
    (r) => {
      r.approval = { spenderAddress: address };
    },
    (r) => {
      r.gasFee.estimatedFee = "NaN";
    },
  ])("drops unsafe or stale routes", (mutate) => {
    const raw = quote();
    mutate(raw.result.routes[0]);
    expect(normalizeQuote(raw, body).routes).toEqual([]);
  });
  test("malformed upstream route entries do not reach the wallet", () => {
    const raw = quote();
    raw.result.routes = [null, "unexpected", 100, {}];
    expect(normalizeQuote(raw, body).routes).toEqual([]);
  });
  test("rejects a mismatched top-level recipient or amount", () => {
    const raw = quote();
    raw.result.receiverAddress = "0x0000000000000000000000000000000000000001";
    expect(() => normalizeQuote(raw, body)).toThrow();
    expect(() => normalizeQuote(quote(), { ...body, amount: "12" })).toThrow();
  });
  test("credentials stay in dedicated server request headers", async () => {
    const service = createBridgeService({
      mode: "dedicated",
      chainId: 4153,
      apiKey: "test-key",
      affiliateId: "test-affiliate",
      fetchImpl: async (url, options) => {
        expect(new URL(url).origin).toBe(
          "https://dedicated-backend.socket.tech",
        );
        expect(options.headers["x-api-key"]).toBe("test-key");
        expect(options.headers.affiliate).toBe("test-affiliate");
        return Response.json(quote());
      },
    });
    expect(JSON.stringify(service.configuration())).not.toContain("test-key");
    await service.quote(body, "client");
  });
  test.each([
    { mode: "off", chainId: 4153 },
    { mode: "public", chainId: 11155931 },
    { mode: "dedicated", chainId: 4153 },
    { mode: "dedicated", chainId: 4153, apiKey: "test-key" },
    { mode: "dedicated", chainId: 4153, affiliateId: "test-affiliate" },
  ])("fails closed without configured mainnet access", async (options) => {
    const service = createBridgeService({
      ...options,
      fetchImpl: () => {
        throw new Error("Must not call");
      },
    });
    expect(service.configuration().enabled).toBe(false);
    await expect(service.quote(body, "client")).rejects.toMatchObject({
      status: 503,
    });
  });
  test("limits quote traffic before reaching Socket", async () => {
    let calls = 0;
    const service = createBridgeService({
      mode: "public",
      chainId: 4153,
      fetchImpl: async () => {
        calls++;
        return Response.json(quote());
      },
    });
    for (let i = 0; i < 12; i++) await service.quote(body, "client");
    await expect(service.quote(body, "client")).rejects.toMatchObject({
      status: 429,
    });
    expect(calls).toBe(12);
  });
  test("normalizes refund and unknown status without inventing completion", () => {
    for (const state of [
      "REFUNDING",
      "REFUND_FAILED",
      "MANUAL_REVIEW_REQUIRED",
      "REFUNDED",
      "EXPIRED",
    ])
      expect(normalizeStatus(status(state), quoteId).status).toBe(state);
    expect(normalizeStatus(status("NEW_PROVIDER_STATE"), quoteId).status).toBe(
      "UNKNOWN",
    );
  });
  test("rejects mismatched status identities and chains", () => {
    const raw = status();
    raw.result.destination.chainId = 1;
    expect(() => normalizeStatus(raw, quoteId)).toThrow();
    expect(() => normalizeStatus(status(), `0x${"aa".repeat(32)}`)).toThrow();
  });
  test("accepts Ethereum to RISE and RISE to Ethereum native ETH routes", () => {
    for (const [sourceChainId, destinationChainId] of [[1, 4153], [4153, 1]]) {
      const raw = quote();
      raw.result.originChainId = sourceChainId;
      raw.result.destinationChainId = destinationChainId;
      raw.result.input.token.chainId = sourceChainId;
      const route = raw.result.routes[0];
      route.txData.object.chainId = sourceChainId;
      route.output.token.chainId = destinationChainId;
      route.gasFee.gasToken.chainId = sourceChainId;
      const request = { ...body, sourceChainId, destinationChainId };
      expect(normalizeQuote(raw, request).routes[0]).toMatchObject({ sourceChainId, destinationChainId, address, inputAmount: body.amount });
      const state = status();
      state.result.origin.chainId = sourceChainId;
      state.result.destination.chainId = destinationChainId;
      expect(normalizeStatus(state, quoteId)).toMatchObject({ sourceChainId, destinationChainId });
    }
  });
  test("deduplicates status requests and caches briefly", async () => {
    let calls = 0;
    const service = createBridgeService({
      mode: "public",
      chainId: 4153,
      fetchImpl: async () => {
        calls++;
        return Response.json(status());
      },
    });
    await Promise.all([
      service.status(quoteId, "one"),
      service.status(quoteId, "two"),
    ]);
    await service.status(quoteId, "one");
    expect(calls).toBe(1);
    await expect(
      service.status("https://untrusted.example/", "client"),
    ).rejects.toMatchObject({ status: 400 });
  });
  test("handles upstream failures without leaking response details", async () => {
    const service = createBridgeService({
      mode: "public",
      chainId: 4153,
      fetchImpl: async () =>
        new Response("secret upstream text", { status: 403 }),
    });
    await expect(service.quote(body, "client")).rejects.toThrow(
      "Socket is unavailable",
    );
  });
  test("reports a public endpoint rate limit with its retry time", async () => {
    const service = createBridgeService({
      mode: "public",
      chainId: 4153,
      fetchImpl: async () => new Response("private provider response", {
        status: 429,
        headers: { "Retry-After": "2858" },
      }),
    });
    await expect(service.quote(body, "client")).rejects.toMatchObject({
      status: 429,
      retryAfter: 2858,
      message: "Bungee's public bridge endpoint is rate limited. Try again in about 48 minutes.",
    });
  });
  test("reports dedicated endpoint rate limits without calling them public", async () => {
    const service = createBridgeService({
      mode: "dedicated",
      chainId: 4153,
      apiKey: "test-key",
      affiliateId: "test-affiliate",
      fetchImpl: async () => new Response("private provider response", {
        status: 429,
        headers: { "Retry-After": "60" },
      }),
    });
    await expect(service.quote(body, "client")).rejects.toMatchObject({
      status: 429,
      retryAfter: 60,
      message: "Bungee's bridge API is rate limited. Try again in about 1 minute.",
    });
  });
});

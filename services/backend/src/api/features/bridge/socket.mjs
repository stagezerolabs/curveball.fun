import { decodeFunctionData, isAddress, parseAbi, zeroAddress } from "viem";

export const NATIVE_TOKEN = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
export const USDC_TOKENS = Object.freeze({
  1: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  8453: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
  42161: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
  4153: "0xe436820ba0c69702c1d3e601d421c0ef38262739",
});
export const SOURCE_CHAINS = [8453, 42161, 1, 4153];
const destinationFor = (source) => (source === 4153 ? 1 : 4153);
const TARGETS = new Set([
  "0x50c4e75a512f2a14a7b304787adf79c4531a5909",
  "0x50cfe7c1938db66a1a6d2e86d36f39fbef3d5c4a",
]);
const OPEN_ROUTER = "0x50cfe7c1938db66a1a6d2e86d36f39fbef3d5c4a";
const HOLDER_ABI = parseAbi([
  "function exec(address operator,address token,uint256 amount,address target,bytes data) payable returns (bytes)",
]);
const ROUTER_ABI = parseAbi([
  "function bridge(bytes32 quoteId,(address user,address inputToken,uint256 inputAmount) input,(address receiver,uint256 amount) fee,(address target,address approvalSpender,uint256 value) bridgeData,bytes bridgeCallData) payable",
]);
const HASH = /^0x[0-9a-fA-F]{64}$/;
const UINT = /^(0|[1-9]\d{0,77})$/;
const STATES = new Set([
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "FAILED",
  "EXPIRED",
  "REFUNDING",
  "REFUNDED",
  "REFUND_FAILED",
  "MANUAL_REVIEW_REQUIRED",
]);
const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });
const uint = (x) =>
  typeof x === "string" && UINT.test(x) && BigInt(x) < 2n ** 256n;
const positive = (x) => uint(x) && BigInt(x) > 0n;
const address = (x) =>
  typeof x === "string" &&
  isAddress(x, { strict: false }) &&
  x.toLowerCase() !== zeroAddress;
const same = (a, b) =>
  typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const native = (token, chainId) =>
  token?.chainId === chainId &&
  same(token.address, NATIVE_TOKEN) &&
  token.decimals === 18;
const usdc = (token, chainId) =>
  token?.chainId === chainId &&
  same(token.address, USDC_TOKENS[chainId]) &&
  token.decimals === 6 &&
  token.symbol === (chainId === 4153 ? "USDC.e" : "USDC");
const tokenMatches = (token, chainId, asset) =>
  asset === "USDC" ? usdc(token, chainId) : native(token, chainId);
const finite = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;
function validUsdcCalldata(data, request, quoteId) {
  try {
    const holder = decodeFunctionData({ abi: HOLDER_ABI, data });
    if (holder.functionName !== "exec") return false;
    const [operator, token, amount, target, innerData] = holder.args;
    if (
      !same(operator, OPEN_ROUTER) ||
      !same(target, OPEN_ROUTER) ||
      !same(token, USDC_TOKENS[request.sourceChainId]) ||
      amount !== BigInt(request.amount)
    ) return false;
    const router = decodeFunctionData({ abi: ROUTER_ABI, data: innerData });
    if (router.functionName !== "bridge") return false;
    const [innerQuoteId, input, , bridgeData] = router.args;
    return same(innerQuoteId, quoteId) &&
      same(input.user, request.address) &&
      same(input.inputToken, USDC_TOKENS[request.sourceChainId]) &&
      input.inputAmount === BigInt(request.amount) &&
      bridgeData.value === 0n;
  } catch {
    return false;
  }
}

export function parseQuoteRequest(body) {
  const sameChainSwap = body?.sourceChainId === 4153 &&
    body.destinationChainId === 4153 &&
    (body.asset === "ETH" || body.asset === "USDC") &&
    (body.outputAsset === "ETH" || body.outputAsset === "USDC") &&
    body.asset !== body.outputAsset;
  if (
    !body ||
    !SOURCE_CHAINS.includes(body.sourceChainId) ||
    (!sameChainSwap && body.destinationChainId !== destinationFor(body.sourceChainId)) ||
    !address(body.address) ||
    !positive(body.amount) ||
    (body.asset !== undefined && body.asset !== "ETH" && body.asset !== "USDC") ||
    (body.outputAsset !== undefined && body.outputAsset !== "ETH" && body.outputAsset !== "USDC")
  )
    throw fail(
      "Choose a supported bridge direction, asset, wallet, and positive amount.",
    );
  // Slippage is fixed to 0.5% for ETH and USDC bridge quotes.
  return {
    sourceChainId: body.sourceChainId,
    destinationChainId: body.destinationChainId,
    address: body.address.toLowerCase(),
    amount: body.amount,
    asset: body.asset || "ETH",
    outputAsset: body.outputAsset || body.asset || "ETH",
  };
}

export function normalizeQuote(payload, request, now = Date.now()) {
  const asset = request.asset || "ETH";
  const outputAsset = request.outputAsset || asset;
  const data = payload?.success === true ? payload.result : null;
  if (
    !data ||
    data.originChainId !== request.sourceChainId ||
    data.destinationChainId !== request.destinationChainId ||
    !same(data.userAddress, request.address) ||
    !same(data.receiverAddress, request.address) ||
    !tokenMatches(data.input?.token, request.sourceChainId, asset) ||
    data.input.amount !== request.amount ||
    !Array.isArray(data.routes)
  )
    throw fail(
      "Socket returned an unexpected quote. Please request a new quote.",
      502,
    );
  const routes = [];
  for (const route of data.routes.slice(0, 20)) {
    if (!route || typeof route !== "object") continue;
    const tx = route.txData?.object;
    const fee = route.routeDetails?.feeDetails;
    if (
      route.userOp !== "tx" ||
      !HASH.test(route.quoteId || "") ||
      !Number.isSafeInteger(route.expiresAt) ||
      route.expiresAt * 1000 <= now + 10_000 ||
      route.txData?.kind !== "evm_tx" ||
      (asset === "ETH" && route.approval) ||
      tx?.chainId !== request.sourceChainId ||
      typeof tx.to !== "string" ||
      !TARGETS.has(tx.to.toLowerCase()) ||
      typeof tx.data !== "string" ||
      !/^0x(?:[0-9a-fA-F]{2}){4,100000}$/.test(tx.data) ||
      tx.value !== (asset === "USDC" ? "0" : request.amount) ||
      !tokenMatches(route.output?.token, request.destinationChainId, outputAsset) ||
      !positive(route.output.amount) ||
      !positive(route.output.minAmountOut) ||
      BigInt(route.output.minAmountOut) > BigInt(route.output.amount) ||
      !finite(route.estimatedTime) ||
      !positive(route.gasFee?.estimatedFee) ||
      !positive(route.gasFee?.gasLimit) ||
      !native(route.gasFee?.gasToken, request.sourceChainId)
    )
      continue;
    const approval = route.approval;
    if (asset === "USDC" && (
      !approval ||
      !same(approval.tokenAddress, USDC_TOKENS[request.sourceChainId]) ||
      !same(approval.userAddress, request.address) ||
      !address(approval.spenderAddress) ||
      !TARGETS.has(approval.spenderAddress.toLowerCase()) ||
      !same(approval.spenderAddress, tx.to) ||
      approval.amount !== request.amount ||
      !validUsdcCalldata(tx.data, request, route.quoteId)
    )) continue;
    if (
      fee &&
      (!uint(fee.feeAmount) ||
        !Number.isInteger(fee.feeBps) ||
        fee.feeBps < 0 ||
        fee.feeBps > 10000 ||
        !Number.isInteger(fee.feeToken?.decimals) ||
        fee.feeToken.decimals < 0 ||
        fee.feeToken.decimals > 36 ||
        typeof fee.feeToken.symbol !== "string" ||
        fee.feeToken.symbol.length > 24)
    )
      continue;
    const provider = route.routeDetails?.bridgeDetails?.protocol ??
      (request.sourceChainId === request.destinationChainId ? route.routeDetails?.dexDetails?.protocol : undefined);
    if (
      typeof provider?.displayName !== "string" ||
      provider.displayName.length > 80
    )
      continue;
    routes.push({
      quoteId: route.quoteId,
      expiresAt: route.expiresAt,
      sourceChainId: request.sourceChainId,
      destinationChainId: request.destinationChainId,
      address: request.address,
      inputAmount: request.amount,
      asset,
      outputAsset,
      outputAmount: route.output.amount,
      minAmountOut: route.output.minAmountOut,
      provider: provider.displayName,
      estimatedSeconds: route.estimatedTime,
      suggested:
        Array.isArray(route.routeTags) && route.routeTags.includes("SUGGESTED"),
      gasFee: route.gasFee.estimatedFee,
      gasLimit: route.gasFee.gasLimit,
      fee: fee
        ? {
            amount: fee.feeAmount,
            symbol: fee.feeToken.symbol,
            decimals: fee.feeToken.decimals,
            bps: fee.feeBps,
          }
        : null,
      transaction: { to: tx.to, data: tx.data, value: tx.value },
      approval: approval ? {
        token: approval.tokenAddress,
        spender: approval.spenderAddress,
        amount: approval.amount,
      } : null,
    });
  }
  return { routes };
}

export function normalizeStatus(payload, quoteId) {
  const data = payload?.success === true ? payload.result : null;
  if (
    !data ||
    !same(data.quoteId, quoteId) ||
    !SOURCE_CHAINS.includes(data.origin?.chainId) ||
    (data.destination?.chainId !== destinationFor(data.origin?.chainId) &&
      !(data.origin?.chainId === 4153 && data.destination?.chainId === 4153)) ||
    !address(data.origin?.userAddress) ||
    !same(data.destination?.receiverAddress, data.origin.userAddress)
  )
    throw fail("Bridge status is not available yet. Check again shortly.", 502);
  const hash = (value) =>
    typeof value === "string" && HASH.test(value) ? value : null;
  return {
    quoteId,
    sourceChainId: data.origin.chainId,
    destinationChainId: data.destination.chainId,
    address: data.origin.userAddress.toLowerCase(),
    status: STATES.has(data.status) ? data.status : "UNKNOWN",
    sourceHash: hash(data.origin.txHash),
    destinationHash: hash(data.destination.txHash),
  };
}

export function createBridgeService({
  mode = "off",
  chainId,
  apiKey = "",
  affiliateId = "",
  fetchImpl = fetch,
  now = Date.now,
  log = () => {},
}) {
  if (!["off", "public", "dedicated"].includes(mode))
    throw new Error("SOCKET_MODE must be off, public, or dedicated.");
  const enabled =
    chainId === 4153 &&
    (mode === "public" ||
      (mode === "dedicated" && Boolean(apiKey && affiliateId)));
  const root =
    mode === "public"
      ? "https://public-backend.socket.tech"
      : "https://dedicated-backend.socket.tech";
  const buckets = new Map();
  const statuses = new Map();
  const inflight = new Map();
  function limit(client, operation) {
    const key = `${client}:${operation}`;
    const time = now();
    const bucket = buckets.get(key);
    if (bucket && bucket.until > time) {
      if (bucket.count >= (operation === "quote" ? 12 : 120))
        throw Object.assign(
          fail("Too many bridge requests. Try again shortly.", 429),
          { retryAfter: Math.ceil((bucket.until - time) / 1000) },
        );
      bucket.count++;
    } else buckets.set(key, { count: 1, until: time + 60000 });
    if (buckets.size > 10000) buckets.delete(buckets.keys().next().value);
  }
  async function upstream(path, params) {
    if (!enabled)
      throw fail("Bridging is not available on this deployment.", 503);
    const url = new URL(`/v3/swap/${path}`, root);
    url.search = new URLSearchParams(params).toString();
    let response;
    let rateLimitError;
    try {
      response = await fetchImpl(url, {
        headers: {
          Accept: "application/json",
          ...(mode === "dedicated"
            ? { "x-api-key": apiKey, affiliate: affiliateId }
            : {}),
        },
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      });
      log({
        operation: path,
        status: response.status,
        requestId: response.headers.get("server-req-id"),
      });
      if (response.status === 429) {
        const rawRetryAfter = response.headers.get("retry-after");
        const retryAfter = /^\d+$/.test(rawRetryAfter || "")
          ? Math.min(Number(rawRetryAfter), 3600)
          : undefined;
        const endpoint = mode === "public" ? "public bridge endpoint" : "bridge API";
        const minutes = Math.ceil(retryAfter / 60);
        rateLimitError = Object.assign(
          fail(
            retryAfter
              ? `Bungee's ${endpoint} is rate limited. Try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
              : `Bungee's ${endpoint} is rate limited. Try again later.`,
            429,
          ),
          retryAfter ? { retryAfter } : {},
        );
        throw rateLimitError;
      }
      if (!response.ok) throw new Error("Upstream rejected request");
      // Bound both declared and streamed response sizes.
      if (Number(response.headers.get("content-length")) > 1024 * 1024)
        throw new Error("Response too large");
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024 * 1024) {
            await reader.cancel();
            throw new Error("Response too large");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
      if (error === rateLimitError) throw error;
      throw fail(
        "Socket is unavailable right now. Please try again shortly.",
        502,
      );
    }
  }
  return {
    configuration: () => ({
      enabled,
      mode: enabled ? mode : "off",
      sourceChainIds: SOURCE_CHAINS,
      destinationChainId: 4153,
      destinationChainIds: [4153, 1],
    }),
    async quote(body, client) {
      limit(client, "quote");
      const request = parseQuoteRequest(body);
      const payload = await upstream("quote", {
        userOps: "tx",
        originChainId: String(request.sourceChainId),
        destinationChainId: String(request.destinationChainId),
        inputToken: request.asset === "USDC" ? USDC_TOKENS[request.sourceChainId] : NATIVE_TOKEN,
        outputToken: request.outputAsset === "USDC" ? USDC_TOKENS[request.destinationChainId] : NATIVE_TOKEN,
        inputAmount: request.amount,
        userAddress: request.address,
        receiverAddress: request.address,
        slippage: "0.5",
      });
      return normalizeQuote(payload, request, now());
    },
    async status(quoteId, client) {
      limit(client, "status");
      if (typeof quoteId !== "string" || !HASH.test(quoteId))
        throw fail("The bridge quote ID is invalid.");
      const cached = statuses.get(quoteId);
      if (cached && cached.until > now()) return cached.value;
      if (inflight.has(quoteId)) return inflight.get(quoteId);
      const request = (async () => {
        const value = normalizeStatus(
          await upstream("status", { quoteId }),
          quoteId,
        );
        statuses.set(quoteId, { value, until: now() + 4000 });
        if (statuses.size > 1000) statuses.delete(statuses.keys().next().value);
        return value;
      })();
      inflight.set(quoteId, request);
      try {
        return await request;
      } finally {
        inflight.delete(quoteId);
      }
    },
  };
}

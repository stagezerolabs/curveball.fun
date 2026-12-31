import {
  encodeAbiParameters,
  keccak256,
  parseAbiParameters,
  stringToBytes,
} from "viem";
import { risexEnvironment } from "../../environment.mjs";

// Thin REST client for the RISEx venue: fetch only, reads plus single-shot writes.
// Writes return pending | rejected | unknown and are never retried.

export class RisexVenueError extends Error {
  constructor(code, status = null, detail) {
    super(detail ? `RISEx venue failed (${code}): ${detail}` : `RISEx venue failed: ${code}.`);
    this.name = "RisexVenueError";
    this.code = code;
    this.status = status;
  }
}

export function address(value, field = "address") {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value))
    throw new RisexVenueError("invalid_address", null, field);
  return value.toLowerCase();
}

export function uint(value, bits) {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value) || value.length > 78 || BigInt(value) >= 1n << BigInt(bits))
    throw new RisexVenueError("invalid_integer");
  return value;
}

function int(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RisexVenueError("invalid_integer");
  return value;
}

// Financial fields must arrive as strings: reject unquoted decimals before they round.
function parseData(text) {
  if (/-?\d+(?:\.\d+|[eE][+-]?\d+)/.test(text.replace(/"(?:[^"\\]|\\.)*"/gs, '""')))
    throw new RisexVenueError("invalid_response");
  const payload = JSON.parse(text);
  if (!payload?.data || typeof payload.data !== "object" || Array.isArray(payload.data))
    throw new RisexVenueError("invalid_response");
  return { data: payload.data, requestId: typeof payload.request_id === "string" ? payload.request_id.slice(0, 128) : null };
}

function waitMs(header, nowMs) {
  const value = typeof header === "string" ? header.trim() : "";
  if (!value) return 1_000;
  const wait = /^\d+$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - nowMs;
  return Number.isFinite(wait) ? Math.min(300_000, Math.max(1_000, wait)) : 1_000;
}

const PLACE_ORDER_TAG = keccak256(stringToBytes("RISE_PERPS_PLACE_ORDER_V1"));
const CANCEL_ORDER_TAG = keccak256(stringToBytes("RISE_PERPS_CANCEL_ORDER_V1"));
const PLACE_ORDER_ABI = parseAbiParameters("bytes32, uint8, uint256, uint16, uint64, uint16");
const CANCEL_ORDER_ABI = parseAbiParameters("bytes32, uint256, uint256");
const SIGN_MESSAGE = "Please sign in with your wallet to access RISEx.";

export function encodeOrderActionHash(order) {
  const marketId = int(order.marketId, 1, 65_535);
  const side = int(order.side, 0, 1);
  const orderType = int(order.orderType, 0, 1);
  const priceTicks = int(order.priceTicks, 1, 0xffffff);
  const sizeSteps = int(order.sizeSteps, 1, 0xffffffff);
  const tif = int(order.timeInForce, 0, 3);
  if (order.postOnly && (orderType === 0 || tif === 2 || tif === 3))
    throw new RisexVenueError("invalid_request", null, "postOnly needs a resting limit order.");
  if (orderType === 0 && tif !== 2 && tif !== 3)
    throw new RisexVenueError("invalid_request", null, "Market orders require IOC or FOK.");
  const clientOrderId = BigInt(uint(order.clientOrderId ?? "0", 64));

  let flags = side & 1;
  if (order.postOnly) flags |= 2;
  if (order.reduceOnly) flags |= 4;
  flags |= (orderType & 1) << 5;
  flags |= (tif & 3) << 6;

  const packed =
    ((BigInt(marketId) & 0xffffn) << 70n) |
    ((BigInt(sizeSteps) & 0xffffffffn) << 38n) |
    ((BigInt(priceTicks) & 0xffffffn) << 14n) |
    ((BigInt(flags) & 0xffn) << 6n) |
    (1n << 1n);

  return keccak256(
    encodeAbiParameters(PLACE_ORDER_ABI, [PLACE_ORDER_TAG, clientOrderId !== 0n ? 5 : 1, packed, 0, clientOrderId, 0]),
  );
}

export function encodeCancelOrderActionHash(marketId, restingOrderId) {
  const id = int(marketId, 1, 65_535);
  const resting = BigInt(uint(restingOrderId, 256));
  if (resting === 0n) throw new RisexVenueError("invalid_request");
  return keccak256(encodeAbiParameters(CANCEL_ORDER_ABI, [CANCEL_ORDER_TAG, BigInt(id), resting]));
}

function base64Signature(signature) {
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature))
    throw new RisexVenueError("invalid_signature", null, "EOA signature must be 65 bytes.");
  const bytes = Buffer.from(signature.slice(2), "hex");
  if (bytes[64] < 27) {
    if (bytes[64] !== 0 && bytes[64] !== 1) throw new RisexVenueError("invalid_signature");
    bytes[64] += 27;
  }
  return bytes.toString("base64");
}

function nonceOf(nonce) {
  const anchor = typeof nonce?.anchor === "string" ? Number(uint(nonce.anchor, 48)) : int(nonce?.anchor, 0, 2 ** 48 - 1);
  return { anchor, bitmap: int(nonce?.bitIndex, 0, 207) };
}

export function createRisexClient({ environment = "mainnet", ...options } = {}) {
  return createClient({ environment, ...risexEnvironment(environment), options });
}

export function createRisexTestnetClient(options) {
  return createClient({
    environment: "testnet",
    rest: "https://api.testnet.rise.trade",
    chainId: 11155931,
    options,
  });
}

function createClient({ environment, rest, chainId, options: { fetchImpl = fetch, timeoutMs = 10_000, now = Date.now } = {} }) {
  let cooldownUntil = 0;

  async function request(method, path, body, signal) {
    if (!path.startsWith("/") || path.startsWith("//")) throw new RisexVenueError("invalid_request");
    if (now() < cooldownUntil) throw new RisexVenueError("rate_limited", 429);
    const timer = new AbortController();
    const abort = () => timer.abort();
    const deadline = setTimeout(abort, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    try {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const response = await fetchImpl(`${rest}${path}`, {
        method,
        redirect: "error",
        body: payload,
        signal: timer.signal,
        headers: { Accept: "application/json", ...(payload ? { "Content-Type": "application/json" } : {}) },
      });
      const text = await response.text();
      if (text.length > 2_000_000) throw new RisexVenueError("response_too_large");
      if (response.status === 429) {
        cooldownUntil = now() + waitMs(response.headers.get("retry-after"), now());
        throw new RisexVenueError("rate_limited", 429);
      }
      return { status: response.status, text, receivedAt: new Date(now()).toISOString() };
    } catch (error) {
      if (error instanceof RisexVenueError) throw error;
      throw new RisexVenueError(timer.signal.aborted ? "timeout" : "network_error");
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
    }
  }

  async function read(path, query) {
    const queryString = query ? new URLSearchParams(query).toString() : "";
    const { status, text, receivedAt } = await request("GET", queryString ? `${path}?${queryString}` : path);
    if (status < 200 || status >= 300) throw new RisexVenueError("http_error", status);
    return { environment, ...parseData(text), receivedAt };
  }

  async function write(path, body, signal) {
    const failed = (reason, status) => ({ outcome: "unknown", reason, httpStatus: status, requestId: null, receivedAt: new Date(now()).toISOString() });
    try {
      const { status, text, receivedAt } = await request("POST", path, body, signal);
      if (status >= 200 && status < 300) {
        try {
          return { outcome: "pending", httpStatus: status, receivedAt, ...parseData(text) };
        } catch (error) {
          return { outcome: "unknown", reason: error?.code ?? "invalid_response", httpStatus: status, requestId: null, receivedAt };
        }
      }
      let code = null;
      let requestId = null;
      try {
        const parsed = JSON.parse(text);
        code = typeof parsed?.code === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(parsed.code) ? parsed.code : null;
        requestId = typeof parsed?.request_id === "string" ? parsed.request_id.slice(0, 128) : null;
      } catch {
        /* unstructured error body */
      }
      if (status === 408 || status >= 500) return { outcome: "unknown", reason: status === 408 ? "timeout" : "http_error", httpStatus: status, requestId, receivedAt };
      return { outcome: "rejected", httpStatus: status, code, requestId, receivedAt };
    } catch (error) {
      return failed(error instanceof RisexVenueError ? error.code : "network_error", error?.status ?? null);
    }
  }

  async function permitFor({ account, signer, runtime, nonce, deadlineSec, hash }) {
    const { anchor, bitmap } = nonceOf(nonce);
    const current = Math.floor(now() / 1000);
    if (!Number.isSafeInteger(deadlineSec) || deadlineSec <= current || deadlineSec > current + 120 || deadlineSec > 4_294_967_295)
      throw new RisexVenueError("invalid_deadline", null, "Permit deadline must be within 120s.");
    const owner = address(account, "account");
    const signature = await signer.signTypedData({
      domain: runtime.domain,
      types: {
        VerifyWitness: [
          { name: "account", type: "address" },
          { name: "target", type: "address" },
          { name: "hash", type: "bytes32" },
          { name: "nonceAnchor", type: "uint48" },
          { name: "nonceBitmap", type: "uint8" },
          { name: "deadline", type: "uint32" },
        ],
      },
      primaryType: "VerifyWitness",
      message: { account: owner, target: runtime.router, hash, nonceAnchor: anchor, nonceBitmap: bitmap, deadline: deadlineSec },
    });
    return {
      account: owner,
      signer: address(signer.address, "signer"),
      nonce_anchor: anchor,
      nonce_bitmap_index: bitmap,
      deadline: deadlineSec,
      signature: base64Signature(signature),
    };
  }

  function list(value) {
    if (!Array.isArray(value)) throw new RisexVenueError("invalid_response");
    return value;
  }

  return Object.freeze({
    environment,

    async runtimeConfiguration() {
      const [config, domain] = await Promise.all([read("/v1/system/config"), read("/v1/auth/eip712-domain")]);
      if (uint(config.data.chain?.chain_id, 256) !== String(chainId) || uint(domain.data.chain_id, 256) !== String(chainId))
        throw new RisexVenueError("environment_mismatch");
      const auth = address(config.data.addresses?.auth, "auth");
      const router = address(config.data.addresses?.router, "router");
      if (auth !== address(domain.data.verifying_contract, "verifying_contract") || auth === router)
        throw new RisexVenueError("domain_mismatch");
      if (domain.data.name !== "RISEx" || domain.data.version !== "1" || typeof config.data.is_maintenance_mode !== "boolean")
        throw new RisexVenueError("unsupported_configuration");
      return {
        environment,
        chainId: String(chainId),
        domain: { name: "RISEx", version: "1", chainId, verifyingContract: auth },
        router,
        collateral: address(config.data.addresses?.usdc, "usdc"),
        contracts: {
          authorization: auth,
          collateralManager: address(config.data.addresses?.collateral_manager, "collateral_manager"),
          perpsManager: address(config.data.addresses?.perps_manager, "perps_manager"),
          ordersManager: address(config.data.addresses?.orders_manager, "orders_manager"),
        },
        maintenance: config.data.is_maintenance_mode,
        receivedAt: { config: config.receivedAt, domain: domain.receivedAt },
      };
    },

    async markets() {
      const result = await read("/v1/markets");
      const markets = list(result.data.markets);
      return { environment, markets, receivedAt: result.receivedAt };
    },

    async nonceState(account) {
      const owner = address(account);
      const { data, receivedAt } = await read(`/v1/nonce-state/${owner}`);
      const anchor = uint(data.nonce_anchor, 48);
      const index = data.current_bitmap_index;
      if (!Number.isInteger(index) || index < 0 || index > 207 || typeof data.bitmap !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(data.bitmap))
        throw new RisexVenueError("invalid_response");
      return { environment, account: owner, anchor, currentBitmapIndex: index, bitmap: data.bitmap, receivedAt };
    },

    async signerStatus(account, signer) {
      const result = await read("/v1/auth/session-key-status", { account: address(account), signer: address(signer) });
      if (!Number.isInteger(result.data.status) || result.data.status < 0 || result.data.status > 3)
        throw new RisexVenueError("invalid_response");
      return result;
    },

    async balance(account, token) {
      const result = await read("/v1/account/balance", { account: address(account), token: address(token) });
      uint(result.data.balance, 256);
      return result;
    },

    async positions(account, { page = 1, limit = 100, marketId } = {}) {
      const result = await read("/v1/positions", queryFor(account, { page: int(page, 1, 10_000), page_size: int(limit, 1, 1_000) }, marketId));
      list(result.data.positions);
      return result;
    },

    async position(account, marketId) {
      const result = await read("/v1/account/position", { account: address(account), market_id: String(int(Number(marketId), 1, 65_535)) });
      if (!result.data.position || typeof result.data.position !== "object" || Array.isArray(result.data.position)) throw new RisexVenueError("invalid_response");
      return result;
    },

    async portfolioDetails(account) {
      const result = await read("/v1/portfolio/details", { account: address(account) });
      if (!result.data.summary || typeof result.data.summary !== "object" || Array.isArray(result.data.summary)) throw new RisexVenueError("invalid_response");
      list(result.data.positions ?? []);
      return result;
    },

    async openOrders(account, { startIndex = 0, limit = 100, marketId } = {}) {
      const result = await read("/v1/orders/open", queryFor(account, { start_index: int(startIndex, 0, 1_000_000), limit: int(limit, 1, 1_000) }, marketId));
      list(result.data.orders);
      return result;
    },

    async orderHistory(account, { marketId } = {}) {
      const result = await read("/v1/history/orders", queryFor(account, { product: "perps", page: 1, limit: 100 }, marketId));
      list(result.data.orders);
      return result;
    },

    async registerSigner({ account, signer, ownerSigner, runtime, nonce, expirationSec, signal }) {
      const { anchor, bitmap } = nonceOf(nonce);
      if (!Number.isSafeInteger(expirationSec) || expirationSec <= Math.floor(now() / 1000) || expirationSec > 4_294_967_295)
        throw new RisexVenueError("invalid_deadline", null, "Expiration must be a future uint32 timestamp.");
      const owner = address(account, "account");
      const signerAddress = address(signer?.address, "signer");
      const nonceFields = [{ name: "nonceAnchor", type: "uint48" }, { name: "nonceBitmap", type: "uint8" }];
      const registration = { account: owner, nonceAnchor: anchor, nonceBitmap: bitmap };
      const [accountSignature, signerSignature] = await Promise.all([
        ownerSigner.signTypedData({
          domain: runtime.domain,
          types: {
            RegisterSigner: [
              { name: "account", type: "address" },
              { name: "signer", type: "address" },
              { name: "message", type: "string" },
              { name: "expiration", type: "uint32" },
              ...nonceFields,
            ],
          },
          primaryType: "RegisterSigner",
          message: { ...registration, signer: signerAddress, message: SIGN_MESSAGE, expiration: expirationSec },
        }),
        signer.signTypedData({
          domain: runtime.domain,
          types: { VerifySigner: [{ name: "account", type: "address" }, ...nonceFields] },
          primaryType: "VerifySigner",
          message: registration,
        }),
      ]);
      if (![accountSignature, signerSignature].every((signature) => typeof signature === "string" && /^0x[0-9a-fA-F]{130}$/.test(signature)))
        throw new RisexVenueError("invalid_signature");
      return write(
        "/v1/auth/register-signer",
        {
          account: owner,
          signer: signerAddress,
          message: SIGN_MESSAGE,
          nonce_anchor: String(anchor),
          nonce_bitmap_index: bitmap,
          expiration: String(expirationSec),
          account_signature: accountSignature,
          signer_signature: signerSignature,
        },
        signal,
      );
    },

    async placeOrder(order, { account, signer, runtime, nonce, deadlineSec, signal }) {
      const permit = await permitFor({ account, signer, runtime, nonce, deadlineSec, hash: encodeOrderActionHash(order) });
      return write(
        "/v1/orders/place",
        {
          market_id: order.marketId,
          side: order.side,
          order_type: order.orderType,
          price_ticks: order.priceTicks,
          size_steps: order.sizeSteps,
          time_in_force: order.timeInForce,
          post_only: order.postOnly,
          reduce_only: order.reduceOnly,
          stp_mode: 0,
          ttl_units: 0,
          client_order_id: order.clientOrderId ?? "0",
          builder_id: 0,
          permit,
        },
        signal,
      );
    },

    async cancelOrder({ marketId, orderId, restingOrderId }, { account, signer, runtime, nonce, deadlineSec, signal }) {
      uint(orderId, 256);
      const permit = await permitFor({ account, signer, runtime, nonce, deadlineSec, hash: encodeCancelOrderActionHash(marketId, restingOrderId) });
      return write("/v1/orders/cancel", { market_id: marketId, order_id: orderId, permit }, signal);
    },
  });

  function queryFor(account, filters, marketId) {
    const query = { account: address(account), ...filters };
    if (marketId !== undefined) query.market_id = int(marketId, 1, 65_535);
    return Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)]));
  }
}

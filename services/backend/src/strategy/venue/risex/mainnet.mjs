import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// RISE mainnet contract surface for the RISEx venue: reads plus single-shot signed writes.
// Addresses come from the venue runtime configuration at the moment of use, never from constants.
// Every write returns pending | rejected | unknown and is never retried by this module.

export const RISEX_MAINNET_CHAIN_ID = 4153;

export class VenueChainError extends Error {
  constructor(code, detail) {
    super(detail ? `RISEx chain call failed (${code}): ${detail}` : `RISEx chain call failed: ${code}.`);
    this.name = "VenueChainError";
    this.code = code;
  }
}

export const accountRegistryAbi = parseAbi([
  "function getUserId(address account) view returns (uint32)",
  "function getAddress(uint32 userId) view returns (address)",
]);
export const authorizationAbi = parseAbi([
  "function getAccountRegistry() view returns (address)",
  "function registerSenderSigner(address signer, uint48 nonceAnchor, uint8 nonceBitmap, uint32 expiration)",
  "function disablePermission(address account, address signer, uint48 nonceAnchor, uint8 nonceBitmap, uint8 permission, bytes signature)",
  "function revokeSigner(address account, address signer, uint48 nonceAnchor, uint8 nonceBitmap, bytes signature)",
  "function getSessionKeyStatus(address account, address signer) view returns (uint8)",
  "function hasPermission(address account, address signer, uint8 permission) view returns (bool)",
  "function getNonceState(address account) view returns (uint48 anchor, uint256 bitmap)",
  "function DISABLE_PERMISSION_TYPEHASH() view returns (bytes32)",
  "function isAllowed(address account) view returns (bool)",
]);
export const collateralAbi = parseAbi([
  "function deposit(address account, address token, uint256 amount)",
  "function withdraw(address account, address token, uint256 amount)",
  "function releasePendingWithdrawal(address account, address token)",
  "function getPendingWithdrawal(address account, address token) view returns ((uint128 amount, uint64 requestedAt))",
  "function getTokenBalance(address account, address token) view returns (int256)",
  "function isAllowed(address account) view returns (bool)",
]);
export const erc20Abi = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

export const PERMISSION = Object.freeze({ ALL: 1, PERPS: 2, SPOT: 3, MOVE_FUND: 4 });
// Only status 1 is treated as an active trading authorisation; 0, 2 and 3 are inactive.
export const ACTIVE_SESSION_STATUS = 1;

const RETRYABLE_RPC = new Set(["timeout", "network_error"]);

export function createMainnetVenue({ rpcUrl, fetchImpl = fetch, timeoutMs = 10_000, now = Date.now } = {}) {
  if (typeof rpcUrl !== "string" || !/^https:\/\//.test(rpcUrl)) throw new VenueChainError("invalid_rpc");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new VenueChainError("invalid_limits");
  let nextId = 0;
  let verifiedChain = null;

  async function jsonRpc(method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(rpcUrl, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }),
        signal: controller.signal,
      });
      const text = await response.text();
      if (text.length > 1_000_000) throw new VenueChainError("response_too_large");
      let payload;
      try { payload = JSON.parse(text); } catch { throw new VenueChainError("invalid_response"); }
      if (payload?.error) throw Object.assign(new VenueChainError("rpc_error", String(payload.error.message ?? "").slice(0, 200)), { rpcCode: payload.error.code });
      if (!response.ok) throw new VenueChainError("http_error", String(response.status));
      return payload.result;
    } catch (error) {
      if (error instanceof VenueChainError) throw error;
      throw new VenueChainError(controller.signal.aborted ? "timeout" : "network_error");
    } finally {
      clearTimeout(timer);
    }
  }

  async function assertMainnet() {
    if (verifiedChain === null) {
      const value = Number(BigInt(await jsonRpc("eth_chainId", [])));
      if (value !== RISEX_MAINNET_CHAIN_ID) throw new VenueChainError("environment_mismatch");
      verifiedChain = value;
    }
    return verifiedChain;
  }

  async function read({ to, abi, functionName, args = [] }) {
    await assertMainnet();
    const data = await jsonRpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
    return decodeFunctionResult({ abi, functionName, data });
  }

  function signer(privateKey) {
    const account = privateKeyToAccount(privateKey);
    return Object.freeze({
      address: account.address.toLowerCase(),

      signTypedData(request) {
        return account.signTypedData(request);
      },

      read,

      async send({ to, abi, functionName, args = [], value = 0n }) {
        await assertMainnet();
        const data = encodeFunctionData({ abi, functionName, args });
        let nonce, gas, maxFeePerGas, maxPriorityFeePerGas;
        try {
          nonce = Number(BigInt(await jsonRpc("eth_getTransactionCount", [account.address, "pending"])));
          gas = BigInt(await jsonRpc("eth_estimateGas", [{ from: account.address, to, data, value: `0x${value.toString(16)}` }]));
        } catch (error) {
          // A failed estimate or nonce read happened before signing; nothing was broadcast.
          return { outcome: "rejected", reason: error instanceof VenueChainError ? error.code : "not_prepared" };
        }
        try {
          const block = await jsonRpc("eth_getBlockByNumber", ["latest", false]);
          const baseFee = BigInt(block?.baseFeePerGas ?? "0x0");
          const priority = BigInt(await jsonRpc("eth_maxPriorityFeePerGas", []));
          maxPriorityFeePerGas = priority;
          maxFeePerGas = baseFee * 2n + priority;
        } catch (error) {
          if (error instanceof VenueChainError && RETRYABLE_RPC.has(error.code)) return { outcome: "unknown", reason: error.code };
          return { outcome: "rejected", reason: error instanceof VenueChainError ? error.code : "fee_unavailable" };
        }
        let serialized;
        try {
          serialized = await account.signTransaction({
            chainId: RISEX_MAINNET_CHAIN_ID,
            type: "eip1559",
            nonce,
            gas,
            maxFeePerGas,
            maxPriorityFeePerGas,
            to,
            data,
            value,
          });
        } catch {
          return { outcome: "rejected", reason: "signing_failed" };
        }
        try {
          const transactionHash = await jsonRpc("eth_sendRawTransaction", [serialized]);
          if (typeof transactionHash !== "string" || !/^0x[0-9a-f]{64}$/i.test(transactionHash)) return { outcome: "unknown", reason: "invalid_response" };
          return { outcome: "pending", transactionHash: transactionHash.toLowerCase(), submittedAt: new Date(now()).toISOString() };
        } catch (error) {
          if (error instanceof VenueChainError && RETRYABLE_RPC.has(error.code)) return { outcome: "unknown", reason: error.code };
          // The node refused the transaction; nothing reached the mempool.
          return { outcome: "rejected", reason: error instanceof VenueChainError ? error.code : "rejected" };
        }
      },
    });
  }

  return Object.freeze({ chainId: RISEX_MAINNET_CHAIN_ID, read, signer });
}

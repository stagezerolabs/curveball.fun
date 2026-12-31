import { keccak256, stringToBytes } from "viem";
import {
  ACTIVE_SESSION_STATUS,
  PERMISSION,
  RISEX_MAINNET_CHAIN_ID,
  VenueChainError,
  accountRegistryAbi,
  authorizationAbi,
  collateralAbi,
  erc20Abi,
} from "../venue/risex/mainnet.mjs";

// Mainnet provisioning steps for a per-token RISEx account. Pure step functions over the venue
// chain interface: no persistence, no custody verification, no retries. Each write returns the
// chain outcome; the caller journals intent and reconciles before the next step.

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const RAW = /^(0|[1-9]\d{0,77})$/;
const DISABLE_PERMISSION_TYPEHASH = keccak256(
  stringToBytes("DisablePermission(address account,address signer,uint8 permission,uint48 nonceAnchor,uint8 nonceBitmap)"),
);

function address(value, field) {
  if (typeof value !== "string" || !ADDRESS.test(value) || /^0x0{40}$/i.test(value)) throw new VenueChainError("invalid_address", field);
  return value.toLowerCase();
}
function rawAmount(value) {
  if (typeof value !== "string" || !RAW.test(value) || BigInt(value) === 0n) throw new VenueChainError("invalid_amount");
  return BigInt(value);
}
function requiredContracts(contracts) {
  const result = {
    authorization: address(contracts?.authorization, "authorization"),
    collateralManager: address(contracts?.collateralManager, "collateralManager"),
    perpsManager: address(contracts?.perpsManager, "perpsManager"),
    ordersManager: address(contracts?.ordersManager, "ordersManager"),
  };
  if (new Set(Object.values(result)).size !== 4) throw new VenueChainError("duplicate_contract");
  return result;
}
async function readOrNull(venue, request) {
  try {
    return await venue.read(request);
  } catch (error) {
    if (error instanceof VenueChainError && error.code === "rpc_error") return null;
    throw error;
  }
}

/// Reads the venue custody state for one account. `ok` is true only when every on-chain
/// precondition for a trading session holds; the caller still records the reviewed evidence.
export async function readCustody({ venue, contracts, account, signer }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  const tradingKey = address(signer, "signer");
  const registry = address(await venue.read({ to: c.authorization, abi: authorizationAbi, functionName: "getAccountRegistry" }), "accountRegistry");
  const userId = await readOrNull(venue, { to: registry, abi: accountRegistryAbi, functionName: "getUserId", args: [owner] });
  const reverse = userId ? address(await venue.read({ to: registry, abi: accountRegistryAbi, functionName: "getAddress", args: [userId] }), "address") : null;
  const allowed = {
    authorization: await venue.read({ to: c.authorization, abi: authorizationAbi, functionName: "isAllowed", args: [owner] }),
    collateralManager: await venue.read({ to: c.collateralManager, abi: collateralAbi, functionName: "isAllowed", args: [owner] }),
    perpsManager: await venue.read({ to: c.perpsManager, abi: authorizationAbi, functionName: "isAllowed", args: [owner] }),
    ordersManager: await venue.read({ to: c.ordersManager, abi: authorizationAbi, functionName: "isAllowed", args: [owner] }),
  };
  const sessionStatus = Number(await venue.read({ to: c.authorization, abi: authorizationAbi, functionName: "getSessionKeyStatus", args: [owner, tradingKey] }));
  const perps = await venue.read({ to: c.authorization, abi: authorizationAbi, functionName: "hasPermission", args: [owner, tradingKey, PERMISSION.PERPS] });
  const moveFund = await venue.read({ to: c.authorization, abi: authorizationAbi, functionName: "hasPermission", args: [owner, tradingKey, PERMISSION.MOVE_FUND] });
  const failures = [];
  if (!userId) failures.push("account_not_registered");
  if (userId && reverse !== owner) failures.push("registry_reverse_lookup_mismatch");
  for (const [name, value] of Object.entries(allowed)) if (value !== true) failures.push(`not_allowed_${name}`);
  if (sessionStatus !== ACTIVE_SESSION_STATUS) failures.push("session_key_inactive");
  if (perps !== true) failures.push("trading_permission_missing");
  if (moveFund !== false) failures.push("move_fund_permission_present");
  return {
    account: owner,
    signer: tradingKey,
    accountRegistry: registry,
    userId: userId === null ? null : Number(userId),
    reverse,
    allowed,
    sessionStatus,
    permissions: { perps, moveFund },
    ok: failures.length === 0,
    failures,
  };
}

/// Registers the session key from the derived owner account. The owner signer must be the
/// account itself because the venue contract authenticates `msg.sender` as the account.
export async function registerSessionSigner({ ownerVenue, contracts, account, signer, anchor, bitmapIndex, expirationSec, now = Date.now }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  if (ownerVenue.address !== owner) throw new VenueChainError("owner_signer_mismatch");
  const tradingKey = address(signer, "signer");
  if (!Number.isSafeInteger(anchor) || anchor < 0 || anchor >= 2 ** 48) throw new VenueChainError("invalid_nonce");
  if (!Number.isInteger(bitmapIndex) || bitmapIndex < 0 || bitmapIndex > 207) throw new VenueChainError("invalid_nonce");
  if (!Number.isSafeInteger(expirationSec) || expirationSec <= Math.floor(now() / 1000) || expirationSec > 4_294_967_295)
    throw new VenueChainError("invalid_expiration");
  return ownerVenue.send({
    to: c.authorization,
    abi: authorizationAbi,
    functionName: "registerSenderSigner",
    args: [tradingKey, anchor, bitmapIndex, expirationSec],
  });
}

/// Narrows a freshly registered session key away from fund movement. The venue requires the
/// signer's own EIP-712 signature over the RISEx domain at the authorization contract.
export async function disableSessionPermission({ sessionVenue, contracts, account, signer, anchor, bitmapIndex, permission }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  const tradingKey = address(signer, "signer");
  if (sessionVenue.address !== tradingKey) throw new VenueChainError("session_signer_mismatch");
  if (!Object.values(PERMISSION).includes(permission)) throw new VenueChainError("invalid_permission");
  if (!Number.isSafeInteger(anchor) || anchor < 0 || anchor >= 2 ** 48) throw new VenueChainError("invalid_nonce");
  if (!Number.isInteger(bitmapIndex) || bitmapIndex < 0 || bitmapIndex > 207) throw new VenueChainError("invalid_nonce");
  const onChainHash = await sessionVenue.read({ to: c.authorization, abi: authorizationAbi, functionName: "DISABLE_PERMISSION_TYPEHASH" });
  if (typeof onChainHash !== "string" || onChainHash.toLowerCase() !== DISABLE_PERMISSION_TYPEHASH.toLowerCase())
    throw new VenueChainError("typehash_mismatch");
  const signature = await sessionVenue.signTypedData({
    domain: { name: "RISEx", version: "1", chainId: RISEX_MAINNET_CHAIN_ID, verifyingContract: c.authorization },
    types: {
      DisablePermission: [
        { name: "account", type: "address" },
        { name: "signer", type: "address" },
        { name: "permission", type: "uint8" },
        { name: "nonceAnchor", type: "uint48" },
        { name: "nonceBitmap", type: "uint8" },
      ],
    },
    primaryType: "DisablePermission",
    message: { account: owner, signer: tradingKey, permission, nonceAnchor: anchor, nonceBitmap: bitmapIndex },
  });
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new VenueChainError("invalid_signature");
  return sessionVenue.send({
    to: c.authorization,
    abi: authorizationAbi,
    functionName: "disablePermission",
    args: [owner, tradingKey, anchor, bitmapIndex, permission, signature],
  });
}

export async function approveCollateral({ ownerVenue, contracts, account, token, amountRaw }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  if (ownerVenue.address !== owner) throw new VenueChainError("owner_signer_mismatch");
  const asset = address(token, "token");
  const amount = rawAmount(amountRaw);
  return ownerVenue.send({ to: asset, abi: erc20Abi, functionName: "approve", args: [c.collateralManager, amount] });
}

export async function depositCollateral({ ownerVenue, contracts, account, token, amountRaw }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  if (ownerVenue.address !== owner) throw new VenueChainError("owner_signer_mismatch");
  const asset = address(token, "token");
  const amount = rawAmount(amountRaw);
  const allowance = await ownerVenue.read({ to: asset, abi: erc20Abi, functionName: "allowance", args: [owner, c.collateralManager] });
  if (allowance !== amount) throw new VenueChainError("exact_allowance_not_confirmed");
  return ownerVenue.send({ to: c.collateralManager, abi: collateralAbi, functionName: "deposit", args: [owner, asset, amount] });
}

export async function readVenueBalance({ venue, contracts, account, token }) {
  const c = requiredContracts(contracts);
  const value = await venue.read({ to: c.collateralManager, abi: collateralAbi, functionName: "getTokenBalance", args: [address(account, "account"), address(token, "token")] });
  return value.toString();
}

/// First step of the venue's two-step withdrawal. The pending amount is read separately.
export async function requestWithdrawal({ ownerVenue, contracts, account, token, amountRaw }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  if (ownerVenue.address !== owner) throw new VenueChainError("owner_signer_mismatch");
  const amount = rawAmount(amountRaw);
  return ownerVenue.send({ to: c.collateralManager, abi: collateralAbi, functionName: "withdraw", args: [owner, address(token, "token"), amount] });
}

export async function readPendingWithdrawal({ venue, contracts, account, token }) {
  const c = requiredContracts(contracts);
  const value = await venue.read({
    to: c.collateralManager,
    abi: collateralAbi,
    functionName: "getPendingWithdrawal",
    args: [address(account, "account"), address(token, "token")],
  });
  return value.amount.toString();
}

export async function releaseWithdrawal({ ownerVenue, contracts, account, token }) {
  const c = requiredContracts(contracts);
  const owner = address(account, "account");
  if (ownerVenue.address !== owner) throw new VenueChainError("owner_signer_mismatch");
  return ownerVenue.send({ to: c.collateralManager, abi: collateralAbi, functionName: "releasePendingWithdrawal", args: [owner, address(token, "token")] });
}

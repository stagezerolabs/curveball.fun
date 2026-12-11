import { pool } from "../../../platform/db.mjs";
import { limitRnsLookup } from "../../transport/rateLimit.mjs";
import { resolveVerifiedRnsName } from "./onchain.mjs";

const RNS_CHAIN_ID = 4153;

function shapeRns(address, primaryName, expiresAt) {
  return {
    chainId: RNS_CHAIN_ID,
    address,
    primaryName,
    isExpired: false,
    expiry: String(Math.floor(new Date(expiresAt).getTime() / 1_000)),
  };
}

export function createRnsService({
  query = (...args) => pool.query(...args),
  resolveName = resolveVerifiedRnsName,
  limitLookup = limitRnsLookup,
  now = Date.now,
} = {}) {
  const inFlight = new Map();

  async function resolveRnsOnce(address, remoteAddress) {
    const cached = await query(
      `SELECT primary_name,status,expires_at FROM rns_cache
      WHERE chain_id=$1 AND address=$2 AND expires_at>now()`,
      [RNS_CHAIN_ID, address],
    );
    if (cached.rows[0])
      return shapeRns(
        address,
        cached.rows[0].status === "resolved" ? cached.rows[0].primary_name : null,
        cached.rows[0].expires_at,
      );
    limitLookup(remoteAddress);

    let primaryName = null;
    let status = "not_found";
    let expiresAt = new Date(now() + 10 * 60_000);
    try {
      const verified = await resolveName(address);
      if (verified) {
        primaryName = verified.primaryName;
        status = "resolved";
        expiresAt = new Date(
          Math.min(verified.expiry * 1_000, now() + 10 * 60_000),
        );
      }
    } catch (error) {
      console.error("RNS lookup failed", {
        address,
        error: error instanceof Error ? error.message : String(error),
      });
      status = "error";
      expiresAt = new Date(now() + 2 * 60_000);
    }
    await query(
      `INSERT INTO rns_cache (chain_id,address,primary_name,status,resolved_at,expires_at)
    VALUES ($1,$2,$3,$4,now(),$5) ON CONFLICT (chain_id,address) DO UPDATE SET
    primary_name=EXCLUDED.primary_name,status=EXCLUDED.status,resolved_at=now(),expires_at=EXCLUDED.expires_at,updated_at=now()`,
      [RNS_CHAIN_ID, address, primaryName, status, expiresAt],
    );
    return shapeRns(address, primaryName, expiresAt);
  }

  return function resolveRns(address, remoteAddress) {
    const key = address.toLowerCase();
    const existing = inFlight.get(key);
    if (existing) return existing;
    const pending = resolveRnsOnce(key, remoteAddress).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, pending);
    return pending;
  };
}

export const resolveRns = createRnsService();

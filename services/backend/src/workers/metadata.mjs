import { config } from "../platform/config.mjs";
import { pool } from "../platform/db.mjs";
import { traceBackendTask } from "../platform/instrument.mjs";
import { readLaunchDetails } from "../../../../src/lib/launchDetails.js";

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,})(\/[^\s?#]*)?$/i;
const MAX_METADATA_BYTES = 256 * 1024;
const PUBLIC_IPFS_GATEWAY = "https://ipfs.filebase.io/ipfs/";
const LEGACY_METADATA_HOSTS = new Set(["ipfs.filebase.io", "gateway.pinata.cloud"]);

function publicUrl(uri, enforceHost = false, gateway = config.ipfsGateway) {
  if (typeof uri !== "string" || !uri) return null;
  if (uri.startsWith("ipfs://")) {
    const path = uri.slice(7);
    return CID.test(path) ? `${gateway}${path}` : null;
  }
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    if (enforceHost && !config.metadataHosts.has(parsed.hostname.toLowerCase()) &&
        !LEGACY_METADATA_HOSTS.has(parsed.hostname.toLowerCase()))
      return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function shortString(value, maximum) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : null;
}

export async function fetchMetadata(uri) {
  const url = publicUrl(uri, true);
  if (!url) return null;
  const gateways = uri.startsWith("ipfs://")
    ? [...new Set([config.ipfsGateway, PUBLIC_IPFS_GATEWAY])]
    : [config.ipfsGateway];
  let response;
  let resolvedGateway;
  for (const gateway of gateways) {
    try {
      response = await fetch(publicUrl(uri, true, gateway), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (response.ok) {
        resolvedGateway = gateway;
        break;
      }
      await response.body?.cancel();
    } catch (error) {
      if (gateway === gateways.at(-1)) throw error;
    }
  }
  if (!resolvedGateway)
    throw new Error(`Metadata request failed (${response?.status || "unavailable"}).`);
  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (declaredSize > MAX_METADATA_BYTES)
    throw new Error("Metadata document is too large.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_METADATA_BYTES)
    throw new Error("Metadata document is too large.");
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Metadata must be a JSON object.");
  return {
    name: shortString(value.name, 120),
    imageUrl: publicUrl(value.image, true, resolvedGateway),
    ...readLaunchDetails(value),
  };
}

export async function refreshMetadataBatch() {
  const candidates =
    await pool.query(`SELECT chain_id,address,metadata_uri FROM assets
    WHERE metadata_uri IS NOT NULL AND metadata_uri<>''
      AND (metadata_fetched_at IS NULL OR metadata_fetched_at<now()-interval '24 hours')
    ORDER BY metadata_fetched_at ASC NULLS FIRST LIMIT 20`);
  for (const asset of candidates.rows) {
    try {
      const metadata = await fetchMetadata(asset.metadata_uri);
      await pool.query(
        `UPDATE assets SET metadata=$1::jsonb,metadata_fetched_at=now(),updated_at=now()
        WHERE chain_id=$2 AND address=$3`,
        [JSON.stringify(metadata), asset.chain_id, asset.address],
      );
    } catch (error) {
      await pool.query(
        `UPDATE assets SET metadata_fetched_at=now(),updated_at=now()
        WHERE chain_id=$1 AND address=$2`,
        [asset.chain_id, asset.address],
      );
      console.warn(
        `Metadata refresh failed for ${asset.address}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return candidates.rowCount;
}

export function startMetadataWorker({ onError } = {}) {
  let stopped = false;
  let timer;
  const tick = async () =>
    traceBackendTask("social.metadata.tick", async () => {
      try {
        let refreshed;
        do {
          refreshed = stopped ? 0 : await refreshMetadataBatch();
        } while (refreshed === 20 && !stopped);
      } catch (error) {
        onError?.(error);
      } finally {
        if (!stopped) timer = setTimeout(tick, config.metadataRefreshMs);
      }
    });
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

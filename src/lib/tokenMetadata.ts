import { readLaunchDetails } from "./launchDetails.js";

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,})(\/[^\s?#]*)?$/i;
const MAX_METADATA_BYTES = 32_000;
const PUBLIC_IPFS_GATEWAY = "https://ipfs.filebase.io/ipfs/";
const IPFS_GATEWAY = (
  import.meta.env.VITE_IPFS_GATEWAY || "https://gateway.pinata.cloud/ipfs/"
).replace(/\/?$/, "/");
const TRUSTED_CONTENT_HOSTS = new Set([
  "gateway.pinata.cloud",
  "ipfs.filebase.io",
  new URL(IPFS_GATEWAY).hostname.toLowerCase(),
]);
const cache = new Map<
  string,
  Promise<
    ({ image: string | null } & ReturnType<typeof readLaunchDetails>) | null
  >
>();

async function readMetadata(response: Response): Promise<unknown> {
  if (
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_METADATA_BYTES
  )
    return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_METADATA_BYTES) return null;
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export function publicContentUrl(uri: string, gateway = IPFS_GATEWAY): string | null {
  if (uri.startsWith("ipfs://")) {
    const path = uri.slice(7);
    return CID.test(path) ? `${gateway}${path}` : null;
  }
  try {
    const url = new URL(uri);
    return url.protocol === "https:" && !url.username && !url.password &&
      TRUSTED_CONTENT_HOSTS.has(url.hostname.toLowerCase())
      ? url.href
      : null;
  } catch {
    return null;
  }
}

async function tokenMetadata(uri: string) {
  const existing = cache.get(uri);
  if (existing) return existing;
  const metadataUrl = publicContentUrl(uri);
  if (!metadataUrl) return Promise.resolve(null);
  const request = (async () => {
    const gateways = uri.startsWith("ipfs://")
      ? [...new Set([IPFS_GATEWAY, PUBLIC_IPFS_GATEWAY])]
      : [IPFS_GATEWAY];
    for (const gateway of gateways) {
      try {
        const response = await fetch(publicContentUrl(uri, gateway)!, {
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) {
          await response.body?.cancel();
          continue;
        }
        const metadata = await readMetadata(response);
        if (!metadata || typeof metadata !== "object") return null;
        const image = "image" in metadata ? metadata.image : null;
        return {
          image: typeof image === "string" ? publicContentUrl(image, gateway) : null,
          ...readLaunchDetails(metadata),
        };
      } catch {
        continue;
      }
    }
    return null;
  })();
  cache.set(uri, request);
  void request.then((value) => {
    if (!value) cache.delete(uri);
  });
  return request;
}

export async function tokenArtworkUrl(uri: string): Promise<string | null> {
  return (await tokenMetadata(uri))?.image ?? null;
}

export async function tokenDescription(uri: string): Promise<string | null> {
  return (await tokenMetadata(uri))?.description ?? null;
}

export async function tokenDetails(uri: string) {
  return tokenMetadata(uri);
}

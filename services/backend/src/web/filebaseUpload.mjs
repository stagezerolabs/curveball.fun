import { createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,})$/i;
const UPLOAD_TIMEOUT_MS = 30_000;

export class ArtworkStorageError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "ArtworkStorageError";
    this.status = status;
  }
}

export function filebaseConfiguration() {
  const accessKeyId = process.env.FILEBASE_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.FILEBASE_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.FILEBASE_BUCKET?.trim();
  if (!accessKeyId || !secretAccessKey || !bucket) return null;
  const endpoint = process.env.FILEBASE_ENDPOINT?.trim() || "https://s3.filebase.com";
  const region = process.env.FILEBASE_REGION?.trim() || "us-east-1";
  if (
    !/^https:\/\/s3\.filebase\.com\/?$/.test(endpoint) ||
    region !== "us-east-1" ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
  ) {
    throw new ArtworkStorageError("Artwork storage configuration is invalid.", 503);
  }
  return { accessKeyId, secretAccessKey, bucket, endpoint, region };
}

function requireSuccess(response) {
  if (response.ok) return;
  console.warn("Filebase upload request failed", { status: response.status });
  if ([402, 429, 507].includes(response.status))
    throw new ArtworkStorageError("Image storage is at its limit. Try again later.", 503);
  if ([401, 403, 404].includes(response.status))
    throw new ArtworkStorageError("Artwork publishing is temporarily unavailable.", 503);
  throw new ArtworkStorageError("Artwork publishing failed. Try again.");
}

export async function uploadFilebase(file, configuration, requestSignal) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  const isMetadata = file.type === "application/json";
  const extension = isMetadata ? "json" : file.type.split("/")[1];
  const key = `${isMetadata ? "metadata" : "artwork"}/${digest}.${extension}`;
  const url = `${configuration.endpoint.replace(/\/$/, "")}/${configuration.bucket}/${key}`;
  const client = new AwsClient({ ...configuration, service: "s3", retries: 0 });
  const signal = AbortSignal.any([
    AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    ...(requestSignal ? [requestSignal] : []),
  ]);
  try {
    const upload = await client.sign(url, {
      method: "PUT",
      headers: {
        "Content-Type": file.type,
        "X-Amz-Content-Sha256": digest,
      },
      body: bytes,
      signal,
      redirect: "error",
    });
    const response = await fetch(upload);
    requireSuccess(response);
    let cid = response.headers.get("x-amz-meta-cid");
    await response.body?.cancel();
    if (!cid) {
      const head = await fetch(await client.sign(url, {
        method: "HEAD",
        signal,
        redirect: "error",
      }));
      requireSuccess(head);
      cid = head.headers.get("x-amz-meta-cid");
      await head.body?.cancel();
    }
    if (!cid || !CID.test(cid))
      throw new ArtworkStorageError("Artwork storage did not return a valid content identifier.");
    return cid;
  } catch (error) {
    if (signal.aborted)
      throw new ArtworkStorageError("Artwork publishing timed out. Try again.", 504);
    throw error;
  }
}

import { MAX_ARTWORK_BYTES } from "../src/lib/artworkRules.js";
import { normalizeLaunchDetails } from "../src/lib/launchDetails.js";
import {
  ArtworkStorageError,
  filebaseConfiguration,
  uploadFilebase,
} from "../services/backend/src/web/filebaseUpload.mjs";

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,})$/i;

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function imageType(bytes) {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (
    bytes.length >= 3 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255
  )
    return "image/jpeg";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

function uploadFailure(error, fallback) {
  console.warn("Artwork publishing failed", {
    status: error instanceof ArtworkStorageError ? error.status : 502,
  });
  return error instanceof ArtworkStorageError
    ? json({ error: error.message }, error.status)
    : json({ error: fallback }, 502);
}

export async function POST(request) {
  if (request.method !== "POST")
    return json({ error: "Method not allowed." }, 405);
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin)
    return json({ error: "Invalid request origin." }, 403);
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_ARTWORK_BYTES + 100_000)
    return json({ error: "Artwork is too large." }, 413);
  let storage;
  try {
    storage = filebaseConfiguration();
  } catch (error) {
    return uploadFailure(error, "Artwork publishing is not configured yet.");
  }
  if (!storage)
    return json({ error: "Artwork publishing is not configured yet." }, 503);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Invalid upload request." }, 400);
  }
  const kind = form.get("kind");
  if (kind === "image") {
    const file = form.get("artwork");
    if (
      !(file instanceof File) ||
      file.size === 0 ||
      file.size > MAX_ARTWORK_BYTES
    ) {
      return json(
        { error: "Choose a PNG, JPEG, or WebP image under 2 MB." },
        400,
      );
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const type = imageType(bytes);
    if (!type || type !== file.type)
      return json({ error: "Use a PNG, JPEG, or WebP image." }, 400);
    try {
      const cid = await uploadFilebase(
        new File([bytes], `artwork.${type.split("/")[1]}`, { type }),
        storage,
        request.signal,
      );
      return json({ cid });
    } catch (error) {
      return uploadFailure(error, "Artwork upload failed. Try again.");
    }
  }
  if (kind === "metadata") {
    const imageCid = form.get("imageCid");
    const name = form.get("name");
    const symbol = form.get("symbol");
    if (
      typeof imageCid !== "string" ||
      !CID.test(imageCid) ||
      typeof name !== "string" ||
      !name.trim() ||
      new TextEncoder().encode(name.trim()).length > 64 ||
      typeof symbol !== "string" ||
      !/^[a-zA-Z0-9]{1,12}$/.test(symbol.trim())
    ) {
      return json(
        {
          error:
            "Enter a valid token name and ticker before publishing artwork.",
        },
        400,
      );
    }
    let details;
    try {
      details = normalizeLaunchDetails({
        bio: form.get("bio") ?? "",
        description: form.get("description") ?? "",
        website: form.get("website") ?? "",
        xUrl: form.get("xUrl") ?? "",
        telegramUrl: form.get("telegramUrl") ?? "",
        discordUrl: form.get("discordUrl") ?? "",
      });
    } catch (error) {
      return json({ error: error.message }, 400);
    }
    try {
      const metadata = {
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        image: `ipfs://${imageCid}`,
        ...Object.fromEntries(
          Object.entries(details).filter(([, value]) => value !== null),
        ),
        ...(details.website ? { external_url: details.website } : {}),
      };
      const metadataFile = new File(
        [JSON.stringify(metadata)],
        "metadata.json",
        { type: "application/json" },
      );
      const cid = await uploadFilebase(metadataFile, storage, request.signal);
      return json({ uri: `ipfs://${cid}` });
    } catch (error) {
      return uploadFailure(error, "Token metadata upload failed. Try again.");
    }
  }
  return json({ error: "Invalid artwork upload." }, 400);
}

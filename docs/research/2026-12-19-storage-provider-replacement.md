# Replace exhausted Pinata uploads

Implementation follow-through: Filebase uploading and gateway configuration are
now implemented locally. The ignored `.env` was corrected to use the IPFS S3
endpoint/region and the gateway's `/ipfs/` path and full hostname. A real PNG and
metadata JSON uploaded successfully and were retrieved through the dedicated
gateway. Metadata publishing now occurs at launch submission, with unchanged
retries reusing the URI; object keys are deterministic for identical content.
Uploads have a 30-second timeout and the backend limits upload requests to 30 per
client per minute. This is a process-local guard, not a distributed quota system.

The configured dedicated gateway is private to the account. Existing Pinata CIDs
therefore need the fixed public Filebase gateway fallback implemented in both
metadata readers. This preserves retrieval while existing content remains pinned
elsewhere; it does not migrate or provide redundant retention of old pins. No
gateway account access controls were changed, and no onchain token was created.
Production has not been released. The findings below record the original scope.

Investigated 2026-12-19 against working tree at HEAD
`4f87d953d9613a66a44b5db64aa403c431749822`. Scope only; no runtime changes or
authenticated provider uploads. Existing unrelated working-tree changes were
left intact. Three parallel investigations covered integration, IPFS, and Arweave.

## Recommendation

Use Filebase for an urgent, bounded free IPFS replacement. Preserve the existing
image CID and metadata `ipfs://` URI contract. No Solidity deployment or database
migration is needed. This does not provide unlimited free storage.

| Option | Current evidence | Decision |
| --- | --- | --- |
| Filebase | Live pricing: $0/month, 5 GB pooled storage, 500 pinned files, 10 GB IPFS egress. Free-tier page explicitly says ongoing free tier and no credit card. | Most clearly verified free option. Separate image and JSON files allow about 250 tokens before the file-count cap, assuming no abandoned uploads or extra metadata versions. |
| Lighthouse | Live `/pricing` advertises $0 and 5 GB, but the same card also says “14-day free trial” alongside AI memories. Whether this applies to storage is unclear. | Closest HTTP adapter fit, conditional on confirming ongoing free storage in the dashboard. Do not rely on older cached homepage pricing. |
| ArDrive Turbo / Arweave | Official mainnet guide: 105 KiB per item and 10 MiB lifetime per wallet. Live upload-service info also reports a 10 MiB IP allowance. | Technically feasible; too little free capacity for the current image flow, which accepts images up to 2 MB. |

Filebase's older documentation conflicts with its current pricing on bandwidth
and file limits. Use the current pricing above for planning and verify the actual
new account's limits before cutover. Neither IPFS provider should be described as
unconditionally permanent: continued pinning/retention is necessary.

Sources:

- [Filebase pricing](https://filebase.com/pricing/) and [ongoing free tier](https://filebase.com/free/).
- [Filebase S3 support](https://filebase.com/docs/s3-api/compatibility-matrix) and [CID metadata](https://filebase.com/docs/s3-api/object-checksums).
- [Lighthouse current pricing](https://www.lighthouse.storage/pricing), [upload API](https://docs.lighthouse.storage/how-to/upload-data/file), and [gateway restrictions](https://docs.lighthouse.storage/quick-start).
- [Turbo limits and upload verification](https://docs.ar.io/build/upload/upload-and-verify/) and [live service information](https://upload.ardrive.io/info).
- [Irys migration](https://docs.irys.xyz/onchain-storage/migrating): current Irys L1 storage is distinct from Arweave; the legacy Arweave upload endpoints retired November 1, 2026.

## Current flow and implementation scope

`api/artwork.js` owns all Pinata writes. Browser uploads an image to
`POST /api/artwork` and receives `{cid}`. It then uploads metadata containing
`image: "ipfs://<image-cid>"` and receives `{uri: "ipfs://<metadata-cid>"}`.
Token creation uses the metadata URI.

1. Replace `pinFile` in `api/artwork.js` with a Filebase IPFS-bucket upload.
   Use S3-compatible `PutObject`, then retrieve `x-amz-meta-cid` via HEAD/GET.
   Validate the CID and return the existing response shapes. Reuse existing
   image validation and metadata construction. Filebase requires S3 request
   signing; confirm whether an existing dependency can do this before adding one.
   Ensure the bucket is IPFS-backed, not ordinary object storage.
2. Add server-only access key, secret, and bucket configuration to `.env.example`
   and `compose.yaml`. Keep credentials out of browser/Vite variables.
3. Change `src/lib/tokenMetadata.ts`, which currently hardcodes
   `gateway.pinata.cloud`, to use the chosen public IPFS gateway. Configure the
   backend's existing `SOCIAL_IPFS_GATEWAY` and `SOCIAL_METADATA_HOSTS` consistently.
   Verify both new CIDs and existing Pinata CIDs can be retrieved. A gateway
   change alone neither migrates content nor guarantees retrieval.
4. Stop automatic JSON publishing on every settled form edit.
   `src/pages/LaunchPage.tsx` currently uploads after a 400 ms debounce whenever
   valid launch details change. Publish final metadata during submission, retain
   the result for unchanged retries, and invalidate it when details change.
   Preserve transaction validation and launch-button behavior when moving this work.
5. Add a bounded upstream timeout and server-side status logging. Return useful
   quota/unavailable errors rather than leaving users waiting. The current
   artwork handler only checks same-origin and file constraints; add a bounded
   upload rate limit to protect the small free allowance without introducing
   another wallet-signing step.

Update `api/artwork.test.js`, `src/lib/tokenMetadata.test.ts`, and launch-flow
tests affected by moving metadata publication. If introducing a runtime helper
or dependency, check `services/backend/Dockerfile`: it copies selected library
files explicitly. Avoid an unnecessary generic multi-provider framework.

## Cutover and verification

- Obtain a Filebase account, IPFS bucket, server credentials, and gateway URL.
  Confirm its actual free quotas; this is the external prerequisite.
- Locally upload one valid image and one metadata JSON. Retrieve both by CID,
  verify MIME/JSON and image linkage, and exercise token creation on the configured
  local/test environment. Do not send a mainnet transaction for a smoke test.
- Verify oversized/invalid images, malformed provider responses, quota failures,
  timeout behavior, unchanged retries, and editing without repeated JSON uploads.
- Run affected tests, frontend typecheck/build, rebuild local Docker, and review
  at `http://127.0.0.1:5173`. A successful mock test is not a verified real upload.
- Inventory important existing metadata and image CIDs and repin them separately.
  Repinning an existing CID preserves the identifier; re-uploading with different
  chunking/wrapping settings can produce a different CID. Keep existing pins until
  replacement retrieval is verified. Their preservation uses the new free quota too.
- Production release requires explicit authorization under repository rules.
  Preserve the previous configuration for rollback; the exhausted Pinata account
  cannot be assumed to restore new uploads.

Arweave remains possible later, but needs generic image URI responses, changes to
IPFS-only launch validation and metadata readers, trusted gateway configuration,
and a dedicated uploader signing key. Its upload receipt ID is not an IPFS CID.
Contracts accept URI strings, so this still does not require contract redeployment.

## Result

Integration investigation: PASS on feasibility, ISSUES on repeated publishing,
gateway coupling, timeout handling, and quota protection. IPFS research: PASS on
Filebase feasibility, ISSUES on conflicting/ambiguous published limits. Arweave
research: PASS on technical feasibility, ISSUES on suitability of free allowances.
No agent dropouts. All slices completed; account-level and authenticated smoke
verification remain open. No implementation or deployment was performed.

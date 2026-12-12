# Curveball VPS deployment

The mainnet stack runs one Bun/Fastify container for the app, API, and indexer, plus a keeper, Postgres, a local backup job, and two Nginx edges on the existing `proxy` Docker network. The oracle v3 deployment and full database reset are described in [the release runbook](../docs/operations/oracle-launch-fee-release.md).

## Prepare the oracle release

After `make deploy-mainnet-dot`, `make record-mainnet-dot`, `make deploy-swap-mainnet-dot`, and `make record-swap-mainnet-dot` have completed in the operator's local shell, run `make configure-mainnet-dot`. It writes the new address and deployment block to `.env.production`, and updates existing ignored service and Compose env files. Transfer the new source and both `deployments/4153/*-oracle-v3.json` records to `/opt/curveball-mainnet`, following [the production file transfer procedure](../.codex/DEPLOYMENT.md). Run `make configure-mainnet-host` on the VPS; its Python script updates existing secret-bearing env files while preserving their other values and file ownership. The VPS does not need Bun or jq installed on the host.

For a first deployment with no generated env files, create `.env.mainnet.local`, `services/backend/.env.mainnet.local`, and `keeper/.env.mainnet.local` from their examples. Set chain 4153, the recorded launchpad and deployment block, RPC URLs, the Reown project ID (`VITE_WALLETCONNECT_PROJECT_ID`), and the moderator address. `SOCIAL_ADMIN_ADDRESS` must equal `VITE_ADMIN_ADDRESS`. Use a browser-safe public RPC in Vite and private endpoints for the backend and keeper. Then run `bun deploy/prepare-production-env.mjs --network mainnet` to generate `deploy/production.env`, `deploy/social.env`, `deploy/keeper.env`, and `deploy/web.env` with mode 0600. The generator refuses mismatched records and existing outputs.

Provision the keeper key outside the checkout. The Compose overlay mounts it for UID/GID `2001` at `/run/secrets/keeper_private_key`:

```sh
sudo install -d -o root -g root -m 0711 /opt/curveball-mainnet-secrets
sudo install -o 2001 -g 2001 -m 0400 /secure/source/keeper.key /opt/curveball-mainnet-secrets/keeper.key
```

The key file contains only a `0x`-prefixed private key and optional trailing newline. Never place it in a `VITE_` variable or a command argument.

Check the rendered production stack before reset:

```sh
docker compose --env-file deploy/production.env -f compose.production.yaml -f deploy/compose.mainnet.yaml config --quiet
```

## Full reset and activation

From `/opt/curveball-mainnet` on the VPS, run:

```sh
make reset-mainnet-database CONFIRM_RESET=DELETE_ALL_CURVEBALL_MAINNET_DATA
```

The target checks the v3 records and environment parity, builds replacement images, stops the mainnet Compose project, deletes **both** `curveball-mainnet-postgres-data` and `curveball-mainnet-postgres-backups`, and starts the new stack. It clears profiles and follows along with every market, trade, chart, note, notification, and cursor. Existing onchain markets remain on the old contract but are absent from the new app. Any off-host database copy is outside this command's reach.

The overlay names its public containers `curveball-mainnet-web-edge` and `curveball-mainnet-api-edge`. Route `curveball.fun` to `curveball-mainnet-web-edge:8081` and `social-api.curveball.fun` to `curveball-mainnet-api-edge:8788`. The API edge forwards `/v1/events` without buffering; the web edge limits artwork uploads and rejects `/v1/` requests.

Confirm the API and both edges report healthy, then check the empty market list and `make oracle-status-mainnet`. Do not send a live token launch or buy as a verification step. The local backup job will begin new backups of the fresh database after restart. If an off-host archive of the old database exists and the full reset policy covers it, remove it through its own storage procedure.


## USDC.e rollout on RISE mainnet

1. Run `make quote-usdc-graduation-target` to read the original launchpad’s Stork ETH/USDC price and calculate the current 4 WETH equivalent. The calculation values USDC.e at par with USDC and rounds down to the nearest multiple of four micro-USDC. Export the reviewed `USDC_GRADUATION_TARGET` from the output. The deployment sets a fixed initial target, so refresh the quote before running it. Run `make preflight-usdc-mainnet-dot` for the unit tests, fork tests, and mainnet simulation. From the shell with the Foundry `dot` keystore, run `make deploy-usdc-mainnet-dot`. It runs preflight again, broadcasts the five deployments, and requests Blockscout verification. The 8,000 USDC.e test target is a fixture. If broadcast or verification stops midway, inspect `contracts/broadcast/DeployUsdc.s.sol/4153/` before taking another action.
2. After the contract release, verify the launchpad, escrow, locker, treasury and adapter against the deployment receipts and runtime code. Save `deployments/4153/curveball-usdc.json` with the fixed fee and adapter code hash. [Record fields](../services/backend/README.md#run)
3. Set the new launchpad address and block in the indexer and keeper environments. On an existing host, back up and update the matching files in place. Preserve the database, existing release settings and host secret. Confirm the existing WETH cursors and the new USDC.e cursors reach the safe head. Verify a USDC.e launch, its trades and candles, and the keeper's discovery on the new deployment.
4. Schedule the new treasury's one-time CURVE selection through the existing timelock and verify its execution. Compare the selected token to the existing WETH treasury's selection. Confirm that the Icarus TWAP is ready before expecting conversions or burns.
5. Build the frontend with `VITE_USDC_LAUNCHPAD_ADDRESS`, `VITE_USDC_SWAP_ADAPTER`, and `VITE_USDC_SWAP_ADAPTER_CODE_HASH` from the verified record. Confirm a wallet can review a 1 USDC.e launch fee, approve the correct asset, and receive USDC.e from a sale. Check both quote filters in the market directory.

To hide the USDC.e launch form and directory when rolling back the UI, clear the three USDC.e frontend build variables and rebuild. Retain the dual launchpad indexer configuration on any database with USDC.e rows.

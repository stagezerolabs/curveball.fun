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
4. Check `make status-usdc-buyback-mainnet`. Run `make schedule-usdc-buyback-mainnet-dot` to queue CURVE selection through the existing timelock. Once status reports ready, run `make execute-usdc-buyback-mainnet-dot` to execute and verify the selection. Compare the selected token to the existing WETH treasury's selection. Confirm that the Icarus TWAP is ready before expecting conversions or burns.
5. Build the frontend with `VITE_USDC_LAUNCHPAD_ADDRESS`, `VITE_USDC_SWAP_ADAPTER`, and `VITE_USDC_SWAP_ADAPTER_CODE_HASH` from the verified record. Confirm a wallet can review a 1 USDC.e launch fee, approve the correct asset, and receive USDC.e from a sale. Check both quote filters in the market directory.

To hide the USDC.e launch form and directory when rolling back the UI, clear the three USDC.e frontend build variables and rebuild. Retain the dual launchpad indexer configuration on any database with USDC.e rows.

## RISEx mainnet pilot

The [verified RISE mainnet contract record](../deployments/4153/risex-pilot-deployment.json)
contains the five deployment receipts, runtime code hashes and wallet bindings. Both the
launch form and indexer use this record.

Use `bun run strategy:mainnet check` for live RISE, RISEx BTC/USDC, and Icarus dependency checks. The invite-only pilot uses the current USDC.e launchpad's wallet cap and graduation target. It permits a single launch with a 1× BTC policy, at most 100 USDC.e of margin and notional, and zero initial buy or fee allocation.

1. Set `RISEX_PILOT_CREATOR` and `RISEX_PILOT_OPERATOR` to the creator and vault operator. The same wallet may hold both roles. Set `RISEX_PILOT_VENUE_ACCOUNT` to the separate RISEx wallet dedicated to this token. Run `bun run strategy:mainnet account` to check that wallet's RISEx user ID, allowlists, perps positions, open orders and venue collateral.
2. Run `bun run strategy:mainnet invite --out PRIVATE_PATH` outside the repository. This saves a random invite in a protected file and prints the public commitment. Set `RISEX_PILOT_INVITE_HASH` to that commitment. Share the code privately with the creator. The code appears in the launch transaction calldata, and the contract accepts it only from that wallet on the first launch. Run `bun run strategy:mainnet deploy` to simulate deployment. An authorized broadcast uses `bun run strategy:mainnet deploy --apply --account ACCOUNT` with the production deployer. Reconcile any interrupted broadcast from its Foundry journal.
3. Rebuild the app and indexer with the deployment record. Open **Create → Backed by Perp** at `/launch?type=strategy` and enter the private creator invite. Set up the token and review the strategy and fee. Connect the creator wallet, publish metadata if using local artwork, approve the exact USDC.e fee, then sign the launch. The CLI `prepare` command can inspect the proposed policy separately.
4. Run `bun run strategy:mainnet register --transaction HASH` to review the canonical launch and account binding. Add `--apply` with the intended `SOCIAL_DATABASE_URL` to record it once in Postgres. The strategy starts paused with custody unverified.

Funding and trading are a separate, manual activation step for this pilot. Use the dedicated
RISEx wallet for venue owner approvals, deposits, and withdrawals. If using a trading key,
confirm perps-only permission and revocation on that account. The Curveball vault operator
settles the exit after the venue wallet receives the collateral and approves the vault pull.
Keep owner signing in the owner's wallet and the execution worker off for this pilot. The
pilot creator can call `returnIdleFunding` after deployed principal returns to the vault.
Any eligible profit stays in the buyback budget. [RISEx API schema](https://api.rise.trade/swagger/api.swagger.json)

The operator workspace is **Admin → Backed by Perp controls** at `/admin/strategy/pilot`.
It reads the bound policy, wallet balances, vault accounting, positions and orders. Each
review shows the wallet, contract and recipient or spender. The connected wallet separately
signs each approval, transfer, withdrawal or settlement after a fresh simulation. Use the
receipt and observed state to confirm the action before continuing. Manual trade entry and
reduce-only exit use RISEx. The workspace also shows Curveball lifecycle requests when the
pilot has been registered with the backend.

### Team launch preview

Share `/launch?type=strategy` and one team code per teammate. Team codes open the same launch setup,
asset and leverage controls, and draft review. Drafts stay in the browser. Live signing requires
the private creator invite and designated creator wallet. To enable team codes on an app
instance, set `RISEX_PILOT_TEAM_CODE_HASHES` on the
backend to comma-separated SHA-256 digests of the issued uppercase codes. Codes can be
reused. Remove a digest and restart the API to block future use of that code. Keep the
plaintext list outside the repository and the frontend build.

### Keeper-managed pilot

Treat manual activation as a rehearsal. Before inviting a creator to a keeper-managed pilot,
verify that the keeper can complete the full cycle after the creator funds the vault once.

- **Trading.** Use a wallet-scoped, perps-only key to open the configured isolated position,
  monitor exposure and close under a fixed risk policy. The current worker can reconcile and
  submit approved reduce-only closes. Automatic opening and exit triggers still need implementation.
- **Collateral.** The keeper needs a protected signing service for the dedicated RISEx wallet
  to deposit, withdraw and approve the vault's pull. If the wallet remains interactive, withdrawals
  require its owner's participation. A replacement wallet needs its own RISEx approval.
- **Vault.** The operator chosen at deployment authorizes margin transfers, settlement and
  buybacks. For unattended operation, designate an operator that the keeper can call through
  restricted signing. The creator wallet retains launch and seed authority.
- **Verification.** Rehearse one complete funded cycle with fixed margin, notional and exit rules.
  Reconcile expired or ambiguous orders and transactions from venue or chain evidence before
  submitting again. Only settled eligible profit becomes available for buyback.

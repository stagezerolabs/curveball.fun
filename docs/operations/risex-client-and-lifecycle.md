# RiseX client and local strategy lifecycle

The integration uses one fetch-only client at `services/backend/src/strategy/venue/risex/client.mjs`. The API reads durable strategy state from Postgres. A separate optional observer reads actual RiseX accounts. Venue mutations remain disconnected from the application runtime until custody and recovery are proven.

## Local checks

Run these commands from the repository root:

```sh
bun install
bun run typecheck
bun run --cwd services/backend test
STRATEGY_TEST_DATABASE_URL=postgres://curveball:curveball_preview@127.0.0.1:5432/curveball bun test services/backend/tests/strategy/lifecycle
bun test services/backend/tests/strategy/risexClient.test.mjs
make test
```

The Postgres tests create and delete their own random schemas. They do not seed synthetic strategy records into the application's `curveball` schema. The HTTP rehearsal uses synthetic venue responses and a disposable test signing key, with the real Axios client, wallet authenticator, route controller, and Postgres service. It does not prove RiseX custody.

Build the current local mainnet preview with `make docker-mainnet-rebuild`. This targets the local `curveball-mainnet` Compose project, not a hosted deployment. The app URL is `http://127.0.0.1:5173`. Existing standard token pages hide the strategy panel when no strategy is registered.

The generated migrations add account bindings, position epochs, durable operation records, an append-only ledger, immutable nonce reservations, and risk-control generations. Apply migrations locally through the Compose migrate job. Production migration is a separate release step.

## Register a real strategy

Follow the [mainnet pilot deployment instructions](../../deploy/README.md#risex-mainnet-pilot) to configure the approved launchpad, vault, creator, and operator. Provision `STRATEGY_VENUE_MASTER_SECRET` in the dedicated operator environment.

```sh
bun run strategy:mainnet register --transaction CONFIRMED_LAUNCH_TRANSACTION
```

The command verifies the mainnet chain, matching `LaunchCreated` and `PolicyLocked` events, and the derived wallet in the vault policy. Add `--apply` to record the binding with custody unverified. Set `RISE_MAINNET_RPC_URL` and `SOCIAL_DATABASE_URL` for the intended release.

The first release keeps the token-to-account binding fixed. Account migration, automatic event ingestion, reorg recovery for registered strategies, and production deployment catalog changes remain separate work before live activation.

## Observe registered accounts

Start the optional read-only worker explicitly:

```sh
docker compose -p curveball-mainnet --profile strategy up -d strategy-observer
docker compose -p curveball-mainnet logs --tail=50 strategy-observer
```

The observer validates the runtime environment, obtains an account lease, reads portfolio state, and persists a matching isolated position. A missing position row does not establish flatness. A failed or mismatched read retains the last confirmed observation and marks it stale. A liquidation indication pauses new risk while preserving residual size. The observer submits no orders, signatures, margin changes, or transfers.

Observation cadence defaults to 15 seconds. Account requests are sequential and bounded. Freshness is 30 seconds, so review measured throughput before increasing the account cohort. A large cohort must not retain an inaccurate fresh label.

## API behavior

| Endpoint | Behavior |
| --- | --- |
| `GET /v1/markets/:token/strategy?environment=mainnet` | Public state, nullable strategy, exact raw accounting balances, and bounded epoch/operation history |
| `GET /v1/strategy/creator` | Strategies belonging to the authenticated wallet |
| `POST /v1/strategy/:id/requests` | Creator-owned pause, resume, close, or restart intent with an idempotency key |

Creator writes use the existing wallet-bound bearer session and origin check. Requests accept only `action` and `idempotencyKey`. They cannot credit money, select another account, withdraw funds, or supply a signing key. A queued request is not an executed trade. Pause takes effect immediately. Close intent can be recorded while another operation is ambiguous, but actual execution must reconcile the ambiguity first.

Risk-increasing actions require proven custody and fresh observations. Resume/restart approvals are bound to a risk-control generation. A newer creator pause or liquidation invalidates older approvals permanently. Each new epoch must settle the previous epoch and preserve lifetime loss carry.

## Signing and submission boundary

The client exports reads, validated permit builders, and single-shot submission methods. Builders accept a protected signing interface, verified runtime identities, a durably reserved nonce, and a short deadline. They do not load private keys. Submission returns pending, rejected, or unknown. It never marks an HTTP response as a confirmed fill or retries an uncertain write.

Trading bitmap reservations and manager-counter reservations have separate domains. An unknown action retains its reservation. A rejected manager action that did not consume its counter requires explicit reconciliation/recovery before another reservation. Never skip that counter or manually delete the reservation to force progress.

The application has no live execution scheduler or custody-verification override endpoint. Do not enable live actions by editing `custody_verified` in the database. The SQL overrides in isolated test schemas are test fixtures, not an activation procedure. Final executor integration must reconcile orders, fills, funding, transfers, returned cash, and canonical chain evidence before recording accounting entries.

## Testnet owner account

The user requested a new Foundry account on 2026-12-20. Its name is `curveball-risex-testnet-owner-20261220` and its public address is `0x78ddaE72665d2409B11DC5B2B50b8b0607401701`.

The encrypted keystore is in the user's Foundry keystore directory. A restricted password file is under `~/.config/curveball/`. The ignored root `.env` contains the public owner address, account name, and password-file reference. No private key or password is stored in source or printed in verification output.

This EOA is the intended owner of the disposable contract-wallet probe. Creating it does not register it or a contract account on RiseX. No account enrollment, faucet call, contract deployment, trade, transfer, or withdrawal has occurred. A read-only testnet balance check returned zero native balance.

*2026-12-24:* the probe is no longer the rehearsal account — [ADR-0005](../adr/0005-derived-venue-account.md) makes the venue account an HMAC-derived EOA per token, and this key's remaining role is to fund the derived account's native gas. The rehearsal gate and stage table in [the custody rehearsal](risex-testnet-custody-rehearsal.md) carry the current sequence.

Complete the [custody rehearsal](risex-testnet-custody-rehearsal.md) after the owner, trading signer, settlement recipient, and test budget are specified. Testnet collateral identity and actual deposit/withdrawal paths must be verified independently. A testnet faucet credit alone cannot prove a real deposit or external recovery path.

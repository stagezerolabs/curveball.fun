# RISEx market collector

M1 is read-only venue ingestion. It never enrolls an account, signs, transfers collateral or submits orders. Strategy execution remains a separate, default-off milestone.

## Configuration

- `RISEX_COLLECTOR_ENABLED=1` starts collectors in the API process; default `0`.
- `RISEX_COLLECTOR_ENVIRONMENTS=mainnet` supports `mainnet,testnet` with separate lease/data keys and pinned official endpoints.
- `RISEX_MARKET_IDS=1,2,4,5,8,23,54` is a bounded allowlist (maximum20). IDs are checked against current catalog eligibility before subscription. Use an environment-appropriate allowlist when enabling testnet.
- `RISEX_RETENTION_DAYS=7` supports1–30days. Only watched markets gain historical reference samples. Latest metadata remains available for the full catalog; oracle snapshots are coalesced to one sample per watched market per minute.

The process uses a durable35-second database lease renewed every5seconds. Only its owner writes oracle prices. A standby takes over when the lease expires; graceful shutdown closes sockets, awaits in-flight work, marks the collector stopped, then allows the API pool to close.

## Data semantics

`GET /v1/strategy/markets?environment=mainnet` reads Postgres only. A REST catalog reference does not become live when fetched. Public live labels require a connected collector with an unexpired lease and an oracle mark whose source timestamp is within30seconds. Source timestamps and local receive timestamps are separate. Duplicate/older block and worker timestamp observations cannot overwrite a newer accepted source observation. Missing mark/index values do not become zero or refresh the other field.

The collector seeds metadata through REST and waits for oracle observations. It validates the numeric subscription acknowledgement, sends optional JSON pings, reconnects with bounded backoff, and resubscribes on disconnection, stale data or changed eligibility. It retains reference fallback while the source is stale. Oracle processing is buffered/coalesced off the socket callback to avoid unbounded writes or per-frame database work.

## Operator view

Open `/admin/strategy` and use **Load monitoring** with the configured admin wallet. The read endpoint `/v1/admin/strategy/monitoring` enforces the existing backend moderator authentication. It reports enabled state, heartbeat/lease, connection/source age, reconnects, sanitized errors, watched market freshness/restrictions, retained samples and total RISEx table/index bytes. API health alone is not collector health.

Treat offline collector, stale source timestamps, repeated reconnects, missing allowlist IDs and catalog errors as separate observations. A venue outage does not disable existing spot trading. The view has no trading controls.

## Local delivery

Generate/build/check schema through the existing Drizzle workflow. Migration0016 adds leases and oracle state, changes the sample key to include source, and backfills reference prices from existing snapshots. The source column must be added before its new primary key.

After building the local image, apply migrations only to local Compose, then enable the collector:

```sh
docker compose -p curveball-mainnet run --rm --no-deps migrate
RISEX_COLLECTOR_ENABLED=1 docker compose -p curveball-mainnet up -d --no-deps api
```

No production release is authorized by these commands or this document. A production migration/activation requires its own reviewed release procedure.

## Diagnostics

```sql
SELECT environment, connection_state, heartbeat_at, lease_until,
       last_oracle_at, reconnect_count, last_error
FROM curveball.risex_collectors;

SELECT environment, market_id, price_type, source_at, received_at,
       block_number, worker_timestamp
FROM curveball.risex_oracle_prices ORDER BY environment, market_id::integer;

SELECT environment, source, count(*), min(observed_at), max(observed_at)
FROM curveball.risex_market_snapshots GROUP BY environment, source;
```

Shutdown/restart should move the lease to the new process and resume source updates without open browsers. A disconnected or stopped collector must immediately fall back to reference labels on the read model. Old samples are pruned independently of upstream REST success. Keep fills, positions and durable strategy accounting out of this retention policy when those milestones are added.

import { createNonceReservations } from "./nonces.mjs";
import { randomUUID } from "node:crypto";
import { address, fail, raw, settleBalances, publicStrategy } from "./domain.mjs";

export function createStrategyService({ pool, now = Date.now }) {
  async function transaction(run) {
    const db = await pool.connect();
    try { await db.query("BEGIN"); const result = await run(db); await db.query("COMMIT"); return result; }
    catch (error) { await db.query("ROLLBACK"); throw error; } finally { db.release(); }
  }
  async function locked(db, id) {
    if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id)) fail("Invalid strategy ID.");
    const { rows } = await db.query("SELECT * FROM strategy_accounts WHERE id=$1 FOR UPDATE", [id]);
    return rows[0] || fail("Strategy not found.", 404);
  }
  async function managedAccounts(db, chainId) {
    const { rows } = await db.query("SELECT account FROM strategy_accounts WHERE chain_id=$1 ORDER BY account", [chainId]);
    return rows.map(row => row.account);
  }
  async function detail(row) {
    if (!row) return null;
    const epochs = await pool.query("SELECT id,sequence,status,exit_reason,created_at,settled_at FROM strategy_epochs WHERE strategy_id=$1 ORDER BY sequence DESC LIMIT 20", [row.id]);
    const operations = await pool.query("SELECT id,action,status,created_at FROM strategy_operations WHERE strategy_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20", [row.id]);
    return { ...publicStrategy(row, now()), epochs: epochs.rows, operations: operations.rows, currentEpoch: epochs.rows.find(e => !e.settled_at) || null };
  }
  return {
    ...createNonceReservations({transaction,locked,now}),
    async getByToken({ token, environment = "mainnet" }) {
      if (environment !== "mainnet") fail("RISEx strategies are mainnet-only.");
      const result = await pool.query("SELECT * FROM strategy_accounts WHERE token=$1 AND environment=$2", [address(token), environment]);
      return detail(result.rows[0]);
    },
    async listByCreator(creator) {
      const result = await pool.query("SELECT * FROM strategy_accounts WHERE creator=$1 ORDER BY created_at DESC LIMIT 100", [address(creator)]);
      return Promise.all(result.rows.map(detail));
    },
    async listObservable({ limit = 100, afterId = null } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail("Invalid limit.");
      if (afterId !== null && !/^[\da-f-]{36}$/i.test(afterId)) fail("Invalid cursor.");
      return (await pool.query("SELECT * FROM strategy_accounts WHERE status != 'wound_down' AND ($2::uuid IS NULL OR id > $2) ORDER BY id LIMIT $1", [limit,afterId])).rows.map(row => publicStrategy(row, now()));
    },
    async registerStrategy(input) {
      const { environment, marketId, side, policyHash, evidence } = input;
      if (environment !== "mainnet") fail("RISEx strategies are mainnet-only.");
      const chainId = 4153;
      if (input.chainId !== chainId || !/^[1-9]\d{0,4}$/.test(marketId) || !["long", "short"].includes(side) || !/^0x[\da-f]{64}$/i.test(policyHash)) fail("Invalid strategy policy.");
      if (!evidence || !/^0x[\da-f]{64}$/i.test(evidence.transactionHash) || !/^0x[\da-f]{64}$/i.test(evidence.blockHash) || !Number.isSafeInteger(evidence.blockNumber) || evidence.blockNumber < 0 || !Number.isSafeInteger(evidence.logIndex) || evidence.logIndex < 0) fail("Canonical registration evidence required.");
      if (!raw(input.collateralCapRaw) || !raw(input.notionalCapRaw)) fail("Positive caps required.");
      const id = randomUUID();
      const launchpad = address(input.launchpad), token = address(input.token), creator = address(input.creator), account = address(input.account);
      const inserted = await pool.query(`
        INSERT INTO strategy_accounts (id,environment,chain_id,launchpad,token,creator,account,market_id,side,policy_hash,registration_evidence,collateral_cap_raw,notional_cap_raw)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (chain_id,token) DO NOTHING RETURNING id`,
      [id,environment,chainId,launchpad,token,creator,account,marketId,side,policyHash.toLowerCase(),JSON.stringify(evidence),input.collateralCapRaw,input.notionalCapRaw]);
      if (inserted.rowCount) return id;
      const { rows: [existing] } = await pool.query("SELECT * FROM strategy_accounts WHERE chain_id=$1 AND token=$2", [chainId, token]);
      const saved = existing?.registration_evidence;
      if (!existing || existing.policy_hash !== policyHash.toLowerCase() || existing.account !== account || existing.creator !== creator ||
          existing.launchpad !== launchpad || existing.market_id !== marketId || existing.side !== side ||
          existing.collateral_cap_raw !== input.collateralCapRaw || existing.notional_cap_raw !== input.notionalCapRaw ||
          saved?.transactionHash !== evidence.transactionHash || saved.blockHash !== evidence.blockHash ||
          saved.blockNumber !== evidence.blockNumber || saved.logIndex !== evidence.logIndex) fail("Conflicting strategy registration.",409);
      return existing.id;
    },
    async requestAction({ strategyId, creator, action, idempotencyKey }) {
      creator = address(creator);
      if (!["pause", "resume", "close", "restart"].includes(action) || typeof idempotencyKey !== "string" || !/^[\w:-]{8,128}$/.test(idempotencyKey)) fail("Invalid strategy request.");
      return transaction(async db => {
        const row = await locked(db, strategyId);
        if (row.creator !== creator) fail("Only the strategy creator can request this action.", 403);
        const existing = (await db.query("SELECT id,action,status FROM strategy_operations WHERE strategy_id=$1 AND idempotency_key=$2", [strategyId,idempotencyKey])).rows[0];
        if (existing) { if (existing.action !== action) fail("Idempotency key already used.",409); return existing; }
        const active = (await db.query("SELECT id FROM strategy_epochs WHERE strategy_id=$1 AND settled_at IS NULL", [strategyId])).rows[0];
        if (action === "restart" && active) fail("Prior epoch has not settled.",409);
        if (["resume","restart"].includes(action) && (await db.query("SELECT 1 FROM strategy_operations WHERE strategy_id=$1 AND status IN ('pending','unknown','submitted','queued','approved') LIMIT 1",[strategyId])).rowCount) fail("Resolve pending strategy operation first.",409);
        if (["resume","restart"].includes(action)) {
          if (!row.custody_verified) fail("Custody proof is required before enabling new risk.",409);
          if (publicStrategy(row,now()).dataHealth !== "fresh") fail("Fresh reconciliation required.",409);
          if (action === "restart" && (publicStrategy(row,now()).positionState !== "flat" || raw(row.funding_raw) === 0n)) fail("Reconciled flat account and funding required.",409);
        }
        const id = randomUUID(), status = action === "pause" ? "confirmed" : "queued";
        await db.query("INSERT INTO strategy_operations (id,strategy_id,epoch_id,idempotency_key,action,actor,status,policy_hash,risk_generation) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",[id,strategyId,active?.id || null,idempotencyKey,action,creator,status,row.policy_hash,row.risk_generation]);
        if (action === "pause") await db.query("UPDATE strategy_accounts SET new_risk_paused=true,risk_generation=risk_generation+1 WHERE id=$1",[strategyId]);
        return {id,action,status};
      });
    },
    async claimLease({ strategyId, owner, ttlMs = 30_000 }) {
      if (typeof owner !== "string" || !owner || owner.length > 128 || !Number.isInteger(ttlMs) || ttlMs < 1000 || ttlMs > 60_000) fail("Invalid lease.");
      return (await pool.query("UPDATE strategy_accounts SET lease_owner=$2,lease_until=$3 WHERE id=$1 AND (lease_until IS NULL OR lease_until <= $4 OR lease_owner=$2) RETURNING id",[strategyId,owner,new Date(now()+ttlMs),new Date(now())])).rowCount === 1;
    },
    async nextOperation({ strategyId, owner, actions = ["close"] }) {
      if (!Array.isArray(actions) || actions.length === 0 || actions.some(action => !["close","restart","resume"].includes(action))) fail("Invalid operation filter.");
      return transaction(async db => {
        const row = await locked(db, strategyId);
        if (!owner || row.lease_owner !== owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.", 409);
        const result = await db.query("SELECT id,action,status,epoch_id,risk_generation FROM strategy_operations WHERE strategy_id=$1 AND action = ANY($2::text[]) AND (status IN ('queued','approved','submitted','unknown') OR (action='close' AND status='pending')) ORDER BY created_at, id LIMIT 1", [strategyId, actions]);
        return result.rows[0] || null;
      });
    },
    async beginCloseSubmission({ strategyId, operationId, owner, order, deadlineSec, checkOrders }) {
      const marketId = String(order.marketId);
      const { rows } = await pool.query("SELECT chain_id,market_id FROM strategy_accounts WHERE id=$1", [strategyId]);
      const strategy = rows[0];
      if (!strategy || marketId !== strategy.market_id) fail("Order market does not match strategy.", 409);
      const accounts = await managedAccounts(pool, strategy.chain_id);
      // Managed wallets use the worker exclusively. Its close orders are IOC, so a terminal
      // close cannot leave a resting order between this venue check and the database claim.
      if (await checkOrders(accounts) !== true) return "orders_not_clear";

      return transaction(async db => {
        // Serialize the durable claim across workers, with no venue I/O under the lock.
        const lock = await db.query("SELECT pg_try_advisory_xact_lock($1::int,$2::int) AS acquired", [strategy.chain_id, marketId]);
        if (!lock.rows[0].acquired) return "market_busy";
        const row = await locked(db, strategyId);
        if (!owner || row.lease_owner !== owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.", 409);
        if (!row.custody_verified || row.chain_id !== strategy.chain_id || row.market_id !== marketId) fail("Verified custody and matching market required.", 409);
        const currentAccounts = await managedAccounts(db, strategy.chain_id);
        if (currentAccounts.length !== accounts.length || currentAccounts.some((account, index) => account !== accounts[index])) return "managed_accounts_changed";
        const operation = (await db.query("SELECT id FROM strategy_operations WHERE id=$1 AND strategy_id=$2 AND action='close' AND status='approved' AND policy_hash=$3 FOR UPDATE", [operationId, strategyId, row.policy_hash])).rows[0];
        if (!operation) return "order_not_approved";

        const outstanding = await db.query(`
          SELECT operation.id
          FROM strategy_operations operation
          JOIN strategy_accounts account ON account.id=operation.strategy_id
          WHERE account.chain_id=$1 AND account.market_id=$2
            AND (operation.status IN ('pending','submitted','unknown') OR (
              operation.status='approved' AND EXISTS (
                SELECT 1 FROM strategy_nonce_reservations reservation
                WHERE reservation.operation_id=operation.id AND reservation.namespace='trading'
              )
            ))`, [strategy.chain_id, marketId]);
        // An older worker may have used an already reserved nonce before recording its outcome.
        const recovering = outstanding.rows.some(candidate => candidate.id === operationId);
        if (!recovering && outstanding.rowCount) return "market_busy";
        const evidence = { clientOrderId: order.clientOrderId, side: order.side, sizeSteps: order.sizeSteps, priceTicks: order.priceTicks };
        if (!recovering) evidence.deadlineSec = deadlineSec;
        await db.query("UPDATE strategy_operations SET status='pending',evidence=$2 WHERE id=$1", [operationId, JSON.stringify(evidence)]);
        return recovering ? "order_recovery_required" : "ready";
      });
    },
    async saveSession({ strategyId, owner, envelope, expiresAt }) {
      if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || envelope.version !== 1 || typeof envelope.signerAddress !== "string" || !/^0x[0-9a-f]{40}$/.test(envelope.signerAddress) || !/^[a-f0-9]{24}$/.test(envelope.iv) || !/^[a-f0-9]{64}$/.test(envelope.ciphertext) || !/^[a-f0-9]{32}$/.test(envelope.tag)) fail("Invalid session envelope.");
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now() / 1000) || expiresAt > 4_294_967_295) fail("Invalid session expiry.");
      return transaction(async db => {
        const row = await locked(db, strategyId);
        if (!owner || row.lease_owner !== owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.", 409);
        if (row.session_envelope) fail("A live session envelope already exists; rotation requires explicit replacement.", 409);
        await db.query("UPDATE strategy_accounts SET session_envelope=$2,session_expires_at=$3 WHERE id=$1", [strategyId, JSON.stringify(envelope), expiresAt]);
        return true;
      });
    },
    async readSession({ strategyId }) {
      const row = (await pool.query("SELECT session_envelope,session_expires_at FROM strategy_accounts WHERE id=$1", [strategyId])).rows[0];
      if (!row?.session_envelope) return null;
      return { envelope: row.session_envelope, expiresAt: Number(row.session_expires_at) };
    },
    async resolveOperation({ strategyId, operationId, owner, outcome, evidence }) {
      if (!["approved","submitted","unknown","confirmed","rejected"].includes(outcome) || !evidence || typeof evidence !== "object") fail("Operation evidence required.");
      return transaction(async db => {
        const row=await locked(db,strategyId);
        if (!owner || row.lease_owner !== owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.",409);
        const operation=(await db.query("SELECT * FROM strategy_operations WHERE id=$1 AND strategy_id=$2 FOR UPDATE",[operationId,strategyId])).rows[0];
        if (!operation) fail("Operation not found.",404);
        if (operation.policy_hash !== row.policy_hash) fail("Operation policy mismatch.",409);
        if (operation.epoch_id) {
          const epoch=(await db.query("SELECT id,policy_hash FROM strategy_epochs WHERE id=$1 AND strategy_id=$2",[operation.epoch_id,strategyId])).rows[0];
          if (!epoch || epoch.policy_hash !== row.policy_hash) fail("Operation epoch mismatch.",409);
        }
        if (["confirmed","rejected"].includes(operation.status)) { if (operation.status !== outcome) fail("Final operation cannot change outcome.",409); return false; }
        const transitions={queued:["approved","rejected"],approved:["submitted","unknown","rejected"],pending:["submitted","unknown","confirmed","rejected"],submitted:["unknown","confirmed","rejected"],unknown:["confirmed","rejected"]};
        if (["resume","restart"].includes(operation.action) && ["approved","submitted","confirmed"].includes(outcome) && operation.risk_generation !== row.risk_generation) fail("Risk approval invalidated by a newer pause or liquidation.",409);
        const confirmingResume = operation.action === "resume" && outcome === "confirmed";
        if (!transitions[operation.status]?.includes(outcome) && !(confirmingResume && operation.status === "approved")) fail("Invalid operation transition.",409);
        if (confirmingResume) {
          if (!row.custody_verified || publicStrategy(row,now()).dataHealth !== "fresh" || row.position?.inIsolatedLiquidation === true || row.position?.inLiquidation === true) fail("Verified custody and fresh nonliquidating observation required to resume.",409);
          await db.query("UPDATE strategy_accounts SET new_risk_paused=false WHERE id=$1",[strategyId]);
        }
        await db.query("UPDATE strategy_operations SET status=$2,evidence=$3 WHERE id=$1",[operationId,outcome,JSON.stringify(evidence)]);
        return true;
      });
    },
    async releaseLease({ strategyId, owner }) {
      await pool.query("UPDATE strategy_accounts SET lease_owner=NULL,lease_until=NULL WHERE id=$1 AND lease_owner=$2",[strategyId,owner]);
    },
    async startEpoch({ strategyId, evidence }) {
      return transaction(async db => {
        const row = await locked(db,strategyId);
        if (!row.custody_verified || row.new_risk_paused || publicStrategy(row,now()).positionState !== "flat" || raw(row.funding_raw) === 0n) fail("Reconciled funded account and approved custody required.",409);
        if (!evidence?.operationId) fail("Approved operation required.",409);
        const operation=(await db.query("SELECT * FROM strategy_operations WHERE id=$1 AND strategy_id=$2 AND action='restart' AND status='approved' AND policy_hash=$3 FOR UPDATE",[evidence.operationId,strategyId,row.policy_hash])).rows[0];
        if (!operation) fail("Approved matching restart required.",409);
        if (operation.risk_generation !== row.risk_generation) fail("Restart approval invalidated by a newer pause or liquidation.",409);
        if ((await db.query("SELECT 1 FROM strategy_operations WHERE strategy_id=$1 AND id <> $2 AND status IN ('pending','submitted','unknown','queued','approved') LIMIT 1",[strategyId,operation.id])).rowCount) fail("Resolve prior operations before opening an epoch.",409);
        const id=randomUUID();
        await db.query("INSERT INTO strategy_epochs (id,strategy_id,sequence,status,policy_hash) SELECT $1,$2,COALESCE(MAX(sequence),0)+1,'opening',$3 FROM strategy_epochs WHERE strategy_id=$2",[id,strategyId,row.policy_hash]);
        await db.query("UPDATE strategy_operations SET epoch_id=$2,status='pending' WHERE id=$1",[operation.id,id]);
        return id;
      });
    },
    async observePosition({ strategyId, position, observedAt, owner }) {
      if (!position || typeof position.size !== "string" || !/^-?\d+(?:\.\d+)?$/.test(position.size) || !Number.isFinite(new Date(observedAt).getTime()) || new Date(observedAt).getTime() > now()+5000) fail("Invalid position observation.");
      return transaction(async db => {
        const row = await locked(db,strategyId);
        if (position.account !== row.account || String(position.marketId) !== row.market_id || position.marginMode !== "isolated") fail("Observation account, market and isolated margin must match.",409);
        if (!owner || row.lease_owner !== owner || new Date(row.lease_until).getTime() <= now()) fail("Account lease required.",409);
        if (row.observed_at && new Date(row.observed_at).getTime() >= new Date(observedAt).getTime()) return false;
        const liquidating = position.inIsolatedLiquidation === true || position.inLiquidation === true;
        await db.query("UPDATE strategy_accounts SET position=$2,observed_at=$3,new_risk_paused=CASE WHEN $4 THEN true ELSE new_risk_paused END,risk_generation=risk_generation+CASE WHEN $4 THEN 1 ELSE 0 END WHERE id=$1",[strategyId,JSON.stringify(position),observedAt,liquidating]);
        return true;
      });
    },
    async markObservationFailure({ strategyId, owner }) {
      await pool.query("UPDATE strategy_accounts SET position=COALESCE(position,'{}'::jsonb) || '{\"error\":\"observation_unavailable\"}'::jsonb WHERE id=$1 AND lease_owner=$2 AND lease_until > $3",[strategyId,owner,new Date(now())]);
    },
    async recordAccounting({ strategyId, kind, amountRaw, evidenceId, evidence, epochId = null }) {
      if (!["contribution","deploy","settlement","reserve_buyback","release_buyback","spend_buyback"].includes(kind) || typeof evidenceId !== "string" || evidenceId.length < 8 || evidenceId.length > 200 || !evidence || typeof evidence !== "object") fail("Verified accounting evidence required.");
      const amount = raw(amountRaw);
      return transaction(async db => {
        const row = await locked(db,strategyId);
        const existing = (await db.query("SELECT kind,amount_raw FROM strategy_ledger WHERE strategy_id=$1 AND evidence_id=$2",[strategyId,evidenceId])).rows[0];
        if (existing) { if (existing.kind !== kind || existing.amount_raw !== amountRaw) fail("Conflicting accounting evidence.",409); return false; }
        let funding=raw(row.funding_raw), deployed=raw(row.deployed_principal_raw), loss=raw(row.loss_carry_raw), available=raw(row.buyback_available_raw), reserved=raw(row.buyback_reserved_raw);
        if (kind === "contribution") funding += amount;
        if (kind === "deploy") {
          if (!row.custody_verified || row.new_risk_paused || funding < amount || amount === 0n || deployed + amount > raw(row.collateral_cap_raw)) fail("Deployment is not permitted.",409);
          if (!epochId) fail("Position epoch required.",409);
          const epoch = (await db.query("SELECT id FROM strategy_epochs WHERE id=$1 AND strategy_id=$2 AND settled_at IS NULL FOR UPDATE",[epochId,strategyId])).rows[0];
          if (!epoch) fail("Active matching epoch required.",409);
          funding -= amount; deployed += amount;
        }
        if (kind === "settlement") {
          if (!epochId) fail("Settlement epoch required.",409);
          const epoch=(await db.query("SELECT id FROM strategy_epochs WHERE id=$1 AND strategy_id=$2 AND settled_at IS NULL FOR UPDATE",[epochId,strategyId])).rows[0];
          if (!epoch || publicStrategy(row,now()).positionState !== "flat" || evidence.ordersCleared !== true || evidence.liabilitiesReconciled !== true) fail("Reconciled flat exit required.",409);
          const settled=settleBalances(row,amountRaw); funding=BigInt(settled.fundingRaw); loss=BigInt(settled.lossCarryRaw); available+=BigInt(settled.profitRaw); deployed=0n;
          await db.query("UPDATE strategy_epochs SET status='settled',settled_at=$2 WHERE id=$1",[epochId,new Date(now())]);
        }
        if (kind === "reserve_buyback") { if (available < amount) fail("Insufficient profit.",409); available-=amount; reserved+=amount; }
        if (["release_buyback","spend_buyback"].includes(kind)) { if (reserved < amount) fail("Insufficient reservation.",409); reserved-=amount; if (kind === "release_buyback") available+=amount; }
        for (const balance of [funding,deployed,loss,available,reserved]) raw(balance.toString());
        await db.query("INSERT INTO strategy_ledger (id,strategy_id,epoch_id,evidence_id,kind,amount_raw,details) VALUES ($1,$2,$3,$4,$5,$6,$7)",[randomUUID(),strategyId,epochId,evidenceId,kind,amountRaw,JSON.stringify(evidence)]);
        await db.query("UPDATE strategy_accounts SET funding_raw=$2,deployed_principal_raw=$3,loss_carry_raw=$4,buyback_available_raw=$5,buyback_reserved_raw=$6,status=$7 WHERE id=$1",[strategyId,funding.toString(),deployed.toString(),loss.toString(),available.toString(),reserved.toString(),deployed ? "operating" : funding ? "ready" : "awaiting_recapitalization"]);
        return true;
      });
    },
  };
}

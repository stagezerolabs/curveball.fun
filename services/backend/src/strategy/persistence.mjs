export function createOraclePersistence({ pool, transaction, environment, retentionDays = 7, now = () => new Date() }) {
  return {
    async heartbeat(ownerId, state) {
      const result = await pool.query(`INSERT INTO curveball.risex_collectors(environment,owner_id,lease_until,started_at,heartbeat_at,connection_state,connected_at,last_message_at,last_oracle_at,reconnect_count,last_error)
        VALUES($1,$2,now()+interval '35 seconds',now(),now(),$3,$4,$5,$6,$7,$8)
        ON CONFLICT(environment) DO UPDATE SET owner_id=EXCLUDED.owner_id,lease_until=EXCLUDED.lease_until,started_at=CASE WHEN risex_collectors.owner_id=EXCLUDED.owner_id THEN risex_collectors.started_at ELSE EXCLUDED.started_at END,heartbeat_at=now(),connection_state=EXCLUDED.connection_state,connected_at=EXCLUDED.connected_at,last_message_at=EXCLUDED.last_message_at,last_oracle_at=EXCLUDED.last_oracle_at,reconnect_count=EXCLUDED.reconnect_count,last_error=EXCLUDED.last_error
        WHERE risex_collectors.owner_id=EXCLUDED.owner_id OR risex_collectors.lease_until<now() RETURNING owner_id`,
      [environment, ownerId, state.connectionState, state.connectedAt, state.lastMessageAt, state.lastOracleAt, state.reconnectCount, state.lastError]);
      return result.rowCount === 1;
    },
    async prune() {
      const cutoff = new Date(now().getTime() - retentionDays * 86400_000);
      await pool.query("DELETE FROM curveball.risex_market_snapshots WHERE environment=$1 AND observed_at<$2", [environment, cutoff]);
      await pool.query("DELETE FROM curveball.risex_markets WHERE environment=$1 AND active=false AND observed_at<$2", [environment, cutoff]);
    },
    async release(ownerId) {
      await pool.query("UPDATE curveball.risex_collectors SET connection_state='stopped',heartbeat_at=now(),lease_until=now() WHERE environment=$1 AND owner_id=$2", [environment, ownerId]);
    },
    async write(ownerId, prices) {
      if (!prices.length) return true;
      return transaction(async (client) => {
        const lease = await client.query("SELECT owner_id FROM curveball.risex_collectors WHERE environment=$1 AND owner_id=$2 AND lease_until>now() FOR UPDATE", [environment, ownerId]);
        if (!lease.rowCount) return false;
        const bucket = new Date(Math.floor(now().getTime() / 60_000) * 60_000);
        for (const price of prices) {
          const result = await client.query(`INSERT INTO curveball.risex_oracle_prices(environment,market_id,price_type,price,source_at,received_at,block_number,worker_timestamp,transaction_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
            ON CONFLICT(environment,market_id,price_type) DO UPDATE SET price=EXCLUDED.price,source_at=EXCLUDED.source_at,received_at=EXCLUDED.received_at,block_number=EXCLUDED.block_number,worker_timestamp=EXCLUDED.worker_timestamp,transaction_hash=EXCLUDED.transaction_hash
            WHERE (EXCLUDED.block_number,EXCLUDED.worker_timestamp)>(risex_oracle_prices.block_number,risex_oracle_prices.worker_timestamp) AND EXCLUDED.source_at>=risex_oracle_prices.source_at RETURNING market_id`,
          [environment, price.marketId, price.type, price.price, price.sourceAt, price.receivedAt, price.blockNumber, price.workerTimestamp, price.transactionHash]);
          if (!result.rowCount || price.type !== "mark") continue;
          await client.query(`INSERT INTO curveball.risex_market_snapshots(environment,market_id,observed_at,mark_price,source,source_at,received_at) VALUES($1,$2,$3,$4,'oracle',$5,$6)
            ON CONFLICT(environment,market_id,observed_at,source) DO UPDATE SET mark_price=EXCLUDED.mark_price,source_at=EXCLUDED.source_at,received_at=EXCLUDED.received_at WHERE EXCLUDED.source_at>=risex_market_snapshots.source_at`,
          [environment, price.marketId, bucket, price.price, price.sourceAt, price.receivedAt]);
        }
        return true;
      });
    },
  };
}

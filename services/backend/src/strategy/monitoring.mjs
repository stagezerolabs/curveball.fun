import { PRICE_FRESH_MS, collectorConfiguration, risexEnvironment } from "./environment.mjs";

export async function strategyMonitoring(pool, catalog, environment, now = new Date()) {
  risexEnvironment(environment);
  const settings = collectorConfiguration();
  const [state, samples, size, prices] = await Promise.all([
    pool.query("SELECT environment,started_at,heartbeat_at,lease_until,connection_state,connected_at,last_message_at,last_oracle_at,reconnect_count,last_error FROM curveball.risex_collectors WHERE environment=$1", [environment]),
    pool.query("SELECT source,count(*)::text AS samples,min(observed_at) AS oldest,max(observed_at) AS newest FROM curveball.risex_market_snapshots WHERE environment=$1 GROUP BY source", [environment]),
    pool.query("SELECT sum(pg_total_relation_size(x::regclass))::text AS bytes FROM unnest(ARRAY['curveball.risex_markets','curveball.risex_market_snapshots','curveball.risex_market_syncs','curveball.risex_oracle_prices','curveball.risex_collectors']) x"),
    catalog.read(),
  ]);
  const collector = state.rows[0];
  const leaseActive = Boolean(collector && new Date(collector.lease_until) > now && now.getTime() - new Date(collector.heartbeat_at).getTime() <= 35_000);
  return {
    environment, checkedAt: now.toISOString(), enabled: settings.enabled && settings.environments.includes(environment),
    collector: collector ? { ...collector, leaseActive } : null,
    catalog: { observedAt: prices.observedAt, stale: prices.stale, lastError: prices.lastError, marketCount: prices.markets.length },
    marketIds: settings.marketIds,
    markets: prices.markets.filter((market) => settings.marketIds.includes(market.id)),
    samples: samples.rows, storageBytes: size.rows[0]?.bytes ?? "0",
    retentionDays: settings.retentionDays, sampleIntervalSeconds: 60, freshWithinSeconds: PRICE_FRESH_MS / 1000,
  };
}

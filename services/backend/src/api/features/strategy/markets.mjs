import { DEFAULT_MARKET_IDS, PRICE_FRESH_MS, risexEnvironment } from "../../../strategy/environment.mjs";
const REFRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;

function decimal(value, signed = false) {
  if (typeof value !== "string" || !(signed ? /^-?\d{1,40}(?:\.\d{1,30})?$/ : /^\d{1,40}(?:\.\d{1,30})?$/).test(value)) return null;
  return value;
}

export function normalizeRisexMarkets(payload, observedAt) {
  const rows = payload?.data?.markets;
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new Error("Invalid RISEx catalog");
  const ids = new Set();
  return rows.map((row) => {
    const config = row.config;
    if (!/^\d{1,8}$/.test(row.market_id) || ids.has(row.market_id) || typeof config?.name !== "string" || config.name.length > 80 || typeof row.active !== "boolean" || typeof config.unlocked !== "boolean") throw new Error("Invalid RISEx market");
    ids.add(row.market_id);
    const maxLeverage = decimal(config.max_leverage);
    const minOrderSize = decimal(config.min_order_size);
    const sizeStep = decimal(config.step_size);
    const priceStep = decimal(config.step_price);
    if (!maxLeverage || !minOrderSize || !sizeStep || !priceStep || Number(maxLeverage) < 1 || Number(sizeStep) <= 0 || Number(priceStep) <= 0) throw new Error("Invalid RISEx filters");
    const mark = decimal(row.mark_price);
    const last = decimal(row.last_price);
    return {
      id: row.market_id, name: config.name, symbol: config.name.split("/")[0],
      active: row.active && (!row.display_at || /^\d+$/.test(row.display_at) && Number(row.display_at) <= observedAt.getTime() / 1000),
      unlocked: config.unlocked, postOnly: row.post_only === true, reduceOnly: row.reduce_only === true,
      maxLeverage, minOrderSize, sizeStep, priceStep,
      referencePrice: mark && Number(mark) > 0 ? mark : null,
      lastPrice: last && Number(last) > 0 ? last : null,
      priceChange24h: decimal(row.change_24h, true),
      indexPrice: decimal(row.index_price), fundingRate: decimal(row.current_funding_rate, true), openInterest: decimal(row.open_interest),
    };
  });
}

export function createRisexMarketStore({ pool, transaction, fetchImpl = fetch, now = () => new Date(), environment = "mainnet", marketIds = DEFAULT_MARKET_IDS, retentionDays = 7 }) {
  const venue = risexEnvironment(environment);
  const ENVIRONMENT = environment;
  const sampledIds = new Set(marketIds);
  let refreshing;
  async function refreshCatalog(force = false) {
    return transaction(async (client) => {
      const lock = await client.query("SELECT pg_try_advisory_xact_lock($1, 7321) AS acquired", [venue.chainId]);
      if (!lock.rows[0].acquired) return;
      const previous = (await client.query("SELECT * FROM curveball.risex_market_syncs WHERE environment=$1", [ENVIRONMENT])).rows[0];
      const observedAt = now();
      if (!force && previous && observedAt.getTime() - new Date(previous.attempted_at).getTime() < (previous.error ? RETRY_MS : REFRESH_MS)) return;
      let markets;
      try {
        const response = await fetchImpl(`${venue.rest}/v1/markets`, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
        if (!response.ok) throw new Error("RISEx response unavailable");
        markets = normalizeRisexMarkets(await response.json(), observedAt);
      } catch {
        await client.query("INSERT INTO curveball.risex_market_syncs(environment,attempted_at,error) VALUES($1,$2,$3) ON CONFLICT(environment) DO UPDATE SET attempted_at=EXCLUDED.attempted_at,error=EXCLUDED.error", [ENVIRONMENT, observedAt, "RISEx market feed unavailable"]);
        return;
      }
      await client.query("UPDATE curveball.risex_markets SET active=false WHERE environment=$1", [ENVIRONMENT]);
      for (const market of markets) {
        await client.query(`INSERT INTO curveball.risex_markets(environment,market_id,symbol,name,active,unlocked,post_only,reduce_only,max_leverage,min_order_size,size_step,price_step,observed_at,reference_price,last_trade_price,price_change_24h)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
          ON CONFLICT(environment,market_id) DO UPDATE SET symbol=EXCLUDED.symbol,name=EXCLUDED.name,active=EXCLUDED.active,unlocked=EXCLUDED.unlocked,post_only=EXCLUDED.post_only,reduce_only=EXCLUDED.reduce_only,max_leverage=EXCLUDED.max_leverage,min_order_size=EXCLUDED.min_order_size,size_step=EXCLUDED.size_step,price_step=EXCLUDED.price_step,observed_at=EXCLUDED.observed_at,reference_price=EXCLUDED.reference_price,last_trade_price=EXCLUDED.last_trade_price,price_change_24h=EXCLUDED.price_change_24h`,
        [ENVIRONMENT, market.id, market.symbol, market.name, market.active, market.unlocked, market.postOnly, market.reduceOnly, market.maxLeverage, market.minOrderSize, market.sizeStep, market.priceStep, observedAt, market.referencePrice, market.lastPrice, market.priceChange24h]);
        if (sampledIds.has(market.id)) await client.query(`INSERT INTO curveball.risex_market_snapshots(environment,market_id,observed_at,mark_price,index_price,funding_rate,open_interest) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
          [ENVIRONMENT, market.id, observedAt, market.referencePrice, market.indexPrice, market.fundingRate, market.openInterest]);
      }
      await client.query("INSERT INTO curveball.risex_market_syncs(environment,attempted_at,succeeded_at,market_count,error) VALUES($1,$2,$2,$3,NULL) ON CONFLICT(environment) DO UPDATE SET attempted_at=EXCLUDED.attempted_at,succeeded_at=EXCLUDED.succeeded_at,market_count=EXCLUDED.market_count,error=NULL", [ENVIRONMENT, observedAt, markets.length]);
      await client.query("DELETE FROM curveball.risex_market_snapshots WHERE observed_at < $1", [new Date(observedAt.getTime() - retentionDays * 86400_000)]);
    });
  }
  return {
    async refresh({ force = false } = {}) {
      if (!refreshing) refreshing = refreshCatalog(force).finally(() => { refreshing = null; });
      return refreshing;
    },
    async read() {
      const sync = (await pool.query("SELECT * FROM curveball.risex_market_syncs WHERE environment=$1", [ENVIRONMENT])).rows[0];
      const result = await pool.query(`SELECT m.*,p.price AS oracle_price,p.source_at,p.received_at,c.heartbeat_at,c.lease_until,c.connection_state FROM curveball.risex_markets m LEFT JOIN curveball.risex_oracle_prices p ON p.environment=m.environment AND p.market_id=m.market_id AND p.price_type='mark' LEFT JOIN curveball.risex_collectors c ON c.environment=m.environment WHERE m.environment=$1 ORDER BY m.market_id::integer`, [ENVIRONMENT]);
      return {
        source: "RISEx", environment: ENVIRONMENT, priceKind: "reference", observedAt: sync?.succeeded_at ?? null,
        stale: !sync?.succeeded_at || Boolean(sync.error) || now().getTime() - new Date(sync.succeeded_at).getTime() > REFRESH_MS + 60_000,
        lastError: sync?.error ?? null,
        markets: result.rows.map((row) => {
          const age = row.source_at ? now().getTime() - new Date(row.source_at).getTime() : Infinity;
          const connected = row.connection_state === "connected" && new Date(row.lease_until).getTime() > now().getTime();
          const live = Boolean(row.oracle_price && connected && age >= -10_000 && age <= PRICE_FRESH_MS);
          return { id: row.market_id, symbol: row.symbol, name: row.name, referencePrice: row.reference_price, lastPrice: row.last_trade_price ?? null, priceChange24h: row.price_change_24h ?? null, price: live ? row.oracle_price : row.reference_price, priceKind: live ? "live" : row.reference_price ? "reference" : "unavailable", sourceAt: row.source_at ?? null, receivedAt: row.received_at ?? null, maxLeverage: row.max_leverage, minOrderSize: row.min_order_size, sizeStep: row.size_step, priceStep: row.price_step, active: row.active, unlocked: row.unlocked, postOnly: row.post_only, reduceOnly: row.reduce_only };
        }),
      };
    },
  };
}

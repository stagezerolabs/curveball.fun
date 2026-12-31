import { pool, transaction } from "../platform/db.mjs";
import { createRisexMarketStore } from "../api/features/strategy/markets.mjs";
import { collectorConfiguration } from "./environment.mjs";
import { startRisexCollector } from "./collector.mjs";
import { createOraclePersistence } from "./persistence.mjs";

export function startStrategyCollectors({ onError } = {}) {
  const settings = collectorConfiguration();
  if (!settings.enabled) return async () => {};
  const stops = settings.environments.map((environment) => startRisexCollector({
    environment,
    marketIds: settings.marketIds,
    catalog: createRisexMarketStore({ pool, transaction, environment, marketIds: settings.marketIds, retentionDays: settings.retentionDays }),
    persistence: createOraclePersistence({ pool, transaction, environment, retentionDays: settings.retentionDays }),
    onError,
  }));
  return async () => { await Promise.all(stops.map((stop) => stop())); };
}

import { pool } from "../platform/db.mjs";
import { createStrategyService } from "../strategy/lifecycle/service.mjs";
import { startStrategyObserver } from "../strategy/observer.mjs";
import { startStrategyWorker } from "../strategy/worker.mjs";
import { createRisexClient } from "../strategy/venue/risex/client.mjs";
import { createVenueKeyring } from "../strategy/custody/keyring.mjs";
import { captureBackendException, flushBackendEvents } from "../platform/instrument.mjs";

// Default-off strategy process. Reads never depend on either switch; venue mutations require
// RISEX_STRATEGY_EXECUTION_ENABLED=1 and the worker-only master secret.
const service = createStrategyService({ pool });
const client = createRisexClient({ environment: "mainnet" });
const stops = [];

function onError(scope) {
  return (error) => {
    captureBackendException(error, scope);
    console.error(`Strategy ${scope} unavailable`, error?.code || error?.message || "failed");
  };
}

if (process.env.RISEX_STRATEGY_OBSERVER_ENABLED === "1") {
  stops.push(startStrategyObserver({
    service,
    client,
    intervalMs: Number(process.env.RISEX_STRATEGY_OBSERVER_INTERVAL_MS || 15_000),
    onError: onError("observer"),
  }));
  console.log("Strategy observer running. Venue mutations are disabled.");
} else {
  console.log("Strategy observer disabled.");
}

if (process.env.RISEX_STRATEGY_EXECUTION_ENABLED === "1") {
  const masterSecret = process.env.STRATEGY_VENUE_MASTER_SECRET;
  if (!masterSecret) throw new Error("STRATEGY_VENUE_MASTER_SECRET is required to enable strategy execution.");
  const keyring = createVenueKeyring({ masterSecret });
  stops.push(startStrategyWorker({
    service,
    client,
    keyring,
    intervalMs: Number(process.env.RISEX_STRATEGY_WORKER_INTERVAL_MS || 15_000),
    onError: onError("worker"),
  }));
  console.log("Strategy execution worker running.");
} else {
  console.log("Strategy execution worker disabled. No venue operations are enabled.");
}

if (stops.length === 0) {
  await pool.end();
} else {
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    for (const stop of stops) await stop();
    await pool.end();
    await flushBackendEvents();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

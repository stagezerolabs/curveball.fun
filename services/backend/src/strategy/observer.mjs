import { portfolioPosition } from "./venue/risex/portfolioPosition.mjs";

// Read-only RISEx account observer. It claims the account lease and records one observation
// from the venue portfolio. It never signs permits, submits orders, or moves funds.

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const ZERO = /^-?0+(?:\.0+)?$/;

function decimal(value, field) {
  if (typeof value !== "string" || !DECIMAL.test(value)) throw new Error(`Unverifiable position observation: ${field}.`);
  return value;
}
function optionalDecimal(value, field) {
  if (value === undefined) throw new Error(`Unverifiable position observation: ${field}.`);
  return value === null ? null : decimal(value, field);
}
function flag(value, field) {
  if (typeof value !== "boolean") throw new Error(`Unverifiable position observation: ${field}.`);
  return value;
}

/// Maps one venue portfolio row and its summary to the stored observation.
export function normalizePosition({ position, summary, account, marketId }) {
  if (!position || typeof position !== "object" || Array.isArray(position)) throw new Error("Unverifiable position observation: position.");
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) throw new Error("Unverifiable position observation: summary.");
  if (String(position.market_id) !== String(marketId)) throw new Error("Unverifiable position observation: market mismatch.");
  if (position.margin_mode !== 0 && position.margin_mode !== 1) throw new Error("Unverifiable position observation: margin mode.");
  const size = decimal(position.size, "size");
  return {
    account: String(account).toLowerCase(),
    marketId: String(marketId),
    marginMode: position.margin_mode === 1 ? "isolated" : "cross",
    // A live short can return side=0, so only the signed size identifies its direction.
    side: size.startsWith("-") && !ZERO.test(size) ? "short" : "long",
    size: ZERO.test(size) ? "0" : size,
    entryPrice: optionalDecimal(position.avg_entry_price, "avg_entry_price"),
    markPrice: optionalDecimal(position.mark_price, "mark_price"),
    liquidationPrice: optionalDecimal(position.liquidation_price, "liquidation_price"),
    margin: optionalDecimal(position.margin_balance ?? position.isolated_usdc_balance, "margin_balance"),
    effectiveLeverage: optionalDecimal(position.leverage, "leverage"),
    unsettledFunding: null,
    inIsolatedLiquidation: flag(position.in_isolated_liquidation, "in_isolated_liquidation"),
    inLiquidation: flag(summary.in_liquidation, "in_liquidation"),
  };
}

export function createStrategyObserver({ service, client, owner = `observer-${process.pid}`, ttlMs = 25_000, now = Date.now }) {
  if (!service || !client) throw new Error("Observer requires a strategy service and venue client.");
  if (typeof owner !== "string" || !owner || owner.length > 128) throw new Error("Invalid observer owner.");

  async function observe(strategy) {
    const { data: portfolio } = await client.portfolioDetails(strategy.account);
    const position = normalizePosition({
      position: portfolioPosition(portfolio, strategy),
      summary: portfolio.summary,
      account: strategy.account,
      marketId: strategy.marketId,
    });
    return service.observePosition({ strategyId: strategy.id, owner, position, observedAt: new Date(now()).toISOString() });
  }

  async function sweep({ onError = () => {} } = {}) {
    const strategies = await service.listObservable({ limit: 100 });
    let observed = 0;
    for (const strategy of strategies) {
      if (!(await service.claimLease({ strategyId: strategy.id, owner, ttlMs }))) continue;
      try {
        if (await observe(strategy)) observed++;
      } catch (error) {
        await service.markObservationFailure({ strategyId: strategy.id, owner });
        onError(error);
      } finally {
        await service.releaseLease({ strategyId: strategy.id, owner });
      }
    }
    return observed;
  }

  return Object.freeze({ sweep, observe });
}

/// Starts the periodic observer. Overlapping sweeps are skipped, never queued.
export function startStrategyObserver({ service, client, owner, ttlMs, intervalMs = 15_000, onError = () => {}, now }) {
  const observer = createStrategyObserver({ service, client, owner, ttlMs, now });
  let running = false;
  let stopped = false;
  async function run() {
    if (running || stopped) return;
    running = true;
    try { await observer.sweep({ onError }); }
    catch (error) { onError(error); }
    finally { running = false; }
  }
  const timer = setInterval(() => void run(), intervalMs);
  void run();
  return async () => { stopped = true; clearInterval(timer); };
}

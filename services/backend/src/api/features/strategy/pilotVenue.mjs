import { createRisexClient } from "../../../strategy/venue/risex/client.mjs";

const marketId = 1;
const sameAddress = (value, account) => typeof value === "string" && value.toLowerCase() === account;

export function createPilotVenueReader({ client = createRisexClient() } = {}) {
  return async function readPilotVenue(plan) {
    const account = plan.venueAccount;
    const [runtime, catalog, portfolio, positions, openOrders, balance, history] = await Promise.all([
      client.runtimeConfiguration(),
      client.markets(),
      client.portfolioDetails(account),
      client.positions(account, { limit: 50 }),
      client.openOrders(account, { limit: 50 }),
      client.balance(account, plan.collateral),
      client.orderHistory(account, { marketId }).catch(() => null),
    ]);
    if (!sameAddress(runtime.collateral, plan.collateral) || !sameAddress(portfolio.data.account, account) ||
        !sameAddress(openOrders.data.account, account)) throw new Error("RISEx account or collateral did not match the pilot.");
    const market = catalog.markets.find(row => row.market_id === String(marketId));
    if (!market || market.config?.name !== "BTC/USDC" || !sameAddress(market.config.quote, plan.collateral)) {
      throw new Error("The configured RISEx BTC market is unavailable.");
    }
    return {
      account,
      observedAt: new Date().toISOString(),
      maintenance: runtime.maintenance,
      contracts: runtime.contracts,
      collateralBalance: balance.data.balance,
      summary: portfolio.data.summary,
      position: portfolio.data.positions?.find(row => row.market_id === String(marketId)) ?? null,
      positions: positions.data.positions,
      positionsComplete: positions.data.has_next_page === false,
      orders: openOrders.data.orders,
      ordersComplete: openOrders.data.total_orders === String(openOrders.data.orders.length),
      orderHistory: history?.data.orders.slice(0, 15) ?? null,
      market,
    };
  };
}

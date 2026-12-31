import { randomUUID } from "node:crypto";
import { portfolioPosition } from "./venue/risex/portfolioPosition.mjs";

// Default-off RISEx strategy execution worker. It works one leased strategy at a time through the
// durable operation journal: approve -> persist pending intent -> reserve nonce -> submit once.
// Nothing is retried. An ambiguous submission stays unknown until reads prove the outcome.

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const ZERO = /^-?0+(?:\.0+)?$/;
const MAX_SIZE_STEPS = 0xffffffffn;
const MAX_PRICE_TICKS = 0xffffffn;
const TERMINAL_ORDER = new Set(["ORDER_STATUS_FILLED", "ORDER_STATUS_CANCELLED"]);

function decimal(value, field) {
  if (typeof value !== "string" || !DECIMAL.test(value)) throw new Error(`Invalid ${field}.`);
  return value;
}
function decimalsOf(value) {
  const dot = value.indexOf(".");
  return dot === -1 ? 0 : value.length - dot - 1;
}
function scaled(value, scale) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const digits = (whole + fraction.padEnd(scale, "0")).replace(/^0+(?=\d)/, "");
  const result = BigInt(digits || "0");
  return negative ? -result : result;
}
function clientOrderIdFor(operationId) {
  const hex = operationId.replaceAll("-", "").slice(0, 16);
  if (!/^[0-9a-f]{16}$/i.test(hex)) throw new Error("Invalid operation identifier.");
  return (BigInt(`0x${hex}`) % (1n << 64n)).toString();
}

/// Builds an IOC reduce-only limit order that closes the observed position within a bounded price.
/// Side: 1=Sell closes a long, 0=Buy closes a short. Order type 1=Limit, time-in-force 3=IOC.
export function buildCloseOrder({ market, position, operationId, slippageBps = 100 }) {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 1_000) throw new Error("Invalid slippage bound.");
  const config = market?.config;
  if (!config) throw new Error("Market configuration unavailable.");
  if (config.unlocked !== true || market.active !== true) throw new Error("Market is not tradable for a close.");
  const marketId = Number(market.market_id);
  if (!Number.isInteger(marketId) || marketId < 1 || marketId > 65_535) throw new Error("Invalid market ID.");
  const size = decimal(position.size, "position size");
  if (ZERO.test(size)) throw new Error("Nothing to close.");
  const stepSize = decimal(config.step_size, "step size");
  const stepPrice = decimal(config.step_price, "step price");
  const minSize = decimal(config.min_order_size, "minimum order size");
  const markPrice = decimal(position.mark_price, "mark price");
  const scale = Math.max(decimalsOf(size), decimalsOf(stepSize), decimalsOf(minSize), decimalsOf(stepPrice), decimalsOf(markPrice));
  const signedSize = scaled(size, scale);
  const absoluteSize = signedSize < 0n ? -signedSize : signedSize;
  if (absoluteSize === 0n) throw new Error("Nothing to close.");
  const step = scaled(stepSize, scale), minimum = scaled(minSize, scale), mark = scaled(markPrice, scale), tick = scaled(stepPrice, scale);
  if (step <= 0n || tick <= 0n || mark <= 0n) throw new Error("Market configuration unavailable.");
  const sizeSteps = absoluteSize / step;
  if (sizeSteps < 1n || sizeSteps > MAX_SIZE_STEPS || sizeSteps * step < minimum) throw new Error("Position is below the venue minimum order size.");
  const sell = signedSize > 0n;
  const bound = mark * BigInt(sell ? 10_000 - slippageBps : 10_000 + slippageBps);
  const tickBasis = tick * 10_000n;
  const priceTicks = sell ? (bound + tickBasis - 1n) / tickBasis : bound / tickBasis;
  if (priceTicks < 1n || priceTicks > MAX_PRICE_TICKS) throw new Error("Bounded price is outside the market tick range.");
  return Object.freeze({
    marketId,
    side: sell ? 1 : 0,
    orderType: 1,
    priceTicks: Number(priceTicks),
    sizeSteps: Number(sizeSteps),
    timeInForce: 3,
    postOnly: false,
    reduceOnly: true,
    clientOrderId: clientOrderIdFor(operationId),
  });
}

export function createStrategyWorker({ service, client, keyring, owner = `worker-${randomUUID()}`, ttlMs = 25_000, now = Date.now, slippageBps = 100, deadlineSec = 60, onError = () => {} }) {
  if (!service || !client || !keyring || typeof service.readSession !== "function" || typeof service.beginCloseSubmission !== "function") throw new Error("Worker requires strategy service, venue client and keyring.");
  if (typeof owner !== "string" || !owner || owner.length > 128) throw new Error("Invalid worker owner.");
  if (!Number.isInteger(deadlineSec) || deadlineSec < 5 || deadlineSec > 120) throw new Error("Invalid permit deadline.");

  async function ordersAreClear(account, marketId) {
    const { data } = await client.openOrders(account, { marketId: Number(marketId), limit: 1 });
    return typeof data.account === "string" && data.account.toLowerCase() === account &&
      data.market_id === marketId && data.total_orders === "0" && data.orders.length === 0;
  }

  async function submitClose(strategy, operation) {
    const runtime = await client.runtimeConfiguration();
    if (runtime.maintenance) return "venue_maintenance";
    const catalog = await client.markets();
    const market = catalog.markets.find((row) => String(row.market_id) === String(strategy.marketId));
    if (!market) return "market_unavailable";
    const { data: portfolio } = await client.portfolioDetails(strategy.account);
    const position = portfolioPosition(portfolio, strategy);
    if (position.margin_mode !== 1) return "position_not_isolated";
    if (position.in_isolated_liquidation !== false) return "isolated_liquidation";
    if (ZERO.test(position.size)) {
      await service.resolveOperation({ strategyId: strategy.id, operationId: operation.id, owner, outcome: "rejected", evidence: { reason: "nothing_to_close" } });
      return "flat";
    }
    const order = buildCloseOrder({ market, position, operationId: operation.id, slippageBps });
    const session = await service.readSession({ strategyId: strategy.id });
    if (!session?.envelope || !Number.isSafeInteger(session.expiresAt)) return "session_missing";
    const signer = keyring.tradingSigner({
      chainId: runtime.domain.chainId,
      token: strategy.token,
      envelope: session.envelope,
      expected: { verifyingContract: runtime.domain.verifyingContract, router: runtime.router },
      expiresAt: session.expiresAt,
      authorize: async (request) => request.message.account === strategy.account.toLowerCase() && request.message.target === runtime.router,
      now,
    });
    const observed = await client.nonceState(strategy.account);
    const deadline = Math.floor(now() / 1000) + deadlineSec;
    const preparation = await service.beginCloseSubmission({
      strategyId: strategy.id,
      operationId: operation.id,
      owner,
      order,
      deadlineSec: deadline,
      async checkOrders(accounts) {
        for (const account of accounts) {
          if (!await ordersAreClear(account, strategy.marketId)) return false;
        }
        return true;
      },
    });
    if (preparation !== "ready") return preparation;
    const nonce = await service.reserveTradingNonce({ strategyId: strategy.id, operationId: operation.id, owner, domain: runtime.domain, observed });
    const result = await client.placeOrder(order, { account: strategy.account, signer, runtime, nonce, deadlineSec: deadline });
    const evidence = { clientOrderId: order.clientOrderId, side: order.side, sizeSteps: order.sizeSteps, priceTicks: order.priceTicks, deadlineSec: deadline, httpStatus: result.httpStatus ?? null, requestId: result.requestId ?? null };
    if (result.outcome === "pending") {
      await service.resolveOperation({ strategyId: strategy.id, operationId: operation.id, owner, outcome: "submitted", evidence });
      return "submitted";
    }
    if (result.outcome === "unknown" || !result.code || result.code === "ALREADY_EXISTS") {
      await service.resolveOperation({ strategyId: strategy.id, operationId: operation.id, owner, outcome: "unknown", evidence: { ...evidence, reason: result.reason ?? "unknown" } });
      return "unknown";
    }
    await service.resolveOperation({ strategyId: strategy.id, operationId: operation.id, owner, outcome: "rejected", evidence: { ...evidence, code: result.code ?? null } });
    return "rejected";
  }

  async function reconcileClose(strategy, operation) {
    const clientOrderId = clientOrderIdFor(operation.id);
    const { data: { orders } } = await client.orderHistory(strategy.account, { marketId: Number(strategy.marketId) });
    const matches = orders.filter(order => order?.client_order_id === clientOrderId && typeof order.sender === "string" && order.sender.toLowerCase() === strategy.account && order.market_id === strategy.marketId);
    const match = matches[0];
    if (matches.length !== 1 || match.time_in_force !== "IOC" || match.reduce_only !== true ||
        !TERMINAL_ORDER.has(match.status) || !/^0x[\da-f]{64}$/i.test(match.tx_hash) ||
        typeof match.id !== "string" || !match.id || typeof match.block_number !== "string" || !/^[1-9]\d*$/.test(match.block_number)) return "awaiting_order_evidence";
    const { data: portfolio } = await client.portfolioDetails(strategy.account);
    const { size } = portfolioPosition(portfolio, strategy);
    if (!await ordersAreClear(strategy.account, strategy.marketId)) return "close_orders_not_clear";
    const flat = ZERO.test(size);
    await service.resolveOperation({
      strategyId: strategy.id,
      operationId: operation.id,
      owner,
      outcome: flat ? "confirmed" : "rejected",
      evidence: { clientOrderId, orderId: match.id, orderStatus: match.status, transactionHash: match.tx_hash, blockNumber: match.block_number, reconciledAt: new Date(now()).toISOString(), size, openOrders: 0 },
    });
    return flat ? "closed" : "close_incomplete";
  }

  async function processStrategy(strategy) {
    if (!strategy.custodyVerified) return "custody_unverified";
    const operation = await service.nextOperation({ strategyId: strategy.id, owner, actions: ["close"] });
    if (!operation) return "idle";
    if (operation.status === "queued") {
      await service.resolveOperation({ strategyId: strategy.id, operationId: operation.id, owner, outcome: "approved", evidence: { approvedBy: owner } });
      return "close_approved";
    }
    if (["pending", "submitted", "unknown"].includes(operation.status)) return reconcileClose(strategy, operation);
    return submitClose(strategy, operation);
  }

  async function runOnce() {
    const results = [];
    for (const strategy of await service.listObservable({ limit: 100 })) {
      if (!(await service.claimLease({ strategyId: strategy.id, owner, ttlMs }))) continue;
      try {
        results.push({ strategyId: strategy.id, result: await processStrategy(strategy) });
      } catch (error) {
        results.push({ strategyId: strategy.id, result: "error" });
        onError(error);
      } finally {
        await service.releaseLease({ strategyId: strategy.id, owner });
      }
    }
    return results;
  }

  return Object.freeze({ runOnce, processStrategy });
}

/// Starts the periodic worker. Overlapping ticks are skipped; a tick never outlives its lease.
export function startStrategyWorker({ intervalMs = 15_000, ...options }) {
  const worker = createStrategyWorker(options);
  let running = false;
  let stopped = false;
  async function tick() {
    if (running || stopped) return;
    running = true;
    try { await worker.runOnce(); }
    catch (error) { options.onError?.(error); }
    finally { running = false; }
  }
  const timer = setInterval(() => void tick(), intervalMs);
  return async () => { stopped = true; clearInterval(timer); };
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const STRATEGY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["pause", "resume", "close", "restart"]);

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

export function createStrategyLifecycleController({ service, requireWallet, readJson, send, limitWrite = () => {} }) {
  return async function handleStrategyLifecycle(request, response, url) {
    const market = url.pathname.match(/^\/v1\/markets\/(0x[0-9a-fA-F]+)\/strategy$/);
    if (market && request.method === "GET") {
      if (!ADDRESS.test(market[1]) || /^0x0{40}$/i.test(market[1])) invalid("Invalid token address.");
      const requested = url.searchParams.get("environment");
      if (requested !== null && requested !== "mainnet") invalid("RISEx strategies are mainnet-only.");
      const strategy = await service.getByToken({ token: market[1].toLowerCase(), environment: "mainnet" });
      return send(request, response, 200, { strategy });
    }
    if (url.pathname === "/v1/strategy/creator" && request.method === "GET") {
      const creator = await requireWallet(request, false);
      return send(request, response, 200, { strategies: await service.listByCreator(creator) });
    }
    const operation = url.pathname.match(/^\/v1\/strategy\/([^/]+)\/requests$/);
    if (operation && request.method === "POST") {
      const creator = await requireWallet(request);
      limitWrite(request, creator);
      if (!STRATEGY_ID.test(operation[1])) invalid("Invalid strategy identifier.");
      const body = await readJson(request);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "action" && key !== "idempotencyKey")) invalid("Only an action and idempotency key are accepted.");
      if (!ACTIONS.has(body.action)) invalid("Invalid strategy action.");
      if (typeof body.idempotencyKey !== "string" || !/^[a-zA-Z0-9_-]{16,128}$/.test(body.idempotencyKey)) invalid("Use a unique idempotency key of 16–128 letters, digits, underscores, or hyphens.");
      const result = await service.requestAction({ strategyId: operation[1].toLowerCase(), creator, action: body.action, idempotencyKey: body.idempotencyKey });
      return send(request, response, 202, result);
    }
    return false;
  };
}

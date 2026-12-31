import { randomUUID } from "node:crypto";
import { parseOracleMessage, newerOracle, validSubscription } from "./oracle.mjs";
import { risexEnvironment } from "./environment.mjs";

export function startRisexCollector({ environment, marketIds, catalog, persistence, WebSocketImpl = WebSocket, onError = () => {}, now = () => new Date(), tickMs = 5000 }) {
  const ownerId = randomUUID();
  const venue = risexEnvironment(environment);
  const state = { connectionState: "connecting", connectedAt: null, lastMessageAt: null, lastOracleAt: null, reconnectCount: 0, lastError: null };
  const buffer = new Map();
  const committed = new Map();
  const inFlight = new Map();
  let subscribedIds = [];
  let stopped = false;
  let socket;
  let subscribed = false;
  let lastConnect = 0;
  let reconnectAt = 0;
  let failures = 0;
  let lastRefresh = 0;
  let running;

  function disconnect(reason) {
    state.connectionState = "disconnected";
    state.lastError = reason;
    subscribed = false;
    buffer.clear();
    if (socket) {
      const old = socket;
      socket = null;
      old.close();
    }
    reconnectAt = now().getTime() + Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5));
  }
  function connect() {
    if (lastConnect) state.reconnectCount++;
    lastConnect = now().getTime();
    state.connectionState = "connecting";
    const current = new WebSocketImpl(venue.websocket);
    socket = current;
    current.onopen = () => {
      if (socket !== current || stopped) return;
      current.send(JSON.stringify({ method: "subscribe", params: { channel: "oracle", market_ids: subscribedIds.map(Number) } }));
    };
    current.onmessage = (event) => {
      if (stopped || socket !== current) return;
      try {
        if (typeof event.data !== "string" || event.data.length > 256 * 1024) throw new Error("Invalid frame");
        const message = JSON.parse(event.data);
        state.lastMessageAt = now();
        if (message.type === "subscribed" && message.channel === "oracle") {
          if (!validSubscription(message, subscribedIds)) { disconnect("Oracle subscription rejected"); return; }
          subscribed = true;
          failures = 0;
          state.connectionState = "connected";
          state.connectedAt = now();
          state.lastError = null;
          return;
        }
        if (!subscribed || message.channel !== "oracle" || message.type !== "update") return;
        const prices = parseOracleMessage(message, subscribedIds, now());
        for (const price of prices) {
          const key = `${price.marketId}:${price.type}`;
          const previous = buffer.get(key) ?? inFlight.get(key) ?? committed.get(key);
          if (previous && (!newerOracle(price, previous) || price.sourceAt < previous.sourceAt)) {
            state.lastError = "Out-of-order oracle update ignored";
            continue;
          }
          buffer.set(key, price);
          if (!state.lastOracleAt || price.sourceAt > state.lastOracleAt) state.lastOracleAt = price.sourceAt;
        }
      } catch {
        disconnect("Invalid oracle update");
      }
    };
    current.onerror = () => { if (socket === current) disconnect("Oracle connection failed"); };
    current.onclose = () => { if (socket === current && !stopped) { disconnect("Oracle disconnected"); } };
  }
  async function tick() {
    if (stopped) return;
    const lease = await persistence.heartbeat(ownerId, state);
    if (!lease) {
      if (socket) disconnect("Collector active in another process");
      buffer.clear();
      return;
    }
    const time = now().getTime();
    if (!lastRefresh || time - lastRefresh >= 60_000) {
      await catalog.refresh();
      await persistence.prune();
      const latest = await catalog.read();
      const ids = marketIds.filter((id) => latest.markets.some((market) => market.id === id && market.active && market.unlocked && !market.postOnly && !market.reduceOnly));
      if (ids.join(",") !== subscribedIds.join(",")) {
        subscribedIds = ids;
        if (socket) disconnect("Market subscription changed");
      }
      lastRefresh = time;
    }
    if (stopped) return;
    const prices = [...buffer.values()];
    buffer.clear();
    for (const price of prices) inFlight.set(`${price.marketId}:${price.type}`, price);
    try {
      if (!await persistence.write(ownerId, prices)) { disconnect("Collector lease expired"); return; }
      for (const [key, price] of inFlight) committed.set(key, price);
    } finally {
      inFlight.clear();
    }
    if (stopped) return;
    if (!subscribedIds.length) { state.connectionState = "disconnected"; state.lastError = "No eligible markets in the allowlist"; return; }
    if (!socket && time >= reconnectAt) connect();
    else if (socket && !subscribed && time - lastConnect > 15_000) disconnect("Oracle subscription timed out");
    else if (socket && subscribed) {
      if (time - new Date(state.lastMessageAt).getTime() > 60_000) { disconnect("Oracle heartbeat timed out"); return; }
      if (time - new Date(state.lastOracleAt ?? state.connectedAt).getTime() > 60_000) {
        lastRefresh = 0;
        disconnect("Oracle data stale; resubscribing");
        return;
      }
      socket.send(JSON.stringify({ method: "ping" }));
    }
  }
  function scheduleTick() {
    if (stopped || running) return;
    running = tick().catch((error) => {
      disconnect("Collector storage unavailable");
      onError(error);
    }).finally(() => { running = null; });
  }
  const timer = setInterval(scheduleTick, tickMs);
  timer.unref?.();
  scheduleTick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    if (socket) { const old = socket; socket = null; old.close(); }
    if (running) await running;
    buffer.clear();
    await persistence.release(ownerId);
  };
}

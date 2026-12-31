export const RISEX_ENVIRONMENTS = Object.freeze({
  mainnet: { chainId: 4153, rest: "https://api.rise.trade", websocket: "wss://ws.rise.trade/ws" },
});
export const DEFAULT_MARKET_IDS = ["1", "2", "4", "5", "8", "23", "54"];
export const PRICE_FRESH_MS = 30_000;
export function risexEnvironment(name = "mainnet") {
  if (!Object.hasOwn(RISEX_ENVIRONMENTS, name)) throw Object.assign(new Error("RISEx is mainnet-only."), { status: 400 });
  return RISEX_ENVIRONMENTS[name];
}
export function collectorConfiguration(env = process.env) {
  const ids = (env.RISEX_MARKET_IDS || DEFAULT_MARKET_IDS.join(",")).split(",").map((value) => value.trim());
  if (!ids.length || ids.length > 20 || ids.some((id) => !/^[1-9]\d{0,7}$/.test(id))) throw new Error("Invalid RISEx market allowlist.");
  const retentionDays = Number(env.RISEX_RETENTION_DAYS || 7);
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 30) throw new Error("RISEx retention must be 1–30 days.");
  return { enabled: env.RISEX_COLLECTOR_ENABLED === "1", environments: ["mainnet"], marketIds: [...new Set(ids)], retentionDays };
}

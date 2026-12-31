import { formatUnits } from "viem";

export function parseOracleMessage(message, marketIds, receivedAt = new Date()) {
  if (!message || message.channel !== "oracle" || message.type !== "update") return [];
  const data = message.data;
  if (!Number.isSafeInteger(data?.timestamp) || data.timestamp <= 0 || data.timestamp * 1000 > receivedAt.getTime() + 10_000 || !Number.isSafeInteger(message.block_number) || message.block_number < 0 || !/^0x[a-fA-F0-9]{64}$/.test(message.tx_hash) || !/^\d{1,30}$/.test(message.worker_timestamp)) throw new Error("Invalid oracle provenance");
  if (!data.prices || Array.isArray(data.prices) || typeof data.prices !== "object" || Object.keys(data.prices).length > 500) throw new Error("Invalid oracle prices");
  const allowed = new Set(marketIds);
  const result = [];
  for (const [marketId, prices] of Object.entries(data.prices)) {
    if (!allowed.has(marketId)) continue;
    for (const type of ["mark", "index"]) {
      const raw = prices?.[`${type}_price`];
      if (raw === undefined) continue;
      if (typeof raw !== "string" || !/^\d{1,58}$/.test(raw) || BigInt(raw) <= 0n) throw new Error("Invalid oracle price");
      result.push({ marketId, type, price: formatUnits(BigInt(raw), 18), sourceAt: new Date(data.timestamp * 1000), receivedAt, blockNumber: String(message.block_number), workerTimestamp: message.worker_timestamp, transactionHash: message.tx_hash });
    }
  }
  return result;
}

export function newerOracle(a, b) {
  return !b || BigInt(a.blockNumber) > BigInt(b.blockNumber) || BigInt(a.blockNumber) === BigInt(b.blockNumber) && BigInt(a.workerTimestamp) > BigInt(b.workerTimestamp);
}

export function validSubscription(message, ids) {
  return message.channel === "oracle" && message.type === "subscribed" && message.status === "success" && Array.isArray(message.data?.market_ids) && message.data.market_ids.length === ids.length && ids.every((id) => message.data.market_ids.includes(Number(id)));
}

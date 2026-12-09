// Pure shaping of GET /v1/leaderboards/:category. Only snapshots of the current methodology
// are served; there is no provisional ranking fallback.
import { LEADERBOARD_RULES_V3, publicRules } from "../../../analytics/leaderboardRules.mjs";
import { floorDiv } from "../../../analytics/rankingScore.mjs";

export const LEADERBOARD_METHODOLOGY = LEADERBOARD_RULES_V3.methodologyVersion;

const LABELS = {
  consistent: "Track record",
  new: "Emerging",
  trending: "Trending",
  followers: "Most followed",
};

// Watching rows are unranked activity, so only these fields ever leave the API.
const WATCHING_FIELDS = [
  "address",
  "qualifyingTradeCount",
  "marketCount",
  "activeDayCount",
  "requirementsMet",
  "requirementsTotal",
  "lastTradeAt",
];

export function publishedSnapshotQuery(chainId, category, rules = LEADERBOARD_RULES_V3) {
  return {
    text: `SELECT id,period,methodology_version,as_of_block,as_of_time,calculated_at,published_at,status,details
      FROM leaderboard_snapshots
      WHERE chain_id=$1 AND category=$2 AND methodology_version=$3 AND published_at IS NOT NULL
      ORDER BY as_of_block DESC,published_at DESC LIMIT 1`,
    values: [chainId, category, rules.methodologyVersion],
  };
}

export function publishedRowsQuery(chainId, snapshotId, category = "consistent") {
  const order = `CASE WHEN $3='followers' THEN NULL ELSE (lr.metrics->>'returnBps')::numeric END DESC NULLS LAST,lr.rank`;
  return {
    text: `SELECT lr.address,ROW_NUMBER() OVER (ORDER BY ${order}) AS rank,lr.metrics AS published_metrics,
        (SELECT COUNT(*) FROM follows f WHERE f.chain_id=$1 AND f.followed_address=lr.address) AS follower_count
      FROM leaderboard_rows lr
      WHERE lr.snapshot_id=$2 AND lr.eligible=true AND EXISTS (
        WITH transfer_balances AS (
          SELECT token_address,
            SUM(CASE WHEN to_address=lr.address THEN amount ELSE 0 END)-
            SUM(CASE WHEN from_address=lr.address THEN amount ELSE 0 END) AS balance
          FROM asset_transfers
          WHERE chain_id=$1 AND orphaned=false AND (to_address=lr.address OR from_address=lr.address)
          GROUP BY token_address
        ), position_tokens AS (
          SELECT token_address FROM curve_positions WHERE chain_id=$1 AND trader_address=lr.address
          UNION SELECT token_address FROM transfer_balances
        )
        SELECT 1 FROM position_tokens pt
        JOIN markets m ON m.chain_id=$1 AND m.token_address=pt.token_address AND m.orphaned=false
        LEFT JOIN transfer_balances tb ON tb.token_address=pt.token_address
        LEFT JOIN curve_positions cp ON cp.chain_id=$1 AND cp.trader_address=lr.address AND cp.token_address=pt.token_address
        WHERE COALESCE(tb.balance,cp.known_basis_token_balance,0)>0
      ) ORDER BY ${order} LIMIT 100`,
    values: [chainId, snapshotId, category],
  };
}

function realizedReturnPct(metrics) {
  const cost = BigInt(metrics.realizedCostWei || 0);
  if (cost <= 0n) return null;
  const bps = floorDiv(BigInt(metrics.realizedPnlWei || 0) * 10000n, cost);
  return Number(bps) / 100;
}

function rankedItem(row, snapshot, graph) {
  const metrics = row.published_metrics || {};
  return {
    address: row.address,
    rank: Number(row.rank),
    asOfBlock: String(snapshot.as_of_block),
    publishedAt: snapshot.published_at,
    methodologyVersion: snapshot.methodology_version,
    publishedMetrics: metrics,
    followers: Number(row.follower_count || 0),
    isFollowed: graph.followed.has(row.address),
    confidence: metrics.confidence || "new",
    stats: {
      tradeCount: Number(metrics.tradeCount || 0),
      qualifyingTradeCount: Number(metrics.qualifyingTradeCount || 0),
      realizedPnlWei: String(metrics.realizedPnlWei || 0),
      realizedCostWei: String(metrics.realizedCostWei || 0),
      realizedReturnPct: realizedReturnPct(metrics),
      marketsTraded: Number(metrics.marketCount || 0),
      firstTrade: metrics.firstTradeAt || null,
      lastTrade: metrics.lastTradeAt || null,
    },
  };
}

export function shapeLeaderboardResponse({
  category,
  snapshot,
  rows,
  graph,
  limit,
  now = new Date(),
  rules: profile = LEADERBOARD_RULES_V3,
}) {
  const base = {
    category,
    label: LABELS[category],
    methodologyVersion: profile.methodologyVersion,
    preview: profile.preview === true,
  };
  if (!snapshot) {
    return {
      ...base,
      status: "pending",
      asOfBlock: null,
      asOfTime: null,
      publishedAt: null,
      stale: false,
      paused: false,
      ageMinutes: null,
      rules: publicRules(category, profile),
      items: [],
      watching: [],
      progress: [],
    };
  }
  const details = snapshot.details || {};
  const publishedAt = new Date(snapshot.published_at);
  const ageMinutes = Math.max(0, Math.floor((now.getTime() - publishedAt.getTime()) / 60_000));
  const visible = (address) => !graph.blocked.has(address);
  const items =
    snapshot.status === "ranked"
      ? rows
          .filter((row) => visible(row.address))
          .slice(0, limit)
          .map((row) => rankedItem(row, snapshot, graph))
      : [];
  const watching = (details.watching || [])
    .filter((row) => visible(row.address))
    .slice(0, limit)
    .map((row) => ({
      ...Object.fromEntries(WATCHING_FIELDS.map((key) => [key, row[key] ?? null])),
      rank: null,
      provisional: true,
    }));
  return {
    ...base,
    status: snapshot.status || "ranked",
    period: snapshot.period,
    asOfBlock: String(snapshot.as_of_block),
    asOfTime: snapshot.as_of_time,
    calculatedAt: snapshot.calculated_at,
    publishedAt: snapshot.published_at,
    stale: ageMinutes >= profile.apiStaleMinutes,
    paused: ageMinutes >= profile.apiPausedMinutes,
    ageMinutes,
    rules: details.rules || publicRules(category, profile),
    items,
    watching,
    progress: details.progress || [],
  };
}

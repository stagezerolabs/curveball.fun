import { pool } from "../../../platform/db.mjs";
import { config } from "../../../platform/config.mjs";
import { loadProtocolAnalytics, loadProtocolBuybacks } from "../../../analytics/protocolAnalytics.mjs";
import { decodeCursor, encodeCursor } from "../../transport/params.mjs";

let analyticsSnapshot;
let analyticsExpiresAt = 0;
let analyticsRequest;

export async function protocolAnalytics() {
  if (analyticsSnapshot && Date.now() < analyticsExpiresAt)
    return analyticsSnapshot;
  if (!analyticsRequest) {
    analyticsRequest = loadProtocolAnalytics(pool, config)
      .then((snapshot) => {
        analyticsSnapshot = snapshot;
        analyticsExpiresAt = Date.now() + 15_000;
        return snapshot;
      })
      .finally(() => {
        analyticsRequest = null;
      });
  }
  return analyticsRequest;
}

export async function protocolBuybacks(url) {
  const rawCursor = url.searchParams.get("cursor");
  const cursor = decodeCursor(rawCursor);
  if (rawCursor && (
    typeof cursor?.block !== "string" || !/^\d{1,78}$/.test(cursor.block) ||
    typeof cursor.id !== "string" || !cursor.id || cursor.id.length > 256
  )) {
    throw Object.assign(new Error("The pagination cursor is invalid."), { status: 400 });
  }
  const result = await loadProtocolBuybacks(pool, config, cursor);
  return { items: result.items, nextCursor: result.next ? encodeCursor(result.next) : null };
}

export async function protocolStats() {
  const result = await pool.query(
    `WITH weth_trades AS (
      SELECT t.* FROM trades t JOIN markets m USING (chain_id,token_address)
      WHERE t.chain_id=$1 AND m.launchpad_address=$2 AND t.orphaned=false AND m.orphaned=false
    )
    SELECT
      COUNT(*) FILTER (WHERE orphaned=false) AS markets,
      COUNT(*) FILTER (WHERE orphaned=false AND graduated=true) AS graduated,
      COALESCE((SELECT SUM(gross_curve_quote) FROM weth_trades),0) AS gross_quote_volume,
      COALESCE((SELECT SUM(net_trader_quote) FROM weth_trades),0) AS wallet_cash_turnover,
      (SELECT COUNT(DISTINCT trader_address) FROM weth_trades t WHERE NOT EXISTS (
        SELECT 1 FROM protocol_accounts pa WHERE pa.chain_id=t.chain_id AND pa.address=t.trader_address AND pa.is_user_attributable=false
      )) AS traders,
      COALESCE((SELECT SUM((pf.metadata->>'creatorAmount')::numeric) FROM protocol_flows pf WHERE pf.chain_id=$1 AND pf.orphaned=false
        AND pf.category='fee_accrued' AND pf.asset_address='0x4200000000000000000000000000000000000006'),0) AS creator_fees_earned,
      COALESCE((SELECT SUM(amount) FROM protocol_flows pf WHERE pf.chain_id=$1 AND pf.orphaned=false
        AND pf.category='fee_claimed' AND pf.asset_address='0x4200000000000000000000000000000000000006'
        AND EXISTS (SELECT 1 FROM markets cm WHERE cm.chain_id=pf.chain_id AND cm.orphaned=false AND cm.creator_address=pf.to_address)),0) AS creator_fees_claimed,
      COALESCE((SELECT SUM(quote_spent) FROM buyback_executions WHERE chain_id=$1 AND orphaned=false),0) AS buyback_quote_spent,
      COALESCE((SELECT SUM(amount) FROM protocol_flows pf WHERE pf.chain_id=$1 AND pf.orphaned=false AND pf.category='pool_fee'
        AND pf.asset_address='0x4200000000000000000000000000000000000006'),0) AS pool_quote_fees
    FROM markets WHERE chain_id=$1 AND launchpad_address=$2`,
    [config.chainId, config.launchpadAddress.toLowerCase()],
  );
  const row = result.rows[0];
  return {
    markets: Number(row.markets || 0),
    graduated: Number(row.graduated || 0),
    grossQuoteVolume: String(row.gross_quote_volume || 0),
    walletCashTurnover: String(row.wallet_cash_turnover || 0),
    traders: Number(row.traders || 0),
    creatorFeesEarned: String(row.creator_fees_earned || 0),
    creatorFeesClaimed: String(row.creator_fees_claimed || 0),
    buybackQuoteSpent: String(row.buyback_quote_spent || 0),
    poolQuoteFees: String(row.pool_quote_fees || 0),
  };
}

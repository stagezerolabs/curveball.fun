export async function loadProtocolAnalytics(db, { chainId, deployments }) {
  const result = await db.query(
    `
    WITH deployments AS (
      SELECT * FROM unnest($2::text[], $3::text[], $4::text[])
        AS d(launchpad_address, quote_kind, quote_token)
    ), launches AS MATERIALIZED (
      SELECT m.*, d.quote_kind, d.quote_token
      FROM markets m JOIN deployments d USING (launchpad_address)
      WHERE m.chain_id=$1 AND m.orphaned=false
    ), activity AS MATERIALIZED (
      SELECT t.token_address,t.block_timestamp,t.is_buy,t.gross_curve_quote AS volume,'curve' AS venue,m.quote_kind
      FROM trades t JOIN launches m USING (token_address,chain_id)
      WHERE t.orphaned=false
      UNION ALL
      SELECT s.token_address,s.block_timestamp,s.is_buy,s.quote_amount,'pool',m.quote_kind
      FROM venue_swaps s JOIN launches m USING (token_address,chain_id)
      WHERE s.orphaned=false
    ), token_totals AS (
      SELECT token_address,SUM(volume) AS volume,COUNT(*) AS trades,
        SUM(volume) FILTER (WHERE block_timestamp>now()-interval '24 hours') AS volume_24h
      FROM activity GROUP BY token_address
    ), creator_fees AS (
      SELECT m.quote_kind,SUM((pf.metadata->>'creatorAmount')::numeric) AS amount
      FROM protocol_flows pf JOIN launches m ON m.chain_id=pf.chain_id AND m.token_address=pf.market_token_address
      WHERE pf.orphaned=false AND pf.category='fee_accrued' AND pf.asset_address=m.quote_token
      GROUP BY m.quote_kind
    ), daily AS (
      SELECT date_trunc('day',block_timestamp AT TIME ZONE 'UTC') AS day,
        SUM(volume) FILTER (WHERE quote_kind='weth') AS volume_wei,
        SUM(volume) FILTER (WHERE quote_kind='usdc') AS volume_usdc,COUNT(*) AS trades,0::bigint AS launches
      FROM activity GROUP BY 1
      UNION ALL
      SELECT date_trunc('day',launched_at AT TIME ZONE 'UTC'),0,0,0,COUNT(*) FROM launches GROUP BY 1
    )
    SELECT json_build_object(
      'asOf',now(),
      'indexedAt',(SELECT MIN(updated_at) FROM chain_cursors WHERE chain_id=$1),
      'includesUsdc',EXISTS (SELECT 1 FROM deployments WHERE quote_kind='usdc'),
      'totals',(SELECT json_build_object(
        'tokens',(SELECT COUNT(*) FROM launches),
        'graduated',(SELECT COUNT(*) FROM launches WHERE graduated),
        'creators',(SELECT COUNT(DISTINCT creator_address) FROM launches),
        'volumeWei',COALESCE(SUM(volume) FILTER (WHERE quote_kind='weth'),0)::text,
        'curveVolumeWei',COALESCE(SUM(volume) FILTER (WHERE quote_kind='weth' AND venue='curve'),0)::text,
        'poolVolumeWei',COALESCE(SUM(volume) FILTER (WHERE quote_kind='weth' AND venue='pool'),0)::text,
        'volume24hWei',COALESCE(SUM(volume) FILTER (WHERE quote_kind='weth' AND block_timestamp>now()-interval '24 hours'),0)::text,
        'previousVolume24hWei',COALESCE(SUM(volume) FILTER (WHERE quote_kind='weth' AND block_timestamp>now()-interval '48 hours' AND block_timestamp<=now()-interval '24 hours'),0)::text,
        'volumeUsdcMicros',COALESCE(SUM(volume) FILTER (WHERE quote_kind='usdc'),0)::text,
        'curveVolumeUsdcMicros',COALESCE(SUM(volume) FILTER (WHERE quote_kind='usdc' AND venue='curve'),0)::text,
        'poolVolumeUsdcMicros',COALESCE(SUM(volume) FILTER (WHERE quote_kind='usdc' AND venue='pool'),0)::text,
        'volume24hUsdcMicros',COALESCE(SUM(volume) FILTER (WHERE quote_kind='usdc' AND block_timestamp>now()-interval '24 hours'),0)::text,
        'previousVolume24hUsdcMicros',COALESCE(SUM(volume) FILTER (WHERE quote_kind='usdc' AND block_timestamp>now()-interval '48 hours' AND block_timestamp<=now()-interval '24 hours'),0)::text,
        'trades',COUNT(*),
        'trades24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours'),
        'buys24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours' AND is_buy),
        'sells24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours' AND NOT is_buy),
        'activeTokens24h',COUNT(DISTINCT token_address) FILTER (WHERE block_timestamp>now()-interval '24 hours'),
        'launches24h',(SELECT COUNT(*) FROM launches WHERE launched_at>now()-interval '24 hours'),
        'creatorFeesWei',COALESCE((SELECT amount FROM creator_fees WHERE quote_kind='weth'),0)::text,
        'creatorFeesUsdcMicros',COALESCE((SELECT amount FROM creator_fees WHERE quote_kind='usdc'),0)::text
      ) FROM activity),
      'daily',COALESCE((SELECT json_agg(d ORDER BY d.day) FROM (
        SELECT to_char(day,'YYYY-MM-DD') AS day,COALESCE(SUM(volume_wei),0)::text AS "volumeWei",
          COALESCE(SUM(volume_usdc),0)::text AS "volumeUsdcMicros",
          SUM(trades)::integer AS trades,SUM(launches)::integer AS launches
        FROM daily GROUP BY day
      ) d),'[]'::json),
      'tokens',COALESCE((SELECT json_agg(t ORDER BY t."volumeWei"::numeric DESC,t.address) FROM (
        SELECT m.token_address AS address,m.name,m.symbol,m.slug,m.launched_at AS "createdAt",
          m.state,m.graduated,COALESCE(a.metadata->>'imageUrl',null) AS "imageUrl",
          CASE m.quote_kind WHEN 'usdc' THEN 'USDC.e' ELSE 'WETH' END AS "quoteSymbol",
          COALESCE(CASE WHEN m.quote_kind='weth' THEN tt.volume END,0)::text AS "volumeWei",
          COALESCE(CASE WHEN m.quote_kind='weth' THEN tt.volume_24h END,0)::text AS "volume24hWei",
          COALESCE(CASE WHEN m.quote_kind='usdc' THEN tt.volume END,0)::text AS "volumeUsdcMicros",
          COALESCE(CASE WHEN m.quote_kind='usdc' THEN tt.volume_24h END,0)::text AS "volume24hUsdcMicros",
          COALESCE(tt.trades,0)::integer AS trades,
          CASE WHEN ms.latest_trade_at>now()-interval '24 hours' THEN ms.change_24h_bps ELSE NULL END AS "change24hBps"
        FROM launches m LEFT JOIN token_totals tt USING (token_address)
        LEFT JOIN market_stats ms USING (chain_id,token_address)
        LEFT JOIN assets a ON a.chain_id=m.chain_id AND a.address=m.token_address
      ) t),'[]'::json)
    ) AS analytics`,
    [
      chainId,
      deployments.map((deployment) => deployment.address.toLowerCase()),
      deployments.map((deployment) => deployment.kind),
      deployments.map((deployment) => deployment.quoteToken.toLowerCase()),
    ],
  );
  return result.rows[0].analytics;
}

export async function loadProtocolBuybacks(db, { chainId, launchpadAddress }, cursor) {
  const pageSize = 3;
  const { rows } = await db.query(
    `SELECT b.logical_id,b.quote_spent,b.tokens_bought,b.transaction_hash,b.block_number
     FROM buyback_executions b JOIN markets m USING (chain_id,token_address)
     WHERE b.chain_id=$1 AND m.launchpad_address=$2 AND NOT b.orphaned AND NOT m.orphaned
       AND ($3::numeric IS NULL OR (b.block_number,b.logical_id)<($3::numeric,$4::text))
     ORDER BY b.block_number DESC,b.logical_id DESC LIMIT $5`,
    [chainId, launchpadAddress.toLowerCase(), cursor?.block ?? null, cursor?.id ?? null, pageSize + 1],
  );
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.logical_id,
      transactionHash: row.transaction_hash,
      spentWethWei: row.quote_spent,
      burnedCurveWei: row.tokens_bought,
    })),
    next: rows.length > pageSize ? { block: last.block_number, id: last.logical_id } : null,
  };
}

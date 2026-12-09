export async function loadProtocolAnalytics(db, { chainId, launchpadAddress }) {
  const result = await db.query(
    `
    WITH launches AS MATERIALIZED (
      SELECT * FROM markets WHERE chain_id=$1 AND launchpad_address=$2 AND orphaned=false
    ), activity AS MATERIALIZED (
      SELECT t.token_address,t.block_timestamp,t.is_buy,t.gross_curve_quote AS volume,'curve' AS venue
      FROM trades t JOIN launches m USING (token_address,chain_id)
      WHERE t.orphaned=false
      UNION ALL
      SELECT s.token_address,s.block_timestamp,s.is_buy,s.quote_amount,'pool'
      FROM venue_swaps s JOIN launches m USING (token_address,chain_id)
      WHERE s.orphaned=false
    ), token_totals AS (
      SELECT token_address,SUM(volume) AS volume,COUNT(*) AS trades,
        SUM(volume) FILTER (WHERE block_timestamp>now()-interval '24 hours') AS volume_24h
      FROM activity GROUP BY token_address
    ), daily AS (
      SELECT date_trunc('day',block_timestamp AT TIME ZONE 'UTC') AS day,
        SUM(volume) AS volume,COUNT(*) AS trades,0::bigint AS launches
      FROM activity GROUP BY 1
      UNION ALL
      SELECT date_trunc('day',launched_at AT TIME ZONE 'UTC'),0,0,COUNT(*) FROM launches GROUP BY 1
    )
    SELECT json_build_object(
      'asOf',now(),
      'indexedAt',(SELECT MIN(updated_at) FROM chain_cursors WHERE chain_id=$1),
      'totals',(SELECT json_build_object(
        'tokens',(SELECT COUNT(*) FROM launches),
        'graduated',(SELECT COUNT(*) FROM launches WHERE graduated),
        'creators',(SELECT COUNT(DISTINCT creator_address) FROM launches),
        'volumeWei',COALESCE(SUM(volume),0)::text,
        'curveVolumeWei',COALESCE(SUM(volume) FILTER (WHERE venue='curve'),0)::text,
        'poolVolumeWei',COALESCE(SUM(volume) FILTER (WHERE venue='pool'),0)::text,
        'volume24hWei',COALESCE(SUM(volume) FILTER (WHERE block_timestamp>now()-interval '24 hours'),0)::text,
        'previousVolume24hWei',COALESCE(SUM(volume) FILTER (WHERE block_timestamp>now()-interval '48 hours' AND block_timestamp<=now()-interval '24 hours'),0)::text,
        'trades',COUNT(*),
        'trades24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours'),
        'buys24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours' AND is_buy),
        'sells24h',COUNT(*) FILTER (WHERE block_timestamp>now()-interval '24 hours' AND NOT is_buy),
        'activeTokens24h',COUNT(DISTINCT token_address) FILTER (WHERE block_timestamp>now()-interval '24 hours'),
        'launches24h',(SELECT COUNT(*) FROM launches WHERE launched_at>now()-interval '24 hours'),
        'creatorFeesWei',(SELECT COALESCE(SUM((pf.metadata->>'creatorAmount')::numeric),0)::text
          FROM protocol_flows pf JOIN launches m ON m.chain_id=pf.chain_id AND m.token_address=pf.market_token_address
          WHERE pf.orphaned=false AND pf.category='fee_accrued'
            AND pf.asset_address=(SELECT address FROM protocol_accounts WHERE chain_id=$1 AND role='quote' LIMIT 1))
      ) FROM activity),
      'daily',COALESCE((SELECT json_agg(d ORDER BY d.day) FROM (
        SELECT to_char(day,'YYYY-MM-DD') AS day,SUM(volume)::text AS "volumeWei",
          SUM(trades)::integer AS trades,SUM(launches)::integer AS launches
        FROM daily GROUP BY day
      ) d),'[]'::json),
      'tokens',COALESCE((SELECT json_agg(t ORDER BY t."volumeWei"::numeric DESC,t.address) FROM (
        SELECT m.token_address AS address,m.name,m.symbol,m.slug,m.launched_at AS "createdAt",
          m.state,m.graduated,COALESCE(a.metadata->>'imageUrl',null) AS "imageUrl",
          COALESCE(tt.volume,0)::text AS "volumeWei",COALESCE(tt.volume_24h,0)::text AS "volume24hWei",
          COALESCE(tt.trades,0)::integer AS trades,
          CASE WHEN ms.latest_trade_at>now()-interval '24 hours' THEN ms.change_24h_bps ELSE NULL END AS "change24hBps"
        FROM launches m LEFT JOIN token_totals tt USING (token_address)
        LEFT JOIN market_stats ms USING (chain_id,token_address)
        LEFT JOIN assets a ON a.chain_id=m.chain_id AND a.address=m.token_address
      ) t),'[]'::json)
    ) AS analytics`,
    [chainId, launchpadAddress.toLowerCase()],
  );
  return result.rows[0].analytics;
}

import { createPublicClient, http } from "viem";
import { createMarketValuator } from "./currentValuation.mjs";
import { pool } from "../../../platform/db.mjs";
import { config } from "../../../platform/config.mjs";
import {
  addressParam,
  boundedLimit,
  decodeCursor,
  encodeCursor,
} from "../../transport/params.mjs";
import { pulseGraph } from "../pulse/pulse.mjs";
import { aggregateUsdCandles, historicalQuoteRates } from "./valuation.mjs";

const valueMarket = createMarketValuator({
  client: createPublicClient({
    transport: http(config.rpcUrl, { batch: true, timeout: 2_500, retryCount: 0 }),
  }),
});

const zeroAddress = "0x0000000000000000000000000000000000000000";
const burnAddress = "0x000000000000000000000000000000000000dead";

function shapeMarket(row) {
  const deployment = config.deployments.find(
    (entry) => entry.address.toLowerCase() === row.launchpad_address?.toLowerCase(),
  );
  return {
    chainId: Number(row.chain_id),
    factoryAddress: row.launchpad_address,
    tokenAddress: row.token_address,
    launchpadAddress: row.launchpad_address,
    quoteTokenAddress: deployment?.quoteToken ?? null,
    quoteSymbol: deployment?.quoteSymbol ?? null,
    quoteDecimals: deployment?.quoteDecimals ?? null,
    quoteKind: deployment?.kind ?? null,
    creatorAddress: row.creator_address,
    name: row.name,
    symbol: row.symbol,
    slug: row.slug,
    metadataUri: row.metadata_uri,
    imageUrl: row.token_metadata?.imageUrl || null,
    bio: row.token_metadata?.bio || null,
    description: row.token_metadata?.description || null,
    website: row.socials_edited ? row.social_website || null : row.token_metadata?.website || null,
    xUrl: row.socials_edited ? row.social_x_url || null : row.token_metadata?.xUrl || null,
    telegramUrl: row.socials_edited ? row.social_telegram_url || null : row.token_metadata?.telegramUrl || null,
    discordUrl: row.socials_edited ? row.social_discord_url || null : row.token_metadata?.discordUrl || null,
    socialsEdited: Boolean(row.socials_edited),
    state: row.state,
    readyAt: row.ready_at,
    isGraduated: Boolean(row.graduated),
    poolAddress: row.pool_address,
    launchedAt: row.launched_at,
    launchBlock: String(row.launch_block),
    policy: {
      totalSupply: row.total_supply,
      curveSupply: row.curve_supply,
      initialVirtualQuote: row.initial_virtual_quote,
      graduationTargetQuote: row.graduation_target_quote,
      feeBps: row.fee_bps === null ? null : Number(row.fee_bps),
      creatorFeeShareBps:
        row.creator_fee_share_bps === null
          ? null
          : Number(row.creator_fee_share_bps),
      buybackFeeShareBps:
        row.buyback_fee_share_bps === null
          ? null
          : Number(row.buyback_fee_share_bps),
      creatorTaxBps:
        row.creator_tax_bps === null ? null : Number(row.creator_tax_bps),
    },
    metrics: {
      tradeCount: Number(row.trade_count || 0),
      uniqueTraderCount: Number(row.unique_trader_count || 0),
      grossQuoteVolume: String(row.gross_quote_volume || 0),
      walletCashTurnover: String(row.wallet_cash_turnover || 0),
      virtualQuote:
        row.virtual_quote === null ? null : String(row.virtual_quote),
      virtualToken:
        row.virtual_token === null ? null : String(row.virtual_token),
      sold: row.sold === null ? "0" : String(row.sold),
      currentPriceX18:
        row.current_price_x18 === null ? null : String(row.current_price_x18),
      athPriceX18:
        row.ath_price_x18 === null ? null : String(row.ath_price_x18),
      recentGrossQuoteVolume: String(row.recent_gross_quote_volume || 0),
      buyQuoteVolume24h: String(row.buy_quote_volume_24h || 0),
      sellQuoteVolume24h: String(row.sell_quote_volume_24h || 0),
      activeWallets24h: Number(row.active_wallets_24h || 0),
      change1hBps:
        row.change_1h_bps === null ? null : Number(row.change_1h_bps),
      change6hBps:
        row.change_6h_bps === null ? null : Number(row.change_6h_bps),
      change24hBps:
        row.change_24h_bps === null ? null : Number(row.change_24h_bps),
      latestTradeAt: row.latest_trade_at,
    },
  };
}

const recentVolumeExpression = "(recent.buy_quote_volume_24h + recent.sell_quote_volume_24h)";

const recentActivityJoin = `LEFT JOIN LATERAL (
  SELECT COALESCE(SUM(quote_amount) FILTER (WHERE is_buy),0) AS buy_quote_volume_24h,
    COALESCE(SUM(quote_amount) FILTER (WHERE NOT is_buy),0) AS sell_quote_volume_24h,
    COUNT(DISTINCT wallet) FILTER (WHERE
      wallet NOT IN ('${zeroAddress}','${burnAddress}',m.launchpad_address)
      AND wallet IS DISTINCT FROM m.pool_address
      AND NOT EXISTS (SELECT 1 FROM protocol_accounts pa
        WHERE pa.chain_id=m.chain_id AND pa.address=wallet AND pa.is_user_attributable=false)
    ) AS active_wallets_24h
  FROM (
    SELECT trader_address AS wallet,is_buy,gross_curve_quote AS quote_amount
    FROM trades WHERE chain_id=m.chain_id AND token_address=m.token_address
      AND orphaned=false AND block_timestamp>now()-interval '24 hours'
    UNION ALL
    SELECT recipient_address,is_buy,quote_amount
    FROM venue_swaps WHERE chain_id=m.chain_id AND token_address=m.token_address
      AND orphaned=false AND block_timestamp>now()-interval '24 hours'
  ) fills
) recent ON true`;

const marketSelect = `SELECT m.*,ms.trade_count,ms.unique_trader_count,ms.gross_quote_volume,
  ms.wallet_cash_turnover,ms.virtual_quote,ms.virtual_token,ms.sold,ms.latest_trade_at,
  ms.current_price_x18,ms.ath_price_x18,ms.change_1h_bps,ms.change_6h_bps,ms.change_24h_bps,
  a.metadata AS token_metadata, social.token_address IS NOT NULL AS socials_edited,
  social.website AS social_website, social.x_url AS social_x_url,
  social.telegram_url AS social_telegram_url, social.discord_url AS social_discord_url,
  ${recentVolumeExpression} AS recent_gross_quote_volume,
  recent.buy_quote_volume_24h,recent.sell_quote_volume_24h,recent.active_wallets_24h`;

export async function markets(url) {
  const limit = boundedLimit(url, 24, 50);
  const quote = url.searchParams.get("quote") || "weth";
  const deployment = config.deployments.find((entry) => entry.kind === quote);
  if (!deployment)
    throw Object.assign(new Error("Unknown market quote asset."), { status: 400 });
  const tab = url.searchParams.get("tab") || "trending";
  if (!new Set(["trending", "new", "graduated", "all"]).has(tab)) {
    throw Object.assign(new Error("Unknown market tab."), { status: 400 });
  }
  const search = (url.searchParams.get("search") || "").trim().slice(0, 80);
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  if (cursor && (cursor.tab !== tab || (cursor.quote || "weth") !== quote))
    throw Object.assign(
      new Error("The market cursor belongs to another tab."),
      { status: 400 },
    );
  const cursorValue = typeof cursor?.value === "string" ? cursor.value : null;
  const cursorToken =
    typeof cursor?.token === "string" ? addressParam(cursor.token) : null;
  const statusClause =
    tab === "graduated"
      ? "AND m.graduated=true"
      : tab === "all"
        ? ""
        : "AND m.graduated=false";
  const orderExpression =
    tab === "trending" ? "recent_gross_quote_volume" : "m.launched_at";
  const cursorClause =
    tab === "trending"
      ? `AND ($4::numeric IS NULL OR (${recentVolumeExpression},m.token_address)<($4::numeric,$5::text))`
      : "AND ($4::timestamptz IS NULL OR (m.launched_at,m.token_address)<($4::timestamptz,$5::text))";
  const result = await pool.query(
    `${marketSelect}
    FROM markets m LEFT JOIN market_stats ms ON ms.chain_id=m.chain_id AND ms.token_address=m.token_address
    ${recentActivityJoin}
    LEFT JOIN assets a ON a.chain_id=m.chain_id AND a.address=m.token_address
    LEFT JOIN market_socials social ON social.chain_id=m.chain_id AND social.token_address=m.token_address
    WHERE m.chain_id=$1 AND m.orphaned=false AND m.launchpad_address=$6 ${statusClause}
      AND ($3::text='' OR m.name ILIKE '%'||$3||'%' OR m.symbol ILIKE '%'||$3||'%')
      ${cursorClause}
    ORDER BY ${orderExpression} DESC,m.token_address DESC LIMIT $2`,
    [config.chainId, limit + 1, search, cursorValue, cursorToken, deployment.address.toLowerCase()],
  );
  const hasMore = result.rows.length > limit;
  const rows = hasMore ? result.rows.slice(0, limit) : result.rows;
  const last = rows.at(-1);
  return {
    items: await Promise.all(rows.map((row) => valueMarket(shapeMarket(row)))),
    nextCursor:
      hasMore && last
        ? encodeCursor({
            tab,
            quote,
            value:
              tab === "trending"
                ? String(last.recent_gross_quote_volume || 0)
                : new Date(last.launched_at).toISOString(),
            token: last.token_address,
          })
        : null,
  };
}

export async function market(address) {
  const result = await pool.query(
    `${marketSelect}
    FROM markets m LEFT JOIN market_stats ms ON ms.chain_id=m.chain_id AND ms.token_address=m.token_address
    ${recentActivityJoin}
    LEFT JOIN assets a ON a.chain_id=m.chain_id AND a.address=m.token_address
    LEFT JOIN market_socials social ON social.chain_id=m.chain_id AND social.token_address=m.token_address
    WHERE m.chain_id=$1 AND m.token_address=$2 AND m.orphaned=false`,
    [config.chainId, address],
  );
  if (!result.rows[0])
    throw Object.assign(new Error("Market not found."), { status: 404 });
  return valueMarket(shapeMarket(result.rows[0]));
}

const socialFields = ["website", "xUrl", "telegramUrl", "discordUrl"];

export async function updateMarketSocials(tokenAddress, creatorAddress, input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Object.assign(new Error("Provide social links as an object."), { status: 400 });
  const links = {};
  for (const field of socialFields) {
    const value = input[field];
    if (typeof value !== "string" || value.length > 500)
      throw Object.assign(new Error(`Invalid ${field} link.`), { status: 400 });
    const trimmed = value.trim();
    if (trimmed) {
      try {
        const parsed = new URL(trimmed);
        if (!["https:", "http:"].includes(parsed.protocol) || !parsed.hostname)
          throw new Error("Invalid URL");
      } catch {
        throw Object.assign(new Error(`Enter a full http or https URL for ${field}.`), { status: 400 });
      }
    }
    links[field] = trimmed;
  }
  const result = await pool.query(
    `INSERT INTO market_socials
      (chain_id,token_address,website,x_url,telegram_url,discord_url)
     SELECT m.chain_id,m.token_address,$4,$5,$6,$7 FROM markets m
     WHERE m.chain_id=$1 AND m.token_address=$2 AND m.creator_address=$3 AND m.orphaned=false
     ON CONFLICT (chain_id,token_address) DO UPDATE SET
       website=EXCLUDED.website,x_url=EXCLUDED.x_url,
       telegram_url=EXCLUDED.telegram_url,discord_url=EXCLUDED.discord_url,updated_at=now()
     RETURNING token_address`,
    [config.chainId, tokenAddress, creatorAddress, links.website, links.xUrl, links.telegramUrl, links.discordUrl],
  );
  if (!result.rowCount)
    throw Object.assign(new Error("Only the launch creator can edit these links."), { status: 403 });
  return links;
}

export async function marketAddressBySlug(slug) {
  const result = await pool.query(
    "SELECT token_address FROM markets WHERE chain_id=$1 AND slug=$2 AND orphaned=false",
    [config.chainId, slug],
  );
  if (!result.rows[0])
    throw Object.assign(new Error("Market not found."), { status: 404 });
  return { tokenAddress: result.rows[0].token_address };
}

export async function marketTape(address) {
  const result = await pool.query(
    `SELECT
      COALESCE(ms.sold,0) AS net_sold_wei,
      (SELECT COALESCE(SUM(t.gross_curve_quote),0) FROM trades t
       WHERE t.chain_id=m.chain_id AND t.token_address=m.token_address
         AND t.orphaned=false AND t.block_timestamp>now()-interval '24 hours')
      + (SELECT COALESCE(SUM(s.quote_amount),0) FROM venue_swaps s
         WHERE s.chain_id=m.chain_id AND s.token_address=m.token_address
           AND s.orphaned=false AND s.block_timestamp>now()-interval '24 hours') AS volume_24h_wei,
      (SELECT COALESCE(SUM(t.token_amount),0) FROM trades t
       WHERE t.chain_id=m.chain_id AND t.token_address=m.token_address
         AND t.is_buy=true AND t.orphaned=false
         AND t.block_timestamp>now()-interval '24 hours')
      + (SELECT COALESCE(SUM(s.token_amount),0) FROM venue_swaps s
         WHERE s.chain_id=m.chain_id AND s.token_address=m.token_address
           AND s.is_buy=true AND s.orphaned=false
           AND s.block_timestamp>now()-interval '24 hours') AS bought_24h_wei,
      (SELECT COALESCE(SUM(a.amount),0) FROM asset_transfers a
       WHERE a.chain_id=m.chain_id AND a.token_address=m.token_address
         AND a.to_address='0x0000000000000000000000000000000000000000'
         AND a.orphaned=false) AS burned_total_wei
    FROM markets m
    LEFT JOIN market_stats ms ON ms.chain_id=m.chain_id AND ms.token_address=m.token_address
    WHERE m.chain_id=$1 AND m.token_address=$2 AND m.orphaned=false`,
    [config.chainId, address],
  );
  const row = result.rows[0];
  if (!row)
    throw Object.assign(new Error("Market not found."), { status: 404 });
  return {
    tokenAddress: address,
    netSoldWei: String(row.net_sold_wei),
    volume24hWei: String(row.volume_24h_wei),
    bought24hWei: String(row.bought_24h_wei),
    burnedTotalWei: String(row.burned_total_wei),
    asOf: new Date().toISOString(),
  };
}

export async function marketTrades(url, tokenAddress, viewer) {
  const limit = boundedLimit(url, 50, 100);
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  const beforeAt = typeof cursor?.at === "string" ? cursor.at : null;
  const beforeId = typeof cursor?.id === "string" ? cursor.id : null;
  const graph = await pulseGraph(viewer);
  const followed = [...graph.followed];
  const blocked = [...graph.blocked];
  const [result, followedHere] = await Promise.all([
    pool.query(
      `WITH activity AS (
      SELECT logical_id,trader_address AS participant_address,'trader'::text AS participant_role,
        NULL::text AS execution_sender_address,'curve'::text AS venue_type,launchpad_address AS venue_address,
        is_buy,gross_curve_quote,net_trader_quote,fee_quote,creator_tax_quote,anti_snipe_tax_quote,token_amount,
        virtual_quote_after,virtual_token_after,sold_after,transaction_hash,block_number,log_index,block_timestamp
      FROM trades WHERE chain_id=$1 AND token_address=$2 AND orphaned=false
      UNION ALL
      SELECT logical_id,recipient_address,'recipient',sender_address,'pool',pool_address,is_buy,
        quote_amount,quote_amount,0,0,0,token_amount,NULL,NULL,NULL,transaction_hash,block_number,log_index,block_timestamp
      FROM venue_swaps WHERE chain_id=$1 AND token_address=$2 AND orphaned=false
    ) SELECT a.*,n.note,
      (SELECT COUNT(*) FROM trade_reactions rx WHERE rx.logical_trade_id=a.logical_id) AS reaction_count,
      EXISTS(SELECT 1 FROM trade_reactions rx WHERE rx.logical_trade_id=a.logical_id AND rx.reactor_address=$6) AS reacted,
      (a.participant_address=ANY($7::text[])) AS is_followed,
      (SELECT COUNT(*) FROM follows f2 WHERE f2.chain_id=$1 AND f2.followed_address=a.participant_address) AS follower_count
    FROM activity a
    LEFT JOIN trade_notes n ON n.logical_trade_id=a.logical_id AND NOT EXISTS (
      SELECT 1 FROM reports r
      WHERE r.chain_id=$1 AND r.subject_trade_id=a.logical_id AND r.status='actioned'
    )
    WHERE true
      AND ($4::timestamptz IS NULL OR block_timestamp<$4::timestamptz
        OR (block_timestamp=$4::timestamptz AND $5::text IS NOT NULL AND logical_id<$5))
      AND NOT (a.participant_address=ANY($8::text[]))
    ORDER BY block_timestamp DESC,logical_id DESC LIMIT $3`,
      [
        config.chainId,
        tokenAddress,
        limit,
        beforeAt,
        beforeId,
        viewer || "",
        followed,
        blocked,
      ],
    ),
    followed.length
      ? pool.query(
          `SELECT COUNT(*) AS traders FROM (
          SELECT trader_address AS participant FROM trades WHERE chain_id=$1 AND token_address=$2 AND orphaned=false
          UNION SELECT recipient_address FROM venue_swaps WHERE chain_id=$1 AND token_address=$2 AND orphaned=false
        ) actors WHERE actors.participant=ANY($3::text[])`,
          [config.chainId, tokenAddress, followed],
        )
      : Promise.resolve({ rows: [{ traders: 0 }] }),
  ]);
  const items = result.rows.map((row) => ({
    id: row.logical_id,
    participantAddress: row.participant_address,
    participantRole: row.participant_role,
    executionSenderAddress: row.execution_sender_address,
    venueType: row.venue_type,
    venueAddress: row.venue_address,
    side: row.is_buy ? "buy" : "sell",
    grossCurveQuote: String(row.gross_curve_quote),
    walletQuoteAmount: String(row.net_trader_quote),
    feeQuote: String(row.fee_quote),
    creatorTaxQuote: String(row.creator_tax_quote),
    antiSnipeTaxQuote: String(row.anti_snipe_tax_quote),
    tokenAmount: String(row.token_amount),
    virtualQuoteAfter:
      row.virtual_quote_after === null ? null : String(row.virtual_quote_after),
    virtualTokenAfter:
      row.virtual_token_after === null ? null : String(row.virtual_token_after),
    soldAfter: row.sold_after === null ? null : String(row.sold_after),
    transactionHash: row.transaction_hash,
    blockNumber: String(row.block_number),
    logIndex: Number(row.log_index),
    blockTimestamp: row.block_timestamp,
    note: row.note || null,
    reactionCount: Number(row.reaction_count || 0),
    reacted: Boolean(row.reacted),
    isFollowed: Boolean(row.is_followed),
    followerCount: Number(row.follower_count || 0),
  }));
  const last = result.rows.at(-1);
  return {
    followingTraderCount: Number(followedHere.rows[0]?.traders || 0),
    items,
    nextCursor: last
      ? encodeCursor({ at: last.block_timestamp, id: last.logical_id })
      : null,
  };
}

export async function marketCandles(url, tokenAddress) {
  const interval = Number(url.searchParams.get("interval") || 300);
  if (![60, 300, 900, 3_600, 14_400, 86_400].includes(interval)) {
    throw Object.assign(new Error("Unsupported candle interval."), {
      status: 400,
    });
  }
  const from = url.searchParams.get("from");
  const limit = boundedLimit(url, 500, 2_000);
  if (url.searchParams.get("currency") === "usd") {
    const fromSeconds = from == null ? null : Date.parse(from) / 1000;
    if (fromSeconds != null && !Number.isFinite(fromSeconds)) {
      throw Object.assign(new Error("Invalid candle start time."), { status: 400 });
    }
    const [market, history] = await Promise.all([
      pool.query(
        "SELECT launchpad_address FROM markets WHERE chain_id=$1 AND token_address=$2 AND orphaned=false",
        [config.chainId, tokenAddress],
      ),
      pool.query(
        `SELECT EXTRACT(EPOCH FROM bucket_start) AS time,
          open_price_x18,high_price_x18,low_price_x18,close_price_x18,gross_quote_volume
        FROM market_candles WHERE chain_id=$1 AND token_address=$2 AND interval_seconds=60
          AND bucket_start<date_trunc('minute',now())
        ORDER BY bucket_start`,
        [config.chainId, tokenAddress],
      ),
    ]);
    if (!market.rows.length) {
      throw Object.assign(new Error("Market not found."), { status: 404 });
    }
    const deployment = config.deployments.find(
      (entry) => entry.address.toLowerCase() === market.rows[0].launchpad_address.toLowerCase(),
    );
    const rates = await historicalQuoteRates(deployment?.kind, history.rows.map((row) => Number(row.time)))
      .catch((cause) => {
        throw Object.assign(new Error("Historical USD prices are temporarily unavailable.", { cause }), { status: 503 });
      });
    return aggregateUsdCandles(history.rows, rates, interval, fromSeconds, limit);
  }
  const result = await pool.query(
    `SELECT bucket_start,open_price_x18,high_price_x18,low_price_x18,close_price_x18,
      gross_quote_volume,wallet_cash_turnover,token_volume,trade_count,buy_count,sell_count
    FROM market_candles WHERE chain_id=$1 AND token_address=$2 AND interval_seconds=$3
      AND ($4::timestamptz IS NULL OR bucket_start>=$4::timestamptz)
    ORDER BY bucket_start DESC LIMIT $5`,
    [config.chainId, tokenAddress, interval, from, limit],
  );
  return {
    intervalSeconds: interval,
    items: result.rows.reverse().map((row) => ({
      bucketStart: row.bucket_start,
      openPriceX18: String(row.open_price_x18),
      highPriceX18: String(row.high_price_x18),
      lowPriceX18: String(row.low_price_x18),
      closePriceX18: String(row.close_price_x18),
      grossQuoteVolume: String(row.gross_quote_volume),
      walletCashTurnover: String(row.wallet_cash_turnover),
      tokenVolume: String(row.token_volume),
      tradeCount: Number(row.trade_count),
      buyCount: Number(row.buy_count),
      sellCount: Number(row.sell_count),
    })),
  };
}

export async function marketHolders(url, tokenAddress, viewer) {
  const atBlockValue = url.searchParams.get("atBlock");
  const atBlock =
    atBlockValue && /^\d+$/.test(atBlockValue) ? atBlockValue : null;
  const limit = boundedLimit(url, 100, 500);
  const graph = await pulseGraph(viewer);
  const followed = [...graph.followed];
  const result = await pool.query(
    `WITH balances AS (
      SELECT wallet,SUM(delta) AS balance FROM (
        SELECT to_address AS wallet,amount AS delta FROM asset_transfers
          WHERE chain_id=$1 AND token_address=$2 AND orphaned=false AND ($3::numeric IS NULL OR block_number<=$3)
        UNION ALL
        SELECT from_address AS wallet,-amount AS delta FROM asset_transfers
          WHERE chain_id=$1 AND token_address=$2 AND orphaned=false AND ($3::numeric IS NULL OR block_number<=$3)
      ) movements WHERE wallet<>'${zeroAddress}' GROUP BY wallet HAVING SUM(delta)>0
    ), exclusions AS (
      SELECT '${burnAddress}' AS address,'Burn address' AS reason
      UNION ALL
      SELECT pool_address,'Liquidity pool' FROM markets
        WHERE chain_id=$1 AND token_address=$2 AND orphaned=false AND pool_address IS NOT NULL
      UNION ALL
      SELECT launchpad_address,'Launchpad' FROM markets
        WHERE chain_id=$1 AND token_address=$2 AND orphaned=false
      UNION ALL
      SELECT address,CASE role
        WHEN 'pool' THEN 'Liquidity pool'
        WHEN 'launchpad' THEN 'Launchpad'
        WHEN 'treasury' THEN 'Protocol treasury'
        WHEN 'buybackTreasury' THEN 'Buyback treasury'
        WHEN 'escrow' THEN 'Fee escrow'
        WHEN 'locker' THEN 'LP locker'
        ELSE label
      END FROM protocol_accounts WHERE chain_id=$1 AND is_user_attributable=false
    ), excluded AS (
      SELECT b.wallet AS address,b.balance,
        STRING_AGG(DISTINCT e.reason,' / ' ORDER BY e.reason) AS reason
      FROM balances b JOIN exclusions e ON e.address=b.wallet
      GROUP BY b.wallet,b.balance
    ), eligible AS (
      SELECT wallet,balance FROM balances b
        WHERE NOT EXISTS (SELECT 1 FROM excluded e WHERE e.address=b.wallet)
    ), ranked AS (
      SELECT wallet,balance,(wallet=ANY($5::text[])) AS is_followed
      FROM eligible ORDER BY balance DESC,wallet ASC LIMIT $4
    ) SELECT
      (SELECT COALESCE(SUM(balance),0) FROM eligible) AS eligible_supply,
      (SELECT COUNT(*) FROM eligible WHERE wallet=ANY($5::text[])) AS followed_count,
      (SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('address',wallet,'balance',balance::text,
        'isFollowed',is_followed) ORDER BY balance DESC,wallet ASC),'[]'::jsonb) FROM ranked) AS items,
      (SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('address',address,'balance',balance::text,
        'reason',reason) ORDER BY balance DESC,address ASC),'[]'::jsonb) FROM excluded) AS excluded_holders`,
    [config.chainId, tokenAddress, atBlock, limit, followed],
  );
  const row = result.rows[0];
  return {
    atBlock,
    eligibleSupply: String(row.eligible_supply),
    followedHolderCount: Number(row.followed_count),
    items: row.items,
    excludedHolders: row.excluded_holders,
  };
}

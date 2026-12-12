import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { loadProtocolAnalytics, loadProtocolBuybacks } from "../../src/analytics/protocolAnalytics.mjs";

// All fixtures live in connection-local temporary tables. No persistent rows are changed.
const url = process.env.CURVEBALL_ANALYTICS_TEST_DATABASE_URL;
const weth = { address: "LAUNCHPAD", kind: "weth", quoteToken: "0x4200000000000000000000000000000000000006" };
const usdc = { address: "STABLE-LAUNCHPAD", kind: "usdc", quoteToken: "usdc.e" };
describe.skipIf(!url)("protocol analytics against Postgres", () => {
  let db;
  let result;
  beforeAll(async () => {
    db = new pg.Client({ connectionString: url });
    await db.connect();
    await db.query(`
      CREATE TEMP TABLE markets (chain_id int, token_address text, launchpad_address text, creator_address text,
        name text, symbol text, slug text, launched_at timestamptz, state text, graduated boolean, orphaned boolean DEFAULT false);
      CREATE TEMP TABLE trades (chain_id int, token_address text, block_timestamp timestamptz, is_buy boolean,
        gross_curve_quote numeric, orphaned boolean DEFAULT false);
      CREATE TEMP TABLE venue_swaps (chain_id int, token_address text, block_timestamp timestamptz, is_buy boolean,
        quote_amount numeric, orphaned boolean DEFAULT false);
      CREATE TEMP TABLE chain_cursors (chain_id int, updated_at timestamptz);
      CREATE TEMP TABLE protocol_flows (chain_id int, market_token_address text, metadata jsonb, category text,
        asset_address text, orphaned boolean DEFAULT false);
      CREATE TEMP TABLE protocol_accounts (chain_id int, role text, address text);
      CREATE TEMP TABLE market_stats (chain_id int, token_address text, latest_trade_at timestamptz, change_24h_bps int);
      CREATE TEMP TABLE assets (chain_id int, address text, metadata jsonb);
      CREATE TEMP TABLE buyback_executions (logical_id text, chain_id int, token_address text, quote_spent numeric,
        tokens_bought numeric, transaction_hash text, block_number numeric, block_timestamp timestamptz, orphaned boolean);
      INSERT INTO markets VALUES
        (1,'a','launchpad','creator','Alpha','A','alpha',now()-interval '5 days','graduated',true,false),
        (1,'b','launchpad','creator','Beta','B','beta',now()-interval '2 days','trading',false,false),
        (1,'c','launchpad','other','New','N','new',now(),'trading',false,false),
        (1,'stable','stable-launchpad','creator','Stable','S','stable',now()-interval '3 days','graduated',true,false),
        (1,'orphan','launchpad','other','O','O','o',now(),'trading',false,true),
        (1,'foreign','different','other','F','F','f',now(),'trading',false,false),
        (2,'other-chain','launchpad','other','X','X','x',now(),'trading',false,false);
      INSERT INTO trades VALUES
        (1,'a',now()-interval '30 hours',true,2000000000000000000,false),
        (1,'a',now()-interval '2 hours',true,1000000000000000000,false),
        (1,'b',now()-interval '1 hour',false,3000000000000000000,false),
        (1,'stable',now()-interval '30 hours',false,25000000,false),
        (1,'stable',now()-interval '1 hour',true,100000000,false),
        (1,'a',now(),true,999000000000000000000,true),
        (1,'orphan',now(),true,999000000000000000000,false),
        (1,'foreign',now(),true,999000000000000000000,false),
        (2,'other-chain',now(),true,999000000000000000000,false);
      INSERT INTO venue_swaps VALUES
        (1,'a',now()-interval '1 hour',false,4000000000000000000,false),
        (1,'stable',now()-interval '1 hour',false,200500000,false),
        (1,'a',now(),true,999000000000000000000,true),
        (1,'foreign',now(),true,999000000000000000000,false);
      INSERT INTO protocol_accounts VALUES (1,'quote','usdc.e'),(1,'quote','0x4200000000000000000000000000000000000006');
      INSERT INTO protocol_flows VALUES
        (1,'a','{"creatorAmount":"100"}','fee_accrued','0x4200000000000000000000000000000000000006',false),
        (1,'a','{"creatorAmount":"500"}','fee_accrued','usdc.e',false),
        (1,'stable','{"creatorAmount":"1750000"}','fee_accrued','usdc.e',false),
        (1,'stable','{"creatorAmount":"900"}','fee_accrued','0x4200000000000000000000000000000000000006',false),
        (1,'stable','{"creatorAmount":"999000000"}','fee_accrued','usdc.e',true),
        (1,'foreign','{"creatorAmount":"999"}','fee_accrued','0x4200000000000000000000000000000000000006',false),
        (1,'a','{"creatorAmount":"999"}','fee_accrued','0x4200000000000000000000000000000000000006',true);
      INSERT INTO market_stats VALUES (1,'a',now(),250),(1,'b',now()-interval '2 days',300);
      INSERT INTO buyback_executions VALUES
        ('old',1,'a',10000000000000000,4000000000000000000,'old-tx',10,now()-interval '2 days',false),
        ('earlier',1,'a',10000000000000000,3000000000000000000,'earlier-tx',10,now()-interval '2 days',false),
        ('middle',1,'a',10000000000000000,5000000000000000000,'middle-tx',11,now()-interval '1 day',false),
        ('latest',1,'a',20000000000000000,8000000000000000000,'latest-tx',12,now()-interval '2 hours',false),
        ('orphaned',1,'a',990000000000000000,99000000000000000000,'orphaned-tx',13,now(),true),
        ('orphaned-market',1,'orphan',990000000000000000,99000000000000000000,'orphaned-market-tx',13,now(),false),
        ('foreign',1,'foreign',990000000000000000,99000000000000000000,'foreign-tx',14,now(),false),
        ('other-chain',2,'a',990000000000000000,99000000000000000000,'other-chain-tx',14,now(),false);
      INSERT INTO chain_cursors VALUES (1,now());
    `);
    result = await loadProtocolAnalytics(db, {
      chainId: 1,
      deployments: [weth],
    });
  });
  afterAll(async () => {
    await db?.end();
  });
  test("combines curve and pool volume once and excludes other deployments, chains and orphaned events", () => {
    expect(result.totals.volumeWei).toBe("10000000000000000000");
    expect(result.totals.curveVolumeWei).toBe("6000000000000000000");
    expect(result.totals.poolVolumeWei).toBe("4000000000000000000");
    expect(result.totals.trades).toBe(4);
    expect(result.totals.creatorFeesWei).toBe("100");
  });
  test("uses rolling windows and includes launches without trades", () => {
    expect(result.totals.volume24hWei).toBe("8000000000000000000");
    expect(result.totals.previousVolume24hWei).toBe("2000000000000000000");
    expect(result.totals.tokens).toBe(3);
    expect(result.totals.graduated).toBe(1);
    expect(result.totals.creators).toBe(2);
    expect(result.totals.activeTokens24h).toBe(2);
    expect(result.totals.buys24h).toBe(1);
    expect(result.totals.sells24h).toBe(2);
    expect(result.tokens.map((t) => t.address)).toEqual(["a", "b", "c"]);
    expect(result.tokens[2].volumeWei).toBe("0");
    expect(result.tokens[1].change24hBps).toBeNull();
  });
  test("daily history reconciles to lifetime totals", () => {
    expect(
      result.daily.reduce((sum, d) => sum + BigInt(d.volumeWei), 0n).toString(),
    ).toBe(result.totals.volumeWei);
    expect(result.daily.reduce((sum, d) => sum + d.launches, 0)).toBe(3);
    expect(result.daily.reduce((sum, d) => sum + d.trades, 0)).toBe(4);
  });
  test("paginates confirmed buybacks three at a time without losing same-block executions", async () => {
    const deployment = { chainId: 1, launchpadAddress: weth.address };
    const first = await loadProtocolBuybacks(db, deployment, null);
    expect(first.items).toMatchObject([
      { id: "latest", transactionHash: "latest-tx", spentWethWei: "20000000000000000", burnedCurveWei: "8000000000000000000" },
      { id: "middle", transactionHash: "middle-tx", burnedCurveWei: "5000000000000000000" },
      { id: "old", transactionHash: "old-tx", burnedCurveWei: "4000000000000000000" },
    ]);
    expect(first.next).toEqual({ block: "10", id: "old" });
    const second = await loadProtocolBuybacks(db, deployment, first.next);
    expect(second.items).toMatchObject([
      { id: "earlier", transactionHash: "earlier-tx", burnedCurveWei: "3000000000000000000" },
    ]);
    expect(second.next).toBeNull();
    const empty = await loadProtocolBuybacks(db, { ...deployment, chainId: 99 }, null);
    expect(empty).toEqual({ items: [], next: null });
  });
  test("counts both quote markets and keeps their curve, pool and creator amounts separate", async () => {
    const mixed = await loadProtocolAnalytics(db, { chainId: 1, deployments: [weth, usdc] });
    expect(mixed.includesUsdc).toBe(true);
    expect(mixed.totals).toMatchObject({
      tokens: 4,
      graduated: 2,
      trades: 7,
      buys24h: 2,
      sells24h: 3,
      volumeWei: "10000000000000000000",
      volumeUsdcMicros: "325500000",
      curveVolumeUsdcMicros: "125000000",
      poolVolumeUsdcMicros: "200500000",
      volume24hUsdcMicros: "300500000",
      previousVolume24hUsdcMicros: "25000000",
      creatorFeesWei: "100",
      creatorFeesUsdcMicros: "1750000",
    });
    expect(mixed.tokens.find((token) => token.address === "stable")).toMatchObject({
      quoteSymbol: "USDC.e",
      volumeWei: "0",
      volumeUsdcMicros: "325500000",
      volume24hUsdcMicros: "300500000",
      trades: 3,
    });
    expect(mixed.daily.reduce((sum, day) => sum + BigInt(day.volumeUsdcMicros), 0n)).toBe(325500000n);
    expect(mixed.daily.reduce((sum, day) => sum + day.launches, 0)).toBe(4);
  });
  test("an empty deployment returns zeros and empty lists", async () => {
    const empty = await loadProtocolAnalytics(db, {
      chainId: 99,
      deployments: [weth, usdc],
    });
    expect(empty.totals.volumeWei).toBe("0");
    expect(empty.totals.tokens).toBe(0);
    expect(empty.tokens).toEqual([]);
    expect(empty.daily).toEqual([]);
    expect(empty.indexedAt).toBeNull();
  });
});

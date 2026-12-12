import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { loadProtocolAnalytics } from "../../src/analytics/protocolAnalytics.mjs";

// All fixtures live in connection-local temporary tables. No persistent rows are changed.
const url = process.env.CURVEBALL_ANALYTICS_TEST_DATABASE_URL;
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
      INSERT INTO markets VALUES
        (1,'a','launchpad','creator','Alpha','A','alpha',now()-interval '5 days','graduated',true,false),
        (1,'b','launchpad','creator','Beta','B','beta',now()-interval '2 days','trading',false,false),
        (1,'c','launchpad','other','New','N','new',now(),'trading',false,false),
        (1,'orphan','launchpad','other','O','O','o',now(),'trading',false,true),
        (1,'foreign','different','other','F','F','f',now(),'trading',false,false),
        (2,'other-chain','launchpad','other','X','X','x',now(),'trading',false,false);
      INSERT INTO trades VALUES
        (1,'a',now()-interval '30 hours',true,2000000000000000000,false),
        (1,'a',now()-interval '2 hours',true,1000000000000000000,false),
        (1,'b',now()-interval '1 hour',false,3000000000000000000,false),
        (1,'a',now(),true,999000000000000000000,true),
        (1,'orphan',now(),true,999000000000000000000,false),
        (1,'foreign',now(),true,999000000000000000000,false),
        (2,'other-chain',now(),true,999000000000000000000,false);
      INSERT INTO venue_swaps VALUES
        (1,'a',now()-interval '1 hour',false,4000000000000000000,false),
        (1,'a',now(),true,999000000000000000000,true),
        (1,'foreign',now(),true,999000000000000000000,false);
      INSERT INTO protocol_accounts VALUES (1,'quote','usdc.e'),(1,'quote','0x4200000000000000000000000000000000000006');
      INSERT INTO protocol_flows VALUES
        (1,'a','{"creatorAmount":"100"}','fee_accrued','0x4200000000000000000000000000000000000006',false),
        (1,'a','{"creatorAmount":"500"}','fee_accrued','usdc.e',false),
        (1,'foreign','{"creatorAmount":"999"}','fee_accrued','0x4200000000000000000000000000000000000006',false),
        (1,'a','{"creatorAmount":"999"}','fee_accrued','0x4200000000000000000000000000000000000006',true);
      INSERT INTO market_stats VALUES (1,'a',now(),250),(1,'b',now()-interval '2 days',300);
      INSERT INTO chain_cursors VALUES (1,now());
    `);
    result = await loadProtocolAnalytics(db, {
      chainId: 1,
      launchpadAddress: "LAUNCHPAD",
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
  test("an empty deployment returns zeros and empty lists", async () => {
    const empty = await loadProtocolAnalytics(db, {
      chainId: 99,
      launchpadAddress: "none",
    });
    expect(empty.totals.volumeWei).toBe("0");
    expect(empty.totals.tokens).toBe(0);
    expect(empty.tokens).toEqual([]);
    expect(empty.daily).toEqual([]);
    expect(empty.indexedAt).toBeNull();
  });
});

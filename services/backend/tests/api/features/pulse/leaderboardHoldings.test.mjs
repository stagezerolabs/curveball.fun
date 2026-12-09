import { afterAll, beforeAll, expect, test } from "bun:test";
import { createDatabase } from "@curveball/db";
import { publishedRowsQuery } from "../../../../src/api/features/pulse/leaderboardResponse.mjs";

// Temporary tables on a dedicated connection: no application data is modified.
const url = process.env.CURVEBALL_TEST_DATABASE_URL;
let pool;
let client;
beforeAll(async () => {
  if (!url) return;
  pool = createDatabase({ connectionString: url, max: 1 }).pool;
  client = await pool.connect();
  await client.query(`
    CREATE TEMP TABLE leaderboard_rows (snapshot_id text,address text,rank integer,metrics jsonb,eligible boolean);
    CREATE TEMP TABLE follows (chain_id integer,followed_address text);
    CREATE TEMP TABLE markets (chain_id integer,token_address text,orphaned boolean);
    CREATE TEMP TABLE curve_positions (chain_id integer,trader_address text,token_address text,known_basis_token_balance numeric);
    CREATE TEMP TABLE asset_transfers (chain_id integer,token_address text,from_address text,to_address text,amount numeric,orphaned boolean);
    INSERT INTO markets VALUES (4153,'token',false),(4153,'other',false),(4153,'orphan',true);
    INSERT INTO leaderboard_rows
      SELECT 'snapshot',address,rank,'{}'::jsonb,true FROM (VALUES
        ('empty',1),('sold',2),('moved',3),('holder',4),('received',5),('self',6),('orphaned',7),('wrong-chain',8),('offset',9),('fallback',10)
      ) AS fixtures(address,rank);
    INSERT INTO curve_positions VALUES (4153,'sold','token',100),(4153,'fallback','token',100);
    INSERT INTO asset_transfers VALUES
      (4153,'token','pool','sold',100,false),(4153,'token','sold','pool',100,false),
      (4153,'token','pool','moved',100,false),(4153,'token','moved','elsewhere',100,false),
      (4153,'token','pool','holder',100,false),(4153,'token','holder','pool',50,false),
      (4153,'token','pool','received',10,false),(4153,'token','self','self',10,false),
      (4153,'token','pool','orphaned',100,true),(4153,'orphan','pool','orphaned',100,false),
      (1,'token','pool','wrong-chain',100,false),
      (4153,'token','pool','offset',10,false),(4153,'other','offset','pool',10,false);
  `);
});
afterAll(async () => {
  client?.release();
  await pool?.end();
});

test.skipIf(!url)("leaderboard requires a current holding, including receipts and profile balance fallback", async () => {
  const query = publishedRowsQuery(4153, "snapshot");
  const rows = (await client.query(query.text, query.values)).rows;
  expect(rows.map((row) => row.address)).toEqual(["holder", "received", "offset", "fallback"]);
  expect(rows.map((row) => Number(row.rank))).toEqual([1, 2, 3, 4]);

  // Screenshot regression: +968.5% must rank above +211.4%, regardless of the
  // snapshot's profit-score order. Missing returns sort last.
  await client.query(`UPDATE leaderboard_rows SET metrics=jsonb_build_object('returnBps',
    CASE address WHEN 'holder' THEN 21140 WHEN 'received' THEN 96850 WHEN 'offset' THEN 5140 ELSE NULL END)`);
  const byReturn = (await client.query(query.text, query.values)).rows;
  expect(byReturn.map((row) => row.address)).toEqual(["received", "holder", "offset", "fallback"]);
  expect(byReturn.map((row) => Number(row.rank))).toEqual([1, 2, 3, 4]);
  const followerQuery = publishedRowsQuery(4153, "snapshot", "followers");
  const byFollowers = (await client.query(followerQuery.text, followerQuery.values)).rows;
  expect(byFollowers.map((row) => row.address)).toEqual(["holder", "received", "offset", "fallback"]);

  // A transfer after publication removes the wallet without republishing scores.
  await client.query("INSERT INTO asset_transfers VALUES (4153,'token','holder','elsewhere',50,false)");
  const updated = (await client.query(query.text, query.values)).rows;
  expect(updated.map((row) => row.address)).toEqual(["received", "offset", "fallback"]);
  expect(updated.map((row) => Number(row.rank))).toEqual([1, 2, 3]);
});

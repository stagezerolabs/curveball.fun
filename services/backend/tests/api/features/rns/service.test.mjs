import { expect, test } from "bun:test";
import { configureTestEnvironment } from "../../../helpers/environment.mjs";

configureTestEnvironment();
const { createRnsService } = await import("../../../../src/api/features/rns/service.mjs");

test("RNS lookups share one resolution and reuse the cached result", async () => {
  const address = "0x980aa86e37dbfb41b052a387d33d30d59ea3cd05";
  const rows = new Map();
  let resolves = 0;
  let limits = 0;
  let finishResolution;
  const gate = new Promise((resolve) => { finishResolution = resolve; });
  const now = Date.now();
  const resolveRns = createRnsService({
    now: () => now,
    limitLookup: () => { limits += 1; },
    resolveName: async () => {
      resolves += 1;
      await gate;
      return { primaryName: "gigachad.rise", expiry: Math.floor(now / 1_000) + 3600 };
    },
    query: async (sql, values) => {
      if (sql.startsWith("SELECT")) {
        const row = rows.get(values[1]);
        return { rows: row && row.expires_at.getTime() > now ? [row] : [] };
      }
      rows.set(values[1], {
        primary_name: values[2],
        status: values[3],
        expires_at: values[4],
      });
      return { rows: [] };
    },
  });

  const first = resolveRns(address.toUpperCase(), "viewer-a");
  const second = resolveRns(address, "viewer-b");
  finishResolution();
  const [a, b] = await Promise.all([first, second]);
  const cached = await resolveRns(address, "viewer-c");

  expect(a).toEqual(b);
  expect(cached.primaryName).toBe("gigachad.rise");
  expect(resolves).toBe(1);
  expect(limits).toBe(1);
});

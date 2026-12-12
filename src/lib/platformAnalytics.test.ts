import { describe, expect, test } from "bun:test";
import { analyticsTimeline, usdValue, volumeChange } from "./platformAnalytics";

describe("platform analytics history", () => {
  test("fills quiet UTC days and preserves lifetime totals when slicing a window", () => {
    const points = analyticsTimeline({
      asOf: "2026-12-09T12:00:00Z",
      daily: [
        {
          day: "2026-12-01",
          volumeWei: "2000000000000000000",
          volumeUsdcMicros: "100000000",
          trades: 1,
          launches: 1,
        },
        {
          day: "2026-12-09",
          volumeWei: "3000000000000000000",
          volumeUsdcMicros: "250500000",
          trades: 2,
          launches: 2,
        },
      ],
    });
    expect(points).toHaveLength(9);
    expect(points[1].volume).toBe(0);
    expect(points[1].cumulativeVolume).toBe(2);
    expect(points.slice(-7)[0].cumulativeVolume).toBe(2);
    expect(points.at(-1)?.cumulativeVolume).toBe(5);
    expect(points.at(-1)?.cumulativeLaunches).toBe(3);
  });
  test("combines USD value using the different quote precisions", () => {
    const points = analyticsTimeline({
      asOf: "2026-12-09T12:00:00Z",
      daily: [
        { day: "2026-12-08", volumeWei: "1000000000000000000", volumeUsdcMicros: "50000000", trades: 2, launches: 1 },
        { day: "2026-12-09", volumeWei: "0", volumeUsdcMicros: "125500000", trades: 1, launches: 0 },
      ],
    }, (wei, micros) => usdValue(wei, micros, 2_000));
    expect(points.at(-2)?.volume).toBe(2_050);
    expect(points.at(-1)?.volume).toBe(125.5);
    expect(points.at(-1)?.cumulativeVolume).toBe(2_175.5);
  });
  test("an empty deployment has a flat seven-day chart", () => {
    const points = analyticsTimeline({
      asOf: "2026-12-09T12:00:00Z",
      daily: [],
    });
    expect(points).toHaveLength(7);
    expect(
      points.every(
        (p) => p.cumulativeVolume === 0 && p.cumulativeLaunches === 0,
      ),
    ).toBe(true);
  });
  test("24h change handles growth, a quiet day and no baseline", () => {
    expect(volumeChange(8, 2)).toBe(300);
    expect(volumeChange(0, 2)).toBe(-100);
    expect(volumeChange(2, 0)).toBeNull();
  });
});

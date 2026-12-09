import { describe, expect, test } from "bun:test";
import { analyticsTimeline, volumeChange } from "./platformAnalytics";

describe("platform analytics history", () => {
  test("fills quiet UTC days and preserves lifetime totals when slicing a window", () => {
    const points = analyticsTimeline({
      asOf: "2026-12-09T12:00:00Z",
      daily: [
        {
          day: "2026-12-01",
          volumeWei: "2000000000000000000",
          trades: 1,
          launches: 1,
        },
        {
          day: "2026-12-09",
          volumeWei: "3000000000000000000",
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
    expect(volumeChange("8000000000000000000", "2000000000000000000")).toBe(
      300,
    );
    expect(volumeChange("0", "2000000000000000000")).toBe(-100);
    expect(volumeChange("2000000000000000000", "0")).toBeNull();
  });
});

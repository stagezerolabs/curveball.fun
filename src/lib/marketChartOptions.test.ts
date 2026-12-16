import { describe, expect, test } from "bun:test";
import { buildMarketChartOptions } from "./marketChartOptions";

const colors = {
  text: "#8d978f",
  grid: "#202820",
  lime: "#c8f135",
  orange: "#fe5d26",
};

describe("market chart options", () => {
  test("draws market cap as a line of closes and keeps volume in its own pane", () => {
    const options = buildMarketChartOptions(
      [
        { time: 60, open: 2, high: 4, low: 1, close: 3, volume: 7 },
        { time: 120, open: 3, high: 5, low: 2, close: 2, volume: 9 },
      ],
      colors,
    );

    expect(options.series[0].type).toBe("line");
    expect(options.series[0].data).toEqual([3, 2]);
    expect(options.series[0].lineStyle?.color).toBe(colors.lime);
    expect(options.series[1].data).toEqual([7, 9]);
    expect(options.series[1].xAxisIndex).toBe(1);
    expect(options.series[1].yAxisIndex).toBe(1);
  });

  test("draws OHLC candles with the same volume and current market cap", () => {
    const options = buildMarketChartOptions(
      [
        { time: 60, open: 2, high: 4, low: 1, close: 3, volume: 7 },
        { time: 120, open: 3, high: 5, low: 2, close: 2, volume: 9 },
      ],
      colors,
      60,
      2_000,
      "candles",
    );

    expect(options.series[0].type).toBe("candlestick");
    expect(options.series[0].data).toEqual([
      [2, 3, 1, 4],
      [3, 2, 2, 5],
    ]);
    expect(options.series[0].itemStyle).toMatchObject({
      color: colors.lime,
      color0: colors.orange,
    });
    expect(options.series[0].markLine?.label.formatter).toBe("$4K");
    expect(options.series[1].data).toEqual([7, 9]);
  });

  test("labels daily candles with dates", () => {
    const options = buildMarketChartOptions(
      [{ time: 1_728_000, open: 2, high: 2, low: 2, close: 2, volume: 1 }],
      colors,
      86_400,
    );

    expect(options.xAxis[1].axisLabel.formatter(1_728_000)).toContain("Jan");
  });

  test("shows USD on the price axis when an exchange rate is available", () => {
    const options = buildMarketChartOptions(
      [{ time: 60, open: 2, high: 3, low: 1, close: 2, volume: 1 }],
      colors,
      60,
      2_000,
    );

    expect(options.yAxis[0].axisLabel.formatter?.(2)).toBe("$4K");
    expect(options.series[0].markLine?.label.formatter).toBe("$4K");
  });

  test("plots historical USD closes without an ATH marker or live FX", () => {
    const options = buildMarketChartOptions(
      [{ time: 86_400, open: 1_500, high: 3_500, low: 1_200, close: 2_000, volume: 1 }],
      colors,
      86_400,
      2_000,
      "line",
      "WETH",
      "usd",
    );
    expect(options.series[0].data).toEqual([2_000]);
    expect(options.series[0]).not.toHaveProperty("markPoint");
    expect(options.yAxis[0].axisLabel.formatter?.(3_500)).toBe("$3.5K");
    expect(options.yAxis[0].max?.({ min: 2_000, max: 2_000 })).toBe(2_020);
  });

  test("does not label ETH values as prices before the USD rate loads", () => {
    const options = buildMarketChartOptions(
      [{ time: 60, open: 2, high: 3, low: 1, close: 2, volume: 1 }],
      colors,
    );

    expect(options.yAxis[0].axisLabel.formatter?.(2)).toBe("—");
    expect(options.series[0].markLine?.label.formatter).toBe("—");
  });

  test("keeps the FDV axis at or above zero when adding padding", () => {
    const [axis] = buildMarketChartOptions([], colors).yAxis;
    expect(axis.min?.({ min: 1_000, max: 186_000 })).toBe(0);
    expect(axis.min?.({ min: 50_000, max: 150_000 })).toBe(42_000);
  });
});

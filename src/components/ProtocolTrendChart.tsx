import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { formatCompactUsd } from "./UsdAmount";
import type { analyticsTimeline } from "../lib/platformAnalytics";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);

type TrendPoint = ReturnType<typeof analyticsTimeline>[number];
export function ProtocolTrendChart({
  points,
  mode,
  rate,
}: {
  points: TrendPoint[];
  mode: "cumulative" | "daily" | "launches";
  rate: number | null;
}) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<echarts.EChartsType>();
  useEffect(() => {
    if (!container.current) return;
    const chart = echarts.init(container.current);
    instance.current = chart;
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      chart.dispose();
      instance.current = undefined;
    };
  }, []);
  useEffect(() => {
    const chart = instance.current;
    if (!chart || !container.current) return;
    const draw = () => {
      const css = getComputedStyle(document.documentElement);
      const color = css.getPropertyValue("--lime").trim();
      const muted = css.getPropertyValue("--muted").trim();
      const grid = css.getPropertyValue("--line").trim();
      const launchMode = mode === "launches";
      const money = (n: number) =>
        rate === null
          ? `${new Intl.NumberFormat("en", { maximumSignificantDigits: 4 }).format(n)} ETH`
          : formatCompactUsd(n * rate);
      chart.setOption(
        {
          animation: false,
          textStyle: { fontFamily: '"DM Sans", sans-serif', color: muted },
          grid: {
            left: 5,
            right: launchMode ? 32 : 10,
            top: 24,
            bottom: 8,
            containLabel: true,
          },
          tooltip: {
            trigger: "axis",
            confine: true,
            valueFormatter: launchMode
              ? (v: unknown) => String(v)
              : (v: unknown) => (typeof v === "number" ? money(v) : "—"),
          },
          xAxis: {
            type: "category",
            boundaryGap: mode !== "cumulative",
            data: points.map((p) => p.day),
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
              color: muted,
              hideOverlap: true,
              formatter: (value: string) =>
                new Date(`${value}T00:00:00Z`).toLocaleDateString("en", {
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                }),
            },
          },
          yAxis: [
            {
              type: "value",
              min: 0,
              minInterval: launchMode ? 1 : undefined,
              splitLine: { lineStyle: { color: grid } },
              axisLabel: {
                color: muted,
                formatter: launchMode ? "{value}" : money,
              },
            },
            ...(launchMode
              ? [
                  {
                    type: "value",
                    min: 0,
                    minInterval: 1,
                    splitLine: { show: false },
                    axisLabel: { color: muted },
                  },
                ]
              : []),
          ],
          series: launchMode
            ? [
                {
                  name: "New launches",
                  type: "bar",
                  barMaxWidth: 18,
                  itemStyle: {
                    color,
                    opacity: 0.45,
                    borderRadius: [3, 3, 0, 0],
                  },
                  data: points.map((p) => p.launches),
                },
                {
                  name: "Total launched",
                  type: "line",
                  yAxisIndex: 1,
                  showSymbol: points.length < 3,
                  itemStyle: { color },
                  lineStyle: { width: 2.5 },
                  data: points.map((p) => p.cumulativeLaunches),
                },
              ]
            : [
                {
                  name: mode === "daily" ? "Daily volume" : "Cumulative volume",
                  type: mode === "daily" ? "bar" : "line",
                  showSymbol: points.length < 3,
                  barMaxWidth: 28,
                  itemStyle: { color },
                  lineStyle: { width: 2.5 },
                  areaStyle:
                    mode === "cumulative"
                      ? { color, opacity: 0.08 }
                      : undefined,
                  data: points.map((p) =>
                    mode === "daily" ? p.volume : p.cumulativeVolume,
                  ),
                },
              ],
        },
        { notMerge: true },
      );
    };
    draw();
    const observer = new MutationObserver(draw);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class", "style"],
    });
    return () => observer.disconnect();
  }, [points, mode, rate]);
  return (
    <div
      ref={container}
      className="stats-trend-chart"
      role="img"
      aria-label={
        mode === "launches"
          ? "Daily launches as bars and total launches as a line. Exact values are in the chart data table below."
          : `${mode === "daily" ? "Daily" : "Cumulative"} trading volume. Exact values are in the chart data table below.`
      }
    />
  );
}

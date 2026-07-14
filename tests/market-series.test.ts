import { describe, expect, it } from "vitest";
import { buildMarketChartSeries } from "../lib/market-series";
import type { AppState } from "../lib/types";

function bar(time: string, close: number): AppState["marketBars"][number] {
  return {
    id: time,
    ticker: "NVDA",
    interval: "1m",
    barTime: time,
    open: String(close),
    high: String(close),
    low: String(close),
    close: String(close),
    vwap: null,
    volume: "1",
    source: "test",
    fetchedAt: "2026-07-14T12:00:00.000Z",
    createdAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
  };
}

describe("market chart series", () => {
  it("keeps only the last close for each trading day", () => {
    const result = buildMarketChartSeries([
      bar("2026-07-13T14:30:00.000Z", 100),
      bar("2026-07-13T20:00:00.000Z", 102),
      bar("2026-07-14T20:00:00.000Z", 105),
    ], "1D");
    expect(result.map((row) => [row.period, row.price])).toEqual([
      ["2026-07-13", 102],
      ["2026-07-14", 105],
    ]);
  });

  it("rolls daily closes into Monday-based weekly closes", () => {
    const result = buildMarketChartSeries([
      bar("2026-07-10T20:00:00.000Z", 99),
      bar("2026-07-13T20:00:00.000Z", 102),
      bar("2026-07-17T20:00:00.000Z", 108),
    ], "1W");
    expect(result.map((row) => [row.period, row.price])).toEqual([
      ["2026-07-06", 99],
      ["2026-07-13", 108],
    ]);
  });

  it("keeps a visible intraday trend when only one trading day is available", () => {
    const result = buildMarketChartSeries([
      bar("2026-07-14T14:30:00.000Z", 100),
      bar("2026-07-14T16:00:00.000Z", 103),
      bar("2026-07-14T20:00:00.000Z", 101),
    ], "1D");
    expect(result.map((row) => [row.period, row.price, row.resolution])).toEqual([
      ["2026-07-14T14:30:00.000Z", 100, "intraday"],
      ["2026-07-14T16:00:00.000Z", 103, "intraday"],
      ["2026-07-14T20:00:00.000Z", 101, "intraday"],
    ]);
  });
});

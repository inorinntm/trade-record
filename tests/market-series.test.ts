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

function ohlc(time: string, open: number, high: number, low: number, close: number): AppState["marketBars"][number] {
  return { ...bar(time, close), open: String(open), high: String(high), low: String(low) };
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

  it("aggregates complete daily OHLC candles", () => {
    const result = buildMarketChartSeries([
      ohlc("2026-07-13T14:30:00.000Z", 100, 104, 98, 102),
      ohlc("2026-07-13T20:00:00.000Z", 102, 107, 101, 105),
      ohlc("2026-07-14T20:00:00.000Z", 106, 110, 103, 108),
    ], "1D");
    expect(result[0]).toMatchObject({ period: "2026-07-13", open: 100, high: 107, low: 98, close: 105, price: 105 });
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

  it("aggregates complete weekly OHLC candles", () => {
    const first = { ...ohlc("2026-07-13T20:00:00.000Z", 100, 106, 96, 104), interval: "1d" };
    const second = { ...ohlc("2026-07-17T20:00:00.000Z", 104, 111, 102, 109), interval: "1d" };
    const third = { ...ohlc("2026-07-20T20:00:00.000Z", 110, 114, 105, 107), interval: "1d" };
    const result = buildMarketChartSeries([first, second, third], "1W");
    expect(result[0]).toMatchObject({ period: "2026-07-13", open: 100, high: 111, low: 96, close: 109 });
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

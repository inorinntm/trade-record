import type { AppState } from "./types";

export type MarketChartInterval = "1D" | "1W";

export type MarketChartPoint = {
  time: string;
  period: string;
  open: number;
  high: number;
  low: number;
  close: number;
  price: number;
  fetchedAt: string;
  resolution: "intraday" | "daily" | "weekly";
};

type MarketBar = AppState["marketBars"][number];

function dayKey(value: string) {
  return value.slice(0, 10);
}

function weekKey(value: string) {
  const date = new Date(`${dayKey(value)}T00:00:00.000Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

function candle(
  bars: MarketBar[],
  period: string,
  resolution: MarketChartPoint["resolution"],
): MarketChartPoint {
  const first = bars[0];
  const last = bars.at(-1)!;
  const open = Number(first.open);
  const close = Number(last.close);
  const high = Math.max(...bars.map((bar) => Number(bar.high)));
  const low = Math.min(...bars.map((bar) => Number(bar.low)));
  return {
    time: last.barTime,
    period,
    open,
    high: Math.max(high, open, close),
    low: Math.min(low, open, close),
    close,
    price: close,
    fetchedAt: last.fetchedAt,
    resolution,
  };
}

function groupCandles(
  bars: MarketBar[],
  key: (bar: MarketBar) => string,
  resolution: MarketChartPoint["resolution"],
) {
  const groups = new Map<string, MarketBar[]>();
  for (const bar of bars) {
    const period = key(bar);
    const rows = groups.get(period) ?? [];
    rows.push(bar);
    groups.set(period, rows);
  }
  return [...groups.entries()].map(([period, rows]) => candle(rows, period, resolution));
}

function intradayPoints(bars: MarketBar[]): MarketChartPoint[] {
  // Aggregate instead of sampling so every source bar still contributes to
  // the displayed candle's open, high, low and close.
  const maximumPoints = 160;
  const chunkSize = Math.max(1, Math.ceil(bars.length / maximumPoints));
  const points: MarketChartPoint[] = [];
  for (let index = 0; index < bars.length; index += chunkSize) {
    const rows = bars.slice(index, index + chunkSize);
    points.push(candle(rows, rows.at(-1)!.barTime, "intraday"));
  }
  return points;
}

/**
 * Builds real OHLC candles. Daily history is preferred when available;
 * legacy one-day minute data remains visible as aggregated intraday candles.
 */
export function buildMarketChartSeries(
  bars: AppState["marketBars"],
  interval: MarketChartInterval,
): MarketChartPoint[] {
  const valid = [...bars]
    .filter((bar) => [bar.open, bar.high, bar.low, bar.close].every((value) => Number.isFinite(Number(value))))
    .sort((left, right) => left.barTime.localeCompare(right.barTime));
  const storedDaily = valid.filter((bar) => bar.interval.toLowerCase() === "1d");
  const dailyInput = storedDaily.length >= 2 ? storedDaily : valid;
  const dailyPoints = groupCandles(dailyInput, (bar) => dayKey(bar.barTime), "daily");

  if (interval === "1D") {
    return dailyPoints.length >= 2 ? dailyPoints : intradayPoints(valid);
  }

  const weeklyGroups = new Map<string, MarketChartPoint[]>();
  for (const point of dailyPoints) {
    const period = weekKey(point.time);
    const rows = weeklyGroups.get(period) ?? [];
    rows.push(point);
    weeklyGroups.set(period, rows);
  }
  const weeklyPoints = [...weeklyGroups.entries()].map(([period, rows]) => {
    const first = rows[0];
    const last = rows.at(-1)!;
    const open = first.open;
    const close = last.close;
    return {
      time: last.time,
      period,
      open,
      high: Math.max(...rows.map((row) => row.high), open, close),
      low: Math.min(...rows.map((row) => row.low), open, close),
      close,
      price: close,
      fetchedAt: last.fetchedAt,
      resolution: "weekly" as const,
    };
  });
  if (weeklyPoints.length >= 2) return weeklyPoints;
  if (dailyPoints.length >= 2) return dailyPoints;
  return intradayPoints(valid);
}

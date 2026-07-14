import type { AppState } from "./types";

export type MarketChartInterval = "1D" | "1W";

export type MarketChartPoint = {
  time: string;
  period: string;
  price: number;
  fetchedAt: string;
  resolution: "intraday" | "daily" | "weekly";
};

function dayKey(value: string) {
  return value.slice(0, 10);
}

function weekKey(value: string) {
  const date = new Date(`${dayKey(value)}T00:00:00.000Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
}

function intradayPoints(bars: AppState["marketBars"]): MarketChartPoint[] {
  // Keep charts responsive if a provider later returns more than a few hundred
  // points. Always retain the last point so the visible trend ends correctly.
  const maximumPoints = 160;
  const step = Math.max(1, Math.ceil(bars.length / maximumPoints));
  return bars
    .filter((_bar, index) => index % step === 0 || index === bars.length - 1)
    .map((bar) => ({
      time: bar.barTime,
      period: bar.barTime,
      price: Number(bar.close),
      fetchedAt: bar.fetchedAt,
      resolution: "intraday" as const,
    }));
}

/**
 * Prefers daily/weekly closes when enough history exists. Legacy syncs only
 * stored one trading day's minute bars; collapsing those bars to one daily
 * close made the line invisible, so the chart falls back to that intraday
 * trend until the daily history provider has supplied multiple dates.
 */
export function buildMarketChartSeries(
  bars: AppState["marketBars"],
  interval: MarketChartInterval,
): MarketChartPoint[] {
  const valid = [...bars]
    .filter((bar) => Number.isFinite(Number(bar.close)))
    .sort((left, right) => left.barTime.localeCompare(right.barTime));
  const storedDaily = valid.filter((bar) => bar.interval.toLowerCase() === "1d");
  const dailyInput = storedDaily.length >= 2 ? storedDaily : valid;
  const daily = new Map<string, AppState["marketBars"][number]>();
  for (const bar of dailyInput) daily.set(dayKey(bar.barTime), bar);

  const dailyPoints = [...daily.entries()].map(([period, bar]) => ({
    time: bar.barTime,
    period,
    price: Number(bar.close),
    fetchedAt: bar.fetchedAt,
    resolution: "daily" as const,
  }));
  if (interval === "1D") {
    return dailyPoints.length >= 2 ? dailyPoints : intradayPoints(valid);
  }

  const weekly = new Map<string, MarketChartPoint>();
  for (const point of dailyPoints) weekly.set(weekKey(point.time), point);
  const weeklyPoints = [...weekly.entries()].map(([period, point]) => ({
    ...point,
    period,
    resolution: "weekly" as const,
  }));
  if (weeklyPoints.length >= 2) return weeklyPoints;
  if (dailyPoints.length >= 2) return dailyPoints;
  return intradayPoints(valid);
}

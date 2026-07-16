import Decimal from "decimal.js";

export type DailyAccountPerformanceLike = {
  currency: string;
  reportDate: string;
  fromDate: string;
  toDate: string;
  dailyPnl: string | number;
  realized: string | number;
  changeInUnrealized: string | number;
  commissions: string | number;
  dividends: string | number;
  interest: string | number;
  fees: string | number;
  fxTranslation: string | number;
  other: string | number;
};

export type DashboardChartPeriod = "7D" | "30D" | "90D" | "YTD" | "ALL";

export const dashboardChartPeriods: Array<{ value: DashboardChartPeriod; label: string }> = [
  { value: "7D", label: "7天" },
  { value: "30D", label: "30天" },
  { value: "90D", label: "90天" },
  { value: "YTD", label: "今年" },
  { value: "ALL", label: "全部" },
];

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);

export function dashboardPeriodStart(period: DashboardChartPeriod, asOf = new Date()): number | null {
  if (period === "ALL") return null;
  if (period === "YTD") return Date.UTC(asOf.getUTCFullYear(), 0, 1);
  const days = period === "7D" ? 7 : period === "30D" ? 30 : 90;
  return asOf.getTime() - days * 86_400_000;
}

export function filterDashboardPeriod<T>(
  rows: readonly T[],
  period: DashboardChartPeriod,
  dateOf: (row: T) => string,
  asOf = new Date(),
): T[] {
  const start = dashboardPeriodStart(period, asOf);
  if (start === null) return [...rows];
  const end = asOf.getTime();
  return rows.filter((row) => {
    const value = dateOf(row);
    const normalized = /^\d{8}$/.test(value)
      ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00.000Z`
      : /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value;
    const timestamp = new Date(normalized).getTime();
    return Number.isFinite(timestamp) && timestamp >= start && timestamp <= end;
  });
}

/**
 * Uses only one-day Change in NAV rows. Flex reports can contain both daily
 * rows and an overlapping period-total row, so summing every row would count
 * the same P&L twice.
 */
export function summarizeIbkrAccountPerformance(rows: DailyAccountPerformanceLike[], currency: string) {
  const daily = rows
    .filter((row) => row.currency.toUpperCase() === currency.toUpperCase() && row.fromDate === row.toDate)
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  if (!daily.length) return null;

  const sum = (field: keyof Pick<DailyAccountPerformanceLike,
    "dailyPnl" | "realized" | "changeInUnrealized" | "commissions" | "dividends" | "interest" | "fees" | "fxTranslation" | "other">) =>
    daily.reduce((total, row) => total.plus(row[field]), new Decimal(0));
  const commissions = sum("commissions");
  const fees = sum("fees");

  return {
    fromDate: daily[0].reportDate,
    toDate: daily.at(-1)!.reportDate,
    reportDays: daily.length,
    totalPnl: sum("dailyPnl").toString(),
    realized: sum("realized").toString(),
    changeInUnrealized: sum("changeInUnrealized").toString(),
    // A few Flex layouts export expenses as positive magnitudes. Normalize
    // them to negative chart values while preserving already-negative values.
    commissions: (commissions.gt(0) ? commissions.neg() : commissions).toString(),
    fees: (fees.gt(0) ? fees.neg() : fees).toString(),
    other: sum("dividends").plus(sum("interest")).plus(sum("fxTranslation")).plus(sum("other")).toString(),
  };
}

export function reconcileStrategyPerformance<T extends { pnl: number }>(rows: T[], accountPnl: Decimal.Value) {
  const attributed = rows.reduce((total, row) => total.plus(row.pnl), new Decimal(0));
  const residual = d(accountPnl).minus(attributed).toDecimalPlaces(2);
  return {
    attributed: attributed.toDecimalPlaces(2).toNumber(),
    residual: residual.toNumber(),
    // The residual is a reconciliation item, not a strategy. Keep it out of
    // the strategy series so the chart never suggests otherwise.
    rows,
  };
}

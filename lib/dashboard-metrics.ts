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

export type ConvertibleDailyAccountPerformanceLike = DailyAccountPerformanceLike & {
  startingNav: string | number;
  endingNav: string | number;
  externalFlows: string | number;
};

export type HistoricalFxRateLike = {
  executedAtUtc: string;
  fxRate: string | number;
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

const convertibleMoneyFields: Array<keyof Pick<ConvertibleDailyAccountPerformanceLike,
  "startingNav" | "endingNav" | "externalFlows" | "dailyPnl" | "realized" | "changeInUnrealized" | "commissions" | "dividends" | "interest" | "fees" | "fxTranslation" | "other">> = [
  "startingNav", "endingNav", "externalFlows", "dailyPnl", "realized", "changeInUnrealized", "commissions",
  "dividends", "interest", "fees", "fxTranslation", "other",
];

function flexReportTimestamp(value: string): number {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 8) return Number.NaN;
  return Date.UTC(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)), 16);
}

export function usdHkdRateForReportDate(rates: readonly HistoricalFxRateLike[], reportDate: string): number | null {
  const target = flexReportTimestamp(reportDate);
  if (!Number.isFinite(target)) return null;
  const candidates = rates.map((item) => ({
    rate: Number(item.fxRate),
    timestamp: new Date(item.executedAtUtc).getTime(),
  })).filter((item) => Number.isFinite(item.rate) && item.rate >= 6 && item.rate <= 10 && Number.isFinite(item.timestamp))
    .sort((left, right) => Math.abs(left.timestamp - target) - Math.abs(right.timestamp - target));
  return candidates[0]?.rate ?? null;
}

export function normalizeDailyPerformanceCurrency<T extends ConvertibleDailyAccountPerformanceLike>(
  rows: readonly T[],
  targetCurrency: string,
  rates: readonly HistoricalFxRateLike[],
): Array<T & { convertedFromCurrency?: string; conversionRate?: number }> {
  const target = targetCurrency.toUpperCase();
  return rows.flatMap((row) => {
    const source = row.currency.toUpperCase();
    if (source === target) return [{ ...row, currency: target }];
    if (!([source, target].every((currency) => currency === "USD" || currency === "HKD"))) return [];
    const rate = usdHkdRateForReportDate(rates, row.reportDate);
    if (!rate) return [];
    const converted = { ...row } as T & { convertedFromCurrency?: string; conversionRate?: number };
    for (const field of convertibleMoneyFields) {
      const value = d(row[field]);
      converted[field] = (source === "HKD" && target === "USD" ? value.div(rate) : value.mul(rate)).toString() as T[typeof field];
    }
    converted.currency = target;
    converted.convertedFromCurrency = source;
    converted.conversionRate = rate;
    return [converted];
  });
}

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

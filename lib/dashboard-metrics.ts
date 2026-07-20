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

export type AccountNavSnapshotLike = {
  provider: string;
  currency: string;
  netLiquidation: string | number;
  reportDate: string;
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

/**
 * Removes history before the latest unexplained account reset. Paper accounts
 * are frequently reset or have their base currency changed; without an
 * explicit cash-flow entry that discontinuity is not investment P&L.
 */
export function selectContinuousPerformanceSegment<T extends ConvertibleDailyAccountPerformanceLike>(rows: readonly T[]): T[] {
  const sorted = [...rows].sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  let segmentStart = 0;
  sorted.forEach((row, index) => {
    const startingNav = d(row.startingNav).abs();
    const endingNav = d(row.endingNav).abs();
    if (startingNav.lt(100)) return;
    const externalFlows = d(row.externalFlows).abs();
    const hasRecordedFlow = externalFlows.gt(Decimal.max(1, startingNav.mul(0.01)));
    const navRatio = endingNav.div(startingNav);
    const discontinuity = navRatio.lt(0.35) || navRatio.gt(3.5);
    if (!hasRecordedFlow && discontinuity && d(row.dailyPnl).abs().gte(startingNav.mul(0.65))) segmentStart = index + 1;
  });
  return sorted.slice(segmentStart);
}

export function prepareAccountPerformanceRows<T extends ConvertibleDailyAccountPerformanceLike>(
  rows: readonly T[],
  targetCurrency: string,
  rates: readonly HistoricalFxRateLike[],
  accountMode: "live" | "paper",
) {
  const daily = rows.filter((row) => row.fromDate === row.toDate);
  // A Paper base-currency change starts a new history. Converting the old
  // segment would make that reset look like genuine account performance.
  const normalized = accountMode === "paper"
    ? daily.filter((row) => row.currency.toUpperCase() === targetCurrency.toUpperCase()).map((row) => ({ ...row, currency: targetCurrency.toUpperCase() }))
    : normalizeDailyPerformanceCurrency(daily, targetCurrency, rates);
  return selectContinuousPerformanceSegment(normalized);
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
export function summarizeIbkrAccountPerformance(
  rows: ConvertibleDailyAccountPerformanceLike[],
  currency: string,
  currentSnapshot?: AccountNavSnapshotLike | null,
) {
  const daily = rows
    .filter((row) => row.currency.toUpperCase() === currency.toUpperCase() && row.fromDate === row.toDate)
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  if (!daily.length) return null;

  const sum = (field: keyof Pick<DailyAccountPerformanceLike,
    "dailyPnl" | "realized" | "changeInUnrealized" | "commissions" | "dividends" | "interest" | "fees" | "fxTranslation" | "other">) =>
    daily.reduce((total, row) => total.plus(row[field]), new Decimal(0));
  const commissions = sum("commissions");
  const fees = sum("fees");
  const first = daily[0];
  const last = daily.at(-1)!;
  const liveNetLiquidation = Number(currentSnapshot?.netLiquidation);
  const usesLiveSnapshot = currentSnapshot?.provider === "ibkr-live"
    && currentSnapshot.currency.toUpperCase() === currency.toUpperCase()
    && currentSnapshot.reportDate >= last.reportDate
    && Number.isFinite(liveNetLiquidation);
  const totalPnl = usesLiveSnapshot
    ? new Decimal(liveNetLiquidation).minus(first.startingNav).minus(daily.reduce((total, row) => total.plus(row.externalFlows), new Decimal(0)))
    : sum("dailyPnl");

  return {
    fromDate: daily[0].reportDate,
    toDate: daily.at(-1)!.reportDate,
    reportDays: daily.length,
    totalPnl: totalPnl.toString(),
    realized: sum("realized").toString(),
    changeInUnrealized: sum("changeInUnrealized").toString(),
    // A few Flex layouts export expenses as positive magnitudes. Normalize
    // them to negative chart values while preserving already-negative values.
    commissions: (commissions.gt(0) ? commissions.neg() : commissions).toString(),
    fees: (fees.gt(0) ? fees.neg() : fees).toString(),
    other: sum("dividends").plus(sum("interest")).plus(sum("fxTranslation")).plus(sum("other")).toString(),
    usesLiveSnapshot,
    latestNav: usesLiveSnapshot ? String(liveNetLiquidation) : String(last.endingNav),
  };
}

export function dashboardNavChange(
  rows: ConvertibleDailyAccountPerformanceLike[],
  currency: string,
  currentSnapshot?: AccountNavSnapshotLike | null,
) {
  const daily = rows
    .filter((row) => row.currency.toUpperCase() === currency.toUpperCase() && row.fromDate === row.toDate)
    .sort((left, right) => left.reportDate.localeCompare(right.reportDate));
  if (!daily.length) return null;
  const first = daily[0];
  const last = daily.at(-1)!;
  const liveNetLiquidation = Number(currentSnapshot?.netLiquidation);
  const useLiveSnapshot = currentSnapshot?.provider === "ibkr-live"
    && currentSnapshot.currency.toUpperCase() === currency.toUpperCase()
    && currentSnapshot.reportDate >= last.reportDate
    && Number.isFinite(liveNetLiquidation);
  const endingNav = useLiveSnapshot ? liveNetLiquidation : last.endingNav;
  return new Decimal(endingNav).minus(first.startingNav).toString();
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

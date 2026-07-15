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

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);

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
    rows: residual.abs().lt(0.005)
      ? rows
      : [...rows, { name: "未归因 / 账户其他", pnl: residual.toNumber() }],
  };
}

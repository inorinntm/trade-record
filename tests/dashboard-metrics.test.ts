import { describe, expect, it } from "vitest";
import { dashboardNavChange, filterDashboardPeriod, normalizeDailyPerformanceCurrency, prepareAccountPerformanceRows, reconcileStrategyPerformance, summarizeIbkrAccountPerformance } from "../lib/dashboard-metrics";

const row = (date: string, dailyPnl: number, commissions: number) => ({
  currency: "USD", reportDate: date, fromDate: date, toDate: date,
  startingNav: 1000, endingNav: 1000 + dailyPnl, externalFlows: 0,
  dailyPnl, realized: dailyPnl, changeInUnrealized: 0, commissions,
  dividends: 0, interest: 0, fees: 0, fxTranslation: 0, other: 0,
});

describe("dashboard account metrics", () => {
  it("uses non-overlapping IBKR daily Change in NAV rows", () => {
    const summary = summarizeIbkrAccountPerformance([
      row("20260710", 5, -0.25),
      row("20260711", -2, -0.25),
      { ...row("20260711", 3, -0.5), fromDate: "20260710" },
    ], "USD");
    expect(summary).toMatchObject({ reportDays: 2, totalPnl: "3", commissions: "-0.5" });
  });

  it("keeps the account reconciliation residual out of the strategy bars", () => {
    const result = reconcileStrategyPerformance([{ name: "Core", pnl: 4 }, { name: "Swing", pnl: -1 }], 5);
    expect(result.residual).toBe(2);
    expect(result.rows.reduce((sum, item) => sum + item.pnl, 0)).toBe(3);
    expect(result.rows.map((item) => item.name)).toEqual(["Core", "Swing"]);
  });

  it("filters every dashboard series with the same selected period", () => {
    const rows = [{ date: "2026-06-01" }, { date: "2026-07-10" }, { date: "2026-07-15" }];
    const result = filterDashboardPeriod(rows, "7D", (item) => item.date, new Date("2026-07-16T12:00:00Z"));
    expect(result).toEqual([{ date: "2026-07-10" }, { date: "2026-07-15" }]);
  });

  it("converts a historical HKD NAV row into the account's current USD display currency", () => {
    const converted = normalizeDailyPerformanceCurrency([{
      ...row("20260710", 5.886916907, -1), currency: "HKD",
      startingNav: 10000, endingNav: 10005.886916907, externalFlows: 0,
    }], "USD", [{ executedAtUtc: "2026-07-10T13:30:00Z", fxRate: 7.8397 }]);
    expect(converted).toHaveLength(1);
    expect(converted[0]).toMatchObject({ currency: "USD", convertedFromCurrency: "HKD", conversionRate: 7.8397 });
    expect(Number(converted[0].endingNav)).toBeCloseTo(1276.3099, 3);
  });

  it("starts Paper performance after an unexplained account reset", () => {
    const prepared = prepareAccountPerformanceRows([
      { ...row("20260713", -123713.5, -1), startingNav: 127566.1, endingNav: 3852.6 },
      { ...row("20260714", -5.44, -1), startingNav: 3852.6, endingNav: 3847.16 },
      { ...row("20260715", 13.16, -1), startingNav: 3847.16, endingNav: 3860.32 },
      { ...row("20260710", 48, -1), currency: "HKD", startingNav: 1_000_000, endingNav: 1_000_048 },
    ], "USD", [], "paper");
    expect(prepared.map((item) => item.reportDate)).toEqual(["20260714", "20260715"]);
  });

  it("extends the current continuous NAV result with a live Gateway snapshot", () => {
    const summary = summarizeIbkrAccountPerformance([
      { ...row("20260714", -5.44, -1), startingNav: 3852.617, endingNav: 3847.177 },
      { ...row("20260715", 13.156, -1), startingNav: 3847.177, endingNav: 3860.333 },
    ], "USD", { provider: "ibkr-live", currency: "USD", netLiquidation: 3809.88, reportDate: "20260716" });
    expect(summary).toMatchObject({ usesLiveSnapshot: true, latestNav: "3809.88" });
    expect(Number(summary?.totalPnl)).toBeCloseTo(-42.737, 3);
  });

  it("calculates NAV change from the first baseline to the end of the selected range", () => {
    const selectedRange = [
      { ...row("20260710", 10, -1), startingNav: 1000, endingNav: 1010 },
      { ...row("20260711", 15, -1), startingNav: 1010, endingNav: 1025 },
      { ...row("20260712", -5, -1), startingNav: 1025, endingNav: 1020 },
    ];
    expect(dashboardNavChange(selectedRange, "USD")).toBe("20");
    expect(dashboardNavChange(selectedRange, "USD", {
      provider: "ibkr-live", currency: "USD", netLiquidation: 1032, reportDate: "20260713",
    })).toBe("32");
    expect(dashboardNavChange(selectedRange.slice(-1), "USD")).toBe("-5");
  });
});

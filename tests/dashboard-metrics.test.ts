import { describe, expect, it } from "vitest";
import { filterDashboardPeriod, reconcileStrategyPerformance, summarizeIbkrAccountPerformance } from "../lib/dashboard-metrics";

const row = (date: string, dailyPnl: number, commissions: number) => ({
  currency: "USD", reportDate: date, fromDate: date, toDate: date,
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
});

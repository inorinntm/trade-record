import { describe, expect, it } from "vitest";
import { buildMonthGrid, dateKeyInTimeZone, groupTradingDays, summarizeTradingDays, summarizeWeekdays } from "../lib/trading-calendar";

describe("trading calendar", () => {
  it("assigns closing trades to the Asia/Tokyo calendar day", () => {
    expect(dateKeyInTimeZone("2026-07-01T23:30:00.000Z")).toBe("2026-07-02");
  });

  it("groups multiple closed trades and joins review flags by trade id", () => {
    const records = [
      { id: "A", ticker: "NVDA", closedAt: "2026-07-02T01:00:00Z", pnlUsd: "20", pnlHkd: "156" },
      { id: "B", ticker: "AMD", closedAt: "2026-07-02T05:00:00Z", pnlUsd: "-5", pnlHkd: "-39" },
    ];
    const days = groupTradingDays(records, [{ tradeId: "B", ruleViolation: true }]);
    expect(days[0]).toMatchObject({ date: "2026-07-02", tradeCount: 2, pnlUsd: "15", reviewedCount: 1, violationCount: 1 });
  });

  it("builds a Monday-first month grid", () => {
    const cells = buildMonthGrid("2026-07");
    expect(cells.length % 7).toBe(0);
    expect(cells.findIndex((cell) => cell.day === 1)).toBe(2);
    expect(cells.filter((cell) => cell.day !== null)).toHaveLength(31);
  });

  it("summarizes exact daily pnl, streaks, and weekday totals", () => {
    const days = groupTradingDays([
      { id: "A", ticker: "NVDA", closedAt: "2026-07-06T05:00:00Z", pnlUsd: "10.1", pnlHkd: "78.78" },
      { id: "B", ticker: "AMD", closedAt: "2026-07-07T05:00:00Z", pnlUsd: "5.2", pnlHkd: "40.56" },
      { id: "C", ticker: "TSLA", closedAt: "2026-07-08T05:00:00Z", pnlUsd: "-3", pnlHkd: "-23.4" },
    ], []);
    const summary = summarizeTradingDays(days);
    expect(summary.netUsd).toBe("12.3");
    expect(summary.maxWinStreak).toBe(2);
    expect(summary.maxLossStreak).toBe(1);
    expect(summarizeWeekdays(days).find((row) => row.label === "周一")?.pnlUsd).toBe(10.1);
  });

  it("uses the selected currency field for day signs, best day, and streaks", () => {
    const days = groupTradingDays([
      { id: "A", ticker: "A", closedAt: "2026-07-06T05:00:00Z", pnlUsd: "10", pnlHkd: "-78" },
      { id: "B", ticker: "B", closedAt: "2026-07-07T05:00:00Z", pnlUsd: "-5", pnlHkd: "39" },
    ], []);
    const summary = summarizeTradingDays(days, "pnlHkd");
    expect(summary.greenDays).toBe(1);
    expect(summary.redDays).toBe(1);
    expect(summary.bestDay?.date).toBe("2026-07-07");
  });
});

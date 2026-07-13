import { describe, expect, it } from "vitest";
import { buildPerformanceRecords, filterPerformancePeriod, summarizePerformance, type PerformanceRecord, type PerformanceTradeLike } from "../lib/performance";

const trade = (id: string, direction: "Long" | "Short" = "Long"): PerformanceTradeLike => ({ id, ticker: id, strategy: "Swing", direction, fxRate: "7.8" });
const fill = (id: string, tradeId: string, side: "BUY" | "SELL", quantity: number, price: number, date: string) => ({ id, tradeId, side, quantity: String(quantity), fillPrice: String(price), commission: "0", fxRate: "7.8", executedAtUtc: date });

function record(id: string, pnlUsd: number, closedAt: string, holdingMs = 86_400_000): PerformanceRecord {
  return { id, ticker: id, strategy: "Swing", direction: "Long", openedAt: new Date(new Date(closedAt).getTime() - holdingMs).toISOString(), closedAt, holdingMs, fillCount: 2, pnlUsd: String(pnlUsd), pnlHkd: String(pnlUsd * 7.8), returnPercent: String(pnlUsd / 10), entryNotionalUsd: "1000", commissionsUsd: "1", closingFxRate: "7.8", ambiguous: false };
}

describe("complete-trade performance", () => {
  it("calculates one partial-entry and partial-exit lifecycle", () => {
    const records = buildPerformanceRecords([trade("NVDA")], [
      fill("1", "NVDA", "BUY", 10, 100, "2026-01-01T14:00:00Z"),
      fill("2", "NVDA", "BUY", 5, 102, "2026-01-01T15:00:00Z"),
      fill("3", "NVDA", "SELL", 8, 105, "2026-01-02T14:00:00Z"),
      fill("4", "NVDA", "SELL", 7, 106, "2026-01-02T15:00:00Z"),
    ]);
    expect(records).toHaveLength(1);
    expect(Number(records[0].pnlUsd)).toBeCloseTo(72, 8);
    expect(Number(records[0].pnlHkd)).toBeCloseTo(561.6, 8);
    expect(records[0].fillCount).toBe(4);
    expect(records[0].ambiguous).toBe(false);
  });

  it("calculates a closed short lifecycle and ignores open trades", () => {
    const records = buildPerformanceRecords([trade("SHORT", "Short"), trade("OPEN")], [
      fill("1", "SHORT", "SELL", 10, 100, "2026-01-01T14:00:00Z"),
      fill("2", "SHORT", "BUY", 10, 90, "2026-01-02T14:00:00Z"),
      fill("3", "OPEN", "BUY", 5, 20, "2026-01-03T14:00:00Z"),
    ]);
    expect(records).toHaveLength(1);
    expect(records[0].direction).toBe("Short");
    expect(Number(records[0].pnlUsd)).toBeCloseTo(100, 8);
  });

  it("summarizes wins, losses, profit factor, expectancy, payoff and drawdown", () => {
    const summary = summarizePerformance([
      record("A", 100, "2026-01-01T00:00:00Z"),
      record("B", -40, "2026-01-02T00:00:00Z"),
      record("C", 20, "2026-01-03T00:00:00Z"),
    ]);
    expect(summary.tradeCount).toBe(3);
    expect(summary.wins).toBe(2);
    expect(summary.losses).toBe(1);
    expect(Number(summary.netPnlUsd)).toBe(80);
    expect(Number(summary.winRate)).toBeCloseTo(2 / 3, 8);
    expect(Number(summary.profitFactorUsd)).toBe(3);
    expect(Number(summary.expectancyUsd)).toBeCloseTo(80 / 3, 8);
    expect(Number(summary.payoffRatioUsd)).toBe(1.5);
    expect(Number(summary.maxDrawdownUsd)).toBe(40);
  });

  it("filters closed trades by period and excludes ambiguous reversals from metrics", () => {
    const old = record("OLD", 10, "2025-01-01T00:00:00Z");
    const recent = record("NEW", 20, "2026-07-01T00:00:00Z");
    const ambiguous = { ...record("REV", 500, "2026-07-02T00:00:00Z"), ambiguous: true };
    expect(filterPerformancePeriod([old, recent, ambiguous], "30D", new Date("2026-07-13T00:00:00Z"))).toHaveLength(2);
    const summary = summarizePerformance([recent, ambiguous]);
    expect(summary.tradeCount).toBe(1);
    expect(summary.excludedAmbiguous).toBe(1);
    expect(Number(summary.netPnlUsd)).toBe(20);
  });
});

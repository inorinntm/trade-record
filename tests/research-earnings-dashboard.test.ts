import { describe, expect, it } from "vitest";
import { buildEarningsDashboard } from "../lib/research/earnings-dashboard";

describe("earnings dashboard", () => {
  it("extracts source-backed headline metrics and produces a non-trading quality rating", () => {
    const dashboard = buildEarningsDashboard({
      ticker: "MSFT",
      title: "Microsoft FY2026 Q3 Earnings Release",
      rawText: [
        "Revenue was $82.9 billion and increased 18% (up 15% in constant currency)",
        "Operating income was $38.4 billion and increased 20%",
        "Net income was $31.8 billion and increased 23% on a GAAP basis",
        "Diluted earnings per share was $4.27 and increased 23% on a GAAP basis",
        "Company gross margin percentage was 68%, down year-over-year",
        "Azure and other cloud services revenue increased 40%",
      ].join("\n"),
    });

    expect(dashboard.periodLabel).toBe("FY2026 Q3");
    expect(dashboard.metrics.find((metric) => metric.key === "REVENUE")).toMatchObject({ value: "$82.9B", growthPercent: 18 });
    expect(dashboard.metrics.find((metric) => metric.key === "EPS")).toMatchObject({ value: "$4.27", growthPercent: 23, basis: "GAAP" });
    expect(dashboard.metrics.find((metric) => metric.key === "BUSINESS_DRIVER")).toMatchObject({ label: "Azure", growthPercent: 40 });
    expect(dashboard.rating.score).not.toBeNull();
    expect(dashboard.rating.grade).not.toBe("N/A");
    expect(dashboard.completeness).toBe(100);
  });

  it("does not invent a rating when comparable data is missing", () => {
    const dashboard = buildEarningsDashboard({ ticker: "TEST", title: "Quarterly update", rawText: "Management discussed product availability." });
    expect(dashboard.metrics).toEqual([]);
    expect(dashboard.rating).toMatchObject({ score: null, grade: "N/A", label: "数据不足" });
    expect(dashboard.missingCoreMetrics).toContain("营收");
  });

  it("handles a high-growth release with a segment driver and incomplete core statements", () => {
    const dashboard = buildEarningsDashboard({
      ticker: "NVDA",
      title: "NVIDIA Announces Financial Results for First Quarter Fiscal 2027",
      rawText: [
        "Record revenue of $81.6 billion, up 85% from a year ago",
        "Record Data Center revenue of $75.2 billion, up 92% from a year ago",
        "For the quarter, GAAP and non-GAAP gross margins were 74.9% and 75.0%, respectively.",
        "For the quarter, GAAP and non-GAAP earnings per diluted share were $2.39 and $1.87, respectively.",
      ].join("\n"),
    });

    expect(dashboard.metrics.find((metric) => metric.key === "REVENUE")).toMatchObject({ value: "$81.6B", growthPercent: 85 });
    expect(dashboard.metrics.find((metric) => metric.key === "BUSINESS_DRIVER")).toMatchObject({ label: "数据中心", value: "$75.2B", growthPercent: 92 });
    expect(dashboard.rating).toMatchObject({ grade: "A", label: "强劲" });
    expect(dashboard.missingCoreMetrics).toContain("营业利润");
  });
});

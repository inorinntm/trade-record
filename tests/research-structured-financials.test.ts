import { describe, expect, it, vi } from "vitest";
import {
  fetchStockAnalysisFinancials,
  generateFinancialAiAnalysis,
  parseStockAnalysisFinancials,
} from "../lib/research/structured-financials";

const embeddedFinancialHtml = `<html><script>const data={info:{ticker:"NVDA",nameFull:"NVIDIA Corporation"},curr:{financial:"USD"},financialData:{datekey:["2026-04-26","2026-01-25","2025-10-26","2025-07-27","2025-04-27"],fiscalYear:["2027","2026","2026","2026","2026"],fiscalQuarter:["Q1","Q4","Q3","Q2","Q1"],revenue:[81615000000,68127000000,57006000000,46743000000,44062000000],revenueGrowth:[.85228,.73215,.62494,.55603,.69183],grossProfit:[62000000000,50000000000,41000000000,33000000000,29000000000],operatingIncome:[53540000000,44290000000,36009000000,28444000000,21640000000],netIncome:[58310000000,42960000000,31910000000,26420000000,18800000000],epsDiluted:[2.39,1.76,1.3,1.08,.76],epsGrowth:[.9,.7,.6,.5,.45],fcf:[35000000000,29000000000,25000000000,21000000000,19000000000],fcfGrowth:[.85,1.24,.31,-.003,.74],grossMargin:[.7596,.744,.72,.706,.66],operatingMargin:[.655958,.650241,.631688,.608433,.491081],profitMargin:[.714587,.630587,.559766,.565261,.426104]},map:[]},lastUpdated:"2026-05-20";</script></html>`;

describe("Stock Analysis structured financials", () => {
  it("parses quarterly arrays into source-backed periods and a non-trading performance rating", () => {
    const result = parseStockAnalysisFinancials(embeddedFinancialHtml, {
      ticker: "nvda",
      sourceUrl: "https://stockanalysis.com/stocks/nvda/financials/?p=quarterly",
      fetchedAt: "2026-07-16T00:00:00.000Z",
    });

    expect(result).toMatchObject({ ticker: "NVDA", companyName: "NVIDIA Corporation", currency: "USD", periodType: "quarterly" });
    expect(result.periods).toHaveLength(5);
    expect(result.periods[0]).toMatchObject({ fiscalYear: "2027", fiscalQuarter: "Q1", revenue: 81_615_000_000, revenueGrowth: 0.85228 });
    expect(result.rating).toMatchObject({ grade: "A", label: "强劲" });
    expect(result.rating.methodology).toContain("不是股票评级");
    expect(result.source.lastUpdated).toBe("2026-05-20");
  });

  it("fetches the public quarterly page with a constrained ticker URL", async () => {
    const fetchImpl = vi.fn(async () => new Response(embeddedFinancialHtml, { status: 200 }));
    const result = await fetchStockAnalysisFinancials("NVDA", { fetchImpl, now: new Date("2026-07-16T00:00:00.000Z") });

    expect(fetchImpl).toHaveBeenCalledWith("https://stockanalysis.com/stocks/nvda/financials/?p=quarterly", expect.objectContaining({ headers: expect.any(Object) }));
    expect(result.periods[0].epsDiluted).toBe(2.39);
  });

  it("fails closed when the expected structured block is missing", () => {
    expect(() => parseStockAnalysisFinancials("<html>not found</html>", {
      ticker: "TEST",
      sourceUrl: "https://stockanalysis.com/stocks/test/financials/?p=quarterly",
    })).toThrow(/structured financial data/i);
  });

  it("keeps a company usable when growth and cash-flow fields are not published", () => {
    const sparseHtml = embeddedFinancialHtml
      .replace('ticker:"NVDA"', 'ticker:"POET"')
      .replace('nameFull:"NVIDIA Corporation"', 'nameFull:"POET Technologies Inc."')
      .replace(/,epsGrowth:\[[^\]]*\]/, "")
      .replace(/,fcf:\[[^\]]*\]/, "")
      .replace(/,fcfGrowth:\[[^\]]*\]/, "");
    const result = parseStockAnalysisFinancials(sparseHtml, {
      ticker: "POET",
      sourceUrl: "https://stockanalysis.com/stocks/poet/financials/?p=quarterly",
    });

    expect(result.periods[0]).toMatchObject({ epsDiluted: 2.39, epsGrowth: null, freeCashFlow: null, freeCashFlowGrowth: null });
    expect(result.rating.grade).toMatch(/[A-D]/);
  });

  it("rejects a response whose embedded ticker or CIK belongs to another company", () => {
    expect(() => parseStockAnalysisFinancials(embeddedFinancialHtml, {
      ticker: "AAPL",
      sourceUrl: "https://stockanalysis.com/stocks/aapl/financials/?p=quarterly",
    })).toThrow(/not AAPL/i);
    const identified = embeddedFinancialHtml.replace(
      'nameFull:"NVIDIA Corporation"',
      'nameFull:"NVIDIA Corporation",cik:"0001045810"',
    );
    expect(() => parseStockAnalysisFinancials(identified, {
      ticker: "NVDA",
      expectedCik: "0000320193",
      sourceUrl: "https://stockanalysis.com/stocks/nvda/financials/?p=quarterly",
    })).toThrow(/CIK does not match/i);
  });

  it("retries once when the AI provider returns truncated JSON", async () => {
    const financials = parseStockAnalysisFinancials(embeddedFinancialHtml, {
      ticker: "NVDA",
      sourceUrl: "https://stockanalysis.com/stocks/nvda/financials/?p=quarterly",
    });
    const valid = JSON.stringify({
      headline: "增长与现金流保持强劲",
      summary: "最近季度营收、利润率与自由现金流同步改善，但仍需观察高基数后的增速变化。",
      trend: "ACCELERATING",
      keyPoints: ["营收同比增长", "营业利润率提升", "自由现金流保持正向"],
      watchItems: ["关注下一季度增速"],
    });
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: "{\"headline\":\"被截断" }, finish_reason: "length" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: valid }, finish_reason: "stop" }], model: "deepseek-v4-flash" }), { status: 200 }));

    const result = await generateFinancialAiAnalysis({ financials, apiKey: "test-key", fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.analysis).toMatchObject({ trend: "ACCELERATING", headline: "增长与现金流保持强劲" });
  });
});

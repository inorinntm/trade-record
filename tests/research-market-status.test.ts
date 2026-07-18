import { describe, expect, it } from "vitest";
import {
  parseJsonResponse,
  parseMarketStatusOutput,
  recoverTruncatedMarketStatusOutput,
} from "../lib/research/ai/market-status-schema";

const validOutput = {
  marketState: "MIXED",
  headline: "通胀降温与地缘风险并存",
  summary: "已发布的通胀数据缓和了利率压力，但能源与地缘事件仍提高短期不确定性。",
  keyDrivers: [{
    title: "通胀数据",
    direction: "POSITIVE",
    explanation: "数据低于此前水平。",
    documentIds: ["doc-cpi"],
  }],
  crossAssetSignals: [{ assetClass: "US_EQUITIES", direction: "MIXED", explanation: "利率压力缓和，但风险溢价仍高。" }],
  watchItems: [{ title: "FOMC", eventAt: "2026-07-29T18:00:00.000Z", whyItMatters: "政策路径将被重新定价。", documentId: "doc-fomc" }],
  uncertainties: ["地缘事件缺少可验证的结束时间。"],
} as const;

describe("persistent market status AI output", () => {
  it("accepts JSON wrapped in an inexpensive model preface", () => {
    expect(parseJsonResponse("以下是分析结果：\n```json\n{\"marketState\":\"MIXED\"}\n```"))
      .toEqual({ marketState: "MIXED" });
  });

  it("accepts structured output backed by stored market documents", () => {
    expect(parseMarketStatusOutput(validOutput, new Set(["doc-cpi", "doc-fomc"]))).toMatchObject({ marketState: "MIXED" });
  });

  it("recovers complete market fields and drivers from a truncated JSON response", () => {
    const truncated = JSON.stringify(validOutput).slice(0, -70);
    expect(recoverTruncatedMarketStatusOutput(truncated, new Set(["doc-cpi", "doc-fomc"]), validOutput.watchItems))
      .toMatchObject({ marketState: "MIXED", headline: validOutput.headline, keyDrivers: validOutput.keyDrivers });
  });

  it("rejects invented source document ids", () => {
    expect(() => parseMarketStatusOutput(validOutput, new Set(["doc-cpi"]))).toThrow(/unknown source documents/i);
  });
});

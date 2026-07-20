import { describe, expect, it } from "vitest";
import {
  containsMarketPromptLeak,
  parseJsonResponse,
  parseMarketStatusOutput,
  recoverNaturalLanguageMarketStatus,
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

  it("removes prompt and schema instructions from a natural-language market summary", () => {
    const leaked = "我们分析当前市场状态。时间点是2026-07-18T19:20:12.010Z，来源窗口是过去7天及未来30天。综合来看，市场状态是MIXED（混合）：通胀数据降温支持风险偏好，但地缘政治紧张推高油价并增加通胀预期。市场仍在积极和消极因素之间摇摆。 headline: 需要简洁，不超过40汉字。 summary: 不超过300汉字。 keyDrivers: 最多4项，必须引用documentIds。";
    const recovered = recoverNaturalLanguageMarketStatus(leaked);
    expect(recovered).toMatchObject({ marketState: "MIXED" });
    expect(recovered?.summary).toContain("通胀数据降温");
    expect(containsMarketPromptLeak(recovered?.summary || "")).toBe(false);
    expect(recovered?.summary).not.toMatch(/headline|keyDrivers|documentIds|来源窗口/i);
  });
});

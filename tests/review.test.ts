import { describe, expect, it } from "vitest";
import { aiReviewSchema, parseReviewTags, quickReviewSchema, summarizeReviewInsights } from "../lib/review";

describe("lightweight trade reviews", () => {
  it("validates a preset quick review", () => {
    const review = quickReviewSchema.parse({ tradeId: "LIVE-NVDA-1", exitReason: "Stop", planAdherence: "Partial", quality: 3, emotionTag: "FOMO", mistakeTags: ["追价 / FOMO"], strengthTags: ["止损果断"], ruleViolation: true, summary: "追高后仍按止损离场。" });
    expect(review.quality).toBe(3);
    expect(review.mistakeTags).toEqual(["追价 / FOMO"]);
  });

  it("rejects AI output outside the controlled presets", () => {
    expect(() => aiReviewSchema.parse({ exitReason: "Panic", planAdherence: "Maybe", quality: 8, emotionTag: "Excited", mistakeTags: [], strengthTags: [], ruleViolation: false, summary: "" })).toThrow();
  });

  it("separates normal losses from rule-violation losses", () => {
    const records = [{ id: "A", pnlUsd: "-10" }, { id: "B", pnlUsd: "-5" }, { id: "C", pnlUsd: "20" }];
    const reviews = [
      { tradeId: "A", planAdherence: "Yes", ruleViolation: false, mistakeTags: "[]" },
      { tradeId: "B", planAdherence: "No", ruleViolation: true, mistakeTags: '["追价 / FOMO"]' },
      { tradeId: "C", planAdherence: "Yes", ruleViolation: false, mistakeTags: '["追价 / FOMO"]' },
    ];
    const summary = summarizeReviewInsights(records, reviews);
    expect(summary.normalLossCount).toBe(1);
    expect(summary.violationLossCount).toBe(1);
    expect(summary.planAdherenceRate).toBeCloseTo(2 / 3);
    expect(summary.mistakeRanking[0]).toEqual({ tag: "追价 / FOMO", count: 2 });
  });

  it("reads both JSON tags and older comma-separated values", () => {
    expect(parseReviewTags('["止损拖延","情绪化"]')).toEqual(["止损拖延", "情绪化"]);
    expect(parseReviewTags("止损拖延、情绪化")).toEqual(["止损拖延", "情绪化"]);
  });
});

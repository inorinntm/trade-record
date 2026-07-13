import { z } from "zod";

export const exitReasons = ["Target", "Stop", "Thesis Break", "Time Stop", "Manual", "Rebalance"] as const;
export const exitReasonLabel: Record<(typeof exitReasons)[number], string> = {
  Target: "目标止盈", Stop: "止损", "Thesis Break": "逻辑失效", "Time Stop": "时间止损", Manual: "主动退出", Rebalance: "再平衡",
};
export const planAdherenceOptions = ["Yes", "Partial", "No"] as const;
export const planAdherenceLabel: Record<(typeof planAdherenceOptions)[number], string> = { Yes: "按计划", Partial: "部分偏离", No: "未按计划" };
export const emotionTags = ["平静", "犹豫", "FOMO", "恐惧", "报复性交易"] as const;
export const mistakeTagOptions = ["追价 / FOMO", "过早止盈", "止损拖延", "仓位过大", "逆势交易", "频繁交易", "未按计划", "情绪化"] as const;
export const strengthTagOptions = ["按计划执行", "耐心等待", "仓位合理", "止损果断", "分批处理", "复盘及时"] as const;

export const quickReviewSchema = z.object({
  tradeId: z.string().trim().min(3).max(160),
  exitReason: z.enum(exitReasons),
  planAdherence: z.enum(planAdherenceOptions),
  quality: z.coerce.number().int().min(1).max(5),
  emotionTag: z.enum(emotionTags),
  mistakeTags: z.array(z.enum(mistakeTagOptions)).max(8),
  strengthTags: z.array(z.enum(strengthTagOptions)).max(6),
  ruleViolation: z.boolean(),
  summary: z.string().trim().max(1000),
});

export const aiReviewSchema = quickReviewSchema.omit({ tradeId: true });
export type QuickReviewInput = z.infer<typeof quickReviewSchema>;
export type AiReviewPreview = z.infer<typeof aiReviewSchema>;

export const aiReviewJsonSchema = {
  type: "object",
  properties: {
    exitReason: { type: "string", enum: exitReasons },
    planAdherence: { type: "string", enum: planAdherenceOptions },
    quality: { type: "integer", minimum: 1, maximum: 5 },
    emotionTag: { type: "string", enum: emotionTags },
    mistakeTags: { type: "array", maxItems: 8, items: { type: "string", enum: mistakeTagOptions } },
    strengthTags: { type: "array", maxItems: 6, items: { type: "string", enum: strengthTagOptions } },
    ruleViolation: { type: "boolean" },
    summary: { type: "string", description: "One concise Chinese sentence based only on facts stated by the user." },
  },
  required: ["exitReason", "planAdherence", "quality", "emotionTag", "mistakeTags", "strengthTags", "ruleViolation", "summary"],
  additionalProperties: false,
} as const;

export function parseReviewTags(value: string | null | undefined) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return value.split(/[、,，]/).map((item) => item.trim()).filter(Boolean);
  }
}

type ReviewLike = { tradeId: string; planAdherence: string; ruleViolation: boolean; mistakeTags: string };
type PerformanceLike = { id: string; pnlUsd: string };

export function summarizeReviewInsights(records: PerformanceLike[], reviews: ReviewLike[]) {
  const recordMap = new Map(records.map((record) => [record.id, record]));
  const included = reviews.filter((review) => recordMap.has(review.tradeId));
  const mistakeCounts = new Map<string, number>();
  for (const review of included) {
    for (const tag of parseReviewTags(review.mistakeTags)) mistakeCounts.set(tag, (mistakeCounts.get(tag) || 0) + 1);
  }
  const losses = included.filter((review) => Number(recordMap.get(review.tradeId)?.pnlUsd || 0) < 0);
  return {
    reviewedCount: included.length,
    pendingCount: Math.max(0, records.length - included.length),
    completionRate: records.length ? included.length / records.length : 0,
    planAdherenceRate: included.length ? included.filter((review) => review.planAdherence === "Yes").length / included.length : 0,
    violationCount: included.filter((review) => review.ruleViolation).length,
    violationLossCount: losses.filter((review) => review.ruleViolation).length,
    normalLossCount: losses.filter((review) => !review.ruleViolation).length,
    mistakeRanking: [...mistakeCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => ({ tag, count })),
  };
}

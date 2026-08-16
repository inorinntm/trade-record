export type ClaimReviewStatus = "PENDING" | "CONFIRMED" | "EDITED" | "REJECTED";

type ResearchClaimRelevanceInput = {
  claimText?: string | null;
  evidenceQuote?: string | null;
  topic?: string | null;
  materiality?: string | null;
};

const lowSignalPattern = /(?:\b(?:discount|coupon|promo(?:tion)?|giveaway|sweepstakes|membership savings?|games? coming|available to play|community event|merchandise|award nomination)\b|\bsave\s+\$?\d|促销|折扣|优惠券|会员.{0,8}(?:省|优惠)|游戏.{0,10}(?:上线|加入)|抽奖|赠品)/iu;

const outOfScopeTradingPattern = /(?:\b(?:buy|sell|hold) rating\b|\bprice target\b|\bupside potential\b|\bentry price\b|\bstop loss\b|\btechnical signal\b|买入评级|卖出评级|维持.{0,8}评级|目标价|上涨空间|入场价|止损|技术指标|交易信号)/iu;

const equityImpactPattern = /(?:\b(?:revenue|sales|bookings|backlog|remaining performance obligation|rpo|annual recurring revenue|arr|gross margin|operating margin|operating income|net income|profit|loss|earnings|eps|cash flow|free cash flow|capex|capital expenditures?|opex|costs?|guidance|outlook|forecast|dividend|share repurchase|buyback|debt|financing|capital raise|dilution|acquisition|merger|divest|contract|customer|subscriber|paid seats?|shipments?|production|capacity|supply|demand|pricing|market share|product launch|approval|clinical|regulat|antitrust|lawsuit|court|export controls?|tariffs?|sanctions?|tax|cyber|breach|outage|headcount|layoffs?|ceo|cfo|management change|azure|cloud|data cent(?:er|re)|semiconductor|chips?|gpu|ai infrastructure)\b|收入|营收|销售额|订单|积压订单|剩余履约义务|利润率|毛利|营业利润|净利润|亏损|每股收益|现金流|资本开支|运营开支|成本|业绩指引|展望|预测|股息|回购|债务|融资|增发|稀释|并购|收购|剥离|重大合同|客户流失|付费用户|出货|产能|供应|需求|定价|市场份额|重大产品|获批|临床|监管|反垄断|诉讼|法院|出口管制|关税|制裁|税收|网络攻击|数据泄露|宕机|裁员|员工人数|管理层变动|云业务|数据中心|半导体|芯片|人工智能基础设施)/iu;

/** Keeps the formal feed focused on statements that can plausibly change a public-equity view. */
export function isEquityResearchRelevantClaim(input: ResearchClaimRelevanceInput): boolean {
  const text = [input.claimText, input.topic, input.evidenceQuote].filter(Boolean).join("\n");
  if (!text.trim()) return false;
  if (outOfScopeTradingPattern.test(text)) return false;
  const hasImpactSignal = equityImpactPattern.test(text);
  if (lowSignalPattern.test(text) && !hasImpactSignal) return false;
  if (input.materiality === "LOW") return false;
  if (input.materiality === "CRITICAL" || input.materiality === "HIGH") return true;
  return hasImpactSignal;
}

export function canVerifyOfficialFactEvidence(input: {
  claimType: string | null | undefined;
  evidenceQuote: string | null | undefined;
  rawText: string;
  sourceLevel: string | null | undefined;
  isPrimarySource: boolean | number | null | undefined;
}): boolean {
  const evidence = input.evidenceQuote?.trim() ?? "";
  return input.claimType === "FACT"
    && input.sourceLevel === "A"
    && Boolean(input.isPrimarySource)
    && evidence.length > 0
    && input.rawText.includes(evidence);
}

export function isFormalResearchClaim(input: ResearchClaimRelevanceInput & { reviewStatus?: string | null }): boolean {
  if (input.reviewStatus !== "CONFIRMED" && input.reviewStatus !== "EDITED") return false;
  return input.claimText === undefined ? true : isEquityResearchRelevantClaim(input);
}

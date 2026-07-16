export type EarningsMetricKey =
  | "REVENUE"
  | "OPERATING_INCOME"
  | "NET_INCOME"
  | "EPS"
  | "GROSS_MARGIN"
  | "FREE_CASH_FLOW"
  | "CAPEX"
  | "BUSINESS_DRIVER";

export type EarningsMetric = {
  key: EarningsMetricKey;
  label: string;
  value: string;
  numericValue: number;
  unit: "USD_BILLION" | "USD_PER_SHARE" | "PERCENT";
  growthPercent: number | null;
  basis: "GAAP" | "NON_GAAP" | "REPORTED" | "GUIDANCE";
  evidence: string;
};

export type EarningsQualityRating = {
  score: number | null;
  grade: "A" | "B" | "C" | "D" | "N/A";
  label: string;
  rationale: string[];
};

export type EarningsDashboard = {
  periodLabel: string;
  metrics: EarningsMetric[];
  rating: EarningsQualityRating;
  completeness: number;
  positiveSignals: string[];
  watchItems: string[];
  missingCoreMetrics: string[];
};

type ClaimInput = { claimText: string; evidenceQuote?: string | null };

const coreMetricLabels: Record<Exclude<EarningsMetricKey, "FREE_CASH_FLOW" | "CAPEX" | "BUSINESS_DRIVER">, string> = {
  REVENUE: "营收",
  OPERATING_INCOME: "营业利润",
  NET_INCOME: "净利润",
  EPS: "摊薄 EPS",
  GROSS_MARGIN: "毛利率",
};

function cleanLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function uniqueLines(values: string[]): string[] {
  return [...new Set(values.map(cleanLine).filter((line) => line.length >= 8))];
}

function moneyValue(line: string): { value: number; display: string } | null {
  const english = line.match(/\$\s*([\d,.]+)\s*(trillion|billion|million|tn|bn|mn)?\b/i);
  if (english) {
    const raw = Number(english[1].replaceAll(",", ""));
    if (!Number.isFinite(raw)) return null;
    const unit = (english[2] || "").toLowerCase();
    const billions = unit === "trillion" || unit === "tn" ? raw * 1_000
      : unit === "million" || unit === "mn" ? raw / 1_000
        : raw;
    return { value: billions, display: `$${billions.toLocaleString("en-US", { maximumFractionDigits: 2 })}B` };
  }
  const chinese = line.match(/([\d,.]+)\s*(万亿|亿|百万)?\s*美元/);
  if (!chinese) return null;
  const raw = Number(chinese[1].replaceAll(",", ""));
  if (!Number.isFinite(raw)) return null;
  const unit = chinese[2] || "";
  const billions = unit === "万亿" ? raw * 1_000 : unit === "亿" ? raw / 10 : unit === "百万" ? raw / 1_000 : raw / 1_000_000_000;
  return { value: billions, display: `$${billions.toLocaleString("en-US", { maximumFractionDigits: 2 })}B` };
}

function percentageValue(line: string): { value: number; display: string } | null {
  const match = line.match(/(-?[\d.]+)\s*%/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? { value, display: `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })}%` } : null;
}

function epsValue(line: string): { value: number; display: string } | null {
  const english = line.match(/(?:earnings per (?:diluted )?share|diluted earnings per share|\bEPS\b)[^$\d-]*\$?\s*([\d.]+)/i);
  const chinese = line.match(/(?:摊薄|稀释)?每股收益(?:为|达到)?\s*([\d.]+)\s*美元/);
  const raw = english?.[1] ?? chinese?.[1];
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? { value, display: `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}` } : null;
}

function growthValue(line: string): number | null {
  const english = line.match(/\b(up|increased|grew|rose|down|decreased|declined|fell)\s+(?:by\s+)?([\d.]+)\s*%/i);
  if (english) {
    const value = Number(english[2]);
    if (!Number.isFinite(value)) return null;
    return /down|decreased|declined|fell/i.test(english[1]) ? -value : value;
  }
  const chinese = line.match(/(?:同比|较上年同期)?\s*(增长|上升|增加|下降|减少|下滑)\s*([\d.]+)\s*%/);
  if (!chinese) return null;
  const value = Number(chinese[2]);
  if (!Number.isFinite(value)) return null;
  return /下降|减少|下滑/.test(chinese[1]) ? -value : value;
}

function basisFor(line: string, guidance = false): EarningsMetric["basis"] {
  if (guidance) return "GUIDANCE";
  if (/non-gaap|非公认会计准则/i.test(line)) return "NON_GAAP";
  if (/\bgaap\b|公认会计准则/i.test(line)) return "GAAP";
  return "REPORTED";
}

function metricFromLine(key: EarningsMetricKey, label: string, line: string): EarningsMetric | null {
  if (key === "EPS") {
    const parsed = epsValue(line);
    return parsed ? { key, label, value: parsed.display, numericValue: parsed.value, unit: "USD_PER_SHARE", growthPercent: growthValue(line), basis: basisFor(line), evidence: line } : null;
  }
  if (key === "GROSS_MARGIN") {
    const parsed = percentageValue(line);
    return parsed ? { key, label, value: parsed.display, numericValue: parsed.value, unit: "PERCENT", growthPercent: null, basis: basisFor(line), evidence: line } : null;
  }
  if (key === "BUSINESS_DRIVER") {
    const money = moneyValue(line);
    const growth = growthValue(line);
    if (money) return { key, label, value: money.display, numericValue: money.value, unit: "USD_BILLION", growthPercent: growth, basis: basisFor(line), evidence: line };
    if (growth !== null) return { key, label, value: `${growth}%`, numericValue: growth, unit: "PERCENT", growthPercent: growth, basis: basisFor(line), evidence: line };
    return null;
  }
  const parsed = moneyValue(line);
  if (!parsed) return null;
  return { key, label, value: parsed.display, numericValue: parsed.value, unit: "USD_BILLION", growthPercent: growthValue(line), basis: basisFor(line, key === "CAPEX" && /expect|预计|guidance|outlook/i.test(line)), evidence: line };
}

function firstMetric(lines: string[], key: EarningsMetricKey, label: string, matches: (line: string) => boolean): EarningsMetric | null {
  for (const line of lines) {
    if (!matches(line)) continue;
    const metric = metricFromLine(key, label, line);
    if (metric) return metric;
  }
  return null;
}

function periodFrom(title: string, lines: string[]): string {
  const value = `${title}\n${lines.slice(0, 4).join("\n")}`;
  const fiscal = value.match(/\bFY\s*20\d{2}\s*Q[1-4]\b/i)?.[0];
  if (fiscal) return fiscal.replace(/\s+/g, " ").toUpperCase();
  const quarter = value.match(/\b(first|second|third|fourth) quarter (?:of )?fiscal 20\d{2}\b/i)?.[0];
  return quarter ? quarter.replace(/\b\w/g, (letter) => letter.toUpperCase()) : "最新报告期";
}

function scoreRating(metrics: EarningsMetric[]): EarningsQualityRating {
  const revenue = metrics.find((metric) => metric.key === "REVENUE");
  const profits = metrics.filter((metric) => ["OPERATING_INCOME", "NET_INCOME", "EPS"].includes(metric.key) && metric.growthPercent !== null);
  const grossMargin = metrics.find((metric) => metric.key === "GROSS_MARGIN");
  if (!metrics.length || (revenue?.growthPercent == null && !profits.length && !grossMargin)) {
    return { score: null, grade: "N/A", label: "数据不足", rationale: ["缺少可比较的增长率或利润率，暂不评分。"] };
  }
  let score = 50;
  const rationale: string[] = [];
  if (revenue?.growthPercent !== null && revenue?.growthPercent !== undefined) {
    const growth = revenue.growthPercent;
    score += growth >= 50 ? 25 : growth >= 20 ? 20 : growth >= 10 ? 14 : growth > 0 ? 7 : -20;
    rationale.push(`营收同比 ${growth >= 0 ? "+" : ""}${growth}%`);
  }
  if (profits.length) {
    const average = profits.reduce((sum, metric) => sum + (metric.growthPercent || 0), 0) / profits.length;
    score += average >= 30 ? 20 : average >= 15 ? 14 : average > 0 ? 7 : -18;
    rationale.push(`利润/EPS 平均增速 ${average >= 0 ? "+" : ""}${average.toFixed(1)}%`);
  }
  if (grossMargin) {
    score += grossMargin.numericValue >= 70 ? 10 : grossMargin.numericValue >= 50 ? 5 : grossMargin.numericValue < 30 ? -5 : 0;
    if (/down|下降|下滑/i.test(grossMargin.evidence)) score -= 5;
    rationale.push(`毛利率 ${grossMargin.value}${/down|下降|下滑/i.test(grossMargin.evidence) ? "，同比承压" : ""}`);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  if (score >= 85) return { score, grade: "A", label: "强劲", rationale };
  if (score >= 70) return { score, grade: "B", label: "稳健", rationale };
  if (score >= 55) return { score, grade: "C", label: "中性", rationale };
  return { score, grade: "D", label: "承压", rationale };
}

export function buildEarningsDashboard(input: {
  ticker: string;
  title: string;
  rawText?: string | null;
  claims?: ClaimInput[];
}): EarningsDashboard {
  const sourceLines = input.rawText?.split(/\r?\n/) ?? [];
  const claimLines = (input.claims ?? []).flatMap((claim) => [claim.evidenceQuote || "", claim.claimText]);
  const lines = uniqueLines([...sourceLines, ...claimLines]);
  const metrics: EarningsMetric[] = [];
  const add = (metric: EarningsMetric | null) => { if (metric && !metrics.some((existing) => existing.key === metric.key)) metrics.push(metric); };

  add(firstMetric(lines, "REVENUE", "营收", (line) => /(?:^|\s)(?:record\s+)?revenue\s+(?:was|of|reached)|营收(?:为|达到)/i.test(line)
    && !/data center|cloud revenue|azure|segment|gaming|automotive|AI business/i.test(line)));
  add(firstMetric(lines, "OPERATING_INCOME", "营业利润", (line) => /operating income was|营业利润(?:为|达到)/i.test(line)));
  add(firstMetric(lines, "NET_INCOME", "净利润", (line) => /net income was|净利润(?:为|达到)/i.test(line)));
  add(firstMetric(lines, "EPS", "摊薄 EPS", (line) => /earnings per (?:diluted )?share|diluted earnings per share|每股收益/i.test(line)));
  add(firstMetric(lines, "GROSS_MARGIN", "毛利率", (line) => /gross margins? (?:were|was|percentage was)|毛利率(?:为|达到)/i.test(line)));
  add(firstMetric(lines, "FREE_CASH_FLOW", "自由现金流", (line) => /free cash flow|自由现金流/i.test(line)));
  add(firstMetric(lines, "CAPEX", "资本开支", (line) => /capital expenditures?|\bcapex\b|资本开支/i.test(line)));

  const driverLine = lines.find((line) => /data center revenue|microsoft cloud revenue|azure .*revenue|AI business .*revenue|数据中心收入|云收入/i.test(line)
    && growthValue(line) !== null);
  if (driverLine) {
    const driverLabel = /data center|数据中心/i.test(driverLine) ? "数据中心"
      : /azure/i.test(driverLine) ? "Azure" : /AI business/i.test(driverLine) ? "AI 业务" : "核心业务";
    add(metricFromLine("BUSINESS_DRIVER", driverLabel, driverLine));
  }

  const rating = scoreRating(metrics);
  const growthMetrics = metrics.filter((metric) => metric.growthPercent !== null);
  const positiveSignals = growthMetrics.filter((metric) => (metric.growthPercent || 0) > 0)
    .sort((left, right) => (right.growthPercent || 0) - (left.growthPercent || 0))
    .slice(0, 3).map((metric) => `${metric.label}同比增长 ${metric.growthPercent}%`);
  const watchLines = lines.filter((line) => /margin.*(?:down|declin)|毛利率.*(?:下降|下滑)|capacity.*constrain|容量.*受限|capital expenditures?|\bcapex\b|资本开支|guidance.*(?:below|lower)|指引.*(?:下调|低于)/i.test(line));
  const watchItems = uniqueLines(watchLines).slice(0, 3);
  const coreKeys = Object.keys(coreMetricLabels) as Array<keyof typeof coreMetricLabels>;
  const missingCoreMetrics = coreKeys.filter((key) => !metrics.some((metric) => metric.key === key)).map((key) => coreMetricLabels[key]);
  const completeness = Math.round(((coreKeys.length - missingCoreMetrics.length) / coreKeys.length) * 100);

  return { periodLabel: periodFrom(input.title, lines), metrics, rating, completeness, positiveSignals, watchItems, missingCoreMetrics };
}

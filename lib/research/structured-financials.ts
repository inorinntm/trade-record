import { z } from "zod";

const numberOrNull = z.number().finite().nullable();

export const financialPeriodSchema = z.object({
  date: z.string().min(1),
  fiscalYear: z.string().min(1),
  fiscalQuarter: z.string().min(1),
  revenue: numberOrNull,
  revenueGrowth: numberOrNull,
  grossProfit: numberOrNull,
  operatingIncome: numberOrNull,
  netIncome: numberOrNull,
  epsDiluted: numberOrNull,
  epsGrowth: numberOrNull,
  freeCashFlow: numberOrNull,
  freeCashFlowGrowth: numberOrNull,
  grossMargin: numberOrNull,
  operatingMargin: numberOrNull,
  profitMargin: numberOrNull,
}).strict();

export const financialPerformanceRatingSchema = z.object({
  score: z.number().int().min(0).max(100),
  grade: z.enum(["A", "B", "C", "D"]),
  label: z.string().min(1),
  methodology: z.string().min(1),
  reasons: z.array(z.string().min(1)).max(5),
  positives: z.array(z.string().min(1)).max(4),
  watchItems: z.array(z.string().min(1)).max(4),
}).strict();

export const structuredFinancialsSchema = z.object({
  ticker: z.string().min(1),
  companyName: z.string().nullable(),
  currency: z.string().min(1),
  periodType: z.literal("quarterly"),
  periods: z.array(financialPeriodSchema).min(1).max(40),
  rating: financialPerformanceRatingSchema,
  source: z.object({
    name: z.literal("StockAnalysis.com"),
    upstream: z.literal("Fiscal.ai"),
    url: z.string().url(),
    fetchedAt: z.string().datetime(),
    lastUpdated: z.string().nullable(),
    identityVerified: z.literal(true).optional(),
    companyCik: z.string().regex(/^\d{10}$/).nullable().optional(),
  }).strict(),
}).strict();

export const financialAiAnalysisSchema = z.object({
  headline: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(1).max(2_000),
  trend: z.enum(["ACCELERATING", "STABLE", "MIXED", "DECELERATING", "PRESSURED"]),
  keyPoints: z.array(z.string().trim().min(1).max(500)).min(2).max(5),
  watchItems: z.array(z.string().trim().min(1).max(500)).max(4),
}).strict();

export type FinancialPeriod = z.infer<typeof financialPeriodSchema>;
export type FinancialPerformanceRating = z.infer<typeof financialPerformanceRatingSchema>;
export type StructuredFinancials = z.infer<typeof structuredFinancialsSchema>;
export type FinancialAiAnalysis = z.infer<typeof financialAiAnalysisSchema>;

const metricFields = {
  revenue: ["revenue"],
  revenueGrowth: ["revenueGrowth"],
  grossProfit: ["grossProfit"],
  operatingIncome: ["operatingIncome"],
  netIncome: ["netIncome"],
  epsDiluted: ["epsDiluted", "epsBasic"],
  epsGrowth: ["epsGrowth", "epsDilutedGrowth", "epsBasicGrowth"],
  fcf: ["fcf", "freeCashFlow"],
  fcfGrowth: ["fcfGrowth", "freeCashFlowGrowth"],
  grossMargin: ["grossMargin"],
  operatingMargin: ["operatingMargin"],
  profitMargin: ["profitMargin"],
} as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function embeddedBlock(html: string): string {
  const start = html.indexOf("financialData:{");
  if (start < 0) throw new Error("Stock Analysis did not expose structured financial data for this ticker.");
  const end = html.indexOf(",map:[", start);
  if (end < 0) throw new Error("Stock Analysis financial data format was not recognized.");
  return html.slice(start, end);
}

function embeddedInfoBlock(html: string): string {
  const financialStart = html.indexOf("financialData:{");
  const start = financialStart < 0 ? -1 : html.lastIndexOf("info:{", financialStart);
  if (start < 0) throw new Error("Stock Analysis company identity is unavailable for this ticker.");
  const end = financialStart;
  if (end < 0) throw new Error("Stock Analysis company identity format was not recognized.");
  return html.slice(start, end);
}

function findArrayBody(block: string, key: string): string | null {
  const match = block.match(new RegExp(`${escapeRegExp(key)}:\\[([^\\]]*)\\]`));
  return match?.[1] ?? null;
}

function arrayBody(block: string, key: string): string {
  const body = findArrayBody(block, key);
  if (body === null) throw new Error(`Stock Analysis financial field ${key} is unavailable.`);
  return body;
}

function parseStringArray(block: string, key: string): string[] {
  const parsed = JSON.parse(`[${arrayBody(block, key)}]`) as unknown;
  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== "string")) {
    throw new Error(`Stock Analysis financial field ${key} is invalid.`);
  }
  return parsed as string[];
}

function parseNumberArray(block: string, key: string): Array<number | null> {
  return arrayBody(block, key).split(",").map((token) => {
    const value = token.trim();
    if (!value || value === "null" || value === "void 0" || value === "undefined") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  });
}

function parseOptionalNumberArray(block: string, aliases: readonly string[], length: number): Array<number | null> {
  for (const key of aliases) {
    if (findArrayBody(block, key) !== null) return parseNumberArray(block, key);
  }
  return Array.from({ length }, () => null);
}

function embeddedString(html: string, key: string): string | null {
  const match = html.match(new RegExp(`${escapeRegExp(key)}:\"((?:\\\\.|[^\"\\\\])*)\"`));
  if (!match) return null;
  try { return JSON.parse(`"${match[1]}"`) as string; }
  catch { return match[1]; }
}

function normalizedCik(value: string | null | undefined): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits && digits.length <= 10 ? digits.padStart(10, "0") : null;
}

function assertFinancialIdentity(input: {
  requestedTicker: string;
  sourceTicker: string | null;
  sourceCik: string | null;
  expectedCik?: string | null;
}) {
  if (!input.sourceTicker || input.sourceTicker.toUpperCase() !== input.requestedTicker) {
    throw new Error(`Stock Analysis returned financial data for ${input.sourceTicker || "an unknown ticker"}, not ${input.requestedTicker}.`);
  }
  const expectedCik = normalizedCik(input.expectedCik);
  if (expectedCik && input.sourceCik !== expectedCik) {
    throw new Error(`Stock Analysis identity check failed for ${input.requestedTicker}: CIK does not match the subscribed company.`);
  }
}

function percent(value: number | null): string {
  if (value === null) return "—";
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;
}

function buildRating(periods: FinancialPeriod[]): FinancialPerformanceRating {
  const latest = periods[0];
  const yearAgo = periods[4] ?? null;
  let score = 50;
  const reasons: string[] = [];
  const positives: string[] = [];
  const watchItems: string[] = [];

  if (latest.revenueGrowth !== null) {
    const growth = latest.revenueGrowth;
    score += growth >= 0.3 ? 24 : growth >= 0.15 ? 18 : growth >= 0.05 ? 10 : growth >= 0 ? 4 : -18;
    reasons.push(`最新季度营收同比 ${percent(growth)}`);
    (growth >= 0.1 ? positives : watchItems).push(growth >= 0.1 ? `营收仍保持 ${percent(growth)} 的同比增长` : `营收增速仅为 ${percent(growth)}`);
  }
  if (latest.epsGrowth !== null) {
    const growth = latest.epsGrowth;
    score += growth >= 0.3 ? 17 : growth >= 0.1 ? 11 : growth >= 0 ? 4 : -14;
    reasons.push(`摊薄 EPS 同比 ${percent(growth)}`);
    (growth >= 0.1 ? positives : watchItems).push(growth >= 0.1 ? `EPS 同比增长 ${percent(growth)}` : `EPS 同比变化 ${percent(growth)}`);
  }
  if (latest.operatingMargin !== null) {
    const change = yearAgo?.operatingMargin === null || yearAgo?.operatingMargin === undefined
      ? null : latest.operatingMargin - yearAgo.operatingMargin;
    score += latest.operatingMargin >= 0.3 ? 8 : latest.operatingMargin >= 0.15 ? 4 : latest.operatingMargin < 0 ? -10 : 0;
    if (change !== null) score += change >= 0.03 ? 8 : change <= -0.03 ? -8 : 1;
    reasons.push(`营业利润率 ${(latest.operatingMargin * 100).toFixed(1)}%${change === null ? "" : `，同比${change >= 0 ? "提升" : "下降"} ${Math.abs(change * 100).toFixed(1)}pct`}`);
    if (change !== null) (change >= 0 ? positives : watchItems).push(`营业利润率同比${change >= 0 ? "提升" : "下降"} ${Math.abs(change * 100).toFixed(1)} 个百分点`);
  }
  if (latest.freeCashFlow !== null && latest.revenue) {
    const margin = latest.freeCashFlow / latest.revenue;
    score += margin >= 0.25 ? 8 : margin >= 0.1 ? 4 : margin < 0 ? -12 : 0;
    reasons.push(`自由现金流率 ${(margin * 100).toFixed(1)}%`);
    (margin >= 0.15 ? positives : watchItems).push(margin >= 0.15 ? `自由现金流率达到 ${(margin * 100).toFixed(1)}%` : `自由现金流率为 ${(margin * 100).toFixed(1)}%`);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade = score >= 82 ? "A" : score >= 68 ? "B" : score >= 52 ? "C" : "D";
  const labels = { A: "强劲", B: "稳健", C: "中性", D: "承压" } as const;
  return {
    score,
    grade,
    label: labels[grade],
    methodology: "基于最近季度营收、EPS、营业利润率和自由现金流的规则评分；不是股票评级或价格预测。",
    reasons: reasons.slice(0, 5),
    positives: [...new Set(positives)].slice(0, 4),
    watchItems: [...new Set(watchItems)].slice(0, 4),
  };
}

export function parseStockAnalysisFinancials(html: string, input: {
  ticker: string;
  sourceUrl: string;
  fetchedAt?: string;
  expectedCik?: string | null;
}): StructuredFinancials {
  const ticker = input.ticker.trim().toUpperCase();
  const block = embeddedBlock(html);
  const info = embeddedInfoBlock(html);
  const sourceTicker = embeddedString(info, "ticker")?.toUpperCase() ?? null;
  const sourceCik = normalizedCik(embeddedString(info, "cik"));
  assertFinancialIdentity({ requestedTicker: ticker, sourceTicker, sourceCik, expectedCik: input.expectedCik });
  const dates = parseStringArray(block, "datekey");
  const fiscalYears = parseStringArray(block, "fiscalYear");
  const fiscalQuarters = parseStringArray(block, "fiscalQuarter");
  if (!dates.length || dates.length !== fiscalYears.length || dates.length !== fiscalQuarters.length) {
    throw new Error("Stock Analysis quarterly dates and fiscal periods are incomplete.");
  }
  if (new Set(dates).size !== dates.length || dates.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)))) {
    throw new Error("Stock Analysis returned invalid or duplicate quarterly dates.");
  }
  const arrays = Object.fromEntries(Object.entries(metricFields).map(([field, aliases]) => [field, parseOptionalNumberArray(block, aliases, dates.length)])) as Record<keyof typeof metricFields, Array<number | null>>;
  const periods = dates.map((date, index) => financialPeriodSchema.parse({
    date,
    fiscalYear: fiscalYears[index] || "—",
    fiscalQuarter: fiscalQuarters[index] || "—",
    revenue: arrays.revenue[index] ?? null,
    revenueGrowth: arrays.revenueGrowth[index] ?? null,
    grossProfit: arrays.grossProfit[index] ?? null,
    operatingIncome: arrays.operatingIncome[index] ?? null,
    netIncome: arrays.netIncome[index] ?? null,
    epsDiluted: arrays.epsDiluted[index] ?? null,
    epsGrowth: arrays.epsGrowth[index] ?? null,
    freeCashFlow: arrays.fcf[index] ?? null,
    freeCashFlowGrowth: arrays.fcfGrowth[index] ?? null,
    grossMargin: arrays.grossMargin[index] ?? null,
    operatingMargin: arrays.operatingMargin[index] ?? null,
    profitMargin: arrays.profitMargin[index] ?? null,
  })).sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
  if (!periods.some((period) => period.revenue !== null || period.netIncome !== null || period.epsDiluted !== null)) {
    throw new Error("Stock Analysis did not return any usable core financial metrics for this ticker.");
  }
  for (const period of periods) {
    if (period.revenue && period.grossProfit !== null && period.grossMargin !== null) {
      const derived = period.grossProfit / period.revenue;
      if (Math.abs(derived - period.grossMargin) > 0.035) {
        throw new Error(`Stock Analysis gross-margin fields are internally inconsistent for ${period.fiscalYear} ${period.fiscalQuarter}.`);
      }
    }
  }
  const currency = embeddedString(info, "financial")?.toUpperCase() ?? null;
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    throw new Error("Stock Analysis reporting currency is unavailable; financial values were not loaded.");
  }
  return structuredFinancialsSchema.parse({
    ticker,
    companyName: embeddedString(info, "nameFull"),
    currency,
    periodType: "quarterly",
    periods,
    rating: buildRating(periods),
    source: {
      name: "StockAnalysis.com",
      upstream: "Fiscal.ai",
      url: input.sourceUrl,
      fetchedAt: input.fetchedAt || new Date().toISOString(),
      lastUpdated: embeddedString(html, "lastUpdated"),
      identityVerified: true,
      companyCik: sourceCik,
    },
  });
}

export async function fetchStockAnalysisFinancials(tickerInput: string, options: {
  fetchImpl?: typeof fetch;
  now?: Date;
  expectedCik?: string | null;
} = {}): Promise<StructuredFinancials> {
  const ticker = tickerInput.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{1,12}$/.test(ticker)) throw new Error("Ticker format is not supported by the financial data source.");
  const sourceUrl = `https://stockanalysis.com/stocks/${encodeURIComponent(ticker.toLowerCase())}/financials/?p=quarterly`;
  const response = await (options.fetchImpl ?? fetch)(sourceUrl, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "user-agent": "TradeRecord Research/1.0 (+structured financial dashboard; attributed source snippets)",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) throw new Error(`${ticker} 没有可用的公司季度财务报表；ETF、基金或尚未形成标准财报的标的不适用此页面。`);
  if (!response.ok) throw new Error(`Financial data source returned ${response.status} for ${ticker}.`);
  const html = await response.text();
  if (html.length > 2_500_000) throw new Error("Financial data source response exceeded the safe parsing limit.");
  return parseStockAnalysisFinancials(html, {
    ticker,
    sourceUrl,
    fetchedAt: (options.now || new Date()).toISOString(),
    expectedCik: options.expectedCik,
  });
}

export function financialAnalysisInput(financials: StructuredFinancials): string {
  return JSON.stringify({
    ticker: financials.ticker,
    currency: financials.currency,
    periods: financials.periods.slice(0, 8),
    ruleRating: financials.rating,
  });
}

export async function generateFinancialAiAnalysis(input: {
  financials: StructuredFinancials;
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ analysis: FinancialAiAnalysis; rawOutput: string; model: string; modelVersion: string | null }> {
  const model = input.model?.trim() || "deepseek-v4-flash";
  const fetchImpl = input.fetchImpl ?? fetch;
  const systemPrompt = "You are a public-equity financial trend analyst. Analyze only the supplied structured quarterly data. Write very concise Simplified Chinese. Distinguish trend from inference, mention material deterioration, and never provide buy/sell advice, target prices, price forecasts, or position sizing. Return one complete strict JSON object only, without markdown.";
  const run = async (retry: boolean) => {
    const response = await fetchImpl("https://opencode.ai/zen/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${input.apiKey}` },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.05,
        max_tokens: retry ? 1_600 : 1_300,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `${financialAnalysisInput(input.financials)}\n\nReturn headline (<=40 Chinese chars), summary (<=180 Chinese chars), trend (ACCELERATING|STABLE|MIXED|DECELERATING|PRESSURED), exactly 3 concise keyPoints and 0-3 concise watchItems. Keep the whole JSON below 900 Chinese characters.${retry ? " The previous response was truncated or invalid; prioritize valid, closed JSON and shorten every sentence." : ""}` },
        ],
        response_format: { type: "json_object" },
      }),
    });
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }>; error?: { message?: string }; model?: string; system_fingerprint?: string; id?: string };
    if (!response.ok) throw new Error(payload.error?.message || `Financial AI analysis failed (${response.status}).`);
    return { payload, rawOutput: payload.choices?.[0]?.message?.content?.trim() || "" };
  };
  const parse = (rawOutput: string): FinancialAiAnalysis | null => {
    if (!rawOutput) return null;
    const unfenced = rawOutput.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const parsed = financialAiAnalysisSchema.safeParse(JSON.parse(unfenced.slice(start, end + 1)));
      return parsed.success ? parsed.data : null;
    } catch { return null; }
  };

  let result = await run(false);
  let analysis = parse(result.rawOutput);
  if (!analysis) {
    result = await run(true);
    analysis = parse(result.rawOutput);
  }
  if (!analysis) throw new Error("AI 返回的结构不完整，自动重试后仍无法解析；结构化财务数据不受影响，可稍后重新生成。");
  return { analysis, rawOutput: result.rawOutput, model, modelVersion: result.payload.system_fingerprint ?? result.payload.model ?? result.payload.id ?? null };
}

import { z } from "zod";

const marketDirectionSchema = z.enum(["POSITIVE", "NEGATIVE", "MIXED", "NEUTRAL"]);

export const marketStatusOutputSchema = z.object({
  marketState: z.enum(["RISK_ON", "RISK_OFF", "MIXED", "TRANSITION"]),
  headline: z.string().trim().min(1).max(180),
  summary: z.string().trim().min(1).max(2_000),
  keyDrivers: z.array(z.object({
    title: z.string().trim().min(1).max(160),
    direction: marketDirectionSchema,
    explanation: z.string().trim().min(1).max(800),
    documentIds: z.array(z.string().trim().min(1)).min(1).max(5),
  }).strict()).max(6),
  crossAssetSignals: z.array(z.object({
    assetClass: z.enum(["US_EQUITIES", "RATES", "USD", "OIL", "GOLD", "CREDIT", "VOLATILITY"]),
    direction: marketDirectionSchema,
    explanation: z.string().trim().min(1).max(600),
  }).strict()).max(7),
  watchItems: z.array(z.object({
    title: z.string().trim().min(1).max(160),
    eventAt: z.string().datetime({ offset: true }).nullable(),
    whyItMatters: z.string().trim().min(1).max(700),
    documentId: z.string().trim().min(1).nullable(),
  }).strict()).max(6),
  uncertainties: z.array(z.string().trim().min(1).max(500)).max(6),
}).strict();

export type MarketStatusOutput = z.infer<typeof marketStatusOutputSchema>;

const promptLeakPattern = /(?:来源窗口|时间点是\s*\d{4}-\d{2}-\d{2}|我们(?:需要|应当|将)根据|必须(?:严格)?返回|(?:headline|summary|keyDrivers|crossAssetSignals|watchItems|uncertainties|documentIds)\s*[:：])/i;
const structuredFieldPattern = /(?:^|\s)(?:headline|summary|keyDrivers|crossAssetSignals|watchItems|uncertainties|documentIds)\s*[:：]/i;

export function containsMarketPromptLeak(text: string): boolean {
  return promptLeakPattern.test(text);
}

function beforeStructuredFields(text: string): string {
  const marker = structuredFieldPattern.exec(text);
  return marker ? text.slice(0, marker.index).trim() : text.trim();
}

function conciseHeadline(summary: string, state: MarketStatusOutput["marketState"]): string {
  const firstSentence = summary.split(/[。；;]/, 1)[0]?.trim();
  if (firstSentence) return firstSentence.length > 56 ? `${firstSentence.slice(0, 55)}…` : firstSentence;
  return state === "RISK_ON" ? "风险偏好占优"
    : state === "RISK_OFF" ? "市场转向防御"
      : state === "TRANSITION" ? "市场状态切换中"
        : "市场信号分化";
}

export function recoverNaturalLanguageMarketStatus(rawOutput: string): Pick<MarketStatusOutput, "marketState" | "headline" | "summary"> | null {
  const normalized = rawOutput
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;

  const stateMatches = [...normalized.matchAll(/\b(RISK_ON|RISK_OFF|MIXED|TRANSITION)\b/gi)];
  const marketState = (stateMatches.at(-1)?.[1]?.toUpperCase() || "MIXED") as MarketStatusOutput["marketState"];
  const synthesisMarkers = ["综合来看", "综合而言", "总体来看", "整体来看"];
  const synthesisAt = Math.max(...synthesisMarkers.map((marker) => normalized.lastIndexOf(marker)));
  const summaryAt = normalized.lastIndexOf("总结当前环境");
  const startAt = synthesisAt >= 0 ? synthesisAt : summaryAt >= 0 ? summaryAt : 0;
  let summary = beforeStructuredFields(normalized.slice(startAt))
    .replace(/^(?:综合来看|综合而言|总体来看|整体来看)[，,:：]?\s*/u, "")
    .replace(/^总结当前环境\s*[:：]?\s*/u, "")
    .replace(/^市场状态(?:是|为)?\s*(?:RISK_ON|RISK_OFF|MIXED|TRANSITION)?\s*(?:[（(][^）)]*[）)])?\s*[:：]?\s*/iu, "")
    .replace(/\s*[（(]\s*id\s*[:：][^）)]*[）)]/giu, "")
    .replace(/\s+id\s*[:：]\s*[\w:-]+/giu, "")
    .trim();

  if (containsMarketPromptLeak(summary)) summary = beforeStructuredFields(summary);
  if (summary.length > 700) summary = `${summary.slice(0, 699).replace(/[，,、\s]+$/u, "")}…`;
  if (summary.length < 16 || containsMarketPromptLeak(summary)) return null;
  return { marketState, headline: conciseHeadline(summary, marketState), summary };
}

export function parseJsonResponse(rawOutput: string): unknown {
  const trimmed = rawOutput.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));

  for (const candidate of [...new Set(candidates)]) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // Some inexpensive models add a preface despite JSON response instructions.
    }
  }
  throw new Error("AI response did not contain a valid JSON object.");
}

function jsonStringField(rawOutput: string, field: string): string | null {
  const match = rawOutput.match(new RegExp(`"${field}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`));
  if (!match?.[1]) return null;
  try {
    const value = JSON.parse(match[1]) as unknown;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

function completeArrayObjects(rawOutput: string, field: string): unknown[] {
  const fieldAt = rawOutput.indexOf(`"${field}"`);
  const arrayAt = fieldAt >= 0 ? rawOutput.indexOf("[", fieldAt) : -1;
  if (arrayAt < 0) return [];
  const objects: unknown[] = [];
  let depth = 0;
  let objectAt = -1;
  let inString = false;
  let escaped = false;
  for (let index = arrayAt + 1; index < rawOutput.length; index += 1) {
    const character = rawOutput[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) objectAt = index;
      depth += 1;
    } else if (character === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && objectAt >= 0) {
        try {
          objects.push(JSON.parse(rawOutput.slice(objectAt, index + 1)) as unknown);
        } catch {
          // Ignore only the incomplete object; earlier complete objects remain usable.
        }
        objectAt = -1;
      }
    } else if (character === "]" && depth === 0) break;
  }
  return objects;
}

export function recoverTruncatedMarketStatusOutput(
  rawOutput: string,
  allowedDocumentIds: ReadonlySet<string>,
  fallbackWatchItems: Readonly<MarketStatusOutput["watchItems"]> = [],
): MarketStatusOutput | null {
  const marketState = rawOutput.match(/"marketState"\s*:\s*"(RISK_ON|RISK_OFF|MIXED|TRANSITION)"/)?.[1];
  const headline = jsonStringField(rawOutput, "headline");
  const summary = jsonStringField(rawOutput, "summary");
  if (!marketState || !headline || !summary) return null;

  const keyDrivers = completeArrayObjects(rawOutput, "keyDrivers").filter((candidate) => {
    const ids = (candidate as { documentIds?: unknown }).documentIds;
    return Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string" && allowedDocumentIds.has(id));
  });
  const crossAssetSignals = completeArrayObjects(rawOutput, "crossAssetSignals");
  const recoveredWatchItems = completeArrayObjects(rawOutput, "watchItems").filter((candidate) => {
    const id = (candidate as { documentId?: unknown }).documentId;
    return id === null || (typeof id === "string" && allowedDocumentIds.has(id));
  });

  try {
    return parseMarketStatusOutput({
      marketState,
      headline,
      summary,
      keyDrivers,
      crossAssetSignals,
      watchItems: recoveredWatchItems.length ? recoveredWatchItems : fallbackWatchItems,
      uncertainties: [],
    }, allowedDocumentIds);
  } catch {
    return null;
  }
}

export function parseMarketStatusOutput(value: unknown, allowedDocumentIds: ReadonlySet<string>): MarketStatusOutput {
  const parsed = marketStatusOutputSchema.parse(value);
  const referencedIds = [
    ...parsed.keyDrivers.flatMap((driver) => driver.documentIds),
    ...parsed.watchItems.flatMap((item) => item.documentId ? [item.documentId] : []),
  ];
  const invented = referencedIds.filter((documentId) => !allowedDocumentIds.has(documentId));
  if (invented.length) throw new Error(`Market summary referenced unknown source documents: ${[...new Set(invented)].join(", ")}`);
  return parsed;
}

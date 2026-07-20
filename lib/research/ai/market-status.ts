import { z } from "zod";
import { getD1 } from "../../../db";
import { ensureResearchDatabase } from "../../../db/research-bootstrap";
import { sha256Hex } from "../domain";
import { MARKET_HUB_COMPANY_ID } from "../market-flow";
import type { ResearchAiProvider } from "./provider";
import {
  containsMarketPromptLeak,
  marketStatusOutputSchema,
  parseJsonResponse,
  parseMarketStatusOutput,
  recoverNaturalLanguageMarketStatus,
  recoverTruncatedMarketStatusOutput,
  type MarketStatusOutput,
} from "./market-status-schema";

const PROMPT_VERSION = "market-status-v2-zh";
const TASK_TYPE = "MARKET_STATUS";
const DEFAULT_MIN_REFRESH_MINUTES = 180;
const TIME_BUCKET_MS = 6 * 60 * 60 * 1_000;

export type StoredMarketStatus = MarketStatusOutput & {
  generatedAt: string;
  provider: string;
  model: string;
  sourceCount: number;
  cached: boolean;
};

type MarketContextDocument = {
  id: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  eventAt: string | null;
  importedAt: string;
  updatedAt: string;
  summary: string | null;
  rawText: string;
  tags: string;
  sourceLevel: string;
  sourceName: string;
};

type LatestRecord = {
  provider: string;
  model: string;
  inputHash: string;
  rawOutput: string | null;
  parsedOutput: string | null;
  generatedAt: string | null;
};

type LatestAttempt = {
  status: string;
  attemptedAt: string;
};

function futureWatchItems(documents: MarketContextDocument[], now: Date): MarketStatusOutput["watchItems"] {
  const nowMs = now.getTime();
  return documents.flatMap((document) => {
    const eventMs = document.eventAt ? Date.parse(document.eventAt) : Number.NaN;
    if (!Number.isFinite(eventMs) || eventMs <= nowMs) return [];
    return [{
      title: document.title.slice(0, 160),
      eventAt: document.eventAt,
      whyItMatters: conciseSourceText(document),
      documentId: document.id,
    }];
  }).slice(0, 6);
}

function parseStored(record: LatestRecord | null, documents: MarketContextDocument[], now: Date): StoredMarketStatus | null {
  if (!record?.parsedOutput || !record.generatedAt) return null;
  try {
    let parsed = marketStatusOutputSchema.parse(JSON.parse(record.parsedOutput));
    if (record.rawOutput && parsed.summary.trimStart().startsWith("{")) {
      parsed = recoverTruncatedMarketStatusOutput(
        record.rawOutput,
        new Set(documents.map((document) => document.id)),
        futureWatchItems(documents, now),
      ) ?? parsed;
    }
    parsed = cleanMarketStatusOutput(parsed, record.rawOutput || parsed.summary, documents, now);
    return {
      ...parsed,
      generatedAt: record.generatedAt,
      provider: record.provider,
      model: record.model,
      sourceCount: documents.length,
      cached: true,
    };
  } catch {
    return null;
  }
}

async function latestSuccessfulRecord(d1: D1Database): Promise<LatestRecord | null> {
  return d1.prepare(`SELECT provider,model,input_hash AS inputHash,raw_output AS rawOutput,
      parsed_output AS parsedOutput,generated_at AS generatedAt
    FROM research_ai_processing_records
    WHERE task_type=? AND status='SUCCEEDED' AND parsed_output IS NOT NULL
    ORDER BY generated_at DESC LIMIT 1`).bind(TASK_TYPE).first<LatestRecord>();
}

async function latestAttempt(d1: D1Database): Promise<LatestAttempt | null> {
  return d1.prepare(`SELECT status,COALESCE(generated_at,created_at) AS attemptedAt
    FROM research_ai_processing_records WHERE task_type=?
    ORDER BY COALESCE(generated_at,created_at) DESC LIMIT 1`).bind(TASK_TYPE).first<LatestAttempt>();
}

async function loadMarketDocuments(d1: D1Database, now: Date): Promise<MarketContextDocument[]> {
  const lower = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const upper = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  const rows = await d1.prepare(`SELECT d.id,d.title,d.url,d.published_at AS publishedAt,d.event_at AS eventAt,
      d.imported_at AS importedAt,d.updated_at AS updatedAt,d.summary,d.raw_text AS rawText,d.tags,
      d.source_level_snapshot AS sourceLevel,s.name AS sourceName
    FROM research_documents d JOIN research_sources s ON s.id=d.source_id
    WHERE d.company_id=? AND d.deleted_at IS NULL AND d.source_level_snapshot IN ('A','B','C')
      AND COALESCE(d.event_at,d.published_at,d.imported_at) BETWEEN ? AND ?
    ORDER BY CASE WHEN d.tags LIKE '%importance-critical%' THEN 0 WHEN d.source_level_snapshot='A' THEN 1 ELSE 2 END,
      COALESCE(d.event_at,d.published_at,d.imported_at) DESC LIMIT 45`)
    .bind(MARKET_HUB_COMPANY_ID, lower, upper).all<MarketContextDocument>();
  return rows.results;
}

function compactContext(documents: MarketContextDocument[]) {
  let remaining = 42_000;
  return documents.flatMap((document) => {
    if (remaining <= 0) return [];
    const sourceText = (document.summary?.trim() || document.rawText.trim()).slice(0, Math.min(1_600, remaining));
    remaining -= sourceText.length;
    return [{
      id: document.id,
      title: document.title,
      sourceName: document.sourceName,
      sourceLevel: document.sourceLevel,
      publishedAt: document.publishedAt,
      eventAt: document.eventAt,
      url: document.url,
      tags: document.tags,
      sourceText,
    }];
  });
}

function conciseSourceText(document: MarketContextDocument): string {
  const text = (document.summary?.trim() || document.rawText.trim())
    .replace(/\s+/g, " ")
    .slice(0, 420);
  return text || `该来源记录了“${document.title}”，请打开原文核验。`;
}

function cleanMarketStatusOutput(
  output: MarketStatusOutput,
  rawOutput: string,
  documents: MarketContextDocument[],
  now: Date,
): MarketStatusOutput {
  const hasLeak = containsMarketPromptLeak(output.headline) || containsMarketPromptLeak(output.summary);
  if (!hasLeak) return output;
  const recovered = recoverNaturalLanguageMarketStatus(rawOutput) ?? recoverNaturalLanguageMarketStatus(output.summary);
  const sourceSummary = documents.slice(0, 2).map(conciseSourceText).filter(Boolean).join(" ").slice(0, 700);
  const summary = recovered?.summary || sourceSummary;
  if (!summary) return output;
  return marketStatusOutputSchema.parse({
    ...output,
    marketState: recovered?.marketState || output.marketState,
    headline: containsMarketPromptLeak(output.headline) ? (recovered?.headline || "市场信号分化") : output.headline,
    summary,
    watchItems: output.watchItems.length ? output.watchItems : futureWatchItems(documents, now),
    uncertainties: output.uncertainties.filter((item) => !containsMarketPromptLeak(item)),
  });
}

function fallbackFromNaturalLanguage(
  rawOutput: string,
  documents: MarketContextDocument[],
  now: Date,
): MarketStatusOutput {
  const recovered = recoverNaturalLanguageMarketStatus(rawOutput);
  const summary = recovered?.summary || documents.slice(0, 2).map(conciseSourceText).filter(Boolean).join(" ").slice(0, 700);
  if (!summary) throw new Error("AI response did not contain usable market analysis.");

  const future = futureWatchItems(documents, now);
  const futureIds = new Set(future.flatMap((item) => item.documentId ? [item.documentId] : []));
  const recent = documents.filter((document) => !futureIds.has(document.id));

  return marketStatusOutputSchema.parse({
    marketState: recovered?.marketState || "MIXED",
    headline: recovered?.headline || "市场信号分化",
    summary,
    keyDrivers: recent.slice(0, 4).map((document) => ({
      title: document.title.slice(0, 160),
      direction: "NEUTRAL",
      explanation: conciseSourceText(document),
      documentIds: [document.id],
    })),
    crossAssetSignals: [],
    watchItems: future,
    uncertainties: [],
  });
}

export async function readLatestMarketStatus(): Promise<StoredMarketStatus | null> {
  await ensureResearchDatabase();
  const d1 = getD1();
  const now = new Date();
  const [record, documents] = await Promise.all([
    latestSuccessfulRecord(d1),
    loadMarketDocuments(d1, now),
  ]);
  return parseStored(record, documents, now);
}

export async function refreshMarketStatusSummary(
  provider: ResearchAiProvider,
  options: { now?: Date; minRefreshMinutes?: number; force?: boolean } = {},
): Promise<{ summary: StoredMarketStatus | null; updated: boolean; reason: string }> {
  await ensureResearchDatabase();
  const d1 = getD1();
  const now = options.now ?? new Date();
  const documents = await loadMarketDocuments(d1, now);
  const [latest, attempt] = await Promise.all([
    latestSuccessfulRecord(d1),
    latestAttempt(d1),
  ]);
  const cached = parseStored(latest, documents, now);
  if (!provider.configured) return { summary: cached, updated: false, reason: "AI_DISABLED" };
  if (!documents.length) return { summary: cached, updated: false, reason: "NO_MARKET_SOURCES" };

  const context = compactContext(documents);
  const timeBucket = Math.floor(now.getTime() / TIME_BUCKET_MS);
  const sourceHash = await sha256Hex(JSON.stringify({ timeBucket, context }));
  if (!options.force && latest?.inputHash === sourceHash && cached) {
    return { summary: cached, updated: false, reason: "UNCHANGED" };
  }
  const requestedMinutes = options.minRefreshMinutes ?? DEFAULT_MIN_REFRESH_MINUTES;
  const minimumAgeMs = Math.max(30, Number.isFinite(requestedMinutes) ? requestedMinutes : DEFAULT_MIN_REFRESH_MINUTES) * 60_000;
  if (!options.force && attempt?.status === "PROCESSING" && now.getTime() - Date.parse(attempt.attemptedAt) < minimumAgeMs) {
    return { summary: cached, updated: false, reason: "PROCESSING" };
  }
  if (!options.force && attempt?.status === "FAILED" && now.getTime() - Date.parse(attempt.attemptedAt) < minimumAgeMs) {
    return { summary: cached, updated: false, reason: "FAILED_COOLDOWN" };
  }
  if (!options.force && cached && now.getTime() - Date.parse(cached.generatedAt) < minimumAgeMs) {
    return { summary: cached, updated: false, reason: "RATE_LIMITED" };
  }

  const recordId = crypto.randomUUID();
  const createdAt = now.toISOString();
  await d1.prepare(`INSERT INTO research_ai_processing_records
    (id,document_id,task_type,provider,model,prompt_version,input_hash,status,reviewed_by_user,created_at)
    VALUES (?,NULL,?,?,?,?,?,'PROCESSING',0,?)`)
    .bind(recordId, TASK_TYPE, provider.name, provider.model, PROMPT_VERSION, sourceHash, createdAt).run();

  let providerRawOutput: string | null = null;
  try {
    const result = await provider.run({
      operation: "generateDailyBrief",
      schemaName: "research_market_status",
      jsonSchema: z.toJSONSchema(marketStatusOutputSchema) as Record<string, unknown>,
      maxOutputTokens: 1_800,
      systemPrompt: [
        "你是面向个人投资者的全球市场研究助手。只根据提供的来源生成简体中文市场状态总结。",
        "总结当前环境，而不是给出买卖建议、仓位建议、点位预测或确定性的价格预测。",
        "严格区分已发布事实、未来排期与推断。不要把新闻数量当作独立证据数量。",
        "每个关键驱动必须引用真实 documentIds；不得编造来源、数字、日期或事件。",
        "跨资产方向描述的是当前信息的影响倾向，不是交易信号。",
        "保持简洁：headline 不超过40个汉字，summary 不超过300个汉字，keyDrivers 最多4项，crossAssetSignals 最多5项，watchItems 最多5项，每条 explanation 不超过120个汉字。",
        "回复的第一个字符必须是 {，最后一个字符必须是 }。只输出符合 JSON Schema 的 JSON 对象；禁止前言、解释和 Markdown 代码块。",
      ].join(" "),
      userPrompt: `分析时点：${createdAt}\n来源窗口：过去7天及未来30天。\n必须严格返回 JSON；即使信息不足也使用空数组，不要改用自然语言。\n\n市场来源：\n${JSON.stringify(context)}`,
    });
    providerRawOutput = result.rawOutput;
    let output: MarketStatusOutput;
    try {
      output = parseMarketStatusOutput(parseJsonResponse(result.rawOutput), new Set(documents.map((document) => document.id)));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "AI response did not contain a valid JSON object.") throw error;
      output = recoverTruncatedMarketStatusOutput(
        result.rawOutput,
        new Set(documents.map((document) => document.id)),
        futureWatchItems(documents, now),
      ) ?? fallbackFromNaturalLanguage(result.rawOutput, documents, now);
    }
    output = cleanMarketStatusOutput(output, result.rawOutput, documents, now);
    const completedAt = new Date().toISOString();
    await d1.batch([
      d1.prepare(`UPDATE research_ai_processing_records SET raw_output=?,parsed_output=?,model_version=?,status='SUCCEEDED',
        error_message=NULL,generated_at=? WHERE id=?`)
        .bind(result.rawOutput, JSON.stringify(output), result.modelVersion, completedAt, recordId),
      d1.prepare(`INSERT INTO research_audit_logs
        (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'MarketStatus',?,'MARKET_STATUS_REFRESHED',NULL,?,'AI',?,?)`)
        .bind(crypto.randomUUID(), MARKET_HUB_COMPANY_ID, JSON.stringify({ sourceCount: documents.length, inputHash: sourceHash }), `${provider.name}:${provider.model}`, completedAt),
    ]);
    return {
      summary: { ...output, generatedAt: completedAt, provider: provider.name, model: provider.model, sourceCount: documents.length, cached: false },
      updated: true,
      reason: "GENERATED",
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Market status generation failed.";
    await d1.prepare(`UPDATE research_ai_processing_records SET status='FAILED',raw_output=?,error_message=?,generated_at=? WHERE id=?`)
      .bind(providerRawOutput, message.slice(0, 4_000), new Date().toISOString(), recordId).run();
    throw error;
  }
}

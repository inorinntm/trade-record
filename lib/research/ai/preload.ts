import { getD1 } from "../../../db";
import { ensureResearchDatabase } from "../../../db/research-bootstrap";
import { MARKET_HUB_COMPANY_ID } from "../market-flow";
import type { ResearchAiProvider } from "./provider";
import { runResearchAiOperation } from "./service";

type PreloadInput = {
  companyId?: string;
  marketOnly?: boolean;
  limit?: number;
  dailyOperationLimit?: number;
};

type Candidate = {
  id: string;
  companyId: string;
  activityKind: string;
  tags: string;
  sortAt: string;
};

type ExistingTask = { taskType: string; status: string };

export type ResearchAiPreloadResult = {
  configured: boolean;
  dailyOperationLimit: number;
  operationsUsedToday: number;
  remainingOperationsToday: number;
  selectedDocuments: number;
  completedOperations: number;
  failedOperations: number;
  results: Array<{ documentId: string; operation: "summarizeDocument" | "extractClaims"; ok: boolean; retried?: boolean; error?: string }>;
};

function successfulOrRunning(status: string): boolean {
  return ["PROCESSING", "REVIEW_REQUIRED", "SUCCEEDED"].includes(status);
}

export async function preloadRecentResearchAi(
  input: PreloadInput,
  provider: ResearchAiProvider,
): Promise<ResearchAiPreloadResult> {
  const dailyOperationLimit = Math.max(1, Math.min(50, input.dailyOperationLimit ?? 12));
  if (!provider.configured) {
    return { configured: false, dailyOperationLimit, operationsUsedToday: 0, remainingOperationsToday: dailyOperationLimit,
      selectedDocuments: 0, completedOperations: 0, failedOperations: 0, results: [] };
  }
  await ensureResearchDatabase();
  const d1 = getD1();
  const limit = Math.max(1, Math.min(5, input.limit ?? 3));
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const usage = await d1.prepare(`SELECT COUNT(*) AS count FROM research_ai_processing_records
    WHERE provider='OpenCode Zen' AND created_at>=? AND task_type IN ('summarizeDocument','extractClaims')`)
    .bind(dayStart.toISOString()).first<{ count: number }>();
  const operationsUsedToday = Number(usage?.count ?? 0);
  let operationSlots = Math.max(0, dailyOperationLimit - operationsUsedToday);
  if (!operationSlots) {
    return { configured: true, dailyOperationLimit, operationsUsedToday, remainingOperationsToday: 0,
      selectedDocuments: 0, completedOperations: 0, failedOperations: 0, results: [] };
  }
  const targetCompanyId = input.marketOnly ? MARKET_HUB_COMPANY_ID : input.companyId;
  const rows = targetCompanyId
    ? await d1.prepare(`SELECT id,company_id AS companyId,activity_kind AS activityKind,tags,
        COALESCE(event_at,published_at,imported_at,created_at) AS sortAt
      FROM research_documents WHERE company_id=? AND deleted_at IS NULL AND LENGTH(TRIM(raw_text))>=80
        AND tags NOT LIKE '%market-scheduled%' AND tags NOT LIKE '%expected-event%' AND tags NOT LIKE '%ai-preprocessed%'
      ORDER BY CASE WHEN activity_kind='EARNINGS' THEN 0 WHEN tags LIKE '%market-news%' THEN 1 ELSE 2 END,
        COALESCE(event_at,published_at,imported_at,created_at) DESC LIMIT 20`).bind(targetCompanyId).all<Candidate>()
    : await d1.prepare(`SELECT id,company_id AS companyId,activity_kind AS activityKind,tags,
        COALESCE(event_at,published_at,imported_at,created_at) AS sortAt
      FROM research_documents WHERE company_id<>? AND deleted_at IS NULL AND LENGTH(TRIM(raw_text))>=80
        AND tags NOT LIKE '%market-scheduled%' AND tags NOT LIKE '%expected-event%' AND tags NOT LIKE '%ai-preprocessed%'
      ORDER BY CASE WHEN activity_kind='EARNINGS' THEN 0 ELSE 1 END,
        COALESCE(event_at,published_at,imported_at,created_at) DESC LIMIT 40`).bind(MARKET_HUB_COMPANY_ID).all<Candidate>();

  const selected: Array<{ documentId: string; operations: Array<"summarizeDocument" | "extractClaims"> }> = [];
  for (const document of rows.results) {
    const tasks = await d1.prepare(`SELECT task_type AS taskType,status FROM research_ai_processing_records
      WHERE document_id=? AND task_type IN ('summarizeDocument','extractClaims') ORDER BY created_at DESC`)
      .bind(document.id).all<ExistingTask>();
    const operations = (["summarizeDocument", "extractClaims"] as const).filter((operation) =>
      !tasks.results.some((task) => task.taskType === operation && successfulOrRunning(task.status))).slice(0, operationSlots);
    if (operations.length) selected.push({ documentId: document.id, operations });
    operationSlots -= operations.length;
    if (!operationSlots) break;
    if (selected.length >= limit) break;
  }

  const results: ResearchAiPreloadResult["results"] = [];
  for (let index = 0; index < selected.length; index += 2) {
    const batch = selected.slice(index, index + 2);
    await Promise.all(batch.flatMap((document) => document.operations.map(async (operation) => {
      try {
        await runResearchAiOperation({ operation, documentId: document.documentId, input: { preload: true } }, provider);
        results.push({ documentId: document.documentId, operation, ok: true });
      } catch (error) {
        results.push({ documentId: document.documentId, operation, ok: false,
          error: error instanceof Error ? error.message : "AI preload failed." });
      }
    })));
  }
  return {
    configured: true,
    dailyOperationLimit,
    operationsUsedToday,
    remainingOperationsToday: Math.max(0, dailyOperationLimit - operationsUsedToday - results.length),
    selectedDocuments: selected.length,
    completedOperations: results.filter((item) => item.ok).length,
    failedOperations: results.filter((item) => !item.ok).length,
    results,
  };
}

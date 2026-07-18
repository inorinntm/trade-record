import { getD1 } from "../../db";
import { refreshResearchInbox } from "./monitoring";
import { runMarketResearchSync, runResearchSync, type ResearchSyncRunResult } from "./ingestion";
import { createResearchAiProvider } from "./ai";
import { refreshMarketStatusSummary } from "./ai/market-status";

export type ResearchMonitoringCycleOptions = {
  secUserAgent?: string;
  researchAiApiKey?: string;
  researchAiModel?: string;
  marketSummaryMinRefreshMinutes?: number;
  now?: () => Date;
};

type MonitoringCycleResult = Awaited<ReturnType<typeof executeResearchMonitoringCycle>>;
let activeMonitoringCycle: Promise<MonitoringCycleResult> | null = null;

type ProviderResult = {
  provider: "SEC" | "IR" | "MEDIA" | "MARKET";
  ok: boolean;
  runs: ResearchSyncRunResult[];
  error: string | null;
};

async function executeResearchMonitoringCycle(options: ResearchMonitoringCycleOptions = {}) {
  const syncOptions = {
    secUserAgent: options.secUserAgent,
    irUserAgent: options.secUserAgent,
    respectSchedule: true,
    maxDocuments: 4,
    now: options.now,
  };
  const jobs: Array<Promise<ProviderResult>> = [];
  if (options.secUserAgent?.trim()) jobs.push(runResearchSync({ provider: "SEC" }, syncOptions)
    .then((result) => ({ provider: "SEC" as const, ...result, error: null }))
    .catch((error: unknown) => ({ provider: "SEC" as const, ok: false, runs: [], error: error instanceof Error ? error.message : String(error) })));
  jobs.push(
    runResearchSync({ provider: "IR" }, syncOptions)
      .then((result) => ({ provider: "IR" as const, ...result, error: null }))
      .catch((error: unknown) => ({ provider: "IR" as const, ok: false, runs: [], error: error instanceof Error ? error.message : String(error) })),
    runResearchSync({ provider: "MEDIA" }, { ...syncOptions, excludeMarketHub: true })
      .then((result) => ({ provider: "MEDIA" as const, ...result, error: null }))
      .catch((error: unknown) => ({ provider: "MEDIA" as const, ok: false, runs: [], error: error instanceof Error ? error.message : String(error) })),
    runMarketResearchSync(syncOptions)
      .then((result) => ({ provider: "MARKET" as const, ok: result.ok, runs: result.runs, error: null }))
      .catch((error: unknown) => ({ provider: "MARKET" as const, ok: false, runs: [], error: error instanceof Error ? error.message : String(error) })),
  );
  const providers = await Promise.all(jobs);
  const runs = providers.flatMap((provider) => provider.runs);
  const now = (options.now?.() ?? new Date()).toISOString();
  const companyIds = [...new Set(runs.map((run) => run.companyId))];
  if (companyIds.length) {
    const d1 = getD1();
    await d1.batch(companyIds.map((companyId) => d1.prepare(`UPDATE research_monitoring_checkpoints
      SET last_auto_sync_at=?,monitoring_status=CASE WHEN monitoring_status='PAUSED' THEN 'PAUSED' ELSE 'ACTIVE' END,updated_at=?
      WHERE company_id=?`).bind(now, now, companyId)));
  }
  await refreshResearchInbox(getD1(), new Date(now));
  const provider = createResearchAiProvider({ apiKey: options.researchAiApiKey, model: options.researchAiModel });
  const marketSummary = await refreshMarketStatusSummary(provider, {
    now: new Date(now),
    minRefreshMinutes: options.marketSummaryMinRefreshMinutes,
  }).catch((error: unknown) => ({
    summary: null,
    updated: false,
    reason: error instanceof Error ? error.message : "MARKET_SUMMARY_FAILED",
  }));
  return {
    ok: providers.every((provider) => provider.ok),
    importedCount: runs.reduce((sum, run) => sum + run.importedCount, 0),
    failedCount: runs.reduce((sum, run) => sum + run.failedCount, 0),
    providers,
    marketSummaryUpdated: marketSummary.updated,
    marketSummaryReason: marketSummary.reason,
    completedAt: now,
  };
}

export async function runResearchMonitoringCycle(options: ResearchMonitoringCycleOptions = {}): Promise<MonitoringCycleResult> {
  if (activeMonitoringCycle) return activeMonitoringCycle;
  const execution = executeResearchMonitoringCycle(options);
  activeMonitoringCycle = execution;
  try {
    return await execution;
  } finally {
    if (activeMonitoringCycle === execution) activeMonitoringCycle = null;
  }
}

import { getD1 } from "../../db";
import { refreshResearchInbox } from "./monitoring";
import { runMarketResearchSync, runResearchSync, type ResearchSyncRunResult } from "./ingestion";
import { createResearchAiProvider } from "./ai";
import { refreshMarketStatusSummary } from "./ai/market-status";
import { publishPendingAiResearch } from "./ai/service";
import { ensureKnownCompanyFinancials } from "./company-financials";
import { ensureExpectedResearchActivities } from "./expected-activities";
import { ensureDetectedFutureActivities } from "./future-activity-detection";
import { ensureMarketInformationFlow } from "./market-flow";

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
  const asOf = options.now?.() ?? new Date();
  const now = asOf.toISOString();
  const companyIds = [...new Set(runs.map((run) => run.companyId))];
  const d1 = getD1();
  if (companyIds.length) {
    await d1.batch(companyIds.map((companyId) => d1.prepare(`UPDATE research_monitoring_checkpoints
      SET last_auto_sync_at=?,monitoring_status=CASE WHEN monitoring_status='PAUSED' THEN 'PAUSED' ELSE 'ACTIVE' END,updated_at=?
      WHERE company_id=?`).bind(now, now, companyId)));
  }
  const maintenanceErrors: string[] = [];
  const maintenanceJobs: Array<[string, () => Promise<unknown>]> = [
    ["COMPANY_FINANCIALS", () => ensureKnownCompanyFinancials(asOf)],
    ["MARKET_CALENDAR", () => ensureMarketInformationFlow(asOf)],
    ["FUTURE_ACTIVITIES", () => ensureDetectedFutureActivities(asOf)],
    ["EXPECTED_ACTIVITIES", () => ensureExpectedResearchActivities(asOf)],
  ];
  for (const [name, run] of maintenanceJobs) {
    try {
      await run();
    } catch (error) {
      maintenanceErrors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const aiPublishing = await publishPendingAiResearch(d1).catch((error: unknown) => {
    maintenanceErrors.push(`AI_PUBLISH: ${error instanceof Error ? error.message : String(error)}`);
    return { tasksChanged: 0, factsEvidenceVerified: 0 };
  });
  await refreshResearchInbox(d1, asOf).catch((error: unknown) => {
    maintenanceErrors.push(`INBOX: ${error instanceof Error ? error.message : String(error)}`);
  });
  const provider = createResearchAiProvider({ apiKey: options.researchAiApiKey, model: options.researchAiModel });
  const marketSummary = await refreshMarketStatusSummary(provider, {
    now: asOf,
    minRefreshMinutes: options.marketSummaryMinRefreshMinutes,
  }).catch((error: unknown) => ({
    summary: null,
    updated: false,
    reason: error instanceof Error ? error.message : "MARKET_SUMMARY_FAILED",
  }));
  return {
    ok: providers.every((provider) => provider.ok) && maintenanceErrors.length === 0,
    importedCount: runs.reduce((sum, run) => sum + run.importedCount, 0),
    failedCount: runs.reduce((sum, run) => sum + run.failedCount, 0),
    providers,
    maintenanceErrors,
    aiPublishing,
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

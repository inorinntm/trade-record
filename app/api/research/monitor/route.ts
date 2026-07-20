import { env } from "cloudflare:workers";
import { ensureResearchDatabase } from "../../../../db/research-bootstrap";
import { getD1 } from "../../../../db";
import { runResearchMonitoringCycle } from "../../../../lib/research/monitoring-cycle";
import { canSynchronizeResearch } from "../../../../lib/research/sync-auth";

function runtimeVariables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

async function snapshot() {
  const d1 = getD1();
  const [counts, latest] = await Promise.all([
    d1.prepare(`SELECT COUNT(*) AS unreadCount,
      SUM(CASE WHEN severity='CRITICAL' THEN 1 ELSE 0 END) AS criticalCount,
      SUM(CASE WHEN requires_action=1 THEN 1 ELSE 0 END) AS actionCount
      FROM research_inbox_items WHERE status='UNREAD'`).first<{ unreadCount: number; criticalCount: number; actionCount: number }>(),
    d1.prepare(`SELECT MAX(COALESCE(last_auto_sync_at,baseline_at)) AS lastCheckedAt
      FROM research_monitoring_checkpoints WHERE monitoring_status<>'PAUSED'`).first<{ lastCheckedAt: string | null }>(),
  ]);
  return {
    unread: Number(counts?.unreadCount ?? 0),
    critical: Number(counts?.criticalCount ?? 0),
    requiresAction: Number(counts?.actionCount ?? 0),
    lastCheckedAt: latest?.lastCheckedAt ?? null,
  };
}

export async function GET() {
  try {
    await ensureResearchDatabase();
    return Response.json(await snapshot(), {
      headers: { "Cache-Control": "private, max-age=15, stale-while-revalidate=45", Vary: "Cookie" },
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Monitoring status failed." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const variables = runtimeVariables();
  if (!canSynchronizeResearch(request, variables.RESEARCH_SYNC_SECRET?.trim())) {
    return Response.json({ error: "Research monitoring is not authorized." }, { status: 403 });
  }
  try {
    await ensureResearchDatabase();
    const minimumMinutes = Number(variables.RESEARCH_MARKET_SUMMARY_MINUTES ?? 180);
    const cycle = await runResearchMonitoringCycle({
      secUserAgent: variables.SEC_USER_AGENT,
      researchAiApiKey: variables.OPENCODE_ZEN_API_KEY,
      researchAiModel: variables.OPENCODE_ZEN_MODEL,
      marketSummaryMinRefreshMinutes: Number.isFinite(minimumMinutes) ? minimumMinutes : 180,
    });
    return Response.json({ ...cycle, snapshot: await snapshot() });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Research monitoring failed." }, { status: 500 });
  }
}

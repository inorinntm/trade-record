import { env } from "cloudflare:workers";
import { z } from "zod";
import { createResearchAiProvider } from "../../../../../lib/research/ai";
import { preloadRecentResearchAi } from "../../../../../lib/research/ai/preload";
import { refreshMarketStatusSummary } from "../../../../../lib/research/ai/market-status";
import { canSynchronize } from "../../sync/route";

const inputSchema = z.object({
  companyId: z.string().trim().min(1).max(200).optional(),
  marketOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(5).optional(),
}).strict().refine((value) => !(value.companyId && value.marketOnly), {
  message: "Use companyId or marketOnly, not both.",
});

function variables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

export async function POST(request: Request): Promise<Response> {
  const runtime = variables();
  if (!canSynchronize(request, runtime.RESEARCH_SYNC_SECRET?.trim())) {
    return Response.json({ error: "Research AI preloading is not authorized." }, { status: 403 });
  }
  try {
    const input = inputSchema.parse(await request.json());
    const provider = createResearchAiProvider({ apiKey: runtime.OPENCODE_ZEN_API_KEY, model: runtime.OPENCODE_ZEN_MODEL });
    const configuredLimit = Number(runtime.RESEARCH_AI_AUTO_DAILY_LIMIT ?? 12);
    const dailyOperationLimit = Number.isFinite(configuredLimit) ? Math.max(1, Math.min(50, Math.trunc(configuredLimit))) : 12;
    const preload = await preloadRecentResearchAi({ ...input, dailyOperationLimit }, provider);
    const marketSummary = input.marketOnly
      ? await refreshMarketStatusSummary(provider, {
        minRefreshMinutes: Number(runtime.RESEARCH_MARKET_SUMMARY_MINUTES ?? 180),
      }).catch((error: unknown) => ({ updated: false, reason: error instanceof Error ? error.message : "MARKET_SUMMARY_FAILED" }))
      : null;
    return Response.json({ ...preload, marketSummary });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "Invalid AI preload request.", issues: error.issues }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : "AI preload failed." }, { status: 502 });
  }
}

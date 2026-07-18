import { env } from "cloudflare:workers";
import { z } from "zod";
import { createResearchAiProvider } from "../../../../lib/research/ai";
import { readLatestMarketStatus, refreshMarketStatusSummary } from "../../../../lib/research/ai/market-status";
import { canSynchronizeResearch } from "../../../../lib/research/sync-auth";

const inputSchema = z.object({ force: z.boolean().optional().default(false) }).strict();

function variables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

export async function GET(): Promise<Response> {
  try {
    const runtime = variables();
    return Response.json({
      configured: Boolean(runtime.OPENCODE_ZEN_API_KEY?.trim()),
      summary: await readLatestMarketStatus(),
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Market summary status failed." }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const runtime = variables();
  if (!canSynchronizeResearch(request, runtime.RESEARCH_SYNC_SECRET?.trim())) {
    return Response.json({ error: "Market summary refresh is not authorized." }, { status: 403 });
  }
  try {
    const input = inputSchema.parse(await request.json());
    const provider = createResearchAiProvider({ apiKey: runtime.OPENCODE_ZEN_API_KEY, model: runtime.OPENCODE_ZEN_MODEL });
    const configuredMinutes = Number(runtime.RESEARCH_MARKET_SUMMARY_MINUTES ?? 180);
    return Response.json(await refreshMarketStatusSummary(provider, {
      force: input.force,
      minRefreshMinutes: Number.isFinite(configuredMinutes) ? configuredMinutes : 180,
    }));
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "Invalid market summary request.", issues: error.issues }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : "Market summary refresh failed." }, { status: 502 });
  }
}

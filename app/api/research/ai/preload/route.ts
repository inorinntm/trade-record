import { env } from "cloudflare:workers";
import { z } from "zod";
import { createResearchAiProvider } from "../../../../../lib/research/ai";
import { preloadRecentResearchAi } from "../../../../../lib/research/ai/preload";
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
    const provider = createResearchAiProvider({ apiKey: runtime.OPENROUTER_API_KEY, model: runtime.OPENROUTER_MODEL });
    return Response.json(await preloadRecentResearchAi(input, provider));
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: "Invalid AI preload request.", issues: error.issues }, { status: 400 });
    return Response.json({ error: error instanceof Error ? error.message : "AI preload failed." }, { status: 502 });
  }
}

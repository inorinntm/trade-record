import { env } from "cloudflare:workers";
import { z } from "zod";
import { getResearchSyncStatus, runMarketResearchSync, runResearchSync } from "../../../../lib/research/ingestion";

const syncInputSchema = z.object({
  provider: z.preprocess(
    (value) => typeof value === "string" ? value.trim().toUpperCase() : value,
    z.enum(["SEC", "IR", "MEDIA", "MARKET"]),
  ),
  companyId: z.string().trim().min(1).max(200).optional(),
  refreshMode: z.enum(["MANUAL", "BACKGROUND"]).default("MANUAL"),
}).strict();

function runtimeVariables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function canSynchronize(request: Request, secret: string | undefined): boolean {
  const requestUrl = new URL(request.url);
  if (isLocalHostname(requestUrl.hostname)) return true;
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).origin === requestUrl.origin) return true; } catch { /* fall through to scheduled-secret auth */ }
  }
  if (!secret) return false;
  const authorization = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  return request.headers.get("x-research-sync-secret") === secret || authorization === secret;
}

function errorResponse(error: unknown): Response {
  if (error instanceof z.ZodError) return Response.json({ error: "Invalid research sync request.", issues: error.issues }, { status: 400 });
  const message = error instanceof Error ? error.message : "Research synchronization failed.";
  const status = /required|not found|not configured|No enabled|cannot be synchronized/i.test(message) ? 400 : 500;
  return Response.json({ error: message }, { status });
}

export async function GET(): Promise<Response> {
  try {
    const variables = runtimeVariables();
    return Response.json(await getResearchSyncStatus(Boolean(variables.SEC_USER_AGENT?.trim())));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const variables = runtimeVariables();
  if (!canSynchronize(request, variables.RESEARCH_SYNC_SECRET?.trim())) {
    return Response.json({ error: "Research synchronization is not authorized." }, { status: 403 });
  }
  try {
    const input = syncInputSchema.parse(await request.json());
    const syncOptions = {
      secUserAgent: variables.SEC_USER_AGENT,
      irUserAgent: variables.SEC_USER_AGENT,
      respectSchedule: input.refreshMode === "BACKGROUND",
      maxDocuments: input.refreshMode === "BACKGROUND" ? 4 : 8,
    };
    const result = input.provider === "MARKET"
      ? await runMarketResearchSync(syncOptions)
      : await runResearchSync({ provider: input.provider, companyId: input.companyId }, syncOptions);
    return Response.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

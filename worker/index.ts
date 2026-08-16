/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { runResearchMonitoringCycle } from "../lib/research/monitoring-cycle";
import { completedAfterAutoSyncCutoff, ibkrAutoSyncWindow } from "../lib/ibkr-auto-sync";
import { apiAccessResponse, apiRateLimitPolicy, authorizeApiRequest } from "../lib/api-security";
import { withSecurityHeaders } from "../lib/http-security";
import { USER_EMAIL_HEADER, USER_NAME_HEADER, USER_SCOPE_HEADER } from "../lib/user-scope";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  FILES: R2Bucket;
  SEC_USER_AGENT?: string;
  IBKR_FLEX_TOKEN?: string;
  TRADING_CREDENTIALS_ENCRYPTION_KEY?: string;
  IBKR_LIVE_SYNC_SECRET?: string;
  IBKR_FLEX_QUERY_ID?: string;
  IBKR_PAPER_FLEX_TOKEN?: string;
  IBKR_PAPER_FLEX_QUERY_ID?: string;
  MASSIVE_API_KEY?: string;
  OPENCODE_ZEN_API_KEY?: string;
  OPENCODE_ZEN_MODEL?: string;
  RESEARCH_MARKET_SUMMARY_MINUTES?: string;
  RESEARCH_SYNC_SECRET?: string;
  APP_OWNER_EMAIL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  AUTH_SESSION_SECRET?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

type ScheduledAccountMode = "live" | "paper";
type RateWindow = { count: number; resetAt: number };
const apiRateWindows = new Map<string, RateWindow>();

function rateLimitResponse(request: Request, identity: string): Response | null {
  const policy = apiRateLimitPolicy(request);
  if (!policy) return null;
  const now = Date.now();
  const key = `${identity}:${policy.bucket}`;
  const current = apiRateWindows.get(key);
  const window = !current || current.resetAt <= now ? { count: 0, resetAt: now + policy.windowMs } : current;
  window.count += 1;
  apiRateWindows.set(key, window);
  if (apiRateWindows.size > 2_000) {
    for (const [candidate, value] of apiRateWindows) if (value.resetAt <= now) apiRateWindows.delete(candidate);
  }
  if (window.count <= policy.limit) return null;
  return Response.json({ error: "Too many requests. Please retry after the current window." }, {
    status: 429,
    headers: { "cache-control": "no-store", "retry-after": String(Math.max(1, Math.ceil((window.resetAt - now) / 1000))) },
  });
}

async function latestFlexSyncAttempt(env: Env, mode: ScheduledAccountMode): Promise<string | null> {
  const provider = mode === "paper" ? "ibkr-paper-flex" : "ibkr-flex";
  try {
    const row = await env.DB.prepare("SELECT COALESCE(completed_at,started_at) AS sync_at FROM sync_runs WHERE account_mode=? AND provider=? AND status IN ('running','success') AND id NOT LIKE 'usr:%' ORDER BY COALESCE(completed_at,started_at) DESC LIMIT 1")
      .bind(mode, provider).first<{ sync_at: string | null }>();
    return row?.sync_at || null;
  } catch {
    // The route will bootstrap the trading tables on a brand-new database.
    return null;
  }
}

async function postInternalRoute(path: string, accountMode: ScheduledAccountMode, env: Env, ctx: ExecutionContext): Promise<Response> {
  return handler.fetch(new Request(`https://trade-record.internal${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountMode }),
  }), env, ctx);
}

async function runDueIbkrSync(env: Env, ctx: ExecutionContext, now = new Date()): Promise<void> {
  if (!ibkrAutoSyncWindow(now).due) return;
  let saved: { live_configured: number; paper_configured: number } | null = null;
  try {
    saved = await env.DB.prepare(`SELECT
      CASE WHEN ibkr_live_flex_token IS NOT NULL AND ibkr_live_flex_token<>'' AND ibkr_live_flex_query_id IS NOT NULL AND ibkr_live_flex_query_id<>'' THEN 1 ELSE 0 END AS live_configured,
      CASE WHEN ibkr_paper_flex_token IS NOT NULL AND ibkr_paper_flex_token<>'' AND ibkr_paper_flex_query_id IS NOT NULL AND ibkr_paper_flex_query_id<>'' THEN 1 ELSE 0 END AS paper_configured
      FROM trading_integrations WHERE id='default'`).first<{ live_configured: number; paper_configured: number }>();
  } catch {
    // A new database is bootstrapped by the first application route request.
  }
  const modes: Array<{ mode: ScheduledAccountMode; configured: boolean }> = [
    { mode: "live", configured: Boolean(saved?.live_configured || (env.IBKR_FLEX_TOKEN && env.IBKR_FLEX_QUERY_ID)) },
    { mode: "paper", configured: Boolean(saved?.paper_configured || (env.IBKR_PAPER_FLEX_TOKEN && env.IBKR_PAPER_FLEX_QUERY_ID)) },
  ];
  for (const { mode, configured } of modes) {
    if (!configured || completedAfterAutoSyncCutoff(await latestFlexSyncAttempt(env, mode), now)) continue;
    const accountResponse = await postInternalRoute("/api/sync/ibkr", mode, env, ctx);
    if (accountResponse.ok && env.MASSIVE_API_KEY) await postInternalRoute("/api/sync/market", mode, env, ctx);
  }
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const secure = (response: Response) => withSecurityHeaders(response, url);

    const access = await authorizeApiRequest(request, env);
    const denied = apiAccessResponse(access);
    if (denied) return secure(denied);
    const limited = rateLimitResponse(request, access.identity || "anonymous");
    if (limited) return secure(limited);

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return secure(await handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths));
    }

    const forwardedHeaders = new Headers(request.headers);
    forwardedHeaders.delete(USER_SCOPE_HEADER);
    forwardedHeaders.delete(USER_EMAIL_HEADER);
    forwardedHeaders.delete(USER_NAME_HEADER);
    if (access.scope) forwardedHeaders.set(USER_SCOPE_HEADER, access.scope);
    if (access.identity) forwardedHeaders.set(USER_EMAIL_HEADER, access.identity);
    return secure(await handler.fetch(new Request(request, { headers: forwardedHeaders }), env, ctx));
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      await Promise.allSettled([
        runResearchMonitoringCycle({
          secUserAgent: env.SEC_USER_AGENT,
          researchAiApiKey: env.OPENCODE_ZEN_API_KEY,
          researchAiModel: env.OPENCODE_ZEN_MODEL,
          marketSummaryMinRefreshMinutes: Number(env.RESEARCH_MARKET_SUMMARY_MINUTES ?? 180),
        }),
        runDueIbkrSync(env, ctx),
      ]);
    })());
  },
};

export default worker;

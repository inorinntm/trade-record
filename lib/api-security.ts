import { authenticateRequest, userScopeForIdentity } from "./auth-session";

export type ApiSecurityEnv = {
  APP_OWNER_EMAIL?: string;
  RESEARCH_SYNC_SECRET?: string;
  IBKR_LIVE_SYNC_SECRET?: string;
  AUTH_SESSION_SECRET?: string;
};

export type ApiAccessDecision = {
  allowed: boolean;
  status?: 401 | 403;
  message?: string;
  identity?: string;
  service?: boolean;
  scope?: string;
  owner?: boolean;
};

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const servicePaths = ["/api/research/sync", "/api/research/monitor", "/api/sync/"];
const publicAuthPrefix = "/api/auth/";

function bearerToken(request: Request): string | null {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

function isServicePath(pathname: string): boolean {
  return servicePaths.some((path) => path.endsWith("/") ? pathname.startsWith(path) : pathname === path);
}

export async function authorizeApiRequest(request: Request, env: ApiSecurityEnv): Promise<ApiAccessDecision> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return { allowed: true };
  if (url.pathname === "/api/auth/demo") {
    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== url.origin) return { allowed: false, status: 403, message: "Cross-origin demo sign-in rejected." };
      } catch {
        return { allowed: false, status: 403, message: "Invalid demo sign-in origin." };
      }
    }
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return { allowed: false, status: 403, message: "Cross-site demo sign-in rejected." };
    }
    const visitor = request.headers.get("cf-connecting-ip")?.trim() || "anonymous";
    return { allowed: true, identity: `demo-auth:${visitor}` };
  }
  if (url.pathname.startsWith(publicAuthPrefix)) return { allowed: true, identity: "authentication" };
  if (localHosts.has(url.hostname) || url.hostname === "trade-record.internal") {
    return { allowed: true, identity: "local-development", service: url.hostname === "trade-record.internal", scope: "legacy", owner: true };
  }

  const configuredSecret = env.RESEARCH_SYNC_SECRET?.trim();
  const suppliedSecret = bearerToken(request) || request.headers.get("x-research-sync-secret")?.trim() || null;
  const gatewaySecret = env.IBKR_LIVE_SYNC_SECRET?.trim();
  if (url.pathname === "/api/sync/ibkr/live" && gatewaySecret && suppliedSecret === gatewaySecret) {
    return { allowed: true, identity: "ibkr-live-bridge", service: true, scope: "legacy", owner: true };
  }
  if (isServicePath(url.pathname) && configuredSecret && suppliedSecret === configuredSecret) {
    return { allowed: true, identity: "scheduled-service", service: true, scope: "legacy", owner: true };
  }

  const identity = await authenticateRequest(request, env);
  if (!identity) return { allowed: false, status: 401, message: "Google sign-in required." };
  const scope = await userScopeForIdentity(identity, env.APP_OWNER_EMAIL);
  const isOwner = scope === "legacy";
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
  if (mutation && url.pathname.startsWith("/api/research") && !isOwner) {
    return { allowed: false, status: 403, message: "Research Flow is read-only in public personal workspaces." };
  }

  if (mutation) {
    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== url.origin) return { allowed: false, status: 403, message: "Cross-origin mutation rejected." };
      } catch {
        return { allowed: false, status: 403, message: "Invalid mutation origin." };
      }
    }
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return { allowed: false, status: 403, message: "Cross-site mutation rejected." };
    }
  }
  return { allowed: true, identity: identity.email, scope, owner: isOwner };
}

export function apiAccessResponse(decision: ApiAccessDecision): Response | null {
  if (decision.allowed) return null;
  return Response.json({ error: decision.message || "API access denied." }, {
    status: decision.status || 403,
    headers: { "cache-control": "no-store" },
  });
}

export function apiRateLimitPolicy(request: Request): { limit: number; windowMs: number; bucket: string } | null {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;
  if (url.pathname === "/api/auth/demo") return { limit: 6, windowMs: 60 * 60_000, bucket: "demo-auth" };
  if (url.pathname === "/api/sync/ibkr/live") return { limit: 240, windowMs: 5 * 60_000, bucket: "gateway" };
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase());
  // Status reads for sync/AI routes are part of normal page hydration. Only
  // mutations can start expensive external work and belong in this bucket.
  const expensive = mutation && (url.pathname.startsWith("/api/ai/") || url.pathname.startsWith("/api/research/ai")
    || url.pathname === "/api/research/monitor" || url.pathname === "/api/research/sync"
    || url.pathname.startsWith("/api/sync/"));
  if (expensive) return { limit: 12, windowMs: 5 * 60_000, bucket: "expensive" };
  if (mutation) return { limit: 120, windowMs: 60_000, bucket: "mutation" };
  return { limit: 600, windowMs: 60_000, bucket: "read" };
}

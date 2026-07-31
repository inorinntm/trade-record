import { env } from "cloudflare:workers";
import { authenticateRequest, userScopeForIdentity } from "../../../../lib/auth-session";

export async function GET(request: Request) {
  const identity = await authenticateRequest(request, env);
  const sessionConfigured = String(env.AUTH_SESSION_SECRET || "").trim().length >= 32;
  const googleConfigured = Boolean(String(env.GOOGLE_CLIENT_ID || "").trim() && String(env.GOOGLE_CLIENT_SECRET || "").trim() && sessionConfigured);
  if (!identity) return Response.json({ authenticated: false, googleConfigured, demoAvailable: sessionConfigured }, { headers: { "cache-control": "private, no-store" } });
  const scope = await userScopeForIdentity(identity, env.APP_OWNER_EMAIL);
  return Response.json({
    authenticated: true,
    googleConfigured,
    demoAvailable: sessionConfigured,
    demo: identity.source === "demo",
    user: { email: identity.email, displayName: identity.displayName, picture: identity.picture },
    capabilities: { owner: scope === "legacy", researchWrite: scope === "legacy", gateway: scope === "legacy" },
    canLogout: identity.source !== "local",
  }, { headers: { "cache-control": "private, no-store" } });
}

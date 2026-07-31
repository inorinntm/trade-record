import { env } from "cloudflare:workers";
import { authenticateRequest, userScopeForIdentity } from "../../../../lib/auth-session";

export async function GET(request: Request) {
  const identity = await authenticateRequest(request, env);
  const googleConfigured = Boolean(String(env.GOOGLE_CLIENT_ID || "").trim() && String(env.GOOGLE_CLIENT_SECRET || "").trim() && String(env.AUTH_SESSION_SECRET || "").trim().length >= 32);
  if (!identity) return Response.json({ authenticated: false, googleConfigured }, { headers: { "cache-control": "private, no-store" } });
  const scope = await userScopeForIdentity(identity, env.APP_OWNER_EMAIL);
  return Response.json({
    authenticated: true,
    googleConfigured,
    user: { email: identity.email, displayName: identity.displayName, picture: identity.picture },
    capabilities: { owner: scope === "legacy", researchWrite: scope === "legacy", gateway: scope === "legacy" },
    canLogout: identity.source === "google",
  }, { headers: { "cache-control": "private, no-store" } });
}

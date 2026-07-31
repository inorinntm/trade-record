import { env } from "cloudflare:workers";
import { getD1 } from "../../../../db";
import { AUTH_SESSION_COOKIE, createSessionToken, randomBase64Url, serializeCookie, userScopeForIdentity } from "../../../../lib/auth-session";
import { seedDemoWorkspace } from "../../../../lib/demo-workspace";

const DEMO_SESSION_TTL_SECONDS = 60 * 60 * 24;

function sameOriginRequest(request: Request): boolean {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).origin !== url.origin) return false;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  return !fetchSite || fetchSite === "same-origin" || fetchSite === "none";
}

export async function POST(request: Request) {
  if (!sameOriginRequest(request)) {
    return Response.json({ error: "Cross-origin demo sign-in rejected." }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const sessionSecret = String(env.AUTH_SESSION_SECRET || "").trim();
  if (sessionSecret.length < 32) {
    return Response.json({ error: "Demo sign-in is not configured." }, { status: 503, headers: { "cache-control": "no-store" } });
  }

  try {
    const randomId = randomBase64Url(18);
    const profile = {
      subject: `demo:${randomId}`,
      email: `demo-${randomId.slice(0, 10).toLowerCase()}@trade-record.invalid`,
      displayName: "Demo Investor",
      picture: null,
    };
    const scopeKey = await userScopeForIdentity({ ...profile, source: "demo" }, env.APP_OWNER_EMAIL);
    if (scopeKey === "legacy") throw new Error("Demo sessions cannot use the owner workspace.");
    const seeded = await seedDemoWorkspace(scopeKey);
    const now = new Date().toISOString();
    await getD1().prepare(`INSERT INTO app_users (id,provider_subject,email,display_name,avatar_url,created_at,last_login_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(provider_subject) DO UPDATE SET last_login_at=excluded.last_login_at`)
      .bind(scopeKey, profile.subject, profile.email, profile.displayName, profile.picture, now, now).run();
    const token = await createSessionToken(profile, sessionSecret, Date.now(), DEMO_SESSION_TTL_SECONDS);
    const secure = new URL(request.url).protocol === "https:";
    return Response.json({ ok: true, demo: true, expiresIn: DEMO_SESSION_TTL_SECONDS, seeded }, {
      headers: {
        "cache-control": "private, no-store",
        "set-cookie": serializeCookie(AUTH_SESSION_COOKIE, token, { maxAge: DEMO_SESSION_TTL_SECONDS, secure }),
      },
    });
  } catch (error) {
    console.error("Demo authentication failed", error instanceof Error ? error.message : error);
    return Response.json({ error: "Unable to create the demo workspace. Please try again." }, {
      status: 500,
      headers: { "cache-control": "no-store" },
    });
  }
}

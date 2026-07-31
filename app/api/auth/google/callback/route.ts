import { env } from "cloudflare:workers";
import { ensureDatabase } from "../../../../../db/bootstrap";
import { getD1 } from "../../../../../db";
import { AUTH_NONCE_COOKIE, AUTH_RETURN_COOKIE, AUTH_SESSION_COOKIE, AUTH_STATE_COOKIE, AUTH_VERIFIER_COOKIE, clearCookie, createSessionToken, readCookie, safeReturnPath, serializeCookie, userScopeForIdentity } from "../../../../../lib/auth-session";
import { exchangeGoogleCode, verifyGoogleIdToken } from "../../../../../lib/google-oidc";

function redirectWithError(origin: string, code: string, secure: boolean) {
  const headers = new Headers({ location: `${origin}/?auth_error=${encodeURIComponent(code)}`, "cache-control": "no-store" });
  for (const name of [AUTH_STATE_COOKIE, AUTH_NONCE_COOKIE, AUTH_VERIFIER_COOKIE, AUTH_RETURN_COOKIE]) headers.append("set-cookie", clearCookie(name, secure));
  return new Response(null, { status: 302, headers });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const secure = origin.startsWith("https://");
  const state = url.searchParams.get("state");
  const expectedState = readCookie(request, AUTH_STATE_COOKIE);
  if (!state || !expectedState || state !== expectedState) return redirectWithError(origin, "invalid_state", secure);
  const code = url.searchParams.get("code");
  if (!code) return redirectWithError(origin, url.searchParams.get("error") || "google_denied", secure);
  const nonce = readCookie(request, AUTH_NONCE_COOKIE);
  const verifier = readCookie(request, AUTH_VERIFIER_COOKIE);
  const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || "").trim();
  const sessionSecret = String(env.AUTH_SESSION_SECRET || "").trim();
  if (!nonce || !verifier || !clientId || !clientSecret || sessionSecret.length < 32) return redirectWithError(origin, "google_not_configured", secure);
  try {
    const idToken = await exchangeGoogleCode({ code, clientId, clientSecret, redirectUri: `${origin}/api/auth/google/callback`, codeVerifier: verifier });
    const profile = await verifyGoogleIdToken(idToken, { clientId, nonce });
    const identity = { ...profile, source: "google" as const };
    const userId = await userScopeForIdentity(identity, env.APP_OWNER_EMAIL);
    await ensureDatabase();
    const now = new Date().toISOString();
    await getD1().prepare(`INSERT INTO app_users (id,provider_subject,email,display_name,avatar_url,created_at,last_login_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(provider_subject) DO UPDATE SET email=excluded.email,display_name=excluded.display_name,
      avatar_url=excluded.avatar_url,last_login_at=excluded.last_login_at`)
      .bind(userId, profile.subject, profile.email, profile.displayName, profile.picture, now, now).run();
    const token = await createSessionToken(profile, sessionSecret);
    const headers = new Headers({ location: `${origin}${safeReturnPath(readCookie(request, AUTH_RETURN_COOKIE))}`, "cache-control": "no-store" });
    headers.append("set-cookie", serializeCookie(AUTH_SESSION_COOKIE, token, { maxAge: 60 * 60 * 24 * 30, secure }));
    for (const name of [AUTH_STATE_COOKIE, AUTH_NONCE_COOKIE, AUTH_VERIFIER_COOKIE, AUTH_RETURN_COOKIE]) headers.append("set-cookie", clearCookie(name, secure));
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("Google authentication failed", error instanceof Error ? error.message : error);
    return redirectWithError(origin, "google_auth_failed", secure);
  }
}

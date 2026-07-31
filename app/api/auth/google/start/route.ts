import { env } from "cloudflare:workers";
import { AUTH_NONCE_COOKIE, AUTH_RETURN_COOKIE, AUTH_STATE_COOKIE, AUTH_VERIFIER_COOKIE, randomBase64Url, safeReturnPath, serializeCookie, sha256Base64Url } from "../../../../../lib/auth-session";

export async function GET(request: Request) {
  const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || "").trim();
  const sessionSecret = String(env.AUTH_SESSION_SECRET || "").trim();
  const origin = new URL(request.url).origin;
  if (!clientId || !clientSecret || sessionSecret.length < 32) return Response.redirect(`${origin}/?auth_error=google_not_configured`, 302);
  const state = randomBase64Url();
  const nonce = randomBase64Url();
  const verifier = randomBase64Url(48);
  const returnTo = safeReturnPath(new URL(request.url).searchParams.get("returnTo"));
  const redirectUri = `${origin}/api/auth/google/callback`;
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  const secure = origin.startsWith("https://");
  const headers = new Headers({ location: authorization.toString(), "cache-control": "no-store" });
  for (const [name, value] of [[AUTH_STATE_COOKIE, state], [AUTH_NONCE_COOKIE, nonce], [AUTH_VERIFIER_COOKIE, verifier], [AUTH_RETURN_COOKIE, returnTo]] as const) {
    headers.append("set-cookie", serializeCookie(name, value, { maxAge: 600, secure }));
  }
  return new Response(null, { status: 302, headers });
}

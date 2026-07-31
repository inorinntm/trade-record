import { AUTH_SESSION_COOKIE, clearCookie } from "../../../../lib/auth-session";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const secure = new URL(request.url).protocol === "https:";
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store", "set-cookie": clearCookie(AUTH_SESSION_COOKIE, secure) } });
}

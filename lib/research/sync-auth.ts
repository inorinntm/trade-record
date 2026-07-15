export function canSynchronizeResearch(request: Request, secret: string | undefined): boolean {
  const requestUrl = new URL(request.url);
  if (["localhost", "127.0.0.1", "[::1]"].includes(requestUrl.hostname)) return true;
  const origin = request.headers.get("origin");
  if (origin) {
    try { if (new URL(origin).origin === requestUrl.origin) return true; } catch { /* fall through to scheduler authentication */ }
  }
  if (!secret) return false;
  const authorization = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  return request.headers.get("x-research-sync-secret") === secret || authorization === secret;
}

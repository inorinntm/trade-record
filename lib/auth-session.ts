export const AUTH_SESSION_COOKIE = "trade_record_session";
export const AUTH_STATE_COOKIE = "trade_record_oauth_state";
export const AUTH_NONCE_COOKIE = "trade_record_oauth_nonce";
export const AUTH_VERIFIER_COOKIE = "trade_record_oauth_verifier";
export const AUTH_RETURN_COOKIE = "trade_record_oauth_return";

export type AuthSession = {
  version: 1;
  subject: string;
  email: string;
  displayName: string;
  picture: string | null;
  issuedAt: number;
  expiresAt: number;
};

export type RequestIdentity = {
  subject: string;
  email: string;
  displayName: string;
  picture: string | null;
  source: "google" | "sites" | "local";
};

type IdentityEnv = {
  AUTH_SESSION_SECRET?: string;
  APP_OWNER_EMAIL?: string;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function base64UrlEncode(input: Uint8Array): string {
  let binary = "";
  for (const byte of input) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function exactArrayBuffer(value: Uint8Array): ArrayBuffer {
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
}

async function hmac(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

export async function createSessionToken(identity: Omit<RequestIdentity, "source">, secret: string, now = Date.now()): Promise<string> {
  if (secret.trim().length < 32) throw new Error("AUTH_SESSION_SECRET must be at least 32 characters.");
  const payload: AuthSession = {
    version: 1,
    subject: identity.subject,
    email: identity.email.trim().toLowerCase(),
    displayName: identity.displayName.trim() || identity.email.trim().toLowerCase(),
    picture: identity.picture,
    issuedAt: Math.floor(now / 1000),
    expiresAt: Math.floor(now / 1000) + 60 * 60 * 24 * 30,
  };
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  return `${encoded}.${base64UrlEncode(await hmac(encoded, secret))}`;
}

export async function verifySessionToken(token: string | null | undefined, secret: string | null | undefined, now = Date.now()): Promise<AuthSession | null> {
  if (!token || !secret || secret.trim().length < 32) return null;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return null;
  try {
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, exactArrayBuffer(base64UrlDecode(signature)), encoder.encode(encoded));
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(base64UrlDecode(encoded))) as Partial<AuthSession>;
    if (payload.version !== 1 || typeof payload.subject !== "string" || typeof payload.email !== "string"
      || typeof payload.displayName !== "string" || typeof payload.expiresAt !== "number" || typeof payload.issuedAt !== "number") return null;
    const nowSeconds = Math.floor(now / 1000);
    if (payload.expiresAt <= nowSeconds || payload.issuedAt > nowSeconds + 60) return null;
    return payload as AuthSession;
  } catch {
    return null;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const value = request.headers.get("cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return value ? decodeURIComponent(value.slice(name.length + 1)) : null;
}

export function serializeCookie(name: string, value: string, options: { maxAge: number; secure: boolean; httpOnly?: boolean }): string {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`,
    "SameSite=Lax",
  ];
  if (options.httpOnly !== false) attributes.push("HttpOnly");
  if (options.secure) attributes.push("Secure");
  return attributes.join("; ");
}

export function clearCookie(name: string, secure: boolean): string {
  return serializeCookie(name, "", { maxAge: 0, secure });
}

export function safeReturnPath(input: string | null | undefined): string {
  if (!input?.startsWith("/") || input.startsWith("//")) return "/";
  try {
    const url = new URL(input, "https://trade-record.local");
    if (url.origin !== "https://trade-record.local" || url.pathname.startsWith("/api/auth/")) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

export function isLocalRequest(request: Request): boolean {
  return localHosts.has(new URL(request.url).hostname);
}

export async function authenticateRequest(request: Request, env: IdentityEnv): Promise<RequestIdentity | null> {
  if (isLocalRequest(request) || new URL(request.url).hostname === "trade-record.internal") {
    return { subject: "local-development", email: "local@trade-record.invalid", displayName: "Local developer", picture: null, source: "local" };
  }
  const session = await verifySessionToken(readCookie(request, AUTH_SESSION_COOKIE), env.AUTH_SESSION_SECRET);
  if (session) {
    return { subject: session.subject, email: session.email, displayName: session.displayName, picture: session.picture, source: "google" };
  }
  const sitesEmail = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  const ownerEmail = env.APP_OWNER_EMAIL?.trim().toLowerCase();
  if (sitesEmail && (!ownerEmail || sitesEmail === ownerEmail)) {
    return { subject: `sites:${sitesEmail}`, email: sitesEmail, displayName: sitesEmail, picture: null, source: "sites" };
  }
  return null;
}

export async function userScopeForIdentity(identity: RequestIdentity, ownerEmail?: string): Promise<string> {
  const owner = ownerEmail?.trim().toLowerCase();
  if (identity.source === "local" || identity.source === "sites" || (owner && identity.email === owner)) return "legacy";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(identity.subject)));
  return `usr:${base64UrlEncode(digest).slice(0, 18)}:`;
}

export function randomBase64Url(bytes = 32): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return base64UrlEncode(value);
}

export async function sha256Base64Url(value: string): Promise<string> {
  return base64UrlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

export function decodeJwtPart(value: string): Record<string, unknown> {
  return JSON.parse(decoder.decode(base64UrlDecode(value))) as Record<string, unknown>;
}

export function jwtSigningBytes(header: string, payload: string): Uint8Array {
  return encoder.encode(`${header}.${payload}`);
}

export function decodeJwtSignature(value: string): Uint8Array {
  return base64UrlDecode(value);
}

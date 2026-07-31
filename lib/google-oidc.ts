import { decodeJwtPart, decodeJwtSignature, exactArrayBuffer, jwtSigningBytes } from "./auth-session";

export type GoogleOidcProfile = {
  subject: string;
  email: string;
  displayName: string;
  picture: string | null;
};

type GoogleTokenResponse = {
  id_token?: string;
  error?: string;
  error_description?: string;
};

const tokenEndpoint = "https://oauth2.googleapis.com/token";
const jwksEndpoint = "https://www.googleapis.com/oauth2/v3/certs";
const validIssuers = new Set(["https://accounts.google.com", "accounts.google.com"]);

export async function exchangeGoogleCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<string> {
  const response = await fetch(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.codeVerifier,
    }),
  });
  const payload = await response.json() as GoogleTokenResponse;
  if (!response.ok || !payload.id_token) throw new Error(payload.error_description || payload.error || "Google token exchange failed.");
  return payload.id_token;
}

export async function verifyGoogleIdToken(idToken: string, input: { clientId: string; nonce: string; now?: number }): Promise<GoogleOidcProfile> {
  const [encodedHeader, encodedPayload, encodedSignature, extra] = idToken.split(".");
  if (!encodedHeader || !encodedPayload || !encodedSignature || extra) throw new Error("Google returned an invalid ID token.");
  const header = decodeJwtPart(encodedHeader);
  const claims = decodeJwtPart(encodedPayload);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Google ID token algorithm is invalid.");
  const response = await fetch(jwksEndpoint, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("Unable to load Google signing keys.");
  const jwks = await response.json() as { keys?: Array<JsonWebKey & { kid?: string; alg?: string }> };
  const jwk = jwks.keys?.find((candidate) => candidate.kid === header.kid && (!candidate.alg || candidate.alg === "RS256"));
  if (!jwk) throw new Error("Google signing key was not found.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const verified = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, exactArrayBuffer(decodeJwtSignature(encodedSignature)), exactArrayBuffer(jwtSigningBytes(encodedHeader, encodedPayload)));
  if (!verified) throw new Error("Google ID token signature is invalid.");

  const audience = claims.aud;
  const audienceValid = typeof audience === "string" ? audience === input.clientId : Array.isArray(audience) && audience.includes(input.clientId);
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  if (!validIssuers.has(String(claims.iss || "")) || !audienceValid || Number(claims.exp || 0) <= nowSeconds
    || Number(claims.iat || 0) > nowSeconds + 60 || claims.nonce !== input.nonce) throw new Error("Google ID token claims are invalid.");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new Error("Google account email is not verified.");
  if (typeof claims.sub !== "string" || typeof claims.email !== "string") throw new Error("Google account identity is incomplete.");
  return {
    subject: `google:${claims.sub}`,
    email: claims.email.trim().toLowerCase(),
    displayName: typeof claims.name === "string" && claims.name.trim() ? claims.name.trim() : claims.email.trim().toLowerCase(),
    picture: typeof claims.picture === "string" ? claims.picture : null,
  };
}

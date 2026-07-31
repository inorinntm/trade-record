import { describe, expect, it } from "vitest";
import { AUTH_SESSION_COOKIE, authenticateRequest, createSessionToken, safeReturnPath, userScopeForIdentity, verifySessionToken } from "../lib/auth-session";
import { authorizeApiRequest } from "../lib/api-security";

const secret = "test-session-secret-that-is-longer-than-thirty-two-characters";
const identity = { subject: "google:demo-subject", email: "demo@example.com", displayName: "Demo User", picture: null };

describe("signed account sessions", () => {
  it("accepts an untampered session and rejects a modified signature", async () => {
    const token = await createSessionToken(identity, secret, 1_800_000_000_000);
    expect(await verifySessionToken(token, secret, 1_800_000_001_000)).toMatchObject({ subject: identity.subject, email: identity.email });
    expect(await verifySessionToken(`${token.slice(0, -1)}x`, secret, 1_800_000_001_000)).toBeNull();
  });

  it("rejects expired sessions", async () => {
    const token = await createSessionToken(identity, secret, 1_700_000_000_000);
    expect(await verifySessionToken(token, secret, 1_800_000_000_000)).toBeNull();
  });

  it("supports a short-lived isolated demo session", async () => {
    const issuedAt = Date.now();
    const demo = { ...identity, subject: "demo:isolated-browser-session", email: "demo@trade-record.invalid" };
    const token = await createSessionToken(demo, secret, issuedAt, 60 * 60 * 24);
    expect(await verifySessionToken(token, secret, issuedAt + 60 * 60 * 24 * 1_000 - 1_000)).toMatchObject({ subject: demo.subject });
    expect(await verifySessionToken(token, secret, issuedAt + 60 * 60 * 24 * 1_000)).toBeNull();
    const request = new Request("https://app.example/api/state", { headers: { cookie: `${AUTH_SESSION_COOKIE}=${encodeURIComponent(token)}` } });
    expect(await authenticateRequest(request, { AUTH_SESSION_SECRET: secret })).toMatchObject({ source: "demo" });
  });

  it("keeps return paths on the same origin", () => {
    expect(safeReturnPath("/positions?mode=paper")).toBe("/positions?mode=paper");
    expect(safeReturnPath("//evil.example/path")).toBe("/");
    expect(safeReturnPath("https://evil.example/path")).toBe("/");
    expect(safeReturnPath("/api/auth/google/start")).toBe("/");
  });

  it("derives a stable opaque workspace and preserves the owner workspace", async () => {
    const google = { ...identity, source: "google" as const };
    const first = await userScopeForIdentity(google, "owner@example.com");
    expect(first).toMatch(/^usr:[A-Za-z0-9_-]{18}:$/);
    expect(await userScopeForIdentity(google, "owner@example.com")).toBe(first);
    expect(await userScopeForIdentity({ ...google, email: "owner@example.com" }, "owner@example.com")).toBe("legacy");
  });

  it("allows a Google session but keeps public research mutations owner-only", async () => {
    const token = await createSessionToken(identity, secret);
    const headers = { cookie: `${AUTH_SESSION_COOKIE}=${encodeURIComponent(token)}`, origin: "https://app.example", "sec-fetch-site": "same-origin" };
    const state = await authorizeApiRequest(new Request("https://app.example/api/state", { headers }), { AUTH_SESSION_SECRET: secret, APP_OWNER_EMAIL: "owner@example.com" });
    expect(state).toMatchObject({ allowed: true, owner: false });
    expect(state.scope).toMatch(/^usr:/);
    const research = await authorizeApiRequest(new Request("https://app.example/api/research", { method: "POST", headers }), { AUTH_SESSION_SECRET: secret, APP_OWNER_EMAIL: "owner@example.com" });
    expect(research).toMatchObject({ allowed: false, status: 403 });
  });
});

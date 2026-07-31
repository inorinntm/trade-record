import { describe, expect, it } from "vitest";
import { apiRateLimitPolicy, authorizeApiRequest } from "../lib/api-security";

describe("API security boundary", () => {
  it("allows local development without weakening hosted requests", async () => {
    expect((await authorizeApiRequest(new Request("http://127.0.0.1:4173/api/state"), {})).allowed).toBe(true);
    expect((await authorizeApiRequest(new Request("https://app.example/api/state"), {})).status).toBe(401);
  });

  it("routes non-owner Sites identities through Google sign-in", async () => {
    const request = new Request("https://app.example/api/state", { headers: { "oai-authenticated-user-email": "other@example.com" } });
    expect((await authorizeApiRequest(request, { APP_OWNER_EMAIL: "owner@example.com" })).status).toBe(403);
  });

  it("rejects cross-origin browser mutations", async () => {
    const request = new Request("https://app.example/api/research", {
      method: "POST",
      headers: { "oai-authenticated-user-email": "owner@example.com", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    });
    expect((await authorizeApiRequest(request, { APP_OWNER_EMAIL: "owner@example.com" })).status).toBe(403);
  });

  it("accepts the scheduler secret only on service routes", async () => {
    const headers = { authorization: "Bearer secret" };
    expect((await authorizeApiRequest(new Request("https://app.example/api/research/monitor", { method: "POST", headers }), { RESEARCH_SYNC_SECRET: "secret" })).allowed).toBe(true);
    expect((await authorizeApiRequest(new Request("https://app.example/api/state", { method: "POST", headers }), { RESEARCH_SYNC_SECRET: "secret" })).allowed).toBe(false);
  });

  it("scopes the Gateway bridge secret to its live-sync endpoint", async () => {
    const headers = { authorization: "Bearer gateway-secret" };
    const env = { IBKR_LIVE_SYNC_SECRET: "gateway-secret" };
    expect((await authorizeApiRequest(new Request("https://app.example/api/sync/ibkr/live", { method: "POST", headers }), env)).allowed).toBe(true);
    expect((await authorizeApiRequest(new Request("https://app.example/api/state", { method: "POST", headers }), env)).allowed).toBe(false);
  });

  it("places costly AI and synchronization work in a tighter bucket", () => {
    expect(apiRateLimitPolicy(new Request("https://app.example/api/research/monitor", { method: "POST" }))).toMatchObject({ bucket: "expensive", limit: 12 });
    expect(apiRateLimitPolicy(new Request("https://app.example/api/sync/ibkr"))).toMatchObject({ bucket: "read", limit: 600 });
    expect(apiRateLimitPolicy(new Request("https://app.example/api/sync/ibkr/live", { method: "POST" }))).toMatchObject({ bucket: "gateway", limit: 240 });
    expect(apiRateLimitPolicy(new Request("https://app.example/api/state", { method: "POST" }))).toMatchObject({ bucket: "mutation", limit: 120 });
  });
});

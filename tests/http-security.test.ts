import { describe, expect, it } from "vitest";
import { withSecurityHeaders } from "../lib/http-security";

describe("HTTP security headers", () => {
  it("adds browser hardening headers to hosted responses", async () => {
    const response = withSecurityHeaders(new Response("ok"), "https://app.example/");
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("strict-transport-security")).toContain("max-age=31536000");
  });

  it("preserves a route-specific stricter policy and omits HSTS on local HTTP", () => {
    const response = withSecurityHeaders(new Response(null, {
      headers: { "content-security-policy": "sandbox; default-src 'none'" },
    }), "http://127.0.0.1:4173/");
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect(response.headers.has("strict-transport-security")).toBe(false);
  });
});

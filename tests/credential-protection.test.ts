import { describe, expect, it } from "vitest";
import { isProtectedCredential, protectCredential, revealCredential } from "../lib/credential-protection";

describe("credential protection", () => {
  it("round-trips encrypted credentials without storing plaintext", async () => {
    const encrypted = await protectCredential("top-secret-token", "workspace-key");
    expect(isProtectedCredential(encrypted)).toBe(true);
    expect(encrypted).not.toContain("top-secret-token");
    await expect(revealCredential(encrypted, "workspace-key")).resolves.toBe("top-secret-token");
  });

  it("fails closed when the encryption key is missing or wrong", async () => {
    const encrypted = await protectCredential("top-secret-token", "workspace-key");
    await expect(revealCredential(encrypted, undefined)).resolves.toBeUndefined();
    await expect(revealCredential(encrypted, "wrong-key")).resolves.toBeUndefined();
  });

  it("continues reading legacy plaintext until it is migrated", async () => {
    await expect(revealCredential("legacy-token", undefined)).resolves.toBe("legacy-token");
  });
});

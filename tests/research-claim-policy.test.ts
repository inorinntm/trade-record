import { describe, expect, it } from "vitest";
import { isFormalResearchClaim, shouldAutoConfirmOfficialFact } from "../lib/research/claim-policy";

describe("research Claim review policy", () => {
  const evidence = "Revenue was $10.0 billion for the quarter.";
  const officialFact = {
    claimType: "FACT",
    confidence: 99,
    evidenceQuote: evidence,
    rawText: `Quarterly results. ${evidence} End of release.`,
    sourceLevel: "A",
    isPrimarySource: true,
  };

  it("auto-confirms only high-confidence facts with verbatim evidence from an A-level primary document", () => {
    expect(shouldAutoConfirmOfficialFact(officialFact)).toBe(true);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, claimType: "INFERENCE" })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, sourceLevel: "B" })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, isPrimarySource: false })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, confidence: 94 })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, evidenceQuote: "Not in the source." })).toBe(false);
  });

  it("keeps pending and rejected Claims out of formal research views", () => {
    expect(isFormalResearchClaim({ reviewStatus: "CONFIRMED" })).toBe(true);
    expect(isFormalResearchClaim({ reviewStatus: "EDITED" })).toBe(true);
    expect(isFormalResearchClaim({ reviewStatus: "PENDING" })).toBe(false);
    expect(isFormalResearchClaim({ reviewStatus: "REJECTED" })).toBe(false);
  });
});

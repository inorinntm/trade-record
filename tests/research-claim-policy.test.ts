import { describe, expect, it } from "vitest";
import { isEquityResearchRelevantClaim, isFormalResearchClaim, shouldAutoConfirmOfficialFact } from "../lib/research/claim-policy";

describe("research Claim review policy", () => {
  const evidence = "Revenue was $10.0 billion for the quarter.";
  const officialFact = {
    claimType: "FACT",
    evidenceQuote: evidence,
    rawText: `Quarterly results. ${evidence} End of release.`,
    sourceLevel: "A",
    isPrimarySource: true,
  };

  it("auto-confirms official facts using source identity and verbatim evidence, not an AI confidence score", () => {
    expect(shouldAutoConfirmOfficialFact(officialFact)).toBe(true);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, claimType: "INFERENCE" })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, sourceLevel: "B" })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, isPrimarySource: false })).toBe(false);
    expect(shouldAutoConfirmOfficialFact({ ...officialFact, evidenceQuote: "Not in the source." })).toBe(false);
  });

  it("keeps pending and rejected Claims out of formal research views", () => {
    expect(isFormalResearchClaim({ reviewStatus: "CONFIRMED" })).toBe(true);
    expect(isFormalResearchClaim({ reviewStatus: "EDITED" })).toBe(true);
    expect(isFormalResearchClaim({ reviewStatus: "PENDING" })).toBe(false);
    expect(isFormalResearchClaim({ reviewStatus: "REJECTED" })).toBe(false);
  });

  it("excludes ordinary promotions while retaining market-relevant fundamentals", () => {
    const promotion = {
      claimText: "GeForce NOW members can save $35 on a 12-month membership.",
      topic: "Membership promotion",
      materiality: "MEDIUM",
    };
    expect(isEquityResearchRelevantClaim(promotion)).toBe(false);
    expect(isFormalResearchClaim({ ...promotion, reviewStatus: "CONFIRMED" })).toBe(false);
    expect(isEquityResearchRelevantClaim({
      claimText: "BofA maintains a Buy rating with a $350 price target.",
      materiality: "HIGH",
    })).toBe(false);
    expect(isEquityResearchRelevantClaim({
      claimText: "Azure revenue increased 40% year over year.",
      topic: "Cloud revenue",
      materiality: "HIGH",
    })).toBe(true);
  });
});

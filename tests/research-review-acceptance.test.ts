import { describe, expect, it } from "vitest";
import {
  acceptedAiClaimBindValues,
  acceptedAiClaimInsertSql,
} from "../lib/research/review-acceptance";

describe("research review acceptance", () => {
  it("keeps accepted-Claim SQL placeholders aligned with its bound values", () => {
    const values = acceptedAiClaimBindValues({
      claimId: "claim-1",
      companyId: "company-1",
      documentId: "document-1",
      claimText: "Revenue increased.",
      normalizedClaimText: "revenue increased",
      claimType: "FACT",
      topic: "Revenue",
      materiality: "HIGH",
      evidenceQuote: "Revenue increased.",
      evidenceLocation: "Results",
      observedAt: "2026-07-16T00:00:00.000Z",
    });

    expect(acceptedAiClaimInsertSql.match(/\?/g)).toHaveLength(values.length);
    expect(values).toHaveLength(15);
  });
});

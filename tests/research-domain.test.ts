import { describe, expect, it } from "vitest";
import {
  buildDailyBrief,
  calculateReviewPriority,
  countClaimSources,
  normalizeClaimText,
  priorityBand,
  sha256Hex,
  validateCanonicalLink,
  validateFactEvidence,
} from "../lib/research/domain";
import { researchActionSchema } from "../lib/research/validation";

describe("research action validation", () => {
  it("accepts bounded source-level changes and requires at least one changed dimension", () => {
    expect(researchActionSchema.parse({
      action: "updateSourceLevel",
      data: { id: "source-1", credibilityLevel: "D" },
    })).toMatchObject({ data: { credibilityLevel: "D" } });
    expect(researchActionSchema.parse({
      action: "updateSourceLevel",
      data: { id: "source-1", defaultReliabilityScore: 70 },
    })).toMatchObject({ data: { defaultReliabilityScore: 70 } });
    expect(() => researchActionSchema.parse({
      action: "updateSourceLevel",
      data: { id: "source-1" },
    })).toThrow();
    expect(() => researchActionSchema.parse({
      action: "updateSourceLevel",
      data: { id: "source-1", defaultReliabilityScore: 101 },
    })).toThrow();
  });
});

describe("research Claim evidence", () => {
  it("requires a verbatim evidence quote for FACT Claims", () => {
    expect(validateFactEvidence({ claimType: "FACT", rawText: "Revenue increased 20%." }).valid).toBe(false);
    expect(validateFactEvidence({ claimType: "FACT", evidenceQuote: "Revenue increased 20%.", rawText: "Revenue increased 20%." }).valid).toBe(true);
    expect(validateFactEvidence({ claimType: "FACT", evidenceQuote: "Revenue increased 30%.", rawText: "Revenue increased 20%." }).valid).toBe(false);
  });

  it("normalizes candidate Claim text without changing preserved source text", () => {
    expect(normalizeClaimText("  Revenue—GREW   20%  ")).toBe("revenue grew 20%");
  });

  it("uses byte-exact SHA-256 for exact duplicates", async () => {
    expect(await sha256Hex("same text")).toBe(await sha256Hex("same text"));
    expect(await sha256Hex("same text")).not.toBe(await sha256Hex("same text "));
  });
});

describe("canonical Claims and provenance", () => {
  it("rejects self, cross-company, nested, and cyclic canonical links", () => {
    expect(validateCanonicalLink({ id: "a", companyId: "one" }, { id: "a", companyId: "one" }).valid).toBe(false);
    const result = validateCanonicalLink(
      { id: "a", companyId: "one" },
      { id: "b", companyId: "two", canonicalClaimId: "root" },
      ["a"],
    );
    expect(result.errors).toHaveLength(3);
  });

  it("counts unique documents and never treats secondary A/B reporting as independent automatically", () => {
    expect(countClaimSources([
      { documentId: "primary", sourceRole: "ORIGINAL", isIndependentSource: true, isOriginalSource: true, sourceType: "SEC" },
      { documentId: "wire", sourceRole: "SECONDARY_REPORT", isIndependentSource: false, isOriginalSource: false, sourceType: "NEWS" },
      { documentId: "sns", sourceRole: "REPOST", isIndependentSource: false, isOriginalSource: false, sourceType: "SNS" },
      { documentId: "sns", sourceRole: "COMMENTARY", isIndependentSource: false, isOriginalSource: false, sourceType: "SNS" },
    ])).toEqual({
      originalSourceCount: 1,
      independentSourceCount: 1,
      independentConfirmationCount: 0,
      secondaryReportCount: 2,
      snsRepostCount: 1,
      totalDocumentCount: 3,
    });
  });
});

describe("research queue and Daily Brief", () => {
  it("prioritizes A-level CRITICAL Claims ahead of conflicts and low-confidence work", () => {
    const primaryCritical = calculateReviewPriority({ taskType: "CLAIM_REVIEW", sourceLevel: "A", materiality: "CRITICAL" });
    const conflict = calculateReviewPriority({ taskType: "CONFLICT_REVIEW", sourceLevel: "B", materiality: "HIGH", relationType: "CONTRADICTS" });
    const noise = calculateReviewPriority({ taskType: "CLAIM_REVIEW", sourceLevel: "E", materiality: "LOW" });
    expect(primaryCritical).toBeGreaterThan(conflict);
    expect(conflict).toBeGreaterThan(noise);
    expect(priorityBand(primaryCritical)).toBe("CRITICAL");
  });

  it("keeps only meaningful changes from the last 24 hours and deduplicates one underlying event", () => {
    const end = new Date("2026-07-14T12:00:00Z");
    const result = buildDailyBrief([
      { id: "old", itemType: "DOCUMENT_ADDED", entityType: "Document", entityId: "old", headline: "old", occurredAt: "2026-07-12T12:00:00Z", eventKey: "event-1", materiality: "CRITICAL" },
      { id: "primary", itemType: "DOCUMENT_ADDED", entityType: "Document", entityId: "primary", headline: "primary", occurredAt: "2026-07-14T08:00:00Z", eventKey: "event-2", materiality: "HIGH" },
      { id: "repost", itemType: "DOCUMENT_ADDED", entityType: "Document", entityId: "repost", headline: "repost", occurredAt: "2026-07-14T09:00:00Z", eventKey: "event-2", materiality: "LOW" },
      { id: "noise", itemType: "REVIEW_REQUIRED", entityType: "ReviewTask", entityId: "noise", headline: "noise", occurredAt: "2026-07-14T10:00:00Z", isMeaningfulChange: false },
    ], end);
    expect(result.map((item) => item.id)).toEqual(["primary"]);
  });
});

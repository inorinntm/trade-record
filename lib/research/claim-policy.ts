export type ClaimReviewStatus = "PENDING" | "CONFIRMED" | "EDITED" | "REJECTED";

export function shouldAutoConfirmOfficialFact(input: {
  claimType: string | null | undefined;
  confidence: number | null | undefined;
  evidenceQuote: string | null | undefined;
  rawText: string;
  sourceLevel: string | null | undefined;
  isPrimarySource: boolean | number | null | undefined;
}): boolean {
  const evidence = input.evidenceQuote?.trim() ?? "";
  return input.claimType === "FACT"
    && input.sourceLevel === "A"
    && Boolean(input.isPrimarySource)
    && (input.confidence ?? 0) >= 95
    && evidence.length > 0
    && input.rawText.includes(evidence);
}

export function isFormalResearchClaim(input: { reviewStatus?: string | null }): boolean {
  return input.reviewStatus === "CONFIRMED" || input.reviewStatus === "EDITED";
}

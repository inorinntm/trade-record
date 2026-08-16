import type { ResearchAiOperation } from "./schemas";

export type AiReviewStatus = "PENDING" | "CONFIRMED" | "EDITED" | "REJECTED";

export function reviewStatusForAiClaim(existing: string | null | undefined): AiReviewStatus {
  return existing === "CONFIRMED" || existing === "EDITED" || existing === "REJECTED" || existing === "PENDING"
    ? existing
    : "PENDING";
}

export function aiResultNeedsHumanReview(operation: ResearchAiOperation): boolean {
  return operation === "extractClaims" || operation === "summarizeDocument";
}

export function aiResultStatus(
  operation: ResearchAiOperation,
  pendingReviewItems: number,
): "REVIEW_REQUIRED" | "SUCCEEDED" {
  return aiResultNeedsHumanReview(operation) && pendingReviewItems > 0 ? "REVIEW_REQUIRED" : "SUCCEEDED";
}

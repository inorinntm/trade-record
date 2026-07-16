export const acceptedAiClaimInsertSql = `INSERT INTO research_claims
  (id,company_id,document_id,claim_text,normalized_claim_text,claim_type,topic,confidence,materiality,verification_status,
   review_status,evidence_quote,evidence_location,first_observed_at,last_observed_at,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,'UNVERIFIED','CONFIRMED',?,?,?,?,?,?)`;

export type AcceptedAiClaimInsertInput = {
  claimId: string;
  companyId: string;
  documentId: string;
  claimText: string;
  normalizedClaimText: string;
  claimType: string;
  topic: string | null;
  materiality: string;
  evidenceQuote: string | null;
  evidenceLocation: string | null;
  observedAt: string;
};

export function acceptedAiClaimBindValues(input: AcceptedAiClaimInsertInput) {
  return [
    input.claimId,
    input.companyId,
    input.documentId,
    input.claimText,
    input.normalizedClaimText,
    input.claimType,
    input.topic,
    0,
    input.materiality,
    input.evidenceQuote,
    input.evidenceLocation,
    input.observedAt,
    input.observedAt,
    input.observedAt,
    input.observedAt,
  ] as const;
}

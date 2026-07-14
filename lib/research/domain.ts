import type {
  ClaimRelationType,
  ClaimSourceRole,
  ClaimType,
  CredibilityLevel,
  Materiality,
  SourceType,
} from "./types";

export class ResearchDomainError extends Error {
  constructor(message: string, readonly issues: string[] = [message]) {
    super(message);
    this.name = "ResearchDomainError";
  }
}

export async function sha256Hex(content: string | Uint8Array): Promise<string> {
  const bytes = typeof content === "string"
    ? new TextEncoder().encode(content)
    : Uint8Array.from(content);
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function normalizeClaimText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}%$]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateFactEvidence(input: {
  claimType: ClaimType;
  evidenceQuote?: string | null;
  rawText: string;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const quote = input.evidenceQuote?.trim() ?? "";
  if (input.claimType === "FACT" && !quote) {
    errors.push("FACT claims require an evidence quote.");
  }
  if (quote && !input.rawText.includes(quote)) {
    errors.push("Evidence quote must occur verbatim in the preserved document text.");
  }
  return { valid: errors.length === 0, errors };
}

export function assertFactEvidence(input: {
  claimType: ClaimType;
  evidenceQuote?: string | null;
  rawText: string;
}): void {
  const result = validateFactEvidence(input);
  if (!result.valid) throw new ResearchDomainError("Invalid Claim evidence.", result.errors);
}

export interface CanonicalClaimNode {
  id: string;
  companyId: string;
  canonicalClaimId?: string | null;
}

export function validateCanonicalLink(
  claim: CanonicalClaimNode,
  canonical: CanonicalClaimNode,
  canonicalAncestorIds: readonly string[] = [],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (claim.id === canonical.id) errors.push("A Claim cannot point to itself as canonical.");
  if (claim.companyId !== canonical.companyId) errors.push("Canonical Claims must belong to the same company.");
  if (canonical.canonicalClaimId) errors.push("The canonical target must be a root Claim.");
  if (canonicalAncestorIds.includes(claim.id)) errors.push("The canonical link would create a cycle.");
  return { valid: errors.length === 0, errors };
}

export function assertCanonicalLink(
  claim: CanonicalClaimNode,
  canonical: CanonicalClaimNode,
  canonicalAncestorIds: readonly string[] = [],
): void {
  const result = validateCanonicalLink(claim, canonical, canonicalAncestorIds);
  if (!result.valid) throw new ResearchDomainError("Invalid canonical Claim link.", result.errors);
}

export interface ClaimSourceLike {
  documentId: string;
  sourceRole: ClaimSourceRole;
  isIndependentSource: boolean;
  isOriginalSource: boolean;
  sourceType?: SourceType | null;
  deletedAt?: string | Date | null;
}

export interface ClaimSourceCounts {
  originalSourceCount: number;
  independentSourceCount: number;
  independentConfirmationCount: number;
  secondaryReportCount: number;
  snsRepostCount: number;
  totalDocumentCount: number;
}

export function countClaimSources(sources: readonly ClaimSourceLike[]): ClaimSourceCounts {
  const grouped = new Map<string, {
    roles: Set<ClaimSourceRole>;
    independent: boolean;
    original: boolean;
    sourceTypes: Set<SourceType>;
  }>();

  for (const source of sources) {
    if (source.deletedAt) continue;
    const group = grouped.get(source.documentId) ?? {
      roles: new Set<ClaimSourceRole>(), independent: false, original: false, sourceTypes: new Set<SourceType>(),
    };
    group.roles.add(source.sourceRole);
    group.original ||= source.isOriginalSource || source.sourceRole === "ORIGINAL";
    group.independent ||= source.isIndependentSource || source.sourceRole === "INDEPENDENT_CONFIRMATION";
    if (source.sourceType) group.sourceTypes.add(source.sourceType);
    grouped.set(source.documentId, group);
  }

  const documents = [...grouped.values()];
  const originalSourceCount = documents.filter((item) => item.original).length;
  const independentConfirmationCount = documents.filter((item) => !item.original && item.independent).length;
  const secondaryReportCount = documents.filter((item) =>
    !item.original && !item.independent && ["SECONDARY_REPORT", "COMMENTARY", "REPOST"].some((role) => item.roles.has(role as ClaimSourceRole)),
  ).length;
  const snsRepostCount = documents.filter((item) =>
    item.sourceTypes.has("SNS") && ["SECONDARY_REPORT", "COMMENTARY", "REPOST"].some((role) => item.roles.has(role as ClaimSourceRole)),
  ).length;

  return {
    originalSourceCount,
    independentSourceCount: originalSourceCount + independentConfirmationCount,
    independentConfirmationCount,
    secondaryReportCount,
    snsRepostCount,
    totalDocumentCount: documents.length,
  };
}

export interface ReviewPriorityInput {
  taskType: string;
  sourceLevel?: CredibilityLevel | null;
  materiality?: Materiality | null;
  relationType?: ClaimRelationType | null;
  catalystImportance?: Materiality | null;
  riskSeverity?: Materiality | null;
}

const MATERIALITY_SCORE: Record<Materiality, number> = {
  CRITICAL: 220,
  HIGH: 140,
  MEDIUM: 60,
  LOW: 15,
};

export function calculateReviewPriority(input: ReviewPriorityInput): number {
  let score = input.materiality ? MATERIALITY_SCORE[input.materiality] : 0;
  if (input.sourceLevel === "A") score += 500;
  else if (input.sourceLevel === "B") score += 220;
  else if (input.sourceLevel === "D") score -= 60;
  else if (input.sourceLevel === "E") score -= 140;

  if (input.sourceLevel === "A" && input.materiality === "CRITICAL") score += 500;
  if (input.taskType === "CONFLICT_REVIEW" || input.relationType === "CONTRADICTS") score += 850;
  if (input.relationType === "CORRECTS") score += 780;
  if (input.taskType === "FAILED_PROCESSING") score += 180;
  if (input.catalystImportance) score += MATERIALITY_SCORE[input.catalystImportance] + 300;
  if (input.riskSeverity) score += MATERIALITY_SCORE[input.riskSeverity] + 260;
  return Math.max(0, score);
}

export function priorityBand(score: number): "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" {
  if (score >= 950) return "CRITICAL";
  if (score >= 600) return "HIGH";
  if (score >= 180) return "MEDIUM";
  return "LOW";
}

export function sortReviewTasks<T extends ReviewPriorityInput & { createdAt: string | Date }>(tasks: readonly T[]): T[] {
  return [...tasks].sort((left, right) => {
    const score = calculateReviewPriority(right) - calculateReviewPriority(left);
    return score || new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
  });
}

export interface DailyBriefCandidate {
  id: string;
  itemType: string;
  entityType: string;
  entityId: string;
  companyId?: string | null;
  headline: string;
  details?: string | null;
  occurredAt: string | Date;
  materiality?: Materiality | null;
  eventKey?: string | null;
  canonicalClaimId?: string | null;
  originalSourceDocumentId?: string | null;
  duplicateGroupId?: string | null;
  isMeaningfulChange?: boolean;
}

export function dailyBriefDedupeKey(item: DailyBriefCandidate): string {
  return item.eventKey
    ?? item.canonicalClaimId
    ?? item.originalSourceDocumentId
    ?? item.duplicateGroupId
    ?? `${item.entityType}:${item.entityId}`;
}

export function buildDailyBrief<T extends DailyBriefCandidate>(
  candidates: readonly T[],
  windowEnd = new Date(),
  windowHours = 24,
): Array<T & { dedupeKey: string }> {
  const windowStart = new Date(windowEnd.getTime() - windowHours * 3_600_000);
  const selected = new Map<string, T>();
  for (const candidate of candidates) {
    const occurredAt = new Date(candidate.occurredAt);
    if (
      Number.isNaN(occurredAt.getTime()) ||
      occurredAt < windowStart ||
      occurredAt > windowEnd ||
      candidate.isMeaningfulChange === false
    ) continue;
    const key = dailyBriefDedupeKey(candidate);
    const previous = selected.get(key);
    if (!previous) {
      selected.set(key, candidate);
      continue;
    }
    const previousScore = previous.materiality ? MATERIALITY_SCORE[previous.materiality] : 0;
    const candidateScore = candidate.materiality ? MATERIALITY_SCORE[candidate.materiality] : 0;
    if (candidateScore > previousScore || (candidateScore === previousScore && occurredAt > new Date(previous.occurredAt))) {
      selected.set(key, candidate);
    }
  }
  return [...selected.entries()]
    .map(([dedupeKey, item]) => ({ ...item, dedupeKey }))
    .sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime());
}

import { isEquityResearchRelevantClaim } from "./claim-policy";

export interface ReviewQueueTaskLike {
  id: string;
  companyId?: string | null;
  documentId?: string | null;
  claimId?: string | null;
  taskType?: string | null;
  aiSuggestion?: unknown;
  suggestion?: unknown;
  status?: string | null;
  snoozedUntil?: string | null;
  priorityScore?: number | null;
  createdAt?: string | null;
}

export function parseReviewSuggestion(value?: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function isActiveReviewTask(task: ReviewQueueTaskLike, now = new Date()): boolean {
  if (!task.status || ["PENDING", "IN_PROGRESS", "ACTIVE"].includes(task.status)) return true;
  if (task.status !== "SNOOZED") return false;
  return !task.snoozedUntil || new Date(task.snoozedUntil).getTime() <= now.getTime();
}

export function isActionableReviewTask(
  task: ReviewQueueTaskLike,
  currentDocumentIds: ReadonlySet<string>,
  now = new Date(),
): boolean {
  if (!isActiveReviewTask(task, now)) return false;
  const parsed = parseReviewSuggestion(task.aiSuggestion ?? task.suggestion);
  const structuredSummary = typeof parsed?.summary === "string";
  const structuredClaims = Array.isArray(parsed?.claims) && parsed.claims.some((claim) => {
    if (!claim || typeof claim !== "object" || Array.isArray(claim)) return false;
    const record = claim as Record<string, unknown>;
    return isEquityResearchRelevantClaim({
      claimText: typeof record.claimText === "string" ? record.claimText : null,
      evidenceQuote: typeof record.evidenceQuote === "string" ? record.evidenceQuote : null,
      topic: typeof record.topic === "string" ? record.topic : null,
      materiality: typeof record.materiality === "string" ? record.materiality : null,
    });
  });
  if (task.documentId && !currentDocumentIds.has(task.documentId) && !structuredSummary && !structuredClaims && !task.claimId) return false;
  if (task.taskType === "SUMMARY_REVIEW") return structuredSummary;
  if (task.taskType === "CLAIM_REVIEW") return Boolean(task.claimId) || structuredClaims;
  return true;
}

export function selectActionableReviewTasks<T extends ReviewQueueTaskLike>(
  tasks: readonly T[],
  currentDocumentIds: ReadonlySet<string>,
  options: { companyId?: string; now?: Date } = {},
): T[] {
  return tasks
    .filter((task) => (!options.companyId || task.companyId === options.companyId)
      && isActionableReviewTask(task, currentDocumentIds, options.now))
    .sort((left, right) => (right.priorityScore ?? 0) - (left.priorityScore ?? 0)
      || String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? "")));
}

import type {
  researchAiProcessingRecords,
  researchAuditLogs,
  researchCatalysts,
  researchClaimRelations,
  researchClaims,
  researchClaimSources,
  researchCompanies,
  researchDocumentChunks,
  researchDocumentEngagements,
  researchDocumentTranslations,
  researchDocuments,
  researchFeedSubscriptions,
  researchFetchRuns,
  researchNotes,
  researchMonitoringCheckpoints,
  researchInboxItems,
  researchReviewTasks,
  researchRisks,
  researchScenarioEvidence,
  researchScenarios,
  researchSources,
} from "../../db/research-schema";

export const researchStatuses = [
  "WATCHING", "RESEARCHING", "REVIEW_REQUIRED", "THESIS_STABLE", "THESIS_CHANGED", "COOLING", "ARCHIVED",
] as const;
export const sourceTypes = ["COMPANY_IR", "SEC", "REGULATOR", "GOVERNMENT", "COURT", "NEWS", "RESEARCH", "SNS", "USER", "OTHER"] as const;
export const credibilityLevels = ["A", "B", "C", "D", "E"] as const;
export const documentTypes = ["FILING", "PRESS_RELEASE", "EARNINGS_RELEASE", "PRESENTATION", "CONFERENCE", "INVESTOR_EVENT", "TRANSCRIPT", "NEWS", "RESEARCH_REPORT", "SNS_POST", "COURT_DOCUMENT", "REGULATORY_DOCUMENT", "GOVERNMENT_DOCUMENT", "USER_NOTE", "OTHER"] as const;
export const claimTypes = ["FACT", "INFERENCE", "OPINION", "RUMOR", "FORECAST"] as const;
export const materialities = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export const verificationStatuses = ["VERIFIED", "PARTIALLY_VERIFIED", "UNVERIFIED", "DISPUTED", "FALSE", "OUTDATED"] as const;
export const reviewStatuses = ["PENDING", "CONFIRMED", "EDITED", "REJECTED"] as const;
export const claimSourceRoles = ["ORIGINAL", "INDEPENDENT_CONFIRMATION", "SECONDARY_REPORT", "COMMENTARY", "REPOST", "CORRECTION"] as const;
export const claimRelationTypes = ["SUPPORTS", "CONTRADICTS", "UPDATES", "SUPERSEDES", "DUPLICATES", "DERIVED_FROM", "CORRECTS", "CLARIFIES"] as const;
export const scenarioTypes = ["BULL", "BASE", "BEAR"] as const;
export const scenarioStatuses = ["ACTIVE", "STRENGTHENED", "WEAKENED", "TRIGGERED", "INVALIDATED", "ARCHIVED"] as const;
export const scenarioImpacts = ["SUPPORTS", "WEAKENS", "INVALIDATES", "NEUTRAL"] as const;
export const importanceLevels = materialities;
export const reviewTaskStatuses = ["PENDING", "IN_PROGRESS", "SNOOZED", "CONFIRMED", "EDITED", "REJECTED", "COMPLETED", "CANCELLED"] as const;

export type ResearchStatus = (typeof researchStatuses)[number];
export type SourceType = (typeof sourceTypes)[number];
export type CredibilityLevel = (typeof credibilityLevels)[number];
export type DocumentType = (typeof documentTypes)[number];
export type ClaimType = (typeof claimTypes)[number];
export type Materiality = (typeof materialities)[number];
export type VerificationStatus = (typeof verificationStatuses)[number];
export type ReviewStatus = (typeof reviewStatuses)[number];
export type ClaimSourceRole = (typeof claimSourceRoles)[number];
export type ClaimRelationType = (typeof claimRelationTypes)[number];
export type ScenarioType = (typeof scenarioTypes)[number];
export type ScenarioStatus = (typeof scenarioStatuses)[number];
export type ScenarioImpact = (typeof scenarioImpacts)[number];
export type ReviewTaskStatus = (typeof reviewTaskStatuses)[number];

export type ResearchCompany = typeof researchCompanies.$inferSelect;
export type ResearchSource = typeof researchSources.$inferSelect;
export type ResearchFeedSubscription = typeof researchFeedSubscriptions.$inferSelect;
export type ResearchFetchRun = typeof researchFetchRuns.$inferSelect;
export type ResearchDocument = typeof researchDocuments.$inferSelect;
export type ResearchDocumentChunk = typeof researchDocumentChunks.$inferSelect;
export type ResearchDocumentEngagement = typeof researchDocumentEngagements.$inferSelect;
export type ResearchDocumentTranslation = typeof researchDocumentTranslations.$inferSelect;
export type ResearchClaim = typeof researchClaims.$inferSelect;
export type ResearchClaimSource = typeof researchClaimSources.$inferSelect;
export type ResearchClaimRelation = typeof researchClaimRelations.$inferSelect;
export type ResearchScenario = typeof researchScenarios.$inferSelect;
export type ResearchScenarioEvidence = typeof researchScenarioEvidence.$inferSelect;
export type ResearchCatalyst = typeof researchCatalysts.$inferSelect;
export type ResearchRisk = typeof researchRisks.$inferSelect;
export type ResearchReviewTask = typeof researchReviewTasks.$inferSelect;
export type ResearchMonitoringCheckpoint = typeof researchMonitoringCheckpoints.$inferSelect;
export type ResearchInboxItem = typeof researchInboxItems.$inferSelect;
export type ResearchAuditLog = typeof researchAuditLogs.$inferSelect;
export type ResearchAiProcessingRecord = typeof researchAiProcessingRecords.$inferSelect;
export type ResearchNote = typeof researchNotes.$inferSelect;

export interface ResearchDailyBriefItem {
  id: string;
  itemType: string;
  entityType: string;
  entityId: string;
  companyId: string | null;
  headline: string;
  details: string | null;
  occurredAt: string;
  materiality: Materiality | null;
  dedupeKey: string;
}

export interface ResearchDashboard {
  generatedAt: string;
  windowStart: string;
  metrics: {
    companies: number;
    documents: number;
    claims: number;
    pendingReviews: number;
    upcomingCatalysts: number;
    failedFetchRuns: number;
  };
  sourceDistribution: Array<{ level: CredibilityLevel; count: number }>;
  dailyBrief: ResearchDailyBriefItem[];
}

export interface ResearchState {
  dashboard: ResearchDashboard;
  companies: ResearchCompany[];
  sources: ResearchSource[];
  feedSubscriptions: ResearchFeedSubscription[];
  fetchRuns: ResearchFetchRun[];
  documents: ResearchDocument[];
  documentEngagements: ResearchDocumentEngagement[];
  documentTranslations: ResearchDocumentTranslation[];
  documentChunks: ResearchDocumentChunk[];
  claims: ResearchClaim[];
  claimSources: ResearchClaimSource[];
  claimRelations: ResearchClaimRelation[];
  scenarios: ResearchScenario[];
  scenarioEvidence: ResearchScenarioEvidence[];
  catalysts: ResearchCatalyst[];
  risks: ResearchRisk[];
  reviewTasks: ResearchReviewTask[];
  monitoringCheckpoints: ResearchMonitoringCheckpoint[];
  inboxItems: ResearchInboxItem[];
  notes: ResearchNote[];
  auditLogs: ResearchAuditLog[];
  aiProcessingRecords: ResearchAiProcessingRecord[];
  archive: Array<{ entityType: string; id: string; label: string; deletedAt: string }>;
}

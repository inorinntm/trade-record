export type SourceLevel = "A" | "B" | "C" | "D" | "E";
export type ClaimType = "FACT" | "INFERENCE" | "OPINION" | "RUMOR" | "FORECAST";
export type Materiality = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type ReviewStatus = "PENDING" | "CONFIRMED" | "EDITED" | "REJECTED";

export type ResearchCompany = {
  id: string;
  ticker: string;
  companyName?: string;
  name?: string;
  legalName?: string | null;
  exchange?: string | null;
  country?: string | null;
  sector?: string | null;
  industry?: string | null;
  description?: string | null;
  website?: string | null;
  investorRelationsUrl?: string | null;
  researchStatus?: string;
  currentThesis?: string | null;
  thesisLastUpdatedAt?: string | null;
  lastReviewedAt?: string | null;
  nextReviewDate?: string | null;
  tags?: string[] | string | null;
  isDemo?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchSource = {
  id: string;
  name: string;
  domain?: string | null;
  sourceType?: string;
  credibilityLevel?: SourceLevel;
  defaultReliabilityScore?: number;
  notes?: string | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchDocument = {
  id: string;
  companyId?: string | null;
  sourceId?: string | null;
  title: string;
  url?: string | null;
  author?: string | null;
  publishedAt?: string | null;
  eventAt?: string | null;
  eventEndAt?: string | null;
  activityKind?: string | null;
  dateConfidence?: string | null;
  importedAt?: string | null;
  rawText?: string | null;
  rawTextPreview?: string | null;
  rawTextLength?: number;
  summary?: string | null;
  documentType?: string;
  sourceLevelSnapshot?: SourceLevel;
  language?: string | null;
  contentHash?: string | null;
  originalSourceDocumentId?: string | null;
  duplicateGroupId?: string | null;
  processingStatus?: string;
  reviewStatus?: ReviewStatus;
  isPrimarySource?: boolean;
  rawObjectKey?: string | null;
  previewImageUrl?: string | null;
  transcriptUrl?: string | null;
  downloadUrl?: string | null;
  accessMode?: string | null;
  mimeType?: string | null;
  tags?: string[] | string | null;
  isDemo?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchDocumentEngagement = {
  id: string;
  documentId: string;
  isFavorite?: boolean;
  isLiked?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchDocumentTranslation = {
  id: string;
  documentId: string;
  targetLanguage: string;
  translatedTitle: string;
  translatedSummary?: string | null;
  translatedKeyPoints?: string[] | string | null;
  translatedClaims?: Array<{ claimKey: string; translatedClaimText: string; translatedEvidenceQuote?: string | null }> | string | null;
  translatedText?: string | null;
  provider: string;
  model: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchClaim = {
  id: string;
  companyId?: string | null;
  documentId?: string | null;
  canonicalClaimId?: string | null;
  claimText: string;
  normalizedClaimText?: string | null;
  claimType?: ClaimType;
  topic?: string | null;
  confidence?: number;
  materiality?: Materiality;
  verificationStatus?: string;
  reviewStatus?: ReviewStatus;
  evidenceQuote?: string | null;
  evidenceLocation?: string | null;
  effectiveDate?: string | null;
  expiresAt?: string | null;
  firstObservedAt?: string | null;
  lastObservedAt?: string | null;
  userNotes?: string | null;
  isDemo?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchClaimSource = {
  id: string;
  claimId: string;
  documentId: string;
  sourceRole?: string;
  isIndependentSource?: boolean;
  isOriginalSource?: boolean;
  discoveredAt?: string;
  notes?: string | null;
};

export type ResearchClaimRelation = {
  id: string;
  sourceClaimId: string;
  targetClaimId: string;
  relationType: string;
  explanation?: string | null;
  confidence?: number;
  reviewStatus?: ReviewStatus;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchScenario = {
  id: string;
  companyId: string;
  scenarioType: "BULL" | "BASE" | "BEAR";
  title?: string | null;
  thesis?: string | null;
  probability?: number | null;
  assumptions?: string[] | string | null;
  informationTriggers?: string[] | string | null;
  invalidationConditions?: string[] | string | null;
  expectedDevelopments?: string[] | string | null;
  timeHorizon?: string | null;
  status?: string;
  lastReviewedAt?: string | null;
  nextReviewAt?: string | null;
  isDemo?: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchScenarioEvidence = {
  id: string;
  scenarioId: string;
  claimId: string;
  impact: string;
  explanation?: string | null;
  reviewStatus?: ReviewStatus;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchCatalyst = {
  id: string;
  companyId: string;
  title: string;
  description?: string | null;
  catalystType?: string;
  expectedDate?: string | null;
  actualDate?: string | null;
  importance?: Materiality;
  status?: string;
  relatedDocumentId?: string | null;
  outcomeSummary?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchRisk = {
  id: string;
  companyId: string;
  title: string;
  description?: string | null;
  category?: string;
  likelihood?: string;
  severity?: Materiality;
  trend?: string;
  status?: string;
  supportingClaimId?: string | null;
  lastReviewedAt?: string | null;
  nextReviewAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchReviewTask = {
  id: string;
  companyId?: string | null;
  taskType?: string;
  entityType?: string | null;
  entityId?: string | null;
  claimId?: string | null;
  documentId?: string | null;
  title?: string | null;
  priority?: number | string;
  priorityScore?: number;
  status?: string;
  sourceLevel?: SourceLevel | null;
  materiality?: Materiality | null;
  aiSuggestion?: unknown;
  evidence?: string | null;
  snoozedUntil?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchMonitoringCheckpoint = {
  companyId: string;
  baselineAt: string;
  lastOpenedAt?: string | null;
  lastReviewedAt?: string | null;
  lastAutoSyncAt?: string | null;
  monitoringStatus: "BUILDING" | "ACTIVE" | "PAUSED" | "ERROR";
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchInboxItem = {
  id: string;
  companyId: string;
  itemType: "DOCUMENT" | "CLAIM" | "CLAIM_RELATION" | "RISK" | "CATALYST" | "SOURCE_FAILURE";
  severity: Materiality;
  title: string;
  summary?: string | null;
  reason: string;
  eventAt: string;
  documentId?: string | null;
  claimId?: string | null;
  claimRelationId?: string | null;
  catalystId?: string | null;
  riskId?: string | null;
  status: "UNREAD" | "READ" | "ACKNOWLEDGED" | "DISMISSED";
  requiresAction: boolean;
  snoozedUntil?: string | null;
  readAt?: string | null;
  acknowledgedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchFetchRun = {
  id: string;
  provider?: string;
  companyId?: string | null;
  status?: string;
  importedDocuments?: number;
  skippedDuplicates?: number;
  errorMessage?: string | null;
  startedAt?: string;
  completedAt?: string | null;
  createdAt?: string;
};

export type ResearchFeedSubscription = {
  id: string;
  companyId: string;
  sourceId?: string | null;
  connectorType?: string;
  feedUrl: string;
  provider?: string;
  isActive?: boolean;
  isEnabled?: boolean;
  healthStatus?: string;
  lastSyncedAt?: string | null;
  lastSuccessAt?: string | null;
  lastError?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ResearchNote = {
  id: string;
  companyId?: string | null;
  documentId?: string | null;
  claimId?: string | null;
  scenarioId?: string | null;
  catalystId?: string | null;
  riskId?: string | null;
  content: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type ResearchAuditLog = {
  id: string;
  companyId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  oldValue?: unknown;
  newValue?: unknown;
  actorType?: "USER" | "AI" | "SYSTEM" | string;
  createdAt?: string;
};

export type ResearchAiProcessingRecord = {
  id: string;
  documentId?: string | null;
  taskType: string;
  provider?: string;
  model?: string;
  parsedOutput?: unknown;
  status?: string;
  errorMessage?: string | null;
  generatedAt?: string | null;
  createdAt?: string;
};

export type ResearchDailyBrief = {
  id?: string;
  title?: string;
  summary?: string;
  generatedAt?: string;
  items?: Array<{
    id?: string;
    companyId?: string | null;
    type?: string;
    title?: string;
    summary?: string;
    importance?: Materiality;
    occurredAt?: string;
  }>;
};

export type ResearchMarketStatus = {
  marketState: "RISK_ON" | "RISK_OFF" | "MIXED" | "TRANSITION";
  headline: string;
  summary: string;
  keyDrivers: Array<{
    title: string;
    direction: "POSITIVE" | "NEGATIVE" | "MIXED" | "NEUTRAL";
    explanation: string;
    documentIds: string[];
  }>;
  crossAssetSignals: Array<{
    assetClass: "US_EQUITIES" | "RATES" | "USD" | "OIL" | "GOLD" | "CREDIT" | "VOLATILITY";
    direction: "POSITIVE" | "NEGATIVE" | "MIXED" | "NEUTRAL";
    explanation: string;
  }>;
  watchItems: Array<{
    title: string;
    eventAt: string | null;
    whyItMatters: string;
    documentId: string | null;
  }>;
  uncertainties: string[];
  generatedAt: string;
  provider: string;
  model: string;
  sourceCount: number;
  cached: boolean;
};

export type ResearchPayload = {
  companies: ResearchCompany[];
  sources: ResearchSource[];
  documents: ResearchDocument[];
  documentEngagements: ResearchDocumentEngagement[];
  documentTranslations: ResearchDocumentTranslation[];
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
  inboxSummary: { unread: number; critical: number; requiresAction: number };
  fetchRuns: ResearchFetchRun[];
  feedSubscriptions: ResearchFeedSubscription[];
  notes: ResearchNote[];
  auditLogs: ResearchAuditLog[];
  aiProcessingRecords: ResearchAiProcessingRecord[];
  dashboard?: Record<string, unknown> | null;
  dailyBrief?: ResearchDailyBrief | null;
  marketSummary?: ResearchMarketStatus | null;
};

export type ResearchView = "dashboard" | "inbox" | "market" | "companies" | "company" | "financials" | "documents" | "claims" | "sources" | "search";

export const emptyResearchPayload: ResearchPayload = {
  companies: [],
  sources: [],
  documents: [],
  documentEngagements: [],
  documentTranslations: [],
  claims: [],
  claimSources: [],
  claimRelations: [],
  scenarios: [],
  scenarioEvidence: [],
  catalysts: [],
  risks: [],
  reviewTasks: [],
  monitoringCheckpoints: [],
  inboxItems: [],
  inboxSummary: { unread: 0, critical: 0, requiresAction: 0 },
  fetchRuns: [],
  feedSubscriptions: [],
  notes: [],
  auditLogs: [],
  aiProcessingRecords: [],
  dashboard: null,
  dailyBrief: null,
  marketSummary: null,
};

export function companyLabel(company: ResearchCompany): string {
  return company.companyName || company.name || company.legalName || company.ticker;
}

export function listValue(value: string[] | string | null | undefined): string[] {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) return parsed;
  } catch {
    // Older records may contain a newline or comma separated value.
  }
  return value.split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean);
}

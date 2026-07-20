import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
};

const softDelete = {
  deletedAt: text("deleted_at"),
};

export const researchCompanies = sqliteTable("research_companies", {
  id: text("id").primaryKey(),
  ticker: text("ticker").notNull(),
  companyName: text("company_name").notNull(),
  legalName: text("legal_name"),
  exchange: text("exchange"),
  country: text("country"),
  sector: text("sector"),
  industry: text("industry"),
  description: text("description"),
  website: text("website"),
  investorRelationsUrl: text("investor_relations_url"),
  cik: text("cik"),
  researchStatus: text("research_status", {
    enum: ["WATCHING", "RESEARCHING", "REVIEW_REQUIRED", "THESIS_STABLE", "THESIS_CHANGED", "COOLING", "ARCHIVED"],
  }).notNull().default("WATCHING"),
  currentThesis: text("current_thesis"),
  tags: text("tags").notNull().default("[]"),
  thesisLastUpdatedAt: text("thesis_last_updated_at"),
  lastReviewedAt: text("last_reviewed_at"),
  nextReviewDate: text("next_review_date"),
  archivedAt: text("archived_at"),
  ...timestamps,
}, (table) => [
  uniqueIndex("research_companies_ticker_uq").on(table.ticker),
  uniqueIndex("research_companies_cik_uq").on(table.cik),
  index("research_companies_status_review_idx").on(table.researchStatus, table.nextReviewDate),
]);

export const researchCompanyExternalIds = sqliteTable("research_company_external_ids", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  namespace: text("namespace", { enum: ["CIK", "LEI", "ISIN", "CUSIP", "OTHER"] }).notNull(),
  value: text("value").notNull(),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_company_external_ids_ns_value_uq").on(table.namespace, table.value),
  uniqueIndex("research_company_external_ids_company_ns_uq").on(table.companyId, table.namespace),
]);

export const researchSources = sqliteTable("research_sources", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  domain: text("domain"),
  sourceType: text("source_type", {
    enum: ["COMPANY_IR", "SEC", "REGULATOR", "GOVERNMENT", "COURT", "NEWS", "RESEARCH", "SNS", "USER", "OTHER"],
  }).notNull(),
  credibilityLevel: text("credibility_level", { enum: ["A", "B", "C", "D", "E"] }).notNull(),
  defaultReliabilityScore: integer("default_reliability_score").notNull().default(50),
  notes: text("notes"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  lastHealthCheckAt: text("last_health_check_at"),
  lastFailureAt: text("last_failure_at"),
  failedLinkCount: integer("failed_link_count").notNull().default(0),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_sources_name_uq").on(table.name),
  index("research_sources_level_active_idx").on(table.credibilityLevel, table.isActive),
  index("research_sources_type_idx").on(table.sourceType),
]);

export const researchFeedSubscriptions = sqliteTable("research_feed_subscriptions", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  sourceId: text("source_id").notNull().references(() => researchSources.id, { onDelete: "restrict" }),
  connectorType: text("connector_type", {
    enum: ["SEC_SUBMISSIONS", "SEC_RSS", "IR_RSS", "IR_ATOM", "IR_EVENT_RSS", "IR_PRESENTATION_RSS", "IR_PAGE", "MEDIA_RSS", "MEDIA_ATOM", "MANUAL_URL", "OTHER"],
  }).notNull(),
  feedUrl: text("feed_url").notNull(),
  externalCompanyId: text("external_company_id"),
  cursor: text("cursor"),
  etag: text("etag"),
  lastModified: text("last_modified"),
  pollIntervalMinutes: integer("poll_interval_minutes").notNull().default(15),
  isEnabled: integer("is_enabled", { mode: "boolean" }).notNull().default(true),
  lastPolledAt: text("last_polled_at"),
  lastSuccessfulAt: text("last_successful_at"),
  nextPollAt: text("next_poll_at"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_feed_subscriptions_company_connector_url_uq").on(table.companyId, table.connectorType, table.feedUrl),
  index("research_feed_subscriptions_due_idx").on(table.isEnabled, table.nextPollAt),
]);

export const researchFetchRuns = sqliteTable("research_fetch_runs", {
  id: text("id").primaryKey(),
  subscriptionId: text("subscription_id").references(() => researchFeedSubscriptions.id, { onDelete: "set null" }),
  companyId: text("company_id").references(() => researchCompanies.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  status: text("status", { enum: ["RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "RATE_LIMITED"] }).notNull(),
  discoveredCount: integer("discovered_count").notNull().default(0),
  importedCount: integer("imported_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  cursorBefore: text("cursor_before"),
  cursorAfter: text("cursor_after"),
  errorMessage: text("error_message"),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  ...timestamps,
}, (table) => [
  index("research_fetch_runs_subscription_started_idx").on(table.subscriptionId, table.startedAt),
  index("research_fetch_runs_status_started_idx").on(table.status, table.startedAt),
]);

export const researchDocuments = sqliteTable("research_documents", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "restrict" }),
  sourceId: text("source_id").notNull().references(() => researchSources.id, { onDelete: "restrict" }),
  feedSubscriptionId: text("feed_subscription_id").references(() => researchFeedSubscriptions.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  url: text("url"),
  canonicalUrl: text("canonical_url"),
  author: text("author"),
  publishedAt: text("published_at"),
  eventAt: text("event_at"),
  eventEndAt: text("event_end_at"),
  activityKind: text("activity_kind", {
    enum: ["EARNINGS", "PRESENTATION", "CONFERENCE", "ANNUAL_MEETING", "INVESTOR_EVENT", "PRODUCT_EVENT", "PRESS_RELEASE", "SEC_FILING", "TRANSCRIPT", "MEDIA_NEWS", "MEDIA_ANALYSIS", "OTHER"],
  }).notNull().default("OTHER"),
  dateConfidence: text("date_confidence", {
    enum: ["CONFIRMED", "GUIDED", "EXPECTED", "INFERRED", "RUMORED", "UNKNOWN"],
  }).notNull().default("UNKNOWN"),
  importedAt: text("imported_at").notNull(),
  fetchedAt: text("fetched_at"),
  rawText: text("raw_text").notNull(),
  summary: text("summary"),
  documentType: text("document_type", {
    enum: ["FILING", "PRESS_RELEASE", "EARNINGS_RELEASE", "PRESENTATION", "CONFERENCE", "INVESTOR_EVENT", "TRANSCRIPT", "NEWS", "RESEARCH_REPORT", "SNS_POST", "COURT_DOCUMENT", "REGULATORY_DOCUMENT", "GOVERNMENT_DOCUMENT", "USER_NOTE", "OTHER"],
  }).notNull(),
  sourceLevelSnapshot: text("source_level_snapshot", { enum: ["A", "B", "C", "D", "E"] }).notNull(),
  language: text("language").notNull().default("en"),
  contentHash: text("content_hash").notNull(),
  externalId: text("external_id"),
  accessionNumber: text("accession_number"),
  originalSourceDocumentId: text("original_source_document_id").references((): AnySQLiteColumn => researchDocuments.id, { onDelete: "set null" }),
  duplicateGroupId: text("duplicate_group_id"),
  processingStatus: text("processing_status", { enum: ["UNPROCESSED", "PROCESSING", "REVIEW_REQUIRED", "COMPLETED", "FAILED"] }).notNull().default("UNPROCESSED"),
  reviewStatus: text("review_status", { enum: ["PENDING", "CONFIRMED", "EDITED", "REJECTED"] }).notNull().default("PENDING"),
  isPrimarySource: integer("is_primary_source", { mode: "boolean" }).notNull().default(false),
  rawObjectKey: text("raw_object_key"),
  previewImageUrl: text("preview_image_url"),
  transcriptUrl: text("transcript_url"),
  downloadUrl: text("download_url"),
  accessMode: text("access_mode", { enum: ["FULL_TEXT", "EXCERPT", "LINK_ONLY", "ATTACHMENT"] }).notNull().default("FULL_TEXT"),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  etag: text("etag"),
  lastModified: text("last_modified"),
  tags: text("tags").notNull().default("[]"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_documents_source_external_uq").on(table.sourceId, table.externalId),
  uniqueIndex("research_documents_accession_uq").on(table.accessionNumber),
  index("research_documents_company_published_idx").on(table.companyId, table.publishedAt),
  index("research_documents_company_event_idx").on(table.companyId, table.eventAt),
  index("research_documents_hash_idx").on(table.contentHash),
  index("research_documents_duplicate_group_idx").on(table.duplicateGroupId),
  index("research_documents_status_idx").on(table.processingStatus, table.reviewStatus),
]);

export const researchDocumentChunks = sqliteTable("research_document_chunks", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => researchDocuments.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunk_index").notNull(),
  content: text("content").notNull(),
  contentHash: text("content_hash").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("research_document_chunks_document_index_uq").on(table.documentId, table.chunkIndex),
  index("research_document_chunks_hash_idx").on(table.contentHash),
]);

export const researchClaims = sqliteTable("research_claims", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "restrict" }),
  documentId: text("document_id").notNull().references(() => researchDocuments.id, { onDelete: "restrict" }),
  canonicalClaimId: text("canonical_claim_id").references((): AnySQLiteColumn => researchClaims.id, { onDelete: "set null" }),
  claimText: text("claim_text").notNull(),
  normalizedClaimText: text("normalized_claim_text").notNull(),
  claimType: text("claim_type", { enum: ["FACT", "INFERENCE", "OPINION", "RUMOR", "FORECAST"] }).notNull(),
  topic: text("topic"),
  confidence: integer("confidence").notNull().default(0),
  materiality: text("materiality", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }).notNull().default("MEDIUM"),
  verificationStatus: text("verification_status", { enum: ["VERIFIED", "PARTIALLY_VERIFIED", "UNVERIFIED", "DISPUTED", "FALSE", "OUTDATED"] }).notNull().default("UNVERIFIED"),
  reviewStatus: text("review_status", { enum: ["PENDING", "CONFIRMED", "EDITED", "REJECTED"] }).notNull().default("PENDING"),
  evidenceQuote: text("evidence_quote"),
  evidenceLocation: text("evidence_location"),
  effectiveDate: text("effective_date"),
  expiresAt: text("expires_at"),
  firstObservedAt: text("first_observed_at").notNull(),
  lastObservedAt: text("last_observed_at").notNull(),
  userNotes: text("user_notes"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  index("research_claims_company_materiality_idx").on(table.companyId, table.materiality, table.lastObservedAt),
  index("research_claims_document_idx").on(table.documentId),
  index("research_claims_canonical_idx").on(table.canonicalClaimId),
  index("research_claims_normalized_idx").on(table.normalizedClaimText),
]);

export const researchClaimSources = sqliteTable("research_claim_sources", {
  id: text("id").primaryKey(),
  claimId: text("claim_id").notNull().references(() => researchClaims.id, { onDelete: "cascade" }),
  documentId: text("document_id").notNull().references(() => researchDocuments.id, { onDelete: "restrict" }),
  sourceRole: text("source_role", { enum: ["ORIGINAL", "INDEPENDENT_CONFIRMATION", "SECONDARY_REPORT", "COMMENTARY", "REPOST", "CORRECTION"] }).notNull(),
  isIndependentSource: integer("is_independent_source", { mode: "boolean" }).notNull().default(false),
  isOriginalSource: integer("is_original_source", { mode: "boolean" }).notNull().default(false),
  discoveredAt: text("discovered_at").notNull(),
  notes: text("notes"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_claim_sources_claim_document_uq").on(table.claimId, table.documentId),
  index("research_claim_sources_claim_counts_idx").on(table.claimId, table.isIndependentSource, table.isOriginalSource),
]);

export const researchClaimRelations = sqliteTable("research_claim_relations", {
  id: text("id").primaryKey(),
  sourceClaimId: text("source_claim_id").notNull().references(() => researchClaims.id, { onDelete: "cascade" }),
  targetClaimId: text("target_claim_id").notNull().references(() => researchClaims.id, { onDelete: "cascade" }),
  relationType: text("relation_type", { enum: ["SUPPORTS", "CONTRADICTS", "UPDATES", "SUPERSEDES", "DUPLICATES", "DERIVED_FROM", "CORRECTS", "CLARIFIES"] }).notNull(),
  explanation: text("explanation"),
  confidence: integer("confidence").notNull().default(0),
  reviewStatus: text("review_status", { enum: ["PENDING", "CONFIRMED", "EDITED", "REJECTED"] }).notNull().default("PENDING"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_claim_relations_identity_uq").on(table.sourceClaimId, table.targetClaimId, table.relationType),
  index("research_claim_relations_target_idx").on(table.targetClaimId, table.relationType, table.reviewStatus),
]);

export const researchScenarios = sqliteTable("research_scenarios", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  scenarioType: text("scenario_type", { enum: ["BULL", "BASE", "BEAR"] }).notNull(),
  title: text("title").notNull(),
  thesis: text("thesis").notNull(),
  probability: integer("probability").notNull(),
  assumptions: text("assumptions").notNull().default("[]"),
  informationTriggers: text("information_triggers").notNull().default("[]"),
  invalidationConditions: text("invalidation_conditions").notNull().default("[]"),
  expectedDevelopments: text("expected_developments").notNull().default("[]"),
  timeHorizon: text("time_horizon"),
  status: text("status", { enum: ["ACTIVE", "STRENGTHENED", "WEAKENED", "TRIGGERED", "INVALIDATED", "ARCHIVED"] }).notNull().default("ACTIVE"),
  lastReviewedAt: text("last_reviewed_at"),
  nextReviewAt: text("next_review_at"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_scenarios_company_type_uq").on(table.companyId, table.scenarioType),
  index("research_scenarios_review_idx").on(table.companyId, table.status, table.nextReviewAt),
]);

export const researchScenarioEvidence = sqliteTable("research_scenario_evidence", {
  id: text("id").primaryKey(),
  scenarioId: text("scenario_id").notNull().references(() => researchScenarios.id, { onDelete: "cascade" }),
  claimId: text("claim_id").notNull().references(() => researchClaims.id, { onDelete: "cascade" }),
  impact: text("impact", { enum: ["SUPPORTS", "WEAKENS", "INVALIDATES", "NEUTRAL"] }).notNull(),
  explanation: text("explanation").notNull(),
  reviewStatus: text("review_status", { enum: ["PENDING", "CONFIRMED", "EDITED", "REJECTED"] }).notNull().default("PENDING"),
  isAiSuggestion: integer("is_ai_suggestion", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
  ...softDelete,
}, (table) => [
  uniqueIndex("research_scenario_evidence_identity_uq").on(table.scenarioId, table.claimId),
]);

export const researchCatalysts = sqliteTable("research_catalysts", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  catalystType: text("catalyst_type", { enum: ["EARNINGS", "PRODUCT_LAUNCH", "REGULATORY_DECISION", "COURT_DECISION", "LOCKUP_EXPIRATION", "INVESTOR_DAY", "CAPITAL_RAISE", "DEBT_MATURITY", "CONTRACT_DECISION", "MANAGEMENT_CHANGE", "SHAREHOLDER_MEETING", "CLINICAL_RESULT", "TECHNOLOGY_MILESTONE", "OTHER"] }).notNull(),
  expectedDate: text("expected_date"),
  actualDate: text("actual_date"),
  importance: text("importance", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }).notNull(),
  status: text("status", { enum: ["UPCOMING", "OCCURRED", "DELAYED", "CANCELLED", "UNKNOWN"] }).notNull().default("UNKNOWN"),
  relatedDocumentId: text("related_document_id").references(() => researchDocuments.id, { onDelete: "set null" }),
  relatedScenarioId: text("related_scenario_id").references(() => researchScenarios.id, { onDelete: "set null" }),
  expectedOutcome: text("expected_outcome"),
  outcomeSummary: text("outcome_summary"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  index("research_catalysts_company_status_date_idx").on(table.companyId, table.status, table.expectedDate),
]);

export const researchRisks = sqliteTable("research_risks", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull(),
  category: text("category", { enum: ["FINANCIAL", "OPERATIONAL", "REGULATORY", "LEGAL", "COMPETITIVE", "TECHNOLOGY", "GOVERNANCE", "DILUTION", "LIQUIDITY", "CUSTOMER_CONCENTRATION", "SUPPLY_CHAIN", "MACRO", "OTHER"] }).notNull(),
  likelihood: text("likelihood", { enum: ["VERY_HIGH", "HIGH", "MEDIUM", "LOW", "VERY_LOW", "UNKNOWN"] }).notNull(),
  severity: text("severity", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }).notNull(),
  trend: text("trend", { enum: ["INCREASING", "STABLE", "DECREASING", "UNKNOWN"] }).notNull().default("UNKNOWN"),
  status: text("status", { enum: ["ACTIVE", "RESOLVED", "ARCHIVED"] }).notNull().default("ACTIVE"),
  supportingClaimId: text("supporting_claim_id").references(() => researchClaims.id, { onDelete: "set null" }),
  lastReviewedAt: text("last_reviewed_at"),
  nextReviewAt: text("next_review_at"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  index("research_risks_company_status_severity_idx").on(table.companyId, table.status, table.severity),
  index("research_risks_trend_review_idx").on(table.trend, table.nextReviewAt),
]);

export const researchReviewTasks = sqliteTable("research_review_tasks", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  documentId: text("document_id").references(() => researchDocuments.id, { onDelete: "cascade" }),
  claimId: text("claim_id").references(() => researchClaims.id, { onDelete: "cascade" }),
  claimRelationId: text("claim_relation_id").references(() => researchClaimRelations.id, { onDelete: "cascade" }),
  scenarioId: text("scenario_id").references(() => researchScenarios.id, { onDelete: "cascade" }),
  scenarioEvidenceId: text("scenario_evidence_id").references(() => researchScenarioEvidence.id, { onDelete: "cascade" }),
  catalystId: text("catalyst_id").references(() => researchCatalysts.id, { onDelete: "cascade" }),
  riskId: text("risk_id").references(() => researchRisks.id, { onDelete: "cascade" }),
  taskType: text("task_type", { enum: ["SUMMARY_REVIEW", "CLAIM_REVIEW", "DUPLICATE_REVIEW", "ORIGINAL_SOURCE_REVIEW", "CLAIM_RELATION_REVIEW", "SCENARIO_IMPACT_REVIEW", "CATALYST_REVIEW", "RISK_REVIEW", "CONFLICT_REVIEW", "FAILED_PROCESSING"] }).notNull(),
  title: text("title").notNull(),
  suggestion: text("suggestion"),
  evidenceSnapshot: text("evidence_snapshot"),
  sourceLevelSnapshot: text("source_level_snapshot", { enum: ["A", "B", "C", "D", "E"] }),
  materiality: text("materiality", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }),
  priority: text("priority", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }).notNull(),
  priorityScore: integer("priority_score").notNull(),
  status: text("status", { enum: ["PENDING", "IN_PROGRESS", "SNOOZED", "CONFIRMED", "EDITED", "REJECTED", "COMPLETED", "CANCELLED"] }).notNull().default("PENDING"),
  dueAt: text("due_at"),
  snoozedUntil: text("snoozed_until"),
  resolvedAt: text("resolved_at"),
  ...timestamps,
  ...softDelete,
}, (table) => [
  index("research_review_tasks_queue_idx").on(table.status, table.priorityScore, table.createdAt),
  index("research_review_tasks_company_idx").on(table.companyId, table.status, table.dueAt),
]);

export const researchMonitoringCheckpoints = sqliteTable("research_monitoring_checkpoints", {
  companyId: text("company_id").primaryKey().references(() => researchCompanies.id, { onDelete: "cascade" }),
  baselineAt: text("baseline_at").notNull(),
  lastOpenedAt: text("last_opened_at"),
  lastReviewedAt: text("last_reviewed_at"),
  lastAutoSyncAt: text("last_auto_sync_at"),
  monitoringStatus: text("monitoring_status", { enum: ["BUILDING", "ACTIVE", "PAUSED", "ERROR"] }).notNull().default("ACTIVE"),
  ...timestamps,
}, (table) => [
  index("research_monitoring_status_sync_idx").on(table.monitoringStatus, table.lastAutoSyncAt),
]);

export const researchInboxItems = sqliteTable("research_inbox_items", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  itemType: text("item_type", { enum: ["DOCUMENT", "CLAIM", "CLAIM_RELATION", "RISK", "CATALYST", "SOURCE_FAILURE"] }).notNull(),
  severity: text("severity", { enum: ["CRITICAL", "HIGH", "MEDIUM", "LOW"] }).notNull(),
  title: text("title").notNull(),
  summary: text("summary"),
  reason: text("reason").notNull(),
  eventAt: text("event_at").notNull(),
  documentId: text("document_id").references(() => researchDocuments.id, { onDelete: "cascade" }),
  claimId: text("claim_id").references(() => researchClaims.id, { onDelete: "cascade" }),
  claimRelationId: text("claim_relation_id").references(() => researchClaimRelations.id, { onDelete: "cascade" }),
  catalystId: text("catalyst_id").references(() => researchCatalysts.id, { onDelete: "cascade" }),
  riskId: text("risk_id").references(() => researchRisks.id, { onDelete: "cascade" }),
  dedupeKey: text("dedupe_key").notNull(),
  status: text("status", { enum: ["UNREAD", "READ", "ACKNOWLEDGED", "DISMISSED"] }).notNull().default("UNREAD"),
  requiresAction: integer("requires_action", { mode: "boolean" }).notNull().default(false),
  snoozedUntil: text("snoozed_until"),
  readAt: text("read_at"),
  acknowledgedAt: text("acknowledged_at"),
  ...timestamps,
}, (table) => [
  uniqueIndex("research_inbox_dedupe_uq").on(table.dedupeKey),
  index("research_inbox_status_severity_event_idx").on(table.status, table.severity, table.eventAt),
  index("research_inbox_company_status_event_idx").on(table.companyId, table.status, table.eventAt),
]);

export const researchAuditLogs = sqliteTable("research_audit_logs", {
  id: text("id").primaryKey(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  actorType: text("actor_type", { enum: ["USER", "AI", "SYSTEM"] }).notNull(),
  actorLabel: text("actor_label"),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("research_audit_logs_entity_idx").on(table.entityType, table.entityId, table.createdAt),
  index("research_audit_logs_created_idx").on(table.createdAt),
]);

export const researchAiProcessingRecords = sqliteTable("research_ai_processing_records", {
  id: text("id").primaryKey(),
  documentId: text("document_id").references(() => researchDocuments.id, { onDelete: "set null" }),
  taskType: text("task_type").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  modelVersion: text("model_version"),
  promptVersion: text("prompt_version").notNull(),
  inputHash: text("input_hash").notNull(),
  rawOutput: text("raw_output"),
  parsedOutput: text("parsed_output"),
    status: text("status", { enum: ["PENDING", "PROCESSING", "REVIEW_REQUIRED", "SUCCEEDED", "REJECTED", "FAILED", "INVALID_OUTPUT", "DISABLED"] }).notNull(),
  errorMessage: text("error_message"),
  generatedAt: text("generated_at"),
  reviewedAt: text("reviewed_at"),
  reviewedByUser: integer("reviewed_by_user", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
}, (table) => [
  index("research_ai_processing_document_task_idx").on(table.documentId, table.taskType, table.createdAt),
  index("research_ai_processing_status_idx").on(table.status, table.createdAt),
  index("research_ai_processing_input_hash_idx").on(table.inputHash),
]);

export const researchNotes = sqliteTable("research_notes", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  documentId: text("document_id").references(() => researchDocuments.id, { onDelete: "cascade" }),
  claimId: text("claim_id").references(() => researchClaims.id, { onDelete: "cascade" }),
  scenarioId: text("scenario_id").references(() => researchScenarios.id, { onDelete: "cascade" }),
  catalystId: text("catalyst_id").references(() => researchCatalysts.id, { onDelete: "cascade" }),
  riskId: text("risk_id").references(() => researchRisks.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  ...timestamps,
  ...softDelete,
}, (table) => [
  index("research_notes_company_created_idx").on(table.companyId, table.createdAt),
]);

export const researchDocumentEngagements = sqliteTable("research_document_engagements", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => researchDocuments.id, { onDelete: "cascade" }),
  isFavorite: integer("is_favorite", { mode: "boolean" }).notNull().default(false),
  isLiked: integer("is_liked", { mode: "boolean" }).notNull().default(false),
  ...timestamps,
}, (table) => [
  uniqueIndex("research_document_engagements_document_uq").on(table.documentId),
]);

export const researchDocumentTranslations = sqliteTable("research_document_translations", {
  id: text("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => researchDocuments.id, { onDelete: "cascade" }),
  targetLanguage: text("target_language").notNull(),
  translatedTitle: text("translated_title").notNull(),
  translatedSummary: text("translated_summary"),
  translatedKeyPoints: text("translated_key_points"),
  translatedClaims: text("translated_claims"),
  translatedText: text("translated_text"),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  status: text("status", { enum: ["COMPLETED", "FAILED"] }).notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex("research_document_translations_document_language_uq").on(table.documentId, table.targetLanguage),
  index("research_document_translations_document_idx").on(table.documentId),
]);

export const researchFinancialSnapshots = sqliteTable("research_financial_snapshots", {
  id: text("id").primaryKey(),
  companyId: text("company_id").notNull().references(() => researchCompanies.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  periodType: text("period_type").notNull(),
  sourceUrl: text("source_url").notNull(),
  currency: text("currency").notNull(),
  payload: text("payload").notNull(),
  dataHash: text("data_hash").notNull(),
  aiAnalysis: text("ai_analysis"),
  aiInputHash: text("ai_input_hash"),
  errorMessage: text("error_message"),
  fetchedAt: text("fetched_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  ...timestamps,
}, (table) => [
  uniqueIndex("research_financial_snapshots_company_provider_period_uq").on(table.companyId, table.provider, table.periodType),
  index("research_financial_snapshots_expiry_idx").on(table.expiresAt),
]);

export const researchSchema = {
  researchCompanies,
  researchCompanyExternalIds,
  researchSources,
  researchFeedSubscriptions,
  researchFetchRuns,
  researchDocuments,
  researchDocumentChunks,
  researchClaims,
  researchClaimSources,
  researchClaimRelations,
  researchScenarios,
  researchScenarioEvidence,
  researchCatalysts,
  researchRisks,
  researchReviewTasks,
  researchMonitoringCheckpoints,
  researchInboxItems,
  researchAuditLogs,
  researchAiProcessingRecords,
  researchNotes,
  researchDocumentEngagements,
  researchDocumentTranslations,
  researchFinancialSnapshots,
};

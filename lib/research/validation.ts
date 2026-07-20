import { z } from "zod";
import {
  claimRelationTypes,
  claimSourceRoles,
  claimTypes,
  credibilityLevels,
  documentTypes,
  materialities,
  researchStatuses,
  reviewStatuses,
  reviewTaskStatuses,
  scenarioImpacts,
  scenarioStatuses,
  scenarioTypes,
  sourceTypes,
  verificationStatuses,
} from "./types";

const id = z.string().trim().min(1).max(160);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional().transform((value) => value ?? "");
const optionalUrl = z.union([z.literal(""), z.string().url(), z.null()]).optional().transform((value) => value ?? "");
const dateValue = z.string().trim().refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date.");
const optionalDate = z.union([z.literal(""), dateValue, z.null()]).optional().transform((value) => value ?? "");
const tags = z.array(z.string().trim().min(1).max(60)).max(30).optional().default([]);

export const createCompanySchema = z.object({
  ticker: z.string().trim().min(1).max(24).transform((value) => value.toUpperCase()),
  companyName: z.string().trim().min(1).max(200),
  legalName: optionalText(240),
  exchange: optionalText(80),
  country: optionalText(100),
  sector: optionalText(120),
  industry: optionalText(160),
  description: optionalText(8_000),
  website: optionalUrl,
  investorRelationsUrl: optionalUrl,
  cik: z.union([z.literal(""), z.string().regex(/^\d{1,10}$/)]).optional().default(""),
  researchStatus: z.enum(researchStatuses).default("WATCHING"),
  currentThesis: optionalText(16_000),
  nextReviewDate: optionalDate,
  tags,
});

export const subscribeCompanySchema = z.object({
  ticker: z.string().trim().min(1).max(12)
    .regex(/^[A-Za-z0-9.-]+$/, "Ticker may contain only letters, numbers, dots and hyphens.")
    .transform((value) => value.toUpperCase()),
});

export const createSourceSchema = z.object({
  name: z.string().trim().min(2).max(200),
  domain: optionalText(240),
  sourceType: z.enum(sourceTypes),
  credibilityLevel: z.enum(credibilityLevels),
  defaultReliabilityScore: z.coerce.number().int().min(0).max(100).default(50),
  notes: optionalText(8_000),
});

export const updateSourceLevelSchema = z.object({
  id,
  credibilityLevel: z.enum(credibilityLevels).optional(),
  defaultReliabilityScore: z.coerce.number().int().min(0).max(100).optional(),
}).refine(
  (value) => value.credibilityLevel !== undefined || value.defaultReliabilityScore !== undefined,
  { message: "Provide credibilityLevel or defaultReliabilityScore." },
);

export const createFeedSubscriptionSchema = z.object({
  companyId: id,
  sourceId: id.optional().nullable(),
  feedUrl: z.string().url(),
  feedType: z.enum(["SEC_SUBMISSIONS", "SEC_RSS", "IR_RSS", "IR_ATOM", "IR_EVENT_RSS", "IR_PRESENTATION_RSS", "IR_PAGE", "MEDIA_RSS", "MEDIA_ATOM", "MANUAL_URL", "OTHER"]).default("IR_RSS"),
  externalCompanyId: optionalText(160),
  pollIntervalMinutes: z.coerce.number().int().min(1).max(10_080).default(15),
  isActive: z.boolean().default(true),
});

export const updateFeedSubscriptionSchema = z.object({
  id,
  sourceId: id.optional().nullable(),
  feedUrl: z.string().url().optional(),
  feedType: z.enum(["SEC_SUBMISSIONS", "SEC_RSS", "IR_RSS", "IR_ATOM", "IR_EVENT_RSS", "IR_PRESENTATION_RSS", "IR_PAGE", "MEDIA_RSS", "MEDIA_ATOM", "MANUAL_URL", "OTHER"]).optional(),
  externalCompanyId: z.string().trim().max(160).optional().nullable(),
  pollIntervalMinutes: z.coerce.number().int().min(1).max(10_080).optional(),
  isActive: z.boolean().optional(),
});

export const createDocumentSchema = z.object({
  companyId: id,
  sourceId: id.optional().nullable(),
  feedSubscriptionId: id.optional().nullable(),
  title: z.string().trim().min(2).max(800),
  url: optionalUrl,
  canonicalUrl: optionalUrl,
  author: optionalText(240),
  publishedAt: optionalDate,
  eventAt: optionalDate,
  eventEndAt: optionalDate,
  activityKind: z.enum(["EARNINGS", "PRESENTATION", "CONFERENCE", "ANNUAL_MEETING", "INVESTOR_EVENT", "PRODUCT_EVENT", "PRESS_RELEASE", "SEC_FILING", "TRANSCRIPT", "MEDIA_NEWS", "MEDIA_ANALYSIS", "OTHER"]).default("OTHER"),
  dateConfidence: z.enum(["CONFIRMED", "GUIDED", "EXPECTED", "INFERRED", "RUMORED", "UNKNOWN"]).default("UNKNOWN"),
  fetchedAt: optionalDate,
  rawText: z.string().min(1).max(2_000_000),
  summary: optionalText(60_000),
  documentType: z.enum(documentTypes),
  sourceLevelSnapshot: z.enum(credibilityLevels).optional(),
  language: z.string().trim().min(2).max(24).default("en"),
  externalId: optionalText(300),
  accessionNumber: optionalText(80),
  originalSourceDocumentId: id.optional().nullable(),
  isPrimarySource: z.boolean().default(false),
  rawObjectKey: optionalText(1_000),
  previewImageUrl: optionalUrl,
  transcriptUrl: optionalUrl,
  downloadUrl: optionalUrl,
  accessMode: z.enum(["FULL_TEXT", "EXCERPT", "LINK_ONLY", "ATTACHMENT"]).default("FULL_TEXT"),
  mimeType: optionalText(160),
  sizeBytes: z.coerce.number().int().min(0).optional().nullable(),
  etag: optionalText(500),
  lastModified: optionalText(500),
  tags,
});

export const createClaimSchema = z.object({
  companyId: id,
  documentId: id,
  claimText: z.string().trim().min(4).max(16_000),
  claimType: z.enum(claimTypes),
  topic: optionalText(240),
  confidence: z.coerce.number().int().min(0).max(100).optional().default(0),
  materiality: z.enum(materialities),
  verificationStatus: z.enum(verificationStatuses).default("UNVERIFIED"),
  evidenceQuote: optionalText(30_000),
  evidenceLocation: optionalText(1_000),
  effectiveDate: optionalDate,
  expiresAt: optionalDate,
  userNotes: optionalText(16_000),
  sourceRole: z.enum(claimSourceRoles).optional(),
  isIndependentSource: z.boolean().optional().default(false),
}).superRefine((value, context) => {
  if (value.claimType === "FACT" && !value.evidenceQuote.trim()) {
    context.addIssue({ code: "custom", path: ["evidenceQuote"], message: "FACT claims require an evidence quote." });
  }
});

export const reviewClaimSchema = z.object({
  id,
  action: z.enum(["CONFIRM", "EDIT", "REJECT"]).optional(),
  reviewStatus: z.enum(reviewStatuses).optional(),
  claimText: z.string().trim().min(4).max(16_000).optional(),
  evidenceQuote: z.string().trim().max(30_000).optional(),
  verificationStatus: z.enum(verificationStatuses).optional(),
}).superRefine((value, context) => {
  if (!value.action && !value.reviewStatus) {
    context.addIssue({ code: "custom", path: ["action"], message: "Provide action or reviewStatus." });
  }
});

export const linkCanonicalSchema = z.object({
  claimId: id,
  canonicalClaimId: id,
  sourceRole: z.enum(claimSourceRoles).default("SECONDARY_REPORT"),
  isIndependentSource: z.boolean().default(false),
  isOriginalSource: z.boolean().default(false),
  notes: optionalText(4_000),
});

export const upsertClaimSourceSchema = z.object({
  claimId: id,
  documentId: id,
  sourceRole: z.enum(claimSourceRoles),
  isIndependentSource: z.boolean(),
  isOriginalSource: z.boolean(),
  notes: optionalText(4_000),
});

export const createClaimRelationSchema = z.object({
  sourceClaimId: id,
  targetClaimId: id,
  relationType: z.enum(claimRelationTypes),
  explanation: z.string().trim().min(4).max(8_000),
  confidence: z.coerce.number().int().min(0).max(100),
  reviewStatus: z.enum(reviewStatuses).default("CONFIRMED"),
});

export const createScenarioSchema = z.object({
  companyId: id,
  scenarioType: z.enum(scenarioTypes),
  title: z.string().trim().min(2).max(300),
  thesis: z.string().trim().min(4).max(20_000),
  probability: z.coerce.number().int().min(0).max(100),
  assumptions: z.array(z.string().trim().min(1).max(2_000)).max(40).default([]),
  informationTriggers: z.array(z.string().trim().min(1).max(2_000)).max(40).default([]),
  invalidationConditions: z.array(z.string().trim().min(1).max(2_000)).max(40).default([]),
  expectedDevelopments: z.array(z.string().trim().min(1).max(2_000)).max(40).default([]),
  timeHorizon: optionalText(200),
  status: z.enum(scenarioStatuses).default("ACTIVE"),
  nextReviewAt: optionalDate,
});

export const linkScenarioEvidenceSchema = z.object({
  scenarioId: id,
  claimId: id,
  impact: z.enum(scenarioImpacts),
  explanation: z.string().trim().min(4).max(8_000),
  reviewStatus: z.enum(reviewStatuses).default("CONFIRMED"),
  isAiSuggestion: z.boolean().default(false),
});

export const createCatalystSchema = z.object({
  companyId: id,
  title: z.string().trim().min(2).max(300),
  description: z.string().trim().min(4).max(12_000),
  catalystType: z.enum(["EARNINGS", "PRODUCT_LAUNCH", "REGULATORY_DECISION", "COURT_DECISION", "LOCKUP_EXPIRATION", "INVESTOR_DAY", "CAPITAL_RAISE", "DEBT_MATURITY", "CONTRACT_DECISION", "MANAGEMENT_CHANGE", "SHAREHOLDER_MEETING", "CLINICAL_RESULT", "TECHNOLOGY_MILESTONE", "OTHER"]),
  expectedDate: optionalDate,
  actualDate: optionalDate,
  importance: z.enum(materialities),
  status: z.enum(["UPCOMING", "OCCURRED", "DELAYED", "CANCELLED", "UNKNOWN"]).default("UPCOMING"),
  relatedDocumentId: id.optional().nullable(),
  relatedScenarioId: id.optional().nullable(),
  expectedOutcome: optionalText(8_000),
  outcomeSummary: optionalText(8_000),
});

export const createRiskSchema = z.object({
  companyId: id,
  title: z.string().trim().min(2).max(300),
  description: z.string().trim().min(4).max(12_000),
  category: z.enum(["FINANCIAL", "OPERATIONAL", "REGULATORY", "LEGAL", "COMPETITIVE", "TECHNOLOGY", "GOVERNANCE", "DILUTION", "LIQUIDITY", "CUSTOMER_CONCENTRATION", "SUPPLY_CHAIN", "MACRO", "OTHER"]),
  likelihood: z.enum(["VERY_HIGH", "HIGH", "MEDIUM", "LOW", "VERY_LOW", "UNKNOWN"]),
  severity: z.enum(materialities),
  trend: z.enum(["INCREASING", "STABLE", "DECREASING", "UNKNOWN"]).default("UNKNOWN"),
  status: z.enum(["ACTIVE", "RESOLVED", "ARCHIVED"]).default("ACTIVE"),
  supportingClaimId: id.optional().nullable(),
  nextReviewAt: optionalDate,
});

export const createNoteSchema = z.object({
  companyId: id,
  documentId: id.optional().nullable(),
  claimId: id.optional().nullable(),
  scenarioId: id.optional().nullable(),
  catalystId: id.optional().nullable(),
  riskId: id.optional().nullable(),
  content: z.string().trim().min(1).max(60_000),
});

export const setDocumentEngagementSchema = z.object({
  documentId: id,
  isFavorite: z.boolean().optional(),
  isLiked: z.boolean().optional(),
}).refine((value) => value.isFavorite !== undefined || value.isLiked !== undefined, {
  message: "Provide isFavorite or isLiked.",
});

export const reviewTaskSchema = z.object({
  id,
  status: z.enum(reviewTaskStatuses),
  snoozedUntil: optionalDate,
});

export const markInboxItemSchema = z.object({
  id,
  status: z.enum(["READ", "ACKNOWLEDGED", "DISMISSED"]),
});

export const updateInboxItemsSchema = z.object({
  ids: z.array(id).min(1).max(200).refine((values) => new Set(values).size === values.length, "Inbox item ids must be unique."),
  action: z.enum(["READ", "ACKNOWLEDGED", "DISMISSED", "SNOOZE"]),
  snoozedUntil: optionalDate,
}).superRefine((value, context) => {
  if (value.action === "SNOOZE" && !value.snoozedUntil) {
    context.addIssue({ code: "custom", path: ["snoozedUntil"], message: "Snooze requires an end time." });
  }
  if (value.action !== "SNOOZE" && value.snoozedUntil) {
    context.addIssue({ code: "custom", path: ["snoozedUntil"], message: "Only snooze accepts an end time." });
  }
});

export const markCompanyReviewedSchema = z.object({
  companyId: id,
});

export const softDeleteEntitySchema = z.enum([
  "company", "source", "feedSubscription", "document", "claim", "claimRelation", "scenario",
  "scenarioEvidence", "catalyst", "risk", "reviewTask", "note",
]);

export const softDeleteSchema = z.object({ entityType: softDeleteEntitySchema, id });

export const researchActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribeCompany"), data: subscribeCompanySchema }),
  z.object({ action: z.literal("createCompany"), data: createCompanySchema }),
  z.object({ action: z.literal("createSource"), data: createSourceSchema }),
  z.object({ action: z.literal("updateSourceLevel"), data: updateSourceLevelSchema }),
  z.object({ action: z.literal("createFeedSubscription"), data: createFeedSubscriptionSchema }),
  z.object({ action: z.literal("updateFeedSubscription"), data: updateFeedSubscriptionSchema }),
  z.object({ action: z.literal("createDocument"), data: createDocumentSchema }),
  z.object({ action: z.literal("createClaim"), data: createClaimSchema }),
  z.object({ action: z.literal("reviewClaim"), data: reviewClaimSchema }),
  z.object({ action: z.literal("linkCanonical"), data: linkCanonicalSchema }),
  z.object({ action: z.literal("upsertClaimSource"), data: upsertClaimSourceSchema }),
  z.object({ action: z.literal("createClaimRelation"), data: createClaimRelationSchema }),
  z.object({ action: z.literal("createScenario"), data: createScenarioSchema }),
  z.object({ action: z.literal("linkScenarioEvidence"), data: linkScenarioEvidenceSchema }),
  z.object({ action: z.literal("createCatalyst"), data: createCatalystSchema }),
  z.object({ action: z.literal("createRisk"), data: createRiskSchema }),
  z.object({ action: z.literal("createNote"), data: createNoteSchema }),
  z.object({ action: z.literal("setDocumentEngagement"), data: setDocumentEngagementSchema }),
  z.object({ action: z.literal("reviewTask"), data: reviewTaskSchema }),
  z.object({ action: z.literal("markInboxItem"), data: markInboxItemSchema }),
  z.object({ action: z.literal("updateInboxItems"), data: updateInboxItemsSchema }),
  z.object({ action: z.literal("markCompanyReviewed"), data: markCompanyReviewedSchema }),
  z.object({ action: z.literal("importTradingTickers"), data: z.object({}).strict().optional().default({}) }),
  z.object({ action: z.literal("softDelete"), data: softDeleteSchema }),
  z.object({ action: z.literal("restore"), data: softDeleteSchema }),
]);

export type ResearchAction = z.infer<typeof researchActionSchema>;

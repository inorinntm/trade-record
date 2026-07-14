import { z } from "zod";
import { dailyBriefDedupeKey, validateFactEvidence } from "../domain";
import { isEquityResearchRelevantClaim } from "../claim-policy";

export const researchAiOperations = [
  "summarizeDocument",
  "extractClaims",
  "classifyClaims",
  "identifyDuplicateClaims",
  "findOriginalSource",
  "compareClaims",
  "suggestClaimRelations",
  "suggestScenarioImpact",
  "extractCatalysts",
  "extractRisks",
  "generateDailyBrief",
] as const;

export const researchAiOperationSchema = z.enum(researchAiOperations);
export type ResearchAiOperation = z.infer<typeof researchAiOperationSchema>;

const materialitySchema = z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]);
const claimTypeSchema = z.enum(["FACT", "INFERENCE", "OPINION", "RUMOR", "FORECAST"]);
const confidenceSchema = z.number().int().min(0).max(100);
const probabilitySchema = z.number().min(0).max(1);

export const claimSuggestionSchema = z.object({
  claimId: z.string().trim().min(1).nullable(),
  claimText: z.string().trim().min(1),
  claimType: claimTypeSchema,
  evidenceQuote: z.string().trim().min(1).nullable(),
  evidenceLocation: z.string().trim().min(1).nullable(),
  topic: z.string().trim().min(1).nullable(),
  materiality: materialitySchema,
  rationale: z.string().trim().min(1),
}).strict();

export const summarizeDocumentOutputSchema = z.object({
  summary: z.string().trim().min(1),
  keyPoints: z.array(z.string().trim().min(1)).max(30),
  uncertainties: z.array(z.string().trim().min(1)).max(30),
  sourceLimitations: z.array(z.string().trim().min(1)).max(30),
}).strict();

export const extractClaimsOutputSchema = z.object({
  claims: z.array(claimSuggestionSchema).max(100),
  notes: z.array(z.string().trim().min(1)).max(30),
}).strict();

export const classifyClaimsOutputSchema = z.object({
  claims: z.array(claimSuggestionSchema.extend({
    classificationRationale: z.string().trim().min(1),
  }).strict()).max(100),
  notes: z.array(z.string().trim().min(1)).max(30),
}).strict();

export const identifyDuplicateClaimsOutputSchema = z.object({
  candidates: z.array(z.object({
    claimId: z.string().trim().min(1),
    possibleDuplicateOfClaimId: z.string().trim().min(1),
    similarity: probabilitySchema,
    rationale: z.string().trim().min(1),
  }).strict()).max(100),
}).strict();

export const findOriginalSourceOutputSchema = z.object({
  candidates: z.array(z.object({
    documentId: z.string().trim().min(1),
    originalSourceDocumentId: z.string().trim().min(1).nullable(),
    confidence: confidenceSchema,
    rationale: z.string().trim().min(1),
    evidence: z.string().trim().min(1),
  }).strict()).max(100),
}).strict();

export const compareClaimsOutputSchema = z.object({
  comparisons: z.array(z.object({
    sourceClaimId: z.string().trim().min(1),
    targetClaimId: z.string().trim().min(1),
    relationship: z.enum(["CONSISTENT", "CONFLICTING", "UPDATES", "UNRELATED", "UNCLEAR"]),
    explanation: z.string().trim().min(1),
    confidence: confidenceSchema,
  }).strict()).max(100),
}).strict();

export const suggestClaimRelationsOutputSchema = z.object({
  relations: z.array(z.object({
    sourceClaimId: z.string().trim().min(1),
    targetClaimId: z.string().trim().min(1),
    relationType: z.enum(["SUPPORTS", "CONTRADICTS", "UPDATES", "SUPERSEDES", "DUPLICATES", "DERIVED_FROM", "CORRECTS", "CLARIFIES"]),
    explanation: z.string().trim().min(1),
    confidence: confidenceSchema,
  }).strict()).max(100),
}).strict();

export const suggestScenarioImpactOutputSchema = z.object({
  suggestions: z.array(z.object({
    scenarioId: z.string().trim().min(1),
    claimId: z.string().trim().min(1),
    impact: z.enum(["SUPPORTS", "WEAKENS", "INVALIDATES", "NEUTRAL"]),
    explanation: z.string().trim().min(1),
    confidence: confidenceSchema,
  }).strict()).max(100),
}).strict();

export const extractCatalystsOutputSchema = z.object({
  catalysts: z.array(z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    catalystType: z.enum(["EARNINGS", "PRODUCT_LAUNCH", "REGULATORY_DECISION", "COURT_DECISION", "LOCKUP_EXPIRATION", "INVESTOR_DAY", "CAPITAL_RAISE", "DEBT_MATURITY", "CONTRACT_DECISION", "MANAGEMENT_CHANGE", "SHAREHOLDER_MEETING", "CLINICAL_RESULT", "TECHNOLOGY_MILESTONE", "OTHER"]),
    expectedDate: z.string().trim().min(1).nullable(),
    importance: materialitySchema,
    expectedOutcome: z.string().trim().min(1).nullable(),
    evidenceQuote: z.string().trim().min(1).nullable(),
    confidence: confidenceSchema,
  }).strict()).max(50),
}).strict();

export const extractRisksOutputSchema = z.object({
  risks: z.array(z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    category: z.enum(["FINANCIAL", "OPERATIONAL", "REGULATORY", "LEGAL", "COMPETITIVE", "TECHNOLOGY", "GOVERNANCE", "DILUTION", "LIQUIDITY", "CUSTOMER_CONCENTRATION", "SUPPLY_CHAIN", "MACRO", "OTHER"]),
    likelihood: z.enum(["VERY_HIGH", "HIGH", "MEDIUM", "LOW", "VERY_LOW", "UNKNOWN"]),
    severity: materialitySchema,
    trend: z.enum(["INCREASING", "STABLE", "DECREASING", "UNKNOWN"]),
    evidenceQuote: z.string().trim().min(1).nullable(),
    confidence: confidenceSchema,
  }).strict()).max(50),
}).strict();

export const dailyBriefItemSchema = z.object({
  companyId: z.string().trim().min(1),
  itemType: z.string().trim().min(1),
  entityType: z.string().trim().min(1),
  entityId: z.string().trim().min(1),
  headline: z.string().trim().min(1),
  details: z.string().trim().min(1).nullable(),
  occurredAt: z.string().datetime({ offset: true }),
  materiality: materialitySchema,
  eventKey: z.string().trim().min(1).nullable(),
  isMeaningfulChange: z.boolean(),
}).strict();

export const generateDailyBriefOutputSchema = z.object({
  title: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  items: z.array(dailyBriefItemSchema).max(100),
}).strict();

export const researchAiOutputSchemas = {
  summarizeDocument: summarizeDocumentOutputSchema,
  extractClaims: extractClaimsOutputSchema,
  classifyClaims: classifyClaimsOutputSchema,
  identifyDuplicateClaims: identifyDuplicateClaimsOutputSchema,
  findOriginalSource: findOriginalSourceOutputSchema,
  compareClaims: compareClaimsOutputSchema,
  suggestClaimRelations: suggestClaimRelationsOutputSchema,
  suggestScenarioImpact: suggestScenarioImpactOutputSchema,
  extractCatalysts: extractCatalystsOutputSchema,
  extractRisks: extractRisksOutputSchema,
  generateDailyBrief: generateDailyBriefOutputSchema,
} satisfies Record<ResearchAiOperation, z.ZodType>;

export interface ResearchAiOperationOutputs {
  summarizeDocument: z.infer<typeof summarizeDocumentOutputSchema>;
  extractClaims: z.infer<typeof extractClaimsOutputSchema>;
  classifyClaims: z.infer<typeof classifyClaimsOutputSchema>;
  identifyDuplicateClaims: z.infer<typeof identifyDuplicateClaimsOutputSchema>;
  findOriginalSource: z.infer<typeof findOriginalSourceOutputSchema>;
  compareClaims: z.infer<typeof compareClaimsOutputSchema>;
  suggestClaimRelations: z.infer<typeof suggestClaimRelationsOutputSchema>;
  suggestScenarioImpact: z.infer<typeof suggestScenarioImpactOutputSchema>;
  extractCatalysts: z.infer<typeof extractCatalystsOutputSchema>;
  extractRisks: z.infer<typeof extractRisksOutputSchema>;
  generateDailyBrief: z.infer<typeof generateDailyBriefOutputSchema>;
}

export type ResearchAiOperationOutput<O extends ResearchAiOperation> = ResearchAiOperationOutputs[O];

export interface ResearchAiOperationInputs {
  summarizeDocument: { documentId: string; input?: Record<string, unknown> };
  extractClaims: { documentId: string; input?: Record<string, unknown> };
  classifyClaims: { documentId: string; input?: Record<string, unknown> };
  identifyDuplicateClaims: { documentId?: string; input?: Record<string, unknown> };
  findOriginalSource: { documentId?: string; input?: Record<string, unknown> };
  compareClaims: { documentId?: string; input?: Record<string, unknown> };
  suggestClaimRelations: { documentId?: string; input?: Record<string, unknown> };
  suggestScenarioImpact: { documentId?: string; input?: Record<string, unknown> };
  extractCatalysts: { documentId: string; input?: Record<string, unknown> };
  extractRisks: { documentId: string; input?: Record<string, unknown> };
  generateDailyBrief: { documentId?: string; input?: Record<string, unknown> };
}

export interface ResearchAiOperationContract<O extends ResearchAiOperation> {
  operation: O;
  input: ResearchAiOperationInputs[O];
  output: ResearchAiOperationOutputs[O];
}

export type SummarizeDocumentOperation = ResearchAiOperationContract<"summarizeDocument">;
export type ExtractClaimsOperation = ResearchAiOperationContract<"extractClaims">;
export type ClassifyClaimsOperation = ResearchAiOperationContract<"classifyClaims">;
export type IdentifyDuplicateClaimsOperation = ResearchAiOperationContract<"identifyDuplicateClaims">;
export type FindOriginalSourceOperation = ResearchAiOperationContract<"findOriginalSource">;
export type CompareClaimsOperation = ResearchAiOperationContract<"compareClaims">;
export type SuggestClaimRelationsOperation = ResearchAiOperationContract<"suggestClaimRelations">;
export type SuggestScenarioImpactOperation = ResearchAiOperationContract<"suggestScenarioImpact">;
export type ExtractCatalystsOperation = ResearchAiOperationContract<"extractCatalysts">;
export type ExtractRisksOperation = ResearchAiOperationContract<"extractRisks">;
export type GenerateDailyBriefOperation = ResearchAiOperationContract<"generateDailyBrief">;

export const researchAiJsonSchemas = Object.fromEntries(
  researchAiOperations.map((operation) => [operation, z.toJSONSchema(researchAiOutputSchemas[operation])]),
) as unknown as Record<ResearchAiOperation, Record<string, unknown>>;

/** Removes the retired, ungrounded Claim confidence field from stored v1/v2 AI suggestions. */
export function normalizeStoredClaimOutput(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.claims)) return value;
  return {
    ...record,
    claims: record.claims.map((claim) => {
      if (!claim || typeof claim !== "object" || Array.isArray(claim)) return claim;
      const normalized = { ...(claim as Record<string, unknown>) };
      delete normalized.confidence;
      return normalized;
    }),
  };
}

export class ResearchAiOutputValidationError extends Error {
  constructor(message: string, readonly issues: string[]) {
    super(message);
    this.name = "ResearchAiOutputValidationError";
  }
}

const futureStatementPattern = /(?:\b(?:will|would|expects?|expected|plans?|planned|intends?|intended|anticipates?|anticipated|forecasts?|forecasted|guidance|targets?|may|might|could|should)\b|将会?|预计|预期|计划|拟议|可能|指引|目标)/iu;

function validateClaimSuggestions(
  claims: ReadonlyArray<z.infer<typeof claimSuggestionSchema>>,
  documentText: string | undefined,
): void {
  const issues: string[] = [];
  claims.forEach((claim, index) => {
    if (documentText !== undefined) {
      const result = validateFactEvidence({
        claimType: claim.claimType,
        evidenceQuote: claim.evidenceQuote,
        rawText: documentText,
      });
      for (const error of result.errors) issues.push(`claims[${index}]: ${error}`);
    } else if (claim.claimType === "FACT" && !claim.evidenceQuote) {
      issues.push(`claims[${index}]: FACT claims require an evidence quote.`);
    }
    if (claim.claimType === "FACT" && futureStatementPattern.test(`${claim.claimText}\n${claim.evidenceQuote ?? ""}`)) {
      issues.push(`claims[${index}]: Future-looking statements must be classified as FORECAST, not FACT.`);
    }
  });
  if (issues.length) throw new ResearchAiOutputValidationError(
    `AI Claim suggestions failed evidence validation: ${issues.join(" ")}`,
    issues,
  );
}

function validateDocumentQuotes(
  items: ReadonlyArray<{ evidenceQuote: string | null }>,
  documentText: string | undefined,
  path: string,
): void {
  if (documentText === undefined) return;
  const issues = items.flatMap((item, index) =>
    item.evidenceQuote && !documentText.includes(item.evidenceQuote)
      ? [`${path}[${index}]: Evidence quote must occur verbatim in the preserved document text.`]
      : [],
  );
  if (issues.length) throw new ResearchAiOutputValidationError(
    `AI suggestions failed evidence validation: ${issues.join(" ")}`,
    issues,
  );
}

export function dedupeDailyBriefOutput(
  output: z.infer<typeof generateDailyBriefOutputSchema>,
): z.infer<typeof generateDailyBriefOutputSchema> {
  const selected = new Map<string, z.infer<typeof dailyBriefItemSchema>>();
  const score = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 } as const;
  for (const item of output.items) {
    if (!item.isMeaningfulChange) continue;
    const key = dailyBriefDedupeKey({ id: item.entityId, ...item });
    const previous = selected.get(key);
    if (
      !previous ||
      score[item.materiality] > score[previous.materiality] ||
      (score[item.materiality] === score[previous.materiality] && Date.parse(item.occurredAt) > Date.parse(previous.occurredAt))
    ) selected.set(key, item);
  }
  return { ...output, items: [...selected.values()].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)) };
}

export function parseResearchAiOutput<O extends ResearchAiOperation>(
  operation: O,
  value: unknown,
  context: { documentText?: string } = {},
): ResearchAiOperationOutput<O> {
  const normalizedValue = operation === "extractClaims" || operation === "classifyClaims"
    ? normalizeStoredClaimOutput(value)
    : value;
  const parsed = researchAiOutputSchemas[operation].parse(normalizedValue);
  if (operation === "extractClaims" || operation === "classifyClaims") {
    const claimOutput = parsed as ResearchAiOperationOutputs["extractClaims"];
    validateClaimSuggestions(claimOutput.claims, context.documentText);
    return {
      ...claimOutput,
      claims: claimOutput.claims.filter((claim) => isEquityResearchRelevantClaim(claim)),
    } as ResearchAiOperationOutput<O>;
  } else if (operation === "extractCatalysts") {
    validateDocumentQuotes((parsed as ResearchAiOperationOutputs["extractCatalysts"]).catalysts, context.documentText, "catalysts");
  } else if (operation === "extractRisks") {
    validateDocumentQuotes((parsed as ResearchAiOperationOutputs["extractRisks"]).risks, context.documentText, "risks");
  } else if (operation === "generateDailyBrief") {
    return dedupeDailyBriefOutput(parsed as ResearchAiOperationOutputs["generateDailyBrief"]) as ResearchAiOperationOutput<O>;
  }
  return parsed as ResearchAiOperationOutput<O>;
}

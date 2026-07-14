import { ensureResearchDatabase } from "../../../db/research-bootstrap";
import { getD1 } from "../../../db";
import { normalizeClaimText, sha256Hex } from "../domain";
import { shouldAutoConfirmOfficialFact } from "../claim-policy";
import {
  type ResearchAiProvider,
  ResearchAiDisabledError,
} from "./provider";
import {
  parseResearchAiOutput,
  researchAiJsonSchemas,
  type ResearchAiOperation,
  type ResearchAiOperationOutput,
  ResearchAiOutputValidationError,
} from "./schemas";

const PROMPT_VERSION = "research-ai-equity-materiality-v3-zh";
const MAX_INPUT_JSON_CHARS = 50_000;
const MAX_DOCUMENT_PROMPT_CHARS = 120_000;

const documentRequiredOperations = new Set<ResearchAiOperation>([
  "summarizeDocument",
  "extractClaims",
  "classifyClaims",
  "extractCatalysts",
  "extractRisks",
]);

const operationInstructions: Record<ResearchAiOperation, string> = {
  summarizeDocument: "Summarize the supplied document, separating key points, uncertainties, and source limitations.",
  extractClaims: "Extract only claims that could plausibly change a public-equity investor's view of revenue, earnings, cash flow, capital allocation, competitive position, regulation, major products, customers, management, risks, or catalysts. Ignore ordinary promotions, discounts, giveaways, routine game/content availability, community news, and other immaterial marketing details. Returning an empty claims array is correct when the document contains no market-relevant statement. Evidence quotes must be exact substrings of the preserved text.",
  classifyClaims: "Classify only market-relevant supplied or related claims. Exclude ordinary promotions and immaterial product-marketing details. A future-looking statement is FORECAST, never FACT. Preserve exact evidence quotes.",
  identifyDuplicateClaims: "Identify likely duplicate claims from the supplied and related claim records. Do not merge or mutate them.",
  findOriginalSource: "Suggest the most likely original source document for each candidate, using only the supplied provenance data.",
  compareClaims: "Compare specified or related claims and describe consistency, conflict, updates, or uncertainty.",
  suggestClaimRelations: "Suggest typed relations between existing claim IDs. Do not create or edit relations.",
  suggestScenarioImpact: "Suggest how existing claims may affect existing scenarios. Never change scenario probability, status, or thesis.",
  extractCatalysts: "Extract possible catalysts from the document as review-only suggestions, with exact evidence quotes where available.",
  extractRisks: "Extract possible risks from the document as review-only suggestions, with exact evidence quotes where available.",
  generateDailyBrief: "Generate a concise brief of meaningful changes only. Use stable event keys so repeated coverage can be deduplicated.",
};

const reviewTaskType: Record<ResearchAiOperation, string> = {
  summarizeDocument: "SUMMARY_REVIEW",
  extractClaims: "CLAIM_REVIEW",
  classifyClaims: "CLAIM_REVIEW",
  identifyDuplicateClaims: "DUPLICATE_REVIEW",
  findOriginalSource: "ORIGINAL_SOURCE_REVIEW",
  compareClaims: "CLAIM_RELATION_REVIEW",
  suggestClaimRelations: "CLAIM_RELATION_REVIEW",
  suggestScenarioImpact: "SCENARIO_IMPACT_REVIEW",
  extractCatalysts: "CATALYST_REVIEW",
  extractRisks: "RISK_REVIEW",
  generateDailyBrief: "SUMMARY_REVIEW",
};

const reviewTitle: Record<ResearchAiOperation, string> = {
  summarizeDocument: "Review AI document summary",
  extractClaims: "Review AI-extracted claims and evidence",
  classifyClaims: "Review AI claim classifications",
  identifyDuplicateClaims: "Review AI duplicate-claim candidates",
  findOriginalSource: "Review AI original-source candidates",
  compareClaims: "Review AI claim comparison",
  suggestClaimRelations: "Review AI claim-relation suggestions",
  suggestScenarioImpact: "Review AI scenario-impact suggestions",
  extractCatalysts: "Review AI catalyst suggestions",
  extractRisks: "Review AI risk suggestions",
  generateDailyBrief: "Review AI daily brief",
};

interface DocumentContext {
  id: string;
  companyId: string;
  sourceId: string;
  title: string;
  url: string | null;
  publishedAt: string | null;
  rawText: string;
  sourceLevel: string;
  companyName: string;
  ticker: string;
  sourceName: string;
  sourceType: string;
  isPrimarySource: number;
}

type ExtractedClaimSuggestion = ResearchAiOperationOutput<"extractClaims">["claims"][number];
type AutoConfirmDocumentContext = Pick<DocumentContext, "id" | "companyId" | "publishedAt" | "rawText" | "sourceLevel" | "isPrimarySource">;

interface CompanyContext {
  id: string;
  ticker: string;
  companyName: string;
  currentThesis: string | null;
  researchStatus: string;
}

interface RelatedContext {
  companies: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
  claims: Array<Record<string, unknown>>;
  scenarios: Array<Record<string, unknown>>;
  catalysts: Array<Record<string, unknown>>;
  risks: Array<Record<string, unknown>>;
}

export interface RunResearchAiInput<O extends ResearchAiOperation = ResearchAiOperation> {
  operation: O;
  documentId?: string;
  input?: Record<string, unknown>;
}

export interface RunResearchAiResult<O extends ResearchAiOperation = ResearchAiOperation> {
  recordId: string;
  reviewTaskId: string | null;
  operation: O;
  status: "REVIEW_REQUIRED" | "SUCCEEDED";
  provider: string;
  model: string;
  modelVersion: string | null;
  output: ResearchAiOperationOutput<O>;
}

export class ResearchAiRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResearchAiRequestError";
  }
}

function asCompanyId(input: Record<string, unknown> | undefined): string | undefined {
  const value = input?.companyId;
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new ResearchAiRequestError("input.companyId must be a non-empty string of at most 200 characters.");
  }
  return value.trim();
}

async function loadDocument(d1: D1Database, documentId: string): Promise<DocumentContext> {
  const document = await d1.prepare(`SELECT d.id,d.company_id AS companyId,d.source_id AS sourceId,d.title,d.url,
      d.published_at AS publishedAt,d.raw_text AS rawText,d.source_level_snapshot AS sourceLevel,
      d.is_primary_source AS isPrimarySource,c.company_name AS companyName,c.ticker,s.name AS sourceName,s.source_type AS sourceType
    FROM research_documents d
    JOIN research_companies c ON c.id=d.company_id
    JOIN research_sources s ON s.id=d.source_id
    WHERE d.id=? AND d.deleted_at IS NULL LIMIT 1`).bind(documentId).first<DocumentContext>();
  if (!document) throw new ResearchAiRequestError(`Research document not found: ${documentId}`);

  const chunks = await d1.prepare(`SELECT content FROM research_document_chunks
    WHERE document_id=? ORDER BY chunk_index ASC`).bind(documentId).all<{ content: string }>();
  if (chunks.results.length) document.rawText = chunks.results.map((chunk) => chunk.content).join("");
  return document;
}

async function loadCompany(d1: D1Database, companyId?: string): Promise<CompanyContext> {
  const query = companyId
    ? d1.prepare(`SELECT id,ticker,company_name AS companyName,current_thesis AS currentThesis,research_status AS researchStatus
        FROM research_companies WHERE id=? AND archived_at IS NULL LIMIT 1`).bind(companyId)
    : d1.prepare(`SELECT id,ticker,company_name AS companyName,current_thesis AS currentThesis,research_status AS researchStatus
        FROM research_companies WHERE archived_at IS NULL ORDER BY updated_at DESC LIMIT 1`);
  const company = await query.first<CompanyContext>();
  if (!company) throw new ResearchAiRequestError(companyId ? `Research company not found: ${companyId}` : "No active research company is available for review routing.");
  return company;
}

async function allRows<T extends Record<string, unknown>>(statement: D1PreparedStatement): Promise<T[]> {
  return (await statement.all<T>()).results;
}

async function loadRelatedContext(d1: D1Database, companyId?: string): Promise<RelatedContext> {
  const companyFilter = companyId ? "= ?" : "IS NOT NULL";
  const bind = <T extends D1PreparedStatement>(statement: T): T =>
    (companyId ? statement.bind(companyId) : statement) as T;
  const [companies, documents, claims, scenarios, catalysts, risks] = await Promise.all([
    allRows(bind(d1.prepare(`SELECT id,ticker,company_name AS companyName,research_status AS researchStatus,current_thesis AS currentThesis
      FROM research_companies WHERE id ${companyFilter} AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 30`))),
    allRows(bind(d1.prepare(`SELECT id,company_id AS companyId,title,document_type AS documentType,source_level_snapshot AS sourceLevel,
      published_at AS publishedAt,original_source_document_id AS originalSourceDocumentId,duplicate_group_id AS duplicateGroupId,url
      FROM research_documents WHERE company_id ${companyFilter} AND deleted_at IS NULL ORDER BY COALESCE(published_at,imported_at) DESC LIMIT 80`))),
    allRows(bind(d1.prepare(`SELECT id,company_id AS companyId,document_id AS documentId,canonical_claim_id AS canonicalClaimId,
      claim_text AS claimText,claim_type AS claimType,topic,materiality,verification_status AS verificationStatus,
      evidence_quote AS evidenceQuote,last_observed_at AS lastObservedAt
      FROM research_claims WHERE company_id ${companyFilter} AND deleted_at IS NULL ORDER BY last_observed_at DESC LIMIT 120`))),
    allRows(bind(d1.prepare(`SELECT id,company_id AS companyId,scenario_type AS scenarioType,title,thesis,probability,status,
      assumptions,information_triggers AS informationTriggers,invalidation_conditions AS invalidationConditions
      FROM research_scenarios WHERE company_id ${companyFilter} AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 30`))),
    allRows(bind(d1.prepare(`SELECT id,company_id AS companyId,title,description,catalyst_type AS catalystType,expected_date AS expectedDate,
      importance,status,related_document_id AS relatedDocumentId,updated_at AS updatedAt
      FROM research_catalysts WHERE company_id ${companyFilter} AND deleted_at IS NULL ORDER BY COALESCE(expected_date,updated_at) DESC LIMIT 50`))),
    allRows(bind(d1.prepare(`SELECT id,company_id AS companyId,title,description,category,likelihood,severity,trend,status,updated_at AS updatedAt
      FROM research_risks WHERE company_id ${companyFilter} AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50`))),
  ]);
  return { companies, documents, claims, scenarios, catalysts, risks };
}

function stringifyInput(input: Record<string, unknown> | undefined): string {
  const serialized = JSON.stringify(input ?? {});
  if (serialized.length > MAX_INPUT_JSON_CHARS) {
    throw new ResearchAiRequestError(`AI input is too large; maximum serialized size is ${MAX_INPUT_JSON_CHARS} characters.`);
  }
  return serialized;
}

function buildPrompts(
  operation: ResearchAiOperation,
  inputJson: string,
  document: DocumentContext | null,
  related: RelatedContext,
): { systemPrompt: string; userPrompt: string } {
  const documentText = document?.rawText.slice(0, MAX_DOCUMENT_PROMPT_CHARS) ?? "";
  const truncationNotice = document && document.rawText.length > documentText.length
    ? `\n[Prompt copy truncated at ${MAX_DOCUMENT_PROMPT_CHARS} characters; do not invent omitted content.]`
    : "";
  return {
    systemPrompt: [
      "You are a review-only public-equity research assistant.",
      "Return only JSON matching the supplied schema. Use only the supplied D1 context and preserved document text.",
      "Do not fabricate IDs, quotations, dates, sources, or certainty. Every evidence quote must be copied verbatim.",
      "Write summaries, key points, claimText, explanations, rationales, warnings and other research narrative in Simplified Chinese. Keep evidenceQuote verbatim in the source language so users can verify it against the preserved original text.",
      "FACT means a verifiable statement about a past or current state. Guidance, plans, expectations, targets, and other future-looking statements are FORECAST, never FACT.",
      "Do not output a confidence score. Materiality is about plausible effect on company fundamentals or valuation, not whether a sentence is easy to verify.",
      "Exclude low-signal product marketing such as discounts, coupons, giveaways, routine game availability, awards, and community announcements unless the document explicitly establishes a material financial, competitive, regulatory, or operational effect.",
      "Your output is a suggestion for human review. Never claim to have changed a Claim, relation, Scenario, probability, Thesis, Catalyst, or Risk.",
      operationInstructions[operation],
    ].join(" "),
    userPrompt: [
      `Operation: ${operation}`,
      `Manual input JSON:\n${inputJson}`,
      `Document metadata:\n${JSON.stringify(document ? { ...document, rawText: undefined } : null)}`,
      `Preserved document text:\n${documentText}${truncationNotice}`,
      `Related D1 records:\n${JSON.stringify(related)}`,
    ].join("\n\n"),
  };
}

function outputMateriality(output: unknown): string | null {
  const ranks = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 } as const;
  let selected: keyof typeof ranks | null = null;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (["materiality", "importance", "severity"].includes(key) && typeof child === "string" && child in ranks) {
          const candidate = child as keyof typeof ranks;
          if (!selected || ranks[candidate] > ranks[selected]) selected = candidate;
        }
        visit(child);
      }
    }
  };
  visit(output);
  return selected;
}

async function updateFailure(
  d1: D1Database,
  recordId: string,
  status: "FAILED" | "INVALID_OUTPUT",
  error: unknown,
  rawOutput: string | null,
  modelVersion: string | null,
): Promise<void> {
  const message = error instanceof Error ? error.message : "Research AI processing failed.";
  await d1.prepare(`UPDATE research_ai_processing_records
    SET raw_output=?,model_version=?,status=?,error_message=?,generated_at=? WHERE id=?`)
    .bind(rawOutput, modelVersion, status, message.slice(0, 4_000), new Date().toISOString(), recordId).run();
}

function isInvalidOutputError(error: unknown): boolean {
  return error instanceof SyntaxError || error instanceof ResearchAiOutputValidationError ||
    (error instanceof Error && error.name === "ZodError");
}

async function prepareAutoConfirmedOfficialFacts(
  d1: D1Database,
  document: AutoConfirmDocumentContext,
  suggestions: readonly ExtractedClaimSuggestion[],
  at: string,
  aiRecordId: string | null,
): Promise<{ pendingClaims: ExtractedClaimSuggestion[]; statements: D1PreparedStatement[]; autoConfirmedCount: number }> {
  const pendingClaims: ExtractedClaimSuggestion[] = [];
  const statements: D1PreparedStatement[] = [];
  let autoConfirmedCount = 0;
  for (const suggestion of suggestions) {
    if (!shouldAutoConfirmOfficialFact({
      claimType: suggestion.claimType,
      evidenceQuote: suggestion.evidenceQuote,
      rawText: document.rawText,
      sourceLevel: document.sourceLevel,
      isPrimarySource: document.isPrimarySource,
    })) {
      pendingClaims.push(suggestion);
      continue;
    }
    const normalized = normalizeClaimText(suggestion.claimText);
    const existing = await d1.prepare(`SELECT id FROM research_claims
      WHERE document_id=? AND normalized_claim_text=? AND deleted_at IS NULL LIMIT 1`)
      .bind(document.id, normalized).first<{ id: string }>();
    const claimId = existing?.id ?? crypto.randomUUID();
    if (existing) {
      statements.push(d1.prepare(`UPDATE research_claims SET verification_status='VERIFIED',
        review_status='CONFIRMED',evidence_quote=?,evidence_location=?,confidence=?,materiality=?,updated_at=? WHERE id=?`)
        .bind(suggestion.evidenceQuote, suggestion.evidenceLocation, 0, suggestion.materiality, at, claimId));
    } else {
      statements.push(d1.prepare(`INSERT INTO research_claims
        (id,company_id,document_id,claim_text,normalized_claim_text,claim_type,topic,confidence,materiality,
         verification_status,review_status,evidence_quote,evidence_location,first_observed_at,last_observed_at,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,'VERIFIED','CONFIRMED',?,?,?,?,?,?)`)
        .bind(claimId, document.companyId, document.id, suggestion.claimText, normalized, suggestion.claimType,
          suggestion.topic, 0, suggestion.materiality, suggestion.evidenceQuote,
          suggestion.evidenceLocation, document.publishedAt ?? at, document.publishedAt ?? at, at, at));
    }
    statements.push(
      d1.prepare(`INSERT INTO research_claim_sources
        (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,created_at,updated_at)
        VALUES (?,?,?,'ORIGINAL',1,1,?,?,?)
        ON CONFLICT(claim_id,document_id) DO UPDATE SET source_role='ORIGINAL',is_independent_source=1,
         is_original_source=1,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(crypto.randomUUID(), claimId, document.id, at, at, at),
      d1.prepare(`UPDATE research_review_tasks SET status='CONFIRMED',resolved_at=?,updated_at=?
        WHERE claim_id=? AND status IN ('PENDING','IN_PROGRESS','SNOOZED')`).bind(at, at, claimId),
      d1.prepare(`INSERT INTO research_audit_logs
        (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'Claim',?,'OFFICIAL_FACT_AUTO_CONFIRMED',NULL,?,'SYSTEM','deterministic-source-verification',?)`)
        .bind(crypto.randomUUID(), claimId, JSON.stringify({
          documentId: document.id,
          sourceLevel: document.sourceLevel,
          isPrimarySource: true,
          evidenceVerified: true,
          aiRecordId,
        }), at),
    );
    autoConfirmedCount += 1;
  }
  return { pendingClaims, statements, autoConfirmedCount };
}

export async function runResearchAiOperation<O extends ResearchAiOperation>(
  request: RunResearchAiInput<O>,
  provider: ResearchAiProvider,
): Promise<RunResearchAiResult<O>> {
  if (!provider.configured) throw new ResearchAiDisabledError();
  if (documentRequiredOperations.has(request.operation) && !request.documentId) {
    throw new ResearchAiRequestError(`${request.operation} requires documentId.`);
  }

  const inputJson = stringifyInput(request.input);
  await ensureResearchDatabase();
  const d1 = getD1();
  const document = request.documentId ? await loadDocument(d1, request.documentId) : null;
  const requestedCompanyId = asCompanyId(request.input);
  if (document && requestedCompanyId && document.companyId !== requestedCompanyId) {
    throw new ResearchAiRequestError("documentId does not belong to input.companyId.");
  }
  const company = await loadCompany(d1, document?.companyId ?? requestedCompanyId);
  const related = await loadRelatedContext(d1, document?.companyId ?? requestedCompanyId);
  const prompts = buildPrompts(request.operation, inputJson, document, related);
  const inputHash = await sha256Hex(JSON.stringify({
    operation: request.operation,
    documentId: document?.id ?? null,
    input: request.input ?? {},
    documentHashMaterial: document?.rawText ?? null,
    related,
    promptVersion: PROMPT_VERSION,
  }));
  const recordId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await d1.prepare(`INSERT INTO research_ai_processing_records
    (id,document_id,task_type,provider,model,model_version,prompt_version,input_hash,raw_output,parsed_output,status,error_message,
     generated_at,reviewed_at,reviewed_by_user,created_at)
    VALUES (?,?,?,?,?,NULL,?,?,NULL,NULL,'PROCESSING',NULL,NULL,NULL,0,?)`)
    .bind(recordId, document?.id ?? null, request.operation, provider.name, provider.model, PROMPT_VERSION, inputHash, createdAt).run();

  let rawOutput: string | null = null;
  let modelVersion: string | null = null;
  try {
    const providerResult = await provider.run({
      operation: request.operation,
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
      schemaName: `research_${request.operation}`,
      jsonSchema: researchAiJsonSchemas[request.operation],
    });
    rawOutput = providerResult.rawOutput;
    modelVersion = providerResult.modelVersion;
    const output = parseResearchAiOutput(request.operation, JSON.parse(rawOutput), { documentText: document?.rawText });
    let reviewOutput: ResearchAiOperationOutput<O> = output;
    let autoConfirmStatements: D1PreparedStatement[] = [];
    let autoConfirmedCount = 0;
    if (request.operation === "extractClaims" && document) {
      const extracted = output as ResearchAiOperationOutput<"extractClaims">;
      const prepared = await prepareAutoConfirmedOfficialFacts(d1, document, extracted.claims, createdAt, recordId);
      autoConfirmStatements = prepared.statements;
      autoConfirmedCount = prepared.autoConfirmedCount;
      reviewOutput = { ...extracted, claims: prepared.pendingClaims } as ResearchAiOperationOutput<O>;
    }
    const parsedOutput = JSON.stringify(reviewOutput);
    const completedAt = new Date().toISOString();
    const materiality = outputMateriality(reviewOutput);
    const priorityScore = materiality === "CRITICAL" ? 900 : materiality === "HIGH" ? 600 : materiality === "MEDIUM" ? 300 : 200;
    const priority = priorityScore >= 900 ? "CRITICAL" : priorityScore >= 600 ? "HIGH" : "MEDIUM";
    const requiresReview = request.operation !== "extractClaims"
      || (reviewOutput as ResearchAiOperationOutput<"extractClaims">).claims.length > 0;
    const reviewTaskId = requiresReview ? crypto.randomUUID() : null;
    const statements: D1PreparedStatement[] = [
      d1.prepare(`UPDATE research_ai_processing_records
        SET raw_output=?,parsed_output=?,model_version=?,status=?,error_message=NULL,generated_at=? WHERE id=?`)
        .bind(rawOutput, parsedOutput, modelVersion, requiresReview ? "REVIEW_REQUIRED" : "SUCCEEDED", completedAt, recordId),
      ...autoConfirmStatements,
    ];
    if (requiresReview && reviewTaskId) {
      statements.push(d1.prepare(`INSERT INTO research_review_tasks
        (id,company_id,document_id,task_type,title,suggestion,evidence_snapshot,source_level_snapshot,materiality,priority,priority_score,status,
         due_at,snoozed_until,resolved_at,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,'PENDING',NULL,NULL,NULL,?,?,NULL)`)
        .bind(reviewTaskId, company.id, document?.id ?? null, reviewTaskType[request.operation], reviewTitle[request.operation],
          parsedOutput, document?.rawText.slice(0, 4_000) ?? null, document?.sourceLevel ?? null, materiality, priority, priorityScore,
          completedAt, completedAt));
    }
    if (document && !requiresReview) {
      statements.push(d1.prepare(`UPDATE research_documents SET processing_status='COMPLETED',updated_at=? WHERE id=?`)
        .bind(completedAt, document.id));
    }
    statements.push(
      d1.prepare(`INSERT INTO research_audit_logs
        (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'AiProcessingRecord',?,?,NULL,?,'AI',?,?)`)
        .bind(crypto.randomUUID(), recordId, requiresReview ? "AI_SUGGESTION_CREATED" : "AI_RESULT_COMPLETED",
          JSON.stringify({ operation: request.operation, reviewTaskId, status: requiresReview ? "REVIEW_REQUIRED" : "SUCCEEDED", autoConfirmedCount }),
          `${provider.name}:${provider.model}`, completedAt),
    );
    await d1.batch(statements);
    return {
      recordId,
      reviewTaskId,
      operation: request.operation,
      status: requiresReview ? "REVIEW_REQUIRED" : "SUCCEEDED",
      provider: provider.name,
      model: provider.model,
      modelVersion,
      output,
    };
  } catch (error) {
    await updateFailure(d1, recordId, isInvalidOutputError(error) ? "INVALID_OUTPUT" : "FAILED", error, rawOutput, modelVersion);
    throw error;
  }
}

export async function reconcilePendingOfficialFactReviews(d1: D1Database): Promise<{
  tasksChanged: number;
  factsAutoConfirmed: number;
}> {
  const tasks = await d1.prepare(`SELECT t.id,t.document_id AS documentId,t.suggestion,
      d.company_id AS companyId,d.published_at AS publishedAt,d.raw_text AS rawText,
      d.source_level_snapshot AS sourceLevel,d.is_primary_source AS isPrimarySource
    FROM research_review_tasks t
    JOIN research_documents d ON d.id=t.document_id
    WHERE t.task_type='CLAIM_REVIEW' AND t.claim_id IS NULL AND t.status='PENDING'
      AND t.deleted_at IS NULL AND d.deleted_at IS NULL AND d.source_level_snapshot='A' AND d.is_primary_source=1
    ORDER BY t.created_at ASC LIMIT 100`).all<{
      id: string;
      documentId: string;
      suggestion: string | null;
      companyId: string;
      publishedAt: string | null;
      rawText: string;
      sourceLevel: string;
      isPrimarySource: number;
    }>();
  let tasksChanged = 0;
  let factsAutoConfirmed = 0;
  for (const task of tasks.results) {
    if (!task.suggestion) continue;
    let parsed: ResearchAiOperationOutput<"extractClaims">;
    try {
      parsed = parseResearchAiOutput("extractClaims", JSON.parse(task.suggestion), { documentText: task.rawText });
    } catch {
      continue;
    }
    const at = new Date().toISOString();
    const prepared = await prepareAutoConfirmedOfficialFacts(d1, {
      id: task.documentId,
      companyId: task.companyId,
      publishedAt: task.publishedAt,
      rawText: task.rawText,
      sourceLevel: task.sourceLevel,
      isPrimarySource: task.isPrimarySource,
    }, parsed.claims, at, null);
    if (!prepared.autoConfirmedCount) continue;
    const remainingOutput: ResearchAiOperationOutput<"extractClaims"> = { ...parsed, claims: prepared.pendingClaims };
    const remainingJson = JSON.stringify(remainingOutput);
    const remainingMateriality = outputMateriality(remainingOutput);
    const priorityScore = remainingMateriality === "CRITICAL" ? 900 : remainingMateriality === "HIGH" ? 600 : remainingMateriality === "MEDIUM" ? 300 : 200;
    const complete = prepared.pendingClaims.length === 0;
    await d1.batch([
      ...prepared.statements,
      d1.prepare(`UPDATE research_review_tasks SET suggestion=?,materiality=?,priority=?,priority_score=?,status=?,
        resolved_at=?,updated_at=? WHERE id=?`)
        .bind(remainingJson, remainingMateriality, priorityScore >= 900 ? "CRITICAL" : priorityScore >= 600 ? "HIGH" : "MEDIUM",
          priorityScore, complete ? "COMPLETED" : "PENDING", complete ? at : null, at, task.id),
      d1.prepare(`UPDATE research_ai_processing_records SET parsed_output=?,status=?,reviewed_at=CASE WHEN ? THEN ? ELSE reviewed_at END
        WHERE document_id=? AND parsed_output=? AND status='REVIEW_REQUIRED'`)
        .bind(remainingJson, complete ? "SUCCEEDED" : "REVIEW_REQUIRED", complete ? 1 : 0, at, task.documentId, task.suggestion),
      d1.prepare(`INSERT INTO research_audit_logs
        (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'ReviewTask',?,'OFFICIAL_FACTS_RECONCILED',?,?,'SYSTEM','deterministic-source-verification',?)`)
        .bind(crypto.randomUUID(), task.id, JSON.stringify({ claimCount: parsed.claims.length }),
          JSON.stringify({ autoConfirmed: prepared.autoConfirmedCount, remaining: prepared.pendingClaims.length, status: complete ? "COMPLETED" : "PENDING" }), at),
    ]);
    tasksChanged += 1;
    factsAutoConfirmed += prepared.autoConfirmedCount;
  }
  return { tasksChanged, factsAutoConfirmed };
}

export { PROMPT_VERSION };

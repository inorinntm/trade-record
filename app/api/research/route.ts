import { and, desc, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { ZodError } from "zod";
import { ensureResearchDatabase } from "../../../db/research-bootstrap";
import {
  researchAiProcessingRecords,
  researchAuditLogs,
  researchCatalysts,
  researchClaimRelations,
  researchClaims,
  researchClaimSources,
  researchCompanies,
  researchDocuments,
  researchDocumentEngagements,
  researchFeedSubscriptions,
  researchFetchRuns,
  researchNotes,
  researchMonitoringCheckpoints,
  researchInboxItems,
  researchRisks,
  researchScenarioEvidence,
  researchScenarios,
  researchSources,
} from "../../../db/research-schema";
import { getD1, getDb } from "../../../db";
import {
  assertCanonicalLink,
  assertFactEvidence,
  buildDailyBrief,
  calculateReviewPriority,
  normalizeClaimText,
  priorityBand,
  ResearchDomainError,
  sha256Hex,
} from "../../../lib/research/domain";
import type { DailyBriefCandidate } from "../../../lib/research/domain";
import type { CredibilityLevel, Materiality } from "../../../lib/research/types";
import { researchActionSchema, type ResearchAction } from "../../../lib/research/validation";
import {
  extractClaimsOutputSchema,
  normalizeStoredClaimOutput,
  summarizeDocumentOutputSchema,
} from "../../../lib/research/ai/schemas";
import { readLatestMarketStatus } from "../../../lib/research/ai/market-status";
import { isFormalResearchClaim } from "../../../lib/research/claim-policy";
import { MARKET_HUB_COMPANY_ID } from "../../../lib/research/market-flow";
import {
  companyMediaDiscoveryFeed,
  resolveCompanySubscriptionProfile,
} from "../../../lib/research/company-subscription";
import { runResearchSync } from "../../../lib/research/ingestion";
import { parseResearchReadView, researchClaimLimit, researchDocumentLimit, researchReadSections, type ResearchReadView } from "../../../lib/research/read-scope";
import {
  acceptedAiClaimBindValues,
  acceptedAiClaimInsertSql,
} from "../../../lib/research/review-acceptance";

const finalTaskStatuses = new Set(["CONFIRMED", "EDITED", "REJECTED", "COMPLETED", "CANCELLED"]);

function nowIso() { return new Date().toISOString(); }
function id() { return crypto.randomUUID(); }
function nullable(value: string | null | undefined) { return value?.trim() ? value.trim() : null; }
function iso(value: string | null | undefined) { return value ? new Date(value).toISOString() : null; }
function json(value: unknown) { return JSON.stringify(value); }
function runtimeVariables(): Record<string, string | undefined> { return env as unknown as Record<string, string | undefined>; }

function auditStatement(
  d1: D1Database,
  entityType: string,
  entityId: string,
  action: string,
  oldValue: unknown,
  newValue: unknown,
  actorType: "USER" | "AI" | "SYSTEM" = "USER",
) {
  return d1.prepare("INSERT INTO research_audit_logs (id,entity_type,entity_id,action,old_value,new_value,actor_type,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .bind(id(), entityType, entityId, action, oldValue == null ? null : json(oldValue), newValue == null ? null : json(newValue), actorType, nowIso());
}

type SqlValue = string | number | null;

async function one<T>(d1: D1Database, sql: string, ...values: SqlValue[]): Promise<T | null> {
  return d1.prepare(sql).bind(...values).first<T>();
}

async function ensureUserSource(d1: D1Database) {
  const existing = await one<{ id: string; credibilityLevel: CredibilityLevel; sourceType: string }>(
    d1,
    "SELECT id,credibility_level AS credibilityLevel,source_type AS sourceType FROM research_sources WHERE source_type='USER' AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
  );
  if (existing) return existing;
  const source = { id: id(), name: "User-provided research", credibilityLevel: "C" as const, sourceType: "USER" };
  const now = nowIso();
  await d1.batch([
    d1.prepare("INSERT INTO research_sources (id,name,source_type,credibility_level,default_reliability_score,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(source.id, source.name, source.sourceType, source.credibilityLevel, 50, 1, now, now),
    auditStatement(d1, "Source", source.id, "CREATED", null, source, "SYSTEM"),
  ]);
  return source;
}

function apiError(error: unknown) {
  if (error instanceof ZodError) return Response.json({ ok: false, error: "Validation failed", issues: error.issues }, { status: 400 });
  if (error instanceof ResearchDomainError) return Response.json({ ok: false, error: error.message, issues: error.issues }, { status: 400 });
  const message = error instanceof Error ? error.message : "Unexpected research error";
  const conflict = /UNIQUE constraint|already exists|duplicate/i.test(message);
  const missing = /not found/i.test(message);
  return Response.json({ ok: false, error: message }, { status: conflict ? 409 : missing ? 404 : 400 });
}

type ResearchReadOptions = { view: ResearchReadView; companyId?: string | null };

async function readResearchState(options: ResearchReadOptions) {
  const db = getDb();
  const sections = researchReadSections(options.view);
  const scopedCompanyId = options.view === "market" ? MARKET_HUB_COMPANY_ID : options.companyId?.trim() || null;
  const documentWhere = scopedCompanyId
    ? and(isNull(researchDocuments.deletedAt), eq(researchDocuments.companyId, scopedCompanyId))
    : isNull(researchDocuments.deletedAt);
  const claimWhere = scopedCompanyId
    ? and(isNull(researchClaims.deletedAt), eq(researchClaims.companyId, scopedCompanyId))
    : isNull(researchClaims.deletedAt);
  const { rawText: omittedRawText, ...documentListColumns } = getTableColumns(researchDocuments);
  void omittedRawText;
  const [companies, sources, rawFeedSubscriptions, fetchRuns, rawDocuments, rawDocumentEngagements, claims, rawClaimSources, rawClaimRelations, rawScenarios, rawScenarioEvidence, catalysts, risks, rawMonitoringCheckpoints, inboxItems, inboxCountRows, rawNotes, rawAuditLogs, rawAiProcessingRecords] = await Promise.all([
    db.select().from(researchCompanies).where(isNull(researchCompanies.archivedAt)).orderBy(desc(researchCompanies.updatedAt)),
    db.select().from(researchSources).where(isNull(researchSources.deletedAt)).orderBy(researchSources.credibilityLevel, researchSources.name),
    sections.has("feeds") ? db.select().from(researchFeedSubscriptions).where(isNull(researchFeedSubscriptions.deletedAt)).orderBy(desc(researchFeedSubscriptions.updatedAt)) : Promise.resolve([]),
    db.select().from(researchFetchRuns).orderBy(desc(researchFetchRuns.startedAt)).limit(options.view === "sources" || options.view === "dashboard" ? 30 : 1),
    sections.has("documents") ? db.select({
      ...documentListColumns,
      // Full text is loaded by the document detail endpoint. The list only needs a
      // short financial excerpt for the earnings overview, avoiding a multi-MB
      // response on every background refresh.
      rawTextPreview: sql<string | null>`case
        when ${researchDocuments.activityKind} = 'EARNINGS'
          or ${researchDocuments.documentType} = 'EARNINGS_RELEASE'
          or ${researchDocuments.tags} like '%10-Q%'
          or ${researchDocuments.tags} like '%10-K%'
        then substr(${researchDocuments.rawText}, 1, 4000)
        else null
      end`,
      rawTextLength: sql<number>`length(${researchDocuments.rawText})`,
    }).from(researchDocuments).where(documentWhere).orderBy(desc(researchDocuments.importedAt)).limit(researchDocumentLimit(options.view)) : Promise.resolve([]),
    sections.has("engagements") ? db.select().from(researchDocumentEngagements).orderBy(desc(researchDocumentEngagements.updatedAt)) : Promise.resolve([]),
    sections.has("claims") ? db.select().from(researchClaims).where(claimWhere).orderBy(desc(researchClaims.updatedAt)).limit(researchClaimLimit(options.view)) : Promise.resolve([]),
    sections.has("claimSources") ? db.select().from(researchClaimSources).where(isNull(researchClaimSources.deletedAt)).orderBy(researchClaimSources.discoveredAt) : Promise.resolve([]),
    sections.has("claimRelations") ? db.select().from(researchClaimRelations).where(isNull(researchClaimRelations.deletedAt)).orderBy(desc(researchClaimRelations.updatedAt)) : Promise.resolve([]),
    sections.has("scenarios") ? db.select().from(researchScenarios).where(scopedCompanyId
      ? and(isNull(researchScenarios.deletedAt), eq(researchScenarios.companyId, scopedCompanyId))
      : isNull(researchScenarios.deletedAt)).orderBy(researchScenarios.companyId, researchScenarios.scenarioType) : Promise.resolve([]),
    sections.has("scenarioEvidence") ? db.select().from(researchScenarioEvidence).where(isNull(researchScenarioEvidence.deletedAt)).orderBy(desc(researchScenarioEvidence.updatedAt)) : Promise.resolve([]),
    sections.has("catalysts") ? db.select().from(researchCatalysts).where(scopedCompanyId
      ? and(isNull(researchCatalysts.deletedAt), eq(researchCatalysts.companyId, scopedCompanyId))
      : isNull(researchCatalysts.deletedAt)).orderBy(researchCatalysts.expectedDate) : Promise.resolve([]),
    sections.has("risks") ? db.select().from(researchRisks).where(scopedCompanyId
      ? and(isNull(researchRisks.deletedAt), eq(researchRisks.companyId, scopedCompanyId))
      : isNull(researchRisks.deletedAt)).orderBy(desc(researchRisks.updatedAt)) : Promise.resolve([]),
    sections.has("checkpoints") ? db.select().from(researchMonitoringCheckpoints).where(scopedCompanyId
      ? eq(researchMonitoringCheckpoints.companyId, scopedCompanyId)
      : sql`1=1`).orderBy(desc(researchMonitoringCheckpoints.updatedAt)) : Promise.resolve([]),
    options.view === "inbox" || options.view === "dashboard"
      ? db.select().from(researchInboxItems).where(and(
        eq(researchInboxItems.status, "UNREAD"),
        sql`(${researchInboxItems.snoozedUntil} IS NULL OR ${researchInboxItems.snoozedUntil} <= ${nowIso()})`,
      )).orderBy(
        sql`case ${researchInboxItems.severity} when 'CRITICAL' then 4 when 'HIGH' then 3 when 'MEDIUM' then 2 else 1 end desc`,
        desc(researchInboxItems.eventAt),
      ).limit(200)
      : Promise.resolve([]),
    db.select({
      unread: sql<number>`sum(case when ${researchInboxItems.status} = 'UNREAD' and (${researchInboxItems.snoozedUntil} is null or ${researchInboxItems.snoozedUntil} <= ${nowIso()}) then 1 else 0 end)`,
      critical: sql<number>`sum(case when ${researchInboxItems.status} = 'UNREAD' and (${researchInboxItems.snoozedUntil} is null or ${researchInboxItems.snoozedUntil} <= ${nowIso()}) and ${researchInboxItems.severity} = 'CRITICAL' then 1 else 0 end)`,
      requiresAction: sql<number>`sum(case when ${researchInboxItems.status} = 'UNREAD' and (${researchInboxItems.snoozedUntil} is null or ${researchInboxItems.snoozedUntil} <= ${nowIso()}) and ${researchInboxItems.requiresAction} = 1 then 1 else 0 end)`,
    }).from(researchInboxItems),
    sections.has("notes") ? db.select().from(researchNotes).where(scopedCompanyId
      ? and(isNull(researchNotes.deletedAt), eq(researchNotes.companyId, scopedCompanyId))
      : isNull(researchNotes.deletedAt)).orderBy(desc(researchNotes.createdAt)) : Promise.resolve([]),
    sections.has("auditLogs") ? db.select({
      id: researchAuditLogs.id,
      entityType: researchAuditLogs.entityType,
      entityId: researchAuditLogs.entityId,
      action: researchAuditLogs.action,
      oldValue: sql<string | null>`substr(${researchAuditLogs.oldValue}, 1, 1200)`,
      newValue: sql<string | null>`substr(${researchAuditLogs.newValue}, 1, 1200)`,
      actorType: researchAuditLogs.actorType,
      actorLabel: researchAuditLogs.actorLabel,
      createdAt: researchAuditLogs.createdAt,
    }).from(researchAuditLogs).orderBy(desc(researchAuditLogs.createdAt)).limit(300) : Promise.resolve([]),
    sections.has("aiRecords") ? db.select({
      id: researchAiProcessingRecords.id,
      documentId: researchAiProcessingRecords.documentId,
      taskType: researchAiProcessingRecords.taskType,
      provider: researchAiProcessingRecords.provider,
      model: researchAiProcessingRecords.model,
      // List cards only need processing status. Parsed output is retained for the
      // latest earnings intelligence view; every full record remains available
      // from the document detail endpoint.
      parsedOutput: sql<string | null>`case when exists (
        select 1 from research_documents as d
        where d.id = ${researchAiProcessingRecords.documentId}
          and (d.activity_kind = 'EARNINGS' or d.document_type = 'EARNINGS_RELEASE' or d.tags like '%10-Q%' or d.tags like '%10-K%')
      ) then ${researchAiProcessingRecords.parsedOutput} else null end`,
      status: researchAiProcessingRecords.status,
      errorMessage: researchAiProcessingRecords.errorMessage,
      generatedAt: researchAiProcessingRecords.generatedAt,
      createdAt: researchAiProcessingRecords.createdAt,
    }).from(researchAiProcessingRecords).orderBy(desc(researchAiProcessingRecords.createdAt)).limit(200) : Promise.resolve([]),
  ]);

  const documents = rawDocuments;
  const documentIds = new Set(documents.map((document) => document.id));
  const claimIds = new Set(claims.map((claim) => claim.id));
  const scenarios = rawScenarios;
  const scenarioIds = new Set(scenarios.map((scenario) => scenario.id));
  const feedSubscriptions = scopedCompanyId ? rawFeedSubscriptions.filter((item) => item.companyId === scopedCompanyId) : rawFeedSubscriptions;
  const documentEngagements = rawDocumentEngagements.filter((item) => documentIds.has(item.documentId));
  const claimSources = rawClaimSources.filter((item) => claimIds.has(item.claimId) && documentIds.has(item.documentId));
  const claimRelations = rawClaimRelations.filter((item) => claimIds.has(item.sourceClaimId) && claimIds.has(item.targetClaimId));
  const scenarioEvidence = rawScenarioEvidence.filter((item) => scenarioIds.has(item.scenarioId) && claimIds.has(item.claimId));
  const monitoringCheckpoints = rawMonitoringCheckpoints;
  const notes = rawNotes;
  const auditLogs = rawAuditLogs;
  const aiProcessingRecords = rawAiProcessingRecords.filter((item) => !item.documentId || documentIds.has(item.documentId));
  const inboxSummary = {
    unread: Number(inboxCountRows[0]?.unread ?? 0),
    critical: Number(inboxCountRows[0]?.critical ?? 0),
    requiresAction: Number(inboxCountRows[0]?.requiresAction ?? 0),
  };
  // Translation bodies can be very large and are fetched with the activity detail
  // only when the user opens a document.
  const documentTranslations: never[] = [];
  const visibleCompanies = companies.filter((company) => company.id !== MARKET_HUB_COMPANY_ID);
  // The standalone review queue was retired. AI material is published as
  // research content and can be deleted in context instead of blocking reads.
  const reviewTasks: never[] = [];
  const companyById = new Map(companies.map((company) => [company.id, company]));
  const formalClaims = claims.filter(isFormalResearchClaim);
  const end = new Date();
  const windowStart = new Date(end.getTime() - 86_400_000);
  const candidates: DailyBriefCandidate[] = [
    ...rawDocuments.map((document) => ({
      id: `document:${document.id}`, itemType: document.isPrimarySource ? "PRIMARY_SOURCE_ADDED" : "DOCUMENT_ADDED",
      entityType: "Document", entityId: document.id, companyId: document.companyId,
      headline: `${companyById.get(document.companyId)?.ticker ?? "Research"}: ${document.title}`,
      details: document.summary, occurredAt: document.importedAt,
      eventKey: `document:${document.originalSourceDocumentId ?? document.duplicateGroupId ?? document.id}`,
    })),
    ...formalClaims.map((claim) => ({
      id: `claim:${claim.id}`, itemType: "CLAIM_CHANGED", entityType: "Claim", entityId: claim.id,
      companyId: claim.companyId, headline: `${companyById.get(claim.companyId)?.ticker ?? "Research"}: ${claim.claimText}`,
      details: claim.evidenceQuote, occurredAt: claim.updatedAt, materiality: claim.materiality as Materiality,
      canonicalClaimId: claim.canonicalClaimId ?? claim.id,
    })),
    ...claimRelations.map((relation) => ({
      id: `relation:${relation.id}`, itemType: `CLAIM_${relation.relationType}`, entityType: "ClaimRelation",
      entityId: relation.id, headline: `${relation.relationType.replaceAll("_", " ")} Claim relation`,
      details: relation.explanation, occurredAt: relation.updatedAt,
      eventKey: `relation:${relation.relationType}:${relation.targetClaimId}`,
    })),
    ...risks.map((risk) => ({
      id: `risk:${risk.id}`, itemType: "RISK_CHANGED", entityType: "Risk", entityId: risk.id,
      companyId: risk.companyId, headline: `${companyById.get(risk.companyId)?.ticker ?? "Research"}: ${risk.title}`,
      details: `${risk.severity} / ${risk.trend}`, occurredAt: risk.updatedAt, materiality: risk.severity as Materiality,
    })),
  ];
  const dailyBrief = buildDailyBrief(candidates, end).map((item) => ({
    id: item.id, itemType: item.itemType, entityType: item.entityType, entityId: item.entityId,
    companyId: item.companyId ?? null, headline: item.headline, details: item.details ?? null,
    occurredAt: new Date(item.occurredAt).toISOString(), materiality: item.materiality ?? null, dedupeKey: item.dedupeKey,
  }));
  const sourceDistribution = (["A", "B", "C", "D", "E"] as CredibilityLevel[]).map((level) => ({
    level, count: sources.filter((source) => source.credibilityLevel === level).length,
  }));
  const upcomingLimit = new Date(end.getTime() + 30 * 86_400_000);
  const dashboard = {
    generatedAt: end.toISOString(), windowStart: windowStart.toISOString(),
    metrics: {
      companies: visibleCompanies.length, documents: rawDocuments.length, claims: formalClaims.length,
      pendingReviews: 0,
      unreadResearchChanges: inboxSummary.unread,
      criticalResearchChanges: inboxSummary.critical,
      researchActionsRequired: inboxSummary.requiresAction,
      upcomingCatalysts: catalysts.filter((item) => item.status === "UPCOMING" && item.expectedDate && new Date(item.expectedDate) <= upcomingLimit).length,
      failedFetchRuns: fetchRuns.filter((run) => ["FAILED", "RATE_LIMITED"].includes(run.status)).length,
    },
    sourceDistribution,
  };

  const dailyBriefPayload = {
    generatedAt: end.toISOString(),
    items: dailyBrief.slice(0, 30).map((item) => ({
      id: item.id,
      companyId: item.companyId,
      type: item.itemType,
      title: item.headline,
      summary: item.details,
      importance: item.materiality,
      occurredAt: item.occurredAt,
    })),
  };

  const marketSummary = sections.has("marketSummary") ? await readLatestMarketStatus() : null;
  return {
    companies: visibleCompanies,
    sources,
    feedSubscriptions,
    fetchRuns,
    documents,
    documentEngagements,
    documentTranslations,
    claims,
    claimSources,
    claimRelations,
    scenarios,
    scenarioEvidence,
    catalysts,
    risks,
    reviewTasks,
    monitoringCheckpoints,
    inboxItems,
    inboxSummary,
    notes,
    auditLogs,
    aiProcessingRecords,
    dashboard: options.view === "dashboard" ? dashboard : null,
    dailyBrief: options.view === "dashboard" ? dailyBriefPayload : null,
    marketSummary,
  };
}

export async function GET(request: Request) {
  try {
    await ensureResearchDatabase();
    const url = new URL(request.url);
    const view = parseResearchReadView(url.searchParams.get("view"));
    const companyId = url.searchParams.get("companyId");
    return Response.json(await readResearchState({ view, companyId }), {
      headers: {
        "Cache-Control": "private, max-age=15, stale-while-revalidate=45",
        Vary: "Cookie",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}

async function handleSecondaryAction(body: ResearchAction, d1: D1Database, now: string): Promise<Response> {
  if (body.action === "markInboxItem") {
    const input = body.data;
    const old = await one<{ id: string; companyId: string; severity: Materiality; status: string; requiresAction: number }>(d1,
      "SELECT id,company_id AS companyId,severity,status,requires_action AS requiresAction FROM research_inbox_items WHERE id=?", input.id);
    if (!old) throw new Error("Research Inbox item not found.");
    if ((old.severity === "CRITICAL" || old.requiresAction) && input.status !== "ACKNOWLEDGED") {
      throw new ResearchDomainError("Critical research changes must be explicitly acknowledged.");
    }
    await d1.batch([
      d1.prepare(`UPDATE research_inbox_items SET status=?,snoozed_until=NULL,read_at=COALESCE(read_at,?),acknowledged_at=?,updated_at=? WHERE id=?`)
        .bind(input.status, now, input.status === "ACKNOWLEDGED" ? now : null, now, input.id),
      auditStatement(d1, "ResearchInboxItem", input.id, input.status, old, { status: input.status }),
    ]);
    return ok({ id: input.id, status: input.status });
  }

  if (body.action === "updateInboxItems") {
    const input = body.data;
    const placeholders = input.ids.map(() => "?").join(",");
    const selected = await d1.prepare(`SELECT id,severity,status,requires_action AS requiresAction,snoozed_until AS snoozedUntil
      FROM research_inbox_items WHERE id IN (${placeholders})`).bind(...input.ids).all<{
        id: string; severity: Materiality; status: string; requiresAction: number; snoozedUntil: string | null;
      }>();
    if (selected.results.length !== input.ids.length) throw new Error("One or more Research Inbox items were not found.");
    const protectedItems = selected.results.filter((item) => item.severity === "CRITICAL" || item.requiresAction);
    if ((input.action === "READ" || input.action === "DISMISSED") && protectedItems.length) {
      throw new ResearchDomainError("Critical or action-required changes must be acknowledged explicitly.");
    }
    if (input.action === "SNOOZE") {
      const until = new Date(input.snoozedUntil).getTime();
      const maximum = new Date(now).getTime() + (protectedItems.length ? 24 : 30 * 24) * 60 * 60 * 1000;
      if (!Number.isFinite(until) || until <= new Date(now).getTime() || until > maximum) {
        throw new ResearchDomainError(protectedItems.length
          ? "Critical changes may be snoozed for at most 24 hours."
          : "Research changes may be snoozed for at most 30 days.");
      }
    }
    const statements = selected.results.flatMap((item) => {
      const next = input.action === "SNOOZE"
        ? { status: "UNREAD", snoozedUntil: input.snoozedUntil }
        : { status: input.action, snoozedUntil: null };
      return [
        input.action === "SNOOZE"
          ? d1.prepare("UPDATE research_inbox_items SET status='UNREAD',snoozed_until=?,updated_at=? WHERE id=?").bind(input.snoozedUntil, now, item.id)
          : d1.prepare("UPDATE research_inbox_items SET status=?,snoozed_until=NULL,read_at=COALESCE(read_at,?),acknowledged_at=?,updated_at=? WHERE id=?")
            .bind(input.action, now, input.action === "ACKNOWLEDGED" ? now : null, now, item.id),
        auditStatement(d1, "ResearchInboxItem", item.id, input.action, item, next),
      ];
    });
    await d1.batch(statements);
    return ok({ ids: input.ids, action: input.action, snoozedUntil: input.action === "SNOOZE" ? input.snoozedUntil : null });
  }

  if (body.action === "markCompanyReviewed") {
    const input = body.data;
    const company = await one<{ id: string; lastReviewedAt: string | null }>(d1,
      "SELECT id,last_reviewed_at AS lastReviewedAt FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
    if (!company) throw new Error("Research company not found.");
    await d1.batch([
      d1.prepare("UPDATE research_companies SET last_reviewed_at=?,updated_at=? WHERE id=?").bind(now, now, input.companyId),
      d1.prepare(`INSERT INTO research_monitoring_checkpoints
        (company_id,baseline_at,last_opened_at,last_reviewed_at,last_auto_sync_at,monitoring_status,created_at,updated_at)
        VALUES (?,?,NULL,?,NULL,'ACTIVE',?,?) ON CONFLICT(company_id) DO UPDATE SET last_reviewed_at=excluded.last_reviewed_at,updated_at=excluded.updated_at`)
        .bind(input.companyId, now, now, now, now),
      d1.prepare(`UPDATE research_inbox_items SET status='READ',read_at=?,updated_at=?
        WHERE company_id=? AND status='UNREAD' AND severity<>'CRITICAL' AND requires_action=0`).bind(now, now, input.companyId),
      auditStatement(d1, "Company", input.companyId, "RESEARCH_REVIEW_COMPLETED", { lastReviewedAt: company.lastReviewedAt }, { lastReviewedAt: now }),
    ]);
    return ok({ companyId: input.companyId, lastReviewedAt: now });
  }

  if (body.action === "linkCanonical") {
    const input = body.data;
    const claim = await one<{ id: string; companyId: string; documentId: string; canonicalClaimId: string | null }>(d1, "SELECT id,company_id AS companyId,document_id AS documentId,canonical_claim_id AS canonicalClaimId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.claimId);
    const canonical = await one<{ id: string; companyId: string; documentId: string; canonicalClaimId: string | null }>(d1, "SELECT id,company_id AS companyId,document_id AS documentId,canonical_claim_id AS canonicalClaimId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.canonicalClaimId);
    if (!claim || !canonical) throw new Error("Research Claim not found.");
    const ancestors: string[] = [];
    let cursor = canonical.canonicalClaimId;
    for (let depth = 0; cursor && depth < 100; depth += 1) {
      if (ancestors.includes(cursor)) throw new ResearchDomainError("Existing canonical Claim cycle detected.");
      ancestors.push(cursor);
      cursor = (await one<{ canonicalClaimId: string | null }>(d1, "SELECT canonical_claim_id AS canonicalClaimId FROM research_claims WHERE id=?", cursor))?.canonicalClaimId ?? null;
    }
    assertCanonicalLink(claim, canonical, ancestors);
    const mirrored = await one<{ id: string }>(d1, "SELECT id FROM research_claim_relations WHERE source_claim_id=? AND target_claim_id=? AND relation_type='DUPLICATES' AND deleted_at IS NULL", canonical.id, claim.id);
    if (mirrored) throw new ResearchDomainError("A mirrored duplicate relation already exists.");
    const relationId = (await one<{ id: string }>(d1, "SELECT id FROM research_claim_relations WHERE source_claim_id=? AND target_claim_id=? AND relation_type='DUPLICATES'", claim.id, canonical.id))?.id ?? id();
    await d1.batch([
      d1.prepare("UPDATE research_claims SET canonical_claim_id=?,updated_at=? WHERE id=?").bind(canonical.id, now, claim.id),
      d1.prepare(`INSERT INTO research_claim_sources (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,notes,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(claim_id,document_id) DO UPDATE SET source_role=excluded.source_role,is_independent_source=excluded.is_independent_source,is_original_source=excluded.is_original_source,notes=excluded.notes,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(id(), canonical.id, claim.documentId, input.sourceRole, input.isIndependentSource ? 1 : 0, input.isOriginalSource ? 1 : 0, now, nullable(input.notes), now, now),
      d1.prepare(`INSERT INTO research_claim_relations (id,source_claim_id,target_claim_id,relation_type,explanation,confidence,review_status,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(source_claim_id,target_claim_id,relation_type) DO UPDATE SET review_status='CONFIRMED',confidence=100,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(relationId, claim.id, canonical.id, "DUPLICATES", "User linked this variant to the canonical Claim; original records remain preserved.", 100, "CONFIRMED", now, now),
      d1.prepare("UPDATE research_review_tasks SET status='CONFIRMED',resolved_at=?,updated_at=? WHERE claim_id=? AND task_type='DUPLICATE_REVIEW' AND status IN ('PENDING','IN_PROGRESS','SNOOZED')").bind(now, now, claim.id),
      auditStatement(d1, "Claim", claim.id, "CANONICAL_LINKED", { canonicalClaimId: claim.canonicalClaimId }, { canonicalClaimId: canonical.id, sourceRole: input.sourceRole }),
    ]);
    return ok({ id: claim.id, canonicalClaimId: canonical.id });
  }

  if (body.action === "upsertClaimSource") {
    const input = body.data;
    const claim = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.claimId);
    const document = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_documents WHERE id=? AND deleted_at IS NULL", input.documentId);
    if (!claim || !document) throw new Error("Claim or document not found.");
    if (claim.companyId !== document.companyId) throw new ResearchDomainError("Claim source document must belong to the same company.");
    if ((input.sourceRole === "ORIGINAL") !== input.isOriginalSource) throw new ResearchDomainError("ORIGINAL role and isOriginalSource must agree.");
    const old = await one<Record<string, unknown>>(d1, "SELECT * FROM research_claim_sources WHERE claim_id=? AND document_id=?", input.claimId, input.documentId);
    const sourceId = old ? String(old.id) : id();
    await d1.batch([
      d1.prepare(`INSERT INTO research_claim_sources (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,notes,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(claim_id,document_id) DO UPDATE SET source_role=excluded.source_role,is_independent_source=excluded.is_independent_source,is_original_source=excluded.is_original_source,notes=excluded.notes,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(sourceId, input.claimId, input.documentId, input.sourceRole, input.isIndependentSource ? 1 : 0, input.isOriginalSource ? 1 : 0, now, nullable(input.notes), old ? String(old.created_at) : now, now),
      auditStatement(d1, "ClaimSource", sourceId, old ? "UPDATED" : "CREATED", old, input),
    ]);
    return ok({ id: sourceId, ...input }, old ? 200 : 201);
  }

  if (body.action === "createClaimRelation") {
    const input = body.data;
    if (input.sourceClaimId === input.targetClaimId) throw new ResearchDomainError("A Claim relation cannot point to itself.");
    const source = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.sourceClaimId);
    const target = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.targetClaimId);
    if (!source || !target) throw new Error("Research Claim not found.");
    if (source.companyId !== target.companyId) throw new ResearchDomainError("Claim relations must remain within one company.");
    if (input.relationType === "DUPLICATES") {
      const mirror = await one<{ id: string }>(d1, "SELECT id FROM research_claim_relations WHERE source_claim_id=? AND target_claim_id=? AND relation_type='DUPLICATES' AND deleted_at IS NULL", input.targetClaimId, input.sourceClaimId);
      if (mirror) throw new ResearchDomainError("A mirrored duplicate relation already exists.");
    }
    const relationId = id();
    const statements: D1PreparedStatement[] = [
      d1.prepare("INSERT INTO research_claim_relations (id,source_claim_id,target_claim_id,relation_type,explanation,confidence,review_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(relationId, input.sourceClaimId, input.targetClaimId, input.relationType, input.explanation, input.confidence, input.reviewStatus, now, now),
      auditStatement(d1, "ClaimRelation", relationId, "CREATED", null, input),
    ];
    if (input.reviewStatus === "PENDING") {
      const score = calculateReviewPriority({ taskType: input.relationType === "CONTRADICTS" ? "CONFLICT_REVIEW" : "CLAIM_RELATION_REVIEW", relationType: input.relationType });
      statements.push(d1.prepare("INSERT INTO research_review_tasks (id,company_id,claim_relation_id,task_type,title,suggestion,priority,priority_score,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id(), source.companyId, relationId, input.relationType === "CONTRADICTS" ? "CONFLICT_REVIEW" : "CLAIM_RELATION_REVIEW", `Review ${input.relationType} relation`, input.explanation, priorityBand(score), score, "PENDING", now, now));
    }
    await d1.batch(statements);
    return ok({ id: relationId, ...input }, 201);
  }

  if (body.action === "createScenario") {
    const input = body.data;
    const company = await one<{ id: string }>(d1, "SELECT id FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
    if (!company) throw new Error("Research company not found.");
    const old = await one<Record<string, unknown>>(d1, "SELECT * FROM research_scenarios WHERE company_id=? AND scenario_type=?", input.companyId, input.scenarioType);
    const scenarioId = old ? String(old.id) : id();
    await d1.batch([
      d1.prepare(`INSERT INTO research_scenarios (id,company_id,scenario_type,title,thesis,probability,assumptions,information_triggers,invalidation_conditions,expected_developments,time_horizon,status,last_reviewed_at,next_review_at,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(company_id,scenario_type) DO UPDATE SET title=excluded.title,thesis=excluded.thesis,probability=excluded.probability,assumptions=excluded.assumptions,information_triggers=excluded.information_triggers,invalidation_conditions=excluded.invalidation_conditions,expected_developments=excluded.expected_developments,time_horizon=excluded.time_horizon,status=excluded.status,last_reviewed_at=excluded.last_reviewed_at,next_review_at=excluded.next_review_at,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(scenarioId, input.companyId, input.scenarioType, input.title, input.thesis, input.probability, json(input.assumptions), json(input.informationTriggers), json(input.invalidationConditions), json(input.expectedDevelopments), nullable(input.timeHorizon), input.status, now, iso(input.nextReviewAt), old ? String(old.created_at) : now, now),
      auditStatement(d1, "Scenario", scenarioId, old ? "UPDATED" : "CREATED", old, input),
    ]);
    return ok({ id: scenarioId, ...input }, old ? 200 : 201);
  }

  if (body.action === "linkScenarioEvidence") {
    const input = body.data;
    const scenario = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_scenarios WHERE id=? AND deleted_at IS NULL", input.scenarioId);
    const claim = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.claimId);
    if (!scenario || !claim) throw new Error("Scenario or Claim not found.");
    if (scenario.companyId !== claim.companyId) throw new ResearchDomainError("Scenario evidence must belong to the same company.");
    const old = await one<Record<string, unknown>>(d1, "SELECT * FROM research_scenario_evidence WHERE scenario_id=? AND claim_id=?", input.scenarioId, input.claimId);
    const evidenceId = old ? String(old.id) : id();
    await d1.batch([
      d1.prepare(`INSERT INTO research_scenario_evidence (id,scenario_id,claim_id,impact,explanation,review_status,is_ai_suggestion,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,NULL) ON CONFLICT(scenario_id,claim_id) DO UPDATE SET impact=excluded.impact,explanation=excluded.explanation,review_status=excluded.review_status,is_ai_suggestion=excluded.is_ai_suggestion,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(evidenceId, input.scenarioId, input.claimId, input.impact, input.explanation, input.reviewStatus, input.isAiSuggestion ? 1 : 0, old ? String(old.created_at) : now, now),
      auditStatement(d1, "ScenarioEvidence", evidenceId, old ? "UPDATED" : "LINKED", old, input, input.isAiSuggestion ? "AI" : "USER"),
    ]);
    return ok({ id: evidenceId, ...input }, old ? 200 : 201);
  }

  if (body.action === "createCatalyst") {
    const input = body.data;
    const company = await one<{ id: string }>(d1, "SELECT id FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
    if (!company) throw new Error("Research company not found.");
    const catalystId = id();
    await d1.batch([
      d1.prepare("INSERT INTO research_catalysts (id,company_id,title,description,catalyst_type,expected_date,actual_date,importance,status,related_document_id,related_scenario_id,expected_outcome,outcome_summary,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(catalystId, input.companyId, input.title, input.description, input.catalystType, iso(input.expectedDate), iso(input.actualDate), input.importance, input.status, input.relatedDocumentId ?? null, input.relatedScenarioId ?? null, nullable(input.expectedOutcome), nullable(input.outcomeSummary), now, now),
      auditStatement(d1, "Catalyst", catalystId, "CREATED", null, input),
    ]);
    return ok({ id: catalystId, ...input }, 201);
  }

  if (body.action === "createRisk") {
    const input = body.data;
    const company = await one<{ id: string }>(d1, "SELECT id FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
    if (!company) throw new Error("Research company not found.");
    if (input.supportingClaimId) {
      const claim = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_claims WHERE id=? AND deleted_at IS NULL", input.supportingClaimId);
      if (!claim || claim.companyId !== input.companyId) throw new ResearchDomainError("Supporting Claim must belong to the same company.");
    }
    const riskId = id();
    await d1.batch([
      d1.prepare("INSERT INTO research_risks (id,company_id,title,description,category,likelihood,severity,trend,status,supporting_claim_id,last_reviewed_at,next_review_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(riskId, input.companyId, input.title, input.description, input.category, input.likelihood, input.severity, input.trend, input.status, input.supportingClaimId ?? null, now, iso(input.nextReviewAt), now, now),
      auditStatement(d1, "Risk", riskId, "CREATED", null, input),
    ]);
    return ok({ id: riskId, ...input }, 201);
  }

  if (body.action === "createNote") {
    const input = body.data;
    const noteId = id();
    await d1.batch([
      d1.prepare("INSERT INTO research_notes (id,company_id,document_id,claim_id,scenario_id,catalyst_id,risk_id,content,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind(noteId, input.companyId, input.documentId ?? null, input.claimId ?? null, input.scenarioId ?? null, input.catalystId ?? null, input.riskId ?? null, input.content, now, now),
      auditStatement(d1, "Note", noteId, "CREATED", null, { ...input, contentLength: input.content.length }),
    ]);
    return ok({ id: noteId, ...input }, 201);
  }

  if (body.action === "setDocumentEngagement") {
    const input = body.data;
    const document = await one<{ id: string }>(d1, "SELECT id FROM research_documents WHERE id=? AND deleted_at IS NULL", input.documentId);
    if (!document) throw new Error("Research document not found.");
    const old = await one<{ id: string; isFavorite: number; isLiked: number }>(d1, "SELECT id,is_favorite AS isFavorite,is_liked AS isLiked FROM research_document_engagements WHERE document_id=?", input.documentId);
    const engagementId = old?.id ?? id();
    const isFavorite = input.isFavorite ?? Boolean(old?.isFavorite);
    const isLiked = input.isLiked ?? Boolean(old?.isLiked);
    await d1.batch([
      d1.prepare(`INSERT INTO research_document_engagements (id,document_id,is_favorite,is_liked,created_at,updated_at)
        VALUES (?,?,?,?,?,?) ON CONFLICT(document_id) DO UPDATE SET is_favorite=excluded.is_favorite,is_liked=excluded.is_liked,updated_at=excluded.updated_at`)
        .bind(engagementId, input.documentId, isFavorite ? 1 : 0, isLiked ? 1 : 0, now, now),
      auditStatement(d1, "Document", input.documentId, "ENGAGEMENT_UPDATED", old, { isFavorite, isLiked }),
    ]);
    return ok({ id: engagementId, documentId: input.documentId, isFavorite, isLiked });
  }

  if (body.action === "reviewTask") {
    const input = body.data;
    const old = await one<{
      id: string;
      companyId: string;
      documentId: string | null;
      claimId: string | null;
      taskType: string;
      suggestion: string | null;
      status: string;
    }>(d1, `SELECT id,company_id AS companyId,document_id AS documentId,claim_id AS claimId,
      task_type AS taskType,suggestion,status FROM research_review_tasks WHERE id=? AND deleted_at IS NULL`, input.id);
    if (!old) throw new Error("Review task not found.");
    if ((old.taskType === "SUMMARY_REVIEW" || old.taskType === "CLAIM_REVIEW")
      && !["PENDING", "IN_PROGRESS", "SNOOZED", "CONFIRMED", "REJECTED"].includes(input.status)) {
      throw new Error("AI review tasks must be explicitly confirmed or rejected.");
    }
    const resolvedAt = finalTaskStatuses.has(input.status) ? now : null;
    const statements: D1PreparedStatement[] = [
      d1.prepare("UPDATE research_review_tasks SET status=?,snoozed_until=?,resolved_at=?,updated_at=? WHERE id=?")
        .bind(input.status, input.status === "SNOOZED" ? iso(input.snoozedUntil) ?? new Date(Date.now() + 3 * 86_400_000).toISOString() : null, resolvedAt, now, input.id),
      auditStatement(d1, "ReviewTask", input.id, input.status, old, { status: input.status, resolvedAt }),
    ];
    let appliedItems = 0;

    if (old.claimId && (input.status === "CONFIRMED" || input.status === "REJECTED")) {
      const reviewStatus = input.status;
      statements.push(
        d1.prepare("UPDATE research_claims SET review_status=?,updated_at=? WHERE id=? AND deleted_at IS NULL")
          .bind(reviewStatus, now, old.claimId),
        auditStatement(d1, "Claim", old.claimId, reviewStatus === "CONFIRMED" ? "CONFIRMED_FROM_QUEUE" : "REJECTED_FROM_QUEUE", null, { reviewStatus }),
      );
      appliedItems = 1;
    }

    if (old.documentId && old.taskType === "SUMMARY_REVIEW" && input.status === "CONFIRMED") {
      let acceptedSummary: string | null = null;
      if (old.suggestion) {
        try {
          const parsed = summarizeDocumentOutputSchema.safeParse(JSON.parse(old.suggestion));
          if (parsed.success) acceptedSummary = parsed.data.summary;
        } catch {
          if (!old.suggestion.startsWith("Review ")) acceptedSummary = old.suggestion.trim();
        }
      }
      statements.push(
        d1.prepare(`UPDATE research_documents SET summary=COALESCE(?,summary),processing_status='COMPLETED',
          review_status='CONFIRMED',updated_at=? WHERE id=? AND deleted_at IS NULL`)
          .bind(acceptedSummary, now, old.documentId),
        auditStatement(d1, "Document", old.documentId, "SUMMARY_ACCEPTED", null, { summary: acceptedSummary, reviewTaskId: old.id }),
      );
      appliedItems = acceptedSummary ? 1 : 0;
    }
    if (old.documentId && old.taskType === "SUMMARY_REVIEW" && input.status === "REJECTED") {
      statements.push(
        d1.prepare("UPDATE research_documents SET processing_status='COMPLETED',review_status='REJECTED',updated_at=? WHERE id=? AND deleted_at IS NULL")
          .bind(now, old.documentId),
        auditStatement(d1, "Document", old.documentId, "SUMMARY_REJECTED", null, { reviewTaskId: old.id }),
      );
    }

    if (old.documentId && old.taskType === "CLAIM_REVIEW" && !old.claimId && input.status === "CONFIRMED" && old.suggestion) {
      const parsed = extractClaimsOutputSchema.safeParse(normalizeStoredClaimOutput(JSON.parse(old.suggestion)));
      if (!parsed.success) throw new Error("Claim suggestion is no longer valid; please reprocess the document.");
      const document = await one<{
        companyId: string;
        rawText: string;
        isPrimarySource: number;
        sourceType: string;
      }>(d1, `SELECT d.company_id AS companyId,d.raw_text AS rawText,d.is_primary_source AS isPrimarySource,
        s.source_type AS sourceType FROM research_documents d JOIN research_sources s ON s.id=d.source_id
        WHERE d.id=? AND d.deleted_at IS NULL`, old.documentId);
      if (!document) throw new Error("Research document not found.");
      for (const suggestion of parsed.data.claims) {
        assertFactEvidence({ claimType: suggestion.claimType, evidenceQuote: suggestion.evidenceQuote, rawText: document.rawText });
        const normalized = normalizeClaimText(suggestion.claimText);
        const duplicate = await one<{ id: string }>(d1, "SELECT id FROM research_claims WHERE document_id=? AND normalized_claim_text=? AND deleted_at IS NULL LIMIT 1", old.documentId, normalized);
        if (duplicate) continue;
        const claimId = id();
        const original = Boolean(document.isPrimarySource);
        const sourceRole = original ? "ORIGINAL" : document.sourceType === "SNS" ? "COMMENTARY" : "SECONDARY_REPORT";
        statements.push(
          d1.prepare(acceptedAiClaimInsertSql).bind(...acceptedAiClaimBindValues({
            claimId,
            companyId: document.companyId,
            documentId: old.documentId,
            claimText: suggestion.claimText,
            normalizedClaimText: normalized,
            claimType: suggestion.claimType,
            topic: suggestion.topic,
            materiality: suggestion.materiality,
            evidenceQuote: suggestion.evidenceQuote,
            evidenceLocation: suggestion.evidenceLocation,
            observedAt: now,
          })),
          d1.prepare(`INSERT INTO research_claim_sources
            (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?)`)
            .bind(id(), claimId, old.documentId, sourceRole, original ? 1 : 0, original ? 1 : 0, now, now, now),
          auditStatement(d1, "Claim", claimId, "AI_SUGGESTION_ACCEPTED", null, {
            reviewTaskId: old.id, claimText: suggestion.claimText, claimType: suggestion.claimType,
          }),
        );
        appliedItems += 1;
      }
      statements.push(d1.prepare("UPDATE research_documents SET processing_status='COMPLETED',updated_at=? WHERE id=?").bind(now, old.documentId));
    }

    if (old.documentId && finalTaskStatuses.has(input.status)) {
      if (old.taskType === "SUMMARY_REVIEW") {
        statements.push(d1.prepare(`UPDATE research_ai_processing_records SET status=?,reviewed_at=?,reviewed_by_user=1
          WHERE document_id=? AND task_type='summarizeDocument' AND status='REVIEW_REQUIRED'`)
          .bind(input.status === "REJECTED" ? "REJECTED" : "SUCCEEDED", now, old.documentId));
      } else if (old.taskType === "CLAIM_REVIEW") {
        statements.push(d1.prepare(`UPDATE research_ai_processing_records SET status='SUCCEEDED',reviewed_at=?,reviewed_by_user=1
          WHERE document_id=? AND task_type='extractClaims' AND status='REVIEW_REQUIRED'
            AND NOT EXISTS (SELECT 1 FROM research_review_tasks
              WHERE document_id=? AND task_type='CLAIM_REVIEW' AND status IN ('PENDING','IN_PROGRESS','SNOOZED')
                AND id<>? AND deleted_at IS NULL)`)
          .bind(now, old.documentId, old.documentId, old.id));
      }
      statements.push(d1.prepare(`UPDATE research_documents SET processing_status=CASE WHEN EXISTS (
          SELECT 1 FROM research_review_tasks WHERE document_id=? AND status IN ('PENDING','IN_PROGRESS','SNOOZED')
            AND id<>? AND deleted_at IS NULL
        ) THEN 'REVIEW_REQUIRED' ELSE 'COMPLETED' END,updated_at=? WHERE id=? AND deleted_at IS NULL`)
        .bind(old.documentId, old.id, now, old.documentId));
    }
    await d1.batch(statements);
    return ok({ id: input.id, status: input.status, appliedItems });
  }

  if (body.action === "softDelete" || body.action === "restore") {
    const input = body.data;
    const deleting = body.action === "softDelete";
    const tables: Record<typeof input.entityType, { table: string; column: string; entity: string }> = {
      company: { table: "research_companies", column: "archived_at", entity: "Company" },
      source: { table: "research_sources", column: "deleted_at", entity: "Source" },
      feedSubscription: { table: "research_feed_subscriptions", column: "deleted_at", entity: "FeedSubscription" },
      document: { table: "research_documents", column: "deleted_at", entity: "Document" },
      claim: { table: "research_claims", column: "deleted_at", entity: "Claim" },
      claimRelation: { table: "research_claim_relations", column: "deleted_at", entity: "ClaimRelation" },
      scenario: { table: "research_scenarios", column: "deleted_at", entity: "Scenario" },
      scenarioEvidence: { table: "research_scenario_evidence", column: "deleted_at", entity: "ScenarioEvidence" },
      catalyst: { table: "research_catalysts", column: "deleted_at", entity: "Catalyst" },
      risk: { table: "research_risks", column: "deleted_at", entity: "Risk" },
      reviewTask: { table: "research_review_tasks", column: "deleted_at", entity: "ReviewTask" },
      note: { table: "research_notes", column: "deleted_at", entity: "Note" },
    };
    const spec = tables[input.entityType];
    const old = await one<Record<string, unknown>>(d1, `SELECT * FROM ${spec.table} WHERE id=?`, input.id);
    if (!old) throw new Error(`${spec.entity} not found.`);
    const value = deleting ? now : null;
    const statements = [
      d1.prepare(`UPDATE ${spec.table} SET ${spec.column}=?,updated_at=? WHERE id=?`).bind(value, now, input.id),
      auditStatement(d1, spec.entity, input.id, deleting ? "SOFT_DELETED" : "RESTORED", old, { [spec.column]: value }),
    ];
    if (input.entityType === "company") statements.unshift(d1.prepare("UPDATE research_companies SET research_status=? WHERE id=?").bind(deleting ? "ARCHIVED" : "WATCHING", input.id));
    await d1.batch(statements);
    return ok({ entityType: input.entityType, id: input.id, deleted: deleting });
  }

  throw new Error(`Unsupported research action: ${body.action}`);
}

function ok(data: unknown, status = 200) {
  return Response.json({ ok: true, data }, { status });
}

export async function POST(request: Request) {
  try {
    await ensureResearchDatabase();
    const body: ResearchAction = researchActionSchema.parse(await request.json());
    const d1 = getD1();
    const now = nowIso();

    if (body.action === "subscribeCompany") {
      const runtime = runtimeVariables();
      const existing = await one<{ id: string; ticker: string; companyName: string }>(d1,
        "SELECT id,ticker,company_name AS companyName FROM research_companies WHERE ticker=? AND archived_at IS NULL LIMIT 1",
        body.data.ticker);
      const secUserAgent = runtime.SEC_USER_AGENT?.trim();
      if (!secUserAgent) throw new Error("SEC_USER_AGENT is required for automatic company matching.");
      const profile = await resolveCompanySubscriptionProfile({
        ticker: body.data.ticker,
        secUserAgent,
        massiveApiKey: runtime.MASSIVE_API_KEY,
      });
      const companyId = existing?.id ?? id();
      const mediaSourceId = `research-source-media-${companyId}`;
      const mediaSubscriptionId = `research-sub-media-${companyId}`;
      const mediaFeed = companyMediaDiscoveryFeed(profile);
      const subscriptionStatements: D1PreparedStatement[] = [
        d1.prepare(`INSERT INTO research_companies
          (id,ticker,company_name,legal_name,exchange,country,sector,industry,description,website,investor_relations_url,cik,
           research_status,tags,created_at,updated_at,archived_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'WATCHING',?,?,?,NULL)
          ON CONFLICT(id) DO UPDATE SET company_name=excluded.company_name,legal_name=excluded.legal_name,
            exchange=COALESCE(excluded.exchange,research_companies.exchange),country=COALESCE(excluded.country,research_companies.country),
            sector=COALESCE(excluded.sector,research_companies.sector),
            industry=COALESCE(excluded.industry,research_companies.industry),description=COALESCE(excluded.description,research_companies.description),
            website=COALESCE(excluded.website,research_companies.website),
            investor_relations_url=COALESCE(excluded.investor_relations_url,research_companies.investor_relations_url),
            cik=COALESCE(excluded.cik,research_companies.cik),updated_at=excluded.updated_at,archived_at=NULL`)
          .bind(companyId, profile.ticker, profile.companyName, profile.legalName, profile.exchange, profile.country,
            profile.sector, profile.industry, profile.description, profile.website, profile.investorRelationsUrl, profile.cik,
            json(["live", "auto-subscribed"]), now, now),
        d1.prepare(`INSERT OR IGNORE INTO research_sources
          (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
          VALUES (?,?,?,'NEWS','C',65,'Automatic company-news discovery. The actual publisher determines evidence quality.',1,0,?,?,NULL)`)
          .bind(mediaSourceId, `Bing News · ${profile.ticker} discovery`, "bing.com", now, now),
        d1.prepare(`INSERT OR IGNORE INTO research_feed_subscriptions
          (id,company_id,source_id,connector_type,feed_url,poll_interval_minutes,is_enabled,consecutive_failures,next_poll_at,created_at,updated_at,deleted_at)
          VALUES (?,?,?,'MEDIA_RSS',?,30,1,0,?,?,?,NULL)`)
          .bind(mediaSubscriptionId, companyId, mediaSourceId, mediaFeed, now, now, now),
        d1.prepare("UPDATE research_sources SET is_active=1,deleted_at=NULL,updated_at=? WHERE id=?")
          .bind(now, mediaSourceId),
        d1.prepare(`UPDATE research_feed_subscriptions SET source_id=?,feed_url=?,is_enabled=1,deleted_at=NULL,next_poll_at=?,updated_at=?
          WHERE id=?`)
          .bind(mediaSourceId, mediaFeed, now, now, mediaSubscriptionId),
        d1.prepare(`INSERT OR IGNORE INTO research_monitoring_checkpoints
          (company_id,baseline_at,last_opened_at,last_reviewed_at,last_auto_sync_at,monitoring_status,created_at,updated_at)
          VALUES (?,?,NULL,NULL,NULL,'BUILDING',?,?)`).bind(companyId, now, now, now),
        auditStatement(d1, "Company", companyId, existing ? "AUTO_SUBSCRIPTION_REFRESHED" : "AUTO_SUBSCRIBED", null, {
          ticker: profile.ticker, companyName: profile.companyName, legalName: profile.legalName,
          cik: profile.cik, exchange: profile.exchange, sector: profile.sector, website: profile.website,
          investorRelationsUrl: profile.investorRelationsUrl, subscriptions: ["SEC", "IR", "MEDIA"],
        }, "SYSTEM"),
      ];
      if (profile.cik) {
        subscriptionStatements.push(d1.prepare(`INSERT OR IGNORE INTO research_company_external_ids
          (id,company_id,namespace,value,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,NULL)`)
          .bind(`research-cik-${companyId}`, companyId, "CIK", profile.cik, now, now));
      }
      await d1.batch(subscriptionStatements);
      const [secSync, irSync, mediaSync] = await Promise.allSettled([
        runResearchSync({ provider: "SEC", companyId }, { secUserAgent, maxDocuments: 6 }),
        runResearchSync({ provider: "IR", companyId }, { secUserAgent, irUserAgent: secUserAgent, maxDocuments: 12 }),
        runResearchSync({ provider: "MEDIA", companyId }, { secUserAgent, maxDocuments: 6 }),
      ]);
      const secRuns = secSync.status === "fulfilled" ? secSync.value.runs : [];
      const irRuns = irSync.status === "fulfilled" ? irSync.value.runs : [];
      const mediaRuns = mediaSync.status === "fulfilled" ? mediaSync.value.runs : [];
      const subscriptionErrors = [
        ...(secSync.status === "rejected" ? [secSync.reason instanceof Error ? secSync.reason.message : String(secSync.reason)] : []),
        ...(irSync.status === "rejected" ? [irSync.reason instanceof Error ? irSync.reason.message : String(irSync.reason)] : []),
        ...(mediaSync.status === "rejected" ? [mediaSync.reason instanceof Error ? mediaSync.reason.message : String(mediaSync.reason)] : []),
        ...secRuns.flatMap((run) => run.errors),
        ...irRuns.flatMap((run) => run.errors),
        ...mediaRuns.flatMap((run) => run.errors),
      ].slice(0, 8);
      await d1.prepare(`UPDATE research_monitoring_checkpoints SET last_auto_sync_at=?,monitoring_status=?,updated_at=? WHERE company_id=?`)
        .bind(nowIso(), subscriptionErrors.length ? "ERROR" : "ACTIVE", nowIso(), companyId).run();
      return ok({
        id: companyId,
        ...profile,
        alreadySubscribed: Boolean(existing),
        sync: {
          secImported: secRuns.reduce((sum, run) => sum + run.importedCount, 0),
          irImported: irRuns.reduce((sum, run) => sum + run.importedCount, 0),
          mediaImported: mediaRuns.reduce((sum, run) => sum + run.importedCount, 0),
          errors: subscriptionErrors,
        },
      }, 201);
    }

    if (body.action === "createCompany") {
      const input = body.data;
      const companyId = id();
      const company = { id: companyId, ...input, cik: input.cik ? input.cik.padStart(10, "0") : null };
      await d1.batch([
        d1.prepare(`INSERT INTO research_companies
          (id,ticker,company_name,legal_name,exchange,country,sector,industry,description,website,investor_relations_url,cik,research_status,current_thesis,tags,thesis_last_updated_at,next_review_date,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(companyId, input.ticker, input.companyName, nullable(input.legalName), nullable(input.exchange), nullable(input.country), nullable(input.sector), nullable(input.industry), nullable(input.description), nullable(input.website), nullable(input.investorRelationsUrl), company.cik, input.researchStatus, nullable(input.currentThesis), json(input.tags), input.currentThesis ? now : null, iso(input.nextReviewDate), now, now),
        d1.prepare(`INSERT INTO research_monitoring_checkpoints
          (company_id,baseline_at,last_opened_at,last_reviewed_at,last_auto_sync_at,monitoring_status,created_at,updated_at)
          VALUES (?,?,NULL,NULL,NULL,'ACTIVE',?,?)`).bind(companyId, now, now, now),
        auditStatement(d1, "Company", companyId, "CREATED", null, { ...company, currentThesis: nullable(input.currentThesis) }),
      ]);
      return ok({ id: companyId, ticker: input.ticker, companyName: input.companyName }, 201);
    }

    if (body.action === "createSource") {
      const input = body.data;
      const sourceId = id();
      await d1.batch([
        d1.prepare("INSERT INTO research_sources (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .bind(sourceId, input.name, nullable(input.domain), input.sourceType, input.credibilityLevel, input.defaultReliabilityScore, nullable(input.notes), 1, now, now),
        auditStatement(d1, "Source", sourceId, "CREATED", null, input),
      ]);
      return ok({ id: sourceId, ...input }, 201);
    }

    if (body.action === "updateSourceLevel") {
      const input = body.data;
      const old = await one<{
        id: string;
        credibilityLevel: CredibilityLevel;
        defaultReliabilityScore: number;
      }>(
        d1,
        "SELECT id,credibility_level AS credibilityLevel,default_reliability_score AS defaultReliabilityScore FROM research_sources WHERE id=? AND deleted_at IS NULL",
        input.id,
      );
      if (!old) throw new Error("Source not found.");

      const updated = {
        id: input.id,
        credibilityLevel: input.credibilityLevel ?? old.credibilityLevel,
        defaultReliabilityScore: input.defaultReliabilityScore ?? old.defaultReliabilityScore,
      };
      await d1.batch([
        d1.prepare("UPDATE research_sources SET credibility_level=?,default_reliability_score=?,updated_at=? WHERE id=?")
          .bind(updated.credibilityLevel, updated.defaultReliabilityScore, now, input.id),
        auditStatement(
          d1,
          "Source",
          input.id,
          "SOURCE_LEVEL_UPDATED",
          {
            credibilityLevel: old.credibilityLevel,
            defaultReliabilityScore: old.defaultReliabilityScore,
          },
          {
            credibilityLevel: updated.credibilityLevel,
            defaultReliabilityScore: updated.defaultReliabilityScore,
          },
        ),
      ]);
      return ok(updated);
    }

    if (body.action === "createFeedSubscription") {
      const input = body.data;
      const company = await one<{ id: string; ticker: string }>(d1, "SELECT id,ticker FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
      if (!company) throw new Error("Research company not found.");
      let sourceId = input.sourceId ?? null;
      const statements: D1PreparedStatement[] = [];
      if (!sourceId) {
        const sourceName = `${company.ticker} Investor Relations`;
        const existing = await one<{ id: string }>(d1, "SELECT id FROM research_sources WHERE name=? AND deleted_at IS NULL", sourceName);
        sourceId = existing?.id ?? id();
        if (!existing) {
          const domain = new URL(input.feedUrl).hostname;
          const isSecFeed = input.feedType.startsWith("SEC");
          const sourceType = isSecFeed ? "SEC" : "COMPANY_IR";
          const credibilityLevel = isSecFeed ? "A" : "C";
          const defaultReliabilityScore = isSecFeed ? 95 : 70;
          statements.push(
            d1.prepare("INSERT INTO research_sources (id,name,domain,source_type,credibility_level,default_reliability_score,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
              .bind(sourceId, sourceName, domain, sourceType, credibilityLevel, defaultReliabilityScore, 1, now, now),
            auditStatement(d1, "Source", sourceId, "CREATED", null, {
              name: sourceName,
              domain,
              sourceType,
              credibilityLevel,
              defaultReliabilityScore,
              verificationStatus: isSecFeed ? "KNOWN_PRIMARY_FEED" : "UNVERIFIED_FEED_SOURCE",
            }, "SYSTEM"),
          );
        }
      }
      const subscriptionId = id();
      const subscription = { id: subscriptionId, ...input, sourceId };
      statements.push(
        d1.prepare("INSERT INTO research_feed_subscriptions (id,company_id,source_id,connector_type,feed_url,external_company_id,poll_interval_minutes,is_enabled,next_poll_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
          .bind(subscriptionId, input.companyId, sourceId, input.feedType, input.feedUrl, nullable(input.externalCompanyId), input.pollIntervalMinutes, input.isActive ? 1 : 0, input.isActive ? now : null, now, now),
        auditStatement(d1, "FeedSubscription", subscriptionId, "CREATED", null, subscription),
      );
      await d1.batch(statements);
      return ok(subscription, 201);
    }

    if (body.action === "updateFeedSubscription") {
      const input = body.data;
      const old = await one<Record<string, unknown>>(d1, "SELECT * FROM research_feed_subscriptions WHERE id=? AND deleted_at IS NULL", input.id);
      if (!old) throw new Error("Feed subscription not found.");
      const sourceId = input.sourceId === undefined ? String(old.source_id) : input.sourceId;
      await d1.batch([
        d1.prepare(`UPDATE research_feed_subscriptions SET source_id=?,connector_type=?,feed_url=?,external_company_id=?,poll_interval_minutes=?,is_enabled=?,next_poll_at=?,updated_at=? WHERE id=?`)
          .bind(sourceId, input.feedType ?? String(old.connector_type), input.feedUrl ?? String(old.feed_url), input.externalCompanyId === undefined ? (old.external_company_id as string | null) : nullable(input.externalCompanyId), input.pollIntervalMinutes ?? Number(old.poll_interval_minutes), input.isActive === undefined ? Number(old.is_enabled) : input.isActive ? 1 : 0, input.isActive === false ? null : String(old.next_poll_at ?? now), now, input.id),
        auditStatement(d1, "FeedSubscription", input.id, "UPDATED", old, input),
      ]);
      return ok(input);
    }

    if (body.action === "createDocument") {
      const input = body.data;
      const company = await one<{ id: string }>(d1, "SELECT id FROM research_companies WHERE id=? AND archived_at IS NULL", input.companyId);
      if (!company) throw new Error("Research company not found.");
      const source = input.sourceId
        ? await one<{ id: string; credibilityLevel: CredibilityLevel; sourceType: string }>(d1, "SELECT id,credibility_level AS credibilityLevel,source_type AS sourceType FROM research_sources WHERE id=? AND deleted_at IS NULL", input.sourceId)
        : await ensureUserSource(d1);
      if (!source) throw new Error("Research source not found.");
      if (input.originalSourceDocumentId) {
        const original = await one<{ companyId: string }>(d1, "SELECT company_id AS companyId FROM research_documents WHERE id=? AND deleted_at IS NULL", input.originalSourceDocumentId);
        if (!original || original.companyId !== input.companyId) throw new Error("Original source document must belong to the same company.");
      }
      const contentHash = await sha256Hex(input.rawText);
      const duplicate = await one<{ id: string; duplicateGroupId: string | null }>(d1, "SELECT id,duplicate_group_id AS duplicateGroupId FROM research_documents WHERE company_id=? AND content_hash=? AND deleted_at IS NULL ORDER BY imported_at LIMIT 1", input.companyId, contentHash);
      const documentId = id();
      const duplicateGroupId = duplicate?.duplicateGroupId ?? (duplicate ? `hash:${contentHash.slice(0, 20)}` : null);
      const sourceLevel = input.sourceLevelSnapshot ?? source.credibilityLevel;
      const statements: D1PreparedStatement[] = [
        d1.prepare(`INSERT INTO research_documents
          (id,company_id,source_id,feed_subscription_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,accession_number,original_source_document_id,duplicate_group_id,processing_status,review_status,is_primary_source,raw_object_key,preview_image_url,transcript_url,download_url,access_mode,mime_type,size_bytes,etag,last_modified,tags,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(documentId, input.companyId, source.id, input.feedSubscriptionId ?? null, input.title, nullable(input.url), nullable(input.canonicalUrl), nullable(input.author), iso(input.publishedAt), iso(input.eventAt), iso(input.eventEndAt), input.activityKind, input.dateConfidence, now, iso(input.fetchedAt), input.rawText, nullable(input.summary), input.documentType, sourceLevel, input.language, contentHash, nullable(input.externalId), nullable(input.accessionNumber), input.originalSourceDocumentId ?? null, duplicateGroupId, input.summary ? "COMPLETED" : "UNPROCESSED", "CONFIRMED", input.isPrimarySource ? 1 : 0, nullable(input.rawObjectKey), nullable(input.previewImageUrl), nullable(input.transcriptUrl), nullable(input.downloadUrl), input.accessMode, nullable(input.mimeType), input.sizeBytes ?? null, nullable(input.etag), nullable(input.lastModified), json(input.tags), now, now),
        auditStatement(d1, "Document", documentId, "IMPORTED", null, { title: input.title, companyId: input.companyId, sourceId: source.id, contentHash, rawTextLength: input.rawText.length }),
      ];
      if (duplicate) {
        const score = calculateReviewPriority({ taskType: "DUPLICATE_REVIEW", sourceLevel });
        statements.push(d1.prepare("INSERT INTO research_review_tasks (id,company_id,document_id,task_type,title,suggestion,evidence_snapshot,source_level_snapshot,priority,priority_score,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id(), input.companyId, documentId, "DUPLICATE_REVIEW", "Review exact-content duplicate", `Exact content matches ${duplicate.id}; preserve both records and link provenance.`, input.rawText.slice(0, 2_000), sourceLevel, priorityBand(score), score, "PENDING", now, now));
        if (!duplicate.duplicateGroupId) statements.push(d1.prepare("UPDATE research_documents SET duplicate_group_id=?,updated_at=? WHERE id=?").bind(duplicateGroupId, now, duplicate.id));
      }
      for (let offset = 0, chunkIndex = 0; offset < input.rawText.length; offset += 50_000, chunkIndex += 1) {
        const content = input.rawText.slice(offset, offset + 50_000);
        statements.push(d1.prepare("INSERT INTO research_document_chunks (id,document_id,chunk_index,content,content_hash,created_at) VALUES (?,?,?,?,?,?)")
          .bind(id(), documentId, chunkIndex, content, await sha256Hex(content), now));
      }
      await d1.batch(statements);
      return ok({ id: documentId, contentHash, duplicateGroupId, sourceId: source.id }, 201);
    }

    if (body.action === "createClaim") {
      const input = body.data;
      const document = await one<{ id: string; companyId: string; rawText: string; isPrimarySource: number; sourceType: string; sourceLevel: CredibilityLevel }>(d1, `SELECT d.id,d.company_id AS companyId,d.raw_text AS rawText,d.is_primary_source AS isPrimarySource,s.source_type AS sourceType,d.source_level_snapshot AS sourceLevel FROM research_documents d JOIN research_sources s ON s.id=d.source_id WHERE d.id=? AND d.deleted_at IS NULL`, input.documentId);
      if (!document) throw new Error("Research document not found.");
      if (document.companyId !== input.companyId) throw new Error("Claim and document must belong to the same company.");
      assertFactEvidence({ claimType: input.claimType, evidenceQuote: input.evidenceQuote, rawText: document.rawText });
      const claimId = id();
      const sourceRole = input.sourceRole ?? (document.isPrimarySource ? "ORIGINAL" : document.sourceType === "SNS" ? "COMMENTARY" : "SECONDARY_REPORT");
      const isOriginal = Boolean(document.isPrimarySource) && sourceRole === "ORIGINAL";
      const independent = isOriginal || input.isIndependentSource;
      await d1.batch([
        d1.prepare(`INSERT INTO research_claims (id,company_id,document_id,claim_text,normalized_claim_text,claim_type,topic,confidence,materiality,verification_status,review_status,evidence_quote,evidence_location,effective_date,expires_at,first_observed_at,last_observed_at,user_notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(claimId, input.companyId, input.documentId, input.claimText, normalizeClaimText(input.claimText), input.claimType, nullable(input.topic), input.confidence, input.materiality, input.verificationStatus, "CONFIRMED", nullable(input.evidenceQuote), nullable(input.evidenceLocation), iso(input.effectiveDate), iso(input.expiresAt), now, now, nullable(input.userNotes), now, now),
        d1.prepare("INSERT INTO research_claim_sources (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(id(), claimId, input.documentId, sourceRole, independent ? 1 : 0, isOriginal ? 1 : 0, now, now, now),
        auditStatement(d1, "Claim", claimId, "CREATED_BY_USER_CONFIRMED", null, {
          ...input, evidenceQuote: nullable(input.evidenceQuote), sourceRole, isIndependentSource: independent,
          reviewStatus: "CONFIRMED",
        }),
      ]);
      return ok({ id: claimId, reviewStatus: "CONFIRMED" }, 201);
    }

    if (body.action === "reviewClaim") {
      const input = body.data;
      const old = await one<{ id: string; claimText: string; claimType: "FACT" | "INFERENCE" | "OPINION" | "RUMOR" | "FORECAST"; evidenceQuote: string | null; verificationStatus: string; rawText: string }>(d1, `SELECT c.id,c.claim_text AS claimText,c.claim_type AS claimType,c.evidence_quote AS evidenceQuote,c.verification_status AS verificationStatus,d.raw_text AS rawText FROM research_claims c JOIN research_documents d ON d.id=c.document_id WHERE c.id=? AND c.deleted_at IS NULL`, input.id);
      if (!old) throw new Error("Research Claim not found.");
      const action = input.action ?? (input.reviewStatus === "REJECTED" ? "REJECT" : input.reviewStatus === "EDITED" ? "EDIT" : "CONFIRM");
      const claimText = input.claimText ?? old.claimText;
      const evidenceQuote = input.evidenceQuote ?? old.evidenceQuote;
      assertFactEvidence({ claimType: old.claimType, evidenceQuote, rawText: old.rawText });
      const reviewStatus = action === "REJECT" ? "REJECTED" : action === "EDIT" ? "EDITED" : "CONFIRMED";
      await d1.batch([
        d1.prepare("UPDATE research_claims SET claim_text=?,normalized_claim_text=?,evidence_quote=?,verification_status=?,review_status=?,updated_at=? WHERE id=?")
          .bind(claimText, normalizeClaimText(claimText), evidenceQuote, input.verificationStatus ?? old.verificationStatus, reviewStatus, now, input.id),
        d1.prepare("UPDATE research_review_tasks SET status=?,resolved_at=?,updated_at=? WHERE claim_id=? AND status IN ('PENDING','IN_PROGRESS','SNOOZED')")
          .bind(reviewStatus, now, now, input.id),
        auditStatement(d1, "Claim", input.id, action, old, { claimText, evidenceQuote, reviewStatus, verificationStatus: input.verificationStatus ?? old.verificationStatus }),
      ]);
      return ok({ id: input.id, reviewStatus });
    }

    if (body.action === "importTradingTickers") {
      const rows = await d1.prepare("SELECT UPPER(TRIM(ticker)) AS ticker,MAX(NULLIF(TRIM(name),'')) AS companyName FROM trades WHERE TRIM(ticker)<>'' GROUP BY UPPER(TRIM(ticker)) ORDER BY ticker")
        .all<{ ticker: string; companyName: string | null }>();
      const statements: D1PreparedStatement[] = [];
      const imported: Array<{ id: string; ticker: string }> = [];
      for (const row of rows.results) {
        const existing = await one<{ id: string }>(d1, "SELECT id FROM research_companies WHERE ticker=?", row.ticker);
        if (existing) continue;
        const companyId = id();
        statements.push(
          d1.prepare("INSERT INTO research_companies (id,ticker,company_name,research_status,tags,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
            .bind(companyId, row.ticker, row.companyName || row.ticker, "WATCHING", "[]", now, now),
          d1.prepare(`INSERT INTO research_monitoring_checkpoints
            (company_id,baseline_at,last_opened_at,last_reviewed_at,last_auto_sync_at,monitoring_status,created_at,updated_at)
            VALUES (?,?,NULL,NULL,NULL,'ACTIVE',?,?)`).bind(companyId, now, now, now),
          auditStatement(d1, "Company", companyId, "IMPORTED_FROM_TRADING_TICKER", null, row, "SYSTEM"),
        );
        imported.push({ id: companyId, ticker: row.ticker });
      }
      if (statements.length) await d1.batch(statements);
      return ok({ imported, skipped: rows.results.length - imported.length });
    }

    return await handleSecondaryAction(body, d1, now);
  } catch (error) {
    return apiError(error);
  }
}

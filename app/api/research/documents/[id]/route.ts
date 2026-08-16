import { ensureResearchDatabase } from "../../../../../db/research-bootstrap";
import { getD1 } from "../../../../../db";

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return value; }
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  const d1 = getD1();
  const document = await d1.prepare(`SELECT d.*,c.ticker,c.company_name AS companyName,
      s.name AS sourceName,s.source_type AS sourceType,s.credibility_level AS sourceLevel
    FROM research_documents d
    JOIN research_companies c ON c.id=d.company_id
    JOIN research_sources s ON s.id=d.source_id
    WHERE d.id=? AND d.deleted_at IS NULL LIMIT 1`).bind(id).first<Record<string, unknown>>();
  if (!document) return Response.json({ error: "Research document not found." }, { status: 404 });

  const [claims, notes, engagement, translations, aiRecords, reviewTasks] = await Promise.all([
    d1.prepare(`SELECT id,claim_text AS claimText,claim_type AS claimType,topic,confidence,materiality,
      verification_status AS verificationStatus,review_status AS reviewStatus,evidence_quote AS evidenceQuote,
      evidence_location AS evidenceLocation,canonical_claim_id AS canonicalClaimId,created_at AS createdAt,updated_at AS updatedAt
      FROM research_claims WHERE document_id=? AND deleted_at IS NULL ORDER BY
      CASE materiality WHEN 'CRITICAL' THEN 4 WHEN 'HIGH' THEN 3 WHEN 'MEDIUM' THEN 2 ELSE 1 END DESC,created_at`).bind(id).all(),
    d1.prepare(`SELECT id,content,created_at AS createdAt,updated_at AS updatedAt FROM research_notes
      WHERE document_id=? AND deleted_at IS NULL ORDER BY created_at DESC`).bind(id).all(),
    d1.prepare(`SELECT id,document_id AS documentId,is_favorite AS isFavorite,is_liked AS isLiked,
      created_at AS createdAt,updated_at AS updatedAt FROM research_document_engagements WHERE document_id=? LIMIT 1`).bind(id).first(),
    d1.prepare(`SELECT id,document_id AS documentId,target_language AS targetLanguage,translated_title AS translatedTitle,
      translated_summary AS translatedSummary,translated_key_points AS translatedKeyPoints,
      translated_claims AS translatedClaims,translated_text AS translatedText,provider,model,status,
      created_at AS createdAt,updated_at AS updatedAt FROM research_document_translations WHERE document_id=? ORDER BY updated_at DESC`).bind(id).all(),
    d1.prepare(`SELECT id,task_type AS taskType,provider,model,parsed_output AS parsedOutput,status,error_message AS errorMessage,
      generated_at AS generatedAt,created_at AS createdAt FROM research_ai_processing_records
      WHERE document_id=? ORDER BY created_at DESC LIMIT 20`).bind(id).all<Record<string, unknown>>(),
    d1.prepare(`SELECT id,company_id AS companyId,document_id AS documentId,claim_id AS claimId,task_type AS taskType,
      title,suggestion AS aiSuggestion,evidence_snapshot AS evidence,source_level_snapshot AS sourceLevel,materiality,
      priority,priority_score AS priorityScore,status,snoozed_until AS snoozedUntil,created_at AS createdAt,updated_at AS updatedAt
      FROM research_review_tasks WHERE document_id=? AND status IN ('PENDING','IN_PROGRESS','SNOOZED')
        AND deleted_at IS NULL ORDER BY priority_score DESC,created_at`).bind(id).all<Record<string, unknown>>(),
  ]);
  const documentView = {
    id: document.id,
    companyId: document.company_id,
    sourceId: document.source_id,
    ticker: document.ticker,
    companyName: document.companyName,
    sourceName: document.sourceName,
    sourceType: document.sourceType,
    sourceLevel: document.sourceLevel,
    title: document.title,
    url: document.url,
    canonicalUrl: document.canonical_url,
    author: document.author,
    publishedAt: document.published_at,
    eventAt: document.event_at,
    eventEndAt: document.event_end_at,
    activityKind: document.activity_kind,
    dateConfidence: document.date_confidence,
    importedAt: document.imported_at,
    fetchedAt: document.fetched_at,
    rawText: document.raw_text,
    summary: document.summary,
    documentType: document.document_type,
    language: document.language,
    processingStatus: document.processing_status,
    reviewStatus: document.review_status,
    isPrimarySource: Boolean(document.is_primary_source),
    previewImageUrl: document.preview_image_url,
    transcriptUrl: document.transcript_url,
    downloadUrl: document.download_url,
    accessMode: document.access_mode,
    mimeType: document.mime_type,
    rawObjectKey: document.raw_object_key,
    tags: parseJson(document.tags as string | null),
  };
  return Response.json({
    document: documentView,
    claims: claims.results,
    notes: notes.results,
    engagement: engagement ?? { documentId: id, isFavorite: false, isLiked: false },
    translations: translations.results.map((translation) => ({
      ...translation,
      translatedKeyPoints: parseJson((translation as { translatedKeyPoints?: string | null }).translatedKeyPoints ?? null),
      translatedClaims: parseJson((translation as { translatedClaims?: string | null }).translatedClaims ?? null),
    })),
    aiRecords: aiRecords.results.map((record) => ({ ...record, parsedOutput: parseJson(record.parsedOutput as string | null) })),
    reviewTasks: reviewTasks.results.map((task) => ({ ...task, aiSuggestion: parseJson(task.aiSuggestion as string | null) })),
    fileUrl: document.raw_object_key ? `/api/research/documents/${encodeURIComponent(id)}/file` : null,
  });
}

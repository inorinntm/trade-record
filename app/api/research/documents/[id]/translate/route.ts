import { env } from "cloudflare:workers";
import { z } from "zod";
import { ensureResearchDatabase } from "../../../../../../db/research-bootstrap";
import { getD1 } from "../../../../../../db";
import { ResearchTranslationDisabledError, translateResearchDocument } from "../../../../../../lib/research/translation";
import { extractClaimsOutputSchema, normalizeStoredClaimOutput, summarizeDocumentOutputSchema } from "../../../../../../lib/research/ai/schemas";

const inputSchema = z.object({ targetLanguage: z.literal("zh-CN").default("zh-CN"), force: z.boolean().optional().default(false) }).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  let input: z.infer<typeof inputSchema>;
  try { input = inputSchema.parse(await request.json().catch(() => ({}))); }
  catch (error) { return Response.json({ error: "Invalid translation request.", issues: error instanceof z.ZodError ? error.issues : undefined }, { status: 400 }); }
  const d1 = getD1();
  const existing = await d1.prepare(`SELECT id,document_id AS documentId,target_language AS targetLanguage,
    translated_title AS translatedTitle,translated_summary AS translatedSummary,translated_key_points AS translatedKeyPoints,
    translated_claims AS translatedClaims,translated_text AS translatedText,
    provider,model,status,created_at AS createdAt,updated_at AS updatedAt
    FROM research_document_translations WHERE document_id=? AND target_language=? LIMIT 1`).bind(id, input.targetLanguage).first();
  if (existing && !input.force && (existing as { translatedKeyPoints?: unknown }).translatedKeyPoints != null
    && (existing as { translatedClaims?: unknown }).translatedClaims != null) return Response.json({ translation: existing, cached: true });
  const document = await d1.prepare(`SELECT id,title,summary,raw_text AS rawText FROM research_documents
    WHERE id=? AND deleted_at IS NULL LIMIT 1`).bind(id).first<{ id: string; title: string; summary: string | null; rawText: string }>();
  if (!document) return Response.json({ error: "Research document not found." }, { status: 404 });
  const [formalClaims, summaryRecord, claimRecord] = await Promise.all([
    d1.prepare(`SELECT id,claim_text AS claimText,evidence_quote AS evidenceQuote FROM research_claims
      WHERE document_id=? AND deleted_at IS NULL AND review_status<>'REJECTED' ORDER BY created_at`).bind(id).all<{ id: string; claimText: string; evidenceQuote: string | null }>(),
    d1.prepare(`SELECT parsed_output AS parsedOutput FROM research_ai_processing_records WHERE document_id=?
      AND task_type='summarizeDocument' AND status IN ('REVIEW_REQUIRED','SUCCEEDED') ORDER BY created_at DESC LIMIT 1`).bind(id).first<{ parsedOutput: string | null }>(),
    d1.prepare(`SELECT parsed_output AS parsedOutput,status FROM research_ai_processing_records WHERE document_id=?
      AND task_type='extractClaims' AND status IN ('REVIEW_REQUIRED','SUCCEEDED') ORDER BY created_at DESC LIMIT 1`).bind(id).first<{ parsedOutput: string | null; status: string }>(),
  ]);
  let summary = document.summary;
  let keyPoints: string[] = [];
  if (summaryRecord?.parsedOutput) {
    try {
      const parsed = summarizeDocumentOutputSchema.safeParse(JSON.parse(summaryRecord.parsedOutput));
      if (parsed.success) { summary = parsed.data.summary; keyPoints = parsed.data.keyPoints; }
    } catch { /* Preserve the accepted document summary when an old record is malformed. */ }
  }
  const claims = formalClaims.results.map((claim) => ({ claimKey: `claim:${claim.id}`, claimText: claim.claimText, evidenceQuote: claim.evidenceQuote }));
  if (claimRecord?.status === "REVIEW_REQUIRED" && claimRecord.parsedOutput) {
    try {
      const parsed = extractClaimsOutputSchema.safeParse(normalizeStoredClaimOutput(JSON.parse(claimRecord.parsedOutput)));
      if (parsed.success) parsed.data.claims.forEach((claim, index) => claims.push({
        claimKey: `suggestion:${index}`, claimText: claim.claimText, evidenceQuote: claim.evidenceQuote,
      }));
    } catch { /* Formal Claims remain translatable even if an old AI record is malformed. */ }
  }
  const variables = env as unknown as Record<string, string | undefined>;
  try {
    const result = await translateResearchDocument({ apiKey: variables.OPENCODE_ZEN_API_KEY, model: variables.OPENCODE_ZEN_MODEL,
      title: document.title, summary, keyPoints, claims, rawText: document.rawText, targetLanguage: input.targetLanguage });
    const now = new Date().toISOString();
    const translationId = typeof (existing as { id?: unknown } | null)?.id === "string" ? String((existing as { id: string }).id) : crypto.randomUUID();
    await d1.batch([
      d1.prepare(`INSERT INTO research_document_translations
        (id,document_id,target_language,translated_title,translated_summary,translated_key_points,translated_claims,translated_text,provider,model,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,'COMPLETED',?,?) ON CONFLICT(document_id,target_language) DO UPDATE SET
        translated_title=excluded.translated_title,translated_summary=excluded.translated_summary,
        translated_key_points=excluded.translated_key_points,translated_claims=excluded.translated_claims,translated_text=excluded.translated_text,
        provider=excluded.provider,model=excluded.model,status='COMPLETED',updated_at=excluded.updated_at`)
        .bind(translationId, id, input.targetLanguage, result.translatedTitle, result.translatedSummary,
          JSON.stringify(result.translatedKeyPoints), JSON.stringify(result.translatedClaims), result.translatedText, result.provider, result.model, now, now),
      d1.prepare(`INSERT INTO research_ai_processing_records
        (id,document_id,task_type,provider,model,model_version,prompt_version,input_hash,raw_output,parsed_output,status,error_message,generated_at,reviewed_at,reviewed_by_user,created_at)
        VALUES (?,?,?,?,?,?,?, ?,?,?,'SUCCEEDED',NULL,?,NULL,0,?)`)
        .bind(crypto.randomUUID(), id, "TRANSLATION", result.provider, result.model, result.modelVersion, "research-translation-v1", `${id}:${input.targetLanguage}:${document.rawText.length}`, result.rawOutput, JSON.stringify(result), now, now),
      d1.prepare(`INSERT INTO research_audit_logs (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'Document',?,'TRANSLATED',NULL,?,'AI',?,?)`)
        .bind(crypto.randomUUID(), id, JSON.stringify({ targetLanguage: input.targetLanguage, translationId,
          keyPointCount: result.translatedKeyPoints.length, claimCount: result.translatedClaims.length }), `${result.provider}:${result.model}`, now),
    ]);
    return Response.json({ translation: { id: translationId, documentId: id, targetLanguage: input.targetLanguage,
      translatedTitle: result.translatedTitle, translatedSummary: result.translatedSummary,
      translatedKeyPoints: result.translatedKeyPoints, translatedClaims: result.translatedClaims, translatedText: result.translatedText,
      provider: result.provider, model: result.model, status: "COMPLETED", createdAt: now, updatedAt: now }, cached: false });
  } catch (error) {
    const status = error instanceof ResearchTranslationDisabledError ? 400 : 502;
    return Response.json({ error: error instanceof Error ? error.message : "Translation failed." }, { status });
  }
}

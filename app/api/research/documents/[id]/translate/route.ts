import { env } from "cloudflare:workers";
import { z } from "zod";
import { ensureResearchDatabase } from "../../../../../../db/research-bootstrap";
import { getD1 } from "../../../../../../db";
import { ResearchTranslationDisabledError, translateResearchDocument } from "../../../../../../lib/research/translation";

const inputSchema = z.object({ targetLanguage: z.literal("zh-CN").default("zh-CN"), force: z.boolean().optional().default(false) }).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  let input: z.infer<typeof inputSchema>;
  try { input = inputSchema.parse(await request.json().catch(() => ({}))); }
  catch (error) { return Response.json({ error: "Invalid translation request.", issues: error instanceof z.ZodError ? error.issues : undefined }, { status: 400 }); }
  const d1 = getD1();
  const existing = await d1.prepare(`SELECT id,document_id AS documentId,target_language AS targetLanguage,
    translated_title AS translatedTitle,translated_summary AS translatedSummary,translated_text AS translatedText,
    provider,model,status,created_at AS createdAt,updated_at AS updatedAt
    FROM research_document_translations WHERE document_id=? AND target_language=? LIMIT 1`).bind(id, input.targetLanguage).first();
  if (existing && !input.force) return Response.json({ translation: existing, cached: true });
  const document = await d1.prepare(`SELECT id,title,summary,raw_text AS rawText FROM research_documents
    WHERE id=? AND deleted_at IS NULL LIMIT 1`).bind(id).first<{ id: string; title: string; summary: string | null; rawText: string }>();
  if (!document) return Response.json({ error: "Research document not found." }, { status: 404 });
  const variables = env as unknown as Record<string, string | undefined>;
  try {
    const result = await translateResearchDocument({ apiKey: variables.OPENROUTER_API_KEY, model: variables.OPENROUTER_MODEL,
      title: document.title, summary: document.summary, rawText: document.rawText, targetLanguage: input.targetLanguage });
    const now = new Date().toISOString();
    const translationId = typeof (existing as { id?: unknown } | null)?.id === "string" ? String((existing as { id: string }).id) : crypto.randomUUID();
    await d1.batch([
      d1.prepare(`INSERT INTO research_document_translations
        (id,document_id,target_language,translated_title,translated_summary,translated_text,provider,model,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,'COMPLETED',?,?) ON CONFLICT(document_id,target_language) DO UPDATE SET
        translated_title=excluded.translated_title,translated_summary=excluded.translated_summary,translated_text=excluded.translated_text,
        provider=excluded.provider,model=excluded.model,status='COMPLETED',updated_at=excluded.updated_at`)
        .bind(translationId, id, input.targetLanguage, result.translatedTitle, result.translatedSummary, result.translatedText, result.provider, result.model, now, now),
      d1.prepare(`INSERT INTO research_ai_processing_records
        (id,document_id,task_type,provider,model,model_version,prompt_version,input_hash,raw_output,parsed_output,status,error_message,generated_at,reviewed_at,reviewed_by_user,created_at)
        VALUES (?,?,?,?,?,?,?, ?,?,?,'SUCCEEDED',NULL,?,NULL,0,?)`)
        .bind(crypto.randomUUID(), id, "TRANSLATION", result.provider, result.model, result.modelVersion, "research-translation-v1", `${id}:${input.targetLanguage}:${document.rawText.length}`, result.rawOutput, JSON.stringify(result), now, now),
      d1.prepare(`INSERT INTO research_audit_logs (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'Document',?,'TRANSLATED',NULL,?,'AI',?,?)`)
        .bind(crypto.randomUUID(), id, JSON.stringify({ targetLanguage: input.targetLanguage, translationId }), `${result.provider}:${result.model}`, now),
    ]);
    return Response.json({ translation: { id: translationId, documentId: id, targetLanguage: input.targetLanguage,
      translatedTitle: result.translatedTitle, translatedSummary: result.translatedSummary, translatedText: result.translatedText,
      provider: result.provider, model: result.model, status: "COMPLETED", createdAt: now, updatedAt: now }, cached: false });
  } catch (error) {
    const status = error instanceof ResearchTranslationDisabledError ? 400 : 502;
    return Response.json({ error: error instanceof Error ? error.message : "Translation failed." }, { status });
  }
}

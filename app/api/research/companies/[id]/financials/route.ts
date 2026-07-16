import { env } from "cloudflare:workers";
import { z } from "zod";
import { ensureResearchDatabase } from "../../../../../../db/research-bootstrap";
import { getD1 } from "../../../../../../db";
import { sha256Hex } from "../../../../../../lib/research/domain";
import {
  fetchStockAnalysisFinancials,
  financialAiAnalysisSchema,
  financialAnalysisInput,
  generateFinancialAiAnalysis,
  structuredFinancialsSchema,
  type FinancialAiAnalysis,
  type StructuredFinancials,
} from "../../../../../../lib/research/structured-financials";

const postSchema = z.object({ force: z.boolean().optional().default(false) }).strict();
const CACHE_HOURS = 6;

type SnapshotRow = {
  id: string;
  payload: string;
  dataHash: string;
  aiAnalysis: string | null;
  aiInputHash: string | null;
  fetchedAt: string;
  expiresAt: string;
  errorMessage: string | null;
};

type CompanyRow = { id: string; ticker: string; companyName: string; cik: string | null };

function parseSnapshotPayload(value: string, company: CompanyRow): StructuredFinancials | null {
  try {
    const parsed = structuredFinancialsSchema.safeParse(JSON.parse(value));
    if (!parsed.success || parsed.data.source.identityVerified !== true) return null;
    if (parsed.data.ticker !== company.ticker.toUpperCase()) return null;
    if (!parsed.data.source.url.toLowerCase().includes(`/stocks/${company.ticker.toLowerCase()}/`)) return null;
    const expectedCik = company.cik?.replace(/\D/g, "").padStart(10, "0") || null;
    if (expectedCik && parsed.data.source.companyCik !== expectedCik) return null;
    return parsed.data;
  } catch { return null; }
}

function parseAiAnalysis(value: string | null): FinancialAiAnalysis | null {
  if (!value) return null;
  try {
    const parsed = financialAiAnalysisSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

async function getCompany(id: string): Promise<CompanyRow | null> {
  return getD1().prepare(`SELECT id,ticker,company_name AS companyName,cik FROM research_companies
    WHERE id=? AND archived_at IS NULL LIMIT 1`).bind(id).first<CompanyRow>();
}

async function getSnapshot(companyId: string): Promise<SnapshotRow | null> {
  return getD1().prepare(`SELECT id,payload,data_hash AS dataHash,ai_analysis AS aiAnalysis,
    ai_input_hash AS aiInputHash,fetched_at AS fetchedAt,expires_at AS expiresAt,error_message AS errorMessage
    FROM research_financial_snapshots WHERE company_id=? AND provider='STOCK_ANALYSIS' AND period_type='quarterly' LIMIT 1`)
    .bind(companyId).first<SnapshotRow>();
}

async function loadFinancials(company: CompanyRow, force: boolean): Promise<{
  financials: StructuredFinancials;
  dataHash: string;
  aiAnalysis: FinancialAiAnalysis | null;
  cached: boolean;
  stale: boolean;
  warning: string | null;
}> {
  const existing = await getSnapshot(company.id);
  const existingPayload = existing ? parseSnapshotPayload(existing.payload, company) : null;
  if (!force && existing && existingPayload && new Date(existing.expiresAt).getTime() > Date.now()) {
    return {
      financials: existingPayload,
      dataHash: existing.dataHash,
      aiAnalysis: existing.aiInputHash === existing.dataHash ? parseAiAnalysis(existing.aiAnalysis) : null,
      cached: true,
      stale: false,
      warning: existing.errorMessage,
    };
  }

  try {
    const financials = await fetchStockAnalysisFinancials(company.ticker, { expectedCik: company.cik });
    const payload = JSON.stringify(financials);
    const dataHash = await sha256Hex(financialAnalysisInput(financials));
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + CACHE_HOURS * 60 * 60 * 1_000).toISOString();
    const id = existing?.id || crypto.randomUUID();
    await getD1().prepare(`INSERT INTO research_financial_snapshots
      (id,company_id,provider,period_type,source_url,currency,payload,data_hash,ai_analysis,ai_input_hash,error_message,fetched_at,expires_at,created_at,updated_at)
      VALUES (?,?,'STOCK_ANALYSIS','quarterly',?,?,?,?,NULL,NULL,NULL,?,?,?,?)
      ON CONFLICT(company_id,provider,period_type) DO UPDATE SET
      source_url=excluded.source_url,currency=excluded.currency,payload=excluded.payload,data_hash=excluded.data_hash,
      ai_analysis=CASE WHEN research_financial_snapshots.data_hash=excluded.data_hash THEN research_financial_snapshots.ai_analysis ELSE NULL END,
      ai_input_hash=CASE WHEN research_financial_snapshots.data_hash=excluded.data_hash THEN research_financial_snapshots.ai_input_hash ELSE NULL END,
      error_message=NULL,fetched_at=excluded.fetched_at,expires_at=excluded.expires_at,updated_at=excluded.updated_at`)
      .bind(id, company.id, financials.source.url, financials.currency, payload, dataHash, now, expiresAt, now, now).run();
    await getD1().prepare(`INSERT INTO research_audit_logs
      (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
      VALUES (?,'Company',?,'STRUCTURED_FINANCIALS_REFRESHED',NULL,?,'SYSTEM','StockAnalysis.com',?)`)
      .bind(crypto.randomUUID(), company.id, JSON.stringify({ ticker: company.ticker, periodCount: financials.periods.length, sourceUrl: financials.source.url }), now).run();
    return {
      financials,
      dataHash,
      aiAnalysis: existing?.dataHash === dataHash && existing.aiInputHash === dataHash ? parseAiAnalysis(existing.aiAnalysis) : null,
      cached: false,
      stale: false,
      warning: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Structured financial data refresh failed.";
    if (existing) await getD1().prepare(`UPDATE research_financial_snapshots SET error_message=?,updated_at=? WHERE id=?`)
      .bind(message, new Date().toISOString(), existing.id).run();
    if (existingPayload && existing) return {
      financials: existingPayload,
      dataHash: existing.dataHash,
      aiAnalysis: existing.aiInputHash === existing.dataHash ? parseAiAnalysis(existing.aiAnalysis) : null,
      cached: true,
      stale: true,
      warning: message,
    };
    throw error;
  }
}

function runtimeVariables(): Record<string, string | undefined> {
  return env as unknown as Record<string, string | undefined>;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  const company = await getCompany(id);
  if (!company) return Response.json({ error: "Research company not found." }, { status: 404 });
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    const result = await loadFinancials(company, force);
    const variables = runtimeVariables();
    return Response.json({ ...result, company, aiConfigured: Boolean(variables.OPENCODE_ZEN_API_KEY?.trim()) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Financial data could not be loaded." }, { status: 502 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  const company = await getCompany(id);
  if (!company) return Response.json({ error: "Research company not found." }, { status: 404 });
  let input: z.infer<typeof postSchema>;
  try { input = postSchema.parse(await request.json().catch(() => ({}))); }
  catch (error) { return Response.json({ error: "Invalid financial analysis request.", issues: error instanceof z.ZodError ? error.issues : undefined }, { status: 400 }); }

  const variables = runtimeVariables();
  const apiKey = variables.OPENCODE_ZEN_API_KEY?.trim();
  if (!apiKey) return Response.json({ error: "AI analysis is disabled. Configure OPENCODE_ZEN_API_KEY first." }, { status: 400 });
  try {
    const loaded = await loadFinancials(company, false);
    if (loaded.aiAnalysis && !input.force) return Response.json({ analysis: loaded.aiAnalysis, cached: true });
    const generated = await generateFinancialAiAnalysis({ financials: loaded.financials, apiKey, model: variables.OPENCODE_ZEN_MODEL });
    const now = new Date().toISOString();
    await getD1().batch([
      getD1().prepare(`UPDATE research_financial_snapshots SET ai_analysis=?,ai_input_hash=?,error_message=NULL,updated_at=?
        WHERE company_id=? AND provider='STOCK_ANALYSIS' AND period_type='quarterly'`)
        .bind(JSON.stringify(generated.analysis), loaded.dataHash, now, company.id),
      getD1().prepare(`INSERT INTO research_ai_processing_records
        (id,document_id,task_type,provider,model,model_version,prompt_version,input_hash,raw_output,parsed_output,status,error_message,generated_at,reviewed_at,reviewed_by_user,created_at)
        VALUES (?,NULL,?,?,?,?,?,?,?,?,'SUCCEEDED',NULL,?,NULL,0,?)`)
        .bind(crypto.randomUUID(), "FINANCIAL_ANALYSIS", "OpenCode Zen", generated.model, generated.modelVersion,
          "financial-analysis-v1", loaded.dataHash, generated.rawOutput, JSON.stringify(generated.analysis), now, now),
      getD1().prepare(`INSERT INTO research_audit_logs
        (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
        VALUES (?,'Company',?,'FINANCIAL_AI_ANALYSIS_GENERATED',NULL,?,'AI',?,?)`)
        .bind(crypto.randomUUID(), company.id, JSON.stringify({ dataHash: loaded.dataHash, trend: generated.analysis.trend }), `OpenCode Zen:${generated.model}`, now),
    ]);
    return Response.json({ analysis: generated.analysis, cached: false });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Financial AI analysis failed." }, { status: 502 });
  }
}

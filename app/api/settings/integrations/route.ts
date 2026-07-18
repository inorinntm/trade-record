import { z } from "zod";
import { ensureDatabase } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { DEFAULT_TRADE_AI_BASE, DEFAULT_TRADE_AI_MODEL, sanitizedIntegrationSettings } from "../../../../lib/trading-integrations";

const optionalCredential = z.string().trim().max(1024).optional();
const payloadSchema = z.discriminatedUnion("section", [
  z.object({
    section: z.literal("ibkr"),
    liveToken: optionalCredential,
    liveQueryId: optionalCredential,
    paperToken: optionalCredential,
    paperQueryId: optionalCredential,
    timezone: z.string().trim().min(1).max(80).default("America/New_York"),
    clearLive: z.boolean().optional(),
    clearPaper: z.boolean().optional(),
  }),
  z.object({
    section: z.literal("ai"),
    provider: z.string().trim().min(1).max(80).default("OpenRouter"),
    apiBase: z.string().trim().url().max(300).default(DEFAULT_TRADE_AI_BASE),
    model: z.string().trim().min(1).max(200).default(DEFAULT_TRADE_AI_MODEL),
    apiKey: optionalCredential,
    clearApiKey: z.boolean().optional(),
  }),
]);

export async function GET() {
  await ensureDatabase();
  return Response.json(await sanitizedIntegrationSettings(), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  try {
    await ensureDatabase();
    const input = payloadSchema.parse(await request.json());
    const d1 = getD1();
    const now = new Date().toISOString();
    await d1.prepare(`INSERT INTO trading_integrations (
      id, ibkr_flex_timezone, trade_ai_provider, trade_ai_api_base,
      trade_ai_model, created_at, updated_at
    ) VALUES ('default', 'America/New_York', 'OpenRouter', ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING`).bind(DEFAULT_TRADE_AI_BASE, DEFAULT_TRADE_AI_MODEL, now, now).run();

    if (input.section === "ibkr") {
      await d1.prepare(`UPDATE trading_integrations SET
        ibkr_live_flex_token=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_live_flex_token END,
        ibkr_live_flex_query_id=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_live_flex_query_id END,
        ibkr_paper_flex_token=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_paper_flex_token END,
        ibkr_paper_flex_query_id=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_paper_flex_query_id END,
        ibkr_flex_timezone=?, updated_at=? WHERE id='default'`)
        .bind(
          input.clearLive ? 1 : 0, input.liveToken || "", input.liveToken || "",
          input.clearLive ? 1 : 0, input.liveQueryId || "", input.liveQueryId || "",
          input.clearPaper ? 1 : 0, input.paperToken || "", input.paperToken || "",
          input.clearPaper ? 1 : 0, input.paperQueryId || "", input.paperQueryId || "",
          input.timezone, now,
        ).run();
    } else {
      await d1.prepare(`UPDATE trading_integrations SET
        trade_ai_provider=?, trade_ai_api_base=?, trade_ai_model=?,
        trade_ai_api_key=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE trade_ai_api_key END,
        updated_at=? WHERE id='default'`)
        .bind(input.provider, input.apiBase, input.model, input.clearApiKey ? 1 : 0, input.apiKey || "", input.apiKey || "", now).run();
    }
    return Response.json({ ok: true, ...(await sanitizedIntegrationSettings()) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message || "Invalid configuration" }, { status: 400 });
    }
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save configuration" }, { status: 400 });
  }
}

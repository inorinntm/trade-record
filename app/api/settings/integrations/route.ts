import { z } from "zod";
import { env } from "cloudflare:workers";
import { ensureUserWorkspace } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { DEFAULT_TRADE_AI_BASE, DEFAULT_TRADE_AI_MODEL, migrateLegacyIntegrationCredentials, sanitizedIntegrationSettings } from "../../../../lib/trading-integrations";
import { protectCredential } from "../../../../lib/credential-protection";
import { userDataScope } from "../../../../lib/user-scope";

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
  z.object({
    section: z.literal("gateway"),
    enabled: z.boolean(),
    accountMode: z.enum(["live", "paper"]),
  }),
]);

export async function GET(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  await migrateLegacyIntegrationCredentials(scope);
  return Response.json(await sanitizedIntegrationSettings(scope), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  try {
    const scope = userDataScope(request);
    await ensureUserWorkspace(scope.settingsId);
    const input = payloadSchema.parse(await request.json());
    const d1 = getD1();
    const now = new Date().toISOString();
    const encryptionKey = String(env.TRADING_CREDENTIALS_ENCRYPTION_KEY || "").trim();
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
    const forStorage = async (credential: string | undefined) => {
      if (!credential?.trim()) return "";
      if (encryptionKey) return protectCredential(credential.trim(), encryptionKey);
      if (local) return credential.trim();
      throw new Error("Hosted credential storage is disabled until TRADING_CREDENTIALS_ENCRYPTION_KEY is configured. Prefer platform secrets.");
    };
    await d1.prepare(`INSERT INTO trading_integrations (
      id, ibkr_flex_timezone, trade_ai_provider, trade_ai_api_base,
      trade_ai_model, created_at, updated_at
    ) VALUES (?, 'America/New_York', 'OpenRouter', ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING`).bind(scope.settingsId, DEFAULT_TRADE_AI_BASE, DEFAULT_TRADE_AI_MODEL, now, now).run();

    if (input.section === "ibkr") {
      const liveToken = await forStorage(input.liveToken);
      const liveQueryId = await forStorage(input.liveQueryId);
      const paperToken = await forStorage(input.paperToken);
      const paperQueryId = await forStorage(input.paperQueryId);
      await d1.prepare(`UPDATE trading_integrations SET
        ibkr_live_flex_token=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_live_flex_token END,
        ibkr_live_flex_query_id=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_live_flex_query_id END,
        ibkr_paper_flex_token=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_paper_flex_token END,
        ibkr_paper_flex_query_id=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE ibkr_paper_flex_query_id END,
        ibkr_flex_timezone=?, updated_at=? WHERE id=?`)
        .bind(
          input.clearLive ? 1 : 0, liveToken, liveToken,
          input.clearLive ? 1 : 0, liveQueryId, liveQueryId,
          input.clearPaper ? 1 : 0, paperToken, paperToken,
          input.clearPaper ? 1 : 0, paperQueryId, paperQueryId,
          input.timezone, now, scope.settingsId,
        ).run();
    } else if (input.section === "gateway") {
      if (!scope.legacy) throw new Error("IB Gateway live bridge is available only in the owner workspace.");
      await d1.prepare("UPDATE trading_integrations SET gateway_sync_enabled=?,gateway_account_mode=?,updated_at=? WHERE id=?")
        .bind(input.enabled ? 1 : 0, input.accountMode, now, scope.settingsId).run();
    } else {
      const apiKey = await forStorage(input.apiKey);
      await d1.prepare(`UPDATE trading_integrations SET
        trade_ai_provider=?, trade_ai_api_base=?, trade_ai_model=?,
        trade_ai_api_key=CASE WHEN ?=1 THEN NULL WHEN ?<>'' THEN ? ELSE trade_ai_api_key END,
        updated_at=? WHERE id=?`)
        .bind(input.provider, input.apiBase, input.model, input.clearApiKey ? 1 : 0, apiKey, apiKey, now, scope.settingsId).run();
    }
    return Response.json({ ok: true, ...(await sanitizedIntegrationSettings(scope)) });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: error.issues[0]?.message || "Invalid configuration" }, { status: 400 });
    }
    return Response.json({ error: error instanceof Error ? error.message : "Unable to save configuration" }, { status: 400 });
  }
}

import { env } from "cloudflare:workers";
import { getD1 } from "../db";
import type { AccountMode } from "./types";
import { isProtectedCredential, protectCredential, revealCredential } from "./credential-protection";
import type { UserDataScope } from "./user-scope";

export const DEFAULT_TRADE_AI_BASE = "https://openrouter.ai/api/v1";
export const DEFAULT_TRADE_AI_MODEL = "openai/gpt-5.6-luna-pro";

type IntegrationRow = {
  ibkr_live_flex_token: string | null;
  ibkr_live_flex_query_id: string | null;
  ibkr_paper_flex_token: string | null;
  ibkr_paper_flex_query_id: string | null;
  ibkr_flex_timezone: string | null;
  gateway_sync_enabled: number | null;
  gateway_account_mode: AccountMode | null;
  trade_ai_provider: string | null;
  trade_ai_api_base: string | null;
  trade_ai_api_key: string | null;
  trade_ai_model: string | null;
};

export type ResolvedIbkrCredentials = {
  token?: string;
  queryId?: string;
  timezone: string;
  source: "settings" | "environment" | "none";
};

export type ResolvedTradeAiConfig = {
  apiKey?: string;
  apiBase: string;
  model: string;
  provider: string;
  source: "settings" | "environment" | "none";
};

function value(input: string | null | undefined) {
  const normalized = input?.trim();
  return normalized || undefined;
}

export function maskCredential(input: string | null | undefined) {
  const normalized = value(input);
  if (!normalized) return null;
  if (normalized.length <= 8) return `${normalized.slice(0, 2)}••••`;
  return `${normalized.slice(0, 4)}••••${normalized.slice(-4)}`;
}

async function integrationRow(scope: UserDataScope) {
  return getD1().prepare(`SELECT
    ibkr_live_flex_token, ibkr_live_flex_query_id,
    ibkr_paper_flex_token, ibkr_paper_flex_query_id,
    ibkr_flex_timezone, gateway_sync_enabled, gateway_account_mode, trade_ai_provider, trade_ai_api_base,
    trade_ai_api_key, trade_ai_model
    FROM trading_integrations WHERE id=?`).bind(scope.settingsId).first<IntegrationRow>();
}

export async function migrateLegacyIntegrationCredentials(scope: UserDataScope): Promise<boolean> {
  const encryptionKey = value(env.TRADING_CREDENTIALS_ENCRYPTION_KEY);
  if (!encryptionKey) return false;
  const row = await integrationRow(scope);
  if (!row) return false;
  const fields = [
    ["ibkr_live_flex_token", row.ibkr_live_flex_token],
    ["ibkr_live_flex_query_id", row.ibkr_live_flex_query_id],
    ["ibkr_paper_flex_token", row.ibkr_paper_flex_token],
    ["ibkr_paper_flex_query_id", row.ibkr_paper_flex_query_id],
    ["trade_ai_api_key", row.trade_ai_api_key],
  ] as const;
  const legacy = fields.filter(([, credential]) => Boolean(value(credential)) && !isProtectedCredential(credential));
  if (!legacy.length) return false;
  const assignments: string[] = [];
  const bindings: string[] = [];
  for (const [column, credential] of legacy) {
    assignments.push(`${column}=?`);
    bindings.push(await protectCredential(String(credential), encryptionKey));
  }
  await getD1().prepare(`UPDATE trading_integrations SET ${assignments.join(",")},updated_at=? WHERE id=?`)
    .bind(...bindings, new Date().toISOString(), scope.settingsId).run();
  return true;
}

export async function resolveIbkrCredentials(accountMode: AccountMode, scope: UserDataScope): Promise<ResolvedIbkrCredentials> {
  const row = await integrationRow(scope);
  const encryptionKey = value(env.TRADING_CREDENTIALS_ENCRYPTION_KEY);
  const rowToken = await revealCredential(accountMode === "paper" ? row?.ibkr_paper_flex_token : row?.ibkr_live_flex_token, encryptionKey);
  const rowQueryId = await revealCredential(accountMode === "paper" ? row?.ibkr_paper_flex_query_id : row?.ibkr_live_flex_query_id, encryptionKey);
  const envToken = scope.legacy ? value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_TOKEN : env.IBKR_FLEX_TOKEN) : undefined;
  const envQueryId = scope.legacy ? value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_QUERY_ID : env.IBKR_FLEX_QUERY_ID) : undefined;
  const timezone = value(row?.ibkr_flex_timezone)
    || value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_TIMEZONE : env.IBKR_FLEX_TIMEZONE)
    || value(env.IBKR_FLEX_TIMEZONE)
    || "America/New_York";
  const token = envToken || rowToken;
  const queryId = envQueryId || rowQueryId;
  return {
    token,
    queryId,
    timezone,
    source: envToken || envQueryId ? "environment" : rowToken || rowQueryId ? "settings" : "none",
  };
}

export async function resolveTradeAiConfig(scope: UserDataScope): Promise<ResolvedTradeAiConfig> {
  const row = await integrationRow(scope);
  const rowKey = await revealCredential(row?.trade_ai_api_key, value(env.TRADING_CREDENTIALS_ENCRYPTION_KEY));
  const openRouterKey = scope.legacy ? value(env.OPENROUTER_API_KEY) : undefined;
  const zenKey = scope.legacy ? value(env.OPENCODE_ZEN_API_KEY) : undefined;
  const apiKey = openRouterKey || zenKey || rowKey;
  const environmentProvider = openRouterKey ? "OpenRouter" : zenKey ? "OpenCode Zen" : "OpenRouter";
  return {
    apiKey,
    apiBase: value(row?.trade_ai_api_base) || value(env.TRADE_AI_API_BASE)
      || (openRouterKey ? DEFAULT_TRADE_AI_BASE : zenKey ? "https://opencode.ai/zen/v1" : DEFAULT_TRADE_AI_BASE),
    model: value(row?.trade_ai_model) || value(env.OPENROUTER_MODEL) || value(env.OPENCODE_ZEN_MODEL) || DEFAULT_TRADE_AI_MODEL,
    provider: value(row?.trade_ai_provider) || environmentProvider,
    source: openRouterKey || zenKey ? "environment" : rowKey ? "settings" : "none",
  };
}

export function chatCompletionsUrl(apiBase: string) {
  const normalized = apiBase.trim().replace(/\/+$/, "");
  return normalized.endsWith("/chat/completions") ? normalized : `${normalized}/chat/completions`;
}

export async function sanitizedIntegrationSettings(scope: UserDataScope) {
  const row = await integrationRow(scope);
  const [live, paper, ai] = await Promise.all([
    resolveIbkrCredentials("live", scope),
    resolveIbkrCredentials("paper", scope),
    resolveTradeAiConfig(scope),
  ]);
  return {
    ibkr: {
      timezone: value(row?.ibkr_flex_timezone) || live.timezone,
      gateway: {
        enabled: Boolean(row?.gateway_sync_enabled),
        accountMode: row?.gateway_account_mode === "paper" ? "paper" : "live",
      },
      live: {
        configured: Boolean(live.token && live.queryId),
        tokenMasked: maskCredential(live.token),
        queryIdMasked: maskCredential(live.queryId),
        source: live.source,
      },
      paper: {
        configured: Boolean(paper.token && paper.queryId),
        tokenMasked: maskCredential(paper.token),
        queryIdMasked: maskCredential(paper.queryId),
        source: paper.source,
      },
    },
    ai: {
      configured: Boolean(ai.apiKey && ai.model),
      provider: ai.provider,
      apiBase: ai.apiBase,
      model: ai.model,
      apiKeyMasked: maskCredential(ai.apiKey),
      source: ai.source,
    },
    security: {
      encryptedStorageAvailable: Boolean(value(env.TRADING_CREDENTIALS_ENCRYPTION_KEY)),
      legacyPlaintextStored: [
        row?.ibkr_live_flex_token, row?.ibkr_live_flex_query_id, row?.ibkr_paper_flex_token,
        row?.ibkr_paper_flex_query_id, row?.trade_ai_api_key,
      ].some((credential) => Boolean(value(credential)) && !isProtectedCredential(credential)),
    },
  };
}

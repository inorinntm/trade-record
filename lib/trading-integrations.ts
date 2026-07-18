import { env } from "cloudflare:workers";
import { getD1 } from "../db";
import type { AccountMode } from "./types";

export const DEFAULT_TRADE_AI_BASE = "https://openrouter.ai/api/v1";
export const DEFAULT_TRADE_AI_MODEL = "openai/gpt-5.6-luna-pro";

type IntegrationRow = {
  ibkr_live_flex_token: string | null;
  ibkr_live_flex_query_id: string | null;
  ibkr_paper_flex_token: string | null;
  ibkr_paper_flex_query_id: string | null;
  ibkr_flex_timezone: string | null;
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

async function integrationRow() {
  return getD1().prepare(`SELECT
    ibkr_live_flex_token, ibkr_live_flex_query_id,
    ibkr_paper_flex_token, ibkr_paper_flex_query_id,
    ibkr_flex_timezone, trade_ai_provider, trade_ai_api_base,
    trade_ai_api_key, trade_ai_model
    FROM trading_integrations WHERE id='default'`).first<IntegrationRow>();
}

export async function resolveIbkrCredentials(accountMode: AccountMode): Promise<ResolvedIbkrCredentials> {
  const row = await integrationRow();
  const rowToken = value(accountMode === "paper" ? row?.ibkr_paper_flex_token : row?.ibkr_live_flex_token);
  const rowQueryId = value(accountMode === "paper" ? row?.ibkr_paper_flex_query_id : row?.ibkr_live_flex_query_id);
  const envToken = value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_TOKEN : env.IBKR_FLEX_TOKEN);
  const envQueryId = value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_QUERY_ID : env.IBKR_FLEX_QUERY_ID);
  const timezone = value(row?.ibkr_flex_timezone)
    || value(accountMode === "paper" ? env.IBKR_PAPER_FLEX_TIMEZONE : env.IBKR_FLEX_TIMEZONE)
    || value(env.IBKR_FLEX_TIMEZONE)
    || "America/New_York";
  const token = rowToken || envToken;
  const queryId = rowQueryId || envQueryId;
  return {
    token,
    queryId,
    timezone,
    source: rowToken || rowQueryId ? "settings" : token || queryId ? "environment" : "none",
  };
}

export async function resolveTradeAiConfig(): Promise<ResolvedTradeAiConfig> {
  const row = await integrationRow();
  const rowKey = value(row?.trade_ai_api_key);
  const openRouterKey = value(env.OPENROUTER_API_KEY);
  const zenKey = value(env.OPENCODE_ZEN_API_KEY);
  const apiKey = rowKey || openRouterKey || zenKey;
  const environmentProvider = openRouterKey ? "OpenRouter" : zenKey ? "OpenCode Zen" : "OpenRouter";
  return {
    apiKey,
    apiBase: value(row?.trade_ai_api_base) || value(env.TRADE_AI_API_BASE)
      || (openRouterKey ? DEFAULT_TRADE_AI_BASE : zenKey ? "https://opencode.ai/zen/v1" : DEFAULT_TRADE_AI_BASE),
    model: value(row?.trade_ai_model) || value(env.OPENROUTER_MODEL) || value(env.OPENCODE_ZEN_MODEL) || DEFAULT_TRADE_AI_MODEL,
    provider: value(row?.trade_ai_provider) || environmentProvider,
    source: rowKey ? "settings" : apiKey ? "environment" : "none",
  };
}

export function chatCompletionsUrl(apiBase: string) {
  const normalized = apiBase.trim().replace(/\/+$/, "");
  return normalized.endsWith("/chat/completions") ? normalized : `${normalized}/chat/completions`;
}

export async function sanitizedIntegrationSettings() {
  const row = await integrationRow();
  const [live, paper, ai] = await Promise.all([
    resolveIbkrCredentials("live"),
    resolveIbkrCredentials("paper"),
    resolveTradeAiConfig(),
  ]);
  return {
    ibkr: {
      timezone: value(row?.ibkr_flex_timezone) || live.timezone,
      live: {
        configured: Boolean(live.token && live.queryId),
        tokenMasked: maskCredential(value(row?.ibkr_live_flex_token) || live.token),
        queryIdMasked: maskCredential(value(row?.ibkr_live_flex_query_id) || live.queryId),
        source: live.source,
      },
      paper: {
        configured: Boolean(paper.token && paper.queryId),
        tokenMasked: maskCredential(value(row?.ibkr_paper_flex_token) || paper.token),
        queryIdMasked: maskCredential(value(row?.ibkr_paper_flex_query_id) || paper.queryId),
        source: paper.source,
      },
    },
    ai: {
      configured: Boolean(ai.apiKey && ai.model),
      provider: ai.provider,
      apiBase: ai.apiBase,
      model: ai.model,
      apiKeyMasked: maskCredential(value(row?.trade_ai_api_key) || ai.apiKey),
      source: ai.source,
    },
  };
}

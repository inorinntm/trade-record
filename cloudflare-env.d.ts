declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    FILES: R2Bucket;
    ASSETS: Fetcher;
    IBKR_FLEX_TOKEN?: string;
    TRADING_CREDENTIALS_ENCRYPTION_KEY?: string;
    IBKR_FLEX_QUERY_ID?: string;
    IBKR_FLEX_TIMEZONE?: string;
    IBKR_PAPER_FLEX_TOKEN?: string;
    IBKR_PAPER_FLEX_QUERY_ID?: string;
    IBKR_PAPER_FLEX_TIMEZONE?: string;
    IBKR_LIVE_SYNC_SECRET?: string;
    OPENCODE_ZEN_API_KEY?: string;
    OPENCODE_ZEN_MODEL?: string;
    OPENROUTER_API_KEY?: string;
    OPENROUTER_MODEL?: string;
    TRADE_AI_API_BASE?: string;
    RESEARCH_AI_AUTO_DAILY_LIMIT?: string;
    MASSIVE_API_KEY?: string;
    SEC_USER_AGENT?: string;
    APP_OWNER_EMAIL?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    AUTH_SESSION_SECRET?: string;
    RESEARCH_SYNC_SECRET?: string;
    RESEARCH_AUTO_SYNC?: string;
    RESEARCH_SYNC_INTERVAL_SECONDS?: string;
  }
}

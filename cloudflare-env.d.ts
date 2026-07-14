declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    FILES: R2Bucket;
    ASSETS: Fetcher;
    IBKR_FLEX_TOKEN?: string;
    IBKR_FLEX_QUERY_ID?: string;
    IBKR_FLEX_TIMEZONE?: string;
    IBKR_PAPER_FLEX_TOKEN?: string;
    IBKR_PAPER_FLEX_QUERY_ID?: string;
    IBKR_PAPER_FLEX_TIMEZONE?: string;
    OPENROUTER_API_KEY?: string;
    OPENROUTER_MODEL?: string;
    MASSIVE_API_KEY?: string;
    SEC_USER_AGENT?: string;
    RESEARCH_SYNC_SECRET?: string;
    RESEARCH_AUTO_SYNC?: string;
    RESEARCH_SYNC_INTERVAL_SECONDS?: string;
  }
}

import { getD1 } from ".";

const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS app_users (id TEXT PRIMARY KEY NOT NULL, provider_subject TEXT NOT NULL UNIQUE, email TEXT NOT NULL, display_name TEXT NOT NULL, avatar_url TEXT, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY NOT NULL, base_currency TEXT NOT NULL DEFAULT 'HKD', timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo', initial_cash_hkd TEXT NOT NULL, default_fx_rate TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trading_integrations (id TEXT PRIMARY KEY NOT NULL, ibkr_live_flex_token TEXT, ibkr_live_flex_query_id TEXT, ibkr_paper_flex_token TEXT, ibkr_paper_flex_query_id TEXT, ibkr_flex_timezone TEXT NOT NULL DEFAULT 'America/New_York', gateway_sync_enabled INTEGER NOT NULL DEFAULT 0, gateway_account_mode TEXT NOT NULL DEFAULT 'live', trade_ai_provider TEXT NOT NULL DEFAULT 'OpenRouter', trade_ai_api_base TEXT NOT NULL DEFAULT 'https://openrouter.ai/api/v1', trade_ai_api_key TEXT, trade_ai_model TEXT NOT NULL DEFAULT 'openai/gpt-5.6-luna-pro', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trades (id TEXT PRIMARY KEY NOT NULL, account_mode TEXT NOT NULL DEFAULT 'live', broker_account_id TEXT NOT NULL DEFAULT '', ticker TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', strategy TEXT NOT NULL, direction TEXT NOT NULL, status TEXT NOT NULL, setup TEXT NOT NULL DEFAULT '', thesis TEXT NOT NULL DEFAULT '', catalyst TEXT NOT NULL DEFAULT '', holding_period TEXT NOT NULL DEFAULT '', planned_entry TEXT, initial_stop TEXT, current_stop TEXT, target_1 TEXT, target_2 TEXT, account_equity_hkd TEXT NOT NULL, risk_percent TEXT NOT NULL, position_cap_hkd TEXT NOT NULL, fx_rate TEXT NOT NULL, invalidation TEXT NOT NULL DEFAULT '', exit_rules TEXT NOT NULL DEFAULT '', pre_trade_emotion TEXT NOT NULL DEFAULT '平静', confidence INTEGER NOT NULL DEFAULT 3, notes TEXT NOT NULL DEFAULT '', thesis_intact INTEGER NOT NULL DEFAULT 1, opened_at TEXT, closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY NOT NULL, account_mode TEXT NOT NULL DEFAULT 'live', broker_account_id TEXT NOT NULL DEFAULT '', trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE, side TEXT NOT NULL, order_type TEXT NOT NULL DEFAULT 'LMT', tif TEXT NOT NULL DEFAULT 'DAY', planned_price TEXT, final_limit_price TEXT, status TEXT NOT NULL DEFAULT 'filled', submitted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS executions (id TEXT PRIMARY KEY NOT NULL, account_mode TEXT NOT NULL DEFAULT 'live', broker_account_id TEXT NOT NULL DEFAULT '', trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, ticker TEXT NOT NULL, executed_at_utc TEXT NOT NULL, executed_at_local TEXT NOT NULL, side TEXT NOT NULL, quantity TEXT NOT NULL, order_type TEXT NOT NULL, tif TEXT NOT NULL, planned_price TEXT, final_limit_price TEXT, bid TEXT, ask TEXT, benchmark_price TEXT, benchmark_source TEXT, benchmark_at TEXT, fill_price TEXT NOT NULL, commission TEXT NOT NULL, exchange TEXT NOT NULL DEFAULT '', fx_rate TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY NOT NULL, trade_id TEXT NOT NULL UNIQUE REFERENCES trades(id) ON DELETE CASCADE, close_date TEXT NOT NULL, exit_reason TEXT NOT NULL, mfe TEXT, mae TEXT, plan_adherence TEXT NOT NULL, setup_quality INTEGER NOT NULL, entry_quality INTEGER NOT NULL, risk_discipline INTEGER NOT NULL, exit_quality INTEGER NOT NULL, emotion_control INTEGER NOT NULL, best_decision TEXT NOT NULL DEFAULT '', biggest_mistake TEXT NOT NULL DEFAULT '', market_reality TEXT NOT NULL DEFAULT '', core_learning TEXT NOT NULL DEFAULT '', rule_change TEXT NOT NULL DEFAULT '', emotion_tag TEXT NOT NULL DEFAULT '平静', mistake_tags TEXT NOT NULL DEFAULT '[]', strength_tags TEXT NOT NULL DEFAULT '[]', rule_violation INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS journals (id TEXT PRIMARY KEY NOT NULL, date TEXT NOT NULL UNIQUE, market_regime TEXT NOT NULL DEFAULT '', spy_qqq_trend TEXT NOT NULL DEFAULT '', volatility TEXT NOT NULL DEFAULT '', trades_summary TEXT NOT NULL DEFAULT '', emotion TEXT NOT NULL DEFAULT '', fomo INTEGER NOT NULL DEFAULT 0, rule_violation INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS price_marks (ticker TEXT PRIMARY KEY NOT NULL, price TEXT NOT NULL, fx_rate TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', marked_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trade_events (id TEXT PRIMARY KEY NOT NULL, trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE, type TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', occurred_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY NOT NULL, trade_id TEXT REFERENCES trades(id) ON DELETE CASCADE, review_id TEXT REFERENCES reviews(id) ON DELETE CASCADE, filename TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, object_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL, imported_executions INTEGER NOT NULL DEFAULT 0, updated_prices INTEGER NOT NULL DEFAULT 0, skipped_duplicates INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS account_snapshots (id TEXT PRIMARY KEY NOT NULL, account_mode TEXT NOT NULL DEFAULT 'live', broker_account_id TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'HKD', net_liquidation TEXT NOT NULL, cash TEXT NOT NULL, stock TEXT NOT NULL, report_date TEXT NOT NULL, synced_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS daily_account_performance (id TEXT PRIMARY KEY NOT NULL, account_mode TEXT NOT NULL DEFAULT 'live', broker_account_id TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'HKD', report_date TEXT NOT NULL, from_date TEXT NOT NULL, to_date TEXT NOT NULL, starting_nav TEXT NOT NULL, ending_nav TEXT NOT NULL, external_flows TEXT NOT NULL DEFAULT '0', daily_pnl TEXT NOT NULL, mtm TEXT NOT NULL DEFAULT '0', realized TEXT NOT NULL DEFAULT '0', change_in_unrealized TEXT NOT NULL DEFAULT '0', commissions TEXT NOT NULL DEFAULT '0', dividends TEXT NOT NULL DEFAULT '0', interest TEXT NOT NULL DEFAULT '0', fees TEXT NOT NULL DEFAULT '0', fx_translation TEXT NOT NULL DEFAULT '0', other TEXT NOT NULL DEFAULT '0', twr TEXT, synced_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS market_bars (id TEXT PRIMARY KEY NOT NULL, ticker TEXT NOT NULL, interval TEXT NOT NULL, bar_time TEXT NOT NULL, open TEXT NOT NULL, high TEXT NOT NULL, low TEXT NOT NULL, close TEXT NOT NULL, vwap TEXT, volume TEXT NOT NULL, source TEXT NOT NULL, fetched_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS trades_ticker_idx ON trades(ticker)`,
  `CREATE INDEX IF NOT EXISTS app_users_email_idx ON app_users(email)`,
  `CREATE INDEX IF NOT EXISTS executions_trade_idx ON executions(trade_id)`,
  `CREATE INDEX IF NOT EXISTS events_trade_idx ON trade_events(trade_id)`,
  `CREATE INDEX IF NOT EXISTS daily_performance_mode_date_idx ON daily_account_performance(account_mode, report_date)`,
];

export async function ensureDatabase() {
  const d1 = getD1();
  await d1.batch(schemaStatements.map((sql) => d1.prepare(sql)));
  const migrations: Array<[string, string, string]> = [
    ["executions", "benchmark_price", "ALTER TABLE executions ADD COLUMN benchmark_price TEXT"],
    ["executions", "benchmark_source", "ALTER TABLE executions ADD COLUMN benchmark_source TEXT"],
    ["executions", "benchmark_at", "ALTER TABLE executions ADD COLUMN benchmark_at TEXT"],
    ["trades", "account_mode", "ALTER TABLE trades ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["orders", "account_mode", "ALTER TABLE orders ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["executions", "account_mode", "ALTER TABLE executions ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["sync_runs", "account_mode", "ALTER TABLE sync_runs ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["account_snapshots", "account_mode", "ALTER TABLE account_snapshots ADD COLUMN account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["trades", "broker_account_id", "ALTER TABLE trades ADD COLUMN broker_account_id TEXT NOT NULL DEFAULT ''"],
    ["orders", "broker_account_id", "ALTER TABLE orders ADD COLUMN broker_account_id TEXT NOT NULL DEFAULT ''"],
    ["executions", "broker_account_id", "ALTER TABLE executions ADD COLUMN broker_account_id TEXT NOT NULL DEFAULT ''"],
    ["account_snapshots", "broker_account_id", "ALTER TABLE account_snapshots ADD COLUMN broker_account_id TEXT NOT NULL DEFAULT ''"],
    ["daily_account_performance", "broker_account_id", "ALTER TABLE daily_account_performance ADD COLUMN broker_account_id TEXT NOT NULL DEFAULT ''"],
    ["trading_integrations", "gateway_sync_enabled", "ALTER TABLE trading_integrations ADD COLUMN gateway_sync_enabled INTEGER NOT NULL DEFAULT 0"],
    ["trading_integrations", "gateway_account_mode", "ALTER TABLE trading_integrations ADD COLUMN gateway_account_mode TEXT NOT NULL DEFAULT 'live'"],
    ["reviews", "emotion_tag", "ALTER TABLE reviews ADD COLUMN emotion_tag TEXT NOT NULL DEFAULT '平静'"],
    ["reviews", "mistake_tags", "ALTER TABLE reviews ADD COLUMN mistake_tags TEXT NOT NULL DEFAULT '[]'"],
    ["reviews", "strength_tags", "ALTER TABLE reviews ADD COLUMN strength_tags TEXT NOT NULL DEFAULT '[]'"],
    ["reviews", "rule_violation", "ALTER TABLE reviews ADD COLUMN rule_violation INTEGER NOT NULL DEFAULT 0"],
    ["reviews", "summary", "ALTER TABLE reviews ADD COLUMN summary TEXT NOT NULL DEFAULT ''"],
  ];
  const columnsByTable = new Map<string, Set<string>>();
  for (const [table] of migrations) {
    if (columnsByTable.has(table)) continue;
    const columns = await d1.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    columnsByTable.set(table, new Set(columns.results.map((column) => column.name)));
  }
  const missingColumns = migrations.filter(([table, column]) => !columnsByTable.get(table)?.has(column));
  if (missingColumns.length) await d1.batch(missingColumns.map(([, , sql]) => d1.prepare(sql)));
  const count = await d1.prepare("SELECT COUNT(*) AS count FROM settings").first<{ count: number }>();
  if ((count?.count ?? 0) > 0) return;

  const now = new Date().toISOString();
  await d1.batch([
    d1.prepare("INSERT INTO settings (id, base_currency, timezone, initial_cash_hkd, default_fx_rate, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind("default", "HKD", "Asia/Tokyo", "0", "7.8", now, now),
    d1.prepare(`INSERT INTO trading_integrations (
      id, ibkr_flex_timezone, trade_ai_provider, trade_ai_api_base,
      trade_ai_model, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind("default", "America/New_York", "OpenRouter", "https://openrouter.ai/api/v1", "openai/gpt-5.6-luna-pro", now, now),
  ]);
}

export async function ensureUserWorkspace(settingsId: string) {
  await ensureDatabase();
  if (settingsId === "default") return;
  const d1 = getD1();
  const now = new Date().toISOString();
  await d1.batch([
    d1.prepare(`INSERT INTO settings (id,base_currency,timezone,initial_cash_hkd,default_fx_rate,created_at,updated_at)
      VALUES (?, 'USD', 'UTC', '0', '1', ?, ?) ON CONFLICT(id) DO NOTHING`).bind(settingsId, now, now),
    d1.prepare(`INSERT INTO trading_integrations (
      id,ibkr_flex_timezone,trade_ai_provider,trade_ai_api_base,trade_ai_model,created_at,updated_at
    ) VALUES (?, 'America/New_York', 'OpenRouter', 'https://openrouter.ai/api/v1', 'openai/gpt-5.6-luna-pro', ?, ?)
      ON CONFLICT(id) DO NOTHING`).bind(settingsId, now, now),
  ]);
}

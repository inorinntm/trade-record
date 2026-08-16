import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
};

export const appUsers = sqliteTable("app_users", {
  id: text("id").primaryKey(),
  providerSubject: text("provider_subject").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: text("created_at").notNull(),
  lastLoginAt: text("last_login_at").notNull(),
}, (table) => [
  index("app_users_email_idx").on(table.email),
]);

export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(),
  baseCurrency: text("base_currency").notNull().default("HKD"),
  timezone: text("timezone").notNull().default("Asia/Tokyo"),
  initialCashHkd: text("initial_cash_hkd").notNull(),
  defaultFxRate: text("default_fx_rate").notNull(),
  ...timestamps,
});

// Connection secrets deliberately live outside `settings`. The public state and
// backup APIs serialize `settings`, so keeping credentials in a separate table
// prevents IBKR and AI tokens from ever reaching the browser by accident.
export const tradingIntegrations = sqliteTable("trading_integrations", {
  id: text("id").primaryKey(),
  ibkrLiveFlexToken: text("ibkr_live_flex_token"),
  ibkrLiveFlexQueryId: text("ibkr_live_flex_query_id"),
  ibkrPaperFlexToken: text("ibkr_paper_flex_token"),
  ibkrPaperFlexQueryId: text("ibkr_paper_flex_query_id"),
  ibkrFlexTimezone: text("ibkr_flex_timezone").notNull().default("America/New_York"),
  gatewaySyncEnabled: integer("gateway_sync_enabled", { mode: "boolean" }).notNull().default(false),
  gatewayAccountMode: text("gateway_account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  tradeAiProvider: text("trade_ai_provider").notNull().default("OpenRouter"),
  tradeAiApiBase: text("trade_ai_api_base").notNull().default("https://openrouter.ai/api/v1"),
  tradeAiApiKey: text("trade_ai_api_key"),
  tradeAiModel: text("trade_ai_model").notNull().default("openai/gpt-5.6-luna-pro"),
  ...timestamps,
});

export const trades = sqliteTable("trades", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  brokerAccountId: text("broker_account_id").notNull().default(""),
  ticker: text("ticker").notNull(),
  name: text("name").notNull().default(""),
  strategy: text("strategy", { enum: ["Unclassified", "Core", "Satellite", "Swing", "Moonshot"] }).notNull(),
  direction: text("direction", { enum: ["Long", "Short"] }).notNull(),
  status: text("status", { enum: ["planned", "open", "closed", "cancelled"] }).notNull(),
  setup: text("setup").notNull().default(""),
  thesis: text("thesis").notNull().default(""),
  catalyst: text("catalyst").notNull().default(""),
  holdingPeriod: text("holding_period").notNull().default(""),
  plannedEntry: text("planned_entry"),
  initialStop: text("initial_stop"),
  currentStop: text("current_stop"),
  target1: text("target_1"),
  target2: text("target_2"),
  accountEquityHkd: text("account_equity_hkd").notNull(),
  riskPercent: text("risk_percent").notNull(),
  positionCapHkd: text("position_cap_hkd").notNull(),
  fxRate: text("fx_rate").notNull(),
  invalidation: text("invalidation").notNull().default(""),
  exitRules: text("exit_rules").notNull().default(""),
  preTradeEmotion: text("pre_trade_emotion").notNull().default("平静"),
  confidence: integer("confidence").notNull().default(3),
  notes: text("notes").notNull().default(""),
  thesisIntact: integer("thesis_intact", { mode: "boolean" }).notNull().default(true),
  openedAt: text("opened_at"),
  closedAt: text("closed_at"),
  ...timestamps,
});

export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  brokerAccountId: text("broker_account_id").notNull().default(""),
  tradeId: text("trade_id").notNull().references(() => trades.id, { onDelete: "cascade" }),
  side: text("side", { enum: ["BUY", "SELL"] }).notNull(),
  orderType: text("order_type").notNull().default("LMT"),
  tif: text("tif").notNull().default("DAY"),
  plannedPrice: text("planned_price"),
  finalLimitPrice: text("final_limit_price"),
  status: text("status").notNull().default("filled"),
  submittedAt: text("submitted_at"),
  ...timestamps,
});

export const executions = sqliteTable("executions", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  brokerAccountId: text("broker_account_id").notNull().default(""),
  tradeId: text("trade_id").notNull().references(() => trades.id, { onDelete: "cascade" }),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  ticker: text("ticker").notNull(),
  executedAtUtc: text("executed_at_utc").notNull(),
  executedAtLocal: text("executed_at_local").notNull(),
  side: text("side", { enum: ["BUY", "SELL"] }).notNull(),
  quantity: text("quantity").notNull(),
  orderType: text("order_type").notNull(),
  tif: text("tif").notNull(),
  plannedPrice: text("planned_price"),
  finalLimitPrice: text("final_limit_price"),
  bid: text("bid"),
  ask: text("ask"),
  benchmarkPrice: text("benchmark_price"),
  benchmarkSource: text("benchmark_source"),
  benchmarkAt: text("benchmark_at"),
  fillPrice: text("fill_price").notNull(),
  commission: text("commission").notNull(),
  exchange: text("exchange").notNull().default(""),
  fxRate: text("fx_rate").notNull(),
  notes: text("notes").notNull().default(""),
  ...timestamps,
});

export const reviews = sqliteTable("reviews", {
  id: text("id").primaryKey(),
  tradeId: text("trade_id").notNull().unique().references(() => trades.id, { onDelete: "cascade" }),
  closeDate: text("close_date").notNull(),
  exitReason: text("exit_reason").notNull(),
  mfe: text("mfe"),
  mae: text("mae"),
  planAdherence: text("plan_adherence", { enum: ["Yes", "Partial", "No"] }).notNull(),
  setupQuality: integer("setup_quality").notNull(),
  entryQuality: integer("entry_quality").notNull(),
  riskDiscipline: integer("risk_discipline").notNull(),
  exitQuality: integer("exit_quality").notNull(),
  emotionControl: integer("emotion_control").notNull(),
  bestDecision: text("best_decision").notNull().default(""),
  biggestMistake: text("biggest_mistake").notNull().default(""),
  marketReality: text("market_reality").notNull().default(""),
  coreLearning: text("core_learning").notNull().default(""),
  ruleChange: text("rule_change").notNull().default(""),
  emotionTag: text("emotion_tag").notNull().default("平静"),
  mistakeTags: text("mistake_tags").notNull().default("[]"),
  strengthTags: text("strength_tags").notNull().default("[]"),
  ruleViolation: integer("rule_violation", { mode: "boolean" }).notNull().default(false),
  summary: text("summary").notNull().default(""),
  ...timestamps,
});

export const journals = sqliteTable("journals", {
  id: text("id").primaryKey(),
  date: text("date").notNull().unique(),
  marketRegime: text("market_regime").notNull().default(""),
  spyQqqTrend: text("spy_qqq_trend").notNull().default(""),
  volatility: text("volatility").notNull().default(""),
  tradesSummary: text("trades_summary").notNull().default(""),
  emotion: text("emotion").notNull().default(""),
  fomo: integer("fomo", { mode: "boolean" }).notNull().default(false),
  ruleViolation: integer("rule_violation", { mode: "boolean" }).notNull().default(false),
  summary: text("summary").notNull().default(""),
  ...timestamps,
});

export const priceMarks = sqliteTable("price_marks", {
  ticker: text("ticker").primaryKey(),
  price: text("price").notNull(),
  fxRate: text("fx_rate").notNull(),
  source: text("source").notNull().default("manual"),
  markedAt: text("marked_at").notNull(),
  ...timestamps,
});

export const tradeEvents = sqliteTable("trade_events", {
  id: text("id").primaryKey(),
  tradeId: text("trade_id").notNull().references(() => trades.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  occurredAt: text("occurred_at").notNull(),
  ...timestamps,
});

export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  tradeId: text("trade_id").references(() => trades.id, { onDelete: "cascade" }),
  reviewId: text("review_id").references(() => reviews.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  objectKey: text("object_key").notNull().unique(),
  ...timestamps,
});

export const syncRuns = sqliteTable("sync_runs", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  provider: text("provider").notNull(),
  status: text("status", { enum: ["running", "success", "failed"] }).notNull(),
  importedExecutions: integer("imported_executions").notNull().default(0),
  updatedPrices: integer("updated_prices").notNull().default(0),
  skippedDuplicates: integer("skipped_duplicates").notNull().default(0),
  message: text("message").notNull().default(""),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  ...timestamps,
});

export const accountSnapshots = sqliteTable("account_snapshots", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  brokerAccountId: text("broker_account_id").notNull().default(""),
  provider: text("provider").notNull(),
  currency: text("currency").notNull().default("HKD"),
  netLiquidation: text("net_liquidation").notNull(),
  cash: text("cash").notNull(),
  stock: text("stock").notNull(),
  reportDate: text("report_date").notNull(),
  syncedAt: text("synced_at").notNull(),
  ...timestamps,
});

export const dailyAccountPerformance = sqliteTable("daily_account_performance", {
  id: text("id").primaryKey(),
  accountMode: text("account_mode", { enum: ["live", "paper"] }).notNull().default("live"),
  brokerAccountId: text("broker_account_id").notNull().default(""),
  provider: text("provider").notNull(),
  currency: text("currency").notNull().default("HKD"),
  reportDate: text("report_date").notNull(),
  fromDate: text("from_date").notNull(),
  toDate: text("to_date").notNull(),
  startingNav: text("starting_nav").notNull(),
  endingNav: text("ending_nav").notNull(),
  externalFlows: text("external_flows").notNull().default("0"),
  dailyPnl: text("daily_pnl").notNull(),
  mtm: text("mtm").notNull().default("0"),
  realized: text("realized").notNull().default("0"),
  changeInUnrealized: text("change_in_unrealized").notNull().default("0"),
  commissions: text("commissions").notNull().default("0"),
  dividends: text("dividends").notNull().default("0"),
  interest: text("interest").notNull().default("0"),
  fees: text("fees").notNull().default("0"),
  fxTranslation: text("fx_translation").notNull().default("0"),
  other: text("other").notNull().default("0"),
  twr: text("twr"),
  syncedAt: text("synced_at").notNull(),
  ...timestamps,
}, (table) => [index("daily_performance_mode_date_idx").on(table.accountMode, table.reportDate)]);

export const marketBars = sqliteTable("market_bars", {
  id: text("id").primaryKey(),
  ticker: text("ticker").notNull(),
  interval: text("interval").notNull(),
  barTime: text("bar_time").notNull(),
  open: text("open").notNull(),
  high: text("high").notNull(),
  low: text("low").notNull(),
  close: text("close").notNull(),
  vwap: text("vwap"),
  volume: text("volume").notNull(),
  source: text("source").notNull(),
  fetchedAt: text("fetched_at").notNull(),
  ...timestamps,
});

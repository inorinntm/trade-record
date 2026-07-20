import { getD1 } from ".";
import { normalizeResearchInbox } from "../lib/research/monitoring";

// Research tables are deliberately isolated from the trading schema. This keeps
// research ingestion and soft-delete behavior from affecting executions or PnL.
const researchSchemaStatements = [
  `CREATE TABLE IF NOT EXISTS research_companies (
    id TEXT PRIMARY KEY NOT NULL, ticker TEXT NOT NULL UNIQUE, company_name TEXT NOT NULL,
    legal_name TEXT, exchange TEXT, country TEXT, sector TEXT, industry TEXT, description TEXT,
    website TEXT, investor_relations_url TEXT, cik TEXT UNIQUE, research_status TEXT NOT NULL DEFAULT 'WATCHING',
    current_thesis TEXT, tags TEXT NOT NULL DEFAULT '[]', thesis_last_updated_at TEXT,
    last_reviewed_at TEXT, next_review_date TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_company_external_ids (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    namespace TEXT NOT NULL, value TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
    UNIQUE(namespace, value), UNIQUE(company_id, namespace)
  )`,
  `CREATE TABLE IF NOT EXISTS research_sources (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL UNIQUE, domain TEXT, source_type TEXT NOT NULL,
    credibility_level TEXT NOT NULL, default_reliability_score INTEGER NOT NULL DEFAULT 50, notes TEXT,
    is_active INTEGER NOT NULL DEFAULT 1, last_health_check_at TEXT, last_failure_at TEXT,
    failed_link_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_feed_subscriptions (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES research_sources(id) ON DELETE RESTRICT, connector_type TEXT NOT NULL,
    feed_url TEXT NOT NULL, external_company_id TEXT, cursor TEXT, etag TEXT, last_modified TEXT,
    poll_interval_minutes INTEGER NOT NULL DEFAULT 15, is_enabled INTEGER NOT NULL DEFAULT 1,
    last_polled_at TEXT, last_successful_at TEXT, next_poll_at TEXT, consecutive_failures INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
    UNIQUE(company_id, connector_type, feed_url)
  )`,
  `CREATE TABLE IF NOT EXISTS research_fetch_runs (
    id TEXT PRIMARY KEY NOT NULL, subscription_id TEXT REFERENCES research_feed_subscriptions(id) ON DELETE SET NULL,
    company_id TEXT REFERENCES research_companies(id) ON DELETE SET NULL, provider TEXT NOT NULL, status TEXT NOT NULL,
    discovered_count INTEGER NOT NULL DEFAULT 0, imported_count INTEGER NOT NULL DEFAULT 0,
    duplicate_count INTEGER NOT NULL DEFAULT 0, failed_count INTEGER NOT NULL DEFAULT 0,
    cursor_before TEXT, cursor_after TEXT, error_message TEXT, started_at TEXT NOT NULL, completed_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_documents (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE RESTRICT,
    source_id TEXT NOT NULL REFERENCES research_sources(id) ON DELETE RESTRICT,
    feed_subscription_id TEXT REFERENCES research_feed_subscriptions(id) ON DELETE SET NULL,
    title TEXT NOT NULL, url TEXT, canonical_url TEXT, author TEXT, published_at TEXT, event_at TEXT, event_end_at TEXT,
    activity_kind TEXT NOT NULL DEFAULT 'OTHER', date_confidence TEXT NOT NULL DEFAULT 'UNKNOWN', imported_at TEXT NOT NULL,
    fetched_at TEXT, raw_text TEXT NOT NULL, summary TEXT, document_type TEXT NOT NULL,
    source_level_snapshot TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'en', content_hash TEXT NOT NULL,
    external_id TEXT, accession_number TEXT UNIQUE,
    original_source_document_id TEXT REFERENCES research_documents(id) ON DELETE SET NULL, duplicate_group_id TEXT,
    processing_status TEXT NOT NULL DEFAULT 'UNPROCESSED', review_status TEXT NOT NULL DEFAULT 'PENDING',
    is_primary_source INTEGER NOT NULL DEFAULT 0, raw_object_key TEXT, preview_image_url TEXT, transcript_url TEXT,
    download_url TEXT, access_mode TEXT NOT NULL DEFAULT 'FULL_TEXT', mime_type TEXT, size_bytes INTEGER,
    etag TEXT, last_modified TEXT, tags TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    deleted_at TEXT, UNIQUE(source_id, external_id)
  )`,
  `CREATE TABLE IF NOT EXISTS research_document_chunks (
    id TEXT PRIMARY KEY NOT NULL, document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL, content TEXT NOT NULL, content_hash TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(document_id, chunk_index)
  )`,
  `CREATE TABLE IF NOT EXISTS research_claims (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE RESTRICT,
    document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE RESTRICT,
    canonical_claim_id TEXT REFERENCES research_claims(id) ON DELETE SET NULL, claim_text TEXT NOT NULL,
    normalized_claim_text TEXT NOT NULL, claim_type TEXT NOT NULL, topic TEXT, confidence INTEGER NOT NULL DEFAULT 0,
    materiality TEXT NOT NULL DEFAULT 'MEDIUM', verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
    review_status TEXT NOT NULL DEFAULT 'PENDING', evidence_quote TEXT, evidence_location TEXT, effective_date TEXT,
    expires_at TEXT, first_observed_at TEXT NOT NULL, last_observed_at TEXT NOT NULL, user_notes TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_claim_sources (
    id TEXT PRIMARY KEY NOT NULL, claim_id TEXT NOT NULL REFERENCES research_claims(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE RESTRICT, source_role TEXT NOT NULL,
    is_independent_source INTEGER NOT NULL DEFAULT 0, is_original_source INTEGER NOT NULL DEFAULT 0,
    discovered_at TEXT NOT NULL, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
    UNIQUE(claim_id, document_id)
  )`,
  `CREATE TABLE IF NOT EXISTS research_claim_relations (
    id TEXT PRIMARY KEY NOT NULL, source_claim_id TEXT NOT NULL REFERENCES research_claims(id) ON DELETE CASCADE,
    target_claim_id TEXT NOT NULL REFERENCES research_claims(id) ON DELETE CASCADE, relation_type TEXT NOT NULL,
    explanation TEXT, confidence INTEGER NOT NULL DEFAULT 0, review_status TEXT NOT NULL DEFAULT 'PENDING',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
    UNIQUE(source_claim_id, target_claim_id, relation_type)
  )`,
  `CREATE TABLE IF NOT EXISTS research_scenarios (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    scenario_type TEXT NOT NULL, title TEXT NOT NULL, thesis TEXT NOT NULL, probability INTEGER NOT NULL,
    assumptions TEXT NOT NULL DEFAULT '[]', information_triggers TEXT NOT NULL DEFAULT '[]',
    invalidation_conditions TEXT NOT NULL DEFAULT '[]', expected_developments TEXT NOT NULL DEFAULT '[]',
    time_horizon TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE', last_reviewed_at TEXT, next_review_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, UNIQUE(company_id, scenario_type)
  )`,
  `CREATE TABLE IF NOT EXISTS research_scenario_evidence (
    id TEXT PRIMARY KEY NOT NULL, scenario_id TEXT NOT NULL REFERENCES research_scenarios(id) ON DELETE CASCADE,
    claim_id TEXT NOT NULL REFERENCES research_claims(id) ON DELETE CASCADE, impact TEXT NOT NULL,
    explanation TEXT NOT NULL, review_status TEXT NOT NULL DEFAULT 'PENDING', is_ai_suggestion INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, UNIQUE(scenario_id, claim_id)
  )`,
  `CREATE TABLE IF NOT EXISTS research_catalysts (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL, catalyst_type TEXT NOT NULL, expected_date TEXT, actual_date TEXT,
    importance TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'UNKNOWN',
    related_document_id TEXT REFERENCES research_documents(id) ON DELETE SET NULL,
    related_scenario_id TEXT REFERENCES research_scenarios(id) ON DELETE SET NULL,
    expected_outcome TEXT, outcome_summary TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_risks (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, likelihood TEXT NOT NULL,
    severity TEXT NOT NULL, trend TEXT NOT NULL DEFAULT 'UNKNOWN', status TEXT NOT NULL DEFAULT 'ACTIVE',
    supporting_claim_id TEXT REFERENCES research_claims(id) ON DELETE SET NULL, last_reviewed_at TEXT,
    next_review_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_review_tasks (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    document_id TEXT REFERENCES research_documents(id) ON DELETE CASCADE,
    claim_id TEXT REFERENCES research_claims(id) ON DELETE CASCADE,
    claim_relation_id TEXT REFERENCES research_claim_relations(id) ON DELETE CASCADE,
    scenario_id TEXT REFERENCES research_scenarios(id) ON DELETE CASCADE,
    scenario_evidence_id TEXT REFERENCES research_scenario_evidence(id) ON DELETE CASCADE,
    catalyst_id TEXT REFERENCES research_catalysts(id) ON DELETE CASCADE,
    risk_id TEXT REFERENCES research_risks(id) ON DELETE CASCADE, task_type TEXT NOT NULL, title TEXT NOT NULL,
    suggestion TEXT, evidence_snapshot TEXT, source_level_snapshot TEXT, materiality TEXT,
    priority TEXT NOT NULL, priority_score INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING',
    due_at TEXT, snoozed_until TEXT, resolved_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_monitoring_checkpoints (
    company_id TEXT PRIMARY KEY NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    baseline_at TEXT NOT NULL, last_opened_at TEXT, last_reviewed_at TEXT, last_auto_sync_at TEXT,
    monitoring_status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_inbox_items (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, summary TEXT, reason TEXT NOT NULL,
    event_at TEXT NOT NULL, document_id TEXT REFERENCES research_documents(id) ON DELETE CASCADE,
    claim_id TEXT REFERENCES research_claims(id) ON DELETE CASCADE,
    claim_relation_id TEXT REFERENCES research_claim_relations(id) ON DELETE CASCADE,
    catalyst_id TEXT REFERENCES research_catalysts(id) ON DELETE CASCADE,
    risk_id TEXT REFERENCES research_risks(id) ON DELETE CASCADE, dedupe_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'UNREAD', requires_action INTEGER NOT NULL DEFAULT 0,
    snoozed_until TEXT, read_at TEXT, acknowledged_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_audit_logs (
    id TEXT PRIMARY KEY NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL,
    old_value TEXT, new_value TEXT, actor_type TEXT NOT NULL, actor_label TEXT, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_ai_processing_records (
    id TEXT PRIMARY KEY NOT NULL, document_id TEXT REFERENCES research_documents(id) ON DELETE SET NULL,
    task_type TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, model_version TEXT,
    prompt_version TEXT NOT NULL, input_hash TEXT NOT NULL, raw_output TEXT, parsed_output TEXT,
    status TEXT NOT NULL, error_message TEXT, generated_at TEXT, reviewed_at TEXT,
    reviewed_by_user INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS research_notes (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    document_id TEXT REFERENCES research_documents(id) ON DELETE CASCADE,
    claim_id TEXT REFERENCES research_claims(id) ON DELETE CASCADE,
    scenario_id TEXT REFERENCES research_scenarios(id) ON DELETE CASCADE,
    catalyst_id TEXT REFERENCES research_catalysts(id) ON DELETE CASCADE,
    risk_id TEXT REFERENCES research_risks(id) ON DELETE CASCADE, content TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS research_document_engagements (
    id TEXT PRIMARY KEY NOT NULL, document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE CASCADE,
    is_favorite INTEGER NOT NULL DEFAULT 0, is_liked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(document_id)
  )`,
  `CREATE TABLE IF NOT EXISTS research_document_translations (
    id TEXT PRIMARY KEY NOT NULL, document_id TEXT NOT NULL REFERENCES research_documents(id) ON DELETE CASCADE,
    target_language TEXT NOT NULL, translated_title TEXT NOT NULL, translated_summary TEXT,
    translated_key_points TEXT, translated_claims TEXT, translated_text TEXT,
    provider TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(document_id, target_language)
  )`,
  `CREATE TABLE IF NOT EXISTS research_financial_snapshots (
    id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL REFERENCES research_companies(id) ON DELETE CASCADE,
    provider TEXT NOT NULL, period_type TEXT NOT NULL, source_url TEXT NOT NULL, currency TEXT NOT NULL,
    payload TEXT NOT NULL, data_hash TEXT NOT NULL, ai_analysis TEXT, ai_input_hash TEXT, error_message TEXT,
    fetched_at TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(company_id, provider, period_type)
  )`,
  `CREATE INDEX IF NOT EXISTS research_companies_status_review_idx ON research_companies(research_status, next_review_date)`,
  `CREATE INDEX IF NOT EXISTS research_sources_level_active_idx ON research_sources(credibility_level, is_active)`,
  `CREATE INDEX IF NOT EXISTS research_feed_subscriptions_due_idx ON research_feed_subscriptions(is_enabled, next_poll_at)`,
  `CREATE INDEX IF NOT EXISTS research_fetch_runs_subscription_started_idx ON research_fetch_runs(subscription_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS research_fetch_runs_status_started_idx ON research_fetch_runs(status, started_at)`,
  `CREATE INDEX IF NOT EXISTS research_documents_company_published_idx ON research_documents(company_id, published_at)`,
  `CREATE INDEX IF NOT EXISTS research_documents_hash_idx ON research_documents(content_hash)`,
  `CREATE INDEX IF NOT EXISTS research_documents_duplicate_group_idx ON research_documents(duplicate_group_id)`,
  `CREATE INDEX IF NOT EXISTS research_documents_status_idx ON research_documents(processing_status, review_status)`,
  `CREATE INDEX IF NOT EXISTS research_document_chunks_hash_idx ON research_document_chunks(content_hash)`,
  `CREATE INDEX IF NOT EXISTS research_claims_company_materiality_idx ON research_claims(company_id, materiality, last_observed_at)`,
  `CREATE INDEX IF NOT EXISTS research_claims_document_idx ON research_claims(document_id)`,
  `CREATE INDEX IF NOT EXISTS research_claims_canonical_idx ON research_claims(canonical_claim_id)`,
  `CREATE INDEX IF NOT EXISTS research_claims_normalized_idx ON research_claims(normalized_claim_text)`,
  `CREATE INDEX IF NOT EXISTS research_claim_sources_claim_counts_idx ON research_claim_sources(claim_id, is_independent_source, is_original_source)`,
  `CREATE INDEX IF NOT EXISTS research_claim_relations_target_idx ON research_claim_relations(target_claim_id, relation_type, review_status)`,
  `CREATE INDEX IF NOT EXISTS research_scenarios_review_idx ON research_scenarios(company_id, status, next_review_at)`,
  `CREATE INDEX IF NOT EXISTS research_catalysts_company_status_date_idx ON research_catalysts(company_id, status, expected_date)`,
  `CREATE INDEX IF NOT EXISTS research_risks_company_status_severity_idx ON research_risks(company_id, status, severity)`,
  `CREATE INDEX IF NOT EXISTS research_review_tasks_queue_idx ON research_review_tasks(status, priority_score DESC, created_at)`,
  `CREATE INDEX IF NOT EXISTS research_review_tasks_company_idx ON research_review_tasks(company_id, status, due_at)`,
  `CREATE INDEX IF NOT EXISTS research_monitoring_status_sync_idx ON research_monitoring_checkpoints(monitoring_status, last_auto_sync_at)`,
  `CREATE INDEX IF NOT EXISTS research_inbox_status_severity_event_idx ON research_inbox_items(status, severity, event_at)`,
  `CREATE INDEX IF NOT EXISTS research_inbox_company_status_event_idx ON research_inbox_items(company_id, status, event_at)`,
  `CREATE INDEX IF NOT EXISTS research_audit_logs_entity_idx ON research_audit_logs(entity_type, entity_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS research_audit_logs_created_idx ON research_audit_logs(created_at)`,
  `CREATE INDEX IF NOT EXISTS research_ai_processing_document_task_idx ON research_ai_processing_records(document_id, task_type, created_at)`,
  `CREATE INDEX IF NOT EXISTS research_ai_processing_status_idx ON research_ai_processing_records(status, created_at)`,
  `CREATE INDEX IF NOT EXISTS research_ai_processing_input_hash_idx ON research_ai_processing_records(input_hash)`,
  `CREATE INDEX IF NOT EXISTS research_notes_company_created_idx ON research_notes(company_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS research_document_translations_document_idx ON research_document_translations(document_id)`,
  `CREATE INDEX IF NOT EXISTS research_financial_snapshots_expiry_idx ON research_financial_snapshots(expires_at)`,
] as const;

let initialization: Promise<void> | null = null;

async function initializeResearchDatabase() {
  const d1 = getD1();
  await d1.batch(researchSchemaStatements.map((statement) => d1.prepare(statement)));
  const columns = await d1.prepare("PRAGMA table_info(research_documents)").all<{ name: string }>();
  const existing = new Set(columns.results.map((column) => column.name));
  const additions = [
    ["event_at", "TEXT"],
    ["event_end_at", "TEXT"],
    ["activity_kind", "TEXT NOT NULL DEFAULT 'OTHER'"],
    ["date_confidence", "TEXT NOT NULL DEFAULT 'UNKNOWN'"],
    ["preview_image_url", "TEXT"],
    ["transcript_url", "TEXT"],
    ["download_url", "TEXT"],
    ["access_mode", "TEXT NOT NULL DEFAULT 'FULL_TEXT'"],
  ] as const;
  for (const [name, definition] of additions) {
    if (!existing.has(name)) await d1.prepare(`ALTER TABLE research_documents ADD COLUMN ${name} ${definition}`).run();
  }
  const translationColumns = await d1.prepare("PRAGMA table_info(research_document_translations)").all<{ name: string }>();
  const existingTranslationColumns = new Set(translationColumns.results.map((column) => column.name));
  for (const [name, definition] of [["translated_key_points", "TEXT"], ["translated_claims", "TEXT"]] as const) {
    if (!existingTranslationColumns.has(name)) await d1.prepare(`ALTER TABLE research_document_translations ADD COLUMN ${name} ${definition}`).run();
  }
  const inboxColumns = await d1.prepare("PRAGMA table_info(research_inbox_items)").all<{ name: string }>();
  if (!inboxColumns.results.some((column) => column.name === "snoozed_until")) {
    await d1.prepare("ALTER TABLE research_inbox_items ADD COLUMN snoozed_until TEXT").run();
  }
  await normalizeResearchInbox(d1);
  await d1.prepare("CREATE INDEX IF NOT EXISTS research_documents_company_event_idx ON research_documents(company_id, event_at)").run();
}

export function ensureResearchDatabase(): Promise<void> {
  if (!initialization) {
    initialization = initializeResearchDatabase().catch((error: unknown) => {
      initialization = null;
      throw error;
    });
  }
  return initialization;
}

export { researchSchemaStatements };

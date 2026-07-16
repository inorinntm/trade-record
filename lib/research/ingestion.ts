import { getD1, getFiles } from "../../db";
import { ensureResearchDatabase } from "../../db/research-bootstrap";
import { discoverIrFeedUrls, IrClient, isOfficialIrUrl, parseIrListingPage, type IrFeedResult } from "./connectors/ir";
import {
  SEC_SUBMISSIONS_URL,
  SecClient,
  SecRateLimitError,
  normalizeCik,
  sha256Hex,
  filingsAfterSecCursor,
  isLowSignalSecDocumentLabel,
  type FetchLike,
  type SecFiling,
} from "./connectors/sec";
import { classifyFeedDocument, isMaterialCompanyNews, isMaterialOfficialDisclosure } from "./activity-classification";
import { ensureDetectedFutureActivities } from "./future-activity-detection";
import {
  ensureMarketInformationFlow,
  isImportantMarketHeadline,
  MARKET_HUB_COMPANY_ID,
  syncOfficialMarketReleases,
} from "./market-flow";

export type ResearchSyncProvider = "SEC" | "IR" | "MEDIA";

export interface ResearchSyncInput {
  provider: ResearchSyncProvider;
  companyId?: string;
}

export interface ResearchSyncOptions {
  secUserAgent?: string;
  irUserAgent?: string;
  fetchImpl?: FetchLike;
  now?: () => Date;
  maxDocuments?: number;
  respectSchedule?: boolean;
  excludeMarketHub?: boolean;
}

export interface ResearchSyncRunResult {
  runId: string;
  subscriptionId: string | null;
  companyId: string;
  provider: ResearchSyncProvider;
  status: "SUCCEEDED" | "PARTIAL" | "FAILED" | "RATE_LIMITED";
  discoveredCount: number;
  importedCount: number;
  duplicateCount: number;
  failedCount: number;
  errors: string[];
}

interface CompanyRow {
  id: string;
  ticker: string;
  company_name: string;
  website: string | null;
  investor_relations_url: string | null;
  cik: string | null;
  archived_at: string | null;
}

interface SourceRow {
  id: string;
  credibility_level: "A" | "B" | "C" | "D" | "E";
}

interface SubscriptionRow {
  id: string;
  company_id: string;
  source_id: string;
  connector_type: string;
  feed_url: string;
  external_company_id: string | null;
  cursor: string | null;
  etag: string | null;
  last_modified: string | null;
  poll_interval_minutes: number;
  next_poll_at: string | null;
}

const knownCompanyFeeds: Record<string, {
  website: string;
  investorRelationsUrl: string;
  cik?: string;
  feeds: Array<{ sourceId: string; sourceName: string; domain: string; connectorType: string; feedUrl: string }>;
}> = {
  AAPL: {
    website: "https://www.apple.com/",
    investorRelationsUrl: "https://investor.apple.com/investor-relations/",
    cik: "0000320193",
    feeds: [
      { sourceId: "research-source-aapl-newsroom", sourceName: "Apple Newsroom", domain: "apple.com", connectorType: "IR_RSS", feedUrl: "https://www.apple.com/newsroom/rss-feed.rss" },
    ],
  },
  JPM: {
    website: "https://www.jpmorganchase.com/",
    investorRelationsUrl: "https://www.jpmorganchase.com/ir",
    cik: "0000019617",
    feeds: [
      { sourceId: "research-source-jpm-ir", sourceName: "JPMorganChase Investor Relations", domain: "jpmorganchase.com", connectorType: "IR_PAGE", feedUrl: "https://www.jpmorganchase.com/ir" },
    ],
  },
  NVDA: {
    website: "https://www.nvidia.com/",
    investorRelationsUrl: "https://investor.nvidia.com/",
    cik: "0001045810",
    feeds: [
      { sourceId: "research-source-nvda-ir", sourceName: "NVIDIA Investor Relations", domain: "investor.nvidia.com", connectorType: "IR_EVENT_RSS", feedUrl: "https://investor.nvidia.com/rss/Event.aspx?LanguageId=1" },
      { sourceId: "research-source-nvda-ir", sourceName: "NVIDIA Investor Relations", domain: "investor.nvidia.com", connectorType: "IR_PRESENTATION_RSS", feedUrl: "https://investor.nvidia.com/rss/Presentation.aspx?LanguageId=1" },
      { sourceId: "research-source-nvda-newsroom", sourceName: "NVIDIA Newsroom", domain: "nvidianews.nvidia.com", connectorType: "IR_RSS", feedUrl: "https://nvidianews.nvidia.com/releases.xml" },
      { sourceId: "research-source-nvda-newsroom", sourceName: "NVIDIA Newsroom", domain: "nvidianews.nvidia.com", connectorType: "IR_RSS", feedUrl: "https://nvidianews.nvidia.com/cats/press_release.xml" },
    ],
  },
};

const knownMediaFeeds: Record<string, Array<{
  sourceId: string;
  sourceName: string;
  domain: string;
  credibilityLevel: "B" | "C" | "D";
  connectorType: "MEDIA_RSS" | "MEDIA_ATOM";
  feedUrl: string;
}>> = {
  NVDA: [{
    sourceId: "research-source-bing-news-nvda",
    sourceName: "Bing News · NVIDIA discovery",
    domain: "bing.com",
    credibilityLevel: "C",
    connectorType: "MEDIA_RSS",
    feedUrl: "https://www.bing.com/news/search?q=NVIDIA%20OR%20NVDA&format=rss&mkt=en-US&setlang=en-US",
  }],
};

const SEC_COOLDOWN_MS = 15 * 60_000;

async function secCooldownActive(d1: D1Database, now: string): Promise<boolean> {
  const source = await d1.prepare(`SELECT last_failure_at AS lastFailureAt FROM research_sources
    WHERE source_type='SEC' AND deleted_at IS NULL ORDER BY last_failure_at DESC LIMIT 1`)
    .first<{ lastFailureAt: string | null }>();
  const lastFailureAt = Date.parse(source?.lastFailureAt ?? "");
  return Number.isFinite(lastFailureAt) && lastFailureAt + SEC_COOLDOWN_MS > Date.parse(now);
}

async function applySecCooldown(d1: D1Database, now: string): Promise<void> {
  const nextPollAt = new Date(Date.parse(now) + SEC_COOLDOWN_MS).toISOString();
  await d1.batch([
    d1.prepare(`UPDATE research_sources SET last_failure_at=?,updated_at=?
      WHERE source_type='SEC' AND deleted_at IS NULL`).bind(now, now),
    d1.prepare(`UPDATE research_feed_subscriptions SET next_poll_at=CASE
      WHEN next_poll_at IS NULL OR next_poll_at<? THEN ? ELSE next_poll_at END,updated_at=?
      WHERE connector_type IN ('SEC_SUBMISSIONS','SEC_RSS') AND deleted_at IS NULL`).bind(nextPollAt, nextPollAt, now),
  ]);
}

async function ensureKnownCompanyFeeds(d1: D1Database, company: CompanyRow, now: string): Promise<void> {
  const preset = knownCompanyFeeds[company.ticker.toUpperCase()];
  const website = preset?.website ?? company.website;
  const investorRelationsUrl = preset?.investorRelationsUrl ?? company.investor_relations_url;
  const feeds = preset?.feeds ?? (investorRelationsUrl ? [{
    sourceId: `research-source-${safeSegment(company.ticker.toLowerCase())}-ir`,
    sourceName: `${company.company_name} Investor Relations`,
    domain: new URL(investorRelationsUrl).hostname,
    connectorType: "IR_PAGE",
    feedUrl: investorRelationsUrl,
  }] : []);
  if (!feeds.length) return;
  company.website ||= website;
  company.investor_relations_url ||= investorRelationsUrl;
  company.cik ||= preset?.cik ?? null;
  const statements: D1PreparedStatement[] = [
    d1.prepare(`UPDATE research_companies SET website=COALESCE(website,?),investor_relations_url=COALESCE(investor_relations_url,?),
      cik=COALESCE(cik,?),updated_at=? WHERE id=?`).bind(website, investorRelationsUrl, preset?.cik ?? null, now, company.id),
  ];
  const sourceIds = new Set<string>();
  for (const feed of feeds) {
    if (!sourceIds.has(feed.sourceId)) {
      sourceIds.add(feed.sourceId);
      statements.push(d1.prepare(`INSERT OR IGNORE INTO research_sources
        (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
        VALUES (?,?,?,'COMPANY_IR','A',100,'Official company-published disclosure feed.',1,0,?,?,NULL)`)
        .bind(feed.sourceId, feed.sourceName, feed.domain, now, now));
    }
    statements.push(d1.prepare(`INSERT OR IGNORE INTO research_feed_subscriptions
      (id,company_id,source_id,connector_type,feed_url,poll_interval_minutes,is_enabled,consecutive_failures,next_poll_at,created_at,updated_at,deleted_at)
      VALUES (?,?,?,?,?,30,1,0,?,?,?,NULL)`)
      .bind(`research-sub-${company.id}-${feed.connectorType.toLowerCase()}-${safeSegment(feed.feedUrl).slice(-48)}`,
        company.id, feed.sourceId, feed.connectorType, feed.feedUrl, now, now, now));
    statements.push(
      d1.prepare("UPDATE research_sources SET is_active=1,deleted_at=NULL,updated_at=? WHERE id=?").bind(now, feed.sourceId),
      d1.prepare(`UPDATE research_feed_subscriptions SET source_id=?,is_enabled=1,deleted_at=NULL,next_poll_at=?,updated_at=?
        WHERE company_id=? AND connector_type=? AND feed_url=?`).bind(feed.sourceId, now, now, company.id, feed.connectorType, feed.feedUrl),
    );
  }
  await d1.batch(statements);
}

async function ensureKnownMediaFeeds(d1: D1Database, company: CompanyRow, now: string): Promise<void> {
  const feeds = knownMediaFeeds[company.ticker.toUpperCase()];
  if (!feeds?.length) return;
  const statements: D1PreparedStatement[] = [];
  for (const feed of feeds) {
    statements.push(
      d1.prepare(`INSERT OR IGNORE INTO research_sources
        (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
        VALUES (?,?,?,'NEWS',?,?,? ,1,0,?,?,NULL)`)
        .bind(feed.sourceId, feed.sourceName, feed.domain, feed.credibilityLevel,
          feed.credibilityLevel === "B" ? 82 : feed.credibilityLevel === "C" ? 68 : 45,
          "Syndicated media feed. Review the actual publisher and original-source chain before treating items as independent confirmation.", now, now),
      d1.prepare(`INSERT OR IGNORE INTO research_feed_subscriptions
        (id,company_id,source_id,connector_type,feed_url,poll_interval_minutes,is_enabled,consecutive_failures,next_poll_at,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,30,1,0,?,?,?,NULL)`)
        .bind(`research-sub-${company.id}-${feed.connectorType.toLowerCase()}-${safeSegment(feed.sourceId)}`,
          company.id, feed.sourceId, feed.connectorType, feed.feedUrl, now, now, now),
    );
  }
  await d1.batch(statements);
}

interface PersistedDocumentInput {
  companyId: string;
  sourceId: string;
  subscriptionId: string;
  title: string;
  url: string;
  canonicalUrl: string;
  author: string | null;
  publishedAt: string | null;
  summary: string | null;
  documentType: "FILING" | "PRESS_RELEASE" | "EARNINGS_RELEASE" | "PRESENTATION" | "CONFERENCE" | "INVESTOR_EVENT" | "TRANSCRIPT" | "NEWS" | "RESEARCH_REPORT";
  eventAt: string | null;
  eventEndAt: string | null;
  activityKind: "EARNINGS" | "PRESENTATION" | "CONFERENCE" | "ANNUAL_MEETING" | "INVESTOR_EVENT" | "PRODUCT_EVENT" | "PRESS_RELEASE" | "SEC_FILING" | "TRANSCRIPT" | "MEDIA_NEWS" | "MEDIA_ANALYSIS" | "OTHER";
  dateConfidence: "CONFIRMED" | "GUIDED" | "EXPECTED" | "INFERRED" | "RUMORED" | "UNKNOWN";
  sourceLevel: "A" | "B" | "C" | "D" | "E";
  isPrimarySource: boolean;
  externalId: string;
  accessionNumber: string | null;
  text: string;
  contentHash: string;
  rawBytes: Uint8Array;
  rawObjectKey: string;
  previewImageUrl: string | null;
  transcriptUrl: string | null;
  downloadUrl: string | null;
  accessMode: "FULL_TEXT" | "EXCERPT" | "LINK_ONLY" | "ATTACHMENT";
  mimeType: string;
  etag: string | null;
  lastModified: string | null;
  tags: string[];
  fetchedAt: string;
}

const MAX_DOCUMENTS_PER_SYNC = 20;
const MAX_CHUNK_BYTES = 128 * 1024;
const MAX_INDEXED_TEXT_BYTES = 8 * 1024 * 1024;

function safeSegment(value: string): string {
  return value.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "item";
}

function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + Math.max(1, minutes) * 60_000).toISOString();
}

function secPublishedAt(filing: SecFiling): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(filing.filingDate) ? `${filing.filingDate}T00:00:00.000Z` : null;
}

function isRelevantMediaItem(company: CompanyRow, item: { title: string; summary: string | null; author?: string | null }): boolean {
  if (company.id === MARKET_HUB_COMPANY_ID) return isImportantMarketHeadline(item.title, item.summary ?? "");
  if (/^nvidia(?:\s+(?:blog|developer))?$/i.test(item.author?.trim() || "")) return false;
  if (!isMaterialCompanyNews(item)) return false;
  const text = `${item.title} ${item.summary || ""}`.toLowerCase();
  const ticker = company.ticker.toLowerCase();
  const companyTokens = company.company_name.toLowerCase().split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !["corp", "corporation", "company", "limited", "holdings"].includes(token));
  return new RegExp(`(^|[^a-z0-9])${ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(text) ||
    companyTokens.some((token) => text.includes(token));
}

function mediaCredibility(author: string | null, finalUrl: string, fallback: SourceRow["credibility_level"]): SourceRow["credibility_level"] {
  const value = `${author || ""} ${finalUrl}`.toLowerCase();
  if (/reuters|bloomberg|financial times|\bft\.com|wall street journal|\bwsj\b|associated press|\bapnews\b/.test(value)) return "B";
  if (/motley fool|seeking alpha|investorplace|benzinga|marketbeat|substack/.test(value)) return "C";
  if (/reddit|twitter|x\.com|stocktwits|facebook|tiktok/.test(value)) return "D";
  return fallback === "A" ? "C" : fallback;
}

function extensionFor(contentType: string): string {
  if (/pdf/i.test(contentType)) return "pdf";
  if (/xml|rss|atom/i.test(contentType)) return "xml";
  if (/json/i.test(contentType)) return "json";
  if (/plain/i.test(contentType)) return "txt";
  return "html";
}

function utf8Prefix(value: string, maxBytes: number): { text: string; truncated: boolean } {
  const encoder = new TextEncoder();
  if (encoder.encode(value).byteLength <= maxBytes) return { text: value, truncated: false };
  let low = 0;
  let high = value.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (encoder.encode(value.slice(0, middle)).byteLength <= maxBytes) low = middle;
    else high = middle - 1;
  }
  let end = low;
  if (end > 0 && /[\uD800-\uDBFF]/.test(value[end - 1])) end -= 1;
  return { text: value.slice(0, end), truncated: true };
}

export function chunkResearchText(value: string, maxBytes = MAX_CHUNK_BYTES): string[] {
  if (!value) return [];
  const chunks: string[] = [];
  let remaining = value;
  while (remaining) {
    const prefix = utf8Prefix(remaining, maxBytes);
    if (!prefix.text) break;
    chunks.push(prefix.text);
    remaining = remaining.slice(prefix.text.length);
  }
  return chunks;
}

async function getCompany(d1: D1Database, companyId: string): Promise<CompanyRow> {
  const company = await d1.prepare(
    "SELECT id,ticker,company_name,website,investor_relations_url,cik,archived_at FROM research_companies WHERE id=? LIMIT 1",
  ).bind(companyId).first<CompanyRow>();
  if (!company) throw new Error("Research company was not found.");
  if (company.archived_at) throw new Error("Archived research companies cannot be synchronized.");
  return company;
}

async function ensureSecSource(d1: D1Database, now: string): Promise<SourceRow> {
  const existing = await d1.prepare("SELECT id,credibility_level FROM research_sources WHERE name=? AND deleted_at IS NULL LIMIT 1")
    .bind("SEC EDGAR").first<SourceRow>();
  if (existing) return existing;
  const id = "research-source-sec-edgar";
  await d1.prepare(`INSERT INTO research_sources
    (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)`)
    .bind(id, "SEC EDGAR", "sec.gov", "SEC", "A", 100, "Official SEC EDGAR filing source.", 1, 0, now, now).run();
  return { id, credibility_level: "A" };
}

async function ensureSecSubscription(
  d1: D1Database,
  company: CompanyRow,
  source: SourceRow,
  cik: string,
  now: string,
): Promise<SubscriptionRow> {
  const feedUrl = `${SEC_SUBMISSIONS_URL}/CIK${cik}.json`;
  const existing = await d1.prepare(`SELECT id,company_id,source_id,connector_type,feed_url,external_company_id,cursor,etag,last_modified,poll_interval_minutes,next_poll_at
    FROM research_feed_subscriptions WHERE company_id=? AND connector_type='SEC_SUBMISSIONS' AND deleted_at IS NULL LIMIT 1`)
    .bind(company.id).first<SubscriptionRow>();
  if (existing) {
    await d1.prepare("UPDATE research_feed_subscriptions SET source_id=?,feed_url=?,external_company_id=?,is_enabled=1,updated_at=? WHERE id=?")
      .bind(source.id, feedUrl, cik, now, existing.id).run();
    return { ...existing, source_id: source.id, feed_url: feedUrl, external_company_id: cik };
  }
  const id = `research-sub-sec-${company.id}`;
  await d1.prepare(`INSERT INTO research_feed_subscriptions
    (id,company_id,source_id,connector_type,feed_url,external_company_id,poll_interval_minutes,is_enabled,consecutive_failures,created_at,updated_at,deleted_at)
    VALUES (?,?,?,?,?,?,5,1,0,?,?,NULL)`)
    .bind(id, company.id, source.id, "SEC_SUBMISSIONS", feedUrl, cik, now, now).run();
  return {
    id, company_id: company.id, source_id: source.id, connector_type: "SEC_SUBMISSIONS", feed_url: feedUrl,
    external_company_id: cik, cursor: null, etag: null, last_modified: null, poll_interval_minutes: 5, next_poll_at: null,
  };
}

async function resolveCompanyCik(d1: D1Database, company: CompanyRow, client: SecClient, now: string): Promise<string> {
  if (company.cik) return normalizeCik(company.cik);
  const identity = await client.resolveTicker(company.ticker);
  await d1.batch([
    d1.prepare("UPDATE research_companies SET cik=?,exchange=COALESCE(exchange,?),updated_at=? WHERE id=?")
      .bind(identity.cik, identity.exchange, now, company.id),
    d1.prepare(`INSERT OR IGNORE INTO research_company_external_ids
      (id,company_id,namespace,value,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,NULL)`)
      .bind(`research-cik-${company.id}`, company.id, "CIK", identity.cik, now, now),
  ]);
  return identity.cik;
}

async function startRun(d1: D1Database, subscription: SubscriptionRow, provider: ResearchSyncProvider, now: string): Promise<string> {
  const id = crypto.randomUUID();
  await d1.prepare(`INSERT INTO research_fetch_runs
    (id,subscription_id,company_id,provider,status,discovered_count,imported_count,duplicate_count,failed_count,cursor_before,started_at,created_at,updated_at)
    VALUES (?,?,?,?, 'RUNNING',0,0,0,0,?,?,?,?)`)
    .bind(id, subscription.id, subscription.company_id, provider, subscription.cursor, now, now, now).run();
  return id;
}

async function finishRun(
  d1: D1Database,
  subscription: SubscriptionRow,
  result: ResearchSyncRunResult,
  now: string,
  cursorAfter: string | null,
  conditional?: { etag?: string | null; lastModified?: string | null },
): Promise<void> {
  const errorMessage = result.errors.length ? result.errors.slice(0, 8).join("\n").slice(0, 4_000) : null;
  await d1.batch([
    d1.prepare(`UPDATE research_fetch_runs SET status=?,discovered_count=?,imported_count=?,duplicate_count=?,failed_count=?,
      cursor_after=?,error_message=?,completed_at=?,updated_at=? WHERE id=?`)
      .bind(result.status, result.discoveredCount, result.importedCount, result.duplicateCount, result.failedCount, cursorAfter, errorMessage, now, now, result.runId),
    d1.prepare(`UPDATE research_feed_subscriptions SET cursor=COALESCE(?,cursor),etag=COALESCE(?,etag),last_modified=COALESCE(?,last_modified),
      last_polled_at=?,last_successful_at=CASE WHEN ? IN ('SUCCEEDED','PARTIAL') THEN ? ELSE last_successful_at END,
      next_poll_at=?,consecutive_failures=CASE WHEN ? IN ('SUCCEEDED','PARTIAL') THEN 0 ELSE consecutive_failures+1 END,updated_at=? WHERE id=?`)
      .bind(cursorAfter, conditional?.etag ?? null, conditional?.lastModified ?? null, now, result.status, now,
        addMinutes(now, result.status === "RATE_LIMITED" ? 10 : subscription.poll_interval_minutes), result.status, now, subscription.id),
  ]);
}

async function failRun(
  d1: D1Database,
  subscription: SubscriptionRow,
  provider: ResearchSyncProvider,
  runId: string,
  error: unknown,
  now: string,
): Promise<ResearchSyncRunResult> {
  const message = error instanceof Error ? error.message : "Research synchronization failed.";
  const status = error instanceof SecRateLimitError ? "RATE_LIMITED" : "FAILED";
  const result: ResearchSyncRunResult = {
    runId, subscriptionId: subscription.id, companyId: subscription.company_id, provider, status,
    discoveredCount: 0, importedCount: 0, duplicateCount: 0, failedCount: 1, errors: [message],
  };
  await finishRun(d1, subscription, result, now, subscription.cursor);
  await d1.prepare("UPDATE research_sources SET last_failure_at=?,failed_link_count=failed_link_count+1,updated_at=? WHERE id=?")
    .bind(now, now, subscription.source_id).run();
  return result;
}

async function existingExternalIds(d1: D1Database, sourceId: string): Promise<Set<string>> {
  const rows = await d1.prepare("SELECT external_id FROM research_documents WHERE source_id=? AND external_id IS NOT NULL AND deleted_at IS NULL")
    .bind(sourceId).all<{ external_id: string }>();
  return new Set(rows.results.map((row) => row.external_id));
}

async function archiveExistingSecNoise(d1: D1Database, companyId: string, now: string): Promise<void> {
  const rows = await d1.prepare(`SELECT id,title,accession_number AS accessionNumber,canonical_url AS canonicalUrl,tags,created_at AS createdAt
    FROM research_documents WHERE company_id=? AND activity_kind='SEC_FILING' AND deleted_at IS NULL ORDER BY created_at,id`)
    .bind(companyId).all<{ id: string; title: string; accessionNumber: string | null; canonicalUrl: string | null; tags: string; createdAt: string }>();
  const seen = new Set<string>();
  const archived: Array<{ id: string; title: string; reason: string }> = [];
  for (const row of rows.results) {
    let tags: unknown = [];
    try { tags = JSON.parse(row.tags || "[]"); } catch { tags = []; }
    const formTags = Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [];
    const lowSignalForm = formTags.some(isLowSignalSecDocumentLabel) || isLowSignalSecDocumentLabel(row.title);
    const keys = [row.accessionNumber ? `accession:${row.accessionNumber}` : null, row.canonicalUrl ? `url:${row.canonicalUrl}` : null]
      .filter((key): key is string => Boolean(key));
    const duplicate = keys.some((key) => seen.has(key));
    if (lowSignalForm || duplicate) {
      archived.push({ id: row.id, title: row.title, reason: lowSignalForm ? "low-signal-sec-form" : "duplicate-sec-document" });
      continue;
    }
    keys.forEach((key) => seen.add(key));
  }
  for (let offset = 0; offset < archived.length; offset += 40) {
    const statements: D1PreparedStatement[] = [];
    for (const item of archived.slice(offset, offset + 40)) {
      statements.push(
        d1.prepare("UPDATE research_documents SET deleted_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL").bind(now, now, item.id),
        d1.prepare(`INSERT INTO research_audit_logs
          (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at) VALUES (?,?,?,?,?,?,'SYSTEM','sec-ingestion',?)`)
          .bind(crypto.randomUUID(), "Document", item.id, "SOFT_DELETED_LOW_SIGNAL_SEC", JSON.stringify({ title: item.title }), JSON.stringify({ reason: item.reason }), now),
      );
    }
    if (statements.length) await d1.batch(statements);
  }
}

async function archiveExistingLowSignalOfficialDocuments(d1: D1Database, subscriptionId: string, now: string): Promise<void> {
  const rows = await d1.prepare(`SELECT id,title,summary FROM research_documents
    WHERE feed_subscription_id=? AND deleted_at IS NULL ORDER BY created_at`)
    .bind(subscriptionId).all<{ id: string; title: string; summary: string | null }>();
  const lowSignal = rows.results.filter((row) => !isMaterialOfficialDisclosure(row));
  for (let offset = 0; offset < lowSignal.length; offset += 40) {
    const statements: D1PreparedStatement[] = [];
    for (const item of lowSignal.slice(offset, offset + 40)) {
      statements.push(
        d1.prepare("UPDATE research_documents SET deleted_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL").bind(now, now, item.id),
        d1.prepare(`INSERT INTO research_audit_logs
          (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at) VALUES (?,?,?,?,?,?,'SYSTEM','ir-ingestion',?)`)
          .bind(crypto.randomUUID(), "Document", item.id, "SOFT_DELETED_LOW_SIGNAL_IR", JSON.stringify({ title: item.title }), JSON.stringify({ reason: "not-material-to-equity-research" }), now),
      );
    }
    if (statements.length) await d1.batch(statements);
  }
}

async function persistDocument(input: PersistedDocumentInput): Promise<"imported" | "duplicate"> {
  const d1 = getD1();
  const files = getFiles();
  const already = await d1.prepare(`SELECT id FROM research_documents
    WHERE deleted_at IS NULL AND ((source_id=? AND external_id=?) OR (? IS NOT NULL AND accession_number=?) OR
      (company_id=? AND canonical_url=?)) LIMIT 1`)
    .bind(input.sourceId, input.externalId, input.accessionNumber, input.accessionNumber, input.companyId, input.canonicalUrl).first<{ id: string }>();
  if (already) {
    await d1.prepare(`UPDATE research_documents SET title=?,author=COALESCE(?,author),summary=COALESCE(?,summary),
      event_at=COALESCE(?,event_at),event_end_at=COALESCE(?,event_end_at),activity_kind=?,date_confidence=?,
      preview_image_url=COALESCE(?,preview_image_url),transcript_url=COALESCE(?,transcript_url),download_url=COALESCE(?,download_url),
      access_mode=?,mime_type=COALESCE(?,mime_type),updated_at=? WHERE id=?`)
      .bind(input.title, input.author, input.summary, input.eventAt, input.eventEndAt, input.activityKind, input.dateConfidence, input.previewImageUrl,
        input.transcriptUrl, input.downloadUrl, input.accessMode, input.mimeType, input.fetchedAt, already.id).run();
    return "duplicate";
  }

  const exactDuplicate = await d1.prepare("SELECT id,duplicate_group_id FROM research_documents WHERE content_hash=? AND deleted_at IS NULL LIMIT 1")
    .bind(input.contentHash).first<{ id: string; duplicate_group_id: string | null }>();
  const duplicateGroupId = exactDuplicate ? exactDuplicate.duplicate_group_id ?? `hash:${input.contentHash.slice(0, 16)}` : null;
  await files.put(input.rawObjectKey, input.rawBytes, {
    httpMetadata: { contentType: input.mimeType },
    customMetadata: { contentHash: input.contentHash, fetchedAt: input.fetchedAt },
  });

  const indexed = utf8Prefix(input.text, MAX_INDEXED_TEXT_BYTES);
  const chunks = chunkResearchText(indexed.text);
  const documentId = crypto.randomUUID();
  const tags = [...input.tags, ...(indexed.truncated ? ["text-truncated"] : [])];
  const rawText = chunks[0] ?? input.summary ?? "";
  const firstStatements: D1PreparedStatement[] = [];
  if (exactDuplicate && !exactDuplicate.duplicate_group_id) {
    firstStatements.push(d1.prepare("UPDATE research_documents SET duplicate_group_id=?,updated_at=? WHERE id=?")
      .bind(duplicateGroupId, input.fetchedAt, exactDuplicate.id));
  }
  firstStatements.push(
    d1.prepare(`INSERT INTO research_documents
      (id,company_id,source_id,feed_subscription_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
       imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,accession_number,
       original_source_document_id,duplicate_group_id,processing_status,review_status,is_primary_source,raw_object_key,preview_image_url,
       transcript_url,download_url,access_mode,mime_type,size_bytes,etag,last_modified,tags,created_at,updated_at,deleted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`)
      .bind(documentId, input.companyId, input.sourceId, input.subscriptionId, input.title, input.url, input.canonicalUrl, input.author,
        input.publishedAt, input.eventAt, input.eventEndAt, input.activityKind, input.dateConfidence, input.fetchedAt, input.fetchedAt,
        rawText, input.summary, input.documentType, input.sourceLevel, "en", input.contentHash, input.externalId, input.accessionNumber,
        null, duplicateGroupId, "UNPROCESSED", "PENDING", input.isPrimarySource ? 1 : 0, input.rawObjectKey, input.previewImageUrl,
        input.transcriptUrl, input.downloadUrl, input.accessMode, input.mimeType, input.rawBytes.byteLength, input.etag, input.lastModified,
        JSON.stringify(tags), input.fetchedAt, input.fetchedAt),
    d1.prepare(`INSERT INTO research_audit_logs
      (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at) VALUES (?,?,?,?,NULL,?,'SYSTEM','live-ingestion',?)`)
      .bind(crypto.randomUUID(), "Document", documentId, "LIVE_IMPORTED", JSON.stringify({
        externalId: input.externalId, contentHash: input.contentHash, rawObjectKey: input.rawObjectKey,
      }), input.fetchedAt),
  );
  if (exactDuplicate) {
    firstStatements.push(d1.prepare(`INSERT INTO research_review_tasks
      (id,company_id,document_id,task_type,title,suggestion,evidence_snapshot,source_level_snapshot,materiality,priority,priority_score,status,
       due_at,snoozed_until,resolved_at,created_at,updated_at,deleted_at)
      VALUES (?,?,?,?,?,?,?,?,?,'HIGH',80,'PENDING',NULL,NULL,NULL,?,?,NULL)`)
      .bind(crypto.randomUUID(), input.companyId, documentId, "DUPLICATE_REVIEW", "Review imported duplicate and provenance",
        input.summary, rawText.slice(0, 2_000), input.sourceLevel, null, input.fetchedAt, input.fetchedAt));
  }

  try {
    await d1.batch(firstStatements);
    for (let offset = 0; offset < chunks.length; offset += 50) {
      const statements: D1PreparedStatement[] = [];
      for (let index = offset; index < Math.min(chunks.length, offset + 50); index += 1) {
        const content = chunks[index];
        statements.push(d1.prepare(`INSERT INTO research_document_chunks
          (id,document_id,chunk_index,content,content_hash,created_at) VALUES (?,?,?,?,?,?)`)
          .bind(`${documentId}:${index}`, documentId, index, content, await sha256Hex(content), input.fetchedAt));
      }
      if (statements.length) await d1.batch(statements);
    }
    return "imported";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/UNIQUE constraint/i.test(message)) return "duplicate";
    throw error;
  }
}

async function syncSec(company: CompanyRow, options: ResearchSyncOptions, sharedClient?: SecClient): Promise<ResearchSyncRunResult[]> {
  if (!options.secUserAgent?.trim()) throw new Error("SEC_USER_AGENT is required before SEC synchronization can run.");
  const d1 = getD1();
  const client = sharedClient ?? new SecClient({ userAgent: options.secUserAgent, fetchImpl: options.fetchImpl });
  const now = (options.now?.() ?? new Date()).toISOString();
  const source = await ensureSecSource(d1, now);
  let cik: string;
  let subscription: SubscriptionRow;
  try {
    cik = await resolveCompanyCik(d1, company, client, now);
    subscription = await ensureSecSubscription(d1, company, source, cik, now);
  } catch (error) {
    // CIK resolution is an external request and can fail before a subscription
    // exists. Preserve that failure so Source Health can surface it.
    const runId = crypto.randomUUID();
    const message = error instanceof Error ? error.message : "SEC preflight synchronization failed.";
    const status = error instanceof SecRateLimitError ? "RATE_LIMITED" as const : "FAILED" as const;
    await d1.batch([
      d1.prepare(`INSERT INTO research_fetch_runs
        (id,subscription_id,company_id,provider,status,discovered_count,imported_count,duplicate_count,failed_count,error_message,started_at,completed_at,created_at,updated_at)
        VALUES (?,NULL,?,'SEC',?,0,0,0,1,?,?,?,?,?)`)
        .bind(runId, company.id, status, message.slice(0, 4_000), now, now, now, now),
      d1.prepare("UPDATE research_sources SET last_failure_at=?,failed_link_count=failed_link_count+1,updated_at=? WHERE id=?")
        .bind(now, now, source.id),
    ]);
    return [{
      runId,
      subscriptionId: null,
      companyId: company.id,
      provider: "SEC",
      status,
      discoveredCount: 0,
      importedCount: 0,
      duplicateCount: 0,
      failedCount: 1,
      errors: [message],
    }];
  }
  if (options.respectSchedule && subscription.next_poll_at && Date.parse(subscription.next_poll_at) > Date.parse(now)) return [];
  const runId = await startRun(d1, subscription, "SEC", now);

  try {
    await archiveExistingSecNoise(d1, company.id, now);
    const filings = await client.listCompanyFilings(cik);
    const existing = await existingExternalIds(d1, source.id);
    const candidates = filingsAfterSecCursor(filings, subscription.cursor);
    const missing = candidates.filter((filing) => !existing.has(filing.externalId));
    const selected = missing.slice(0, options.maxDocuments ?? MAX_DOCUMENTS_PER_SYNC);
    let importedCount = 0;
    let duplicateCount = candidates.length - missing.length;
    let failedCount = 0;
    const errors: string[] = [];

    for (const filing of selected) {
      try {
        const fetched = await client.fetchFiling(filing);
        const rawObjectKey = `research-documents/sec/${cik}/${safeSegment(filing.accessionNumber)}/${fetched.rawContentHash}.${extensionFor(fetched.contentType)}`;
        const outcome = await persistDocument({
          companyId: company.id, sourceId: source.id, subscriptionId: subscription.id,
          title: [filing.form, filing.items ? `Items ${filing.items}` : null, filing.reportDate || filing.filingDate]
            .filter(Boolean).join(" · "),
          url: filing.canonicalUrl, canonicalUrl: filing.canonicalUrl, author: "U.S. Securities and Exchange Commission",
          publishedAt: secPublishedAt(filing), summary: null, documentType: "FILING", sourceLevel: "A", isPrimarySource: true,
          eventAt: secPublishedAt(filing), eventEndAt: null, activityKind: "SEC_FILING", dateConfidence: "CONFIRMED",
          externalId: filing.externalId, accessionNumber: filing.accessionNumber, text: fetched.text,
          contentHash: fetched.text ? fetched.contentHash : fetched.rawContentHash, rawBytes: fetched.bytes, rawObjectKey,
          previewImageUrl: null, transcriptUrl: null, downloadUrl: filing.canonicalUrl, accessMode: fetched.text ? "FULL_TEXT" : "ATTACHMENT",
          mimeType: fetched.contentType, etag: fetched.etag, lastModified: fetched.lastModified,
          tags: ["live", "sec", filing.form], fetchedAt: now,
        });
        if (outcome === "imported") importedCount += 1;
        else duplicateCount += 1;
      } catch (error) {
        failedCount += 1;
        errors.push(`${filing.accessionNumber}: ${error instanceof Error ? error.message : "filing import failed"}`);
        if (error instanceof SecRateLimitError) break;
      }
    }
    const status = errors.some((message) => /pause SEC|unavailable \(429\)/i.test(message))
      ? "RATE_LIMITED" as const
      : failedCount ? "PARTIAL" as const : "SUCCEEDED" as const;
    const result: ResearchSyncRunResult = {
      runId, subscriptionId: subscription.id, companyId: company.id, provider: "SEC", status,
      discoveredCount: filings.length, importedCount, duplicateCount, failedCount, errors,
    };
    const hasUnprocessedNewFilings = Boolean(subscription.cursor) && missing.length > selected.length;
    const cursorAfter = status === "SUCCEEDED" && !hasUnprocessedNewFilings
      ? filings[0]?.accessionNumber ?? subscription.cursor
      : subscription.cursor;
    await finishRun(d1, subscription, result, now, cursorAfter);
    return [result];
  } catch (error) {
    return [await failRun(d1, subscription, "SEC", runId, error, now)];
  }
}

async function syncIrSubscription(
  company: CompanyRow,
  source: SourceRow,
  subscription: SubscriptionRow,
  options: ResearchSyncOptions,
): Promise<ResearchSyncRunResult> {
  const d1 = getD1();
  const files = getFiles();
  const now = (options.now?.() ?? new Date()).toISOString();
  const provider: ResearchSyncProvider = subscription.connector_type.startsWith("MEDIA_") ? "MEDIA" : "IR";
  const runId = await startRun(d1, subscription, provider, now);
  const client = new IrClient({ userAgent: options.irUserAgent || options.secUserAgent, fetchImpl: options.fetchImpl });
  try {
    if (provider === "IR" && ["IR_RSS", "IR_ATOM", "IR_PAGE"].includes(subscription.connector_type)) {
      await archiveExistingLowSignalOfficialDocuments(d1, subscription.id, now);
    }
    const needsMetadata = await d1.prepare(`SELECT COUNT(*) AS count FROM research_documents
      WHERE source_id=? AND deleted_at IS NULL AND (preview_image_url IS NULL OR
      (activity_kind='PRESENTATION' AND download_url IS NULL) OR
      (activity_kind LIKE 'MEDIA_%' AND access_mode='FULL_TEXT' AND canonical_url LIKE '%news.google.com%') OR title LIKE '%â%')`).bind(source.id).first<{ count: number }>();
    const feed: IrFeedResult = subscription.connector_type === "IR_PAGE"
      ? await (async () => {
          const page = await client.fetchDocument(subscription.feed_url);
          const listingItems = parseIrListingPage(page.body, page.url);
          if (listingItems.length < 3) {
            const discoveredFeed = discoverIrFeedUrls(page.body, page.url)[0];
            if (discoveredFeed) {
              try {
                const alternate = await client.fetchFeed(discoveredFeed);
                if (alternate.status === "ok" && alternate.items.length) return alternate;
              } catch {
                // The official listing page remains the safe fallback.
              }
            }
          }
          return {
            status: "ok" as const,
            url: page.url,
            contentType: page.contentType,
            xml: page.body,
            bytes: page.bytes,
            snapshotHash: page.rawContentHash,
            etag: page.etag,
            lastModified: page.lastModified,
            items: listingItems,
          };
        })()
      : await client.fetchFeed(subscription.feed_url, Number(needsMetadata?.count ?? 0) > 0
        ? {}
        : { etag: subscription.etag, lastModified: subscription.last_modified });
    if (feed.status === "not-modified") {
      const result: ResearchSyncRunResult = {
        runId, subscriptionId: subscription.id, companyId: company.id, provider, status: "SUCCEEDED",
        discoveredCount: 0, importedCount: 0, duplicateCount: 0, failedCount: 0, errors: [],
      };
      await finishRun(d1, subscription, result, now, subscription.cursor, { etag: feed.etag, lastModified: feed.lastModified });
      return result;
    }

    const feedObjectKey = `research-documents/ir/${safeSegment(company.id)}/feeds/${feed.snapshotHash}.xml`;
    await files.put(feedObjectKey, feed.bytes, {
      httpMetadata: { contentType: feed.contentType },
      customMetadata: { contentHash: feed.snapshotHash, fetchedAt: now },
    });
    const marketCutoff = Date.parse(now) - 7 * 86_400_000;
    const companyNewsCutoff = Date.parse(now) - 45 * 86_400_000;
    const relevantItems = provider === "MEDIA" ? feed.items.filter((item) => {
      if (!isRelevantMediaItem(company, item)) return false;
      const published = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
      const cutoff = company.id === MARKET_HUB_COMPANY_ID ? marketCutoff : companyNewsCutoff;
      return Number.isFinite(published) && published >= cutoff && published <= Date.parse(now) + 3_600_000;
    }) : ["IR_RSS", "IR_ATOM"].includes(subscription.connector_type)
      ? feed.items.filter(isMaterialOfficialDisclosure)
      : feed.items;
    const existing = await existingExternalIds(d1, source.id);
    const missing = relevantItems.filter((item) => !existing.has(item.externalId));
    const existingMetadata = await d1.prepare(`SELECT external_id AS externalId,preview_image_url AS previewImageUrl,
      download_url AS downloadUrl,activity_kind AS activityKind,access_mode AS accessMode,canonical_url AS canonicalUrl,title FROM research_documents
      WHERE source_id=? AND external_id IS NOT NULL AND deleted_at IS NULL`).bind(source.id)
      .all<{ externalId: string; previewImageUrl: string | null; downloadUrl: string | null; activityKind: string; accessMode: string; canonicalUrl: string | null; title: string }>();
    const metadataByExternalId = new Map(existingMetadata.results.map((item) => [item.externalId, item]));
    const enrichment = relevantItems.filter((item) => {
      const metadata = metadataByExternalId.get(item.externalId);
      return Boolean(metadata && (!metadata.previewImageUrl || metadata.activityKind === "PRESENTATION" && !metadata.downloadUrl ||
        metadata.activityKind.startsWith("MEDIA_") && metadata.accessMode === "FULL_TEXT" && /news\.google\.com/i.test(metadata.canonicalUrl || "") || metadata.title.includes("â")));
    });
    const selected = [...enrichment, ...missing.filter((item) => !enrichment.some((candidate) => candidate.externalId === item.externalId))]
      .slice(0, options.maxDocuments ?? MAX_DOCUMENTS_PER_SYNC);
    let importedCount = 0;
    const duplicateCount = relevantItems.length - missing.length;
    let failedCount = 0;
    const errors: string[] = [];

    for (const item of selected) {
      try {
        let fetched: Awaited<ReturnType<IrClient["fetchDocument"]>>;
        try {
          fetched = await client.fetchDocument(item.url);
        } catch (fetchError) {
          if (provider !== "MEDIA" || !item.summary) throw fetchError;
          const bytes = new TextEncoder().encode(item.summary);
          const hash = await sha256Hex(bytes);
          fetched = {
            url: item.url,
            contentType: "text/plain; charset=utf-8",
            bytes,
            body: item.summary,
            text: item.summary,
            rawContentHash: hash,
            contentHash: await sha256Hex(item.summary),
            etag: null,
            lastModified: null,
            previewImageUrl: null,
            transcriptUrl: null,
            downloadUrl: null,
          };
        }
        const official = provider === "IR" && isOfficialIrUrl(subscription.feed_url, [company.website, company.investor_relations_url]) &&
          isOfficialIrUrl(item.url, [company.website, company.investor_relations_url, subscription.feed_url]);
        const sourceLevel = official ? "A" : provider === "MEDIA"
          ? mediaCredibility(item.author, fetched.url || item.url, source.credibility_level)
          : source.credibility_level;
        const classification = classifyFeedDocument(subscription.connector_type, item.title, item.url,
          `${item.summary || ""}\n${fetched.text || ""}`);
        const hash = fetched.text ? fetched.contentHash : fetched.rawContentHash;
        const rawObjectKey = `research-documents/ir/${safeSegment(company.id)}/items/${safeSegment(item.externalId)}/${fetched.rawContentHash}.${extensionFor(fetched.contentType)}`;
        const outcome = await persistDocument({
          companyId: company.id, sourceId: source.id, subscriptionId: subscription.id,
          title: item.title, url: item.url, canonicalUrl: fetched.url || item.url, author: item.author,
          publishedAt: item.publishedAt, eventAt: item.publishedAt, eventEndAt: null, summary: item.summary,
          documentType: classification.documentType, activityKind: classification.activityKind,
          dateConfidence: item.publishedAt ? "CONFIRMED" : "UNKNOWN",
          sourceLevel, isPrimarySource: official, externalId: item.externalId, accessionNumber: null,
          text: fetched.text || item.summary || "", contentHash: hash, rawBytes: fetched.bytes, rawObjectKey,
          previewImageUrl: fetched.previewImageUrl, transcriptUrl: fetched.transcriptUrl, downloadUrl: fetched.downloadUrl,
          accessMode: /pdf/i.test(fetched.contentType) ? "ATTACHMENT" : provider === "MEDIA" && /news\.google\.com/i.test(fetched.url)
            ? (item.summary ? "EXCERPT" : "LINK_ONLY")
            : fetched.text ? "FULL_TEXT" : item.summary ? "EXCERPT" : "LINK_ONLY",
          mimeType: fetched.contentType, etag: fetched.etag, lastModified: fetched.lastModified,
          tags: ["live", provider.toLowerCase(), classification.activityKind.toLowerCase(),
            ...(company.id === MARKET_HUB_COMPANY_ID ? ["market-flow", "market-news"] : [])], fetchedAt: now,
        });
        if (outcome === "imported") importedCount += 1;
      } catch (error) {
        failedCount += 1;
        errors.push(`${item.title}: ${error instanceof Error ? error.message : "IR item import failed"}`);
      }
    }
    const result: ResearchSyncRunResult = {
      runId, subscriptionId: subscription.id, companyId: company.id, provider,
      status: failedCount ? "PARTIAL" : "SUCCEEDED", discoveredCount: relevantItems.length,
      importedCount, duplicateCount, failedCount, errors,
    };
    await finishRun(d1, subscription, result, now, feed.items[0]?.externalId ?? subscription.cursor,
      { etag: feed.etag, lastModified: feed.lastModified });
    return result;
  } catch (error) {
    return failRun(d1, subscription, provider, runId, error, now);
  }
}

async function syncFeedProvider(company: CompanyRow, options: ResearchSyncOptions, provider: "IR" | "MEDIA"): Promise<ResearchSyncRunResult[]> {
  const d1 = getD1();
  const connectorTypes = provider === "IR"
    ? "'IR_RSS','IR_ATOM','IR_EVENT_RSS','IR_PRESENTATION_RSS','IR_PAGE'"
    : "'MEDIA_RSS','MEDIA_ATOM'";
  const subscriptions = await d1.prepare(`SELECT s.id,s.company_id,s.source_id,s.connector_type,s.feed_url,s.external_company_id,s.cursor,s.etag,s.last_modified,s.poll_interval_minutes,s.next_poll_at
    FROM research_feed_subscriptions s WHERE s.company_id=? AND s.connector_type IN (${connectorTypes})
    AND s.is_enabled=1 AND s.deleted_at IS NULL ORDER BY s.created_at`)
    .bind(company.id).all<SubscriptionRow>();
  if (!subscriptions.results.length) throw new Error(`No enabled ${provider} feed is configured for this company.`);
  const now = (options.now?.() ?? new Date()).toISOString();
  const dueSubscriptions = options.respectSchedule
    ? subscriptions.results.filter((subscription) => !subscription.next_poll_at || Date.parse(subscription.next_poll_at) <= Date.parse(now))
    : subscriptions.results;
  if (!dueSubscriptions.length) return [];
  const results: ResearchSyncRunResult[] = [];
  // Fetch independent feeds in small parallel batches. This keeps a company
  // refresh responsive without opening an unbounded number of outbound calls.
  for (let offset = 0; offset < dueSubscriptions.length; offset += 3) {
    const batch = await Promise.all(dueSubscriptions.slice(offset, offset + 3).map(async (subscription) => {
      const source = await d1.prepare("SELECT id,credibility_level FROM research_sources WHERE id=? AND deleted_at IS NULL LIMIT 1")
        .bind(subscription.source_id).first<SourceRow>();
      if (!source) throw new Error(`IR source is missing for subscription ${subscription.id}.`);
      return syncIrSubscription(company, source, subscription, options);
    }));
    results.push(...batch);
  }
  return results;
}

export async function runResearchSync(input: ResearchSyncInput, options: ResearchSyncOptions = {}): Promise<{ ok: boolean; runs: ResearchSyncRunResult[] }> {
  await ensureResearchDatabase();
  const d1 = getD1();
  const syncStartedAt = (options.now?.() ?? new Date()).toISOString();
  if (input.provider === "SEC" && options.respectSchedule && await secCooldownActive(d1, syncStartedAt)) {
    return { ok: true, runs: [] };
  }
  let companies: CompanyRow[];
  if (input.companyId) {
    companies = [await getCompany(d1, input.companyId)];
  } else if (input.provider === "IR" || input.provider === "MEDIA") {
    const connectorTypes = input.provider === "IR"
      ? "'IR_RSS','IR_ATOM','IR_EVENT_RSS','IR_PRESENTATION_RSS','IR_PAGE'"
      : "'MEDIA_RSS','MEDIA_ATOM'";
    const rows = await d1.prepare(`SELECT DISTINCT c.id,c.ticker,c.company_name,c.website,c.investor_relations_url,c.cik,c.archived_at
      FROM research_companies c JOIN research_feed_subscriptions s ON s.company_id=c.id
      WHERE c.archived_at IS NULL AND s.connector_type IN (${connectorTypes}) AND s.is_enabled=1 AND s.deleted_at IS NULL
        ${options.excludeMarketHub ? `AND c.id<>'${MARKET_HUB_COMPANY_ID}'` : ""}
      ORDER BY c.ticker`).all<CompanyRow>();
    companies = rows.results;
  } else {
    const rows = await d1.prepare(`SELECT id,ticker,company_name,website,investor_relations_url,cik,archived_at
      FROM research_companies WHERE archived_at IS NULL AND id<>? ORDER BY ticker`).bind(MARKET_HUB_COMPANY_ID).all<CompanyRow>();
    companies = rows.results;
  }
  const runs: ResearchSyncRunResult[] = [];
  const secClient = input.provider === "SEC"
    ? new SecClient({ userAgent: options.secUserAgent ?? "", fetchImpl: options.fetchImpl })
    : undefined;
  for (const company of companies) {
    if (input.provider === "IR") await ensureKnownCompanyFeeds(d1, company, (options.now?.() ?? new Date()).toISOString());
    if (input.provider === "MEDIA") await ensureKnownMediaFeeds(d1, company, (options.now?.() ?? new Date()).toISOString());
    const companyRuns = input.provider === "SEC"
      ? await syncSec(company, options, secClient)
      : await syncFeedProvider(company, options, input.provider);
    runs.push(...companyRuns);
    if (input.provider === "SEC" && companyRuns.some((run) => run.status === "RATE_LIMITED")) {
      await applySecCooldown(d1, (options.now?.() ?? new Date()).toISOString());
      break;
    }
  }
  const recoveredCompanyIds = [...new Set(runs.filter((run) => run.status === "SUCCEEDED").map((run) => run.companyId))];
  if (recoveredCompanyIds.length) {
    const recoveredAt = (options.now?.() ?? new Date()).toISOString();
    const statements = recoveredCompanyIds.map((companyId) => d1.prepare(`UPDATE research_inbox_items
      SET status='ACKNOWLEDGED',read_at=COALESCE(read_at,?),acknowledged_at=?,updated_at=?
      WHERE company_id=? AND item_type='SOURCE_FAILURE' AND status='UNREAD' AND title LIKE ?`)
      .bind(recoveredAt, recoveredAt, recoveredAt, companyId, `${input.provider} %`));
    if (input.provider === "SEC") statements.push(d1.prepare(`UPDATE research_sources
      SET last_failure_at=NULL,failed_link_count=0,updated_at=? WHERE source_type='SEC' AND deleted_at IS NULL`).bind(recoveredAt));
    await d1.batch(statements);
  }
  if (runs.some((run) => run.status === "SUCCEEDED" || run.status === "PARTIAL")) {
    await ensureDetectedFutureActivities(options.now?.() ?? new Date(), input.companyId);
  }
  return { ok: runs.every((run) => run.status === "SUCCEEDED" || run.status === "PARTIAL"), runs };
}

export async function runMarketResearchSync(options: ResearchSyncOptions = {}): Promise<{
  ok: boolean;
  runs: ResearchSyncRunResult[];
  officialReleases: Awaited<ReturnType<typeof syncOfficialMarketReleases>>;
}> {
  await ensureResearchDatabase();
  const now = options.now?.() ?? new Date();
  await ensureMarketInformationFlow(now);
  const [officialReleases, result] = await Promise.all([
    syncOfficialMarketReleases(now, options.fetchImpl),
    runResearchSync({ provider: "MEDIA", companyId: MARKET_HUB_COMPANY_ID }, {
      ...options,
      maxDocuments: options.maxDocuments ?? 6,
    }),
  ]);
  return { ...result, officialReleases };
}

export async function getResearchSyncStatus(secUserAgentConfigured: boolean): Promise<{
  secConfigured: boolean;
  subscriptions: unknown[];
  recentRuns: unknown[];
}> {
  await ensureResearchDatabase();
  const d1 = getD1();
  const [subscriptions, recentRuns] = await Promise.all([
    d1.prepare(`SELECT id,company_id AS companyId,connector_type AS connectorType,feed_url AS feedUrl,is_enabled AS isEnabled,
      last_polled_at AS lastPolledAt,last_successful_at AS lastSuccessfulAt,next_poll_at AS nextPollAt,consecutive_failures AS consecutiveFailures
      FROM research_feed_subscriptions WHERE deleted_at IS NULL ORDER BY company_id,connector_type`).all(),
    d1.prepare(`SELECT id,subscription_id AS subscriptionId,company_id AS companyId,provider,status,discovered_count AS discoveredCount,
      imported_count AS importedCount,duplicate_count AS duplicateCount,failed_count AS failedCount,error_message AS errorMessage,
      started_at AS startedAt,completed_at AS completedAt FROM research_fetch_runs ORDER BY started_at DESC LIMIT 20`).all(),
  ]);
  return { secConfigured: secUserAgentConfigured, subscriptions: subscriptions.results, recentRuns: recentRuns.results };
}

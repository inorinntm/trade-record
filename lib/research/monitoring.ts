export type ResearchInboxSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

const MARKET_HUB_COMPANY_ID = "research-system-market";

export type ResearchDocumentSignalInput = {
  title: string;
  summary?: string | null;
  sourceLevel: "A" | "B" | "C" | "D" | "E";
  isPrimarySource: boolean;
  activityKind?: string | null;
  documentType?: string | null;
  tags?: string[];
};

export type ResearchDocumentSignal = {
  severity: ResearchInboxSeverity;
  reason: string;
  requiresAction: boolean;
};

const destructivePattern = /bankrupt|chapter\s*11|default|going concern|restatement|fraud|subpoena|investigation|sanction|recall|rejection|denial|terminated|resign|cyber(?:security)? incident|data breach|liquidity crisis|covenant breach/i;
const materialPattern = /earnings|quarterly results|annual results|financial results|guidance|outlook|forecast|revenue|margin|cash flow|acqui(?:sition|re)|merger|divest|offering|capital raise|dilution|debt|contract|customer|regulat|court|lawsuit|chief executive|\bceo\b|\bcfo\b|clinical|approval|production delay|supply constraint|export control|tariff/i;
const routinePattern = /promotion|discount|giveaway|gaming event|community event|podcast|award|sponsorship|holiday sale|games coming/i;
const majorSecForms = new Set(["10-K", "10-Q", "20-F", "6-K", "8-K", "S-1", "S-3", "SC 13D", "SC 13G"]);

export function classifyResearchDocumentSignal(input: ResearchDocumentSignalInput): ResearchDocumentSignal | null {
  const tags = input.tags ?? [];
  const text = `${input.title} ${input.summary ?? ""} ${tags.join(" ")}`;
  const secForm = tags.find((tag) => majorSecForms.has(tag.toUpperCase()))?.toUpperCase();
  const official = input.sourceLevel === "A" || input.isPrimarySource;

  if (official && destructivePattern.test(text)) {
    return { severity: "CRITICAL", reason: "可能破坏原有研究判断的官方或高影响事件", requiresAction: true };
  }
  if (destructivePattern.test(text)) {
    return { severity: "HIGH", reason: "潜在破坏性事件仍需等待原始来源确认", requiresAction: false };
  }
  if (input.activityKind === "EARNINGS" || input.documentType === "EARNINGS_RELEASE" || ["10-K", "10-Q", "20-F"].includes(secForm ?? "")) {
    return { severity: "HIGH", reason: "新的财报或定期报告需要在本轮研究中复核", requiresAction: official };
  }
  if (secForm || official && materialPattern.test(text)) {
    return { severity: "HIGH", reason: secForm ? `新增重要 SEC 文件 ${secForm}` : "公司官方披露包含可能影响基本面的事项", requiresAction: false };
  }
  if (input.sourceLevel === "B" && materialPattern.test(text)) {
    return { severity: "HIGH", reason: "高可信媒体报道包含潜在基本面变化，等待原始来源确认", requiresAction: false };
  }
  if (official && ["PRESENTATION", "CONFERENCE", "INVESTOR_EVENT", "TRANSCRIPT"].includes(input.documentType ?? "")) {
    return { severity: "MEDIUM", reason: "新增公司研究材料，值得在下一次复查时处理", requiresAction: false };
  }
  if (official && !routinePattern.test(text) && materialPattern.test(text)) {
    return { severity: "MEDIUM", reason: "新增可能影响公司研究状态的官方信息", requiresAction: false };
  }
  return null;
}

type InboxInsert = {
  companyId: string;
  itemType: "DOCUMENT" | "CLAIM" | "CLAIM_RELATION" | "RISK" | "CATALYST" | "SOURCE_FAILURE";
  severity: ResearchInboxSeverity;
  title: string;
  summary: string | null;
  reason: string;
  eventAt: string;
  documentId?: string | null;
  claimId?: string | null;
  claimRelationId?: string | null;
  catalystId?: string | null;
  riskId?: string | null;
  dedupeKey: string;
  requiresAction: boolean;
};

function inboxStatement(d1: D1Database, item: InboxInsert, now: string): D1PreparedStatement {
  return d1.prepare(`INSERT OR IGNORE INTO research_inbox_items
    (id,company_id,item_type,severity,title,summary,reason,event_at,document_id,claim_id,claim_relation_id,catalyst_id,risk_id,
     dedupe_key,status,requires_action,read_at,acknowledged_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'UNREAD',?,NULL,NULL,?,?)`)
    .bind(crypto.randomUUID(), item.companyId, item.itemType, item.severity, item.title.slice(0, 800), item.summary?.slice(0, 4_000) ?? null,
      item.reason.slice(0, 1_000), item.eventAt, item.documentId ?? null, item.claimId ?? null, item.claimRelationId ?? null,
      item.catalystId ?? null, item.riskId ?? null, item.dedupeKey, item.requiresAction ? 1 : 0, now, now);
}

async function runBatches(d1: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  for (let offset = 0; offset < statements.length; offset += 50) await d1.batch(statements.slice(offset, offset + 50));
}

export async function ensureMonitoringCheckpoints(d1: D1Database, now = new Date().toISOString()): Promise<void> {
  await d1.prepare(`INSERT OR IGNORE INTO research_monitoring_checkpoints
    (company_id,baseline_at,last_opened_at,last_reviewed_at,last_auto_sync_at,monitoring_status,created_at,updated_at)
    SELECT id,?,NULL,last_reviewed_at,NULL,'ACTIVE',?,? FROM research_companies
    WHERE archived_at IS NULL AND id <> ?`).bind(now, now, now, MARKET_HUB_COMPANY_ID).run();
}

export async function normalizeResearchInbox(d1: D1Database, now = new Date()): Promise<void> {
  const nowIso = now.toISOString();
  await d1.batch([
    d1.prepare(`UPDATE research_inbox_items AS i SET status='READ',requires_action=0,
      read_at=COALESCE(read_at,?),updated_at=?
      WHERE status='UNREAD' AND item_type IN ('DOCUMENT','CLAIM') AND EXISTS (
        SELECT 1 FROM research_monitoring_checkpoints c
        WHERE c.company_id=i.company_id AND datetime(i.event_at)<datetime(c.baseline_at)
      )`).bind(nowIso, nowIso),
    d1.prepare(`UPDATE research_inbox_items SET status='READ',requires_action=0,
      read_at=COALESCE(read_at,?),updated_at=?
      WHERE status='UNREAD' AND item_type='SOURCE_FAILURE' AND datetime(event_at)<datetime(?,'-24 hours')`).bind(nowIso, nowIso, nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET status='READ',requires_action=0,
      read_at=COALESCE(read_at,?),updated_at=? WHERE status='UNREAD' AND item_type='DOCUMENT' AND EXISTS (
        SELECT 1 FROM research_documents d WHERE d.id=i.document_id
          AND (d.tags LIKE '%424B2%' OR d.tags LIKE '%424B3%' OR d.tags LIKE '%424B5%')
      )`).bind(nowIso, nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET severity='HIGH',requires_action=CASE WHEN EXISTS (
        SELECT 1 FROM research_documents d WHERE d.id=i.document_id AND (d.is_primary_source=1 OR d.source_level_snapshot='A')
      ) THEN 1 ELSE 0 END,updated_at=? WHERE status='UNREAD' AND item_type='DOCUMENT' AND severity='CRITICAL'
      AND EXISTS (SELECT 1 FROM research_documents d WHERE d.id=i.document_id AND (
        d.activity_kind='EARNINGS' OR d.document_type='EARNINGS_RELEASE' OR d.tags LIKE '%10-Q%' OR d.tags LIKE '%10-K%' OR d.tags LIKE '%20-F%'
      ))`).bind(nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET severity='HIGH',requires_action=0,updated_at=?
      WHERE status='UNREAD' AND item_type='CLAIM' AND severity='CRITICAL' AND NOT EXISTS (
        SELECT 1 FROM research_claims q JOIN research_documents d ON d.id=q.document_id WHERE q.id=i.claim_id
          AND q.verification_status='VERIFIED' AND q.confidence>=80 AND COALESCE(q.evidence_quote,'')<>''
          AND (d.is_primary_source=1 OR d.source_level_snapshot='A' OR EXISTS (
            SELECT 1 FROM research_claim_sources cs WHERE cs.claim_id=COALESCE(q.canonical_claim_id,q.id)
              AND cs.deleted_at IS NULL AND (cs.is_original_source=1 OR cs.source_role='ORIGINAL')
          ))
      )`).bind(nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET status='READ',requires_action=0,
      read_at=COALESCE(read_at,?),updated_at=? WHERE status='UNREAD' AND item_type='CLAIM' AND EXISTS (
        SELECT 1 FROM research_claims q JOIN research_claims keeper
          ON keeper.company_id=q.company_id AND keeper.id<>q.id
          AND COALESCE(TRIM(keeper.evidence_quote),'')<>''
          AND LOWER(TRIM(keeper.evidence_quote))=LOWER(TRIM(q.evidence_quote))
          AND (datetime(keeper.updated_at)>datetime(q.updated_at) OR (keeper.updated_at=q.updated_at AND keeper.id>q.id))
        WHERE q.id=i.claim_id
      )`).bind(nowIso, nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET requires_action=0,updated_at=?
      WHERE status='UNREAD' AND requires_action=1 AND severity<>'CRITICAL'
        AND item_type<>'SOURCE_FAILURE' AND NOT (
          item_type='DOCUMENT' AND EXISTS (
            SELECT 1 FROM research_documents d WHERE d.id=i.document_id
              AND (d.is_primary_source=1 OR d.source_level_snapshot='A')
              AND (d.activity_kind='EARNINGS' OR d.document_type='EARNINGS_RELEASE'
                OR d.tags LIKE '%10-Q%' OR d.tags LIKE '%10-K%' OR d.tags LIKE '%20-F%')
          )
        )`).bind(nowIso),
    d1.prepare(`UPDATE research_inbox_items AS i SET severity=CASE WHEN (
        SELECT COUNT(*) FROM research_fetch_runs f WHERE f.company_id=i.company_id
          AND f.provider=substr(i.title,1,instr(i.title,' ')-1) AND f.status IN ('FAILED','RATE_LIMITED')
          AND datetime(f.started_at)>=datetime(?,'-24 hours')
      )>=3 THEN 'HIGH' ELSE 'MEDIUM' END,requires_action=CASE WHEN (
        SELECT COUNT(*) FROM research_fetch_runs f WHERE f.company_id=i.company_id
          AND f.provider=substr(i.title,1,instr(i.title,' ')-1) AND f.status IN ('FAILED','RATE_LIMITED')
          AND datetime(f.started_at)>=datetime(?,'-24 hours')
      )>=3 THEN 1 ELSE 0 END,updated_at=? WHERE status='UNREAD' AND item_type='SOURCE_FAILURE'`).bind(nowIso, nowIso, nowIso),
  ]);
}

export async function refreshResearchInbox(d1: D1Database, now = new Date()): Promise<void> {
  const nowIso = now.toISOString();
  await ensureMonitoringCheckpoints(d1, nowIso);
  // Historical backfills are useful in the archive, but they are not new changes.
  await normalizeResearchInbox(d1, now);
  const statements: D1PreparedStatement[] = [];
  const documents = await d1.prepare(`SELECT d.id,d.company_id AS companyId,d.title,d.summary,d.source_level_snapshot AS sourceLevel,
      d.is_primary_source AS isPrimarySource,d.activity_kind AS activityKind,d.document_type AS documentType,d.tags,
      d.duplicate_group_id AS duplicateGroupId,
      COALESCE(d.published_at,d.event_at,d.imported_at,d.created_at) AS eventAt
    FROM research_documents d JOIN research_monitoring_checkpoints c ON c.company_id=d.company_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key=CASE WHEN d.duplicate_group_id IS NOT NULL AND d.duplicate_group_id<>''
      THEN 'document-group:' || d.duplicate_group_id ELSE 'document:' || d.id END
    WHERE d.deleted_at IS NULL AND d.imported_at>c.baseline_at
      AND COALESCE(d.published_at,d.event_at,d.imported_at,d.created_at)>=c.baseline_at AND i.id IS NULL
    ORDER BY d.imported_at DESC LIMIT 250`).all<{
      id: string; companyId: string; title: string; summary: string | null; sourceLevel: "A" | "B" | "C" | "D" | "E";
      isPrimarySource: number; activityKind: string; documentType: string; tags: string; eventAt: string; duplicateGroupId: string | null;
    }>();
  for (const document of documents.results) {
    let tags: string[] = [];
    try { const parsed = JSON.parse(document.tags) as unknown; if (Array.isArray(parsed)) tags = parsed.filter((item): item is string => typeof item === "string"); } catch { tags = document.tags.split(","); }
    const signal = classifyResearchDocumentSignal({ ...document, isPrimarySource: Boolean(document.isPrimarySource), tags });
    if (!signal) continue;
    statements.push(inboxStatement(d1, {
      companyId: document.companyId, itemType: "DOCUMENT", severity: signal.severity, title: document.title,
      summary: document.summary, reason: signal.reason, eventAt: document.eventAt, documentId: document.id,
      dedupeKey: document.duplicateGroupId ? `document-group:${document.duplicateGroupId}` : `document:${document.id}`, requiresAction: signal.requiresAction,
    }, nowIso));
  }

  const claims = await d1.prepare(`SELECT q.id,q.company_id AS companyId,q.document_id AS documentId,q.claim_text AS title,
      q.canonical_claim_id AS canonicalClaimId,q.evidence_quote AS summary,q.materiality,q.verification_status AS verificationStatus,
      q.confidence,q.updated_at AS eventAt,d.is_primary_source AS documentIsPrimary,d.source_level_snapshot AS documentSourceLevel,
      EXISTS(SELECT 1 FROM research_claim_sources cs WHERE cs.claim_id=COALESCE(q.canonical_claim_id,q.id)
        AND cs.deleted_at IS NULL AND (cs.is_original_source=1 OR cs.source_role='ORIGINAL')) AS hasOriginalSource
    FROM research_claims q JOIN research_monitoring_checkpoints c ON c.company_id=q.company_id
    JOIN research_documents d ON d.id=q.document_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key='claim:' || COALESCE(q.canonical_claim_id,q.id)
    WHERE q.deleted_at IS NULL AND q.review_status IN ('CONFIRMED','EDITED') AND q.materiality IN ('CRITICAL','HIGH')
      AND q.updated_at>c.baseline_at AND COALESCE(d.published_at,d.event_at,d.imported_at,d.created_at)>=c.baseline_at
      AND i.id IS NULL ORDER BY q.updated_at DESC LIMIT 200`).all<{
      id: string; companyId: string; documentId: string; canonicalClaimId: string | null; title: string; summary: string | null;
      materiality: ResearchInboxSeverity; verificationStatus: string; confidence: number; eventAt: string;
      documentIsPrimary: number; documentSourceLevel: string; hasOriginalSource: number;
    }>();
  for (const claim of claims.results) {
    const evidenceReady = claim.verificationStatus === "VERIFIED" && claim.confidence >= 80
      && Boolean(claim.summary?.trim()) && (Boolean(claim.hasOriginalSource) || Boolean(claim.documentIsPrimary) || claim.documentSourceLevel === "A");
    const severity: ResearchInboxSeverity = claim.materiality === "CRITICAL" && evidenceReady ? "CRITICAL" : "HIGH";
    statements.push(inboxStatement(d1, {
      companyId: claim.companyId, itemType: "CLAIM", severity, title: claim.title, summary: claim.summary,
      reason: evidenceReady ? "已核验且有原始来源支撑的重要 Claim" : "高重要性 Claim，仍需核对原始来源与证据",
      eventAt: claim.eventAt, documentId: claim.documentId, claimId: claim.id,
      dedupeKey: `claim:${claim.canonicalClaimId || claim.id}`, requiresAction: severity === "CRITICAL",
    }, nowIso));
  }

  const relations = await d1.prepare(`SELECT r.id,r.relation_type AS relationType,r.explanation AS summary,r.confidence,r.updated_at AS eventAt,
      s.company_id AS companyId,s.id AS claimId,t.id AS targetClaimId,s.document_id AS documentId,s.claim_text AS sourceText,t.claim_text AS targetText
    FROM research_claim_relations r JOIN research_claims s ON s.id=r.source_claim_id JOIN research_claims t ON t.id=r.target_claim_id
    JOIN research_monitoring_checkpoints c ON c.company_id=s.company_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key='relation:' || r.relation_type || ':' || t.id
    WHERE r.deleted_at IS NULL AND r.review_status IN ('CONFIRMED','EDITED')
      AND r.relation_type IN ('CONTRADICTS','CORRECTS','UPDATES','SUPERSEDES') AND r.updated_at>c.baseline_at AND i.id IS NULL
    ORDER BY r.updated_at DESC LIMIT 150`).all<{
      id: string; relationType: string; summary: string | null; confidence: number; eventAt: string; companyId: string; claimId: string; targetClaimId: string;
      documentId: string; sourceText: string; targetText: string;
    }>();
  for (const relation of relations.results) {
    const actionRequired = (relation.relationType === "CONTRADICTS" || relation.relationType === "CORRECTS") && relation.confidence >= 80;
    statements.push(inboxStatement(d1, {
    companyId: relation.companyId, itemType: "CLAIM_RELATION", severity: actionRequired ? "CRITICAL" : "HIGH",
    title: `${relation.relationType}: ${relation.targetText}`, summary: relation.summary ?? relation.sourceText,
    reason: "已确认的 Claim 关系改变了旧信息的有效性", eventAt: relation.eventAt, documentId: relation.documentId,
    claimId: relation.claimId, claimRelationId: relation.id, dedupeKey: `relation:${relation.relationType}:${relation.targetClaimId}`,
    requiresAction: actionRequired,
  }, nowIso));
  }

  const risks = await d1.prepare(`SELECT r.id,r.company_id AS companyId,r.title,r.description AS summary,r.severity,r.trend,r.updated_at AS eventAt
    FROM research_risks r JOIN research_monitoring_checkpoints c ON c.company_id=r.company_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key='risk:' || r.id || ':' || r.updated_at
    WHERE r.deleted_at IS NULL AND r.status='ACTIVE' AND r.severity IN ('CRITICAL','HIGH') AND r.updated_at>c.baseline_at AND i.id IS NULL
    ORDER BY r.updated_at DESC LIMIT 100`).all<{
      id: string; companyId: string; title: string; summary: string; severity: ResearchInboxSeverity; trend: string; eventAt: string;
    }>();
  for (const risk of risks.results) statements.push(inboxStatement(d1, {
    companyId: risk.companyId, itemType: "RISK", severity: risk.severity, title: risk.title, summary: risk.summary,
    reason: `高严重度 Risk 当前趋势为 ${risk.trend}`, eventAt: risk.eventAt, riskId: risk.id,
    dedupeKey: `risk:${risk.id}:${risk.eventAt}`, requiresAction: risk.severity === "CRITICAL" || risk.trend === "INCREASING",
  }, nowIso));

  const horizon = new Date(now.getTime() + 14 * 86_400_000).toISOString();
  const catalysts = await d1.prepare(`SELECT x.id,x.company_id AS companyId,x.title,x.description AS summary,x.importance AS severity,
      COALESCE(x.expected_date,x.created_at) AS eventAt FROM research_catalysts x
    JOIN research_monitoring_checkpoints c ON c.company_id=x.company_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key='catalyst:' || x.id || ':' || COALESCE(x.expected_date,'unscheduled')
    WHERE x.deleted_at IS NULL AND x.status IN ('UPCOMING','UNKNOWN') AND x.importance IN ('CRITICAL','HIGH')
      AND x.expected_date IS NOT NULL AND date(x.expected_date)>=date(?) AND date(x.expected_date)<=date(?) AND i.id IS NULL
    ORDER BY x.expected_date LIMIT 100`).bind(nowIso, horizon).all<{
      id: string; companyId: string; title: string; summary: string; severity: ResearchInboxSeverity; eventAt: string;
    }>();
  for (const catalyst of catalysts.results) statements.push(inboxStatement(d1, {
    companyId: catalyst.companyId, itemType: "CATALYST", severity: catalyst.severity, title: catalyst.title, summary: catalyst.summary,
    reason: "未来14天内的高重要性研究事件", eventAt: catalyst.eventAt, catalystId: catalyst.id,
    dedupeKey: `catalyst:${catalyst.id}:${catalyst.eventAt}`, requiresAction: catalyst.severity === "CRITICAL" && new Date(catalyst.eventAt).getTime() <= now.getTime() + 7 * 86_400_000,
  }, nowIso));

  const failures = await d1.prepare(`SELECT f.id,f.company_id AS companyId,f.provider,f.error_message AS summary,f.started_at AS eventAt
    FROM research_fetch_runs f JOIN research_monitoring_checkpoints c ON c.company_id=f.company_id
    LEFT JOIN research_inbox_items i ON i.dedupe_key='fetch:' || f.company_id || ':' || f.provider || ':' || substr(f.started_at,1,10)
    WHERE f.status IN ('FAILED','RATE_LIMITED') AND f.started_at>c.baseline_at AND i.id IS NULL
    ORDER BY f.started_at DESC LIMIT 50`).all<{ id: string; companyId: string; provider: string; summary: string | null; eventAt: string }>();
  for (const failure of failures.results) {
    const recentFailureCount = await d1.prepare(`SELECT COUNT(*) AS count FROM research_fetch_runs
      WHERE company_id=? AND provider=? AND status IN ('FAILED','RATE_LIMITED') AND datetime(started_at)>=datetime(?,'-24 hours')`)
      .bind(failure.companyId, failure.provider, failure.eventAt).first<{ count: number }>();
    const repeated = Number(recentFailureCount?.count ?? 0) >= 3;
    statements.push(inboxStatement(d1, {
      companyId: failure.companyId, itemType: "SOURCE_FAILURE", severity: repeated ? "HIGH" : "MEDIUM", title: `${failure.provider} 信息源更新失败`,
      summary: failure.summary, reason: repeated ? "24 小时内连续失败，需要检查来源健康" : "单次同步失败；系统会按计划重试",
      eventAt: failure.eventAt, dedupeKey: `fetch:${failure.companyId}:${failure.provider}:${failure.eventAt.slice(0, 10)}`, requiresAction: repeated,
    }, nowIso));
  }

  if (statements.length) await runBatches(d1, statements);
}

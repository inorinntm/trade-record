import { getD1 } from "../../db";
import { sha256Hex } from "./connectors/sec";
import { getAllExpectedActivityPresets, type ExpectedActivityPreset } from "./expected-activity-presets";

const EXPECTED_ACTIVITY_SOURCE_ID = "research-source-calendar-estimates";

function rawCalendarEvidence(activity: ExpectedActivityPreset): string {
  return [
    "Research calendar estimate — not an official event-date announcement.",
    activity.summary,
    `Estimated center date: ${activity.estimatedCenterDate}`,
    `Expected window: ${activity.windowStart.slice(0, 10)} to ${activity.windowEnd.slice(0, 10)}`,
    `Official IR calendar: ${activity.officialUrl}`,
    `Official company evidence that the reporting quarter is active: ${activity.officialEvidenceUrl}`,
    `Market-date estimate: ${activity.marketEvidenceUrl}`,
    `Last verified: ${activity.lastVerifiedAt}`,
  ].join("\n");
}

export async function ensureExpectedResearchActivities(asOf = new Date()): Promise<void> {
  const d1 = getD1();
  const now = asOf.toISOString();
  const companies = await d1.prepare(`SELECT id,ticker FROM research_companies
    WHERE archived_at IS NULL ORDER BY ticker`).all<{ id: string; ticker: string }>();
  const relevantCompanies = companies.results.map((company) => ({
    ...company,
    activities: getAllExpectedActivityPresets(company.ticker),
  })).filter((company) => company.activities.length > 0);
  if (!relevantCompanies.length) return;

  await d1.prepare(`INSERT INTO research_sources
    (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
    VALUES (?,'Research Calendar Estimate',NULL,'RESEARCH','C',65,
      'System-maintained event windows. Exact dates remain unconfirmed until a primary source publishes them.',1,0,?,?,NULL)
    ON CONFLICT(id) DO UPDATE SET is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
    .bind(EXPECTED_ACTIVITY_SOURCE_ID, now, now).run();

  for (const company of relevantCompanies) {
    for (const activity of company.activities) {
      const externalId = `expected:${activity.ticker}:${activity.eventKey}`;
      const existing = await d1.prepare(`SELECT id,event_at AS eventAt,event_end_at AS eventEndAt,title,summary,deleted_at AS deletedAt
        FROM research_documents WHERE source_id=? AND external_id=? LIMIT 1`)
        .bind(EXPECTED_ACTIVITY_SOURCE_ID, externalId)
        .first<{ id: string; eventAt: string | null; eventEndAt: string | null; title: string; summary: string | null; deletedAt: string | null }>();
      const confirmed = await d1.prepare(`SELECT id FROM research_documents WHERE company_id=? AND activity_kind=?
        AND date_confidence='CONFIRMED' AND deleted_at IS NULL AND external_id<>?
        AND event_at>=? AND event_at<=? LIMIT 1`)
        .bind(company.id, activity.activityKind, externalId, activity.windowStart, activity.windowEnd)
        .first<{ id: string }>();
      const expired = Date.parse(activity.windowEnd) < asOf.getTime();
      if (expired && !confirmed) {
        if (existing && !existing.deletedAt) {
          await d1.batch([
            d1.prepare("UPDATE research_documents SET deleted_at=?,updated_at=? WHERE id=?").bind(now, now, existing.id),
            d1.prepare(`INSERT INTO research_audit_logs
              (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
              VALUES (?,'Document',?,'EXPECTED_ACTIVITY_EXPIRED',?,?,'SYSTEM','research-calendar',?)`)
              .bind(crypto.randomUUID(), existing.id, JSON.stringify({ windowEnd: activity.windowEnd }),
                JSON.stringify({ archived: true, reason: "Expected window passed without a confirmed event." }), now),
          ]);
        }
        continue;
      }
      if (confirmed) {
        if (existing && !existing.deletedAt) {
          await d1.batch([
            d1.prepare("UPDATE research_documents SET deleted_at=?,updated_at=? WHERE id=?").bind(now, now, existing.id),
            d1.prepare(`INSERT INTO research_audit_logs
              (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
              VALUES (?,'Document',?,'EXPECTED_ACTIVITY_SUPERSEDED',?,?,'SYSTEM','research-calendar',?)`)
              .bind(crypto.randomUUID(), existing.id, JSON.stringify({ dateConfidence: "EXPECTED" }),
                JSON.stringify({ confirmedDocumentId: confirmed.id }), now),
          ]);
        }
        continue;
      }

      const rawText = rawCalendarEvidence(activity);
      const contentHash = await sha256Hex(rawText);
      const tags = JSON.stringify(["live", "expected-event", "calendar-placeholder", "windowed-date", activity.activityKind.toLowerCase()]);
      if (!existing) {
        const documentId = `research-expected:${company.id}:${activity.eventKey}`;
        await d1.batch([
          d1.prepare(`INSERT INTO research_documents
            (id,company_id,source_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
             imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,
             processing_status,review_status,is_primary_source,access_mode,tags,created_at,updated_at,deleted_at)
            VALUES (?,?,?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,'COMPLETED','CONFIRMED',0,'LINK_ONLY',?,?,?,NULL)`)
            .bind(documentId, company.id, EXPECTED_ACTIVITY_SOURCE_ID, activity.title, activity.officialUrl, activity.officialUrl,
              "Research calendar", activity.windowStart, activity.windowEnd, activity.activityKind, "EXPECTED", now, now,
              rawText, activity.summary, activity.documentType, "C", "zh-CN", contentHash, externalId, tags, now, now),
          d1.prepare(`INSERT INTO research_audit_logs
            (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
            VALUES (?,'Document',?,'EXPECTED_ACTIVITY_CREATED',NULL,?,'SYSTEM','research-calendar',?)`)
            .bind(crypto.randomUUID(), documentId, JSON.stringify({ ticker: activity.ticker, eventKey: activity.eventKey,
              windowStart: activity.windowStart, windowEnd: activity.windowEnd, estimatedCenterDate: activity.estimatedCenterDate }), now),
        ]);
      } else if (existing.eventAt !== activity.windowStart || existing.eventEndAt !== activity.windowEnd
        || existing.title !== activity.title || existing.summary !== activity.summary || existing.deletedAt) {
        await d1.prepare(`UPDATE research_documents SET title=?,url=?,canonical_url=?,event_at=?,event_end_at=?,activity_kind=?,
          date_confidence='EXPECTED',raw_text=?,summary=?,document_type=?,source_level_snapshot='C',content_hash=?,tags=?,
          deleted_at=NULL,updated_at=? WHERE id=?`)
          .bind(activity.title, activity.officialUrl, activity.officialUrl, activity.windowStart, activity.windowEnd,
            activity.activityKind, rawText, activity.summary, activity.documentType, contentHash, tags, now, existing.id).run();
      }
    }
  }
}

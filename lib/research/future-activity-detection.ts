import { sha256Hex } from "./connectors/sec";

export type FutureActivityKind = "EARNINGS" | "CONFERENCE" | "ANNUAL_MEETING" | "INVESTOR_EVENT" | "PRODUCT_EVENT";

export type DetectedFutureActivity = {
  activityKind: FutureActivityKind;
  documentType: "EARNINGS_RELEASE" | "CONFERENCE" | "INVESTOR_EVENT" | "PRESS_RELEASE";
  eventAt: string;
  eventDate: string;
  dateConfidence: "CONFIRMED" | "EXPECTED";
  evidenceQuote: string;
  eventTimeZone: string | null;
  hasExplicitTime: boolean;
  directEventDocument: boolean;
};

type DetectionInput = {
  title: string;
  url?: string | null;
  summary?: string | null;
  text?: string | null;
  publishedAt?: string | null;
  sourceLevel: "A" | "B" | "C" | "D" | "E";
  isPrimarySource: boolean;
  now?: Date;
};

type StoredDocument = {
  id: string;
  companyId: string;
  sourceId: string;
  title: string;
  url: string | null;
  canonicalUrl: string | null;
  author: string | null;
  publishedAt: string | null;
  eventAt: string | null;
  activityKind: string;
  documentType: string;
  dateConfidence: string;
  sourceLevel: "A" | "B" | "C" | "D" | "E";
  isPrimarySource: number;
  rawText: string;
  summary: string | null;
  tags: string;
};

type DateCandidate = {
  year: number;
  month: number;
  day: number;
  index: number;
  matchedText: string;
};

const DETECTED_ACTIVITY_SOURCE_ID = "research-source-event-detector";
const levelRank = { A: 5, B: 4, C: 3, D: 2, E: 1 } as const;
const monthNumbers: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

function materialActivityKind(value: string): FutureActivityKind | null {
  if (/\b(?:earnings|financial results|quarterly results|results for (?:the )?(?:first|second|third|fourth|[1-4](?:st|nd|rd|th)) quarter|earnings conference call)\b|财报|业绩发布|业绩电话会/i.test(value)) return "EARNINGS";
  if (/\b(?:annual|shareholder|stockholder) meeting\b|年度股东大会|股东大会/i.test(value)) return "ANNUAL_MEETING";
  if (/\b(?:investor day|analyst day|capital markets day)\b|投资者日|分析师日/i.test(value)) return "INVESTOR_EVENT";
  if (/\b(?:conference|fireside chat|keynote|roadshow)\b|投资者会议|炉边谈话|主题演讲/i.test(value)) return "CONFERENCE";
  if (/\b(?:product launch|launch event|developer conference|gtc)\b|产品发布|开发者大会/i.test(value)) return "PRODUCT_EVENT";
  return null;
}

function documentType(kind: FutureActivityKind): DetectedFutureActivity["documentType"] {
  if (kind === "EARNINGS") return "EARNINGS_RELEASE";
  if (kind === "CONFERENCE") return "CONFERENCE";
  if (kind === "ANNUAL_MEETING" || kind === "INVESTOR_EVENT") return "INVESTOR_EVENT";
  return "PRESS_RELEASE";
}

function validDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function collectDateCandidates(value: string, publishedAt?: string | null): DateCandidate[] {
  const candidates: DateCandidate[] = [];
  const add = (year: number, month: number, day: number, index: number, matchedText: string) => {
    if (year >= 2020 && year <= 2100 && validDate(year, month, day)) candidates.push({ year, month, day, index, matchedText });
  };
  for (const match of value.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    add(Number(match[1]), Number(match[2]), Number(match[3]), match.index ?? 0, match[0]);
  }
  for (const match of value.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/g)) {
    add(Number(match[3]), Number(match[1]), Number(match[2]), match.index ?? 0, match[0]);
  }
  for (const match of value.matchAll(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/gi)) {
    add(Number(match[3]), monthNumbers[match[1].toLowerCase()], Number(match[2]), match.index ?? 0, match[0]);
  }
  for (const match of value.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(20\d{2})\b/gi)) {
    add(Number(match[3]), monthNumbers[match[2].toLowerCase()], Number(match[1]), match.index ?? 0, match[0]);
  }
  for (const match of value.matchAll(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)) {
    add(Number(match[1]), Number(match[2]), Number(match[3]), match.index ?? 0, match[0]);
  }
  const published = publishedAt ? new Date(publishedAt) : null;
  if (published && Number.isFinite(published.getTime())) {
    for (const match of value.matchAll(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!,?\s*20\d{2})/gi)) {
      const month = monthNumbers[match[1].toLowerCase()];
      const day = Number(match[2]);
      let year = published.getUTCFullYear();
      const sameYear = Date.UTC(year, month - 1, day, 12);
      if (sameYear < published.getTime() - 45 * 86_400_000) year += 1;
      add(year, month, day, match.index ?? 0, match[0]);
    }
  }
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = `${candidate.year}-${candidate.month}-${candidate.day}-${candidate.index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function timeZoneDetails(label: string | undefined, month: number): { zone: string | null; offsetHours: number } {
  const normalized = label?.toUpperCase();
  const daylight = month >= 4 && month <= 10;
  if (["PT", "PST", "PDT"].includes(normalized || "")) return { zone: "America/Los_Angeles", offsetHours: normalized === "PST" ? -8 : normalized === "PDT" || daylight ? -7 : -8 };
  if (["ET", "EST", "EDT"].includes(normalized || "")) return { zone: "America/New_York", offsetHours: normalized === "EST" ? -5 : normalized === "EDT" || daylight ? -4 : -5 };
  if (["CT", "CST", "CDT"].includes(normalized || "")) return { zone: "America/Chicago", offsetHours: normalized === "CST" ? -6 : normalized === "CDT" || daylight ? -5 : -6 };
  if (["MT", "MST", "MDT"].includes(normalized || "")) return { zone: "America/Denver", offsetHours: normalized === "MST" ? -7 : normalized === "MDT" || daylight ? -6 : -7 };
  if (["UTC", "GMT"].includes(normalized || "")) return { zone: "UTC", offsetHours: 0 };
  return { zone: null, offsetHours: 0 };
}

function candidateInstant(candidate: DateCandidate, context: string): { iso: string; zone: string | null; hasTime: boolean } {
  const afterDate = context.slice(candidate.index + candidate.matchedText.length, candidate.index + candidate.matchedText.length + 80);
  const time = afterDate.match(/^\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*(PT|PST|PDT|ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|UTC|GMT)?/i);
  if (!time) return { iso: new Date(Date.UTC(candidate.year, candidate.month - 1, candidate.day, 12)).toISOString(), zone: null, hasTime: false };
  let hour = Number(time[1]) % 12;
  if (time[3].toUpperCase() === "PM") hour += 12;
  const minute = Number(time[2] || 0);
  const details = timeZoneDetails(time[4], candidate.month);
  const utc = Date.UTC(candidate.year, candidate.month - 1, candidate.day, hour - details.offsetHours, minute);
  return { iso: new Date(utc).toISOString(), zone: details.zone, hasTime: true };
}

function evidenceAround(value: string, candidate: DateCandidate): string {
  const start = Math.max(0, candidate.index - 140);
  const end = Math.min(value.length, candidate.index + candidate.matchedText.length + 180);
  return value.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 500);
}

function detectMaterialActivity(input: DetectionInput, futureOnly: boolean): DetectedFutureActivity | null {
  const now = input.now ?? new Date();
  const titleAndSummary = `${input.title}\n${input.summary || ""}`;
  const combined = `${titleAndSummary}\n${(input.text || "").slice(0, 120_000)}`;
  const kind = materialActivityKind(combined);
  if (!kind) return null;
  const candidates = collectDateCandidates(combined, input.publishedAt).filter((candidate) => {
    const horizon = Date.UTC(candidate.year, candidate.month - 1, candidate.day) - now.getTime();
    return horizon >= -730 * 86_400_000 && horizon <= 730 * 86_400_000;
  });
  if (!candidates.length) return null;
  const keyword = kind === "EARNINGS" ? /earnings|financial results|quarterly results|财报|业绩/i
    : kind === "PRODUCT_EVENT" ? /launch|developer conference|gtc|产品发布|开发者大会/i
      : /conference|meeting|investor day|fireside|keynote|会议|股东大会|投资者日/i;
  const headlineHasEvent = materialActivityKind(titleAndSummary) === kind;
  const ranked = candidates.map((candidate) => {
    const nearby = combined.slice(Math.max(0, candidate.index - 180), candidate.index + candidate.matchedText.length + 180);
    const inHeadline = candidate.index <= titleAndSummary.length;
    const instant = candidateInstant(candidate, combined);
    const keywordNearby = keyword.test(nearby);
    const nonEventDate = /\b(?:replay|recording|archive)\b[\s\S]{0,120}\b(?:available|until|through|expire|expires)\b|\bavailable\s+until\b/i.test(nearby);
    return { candidate, instant, eligible: !nonEventDate && (keywordNearby || inHeadline && headlineHasEvent),
      score: (keywordNearby ? 30 : 0) + (inHeadline ? 20 : 0) + (instant.hasTime ? 25 : 0) - candidate.index / 100_000 };
  }).filter((candidate) => candidate.eligible).sort((a, b) => b.score - a.score || a.candidate.index - b.candidate.index);
  if (!ranked.length) return null;
  const { candidate, instant } = ranked[0];
  const eventDate = `${candidate.year}-${String(candidate.month).padStart(2, "0")}-${String(candidate.day).padStart(2, "0")}`;
  if (futureOnly && Date.parse(instant.iso) <= now.getTime()) return null;
  const official = input.sourceLevel === "A" && input.isPrimarySource;
  const directEventDocument = official && (/event-details|events-and-presentations|webcast|conference-call/i.test(input.url || "") || keyword.test(input.title));
  return {
    activityKind: kind,
    documentType: documentType(kind),
    eventAt: instant.iso,
    eventDate,
    dateConfidence: official ? "CONFIRMED" : "EXPECTED",
    evidenceQuote: evidenceAround(combined, candidate),
    eventTimeZone: instant.zone,
    hasExplicitTime: instant.hasTime,
    directEventDocument,
  };
}

export function detectFutureActivity(input: DetectionInput): DetectedFutureActivity | null {
  return detectMaterialActivity(input, true);
}

function parseTags(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function detectedTags(existing: string[], detected: DetectedFutureActivity): string[] {
  return [...new Set([
    ...existing,
    "future-activity-detected",
    "content-inspected",
    detected.eventTimeZone ? `event-timezone:${detected.eventTimeZone}` : null,
    detected.hasExplicitTime ? "event-has-time" : null,
  ].filter((item): item is string => Boolean(item)))];
}

function eventLabel(kind: FutureActivityKind): string {
  return ({ EARNINGS: "财报与业绩电话会", CONFERENCE: "投资者会议", ANNUAL_MEETING: "股东大会", INVESTOR_EVENT: "投资者活动", PRODUCT_EVENT: "产品活动" })[kind];
}

export async function ensureDetectedFutureActivities(asOf = new Date(), companyId?: string): Promise<number> {
  const { getD1 } = await import("../../db");
  const d1 = getD1();
  const now = asOf.toISOString();
  const cutoff = new Date(asOf.getTime() - 120 * 86_400_000).toISOString();
  const rows = await d1.prepare(`SELECT id,company_id AS companyId,source_id AS sourceId,title,url,canonical_url AS canonicalUrl,author,
      published_at AS publishedAt,event_at AS eventAt,activity_kind AS activityKind,document_type AS documentType,
      date_confidence AS dateConfidence,source_level_snapshot AS sourceLevel,is_primary_source AS isPrimarySource,
      raw_text AS rawText,summary,tags
    FROM research_documents
    WHERE deleted_at IS NULL AND source_id<>? AND tags NOT LIKE '%derived-future-activity%'
      AND COALESCE(published_at,imported_at)>=? AND (? IS NULL OR company_id=?)
    ORDER BY CASE source_level_snapshot WHEN 'A' THEN 0 WHEN 'B' THEN 1 WHEN 'C' THEN 2 WHEN 'D' THEN 3 ELSE 4 END,
      COALESCE(published_at,imported_at) DESC LIMIT 400`)
    .bind(DETECTED_ACTIVITY_SOURCE_ID, cutoff, companyId ?? null, companyId ?? null).all<StoredDocument>();
  const confirmedEvents = new Set<string>();
  let detectorSourceReady = false;
  let changes = 0;
  for (const document of rows.results) {
    const detectionInput: DetectionInput = {
      title: document.title,
      url: document.canonicalUrl || document.url,
      summary: document.summary,
      text: document.rawText,
      publishedAt: document.publishedAt,
      sourceLevel: document.sourceLevel,
      isPrimarySource: Boolean(document.isPrimarySource),
      now: asOf,
    };
    const detected = detectFutureActivity(detectionInput);
    if (!detected) {
      const currentTags = parseTags(document.tags);
      const storedAsFuture = document.eventAt && Date.parse(document.eventAt) > asOf.getTime();
      if (storedAsFuture && currentTags.includes("future-activity-detected")) {
        const historical = detectMaterialActivity(detectionInput, false);
        const historicalAt = historical && Date.parse(historical.eventAt) <= asOf.getTime() ? historical.eventAt : null;
        const publishedAt = document.publishedAt && Date.parse(document.publishedAt) <= asOf.getTime() ? document.publishedAt : null;
        const replayFalsePositive = /\breplay\b[\s\S]{0,160}\bavailable\s+until\b/i.test(document.rawText);
        const correctedAt = historicalAt ?? (replayFalsePositive ? publishedAt : null);
        if (correctedAt) {
          const correctedTags = [...new Set(currentTags.filter((tag) => tag !== "future-activity-detected").concat("activity-date-corrected"))];
          await d1.batch([
            d1.prepare(`UPDATE research_documents SET event_at=?,event_end_at=NULL,activity_kind=?,document_type=?,date_confidence=?,
              tags=?,updated_at=? WHERE id=?`).bind(correctedAt, historical?.activityKind ?? document.activityKind,
                historical?.documentType ?? document.documentType, historical?.dateConfidence ?? document.dateConfidence,
                JSON.stringify(correctedTags), now, document.id),
            d1.prepare(`INSERT INTO research_audit_logs
              (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
              VALUES (?,'Document',?,'FALSE_FUTURE_ACTIVITY_CORRECTED',?,?,'SYSTEM','content-inspection',?)`)
              .bind(crypto.randomUUID(), document.id, JSON.stringify({ eventAt: document.eventAt }),
                JSON.stringify({ eventAt: correctedAt, reason: "Past event date outranks replay/archive expiry date." }), now),
          ]);
          changes += 1;
        }
      }
      continue;
    }
    const eventKey = `${document.companyId}:${detected.activityKind}:${detected.eventDate}`;
    const derivedExternalId = `detected-future:${eventKey}`;
    if (detected.directEventDocument) {
      const tags = detectedTags(parseTags(document.tags), detected);
      if (document.eventAt !== detected.eventAt || document.activityKind !== detected.activityKind || document.documentType !== detected.documentType || document.dateConfidence !== "CONFIRMED") {
        await d1.batch([
          d1.prepare(`UPDATE research_documents SET event_at=?,event_end_at=NULL,activity_kind=?,document_type=?,date_confidence='CONFIRMED',
            tags=?,updated_at=? WHERE id=?`).bind(detected.eventAt, detected.activityKind, detected.documentType, JSON.stringify(tags), now, document.id),
          d1.prepare(`INSERT INTO research_audit_logs
            (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
            VALUES (?,'Document',?,'FUTURE_ACTIVITY_DETECTED',?,?,'SYSTEM','content-inspection',?)`)
            .bind(crypto.randomUUID(), document.id, JSON.stringify({ eventAt: document.eventAt, activityKind: document.activityKind }),
              JSON.stringify({ eventAt: detected.eventAt, activityKind: detected.activityKind, evidenceQuote: detected.evidenceQuote }), now),
          d1.prepare("UPDATE research_documents SET deleted_at=?,updated_at=? WHERE source_id=? AND external_id=? AND deleted_at IS NULL")
            .bind(now, now, DETECTED_ACTIVITY_SOURCE_ID, derivedExternalId),
        ]);
        changes += 1;
      }
      confirmedEvents.add(eventKey);
      continue;
    }
    if (confirmedEvents.has(eventKey) || levelRank[document.sourceLevel] < levelRank.B) continue;
    const sourceTitle = document.title.replace(/^\s*\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\s*[:：-]?\s*/, "").trim();
    const title = `${eventLabel(detected.activityKind)} · ${sourceTitle}`.slice(0, 500);
    const summary = `系统阅读《${document.title}》后识别到 ${detected.eventDate} 的${eventLabel(detected.activityKind)}。该日期来自${document.sourceLevel}级非官方来源，按“预计”展示，等待公司 IR 或监管文件确认。`;
    const rawText = `${summary}\nEvidence: ${detected.evidenceQuote}\nSource document: ${document.id}`;
    const contentHash = await sha256Hex(rawText);
    const derivedId = `research-detected:${document.companyId}:${detected.activityKind}:${detected.eventDate}`;
    const tags = detectedTags(["live", "expected-event", "derived-future-activity", detected.activityKind.toLowerCase()], detected);
    if (!detectorSourceReady) {
      await d1.prepare(`INSERT INTO research_sources
        (id,name,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
        VALUES (?,'Research Event Detection','RESEARCH','C',65,
          'Deterministic, non-AI event extraction. Every event links to the inspected source document.',1,0,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(DETECTED_ACTIVITY_SOURCE_ID, now, now).run();
      detectorSourceReady = true;
    }
    const existing = await d1.prepare("SELECT id,source_level_snapshot AS sourceLevel FROM research_documents WHERE source_id=? AND external_id=? LIMIT 1")
      .bind(DETECTED_ACTIVITY_SOURCE_ID, derivedExternalId).first<{ id: string; sourceLevel: keyof typeof levelRank }>();
    if (!existing || levelRank[document.sourceLevel] >= levelRank[existing.sourceLevel]) {
      await d1.prepare(`INSERT INTO research_documents
        (id,company_id,source_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
         imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,
         original_source_document_id,processing_status,review_status,is_primary_source,access_mode,tags,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,NULL,?,'EXPECTED',?,?,?,?,?,?,?,?,?,?,'COMPLETED','CONFIRMED',0,'LINK_ONLY',?,?,?,NULL)
        ON CONFLICT(source_id,external_id) DO UPDATE SET title=excluded.title,url=excluded.url,canonical_url=excluded.canonical_url,
          author=excluded.author,published_at=excluded.published_at,event_at=excluded.event_at,activity_kind=excluded.activity_kind,
          raw_text=excluded.raw_text,summary=excluded.summary,document_type=excluded.document_type,
          source_level_snapshot=excluded.source_level_snapshot,content_hash=excluded.content_hash,
          original_source_document_id=excluded.original_source_document_id,tags=excluded.tags,deleted_at=NULL,updated_at=excluded.updated_at`)
        .bind(derivedId, document.companyId, DETECTED_ACTIVITY_SOURCE_ID, title, document.url, document.canonicalUrl, document.author,
          document.publishedAt, detected.eventAt, detected.activityKind, now, now, rawText, summary, detected.documentType,
          document.sourceLevel, "zh-CN", contentHash, derivedExternalId, document.id, JSON.stringify(tags), now, now).run();
      await d1.prepare(`UPDATE research_documents SET deleted_at=?,updated_at=?
        WHERE company_id=? AND source_id='research-source-calendar-estimates' AND activity_kind=? AND date_confidence='EXPECTED'
          AND deleted_at IS NULL AND event_at<=? AND COALESCE(event_end_at,event_at)>=?`)
        .bind(now, now, document.companyId, detected.activityKind, detected.eventAt, detected.eventAt).run();
      changes += 1;
    }
  }
  return changes;
}

import { getD1 } from "../../db";
import { normalizeClaimText } from "./domain";
import {
  extractHtmlText,
  normalizeExtractedText,
  sha256Hex,
  type FetchLike,
} from "./connectors/sec";
import {
  buildCpiReleaseSummary,
  CPI_JUNE_2026_OFFICIAL_EXCERPT,
  parseCpiReleaseText,
  type CpiReleaseSnapshot,
} from "./macro-release";

export const MARKET_HUB_COMPANY_ID = "research-system-market";
export const MARKET_HUB_TAG = "system-market-hub";

type MarketEventPreset = {
  id: string;
  title: string;
  summary: string;
  category: "INFLATION" | "CENTRAL_BANK" | "GROWTH" | "LABOR" | "CONSUMER" | "HOUSING";
  importance: "CRITICAL" | "HIGH" | "MEDIUM";
  eventAt: string;
  eventEndAt?: string;
  sourceId: string;
  sourceName: string;
  sourceDomain: string;
  sourceUrl: string;
  lastVerifiedAt: string;
  release?: {
    releasedAt: string;
    title: string;
    sourceUrl: string;
    rawText: string;
  };
};

const marketEvents: MarketEventPreset[] = [
  {
    id: "us-cpi-2026-06",
    title: "美国 6 月 CPI 发布",
    summary: "BLS 将发布 2026 年 6 月消费者价格指数。通胀路径会影响利率预期、美元、长久期资产与风险偏好。",
    category: "INFLATION", importance: "CRITICAL", eventAt: "2026-07-14T12:30:00.000Z",
    sourceId: "research-source-bls", sourceName: "U.S. Bureau of Labor Statistics", sourceDomain: "bls.gov",
    sourceUrl: "https://www.bls.gov/schedule/news_release/cpi.htm", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
    release: {
      releasedAt: "2026-07-14T12:30:00.000Z",
      title: "美国 6 月 CPI：同比 3.5%，环比 -0.4%",
      sourceUrl: "https://www.bls.gov/news.release/cpi.t01.htm",
      rawText: CPI_JUNE_2026_OFFICIAL_EXCERPT,
    },
  },
  {
    id: "us-ppi-2026-06",
    title: "美国 6 月 PPI 发布",
    summary: "BLS 将发布 2026 年 6 月生产者价格指数，用于观察企业投入成本和上游通胀压力。",
    category: "INFLATION", importance: "HIGH", eventAt: "2026-07-15T12:30:00.000Z",
    sourceId: "research-source-bls", sourceName: "U.S. Bureau of Labor Statistics", sourceDomain: "bls.gov",
    sourceUrl: "https://www.bls.gov/schedule/2026/", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "fed-beige-book-2026-07",
    title: "美联储褐皮书",
    summary: "美联储将发布地区经济状况褐皮书，为 7 月 FOMC 提供增长、就业、价格与企业活动背景。",
    category: "CENTRAL_BANK", importance: "HIGH", eventAt: "2026-07-15T18:00:00.000Z",
    sourceId: "research-source-federal-reserve", sourceName: "Federal Reserve Board", sourceDomain: "federalreserve.gov",
    sourceUrl: "https://www.federalreserve.gov/newsevents/2026-july.htm", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-retail-sales-2026-06",
    title: "美国 6 月零售销售",
    summary: "Census Bureau 将发布 6 月零售与餐饮销售，直接反映美国消费者需求与经济韧性。",
    category: "CONSUMER", importance: "HIGH", eventAt: "2026-07-16T12:30:00.000Z",
    sourceId: "research-source-us-census", sourceName: "U.S. Census Bureau", sourceDomain: "census.gov",
    sourceUrl: "https://www.census.gov/economic-indicators/calendar-listview.html", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-housing-starts-2026-06",
    title: "美国 6 月新屋开工与建筑许可",
    summary: "Census Bureau 将发布住宅建设数据，用于观察住房供给、融资成本和周期敏感需求。",
    category: "HOUSING", importance: "MEDIUM", eventAt: "2026-07-17T12:30:00.000Z",
    sourceId: "research-source-us-census", sourceName: "U.S. Census Bureau", sourceDomain: "census.gov",
    sourceUrl: "https://www.census.gov/economic-indicators/calendar-listview.html", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "fed-industrial-production-2026-06",
    title: "美国 6 月工业产出与产能利用率",
    summary: "美联储 G.17 将更新制造业、采矿业与公用事业产出，是实体经济和周期行业的重要读数。",
    category: "GROWTH", importance: "MEDIUM", eventAt: "2026-07-17T13:15:00.000Z",
    sourceId: "research-source-federal-reserve", sourceName: "Federal Reserve Board", sourceDomain: "federalreserve.gov",
    sourceUrl: "https://www.federalreserve.gov/releases/g17/", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "fomc-2026-07",
    title: "FOMC 7 月议息会议",
    summary: "FOMC 将于 7 月 28–29 日召开会议，并在第二天发布政策声明和举行新闻发布会。",
    category: "CENTRAL_BANK", importance: "CRITICAL", eventAt: "2026-07-28T13:00:00.000Z", eventEndAt: "2026-07-29T18:30:00.000Z",
    sourceId: "research-source-federal-reserve", sourceName: "Federal Reserve Board", sourceDomain: "federalreserve.gov",
    sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-gdp-2026-q2-advance",
    title: "美国二季度 GDP 初值",
    summary: "BEA 将发布 2026 年二季度 GDP 初值，是增长、盈利周期和利率定价的核心宏观读数。",
    category: "GROWTH", importance: "CRITICAL", eventAt: "2026-07-30T12:30:00.000Z",
    sourceId: "research-source-bea", sourceName: "U.S. Bureau of Economic Analysis", sourceDomain: "bea.gov",
    sourceUrl: "https://www.bea.gov/news/schedule", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-pce-2026-06",
    title: "美国 6 月 PCE 与个人收入支出",
    summary: "BEA 将发布个人收入与支出以及美联储重点关注的 PCE 通胀指标。",
    category: "INFLATION", importance: "CRITICAL", eventAt: "2026-07-30T12:30:00.000Z",
    sourceId: "research-source-bea", sourceName: "U.S. Bureau of Economic Analysis", sourceDomain: "bea.gov",
    sourceUrl: "https://www.bea.gov/news/schedule", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-employment-2026-07",
    title: "美国 7 月非农就业报告",
    summary: "BLS 将发布 7 月就业、失业率与工资数据，是增长和货币政策预期的核心输入。",
    category: "LABOR", importance: "CRITICAL", eventAt: "2026-08-07T12:30:00.000Z",
    sourceId: "research-source-bls", sourceName: "U.S. Bureau of Labor Statistics", sourceDomain: "bls.gov",
    sourceUrl: "https://www.bls.gov/schedule/2026/", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
  {
    id: "us-cpi-2026-07",
    title: "美国 7 月 CPI 发布",
    summary: "BLS 将发布 2026 年 7 月消费者价格指数。",
    category: "INFLATION", importance: "CRITICAL", eventAt: "2026-08-12T12:30:00.000Z",
    sourceId: "research-source-bls", sourceName: "U.S. Bureau of Labor Statistics", sourceDomain: "bls.gov",
    sourceUrl: "https://www.bls.gov/schedule/news_release/cpi.htm", lastVerifiedAt: "2026-07-14T00:00:00.000Z",
  },
];

const marketFeeds = [
  ["wires", "Reuters%20OR%20Associated%20Press%20global%20markets%20Fed%20inflation%20Iran%20oil"],
  ["macro", "global%20markets%20CPI%20inflation%20Federal%20Reserve%20oil%20geopolitical"],
  ["geopolitics", "global%20markets%20Iran%20Middle%20East%20Strait%20Hormuz%20oil"],
  ["policy", "US%20economy%20Fed%20rates%20tariffs%20trade%20markets"],
] as const;

function scheduledEventText(event: MarketEventPreset): string {
  return [
    "Official scheduled macro event.",
    event.summary,
    `Category: ${event.category}`,
    `Importance: ${event.importance}`,
    `Event time (UTC): ${event.eventAt}`,
    event.eventEndAt ? `Event end (UTC): ${event.eventEndAt}` : null,
    `Official source: ${event.sourceUrl}`,
    `Last verified: ${event.lastVerifiedAt}`,
  ].filter(Boolean).join("\n");
}

type ResolvedMarketEvent = {
  title: string;
  sourceUrl: string;
  rawText: string;
  summary: string;
  tags: string[];
  accessMode: "LINK_ONLY" | "EXCERPT";
  publishedAt: string | null;
  cpiSnapshot: CpiReleaseSnapshot | null;
};

function resolveMarketEvent(event: MarketEventPreset, asOf: Date): ResolvedMarketEvent {
  const released = event.release && asOf.getTime() >= Date.parse(event.release.releasedAt);
  const snapshot = released ? parseCpiReleaseText(event.release?.rawText ?? "") : null;
  if (released && event.release && snapshot) {
    return {
      title: event.release.title,
      sourceUrl: event.release.sourceUrl,
      rawText: event.release.rawText,
      summary: buildCpiReleaseSummary(snapshot),
      tags: ["live", "market-flow", "market-released", "macro-cpi", "system-analyzed",
        `market-${event.category.toLowerCase()}`, `importance-${event.importance.toLowerCase()}`],
      accessMode: "EXCERPT",
      publishedAt: event.release.releasedAt,
      cpiSnapshot: snapshot,
    };
  }
  return {
    title: event.title,
    sourceUrl: event.sourceUrl,
    rawText: scheduledEventText(event),
    summary: event.summary,
    tags: ["live", "market-flow", "market-scheduled", `market-${event.category.toLowerCase()}`,
      `importance-${event.importance.toLowerCase()}`],
    accessMode: "LINK_ONLY",
    publishedAt: null,
    cpiSnapshot: null,
  };
}

async function upsertCpiClaims(documentId: string, snapshot: CpiReleaseSnapshot, now: string): Promise<void> {
  const d1 = getD1();
  const claims = [
    {
      key: "headline", type: "FACT", topic: "Headline CPI", materiality: "CRITICAL", confidence: 100,
      text: `2026 年 6 月美国 headline CPI 同比上涨 ${snapshot.headlineYoY.value.toFixed(1)}%，季调后环比 ${snapshot.headlineMoM.value.toFixed(1)}%。`,
      evidence: snapshot.headlineYoY.evidenceQuote,
    },
    {
      key: "core", type: "FACT", topic: "Core CPI", materiality: "CRITICAL", confidence: 100,
      text: `2026 年 6 月美国核心 CPI 同比上涨 ${snapshot.coreYoY.value.toFixed(1)}%，季调后环比 ${snapshot.coreMoM.value.toFixed(1)}%。`,
      evidence: snapshot.coreYoY.evidenceQuote,
    },
    {
      key: "energy", type: "FACT", topic: "Energy CPI", materiality: "HIGH", confidence: 100,
      text: `2026 年 6 月美国能源 CPI 环比 ${snapshot.energyMoM.value.toFixed(1)}%，同比上涨 ${snapshot.energyYoY.value.toFixed(1)}%。`,
      evidence: snapshot.energyMoM.evidenceQuote,
    },
    {
      key: "gasoline", type: "FACT", topic: "Gasoline CPI", materiality: "HIGH", confidence: 100,
      text: `2026 年 6 月美国汽油 CPI 环比 ${snapshot.gasolineMoM.value.toFixed(1)}%，同比上涨 ${snapshot.gasolineYoY.value.toFixed(1)}%。`,
      evidence: snapshot.gasolineMoM.evidenceQuote,
    },
    {
      key: "shelter", type: "FACT", topic: "Shelter CPI", materiality: "HIGH", confidence: 100,
      text: `2026 年 6 月美国 shelter CPI 环比上涨 ${snapshot.shelterMoM.value.toFixed(1)}%，同比上涨 ${snapshot.shelterYoY.value.toFixed(1)}%。`,
      evidence: snapshot.shelterMoM.evidenceQuote,
    },
    {
      key: "policy-read", type: "INFERENCE", topic: "Monetary policy", materiality: "HIGH", confidence: 82,
      text: "这组低于预期的 CPI 数据降低了短期进一步收紧货币政策的压力，但不足以证明通胀问题已经结束。",
      evidence: null,
    },
  ] as const;
  for (const claim of claims) {
    const claimId = `research-market-claim:us-cpi-2026-06:${claim.key}`;
    const autoConfirmed = claim.type === "FACT" && Boolean(claim.evidence);
    const reviewStatus = autoConfirmed ? "CONFIRMED" : "PENDING";
    const sourceRole = autoConfirmed ? "ORIGINAL" : "COMMENTARY";
    const statements: D1PreparedStatement[] = [
      d1.prepare(`INSERT INTO research_claims
        (id,company_id,document_id,claim_text,normalized_claim_text,claim_type,topic,confidence,materiality,
         verification_status,review_status,evidence_quote,evidence_location,effective_date,first_observed_at,last_observed_at,
         user_notes,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,'VERIFIED',?,?,?,'2026-07-14T12:30:00.000Z',?,?,?, ?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET claim_text=excluded.claim_text,normalized_claim_text=excluded.normalized_claim_text,
         confidence=excluded.confidence,materiality=excluded.materiality,verification_status=excluded.verification_status,
         evidence_quote=excluded.evidence_quote,evidence_location=excluded.evidence_location,last_observed_at=excluded.last_observed_at,
         review_status=CASE WHEN excluded.review_status='CONFIRMED' THEN 'CONFIRMED' ELSE research_claims.review_status END,
         user_notes=excluded.user_notes,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(claimId, MARKET_HUB_COMPANY_ID, documentId, claim.text, normalizeClaimText(claim.text), claim.type, claim.topic,
          claim.confidence, claim.materiality, reviewStatus, claim.evidence, claim.evidence ? "BLS Table 1" : null, now, now,
          claim.type === "INFERENCE" ? "System research interpretation; not an official BLS conclusion." : null, now, now),
      d1.prepare(`INSERT INTO research_claim_sources
        (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,notes,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?, ?,?,?,NULL)
        ON CONFLICT(claim_id,document_id) DO UPDATE SET source_role=excluded.source_role,
         is_independent_source=excluded.is_independent_source,is_original_source=excluded.is_original_source,
         notes=excluded.notes,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(`research-market-claim-source:${claim.key}`, claimId, documentId, sourceRole,
          autoConfirmed ? 1 : 0, autoConfirmed ? 1 : 0, now,
          autoConfirmed ? "Official BLS CPI Table 1" : "System interpretation based on the BLS release", now, now),
    ];
    if (autoConfirmed) {
      statements.push(
        d1.prepare(`UPDATE research_review_tasks SET status='CONFIRMED',resolved_at=?,updated_at=?
          WHERE claim_id=? AND status IN ('PENDING','IN_PROGRESS','SNOOZED')`).bind(now, now, claimId),
        d1.prepare(`INSERT OR IGNORE INTO research_audit_logs
          (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
          VALUES (?,'Claim',?,'OFFICIAL_FACT_AUTO_CONFIRMED',NULL,?,'SYSTEM','deterministic-source-verification',?)`)
          .bind(`research-audit:auto-confirm:${claim.key}`, claimId,
            JSON.stringify({ source: "BLS Table 1", evidenceVerified: true }), now),
      );
    } else {
      statements.push(d1.prepare(`INSERT INTO research_review_tasks
        (id,company_id,document_id,claim_id,task_type,title,suggestion,evidence_snapshot,source_level_snapshot,materiality,
         priority,priority_score,status,due_at,snoozed_until,resolved_at,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,'CLAIM_REVIEW',?,?,?,'A',?,'CRITICAL',900,'PENDING',NULL,NULL,NULL,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET suggestion=excluded.suggestion,evidence_snapshot=excluded.evidence_snapshot,
         materiality=excluded.materiality,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(`research-market-review:us-cpi-2026-06:${claim.key}`, MARKET_HUB_COMPANY_ID, documentId, claimId,
          `审核 CPI Claim：${claim.topic}`, claim.text, claim.evidence, claim.materiality, now, now));
    }
    await d1.batch(statements);
  }
}

export function isMarketFlowDocument(tags: string[] | string | null | undefined): boolean {
  if (Array.isArray(tags)) return tags.includes("market-flow");
  if (!tags) return false;
  try {
    const parsed = JSON.parse(tags) as unknown;
    return Array.isArray(parsed) && parsed.includes("market-flow");
  } catch {
    return tags.includes("market-flow");
  }
}

export function isImportantMarketHeadline(title: string, summary = ""): boolean {
  const value = `${title} ${summary}`.toLowerCase();
  const impact = /cpi|inflation|ppi|payroll|employment|jobs report|unemployment|fomc|federal reserve|interest rate|central bank|gdp|recession|tariff|sanction|oil|crude|lng|hormuz|iran|middle east|war|conflict|ceasefire|blockade|shipping|treasury yield|dollar|currency|bank crisis|sovereign|trade war/;
  const noise = /sports|celebrity|lottery|recipe|weather forecast|horoscope/;
  return impact.test(value) && !noise.test(value);
}

export async function ensureMarketInformationFlow(asOf = new Date()): Promise<void> {
  const d1 = getD1();
  const now = asOf.toISOString();
  await d1.prepare(`INSERT INTO research_companies
    (id,ticker,company_name,legal_name,exchange,country,sector,industry,description,website,investor_relations_url,
     research_status,current_thesis,tags,created_at,updated_at,archived_at)
    VALUES (?,'MARKET','Global Market Context','Global Market Context',NULL,'Global','Macro','Cross-asset',
      'System market-information hub used to preserve macro events and global market news.',NULL,NULL,'WATCHING',NULL,?,?,?,NULL)
    ON CONFLICT(id) DO UPDATE SET tags=excluded.tags,updated_at=excluded.updated_at,archived_at=NULL`)
    .bind(MARKET_HUB_COMPANY_ID, JSON.stringify([MARKET_HUB_TAG]), now, now).run();

  const sourceMap = new Map(marketEvents.map((event) => [event.sourceId, event]));
  for (const event of sourceMap.values()) {
    await d1.prepare(`INSERT INTO research_sources
      (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
      VALUES (?,?,?,'GOVERNMENT','A',100,'Official macroeconomic or central-bank release calendar.',1,0,?,?,NULL)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,domain=excluded.domain,is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
      .bind(event.sourceId, event.sourceName, event.sourceDomain, now, now).run();
  }

  for (const event of marketEvents) {
    const resolved = resolveMarketEvent(event, asOf);
    const hash = await sha256Hex(resolved.rawText);
    const documentId = `research-market-event:${event.id}`;
    const tags = JSON.stringify(resolved.tags);
    await d1.prepare(`INSERT INTO research_documents
      (id,company_id,source_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
       imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,
       processing_status,review_status,is_primary_source,access_mode,tags,created_at,updated_at,deleted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'COMPLETED','CONFIRMED',1,?,?,?,?,NULL)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,canonical_url=excluded.canonical_url,
       published_at=excluded.published_at,event_at=excluded.event_at,event_end_at=excluded.event_end_at,
       fetched_at=excluded.fetched_at,raw_text=excluded.raw_text,summary=excluded.summary,content_hash=excluded.content_hash,
       access_mode=excluded.access_mode,tags=excluded.tags,deleted_at=NULL,updated_at=excluded.updated_at`)
      .bind(documentId, MARKET_HUB_COMPANY_ID, event.sourceId, resolved.title, resolved.sourceUrl, resolved.sourceUrl, event.sourceName,
        resolved.publishedAt, event.eventAt, event.eventEndAt ?? null, "OTHER", "CONFIRMED", now, now, resolved.rawText,
        resolved.summary, "GOVERNMENT_DOCUMENT", "A", "en", hash, `market-event:${event.id}`, resolved.accessMode, tags, now, now).run();
    if (resolved.cpiSnapshot) await upsertCpiClaims(documentId, resolved.cpiSnapshot, now);
  }

  const discoverySourceId = "research-source-market-discovery";
  await d1.prepare(`INSERT INTO research_sources
    (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
    VALUES (?,'Market News Discovery','bing.com','NEWS','C',65,
      'Discovery feed only. Each imported item retains its publisher/author and receives a source-level snapshot based on the actual outlet.',1,0,?,?,NULL)
    ON CONFLICT(id) DO UPDATE SET is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
    .bind(discoverySourceId, now, now).run();
  for (const [key, query] of marketFeeds) {
    const url = `https://www.bing.com/news/search?q=${query}&format=rss&mkt=en-US&setlang=en-US`;
    await d1.prepare(`INSERT INTO research_feed_subscriptions
      (id,company_id,source_id,connector_type,feed_url,poll_interval_minutes,is_enabled,consecutive_failures,next_poll_at,created_at,updated_at,deleted_at)
      VALUES (?,?,?,'MEDIA_RSS',?,20,1,0,?,?,?,NULL)
      ON CONFLICT(company_id,connector_type,feed_url) DO UPDATE SET is_enabled=1,updated_at=excluded.updated_at,deleted_at=NULL`)
      .bind(`research-sub-market-${key}`, MARKET_HUB_COMPANY_ID, discoverySourceId, url, now, now, now).run();
  }

  const cutoff = new Date(asOf.getTime() - 7 * 86_400_000).toISOString();
  await d1.prepare(`UPDATE research_documents SET deleted_at=?,updated_at=?
    WHERE company_id=? AND deleted_at IS NULL AND COALESCE(event_at,published_at,imported_at)<?`)
    .bind(now, now, MARKET_HUB_COMPANY_ID, cutoff).run();
}

export type OfficialMarketReleaseSyncResult = {
  release: "US_CPI";
  synced: boolean;
  sourceUrl: string;
  error?: string;
};

export async function syncOfficialMarketReleases(
  asOf = new Date(),
  fetchImpl: FetchLike = fetch,
): Promise<OfficialMarketReleaseSyncResult[]> {
  const release = marketEvents.find((event) => event.id === "us-cpi-2026-06")?.release;
  if (!release || asOf.getTime() < Date.parse(release.releasedAt)) return [];
  const result: OfficialMarketReleaseSyncResult = { release: "US_CPI", synced: false, sourceUrl: release.sourceUrl };
  try {
    const response = await fetchImpl(release.sourceUrl, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": "Trade Record Research contact@trade-record.local",
      },
    });
    if (!response.ok) throw new Error(`BLS CPI table returned ${response.status}.`);
    const officialText = normalizeExtractedText(extractHtmlText(await response.text()));
    const snapshot = parseCpiReleaseText(officialText);
    if (!snapshot || !/June 2026/i.test(snapshot.releaseLabel)) throw new Error("BLS CPI table did not contain the June 2026 release.");
    const now = asOf.toISOString();
    const documentId = "research-market-event:us-cpi-2026-06";
    await getD1().prepare(`UPDATE research_documents SET raw_text=?,summary=?,content_hash=?,access_mode='FULL_TEXT',
      fetched_at=?,updated_at=?,url=?,canonical_url=?,tags=? WHERE id=?`)
      .bind(officialText, buildCpiReleaseSummary(snapshot), await sha256Hex(officialText), now, now, release.sourceUrl,
        release.sourceUrl, JSON.stringify(["live", "market-flow", "market-released", "macro-cpi", "system-analyzed",
          "market-inflation", "importance-critical"]), documentId).run();
    await upsertCpiClaims(documentId, snapshot, now);
    await getD1().prepare(`INSERT OR IGNORE INTO research_audit_logs
      (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
      VALUES (?,'Document',?,'OFFICIAL_MARKET_RELEASE_SYNCED',NULL,?,'SYSTEM','official-release-ingestion',?)`)
      .bind("research-audit:us-cpi-2026-06:official-release", documentId,
        JSON.stringify({ sourceUrl: release.sourceUrl, releaseLabel: snapshot.releaseLabel }), now).run();
    result.synced = true;
  } catch (error) {
    result.error = error instanceof Error ? error.message : "Official CPI sync failed.";
  }
  return [result];
}

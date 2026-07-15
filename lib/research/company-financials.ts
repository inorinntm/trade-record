import { getD1 } from "../../db";
import { normalizeClaimText, sha256Hex } from "./domain";

type KnownClaim = {
  id: string;
  claimText: string;
  claimType: "FACT" | "INFERENCE" | "OPINION" | "RUMOR" | "FORECAST";
  topic: string;
  materiality: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  evidenceQuote: string;
  evidenceLocation: string;
};

type KnownCompanyDocument = {
  ticker: string;
  id: string;
  sourceKey: "ir" | "reuters";
  sourceName: string;
  sourceDomain: string;
  sourceType: "COMPANY_IR" | "NEWS";
  sourceLevel: "A" | "B";
  sourceReliability: number;
  title: string;
  url: string;
  author: string;
  publishedAt: string;
  eventAt?: string;
  periodLabel?: string;
  activityKind: "EARNINGS" | "TRANSCRIPT" | "PRESS_RELEASE" | "MEDIA_NEWS";
  documentType: "EARNINGS_RELEASE" | "TRANSCRIPT" | "PRESS_RELEASE" | "NEWS";
  rawExcerpt: string;
  summary: string;
  accessMode: "EXCERPT" | "LINK_ONLY";
  transcriptUrl?: string;
  tags: string[];
  claims?: KnownClaim[];
  catalyst?: {
    title: string;
    description: string;
    expectedDate: string;
  };
};

const msftQ3ReleaseUrl = "https://www.microsoft.com/en-us/investor/earnings/FY-2026-Q3/press-release-webcast";
const msftQ3TranscriptUrl = "https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q3";

const knownCompanyDocuments: KnownCompanyDocument[] = [{
  ticker: "NVDA",
  id: "nvda-fy2027-q1-results",
  sourceKey: "ir",
  sourceName: "NVDA Investor Relations",
  sourceDomain: "investor.nvidia.com",
  sourceType: "COMPANY_IR",
  sourceLevel: "A",
  sourceReliability: 100,
  title: "NVIDIA Announces Financial Results for First Quarter Fiscal 2027",
  url: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-First-Quarter-Fiscal-2027/default.aspx",
  author: "NVIDIA Corporation",
  publishedAt: "2026-05-20T20:20:00.000Z",
  periodLabel: "FY2027 Q1",
  activityKind: "EARNINGS",
  documentType: "EARNINGS_RELEASE",
  rawExcerpt: [
    "NVIDIA Announces Financial Results for First Quarter Fiscal 2027",
    "May 20, 2026",
    "Record revenue of $81.6 billion, up 85% from a year ago",
    "Record Data Center revenue of $75.2 billion, up 92% from a year ago",
    "NVIDIA announces $80.0 billion additional share repurchase authorization and increases its quarterly cash dividend from $0.01 per share to $0.25 per share",
    "NVIDIA today reported record revenue for the first quarter ended April 26, 2026, of $81.6 billion, up 20% from the previous quarter and up 85% from a year ago.",
    "For the quarter, GAAP and non-GAAP gross margins were 74.9% and 75.0%, respectively.",
    "For the quarter, GAAP and non-GAAP earnings per diluted share were $2.39 and $1.87, respectively.",
    "This is a preserved excerpt from the official release. Open the source URL for the complete release, tables, reconciliation and forward-looking statement notices.",
  ].join("\n"),
  summary: "NVIDIA FY2027 Q1 官方业绩公告摘录。系统保存关键披露和原始直链。",
  accessMode: "EXCERPT",
  tags: ["live", "official-financial", "financial-prefetch", "earnings", "source-excerpt", "ai-preprocessed", "FY2027 Q1"],
}, {
  ticker: "MSFT",
  id: "msft-fy2026-q3-results",
  sourceKey: "ir",
  sourceName: "Microsoft Investor Relations",
  sourceDomain: "microsoft.com",
  sourceType: "COMPANY_IR",
  sourceLevel: "A",
  sourceReliability: 100,
  title: "Microsoft FY26 Q3 Earnings Release",
  url: msftQ3ReleaseUrl,
  author: "Microsoft Corporation",
  publishedAt: "2026-04-29T20:00:00.000Z",
  periodLabel: "FY2026 Q3",
  activityKind: "EARNINGS",
  documentType: "EARNINGS_RELEASE",
  rawExcerpt: [
    "Earnings Release FY26 Q3",
    "REDMOND, Wash. — April 29, 2026 — Microsoft Corp. today announced the following results for the quarter ended March 31, 2026, as compared to the corresponding period of last fiscal year:",
    "Revenue was $82.9 billion and increased 18% (up 15% in constant currency)",
    "Operating income was $38.4 billion and increased 20% (up 16% in constant currency)",
    "Net income was $31.8 billion and increased 23% on a GAAP basis, and increased 20% (up 18% in constant currency) on a non-GAAP basis",
    "Diluted earnings per share was $4.27 and increased 23% on a GAAP basis, and increased 21% (up 18% in constant currency) on a non-GAAP basis",
    "Our AI business surpassed an annual revenue run rate of $37 billion, up 123% year-over-year.",
    "Microsoft Cloud revenue was $54.5 billion and increased 29% (up 25% in constant currency), and commercial remaining performance obligation increased 99% to $627 billion.",
    "Azure and other cloud services revenue increased 40% (up 39% in constant currency)",
    "Microsoft returned $10.2 billion to shareholders in the form of dividends and share repurchases in the third quarter of fiscal year 2026.",
    "This is a preserved excerpt from the official release. Open the source URL for the full statements, segment tables, outlook and 10-Q links.",
  ].join("\n"),
  summary: "微软 FY2026 Q3 营收 829 亿美元，同比增长 18%；营业利润增长 20%，Azure 增长 40%。AI 年化收入运行率超过 370 亿美元，商业剩余履约义务达到 6270 亿美元。",
  accessMode: "EXCERPT",
  tags: ["live", "official-financial", "financial-prefetch", "earnings", "source-excerpt", "ai-preprocessed", "FY2026 Q3"],
  claims: [{
    id: "revenue",
    claimText: "微软 FY2026 Q3 营收为 829 亿美元，同比增长 18%。",
    claimType: "FACT",
    topic: "Revenue",
    materiality: "HIGH",
    evidenceQuote: "Revenue was $82.9 billion and increased 18% (up 15% in constant currency)",
    evidenceLocation: "FY26 Q3 earnings release · headline results",
  }, {
    id: "operating-income",
    claimText: "微软 FY2026 Q3 营业利润为 384 亿美元，同比增长 20%。",
    claimType: "FACT",
    topic: "Operating income",
    materiality: "HIGH",
    evidenceQuote: "Operating income was $38.4 billion and increased 20% (up 16% in constant currency)",
    evidenceLocation: "FY26 Q3 earnings release · headline results",
  }, {
    id: "eps",
    claimText: "微软 FY2026 Q3 GAAP 摊薄每股收益为 4.27 美元，同比增长 23%。",
    claimType: "FACT",
    topic: "Earnings per share",
    materiality: "HIGH",
    evidenceQuote: "Diluted earnings per share was $4.27 and increased 23% on a GAAP basis, and increased 21% (up 18% in constant currency) on a non-GAAP basis",
    evidenceLocation: "FY26 Q3 earnings release · headline results",
  }, {
    id: "ai-arr",
    claimText: "微软 AI 业务年化收入运行率超过 370 亿美元，同比增长 123%。",
    claimType: "FACT",
    topic: "AI revenue run rate",
    materiality: "HIGH",
    evidenceQuote: "Our AI business surpassed an annual revenue run rate of $37 billion, up 123% year-over-year.",
    evidenceLocation: "FY26 Q3 earnings release · CEO quote",
  }, {
    id: "cloud-rpo",
    claimText: "微软 FY2026 Q3 Microsoft Cloud 收入为 545 亿美元，商业剩余履约义务增长 99% 至 6270 亿美元。",
    claimType: "FACT",
    topic: "Cloud revenue and backlog",
    materiality: "HIGH",
    evidenceQuote: "Microsoft Cloud revenue was $54.5 billion and increased 29% (up 25% in constant currency), and commercial remaining performance obligation increased 99% to $627 billion.",
    evidenceLocation: "FY26 Q3 earnings release · business highlights",
  }, {
    id: "azure-growth",
    claimText: "微软 FY2026 Q3 Azure 及其他云服务收入同比增长 40%。",
    claimType: "FACT",
    topic: "Azure growth",
    materiality: "HIGH",
    evidenceQuote: "Azure and other cloud services revenue increased 40% (up 39% in constant currency)",
    evidenceLocation: "FY26 Q3 earnings release · Intelligent Cloud",
  }],
}, {
  ticker: "MSFT",
  id: "msft-fy2026-q3-transcript",
  sourceKey: "ir",
  sourceName: "Microsoft Investor Relations",
  sourceDomain: "microsoft.com",
  sourceType: "COMPANY_IR",
  sourceLevel: "A",
  sourceReliability: 100,
  title: "Microsoft FY26 Q3 Earnings Conference Call Transcript",
  url: msftQ3TranscriptUrl,
  transcriptUrl: msftQ3TranscriptUrl,
  author: "Microsoft Corporation",
  publishedAt: "2026-04-29T21:30:00.000Z",
  eventAt: "2026-04-29T21:30:00.000Z",
  periodLabel: "FY2026 Q3",
  activityKind: "TRANSCRIPT",
  documentType: "TRANSCRIPT",
  rawExcerpt: [
    "Microsoft FY26 Third Quarter Earnings Conference Call",
    "Wednesday April 29, 2026",
    "It was a record third quarter, powered by the continued strength of the Microsoft Cloud, which exceeded $54 billion in revenue, up 29% year-over-year.",
    "Our AI business surpassed $37 billion ARR, up 123%.",
    "Company gross margin percentage was 68%, down year-over-year, driven by continued investment in AI infrastructure and growing AI product usage.",
    "We expect CapEx spend to increase to over $40 billion as we continue to bring more capacity online.",
    "For calendar year 2026, we expect to invest roughly $190 billion in capital expenditures which includes approximately $25 billion from the impact of higher component pricing.",
    "Even with these additional investments, and continued efforts to bring GPU, CPU and storage capacity online faster, we expect to remain constrained at least through 2026.",
    "And finally, we remain focused on delivering a platform that enables customers to build and run AI solutions, and on driving innovation in our first-party AI applications and services and therefore, we expect another year of double-digit revenue and operating income growth in FY27.",
    "This is a preserved excerpt. Use the transcript link for the complete prepared remarks and Q&A.",
  ].join("\n"),
  summary: "管理层强调 AI 与云需求强劲，但同时预计 2026 年资本开支约 1900 亿美元、至少到 2026 年仍受算力容量约束。FY27 指引为营收和营业利润继续实现两位数增长。",
  accessMode: "EXCERPT",
  tags: ["live", "official-transcript", "earnings", "transcript", "source-excerpt", "ai-preprocessed", "FY2026 Q3"],
  claims: [{
    id: "gross-margin",
    claimText: "微软 FY2026 Q3 公司毛利率为 68%，同比下降，主要受 AI 基础设施投资和 AI 产品使用增长影响。",
    claimType: "FACT",
    topic: "Gross margin",
    materiality: "HIGH",
    evidenceQuote: "Company gross margin percentage was 68%, down year-over-year, driven by continued investment in AI infrastructure and growing AI product usage.",
    evidenceLocation: "FY26 Q3 call transcript · CFO remarks",
  }, {
    id: "capex-2026",
    claimText: "微软预计 2026 日历年资本开支约为 1900 亿美元，其中约 250 亿美元来自组件价格上涨。",
    claimType: "FORECAST",
    topic: "Capital expenditures",
    materiality: "CRITICAL",
    evidenceQuote: "For calendar year 2026, we expect to invest roughly $190 billion in capital expenditures which includes approximately $25 billion from the impact of higher component pricing.",
    evidenceLocation: "FY26 Q3 call transcript · capital expenditures",
  }, {
    id: "capacity-constraint",
    claimText: "微软预计 GPU、CPU 和存储容量至少到 2026 年仍将受限。",
    claimType: "FORECAST",
    topic: "AI capacity constraint",
    materiality: "HIGH",
    evidenceQuote: "Even with these additional investments, and continued efforts to bring GPU, CPU and storage capacity online faster, we expect to remain constrained at least through 2026.",
    evidenceLocation: "FY26 Q3 call transcript · capital expenditures",
  }, {
    id: "fy2027-growth",
    claimText: "微软预计 FY2027 营收和营业利润将继续实现两位数增长。",
    claimType: "FORECAST",
    topic: "FY2027 outlook",
    materiality: "HIGH",
    evidenceQuote: "And finally, we remain focused on delivering a platform that enables customers to build and run AI solutions, and on driving innovation in our first-party AI applications and services and therefore, we expect another year of double-digit revenue and operating income growth in FY27.",
    evidenceLocation: "FY26 Q3 call transcript · closing outlook",
  }],
}, {
  ticker: "MSFT",
  id: "msft-fy2026-q4-earnings-date",
  sourceKey: "ir",
  sourceName: "Microsoft Investor Relations",
  sourceDomain: "news.microsoft.com",
  sourceType: "COMPANY_IR",
  sourceLevel: "A",
  sourceReliability: 100,
  title: "Microsoft Announces FY2026 Q4 Earnings Release Date",
  url: "https://news.microsoft.com/source/2026/07/08/microsoft-announces-quarterly-earnings-release-date-68/",
  author: "Microsoft Corporation",
  publishedAt: "2026-07-08T16:00:00.000Z",
  eventAt: "2026-07-29T20:00:00.000Z",
  periodLabel: "FY2026 Q4",
  activityKind: "EARNINGS",
  documentType: "PRESS_RELEASE",
  rawExcerpt: [
    "Microsoft announces quarterly earnings release date",
    "July 8, 2026",
    "Microsoft Corp. will publish fiscal year 2026 fourth-quarter financial results after the close of the market on Wednesday, July 29, 2026, on the Microsoft Investor Relations website.",
    "A live webcast of the earnings conference call will be made available at 2:30 p.m. Pacific Time.",
  ].join("\n"),
  summary: "微软已确认将在 2026 年 7 月 29 日美股收盘后发布 FY2026 Q4 财报，并于太平洋时间 14:30 举行电话会。",
  accessMode: "EXCERPT",
  tags: ["live", "official-event", "earnings-date", "future-activity", "ai-preprocessed", "FY2026 Q4"],
  claims: [{
    id: "earnings-date",
    claimText: "微软将于 2026 年 7 月 29 日美股收盘后发布 FY2026 Q4 财务业绩。",
    claimType: "FORECAST",
    topic: "Earnings date",
    materiality: "CRITICAL",
    evidenceQuote: "Microsoft Corp. will publish fiscal year 2026 fourth-quarter financial results after the close of the market on Wednesday, July 29, 2026, on the Microsoft Investor Relations website.",
    evidenceLocation: "Microsoft Source · July 8, 2026 announcement",
  }],
  catalyst: {
    title: "Microsoft FY2026 Q4 Earnings",
    description: "官方确认的 FY2026 Q4 财报与电话会。关注 Azure 增长、AI 收入、毛利率、资本开支和容量约束。",
    expectedDate: "2026-07-29T20:00:00.000Z",
  },
}, {
  ticker: "MSFT",
  id: "msft-reuters-2026-07-10-uk-cloud-regulation",
  sourceKey: "reuters",
  sourceName: "Reuters",
  sourceDomain: "investing.com",
  sourceType: "NEWS",
  sourceLevel: "B",
  sourceReliability: 90,
  title: "UK designates Microsoft and other cloud providers as critical third parties",
  url: "https://www.investing.com/news/stock-market-news/uk-to-regulate-cloud-service-providers-microsoft-google-and-others-to-protect-financial-stability-4785783",
  author: "Reuters",
  publishedAt: "2026-07-10T10:25:00.000Z",
  activityKind: "MEDIA_NEWS",
  documentType: "NEWS",
  rawExcerpt: "Link-only source record. Full copyrighted article is not stored. Reuters reported on July 10, 2026 that the UK designated Microsoft and several other cloud providers as critical third parties subject to direct regulatory oversight.",
  summary: "英国将微软、Google、Amazon 和 Oracle 的云服务列为关键第三方并纳入直接监管，可能提高合规要求，也强化大型云平台在金融基础设施中的系统重要性。",
  accessMode: "LINK_ONLY",
  tags: ["live", "media-news", "regulation", "cloud", "link-only", "ai-preprocessed"],
}, {
  ticker: "MSFT",
  id: "msft-reuters-2026-07-06-layoffs",
  sourceKey: "reuters",
  sourceName: "Reuters",
  sourceDomain: "investing.com",
  sourceType: "NEWS",
  sourceLevel: "B",
  sourceReliability: 90,
  title: "Microsoft to cut 4,800 jobs and overhaul Xbox unit",
  url: "https://www.investing.com/news/stock-market-news/microsoft-joins-aidriven-tech-layoff-wave-with-4800-job-cuts-4776805",
  author: "Reuters",
  publishedAt: "2026-07-06T16:00:00.000Z",
  activityKind: "MEDIA_NEWS",
  documentType: "NEWS",
  rawExcerpt: "Link-only source record. Full copyrighted article is not stored. Reuters reported on July 6, 2026 that Microsoft planned roughly 4,800 job cuts while restructuring its commercial and Xbox businesses amid heavy AI infrastructure investment.",
  summary: "路透报道微软将裁减约 4,800 个岗位并调整 Xbox 业务。该变化关系到成本效率、游戏业务回报和 AI 基础设施投入的资源重新配置。",
  accessMode: "LINK_ONLY",
  tags: ["live", "media-news", "headcount", "costs", "xbox", "link-only", "ai-preprocessed"],
}];

export function getKnownCompanyDocuments(ticker: string): KnownCompanyDocument[] {
  return knownCompanyDocuments.filter((document) => document.ticker === ticker.trim().toUpperCase());
}

async function upsertKnownClaim(
  company: { id: string },
  document: KnownCompanyDocument,
  documentId: string,
  claim: KnownClaim,
  now: string,
): Promise<void> {
  const d1 = getD1();
  const claimId = `research-known-claim:${company.id}:${document.id}:${claim.id}`;
  const existed = await d1.prepare("SELECT id FROM research_claims WHERE id=? LIMIT 1").bind(claimId).first<{ id: string }>();
  await d1.prepare(`INSERT INTO research_claims
    (id,company_id,document_id,claim_text,normalized_claim_text,claim_type,topic,confidence,materiality,
     verification_status,review_status,evidence_quote,evidence_location,first_observed_at,last_observed_at,created_at,updated_at,deleted_at)
    VALUES (?,?,?,?,?,?,?,?,?,'VERIFIED','CONFIRMED',?,?,?,?,?,?,NULL)
    ON CONFLICT(id) DO UPDATE SET claim_text=excluded.claim_text,normalized_claim_text=excluded.normalized_claim_text,
      claim_type=excluded.claim_type,topic=excluded.topic,confidence=0,materiality=excluded.materiality,
      verification_status='VERIFIED',review_status='CONFIRMED',evidence_quote=excluded.evidence_quote,
      evidence_location=excluded.evidence_location,last_observed_at=excluded.last_observed_at,updated_at=excluded.updated_at,deleted_at=NULL`)
    .bind(claimId, company.id, documentId, claim.claimText, normalizeClaimText(claim.claimText), claim.claimType,
      claim.topic, 0, claim.materiality, claim.evidenceQuote, claim.evidenceLocation, document.publishedAt,
      document.publishedAt, now, now).run();
  await d1.prepare(`INSERT INTO research_claim_sources
    (id,claim_id,document_id,source_role,is_independent_source,is_original_source,discovered_at,created_at,updated_at,deleted_at)
    VALUES (?,?,?,'ORIGINAL',1,1,?,?,?,NULL)
    ON CONFLICT(claim_id,document_id) DO UPDATE SET source_role='ORIGINAL',is_independent_source=1,
      is_original_source=1,updated_at=excluded.updated_at,deleted_at=NULL`)
    .bind(`research-known-claim-source:${claimId}`, claimId, documentId, document.publishedAt, now, now).run();
  if (!existed) {
    await d1.prepare(`INSERT INTO research_audit_logs
      (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
      VALUES (?,'Claim',?,'PRIMARY_SOURCE_FACT_IMPORTED',NULL,?,'SYSTEM','company-starter-dossier',?)`)
      .bind(crypto.randomUUID(), claimId, JSON.stringify({ documentId, ticker: document.ticker, claimType: claim.claimType }), now).run();
  }
}

export async function ensureKnownCompanyFinancials(asOf = new Date()): Promise<void> {
  const d1 = getD1();
  const now = asOf.toISOString();
  const companies = await d1.prepare("SELECT id,ticker FROM research_companies WHERE archived_at IS NULL")
    .all<{ id: string; ticker: string }>();
  for (const company of companies.results) {
    const knownDocuments = getKnownCompanyDocuments(company.ticker);
    if (!knownDocuments.length) continue;
    const dossierMarkerId = `research-starter-dossier-v2:${company.id}`;
    const dossierReady = await d1.prepare("SELECT id FROM research_audit_logs WHERE id=? LIMIT 1")
      .bind(dossierMarkerId).first<{ id: string }>();
    if (dossierReady) continue;
    for (const document of knownDocuments) {
      const sourceId = `research-source-${document.ticker.toLowerCase()}-${document.sourceKey}`;
      await d1.prepare(`INSERT INTO research_sources
        (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,1,0,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,domain=excluded.domain,source_type=excluded.source_type,
          credibility_level=excluded.credibility_level,is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(sourceId, document.sourceName, document.sourceDomain, document.sourceType, document.sourceLevel,
          document.sourceReliability, document.sourceLevel === "A" ? "Official company disclosure." : "Fact-based media reporting.", now, now).run();
      const documentId = `research-financial:${company.id}:${document.id}`;
      const existed = await d1.prepare("SELECT id FROM research_documents WHERE id=? LIMIT 1").bind(documentId).first<{ id: string }>();
      const hash = await sha256Hex(document.rawExcerpt);
      const tags = JSON.stringify(document.tags);
      await d1.prepare(`INSERT INTO research_documents
        (id,company_id,source_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
         imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,
         processing_status,review_status,is_primary_source,transcript_url,access_mode,mime_type,tags,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?,?,?,NULL,?,'CONFIRMED',?,?,?,?,?,?,?,?,?,'COMPLETED','CONFIRMED',?,?,?,'text/plain; charset=utf-8',?,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,canonical_url=excluded.canonical_url,
          author=excluded.author,published_at=excluded.published_at,event_at=excluded.event_at,activity_kind=excluded.activity_kind,
          raw_text=excluded.raw_text,summary=excluded.summary,document_type=excluded.document_type,
          source_level_snapshot=excluded.source_level_snapshot,content_hash=excluded.content_hash,transcript_url=excluded.transcript_url,
          access_mode=excluded.access_mode,tags=excluded.tags,processing_status='COMPLETED',review_status='CONFIRMED',
          deleted_at=NULL,updated_at=excluded.updated_at`)
        .bind(documentId, company.id, sourceId, document.title, document.url, document.url, document.author,
          document.publishedAt, document.eventAt ?? document.publishedAt, document.activityKind, now, now,
          document.rawExcerpt, document.summary, document.documentType, document.sourceLevel, "en", hash,
          `known-company-document:${document.id}`, document.sourceLevel === "A" ? 1 : 0, document.transcriptUrl ?? null,
          document.accessMode, tags, now, now).run();
      if (!existed) {
        await d1.prepare(`INSERT INTO research_audit_logs
          (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
          VALUES (?,'Document',?,'STARTER_DOSSIER_IMPORTED',NULL,?,'SYSTEM','company-starter-dossier',?)`)
          .bind(crypto.randomUUID(), documentId, JSON.stringify({ ticker: document.ticker, sourceLevel: document.sourceLevel,
            sourceUrl: document.url, accessMode: document.accessMode }), now).run();
      }
      for (const claim of document.claims ?? []) await upsertKnownClaim(company, document, documentId, claim, now);
      if (document.catalyst) {
        const catalystId = `research-known-catalyst:${company.id}:${document.id}`;
        await d1.prepare(`INSERT INTO research_catalysts
          (id,company_id,title,description,catalyst_type,expected_date,importance,status,related_document_id,created_at,updated_at,deleted_at)
          VALUES (?,?,?,?,'EARNINGS',?,'CRITICAL','UPCOMING',?,?,?,NULL)
          ON CONFLICT(id) DO UPDATE SET title=excluded.title,description=excluded.description,expected_date=excluded.expected_date,
            importance='CRITICAL',status=CASE WHEN research_catalysts.status='OCCURRED' THEN 'OCCURRED' ELSE 'UPCOMING' END,
            related_document_id=excluded.related_document_id,updated_at=excluded.updated_at,deleted_at=NULL`)
          .bind(catalystId, company.id, document.catalyst.title, document.catalyst.description,
            document.catalyst.expectedDate, documentId, now, now).run();
      }
    }
    await d1.prepare(`INSERT OR IGNORE INTO research_audit_logs
      (id,entity_type,entity_id,action,old_value,new_value,actor_type,actor_label,created_at)
      VALUES (?,'Company',?,'STARTER_DOSSIER_READY',NULL,?,'SYSTEM','company-starter-dossier',?)`)
      .bind(dossierMarkerId, company.id, JSON.stringify({ version: 2, ticker: company.ticker, documents: knownDocuments.length }), now).run();
  }
}

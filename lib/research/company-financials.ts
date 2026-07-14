import { getD1 } from "../../db";
import { sha256Hex } from "./connectors/sec";

type KnownFinancialDocument = {
  ticker: string;
  id: string;
  title: string;
  url: string;
  publishedAt: string;
  periodLabel: string;
  rawExcerpt: string;
  summary: string;
};

const knownFinancialDocuments: KnownFinancialDocument[] = [{
  ticker: "NVDA",
  id: "nvda-fy2027-q1-results",
  title: "NVIDIA Announces Financial Results for First Quarter Fiscal 2027",
  url: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-First-Quarter-Fiscal-2027/default.aspx",
  publishedAt: "2026-05-20T20:20:00.000Z",
  periodLabel: "FY2027 Q1",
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
  summary: "NVIDIA FY2027 Q1 官方业绩公告摘录。系统保存关键披露和原始直链，并在后台预加载 AI 摘要与逐条 Claims。",
}];

export async function ensureKnownCompanyFinancials(asOf = new Date()): Promise<void> {
  const d1 = getD1();
  const now = asOf.toISOString();
  const companies = await d1.prepare(`SELECT id,ticker FROM research_companies WHERE archived_at IS NULL`)
    .all<{ id: string; ticker: string }>();
  for (const company of companies.results) {
    for (const financial of knownFinancialDocuments.filter((item) => item.ticker === company.ticker.toUpperCase())) {
      const sourceId = `research-source-${financial.ticker.toLowerCase()}-ir`;
      await d1.prepare(`INSERT INTO research_sources
        (id,name,domain,source_type,credibility_level,default_reliability_score,notes,is_active,failed_link_count,created_at,updated_at,deleted_at)
        VALUES (?,?,'investor.nvidia.com','COMPANY_IR','A',100,'Official company Investor Relations disclosure.',1,0,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET is_active=1,updated_at=excluded.updated_at,deleted_at=NULL`)
        .bind(sourceId, `${financial.ticker} Investor Relations`, now, now).run();
      const documentId = `research-financial:${company.id}:${financial.id}`;
      const hash = await sha256Hex(financial.rawExcerpt);
      const tags = JSON.stringify(["live", "official-financial", "financial-prefetch", "earnings", "source-excerpt", financial.periodLabel]);
      await d1.prepare(`INSERT INTO research_documents
        (id,company_id,source_id,title,url,canonical_url,author,published_at,event_at,event_end_at,activity_kind,date_confidence,
         imported_at,fetched_at,raw_text,summary,document_type,source_level_snapshot,language,content_hash,external_id,
         processing_status,review_status,is_primary_source,access_mode,mime_type,tags,created_at,updated_at,deleted_at)
        VALUES (?,?,?,?,?,?,?, ?,?,NULL,'EARNINGS','CONFIRMED',?,?,?,?, 'EARNINGS_RELEASE','A','en',?,?,
          'UNPROCESSED','PENDING',1,'EXCERPT','text/plain; charset=utf-8',?,?,?,NULL)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,canonical_url=excluded.canonical_url,
          raw_text=excluded.raw_text,summary=excluded.summary,content_hash=excluded.content_hash,tags=excluded.tags,
          deleted_at=NULL,updated_at=excluded.updated_at`)
        .bind(documentId, company.id, sourceId, financial.title, financial.url, financial.url, "NVIDIA Corporation",
          financial.publishedAt, financial.publishedAt, now, now, financial.rawExcerpt, financial.summary, hash,
          `official-financial:${financial.id}`, tags, now, now).run();
    }
  }
}

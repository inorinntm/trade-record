export type CuratedSourceLevel = "A" | "B" | "C" | "D" | "E";

export interface CuratableResearchDocument {
  id: string;
  companyId?: string | null;
  title: string;
  publishedAt?: string | null;
  eventAt?: string | null;
  importedAt?: string | null;
  createdAt?: string | null;
  documentType?: string | null;
  activityKind?: string | null;
  sourceLevel: CuratedSourceLevel;
  isPrimarySource?: boolean | null;
  originalSourceDocumentId?: string | null;
  duplicateGroupId?: string | null;
  isFavorite?: boolean;
}

export interface CuratedResearchDocument<T extends CuratableResearchDocument> {
  document: T;
  reason: string;
  publishedTime: number;
}

const DAY = 86_400_000;

export function researchDocumentTimestamp(document: CuratableResearchDocument): number {
  for (const value of [document.publishedAt, document.eventAt, document.importedAt, document.createdAt]) {
    if (!value) continue;
    const time = new Date(value).getTime();
    if (Number.isFinite(time)) return time;
  }
  return 0;
}

export function sortResearchDocumentsNewestFirst<T extends CuratableResearchDocument>(documents: readonly T[]): T[] {
  return [...documents].sort((left, right) => {
    const byTime = researchDocumentTimestamp(right) - researchDocumentTimestamp(left);
    return byTime || right.title.localeCompare(left.title);
  });
}

function researchBucket(document: CuratableResearchDocument): string {
  const title = document.title.toLowerCase();
  const kind = `${document.documentType ?? ""} ${document.activityKind ?? ""}`.toUpperCase();
  if (/\b10-k\b/.test(title)) return "ANNUAL_REPORT";
  if (/\b10-q\b/.test(title)) return "QUARTERLY_REPORT";
  if (/\b8-k\b/.test(title)) return "MATERIAL_FILING";
  if (/def\s*14a|proxy statement/.test(title)) return "PROXY";
  if (/s-3|424b|prospectus|capital raise|offering/.test(title)) return "CAPITAL_MARKETS";
  if (kind.includes("EARNINGS_RELEASE") || kind.includes("EARNINGS")) return "EARNINGS";
  if (kind.includes("TRANSCRIPT")) return "TRANSCRIPT";
  if (kind.includes("PRESENTATION")) return "PRESENTATION";
  if (kind.includes("CONFERENCE") || kind.includes("INVESTOR_EVENT") || kind.includes("ANNUAL_MEETING")) return "INVESTOR_EVENT";
  if (kind.includes("REGULATORY") || kind.includes("COURT") || kind.includes("GOVERNMENT")) return "REGULATORY";
  if (kind.includes("PRESS_RELEASE") || kind.includes("PRODUCT_EVENT")) return "COMPANY_UPDATE";
  if (kind.includes("NEWS") || kind.includes("MEDIA_NEWS")) return "FACT_NEWS";
  if (kind.includes("RESEARCH_REPORT") || kind.includes("MEDIA_ANALYSIS")) return "RESEARCH";
  return document.isPrimarySource ? "OTHER_PRIMARY" : "OTHER";
}

function isRoutineOwnershipFiling(document: CuratableResearchDocument): boolean {
  const value = document.title.toLowerCase();
  return /(?:^|\s|[-:])(form\s*)?(3|4|5|144)(?:\s|[-:]|$)/.test(value)
    || /insider transaction|statement of changes in beneficial ownership|schedule\s+13[gd]|sc\s+13[gd]|px14a6g|form\s+sd/.test(value);
}

const BUCKET_RULES: Record<string, { maxAgeDays: number; limit: number; reason: string }> = {
  ANNUAL_REPORT: { maxAgeDays: 550, limit: 1, reason: "最新年度报告" },
  QUARTERLY_REPORT: { maxAgeDays: 400, limit: 4, reason: "最近四个季度申报" },
  MATERIAL_FILING: { maxAgeDays: 365, limit: 8, reason: "近期重大 SEC 申报" },
  PROXY: { maxAgeDays: 550, limit: 1, reason: "最新股东大会 / 治理材料" },
  CAPITAL_MARKETS: { maxAgeDays: 365, limit: 4, reason: "融资与资本结构材料" },
  EARNINGS: { maxAgeDays: 400, limit: 4, reason: "最近四次财报" },
  TRANSCRIPT: { maxAgeDays: 400, limit: 4, reason: "最近四次管理层 Transcript" },
  PRESENTATION: { maxAgeDays: 365, limit: 5, reason: "近期核心 Presentation" },
  INVESTOR_EVENT: { maxAgeDays: 270, limit: 6, reason: "近期投资者活动" },
  REGULATORY: { maxAgeDays: 365, limit: 6, reason: "近期监管 / 法律材料" },
  COMPANY_UPDATE: { maxAgeDays: 120, limit: 8, reason: "近四个月公司重要更新" },
  FACT_NEWS: { maxAgeDays: 45, limit: 10, reason: "近 45 天高质量事实报道" },
  RESEARCH: { maxAgeDays: 60, limit: 8, reason: "近 60 天研究分析" },
  OTHER_PRIMARY: { maxAgeDays: 180, limit: 5, reason: "近期原始来源" },
  OTHER: { maxAgeDays: 30, limit: 4, reason: "近期补充材料" },
};

/**
 * Builds a current-research reading list without deleting the immutable archive.
 * The list intentionally favors current primary evidence and caps repetitive categories.
 */
export function curateCurrentResearchDocuments<T extends CuratableResearchDocument>(
  documents: readonly T[],
  now = new Date(),
): Array<CuratedResearchDocument<T>> {
  const sorted = sortResearchDocumentsNewestFirst(documents);
  const counts = new Map<string, number>();
  const nowTime = now.getTime();
  const selected: Array<CuratedResearchDocument<T>> = [];

  for (const document of sorted) {
    const publishedTime = researchDocumentTimestamp(document);
    const ageDays = publishedTime > 0 ? Math.max(0, (nowTime - publishedTime) / DAY) : Number.POSITIVE_INFINITY;
    const bucket = researchBucket(document);
    const rule = BUCKET_RULES[bucket] ?? BUCKET_RULES.OTHER;
    const countKey = `${document.companyId}:${bucket}`;
    const used = counts.get(countKey) ?? 0;

    if (document.isFavorite) {
      selected.push({ document, reason: "你已收藏", publishedTime });
      counts.set(countKey, used + 1);
      continue;
    }
    if (document.sourceLevel === "D" || document.sourceLevel === "E") continue;
    if (document.originalSourceDocumentId || document.duplicateGroupId && !document.isPrimarySource) continue;
    if (isRoutineOwnershipFiling(document)) continue;
    if (ageDays > rule.maxAgeDays || used >= rule.limit) continue;

    // Secondary research is deliberately much fresher than primary filings.
    if (!document.isPrimarySource && document.sourceLevel === "C" && !["RESEARCH", "FACT_NEWS"].includes(bucket)) continue;
    selected.push({ document, reason: rule.reason, publishedTime });
    counts.set(countKey, used + 1);
  }

  return selected;
}

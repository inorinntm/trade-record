export const researchReadViews = ["dashboard", "inbox", "market", "companies", "company", "financials", "documents", "claims", "sources", "search"] as const;

export type ResearchReadView = typeof researchReadViews[number];
export type ResearchReadSection = "documents" | "engagements" | "claims" | "claimSources" | "claimRelations" | "scenarios" | "scenarioEvidence" | "catalysts" | "risks" | "feeds" | "checkpoints" | "notes" | "auditLogs" | "aiRecords" | "marketSummary";

const viewSections: Record<ResearchReadView, readonly ResearchReadSection[]> = {
  dashboard: ["documents", "claims", "claimSources", "claimRelations", "catalysts", "risks", "aiRecords"],
  inbox: ["documents", "claims", "claimRelations", "catalysts", "risks"],
  market: ["documents", "engagements", "claims", "aiRecords", "marketSummary"],
  companies: ["documents", "claims", "scenarios", "catalysts", "risks", "checkpoints"],
  company: ["documents", "engagements", "claims", "claimSources", "claimRelations", "scenarios", "scenarioEvidence", "catalysts", "risks", "checkpoints", "notes", "auditLogs", "aiRecords"],
  financials: [],
  documents: ["documents", "engagements", "claims", "aiRecords"],
  claims: ["documents", "claims", "claimSources", "claimRelations", "scenarios", "scenarioEvidence"],
  sources: ["documents", "claims", "claimSources", "feeds"],
  search: ["documents", "claims", "catalysts", "risks", "notes"],
};

export function parseResearchReadView(value: string | null | undefined): ResearchReadView {
  return researchReadViews.includes(value as ResearchReadView) ? value as ResearchReadView : "dashboard";
}

export function researchReadSections(view: ResearchReadView): ReadonlySet<ResearchReadSection> {
  return new Set(viewSections[view]);
}

export function researchDocumentLimit(view: ResearchReadView): number {
  if (view === "company") return 180;
  if (view === "market") return 160;
  if (view === "documents" || view === "search") return 300;
  if (view === "dashboard" || view === "inbox") return 120;
  return 200;
}

export function researchClaimLimit(view: ResearchReadView): number {
  if (view === "company") return 350;
  if (view === "claims" || view === "search") return 600;
  if (view === "dashboard" || view === "inbox") return 200;
  return 300;
}

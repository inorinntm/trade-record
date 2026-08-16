"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BellRing,
  BookOpenCheck,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleGauge,
  ExternalLink,
  FileSearch,
  FileText,
  Heart,
  GitBranch,
  Globe2,
  History,
  LibraryBig,
  Languages,
  Link2,
  Menu,
  MessageSquareQuote,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation,
  Quote,
  Radio,
  RefreshCw,
  Rss,
  Search,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  Newspaper,
  Download,
  Trash2,
  X,
} from "lucide-react";
import { ResearchFormModal, type ResearchFormKind, type ResearchMutation } from "./research-forms";
import {
  curateCurrentResearchDocuments,
  sortResearchDocumentsNewestFirst,
} from "../../lib/research/document-curation";
import { isFormalResearchClaim } from "../../lib/research/claim-policy";
import { cpiMetricRows, parseCpiReleaseText } from "../../lib/research/macro-release";
import type { FinancialAiAnalysis, StructuredFinancials } from "../../lib/research/structured-financials";
import {
  companyLabel,
  emptyResearchPayload,
  listValue,
  type Materiality,
  type ResearchCatalyst,
  type ResearchClaim,
  type ResearchCompany,
  type ResearchDocument,
  type ResearchDocumentEngagement,
  type ResearchDocumentTranslation,
  type ResearchInboxItem,
  type ResearchNote,
  type ResearchPayload,
  type ResearchReviewTask,
  type ResearchRisk,
  type ResearchScenario,
  type ResearchSource,
  type ResearchView,
  type SourceLevel,
} from "./research-types";

type Notice = { tone: "success" | "error"; message: string } | null;
type ResearchLocale = "zh" | "en";
type ResearchRoute = { view: ResearchView; companyId?: string };

function researchRouteFromPath(pathname: string): ResearchRoute | null {
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  const routes: Record<string, ResearchView> = {
    "/research": "dashboard", "/research/inbox": "inbox", "/research/market": "market",
    "/research/companies": "companies", "/research/documents": "documents", "/research/claims": "claims",
    "/research/sources": "sources", "/research/search": "search",
  };
  if (routes[normalizedPath]) return { view: routes[normalizedPath] };
  const financialsMatch = normalizedPath.match(/^\/research\/companies\/([^/]+)\/financials$/);
  if (financialsMatch) return { view: "financials", companyId: decodeURIComponent(financialsMatch[1]) };
  const companyMatch = normalizedPath.match(/^\/research\/companies\/([^/]+)$/);
  return companyMatch ? { view: "company", companyId: decodeURIComponent(companyMatch[1]) } : null;
}
const ResearchLocaleContext = createContext<ResearchLocale>("zh");
const useResearchLocale = () => useContext(ResearchLocaleContext);
const rcopy = (locale: ResearchLocale, zh: string, en: string) => locale === "en" ? en : zh;
const researchPayloadCache = new Map<string, { payload: ResearchPayload; updatedAt: number }>();

const researchNav = [
  ["dashboard", "变化总览", "Overview", BookOpenCheck, "/research"],
  ["inbox", "Research Inbox", "Research Inbox", BellRing, "/research/inbox"],
  ["market", "大盘信息流", "Market Flow", Globe2, "/research/market"],
  ["companies", "公司清单", "Companies", Building2, "/research/companies"],
  ["documents", "原始文档", "Source Documents", FileText, "/research/documents"],
  ["claims", "Claims", "Claims", MessageSquareQuote, "/research/claims"],
  ["sources", "来源管理", "Sources", Rss, "/research/sources"],
  ["search", "全局搜索", "Search", Search, "/research/search"],
] as const;

const sourceLabels: Record<SourceLevel, string> = { A: "Primary", B: "Fact News", C: "Research", D: "SNS Lead", E: "Low Confidence" };
const materialityOrder: Record<Materiality, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

function normalizePayload(input: unknown): ResearchPayload {
  const value = input && typeof input === "object" ? input as Partial<ResearchPayload> : {};
  const array = <T,>(candidate: T[] | undefined): T[] => Array.isArray(candidate) ? candidate : [];
  return {
    companies: array(value.companies), sources: array(value.sources), documents: array(value.documents),
    documentEngagements: array(value.documentEngagements), documentTranslations: array(value.documentTranslations), claims: array(value.claims),
    claimSources: array(value.claimSources), claimRelations: array(value.claimRelations), scenarios: array(value.scenarios),
    scenarioEvidence: array(value.scenarioEvidence), catalysts: array(value.catalysts), risks: array(value.risks),
    reviewTasks: array(value.reviewTasks), fetchRuns: array(value.fetchRuns), dashboard: value.dashboard ?? null, dailyBrief: value.dailyBrief ?? null,
    monitoringCheckpoints: array(value.monitoringCheckpoints), inboxItems: array(value.inboxItems),
    inboxSummary: value.inboxSummary ?? { unread: 0, critical: 0, requiresAction: 0 },
    feedSubscriptions: array(value.feedSubscriptions), notes: array(value.notes), auditLogs: array(value.auditLogs),
    aiProcessingRecords: array(value.aiProcessingRecords),
    marketSummary: value.marketSummary ?? null,
  };
}

function dateText(value?: string | null, compact = false): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", compact
    ? { month: "short", day: "numeric", timeZone: "Asia/Tokyo" }
    : { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(date);
}

function relativeFreshness(value?: string | null, locale: ResearchLocale = "zh"): string {
  if (!value) return rcopy(locale, "尚未同步", "Not synced yet");
  const elapsed = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(elapsed)) return rcopy(locale, "时间未知", "Unknown time");
  const minutes = Math.max(0, Math.round(elapsed / 60_000));
  if (minutes < 2) return rcopy(locale, "刚刚更新", "Updated just now");
  if (minutes < 60) return rcopy(locale, `${minutes} 分钟前`, `${minutes}m ago`);
  const hours = Math.round(minutes / 60);
  if (hours < 48) return rcopy(locale, `${hours} 小时前`, `${hours}h ago`);
  return rcopy(locale, `${Math.round(hours / 24)} 天前`, `${Math.round(hours / 24)}d ago`);
}

function tags(value: ResearchCompany["tags"]): string[] { return listValue(value); }
function scenarioItems(value: ResearchScenario["assumptions"]): string[] { return listValue(value); }

function sourceLevel(document: ResearchDocument, sources: ResearchSource[]): SourceLevel {
  return document.sourceLevelSnapshot || sources.find((item) => item.id === document.sourceId)?.credibilityLevel || "C";
}

function companyFor(companyId: string | null | undefined, companies: ResearchCompany[]): ResearchCompany | undefined {
  return companies.find((company) => company.id === companyId) || (companyId === "research-system-market"
    ? { id: companyId, ticker: "MACRO", companyName: "大盘基本盘" }
    : undefined);
}

function cleanLivePayload(payload: ResearchPayload): { data: ResearchPayload; hiddenDemo: number } {
  const companies = payload.companies.filter((company) => !company.isDemo);
  const companyIds = new Set(companies.map((company) => company.id));
  const marketCompanyId = "research-system-market";
  const documents = payload.documents.filter((document) => !document.isDemo &&
    (!document.companyId || companyIds.has(document.companyId) || document.companyId === marketCompanyId || listValue(document.tags).includes("market-flow")));
  const documentIds = new Set(documents.map((document) => document.id));
  const claims = payload.claims.filter((claim) => !claim.isDemo &&
    (!claim.companyId || companyIds.has(claim.companyId) || claim.companyId === marketCompanyId) && (!claim.documentId || documentIds.has(claim.documentId)));
  const claimIds = new Set(claims.map((claim) => claim.id));
  const scenarios = payload.scenarios.filter((scenario) => !scenario.isDemo && companyIds.has(scenario.companyId));
  const scenarioIds = new Set(scenarios.map((scenario) => scenario.id));
  const hiddenDemo = payload.companies.length - companies.length + payload.documents.length - documents.length + payload.claims.length - claims.length + payload.scenarios.length - scenarios.length;
  return { hiddenDemo, data: {
    ...payload,
    companies,
    documents,
    documentEngagements: payload.documentEngagements.filter((item) => documentIds.has(item.documentId)),
    documentTranslations: payload.documentTranslations.filter((item) => documentIds.has(item.documentId)),
    claims,
    claimSources: payload.claimSources.filter((item) => claimIds.has(item.claimId) && documentIds.has(item.documentId)),
    claimRelations: payload.claimRelations.filter((item) => claimIds.has(item.sourceClaimId) && claimIds.has(item.targetClaimId)),
    scenarios,
    scenarioEvidence: payload.scenarioEvidence.filter((item) => scenarioIds.has(item.scenarioId) && claimIds.has(item.claimId)),
    catalysts: payload.catalysts.filter((item) => companyIds.has(item.companyId)),
    risks: payload.risks.filter((item) => companyIds.has(item.companyId)),
    reviewTasks: payload.reviewTasks.filter((item) => !item.companyId || companyIds.has(item.companyId) || item.companyId === marketCompanyId),
    monitoringCheckpoints: payload.monitoringCheckpoints.filter((item) => companyIds.has(item.companyId)),
    inboxItems: payload.inboxItems.filter((item) => companyIds.has(item.companyId) || item.companyId === marketCompanyId),
    fetchRuns: payload.fetchRuns.filter((item) => !item.companyId || companyIds.has(item.companyId) || item.companyId === marketCompanyId),
    feedSubscriptions: payload.feedSubscriptions.filter((item) => companyIds.has(item.companyId) || item.companyId === marketCompanyId),
    notes: payload.notes.filter((item) => !item.companyId || companyIds.has(item.companyId) || item.companyId === marketCompanyId),
    auditLogs: payload.auditLogs.filter((item) => !item.companyId || companyIds.has(item.companyId)),
    aiProcessingRecords: payload.aiProcessingRecords.filter((item) => !item.documentId || documentIds.has(item.documentId)),
  }};
}

export function ResearchApp({ view: initialView, companyId: initialCompanyId }: { view: ResearchView; companyId?: string }) {
  const [route, setRoute] = useState<ResearchRoute>(() => ({ view: initialView, companyId: initialCompanyId }));
  const view = route.view;
  const companyId = route.companyId;
  const cacheKey = `${view}:${companyId ?? ""}`;
  const cachedPayload = researchPayloadCache.get(cacheKey)?.payload;
  const [rawData, setRawData] = useState<ResearchPayload>(() => cachedPayload ?? emptyResearchPayload);
  const [loading, setLoading] = useState(() => !cachedPayload);
  const [syncing, setSyncing] = useState<"sec" | "ir" | "media" | "market" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [form, setForm] = useState<ResearchFormKind | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [locale, setLocale] = useState<ResearchLocale>("zh");

  const load = useCallback(async ({ blocking = false, fresh = true }: { blocking?: boolean; fresh?: boolean } = {}) => {
    const cached = researchPayloadCache.get(cacheKey)?.payload;
    if (cached) setRawData(cached);
    if (blocking && !cached) setLoading(true);
    try {
      const params = new URLSearchParams({ view });
      if (companyId) params.set("companyId", companyId);
      const response = await fetch(`/api/research?${params.toString()}`, fresh ? { cache: "no-cache" } : undefined);
      const result = await response.json() as unknown;
      if (!response.ok) throw new Error(typeof result === "object" && result && "error" in result ? String((result as { error: unknown }).error) : "研究数据读取失败");
      const payload = normalizePayload(result);
      researchPayloadCache.set(cacheKey, { payload, updatedAt: Date.now() });
      setRawData(payload);
    } catch (error) {
      setNotice({ tone: "error", message: error instanceof Error ? error.message : "研究数据读取失败" });
    } finally {
      if (blocking && !cached) setLoading(false);
    }
  }, [cacheKey, companyId, view]);

  useEffect(() => {
    // Initial API hydration runs once; subsequent refreshes are user actions.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load({ blocking: true, fresh: false });
  }, [load]);
  const refreshVisibleState = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load, refreshing]);
  useEffect(() => {
    const savedSidebar = localStorage.getItem("research-sidebar-collapsed");
    const savedLocale = localStorage.getItem("trade-record-locale");
    // Browser-only layout preference is restored after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSidebarCollapsed(savedSidebar !== "false");
    setLocale(savedLocale === "en" ? "en" : "zh");
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
  }, []);
  useEffect(() => { document.documentElement.lang = locale === "en" ? "en" : "zh-CN"; }, [locale]);

  useEffect(() => {
    const restoreRoute = () => {
      const next = researchRouteFromPath(window.location.pathname);
      if (next) setRoute(next);
    };
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, []);

  const handleInternalNavigation = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download")) return;
    const destination = new URL(link.href, window.location.href);
    if (destination.origin !== window.location.origin) return;
    const next = researchRouteFromPath(destination.pathname);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    window.history.pushState({}, "", `${destination.pathname}${destination.search}${destination.hash}`);
    setRoute(next);
    setMobileNav(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const { data, hiddenDemo } = useMemo(() => cleanLivePayload(rawData), [rawData]);
  const latestRun = useMemo(() => [...data.fetchRuns].sort((a, b) => String(b.completedAt || b.startedAt || "").localeCompare(String(a.completedAt || a.startedAt || "")))[0], [data.fetchRuns]);
  const latestDocument = useMemo(() => [...data.documents].sort((a, b) => String(b.importedAt || b.createdAt || "").localeCompare(String(a.importedAt || a.createdAt || "")))[0], [data.documents]);
  const freshestAt = [latestRun?.completedAt, latestRun?.startedAt, latestDocument?.importedAt, latestDocument?.createdAt].filter(Boolean).sort().at(-1) || null;
  const selectedCompany = data.companies.find((company) => company.id === companyId);
  const title = view === "company" ? companyLabel(selectedCompany || { id: "", ticker: rcopy(locale, "公司研究", "Company Research") })
    : view === "financials" ? `${companyLabel(selectedCompany || { id: "", ticker: rcopy(locale, "公司研究", "Company Research") })} · ${rcopy(locale, "财务分析", "Financial Analysis")}`
      : (() => { const item = researchNav.find(([key]) => key === view); return item ? rcopy(locale, item[1], item[2]) : rcopy(locale, "研究信息流", "Research Flow"); })();
  const toggleSidebar = () => setSidebarCollapsed((current) => {
    const next = !current;
    localStorage.setItem("research-sidebar-collapsed", String(next));
    return next;
  });

  const mutate: ResearchMutation = async (action, payload, successMessage) => {
    const response = await fetch("/api/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, data: payload }) });
    const result = await response.json() as { error?: unknown };
    if (!response.ok) throw new Error(String(result.error || "保存失败"));
    setNotice({ tone: "success", message: successMessage });
    await load();
  };

  const sync = useCallback(async (provider: "sec" | "ir" | "media" | "market", targetCompanyId?: string, options: { silent?: boolean; refresh?: boolean } = {}) => {
    if (!options.silent) {
      setSyncing(provider);
      setNotice(null);
    }
    try {
      const response = await fetch("/api/research/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider, companyId: targetCompanyId, refreshMode: options.silent ? "BACKGROUND" : "MANUAL" }) });
      const result = await response.json() as { error?: unknown; message?: unknown; runs?: Array<{ importedCount?: number }> };
      if (!response.ok) throw new Error(String(result.error || `${provider.toUpperCase()} 同步失败`));
      if (!options.silent) setNotice({ tone: "success", message: String(result.message || "信息订阅已更新") });
      if (options.refresh !== false) await load();
      const importedCount = result.runs?.reduce((sum, run) => sum + Number(run.importedCount || 0), 0) ?? 0;
      if (importedCount > 0) {
        void fetch("/api/research/ai/preload", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(provider === "market" ? { marketOnly: true, limit: 2 } : { companyId: targetCompanyId, limit: 2 }),
        }).catch(() => undefined);
      }
    } catch (error) {
      if (!options.silent) setNotice({ tone: "error", message: error instanceof Error ? error.message : "信息更新失败" });
    } finally {
      if (!options.silent) setSyncing(null);
    }
  }, [load]);

  const changeLocale = (next: ResearchLocale) => { setLocale(next); localStorage.setItem("trade-record-locale", next); };

  return <ResearchLocaleContext.Provider value={locale}><div className="research-shell" onClickCapture={handleInternalNavigation}>
    <aside className={`research-sidebar ${sidebarCollapsed ? "research-sidebar-compact" : ""} ${mobileNav ? "research-sidebar-open" : ""}`}>
      <div className="research-brand"><Link className="research-brand-mark" href="/" title={rcopy(locale, "切换到 Trade Record", "Open Trade Record")} aria-label={rcopy(locale, "切换到 Trade Record", "Open Trade Record")}><ArrowLeft size={18}/></Link><Link className="research-brand-copy" href="/research"><b>Research Flow</b><small>{rcopy(locale, "研究信息流", "Research intelligence")}</small></Link></div>
      <button className="research-sidebar-collapse" onClick={toggleSidebar} aria-label={rcopy(locale, sidebarCollapsed ? "展开导航" : "收起导航", sidebarCollapsed ? "Expand navigation" : "Collapse navigation")} title={rcopy(locale, sidebarCollapsed ? "展开导航" : "收起导航", sidebarCollapsed ? "Expand navigation" : "Collapse navigation")}>{sidebarCollapsed ? <PanelLeftOpen size={15}/> : <PanelLeftClose size={15}/>}</button>
      <nav className="research-nav">{researchNav.map(([key, zh, en, Icon, href]) => { const label = rcopy(locale, zh, en); const badgeCount = key === "inbox" ? data.inboxSummary.unread : 0; return <Link key={key} href={href} title={sidebarCollapsed ? label : undefined} className={view === key || ((view === "company" || view === "financials") && key === "companies") ? "research-nav-active" : ""} onClick={() => setMobileNav(false)}><Icon size={17}/><span>{label}</span>{badgeCount > 0 && <em>{badgeCount > 99 ? "99+" : badgeCount}</em>}</Link>; })}</nav>
      <div className="research-sidebar-status"><span className={`research-live-dot ${latestRun?.status === "FAILED" ? "research-live-dot-error" : ""}`}/><div><b>Live source pipeline</b><small>{relativeFreshness(freshestAt, locale)}</small></div></div>
    </aside>
    {mobileNav && <button className="research-nav-backdrop" onClick={() => setMobileNav(false)} aria-label={rcopy(locale, "关闭导航", "Close navigation")}/>}
    <main className={`research-main ${sidebarCollapsed ? "research-main-collapsed" : ""}`}>
      <header className="research-topbar">
        <button className="research-icon-button research-mobile-menu" onClick={() => setMobileNav(true)} aria-label={rcopy(locale, "打开导航", "Open navigation")}><Menu size={19}/></button>
        <div className="research-title"><span>INSTITUTIONAL RESEARCH WORKFLOW</span><h1>{title}</h1></div>
        <div className="research-top-actions">
          {view === "dashboard" && <button type="button" className="research-button research-button-secondary research-top-refresh" disabled={refreshing} onClick={() => void refreshVisibleState()}>{refreshing ? <RefreshCw className="research-spin" size={14}/> : <RefreshCw size={14}/>} {rcopy(locale, "刷新状态", "Refresh status")}</button>}
          {view === "market" && <button type="button" className="research-button research-button-primary research-top-refresh" disabled={syncing === "market"} onClick={() => void sync("market")}>{syncing === "market" ? <RefreshCw className="research-spin" size={14}/> : <Globe2 size={14}/>} {rcopy(locale, "刷新大盘", "Refresh market")}</button>}
          <button type="button" className="research-button research-button-secondary research-locale-button" onClick={() => changeLocale(locale === "zh" ? "en" : "zh")} title={rcopy(locale, "切换至英文", "Switch to Chinese")}><Languages size={14}/>{locale === "zh" ? "EN" : "中"}</button>
          <div className="research-freshness"><Radio size={14}/><span><b>{refreshing ? rcopy(locale, "正在读取最新状态", "Reading latest status") : latestRun?.status === "FAILED" ? "Source issue" : data.companies.length ? rcopy(locale, "定时监控中", "Scheduled monitoring") : "Awaiting setup"}</b><small>{refreshing ? rcopy(locale, "不会触发外部来源同步", "External sources are not being synced") : relativeFreshness(freshestAt, locale)}</small></span></div>
          {data.companies.length > 0 && <div className="research-subscription-state"><Radio size={15}/><span><b>{rcopy(locale, "信息已订阅", "Sources subscribed")}</b><small>{rcopy(locale, "后台自动更新与过滤", "Background updates and filtering")}</small></span></div>}
        </div>
      </header>
      <div className="research-workspace">
      <div className="research-quick-create" aria-label={rcopy(locale, "快速创建", "Quick create")}><button onClick={() => setForm("company")}><Building2 size={14}/>{rcopy(locale, "公司", "Company")}</button><button onClick={() => setForm("source")}><Rss size={14}/>{rcopy(locale, "来源", "Source")}</button><button onClick={() => setForm("document")} disabled={!data.companies.length}><FileText size={14}/>{rcopy(locale, "文档", "Document")}</button><button onClick={() => setForm("claim")} disabled={!data.companies.length}><MessageSquareQuote size={14}/>Claim</button></div>
      {notice && <div className={`research-notice research-notice-${notice.tone}`}><span>{notice.tone === "success" ? <CheckCircle2 size={16}/> : <AlertTriangle size={16}/>} {notice.message}</span><button onClick={() => setNotice(null)} aria-label="关闭提示"><X size={15}/></button></div>}
      {hiddenDemo > 0 && <div className="research-demo-hidden"><ShieldCheck size={15}/>{rcopy(locale, `已隐藏 ${hiddenDemo} 条 Demo 记录；本模块只显示 Live 数据。`, `${hiddenDemo} demo records hidden; this workspace shows live data only.`)}</div>}
      {loading ? <ResearchLoading/> : <>
        {view === "dashboard" && <ResearchDashboard data={data} setForm={setForm} mutate={mutate}/>} 
        {view === "inbox" && <ResearchInboxView data={data} mutate={mutate}/>}
        {view === "market" && <MarketView data={data} mutate={mutate} sync={sync} syncing={syncing === "market"}/>}
        {view === "companies" && <CompaniesView data={data} setForm={setForm} mutate={mutate}/>} 
        {view === "company" && <CompanyView data={data} companyId={companyId || ""} setForm={setForm} mutate={mutate}/>}
        {view === "financials" && <FinancialsView data={data} companyId={companyId || ""}/>}
        {view === "documents" && <DocumentsView data={data} setForm={setForm} refresh={load}/>} 
        {view === "claims" && <ClaimsView data={data} setForm={setForm} mutate={mutate}/>} 
        {view === "sources" && <SourcesView data={data} setForm={setForm} mutate={mutate}/>} 
        {view === "search" && <SearchView data={data}/>} 
      </>}
      </div>
    </main>
    {form && <ResearchFormModal kind={form} companies={data.companies} sources={data.sources} documents={data.documents} mutate={mutate} onClose={() => setForm(null)} initialCompanyId={companyId}/>} 
  </div></ResearchLocaleContext.Provider>;
}

function ResearchLoading() { return <div className="research-loading"><div/><div/><div/><div className="research-loading-wide"/></div>; }

function inboxDocument(item: ResearchInboxItem, data: ResearchPayload): ResearchDocument | undefined {
  const claimDocumentId = item.claimId ? data.claims.find((claim) => claim.id === item.claimId)?.documentId : null;
  const relation = item.claimRelationId ? data.claimRelations.find((candidate) => candidate.id === item.claimRelationId) : null;
  const relationDocumentId = relation
    ? data.claims.find((claim) => claim.id === relation.sourceClaimId)?.documentId || data.claims.find((claim) => claim.id === relation.targetClaimId)?.documentId
    : null;
  const catalystDocumentId = item.catalystId ? data.catalysts.find((catalyst) => catalyst.id === item.catalystId)?.relatedDocumentId : null;
  const riskClaimId = item.riskId ? data.risks.find((risk) => risk.id === item.riskId)?.supportingClaimId : null;
  const riskDocumentId = riskClaimId ? data.claims.find((claim) => claim.id === riskClaimId)?.documentId : null;
  const documentId = item.documentId || claimDocumentId || relationDocumentId || catalystDocumentId || riskDocumentId;
  return documentId ? data.documents.find((document) => document.id === documentId) : undefined;
}

function ResearchDashboard({ data, setForm, mutate }: { data: ResearchPayload; setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const formalClaims = data.claims.filter(isFormalResearchClaim);
  const materialClaims = formalClaims.filter((claim) => claim.materiality === "CRITICAL" || claim.materiality === "HIGH");
  const upcoming = [...data.catalysts].filter((item) => !item.status || ["UPCOMING", "UNKNOWN"].includes(item.status)).sort((a, b) => String(a.expectedDate || "9999").localeCompare(String(b.expectedDate || "9999"))).slice(0, 6);
  const latestClaims = [...materialClaims].sort((a, b) => String(b.lastObservedAt || b.createdAt || "").localeCompare(String(a.lastObservedAt || a.createdAt || ""))).slice(0, 5);
  const inboxItems = data.inboxItems.filter((item) => item.status === "UNREAD").slice(0, 6);
  const criticalItems = data.inboxItems.filter((item) => item.status === "UNREAD" && item.severity === "CRITICAL");
  const aiProcessed = data.aiProcessingRecords.filter((item) => ["REVIEW_REQUIRED", "SUCCEEDED"].includes(item.status || "")).length;
  const aiPendingReview = data.aiProcessingRecords.filter((item) => item.status === "REVIEW_REQUIRED").length;

  if (!data.companies.length) return <EmptyOnboarding setForm={setForm} mutate={mutate}/>;
  return <div className="research-page-stack">
    <section className="research-metric-grid"><ResearchMetric label={rcopy(locale, "订阅公司", "Subscribed companies")} value={data.companies.length} hint={rcopy(locale, "持续监控官方披露与重要新闻", "Monitoring official filings and material news")} icon={<Building2/>}/><ResearchMetric label={rcopy(locale, "未读变化", "Unread changes")} value={data.inboxItems.filter((item) => item.status === "UNREAD").length} hint={rcopy(locale, "只统计研究基线之后的新增内容", "New items since the research baseline")} icon={<BellRing/>}/><ResearchMetric label={rcopy(locale, "必须处理", "Action required")} value={data.inboxItems.filter((item) => item.status === "UNREAD" && item.requiresAction).length} hint={rcopy(locale, `${criticalItems.length} 条 Critical`, `${criticalItems.length} Critical`)} icon={<ShieldAlert/>}/><ResearchMetric label={rcopy(locale, "AI 已整理", "AI processed")} value={aiProcessed} hint={rcopy(locale, `${aiPendingReview} 项等待人工确认`, `${aiPendingReview} awaiting human review`)} icon={<MessageSquareQuote/>}/></section>
    <section className="research-dashboard-grid">
      <ResearchPanel title="Research Inbox" subtitle={inboxItems.length ? rcopy(locale, `${inboxItems.length} 条未读变化 · 按重要性排序`, `${inboxItems.length} unread changes · sorted by materiality`) : rcopy(locale, "系统只推送可能改变基本面判断的信息", "Only information that may change the fundamental view is surfaced")} className="research-panel-wide">
        {inboxItems.length ? <div className="research-change-list">{inboxItems.map((item) => { const document = inboxDocument(item, data); return <article key={item.id}><span className={`research-change-icon research-material-${item.severity.toLowerCase()}`}><Activity size={15}/></span><div><b>{item.title}</b><p>{item.reason}</p><small>{companyFor(item.companyId, data.companies)?.ticker || "—"} · {dateText(item.eventAt, true)}</small></div><div className="research-change-actions">{document && <button type="button" className="research-inline-action research-inline-source" onClick={() => setSelectedDocumentId(document.id)}><FileText size={13}/>{rcopy(locale, "查看原文", "View source")}</button>}<button type="button" className="research-inline-action" onClick={() => void mutate("markInboxItem", { id: item.id, status: item.requiresAction || item.severity === "CRITICAL" ? "ACKNOWLEDGED" : "READ" }, item.requiresAction ? rcopy(locale, "重要变化已确认处理", "Material change acknowledged") : rcopy(locale, "变化已标为已读", "Change marked as read"))}>{item.requiresAction || item.severity === "CRITICAL" ? rcopy(locale, "确认已处理", "Acknowledge") : rcopy(locale, "已读", "Mark read")}</button></div></article>; })}</div> : <ResearchEmpty icon={<BellRing/>} title={rcopy(locale, "没有未读的重要变化", "No unread material changes")} text={rcopy(locale, "系统仍会在后台检查；促销、社区活动等低影响内容不会进入 Inbox。", "Background monitoring continues; promotional and low-impact community items stay out of the Inbox.")}/>}
        {inboxItems.length > 0 && <Link className="research-panel-link" href="/research/inbox">{rcopy(locale, "查看完整 Research Inbox", "Open full Research Inbox")} <ChevronRight size={14}/></Link>}
      </ResearchPanel>
      <ResearchPanel title={rcopy(locale, "新增高重要性 Claims", "New high-materiality claims")} subtitle={rcopy(locale, "仅显示人工确认后的记录", "Human-confirmed records only")}><div className="research-claim-mini-list">{latestClaims.map((claim) => <Link href="/research/claims" key={claim.id}><div><span className={`research-pill research-claim-${(claim.claimType || "FACT").toLowerCase()}`}>{claim.claimType || "FACT"}</span><span className={`research-pill research-material-${(claim.materiality || "MEDIUM").toLowerCase()}`}>{claim.materiality || "MEDIUM"}</span></div><b>{claim.claimText}</b><small>{companyFor(claim.companyId, data.companies)?.ticker || "—"} · {dateText(claim.lastObservedAt || claim.createdAt, true)}</small></Link>)}{!latestClaims.length && <ResearchEmpty icon={<Quote/>} title={rcopy(locale, "尚无高重要性 Claim", "No high-materiality claims yet")} text={rcopy(locale, "AI 建议需在文档详情中确认后才会进入这里。", "AI suggestions appear here only after review in the document detail.")}/>}</div></ResearchPanel>
      <ResearchPanel title="Upcoming Catalysts" subtitle={rcopy(locale, "业务事件，不包含价格触发条件", "Business events only; no price triggers")}><div className="research-catalyst-list">{upcoming.map((item) => <article key={item.id}><CalendarDays size={16}/><div><b>{item.title}</b><small>{companyFor(item.companyId, data.companies)?.ticker || "—"} · {item.catalystType || "OTHER"}</small></div><time>{dateText(item.expectedDate, true)}</time></article>)}{!upcoming.length && <ResearchEmpty icon={<CalendarDays/>} title={rcopy(locale, "暂无未来 Catalyst", "No upcoming catalysts")} text={rcopy(locale, "公司事件与监管节点会按时间显示。", "Company events and regulatory milestones appear by date.")}/>}</div></ResearchPanel>
      <ResearchPanel title="Source Health" subtitle={rcopy(locale, "关注缺失原始来源与同步失败", "Track missing primary sources and sync failures")}><SourceHealth data={data}/></ResearchPanel>
    </section>
    {selectedDocumentId && <ActivityDetailDrawer documentId={selectedDocumentId} mutate={mutate} onClose={() => setSelectedDocumentId(null)}/>}
  </div>;
}

function ResearchInboxView({ data, mutate }: { data: ResearchPayload; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const [severity, setSeverity] = useState<"ALL" | Materiality>("ALL");
  const [companyId, setCompanyId] = useState("ALL");
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [actionLimit, setActionLimit] = useState(20);
  const [reviewLimit, setReviewLimit] = useState(20);
  const [bulkWorking, setBulkWorking] = useState(false);
  const visibleItems = data.inboxItems.filter((item) => item.status === "UNREAD" &&
    (severity === "ALL" || item.severity === severity) && (companyId === "ALL" || item.companyId === companyId));
  const actionItems = visibleItems.filter((item) => item.requiresAction || item.severity === "CRITICAL");
  const reviewItems = visibleItems.filter((item) => !item.requiresAction && item.severity !== "CRITICAL");
  const selectedItems = visibleItems.filter((item) => selectedIds.has(item.id));
  const selectedHasProtected = selectedItems.some((item) => item.requiresAction || item.severity === "CRITICAL");
  const toggleSelected = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const updateSelected = async (action: "READ" | "ACKNOWLEDGED" | "DISMISSED" | "SNOOZE") => {
    if (!selectedItems.length || bulkWorking) return;
    setBulkWorking(true);
    try {
      const snoozeHours = selectedHasProtected ? 4 : 24;
      await mutate("updateInboxItems", {
        ids: selectedItems.map((item) => item.id),
        action,
        ...(action === "SNOOZE" ? { snoozedUntil: new Date(Date.now() + snoozeHours * 60 * 60 * 1000).toISOString() } : {}),
      }, action === "SNOOZE" ? rcopy(locale, `已稍后处理 ${selectedItems.length} 条变化`, `${selectedItems.length} changes snoozed`) : rcopy(locale, `已更新 ${selectedItems.length} 条变化`, `${selectedItems.length} changes updated`));
      setSelectedIds(new Set());
    } finally {
      setBulkWorking(false);
    }
  };
  const changeCompany = (value: string) => { setCompanyId(value); setSelectedIds(new Set()); setActionLimit(20); setReviewLimit(20); };
  const changeSeverity = (value: "ALL" | Materiality) => { setSeverity(value); setSelectedIds(new Set()); setActionLimit(20); setReviewLimit(20); };
  const renderItems = (items: ResearchInboxItem[], empty: string, limit: number, onMore: () => void) => items.length ? <div className="research-inbox-list">{items.slice(0, limit).map((item) => {
    const company = companyFor(item.companyId, data.companies);
    const document = inboxDocument(item, data);
    return <article key={item.id} className={`research-inbox-card research-inbox-${item.severity.toLowerCase()}`}>
      <header><div><label className="research-inbox-select"><input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelected(item.id)} aria-label={rcopy(locale, `选择 ${item.title}`, `Select ${item.title}`)}/></label><span className={`research-pill research-material-${item.severity.toLowerCase()}`}>{item.severity}</span><span className="research-pill">{item.itemType.replaceAll("_", " ")}</span></div><time>{dateText(item.eventAt)}</time></header>
      <h3>{item.title}</h3>
      {item.summary && <p>{item.summary}</p>}
      <div className="research-inbox-reason"><ShieldCheck size={15}/><span>{item.reason}</span></div>
      <footer><Link href={`/research/companies/${item.companyId}`}>{company?.ticker || rcopy(locale, "公司研究", "Company research")} <ChevronRight size={14}/></Link><div className="research-inbox-source-actions">{document && <button type="button" className="research-button research-button-quiet" onClick={() => setSelectedDocumentId(document.id)}><FileText size={14}/>{rcopy(locale, "查看保存原文", "View saved source")}</button>}{document?.url && <a className="research-button research-button-quiet" href={document.url} target="_blank" rel="noreferrer">{rcopy(locale, "外部原始链接", "Original external link")} <ExternalLink size={13}/></a>}<button type="button" className="research-button research-button-quiet" onClick={() => void mutate("updateInboxItems", { ids: [item.id], action: "SNOOZE", snoozedUntil: new Date(Date.now() + (item.requiresAction || item.severity === "CRITICAL" ? 4 : 24) * 60 * 60 * 1000).toISOString() }, item.requiresAction || item.severity === "CRITICAL" ? rcopy(locale, "已稍后 4 小时", "Snoozed 4 hours") : rcopy(locale, "已稍后 1 天", "Snoozed 1 day"))}><History size={14}/>{item.requiresAction || item.severity === "CRITICAL" ? rcopy(locale, "稍后 4 小时", "Snooze 4h") : rcopy(locale, "稍后 1 天", "Snooze 1d")}</button><button type="button" className="research-button research-button-primary" onClick={() => void mutate("markInboxItem", { id: item.id, status: item.requiresAction || item.severity === "CRITICAL" ? "ACKNOWLEDGED" : "READ" }, item.requiresAction ? rcopy(locale, "重要变化已确认处理", "Material change acknowledged") : rcopy(locale, "变化已标为已读", "Change marked as read"))}>{item.requiresAction || item.severity === "CRITICAL" ? rcopy(locale, "确认已处理", "Acknowledge") : rcopy(locale, "标为已读", "Mark read")}</button></div></footer>
    </article>;
  })}{items.length > limit && <button type="button" className="research-inbox-load-more" onClick={onMore}>{rcopy(locale, `再显示 ${Math.min(20, items.length - limit)} 条 · 仍有 ${items.length - limit} 条`, `Show ${Math.min(20, items.length - limit)} more · ${items.length - limit} remaining`)}</button>}</div> : <ResearchEmpty icon={<Check/>} title={empty} text={rcopy(locale, "新的高影响披露、纠正、冲突、风险与临近事件会自动进入这里。", "New high-impact filings, corrections, conflicts, risks and approaching events appear here automatically.")}/>;
  return <div className="research-page-stack">
    <section className="research-page-head"><div><span className="research-eyebrow">PERSISTENT CHANGE QUEUE</span><h2>Research Inbox</h2><p>{rcopy(locale, "从上次研究基线之后，只保留可能改变判断的变化。Critical 项不会因为打开页面而自动消失。", "Only changes that may alter the research view are kept after the last baseline. Critical items never disappear merely because the page was opened.")}</p></div></section>
    <div className="research-filterbar"><select value={companyId} onChange={(event) => changeCompany(event.target.value)}><option value="ALL">{rcopy(locale, "全部公司", "All companies")}</option>{data.companies.map((company) => <option value={company.id} key={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select><select value={severity} onChange={(event) => changeSeverity(event.target.value as "ALL" | Materiality)}><option value="ALL">{rcopy(locale, "全部重要性", "All materiality")}</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select><span>{visibleItems.length} {rcopy(locale, "条待处理", "pending")}</span></div>
    {selectedItems.length > 0 && <section className="research-inbox-bulk" aria-label={rcopy(locale, "批量处理 Research Inbox", "Bulk actions for Research Inbox")}><div><b>{rcopy(locale, `已选择 ${selectedItems.length} 条`, `${selectedItems.length} selected`)}</b><small>{selectedHasProtected ? rcopy(locale, "包含必须明确确认的变化", "Includes changes requiring explicit acknowledgement") : rcopy(locale, "可批量处理", "Ready for bulk action")}</small></div><div><button type="button" className="research-button research-button-quiet" disabled={bulkWorking} onClick={() => void updateSelected("SNOOZE")}><History size={14}/>{selectedHasProtected ? rcopy(locale, "稍后 4 小时", "Snooze 4h") : rcopy(locale, "稍后 1 天", "Snooze 1d")}</button><button type="button" className="research-button research-button-quiet" disabled={bulkWorking || selectedHasProtected} onClick={() => void updateSelected("READ")}><Check size={14}/>{rcopy(locale, "标为已读", "Mark read")}</button><button type="button" className="research-button research-button-primary" disabled={bulkWorking} onClick={() => void updateSelected("ACKNOWLEDGED")}><ShieldCheck size={14}/>{rcopy(locale, "确认已处理", "Acknowledge")}</button><button type="button" className="research-icon-button" disabled={bulkWorking} onClick={() => setSelectedIds(new Set())} aria-label={rcopy(locale, "清除选择", "Clear selection")}><X size={15}/></button></div></section>}
    <section className="research-inbox-section"><header><div><ShieldAlert/><span><b>{rcopy(locale, "必须处理", "Action required")}</b><small>{rcopy(locale, "仅保留已核验的破坏性事件、纠正/冲突、正式财报与连续数据源故障", "Verified disruptive events, corrections/conflicts, formal earnings and persistent source failures only")}</small></span></div><em>{actionItems.length}</em></header>{renderItems(actionItems, rcopy(locale, "没有必须处理的变化", "No changes require action"), actionLimit, () => setActionLimit((current) => current + 20))}</section>
    <section className="research-inbox-section"><header><div><BookOpenCheck/><span><b>{rcopy(locale, "下次复查", "Review next")}</b><small>{rcopy(locale, "重要但不需要立即中断当前工作", "Important, but not worth interrupting current work")}</small></span></div><em>{reviewItems.length}</em></header>{renderItems(reviewItems, rcopy(locale, "没有等待复查的变化", "No changes awaiting review"), reviewLimit, () => setReviewLimit((current) => current + 20))}</section>
    {selectedDocumentId && <ActivityDetailDrawer documentId={selectedDocumentId} mutate={mutate} onClose={() => setSelectedDocumentId(null)}/>}
  </div>;
}

type MarketCategory = "ALL" | "INFLATION" | "CENTRAL_BANK" | "GROWTH" | "LABOR" | "CONSUMER" | "HOUSING" | "GEOPOLITICS";

function marketCategory(document: ResearchDocument): MarketCategory {
  const value = listValue(document.tags).join(" ").toLowerCase();
  if (value.includes("inflation")) return "INFLATION";
  if (value.includes("central_bank")) return "CENTRAL_BANK";
  if (value.includes("growth")) return "GROWTH";
  if (value.includes("labor")) return "LABOR";
  if (value.includes("consumer")) return "CONSUMER";
  if (value.includes("housing")) return "HOUSING";
  if (/iran|hormuz|war|conflict|blockade|geopolit/i.test(`${document.title} ${document.summary || ""}`)) return "GEOPOLITICS";
  return "GROWTH";
}

const marketStateLabel = {
  RISK_ON: "风险偏好较强",
  RISK_OFF: "防御 / 避险",
  MIXED: "信号分化",
  TRANSITION: "状态切换中",
} as const;

const marketAssetLabel = {
  US_EQUITIES: "美股",
  RATES: "利率",
  USD: "美元",
  OIL: "原油",
  GOLD: "黄金",
  CREDIT: "信用",
  VOLATILITY: "波动率",
} as const;

const marketDirectionLabel = {
  POSITIVE: "偏正面",
  NEGATIVE: "偏负面",
  MIXED: "分化",
  NEUTRAL: "中性",
} as const;

function MarketStatusCard({ data, onOpen }: { data: ResearchPayload; onOpen: (documentId: string) => void }) {
  const locale = useResearchLocale();
  const status = data.marketSummary;
  if (!status) return <section className="research-market-status research-market-status-empty">
    <header><div><CircleGauge/><span><b>{rcopy(locale, "AI 市场总结", "AI Market Summary")}</b></span></div><em>{rcopy(locale, "生成中", "Generating")}</em></header>
    <div className="research-market-status-placeholder"><Activity/><span><b>{rcopy(locale, "正在生成", "Generating")}</b></span></div>
  </section>;
  return <section className={`research-market-status research-market-status-${status.marketState.toLowerCase().replaceAll("_", "-")}`}>
    <header><div><CircleGauge/><span><b>{rcopy(locale, "AI 市场总结", "AI Market Summary")}</b></span></div><div className="research-market-status-meta"><em>{locale === "en" ? status.marketState.replaceAll("_", " ") : marketStateLabel[status.marketState]}</em><span>{relativeFreshness(status.generatedAt, locale)}</span></div></header>
    <div className="research-market-status-lead"><h3>{status.headline}</h3><p>{status.summary}</p></div>
    <div className="research-market-status-grid">
      <section><header><b>{rcopy(locale, "当前关键驱动", "Key drivers")}</b><small>{status.keyDrivers.length} {rcopy(locale, "项", "items")}</small></header><div className="research-market-driver-list">{status.keyDrivers.map((driver, index) => {
        const source = driver.documentIds.find((documentId) => data.documents.some((document) => document.id === documentId));
        return <article key={`${driver.title}-${index}`}><i className={`research-market-direction research-market-direction-${driver.direction.toLowerCase()}`}/><div><b>{driver.title}</b><p>{driver.explanation}</p>{source && <button type="button" onClick={() => onOpen(source)}><FileText size={13}/>{rcopy(locale, "查看依据", "View evidence")}{driver.documentIds.length > 1 ? ` · ${driver.documentIds.length} ${rcopy(locale, "份来源", "sources")}` : ""}</button>}</div></article>;
      })}{status.keyDrivers.length === 0 && <p className="research-market-section-empty">{rcopy(locale, "暂无关键驱动", "No key drivers")}</p>}</div></section>
      <section><header><b>{rcopy(locale, "跨资产信号", "Cross-asset signals")}</b></header><div className="research-market-asset-grid">{status.crossAssetSignals.map((signal) => <article key={signal.assetClass}><span>{locale === "en" ? signal.assetClass.replaceAll("_", " ") : marketAssetLabel[signal.assetClass]}</span><b className={`research-market-signal-${signal.direction.toLowerCase()}`}>{locale === "en" ? signal.direction : marketDirectionLabel[signal.direction]}</b><p>{signal.explanation}</p></article>)}{status.crossAssetSignals.length === 0 && <p className="research-market-section-empty">{rcopy(locale, "暂无跨资产信号", "No cross-asset signals")}</p>}</div></section>
      <section><header><b>{rcopy(locale, "接下来关注", "What to watch")}</b></header><div className="research-market-watch-list">{status.watchItems.map((item, index) => <article key={`${item.title}-${index}`}><time>{item.eventAt ? dateText(item.eventAt, true) : rcopy(locale, "待确认", "TBC")}</time><div><b>{item.title}</b><p>{item.whyItMatters}</p>{item.documentId && data.documents.some((document) => document.id === item.documentId) && <button type="button" onClick={() => onOpen(item.documentId!)}>{rcopy(locale, "查看来源", "View source")} <ChevronRight size={13}/></button>}</div></article>)}{status.watchItems.length === 0 && <p className="research-market-section-empty">{rcopy(locale, "暂无未来事件", "No upcoming events")}</p>}</div></section>
    </div>
    {status.uncertainties.length > 0 && <div className="research-market-uncertainties"><AlertTriangle/><span><b>{rcopy(locale, "仍需保留的不确定性", "Remaining uncertainties")}</b><small>{status.uncertainties.join(" · ")}</small></span></div>}
    <footer><span>{status.sourceCount} {rcopy(locale, "份来源", "sources")}</span><small>{rcopy(locale, "AI 生成 · 需人工核验", "AI generated · verify manually")}</small></footer>
  </section>;
}

function MarketView({
  data,
  mutate,
  sync,
  syncing,
}: {
  data: ResearchPayload;
  mutate: ResearchMutation;
  sync: (provider: "sec" | "ir" | "media" | "market", companyId?: string, options?: { silent?: boolean; refresh?: boolean }) => Promise<void>;
  syncing: boolean;
}) {
  const locale = useResearchLocale();
  const [category, setCategory] = useState<MarketCategory>("ALL");
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const autoSynced = useRef(false);
  useEffect(() => {
    if (autoSynced.current) return;
    autoSynced.current = true;
    const syncKey = `research-market-auto-sync:${new Date().toISOString().slice(0, 13)}`;
    if (window.sessionStorage.getItem(syncKey)) return;
    window.sessionStorage.setItem(syncKey, "1");
    void sync("market", undefined, { silent: true });
  }, [sync]);
  const marketDocuments = data.documents.filter((document) => listValue(document.tags).includes("market-flow"));
  const visible = marketDocuments.filter((document) => category === "ALL" || marketCategory(document) === category);
  const weekStart = now - 7 * 86_400_000;
  const future = visible.filter((document) => new Date(activityDate(document)).getTime() > now)
    .sort((left, right) => activityDate(left).localeCompare(activityDate(right)));
  const recent = visible.filter((document) => {
    const timestamp = new Date(activityDate(document)).getTime();
    return timestamp <= now && timestamp >= weekStart;
  }).sort((left, right) => activityDate(right).localeCompare(activityDate(left))).slice(0, 18);
  const critical = marketDocuments.filter((document) => listValue(document.tags).includes("importance-critical")).length;
  const aiReady = new Set(data.aiProcessingRecords.filter((record) => record.documentId && record.taskType === "summarizeDocument" &&
    ["REVIEW_REQUIRED", "SUCCEEDED"].includes(record.status || "")).map((record) => record.documentId));
  return <div className="research-page-stack">
    <MarketStatusCard data={data} onOpen={setSelectedDocumentId}/>
    <section className="research-metric-grid"><ResearchMetric label={rcopy(locale, "未来已排期", "Scheduled ahead")} value={future.length} hint={rcopy(locale, "官方日期与推测窗口分开", "Official dates and estimated windows are separated")} icon={<CalendarDays/>}/><ResearchMetric label={rcopy(locale, "最近 7 天", "Last 7 days")} value={recent.length} hint={rcopy(locale, "过期信息自动退出主时间轴", "Expired items leave the primary timeline")} icon={<History/>}/><ResearchMetric label={rcopy(locale, "关键宏观节点", "Key macro events")} value={critical} hint="CPI · Employment · GDP · FOMC" icon={<CircleGauge/>}/><ResearchMetric label={rcopy(locale, "AI 已预加载", "AI preloaded")} value={aiReady.size} hint={rcopy(locale, "点开新闻无需再等待整理", "Open news without waiting for processing")} icon={<MessageSquareQuote/>}/></section>
    <div className="research-market-filters"><span>{rcopy(locale, "主题", "Topic")}</span>{(["ALL", "INFLATION", "CENTRAL_BANK", "GROWTH", "LABOR", "CONSUMER", "HOUSING", "GEOPOLITICS"] as const).map((item) => <button type="button" key={item} className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item === "ALL" ? rcopy(locale, "全部", "All") : item.replaceAll("_", " ")}</button>)}</div>
    <section className="research-activity-workspace research-market-workspace">
      <HorizontalActivityRail title={rcopy(locale, "未来市场事件", "Upcoming market events")} subtitle={rcopy(locale, `共 ${future.length} 项；官方排期显示精确时间，未确认事件只显示窗口。`, `${future.length} events; official schedules show exact times and unconfirmed events show windows.`)} documents={future} data={data} onOpen={setSelectedDocumentId} emptyText={rcopy(locale, "当前筛选下没有已排期的未来事件。", "No scheduled future events match this filter.")}/>
      <HorizontalActivityRail title={rcopy(locale, "最近 7 天重要变化", "Material changes in the last 7 days")} subtitle={rcopy(locale, "战争、能源、利率、通胀与政策冲击按实际发布时间排列；重复转载不会重复计数。", "War, energy, rates, inflation and policy shocks are ordered by publication time; reposts are deduplicated.")} documents={recent} data={data} onOpen={setSelectedDocumentId} emptyText={syncing ? rcopy(locale, "正在读取实时来源…", "Reading live sources…") : rcopy(locale, "当前筛选下最近 7 天没有高影响事件。", "No high-impact events in the last 7 days match this filter.")}/>
    </section>
    <div className="research-market-source-note"><ShieldCheck/><span><b>{rcopy(locale, "来源纪律", "Source discipline")}</b><small>{rcopy(locale, "宏观日程以 BLS、Federal Reserve、BEA、Census 为 A 级证据；新闻聚合只用于发现，实际发布媒体决定来源等级。", "BLS, Federal Reserve, BEA and Census are grade-A evidence for macro schedules. News aggregators are discovery-only; the original publisher determines source quality.")}</small></span></div>
    {selectedDocumentId && <ActivityDetailDrawer documentId={selectedDocumentId} mutate={mutate} onClose={() => setSelectedDocumentId(null)}/>}
  </div>;
}

function EmptyOnboarding({ setForm, mutate }: { setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  return <section className="research-onboarding"><div className="research-onboarding-icon"><LibraryBig size={30}/></div><span>LIVE RESEARCH SETUP</span><h2>{rcopy(locale, "还没有 Live 研究公司", "No live research companies yet")}</h2><p>{rcopy(locale, "输入 Ticker 订阅一家公司，系统会在后台整理官方披露、财报、活动和重要新闻；这里不会产生交易建议。", "Subscribe with a ticker and the system will organize official filings, earnings, events and material news in the background. This workspace does not generate trading advice.")}</p><div className="research-onboarding-steps"><div><b>1</b><span><strong>{rcopy(locale, "订阅公司", "Subscribe")}</strong><small>{rcopy(locale, "只需输入 Ticker", "Enter a ticker")}</small></span></div><div><b>2</b><span><strong>{rcopy(locale, "后台整理信息", "Background processing")}</strong><small>{rcopy(locale, "官方披露、活动与重要新闻", "Filings, events and material news")}</small></span></div><div><b>3</b><span><strong>{rcopy(locale, "处理重要 Claims", "Review material claims")}</strong><small>{rcopy(locale, "事实必须回到原文证据", "Facts must trace to source evidence")}</small></span></div></div><div className="research-onboarding-actions"><button className="research-button research-button-primary" onClick={() => setForm("company")}><Plus size={16}/>{rcopy(locale, "订阅第一家公司", "Subscribe first company")}</button><button className="research-button research-button-secondary" onClick={() => void mutate("importTradingTickers", {}, rcopy(locale, "已从交易记录复制公司 Ticker；未复制 Thesis、仓位或盈亏", "Company tickers imported; thesis, positions and P&L were not copied"))}><Building2 size={16}/>{rcopy(locale, "从当前交易导入 Ticker", "Import trading tickers")}</button><button className="research-button research-button-secondary" onClick={() => setForm("source")}><Rss size={16}/>{rcopy(locale, "创建来源", "Create source")}</button></div><small className="research-import-safety">{rcopy(locale, "导入只复制 Ticker 与公司名称，不复制交易 Thesis、Position、PnL 或价格条件。", "Import copies only tickers and company names, never trading theses, positions, P&L or price conditions.")}</small></section>;
}

function CompaniesView({ data, setForm, mutate }: { data: ResearchPayload; setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("ALL");
  const companies = data.companies.filter((company) => (!query || `${company.ticker} ${companyLabel(company)} ${company.sector || ""}`.toLowerCase().includes(query.toLowerCase())) && (status === "ALL" || company.researchStatus === status));
  return <div className="research-page-stack"><section className="research-page-head"><div><span className="research-eyebrow">WATCHLIST · LIVE ONLY</span><h2>{rcopy(locale, "公司研究清单", "Company Watchlist")}</h2><p>{rcopy(locale, "研究状态独立于 LIVE / PAPER 账户，也不会自动创建交易计划。", "Research status is independent of LIVE/PAPER accounts and never creates trade plans automatically.")}</p></div><div className="research-page-head-actions"><button className="research-button research-button-secondary" onClick={() => void mutate("importTradingTickers", {}, rcopy(locale, "已从交易记录复制公司 Ticker；未复制 Thesis、仓位或盈亏", "Company tickers imported; thesis, positions and P&L were not copied"))}><Building2 size={15}/>{rcopy(locale, "从交易导入 Ticker", "Import trading tickers")}</button><button className="research-button research-button-primary" onClick={() => setForm("company")}><Plus size={15}/>{rcopy(locale, "添加公司", "Add company")}</button></div></section><div className="research-filterbar"><label><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={rcopy(locale, "Ticker、公司或行业", "Ticker, company or sector")}/></label><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="ALL">{rcopy(locale, "全部状态", "All statuses")}</option><option value="WATCHING">Watching</option><option value="RESEARCHING">Researching</option><option value="REVIEW_REQUIRED">Review required</option><option value="THESIS_STABLE">Thesis stable</option><option value="THESIS_CHANGED">Thesis changed</option><option value="COOLING">Cooling</option></select><span>{companies.length} / {data.companies.length} {rcopy(locale, "家", "companies")}</span></div>{companies.length ? <div className="research-company-grid">{companies.map((company) => <CompanyCard key={company.id} company={company} data={data}/>)}</div> : <ResearchEmptyPage icon={<Building2/>} title={rcopy(locale, "没有符合筛选的 Live 公司", "No matching live companies")} text={rcopy(locale, "调整筛选，或添加新的研究对象。", "Adjust the filters or add a research company.")} action={() => setForm("company")} actionText={rcopy(locale, "添加公司", "Add company")}/>}</div>;
}

function CompanyCard({ company, data }: { company: ResearchCompany; data: ResearchPayload }) {
  const locale = useResearchLocale();
  const documents = data.documents.filter((item) => item.companyId === company.id);
  const claims = data.claims.filter((item) => item.companyId === company.id && isFormalResearchClaim(item));
  const highClaims = claims.filter((item) => item.materiality === "CRITICAL" || item.materiality === "HIGH").length;
  const mainRisk = data.risks.filter((item) => item.companyId === company.id && item.status !== "RESOLVED").sort((a, b) => (materialityOrder[b.severity || "LOW"] || 0) - (materialityOrder[a.severity || "LOW"] || 0))[0];
  const nextCatalyst = data.catalysts.filter((item) => item.companyId === company.id && item.status !== "OCCURRED").sort((a, b) => String(a.expectedDate || "9999").localeCompare(String(b.expectedDate || "9999")))[0];
  return <Link href={`/research/companies/${company.id}`} className="research-company-card"><header><span className="research-ticker">{company.ticker}</span><span className={`research-status research-status-${(company.researchStatus || "WATCHING").toLowerCase()}`}>{(company.researchStatus || "WATCHING").replaceAll("_", " ")}</span></header><h3>{companyLabel(company)}</h3><p>{company.currentThesis || rcopy(locale, "尚未填写当前研究 Thesis。", "No current research thesis yet.")}</p><div className="research-tag-row">{tags(company.tags).slice(0, 4).map((tag) => <span key={tag}>{tag}</span>)}{company.sector && <span>{company.sector}</span>}</div><div className="research-company-counts"><span><b>{documents.length}</b> documents</span><span><b>{claims.length}</b> claims</span><span><b>{highClaims}</b> high impact</span></div><footer><span>{mainRisk ? <><ShieldAlert size={14}/>{mainRisk.title}</> : <><ShieldCheck size={14}/>{rcopy(locale, "暂无活跃风险", "No active risks")}</>}</span><span>{nextCatalyst ? dateText(nextCatalyst.expectedDate, true) : dateText(company.nextReviewDate, true)}<ChevronRight size={14}/></span></footer></Link>;
}

function CompanyView({ data, companyId, setForm, mutate }: { data: ResearchPayload; companyId: string; setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const company = data.companies.find((item) => item.id === companyId);
  if (!company) return <ResearchEmptyPage icon={<Building2/>} title={rcopy(locale, "找不到这家 Live 公司", "Live company not found")} text={rcopy(locale, "它可能尚未创建、已归档，或属于被隐藏的 Demo 数据。", "It may not exist, may be archived, or may belong to hidden demo data.")} href="/research/companies" actionText={rcopy(locale, "返回公司清单", "Back to companies")}/>;
  const documents = data.documents.filter((item) => item.companyId === company.id);
  const claims = data.claims.filter((item) => item.companyId === company.id && isFormalResearchClaim(item));
  const scenarios = data.scenarios.filter((item) => item.companyId === company.id);
  const catalysts = data.catalysts.filter((item) => item.companyId === company.id);
  const risks = data.risks.filter((item) => item.companyId === company.id);
  const aiProcessed = data.aiProcessingRecords.filter((item) => item.documentId && documents.some((document) => document.id === item.documentId) && ["REVIEW_REQUIRED", "SUCCEEDED"].includes(item.status || "")).length;
  const aiPendingReview = data.aiProcessingRecords.filter((item) => item.documentId && documents.some((document) => document.id === item.documentId) && item.status === "REVIEW_REQUIRED").length;
  const aSources = documents.filter((document) => sourceLevel(document, data.sources) === "A").length;
  const probabilities = scenarios.map((scenario) => scenario.probability).filter((value): value is number => typeof value === "number");
  const probabilityTotal = probabilities.reduce((sum, value) => sum + value, 0);
  const probabilityWarning = probabilities.length > 0 && (probabilityTotal < 95 || probabilityTotal > 105);
  const favoriteIds = new Set(data.documentEngagements.filter((item) => item.isFavorite).map((item) => item.documentId));
  const currentDocuments = curateCurrentResearchDocuments(documents.map((document) => ({
    ...document,
    sourceLevel: sourceLevel(document, data.sources),
    isFavorite: favoriteIds.has(document.id),
  }))).map((item) => item.document);
  return <div className="research-page-stack">
    <section className="research-company-hero"><div><div className="research-company-title-row"><span className="research-ticker research-ticker-large">{company.ticker}</span><span className={`research-status research-status-${(company.researchStatus || "WATCHING").toLowerCase()}`}>{(company.researchStatus || "WATCHING").replaceAll("_", " ")}</span></div><h2>{companyLabel(company)}</h2><p>{company.exchange || rcopy(locale, "Exchange 未设置", "Exchange not set")} · {company.sector || rcopy(locale, "Sector 未设置", "Sector not set")} · {company.industry || rcopy(locale, "Industry 未设置", "Industry not set")}</p></div><div className="research-company-hero-actions"><div className="research-subscription-state research-subscription-state-company"><Radio size={15}/><span><b>{rcopy(locale, "信息订阅中", "Sources subscribed")}</b><small>{rcopy(locale, "官方披露、公司活动与重要新闻在后台更新", "Filings, company events and material news update in the background")}</small></span></div><Link className="research-button research-button-primary" href={`/research/companies/${company.id}/financials`}><CircleGauge size={14}/>{rcopy(locale, "财务分析", "Financial analysis")}</Link><button className="research-button research-button-quiet" onClick={() => setForm("scenario")}><GitBranch size={14}/>Scenario</button><button className="research-button research-button-quiet" onClick={() => setForm("catalyst")}><CalendarDays size={14}/>Catalyst</button><button className="research-button research-button-quiet" onClick={() => setForm("risk")}><ShieldAlert size={14}/>Risk</button><button className="research-button research-button-quiet" onClick={() => setForm("note")}><StickyNote size={14}/>Note</button>{company.investorRelationsUrl && <a className="research-button research-button-quiet" href={company.investorRelationsUrl} target="_blank" rel="noreferrer">{rcopy(locale, "官方投资者页面", "Official investor page")} <ExternalLink size={14}/></a>}</div></section>
    <section className="research-thesis"><span>CURRENT RESEARCH THESIS</span><p>{company.currentThesis || rcopy(locale, "尚未填写。新信息不会自动修改 Thesis；AI 摘要与 Claims 必须由你确认，也不会自动改写 Thesis。", "Not written yet. New information never changes the thesis automatically; AI summaries and claims require your confirmation and never rewrite the thesis.")}</p><footer><small>{rcopy(locale, "最近更新", "Last updated")} {dateText(company.thesisLastUpdatedAt || company.updatedAt)}</small><small>{rcopy(locale, "下次复查", "Next review")} {dateText(company.nextReviewDate)}</small></footer></section>
    <section className="research-metric-grid"><ResearchMetric label={rcopy(locale, "A级来源文件", "Grade-A documents")} value={aSources} hint={rcopy(locale, `${documents.length} 份原始记录`, `${documents.length} source records`)} icon={<ShieldCheck/>}/><ResearchMetric label="Claims" value={claims.length} hint={rcopy(locale, `${claims.filter((item) => item.materiality === "CRITICAL" || item.materiality === "HIGH").length} 条高重要性`, `${claims.filter((item) => item.materiality === "CRITICAL" || item.materiality === "HIGH").length} high-materiality`)} icon={<MessageSquareQuote/>}/><ResearchMetric label={rcopy(locale, "AI 已整理", "AI processed")} value={aiProcessed} hint={rcopy(locale, `${aiPendingReview} 项等待人工确认`, `${aiPendingReview} awaiting human review`)} icon={<CircleGauge/>}/><ResearchMetric label={rcopy(locale, "活跃风险", "Active risks")} value={risks.filter((item) => item.status !== "RESOLVED" && item.status !== "ARCHIVED").length} hint={rcopy(locale, `${catalysts.filter((item) => item.status === "UPCOMING").length} 个未来 Catalyst`, `${catalysts.filter((item) => item.status === "UPCOMING").length} upcoming catalysts`)} icon={<ShieldAlert/>}/></section>
    {probabilityWarning && <div className="research-probability-warning"><AlertTriangle size={15}/>{rcopy(locale, `Bull / Base / Bear 当前概率合计 ${probabilityTotal}%。允许不等于 100%，但建议复查假设；系统不会自动修改。`, `Bull / Base / Bear probabilities total ${probabilityTotal}%. They may differ from 100%, but assumptions should be reviewed; the system never changes them automatically.`)}</div>}
    <section className="research-scenario-grid">{(["BULL", "BASE", "BEAR"] as const).map((type) => <ScenarioCard key={type} scenario={scenarios.find((item) => item.scenarioType === type)} type={type} data={data} claims={claims} mutate={mutate}/>)}</section><CompanyFinancialsTeaser company={company}/><CompanyTimeline company={company} data={data} mutate={mutate}/>
    <section className="research-company-detail-grid"><ResearchPanel title={rcopy(locale, "最新重大 Claims", "Latest material claims")} subtitle={rcopy(locale, "仅显示人工确认后的 Claims", "Human-confirmed claims only")} className="research-panel-wide"><div className="research-claim-list">{[...claims].sort((a, b) => (materialityOrder[b.materiality || "LOW"] || 0) - (materialityOrder[a.materiality || "LOW"] || 0)).slice(0, 6).map((claim) => <ClaimCard key={claim.id} claim={claim} data={data} mutate={mutate} compact/>)}{!claims.length && <ResearchEmpty icon={<MessageSquareQuote/>} title={rcopy(locale, "暂无 Claim", "No claims yet")} text={rcopy(locale, "AI 建议需在文档详情中确认，或由你手动创建。", "Review AI suggestions in the document detail, or create a claim manually.")} action={() => setForm("claim")} actionText={rcopy(locale, "创建 Claim", "Create claim")}/>}</div></ResearchPanel><ResearchPanel title="Catalysts" subtitle={rcopy(locale, "未来业务与监管事件", "Future business and regulatory events")}><CatalystRiskList catalysts={catalysts}/></ResearchPanel><ResearchPanel title="Risks" subtitle={rcopy(locale, "可能性、严重度与趋势独立", "Likelihood, severity and trend are independent")}><CatalystRiskList risks={risks}/></ResearchPanel><ResearchPanel title={rcopy(locale, "当前研究必读", "Current essentials")} subtitle={rcopy(locale, `${currentDocuments.length} 份精选 · 按发布时间从新到旧`, `${currentDocuments.length} selected · newest first`)} className="research-panel-wide"><DocumentTable documents={currentDocuments.slice(0, 8)} data={data}/>{!currentDocuments.length && <ResearchEmpty icon={<FileText/>} title={rcopy(locale, "尚无当前必读材料", "No current essential reading")} text={rcopy(locale, "订阅公司后会自动整理官方披露与重要新闻；你也可以手动导入补充材料。", "Subscribing organizes official filings and material news automatically; you can also import supporting material.")} action={() => setForm("document")} actionText={rcopy(locale, "导入文档", "Import document")}/>}</ResearchPanel></section>
  </div>;
}

function CompanyFinancialsTeaser({ company }: { company: ResearchCompany }) {
  const locale = useResearchLocale();
  return <section className="research-financials-teaser"><div><CircleGauge/><span><b>{rcopy(locale, "独立财务分析页", "Dedicated financial analysis")}</b><small>{rcopy(locale, "直接读取结构化季度数据，不再依赖财报正文提取", "Reads structured quarterly data instead of extracting financial statements from prose")}</small></span></div><p>{rcopy(locale, "用少量图表查看营收、利润率、EPS 与自由现金流趋势，并提供非交易性质的财务表现评级与 AI 解读。", "Review revenue, margins, EPS and free-cash-flow trends with focused charts and a non-trading financial rating plus AI interpretation.")}</p><Link className="research-button research-button-primary" href={`/research/companies/${company.id}/financials`}>{rcopy(locale, `打开 ${company.ticker} 财务分析`, `Open ${company.ticker} financial analysis`)} <ArrowRight size={14}/></Link></section>;
}

type FinancialsApiPayload = {
  financials: StructuredFinancials;
  aiAnalysis: FinancialAiAnalysis | null;
  aiConfigured: boolean;
  cached: boolean;
  stale: boolean;
  warning: string | null;
  error?: string;
};

function compactFinancialValue(value: number | null, currency: string): string {
  if (value === null) return "—";
  const absolute = Math.abs(value);
  const compact = absolute >= 1_000_000_000 ? `${(value / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 })}B`
    : absolute >= 1_000_000 ? `${(value / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`
      : value.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return `${currency} ${compact}`;
}

function percentFinancialValue(value: number | null): string {
  return value === null ? "—" : `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;
}

type FinancialChartScale = { divisor: number; suffix: "T" | "B" | "M" | "K" | ""; digits: number };
type FinancialChartLabelProps = {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  value?: number | string | null;
  suffix?: string;
  digits?: number;
  offsetY?: number;
};

function financialChartScale(values: Array<number | null>): FinancialChartScale {
  const maximum = Math.max(0, ...values.filter((value): value is number => value !== null && Number.isFinite(value)).map(Math.abs));
  const [divisor, suffix] = maximum >= 1_000_000_000_000 ? [1_000_000_000_000, "T"] as const
    : maximum >= 1_000_000_000 ? [1_000_000_000, "B"] as const
      : maximum >= 1_000_000 ? [1_000_000, "M"] as const
        : maximum >= 1_000 ? [1_000, "K"] as const : [1, ""] as const;
  const scaledMaximum = maximum / divisor;
  return { divisor, suffix, digits: scaledMaximum < 10 ? 2 : scaledMaximum < 100 ? 1 : 0 };
}

function financialChartDomain(values: Array<number | null>, includeZero: boolean): [number, number] {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!finite.length) return [-1, 1];
  let minimum = Math.min(...finite);
  let maximum = Math.max(...finite);
  if (includeZero) {
    minimum = Math.min(0, minimum);
    maximum = Math.max(0, maximum);
  }
  const centerMagnitude = Math.max(Math.abs(minimum), Math.abs(maximum), 1);
  const span = Math.max(maximum - minimum, centerMagnitude * 0.08, 0.1);
  const padding = span * 0.16;
  const lower = includeZero && minimum === 0 ? 0 : minimum - padding;
  const upper = includeZero && maximum === 0 ? 0 : maximum + padding;
  return [lower, upper];
}

function financialPointLabel({ x, y, value, suffix = "", digits = 1, offsetY = -9 }: FinancialChartLabelProps) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  return <text className="chart-value-label" x={Number(x || 0)} y={Number(y || 0) + offsetY} textAnchor="middle">{Number(value).toLocaleString("zh-CN", { maximumFractionDigits: digits })}{suffix}</text>;
}

function FinancialPointLabel(props: FinancialChartLabelProps) {
  return financialPointLabel(props);
}

function FinancialBarLabel({ x, y, width, height, value, suffix = "", digits = 1 }: FinancialChartLabelProps) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const numeric = Number(value);
  const barY = Number(y || 0);
  const barHeight = Number(height || 0);
  return <text className="chart-value-label" x={Number(x || 0) + Number(width || 0) / 2} y={numeric >= 0 ? barY - 8 : barY + barHeight + 14} textAnchor="middle">{numeric.toLocaleString("zh-CN", { maximumFractionDigits: digits })}{suffix}</text>;
}

function shouldUseSymLog(values: Array<number | null>): boolean {
  const magnitudes = values.filter((value): value is number => value !== null && Number.isFinite(value) && value !== 0).map((value) => Math.abs(value)).sort((a, b) => a - b);
  if (magnitudes.length < 4) return false;
  const median = magnitudes[Math.floor(magnitudes.length / 2)];
  return median > 0 && magnitudes.at(-1)! / median >= 20;
}

function financialSymLogDomain(values: Array<number | null>): [number, number] {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!finite.length) return [-1, 1];
  const minimum = Math.min(...finite);
  const maximum = Math.max(...finite);
  return [minimum < 0 ? minimum * 1.12 : minimum * 0.88, maximum > 0 ? maximum * 1.12 : maximum * 0.88];
}

function FinancialsView({ data, companyId }: { data: ResearchPayload; companyId: string }) {
  const locale = useResearchLocale();
  const company = data.companies.find((item) => item.id === companyId);
  const [payload, setPayload] = useState<FinancialsApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [periodCount, setPeriodCount] = useState<8 | 12 | 20>(8);
  const autoAnalysisRequested = useRef(false);

  const loadFinancials = useCallback(async (force = false) => {
    if (!companyId) return;
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/research/companies/${companyId}/financials${force ? "?refresh=1" : ""}`, { cache: "no-store" });
      const result = await response.json() as FinancialsApiPayload;
      if (!response.ok) throw new Error(result.error || rcopy(locale, "财务数据加载失败", "Failed to load financial data"));
      if (!result.aiAnalysis) autoAnalysisRequested.current = false;
      setPayload(result);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : rcopy(locale, "财务数据加载失败", "Failed to load financial data"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [companyId, locale]);

  const requestAiAnalysis = useCallback(async (force = false) => {
    if (!companyId || analyzing) return;
    setAnalyzing(true);
    setAiError(null);
    try {
      const response = await fetch(`/api/research/companies/${companyId}/financials`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ force }),
      });
      const result = await response.json() as { analysis?: FinancialAiAnalysis; error?: string };
      if (!response.ok || !result.analysis) throw new Error(result.error || rcopy(locale, "AI 财务分析失败", "AI financial analysis failed"));
      setPayload((current) => current ? { ...current, aiAnalysis: result.analysis || null } : current);
    } catch (analysisError) {
      setAiError(analysisError instanceof Error ? analysisError.message : rcopy(locale, "AI 财务分析失败", "AI financial analysis failed"));
    } finally { setAnalyzing(false); }
  }, [analyzing, companyId, locale]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadFinancials(false), 0);
    return () => window.clearTimeout(timer);
  }, [loadFinancials]);
  useEffect(() => {
    if (!payload?.aiConfigured || payload.aiAnalysis || autoAnalysisRequested.current) return;
    autoAnalysisRequested.current = true;
    const timer = window.setTimeout(() => void requestAiAnalysis(false), 0);
    return () => window.clearTimeout(timer);
  }, [payload, requestAiAnalysis]);

  if (!company) return <ResearchEmptyPage icon={<Building2/>} title={rcopy(locale, "找不到这家公司", "Company not found")} text={rcopy(locale, "它可能已经归档。", "It may have been archived.")} href="/research/companies" actionText={rcopy(locale, "返回公司清单", "Back to companies")}/>;
  const isFund = /\b(?:ETF|FUND)\b/i.test(`${company.companyName || ""} ${company.legalName || ""}`);
  const stockAnalysisUrl = isFund
    ? `https://stockanalysis.com/etf/${encodeURIComponent(company.ticker.toLowerCase())}/`
    : `https://stockanalysis.com/stocks/${encodeURIComponent(company.ticker.toLowerCase())}/financials/?p=quarterly`;
  if (loading) return <div className="research-page-stack"><section className="research-financials-page-head"><div><span className="research-eyebrow">STRUCTURED FINANCIALS</span><h2>{company.ticker} {rcopy(locale, "财务分析", "Financial Analysis")}</h2><p>{rcopy(locale, "正在读取结构化季度数据，不会刷新研究信息流的其他区域。", "Reading structured quarterly data without refreshing other research views.")}</p></div></section><div className="research-financials-loading"><div/><div/><div/><div/></div></div>;
  if (!payload) return <ResearchEmptyPage icon={isFund ? <CircleGauge/> : <AlertTriangle/>} title={isFund ? rcopy(locale, "ETF 不适用公司财报分析", "Company financial analysis does not apply to ETFs") : rcopy(locale, "财务数据暂时无法加载", "Financial data is temporarily unavailable")} text={isFund ? rcopy(locale, `${company.ticker} 是 ETF / 基金，没有营收、净利润和 EPS 这类公司季度报表；后续应使用持仓、行业权重和估值结构页面。`, `${company.ticker} is an ETF/fund and has no company quarterly statements for revenue, net income or EPS. Use holdings, sector weights and valuation structure instead.`) : error || rcopy(locale, "数据源未返回可解析内容。", "The source returned no parseable content.")} href={stockAnalysisUrl} actionText={isFund ? rcopy(locale, "查看 ETF 数据页", "View ETF data") : "Open Stock Analysis"}/>;

  const financials = payload.financials;
  const latest = financials.periods[0];
  const selected = financials.periods.slice(0, periodCount).reverse();
  const revenueScale = financialChartScale(selected.map((period) => period.revenue));
  const cashScale = financialChartScale(selected.flatMap((period) => [period.netIncome, period.freeCashFlow]));
  const chartData = selected.map((period) => ({
    label: `${period.fiscalYear} ${period.fiscalQuarter}`,
    date: period.date,
    revenue: period.revenue === null ? null : period.revenue / revenueScale.divisor,
    netIncome: period.netIncome === null ? null : period.netIncome / cashScale.divisor,
    freeCashFlow: period.freeCashFlow === null ? null : period.freeCashFlow / cashScale.divisor,
    grossMargin: period.grossMargin === null ? null : period.grossMargin * 100,
    operatingMargin: period.operatingMargin === null ? null : period.operatingMargin * 100,
    profitMargin: period.profitMargin === null ? null : period.profitMargin * 100,
  }));
  const revenueDomain = financialChartDomain(chartData.map((period) => period.revenue), false);
  const cashDomain = financialChartDomain(chartData.flatMap((period) => [period.netIncome, period.freeCashFlow]), true);
  const marginValues = chartData.flatMap((period) => [period.grossMargin, period.operatingMargin, period.profitMargin]);
  const marginUsesSymLog = shouldUseSymLog(marginValues);
  const marginDomain = marginUsesSymLog ? financialSymLogDomain(marginValues) : financialChartDomain(marginValues, false);
  const kpis = [
    { label: rcopy(locale, "营收", "Revenue"), value: compactFinancialValue(latest.revenue, financials.currency), change: percentFinancialValue(latest.revenueGrowth) + " YoY" },
    { label: rcopy(locale, "净利润", "Net income"), value: compactFinancialValue(latest.netIncome, financials.currency), change: latest.profitMargin === null ? rcopy(locale, "净利率 —", "Net margin —") : `${rcopy(locale, "净利率", "Net margin")} ${(latest.profitMargin * 100).toFixed(1)}%` },
    { label: rcopy(locale, "摊薄 EPS", "Diluted EPS"), value: latest.epsDiluted === null ? "—" : `${financials.currency} ${latest.epsDiluted.toFixed(2)}`, change: percentFinancialValue(latest.epsGrowth) + " YoY" },
    { label: rcopy(locale, "营业利润率", "Operating margin"), value: latest.operatingMargin === null ? "—" : `${(latest.operatingMargin * 100).toFixed(1)}%`, change: rcopy(locale, "最新季度", "Latest quarter") },
    { label: rcopy(locale, "毛利率", "Gross margin"), value: latest.grossMargin === null ? "—" : `${(latest.grossMargin * 100).toFixed(1)}%`, change: rcopy(locale, "最新季度", "Latest quarter") },
    { label: rcopy(locale, "自由现金流", "Free cash flow"), value: compactFinancialValue(latest.freeCashFlow, financials.currency), change: percentFinancialValue(latest.freeCashFlowGrowth) + " YoY" },
  ];
  return <div className="research-page-stack research-financials-page">
    <section className="research-financials-page-head"><div><div className="research-company-title-row"><span className="research-ticker research-ticker-large">{company.ticker}</span><span>{financials.periods[0].fiscalYear} {financials.periods[0].fiscalQuarter}</span></div><h2>{rcopy(locale, "财务趋势，一眼看懂", "Financial trends at a glance")}</h2><p>{rcopy(locale, "不是完整报表复刻，只保留能快速判断增长、盈利能力与现金质量的关键数据。", "A focused view of the data needed to judge growth, profitability and cash quality, not a full statement replica.")}</p></div><div className="research-financials-head-actions"><Link className="research-button research-button-quiet" href={`/research/companies/${company.id}`}><ArrowLeft size={14}/>{rcopy(locale, "返回公司信息流", "Back to company flow")}</Link><button className="research-button research-button-secondary" disabled={refreshing} onClick={() => void loadFinancials(true)}><RefreshCw className={refreshing ? "research-spin" : ""} size={14}/>{refreshing ? rcopy(locale, "更新中", "Updating") : rcopy(locale, "更新数据", "Refresh data")}</button></div></section>
    {(error || payload.warning) && <div className="research-notice research-notice-error"><span><AlertTriangle size={16}/>{error || rcopy(locale, `正在显示缓存数据：${payload.warning}`, `Showing cached data: ${payload.warning}`)}</span></div>}
    <section className="research-financials-kpis">{kpis.map((item) => <article key={item.label}><span>{item.label}</span><strong>{item.value}</strong><small className={item.change.startsWith("-") ? "negative" : ""}>{item.change}</small></article>)}</section>
    <section className="research-financials-overview">
      <article className={`research-financials-rating research-financials-grade-${financials.rating.grade.toLowerCase()}`}><header><span>FINANCIAL PERFORMANCE</span><small>{rcopy(locale, "规则评级", "Rules-based rating")}</small></header><div><strong>{financials.rating.grade}</strong><span><b>{financials.rating.label}</b><small>{financials.rating.score} / 100</small></span></div><ul>{financials.rating.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul><footer>{financials.rating.methodology}</footer></article>
      <article className="research-financials-ai"><header><div><span>AI ANALYSIS</span><h3>{payload.aiAnalysis?.headline || rcopy(locale, "财务趋势解读", "Financial trend interpretation")}</h3></div>{analyzing ? <em><RefreshCw className="research-spin"/>{rcopy(locale, "AI 分析中", "AI analyzing")}</em> : payload.aiAnalysis ? <em className="ready"><CheckCircle2/>{rcopy(locale, "已缓存", "Cached")}</em> : <button disabled={!payload.aiConfigured} onClick={() => void requestAiAnalysis(false)}>{rcopy(locale, "生成分析", "Generate analysis")}</button>}</header>{analyzing && <div className="research-translation-progress"><div><span>{rcopy(locale, "正在比较最近 8 个季度", "Comparing the latest 8 quarters")}</span><b>{rcopy(locale, "请稍候", "Please wait")}</b></div><div className="research-translation-progress-track"><i style={{ width: "64%" }}/></div></div>}{aiError && !analyzing && <div className="research-financials-ai-error"><AlertTriangle/><span><b>{rcopy(locale, "AI 解读暂时没有生成", "AI interpretation was not generated")}</b><small>{aiError}</small></span><button onClick={() => void requestAiAnalysis(true)}>{rcopy(locale, "重试", "Retry")}</button></div>}{payload.aiAnalysis ? <><p>{payload.aiAnalysis.summary}</p><div className="research-financials-ai-points">{payload.aiAnalysis.keyPoints.map((point) => <span key={point}><CheckCircle2/>{point}</span>)}{payload.aiAnalysis.watchItems.map((point) => <span className="watch" key={point}><AlertTriangle/>{point}</span>)}</div><footer><span>{payload.aiAnalysis.trend.replaceAll("_", " ")}</span><button onClick={() => void requestAiAnalysis(true)}>{rcopy(locale, "重新生成", "Regenerate")}</button></footer></> : !analyzing && !aiError && <div className="research-financials-ai-empty">{payload.aiConfigured ? rcopy(locale, "页面会自动生成一次并缓存；刷新数据不会重复收费。", "The page generates once and caches the result; refreshing data does not charge again.") : rcopy(locale, "AI 未配置，结构化数据和规则评级仍可完整使用。", "AI is not configured; structured data and rules-based ratings remain fully available.")}</div>}</article>
    </section>
    <section className="research-financials-chart-head"><div><h3>{rcopy(locale, "季度趋势", "Quarterly trends")}</h3><p>{rcopy(locale, "每个数据点都直接标注具体数值；Y 轴和单位按当前公司、当前区间自动调整。", "Every point is labeled; Y axes and units adapt to the company and selected range.")}</p></div><div className="research-segmented">{([8, 12, 20] as const).map((count) => <button key={count} className={periodCount === count ? "active" : ""} onClick={() => setPeriodCount(count)}>{count}Q</button>)}</div></section>
    <section className="research-financials-charts">
      <article><header><div><span>GROWTH</span><h3>{rcopy(locale, "营收规模", "Revenue scale")}</h3></div><small>{financials.currency} · {revenueScale.suffix || "Units"}</small></header><ResponsiveContainer width="100%" height={290}><AreaChart data={chartData} margin={{ top: 34, right: 16, left: 0, bottom: 8 }}><defs><linearGradient id="financialRevenueFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5ea7ff" stopOpacity={0.34}/><stop offset="100%" stopColor="#5ea7ff" stopOpacity={0.03}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" minTickGap={28}/><YAxis width={58} domain={revenueDomain} tickFormatter={(value) => Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: revenueScale.digits })}/><Tooltip formatter={(value) => [`${financials.currency} ${Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: revenueScale.digits })}${revenueScale.suffix}`, rcopy(locale, "营收", "Revenue")]}/><Area dataKey="revenue" name={rcopy(locale, "营收", "Revenue")} type="monotone" stroke="#5ea7ff" strokeWidth={2.4} fill="url(#financialRevenueFill)" baseValue="dataMin" dot={{ r: 3 }}><LabelList dataKey="revenue" content={<FinancialPointLabel suffix={revenueScale.suffix} digits={revenueScale.digits}/>} /></Area></AreaChart></ResponsiveContainer></article>
      <article><header><div><span>PROFITABILITY</span><h3>{rcopy(locale, "利润率趋势", "Margin trends")}</h3></div><small>{marginUsesSymLog ? rcopy(locale, "% · 对称对数轴（保留极端值）", "% · symmetric log axis (retains extremes)") : rcopy(locale, "% · 动态轴", "% · adaptive axis")}</small></header><ResponsiveContainer width="100%" height={290}><LineChart data={chartData} margin={{ top: 38, right: 22, left: 8, bottom: 20 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" minTickGap={28}/><YAxis width={72} domain={marginDomain} scale={marginUsesSymLog ? "symlog" : "linear"} tickFormatter={(value) => `${Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: 1 })}%`}/><Tooltip formatter={(value, name) => [`${Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: 2 })}%`, String(name)]}/><Legend/><Line dataKey="grossMargin" name={rcopy(locale, "毛利率", "Gross margin")} stroke="#5ea7ff" strokeWidth={2} dot={{ r: 2.5 }}><LabelList dataKey="grossMargin" content={<FinancialPointLabel suffix="%" digits={1} offsetY={-11}/>} /></Line><Line dataKey="operatingMargin" name={rcopy(locale, "营业利润率", "Operating margin")} stroke="#5eead4" strokeWidth={2} dot={{ r: 2.5 }}><LabelList dataKey="operatingMargin" content={<FinancialPointLabel suffix="%" digits={1} offsetY={2}/>} /></Line><Line dataKey="profitMargin" name={rcopy(locale, "净利率", "Net margin")} stroke="#eab464" strokeWidth={2} dot={{ r: 2.5 }}><LabelList dataKey="profitMargin" content={<FinancialPointLabel suffix="%" digits={1} offsetY={15}/>} /></Line></LineChart></ResponsiveContainer></article>
      <article className="research-financials-chart-wide"><header><div><span>QUALITY</span><h3>{rcopy(locale, "净利润与自由现金流", "Net income and free cash flow")}</h3></div><small>{financials.currency} · {cashScale.suffix || "Units"}</small></header><ResponsiveContainer width="100%" height={310}><BarChart data={chartData} margin={{ top: 38, right: 16, left: 0, bottom: 30 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" minTickGap={28}/><YAxis width={62} domain={cashDomain} tickFormatter={(value) => Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: cashScale.digits })}/><Tooltip formatter={(value, name) => [`${financials.currency} ${Number(value).toLocaleString(locale === "en" ? "en-US" : "zh-CN", { maximumFractionDigits: cashScale.digits })}${cashScale.suffix}`, String(name)]}/><Legend/><Bar dataKey="netIncome" name={rcopy(locale, "净利润", "Net income")} fill="#5ea7ff" radius={[4, 4, 0, 0]} maxBarSize={30}><LabelList dataKey="netIncome" content={<FinancialBarLabel suffix={cashScale.suffix} digits={cashScale.digits}/>} /></Bar><Bar dataKey="freeCashFlow" name={rcopy(locale, "自由现金流", "Free cash flow")} fill="#5eead4" radius={[4, 4, 0, 0]} maxBarSize={30}><LabelList dataKey="freeCashFlow" content={<FinancialBarLabel suffix={cashScale.suffix} digits={cashScale.digits}/>} /></Bar></BarChart></ResponsiveContainer></article>
    </section>
    <section className="research-financials-source"><ShieldCheck/><div><b>{rcopy(locale, "数据来源：StockAnalysis.com（上游 Fiscal.ai）", "Source: StockAnalysis.com (upstream Fiscal.ai)")}</b><small>{financials.source.identityVerified ? rcopy(locale, "公司 Ticker / CIK 已验证 · ", "Company ticker / CIK verified · ") : ""}{rcopy(locale, "报告币种", "Reporting currency")} {financials.currency} · {rcopy(locale, "最近抓取", "Fetched")} {dateText(financials.source.fetchedAt)} · {rcopy(locale, "数据源更新", "Source updated")} {dateText(financials.source.lastUpdated)} · {payload.cached ? rcopy(locale, "本地缓存", "Local cache") : rcopy(locale, "刚刚更新", "Just updated")}{payload.stale ? rcopy(locale, " · 缓存已过期", " · cache stale") : ""}</small></div><a href={financials.source.url} target="_blank" rel="noreferrer">{rcopy(locale, "打开原始财务页", "Open source financial page")} <ExternalLink size={13}/></a></section>
  </div>;
}

function ScenarioCard({ scenario, type, data, claims, mutate }: { scenario?: ResearchScenario; type: "BULL" | "BASE" | "BEAR"; data: ResearchPayload; claims: ResearchClaim[]; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const evidence = scenario ? data.scenarioEvidence.filter((item) => item.scenarioId === scenario.id) : [];
  const submitEvidence = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!scenario) return;
    const form = new FormData(event.currentTarget);
    const claimId = String(form.get("claimId") || "");
    if (!claimId) return;
    await mutate("linkScenarioEvidence", { scenarioId: scenario.id, claimId, impact: String(form.get("impact") || "SUPPORTS"), explanation: String(form.get("explanation") || "").trim(), reviewStatus: "CONFIRMED" }, rcopy(locale, "Claim 已关联至 Scenario", "Claim linked to scenario"));
  };
  return <article className={`research-scenario-card research-scenario-${type.toLowerCase()}`}><header><span>{type}</span><b>{scenario?.probability === null || scenario?.probability === undefined ? "—" : `${scenario.probability}%`}</b></header><h3>{scenario?.title || rcopy(locale, `${type[0]}${type.slice(1).toLowerCase()} scenario 未建立`, `${type[0]}${type.slice(1).toLowerCase()} scenario not defined`)}</h3><p>{scenario?.thesis || rcopy(locale, "等待用户定义业务假设、信息 Trigger 与失效条件。", "Define business assumptions, information triggers and invalidation conditions.")}</p>{scenario && <><div className="research-scenario-section"><span>{rcopy(locale, "关键假设", "Key assumptions")}</span>{scenarioItems(scenario.assumptions).slice(0, 3).map((item) => <small key={item}>{item}</small>)}</div>{evidence.length > 0 && <div className="research-scenario-evidence">{evidence.slice(0, 2).map((item) => <span key={item.id}>{item.impact} · {data.claims.find((claim) => claim.id === item.claimId)?.claimText || "Claim"}</span>)}</div>}{claims.length > 0 && <details className="research-scenario-link"><summary>{rcopy(locale, "关联 Claim", "Link claim")}</summary><form onSubmit={submitEvidence}><select name="claimId" required defaultValue=""><option value="" disabled>{rcopy(locale, "选择 Claim", "Select claim")}</option>{claims.map((claim) => <option key={claim.id} value={claim.id}>{claim.claimText.slice(0, 80)}</option>)}</select><select name="impact" defaultValue="SUPPORTS"><option value="SUPPORTS">Supports</option><option value="WEAKENS">Weakens</option><option value="INVALIDATES">Invalidates</option><option value="NEUTRAL">Neutral</option></select><input name="explanation" required placeholder={rcopy(locale, "说明影响", "Explain impact")}/><button className="research-button research-button-secondary" type="submit">Link</button></form></details>}<footer><span>{scenario.status || "ACTIVE"}</span><span>{evidence.length} evidence</span></footer></>}</article>;
}

type ActivityTab = "COMPANY" | "MEDIA";
type ActivityRailEntry = { kind: "DOCUMENT"; document: ResearchDocument } | { kind: "GAP"; id: string; label: string };
type ActivityDetailDocument = ResearchDocument & { ticker?: string; companyName?: string; sourceName?: string; sourceType?: string; sourceLevel?: SourceLevel; rawText?: string | null };
type ActivityAiRecord = { id: string; taskType: string; provider?: string; model?: string; parsedOutput?: unknown; status?: string; errorMessage?: string | null; generatedAt?: string; createdAt?: string };
type ActivityDetailPayload = {
  document: ActivityDetailDocument;
  claims: ResearchClaim[];
  notes: ResearchNote[];
  engagement: ResearchDocumentEngagement;
  translations: ResearchDocumentTranslation[];
  aiRecords: ActivityAiRecord[];
  reviewTasks: ResearchReviewTask[];
  fileUrl: string | null;
};
type TranslationResponse = { translation?: ResearchDocumentTranslation; cached?: boolean; error?: string };

const activityLabels: Record<string, string> = {
  EARNINGS: "财报与业绩", PRESENTATION: "Presentation", CONFERENCE: "会议",
  ANNUAL_MEETING: "股东大会", INVESTOR_EVENT: "投资者活动", PRODUCT_EVENT: "产品活动",
  PRESS_RELEASE: "公司公告", SEC_FILING: "SEC 文件", TRANSCRIPT: "Transcript",
  MEDIA_NEWS: "媒体新闻", MEDIA_ANALYSIS: "媒体分析", OTHER: "其他活动",
};

const dateConfidenceLabels: Record<string, string> = {
  CONFIRMED: "日期已确认", GUIDED: "公司指引", EXPECTED: "市场预期",
  INFERRED: "系统推测", RUMORED: "传闻日期", UNKNOWN: "日期待确认",
};

function activityDate(document: ResearchDocument): string {
  return document.eventAt || document.publishedAt || document.importedAt || document.createdAt || "";
}

function activityDateLabel(document: ResearchDocument): string {
  const documentTags = listValue(document.tags);
  const timeZone = documentTags.find((tag) => tag.startsWith("event-timezone:"))?.slice("event-timezone:".length);
  const hasExplicitTime = documentTags.includes("event-has-time");
  const format = (value: string) => {
    if (timeZone) {
      try {
        return new Intl.DateTimeFormat("zh-CN", {
          year: "numeric", month: "short", day: "numeric",
          ...(hasExplicitTime ? { hour: "2-digit" as const, minute: "2-digit" as const, timeZoneName: "short" as const } : {}),
          timeZone,
        }).format(new Date(value));
      } catch { /* Fall back to the user's display timezone for malformed imported metadata. */ }
    }
    return dateText(value, true);
  };
  if (document.eventAt && document.eventEndAt) return `${format(document.eventAt)}–${format(document.eventEndAt)}`;
  return document.eventAt ? format(document.eventAt) : dateText(activityDate(document));
}

function isOfficialDocument(document: ResearchDocument, data: ResearchPayload): boolean {
  if (listValue(document.tags).includes("expected-event")) return true;
  const source = data.sources.find((item) => item.id === document.sourceId);
  return sourceLevel(document, data.sources) === "A" && (document.isPrimarySource || ["COMPANY_IR", "SEC", "REGULATOR", "GOVERNMENT", "COURT"].includes(source?.sourceType || ""));
}

function compressedRail(documents: ResearchDocument[]): ActivityRailEntry[] {
  const entries: ActivityRailEntry[] = [];
  documents.forEach((document, index) => {
    if (index > 0) {
      const previous = new Date(activityDate(documents[index - 1])).getTime();
      const current = new Date(activityDate(document)).getTime();
      const gapDays = Math.round(Math.abs(current - previous) / 86_400_000);
      if (Number.isFinite(gapDays) && gapDays > 75) {
        const months = Math.max(3, Math.round(gapDays / 30));
        entries.push({ kind: "GAP", id: `gap-${documents[index - 1].id}-${document.id}`, label: `中间 ${months} 个月无活动 · 时间已压缩` });
      }
    }
    entries.push({ kind: "DOCUMENT", document });
  });
  return entries;
}

function activityIcon(kind?: string | null) {
  if (kind === "PRESENTATION") return <Presentation/>;
  if (kind === "MEDIA_NEWS" || kind === "MEDIA_ANALYSIS") return <Newspaper/>;
  if (["CONFERENCE", "ANNUAL_MEETING", "INVESTOR_EVENT", "PRODUCT_EVENT"].includes(kind || "")) return <Radio/>;
  if (kind === "EARNINGS") return <CircleGauge/>;
  if (kind === "SEC_FILING") return <ShieldCheck/>;
  if (kind === "TRANSCRIPT") return <Quote/>;
  return <FileText/>;
}

function ActivityVisual({ document }: { document: ResearchDocument }) {
  const ownFile = document.rawObjectKey ? `/api/research/documents/${encodeURIComponent(document.id)}/file` : null;
  const pdfUrl = document.mimeType === "application/pdf" || (document.downloadUrl || document.url || "").toLowerCase().includes(".pdf") ? ownFile || document.downloadUrl || document.url : null;
  if (document.previewImageUrl && !/news\.google\.com/i.test(document.url || "")) return <Image src={document.previewImageUrl} alt="" fill unoptimized sizes="310px" referrerPolicy="no-referrer"/>;
  if (pdfUrl && document.activityKind === "PRESENTATION") return <iframe src={`${pdfUrl}#page=1&toolbar=0&navpanes=0`} title={`${document.title} 第一页`} loading="lazy" tabIndex={-1}/>;
  return <div className={`research-activity-visual-placeholder research-activity-visual-${(document.activityKind || "other").toLowerCase()}`}>{activityIcon(document.activityKind)}<span>{activityLabels[document.activityKind || "OTHER"] || document.documentType || "Activity"}</span></div>;
}

function ActivityCard({ document, data, onOpen }: { document: ResearchDocument; data: ResearchPayload; onOpen: (id: string) => void }) {
  const level = sourceLevel(document, data.sources);
  const source = data.sources.find((item) => item.id === document.sourceId);
  const engagement = data.documentEngagements.find((item) => item.documentId === document.id);
  const claims = data.claims.filter((item) => item.documentId === document.id && isFormalResearchClaim(item)).length;
  const aiTasks = data.aiProcessingRecords.filter((item) => item.documentId === document.id);
  const aiPreloaded = ["summarizeDocument", "extractClaims"].every((taskType) => aiTasks.some((item) => item.taskType === taskType && ["REVIEW_REQUIRED", "SUCCEEDED"].includes(item.status || "")));
  const aiNeedsReview = aiTasks.some((item) => item.status === "REVIEW_REQUIRED");
  return <article className={`research-activity-card${document.dateConfidence && document.dateConfidence !== "CONFIRMED" ? " research-activity-card-estimated" : ""}`} role="button" tabIndex={0} onClick={() => onOpen(document.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(document.id); }}>
    <div className="research-activity-visual"><ActivityVisual document={document}/><div className="research-activity-card-flags">{engagement?.isFavorite && <Bookmark size={15} fill="currentColor"/>}{engagement?.isLiked && <Heart size={15} fill="currentColor"/>}</div></div>
    <div className="research-activity-card-body"><div className="research-activity-card-meta"><SourceBadge level={level}/><span>{activityLabels[document.activityKind || "OTHER"] || document.documentType || "Activity"}</span></div><time>{activityDateLabel(document)}{document.dateConfidence && document.dateConfidence !== "CONFIRMED" ? ` · ${dateConfidenceLabels[document.dateConfidence] || document.dateConfidence}` : ""}</time><h4>{document.title}</h4><p>{document.summary || "点击查看原文、AI 摘要、Key points 与 Claims。"}</p>{aiPreloaded && <div className={`research-activity-ai-ready${aiNeedsReview ? " pending" : ""}`}>{aiNeedsReview ? <AlertTriangle/> : <CheckCircle2/>}{aiNeedsReview ? "AI 建议待你确认" : "摘要与 Claims 已确认"}</div>}<footer><span>{document.author || source?.name || "Unknown source"}</span><span>{claims} Claims <ArrowRight size={14}/></span></footer></div>
  </article>;
}

function HorizontalActivityRail({ title, subtitle, documents, data, onOpen, emptyText }: { title: string; subtitle: string; documents: ResearchDocument[]; data: ResearchPayload; onOpen: (id: string) => void; emptyText: string }) {
  const rail = useRef<HTMLDivElement>(null);
  const entries = compressedRail(documents);
  const scroll = (direction: number) => rail.current?.scrollBy({ left: direction * Math.min(720, rail.current.clientWidth * .8), behavior: "smooth" });
  return <section className="research-activity-timeline"><header><div><h3>{title}</h3><p>{subtitle}</p></div><div className="research-activity-scroll-controls"><button type="button" onClick={() => scroll(-1)} aria-label="向左"><ChevronLeft/></button><button type="button" onClick={() => scroll(1)} aria-label="向右"><ChevronRight/></button></div></header>
    {documents.length ? <div className="research-activity-rail" ref={rail}>{entries.map((entry) => entry.kind === "GAP" ? <div className="research-activity-gap" key={entry.id}><span/><b>{entry.label}</b><span/></div> : <ActivityCard key={entry.document.id} document={entry.document} data={data} onOpen={onOpen}/>)}</div> : <div className="research-activity-empty"><CalendarDays/><span>{emptyText}</span></div>}
  </section>;
}

function CompanyTimeline({ company, data, mutate }: { company: ResearchCompany; data: ResearchPayload; mutate: ResearchMutation }) {
  const [tab, setTab] = useState<ActivityTab>("COMPANY");
  const [mediaLevel, setMediaLevel] = useState<"ALL" | SourceLevel>("ALL");
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const preloadStarted = useRef(false);
  useEffect(() => {
    if (preloadStarted.current) return;
    preloadStarted.current = true;
    void fetch("/api/research/ai/preload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: company.id, limit: 2 }),
    }).catch(() => undefined);
  }, [company.id]);
  const companyDocuments = data.documents.filter((item) => item.companyId === company.id && isOfficialDocument(item, data));
  const mediaDocuments = data.documents.filter((item) => item.companyId === company.id && !isOfficialDocument(item, data));
  const visible = (tab === "COMPANY" ? companyDocuments : mediaDocuments)
    .filter((item) => tab === "COMPANY" || mediaLevel === "ALL" || sourceLevel(item, data.sources) === mediaLevel);
  const future = visible.filter((item) => new Date(activityDate(item)).getTime() > now).sort((a, b) => activityDate(a).localeCompare(activityDate(b)));
  const latest = visible.filter((item) => new Date(activityDate(item)).getTime() <= now).sort((a, b) => activityDate(b).localeCompare(activityDate(a)));
  const confirmedFuture = future.filter((item) => item.dateConfidence === "CONFIRMED").length;
  const estimatedFuture = future.length - confirmedFuture;
  return <section className="research-activity-workspace">
    <header className="research-activity-workspace-head"><div><span className="research-eyebrow">COMPANY INFORMATION FLOW</span><h2>Activities</h2><p>按活动发生时间整理；发布时间、原始文件和来源等级分别保留。</p></div><div className="research-activity-tabs"><button type="button" className={tab === "COMPANY" ? "active" : ""} onClick={() => setTab("COMPANY")}><ShieldCheck/>公司原始信息 <b>{companyDocuments.length}</b></button><button type="button" className={tab === "MEDIA" ? "active" : ""} onClick={() => setTab("MEDIA")}><Newspaper/>媒体与分析 <b>{mediaDocuments.length}</b></button></div></header>
    {tab === "MEDIA" && <div className="research-media-levels"><span>可信度</span>{(["ALL", "B", "C", "D", "E"] as const).map((level) => <button type="button" key={level} className={mediaLevel === level ? "active" : ""} onClick={() => setMediaLevel(level)}>{level === "ALL" ? "全部" : `${level} · ${sourceLabels[level]}`}</button>)}</div>}
    <HorizontalActivityRail title="未来 Activities" subtitle={tab === "COMPANY" ? `共 ${future.length} 项 · 官方确认 ${confirmedFuture} · 预计/推测 ${estimatedFuture}；窗口日期不会伪装成精确日期。` : "已知的媒体日程与研究发布节点。"} documents={future} data={data} onOpen={setSelectedDocumentId} emptyText="目前没有已确认或可合理预期的未来活动；同步后会在这里预留时间位置。"/>
    <HorizontalActivityRail title="最新 Activities" subtitle={tab === "COMPANY" ? "财报、Presentation、会议、公告、Transcript 与监管文件。" : "新闻与分析按 B–E 级分层，不重复计作独立原始证据。"} documents={latest} data={data} onOpen={setSelectedDocumentId} emptyText={tab === "COMPANY" ? "订阅信息正在后台整理，新的公司活动会自动显示在这里。" : "重要媒体新闻会由后台渠道自动补充。"}/>
    <details className="research-audit-timeline-disclosure"><summary><History/>展开完整研究审计时间轴</summary><CompanyAuditTimeline company={company} data={data}/></details>
    {selectedDocumentId && <ActivityDetailDrawer documentId={selectedDocumentId} mutate={mutate} onClose={() => setSelectedDocumentId(null)}/>}
  </section>;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

type TranslatedClaimView = {
  claimKey: string;
  translatedClaimText: string;
  translatedEvidenceQuote?: string | null;
};

function translatedClaimList(value: ResearchDocumentTranslation["translatedClaims"]): TranslatedClaimView[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value) as unknown; }
    catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    const candidate = objectValue(item);
    if (!candidate || typeof candidate.claimKey !== "string" || typeof candidate.translatedClaimText !== "string") return [];
    return [{
      claimKey: candidate.claimKey,
      translatedClaimText: candidate.translatedClaimText,
      translatedEvidenceQuote: typeof candidate.translatedEvidenceQuote === "string" ? candidate.translatedEvidenceQuote : null,
    }];
  });
}

function ActivityDetailDrawer({ documentId, mutate, onClose }: { documentId: string; mutate: ResearchMutation; onClose: () => void }) {
  const [detail, setDetail] = useState<ActivityDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [showTranslation, setShowTranslation] = useState(false);
  const [translationProgress, setTranslationProgress] = useState<{ percent: number; label: string } | null>(null);
  const loadDetail = useCallback(async () => {
    try {
      const response = await fetch(`/api/research/documents/${encodeURIComponent(documentId)}`, { cache: "no-store" });
      const result = await response.json() as ActivityDetailPayload & { error?: string };
      if (!response.ok) throw new Error(result.error || "文档读取失败");
      setDetail(result);
      setError(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "文档读取失败"); }
    finally { setLoading(false); }
  }, [documentId]);
  useEffect(() => {
    const timer = window.setTimeout(() => void loadDetail(), 0);
    return () => window.clearTimeout(timer);
  }, [loadDetail]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const reprocessClaims = async () => {
    setActionBusy("claims");
    try {
      const response = await fetch("/api/research/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "extractClaims", documentId }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Claims 重新生成失败");
      await loadDetail();
      setError(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Claims 重新生成失败"); }
    finally { setActionBusy(null); }
  };
  const toggleEngagement = async (field: "isFavorite" | "isLiked") => {
    if (!detail) return;
    setActionBusy(field);
    await mutate("setDocumentEngagement", { documentId, [field]: !Boolean(detail.engagement[field]) }, field === "isFavorite" ? "收藏状态已更新" : "喜欢状态已更新");
    await loadDetail();
    setActionBusy(null);
  };
  const translate = async () => {
    setActionBusy("translation");
    setError(null);
    setTranslationProgress({ percent: 8, label: "正在整理摘要、Key Points 与 Claims" });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120_000);
    const progressTimer = window.setInterval(() => setTranslationProgress((current) => {
      if (!current) return current;
      const percent = Math.min(88, current.percent + (current.percent < 40 ? 6 : current.percent < 70 ? 3 : 1));
      const label = percent < 35 ? "正在发送结构化研究内容" : percent < 70 ? "AI 正在翻译并保持数字与证据" : "正在等待模型返回完整 Claims";
      return { percent, label };
    }), 900);
    try {
      const response = await fetch(`/api/research/documents/${encodeURIComponent(documentId)}/translate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetLanguage: "zh-CN" }), signal: controller.signal });
      const result = await response.json() as TranslationResponse;
      if (!response.ok) throw new Error(result.error || "翻译失败");
      if (!result.translation) throw new Error("翻译已返回，但缺少可显示的结果。");
      setTranslationProgress({ percent: 96, label: result.cached ? "正在读取已保存的翻译" : "翻译完成，正在更新当前内容" });
      setDetail((current) => current ? { ...current, translations: [result.translation!, ...current.translations.filter((item) => item.targetLanguage !== result.translation!.targetLanguage)] } : current);
      setShowTranslation(true);
      setError(null);
      setTranslationProgress({ percent: 100, label: "中文摘要与 Claims 已显示" });
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    } catch (caught) {
      setError(caught instanceof DOMException && caught.name === "AbortError" ? "翻译等待超过 120 秒，已停止。原文和已生成内容没有变化，可稍后重试。" : caught instanceof Error ? caught.message : "翻译失败");
    } finally {
      window.clearInterval(progressTimer);
      window.clearTimeout(timeout);
      setTranslationProgress(null);
      setActionBusy(null);
    }
  };
  const addNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!detail) return;
    const form = event.currentTarget;
    const content = String(new FormData(form).get("content") || "").trim();
    if (!content) return;
    setActionBusy("note");
    await mutate("createNote", { companyId: detail.document.companyId, documentId, content }, "笔记已保存");
    form.reset();
    await loadDetail();
    setActionBusy(null);
  };
  const removeClaim = async (claimId: string) => {
    if (!window.confirm("删除这条 Claim？原文、AI 处理记录和审计记录仍会保留。")) return;
    setActionBusy(`claim-delete-${claimId}`);
    try {
      await mutate("softDelete", { entityType: "claim", id: claimId }, "Claim 已删除；原文与审计记录仍保留");
      await loadDetail();
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Claim 删除失败");
    } finally {
      setActionBusy(null);
    }
  };
  const resolveReview = async (taskId: string, status: "CONFIRMED" | "REJECTED") => {
    setActionBusy(`review-${taskId}`);
    try {
      await mutate("reviewTask", { id: taskId, status }, status === "CONFIRMED" ? "AI 建议已由你确认" : "AI 建议已驳回");
      await loadDetail();
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "审核操作失败");
    } finally {
      setActionBusy(null);
    }
  };
  const summaryRecord = detail?.aiRecords.find((item) => item.taskType === "summarizeDocument");
  const summaryOutput = objectValue(summaryRecord?.parsedOutput);
  const visibleSummaryOutput = summaryRecord?.status === "REJECTED" ? null : summaryOutput;
  const claimRecord = detail?.aiRecords.find((item) => item.taskType === "extractClaims");
  const summaryReviewTask = detail?.reviewTasks.find((item) => item.taskType === "SUMMARY_REVIEW");
  const claimReviewTasks = new Map((detail?.reviewTasks ?? []).filter((item) => item.claimId).map((item) => [item.claimId!, item]));
  const visibleDetailClaims = detail?.claims.filter((claim) => claim.reviewStatus !== "REJECTED") ?? [];
  const translation = detail?.translations.find((item) => item.targetLanguage === "zh-CN");
  const translationComplete = Boolean(translation && translation.translatedKeyPoints != null && translation.translatedClaims != null);
  const translatedClaimsByKey = new Map(translatedClaimList(translation?.translatedClaims).map((claim) => [claim.claimKey, claim]));
  const document = detail?.document;
  const displayTitle = showTranslation && translation ? translation.translatedTitle : document?.title;
  const displaySummary = showTranslation && translation ? translation.translatedSummary : (typeof visibleSummaryOutput?.summary === "string" ? visibleSummaryOutput.summary : document?.summary);
  const displayKeyPoints = showTranslation && translationComplete ? listValue(translation?.translatedKeyPoints) : stringList(visibleSummaryOutput?.keyPoints);
  const displayText = showTranslation && translation?.translatedText ? translation.translatedText : document?.rawText;
  const documentTags = listValue(document?.tags);
  const cpiSnapshot = documentTags.includes("macro-cpi") && document?.rawText
    ? parseCpiReleaseText(document.rawText)
    : null;
  const macroMetrics = cpiSnapshot ? cpiMetricRows(cpiSnapshot) : [];
  const toggleTranslation = () => translationComplete ? setShowTranslation((value) => !value) : void translate();
  return <div className="research-activity-drawer-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><aside className="research-activity-drawer" aria-modal="true" role="dialog" aria-label="Activity 详情">
    <header className="research-activity-drawer-top"><div>{document && <><span className="research-eyebrow">{activityLabels[document.activityKind || "OTHER"] || document.documentType} · {document.ticker}</span><h2>{displayTitle || "Activity"}</h2><p>{document.activityKind?.startsWith("MEDIA") ? document.author || document.sourceName || "Unknown source" : document.sourceName || document.author || "Unknown source"} · 活动 {activityDateLabel(document)} · 发布 {dateText(document.publishedAt)}</p></>}</div><button type="button" onClick={onClose} aria-label="关闭"><X/></button></header>
    {loading && !detail ? <div className="research-activity-drawer-loading"><RefreshCw className="research-spin"/>正在读取原文与研究记录…</div> : error && !detail ? <div className="research-ai-unavailable"><AlertTriangle/><span>{error}</span></div> : document && detail ? <div className="research-activity-detail-body">
      {document.dateConfidence && document.dateConfidence !== "CONFIRMED" && <div className="research-activity-date-notice"><CalendarDays/><span><b>{dateConfidenceLabels[document.dateConfidence] || document.dateConfidence}：{activityDateLabel(document)}</b><small>{document.eventEndAt ? "这是一个日期窗口，不是官方确认的单日事件。官方公告发布后，系统会用确认日期替换该占位。" : "该日期尚未获得公司或监管机构正式确认。"}</small></span></div>}
      <div className="research-activity-detail-actions"><button type="button" className={`research-translate-primary${showTranslation ? " active" : ""}`} disabled={actionBusy === "translation"} onClick={toggleTranslation} title="快速翻译标题、AI 摘要、Key Points、Claims 与证据"><Languages/>{actionBusy === "translation" ? "重点翻译中…" : showTranslation ? "查看英文" : translationComplete ? "显示中文" : "快速翻译重点"}</button><button type="button" className={detail.engagement.isFavorite ? "active" : ""} disabled={actionBusy === "isFavorite"} onClick={() => void toggleEngagement("isFavorite")}><Bookmark fill={detail.engagement.isFavorite ? "currentColor" : "none"}/>收藏</button><button type="button" className={detail.engagement.isLiked ? "active" : ""} disabled={actionBusy === "isLiked"} onClick={() => void toggleEngagement("isLiked")}><Heart fill={detail.engagement.isLiked ? "currentColor" : "none"}/>喜欢</button>{document.url && <a href={document.url} target="_blank" rel="noreferrer"><ExternalLink/>{documentTags.includes("market-released") ? "官方数据" : documentTags.includes("expected-event") || documentTags.includes("market-scheduled") ? "官方日历" : "原始链接"}</a>}{document.transcriptUrl && <a href={document.transcriptUrl} target="_blank" rel="noreferrer"><Quote/>Transcript / Webcast</a>}{(detail.fileUrl || document.downloadUrl) && <a href={detail.fileUrl ? `${detail.fileUrl}?download=1` : document.downloadUrl || "#"} target="_blank" rel="noreferrer"><Download/>下载材料</a>}</div>
      {translationProgress && <div className="research-translation-progress" role="status" aria-live="polite"><div><span><Languages/>中文研究内容处理中</span><b>{translationProgress.percent}%</b></div><div className="research-translation-progress-track"><i style={{ width: `${translationProgress.percent}%` }}/></div><small>{translationProgress.label}。页面可以继续阅读，请勿重复点击。</small></div>}
      {error && <div className="research-activity-action-error" role="alert"><AlertTriangle/><span><b>操作没有完成</b><small>{error}</small></span><button type="button" onClick={() => setError(null)} aria-label="关闭错误提示"><X/></button></div>}
      {showTranslation && translationComplete && <div className="research-translation-active"><Languages/>正在显示中文重点：标题、摘要、Key Points、Claims 与证据已切换；完整原文保持原语言，避免长文翻译拖慢页面。</div>}
      {cpiSnapshot && <section className="research-macro-release-card"><header><div><span>OFFICIAL RELEASE</span><h3>美国 CPI 发布快照</h3></div><small>A 级来源 · BLS Table 1</small></header><div className="research-macro-metrics">{macroMetrics.map((metric) => <article key={metric.label}><span>{metric.label}</span><strong className={metric.actual < metric.consensus ? "cooler" : "hotter"}>{metric.actual > 0 ? "+" : ""}{metric.actual.toFixed(1)}%</strong><small>预期 {metric.consensus > 0 ? "+" : ""}{metric.consensus.toFixed(1)}% · 前值 {metric.previous > 0 ? "+" : ""}{metric.previous.toFixed(1)}%</small></article>)}</div><div className="research-macro-drivers"><span>能源 MoM <b>{cpiSnapshot.energyMoM.value.toFixed(1)}%</b></span><span>汽油 MoM <b>{cpiSnapshot.gasolineMoM.value.toFixed(1)}%</b></span><span>住房 MoM <b>+{cpiSnapshot.shelterMoM.value.toFixed(1)}%</b></span></div><p><b>研究解读，不是官方结论：</b> 数据全面低于预期，能源回落是 headline 的主要拖累；核心 CPI 持平且住房放缓，说明降温不只来自汽油。短期降低进一步收紧压力，但同比通胀仍高于 2% 目标。</p></section>}
      <section className={`research-activity-detail-summary${summaryReviewTask ? " research-ai-review-pending" : ""}`}><header><div><span>{summaryRecord ? "AI SUMMARY" : documentTags.includes("system-analyzed") ? "SOURCE-BACKED SUMMARY" : "SUMMARY"}</span><h3>{summaryRecord ? "摘要与 Key points" : "官方数据摘要与研究解读"}</h3></div><div className="research-activity-summary-actions"><button type="button" className="research-translate-primary" disabled={actionBusy === "translation"} onClick={toggleTranslation}><Languages/>{actionBusy === "translation" ? "翻译中…" : showTranslation ? "查看英文" : translationComplete ? "显示中文" : "翻译摘要与 Claims"}</button>{summaryRecord && <div className="research-activity-review-jump"><small>AI 生成 · {summaryReviewTask ? "待人工确认" : summaryRecord.status === "SUCCEEDED" ? "已人工确认" : summaryRecord.status || "状态未知"} · {summaryRecord.model}</small>{summaryReviewTask && <span className="research-ai-review-actions"><button type="button" disabled={actionBusy === `review-${summaryReviewTask.id}`} onClick={() => void resolveReview(summaryReviewTask.id, "CONFIRMED")}><Check size={13}/>确认摘要</button><button type="button" className="reject" disabled={actionBusy === `review-${summaryReviewTask.id}`} onClick={() => void resolveReview(summaryReviewTask.id, "REJECTED")}><X size={13}/>驳回</button></span>}</div>}</div></header><p>{displaySummary || "尚无摘要。没有配置 API Key 时仍可在文档页手动填写摘要。"}</p>{displayKeyPoints.length > 0 && <div className="research-key-points">{displayKeyPoints.map((point, index) => <div key={`${index}-${point}`}><b>{index + 1}</b><span>{point}</span></div>)}</div>}{stringList(visibleSummaryOutput?.uncertainties).length > 0 && <details><summary>不确定性与缺失上下文</summary>{stringList(visibleSummaryOutput?.uncertainties).map((item) => <p key={item}>{item}</p>)}</details>}</section>
      <section className="research-activity-detail-section">
        <header><div><span>CLAIMS</span><h3>AI 整理的市场相关 Claims</h3></div><div className="research-activity-claims-status"><button type="button" className="research-translate-primary" disabled={actionBusy === "translation"} onClick={toggleTranslation}><Languages/>{actionBusy === "translation" ? "翻译中…" : showTranslation ? "查看英文" : translationComplete ? "显示中文" : "翻译全部 Claims"}</button><small>{visibleDetailClaims.length} 条 · 待审建议不会进入正式 Claims</small>{claimRecord?.errorMessage && <button type="button" onClick={() => void reprocessClaims()} disabled={actionBusy === "claims"}><RefreshCw className={actionBusy === "claims" ? "research-spin" : ""}/>{actionBusy === "claims" ? "重新生成中…" : "重新生成 Claims"}</button>}</div></header>
        {claimRecord?.errorMessage && <div className="research-ai-unavailable"><AlertTriangle/><span><b>上次 AI 输出未通过严格验证</b><small>{claimRecord.errorMessage}</small></span></div>}
        <div className="research-activity-claims">{visibleDetailClaims.map((claim) => { const translated = showTranslation ? translatedClaimsByKey.get(`claim:${claim.id}`) : undefined; const reviewTask = claimReviewTasks.get(claim.id); const pending = claim.reviewStatus === "PENDING"; return <article key={claim.id} className={pending ? "research-ai-review-pending" : undefined}><div className="research-activity-claim-head"><div><span className={`research-pill research-claim-${(claim.claimType || "FACT").toLowerCase()}`}>{claim.claimType}</span><span className={`research-pill research-material-${(claim.materiality || "MEDIUM").toLowerCase()}`}>{claim.materiality}</span>{pending && <span className="research-pill research-review-pending">待人工确认</span>}</div>{pending && reviewTask ? <span className="research-ai-review-actions"><button type="button" disabled={actionBusy === `review-${reviewTask.id}`} onClick={() => void resolveReview(reviewTask.id, "CONFIRMED")}><Check size={13}/>确认</button><button type="button" className="reject" disabled={actionBusy === `review-${reviewTask.id}`} onClick={() => void resolveReview(reviewTask.id, "REJECTED")}><X size={13}/>驳回</button></span> : <button type="button" className="research-claim-delete" disabled={actionBusy === `claim-delete-${claim.id}`} onClick={() => void removeClaim(claim.id)} title="删除这条 Claim"><Trash2 size={14}/>{actionBusy === `claim-delete-${claim.id}` ? "删除中…" : "删除"}</button>}</div><h4>{translated?.translatedClaimText || claim.claimText}</h4>{(translated?.translatedEvidenceQuote || claim.evidenceQuote) && <blockquote>{translated?.translatedEvidenceQuote || claim.evidenceQuote}</blockquote>}{pending && !reviewTask && <small className="research-review-task-missing"><AlertTriangle size={12}/>待审核任务缺失，请重新生成 Claims。</small>}</article>; })}{visibleDetailClaims.length === 0 && <p className="research-activity-inline-empty">没有提取到市场相关 Claim，或所有建议都已被驳回。</p>}</div>
      </section>
      <section className="research-activity-detail-section"><header><div><span>FULL TEXT</span><h3>{document.accessMode === "LINK_ONLY" ? "来源访问" : "保存的原始内容"}</h3></div><small>{document.language || "语言未知"} · 原始内容不会被 AI 覆盖</small></header>{displayText ? <pre className="research-activity-fulltext">{displayText}</pre> : <p className="research-activity-inline-empty">此来源仅保存链接或附件。请使用上方原始链接查看完整内容。</p>}</section>
      <section className="research-activity-detail-section"><header><div><span>PERSONAL NOTES</span><h3>笔记</h3></div><small>{detail.notes.length} 条</small></header><form className="research-activity-note-form" onSubmit={addNote}><textarea name="content" required placeholder="记录你对这份材料的判断、待验证问题或后续动作…"/><button type="submit" className="research-button research-button-primary" disabled={actionBusy === "note"}>{actionBusy === "note" ? "保存中…" : "添加笔记"}</button></form><div className="research-activity-notes">{detail.notes.map((note) => <article key={note.id}><p>{note.content}</p><time>{dateText(note.createdAt)}</time></article>)}</div></section>
    </div> : null}
  </aside></div>;
}

type TimelineKind = "DOCUMENT" | "CLAIM" | "RELATION" | "SCENARIO" | "CATALYST" | "RISK" | "NOTE" | "AUDIT";
type TimelineItem = { id: string; kind: TimelineKind; title: string; detail: string; at: string; meta?: string; reviewStatus?: string; sourceLevel?: SourceLevel; isPrimary?: boolean; originalUrl?: string | null };

function previewAuditValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return "无法显示的审计值"; }
}

function CompanyAuditTimeline({ company, data }: { company: ResearchCompany; data: ResearchPayload }) {
  const locale = useResearchLocale();
  const [kind, setKind] = useState<"ALL" | TimelineKind>("ALL");
  const [review, setReview] = useState("ALL");
  const [query, setQuery] = useState("");
  const [primaryOnly, setPrimaryOnly] = useState(false);
  const events = useMemo<TimelineItem[]>(() => {
    const documents = data.documents.filter((item) => item.companyId === company.id);
    const claims = data.claims.filter((item) => item.companyId === company.id && isFormalResearchClaim(item));
    const scenarios = data.scenarios.filter((item) => item.companyId === company.id);
    const catalysts = data.catalysts.filter((item) => item.companyId === company.id);
    const risks = data.risks.filter((item) => item.companyId === company.id);
    const notes = data.notes.filter((item) => item.companyId === company.id);
    const documentIds = new Set(documents.map((item) => item.id));
    const claimIds = new Set(claims.map((item) => item.id));
    const scenarioIds = new Set(scenarios.map((item) => item.id));
    const catalystIds = new Set(catalysts.map((item) => item.id));
    const riskIds = new Set(risks.map((item) => item.id));
    const noteIds = new Set(notes.map((item) => item.id));
    const auditEntityIds = new Set<string>([company.id, ...documentIds, ...claimIds, ...scenarioIds, ...catalystIds, ...riskIds, ...noteIds]);
    return [
      ...documents.map((item): TimelineItem => ({ id: `document-${item.id}`, kind: "DOCUMENT", title: item.title, detail: item.summary || `${item.documentType || "Document"} · ${item.author || "Unknown author"}`, at: item.publishedAt || item.importedAt || item.createdAt || "", meta: `${sourceLevel(item, data.sources)} · ${item.processingStatus || "UNPROCESSED"}`, reviewStatus: item.reviewStatus, sourceLevel: sourceLevel(item, data.sources), isPrimary: item.isPrimarySource, originalUrl: item.url })),
      ...claims.map((item): TimelineItem => ({ id: `claim-${item.id}`, kind: "CLAIM", title: item.claimText, detail: item.evidenceQuote || "No evidence excerpt", at: item.lastObservedAt || item.firstObservedAt || item.createdAt || "", meta: `${item.claimType || "FACT"} · ${item.materiality || "MEDIUM"} · ${item.verificationStatus || "UNVERIFIED"}`, reviewStatus: item.reviewStatus, originalUrl: data.documents.find((document) => document.id === item.documentId)?.url })),
      ...data.claimRelations.filter((item) => claimIds.has(item.sourceClaimId) || claimIds.has(item.targetClaimId)).map((item): TimelineItem => ({ id: `relation-${item.id}`, kind: "RELATION", title: `${item.relationType}: ${data.claims.find((claim) => claim.id === item.sourceClaimId)?.claimText || "Claim"}`, detail: item.explanation || `Target: ${data.claims.find((claim) => claim.id === item.targetClaimId)?.claimText || "Claim"}`, at: item.updatedAt || item.createdAt || "", meta: "Claim Relation", reviewStatus: item.reviewStatus })),
      ...data.scenarioEvidence.filter((item) => scenarioIds.has(item.scenarioId)).map((item): TimelineItem => ({ id: `scenario-${item.id}`, kind: "SCENARIO", title: `${data.scenarios.find((scenario) => scenario.id === item.scenarioId)?.scenarioType || "SCENARIO"} · ${item.impact}`, detail: item.explanation || data.claims.find((claim) => claim.id === item.claimId)?.claimText || "Scenario evidence", at: item.updatedAt || item.createdAt || "", meta: "Scenario Evidence", reviewStatus: item.reviewStatus })),
      ...catalysts.map((item): TimelineItem => ({ id: `catalyst-${item.id}`, kind: "CATALYST", title: item.title, detail: item.outcomeSummary || item.description || item.catalystType || "Catalyst", at: item.actualDate || item.expectedDate || item.updatedAt || item.createdAt || "", meta: `${item.importance || "MEDIUM"} · ${item.status || "UPCOMING"}` })),
      ...risks.map((item): TimelineItem => ({ id: `risk-${item.id}`, kind: "RISK", title: item.title, detail: item.description || item.category || "Risk", at: item.updatedAt || item.createdAt || "", meta: `${item.severity || "MEDIUM"} · ${item.trend || "UNKNOWN"} · ${item.status || "ACTIVE"}` })),
      ...notes.map((item): TimelineItem => ({ id: `note-${item.id}`, kind: "NOTE", title: "Research note", detail: item.content, at: item.updatedAt || item.createdAt || "", meta: "User note" })),
      ...data.auditLogs.filter((item) => item.companyId === company.id || auditEntityIds.has(item.entityId)).map((item): TimelineItem => ({ id: `audit-${item.id}`, kind: "AUDIT", title: `${item.actorType || "SYSTEM"} · ${item.action}`, detail: `${item.entityType} ${item.entityId}\nOld: ${previewAuditValue(item.oldValue)}\nNew: ${previewAuditValue(item.newValue)}`, at: item.createdAt || "", meta: "Audit log" })),
    ].filter((item) => item.at).sort((left, right) => right.at.localeCompare(left.at));
  }, [company.id, data]);
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = events.filter((item) => (kind === "ALL" || item.kind === kind) && (review === "ALL" || item.reviewStatus === review) && (!primaryOnly || item.kind === "DOCUMENT" && item.isPrimary) && (!normalizedQuery || `${item.title} ${item.detail} ${item.meta || ""}`.toLowerCase().includes(normalizedQuery)));
  const icon = (eventKind: TimelineKind) => eventKind === "DOCUMENT" ? <FileText/> : eventKind === "CLAIM" ? <MessageSquareQuote/> : eventKind === "RELATION" || eventKind === "SCENARIO" ? <GitBranch/> : eventKind === "CATALYST" ? <CalendarDays/> : eventKind === "RISK" ? <ShieldAlert/> : eventKind === "NOTE" ? <StickyNote/> : <History/>;
  return <ResearchPanel title="Company Timeline" subtitle={rcopy(locale, `${filtered.length} / ${events.length} events · 时间降序`, `${filtered.length} / ${events.length} events · newest first`)}><div className="research-timeline-filters"><label><Search size={14}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={rcopy(locale, "筛选标题、证据或审计内容", "Filter titles, evidence or audit content")}/></label><select value={kind} onChange={(event) => setKind(event.target.value as "ALL" | TimelineKind)}><option value="ALL">{rcopy(locale, "全部事件", "All events")}</option><option value="DOCUMENT">Documents</option><option value="CLAIM">Claims</option><option value="RELATION">Relations</option><option value="SCENARIO">Scenario evidence</option><option value="CATALYST">Catalysts</option><option value="RISK">Risks</option><option value="NOTE">Notes</option><option value="AUDIT">Audit</option></select><select value={review} onChange={(event) => setReview(event.target.value)}><option value="ALL">{rcopy(locale, "全部审核状态", "All review statuses")}</option><option value="PENDING">Pending</option><option value="CONFIRMED">Confirmed</option><option value="EDITED">Edited</option><option value="REJECTED">Rejected</option></select><label className="research-timeline-check"><input type="checkbox" checked={primaryOnly} onChange={(event) => setPrimaryOnly(event.target.checked)}/>{rcopy(locale, "仅原始文档", "Primary documents only")}</label></div><div className="research-timeline">{filtered.map((item) => <details key={item.id}><summary><span className={`research-timeline-icon research-timeline-${item.kind.toLowerCase()}`}>{icon(item.kind)}</span><div><b>{item.title}</b><small>{item.kind} · {item.meta || "Research event"}</small></div><time>{dateText(item.at)}</time><ChevronRight size={15}/></summary><div className="research-timeline-detail"><p>{item.detail}</p><footer>{item.reviewStatus && <span className={`research-pill research-review-${item.reviewStatus.toLowerCase()}`}>{item.reviewStatus}</span>}{item.sourceLevel && <SourceBadge level={item.sourceLevel}/>} {item.originalUrl && <a href={item.originalUrl} target="_blank" rel="noreferrer">{rcopy(locale, "查看原文", "View source")}<ExternalLink size={13}/></a>}</footer></div></details>)}{!filtered.length && <ResearchEmpty icon={<History/>} title={rcopy(locale, "没有符合筛选的 Timeline 事件", "No matching timeline events")} text={rcopy(locale, "调整事件类型、审核状态或关键词。", "Adjust event type, review status or keywords.")}/>}</div></ResearchPanel>;
}

type ResearchAiStatus = { loading: boolean; configured: boolean | null; provider?: string; model?: string; error?: string };

function DocumentsView({ data, setForm, refresh }: { data: ResearchPayload; setForm: (form: ResearchFormKind) => void; refresh: () => Promise<void> }) {
  const locale = useResearchLocale();
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("ALL");
  const [type, setType] = useState("ALL");
  const [companyId, setCompanyId] = useState("ALL");
  const [scope, setScope] = useState<"CURRENT" | "ARCHIVE">("CURRENT");
  const [aiStatus, setAiStatus] = useState<ResearchAiStatus>({ loading: true, configured: null });
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/research/ai", { cache: "no-store", signal: controller.signal });
        const result = await response.json() as { configured?: boolean; provider?: string; model?: string; error?: unknown };
        if (!response.ok) throw new Error(String(result.error || "AI 状态读取失败"));
        setAiStatus({ loading: false, configured: Boolean(result.configured), provider: result.provider, model: result.model });
      } catch (error) {
        if (controller.signal.aborted) return;
        setAiStatus({ loading: false, configured: null, error: error instanceof Error ? error.message : "AI 状态读取失败" });
      }
    })();
    return () => controller.abort();
  }, []);
  const companyDocuments = data.documents.filter((document) => !listValue(document.tags).includes("market-flow"));
  const favoriteIds = new Set(data.documentEngagements.filter((item) => item.isFavorite).map((item) => item.documentId));
  const curation = curateCurrentResearchDocuments(companyDocuments.map((document) => ({
    ...document,
    sourceLevel: sourceLevel(document, data.sources),
    isFavorite: favoriteIds.has(document.id),
  })));
  const curationReasons = new Map(curation.map((item) => [item.document.id, item.reason]));
  const baseDocuments = scope === "CURRENT" ? curation.map((item) => item.document) : sortResearchDocumentsNewestFirst(companyDocuments.map((document) => ({
    ...document,
    sourceLevel: sourceLevel(document, data.sources),
  })));
  const documents = baseDocuments.filter((document) =>
    (!query || `${document.title} ${document.summary || ""} ${document.author || ""}`.toLowerCase().includes(query.toLowerCase()))
    && (companyId === "ALL" || document.companyId === companyId)
    && (level === "ALL" || sourceLevel(document, data.sources) === level)
    && (type === "ALL" || document.documentType === type),
  );
  const hiddenCount = Math.max(0, companyDocuments.length - curation.length);
  return <div className="research-page-stack">
    <section className="research-page-head"><div><span className="research-eyebrow">CURRENT RESEARCH READING LIST</span><h2>{rcopy(locale, "原始文档", "Source Documents")}</h2><p>{rcopy(locale, "默认只显示现在研究一家公司需要的核心材料，并严格按发布时间从新到旧；完整原文仍永久保留在档案中。", "The default view shows only current core reading, strictly newest first. Full source documents remain permanently available in the archive.")}</p></div><button className="research-button research-button-primary" onClick={() => setForm("document")} disabled={!data.companies.length}><Plus size={15}/>{rcopy(locale, "导入文档", "Import document")}</button></section>
    <section className="research-document-scope"><div><button type="button" className={scope === "CURRENT" ? "active" : ""} onClick={() => setScope("CURRENT")}><BookOpenCheck size={15}/>{rcopy(locale, "当前研究必读", "Current essentials")}</button><button type="button" className={scope === "ARCHIVE" ? "active" : ""} onClick={() => setScope("ARCHIVE")}><LibraryBig size={15}/>{rcopy(locale, "全部历史档案", "Full archive")}</button></div><p>{scope === "CURRENT" ? rcopy(locale, `已隐藏 ${hiddenCount} 份过旧、例行、低可信或重复材料；收藏的文档始终保留。`, `${hiddenCount} stale, routine, low-confidence or duplicate items hidden; favorites are always kept.`) : rcopy(locale, "这里是完整可追溯档案，不代表每份材料现在都值得阅读。", "This is the full traceable archive; not every item is currently worth reading.")}</p></section>
    {aiStatus.configured === false && <div className="research-ai-unavailable"><AlertTriangle size={15}/><span><b>{rcopy(locale, "AI 未配置", "AI not configured")}</b><small>{rcopy(locale, "原文不受影响；你仍可手工填写摘要并创建 Claim。配置服务器 API Key 后再处理即可。", "Source documents are unaffected. You can still write summaries and create claims manually, then process them after configuring a server API key.")}</small></span></div>}
    {aiStatus.error && <div className="research-ai-unavailable"><AlertTriangle size={15}/><span><b>{rcopy(locale, "AI 状态不可用", "AI status unavailable")}</b><small>{aiStatus.error}. {rcopy(locale, "文档和手工研究功能仍可正常使用。", "Documents and manual research remain available.")}</small></span></div>}
    <div className="research-filterbar"><label><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={rcopy(locale, "标题、摘要或作者", "Title, summary or author")}/></label><select value={companyId} onChange={(event) => setCompanyId(event.target.value)}><option value="ALL">{rcopy(locale, "全部公司", "All companies")}</option>{data.companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select><select value={level} onChange={(event) => setLevel(event.target.value)}><option value="ALL">{rcopy(locale, "全部来源等级", "All source grades")}</option>{Object.entries(sourceLabels).map(([key, label]) => <option key={key} value={key}>{key} · {label}</option>)}</select><select value={type} onChange={(event) => setType(event.target.value)}><option value="ALL">{rcopy(locale, "全部文档类型", "All document types")}</option>{Array.from(new Set(data.documents.map((item) => item.documentType).filter(Boolean))).map((item) => <option key={item} value={item}>{item}</option>)}</select><span>{documents.length} {rcopy(locale, "份 · 最新优先", "documents · newest first")}</span></div>
    <ResearchPanel title={scope === "CURRENT" ? rcopy(locale, "当前研究必读", "Current essentials") : rcopy(locale, "完整文档档案", "Full document archive")} subtitle={scope === "CURRENT" ? rcopy(locale, "最新财报、核心 SEC 申报、Presentation、Transcript 与近期高质量信息", "Latest earnings, core SEC filings, presentations, transcripts and recent high-quality information") : rcopy(locale, "按原始发布时间倒序；AI 内容与原文分开保存", "Sorted by original publication time; AI content is stored separately from sources")}><DocumentTable documents={documents} data={data} aiStatus={aiStatus} onRefresh={refresh} curationReasons={scope === "CURRENT" ? curationReasons : undefined}/>{!documents.length && <ResearchEmpty icon={<FileSearch/>} title={rcopy(locale, "没有符合条件的 Live 文档", "No matching live documents")} text={data.companies.length ? rcopy(locale, "调整筛选，或同步原始来源。", "Adjust filters or sync source materials.") : rcopy(locale, "请先添加一家公司。", "Add a company first.")} action={() => setForm(data.companies.length ? "document" : "company")} actionText={data.companies.length ? rcopy(locale, "导入文档", "Import document") : rcopy(locale, "添加公司", "Add company")}/>}</ResearchPanel>
  </div>;
}

function DocumentTable({ documents, data, aiStatus, onRefresh, curationReasons }: { documents: ResearchDocument[]; data: ResearchPayload; aiStatus?: ResearchAiStatus; onRefresh?: () => Promise<void>; curationReasons?: Map<string, string> }) {
  if (!documents.length) return null;
  return <div className="research-table-wrap"><table className="research-table"><thead><tr><th>文档</th><th>公司 / 来源</th><th>等级</th><th>发布时间</th>{curationReasons && <th>保留原因</th>}<th>处理状态</th><th>Claims</th>{aiStatus && <th>AI Suggestions</th>}<th/></tr></thead><tbody>{documents.map((document) => { const source = data.sources.find((item) => item.id === document.sourceId); const claimCount = data.claims.filter((item) => item.documentId === document.id && isFormalResearchClaim(item)).length; const level = sourceLevel(document, data.sources); return <tr key={document.id}><td><b>{document.title}</b><small>{document.author || document.documentType || "Document"}{document.isPrimarySource ? " · Original source" : ""}</small></td><td><span>{companyFor(document.companyId, data.companies)?.ticker || "—"}</span><small>{source?.name || "User import"}</small></td><td><SourceBadge level={level}/></td><td><span>{dateText(document.publishedAt || document.eventAt, true)}</span><small>导入 {dateText(document.importedAt || document.createdAt, true)}</small></td>{curationReasons && <td><span className="research-curation-reason"><BookOpenCheck size={13}/>{curationReasons.get(document.id) || "当前研究材料"}</span></td>}<td><span className={`research-status research-status-${(document.processingStatus || "UNPROCESSED").toLowerCase()}`}>{document.processingStatus || "UNPROCESSED"}</span><small>{document.reviewStatus || "PENDING"}</small></td><td><b>{claimCount}</b></td>{aiStatus && <td><DocumentAiActions document={document} status={aiStatus} onRefresh={onRefresh}/></td>}<td>{document.url ? <a className="research-table-link" href={document.url} target="_blank" rel="noreferrer" aria-label="打开原始链接"><ExternalLink size={15}/></a> : <span>—</span>}</td></tr>; })}</tbody></table></div>;
}

function DocumentAiActions({ document, status, onRefresh }: { document: ResearchDocument; status: ResearchAiStatus; onRefresh?: () => Promise<void> }) {
  const [busy, setBusy] = useState<"summarizeDocument" | "extractClaims" | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const run = async (operation: "summarizeDocument" | "extractClaims") => {
    setBusy(operation);
    setMessage(null);
    try {
      const response = await fetch("/api/research/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation, documentId: document.id }) });
      const result = await response.json() as { error?: unknown; message?: unknown; status?: string };
      if (!response.ok) throw new Error(String(result.error || "AI 处理失败"));
      setMessage({ tone: "success", text: String(result.message || (operation === "summarizeDocument" ? "摘要与 Key Points 已生成，请在文档详情中确认" : "市场相关 Claims 已生成，请在文档详情中逐条确认")) });
      await onRefresh?.();
    } catch (error) {
      setMessage({ tone: "error", text: `${error instanceof Error ? error.message : "AI 处理失败"}；原文已保留，可继续手工处理。` });
    } finally {
      setBusy(null);
    }
  };
  const unavailable = status.loading || status.configured !== true;
  return <div className="research-ai-actions"><div><button type="button" disabled={unavailable || Boolean(busy)} onClick={() => void run("summarizeDocument")} title="生成摘要与 Key Points，随后人工确认">{busy === "summarizeDocument" ? <RefreshCw className="research-spin" size={12}/> : <FileText size={12}/>}摘要</button><button type="button" disabled={unavailable || Boolean(busy)} onClick={() => void run("extractClaims")} title="提取可能影响市场判断的 Claims，随后逐条确认">{busy === "extractClaims" ? <RefreshCw className="research-spin" size={12}/> : <MessageSquareQuote size={12}/>}Claims</button></div><small className="research-ai-pending">生成后进入人工审核</small>{status.configured === false && <small className="research-ai-error">未配置，可手工处理</small>}{message && <small className={`research-ai-result research-ai-result-${message.tone}`}>{message.text}</small>}</div>;
}

function ClaimsView({ data, setForm, mutate }: { data: ResearchPayload; setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const [query, setQuery] = useState("");
  const [companyId, setCompanyId] = useState("ALL");
  const [claimType, setClaimType] = useState("ALL");
  const [materiality, setMateriality] = useState("ALL");
  const claims = data.claims.filter((claim) => isFormalResearchClaim(claim)
    && (companyId === "ALL" || claim.companyId === companyId)
    && (!query || `${claim.claimText} ${claim.evidenceQuote || ""} ${claim.topic || ""}`.toLowerCase().includes(query.toLowerCase()))
    && (claimType === "ALL" || claim.claimType === claimType)
    && (materiality === "ALL" || claim.materiality === materiality))
    .sort((a, b) => (materialityOrder[b.materiality || "LOW"] || 0) - (materialityOrder[a.materiality || "LOW"] || 0)
      || String(b.lastObservedAt || b.createdAt || "").localeCompare(String(a.lastObservedAt || a.createdAt || "")));
  const claimTypes = ["FACT", "INFERENCE", "OPINION", "FORECAST", "RUMOR"] as const;
  const typeLabels: Record<(typeof claimTypes)[number], string> = {
    FACT: rcopy(locale, "可验证事实", "Verifiable fact"), INFERENCE: rcopy(locale, "研究推断", "Research inference"), OPINION: rcopy(locale, "观点", "Opinion"), FORECAST: rcopy(locale, "前瞻预测", "Forecast"), RUMOR: rcopy(locale, "传闻", "Rumor"),
  };
  const companyGroups = data.companies.map((company) => ({
    company,
    claims: claims.filter((claim) => claim.companyId === company.id),
  })).filter((group) => group.claims.length).sort((left, right) => left.company.ticker.localeCompare(right.company.ticker));
  return <div className="research-page-stack"><section className="research-page-head"><div><span className="research-eyebrow">MARKET-RELEVANT · VERIFIABLE STATEMENTS</span><h2>{rcopy(locale, "Claims 与来源链", "Claims and Provenance")}</h2><p>{rcopy(locale, "先按公司归档，再区分事实、推断、观点、预测与传闻；低影响促销和日常营销信息不会进入这里。", "Claims are grouped by company, then separated into facts, inferences, opinions, forecasts and rumors. Low-impact promotional content is excluded.")}</p></div><button className="research-button research-button-primary" onClick={() => setForm("claim")} disabled={!data.companies.length}><Plus size={15}/>{rcopy(locale, "创建 Claim", "Create claim")}</button></section><div className="research-filterbar"><label><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={rcopy(locale, "Claim、Topic 或证据", "Claim, topic or evidence")}/></label><select value={companyId} onChange={(event) => setCompanyId(event.target.value)}><option value="ALL">{rcopy(locale, "全部公司", "All companies")}</option>{data.companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select><select value={claimType} onChange={(event) => setClaimType(event.target.value)}><option value="ALL">{rcopy(locale, "全部 Claim 类型", "All claim types")}</option>{claimTypes.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}</select><select value={materiality} onChange={(event) => setMateriality(event.target.value)}><option value="ALL">{rcopy(locale, "全部重要性", "All materiality")}</option><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option></select><span>{companyGroups.length} {rcopy(locale, "家", "companies")} · {claims.length} {rcopy(locale, "条", "claims")}</span></div>{companyGroups.length ? <div className="research-claim-company-groups">{companyGroups.map(({ company, claims: companyClaims }) => <section className="research-claim-company-group" key={company.id}><header><div><span className="research-ticker">{company.ticker}</span><span><b>{companyLabel(company)}</b><small>{companyClaims.length} {rcopy(locale, "条市场相关 Claim", "market-relevant claims")}</small></span></div><Link href={`/research/companies/${company.id}`}>{rcopy(locale, "公司档案", "Company profile")}<ChevronRight size={14}/></Link></header><div className="research-claim-type-groups">{claimTypes.map((type) => ({ type, claims: companyClaims.filter((claim) => claim.claimType === type) })).filter((group) => group.claims.length).map((group) => <details className="research-claim-type-group" key={group.type} open={claimType === group.type ? true : undefined}><summary><span><i className={`research-claim-type-dot research-claim-type-dot-${group.type.toLowerCase()}`}/><b>{typeLabels[group.type]}</b><small>{group.type}</small></span><em>{group.claims.length}</em></summary><div className="research-claim-list">{group.claims.map((claim) => <ClaimCard key={claim.id} claim={claim} data={data} mutate={mutate}/>)}</div></details>)}</div></section>)}</div> : <ResearchEmptyPage icon={<MessageSquareQuote/>} title={rcopy(locale, "没有符合条件的市场相关 Claim", "No matching market-relevant claims")} text={rcopy(locale, "系统只保留可能影响公司基本面、估值、风险或催化剂的可验证陈述。", "Only verifiable statements that may affect fundamentals, valuation, risk or catalysts are retained.")} action={() => setForm("claim")} actionText={rcopy(locale, "创建 Claim", "Create claim")}/>}</div>;
}

function ClaimCard({ claim, data, mutate, compact = false }: { claim: ResearchClaim; data: ResearchPayload; mutate: ResearchMutation; compact?: boolean }) {
  const locale = useResearchLocale();
  const document = data.documents.find((item) => item.id === claim.documentId);
  const source = data.sources.find((item) => item.id === document?.sourceId);
  const provenance = data.claimSources.filter((item) => item.claimId === (claim.canonicalClaimId || claim.id) || item.claimId === claim.id);
  const relations = data.claimRelations.filter((item) => item.sourceClaimId === claim.id || item.targetClaimId === claim.id);
  const independent = provenance.filter((item) => item.isIndependentSource).length;
  const secondary = provenance.filter((item) => ["SECONDARY_REPORT", "COMMENTARY", "REPOST"].includes(item.sourceRole || "")).length;
  const original = provenance.filter((item) => item.isOriginalSource || item.sourceRole === "ORIGINAL").length;
  const remove = async () => {
    if (!window.confirm(rcopy(locale, "删除这条 Claim？原文、AI 处理记录和审计记录仍会保留。", "Delete this claim? Source documents, AI processing records and audit logs will remain."))) return;
    await mutate("softDelete", { entityType: "claim", id: claim.id }, rcopy(locale, "Claim 已删除；原文与审计记录仍保留", "Claim deleted; source documents and audit logs remain"));
  };
  return <article className={`research-claim-card ${compact ? "research-claim-card-compact" : ""}`}><header><div><span className={`research-pill research-claim-${(claim.claimType || "FACT").toLowerCase()}`}>{claim.claimType || "FACT"}</span><span className={`research-pill research-material-${(claim.materiality || "MEDIUM").toLowerCase()}`}>{claim.materiality || "MEDIUM"}</span></div><button type="button" className="research-claim-delete" onClick={() => void remove()} title={rcopy(locale, "删除这条 Claim", "Delete this claim")}><Trash2 size={14}/>{rcopy(locale, "删除", "Delete")}</button></header><h3>{claim.claimText}</h3><div className="research-claim-meta"><span><Building2 size={13}/>{companyFor(claim.companyId, data.companies)?.ticker || "—"}</span><span><FileText size={13}/>{document?.title || "No document"}</span><span><ShieldCheck size={13}/>{source ? `${source.credibilityLevel || "?"} · ${source.name}` : "User source"}</span><span><CalendarDays size={13}/>{dateText(claim.firstObservedAt || claim.createdAt, true)}</span></div>{claim.evidenceQuote && <blockquote className="research-evidence"><Quote size={15}/><p>{claim.evidenceQuote}</p><small>{claim.evidenceLocation || rcopy(locale, "原文证据", "Source evidence")}</small></blockquote>}{!compact && <div className="research-provenance"><span><b>{original}</b> original</span><span><b>{independent}</b> independent</span><span><b>{secondary}</b> secondary</span><span><b>{relations.filter((item) => item.relationType === "CONTRADICTS").length}</b> contradicts</span><span><b>{relations.filter((item) => item.relationType === "UPDATES" || item.relationType === "CORRECTS").length}</b> updates</span><span><GitBranch size={14}/>{claim.canonicalClaimId ? "Canonical variant" : "Canonical Claim"}</span></div>}{!compact && <ClaimLinkControls claim={claim} claims={data.claims.filter(isFormalResearchClaim)} mutate={mutate}/>}<footer><span>{claim.topic || "Uncategorized"} · {claim.verificationStatus || "UNVERIFIED"}</span></footer></article>;
}

function ClaimLinkControls({ claim, claims, mutate }: { claim: ResearchClaim; claims: ResearchClaim[]; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const candidates = claims.filter((item) => item.id !== claim.id && (!claim.companyId || item.companyId === claim.companyId));
  const submitCanonical = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const canonicalClaimId = String(new FormData(event.currentTarget).get("canonicalClaimId") || "");
    if (canonicalClaimId) await mutate("linkCanonical", { claimId: claim.id, canonicalClaimId }, rcopy(locale, "Claim 已关联至 canonical Claim", "Claim linked to canonical claim"));
  };
  const submitRelation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const targetClaimId = String(form.get("targetClaimId") || "");
    if (!targetClaimId) return;
    await mutate("createClaimRelation", { sourceClaimId: claim.id, targetClaimId, relationType: String(form.get("relationType") || "SUPPORTS"), explanation: String(form.get("explanation") || "").trim(), confidence: 100, reviewStatus: "CONFIRMED" }, rcopy(locale, "Claim 关系已建立", "Claim relation created"));
  };
  if (!candidates.length) return null;
  return <details className="research-link-controls"><summary><GitBranch size={14}/>Canonical & Claim Relations</summary><div><form onSubmit={submitCanonical}><label>{rcopy(locale, "设为 canonical variant", "Set as canonical variant")}<select name="canonicalClaimId" required defaultValue=""><option value="" disabled>{rcopy(locale, "选择 canonical Claim", "Select canonical claim")}</option>{candidates.map((item) => <option key={item.id} value={item.id}>{item.claimText.slice(0, 90)}</option>)}</select></label><button className="research-button research-button-secondary" type="submit">Link canonical</button></form><form onSubmit={submitRelation}><label>{rcopy(locale, "目标 Claim", "Target claim")}<select name="targetClaimId" required defaultValue=""><option value="" disabled>{rcopy(locale, "选择目标", "Select target")}</option>{candidates.map((item) => <option key={item.id} value={item.id}>{item.claimText.slice(0, 90)}</option>)}</select></label><label>{rcopy(locale, "关系", "Relation")}<select name="relationType" defaultValue="SUPPORTS"><option value="SUPPORTS">Supports</option><option value="CONTRADICTS">Contradicts</option><option value="UPDATES">Updates</option><option value="SUPERSEDES">Supersedes</option><option value="DUPLICATES">Duplicates</option><option value="DERIVED_FROM">Derived from</option><option value="CORRECTS">Corrects</option><option value="CLARIFIES">Clarifies</option></select></label><label>{rcopy(locale, "说明", "Explanation")}<input name="explanation" required maxLength={1000}/></label><button className="research-button research-button-secondary" type="submit">{rcopy(locale, "建立关系", "Create relation")}</button></form></div></details>;
}

type GlobalSearchResult = { id: string; kind: "Companies" | "Sources" | "Documents" | "Claims" | "Catalysts" | "Risks" | "Notes"; title: string; snippet: string; companyId?: string | null; meta?: string; href?: string; originalUrl?: string | null };

function SearchView({ data }: { data: ResearchPayload }) {
  const locale = useResearchLocale();
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();
  const matches = (values: Array<string | null | undefined>) => normalized.length > 0 && values.some((value) => value?.toLowerCase().includes(normalized));
  const results = useMemo<GlobalSearchResult[]>(() => {
    if (!normalized) return [];
    return [
      ...data.companies.filter((item) => matches([item.ticker, companyLabel(item), item.legalName, item.sector, item.industry])).map((item) => ({ id: item.id, kind: "Companies" as const, title: `${item.ticker} · ${companyLabel(item)}`, snippet: [item.exchange, item.sector, item.industry].filter(Boolean).join(" · ") || "Company research profile", companyId: item.id, href: `/research/companies/${item.id}`, meta: item.researchStatus || "WATCHING" })),
      ...data.sources.filter((item) => matches([item.name, item.domain, item.notes, item.sourceType])).map((item) => ({ id: item.id, kind: "Sources" as const, title: item.name, snippet: item.notes || item.domain || "Research source", href: "/research/sources", meta: `${item.credibilityLevel || "?"} · ${item.sourceType || "OTHER"}` })),
      ...data.documents.filter((item) => matches([item.title, item.summary, item.author])).map((item) => ({ id: item.id, kind: "Documents" as const, title: item.title, snippet: item.summary || `${item.documentType || "Document"} · ${item.author || "Unknown author"}`, companyId: item.companyId, href: item.companyId ? `/research/companies/${item.companyId}` : "/research/documents", originalUrl: item.url, meta: `${sourceLevel(item, data.sources)} · ${dateText(item.publishedAt, true)}` })),
      ...data.claims.filter((item) => isFormalResearchClaim(item) && matches([item.claimText, item.normalizedClaimText, item.evidenceQuote, item.topic])).map((item) => ({ id: item.id, kind: "Claims" as const, title: item.claimText, snippet: item.evidenceQuote || "No evidence excerpt", companyId: item.companyId, href: item.companyId ? `/research/companies/${item.companyId}` : "/research/claims", originalUrl: data.documents.find((document) => document.id === item.documentId)?.url, meta: `${item.claimType || "FACT"} · ${item.materiality || "MEDIUM"}` })),
      ...data.catalysts.filter((item) => matches([item.title, item.description, item.catalystType])).map((item) => ({ id: item.id, kind: "Catalysts" as const, title: item.title, snippet: item.description || item.catalystType || "Catalyst", companyId: item.companyId, href: `/research/companies/${item.companyId}`, meta: `${item.importance || "MEDIUM"} · ${dateText(item.expectedDate, true)}` })),
      ...data.risks.filter((item) => matches([item.title, item.description, item.category])).map((item) => ({ id: item.id, kind: "Risks" as const, title: item.title, snippet: item.description || item.category || "Risk", companyId: item.companyId, href: `/research/companies/${item.companyId}`, meta: `${item.severity || "MEDIUM"} · ${item.trend || "UNKNOWN"}` })),
      ...data.notes.filter((item) => matches([item.content])).map((item) => ({ id: item.id, kind: "Notes" as const, title: item.content.slice(0, 110), snippet: item.content, companyId: item.companyId, href: item.companyId ? `/research/companies/${item.companyId}` : "/research", meta: dateText(item.updatedAt || item.createdAt, true) })),
    ];
  // `matches` is intentionally derived from normalized and all research arrays.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, normalized]);
  const groups = (["Companies", "Sources", "Documents", "Claims", "Catalysts", "Risks", "Notes"] as const).map((kind) => ({ kind, items: results.filter((item) => item.kind === kind) })).filter((group) => group.items.length);
  return <div className="research-page-stack"><section className="research-page-head"><div><span className="research-eyebrow">GLOBAL RESEARCH SEARCH</span><h2>{rcopy(locale, "跨来源检索", "Cross-source Search")}</h2><p>{rcopy(locale, "搜索公司、来源、文档摘要、Claim 证据、Catalyst、Risk 与研究笔记。", "Search companies, sources, document summaries, claim evidence, catalysts, risks and research notes.")}</p></div>{normalized && <div className="research-review-summary"><b>{results.length}</b><span>results</span></div>}</section><label className="research-global-search"><Search size={20}/><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={rcopy(locale, "输入 ticker、公司、来源、Claim、证据或风险……", "Enter a ticker, company, source, claim, evidence or risk…")}/><kbd>Live only</kbd>{query && <button onClick={() => setQuery("")} aria-label={rcopy(locale, "清空搜索", "Clear search")}><X size={16}/></button>}</label>{!normalized ? <ResearchEmptyPage icon={<Search/>} title={rcopy(locale, "从一个可验证对象开始搜索", "Start with a verifiable object")} text={rcopy(locale, "结果按对象类型分组；文档和 Claim 会提供公司档案与原始链接。", "Results are grouped by object type; documents and claims link to company profiles and original sources.")}/> : groups.length ? <div className="research-search-groups">{groups.map((group) => <ResearchPanel key={group.kind} title={group.kind} subtitle={`${group.items.length} results`}><div className="research-search-results">{group.items.map((item) => <article key={`${item.kind}-${item.id}`}><span className="research-search-kind">{item.kind.slice(0, 1)}</span><div><h3>{item.title}</h3><p>{item.snippet}</p><small>{item.companyId ? `${companyFor(item.companyId, data.companies)?.ticker || "—"} · ` : ""}{item.meta}</small></div><div className="research-search-links">{item.href && <Link href={item.href}>{rcopy(locale, "查看", "View")}<ChevronRight size={14}/></Link>}{item.originalUrl && <a href={item.originalUrl} target="_blank" rel="noreferrer">{rcopy(locale, "原文", "Source")}<ExternalLink size={14}/></a>}</div></article>)}</div></ResearchPanel>)}</div> : <ResearchEmptyPage icon={<FileSearch/>} title={rcopy(locale, "没有匹配的 Live 研究记录", "No matching live research records")} text={rcopy(locale, "尝试缩短关键词，或等待后台信息渠道完成更新。", "Try a shorter query or wait for background sources to update.")}/>}</div>;
}

function SourcesView({ data, setForm, mutate }: { data: ResearchPayload; setForm: (form: ResearchFormKind) => void; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const levels = (["A", "B", "C", "D", "E"] as SourceLevel[]).map((level) => ({ level, count: data.sources.filter((item) => item.credibilityLevel === level).length }));
  return <div className="research-page-stack"><section className="research-page-head"><div><span className="research-eyebrow">SOURCE QUALITY · DIRECTION NEUTRAL</span><h2>{rcopy(locale, "来源管理", "Source Management")}</h2><p>{rcopy(locale, "来源等级、可信度、重要性和观点方向是四个不同维度。等级修改会进入审计记录。", "Source grade, reliability, materiality and directional view are separate dimensions. Grade changes are written to the audit log.")}</p></div><div className="research-page-head-actions"><button className="research-button research-button-secondary" onClick={() => setForm("feed")} disabled={!data.companies.length}><Rss size={15}/>{rcopy(locale, "添加 IR Feed", "Add IR feed")}</button><button className="research-button research-button-primary" onClick={() => setForm("source")}><Plus size={15}/>{rcopy(locale, "创建来源", "Create source")}</button></div></section><section className="research-source-distribution">{levels.map((item) => <div key={item.level}><SourceBadge level={item.level}/><b>{item.count}</b><small>{sourceLabels[item.level]}</small></div>)}</section><ResearchPanel title="IR Feed Subscriptions" subtitle={rcopy(locale, "公司官方 RSS / Atom · 启用状态与健康度", "Official company RSS / Atom · status and health")}><div className="research-feed-list">{data.feedSubscriptions.map((feed) => <article key={feed.id}><span className={`research-live-dot ${feed.healthStatus === "FAILED" || feed.lastError ? "research-live-dot-error" : ""}`}/><div><b>{companyFor(feed.companyId, data.companies)?.ticker || "—"} · {data.sources.find((source) => source.id === feed.sourceId)?.name || "Company IR"}</b><small>{feed.feedUrl}</small></div><span className={`research-status ${feed.isActive === false ? "research-status-archived" : "research-status-active"}`}>{feed.isActive === false ? "DISABLED" : feed.healthStatus || "ACTIVE"}</span><time>{relativeFreshness(feed.lastSuccessAt || feed.lastSyncedAt, locale)}</time></article>)}{!data.feedSubscriptions.length && <ResearchEmpty icon={<Rss/>} title={rcopy(locale, "尚无 IR Feed 订阅", "No IR feed subscriptions")} text={rcopy(locale, "添加公司官方 RSS / Atom 地址；失败会进入来源健康状态。", "Add an official company RSS/Atom URL; failures appear in source health.")} action={() => setForm("feed")} actionText={rcopy(locale, "添加 Feed", "Add feed")}/>}</div></ResearchPanel>{data.sources.length ? <div className="research-source-grid">{data.sources.map((source) => { const documents = data.documents.filter((item) => item.sourceId === source.id); const latest = [...documents].sort((a, b) => String(b.importedAt || b.createdAt || "").localeCompare(String(a.importedAt || a.createdAt || "")))[0]; return <SourceEditor key={source.id} source={source} documentCount={documents.length} latestAt={latest?.importedAt || latest?.createdAt} mutate={mutate}/>; })}</div> : <ResearchEmptyPage icon={<Rss/>} title={rcopy(locale, "尚无 Live 来源", "No live sources yet")} text={rcopy(locale, "从 SEC、公司 IR 或手动来源开始。", "Start with SEC, company IR or a manual source.")} action={() => setForm("source")} actionText={rcopy(locale, "创建来源", "Create source")}/>}</div>;
}

function SourceEditor({ source, documentCount, latestAt, mutate }: { source: ResearchSource; documentCount: number; latestAt?: string | null; mutate: ResearchMutation }) {
  const locale = useResearchLocale();
  const initialLevel = source.credibilityLevel || "C";
  const initialReliability = source.defaultReliabilityScore ?? 70;
  const [level, setLevel] = useState<SourceLevel>(initialLevel);
  const [reliability, setReliability] = useState(initialReliability);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = level !== initialLevel || reliability !== initialReliability;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await mutate("updateSourceLevel", { id: source.id, credibilityLevel: level, defaultReliabilityScore: reliability }, rcopy(locale, `${source.name} 的来源等级已更新并记录审计`, `${source.name} source grade updated and audited`));
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : rcopy(locale, "来源等级保存失败", "Failed to save source grade"));
    } finally {
      setSaving(false);
    }
  };
  return <article className="research-source-editor"><header><SourceBadge level={initialLevel}/><span className={`research-status ${source.isActive === false ? "research-status-archived" : "research-status-active"}`}>{source.isActive === false ? "INACTIVE" : "ACTIVE"}</span></header><h3>{source.name}</h3><p>{source.notes || `${source.sourceType || "OTHER"} source`}</p><div className="research-source-domain"><Link2 size={14}/><span>{source.domain || "No domain"}</span></div><form className="research-source-level-form" onSubmit={submit}><label>{rcopy(locale, "来源等级", "Source grade")}<select value={level} onChange={(event) => setLevel(event.target.value as SourceLevel)}><option value="A">A · Primary</option><option value="B">B · Fact News</option><option value="C">C · Research</option><option value="D">D · SNS Lead</option><option value="E">E · Low Confidence</option></select></label><label>Reliability<input type="number" min={0} max={100} value={reliability} onChange={(event) => setReliability(Number(event.target.value))}/></label><button className="research-button research-button-secondary" type="submit" disabled={!changed || saving}>{saving ? <RefreshCw className="research-spin" size={13}/> : <Check size={13}/>} {rcopy(locale, "保存", "Save")}</button></form>{error && <div className="research-source-save-error"><AlertTriangle size={13}/>{error}</div>}<footer><span><b>{documentCount}</b> documents</span><span><b>{initialReliability}</b> reliability</span><span>{latestAt ? relativeFreshness(latestAt, locale) : rcopy(locale, "未导入", "Not imported")}</span></footer></article>;
}

function SourceHealth({ data }: { data: ResearchPayload }) {
  const locale = useResearchLocale();
  const failures = data.fetchRuns.filter((item) => item.status === "FAILED");
  const missingOriginal = data.documents.filter((item) => !item.isPrimarySource && !item.originalSourceDocumentId).length;
  const secondaryOnly = data.claims.filter((claim) => isFormalResearchClaim(claim) && (() => { const sources = data.claimSources.filter((item) => item.claimId === (claim.canonicalClaimId || claim.id)); return sources.length > 1 && !sources.some((item) => item.isOriginalSource || item.sourceRole === "ORIGINAL"); })()).length;
  return <div className="research-health-grid"><div><span className={failures.length ? "research-health-alert" : "research-health-ok"}>{failures.length ? <AlertTriangle/> : <CheckCircle2/>}</span><b>{failures.length}</b><small>{rcopy(locale, "同步失败", "Sync failures")}</small></div><div><span className={missingOriginal ? "research-health-warn" : "research-health-ok"}><FileSearch/></span><b>{missingOriginal}</b><small>{rcopy(locale, "缺原始来源", "Missing originals")}</small></div><div><span className={secondaryOnly ? "research-health-warn" : "research-health-ok"}><GitBranch/></span><b>{secondaryOnly}</b><small>{rcopy(locale, "只有转述", "Secondary only")}</small></div><div><span className="research-health-ok"><ShieldCheck/></span><b>{data.sources.filter((item) => item.credibilityLevel === "A").length}</b><small>{rcopy(locale, "A级来源", "Grade-A sources")}</small></div></div>;
}

function CatalystRiskList({ catalysts, risks }: { catalysts?: ResearchCatalyst[]; risks?: ResearchRisk[] }) {
  const locale = useResearchLocale();
  if (catalysts) return catalysts.length ? <div className="research-signal-list">{catalysts.slice(0, 6).map((item) => <article key={item.id}><span className={`research-signal-mark research-material-${(item.importance || "MEDIUM").toLowerCase()}`}/><div><b>{item.title}</b><small>{item.catalystType || "OTHER"} · {item.status || "UPCOMING"}</small></div><time>{dateText(item.expectedDate, true)}</time></article>)}</div> : <ResearchEmpty icon={<CalendarDays/>} title={rcopy(locale, "暂无 Catalyst", "No catalysts yet")} text={rcopy(locale, "可手动创建，或从文档研究结果中补充。", "Create one manually or add it from document research.")}/>;
  const riskItems = risks || [];
  return riskItems.length ? <div className="research-signal-list">{riskItems.slice(0, 6).map((item) => <article key={item.id}><span className={`research-signal-mark research-material-${(item.severity || "MEDIUM").toLowerCase()}`}/><div><b>{item.title}</b><small>{item.category || "OTHER"} · {item.trend || "UNKNOWN"}</small></div><time>{item.likelihood || "UNKNOWN"}</time></article>)}</div> : <ResearchEmpty icon={<ShieldAlert/>} title={rcopy(locale, "暂无活跃 Risk", "No active risks")} text={rcopy(locale, "可手动创建，或从文档研究结果中补充。", "Create one manually or add it from document research.")}/>;
}

function ResearchMetric({ label, value, hint, icon }: { label: string; value: number | string; hint: string; icon: React.ReactNode }) { return <article className="research-metric" title={hint}><span>{icon}</span><div><small>{label}</small><b>{value}</b></div></article>; }
function ResearchPanel({ title, subtitle, children, className = "" }: { title: string; subtitle?: string; children: React.ReactNode; className?: string }) { return <section className={`research-panel ${className}`}><header title={subtitle}><div><h3>{title}</h3></div></header><div className="research-panel-body">{children}</div></section>; }
function SourceBadge({ level }: { level: SourceLevel }) { return <span className={`research-source-badge research-source-${level.toLowerCase()}`}><b>{level}</b>{sourceLabels[level]}</span>; }
function ResearchEmpty({ icon, title, text, action, actionText }: { icon: React.ReactNode; title: string; text: string; action?: () => void; actionText?: string }) { const locale = useResearchLocale(); return <div className="research-empty" title={text}>{icon}<b>{title}</b>{action && <button className="research-button research-button-quiet" onClick={action}>{actionText || rcopy(locale, "创建", "Create")}</button>}</div>; }
function ResearchEmptyPage({ icon, title, text, action, actionText, href }: { icon: React.ReactNode; title: string; text: string; action?: () => void; actionText?: string; href?: string }) { const locale = useResearchLocale(); return <section className="research-empty-page" title={text}>{icon}<h2>{title}</h2>{action && <button className="research-button research-button-primary" onClick={action}><Plus size={15}/>{actionText || rcopy(locale, "创建", "Create")}</button>}{href && <Link className="research-button research-button-primary" href={href}>{actionText || rcopy(locale, "返回", "Back")}<ChevronRight size={15}/></Link>}</section>; }

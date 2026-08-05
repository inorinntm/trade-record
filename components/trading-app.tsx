"use client";

import { createContext, FormEvent, useCallback, useContext, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  Activity, Bot, CalendarDays, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Database, Download, GitMerge, Globe2, LayoutDashboard, LibraryBig, Menu, PanelLeftClose, PanelLeftOpen, RefreshCcw,
  Save, Scissors, Search, ShieldCheck, Sparkles, Upload, WalletCards, X,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AccountMode, AppState, Strategy, Trade } from "../lib/types";
import { detectAccountCurrency, supportedPerformanceCurrency } from "../lib/account-currency";
import type { AiRecord } from "../lib/ai-record";
import { dashboardChartPeriods, dashboardNavChange, filterDashboardPeriod, prepareAccountPerformanceRows, reconcileStrategyPerformance, summarizeIbkrAccountPerformance, type DashboardChartPeriod } from "../lib/dashboard-metrics";
import { calculatePosition, calculateSlippage, cashFlow } from "../lib/finance";
import { summarizeLifecycle } from "../lib/lifecycle";
import { buildMarketChartSeries, type MarketChartInterval } from "../lib/market-series";
import { buildPerformanceRecords, filterPerformancePeriod, summarizePerformance, type PerformancePeriod, type PerformanceRecord } from "../lib/performance";
import { emotionTags, exitReasonLabel, exitReasons, mistakeTagOptions, parseReviewTags, planAdherenceLabel, planAdherenceOptions, strengthTagOptions, summarizeReviewInsights, type AiReviewPreview, type QuickReviewInput } from "../lib/review";
import { buildMonthGrid, dateKeyInTimeZone, groupTradingDays, summarizeTradingDays, type TradingDay } from "../lib/trading-calendar";

type View = "dashboard" | "performance" | "calendar" | "plans" | "executions" | "positions" | "reviews" | "journal" | "data" | "trade";
type Notice = { type: "success" | "error"; message: string } | null;
type IntegrationStatus = { configured: boolean; liveConfigured?: boolean; paperConfigured?: boolean; model?: string; provider?: string; hasToken?: boolean; hasQueryId?: boolean; marketDataConfigured?: boolean; marketDataSource?: string; gatewayConnected?: boolean; gatewayAccountMode?: AccountMode; gatewayEnabled?: boolean; gatewaySelectedMode?: AccountMode; gatewayLastSeenAt?: string; gatewayReadOnly?: boolean };
type IntegrationConfiguration = {
  ibkr: {
    timezone: string;
    gateway: { enabled: boolean; accountMode: AccountMode };
    live: { configured: boolean; tokenMasked: string | null; queryIdMasked: string | null; source: string };
    paper: { configured: boolean; tokenMasked: string | null; queryIdMasked: string | null; source: string };
  };
  ai: { configured: boolean; provider: string; apiBase: string; model: string; apiKeyMasked: string | null; source: string };
  security?: { encryptedStorageAvailable: boolean; legacyPlaintextStored: boolean };
};
type Locale = "zh" | "en";
type TradingRoute = { view: Exclude<View, "plans">; tradeId?: string };

function tradingRouteFromPath(pathname: string): TradingRoute | null {
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  const routes: Record<string, TradingRoute["view"]> = {
    "/": "dashboard", "/performance": "performance", "/calendar": "calendar", "/plans": "dashboard",
    "/reviews": "reviews", "/executions": "executions", "/positions": "positions", "/journal": "journal", "/data": "data",
  };
  if (routes[normalizedPath]) return { view: routes[normalizedPath] };
  const tradeMatch = normalizedPath.match(/^\/trades\/([^/]+)$/);
  return tradeMatch ? { view: "trade", tradeId: decodeURIComponent(tradeMatch[1]) } : null;
}

const LocaleContext = createContext<Locale>("zh");
const useLocale = () => useContext(LocaleContext);
const copy = (locale: Locale, zh: string, en: string) => locale === "en" ? en : zh;
const reviewEnglish: Record<string, string> = {
  "平静": "Calm", "犹豫": "Hesitant", "恐惧": "Fear", "报复性交易": "Revenge trading",
  "追价 / FOMO": "Chasing / FOMO", "过早止盈": "Exited too early", "止损拖延": "Delayed stop",
  "仓位过大": "Oversized position", "逆势交易": "Against trend", "频繁交易": "Overtrading",
  "未按计划": "Off plan", "情绪化": "Emotional", "按计划执行": "Followed plan", "耐心等待": "Patient",
  "仓位合理": "Good sizing", "止损果断": "Decisive stop", "分批处理": "Scaled well", "复盘及时": "Reviewed promptly",
};
const reviewTerm = (value: string, locale: Locale) => locale === "en" ? reviewEnglish[value] || value : value;

const strategies: Strategy[] = ["Unclassified", "Core", "Satellite", "Swing", "Moonshot"];
const strategyName = (strategy: Strategy, locale: Locale = "zh") => strategy === "Unclassified" ? copy(locale, "未分类", "Unclassified") : strategy;
const colors: Record<string, string> = { Unclassified: "#75857c", Core: "#16795a", Satellite: "#48b58a", Swing: "#d6a852", Moonshot: "#8d7bd1", Positions: "#16795a", Cash: "#8c9c93", Other: "#d6a852" };
const nav = [
  ["dashboard", "总览", "Overview", LayoutDashboard, "/"],
  ["performance", "绩效", "Performance", ChartNoAxesCombined, "/performance"],
  ["calendar", "交易日历", "Calendar", CalendarDays, "/calendar"],
  ["reviews", "复盘", "Reviews", ClipboardCheck, "/reviews"],
  ["executions", "交易记录", "Trades", Activity, "/executions"],
  ["positions", "持仓", "Positions", WalletCards, "/positions"],
  ["journal", "操作记录", "Activity log", Bot, "/journal"],
  ["data", "设置", "Settings", Database, "/data"],
] as const;

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);
const money = (value: Decimal.Value | null | undefined, currency = "HKD", digits = 2) => value === null || value === undefined ? "—" : `${currency} ${d(value).toDecimalPlaces(digits).toNumber().toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const number = (value: Decimal.Value | null | undefined, digits = 4) => value === null || value === undefined ? "—" : d(value).toDecimalPlaces(digits).toString();
const dateText = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" }).format(new Date(value)) : "—";
function priceMarkLabel(mark: AppState["priceMarks"][number] | undefined, locale: Locale, gatewayConnected = true) {
  if (!mark) return copy(locale, "价格未同步", "Price not synced");
  const source = mark.source.toLowerCase();
  if (source.includes("ibkr-gateway-realtime")) return gatewayConnected
    ? copy(locale, "Gateway 实时价格", "Gateway real-time price")
    : copy(locale, "最后实时价格（Gateway 已断开）", "Last real-time price (Gateway disconnected)");
  if (source.includes("ibkr-gateway-delayed-frozen")) return copy(locale, "Gateway 延迟冻结价格", "Gateway delayed-frozen price");
  if (source.includes("ibkr-gateway-delayed")) return copy(locale, "Gateway 延迟价格", "Gateway delayed price");
  if (source.includes("ibkr-gateway-frozen")) return copy(locale, "Gateway 冻结价格", "Gateway frozen price");
  if (source.includes("ibkr-gateway")) return copy(locale, "IBKR 账户估值价", "IBKR account valuation price");
  if (source.includes("massive")) return copy(locale, "Massive 最新收盘", "Massive latest close");
  if (source.includes("manual")) return copy(locale, "手工价格", "Manual price");
  return copy(locale, "同步价格", "Synced price");
}
const holdingDuration = (openedAt: string | null | undefined, closedAt?: string | null) => {
  if (!openedAt) return "—";
  const milliseconds = Math.max(0, new Date(closedAt || Date.now()).getTime() - new Date(openedAt).getTime());
  const minutes = milliseconds / 60_000;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  const hours = minutes / 60;
  if (hours < 48) return `${new Decimal(hours).toDecimalPlaces(hours < 10 ? 1 : 0)}h`;
  return `${new Decimal(hours / 24).toDecimalPlaces(1)}d`;
};
const durationText = (milliseconds: number) => {
  const hours = milliseconds / 3_600_000;
  if (hours < 1) return `${Math.max(1, Math.round(milliseconds / 60_000))}m`;
  if (hours < 48) return `${new Decimal(hours).toDecimalPlaces(hours < 10 ? 1 : 0)}h`;
  return `${new Decimal(hours / 24).toDecimalPlaces(1)}d`;
};
const shortDate = (value: string) => new Intl.DateTimeFormat("sv-SE", { month: "2-digit", day: "2-digit", timeZone: "Asia/Tokyo" }).format(new Date(value));
const marketPeriodText = (value: string | null | undefined, full = false) => {
  if (!value) return "—";
  const intraday = value.includes("T");
  const parsed = new Date(intraday ? value : `${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("sv-SE", intraday
    ? { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }
    : { year: full ? "numeric" : undefined, month: "2-digit", day: "2-digit", timeZone: "UTC" }
  ).format(parsed);
};
const monthText = (value: string) => value;
const monthLabel = (value: string) => value;

type ChartLabelProps = {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  value?: number | string;
  digits?: number;
  showPositiveSign?: boolean;
  suffix?: string;
};

const coordinate = (value: number | string | undefined) => Number(value ?? 0);
const formatChartValue = (value: number | string | undefined, digits = 2, showPositiveSign = true, suffix = "") => {
  const numeric = Number(value ?? 0);
  const sign = showPositiveSign && numeric > 0 ? "+" : "";
  return `${sign}${numeric.toLocaleString("zh-CN", { maximumFractionDigits: digits })}${suffix}`;
};
const paddedChartDomain = (values: number[]): [number, number] => {
  const finite = values.filter(Number.isFinite);
  const minimum = Math.min(0, ...finite);
  const maximum = Math.max(0, ...finite);
  if (minimum === 0 && maximum === 0) return [-1, 1];
  const span = Math.max(maximum - minimum, Math.abs(maximum), Math.abs(minimum), 1);
  const labelPadding = (value: number) => Math.min(0.46, 0.14 + formatChartValue(value, 2, true).length * 0.021);
  return [minimum < 0 ? minimum - span * labelPadding(minimum) : 0, maximum > 0 ? maximum + span * labelPadding(maximum) : 0];
};
function HorizontalBarValueLabel({ x, y, width, height, value, digits = 2, showPositiveSign = true, suffix = "" }: ChartLabelProps) {
  const numeric = Number(value ?? 0);
  const barX = coordinate(x);
  const barY = coordinate(y);
  const barWidth = coordinate(width);
  const barHeight = coordinate(height);
  const leftEdge = Math.min(barX, barX + barWidth);
  const rightEdge = Math.max(barX, barX + barWidth);
  return <text className="chart-value-label horizontal-outside" x={numeric >= 0 ? rightEdge + 8 : leftEdge - 8} y={barY + barHeight / 2 + 4} textAnchor={numeric >= 0 ? "start" : "end"}>{formatChartValue(value, digits, showPositiveSign, suffix)}</text>;
}
function VerticalBarValueLabel({ x, y, width, height, value, digits = 2, showPositiveSign = true, suffix = "" }: ChartLabelProps) {
  const numeric = Number(value ?? 0);
  const barX = coordinate(x);
  const barY = coordinate(y);
  const barWidth = coordinate(width);
  const barHeight = coordinate(height);
  const leftEdge = Math.min(barX, barX + barWidth);
  const rightEdge = Math.max(barX, barX + barWidth);
  const topEdge = Math.min(barY, barY + barHeight);
  const bottomEdge = Math.max(barY, barY + barHeight);
  return <text className="chart-value-label vertical-outside" x={(leftEdge + rightEdge) / 2} y={numeric >= 0 ? topEdge - 8 : bottomEdge + 15} textAnchor="middle">{formatChartValue(value, digits, showPositiveSign, suffix)}</text>;
}

function flexDateKey(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 8 ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` : value.slice(0, 10);
}

async function api(path: string, options?: RequestInit) {
  const response = await fetch(path, options);
  const result = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(String(result.error || "操作失败"));
  return result;
}

const tradingStateCache = new Map<string, { state: AppState; updatedAt: number }>();

function filterState(state: AppState, accountMode: AccountMode): AppState {
  const trades = state.trades.filter((trade) => trade.accountMode === accountMode);
  const tradeIds = new Set(trades.map((trade) => trade.id));
  const reviews = state.reviews.filter((review) => tradeIds.has(review.tradeId));
  const reviewIds = new Set(reviews.map((review) => review.id));
  const tickers = new Set(trades.map((trade) => trade.ticker));
  return {
    ...state,
    trades,
    orders: state.orders.filter((order) => order.accountMode === accountMode && tradeIds.has(order.tradeId)),
    executions: state.executions.filter((fill) => fill.accountMode === accountMode && tradeIds.has(fill.tradeId)),
    reviews,
    events: state.events.filter((event) => tradeIds.has(event.tradeId)),
    attachments: state.attachments.filter((item) => (item.tradeId ? tradeIds.has(item.tradeId) : false) || (item.reviewId ? reviewIds.has(item.reviewId) : false)),
    syncRuns: state.syncRuns.filter((run) => run.accountMode === accountMode),
    accountSnapshots: state.accountSnapshots.filter((snapshot) => snapshot.accountMode === accountMode),
    dailyAccountPerformance: state.dailyAccountPerformance.filter((row) => row.accountMode === accountMode),
    marketBars: state.marketBars.filter((bar) => tickers.has(bar.ticker)),
  };
}

export function TradingApp({ view, tradeId }: { view: View; tradeId?: string }) {
  const [route, setRoute] = useState<TradingRoute>(() => ({ view: view === "plans" ? "dashboard" : view, tradeId }));
  const activeView = route.view;
  const activeTradeId = route.tradeId;
  const initialCacheKey = `${activeView}:live:${activeTradeId || ""}`;
  const [state, setState] = useState<AppState | null>(() => tradingStateCache.get(initialCacheKey)?.state ?? null);
  const [loading, setLoading] = useState(() => !tradingStateCache.has(initialCacheKey));
  const [notice, setNotice] = useState<Notice>(null);
  const [locale, setLocale] = useState<Locale>("zh");
  const [mobileNav, setMobileNav] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [accountMode, setAccountMode] = useState<AccountMode>("live");
  const [ibkr, setIbkr] = useState<IntegrationStatus>({ configured: false });
  const [ai, setAi] = useState<IntegrationStatus>({ configured: false });

  const reload = useCallback(async ({ blocking = false, fresh = true }: { blocking?: boolean; fresh?: boolean } = {}) => {
    const cacheKey = `${activeView}:${accountMode}:${activeTradeId || ""}`;
    const cached = tradingStateCache.get(cacheKey);
    if (cached) {
      setState(cached.state);
      if (blocking) setLoading(false);
    } else if (blocking) setLoading(true);
    try {
      const params = new URLSearchParams({ view: activeView, accountMode });
      if (activeTradeId) params.set("tradeId", activeTradeId);
      const nextState = await api(`/api/state?${params.toString()}`, fresh ? { cache: "no-cache" } : undefined) as unknown as AppState;
      tradingStateCache.set(cacheKey, { state: nextState, updatedAt: Date.now() });
      setState(nextState);
    }
    catch (error) { setNotice({ type: "error", message: error instanceof Error ? error.message : "读取失败" }); }
    finally { if (blocking) setLoading(false); }
  }, [accountMode, activeView, activeTradeId]);
  const loadIntegrations = async () => {
    const [ibkrStatus, aiStatus] = await Promise.all([api("/api/sync/ibkr"), api("/api/ai/record")]);
    setIbkr(ibkrStatus as unknown as IntegrationStatus);
    setAi(aiStatus as unknown as IntegrationStatus);
    return { ibkrStatus: ibkrStatus as unknown as IntegrationStatus, aiStatus: aiStatus as unknown as IntegrationStatus };
  };
  useEffect(() => {
    // Initial data hydration is intentionally started once on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload({ blocking: true, fresh: false }); void loadIntegrations();
  }, [reload]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadIntegrations();
      if (ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode) void reload();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [accountMode, ibkr.gatewayAccountMode, ibkr.gatewayConnected, reload]);
  useEffect(() => {
    const savedMode = localStorage.getItem("trade-record-account-mode");
    // Browser-only preferences are restored after hydration so the server and
    // the first client render always agree on LIVE.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAccountMode(savedMode === "paper" ? "paper" : "live");
  }, []);
  useEffect(() => {
    const savedSidebar = localStorage.getItem("trade-record-sidebar-collapsed");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSidebarCollapsed(savedSidebar !== "false");
  }, []);
  useEffect(() => {
    const savedLocale = localStorage.getItem("trade-record-locale");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (savedLocale === "en" || savedLocale === "zh") setLocale(savedLocale);
    localStorage.removeItem("trade-record-theme");
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";
  }, [locale]);

  useEffect(() => {
    const restoreRoute = () => {
      const next = tradingRouteFromPath(window.location.pathname);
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
    const next = tradingRouteFromPath(destination.pathname);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    window.history.pushState({}, "", `${destination.pathname}${destination.search}${destination.hash}`);
    setRoute(next);
    setMobileNav(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  const mutate = async (action: string, data: unknown, message: string) => {
    try {
      const result = await api("/api/state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, data, accountMode, view: activeView, tradeId: activeTradeId }) });
      if (result.state) {
        const nextState = result.state as unknown as AppState;
        tradingStateCache.set(`${activeView}:${accountMode}:${activeTradeId || ""}`, { state: nextState, updatedAt: Date.now() });
        setState(nextState);
      }
      setNotice({ type: "success", message });
      return result;
    } catch (error) { setNotice({ type: "error", message: error instanceof Error ? error.message : "操作失败" }); throw error; }
  };
  const sync = async () => {
    setSyncing(true);
    const gatewaySelected = Boolean(ibkr.gatewayEnabled && ibkr.gatewaySelectedMode === accountMode);
    const flexConfigured = accountMode === "paper" ? Boolean(ibkr.paperConfigured) : Boolean(ibkr.liveConfigured ?? ibkr.configured);
    let gatewayMessage = "";
    let gatewayError: Error | null = null;
    if (gatewaySelected) {
      try {
        const { ibkrStatus } = await loadIntegrations();
        await reload();
        const connected = ibkrStatus.gatewayConnected && ibkrStatus.gatewayAccountMode === accountMode;
        if (connected) gatewayMessage = copy(locale, "IB Gateway 实时持仓已刷新", "IB Gateway real-time positions refreshed");
        else gatewayError = new Error(copy(locale, "实时同步已启用，但尚未收到本机 Gateway 心跳", "Real-time sync is enabled, but the local Gateway bridge has not checked in yet"));
      } catch (error) {
        gatewayError = error instanceof Error ? error : new Error(copy(locale, "Gateway 刷新失败", "Gateway refresh failed"));
      }
    }
    let accountMessage = "";
    let accountError: Error | null = null;
    let marketMessage = "";
    let marketError: Error | null = null;
    if (flexConfigured) {
      try {
        const result = await api("/api/sync/ibkr", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountMode }) });
        accountMessage = String(result.message || "IBKR 账户已同步");
      } catch (error) {
        accountError = error instanceof Error ? error : new Error("IBKR 同步失败");
      }
    }
    if (ibkr.marketDataConfigured) {
      try {
        const result = await api("/api/sync/market", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountMode }) });
        marketMessage = String(result.message || "持仓行情已更新");
      } catch (error) {
        marketError = error instanceof Error ? error : new Error("持仓行情更新失败");
      }
    }
    await reload();
    const messages = [gatewayMessage, accountMessage, marketMessage].filter(Boolean);
    const errors = [gatewayError?.message, accountError?.message, marketError ? `${copy(locale, "行情", "Market data")}：${marketError.message}` : ""].filter(Boolean);
    setNotice({ type: errors.length ? "error" : "success", message: [...messages, ...errors].join("；") });
    setSyncing(false);
  };

  const changeAccountMode = (next: AccountMode) => { setAccountMode(next); localStorage.setItem("trade-record-account-mode", next); setNotice(null); };
  const changeLocale = (next: Locale) => { setLocale(next); localStorage.setItem("trade-record-locale", next); };
  const toggleSidebar = () => setSidebarCollapsed((current) => { const next = !current; localStorage.setItem("trade-record-sidebar-collapsed", String(next)); return next; });
  const visibleState = state ? filterState(state, accountMode) : null;
  const accountCurrency = visibleState ? detectAccountCurrency(visibleState) : state?.settings.baseCurrency || "USD";
  const gatewaySelected = Boolean(ibkr.gatewayEnabled && ibkr.gatewaySelectedMode === accountMode);
  const flexConfigured = accountMode === "paper" ? Boolean(ibkr.paperConfigured) : Boolean(ibkr.liveConfigured ?? ibkr.configured);
  const configured = gatewaySelected || flexConfigured;
  const activeNav = nav.find(([key]) => key === activeView);
  const title = activeView === "trade" ? copy(locale, "交易详情", "Trade details") : activeNav ? copy(locale, activeNav[1], activeNav[2]) : copy(locale, "总览", "Overview");
  return <LocaleContext.Provider value={locale}><div className="app-shell" onClickCapture={handleInternalNavigation}>
    <aside className={`sidebar ${sidebarCollapsed ? "compact" : ""} ${mobileNav ? "open" : ""}`}>
      <div className="brand"><Link className="brand-mark brand-research-switch" href="/research" title={copy(locale, "切换到研究信息流", "Open Research Flow")} aria-label={copy(locale, "切换到研究信息流", "Open Research Flow")}><span className="brand-trade-layer" aria-hidden="true"><ChartNoAxesCombined size={19}/></span><span className="brand-research-layer" aria-hidden="true"><LibraryBig size={15}/></span></Link><Link className="brand-copy" href="/"><strong>Trade Record</strong><small>{copy(locale, "交易日志", "Trading journal")}</small></Link></div>
      <button className="sidebar-collapse desktop-only" onClick={toggleSidebar} aria-label={copy(locale, sidebarCollapsed ? "展开导航" : "收起导航", sidebarCollapsed ? "Expand navigation" : "Collapse navigation")} title={copy(locale, sidebarCollapsed ? "展开导航" : "收起导航", sidebarCollapsed ? "Expand navigation" : "Collapse navigation")}>{sidebarCollapsed ? <PanelLeftOpen size={16}/> : <PanelLeftClose size={16}/>}</button>
      <nav>{nav.map(([key, zh, en, Icon, href]) => { const label = copy(locale, zh, en); return <Link href={href} key={key} title={sidebarCollapsed ? label : undefined} className={activeView === key ? "active" : ""}><Icon size={18}/><span>{label}</span></Link>; })}</nav>
      <div className="sidebar-foot"><span className="status-dot"/>{copy(locale, "只读同步", "Read-only sync")}<small>{accountCurrency}</small></div>
    </aside>
    {mobileNav && <button className="nav-backdrop" onClick={() => setMobileNav(false)} aria-label="关闭导航"/>}
    <main className={`main ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${accountMode === "paper" ? "paper-mode" : ""}`}>
      {accountMode === "paper" && <div className="paper-account-banner" role="status"><span>{copy(locale, "这是模拟账户数据", "This is simulated account data")}</span></div>}
      <header className="topbar">
        <button className="icon-button mobile-only" onClick={() => setMobileNav(true)} aria-label="打开导航"><Menu size={20}/></button>
        <div><h1>{title}</h1></div>
        <div className="top-actions">
          {ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode && <span className="gateway-live-pill" title={`${copy(locale, "最近心跳", "Last heartbeat")} ${dateText(ibkr.gatewayLastSeenAt)}`}><span/>Gateway · {copy(locale, "只读", "read only")}</span>}
          <div className={`account-switch ${accountMode}`} role="group" aria-label={copy(locale, "账户模式", "Account mode")}>
            <button className={accountMode === "live" ? "active" : ""} onClick={() => changeAccountMode("live")}>LIVE</button>
            <button className={accountMode === "paper" ? "active" : ""} onClick={() => changeAccountMode("paper")}>PAPER</button>
          </div>
          <button className="locale-button" onClick={() => changeLocale(locale === "zh" ? "en" : "zh")} title={copy(locale, "切换至英文", "Switch to Chinese")}><Globe2 size={16}/>{locale === "zh" ? "EN" : "中"}</button>
          <button className="primary-button" onClick={() => void sync()} disabled={syncing || !configured}>{syncing ? <RefreshCcw className="spin" size={17}/> : <RefreshCcw size={17}/>} {gatewaySelected ? flexConfigured ? copy(locale, "同步实时 + 历史", "Sync live + history") : copy(locale, "刷新实时数据", "Refresh live data") : `${copy(locale, "同步", "Sync")} ${accountMode === "paper" ? "PAPER" : "LIVE"}`}</button>
        </div>
      </header>
      {notice && <div className={`notice ${notice.type}`}><span>{notice.message}</span><button onClick={() => setNotice(null)} aria-label="关闭提示"><X size={16}/></button></div>}
      {loading || !visibleState ? <Loading/> : <>
        {activeView === "dashboard" && <Dashboard state={visibleState} ibkr={{ ...ibkr, configured }} ai={ai} syncing={syncing} sync={sync} accountMode={accountMode}/>}
        {activeView === "performance" && <PerformanceDashboard state={visibleState} accountMode={accountMode}/>} 
        {activeView === "calendar" && <TradingCalendar state={visibleState} accountMode={accountMode}/>} 
        {activeView === "reviews" && <ReviewCenter state={visibleState} ai={ai} mutate={mutate} accountMode={accountMode}/>} 
        {activeView === "executions" && <Transactions state={visibleState} syncing={syncing} sync={sync} mutate={mutate}/>} 
        {activeView === "positions" && <Positions state={visibleState} mutate={mutate} ibkr={ibkr} accountMode={accountMode}/>}
        {activeView === "journal" && <RecordCenter state={visibleState} accountMode={accountMode}/>}
        {activeView === "data" && <DataSettings
          state={visibleState} allState={state!} ibkr={{ ...ibkr, configured }} ai={ai} mutate={mutate}
          accountMode={accountMode} locale={locale} onLocaleChange={changeLocale}
          onIntegrationsChanged={async (gateway) => {
            if (gateway) {
              setIbkr((current) => ({
                ...current,
                gatewayEnabled: gateway.enabled,
                gatewaySelectedMode: gateway.accountMode,
                gatewayConnected: gateway.enabled ? current.gatewayConnected : false,
              }));
            }
            await loadIntegrations();
          }}/>
        }
        {activeView === "trade" && <TradeDetail state={visibleState} tradeId={activeTradeId || ""} mutate={mutate}/>}
      </>}
    </main>
    <TradeAiChat configured={ai.configured} mutate={mutate} accountMode={accountMode}/>
  </div></LocaleContext.Provider>;
}

function Loading() { return <div className="loading-grid"><div/><div/><div/><div className="wide"/></div>; }

function analytics(state: AppState) {
  const accountCurrency = detectAccountCurrency(state);
  const marks = new Map(state.priceMarks.map((mark) => [mark.ticker, mark]));
  const positions = state.trades.map((trade) => {
    const fills = state.executions.filter((fill) => fill.tradeId === trade.id);
    const mark = marks.get(trade.ticker);
    const position = calculatePosition(fills, mark?.price);
    const fx = d(mark?.fxRate || trade.fxRate || 1);
    const costBasisHkd = d(position.averageCost).mul(d(position.quantity).abs()).mul(fx);
    const unrealizedHkd = d(position.unrealized).mul(fx);
    const realizedHkd = d(position.realized).mul(fx);
    return {
      trade, fills, mark, ...position,
      marketValueHkd: d(position.marketValue).mul(fx),
      costBasisHkd,
      unrealizedHkd,
      realizedHkd,
      totalPnlHkd: realizedHkd.plus(unrealizedHkd),
    };
  });
  const snapshot = state.accountSnapshots?.[0];
  const hasAccountData = state.trades.length > 0 || state.executions.length > 0;
  const calculatedCash = d(state.settings.initialCashHkd).plus(state.executions.reduce((sum, fill) => sum.plus(
    d(cashFlow(fill)).mul(accountCurrency === "USD" ? 1 : fill.fxRate),
  ), new Decimal(0)));
  const calculatedInvested = positions.reduce((sum, item) => sum.plus(item.marketValueHkd), new Decimal(0));
  const cash = snapshot ? d(snapshot.cash) : hasAccountData ? calculatedCash : new Decimal(0);
  const invested = snapshot ? d(snapshot.stock) : calculatedInvested;
  const realized = positions.reduce((sum, item) => sum.plus(item.realizedHkd), new Decimal(0));
  const unrealized = positions.reduce((sum, item) => sum.plus(item.unrealizedHkd), new Decimal(0));
  const coveredSlippage = state.executions.map((fill) => ({ fill, result: calculateSlippage(fill) })).filter((item) => item.result.total !== null);
  const adverseFills = coveredSlippage.filter((item) => d(item.result.total).gt(0));
  const improvedFills = coveredSlippage.filter((item) => d(item.result.total).lt(0));
  const cumulativeSlippageHkd = adverseFills.reduce((sum, item) => sum.plus(
    d(item.result.total).mul(accountCurrency === "USD" ? 1 : item.fill.fxRate),
  ), new Decimal(0));
  const cumulativeImprovementHkd = improvedFills.reduce((sum, item) => sum.plus(
    d(item.result.total).abs().mul(accountCurrency === "USD" ? 1 : item.fill.fxRate),
  ), new Decimal(0));
  return { positions, cash, invested, equity: snapshot ? d(snapshot.netLiquidation) : cash.plus(invested), realized, unrealized, snapshot, cumulativeSlippageHkd, cumulativeImprovementHkd, slippageCoverage: coveredSlippage.length, adverseFillCount: adverseFills.length };
}

function Dashboard({ state, ibkr, ai, syncing, sync, accountMode }: { state: AppState; ibkr: IntegrationStatus; ai: IntegrationStatus; syncing: boolean; sync: () => Promise<void>; accountMode: AccountMode }) {
  const locale = useLocale();
  const [chartPeriod, setChartPeriod] = useState<DashboardChartPeriod>("30D");
  const [chartAsOf] = useState(() => new Date());
  const a = analytics(state);
  const currency = detectAccountCurrency(state);
  const accountHint = a.snapshot ? `${a.snapshot.provider === "ibkr-live" ? "IB Gateway" : "IBKR Flex"} · ${a.snapshot.reportDate.slice(0, 4)}-${a.snapshot.reportDate.slice(4, 6)}-${a.snapshot.reportDate.slice(6, 8)}` : state.trades.length ? copy(locale, "本地估算", "Local estimate") : copy(locale, `等待首次 ${accountMode === "paper" ? "PAPER" : "LIVE"} 同步`, `Waiting for the first ${accountMode.toUpperCase()} sync`);
  const gatewaySelected = Boolean(ibkr.gatewayEnabled && ibkr.gatewaySelectedMode === accountMode);
  const flexConfigured = accountMode === "paper" ? Boolean(ibkr.paperConfigured) : Boolean(ibkr.liveConfigured);
  const recordedPositionValue = a.positions.reduce((sum, item) => sum.plus(item.marketValueHkd), new Decimal(0));
  const positionReconciliationDifference = a.invested.minus(recordedPositionValue);
  const positionReconciliationTolerance = Decimal.max(1, a.invested.abs().mul(0.005));
  const positionReconciled = !a.snapshot || positionReconciliationDifference.abs().lte(positionReconciliationTolerance);
  const unclassifiedAssetValue = Decimal.max(a.equity.minus(a.invested).minus(a.cash), 0);
  const allocations: Array<{ name: string; key: string; value: number }> = [
    { name: copy(locale, "持仓", "Positions"), key: "Positions", value: Decimal.max(a.invested, 0).toNumber() },
    { name: copy(locale, "现金", "Cash"), key: "Cash", value: Decimal.max(a.cash, 0).toNumber() },
    { name: copy(locale, "其他资产", "Other assets"), key: "Other", value: unclassifiedAssetValue.toNumber() },
  ].filter((item) => item.value > 0);
  const allocationTotal = allocations.reduce((sum, item) => sum.plus(item.value), new Decimal(0));
  const allDailyRows = prepareAccountPerformanceRows(
    state.dailyAccountPerformance,
    currency,
    state.executions,
    accountMode,
  );
  const rangeDailyRows = filterDashboardPeriod(allDailyRows, chartPeriod, (row) => row.reportDate, chartAsOf);
  const dailyNav = rangeDailyRows.map((row) => ({ date: flexDateKey(row.reportDate), label: flexDateKey(row.reportDate).slice(5), nav: Number(row.endingNav), pnl: Number(row.dailyPnl) }));
  const liveSnapshotInRange = a.snapshot?.provider === "ibkr-live" && a.snapshot.currency === currency
    && filterDashboardPeriod([a.snapshot], chartPeriod, (row) => row.reportDate, chartAsOf).length > 0;
  const navSeries = [...dailyNav];
  if (liveSnapshotInRange && a.snapshot) {
    const livePoint = { date: flexDateKey(a.snapshot.reportDate), label: flexDateKey(a.snapshot.reportDate).slice(5), nav: a.equity.toNumber(), pnl: 0 };
    const sameDate = navSeries.findIndex((row) => row.date === livePoint.date);
    if (sameDate >= 0) navSeries[sameDate] = livePoint;
    else navSeries.push(livePoint);
  } else if (!navSeries.length && !allDailyRows.length && a.snapshot) {
    navSeries.push({ date: flexDateKey(a.snapshot.reportDate), label: flexDateKey(a.snapshot.reportDate).slice(5), nav: a.equity.toNumber(), pnl: 0 });
  }
  const ibkrPerformance = summarizeIbkrAccountPerformance(rangeDailyRows, currency, a.snapshot);
  const selectedNavChange = dashboardNavChange(rangeDailyRows, currency, a.snapshot);
  const latestAccountChange = selectedNavChange === null ? null : d(selectedNavChange);
  const rangeExecutions = filterDashboardPeriod(state.executions, chartPeriod, (fill) => fill.executedAtUtc, chartAsOf);
  const rangePerformanceRecords = filterDashboardPeriod(buildPerformanceRecords(state.trades, state.executions), chartPeriod, (record) => record.closedAt, chartAsOf).filter((record) => !record.ambiguous);
  const strategyCurrencyKey = currency === "USD" ? "pnlUsd" : "pnlHkd";
  const rangePositionPerformance = filterDashboardPeriod(a.positions, chartPeriod, (item) => item.trade.closedAt || item.trade.openedAt || item.trade.createdAt, chartAsOf);
  const recordedStrategyPerformance = strategies.map((strategy) => ({
    name: strategyName(strategy, locale),
    pnl: rangePositionPerformance.filter((item) => item.trade.strategy === strategy).reduce((sum, item) => sum.plus(item.realizedHkd).plus(item.unrealizedHkd), new Decimal(0)).toDecimalPlaces(2).toNumber(),
  })).filter((row) => Math.abs(row.pnl) >= 0.005);
  // Use execution-derived values only when Flex does not provide authoritative
  // Change in NAV rows for the account currency.
  const commissionsInDisplayCurrency = rangeExecutions.reduce((sum, fill) => sum.plus(
    d(fill.commission).mul(currency === "USD" ? 1 : fill.fxRate),
  ), new Decimal(0));
  const rangeSlippage = rangeExecutions.map((fill) => ({ fill, result: calculateSlippage(fill) })).filter((item) => item.result.total !== null)
    .reduce((sum, item) => sum.plus(d(item.result.total).mul(currency === "USD" ? 1 : item.fill.fxRate)), new Decimal(0));
  const completedTradePnl = rangePerformanceRecords.reduce((sum, record) => sum.plus(record[strategyCurrencyKey]), new Decimal(0));
  const accountCommissions = ibkrPerformance ? d(ibkrPerformance.commissions) : commissionsInDisplayCurrency.neg();
  const ibkrPnlComponents = ibkrPerformance ? [
    { name: copy(locale, "已实现", "Realized"), value: d(ibkrPerformance.realized).toDecimalPlaces(2).toNumber() },
    { name: copy(locale, "未实现", "Unrealized"), value: d(ibkrPerformance.changeInUnrealized).toDecimalPlaces(2).toNumber() },
    { name: copy(locale, "佣金", "Commission"), value: accountCommissions.toDecimalPlaces(2).toNumber() },
    { name: copy(locale, "其他", "Other"), value: d(ibkrPerformance.fees).plus(ibkrPerformance.other).toDecimalPlaces(2).toNumber() },
  ] : [];
  const ibkrPnlComponentTotal = ibkrPnlComponents.reduce((sum, row) => sum.plus(row.value), new Decimal(0));
  const ibkrPnlResidual = ibkrPerformance ? d(ibkrPerformance.totalPnl).minus(ibkrPnlComponentTotal).toDecimalPlaces(2) : new Decimal(0);
  const pnlDrivers = ibkrPerformance ? [
    ...ibkrPnlComponents,
    ...(!ibkrPnlResidual.abs().lt(0.01) ? [{ name: copy(locale, "核对差额", "Reconciliation"), value: ibkrPnlResidual.toNumber() }] : []),
  ] : [
    { name: copy(locale, "完整交易", "Closed trades"), value: completedTradePnl.toDecimalPlaces(2).toNumber() },
    { name: copy(locale, "佣金", "Commission"), value: commissionsInDisplayCurrency.neg().toDecimalPlaces(2).toNumber() },
    { name: copy(locale, "成交滑点", "Slippage"), value: rangeSlippage.neg().toDecimalPlaces(2).toNumber() },
  ];
  const strategyReconciliation = ibkrPerformance
    ? reconcileStrategyPerformance(recordedStrategyPerformance, ibkrPerformance.totalPnl)
    : { rows: recordedStrategyPerformance, attributed: recordedStrategyPerformance.reduce((sum, row) => sum + row.pnl, 0), residual: 0 };
  const performance = strategyReconciliation.rows;
  const chartPeriodLabel = locale === "en" ? chartPeriod : dashboardChartPeriods.find((item) => item.value === chartPeriod)?.label || chartPeriod;
  const accountPerformancePeriod = ibkrPerformance
    ? `${flexDateKey(ibkrPerformance.fromDate)} → ${ibkrPerformance.usesLiveSnapshot && a.snapshot ? flexDateKey(a.snapshot.reportDate) : flexDateKey(ibkrPerformance.toDate)} · ${ibkrPerformance.reportDays} ${copy(locale, "个报告日", "report days")}${ibkrPerformance.usesLiveSnapshot ? " + Gateway" : ""}`
    : copy(locale, `${chartPeriodLabel}内暂无 IBKR 数据`, `No IBKR data in ${chartPeriodLabel}`);
  const pnlDriverDomain = paddedChartDomain(pnlDrivers.map((row) => row.value));
  const strategyDomain = paddedChartDomain(performance.map((row) => row.pnl));
  const recentExecutions = state.executions.slice(0, 6);
  return <div className="page-stack workspace-page dashboard-page">
    <section className="dashboard-command-bar">
      <div className="dashboard-command-title"><span>{accountMode.toUpperCase()}</span><div><b>{copy(locale, "账户数据", "Account data")}</b><small>{accountHint}</small></div></div>
      <div className="connection-row"><Badge ok={gatewaySelected ? Boolean(ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode) : ibkr.configured} text={gatewaySelected ? "Gateway" : "IBKR"}/><Badge ok={Boolean(ibkr.marketDataConfigured)} text="Massive"/><Badge ok={ai.configured} text="AI"/></div>
      <div className="dashboard-command-actions"><Link className="secondary-button" href="/data">{copy(locale, "设置", "Settings")}</Link><button className="primary-button" onClick={() => void sync()} disabled={syncing || !ibkr.configured}>{syncing ? <RefreshCcw className="spin" size={16}/> : <RefreshCcw size={16}/>} {syncing ? copy(locale, "同步中", "Syncing") : gatewaySelected ? flexConfigured ? copy(locale, "同步实时 + 历史", "Sync live + history") : copy(locale, "刷新实时数据", "Refresh live data") : copy(locale, "立即同步", "Sync now")}</button></div>
    </section>
    <div className="section-heading dashboard-heading"><div><h2>{copy(locale, "账户概览", "Portfolio overview")}</h2></div><div className="dashboard-range-controls"><div className="dashboard-range-switch" role="group" aria-label={copy(locale, "总览图表时间范围", "Dashboard range")}>{dashboardChartPeriods.map((item) => <button type="button" key={item.value} className={chartPeriod === item.value ? "active" : ""} onClick={() => setChartPeriod(item.value)}>{locale === "en" ? item.value : item.label}</button>)}</div></div></div>
    {a.snapshot && <section className={`dashboard-reconciliation-bar ${positionReconciled ? "ok" : "warning"}`}><ShieldCheck size={17}/><div><b>{copy(locale, positionReconciled ? "持仓已核对" : "持仓存在核对差额", positionReconciled ? "Positions reconciled" : "Position reconciliation difference")}</b><small>{copy(locale, `交易记录 ${money(recordedPositionValue, currency)} · IBKR 快照 ${money(a.invested, currency)}`, `Trade records ${money(recordedPositionValue, currency)} · IBKR snapshot ${money(a.invested, currency)}`)}</small></div><strong className={positionReconciled ? "" : positionReconciliationDifference.lt(0) ? "loss" : "warning-text"}>{positionReconciliationDifference.gte(0) ? "+" : ""}{money(positionReconciliationDifference, currency)}</strong></section>}
    <section className="dashboard-finance-canvas">
    <section className="dashboard-visual-grid dashboard-primary-row">
      <Panel title={copy(locale, "账户净值", "Net liquidation value")} subtitle={`IBKR · ${currency}`} className="nav-chart-panel">
        <div className="dashboard-inline-stats"><div><span>{copy(locale, "净值", "Equity")}</span><b>{money(a.equity, currency)}</b></div><div><span>{copy(locale, "现金", "Cash")}</span><b>{money(a.cash, currency)}</b></div><div><span>{copy(locale, "持仓", "Positions")}</span><b>{money(a.invested, currency)}</b></div><div><span>{copy(locale, "区间净值变化", "Period NAV change")}</span><b className={latestAccountChange?.lt(0) ? "loss" : "profit"}>{latestAccountChange ? `${latestAccountChange.gte(0) ? "+" : ""}${money(latestAccountChange, currency)}` : "—"}</b></div></div>
        {navSeries.length ? <ResponsiveContainer width="100%" height={202}><AreaChart data={navSeries} margin={{ top: 12, right: 10, left: 0, bottom: 0 }}><defs><linearGradient id="dashboardNavFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#16815f" stopOpacity={0.3}/><stop offset="100%" stopColor="#16815f" stopOpacity={0.015}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" interval={navSeries.length <= 12 ? 0 : "preserveStartEnd"} minTickGap={24} tickMargin={6}/><YAxis width={62} domain={["auto", "auto"]} tickFormatter={(value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}/><Tooltip labelFormatter={(_, payload) => payload?.[0]?.payload?.date || ""} formatter={(value) => [money(String(value), currency), copy(locale, "账户净值", "Equity")]}/><Area type="monotone" dataKey="nav" stroke="#16815f" strokeWidth={2.2} fill="url(#dashboardNavFill)" dot={{ r: navSeries.length === 1 ? 4 : 2.5 }} activeDot={{ r: 4 }}/></AreaChart></ResponsiveContainer> : <div className="compact-chart-empty"><ChartNoAxesCombined/><span>{allDailyRows.length ? copy(locale, `${chartPeriodLabel}范围内没有净值数据`, `No equity data in ${chartPeriodLabel}`) : copy(locale, "同步后生成净值曲线", "Sync to build the equity curve")}</span></div>}
      </Panel>
      <Panel title={copy(locale, "资产构成", "Asset composition")} subtitle={copy(locale, a.snapshot ? "IBKR 当前快照 · 图示合计 100%" : "本地估算 · 图示合计 100%", a.snapshot ? "Current IBKR snapshot · chart totals 100%" : "Local estimate · chart totals 100%")} className="allocation-chart-panel">
        {allocations.length ? <div className="allocation-visual"><div className="allocation-donut"><ResponsiveContainer width="100%" height={178}><PieChart><Pie data={allocations} dataKey="value" innerRadius={49} outerRadius={72} paddingAngle={2} stroke="none">{allocations.map((item) => <Cell key={item.key} fill={colors[item.key]}/>)}</Pie><Tooltip formatter={(value) => money(String(value), currency)}/></PieChart></ResponsiveContainer><div><b>{money(allocationTotal, currency)}</b><span>{copy(locale, "图示资产", "Charted assets")}</span></div></div><div className="allocation-legend">{allocations.map((item) => <div key={item.key}><span style={{ background: colors[item.key] }}/><b>{item.name}</b><small>{allocationTotal.isZero() ? "—" : `${d(item.value).div(allocationTotal).mul(100).toDecimalPlaces(1)}%`}</small></div>)}</div></div> : <div className="compact-chart-empty"><WalletCards/><span>{copy(locale, "等待账户数据", "Waiting for account data")}</span></div>}
      </Panel>
    </section>
    <section className="dashboard-visual-grid dashboard-secondary-row">
      <MarketPriceChart state={state} period={chartPeriod} asOf={chartAsOf} gatewayConnected={Boolean(ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode)}/>
      <Panel title={copy(locale, ibkrPerformance ? "盈亏构成" : "交易记录指标", ibkrPerformance ? "P&L composition" : "Trade-record metrics")} subtitle={ibkrPerformance ? `IBKR · ${accountPerformancePeriod}` : copy(locale, "指标口径不同，不应相加", "Different bases; do not add together")} className="pnl-driver-panel">
        <ResponsiveContainer width="100%" height={202}><BarChart data={pnlDrivers} layout="vertical" margin={{ top: 6, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={pnlDriverDomain} tickFormatter={(value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}/><YAxis dataKey="name" type="category" width={62}/><ReferenceLine x={0} stroke="#73867b"/><Tooltip formatter={(value) => [money(String(value), currency), currency]}/><Bar dataKey="value" radius={[0,5,5,0]} barSize={22}>{pnlDrivers.map((row) => <Cell key={row.name} fill={row.value >= 0 ? "#2f9f76" : "#df6672"}/>) }<LabelList dataKey="value" content={<HorizontalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer>
        <div className="execution-quality-strip">{ibkrPerformance ? <><span><b>{money(ibkrPerformance.totalPnl, currency)}</b> {copy(locale, "总盈亏", "Net P&L")}</span><span><b>{money(accountCommissions, currency)}</b> {copy(locale, "佣金", "Commission")}</span><span><b>{ibkrPerformance.reportDays}</b> {copy(locale, "报告日", "days")}</span></> : <><span><b>{state.executions.length}</b> {copy(locale, "笔成交", "fills")}</span><span><b>{a.slippageCoverage}</b> VWAP</span><span><b>{a.adverseFillCount}</b> {copy(locale, "笔滑点", "slipped")}</span><span><b>{money(a.cumulativeImprovementHkd, currency)}</b> {copy(locale, "价格改善", "improvement")}</span></>}</div>
      </Panel>
    </section>
    <section className="dashboard-visual-grid dashboard-lower-row">
      <Panel title={copy(locale, "策略表现", "Strategy performance")} subtitle={`${chartPeriodLabel} · ${currency}`} className="strategy-chart-panel">{performance.length ? <ResponsiveContainer width="100%" height={184}><BarChart data={performance} layout="vertical" margin={{ top: 4, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={strategyDomain} tickFormatter={(value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 })}/><YAxis dataKey="name" type="category" width={112}/><ReferenceLine x={0} stroke="#73867b"/><Tooltip formatter={(value) => [money(String(value), currency), copy(locale, "策略盈亏", "Strategy P&L")]}/><Bar dataKey="pnl" radius={[0,5,5,0]} barSize={20}>{performance.map((row) => <Cell key={row.name} fill={row.pnl >= 0 ? "#16815f" : "#df6672"}/>) }<LabelList dataKey="pnl" content={<HorizontalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer> : <div className="compact-chart-empty strategy-empty"><ChartNoAxesCombined/><span>{copy(locale, "没有策略数据", "No strategy data")}</span></div>}{ibkrPerformance && !new Decimal(strategyReconciliation.residual).abs().lt(0.01) && <div className="strategy-reconciliation"><span>{copy(locale, "未归因", "Unattributed")}</span><b className={strategyReconciliation.residual < 0 ? "loss" : "profit"}>{money(strategyReconciliation.residual, currency)}</b></div>}</Panel>
      <Panel title={copy(locale, "最近成交", "Recent fills")} subtitle={`${recentExecutions.length}`} className="recent-executions-panel"><div className="dashboard-recent-list">{recentExecutions.map((fill) => <Link href={`/trades/${fill.tradeId}`} key={fill.id}><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span><div><b>{fill.ticker}</b><small>{dateText(fill.executedAtUtc)} · {fill.exchange || "IBKR"}</small></div><strong>{number(fill.quantity, 4)} @ {money(fill.fillPrice, "USD", 4)}</strong><ChevronRight size={14}/></Link>)}{!recentExecutions.length && <div className="compact-chart-empty"><Activity/><span>{copy(locale, "暂无成交", "No fills yet")}</span></div>}</div></Panel>
    </section>
    </section>
  </div>;
}

function PerformanceDashboard({ state, accountMode }: { state: AppState; accountMode: AccountMode }) {
  const locale = useLocale();
  const [asOf] = useState(() => new Date());
  const accountCurrency = detectAccountCurrency(state);
  const realRecords = useMemo(() => buildPerformanceRecords(state.trades, state.executions), [state.trades, state.executions]);
  const eligibleRealCount = realRecords.filter((record) => !record.ambiguous).length;
  const [period, setPeriod] = useState<PerformancePeriod>("ALL");
  const [strategyFilter, setStrategyFilter] = useState<"All" | Strategy>("All");
  const [tickerFilter, setTickerFilter] = useState("All");
  const [currency, setCurrency] = useState<"USD" | "HKD">(() => supportedPerformanceCurrency(detectAccountCurrency(state)));
  const displayCurrency = currency === "USD" ? "USD" : accountCurrency;
  const tickers = [...new Set(realRecords.map((record) => record.ticker))].sort();
  const activeTicker = tickerFilter === "All" || tickers.includes(tickerFilter) ? tickerFilter : "All";
  const filteredRecords = filterPerformancePeriod(realRecords, period, asOf).filter((record) => !record.ambiguous && (strategyFilter === "All" || record.strategy === strategyFilter) && (activeTicker === "All" || record.ticker === activeTicker));
  const summary = summarizePerformance(filteredRecords);
  const currencyKey = currency === "USD" ? "pnlUsd" : "pnlHkd";
  const netPnl = currency === "USD" ? summary.netPnlUsd : summary.netPnlHkd;
  const expectancy = currency === "USD" ? summary.expectancyUsd : summary.expectancyHkd;
  const maxDrawdown = currency === "USD" ? summary.maxDrawdownUsd : summary.maxDrawdownHkd;
  const averageWinner = currency === "USD" ? summary.averageWinnerUsd : summary.averageWinnerHkd;
  const averageLoser = currency === "USD" ? summary.averageLoserUsd : summary.averageLoserHkd;
  const winRate = summary.winRate === null ? "—" : `${number(d(summary.winRate).mul(100), 1)}%`;
  const selectedProfitFactor = currency === "USD" ? summary.profitFactorUsd : summary.profitFactorHkd;
  const selectedProfitFactorInfinite = currency === "USD" ? summary.profitFactorInfiniteUsd : summary.profitFactorInfiniteHkd;
  const selectedPayoffRatio = currency === "USD" ? summary.payoffRatioUsd : summary.payoffRatioHkd;
  const profitFactor = summary.tradeCount === 0 ? "—" : selectedProfitFactorInfinite ? "∞" : number(selectedProfitFactor, 2);
  const payoff = selectedPayoffRatio === null ? "—" : `${number(selectedPayoffRatio, 2)}x`;
  const averageReturn = summary.averageReturnPercent === null ? "—" : `${d(summary.averageReturnPercent).gte(0) ? "+" : ""}${number(summary.averageReturnPercent, 2)}%`;
  const equityData = summary.equityCurve.map((row) => ({ ...row, value: currency === "USD" ? row.cumulativeUsd : row.cumulativeHkd }));
  const monthlyData = summary.monthly.map((row) => ({ ...row, label: monthText(row.month), value: currency === "USD" ? row.pnlUsd : row.pnlHkd }));
  const strategyData = summary.byStrategy.map((row) => ({ ...row, label: strategyName(row.strategy, locale), value: currency === "USD" ? row.pnlUsd : row.pnlHkd }));
  const monthlyDomain = paddedChartDomain(monthlyData.map((row) => row.value));
  const strategyDomain = paddedChartDomain(strategyData.map((row) => row.value));
  const bestTrade = filteredRecords.length ? filteredRecords.reduce((best, record) => d(record[currencyKey]).gt(best[currencyKey]) ? record : best) : null;
  const worstTrade = filteredRecords.length ? filteredRecords.reduce((worst, record) => d(record[currencyKey]).lt(worst[currencyKey]) ? record : worst) : null;
  const periodOptions: Array<[PerformancePeriod, string, string]> = [["30D", "30天", "30D"], ["90D", "90天", "90D"], ["YTD", "今年", "YTD"], ["ALL", "全部", "All"]];
  const resetFilters = () => { setPeriod("ALL"); setStrategyFilter("All"); setTickerFilter("All"); };
  const reviewInsights = summarizeReviewInsights(filteredRecords, state.reviews);
  const topMistake = reviewInsights.mistakeRanking[0];

  return <div className="page-stack workspace-page performance-dashboard">
    <section className="performance-filters"><div className="period-switch" role="group" aria-label={copy(locale, "绩效时间范围", "Performance range")}>{periodOptions.map(([value, zh, en]) => <button key={value} className={period === value ? "active" : ""} onClick={() => setPeriod(value)}>{copy(locale, zh, en)}</button>)}</div><label>{copy(locale, "策略", "Strategy")}<select value={strategyFilter} onChange={(event) => setStrategyFilter(event.target.value as "All" | Strategy)}><option value="All">{copy(locale, "全部策略", "All strategies")}</option>{strategies.map((strategy) => <option value={strategy} key={strategy}>{strategyName(strategy, locale)}</option>)}</select></label><label>{copy(locale, "标的", "Ticker")}<select value={activeTicker} onChange={(event) => setTickerFilter(event.target.value)}><option value="All">{copy(locale, "全部标的", "All tickers")}</option>{tickers.map((ticker) => <option value={ticker} key={ticker}>{ticker}</option>)}</select></label><div className="currency-switch" role="group" aria-label={copy(locale, "绩效显示币种", "Display currency")}><button className={currency === "USD" ? "active" : ""} onClick={() => setCurrency("USD")}>USD</button>{accountCurrency !== "USD" && <button className={currency === "HKD" ? "active" : ""} onClick={() => setCurrency("HKD")}>{accountCurrency}</button>}</div><span className="filter-result-count">{accountMode.toUpperCase()} · {eligibleRealCount}</span></section>
    {summary.tradeCount === 0 ? <section className="empty-state panel performance-empty"><ChartNoAxesCombined size={34}/><b>{copy(locale, "当前筛选没有完整交易", "No closed trades match these filters")}</b>{(period !== "ALL" || strategyFilter !== "All" || tickerFilter !== "All") && <button className="primary-button" onClick={resetFilters}>{copy(locale, "清除筛选", "Clear filters")}</button>}</section> : <>
      <section className="metric-grid performance-metrics"><Metric label={copy(locale, "净盈亏", "Net P&L")} value={money(netPnl, displayCurrency)} hint={`${summary.tradeCount} ${copy(locale, "笔", "trades")}`} tone={d(netPnl).gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "胜率", "Win rate")} value={winRate} hint={`${summary.wins}W / ${summary.losses}L`} tone={d(summary.winRate || 0).gte(0.5) ? "positive" : "neutral"}/><Metric label="Profit Factor" value={profitFactor} hint="Gross profit / loss" tone={selectedProfitFactorInfinite || d(selectedProfitFactor || 0).gte(1) ? "positive" : "negative"}/><Metric label={copy(locale, "每笔期望", "Expectancy")} value={money(expectancy, displayCurrency)} hint={copy(locale, "每笔完整交易", "Per closed trade")} tone={d(expectancy).gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "最大回撤", "Max drawdown")} value={money(maxDrawdown, displayCurrency)} hint={copy(locale, "已实现曲线", "Realized curve")} tone={d(maxDrawdown).gt(0) ? "negative" : "neutral"}/><Metric label={copy(locale, "盈亏比", "Payoff ratio")} value={payoff} hint={copy(locale, "平均盈利 / 亏损", "Avg win / loss")} tone={d(selectedPayoffRatio || 0).gte(1) ? "positive" : "neutral"}/><Metric label={copy(locale, "平均回报", "Average return")} value={averageReturn} hint={copy(locale, "按交易名义金额", "On entry notional")} tone={d(summary.averageReturnPercent || 0).gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "完整交易", "Closed trades")} value={String(summary.tradeCount)} hint={`${summary.wins + summary.losses} ${copy(locale, "笔有结果", "directional")}`}/></section>
      <section className="performance-chart-grid"><Panel title={copy(locale, "累计盈亏", "Cumulative P&L")} subtitle={displayCurrency}><ResponsiveContainer width="100%" height={286}><AreaChart data={equityData} margin={{ top: 12, right: 10, left: 0, bottom: 0 }}><defs><linearGradient id="performanceEquityFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#16815f" stopOpacity={0.25}/><stop offset="100%" stopColor="#16815f" stopOpacity={0.02}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="date" tickFormatter={shortDate} minTickGap={30}/><YAxis width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip labelFormatter={(value) => dateText(String(value))} formatter={(value) => [money(String(value), displayCurrency), copy(locale, "累计净盈亏", "Cumulative P&L")]}/><Area type="monotone" dataKey="value" stroke="#16815f" strokeWidth={2} fill="url(#performanceEquityFill)" dot={{ r: 3 }} activeDot={{ r: 5 }}/></AreaChart></ResponsiveContainer></Panel><Panel title={copy(locale, "月度盈亏", "Monthly P&L")} subtitle={copy(locale, "按平仓月份", "By close month")}><ResponsiveContainer width="100%" height={286}><BarChart data={monthlyData} margin={{ top: 30, right: 12, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label"/><YAxis domain={monthlyDomain} width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), displayCurrency), copy(locale, "月度净盈亏", "Monthly P&L")]}/><Bar dataKey="value" barSize={30} radius={[5,5,0,0]}>{monthlyData.map((row) => <Cell key={row.month} fill={row.value >= 0 ? "#12a36d" : "#e25563"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel></section>
      <section className="performance-lower-grid"><Panel title={copy(locale, "策略归因", "Strategy attribution")} subtitle={displayCurrency}><ResponsiveContainer width="100%" height={250}><BarChart data={strategyData} margin={{ top: 30, right: 12, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label"/><YAxis domain={strategyDomain} width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), displayCurrency), copy(locale, "策略净盈亏", "Strategy P&L")]}/><Bar dataKey="value" barSize={30} radius={[5,5,0,0]}>{strategyData.map((row) => <Cell key={row.strategy} fill={row.value >= 0 ? colors[row.strategy] : "#e25563"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel><Panel title={copy(locale, "绩效质量", "Performance quality")}><div className="performance-quality"><div><span>{copy(locale, "平均盈利", "Average win")}</span><b className="profit">{money(averageWinner, displayCurrency)}</b><small>{summary.wins}</small></div><div><span>{copy(locale, "平均亏损", "Average loss")}</span><b className="loss">-{money(averageLoser, displayCurrency)}</b><small>{summary.losses}</small></div><div><span>{copy(locale, "平均持仓", "Average hold")}</span><b>{durationText(summary.averageHoldingMs)}</b></div><div><span>{copy(locale, "累计佣金", "Commission")}</span><b>{money(summary.commissionsUsd, "USD", 4)}</b></div><div><span>{copy(locale, "最佳交易", "Best trade")}</span><b className="profit">{bestTrade ? `${bestTrade.ticker} · ${money(bestTrade[currencyKey], displayCurrency)}` : "—"}</b><small>{bestTrade ? shortDate(bestTrade.closedAt) : ""}</small></div><div><span>{copy(locale, "最差交易", "Worst trade")}</span><b className="loss">{worstTrade ? `${worstTrade.ticker} · ${money(worstTrade[currencyKey], displayCurrency)}` : "—"}</b><small>{worstTrade ? shortDate(worstTrade.closedAt) : ""}</small></div></div></Panel></section>
      <Panel title={copy(locale, "复盘反馈", "Review feedback")} collapsible={false} className="major-surface"><div className="behavior-feedback-grid"><div><span>{copy(locale, "复盘覆盖", "Coverage")}</span><b>{number(reviewInsights.completionRate * 100, 0)}%</b><small>{reviewInsights.reviewedCount} / {filteredRecords.length}</small></div><div><span>{copy(locale, "按计划执行", "Plan adherence")}</span><b>{reviewInsights.reviewedCount ? `${number(reviewInsights.planAdherenceRate * 100, 0)}%` : "—"}</b></div><div><span>{copy(locale, "违规亏损", "Violation losses")}</span><b className={reviewInsights.violationLossCount ? "loss" : "profit"}>{reviewInsights.violationLossCount}</b><small>{copy(locale, "正常亏损", "Normal losses")} {reviewInsights.normalLossCount}</small></div><div><span>{copy(locale, "重复最多", "Top pattern")}</span><b>{topMistake?.tag || "—"}</b><small>{topMistake ? `${topMistake.count}×` : "—"}</small></div><Link href="/reviews">{reviewInsights.pendingCount ? copy(locale, `复盘 ${reviewInsights.pendingCount} 笔`, `Review ${reviewInsights.pendingCount}`) : copy(locale, "查看复盘", "Open reviews")}<ChevronRight size={15}/></Link></div></Panel>
      <Panel title={copy(locale, "完整交易明细", "Closed trades")} subtitle={`${summary.tradeCount}`} collapsible={false} className="major-surface"><PerformanceTradeTable rows={filteredRecords} currency={currency} displayCurrency={displayCurrency}/></Panel>
    </>}
    {realRecords.some((record) => record.ambiguous) && <div className="lifecycle-alert"><Scissors size={19}/><span><b>{copy(locale, `${realRecords.filter((record) => record.ambiguous).length} 笔反手交易未纳入绩效`, `${realRecords.filter((record) => record.ambiguous).length} reversal trades excluded`)}</b></span></div>}
  </div>;
}

function PerformanceTradeTable({ rows, currency, displayCurrency }: { rows: PerformanceRecord[]; currency: "USD" | "HKD"; displayCurrency: string }) {
  const locale = useLocale();
  const currencyKey = currency === "USD" ? "pnlUsd" : "pnlHkd";
  const sorted = [...rows].sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  return <div className="table-wrap performance-table"><table><thead><tr><th>{copy(locale, "完整交易", "Trade")}</th><th>{copy(locale, "策略", "Strategy")}</th><th>{copy(locale, "方向", "Side")}</th><th>{copy(locale, "开仓 → 平仓", "Opened → closed")}</th><th>{copy(locale, "持仓", "Held")}</th><th>Fills</th><th>{copy(locale, "开仓金额", "Entry notional")}</th><th>{copy(locale, "净盈亏", "Net P&L")}</th><th>{copy(locale, "交易回报", "Return")}</th></tr></thead><tbody>{sorted.map((record) => <tr key={record.id}><td><Link className="ticker-link" href={`/trades/${record.id}`}>{record.ticker}</Link><small>{record.id}</small></td><td><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyName(record.strategy, locale)}</span></td><td>{record.direction === "Long" ? copy(locale, "做多", "Long") : copy(locale, "做空", "Short")}</td><td>{shortDate(record.openedAt)} → {shortDate(record.closedAt)}</td><td>{durationText(record.holdingMs)}</td><td>{record.fillCount}</td><td className="mono">{money(record.entryNotionalUsd, "USD")}</td><td className={d(record[currencyKey]).gte(0) ? "profit mono" : "loss mono"}>{d(record[currencyKey]).gte(0) ? "+" : ""}{money(record[currencyKey], displayCurrency)}</td><td className={d(record.returnPercent || 0).gte(0) ? "profit mono" : "loss mono"}>{record.returnPercent === null ? "—" : `${d(record.returnPercent).gte(0) ? "+" : ""}${number(record.returnPercent, 2)}%`}</td></tr>)}</tbody></table></div>;
}

function TradingCalendar({ state, accountMode }: { state: AppState; accountMode: AccountMode }) {
  const locale = useLocale();
  const [asOf] = useState(() => new Date());
  const detectedCurrency = detectAccountCurrency(state);
  const realRecords = useMemo(() => buildPerformanceRecords(state.trades, state.executions).filter((record) => !record.ambiguous), [state.trades, state.executions]);
  const realDailyRows = useMemo(() => prepareAccountPerformanceRows(state.dailyAccountPerformance, detectedCurrency, state.executions, accountMode), [state.dailyAccountPerformance, state.executions, detectedCurrency, accountMode]);
  const [basis, setBasis] = useState<"account" | "trades">("account");
  const [currency, setCurrency] = useState<"USD" | "HKD">(() => supportedPerformanceCurrency(detectAccountCurrency(state)));
  const [chartRange, setChartRange] = useState<"1W" | "1M" | "1Y">("1M");
  const today = dateKeyInTimeZone(asOf);
  const newestMonth = (dates: string[]) => [...dates].sort().at(-1)?.slice(0, 7) || today.slice(0, 7);
  const realAccountMonth = newestMonth(realDailyRows.map((row) => flexDateKey(row.reportDate)));
  const realTradeMonth = newestMonth(realRecords.map((record) => dateKeyInTimeZone(record.closedAt)));
  const latestMonthFor = (nextBasis: "account" | "trades") => nextBasis === "account" ? realAccountMonth : realTradeMonth;
  const [month, setMonth] = useState(realAccountMonth);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const accountCurrency = detectedCurrency;
  const tradeDays = groupTradingDays(realRecords, state.reviews);
  const accountDays: TradingDay[] = realDailyRows.map((row) => ({ date: flexDateKey(row.reportDate), tradeIds: [], tickers: [], tradeCount: 1, pnlUsd: row.dailyPnl, pnlHkd: row.dailyPnl, reviewedCount: 0, violationCount: 0 })).sort((a, b) => a.date.localeCompare(b.date));
  const allDays = basis === "account" ? accountDays : tradeDays;
  const monthDays = allDays.filter((day) => day.date.startsWith(month));
  const dayMap = new Map(monthDays.map((day) => [day.date, day]));
  const accountRowMap = new Map(realDailyRows.map((row) => [flexDateKey(row.reportDate), row]));
  const grid = buildMonthGrid(month);
  const currencyKey: "pnlUsd" | "pnlHkd" = basis === "account" || currency === "HKD" ? "pnlHkd" : "pnlUsd";
  const displayCurrency = basis === "account" || currency === "HKD" ? accountCurrency : "USD";
  const summary = summarizeTradingDays(monthDays, currencyKey);
  const activeDay = (selectedDate && dayMap.get(selectedDate)) || monthDays.at(-1) || null;
  const activeAccountRow = activeDay ? accountRowMap.get(activeDay.date) : null;
  const recordMap = new Map(realRecords.map((record) => [record.id, record]));
  const reviewMap = new Map(state.reviews.map((review) => [review.tradeId, review]));
  const orderedDays = [...allDays].sort((left, right) => left.date.localeCompare(right.date));
  const chartEnd = orderedDays.at(-1)?.date || today;
  const chartWindowDays = chartRange === "1W" ? 7 : chartRange === "1M" ? 30 : 365;
  const chartCutoff = new Date(`${chartEnd}T00:00:00Z`);
  chartCutoff.setUTCDate(chartCutoff.getUTCDate() - chartWindowDays + 1);
  const chartCutoffKey = chartCutoff.toISOString().slice(0, 10);
  const pnlRangeChart = orderedDays.filter((day) => day.date >= chartCutoffKey && day.date <= chartEnd).map((day) => ({ ...day, label: day.date.slice(5), value: Number(day[currencyKey]) }));
  const pnlRangeDomain = paddedChartDomain(pnlRangeChart.map((row) => row.value));
  const pnlRangeTickInterval = Math.max(0, Math.ceil(pnlRangeChart.length / 11) - 1);
  const shiftMonth = (offset: number) => {
    const [year, monthNumber] = month.split("-").map(Number);
    const next = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
    setMonth(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`); setSelectedDate(null);
  };
  const switchBasis = (nextBasis: "account" | "trades") => {
    setBasis(nextBasis); setMonth(latestMonthFor(nextBasis)); setSelectedDate(null);
  };
  const latestSourceMonth = latestMonthFor(basis);
  const profitableRate = summary.tradingDays ? new Decimal(summary.greenDays).div(summary.tradingDays).mul(100) : null;
  const selectedNet = currencyKey === "pnlHkd" ? summary.netHkd : summary.netUsd;

  return <div className="page-stack workspace-page trading-calendar">
    <section className="calendar-mode-bar"><div className="data-mode-switch calendar-basis-switch" role="group" aria-label={copy(locale, "交易日历统计口径", "Calendar basis")}><button className={basis === "account" ? "active" : ""} onClick={() => switchBasis("account")}>{copy(locale, "每日账户盈亏", "Daily account P&L")}</button><button className={basis === "trades" ? "active" : ""} onClick={() => switchBasis("trades")}>{copy(locale, "平仓交易", "Closed trades")}</button></div><span>{accountMode.toUpperCase()} · {basis === "account" ? realDailyRows.length : realRecords.length}</span></section>
    <section className="calendar-toolbar"><div className="month-navigation"><button onClick={() => shiftMonth(-1)} aria-label={copy(locale, "上个月", "Previous month")}><ChevronLeft size={17}/></button><b>{monthLabel(month)}</b><button onClick={() => shiftMonth(1)} aria-label={copy(locale, "下个月", "Next month")}><ChevronRight size={17}/></button><button className="latest-month" disabled={month === latestSourceMonth} onClick={() => { setMonth(latestSourceMonth); setSelectedDate(null); }}>{copy(locale, "最近", "Latest")}</button></div>{basis === "account" ? <span className="calendar-base-currency">IBKR · {accountCurrency}</span> : <div className="currency-switch" role="group" aria-label={copy(locale, "日历显示币种", "Display currency")}><button className={currency === "USD" ? "active" : ""} onClick={() => setCurrency("USD")}>USD</button>{accountCurrency !== "USD" && <button className={currency === "HKD" ? "active" : ""} onClick={() => setCurrency("HKD")}>{accountCurrency}</button>}</div>}</section>
    <section className="metric-grid calendar-metrics"><Metric label={copy(locale, "月度净盈亏", "Monthly P&L")} value={money(selectedNet, displayCurrency)} hint={`${summary.tradingDays} ${copy(locale, "个交易日", "days")}`} tone={d(selectedNet).gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "盈利日比例", "Green days")} value={profitableRate === null ? "—" : `${number(profitableRate, 0)}%`} hint={`${summary.greenDays} / ${summary.redDays}`} tone={profitableRate?.gte(50) ? "positive" : "neutral"}/><Metric label={copy(locale, "最佳日", "Best day")} value={summary.bestDay ? money(summary.bestDay[currencyKey], displayCurrency) : "—"} hint={summary.bestDay?.date || "—"} tone="positive"/><Metric label={copy(locale, "最长连亏", "Longest loss streak")} value={`${summary.maxLossStreak}d`} hint={`${copy(locale, "最长连赢", "Win streak")} ${summary.maxWinStreak}d`} tone={summary.maxLossStreak >= 3 ? "negative" : "neutral"}/></section>
    <Panel title={basis === "account" ? copy(locale, "每日账户盈亏", "Daily account P&L") : copy(locale, "平仓交易日历", "Closed-trade calendar")} subtitle={`${monthLabel(month)} · ${accountCurrency}`}><div className="calendar-scroll"><div className="calendar-weekdays">{(locale === "en" ? ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"] : ["周一","周二","周三","周四","周五","周六","周日"]).map((label) => <span key={label}>{label}</span>)}</div><div className="calendar-grid">{grid.map((cell, index) => {
      if (!cell.date || cell.day === null) return <div className="calendar-cell empty" key={`empty-${index}`}/>;
      const day = dayMap.get(cell.date); const value = day ? d(day[currencyKey]) : null; const active = activeDay?.date === cell.date; const accountRow = day ? accountRowMap.get(day.date) : null;
      return <button key={cell.date} className={`calendar-cell ${cell.weekend ? "weekend" : ""} ${day ? "traded" : ""} ${value?.gt(0) ? "positive" : value?.lt(0) ? "negative" : ""} ${active ? "active" : ""}`} onClick={() => day && setSelectedDate(cell.date)} disabled={!day}><span className={cell.date === today ? "today" : ""}>{cell.day}</span>{day && <><strong>{value!.gte(0) ? "+" : ""}{money(value, displayCurrency)}</strong><small>{basis === "account" && accountRow ? `${copy(locale, "净值", "NAV")} ${money(accountRow.endingNav, accountCurrency, 0)}` : `${day.tradeCount} ${copy(locale, "笔", "trades")} · ${day.tickers.slice(0, 2).join(" / ")}${day.tickers.length > 2 ? ` +${day.tickers.length - 2}` : ""}`}</small><div className="day-flags">{basis === "account" && accountRow && !d(accountRow.externalFlows).isZero() && <em>{copy(locale, "已剔除资金流", "Flows excluded")}</em>}{basis === "trades" && day.violationCount > 0 && <em className="violation">{copy(locale, "违规", "Violation")} {day.violationCount}</em>}{basis === "trades" && day.reviewedCount < day.tradeCount && <em>{copy(locale, "待复盘", "Review")} {day.tradeCount - day.reviewedCount}</em>}</div></>}</button>;
    })}</div></div>{monthDays.length === 0 && <div className="calendar-no-trades"><CalendarDays size={25}/><span><b>{copy(locale, basis === "account" ? "这个月还没有账户日度盈亏" : "这个月没有已平仓交易", basis === "account" ? "No daily account data this month" : "No closed trades this month")}</b></span></div>}</Panel>
    <Panel title={copy(locale, "净盈亏趋势", "P&L trend")} subtitle={`${chartRange} · ${displayCurrency}`} className="calendar-pnl-panel major-surface"><div className="calendar-pnl-controls"><span>{copy(locale, "显示区间", "Range")}</span><div className="period-switch" role="group" aria-label={copy(locale, "盈亏图表区间", "P&L chart range")}>{(["1W", "1M", "1Y"] as const).map((range) => <button key={range} className={chartRange === range ? "active" : ""} onClick={() => setChartRange(range)}>{range}</button>)}</div></div>{pnlRangeChart.length ? <ResponsiveContainer width="100%" height={286}><BarChart data={pnlRangeChart} margin={{ top: 34, right: 12, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" interval={pnlRangeTickInterval}/><YAxis domain={pnlRangeDomain} width={64} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip labelFormatter={(_, payload) => payload?.[0]?.payload?.date || ""} formatter={(value) => [money(String(value), displayCurrency), copy(locale, "当日净盈亏", "Daily P&L")]}/><Bar dataKey="value" maxBarSize={28} radius={[5,5,0,0]}>{pnlRangeChart.map((row) => <Cell key={row.date} fill={row.value >= 0 ? "#12a36d" : "#e25563"}/>) }{chartRange !== "1Y" && <LabelList dataKey="value" content={<VerticalBarValueLabel/>}/>}</Bar></BarChart></ResponsiveContainer> : <div className="compact-chart-empty"><ChartNoAxesCombined/><span>{copy(locale, "所选区间暂无盈亏数据", "No P&L data in this range")}</span></div>}</Panel>
    <Panel title={activeDay ? `${activeDay.date} · ${copy(locale, "明细", "Details")}` : copy(locale, "当日明细", "Day details")} subtitle={activeDay ? (basis === "account" ? "IBKR Change in NAV" : `${activeDay.tradeCount} ${copy(locale, "笔完整交易", "closed trades")}`) : copy(locale, "选择有数据的日期", "Select a date with data")}><div className="calendar-day-detail">{activeDay && basis === "account" && activeAccountRow ? <article><div><span className="strategy-pill" style={{ borderColor: colors.Core }}>IBKR</span><b>{copy(locale, "账户日度", "Account day")}</b><small>NAV {money(activeAccountRow.startingNav, accountCurrency)} → {money(activeAccountRow.endingNav, accountCurrency)}</small></div><strong className={d(activeAccountRow.dailyPnl).gte(0) ? "profit" : "loss"}>{d(activeAccountRow.dailyPnl).gte(0) ? "+" : ""}{money(activeAccountRow.dailyPnl, accountCurrency)}</strong><div className="detail-review-state"><span className="reviewed">MTM {money(activeAccountRow.mtm, accountCurrency)}</span><small>{copy(locale, "已实现", "Realized")} {money(activeAccountRow.realized, accountCurrency)} · {copy(locale, "未实现", "Unrealized")} {money(activeAccountRow.changeInUnrealized, accountCurrency)} · {copy(locale, "佣金", "Commission")} {money(activeAccountRow.commissions, accountCurrency)}</small></div><b className="ticker-link">{d(activeAccountRow.externalFlows).isZero() ? copy(locale, "无外部资金流", "No external flows") : `${copy(locale, "已剔除资金流", "Flows excluded")} ${money(activeAccountRow.externalFlows, accountCurrency)}`}</b></article> : activeDay && basis === "trades" ? activeDay.tradeIds.map((id) => { const record = recordMap.get(id)!; const review = reviewMap.get(id); return <article key={id}><div><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyName(record.strategy, locale)}</span><b>{record.ticker}</b><small>{record.direction === "Long" ? "Long" : "Short"} · {durationText(record.holdingMs)} · {record.fillCount} Fills</small></div><strong className={d(record[currencyKey]).gte(0) ? "profit" : "loss"}>{d(record[currencyKey]).gte(0) ? "+" : ""}{money(record[currencyKey], displayCurrency)}</strong><div className="detail-review-state">{review ? <span className={review.ruleViolation ? "violation" : "reviewed"}>{copy(locale, review.ruleViolation ? "有违规" : "已复盘", review.ruleViolation ? "Violation" : "Reviewed")}</span> : <Link href="/reviews">{copy(locale, "待复盘", "Review")} <ChevronRight size={14}/></Link>}</div><Link className="ticker-link" href={`/trades/${id}`}>{copy(locale, "查看交易", "Open trade")} <ChevronRight size={14}/></Link></article>; }) : <div className="table-empty">{copy(locale, "当前月份没有记录", "No records this month")}</div>}</div></Panel>
  </div>;
}

type Mutate = (action: string, data: unknown, message: string) => Promise<Record<string, unknown>>;
function Badge({ ok, text }: { ok: boolean; text: string }) { return <span className={`connection-badge ${ok ? "ok" : "pending"}`}><span/>{text}</span>; }
function Metric({ label, value, hint, tone = "neutral" }: { label: string; value: string; hint: string; tone?: string }) { return <div className={`metric-card ${tone}`}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>; }
function Panel({ title, subtitle, children, defaultOpen, collapsible, className = "" }: { title: string; subtitle?: string; children: React.ReactNode; defaultOpen?: boolean; collapsible?: boolean; className?: string }) {
  const locale = useLocale();
  const secondaryPanel = ["复盘反馈", "Review feedback", "完整交易明细", "Closed trades", "已完成复盘", "最近 AI / 手工记录", "时间线", "Timeline"].some((label) => title.includes(label));
  const isCollapsible = collapsible ?? secondaryPanel;
  const [open, setOpen] = useState(defaultOpen ?? false);
  if (!isCollapsible) return <section className={`panel static-panel ${className}`}><header><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div></header><div className="panel-body">{children}</div></section>;
  return <section className={`panel drawer-panel ${open ? "open" : "closed"} ${className}`}><header><button className="drawer-toggle" onClick={() => setOpen((current) => !current)} aria-expanded={open}><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div><span>{open ? copy(locale, "收起", "Close") : copy(locale, "展开", "Open")}<ChevronDown size={16}/></span></button></header>{open && <div className="drawer-body">{children}</div>}</section>;
}

function DrawerPanel({ title, subtitle, children, defaultOpen = false }: { title: string; subtitle?: string; children: React.ReactNode; defaultOpen?: boolean }) {
  return <Panel title={title} subtitle={subtitle} collapsible defaultOpen={defaultOpen}>{children}</Panel>;
}

type CandlestickDatum = {
  open: number; high: number; low: number; close: number;
  plotOpen: number; plotHigh: number; plotLow: number; plotClose: number;
  range: [number, number];
};

function CandlestickShape(rawProps: unknown) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = rawProps as {
    x?: number; y?: number; width?: number; height?: number; payload?: CandlestickDatum;
  };
  if (!payload) return <g/>;
  const rising = payload.close >= payload.open;
  const color = rising ? "#16815f" : "#df6672";
  const center = x + width / 2;
  const span = payload.plotHigh - payload.plotLow;
  const scale = span === 0 ? 0 : height / span;
  const openY = span === 0 ? y : y + (payload.plotHigh - payload.plotOpen) * scale;
  const closeY = span === 0 ? y : y + (payload.plotHigh - payload.plotClose) * scale;
  const bodyWidth = Math.max(2.5, Math.min(width * 0.62, 12));
  const bodyY = Math.min(openY, closeY);
  const bodyHeight = Math.max(Math.abs(closeY - openY), 1.5);
  return <g>
    <line x1={center} x2={center} y1={y} y2={y + Math.max(height, 1.5)} stroke={color} strokeWidth={1.2}/>
    <rect x={center - bodyWidth / 2} y={bodyY} width={bodyWidth} height={bodyHeight} rx={0.8} fill={rising ? "#f7fffb" : color} stroke={color} strokeWidth={1.2}/>
  </g>;
}

function candleTooltip(ticker: string, locale: Locale, payload: CandlestickDatum | undefined) {
  if (!payload) return ["—", ticker];
  return [
    `${copy(locale, "开", "O")} ${money(payload.open, "USD", 4)} · ${copy(locale, "高", "H")} ${money(payload.high, "USD", 4)} · ${copy(locale, "低", "L")} ${money(payload.low, "USD", 4)} · ${copy(locale, "收", "C")} ${money(payload.close, "USD", 4)}`,
    ticker,
  ];
}

function MarketPriceChart({ state, period, asOf, gatewayConnected }: { state: AppState; period: DashboardChartPeriod; asOf: Date; gatewayConnected: boolean }) {
  const locale = useLocale();
  const tickers = useMemo(() => [...new Set(analytics(state).positions.filter((item) => !d(item.quantity).isZero()).map((item) => item.trade.ticker))].sort(), [state]);
  const [requestedTicker, setRequestedTicker] = useState(tickers[0] || "");
  const [interval, setInterval] = useState<MarketChartInterval>("1D");
  const ticker = tickers.includes(requestedTicker) ? requestedTicker : tickers[0] || "";
  const bars = useMemo(() => buildMarketChartSeries(filterDashboardPeriod(state.marketBars.filter((bar) => bar.ticker === ticker), period, (bar) => bar.barTime, asOf), interval), [state.marketBars, ticker, interval, period, asOf]);
  const chartBars = bars.map((bar) => ({ ...bar, plotOpen: bar.open, plotHigh: bar.high, plotLow: bar.low, plotClose: bar.close, range: [bar.low, bar.high] as [number, number] }));
  const first = bars[0];
  const latest = bars.at(-1);
  const mark = state.priceMarks.find((item) => item.ticker === ticker);
  const displayedPrice = mark ? d(mark.price) : latest ? d(latest.close) : null;
  const change = first && displayedPrice ? displayedPrice.minus(first.open) : new Decimal(0);
  const changePercent = first && !d(first.open).isZero() ? change.div(first.open).mul(100) : new Decimal(0);
  const formatAxis = (value: string) => marketPeriodText(value);
  const periodLabel = locale === "en" ? period : dashboardChartPeriods.find((item) => item.value === period)?.label || period;
  return <Panel title={copy(locale, "持仓行情", "Position prices")} subtitle={`Massive · ${periodLabel} · ${interval} · OHLC`} className="market-prices-panel">
    <div className="market-chart-toolbar">
      <div className="ticker-tabs">{tickers.map((item) => <button key={item} className={item === ticker ? "active" : ""} onClick={() => setRequestedTicker(item)}>{item}</button>)}</div>
      <div className="chart-interval-switch" role="group" aria-label={copy(locale, "持仓行情周期", "Price interval")}><button className={interval === "1D" ? "active" : ""} onClick={() => setInterval("1D")}>1D</button><button className={interval === "1W" ? "active" : ""} onClick={() => setInterval("1W")}>1W</button></div>
      {displayedPrice && <div className="market-last"><span>{priceMarkLabel(mark, locale, gatewayConnected)}</span><b>{money(displayedPrice, "USD", 4)}</b><small className={change.gte(0) ? "profit" : "loss"}>{change.gte(0) ? "+" : ""}{number(change, 4)} · {changePercent.gte(0) ? "+" : ""}{number(changePercent, 2)}%</small></div>}
    </div>
    {chartBars.length ? <>
      <ResponsiveContainer width="100%" height={285}><BarChart data={chartBars} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="period" minTickGap={48} tickFormatter={formatAxis}/><YAxis domain={["auto", "auto"]} width={64} tickFormatter={(value) => Number(value).toFixed(2)}/><Tooltip labelFormatter={(value) => marketPeriodText(String(value), true)} formatter={(_value, _name, item) => candleTooltip(ticker, locale, item.payload as CandlestickDatum | undefined)}/><Bar dataKey="range" shape={<CandlestickShape/>} isAnimationActive={false}/></BarChart></ResponsiveContainer>
      <div className="market-freshness"><span className="status-dot"/>{copy(locale, "历史 K 线", "Historical candles")} · {latest?.period}<small>{mark ? `${priceMarkLabel(mark, locale, gatewayConnected)} · ${dateText(mark.markedAt)}` : `${copy(locale, "K 线更新", "Candles updated")} · ${dateText(latest?.fetchedAt)}`}</small></div>
    </> : <div className="market-empty"><Activity/><b>{ticker ? copy(locale, `等待 ${ticker} 行情同步`, `Waiting for ${ticker} market data`) : copy(locale, "当前没有持仓", "No current positions")}</b></div>}
  </Panel>;
}

function TradeAiChat({ configured, mutate, accountMode }: { configured: boolean; mutate: Mutate; accountMode: AccountMode }) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<AiRecord | null>(null);
  const [messages, setMessages] = useState<Array<{ id: string; role: "user" | "assistant"; text: string }>>([]);
  useEffect(() => { setPreview(null); }, [accountMode]);
  const send = async () => {
    const prompt = text.trim();
    if (!configured || prompt.length < 2 || thinking) return;
    setThinking(true); setPreview(null); setText("");
    setMessages((current) => [...current, { id: `${Date.now()}-u`, role: "user", text: prompt }]);
    try {
      const result = await api("/api/ai/record", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: prompt, accountMode }) });
      const next = result.preview as unknown as AiRecord;
      setPreview(next);
      setMessages((current) => [...current, { id: `${Date.now()}-a`, role: "assistant", text: next.summary }]);
    } catch (error) {
      setMessages((current) => [...current, { id: `${Date.now()}-e`, role: "assistant", text: error instanceof Error ? error.message : copy(locale, "AI 解析失败", "AI parsing failed") }]);
    } finally { setThinking(false); }
  };
  const apply = async () => {
    if (!preview || applying) return;
    setApplying(true);
    try {
      await mutate("applyAiOperations", { operations: preview.operations }, copy(locale, "聊天修改已写入", "Chat changes applied"));
      setMessages((current) => [...current, { id: `${Date.now()}-ok`, role: "assistant", text: copy(locale, "已确认并完成修改。", "Confirmed and applied the changes.") }]);
      setPreview(null);
    } finally { setApplying(false); }
  };
  return <div className={`trade-ai-chat ${open ? "open" : ""}`}>
    {open && <section className="trade-ai-chat-panel" aria-label={copy(locale, "交易助手", "Trading assistant")}>
      <header><div><span className="trade-ai-chat-orb"><Bot size={18}/></span><span><b>{copy(locale, "交易助手", "Trading assistant")}</b><small>{accountMode.toUpperCase()} · {copy(locale, "预览后确认修改", "Review before applying")}</small></span></div><button onClick={() => setOpen(false)} aria-label={copy(locale, "关闭聊天", "Close chat")}><X size={17}/></button></header>
      <div className="trade-ai-chat-messages">
        {!messages.length && <div className="trade-ai-chat-welcome"><Sparkles size={20}/><b>{copy(locale, "直接说你想修改什么", "Tell me what you want to change")}</b><p>{copy(locale, "可以修改交易分类、备注、价格或日志；任何写入都会先显示预览。", "Update trade classifications, notes, prices or journal entries. Every write is previewed first.")}</p></div>}
        {messages.map((message) => <div key={message.id} className={`trade-ai-chat-message ${message.role}`}>{message.text}</div>)}
        {thinking && <div className="trade-ai-chat-message assistant thinking"><RefreshCcw className="spin" size={14}/>{copy(locale, "正在整理修改…", "Preparing changes…")}</div>}
        {preview && <div className="trade-ai-chat-preview"><b>{preview.operations.length} {copy(locale, "项待确认修改", "changes to confirm")}</b><ul>{preview.operations.map((operation, index) => <li key={index}>{operation.kind === "update_trade" ? `${copy(locale, "更新", "Update")} ${operation.tradeId || operation.ticker}: ${operation.strategy ? strategyName(operation.strategy, locale) : ""} ${operation.note}` : operation.kind === "update_price" ? `${copy(locale, "更新价格", "Update price")} ${operation.ticker}: ${operation.price}` : `${copy(locale, "写入日志", "Journal")} ${operation.journalDate || copy(locale, "今天", "today")}: ${operation.journalSummary || operation.note}`}</li>)}</ul><div><button className="secondary-button" onClick={() => setPreview(null)}>{copy(locale, "取消", "Cancel")}</button><button className="primary-button" disabled={applying} onClick={() => void apply()}>{applying ? <RefreshCcw className="spin" size={15}/> : <Check size={15}/>} {copy(locale, "确认修改", "Apply changes")}</button></div></div>}
      </div>
      {!configured ? <div className="trade-ai-chat-unconfigured"><Link href="/data">{copy(locale, "先在设置中配置交易 AI", "Configure trading AI in Settings")}</Link></div> : <div className="trade-ai-chat-compose"><textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={copy(locale, "例如：把 NVDA 归为 Satellite，并补充追价备注", "Example: classify NVDA as Satellite and add a chasing note")}/><button className="primary-button" disabled={text.trim().length < 2 || thinking || Boolean(preview)} onClick={() => void send()}><Sparkles size={16}/>{copy(locale, "发送", "Send")}</button></div>}
    </section>}
    <button className="trade-ai-chat-launcher" onClick={() => setOpen((current) => !current)} aria-label={copy(locale, "打开交易助手", "Open trading assistant")}><Bot size={21}/><span>{copy(locale, "修改记录", "Edit records")}</span>{configured && <i/>}</button>
  </div>;
}

function Transactions({ state, syncing, sync, mutate }: { state: AppState; syncing: boolean; sync: () => Promise<void>; mutate: Mutate }) {
  const locale = useLocale();
  const [search, setSearch] = useState("");
  const [side, setSide] = useState("All");
  const [mode, setMode] = useState<"lifecycles" | "fills">("lifecycles");
  const fillRows = useMemo(() => state.executions.filter((fill) => (side === "All" || fill.side === side) && `${fill.ticker} ${fill.id} ${fill.tradeId}`.toLowerCase().includes(search.toLowerCase())), [state, search, side]);
  const lifecycleRows = useMemo(() => state.trades.filter((trade) => `${trade.ticker} ${trade.name} ${trade.id} ${trade.strategy}`.toLowerCase().includes(search.toLowerCase())), [state.trades, search]);
  const volumeByTicker = [...state.executions.reduce((map, fill) => map.set(fill.ticker, (map.get(fill.ticker) || 0) + Math.abs(Number(fill.quantity))), new Map<string, number>()).entries()].map(([ticker, volume]) => ({ ticker, volume })).sort((left, right) => right.volume - left.volume).slice(0, 6);
  const volumeDomain = paddedChartDomain(volumeByTicker.map((row) => row.volume));
  const slippageRows = state.executions.map((fill) => calculateSlippage(fill)).filter((result) => result.total !== null);
  const adverseRows = slippageRows.filter((result) => d(result.total).gt(0));
  const lifecycleSummaries = state.trades.map((trade) => summarizeLifecycle(state.executions.filter((fill) => fill.tradeId === trade.id)));
  const completedCycles = lifecycleSummaries.filter((summary) => summary.status === "closed").length;
  const splitRequired = lifecycleSummaries.filter((summary) => summary.crossedZero).length;
  const coveragePercent = state.executions.length ? new Decimal(slippageRows.length).div(state.executions.length).mul(100).toDecimalPlaces(0).toNumber() : 0;
  return <div className="page-stack workspace-page records-page">
    <section className="page-action-bar"><span>{state.trades.length} {copy(locale, "笔完整交易", "trades")} · {state.executions.length} fills</span><button className="primary-button" disabled={syncing} onClick={() => void sync()}>{syncing ? <RefreshCcw className="spin" size={16}/> : <RefreshCcw size={16}/>} {copy(locale, "同步 IBKR", "Sync IBKR")}</button></section>
    <section className="workspace-chart-grid records-overview-grid">
      <Panel title={copy(locale, "成交量", "Fill volume")} subtitle={copy(locale, "按标的", "By ticker")} className="records-volume-panel">{volumeByTicker.length ? <ResponsiveContainer width="100%" height={184}><BarChart data={volumeByTicker} layout="vertical" margin={{ top: 3, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={volumeDomain}/><YAxis dataKey="ticker" type="category" width={54}/><Tooltip formatter={(value) => [number(String(value), 2), copy(locale, "成交股数", "Shares")]}/><Bar dataKey="volume" fill="#16815f" radius={[0,5,5,0]} barSize={20}><LabelList dataKey="volume" content={<HorizontalBarValueLabel digits={4} showPositiveSign={false}/>} /></Bar></BarChart></ResponsiveContainer> : <div className="compact-chart-empty"><Activity/><span>{copy(locale, "暂无成交", "No fills")}</span></div>}</Panel>
      <Panel title={copy(locale, "执行质量", "Execution quality")} subtitle="1m VWAP" className="records-quality-panel"><div className="dashboard-inline-stats two-by-two"><div><span>{copy(locale, "完整交易", "Closed")}</span><b>{completedCycles}</b></div><div><span>{copy(locale, "持仓中", "Open")}</span><b>{lifecycleSummaries.length - completedCycles}</b></div><div><span>VWAP</span><b>{coveragePercent}%</b></div><div><span>{copy(locale, "有滑点", "Slippage")}</span><b className={adverseRows.length ? "loss" : "profit"}>{adverseRows.length}</b></div></div><div className="coverage-visual"><div><span>VWAP</span><b>{slippageRows.length} / {state.executions.length}</b></div><div className="coverage-track"><span style={{ width: `${coveragePercent}%` }}/></div>{splitRequired > 0 && <small>{copy(locale, `${splitRequired} 笔反手成交待拆分`, `${splitRequired} reversal trades need splitting`)}</small>}</div></Panel>
    </section>
    <Panel title={mode === "lifecycles" ? copy(locale, "完整交易", "Trades") : copy(locale, "成交明细", "Fills")} subtitle={mode === "lifecycles" ? `${lifecycleRows.length}` : `${fillRows.length}`} className="records-table-panel">
      <div className="records-toolbar"><div className="view-toggle" role="group" aria-label={copy(locale, "交易记录视图", "Trade view")}><button className={mode === "lifecycles" ? "active" : ""} onClick={() => setMode("lifecycles")}>{copy(locale, "完整交易", "Trades")}</button><button className={mode === "fills" ? "active" : ""} onClick={() => setMode("fills")}>{copy(locale, "成交明细", "Fills")}</button></div><div className="table-tools"><div className="search"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={copy(locale, "搜索 Ticker 或 ID", "Search ticker or ID")}/></div>{mode === "fills" && <select value={side} onChange={(event) => setSide(event.target.value)}><option>All</option><option>BUY</option><option>SELL</option></select>}</div></div>
      {mode === "lifecycles" ? <LifecycleTable state={state} rows={lifecycleRows}/> : <TransactionTable rows={fillRows}/>} 
    </Panel>
    <details className="advanced-panel"><summary>{copy(locale, "手工补录成交", "Add a fill manually")}</summary><ManualFill state={state} mutate={mutate}/></details>
  </div>;
}

function LifecycleTable({ state, rows }: { state: AppState; rows: AppState["trades"] }) {
  const locale = useLocale();
  return <div className="table-wrap lifecycle-table"><table><thead><tr><th>{copy(locale, "标的 / 策略", "Ticker / strategy")}</th><th>{copy(locale, "方向", "Side")}</th><th>{copy(locale, "持仓周期", "Lifecycle")}</th><th>{copy(locale, "成交", "Fills")}</th><th>{copy(locale, "状态", "Status")}</th><th>{copy(locale, "当前数量", "Quantity")}</th><th>{copy(locale, "交易盈亏", "Trade P&L")}</th></tr></thead><tbody>{rows.map((trade) => {
    const fills = state.executions.filter((fill) => fill.tradeId === trade.id);
    const lifecycle = summarizeLifecycle(fills);
    const mark = state.priceMarks.find((item) => item.ticker === trade.ticker);
    const position = calculatePosition(fills, mark?.price);
    const pnlHkd = d(position.realized).plus(position.unrealized || 0).mul(mark?.fxRate || trade.fxRate);
    return <tr key={trade.id}><td><Link className="ticker-link" href={`/trades/${trade.id}`}>{trade.ticker}</Link><small>{strategyName(trade.strategy, locale)} · {trade.id}</small>{lifecycle.crossedZero && <span className="lifecycle-warning">{copy(locale, "反手 · 待拆分", "Reversal · split")}</span>}</td><td>{lifecycle.direction}</td><td>{dateText(lifecycle.openedAt)}<small>{lifecycle.status === "closed" ? `${dateText(lifecycle.closedAt)} · ${holdingDuration(lifecycle.openedAt, lifecycle.closedAt)}` : `${copy(locale, "持仓中", "Open")} · ${holdingDuration(lifecycle.openedAt)}`}</small></td><td>{fills.length}</td><td><span className={`status ${lifecycle.status}`}>{copy(locale, lifecycle.status === "open" ? "持仓中" : "已完成", lifecycle.status === "open" ? "Open" : "Closed")}</span></td><td className="mono">{number(lifecycle.quantity)}</td><td className={pnlHkd.gte(0) ? "profit mono" : "loss mono"}>{money(pnlHkd)}</td></tr>;
  })}</tbody></table>{rows.length === 0 && <div className="table-empty">{copy(locale, "还没有完整交易", "No trades yet")}</div>}</div>;
}

function TransactionTable({ rows }: { rows: AppState["executions"] }) { const locale = useLocale(); return <div className="table-wrap"><table><thead><tr><th>{copy(locale, "时间", "Time")}</th><th>Ticker</th><th>{copy(locale, "方向", "Side")}</th><th>{copy(locale, "数量", "Quantity")}</th><th>{copy(locale, "成交价", "Fill price")}</th><th>{copy(locale, "佣金", "Commission")}</th><th>{copy(locale, "执行结果 / 股", "Execution / share")}</th><th>{copy(locale, "来源", "Source")}</th></tr></thead><tbody>{rows.map((fill) => { const slip = calculateSlippage(fill); const signed = slip.perShare === null ? null : d(slip.perShare); const adverse = signed?.gt(0) ?? false; const improved = signed?.lt(0) ?? false; return <tr key={fill.id}><td>{dateText(fill.executedAtUtc)}<small>{fill.id}</small></td><td><Link className="ticker-link" href={`/trades/${fill.tradeId}`}>{fill.ticker}</Link><small>{fill.tradeId}</small></td><td><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span></td><td>{number(fill.quantity)}</td><td>{money(fill.fillPrice, "USD", 4)}</td><td>{money(fill.commission, "USD", 6)}</td><td className={signed === null ? "muted" : adverse ? "loss" : "profit"}>{signed === null ? copy(locale, "待行情", "No benchmark") : adverse ? `${copy(locale, "滑点", "Slippage")} ${money(signed, "USD", 4)}` : improved ? `${copy(locale, "改善", "Improvement")} ${money(signed.abs(), "USD", 4)}` : copy(locale, "无滑点", "No slippage")}<small>{fill.benchmarkSource?.includes("vwap") ? "1m VWAP" : fill.benchmarkSource || ""}</small></td><td>{fill.notes.includes("IBKR") ? "IBKR" : copy(locale, "手工", "Manual")}</td></tr>; })}</tbody></table>{rows.length === 0 && <div className="table-empty">{copy(locale, "还没有成交", "No fills yet")}</div>}</div>; }

function ManualFill({ state, mutate }: { state: AppState; mutate: Mutate }) {
  const locale = useLocale();
  const first = state.trades[0];
  const [form, setForm] = useState({ id: "", tradeId: first?.id || "", orderId: "", executedAtUtc: new Date().toISOString().slice(0, 16), side: "BUY", quantity: "", fillPrice: "", commission: "0", fxRate: state.settings.defaultFxRate });
  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => { event.preventDefault(); await mutate("createExecution", { ...form, executedAtUtc: new Date(form.executedAtUtc).toISOString(), orderType: "LMT", tif: "DAY", plannedPrice: null, finalLimitPrice: null, bid: null, ask: null, exchange: "", notes: "Manual entry" }, copy(locale, "成交已补录", "Fill added")); setForm((current) => ({ ...current, id: "", orderId: "", quantity: "", fillPrice: "", commission: "0" })); };
  return <form className="quick-form" onSubmit={submit}><label>Trade<select value={form.tradeId} onChange={(event) => set("tradeId", event.target.value)}>{state.trades.map((trade) => <option key={trade.id} value={trade.id}>{trade.ticker} · {trade.id}</option>)}</select></label><label>{copy(locale, "方向", "Side")}<select value={form.side} onChange={(event) => set("side", event.target.value)}><option>BUY</option><option>SELL</option></select></label><label>Execution ID<input required value={form.id} onChange={(event) => set("id", event.target.value)}/></label><label>Order ID<input required value={form.orderId} onChange={(event) => set("orderId", event.target.value)}/></label><label>UTC<input required type="datetime-local" value={form.executedAtUtc} onChange={(event) => set("executedAtUtc", event.target.value)}/></label><label>{copy(locale, "数量", "Quantity")}<input required type="number" step="any" value={form.quantity} onChange={(event) => set("quantity", event.target.value)}/></label><label>{copy(locale, "成交价", "Fill price")} USD<input required type="number" step="any" value={form.fillPrice} onChange={(event) => set("fillPrice", event.target.value)}/></label><label>{copy(locale, "佣金", "Commission")} USD<input required type="number" step="any" value={form.commission} onChange={(event) => set("commission", event.target.value)}/></label><button className="primary-button">{copy(locale, "保存", "Save")}</button></form>;
}

function PositionPriceChart({ ticker, bars, averageCost, currentPrice, currentLabel, interval }: { ticker: string; bars: AppState["marketBars"]; averageCost: Decimal.Value; currentPrice?: Decimal.Value | null; currentLabel?: string; interval: MarketChartInterval }) {
  const locale = useLocale();
  const cost = Number(averageCost);
  const series = buildMarketChartSeries(bars, interval).map((point) => ({ ...point, time: point.period }));
  const syncedCurrent = currentPrice === null || currentPrice === undefined ? null : Number(currentPrice);
  const current = syncedCurrent ?? series.at(-1)?.close ?? null;
  const values = [...series.flatMap((row) => [row.low, row.high]), ...(current === null ? [] : [current])].filter(Number.isFinite);
  const minimum = values.length ? Math.min(...values) : 0;
  const maximum = values.length ? Math.max(...values) : 1;
  const observedRange = maximum - minimum;
  const flatRangeFallback = Math.max(Math.abs(maximum) * 0.001, 0.01);
  const focusPadding = Math.max(observedRange * 0.14, observedRange === 0 ? flatRangeFallback : 0.001);
  const focusMinimum = minimum - focusPadding;
  const focusMaximum = maximum + focusPadding;
  const costBelowMarket = cost < focusMinimum;
  const costAboveMarket = cost > focusMaximum;
  const useCompressedAxis = Number.isFinite(cost) && (costBelowMarket || costAboveMarket);
  const marketDisplayMinimum = costBelowMarket ? 0.23 : 0.05;
  const marketDisplayMaximum = costAboveMarket ? 0.77 : 0.95;
  const costDisplayPrice = costBelowMarket ? 0.05 : 0.95;
  const focusRange = Math.max(focusMaximum - focusMinimum, flatRangeFallback);
  const toCompressedPrice = (price: number) => marketDisplayMinimum + ((price - focusMinimum) / focusRange) * (marketDisplayMaximum - marketDisplayMinimum);
  const linearMinimum = Math.min(focusMinimum, cost);
  const linearMaximum = Math.max(focusMaximum, cost);
  const linearPadding = Math.max((linearMaximum - linearMinimum) * 0.04, 0.001);
  const domain: [number, number] = useCompressedAxis ? [0, 1] : [linearMinimum - linearPadding, linearMaximum + linearPadding];
  const plot = (price: number) => useCompressedAxis ? toCompressedPrice(price) : price;
  const chartSeries = series.map((row) => ({
    ...row,
    plotOpen: plot(row.open), plotHigh: plot(row.high), plotLow: plot(row.low), plotClose: plot(row.close),
    range: [plot(row.low), plot(row.high)] as [number, number],
  }));
  const chartCurrent = current === null ? null : useCompressedAxis ? toCompressedPrice(current) : current;
  const chartCost = useCompressedAxis ? costDisplayPrice : cost;
  const breakMarker = useCompressedAxis ? (costDisplayPrice + (costBelowMarket ? marketDisplayMinimum : marketDisplayMaximum)) / 2 : null;
  const axisTickPairs = useCompressedAxis ? [
    { position: marketDisplayMinimum, price: focusMinimum },
    { position: (marketDisplayMinimum + marketDisplayMaximum) / 2, price: (focusMinimum + focusMaximum) / 2 },
    { position: marketDisplayMaximum, price: focusMaximum },
    { position: costDisplayPrice, price: cost },
  ].sort((left, right) => left.position - right.position) : [];
  const tickDigits = maximum < 20 ? 3 : 2;
  const formatAxisTick = (value: number) => {
    if (!useCompressedAxis) return Number(value).toFixed(tickDigits);
    const closest = axisTickPairs.reduce((best, item) => Math.abs(item.position - value) < Math.abs(best.position - value) ? item : best);
    return closest.price.toFixed(tickDigits);
  };
  const currentPosition = chartCurrent === null ? 0.5 : useCompressedAxis ? chartCurrent : (chartCurrent - domain[0]) / Math.max(domain[1] - domain[0], 0.001);
  const formatTime = (value: string) => marketPeriodText(value);
  if (!series.length) return <div className="position-price-empty"><ChartNoAxesCombined/><span>{copy(locale, `等待 ${ticker} 行情`, `Waiting for ${ticker} prices`)}</span></div>;
  const displayedLabel = currentLabel || copy(locale, syncedCurrent === null ? "最新收盘" : "同步价格", syncedCurrent === null ? "Latest close" : "Synced price");
  return <div className="position-price-chart"><div className="position-price-labels"><small className={useCompressedAxis ? "compressed" : ""}>{useCompressedAxis ? copy(locale, "分段 Y 轴", "Compressed Y axis") : `${interval} · OHLC`}</small><span className="entry"><i/>{copy(locale, "平均买入", "Average cost")} <b>{money(cost, "USD", 4)}</b></span>{current !== null && <span className="current"><i/>{displayedLabel} <b>{money(current, "USD", 4)}</b></span>}</div><ResponsiveContainer width="100%" height={188}><BarChart data={chartSeries} margin={{ top: 14, right: 8, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="time" minTickGap={58} tickFormatter={formatTime}/><YAxis domain={domain} ticks={useCompressedAxis ? axisTickPairs.map((item) => item.position) : undefined} width={56} tickFormatter={formatAxisTick}/><Tooltip labelFormatter={(value) => String(value)} formatter={(_value, _name, item) => candleTooltip(ticker, locale, item.payload as CandlestickDatum | undefined)}/>{breakMarker !== null && <ReferenceLine y={breakMarker} stroke="#748194" strokeDasharray="2 4" strokeWidth={1} label={{ value: "∿", position: "insideLeft", fill: "#748194", fontSize: 8 }}/>}<ReferenceLine y={chartCost} stroke="#d18b32" strokeDasharray="5 4" strokeWidth={1.4} label={{ value: `${copy(locale, "买入", "Cost")} ${cost.toFixed(4)}`, position: costBelowMarket ? "insideTopLeft" : "insideBottomLeft", fill: "#d18b32", fontSize: 9 }}/>{chartCurrent !== null && current !== null && <ReferenceLine y={chartCurrent} stroke="#16815f" strokeDasharray="2 3" strokeWidth={1.4} label={{ value: `${displayedLabel} ${current.toFixed(4)}`, position: currentPosition > 0.8 ? "insideBottomRight" : "insideTopRight", fill: "#16815f", fontSize: 9 }}/>}<Bar dataKey="range" shape={<CandlestickShape/>} isAnimationActive={false}/></BarChart></ResponsiveContainer></div>;
}

function Positions({ state, mutate, ibkr, accountMode }: { state: AppState; mutate: Mutate; ibkr: IntegrationStatus; accountMode: AccountMode }) {
  const locale = useLocale();
  const a = analytics(state);
  const currency = detectAccountCurrency(state);
  const [search, setSearch] = useState("");
  const [chartInterval, setChartInterval] = useState<MarketChartInterval>("1D");
  const allRows = a.positions.filter((item) => !d(item.quantity).isZero());
  const rows = allRows.filter((item) => `${item.trade.ticker} ${item.trade.id}`.toLowerCase().includes(search.toLowerCase()));
  const palette = ["#5ea7ff", "#41c7a5", "#eab464", "#a98be8", "#f06f7f"];
  const allocation = allRows.map((item, index) => ({ ticker: item.trade.ticker, value: item.marketValueHkd.abs().toDecimalPlaces(2).toNumber(), color: palette[index % palette.length] })).filter((item) => item.value > 0).sort((left, right) => right.value - left.value);
  const grossValue = allocation.reduce((sum, item) => sum.plus(item.value), new Decimal(0));
  const totalCost = allRows.reduce((sum, item) => sum.plus(item.costBasisHkd), new Decimal(0));
  const totalRealized = allRows.reduce((sum, item) => sum.plus(item.realizedHkd), new Decimal(0));
  const totalUnrealized = allRows.reduce((sum, item) => sum.plus(item.unrealizedHkd), new Decimal(0));
  const totalPnl = totalRealized.plus(totalUnrealized);
  const gatewayConnected = Boolean(ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode);
  const gatewaySelected = Boolean(ibkr.gatewayEnabled && ibkr.gatewaySelectedMode === accountMode);
  return <div className="page-stack workspace-page positions-page">
    <section className="page-action-bar"><span>{allRows.length} {copy(locale, "个持仓", "open positions")}</span><strong className={totalPnl.gte(0) ? "profit" : "loss"}>{copy(locale, "总盈亏", "Total P&L")} · {money(totalPnl, currency)}</strong></section>
    {gatewaySelected && !gatewayConnected && <div className="notice error"><span>{copy(locale, "IB Gateway 当前未连接；页面会保留最后一次价格，但不会把它标成实时价。请确认 Gateway 已登录并启用 Socket API。", "IB Gateway is disconnected. The last price is retained but is not labelled real time. Confirm Gateway is logged in and Socket API is enabled.")}</span></div>}
    <section className="metric-grid position-summary-metrics"><Metric label={copy(locale, "总市值", "Market value")} value={money(grossValue, currency)} hint={copy(locale, "当前净持仓", "Current net positions")}/><Metric label={copy(locale, "总成本", "Cost basis")} value={money(totalCost, currency)} hint={copy(locale, "按当前持仓成本", "Current position cost")}/><Metric label={copy(locale, "已实现盈亏", "Realized P&L")} value={money(totalRealized, currency)} hint={copy(locale, "含当前交易生命周期", "Current trade lifecycles")} tone={totalRealized.gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "未实现盈亏", "Unrealized P&L")} value={money(totalUnrealized, currency)} hint={copy(locale, "按最新持仓价", "At latest position prices")} tone={totalUnrealized.gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "总盈亏", "Total P&L")} value={money(totalPnl, currency)} hint={copy(locale, "已实现 + 未实现", "Realized + unrealized")} tone={totalPnl.gte(0) ? "positive" : "negative"}/></section>
    {allRows.length ? <Panel title={copy(locale, "持仓占比", "Position allocation")} subtitle={currency} className="position-allocation-panel"><div className="position-allocation-visual"><div className="position-allocation-donut"><ResponsiveContainer width="100%" height={214}><PieChart><Pie data={allocation} dataKey="value" nameKey="ticker" innerRadius={66} outerRadius={94} paddingAngle={3} stroke="none" isAnimationActive={false}>{allocation.map((item) => <Cell key={item.ticker} fill={item.color}/>)}</Pie><Tooltip formatter={(value) => [money(String(value), currency), copy(locale, "持仓市值", "Market value")]}/></PieChart></ResponsiveContainer><div><b>{money(grossValue, currency)}</b><span>{copy(locale, "总市值", "Gross value")}</span></div></div><div className="position-allocation-legend">{allocation.map((item) => <div key={item.ticker}><span style={{ background: item.color }}/><b>{item.ticker}</b><strong>{grossValue.isZero() ? "—" : `${d(item.value).div(grossValue).mul(100).toDecimalPlaces(1)}%`}</strong><small>{money(item.value, currency)}</small></div>)}</div></div></Panel> : null}
    <div className="section-heading positions-heading"><div><h2>{copy(locale, "逐项持仓", "Positions")}</h2></div><div className="positions-heading-actions"><div className="chart-interval-switch" role="group" aria-label={copy(locale, "持仓行情周期", "Price interval")}><button className={chartInterval === "1D" ? "active" : ""} onClick={() => setChartInterval("1D")}>1D</button><button className={chartInterval === "1W" ? "active" : ""} onClick={() => setChartInterval("1W")}>1W</button></div><div className="search slim"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={copy(locale, "搜索 Ticker", "Search ticker")}/></div></div></div>
    {rows.length ? <div className="position-list">{rows.map((item) => {
      const returnPercent = item.costBasisHkd.isZero() ? null : item.totalPnlHkd.div(item.costBasisHkd).mul(100);
      const markLabel = priceMarkLabel(item.mark, locale, gatewayConnected);
      return <article key={item.trade.id} className="position-row">
        <section className="position-row-data">
          <header><div><Link href={`/trades/${item.trade.id}`}>{item.trade.ticker}</Link><small>{item.trade.name}</small></div><div><b className={item.totalPnlHkd.gte(0) ? "profit" : "loss"}>{item.mark ? money(item.totalPnlHkd, currency) : "—"}</b><span className={`status ${item.trade.status}`}>{copy(locale, item.trade.status === "open" ? "持仓中" : item.trade.status, item.trade.status === "open" ? "Open" : item.trade.status)}</span></div></header>
          <dl className="position-facts"><div><dt>{copy(locale, "数量", "Quantity")}</dt><dd>{number(item.quantity)}</dd></div><div><dt>{copy(locale, "持仓市值", "Market value")}</dt><dd>{money(item.marketValueHkd, currency)}</dd></div><div><dt>{copy(locale, "持仓成本", "Cost basis")}</dt><dd>{money(item.costBasisHkd, currency)}</dd></div><div><dt>{copy(locale, "平均买入", "Average cost")}</dt><dd>{money(item.averageCost, "USD", 4)}</dd></div><div><dt>{markLabel}</dt><dd>{item.mark ? money(item.mark.price, "USD", 4) : copy(locale, "未同步", "Not synced")}</dd></div><div><dt>{copy(locale, "已实现盈亏", "Realized P&L")}</dt><dd className={item.realizedHkd.gte(0) ? "profit" : "loss"}>{money(item.realizedHkd, currency)}</dd></div><div><dt>{copy(locale, "未实现盈亏", "Unrealized P&L")}</dt><dd className={item.unrealizedHkd.gte(0) ? "profit" : "loss"}>{item.mark ? money(item.unrealizedHkd, currency) : "—"}</dd></div><div><dt>{copy(locale, "总盈亏", "Total P&L")}</dt><dd className={item.totalPnlHkd.gte(0) ? "profit" : "loss"}>{item.mark ? money(item.totalPnlHkd, currency) : "—"}</dd></div><div><dt>{copy(locale, "收益率", "Return")}</dt><dd className={returnPercent?.gte(0) ? "profit" : "loss"}>{returnPercent === null || !item.mark ? "—" : `${returnPercent.gte(0) ? "+" : ""}${number(returnPercent, 2)}%`}</dd></div></dl>
          <StrategyPicker trade={item.trade} mutate={mutate}/><footer>{markLabel} · {dateText(item.mark?.markedAt)}</footer>
        </section>
        <section className="position-row-chart"><header><div><b>{item.trade.ticker}</b><small>{copy(locale, "历史 K 线", "Historical candles")} · Massive · {chartInterval} · USD</small></div><span className={item.mark && d(item.mark.price).gte(item.averageCost) ? "profit" : "loss"}>{item.mark ? `${d(item.mark.price).minus(item.averageCost).gte(0) ? "+" : ""}${number(d(item.mark.price).minus(item.averageCost), 4)}` : "—"}</span></header><PositionPriceChart ticker={item.trade.ticker} bars={state.marketBars.filter((bar) => bar.ticker === item.trade.ticker)} averageCost={item.averageCost} currentPrice={item.mark?.price} currentLabel={markLabel} interval={chartInterval}/></section>
      </article>;
    })}</div> : <div className="empty-state panel"><WalletCards size={30}/><b>{copy(locale, allRows.length ? "没有匹配的持仓" : "还没有持仓", allRows.length ? "No matching positions" : "No positions yet")}</b></div>}
  </div>;
}

function StrategyPicker({ trade, mutate }: { trade: Trade; mutate: Mutate }) { const locale = useLocale(); return <div className="strategy-picker"><span>{copy(locale, "快速分类", "Strategy")}</span><div>{strategies.map((strategy) => <button key={strategy} className={trade.strategy === strategy ? "active" : ""} onClick={() => void mutate("quickClassify", { tradeId: trade.id, strategy }, `${trade.ticker} · ${strategyName(strategy, locale)}`)}>{strategyName(strategy, locale)}</button>)}</div></div>; }

function ReviewCenter({ state, ai, mutate, accountMode }: { state: AppState; ai: IntegrationStatus; mutate: Mutate; accountMode: AccountMode }) {
  const locale = useLocale();
  const records = useMemo(() => buildPerformanceRecords(state.trades, state.executions).filter((record) => !record.ambiguous).sort((a, b) => b.closedAt.localeCompare(a.closedAt)), [state.trades, state.executions]);
  const reviewMap = new Map(state.reviews.map((review) => [review.tradeId, review]));
  const pending = records.filter((record) => !reviewMap.has(record.id));
  const completed = records.filter((record) => reviewMap.has(record.id));
  const insights = summarizeReviewInsights(records, state.reviews);
  const [editingId, setEditingId] = useState<string | null>(null);
  const activeId = records.some((record) => record.id === editingId) ? editingId : null;
  const mistakeChartData = insights.mistakeRanking.slice(0, 6).map((item) => ({ name: item.tag, value: item.count }));
  const lossQualityData = [{ name: copy(locale, "正常亏损", "Normal"), value: insights.normalLossCount, violation: false }, { name: copy(locale, "违规亏损", "Violation"), value: insights.violationLossCount, violation: true }];

  return <div className="page-stack workspace-page review-center">
    <section className="page-action-bar"><span>{records.length} {copy(locale, "笔已平仓交易", "closed trades")}</span><strong>{accountMode.toUpperCase()}</strong></section>
    <section className="metric-grid review-metrics"><Metric label={copy(locale, "待复盘", "Pending")} value={String(insights.pendingCount)} hint={copy(locale, "已平仓交易", "Closed trades")} tone={insights.pendingCount ? "negative" : "positive"}/><Metric label={copy(locale, "复盘覆盖", "Coverage")} value={`${number(insights.completionRate * 100, 0)}%`} hint={`${insights.reviewedCount} / ${records.length}`}/><Metric label={copy(locale, "按计划执行", "Plan adherence")} value={insights.reviewedCount ? `${number(insights.planAdherenceRate * 100, 0)}%` : "—"} hint={copy(locale, "已复盘交易", "Reviewed trades")} tone={insights.planAdherenceRate >= .7 ? "positive" : "neutral"}/><Metric label={copy(locale, "违规亏损", "Violation losses")} value={String(insights.violationLossCount)} hint={`${copy(locale, "正常亏损", "Normal losses")} ${insights.normalLossCount}`} tone={insights.violationLossCount ? "negative" : "positive"}/></section>
    {records.length === 0 ? <section className="empty-state panel review-empty"><ClipboardCheck size={34}/><b>{copy(locale, "还没有已平仓交易", "No closed trades yet")}</b></section> : <>
        <Panel title={copy(locale, "待复盘", "Pending reviews")} subtitle={`${pending.length}`}><div className="review-queue">{pending.map((record) => <article className={activeId === record.id ? "active" : ""} key={record.id}><div className="review-trade-head"><div><b>{record.ticker}</b><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyName(record.strategy, locale)}</span><small>{shortDate(record.closedAt)} · {durationText(record.holdingMs)}</small></div><div><strong className={d(record.pnlUsd).gte(0) ? "profit" : "loss"}>{d(record.pnlUsd).gte(0) ? "+" : ""}{money(record.pnlUsd, "USD")}</strong><button className="secondary-button" onClick={() => setEditingId(activeId === record.id ? null : record.id)}>{copy(locale, activeId === record.id ? "收起" : "开始复盘", activeId === record.id ? "Close" : "Review")}</button></div></div>{activeId === record.id && <QuickReviewForm key={record.id} record={record} configured={ai.configured} mutate={mutate} accountMode={accountMode} onSaved={() => setEditingId(null)}/>}</article>)}{pending.length === 0 && <div className="queue-complete"><Check size={24}/><span><b>{copy(locale, "没有积压", "All caught up")}</b></span></div>}</div></Panel>
        <section className="review-insight-grid workspace-chart-grid"><Panel title={copy(locale, "重复错误", "Repeated mistakes")}>{mistakeChartData.length ? <ResponsiveContainer width="100%" height={190}><BarChart data={mistakeChartData.map((row) => ({ ...row, name: reviewTerm(row.name, locale) }))} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={92}/><Tooltip formatter={(value) => [value, copy(locale, "次数", "Count")]}/><Bar dataKey="value" fill="#d18b32" radius={[0,5,5,0]}/></BarChart></ResponsiveContainer> : <div className="compact-chart-empty"><ClipboardCheck/><span>{copy(locale, "等待更多复盘", "Waiting for reviews")}</span></div>}</Panel><Panel title={copy(locale, "亏损质量", "Loss quality")}><ResponsiveContainer width="100%" height={190}><BarChart data={lossQualityData} layout="vertical" margin={{ top: 16, right: 12, left: 0, bottom: 16 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={70}/><Tooltip formatter={(value) => [value, copy(locale, "亏损交易", "Losses")]}/><Bar dataKey="value" radius={[0,5,5,0]}>{lossQualityData.map((row) => <Cell key={row.name} fill={row.violation ? "#e25563" : "#16815f"}/>)}</Bar></BarChart></ResponsiveContainer></Panel></section>
        <Panel title={copy(locale, "已完成复盘", "Completed reviews")} subtitle={`${completed.length}`}><div className="completed-reviews">{completed.map((record) => { const review = reviewMap.get(record.id)!; const mistakes = parseReviewTags(review.mistakeTags); return <article key={record.id}><div><Link href={`/trades/${record.id}`}>{record.ticker}</Link><small>{shortDate(record.closedAt)} · {locale === "en" ? review.exitReason : exitReasonLabel[review.exitReason as keyof typeof exitReasonLabel] || review.exitReason}</small></div><div className="review-tags"><span>{locale === "en" ? review.planAdherence : planAdherenceLabel[review.planAdherence]}</span><span>{reviewTerm(review.emotionTag, locale)}</span>{review.ruleViolation && <span className="danger">{copy(locale, "有违规", "Violation")}</span>}{mistakes.slice(0, 2).map((tag) => <span className="warning" key={tag}>{reviewTerm(tag, locale)}</span>)}</div><p>{review.summary || review.coreLearning || copy(locale, "已完成复盘", "Review completed")}</p><button className="secondary-button" onClick={() => setEditingId(activeId === record.id ? null : record.id)}>{copy(locale, "编辑", "Edit")}</button>{activeId === record.id && <QuickReviewForm key={`edit-${record.id}`} record={record} review={review} configured={ai.configured} mutate={mutate} accountMode={accountMode} onSaved={() => setEditingId(null)}/>}</article>; })}{completed.length === 0 && <div className="table-empty">{copy(locale, "还没有已完成复盘", "No completed reviews")}</div>}</div></Panel>
    </>}
  </div>;
}

function QuickReviewForm({ record, review, configured, mutate, accountMode, onSaved }: { record: PerformanceRecord; review?: AppState["reviews"][number]; configured: boolean; mutate: Mutate; accountMode: AccountMode; onSaved: () => void }) {
  const locale = useLocale();
  const existingExit = review && exitReasons.includes(review.exitReason as typeof exitReasons[number]) ? review.exitReason as typeof exitReasons[number] : d(record.pnlUsd).gte(0) ? "Target" : "Stop";
  const existingPlan = review && planAdherenceOptions.includes(review.planAdherence) ? review.planAdherence : "Yes";
  const existingEmotion = review && emotionTags.includes(review.emotionTag as typeof emotionTags[number]) ? review.emotionTag as typeof emotionTags[number] : "平静";
  const existingMistakes = review ? parseReviewTags(review.mistakeTags).filter((tag): tag is typeof mistakeTagOptions[number] => mistakeTagOptions.includes(tag as typeof mistakeTagOptions[number])) : [];
  const existingStrengths = review ? parseReviewTags(review.strengthTags).filter((tag): tag is typeof strengthTagOptions[number] => strengthTagOptions.includes(tag as typeof strengthTagOptions[number])) : [];
  const [form, setForm] = useState<QuickReviewInput>({ tradeId: record.id, exitReason: existingExit, planAdherence: existingPlan, quality: review?.exitQuality || 4, emotionTag: existingEmotion, mistakeTags: existingMistakes, strengthTags: existingStrengths, ruleViolation: review?.ruleViolation || false, summary: review?.summary || review?.coreLearning || "" });
  const [aiText, setAiText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiError, setAiError] = useState("");
  const toggle = <T extends string>(key: "mistakeTags" | "strengthTags", value: T) => setForm((current) => ({ ...current, [key]: current[key].includes(value as never) ? current[key].filter((item) => item !== value) : [...current[key], value] } as QuickReviewInput));
  const parseAi = async () => {
    setThinking(true); setAiError("");
    try {
      const result = await api("/api/ai/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: aiText, tradeId: record.id, accountMode }) });
      const preview = result.preview as unknown as AiReviewPreview;
      setForm((current) => ({ ...current, ...preview, tradeId: record.id }));
    } catch (error) { setAiError(error instanceof Error ? error.message : copy(locale, "AI 解析失败", "AI parsing failed")); }
    finally { setThinking(false); }
  };
  const save = async () => {
    setSaving(true);
    try { await mutate("saveQuickReview", form, copy(locale, `${record.ticker} 复盘已保存`, `${record.ticker} review saved`)); onSaved(); }
    catch { /* mutate already shows the error */ }
    finally { setSaving(false); }
  };
  return <div className="quick-review-form"><div className="review-ai-box"><div><Sparkles size={17}/><span><b>{copy(locale, "让 AI 预填", "Draft with AI")}</b></span></div><div><textarea rows={2} value={aiText} onChange={(event) => setAiText(event.target.value)} placeholder={copy(locale, `例如：${record.ticker} 止损退出，开盘追高有点 FOMO`, `Example: ${record.ticker} stopped out after chasing the open with FOMO`)}/><button className="secondary-button" disabled={!configured || thinking || aiText.trim().length < 2} onClick={() => void parseAi()}>{thinking ? <RefreshCcw className="spin" size={15}/> : <Sparkles size={15}/>} {copy(locale, "预填", "Draft")}</button></div>{!configured && <small><Link href="/data">{copy(locale, "先配置交易 AI", "Configure trading AI")}</Link></small>}{aiError && <small className="loss">{aiError}</small>}</div><div className="quick-review-fields"><fieldset><legend>{copy(locale, "退出原因", "Exit reason")}</legend><div className="chip-select">{exitReasons.map((value) => <button key={value} className={form.exitReason === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, exitReason: value }))}>{locale === "en" ? value : exitReasonLabel[value]}</button>)}</div></fieldset><fieldset><legend>{copy(locale, "计划执行", "Plan adherence")}</legend><div className="chip-select">{planAdherenceOptions.map((value) => <button key={value} className={form.planAdherence === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, planAdherence: value }))}>{locale === "en" ? value : planAdherenceLabel[value]}</button>)}</div></fieldset><fieldset><legend>{copy(locale, "执行质量", "Execution quality")}</legend><div className="quality-select">{[1,2,3,4,5].map((value) => <button key={value} className={form.quality === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, quality: value }))}>{value}</button>)}</div></fieldset><fieldset><legend>{copy(locale, "情绪", "Emotion")}</legend><div className="chip-select">{emotionTags.map((value) => <button key={value} className={form.emotionTag === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, emotionTag: value }))}>{reviewTerm(value, locale)}</button>)}</div></fieldset><fieldset className="wide"><legend>{copy(locale, "错误标签", "Mistakes")}</legend><div className="chip-select warning">{mistakeTagOptions.map((value) => <button key={value} className={form.mistakeTags.includes(value) ? "active" : ""} onClick={() => toggle("mistakeTags", value)}>{reviewTerm(value, locale)}</button>)}</div></fieldset><fieldset className="wide"><legend>{copy(locale, "做得好", "Strengths")}</legend><div className="chip-select good">{strengthTagOptions.map((value) => <button key={value} className={form.strengthTags.includes(value) ? "active" : ""} onClick={() => toggle("strengthTags", value)}>{reviewTerm(value, locale)}</button>)}</div></fieldset><label className="review-summary wide">{copy(locale, "一句话总结", "Summary")}<textarea rows={2} value={form.summary} maxLength={1000} onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value }))}/></label><button className={`violation-toggle wide ${form.ruleViolation ? "active" : ""}`} onClick={() => setForm((current) => ({ ...current, ruleViolation: !current.ruleViolation }))}><span>{form.ruleViolation ? <Check size={15}/> : null}</span><div><b>{copy(locale, "这次有明确违反自己的规则", "I clearly violated one of my rules")}</b></div></button></div><div className="quick-review-actions"><small>{form.mistakeTags.length} / {form.strengthTags.length}</small><button className="primary-button" disabled={saving} onClick={() => void save()}>{saving ? <RefreshCcw className="spin" size={16}/> : <Check size={16}/>} {copy(locale, review ? "更新复盘" : "保存复盘", review ? "Update review" : "Save review")}</button></div></div>;
}

function RecordCenter({ state, accountMode }: { state: AppState; accountMode: AccountMode }) {
  const locale = useLocale();
  const recentEvents = state.events.filter((event) => ["ai_note", "classification", "sync"].includes(event.type)).slice(0, 20);
  const distribution = [{ name: copy(locale, "AI 备注", "AI notes"), value: recentEvents.filter((event) => event.type === "ai_note").length }, { name: copy(locale, "快速分类", "Classifications"), value: recentEvents.filter((event) => event.type === "classification").length }, { name: copy(locale, "同步记录", "Syncs"), value: recentEvents.filter((event) => event.type === "sync").length }];
  return <div className="page-stack workspace-page journal-page"><section className="page-action-bar"><span>{copy(locale, "所有修改统一通过右下角交易助手发起", "Start edits from the trading assistant in the bottom-right corner")}</span><strong>{recentEvents.length} {copy(locale, "条记录", "records")}</strong></section><Panel title={copy(locale, "记录分布", "Record distribution")} subtitle={copy(locale, "最近 20 项", "Latest 20")} className="journal-distribution-panel"><ResponsiveContainer width="100%" height={190}><BarChart data={distribution} layout="vertical" margin={{ top: 12, right: 12, left: 0, bottom: 12 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={88}/><Tooltip formatter={(value) => [value, copy(locale, "记录", "Records")]}/><Bar dataKey="value" fill="#16815f" radius={[0,5,5,0]}/></BarChart></ResponsiveContainer></Panel><Panel title={copy(locale, "最近记录", "Recent records")} subtitle={`${recentEvents.length}`}><div className="event-list">{recentEvents.map((event) => { const trade = state.trades.find((item) => item.id === event.tradeId); return <Link href={`/trades/${event.tradeId}`} key={event.id}><span className="event-icon"><Sparkles size={15}/></span><div><b>{trade?.ticker || accountMode.toUpperCase()} · {event.title}</b><p>{event.description}</p><small>{dateText(event.occurredAt)}</small></div><ChevronRight size={16}/></Link>; })}{!recentEvents.length && <div className="table-empty">{copy(locale, "还没有记录", "No records yet")}</div>}</div></Panel></div>;
}

function DataSettings({ state, allState, ibkr, mutate, accountMode, locale, onLocaleChange, onIntegrationsChanged }: {
  state: AppState;
  allState: AppState;
  ibkr: IntegrationStatus;
  ai: IntegrationStatus;
  mutate: Mutate;
  accountMode: AccountMode;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  onIntegrationsChanged: (gateway?: { enabled: boolean; accountMode: AccountMode }) => Promise<void>;
}) {
  const [configuration, setConfiguration] = useState<IntegrationConfiguration | null>(null);
  const [saving, setSaving] = useState<"gateway" | "ibkr" | "ai" | null>(null);
  const [feedback, setFeedback] = useState<Notice>(null);
  const [ibkrForm, setIbkrForm] = useState({ liveToken: "", liveQueryId: "", paperToken: "", paperQueryId: "", timezone: "America/New_York" });
  const [gatewayForm, setGatewayForm] = useState<{ enabled: boolean; accountMode: AccountMode }>({ enabled: false, accountMode: "live" });
  const [aiForm, setAiForm] = useState({ provider: "OpenRouter", apiBase: "https://openrouter.ai/api/v1", model: "openai/gpt-5.6-luna-pro", apiKey: "" });

  const loadConfiguration = async () => {
    const next = await api("/api/settings/integrations") as unknown as IntegrationConfiguration;
    setConfiguration(next);
    setIbkrForm((current) => ({ ...current, timezone: next.ibkr.timezone }));
    setGatewayForm(next.ibkr.gateway);
    setAiForm((current) => ({ ...current, provider: next.ai.provider, apiBase: next.ai.apiBase, model: next.ai.model }));
  };
  useEffect(() => {
    // Initial server-backed connection settings are loaded once on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadConfiguration();
  }, []);

  const saveGateway = async (nextGateway = gatewayForm, rollbackGateway?: typeof gatewayForm) => {
    setGatewayForm(nextGateway); setSaving("gateway"); setFeedback(null);
    try {
      const next = await api("/api/settings/integrations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ section: "gateway", ...nextGateway }) }) as unknown as IntegrationConfiguration;
      setConfiguration(next);
      await onIntegrationsChanged(nextGateway);
      setFeedback({ type: "success", message: copy(locale, nextGateway.enabled ? "IB Gateway 实时同步已启用" : "IB Gateway 实时同步已关闭", nextGateway.enabled ? "IB Gateway real-time sync enabled" : "IB Gateway real-time sync disabled") });
    } catch (error) {
      if (rollbackGateway) setGatewayForm(rollbackGateway);
      setFeedback({ type: "error", message: error instanceof Error ? error.message : copy(locale, "保存失败", "Save failed") });
    }
    finally { setSaving(null); }
  };
  const toggleGateway = () => {
    if (saving === "gateway") return;
    const previous = gatewayForm;
    void saveGateway({ ...previous, enabled: !previous.enabled }, previous);
  };

  const saveIbkr = async (clear?: AccountMode) => {
    if (clear && !confirm(copy(locale, `清除 ${clear.toUpperCase()} 的 IBKR 配置？`, `Remove the ${clear.toUpperCase()} IBKR configuration?`))) return;
    setSaving("ibkr"); setFeedback(null);
    try {
      const next = await api("/api/settings/integrations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ section: "ibkr", ...ibkrForm, clearLive: clear === "live", clearPaper: clear === "paper" }) }) as unknown as IntegrationConfiguration;
      setConfiguration(next); setIbkrForm((current) => ({ ...current, liveToken: "", liveQueryId: "", paperToken: "", paperQueryId: "" }));
      await onIntegrationsChanged();
      setFeedback({ type: "success", message: copy(locale, "IBKR 配置已保存", "IBKR configuration saved") });
    } catch (error) { setFeedback({ type: "error", message: error instanceof Error ? error.message : copy(locale, "保存失败", "Save failed") }); }
    finally { setSaving(null); }
  };
  const saveAi = async (clearApiKey = false) => {
    if (clearApiKey && !confirm(copy(locale, "清除交易 AI 的 API Key？", "Remove the trading AI API key?"))) return;
    setSaving("ai"); setFeedback(null);
    try {
      const next = await api("/api/settings/integrations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ section: "ai", ...aiForm, clearApiKey }) }) as unknown as IntegrationConfiguration;
      setConfiguration(next); setAiForm((current) => ({ ...current, apiKey: "" }));
      await onIntegrationsChanged();
      setFeedback({ type: "success", message: copy(locale, "AI 配置已保存", "AI configuration saved") });
    } catch (error) { setFeedback({ type: "error", message: error instanceof Error ? error.message : copy(locale, "保存失败", "Save failed") }); }
    finally { setSaving(null); }
  };

  const exportJson = () => download(`trade-record-backup-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), settings: allState.settings, trades: allState.trades, orders: allState.orders, executions: allState.executions, reviews: allState.reviews, journals: allState.journals, priceMarks: allState.priceMarks, events: allState.events, attachments: allState.attachments, syncRuns: allState.syncRuns, accountSnapshots: allState.accountSnapshots, dailyAccountPerformance: allState.dailyAccountPerformance, marketBars: allState.marketBars }, null, 2), "application/json");
  const exportCsv = () => { const fields = ["id","tradeId","orderId","ticker","executedAtUtc","side","quantity","fillPrice","benchmarkPrice","benchmarkSource","commission","exchange","fxRate","notes"]; const lines = [fields.join(","), ...state.executions.map((row) => fields.map((field) => csvEscape((row as unknown as Record<string, unknown>)[field])).join(","))]; download(`ibkr-${accountMode}-trades-${new Date().toISOString().slice(0,10)}.csv`, lines.join("\n"), "text/csv"); };
  const restore = async (file: File) => { if (!confirm(copy(locale, "恢复会替换当前业务数据，确认继续？", "Restore will replace current data. Continue?"))) return; await mutate("restoreBackup", JSON.parse(await file.text()), copy(locale, "备份已恢复", "Backup restored")); };
  const configuredText = (ok: boolean) => copy(locale, ok ? "已连接" : "未配置", ok ? "Connected" : "Not configured");
  const gatewayConnectedForSelection = Boolean(gatewayForm.enabled && ibkr.gatewayConnected && ibkr.gatewayAccountMode === gatewayForm.accountMode);
  const gatewayStatusText = !gatewayForm.enabled
    ? copy(locale, "已关闭", "Off")
    : gatewayConnectedForSelection
      ? copy(locale, "实时连接中", "Live connection")
      : copy(locale, "等待本机桥接", "Waiting for local bridge");

  return <div className="page-stack workspace-page data-settings-page settings-v2">
    <section className="settings-preferences">
      <div><Globe2 size={18}/><span><b>{copy(locale, "界面语言", "Language")}</b></span></div>
      <div className="language-switch" role="group" aria-label={copy(locale, "界面语言", "Language")}><button className={locale === "zh" ? "active" : ""} onClick={() => onLocaleChange("zh")}>中文</button><button className={locale === "en" ? "active" : ""} onClick={() => onLocaleChange("en")}>English</button></div>
    </section>
    {feedback && <div className={`notice inline ${feedback.type}`}><span>{feedback.message}</span><button onClick={() => setFeedback(null)}><X size={15}/></button></div>}
    {configuration?.security?.legacyPlaintextStored && <div className="notice inline error"><span>{copy(locale, "检测到旧版明文凭据。请先配置服务器密钥或平台 Secret，再重新保存并清除旧值。", "Legacy plaintext credentials detected. Configure the server encryption key or platform secrets, then save again and clear the old values.")}</span></div>}
    <section className="integration-settings-stack">
      <section className={`gateway-sync-setting ${gatewayForm.enabled ? "enabled" : "disabled"} ${gatewayConnectedForSelection ? "connected" : ""}`}>
        <header><div className="integration-drawer-title"><span className="integration-icon"><Activity size={19}/></span><span><b>{copy(locale, "IB Gateway 实时同步", "IB Gateway real-time sync")}</b><small>{copy(locale, "Gateway 识别当前持仓；Flex 补齐真实成交历史", "Gateway detects current positions; Flex completes execution history")}</small></span></div><button type="button" className={`gateway-toggle ${gatewayForm.enabled ? "active" : ""}`} role="switch" aria-checked={gatewayForm.enabled} disabled={saving === "gateway"} onClick={toggleGateway}><span/>{saving === "gateway" ? copy(locale, "保存中", "Saving") : gatewayForm.enabled ? copy(locale, "已启用", "Enabled") : copy(locale, "已关闭", "Disabled")}</button></header>
        <div className="gateway-sync-body"><div><span>{copy(locale, "同步账户", "Account")}</span><div className={`account-switch ${gatewayForm.accountMode}`} role="group" aria-label={copy(locale, "Gateway 同步账户", "Gateway account")}><button type="button" className={gatewayForm.accountMode === "live" ? "active" : ""} onClick={() => setGatewayForm((current) => ({ ...current, accountMode: "live" }))}>LIVE</button><button type="button" className={gatewayForm.accountMode === "paper" ? "active" : ""} onClick={() => setGatewayForm((current) => ({ ...current, accountMode: "paper" }))}>PAPER</button></div><small>{gatewayForm.accountMode === "live" ? "IB Gateway API · 4001" : "IB Gateway API · 4002"}</small></div><div className="gateway-connection-state"><span className={`connection-orb ${gatewayConnectedForSelection ? "ok" : gatewayForm.enabled ? "pending" : ""}`}/><div><b>{gatewayStatusText}</b><small>{gatewayConnectedForSelection ? `${copy(locale, "最近心跳", "Last heartbeat")} ${dateText(ibkr.gatewayLastSeenAt)}` : gatewayForm.enabled ? copy(locale, "保持 IB Gateway 与本机 Trade Record 桥接进程开启", "Keep IB Gateway and the local Trade Record bridge running") : copy(locale, "关闭后服务端拒绝新的实时快照", "The server rejects new real-time snapshots while off")}</small></div></div></div>
        <footer><span><ShieldCheck size={15}/>{copy(locale, "只读 API；不会下单、改单或撤单", "Read-only API; cannot place, modify or cancel orders")}</span><button type="button" className="primary-button" disabled={saving === "gateway"} onClick={() => void saveGateway()}>{saving === "gateway" ? <RefreshCcw className="spin" size={16}/> : <Save size={16}/>} {copy(locale, "保存实时同步", "Save real-time sync")}</button></footer>
      </section>
      <details className="integration-config-drawer ibkr-config-card">
        <summary><div className="integration-drawer-title"><span className="integration-icon"><Database size={19}/></span><span><b>IBKR Flex</b><small>{copy(locale, "LIVE 与 PAPER 独立配置", "Separate LIVE and PAPER credentials")}</small></span></div><div className="integration-drawer-status"><Badge ok={Boolean(configuration?.ibkr.live.configured || configuration?.ibkr.paper.configured)} text={configuredText(Boolean(configuration?.ibkr.live.configured || configuration?.ibkr.paper.configured))}/><ChevronDown size={17}/></div></summary>
        <div className="integration-drawer-content">
        <div className="credential-account-list">
          {(["live", "paper"] as AccountMode[]).map((mode) => { const status = configuration?.ibkr[mode]; const prefix = mode === "live" ? "live" : "paper"; return <section className="credential-account" key={mode}>
            <header><div><b>{mode.toUpperCase()}</b><small>{status?.source === "environment" ? copy(locale, "来自平台 Secret", "Platform secret") : configuration?.security?.encryptedStorageAvailable ? copy(locale, "D1 加密保存", "Encrypted in D1") : copy(locale, "本地或旧版设置", "Local or legacy settings")}</small></div><Badge ok={Boolean(status?.configured)} text={configuredText(Boolean(status?.configured))}/></header>
            <div className="settings-field-grid">
              <label>Flex Token<input type="password" autoComplete="new-password" value={ibkrForm[`${prefix}Token`]} placeholder={status?.tokenMasked || copy(locale, "输入 Token", "Enter token")} onChange={(event) => setIbkrForm((current) => ({ ...current, [`${prefix}Token`]: event.target.value }))}/></label>
              <label>Query ID<input type="password" autoComplete="new-password" value={ibkrForm[`${prefix}QueryId`]} placeholder={status?.queryIdMasked || copy(locale, "输入 Query ID", "Enter query ID")} onChange={(event) => setIbkrForm((current) => ({ ...current, [`${prefix}QueryId`]: event.target.value }))}/></label>
            </div>
            {status?.source === "settings" && <button className="text-danger-button" onClick={() => void saveIbkr(mode)}>{copy(locale, "移除此账户配置", "Remove credentials")}</button>}
          </section>; })}
        </div>
        <div className="integration-card-footer"><label>{copy(locale, "Flex 时区", "Flex timezone")}<select value={ibkrForm.timezone} onChange={(event) => setIbkrForm((current) => ({ ...current, timezone: event.target.value }))}><option>America/New_York</option><option>Asia/Tokyo</option><option>UTC</option></select></label><button className="primary-button" disabled={saving === "ibkr"} onClick={() => void saveIbkr()}>{saving === "ibkr" ? <RefreshCcw className="spin" size={16}/> : <Save size={16}/>} {copy(locale, "保存 IBKR", "Save IBKR")}</button></div>
        </div>
      </details>
      <details className="integration-config-drawer ai-config-card">
        <summary><div className="integration-drawer-title"><span className="integration-icon"><Bot size={19}/></span><span><b>{copy(locale, "交易 AI", "Trading AI")}</b><small>{configuration?.ai.provider || aiForm.provider} · {configuration?.ai.model || aiForm.model}</small></span></div><div className="integration-drawer-status"><Badge ok={Boolean(configuration?.ai.configured)} text={configuredText(Boolean(configuration?.ai.configured))}/><ChevronDown size={17}/></div></summary>
        <div className="integration-drawer-content">
        <div className="settings-field-grid ai-fields">
          <label>{copy(locale, "服务商", "Provider")}<select value={aiForm.provider} onChange={(event) => setAiForm((current) => ({ ...current, provider: event.target.value }))}><option>OpenRouter</option><option>OpenCode Zen</option><option>Custom</option></select></label>
          <label>{copy(locale, "模型", "Model")}<input value={aiForm.model} onChange={(event) => setAiForm((current) => ({ ...current, model: event.target.value }))}/></label>
          <label className="wide">API Base URL<input inputMode="url" value={aiForm.apiBase} onChange={(event) => setAiForm((current) => ({ ...current, apiBase: event.target.value }))}/></label>
          <label className="wide">API Key<input type="password" autoComplete="new-password" value={aiForm.apiKey} placeholder={configuration?.ai.apiKeyMasked || copy(locale, "输入 API Key", "Enter API key")} onChange={(event) => setAiForm((current) => ({ ...current, apiKey: event.target.value }))}/></label>
        </div>
        <div className="integration-card-footer"><span><ShieldCheck size={15}/>{copy(locale, "密钥不会返回浏览器", "Secrets are never returned to the browser")}</span><div>{configuration?.ai.source === "settings" && <button className="text-danger-button" onClick={() => void saveAi(true)}>{copy(locale, "移除 Key", "Remove key")}</button>}<button className="primary-button" disabled={saving === "ai"} onClick={() => void saveAi()}>{saving === "ai" ? <RefreshCcw className="spin" size={16}/> : <Save size={16}/>} {copy(locale, "保存 AI", "Save AI")}</button></div></div>
        </div>
      </details>
    </section>
    <section className="market-connection-strip"><div><span className={`connection-orb ${ibkr.marketDataConfigured ? "ok" : "pending"}`}/><div><b>Massive Market Data</b><small>{copy(locale, "行情与 VWAP", "Market prices and VWAP")}</small></div></div><Badge ok={Boolean(ibkr.marketDataConfigured)} text={configuredText(Boolean(ibkr.marketDataConfigured))}/></section>
    <DrawerPanel title={copy(locale, "数据管理", "Data management")} subtitle={`${state.trades.length} ${copy(locale, "笔交易", "trades")} · ${state.executions.length} ${copy(locale, "笔成交", "fills")}`}>
      <div className="data-management-grid"><div className="action-list"><button onClick={exportJson}><Download/><span><b>{copy(locale, "完整备份", "Full backup")}</b><small>JSON</small></span><ChevronRight/></button><button onClick={exportCsv}><Download/><span><b>{copy(locale, "导出成交", "Export fills")}</b><small>CSV</small></span><ChevronRight/></button></div><label className="restore-card"><Upload/><span><b>{copy(locale, "恢复备份", "Restore backup")}</b><small>JSON</small></span><input type="file" accept="application/json" onChange={(event) => event.target.files?.[0] && void restore(event.target.files[0])}/></label></div>
    </DrawerPanel>
    <DrawerPanel title={copy(locale, "同步记录", "Sync history")} subtitle={`${state.syncRuns?.length || 0}`}><div className="sync-history">{state.syncRuns?.slice(0, 10).map((run) => <div key={run.id}><span className={`sync-dot ${run.status}`}/><div><b>{run.message}</b><small>{dateText(run.startedAt)}</small></div></div>)}{!state.syncRuns?.length && <div className="table-empty">{copy(locale, "暂无同步记录", "No sync history")}</div>}</div></DrawerPanel>
  </div>;
}

function TradeDetail({ state, tradeId, mutate }: { state: AppState; tradeId: string; mutate: Mutate }) {
  const locale = useLocale();
  const trade = state.trades.find((item) => item.id === tradeId);
  if (!trade) return <div className="empty-state panel"><Activity/><b>{copy(locale, "找不到交易记录", "Trade not found")}</b><Link href="/executions">{copy(locale, "返回交易记录", "Back to trades")}</Link></div>;
  const fills = state.executions.filter((item) => item.tradeId === trade.id);
  const lifecycle = summarizeLifecycle(fills);
  const mark = state.priceMarks.find((item) => item.ticker === trade.ticker);
  const accountCurrency = detectAccountCurrency(state);
  const position = calculatePosition(fills, mark?.price);
  const totalPnlHkd = d(position.realized).plus(position.unrealized || 0).mul(mark?.fxRate || trade.fxRate);
  const events = [...state.events.filter((event) => event.tradeId === trade.id && event.type !== "execution"), ...fills.map((fill) => ({ id: fill.id, tradeId: fill.tradeId, type: "execution", title: `${fill.side} ${fill.quantity} @ ${fill.fillPrice}`, description: `${fill.exchange} · Commission ${fill.commission} USD`, occurredAt: fill.executedAtUtc, createdAt: fill.createdAt, updatedAt: fill.updatedAt }))].sort((a,b) => b.occurredAt.localeCompare(a.occurredAt));
  return <div className="page-stack workspace-page trade-detail-page"><section className="trade-head"><div><span className="strategy-pill" style={{ borderColor: colors[trade.strategy] }}>{strategyName(trade.strategy, locale)}</span><h2>{trade.ticker} <small>{trade.name}</small></h2><p>{trade.id}</p></div><span className={`status ${lifecycle.status}`}>{copy(locale, lifecycle.status === "open" ? "持仓中" : "已完成", lifecycle.status === "open" ? "Open" : "Closed")}</span></section>{lifecycle.crossedZero && <div className="lifecycle-alert"><Scissors size={19}/><span><b>{copy(locale, "检测到反手成交", "Reversal execution detected")}</b></span></div>}<section className="metric-grid workspace-stat-strip trade-detail-stats"><Metric label={copy(locale, "当前数量", "Quantity")} value={number(position.quantity)} hint={`${fills.length} Fills`}/><Metric label={copy(locale, "平均成本", "Average cost")} value={money(position.averageCost, "USD", 5)} hint={copy(locale, "含佣金", "Including fees")}/><Metric label={priceMarkLabel(mark, locale)} value={mark ? money(mark.price, "USD", 4) : copy(locale, "未同步", "Not synced")} hint={mark ? dateText(mark.markedAt) : "IBKR"}/><Metric label={copy(locale, "交易盈亏", "Trade P&L")} value={money(totalPnlHkd, accountCurrency)} hint={copy(locale, lifecycle.status === "open" ? "已实现 + 未实现" : "已实现", lifecycle.status === "open" ? "Realized + unrealized" : "Realized")} tone={totalPnlHkd.gte(0) ? "positive" : "negative"}/><Metric label={copy(locale, "持仓时长", "Holding time")} value={holdingDuration(lifecycle.openedAt, lifecycle.closedAt)} hint={lifecycle.status === "open" ? dateText(lifecycle.openedAt) : `${dateText(lifecycle.openedAt)} → ${dateText(lifecycle.closedAt)}`}/><Metric label={copy(locale, "方向", "Side")} value={lifecycle.direction} hint={copy(locale, lifecycle.status === "open" ? "仓位未归零" : "仓位已归零", lifecycle.status === "open" ? "Position open" : "Position closed")}/></section><section className="trade-management-grid"><Panel title={copy(locale, "交易管理", "Trade management")}><LifecycleManager state={state} trade={trade} fills={fills} mutate={mutate}/></Panel><Panel title={copy(locale, "快速分类", "Strategy")}><div className="trade-classification-rail"><div><span>{copy(locale, "当前策略", "Current")}</span><b style={{ color: colors[trade.strategy] }}>{strategyName(trade.strategy, locale)}</b></div><StrategyPicker trade={trade} mutate={mutate}/></div></Panel></section><Panel title={copy(locale, "时间线", "Timeline")} subtitle={`${events.length}`}><div className="event-timeline">{events.map((event) => <article key={`${event.type}-${event.id}`}><span className={`event-dot ${event.type}`}/><time>{dateText(event.occurredAt)}</time><h4>{event.title}</h4><p>{event.description}</p></article>)}</div></Panel></div>;
}

function LifecycleManager({ state, trade, fills, mutate }: { state: AppState; trade: Trade; fills: AppState["executions"]; mutate: Mutate }) {
  const locale = useLocale();
  const candidates = state.trades.filter((item) => item.id !== trade.id && item.ticker === trade.ticker);
  const [requestedMergeId, setRequestedMergeId] = useState(candidates[0]?.id || "");
  const mergeId = candidates.some((item) => item.id === requestedMergeId) ? requestedMergeId : candidates[0]?.id || "";
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const sortedFills = [...fills].sort((a, b) => a.executedAtUtc.localeCompare(b.executedAtUtc) || a.id.localeCompare(b.id));
  const toggleFill = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const merge = async () => {
    if (!mergeId || !confirm(copy(locale, "把所选交易合并到当前交易？", "Merge the selected trade into this trade?"))) return;
    setWorking(true);
    try { await mutate("mergeTrades", { sourceTradeId: mergeId, targetTradeId: trade.id }, copy(locale, `${trade.ticker} 交易已合并`, `${trade.ticker} trades merged`)); setRequestedMergeId(""); }
    catch { /* mutate already shows the error */ }
    finally { setWorking(false); }
  };
  const split = async () => {
    if (!selected.length || selected.length === fills.length || !confirm(copy(locale, `把选中的 ${selected.length} 笔成交拆成新交易？`, `Split ${selected.length} selected fills into a new trade?`))) return;
    setWorking(true);
    try { await mutate("splitTrade", { tradeId: trade.id, executionIds: selected }, copy(locale, `已拆出 ${selected.length} 笔成交`, `${selected.length} fills split`)); setSelected([]); }
    catch { /* mutate already shows the error */ }
    finally { setWorking(false); }
  };
  return <div className="lifecycle-manager"><section><div className="lifecycle-action-title"><GitMerge size={18}/><span><b>{copy(locale, "合并交易", "Merge trades")}</b></span></div>{candidates.length ? <div className="merge-row"><select value={mergeId} onChange={(event) => setRequestedMergeId(event.target.value)}>{candidates.map((item) => { const candidateFills = state.executions.filter((fill) => fill.tradeId === item.id); const summary = summarizeLifecycle(candidateFills); return <option key={item.id} value={item.id}>{item.ticker} · {dateText(summary.openedAt)} · {candidateFills.length} Fills</option>; })}</select><button className="secondary-button" disabled={working || !mergeId} onClick={() => void merge()}><GitMerge size={15}/> {copy(locale, "合并", "Merge")}</button></div> : <p className="lifecycle-empty">{copy(locale, "没有可合并交易", "No matching trades")}</p>}</section><section><div className="lifecycle-action-title"><Scissors size={18}/><span><b>{copy(locale, "拆分成交", "Split fills")}</b></span></div><div className="split-fill-list">{sortedFills.map((fill) => <label className="split-fill-row" key={fill.id}><input type="checkbox" checked={selected.includes(fill.id)} onChange={() => toggleFill(fill.id)}/><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span><b>{number(fill.quantity)} @ {money(fill.fillPrice, "USD", 4)}</b><small>{dateText(fill.executedAtUtc)}</small></label>)}</div><div className="split-actions"><small>{selected.length} / {fills.length}</small><button className="secondary-button" disabled={working || selected.length === 0 || selected.length === fills.length} onClick={() => void split()}><Scissors size={15}/> {copy(locale, "拆成新交易", "Split into new trade")}</button></div></section></div>;
}

function csvEscape(value: unknown) { const text = String(value ?? ""); return /[",\n]/.test(text) ? `"${text.replaceAll('"','""')}"` : text; }
function download(name: string, content: string, type: string) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url); }

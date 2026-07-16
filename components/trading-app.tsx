"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  Activity, Bot, CalendarDays, ChartNoAxesCombined, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Database, Download, GitMerge, LayoutDashboard, LibraryBig, Menu, Moon, PanelLeftClose, PanelLeftOpen, RefreshCcw,
  Scissors, Search, Sparkles, Sun, Upload, WalletCards, X,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AccountMode, AppState, Strategy, Trade } from "../lib/types";
import { detectAccountCurrency, supportedPerformanceCurrency } from "../lib/account-currency";
import type { AiRecord } from "../lib/ai-record";
import { dashboardChartPeriods, filterDashboardPeriod, prepareAccountPerformanceRows, reconcileStrategyPerformance, summarizeIbkrAccountPerformance, type DashboardChartPeriod } from "../lib/dashboard-metrics";
import { calculatePosition, calculateSlippage, cashFlow } from "../lib/finance";
import { summarizeLifecycle } from "../lib/lifecycle";
import { buildMarketChartSeries, type MarketChartInterval } from "../lib/market-series";
import { buildPerformanceRecords, filterPerformancePeriod, summarizePerformance, type PerformancePeriod, type PerformanceRecord } from "../lib/performance";
import { emotionTags, exitReasonLabel, exitReasons, mistakeTagOptions, parseReviewTags, planAdherenceLabel, planAdherenceOptions, strengthTagOptions, summarizeReviewInsights, type AiReviewPreview, type QuickReviewInput } from "../lib/review";
import { buildMonthGrid, dateKeyInTimeZone, groupTradingDays, summarizeTradingDays, summarizeWeekdays, type TradingDay } from "../lib/trading-calendar";

type View = "dashboard" | "performance" | "calendar" | "plans" | "executions" | "positions" | "reviews" | "journal" | "data" | "trade";
type Notice = { type: "success" | "error"; message: string } | null;
type IntegrationStatus = { configured: boolean; liveConfigured?: boolean; paperConfigured?: boolean; model?: string; provider?: string; hasToken?: boolean; hasQueryId?: boolean; marketDataConfigured?: boolean; marketDataSource?: string; gatewayConnected?: boolean; gatewayAccountMode?: AccountMode; gatewayLastSeenAt?: string; gatewayReadOnly?: boolean };

const strategies: Strategy[] = ["Unclassified", "Core", "Satellite", "Swing", "Moonshot"];
const strategyLabel: Record<Strategy, string> = { Unclassified: "未分类策略", Core: "Core", Satellite: "Satellite", Swing: "Swing", Moonshot: "Moonshot" };
const colors: Record<string, string> = { Unclassified: "#748194", Core: "#5ea7ff", Satellite: "#41c7a5", Swing: "#eab464", Moonshot: "#a98be8", Cash: "#64748b" };
const nav = [
  ["dashboard", "总览", LayoutDashboard, "/"],
  ["performance", "绩效", ChartNoAxesCombined, "/performance"],
  ["calendar", "交易日历", CalendarDays, "/calendar"],
  ["reviews", "复盘", ClipboardCheck, "/reviews"],
  ["executions", "交易记录", Activity, "/executions"],
  ["positions", "持仓", WalletCards, "/positions"],
  ["journal", "AI 记录", Bot, "/journal"],
  ["data", "数据与设置", Database, "/data"],
] as const;

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);
const money = (value: Decimal.Value | null | undefined, currency = "HKD", digits = 2) => value === null || value === undefined ? "—" : `${currency} ${d(value).toDecimalPlaces(digits).toNumber().toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const number = (value: Decimal.Value | null | undefined, digits = 4) => value === null || value === undefined ? "—" : d(value).toDecimalPlaces(digits).toString();
const dateText = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(new Date(value)) : "—";
const holdingDuration = (openedAt: string | null | undefined, closedAt?: string | null) => {
  if (!openedAt) return "—";
  const milliseconds = Math.max(0, new Date(closedAt || Date.now()).getTime() - new Date(openedAt).getTime());
  const minutes = milliseconds / 60_000;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} 分钟`;
  const hours = minutes / 60;
  if (hours < 48) return `${new Decimal(hours).toDecimalPlaces(hours < 10 ? 1 : 0)} 小时`;
  return `${new Decimal(hours / 24).toDecimalPlaces(1)} 天`;
};
const durationText = (milliseconds: number) => {
  const hours = milliseconds / 3_600_000;
  if (hours < 1) return `${Math.max(1, Math.round(milliseconds / 60_000))} 分钟`;
  if (hours < 48) return `${new Decimal(hours).toDecimalPlaces(hours < 10 ? 1 : 0)} 小时`;
  return `${new Decimal(hours / 24).toDecimalPlaces(1)} 天`;
};
const shortDate = (value: string) => new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(value));
const marketPeriodText = (value: string | null | undefined, full = false) => {
  if (!value) return "—";
  const intraday = value.includes("T");
  const parsed = new Date(intraday ? value : `${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", intraday
    ? { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Tokyo" }
    : { year: full ? "numeric" : undefined, month: "numeric", day: "numeric", timeZone: "UTC" }
  ).format(parsed);
};
const monthText = (value: string) => new Intl.DateTimeFormat("zh-CN", { year: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
const monthLabel = (value: string) => new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));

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
  return [minimum < 0 ? minimum - span * 0.22 : 0, maximum > 0 ? maximum + span * 0.22 : 0];
};
function HorizontalBarValueLabel({ x, y, width, height, value, digits = 2, showPositiveSign = true, suffix = "" }: ChartLabelProps) {
  const numeric = Number(value ?? 0);
  const barX = coordinate(x);
  const barY = coordinate(y);
  const barWidth = coordinate(width);
  const barHeight = coordinate(height);
  return <text className="chart-value-label" x={numeric >= 0 ? barX + barWidth + 7 : barX - 7} y={barY + barHeight / 2 + 4} textAnchor={numeric >= 0 ? "start" : "end"}>{formatChartValue(value, digits, showPositiveSign, suffix)}</text>;
}
function VerticalBarValueLabel({ x, y, width, height, value, digits = 2, showPositiveSign = true, suffix = "" }: ChartLabelProps) {
  const numeric = Number(value ?? 0);
  const barX = coordinate(x);
  const barY = coordinate(y);
  const barWidth = coordinate(width);
  const barHeight = coordinate(height);
  return <text className="chart-value-label" x={barX + barWidth / 2} y={numeric >= 0 ? barY - 8 : barY + barHeight + 15} textAnchor="middle">{formatChartValue(value, digits, showPositiveSign, suffix)}</text>;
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
  const activeView: View = view === "plans" ? "dashboard" : view;
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [dark, setDark] = useState(true);
  const [mobileNav, setMobileNav] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [accountMode, setAccountMode] = useState<AccountMode>("live");
  const [ibkr, setIbkr] = useState<IntegrationStatus>({ configured: false });
  const [ai, setAi] = useState<IntegrationStatus>({ configured: false });

  const reload = async ({ blocking = false }: { blocking?: boolean } = {}) => {
    if (blocking) setLoading(true);
    try { setState(await api("/api/state") as unknown as AppState); }
    catch (error) { setNotice({ type: "error", message: error instanceof Error ? error.message : "读取失败" }); }
    finally { if (blocking) setLoading(false); }
  };
  const loadIntegrations = async () => {
    const [ibkrStatus, aiStatus] = await Promise.all([api("/api/sync/ibkr"), api("/api/ai/record")]);
    setIbkr(ibkrStatus as unknown as IntegrationStatus);
    setAi(aiStatus as unknown as IntegrationStatus);
  };
  useEffect(() => {
    // Initial data hydration is intentionally started once on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload({ blocking: true }); void loadIntegrations();
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadIntegrations();
      if (ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode) void reload();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [accountMode, ibkr.gatewayAccountMode, ibkr.gatewayConnected]);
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
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);

  const mutate = async (action: string, data: unknown, message: string) => {
    try {
      const result = await api("/api/state", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, data, accountMode }) });
      if (result.state) setState(result.state as unknown as AppState);
      setNotice({ type: "success", message });
      return result;
    } catch (error) { setNotice({ type: "error", message: error instanceof Error ? error.message : "操作失败" }); throw error; }
  };
  const sync = async () => {
    setSyncing(true);
    let accountMessage = "";
    let accountError: Error | null = null;
    let marketMessage = "";
    let marketError: Error | null = null;
    try {
      const result = await api("/api/sync/ibkr", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountMode }) });
      accountMessage = String(result.message || "IBKR 账户已同步");
    } catch (error) {
      accountError = error instanceof Error ? error : new Error("IBKR 同步失败");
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
    if (accountError) {
      setNotice({ type: "error", message: `${accountError.message}${marketMessage ? `；${marketMessage}` : marketError ? `；行情：${marketError.message}` : ""}` });
    } else if (marketError) {
      setNotice({ type: "error", message: `${accountMessage}；行情：${marketError.message}` });
    } else {
      setNotice({ type: "success", message: [accountMessage, marketMessage].filter(Boolean).join("；") });
    }
    setSyncing(false);
  };

  const changeAccountMode = (next: AccountMode) => { setAccountMode(next); localStorage.setItem("trade-record-account-mode", next); setNotice(null); };
  const toggleSidebar = () => setSidebarCollapsed((current) => { const next = !current; localStorage.setItem("trade-record-sidebar-collapsed", String(next)); return next; });
  const visibleState = state ? filterState(state, accountMode) : null;
  const accountCurrency = visibleState ? detectAccountCurrency(visibleState) : state?.settings.baseCurrency || "USD";
  const configured = accountMode === "paper" ? Boolean(ibkr.paperConfigured) : Boolean(ibkr.liveConfigured ?? ibkr.configured);
  const title = activeView === "trade" ? "交易详情" : nav.find(([key]) => key === activeView)?.[1] || "总览";
  return <div className="app-shell">
    <aside className={`sidebar ${sidebarCollapsed ? "compact" : ""} ${mobileNav ? "open" : ""}`}>
      <div className="brand"><Link className="brand-mark brand-research-switch" href="/research" title="切换到研究信息流" aria-label="切换到研究信息流"><LibraryBig size={19}/></Link><Link className="brand-copy" href="/"><strong>Trade Record</strong><small>IBKR 个人交易记录</small></Link></div>
      <button className="sidebar-collapse desktop-only" onClick={toggleSidebar} aria-label={sidebarCollapsed ? "展开导航" : "收起导航"} title={sidebarCollapsed ? "展开导航" : "收起导航"}>{sidebarCollapsed ? <PanelLeftOpen size={16}/> : <PanelLeftClose size={16}/>}</button>
      <nav>{nav.map(([key, label, Icon, href]) => <Link href={href} key={key} title={sidebarCollapsed ? label : undefined} className={activeView === key ? "active" : ""}><Icon size={18}/><span>{label}</span></Link>)}</nav>
      <div className="sidebar-foot"><span className="status-dot"/>盘后自动同步 · 只读记录<small>Asia/Tokyo · {accountCurrency}</small></div>
    </aside>
    {mobileNav && <button className="nav-backdrop" onClick={() => setMobileNav(false)} aria-label="关闭导航"/>}
    <main className={`main ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      <header className="topbar">
        <button className="icon-button mobile-only" onClick={() => setMobileNav(true)} aria-label="打开导航"><Menu size={20}/></button>
        <div><span className="eyebrow">IBKR RECORD CENTER</span><h1>{title}</h1></div>
        <div className="top-actions">
          {ibkr.gatewayConnected && ibkr.gatewayAccountMode === accountMode && <span className="gateway-live-pill" title={`最近心跳 ${dateText(ibkr.gatewayLastSeenAt)}`}><span/>Gateway 实时 · 只读</span>}
          <div className={`account-switch ${accountMode}`} role="group" aria-label="账户模式">
            <button className={accountMode === "live" ? "active" : ""} onClick={() => changeAccountMode("live")}>LIVE</button>
            <button className={accountMode === "paper" ? "active" : ""} onClick={() => changeAccountMode("paper")}>PAPER</button>
          </div>
          <button className="icon-button" onClick={() => setDark(!dark)} title="切换明暗模式">{dark ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <button className="primary-button" onClick={() => void sync()} disabled={syncing || !configured}>{syncing ? <RefreshCcw className="spin" size={17}/> : <RefreshCcw size={17}/>} 同步 {accountMode === "paper" ? "PAPER" : "LIVE"}</button>
        </div>
      </header>
      {notice && <div className={`notice ${notice.type}`}><span>{notice.message}</span><button onClick={() => setNotice(null)} aria-label="关闭提示"><X size={16}/></button></div>}
      {loading || !visibleState ? <Loading/> : <>
        <div className={`account-context ${accountMode}`}><span>{accountMode === "paper" ? "PAPER · 模拟账户" : "LIVE · 实盘账户"}</span><small>页面、同步、Dashboard 与 AI 均限定在此账户</small></div>
        {activeView === "dashboard" && <Dashboard state={visibleState} ibkr={{ ...ibkr, configured }} ai={ai} syncing={syncing} sync={sync} mutate={mutate} accountMode={accountMode}/>} 
        {activeView === "performance" && <PerformanceDashboard state={visibleState} accountMode={accountMode}/>} 
        {activeView === "calendar" && <TradingCalendar state={visibleState} accountMode={accountMode}/>} 
        {activeView === "reviews" && <ReviewCenter state={visibleState} ai={ai} mutate={mutate} accountMode={accountMode}/>} 
        {activeView === "executions" && <Transactions state={visibleState} syncing={syncing} sync={sync} mutate={mutate}/>} 
        {activeView === "positions" && <Positions state={visibleState} mutate={mutate}/>} 
        {activeView === "journal" && <RecordCenter state={visibleState} ai={ai} mutate={mutate} accountMode={accountMode}/>} 
        {activeView === "data" && <DataSettings state={visibleState} allState={state!} ibkr={{ ...ibkr, configured }} ai={ai} mutate={mutate} accountMode={accountMode}/>} 
        {activeView === "trade" && <TradeDetail state={visibleState} tradeId={tradeId || ""} mutate={mutate}/>} 
      </>}
    </main>
  </div>;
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
    return { trade, fills, mark, ...position, marketValueHkd: d(position.marketValue).mul(fx), unrealizedHkd: d(position.unrealized).mul(fx), realizedHkd: d(position.realized).mul(fx) };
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

function Dashboard({ state, ibkr, ai, syncing, sync, mutate, accountMode }: { state: AppState; ibkr: IntegrationStatus; ai: IntegrationStatus; syncing: boolean; sync: () => Promise<void>; mutate: Mutate; accountMode: AccountMode }) {
  const [chartPeriod, setChartPeriod] = useState<DashboardChartPeriod>("30D");
  const [chartAsOf] = useState(() => new Date());
  const a = analytics(state);
  const currency = detectAccountCurrency(state);
  const latestSync = state.syncRuns?.[0];
  const accountHint = a.snapshot ? `${a.snapshot.provider === "ibkr-live" ? "IB Gateway 实时" : "IBKR Flex"} · ${a.snapshot.reportDate.slice(0, 4)}-${a.snapshot.reportDate.slice(4, 6)}-${a.snapshot.reportDate.slice(6, 8)}` : state.trades.length ? "本地估算" : `等待首次 ${accountMode === "paper" ? "PAPER" : "LIVE"} 同步`;
  const allocations: Array<{ name: string; key: string; value: number }> = [...strategies.map((strategy) => ({ name: strategyLabel[strategy], key: strategy, value: a.positions.filter((item) => item.trade.strategy === strategy).reduce((sum, item) => sum.plus(item.marketValueHkd), new Decimal(0)).toNumber() })), { name: "Cash", key: "Cash", value: Decimal.max(a.cash, 0).toNumber() }].filter((item) => item.value > 0);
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
  const latestDaily = allDailyRows.at(-1);
  const ibkrPerformance = summarizeIbkrAccountPerformance(rangeDailyRows, currency, a.snapshot);
  const latestAccountChange = ibkrPerformance?.usesLiveSnapshot && latestDaily
    ? a.equity.minus(latestDaily.endingNav)
    : latestDaily ? d(latestDaily.dailyPnl) : null;
  const rangeExecutions = filterDashboardPeriod(state.executions, chartPeriod, (fill) => fill.executedAtUtc, chartAsOf);
  const rangePerformanceRecords = filterDashboardPeriod(buildPerformanceRecords(state.trades, state.executions), chartPeriod, (record) => record.closedAt, chartAsOf).filter((record) => !record.ambiguous);
  const strategyCurrencyKey = currency === "USD" ? "pnlUsd" : "pnlHkd";
  const rangePositionPerformance = filterDashboardPeriod(a.positions, chartPeriod, (item) => item.trade.closedAt || item.trade.openedAt || item.trade.createdAt, chartAsOf);
  const recordedStrategyPerformance = strategies.map((strategy) => ({
    name: strategyLabel[strategy],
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
  const accountCommissions = ibkrPerformance && !d(ibkrPerformance.commissions).isZero()
    ? d(ibkrPerformance.commissions)
    : commissionsInDisplayCurrency.neg();
  const pnlDrivers = ibkrPerformance ? [
    { name: "账户净盈亏", value: d(ibkrPerformance.totalPnl).toDecimalPlaces(2).toNumber() },
    { name: "已实现", value: d(ibkrPerformance.realized).toDecimalPlaces(2).toNumber() },
    { name: "未实现变化", value: d(ibkrPerformance.changeInUnrealized).toDecimalPlaces(2).toNumber() },
    { name: "佣金", value: accountCommissions.toDecimalPlaces(2).toNumber() },
    { name: "费用 / 其他", value: d(ibkrPerformance.fees).plus(ibkrPerformance.other).toDecimalPlaces(2).toNumber() },
  ] : [
    { name: "完整交易", value: completedTradePnl.toDecimalPlaces(2).toNumber() },
    { name: "佣金", value: commissionsInDisplayCurrency.neg().toDecimalPlaces(2).toNumber() },
    { name: "成交滑点", value: rangeSlippage.neg().toDecimalPlaces(2).toNumber() },
  ];
  const strategyReconciliation = ibkrPerformance
    ? reconcileStrategyPerformance(recordedStrategyPerformance, ibkrPerformance.totalPnl)
    : { rows: recordedStrategyPerformance, attributed: recordedStrategyPerformance.reduce((sum, row) => sum + row.pnl, 0), residual: 0 };
  const performance = strategyReconciliation.rows;
  const chartPeriodLabel = dashboardChartPeriods.find((item) => item.value === chartPeriod)?.label || chartPeriod;
  const accountPerformancePeriod = ibkrPerformance
    ? `${flexDateKey(ibkrPerformance.fromDate)} → ${ibkrPerformance.usesLiveSnapshot && a.snapshot ? flexDateKey(a.snapshot.reportDate) : flexDateKey(ibkrPerformance.toDate)} · ${ibkrPerformance.reportDays} 个 Flex 报告日${ibkrPerformance.usesLiveSnapshot ? " + Gateway 实时净值" : ""}`
    : `${chartPeriodLabel}内暂无 IBKR Change in NAV`;
  const navCoverage = allDailyRows.length ? `${flexDateKey(allDailyRows[0].reportDate)} → ${flexDateKey(allDailyRows.at(-1)!.reportDate)}` : null;
  const convertedNavRows = allDailyRows.flatMap((row) => "convertedFromCurrency" in row && typeof row.convertedFromCurrency === "string"
    ? [{ ...row, convertedFromCurrency: row.convertedFromCurrency }]
    : []);
  const pnlDriverDomain = paddedChartDomain(pnlDrivers.map((row) => row.value));
  const strategyDomain = paddedChartDomain(performance.map((row) => row.pnl));
  const recentExecutions = state.executions.slice(0, 6);
  return <div className="page-stack dashboard-page">
    <section className="sync-hero">
      <div><span className="eyebrow">AUTO + MANUAL SYNC</span><h2>记录来自 IBKR，行情来自 Massive</h2><p>美股交易日纽约时间 22:15 后后台同步 Flex 与持仓日线；手动按钮仍可随时补同步。净值与盈亏按 Flex 已生成的报告日逐日累积。</p><div className="connection-row"><Badge ok={ibkr.configured} text={ibkr.configured ? "IBKR 已配置" : "IBKR 待配置"}/><Badge ok={Boolean(ibkr.marketDataConfigured)} text={ibkr.marketDataConfigured ? "Massive 已连接 · 延迟行情" : "Massive 待配置"}/><Badge ok={ai.configured} text={ai.configured ? `AI 已连接 · ${ai.model}` : "AI 待配置"}/></div></div>
      <button className="sync-main-button" onClick={() => void sync()} disabled={syncing || !ibkr.configured}>{syncing ? <RefreshCcw className="spin"/> : <RefreshCcw/>}<span><b>{syncing ? `正在同步 ${accountMode.toUpperCase()}` : ibkr.configured ? `同步 ${accountMode.toUpperCase()} 账户与行情` : `${accountMode.toUpperCase()} Flex 待配置`}</b><small>{latestSync ? `上次：${dateText(latestSync.completedAt || latestSync.startedAt)}` : accountMode === "paper" ? "需要独立的 Paper Token / Query ID" : "首次同步"}</small></span></button>
    </section>
    <AiRecorder configured={ai.configured} mutate={mutate} accountMode={accountMode} compact/>
    <div className="section-heading dashboard-heading"><div><h2>账户概览</h2><p>所有时序与盈亏图使用同一范围；账户结构始终是当前快照</p></div><div className="dashboard-range-controls"><span>{accountHint}</span><div className="dashboard-range-switch" role="group" aria-label="总览图表时间范围">{dashboardChartPeriods.map((item) => <button type="button" key={item.value} className={chartPeriod === item.value ? "active" : ""} onClick={() => setChartPeriod(item.value)}>{item.label}</button>)}</div></div></div>
    <section className="dashboard-visual-grid dashboard-primary-row">
      <Panel title="账户净值" subtitle={`IBKR Change in NAV · ${currency}`} className="nav-chart-panel">
        <div className="dashboard-inline-stats"><div><span>净值</span><b>{money(a.equity, currency)}</b></div><div><span>现金</span><b>{money(a.cash, currency)}</b></div><div><span>持仓</span><b>{money(a.invested, currency)}</b></div><div><span>{ibkrPerformance?.usesLiveSnapshot ? "Flex 后净值变化" : "当日盈亏"}</span><b className={latestAccountChange?.lt(0) ? "loss" : "profit"}>{latestAccountChange ? `${latestAccountChange.gte(0) ? "+" : ""}${money(latestAccountChange, currency)}` : "—"}</b></div></div>
        {navSeries.length ? <><ResponsiveContainer width="100%" height={202}><AreaChart data={navSeries} margin={{ top: 12, right: 10, left: 0, bottom: 0 }}><defs><linearGradient id="dashboardNavFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5ea7ff" stopOpacity={0.3}/><stop offset="100%" stopColor="#5ea7ff" stopOpacity={0.02}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" interval={navSeries.length <= 12 ? 0 : "preserveStartEnd"} minTickGap={24} tickMargin={6}/><YAxis width={62} domain={["auto", "auto"]} tickFormatter={(value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}/><Tooltip labelFormatter={(_, payload) => payload?.[0]?.payload?.date || ""} formatter={(value) => [money(String(value), currency), "账户净值"]}/><Area type="monotone" dataKey="nav" stroke="#5ea7ff" strokeWidth={2.2} fill="url(#dashboardNavFill)" dot={{ r: navSeries.length === 1 ? 4 : 2.5 }} activeDot={{ r: 4 }}/></AreaChart></ResponsiveContainer>{navSeries.length === 1 && <p className="chart-data-note">当前范围只有 1 个 IBKR 报告日；自动同步会逐日累积净值曲线。</p>}{navCoverage && <p className="chart-data-note">数据库当前最早报告日为 {flexDateKey(allDailyRows[0].reportDate)}，覆盖至 {flexDateKey(allDailyRows.at(-1)!.reportDate)}；若开户更早，请将 Flex Query Period 改为 Since Inception 后同步。周末和休市日不会补造数据点。</p>}{convertedNavRows.length > 0 && <p className="chart-data-note chart-conversion-note">{convertedNavRows.map((row) => flexDateKey(row.reportDate)).join("、")} 的 {convertedNavRows[0].convertedFromCurrency} 净值已按当日 Flex 汇率换算为 {currency} 后显示。</p>}</> : <div className="compact-chart-empty"><ChartNoAxesCombined/><span>{allDailyRows.length ? `${chartPeriodLabel}范围内没有净值数据` : "首次同步后生成净值曲线"}</span></div>}
      </Panel>
      <Panel title="账户结构" subtitle="当前快照 · 不受时间范围影响" className="allocation-chart-panel">
        {allocations.length ? <div className="allocation-visual"><div className="allocation-donut"><ResponsiveContainer width="100%" height={178}><PieChart><Pie data={allocations} dataKey="value" innerRadius={49} outerRadius={72} paddingAngle={2} stroke="none">{allocations.map((item) => <Cell key={item.key} fill={colors[item.key]}/>)}</Pie><Tooltip formatter={(value) => money(String(value), currency)}/></PieChart></ResponsiveContainer><div><b>{money(a.equity, currency)}</b><span>账户净值</span></div></div><div className="allocation-legend">{allocations.map((item) => <div key={item.key}><span style={{ background: colors[item.key] }}/><b>{item.name}</b><small>{a.equity.isZero() ? "—" : `${d(item.value).div(a.equity).mul(100).toDecimalPlaces(1)}%`}</small></div>)}</div></div> : <div className="compact-chart-empty"><WalletCards/><span>等待账户结构数据</span></div>}
      </Panel>
    </section>
    <section className="dashboard-visual-grid dashboard-secondary-row">
      <MarketPriceChart state={state} period={chartPeriod} asOf={chartAsOf}/>
      <Panel title="盈亏与交易成本" subtitle={ibkrPerformance ? `IBKR Change in NAV · ${accountPerformancePeriod}` : "交易记录估算 · 各项独立，不作相加"} className="pnl-driver-panel">
        <ResponsiveContainer width="100%" height={202}><BarChart data={pnlDrivers} layout="vertical" margin={{ top: 6, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={pnlDriverDomain} tickFormatter={(value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}/><YAxis dataKey="name" type="category" width={62}/><ReferenceLine x={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), currency), currency]}/><Bar dataKey="value" radius={[0,5,5,0]} barSize={22}>{pnlDrivers.map((row) => <Cell key={row.name} fill={row.value >= 0 ? "#41c7a5" : "#f06f7f"}/>) }<LabelList dataKey="value" content={<HorizontalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer>
        <div className="execution-quality-strip">{ibkrPerformance ? <><span><b>{money(ibkrPerformance.totalPnl, currency)}</b> IBKR 总盈亏</span><span><b>{money(accountCommissions, currency)}</b> 成交佣金</span><span><b>{ibkrPerformance.reportDays}</b> 个报告日</span></> : <><span><b>{state.executions.length}</b> 笔成交</span><span><b>{a.slippageCoverage}</b> 笔有 VWAP</span><span><b>{a.adverseFillCount}</b> 笔买贵</span><span><b>{money(a.cumulativeImprovementHkd, currency)}</b> 价格改善</span></>}</div>
        {ibkrPerformance?.usesLiveSnapshot && <p className="chart-data-note">总盈亏已延伸到 IB Gateway 当前净值；当日资金流要等下一份 Flex 报告才能最终校准。</p>}
      </Panel>
    </section>
    <section className="dashboard-visual-grid dashboard-lower-row">
      <Panel title="策略表现" subtitle={`完整交易 + 当前未平仓盈亏 · ${chartPeriodLabel} · ${currency}`} className="strategy-chart-panel">{performance.length ? <ResponsiveContainer width="100%" height={184}><BarChart data={performance} layout="vertical" margin={{ top: 4, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={strategyDomain} tickFormatter={(value) => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}/><YAxis dataKey="name" type="category" width={112}/><ReferenceLine x={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), currency), "策略盈亏"]}/><Bar dataKey="pnl" radius={[0,5,5,0]} barSize={20}>{performance.map((row) => <Cell key={row.name} fill={row.pnl >= 0 ? "#5ea7ff" : "#f06f7f"}/>) }<LabelList dataKey="pnl" content={<HorizontalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer> : <div className="compact-chart-empty strategy-empty"><ChartNoAxesCombined/><span>{chartPeriodLabel}内没有持仓或完整交易</span></div>}{ibkrPerformance && <div className="strategy-reconciliation"><span>非策略对账差额</span><b className={strategyReconciliation.residual < 0 ? "loss" : "profit"}>{money(strategyReconciliation.residual, currency)}</b><small>IBKR 账户总盈亏 − 图中可归因交易盈亏。未平仓柱使用当前浮动盈亏，并按交易开仓日期进入范围；股息、利息、费用、汇率折算或未匹配成交只留在此对账说明中。</small></div>}</Panel>
      <Panel title="最近成交" subtitle={`${recentExecutions.length} 笔 · 点击进入完整交易`} className="recent-executions-panel"><div className="dashboard-recent-list">{recentExecutions.map((fill) => <Link href={`/trades/${fill.tradeId}`} key={fill.id}><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span><div><b>{fill.ticker}</b><small>{dateText(fill.executedAtUtc)} · {fill.exchange || "IBKR"}</small></div><strong>{number(fill.quantity, 4)} @ {money(fill.fillPrice, "USD", 4)}</strong><ChevronRight size={14}/></Link>)}{!recentExecutions.length && <div className="compact-chart-empty"><Activity/><span>同步后显示最近成交</span></div>}</div></Panel>
    </section>
  </div>;
}

function PerformanceDashboard({ state, accountMode }: { state: AppState; accountMode: AccountMode }) {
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
  const strategyData = summary.byStrategy.map((row) => ({ ...row, label: strategyLabel[row.strategy], value: currency === "USD" ? row.pnlUsd : row.pnlHkd }));
  const monthlyDomain = paddedChartDomain(monthlyData.map((row) => row.value));
  const strategyDomain = paddedChartDomain(strategyData.map((row) => row.value));
  const bestTrade = filteredRecords.length ? filteredRecords.reduce((best, record) => d(record[currencyKey]).gt(best[currencyKey]) ? record : best) : null;
  const worstTrade = filteredRecords.length ? filteredRecords.reduce((worst, record) => d(record[currencyKey]).lt(worst[currencyKey]) ? record : worst) : null;
  const latestSync = state.syncRuns[0];
  const periodOptions: Array<[PerformancePeriod, string]> = [["30D", "30天"], ["90D", "90天"], ["YTD", "今年"], ["ALL", "全部"]];
  const resetFilters = () => { setPeriod("ALL"); setStrategyFilter("All"); setTickerFilter("All"); };
  const reviewInsights = summarizeReviewInsights(filteredRecords, state.reviews);
  const topMistake = reviewInsights.mistakeRanking[0];

  return <div className="page-stack workspace-page performance-dashboard">
    <section className="performance-hero"><div><span className="eyebrow">CLOSED-TRADE PERFORMANCE</span><h2>只让完整平仓交易回答：策略到底有没有赚钱</h2><p>胜率、Profit Factor、期望值和回撤只统计仓位已经归零的完整交易；当前持仓不会混入核心绩效。</p><div className="performance-source"><span className="real">{accountMode.toUpperCase()} 真实数据</span><small>{latestSync ? `最近同步 ${dateText(latestSync.completedAt || latestSync.startedAt)}` : `等待首次同步 · ${eligibleRealCount} 笔完整交易`}</small></div></div></section>
    <section className="performance-filters"><div className="period-switch" role="group" aria-label="绩效时间范围">{periodOptions.map(([value, label]) => <button key={value} className={period === value ? "active" : ""} onClick={() => setPeriod(value)}>{label}</button>)}</div><label>策略<select value={strategyFilter} onChange={(event) => setStrategyFilter(event.target.value as "All" | Strategy)}><option value="All">全部策略</option>{strategies.map((strategy) => <option value={strategy} key={strategy}>{strategyLabel[strategy]}</option>)}</select></label><label>标的<select value={activeTicker} onChange={(event) => setTickerFilter(event.target.value)}><option value="All">全部标的</option>{tickers.map((ticker) => <option value={ticker} key={ticker}>{ticker}</option>)}</select></label><div className="currency-switch" role="group" aria-label="绩效显示币种"><button className={currency === "USD" ? "active" : ""} onClick={() => setCurrency("USD")}>USD</button>{accountCurrency !== "USD" && <button className={currency === "HKD" ? "active" : ""} onClick={() => setCurrency("HKD")}>{accountCurrency}</button>}</div></section>
    {summary.tradeCount === 0 ? <section className="empty-state panel performance-empty"><ChartNoAxesCombined size={34}/><b>当前筛选没有已平仓的完整交易</b><p>当前持仓不会被当作已完成绩效；仓位归零后会自动进入这里。</p>{(period !== "ALL" || strategyFilter !== "All" || tickerFilter !== "All") && <button className="primary-button" onClick={resetFilters}>清除筛选</button>}</section> : <>
      <section className="metric-grid performance-metrics"><Metric label="净盈亏" value={money(netPnl, displayCurrency)} hint={`已扣佣金 · ${summary.tradeCount} 笔完整交易`} tone={d(netPnl).gte(0) ? "positive" : "negative"}/><Metric label="胜率" value={winRate} hint={`${summary.wins} 胜 / ${summary.losses} 负 / ${summary.breakeven} 平`} tone={d(summary.winRate || 0).gte(0.5) ? "positive" : "neutral"}/><Metric label="Profit Factor" value={profitFactor} hint="总盈利 ÷ 总亏损绝对值" tone={selectedProfitFactorInfinite || d(selectedProfitFactor || 0).gte(1) ? "positive" : "negative"}/><Metric label="每笔期望" value={money(expectancy, displayCurrency)} hint="净盈亏 ÷ 完整交易数" tone={d(expectancy).gte(0) ? "positive" : "negative"}/><Metric label="最大回撤" value={money(maxDrawdown, displayCurrency)} hint="已平仓累计盈亏曲线峰谷差" tone={d(maxDrawdown).gt(0) ? "negative" : "neutral"}/><Metric label="盈亏比" value={payoff} hint="平均盈利 ÷ 平均亏损" tone={d(selectedPayoffRatio || 0).gte(1) ? "positive" : "neutral"}/><Metric label="平均交易回报" value={averageReturn} hint="净盈亏 ÷ 开仓名义金额" tone={d(summary.averageReturnPercent || 0).gte(0) ? "positive" : "negative"}/><Metric label="完整交易" value={String(summary.tradeCount)} hint={`${summary.wins + summary.losses} 笔有方向结果`}/></section>
      <section className="performance-chart-grid"><Panel title="累计交易盈亏曲线" subtitle={`按每笔平仓时间累计 · ${displayCurrency}`}><ResponsiveContainer width="100%" height={286}><AreaChart data={equityData} margin={{ top: 12, right: 10, left: 0, bottom: 0 }}><defs><linearGradient id="performanceEquityFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5eead4" stopOpacity={0.3}/><stop offset="100%" stopColor="#5eead4" stopOpacity={0.02}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="date" tickFormatter={shortDate} minTickGap={30}/><YAxis width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip labelFormatter={(value) => dateText(String(value))} formatter={(value) => [money(String(value), displayCurrency), "累计净盈亏"]}/><Area type="monotone" dataKey="value" stroke="#5eead4" strokeWidth={2} fill="url(#performanceEquityFill)" dot={{ r: 3 }} activeDot={{ r: 5 }}/></AreaChart></ResponsiveContainer></Panel><Panel title="月度已实现盈亏" subtitle="仅按完整交易的平仓月份"><ResponsiveContainer width="100%" height={286}><BarChart data={monthlyData} margin={{ top: 30, right: 12, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label"/><YAxis domain={monthlyDomain} width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), displayCurrency), "月度净盈亏"]}/><Bar dataKey="value" barSize={30} radius={[5,5,0,0]}>{monthlyData.map((row) => <Cell key={row.month} fill={row.value >= 0 ? "#34d399" : "#fb7185"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel></section>
      <section className="performance-lower-grid"><Panel title="策略归因" subtitle={`净盈亏 · ${displayCurrency}`}><ResponsiveContainer width="100%" height={250}><BarChart data={strategyData} margin={{ top: 30, right: 12, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label"/><YAxis domain={strategyDomain} width={68} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), displayCurrency), "策略净盈亏"]}/><Bar dataKey="value" barSize={30} radius={[5,5,0,0]}>{strategyData.map((row) => <Cell key={row.strategy} fill={row.value >= 0 ? colors[row.strategy] : "#fb7185"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel><Panel title="绩效质量" subtitle="辅助判断结果是否可靠"><div className="performance-quality"><div><span>平均盈利</span><b className="profit">{money(averageWinner, displayCurrency)}</b><small>{summary.wins} 笔盈利交易</small></div><div><span>平均亏损</span><b className="loss">-{money(averageLoser, displayCurrency)}</b><small>{summary.losses} 笔亏损交易</small></div><div><span>平均持仓</span><b>{durationText(summary.averageHoldingMs)}</b><small>开仓至仓位归零</small></div><div><span>累计佣金</span><b>{money(summary.commissionsUsd, "USD", 4)}</b><small>所有纳入成交</small></div><div><span>最佳交易</span><b className="profit">{bestTrade ? `${bestTrade.ticker} · ${money(bestTrade[currencyKey], displayCurrency)}` : "—"}</b><small>{bestTrade ? shortDate(bestTrade.closedAt) : ""}</small></div><div><span>最差交易</span><b className="loss">{worstTrade ? `${worstTrade.ticker} · ${money(worstTrade[currencyKey], displayCurrency)}` : "—"}</b><small>{worstTrade ? shortDate(worstTrade.closedAt) : ""}</small></div></div></Panel></section>
      <Panel title="复盘反馈" subtitle="把盈亏拆成正常结果与可修正的执行问题"><div className="behavior-feedback-grid"><div><span>复盘覆盖</span><b>{number(reviewInsights.completionRate * 100, 0)}%</b><small>{reviewInsights.reviewedCount} / {filteredRecords.length} 笔</small></div><div><span>按计划执行</span><b>{reviewInsights.reviewedCount ? `${number(reviewInsights.planAdherenceRate * 100, 0)}%` : "—"}</b><small>只统计已复盘交易</small></div><div><span>违规亏损</span><b className={reviewInsights.violationLossCount ? "loss" : "profit"}>{reviewInsights.violationLossCount} 笔</b><small>正常亏损 {reviewInsights.normalLossCount} 笔</small></div><div><span>重复最多</span><b>{topMistake?.tag || "—"}</b><small>{topMistake ? `${topMistake.count} 次` : "等待复盘标签"}</small></div><Link href="/reviews">{reviewInsights.pendingCount ? `去复盘 ${reviewInsights.pendingCount} 笔` : "查看复盘"}<ChevronRight size={15}/></Link></div></Panel>
      <Panel title="完整交易明细" subtitle={`${summary.tradeCount} 笔 · 按平仓时间倒序`}><PerformanceTradeTable rows={filteredRecords} currency={currency} displayCurrency={displayCurrency}/></Panel>
    </>}
    {realRecords.some((record) => record.ambiguous) && <div className="lifecycle-alert"><Scissors size={19}/><span><b>{realRecords.filter((record) => record.ambiguous).length} 笔反手交易未纳入绩效</b><small>请先在交易详情拆分穿过零仓位的成交，避免把两笔交易合成一个结果。</small></span></div>}
    <details className="advanced-panel performance-methodology"><summary>查看绩效指标口径</summary><div className="methodology-grid"><div><b>纳入范围</b><p>只统计仓位从 0 开始并再次归零的完整交易；未平仓和待拆分的反手交易排除。</p></div><div><b>净盈亏</b><p>逐笔成交按移动平均成本匹配，扣除开仓与平仓佣金。默认以 USD 展示。</p></div><div><b>胜率 / Profit Factor</b><p>胜率＝盈利完整交易 ÷ 全部完整交易；PF＝总盈利 ÷ 总亏损绝对值。</p></div><div><b>最大回撤</b><p>按平仓顺序累计净盈亏，从历史峰值到后续谷值的最大绝对下降，不伪装成账户净值百分比。</p></div><div><b>交易回报</b><p>单笔净盈亏 ÷ 同方向开仓成交的名义金额；用于跨标的比较，不等同账户收益率。</p></div><div><b>{accountCurrency} 换算</b><p>每笔 USD 净盈亏按成交记录的 FX Rate 换算为账户本位币；USD 仍可作为交易绩效口径。</p></div></div></details>
  </div>;
}

function PerformanceTradeTable({ rows, currency, displayCurrency }: { rows: PerformanceRecord[]; currency: "USD" | "HKD"; displayCurrency: string }) {
  const currencyKey = currency === "USD" ? "pnlUsd" : "pnlHkd";
  const sorted = [...rows].sort((a, b) => b.closedAt.localeCompare(a.closedAt));
  return <div className="table-wrap performance-table"><table><thead><tr><th>完整交易</th><th>策略</th><th>方向</th><th>开仓 → 平仓</th><th>持仓</th><th>Fill</th><th>开仓金额</th><th>净盈亏</th><th>交易回报</th></tr></thead><tbody>{sorted.map((record) => <tr key={record.id}><td><Link className="ticker-link" href={`/trades/${record.id}`}>{record.ticker}</Link><small>{record.id}</small></td><td><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyLabel[record.strategy]}</span></td><td>{record.direction === "Long" ? "做多" : "做空"}</td><td>{shortDate(record.openedAt)} → {shortDate(record.closedAt)}</td><td>{durationText(record.holdingMs)}</td><td>{record.fillCount}</td><td className="mono">{money(record.entryNotionalUsd, "USD")}</td><td className={d(record[currencyKey]).gte(0) ? "profit mono" : "loss mono"}>{d(record[currencyKey]).gte(0) ? "+" : ""}{money(record[currencyKey], displayCurrency)}</td><td className={d(record.returnPercent || 0).gte(0) ? "profit mono" : "loss mono"}>{record.returnPercent === null ? "—" : `${d(record.returnPercent).gte(0) ? "+" : ""}${number(record.returnPercent, 2)}%`}</td></tr>)}</tbody></table></div>;
}

function TradingCalendar({ state, accountMode }: { state: AppState; accountMode: AccountMode }) {
  const [asOf] = useState(() => new Date());
  const detectedCurrency = detectAccountCurrency(state);
  const realRecords = useMemo(() => buildPerformanceRecords(state.trades, state.executions).filter((record) => !record.ambiguous), [state.trades, state.executions]);
  const realDailyRows = useMemo(() => prepareAccountPerformanceRows(state.dailyAccountPerformance, detectedCurrency, state.executions, accountMode), [state.dailyAccountPerformance, state.executions, detectedCurrency, accountMode]);
  const [basis, setBasis] = useState<"account" | "trades">("account");
  const [currency, setCurrency] = useState<"USD" | "HKD">(() => supportedPerformanceCurrency(detectAccountCurrency(state)));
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
  const weekdays = summarizeWeekdays(monthDays).filter((row) => row.weekday < 5);
  const activeDay = (selectedDate && dayMap.get(selectedDate)) || monthDays.at(-1) || null;
  const activeAccountRow = activeDay ? accountRowMap.get(activeDay.date) : null;
  const recordMap = new Map(realRecords.map((record) => [record.id, record]));
  const reviewMap = new Map(state.reviews.map((review) => [review.tradeId, review]));
  const dailyChart = monthDays.map((day) => ({ ...day, label: String(Number(day.date.slice(8))), value: Number(day[currencyKey]) }));
  const weekdayChart = weekdays.map((row) => ({ ...row, value: basis === "account" || currency === "HKD" ? row.pnlHkd : row.pnlUsd }));
  const dailyDomain = paddedChartDomain(dailyChart.map((row) => row.value));
  const weekdayDomain = paddedChartDomain(weekdayChart.map((row) => row.value));
  const dailyTickInterval = Math.max(0, Math.ceil(dailyChart.length / 12) - 1);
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
    <section className="calendar-hero"><div><span className="eyebrow">TRADING RHYTHM · {basis === "account" ? "DAILY NAV" : "CLOSED TRADES"}</span><h2>{basis === "account" ? "每天更新账户盈亏，也把持仓浮盈亏算进去" : "按完整交易查看真正落袋的结果"}</h2><p>{basis === "account" ? "直接使用 IBKR Change in NAV：账户净值每天的变化会进入日历，入金、出金等外部资金流会被剔除。" : "按平仓日汇总完整交易净盈亏、交易次数和复盘违规；未平仓持仓不会进入这个口径。"}</p><div className="performance-source"><span className="real">{accountMode.toUpperCase()} 真实数据</span><small>{basis === "account" ? `${realDailyRows.length} 个 IBKR 日度报告` : `${realRecords.length} 笔完整平仓交易`}</small></div></div><div className="calendar-mode-stack"><div className="data-mode-switch calendar-basis-switch" role="group" aria-label="交易日历统计口径"><button className={basis === "account" ? "active" : ""} onClick={() => switchBasis("account")}>每日账户盈亏</button><button className={basis === "trades" ? "active" : ""} onClick={() => switchBasis("trades")}>平仓交易结果</button></div></div></section>
    <section className="calendar-toolbar"><div className="month-navigation"><button onClick={() => shiftMonth(-1)} aria-label="上个月"><ChevronLeft size={17}/></button><b>{monthLabel(month)}</b><button onClick={() => shiftMonth(1)} aria-label="下个月"><ChevronRight size={17}/></button><button className="latest-month" disabled={month === latestSourceMonth} onClick={() => { setMonth(latestSourceMonth); setSelectedDate(null); }}>{basis === "account" ? "最近报告月" : "最近交易月"}</button></div>{basis === "account" ? <span className="calendar-base-currency">IBKR 本位币 · {accountCurrency}</span> : <div className="currency-switch" role="group" aria-label="日历显示币种"><button className={currency === "USD" ? "active" : ""} onClick={() => setCurrency("USD")}>USD</button>{accountCurrency !== "USD" && <button className={currency === "HKD" ? "active" : ""} onClick={() => setCurrency("HKD")}>{accountCurrency}</button>}</div>}</section>
    <section className="metric-grid calendar-metrics"><Metric label="月度净盈亏" value={money(selectedNet, displayCurrency)} hint={basis === "account" ? `已剔除资金流 · ${summary.tradingDays} 个报告日` : `已扣佣金 · ${summary.tradeCount} 笔完整交易`} tone={d(selectedNet).gte(0) ? "positive" : "negative"}/><Metric label="盈利日比例" value={profitableRate === null ? "—" : `${number(profitableRate, 0)}%`} hint={`${summary.greenDays} 盈利日 / ${summary.redDays} 亏损日`} tone={profitableRate?.gte(50) ? "positive" : "neutral"}/><Metric label="最佳日" value={summary.bestDay ? money(summary.bestDay[currencyKey], displayCurrency) : "—"} hint={summary.bestDay?.date || "当前月份无记录"} tone="positive"/><Metric label="最长连续亏损" value={`${summary.maxLossStreak} 天`} hint={`最长连续盈利 ${summary.maxWinStreak} 天`} tone={summary.maxLossStreak >= 3 ? "negative" : "neutral"}/></section>
    <Panel title={basis === "account" ? "每日账户盈亏日历" : "平仓交易日历"} subtitle={basis === "account" ? `${monthLabel(month)} · IBKR 报告日 · 本位币 ${accountCurrency}` : `${monthLabel(month)} · 以 Asia/Tokyo 平仓日期归属`}><div className="calendar-scroll"><div className="calendar-weekdays">{["周一","周二","周三","周四","周五","周六","周日"].map((label) => <span key={label}>{label}</span>)}</div><div className="calendar-grid">{grid.map((cell, index) => {
      if (!cell.date || cell.day === null) return <div className="calendar-cell empty" key={`empty-${index}`}/>;
      const day = dayMap.get(cell.date); const value = day ? d(day[currencyKey]) : null; const active = activeDay?.date === cell.date; const accountRow = day ? accountRowMap.get(day.date) : null;
      return <button key={cell.date} className={`calendar-cell ${cell.weekend ? "weekend" : ""} ${day ? "traded" : ""} ${value?.gt(0) ? "positive" : value?.lt(0) ? "negative" : ""} ${active ? "active" : ""}`} onClick={() => day && setSelectedDate(cell.date)} disabled={!day}><span className={cell.date === today ? "today" : ""}>{cell.day}</span>{day && <><strong>{value!.gte(0) ? "+" : ""}{money(value, displayCurrency)}</strong><small>{basis === "account" && accountRow ? `净值 ${money(accountRow.endingNav, accountCurrency, 0)}` : `${day.tradeCount} 笔 · ${day.tickers.slice(0, 2).join(" / ")}${day.tickers.length > 2 ? ` +${day.tickers.length - 2}` : ""}`}</small><div className="day-flags">{basis === "account" && accountRow && !d(accountRow.externalFlows).isZero() && <em>已剔除资金流</em>}{basis === "trades" && day.violationCount > 0 && <em className="violation">违规 {day.violationCount}</em>}{basis === "trades" && day.reviewedCount < day.tradeCount && <em>待复盘 {day.tradeCount - day.reviewedCount}</em>}</div></>}</button>;
    })}</div></div>{monthDays.length === 0 && <div className="calendar-no-trades"><CalendarDays size={25}/><span><b>{basis === "account" ? "这个月还没有 IBKR 日度盈亏" : "这个月没有已平仓交易"}</b><small>{basis === "account" ? "按一次“同步账户与行情”保存最新报告日；周末和休市日不会生成新行。" : "切换月份查看其他平仓记录。"}</small></span></div>}</Panel>
    <section className="calendar-chart-grid"><Panel title="每日净盈亏" subtitle={`${monthLabel(month)} · 仅显示有数据的日期 · ${displayCurrency}`}><ResponsiveContainer width="100%" height={245}><BarChart data={dailyChart} margin={{ top: 32, right: 10, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" interval={dailyTickInterval}/><YAxis domain={dailyDomain} width={64} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip labelFormatter={(value) => `${month}-${String(value).padStart(2,"0")}`} formatter={(value) => [money(String(value), displayCurrency), "当日净盈亏"]}/><Bar dataKey="value" barSize={24} radius={[5,5,0,0]}>{dailyChart.map((row) => <Cell key={row.date} fill={row.value >= 0 ? "#34d399" : "#fb7185"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel><Panel title="星期模式" subtitle="横轴固定为周一至周五"><ResponsiveContainer width="100%" height={245}><BarChart data={weekdayChart} margin={{ top: 32, right: 10, left: 0, bottom: 22 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="label" interval={0}/><YAxis domain={weekdayDomain} width={64} tickFormatter={(value) => Number(value).toFixed(0)}/><ReferenceLine y={0} stroke="#64748b"/><Tooltip formatter={(value) => [money(String(value), displayCurrency), "净盈亏"]}/><Bar dataKey="value" barSize={34} radius={[5,5,0,0]}>{weekdayChart.map((row) => <Cell key={row.label} fill={row.value >= 0 ? "#60a5fa" : "#fb7185"}/>) }<LabelList dataKey="value" content={<VerticalBarValueLabel/>}/></Bar></BarChart></ResponsiveContainer></Panel></section>
    <Panel title={activeDay ? `${activeDay.date} · 当日明细` : "当日明细"} subtitle={activeDay ? (basis === "account" ? "IBKR Change in NAV 组成" : `${activeDay.tradeCount} 笔完整交易 · ${activeDay.violationCount} 笔有违规标记`) : "点击有数据的日期查看"}><div className="calendar-day-detail">{activeDay && basis === "account" && activeAccountRow ? <article><div><span className="strategy-pill" style={{ borderColor: colors.Core }}>IBKR</span><b>账户日度</b><small>净值 {money(activeAccountRow.startingNav, accountCurrency)} → {money(activeAccountRow.endingNav, accountCurrency)}</small></div><strong className={d(activeAccountRow.dailyPnl).gte(0) ? "profit" : "loss"}>{d(activeAccountRow.dailyPnl).gte(0) ? "+" : ""}{money(activeAccountRow.dailyPnl, accountCurrency)}</strong><div className="detail-review-state"><span className="reviewed">MTM {money(activeAccountRow.mtm, accountCurrency)}</span><small>已实现 {money(activeAccountRow.realized, accountCurrency)} · 未实现变化 {money(activeAccountRow.changeInUnrealized, accountCurrency)} · 佣金 {money(activeAccountRow.commissions, accountCurrency)}</small></div><b className="ticker-link">{d(activeAccountRow.externalFlows).isZero() ? "无外部资金流" : `已剔除资金流 ${money(activeAccountRow.externalFlows, accountCurrency)}`}</b></article> : activeDay && basis === "trades" ? activeDay.tradeIds.map((id) => { const record = recordMap.get(id)!; const review = reviewMap.get(id); return <article key={id}><div><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyLabel[record.strategy]}</span><b>{record.ticker}</b><small>{record.direction === "Long" ? "做多" : "做空"} · {durationText(record.holdingMs)} · {record.fillCount} 笔 Fill</small></div><strong className={d(record[currencyKey]).gte(0) ? "profit" : "loss"}>{d(record[currencyKey]).gte(0) ? "+" : ""}{money(record[currencyKey], displayCurrency)}</strong><div className="detail-review-state">{review ? <><span className={review.ruleViolation ? "violation" : "reviewed"}>{review.ruleViolation ? "有违规" : "已复盘"}</span><small>{review.summary || planAdherenceLabel[review.planAdherence]}</small></> : <Link href="/reviews">待复盘 <ChevronRight size={14}/></Link>}</div><Link className="ticker-link" href={`/trades/${id}`}>查看交易 <ChevronRight size={14}/></Link></article>; }) : <div className="table-empty">当前月份没有可查看的日度记录。</div>}</div></Panel>
    <details className="advanced-panel calendar-methodology"><summary>查看日历统计口径</summary><div className="methodology-grid"><div><b>每日账户盈亏</b><p>默认使用 IBKR Change in NAV：期末净值 − 期初净值 − 入金、出金及账户间转账，包含未平仓持仓的市值变化。</p></div><div><b>完整交易结果</b><p>切换后按仓位归零的平仓日汇总交易净盈亏并扣除佣金；用于检验策略，不与每日账户盈亏混算。</p></div><div><b>更新时间</b><p>只在你按同步按钮时保存 Flex 已生成的报告日。它不是盘中实时数据；周末、休市日不会产生新的日度记录。</p></div></div></details>
  </div>;
}

type Mutate = (action: string, data: unknown, message: string) => Promise<Record<string, unknown>>;
function Badge({ ok, text }: { ok: boolean; text: string }) { return <span className={`connection-badge ${ok ? "ok" : "pending"}`}><span/>{text}</span>; }
function Metric({ label, value, hint, tone = "neutral" }: { label: string; value: string; hint: string; tone?: string }) { return <div className={`metric-card ${tone}`}><span>{label}</span><strong>{value}</strong><small>{hint}</small></div>; }
function Panel({ title, subtitle, children, defaultOpen, collapsible, className = "" }: { title: string; subtitle?: string; children: React.ReactNode; defaultOpen?: boolean; collapsible?: boolean; className?: string }) {
  const secondaryPanel = ["复盘反馈", "完整交易明细", "已完成复盘", "最近 AI / 手工记录", "IBKR 按需同步", "Market Data", "AI 自然语言记录", "备份与导出", "恢复", "最近同步记录", "时间线"].some((label) => title.includes(label));
  const isCollapsible = collapsible ?? secondaryPanel;
  const [open, setOpen] = useState(defaultOpen ?? false);
  if (!isCollapsible) return <section className={`panel static-panel ${className}`}><header><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div></header><div className="panel-body">{children}</div></section>;
  return <section className={`panel drawer-panel ${open ? "open" : "closed"} ${className}`}><header><button className="drawer-toggle" onClick={() => setOpen((current) => !current)} aria-expanded={open}><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div><span>{open ? "收起" : "展开"}<ChevronDown size={16}/></span></button></header>{open && <div className="drawer-body">{children}</div>}</section>;
}

function MarketPriceChart({ state, period, asOf }: { state: AppState; period: DashboardChartPeriod; asOf: Date }) {
  const tickers = useMemo(() => [...new Set(state.marketBars.map((bar) => bar.ticker))], [state.marketBars]);
  const [requestedTicker, setRequestedTicker] = useState(tickers[0] || "");
  const [interval, setInterval] = useState<MarketChartInterval>("1D");
  const ticker = tickers.includes(requestedTicker) ? requestedTicker : tickers[0] || "";
  const bars = useMemo(() => buildMarketChartSeries(filterDashboardPeriod(state.marketBars.filter((bar) => bar.ticker === ticker), period, (bar) => bar.barTime, asOf), interval), [state.marketBars, ticker, interval, period, asOf]);
  const first = bars[0];
  const latest = bars.at(-1);
  const change = first && latest ? d(latest.price).minus(first.price) : new Decimal(0);
  const changePercent = first && !d(first.price).isZero() ? change.div(first.price).mul(100) : new Decimal(0);
  const formatAxis = (value: string) => marketPeriodText(value);
  const periodLabel = dashboardChartPeriods.find((item) => item.value === period)?.label || period;
  return <Panel title="持仓行情" subtitle={`Massive 延迟行情 · ${periodLabel} · ${interval === "1D" ? "日线" : "周线"} · 休市时显示最近有效收盘价`}>
    <div className="market-chart-toolbar">
      <div className="ticker-tabs">{tickers.map((item) => <button key={item} className={item === ticker ? "active" : ""} onClick={() => setRequestedTicker(item)}>{item}</button>)}</div>
      <div className="chart-interval-switch" role="group" aria-label="持仓行情周期"><button className={interval === "1D" ? "active" : ""} onClick={() => setInterval("1D")}>1D</button><button className={interval === "1W" ? "active" : ""} onClick={() => setInterval("1W")}>1W</button></div>
      {latest && <div className="market-last"><span>最新</span><b>{money(latest.price, "USD", 4)}</b><small className={change.gte(0) ? "profit" : "loss"}>{change.gte(0) ? "+" : ""}{number(change, 4)} · {changePercent.gte(0) ? "+" : ""}{number(changePercent, 2)}%</small></div>}
    </div>
    {bars.length ? <>
      <ResponsiveContainer width="100%" height={285}><AreaChart data={bars} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}><defs><linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5eead4" stopOpacity={0.32}/><stop offset="100%" stopColor="#5eead4" stopOpacity={0.02}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="period" minTickGap={48} tickFormatter={formatAxis}/><YAxis domain={["auto", "auto"]} width={64} tickFormatter={(value) => Number(value).toFixed(2)}/><Tooltip labelFormatter={(value) => marketPeriodText(String(value), true)} formatter={(value) => [money(String(value), "USD", 4), "Close"]}/><Area type="monotone" dataKey="price" stroke="#5eead4" strokeWidth={2} fill="url(#priceFill)" dot={bars.length === 1 ? { r: 3 } : false} activeDot={{ r: 4 }}/></AreaChart></ResponsiveContainer>
      <div className="market-freshness"><span className="status-dot"/>数据日期：{latest?.period}<small>同步时间：{dateText(latest?.fetchedAt)} · 成交 Slippage 仍使用 1 分钟 VWAP 估算。</small></div>
    </> : <div className="market-empty"><Activity/><b>等待行情同步</b><span>按“同步账户与行情”后生成价格图和 Slippage。</span></div>}
  </Panel>;
}

function AiRecorder({ configured, mutate, accountMode, compact = false }: { configured: boolean; mutate: Mutate; accountMode: AccountMode; compact?: boolean }) {
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const [preview, setPreview] = useState<AiRecord | null>(null);
  const examples = ["把 NVDA 归为 Satellite，备注：开盘后追价", "记录今天情绪平静，没有 FOMO，也没有违反规则", "把 VT 归为 Core"];
  const parse = async () => {
    setThinking(true); setPreview(null);
    try { const result = await api("/api/ai/record", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, accountMode }) }); setPreview(result.preview as unknown as AiRecord); }
    finally { setThinking(false); }
  };
  const apply = async () => { if (!preview) return; await mutate("applyAiOperations", { operations: preview.operations }, "AI 整理的记录已写入"); setPreview(null); setText(""); };
  return <details className={`ai-recorder ai-recorder-drawer ${compact ? "compact" : ""}`} open={!compact}>
    <summary><div className="ai-title"><div className="ai-orb"><Sparkles/></div><div><span className="eyebrow">AI QUICK RECORD · {accountMode.toUpperCase()}</span><h3>用一句话补充记录</h3><p>自然语言整理为预设，确认后才写入当前账户。</p></div><Badge ok={configured} text={configured ? "已连接" : "待配置"}/></div><ChevronRight size={17}/></summary>
    <div className="ai-recorder-body"><div className="ai-input"><textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="例如：把 NVDA 归为 Satellite，备注开盘跳空后我把 Limit 从 202 改到 204…" rows={compact ? 2 : 4}/><button className="primary-button" disabled={!configured || text.trim().length < 2 || thinking} onClick={() => void parse()}>{thinking ? <RefreshCcw className="spin" size={17}/> : <Sparkles size={17}/>} 整理预览</button></div>
      <div className="preset-row">{examples.map((example) => <button key={example} onClick={() => setText(example)}>{example}</button>)}</div>
      {!configured && <div className="inline-hint">在“数据与设置”配置 OPENCODE_ZEN_API_KEY 后即可使用；其他记录功能不受影响。</div>}
      {preview && <div className="ai-preview"><div><Check size={20}/><span><b>{preview.summary}</b><small>{preview.operations.length} 项待写入操作</small></span></div><ul>{preview.operations.map((operation, index) => <li key={index}>{operation.kind === "update_trade" ? `更新 ${operation.tradeId || operation.ticker}：${operation.strategy ? strategyLabel[operation.strategy] : ""} ${operation.note}` : operation.kind === "update_price" ? `更新 ${operation.ticker} 价格为 ${operation.price}` : `记录 ${operation.journalDate || "今天"}：${operation.journalSummary || operation.note}`}</li>)}</ul><div><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" onClick={() => void apply()}><Check size={16}/> 确认写入</button></div></div>}
    </div>
  </details>;
}

function Transactions({ state, syncing, sync, mutate }: { state: AppState; syncing: boolean; sync: () => Promise<void>; mutate: Mutate }) {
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
    <section className="workspace-hero records-hero"><div><span className="eyebrow">EXECUTION LEDGER</span><h2>成交自动归组成完整交易</h2><p>分批加仓、减仓保持在同一个持仓周期；仓位再次回到零时才算一笔完整交易。</p></div><button className="sync-main-button compact-sync-button" disabled={syncing} onClick={() => void sync()}>{syncing ? <RefreshCcw className="spin"/> : <RefreshCcw/>}<span><b>{syncing ? "正在同步" : "同步 IBKR 成交"}</b><small>只在你点击时更新</small></span></button></section>
    <section className="workspace-chart-grid records-overview-grid">
      <Panel title="成交量按标的" subtitle="按绝对成交股数 · 前 6 个" className="records-volume-panel">{volumeByTicker.length ? <ResponsiveContainer width="100%" height={184}><BarChart data={volumeByTicker} layout="vertical" margin={{ top: 3, right: 18, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" domain={volumeDomain}/><YAxis dataKey="ticker" type="category" width={54}/><Tooltip formatter={(value) => [number(String(value), 2), "成交股数"]}/><Bar dataKey="volume" fill="#5ea7ff" radius={[0,5,5,0]} barSize={20}><LabelList dataKey="volume" content={<HorizontalBarValueLabel digits={4} showPositiveSign={false} suffix=" 股"/>}/></Bar></BarChart></ResponsiveContainer> : <div className="compact-chart-empty"><Activity/><span>同步后生成成交量分布</span></div>}</Panel>
      <Panel title="执行覆盖" subtitle="归组与 1 分钟 VWAP 基准" className="records-quality-panel"><div className="dashboard-inline-stats two-by-two"><div><span>完整交易</span><b>{completedCycles}</b></div><div><span>持仓中</span><b>{lifecycleSummaries.length - completedCycles}</b></div><div><span>VWAP 覆盖</span><b>{coveragePercent}%</b></div><div><span>买贵成交</span><b className={adverseRows.length ? "loss" : "profit"}>{adverseRows.length}</b></div></div><div className="coverage-visual"><div><span>Slippage 可计算</span><b>{slippageRows.length} / {state.executions.length} 笔</b></div><div className="coverage-track"><span style={{ width: `${coveragePercent}%` }}/></div><small>{splitRequired ? `${splitRequired} 笔反手成交需要拆分` : "没有待拆分的反手成交"}</small></div></Panel>
    </section>
    <Panel title={mode === "lifecycles" ? "完整交易" : "成交明细"} subtitle={mode === "lifecycles" ? `${lifecycleRows.length} 个持仓周期` : `${fillRows.length} 笔 Fill`} className="records-table-panel">
      <div className="records-toolbar"><div className="view-toggle" role="group" aria-label="交易记录视图"><button className={mode === "lifecycles" ? "active" : ""} onClick={() => setMode("lifecycles")}>完整交易</button><button className={mode === "fills" ? "active" : ""} onClick={() => setMode("fills")}>成交明细</button></div><div className="table-tools"><div className="search"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={mode === "lifecycles" ? "搜索 Ticker、策略、Trade ID" : "搜索 Ticker、Trade ID、Execution ID"}/></div>{mode === "fills" && <select value={side} onChange={(event) => setSide(event.target.value)}><option>All</option><option>BUY</option><option>SELL</option></select>}</div></div>
      {mode === "lifecycles" ? <LifecycleTable state={state} rows={lifecycleRows}/> : <TransactionTable rows={fillRows}/>} 
    </Panel>
    <details className="advanced-panel"><summary>需要时手工补一笔成交</summary><ManualFill state={state} mutate={mutate}/></details>
  </div>;
}

function LifecycleTable({ state, rows }: { state: AppState; rows: AppState["trades"] }) {
  return <div className="table-wrap lifecycle-table"><table><thead><tr><th>标的 / 策略</th><th>方向</th><th>持仓周期</th><th>成交</th><th>状态</th><th>当前数量</th><th>完整交易盈亏</th></tr></thead><tbody>{rows.map((trade) => {
    const fills = state.executions.filter((fill) => fill.tradeId === trade.id);
    const lifecycle = summarizeLifecycle(fills);
    const mark = state.priceMarks.find((item) => item.ticker === trade.ticker);
    const position = calculatePosition(fills, mark?.price);
    const pnlHkd = d(position.realized).plus(position.unrealized || 0).mul(mark?.fxRate || trade.fxRate);
    return <tr key={trade.id}><td><Link className="ticker-link" href={`/trades/${trade.id}`}>{trade.ticker}</Link><small>{strategyLabel[trade.strategy]} · {trade.id}</small>{lifecycle.crossedZero && <span className="lifecycle-warning">反手成交 · 需拆分</span>}</td><td>{lifecycle.direction === "Long" ? "做多" : "做空"}</td><td>{dateText(lifecycle.openedAt)}<small>{lifecycle.status === "closed" ? `结束 ${dateText(lifecycle.closedAt)} · ${holdingDuration(lifecycle.openedAt, lifecycle.closedAt)}` : `持仓中 · ${holdingDuration(lifecycle.openedAt)}`}</small></td><td>{fills.length} 笔</td><td><span className={`status ${lifecycle.status}`}>{lifecycle.status === "open" ? "持仓中" : "已完成"}</span></td><td className="mono">{number(lifecycle.quantity)}</td><td className={pnlHkd.gte(0) ? "profit mono" : "loss mono"}>{money(pnlHkd)}<small>{position.unrealized !== null && !d(lifecycle.quantity).isZero() ? "已实现 + 未实现" : "已实现净佣金"}</small></td></tr>;
  })}</tbody></table>{rows.length === 0 && <div className="table-empty">还没有完整交易。同步 IBKR 后会自动生成。</div>}</div>;
}

function TransactionTable({ rows }: { rows: AppState["executions"] }) { return <div className="table-wrap"><table><thead><tr><th>时间</th><th>Ticker</th><th>方向</th><th>数量</th><th>成交价</th><th>佣金</th><th>执行结果 / 股</th><th>来源</th></tr></thead><tbody>{rows.map((fill) => { const slip = calculateSlippage(fill); const signed = slip.perShare === null ? null : d(slip.perShare); const adverse = signed?.gt(0) ?? false; const improved = signed?.lt(0) ?? false; return <tr key={fill.id}><td>{dateText(fill.executedAtUtc)}<small>{fill.id}</small></td><td><Link className="ticker-link" href={`/trades/${fill.tradeId}`}>{fill.ticker}</Link><small>{fill.tradeId}</small></td><td><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span></td><td>{number(fill.quantity)}</td><td>{money(fill.fillPrice, "USD", 4)}</td><td>{money(fill.commission, "USD", 6)}</td><td className={signed === null ? "muted" : adverse ? "loss" : "profit"}>{signed === null ? "待行情" : adverse ? `滑点 ${money(signed, "USD", 4)}` : improved ? `改善 ${money(signed.abs(), "USD", 4)}` : "无滑点"}<small>{fill.benchmarkSource?.includes("vwap") ? "1m VWAP 估算" : fill.benchmarkSource || ""}</small></td><td>{fill.notes.includes("IBKR") ? "IBKR" : "手工"}</td></tr>; })}</tbody></table>{rows.length === 0 && <div className="table-empty">还没有成交。配置 IBKR 后按“同步”即可。</div>}</div>; }

function ManualFill({ state, mutate }: { state: AppState; mutate: Mutate }) {
  const first = state.trades[0];
  const [form, setForm] = useState({ id: "", tradeId: first?.id || "", orderId: "", executedAtUtc: new Date().toISOString().slice(0, 16), side: "BUY", quantity: "", fillPrice: "", commission: "0", fxRate: state.settings.defaultFxRate });
  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: FormEvent) => { event.preventDefault(); await mutate("createExecution", { ...form, executedAtUtc: new Date(form.executedAtUtc).toISOString(), orderType: "LMT", tif: "DAY", plannedPrice: null, finalLimitPrice: null, bid: null, ask: null, exchange: "", notes: "手工补录" }, "成交已补录"); setForm((current) => ({ ...current, id: "", orderId: "", quantity: "", fillPrice: "", commission: "0" })); };
  return <form className="quick-form" onSubmit={submit}><label>Trade<select value={form.tradeId} onChange={(event) => set("tradeId", event.target.value)}>{state.trades.map((trade) => <option key={trade.id} value={trade.id}>{trade.ticker} · {trade.id}</option>)}</select></label><label>方向<select value={form.side} onChange={(event) => set("side", event.target.value)}><option>BUY</option><option>SELL</option></select></label><label>Execution ID<input required value={form.id} onChange={(event) => set("id", event.target.value)}/></label><label>Order ID<input required value={form.orderId} onChange={(event) => set("orderId", event.target.value)}/></label><label>UTC 时间<input required type="datetime-local" value={form.executedAtUtc} onChange={(event) => set("executedAtUtc", event.target.value)}/></label><label>数量<input required type="number" step="any" value={form.quantity} onChange={(event) => set("quantity", event.target.value)}/></label><label>成交价 USD<input required type="number" step="any" value={form.fillPrice} onChange={(event) => set("fillPrice", event.target.value)}/></label><label>佣金 USD<input required type="number" step="any" value={form.commission} onChange={(event) => set("commission", event.target.value)}/></label><button className="primary-button">保存</button></form>;
}

function PositionPriceChart({ ticker, bars, averageCost, currentPrice, interval }: { ticker: string; bars: AppState["marketBars"]; averageCost: Decimal.Value; currentPrice?: Decimal.Value | null; interval: MarketChartInterval }) {
  const cost = Number(averageCost);
  const current = currentPrice === null || currentPrice === undefined ? null : Number(currentPrice);
  const series = buildMarketChartSeries(bars, interval).map((point) => ({ time: point.period, price: point.price }));
  const values = [...series.map((row) => row.price), ...(current === null ? [] : [current])].filter(Number.isFinite);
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
  const chartSeries = series.map((row) => ({ ...row, chartPrice: useCompressedAxis ? toCompressedPrice(row.price) : row.price }));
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
  if (!series.length || current === null) return <div className="position-price-empty"><ChartNoAxesCombined/><span>等待 {ticker} 行情同步</span></div>;
  return <div className="position-price-chart"><div className="position-price-labels"><small className={useCompressedAxis ? "compressed" : ""}>{useCompressedAxis ? "分段 Y 轴 · ∿ 空白价格区间已压缩" : `线性 Y 轴 · ${interval === "1D" ? "日线" : "周线"}`}</small><span className="entry"><i/>平均买入（含费） <b>{money(cost, "USD", 4)}</b></span><span className="current"><i/>当前价格 <b>{money(current, "USD", 4)}</b></span></div><ResponsiveContainer width="100%" height={188}><AreaChart data={chartSeries} margin={{ top: 14, right: 8, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="time" minTickGap={58} tickFormatter={formatTime}/><YAxis domain={domain} ticks={useCompressedAxis ? axisTickPairs.map((item) => item.position) : undefined} width={56} tickFormatter={formatAxisTick}/><Tooltip labelFormatter={(value) => String(value)} formatter={(value, _name, item) => [money((item.payload as { price?: number } | undefined)?.price ?? String(value), "USD", 4), `${ticker} 价格`]}/>{breakMarker !== null && <ReferenceLine y={breakMarker} stroke="#748194" strokeDasharray="2 4" strokeWidth={1} label={{ value: "∿ 压缩区间", position: "insideLeft", fill: "#748194", fontSize: 8 }}/>}<ReferenceLine y={chartCost} stroke="#eab464" strokeDasharray="5 4" strokeWidth={1.4} label={{ value: `买入 ${cost.toFixed(4)}`, position: costBelowMarket ? "insideTopLeft" : "insideBottomLeft", fill: "#eab464", fontSize: 9 }}/><ReferenceLine y={chartCurrent ?? undefined} stroke="#5ea7ff" strokeDasharray="2 3" strokeWidth={1.4} label={{ value: `现价 ${current.toFixed(4)}`, position: currentPosition > 0.8 ? "insideBottomRight" : "insideTopRight", fill: "#5ea7ff", fontSize: 9 }}/><Area type="monotone" dataKey="chartPrice" baseValue={useCompressedAxis ? marketDisplayMinimum : "dataMin"} stroke="#5ea7ff" strokeWidth={2} fill="#5ea7ff" fillOpacity={0.09} dot={false} activeDot={{ r: 4 }} isAnimationActive={false}/></AreaChart></ResponsiveContainer></div>;
}

function Positions({ state, mutate }: { state: AppState; mutate: Mutate }) {
  const a = analytics(state);
  const currency = detectAccountCurrency(state);
  const [search, setSearch] = useState("");
  const [chartInterval, setChartInterval] = useState<MarketChartInterval>("1D");
  const allRows = a.positions.filter((item) => !d(item.quantity).isZero());
  const rows = allRows.filter((item) => `${item.trade.ticker} ${item.trade.id}`.toLowerCase().includes(search.toLowerCase()));
  const palette = ["#5ea7ff", "#41c7a5", "#eab464", "#a98be8", "#f06f7f"];
  const allocation = allRows.map((item, index) => ({ ticker: item.trade.ticker, value: item.marketValueHkd.abs().toDecimalPlaces(2).toNumber(), color: palette[index % palette.length] })).filter((item) => item.value > 0).sort((left, right) => right.value - left.value);
  const grossValue = allocation.reduce((sum, item) => sum.plus(item.value), new Decimal(0));
  const totalUnrealized = allRows.reduce((sum, item) => sum.plus(item.unrealizedHkd), new Decimal(0));
  return <div className="page-stack workspace-page positions-page"><section className="workspace-hero positions-hero"><div><span className="eyebrow">OPEN POSITIONS</span><h2>持仓结构与逐仓价格</h2><p>上方查看持仓占比；下方每个持仓独占一行，左侧是数据，右侧直接比较平均买入价和当前价格。</p></div><div className="workspace-hero-summary"><span>未实现盈亏</span><b className={totalUnrealized.gte(0) ? "profit" : "loss"}>{money(totalUnrealized, currency)}</b><small>{allRows.length} 个持仓</small></div></section>{allRows.length ? <Panel title="持仓占比" subtitle={`按持仓市值绝对值 · ${currency}`} className="position-allocation-panel"><div className="position-allocation-visual"><div className="position-allocation-donut"><ResponsiveContainer width="100%" height={214}><PieChart><Pie data={allocation} dataKey="value" nameKey="ticker" innerRadius={66} outerRadius={94} paddingAngle={3} stroke="none" isAnimationActive={false}>{allocation.map((item) => <Cell key={item.ticker} fill={item.color}/>)}</Pie><Tooltip formatter={(value) => [money(String(value), currency), "持仓市值"]}/></PieChart></ResponsiveContainer><div><b>{money(grossValue, currency)}</b><span>总持仓市值</span></div></div><div className="position-allocation-legend">{allocation.map((item) => <div key={item.ticker}><span style={{ background: item.color }}/><b>{item.ticker}</b><strong>{grossValue.isZero() ? "—" : `${d(item.value).div(grossValue).mul(100).toDecimalPlaces(1)}%`}</strong><small>{money(item.value, currency)}</small></div>)}</div></div></Panel> : null}<div className="section-heading positions-heading"><div><h2>逐项持仓</h2><p>平均买入线与当前价格线直接标在行情图中</p></div><div className="positions-heading-actions"><div className="chart-interval-switch" role="group" aria-label="持仓行情周期"><button className={chartInterval === "1D" ? "active" : ""} onClick={() => setChartInterval("1D")}>1D</button><button className={chartInterval === "1W" ? "active" : ""} onClick={() => setChartInterval("1W")}>1W</button></div><div className="search slim"><Search size={16}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索 Ticker"/></div></div></div>{rows.length ? <div className="position-list">{rows.map((item) => <article key={item.trade.id} className="position-row"><section className="position-row-data"><header><div><Link href={`/trades/${item.trade.id}`}>{item.trade.ticker}</Link><small>{item.trade.name}</small></div><div><b className={item.unrealizedHkd.gte(0) ? "profit" : "loss"}>{item.mark ? money(item.unrealizedHkd, currency) : "—"}</b><span className={`status ${item.trade.status}`}>{item.trade.status === "open" ? "持仓中" : item.trade.status}</span></div></header><dl className="position-facts"><div><dt>数量</dt><dd>{number(item.quantity)} 股</dd></div><div><dt>持仓市值</dt><dd>{money(item.marketValueHkd, currency)}</dd></div><div><dt>平均买入（含费）</dt><dd>{money(item.averageCost, "USD", 4)}</dd></div><div><dt>当前价格</dt><dd>{item.mark ? money(item.mark.price, "USD", 4) : "未同步"}</dd></div></dl><StrategyPicker trade={item.trade} mutate={mutate}/><footer>价格来源：{item.mark?.source || "未记录"} · {dateText(item.mark?.markedAt)}</footer></section><section className="position-row-chart"><header><div><b>{item.trade.ticker} 价格</b><small>Massive · {chartInterval === "1D" ? "日线" : "周线"} · USD</small></div><span className={item.mark && d(item.mark.price).gte(item.averageCost) ? "profit" : "loss"}>{item.mark ? `${d(item.mark.price).minus(item.averageCost).gte(0) ? "+" : ""}${number(d(item.mark.price).minus(item.averageCost), 4)}` : "—"}</span></header><PositionPriceChart ticker={item.trade.ticker} bars={state.marketBars.filter((bar) => bar.ticker === item.trade.ticker)} averageCost={item.averageCost} currentPrice={item.mark?.price} interval={chartInterval}/></section></article>)}</div> : <div className="empty-state panel"><WalletCards size={30}/><b>{allRows.length ? "没有匹配的持仓" : "还没有持仓"}</b><p>{allRows.length ? "换一个 Ticker 搜索。" : "同步 IBKR 后会自动出现。"}</p></div>}</div>;
}

function StrategyPicker({ trade, mutate }: { trade: Trade; mutate: Mutate }) { return <div className="strategy-picker"><span>快速分类</span><div>{strategies.map((strategy) => <button key={strategy} className={trade.strategy === strategy ? "active" : ""} onClick={() => void mutate("quickClassify", { tradeId: trade.id, strategy }, `${trade.ticker} 已分类为 ${strategyLabel[strategy]}`)}>{strategyLabel[strategy]}</button>)}</div></div>; }

function ReviewCenter({ state, ai, mutate, accountMode }: { state: AppState; ai: IntegrationStatus; mutate: Mutate; accountMode: AccountMode }) {
  const records = useMemo(() => buildPerformanceRecords(state.trades, state.executions).filter((record) => !record.ambiguous).sort((a, b) => b.closedAt.localeCompare(a.closedAt)), [state.trades, state.executions]);
  const reviewMap = new Map(state.reviews.map((review) => [review.tradeId, review]));
  const pending = records.filter((record) => !reviewMap.has(record.id));
  const completed = records.filter((record) => reviewMap.has(record.id));
  const insights = summarizeReviewInsights(records, state.reviews);
  const [showDemo, setShowDemo] = useState(records.length === 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const activeId = records.some((record) => record.id === editingId) ? editingId : null;
  const mistakeChartData = insights.mistakeRanking.slice(0, 6).map((item) => ({ name: item.tag, value: item.count }));
  const lossQualityData = [{ name: "正常亏损", value: insights.normalLossCount }, { name: "违规亏损", value: insights.violationLossCount }];

  return <div className="page-stack workspace-page review-center">
    <section className="review-hero"><div><span className="eyebrow">POST-TRADE REVIEW</span><h2>仓位归零后，用一分钟留下真正有用的教训</h2><p>不写长表单：选退出原因、执行质量和行为标签，或直接让 AI 把一句话整理成复盘。</p><div className="performance-source"><span className={showDemo ? "demo" : "real"}>{showDemo ? "示例预览" : `${accountMode.toUpperCase()} 真实数据`}</span><small>{showDemo ? "虚拟复盘，不写入数据库" : `${records.length} 笔已平仓完整交易`}</small></div></div><div className="data-mode-switch" role="group" aria-label="复盘数据模式"><button className={!showDemo ? "active" : ""} onClick={() => setShowDemo(false)}>真实数据 <small>{records.length}</small></button><button className={showDemo ? "active" : ""} onClick={() => setShowDemo(true)}>示例预览</button></div></section>
    {showDemo ? <DemoReviewPreview/> : <>
      <section className="metric-grid review-metrics"><Metric label="待复盘" value={String(insights.pendingCount)} hint="平仓后自动进入" tone={insights.pendingCount ? "negative" : "positive"}/><Metric label="复盘覆盖" value={`${number(insights.completionRate * 100, 0)}%`} hint={`${insights.reviewedCount} / ${records.length} 笔已完成`}/><Metric label="按计划执行" value={insights.reviewedCount ? `${number(insights.planAdherenceRate * 100, 0)}%` : "—"} hint="只统计已复盘交易" tone={insights.planAdherenceRate >= .7 ? "positive" : "neutral"}/><Metric label="违规亏损" value={String(insights.violationLossCount)} hint={`正常亏损 ${insights.normalLossCount} 笔`} tone={insights.violationLossCount ? "negative" : "positive"}/></section>
      {records.length === 0 ? <section className="empty-state panel review-empty"><ClipboardCheck size={34}/><b>还没有已平仓交易</b><p>仓位归零后会自动进入待复盘，不需要手动建立任务。</p><button className="primary-button" onClick={() => setShowDemo(true)}>查看示例复盘</button></section> : <>
        <Panel title="待复盘" subtitle={pending.length ? `${pending.length} 笔 · 完成一次通常不到一分钟` : "已全部完成"}><div className="review-queue">{pending.map((record) => <article className={activeId === record.id ? "active" : ""} key={record.id}><div className="review-trade-head"><div><b>{record.ticker}</b><span className="strategy-pill" style={{ borderColor: colors[record.strategy] }}>{strategyLabel[record.strategy]}</span><small>{shortDate(record.closedAt)} 平仓 · {durationText(record.holdingMs)}</small></div><div><strong className={d(record.pnlUsd).gte(0) ? "profit" : "loss"}>{d(record.pnlUsd).gte(0) ? "+" : ""}{money(record.pnlUsd, "USD")}</strong><button className="secondary-button" onClick={() => setEditingId(activeId === record.id ? null : record.id)}>{activeId === record.id ? "收起" : "开始复盘"}</button></div></div>{activeId === record.id && <QuickReviewForm key={record.id} record={record} configured={ai.configured} mutate={mutate} accountMode={accountMode} onSaved={() => setEditingId(null)}/>}</article>)}{pending.length === 0 && <div className="queue-complete"><Check size={24}/><span><b>没有积压</b><small>下一笔交易平仓后会自动出现在这里。</small></span></div>}</div></Panel>
        <section className="review-insight-grid workspace-chart-grid"><Panel title="重复错误" subtitle="出现次数最多的行为 · 前 6 个">{mistakeChartData.length ? <ResponsiveContainer width="100%" height={190}><BarChart data={mistakeChartData} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={82}/><Tooltip formatter={(value) => [`${value} 次`, "出现次数"]}/><Bar dataKey="value" fill="#eab464" radius={[0,5,5,0]}/></BarChart></ResponsiveContainer> : <div className="compact-chart-empty"><ClipboardCheck/><span>完成几笔复盘后自动生成错误排序</span></div>}</Panel><Panel title="亏损质量" subtitle="区分正常亏损与规则偏离"><ResponsiveContainer width="100%" height={190}><BarChart data={lossQualityData} layout="vertical" margin={{ top: 16, right: 12, left: 0, bottom: 16 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={70}/><Tooltip formatter={(value) => [`${value} 笔`, "亏损交易"]}/><Bar dataKey="value" radius={[0,5,5,0]}>{lossQualityData.map((row) => <Cell key={row.name} fill={row.name === "违规亏损" ? "#f06f7f" : "#5ea7ff"}/>)}</Bar></BarChart></ResponsiveContainer></Panel></section>
        <Panel title="已完成复盘" subtitle={`${completed.length} 笔 · 可随时修改`}><div className="completed-reviews">{completed.map((record) => { const review = reviewMap.get(record.id)!; const mistakes = parseReviewTags(review.mistakeTags); return <article key={record.id}><div><Link href={`/trades/${record.id}`}>{record.ticker}</Link><small>{shortDate(record.closedAt)} · {exitReasonLabel[review.exitReason as keyof typeof exitReasonLabel] || review.exitReason}</small></div><div className="review-tags"><span>{planAdherenceLabel[review.planAdherence]}</span><span>{review.emotionTag}</span>{review.ruleViolation && <span className="danger">有违规</span>}{mistakes.slice(0, 2).map((tag) => <span className="warning" key={tag}>{tag}</span>)}</div><p>{review.summary || review.coreLearning || "已完成快速复盘"}</p><button className="secondary-button" onClick={() => setEditingId(activeId === record.id ? null : record.id)}>编辑</button>{activeId === record.id && <QuickReviewForm key={`edit-${record.id}`} record={record} review={review} configured={ai.configured} mutate={mutate} accountMode={accountMode} onSaved={() => setEditingId(null)}/>}</article>; })}{completed.length === 0 && <div className="table-empty">还没有已完成复盘。</div>}</div></Panel>
      </>}
    </>}
  </div>;
}

function DemoReviewPreview() {
  return <><section className="metric-grid review-metrics"><Metric label="待复盘" value="2" hint="平仓后自动进入" tone="negative"/><Metric label="复盘覆盖" value="80%" hint="8 / 10 笔已完成"/><Metric label="按计划执行" value="75%" hint="6 / 8 笔" tone="positive"/><Metric label="违规亏损" value="1" hint="正常亏损 2 笔" tone="negative"/></section><div className="demo-review-banner"><span>虚拟示例 · 不写入账户</span><b>示例：TSLA Swing 交易复盘</b><p>“止损退出，开盘追高有 FOMO，没完全按计划；做得好的是发现错误后按止损离场。”</p></div><section className="review-demo-grid"><Panel title="AI 整理结果" subtitle="一句自然语言自动映射为预设"><div className="demo-review-form"><label>退出原因<div><span className="selected">止损</span></div></label><label>计划执行<div><span>部分偏离</span></div></label><label>整体执行质量<div className="quality-demo"><span/><span/><span className="active"/><span/><span/></div></label><label>情绪<div><span className="warning">FOMO</span></div></label><label>错误标签<div><span className="warning">追价 / FOMO</span><span className="warning">未按计划</span></div></label><label>做得好<div><span className="good">止损果断</span></div></label></div></Panel><Panel title="结果如何进入 Dashboard" subtitle="复盘和盈亏自动关联"><div className="demo-feedback-flow"><div><span>这是一笔亏损</span><b className="loss">USD -70.00</b></div><ChevronRight/><div><span>且有计划偏离</span><b>违规亏损 +1</b></div><ChevronRight/><div><span>重复行为</span><b>追价 / FOMO</b></div></div><p className="demo-note">真实交易平仓后会自动出现在“待复盘”。你只需点选，或说一句话让 OpenCode Zen 预填，再确认保存。</p></Panel></section></>;
}

function QuickReviewForm({ record, review, configured, mutate, accountMode, onSaved }: { record: PerformanceRecord; review?: AppState["reviews"][number]; configured: boolean; mutate: Mutate; accountMode: AccountMode; onSaved: () => void }) {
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
    } catch (error) { setAiError(error instanceof Error ? error.message : "AI 解析失败"); }
    finally { setThinking(false); }
  };
  const save = async () => {
    setSaving(true);
    try { await mutate("saveQuickReview", form, `${record.ticker} 复盘已保存`); onSaved(); }
    catch { /* mutate already shows the error */ }
    finally { setSaving(false); }
  };
  return <div className="quick-review-form"><div className="review-ai-box"><div><Sparkles size={17}/><span><b>让 AI 预填</b><small>只整理你说的事实，保存前仍由你确认</small></span></div><div><textarea rows={2} value={aiText} onChange={(event) => setAiText(event.target.value)} placeholder={`例如：${record.ticker} 止损退出，开盘追高有点 FOMO，没完全按计划，但止损很果断`}/><button className="secondary-button" disabled={!configured || thinking || aiText.trim().length < 2} onClick={() => void parseAi()}>{thinking ? <RefreshCcw className="spin" size={15}/> : <Sparkles size={15}/>} AI 预填</button></div>{!configured && <small>OpenCode Zen 未连接，仍可直接点选保存。</small>}{aiError && <small className="loss">{aiError}</small>}</div><div className="quick-review-fields"><fieldset><legend>退出原因</legend><div className="chip-select">{exitReasons.map((value) => <button key={value} className={form.exitReason === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, exitReason: value }))}>{exitReasonLabel[value]}</button>)}</div></fieldset><fieldset><legend>计划执行</legend><div className="chip-select">{planAdherenceOptions.map((value) => <button key={value} className={form.planAdherence === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, planAdherence: value }))}>{planAdherenceLabel[value]}</button>)}</div></fieldset><fieldset><legend>整体执行质量</legend><div className="quality-select">{[1,2,3,4,5].map((value) => <button key={value} className={form.quality === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, quality: value }))}>{value}</button>)}</div></fieldset><fieldset><legend>情绪</legend><div className="chip-select">{emotionTags.map((value) => <button key={value} className={form.emotionTag === value ? "active" : ""} onClick={() => setForm((current) => ({ ...current, emotionTag: value }))}>{value}</button>)}</div></fieldset><fieldset className="wide"><legend>错误标签 · 可多选</legend><div className="chip-select warning">{mistakeTagOptions.map((value) => <button key={value} className={form.mistakeTags.includes(value) ? "active" : ""} onClick={() => toggle("mistakeTags", value)}>{value}</button>)}</div></fieldset><fieldset className="wide"><legend>做得好 · 可多选</legend><div className="chip-select good">{strengthTagOptions.map((value) => <button key={value} className={form.strengthTags.includes(value) ? "active" : ""} onClick={() => toggle("strengthTags", value)}>{value}</button>)}</div></fieldset><label className="review-summary wide">一句话总结<textarea rows={2} value={form.summary} maxLength={1000} onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value }))} placeholder="可留空；记录下一次真正要改变的事"/></label><button className={`violation-toggle wide ${form.ruleViolation ? "active" : ""}`} onClick={() => setForm((current) => ({ ...current, ruleViolation: !current.ruleViolation }))}><span>{form.ruleViolation ? <Check size={15}/> : null}</span><div><b>这次有明确违反自己的规则</b><small>亏损本身不是错误；只有确认有违规时才勾选</small></div></button></div><div className="quick-review-actions"><small>{form.mistakeTags.length} 个错误标签 · {form.strengthTags.length} 个优点标签</small><button className="primary-button" disabled={saving} onClick={() => void save()}>{saving ? <RefreshCcw className="spin" size={16}/> : <Check size={16}/>} {review ? "更新复盘" : "保存复盘"}</button></div></div>;
}

function RecordCenter({ state, ai, mutate, accountMode }: { state: AppState; ai: IntegrationStatus; mutate: Mutate; accountMode: AccountMode }) {
  const recentEvents = state.events.filter((event) => ["ai_note", "classification", "sync"].includes(event.type)).slice(0, 20);
  const distribution = [{ name: "AI 备注", value: recentEvents.filter((event) => event.type === "ai_note").length }, { name: "快速分类", value: recentEvents.filter((event) => event.type === "classification").length }, { name: "同步记录", value: recentEvents.filter((event) => event.type === "sync").length }];
  return <div className="page-stack workspace-page journal-page"><section className="workspace-hero journal-hero"><div><span className="eyebrow">AI JOURNAL</span><h2>一句话补充交易上下文</h2><p>OpenCode Zen 只负责把自然语言整理为预设操作；你确认后才会写入当前账户。</p></div><div className="workspace-hero-summary"><span>最近记录</span><b>{recentEvents.length}</b><small>{ai.configured ? `已连接 · ${ai.model}` : "OpenCode Zen 待配置"}</small></div></section><section className="workspace-chart-grid journal-workspace-grid"><AiRecorder configured={ai.configured} mutate={mutate} accountMode={accountMode}/><Panel title="记录分布" subtitle="最近 20 项操作" className="journal-distribution-panel"><ResponsiveContainer width="100%" height={190}><BarChart data={distribution} layout="vertical" margin={{ top: 12, right: 12, left: 0, bottom: 12 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={68}/><Tooltip formatter={(value) => [`${value} 项`, "记录"]}/><Bar dataKey="value" fill="#5ea7ff" radius={[0,5,5,0]}/></BarChart></ResponsiveContainer></Panel></section><Panel title="最近 AI / 手工记录" subtitle="按时间排列"><div className="event-list">{recentEvents.map((event) => { const trade = state.trades.find((item) => item.id === event.tradeId); return <Link href={`/trades/${event.tradeId}`} key={event.id}><span className="event-icon"><Sparkles size={15}/></span><div><b>{trade?.ticker || accountMode.toUpperCase()} · {event.title}</b><p>{event.description}</p><small>{dateText(event.occurredAt)}</small></div><ChevronRight size={16}/></Link>; })}{!recentEvents.length && <div className="table-empty">还没有 AI、分类或同步记录。</div>}</div></Panel></div>;
}

function DataSettings({ state, allState, ibkr, ai, mutate, accountMode }: { state: AppState; allState: AppState; ibkr: IntegrationStatus; ai: IntegrationStatus; mutate: Mutate; accountMode: AccountMode }) {
  const currency = detectAccountCurrency(state);
  const exportJson = () => download(`trade-record-backup-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify({ schemaVersion: 1, exportedAt: new Date().toISOString(), settings: allState.settings, trades: allState.trades, orders: allState.orders, executions: allState.executions, reviews: allState.reviews, journals: allState.journals, priceMarks: allState.priceMarks, events: allState.events, attachments: allState.attachments, syncRuns: allState.syncRuns, accountSnapshots: allState.accountSnapshots, dailyAccountPerformance: allState.dailyAccountPerformance, marketBars: allState.marketBars }, null, 2), "application/json");
  const exportCsv = () => { const fields = ["id","tradeId","orderId","ticker","executedAtUtc","side","quantity","fillPrice","benchmarkPrice","benchmarkSource","commission","exchange","fxRate","notes"]; const lines = [fields.join(","), ...state.executions.map((row) => fields.map((field) => csvEscape((row as unknown as Record<string, unknown>)[field])).join(","))]; download(`ibkr-${accountMode}-trades-${new Date().toISOString().slice(0,10)}.csv`, lines.join("\n"), "text/csv"); };
  const restore = async (file: File) => { if (!confirm("恢复会替换当前业务数据，确认继续？")) return; await mutate("restoreBackup", JSON.parse(await file.text()), "备份已恢复"); };
  const assetData = [{ name: "完整交易", value: state.trades.length }, { name: "成交", value: state.executions.length }, { name: "复盘", value: state.reviews.length }, { name: "价格标记", value: state.priceMarks.length }, { name: "日度盈亏", value: state.dailyAccountPerformance.length }];
  return <div className="page-stack workspace-page data-settings-page"><section className="workspace-hero data-hero"><div><span className="eyebrow">DATA & CONNECTIONS</span><h2>连接状态与本地数据资产</h2><p>核心数据由 IBKR、Massive 和 OpenCode Zen 分工提供；连接说明、备份与恢复保持按需展开。</p></div><div className="workspace-hero-summary"><span>当前账户</span><b>{accountMode.toUpperCase()}</b><small>IBKR 本位币 · {currency}{state.syncRuns[0] ? ` · 最近同步 ${dateText(state.syncRuns[0].completedAt || state.syncRuns[0].startedAt)}` : " · 等待首次同步"}</small></div></section><section className="workspace-chart-grid data-overview-grid"><Panel title="数据资产" subtitle={`${accountMode.toUpperCase()} 账户当前记录`} className="data-assets-panel"><ResponsiveContainer width="100%" height={190}><BarChart data={assetData} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis dataKey="name" type="category" width={70}/><Tooltip formatter={(value) => [`${value} 项`, "记录"]}/><Bar dataKey="value" fill="#5ea7ff" radius={[0,5,5,0]}/></BarChart></ResponsiveContainer></Panel><Panel title="连接状态" subtitle="按需同步，不会自动提交订单" className="connection-overview-panel"><div className="connection-overview-list"><div><span className={`connection-orb ${ibkr.configured ? "ok" : "pending"}`}/><div><b>IBKR Flex</b><small>{ibkr.configured ? "LIVE / PAPER 已配置" : "等待 Token 与 Query ID"}</small></div><Badge ok={ibkr.configured} text={ibkr.configured ? "可同步" : "待配置"}/></div><div><span className={`connection-orb ${ibkr.marketDataConfigured ? "ok" : "pending"}`}/><div><b>Massive Market Data</b><small>历史分钟行情与 VWAP</small></div><Badge ok={Boolean(ibkr.marketDataConfigured)} text={ibkr.marketDataConfigured ? "已连接" : "待配置"}/></div><div><span className={`connection-orb ${ai.configured ? "ok" : "pending"}`}/><div><b>OpenCode Zen</b><small>{ai.model || "自然语言记录"}</small></div><Badge ok={ai.configured} text={ai.configured ? "已连接" : "待配置"}/></div></div></Panel></section><section className="settings-grid"><Panel title="IBKR 按需同步" subtitle="Flex Web Service"><div className="setup-status"><Badge ok={ibkr.configured} text={ibkr.configured ? "已配置" : "尚未配置"}/><p>需要两个值：Flex Web Service Token 和 Query ID。App 不保存 IBKR 用户名、密码或 2FA。</p><ol><li>IBKR Client Portal → Reporting → Flex Queries</li><li>启用 Flex Web Service，生成 Token</li><li>建立 Activity Flex Query，并勾选 Trades、Open Positions、Change in NAV、Equity Summary</li><li>把 Token 和 Query ID 配置为服务器环境变量</li></ol><code>IBKR_FLEX_TOKEN · IBKR_FLEX_QUERY_ID</code></div></Panel><Panel title="Market Data" subtitle="Massive"><div className="setup-status"><Badge ok={Boolean(ibkr.marketDataConfigured)} text={ibkr.marketDataConfigured ? "已连接 · 延迟行情" : "尚未配置"}/><p>当前套餐提供历史分钟 OHLC / VWAP，用于价格图和估算 Slippage；逐笔 NBBO 与实时 Snapshot 需要 Massive 对应行情权限。</p><code>MASSIVE_API_KEY</code></div></Panel><Panel title="AI 自然语言记录" subtitle={ai.model || "OpenCode Zen"}><div className="setup-status"><Badge ok={ai.configured} text={ai.configured ? "已连接 OpenCode Zen" : "尚未配置"}/><p>AI 只接收你输入的文字，以及匹配所需的 Trade ID、Ticker、分类和状态。每次先预览，再确认写入。</p><code>OPENCODE_ZEN_API_KEY · OPENCODE_ZEN_MODEL</code></div></Panel></section><section className="data-grid"><Panel title="备份与导出"><div className="action-list"><button onClick={exportJson}><Download/><span><b>JSON 完整备份</b><small>交易、日度账户盈亏、价格、AI 记录和同步历史</small></span><ChevronRight/></button><button onClick={exportCsv}><Download/><span><b>导出成交 CSV</b><small>适合 Excel / Numbers</small></span><ChevronRight/></button></div></Panel><Panel title="恢复"><label className="restore-card"><Upload/><span><b>恢复 JSON 备份</b><small>校验后事务写入</small></span><input type="file" accept="application/json" onChange={(event) => event.target.files?.[0] && void restore(event.target.files[0])}/></label></Panel></section><Panel title="最近同步记录"><div className="sync-history">{state.syncRuns?.slice(0, 10).map((run) => <div key={run.id}><span className={`sync-dot ${run.status}`}/><div><b>{run.message}</b><small>{dateText(run.startedAt)}</small></div></div>)}</div></Panel></div>;
}

function TradeDetail({ state, tradeId, mutate }: { state: AppState; tradeId: string; mutate: Mutate }) {
  const trade = state.trades.find((item) => item.id === tradeId);
  if (!trade) return <div className="empty-state panel"><Activity/><b>找不到交易记录</b><Link href="/executions">返回交易记录</Link></div>;
  const fills = state.executions.filter((item) => item.tradeId === trade.id);
  const lifecycle = summarizeLifecycle(fills);
  const mark = state.priceMarks.find((item) => item.ticker === trade.ticker);
  const accountCurrency = detectAccountCurrency(state);
  const position = calculatePosition(fills, mark?.price);
  const totalPnlHkd = d(position.realized).plus(position.unrealized || 0).mul(mark?.fxRate || trade.fxRate);
  const events = [...state.events.filter((event) => event.tradeId === trade.id && event.type !== "execution"), ...fills.map((fill) => ({ id: fill.id, tradeId: fill.tradeId, type: "execution", title: `${fill.side} ${fill.quantity} @ ${fill.fillPrice}`, description: `${fill.exchange} · Commission ${fill.commission} USD`, occurredAt: fill.executedAtUtc, createdAt: fill.createdAt, updatedAt: fill.updatedAt }))].sort((a,b) => b.occurredAt.localeCompare(a.occurredAt));
  return <div className="page-stack workspace-page trade-detail-page"><section className="trade-head"><div><span className="strategy-pill" style={{ borderColor: colors[trade.strategy] }}>{strategyLabel[trade.strategy]}</span><h2>{trade.ticker} <small>{trade.name}</small></h2><p>{trade.id}</p></div><span className={`status ${lifecycle.status}`}>{lifecycle.status === "open" ? "持仓中" : "已完成"}</span></section>{lifecycle.crossedZero && <div className="lifecycle-alert"><Scissors size={19}/><span><b>检测到一笔成交直接穿过零仓位</b><small>这通常表示同一成交里同时平仓并反手开仓。请在下方按你的交易意图拆分。</small></span></div>}<section className="metric-grid workspace-stat-strip trade-detail-stats"><Metric label="当前数量" value={number(position.quantity)} hint={`${fills.length} 笔 Fill`}/><Metric label="含费平均成本" value={money(position.averageCost, "USD", 5)} hint="移动加权"/><Metric label="当前价格" value={mark ? money(mark.price, "USD", 4) : "未同步"} hint={mark ? `${mark.source} · ${dateText(mark.markedAt)}` : "等待 IBKR Open Positions"}/><Metric label="完整交易盈亏" value={money(totalPnlHkd, accountCurrency)} hint={lifecycle.status === "open" ? "已实现 + 未实现" : "已实现净佣金"} tone={totalPnlHkd.gte(0) ? "positive" : "negative"}/><Metric label="持仓时长" value={holdingDuration(lifecycle.openedAt, lifecycle.closedAt)} hint={lifecycle.status === "open" ? `开仓 ${dateText(lifecycle.openedAt)}` : `${dateText(lifecycle.openedAt)} → ${dateText(lifecycle.closedAt)}`}/><Metric label="交易方向" value={lifecycle.direction === "Long" ? "做多" : "做空"} hint={lifecycle.status === "open" ? "仓位尚未归零" : "仓位已归零"}/></section><section className="trade-management-grid"><Panel title="完整交易管理" subtitle="自动归组不符合你的主观交易意图时再调整"><LifecycleManager state={state} trade={trade} fills={fills} mutate={mutate}/></Panel><Panel title="快速分类" subtitle="无需填写表单"><div className="trade-classification-rail"><div><span>当前策略</span><b style={{ color: colors[trade.strategy] }}>{strategyLabel[trade.strategy]}</b><small>更改后会同步影响绩效与账户结构图</small></div><StrategyPicker trade={trade} mutate={mutate}/></div></Panel></section><Panel title="时间线" subtitle="同步、归组、分类、AI 备注与成交"><div className="event-timeline">{events.map((event) => <article key={`${event.type}-${event.id}`}><span className={`event-dot ${event.type}`}/><time>{dateText(event.occurredAt)}</time><h4>{event.title}</h4><p>{event.description}</p></article>)}</div></Panel></div>;
}

function LifecycleManager({ state, trade, fills, mutate }: { state: AppState; trade: Trade; fills: AppState["executions"]; mutate: Mutate }) {
  const candidates = state.trades.filter((item) => item.id !== trade.id && item.ticker === trade.ticker);
  const [requestedMergeId, setRequestedMergeId] = useState(candidates[0]?.id || "");
  const mergeId = candidates.some((item) => item.id === requestedMergeId) ? requestedMergeId : candidates[0]?.id || "";
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const sortedFills = [...fills].sort((a, b) => a.executedAtUtc.localeCompare(b.executedAtUtc) || a.id.localeCompare(b.id));
  const toggleFill = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const merge = async () => {
    if (!mergeId || !confirm("把所选交易的全部成交合并到当前完整交易？")) return;
    setWorking(true);
    try { await mutate("mergeTrades", { sourceTradeId: mergeId, targetTradeId: trade.id }, `${trade.ticker} 交易已合并`); setRequestedMergeId(""); }
    catch { /* mutate already shows the error */ }
    finally { setWorking(false); }
  };
  const split = async () => {
    if (!selected.length || selected.length === fills.length || !confirm(`把选中的 ${selected.length} 笔成交拆成一笔新交易？`)) return;
    setWorking(true);
    try { await mutate("splitTrade", { tradeId: trade.id, executionIds: selected }, `已拆出 ${selected.length} 笔成交`); setSelected([]); }
    catch { /* mutate already shows the error */ }
    finally { setWorking(false); }
  };
  return <div className="lifecycle-manager"><section><div className="lifecycle-action-title"><GitMerge size={18}/><span><b>合并同一标的的交易</b><small>所选交易的成交与时间线会归入当前交易。</small></span></div>{candidates.length ? <div className="merge-row"><select value={mergeId} onChange={(event) => setRequestedMergeId(event.target.value)}>{candidates.map((item) => { const candidateFills = state.executions.filter((fill) => fill.tradeId === item.id); const summary = summarizeLifecycle(candidateFills); return <option key={item.id} value={item.id}>{item.ticker} · {dateText(summary.openedAt)} · {candidateFills.length} 笔成交</option>; })}</select><button className="secondary-button" disabled={working || !mergeId} onClick={() => void merge()}><GitMerge size={15}/> 合并到当前交易</button></div> : <p className="lifecycle-empty">没有其他可合并的 {trade.ticker} 交易。</p>}</section><section><div className="lifecycle-action-title"><Scissors size={18}/><span><b>拆分选中的成交</b><small>适合修正反手、误归组，或按你自己的交易意图区分两笔交易。</small></span></div><div className="split-fill-list">{sortedFills.map((fill) => <label className="split-fill-row" key={fill.id}><input type="checkbox" checked={selected.includes(fill.id)} onChange={() => toggleFill(fill.id)}/><span className={`side ${fill.side.toLowerCase()}`}>{fill.side}</span><b>{number(fill.quantity)} @ {money(fill.fillPrice, "USD", 4)}</b><small>{dateText(fill.executedAtUtc)}</small></label>)}</div><div className="split-actions"><small>已选 {selected.length} / {fills.length} 笔；至少保留一笔在当前交易。</small><button className="secondary-button" disabled={working || selected.length === 0 || selected.length === fills.length} onClick={() => void split()}><Scissors size={15}/> 拆成新交易</button></div></section></div>;
}

function csvEscape(value: unknown) { const text = String(value ?? ""); return /[",\n]/.test(text) ? `"${text.replaceAll('"','""')}"` : text; }
function download(name: string, content: string, type: string) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url); }

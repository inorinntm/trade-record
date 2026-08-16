import { asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ensureUserWorkspace } from "../../../db/bootstrap";
import { getD1, getDb, getFiles } from "../../../db";
import { accountSnapshots, attachments, dailyAccountPerformance, executions, journals, marketBars, orders, priceMarks, reviews, settings, syncRuns, tradeEvents, trades } from "../../../db/schema";
import { aiOperationSchema } from "../../../lib/ai-record";
import { rollupAccountSnapshots, rollupDailyAccountPerformance } from "../../../lib/account-rollup";
import { assertOwnerBackupIsolation } from "../../../lib/backup-restore";
import type { AccountMode } from "../../../lib/types";
import { summarizeLifecycle } from "../../../lib/lifecycle";
import { quickReviewSchema } from "../../../lib/review";
import { parseTradingStateView, tradingStateSections, type TradingStateView } from "../../../lib/state-scope";
import { refreshTradeLifecycle } from "../../../lib/trade-lifecycle-store";
import { displayJournalDate, displayTicker, ownsScopedValue, requireOwnedValue, scopedJournalDate, scopedTicker, scopedValue, userDataScope, type UserDataScope } from "../../../lib/user-scope";

const decimal = z.union([z.string(), z.number()]).transform(String).refine((value) => /^-?\d+(\.\d+)?$/.test(value), "必须是有效数字");
const optionalDecimal = z.union([decimal, z.literal(""), z.null()]).optional().transform((value) => value === "" || value === undefined ? null : value);

const tradeSchema = z.object({
  ticker: z.string().trim().min(1).max(12).transform((value) => value.toUpperCase()),
  name: z.string().trim().max(120).default(""),
  strategy: z.enum(["Unclassified", "Core", "Satellite", "Swing", "Moonshot"]),
  direction: z.enum(["Long", "Short"]),
  setup: z.string().max(300).default(""), thesis: z.string().max(5000).default(""), catalyst: z.string().max(1000).default(""),
  holdingPeriod: z.string().max(120).default(""), plannedEntry: optionalDecimal, initialStop: optionalDecimal, target1: optionalDecimal, target2: optionalDecimal,
  accountEquityHkd: decimal, riskPercent: decimal, positionCapHkd: decimal, fxRate: decimal,
  invalidation: z.string().max(2000).default(""), exitRules: z.string().max(2000).default(""), preTradeEmotion: z.string().max(120).default("平静"),
  confidence: z.coerce.number().int().min(1).max(5), notes: z.string().max(5000).default(""),
});

const executionSchema = z.object({
  id: z.string().trim().min(3).max(100), tradeId: z.string().trim().min(3).max(100), orderId: z.string().trim().min(1).max(100),
  executedAtUtc: z.string().min(10), side: z.enum(["BUY", "SELL"]), quantity: decimal.refine((v) => Number(v) > 0, "数量必须大于 0"),
  orderType: z.string().min(1).max(20).default("LMT"), tif: z.string().min(1).max(20).default("DAY"), plannedPrice: optionalDecimal, finalLimitPrice: optionalDecimal,
  bid: optionalDecimal, ask: optionalDecimal, fillPrice: decimal.refine((v) => Number(v) > 0, "成交价必须大于 0"), commission: decimal.refine((v) => Number(v) >= 0, "佣金不能为负"),
  exchange: z.string().max(60).default(""), fxRate: decimal.refine((v) => Number(v) > 0, "汇率必须大于 0"), notes: z.string().max(2000).default(""),
});

const journalSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), marketRegime: z.string().max(500), spyQqqTrend: z.string().max(500), volatility: z.string().max(500),
  tradesSummary: z.string().max(2000), emotion: z.string().max(500), fomo: z.boolean(), ruleViolation: z.boolean(), summary: z.string().max(5000),
});

const reviewSchema = z.object({
  tradeId: z.string().min(3), closeDate: z.string().min(10), exitReason: z.enum(["Target", "Stop", "Thesis Break", "Time Stop", "Manual", "Rebalance"]),
  mfe: optionalDecimal, mae: optionalDecimal, planAdherence: z.enum(["Yes", "Partial", "No"]), setupQuality: z.coerce.number().int().min(1).max(5),
  entryQuality: z.coerce.number().int().min(1).max(5), riskDiscipline: z.coerce.number().int().min(1).max(5), exitQuality: z.coerce.number().int().min(1).max(5),
  emotionControl: z.coerce.number().int().min(1).max(5), bestDecision: z.string().max(3000), biggestMistake: z.string().max(3000), marketReality: z.string().max(3000),
  coreLearning: z.string().max(3000), ruleChange: z.string().max(3000), markClosed: z.boolean().default(true),
});

function errorResponse(error: unknown, status = 400) {
  if (error instanceof z.ZodError) return Response.json({ error: "数据校验失败", issues: error.issues }, { status });
  const message = error instanceof Error ? error.message : "未知错误";
  const conflict = /UNIQUE constraint|duplicate/i.test(message);
  return Response.json({ error: conflict ? "检测到重复 ID，未写入任何数据" : message }, { status: conflict ? 409 : status });
}

type ReadStateOptions = { scope: UserDataScope; view?: TradingStateView; accountMode?: AccountMode; tradeId?: string | null };

async function readState(options: ReadStateOptions) {
  const scope = options.scope;
  await ensureUserWorkspace(scope.settingsId);
  const db = getDb();
  const view = options.view ?? "data";
  const accountMode = options.accountMode ?? "live";
  const sections = tradingStateSections(view);
  const [settingRows, unscopedTradeRows] = await Promise.all([
    db.select().from(settings).where(eq(settings.id, scope.settingsId)).limit(1),
    view === "data"
      ? db.select().from(trades).orderBy(desc(trades.createdAt))
      : db.select().from(trades).where(eq(trades.accountMode, accountMode)).orderBy(desc(trades.createdAt)),
  ]);
  const allTradeRows = unscopedTradeRows.filter((trade) => ownsScopedValue(scope, trade.id));
  const requestedTrade = view === "trade" && options.tradeId
    ? allTradeRows.find((trade) => trade.id === options.tradeId)
    : null;
  const tradeRows = requestedTrade
    ? allTradeRows.filter((trade) => trade.ticker === requestedTrade.ticker)
    : allTradeRows;
  const tradeIds = tradeRows.map((trade) => trade.id);
  const d1 = getD1();
  const positionScopeSql = scope.legacy ? "AND trades.id NOT LIKE 'usr:%'" : "AND trades.id LIKE ?";
  const positionTickerRows = view !== "data" && (sections.has("priceMarks") || sections.has("marketBars"))
    ? await d1.prepare(`SELECT trades.ticker
        FROM trades
        JOIN executions ON executions.trade_id=trades.id AND executions.account_mode=trades.account_mode
        WHERE trades.account_mode=? AND executions.account_mode=?
        ${positionScopeSql}
        GROUP BY trades.ticker
        HAVING ABS(SUM(CASE WHEN executions.side='BUY' THEN CAST(executions.quantity AS REAL) ELSE -CAST(executions.quantity AS REAL) END)) > 0.00000001
        ORDER BY trades.ticker`).bind(accountMode, accountMode, ...(!scope.legacy ? [`${scope.prefix}%`] : [])).all<{ ticker: string }>()
    : { results: [] as Array<{ ticker: string }> };
  const activeTickers = positionTickerRows.results.map((row) => row.ticker);
  const relevantTickers = view === "trade" && options.tradeId
    ? [...new Set([...activeTickers, ...tradeRows.filter((trade) => trade.id === options.tradeId).map((trade) => trade.ticker)])]
    : activeTickers;
  const [unscopedOrderRows, unscopedExecutionRows, reviewRows, unscopedJournalRows, unscopedPriceRows, eventRows, unscopedSyncRows, unscopedSnapshotRows, unscopedDailyPerformanceRows, unscopedBarRows] = await Promise.all([
    sections.has("orders") && view === "data"
      ? db.select().from(orders).orderBy(desc(orders.createdAt))
      : sections.has("orders")
        ? db.select().from(orders).where(eq(orders.accountMode, accountMode)).orderBy(desc(orders.createdAt))
        : Promise.resolve([]),
    sections.has("executions") && view === "data"
      ? db.select().from(executions).orderBy(desc(executions.executedAtUtc))
      : sections.has("executions")
        ? db.select().from(executions).where(eq(executions.accountMode, accountMode)).orderBy(desc(executions.executedAtUtc))
        : Promise.resolve([]),
    sections.has("reviews") && tradeIds.length ? db.select().from(reviews).where(inArray(reviews.tradeId, tradeIds)).orderBy(desc(reviews.closeDate)) : Promise.resolve([]),
    sections.has("journals") ? db.select().from(journals).orderBy(desc(journals.date)) : Promise.resolve([]),
    sections.has("priceMarks") && view === "data"
      ? db.select().from(priceMarks).orderBy(asc(priceMarks.ticker))
      : sections.has("priceMarks") && relevantTickers.length
        ? db.select().from(priceMarks).where(inArray(priceMarks.ticker, relevantTickers.map((ticker) => scopedTicker(scope, ticker)))).orderBy(asc(priceMarks.ticker))
        : Promise.resolve([]),
    sections.has("events") && tradeIds.length ? db.select().from(tradeEvents).where(inArray(tradeEvents.tradeId, tradeIds)).orderBy(desc(tradeEvents.occurredAt)) : Promise.resolve([]),
    sections.has("syncRuns") && view === "data"
      ? db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(40)
      : sections.has("syncRuns")
        ? db.select().from(syncRuns).where(eq(syncRuns.accountMode, accountMode)).orderBy(desc(syncRuns.startedAt)).limit(20)
        : Promise.resolve([]),
    sections.has("accountSnapshots") && view === "data"
      ? db.select().from(accountSnapshots).orderBy(desc(accountSnapshots.reportDate), desc(accountSnapshots.syncedAt)).limit(1460)
      : sections.has("accountSnapshots")
        ? db.select().from(accountSnapshots).where(eq(accountSnapshots.accountMode, accountMode)).orderBy(desc(accountSnapshots.reportDate), desc(accountSnapshots.syncedAt)).limit(730)
        : Promise.resolve([]),
    sections.has("dailyAccountPerformance") && view === "data"
      ? db.select().from(dailyAccountPerformance).orderBy(desc(dailyAccountPerformance.reportDate), desc(dailyAccountPerformance.syncedAt)).limit(1460)
      : sections.has("dailyAccountPerformance")
        ? db.select().from(dailyAccountPerformance).where(eq(dailyAccountPerformance.accountMode, accountMode)).orderBy(desc(dailyAccountPerformance.reportDate), desc(dailyAccountPerformance.syncedAt)).limit(730)
        : Promise.resolve([]),
    sections.has("marketBars") && view === "data"
      ? db.select().from(marketBars).orderBy(marketBars.ticker, marketBars.barTime)
      : sections.has("marketBars") && relevantTickers.length
        ? db.select().from(marketBars).where(inArray(marketBars.ticker, scope.legacy
          ? relevantTickers
          : [...relevantTickers, ...relevantTickers.map((ticker) => scopedTicker(scope, ticker))]))
          .orderBy(marketBars.ticker, marketBars.barTime)
        : Promise.resolve([]),
  ]);
  const orderRows = unscopedOrderRows.filter((row) => ownsScopedValue(scope, row.id));
  const executionRows = unscopedExecutionRows.filter((row) => ownsScopedValue(scope, row.id));
  const journalRows = unscopedJournalRows.filter((row) => ownsScopedValue(scope, row.date)).map((row) => ({ ...row, date: displayJournalDate(scope, row.date) }));
  const priceRows = unscopedPriceRows.filter((row) => ownsScopedValue(scope, row.ticker)).map((row) => ({ ...row, ticker: displayTicker(scope, row.ticker) }));
  const syncRows = unscopedSyncRows.filter((row) => ownsScopedValue(scope, row.id));
  const ownedSnapshotRows = unscopedSnapshotRows.filter((row) => ownsScopedValue(scope, row.id));
  const ownedDailyPerformanceRows = unscopedDailyPerformanceRows.filter((row) => ownsScopedValue(scope, row.id));
  const snapshotRows = view === "data" ? ownedSnapshotRows : rollupAccountSnapshots(ownedSnapshotRows);
  const dailyPerformanceRows = view === "data" ? ownedDailyPerformanceRows : rollupDailyAccountPerformance(ownedDailyPerformanceRows);
  const ownedTickers = new Set(allTradeRows.map((trade) => trade.ticker));
  const barRows = scope.legacy
    ? unscopedBarRows.filter((row) => !row.ticker.startsWith("usr:"))
    : (() => {
      const isolated = unscopedBarRows.filter((row) => row.ticker.startsWith(scope.prefix));
      const selected = isolated.length ? isolated : unscopedBarRows.filter((row) => ownedTickers.has(row.ticker));
      return selected.map((row) => ({ ...row, ticker: displayTicker(scope, row.ticker) }));
    })();
  const reviewIds = reviewRows.map((review) => review.id);
  const attachmentRows = sections.has("attachments")
    ? (await db.select().from(attachments).orderBy(desc(attachments.createdAt))).filter((item) =>
      (item.tradeId ? tradeIds.includes(item.tradeId) : false) || (item.reviewId ? reviewIds.includes(item.reviewId) : false))
    : [];
  return { settings: settingRows[0], trades: tradeRows, orders: orderRows, executions: executionRows, reviews: reviewRows, journals: journalRows, priceMarks: priceRows, events: eventRows, attachments: attachmentRows, syncRuns: syncRows, accountSnapshots: snapshotRows, dailyAccountPerformance: dailyPerformanceRows, marketBars: barRows };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const view = parseTradingStateView(url.searchParams.get("view"));
  const accountMode: AccountMode = url.searchParams.get("accountMode") === "paper" ? "paper" : "live";
  const tradeId = url.searchParams.get("tradeId");
  const scope = userDataScope(request);
  try {
    return Response.json(await readState({ scope, view, accountMode, tradeId }), {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (error) { return errorResponse(error, 500); }
}

export async function POST(request: Request) {
  try {
    const scope = userDataScope(request);
    await ensureUserWorkspace(scope.settingsId);
    const body = await request.json() as { action?: string; data?: unknown; accountMode?: AccountMode; view?: string; tradeId?: string };
    const accountMode: AccountMode = body.accountMode === "paper" ? "paper" : "live";
    const responseState = () => readState({ scope, view: parseTradingStateView(body.view), accountMode, tradeId: body.tradeId });
    const db = getDb();
    const d1 = getD1();
    const now = new Date().toISOString();

    if (body.action === "createTrade") {
      const input = tradeSchema.parse(body.data);
      const date = now.slice(0, 10).replaceAll("-", "");
      const prefix = accountMode === "paper" ? "PAPER-" : "";
      const count = await d1.prepare("SELECT COUNT(*) AS count FROM trades WHERE ticker = ? AND account_mode = ? AND id LIKE ?").bind(input.ticker, accountMode, `${scope.prefix}${prefix}${date}-${input.ticker}-%`).first<{ count: number }>();
      const id = scopedValue(scope, `${prefix}${date}-${input.ticker}-${String((count?.count ?? 0) + 1).padStart(2, "0")}`);
      await db.insert(trades).values({ ...input, id, accountMode, status: "planned", currentStop: input.initialStop, thesisIntact: true, openedAt: null, closedAt: null, createdAt: now, updatedAt: now });
      await db.insert(tradeEvents).values({ id: scopedValue(scope, crypto.randomUUID()), tradeId: id, type: "plan_created", title: "建立交易计划", description: input.thesis, occurredAt: now, createdAt: now, updatedAt: now });
      return Response.json({ ok: true, id, state: await responseState() }, { status: 201 });
    }

    if (body.action === "createExecution") {
      const input = executionSchema.parse(body.data);
      const tradeId = requireOwnedValue(scope, input.tradeId);
      const executionId = scopedValue(scope, input.id);
      const orderId = scopedValue(scope, input.orderId);
      const trade = await db.select().from(trades).where(eq(trades.id, tradeId)).limit(1);
      if (!trade[0]) throw new Error("Trade ID 不存在");
      const existing = await d1.prepare("SELECT id FROM executions WHERE id = ?").bind(executionId).first();
      if (existing) return Response.json({ error: "Execution ID 已存在，未写入" }, { status: 409 });
      const local = new Date(input.executedAtUtc).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).replace(" ", "T") + "+09:00";
      const hasOrder = await d1.prepare("SELECT id FROM orders WHERE id = ?").bind(orderId).first();
      const batch = [];
      if (!hasOrder) batch.push(d1.prepare("INSERT INTO orders (id,account_mode,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(orderId, trade[0].accountMode, tradeId, input.side, input.orderType, input.tif, input.plannedPrice, input.finalLimitPrice, "filled", input.executedAtUtc, now, now));
      batch.push(d1.prepare("INSERT INTO executions (id,account_mode,trade_id,order_id,ticker,executed_at_utc,executed_at_local,side,quantity,order_type,tif,planned_price,final_limit_price,bid,ask,fill_price,commission,exchange,fx_rate,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(executionId, trade[0].accountMode, tradeId, orderId, trade[0].ticker, input.executedAtUtc, local, input.side, input.quantity, input.orderType, input.tif, input.plannedPrice, input.finalLimitPrice, input.bid, input.ask, input.fillPrice, input.commission, input.exchange, input.fxRate, input.notes, now, now));
      batch.push(d1.prepare("UPDATE trades SET status = 'open', opened_at = COALESCE(opened_at, ?), updated_at = ? WHERE id = ?").bind(input.executedAtUtc, now, tradeId));
      batch.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)").bind(scopedValue(scope, crypto.randomUUID()), tradeId, "execution", `${input.side} ${input.quantity} @ ${input.fillPrice}`, `Order ${input.orderId} · ${input.exchange || "交易所未填"}`, input.executedAtUtc, now, now));
      await d1.batch(batch);
      await refreshTradeLifecycle(d1, tradeId, now);
      return Response.json({ ok: true, state: await responseState() }, { status: 201 });
    }

    if (body.action === "updatePrice") {
      const input = z.object({ ticker: z.string().min(1).transform((v) => v.toUpperCase()), price: decimal, fxRate: decimal }).parse(body.data);
      await db.insert(priceMarks).values({ ...input, ticker: scopedTicker(scope, input.ticker), source: "manual", markedAt: now, createdAt: now, updatedAt: now }).onConflictDoUpdate({ target: priceMarks.ticker, set: { price: input.price, fxRate: input.fxRate, source: "manual", markedAt: now, updatedAt: now } });
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "quickClassify") {
      const input = z.object({ tradeId: z.string().min(1), strategy: z.enum(["Unclassified", "Core", "Satellite", "Swing", "Moonshot"]) }).parse(body.data);
      const tradeId = requireOwnedValue(scope, input.tradeId);
      await db.update(trades).set({ strategy: input.strategy, updatedAt: now }).where(eq(trades.id, tradeId));
      await db.insert(tradeEvents).values({ id: scopedValue(scope, crypto.randomUUID()), tradeId, type: "classification", title: `分类为 ${input.strategy}`, description: "使用快速预设更新", occurredAt: now, createdAt: now, updatedAt: now });
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "mergeTrades") {
      const input = z.object({ sourceTradeId: z.string().min(3), targetTradeId: z.string().min(3) }).parse(body.data);
      const sourceTradeId = requireOwnedValue(scope, input.sourceTradeId);
      const targetTradeId = requireOwnedValue(scope, input.targetTradeId);
      if (sourceTradeId === targetTradeId) throw new Error("不能把交易合并到自身");
      const rows = await d1.prepare("SELECT id,ticker,account_mode FROM trades WHERE id IN (?,?)")
        .bind(sourceTradeId, targetTradeId).all<{ id: string; ticker: string; account_mode: AccountMode }>();
      const source = rows.results.find((row) => row.id === sourceTradeId);
      const target = rows.results.find((row) => row.id === targetTradeId);
      if (!source || !target) throw new Error("找不到要合并的交易");
      if (source.account_mode !== target.account_mode || source.ticker !== target.ticker) throw new Error("只能合并同一账户、同一 Ticker 的交易");
      const reviewRows = await d1.prepare("SELECT id,trade_id FROM reviews WHERE trade_id IN (?,?)")
        .bind(sourceTradeId, targetTradeId).all<{ id: string; trade_id: string }>();
      if (reviewRows.results.some((row) => row.trade_id === sourceTradeId) && reviewRows.results.some((row) => row.trade_id === targetTradeId)) {
        throw new Error("两个交易都已有复盘，请先保留其中一个复盘再合并");
      }
      const statements = [
        d1.prepare("UPDATE executions SET trade_id=?,updated_at=? WHERE trade_id=?").bind(targetTradeId, now, sourceTradeId),
        d1.prepare("UPDATE orders SET trade_id=?,updated_at=? WHERE trade_id=?").bind(targetTradeId, now, sourceTradeId),
        d1.prepare("UPDATE trade_events SET trade_id=?,updated_at=? WHERE trade_id=?").bind(targetTradeId, now, sourceTradeId),
        d1.prepare("UPDATE attachments SET trade_id=?,updated_at=? WHERE trade_id=?").bind(targetTradeId, now, sourceTradeId),
        d1.prepare("UPDATE reviews SET trade_id=?,updated_at=? WHERE trade_id=?").bind(targetTradeId, now, sourceTradeId),
        d1.prepare("DELETE FROM trades WHERE id=?").bind(sourceTradeId),
        d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), targetTradeId, "lifecycle_merge", "合并完整交易", `并入 ${sourceTradeId}`, now, now, now),
      ];
      await d1.batch(statements);
      await refreshTradeLifecycle(d1, targetTradeId, now);
      return Response.json({ ok: true, targetTradeId, state: await responseState() });
    }

    if (body.action === "splitTrade") {
      const input = z.object({ tradeId: z.string().min(3), executionIds: z.array(z.string().min(1)).min(1).max(500) }).parse(body.data);
      const tradeId = requireOwnedValue(scope, input.tradeId);
      const uniqueIds = [...new Set(input.executionIds.map((id) => requireOwnedValue(scope, id)))];
      const source = await d1.prepare("SELECT id,ticker,account_mode FROM trades WHERE id=?").bind(tradeId)
        .first<{ id: string; ticker: string; account_mode: AccountMode }>();
      if (!source) throw new Error("找不到要拆分的交易");
      const selected = await d1.prepare(`SELECT id,order_id,executed_at_utc FROM executions WHERE trade_id=? AND id IN (${uniqueIds.map(() => "?").join(",")})`)
        .bind(tradeId, ...uniqueIds).all<{ id: string; order_id: string; executed_at_utc: string }>();
      if (selected.results.length !== uniqueIds.length) throw new Error("部分成交不属于当前交易");
      const total = await d1.prepare("SELECT COUNT(*) AS count FROM executions WHERE trade_id=?").bind(tradeId).first<{ count: number }>();
      if (selected.results.length >= (total?.count ?? 0)) throw new Error("请至少保留一笔成交在原交易中");
      const firstAt = [...selected.results].sort((a, b) => a.executed_at_utc.localeCompare(b.executed_at_utc))[0].executed_at_utc;
      const date = firstAt.slice(0, 10).replaceAll("-", "");
      const newTradeId = scopedValue(scope, `${source.account_mode === "paper" ? "PAPER" : "LIVE"}-${source.ticker}-${date}-${crypto.randomUUID().slice(0, 8)}`);
      const statements: D1PreparedStatement[] = [
        d1.prepare(`INSERT INTO trades (id,account_mode,ticker,name,strategy,direction,status,setup,thesis,catalyst,holding_period,planned_entry,initial_stop,current_stop,target_1,target_2,account_equity_hkd,risk_percent,position_cap_hkd,fx_rate,invalidation,exit_rules,pre_trade_emotion,confidence,notes,thesis_intact,opened_at,closed_at,created_at,updated_at)
          SELECT ?,account_mode,ticker,name,strategy,direction,status,setup,thesis,catalyst,holding_period,planned_entry,initial_stop,current_stop,target_1,target_2,account_equity_hkd,risk_percent,position_cap_hkd,fx_rate,invalidation,exit_rules,pre_trade_emotion,confidence,notes,thesis_intact,opened_at,closed_at,?,? FROM trades WHERE id=?`)
          .bind(newTradeId, now, now, tradeId),
      ];
      const selectedByOrder = new Map<string, string[]>();
      for (const fill of selected.results) selectedByOrder.set(fill.order_id, [...(selectedByOrder.get(fill.order_id) || []), fill.id]);
      for (const [orderId, fillIds] of selectedByOrder) {
        const allOrderFills = await d1.prepare("SELECT id FROM executions WHERE order_id=?").bind(orderId).all<{ id: string }>();
        if (allOrderFills.results.length === fillIds.length) {
          statements.push(d1.prepare("UPDATE orders SET trade_id=?,updated_at=? WHERE id=?").bind(newTradeId, now, orderId));
        } else {
          const newOrderId = scopedValue(scope, `SPLIT-${crypto.randomUUID()}`);
          statements.push(d1.prepare("INSERT INTO orders (id,account_mode,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) SELECT ?,account_mode,?,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,?,? FROM orders WHERE id=?")
            .bind(newOrderId, newTradeId, now, now, orderId));
          statements.push(d1.prepare(`UPDATE executions SET order_id=?,updated_at=? WHERE id IN (${fillIds.map(() => "?").join(",")})`).bind(newOrderId, now, ...fillIds));
        }
      }
      statements.push(
        d1.prepare(`UPDATE executions SET trade_id=?,updated_at=? WHERE id IN (${uniqueIds.map(() => "?").join(",")})`).bind(newTradeId, now, ...uniqueIds),
        d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), tradeId, "lifecycle_split", "拆分完整交易", `${uniqueIds.length} 笔成交移至 ${newTradeId}`, now, now, now),
        d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), newTradeId, "lifecycle_split", "由原交易拆分", `来自 ${tradeId}`, now, now, now),
      );
      await d1.batch(statements);
      await refreshTradeLifecycle(d1, tradeId, now);
      await refreshTradeLifecycle(d1, newTradeId, now);
      return Response.json({ ok: true, newTradeId, state: await responseState() });
    }

    if (body.action === "applyAiOperations") {
      const input = z.object({ operations: z.array(aiOperationSchema).min(1).max(8) }).parse(body.data);
      const batch: D1PreparedStatement[] = [];
      for (const operation of input.operations) {
        if (operation.kind === "update_trade") {
          let tradeId = operation.tradeId;
          if (!tradeId && operation.ticker) {
            const ownershipSql = scope.legacy ? "AND id NOT LIKE 'usr:%'" : "AND id LIKE ?";
            const match = await d1.prepare(`SELECT id FROM trades WHERE ticker=? AND account_mode=? ${ownershipSql} ORDER BY updated_at DESC LIMIT 1`)
              .bind(operation.ticker.toUpperCase(), accountMode, ...(!scope.legacy ? [`${scope.prefix}%`] : [])).first<{ id: string }>();
            tradeId = match?.id ?? null;
          }
          if (!tradeId) throw new Error(`找不到 ${operation.ticker || "指定"} 的交易记录`);
          tradeId = requireOwnedValue(scope, tradeId);
          batch.push(d1.prepare("UPDATE trades SET strategy=COALESCE(?,strategy),notes=CASE WHEN ?='' THEN notes WHEN notes='' THEN ? ELSE notes || char(10) || ? END,updated_at=? WHERE id=?")
            .bind(operation.strategy, operation.note, operation.note, operation.note, now, tradeId));
          batch.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
            .bind(scopedValue(scope, crypto.randomUUID()), tradeId, "ai_note", "AI 整理记录", operation.note || `分类为 ${operation.strategy}`, now, now, now));
        }
        if (operation.kind === "update_price") {
          if (!operation.ticker || operation.price === null) throw new Error("价格记录缺少 Ticker 或价格");
          batch.push(d1.prepare("INSERT INTO price_marks (ticker,price,fx_rate,source,marked_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,fx_rate=excluded.fx_rate,source=excluded.source,marked_at=excluded.marked_at,updated_at=excluded.updated_at")
            .bind(scopedTicker(scope, operation.ticker), String(operation.price), String(operation.fxRate || 1), "ai-user-input", now, now, now));
        }
        if (operation.kind === "add_journal") {
          const date = scopedJournalDate(scope, operation.journalDate || now.slice(0, 10));
          batch.push(d1.prepare("INSERT INTO journals (id,date,market_regime,spy_qqq_trend,volatility,trades_summary,emotion,fomo,rule_violation,summary,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET emotion=excluded.emotion,fomo=excluded.fomo,rule_violation=excluded.rule_violation,summary=CASE WHEN journals.summary='' THEN excluded.summary ELSE journals.summary || char(10) || excluded.summary END,updated_at=excluded.updated_at")
            .bind(scopedValue(scope, crypto.randomUUID()), date, "", "", "", "", operation.emotion, operation.fomo ? 1 : 0, operation.ruleViolation ? 1 : 0, operation.journalSummary || operation.note, now, now));
        }
      }
      await d1.batch(batch);
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "saveJournal") {
      const input = journalSchema.parse(body.data);
      const storedInput = { ...input, date: scopedJournalDate(scope, input.date) };
      await db.insert(journals).values({ id: scopedValue(scope, crypto.randomUUID()), ...storedInput, createdAt: now, updatedAt: now }).onConflictDoUpdate({ target: journals.date, set: { ...storedInput, updatedAt: now } });
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "saveReview") {
      const input = reviewSchema.parse(body.data);
      const tradeId = requireOwnedValue(scope, input.tradeId);
      const { markClosed, ...reviewInput } = input;
      const review = { ...reviewInput, tradeId };
      const existing = await db.select().from(reviews).where(eq(reviews.tradeId, tradeId)).limit(1);
      if (existing[0]) await db.update(reviews).set({ ...review, updatedAt: now }).where(eq(reviews.tradeId, tradeId));
      else await db.insert(reviews).values({ id: scopedValue(scope, crypto.randomUUID()), ...review, createdAt: now, updatedAt: now });
      if (markClosed) await db.update(trades).set({ status: "closed", closedAt: input.closeDate, updatedAt: now }).where(eq(trades.id, tradeId));
      await db.insert(tradeEvents).values({ id: scopedValue(scope, crypto.randomUUID()), tradeId, type: "review", title: markClosed ? "完成平仓复盘" : "保存阶段复盘", description: `${input.exitReason} · 计划遵守 ${input.planAdherence}`, occurredAt: input.closeDate, createdAt: now, updatedAt: now });
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "saveQuickReview") {
      const input = quickReviewSchema.parse(body.data);
      const tradeId = requireOwnedValue(scope, input.tradeId);
      const trade = await d1.prepare("SELECT id,ticker FROM trades WHERE id=? AND account_mode=?")
        .bind(tradeId, accountMode).first<{ id: string; ticker: string }>();
      if (!trade) throw new Error("找不到当前账户的这笔交易");
      const fills = await d1.prepare("SELECT id,side,quantity,executed_at_utc FROM executions WHERE trade_id=? ORDER BY executed_at_utc,id")
        .bind(tradeId).all<{ id: string; side: "BUY" | "SELL"; quantity: string; executed_at_utc: string }>();
      const lifecycle = summarizeLifecycle(fills.results.map((fill) => ({ id: fill.id, side: fill.side, quantity: fill.quantity, executedAtUtc: fill.executed_at_utc })));
      if (lifecycle.status !== "closed" || !lifecycle.closedAt) throw new Error("只有仓位已经归零的完整交易可以复盘");
      if (lifecycle.crossedZero) throw new Error("这笔反手交易需要先拆分，再分别复盘");
      const review = {
        tradeId,
        closeDate: lifecycle.closedAt,
        exitReason: input.exitReason,
        mfe: null,
        mae: null,
        planAdherence: input.planAdherence,
        setupQuality: input.quality,
        entryQuality: input.quality,
        riskDiscipline: input.ruleViolation ? Math.min(input.quality, 2) : input.quality,
        exitQuality: input.quality,
        emotionControl: input.quality,
        bestDecision: input.strengthTags.join("、"),
        biggestMistake: input.mistakeTags.join("、"),
        marketReality: "",
        coreLearning: input.summary,
        ruleChange: input.ruleViolation ? "下次交易前检查并阻止同类违规" : "",
        emotionTag: input.emotionTag,
        mistakeTags: JSON.stringify(input.mistakeTags),
        strengthTags: JSON.stringify(input.strengthTags),
        ruleViolation: input.ruleViolation,
        summary: input.summary,
      };
      const existing = await db.select().from(reviews).where(eq(reviews.tradeId, tradeId)).limit(1);
      if (existing[0]) await db.update(reviews).set({ ...review, updatedAt: now }).where(eq(reviews.tradeId, tradeId));
      else await db.insert(reviews).values({ id: scopedValue(scope, crypto.randomUUID()), ...review, createdAt: now, updatedAt: now });
      await db.insert(tradeEvents).values({ id: scopedValue(scope, crypto.randomUUID()), tradeId, type: "review", title: existing[0] ? "更新轻量复盘" : "完成轻量复盘", description: `${input.exitReason} · ${input.planAdherence} · 执行 ${input.quality}/5${input.ruleViolation ? " · 有违规" : ""}`, occurredAt: lifecycle.closedAt, createdAt: now, updatedAt: now });
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "deleteTrade" || body.action === "deleteExecution" || body.action === "deleteOrder") {
      const input = z.object({ id: z.string().min(1) }).parse(body.data);
      const id = requireOwnedValue(scope, input.id);
      if (body.action === "deleteTrade") {
        const linked = await db.select({ objectKey: attachments.objectKey }).from(attachments).where(eq(attachments.tradeId, id));
        await Promise.all(linked.map((item) => getFiles().delete(item.objectKey)));
        await db.delete(trades).where(eq(trades.id, id));
      }
      if (body.action === "deleteExecution") {
        const linked = await d1.prepare("SELECT trade_id FROM executions WHERE id=?").bind(id).first<{ trade_id: string }>();
        await db.delete(executions).where(eq(executions.id, id));
        if (linked) await refreshTradeLifecycle(d1, linked.trade_id, now);
      }
      if (body.action === "deleteOrder") {
        const linked = await d1.prepare("SELECT trade_id FROM orders WHERE id=?").bind(id).first<{ trade_id: string }>();
        await db.delete(orders).where(eq(orders.id, id));
        if (linked) await refreshTradeLifecycle(d1, linked.trade_id, now);
      }
      return Response.json({ ok: true, state: await responseState() });
    }

    if (body.action === "importExecutions") {
      const rows = z.array(executionSchema).min(1).max(5000).parse(body.data).map((row) => ({
        ...row,
        id: scopedValue(scope, row.id),
        orderId: scopedValue(scope, row.orderId),
        tradeId: requireOwnedValue(scope, row.tradeId),
      }));
      const ids = rows.map((row) => row.id);
      if (new Set(ids).size !== ids.length) return Response.json({ error: "导入文件内存在重复 Execution ID，未写入任何数据" }, { status: 409 });
      const knownTrades = new Map((await db.select().from(trades)).filter((trade) => ownsScopedValue(scope, trade.id)).map((t) => [t.id, t]));
      const existing = await d1.prepare(`SELECT id FROM executions WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ id: string }>();
      if (existing.results.length) return Response.json({ error: `Execution ID 已存在：${existing.results.map((r: { id: string }) => r.id).join(", ")}。未写入任何数据` }, { status: 409 });
      const knownOrders = new Set((await db.select({ id: orders.id }).from(orders)).filter((order) => ownsScopedValue(scope, order.id)).map((o) => o.id));
      const batch = [];
      for (const input of rows) {
        const trade = knownTrades.get(input.tradeId);
        if (!trade) throw new Error(`Trade ID 不存在：${input.tradeId}`);
        if (!knownOrders.has(input.orderId)) {
          batch.push(d1.prepare("INSERT INTO orders (id,account_mode,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(input.orderId, trade.accountMode, input.tradeId, input.side, input.orderType, input.tif, input.plannedPrice, input.finalLimitPrice, "filled", input.executedAtUtc, now, now));
          knownOrders.add(input.orderId);
        }
        const local = new Date(input.executedAtUtc).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).replace(" ", "T") + "+09:00";
        batch.push(d1.prepare("INSERT INTO executions (id,account_mode,trade_id,order_id,ticker,executed_at_utc,executed_at_local,side,quantity,order_type,tif,planned_price,final_limit_price,bid,ask,fill_price,commission,exchange,fx_rate,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(input.id, trade.accountMode, input.tradeId, input.orderId, trade.ticker, input.executedAtUtc, local, input.side, input.quantity, input.orderType, input.tif, input.plannedPrice, input.finalLimitPrice, input.bid, input.ask, input.fillPrice, input.commission, input.exchange, input.fxRate, input.notes, now, now));
      }
      await d1.batch(batch);
      for (const tradeId of new Set(rows.map((row) => row.tradeId))) await refreshTradeLifecycle(d1, tradeId, now);
      return Response.json({ ok: true, imported: rows.length, state: await responseState() }, { status: 201 });
    }

    if (body.action === "restoreBackup") {
      if (!scope.legacy) throw new Error("Backup restore is currently available only in the owner workspace.");
      const backup = z.object({
        schemaVersion: z.literal(1), exportedAt: z.string(), settings: z.record(z.string(), z.unknown()),
        trades: z.array(z.record(z.string(), z.unknown())).max(10000), orders: z.array(z.record(z.string(), z.unknown())).max(30000),
        executions: z.array(z.record(z.string(), z.unknown())).max(100000), reviews: z.array(z.record(z.string(), z.unknown())).max(10000),
        journals: z.array(z.record(z.string(), z.unknown())).max(10000), priceMarks: z.array(z.record(z.string(), z.unknown())).max(10000),
        events: z.array(z.record(z.string(), z.unknown())).max(100000), attachments: z.array(z.record(z.string(), z.unknown())).max(10000),
        syncRuns: z.array(z.record(z.string(), z.unknown())).max(10000).optional().default([]),
        accountSnapshots: z.array(z.record(z.string(), z.unknown())).max(10000).optional().default([]),
        dailyAccountPerformance: z.array(z.record(z.string(), z.unknown())).max(10000).optional().default([]),
        marketBars: z.array(z.record(z.string(), z.unknown())).max(100000).optional().default([]),
      }).strict().parse(body.data);
      assertOwnerBackupIsolation(backup);
      const tableSpecs = [
        { table: "settings", rows: [backup.settings], fields: { id: "id", baseCurrency: "base_currency", timezone: "timezone", initialCashHkd: "initial_cash_hkd", defaultFxRate: "default_fx_rate", createdAt: "created_at", updatedAt: "updated_at" } },
        { table: "trades", rows: backup.trades, fields: { id:"id",accountMode:"account_mode",brokerAccountId:"broker_account_id",ticker:"ticker",name:"name",strategy:"strategy",direction:"direction",status:"status",setup:"setup",thesis:"thesis",catalyst:"catalyst",holdingPeriod:"holding_period",plannedEntry:"planned_entry",initialStop:"initial_stop",currentStop:"current_stop",target1:"target_1",target2:"target_2",accountEquityHkd:"account_equity_hkd",riskPercent:"risk_percent",positionCapHkd:"position_cap_hkd",fxRate:"fx_rate",invalidation:"invalidation",exitRules:"exit_rules",preTradeEmotion:"pre_trade_emotion",confidence:"confidence",notes:"notes",thesisIntact:"thesis_intact",openedAt:"opened_at",closedAt:"closed_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "orders", rows: backup.orders, fields: { id:"id",accountMode:"account_mode",brokerAccountId:"broker_account_id",tradeId:"trade_id",side:"side",orderType:"order_type",tif:"tif",plannedPrice:"planned_price",finalLimitPrice:"final_limit_price",status:"status",submittedAt:"submitted_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "executions", rows: backup.executions, fields: { id:"id",accountMode:"account_mode",brokerAccountId:"broker_account_id",tradeId:"trade_id",orderId:"order_id",ticker:"ticker",executedAtUtc:"executed_at_utc",executedAtLocal:"executed_at_local",side:"side",quantity:"quantity",orderType:"order_type",tif:"tif",plannedPrice:"planned_price",finalLimitPrice:"final_limit_price",bid:"bid",ask:"ask",benchmarkPrice:"benchmark_price",benchmarkSource:"benchmark_source",benchmarkAt:"benchmark_at",fillPrice:"fill_price",commission:"commission",exchange:"exchange",fxRate:"fx_rate",notes:"notes",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "reviews", rows: backup.reviews, fields: { id:"id",tradeId:"trade_id",closeDate:"close_date",exitReason:"exit_reason",mfe:"mfe",mae:"mae",planAdherence:"plan_adherence",setupQuality:"setup_quality",entryQuality:"entry_quality",riskDiscipline:"risk_discipline",exitQuality:"exit_quality",emotionControl:"emotion_control",bestDecision:"best_decision",biggestMistake:"biggest_mistake",marketReality:"market_reality",coreLearning:"core_learning",ruleChange:"rule_change",emotionTag:"emotion_tag",mistakeTags:"mistake_tags",strengthTags:"strength_tags",ruleViolation:"rule_violation",summary:"summary",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "journals", rows: backup.journals, fields: { id:"id",date:"date",marketRegime:"market_regime",spyQqqTrend:"spy_qqq_trend",volatility:"volatility",tradesSummary:"trades_summary",emotion:"emotion",fomo:"fomo",ruleViolation:"rule_violation",summary:"summary",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "price_marks", rows: backup.priceMarks, fields: { ticker:"ticker",price:"price",fxRate:"fx_rate",source:"source",markedAt:"marked_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "trade_events", rows: backup.events, fields: { id:"id",tradeId:"trade_id",type:"type",title:"title",description:"description",occurredAt:"occurred_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "attachments", rows: backup.attachments, fields: { id:"id",tradeId:"trade_id",reviewId:"review_id",filename:"filename",contentType:"content_type",size:"size",objectKey:"object_key",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "sync_runs", rows: backup.syncRuns, fields: { id:"id",accountMode:"account_mode",provider:"provider",status:"status",importedExecutions:"imported_executions",updatedPrices:"updated_prices",skippedDuplicates:"skipped_duplicates",message:"message",startedAt:"started_at",completedAt:"completed_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "account_snapshots", rows: backup.accountSnapshots, fields: { id:"id",accountMode:"account_mode",brokerAccountId:"broker_account_id",provider:"provider",currency:"currency",netLiquidation:"net_liquidation",cash:"cash",stock:"stock",reportDate:"report_date",syncedAt:"synced_at",createdAt:"created_at",updatedAt:"updated_at" } },
        { table: "daily_account_performance", rows: backup.dailyAccountPerformance, fields: { id:"id",accountMode:"account_mode",brokerAccountId:"broker_account_id",provider:"provider",currency:"currency",reportDate:"report_date",fromDate:"from_date",toDate:"to_date",startingNav:"starting_nav",endingNav:"ending_nav",externalFlows:"external_flows",dailyPnl:"daily_pnl",mtm:"mtm",realized:"realized",changeInUnrealized:"change_in_unrealized",commissions:"commissions",dividends:"dividends",interest:"interest",fees:"fees",fxTranslation:"fx_translation",other:"other",twr:"twr",syncedAt:"synced_at",createdAt:"created_at",updatedAt:"updated_at" } },
      ] as const;
      const restoreDefaults: Record<string, string | number> = { account_mode: "live", broker_account_id: "", emotion_tag: "平静", mistake_tags: "[]", strength_tags: "[]", rule_violation: 0, summary: "" };
      const keyColumns: Record<string, string> = { price_marks: "ticker", journals: "date" };
      const batch = ["attachments", "trade_events", "reviews", "executions", "orders", "price_marks", "journals", "sync_runs", "daily_account_performance", "account_snapshots", "trades"]
        .map((table) => d1.prepare(`DELETE FROM ${table} WHERE ${keyColumns[table] || "id"} NOT LIKE 'usr:%'`));
      batch.push(d1.prepare("DELETE FROM settings WHERE id='default'"));
      for (const spec of tableSpecs) {
        const entries = Object.entries(spec.fields);
        for (const row of spec.rows) {
          const values = entries.map(([key, column]) => row[key] === true ? 1 : row[key] === false ? 0 : row[key] ?? restoreDefaults[column] ?? null);
          if (values.some((value) => typeof value === "object" && value !== null)) throw new Error(`备份字段格式错误：${spec.table}`);
          batch.push(d1.prepare(`INSERT INTO ${spec.table} (${entries.map(([, column]) => column).join(",")}) VALUES (${entries.map(() => "?").join(",")})`).bind(...values));
        }
      }
      await d1.batch(batch);
      return Response.json({ ok: true, restored: true, state: await responseState() });
    }

    return Response.json({ error: "不支持的操作" }, { status: 400 });
  } catch (error) { return errorResponse(error); }
}

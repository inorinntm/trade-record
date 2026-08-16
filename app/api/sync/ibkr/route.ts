import { env } from "cloudflare:workers";
import { ensureUserWorkspace } from "../../../../db/bootstrap";
import { getD1 } from "../../../../db";
import { accountScopedIbkrId, cleanIbkrId, fetchFlexReport, IbkrDataCompatibilityError, IbkrFlexError, ibkrAccountKey, ibkrPositionKey, parseFlexReport, requireCompatibleIbkrCurrency, resolveIbkrFxRate, scopedIbkrId } from "../../../../lib/ibkr";
import { fetchMassiveBars, minuteBenchmark } from "../../../../lib/massive";
import type { AccountMode } from "../../../../lib/types";
import { resolveIbkrCredentials } from "../../../../lib/trading-integrations";
import Decimal from "decimal.js";
import { ownsScopedValue, scopedTicker, scopedValue, userDataScope } from "../../../../lib/user-scope";

export async function GET(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  const [live, paper] = await Promise.all([resolveIbkrCredentials("live", scope), resolveIbkrCredentials("paper", scope)]);
  const d1 = getD1();
  const [latestGateway, gatewaySetting] = await Promise.all([
    scope.legacy ? d1.prepare("SELECT account_mode,completed_at FROM sync_runs WHERE provider='ibkr-live' AND status='success' AND id NOT LIKE 'usr:%' ORDER BY completed_at DESC LIMIT 1")
      .first<{ account_mode: AccountMode; completed_at: string | null }>() : Promise.resolve(null),
    d1.prepare("SELECT gateway_sync_enabled,gateway_account_mode FROM trading_integrations WHERE id=?").bind(scope.settingsId)
      .first<{ gateway_sync_enabled: number; gateway_account_mode: AccountMode }>(),
  ]);
  const gatewayLastSeenAt = latestGateway?.completed_at || null;
  const gatewaySelectedMode = gatewaySetting?.gateway_account_mode === "paper" ? "paper" : "live";
  const gatewayConnected = Boolean(gatewayLastSeenAt && latestGateway?.account_mode === gatewaySelectedMode && Date.now() - new Date(gatewayLastSeenAt).getTime() < 45_000);
  return Response.json({
    provider: "IBKR Flex Web Service",
    configured: Boolean(live.token && live.queryId),
    liveConfigured: Boolean(live.token && live.queryId),
    paperConfigured: Boolean(paper.token && paper.queryId),
    liveSource: live.source,
    paperSource: paper.source,
    hasToken: Boolean(live.token),
    hasQueryId: Boolean(live.queryId),
    refreshMode: "automatic-after-hours-with-manual-fallback",
    automaticSchedule: "US trading weekdays after 22:15 America/New_York",
    priceSource: "Flex positions + Massive delayed aggregates",
    marketDataConfigured: Boolean(env.MASSIVE_API_KEY),
    marketDataSource: env.MASSIVE_API_KEY ? "Massive delayed aggregates" : null,
    gatewayConnected,
    gatewayAccountMode: latestGateway?.account_mode || null,
    gatewayEnabled: Boolean(gatewaySetting?.gateway_sync_enabled),
    gatewaySelectedMode,
    gatewayLastSeenAt,
    gatewayReadOnly: true,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  let accountMode: AccountMode = "live";
  try {
    const body = await request.json() as { accountMode?: AccountMode };
    if (body.accountMode === "paper") accountMode = "paper";
  } catch { /* Backward-compatible empty request body. */ }
  const config = await resolveIbkrCredentials(accountMode, scope);
  if (!config.token || !config.queryId) {
    const label = accountMode === "paper" ? "Paper Trading" : "LIVE";
    return Response.json({ error: `${label} Flex 尚未配置，请填写独立的 Token 和 Query ID` }, { status: 400 });
  }

  const d1 = getD1();
  const id = scopedValue(scope, crypto.randomUUID());
  const provider = accountMode === "paper" ? "ibkr-paper-flex" : "ibkr-flex";
  const startedAt = new Date().toISOString();
  await d1.prepare("INSERT INTO sync_runs (id,account_mode,provider,status,imported_executions,updated_prices,skipped_duplicates,message,started_at,completed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id, accountMode, provider, "running", 0, 0, 0, `正在读取 ${accountMode === "paper" ? "Paper" : "LIVE"} Flex 报告`, startedAt, null, startedAt, startedAt).run();

  try {
    const xml = await fetchFlexReport({ token: config.token, queryId: config.queryId });
    const parsed = parseFlexReport(xml, config.timezone);
    const [existingExecutions, existingTrades, existingOrders, existingLifecycleFills, existingBenchmarks, setting] = await Promise.all([
      d1.prepare("SELECT id,trade_id,broker_account_id FROM executions WHERE account_mode=?").bind(accountMode).all<{ id: string; trade_id: string; broker_account_id: string }>(),
      d1.prepare("SELECT id,ticker,status,opened_at,broker_account_id FROM trades WHERE account_mode=?").bind(accountMode).all<{ id: string; ticker: string; status: string; opened_at: string | null; broker_account_id: string }>(),
      d1.prepare("SELECT id,trade_id,broker_account_id FROM orders WHERE account_mode=?").bind(accountMode).all<{ id: string; trade_id: string; broker_account_id: string }>(),
      d1.prepare("SELECT trade_id,side,quantity FROM executions WHERE account_mode=?").bind(accountMode).all<{ trade_id: string; side: "BUY" | "SELL"; quantity: string }>(),
      d1.prepare("SELECT id FROM executions WHERE account_mode=? AND benchmark_price IS NOT NULL").bind(accountMode).all<{ id: string }>(),
      d1.prepare("SELECT base_currency, initial_cash_hkd, default_fx_rate FROM settings WHERE id=?").bind(scope.settingsId).first<{ base_currency: string; initial_cash_hkd: string; default_fx_rate: string }>(),
    ]);
    existingExecutions.results = existingExecutions.results.filter((row) => ownsScopedValue(scope, row.id));
    existingTrades.results = existingTrades.results.filter((row) => ownsScopedValue(scope, row.id));
    existingOrders.results = existingOrders.results.filter((row) => ownsScopedValue(scope, row.id));
    existingLifecycleFills.results = existingLifecycleFills.results.filter((row) => ownsScopedValue(scope, row.trade_id));
    existingBenchmarks.results = existingBenchmarks.results.filter((row) => ownsScopedValue(scope, row.id));
    const detectedCurrency = requireCompatibleIbkrCurrency([
      ...parsed.accountSummaries.map((row) => row.currency),
      ...parsed.dailyPerformance.map((row) => row.currency),
    ], setting?.base_currency || "USD");
    const fxRateFor = (instrumentCurrency: string, reportedRate?: string | null) => resolveIbkrFxRate({
      instrumentCurrency,
      accountCurrency: detectedCurrency,
      reportedRate,
      configuredUsdHkdRate: setting?.default_fx_rate,
    });
    for (const item of parsed.trades) fxRateFor(item.currency, item.fxRate);
    for (const price of parsed.prices) fxRateFor(price.currency, price.fxRate);
    const executionRows = new Map(existingExecutions.results.map((row) => [row.id, row]));
    const benchmarkedExecutionIds = new Set(existingBenchmarks.results.map((row) => row.id));
    const tradeIds = new Set(existingTrades.results.map((row) => row.id));
    const orderRows = new Map(existingOrders.results.map((row) => [row.id, row]));
    const tradesById = new Map(existingTrades.results.map((row) => [row.id, row]));
    const executionIdFor = (brokerAccountId: string, rawId: string) => {
      const canonical = scopedValue(scope, accountScopedIbkrId(accountMode, brokerAccountId, rawId));
      if (executionRows.has(canonical)) return canonical;
      const legacy = scopedValue(scope, scopedIbkrId(accountMode, rawId));
      const legacyRow = executionRows.get(legacy);
      return legacyRow && (!legacyRow.broker_account_id || ibkrAccountKey(legacyRow.broker_account_id) === ibkrAccountKey(brokerAccountId)) ? legacy : canonical;
    };
    const orderIdFor = (brokerAccountId: string, rawId: string) => {
      const canonical = scopedValue(scope, accountScopedIbkrId(accountMode, brokerAccountId, rawId));
      if (orderRows.has(canonical)) return canonical;
      const legacy = scopedValue(scope, scopedIbkrId(accountMode, rawId));
      const legacyRow = orderRows.get(legacy);
      return legacyRow && (!legacyRow.broker_account_id || ibkrAccountKey(legacyRow.broker_account_id) === ibkrAccountKey(brokerAccountId)) ? legacy : canonical;
    };
    const quantityByTrade = new Map<string, Decimal>();
    for (const fill of existingLifecycleFills.results) {
      const signed = new Decimal(fill.quantity).mul(fill.side === "BUY" ? 1 : -1);
      quantityByTrade.set(fill.trade_id, (quantityByTrade.get(fill.trade_id) || new Decimal(0)).plus(signed));
    }
    const openByPosition = new Map<string, { id: string; quantity: Decimal; openedAt: string | null }>();
    for (const trade of existingTrades.results.sort((a, b) => (a.opened_at || "").localeCompare(b.opened_at || ""))) {
      const quantity = quantityByTrade.get(trade.id) || new Decimal(0);
      if (!quantity.isZero() && trade.status !== "cancelled" && trade.broker_account_id) {
        openByPosition.set(ibkrPositionKey(trade.broker_account_id, trade.ticker), { id: trade.id, quantity, openedAt: trade.opened_at });
      }
    }
    const statements: D1PreparedStatement[] = [];
    let imported = 0;
    let skipped = 0;
    const now = new Date().toISOString();
    if (accountMode === "live" && /^[A-Z]{3}$/.test(detectedCurrency)) {
      statements.push(d1.prepare("UPDATE settings SET base_currency=?,updated_at=? WHERE id=?")
        .bind(detectedCurrency, now, scope.settingsId));
    }

    for (const item of [...parsed.trades].sort((a, b) => a.executedAtUtc.localeCompare(b.executedAtUtc) || a.executionId.localeCompare(b.executionId))) {
      const executionId = executionIdFor(item.accountId, item.executionId);
      const baseOrderId = orderIdFor(item.accountId, item.orderId);
      const positionKey = ibkrPositionKey(item.accountId, item.ticker);
      const local = new Date(item.executedAtUtc).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).replace(" ", "T") + "+09:00";
      const existingExecution = executionRows.get(executionId);
      if (existingExecution) {
        existingExecution.broker_account_id = item.accountId;
        statements.push(d1.prepare("UPDATE executions SET broker_account_id=?,executed_at_utc=?,executed_at_local=?,fx_rate=?,updated_at=? WHERE id=? AND account_mode=?")
          .bind(item.accountId, item.executedAtUtc, local, fxRateFor(item.currency, item.fxRate), now, executionId, accountMode));
        statements.push(d1.prepare("UPDATE trades SET broker_account_id=?,opened_at=CASE WHEN opened_at IS NULL OR opened_at>? THEN ? ELSE opened_at END,updated_at=? WHERE id=? AND account_mode=?")
          .bind(item.accountId, item.executedAtUtc, item.executedAtUtc, now, existingExecution.trade_id, accountMode));
        statements.push(d1.prepare("UPDATE orders SET broker_account_id=?,updated_at=? WHERE trade_id=? AND account_mode=?")
          .bind(item.accountId, now, existingExecution.trade_id, accountMode));
        const trade = tradesById.get(existingExecution.trade_id);
        if (trade) trade.broker_account_id = item.accountId;
        for (const order of orderRows.values()) {
          if (order.trade_id === existingExecution.trade_id) order.broker_account_id = item.accountId;
        }
        const quantity = quantityByTrade.get(existingExecution.trade_id) || new Decimal(0);
        if (trade && !quantity.isZero() && trade.status !== "cancelled") {
          openByPosition.set(positionKey, { id: trade.id, quantity, openedAt: trade.opened_at });
        }
        skipped++;
        continue;
      }
      let lifecycle = openByPosition.get(positionKey);
      if (!lifecycle) {
        const date = item.executedAtUtc.slice(0, 10).replaceAll("-", "");
        const safeAccount = ibkrAccountKey(item.accountId);
        const safeTicker = cleanIbkrId(item.ticker) || "INSTRUMENT";
        const tradeId = scopedValue(scope, `${accountMode === "paper" ? "PAPER" : "LIVE"}-${safeAccount}-${safeTicker}-${date}-${crypto.randomUUID().slice(0, 8)}`);
        statements.push(d1.prepare(`INSERT INTO trades (id,account_mode,broker_account_id,ticker,name,strategy,direction,status,setup,thesis,catalyst,holding_period,planned_entry,initial_stop,current_stop,target_1,target_2,account_equity_hkd,risk_percent,position_cap_hkd,fx_rate,invalidation,exit_rules,pre_trade_emotion,confidence,notes,thesis_intact,opened_at,closed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(tradeId, accountMode, item.accountId, item.ticker, item.name, accountMode === "paper" ? "Swing" : "Unclassified", item.side === "SELL" ? "Short" : "Long", "open", "IBKR 自动同步", "", "", "", null, null, null, null, null, setting?.initial_cash_hkd || "0", "0", "0", fxRateFor(item.currency, item.fxRate), "", "", "", 3, `${accountMode === "paper" ? "Paper" : "LIVE"} · IBKR ${item.accountId.slice(-4)}`, 1, item.executedAtUtc, null, now, now));
        statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), tradeId, "lifecycle_open", `开始 ${item.side === "SELL" ? "Short" : "Long"} 完整交易`, "首次开仓成交由 IBKR Flex 自动导入", item.executedAtUtc, now, now));
        tradeIds.add(tradeId);
        lifecycle = { id: tradeId, quantity: new Decimal(0), openedAt: item.executedAtUtc };
      }
      const tradeId = lifecycle.id;
      let orderId = baseOrderId;
      const existingOrder = orderRows.get(orderId);
      if (existingOrder && existingOrder.trade_id !== tradeId) orderId = `${baseOrderId}-LIFE-${crypto.randomUUID().slice(0, 8)}`;
      if (!orderRows.has(orderId)) {
        statements.push(d1.prepare("INSERT INTO orders (id,account_mode,broker_account_id,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(orderId, accountMode, item.accountId, tradeId, item.side, item.orderType, item.tif, null, null, "filled", item.executedAtUtc, now, now));
        orderRows.set(orderId, { id: orderId, trade_id: tradeId, broker_account_id: item.accountId });
      }
      statements.push(d1.prepare("INSERT INTO executions (id,account_mode,broker_account_id,trade_id,order_id,ticker,executed_at_utc,executed_at_local,side,quantity,order_type,tif,planned_price,final_limit_price,bid,ask,benchmark_price,benchmark_source,benchmark_at,fill_price,commission,exchange,fx_rate,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(executionId, accountMode, item.accountId, tradeId, orderId, item.ticker, item.executedAtUtc, local, item.side, item.quantity, item.orderType, item.tif, null, null, null, null, null, null, null, item.fillPrice, item.commission, item.exchange, fxRateFor(item.currency, item.fxRate), item.notes, now, now));
      executionRows.set(executionId, { id: executionId, trade_id: tradeId, broker_account_id: item.accountId });
      const signed = new Decimal(item.quantity).mul(item.side === "BUY" ? 1 : -1);
      const previousQuantity = lifecycle.quantity;
      const nextQuantity = previousQuantity.plus(signed);
      const crossedZero = !previousQuantity.isZero() && !nextQuantity.isZero() && previousQuantity.isPositive() !== nextQuantity.isPositive();
      if (crossedZero) {
        statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), tradeId, "lifecycle_reversal", "检测到反手成交", "单笔成交跨越零仓位，请在交易详情中手工拆分", item.executedAtUtc, now, now));
      }
      if (nextQuantity.isZero()) {
        statements.push(d1.prepare("UPDATE trades SET status='closed',closed_at=?,updated_at=? WHERE id=?").bind(item.executedAtUtc, now, tradeId));
        statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .bind(scopedValue(scope, crypto.randomUUID()), tradeId, "lifecycle_close", "完整交易结束", "仓位已归零", item.executedAtUtc, now, now));
        openByPosition.delete(positionKey);
      } else {
        lifecycle.quantity = nextQuantity;
        openByPosition.set(positionKey, lifecycle);
        statements.push(d1.prepare("UPDATE trades SET status='open',closed_at=NULL,opened_at=CASE WHEN opened_at IS NULL OR opened_at>? THEN ? ELSE opened_at END,updated_at=? WHERE id=?")
          .bind(item.executedAtUtc, item.executedAtUtc, now, tradeId));
      }
      imported++;
    }

    for (const price of parsed.prices) {
      statements.push(d1.prepare("INSERT INTO price_marks (ticker,price,fx_rate,source,marked_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,fx_rate=excluded.fx_rate,source=excluded.source,marked_at=excluded.marked_at,updated_at=excluded.updated_at WHERE excluded.marked_at >= price_marks.marked_at")
        .bind(scopedTicker(scope, price.ticker), price.price, fxRateFor(price.currency, price.fxRate), price.source, price.markedAt, now, now));
    }
    for (const summary of parsed.accountSummaries) {
      const legacyId = scopedValue(scope, `${accountMode}-ibkr-flex-${summary.reportDate}`);
      const snapshotId = scopedValue(scope, accountScopedIbkrId(accountMode, summary.accountId, `ibkr-flex-${summary.reportDate}`));
      statements.push(d1.prepare("DELETE FROM account_snapshots WHERE id=? AND broker_account_id='' ").bind(legacyId));
      statements.push(d1.prepare("INSERT INTO account_snapshots (id,account_mode,broker_account_id,provider,currency,net_liquidation,cash,stock,report_date,synced_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account_mode=excluded.account_mode,broker_account_id=excluded.broker_account_id,currency=excluded.currency,net_liquidation=excluded.net_liquidation,cash=excluded.cash,stock=excluded.stock,synced_at=excluded.synced_at,updated_at=excluded.updated_at")
        .bind(snapshotId, accountMode, summary.accountId, provider, summary.currency, summary.netLiquidation, summary.cash, summary.stock, summary.reportDate, now, now, now));
    }
    const dailyPerformance = parsed.dailyPerformance.filter((row) => row.fromDate === row.toDate);
    for (const row of dailyPerformance) {
      const legacyId = scopedValue(scope, `${accountMode}-ibkr-change-nav-${row.reportDate}`);
      const performanceId = scopedValue(scope, accountScopedIbkrId(accountMode, row.accountId, `ibkr-change-nav-${row.reportDate}`));
      statements.push(d1.prepare("DELETE FROM daily_account_performance WHERE id=? AND broker_account_id='' ").bind(legacyId));
      statements.push(d1.prepare("INSERT INTO daily_account_performance (id,account_mode,broker_account_id,provider,currency,report_date,from_date,to_date,starting_nav,ending_nav,external_flows,daily_pnl,mtm,realized,change_in_unrealized,commissions,dividends,interest,fees,fx_translation,other,twr,synced_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account_mode=excluded.account_mode,broker_account_id=excluded.broker_account_id,provider=excluded.provider,currency=excluded.currency,report_date=excluded.report_date,from_date=excluded.from_date,to_date=excluded.to_date,starting_nav=excluded.starting_nav,ending_nav=excluded.ending_nav,external_flows=excluded.external_flows,daily_pnl=excluded.daily_pnl,mtm=excluded.mtm,realized=excluded.realized,change_in_unrealized=excluded.change_in_unrealized,commissions=excluded.commissions,dividends=excluded.dividends,interest=excluded.interest,fees=excluded.fees,fx_translation=excluded.fx_translation,other=excluded.other,twr=excluded.twr,synced_at=excluded.synced_at,updated_at=excluded.updated_at")
        .bind(performanceId, accountMode, row.accountId, provider, row.currency, row.reportDate, row.fromDate, row.toDate, row.startingNav, row.endingNav, row.externalFlows, row.dailyPnl, row.mtm, row.realized, row.changeInUnrealized, row.commissions, row.dividends, row.interest, row.fees, row.fxTranslation, row.other, row.twr, now, now, now));
    }

    let benchmarked = 0;
    let storedBars = 0;
    const marketErrors: string[] = [];
    if (env.MASSIVE_API_KEY) {
      const byTicker = new Map<string, typeof parsed.trades>();
      for (const trade of parsed.trades.filter((item) => item.assetCategory === "STK")) {
        byTicker.set(trade.ticker, [...(byTicker.get(trade.ticker) || []), trade]);
      }
      const fxByTicker = new Map(parsed.prices.map((price) => [price.ticker, price.fxRate]));
      for (const [ticker, tickerTrades] of byTicker) {
        const pendingTrades = tickerTrades.filter((trade) => !benchmarkedExecutionIds.has(executionIdFor(trade.accountId, trade.executionId)));
        // Daily prices are refreshed separately. Do not spend a Massive call
        // when every fill for this ticker already has its one-minute VWAP.
        if (!pendingTrades.length) continue;
        try {
          const chartTo = Date.now();
          const chartFrom = chartTo - 7 * 24 * 60 * 60 * 1000;
          const timestamps = pendingTrades.map((trade) => new Date(trade.executedAtUtc).getTime());
          const earliestExecution = Math.floor(Math.min(...timestamps) / 60_000) * 60_000;
          const combinedFrom = Math.min(chartFrom, Math.max(earliestExecution, chartTo - 30 * 24 * 60 * 60 * 1000));
          const chartData = await fetchMassiveBars({ apiKey: env.MASSIVE_API_KEY, ticker, multiplier: 1, timespan: "minute", from: combinedFrom, to: chartTo });
          for (const trade of pendingTrades) {
            const benchmark = minuteBenchmark(chartData.bars, trade.executedAtUtc);
            if (!benchmark) continue;
            statements.push(d1.prepare("UPDATE executions SET benchmark_price=?,benchmark_source=?,benchmark_at=?,updated_at=? WHERE id=? AND account_mode=?")
              .bind(benchmark.price, benchmark.source, benchmark.benchmarkAt, now, executionIdFor(trade.accountId, trade.executionId), accountMode));
            benchmarked++;
            benchmarkedExecutionIds.add(executionIdFor(trade.accountId, trade.executionId));
          }
          const chartBars = chartData.bars.slice(-120);
          // Preserve daily history if a later daily request is rate-limited.
          statements.push(d1.prepare("DELETE FROM market_bars WHERE ticker=? AND interval='1m'").bind(ticker));
          for (const bar of chartBars) {
            const barTime = new Date(bar.t).toISOString();
            statements.push(d1.prepare("INSERT INTO market_bars (id,ticker,interval,bar_time,open,high,low,close,vwap,volume,source,fetched_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,vwap=excluded.vwap,volume=excluded.volume,source=excluded.source,fetched_at=excluded.fetched_at,updated_at=excluded.updated_at")
              .bind(`${ticker}-1m-${bar.t}`, ticker, "1m", barTime, String(bar.o), String(bar.h), String(bar.l), String(bar.c), bar.vw === undefined ? null : String(bar.vw), String(bar.v), `massive-1m-${chartData.status.toLowerCase()}`, now, now, now));
          }
          storedBars += chartBars.length;
          const latest = chartBars.at(-1);
          if (latest) statements.push(d1.prepare("INSERT INTO price_marks (ticker,price,fx_rate,source,marked_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,fx_rate=excluded.fx_rate,source=excluded.source,marked_at=excluded.marked_at,updated_at=excluded.updated_at WHERE excluded.marked_at >= price_marks.marked_at")
            .bind(scopedTicker(scope, ticker), String(latest.c), fxRateFor(tickerTrades[0]?.currency || "USD", fxByTicker.get(ticker) || tickerTrades[0]?.fxRate), `massive-1m-${chartData.status.toLowerCase()}`, new Date(latest.t).toISOString(), now, now));
        } catch (error) {
          marketErrors.push(`${ticker}: ${error instanceof Error ? error.message : "行情读取失败"}`);
        }
      }
    }
    for (let index = 0; index < statements.length; index += 75) await d1.batch(statements.slice(index, index + 75));
    const modeLabel = accountMode === "paper" ? "PAPER" : "LIVE";
    const marketMessage = env.MASSIVE_API_KEY ? `；行情：${benchmarked} 笔 VWAP 估算，${storedBars} 个分钟点${marketErrors.length ? `，${marketErrors.length} 个标的失败` : ""}` : "";
    const message = `${modeLabel} 同步完成：新增 ${imported} 笔成交，保存 ${dailyPerformance.length} 天账户盈亏，更新 ${parsed.prices.length} 个价格，跳过 ${skipped} 笔重复成交，忽略 ${parsed.ignoredAutoFx} 笔自动换汇${marketMessage}`;
    await d1.prepare("UPDATE sync_runs SET status=?,imported_executions=?,updated_prices=?,skipped_duplicates=?,message=?,completed_at=?,updated_at=? WHERE id=?")
      .bind("success", imported, parsed.prices.length, skipped, message, now, now, id).run();
    return Response.json({ ok: true, accountMode, importedExecutions: imported, updatedPrices: parsed.prices.length, skippedDuplicates: skipped, ignoredAutoFx: parsed.ignoredAutoFx, benchmarkedExecutions: benchmarked, marketBars: storedBars, marketErrors, accountSnapshotDays: parsed.accountSummaries.length, dailyPerformanceDays: dailyPerformance.length, accountSummary: parsed.accountSummary, message });
  } catch (error) {
    const completedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : "IBKR 同步失败";
    await d1.prepare("UPDATE sync_runs SET status=?,message=?,completed_at=?,updated_at=? WHERE id=?")
      .bind("failed", message, completedAt, completedAt, id).run();
    const status = error instanceof IbkrFlexError || error instanceof IbkrDataCompatibilityError ? error.httpStatus : 500;
    const code = error instanceof IbkrFlexError ? error.code : "IBKR_SYNC_FAILED";
    return Response.json({ error: message, code, retryable: status === 409 || status === 429 || status >= 500 }, { status });
  }
}

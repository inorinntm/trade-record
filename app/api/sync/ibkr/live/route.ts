import { env } from "cloudflare:workers";
import Decimal from "decimal.js";
import { z } from "zod";
import { ensureUserWorkspace } from "../../../../../db/bootstrap";
import { getD1 } from "../../../../../db";
import { buildLiveAccountSnapshots, gatewayPositionOpeningBalance, ibkrLiveSnapshotSchema, liveInstrumentKey, parseIbkrExecutionTime } from "../../../../../lib/ibkr-live";
import { accountScopedIbkrId, IbkrDataCompatibilityError, ibkrAccountKey, ibkrPositionKey, requireCompatibleIbkrCurrency, resolveIbkrFxRate, scopedIbkrId } from "../../../../../lib/ibkr";
import { userDataScope } from "../../../../../lib/user-scope";

function loopbackRequest(request: Request) {
  const hostname = new URL(request.url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function secretMatches(request: Request, configuredSecret: string | undefined) {
  if (!configuredSecret) return loopbackRequest(request);
  const received = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  if (received.length !== configuredSecret.length) return false;
  let difference = 0;
  for (let index = 0; index < received.length; index++) difference |= received.charCodeAt(index) ^ configuredSecret.charCodeAt(index);
  return difference === 0;
}

const gatewayControlSchema = z.object({
  enabled: z.boolean(),
  accountMode: z.enum(["live", "paper"]),
});

async function gatewaySetting(settingsId: string) {
  return getD1().prepare("SELECT gateway_sync_enabled,gateway_account_mode FROM trading_integrations WHERE id=?").bind(settingsId)
    .first<{ gateway_sync_enabled: number; gateway_account_mode: "live" | "paper" }>();
}

export async function GET(request: Request) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  if (!scope.legacy) return Response.json({ provider: "IB Gateway socket", available: false, enabled: false, connected: false, accountMode: "live", connectedAccountMode: null, lastSeenAt: null, message: "Gateway is available only in the owner workspace.", recognizedPositions: [], readOnly: true }, { headers: { "Cache-Control": "no-store" } });
  const d1 = getD1();
  const [latest, setting] = await Promise.all([
    d1.prepare("SELECT account_mode,completed_at,message FROM sync_runs WHERE provider='ibkr-live' AND status='success' AND id NOT LIKE 'usr:%' ORDER BY completed_at DESC LIMIT 1")
      .first<{ account_mode: "live" | "paper"; completed_at: string | null; message: string }>(),
    gatewaySetting(scope.settingsId),
  ]);
  const lastSeenAt = latest?.completed_at || null;
  const accountMode = setting?.gateway_account_mode === "paper" ? "paper" : "live";
  const recognized = await d1.prepare(`SELECT t.ticker,
    SUM(CASE WHEN e.side='BUY' THEN CAST(e.quantity AS REAL) ELSE -CAST(e.quantity AS REAL) END) AS quantity,
    p.price,p.source,p.marked_at AS markedAt
    FROM executions e JOIN trades t ON t.id=e.trade_id
    LEFT JOIN price_marks p ON p.ticker=t.ticker
    WHERE t.account_mode=? AND e.account_mode=? AND t.id NOT LIKE 'usr:%'
    GROUP BY t.ticker,p.price,p.source,p.marked_at
    HAVING ABS(SUM(CASE WHEN e.side='BUY' THEN CAST(e.quantity AS REAL) ELSE -CAST(e.quantity AS REAL) END)) > 0.00000001
    ORDER BY t.ticker`).bind(accountMode, accountMode).all<{ ticker: string; quantity: number; price: string | null; source: string | null; markedAt: string | null }>();
  const connected = Boolean(lastSeenAt && latest?.account_mode === accountMode && Date.now() - new Date(lastSeenAt).getTime() < 45_000);
  return Response.json({
    provider: "IB Gateway socket",
    available: Boolean(env.IBKR_LIVE_SYNC_SECRET) || loopbackRequest(request),
    enabled: Boolean(setting?.gateway_sync_enabled),
    connected,
    accountMode,
    connectedAccountMode: latest?.account_mode || null,
    lastSeenAt,
    message: latest?.message || null,
    recognizedPositions: recognized.results.map((row) => ({ ticker: row.ticker, quantity: String(row.quantity), price: row.price, priceSource: row.source, priceAt: row.markedAt })),
    readOnly: true,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const configuredSecret = env.IBKR_LIVE_SYNC_SECRET?.trim();
  if (!secretMatches(request, configuredSecret)) return Response.json({ error: "IBKR live bridge is not authorized" }, { status: 401 });
  const scope = userDataScope(request);
  if (!scope.legacy) return Response.json({ error: "IB Gateway is available only in the owner workspace." }, { status: 403 });
  await ensureUserWorkspace(scope.settingsId);
  const input = gatewayControlSchema.parse(await request.json());
  const d1 = getD1();
  const now = new Date().toISOString();
  await d1.prepare(`INSERT INTO trading_integrations (
    id,ibkr_flex_timezone,gateway_sync_enabled,gateway_account_mode,trade_ai_provider,trade_ai_api_base,trade_ai_model,created_at,updated_at
  ) VALUES ('default','America/New_York',?,?,'OpenRouter','https://openrouter.ai/api/v1','openai/gpt-5.6-luna-pro',?,?)
  ON CONFLICT(id) DO UPDATE SET gateway_sync_enabled=excluded.gateway_sync_enabled,gateway_account_mode=excluded.gateway_account_mode,updated_at=excluded.updated_at`)
    .bind(input.enabled ? 1 : 0, input.accountMode, now, now).run();
  return Response.json({ ok: true, enabled: input.enabled, accountMode: input.accountMode });
}

export async function POST(request: Request) {
  const configuredSecret = env.IBKR_LIVE_SYNC_SECRET?.trim();
  if (!secretMatches(request, configuredSecret)) return Response.json({ error: "IBKR live bridge is not authorized" }, { status: 401 });
  const scope = userDataScope(request);
  if (!scope.legacy) return Response.json({ error: "IB Gateway is available only in the owner workspace." }, { status: 403 });
  await ensureUserWorkspace(scope.settingsId);
  const input = ibkrLiveSnapshotSchema.parse(await request.json());
  const d1 = getD1();
  const gateway = await gatewaySetting(scope.settingsId);
  const selectedMode = gateway?.gateway_account_mode === "paper" ? "paper" : "live";
  if (!gateway?.gateway_sync_enabled) return Response.json({ error: "IB Gateway real-time sync is disabled in Settings" }, { status: 409 });
  if (input.accountMode !== selectedMode) return Response.json({ error: `IB Gateway is configured for ${selectedMode.toUpperCase()} in Settings` }, { status: 409 });
  const now = new Date().toISOString();
  const provider = "ibkr-live";
  const accountMode = input.accountMode;
  const [existingExecutionRows, tradeRows, fillRows, orderRows, setting] = await Promise.all([
    d1.prepare("SELECT id,trade_id,broker_account_id FROM executions WHERE account_mode=? AND id NOT LIKE 'usr:%'").bind(accountMode).all<{ id: string; trade_id: string; broker_account_id: string }>(),
    d1.prepare("SELECT id,ticker,status,opened_at,broker_account_id FROM trades WHERE account_mode=? AND id NOT LIKE 'usr:%'").bind(accountMode).all<{ id: string; ticker: string; status: string; opened_at: string | null; broker_account_id: string }>(),
    d1.prepare("SELECT trade_id,side,quantity FROM executions WHERE account_mode=? AND trade_id NOT LIKE 'usr:%'").bind(accountMode).all<{ trade_id: string; side: "BUY" | "SELL"; quantity: string }>(),
    d1.prepare("SELECT id,trade_id,broker_account_id FROM orders WHERE account_mode=? AND id NOT LIKE 'usr:%'").bind(accountMode).all<{ id: string; trade_id: string; broker_account_id: string }>(),
    d1.prepare("SELECT base_currency,initial_cash_hkd,default_fx_rate FROM settings WHERE id='default'").first<{ base_currency: string; initial_cash_hkd: string; default_fx_rate: string }>(),
  ]);

  const accountSnapshots = buildLiveAccountSnapshots(input.accountValues);
  let baseCurrency: string;
  try {
    baseCurrency = requireCompatibleIbkrCurrency(accountSnapshots.map((snapshot) => snapshot.currency), setting?.base_currency || "USD");
  } catch (error) {
    if (error instanceof IbkrDataCompatibilityError) return Response.json({ error: error.message }, { status: error.httpStatus });
    throw error;
  }
  const fxRateFor = (instrumentCurrency: string) => resolveIbkrFxRate({
    instrumentCurrency,
    accountCurrency: baseCurrency,
    configuredUsdHkdRate: setting?.default_fx_rate,
  });
  try {
    for (const item of input.executions) fxRateFor(item.currency);
    for (const position of input.positions) fxRateFor(position.currency);
  } catch (error) {
    if (error instanceof IbkrDataCompatibilityError) return Response.json({ error: error.message }, { status: error.httpStatus });
    throw error;
  }
  const existingExecutions = new Map(existingExecutionRows.results.map((row) => [row.id, row]));
  const existingOrders = new Map(orderRows.results.map((row) => [row.id, row]));
  const tradesById = new Map(tradeRows.results.map((row) => [row.id, row]));
  const executionIdFor = (brokerAccountId: string, rawId: string) => {
    const canonical = accountScopedIbkrId(accountMode, brokerAccountId, rawId);
    if (existingExecutions.has(canonical)) return canonical;
    const legacy = scopedIbkrId(accountMode, rawId);
    const legacyRow = existingExecutions.get(legacy);
    return legacyRow && (!legacyRow.broker_account_id || ibkrAccountKey(legacyRow.broker_account_id) === ibkrAccountKey(brokerAccountId)) ? legacy : canonical;
  };
  const orderIdFor = (brokerAccountId: string, rawId: string) => {
    const canonical = accountScopedIbkrId(accountMode, brokerAccountId, rawId);
    if (existingOrders.has(canonical)) return canonical;
    const legacy = scopedIbkrId(accountMode, rawId);
    const legacyRow = existingOrders.get(legacy);
    return legacyRow && (!legacyRow.broker_account_id || ibkrAccountKey(legacyRow.broker_account_id) === ibkrAccountKey(brokerAccountId)) ? legacy : canonical;
  };
  const quantityByTrade = new Map<string, Decimal>();
  for (const fill of fillRows.results) {
    const signed = new Decimal(fill.quantity).mul(fill.side === "BUY" ? 1 : -1);
    quantityByTrade.set(fill.trade_id, (quantityByTrade.get(fill.trade_id) || new Decimal(0)).plus(signed));
  }
  const openByPosition = new Map<string, { id: string; quantity: Decimal; openedAt: string | null }>();
  for (const trade of tradeRows.results.sort((a, b) => (a.opened_at || "").localeCompare(b.opened_at || ""))) {
    const quantity = quantityByTrade.get(trade.id) || new Decimal(0);
    if (!quantity.isZero() && trade.status !== "cancelled" && trade.broker_account_id) {
      openByPosition.set(ibkrPositionKey(trade.broker_account_id, trade.ticker), { id: trade.id, quantity, openedAt: trade.opened_at });
    }
  }

  const statements: D1PreparedStatement[] = [];
  const touchedTradeIds = new Set<string>();
  let imported = 0;
  let recovered = 0;
  let updated = 0;
  let skipped = 0;

  for (const item of [...input.executions].sort((a, b) => a.time.localeCompare(b.time) || a.execId.localeCompare(b.execId))) {
    const ticker = liveInstrumentKey(item);
    const positionKey = ibkrPositionKey(item.accountId, ticker);
    const executionId = executionIdFor(item.accountId, item.execId);
    const executedAtUtc = parseIbkrExecutionTime(item.time);
    const local = new Date(executedAtUtc).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).replace(" ", "T") + "+09:00";
    const commission = item.commission === undefined ? null : String(Math.abs(item.commission));
    const existingExecution = existingExecutions.get(executionId);
    if (existingExecution) {
      existingExecution.broker_account_id = item.accountId;
      statements.push(d1.prepare("UPDATE executions SET broker_account_id=?,executed_at_utc=?,executed_at_local=?,fill_price=?,commission=COALESCE(?,commission),exchange=?,updated_at=? WHERE id=? AND account_mode=?")
        .bind(item.accountId, executedAtUtc, local, String(item.price), commission, item.exchange, now, executionId, accountMode));
      statements.push(d1.prepare("UPDATE trades SET broker_account_id=?,updated_at=? WHERE id=? AND account_mode=?")
        .bind(item.accountId, now, existingExecution.trade_id, accountMode));
      statements.push(d1.prepare("UPDATE orders SET broker_account_id=?,updated_at=? WHERE trade_id=? AND account_mode=?")
        .bind(item.accountId, now, existingExecution.trade_id, accountMode));
      const trade = tradesById.get(existingExecution.trade_id);
      if (trade) trade.broker_account_id = item.accountId;
      for (const order of existingOrders.values()) {
        if (order.trade_id === existingExecution.trade_id) order.broker_account_id = item.accountId;
      }
      const quantity = quantityByTrade.get(existingExecution.trade_id) || new Decimal(0);
      if (trade && !quantity.isZero() && trade.status !== "cancelled") {
        openByPosition.set(positionKey, { id: trade.id, quantity, openedAt: trade.opened_at });
      }
      touchedTradeIds.add(existingExecution.trade_id);
      skipped++;
      continue;
    }

    let lifecycle = openByPosition.get(positionKey);
    if (!lifecycle) {
      const date = executedAtUtc.slice(0, 10).replaceAll("-", "");
      const safeAccount = ibkrAccountKey(item.accountId);
      const tradeId = `${accountMode === "paper" ? "PAPER" : "LIVE"}-${safeAccount}-${ticker.replace(/[^A-Z0-9]+/g, "-")}-${date}-${crypto.randomUUID().slice(0, 8)}`;
      const direction = item.side === "SELL" ? "Short" : "Long";
      const name = item.name || (item.securityType === "STK" ? ticker : `${item.ticker} ${item.securityType}`);
      statements.push(d1.prepare(`INSERT INTO trades (id,account_mode,broker_account_id,ticker,name,strategy,direction,status,setup,thesis,catalyst,holding_period,planned_entry,initial_stop,current_stop,target_1,target_2,account_equity_hkd,risk_percent,position_cap_hkd,fx_rate,invalidation,exit_rules,pre_trade_emotion,confidence,notes,thesis_intact,opened_at,closed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(tradeId, accountMode, item.accountId, ticker, name, accountMode === "paper" ? "Swing" : "Unclassified", direction, "open", "IB Gateway real-time import", "", "", "", null, null, null, null, null, setting?.initial_cash_hkd || "0", "0", "0", fxRateFor(item.currency), "", "", "Neutral", 3, `${accountMode.toUpperCase()} · IB Gateway read-only`, 1, executedAtUtc, null, now, now));
      statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), tradeId, "lifecycle_open", `Open ${direction}`, "Created from an IB Gateway execution", executedAtUtc, now, now));
      lifecycle = { id: tradeId, quantity: new Decimal(0), openedAt: executedAtUtc };
    }

    const tradeId = lifecycle.id;
    let orderId = orderIdFor(item.accountId, item.orderId || item.permId || `ORDER-${item.execId}`);
    if (existingOrders.has(orderId) && existingOrders.get(orderId)?.trade_id !== tradeId) orderId = `${orderId}-${crypto.randomUUID().slice(0, 8)}`;
    if (!existingOrders.has(orderId)) {
      statements.push(d1.prepare("INSERT INTO orders (id,account_mode,broker_account_id,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(orderId, accountMode, item.accountId, tradeId, item.side, item.orderType, "DAY", null, null, "filled", executedAtUtc, now, now));
      existingOrders.set(orderId, { id: orderId, trade_id: tradeId, broker_account_id: item.accountId });
    }
    statements.push(d1.prepare("INSERT INTO executions (id,account_mode,broker_account_id,trade_id,order_id,ticker,executed_at_utc,executed_at_local,side,quantity,order_type,tif,planned_price,final_limit_price,bid,ask,benchmark_price,benchmark_source,benchmark_at,fill_price,commission,exchange,fx_rate,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(executionId, accountMode, item.accountId, tradeId, orderId, ticker, executedAtUtc, local, item.side, String(item.quantity), item.orderType, "DAY", null, null, null, null, null, null, null, String(item.price), commission || "0", item.exchange, fxRateFor(item.currency), `IB Gateway · ${item.securityType}`, now, now));
    statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind(crypto.randomUUID(), tradeId, "execution", `${item.side} ${item.quantity} @ ${item.price}`, `IB Gateway · ${item.exchange || "SMART"}`, executedAtUtc, now, now));
    existingExecutions.set(executionId, { id: executionId, trade_id: tradeId, broker_account_id: item.accountId });
    touchedTradeIds.add(tradeId);
    const signed = new Decimal(item.quantity).mul(item.side === "BUY" ? 1 : -1);
    const previous = lifecycle.quantity;
    const next = previous.plus(signed);
    if (next.isZero()) {
      statements.push(d1.prepare("UPDATE trades SET status='closed',closed_at=?,updated_at=? WHERE id=?").bind(executedAtUtc, now, tradeId));
      statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), tradeId, "lifecycle_close", "Position closed", "Position returned to zero", executedAtUtc, now, now));
      openByPosition.delete(positionKey);
    } else {
      lifecycle.quantity = next;
      openByPosition.set(positionKey, lifecycle);
      statements.push(d1.prepare("UPDATE trades SET status='open',closed_at=NULL,opened_at=CASE WHEN opened_at IS NULL OR opened_at>? THEN ? ELSE opened_at END,updated_at=? WHERE id=?")
        .bind(executedAtUtc, executedAtUtc, now, tradeId));
    }
    imported++;
  }

  for (const position of input.positions) {
    const ticker = liveInstrumentKey(position);
    const positionKey = ibkrPositionKey(position.accountId, ticker);
    const fxRate = fxRateFor(position.currency);
    const gatewayQuantity = new Decimal(position.position);
    const openingBalance = gatewayPositionOpeningBalance(position);

    // reqExecutions only exposes a limited recent window. A holding acquired
    // before the bridge started can therefore exist in Gateway positions while
    // having no local trade lifecycle. Create one clearly-labelled opening
    // balance so the Positions view reflects the broker's current inventory.
    if (openingBalance && !openByPosition.has(positionKey)) {
      const capturedAtUtc = new Date(input.capturedAt).toISOString();
      const local = new Date(capturedAtUtc).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }).replace(" ", "T") + "+09:00";
      const date = capturedAtUtc.slice(0, 10).replaceAll("-", "");
      const safeTicker = ticker.replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "POSITION";
      const safeAccount = position.accountId.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "ACCOUNT";
      const tradeId = `${accountMode === "paper" ? "PAPER" : "LIVE"}-${safeAccount}-${safeTicker}-${date}-SNAPSHOT-${crypto.randomUUID().slice(0, 8)}`;
      const { direction, side, quantity, price } = openingBalance;
      const name = position.name || (position.securityType === "STK" ? ticker : `${position.ticker} ${position.securityType}`);
      let orderId = accountScopedIbkrId(accountMode, position.accountId, `GATEWAY-POSITION-${safeTicker}-ORDER`);
      let executionId = accountScopedIbkrId(accountMode, position.accountId, `GATEWAY-POSITION-${safeTicker}-OPENING`);
      if (existingOrders.has(orderId)) orderId = `${orderId}-${crypto.randomUUID().slice(0, 8)}`;
      if (existingExecutions.has(executionId)) executionId = `${executionId}-${crypto.randomUUID().slice(0, 8)}`;

      statements.push(d1.prepare(`INSERT INTO trades (id,account_mode,broker_account_id,ticker,name,strategy,direction,status,setup,thesis,catalyst,holding_period,planned_entry,initial_stop,current_stop,target_1,target_2,account_equity_hkd,risk_percent,position_cap_hkd,fx_rate,invalidation,exit_rules,pre_trade_emotion,confidence,notes,thesis_intact,opened_at,closed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(tradeId, accountMode, position.accountId, ticker, name, accountMode === "paper" ? "Swing" : "Unclassified", direction, "open", "IB Gateway position snapshot", "", "", "", null, null, null, null, null, setting?.initial_cash_hkd || "0", "0", "0", fxRate, "", "", "Neutral", 3, `${accountMode.toUpperCase()} · Gateway 持仓快照补录；无逐笔成交历史`, 1, capturedAtUtc, null, now, now));
      statements.push(d1.prepare("INSERT INTO orders (id,account_mode,broker_account_id,trade_id,side,order_type,tif,planned_price,final_limit_price,status,submitted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(orderId, accountMode, position.accountId, tradeId, side, "MKT", "DAY", null, null, "filled", capturedAtUtc, now, now));
      statements.push(d1.prepare("INSERT INTO executions (id,account_mode,broker_account_id,trade_id,order_id,ticker,executed_at_utc,executed_at_local,side,quantity,order_type,tif,planned_price,final_limit_price,bid,ask,benchmark_price,benchmark_source,benchmark_at,fill_price,commission,exchange,fx_rate,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(executionId, accountMode, position.accountId, tradeId, orderId, ticker, capturedAtUtc, local, side, quantity, "MKT", "DAY", null, null, null, null, null, "ibkr-gateway-position-snapshot", capturedAtUtc, price, "0", "IB Gateway", fxRate, "Opening balance inferred from the current Gateway position; exact fills unavailable", now, now));
      statements.push(d1.prepare("INSERT INTO trade_events (id,trade_id,type,title,description,occurred_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(crypto.randomUUID(), tradeId, "lifecycle_open", "Gateway position snapshot backfill", `Recovered ${side} ${quantity} @ ${price}; exact execution history was unavailable`, capturedAtUtc, now, now));
      existingOrders.set(orderId, { id: orderId, trade_id: tradeId, broker_account_id: position.accountId });
      existingExecutions.set(executionId, { id: executionId, trade_id: tradeId, broker_account_id: position.accountId });
      openByPosition.set(positionKey, { id: tradeId, quantity: gatewayQuantity, openedAt: capturedAtUtc });
      touchedTradeIds.add(tradeId);
      recovered++;
    }

    if (position.marketPrice !== undefined && Number.isFinite(position.marketPrice) && position.marketPrice > 0) {
      const priceSource = position.priceSource || "ibkr-gateway-portfolio";
      const priceTimestamp = position.marketPriceAt || input.capturedAt;
      statements.push(d1.prepare("INSERT INTO price_marks (ticker,price,fx_rate,source,marked_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(ticker) DO UPDATE SET price=excluded.price,fx_rate=excluded.fx_rate,source=excluded.source,marked_at=excluded.marked_at,updated_at=excluded.updated_at WHERE excluded.marked_at >= price_marks.marked_at")
        .bind(ticker, String(position.marketPrice), fxRate, priceSource, priceTimestamp, now, now));
      updated++;
    }
  }

  for (const snapshot of accountSnapshots) {
    const legacyId = `${accountMode}-ibkr-live-current`;
    const snapshotId = accountScopedIbkrId(accountMode, snapshot.accountId, "ibkr-live-current");
    statements.push(d1.prepare("DELETE FROM account_snapshots WHERE id=? AND broker_account_id='' ").bind(legacyId));
    statements.push(d1.prepare("INSERT INTO account_snapshots (id,account_mode,broker_account_id,provider,currency,net_liquidation,cash,stock,report_date,synced_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account_mode=excluded.account_mode,broker_account_id=excluded.broker_account_id,provider=excluded.provider,currency=excluded.currency,net_liquidation=excluded.net_liquidation,cash=excluded.cash,stock=excluded.stock,report_date=excluded.report_date,synced_at=excluded.synced_at,updated_at=excluded.updated_at")
      .bind(snapshotId, accountMode, snapshot.accountId, provider, snapshot.currency, snapshot.netLiquidation, snapshot.cash, snapshot.stock, input.capturedAt.slice(0, 10).replaceAll("-", ""), input.capturedAt, now, now));
  }

  const message = `${accountMode.toUpperCase()} Gateway 已连接 · 新增 ${imported} 笔成交 · 快照补录 ${recovered} 个持仓 · 更新 ${updated} 个持仓价格`;
  statements.push(d1.prepare("INSERT INTO sync_runs (id,account_mode,provider,status,imported_executions,updated_prices,skipped_duplicates,message,started_at,completed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET account_mode=excluded.account_mode,status=excluded.status,imported_executions=excluded.imported_executions,updated_prices=excluded.updated_prices,skipped_duplicates=excluded.skipped_duplicates,message=excluded.message,started_at=excluded.started_at,completed_at=excluded.completed_at,updated_at=excluded.updated_at")
    .bind(`${accountMode}-ibkr-live-current`, accountMode, provider, "success", imported, updated, skipped, message, input.connectedAt, now, input.connectedAt, now));
  for (let index = 0; index < statements.length; index += 75) await d1.batch(statements.slice(index, index + 75));
  return Response.json({ ok: true, accountMode, importedExecutions: imported, recoveredPositions: recovered, updatedPrices: updated, updatedExistingExecutions: skipped, touchedTrades: touchedTradeIds.size, accountSnapshots: accountSnapshots.length, message });
}

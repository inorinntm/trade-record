import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { IBApi, EventName } from "@stoqey/ib";

function readLocalConfig() {
  const values = { ...process.env };
  for (const filename of [".ibkr-live.env", ".dev.vars"]) {
    try {
      const source = readFileSync(resolve(process.cwd(), filename), "utf8");
      for (const line of source.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!match || values[match[1]] !== undefined) continue;
        values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
      }
    } catch {
      // Each file is optional; process variables can configure the bridge.
    }
  }
  return values;
}

const config = readLocalConfig();
const host = config.IBKR_LIVE_HOST || "127.0.0.1";
const clientId = Number(config.IBKR_LIVE_CLIENT_ID || "38");
const configuredAccountMode = config.IBKR_LIVE_ACCOUNT_MODE === "live" ? "live" : "paper";
const legacyPort = Number(config.IBKR_LIVE_PORT || "0");
const livePort = Number(config.IBKR_LIVE_LIVE_PORT || (configuredAccountMode === "live" && legacyPort ? legacyPort : "4001"));
const paperPort = Number(config.IBKR_LIVE_PAPER_PORT || (configuredAccountMode === "paper" && legacyPort ? legacyPort : "4002"));
const syncUrl = config.IBKR_LIVE_SYNC_URL || "http://127.0.0.1:4173/api/sync/ibkr/live";
const syncSecret = config.IBKR_LIVE_SYNC_SECRET || "";
const siteAuthorization = config.IBKR_LIVE_SITE_AUTHORIZATION || "";
const localBridgeEnabled = String(config.IBKR_LIVE_ENABLED || "").toLowerCase() === "true";

let accountMode = configuredAccountMode;
let port = accountMode === "live" ? livePort : paperPort;
let bridgeEnabled = localBridgeEnabled;

const executions = new Map();
const commissions = new Map();
const positions = new Map();
const accountValues = new Map();
const quotes = new Map();
const marketDataRequests = new Map();
const marketDataRequestIds = new Map();
let ib = null;
let connected = false;
let connectedAt = new Date().toISOString();
let requestId = 8100;
let marketDataRequestId = 25_000;
let dirty = true;
let sending = false;
let reconnectTimer = null;
let controlPolling = false;
let controlKnown = false;
let lastControlError = "";

const log = (message) => console.log(`${new Date().toISOString()} ${message}`);
const instrumentKey = (contract) => String(contract.conId || contract.localSymbol || `${contract.symbol || "UNKNOWN"}-${contract.secType || ""}`);
const bridgeHeaders = () => {
  const headers = {};
  if (syncSecret) headers.authorization = `Bearer ${syncSecret}`;
  if (siteAuthorization) headers["OAI-Sites-Authorization"] = siteAuthorization;
  return headers;
};

function resetSnapshotState() {
  executions.clear();
  commissions.clear();
  positions.clear();
  accountValues.clear();
  quotes.clear();
  marketDataRequests.clear();
  marketDataRequestIds.clear();
  connectedAt = new Date().toISOString();
  dirty = true;
}

function disconnectBridge() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  connected = false;
  const current = ib;
  ib = null;
  try { current?.disconnect(); } catch { /* already disconnected */ }
}

async function refreshControl(initial = false) {
  if (controlPolling || !localBridgeEnabled) return;
  controlPolling = true;
  try {
    const response = await fetch(syncUrl, { headers: bridgeHeaders() });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(result.error || `HTTP ${response.status}`));
    const nextMode = result.accountMode === "paper" ? "paper" : "live";
    const nextEnabled = Boolean(result.enabled);
    const modeChanged = nextMode !== accountMode;
    const enabledChanged = nextEnabled !== bridgeEnabled;
    controlKnown = true;
    lastControlError = "";
    if (modeChanged) {
      accountMode = nextMode;
      port = accountMode === "live" ? livePort : paperPort;
      disconnectBridge();
      resetSnapshotState();
    }
    bridgeEnabled = nextEnabled;
    if (!bridgeEnabled) {
      if (connected || ib) disconnectBridge();
      if (enabledChanged || initial) log("Real-time sync is disabled in Trade Record Settings");
      return;
    }
    if (modeChanged || enabledChanged || initial) log(`Trade Record requests ${accountMode.toUpperCase()} real-time sync on ${host}:${port}`);
    connect();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== lastControlError) log(`Could not read Trade Record Gateway setting: ${message}`);
    lastControlError = message;
    if (initial && !controlKnown) connect();
  } finally {
    controlPolling = false;
  }
}

function executionPayload(contract, execution) {
  const execId = String(execution.execId || "").trim();
  if (!execId || !contract.symbol || !execution.acctNumber || !execution.time || !execution.shares || !execution.price) return null;
  const commission = commissions.get(execId);
  return {
    execId,
    orderId: String(execution.orderId ?? execution.permId ?? execId),
    permId: execution.permId === undefined ? undefined : String(execution.permId),
    accountId: String(execution.acctNumber),
    ticker: String(contract.symbol),
    localSymbol: contract.localSymbol ? String(contract.localSymbol) : undefined,
    conId: contract.conId ? String(contract.conId) : undefined,
    name: contract.description ? String(contract.description) : "",
    securityType: String(contract.secType || "STK"),
    currency: String(contract.currency || "USD"),
    side: String(execution.side || "BOT"),
    quantity: Number(execution.shares),
    price: Number(execution.price),
    time: String(execution.time),
    exchange: String(execution.exchange || contract.exchange || ""),
    orderType: "MKT",
    commission: commission?.commission,
    commissionCurrency: commission?.currency,
    realizedPnl: commission?.realizedPNL,
  };
}

function positionPayload(contract, position, averageCost, current = {}) {
  if (!contract.symbol) return null;
  return {
    ...current,
    accountId: String(current.accountId || "UNKNOWN"),
    ticker: String(contract.symbol),
    localSymbol: contract.localSymbol ? String(contract.localSymbol) : undefined,
    conId: contract.conId ? String(contract.conId) : undefined,
    name: contract.description ? String(contract.description) : String(current.name || ""),
    securityType: String(contract.secType || "STK"),
    currency: String(contract.currency || "USD"),
    position: Number(position),
    averageCost: averageCost === undefined ? current.averageCost : Number(averageCost),
  };
}

function marketDataMode(value) {
  if (value === 1) return "realtime";
  if (value === 2) return "frozen";
  if (value === 3) return "delayed";
  if (value === 4) return "delayed-frozen";
  return "unknown";
}

function applyBestQuote(key) {
  const quote = quotes.get(key);
  const current = positions.get(key);
  if (!quote || !current) return;
  const midpoint = Number.isFinite(quote.bid) && Number.isFinite(quote.ask) && quote.bid > 0 && quote.ask >= quote.bid
    ? (quote.bid + quote.ask) / 2
    : undefined;
  const candidates = [
    [quote.last, "last"], [midpoint, "midpoint"], [quote.mark, "mark"],
    [quote.bid, "bid"], [quote.ask, "ask"], [quote.close, "close"],
  ];
  const selected = candidates.find(([value]) => Number.isFinite(value) && value > 0);
  if (!selected) return;
  const [marketPrice, kind] = selected;
  positions.set(key, {
    ...current,
    marketPrice,
    priceSource: `ibkr-gateway-${marketDataMode(quote.marketDataType)}-${kind}`,
    marketDataType: quote.marketDataType,
    marketPriceAt: new Date().toISOString(),
  });
  dirty = true;
}

function requestPositionMarketData(client, contract, position) {
  const key = instrumentKey(contract);
  const existingRequestId = marketDataRequestIds.get(key);
  if (!Number.isFinite(Number(position)) || Number(position) === 0) {
    if (existingRequestId !== undefined) {
      try { client.cancelMktData(existingRequestId); } catch { /* subscription already ended */ }
      marketDataRequestIds.delete(key);
      marketDataRequests.delete(existingRequestId);
      quotes.delete(key);
    }
    return;
  }
  if (existingRequestId !== undefined) return;
  const reqId = marketDataRequestId++;
  marketDataRequestIds.set(key, reqId);
  marketDataRequests.set(reqId, key);
  quotes.set(key, { marketDataType: 3 });
  // Delayed mode is the safe fallback. IB automatically returns type 1 when
  // the account has a real-time entitlement for this contract.
  client.reqMarketDataType(3);
  client.reqMktData(reqId, contract, "221", false, false);
}

function requestReadOnlyData() {
  if (!ib?.isConnected) return;
  ib.reqPositions();
  ib.reqAccountSummary(requestId++, "All", "AccountType,NetLiquidation,TotalCashValue,SettledCash,GrossPositionValue,BuyingPower,AvailableFunds,RealizedPnL,UnrealizedPnL");
  ib.reqExecutions(requestId++, {});
}

function attach(client) {
  client.on(EventName.connected, () => {
    connected = true;
    connectedAt = new Date().toISOString();
    dirty = true;
    log(`Connected to IB Gateway ${host}:${port} (${accountMode.toUpperCase()}, read-only bridge)`);
    requestReadOnlyData();
  });
  client.on(EventName.managedAccounts, (list) => {
    const accounts = String(list).split(",").map((value) => value.trim()).filter(Boolean);
    if (accounts[0]) client.reqAccountUpdates(true, accounts[0]);
    log(`Gateway account access confirmed (${accounts.length} account${accounts.length === 1 ? "" : "s"})`);
  });
  client.on(EventName.execDetails, (_reqId, contract, execution) => {
    const payload = executionPayload(contract, execution);
    if (!payload) return;
    executions.set(payload.execId, payload);
    dirty = true;
  });
  client.on(EventName.execDetailsEnd, () => { dirty = true; });
  client.on(EventName.commissionReport, (report) => {
    if (!report.execId) return;
    commissions.set(String(report.execId), {
      commission: report.commission === undefined ? undefined : Number(report.commission),
      currency: report.currency ? String(report.currency) : undefined,
      realizedPNL: report.realizedPNL === undefined ? undefined : Number(report.realizedPNL),
    });
    const existing = executions.get(String(report.execId));
    if (existing) executions.set(String(report.execId), { ...existing, commission: report.commission, commissionCurrency: report.currency, realizedPnl: report.realizedPNL });
    dirty = true;
  });
  client.on(EventName.position, (accountId, contract, position, averageCost) => {
    const key = instrumentKey(contract);
    const payload = positionPayload(contract, position, averageCost, positions.get(key));
    if (!payload) return;
    positions.set(key, { ...payload, accountId: String(accountId) });
    requestPositionMarketData(client, contract, position);
    dirty = true;
  });
  client.on(EventName.positionEnd, () => { dirty = true; });
  client.on(EventName.updatePortfolio, (contract, position, marketPrice, marketValue, averageCost, unrealizedPnl, realizedPnl, accountId) => {
    const key = instrumentKey(contract);
    const payload = positionPayload(contract, position, averageCost, positions.get(key));
    if (!payload) return;
    const portfolioPrice = Number.isFinite(Number(marketPrice)) && Number(marketPrice) > 0 ? Number(marketPrice) : undefined;
    const quoted = typeof payload.priceSource === "string" && payload.priceSource.startsWith("ibkr-gateway-") && !payload.priceSource.includes("portfolio");
    positions.set(key, {
      ...payload,
      accountId: String(accountId || payload.accountId),
      marketPrice: quoted ? payload.marketPrice : portfolioPrice,
      priceSource: quoted ? payload.priceSource : portfolioPrice ? "ibkr-gateway-portfolio" : payload.priceSource,
      marketPriceAt: quoted ? payload.marketPriceAt : portfolioPrice ? new Date().toISOString() : payload.marketPriceAt,
      marketValue: Number.isFinite(Number(marketValue)) ? Number(marketValue) : undefined,
      unrealizedPnl: Number.isFinite(Number(unrealizedPnl)) ? Number(unrealizedPnl) : undefined,
      realizedPnl: Number.isFinite(Number(realizedPnl)) ? Number(realizedPnl) : undefined,
    });
    requestPositionMarketData(client, contract, position);
    dirty = true;
  });
  client.on(EventName.marketDataType, (reqId, marketDataType) => {
    const key = marketDataRequests.get(Number(reqId));
    if (!key) return;
    const quote = quotes.get(key) || {};
    quotes.set(key, { ...quote, marketDataType: Number(marketDataType) });
    applyBestQuote(key);
  });
  client.on(EventName.tickPrice, (reqId, field, value) => {
    const key = marketDataRequests.get(Number(reqId));
    const price = Number(value);
    if (!key || !Number.isFinite(price) || price <= 0) return;
    const quote = { ...(quotes.get(key) || { marketDataType: 3 }) };
    const tickType = Number(field);
    if (tickType === 1 || tickType === 66) quote.bid = price;
    else if (tickType === 2 || tickType === 67) quote.ask = price;
    else if (tickType === 4 || tickType === 68) quote.last = price;
    else if (tickType === 9 || tickType === 75) quote.close = price;
    else if (tickType === 37) quote.mark = price;
    else return;
    if (tickType >= 66 && tickType <= 76 && quote.marketDataType === 1) quote.marketDataType = 3;
    quotes.set(key, quote);
    applyBestQuote(key);
  });
  client.on(EventName.updateAccountValue, (tag, value, currency, accountId) => {
    accountValues.set(`${accountId}:${tag}:${currency}`, { accountId: String(accountId), tag: String(tag), value: String(value), currency: String(currency || "") });
    dirty = true;
  });
  client.on(EventName.accountSummary, (_reqId, accountId, tag, value, currency) => {
    accountValues.set(`${accountId}:${tag}:${currency}`, { accountId: String(accountId), tag: String(tag), value: String(value), currency: String(currency || "") });
    dirty = true;
  });
  client.on(EventName.disconnected, () => {
    if (client !== ib) return;
    connected = false;
    dirty = true;
    log(bridgeEnabled ? "Gateway disconnected; retrying automatically" : "Gateway disconnected; real-time sync is disabled");
    scheduleReconnect();
  });
  client.on(EventName.error, (...args) => {
    const code = typeof args[0] === "number" ? Number(args[1]) : null;
    const message = typeof args[0] === "number" ? String(args[2] || "") : String(args[0]?.message || args[0] || "Unknown Gateway error");
    if (code && [2104, 2106, 2158].includes(code)) return;
    log(`Gateway notice${code ? ` ${code}` : ""}: ${message}`);
  });
}

function connect() {
  if (!bridgeEnabled || connected || ib) return;
  try {
    ib = new IBApi({ host, port, maxReqPerSec: 15 });
    attach(ib);
    ib.connect(clientId);
  } catch (error) {
    log(`Gateway connection failed: ${error instanceof Error ? error.message : String(error)}`);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (!bridgeEnabled || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    try { ib?.disconnect(); } catch { /* reconnect with a new client */ }
    ib = null;
    connect();
  }, 5000);
}

async function pushSnapshot(force = false) {
  if (!connected || sending || (!dirty && !force)) return;
  sending = true;
  const payload = {
    accountMode,
    connectedAt,
    capturedAt: new Date().toISOString(),
    executions: [...executions.values()],
    positions: [...positions.values()].filter((item) => item.accountId !== "UNKNOWN"),
    accountValues: [...accountValues.values()],
  };
  try {
    const headers = { "content-type": "application/json", ...bridgeHeaders() };
    const response = await fetch(syncUrl, { method: "POST", headers, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(String(result.error || `HTTP ${response.status}`));
    dirty = false;
    if (Number(result.importedExecutions || 0) > 0) log(String(result.message || "Gateway execution synchronized"));
  } catch (error) {
    dirty = true;
    log(`Trade Record sync failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    sending = false;
  }
}

setInterval(() => { if (connected && ib?.isConnected) ib.reqExecutions(requestId++, {}); }, 15_000);
setInterval(() => void pushSnapshot(false), 2_000);
setInterval(() => void pushSnapshot(true), 20_000);
setInterval(() => void refreshControl(false), 5_000);

const shutdown = () => {
  try { ib?.disconnect(); } catch { /* process is exiting */ }
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

for (const [label, configuredPort] of [["IBKR_LIVE_LIVE_PORT", livePort], ["IBKR_LIVE_PAPER_PORT", paperPort]]) {
  if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) throw new Error(`${label} must be a valid TCP port`);
}
log(`Starting IB Gateway read-only bridge control for ${host}`);
void refreshControl(true);

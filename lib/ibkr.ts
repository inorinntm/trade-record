import type { AccountMode } from "./types";
import Decimal from "decimal.js";

export function scopedIbkrId(accountMode: AccountMode, id: string) {
  return accountMode === "paper" ? `PAPER-${id}` : id;
}

export type FlexTrade = {
  executionId: string;
  tradeId: string;
  orderId: string;
  accountId: string;
  assetCategory: string;
  ticker: string;
  name: string;
  side: "BUY" | "SELL";
  quantity: string;
  fillPrice: string;
  commission: string;
  currency: string;
  fxRate: string;
  exchange: string;
  executedAtUtc: string;
  orderType: string;
  tif: string;
  notes: string;
};

export type FlexPrice = {
  ticker: string;
  currency: string;
  price: string;
  fxRate: string;
  markedAt: string;
  source: "ibkr-flex-mark" | "ibkr-flex-close";
};

export type FlexAccountSummary = {
  accountId: string;
  currency: string;
  netLiquidation: string;
  cash: string;
  stock: string;
  reportDate: string;
};

export type FlexDailyPerformance = {
  accountId: string;
  currency: string;
  reportDate: string;
  fromDate: string;
  toDate: string;
  startingNav: string;
  endingNav: string;
  externalFlows: string;
  dailyPnl: string;
  mtm: string;
  realized: string;
  changeInUnrealized: string;
  commissions: string;
  dividends: string;
  interest: string;
  fees: string;
  fxTranslation: string;
  other: string;
  twr: string | null;
};

export type IbkrFlexErrorCode = "IBKR_FLEX_UNREACHABLE" | "IBKR_FLEX_HTTP_ERROR" | "IBKR_FLEX_REJECTED";

export class IbkrFlexError extends Error {
  readonly code: IbkrFlexErrorCode;
  readonly httpStatus: number;

  constructor(message: string, code: IbkrFlexErrorCode, httpStatus: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "IbkrFlexError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

const decodeXml = (value: string) => value
  .replaceAll("&quot;", '"').replaceAll("&apos;", "'")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export function parseAttributes(source: string) {
  const result: Record<string, string> = {};
  const pattern = /([\w:-]+)\s*=\s*(["'])(.*?)\2/g;
  for (const match of source.matchAll(pattern)) result[match[1]] = decodeXml(match[3]);
  return result;
}

function tag(xml: string, name: string) {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, "i"));
  return match?.[1]?.trim() ?? null;
}

export function cleanIbkrId(value: string) {
  return value.replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 96);
}

export function ibkrAccountKey(accountId: string | null | undefined) {
  return cleanIbkrId(accountId?.trim().toUpperCase() || "ACCOUNT") || "ACCOUNT";
}

export function accountScopedIbkrId(accountMode: AccountMode, accountId: string, id: string) {
  return `${accountMode === "paper" ? "PAPER" : "LIVE"}-${ibkrAccountKey(accountId)}-${cleanIbkrId(id)}`;
}

export function ibkrPositionKey(accountId: string, instrumentKey: string) {
  return `${ibkrAccountKey(accountId)}\u0000${instrumentKey.trim().toUpperCase()}`;
}

export class IbkrDataCompatibilityError extends Error {
  readonly httpStatus = 422;
}

export class IbkrAccountCurrencyError extends IbkrDataCompatibilityError {

  constructor(readonly currencies: string[]) {
    super(`IBKR 同步包含多个账户基础币种（${currencies.join(", ")}），当前 workspace 无法安全合并。请为不同基础币种使用独立 Flex Query 或 workspace。`);
    this.name = "IbkrAccountCurrencyError";
  }
}

export class IbkrInstrumentCurrencyError extends IbkrDataCompatibilityError {
  constructor(message: string) {
    super(message);
    this.name = "IbkrInstrumentCurrencyError";
  }
}

export function requireCompatibleIbkrCurrency(values: Array<string | null | undefined>, fallback = "USD") {
  const currencies = [...new Set(values.map((value) => value?.trim().toUpperCase() || "").filter((value) => /^[A-Z]{3}$/.test(value)))];
  if (currencies.length > 1) throw new IbkrAccountCurrencyError(currencies);
  const currency = currencies[0] || fallback.trim().toUpperCase() || "USD";
  if (currency !== "USD" && currency !== "HKD") {
    throw new IbkrInstrumentCurrencyError(`IBKR 账户基础币种 ${currency} 尚不受当前绩效模型支持；请使用 USD 或 HKD 基础币种的独立 workspace。`);
  }
  return currency;
}

export function resolveIbkrFxRate(input: {
  instrumentCurrency: string;
  accountCurrency: string;
  reportedRate?: string | null;
  configuredUsdHkdRate?: string | null;
}) {
  const instrument = input.instrumentCurrency.trim().toUpperCase();
  const account = input.accountCurrency.trim().toUpperCase();
  if (instrument === account) return "1";
  const reported = Number(input.reportedRate);
  if (Number.isFinite(reported) && reported > 0) return String(reported);
  const configured = Number(input.configuredUsdHkdRate);
  if (Number.isFinite(configured) && configured >= 6 && configured <= 10) {
    if (account === "HKD" && instrument === "USD") return String(configured);
    if (account === "USD" && instrument === "HKD") return new Decimal(1).div(configured).toString();
  }
  throw new IbkrInstrumentCurrencyError(`缺少 ${instrument}/${account} 的有效 IBKR 汇率；同步已停止，未写入近似值。`);
}

export function flexInstrumentKey(item: Record<string, string>) {
  const assetCategory = (item.assetCategory || (item.expiry || item.putCall || item.strike ? "OPT" : "STK")).trim().toUpperCase();
  const symbol = (item.localSymbol || item.symbol || item.underlyingSymbol || item.description || "UNKNOWN").trim().toUpperCase();
  const underlying = (item.underlyingSymbol || item.symbol || "").trim().toUpperCase();
  if (assetCategory === "STK" || assetCategory === "CASH") return symbol;
  if (symbol && symbol !== underlying) return symbol.replace(/\s+/g, " ");
  const contract = [underlying || symbol, assetCategory, item.expiry, item.putCall, item.strike, item.multiplier, item.conid ? `CONID-${item.conid}` : ""]
    .map((value) => value?.trim().toUpperCase()).filter(Boolean).join(" ");
  return contract || symbol;
}

function compactHash(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

export function parseFlexDate(value: string, timezone = "UTC") {
  const digits = value.replace(/[^0-9]/g, "");
  if (digits.length < 8) return new Date().toISOString();
  const date = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const time = digits.length >= 14 ? `${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}` : "00:00:00";
  if (timezone.toUpperCase() === "UTC") return new Date(`${date}T${time}Z`).toISOString();
  try {
    const target = Date.UTC(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)), Number(digits.slice(8, 10) || 0), Number(digits.slice(10, 12) || 0), Number(digits.slice(12, 14) || 0));
    let guess = target;
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    for (let attempt = 0; attempt < 2; attempt++) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
      const rendered = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
      guess += target - rendered;
    }
    return new Date(guess).toISOString();
  } catch {
    return new Date(`${date}T${time}Z`).toISOString();
  }
}

function elements(xml: string, name: string) {
  const pattern = new RegExp(`<${name}\\b([^>]*)\\/?>(?:[\\s\\S]*?<\\/${name}>)?`, "gi");
  return [...xml.matchAll(pattern)].map((match) => parseAttributes(match[1]));
}

const numeric = (value: string | undefined) => Number.isFinite(Number(value)) ? new Decimal(value || 0) : new Decimal(0);
const sumFields = (item: Record<string, string>, fields: string[]) => fields.reduce((total, field) => total.plus(numeric(item[field])), new Decimal(0));

export function parseFlexReport(xml: string, timezone = "UTC") {
  const accountInformation = elements(xml, "AccountInformation");
  const defaultAccountId = accountInformation[0]?.accountId || elements(xml, "FlexStatement")[0]?.accountId || "ACCOUNT";
  const defaultAccountCurrency = accountInformation[0]?.currency || "HKD";
  const accountCurrency = new Map(accountInformation.map((item) => [item.accountId || defaultAccountId, item.currency || defaultAccountCurrency]));
  const trades: FlexTrade[] = [];
  let ignoredAutoFx = 0;
  for (const item of elements(xml, "Trade")) {
    const ticker = flexInstrumentKey(item);
    const assetCategory = (item.assetCategory || (item.expiry || item.putCall || item.strike ? "OPT" : "STK")).toUpperCase();
    const noteCodes = (item.notes || "").split(";").map((value) => value.trim().toUpperCase());
    const isCurrencyPair = /^[A-Z]{3}\.[A-Z]{3}$/.test((item.symbol || item.underlyingSymbol || "").toUpperCase());
    const isAutoFx = assetCategory === "CASH" && (noteCodes.includes("AFX") || (isCurrencyPair && Math.abs(Number(item.quantity || 0)) < 1));
    if (isAutoFx) { ignoredAutoFx++; continue; }
    const rawDate = item.dateTime || `${item.tradeDate || item.reportDate || ""}${item.tradeTime || ""}`;
    const executedAtUtc = parseFlexDate(rawDate, timezone);
    const side = (item.buySell || (Number(item.quantity) < 0 ? "SELL" : "BUY")).toUpperCase() === "SELL" ? "SELL" : "BUY";
    const quantity = String(Math.abs(Number(item.quantity || 0)));
    const fillPrice = item.tradePrice || item.price || "0";
    if (!quantity || Number(quantity) <= 0 || Number(fillPrice) <= 0) continue;
    const fallback = `${item.accountId}|${ticker}|${rawDate}|${side}|${quantity}|${fillPrice}|${item.exchange || ""}`;
    const executionId = cleanIbkrId(item.ibExecID || item.tradeID || item.transactionID || item.extExecID || `IBKR-${compactHash(fallback)}`);
    const orderId = cleanIbkrId(item.ibOrderID || item.brokerageOrderID || item.orderID || `ORDER-${executionId}`);
    const lifecycle = (item.openDateTime || item.tradeDate || rawDate).replace(/[^0-9]/g, "").slice(0, 8) || executedAtUtc.slice(0, 10).replaceAll("-", "");
    const brokerAccountId = item.accountId || defaultAccountId;
    const account = ibkrAccountKey(brokerAccountId).slice(-8);
    trades.push({
      executionId,
      tradeId: `IBKR-${account}-${cleanIbkrId(ticker)}-${lifecycle}`,
      orderId,
      accountId: brokerAccountId,
      assetCategory,
      ticker,
      name: item.description || ticker,
      side,
      quantity,
      fillPrice,
      commission: String(Math.abs(Number(item.ibCommission || item.commission || 0))),
      currency: item.currency || item.ibCommissionCurrency || "USD",
      fxRate: item.fxRateToBase || "",
      exchange: item.exchange || item.listingExchange || "",
      executedAtUtc,
      orderType: item.orderType || "IBKR",
      tif: item.tif || "",
      notes: `IBKR Flex · ${item.assetCategory || "Security"}${item.openCloseIndicator ? ` · ${item.openCloseIndicator}` : ""}`,
    });
  }

  const prices: FlexPrice[] = [];
  for (const item of elements(xml, "OpenPosition")) {
    const ticker = flexInstrumentKey(item);
    const price = item.markPrice || item.closePrice;
    if (!ticker || !price || Number(price) <= 0) continue;
    prices.push({
      ticker,
      currency: item.currency || defaultAccountCurrency,
      price,
      fxRate: item.fxRateToBase || "",
      markedAt: parseFlexDate(item.reportDate || item.dateTime || new Date().toISOString(), timezone),
      source: item.markPrice ? "ibkr-flex-mark" : "ibkr-flex-close",
    });
  }

  const summaries = elements(xml, "EquitySummaryByReportDateInBase")
    .filter((item) => Number.isFinite(Number(item.total)) && Number.isFinite(Number(item.cash)))
    .sort((a, b) => (b.reportDate || "").localeCompare(a.reportDate || ""));
  const accountSummaries: FlexAccountSummary[] = summaries.map((summary) => ({
    accountId: summary.accountId || defaultAccountId,
    currency: summary.currency || accountCurrency.get(summary.accountId || defaultAccountId) || defaultAccountCurrency,
    netLiquidation: summary.total,
    cash: summary.cash,
    stock: summary.stock || numeric(summary.total).minus(numeric(summary.cash)).toString(),
    reportDate: summary.reportDate || new Date().toISOString().slice(0, 10).replaceAll("-", ""),
  }));
  const accountSummary = accountSummaries[0] || null;

  const externalFlowFields = ["depositsWithdrawals", "internalCashTransfers", "assetTransfers", "linkingAdjustments", "paxosTransfers", "excessFundSweep", "transferredPnlAdjustments"];
  const feeFields = ["advisorFees", "brokerFees", "clientFees", "otherFees", "transactionTax", "salesTax", "billableSalesTax", "forexCommissions"];
  const changeRows = elements(xml, "ChangeInNAV");
  const accountLevelRows = changeRows.filter((item) => !item.model);
  const dailyPerformance: FlexDailyPerformance[] = (accountLevelRows.length ? accountLevelRows : changeRows).map((item) => {
    const startingNav = numeric(item.startingValue);
    const endingNav = numeric(item.endingValue);
    const externalFlows = sumFields(item, externalFlowFields);
    return {
      accountId: item.accountId || defaultAccountId,
      currency: item.currency || accountCurrency.get(item.accountId || defaultAccountId) || defaultAccountCurrency,
      reportDate: item.toDate || item.fromDate || new Date().toISOString().slice(0, 10).replaceAll("-", ""),
      fromDate: item.fromDate || item.toDate || "",
      toDate: item.toDate || item.fromDate || "",
      startingNav: startingNav.toString(),
      endingNav: endingNav.toString(),
      externalFlows: externalFlows.toString(),
      dailyPnl: endingNav.minus(startingNav).minus(externalFlows).toString(),
      mtm: numeric(item.mtm).plus(numeric(item.mtmAtPaxos)).toString(),
      realized: numeric(item.realized).toString(),
      changeInUnrealized: numeric(item.changeInUnrealized).toString(),
      commissions: numeric(item.commissions).plus(numeric(item.commissionsAtPaxos)).toString(),
      dividends: numeric(item.dividends).toString(),
      interest: numeric(item.interest).toString(),
      fees: sumFields(item, feeFields).toString(),
      fxTranslation: numeric(item.fxTranslation).toString(),
      other: numeric(item.other).plus(numeric(item.otherIncome)).toString(),
      twr: item.twr && Number.isFinite(Number(item.twr)) ? item.twr : null,
    };
  }).filter((item) => item.fromDate && item.toDate && Number.isFinite(Number(item.startingNav)) && Number.isFinite(Number(item.endingNav)));
  return { trades, prices, accountSummary, accountSummaries, dailyPerformance, ignoredAutoFx };
}

export async function fetchFlexReport(options: {
  token: string;
  queryId: string;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  requestAttempts?: number;
  retryDelayMs?: number;
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
  const headers = { "User-Agent": "TradeRecord/0.2 IBKR-Flex-Sync" };
  const requestAttempts = Math.max(1, options.requestAttempts ?? 3);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 1200);
  const pause = (attempt: number) => new Promise<void>((resolve) => setTimeout(resolve, retryDelayMs * attempt));
  const flexFetch = async (url: string, init: RequestInit, stage: string) => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= requestAttempts; attempt++) {
      try {
        const response = await fetchImpl(url, init);
        const transientHttpFailure = response.status === 429 || response.status >= 500;
        if (!transientHttpFailure || attempt === requestAttempts) return response;
      } catch (error) {
        lastError = error;
        if (attempt === requestAttempts) break;
      }
      await pause(attempt);
    }
    throw new IbkrFlexError(
      `无法连接 IBKR Flex 服务（${stage}）。系统已自动重试，请稍后再试；若持续失败，请确认托管网络允许访问 IBKR。`,
      "IBKR_FLEX_UNREACHABLE",
      503,
      { cause: lastError },
    );
  };
  const assertHttpOk = (response: Response, stage: string) => {
    if (response.ok) return;
    const transient = response.status === 429 || response.status >= 500;
    throw new IbkrFlexError(
      transient
        ? `IBKR Flex 服务暂时不可用（${stage}，HTTP ${response.status}），请稍后重试。`
        : `IBKR Flex 拒绝了请求（${stage}，HTTP ${response.status}），请检查 Token 和 Query ID。`,
      "IBKR_FLEX_HTTP_ERROR",
      transient ? 503 : 400,
    );
  };
  const pendingCodes = new Set(["1001", "1003", "1004", "1005", "1006", "1007", "1008", "1009", "1018", "1019", "1021"]);
  const protocolError = (code: string | null, detail: string | null) => {
    const messages: Record<string, string> = {
      "1010": "当前 Query 是旧版 Flex Query，请改为 Activity Flex Query。",
      "1011": "Flex Web Service 当前未启用。",
      "1012": "Token 已过期，请在 IBKR Flex Web Service Configuration 重新生成。",
      "1013": "Token 设置了来源 IP 限制，当前服务器 IP 不在允许范围内。",
      "1014": "Query ID 无效，或它不是当前账户下的 Activity Flex Query。",
      "1015": "Token 无效；重新生成 Token 会立即使旧 Token 失效。",
      "1016": "IBKR 账户状态无效，无法生成 Flex 报告。",
      "1017": "IBKR 返回的报告 Reference Code 无效。",
      "1018": "请求过于频繁；IBKR 限制每秒 1 次、每个 Token 每分钟 10 次。",
      "1020": "IBKR 无法验证本次请求，请检查 Token、Query ID 与 Flex Web Service 状态。",
    };
    const message = code && messages[code] ? messages[code] : detail || "IBKR 无法处理 Flex 请求。";
    const status = code === "1012" || code === "1015" ? 401 : code === "1013" ? 403 : code === "1018" ? 429 : pendingCodes.has(code || "") ? 503 : 400;
    return new IbkrFlexError(`IBKR ${code ?? "error"}: ${message}`, "IBKR_FLEX_REJECTED", status);
  };
  const sendUrl = `${base}/SendRequest?t=${encodeURIComponent(options.token)}&q=${encodeURIComponent(options.queryId)}&v=3`;
  let referenceCode: string | null = null;
  for (let attempt = 1; attempt <= requestAttempts; attempt++) {
    const send = await flexFetch(sendUrl, { headers }, "生成报告");
    const sendXml = await send.text();
    assertHttpOk(send, "生成报告");
    if (tag(sendXml, "Status") === "Success") {
      referenceCode = tag(sendXml, "ReferenceCode");
      break;
    }
    const errorCode = tag(sendXml, "ErrorCode");
    if (!pendingCodes.has(errorCode ?? "") || attempt === requestAttempts) throw protocolError(errorCode, tag(sendXml, "ErrorMessage"));
    await pause(attempt);
  }
  if (!referenceCode) throw new IbkrFlexError("IBKR 未返回 ReferenceCode，请检查 Flex Query 配置。", "IBKR_FLEX_REJECTED", 400);

  const maxAttempts = options.maxAttempts ?? 6;
  let lastPendingCode: string | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(2000 * attempt, 6000)));
    const getUrl = `${base}/GetStatement?t=${encodeURIComponent(options.token)}&q=${encodeURIComponent(referenceCode)}&v=3`;
    const response = await flexFetch(getUrl, { headers, redirect: "follow" }, "下载报告");
    const xml = await response.text();
    assertHttpOk(response, "下载报告");
    const errorCode = tag(xml, "ErrorCode");
    if (!errorCode && /<FlexQueryResponse\b|<FlexStatement\b/i.test(xml)) return xml;
    if (!pendingCodes.has(errorCode ?? "")) throw protocolError(errorCode, tag(xml, "ErrorMessage"));
    lastPendingCode = errorCode;
  }
  if (lastPendingCode === "1018") throw protocolError(lastPendingCode, null);
  throw new IbkrFlexError("IBKR 报告仍在生成，请稍后再按一次同步。", "IBKR_FLEX_REJECTED", 409);
}

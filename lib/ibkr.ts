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
  price: string;
  fxRate: string;
  markedAt: string;
  source: "ibkr-flex-mark" | "ibkr-flex-close";
};

export type FlexAccountSummary = {
  currency: string;
  netLiquidation: string;
  cash: string;
  stock: string;
  reportDate: string;
};

export type FlexDailyPerformance = {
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

function cleanId(value: string) {
  return value.replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 96);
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
  const trades: FlexTrade[] = [];
  let ignoredAutoFx = 0;
  for (const item of elements(xml, "Trade")) {
    const ticker = (item.symbol || item.underlyingSymbol || item.description || "UNKNOWN").toUpperCase();
    const assetCategory = (item.assetCategory || "").toUpperCase();
    const noteCodes = (item.notes || "").split(";").map((value) => value.trim().toUpperCase());
    const isCurrencyPair = /^[A-Z]{3}\.[A-Z]{3}$/.test(ticker);
    const isAutoFx = assetCategory === "CASH" && (noteCodes.includes("AFX") || (isCurrencyPair && Math.abs(Number(item.quantity || 0)) < 1));
    if (isAutoFx) { ignoredAutoFx++; continue; }
    const rawDate = item.dateTime || `${item.tradeDate || item.reportDate || ""}${item.tradeTime || ""}`;
    const executedAtUtc = parseFlexDate(rawDate, timezone);
    const side = (item.buySell || (Number(item.quantity) < 0 ? "SELL" : "BUY")).toUpperCase() === "SELL" ? "SELL" : "BUY";
    const quantity = String(Math.abs(Number(item.quantity || 0)));
    const fillPrice = item.tradePrice || item.price || "0";
    if (!quantity || Number(quantity) <= 0 || Number(fillPrice) <= 0) continue;
    const fallback = `${item.accountId}|${ticker}|${rawDate}|${side}|${quantity}|${fillPrice}|${item.exchange || ""}`;
    const executionId = cleanId(item.ibExecID || item.tradeID || item.transactionID || item.extExecID || `IBKR-${compactHash(fallback)}`);
    const orderId = cleanId(item.ibOrderID || item.brokerageOrderID || item.orderID || `ORDER-${executionId}`);
    const lifecycle = (item.openDateTime || item.tradeDate || rawDate).replace(/[^0-9]/g, "").slice(0, 8) || executedAtUtc.slice(0, 10).replaceAll("-", "");
    const account = cleanId(item.accountId || "ACCOUNT").slice(-8);
    trades.push({
      executionId,
      tradeId: `IBKR-${account}-${cleanId(ticker)}-${lifecycle}`,
      orderId,
      accountId: item.accountId || "",
      ticker,
      name: item.description || ticker,
      side,
      quantity,
      fillPrice,
      commission: String(Math.abs(Number(item.ibCommission || item.commission || 0))),
      currency: item.currency || item.ibCommissionCurrency || "USD",
      fxRate: item.fxRateToBase || "1",
      exchange: item.exchange || item.listingExchange || "",
      executedAtUtc,
      orderType: item.orderType || "IBKR",
      tif: item.tif || "",
      notes: `IBKR Flex · ${item.assetCategory || "Security"}${item.openCloseIndicator ? ` · ${item.openCloseIndicator}` : ""}`,
    });
  }

  const prices: FlexPrice[] = [];
  for (const item of elements(xml, "OpenPosition")) {
    const ticker = (item.symbol || item.underlyingSymbol || "").toUpperCase();
    const price = item.markPrice || item.closePrice;
    if (!ticker || !price || Number(price) <= 0) continue;
    prices.push({
      ticker,
      price,
      fxRate: item.fxRateToBase || "1",
      markedAt: parseFlexDate(item.reportDate || item.dateTime || new Date().toISOString(), timezone),
      source: item.markPrice ? "ibkr-flex-mark" : "ibkr-flex-close",
    });
  }

  const accountCurrency = elements(xml, "AccountInformation")[0]?.currency || "HKD";
  const summaries = elements(xml, "EquitySummaryByReportDateInBase")
    .filter((item) => Number.isFinite(Number(item.total)) && Number.isFinite(Number(item.cash)))
    .sort((a, b) => (b.reportDate || "").localeCompare(a.reportDate || ""));
  const accountSummaries: FlexAccountSummary[] = summaries.map((summary) => ({
    currency: summary.currency || accountCurrency,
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
      currency: item.currency || accountCurrency,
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
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
  const headers = { "User-Agent": "TradeRecord/0.2 IBKR-Flex-Sync" };
  const sendUrl = `${base}/SendRequest?t=${encodeURIComponent(options.token)}&q=${encodeURIComponent(options.queryId)}&v=3`;
  const send = await fetchImpl(sendUrl, { headers });
  const sendXml = await send.text();
  if (!send.ok) throw new Error(`IBKR SendRequest HTTP ${send.status}`);
  if (tag(sendXml, "Status") !== "Success") throw new Error(`IBKR ${tag(sendXml, "ErrorCode") ?? "error"}: ${tag(sendXml, "ErrorMessage") ?? "无法生成报告"}`);
  const referenceCode = tag(sendXml, "ReferenceCode");
  if (!referenceCode) throw new Error("IBKR 未返回 ReferenceCode");

  const maxAttempts = options.maxAttempts ?? 6;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(2000 * attempt, 6000)));
    const getUrl = `${base}/GetStatement?t=${encodeURIComponent(options.token)}&q=${encodeURIComponent(referenceCode)}&v=3`;
    const response = await fetchImpl(getUrl, { headers, redirect: "follow" });
    const xml = await response.text();
    if (!response.ok) throw new Error(`IBKR GetStatement HTTP ${response.status}`);
    const errorCode = tag(xml, "ErrorCode");
    if (!errorCode && /<FlexQueryResponse\b|<FlexStatement\b/i.test(xml)) return xml;
    if (!["1003", "1004", "1019"].includes(errorCode ?? "")) throw new Error(`IBKR ${errorCode ?? "error"}: ${tag(xml, "ErrorMessage") ?? "无法读取报告"}`);
  }
  throw new Error("IBKR 报告仍在生成，请稍后再按一次同步");
}

import { z } from "zod";
import { parseFlexDate } from "./ibkr";

const finiteNumber = z.union([z.number(), z.string()]).transform((value, context) => {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    context.addIssue({ code: "custom", message: "Expected a finite number" });
    return z.NEVER;
  }
  return number;
});

const optionalFiniteNumber = finiteNumber.optional();

export const ibkrLiveExecutionSchema = z.object({
  execId: z.string().trim().min(1).max(128),
  orderId: z.union([z.string(), z.number()]).transform(String),
  permId: z.union([z.string(), z.number()]).transform(String).optional(),
  accountId: z.string().trim().min(1).max(64),
  ticker: z.string().trim().min(1).max(64).transform((value) => value.toUpperCase()),
  localSymbol: z.string().trim().max(64).optional(),
  conId: z.union([z.string(), z.number()]).transform(String).optional(),
  name: z.string().trim().max(160).default(""),
  securityType: z.string().trim().max(20).default("STK"),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).default("USD"),
  side: z.enum(["BOT", "SLD", "BUY", "SELL"]).transform((value) => value === "BOT" || value === "BUY" ? "BUY" as const : "SELL" as const),
  quantity: finiteNumber.refine((value) => value > 0, "Quantity must be positive"),
  price: finiteNumber.refine((value) => value > 0, "Price must be positive"),
  time: z.string().trim().min(1).max(80),
  exchange: z.string().trim().max(80).default(""),
  orderType: z.string().trim().max(30).default("MKT"),
  commission: optionalFiniteNumber,
  commissionCurrency: z.string().trim().max(8).optional(),
  realizedPnl: optionalFiniteNumber,
});

export const ibkrLivePositionSchema = z.object({
  accountId: z.string().trim().min(1).max(64),
  ticker: z.string().trim().min(1).max(64).transform((value) => value.toUpperCase()),
  localSymbol: z.string().trim().max(64).optional(),
  conId: z.union([z.string(), z.number()]).transform(String).optional(),
  name: z.string().trim().max(160).default(""),
  securityType: z.string().trim().max(20).default("STK"),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).default("USD"),
  position: finiteNumber,
  averageCost: optionalFiniteNumber,
  marketPrice: optionalFiniteNumber,
  priceSource: z.string().trim().min(1).max(100).optional(),
  marketDataType: z.coerce.number().int().min(1).max(4).optional(),
  marketPriceAt: z.string().datetime().optional(),
  marketValue: optionalFiniteNumber,
  unrealizedPnl: optionalFiniteNumber,
  realizedPnl: optionalFiniteNumber,
});

export const ibkrLiveAccountValueSchema = z.object({
  accountId: z.string().trim().min(1).max(64),
  tag: z.string().trim().min(1).max(80),
  value: z.string().trim().max(120),
  currency: z.string().trim().max(8).default(""),
});

export const ibkrLiveSnapshotSchema = z.object({
  accountMode: z.enum(["live", "paper"]),
  connectedAt: z.string().datetime(),
  capturedAt: z.string().datetime(),
  executions: z.array(ibkrLiveExecutionSchema).max(5000),
  positions: z.array(ibkrLivePositionSchema).max(2000),
  accountValues: z.array(ibkrLiveAccountValueSchema).max(5000),
});

export type IbkrLiveSnapshot = z.infer<typeof ibkrLiveSnapshotSchema>;

export function gatewayPositionOpeningBalance(position: IbkrLiveSnapshot["positions"][number]) {
  if (!Number.isFinite(position.position) || position.position === 0) return null;
  const price = position.averageCost !== undefined && Number.isFinite(position.averageCost) && position.averageCost > 0
    ? position.averageCost
    : position.marketPrice !== undefined && Number.isFinite(position.marketPrice) && position.marketPrice > 0
      ? position.marketPrice
      : null;
  if (price === null) return null;
  return {
    direction: position.position < 0 ? "Short" as const : "Long" as const,
    side: position.position < 0 ? "SELL" as const : "BUY" as const,
    quantity: String(Math.abs(position.position)),
    price: String(price),
  };
}

const zoneAliases: Record<string, string> = {
  "US/EASTERN": "America/New_York",
  "EST": "America/New_York",
  "EDT": "America/New_York",
  "GMT": "UTC",
};

export function parseIbkrExecutionTime(value: string, fallbackTimezone = "America/New_York") {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  const digits = trimmed.replace(/[^0-9]/g, "").slice(0, 14);
  if (digits.length < 8) return new Date().toISOString();
  const suffix = trimmed.match(/\s([A-Za-z_+/.-]+)$/)?.[1]?.toUpperCase();
  const timezone = suffix ? zoneAliases[suffix] || suffix : fallbackTimezone;
  return parseFlexDate(digits, timezone);
}

export type LiveAccountSnapshot = {
  accountId: string;
  currency: string;
  netLiquidation: string;
  cash: string;
  stock: string;
};

export function buildLiveAccountSnapshots(values: IbkrLiveSnapshot["accountValues"]): LiveAccountSnapshot[] {
  const byAccount = new Map<string, IbkrLiveSnapshot["accountValues"]>();
  for (const item of values) byAccount.set(item.accountId, [...(byAccount.get(item.accountId) || []), item]);
  const result: LiveAccountSnapshot[] = [];
  for (const [accountId, rows] of byAccount) {
    const explicitCurrency = rows.find((row) => row.tag === "Currency" && /^[A-Z]{3}$/i.test(row.value))?.value.toUpperCase();
    const netRows = rows.filter((row) => row.tag === "NetLiquidation");
    const baseRow = netRows.find((row) => row.currency === "BASE") || netRows.find((row) => row.currency === explicitCurrency) || netRows[0];
    if (!baseRow || !Number.isFinite(Number(baseRow.value))) continue;
    // Gateway can emit several `Currency` rows (for example HKD cash inside a
    // USD account). NetLiquidation's own denomination is the account currency.
    const currency = /^[A-Z]{3}$/i.test(baseRow.currency)
      ? baseRow.currency.toUpperCase()
      : explicitCurrency || "USD";
    const value = (tags: string[]) => {
      for (const tag of tags) {
        const candidates = rows.filter((row) => row.tag === tag);
        const row = candidates.find((item) => item.currency.toUpperCase() === currency)
          || candidates.find((item) => item.currency === "BASE")
          || candidates[0];
        if (row && Number.isFinite(Number(row.value))) return String(Number(row.value));
      }
      return "0";
    };
    result.push({
      accountId,
      currency,
      netLiquidation: String(Number(baseRow.value)),
      cash: value(["TotalCashValue", "CashBalance", "SettledCash"]),
      stock: value(["GrossPositionValue", "StockMarketValue"]),
    });
  }
  return result;
}

export function liveInstrumentKey(input: { ticker: string; localSymbol?: string; securityType?: string; conId?: string }) {
  const ticker = input.ticker.trim().toUpperCase();
  if (!input.securityType || input.securityType === "STK") return ticker;
  const symbol = (input.localSymbol || `${ticker} ${input.securityType}${input.conId ? ` CONID-${input.conId}` : ""}`).trim().toUpperCase();
  return symbol.replace(/\s+/g, " ");
}

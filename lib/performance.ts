import Decimal from "decimal.js";
import { calculatePosition, type ExecutionLike } from "./finance";
import { summarizeLifecycle } from "./lifecycle";
import type { Strategy } from "./types";

export type PerformancePeriod = "30D" | "90D" | "YTD" | "ALL";

export type PerformanceTradeLike = {
  id: string;
  ticker: string;
  strategy: Strategy;
  direction: "Long" | "Short";
  fxRate: string | number;
};

export type PerformanceExecutionLike = ExecutionLike & {
  id: string;
  tradeId: string;
  executedAtUtc: string;
  fxRate: string | number;
};

export type PerformanceRecord = {
  id: string;
  ticker: string;
  strategy: Strategy;
  direction: "Long" | "Short";
  openedAt: string;
  closedAt: string;
  holdingMs: number;
  fillCount: number;
  pnlUsd: string;
  pnlHkd: string;
  returnPercent: string | null;
  entryNotionalUsd: string;
  commissionsUsd: string;
  closingFxRate: string;
  ambiguous: boolean;
};

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);

export function buildPerformanceRecords(trades: PerformanceTradeLike[], executions: PerformanceExecutionLike[]) {
  const fillsByTrade = new Map<string, PerformanceExecutionLike[]>();
  for (const fill of executions) fillsByTrade.set(fill.tradeId, [...(fillsByTrade.get(fill.tradeId) || []), fill]);

  const records: PerformanceRecord[] = [];
  for (const trade of trades) {
    const fills = fillsByTrade.get(trade.id) || [];
    const lifecycle = summarizeLifecycle(fills);
    if (!lifecycle.openedAt || !lifecycle.closedAt || lifecycle.status !== "closed") continue;

    const position = calculatePosition(fills);
    const openingSide = lifecycle.direction === "Long" ? "BUY" : "SELL";
    const closingSide = lifecycle.direction === "Long" ? "SELL" : "BUY";
    const entryNotional = fills.filter((fill) => fill.side === openingSide)
      .reduce((sum, fill) => sum.plus(d(fill.fillPrice).mul(fill.quantity)), new Decimal(0));
    const closingFills = fills.filter((fill) => fill.side === closingSide);
    const closingQuantity = closingFills.reduce((sum, fill) => sum.plus(fill.quantity), new Decimal(0));
    const closingFxRate = closingQuantity.isZero()
      ? d(trade.fxRate || 1)
      : closingFills.reduce((sum, fill) => sum.plus(d(fill.fxRate || trade.fxRate || 1).mul(fill.quantity)), new Decimal(0)).div(closingQuantity);
    const pnlUsd = d(position.realized);

    records.push({
      id: trade.id,
      ticker: trade.ticker,
      strategy: trade.strategy,
      direction: lifecycle.direction,
      openedAt: lifecycle.openedAt,
      closedAt: lifecycle.closedAt,
      holdingMs: Math.max(0, new Date(lifecycle.closedAt).getTime() - new Date(lifecycle.openedAt).getTime()),
      fillCount: fills.length,
      pnlUsd: pnlUsd.toString(),
      pnlHkd: pnlUsd.mul(closingFxRate).toString(),
      returnPercent: entryNotional.isZero() ? null : pnlUsd.div(entryNotional).mul(100).toString(),
      entryNotionalUsd: entryNotional.toString(),
      commissionsUsd: position.commissions,
      closingFxRate: closingFxRate.toString(),
      ambiguous: lifecycle.crossedZero,
    });
  }
  return records.sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.id.localeCompare(b.id));
}

export function filterPerformancePeriod(records: PerformanceRecord[], period: PerformancePeriod, asOf = new Date()) {
  if (period === "ALL") return [...records];
  const end = asOf.getTime();
  const start = period === "YTD"
    ? Date.UTC(asOf.getUTCFullYear(), 0, 1)
    : end - (period === "30D" ? 30 : 90) * 86_400_000;
  return records.filter((record) => {
    const closedAt = new Date(record.closedAt).getTime();
    return closedAt >= start && closedAt <= end;
  });
}

export function summarizePerformance(records: PerformanceRecord[]) {
  const eligible = records.filter((record) => !record.ambiguous).sort((a, b) => a.closedAt.localeCompare(b.closedAt) || a.id.localeCompare(b.id));
  const wins = eligible.filter((record) => d(record.pnlUsd).gt(0));
  const losses = eligible.filter((record) => d(record.pnlUsd).lt(0));
  const breakeven = eligible.length - wins.length - losses.length;
  const sum = (field: "pnlUsd" | "pnlHkd" | "commissionsUsd", rows = eligible) => rows.reduce((total, record) => total.plus(record[field]), new Decimal(0));
  const netPnlUsd = sum("pnlUsd");
  const netPnlHkd = sum("pnlHkd");
  const grossProfitUsd = sum("pnlUsd", wins);
  const grossLossUsd = sum("pnlUsd", losses).abs();
  const grossProfitHkd = sum("pnlHkd", wins);
  const grossLossHkd = sum("pnlHkd", losses).abs();
  const average = (value: Decimal, count: number) => count ? value.div(count) : new Decimal(0);

  let cumulativeUsd = new Decimal(0);
  let cumulativeHkd = new Decimal(0);
  let peakUsd = new Decimal(0);
  let peakHkd = new Decimal(0);
  let maxDrawdownUsd = new Decimal(0);
  let maxDrawdownHkd = new Decimal(0);
  const equityCurve = eligible.map((record, index) => {
    cumulativeUsd = cumulativeUsd.plus(record.pnlUsd);
    cumulativeHkd = cumulativeHkd.plus(record.pnlHkd);
    peakUsd = Decimal.max(peakUsd, cumulativeUsd);
    peakHkd = Decimal.max(peakHkd, cumulativeHkd);
    const drawdownUsd = peakUsd.minus(cumulativeUsd);
    const drawdownHkd = peakHkd.minus(cumulativeHkd);
    maxDrawdownUsd = Decimal.max(maxDrawdownUsd, drawdownUsd);
    maxDrawdownHkd = Decimal.max(maxDrawdownHkd, drawdownHkd);
    return { sequence: index + 1, date: record.closedAt, ticker: record.ticker, pnlUsd: d(record.pnlUsd).toNumber(), pnlHkd: d(record.pnlHkd).toNumber(), cumulativeUsd: cumulativeUsd.toNumber(), cumulativeHkd: cumulativeHkd.toNumber(), drawdownUsd: drawdownUsd.toNumber(), drawdownHkd: drawdownHkd.toNumber() };
  });

  const monthlyMap = new Map<string, { pnlUsd: Decimal; pnlHkd: Decimal; trades: number }>();
  const strategyMap = new Map<Strategy, { pnlUsd: Decimal; pnlHkd: Decimal; trades: number; wins: number }>();
  for (const record of eligible) {
    const month = record.closedAt.slice(0, 7);
    const monthly = monthlyMap.get(month) || { pnlUsd: new Decimal(0), pnlHkd: new Decimal(0), trades: 0 };
    monthly.pnlUsd = monthly.pnlUsd.plus(record.pnlUsd); monthly.pnlHkd = monthly.pnlHkd.plus(record.pnlHkd); monthly.trades++;
    monthlyMap.set(month, monthly);
    const strategy = strategyMap.get(record.strategy) || { pnlUsd: new Decimal(0), pnlHkd: new Decimal(0), trades: 0, wins: 0 };
    strategy.pnlUsd = strategy.pnlUsd.plus(record.pnlUsd); strategy.pnlHkd = strategy.pnlHkd.plus(record.pnlHkd); strategy.trades++; if (d(record.pnlUsd).gt(0)) strategy.wins++;
    strategyMap.set(record.strategy, strategy);
  }

  return {
    tradeCount: eligible.length,
    wins: wins.length,
    losses: losses.length,
    breakeven,
    excludedAmbiguous: records.length - eligible.length,
    netPnlUsd: netPnlUsd.toString(),
    netPnlHkd: netPnlHkd.toString(),
    winRate: eligible.length ? new Decimal(wins.length).div(eligible.length).toString() : null,
    profitFactorUsd: grossLossUsd.isZero() ? null : grossProfitUsd.div(grossLossUsd).toString(),
    profitFactorHkd: grossLossHkd.isZero() ? null : grossProfitHkd.div(grossLossHkd).toString(),
    profitFactorInfiniteUsd: grossProfitUsd.gt(0) && grossLossUsd.isZero(),
    profitFactorInfiniteHkd: grossProfitHkd.gt(0) && grossLossHkd.isZero(),
    expectancyUsd: average(netPnlUsd, eligible.length).toString(),
    expectancyHkd: average(netPnlHkd, eligible.length).toString(),
    averageWinnerUsd: average(grossProfitUsd, wins.length).toString(),
    averageWinnerHkd: average(grossProfitHkd, wins.length).toString(),
    averageLoserUsd: average(grossLossUsd, losses.length).toString(),
    averageLoserHkd: average(grossLossHkd, losses.length).toString(),
    payoffRatioUsd: losses.length && wins.length ? average(grossProfitUsd, wins.length).div(average(grossLossUsd, losses.length)).toString() : null,
    payoffRatioHkd: losses.length && wins.length ? average(grossProfitHkd, wins.length).div(average(grossLossHkd, losses.length)).toString() : null,
    averageReturnPercent: eligible.length ? eligible.reduce((total, record) => total.plus(record.returnPercent || 0), new Decimal(0)).div(eligible.length).toString() : null,
    maxDrawdownUsd: maxDrawdownUsd.toString(),
    maxDrawdownHkd: maxDrawdownHkd.toString(),
    averageHoldingMs: eligible.length ? Math.round(eligible.reduce((total, record) => total + record.holdingMs, 0) / eligible.length) : 0,
    commissionsUsd: sum("commissionsUsd").toString(),
    equityCurve,
    monthly: [...monthlyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => ({ month, pnlUsd: value.pnlUsd.toNumber(), pnlHkd: value.pnlHkd.toNumber(), trades: value.trades })),
    byStrategy: [...strategyMap.entries()].map(([strategy, value]) => ({ strategy, pnlUsd: value.pnlUsd.toNumber(), pnlHkd: value.pnlHkd.toNumber(), trades: value.trades, winRate: value.trades ? value.wins / value.trades : 0 })),
  };
}

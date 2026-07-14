import Decimal from "decimal.js";

Decimal.set({ precision: 32, rounding: Decimal.ROUND_HALF_UP });

export type ExecutionLike = {
  side: "BUY" | "SELL";
  quantity: string | number;
  fillPrice: string | number;
  commission: string | number;
  bid?: string | number | null;
  ask?: string | number | null;
  benchmarkPrice?: string | number | null;
  benchmarkSource?: string | null;
  fxRate?: string | number | null;
  executedAtUtc?: string;
};

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);

export function calculateSlippage(execution: ExecutionLike) {
  const hasBenchmark = execution.benchmarkPrice !== null && execution.benchmarkPrice !== undefined && execution.benchmarkPrice !== "";
  const hasQuote = execution.bid !== null && execution.bid !== undefined && execution.ask !== null && execution.ask !== undefined && execution.bid !== "" && execution.ask !== "";
  if (!hasBenchmark && !hasQuote) {
    return { mid: null, perShare: null, percent: null, total: null };
  }
  const mid = hasBenchmark ? d(execution.benchmarkPrice ?? 0) : d(execution.bid).plus(execution.ask ?? 0).div(2);
  const fill = d(execution.fillPrice);
  const perShare = execution.side === "BUY" ? fill.minus(mid) : mid.minus(fill);
  return {
    mid: mid.toString(),
    perShare: perShare.toString(),
    percent: mid.isZero() ? null : perShare.div(mid).toString(),
    total: perShare.mul(execution.quantity).toString(),
  };
}

export function effectivePrice(execution: ExecutionLike) {
  const quantity = d(execution.quantity);
  if (quantity.isZero()) return null;
  const gross = d(execution.fillPrice).mul(quantity);
  return (execution.side === "BUY" ? gross.plus(execution.commission) : gross.minus(execution.commission)).div(quantity).toString();
}

export function cashFlow(execution: ExecutionLike) {
  const gross = d(execution.fillPrice).mul(execution.quantity);
  return (execution.side === "BUY" ? gross.plus(execution.commission).neg() : gross.minus(execution.commission)).toString();
}

export function calculatePosition(executions: ExecutionLike[], currentPrice?: Decimal.Value | null) {
  let quantity = new Decimal(0);
  let averageCost = new Decimal(0);
  let realized = new Decimal(0);
  let commissions = new Decimal(0);
  let grossRealized = new Decimal(0);

  const sorted = [...executions].sort((a, b) => (a.executedAtUtc ?? "").localeCompare(b.executedAtUtc ?? ""));
  for (const execution of sorted) {
    const q = d(execution.quantity);
    const price = d(execution.fillPrice);
    const commission = d(execution.commission);
    commissions = commissions.plus(commission);
    const signed = execution.side === "BUY" ? q : q.neg();

    if (quantity.isZero() || quantity.mul(signed).isPositive()) {
      const openingValue = price.mul(q).plus(execution.side === "BUY" ? commission : commission.neg());
      const existingValue = averageCost.mul(quantity.abs());
      averageCost = existingValue.plus(openingValue.abs()).div(quantity.abs().plus(q));
      quantity = quantity.plus(signed);
      continue;
    }

    const closingQty = Decimal.min(quantity.abs(), q);
    const commissionClose = commission.mul(closingQty.div(q));
    const direction = quantity.isPositive() ? 1 : -1;
    const gross = direction === 1
      ? price.minus(averageCost).mul(closingQty)
      : averageCost.minus(price).mul(closingQty);
    grossRealized = grossRealized.plus(gross);
    realized = realized.plus(gross.minus(commissionClose));
    quantity = quantity.plus(new Decimal(direction).neg().mul(closingQty));

    const remainder = q.minus(closingQty);
    if (remainder.gt(0)) {
      const commissionOpen = commission.minus(commissionClose);
      quantity = execution.side === "BUY" ? remainder : remainder.neg();
      averageCost = execution.side === "BUY"
        ? price.plus(commissionOpen.div(remainder))
        : price.minus(commissionOpen.div(remainder));
    } else if (quantity.isZero()) {
      averageCost = new Decimal(0);
    }
  }

  const unrealized = currentPrice === null || currentPrice === undefined
    ? null
    : quantity.isPositive()
      ? d(currentPrice).minus(averageCost).mul(quantity)
      : averageCost.minus(d(currentPrice)).mul(quantity.abs());

  return {
    quantity: quantity.toString(),
    averageCost: averageCost.toString(),
    realized: realized.toString(),
    grossRealized: grossRealized.toString(),
    unrealized: unrealized?.toString() ?? null,
    commissions: commissions.toString(),
    marketValue: currentPrice === null || currentPrice === undefined ? null : d(currentPrice).mul(quantity.abs()).toString(),
  };
}

export function calculatePlan(input: {
  accountEquityHkd: Decimal.Value;
  riskPercent: Decimal.Value;
  positionCapHkd: Decimal.Value;
  plannedEntry?: Decimal.Value | null;
  initialStop?: Decimal.Value | null;
  target?: Decimal.Value | null;
  fxRate: Decimal.Value;
}) {
  const riskBudgetHkd = d(input.accountEquityHkd).mul(input.riskPercent).div(100);
  const hasEntry = input.plannedEntry !== null && input.plannedEntry !== undefined && input.plannedEntry !== "";
  const hasStop = input.initialStop !== null && input.initialStop !== undefined && input.initialStop !== "";
  const entry = hasEntry ? d(input.plannedEntry) : null;
  const stop = hasStop ? d(input.initialStop) : null;
  const riskPerShare = entry && stop ? entry.minus(stop).abs() : null;
  const riskBasedShares = riskPerShare && !riskPerShare.isZero()
    ? riskBudgetHkd.div(riskPerShare.mul(input.fxRate))
    : null;
  const allocationBasedShares = entry && !entry.isZero()
    ? d(input.positionCapHkd).div(entry.mul(input.fxRate))
    : null;
  const suggestedShares = riskBasedShares && allocationBasedShares
    ? Decimal.min(riskBasedShares, allocationBasedShares)
    : null;
  const targetRr = entry && stop && input.target !== null && input.target !== undefined && input.target !== "" && !entry.minus(stop).isZero()
    ? d(input.target).minus(entry).abs().div(entry.minus(stop).abs())
    : null;
  return {
    riskBudgetHkd: riskBudgetHkd.toString(),
    riskPerShare: riskPerShare?.toString() ?? null,
    riskBasedShares: riskBasedShares?.toString() ?? null,
    allocationBasedShares: allocationBasedShares?.toString() ?? null,
    suggestedShares: suggestedShares?.toString() ?? null,
    targetRr: targetRr?.toString() ?? null,
  };
}

export function calculateRMultiple(netPnlUsd: Decimal.Value, initialRiskHkd: Decimal.Value, fxRate: Decimal.Value) {
  const initialRiskUsd = d(initialRiskHkd).div(fxRate);
  return initialRiskUsd.isZero() ? null : d(netPnlUsd).div(initialRiskUsd).toString();
}

export function sumDecimal(values: Array<Decimal.Value>) {
  return values.reduce<Decimal>((sum, value) => sum.plus(value), new Decimal(0)).toString();
}

export function toHkd(usd: Decimal.Value, fxRate: Decimal.Value) {
  return d(usd).mul(fxRate).toString();
}

export function findDuplicateExecutionIds(ids: string[]) {
  const seen = new Set<string>();
  return [...new Set(ids.filter((id) => seen.has(id) || !seen.add(id)))];
}

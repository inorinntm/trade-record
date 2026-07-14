import Decimal from "decimal.js";

export type LifecycleExecution = {
  id: string;
  side: "BUY" | "SELL";
  quantity: string | number;
  executedAtUtc: string;
};

export function signedExecutionQuantity(fill: Pick<LifecycleExecution, "side" | "quantity">) {
  const quantity = new Decimal(fill.quantity);
  return (fill.side === "BUY" ? quantity : quantity.neg()).toString();
}

export function summarizeLifecycle(fills: LifecycleExecution[]) {
  const sorted = [...fills].sort((a, b) => a.executedAtUtc.localeCompare(b.executedAtUtc) || a.id.localeCompare(b.id));
  let quantity = new Decimal(0);
  let crossedZero = false;
  let lastFlatAt: string | null = null;

  for (const fill of sorted) {
    const before = quantity;
    quantity = quantity.plus(signedExecutionQuantity(fill));
    if (!before.isZero() && !quantity.isZero() && before.isPositive() !== quantity.isPositive()) crossedZero = true;
    if (quantity.isZero()) lastFlatAt = fill.executedAtUtc;
  }

  const first = sorted[0];
  const closed = sorted.length > 0 && quantity.isZero();
  return {
    quantity: quantity.toString(),
    direction: first?.side === "SELL" ? "Short" as const : "Long" as const,
    status: closed ? "closed" as const : "open" as const,
    openedAt: first?.executedAtUtc ?? null,
    closedAt: closed ? lastFlatAt : null,
    crossedZero,
    fillCount: sorted.length,
  };
}

export function splitIntoLifecycles(fills: LifecycleExecution[]) {
  const sorted = [...fills].sort((a, b) => a.executedAtUtc.localeCompare(b.executedAtUtc) || a.id.localeCompare(b.id));
  const groups: LifecycleExecution[][] = [];
  let current: LifecycleExecution[] = [];
  let quantity = new Decimal(0);

  for (const fill of sorted) {
    current.push(fill);
    quantity = quantity.plus(signedExecutionQuantity(fill));
    if (quantity.isZero()) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

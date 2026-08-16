import Decimal from "decimal.js";

type SnapshotRow = {
  id: string;
  accountMode: string;
  brokerAccountId: string;
  provider: string;
  currency: string;
  netLiquidation: string;
  cash: string;
  stock: string;
  reportDate: string;
  syncedAt: string;
};

type DailyRow = {
  id: string;
  accountMode: string;
  brokerAccountId: string;
  provider: string;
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
  syncedAt: string;
};

function accountRows<T extends { id: string; brokerAccountId: string; syncedAt: string }>(rows: T[]): T[] {
  const named = rows.filter((row) => row.brokerAccountId);
  const source = named.length ? named : rows;
  const latest = new Map<string, T>();
  for (const row of source.sort((left, right) => right.syncedAt.localeCompare(left.syncedAt))) {
    const key = row.brokerAccountId || row.id;
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()];
}

function sum<T>(rows: T[], field: keyof T): string {
  return rows.reduce((total, row) => total.plus(String(row[field] ?? 0)), new Decimal(0)).toString();
}

export function rollupAccountSnapshots<T extends SnapshotRow>(rows: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = [row.accountMode, row.provider, row.currency.toUpperCase(), row.reportDate].join("\u0000");
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups.entries()].map(([key, grouped]) => {
    const accounts = accountRows(grouped);
    if (accounts.length === 1) return accounts[0];
    const latest = accounts.reduce((current, row) => row.syncedAt > current.syncedAt ? row : current);
    return {
      ...latest,
      id: `rollup:${key}`,
      brokerAccountId: "*",
      netLiquidation: sum(accounts, "netLiquidation"),
      cash: sum(accounts, "cash"),
      stock: sum(accounts, "stock"),
    };
  }).sort((left, right) => right.reportDate.localeCompare(left.reportDate) || right.syncedAt.localeCompare(left.syncedAt));
}

const dailyMoneyFields: Array<keyof Pick<DailyRow,
  "startingNav" | "endingNav" | "externalFlows" | "dailyPnl" | "mtm" | "realized" | "changeInUnrealized" |
  "commissions" | "dividends" | "interest" | "fees" | "fxTranslation" | "other">> = [
  "startingNav", "endingNav", "externalFlows", "dailyPnl", "mtm", "realized", "changeInUnrealized",
  "commissions", "dividends", "interest", "fees", "fxTranslation", "other",
];

export function rollupDailyAccountPerformance<T extends DailyRow>(rows: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = [row.accountMode, row.provider, row.currency.toUpperCase(), row.reportDate, row.fromDate, row.toDate].join("\u0000");
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return [...groups.entries()].map(([key, grouped]) => {
    const accounts = accountRows(grouped);
    if (accounts.length === 1) return accounts[0];
    const latest = accounts.reduce((current, row) => row.syncedAt > current.syncedAt ? row : current);
    const rolled = { ...latest, id: `rollup:${key}`, brokerAccountId: "*", twr: null } as T;
    for (const field of dailyMoneyFields) rolled[field] = sum(accounts, field) as T[typeof field];
    return rolled;
  }).sort((left, right) => right.reportDate.localeCompare(left.reportDate) || right.syncedAt.localeCompare(left.syncedAt));
}

type BackupRow = Record<string, unknown>;

export type OwnerBackupIsolationInput = {
  settings: BackupRow;
  trades: BackupRow[];
  orders: BackupRow[];
  executions: BackupRow[];
  reviews: BackupRow[];
  journals: BackupRow[];
  priceMarks: BackupRow[];
  events: BackupRow[];
  attachments: BackupRow[];
  syncRuns: BackupRow[];
  accountSnapshots: BackupRow[];
  dailyAccountPerformance: BackupRow[];
  marketBars: BackupRow[];
};

const identityFields: Array<{
  name: keyof Omit<OwnerBackupIsolationInput, "settings">;
  required: string[];
  optional?: string[];
}> = [
  { name: "trades", required: ["id"] },
  { name: "orders", required: ["id", "tradeId"] },
  { name: "executions", required: ["id", "tradeId", "orderId"] },
  { name: "reviews", required: ["id", "tradeId"] },
  { name: "journals", required: ["id", "date"] },
  { name: "priceMarks", required: ["ticker"] },
  { name: "events", required: ["id", "tradeId"] },
  { name: "attachments", required: ["id", "objectKey"], optional: ["tradeId", "reviewId"] },
  { name: "syncRuns", required: ["id"] },
  { name: "accountSnapshots", required: ["id"] },
  { name: "dailyAccountPerformance", required: ["id"] },
];

function assertOwnerIdentifier(value: unknown, location: string, required: boolean): void {
  if (!required && (value === null || value === undefined || value === "")) return;
  if (typeof value !== "string" || !value.trim()) throw new Error(`备份标识字段无效：${location}`);
  if (value.includes("usr:")) throw new Error(`Owner 备份不能包含其他 workspace 的标识：${location}`);
}

export function assertOwnerBackupIsolation(backup: OwnerBackupIsolationInput): void {
  if (backup.settings.id !== "default") throw new Error("Owner 备份的 settings.id 必须是 default");
  for (const spec of identityFields) {
    backup[spec.name].forEach((row, index) => {
      for (const field of spec.required) assertOwnerIdentifier(row[field], `${spec.name}[${index}].${field}`, true);
      for (const field of spec.optional ?? []) assertOwnerIdentifier(row[field], `${spec.name}[${index}].${field}`, false);
    });
  }
}

/** Market bars are a shared, reproducible cache rather than owner backup data. */
export const PRESERVE_SHARED_MARKET_BARS_ON_RESTORE = true;

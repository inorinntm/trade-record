import { describe, expect, it } from "vitest";
import { assertOwnerBackupIsolation, PRESERVE_SHARED_MARKET_BARS_ON_RESTORE, type OwnerBackupIsolationInput } from "../lib/backup-restore";

function emptyBackup(): OwnerBackupIsolationInput {
  return {
    settings: { id: "default" }, trades: [], orders: [], executions: [], reviews: [], journals: [],
    priceMarks: [], events: [], attachments: [], syncRuns: [], accountSnapshots: [], dailyAccountPerformance: [], marketBars: [],
  };
}

describe("owner backup restore isolation", () => {
  it("preserves user-scoped market bars when replacing owner history", () => {
    expect(PRESERVE_SHARED_MARKET_BARS_ON_RESTORE).toBe(true);
  });

  it("accepts owner identifiers", () => {
    const backup = emptyBackup();
    backup.trades.push({ id: "LIVE-NVDA-1" });
    backup.orders.push({ id: "ORDER-1", tradeId: "LIVE-NVDA-1" });
    backup.attachments.push({ id: "ATTACHMENT-1", tradeId: "LIVE-NVDA-1", objectKey: "trade-attachments/LIVE-NVDA-1/ATTACHMENT-1.pdf" });
    expect(() => assertOwnerBackupIsolation(backup)).not.toThrow();
  });

  it("rejects records or references from another workspace", () => {
    const backup = emptyBackup();
    backup.executions.push({ id: "EXEC-1", tradeId: "usr:other-scope:TRADE-1", orderId: "ORDER-1" });
    expect(() => assertOwnerBackupIsolation(backup)).toThrow(/其他 workspace/);
  });

  it("rejects attachment object keys that point into another workspace", () => {
    const backup = emptyBackup();
    backup.attachments.push({ id: "ATTACHMENT-1", objectKey: "trade-attachments/usr:other-scope:TRADE/usr:other-scope:FILE.pdf" });
    expect(() => assertOwnerBackupIsolation(backup)).toThrow(/其他 workspace/);
  });

  it("requires the owner settings row", () => {
    const backup = emptyBackup();
    backup.settings.id = "usr:other-scope:default";
    expect(() => assertOwnerBackupIsolation(backup)).toThrow(/settings\.id/);
  });
});

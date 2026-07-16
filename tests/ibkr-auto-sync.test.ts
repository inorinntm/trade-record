import { describe, expect, it } from "vitest";
import { completedAfterAutoSyncCutoff, ibkrAutoSyncWindow } from "../lib/ibkr-auto-sync";

describe("IBKR automatic sync schedule", () => {
  it("waits until 22:15 New York time on US trading weekdays", () => {
    expect(ibkrAutoSyncWindow(new Date("2026-07-16T02:14:00Z")).due).toBe(false);
    expect(ibkrAutoSyncWindow(new Date("2026-07-16T02:15:00Z")).due).toBe(true);
  });

  it("does not schedule on weekends", () => {
    expect(ibkrAutoSyncWindow(new Date("2026-07-19T03:00:00Z")).due).toBe(false);
  });

  it("recognizes a successful post-close sync from the same New York date", () => {
    const now = new Date("2026-07-16T03:00:00Z");
    expect(completedAfterAutoSyncCutoff("2026-07-16T02:20:00Z", now)).toBe(true);
    expect(completedAfterAutoSyncCutoff("2026-07-15T20:00:00Z", now)).toBe(false);
  });
});

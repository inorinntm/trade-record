import { describe, expect, it, vi } from "vitest";

vi.mock("../db/bootstrap", () => ({ ensureUserWorkspace: vi.fn() }));
vi.mock("../db", () => ({ getD1: vi.fn() }));

import { buildDemoWorkspaceBlueprint } from "../lib/demo-workspace";

describe("demo workspace blueprint", () => {
  it("creates a fresh portfolio with isolated synthetic market data", () => {
    const scope = "usr:abcdefghijklmnopqr:";
    const fixture = buildDemoWorkspaceBlueprint(scope, "2026-08-01T12:00:00.000Z");
    expect(fixture.settingsId).toBe(`${scope}default`);
    expect(fixture.trades).toHaveLength(4);
    expect(fixture.trades.filter((trade) => trade.status === "open")).toHaveLength(3);
    expect(fixture.executions).toHaveLength(5);
    expect(fixture.reviews).toHaveLength(1);
    expect(fixture.snapshots).toHaveLength(11);
    expect(fixture.dailyPerformance).toHaveLength(11);
    expect(fixture.marketBars).toHaveLength(60);
    expect(fixture.trades.every((trade) => String(trade.id).startsWith(scope))).toBe(true);
    expect(fixture.priceMarks.every((mark) => String(mark.ticker).startsWith(scope))).toBe(true);
    expect(fixture.snapshots.at(-1)?.net_liquidation).toBe("257120.00");
    expect(fixture.marketBars.every((bar) => String(bar.ticker).startsWith(scope))).toBe(true);
    expect(fixture.marketBars.every((bar) => bar.source === "demo-isolated")).toBe(true);
  });

  it("rejects an owner or malformed scope", () => {
    expect(() => buildDemoWorkspaceBlueprint("legacy")).toThrow(/isolated user scope/i);
    expect(() => buildDemoWorkspaceBlueprint("usr:too-short:")).toThrow(/isolated user scope/i);
  });
});

import { describe, expect, it } from "vitest";
import { splitIntoLifecycles, summarizeLifecycle } from "../lib/lifecycle";

const fill = (id: string, side: "BUY" | "SELL", quantity: string, executedAtUtc: string) => ({ id, side, quantity, executedAtUtc });

describe("完整交易生命周期", () => {
  it("将分批开仓、加仓和减仓归到仓位归零为止", () => {
    const fills = [
      fill("1", "BUY", "5", "2026-07-01T13:30:00Z"),
      fill("2", "BUY", "2", "2026-07-02T13:30:00Z"),
      fill("3", "SELL", "3", "2026-07-03T13:30:00Z"),
      fill("4", "SELL", "4", "2026-07-06T13:30:00Z"),
    ];
    expect(summarizeLifecycle(fills)).toMatchObject({ quantity: "0", direction: "Long", status: "closed", openedAt: fills[0].executedAtUtc, closedAt: fills[3].executedAtUtc, fillCount: 4 });
  });

  it("平仓后再次开仓会建立新的生命周期", () => {
    const groups = splitIntoLifecycles([
      fill("1", "BUY", "5", "1"), fill("2", "SELL", "5", "2"),
      fill("3", "BUY", "2", "3"), fill("4", "SELL", "1", "4"),
    ]);
    expect(groups.map((group) => group.map((item) => item.id))).toEqual([["1", "2"], ["3", "4"]]);
    expect(summarizeLifecycle(groups[1])).toMatchObject({ quantity: "1", status: "open" });
  });

  it("支持空头交易生命周期", () => {
    expect(summarizeLifecycle([
      fill("1", "SELL", "3", "1"), fill("2", "BUY", "1", "2"), fill("3", "BUY", "2", "3"),
    ])).toMatchObject({ quantity: "0", direction: "Short", status: "closed", closedAt: "3" });
  });

  it("标记单笔成交跨越零仓位的反手情况", () => {
    expect(summarizeLifecycle([fill("1", "BUY", "2", "1"), fill("2", "SELL", "3", "2")])).toMatchObject({ quantity: "-1", crossedZero: true });
  });
});

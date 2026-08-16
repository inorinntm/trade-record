import { describe, expect, it } from "vitest";
import { refreshTradeLifecycle } from "../lib/trade-lifecycle-store";

function fakeD1(results: Array<{ id: string; side: "BUY" | "SELL"; quantity: string; executed_at_utc: string }>) {
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const d1 = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            all: async () => ({ results }),
            run: async () => {
              writes.push({ sql, values });
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { d1, writes };
}

describe("stored trade lifecycle refresh", () => {
  it("returns a trade to planned state after its final execution is deleted", async () => {
    const { d1, writes } = fakeD1([]);
    await refreshTradeLifecycle(d1, "TRADE-1", "2026-08-15T00:00:00.000Z");
    expect(writes).toHaveLength(1);
    expect(writes[0].sql).toContain("status=CASE WHEN status='cancelled'");
    expect(writes[0].sql).toContain("opened_at=NULL,closed_at=NULL");
    expect(writes[0].values).toEqual(["2026-08-15T00:00:00.000Z", "TRADE-1"]);
  });

  it("recomputes a closed lifecycle from the remaining fills", async () => {
    const { d1, writes } = fakeD1([
      { id: "E1", side: "BUY", quantity: "10", executed_at_utc: "2026-08-10T10:00:00.000Z" },
      { id: "E2", side: "SELL", quantity: "10", executed_at_utc: "2026-08-11T10:00:00.000Z" },
    ]);
    await refreshTradeLifecycle(d1, "TRADE-1", "2026-08-15T00:00:00.000Z");
    expect(writes[0].values).toEqual([
      "Long", "closed", "2026-08-10T10:00:00.000Z", "2026-08-11T10:00:00.000Z",
      "2026-08-15T00:00:00.000Z", "TRADE-1",
    ]);
  });
});

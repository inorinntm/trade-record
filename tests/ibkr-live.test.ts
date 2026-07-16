import { describe, expect, it } from "vitest";
import { buildLiveAccountSnapshots, ibkrLiveSnapshotSchema, liveInstrumentKey, parseIbkrExecutionTime } from "../lib/ibkr-live";

describe("IBKR live bridge normalization", () => {
  it("parses Gateway execution timestamps in New York time", () => {
    expect(parseIbkrExecutionTime("20260716 09:30:00 US/Eastern")).toBe("2026-07-16T13:30:00.000Z");
  });

  it("builds a base-currency account snapshot", () => {
    expect(buildLiveAccountSnapshots([
      { accountId: "DU123", tag: "Currency", value: "USD", currency: "" },
      { accountId: "DU123", tag: "NetLiquidation", value: "10025.5", currency: "BASE" },
      { accountId: "DU123", tag: "TotalCashValue", value: "2025.5", currency: "BASE" },
      { accountId: "DU123", tag: "GrossPositionValue", value: "8000", currency: "BASE" },
    ])).toEqual([{ accountId: "DU123", currency: "USD", netLiquidation: "10025.5", cash: "2025.5", stock: "8000" }]);
  });

  it("keeps option local symbols distinct", () => {
    expect(liveInstrumentKey({ ticker: "AAPL", localSymbol: "AAPL  260821C00200000", securityType: "OPT" })).toBe("AAPL 260821C00200000");
  });

  it("rejects incomplete execution payloads", () => {
    expect(() => ibkrLiveSnapshotSchema.parse({ accountMode: "paper", connectedAt: new Date().toISOString(), capturedAt: new Date().toISOString(), executions: [{ execId: "x" }], positions: [], accountValues: [] })).toThrow();
  });
});

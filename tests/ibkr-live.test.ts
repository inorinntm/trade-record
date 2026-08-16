import { describe, expect, it } from "vitest";
import { buildLiveAccountSnapshots, gatewayPositionOpeningBalance, ibkrLiveSnapshotSchema, liveInstrumentKey, parseIbkrExecutionTime } from "../lib/ibkr-live";
import { accountScopedIbkrId, ibkrPositionKey } from "../lib/ibkr";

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

  it("uses NetLiquidation currency instead of a foreign cash Currency row", () => {
    expect(buildLiveAccountSnapshots([
      { accountId: "DU123", tag: "Currency", value: "HKD", currency: "HKD" },
      { accountId: "DU123", tag: "Currency", value: "USD", currency: "USD" },
      { accountId: "DU123", tag: "NetLiquidation", value: "3809.88", currency: "USD" },
      { accountId: "DU123", tag: "CashBalance", value: "30000", currency: "HKD" },
      { accountId: "DU123", tag: "TotalCashValue", value: "-1121.71", currency: "USD" },
      { accountId: "DU123", tag: "GrossPositionValue", value: "4906.68", currency: "USD" },
    ])).toEqual([{ accountId: "DU123", currency: "USD", netLiquidation: "3809.88", cash: "-1121.71", stock: "4906.68" }]);
  });

  it("keeps option local symbols distinct", () => {
    expect(liveInstrumentKey({ ticker: "AAPL", localSymbol: "AAPL  260821C00200000", securityType: "OPT" })).toBe("AAPL 260821C00200000");
    expect(liveInstrumentKey({ ticker: "ES", securityType: "FUT", conId: "12345" })).toBe("ES FUT CONID-12345");
  });

  it("namespaces Gateway records and position lifecycles by broker account", () => {
    expect(accountScopedIbkrId("live", "U123", "0001.01")).toBe("LIVE-U123-0001.01");
    expect(ibkrPositionKey("U123", "NVDA")).not.toBe(ibkrPositionKey("U456", "NVDA"));
  });

  it("creates a clearly scoped opening balance for a position without recent executions", () => {
    expect(gatewayPositionOpeningBalance({
      accountId: "U123", ticker: "MSFT", name: "Microsoft", securityType: "STK", currency: "USD",
      position: 2.5, averageCost: 410.25, marketPrice: 425,
    })).toEqual({ direction: "Long", side: "BUY", quantity: "2.5", price: "410.25" });
    expect(gatewayPositionOpeningBalance({
      accountId: "U123", ticker: "TSLA", name: "Tesla", securityType: "STK", currency: "USD",
      position: -3, marketPrice: 320,
    })).toEqual({ direction: "Short", side: "SELL", quantity: "3", price: "320" });
  });

  it("does not synthesize an opening balance for a flat position", () => {
    expect(gatewayPositionOpeningBalance({
      accountId: "U123", ticker: "MSFT", name: "Microsoft", securityType: "STK", currency: "USD",
      position: 0, averageCost: 410.25, marketPrice: 425,
    })).toBeNull();
  });

  it("rejects incomplete execution payloads", () => {
    expect(() => ibkrLiveSnapshotSchema.parse({ accountMode: "paper", connectedAt: new Date().toISOString(), capturedAt: new Date().toISOString(), executions: [{ execId: "x" }], positions: [], accountValues: [] })).toThrow();
  });

  it("retains explicit Gateway quote provenance", () => {
    const capturedAt = new Date().toISOString();
    const result = ibkrLiveSnapshotSchema.parse({
      accountMode: "live", connectedAt: capturedAt, capturedAt, executions: [], accountValues: [],
      positions: [{
        accountId: "U123", ticker: "NVDA", name: "NVIDIA", securityType: "STK", currency: "USD",
        position: 1, marketPrice: 175.25, priceSource: "ibkr-gateway-realtime-last", marketDataType: 1, marketPriceAt: capturedAt,
      }],
    });
    expect(result.positions[0]).toMatchObject({ priceSource: "ibkr-gateway-realtime-last", marketDataType: 1, marketPriceAt: capturedAt });
  });
});

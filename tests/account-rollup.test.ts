import { describe, expect, it } from "vitest";
import { rollupAccountSnapshots, rollupDailyAccountPerformance } from "../lib/account-rollup";

describe("IBKR account rollups", () => {
  it("sums same-currency account snapshots without double-counting a legacy row", () => {
    const base = { accountMode: "live", provider: "ibkr-flex", currency: "USD", reportDate: "20260815", syncedAt: "2026-08-15T10:00:00.000Z" };
    const result = rollupAccountSnapshots([
      { ...base, id: "legacy", brokerAccountId: "", netLiquidation: "999", cash: "999", stock: "0" },
      { ...base, id: "a", brokerAccountId: "U1", netLiquidation: "100", cash: "40", stock: "60" },
      { ...base, id: "b", brokerAccountId: "U2", netLiquidation: "250", cash: "50", stock: "200" },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ brokerAccountId: "*", netLiquidation: "350", cash: "90", stock: "260" });
  });

  it("sums account-level daily NAV components by report date", () => {
    const row = { accountMode: "live", provider: "ibkr-flex", currency: "USD", reportDate: "20260815", fromDate: "20260815", toDate: "20260815",
      startingNav: "100", endingNav: "110", externalFlows: "0", dailyPnl: "10", mtm: "10", realized: "2", changeInUnrealized: "8", commissions: "0", dividends: "0", interest: "0", fees: "0", fxTranslation: "0", other: "0", twr: "0.1", syncedAt: "2026-08-15T10:00:00.000Z" };
    const result = rollupDailyAccountPerformance([
      { ...row, id: "a", brokerAccountId: "U1" },
      { ...row, id: "b", brokerAccountId: "U2", startingNav: "200", endingNav: "205", dailyPnl: "5", mtm: "5" },
    ]);
    expect(result[0]).toMatchObject({ brokerAccountId: "*", startingNav: "300", endingNav: "315", dailyPnl: "15", mtm: "15", twr: null });
  });
});

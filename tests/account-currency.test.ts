import { describe, expect, it } from "vitest";
import { detectAccountCurrency, normalizeCurrency, supportedPerformanceCurrency } from "../lib/account-currency";
import type { AppState } from "../lib/types";

function stateWithCurrency(input: { snapshot?: string; daily?: string; setting?: string }) {
  return {
    accountSnapshots: input.snapshot ? [{ currency: input.snapshot }] : [],
    dailyAccountPerformance: input.daily ? [{ currency: input.daily }] : [],
    settings: { baseCurrency: input.setting || "HKD" },
  } as Pick<AppState, "accountSnapshots" | "dailyAccountPerformance" | "settings">;
}

describe("account currency detection", () => {
  it("uses the latest IBKR account snapshot before stored settings", () => {
    expect(detectAccountCurrency(stateWithCurrency({ snapshot: "usd", setting: "HKD" }))).toBe("USD");
  });

  it("falls back through daily reports and settings", () => {
    expect(detectAccountCurrency(stateWithCurrency({ daily: "EUR", setting: "HKD" }))).toBe("EUR");
    expect(detectAccountCurrency(stateWithCurrency({ setting: "USD" }))).toBe("USD");
  });

  it("rejects invalid currency labels and keeps trade performance on supported currencies", () => {
    expect(normalizeCurrency("not-a-currency")).toBe("USD");
    expect(supportedPerformanceCurrency("HKD")).toBe("HKD");
    expect(supportedPerformanceCurrency("EUR")).toBe("HKD");
  });
});

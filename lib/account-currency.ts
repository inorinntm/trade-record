import type { AppState } from "./types";

const currencyPattern = /^[A-Z]{3}$/;

export function normalizeCurrency(value: string | null | undefined, fallback = "USD") {
  const normalized = value?.trim().toUpperCase();
  return normalized && currencyPattern.test(normalized) ? normalized : fallback;
}

export function detectAccountCurrency(state: Pick<AppState, "accountSnapshots" | "dailyAccountPerformance" | "settings">) {
  return normalizeCurrency(
    state.accountSnapshots[0]?.currency
      || state.dailyAccountPerformance[0]?.currency
      || state.settings.baseCurrency,
  );
}

export function supportedPerformanceCurrency(value: string): "USD" | "HKD" {
  return normalizeCurrency(value) === "USD" ? "USD" : "HKD";
}

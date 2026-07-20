export const tradingStateViews = ["dashboard", "performance", "calendar", "executions", "positions", "reviews", "journal", "data", "trade"] as const;

export type TradingStateView = typeof tradingStateViews[number];
export type TradingStateSection = "orders" | "executions" | "reviews" | "journals" | "priceMarks" | "events" | "attachments" | "syncRuns" | "accountSnapshots" | "dailyAccountPerformance" | "marketBars";

const viewSections: Record<TradingStateView, readonly TradingStateSection[]> = {
  dashboard: ["executions", "priceMarks", "syncRuns", "accountSnapshots", "dailyAccountPerformance", "marketBars"],
  performance: ["executions", "reviews", "dailyAccountPerformance"],
  calendar: ["executions", "reviews", "dailyAccountPerformance"],
  executions: ["orders", "executions"],
  positions: ["executions", "priceMarks", "marketBars"],
  reviews: ["executions", "reviews"],
  journal: ["events"],
  data: ["orders", "executions", "reviews", "journals", "priceMarks", "events", "attachments", "syncRuns", "accountSnapshots", "dailyAccountPerformance", "marketBars"],
  trade: ["orders", "executions", "reviews", "priceMarks", "events", "attachments"],
};

export function parseTradingStateView(value: string | null | undefined): TradingStateView {
  return tradingStateViews.includes(value as TradingStateView) ? value as TradingStateView : "data";
}

export function tradingStateSections(view: TradingStateView): ReadonlySet<TradingStateSection> {
  return new Set(viewSections[view]);
}

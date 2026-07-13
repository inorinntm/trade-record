import Decimal from "decimal.js";

export type CalendarRecordLike = {
  id: string;
  ticker: string;
  closedAt: string;
  pnlUsd: string;
  pnlHkd: string;
};

export type CalendarReviewLike = {
  tradeId: string;
  ruleViolation: boolean;
};

export type TradingDay = {
  date: string;
  tradeIds: string[];
  tickers: string[];
  tradeCount: number;
  pnlUsd: string;
  pnlHkd: string;
  reviewedCount: number;
  violationCount: number;
};

const d = (value: Decimal.Value | null | undefined) => new Decimal(value ?? 0);

export function dateKeyInTimeZone(value: string | Date, timeZone = "Asia/Tokyo") {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function groupTradingDays(records: CalendarRecordLike[], reviews: CalendarReviewLike[], timeZone = "Asia/Tokyo") {
  const reviewMap = new Map(reviews.map((review) => [review.tradeId, review]));
  const grouped = new Map<string, { tradeIds: string[]; tickers: Set<string>; pnlUsd: Decimal; pnlHkd: Decimal; reviewedCount: number; violationCount: number }>();
  for (const record of records) {
    const date = dateKeyInTimeZone(record.closedAt, timeZone);
    const day = grouped.get(date) || { tradeIds: [], tickers: new Set<string>(), pnlUsd: new Decimal(0), pnlHkd: new Decimal(0), reviewedCount: 0, violationCount: 0 };
    day.tradeIds.push(record.id);
    day.tickers.add(record.ticker);
    day.pnlUsd = day.pnlUsd.plus(record.pnlUsd);
    day.pnlHkd = day.pnlHkd.plus(record.pnlHkd);
    const review = reviewMap.get(record.id);
    if (review) day.reviewedCount++;
    if (review?.ruleViolation) day.violationCount++;
    grouped.set(date, day);
  }
  return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]): TradingDay => ({
    date,
    tradeIds: day.tradeIds,
    tickers: [...day.tickers].sort(),
    tradeCount: day.tradeIds.length,
    pnlUsd: day.pnlUsd.toString(),
    pnlHkd: day.pnlHkd.toString(),
    reviewedCount: day.reviewedCount,
    violationCount: day.violationCount,
  }));
}

export function buildMonthGrid(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const leading = (firstWeekday + 6) % 7;
  const cells: Array<{ date: string | null; day: number | null; weekend: boolean }> = Array.from({ length: leading }, () => ({ date: null, day: null, weekend: false }));
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const weekday = new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay();
    cells.push({ date, day, weekend: weekday === 0 || weekday === 6 });
  }
  while (cells.length % 7) cells.push({ date: null, day: null, weekend: false });
  return cells;
}

export function summarizeTradingDays(days: TradingDay[], field: "pnlUsd" | "pnlHkd" = "pnlUsd") {
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const netUsd = ordered.reduce((sum, day) => sum.plus(day.pnlUsd), new Decimal(0));
  const netHkd = ordered.reduce((sum, day) => sum.plus(day.pnlHkd), new Decimal(0));
  const greenDays = ordered.filter((day) => d(day[field]).gt(0)).length;
  const redDays = ordered.filter((day) => d(day[field]).lt(0)).length;
  const bestDay = ordered.length ? ordered.reduce((best, day) => d(day[field]).gt(best[field]) ? day : best) : null;
  const worstDay = ordered.length ? ordered.reduce((worst, day) => d(day[field]).lt(worst[field]) ? day : worst) : null;
  let win = 0; let loss = 0; let maxWin = 0; let maxLoss = 0;
  for (const day of ordered) {
    if (d(day[field]).gt(0)) { win++; loss = 0; maxWin = Math.max(maxWin, win); }
    else if (d(day[field]).lt(0)) { loss++; win = 0; maxLoss = Math.max(maxLoss, loss); }
    else { win = 0; loss = 0; }
  }
  return { tradingDays: ordered.length, tradeCount: ordered.reduce((sum, day) => sum + day.tradeCount, 0), greenDays, redDays, netUsd: netUsd.toString(), netHkd: netHkd.toString(), bestDay, worstDay, maxWinStreak: maxWin, maxLossStreak: maxLoss };
}

export function summarizeWeekdays(days: TradingDay[]) {
  const labels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const rows = labels.map((label, weekday) => ({ weekday, label, pnlUsd: new Decimal(0), pnlHkd: new Decimal(0), tradingDays: 0, tradeCount: 0 }));
  for (const day of days) {
    const jsDay = new Date(`${day.date}T12:00:00Z`).getUTCDay();
    const weekday = (jsDay + 6) % 7;
    const row = rows[weekday];
    row.pnlUsd = row.pnlUsd.plus(day.pnlUsd); row.pnlHkd = row.pnlHkd.plus(day.pnlHkd); row.tradingDays++; row.tradeCount += day.tradeCount;
  }
  return rows.map((row) => ({ ...row, pnlUsd: row.pnlUsd.toNumber(), pnlHkd: row.pnlHkd.toNumber() }));
}

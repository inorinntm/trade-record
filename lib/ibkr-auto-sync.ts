export const IBKR_AUTO_SYNC_TIME_ZONE = "America/New_York";
export const IBKR_AUTO_SYNC_HOUR = 22;
export const IBKR_AUTO_SYNC_MINUTE = 15;

type NewYorkClock = {
  date: string;
  weekday: string;
  hour: number;
  minute: number;
};

function newYorkClock(value: Date): NewYorkClock {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: IBKR_AUTO_SYNC_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    weekday: part("weekday"),
    hour: Number(part("hour")),
    minute: Number(part("minute")),
  };
}

export function ibkrAutoSyncWindow(now = new Date()) {
  const clock = newYorkClock(now);
  const tradingWeekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(clock.weekday);
  const afterClose = clock.hour > IBKR_AUTO_SYNC_HOUR
    || (clock.hour === IBKR_AUTO_SYNC_HOUR && clock.minute >= IBKR_AUTO_SYNC_MINUTE);
  return { ...clock, due: tradingWeekday && afterClose };
}

export function completedAfterAutoSyncCutoff(completedAt: string | null | undefined, now = new Date()): boolean {
  if (!completedAt) return false;
  const completed = new Date(completedAt);
  if (Number.isNaN(completed.getTime())) return false;
  const current = ibkrAutoSyncWindow(now);
  const previous = newYorkClock(completed);
  const afterCutoff = previous.hour > IBKR_AUTO_SYNC_HOUR
    || (previous.hour === IBKR_AUTO_SYNC_HOUR && previous.minute >= IBKR_AUTO_SYNC_MINUTE);
  return current.date === previous.date && afterCutoff;
}

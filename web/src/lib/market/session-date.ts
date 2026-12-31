export function beijingNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    weekday: read("weekday"),
    minutes: Number(read("hour")) * 60 + Number(read("minute")),
  };
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00+08:00`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function isWeekend(date: string): boolean {
  const weekday = new Date(`${date}T00:00:00+08:00`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function previousWeekday(date: string): string {
  let cursor = shiftDate(date, -1);
  while (isWeekend(cursor)) cursor = shiftDate(cursor, -1);
  return cursor;
}

export function latestCompletedSessionDate(now = new Date()): string {
  const current = beijingNow(now);
  if (current.weekday === "Sat" || current.weekday === "Sun" || isWeekend(current.date)) {
    return previousWeekday(current.date);
  }
  if (current.minutes >= 15 * 60 + 5) return current.date;
  return previousWeekday(current.date);
}

export function isAfterClose(now = new Date()): boolean {
  const current = beijingNow(now);
  if (current.weekday === "Sat" || current.weekday === "Sun") return true;
  return current.minutes >= 15 * 60 + 5;
}

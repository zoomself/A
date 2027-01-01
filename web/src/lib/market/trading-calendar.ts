type ClosedRange = readonly [start: string, end: string];

// Shanghai Stock Exchange market closures. Weekends are handled separately.
// Sources:
// - 2025: https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20241223_10767110.shtml
// - 2026: https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20251222_10802510.shtml
// - 2027: https://www.sse.com.cn/disclosure/announcement/general/c/c_20261223_10841920.shtml
const MARKET_CLOSURES: readonly ClosedRange[] = [
  ["2025-01-01", "2025-01-01"],
  ["2025-01-28", "2025-02-04"],
  ["2025-04-04", "2025-04-06"],
  ["2025-05-01", "2025-05-05"],
  ["2025-05-31", "2025-06-02"],
  ["2025-10-01", "2025-10-08"],

  ["2026-01-01", "2026-01-03"],
  ["2026-02-15", "2026-02-23"],
  ["2026-04-04", "2026-04-06"],
  ["2026-05-01", "2026-05-05"],
  ["2026-06-19", "2026-06-21"],
  ["2026-09-25", "2026-09-27"],
  ["2026-10-01", "2026-10-07"],

  ["2027-01-01", "2027-01-03"],
  ["2027-02-05", "2027-02-13"],
  ["2027-04-03", "2027-04-05"],
  ["2027-05-01", "2027-05-05"],
  ["2027-06-09", "2027-06-09"],
  ["2027-09-15", "2027-09-15"],
  ["2027-10-01", "2027-10-07"],
];

function nextDate(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

const CLOSED_DAYS = new Set<string>();
for (const [start, end] of MARKET_CLOSURES) {
  for (let date = start; date <= end; date = nextDate(date)) {
    CLOSED_DAYS.add(date);
  }
}

export function parseCalendarDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function isTradingDay(date: string): boolean {
  const weekday = parseCalendarDate(date).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !CLOSED_DAYS.has(date);
}

export function shiftCalendarDate(date: string, days: number): string {
  const value = parseCalendarDate(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function previousTradingDay(date: string): string {
  let cursor = shiftCalendarDate(date, -1);
  while (!isTradingDay(cursor)) cursor = shiftCalendarDate(cursor, -1);
  return cursor;
}


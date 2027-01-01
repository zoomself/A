import {
  isTradingDay,
  previousTradingDay,
} from "./trading-calendar";

export function beijingNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    weekday: read("weekday"),
    minutes: Number(read("hour")) * 60 + Number(read("minute")),
  };
}

export function latestCompletedSessionDate(now = new Date()): string {
  const current = beijingNow(now);
  if (isTradingDay(current.date) && current.minutes >= 15 * 60 + 5) {
    return current.date;
  }
  return previousTradingDay(current.date);
}

export function isAfterClose(now = new Date()): boolean {
  const current = beijingNow(now);
  if (!isTradingDay(current.date)) return true;
  return current.minutes >= 15 * 60 + 5;
}

function isWeekdaySession(now = new Date()): boolean {
  const current = beijingNow(now);
  return isTradingDay(current.date);
}

export function auctionKeepFrom(now = new Date()): string {
  const [year, month, day] = beijingNow(now).date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - 2, day)).toISOString().slice(0, 10);
}

export function auctionSessionDate(now = new Date()): string {
  const current = beijingNow(now);
  if (!isWeekdaySession(now)) return previousTradingDay(current.date);
  if (current.minutes >= 9 * 60 + 25) return current.date;
  return previousTradingDay(current.date);
}

export function isAuctionPromptWindow(now = new Date()): boolean {
  if (!isWeekdaySession(now)) return false;
  const minutes = beijingNow(now).minutes;
  return minutes >= 9 * 60 + 25 && minutes < 9 * 60 + 30;
}

export function isClosePromptWindow(now = new Date()): boolean {
  if (!isWeekdaySession(now)) return false;
  return beijingNow(now).minutes >= 15 * 60;
}

export type SessionSlot = {
  time: string;
  ts: number;
};

export function beijingMinuteTs(stamp: string): number {
  return beijingStampTs(stamp);
}

export function beijingStampTs(stamp: string): number {
  const normalized = stamp.length === 16 ? `${stamp}:00` : stamp;
  return Math.floor(Date.parse(`${normalized.replace(" ", "T")}+08:00`) / 1000);
}

export function hasSecondBars(bars: Array<{ time: string }>): boolean {
  return bars.some((bar) => bar.time.length >= 19);
}

export function minuteClock(time: string): string {
  return time.length >= 16 ? time.slice(11, 16) : "";
}

export function isAuctionMinute(time: string): boolean {
  const clock = minuteClock(time);
  return clock >= "09:15" && clock <= "09:25";
}

export function isContinuousSessionMinute(time: string): boolean {
  const clock = minuteClock(time);
  return (
    (clock >= "09:30" && clock <= "11:30") ||
    (clock >= "13:00" && clock <= "15:00")
  );
}

export function hasAuctionBars(bars: Array<{ time: string }>): boolean {
  return bars.some((bar) => isAuctionMinute(bar.time));
}

export function sessionSlotsForDate(
  date: string,
  includeAuction = false,
  stepSeconds = 60,
): SessionSlot[] {
  const slots: SessionSlot[] = [];
  const step = stepSeconds > 0 ? stepSeconds : 60;
  const pushRange = (startSecond: number, endSecond: number) => {
    for (let second = startSecond; second <= endSecond; second += step) {
      const hh = String(Math.floor(second / 3600)).padStart(2, "0");
      const mm = String(Math.floor((second % 3600) / 60)).padStart(2, "0");
      const ss = String(second % 60).padStart(2, "0");
      const time = step === 60 ? `${date} ${hh}:${mm}` : `${date} ${hh}:${mm}:${ss}`;
      slots.push({ time, ts: beijingStampTs(time) });
    }
  };

  // Call auction 09:15-09:25, then 09:30-11:30 and 13:01-15:00.
  if (includeAuction) pushRange(9 * 3600 + 15 * 60, 9 * 3600 + 25 * 60);
  if (step === 60) {
    pushRange(9 * 3600 + 30 * 60, 11 * 3600 + 30 * 60);
    pushRange(13 * 3600 + 1 * 60, 15 * 3600);
  } else {
    pushRange(9 * 3600 + 30 * 60, 11 * 3600 + 30 * 60 + 57);
    pushRange(13 * 3600 + 1 * 60, 15 * 3600 + 57);
  }
  return slots;
}

export function isAShareSessionOpen(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const weekday = read("weekday");
  if (weekday === "Sat" || weekday === "Sun") return false;
  const minutes = Number(read("hour")) * 60 + Number(read("minute"));
  const morning = minutes >= 9 * 60 + 15 && minutes <= 11 * 60 + 31;
  const afternoon = minutes >= 13 * 60 && minutes <= 15 * 60 + 5;
  return morning || afternoon;
}

export function buildIntradayTimeline(
  bars: Array<{ time: string }>,
  includeAuction = false,
  stepSeconds = 60,
): SessionSlot[] {
  const dates: string[] = [];
  for (const bar of bars) {
    const date = bar.time.slice(0, 10);
    if (dates.at(-1) !== date) dates.push(date);
  }
  return dates.flatMap((date) =>
    sessionSlotsForDate(date, includeAuction, stepSeconds),
  );
}

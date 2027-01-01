import type { MinuteSnapshot } from "@/types/market";

export function applyFirstDayPreClose(
  snapshot: MinuteSnapshot,
  days: 1 | 5,
  previousClose: number,
): MinuteSnapshot {
  const firstDate = snapshot.bars[0]?.time.slice(0, 10);
  if (!firstDate) return snapshot;
  const bars = snapshot.bars.map((bar) => {
    if (!bar.time.startsWith(firstDate)) return bar;
    const change = bar.close - previousClose;
    return {
      ...bar,
      preClose: previousClose,
      change,
      pctChg: previousClose === 0 ? null : (change / previousClose) * 100,
    };
  });
  return {
    ...snapshot,
    bars,
    preClose: days === 1 ? previousClose : snapshot.preClose,
  };
}

export function isTencentSyntheticMiddayPoint(clock: string): boolean {
  // Tencent repeats the 11:30 cumulative totals at 13:00. The chart timeline
  // starts the afternoon session at 13:01, so this point must not enter
  // indicator calculations.
  return clock === "1300";
}


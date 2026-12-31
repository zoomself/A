import { isContinuousSessionMinute } from "@/lib/market/session";
import type { ChartPeriod, KlineBar } from "@/types/market";

export const PERIOD_LABEL: Record<ChartPeriod, string> = {
  minute: "分时",
  "5d": "5日",
  day: "日K",
  week: "周K",
  month: "月K",
};

export function isMinutePeriod(period: ChartPeriod): boolean {
  return period === "minute" || period === "5d";
}

export function barsForPeriod(dailyBars: KlineBar[], period: ChartPeriod): KlineBar[] {
  if (period === "week") return aggregateBars(dailyBars, weekKey);
  if (period === "month") return aggregateBars(dailyBars, monthKey);
  return dailyBars;
}

export function withIntradayDailyBar(
  dailyBars: KlineBar[],
  minuteBars: KlineBar[],
): KlineBar[] {
  const synthesized = synthesizeDailyFromMinutes(minuteBars, dailyBars.at(-1) ?? null);
  if (!synthesized) return dailyBars;
  const last = dailyBars.at(-1);
  if (!last) return [synthesized];
  if (last.time === synthesized.time) return dailyBars;
  if (last.time > synthesized.time) return dailyBars;
  return [...dailyBars, synthesized];
}

function synthesizeDailyFromMinutes(
  minuteBars: KlineBar[],
  previous: KlineBar | null,
): KlineBar | null {
  if (minuteBars.length === 0) return null;
  const day = minuteBars.at(-1)?.time.slice(0, 10);
  if (!day) return null;
  const today = minuteBars.filter(
    (bar) => bar.time.startsWith(day) && isContinuousSessionMinute(bar.time),
  );
  const first = today[0];
  const last = today.at(-1);
  if (!first || !last) return null;

  const open = first.open > 0 ? first.open : first.close;
  const close = last.close;
  const high = Math.max(...today.map((bar) => bar.high), open, close);
  const low = Math.min(...today.map((bar) => bar.low), open, close);
  const preClose = previous?.close ?? first.preClose ?? open;
  const change = close - preClose;
  return {
    time: day,
    open,
    high,
    low,
    close,
    preClose,
    change,
    pctChg: preClose === 0 ? null : (change / preClose) * 100,
    volume: sum(today.map((bar) => bar.volume)),
    amount: sum(today.map((bar) => bar.amount)),
    turnoverRate: null,
    turnoverRateF: null,
    volumeRatio: null,
  };
}

function weekKey(time: string): string {
  const [year, month, day] = time.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function monthKey(time: string): string {
  return time.slice(0, 7);
}

function aggregateBars(
  bars: KlineBar[],
  keyOf: (time: string) => string,
): KlineBar[] {
  const groups: KlineBar[][] = [];
  let currentKey = "";
  for (const bar of bars) {
    const key = keyOf(bar.time);
    if (key !== currentKey) {
      groups.push([bar]);
      currentKey = key;
      continue;
    }
    groups[groups.length - 1]?.push(bar);
  }

  const aggregated: KlineBar[] = [];
  for (const group of groups) {
    const first = group[0];
    const last = group[group.length - 1];
    if (!first || !last) continue;
    const preClose =
      aggregated.at(-1)?.close ?? first.preClose ?? first.open;
    const close = last.close;
    const change = close - preClose;
    aggregated.push({
      time: last.time,
      open: first.open,
      high: Math.max(...group.map((bar) => bar.high)),
      low: Math.min(...group.map((bar) => bar.low)),
      close,
      preClose,
      change,
      pctChg: preClose === 0 ? null : (change / preClose) * 100,
      volume: sum(group.map((bar) => bar.volume)),
      amount: sum(group.map((bar) => bar.amount)),
      turnoverRate: sum(group.map((bar) => bar.turnoverRate)),
      turnoverRateF: sum(group.map((bar) => bar.turnoverRateF)),
      volumeRatio: last.volumeRatio,
    });
  }
  return aggregated;
}

function sum(values: Array<number | null>): number | null {
  let total = 0;
  let seen = false;
  for (const value of values) {
    if (value === null) continue;
    total += value;
    seen = true;
  }
  return seen ? total : null;
}

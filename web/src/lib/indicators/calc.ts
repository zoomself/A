import type { KlineBar } from "@/types/market";

export type LinePoint = { time: string; value: number };
export type HistPoint = { time: string; value: number; color: string };

export type IndicatorPack = {
  ma5: LinePoint[];
  ma10: LinePoint[];
  ma20: LinePoint[];
  bollMid: LinePoint[];
  bollUpper: LinePoint[];
  bollLower: LinePoint[];
  dif: LinePoint[];
  dea: LinePoint[];
  macd: HistPoint[];
  k: LinePoint[];
  d: LinePoint[];
  j: LinePoint[];
  rsi6: LinePoint[];
  rsi12: LinePoint[];
  rsi24: LinePoint[];
  wr10: LinePoint[];
  bias6: LinePoint[];
  bias12: LinePoint[];
  bias24: LinePoint[];
  bbi: LinePoint[];
};

const UP = "rgba(240,67,67,0.85)";
const DOWN = "rgba(31,191,117,0.85)";

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function sma(values: Array<number | null>, window: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const current = values[i];
    if (current !== null) {
      sum += current;
      count += 1;
    }
    if (i >= window) {
      const prev = values[i - window];
      if (prev !== null) {
        sum -= prev;
        count -= 1;
      }
    }
    if (i >= window - 1 && count === window) {
      out[i] = sum / window;
    }
  }
  return out;
}

function ema(values: number[], period: number): number[] {
  const out: number[] = [];
  const alpha = 2 / (period + 1);
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i += 1) {
    prev = i === 0 ? values[i] : alpha * values[i] + (1 - alpha) * prev;
    out.push(prev);
  }
  return out;
}

function tdSma(values: Array<number | null>, n: number, m: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  let prev: number | null = null;
  for (let i = 0; i < values.length; i += 1) {
    const current = values[i];
    if (current === null) continue;
    prev = prev === null ? current : (m * current + (n - m) * prev) / n;
    out[i] = prev;
  }
  return out;
}

function toLine(bars: KlineBar[], values: Array<number | null>): LinePoint[] {
  const points: LinePoint[] = [];
  for (let i = 0; i < bars.length; i += 1) {
    const value = values[i];
    if (value === null || value === undefined || Number.isNaN(value)) continue;
    points.push({ time: bars[i].time, value: round(value) });
  }
  return points;
}

function stdev(values: number[], window: number): Array<number | null> {
  const out: Array<number | null> = Array(values.length).fill(null);
  for (let i = window - 1; i < values.length; i += 1) {
    const slice = values.slice(i - window + 1, i + 1);
    const mean = slice.reduce((sum, item) => sum + item, 0) / window;
    const variance =
      slice.reduce((sum, item) => sum + (item - mean) ** 2, 0) / window;
    out[i] = Math.sqrt(variance);
  }
  return out;
}

export function calcIndicators(bars: KlineBar[]): IndicatorPack {
  const closes = bars.map((bar) => bar.close);
  const highs = bars.map((bar) => bar.high);
  const lows = bars.map((bar) => bar.low);

  const ma3 = sma(closes, 3);
  const ma5 = sma(closes, 5);
  const ma6 = sma(closes, 6);
  const ma10 = sma(closes, 10);
  const ma12 = sma(closes, 12);
  const ma20 = sma(closes, 20);
  const ma24 = sma(closes, 24);
  const bbi = ma3.map((value, i) => {
    const parts = [value, ma6[i], ma12[i], ma24[i]];
    if (parts.some((item) => item === null)) return null;
    return ((value as number) + (ma6[i] as number) + (ma12[i] as number) + (ma24[i] as number)) / 4;
  });
  const bollStd = stdev(closes, 20);
  const bollUpper = ma20.map((mid, i) =>
    mid === null || bollStd[i] === null ? null : mid + 2 * (bollStd[i] as number),
  );
  const bollLower = ma20.map((mid, i) =>
    mid === null || bollStd[i] === null ? null : mid - 2 * (bollStd[i] as number),
  );

  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const difValues = ema12.map((value, i) => value - ema26[i]);
  const deaValues = ema(difValues, 9);
  const macd: HistPoint[] = bars.map((bar, i) => {
    const value = 2 * (difValues[i] - deaValues[i]);
    return {
      time: bar.time,
      value: round(value),
      color: value >= 0 ? UP : DOWN,
    };
  });

  const rsv: Array<number | null> = bars.map((_, i) => {
    if (i < 8) return null;
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - 8; j <= i; j += 1) {
      highest = Math.max(highest, highs[j]);
      lowest = Math.min(lowest, lows[j]);
    }
    if (highest === lowest) return 0;
    return ((closes[i] - lowest) / (highest - lowest)) * 100;
  });
  const kValues = tdSma(rsv, 3, 1);
  const dValues = tdSma(kValues, 3, 1);
  const jValues = kValues.map((k, i) =>
    k === null || dValues[i] === null ? null : 3 * k - 2 * (dValues[i] as number),
  );

  const gains: Array<number | null> = [null];
  const absChanges: Array<number | null> = [null];
  for (let i = 1; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    gains.push(Math.max(change, 0));
    absChanges.push(Math.abs(change));
  }
  const rsi = (period: number) => {
    const avgGain = tdSma(gains, period, 1);
    const avgAbs = tdSma(absChanges, period, 1);
    return avgGain.map((gain, i) => {
      const denom = avgAbs[i];
      if (gain === null || denom === null || denom === 0) return null;
      return (gain / denom) * 100;
    });
  };

  const wr10: Array<number | null> = bars.map((_, i) => {
    if (i < 9) return null;
    let highest = -Infinity;
    let lowest = Infinity;
    for (let j = i - 9; j <= i; j += 1) {
      highest = Math.max(highest, highs[j]);
      lowest = Math.min(lowest, lows[j]);
    }
    if (highest === lowest) return 0;
    return ((highest - closes[i]) / (highest - lowest)) * 100;
  });

  const bias = (period: number) => {
    const mean = sma(closes, period);
    return mean.map((value, i) =>
      value === null || value === 0 ? null : ((closes[i] - value) / value) * 100,
    );
  };

  return {
    ma5: toLine(bars, ma5),
    ma10: toLine(bars, ma10),
    ma20: toLine(bars, ma20),
    bollMid: toLine(bars, ma20),
    bollUpper: toLine(bars, bollUpper),
    bollLower: toLine(bars, bollLower),
    dif: toLine(bars, difValues),
    dea: toLine(bars, deaValues),
    macd,
    k: toLine(bars, kValues),
    d: toLine(bars, dValues),
    j: toLine(bars, jValues),
    rsi6: toLine(bars, rsi(6)),
    rsi12: toLine(bars, rsi(12)),
    rsi24: toLine(bars, rsi(24)),
    wr10: toLine(bars, wr10),
    bias6: toLine(bars, bias(6)),
    bias12: toLine(bars, bias(12)),
    bias24: toLine(bars, bias(24)),
    bbi: toLine(bars, bbi),
  };
}

export function valueAt(points: LinePoint[], time: string | undefined): number | null {
  if (!time) return points.at(-1)?.value ?? null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (points[i].time === time) return points[i].value;
  }
  return null;
}

export function histAt(points: HistPoint[], time: string | undefined): number | null {
  if (!time) return points.at(-1)?.value ?? null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (points[i].time === time) return points[i].value;
  }
  return null;
}

export function sliceByTime<T extends { time: string }>(
  points: T[],
  visibleTimes: Set<string>,
): T[] {
  return points.filter((point) => visibleTimes.has(point.time));
}

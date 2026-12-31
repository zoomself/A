import type { KlineBar } from "@/types/market";

export type ChipBin = {
  price: number;
  volume: number;
};

export type ChipProfile = {
  bins: ChipBin[];
  avgCost: number | null;
  profitRatio: number | null;
  range90: [number, number] | null;
  range70: [number, number] | null;
  concentration90: number | null;
  concentration70: number | null;
};

const BIN_COUNT = 720;

export function calcChipProfile(
  bars: KlineBar[],
  currentPrice: number | null,
): ChipProfile {
  const usable = bars.filter(
    (bar) =>
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close) &&
      bar.high > 0 &&
      bar.low > 0,
  );
  if (usable.length === 0) {
    return {
      bins: [],
      avgCost: null,
      profitRatio: null,
      range90: null,
      range70: null,
      concentration90: null,
      concentration70: null,
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const bar of usable) {
    minPrice = Math.min(minPrice, bar.low);
    maxPrice = Math.max(maxPrice, bar.high);
  }
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    const price = usable.at(-1)?.close ?? minPrice;
    return {
      bins: [{ price, volume: usable.at(-1)?.volume ?? 0 }],
      avgCost: price,
      profitRatio: currentPrice == null ? null : currentPrice >= price ? 1 : 0,
      range90: [price, price],
      range70: [price, price],
      concentration90: 0,
      concentration70: 0,
    };
  }

  const step = (maxPrice - minPrice) / BIN_COUNT;
  const chips = new Array<number>(BIN_COUNT).fill(0);
  const fallbackTurnover = medianTurnover(usable);

  for (const bar of usable) {
    const turnover = decayRatio(bar, fallbackTurnover);
    if (turnover > 0) {
      const remain = 1 - turnover;
      for (let index = 0; index < chips.length; index += 1) {
        chips[index] *= remain;
      }
    }
    distributeVolume(chips, minPrice, step, bar);
  }

  const bins = chips
    .map((volume, index) => ({
      price: minPrice + (index + 0.5) * step,
      volume,
    }))
    .filter((bin) => bin.volume > 0);

  const total = bins.reduce((sum, bin) => sum + bin.volume, 0);
  if (total <= 0) {
    return {
      bins: [],
      avgCost: null,
      profitRatio: null,
      range90: null,
      range70: null,
      concentration90: null,
      concentration70: null,
    };
  }

  const avgCost = bins.reduce((sum, bin) => sum + bin.price * bin.volume, 0) / total;
  const profitVolume =
    currentPrice == null
      ? null
      : bins.reduce(
          (sum, bin) => (bin.price <= currentPrice ? sum + bin.volume : sum),
          0,
        );

  return {
    bins,
    avgCost,
    profitRatio: profitVolume == null ? null : profitVolume / total,
    range90: costRange(bins, total, 0.9),
    range70: costRange(bins, total, 0.7),
    concentration90: concentration(costRange(bins, total, 0.9)),
    concentration70: concentration(costRange(bins, total, 0.7)),
  };
}

function concentration(range: [number, number] | null): number | null {
  if (!range) return null;
  const [low, high] = range;
  const sum = high + low;
  if (sum === 0) return null;
  return (high - low) / sum;
}

function decayRatio(bar: KlineBar, fallback: number): number {
  if (bar.turnoverRate != null && Number.isFinite(bar.turnoverRate) && bar.turnoverRate > 0) {
    return Math.min(bar.turnoverRate / 100, 0.95);
  }
  return fallback;
}

function medianTurnover(bars: KlineBar[]): number {
  const values = bars
    .map((bar) => bar.turnoverRate)
    .filter((value): value is number => value != null && Number.isFinite(value) && value > 0)
    .sort((left, right) => left - right);
  if (values.length === 0) return 0.015;
  return Math.min(values[Math.floor(values.length / 2)] / 100, 0.2);
}

function distributeVolume(
  chips: number[],
  minPrice: number,
  step: number,
  bar: KlineBar,
) {
  const volume = bar.volume ?? 0;
  if (volume <= 0) return;
  const low = Math.min(bar.low, bar.high);
  const high = Math.max(bar.low, bar.high);
  const peak = Number.isFinite(bar.close) ? bar.close : (low + high) / 2;
  const start = Math.max(0, Math.floor((low - minPrice) / step));
  const end = Math.min(chips.length - 1, Math.floor((high - minPrice) / step));
  if (end < start) return;

  const weights: number[] = [];
  let weightSum = 0;
  for (let index = start; index <= end; index += 1) {
    const price = minPrice + (index + 0.5) * step;
    const span = Math.max(high - low, step);
    const weight = Math.max(0.15, 1 - Math.abs(price - peak) / span);
    weights.push(weight);
    weightSum += weight;
  }
  if (weightSum <= 0) return;
  for (let offset = 0; offset < weights.length; offset += 1) {
    chips[start + offset] += (volume * weights[offset]) / weightSum;
  }
}

function costRange(
  bins: ChipBin[],
  total: number,
  ratio: number,
): [number, number] | null {
  if (bins.length === 0) return null;
  const target = total * ratio;
  let best: [number, number] | null = null;
  let bestWidth = Infinity;
  let left = 0;
  let acc = 0;
  for (let right = 0; right < bins.length; right += 1) {
    acc += bins[right].volume;
    while (left < right && acc - bins[left].volume >= target) {
      acc -= bins[left].volume;
      left += 1;
    }
    if (acc >= target) {
      const width = bins[right].price - bins[left].price;
      if (width < bestWidth) {
        bestWidth = width;
        best = [bins[left].price, bins[right].price];
      }
    }
  }
  return best;
}

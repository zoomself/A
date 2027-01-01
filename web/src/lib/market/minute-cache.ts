import type { AuctionTick, KlineBar } from "@/types/market";

const PREFIX = "a-share.minute.v10.";
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export type MinuteCacheRecord = {
  symbol: string;
  days: 1 | 5;
  savedAt: number;
  bars: KlineBar[];
  auctionTicks?: AuctionTick[];
  limitUp?: number | null;
  limitDown?: number | null;
};

function cacheKey(symbol: string, days: 1 | 5): string {
  return `${PREFIX}${symbol}.${days}`;
}

export function readMinuteCache(
  symbol: string,
  days: 1 | 5,
): MinuteCacheRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey(symbol, days));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MinuteCacheRecord>;
    if (
      parsed.symbol !== symbol ||
      parsed.days !== days ||
      !Array.isArray(parsed.bars) ||
      parsed.bars.length === 0
    ) {
      return null;
    }
    const savedAt = Number(parsed.savedAt) || 0;
    const age = Date.now() - savedAt;
    if (savedAt <= 0 || age < -60_000 || age > CACHE_TTL_MS) {
      window.localStorage.removeItem(cacheKey(symbol, days));
      return null;
    }
    return {
      symbol,
      days,
      savedAt,
      bars: parsed.bars,
      auctionTicks: Array.isArray(parsed.auctionTicks) ? parsed.auctionTicks : [],
      limitUp: finiteCachePrice(parsed.limitUp),
      limitDown: finiteCachePrice(parsed.limitDown),
    };
  } catch {
    return null;
  }
}

export function writeMinuteCache(
  symbol: string,
  days: 1 | 5,
  bars: KlineBar[],
  extra: Pick<MinuteCacheRecord, "auctionTicks" | "limitUp" | "limitDown"> = {},
): void {
  if (typeof window === "undefined" || bars.length === 0) return;
  const record: MinuteCacheRecord = {
    symbol,
    days,
    savedAt: Date.now(),
    bars,
    auctionTicks: extra.auctionTicks ?? [],
    limitUp: extra.limitUp ?? null,
    limitDown: extra.limitDown ?? null,
  };
  try {
    window.localStorage.setItem(cacheKey(symbol, days), JSON.stringify(record));
  } catch {
    pruneMinuteCache();
    try {
      window.localStorage.setItem(cacheKey(symbol, days), JSON.stringify(record));
    } catch {
      // ignore quota / private mode
    }
  }
}

function finiteCachePrice(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function pruneMinuteCache() {
  const entries: Array<{ key: string; savedAt: number }> = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(key) ?? "") as {
        savedAt?: number;
      };
      entries.push({ key, savedAt: Number(parsed.savedAt) || 0 });
    } catch {
      entries.push({ key, savedAt: 0 });
    }
  }
  entries
    .sort((left, right) => left.savedAt - right.savedAt)
    .slice(0, Math.ceil(entries.length / 2))
    .forEach((entry) => window.localStorage.removeItem(entry.key));
}

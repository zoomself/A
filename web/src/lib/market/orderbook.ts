import "server-only";

import type { OrderBook, OrderLevel } from "@/types/market";

const EASTMONEY_URL = "https://push2.eastmoney.com/api/qt/stock/get";
const TENCENT_URL = "https://web.ifzq.gtimg.cn/appstock/app/day/query";

export async function getOrderBook(symbol: string): Promise<OrderBook> {
  try {
    return await fetchTencent(symbol);
  } catch {
    return fetchEastMoney(symbol);
  }
}

async function fetchTencent(symbol: string): Promise<OrderBook> {
  const payload = (await fetchJson(`${TENCENT_URL}?code=${symbol}`)) as {
    data?: Record<string, { qt?: Record<string, string[]> }>;
  };
  const quote = payload.data?.[symbol]?.qt?.[symbol];
  if (!quote || quote.length < 29) {
    throw new Error("tencent orderbook empty");
  }

  const bids = levelsFromPairs(quote, 9);
  const asks = levelsFromPairs(quote, 19);
  if (!hasLevel(bids) && !hasLevel(asks)) {
    throw new Error("tencent orderbook missing levels");
  }

  return {
    bids,
    asks,
    price: toPrice(quote[3]),
    preClose: toPrice(quote[4]),
  };
}

async function fetchEastMoney(symbol: string): Promise<OrderBook> {
  const code = symbol.slice(2);
  const secid = `${symbol.startsWith("sh") ? "1" : "0"}.${code}`;
  const url = new URL(EASTMONEY_URL);
  url.searchParams.set("secid", secid);
  url.searchParams.set(
    "fields",
    "f43,f60,f19,f20,f17,f18,f15,f16,f13,f14,f11,f12,f39,f40,f37,f38,f35,f36,f33,f34,f31,f32",
  );

  const payload = (await fetchJson(url.toString(), {
    Referer: "https://quote.eastmoney.com/",
  })) as { data?: Record<string, number | null> };
  const data = payload.data;
  if (!data) throw new Error("eastmoney orderbook empty");

  const bids: OrderLevel[] = [
    eastLevel(data.f19, data.f20),
    eastLevel(data.f17, data.f18),
    eastLevel(data.f15, data.f16),
    eastLevel(data.f13, data.f14),
    eastLevel(data.f11, data.f12),
  ];
  const asks: OrderLevel[] = [
    eastLevel(data.f39, data.f40),
    eastLevel(data.f37, data.f38),
    eastLevel(data.f35, data.f36),
    eastLevel(data.f33, data.f34),
    eastLevel(data.f31, data.f32),
  ];
  if (!hasLevel(bids) && !hasLevel(asks)) {
    throw new Error("eastmoney orderbook missing levels");
  }

  return {
    bids,
    asks,
    price: eastPrice(data.f43),
    preClose: eastPrice(data.f60),
  };
}

function levelsFromPairs(quote: string[], start: number): OrderLevel[] {
  const levels: OrderLevel[] = [];
  for (let index = 0; index < 5; index += 1) {
    const price = toPrice(quote[start + index * 2]);
    const volume = toVolume(quote[start + index * 2 + 1]);
    levels.push({ price, volume });
  }
  return levels;
}

function eastLevel(price: number | null | undefined, volume: number | null | undefined): OrderLevel {
  return {
    price: eastPrice(price),
    volume: toVolume(volume),
  };
}

function eastPrice(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value / 100;
}

function toPrice(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function toVolume(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function hasLevel(levels: OrderLevel[]): boolean {
  return levels.some((level) => level.price !== null);
}

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      ...headers,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`orderbook request failed: ${response.status}`);
  }
  return response.json();
}

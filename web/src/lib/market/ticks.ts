import "server-only";

import type { PriceBucket, TickSide, TickSnapshot, TickTrade } from "@/types/market";

const EASTMONEY_URL = "https://push2.eastmoney.com/api/qt/stock/details/get";
const LARGE_AMOUNT = 200_000;

export async function getTicks(symbol: string): Promise<TickSnapshot> {
  const code = symbol.slice(2);
  const secid = `${symbol.startsWith("sh") ? "1" : "0"}.${code}`;
  const url = new URL(EASTMONEY_URL);
  url.searchParams.set("secid", secid);
  url.searchParams.set("fields1", "f1,f2,f3,f4");
  url.searchParams.set("fields2", "f51,f52,f53,f54,f55");
  url.searchParams.set("pos", "-0");

  const payload = (await fetchJson(url.toString())) as {
    data?: { prePrice?: number; details?: string[] };
  };
  const details = payload.data?.details ?? [];
  if (details.length === 0) {
    throw new Error("tick details empty");
  }

  const trades: TickTrade[] = [];
  for (const row of details) {
    const [time, priceText, volumeText, , sideText] = row.split(",");
    const price = Number(priceText);
    const volume = Number(volumeText);
    if (!time || !Number.isFinite(price) || price <= 0 || !Number.isFinite(volume)) {
      continue;
    }
    trades.push({
      time,
      price,
      volume,
      amount: price * volume * 100,
      side: mapSide(sideText),
    });
  }
  if (trades.length === 0) {
    throw new Error("tick details parse empty");
  }

  return {
    trades,
    prices: bucketPrices(trades),
    largeOrders: trades.filter((trade) => trade.amount >= LARGE_AMOUNT).slice(-80).reverse(),
    preClose:
      payload.data?.prePrice != null && Number.isFinite(payload.data.prePrice)
        ? payload.data.prePrice
        : null,
    largeAmount: LARGE_AMOUNT,
  };
}

function bucketPrices(trades: TickTrade[]): PriceBucket[] {
  const volumes = new Map<number, number>();
  let total = 0;
  for (const trade of trades) {
    volumes.set(trade.price, (volumes.get(trade.price) ?? 0) + trade.volume);
    total += trade.volume;
  }
  return [...volumes.entries()]
    .map(([price, volume]) => ({
      price,
      volume,
      ratio: total > 0 ? volume / total : 0,
    }))
    .sort((left, right) => right.price - left.price);
}

function mapSide(value: string | undefined): TickSide {
  if (value === "2") return "buy";
  if (value === "1") return "sell";
  return "neutral";
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Referer: "https://quote.eastmoney.com/",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    throw new Error(`tick request failed: ${response.status}`);
  }
  return response.json();
}

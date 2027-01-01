import "server-only";

import { fetchTdxAuctionTicks } from "@/lib/market/tdx-auction";
import type { AuctionTick } from "@/types/market";

export function isAuctionTick(tick: AuctionTick, date: string): boolean {
  if (!tick.time.startsWith(`${date} `)) return false;
  const clock = tick.time.slice(11, 19);
  return clock >= "09:15:00" && clock <= "09:25:59" && Number.isFinite(tick.price) && tick.price > 0;
}

export function normalizeAuctionTicks(ticks: AuctionTick[], date: string): AuctionTick[] {
  const byTime = new Map<string, AuctionTick>();
  for (const tick of ticks) {
    if (!isAuctionTick(tick, date)) continue;
    byTime.set(tick.time, tick);
  }
  return [...byTime.values()].sort((left, right) => left.time.localeCompare(right.time));
}

export async function fetchRemoteAuctionTicks(
  symbol: string,
  date: string,
): Promise<AuctionTick[]> {
  let tdxError: unknown = null;
  let tdxTicks: AuctionTick[] = [];
  try {
    tdxTicks = normalizeAuctionTicks(await fetchTdxAuctionTicks(symbol, date), date);
  } catch (error) {
    tdxError = error;
  }
  if (tdxTicks.length > 0) return tdxTicks;

  let eastMoneyTicks: AuctionTick[] = [];
  let eastMoneyError: unknown = null;
  try {
    eastMoneyTicks = normalizeAuctionTicks(await fetchEastMoneyAuctionTicks(symbol, date), date);
  } catch (error) {
    eastMoneyError = error;
  }
  if (eastMoneyTicks.length > 0) return eastMoneyTicks;
  if (!tdxError) return [];
  if (!eastMoneyError) return [];
  throw tdxError instanceof Error
    ? tdxError
    : eastMoneyError instanceof Error
      ? eastMoneyError
      : new Error("auction unavailable");
}

async function fetchEastMoneyAuctionTicks(symbol: string, date: string): Promise<AuctionTick[]> {
  const code = symbol.slice(2);
  const market = symbol.startsWith("sh") ? 1 : 0;
  const ticks: AuctionTick[] = [];
  for (let page = 0; page < 8; page += 1) {
    const url = new URL("https://push2ex.eastmoney.com/getStockFenShi");
    url.searchParams.set("pagesize", "500");
    url.searchParams.set("ut", "7eea3edcaed734bea9cbfc24409ed989");
    url.searchParams.set("dpt", "wzfscj");
    url.searchParams.set("pageindex", String(page));
    url.searchParams.set("id", `${code}${market}`);
    url.searchParams.set("sort", "1");
    url.searchParams.set("ft", "1");
    url.searchParams.set("code", code);
    url.searchParams.set("market", String(market));
    const payload = (await fetchJson(url.toString())) as {
      data?: { data?: Array<{ t?: number; p?: number; v?: number }> };
    };
    const rows = payload.data?.data ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const clock = formatFenShiClock(row.t);
      const price = scalePrice(row.p);
      if (!clock || price == null || clock > "09:25:59") continue;
      ticks.push({
        time: `${date} ${clock}`,
        price,
        matchVolume: Number.isFinite(row.v) ? Number(row.v) : null,
        unmatchedVolume: null,
        unmatchedSide: null,
      });
    }
    const last = rows.at(-1)?.t ?? 0;
    if (last >= 92500) break;
  }
  return ticks;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Referer: "https://quote.eastmoney.com/",
      Accept: "application/json,text/plain,*/*",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`auction request failed: ${response.status}`);
  return response.json();
}

function formatFenShiClock(value: number | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const raw = String(Math.trunc(value)).padStart(6, "0");
  if (raw.length !== 6) return null;
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

function scalePrice(value: number | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return Math.round((value / 1000) * 1000) / 1000;
}

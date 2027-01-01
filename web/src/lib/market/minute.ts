import "server-only";

import type { AuctionTick, KlineBar, MinuteSnapshot } from "@/types/market";
import { fetchTdxAuctionTicks } from "@/lib/market/tdx-auction";
import {
  applyFirstDayPreClose,
  isTencentSyntheticMiddayPoint,
} from "@/lib/market/minute-normalize";

const EASTMONEY_TRENDS2_HOSTS = [
  "https://push2delay.eastmoney.com/api/qt/stock/trends2/get",
  "https://push2his.eastmoney.com/api/qt/stock/trends2/get",
  "https://push2.eastmoney.com/api/qt/stock/trends2/get",
];
const EASTMONEY_TRENDS_HOSTS = [
  "https://push2his.eastmoney.com/api/qt/stock/trends/get",
  "https://push2.eastmoney.com/api/qt/stock/trends/get",
];
const EASTMONEY_KLINE_HOSTS = [
  "https://push2his.eastmoney.com",
  "https://push2.eastmoney.com",
];
const TENCENT_URL = "https://web.ifzq.gtimg.cn/appstock/app/day/query";
const previousCloseCache = new Map<string, { at: number; value: number | null }>();

export async function getMinutes(
  symbol: string,
  days: 1 | 5,
): Promise<MinuteSnapshot> {
  if (days === 1) {
    try {
      const snapshot = await fetchEastMoneyTrends(symbol);
      return await resolveFirstDayPreClose(symbol, 1, snapshot);
    } catch {
      // trends/get is the reachable auction series on this network.
    }
  }
  try {
    const snapshot = await fetchEastMoneyTrends2(symbol, days);
    return await resolveFirstDayPreClose(symbol, days, snapshot);
  } catch {
    // Fall through to Tencent continuous-session minutes.
  }
  const snapshot = await fetchTencent(symbol, days);
  return resolveFirstDayPreClose(symbol, days, snapshot);
}

async function fetchEastMoneyTrends2(
  symbol: string,
  days: 1 | 5,
): Promise<MinuteSnapshot> {
  let lastError: unknown;
  for (const host of EASTMONEY_TRENDS2_HOSTS) {
    try {
      const snapshot = await fetchEastMoneyTrends2From(host, symbol, days);
      if (days === 5) {
        const dates = new Set(snapshot.bars.map((bar) => bar.time.slice(0, 10)));
        if (dates.size < 2) throw new Error(`${host} returned fewer than 5 days`);
      }
      return snapshot;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("eastmoney trends2 unavailable");
}

async function fetchEastMoneyTrends2From(
  host: string,
  symbol: string,
  days: 1 | 5,
): Promise<MinuteSnapshot> {
  const code = symbol.slice(2);
  const secid = `${symbol.startsWith("sh") ? "1" : "0"}.${code}`;
  const url = new URL(host);
  url.searchParams.set(
    "fields1",
    "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13",
  );
  url.searchParams.set("fields2", "f51,f52,f53,f54,f55,f56,f57,f58");
  url.searchParams.set("ut", "fa5fd1943c7b386f172d6893dbfba10b");
  url.searchParams.set("ndays", String(days));
  url.searchParams.set("iscr", "1");
  url.searchParams.set("secid", secid);

  const payload = (await fetchJson(url.toString(), {
    Referer: "https://quote.eastmoney.com/",
  })) as {
    data?: { preClose?: number; trends?: string[] };
  };
  const trends = payload.data?.trends ?? [];
  if (trends.length === 0) {
    throw new Error("eastmoney minute empty");
  }

  const bars: KlineBar[] = [];
  const sessionPreClose = finitePrice(payload.data?.preClose);
  let dayPreClose = sessionPreClose;
  let currentDay = "";
  let previousDayClose: number | null = null;
  for (const row of trends) {
    const [stamp, openText, priceText, highText, lowText, volumeText, amountText, avgText] =
      row.split(",");
    const close = Number(priceText);
    if (!stamp || !Number.isFinite(close)) continue;
    const day = stamp.slice(0, 10);
    if (day !== currentDay) {
      if (currentDay && previousDayClose != null) dayPreClose = previousDayClose;
      currentDay = day;
    }
    const openRaw = Number(openText);
    const open = Number.isFinite(openRaw) && openRaw > 0 ? openRaw : close;
    const high = Number(highText);
    const low = Number(lowText);
    const volume = Number(volumeText);
    const amount = Number(amountText);
    const avgPrice = Number(avgText);
    const change = dayPreClose === null ? null : close - dayPreClose;
    bars.push({
      time: stamp,
      ts: beijingToUnix(stamp),
      open,
      high: Number.isFinite(high) ? high : close,
      low: Number.isFinite(low) ? low : close,
      close,
      preClose: dayPreClose,
      change,
      pctChg:
        dayPreClose && dayPreClose !== 0 && change !== null
          ? (change / dayPreClose) * 100
          : null,
      volume: Number.isFinite(volume) ? volume : null,
      amount: Number.isFinite(amount) ? amount : null,
      turnoverRate: null,
      turnoverRateF: null,
      volumeRatio: null,
      avgPrice: Number.isFinite(avgPrice) ? avgPrice : null,
    });
    previousDayClose = close;
  }
  if (bars.length === 0) throw new Error("eastmoney minute parse empty");
  return { bars: attachOpenAuctionVolume(bars), preClose: payload.data?.preClose ?? null };
}

async function fetchEastMoneyTrends(symbol: string): Promise<MinuteSnapshot> {
  const code = symbol.slice(2);
  const secid = `${symbol.startsWith("sh") ? "1" : "0"}.${code}`;
  let lastError: unknown;
  for (const host of EASTMONEY_TRENDS_HOSTS) {
    try {
      let snapshot = await fetchEastMoneyTrendsFrom(host, secid);
      if (snapshot.preClose == null) {
        const firstDate = snapshot.bars[0]?.time.slice(0, 10);
        if (firstDate) {
          const previousClose = await fetchPreviousRawClose(symbol, firstDate);
          if (previousClose != null) {
            snapshot = applyFirstDayPreClose(snapshot, 1, previousClose);
          }
        }
      }
      return await enrichAuction(symbol, secid, snapshot);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("eastmoney trends unavailable");
}

async function fetchEastMoneyTrendsFrom(
  host: string,
  secid: string,
): Promise<MinuteSnapshot> {
  const url = new URL(host);
  url.searchParams.set("secid", secid);
  url.searchParams.set("ndays", "1");
  url.searchParams.set("iscr", "1");
  url.searchParams.set(
    "fields1",
    "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13,f14,f15",
  );
  url.searchParams.set("fields2", "f51,f52,f53,f54,f55,f56,f57,f58");

  const payload = (await fetchJson(url.toString(), {
    Referer: "https://quote.eastmoney.com/",
  })) as {
    data?: Array<{
      f2?: number;
      f3?: number;
      f4?: number;
      f5?: number;
      f6?: number;
      f8?: number;
      f9?: number;
      f10?: number;
      f14?: number;
      f15?: number;
    }>;
  };
  const rows = payload.data ?? [];
  if (rows.length === 0) throw new Error("eastmoney trends empty");

  const firstStamp = parseTrendStamp(rows[0]?.f2);
  const firstAvg = scaleTrendPrice(rows[0]?.f8, 1000);
  const sessionPreClose =
    firstStamp && firstStamp.slice(11, 16) < "09:30" ? firstAvg : null;
  const bars: KlineBar[] = [];
  const auctionBooks = new Map<string, { matched: number | null; unmatched: number | null; side: "buy" | "sell" | null }>();
  let dayPreClose = sessionPreClose;
  let previousDayClose: number | null = null;
  let currentDay = "";

  for (const row of rows) {
    const stamp = parseTrendStamp(row.f2);
    const close = scaleTrendPrice(row.f4, 100);
    if (!stamp || close == null) continue;
    const day = stamp.slice(0, 10);
    if (day !== currentDay) {
      if (currentDay && previousDayClose != null) dayPreClose = previousDayClose;
      currentDay = day;
    }
    const open = scaleTrendPrice(row.f3, 100) ?? close;
    const high = scaleTrendPrice(row.f5, 100) ?? close;
    const low = scaleTrendPrice(row.f6, 100) ?? close;
    const volume = Number(row.f10);
    const amount = Number(row.f9);
    const avgPrice = scaleTrendPrice(row.f8, 1000);
    const change = dayPreClose === null ? null : close - dayPreClose;
    bars.push({
      time: stamp,
      ts: beijingToUnix(stamp),
      open,
      high,
      low,
      close,
      preClose: dayPreClose,
      change,
      pctChg:
        dayPreClose && dayPreClose !== 0 && change !== null
          ? (change / dayPreClose) * 100
          : null,
      volume: Number.isFinite(volume) ? volume : null,
      amount: Number.isFinite(amount) ? amount : null,
      turnoverRate: null,
      turnoverRateF: null,
      volumeRatio: null,
      avgPrice,
    });
    const clock = stamp.slice(11, 16);
    if (clock >= "09:15" && clock <= "09:25") {
      auctionBooks.set(stamp, readAuctionBook(row.f14, row.f15));
    }
    previousDayClose = close;
  }
  if (bars.length === 0) throw new Error("eastmoney trends parse empty");
  return {
    bars: attachOpenAuctionVolume(bars, auctionBooks),
    preClose: sessionPreClose,
  };
}

async function enrichAuction(
  symbol: string,
  secid: string,
  snapshot: MinuteSnapshot,
): Promise<MinuteSnapshot> {
  const [limits, ticks] = await Promise.all([
    fetchPriceLimits(symbol, secid, snapshot.preClose),
    fetchAuctionTicks(symbol, snapshot),
  ]);
  return {
    ...snapshot,
    auctionTicks: ticks,
    limitUp: limits.limitUp,
    limitDown: limits.limitDown,
  };
}

async function fetchPriceLimits(
  symbol: string,
  secid: string,
  preClose: number | null,
): Promise<{ limitUp: number | null; limitDown: number | null }> {
  try {
    const url = new URL("https://push2.eastmoney.com/api/qt/stock/get");
    url.searchParams.set("secid", secid);
    url.searchParams.set("fields", "f51,f52,f58");
    const payload = (await fetchJson(url.toString(), {
      Referer: "https://quote.eastmoney.com/",
    })) as { data?: { f51?: number; f52?: number; f58?: string } };
    const limitUp = scaleTrendPrice(payload.data?.f51, 100);
    const limitDown = scaleTrendPrice(payload.data?.f52, 100);
    if (limitUp != null && limitDown != null && limitUp > limitDown) {
      return { limitUp, limitDown };
    }
    return fallbackPriceLimits(symbol, payload.data?.f58 ?? "", preClose);
  } catch {
    return fallbackPriceLimits(symbol, "", preClose);
  }
}

function fallbackPriceLimits(
  symbol: string,
  name: string,
  preClose: number | null,
): { limitUp: number | null; limitDown: number | null } {
  if (preClose == null || preClose <= 0) return { limitUp: null, limitDown: null };
  const code = symbol.slice(2);
  const pct = symbol.startsWith("bj")
    ? 0.3
    : /^(300|301|688|689)/.test(code)
      ? 0.2
      : /ST/i.test(name)
        ? 0.05
        : 0.1;
  return {
    limitUp: Math.round(preClose * (1 + pct) * 100) / 100,
    limitDown: Math.round(preClose * (1 - pct) * 100) / 100,
  };
}

async function fetchAuctionTicks(
  symbol: string,
  snapshot: MinuteSnapshot,
): Promise<AuctionTick[]> {
  const date = snapshot.bars[0]?.time.slice(0, 10);
  if (!date) return auctionTicksFromMinutes(snapshot.bars);
  const [tdxTicks, eastMoneyTicks] = await Promise.all([
    fetchTdxAuctionTicks(symbol, date).catch(() => [] as AuctionTick[]),
    fetchEastMoneyAuctionTicks(symbol, snapshot, date),
  ]);
  if (tdxTicks.length > 0) return mergeAuctionTicks(tdxTicks, eastMoneyTicks);
  return eastMoneyTicks.length > 0
    ? eastMoneyTicks
    : auctionTicksFromMinutes(snapshot.bars);
}

async function fetchEastMoneyAuctionTicks(
  symbol: string,
  snapshot: MinuteSnapshot,
  date: string,
): Promise<AuctionTick[]> {
  const code = symbol.slice(2);
  const market = symbol.startsWith("sh") ? 1 : 0;
  const books = new Map(
    snapshot.bars
      .filter((bar) => {
        const clock = bar.time.slice(11, 16);
        return clock >= "09:15" && clock <= "09:25";
      })
      .map((bar) => [bar.time.slice(11, 16), bar]),
  );
  try {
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
      const payload = (await fetchJson(url.toString(), {
        Referer: "https://quote.eastmoney.com/",
      })) as { data?: { data?: Array<{ t?: number; p?: number; v?: number }> } };
      const rows = payload.data?.data ?? [];
      if (rows.length === 0) break;
      for (const row of rows) {
        const clock = formatFenShiClock(row.t);
        const price = scaleTrendPrice(row.p, 1000);
        if (!clock || price == null || clock > "09:25:59") continue;
        const minute = books.get(clock.slice(0, 5));
        ticks.push({
          time: `${date} ${clock}`,
          price,
          matchVolume: Number.isFinite(row.v) ? Number(row.v) : null,
          unmatchedVolume:
            minute?.unmatchedVolume == null
              ? null
              : Math.round(minute.unmatchedVolume),
          unmatchedSide: minute?.unmatchedSide ?? null,
        });
      }
      const last = rows.at(-1)?.t ?? 0;
      if (last >= 92500) break;
    }
    return ticks;
  } catch {
    return [];
  }
}

function mergeAuctionTicks(
  primary: AuctionTick[],
  extra: AuctionTick[],
): AuctionTick[] {
  const byTime = new Map(primary.map((tick) => [tick.time, tick]));
  const extras = [...extra].sort((left, right) => left.time.localeCompare(right.time));
  let anchorIndex = 0;
  for (const tick of extras) {
    if (byTime.has(tick.time)) continue;
    while (
      anchorIndex + 1 < primary.length &&
      primary[anchorIndex + 1].time <= tick.time
    ) {
      anchorIndex += 1;
    }
    const anchor = primary[anchorIndex];
    byTime.set(tick.time, {
      ...tick,
      unmatchedVolume:
        anchor && anchor.time <= tick.time
          ? anchor.unmatchedVolume
          : tick.unmatchedVolume,
      unmatchedSide:
        anchor && anchor.time <= tick.time
          ? anchor.unmatchedSide
          : tick.unmatchedSide,
    });
  }
  return [...byTime.values()].sort((left, right) =>
    left.time.localeCompare(right.time),
  );
}

function auctionTicksFromMinutes(bars: KlineBar[]): AuctionTick[] {
  return bars.flatMap((bar) => {
    const clock = bar.time.slice(11, 16);
    if (clock < "09:15" || clock > "09:25") return [];
    return [
      {
        time: bar.time.length === 16 ? `${bar.time}:00` : bar.time,
        price: bar.close,
        matchVolume: bar.matchVolume ?? null,
        unmatchedVolume: bar.unmatchedVolume ?? null,
        unmatchedSide: bar.unmatchedSide ?? null,
      },
    ];
  });
}

function formatFenShiClock(value: number | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const raw = String(Math.trunc(value)).padStart(6, "0");
  if (raw.length !== 6) return null;
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

function readAuctionBook(
  matchedRaw: number | undefined,
  unmatchedRaw: number | undefined,
): { matched: number | null; unmatched: number | null; side: "buy" | "sell" | null } {
  const matchedShares = Number(matchedRaw);
  const bookShares = Number(unmatchedRaw);
  const matched =
    Number.isFinite(matchedShares) && matchedShares > 0 ? matchedShares / 100 : null;
  if (!Number.isFinite(matchedShares) || !Number.isFinite(bookShares)) {
    return { matched, unmatched: null, side: null };
  }
  const diff = bookShares - matchedShares;
  return {
    matched,
    unmatched: Math.abs(diff) / 100,
    side: diff > 0 ? "sell" : diff < 0 ? "buy" : null,
  };
}

function parseTrendStamp(value: number | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const raw = String(Math.trunc(value)).padStart(10, "0");
  if (raw.length !== 10) return null;
  return `20${raw.slice(0, 2)}-${raw.slice(2, 4)}-${raw.slice(4, 6)} ${raw.slice(6, 8)}:${raw.slice(8, 10)}`;
}

function scaleTrendPrice(value: number | undefined, scale: number): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value / scale;
}

function attachOpenAuctionVolume(
  bars: KlineBar[],
  auctionBooks = new Map<
    string,
    { matched: number | null; unmatched: number | null; side: "buy" | "sell" | null }
  >(),
): KlineBar[] {
  const matchByDay = new Map<string, KlineBar>();
  const nextMatched = new Map<string, number>();
  const nextBook = new Map<
    string,
    { matched: number | null; unmatched: number | null; side: "buy" | "sell" | null }
  >();
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    const clock = bar.time.slice(11, 16);
    if (clock >= "09:15" && clock <= "09:24") {
      const following = bars[index + 1];
      const book = following ? auctionBooks.get(following.time) : undefined;
      if (book?.matched != null) nextMatched.set(bar.time, book.matched);
      if (book) nextBook.set(bar.time, book);
    }
    if (clock < "09:26" || clock > "09:29") continue;
    if ((bar.volume ?? 0) <= 0) continue;
    matchByDay.set(bar.time.slice(0, 10), bar);
  }
  const next: KlineBar[] = [];
  for (const bar of bars) {
    const clock = bar.time.slice(11, 16);
    if (clock >= "09:26" && clock <= "09:29") continue;
    if (clock >= "09:15" && clock <= "09:25") {
      const book =
        clock <= "09:24"
          ? (nextBook.get(bar.time) ?? auctionBooks.get(bar.time))
          : auctionBooks.get(bar.time);
      const openMatch = matchByDay.get(bar.time.slice(0, 10))?.volume ?? null;
      next.push({
        ...bar,
        matchVolume:
          clock === "09:25"
            ? openMatch
            : (nextMatched.get(bar.time) ?? book?.matched ?? null),
        unmatchedVolume: book?.unmatched ?? null,
        unmatchedSide: book?.side ?? null,
      });
      continue;
    }
    if (clock === "09:30") {
      const match = matchByDay.get(bar.time.slice(0, 10));
      if (match && (bar.volume ?? 0) <= 0 && (match.volume ?? 0) > 0) {
        next.push({
          ...bar,
          volume: match.volume,
          amount: match.amount,
          avgPrice: match.avgPrice ?? bar.avgPrice,
        });
        continue;
      }
    }
    next.push(bar);
  }
  return next;
}

async function fetchTencent(
  symbol: string,
  dayCount: 1 | 5,
): Promise<MinuteSnapshot> {
  const url = `${TENCENT_URL}?code=${symbol}`;
  const payload = (await fetchJson(url)) as {
    data?: Record<
      string,
      {
        data?: Array<{ date?: string; data?: string[] }>;
        qt?: Record<string, string[]>;
      }
    >;
  };
  const node = payload.data?.[symbol];
  const allDays = [...(node?.data ?? [])].reverse();
  const days = dayCount === 1 ? allDays.slice(-1) : allDays;
  if (days.length === 0) throw new Error("tencent minute empty");

  const quote = node?.qt?.[symbol];
  const quotePreClose = quote?.[4] ? Number(quote[4]) : null;
  const bars: KlineBar[] = [];
  let previousDayClose: number | null =
    days.length === 1 ? finitePrice(quotePreClose) : null;

  for (const day of days) {
    const date = formatDate(day.date);
    if (!date) continue;
    const dayPreClose = previousDayClose;
    let prevVolume = 0;
    let prevAmount = 0;
    let lastClose: number | null = null;
    for (const point of day.data ?? []) {
      const parts = point.trim().split(/\s+/);
      const hhmm = parts[0] ?? "";
      const close = Number(parts[1]);
      if (hhmm.length < 4 || !Number.isFinite(close)) continue;
      if (isTencentSyntheticMiddayPoint(hhmm)) continue;
      const stamp = `${date} ${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`;
      const cumVolume = Number(parts[2]);
      const cumAmount = Number(parts[3]);
      const volume = Number.isFinite(cumVolume)
        ? Math.max(0, cumVolume - prevVolume)
        : null;
      const amount = Number.isFinite(cumAmount)
        ? Math.max(0, cumAmount - prevAmount)
        : null;
      if (Number.isFinite(cumVolume)) prevVolume = cumVolume;
      if (Number.isFinite(cumAmount)) prevAmount = cumAmount;
      const avgPrice =
        cumVolume > 0 && Number.isFinite(cumAmount)
          ? cumAmount / (cumVolume * 100)
          : close;
      const change = dayPreClose === null ? null : close - dayPreClose;
      bars.push({
        time: stamp,
        ts: beijingToUnix(stamp),
        open: close,
        high: close,
        low: close,
        close,
        preClose: dayPreClose,
        change,
        pctChg:
          dayPreClose && dayPreClose !== 0 && change !== null
            ? (change / dayPreClose) * 100
            : null,
        volume,
        amount,
        turnoverRate: null,
        turnoverRateF: null,
        volumeRatio: null,
        avgPrice,
      });
      lastClose = close;
    }
    if (lastClose != null) previousDayClose = lastClose;
  }
  if (bars.length === 0) throw new Error("tencent minute parse empty");
  return { bars, preClose: finitePrice(quotePreClose) };
}

async function resolveFirstDayPreClose(
  symbol: string,
  days: 1 | 5,
  snapshot: MinuteSnapshot,
): Promise<MinuteSnapshot> {
  if (days === 1 && snapshot.preClose != null) return snapshot;
  const firstDate = snapshot.bars[0]?.time.slice(0, 10);
  if (!firstDate) return snapshot;
  const previousClose = await fetchPreviousRawClose(symbol, firstDate);
  if (previousClose == null) return snapshot;
  return applyFirstDayPreClose(snapshot, days, previousClose);
}

async function fetchPreviousRawClose(
  symbol: string,
  beforeDate: string,
): Promise<number | null> {
  const cacheKey = `${symbol}:${beforeDate}`;
  const cached = previousCloseCache.get(cacheKey);
  const maxAge = cached?.value == null ? 60_000 : 24 * 60 * 60 * 1000;
  if (cached && Date.now() - cached.at < maxAge) return cached.value;

  const code = symbol.slice(2);
  const secid = `${symbol.startsWith("sh") ? "1" : "0"}.${code}`;
  for (const host of EASTMONEY_KLINE_HOSTS) {
    try {
      const url = new URL(`${host}/api/qt/stock/kline/get`);
      url.searchParams.set("secid", secid);
      url.searchParams.set("klt", "101");
      url.searchParams.set("fqt", "0");
      url.searchParams.set("lmt", "10");
      url.searchParams.set("end", "20500101");
      url.searchParams.set("fields1", "f1,f2,f3,f4,f5,f6");
      url.searchParams.set("fields2", "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61");
      const payload = (await fetchJson(url.toString(), {
        Referer: "https://quote.eastmoney.com/",
      })) as { data?: { klines?: string[] } };
      const rows = payload.data?.klines ?? [];
      let previous: number | null = null;
      for (const row of rows) {
        const [date, , closeText] = row.split(",");
        if (!date || date >= beforeDate) continue;
        const close = Number(closeText);
        if (Number.isFinite(close) && close > 0) previous = close;
      }
      if (previous != null) {
        previousCloseCache.set(cacheKey, { at: Date.now(), value: previous });
        return previous;
      }
    } catch {
      // Try the next host, then leave the existing baseline untouched.
    }
  }
  previousCloseCache.set(cacheKey, { at: Date.now(), value: null });
  return null;
}

function finitePrice(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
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
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error(`minute request failed: ${response.status}`);
  }
  return response.json();
}

function beijingToUnix(stamp: string): number {
  return Math.floor(Date.parse(`${stamp.replace(" ", "T")}:00+08:00`) / 1000);
}

function formatDate(value: string | undefined): string | null {
  if (!value || value.length !== 8) return null;
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

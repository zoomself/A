import "server-only";

import { toNumber } from "@/lib/market/format";
import type { KlineBar, MarketCode, Stock, StockListItem } from "@/types/market";

const KLINE_URL = "https://stock.quicktiny.cn/api/tushare/merged-kline";
export const FULL_KLINE_BARS = 10000;

export function isRateLimited(error: unknown): boolean {
  return error instanceof Error && error.message.includes("429");
}
const EASTMONEY_HOSTS = [
  "https://push2.eastmoney.com",
  "https://82.push2.eastmoney.com",
  "https://push2delay.eastmoney.com",
];
const EASTMONEY_FS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048";

type RemoteStock = StockListItem;

let stockCache: { at: number; rows: RemoteStock[] } | null = null;

function inferMarket(code: string, marketId?: number): MarketCode | null {
  if (code.startsWith("92") || code.startsWith("4") || code.startsWith("8")) return "bj";
  if (code.startsWith("6")) return "sh";
  if (code.startsWith("0") || code.startsWith("3")) return "sz";
  if (marketId === 1) return "sh";
  if (marketId === 0) return "sz";
  return null;
}

function toStock(codeValue: unknown, nameValue: unknown, marketId?: number): Stock | null {
  const digits = String(codeValue ?? "").replace(/\D/g, "");
  if (digits.length !== 6 || digits.startsWith("200") || digits.startsWith("900")) return null;
  const market = inferMarket(digits, marketId);
  if (!market) return null;
  const name = String(nameValue ?? "").replace(/\s+/g, "") || digits;
  return { symbol: `${market}${digits}`, code: digits, name, market };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 20000,
  retries = 3,
) {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", ...headers },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 429) {
        lastError = new Error("request failed: 429");
        await sleep(Math.min(30000, 12000 * attempt));
        continue;
      }
      if (!response.ok) throw new Error(`request failed: ${response.status}`);
      return (await response.json()) as unknown;
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await sleep(Math.min(8000, 1000 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("request failed");
}

function parseTradeDate(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  if (text.length >= 10) return text.slice(0, 10);
  return null;
}

export function parseKlinePayload(payload: unknown): KlineBar[] {
  const row = payload && typeof payload === "object" ? (payload as { success?: boolean; data?: unknown }) : {};
  if (row.success === false) throw new Error("kline api failed");
  const data = Array.isArray(row.data) ? row.data : [];
  const bars: KlineBar[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const time = parseTradeDate(rec.date);
    const open = toNumber(rec.open);
    const high = toNumber(rec.high);
    const low = toNumber(rec.low);
    const close = toNumber(rec.close);
    if (!time || open == null || high == null || low == null || close == null) continue;
    bars.push({
      time,
      open,
      high,
      low,
      close,
      preClose: toNumber(rec.pre_close ?? rec.preClose),
      change: toNumber(rec.change),
      pctChg: toNumber(rec.pct_chg),
      volume: toNumber(rec.volume ?? rec.vol),
      amount: toNumber(rec.amount),
      turnoverRate: toNumber(rec.turnover_rate ?? rec.turnoverRate),
      turnoverRateF: toNumber(rec.turnover_rate_f ?? rec.turnoverRateF),
      volumeRatio: toNumber(rec.volume_ratio ?? rec.volumeRatio),
    });
  }
  bars.sort((left, right) => left.time.localeCompare(right.time));
  return bars;
}

export async function fetchRemoteKlines(
  symbol: string,
  days = FULL_KLINE_BARS,
): Promise<KlineBar[]> {
  const bars = Math.max(1, Math.min(FULL_KLINE_BARS, Math.floor(days) || FULL_KLINE_BARS));
  const url = new URL(`${KLINE_URL}/${symbol}`);
  url.searchParams.set("days", String(bars));
  url.searchParams.set("adjust", "qfq");
  const payload = await fetchJson(url.toString(), {}, 60000, 2);
  return parseKlinePayload(payload);
}

function normalizeDiff(diff: unknown): Record<string, unknown>[] {
  if (Array.isArray(diff)) return diff.filter((row) => row && typeof row === "object") as Record<string, unknown>[];
  if (diff && typeof diff === "object") {
    return Object.values(diff).filter((row) => row && typeof row === "object") as Record<string, unknown>[];
  }
  return [];
}

async function fetchSinaStocks(): Promise<RemoteStock[]> {
  const stocks = new Map<string, RemoteStock>();
  for (let page = 1; page <= 90; page += 1) {
    const url = new URL(
      "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData",
    );
    url.searchParams.set("page", String(page));
    url.searchParams.set("num", "80");
    url.searchParams.set("sort", "symbol");
    url.searchParams.set("asc", "1");
    url.searchParams.set("node", "hs_a");
    const payload = await fetchJson(url.toString(), { Referer: "https://finance.sina.com.cn" });
    const rows = Array.isArray(payload) ? payload : [];
    if (rows.length === 0) break;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const rec = row as Record<string, unknown>;
      const symbol = String(rec.symbol ?? "").trim().toLowerCase();
      const stock = /^(sh|sz|bj)\d{6}$/.test(symbol)
        ? {
            symbol,
            code: symbol.slice(2),
            name: String(rec.name ?? symbol.slice(2)).replace(/\s+/g, "") || symbol.slice(2),
            market: symbol.slice(0, 2) as MarketCode,
          }
        : toStock(rec.code, rec.name);
      if (!stock) continue;
      stocks.set(stock.symbol, {
        ...stock,
        close: toNumber(rec.trade),
        pctChg: toNumber(rec.changepercent),
        tradeDate: null,
      });
    }
    if (rows.length < 80) break;
  }
  return [...stocks.values()].sort((left, right) => left.symbol.localeCompare(right.symbol));
}

export async function fetchRemoteStocks(force = false): Promise<RemoteStock[]> {
  if (!force && stockCache && Date.now() - stockCache.at < 5 * 60 * 1000) {
    return stockCache.rows;
  }

  let lastError: unknown = null;
  for (const host of EASTMONEY_HOSTS) {
    try {
      const stocks = new Map<string, RemoteStock>();
      let page = 1;
      let total = 0;
      while (page <= 120) {
        const url = new URL(`${host}/api/qt/clist/get`);
        url.searchParams.set("pn", String(page));
        url.searchParams.set("pz", "100");
        url.searchParams.set("po", "1");
        url.searchParams.set("np", "1");
        url.searchParams.set("fltt", "2");
        url.searchParams.set("invt", "2");
        url.searchParams.set("fid", "f12");
        url.searchParams.set("fs", EASTMONEY_FS);
        url.searchParams.set("fields", "f12,f13,f14,f2,f3");
        const payload = (await fetchJson(
          url.toString(),
          { Referer: "https://quote.eastmoney.com/" },
          6000,
          1,
        )) as { data?: { diff?: unknown; total?: number } };
        const rows = normalizeDiff(payload.data?.diff);
        if (!total) total = Number(payload.data?.total ?? 0);
        if (rows.length === 0) break;
        for (const row of rows) {
          const stock = toStock(row.f12, row.f14, Number(row.f13));
          if (!stock) continue;
          stocks.set(stock.symbol, {
            ...stock,
            close: toNumber(row.f2),
            pctChg: toNumber(row.f3),
            tradeDate: null,
          });
        }
        if (total && page * 100 >= total) break;
        if (rows.length < 100) break;
        page += 1;
      }
      const list = [...stocks.values()].sort((left, right) => left.symbol.localeCompare(right.symbol));
      if (list.length >= 1000) {
        stockCache = { at: Date.now(), rows: list };
        return list;
      }
      lastError = new Error(`${host} returned ${list.length} stocks`);
    } catch (error) {
      lastError = error;
    }
  }
  try {
    const sina = await fetchSinaStocks();
    if (sina.length >= 1000) {
      stockCache = { at: Date.now(), rows: sina };
      return sina;
    }
    lastError = new Error(`sina returned ${sina.length} stocks`);
  } catch (error) {
    lastError = error;
  }
  throw lastError instanceof Error ? lastError : new Error("stock list unavailable");
}

export async function fetchRemoteStock(symbol: string): Promise<Stock | null> {
  const stocks = await fetchRemoteStocks();
  return stocks.find((item) => item.symbol === symbol) ?? null;
}

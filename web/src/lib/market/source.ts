import "server-only";

import {
  folderStock,
  readFolderKlines,
  readFolderStocks,
  writeFolderKlines,
  writeFolderStocks,
} from "@/lib/storage/folder-store";
import {
  mysqlHasMarketData,
  mysqlKlines,
  mysqlStock,
  upsertMysqlKlines,
} from "@/lib/storage/mysql-store";
import { readSettings } from "@/lib/storage/settings";
import { hasStorage } from "@/lib/storage/types";
import { syncSymbolOnDemand } from "@/lib/sync/engine";
import { fetchRemoteKlines, fetchRemoteStock, fetchRemoteStocks } from "@/lib/market/remote";
import {
  getQuoteSnapshot as mysqlQuote,
  getStock as mysqlGetStock,
  listFeaturedQuotes as mysqlFeatured,
  listStocksPage as mysqlPage,
  searchStocks as mysqlSearch,
} from "@/lib/market/queries";
import type {
  KlineBar,
  QuoteSnapshot,
  Stock,
  StockListItem,
  StockListPage,
} from "@/types/market";

const FEATURED_SYMBOLS = [
  "sh600519",
  "sh601318",
  "sh600036",
  "sz000001",
  "sz300750",
  "sz300335",
  "bj920000",
];

function pageFromItems(
  items: StockListItem[],
  options: { page?: number; pageSize?: number; q?: string },
): StockListPage {
  const pageSize = Math.min(100, Math.max(10, options.pageSize ?? 50));
  const q = (options.q ?? "").trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (item) =>
          item.code.includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.symbol.includes(q),
      )
    : items;
  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, options.page ?? 1));
  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    q: options.q ?? "",
  };
}

function withLatest(stock: Stock, bars: KlineBar[]): StockListItem {
  const latest = bars.at(-1);
  return {
    ...stock,
    close: latest?.close ?? null,
    pctChg: latest?.pctChg ?? null,
    tradeDate: latest?.time ?? null,
  };
}

async function persistKlines(symbol: string, bars: KlineBar[]) {
  const settings = await readSettings();
  if (settings.storage === "mysql") {
    await upsertMysqlKlines(symbol, bars).catch(() => undefined);
  } else if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderKlines(settings.folderPath, symbol, bars).catch(() => undefined);
  }
}

async function persistStocks(stocks: StockListItem[]) {
  const settings = await readSettings();
  if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderStocks(settings.folderPath, stocks).catch(() => undefined);
  }
}

export async function loadStockList(): Promise<StockListItem[]> {
  const settings = await readSettings();
  if (settings.storage === "mysql" && (await mysqlHasMarketData())) {
    const page = await mysqlPage({ page: 1, pageSize: 100 });
    if (page.total > 0) {
      const all: StockListItem[] = [];
      const pages = Math.ceil(page.total / 100);
      for (let pageNo = 1; pageNo <= pages; pageNo += 1) {
        const chunk = await mysqlPage({ page: pageNo, pageSize: 100 });
        all.push(...chunk.items);
      }
      return all;
    }
  }
  if (settings.storage === "folder" && settings.folderPath) {
    const local = await readFolderStocks(settings.folderPath);
    if (local.length > 0) return local;
  }
  try {
    const remote = await fetchRemoteStocks();
    await persistStocks(remote);
    return remote;
  } catch {
    return [];
  }
}

export async function listStocksPage(options: {
  page?: number;
  pageSize?: number;
  q?: string;
}): Promise<StockListPage> {
  const settings = await readSettings();
  if (settings.storage === "mysql") {
    try {
      const local = await mysqlPage(options);
      if (local.total > 0) return local;
    } catch {
      // Fall through to online data when the configured database is unavailable.
    }
  }
  return pageFromItems(await loadStockList(), options);
}

export async function searchStocks(keyword: string, limit = 20): Promise<Stock[]> {
  const settings = await readSettings();
  if (settings.storage === "mysql") {
    try {
      const local = await mysqlSearch(keyword, limit);
      if (local.length > 0) return local;
    } catch {
      // Fall through to online data.
    }
  }
  const q = keyword.trim().toLowerCase();
  const stocks = await loadStockList();
  const filtered = q
    ? stocks.filter(
        (item) =>
          item.code.includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.symbol.includes(q),
      )
    : stocks.slice(0, limit);
  return filtered.slice(0, limit).map(({ symbol, code, name, market }) => ({
    symbol,
    code,
    name,
    market,
  }));
}

export async function listFeaturedQuotes(): Promise<StockListItem[]> {
  const settings = await readSettings();
  if (settings.storage === "mysql") {
    try {
      const local = await mysqlFeatured();
      if (local.length > 0) return local;
    } catch {
      // Fall through to online data.
    }
  }
  const stocks = await loadStockList();
  const featured = FEATURED_SYMBOLS.flatMap((symbol) => {
    const stock = stocks.find((item) => item.symbol === symbol);
    return stock ? [stock] : [];
  });
  return featured.length > 0 ? featured : stocks.slice(0, 7);
}

export async function getStock(symbol: string): Promise<Stock | null> {
  const settings = await readSettings();
  if (settings.storage === "mysql") {
    try {
      const local = await mysqlGetStock(symbol);
      if (local) return local;
    } catch {
      // Fall through.
    }
  }
  if (settings.storage === "folder" && settings.folderPath) {
    const local = await folderStock(settings.folderPath, symbol);
    if (local) return local;
  }
  try {
    return await fetchRemoteStock(symbol);
  } catch {
    return null;
  }
}

export async function getQuoteSnapshot(symbol: string): Promise<QuoteSnapshot | null> {
  const settings = await readSettings();
  let stock = await getStock(symbol);
  let bars: KlineBar[] = [];
  let sync = { updated: false, message: "" };

  if (hasStorage(settings)) {
    try {
      sync = await syncSymbolOnDemand(symbol);
    } catch {
      // Keep showing whatever is already stored if the remote update fails.
    }
  }

  if (settings.storage === "mysql") {
    try {
      const local = await mysqlQuote(symbol);
      if (local?.bars.length) return { ...local, sync };
      bars = await mysqlKlines(symbol);
      stock = stock ?? (await mysqlStock(symbol));
    } catch {
      bars = [];
    }
  } else if (settings.storage === "folder" && settings.folderPath) {
    bars = await readFolderKlines(settings.folderPath, symbol);
  }

  if (bars.length === 0) {
    try {
      bars = await fetchRemoteKlines(symbol);
      if (bars.length > 0) await persistKlines(symbol, bars);
    } catch {
      bars = [];
    }
  }
  if (!stock) {
    stock = {
      symbol,
      code: symbol.slice(2),
      name: symbol,
      market: symbol.startsWith("sh") ? "sh" : symbol.startsWith("bj") ? "bj" : "sz",
    };
  }
  if (bars.length === 0) return null;
  return { stock, bars, latest: bars.at(-1) ?? null, sync };
}

export async function getDefaultSymbol(): Promise<string> {
  const featured = await listFeaturedQuotes();
  return featured[0]?.symbol ?? "sh600519";
}

export { withLatest };

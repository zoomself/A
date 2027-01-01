import "server-only";

import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

import { writeTextAtomic } from "@/lib/storage/atomic-file";
import type { AuctionTick, KlineBar, Stock, StockListItem } from "@/types/market";

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown) {
  await writeTextAtomic(file, `${JSON.stringify(value)}\n`);
}

export function folderPaths(root: string) {
  return {
    stocks: path.join(root, "stocks.json"),
    watchlist: path.join(root, "watchlist.json"),
    klineDir: path.join(root, "kline"),
    kline: (symbol: string) => path.join(root, "kline", `${symbol}.json`),
    auctionDir: path.join(root, "auction"),
    auction: (date: string, symbol: string) => path.join(root, "auction", date, `${symbol}.json`),
    sync: path.join(root, "sync-state.json"),
  };
}

export async function ensureFolder(root: string) {
  await mkdir(path.join(root, "kline"), { recursive: true });
  await mkdir(path.join(root, "auction"), { recursive: true });
}

export async function readFolderStocks(root: string): Promise<StockListItem[]> {
  const rows = await readJson<StockListItem[]>(folderPaths(root).stocks);
  return Array.isArray(rows) ? rows : [];
}

export async function writeFolderStocks(root: string, rows: StockListItem[]) {
  await ensureFolder(root);
  await writeJson(folderPaths(root).stocks, rows);
}

export async function readFolderKlines(root: string, symbol: string): Promise<KlineBar[]> {
  const rows = await readJson<KlineBar[]>(folderPaths(root).kline(symbol));
  return Array.isArray(rows) ? rows : [];
}

export async function writeFolderKlines(root: string, symbol: string, bars: KlineBar[]) {
  await ensureFolder(root);
  await writeJson(folderPaths(root).kline(symbol), bars);
}

export async function readFolderAuction(
  root: string,
  date: string,
  symbol: string,
): Promise<AuctionTick[] | null> {
  const rows = await readJson<AuctionTick[]>(folderPaths(root).auction(date, symbol));
  return Array.isArray(rows) ? rows : null;
}

export async function writeFolderAuction(
  root: string,
  date: string,
  symbol: string,
  ticks: AuctionTick[],
) {
  await ensureFolder(root);
  await writeJson(folderPaths(root).auction(date, symbol), ticks);
  const saved = await readFolderAuction(root, date, symbol);
  if (!saved || saved.length !== ticks.length) {
    throw new Error(`${symbol} 集合竞价写入数量与下载结果不一致`);
  }
}

export async function pruneFolderAuction(root: string, keepFrom: string): Promise<void> {
  let names: string[] = [];
  try {
    names = await readdir(folderPaths(root).auctionDir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(name) || name >= keepFrom) continue;
    await rm(path.join(folderPaths(root).auctionDir, name), { recursive: true, force: true });
  }
}

export async function folderAuctionReady(
  root: string,
  date: string,
  symbol: string,
): Promise<boolean> {
  return (await readFolderAuction(root, date, symbol)) != null;
}

export async function readFolderWatchlist(root: string): Promise<string[]> {
  const rows = await readJson<string[]>(folderPaths(root).watchlist);
  return Array.isArray(rows) ? rows : [];
}

export async function writeFolderWatchlist(root: string, symbols: string[]) {
  await ensureFolder(root);
  await writeJson(folderPaths(root).watchlist, symbols);
}

export async function folderStock(root: string, symbol: string): Promise<Stock | null> {
  const stocks = await readFolderStocks(root);
  const found = stocks.find((item) => item.symbol === symbol);
  if (!found) return null;
  return { symbol: found.symbol, code: found.code, name: found.name, market: found.market };
}

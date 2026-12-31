import "server-only";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { KlineBar, Stock, StockListItem } from "@/types/market";

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value)}\n`, "utf8");
}

export function folderPaths(root: string) {
  return {
    stocks: path.join(root, "stocks.json"),
    watchlist: path.join(root, "watchlist.json"),
    klineDir: path.join(root, "kline"),
    kline: (symbol: string) => path.join(root, "kline", `${symbol}.json`),
    sync: path.join(root, "sync-state.json"),
  };
}

export async function ensureFolder(root: string) {
  await mkdir(path.join(root, "kline"), { recursive: true });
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

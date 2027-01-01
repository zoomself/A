import "server-only";

import type { RowDataPacket } from "mysql2";

import { executeSql, queryRows } from "@/lib/db";
import { toNumber } from "@/lib/market/format";
import { getQuoteSnapshot, getStock, loadStockList } from "@/lib/market/source";
import {
  readFolderWatchlist,
  writeFolderWatchlist,
} from "@/lib/storage/folder-store";
import { readLocalWatchlist, writeLocalWatchlist } from "@/lib/storage/local-files";
import { readSettings } from "@/lib/storage/settings";
import { withFileLock } from "@/lib/storage/atomic-file";
import { upsertMysqlStock } from "@/lib/storage/mysql-store";
import type { MarketCode, StockListItem } from "@/types/market";

type WatchRow = RowDataPacket & {
  symbol: string;
  code: string | null;
  name: string | null;
  market: MarketCode | null;
  added_at: string;
};

const SYMBOL_RE = /^(sh|sz|bj)\d{6}$/;

export function normalizeSymbol(value: string): string | null {
  const symbol = value.trim().toLowerCase();
  return SYMBOL_RE.test(symbol) ? symbol : null;
}

async function storageWatchlist(): Promise<{
  read: () => Promise<string[]>;
  write: (symbols: string[]) => Promise<void>;
  lockKey: string;
} | null> {
  const settings = await readSettings();
  if (settings.storage === "mysql") return null;
  if (settings.storage === "folder" && settings.folderPath) {
    return {
      read: () => readFolderWatchlist(settings.folderPath),
      write: (symbols) => writeFolderWatchlist(settings.folderPath, symbols),
      lockKey: `watchlist:folder:${settings.folderPath}`,
    };
  }
  return {
    read: readLocalWatchlist,
    write: writeLocalWatchlist,
    lockKey: "watchlist:local",
  };
}

export async function ensureWatchlistTable(): Promise<void> {
  await executeSql(`
    CREATE TABLE IF NOT EXISTS watchlist (
      symbol VARCHAR(16) NOT NULL,
      added_at DATETIME NOT NULL,
      PRIMARY KEY (symbol),
      KEY idx_watchlist_added (added_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}

export async function isWatched(symbol: string): Promise<boolean> {
  const store = await storageWatchlist();
  if (store) return (await store.read()).includes(symbol);
  await ensureWatchlistTable();
  const rows = await queryRows<RowDataPacket & { symbol: string }>(
    "SELECT symbol FROM watchlist WHERE symbol = ? LIMIT 1",
    [symbol],
  );
  return rows.length > 0;
}

export async function addWatchlist(symbol: string): Promise<boolean> {
  const stock = (await getStock(symbol)) ?? (await loadStockList()).find((item) => item.symbol === symbol);
  if (!stock) return false;
  const store = await storageWatchlist();
  if (store) {
    await withFileLock(store.lockKey, async () => {
      const current = await store.read();
      if (!current.includes(symbol)) await store.write([symbol, ...current]);
    });
    return true;
  }
  await ensureWatchlistTable();
  await upsertMysqlStock(stock);
  await executeSql(
    "INSERT INTO watchlist (symbol, added_at) VALUES (?, NOW()) ON DUPLICATE KEY UPDATE added_at = added_at",
    [symbol],
  );
  return true;
}

export async function removeWatchlist(symbol: string): Promise<void> {
  const store = await storageWatchlist();
  if (store) {
    await withFileLock(store.lockKey, async () => {
      await store.write((await store.read()).filter((item) => item !== symbol));
    });
    return;
  }
  await ensureWatchlistTable();
  await executeSql("DELETE FROM watchlist WHERE symbol = ?", [symbol]);
}

export async function listWatchlist(): Promise<StockListItem[]> {
  const store = await storageWatchlist();
  if (store) {
    const symbols = await store.read();
    const items: StockListItem[] = [];
    for (const symbol of symbols) {
      const quote = await getQuoteSnapshot(symbol);
      if (!quote) continue;
      items.push({
        ...quote.stock,
        close: quote.latest?.close ?? null,
        pctChg: quote.latest?.pctChg ?? null,
        tradeDate: quote.latest?.time ?? null,
      });
    }
    return items;
  }

  await ensureWatchlistTable();
  const rows = await queryRows<WatchRow>(
    `
      SELECT w.symbol, s.code, s.name, s.market, w.added_at
      FROM watchlist w
      LEFT JOIN stocks s ON s.symbol = w.symbol
      ORDER BY w.added_at DESC, w.symbol
    `,
  );
  if (rows.length === 0) return [];

  const displayRows = (
    await Promise.all(
      rows.map(async (row) => {
        if (row.code && row.name && row.market) return row;
        const stock = await getStock(row.symbol).catch(() => null);
        if (!stock) return null;
        await upsertMysqlStock(stock).catch(() => undefined);
        return {
          ...row,
          code: stock.code,
          name: stock.name,
          market: stock.market,
        };
      }),
    )
  ).filter((row): row is WatchRow & { code: string; name: string; market: MarketCode } => row !== null);
  if (displayRows.length === 0) return [];

  const placeholders = displayRows.map(() => "?").join(",");
  const latest = await queryRows<
    RowDataPacket & {
      symbol: string;
      trade_date: string;
      close: string | number | null;
      pct_chg: string | number | null;
    }
  >(
    `
      SELECT d.symbol, d.trade_date, d.close, d.pct_chg
      FROM daily_kline d
      INNER JOIN (
        SELECT symbol, MAX(trade_date) AS trade_date
        FROM daily_kline
        WHERE symbol IN (${placeholders})
        GROUP BY symbol
      ) latest
        ON latest.symbol = d.symbol
       AND latest.trade_date = d.trade_date
    `,
    displayRows.map((row) => row.symbol),
  );
  const latestBySymbol = new Map(
    latest.map((row) => [
      row.symbol,
      {
        close: toNumber(row.close),
        pctChg: toNumber(row.pct_chg),
        tradeDate: String(row.trade_date).slice(0, 10),
      },
    ]),
  );

  return displayRows.map((row) => {
    const quote = latestBySymbol.get(row.symbol);
    return {
      symbol: row.symbol,
      code: row.code,
      name: row.name,
      market: row.market,
      close: quote?.close ?? null,
      pctChg: quote?.pctChg ?? null,
      tradeDate: quote?.tradeDate ?? null,
    };
  });
}

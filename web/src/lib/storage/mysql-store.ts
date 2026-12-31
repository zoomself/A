import "server-only";

import type { RowDataPacket } from "mysql2";

import { executeSql, pingMysql, queryRows } from "@/lib/db";
import { toNumber } from "@/lib/market/format";
import type { MysqlSettings } from "@/lib/storage/types";
import type { KlineBar, MarketCode, Stock, StockListItem } from "@/types/market";

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS stocks (
      symbol VARCHAR(16) NOT NULL,
      code CHAR(6) NOT NULL,
      name VARCHAR(64) NOT NULL,
      market CHAR(2) NOT NULL,
      is_active TINYINT NOT NULL DEFAULT 1,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (symbol)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS daily_kline (
      symbol VARCHAR(16) NOT NULL,
      trade_date DATE NOT NULL,
      open DECIMAL(16, 4) NULL,
      high DECIMAL(16, 4) NULL,
      low DECIMAL(16, 4) NULL,
      close DECIMAL(16, 4) NULL,
      pre_close DECIMAL(16, 4) NULL,
      change_amount DECIMAL(16, 4) NULL,
      pct_chg DECIMAL(12, 4) NULL,
      volume DECIMAL(20, 4) NULL,
      amount DECIMAL(20, 4) NULL,
      turnover_rate DECIMAL(12, 4) NULL,
      turnover_rate_f DECIMAL(12, 4) NULL,
      volume_ratio DECIMAL(12, 4) NULL,
      adjust VARCHAR(8) NOT NULL DEFAULT 'qfq',
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (symbol, trade_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS watchlist (
      symbol VARCHAR(16) NOT NULL,
      added_at DATETIME NOT NULL,
      PRIMARY KEY (symbol)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS kline_coverage (
      symbol VARCHAR(16) NOT NULL,
      bar_count INT NOT NULL,
      min_date DATE NULL,
      max_date DATE NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (symbol)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

export async function initMysql(config: MysqlSettings) {
  await pingMysql(config);
  for (const sql of SCHEMA_SQL) await executeSql(sql);
}

export async function mysqlHasMarketData(): Promise<boolean> {
  try {
    const rows = await queryRows<RowDataPacket & { total: number }>(
      "SELECT COUNT(*) AS total FROM stocks",
    );
    return Number(rows[0]?.total ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function upsertMysqlStocks(stocks: StockListItem[]) {
  if (stocks.length === 0) return;
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  await executeSql("UPDATE stocks SET is_active = 0");
  for (let index = 0; index < stocks.length; index += 200) {
    const chunk = stocks.slice(index, index + 200);
    const placeholders = chunk.map(() => "(?, ?, ?, ?, 1, ?)").join(",");
    const params = chunk.flatMap((stock) => [
      stock.symbol,
      stock.code,
      stock.name,
      stock.market,
      now,
    ]);
    await executeSql(
      `INSERT INTO stocks (symbol, code, name, market, is_active, updated_at)
       VALUES ${placeholders}
       ON DUPLICATE KEY UPDATE name = VALUES(name), market = VALUES(market), is_active = 1, updated_at = VALUES(updated_at)`,
      params,
    );
  }
}

export async function upsertMysqlKlines(symbol: string, bars: KlineBar[]) {
  if (bars.length === 0) return;
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  for (let index = 0; index < bars.length; index += 200) {
    const chunk = bars.slice(index, index + 200);
    const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qfq', ?)").join(",");
    const params = chunk.flatMap((bar) => [
      symbol,
      bar.time,
      bar.open,
      bar.high,
      bar.low,
      bar.close,
      bar.preClose,
      bar.change,
      bar.pctChg,
      bar.volume,
      bar.amount,
      bar.turnoverRate,
      bar.turnoverRateF,
      bar.volumeRatio,
      now,
    ]);
    await executeSql(
      `INSERT INTO daily_kline (
          symbol, trade_date, open, high, low, close, pre_close, change_amount, pct_chg,
          volume, amount, turnover_rate, turnover_rate_f, volume_ratio, adjust, updated_at
        ) VALUES ${placeholders}
        ON DUPLICATE KEY UPDATE
          open = VALUES(open), high = VALUES(high), low = VALUES(low), close = VALUES(close),
          pre_close = VALUES(pre_close), change_amount = VALUES(change_amount), pct_chg = VALUES(pct_chg),
          volume = VALUES(volume), amount = VALUES(amount), turnover_rate = VALUES(turnover_rate),
          turnover_rate_f = VALUES(turnover_rate_f), volume_ratio = VALUES(volume_ratio),
          updated_at = VALUES(updated_at)`,
      params,
    );
  }
  await mysqlRefreshCoverage(symbol);
}

export type MysqlKlineStats = {
  count: number;
  minDate: string | null;
  maxDate: string | null;
};

function asDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return String(value).slice(0, 10);
}

export async function mysqlKlineStats(symbol: string): Promise<MysqlKlineStats> {
  const rows = await queryRows<
    RowDataPacket & { cnt: number; min_date: string | null; max_date: string | null }
  >(
    "SELECT COUNT(*) AS cnt, MIN(trade_date) AS min_date, MAX(trade_date) AS max_date FROM daily_kline WHERE symbol = ?",
    [symbol],
  );
  return {
    count: Number(rows[0]?.cnt ?? 0),
    minDate: asDate(rows[0]?.min_date),
    maxDate: asDate(rows[0]?.max_date),
  };
}

export async function mysqlAllKlineStats(): Promise<Map<string, MysqlKlineStats>> {
  const rows = await queryRows<
    RowDataPacket & {
      symbol: string;
      cnt: number;
      min_date: string | null;
      max_date: string | null;
    }
  >(
    `SELECT symbol, COUNT(*) AS cnt, MIN(trade_date) AS min_date, MAX(trade_date) AS max_date
     FROM daily_kline
     GROUP BY symbol`,
  );
  const stats = new Map<string, MysqlKlineStats>();
  for (const row of rows) {
    stats.set(row.symbol, {
      count: Number(row.cnt ?? 0),
      minDate: asDate(row.min_date),
      maxDate: asDate(row.max_date),
    });
  }
  return stats;
}

export async function mysqlReadCoverage(): Promise<Map<string, MysqlKlineStats>> {
  const rows = await queryRows<
    RowDataPacket & {
      symbol: string;
      bar_count: number;
      min_date: string | null;
      max_date: string | null;
    }
  >("SELECT symbol, bar_count, min_date, max_date FROM kline_coverage");
  const stats = new Map<string, MysqlKlineStats>();
  for (const row of rows) {
    stats.set(row.symbol, {
      count: Number(row.bar_count ?? 0),
      minDate: asDate(row.min_date),
      maxDate: asDate(row.max_date),
    });
  }
  return stats;
}

export async function mysqlRefreshCoverage(symbol: string): Promise<MysqlKlineStats> {
  const stats = await mysqlKlineStats(symbol);
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  await executeSql(
    `INSERT INTO kline_coverage (symbol, bar_count, min_date, max_date, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       bar_count = VALUES(bar_count), min_date = VALUES(min_date),
       max_date = VALUES(max_date), updated_at = VALUES(updated_at)`,
    [symbol, stats.count, stats.minDate, stats.maxDate, now],
  );
  return stats;
}

export async function mysqlRebuildCoverage(): Promise<Map<string, MysqlKlineStats>> {
  const stats = await mysqlAllKlineStats();
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  await executeSql("DELETE FROM kline_coverage");
  const entries = [...stats.entries()];
  for (let index = 0; index < entries.length; index += 200) {
    const chunk = entries.slice(index, index + 200);
    const placeholders = chunk.map(() => "(?, ?, ?, ?, ?)").join(",");
    const params = chunk.flatMap(([symbol, row]) => [
      symbol,
      row.count,
      row.minDate,
      row.maxDate,
      now,
    ]);
    await executeSql(
      `INSERT INTO kline_coverage (symbol, bar_count, min_date, max_date, updated_at)
       VALUES ${placeholders}`,
      params,
    );
  }
  return stats;
}

export async function mysqlCoverageReady(expectedSymbols: number): Promise<boolean> {
  try {
    const rows = await queryRows<RowDataPacket & { total: number }>(
      "SELECT COUNT(*) AS total FROM kline_coverage",
    );
    const total = Number(rows[0]?.total ?? 0);
    if (total === 0) return false;
    if (expectedSymbols <= 0) return total > 0;
    return total >= Math.floor(expectedSymbols * 0.9);
  } catch {
    return false;
  }
}

export async function mysqlCloses(symbol: string, dates: string[]): Promise<Map<string, number>> {
  const closes = new Map<string, number>();
  if (dates.length === 0) return closes;
  const placeholders = dates.map(() => "?").join(",");
  const rows = await queryRows<RowDataPacket & { trade_date: string; close: string | number | null }>(
    `SELECT trade_date, close FROM daily_kline WHERE symbol = ? AND trade_date IN (${placeholders})`,
    [symbol, ...dates],
  );
  for (const row of rows) {
    const close = toNumber(row.close);
    const date = asDate(row.trade_date);
    if (date && close != null) closes.set(date, close);
  }
  return closes;
}

export async function mysqlLatestDate(): Promise<string | null> {
  try {
    const rows = await queryRows<RowDataPacket & { max_date: string | null }>(
      "SELECT MAX(trade_date) AS max_date FROM daily_kline",
    );
    return asDate(rows[0]?.max_date);
  } catch {
    return null;
  }
}

export async function mysqlHasStaleData(latestSession: string): Promise<boolean> {
  try {
    const stockRows = await queryRows<RowDataPacket & { total: number }>(
      "SELECT COUNT(*) AS total FROM stocks WHERE is_active = 1",
    );
    const coveredRows = await queryRows<RowDataPacket & { covered: number }>(
      "SELECT COUNT(*) AS covered FROM daily_kline WHERE trade_date = ?",
      [latestSession],
    );
    const total = Number(stockRows[0]?.total ?? 0);
    const covered = Number(coveredRows[0]?.covered ?? 0);
    if (total === 0) return false;
    return covered < total;
  } catch {
    return true;
  }
}

type StockRow = RowDataPacket & {
  symbol: string;
  code: string;
  name: string;
  market: MarketCode;
};

export async function mysqlStock(symbol: string): Promise<Stock | null> {
  const rows = await queryRows<StockRow>(
    "SELECT symbol, code, name, market FROM stocks WHERE symbol = ? LIMIT 1",
    [symbol],
  );
  return rows[0] ?? null;
}

export async function mysqlListStocks(): Promise<StockListItem[]> {
  const rows = await queryRows<StockRow>(
    "SELECT symbol, code, name, market FROM stocks WHERE is_active = 1 ORDER BY symbol",
  );
  return rows.map((row) => ({
    symbol: row.symbol,
    code: row.code,
    name: row.name,
    market: row.market,
    close: null,
    pctChg: null,
    tradeDate: null,
  }));
}

export async function mysqlKlines(symbol: string): Promise<KlineBar[]> {
  const rows = await queryRows<
    RowDataPacket & {
      trade_date: string;
      open: string | number | null;
      high: string | number | null;
      low: string | number | null;
      close: string | number | null;
      pre_close: string | number | null;
      change_amount: string | number | null;
      pct_chg: string | number | null;
      volume: string | number | null;
      amount: string | number | null;
      turnover_rate: string | number | null;
      turnover_rate_f: string | number | null;
      volume_ratio: string | number | null;
    }
  >(
    `SELECT trade_date, open, high, low, close, pre_close, change_amount, pct_chg,
            volume, amount, turnover_rate, turnover_rate_f, volume_ratio
     FROM daily_kline WHERE symbol = ? ORDER BY trade_date ASC`,
    [symbol],
  );
  return rows.flatMap((row) => {
    const open = toNumber(row.open);
    const high = toNumber(row.high);
    const low = toNumber(row.low);
    const close = toNumber(row.close);
    if (open == null || high == null || low == null || close == null) return [];
    return [
      {
        time: String(row.trade_date).slice(0, 10),
        open,
        high,
        low,
        close,
        preClose: toNumber(row.pre_close),
        change: toNumber(row.change_amount),
        pctChg: toNumber(row.pct_chg),
        volume: toNumber(row.volume),
        amount: toNumber(row.amount),
        turnoverRate: toNumber(row.turnover_rate),
        turnoverRateF: toNumber(row.turnover_rate_f),
        volumeRatio: toNumber(row.volume_ratio),
      } satisfies KlineBar,
    ];
  });
}

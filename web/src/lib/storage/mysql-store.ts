import "server-only";

import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import {
  executeConn,
  executeSql,
  pingMysql,
  queryConn,
  queryRows,
  withMysqlConfig,
  withMysqlTransaction,
} from "@/lib/db";
import { toNumber } from "@/lib/market/format";
import type { MysqlSettings } from "@/lib/storage/types";
import type { AuctionTick, KlineBar, MarketCode, Stock, StockListItem } from "@/types/market";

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
  `CREATE TABLE IF NOT EXISTS auction_tick (
      symbol VARCHAR(16) NOT NULL,
      trade_date DATE NOT NULL,
      tick_time DATETIME NOT NULL,
      price DECIMAL(16, 4) NOT NULL,
      match_volume DECIMAL(20, 4) NULL,
      unmatched_volume DECIMAL(20, 4) NULL,
      unmatched_side VARCHAR(8) NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (symbol, trade_date, tick_time)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS auction_coverage (
      symbol VARCHAR(16) NOT NULL,
      trade_date DATE NOT NULL,
      tick_count INT NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (symbol, trade_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

async function ensureKlineDateIndex() {
  const rows = await queryRows<RowDataPacket & { total: number }>(
    `SELECT COUNT(*) AS total
     FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'daily_kline'
       AND index_name = 'idx_kline_trade_date'`,
  );
  if (Number(rows[0]?.total ?? 0) === 0) {
    await executeSql("CREATE INDEX idx_kline_trade_date ON daily_kline (trade_date)");
  }
}

export async function initMysql(config: MysqlSettings) {
  await pingMysql(config);
  await withMysqlConfig(config, async () => {
    for (const sql of SCHEMA_SQL) await executeSql(sql);
    await ensureKlineDateIndex();
  });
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
  await withMysqlTransaction(async (conn) => {
    await executeConn(conn, "UPDATE stocks SET is_active = 0");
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
      await executeConn(
        conn,
        `INSERT INTO stocks (symbol, code, name, market, is_active, updated_at)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE name = VALUES(name), market = VALUES(market), is_active = 1, updated_at = VALUES(updated_at)`,
        params,
      );
    }
    const rows = await queryConn<RowDataPacket & { total: number }>(
      conn,
      "SELECT COUNT(*) AS total FROM stocks WHERE is_active = 1",
    );
    if (Number(rows[0]?.total ?? 0) !== stocks.length) {
      throw new Error("股票列表写入数量与下载结果不一致");
    }
  });
}

export async function upsertMysqlStock(stock: Stock): Promise<void> {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  await executeSql(
    `INSERT INTO stocks (symbol, code, name, market, is_active, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON DUPLICATE KEY UPDATE
       code = VALUES(code), name = VALUES(name), market = VALUES(market),
       is_active = 1, updated_at = VALUES(updated_at)`,
    [stock.symbol, stock.code, stock.name, stock.market, now],
  );
}

async function mysqlKlineStatsOn(
  conn: PoolConnection | null,
  symbol: string,
): Promise<MysqlKlineStats> {
  const sql =
    "SELECT COUNT(*) AS cnt, MIN(trade_date) AS min_date, MAX(trade_date) AS max_date FROM daily_kline WHERE symbol = ?";
  const rows = conn
    ? await queryConn<
        RowDataPacket & { cnt: number; min_date: string | null; max_date: string | null }
      >(conn, sql, [symbol])
    : await queryRows<
        RowDataPacket & { cnt: number; min_date: string | null; max_date: string | null }
      >(sql, [symbol]);
  return {
    count: Number(rows[0]?.cnt ?? 0),
    minDate: asDate(rows[0]?.min_date),
    maxDate: asDate(rows[0]?.max_date),
  };
}

async function mysqlWriteCoverage(
  conn: PoolConnection | null,
  symbol: string,
  stats: MysqlKlineStats,
) {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  const sql = `INSERT INTO kline_coverage (symbol, bar_count, min_date, max_date, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       bar_count = VALUES(bar_count), min_date = VALUES(min_date),
       max_date = VALUES(max_date), updated_at = VALUES(updated_at)`;
  const params = [symbol, stats.count, stats.minDate, stats.maxDate, now];
  if (conn) await executeConn(conn, sql, params);
  else await executeSql(sql, params);
}

export async function upsertMysqlKlines(symbol: string, bars: KlineBar[]): Promise<MysqlKlineStats> {
  if (bars.length === 0) return mysqlKlineStats(symbol);
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  return withMysqlTransaction(async (conn) => {
    for (let index = 0; index < bars.length; index += 800) {
      const chunk = bars.slice(index, index + 800);
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qfq', ?)")
        .join(",");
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
      await executeConn(
        conn,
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
    const stats = await mysqlKlineStatsOn(conn, symbol);
    await mysqlWriteCoverage(conn, symbol, stats);
    return stats;
  });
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
  return mysqlKlineStatsOn(null, symbol);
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
  await mysqlWriteCoverage(null, symbol, stats);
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
    const total = Number(stockRows[0]?.total ?? 0);
    if (total === 0) return false;

    const coverageRows = await queryRows<RowDataPacket & { total: number }>(
      "SELECT COUNT(*) AS total FROM kline_coverage",
    );
    if (Number(coverageRows[0]?.total ?? 0) > 0) {
      const behindRows = await queryRows<RowDataPacket & { behind: number }>(
      `SELECT COUNT(*) AS behind
         FROM stocks s
         LEFT JOIN kline_coverage c ON c.symbol = s.symbol
         WHERE s.is_active = 1
           AND (c.symbol IS NULL OR c.max_date IS NULL OR c.max_date < ?)`,
        [latestSession],
      );
      const behind = Number(behindRows[0]?.behind ?? 0);
      // A handful of suspended or newly listed stocks legitimately trail the
      // market-wide session date. Only treat broad staleness as a sync need.
      return behind > Math.max(1, Math.floor(total * 0.02));
    }

    const coveredRows = await queryRows<RowDataPacket & { covered: number }>(
      "SELECT COUNT(*) AS covered FROM daily_kline WHERE trade_date = ?",
      [latestSession],
    );
    return Number(coveredRows[0]?.covered ?? 0) < total;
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

function asDateTime(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const pad = (num: number) => String(num).padStart(2, "0");
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }
  const text = String(value).replace("T", " ").slice(0, 19);
  return text.length >= 19 ? text : null;
}

export async function mysqlAuctionCoverage(date: string): Promise<Set<string>> {
  try {
    const rows = await queryRows<RowDataPacket & { symbol: string }>(
      "SELECT symbol FROM auction_coverage WHERE trade_date = ?",
      [date],
    );
    return new Set(rows.map((row) => row.symbol));
  } catch {
    return new Set();
  }
}

export async function mysqlAuctionReady(symbol: string, date: string): Promise<boolean> {
  try {
    const rows = await queryRows<RowDataPacket & { tick_count: number }>(
      "SELECT tick_count FROM auction_coverage WHERE symbol = ? AND trade_date = ? LIMIT 1",
      [symbol, date],
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function mysqlReadAuction(symbol: string, date: string): Promise<AuctionTick[]> {
  const rows = await queryRows<
    RowDataPacket & {
      tick_time: string | Date;
      price: string | number;
      match_volume: string | number | null;
      unmatched_volume: string | number | null;
      unmatched_side: string | null;
    }
  >(
    `SELECT DATE_FORMAT(tick_time, '%Y-%m-%d %H:%i:%s') AS tick_time,
            price, match_volume, unmatched_volume, unmatched_side
     FROM auction_tick
     WHERE symbol = ? AND trade_date = ?
     ORDER BY tick_time ASC`,
    [symbol, date],
  );
  return rows.flatMap((row) => {
    const time = asDateTime(row.tick_time);
    const price = toNumber(row.price);
    if (!time || price == null) return [];
    const side = row.unmatched_side === "buy" || row.unmatched_side === "sell" ? row.unmatched_side : null;
    return [
      {
        time,
        price,
        matchVolume: toNumber(row.match_volume),
        unmatchedVolume: toNumber(row.unmatched_volume),
        unmatchedSide: side,
      } satisfies AuctionTick,
    ];
  });
}

export async function upsertMysqlAuction(
  symbol: string,
  date: string,
  ticks: AuctionTick[],
): Promise<number> {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  await withMysqlTransaction(async (conn) => {
    await executeConn(conn, "DELETE FROM auction_tick WHERE symbol = ? AND trade_date = ?", [
      symbol,
      date,
    ]);
    for (let index = 0; index < ticks.length; index += 200) {
      const chunk = ticks.slice(index, index + 200);
      const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(",");
      const params = chunk.flatMap((tick) => [
        symbol,
        date,
        tick.time,
        tick.price,
        tick.matchVolume,
        tick.unmatchedVolume,
        tick.unmatchedSide,
        now,
      ]);
      await executeConn(
        conn,
        `INSERT INTO auction_tick (
            symbol, trade_date, tick_time, price, match_volume, unmatched_volume, unmatched_side, updated_at
          ) VALUES ${placeholders}`,
        params,
      );
    }
    await executeConn(
      conn,
      `INSERT INTO auction_coverage (symbol, trade_date, tick_count, updated_at)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE tick_count = VALUES(tick_count), updated_at = VALUES(updated_at)`,
      [symbol, date, ticks.length, now],
    );
  });
  const rows = await queryRows<RowDataPacket & { total: number }>(
    "SELECT COUNT(*) AS total FROM auction_tick WHERE symbol = ? AND trade_date = ?",
    [symbol, date],
  );
  const saved = Number(rows[0]?.total ?? 0);
  if (saved !== ticks.length) {
    throw new Error(`${symbol} 集合竞价写入数量与下载结果不一致`);
  }
  return saved;
}

export async function pruneMysqlAuction(keepFrom: string): Promise<void> {
  try {
    await executeSql("DELETE FROM auction_tick WHERE trade_date < ?", [keepFrom]);
    await executeSql("DELETE FROM auction_coverage WHERE trade_date < ?", [keepFrom]);
  } catch {
    // Tables are created on the first auction sync.
  }
}

import "server-only";

import { cacheLife } from "next/cache";
import type { RowDataPacket } from "mysql2";

import { queryRows } from "@/lib/db";
import { toNumber } from "@/lib/market/format";
import type {
  KlineBar,
  MarketCode,
  QuoteSnapshot,
  Stock,
  StockListItem,
  StockListPage,
} from "@/types/market";

type StockRow = RowDataPacket & {
  symbol: string;
  code: string;
  name: string;
  market: MarketCode;
};

type KlineRow = RowDataPacket & {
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
};

const FEATURED_SYMBOLS = [
  "sh600519",
  "sh601318",
  "sh600036",
  "sz000001",
  "sz300750",
  "sz300335",
  "bj920000",
];

function mapStock(row: StockRow): Stock {
  return {
    symbol: row.symbol,
    code: row.code,
    name: row.name,
    market: row.market,
  };
}

function mapBar(row: KlineRow): KlineBar | null {
  const open = toNumber(row.open);
  const high = toNumber(row.high);
  const low = toNumber(row.low);
  const close = toNumber(row.close);
  if (open === null || high === null || low === null || close === null) {
    return null;
  }
  return {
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
  };
}

export async function searchStocks(keyword: string, limit = 20): Promise<Stock[]> {
  const q = keyword.trim();
  if (!q) {
    return listFeaturedStocks();
  }

  const like = `%${q}%`;
  const rows = await queryRows<StockRow>(
    `
      SELECT s.symbol, s.code, s.name, s.market
      FROM stocks s
      WHERE s.is_active = 1
        AND EXISTS (
          SELECT 1 FROM daily_kline k WHERE k.symbol = s.symbol LIMIT 1
        )
        AND (s.code LIKE ? OR s.name LIKE ? OR s.symbol LIKE ?)
      ORDER BY
        CASE
          WHEN s.code = ? THEN 0
          WHEN s.symbol = ? THEN 1
          WHEN s.name = ? THEN 2
          ELSE 3
        END,
        s.symbol
      LIMIT ?
    `,
    [like, like, like, q, q.toLowerCase(), q, limit],
  );
  return rows.map(mapStock);
}

export async function listFeaturedQuotes(): Promise<StockListItem[]> {
  const stocks = await listFeaturedStocks();
  const latestBySymbol = await loadLatestQuotes(stocks.map((stock) => stock.symbol));
  return stocks.map((stock) => {
    const latest = latestBySymbol.get(stock.symbol);
    return {
      ...stock,
      close: latest?.close ?? null,
      pctChg: latest?.pctChg ?? null,
      tradeDate: latest?.tradeDate ?? null,
    };
  });
}

export async function listFeaturedStocks(): Promise<Stock[]> {
  const placeholders = FEATURED_SYMBOLS.map(() => "?").join(",");
  const rows = await queryRows<StockRow>(
    `
      SELECT s.symbol, s.code, s.name, s.market
      FROM stocks s
      WHERE s.symbol IN (${placeholders})
        AND EXISTS (
          SELECT 1 FROM daily_kline k WHERE k.symbol = s.symbol LIMIT 1
        )
      ORDER BY FIELD(s.symbol, ${placeholders})
    `,
    [...FEATURED_SYMBOLS, ...FEATURED_SYMBOLS],
  );
  if (rows.length > 0) return rows.map(mapStock);

  const fallback = await queryRows<StockRow>(
    `
      SELECT s.symbol, s.code, s.name, s.market
      FROM stocks s
      WHERE EXISTS (
        SELECT 1 FROM daily_kline k WHERE k.symbol = s.symbol LIMIT 1
      )
      ORDER BY s.symbol
      LIMIT 12
    `,
  );
  return fallback.map(mapStock);
}

export async function getStock(symbol: string): Promise<Stock | null> {
  const rows = await queryRows<StockRow>(
    `
      SELECT symbol, code, name, market
      FROM stocks
      WHERE symbol = ?
      LIMIT 1
    `,
    [symbol],
  );
  return rows[0] ? mapStock(rows[0]) : null;
}

export async function getDefaultSymbol(): Promise<string> {
  "use cache";
  cacheLife("minutes");
  const featured = await listFeaturedStocks();
  return featured[0]?.symbol ?? "sh600519";
}

export async function listStocksPage(options: {
  page?: number;
  pageSize?: number;
  q?: string;
}): Promise<StockListPage> {
  const pageSize = Math.min(100, Math.max(10, options.pageSize ?? 50));
  const q = (options.q ?? "").trim();
  const like = `%${q}%`;
  const where = q
    ? `
      s.is_active = 1
      AND EXISTS (SELECT 1 FROM daily_kline k WHERE k.symbol = s.symbol LIMIT 1)
      AND (s.code LIKE ? OR s.name LIKE ? OR s.symbol LIKE ?)
    `
    : `
      s.is_active = 1
      AND EXISTS (SELECT 1 FROM daily_kline k WHERE k.symbol = s.symbol LIMIT 1)
    `;
  const filterParams = q ? [like, like, like] : [];

  const countRows = await queryRows<RowDataPacket & { total: number }>(
    `SELECT COUNT(*) AS total FROM stocks s WHERE ${where}`,
    filterParams,
  );
  const total = Number(countRows[0]?.total ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, options.page ?? 1));
  const offset = (page - 1) * pageSize;

  const stockRows = await queryRows<StockRow>(
    `
      SELECT s.symbol, s.code, s.name, s.market
      FROM stocks s
      WHERE ${where}
      ORDER BY s.symbol
      LIMIT ? OFFSET ?
    `,
    [...filterParams, pageSize, offset],
  );

  const latestBySymbol = await loadLatestQuotes(stockRows.map((row) => row.symbol));
  const items: StockListItem[] = stockRows.map((row) => {
    const latest = latestBySymbol.get(row.symbol);
    return {
      ...mapStock(row),
      close: latest?.close ?? null,
      pctChg: latest?.pctChg ?? null,
      tradeDate: latest?.tradeDate ?? null,
    };
  });

  return { items, total, page, pageSize, q };
}

async function loadLatestQuotes(symbols: string[]) {
  const latest = new Map<
    string,
    { close: number | null; pctChg: number | null; tradeDate: string | null }
  >();
  if (symbols.length === 0) return latest;

  const placeholders = symbols.map(() => "?").join(",");
  const rows = await queryRows<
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
    symbols,
  );

  for (const row of rows) {
    latest.set(row.symbol, {
      close: toNumber(row.close),
      pctChg: toNumber(row.pct_chg),
      tradeDate: String(row.trade_date).slice(0, 10),
    });
  }
  return latest;
}

export async function getQuoteSnapshot(symbol: string): Promise<QuoteSnapshot | null> {
  const stock = await getStock(symbol);
  if (!stock) return null;

  const rows = await queryRows<KlineRow>(
    `
      SELECT
        trade_date, open, high, low, close, pre_close, change_amount, pct_chg,
        volume, amount, turnover_rate, turnover_rate_f, volume_ratio
      FROM daily_kline
      WHERE symbol = ?
      ORDER BY trade_date ASC
    `,
    [symbol],
  );

  const bars = rows.map(mapBar).filter((bar): bar is KlineBar => bar !== null);
  return {
    stock,
    bars,
    latest: bars.at(-1) ?? null,
  };
}

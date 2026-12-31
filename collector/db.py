from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime
from typing import Any, Iterable, Iterator

import pymysql
from pymysql.cursors import DictCursor

from collector.config import Settings


SCHEMA_SQL = [
    """
    CREATE TABLE IF NOT EXISTS stocks (
        symbol VARCHAR(16) NOT NULL COMMENT '带市场前缀代码，如 sz300335',
        code CHAR(6) NOT NULL COMMENT '六位股票代码',
        name VARCHAR(64) NOT NULL COMMENT '股票简称',
        market CHAR(2) NOT NULL COMMENT 'sh/sz/bj',
        is_active TINYINT NOT NULL DEFAULT 1 COMMENT '是否仍在最新股票列表中',
        updated_at DATETIME NOT NULL COMMENT '列表更新时间',
        PRIMARY KEY (symbol),
        KEY idx_stocks_code (code),
        KEY idx_stocks_market (market)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A股股票列表'
    """,
    """
    CREATE TABLE IF NOT EXISTS daily_kline (
        symbol VARCHAR(16) NOT NULL COMMENT '带市场前缀代码，如 sz300335',
        trade_date DATE NOT NULL COMMENT '交易日期',
        open DECIMAL(16, 4) NULL COMMENT '开盘价，前复权',
        high DECIMAL(16, 4) NULL COMMENT '最高价，前复权',
        low DECIMAL(16, 4) NULL COMMENT '最低价，前复权',
        close DECIMAL(16, 4) NULL COMMENT '收盘价，前复权',
        pre_close DECIMAL(16, 4) NULL COMMENT '昨收价，前复权',
        change_amount DECIMAL(16, 4) NULL COMMENT '涨跌额',
        pct_chg DECIMAL(12, 4) NULL COMMENT '涨跌幅，单位%',
        volume DECIMAL(20, 4) NULL COMMENT '成交量，单位手',
        amount DECIMAL(20, 4) NULL COMMENT '成交额，单位元',
        turnover_rate DECIMAL(12, 4) NULL COMMENT '换手率，单位%',
        turnover_rate_f DECIMAL(12, 4) NULL COMMENT '自由流通换手率，单位%',
        volume_ratio DECIMAL(12, 4) NULL COMMENT '量比',
        adjust VARCHAR(8) NOT NULL DEFAULT 'qfq' COMMENT '复权方式',
        updated_at DATETIME NOT NULL COMMENT '写入时间',
        PRIMARY KEY (symbol, trade_date),
        KEY idx_kline_date (trade_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='A股日K线，前复权'
    """,
    """
    CREATE TABLE IF NOT EXISTS watchlist (
        symbol VARCHAR(16) NOT NULL COMMENT '带市场前缀代码，如 sz300335',
        added_at DATETIME NOT NULL COMMENT '加入自选时间',
        PRIMARY KEY (symbol),
        KEY idx_watchlist_added (added_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='本地自选股'
    """,
    """
    CREATE TABLE IF NOT EXISTS sync_job (
        id BIGINT NOT NULL AUTO_INCREMENT,
        started_at DATETIME NOT NULL,
        finished_at DATETIME NULL,
        status VARCHAR(16) NOT NULL,
        stock_total INT NOT NULL DEFAULT 0,
        stock_done INT NOT NULL DEFAULT 0,
        stock_failed INT NOT NULL DEFAULT 0,
        bars_inserted INT NOT NULL DEFAULT 0,
        bars_updated INT NOT NULL DEFAULT 0,
        bars_skipped INT NOT NULL DEFAULT 0,
        message VARCHAR(255) NULL,
        PRIMARY KEY (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='采集任务记录'
    """,
]


class Database:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def connect(self, with_database: bool = True) -> pymysql.connections.Connection:
        kwargs: dict[str, Any] = {
            "host": self.settings.mysql_host,
            "port": self.settings.mysql_port,
            "user": self.settings.mysql_user,
            "password": self.settings.mysql_password,
            "charset": "utf8mb4",
            "autocommit": False,
            "cursorclass": DictCursor,
        }
        if with_database:
            kwargs["database"] = self.settings.mysql_database
        return pymysql.connect(**kwargs)

    @contextmanager
    def cursor(self) -> Iterator[DictCursor]:
        conn = self.connect(True)
        try:
            with conn.cursor() as cur:
                yield cur
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_schema(self) -> None:
        conn = self.connect(False)
        try:
            with conn.cursor() as cur:
                cur.execute(
                    f"CREATE DATABASE IF NOT EXISTS `{self.settings.mysql_database}` "
                    "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
            conn.commit()
        finally:
            conn.close()

        with self.cursor() as cur:
            for sql in SCHEMA_SQL:
                cur.execute(sql)

    def upsert_stocks(self, rows: Iterable[dict[str, Any]]) -> int:
        payload = list(rows)
        if not payload:
            return 0
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        sql = """
            INSERT INTO stocks (symbol, code, name, market, is_active, updated_at)
            VALUES (%s, %s, %s, %s, 1, %s)
            ON DUPLICATE KEY UPDATE
                name = VALUES(name),
                market = VALUES(market),
                is_active = 1,
                updated_at = VALUES(updated_at)
        """
        values = [
            (row["symbol"], row["code"], row["name"], row["market"], now)
            for row in payload
        ]
        with self.cursor() as cur:
            cur.execute("UPDATE stocks SET is_active = 0")
            cur.executemany(sql, values)
        return len(values)

    def list_active_symbols(self, limit: int | None = None) -> list[str]:
        sql = "SELECT symbol FROM stocks WHERE is_active = 1 ORDER BY symbol"
        if limit:
            sql += f" LIMIT {int(limit)}"
        with self.cursor() as cur:
            cur.execute(sql)
            return [row["symbol"] for row in cur.fetchall()]

    def kline_stats(self, symbol: str) -> dict[str, Any]:
        sql = """
            SELECT COUNT(*) AS cnt, MIN(trade_date) AS min_date, MAX(trade_date) AS max_date
            FROM daily_kline
            WHERE symbol = %s
        """
        with self.cursor() as cur:
            cur.execute(sql, (symbol,))
            row = cur.fetchone() or {}
        return {
            "count": int(row.get("cnt") or 0),
            "min_date": row.get("min_date"),
            "max_date": row.get("max_date"),
        }

    def existing_closes(self, symbol: str, dates: list[date]) -> dict[date, float]:
        if not dates:
            return {}
        placeholders = ",".join(["%s"] * len(dates))
        sql = (
            f"SELECT trade_date, close FROM daily_kline "
            f"WHERE symbol = %s AND trade_date IN ({placeholders})"
        )
        with self.cursor() as cur:
            cur.execute(sql, [symbol, *dates])
            result = {}
            for row in cur.fetchall():
                if row["close"] is not None:
                    result[row["trade_date"]] = float(row["close"])
            return result

    def replace_symbol_klines(self, symbol: str, rows: list[dict[str, Any]]) -> tuple[int, int, int]:
        with self.cursor() as cur:
            cur.execute("DELETE FROM daily_kline WHERE symbol = %s", (symbol,))
        inserted, updated, skipped = self.save_klines(symbol, rows, refresh_dates=set())
        return inserted, updated, skipped

    def save_klines(
        self,
        symbol: str,
        rows: list[dict[str, Any]],
        refresh_dates: set[date],
    ) -> tuple[int, int, int]:
        if not rows:
            return 0, 0, 0

        dates = [row["trade_date"] for row in rows]
        existing = self.existing_closes(symbol, dates)
        to_insert: list[dict[str, Any]] = []
        to_update: list[dict[str, Any]] = []
        skipped = 0
        for row in rows:
            trade_date = row["trade_date"]
            if trade_date not in existing:
                to_insert.append(row)
            elif trade_date in refresh_dates:
                to_update.append(row)
            else:
                skipped += 1

        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        insert_sql = """
            INSERT INTO daily_kline (
                symbol, trade_date, open, high, low, close, pre_close, change_amount,
                pct_chg, volume, amount, turnover_rate, turnover_rate_f, volume_ratio,
                adjust, updated_at
            ) VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s,
                %s, %s
            )
        """
        update_sql = """
            UPDATE daily_kline SET
                open=%s, high=%s, low=%s, close=%s, pre_close=%s, change_amount=%s,
                pct_chg=%s, volume=%s, amount=%s, turnover_rate=%s, turnover_rate_f=%s,
                volume_ratio=%s, adjust=%s, updated_at=%s
            WHERE symbol=%s AND trade_date=%s
        """

        def insert_values(row: dict[str, Any]) -> tuple[Any, ...]:
            return (
                symbol,
                row["trade_date"],
                row["open"],
                row["high"],
                row["low"],
                row["close"],
                row["pre_close"],
                row["change_amount"],
                row["pct_chg"],
                row["volume"],
                row["amount"],
                row["turnover_rate"],
                row["turnover_rate_f"],
                row["volume_ratio"],
                row["adjust"],
                now,
            )

        def update_values(row: dict[str, Any]) -> tuple[Any, ...]:
            return (
                row["open"],
                row["high"],
                row["low"],
                row["close"],
                row["pre_close"],
                row["change_amount"],
                row["pct_chg"],
                row["volume"],
                row["amount"],
                row["turnover_rate"],
                row["turnover_rate_f"],
                row["volume_ratio"],
                row["adjust"],
                now,
                symbol,
                row["trade_date"],
            )

        with self.cursor() as cur:
            if to_insert:
                cur.executemany(insert_sql, [insert_values(row) for row in to_insert])
            if to_update:
                cur.executemany(update_sql, [update_values(row) for row in to_update])
        return len(to_insert), len(to_update), skipped

    def start_job(self, stock_total: int) -> int:
        with self.cursor() as cur:
            cur.execute(
                """
                INSERT INTO sync_job (started_at, status, stock_total)
                VALUES (%s, 'running', %s)
                """,
                (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), stock_total),
            )
            return int(cur.lastrowid)

    def finish_job(
        self,
        job_id: int,
        *,
        status: str,
        stock_done: int,
        stock_failed: int,
        bars_inserted: int,
        bars_updated: int,
        bars_skipped: int,
        message: str = "",
    ) -> None:
        with self.cursor() as cur:
            cur.execute(
                """
                UPDATE sync_job SET
                    finished_at=%s, status=%s, stock_done=%s, stock_failed=%s,
                    bars_inserted=%s, bars_updated=%s, bars_skipped=%s, message=%s
                WHERE id=%s
                """,
                (
                    datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    status,
                    stock_done,
                    stock_failed,
                    bars_inserted,
                    bars_updated,
                    bars_skipped,
                    message[:255],
                    job_id,
                ),
            )

    def summary(self) -> dict[str, Any]:
        with self.cursor() as cur:
            cur.execute("SELECT COUNT(*) AS cnt FROM stocks WHERE is_active=1")
            stocks = int((cur.fetchone() or {}).get("cnt") or 0)
            cur.execute("SELECT COUNT(*) AS cnt FROM daily_kline")
            bars = int((cur.fetchone() or {}).get("cnt") or 0)
            cur.execute("SELECT COUNT(DISTINCT symbol) AS cnt FROM daily_kline")
            covered = int((cur.fetchone() or {}).get("cnt") or 0)
            cur.execute("SELECT MAX(trade_date) AS max_date FROM daily_kline")
            max_date = (cur.fetchone() or {}).get("max_date")
        return {
            "stocks": stocks,
            "covered": covered,
            "bars": bars,
            "max_date": max_date,
        }

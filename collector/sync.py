from __future__ import annotations

import argparse
import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from collector.config import load_settings
from collector.db import Database
from collector.http_client import RateLimiter, build_session, force_ipv4
from collector.kline import fetch_klines
from collector.stock_list import fetch_all_stocks


def setup_logging(log_dir) -> logging.Logger:
    logger = logging.getLogger("collector")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    formatter = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")
    stream = logging.StreamHandler()
    stream.setFormatter(formatter)
    file_handler = logging.FileHandler(
        log_dir / f"sync_{datetime.now().strftime('%Y%m%d')}.log",
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    logger.addHandler(stream)
    logger.addHandler(file_handler)
    return logger


def _as_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return None


def _closes_changed(old: float | None, new: Decimal | None) -> bool:
    if old is None or new is None:
        return False
    return abs(float(new) - old) > 0.011


def sync_one_symbol(
    db: Database,
    session,
    limiter: RateLimiter,
    settings,
    symbol: str,
    logger: logging.Logger,
    force_full: bool = False,
) -> tuple[int, int, int]:
    stats = db.kline_stats(symbol)
    last_date = _as_date(stats["max_date"])
    need_full = force_full or stats["count"] == 0 or last_date is None

    if need_full:
        days = settings.kline_full_days
    else:
        gap = max(0, (date.today() - last_date).days)
        days = min(
            settings.kline_full_days,
            max(settings.refresh_recent_bars + 5, gap + settings.incremental_buffer_days),
        )

    rows = fetch_klines(
        session,
        limiter,
        symbol,
        days=days,
        adjust=settings.kline_adjust,
        timeout=settings.kline_timeout,
    )
    if not rows:
        logger.warning("%s returned empty kline", symbol)
        return 0, 0, 0

    if not need_full:
        overlap_dates = [row["trade_date"] for row in rows if last_date and row["trade_date"] <= last_date]
        existing = db.existing_closes(symbol, overlap_dates[-3:])
        drifted = False
        for row in rows:
            old_close = existing.get(row["trade_date"])
            if _closes_changed(old_close, row["close"]):
                drifted = True
                break
        if drifted:
            logger.info("%s qfq history changed, refetch full series", symbol)
            rows = fetch_klines(
                session,
                limiter,
                symbol,
                days=settings.kline_full_days,
                adjust=settings.kline_adjust,
                timeout=settings.kline_timeout,
            )
            return db.replace_symbol_klines(symbol, rows)

    refresh_dates = {row["trade_date"] for row in rows[-settings.refresh_recent_bars :]}
    return db.save_klines(symbol, rows, refresh_dates=refresh_dates)


def run_sync(limit: int | None = None, force_full: bool = False) -> dict[str, Any]:
    force_ipv4()
    settings = load_settings()
    logger = setup_logging(settings.log_dir)
    db = Database(settings)
    db.init_schema()

    session = build_session()
    limiter = RateLimiter(settings.kline_min_interval)

    logger.info("fetching A-share stock list")
    stocks, source = fetch_all_stocks(session)
    saved = db.upsert_stocks(stocks)
    logger.info("stock list source=%s count=%s", source, saved)
    if saved < 5000:
        raise RuntimeError(f"stock list too small: {saved}")

    symbols = db.list_active_symbols(limit=limit)
    job_id = db.start_job(len(symbols))
    logger.info("start kline sync, symbols=%s force_full=%s", len(symbols), force_full)

    done = 0
    failed = 0
    inserted = 0
    updated = 0
    skipped = 0
    failed_symbols: list[str] = []

    try:
        for index, symbol in enumerate(symbols, start=1):
            try:
                add_n, upd_n, skip_n = sync_one_symbol(
                    db, session, limiter, settings, symbol, logger, force_full=force_full
                )
                inserted += add_n
                updated += upd_n
                skipped += skip_n
                done += 1
            except Exception as exc:  # noqa: BLE001 - keep collecting remaining symbols
                failed += 1
                failed_symbols.append(symbol)
                logger.exception("sync failed %s: %s", symbol, exc)
            if index % 20 == 0 or index == len(symbols):
                logger.info(
                    "progress %s/%s inserted=%s updated=%s skipped=%s failed=%s",
                    index,
                    len(symbols),
                    inserted,
                    updated,
                    skipped,
                    failed,
                )
        status = "success" if failed == 0 else "partial"
        message = "" if not failed_symbols else "failed: " + ",".join(failed_symbols[:20])
        db.finish_job(
            job_id,
            status=status,
            stock_done=done,
            stock_failed=failed,
            bars_inserted=inserted,
            bars_updated=updated,
            bars_skipped=skipped,
            message=message,
        )
    except Exception as exc:
        db.finish_job(
            job_id,
            status="failed",
            stock_done=done,
            stock_failed=failed,
            bars_inserted=inserted,
            bars_updated=updated,
            bars_skipped=skipped,
            message=str(exc),
        )
        raise

    summary = db.summary()
    logger.info(
        "sync finished status=%s stocks=%s covered=%s bars=%s max_date=%s",
        status,
        summary["stocks"],
        summary["covered"],
        summary["bars"],
        summary["max_date"],
    )
    return {
        "status": status,
        "source": source,
        "inserted": inserted,
        "updated": updated,
        "skipped": skipped,
        "failed": failed,
        **summary,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="A-share daily kline collector")
    parser.add_argument("--limit", type=int, default=None, help="only sync first N symbols")
    parser.add_argument("--full", action="store_true", help="force full history download")
    return parser


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    run_sync(limit=args.limit, force_full=args.full)


if __name__ == "__main__":
    main()

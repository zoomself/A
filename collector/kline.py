from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import requests

from collector.http_client import RateLimiter, request_json


KLINE_URL = "https://stock.quicktiny.cn/api/tushare/merged-kline/{symbol}"


def _to_decimal(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def _parse_trade_date(value: Any) -> date | None:
    text = str(value or "").strip()
    if len(text) == 8 and text.isdigit():
        return datetime.strptime(text, "%Y%m%d").date()
    if len(text) >= 10:
        try:
            return datetime.strptime(text[:10], "%Y-%m-%d").date()
        except ValueError:
            return None
    return None


def parse_kline_rows(payload: dict[str, Any], adjust: str) -> list[dict[str, Any]]:
    if not payload or payload.get("success") is False:
        raise RuntimeError(f"kline api failed: {payload}")
    rows = payload.get("data") or []
    parsed: list[dict[str, Any]] = []
    for item in rows:
        trade_date = _parse_trade_date(item.get("date"))
        if not trade_date:
            continue
        parsed.append(
            {
                "trade_date": trade_date,
                "open": _to_decimal(item.get("open")),
                "high": _to_decimal(item.get("high")),
                "low": _to_decimal(item.get("low")),
                "close": _to_decimal(item.get("close")),
                "pre_close": _to_decimal(item.get("pre_close", item.get("preClose"))),
                "change_amount": _to_decimal(item.get("change")),
                "pct_chg": _to_decimal(item.get("pct_chg")),
                "volume": _to_decimal(item.get("volume", item.get("vol"))),
                "amount": _to_decimal(item.get("amount")),
                "turnover_rate": _to_decimal(
                    item.get("turnover_rate", item.get("turnoverRate"))
                ),
                "turnover_rate_f": _to_decimal(
                    item.get("turnover_rate_f", item.get("turnoverRateF"))
                ),
                "volume_ratio": _to_decimal(
                    item.get("volume_ratio", item.get("volumeRatio"))
                ),
                "adjust": str(item.get("adjust") or adjust),
            }
        )
    parsed.sort(key=lambda row: row["trade_date"])
    return parsed


def fetch_klines(
    session: requests.Session,
    limiter: RateLimiter,
    symbol: str,
    days: int,
    adjust: str,
    timeout: int,
) -> list[dict[str, Any]]:
    payload = request_json(
        session,
        KLINE_URL.format(symbol=symbol),
        params={"days": days, "adjust": adjust},
        timeout=timeout,
        limiter=limiter,
        retries=8,
    )
    return parse_kline_rows(payload, adjust)

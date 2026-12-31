from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

import requests

from collector.http_client import request_json


logger = logging.getLogger("collector")

EASTMONEY_HOSTS = (
    "https://push2.eastmoney.com",
    "https://82.push2.eastmoney.com",
    "https://push2delay.eastmoney.com",
)
EASTMONEY_FS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048"
SINA_COUNT_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeStockCount?node=hs_a"
)
SINA_LIST_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    "Market_Center.getHQNodeData"
)
SSE_LIST_URL = "https://query.sse.com.cn/sseQuery/commonQuery.do"
SZSE_LIST_URL = "https://www.szse.cn/api/report/ShowReport/data"
BSE_LIST_URL = "https://www.bse.cn/nqxxController/nqxxCnzq.do"
GRAYMARKET_URL = "https://emrnweb.eastmoney.com/graymarket/rankList"


def infer_market(code: str, market_id: int | None = None) -> str | None:
    if code.startswith("92") or code.startswith(("4", "8")):
        return "bj"
    if code.startswith("6"):
        return "sh"
    if code.startswith(("0", "3")):
        return "sz"
    if market_id == 1:
        return "sh"
    if market_id == 0:
        return "sz"
    return None


def to_symbol(code: str, market_id: int | None = None) -> dict[str, str] | None:
    digits = re.sub(r"\D", "", str(code))
    if len(digits) != 6:
        return None
    if digits.startswith(("200", "900")):
        return None
    market = infer_market(digits, market_id)
    if not market:
        return None
    return {
        "symbol": f"{market}{digits}",
        "code": digits,
        "market": market,
    }


def _clean_name(value: Any, fallback: str) -> str:
    text = re.sub(r"\s+", "", str(value or ""))
    return text or fallback


def _normalize_diff(diff: Any) -> list[dict[str, Any]]:
    if isinstance(diff, list):
        return [row for row in diff if isinstance(row, dict)]
    if isinstance(diff, dict):
        return [row for row in diff.values() if isinstance(row, dict)]
    return []


def _merge(target: dict[str, dict[str, str]], rows: list[dict[str, str]]) -> None:
    for row in rows:
        symbol = row["symbol"]
        if symbol not in target or (row.get("name") and row["name"] != row["code"]):
            target[symbol] = row


def fetch_from_exchanges(session: requests.Session) -> list[dict[str, str]]:
    stocks: dict[str, dict[str, str]] = {}

    for stock_type in ("1", "8"):
        payload = request_json(
            session,
            SSE_LIST_URL,
            params={
                "STOCK_TYPE": stock_type,
                "REG_PROVINCE": "",
                "CSRC_CODE": "",
                "STOCK_CODE": "",
                "sqlId": "COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L",
                "COMPANY_STATUS": "2,4,5,7,8",
                "type": "inParams",
                "isPagination": "true",
                "pageHelp.cacheSize": "1",
                "pageHelp.beginPage": "1",
                "pageHelp.pageSize": "10000",
                "pageHelp.pageNo": "1",
                "pageHelp.endPage": "1",
            },
            headers={"Referer": "https://www.sse.com.cn/assortment/stock/list/share/"},
            timeout=25,
        )
        for row in payload.get("result") or []:
            mapped = to_symbol(row.get("A_STOCK_CODE"))
            if not mapped:
                continue
            mapped["name"] = _clean_name(
                row.get("SEC_NAME_CN") or row.get("COMPANY_ABBR"), mapped["code"]
            )
            stocks[mapped["symbol"]] = mapped

    try:
        for row in fetch_szse_stocks(session):
            stocks[row["symbol"]] = row
    except Exception as exc:  # noqa: BLE001 - SZSE often rate-limits burst paging
        logger.warning("szse list failed, fallback to sina sz_a: %s", exc)
        for row in fetch_sina_node(session, "sz_a", 2500):
            stocks[row["symbol"]] = row

    page = 0
    total_pages = 1
    while page < total_pages:
        response = session.post(
            BSE_LIST_URL,
            data=[
                ("page", str(page)),
                ("typejb", "T"),
                ("xxfcbj[]", "2"),
                ("xxzqdm", ""),
                ("sortfield", "xxzqdm"),
                ("sorttype", "asc"),
            ],
            headers={"Referer": "https://www.bse.cn/nq/listedcompany.html"},
            timeout=25,
        )
        response.raise_for_status()
        text = response.text.strip()
        matched = re.search(r"^[^(]*\((.*)\)\s*$", text, flags=re.S)
        payload = json.loads(matched.group(1) if matched else text)
        block = payload[0] if isinstance(payload, list) and payload else payload
        total_pages = int(block.get("totalPages") or 1)
        for row in block.get("content") or []:
            mapped = to_symbol(row.get("xxzqdm"))
            if not mapped:
                continue
            mapped["name"] = _clean_name(row.get("xxzqjc"), mapped["code"])
            stocks[mapped["symbol"]] = mapped
        page += 1
        time.sleep(0.05)

    result = list(stocks.values())
    if len(result) < 5000:
        raise RuntimeError(f"exchange stock list too small: {len(result)}")
    return result


def fetch_from_eastmoney(session: requests.Session) -> list[dict[str, str]]:
    last_error: Exception | None = None
    for host in EASTMONEY_HOSTS:
        stocks: dict[str, dict[str, str]] = {}
        page = 1
        total = None
        try:
            while True:
                payload = request_json(
                    session,
                    f"{host}/api/qt/clist/get",
                    params={
                        "pn": page,
                        "pz": 100,
                        "po": 1,
                        "np": 1,
                        "fltt": 2,
                        "invt": 2,
                        "fid": "f12",
                        "fs": EASTMONEY_FS,
                        "fields": "f12,f13,f14",
                    },
                    headers={"Referer": "https://quote.eastmoney.com/"},
                    timeout=20,
                    retries=3,
                )
                data = (payload or {}).get("data") or {}
                rows = _normalize_diff(data.get("diff"))
                if total is None:
                    total = int(data.get("total") or 0)
                if not rows:
                    break
                for row in rows:
                    mapped = to_symbol(row.get("f12"), row.get("f13"))
                    if not mapped:
                        continue
                    mapped["name"] = _clean_name(row.get("f14"), mapped["code"])
                    stocks[mapped["symbol"]] = mapped
                if total and page * 100 >= total:
                    break
                if len(rows) < 100 and (not total or len(stocks) >= total):
                    break
                page += 1
                if page > 120:
                    break
                time.sleep(0.08)
            result = list(stocks.values())
            if len(result) >= 5000:
                return result
            last_error = RuntimeError(f"{host} returned {len(result)} stocks")
        except Exception as exc:  # noqa: BLE001 - try next mirror
            last_error = exc
    raise RuntimeError(f"eastmoney stock list failed: {last_error}")


def fetch_sina_node(session: requests.Session, node: str, min_count: int) -> list[dict[str, str]]:
    count_text = session.get(
        "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
        "Market_Center.getHQNodeStockCount",
        params={"node": node},
        headers={"Referer": "https://finance.sina.com.cn"},
        timeout=20,
    ).text.strip().strip('"')
    total = int(re.sub(r"\D", "", count_text) or "0")
    stocks: dict[str, dict[str, str]] = {}
    page = 1
    page_size = 80
    empty_pages = 0
    max_pages = max(80, (total // page_size) + 8 if total else 80)
    while page <= max_pages:
        response = session.get(
            SINA_LIST_URL,
            params={
                "page": page,
                "num": page_size,
                "sort": "symbol",
                "asc": 1,
                "node": node,
            },
            headers={"Referer": "https://finance.sina.com.cn"},
            timeout=20,
        )
        response.raise_for_status()
        text = response.text.strip()
        rows = json.loads(text) if text and text != "null" else []
        if not rows:
            empty_pages += 1
            if empty_pages >= 2:
                break
            page += 1
            continue
        empty_pages = 0
        for row in rows:
            symbol = str(row.get("symbol") or "").strip().lower()
            code = str(row.get("code") or "").strip()
            mapped = None
            if re.fullmatch(r"(sh|sz|bj)\d{6}", symbol):
                mapped = {
                    "symbol": symbol,
                    "code": symbol[2:],
                    "market": symbol[:2],
                    "name": _clean_name(row.get("name"), symbol[2:]),
                }
            else:
                base = to_symbol(code)
                if base:
                    base["name"] = _clean_name(row.get("name"), base["code"])
                    mapped = base
            if mapped and not mapped["code"].startswith(("200", "900")):
                stocks[mapped["symbol"]] = mapped
        if total and len(stocks) >= total:
            break
        page += 1
        time.sleep(0.12)
    result = list(stocks.values())
    if len(result) < min_count:
        raise RuntimeError(f"sina node {node} too small: {len(result)}")
    return result


def fetch_szse_stocks(session: requests.Session) -> list[dict[str, str]]:
    stocks: dict[str, dict[str, str]] = {}
    page = 1
    page_count = 1
    while page <= page_count:
        payload = request_json(
            session,
            SZSE_LIST_URL,
            params={
                "SHOWTYPE": "JSON",
                "CATALOGID": "1110",
                "TABKEY": "tab1",
                "PAGENO": page,
            },
            headers={"Referer": "https://www.szse.cn/market/product/stock/list/index.html"},
            timeout=15,
            retries=2,
        )
        block = payload[0] if isinstance(payload, list) and payload else {}
        meta = block.get("metadata") or {}
        page_count = int(meta.get("pagecount") or page_count)
        for row in block.get("data") or []:
            mapped = to_symbol(row.get("agdm"))
            if not mapped:
                continue
            mapped["name"] = _clean_name(row.get("agjc"), mapped["code"])
            stocks[mapped["symbol"]] = mapped
        page += 1
        time.sleep(0.2)
    result = list(stocks.values())
    if len(result) < 2500:
        raise RuntimeError(f"szse stock list too small: {len(result)}")
    return result


def fetch_from_sina(session: requests.Session) -> list[dict[str, str]]:
    return fetch_sina_node(session, "hs_a", 5000)


def fetch_from_graymarket(session: requests.Session) -> list[dict[str, str]]:
    """Fallback: extract A-share codes from the East Money gray-market page."""
    response = session.get(
        GRAYMARKET_URL,
        headers={"Referer": "https://emrnweb.eastmoney.com/"},
        timeout=20,
    )
    response.raise_for_status()
    text = response.text
    stocks: dict[str, dict[str, str]] = {}

    for match in re.finditer(r"\b((?:sh|sz|bj)?\d{6})\b", text, flags=re.I):
        raw = match.group(1).lower()
        if raw[:2] in {"sh", "sz", "bj"}:
            mapped = {
                "symbol": raw,
                "code": raw[2:],
                "market": raw[:2],
                "name": raw[2:],
            }
        else:
            base = to_symbol(raw)
            if not base:
                continue
            mapped = {**base, "name": base["code"]}
        if mapped["code"].startswith(("200", "900")):
            continue
        stocks[mapped["symbol"]] = mapped

    if len(stocks) < 100:
        api_candidates = [
            "https://quotederivates.eastmoney.com/datacenter/darktrade",
        ]
        for url in api_candidates:
            try:
                payload = request_json(
                    session,
                    url,
                    headers={"Referer": "https://emrnweb.eastmoney.com/"},
                    timeout=20,
                    retries=2,
                )
            except Exception:
                continue
            blob = json.dumps(payload, ensure_ascii=False)
            for match in re.finditer(r'"4"\s*:\s*"(\d{6})"', blob):
                mapped = to_symbol(match.group(1))
                if not mapped:
                    continue
                mapped["name"] = mapped["code"]
                stocks[mapped["symbol"]] = mapped
            if len(stocks) >= 100:
                break

    result = list(stocks.values())
    if len(result) < 100:
        raise RuntimeError(f"graymarket fallback got too few codes: {len(result)}")
    return result


def fetch_all_stocks(session: requests.Session) -> tuple[list[dict[str, str]], str]:
    merged: dict[str, dict[str, str]] = {}
    used: list[str] = []
    errors: list[str] = []

    for name, fetcher in (
        ("exchange", fetch_from_exchanges),
        ("eastmoney", fetch_from_eastmoney),
        ("sina", fetch_from_sina),
        ("graymarket", fetch_from_graymarket),
    ):
        try:
            rows = fetcher(session)
            _merge(merged, rows)
            used.append(f"{name}:{len(rows)}")
            logger.info("stock list source %s count=%s merged=%s", name, len(rows), len(merged))
            if len(merged) >= 5500 and name != "graymarket":
                break
        except Exception as exc:  # noqa: BLE001 - try next public source
            errors.append(f"{name}: {exc}")
            logger.warning("stock list source %s failed: %s", name, exc)

    if len(merged) < 5000:
        raise RuntimeError(
            "unable to fetch A-share stock list; " + " | ".join(errors or used)
        )
    result = list(merged.values())
    result.sort(key=lambda item: item["symbol"])
    return result, ",".join(used)

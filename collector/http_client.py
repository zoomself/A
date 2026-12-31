from __future__ import annotations

import socket
import threading
import time
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


_ORIGINAL_GETADDRINFO = socket.getaddrinfo


def force_ipv4() -> None:
    """East Money CDN often drops IPv6 connections; prefer IPv4."""

    def ipv4_only(host, port, family=0, type=0, proto=0, flags=0):
        return _ORIGINAL_GETADDRINFO(host, port, socket.AF_INET, type, proto, flags)

    socket.getaddrinfo = ipv4_only


class RateLimiter:
    def __init__(self, min_interval: float) -> None:
        self.min_interval = max(0.0, min_interval)
        self._lock = threading.Lock()
        self._last = 0.0

    def wait(self) -> None:
        with self._lock:
            now = time.monotonic()
            sleep_for = self.min_interval - (now - self._last)
            if sleep_for > 0:
                time.sleep(sleep_for)
            self._last = time.monotonic()


def build_session(user_agent: str | None = None) -> requests.Session:
    session = requests.Session()
    retry = Retry(
        total=2,
        connect=2,
        read=2,
        backoff_factor=0.4,
        status_forcelist=(500, 502, 503, 504),
        allowed_methods=frozenset(["GET", "POST"]),
        raise_on_status=False,
    )
    adapter = HTTPAdapter(max_retries=retry, pool_connections=8, pool_maxsize=8)
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    session.headers.update(
        {
            "User-Agent": user_agent
            or (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/120.0.0.0 Safari/537.36"
            ),
            "Accept": "application/json,text/plain,*/*",
        }
    )
    return session


def request_json(
    session: requests.Session,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: int = 30,
    limiter: RateLimiter | None = None,
    retries: int = 6,
) -> Any:
    last_error: Exception | None = None
    for attempt in range(1, retries + 1):
        if limiter:
            limiter.wait()
        try:
            response = session.get(url, params=params, headers=headers, timeout=timeout)
            if response.status_code == 429:
                wait_s = min(90, 8 * attempt)
                time.sleep(wait_s)
                last_error = RuntimeError(f"HTTP 429 for {url}")
                continue
            response.raise_for_status()
            return response.json()
        except Exception as exc:  # noqa: BLE001 - retry then raise
            last_error = exc
            time.sleep(min(30, 2.0 * attempt))
    raise RuntimeError(f"request failed after {retries} retries: {url}") from last_error

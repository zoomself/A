from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parent.parent


def _load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


_load_env_file(ROOT_DIR / ".env")


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def _env_int(name: str, default: int) -> int:
    raw = _env(name)
    return int(raw) if raw else default


def _env_float(name: str, default: float) -> float:
    raw = _env(name)
    return float(raw) if raw else default


@dataclass(frozen=True)
class Settings:
    mysql_host: str
    mysql_port: int
    mysql_user: str
    mysql_password: str
    mysql_database: str
    kline_min_interval: float
    kline_timeout: int
    kline_adjust: str
    kline_full_days: int
    incremental_buffer_days: int
    refresh_recent_bars: int
    log_dir: Path


def load_settings() -> Settings:
    log_dir = ROOT_DIR / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    return Settings(
        mysql_host=_env("MYSQL_HOST", "127.0.0.1"),
        mysql_port=_env_int("MYSQL_PORT", 3306),
        mysql_user=_env("MYSQL_USER", "root"),
        mysql_password=_env("MYSQL_PASSWORD", ""),
        mysql_database=_env("MYSQL_DATABASE", "a_share"),
        kline_min_interval=_env_float("KLINE_MIN_INTERVAL", 0.25),
        kline_timeout=_env_int("KLINE_TIMEOUT", 60),
        kline_adjust=_env("KLINE_ADJUST", "qfq") or "qfq",
        kline_full_days=_env_int("KLINE_FULL_DAYS", 100000),
        incremental_buffer_days=_env_int("INCREMENTAL_BUFFER_DAYS", 10),
        refresh_recent_bars=_env_int("REFRESH_RECENT_BARS", 5),
        log_dir=log_dir,
    )

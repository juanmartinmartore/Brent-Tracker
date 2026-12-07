"""Obtención de cotizaciones, históricos y caché en memoria para Crudo Brent (BZ=F)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import threading
import time
from typing import Any

import pandas as pd
import yfinance as yf

from .analysis_service import build_series_and_forecast

SYMBOL = "BZ=F"
NAME = "Crudo Brent"
CURRENCY = "USD"


@dataclass(frozen=True)
class RangeConfig:
    """Configuración de consulta en yfinance, ventana temporal y TTL de caché."""

    period: str
    interval: str
    ttl_seconds: int
    is_intraday: bool
    is_live: bool = False
    window: timedelta | None = None
    fallback_period: str | None = None
    fallback_interval: str | None = None
    min_points: int = 8


RANGE_CONFIGS: dict[str, RangeConfig] = {
    "live": RangeConfig(
        period="1d",
        interval="1m",
        ttl_seconds=20,
        is_intraday=True,
        is_live=True,
        window=timedelta(hours=3),
        fallback_period="5d",
        fallback_interval="1m",
        min_points=20,
    ),
    "15m": RangeConfig(
        period="1d",
        interval="1m",
        ttl_seconds=20,
        is_intraday=True,
        window=timedelta(minutes=15),
        fallback_period="5d",
        fallback_interval="1m",
        min_points=6,
    ),
    "1h": RangeConfig(
        period="1d",
        interval="1m",
        ttl_seconds=25,
        is_intraday=True,
        window=timedelta(hours=1),
        fallback_period="5d",
        fallback_interval="1m",
        min_points=10,
    ),
    "12h": RangeConfig(
        period="5d",
        interval="5m",
        ttl_seconds=30,
        is_intraday=True,
        window=timedelta(hours=12),
        fallback_period="5d",
        fallback_interval="15m",
        min_points=12,
    ),
    "1d": RangeConfig(
        period="5d",
        interval="15m",
        ttl_seconds=30,
        is_intraday=True,
        window=timedelta(days=1),
        fallback_period="1mo",
        fallback_interval="30m",
        min_points=12,
    ),
    "7d": RangeConfig(
        period="1mo",
        interval="1h",
        ttl_seconds=300,
        is_intraday=True,
        window=timedelta(days=7),
        fallback_period="1mo",
        fallback_interval="1d",
        min_points=10,
    ),
    "30d": RangeConfig(
        period="3mo",
        interval="1d",
        ttl_seconds=300,
        is_intraday=False,
        window=timedelta(days=30),
        min_points=10,
    ),
    "90d": RangeConfig(
        period="6mo",
        interval="1d",
        ttl_seconds=300,
        is_intraday=False,
        window=timedelta(days=90),
        min_points=15,
    ),
    "180d": RangeConfig(
        period="1y",
        interval="1d",
        ttl_seconds=300,
        is_intraday=False,
        window=timedelta(days=180),
        min_points=20,
    ),
    "1y": RangeConfig(
        period="2y",
        interval="1d",
        ttl_seconds=300,
        is_intraday=False,
        window=timedelta(days=365),
        min_points=20,
    ),
    "5y": RangeConfig(
        period="5y",
        interval="1wk",
        ttl_seconds=300,
        is_intraday=False,
        window=None,
        min_points=20,
    ),
    "max": RangeConfig(
        period="max",
        interval="1mo",
        ttl_seconds=300,
        is_intraday=False,
        window=None,
        fallback_period="max",
        fallback_interval="1wk",
        min_points=20,
    ),
}


class BrentDataError(Exception):
    """Error al obtener o procesar datos del mercado Brent."""


class TTLCache:
    """Caché simple en memoria con expiración por TTL y bloqueo por hilo."""

    def __init__(self) -> None:
        self._store: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> Any | None:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if now >= expires_at:
                del self._store[key]
                return None
            return value

    def set(self, key: str, value: Any, ttl_seconds: int) -> None:
        expires_at = time.monotonic() + ttl_seconds
        with self._lock:
            self._store[key] = (expires_at, value)


_cache = TTLCache()


def _extract_close_series(df: pd.DataFrame) -> pd.Series:
    """Extrae la columna Close limpia manejando posibles MultiIndex de yfinance."""
    if df is None or df.empty:
        return pd.Series(dtype=float)

    if isinstance(df.columns, pd.MultiIndex):
        close = df["Close"]
        if isinstance(close, pd.DataFrame):
            close = close.iloc[:, 0]
    else:
        if "Close" not in df.columns:
            return pd.Series(dtype=float)
        close = df["Close"]

    return pd.to_numeric(close, errors="coerce").dropna()


def _normalize_timestamps(index: pd.DatetimeIndex, is_intraday: bool) -> list[datetime]:
    """Normaliza timestamps intradía a UTC (para que el navegador los muestre en hora local) y conserva la fecha en diarios."""
    idx = pd.DatetimeIndex(index)
    if is_intraday:
        if idx.tz is not None:
            idx = idx.tz_convert(timezone.utc).tz_localize(None)
    else:
        if idx.tz is not None:
            idx = idx.tz_localize(None)

    return [ts.to_pydatetime() for ts in idx]


def _fetch_history_series(ticker: yf.Ticker, period: str, interval: str) -> pd.Series:
    """Consulta un histórico de yfinance y devuelve una serie de cierres válida."""
    try:
        df = ticker.history(period=period, interval=interval, auto_adjust=False)
    except Exception as exc:
        raise BrentDataError(f"No se pudo consultar Yahoo Finance: {exc}") from exc

    return _extract_close_series(df)


def _get_quote_snapshot() -> dict[str, float]:
    """Obtiene precio actual y cierre previo diario usando caché de corta duración."""
    cached = _cache.get("quote_snapshot")
    if cached is not None:
        return cached

    ticker = yf.Ticker(SYMBOL)
    current_price: float | None = None
    previous_close: float | None = None

    try:
        fast_info = ticker.fast_info
        last_val = fast_info.get("lastPrice") if hasattr(fast_info, "get") else getattr(fast_info, "last_price", None)
        prev_val = (
            fast_info.get("previousClose")
            if hasattr(fast_info, "get")
            else getattr(fast_info, "previous_close", None)
        )
        if last_val is not None and pd.notna(last_val) and float(last_val) > 0:
            current_price = float(last_val)
        if prev_val is not None and pd.notna(prev_val) and float(prev_val) > 0:
            previous_close = float(prev_val)
    except Exception:
        # Fallback silencioso al histórico diario si fast_info falla.
        pass

    if current_price is None or previous_close is None:
        daily = _fetch_history_series(ticker, period="5d", interval="1d")
        if daily.empty:
            raise BrentDataError("No hay datos recientes disponibles para Crudo Brent (BZ=F).")
        if current_price is None:
            current_price = float(daily.iloc[-1])
        if previous_close is None:
            previous_close = float(daily.iloc[-2]) if len(daily) >= 2 else float(daily.iloc[-1])

    snapshot = {
        "current_price": round(current_price, 2),
        "previous_close": round(previous_close, 2),
    }
    _cache.set("quote_snapshot", snapshot, ttl_seconds=20)
    return snapshot


def _get_range_points(range_key: str, cfg: RangeConfig) -> tuple[list[datetime], list[float]]:
    """Obtiene y recorta los puntos históricos para el rango solicitado con caché TTL."""
    cache_key = f"series:{range_key}"
    cached = _cache.get(cache_key)
    if cached is not None:
        return cached

    ticker = yf.Ticker(SYMBOL)
    close = _fetch_history_series(ticker, period=cfg.period, interval=cfg.interval)

    if (close.empty or len(close) < 2) and cfg.fallback_period and cfg.fallback_interval:
        fallback_close = _fetch_history_series(
            ticker, period=cfg.fallback_period, interval=cfg.fallback_interval
        )
        if len(fallback_close) > len(close):
            close = fallback_close

    if close.empty:
        raise BrentDataError(f"Sin datos históricos disponibles para el rango '{range_key}'.")

    close = close.sort_index()
    timestamps = _normalize_timestamps(close.index, is_intraday=cfg.is_intraday)
    prices = [float(v) for v in close.tolist()]

    if cfg.window is not None and timestamps:
        cutoff = timestamps[-1] - cfg.window
        filtered = [(ts, p) for ts, p in zip(timestamps, prices) if ts >= cutoff]
        # En inicios de sesión o fuera de horario, conservar al menos min_points disponibles.
        if len(filtered) >= min(cfg.min_points, len(timestamps)):
            timestamps = [ts for ts, _ in filtered]
            prices = [p for _, p in filtered]
        elif len(timestamps) > cfg.min_points:
            timestamps = timestamps[-cfg.min_points :]
            prices = prices[-cfg.min_points :]

    result = (timestamps, prices)
    _cache.set(cache_key, result, ttl_seconds=cfg.ttl_seconds)
    return result


def get_brent_payload(range_key: str, include_forecast: bool = True) -> dict[str, Any]:
    """Construye el contrato JSON completo para el endpoint /api/brent."""
    if range_key not in RANGE_CONFIGS:
        valid = ", ".join(RANGE_CONFIGS.keys())
        raise ValueError(f"Rango '{range_key}' no soportado. Valores válidos: {valid}")

    cfg = RANGE_CONFIGS[range_key]
    quote = _get_quote_snapshot()
    timestamps, prices = _get_range_points(range_key, cfg)

    current_price = quote["current_price"]
    previous_close = quote["previous_close"]
    change = round(current_price - previous_close, 2)
    change_percent = round((change / previous_close) * 100, 2) if previous_close else 0.0

    if change > 0:
        direction = "up"
    elif change < 0:
        direction = "down"
    else:
        direction = "neutral"

    series, forecast = build_series_and_forecast(
        timestamps=timestamps,
        prices=prices,
        is_intraday=cfg.is_intraday,
        include_forecast=include_forecast,
    )

    return {
        "symbol": SYMBOL,
        "name": NAME,
        "currency": CURRENCY,
        "current_price": current_price,
        "previous_close": previous_close,
        "change": change,
        "change_percent": change_percent,
        "direction": direction,
        "range": range_key,
        "is_live": cfg.is_live,
        "updated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "series": series,
        "forecast": forecast,
    }

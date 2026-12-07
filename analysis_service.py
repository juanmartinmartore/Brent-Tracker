"""Cálculo de tendencia suave y proyección estadística de corto plazo para series de precios."""

from __future__ import annotations

from datetime import datetime, timedelta
import numpy as np
import pandas as pd


def compute_smooth_trend(prices: list[float]) -> list[float]:
    """Calcula una línea de tendencia suave mediante media móvil centrada adaptativa."""
    if not prices:
        return []

    n = len(prices)
    if n <= 2:
        return [round(float(p), 2) for p in prices]

    # Ventana impar proporcional al tamaño visible para suavizar sin introducir desfase.
    raw_window = max(3, min(21, n // 6))
    window = raw_window if raw_window % 2 == 1 else raw_window + 1
    window = min(window, n if n % 2 == 1 else n - 1)
    window = max(3, window)

    series = pd.Series(prices, dtype=float)
    trend = series.rolling(window=window, center=True, min_periods=1).mean()
    return [round(float(val), 2) for val in trend.tolist()]


def _infer_step_delta(timestamps: list[datetime], is_intraday: bool) -> timedelta:
    """Infiere el paso temporal típico entre puntos consecutivos."""
    if len(timestamps) < 2:
        return timedelta(minutes=15) if is_intraday else timedelta(days=1)

    diffs = [
        timestamps[i] - timestamps[i - 1]
        for i in range(1, len(timestamps))
        if timestamps[i] > timestamps[i - 1]
    ]
    if not diffs:
        return timedelta(minutes=15) if is_intraday else timedelta(days=1)

    median_seconds = float(np.median([d.total_seconds() for d in diffs]))
    median_seconds = max(60.0, median_seconds)
    return timedelta(seconds=round(median_seconds))


def _next_timestamp(current: datetime, step: timedelta, is_intraday: bool) -> datetime:
    """Avanza al siguiente instante evitando fines de semana en rangos diarios."""
    nxt = current + step
    if not is_intraday and timedelta(hours=20) <= step <= timedelta(days=2):
        while nxt.weekday() >= 5:
            nxt += timedelta(days=1)
    return nxt


def compute_short_term_forecast(
    timestamps: list[datetime],
    prices: list[float],
    is_intraday: bool,
) -> list[dict[str, float | str]]:
    """Genera una proyección lineal anclada al último precio usando el tramo reciente."""
    n = len(prices)
    if n < 2 or len(timestamps) != n:
        return []

    # Longitud entre 10% y 15% de la ventana visible, mínimo 5 puntos.
    forecast_steps = max(5, min(30, round(n * 0.12)))

    # Tomar la mitad más reciente (mínimo 8 puntos si existen) para reflejar la dinámica actual.
    fit_len = min(n, max(8, n // 2))
    recent_prices = np.asarray(prices[-fit_len:], dtype=float)
    x = np.arange(fit_len, dtype=float)

    if fit_len >= 2 and np.std(recent_prices) > 0:
        slope, _ = np.polyfit(x, recent_prices, deg=1)
    else:
        slope = 0.0

    last_price = float(prices[-1])
    step_delta = _infer_step_delta(timestamps, is_intraday=is_intraday)
    fmt = "%Y-%m-%dT%H:%M:%SZ" if is_intraday else "%Y-%m-%d 00:00"

    forecast: list[dict[str, float | str]] = []
    cursor_ts = timestamps[-1]
    for step_idx in range(1, forecast_steps + 1):
        cursor_ts = _next_timestamp(cursor_ts, step_delta, is_intraday=is_intraday)
        projected = max(0.01, last_price + float(slope) * step_idx)
        forecast.append(
            {
                "timestamp": cursor_ts.strftime(fmt),
                "projected_price": round(projected, 2),
            }
        )

    return forecast


def build_series_and_forecast(
    timestamps: list[datetime],
    prices: list[float],
    is_intraday: bool,
    include_forecast: bool,
) -> tuple[list[dict[str, float | str]], list[dict[str, float | str]]]:
    """Combina serie histórica con tendencia suavizada y proyección opcional."""
    trends = compute_smooth_trend(prices)
    fmt = "%Y-%m-%dT%H:%M:%SZ" if is_intraday else "%Y-%m-%d 00:00"

    series = [
        {
            "timestamp": ts.strftime(fmt),
            "price": round(float(price), 2),
            "trend": trend,
        }
        for ts, price, trend in zip(timestamps, prices, trends)
    ]

    forecast = (
        compute_short_term_forecast(timestamps, prices, is_intraday=is_intraday)
        if include_forecast
        else []
    )
    return series, forecast

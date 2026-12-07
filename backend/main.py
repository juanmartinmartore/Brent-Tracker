"""Aplicación FastAPI para seguimiento y análisis del precio del Crudo Brent (BZ=F)."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from services.brent_service import BrentDataError, RANGE_CONFIGS, get_brent_payload

RangeOption = Literal[
    "live",
    "15m",
    "1h",
    "12h",
    "1d",
    "7d",
    "30d",
    "90d",
    "180d",
    "1y",
    "5y",
    "max",
]

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

app = FastAPI(
    title="Brent Tracker API",
    description="API para seguimiento en tiempo real, tendencia y proyección del petróleo Crudo Brent (BZ=F).",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check() -> dict[str, object]:
    """Comprobación rápida de estado del servicio y rangos soportados."""
    return {
        "status": "ok",
        "supported_ranges": list(RANGE_CONFIGS.keys()),
    }


@app.get("/api/brent")
def get_brent_data(
    range: RangeOption = Query(
        default="30d",
        description="Ventana temporal de consulta.",
    ),
    include_forecast: bool = Query(
        default=True,
        description="Incluir proyección estadística de corto plazo.",
    ),
) -> dict[str, object]:
    """Devuelve cotización diaria, serie histórica con tendencia y proyección para BZ=F."""
    try:
        return get_brent_payload(range_key=range, include_forecast=include_forecast)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except BrentDataError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/")
def serve_frontend_index():
    """Sirve la página principal del frontend cuando esté disponible."""
    index_file = FRONTEND_DIR / "index.html"
    if index_file.exists():
        return FileResponse(index_file)
    return {
        "message": "Backend de Brent Tracker activo. Usa GET /api/brent?range=30d&include_forecast=true",
        "docs": "/docs",
    }


@app.get("/{asset_name}")
def serve_frontend_asset(asset_name: Literal["styles.css", "app.js"]):
    """Sirve los archivos estáticos del frontend desde la misma raíz."""
    asset_file = FRONTEND_DIR / asset_name
    if not asset_file.exists():
        raise HTTPException(status_code=404, detail=f"Archivo no encontrado: {asset_name}")
    media_type = "text/css" if asset_name.endswith(".css") else "application/javascript"
    return FileResponse(asset_file, media_type=media_type)

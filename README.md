# Brent Tracker (`BZ=F`)

Aplicación web limpia, legible y de alto contraste para hacer seguimiento al precio del petróleo **Crudo Brent (`BZ=F`)**, visualizar su variación diaria y analizar su tendencia y proyección histórica.

---

## Estructura del proyecto

```text
brent-tracker/
├── backend/
│   ├── main.py
│   ├── requirements.txt
│   └── services/
│       ├── __init__.py
│       ├── brent_service.py
│       └── analysis_service.py
├── frontend/
│   ├── index.html
│   ├── styles.css
│   └── app.js
└── README.md
```

---

## Requisitos previos

- **Python 3.10+** (probado con Python 3.13)
- Conexión a internet para consultar cotizaciones e históricos de Yahoo Finance (`yfinance`)

---

## Instalación y ejecución

### 1. Crear entorno virtual e instalar dependencias

En PowerShell (Windows), desde la raíz `brent-tracker`:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

En Linux / macOS:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. Levantar la aplicación

Desde `brent-tracker/backend`:

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --port 8000
```

Luego abre en el navegador:

- **Aplicación web:** `http://127.0.0.1:8000`
- **Documentación interactiva API (Swagger):** `http://127.0.0.1:8000/docs`

---

## Endpoints del Backend

### `GET /api/health`
Verifica que el servicio esté activo y devuelve la lista de rangos soportados.

### `GET /api/brent`
Parámetros de consulta:
- `range` (opcional, por defecto `30d`): `live`, `15m`, `1h`, `12h`, `1d`, `7d`, `30d`, `90d`, `180d`, `1y`, `5y`, `max`
- `include_forecast` (opcional, por defecto `true`): `true` o `false`

Ejemplo:

```text
GET /api/brent?range=30d&include_forecast=true
```

#### Caché y manejo de horarios fuera de mercado
- **Caché en memoria con TTL:** `20s–30s` para rangos intradía (`live`, `15m`, `1h`, `12h`, `1d`) y `300s` (5 minutos) para rangos de `7d` a `max`.
- **Fines de semana o mercado cerrado:** si el tramo intradía más corto no devuelve puntos recientes, el servicio consulta automáticamente una ventana de respaldo (`5d`) y recorta respecto al último dato disponible.

---

## Guía rápida de uso

- **Tarjeta superior:** muestra el precio actual en USD por barril, la variación diaria (`▲` / `▼`), la aclaración *"Variación diaria (respecto al cierre anterior)"*, el cierre previo y la hora de actualización. Incluye botón de **Modo oscuro / Modo claro**.
- **Barra de rangos:** permite alternar entre **Tiempo real** (refresco automático cada 20 segundos) y ventanas históricas desde `15m` hasta `Máx`.
- **Gráfico y análisis:**
  - Interruptores **Ver tendencia** (media móvil suavizada) y **Ver proyección** (línea punteada estadística a corto plazo).
  - Botón **Herramientas** (desplegable para mantener la vista despejada):
    - **Mover / Zoom:** arrastrar horizontal y verticalmente como en TradingView, hacer zoom con la rueda del ratón o botones `＋`/`－`, y restablecer con **Restablecer vista** o doble clic.
    - **Medir %:** mide la variación en dólares, porcentaje y rango de fechas/tiempo entre dos puntos.
    - **Línea:** traza líneas de referencia entre dos precios.
    - **Anotar:** agrega comentarios fijados sobre el gráfico.

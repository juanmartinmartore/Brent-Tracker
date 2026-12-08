(() => {
  const API_BASE =
    window.location.protocol === "file:" ||
    (window.location.hostname === "127.0.0.1" && window.location.port !== "8000") ||
    (window.location.hostname === "localhost" && window.location.port !== "8000")
      ? "http://127.0.0.1:8000"
      : "";

  const LIVE_POLL_INTERVAL_MS = 20_000;
  const THEME_STORAGE_KEY = "brent_theme_v1";
  const DRAWINGS_STORAGE_KEY = "brent_drawings_v1";

  const RANGE_TITLES = {
    live: "Evolución en tiempo real (intradía)",
    "15m": "Evolución — Últimos 15 minutos",
    "1h": "Evolución — Última hora",
    "12h": "Evolución — Últimas 12 horas",
    "1d": "Evolución — Último día",
    "7d": "Evolución — Últimos 7 días",
    "30d": "Evolución — Últimos 30 días",
    "90d": "Evolución — Últimos 90 días",
    "180d": "Evolución — Últimos 180 días",
    "1y": "Evolución — Último año",
    "5y": "Evolución — Últimos 5 años",
    max: "Evolución — Máximo histórico",
  };

  const TOOL_HINTS = {
    pan: "Arrastra el gráfico en cualquier dirección para moverte; usa la rueda del ratón o ＋/－ para hacer zoom (doble clic para restablecer).",
    measure: "Haz clic en un punto inicial y luego en un punto final (o arrastra) para medir la variación en dólares y porcentaje.",
    line: "Haz clic en dos puntos (o arrastra) para trazar una línea de tendencia o referencia sobre el gráfico.",
    note: "Haz clic en cualquier punto del gráfico para escribir un comentario o anotación.",
  };

  const INTRADAY_RANGES = new Set(["live", "15m", "1h", "12h", "1d", "7d"]);

  function loadSavedTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") return saved;
    } catch {
      // Ignorar si localStorage no está disponible.
    }
    return "light";
  }

  function loadSavedDrawings() {
    try {
      const raw = localStorage.getItem(DRAWINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {
      // Ignorar datos corruptos o almacenamiento bloqueado.
    }
    return {};
  }

  function saveDrawings(drawingsByRange) {
    try {
      localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(drawingsByRange));
    } catch {
      // Ignorar si localStorage falla.
    }
  }

  const state = {
    theme: loadSavedTheme(),
    range: "30d",
    showTrend: true,
    showForecast: true,
    toolbarOpen: false,
    activeTool: "pan",
    liveTimerId: null,
    activeController: null,
    lastData: null,
    rawTimestamps: [],
    chart: null,
    chartRange: null,
    drawingsByRange: loadSavedDrawings(),
    draftDrawing: null,
    awaitingSecondClick: false,
    pointerDownScreen: null,
    pendingNotePoint: null,
  };

  const elements = {
    themeToggle: document.getElementById("theme-toggle"),
    themeIcon: document.getElementById("theme-icon"),
    themeLabel: document.getElementById("theme-label"),
    currentPrice: document.getElementById("current-price"),
    previousClose: document.getElementById("previous-close"),
    updatedAt: document.getElementById("updated-at"),
    changeBadge: document.getElementById("change-badge"),
    changeArrow: document.getElementById("change-arrow"),
    changeText: document.getElementById("change-text"),
    liveIndicator: document.getElementById("live-indicator"),
    rangeButtons: document.getElementById("range-buttons"),
    chartHeading: document.getElementById("chart-heading"),
    loadingIndicator: document.getElementById("loading-indicator"),
    errorBanner: document.getElementById("error-banner"),
    errorDetail: document.getElementById("error-detail"),
    retryBtn: document.getElementById("retry-btn"),
    toggleTrend: document.getElementById("toggle-trend"),
    toggleForecast: document.getElementById("toggle-forecast"),
    legendTrend: document.getElementById("legend-trend"),
    legendForecast: document.getElementById("legend-forecast"),
    toolbarToggleBtn: document.getElementById("toolbar-toggle-btn"),
    toolbarToggleLabel: document.getElementById("toolbar-toggle-label"),
    chartToolsPanel: document.getElementById("chart-tools-panel"),
    toolButtons: document.getElementById("tool-buttons"),
    toolHint: document.getElementById("tool-hint"),
    zoomInBtn: document.getElementById("zoom-in-btn"),
    zoomOutBtn: document.getElementById("zoom-out-btn"),
    resetViewBtn: document.getElementById("reset-view-btn"),
    undoDrawBtn: document.getElementById("undo-draw-btn"),
    clearDrawBtn: document.getElementById("clear-draw-btn"),
    notePopover: document.getElementById("note-popover"),
    noteInput: document.getElementById("note-input"),
    noteCancelBtn: document.getElementById("note-cancel-btn"),
    chartCanvas: document.getElementById("brent-chart"),
  };

  function getThemePalette() {
    const dark = state.theme === "dark";
    return {
      isDark: dark,
      priceLine: dark ? "#60a5fa" : "#1d4ed8",
      priceFillTop: dark ? "rgba(96, 165, 250, 0.22)" : "rgba(29, 78, 216, 0.14)",
      priceFillBottom: dark ? "rgba(96, 165, 250, 0.0)" : "rgba(29, 78, 216, 0.0)",
      trendLine: dark ? "#fbbf24" : "#d97706",
      forecastLine: dark ? "#2dd4bf" : "#0f766e",
      gridColor: dark ? "#1f2c43" : "#e6ebf2",
      tickColor: dark ? "#cbd5e1" : "#475467",
      tooltipBg: dark ? "#1e293b" : "#0f2942",
      tooltipBorder: dark ? "#3b4f6e" : "#0f2942",
      drawLine: dark ? "#e2e8f0" : "#0f2942",
      drawLineTextBg: dark ? "#1e293b" : "#0f2942",
      noteBg: dark ? "#1e293b" : "#ffffff",
      noteBorder: dark ? "#60a5fa" : "#0f2942",
      noteText: dark ? "#f8fafc" : "#101828",
      measureUpStroke: dark ? "#4ade80" : "#15803d",
      measureUpFill: dark ? "rgba(34, 197, 94, 0.18)" : "rgba(22, 163, 74, 0.14)",
      measureDownStroke: dark ? "#f87171" : "#b91c1c",
      measureDownFill: dark ? "rgba(248, 113, 113, 0.18)" : "rgba(220, 38, 38, 0.14)",
    };
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    if (state.theme === "dark") {
      document.documentElement.dataset.theme = "dark";
      elements.themeIcon.textContent = "☀️";
      elements.themeLabel.textContent = "Modo claro";
      elements.themeToggle.setAttribute("aria-pressed", "true");
    } else {
      delete document.documentElement.dataset.theme;
      elements.themeIcon.textContent = "🌙";
      elements.themeLabel.textContent = "Modo oscuro";
      elements.themeToggle.setAttribute("aria-pressed", "false");
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch {
      // Ignorar si localStorage no está disponible.
    }
    refreshChartTheme();
  }

  function formatUsd(value) {
    return `$${Number(value).toFixed(2)}`;
  }

  function formatUpdatedTime(isoString) {
    if (!isoString) return "--";
    const parsed = new Date(isoString);
    if (Number.isNaN(parsed.getTime())) return isoString;
    return parsed.toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  function parseUtcOrLocalTimestamp(rawTimestamp) {
    if (!rawTimestamp) return null;
    const iso = rawTimestamp.includes("T") ? rawTimestamp : rawTimestamp.replace(" ", "T");
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function formatAxisLabel(rawTimestamp, rangeKey) {
    if (!rawTimestamp) return "";

    if (INTRADAY_RANGES.has(rangeKey) && rawTimestamp.endsWith("Z")) {
      const parsed = parseUtcOrLocalTimestamp(rawTimestamp);
      if (parsed) {
        const hhmm = parsed.toLocaleTimeString("es-AR", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        if (rangeKey === "7d") {
          const ddmm = parsed.toLocaleDateString("es-AR", {
            day: "2-digit",
            month: "2-digit",
          });
          return `${ddmm} ${hhmm}`;
        }
        return hhmm;
      }
    }

    const [datePart, timePart = "00:00"] = rawTimestamp.split(" ");
    const [year, month, day] = datePart.split("-");
    if (!year || !month || !day) return rawTimestamp;

    if (INTRADAY_RANGES.has(rangeKey)) {
      return rangeKey === "7d" ? `${day}/${month} ${timePart}` : timePart;
    }

    if (rangeKey === "5y" || rangeKey === "max") {
      return `${month}/${year}`;
    }

    return `${day}/${month}/${year.slice(2)}`;
  }

  function formatTooltipTimestamp(rawTimestamp, rangeKey) {
    if (!rawTimestamp) return "";
    if (INTRADAY_RANGES.has(rangeKey) && rawTimestamp.endsWith("Z")) {
      const parsed = parseUtcOrLocalTimestamp(rawTimestamp);
      if (parsed) {
        return parsed.toLocaleString("es-AR", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
      }
    }
    return rawTimestamp.replace(" 00:00", "");
  }

  function getDrawingsForRange(rangeKey = state.range) {
    if (!Array.isArray(state.drawingsByRange[rangeKey])) {
      state.drawingsByRange[rangeKey] = [];
    }
    return state.drawingsByRange[rangeKey];
  }

  function setLoading(isLoading) {
    elements.loadingIndicator.classList.toggle("hidden", !isLoading);
  }

  function showError(message) {
    elements.errorDetail.textContent =
      message || "No se pudo conectar con el servicio de cotizaciones.";
    elements.errorBanner.classList.remove("hidden");
  }

  function hideError() {
    elements.errorBanner.classList.add("hidden");
  }

  function updateSummary(data) {
    elements.currentPrice.textContent = formatUsd(data.current_price);
    elements.previousClose.textContent = `Cierre anterior: ${formatUsd(data.previous_close)} USD`;
    elements.updatedAt.textContent = `Última actualización: ${formatUpdatedTime(data.updated_at)}`;

    const sign = data.change > 0 ? "+" : data.change < 0 ? "-" : "";
    const absChange = Math.abs(data.change).toFixed(2);
    const absPct = Math.abs(data.change_percent).toFixed(2);

    elements.changeBadge.classList.remove("up", "down", "neutral");
    elements.changeBadge.classList.add(data.direction);

    if (data.direction === "up") {
      elements.changeArrow.textContent = "▲";
      elements.changeText.textContent = `${sign}$${absChange} (${sign}${absPct}%)`;
    } else if (data.direction === "down") {
      elements.changeArrow.textContent = "▼";
      elements.changeText.textContent = `${sign}$${absChange} (${sign}${absPct}%)`;
    } else {
      elements.changeArrow.textContent = "●";
      elements.changeText.textContent = "$0.00 (0.00%)";
    }

    elements.liveIndicator.classList.toggle("hidden", !data.is_live);
  }

  function updateLegendVisibility() {
    elements.legendTrend.classList.toggle("hidden", !state.showTrend);
    elements.legendForecast.classList.toggle("hidden", !state.showForecast);
  }

  function drawRoundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function formatMeasurementTimeSpan(x1, x2) {
    const timestamps = state.rawTimestamps;
    if (!timestamps.length) return "";

    const idx1 = Math.min(Math.max(Math.round(x1), 0), timestamps.length - 1);
    const idx2 = Math.min(Math.max(Math.round(x2), 0), timestamps.length - 1);
    const tsStart = timestamps[Math.min(idx1, idx2)];
    const tsEnd = timestamps[Math.max(idx1, idx2)];

    const parsedStart = parseUtcOrLocalTimestamp(tsStart);
    const parsedEnd = parseUtcOrLocalTimestamp(tsEnd);
    let durationLabel = `${Math.abs(idx2 - idx1)} pts`;

    if (parsedStart && parsedEnd) {
      const diffMinutes = Math.max(0, Math.round((parsedEnd - parsedStart) / 60_000));
      if (diffMinutes < 60) {
        durationLabel = `${diffMinutes} min`;
      } else if (diffMinutes < 60 * 24) {
        const hrs = Math.floor(diffMinutes / 60);
        const mins = diffMinutes % 60;
        durationLabel = mins > 0 ? `${hrs} h ${mins} min` : `${hrs} h`;
      } else {
        const days = Math.round(diffMinutes / (60 * 24));
        if (days < 60) {
          durationLabel = days === 1 ? "1 día" : `${days} días`;
        } else if (days < 365) {
          const months = Math.round(days / 30);
          durationLabel = months === 1 ? "1 mes" : `${months} meses`;
        } else {
          const years = (days / 365).toFixed(1).replace(".0", "");
          durationLabel = years === "1" ? "1 año" : `${years} años`;
        }
      }
    }

    const shortStart = formatAxisLabel(tsStart, state.range);
    const shortEnd = formatAxisLabel(tsEnd, state.range);
    return `${shortStart} → ${shortEnd} (${durationLabel})`;
  }

  function renderMeasurement(ctx, chartArea, scales, item, palette) {
    const x1 = scales.x.getPixelForValue(item.p1.x);
    const y1 = scales.y.getPixelForValue(item.p1.y);
    const x2 = scales.x.getPixelForValue(item.p2.x);
    const y2 = scales.y.getPixelForValue(item.p2.y);

    const diff = item.p2.y - item.p1.y;
    const pct = item.p1.y !== 0 ? (diff / item.p1.y) * 100 : 0;
    const isPositive = diff >= 0;
    const strokeColor = isPositive ? palette.measureUpStroke : palette.measureDownStroke;
    const fillColor = isPositive ? palette.measureUpFill : palette.measureDownFill;

    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const rectW = Math.max(2, Math.abs(x2 - x1));
    const rectH = Math.max(2, Math.abs(y2 - y1));

    ctx.save();
    ctx.fillStyle = fillColor;
    ctx.fillRect(left, top, rectW, rectH);

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(left, top, rectW, rectH);

    // Línea diagonal de referencia entre punto A y punto B
    ctx.beginPath();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    for (const [px, py] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
    }

    const sign = isPositive ? "+" : "-";
    const arrow = isPositive ? "▲" : "▼";
    const mainLabel = `${arrow} ${sign}$${Math.abs(diff).toFixed(2)} (${sign}${Math.abs(pct).toFixed(2)}%)`;
    const timeSpan = formatMeasurementTimeSpan(item.p1.x, item.p2.x);
    const subLabel = timeSpan
      ? `${formatUsd(item.p1.y)} → ${formatUsd(item.p2.y)} · ${timeSpan}`
      : `${formatUsd(item.p1.y)} → ${formatUsd(item.p2.y)}`;

    ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
    const w1 = ctx.measureText(mainLabel).width;
    ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
    const w2 = ctx.measureText(subLabel).width;

    const boxW = Math.max(w1, w2) + 22;
    const boxH = 44;
    const rawCenterX = (x1 + x2) / 2;
    const clampedX = Math.min(
      Math.max(rawCenterX - boxW / 2, chartArea.left + 8),
      chartArea.right - boxW - 8
    );
    const preferredY = top - boxH - 10;
    const clampedY =
      preferredY >= chartArea.top + 6
        ? preferredY
        : Math.min(top + rectH + 10, chartArea.bottom - boxH - 8);

    drawRoundedRect(ctx, clampedX, clampedY, boxW, boxH, 8);
    ctx.fillStyle = strokeColor;
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(mainLabel, clampedX + boxW / 2, clampedY + 15);
    ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(subLabel, clampedX + boxW / 2, clampedY + 32);
    ctx.restore();
  }

  function renderTrendLine(ctx, chartArea, scales, item, palette) {
    const x1 = scales.x.getPixelForValue(item.p1.x);
    const y1 = scales.y.getPixelForValue(item.p1.y);
    const x2 = scales.x.getPixelForValue(item.p2.x);
    const y2 = scales.y.getPixelForValue(item.p2.y);

    ctx.save();
    ctx.strokeStyle = palette.drawLine;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    for (const [px, py, priceVal] of [
      [x1, y1, item.p1.y],
      [x2, y2, item.p2.y],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.drawLine;
      ctx.fill();

      const label = formatUsd(priceVal);
      ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
      const padX = 6;
      const w = ctx.measureText(label).width + padX * 2;
      const h = 20;
      const bx = Math.min(Math.max(px - w / 2, chartArea.left + 4), chartArea.right - w - 4);
      const by = py - h - 8 >= chartArea.top + 4 ? py - h - 8 : py + 8;

      drawRoundedRect(ctx, bx, by, w, h, 5);
      ctx.fillStyle = palette.drawLineTextBg;
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx + w / 2, by + h / 2);
    }
    ctx.restore();
  }

  function renderNote(ctx, chartArea, scales, item, palette) {
    const px = scales.x.getPixelForValue(item.p1.x);
    const py = scales.y.getPixelForValue(item.p1.y);

    ctx.save();
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    const text = item.text || "Nota";
    const textWidth = ctx.measureText(text).width;
    const boxW = textWidth + 20;
    const boxH = 30;

    const placeBelow = py - boxH - 22 < chartArea.top + 4;
    const stemEndY = placeBelow ? py + 22 : py - 22;
    const bx = Math.min(
      Math.max(px - boxW / 2, chartArea.left + 6),
      chartArea.right - boxW - 6
    );
    const by = placeBelow ? stemEndY : stemEndY - boxH;

    // Punto ancla y tallo conector
    ctx.strokeStyle = palette.noteBorder;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, stemEndY);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.noteBorder;
    ctx.fill();

    drawRoundedRect(ctx, bx, by, boxW, boxH, 8);
    ctx.fillStyle = palette.noteBg;
    ctx.fill();
    ctx.strokeStyle = palette.noteBorder;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = palette.noteText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, bx + boxW / 2, by + boxH / 2);
    ctx.restore();
  }

  const brentAnnotationsPlugin = {
    id: "brentAnnotations",
    afterDatasetsDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!chartArea || !scales.x || !scales.y) return;

      const palette = getThemePalette();
      const saved = getDrawingsForRange(state.range);
      const allItems = state.draftDrawing ? [...saved, state.draftDrawing] : saved;
      if (allItems.length === 0) return;

      ctx.save();
      ctx.beginPath();
      ctx.rect(
        chartArea.left,
        chartArea.top,
        chartArea.right - chartArea.left,
        chartArea.bottom - chartArea.top
      );
      ctx.clip();

      for (const item of allItems) {
        if (item.type === "measure" && item.p2) {
          renderMeasurement(ctx, chartArea, scales, item, palette);
        } else if (item.type === "line" && item.p2) {
          renderTrendLine(ctx, chartArea, scales, item, palette);
        } else if (item.type === "note") {
          renderNote(ctx, chartArea, scales, item, palette);
        }
      }

      ctx.restore();
    },
  };

  function buildChartDatasets(data, palette) {
    const series = data.series;
    const forecast = state.showForecast && Array.isArray(data.forecast) ? data.forecast : [];

    const rawTimestamps = [
      ...series.map((pt) => pt.timestamp),
      ...forecast.map((pt) => pt.timestamp),
    ];

    const pricePoints = series.map((pt, idx) => ({ x: idx, y: pt.price }));
    const trendPoints = series.map((pt, idx) => ({ x: idx, y: pt.trend }));

    let forecastPoints = [];
    if (forecast.length > 0) {
      const lastIdx = series.length - 1;
      forecastPoints = [
        { x: lastIdx, y: series[lastIdx].price },
        ...forecast.map((pt, fIdx) => ({ x: lastIdx + 1 + fIdx, y: pt.projected_price })),
      ];
    }

    const ctx = elements.chartCanvas.getContext("2d");
    const gradient = ctx.createLinearGradient(0, 0, 0, 400);
    gradient.addColorStop(0, palette.priceFillTop);
    gradient.addColorStop(1, palette.priceFillBottom);

    const datasets = [
      {
        label: "Precio Brent",
        data: pricePoints,
        borderColor: palette.priceLine,
        backgroundColor: gradient,
        fill: true,
        borderWidth: 2.5,
        pointRadius: 0,
        pointHoverRadius: 5,
        pointHoverBackgroundColor: palette.priceLine,
        tension: 0.16,
      },
    ];

    if (state.showTrend) {
      datasets.push({
        label: "Tendencia",
        data: trendPoints,
        borderColor: palette.trendLine,
        backgroundColor: "transparent",
        fill: false,
        borderWidth: 2.2,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.25,
      });
    }

    if (state.showForecast && forecastPoints.length > 0) {
      datasets.push({
        label: "Proyección",
        data: forecastPoints,
        borderColor: palette.forecastLine,
        backgroundColor: "transparent",
        fill: false,
        borderWidth: 2.4,
        borderDash: [7, 6],
        pointRadius: (context) => (context.dataIndex === 0 ? 0 : 2.5),
        pointHoverRadius: 5,
        pointBackgroundColor: palette.forecastLine,
        tension: 0.1,
      });
    }

    return { datasets, rawTimestamps, seriesLength: series.length };
  }

  function computeBounds(data) {
    const forecast = state.showForecast && Array.isArray(data.forecast) ? data.forecast : [];
    const totalPoints = data.series.length + forecast.length;
    const allPrices = [
      ...data.series.map((pt) => pt.price),
      ...data.series.map((pt) => pt.trend),
      ...forecast.map((pt) => pt.projected_price),
    ].filter((v) => typeof v === "number" && Number.isFinite(v));

    const minVal = Math.min(...allPrices);
    const maxVal = Math.max(...allPrices);
    const span = Math.max(0.8, maxVal - minVal);
    const pad = span * 0.1;

    return {
      xMin: 0,
      xMax: Math.max(1, totalPoints - 1) + Math.max(0.4, totalPoints * 0.02),
      yMin: Math.max(0, Number((minVal - pad).toFixed(2))),
      yMax: Number((maxVal + pad).toFixed(2)),
      totalPoints,
    };
  }

  function syncZoomToolState() {
    if (!state.chart?.options?.plugins?.zoom) return;
    state.chart.options.plugins.zoom.pan.enabled = state.activeTool === "pan";
    state.chart.update("none");
  }

  function refreshChartTheme() {
    if (!state.chart || !state.lastData) return;
    const palette = getThemePalette();
    const { datasets } = buildChartDatasets(state.lastData, palette);
    state.chart.data.datasets = datasets;

    const opts = state.chart.options;
    opts.scales.x.ticks.color = palette.tickColor;
    opts.scales.y.ticks.color = palette.tickColor;
    opts.scales.y.grid.color = palette.gridColor;
    opts.plugins.tooltip.backgroundColor = palette.tooltipBg;
    opts.plugins.tooltip.borderColor = palette.tooltipBorder;
    state.chart.update("none");
  }

  function renderChart(data, { preserveViewport = false } = {}) {
    if (!data || !Array.isArray(data.series) || data.series.length === 0) {
      return;
    }

    const palette = getThemePalette();
    const { datasets, rawTimestamps, seriesLength } = buildChartDatasets(data, palette);
    state.rawTimestamps = rawTimestamps;

    const canReuseChart =
      preserveViewport && state.chart && state.chartRange === data.range;

    if (canReuseChart) {
      state.chart.data.datasets = datasets;
      state.chart.update("none");
      return;
    }

    const bounds = computeBounds(data);
    const ctx = elements.chartCanvas.getContext("2d");

    if (state.chart) {
      state.chart.destroy();
    }

    state.chartRange = data.range;
    state.chart = new Chart(ctx, {
      type: "line",
      data: {
        datasets,
      },
      plugins: [brentAnnotationsPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: {
          duration: 200,
        },
        interaction: {
          mode: "nearest",
          axis: "x",
          intersect: false,
        },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            enabled: true,
            backgroundColor: palette.tooltipBg,
            borderColor: palette.tooltipBorder,
            borderWidth: 1,
            titleColor: "#f8fafc",
            bodyColor: "#ffffff",
            titleFont: { size: 13, weight: "600" },
            bodyFont: { size: 14, weight: "600" },
            padding: 12,
            cornerRadius: 10,
            displayColors: true,
            filter: (item) => {
              if (item.dataset.label === "Proyección" && item.dataIndex === 0) {
                return false;
              }
              return item.parsed.y !== null;
            },
            callbacks: {
              title: (items) => {
                if (!items.length) return "";
                const idx = Math.round(items[0].parsed.x);
                return formatTooltipTimestamp(state.rawTimestamps[idx], data.range);
              },
              label: (item) => `${item.dataset.label}: ${formatUsd(item.parsed.y)} USD`,
            },
          },
          zoom: {
            limits: {
              x: {
                min: -Math.max(5, Math.round(bounds.totalPoints * 0.4)),
                max: bounds.totalPoints + Math.max(8, Math.round(bounds.totalPoints * 0.45)),
                minRange: 4,
              },
              y: {
                min: 0,
                max: Math.max(260, bounds.yMax * 2),
                minRange: 0.25,
              },
            },
            pan: {
              enabled: state.activeTool === "pan",
              mode: "xy",
            },
            zoom: {
              wheel: {
                enabled: true,
                speed: 0.08,
              },
              pinch: {
                enabled: true,
              },
              mode: "xy",
            },
          },
        },
        scales: {
          x: {
            type: "linear",
            min: bounds.xMin,
            max: bounds.xMax,
            grid: {
              display: false,
            },
            ticks: {
              color: palette.tickColor,
              font: { size: 13 },
              maxTicksLimit: 8,
              maxRotation: 0,
              callback: (value) => {
                const idx = Math.round(value);
                if (
                  Math.abs(value - idx) > 0.35 ||
                  idx < 0 ||
                  idx >= state.rawTimestamps.length
                ) {
                  return "";
                }
                return formatAxisLabel(state.rawTimestamps[idx], data.range);
              },
            },
          },
          y: {
            type: "linear",
            min: bounds.yMin,
            max: bounds.yMax,
            grid: {
              color: palette.gridColor,
            },
            ticks: {
              color: palette.tickColor,
              font: { size: 13 },
              callback: (value) => `$${Number(value).toFixed(2)}`,
            },
          },
        },
      },
    });
  }

  function getCanvasChartPoint(event) {
    if (!state.chart) return null;
    const { chartArea, scales } = state.chart;
    if (!chartArea || !scales.x || !scales.y) return null;

    const rect = elements.chartCanvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;

    if (
      px < chartArea.left ||
      px > chartArea.right ||
      py < chartArea.top ||
      py > chartArea.bottom
    ) {
      return null;
    }

    return {
      screenX: px,
      screenY: py,
      data: {
        x: scales.x.getValueForPixel(px),
        y: Math.max(0.01, scales.y.getValueForPixel(py)),
      },
    };
  }

  function updateCanvasCursor() {
    elements.chartCanvas.classList.remove("cursor-pan", "cursor-crosshair", "cursor-note");
    if (state.activeTool === "pan") {
      elements.chartCanvas.classList.add("cursor-pan");
    } else if (state.activeTool === "note") {
      elements.chartCanvas.classList.add("cursor-note");
    } else {
      elements.chartCanvas.classList.add("cursor-crosshair");
    }
  }

  function closeNotePopover() {
    state.pendingNotePoint = null;
    elements.notePopover.classList.add("hidden");
    elements.noteInput.value = "";
  }

  function cancelDraftDrawing() {
    state.draftDrawing = null;
    state.awaitingSecondClick = false;
    state.pointerDownScreen = null;
    if (state.chart) {
      state.chart.draw();
    }
  }

  function setActiveTool(toolName) {
    if (!TOOL_HINTS[toolName]) return;
    state.activeTool = toolName;
    cancelDraftDrawing();
    closeNotePopover();

    const buttons = elements.toolButtons.querySelectorAll(".tool-btn");
    buttons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tool === toolName);
    });

    elements.toolHint.textContent = TOOL_HINTS[toolName];
    updateCanvasCursor();
    syncZoomToolState();
  }

  function commitDraftDrawing(endPoint) {
    if (!state.draftDrawing) return;
    const finalized = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: state.draftDrawing.type,
      p1: state.draftDrawing.p1,
      p2: endPoint,
    };

    const list = getDrawingsForRange(state.range);
    list.push(finalized);
    saveDrawings(state.drawingsByRange);
    cancelDraftDrawing();
  }

  elements.chartCanvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (state.activeTool === "pan") return;

    const hit = getCanvasChartPoint(event);
    if (!hit) return;

    if (state.activeTool === "note") {
      state.pendingNotePoint = hit.data;
      elements.notePopover.classList.remove("hidden");
      elements.noteInput.value = "";
      elements.noteInput.focus();
      return;
    }

    if (state.activeTool === "measure" || state.activeTool === "line") {
      if (!state.awaitingSecondClick) {
        state.draftDrawing = {
          type: state.activeTool,
          p1: hit.data,
          p2: hit.data,
        };
        state.pointerDownScreen = { x: hit.screenX, y: hit.screenY };
      } else {
        commitDraftDrawing(hit.data);
      }
    }
  });

  elements.chartCanvas.addEventListener("pointermove", (event) => {
    if (!state.draftDrawing) return;
    const hit = getCanvasChartPoint(event);
    if (!hit) return;
    state.draftDrawing.p2 = hit.data;
    if (state.chart) {
      state.chart.draw();
    }
  });

  elements.chartCanvas.addEventListener("pointerup", (event) => {
    if (!state.draftDrawing || state.activeTool === "pan" || state.activeTool === "note") {
      return;
    }
    const hit = getCanvasChartPoint(event);
    if (!hit || !state.pointerDownScreen) {
      cancelDraftDrawing();
      return;
    }

    const movedPx = Math.hypot(
      hit.screenX - state.pointerDownScreen.x,
      hit.screenY - state.pointerDownScreen.y
    );

    if (movedPx >= 8) {
      commitDraftDrawing(hit.data);
    } else if (!state.awaitingSecondClick) {
      state.awaitingSecondClick = true;
    }
  });

  elements.chartCanvas.addEventListener("dblclick", () => {
    if (state.activeTool === "pan" && state.chart?.resetZoom) {
      state.chart.resetZoom();
    }
  });

  elements.notePopover.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = elements.noteInput.value.trim();
    if (!text || !state.pendingNotePoint) {
      closeNotePopover();
      return;
    }
    const list = getDrawingsForRange(state.range);
    list.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "note",
      p1: state.pendingNotePoint,
      text,
    });
    saveDrawings(state.drawingsByRange);
    closeNotePopover();
    if (state.chart) {
      state.chart.draw();
    }
  });

  elements.noteCancelBtn.addEventListener("click", closeNotePopover);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeNotePopover();
      cancelDraftDrawing();
    }
  });

  function setToolbarOpen(isOpen) {
    state.toolbarOpen = Boolean(isOpen);
    elements.chartToolsPanel.classList.toggle("hidden", !state.toolbarOpen);
    elements.toolbarToggleBtn.classList.toggle("active", state.toolbarOpen);
    elements.toolbarToggleBtn.setAttribute("aria-expanded", String(state.toolbarOpen));
    elements.toolbarToggleLabel.textContent = state.toolbarOpen
      ? "Ocultar herramientas"
      : "Herramientas";

    // Al cerrar la barra, volver a modo mover para evitar trazos accidentales.
    if (!state.toolbarOpen && state.activeTool !== "pan") {
      setActiveTool("pan");
    }
  }

  elements.toolbarToggleBtn.addEventListener("click", () => {
    setToolbarOpen(!state.toolbarOpen);
  });

  elements.toolButtons.addEventListener("click", (event) => {
    const btn = event.target.closest(".tool-btn");
    if (!btn) return;
    setActiveTool(btn.dataset.tool);
  });

  elements.zoomInBtn.addEventListener("click", () => {
    if (state.chart?.zoom) {
      state.chart.zoom(1.2);
    }
  });

  elements.zoomOutBtn.addEventListener("click", () => {
    if (state.chart?.zoom) {
      state.chart.zoom(0.82);
    }
  });

  elements.resetViewBtn.addEventListener("click", () => {
    if (state.chart?.resetZoom) {
      state.chart.resetZoom();
    }
  });

  elements.undoDrawBtn.addEventListener("click", () => {
    const list = getDrawingsForRange(state.range);
    if (list.length > 0) {
      list.pop();
      saveDrawings(state.drawingsByRange);
      if (state.chart) state.chart.draw();
    }
  });

  elements.clearDrawBtn.addEventListener("click", () => {
    state.drawingsByRange[state.range] = [];
    saveDrawings(state.drawingsByRange);
    cancelDraftDrawing();
    closeNotePopover();
    if (state.chart) state.chart.draw();
  });

  async function fetchBrentData({ silent = false } = {}) {
    if (state.activeController) {
      state.activeController.abort();
    }
    const controller = new AbortController();
    state.activeController = controller;

    if (!silent) {
      setLoading(true);
    }

    const url = `${API_BASE}/api/brent?range=${encodeURIComponent(state.range)}&include_forecast=${state.showForecast}`;

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        let detail = `Error del servidor (${response.status}).`;
        try {
          const errBody = await response.json();
          if (errBody && errBody.detail) {
            detail = errBody.detail;
          }
        } catch {
          // Mantener mensaje estándar si no hay JSON.
        }
        throw new Error(detail);
      }

      const data = await response.json();
      if (data.range !== state.range) {
        return;
      }
      state.lastData = data;
      hideError();
      updateSummary(data);
      elements.chartHeading.textContent = RANGE_TITLES[data.range] || "Evolución del Crudo Brent";
      renderChart(data, { preserveViewport: silent });
    } catch (error) {
      if (error.name === "AbortError") {
        return;
      }
      showError(error.message);
    } finally {
      if (state.activeController === controller) {
        state.activeController = null;
        setLoading(false);
      }
    }
  }

  function syncLivePolling() {
    if (state.liveTimerId !== null) {
      clearInterval(state.liveTimerId);
      state.liveTimerId = null;
    }

    if (state.range === "live") {
      state.liveTimerId = setInterval(() => {
        if (!document.hidden) {
          fetchBrentData({ silent: true });
        }
      }, LIVE_POLL_INTERVAL_MS);
    }
  }

  function selectRange(newRange) {
    if (!newRange || state.range === newRange) return;
    state.range = newRange;
    cancelDraftDrawing();
    closeNotePopover();

    const buttons = elements.rangeButtons.querySelectorAll(".range-btn");
    buttons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.range === newRange);
    });

    syncLivePolling();
    fetchBrentData();
  }

  elements.themeToggle.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  elements.rangeButtons.addEventListener("click", (event) => {
    const btn = event.target.closest(".range-btn");
    if (!btn) return;
    selectRange(btn.dataset.range);
  });

  elements.toggleTrend.addEventListener("change", () => {
    state.showTrend = elements.toggleTrend.checked;
    updateLegendVisibility();
    if (state.lastData) {
      renderChart(state.lastData, { preserveViewport: true });
    }
  });

  elements.toggleForecast.addEventListener("change", () => {
    state.showForecast = elements.toggleForecast.checked;
    updateLegendVisibility();
    if (state.showForecast && (!state.lastData || !state.lastData.forecast?.length)) {
      fetchBrentData();
    } else if (state.lastData) {
      renderChart(state.lastData, { preserveViewport: false });
    }
  });

  elements.retryBtn.addEventListener("click", () => {
    fetchBrentData();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.range === "live") {
      fetchBrentData({ silent: true });
    }
  });

  applyTheme(state.theme);
  updateCanvasCursor();
  updateLegendVisibility();
  fetchBrentData();
})();

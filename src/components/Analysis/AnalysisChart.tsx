import React, { useEffect, useRef } from 'react';
import type { Candle } from '../../types/trading';
import type { AnalysisSeries, KeyLevel, TradeSuggestion, FibInfo } from './types';

interface AnalysisChartProps {
  candles: Candle[];
  series: AnalysisSeries;
  levels: KeyLevel[];
  suggestion: TradeSuggestion;
  precision: number;
  symbol: string;
  timeframe: string;
  fib?: FibInfo | null;
}

// Solid deep-black palette — readable on a black canvas.
const COLORS = {
  bg: '#000000',
  grid: 'rgba(240, 240, 240, 0.08)',
  axisText: '#d8d0c0',
  up: '#3fa06a',
  down: '#d16070',
  ema20: '#cf9a3a',
  ema50: '#2f9aa6',
  ema200: '#7d9bc4',
  bb: 'rgba(148, 163, 184, 0.5)',
  bbFill: 'rgba(148, 163, 184, 0.08)',
  rsi: '#d2acba',
  adx: '#cf9a3a',
  macd: '#2f9aa6',
  macdSignal: '#cf9a3a',
  support: 'rgba(63, 160, 106, 0.75)',
  resistance: 'rgba(209, 96, 112, 0.7)',
  entry: 'rgba(47, 154, 166, 0.14)',
  entryLine: '#2f9aa6',
  sl: '#d16070',
  tp: '#3fa06a',
  fib: '#e0b050',
};

function fmt(value: number, precision: number): string {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

function fmtTime(ms: number, tf: string): string {
  const d = new Date(ms);
  if (tf === '1d') return `${d.getMonth() + 1}/${d.getDate()}`;
  if (tf === '4h') return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}h`;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const AnalysisChart: React.FC<AnalysisChartProps> = ({
  candles,
  series,
  levels,
  suggestion,
  precision,
  symbol,
  timeframe,
  fib,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const rafRef = useRef<number>(0);
  const drawRef = useRef<() => void>(() => {});
  const dataRef = useRef({ candles, series, levels, suggestion, precision, symbol, timeframe, fib });
  dataRef.current = { candles, series, levels, suggestion, precision, symbol, timeframe, fib };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const draw = () => {
      const { width, height } = sizeRef.current;
      if (width <= 0 || height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { candles, series, levels, suggestion, precision, symbol, timeframe, fib } = dataRef.current;
      const n = candles.length;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = COLORS.bg;
      ctx.fillRect(0, 0, width, height);
      if (n < 2) return;

      const padRight = 62;
      const padTop = 22;
      const padBottom = 18;
      const gap = 8;
      const plotW = width - padRight - 8;
      const usableH = height - padTop - padBottom;
      const priceH = Math.round(usableH * 0.62);
      const rsiH = Math.round(usableH * 0.17);
      const macdH = usableH - priceH - rsiH - gap * 2;
      const priceTop = padTop;
      const rsiTop = priceTop + priceH + gap;
      const macdTop = rsiTop + rsiH + gap;

      const xAt = (i: number) => 8 + ((i + 0.5) / n) * plotW;
      const candleW = Math.max(1.5, (plotW / n) * 0.62);

      // ---- price scale (include bands + suggestion levels so lines stay visible)
      let pMin = Infinity;
      let pMax = -Infinity;
      for (const c of candles) {
        pMin = Math.min(pMin, c.low);
        pMax = Math.max(pMax, c.high);
      }
      for (const arr of [series.bbUpper, series.bbLower]) {
        for (const v of arr) {
          if (v !== null) {
            pMin = Math.min(pMin, v);
            pMax = Math.max(pMax, v);
          }
        }
      }
      const extra = [
        suggestion.stopLoss, suggestion.takeProfit1, suggestion.entryLow, suggestion.entryHigh,
        ...(fib ? fib.levels.map((l) => l.price) : []),
      ];
      for (const v of extra) {
        if (v !== null && Number.isFinite(v)) {
          // Only expand the scale modestly so distant targets don't squash candles
          const mid = (pMin + pMax) / 2;
          const span = pMax - pMin || mid * 0.01;
          if (v > mid - span * 1.2 && v < mid + span * 1.2) {
            pMin = Math.min(pMin, v);
            pMax = Math.max(pMax, v);
          }
        }
      }
      const pPad = (pMax - pMin) * 0.06 || pMax * 0.01;
      pMin -= pPad;
      pMax += pPad;
      const yPrice = (v: number) => priceTop + ((pMax - v) / (pMax - pMin)) * priceH;

      // ---- grid + price labels
      ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textBaseline = 'middle';
      for (let g = 0; g <= 4; g++) {
        const y = priceTop + (priceH / 4) * g;
        const val = pMax - ((pMax - pMin) / 4) * g;
        ctx.strokeStyle = COLORS.grid;
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(8 + plotW, y);
        ctx.stroke();
        ctx.fillStyle = COLORS.axisText;
        ctx.textAlign = 'left';
        ctx.fillText(fmt(val, precision), 8 + plotW + 6, y);
      }

      // ---- Bollinger band fill
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i++) {
        const u = series.bbUpper[i];
        if (u === null) continue;
        const x = xAt(i);
        if (!started) {
          ctx.moveTo(x, yPrice(u));
          started = true;
        } else ctx.lineTo(x, yPrice(u));
      }
      for (let i = n - 1; i >= 0; i--) {
        const l = series.bbLower[i];
        if (l === null) continue;
        ctx.lineTo(xAt(i), yPrice(l));
      }
      if (started) {
        ctx.closePath();
        ctx.fillStyle = COLORS.bbFill;
        ctx.fill();
      }

      const drawLine = (arr: (number | null)[], color: string, yFn: (v: number) => number, lineWidth = 1.2, dash: number[] = []) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let s = false;
        for (let i = 0; i < n; i++) {
          const v = arr[i];
          if (v === null) continue;
          const x = xAt(i);
          const y = yFn(v);
          if (!s) {
            ctx.moveTo(x, y);
            s = true;
          } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };

      drawLine(series.bbUpper, COLORS.bb, yPrice, 1, [3, 3]);
      drawLine(series.bbLower, COLORS.bb, yPrice, 1, [3, 3]);

      // ---- candles
      for (let i = 0; i < n; i++) {
        const c = candles[i];
        const x = xAt(i);
        const up = c.close >= c.open;
        ctx.strokeStyle = up ? COLORS.up : COLORS.down;
        ctx.fillStyle = up ? COLORS.up : COLORS.down;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yPrice(c.high));
        ctx.lineTo(x, yPrice(c.low));
        ctx.stroke();
        const yO = yPrice(c.open);
        const yC = yPrice(c.close);
        const bodyH = Math.max(1, Math.abs(yC - yO));
        ctx.fillRect(x - candleW / 2, Math.min(yO, yC), candleW, bodyH);
      }

      // ---- EMAs
      drawLine(series.ema20, COLORS.ema20, yPrice, 1.3);
      drawLine(series.ema50, COLORS.ema50, yPrice, 1.3);
      drawLine(series.ema200, COLORS.ema200, yPrice, 1.5);

      // ---- support / resistance
      for (const lvl of levels) {
        if (lvl.price < pMin || lvl.price > pMax) continue;
        const y = yPrice(lvl.price);
        ctx.strokeStyle = lvl.type === 'SUPPORT' ? COLORS.support : COLORS.resistance;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(8 + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = lvl.type === 'SUPPORT' ? COLORS.up : COLORS.down;
        ctx.textAlign = 'left';
        ctx.fillText(lvl.type === 'SUPPORT' ? 'S' : 'R', 10, y - 6);
      }

      // ---- Fibonacci retracement (thin dotted amber; golden zone emphasized)
      if (fib) {
        ctx.font = '8px "JetBrains Mono", monospace';
        for (const l of fib.levels) {
          if (l.price < pMin || l.price > pMax) continue;
          const golden = l.ratio === 0.5 || l.ratio === 0.618;
          const y = yPrice(l.price);
          ctx.strokeStyle = COLORS.fib;
          ctx.globalAlpha = golden ? 0.75 : 0.35;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(8, y);
          ctx.lineTo(8 + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.fillStyle = COLORS.fib;
          ctx.textAlign = 'left';
          ctx.fillText(l.ratio.toString(), 30, y - 3);
        }
      }

      // ---- suggestion overlay: entry zone, SL, TP1
      const hLine = (v: number, color: string, label: string, dash: number[] = [5, 4]) => {
        if (v < pMin || v > pMax) return;
        const y = yPrice(v);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(8 + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.textAlign = 'right';
        ctx.fillText(`${label} ${fmt(v, precision)}`, 8 + plotW - 4, y - 7);
      };
      if (suggestion.signal !== 'NEUTRAL') {
        if (suggestion.entryLow !== null && suggestion.entryHigh !== null) {
          const y1 = yPrice(Math.min(suggestion.entryHigh, pMax));
          const y2 = yPrice(Math.max(suggestion.entryLow, pMin));
          ctx.fillStyle = COLORS.entry;
          ctx.fillRect(8, Math.min(y1, y2), plotW, Math.abs(y2 - y1));
          hLine((suggestion.entryLow + suggestion.entryHigh) / 2, COLORS.entryLine, 'ENTRY', [2, 3]);
        }
        if (suggestion.stopLoss !== null) hLine(suggestion.stopLoss, COLORS.sl, 'SL');
        if (suggestion.takeProfit1 !== null) hLine(suggestion.takeProfit1, COLORS.tp, 'TP1');
        if (suggestion.takeProfit2 !== null) hLine(suggestion.takeProfit2, COLORS.tp, 'TP2', [2, 4]);
      }

      // ---- live last-price line + axis tag (moves with every tick)
      {
        const lc = candles[n - 1];
        const lp = lc.close;
        if (lp >= pMin && lp <= pMax) {
          const y = yPrice(lp);
          const col = lc.close >= lc.open ? COLORS.up : COLORS.down;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(8, y);
          ctx.lineTo(8 + plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          const tag = fmt(lp, precision);
          ctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
          const tw = Math.min(ctx.measureText(tag).width + 8, padRight - 4);
          ctx.fillStyle = col;
          ctx.fillRect(8 + plotW + 2, y - 8, tw, 16);
          ctx.fillStyle = '#000000';
          ctx.textAlign = 'left';
          ctx.fillText(tag, 8 + plotW + 6, y);
          // glowing dot on the forming candle
          ctx.beginPath();
          ctx.arc(xAt(n - 1), y, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
        }
      }

      // ---- RSI pane
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(8, rsiTop, plotW, rsiH);
      const yRsi = (v: number) => rsiTop + ((100 - v) / 100) * rsiH;
      for (const guide of [30, 70]) {
        ctx.strokeStyle = 'rgba(192, 38, 211, 0.25)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(8, yRsi(guide));
        ctx.lineTo(8 + plotW, yRsi(guide));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.axisText;
        ctx.textAlign = 'left';
        ctx.fillText(String(guide), 8 + plotW + 6, yRsi(guide));
      }
      drawLine(series.rsi, COLORS.rsi, yRsi, 1.3);
      // ADX overlay (same 0–100 scale) with the 25 "strong trend" guide.
      if (series.adx && series.adx.some((v) => v !== null)) {
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.3)';
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(8, yRsi(25));
        ctx.lineTo(8 + plotW, yRsi(25));
        ctx.stroke();
        ctx.setLineDash([]);
        drawLine(series.adx, COLORS.adx, yRsi, 1.1);
      }
      ctx.fillStyle = COLORS.rsi;
      ctx.textAlign = 'left';
      const lastRsi = [...series.rsi].reverse().find((v) => v !== null);
      const lastAdx = series.adx ? [...series.adx].reverse().find((v) => v !== null) : null;
      ctx.fillText(`RSI ${lastRsi != null ? lastRsi.toFixed(1) : '—'}`, 12, rsiTop + 9);
      if (lastAdx != null) {
        ctx.fillStyle = COLORS.adx;
        ctx.fillText(`ADX ${lastAdx.toFixed(0)}`, 90, rsiTop + 9);
      }

      // ---- MACD pane
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(8, macdTop, plotW, macdH);
      let mMax = 1e-9;
      for (const arr of [series.macd, series.macdSignal, series.macdHist]) {
        for (const v of arr) if (v !== null) mMax = Math.max(mMax, Math.abs(v));
      }
      const yMacd = (v: number) => macdTop + ((mMax - v) / (2 * mMax)) * macdH;
      ctx.strokeStyle = 'rgba(100,116,139,0.25)';
      ctx.beginPath();
      ctx.moveTo(8, yMacd(0));
      ctx.lineTo(8 + plotW, yMacd(0));
      ctx.stroke();
      for (let i = 0; i < n; i++) {
        const h = series.macdHist[i];
        if (h === null) continue;
        const x = xAt(i);
        const y0 = yMacd(0);
        const y1 = yMacd(h);
        ctx.fillStyle = h >= 0 ? 'rgba(5,150,105,0.55)' : 'rgba(220,38,38,0.55)';
        ctx.fillRect(x - candleW / 2, Math.min(y0, y1), candleW, Math.max(1, Math.abs(y1 - y0)));
      }
      drawLine(series.macd, COLORS.macd, yMacd, 1.2);
      drawLine(series.macdSignal, COLORS.macdSignal, yMacd, 1.2);
      ctx.fillStyle = COLORS.macd;
      ctx.textAlign = 'left';
      ctx.fillText('MACD 12/26/9', 12, macdTop + 9);

      // ---- time axis + header
      ctx.fillStyle = COLORS.axisText;
      ctx.textAlign = 'center';
      const ticks = Math.max(3, Math.min(7, Math.floor(plotW / 90)));
      for (let t = 0; t <= ticks; t++) {
        const i = Math.min(n - 1, Math.round((t / ticks) * (n - 1)));
        ctx.fillText(fmtTime(candles[i].time, timeframe), xAt(i), height - padBottom / 2);
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = '#eae4d8';
      ctx.font = 'bold 11px "Plus Jakarta Sans", ui-sans-serif, sans-serif';
      ctx.fillText(`${symbol} · ${timeframe}`, 10, 11);
      ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
      const lastC = candles[n - 1];
      ctx.fillStyle = lastC.close >= lastC.open ? COLORS.up : COLORS.down;
      ctx.textAlign = 'right';
      ctx.fillText(fmt(lastC.close, precision), width - 8, 11);
    };

    drawRef.current = draw;

    const schedule = () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(draw);
    };

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w !== sizeRef.current.width || h !== sizeRef.current.height) {
          sizeRef.current = { width: w, height: h };
          schedule();
        }
      }
    });
    ro.observe(wrap);
    const rect = wrap.getBoundingClientRect();
    sizeRef.current = { width: Math.floor(rect.width), height: Math.floor(rect.height) };
    schedule();

    return () => {
      ro.disconnect();
      cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Redraw when data changes (draw reads the latest values from dataRef)
  useEffect(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => drawRef.current());
  }, [candles, series, levels, suggestion, precision, symbol, timeframe]);

  return (
    <div className="relative w-full h-[380px] sm:h-[440px] rounded-xl overflow-hidden border border-slate-300 bg-white">
      <div ref={wrapRef} className="absolute inset-0">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>
      <div className="absolute bottom-6 left-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] font-mono pointer-events-none bg-white/80 rounded px-1.5 py-0.5">
        <span style={{ color: '#f3c870' }}>EMA20</span>
        <span style={{ color: '#93e1ea' }}>EMA50</span>
        <span style={{ color: '#a9c1e1' }}>EMA200</span>
        <span className="text-slate-600">BB(20,2)</span>
        <span className="text-emerald-700">S</span>
        <span className="text-rose-700">R</span>
        <span style={{ color: '#f3c870' }}>FIB</span>
      </div>
    </div>
  );
};

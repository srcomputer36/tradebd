import { useEffect, useState } from 'react';
import type { Candle } from '../../types/trading';
import type { AnalysisSeries, FullAnalysis } from './types';
import { calculateRSI, calculateMACD, calculateADX } from '../../utils/indicators';

/**
 * Live tick overlay for the analysis chart.
 *
 * The server analysis (signal, levels, factors) stays authoritative and is
 * refreshed on its normal cycle. Between server refreshes this hook streams
 * small ticks into the LAST candle of the simulated demo feed so the chart,
 * price tag and indicator tails visibly move — the same way the paper-trading
 * simulator animates its demo market.
 *
 * For `dataSource === 'live'` no ticks are fabricated: the dashboard polls the
 * server every minute instead, and this hook only exposes the latest price.
 */

export interface LiveAnalysisState {
  candles: Candle[];
  series: AnalysisSeries;
  nextCandleAt: number;
  price: number;
  prevPrice: number;
  tickAt: number;
}

const TICK_MS = 1200;

const TF_MS: Record<string, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

function round(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

/** Drop the oldest element of every series array (a new candle rolled in). */
function shiftSeries(s: AnalysisSeries): AnalysisSeries {
  const out = {} as AnalysisSeries;
  (Object.keys(s) as (keyof AnalysisSeries)[]).forEach((k) => {
    out[k] = s[k].slice(1);
  });
  return out;
}

/**
 * Refresh only the LAST value of each indicator series; history stays exactly
 * as the server computed it.
 * - EMAs use the exact recursive step from the previous (server) value, so
 *   EMA200 keeps working even though the chart window holds < 200 candles.
 * - Bollinger is recomputed from the last 20 closes (exact).
 * - RSI / MACD / ADX are recomputed over the chart window; after 150+ bars of
 *   Wilder/EMA smoothing the seed difference vs the server's longer history
 *   is far below display precision.
 */
function updateTails(candles: Candle[], base: AnalysisSeries): AnalysisSeries {
  const n = candles.length;
  const close = candles[n - 1].close;
  const tail = (arr: (number | null)[], v: number | null): (number | null)[] => {
    const a = arr.slice();
    a[n - 1] = v;
    return a;
  };
  const emaStep = (arr: (number | null)[], period: number): (number | null)[] => {
    const prev = n >= 2 ? arr[n - 2] : null;
    if (prev === null || prev === undefined) return tail(arr, arr[n - 1] ?? null);
    const k = 2 / (period + 1);
    return tail(arr, close * k + prev * (1 - k));
  };

  let bbU: number | null = null;
  let bbM: number | null = null;
  let bbL: number | null = null;
  if (n >= 20) {
    const win = candles.slice(n - 20).map((c) => c.close);
    const sma = win.reduce((s, v) => s + v, 0) / 20;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - sma) * (v - sma), 0) / 20);
    bbM = sma;
    bbU = sma + 2 * sd;
    bbL = sma - 2 * sd;
  }

  const rsi = calculateRSI(candles, 14);
  const macd = calculateMACD(candles);
  const adx = calculateADX(candles, 14);

  return {
    ema20: emaStep(base.ema20, 20),
    ema50: emaStep(base.ema50, 50),
    ema200: emaStep(base.ema200, 200),
    bbUpper: tail(base.bbUpper, bbU),
    bbMiddle: tail(base.bbMiddle, bbM),
    bbLower: tail(base.bbLower, bbL),
    rsi: tail(base.rsi, rsi[n - 1] ?? null),
    macd: tail(base.macd, macd.macd[n - 1] ?? null),
    macdSignal: tail(base.macdSignal, macd.signal[n - 1] ?? null),
    macdHist: tail(base.macdHist, macd.histogram[n - 1] ?? null),
    adx: tail(base.adx, adx.adx[n - 1] ?? null),
    plusDI: tail(base.plusDI, adx.plusDI[n - 1] ?? null),
    minusDI: tail(base.minusDI, adx.minusDI[n - 1] ?? null),
  };
}

function applyTick(prev: LiveAnalysisState, tfMs: number, precision: number, volatility: number): LiveAnalysisState {
  const now = Date.now();
  const candles = prev.candles.slice();
  const last = candles[candles.length - 1];
  // Same random-walk shape as the simulator's simulateTick (slight upward bias).
  const change = (Math.random() - 0.495) * volatility;
  const newPrice = Math.max(round(last.close * (1 + change), precision), last.close * 0.5);

  let base = prev.series;
  let nextCandleAt = prev.nextCandleAt;

  if (now >= nextCandleAt) {
    // Roll a fresh candle aligned to the timeframe grid; keep window length.
    const fresh: Candle = {
      time: last.time + tfMs,
      open: last.close,
      high: Math.max(last.close, newPrice),
      low: Math.min(last.close, newPrice),
      close: newPrice,
      volume: Math.round(Math.random() * 25 + 5),
    };
    candles.push(fresh);
    candles.shift();
    base = shiftSeries(base);
    nextCandleAt = fresh.time + tfMs;
  } else {
    candles[candles.length - 1] = {
      ...last,
      close: newPrice,
      high: Math.max(last.high, newPrice),
      low: Math.min(last.low, newPrice),
      volume: last.volume + Math.round(Math.random() * 6 + 1),
    };
  }

  return {
    candles,
    series: updateTails(candles, base),
    nextCandleAt,
    price: newPrice,
    prevPrice: last.close,
    tickAt: now,
  };
}

export function useLiveAnalysis(detail: FullAnalysis | null): LiveAnalysisState | null {
  const [live, setLive] = useState<LiveAnalysisState | null>(null);

  useEffect(() => {
    if (!detail || detail.candles.length < 2) {
      setLive(null);
      return;
    }
    const lastClose = detail.candles[detail.candles.length - 1].close;
    setLive({
      candles: detail.candles,
      series: detail.series,
      nextCandleAt: detail.nextCandleAt,
      price: lastClose,
      prevPrice: lastClose,
      tickAt: detail.at,
    });

    // Never fabricate ticks on top of real exchange data — the dashboard
    // polls the server every minute for live feeds instead.
    if (detail.dataSource !== 'simulated') return;

    const tfMs = TF_MS[detail.timeframe] ?? 60 * 60_000;
    const precision = detail.asset.precision;
    const volatility = detail.asset.category === 'forex' ? 0.0003 : 0.0015;
    const timer = setInterval(() => {
      if (document.hidden) return; // save CPU while the tab is in background
      setLive((prev) => (prev ? applyTick(prev, tfMs, precision, volatility) : prev));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [detail]);

  return live;
}

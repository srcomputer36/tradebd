/**
 * Tradebd — AI Market Analysis engine (server-side)
 *
 * Fetches real market candles (Binance for crypto, Twelve Data for forex),
 * computes technical indicators, and produces structured trade suggestions
 * via Gemini AI (when GEMINI_API_KEY is set) or a deterministic rule engine.
 *
 * All API keys stay on the server. Responses are cached and rate-limited
 * to control external API cost. When live data is unreachable the engine
 * falls back to clearly-labelled simulated candles so the UI keeps working.
 */
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  calculateEMA,
  calculateRSI,
  calculateBollingerBands,
  calculateMACD,
  calculateATR,
  calculateADX,
  detectKeyLevels,
  type KeyLevel,
} from './src/utils/indicators';
import type { Candle } from './src/types/trading';
import {
  registerAnalysisAuthRoutes,
  requireAnalysisAdmin,
  requireAnalysisCsrf,
} from './server-analysis-auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ */
/* Asset & timeframe whitelist                                         */
/* ------------------------------------------------------------------ */

export interface AnalysisAsset {
  id: string;
  symbol: string;
  name: string;
  nameBn: string;
  category: 'crypto' | 'forex';
  binance?: string;
  twelveData?: string;
  basePrice: number;
  precision: number;
  volatility: number; // per-candle simulated volatility fraction
}

const ANALYSIS_ASSETS: AnalysisAsset[] = [
  { id: 'btc-usdt', symbol: 'BTC/USDT', name: 'Bitcoin', nameBn: 'বিটকয়েন', category: 'crypto', binance: 'BTCUSDT', basePrice: 67450, precision: 2, volatility: 0.0045 },
  { id: 'eth-usdt', symbol: 'ETH/USDT', name: 'Ethereum', nameBn: 'ইথেরিয়াম', category: 'crypto', binance: 'ETHUSDT', basePrice: 3480, precision: 2, volatility: 0.005 },
  { id: 'sol-usdt', symbol: 'SOL/USDT', name: 'Solana', nameBn: 'সোলানা', category: 'crypto', binance: 'SOLUSDT', basePrice: 178.5, precision: 2, volatility: 0.007 },
  { id: 'bnb-usdt', symbol: 'BNB/USDT', name: 'BNB', nameBn: 'বিএনবি', category: 'crypto', binance: 'BNBUSDT', basePrice: 595.2, precision: 2, volatility: 0.004 },
  { id: 'xrp-usdt', symbol: 'XRP/USDT', name: 'XRP', nameBn: 'এক্সআরপি', category: 'crypto', binance: 'XRPUSDT', basePrice: 0.624, precision: 4, volatility: 0.006 },
  { id: 'eur-usd', symbol: 'EUR/USD', name: 'Euro / US Dollar', nameBn: 'ইউরো / ইউএস ডলার', category: 'forex', twelveData: 'EUR/USD', basePrice: 1.0842, precision: 5, volatility: 0.0009 },
  { id: 'gbp-usd', symbol: 'GBP/USD', name: 'Pound / US Dollar', nameBn: 'পাউন্ড / ইউএস ডলার', category: 'forex', twelveData: 'GBP/USD', basePrice: 1.2718, precision: 5, volatility: 0.0011 },
  { id: 'usd-jpy', symbol: 'USD/JPY', name: 'US Dollar / Yen', nameBn: 'ইউএস ডলার / ইয়েন', category: 'forex', twelveData: 'USD/JPY', basePrice: 151.42, precision: 3, volatility: 0.001 },
  { id: 'xau-usd', symbol: 'XAU/USD', name: 'Gold', nameBn: 'স্বর্ণ (গোল্ড)', category: 'forex', twelveData: 'XAU/USD', basePrice: 2385.4, precision: 2, volatility: 0.0022 },
];

const SCAN_ASSET_IDS = ['btc-usdt', 'eth-usdt', 'sol-usdt', 'eur-usd', 'gbp-usd', 'xau-usd'];

const TIMEFRAMES: Record<string, { ms: number; binance: string; twelveData: string; label: string }> = {
  '5m': { ms: 5 * 60_000, binance: '5m', twelveData: '5min', label: '5 min' },
  '15m': { ms: 15 * 60_000, binance: '15m', twelveData: '15min', label: '15 min' },
  '1h': { ms: 60 * 60_000, binance: '1h', twelveData: '1h', label: '1 hour' },
  '4h': { ms: 4 * 60 * 60_000, binance: '4h', twelveData: '4h', label: '4 hours' },
  '1d': { ms: 24 * 60 * 60_000, binance: '1d', twelveData: '1day', label: '1 day' },
  // Internal only (higher-timeframe confluence for the 1d view; not in the UI list)
  '1w': { ms: 7 * 24 * 60 * 60_000, binance: '1w', twelveData: '1week', label: '1 week' },
};

// Higher timeframe used for trend confluence ("trade with the bigger trend").
const HTF_MAP: Record<string, string | null> = {
  '5m': '15m',
  '15m': '1h',
  '1h': '4h',
  '4h': '1d',
  '1d': '1w',
  '1w': null,
};

const CANDLE_COUNT = 300;
const CHART_CANDLES = 180;
const CACHE_TTL_MS = 3 * 60_000;
const FORCE_MIN_AGE_MS = 30_000;

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value: number, precision: number): number {
  const f = Math.pow(10, precision);
  return Math.round(value * f) / f;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Market data: live fetch with circuit breaker + simulated fallback   */
/* ------------------------------------------------------------------ */

// When outbound market APIs are unreachable (e.g. sandboxed preview or host
// firewall), stop hammering them for a while and serve simulated data.
let liveFetchBlockedUntil = 0;

interface CandleFetchResult {
  candles: Candle[];
  dataSource: 'live' | 'simulated';
  note?: string;
}

function parseBinanceKlines(raw: unknown): Candle[] | null {
  if (!Array.isArray(raw)) return null;
  const candles: Candle[] = [];
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 6) continue;
    const time = Number(k[0]);
    const open = Number(k[1]);
    const high = Number(k[2]);
    const low = Number(k[3]);
    const close = Number(k[4]);
    const volume = Number(k[5]);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  return candles.length >= 60 ? candles : null;
}

function parseTwelveData(json: any): Candle[] | null {
  const values = json?.values;
  if (!Array.isArray(values)) return null;
  const candles: Candle[] = [];
  for (const v of values) {
    const time = Date.parse(String(v.datetime) + 'Z');
    const open = Number(v.open);
    const high = Number(v.high);
    const low = Number(v.low);
    const close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  return candles.length >= 60 ? candles : null;
}

function simulateCandles(asset: AnalysisAsset, tfKey: string): Candle[] {
  const tf = TIMEFRAMES[tfKey];
  // Seed changes every 5 minutes so the demo market evolves but stays stable
  // for all visitors within the same window.
  const bucket = Math.floor(Date.now() / (5 * 60_000));
  const rand = mulberry32(hashSeed(`${asset.id}|${tfKey}|${bucket}`));
  const endTime = Math.floor(Date.now() / tf.ms) * tf.ms;

  let price = asset.basePrice * (0.97 + rand() * 0.06);
  let drift = (rand() - 0.5) * asset.volatility * 0.6;
  const candles: Candle[] = [];

  for (let i = 0; i < CANDLE_COUNT; i++) {
    if (i % 55 === 0) drift = (rand() - 0.5) * asset.volatility * 0.7;
    const vol = asset.volatility * (0.6 + rand() * 0.9);
    const open = price;
    const move = drift + (rand() - 0.5) * 2 * vol;
    const close = Math.max(open * (1 + move), asset.basePrice * 0.2);
    const wick = vol * (0.3 + rand() * 0.8);
    const high = Math.max(open, close) * (1 + wick * rand());
    const low = Math.min(open, close) * (1 - wick * rand());
    const time = endTime - (CANDLE_COUNT - 1 - i) * tf.ms;
    candles.push({
      time,
      open: round(open, asset.precision + 2),
      high: round(high, asset.precision + 2),
      low: round(low, asset.precision + 2),
      close: round(close, asset.precision + 2),
      volume: Math.round(100 + rand() * 900),
    });
    price = close;
  }
  return candles;
}

async function fetchCandles(asset: AnalysisAsset, tfKey: string): Promise<CandleFetchResult> {
  const tf = TIMEFRAMES[tfKey];

  if (Date.now() < liveFetchBlockedUntil) {
    return { candles: simulateCandles(asset, tfKey), dataSource: 'simulated', note: 'live-unreachable' };
  }

  // Crypto: Binance public klines (no API key required), with mirror fallback.
  if (asset.category === 'crypto' && asset.binance) {
    const hosts = ['https://api.binance.com', 'https://data-api.binance.vision'];
    for (const host of hosts) {
      try {
        const res = await fetchWithTimeout(
          `${host}/api/v3/klines?symbol=${asset.binance}&interval=${tf.binance}&limit=${CANDLE_COUNT}`,
          4500
        );
        if (res.ok) {
          const parsed = parseBinanceKlines(await res.json());
          if (parsed) return { candles: parsed, dataSource: 'live' };
        }
      } catch {
        // try next host
      }
    }
    liveFetchBlockedUntil = Date.now() + 10 * 60_000;
    return { candles: simulateCandles(asset, tfKey), dataSource: 'simulated', note: 'live-unreachable' };
  }

  // Forex: Twelve Data free tier (server-side key only).
  const twelveKey = process.env.TWELVE_DATA_API_KEY;
  if (asset.twelveData && twelveKey) {
    try {
      const res = await fetchWithTimeout(
        `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(asset.twelveData)}&interval=${tf.twelveData}&outputsize=${CANDLE_COUNT}&apikey=${twelveKey}`,
        6000
      );
      if (res.ok) {
        const parsed = parseTwelveData(await res.json());
        if (parsed) return { candles: parsed, dataSource: 'live' };
      }
    } catch {
      // fall through to simulated
    }
    return { candles: simulateCandles(asset, tfKey), dataSource: 'simulated', note: 'live-unreachable' };
  }

  return { candles: simulateCandles(asset, tfKey), dataSource: 'simulated', note: 'forex-key-missing' };
}

/* ------------------------------------------------------------------ */
/* Indicator snapshot + rule-based suggestion engine                   */
/* ------------------------------------------------------------------ */

export interface TradeSuggestion {
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  /** 0–100 conviction score from the rule engine (AI keeps its own within ±10). */
  score: number;
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  riskReward: number | null;
  reasonEn: string;
  reasonBn: string;
  /** Short bilingual trade-management plan (partial TP, trailing SL). */
  managementEn: string;
  managementBn: string;
}

export interface CandlePattern {
  id: string;
  nameEn: string;
  nameBn: string;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

interface IndicatorSnapshot {
  price: number;
  changePct: number;
  rsi: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  macdHistPrev: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  atr: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  trend: 'UP' | 'DOWN' | 'MIXED';
  levels: KeyLevel[];
  /** ADX(14) trend strength + directional indicators. */
  adx: number | null;
  plusDI: number | null;
  minusDI: number | null;
  /** Last candle volume vs 20-candle average (1 = average). */
  volumeRatio: number | null;
  /** Most recent recognized candlestick pattern (last 3 candles). */
  pattern: CandlePattern | null;
  /** Higher-timeframe trend confluence. */
  htf: { timeframe: string; trend: 'UP' | 'DOWN' | 'MIXED'; rsi: number | null } | null;
}

function last<T>(arr: T[]): T | null {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== undefined) return arr[i];
  }
  return null;
}

/** Recognize simple, high-signal candlestick patterns on the last 3 candles. */
function detectPattern(candles: Candle[]): CandlePattern | null {
  const n = candles.length;
  if (n < 3) return null;
  const c = candles[n - 1];
  const p = candles[n - 2];
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low;
  if (range <= 0) return null;
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const pBody = Math.abs(p.close - p.open);
  const bullishC = c.close > c.open;
  const bearishC = c.close < c.open;
  const bullishP = p.close > p.open;
  const bearishP = p.close < p.open;

  // Engulfing: current body fully swallows previous body, opposite colors.
  if (bullishC && bearishP && c.close >= p.open && c.open <= p.close && body > pBody * 1.05) {
    return { id: 'bullish-engulfing', nameEn: 'Bullish Engulfing', nameBn: 'বুলিশ এনগালফিং', bias: 'BULLISH' };
  }
  if (bearishC && bullishP && c.open >= p.close && c.close <= p.open && body > pBody * 1.05) {
    return { id: 'bearish-engulfing', nameEn: 'Bearish Engulfing', nameBn: 'বেয়ারিশ এনগালফিং', bias: 'BEARISH' };
  }
  // Pin bars / hammer / shooting star: long wick, small body at one end.
  if (lowerWick >= body * 2 && upperWick <= body * 0.8 && body / range < 0.4) {
    return { id: 'hammer', nameEn: 'Hammer / Bullish Pin Bar', nameBn: 'হ্যামার / বুলিশ পিন বার', bias: 'BULLISH' };
  }
  if (upperWick >= body * 2 && lowerWick <= body * 0.8 && body / range < 0.4) {
    return { id: 'shooting-star', nameEn: 'Shooting Star / Bearish Pin Bar', nameBn: 'শুটিং স্টার / বেয়ারিশ পিন বার', bias: 'BEARISH' };
  }
  // Doji: indecision.
  if (body / range < 0.12) {
    return { id: 'doji', nameEn: 'Doji (indecision)', nameBn: 'দোজি (দ্বিধা)', bias: 'NEUTRAL' };
  }
  return null;
}

function buildSnapshot(
  candles: Candle[],
  htf?: { timeframe: string; trend: 'UP' | 'DOWN' | 'MIXED'; rsi: number | null } | null
): IndicatorSnapshot {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1];
  const prev = closes[Math.max(0, closes.length - 25)];
  const rsiArr = calculateRSI(candles, 14);
  const macdRes = calculateMACD(candles);
  const bb = calculateBollingerBands(candles, 20, 2);
  const atrArr = calculateATR(candles, 14);
  const adxRes = calculateADX(candles, 14);
  const ema20 = last(calculateEMA(candles, 20));
  const ema50 = last(calculateEMA(candles, 50));
  const ema200 = last(calculateEMA(candles, 200));

  // Volume confirmation: last candle vs the 20 candles before it.
  let volumeRatio: number | null = null;
  if (candles.length >= 22) {
    const recent = candles.slice(-21, -1);
    const avgVol = recent.reduce((s, k) => s + (k.volume || 0), 0) / recent.length;
    const lastVol = candles[candles.length - 1].volume || 0;
    if (avgVol > 0 && lastVol > 0) volumeRatio = lastVol / avgVol;
  }
  const hist = last(macdRes.histogram);
  let histPrev: number | null = null;
  for (let i = macdRes.histogram.length - 2; i >= 0; i--) {
    if (macdRes.histogram[i] !== null) {
      histPrev = macdRes.histogram[i];
      break;
    }
  }

  let trend: 'UP' | 'DOWN' | 'MIXED' = 'MIXED';
  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (ema20 > ema50 && ema50 > ema200) trend = 'UP';
    else if (ema20 < ema50 && ema50 < ema200) trend = 'DOWN';
  }

  return {
    price,
    changePct: prev > 0 ? ((price - prev) / prev) * 100 : 0,
    rsi: last(rsiArr),
    macd: last(macdRes.macd),
    macdSignal: last(macdRes.signal),
    macdHist: hist,
    macdHistPrev: histPrev,
    ema20,
    ema50,
    ema200,
    atr: last(atrArr),
    bbUpper: last(bb.upper),
    bbMiddle: last(bb.middle),
    bbLower: last(bb.lower),
    trend,
    levels: detectKeyLevels(candles.slice(-160)),
    adx: last(adxRes.adx),
    plusDI: last(adxRes.plusDI),
    minusDI: last(adxRes.minusDI),
    volumeRatio,
    pattern: detectPattern(candles),
    htf: htf ?? null,
  };
}

/** Lightweight higher-timeframe trend read (EMA stack + RSI) for confluence. */
async function readHigherTimeframe(
  asset: AnalysisAsset,
  tfKey: string
): Promise<{ timeframe: string; trend: 'UP' | 'DOWN' | 'MIXED'; rsi: number | null } | null> {
  const htfKey = HTF_MAP[tfKey];
  if (!htfKey) return null;
  try {
    const { candles } = await fetchCandles(asset, htfKey);
    if (candles.length < 60) return null;
    const ema20 = last(calculateEMA(candles, 20));
    const ema50 = last(calculateEMA(candles, 50));
    const price = candles[candles.length - 1].close;
    let trend: 'UP' | 'DOWN' | 'MIXED' = 'MIXED';
    if (ema20 !== null && ema50 !== null) {
      if (ema20 > ema50 && price > ema20) trend = 'UP';
      else if (ema20 < ema50 && price < ema20) trend = 'DOWN';
    }
    const rsi = last(calculateRSI(candles, 14));
    return { timeframe: htfKey, trend, rsi };
  } catch {
    return null; // confluence is a bonus, never a blocker
  }
}

function managementPlan(signal: TradeSuggestion['signal']): { managementEn: string; managementBn: string } {
  if (signal === 'NEUTRAL') {
    return {
      managementEn: 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
      managementBn: 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
    };
  }
  return {
    managementEn:
      'Risk only 1–2% of your account. At TP1 close ~50% and move stop-loss to entry (break-even). Let the rest run to TP2, trailing the stop behind EMA20. Never widen the stop-loss.',
    managementBn:
      'একাউন্টের ১–২% এর বেশি রিস্ক নয়। TP1-এ ~৫০% পজিশন বন্ধ করে স্টপ-লস এন্ট্রিতে (ব্রেক-ইভন) আনুন। বাকিটা TP2 পর্যন্ত চালান, স্টপ EMA20-এর পেছনে ট্রেইল করুন। স্টপ-লস কখনো বাড়াবেন না।',
  };
}

function ruleBasedSuggestion(asset: AnalysisAsset, snap: IndicatorSnapshot, candles: Candle[]): TradeSuggestion {
  const { price, rsi, macdHist, macdHistPrev, ema20, ema50, ema200, atr, bbUpper, bbLower, levels, adx, plusDI, minusDI, volumeRatio, pattern, htf } = snap;
  const a = atr && atr > 0 ? atr : price * 0.004;
  const p = asset.precision;

  let buy = 0;
  let sell = 0;
  const factorsEn: string[] = [];
  const factorsBn: string[] = [];

  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (ema20 > ema50 && ema50 > ema200) {
      buy += 2;
      factorsEn.push('EMAs are stacked bullishly (20 > 50 > 200)');
      factorsBn.push('EMA বুলিশভাবে সাজানো (২০ > ৫০ > ২০০)');
    } else if (ema20 < ema50 && ema50 < ema200) {
      sell += 2;
      factorsEn.push('EMAs are stacked bearishly (20 < 50 < 200)');
      factorsBn.push('EMA বেয়ারিশভাবে সাজানো (২০ < ৫০ < ২০০)');
    } else {
      factorsEn.push('EMAs are mixed — no clear trend');
      factorsBn.push('EMA মিশ্র — স্পষ্ট ট্রেন্ড নেই');
    }
    if (price > ema200) buy += 1;
    else sell += 1;
  }

  if (rsi !== null) {
    if (rsi < 32) {
      buy += 1;
      factorsEn.push(`RSI ${rsi.toFixed(1)} is near oversold`);
      factorsBn.push(`RSI ${rsi.toFixed(1)} ওভারসোল্ডের কাছাকাছি`);
    } else if (rsi > 68) {
      sell += 1;
      factorsEn.push(`RSI ${rsi.toFixed(1)} is near overbought`);
      factorsBn.push(`RSI ${rsi.toFixed(1)} ওভারবটের কাছাকাছি`);
    } else {
      factorsEn.push(`RSI ${rsi.toFixed(1)} is neutral`);
      factorsBn.push(`RSI ${rsi.toFixed(1)} নিরপেক্ষ`);
    }
  }

  if (macdHist !== null && macdHistPrev !== null) {
    if (macdHist > 0 && macdHist >= macdHistPrev) {
      buy += 1;
      factorsEn.push('MACD momentum is positive and rising');
      factorsBn.push('MACD মোমেন্টাম পজিটিভ ও বাড়ছে');
    } else if (macdHist < 0 && macdHist <= macdHistPrev) {
      sell += 1;
      factorsEn.push('MACD momentum is negative and falling');
      factorsBn.push('MACD মোমেন্টাম নেগেটিভ ও কমছে');
    } else {
      factorsEn.push('MACD momentum is fading');
      factorsBn.push('MACD মোমেন্টাম দুর্বল হচ্ছে');
    }
  }

  if (bbLower !== null && bbUpper !== null) {
    if (price <= bbLower * 1.001) {
      buy += 1;
      factorsEn.push('Price is testing the lower Bollinger Band');
      factorsBn.push('দাম লোয়ার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
    } else if (price >= bbUpper * 0.999) {
      sell += 1;
      factorsEn.push('Price is testing the upper Bollinger Band');
      factorsBn.push('দাম আপার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
    }
  }

  const support = levels.filter((l) => l.type === 'SUPPORT' && l.price < price).sort((x, y) => y.price - x.price)[0];
  const resistance = levels.filter((l) => l.type === 'RESISTANCE' && l.price > price).sort((x, y) => x.price - y.price)[0];
  if (support && price - support.price <= a * 0.9) {
    buy += 1;
    factorsEn.push(`Price is near support ${round(support.price, p)}`);
    factorsBn.push(`দাম সাপোর্ট ${round(support.price, p)}-এর কাছে`);
  }
  if (resistance && resistance.price - price <= a * 0.9) {
    sell += 1;
    factorsEn.push(`Price is near resistance ${round(resistance.price, p)}`);
    factorsBn.push(`দাম রেজিস্ট্যান্স ${round(resistance.price, p)}-এর কাছে`);
  }

  // ADX trend strength + directional control.
  if (adx !== null && plusDI !== null && minusDI !== null) {
    if (adx >= 25) {
      if (plusDI > minusDI) {
        buy += 1;
        factorsEn.push(`ADX ${adx.toFixed(0)}: strong trend, buyers in control (+DI > -DI)`);
        factorsBn.push(`ADX ${adx.toFixed(0)}: শক্তিশালী ট্রেন্ড, ক্রেতাদের নিয়ন্ত্রণ (+DI > -DI)`);
      } else {
        sell += 1;
        factorsEn.push(`ADX ${adx.toFixed(0)}: strong trend, sellers in control (-DI > +DI)`);
        factorsBn.push(`ADX ${adx.toFixed(0)}: শক্তিশালী ট্রেন্ড, বিক্রেতাদের নিয়ন্ত্রণ (-DI > +DI)`);
      }
    } else if (adx < 18) {
      factorsEn.push(`ADX ${adx.toFixed(0)}: choppy/range-bound market — signals are less reliable`);
      factorsBn.push(`ADX ${adx.toFixed(0)}: এলোমেলো/রেঞ্জ মার্কেট — সিগন্যাল কম নির্ভরযোগ্য`);
    }
  }

  // Volume confirmation on the last candle.
  const lastCandle = candles[candles.length - 1];
  if (volumeRatio !== null && volumeRatio >= 1.5 && lastCandle) {
    if (lastCandle.close > lastCandle.open) {
      buy += 1;
      factorsEn.push(`Volume spike (${volumeRatio.toFixed(1)}× average) on a bullish candle`);
      factorsBn.push(`বুলিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ${volumeRatio.toFixed(1)}×)`);
    } else if (lastCandle.close < lastCandle.open) {
      sell += 1;
      factorsEn.push(`Volume spike (${volumeRatio.toFixed(1)}× average) on a bearish candle`);
      factorsBn.push(`বেয়ারিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ${volumeRatio.toFixed(1)}×)`);
    }
  }

  // Candlestick pattern bias.
  if (pattern && pattern.bias !== 'NEUTRAL') {
    if (pattern.bias === 'BULLISH') {
      buy += 1;
      factorsEn.push(`Candlestick pattern: ${pattern.nameEn}`);
      factorsBn.push(`ক্যান্ডেলস্টিক প্যাটার্ন: ${pattern.nameBn}`);
    } else {
      sell += 1;
      factorsEn.push(`Candlestick pattern: ${pattern.nameEn}`);
      factorsBn.push(`ক্যান্ডেলস্টিক প্যাটার্ন: ${pattern.nameBn}`);
    }
  }

  // Higher-timeframe confluence: trade with the bigger trend.
  let htfConflict = false;
  if (htf && htf.trend !== 'MIXED') {
    if (htf.trend === 'UP') {
      buy += 1;
      factorsEn.push(`Higher timeframe (${htf.timeframe}) trend is UP — confluence`);
      factorsBn.push(`বড় টাইমফ্রেম (${htf.timeframe}) ট্রেন্ড ঊর্ধ্বমুখী — কনফ্লুয়েন্স`);
    } else {
      sell += 1;
      factorsEn.push(`Higher timeframe (${htf.timeframe}) trend is DOWN — confluence`);
      factorsBn.push(`বড় টাইমফ্রেম (${htf.timeframe}) ট্রেন্ড নিম্নমুখী — কনফ্লুয়েন্স`);
    }
  }

  const net = buy - sell;
  let signal: TradeSuggestion['signal'] = 'NEUTRAL';
  let confidence: TradeSuggestion['confidence'] = 'low';
  if (net >= 3) {
    signal = 'BUY';
    confidence = net >= 6 ? 'high' : 'medium';
  } else if (net <= -3) {
    signal = 'SELL';
    confidence = net <= -6 ? 'high' : 'medium';
  }

  // Choppy-market guard: without a real trend (ADX < 18) demand a much
  // stronger confluence before calling a trade, and cap confidence.
  if (adx !== null && adx < 18 && signal !== 'NEUTRAL') {
    if (Math.abs(net) < 5) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factorsEn.unshift(`ADX ${adx.toFixed(0)} — market is choppy, standing aside`);
      factorsBn.unshift(`ADX ${adx.toFixed(0)} — মার্কেট এলোমেলো, ট্রেড থেকে বিরত থাকা হচ্ছে`);
    } else if (confidence === 'high') {
      confidence = 'medium';
    }
  }

  // Higher-timeframe conflict guard: never call a high-confidence trade
  // against the bigger trend; downgrade or stand aside.
  if (htf && signal !== 'NEUTRAL') {
    const against = (signal === 'BUY' && htf.trend === 'DOWN') || (signal === 'SELL' && htf.trend === 'UP');
    if (against) {
      htfConflict = true;
      if (Math.abs(net) < 6) {
        signal = 'NEUTRAL';
        confidence = 'low';
        factorsEn.unshift(`Signal conflicts with the ${htf.timeframe} trend — standing aside`);
        factorsBn.unshift(`সিগন্যাল ${htf.timeframe} ট্রেন্ডের বিপরীত — ট্রেড থেকে বিরত থাকা হচ্ছে`);
      } else {
        confidence = confidence === 'high' ? 'medium' : 'low';
        factorsEn.unshift(`Counter-trend vs ${htf.timeframe} — reduced confidence, extra caution`);
        factorsBn.unshift(`${htf.timeframe} ট্রেন্ডের বিপরীত ট্রেড — কনফিডেন্স কমানো হলো, বাড়তি সতর্কতা`);
      }
    }
  }

  // Guard: never chase an extremely overbought/oversold market.
  if (rsi !== null) {
    if (signal === 'BUY' && rsi > 78) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factorsEn.unshift(`RSI ${rsi.toFixed(1)} is extremely overbought — chasing here is risky`);
      factorsBn.unshift(`RSI ${rsi.toFixed(1)} অতিরিক্ত ওভারবট — এখন কেনা ঝুঁকিপূর্ণ`);
    } else if (signal === 'SELL' && rsi < 22) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factorsEn.unshift(`RSI ${rsi.toFixed(1)} is extremely oversold — shorting here is risky`);
      factorsBn.unshift(`RSI ${rsi.toFixed(1)} অতিরিক্ত ওভারসোল্ড — এখন বেচা ঝুঁকিপূর্ণ`);
    }
  }

  // 0–100 conviction score from the net factor balance (max realistic |net| ~ 10).
  const score = Math.max(0, Math.min(100, Math.round(50 + (net / 10) * 50)));
  const mgmt = managementPlan(signal);

  const reasonEn =
    signal === 'NEUTRAL'
      ? `Signals are mixed on ${asset.symbol} (${factorsEn.slice(0, 3).join('; ')}). No high-quality setup right now — waiting is the better trade.`
      : `${signal} case on ${asset.symbol}: ${factorsEn.slice(0, 5).join('; ')}. Levels are ATR-based; risk only 1–2% of your account.${htfConflict ? ' Counter-trend trade: be extra careful.' : ''}`;
  const reasonBn =
    signal === 'NEUTRAL'
      ? `${asset.symbol}-এ সিগন্যাল মিশ্র (${factorsBn.slice(0, 3).join('; ')})। এখন কোনো উচ্চমানের সেটআপ নেই — অপেক্ষা করাই ভালো ট্রেড।`
      : `${asset.symbol}-এ ${signal === 'BUY' ? 'কেনার (BUY)' : 'বেচার (SELL)'} পক্ষে যুক্তি: ${factorsBn.slice(0, 5).join('; ')}। লেভেলগুলো ATR-ভিত্তিক; একাউন্টের ১–২% এর বেশি রিস্ক নেবেন না।${htfConflict ? ' এটি কাউন্টার-ট্রেন্ড ট্রেড: বাড়তি সতর্ক থাকুন।' : ''}`;

  if (signal === 'NEUTRAL') {
    return {
      signal,
      confidence,
      score,
      entryLow: null,
      entryHigh: null,
      stopLoss: null,
      takeProfit1: null,
      takeProfit2: null,
      riskReward: null,
      reasonEn,
      reasonBn,
      ...mgmt,
    };
  }

  const risk = 1.5 * a;
  const entryMid = price;
  const entryLow = signal === 'BUY' ? price - 0.35 * a : price - 0.15 * a;
  const entryHigh = signal === 'BUY' ? price + 0.15 * a : price + 0.35 * a;
  const stopLoss = signal === 'BUY' ? entryMid - risk : entryMid + risk;
  const tp1 = signal === 'BUY' ? entryMid + 2 * risk : entryMid - 2 * risk;
  const tp2 = signal === 'BUY' ? entryMid + 3 * risk : entryMid - 3 * risk;

  return {
    signal,
    confidence,
    score,
    entryLow: round(entryLow, p),
    entryHigh: round(entryHigh, p),
    stopLoss: round(stopLoss, p),
    takeProfit1: round(tp1, p),
    takeProfit2: round(tp2, p),
    riskReward: 2.0,
    reasonEn,
    reasonBn,
    ...mgmt,
  };
}

/* ------------------------------------------------------------------ */
/* Gemini AI refinement (optional, server-side key)                    */
/* ------------------------------------------------------------------ */

// Lazy init: dotenv.config() in server.ts runs after module imports are
// evaluated, so the key must be read on first use, not at module load.
let geminiClient: GoogleGenAI | null = null;
let geminiInitTried = false;
function getGeminiClient(): GoogleGenAI | null {
  if (!geminiInitTried) {
    geminiInitTried = true;
    if (process.env.GEMINI_API_KEY) {
      try {
        geminiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      } catch {
        geminiClient = null;
      }
    }
  }
  return geminiClient;
}

function validSuggestion(s: any, snap: IndicatorSnapshot, asset: AnalysisAsset): s is TradeSuggestion {
  if (!s || !['BUY', 'SELL', 'NEUTRAL'].includes(s.signal)) return false;
  if (!['low', 'medium', 'high'].includes(s.confidence)) return false;
  if (typeof s.reasonEn !== 'string' || typeof s.reasonBn !== 'string') return false;
  // The AI must respect the same safety guards as the rule engine.
  if (snap.rsi !== null) {
    if (s.signal === 'BUY' && snap.rsi > 78) return false;
    if (s.signal === 'SELL' && snap.rsi < 22) return false;
  }
  if (snap.htf && snap.htf.trend !== 'MIXED') {
    if (s.signal === 'BUY' && snap.htf.trend === 'DOWN' && s.confidence === 'high') return false;
    if (s.signal === 'SELL' && snap.htf.trend === 'UP' && s.confidence === 'high') return false;
  }
  if (s.signal === 'NEUTRAL') return true;
  const nums = [s.entryLow, s.entryHigh, s.stopLoss, s.takeProfit1, s.takeProfit2, s.riskReward];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)) return false;
  const a = snap.atr && snap.atr > 0 ? snap.atr : snap.price * 0.004;
  const mid = (s.entryLow + s.entryHigh) / 2;
  if (Math.abs(mid - snap.price) > 4 * a) return false;
  if (s.entryLow > s.entryHigh) return false;
  if (s.riskReward < 0.5 || s.riskReward > 10) return false;
  if (s.signal === 'BUY') {
    return s.stopLoss < mid && s.takeProfit1 > mid && s.takeProfit2 > mid;
  }
  return s.stopLoss > mid && s.takeProfit1 < mid && s.takeProfit2 < mid;
}

async function geminiSuggestion(
  asset: AnalysisAsset,
  tfKey: string,
  snap: IndicatorSnapshot,
  candles: Candle[],
  fallback: TradeSuggestion
): Promise<{ suggestion: TradeSuggestion; engine: 'gemini' | 'rules' }> {
  const client = getGeminiClient();
  if (!client) return { suggestion: fallback, engine: 'rules' };

  const p = asset.precision;
  const prompt = `You are a disciplined technical analyst for the Tradebd educational platform.
Analyze this market snapshot and produce ONE trade suggestion. Prefer NEUTRAL when signals conflict — never force a trade.

Asset: ${asset.symbol} (${asset.category})
Timeframe: ${TIMEFRAMES[tfKey].label}
Last price: ${round(snap.price, p)}
24-candle change: ${snap.changePct.toFixed(2)}%
RSI(14): ${snap.rsi?.toFixed(2) ?? 'n/a'}
MACD(12,26,9): line ${snap.macd?.toFixed(6) ?? 'n/a'}, signal ${snap.macdSignal?.toFixed(6) ?? 'n/a'}, histogram ${snap.macdHist?.toFixed(6) ?? 'n/a'} (prev ${snap.macdHistPrev?.toFixed(6) ?? 'n/a'})
EMA20: ${snap.ema20?.toFixed(p) ?? 'n/a'}, EMA50: ${snap.ema50?.toFixed(p) ?? 'n/a'}, EMA200: ${snap.ema200?.toFixed(p) ?? 'n/a'}
Bollinger(20,2): upper ${snap.bbUpper?.toFixed(p) ?? 'n/a'}, middle ${snap.bbMiddle?.toFixed(p) ?? 'n/a'}, lower ${snap.bbLower?.toFixed(p) ?? 'n/a'}
ATR(14): ${snap.atr?.toFixed(6) ?? 'n/a'}
EMA trend: ${snap.trend}
ADX(14): ${snap.adx?.toFixed(1) ?? 'n/a'} (+DI ${snap.plusDI?.toFixed(1) ?? 'n/a'}, -DI ${snap.minusDI?.toFixed(1) ?? 'n/a'})
Volume ratio (last vs 20-avg): ${snap.volumeRatio?.toFixed(2) ?? 'n/a'}
Candlestick pattern: ${snap.pattern ? `${snap.pattern.nameEn} (${snap.pattern.bias})` : 'none'}
Higher timeframe (${snap.htf?.timeframe ?? 'n/a'}): trend ${snap.htf?.trend ?? 'n/a'}, RSI ${snap.htf?.rsi?.toFixed(1) ?? 'n/a'}
Support/Resistance: ${snap.levels.map((l) => `${l.type} ${round(l.price, p)} (strength ${l.strength})`).join(', ') || 'none detected'}
Last 20 closes: ${candles.slice(-20).map((c) => round(c.close, p)).join(', ')}

Rules:
- Entry zone must be near the last price (within ~2 ATR). Stop-loss distance should be roughly 1–2.5 ATR.
- BUY: stop-loss below entry, take-profits above entry. SELL: the opposite.
- takeProfit1 should give risk:reward of at least 1.5; takeProfit2 further out.
- Prefer NEUTRAL when ADX < 18 (choppy) or when the signal fights the higher-timeframe trend.
- Never BUY with RSI > 78 or SELL with RSI < 22. Never call a high-confidence counter-trend trade vs the higher timeframe.
- reasonEn: 2 short sentences in English. reasonBn: the same meaning in natural Bengali (বাংলা). Keep terms like RSI, MACD, EMA, Stop Loss in English script.
- This is educational, not financial advice.

Return ONLY JSON:
{"signal":"BUY|SELL|NEUTRAL","confidence":"low|medium|high","score":0-100,"entryLow":number|null,"entryHigh":number|null,"stopLoss":number|null,"takeProfit1":number|null,"takeProfit2":number|null,"riskReward":number|null,"reasonEn":"...","reasonBn":"..."}`;

  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('AI timeout')), 9000);
    });
    const response = (await Promise.race([
      client.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: prompt,
        config: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
      timeout,
    ])) as any;
    const text = response?.text;
    if (text) {
      const parsed = JSON.parse(text);
      if (validSuggestion(parsed, snap, asset)) {
        const p2 = asset.precision;
        // Keep the AI score close to the rule-engine conviction (±10) so a
        // hallucinated 100/100 cannot appear out of nowhere.
        const aiScore = typeof parsed.score === 'number' && Number.isFinite(parsed.score)
          ? Math.max(0, Math.min(100, Math.round(parsed.score)))
          : fallback.score;
        const score = Math.max(fallback.score - 10, Math.min(fallback.score + 10, aiScore));
        const mgmt = managementPlan(parsed.signal);
        const clean: TradeSuggestion = {
          signal: parsed.signal,
          confidence: parsed.confidence,
          score,
          entryLow: parsed.entryLow != null ? round(parsed.entryLow, p2) : null,
          entryHigh: parsed.entryHigh != null ? round(parsed.entryHigh, p2) : null,
          stopLoss: parsed.stopLoss != null ? round(parsed.stopLoss, p2) : null,
          takeProfit1: parsed.takeProfit1 != null ? round(parsed.takeProfit1, p2) : null,
          takeProfit2: parsed.takeProfit2 != null ? round(parsed.takeProfit2, p2) : null,
          riskReward: parsed.riskReward != null ? Number(parsed.riskReward.toFixed(2)) : null,
          reasonEn: parsed.reasonEn.slice(0, 600),
          reasonBn: parsed.reasonBn.slice(0, 600),
          ...mgmt,
        };
        return { suggestion: clean, engine: 'gemini' };
      }
    }
  } catch {
    // fall back to rule engine
  } finally {
    if (timer) clearTimeout(timer);
  }
  return { suggestion: fallback, engine: 'rules' };
}

/* ------------------------------------------------------------------ */
/* Analysis pipeline + cache + history                                 */
/* ------------------------------------------------------------------ */

interface FullAnalysis {
  id: string;
  at: number;
  asset: AnalysisAsset;
  timeframe: string;
  dataSource: 'live' | 'simulated';
  dataNote?: string;
  engine: 'gemini' | 'rules';
  snapshot: IndicatorSnapshot;
  suggestion: TradeSuggestion;
  candles: Candle[];
  series: {
    ema20: (number | null)[];
    ema50: (number | null)[];
    ema200: (number | null)[];
    bbUpper: (number | null)[];
    bbMiddle: (number | null)[];
    bbLower: (number | null)[];
    rsi: (number | null)[];
    macd: (number | null)[];
    macdSignal: (number | null)[];
    macdHist: (number | null)[];
    adx: (number | null)[];
    plusDI: (number | null)[];
    minusDI: (number | null)[];
  };
}

const analysisCache = new Map<string, { analysis: FullAnalysis; at: number }>();
const inflight = new Map<string, Promise<FullAnalysis>>();

const historyFile = path.resolve(__dirname, 'market-analysis-history.json');
type SignalOutcome = 'PENDING' | 'TP1' | 'TP2' | 'SL' | 'EXPIRED';
interface HistoryEntry {
  id: string;
  at: number;
  assetId: string;
  symbol: string;
  timeframe: string;
  signal: string;
  confidence: string;
  engine: string;
  dataSource: string;
  price: number;
  score?: number;
  riskReward: number | null;
  reasonBn: string;
  reasonEn: string;
  stopLoss?: number | null;
  takeProfit1?: number | null;
  takeProfit2?: number | null;
  outcome?: SignalOutcome;
  outcomeAt?: number;
}
let history: HistoryEntry[] = [];
try {
  if (fs.existsSync(historyFile)) {
    const parsed = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    if (Array.isArray(parsed)) history = parsed.slice(0, 60);
  }
} catch {
  history = [];
}

function saveHistory() {
  try {
    fs.writeFileSync(historyFile, JSON.stringify(history), 'utf-8');
  } catch {
    // read-only filesystem — keep in-memory only
  }
}

function pushHistory(a: FullAnalysis) {
  const actionable = a.suggestion.signal !== 'NEUTRAL';
  history.unshift({
    id: a.id,
    at: a.at,
    assetId: a.asset.id,
    symbol: a.asset.symbol,
    timeframe: a.timeframe,
    signal: a.suggestion.signal,
    confidence: a.suggestion.confidence,
    engine: a.engine,
    dataSource: a.dataSource,
    price: round(a.snapshot.price, a.asset.precision),
    score: a.suggestion.score,
    riskReward: a.suggestion.riskReward,
    reasonBn: a.suggestion.reasonBn,
    reasonEn: a.suggestion.reasonEn,
    stopLoss: a.suggestion.stopLoss,
    takeProfit1: a.suggestion.takeProfit1,
    takeProfit2: a.suggestion.takeProfit2,
    outcome: actionable ? 'PENDING' : undefined,
  });
  history = history.slice(0, 60);
  saveHistory();
}

/**
 * Track how past BUY/SELL signals actually played out: walk candles that
 * formed AFTER the signal and mark TP1 / TP2 / SL hits (SL checked first —
 * conservative). Signals older than 7 days without a hit expire.
 */
function evaluateOutcomes(asset: AnalysisAsset, tfKey: string, candles: Candle[]) {
  const now = Date.now();
  const tfMs = TIMEFRAMES[tfKey]?.ms ?? 3_600_000;
  let changed = false;
  for (const h of history) {
    if (h.assetId !== asset.id || h.timeframe !== tfKey) continue;
    if (h.outcome !== 'PENDING') continue;
    if (h.signal !== 'BUY' && h.signal !== 'SELL') continue;
    if (h.stopLoss == null || h.takeProfit1 == null) continue;

    if (now - h.at > 7 * 24 * 60 * 60_000) {
      h.outcome = 'EXPIRED';
      h.outcomeAt = now;
      changed = true;
      continue;
    }

    const after = candles.filter((c) => c.time >= h.at + tfMs);
    for (const c of after) {
      let hit: SignalOutcome | null = null;
      if (h.signal === 'BUY') {
        if (c.low <= h.stopLoss) hit = 'SL';
        else if (h.takeProfit2 != null && c.high >= h.takeProfit2) hit = 'TP2';
        else if (c.high >= h.takeProfit1) hit = 'TP1';
      } else {
        if (c.high >= h.stopLoss) hit = 'SL';
        else if (h.takeProfit2 != null && c.low <= h.takeProfit2) hit = 'TP2';
        else if (c.low <= h.takeProfit1) hit = 'TP1';
      }
      if (hit) {
        h.outcome = hit;
        h.outcomeAt = c.time;
        changed = true;
        break;
      }
    }
  }
  if (changed) saveHistory();
}

function performanceStats() {
  const actionable = history.filter((h) => h.signal === 'BUY' || h.signal === 'SELL');
  const wins = actionable.filter((h) => h.outcome === 'TP1' || h.outcome === 'TP2').length;
  const losses = actionable.filter((h) => h.outcome === 'SL').length;
  const pending = actionable.filter((h) => h.outcome === 'PENDING').length;
  const expired = actionable.filter((h) => h.outcome === 'EXPIRED').length;
  const decided = wins + losses;
  return {
    totalSignals: actionable.length,
    wins,
    losses,
    pending,
    expired,
    winRate: decided > 0 ? Math.round((wins / decided) * 100) : null,
    note: 'Outcomes are tracked on the same data source the signal used (simulated data produces simulated outcomes). Educational only.',
  };
}

async function runAnalysis(asset: AnalysisAsset, tfKey: string): Promise<FullAnalysis> {
  // Fetch the traded timeframe and the higher timeframe in parallel.
  const [{ candles: allCandles, dataSource, note }, htf] = await Promise.all([
    fetchCandles(asset, tfKey),
    readHigherTimeframe(asset, tfKey),
  ]);
  // Grade earlier signals of this asset/timeframe against the new candles.
  evaluateOutcomes(asset, tfKey, allCandles);
  const snapshot = buildSnapshot(allCandles, htf);
  const fallback = ruleBasedSuggestion(asset, snapshot, allCandles);
  const { suggestion, engine } = await geminiSuggestion(asset, tfKey, snapshot, allCandles, fallback);

  const chartCandles = allCandles.slice(-CHART_CANDLES);
  // Recompute series on the full history, then slice so values are correct
  // from the very first visible candle.
  const ema20 = calculateEMA(allCandles, 20).slice(-CHART_CANDLES);
  const ema50 = calculateEMA(allCandles, 50).slice(-CHART_CANDLES);
  const ema200 = calculateEMA(allCandles, 200).slice(-CHART_CANDLES);
  const bb = calculateBollingerBands(allCandles, 20, 2);
  const macdRes = calculateMACD(allCandles);
  const rsi = calculateRSI(allCandles, 14).slice(-CHART_CANDLES);
  const adxRes = calculateADX(allCandles, 14);

  const analysis: FullAnalysis = {
    id: `${asset.id}-${tfKey}-${Date.now()}`,
    at: Date.now(),
    asset,
    timeframe: tfKey,
    dataSource,
    dataNote: note,
    engine,
    snapshot,
    suggestion,
    candles: chartCandles,
    series: {
      ema20,
      ema50,
      ema200,
      bbUpper: bb.upper.slice(-CHART_CANDLES),
      bbMiddle: bb.middle.slice(-CHART_CANDLES),
      bbLower: bb.lower.slice(-CHART_CANDLES),
      rsi,
      macd: macdRes.macd.slice(-CHART_CANDLES),
      macdSignal: macdRes.signal.slice(-CHART_CANDLES),
      macdHist: macdRes.histogram.slice(-CHART_CANDLES),
      adx: adxRes.adx.slice(-CHART_CANDLES),
      plusDI: adxRes.plusDI.slice(-CHART_CANDLES),
      minusDI: adxRes.minusDI.slice(-CHART_CANDLES),
    },
  };
  pushHistory(analysis);
  return analysis;
}

async function getAnalysis(asset: AnalysisAsset, tfKey: string, force: boolean): Promise<{ analysis: FullAnalysis; cached: boolean }> {
  const key = `${asset.id}|${tfKey}`;
  const hit = analysisCache.get(key);
  const now = Date.now();
  if (hit && (!force || now - hit.at < FORCE_MIN_AGE_MS) && now - hit.at < CACHE_TTL_MS) {
    return { analysis: hit.analysis, cached: true };
  }
  const existing = inflight.get(key);
  if (existing) {
    return { analysis: await existing, cached: true };
  }
  const promise = runAnalysis(asset, tfKey)
    .then((analysis) => {
      analysisCache.set(key, { analysis, at: Date.now() });
      return analysis;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, promise);
  return { analysis: await promise, cached: false };
}

/* ------------------------------------------------------------------ */
/* Rate limiting (per IP, in-memory)                                   */
/* ------------------------------------------------------------------ */

function makeRateLimiter(maxPerMinute: number) {
  const store = new Map<string, { count: number; resetAt: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of store.entries()) if (now > v.resetAt) store.delete(k);
  }, 5 * 60_000).unref();
  return (req: Request, res: Response): boolean => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const rec = store.get(ip);
    if (!rec || now > rec.resetAt) {
      store.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (rec.count >= maxPerMinute) {
      res.status(429).json({ status: 'error', error: 'Too many analysis requests. Please wait a minute.' });
      return false;
    }
    rec.count += 1;
    return true;
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function registerMarketAnalysisRoutes(app: Express) {
  // Admin auth (login / setup / logout / change-password / status) — public
  // endpoints, but every DATA route below requires a valid admin session.
  registerAnalysisAuthRoutes(app);

  const analyzeLimiter = makeRateLimiter(20);
  const scanLimiter = makeRateLimiter(6);

  const resolveAsset = (req: Request, res: Response): AnalysisAsset | null => {
    const id = String(req.query.asset || '').toLowerCase();
    const asset = ANALYSIS_ASSETS.find((a) => a.id === id);
    if (!asset) {
      res.status(400).json({ status: 'error', error: 'Unknown asset. Use /api/analysis/assets for the list.' });
      return null;
    }
    return asset;
  };

  const resolveTf = (req: Request, res: Response): string | null => {
    const tf = String(req.query.tf || '1h').toLowerCase();
    if (!TIMEFRAMES[tf]) {
      res.status(400).json({ status: 'error', error: 'Invalid timeframe. Use 5m, 15m, 1h, 4h or 1d.' });
      return null;
    }
    return tf;
  };

  app.get('/api/analysis/assets', requireAnalysisAdmin, (_req, res) => {
    res.json({
      status: 'success',
      assets: ANALYSIS_ASSETS.map(({ id, symbol, name, nameBn, category, precision }) => ({
        id, symbol, name, nameBn, category, precision,
      })),
      timeframes: Object.keys(TIMEFRAMES).filter((t) => t !== '1w'),
      scanAssets: SCAN_ASSET_IDS,
      aiEnabled: Boolean(getGeminiClient()),
      forexLiveEnabled: Boolean(process.env.TWELVE_DATA_API_KEY),
    });
  });

  app.get('/api/analysis/analyze', requireAnalysisAdmin, async (req, res) => {
    if (!analyzeLimiter(req, res)) return;
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const force = req.query.force === '1';
    try {
      const { analysis, cached } = await getAnalysis(asset, tf, force);
      res.json({ status: 'success', cached, analysis });
    } catch (err) {
      console.error('Market analysis failed:', err);
      res.status(500).json({ status: 'error', error: 'Analysis failed. Please try again.' });
    }
  });

  app.get('/api/analysis/scan', requireAnalysisAdmin, async (req, res) => {
    if (!scanLimiter(req, res)) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    try {
      const assets = SCAN_ASSET_IDS.map((id) => ANALYSIS_ASSETS.find((a) => a.id === id)!).filter(Boolean);
      const results = await Promise.all(assets.map((a) => getAnalysis(a, tf, false)));
      res.json({
        status: 'success',
        timeframe: tf,
        at: Date.now(),
        aiEnabled: Boolean(getGeminiClient()),
        items: results.map(({ analysis, cached }) => ({
          asset: {
            id: analysis.asset.id,
            symbol: analysis.asset.symbol,
            name: analysis.asset.name,
            nameBn: analysis.asset.nameBn,
            category: analysis.asset.category,
            precision: analysis.asset.precision,
          },
          at: analysis.at,
          cached,
          price: round(analysis.snapshot.price, analysis.asset.precision),
          changePct: Number(analysis.snapshot.changePct.toFixed(2)),
          trend: analysis.snapshot.trend,
          rsi: analysis.snapshot.rsi != null ? Number(analysis.snapshot.rsi.toFixed(1)) : null,
          signal: analysis.suggestion.signal,
          confidence: analysis.suggestion.confidence,
          score: analysis.suggestion.score,
          riskReward: analysis.suggestion.riskReward,
          reasonBn: analysis.suggestion.reasonBn,
          reasonEn: analysis.suggestion.reasonEn,
          dataSource: analysis.dataSource,
          engine: analysis.engine,
        })),
      });
    } catch (err) {
      console.error('Market scan failed:', err);
      res.status(500).json({ status: 'error', error: 'Market scan failed. Please try again.' });
    }
  });

  app.get('/api/analysis/history', requireAnalysisAdmin, (_req, res) => {
    res.json({ status: 'success', history, performance: performanceStats() });
  });

  // Signal scorecard: how earlier BUY/SELL signals actually played out.
  app.get('/api/analysis/performance', requireAnalysisAdmin, (_req, res) => {
    res.json({ status: 'success', performance: performanceStats() });
  });

  // Clear history (admin, CSRF-protected POST).
  app.post('/api/analysis/history/clear', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    history = [];
    saveHistory();
    res.json({ status: 'success', message: 'Analysis history cleared.' });
  });
}

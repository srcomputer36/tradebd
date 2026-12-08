/**
 * Tradebd — AI Market Analysis engine (server-side)
 *
 * Fetches real market candles — Binance for crypto, and keyless Yahoo Finance
 * for forex/metals (Twelve Data is an optional upgrade when a key is set) —
 * computes technical indicators, and produces structured trade suggestions
 * via Gemini AI (when GEMINI_API_KEY is set) or a deterministic rule engine.
 *
 * All API keys stay on the server. Responses are cached and rate-limited
 * to control external API cost. Each provider has its own short circuit
 * breaker, so one outage never silences the others. Only when EVERY live
 * source is unreachable does the engine fall back to clearly-labelled
 * simulated candles, so the UI keeps working without faking market prices.
 */
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'url';
import {
  calculateEMA,
  calculateRSI,
  calculateBollingerBands,
  calculateMACD,
  calculateATR,
  calculateADX,
  calculateStochastic,
  detectRsiDivergence,
  calculateDonchian,
  calculatePivots,
  calculateSupertrend,
  calculateVWAP,
  detectKeyLevels,
  type KeyLevel,
  type DivergenceInfo,
  type DonchianInfo,
  type PivotPoints,
  type SupertrendInfo,
} from './src/utils/indicators';
import type { Candle } from './src/types/trading';
import {
  registerAnalysisAuthRoutes,
  requireAnalysisAdmin,
  requireAnalysisCsrf,
} from './server-analysis-auth';
import { loadKeyStore, loadSettings, effectiveProviders, loadRegistry, isFreeModel, type Provider as BotProvider, type RegistryStore } from './server-ai-providers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Panel-first market-data key accessor. The admin "API key যুক্ত" panel stores
 * keys in .tradebd-ai-keys.php; the analysis engine reads them here so a key
 * pasted in the panel powers LIVE candles with no .env edit. Falls back to the
 * server-side env var when the panel has no key. Never returned to the client.
 */
function marketDataKey(id: string, envName: string): string {
  const store = loadKeyStore();
  const panel = String(store[id] || '').trim();
  const raw = panel || (process.env[envName] || '');
  return raw.split(',').map((x) => x.trim()).filter(Boolean)[0] || '';
}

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
  /** Keyless Yahoo Finance symbol (forex/metals primary, crypto fallback). */
  yahoo?: string;
  basePrice: number;
  precision: number;
  volatility: number; // per-candle simulated volatility fraction
}

export const ANALYSIS_ASSETS: AnalysisAsset[] = [
  { id: 'btc-usdt', symbol: 'BTC/USDT', name: 'Bitcoin', nameBn: 'বিটকয়েন', category: 'crypto', binance: 'BTCUSDT', yahoo: 'BTC-USD', basePrice: 67450, precision: 2, volatility: 0.0045 },
  { id: 'eth-usdt', symbol: 'ETH/USDT', name: 'Ethereum', nameBn: 'ইথেরিয়াম', category: 'crypto', binance: 'ETHUSDT', yahoo: 'ETH-USD', basePrice: 3480, precision: 2, volatility: 0.005 },
  { id: 'sol-usdt', symbol: 'SOL/USDT', name: 'Solana', nameBn: 'সোলানা', category: 'crypto', binance: 'SOLUSDT', yahoo: 'SOL-USD', basePrice: 178.5, precision: 2, volatility: 0.007 },
  { id: 'bnb-usdt', symbol: 'BNB/USDT', name: 'BNB', nameBn: 'বিএনবি', category: 'crypto', binance: 'BNBUSDT', yahoo: 'BNB-USD', basePrice: 595.2, precision: 2, volatility: 0.004 },
  { id: 'xrp-usdt', symbol: 'XRP/USDT', name: 'XRP', nameBn: 'এক্সআরপি', category: 'crypto', binance: 'XRPUSDT', yahoo: 'XRP-USD', basePrice: 0.624, precision: 4, volatility: 0.006 },
  { id: 'eur-usd', symbol: 'EUR/USD', name: 'Euro / US Dollar', nameBn: 'ইউরো / ইউএস ডলার', category: 'forex', twelveData: 'EUR/USD', yahoo: 'EURUSD=X', basePrice: 1.0842, precision: 5, volatility: 0.0009 },
  { id: 'gbp-usd', symbol: 'GBP/USD', name: 'Pound / US Dollar', nameBn: 'পাউন্ড / ইউএস ডলার', category: 'forex', twelveData: 'GBP/USD', yahoo: 'GBPUSD=X', basePrice: 1.2718, precision: 5, volatility: 0.0011 },
  { id: 'usd-jpy', symbol: 'USD/JPY', name: 'US Dollar / Yen', nameBn: 'ইউএস ডলার / ইয়েন', category: 'forex', twelveData: 'USD/JPY', yahoo: 'USDJPY=X', basePrice: 151.42, precision: 3, volatility: 0.001 },
  { id: 'usd-chf', symbol: 'USD/CHF', name: 'US Dollar / Swiss Franc', nameBn: 'ইউএস ডলার / সুইস ফ্রাঙ্ক', category: 'forex', twelveData: 'USD/CHF', yahoo: 'USDCHF=X', basePrice: 0.9012, precision: 5, volatility: 0.0009 },
  { id: 'aud-usd', symbol: 'AUD/USD', name: 'Australian Dollar / US Dollar', nameBn: 'অস্ট্রেলিয়ান ডলার / ইউএস ডলার', category: 'forex', twelveData: 'AUD/USD', yahoo: 'AUDUSD=X', basePrice: 0.6584, precision: 5, volatility: 0.0012 },
  { id: 'usd-cad', symbol: 'USD/CAD', name: 'US Dollar / Canadian Dollar', nameBn: 'ইউএস ডলার / কানাডিয়ান ডলার', category: 'forex', twelveData: 'USD/CAD', yahoo: 'USDCAD=X', basePrice: 1.3642, precision: 5, volatility: 0.0009 },
  { id: 'nzd-usd', symbol: 'NZD/USD', name: 'New Zealand Dollar / US Dollar', nameBn: 'নিউজিল্যান্ড ডলার / ইউএস ডলার', category: 'forex', twelveData: 'NZD/USD', yahoo: 'NZDUSD=X', basePrice: 0.6012, precision: 5, volatility: 0.0013 },
  { id: 'eur-gbp', symbol: 'EUR/GBP', name: 'Euro / Pound', nameBn: 'ইউরো / পাউন্ড', category: 'forex', twelveData: 'EUR/GBP', yahoo: 'EURGBP=X', basePrice: 0.8524, precision: 5, volatility: 0.0008 },
  { id: 'eur-jpy', symbol: 'EUR/JPY', name: 'Euro / Yen', nameBn: 'ইউরো / ইয়েন', category: 'forex', twelveData: 'EUR/JPY', yahoo: 'EURJPY=X', basePrice: 164.18, precision: 3, volatility: 0.0011 },
  { id: 'gbp-jpy', symbol: 'GBP/JPY', name: 'Pound / Yen', nameBn: 'পাউন্ড / ইয়েন', category: 'forex', twelveData: 'GBP/JPY', yahoo: 'GBPJPY=X', basePrice: 192.54, precision: 3, volatility: 0.0013 },
  { id: 'eur-chf', symbol: 'EUR/CHF', name: 'Euro / Swiss Franc', nameBn: 'ইউরো / সুইস ফ্রাঙ্ক', category: 'forex', twelveData: 'EUR/CHF', yahoo: 'EURCHF=X', basePrice: 0.9768, precision: 5, volatility: 0.0007 },
  { id: 'aud-jpy', symbol: 'AUD/JPY', name: 'Australian Dollar / Yen', nameBn: 'অস্ট্রেলিয়ান ডলার / ইয়েন', category: 'forex', twelveData: 'AUD/JPY', yahoo: 'AUDJPY=X', basePrice: 99.68, precision: 3, volatility: 0.0014 },
  { id: 'chf-jpy', symbol: 'CHF/JPY', name: 'Swiss Franc / Yen', nameBn: 'সুইস ফ্রাঙ্ক / ইয়েন', category: 'forex', twelveData: 'CHF/JPY', yahoo: 'CHFJPY=X', basePrice: 168.02, precision: 3, volatility: 0.0011 },
  { id: 'cad-jpy', symbol: 'CAD/JPY', name: 'Canadian Dollar / Yen', nameBn: 'কানাডিয়ান ডলার / ইয়েন', category: 'forex', twelveData: 'CAD/JPY', yahoo: 'CADJPY=X', basePrice: 111.02, precision: 3, volatility: 0.0012 },
  { id: 'nzd-jpy', symbol: 'NZD/JPY', name: 'New Zealand Dollar / Yen', nameBn: 'নিউজিল্যান্ড ডলার / ইয়েন', category: 'forex', twelveData: 'NZD/JPY', yahoo: 'NZDJPY=X', basePrice: 91.04, precision: 3, volatility: 0.0015 },
  { id: 'eur-aud', symbol: 'EUR/AUD', name: 'Euro / Australian Dollar', nameBn: 'ইউরো / অস্ট্রেলিয়ান ডলার', category: 'forex', twelveData: 'EUR/AUD', yahoo: 'EURAUD=X', basePrice: 1.6468, precision: 5, volatility: 0.0011 },
  { id: 'eur-cad', symbol: 'EUR/CAD', name: 'Euro / Canadian Dollar', nameBn: 'ইউরো / কানাডিয়ান ডলার', category: 'forex', twelveData: 'EUR/CAD', yahoo: 'EURCAD=X', basePrice: 1.4792, precision: 5, volatility: 0.001 },
  { id: 'gbp-aud', symbol: 'GBP/AUD', name: 'Pound / Australian Dollar', nameBn: 'পাউন্ড / অস্ট্রেলিয়ান ডলার', category: 'forex', twelveData: 'GBP/AUD', yahoo: 'GBPAUD=X', basePrice: 1.9318, precision: 5, volatility: 0.0013 },
  { id: 'gbp-cad', symbol: 'GBP/CAD', name: 'Pound / Canadian Dollar', nameBn: 'পাউন্ড / কানাডিয়ান ডলার', category: 'forex', twelveData: 'GBP/CAD', yahoo: 'GBPCAD=X', basePrice: 1.7324, precision: 5, volatility: 0.0012 },
  { id: 'aud-nzd', symbol: 'AUD/NZD', name: 'Australian Dollar / New Zealand Dollar', nameBn: 'অস্ট্রেলিয়ান ডলার / নিউজিল্যান্ড ডলার', category: 'forex', twelveData: 'AUD/NZD', yahoo: 'AUDNZD=X', basePrice: 1.0952, precision: 5, volatility: 0.0009 },
  { id: 'aud-cad', symbol: 'AUD/CAD', name: 'Australian Dollar / Canadian Dollar', nameBn: 'অস্ট্রেলিয়ান ডলার / কানাডিয়ান ডলার', category: 'forex', twelveData: 'AUD/CAD', yahoo: 'AUDCAD=X', basePrice: 0.8984, precision: 5, volatility: 0.0011 },
  { id: 'usd-sgd', symbol: 'USD/SGD', name: 'US Dollar / Singapore Dollar', nameBn: 'ইউএস ডলার / সিঙ্গাপুর ডলার', category: 'forex', twelveData: 'USD/SGD', yahoo: 'USDSGD=X', basePrice: 1.3428, precision: 5, volatility: 0.0006 },
  { id: 'usd-hkd', symbol: 'USD/HKD', name: 'US Dollar / Hong Kong Dollar', nameBn: 'ইউএস ডলার / হংকং ডলার', category: 'forex', twelveData: 'USD/HKD', yahoo: 'USDHKD=X', basePrice: 7.8124, precision: 5, volatility: 0.0002 },
  { id: 'usd-mxn', symbol: 'USD/MXN', name: 'US Dollar / Mexican Peso', nameBn: 'ইউএস ডলার / মেক্সিকান পেসো', category: 'forex', twelveData: 'USD/MXN', yahoo: 'USDMXN=X', basePrice: 17.124, precision: 4, volatility: 0.0018 },
  { id: 'usd-zar', symbol: 'USD/ZAR', name: 'US Dollar / South African Rand', nameBn: 'ইউএস ডলার / দক্ষিণ আফ্রিকান র্যান্ড', category: 'forex', twelveData: 'USD/ZAR', yahoo: 'USDZAR=X', basePrice: 18.642, precision: 4, volatility: 0.0022 },
  { id: 'usd-try', symbol: 'USD/TRY', name: 'US Dollar / Turkish Lira', nameBn: 'ইউএস ডলার / তুর্কি লিরা', category: 'forex', twelveData: 'USD/TRY', yahoo: 'USDTRY=X', basePrice: 32.418, precision: 4, volatility: 0.0028 },
  { id: 'xau-usd', symbol: 'XAU/USD', name: 'Gold', nameBn: 'স্বর্ণ (গোল্ড)', category: 'forex', twelveData: 'XAU/USD', yahoo: 'XAUUSD=X', basePrice: 2385.4, precision: 2, volatility: 0.0022 },
  { id: 'xag-usd', symbol: 'XAG/USD', name: 'Silver', nameBn: 'রূপা (সিলভার)', category: 'forex', twelveData: 'XAG/USD', yahoo: 'XAGUSD=X', basePrice: 28.142, precision: 3, volatility: 0.0032 },
];

const SCAN_ASSET_IDS = ['btc-usdt', 'eth-usdt', 'sol-usdt', 'eur-usd', 'gbp-usd', 'usd-jpy', 'xau-usd'];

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
// Live-matching freshness: the analysis cache is short so the 60s client
// re-poll always recomputes from recent candles. The AI explanation is cached
// separately (per signal decision) so this does not multiply Gemini calls.
const CACHE_TTL_MS = 60_000;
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

const MARKET_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function fetchWithTimeout(url: string, timeoutMs: number, headers?: Record<string, string>): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, headers });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Market data: live fetch with per-provider breaker + simulated fallback */
/* ------------------------------------------------------------------ */

// Per-provider circuit breakers. A failure of ONE provider (e.g. Binance)
// only backs off that provider for 60s — it never forces the other providers
// (Yahoo / Twelve Data) or other asset classes into simulated mode.
const PROVIDER_BACKOFF_MS = 60_000;
const providerBlockedUntil: Record<string, number> = { binance: 0, twelvedata: 0, alphavantage: 0, tiingo: 0, polygon: 0, yahoo: 0 };
function providerBlocked(name: string): boolean {
  return Date.now() < (providerBlockedUntil[name] ?? 0);
}
function blockProvider(name: string): void {
  providerBlockedUntil[name] = Date.now() + PROVIDER_BACKOFF_MS;
}

/**
 * TwelveData free-tier credit budget. The free plan allows ~8 API credits per
 * minute (1 credit per symbol). We cap at 7 to leave headroom, and track usage
 * in a rolling 60s window so scanning many forex pairs never blows the limit —
 * pairs beyond the budget fall back to clearly-labelled simulated data.
 */
const TD_CREDIT_BUDGET = 7;
let tdCreditWindowStart = 0;
let tdCreditsUsed = 0;

function tdRemainingCredits(): number {
  const now = Date.now();
  if (now - tdCreditWindowStart >= 60_000) {
    tdCreditWindowStart = now;
    tdCreditsUsed = 0;
  }
  return Math.max(0, TD_CREDIT_BUDGET - tdCreditsUsed);
}

function tdConsumeCredits(n: number): void {
  tdRemainingCredits(); // reset window if stale
  tdCreditsUsed += n;
}

/**
 * Rolling-window rate budgets for the extra free providers, mirroring the
 * TwelveData credit guard so a multi-pair scan never blows a free quota:
 *   - AlphaVantage free ≈ 25 requests/day  → cap 20/day (headroom).
 *   - Tiingo Starter ≈ 50 requests/hour, 1,000/day → cap 45/hour + 900/day.
 *   - Polygon/Massive free ≈ 5 calls/min   → cap 4/min.
 * Pairs beyond a budget fall through to the next provider / keyless Yahoo.
 * State persists to market-analysis-budgets.json (PHP mirrors it in tb_cache),
 * so a server restart cannot reset a free quota mid-window.
 */
const PROVIDER_BUDGETS: Record<string, { windowMs: number; max: number }> = {
  alphavantage: { windowMs: 86_400_000, max: 20 },
  tiingo: { windowMs: 3_600_000, max: 45 },
  tiingo_daily: { windowMs: 86_400_000, max: 900 },
  polygon: { windowMs: 60_000, max: 4 },
};
const BUDGETS_FILE = path.resolve(__dirname, 'market-analysis-budgets.json');
const providerBudgetState: Record<string, { start: number; used: number }> = {};
let budgetStateLoaded = false;
function loadBudgetState(): void {
  if (budgetStateLoaded) return;
  budgetStateLoaded = true;
  try {
    const j = JSON.parse(fs.readFileSync(BUDGETS_FILE, 'utf-8'));
    if (j && typeof j === 'object') {
      for (const k of Object.keys(PROVIDER_BUDGETS)) {
        const s = (j as any)[k];
        if (s && Number.isFinite(s.start) && Number.isFinite(s.used) && s.used >= 0) providerBudgetState[k] = { start: s.start, used: s.used };
      }
    }
  } catch { /* first run / corrupt file → fresh windows */ }
}
function saveBudgetState(): void {
  try { fs.writeFileSync(BUDGETS_FILE, JSON.stringify(providerBudgetState), 'utf-8'); } catch { /* best-effort */ }
}
export function providerBudgetRemaining(name: string): number {
  const cfg = PROVIDER_BUDGETS[name];
  if (!cfg) return Infinity;
  loadBudgetState();
  const now = Date.now();
  const st = providerBudgetState[name] || (providerBudgetState[name] = { start: now, used: 0 });
  if (now - st.start >= cfg.windowMs) { st.start = now; st.used = 0; }
  return Math.max(0, cfg.max - st.used);
}
export function providerBudgetConsume(name: string, n: number): void {
  providerBudgetRemaining(name);
  providerBudgetState[name].used += n;
  saveBudgetState();
}

/**
 * Batch-fetch several forex symbols in ONE TwelveData request (the batch
 * endpoint returns an object keyed by symbol). Respects the credit budget and
 * populates the candle cache so the subsequent per-asset analysis hits cache.
 */
async function prewarmForexCache(assets: AnalysisAsset[], tfKey: string): Promise<void> {
  const stillNeeded = () => assets.filter((a) => {
    const hit = candleCache.get(`${a.id}|${tfKey}`);
    return !(hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS);
  });
  let needed = stillNeeded();
  if (needed.length === 0) return;

  // Preferred: one Twelve Data batch request (panel key → env fallback).
  const twelveKey = marketDataKey('twelvedata', 'TWELVE_DATA_API_KEY');
  if (twelveKey && !providerBlocked('twelvedata')) {
    const batch = needed.filter((a) => a.twelveData).slice(0, tdRemainingCredits());
    if (batch.length > 0) {
      const tf = TIMEFRAMES[tfKey];
      const symbols = batch.map((a) => a.twelveData!).join(',');
      try {
        const res = await fetchWithTimeout(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbols)}&interval=${tf.twelveData}&outputsize=${CANDLE_COUNT}&apikey=${encodeURIComponent(twelveKey)}`,
          8000
        );
        if (res.ok) {
          const json: any = await res.json();
          tdConsumeCredits(batch.length);
          let any = false;
          for (const a of batch) {
            const sym = a.twelveData!;
            // Batch response is keyed by symbol; a single-symbol request is flat.
            const node = batch.length === 1 ? json : json?.[sym];
            const parsed = parseTwelveData(node);
            if (parsed) {
              candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: 'live', note: 'twelvedata' }, at: Date.now() });
              any = true;
            }
          }
          if (!any) blockProvider('twelvedata');
        } else {
          blockProvider('twelvedata');
        }
      } catch {
        blockProvider('twelvedata');
      }
    }
  }

  // Remaining pairs: the other keyed free providers (budget-guarded), in the
  // same order as the single-asset path — Tiingo (45/hr) then AlphaVantage
  // (20/day). Each backs off independently so one outage cannot silence all.
  needed = stillNeeded();
  const tiingoKey = marketDataKey('tiingo', 'TIINGO_API_KEY');
  const avKey = marketDataKey('alphavantage', 'ALPHA_VANTAGE_API_KEY');
  if (needed.length && (tiingoKey || avKey)) {
    for (const a of needed) {
      if (!a.twelveData) continue;
      let parsed = tiingoKey ? await fetchTiingoCandles(a, tfKey, tiingoKey) : null;
      let note = 'tiingo';
      if (!parsed && avKey) { parsed = await fetchAlphaVantageCandles(a, tfKey, avKey); note = 'alphavantage'; }
      if (parsed) candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: 'live', note }, at: Date.now() });
    }
  }

  // Keyless fallback: Yahoo Finance covers every forex pair + metals without
  // an API key, so forex scans stay LIVE even with no keyed provider at all.
  needed = stillNeeded();
  if (needed.length) await prewarmYahooCache(needed, tfKey);

  // Polygon/Massive last (free tier is end-of-day) for anything still missing.
  needed = stillNeeded();
  const polygonKey = marketDataKey('polygon', 'POLYGON_API_KEY');
  if (needed.length && polygonKey) {
    for (const a of needed) {
      if (!a.twelveData) continue;
      const parsed = await fetchPolygonCandles(a, tfKey, polygonKey);
      if (parsed) candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: 'live', note: 'polygon' }, at: Date.now() });
    }
  }
}

/** Warm the candle cache from Yahoo for several assets in parallel (keyless). */
async function prewarmYahooCache(assets: AnalysisAsset[], tfKey: string): Promise<void> {
  if (providerBlocked('yahoo')) return;
  const needed = assets.filter((a) => {
    if (!a.yahoo) return false;
    const hit = candleCache.get(`${a.id}|${tfKey}`);
    return !(hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS);
  });
  if (needed.length === 0) return;
  // Limit concurrency so a 28-pair scan does not open 28 sockets at once.
  const CONCURRENCY = 6;
  for (let i = 0; i < needed.length; i += CONCURRENCY) {
    const chunk = needed.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (a) => {
        const parsed = await fetchYahooCandles(a, tfKey);
        if (parsed) {
          candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: 'live', note: 'yahoo' }, at: Date.now() });
        }
      })
    );
    if (providerBlocked('yahoo')) return; // stop early once Yahoo backs off
  }
}

interface CandleFetchResult {
  candles: Candle[];
  dataSource: 'live' | 'simulated';
  note?: string;
}

/** Reliability report for the candle series the signal is computed from. */
interface DataQualityInfo {
  freshness: 'FRESH' | 'DELAYED' | 'STALE';
  lastCandleAt: number;
  ageMinutes: number;
  /** Missing candle intervals in the last 120 bars (feed gaps). */
  gaps: number;
  /** Last candle range is abnormally large vs the recent median (bad tick). */
  spike: boolean;
  /** Forex/metals weekend closure — no fresh quotes are arriving. */
  marketClosed: boolean;
}

/**
 * Drop malformed bars (bad OHLC relationships, non-positive prices), sort by
 * time and de-duplicate timestamps so indicators never see corrupt input.
 */
function sanitizeCandles(candles: Candle[]): Candle[] {
  const valid = candles.filter(
    (c) =>
      Number.isFinite(c.time) && c.time > 0 &&
      [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0) &&
      c.high >= c.low &&
      c.high >= Math.max(c.open, c.close) &&
      c.low <= Math.min(c.open, c.close)
  );
  valid.sort((a, b) => a.time - b.time);
  const byTime = new Map<number, Candle>();
  for (const c of valid) byTime.set(c.time, c);
  return [...byTime.values()];
}

/** Assess freshness, gaps, bad-tick spikes and weekend closure of a series. */
function assessDataQuality(candles: Candle[], tfMs: number, category: string, now: number): DataQualityInfo {
  const lastTime = candles.length ? candles[candles.length - 1].time : now;
  const ageMs = Math.max(0, now - lastTime);
  const freshness: DataQualityInfo['freshness'] = ageMs < 1.5 * tfMs ? 'FRESH' : ageMs < 3 * tfMs ? 'DELAYED' : 'STALE';
  const recent = candles.slice(-120);
  let gaps = 0;
  for (let i = 1; i < recent.length; i++) {
    if (recent[i].time - recent[i - 1].time > 1.5 * tfMs) gaps++;
  }
  const ranges = candles.slice(-30).map((c) => c.high - c.low).sort((a, b) => a - b);
  const median = ranges.length ? ranges[Math.floor(ranges.length / 2)] : 0;
  const lastRange = candles.length ? candles[candles.length - 1].high - candles[candles.length - 1].low : 0;
  const spike = median > 0 && lastRange > 6 * median;
  const d = new Date(now);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  const marketClosed = category !== 'crypto' && (day === 6 || (day === 0 && hour < 21) || (day === 5 && hour >= 22));
  return {
    freshness,
    lastCandleAt: lastTime,
    ageMinutes: Math.round((ageMs / 60000) * 10) / 10,
    gaps,
    spike,
    marketClosed,
  };
}

/* ------------------------------------------------------------------ */
/* Fundamental + sentiment layer (the 3-pillar analysis framework)     */
/* ------------------------------------------------------------------ */

interface NewsEvent {
  title: string;
  currency: string;
  time: number;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
}

interface NewsBlackout {
  active: boolean;
  title: string | null;
  currency: string | null;
  minutesUntil: number | null;
  source: 'calendar' | 'nfp-rule' | null;
}

interface FundamentalInfo {
  newsBlackout: NewsBlackout;
  currencyStrength: { base: number | null; quote: number | null; baseRank: number | null; quoteRank: number | null; pairsUsed: number } | null;
}

interface SentimentInfo {
  fearGreed: { value: number; label: string } | null;
  risk: { score: number; label: 'RISK_ON' | 'RISK_OFF' | 'MIXED' } | null;
}

interface AnalysisContext {
  fundamental: FundamentalInfo;
  sentiment: SentimentInfo;
  broker: BrokerSessionState;
}

const KNOWN_CCY = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'];
// How each currency tends to move when the market is risk-on (positive = gains).
const RISK_ON_SENS: Record<string, number> = { AUD: 2, NZD: 2, CAD: 1, EUR: 1, GBP: 1, USD: -1, JPY: -2, CHF: -2, XAU: -2, XAG: -2 };

/** Currencies whose high-impact news can move this asset. */
function assetCurrencies(asset: AnalysisAsset): string[] {
  if (asset.category === 'crypto') return ['USD'];
  return asset.id.split('-').map((p) => p.toUpperCase());
}

/** First Friday of the current UTC month at 13:30 UTC (US NFP release). */
function nfpTimeThisMonth(now: number): number {
  const d = new Date(now);
  const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 13, 30, 0);
  const dow = new Date(first).getUTCDay();
  return first + ((5 - dow + 7) % 7) * 86400000;
}

/** Normalize the ForexFactory weekly JSON export into HIGH/MEDIUM/LOW events. */
function parseCalendarEvents(raw: unknown): NewsEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: NewsEvent[] = [];
  for (const e of raw as any[]) {
    const time = Date.parse(String(e?.date));
    const currency = String(e?.country || '').toUpperCase();
    if (!Number.isFinite(time) || !currency) continue;
    const imp = String(e?.impact || '').toUpperCase();
    out.push({
      title: String(e?.title || ''),
      currency,
      time,
      impact: imp === 'HIGH' ? 'HIGH' : imp === 'MEDIUM' ? 'MEDIUM' : 'LOW',
    });
  }
  return out;
}

/**
 * News blackout: a HIGH-impact event for one of the asset's currencies within
 * 30 min before / 15 min after release. Falls back to the deterministic NFP
 * first-Friday rule when the live calendar is unavailable.
 */
function newsBlackout(currencies: string[], now: number, events: NewsEvent[]): NewsBlackout {
  for (const e of events) {
    if (e.impact !== 'HIGH' || !currencies.includes(e.currency)) continue;
    const diffMin = (e.time - now) / 60000;
    if (diffMin <= 30 && diffMin >= -15) {
      return { active: true, title: e.title, currency: e.currency, minutesUntil: Math.round(diffMin), source: 'calendar' };
    }
  }
  if (currencies.includes('USD')) {
    const diffMin = (nfpTimeThisMonth(now) - now) / 60000;
    if (diffMin <= 30 && diffMin >= -15) {
      return { active: true, title: 'US Non-Farm Payrolls (NFP)', currency: 'USD', minutesUntil: Math.round(diffMin), source: 'nfp-rule' };
    }
  }
  return { active: false, title: null, currency: null, minutesUntil: null, source: null };
}

/** 24-candle percent change of a series (null if too short). */
function seriesChangePct(candles: Candle[] | null): number | null {
  if (!candles || candles.length < 25) return null;
  const prev = candles[candles.length - 25].close;
  return prev > 0 ? ((candles[candles.length - 1].close - prev) / prev) * 100 : null;
}

/** Risk-on/risk-off gauge from AUD/JPY, USD/JPY and gold (price-based proxy). */
function computeRiskSentiment(audjpy: Candle[] | null, usdjpy: Candle[] | null, xau: Candle[] | null): SentimentInfo['risk'] {
  const dead = 0.15;
  const votes: number[] = [];
  const a = seriesChangePct(audjpy);
  const u = seriesChangePct(usdjpy);
  const g = seriesChangePct(xau);
  if (a != null) votes.push(a > dead ? 1 : a < -dead ? -1 : 0);
  if (u != null) votes.push(u > dead ? 1 : u < -dead ? -1 : 0);
  if (g != null) votes.push(g > dead ? -1 : g < -dead ? 1 : 0);
  if (votes.length < 2) return null;
  const score = Math.round((votes.reduce((s, v) => s + v, 0) / votes.length) * 100);
  const label: 'RISK_ON' | 'RISK_OFF' | 'MIXED' = score >= 34 ? 'RISK_ON' : score <= -34 ? 'RISK_OFF' : 'MIXED';
  return { score, label };
}

/** Average 24-candle strength of each major currency across cached pairs. */
function computeCurrencyStrength(pairs: { id: string; candles: Candle[] | null }[]): Record<string, number> | null {
  const sums: Record<string, number> = {};
  const counts: Record<string, number> = {};
  let used = 0;
  for (const { id, candles } of pairs) {
    const chg = seriesChangePct(candles);
    if (chg == null) continue;
    const [b, q] = id.split('-').map((s) => s.toUpperCase());
    if (!KNOWN_CCY.includes(b) || !KNOWN_CCY.includes(q)) continue;
    sums[b] = (sums[b] || 0) + chg; counts[b] = (counts[b] || 0) + 1;
    sums[q] = (sums[q] || 0) - chg; counts[q] = (counts[q] || 0) + 1;
    used++;
  }
  if (used < 6) return null;
  const out: Record<string, number> = {};
  for (const c of Object.keys(sums)) out[c] = sums[c] / counts[c];
  return out;
}

/** Build the fundamental + sentiment context for an asset from cached data. */
/* ------------------------------------------------------------------ */
/* Dual broker layer — Exness + generic MT5 (selectable)               */
/* ------------------------------------------------------------------ */

export type BrokerMode = 'exness' | 'mt5';
export type ExnessAccount = 'standard' | 'cent' | 'pro';

/** User-configurable broker settings (persisted client-side in localStorage). */
export interface BrokerSettings {
  /** Which broker profile to use. */
  broker: BrokerMode;
  /** Exness account type → symbol suffix (standard m / cent c / pro plain). */
  exnessAccount: ExnessAccount;
  /** Generic MT5 symbol suffix, e.g. '' | 'm' | '.a' | '#'. */
  suffix: string;
  /** Generic MT5 server UTC offset; 'auto' = EET (GMT+2 winter / GMT+3 US summer). Exness is always UTC+0. */
  serverOffset: 'auto' | number;
  /** Generic MT5 gold ounces per 1.00 lot (Exness is fixed at 100). */
  goldContract: number;
  /** Generic MT5 max order volume in lots (Exness uses its own day/night caps). */
  maxLot: number;
}

export const DEFAULT_BROKER_SETTINGS: BrokerSettings = { broker: 'exness', exnessAccount: 'standard', suffix: '', serverOffset: 'auto', goldContract: 100, maxLot: 100 };

export interface BrokerInfo {
  broker: BrokerMode;
  /** MT symbol you type in Market Watch (base + broker suffix). */
  symbol: string;
  baseSymbol: string;
  /** Units per 1.00 lot (forex 100k base ccy, gold 100 oz, silver 5000 oz, crypto 1 coin). */
  contractSize: number;
  pipSize: number;
  minLot: number;
  lotStep: number;
  /** USD value of 1 pip per 1.00 lot at the given price (null when quote→USD unknown). */
  pipValueUsd: number | null;
  quoteToUsd: number | null;
  /** Max order volume (lots): Exness day cap, or the generic MT5 broker limit. */
  maxLot: number;
  /** Exness night-window cap (null for generic MT5). */
  maxLotNight: number | null;
  /** Resolved broker server UTC offset (Exness = 0). */
  serverOffsetHours: number;
  /** Exness Standard Cent account (balance shown in USC). */
  centAccount: boolean;
}

/** Base MT symbol for an asset. Crypto maps USDT pairs to BTCUSD-style CFDs. */
function brokerBaseSymbol(asset: AnalysisAsset): string {
  if (asset.category === 'crypto') return asset.id.split('-')[0].toUpperCase() + 'USD'; // btc-usdt -> BTCUSD
  return asset.id.split('-').map((p) => p.toUpperCase()).join(''); // xau-usd -> XAUUSD
}

/** USD value of the quote currency (1 if quote is USD). Uses cached candles or the pair list. */
function quoteToUsdRate(asset: AnalysisAsset, tfKey: string, price: number): number | null {
  if (asset.category === 'crypto') return 1; // USDT ≈ USD
  const [base, quote] = asset.id.split('-').map((x) => x.toUpperCase());
  if (quote === 'USD') return 1;
  if (base === 'USD') return price > 0 ? 1 / price : null; // USD/JPY etc: own price is the USD→quote rate
  const direct = ANALYSIS_ASSETS.find((a) => a.id === `${quote.toLowerCase()}-usd`);
  if (direct) {
    const c = cachedCandlesOnly(direct, tfKey);
    if (c && c.length) return c[c.length - 1].close;
    return direct.basePrice;
  }
  const inverse = ANALYSIS_ASSETS.find((a) => a.id === `usd-${quote.toLowerCase()}`);
  if (inverse) {
    const c = cachedCandlesOnly(inverse, tfKey);
    const p = c && c.length ? c[c.length - 1].close : inverse.basePrice;
    return p > 0 ? 1 / p : null;
  }
  return null;
}

/** Exness contract specification (fixed per instrument). */
function exnessContract(asset: AnalysisAsset): { contractSize: number; pipSize: number; maxLotDay: number; maxLotNight: number } {
  if (asset.category === 'crypto') return { contractSize: 1, pipSize: 0.01, maxLotDay: 200, maxLotNight: 60 };
  if (asset.id === 'xau-usd') return { contractSize: 100, pipSize: 0.01, maxLotDay: 200, maxLotNight: 20 };
  if (asset.id === 'xag-usd') return { contractSize: 5000, pipSize: 0.01, maxLotDay: 200, maxLotNight: 20 };
  return { contractSize: 100000, pipSize: asset.precision >= 4 ? 0.0001 : 0.01, maxLotDay: 200, maxLotNight: 60 };
}

/** Generic MT5 contract specification — gold contract configurable per broker. */
function mt5Contract(asset: AnalysisAsset, settings: BrokerSettings): { contractSize: number; pipSize: number } {
  if (asset.category === 'crypto') return { contractSize: 1, pipSize: 0.01 };
  if (asset.id === 'xau-usd') return { contractSize: settings.goldContract > 0 ? settings.goldContract : 100, pipSize: 0.01 };
  if (asset.id === 'xag-usd') return { contractSize: 5000, pipSize: 0.01 };
  return { contractSize: 100000, pipSize: asset.precision >= 4 ? 0.0001 : 0.01 };
}

/** Resolve the broker server UTC offset. Exness = 0; generic MT5 'auto' = EET (NY-close aligned). */
function brokerServerOffset(settings: BrokerSettings, now: number): number {
  if (settings.broker === 'exness') return 0;
  if (typeof settings.serverOffset === 'number') return settings.serverOffset;
  return brokerIsSummer(now) ? 3 : 2;
}

function brokerInfo(asset: AnalysisAsset, tfKey: string, price: number, settings: BrokerSettings): BrokerInfo {
  const q = quoteToUsdRate(asset, tfKey, price);
  const base = brokerBaseSymbol(asset);
  const pipOf = (contractSize: number, pipSize: number) => (q != null ? Number((pipSize * contractSize * q).toFixed(4)) : null);
  const quote = q != null ? Number(q.toFixed(6)) : null;
  if (settings.broker === 'exness') {
    const spec = exnessContract(asset);
    const suffix = settings.exnessAccount === 'standard' ? 'm' : settings.exnessAccount === 'cent' ? 'c' : '';
    return {
      broker: 'exness', symbol: base + suffix, baseSymbol: base,
      contractSize: spec.contractSize, pipSize: spec.pipSize, minLot: 0.01, lotStep: 0.01,
      pipValueUsd: pipOf(spec.contractSize, spec.pipSize), quoteToUsd: quote,
      maxLot: spec.maxLotDay, maxLotNight: spec.maxLotNight, serverOffsetHours: 0,
      centAccount: settings.exnessAccount === 'cent',
    };
  }
  const spec = mt5Contract(asset, settings);
  return {
    broker: 'mt5', symbol: base + settings.suffix, baseSymbol: base,
    contractSize: spec.contractSize, pipSize: spec.pipSize, minLot: 0.01, lotStep: 0.01,
    pipValueUsd: pipOf(spec.contractSize, spec.pipSize), quoteToUsd: quote,
    maxLot: settings.maxLot > 0 ? settings.maxLot : 100, maxLotNight: null,
    serverOffsetHours: brokerServerOffset(settings, Date.now()), centAccount: false,
  };
}

/**
 * Risk-based lot size. risk = balance × riskPct; stop distance × contract size ×
 * quote→USD = USD risk per lot. Rounds DOWN to 0.01. Caps: Exness night window,
 * generic MT5 broker max lot.
 */
function brokerLotSuggestion(balanceUsd: number, riskPct: number, entry: number, stopLoss: number, info: BrokerInfo): { lots: number; riskUsd: number; usdPerLot: number | null; cappedByNight: boolean; cappedByMax: boolean } | null {
  if (!(balanceUsd > 0) || !(riskPct > 0) || !(entry > 0) || !(stopLoss > 0) || info.quoteToUsd == null) return null;
  const dist = Math.abs(entry - stopLoss);
  if (dist <= 0) return null;
  const usdPerLot = dist * info.contractSize * info.quoteToUsd;
  if (usdPerLot <= 0) return null;
  const riskUsd = (balanceUsd * riskPct) / 100;
  // +1e-9 counters float error at exact lot boundaries (e.g. 1.10-1.095).
  let lots = Math.floor((riskUsd / usdPerLot) / info.lotStep + 1e-9) * info.lotStep;
  lots = Number(lots.toFixed(2));
  const cappedByMax = lots > info.maxLot;
  const cappedByNight = info.maxLotNight != null && lots > info.maxLotNight;
  if (lots < info.minLot) lots = 0; // below minimum — report 0 so the UI warns
  return { lots, riskUsd: Number(riskUsd.toFixed(2)), usdPerLot: Number(usdPerLot.toFixed(2)), cappedByNight, cappedByMax };
}

/* US DST: 2nd Sunday March → 1st Sunday November (shared by both brokers). */
function brokerIsSummer(now: number): boolean {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month, 1));
    const offset = (7 - first.getUTCDay()) % 7;
    return Date.UTC(y, month, 1 + offset + (n - 1) * 7);
  };
  const start = nthSunday(2, 2);
  const end = nthSunday(10, 1);
  return now >= start && now < end;
}

export interface BrokerSessionState {
  /** OPEN | ROLLOVER (thin liquidity) | DAILY_BREAK (metals) | CLOSED (weekend). */
  state: 'OPEN' | 'ROLLOVER' | 'DAILY_BREAK' | 'CLOSED';
  summer: boolean;
  serverOffsetHours: number;
  noteEn: string;
  noteBn: string;
}

/** Exness trading sessions (server = UTC+0). */
function exnessSession(asset: AnalysisAsset, now: number): BrokerSessionState {
  const summer = brokerIsSummer(now);
  if (asset.category === 'crypto') {
    return { state: 'OPEN', summer, serverOffsetHours: 0, noteEn: 'Exness crypto CFDs trade 24/7.', noteBn: 'Exness ক্রিপ্টো CFD ২৪/৭ খোলা থাকে।' };
  }
  const d = new Date(now);
  const day = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const isMetal = asset.id === 'xau-usd' || asset.id === 'xag-usd';
  const friClose = summer ? 1259 : 1319;
  const sunOpen = summer ? 1265 : 1325;
  const metalFriClose = summer ? 1258 : 1318;
  const metalSunOpen = summer ? 1321 : 1381;
  const weeklyClosed = day === 6 || (day === 5 && mins >= (isMetal ? metalFriClose : friClose)) || (day === 0 && mins < (isMetal ? metalSunOpen : sunOpen));
  if (weeklyClosed) {
    return { state: 'CLOSED', summer, serverOffsetHours: 0, noteEn: 'Exness market closed for the weekend — no new trades until Sunday reopen (UTC).', noteBn: 'Exness মার্কেট সাপ্তাহিক ছুটিতে বন্ধ — রবিবার রিওপেন (UTC) পর্যন্ত নতুন ট্রেড নয়।' };
  }
  if (isMetal) {
    const breakStart = summer ? 1258 : 1318;
    const breakEnd = summer ? 1321 : 1381;
    if (mins >= breakStart && mins < breakEnd) {
      return { state: 'DAILY_BREAK', summer, serverOffsetHours: 0, noteEn: 'Gold/silver daily break on Exness — trading paused ~1 hour; wait for reopen.', noteBn: 'Exness-এ সোনা/রূপার দৈনিক বিরতি — প্রায় ১ ঘণ্টা ট্রেড বন্ধ; রিওপেনের জন্য অপেক্ষা করুন।' };
    }
  }
  const rollStart = summer ? 1260 : 1320;
  if (mins >= rollStart && mins < rollStart + 60) {
    return { state: 'ROLLOVER', summer, serverOffsetHours: 0, noteEn: 'Exness rollover window — spreads widen and liquidity thins; avoid new entries.', noteBn: 'Exness রোলওভার উইন্ডো — স্প্রেড বাড়ে ও লিকুইডিটি কমে; নতুন এন্ট্রি এড়িয়ে চলুন।' };
  }
  return { state: 'OPEN', summer, serverOffsetHours: 0, noteEn: 'Exness market open.', noteBn: 'Exness মার্কেট খোলা।' };
}

/** Generic MT5 sessions anchored to the New York close (17:00 ET). */
function mt5Session(asset: AnalysisAsset, now: number, settings: BrokerSettings): BrokerSessionState {
  const summer = brokerIsSummer(now);
  const off = brokerServerOffset(settings, now);
  if (asset.category === 'crypto') {
    return { state: 'OPEN', summer, serverOffsetHours: off, noteEn: 'Most MT5 crypto CFDs trade 24/7 (confirm with your broker).', noteBn: 'বেশিরভাগ MT5 ক্রিপ্টো CFD ২৪/৭ খোলা থাকে (আপনার ব্রোকারে মিলিয়ে নিন)।' };
  }
  const d = new Date(now);
  const day = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const isMetal = asset.id === 'xau-usd' || asset.id === 'xag-usd';
  const friClose = summer ? 21 * 60 : 22 * 60;
  const sunOpen = isMetal ? (summer ? 22 * 60 : 23 * 60) : (summer ? 21 * 60 : 22 * 60);
  const weeklyClosed = day === 6 || (day === 5 && mins >= friClose) || (day === 0 && mins < sunOpen);
  if (weeklyClosed) {
    return { state: 'CLOSED', summer, serverOffsetHours: off, noteEn: 'Market closed for the weekend — no new trades until the Sunday reopen (New York time).', noteBn: 'মার্কেট সাপ্তাহিক ছুটিতে বন্ধ — রবিবার রিওপেন (নিউইয়র্ক সময়) পর্যন্ত নতুন ট্রেড নয়।' };
  }
  if (isMetal) {
    const breakStart = summer ? 21 * 60 : 22 * 60;
    if (mins >= breakStart && mins < breakStart + 60) {
      return { state: 'DAILY_BREAK', summer, serverOffsetHours: off, noteEn: 'Gold/silver daily break (~17:00–18:00 New York) — trading paused ~1 hour; wait for reopen.', noteBn: 'সোনা/রূপার দৈনিক বিরতি (~১৭:০০–১৮:০০ নিউইয়র্ক) — প্রায় ১ ঘণ্টা ট্রেড বন্ধ; রিওপেনের জন্য অপেক্ষা করুন।' };
    }
  }
  const rollStart = summer ? 21 * 60 : 22 * 60;
  if (mins >= rollStart && mins < rollStart + 60) {
    return { state: 'ROLLOVER', summer, serverOffsetHours: off, noteEn: 'Rollover window (~17:00 New York) — spreads widen and liquidity thins; avoid new entries.', noteBn: 'রোলওভার উইন্ডো (~১৭:০০ নিউইয়র্ক) — স্প্রেড বাড়ে ও লিকুইডিটি কমে; নতুন এন্ট্রি এড়িয়ে চলুন।' };
  }
  return { state: 'OPEN', summer, serverOffsetHours: off, noteEn: 'Market open.', noteBn: 'মার্কেট খোলা।' };
}

function brokerSession(asset: AnalysisAsset, now: number, settings: BrokerSettings): BrokerSessionState {
  return settings.broker === 'exness' ? exnessSession(asset, now) : mt5Session(asset, now, settings);
}

function buildContext(asset: AnalysisAsset, tfKey: string, now: number, events: NewsEvent[], fng: { value: number; label: string } | null, mode: BrokerMode): AnalysisContext {
  const currencies = assetCurrencies(asset);
  const nb = newsBlackout(currencies, now, events);
  let strength: FundamentalInfo['currencyStrength'] = null;
  let risk: SentimentInfo['risk'] = null;
  if (asset.category !== 'crypto') {
    const byId = (id: string) => ANALYSIS_ASSETS.find((a) => a.id === id) || null;
    const cached = (id: string) => { const a = byId(id); return a ? cachedCandlesOnly(a, tfKey) : null; };
    risk = computeRiskSentiment(cached('aud-jpy'), cached('usd-jpy'), cached('xau-usd'));
    const forexPairs = ANALYSIS_ASSETS.filter((a) => a.category === 'forex' && a.id.split('-').every((p) => KNOWN_CCY.includes(p.toUpperCase())));
    const meter = computeCurrencyStrength(forexPairs.map((a) => ({ id: a.id, candles: cachedCandlesOnly(a, tfKey) })));
    if (meter) {
      const [b, q] = asset.id.split('-').map((s) => s.toUpperCase());
      const ranked = Object.keys(meter).sort((x, y) => meter[y] - meter[x]);
      strength = {
        base: meter[b] != null ? Number(meter[b].toFixed(3)) : null,
        quote: meter[q] != null ? Number(meter[q].toFixed(3)) : null,
        baseRank: meter[b] != null ? ranked.indexOf(b) + 1 : null,
        quoteRank: meter[q] != null ? ranked.indexOf(q) + 1 : null,
        pairsUsed: forexPairs.filter((a) => cachedCandlesOnly(a, tfKey)).length,
      };
    }
  }
  return {
    fundamental: { newsBlackout: nb, currencyStrength: strength },
    sentiment: { fearGreed: asset.category === 'crypto' ? fng : null, risk },
    broker: brokerSession(asset, now, { ...DEFAULT_BROKER_SETTINGS, broker: mode }),
  };
}

// Live economic calendar (ForexFactory weekly export) — cached hard to respect
// the feed's rate limits; graceful fallback to the deterministic NFP rule.
let calendarCache: { events: NewsEvent[]; at: number } | null = null;
let calendarBlockedUntil = 0;
const CALENDAR_TTL_MS = 30 * 60_000;
async function getEconomicCalendar(): Promise<NewsEvent[]> {
  const now = Date.now();
  if (calendarCache && now - calendarCache.at < CALENDAR_TTL_MS) return calendarCache.events;
  if (now < calendarBlockedUntil) return calendarCache?.events ?? [];
  try {
    const res = await fetchWithTimeout('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 6000);
    if (res.ok) {
      const events = parseCalendarEvents(await res.json());
      calendarCache = { events, at: now };
      return events;
    }
  } catch {
    // fall through to backoff
  }
  calendarBlockedUntil = now + 10 * 60_000;
  return calendarCache?.events ?? [];
}

// Crypto Fear & Greed Index (alternative.me) — daily data, cached 1 hour.
let fngCache: { value: number; label: string; at: number } | null = null;
let fngBlockedUntil = 0;
async function getFearGreed(): Promise<{ value: number; label: string } | null> {
  const now = Date.now();
  if (fngCache && now - fngCache.at < 60 * 60_000) return { value: fngCache.value, label: fngCache.label };
  if (now < fngBlockedUntil) return fngCache ? { value: fngCache.value, label: fngCache.label } : null;
  try {
    const res = await fetchWithTimeout('https://api.alternative.me/fng/?limit=1', 5000);
    if (res.ok) {
      const j: any = await res.json();
      const item = j?.data?.[0];
      const value = Number(item?.value);
      if (Number.isFinite(value)) {
        fngCache = { value, label: String(item?.value_classification || ''), at: now };
        return { value, label: fngCache.label };
      }
    }
  } catch {
    // fall through to backoff
  }
  fngBlockedUntil = now + 10 * 60_000;
  return fngCache ? { value: fngCache.value, label: fngCache.label } : null;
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

/**
 * Yahoo Finance chart interval + range per timeframe. Yahoo has no native 4h
 * interval, so 4h is aggregated from 60m candles aligned to 4h UTC boundaries.
 * Ranges are chosen to comfortably exceed CANDLE_COUNT bars even across
 * weekend/holiday gaps in the forex feed.
 */
const YAHOO_TF: Record<string, { interval: string; range: string; aggregate?: boolean }> = {
  '5m': { interval: '5m', range: '5d' },
  '15m': { interval: '15m', range: '1mo' },
  '1h': { interval: '60m', range: '1mo' },
  '4h': { interval: '60m', range: '3mo', aggregate: true },
  '1d': { interval: '1d', range: '2y' },
  '1w': { interval: '1wk', range: 'max' },
};

/** Roll fine-grained candles up into fixed UTC-aligned buckets (e.g. 60m → 4h). */
function aggregateToTimeframe(candles: Candle[], tfMs: number): Candle[] {
  const buckets = new Map<number, Candle>();
  for (const c of candles) {
    const bucket = Math.floor(c.time / tfMs) * tfMs;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, { time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/** Parse a Yahoo Finance v8 chart response into candles (optionally aggregated). */
function parseYahooChart(json: any, targetTfMs?: number): Candle[] | null {
  const result = json?.chart?.result?.[0];
  const ts = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !quote) return null;
  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const time = Number(ts[i]) * 1000;
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    const close = Number(quote.close?.[i]);
    const volume = Number(quote.volume?.[i]) || 0;
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume });
  }
  candles.sort((a, b) => a.time - b.time);
  let out = targetTfMs ? aggregateToTimeframe(candles, targetTfMs) : candles;
  out = out.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}

/** Keyless live candles from Yahoo Finance (forex/metals primary, crypto fallback). */
async function fetchYahooCandles(asset: AnalysisAsset, tfKey: string): Promise<Candle[] | null> {
  if (!asset.yahoo || providerBlocked('yahoo')) return null;
  const map = YAHOO_TF[tfKey];
  if (!map) return null;
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(asset.yahoo)}?interval=${map.interval}&range=${map.range}&includePrePost=false`;
      const res = await fetchWithTimeout(url, 6000, { 'User-Agent': MARKET_UA, Accept: 'application/json' });
      if (res.ok) {
        const parsed = parseYahooChart(await res.json(), map.aggregate ? TIMEFRAMES[tfKey].ms : undefined);
        if (parsed) return parsed;
      }
    } catch {
      // try next host
    }
  }
  blockProvider('yahoo');
  return null;
}

/* ------------------------------------------------------------------ */
/* Extra free keyed providers: AlphaVantage, Tiingo, Polygon/Massive    */
/* ------------------------------------------------------------------ */

// Tiingo fx resample frequency per timeframe (Starter free: 50 req/hr).
const TIINGO_FREQ: Record<string, string> = { '5m': '5min', '15m': '15min', '1h': '1hour', '4h': '4hour', '1d': '1day', '1w': '1week' };
// Polygon/Massive aggregate multiplier + timespan (free: 5 calls/min, EOD-only).
// ফ্রি প্ল্যানে intraday বার নেই — তাই শুধু 1d/1d→1w; অন্য tf-তে কল হয় না
// (কোটা নষ্ট হয় না, পুরনো বারে false STALE/MISMATCH হয় না)।
const POLYGON_TF: Record<string, { mult: number; span: string }> = {
  '1d': { mult: 1, span: 'day' }, '1w': { mult: 1, span: 'week' },
};
// AlphaVantage FX function + interval per timeframe (free ≈ 25 req/day).
const AV_TF: Record<string, { fn: string; interval: string | null; aggregate?: boolean }> = {
  '5m': { fn: 'FX_INTRADAY', interval: '5min' }, '15m': { fn: 'FX_INTRADAY', interval: '15min' },
  '1h': { fn: 'FX_INTRADAY', interval: '60min' }, '4h': { fn: 'FX_INTRADAY', interval: '60min', aggregate: true },
  '1d': { fn: 'FX_DAILY', interval: null }, '1w': { fn: 'FX_WEEKLY', interval: null },
};

const tiingoTicker = (asset: AnalysisAsset): string => (asset.twelveData || asset.symbol).replace(/\//g, '').toLowerCase();
const polygonTicker = (asset: AnalysisAsset): string => 'C:' + (asset.twelveData || asset.symbol).replace(/\//g, '').toUpperCase();

/** AlphaVantage "Time Series FX (...)" → candles (optionally aggregated to 4h). */
export function parseAlphaVantage(json: any, targetTfMs?: number): Candle[] | null {
  const key = Object.keys(json || {}).find((k) => k.startsWith('Time Series FX'));
  if (!key) return null;
  const series = json[key];
  if (!series || typeof series !== 'object') return null;
  const candles: Candle[] = [];
  for (const dt of Object.keys(series)) {
    const row = series[dt];
    const time = Date.parse(String(dt).replace(' ', 'T') + 'Z');
    const open = Number(row?.['1. open']), high = Number(row?.['2. high']), low = Number(row?.['3. low']), close = Number(row?.['4. close']);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  let out = targetTfMs ? aggregateToTimeframe(candles, targetTfMs) : candles;
  out = out.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}

/** Tiingo fx prices: [{date, open, high, low, close}] ascending. */
export function parseTiingo(json: any): Candle[] | null {
  if (!Array.isArray(json)) return null;
  const candles: Candle[] = [];
  for (const v of json) {
    const time = Date.parse(String(v.date));
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  const out = candles.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}

/** Polygon/Massive aggregates: {results:[{t,o,h,l,c,v}]} — t in milliseconds. */
export function parsePolygon(json: any): Candle[] | null {
  const rows = json?.results;
  if (!Array.isArray(rows)) return null;
  const candles: Candle[] = [];
  for (const v of rows) {
    const time = Number(v.t), open = Number(v.o), high = Number(v.h), low = Number(v.l), close = Number(v.c);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.v) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  const out = candles.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}

/** AlphaVantage live forex candles (keyed; budget-guarded; backs off on failure). */
async function fetchAlphaVantageCandles(asset: AnalysisAsset, tfKey: string, key: string): Promise<Candle[] | null> {
  if (!key || !asset.twelveData || providerBlocked('alphavantage')) return null;
  const map = AV_TF[tfKey];
  if (!map || providerBudgetRemaining('alphavantage') <= 0) return null;
  const [from, to] = asset.twelveData.split('/');
  if (!from || !to) return null;
  providerBudgetConsume('alphavantage', 1);
  let url = `https://www.alphavantage.co/query?function=${map.fn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
  if (map.interval) url += `&interval=${map.interval}`;
  try {
    const res = await fetchWithTimeout(url, 12000);
    if (res.ok) {
      const parsed = parseAlphaVantage(await res.json(), map.aggregate ? TIMEFRAMES[tfKey].ms : undefined);
      if (parsed) return parsed;
    }
  } catch { /* fall through */ }
  blockProvider('alphavantage');
  return null;
}

/** Tiingo live forex candles (keyed; hourly budget; backs off on failure). */
async function fetchTiingoCandles(asset: AnalysisAsset, tfKey: string, key: string): Promise<Candle[] | null> {
  if (!key || providerBlocked('tiingo')) return null;
  const freq = TIINGO_FREQ[tfKey];
  if (!freq || providerBudgetRemaining('tiingo') <= 0 || providerBudgetRemaining('tiingo_daily') <= 0) return null;
  providerBudgetConsume('tiingo', 1);
  providerBudgetConsume('tiingo_daily', 1);
  const start = new Date(Date.now() - CANDLE_COUNT * TIMEFRAMES[tfKey].ms * 2).toISOString().slice(0, 10);
  const url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker(asset)}/prices?startDate=${start}&resampleFreq=${freq}&token=${encodeURIComponent(key)}`;
  try {
    const res = await fetchWithTimeout(url, 12000);
    if (res.ok) {
      const parsed = parseTiingo(await res.json());
      if (parsed) return parsed;
    }
  } catch { /* fall through */ }
  blockProvider('tiingo');
  return null;
}

/** Polygon/Massive live forex candles (keyed; per-minute budget; EOD on free). */
async function fetchPolygonCandles(asset: AnalysisAsset, tfKey: string, key: string): Promise<Candle[] | null> {
  if (!key || providerBlocked('polygon')) return null;
  const pt = POLYGON_TF[tfKey];
  if (!pt || providerBudgetRemaining('polygon') <= 0) return null;
  providerBudgetConsume('polygon', 1);
  const now = Date.now();
  const from = now - CANDLE_COUNT * TIMEFRAMES[tfKey].ms * 2;
  const url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker(asset)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`;
  try {
    const res = await fetchWithTimeout(url, 12000);
    if (res.ok) {
      const parsed = parsePolygon(await res.json());
      if (parsed) return parsed;
    }
  } catch { /* fall through */ }
  blockProvider('polygon');
  return null;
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

// Short-lived candle cache so the higher-timeframe read and the multi-
// timeframe matrix reuse the same fetch instead of hitting the API repeatedly
// (important for the Twelve Data free-tier quota).
const candleCache = new Map<string, { result: CandleFetchResult; at: number }>();
const CANDLE_CACHE_TTL_MS = 30_000;

async function fetchCandles(asset: AnalysisAsset, tfKey: string): Promise<CandleFetchResult> {
  const key = `${asset.id}|${tfKey}`;
  const hit = candleCache.get(key);
  if (hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS) return hit.result;
  const result = await fetchCandlesLive(asset, tfKey);
  result.candles = sanitizeCandles(result.candles);
  candleCache.set(key, { result, at: Date.now() });
  return result;
}

/** Read a timeframe from the cache only (no network) — used for forex MTF cells. */
function cachedCandlesOnly(asset: AnalysisAsset, tfKey: string): Candle[] | null {
  const hit = candleCache.get(`${asset.id}|${tfKey}`);
  return hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS ? hit.result.candles : null;
}

async function fetchCandlesLive(asset: AnalysisAsset, tfKey: string): Promise<CandleFetchResult> {
  const tf = TIMEFRAMES[tfKey];

  // Crypto: Binance public klines (no API key required), with mirror fallback.
  // A Binance outage only backs off Binance — Yahoo still serves live crypto.
  if (asset.category === 'crypto' && asset.binance && !providerBlocked('binance')) {
    const hosts = ['https://api.binance.com', 'https://data-api.binance.vision'];
    for (const host of hosts) {
      try {
        const res = await fetchWithTimeout(
          `${host}/api/v3/klines?symbol=${asset.binance}&interval=${tf.binance}&limit=${CANDLE_COUNT}`,
          4500
        );
        if (res.ok) {
          const parsed = parseBinanceKlines(await res.json());
          if (parsed) return { candles: parsed, dataSource: 'live', note: 'binance' };
        }
      } catch {
        // try next host
      }
    }
    blockProvider('binance');
  }

  // Forex/metals: keyed providers first (panel key → env fallback), each with
  // its own free-tier budget + circuit breaker. Order favours the most generous
  // intraday quota: TwelveData (7/min) → Tiingo (45/hr) → AlphaVantage (20/day).
  if (asset.category === 'forex' && asset.twelveData) {
    const twelveKey = marketDataKey('twelvedata', 'TWELVE_DATA_API_KEY');
    if (twelveKey && !providerBlocked('twelvedata') && tdRemainingCredits() > 0) {
      tdConsumeCredits(1);
      try {
        const res = await fetchWithTimeout(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(asset.twelveData)}&interval=${tf.twelveData}&outputsize=${CANDLE_COUNT}&apikey=${encodeURIComponent(twelveKey)}`,
          6000
        );
        if (res.ok) {
          const parsed = parseTwelveData(await res.json());
          if (parsed) return { candles: parsed, dataSource: 'live', note: 'twelvedata' };
        }
      } catch {
        // fall through to the next provider
      }
      blockProvider('twelvedata');
    }

    const tiingoKey = marketDataKey('tiingo', 'TIINGO_API_KEY');
    if (tiingoKey) {
      const parsed = await fetchTiingoCandles(asset, tfKey, tiingoKey);
      if (parsed) return { candles: parsed, dataSource: 'live', note: 'tiingo' };
    }

    const avKey = marketDataKey('alphavantage', 'ALPHA_VANTAGE_API_KEY');
    if (avKey) {
      const parsed = await fetchAlphaVantageCandles(asset, tfKey, avKey);
      if (parsed) return { candles: parsed, dataSource: 'live', note: 'alphavantage' };
    }
  }

  // Keyless Yahoo Finance: live forex, metals AND crypto fallback. This is the
  // fix for "analysis doesn't match the live market" — forex no longer depends
  // on a paid/keyed feed, and a single provider outage cannot silence the rest.
  const yahoo = await fetchYahooCandles(asset, tfKey);
  if (yahoo) return { candles: yahoo, dataSource: 'live', note: 'yahoo' };

  // Polygon/Massive (keyed) last: the free tier is end-of-day, so it is a bonus
  // daily source rather than an intraday one — keyless Yahoo stays preferred.
  if (asset.category === 'forex' && asset.twelveData) {
    const polygonKey = marketDataKey('polygon', 'POLYGON_API_KEY');
    if (polygonKey) {
      const parsed = await fetchPolygonCandles(asset, tfKey, polygonKey);
      if (parsed) return { candles: parsed, dataSource: 'live', note: 'polygon' };
    }
  }

  // Every live source failed/backed off → clearly-labelled simulated fallback.
  return { candles: simulateCandles(asset, tfKey), dataSource: 'simulated', note: 'live-unreachable' };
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
  /** Transparent, weighted factor breakdown behind the signal. */
  factors: SignalFactor[];
  /** Reward:risk multiple of TP2 (TP1 multiple is `riskReward`). */
  rr2: number | null;
  /** Six plain-language setup conditions (✓/✗ checklist). */
  checks: SetupCheck[];
  /** Jargon-free bilingual summary for beginners. */
  plainBn: string;
  plainEn: string;
}

export interface CandlePattern {
  id: string;
  nameEn: string;
  nameBn: string;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

/** One transparent scoring factor behind the signal (bilingual). */
export interface SignalFactor {
  labelEn: string;
  labelBn: string;
  side: 'BUY' | 'SELL' | 'NEUTRAL';
  weight: number;
}

export type MarketRegime = 'TRENDING' | 'RANGING' | 'VOLATILE';

/** Fibonacci retracement of the most recent dominant swing. */
export interface FibInfo {
  swingHigh: number;
  swingLow: number;
  direction: 'UP' | 'DOWN';
  levels: { ratio: number; price: number }[];
}

/** Live FX session context (crypto volatility also clusters around these). */
export interface SessionInfo {
  nameEn: string;
  nameBn: string;
  overlap: boolean;
  quality: 'HIGH' | 'MEDIUM' | 'LOW';
  noteEn: string;
  noteBn: string;
}

/** One cell of the multi-timeframe alignment matrix. */
export interface MtfCell {
  timeframe: string;
  trend: 'UP' | 'DOWN' | 'MIXED';
  rsi: number | null;
  adx: number | null;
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
  /** Market regime from ADX + Bollinger-width percentile. */
  regime: MarketRegime;
  /** Percentile rank (0–100) of the latest Bollinger width vs recent history. */
  bbWidthPct: number | null;
  /** Current global trading session + liquidity quality. */
  session: SessionInfo;
  /** Fibonacci retracement of the last dominant swing (null if no clean swing). */
  fib: FibInfo | null;
  /** Slow Stochastic %K / %D (14,3,3). */
  stochK: number | null;
  stochD: number | null;
  /** RSI divergence over recent confirmed pivots. */
  divergence: DivergenceInfo | null;
  /** Donchian channel (20) + latest breakout direction. */
  donchian: DonchianInfo | null;
  /** Classic floor-trader pivot points from the previous candle. */
  pivots: PivotPoints | null;
  /** Supertrend (10,3) trend filter line + direction. */
  supertrend: SupertrendInfo | null;
  /** Rolling VWAP (50) volume-weighted fair-value benchmark. */
  vwap: number | null;
  /** Reliability of the underlying candle data (null for lightweight reads). */
  dataQuality: DataQualityInfo | null;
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

/** Classify the market regime from trend strength (ADX) + volatility (BB width). */
function detectRegime(
  bbUpper: (number | null)[],
  bbMiddle: (number | null)[],
  bbLower: (number | null)[],
  adx: number | null
): { regime: MarketRegime; bbWidthPct: number | null } {
  const widths: number[] = [];
  const n = bbUpper.length;
  for (let i = Math.max(0, n - 100); i < n; i++) {
    const u = bbUpper[i], m = bbMiddle[i], l = bbLower[i];
    if (u != null && m != null && l != null && m > 0) widths.push((u - l) / m);
  }
  let bbWidthPct: number | null = null;
  if (widths.length >= 20) {
    const latest = widths[widths.length - 1];
    const below = widths.filter((w) => w <= latest).length;
    bbWidthPct = Math.round((below / widths.length) * 100);
  }
  let regime: MarketRegime = 'RANGING';
  if (bbWidthPct != null && bbWidthPct >= 80) regime = 'VOLATILE';
  else if (adx != null && adx >= 25) regime = 'TRENDING';
  return { regime, bbWidthPct };
}

/** Fibonacci retracement of the dominant swing over the last ~120 candles. */
function computeFib(candles: Candle[], precision: number): FibInfo | null {
  const win = candles.slice(-120);
  if (win.length < 40) return null;
  let hiIdx = 0, loIdx = 0;
  for (let i = 1; i < win.length; i++) {
    if (win[i].high > win[hiIdx].high) hiIdx = i;
    if (win[i].low < win[loIdx].low) loIdx = i;
  }
  const swingHigh = win[hiIdx].high;
  const swingLow = win[loIdx].low;
  const range = swingHigh - swingLow;
  if (range <= 0 || hiIdx === loIdx) return null;
  const direction: 'UP' | 'DOWN' = loIdx < hiIdx ? 'UP' : 'DOWN';
  const ratios = [0.236, 0.382, 0.5, 0.618, 0.786];
  const levels = ratios.map((ratio) => ({
    ratio,
    price: round(direction === 'UP' ? swingHigh - ratio * range : swingLow + ratio * range, precision),
  }));
  return { swingHigh: round(swingHigh, precision), swingLow: round(swingLow, precision), direction, levels };
}

/** Current global FX session (UTC windows aligned with the site's BST table). */
function currentSession(now: Date = new Date()): SessionInfo {
  const h = now.getUTCHours() + now.getUTCMinutes() / 60;
  const within = (start: number, end: number) =>
    start <= end ? h >= start && h < end : h >= start || h < end;
  const sydney = within(22, 7);
  const tokyo = within(0, 9);
  const london = within(8, 17);
  const ny = within(13, 22);

  const base = (nameEn: string, nameBn: string, overlap: boolean, quality: SessionInfo['quality'], noteEn: string, noteBn: string): SessionInfo =>
    ({ nameEn, nameBn, overlap, quality, noteEn, noteBn });

  if (london && ny) {
    return base('London + New York Overlap', 'লন্ডন + নিউ ইয়র্ক ওভারল্যাপ', true, 'HIGH',
      'Peak institutional liquidity — tightest spreads and the most reliable moves of the day.',
      'সর্বোচ্চ প্রাতিষ্ঠানিক লিকুইডিটি — স্প্রেড সবচেয়ে কম এবং দিনের সবচেয়ে নির্ভরযোগ্য মুভ।');
  }
  if (tokyo && london) {
    return base('Tokyo + London Overlap', 'টোকিও + লন্ডন ওভারল্যাপ', true, 'MEDIUM',
      'Asian–European handover — frequent breakouts from the Asian range.',
      'এশিয়া–ইউরোপ হস্তান্তর — এশিয়ান রেঞ্জ থেকে ব্রেকআউট ঘন ঘন হয়।');
  }
  if (london) {
    return base('London Session', 'লন্ডন সেশন', false, 'HIGH',
      'European liquidity is dominant — strong, sustained directional moves.',
      'ইউরোপিয়ান লিকুইডিটি প্রধান — শক্তিশালী ও টেকসই দিকনির্দেশক মুভ।');
  }
  if (ny) {
    return base('New York Session', 'নিউ ইয়র্ক সেশন', false, 'MEDIUM',
      'US liquidity active — watch for news-driven spikes around the open.',
      'ইউএস লিকুইডিটি সক্রিয় — ওপেনের সময় নিউজ-চালিত স্পাইকের প্রতি লক্ষ্য রাখুন।');
  }
  if (tokyo) {
    return base('Tokyo Session', 'টোকিও সেশন', false, 'MEDIUM',
      'Asian session — ranges are common; JPY and AUD pairs are most active.',
      'এশিয়ান সেশন — রেঞ্জ সাধারণ; JPY ও AUD পেয়ার সবচেয়ে সক্রিয়।');
  }
  if (sydney) {
    return base('Sydney Session', 'সিডনি সেশন', false, 'LOW',
      'Early Pacific hours — thinner liquidity, wider spreads; trade smaller.',
      'প্যাসিফিকের শুরুর সময় — লিকুইডিটি কম, স্প্রেড বেশি; ছোট সাইজে ট্রেড করুন।');
  }
  return base('Off-hours / Quiet', 'অফ-আওয়ার / শান্ত', false, 'LOW',
    'Between major sessions — liquidity is thin; signals are less reliable.',
    'প্রধান সেশনগুলোর মাঝে — লিকুইডিটি কম; সিগন্যাল কম নির্ভরযোগ্য।');
}

function buildSnapshot(
  candles: Candle[],
  precision: number,
  htf?: { timeframe: string; trend: 'UP' | 'DOWN' | 'MIXED'; rsi: number | null } | null,
  dq?: DataQualityInfo | null
): IndicatorSnapshot {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1];
  const prev = closes[Math.max(0, closes.length - 25)];
  const rsiArr = calculateRSI(candles, 14);
  const macdRes = calculateMACD(candles);
  const bb = calculateBollingerBands(candles, 20, 2);
  const atrArr = calculateATR(candles, 14);
  const adxRes = calculateADX(candles, 14);
  const stoch = calculateStochastic(candles, 14, 3, 3);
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

  const adxVal = last(adxRes.adx);
  const { regime, bbWidthPct } = detectRegime(bb.upper, bb.middle, bb.lower, adxVal);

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
    adx: adxVal,
    plusDI: last(adxRes.plusDI),
    minusDI: last(adxRes.minusDI),
    volumeRatio,
    pattern: detectPattern(candles),
    htf: htf ?? null,
    regime,
    bbWidthPct,
    session: currentSession(),
    fib: computeFib(candles, precision),
    stochK: last(stoch.k),
    stochD: last(stoch.d),
    divergence: detectRsiDivergence(candles, rsiArr),
    donchian: calculateDonchian(candles, 20),
    pivots: calculatePivots(candles, precision),
    supertrend: calculateSupertrend(candles, 10, 3),
    vwap: calculateVWAP(candles, 50),
    dataQuality: dq ?? null,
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

function managementPlan(
  signal: TradeSuggestion['signal'],
  regime: MarketRegime,
  slBasis: 'ATR' | 'STRUCTURE'
): { managementEn: string; managementBn: string } {
  if (signal === 'NEUTRAL') {
    return {
      managementEn: 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
      managementBn: 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
    };
  }
  const regimeEn =
    regime === 'TRENDING'
      ? 'Trending regime: let the runner ride to TP2 and trail behind EMA20.'
      : regime === 'VOLATILE'
        ? 'High-volatility regime: use a smaller position size and respect the wider stop.'
        : 'Range-bound regime: take partial profits earlier and avoid overstaying the move.';
  const regimeBn =
    regime === 'TRENDING'
      ? 'ট্রেন্ডিং রেজিম: বাকি পজিশন TP2 পর্যন্ত চালান এবং EMA20-এর পেছনে ট্রেইল করুন।'
      : regime === 'VOLATILE'
        ? 'উচ্চ-ভোলাটিলিটি রেজিম: ছোট পজিশন সাইজ ব্যবহার করুন এবং প্রশস্ত স্টপ মেনে চলুন।'
        : 'রেঞ্জ-বাউন্ড রেজিম: আগে আংশিক লাভ তুলুন এবং মুভে বেশি সময় থাকবেন না।';
  const slEn =
    slBasis === 'STRUCTURE'
      ? 'Stop is placed just beyond the nearest structure level (support/resistance) plus an ATR buffer.'
      : 'Stop is ATR-based (volatility-adjusted).';
  const slBn =
    slBasis === 'STRUCTURE'
      ? 'স্টপ নিকটতম স্ট্রাকচার লেভেল (সাপোর্ট/রেজিস্ট্যান্স)-এর ঠিক বাইরে ATR বাফারসহ রাখা হয়েছে।'
      : 'স্টপ ATR-ভিত্তিক (ভোলাটিলিটি-সমন্বিত)।';
  return {
    managementEn: `Risk only 1–2% of your account and avoid excessive leverage. Targets carry at least a 1:2 reward:risk. At TP1 close ~50% and move stop-loss to entry (break-even). Let the rest run to TP2. Never widen the stop-loss. Follow your trading plan — never revenge-trade after a loss, and log every trade in your journal. ${slEn} ${regimeEn}`,
    managementBn: `একাউন্টের ১–২% এর বেশি রিস্ক নয় এবং অতিরিক্ত লিভারেজ এড়ান। টার্গেটে কমপক্ষে ১:২ রিস্ক-রিওয়ার্ড রাখা হয়েছে। TP1-এ ~৫০% পজিশন বন্ধ করে স্টপ-লস এন্ট্রিতে (ব্রেক-ইভন) আনুন। বাকিটা TP2 পর্যন্ত চালান। স্টপ-লস কখনো বাড়াবেন না। ট্রেডিং প্ল্যান মেনে চলুন — লসের পর তাড়াহুড়ো করে ট্রেড নয়, প্রতিটি ট্রেড জার্নালে লিপিবদ্ধ করুন। ${slBn} ${regimeBn}`,
  };
}

/** One plain-language setup condition shown as a ✓/✗ checklist in the UI. */
export interface SetupCheck {
  id: string;
  ok: boolean;
  labelEn: string;
  labelBn: string;
  detailEn: string;
  detailBn: string;
}

/**
 * Evaluate six independent setup conditions for a direction. Powers the
 * easy-to-read checklist and gates "high" confidence (needs >= 4 of 6),
 * which makes the conviction score more honest.
 */
function buildSetupChecks(snap: IndicatorSnapshot, dir: 'BUY' | 'SELL'): SetupCheck[] {
  const { price, ema20, ema50, ema200, supertrend, macdHist, rsi, volumeRatio, adx, htf, levels, pivots, atr } = snap;
  const a = atr && atr > 0 ? atr : price * 0.004;
  const buy = dir === 'BUY';
  const near = (lv: number) => Math.abs(price - lv) <= 0.6 * a;
  const checks: SetupCheck[] = [];

  const emaStack = ema20 != null && ema50 != null && ema200 != null
    ? (buy ? ema20 > ema50 && ema50 > ema200 : ema20 < ema50 && ema50 < ema200)
    : false;
  const stOk = supertrend ? (buy ? supertrend.direction === 'UP' : supertrend.direction === 'DOWN') : false;
  const trendOk = emaStack || stOk;
  checks.push({ id: 'trend', ok: trendOk, labelEn: 'Trend', labelBn: 'ট্রেন্ড', detailEn: trendOk ? 'Trend is on your side' : 'Trend is against or unclear', detailBn: trendOk ? 'ট্রেন্ড আপনার পক্ষে' : 'ট্রেন্ড প্রতিকূল বা অস্পষ্ট' });

  const macdOk = macdHist != null ? (buy ? macdHist > 0 : macdHist < 0) : false;
  const rsiOk = rsi == null ? true : (buy ? rsi >= 50 : rsi <= 50);
  const momOk = macdOk && rsiOk;
  checks.push({ id: 'momentum', ok: momOk, labelEn: 'Momentum', labelBn: 'মোমেন্টাম', detailEn: momOk ? 'Momentum supports the move' : 'Momentum is weak or opposing', detailBn: momOk ? 'মোমেন্টাম পক্ষে' : 'মোমেন্টাম দুর্বল বা বিপরীত' });

  const volOk = volumeRatio != null && volumeRatio >= 1.2;
  checks.push({ id: 'volume', ok: volOk, labelEn: 'Volume', labelBn: 'ভলিউম', detailEn: volOk ? 'Volume is above average' : 'Volume is below average', detailBn: volOk ? 'ভলিউম গড়ের বেশি' : 'ভলিউম গড়ের কম' });

  let levelOk = false;
  for (const l of levels) {
    if (buy && l.type === 'SUPPORT' && near(l.price)) levelOk = true;
    if (!buy && l.type === 'RESISTANCE' && near(l.price)) levelOk = true;
  }
  if (pivots) {
    if (buy && (near(pivots.s1) || near(pivots.s2) || near(pivots.p))) levelOk = true;
    if (!buy && (near(pivots.r1) || near(pivots.r2) || near(pivots.p))) levelOk = true;
  }
  checks.push({ id: 'level', ok: levelOk, labelEn: 'Key level', labelBn: 'কী লেভেল', detailEn: levelOk ? 'Price is at a key level' : 'Price is away from key levels', detailBn: levelOk ? 'দাম একটি কী লেভেলে আছে' : 'দাম কী লেভেল থেকে দূরে' });

  const clarityOk = adx != null && adx >= 18;
  checks.push({ id: 'clarity', ok: clarityOk, labelEn: 'Market clarity', labelBn: 'মার্কেট স্পষ্টতা', detailEn: clarityOk ? 'Market has direction (not choppy)' : 'Market is choppy — hard to trade', detailBn: clarityOk ? 'মার্কেটে দিক আছে (এলোমেলো নয়)' : 'মার্কেট এলোমেলো — ট্রেড কঠিন' });

  const htfOk = htf == null || htf.trend === 'MIXED' || (buy ? htf.trend === 'UP' : htf.trend === 'DOWN');
  checks.push({ id: 'htf', ok: htfOk, labelEn: 'Bigger trend', labelBn: 'বড় ট্রেন্ড', detailEn: htfOk ? 'Higher timeframe agrees' : 'Higher timeframe conflicts', detailBn: htfOk ? 'বড় টাইমফ্রেম একমত' : 'বড় টাইমফ্রেম বিপরীত' });

  return checks;
}

function ruleBasedSuggestion(asset: AnalysisAsset, snap: IndicatorSnapshot, candles: Candle[], ctx: AnalysisContext | null = null, tfKey: string | null = null, learn: LearningStore = learning, lossStreak = 0): TradeSuggestion {
  const { price, rsi, macdHist, macdHistPrev, ema20, ema50, ema200, atr, bbUpper, bbLower, levels, adx, plusDI, minusDI, volumeRatio, pattern, htf, regime, session, fib, stochK, stochD, divergence, donchian, pivots, supertrend, vwap, trend } = snap;
  const a = atr && atr > 0 ? atr : price * 0.004;
  const p = asset.precision;

  let buy = 0;
  let sell = 0;
  const factors: SignalFactor[] = [];
  const addFactor = (side: SignalFactor['side'], weight: number, labelEn: string, labelBn: string) => {
    // Self-learning: re-weight directional votes by their tracked real-world
    // win rate (bounded, sample-gated). Fresh engines use the base weights.
    let w = weight;
    if ((side === 'BUY' || side === 'SELL') && weight > 0) {
      w = Math.round(weight * learnedMultiplier(learn, factorKey(labelEn, side)) * 100) / 100;
    }
    factors.push({ side, weight: w, labelEn, labelBn });
    if (side === 'BUY') buy += w;
    else if (side === 'SELL') sell += w;
  };

  // Trend-aware mean-reversion damping: in a strong, clearly-directional market
  // (ADX >= 25 + aligned EMA stack), "oversold" is trend strength, not a buy
  // signal — counter-trend mean-reversion votes are ignored so the engine
  // never catches a falling knife or shorts a runaway rally.
  const strongTrend = adx !== null && adx >= 25 && trend !== 'MIXED';
  const addMeanRev = (side: 'BUY' | 'SELL', weight: number, labelEn: string, labelBn: string) => {
    const counter = (side === 'BUY' && trend === 'DOWN') || (side === 'SELL' && trend === 'UP');
    if (strongTrend && counter) {
      const dirEn = trend === 'DOWN' ? 'downtrend' : 'uptrend';
      const dirBn = trend === 'DOWN' ? 'নিম্নমুখী' : 'ঊর্ধ্বমুখী';
      addFactor('NEUTRAL', 0, `${labelEn} — ignored against the strong ${dirEn}`, `${labelBn} — শক্তিশালী ${dirBn} ট্রেন্ডের বিপরীত হওয়ায় উপেক্ষিত`);
    } else {
      addFactor(side, weight, labelEn, labelBn);
    }
  };

  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (ema20 > ema50 && ema50 > ema200) {
      addFactor('BUY', 2, 'EMAs are stacked bullishly (20 > 50 > 200)', 'EMA বুলিশভাবে সাজানো (২০ > ৫০ > ২০০)');
    } else if (ema20 < ema50 && ema50 < ema200) {
      addFactor('SELL', 2, 'EMAs are stacked bearishly (20 < 50 < 200)', 'EMA বেয়ারিশভাবে সাজানো (২০ < ৫০ < ২০০)');
    } else {
      addFactor('NEUTRAL', 0, 'EMAs are mixed — no clear trend', 'EMA মিশ্র — স্পষ্ট ট্রেন্ড নেই');
    }
    if (price > ema200) addFactor('BUY', 1, 'Price is above the 200 EMA (long-term bias up)', 'দাম ২০০ EMA-এর উপরে (দীর্ঘমেয়াদী ঝোঁক ঊর্ধ্বমুখী)');
    else addFactor('SELL', 1, 'Price is below the 200 EMA (long-term bias down)', 'দাম ২০০ EMA-এর নিচে (দীর্ঘমেয়াদী ঝোঁক নিম্নমুখী)');
  }

  if (rsi !== null) {
    if (rsi < 32) addMeanRev('BUY', 1, `RSI ${rsi.toFixed(1)} is near oversold`, `RSI ${rsi.toFixed(1)} ওভারসোল্ডের কাছাকাছি`);
    else if (rsi > 68) addMeanRev('SELL', 1, `RSI ${rsi.toFixed(1)} is near overbought`, `RSI ${rsi.toFixed(1)} ওভারবটের কাছাকাছি`);
    else addFactor('NEUTRAL', 0, `RSI ${rsi.toFixed(1)} is neutral`, `RSI ${rsi.toFixed(1)} নিরপেক্ষ`);
  }

  if (macdHist !== null && macdHistPrev !== null) {
    if (macdHist > 0 && macdHist >= macdHistPrev) addFactor('BUY', 1, 'MACD momentum is positive and rising', 'MACD মোমেন্টাম পজিটিভ ও বাড়ছে');
    else if (macdHist < 0 && macdHist <= macdHistPrev) addFactor('SELL', 1, 'MACD momentum is negative and falling', 'MACD মোমেন্টাম নেগেটিভ ও কমছে');
    else addFactor('NEUTRAL', 0, 'MACD momentum is fading', 'MACD মোমেন্টাম দুর্বল হচ্ছে');
  }

  if (bbLower !== null && bbUpper !== null) {
    if (price <= bbLower * 1.001) addMeanRev('BUY', 1, 'Price is testing the lower Bollinger Band', 'দাম লোয়ার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
    else if (price >= bbUpper * 0.999) addMeanRev('SELL', 1, 'Price is testing the upper Bollinger Band', 'দাম আপার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
  }

  const support = levels.filter((l) => l.type === 'SUPPORT' && l.price < price).sort((x, y) => y.price - x.price)[0];
  const resistance = levels.filter((l) => l.type === 'RESISTANCE' && l.price > price).sort((x, y) => x.price - y.price)[0];
  if (support && price - support.price <= a * 0.9) {
    addMeanRev('BUY', 1, `Price is near support ${round(support.price, p)}`, `দাম সাপোর্ট ${round(support.price, p)}-এর কাছে`);
  }
  if (resistance && resistance.price - price <= a * 0.9) {
    addMeanRev('SELL', 1, `Price is near resistance ${round(resistance.price, p)}`, `দাম রেজিস্ট্যান্স ${round(resistance.price, p)}-এর কাছে`);
  }

  // ADX trend strength + directional control.
  if (adx !== null && plusDI !== null && minusDI !== null) {
    if (adx >= 25) {
      if (plusDI > minusDI) addFactor('BUY', 1, `ADX ${adx.toFixed(0)}: strong trend, buyers in control (+DI > -DI)`, `ADX ${adx.toFixed(0)}: শক্তিশালী ট্রেন্ড, ক্রেতাদের নিয়ন্ত্রণ (+DI > -DI)`);
      else addFactor('SELL', 1, `ADX ${adx.toFixed(0)}: strong trend, sellers in control (-DI > +DI)`, `ADX ${adx.toFixed(0)}: শক্তিশালী ট্রেন্ড, বিক্রেতাদের নিয়ন্ত্রণ (-DI > +DI)`);
    } else if (adx < 18) {
      addFactor('NEUTRAL', 0, `ADX ${adx.toFixed(0)}: choppy/range-bound market — signals are less reliable`, `ADX ${adx.toFixed(0)}: এলোমেলো/রেঞ্জ মার্কেট — সিগন্যাল কম নির্ভরযোগ্য`);
    }
  }

  // Volume confirmation on the last candle.
  const lastCandle = candles[candles.length - 1];
  if (volumeRatio !== null && volumeRatio >= 1.5 && lastCandle) {
    if (lastCandle.close > lastCandle.open) addFactor('BUY', 1, `Volume spike (${volumeRatio.toFixed(1)}× average) on a bullish candle`, `বুলিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ${volumeRatio.toFixed(1)}×)`);
    else if (lastCandle.close < lastCandle.open) addFactor('SELL', 1, `Volume spike (${volumeRatio.toFixed(1)}× average) on a bearish candle`, `বেয়ারিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ${volumeRatio.toFixed(1)}×)`);
  }

  // Candlestick pattern bias.
  if (pattern && pattern.bias !== 'NEUTRAL') {
    if (pattern.bias === 'BULLISH') addFactor('BUY', 1, `Candlestick pattern: ${pattern.nameEn}`, `ক্যান্ডেলস্টিক প্যাটার্ন: ${pattern.nameBn}`);
    else addFactor('SELL', 1, `Candlestick pattern: ${pattern.nameEn}`, `ক্যান্ডেলস্টিক প্যাটার্ন: ${pattern.nameBn}`);
  }

  // Fibonacci golden-zone confluence (0.5 / 0.618 retracement of the last swing).
  if (fib) {
    const golden = fib.levels.filter((l) => l.ratio === 0.5 || l.ratio === 0.618);
    const near = golden.find((l) => Math.abs(l.price - price) <= 0.3 * a);
    if (near) {
      if (fib.direction === 'UP') addFactor('BUY', 1, `Price is in the golden retracement zone (${near.ratio}) of the last up-swing`, `দাম শেষ ঊর্ধ্ব-সুইংয়ের গোল্ডেন রিট্রেসমেন্ট জোনে (${near.ratio})`);
      else addFactor('SELL', 1, `Price is in the golden retracement zone (${near.ratio}) of the last down-swing`, `দাম শেষ নিম্ন-সুইংয়ের গোল্ডেন রিট্রেসমেন্ট জোনে (${near.ratio})`);
    }
  }

  // Slow Stochastic mean-reversion zones.
  if (stochK !== null && stochD !== null) {
    if (stochK < 20 && stochD < 25) addMeanRev('BUY', 1, `Stochastic oversold (${stochK.toFixed(0)})`, `স্টোকাস্টিক ওভারসোল্ড (${stochK.toFixed(0)})`);
    else if (stochK > 80 && stochD > 75) addMeanRev('SELL', 1, `Stochastic overbought (${stochK.toFixed(0)})`, `স্টোকাস্টিক ওভারবট (${stochK.toFixed(0)})`);
  }

  // RSI divergence — a strong reversal confluence.
  if (divergence) {
    if (divergence.type === 'BULLISH') addFactor('BUY', 2, 'Bullish RSI divergence (price lower low, RSI higher low)', 'বুলিশ RSI ডাইভারজেন্স (দামের লোয়ার লো, RSI-এর হায়ার লো)');
    else addFactor('SELL', 2, 'Bearish RSI divergence (price higher high, RSI lower high)', 'বেয়ারিশ RSI ডাইভারজেন্স (দামের হায়ার হাই, RSI-এর লোয়ার হাই)');
  }

  // Donchian channel breakout (20).
  if (donchian && donchian.breakout) {
    if (donchian.breakout === 'UP') addFactor('BUY', 1, 'Donchian breakout above the 20-candle high', '২০-ক্যান্ডেল হাইয়ের উপরে ডনচিয়ান ব্রেকআউট');
    else addFactor('SELL', 1, 'Donchian breakdown below the 20-candle low', '২০-ক্যান্ডেল লোয়ের নিচে ডনচিয়ান ব্রেকডাউন');
  }

  // Classic pivot-point support/resistance tests.
  if (pivots) {
    if (Math.abs(price - pivots.s1) <= 0.3 * a || Math.abs(price - pivots.s2) <= 0.3 * a) addMeanRev('BUY', 1, 'Price is testing a pivot support (S1/S2)', 'দাম পিভট সাপোর্ট (S1/S2) পরীক্ষা করছে');
    else if (Math.abs(price - pivots.r1) <= 0.3 * a || Math.abs(price - pivots.r2) <= 0.3 * a) addMeanRev('SELL', 1, 'Price is testing a pivot resistance (R1/R2)', 'দাম পিভট রেজিস্ট্যান্স (R1/R2) পরীক্ষা করছে');
  }

  // Supertrend (10,3) — a strong trend-following filter.
  if (supertrend) {
    if (supertrend.direction === 'UP') addFactor('BUY', 2, 'Supertrend is bullish (price above the trend line)', 'সুপারট্রেন্ড বুলিশ (দাম ট্রেন্ড লাইনের উপরে)');
    else addFactor('SELL', 2, 'Supertrend is bearish (price below the trend line)', 'সুপারট্রেন্ড বেয়ারিশ (দাম ট্রেন্ড লাইনের নিচে)');
  }

  // Rolling VWAP (50) — institutional fair-value benchmark.
  if (vwap !== null) {
    if (price > vwap) addFactor('BUY', 1, 'Price is above VWAP (buyers in control)', 'দাম VWAP-এর উপরে (ক্রেতাদের নিয়ন্ত্রণ)');
    else addFactor('SELL', 1, 'Price is below VWAP (sellers in control)', 'দাম VWAP-এর নিচে (বিক্রেতাদের নিয়ন্ত্রণ)');
  }

  // Higher-timeframe confluence: trade with the bigger trend.
  let htfConflict = false;
  if (htf && htf.trend !== 'MIXED') {
    if (htf.trend === 'UP') addFactor('BUY', 1, `Higher timeframe (${htf.timeframe}) trend is UP — confluence`, `বড় টাইমফ্রেম (${htf.timeframe}) ট্রেন্ড ঊর্ধ্বমুখী — কনফ্লুয়েন্স`);
    else addFactor('SELL', 1, `Higher timeframe (${htf.timeframe}) trend is DOWN — confluence`, `বড় টাইমফ্রেম (${htf.timeframe}) ট্রেন্ড নিম্নমুখী — কনফ্লুয়েন্স`);
  }

  // Regime + session context (informational, not scored).
  const regimeLabelEn = regime === 'TRENDING' ? 'Trending' : regime === 'VOLATILE' ? 'High volatility' : 'Range-bound';
  const regimeLabelBn = regime === 'TRENDING' ? 'ট্রেন্ডিং' : regime === 'VOLATILE' ? 'উচ্চ ভোলাটিলিটি' : 'রেঞ্জ-বাউন্ড';
  addFactor('NEUTRAL', 0, `Market regime: ${regimeLabelEn} (ADX ${adx != null ? adx.toFixed(0) : 'n/a'}, BB-width ${snap.bbWidthPct != null ? snap.bbWidthPct + 'th pct' : 'n/a'})`, `মার্কেট রেজিম: ${regimeLabelBn} (ADX ${adx != null ? adx.toFixed(0) : 'n/a'}, BB-প্রস্থ ${snap.bbWidthPct != null ? snap.bbWidthPct + '%' : 'n/a'})`);
  addFactor('NEUTRAL', 0, `Session: ${session.nameEn} — liquidity ${session.quality}`, `সেশন: ${session.nameBn} — লিকুইডিটি ${session.quality === 'HIGH' ? 'উচ্চ' : session.quality === 'MEDIUM' ? 'মাঝারি' : 'কম'}`);

  // --- Fundamental + sentiment confluence (the 3-pillar framework) ---
  const fund = ctx?.fundamental ?? null;
  const sent = ctx?.sentiment ?? null;

  // Crypto Fear & Greed — a contrarian sentiment gauge (extreme fear = opportunity,
  // extreme greed = caution). Source: alternative.me.
  if (sent?.fearGreed && asset.category === 'crypto') {
    const v = sent.fearGreed.value;
    if (v <= 25) addFactor('BUY', 1, `Crypto Fear & Greed ${v} (extreme fear) — contrarian opportunity zone`, `ক্রিপ্টো ফিয়ার অ্যান্ড গ্রিড ${v} (চরম ভয়) — কন্ট্রারিয়ান সুযোগের অঞ্চল`);
    else if (v >= 75) addFactor('SELL', 1, `Crypto Fear & Greed ${v} (extreme greed) — contrarian caution`, `ক্রিপ্টো ফিয়ার অ্যান্ড গ্রিড ${v} (চরম লোভ) — কন্ট্রারিয়ান সতর্কতা`);
  }

  // Risk-on/risk-off confluence for forex/metals via currency risk sensitivity.
  if (sent?.risk && sent.risk.label !== 'MIXED' && asset.category !== 'crypto') {
    const [b, q] = asset.id.split('-').map((s) => s.toUpperCase());
    const sens = (RISK_ON_SENS[b] ?? 0) - (RISK_ON_SENS[q] ?? 0);
    if (sens !== 0) {
      const riskOn = sent.risk.label === 'RISK_ON';
      const favorsBuy = riskOn ? sens > 0 : sens < 0;
      const side: SignalFactor['side'] = favorsBuy ? 'BUY' : 'SELL';
      addFactor(side, 1, `Risk sentiment is ${riskOn ? 'RISK-ON' : 'RISK-OFF'} — supports ${side} on ${asset.symbol}`, `রিস্ক সেন্টিমেন্ট ${riskOn ? 'RISK-ON' : 'RISK-OFF'} — ${asset.symbol}-এ ${side} সমর্থন করে`);
    }
  }

  // Currency-strength confluence: trade the stronger currency vs the weaker.
  const cs = fund?.currencyStrength;
  if (cs && cs.base != null && cs.quote != null) {
    if (cs.base - cs.quote >= 0.05) addFactor('BUY', 1, `Base currency is stronger across pairs (rank ${cs.baseRank} vs ${cs.quoteRank})`, `বেস কারেন্সি পেয়ারগুলোতে শক্তিশালী (র‍্যাঙ্ক ${cs.baseRank} বনাম ${cs.quoteRank})`);
    else if (cs.quote - cs.base >= 0.05) addFactor('SELL', 1, `Quote currency is stronger across pairs (rank ${cs.quoteRank} vs ${cs.baseRank})`, `কোট কারেন্সি পেয়ারগুলোতে শক্তিশালী (র‍্যাঙ্ক ${cs.quoteRank} বনাম ${cs.baseRank})`);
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

  // Choppy-market guard.
  if (adx !== null && adx < 18 && signal !== 'NEUTRAL') {
    if (Math.abs(net) < 5) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `ADX ${adx.toFixed(0)} — market is choppy, standing aside`, labelBn: `ADX ${adx.toFixed(0)} — মার্কেট এলোমেলো, ট্রেড থেকে বিরত থাকা হচ্ছে` });
    } else if (confidence === 'high') {
      confidence = 'medium';
    }
  }

  // Higher-timeframe conflict guard.
  if (htf && signal !== 'NEUTRAL') {
    const against = (signal === 'BUY' && htf.trend === 'DOWN') || (signal === 'SELL' && htf.trend === 'UP');
    if (against) {
      htfConflict = true;
      if (Math.abs(net) < 6) {
        signal = 'NEUTRAL';
        confidence = 'low';
        factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Signal conflicts with the ${htf.timeframe} trend — standing aside`, labelBn: `সিগন্যাল ${htf.timeframe} ট্রেন্ডের বিপরীত — ট্রেড থেকে বিরত থাকা হচ্ছে` });
      } else {
        confidence = confidence === 'high' ? 'medium' : 'low';
        factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Counter-trend vs ${htf.timeframe} — reduced confidence, extra caution`, labelBn: `${htf.timeframe} ট্রেন্ডের বিপরীত ট্রেড — কনফিডেন্স কমানো হলো, বাড়তি সতর্কতা` });
      }
    }
  }

  // Guard: never chase an extremely overbought/oversold market.
  if (rsi !== null) {
    if (signal === 'BUY' && rsi > 78) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `RSI ${rsi.toFixed(1)} is extremely overbought — chasing here is risky`, labelBn: `RSI ${rsi.toFixed(1)} অতিরিক্ত ওভারবট — এখন কেনা ঝুঁকিপূর্ণ` });
    } else if (signal === 'SELL' && rsi < 22) {
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `RSI ${rsi.toFixed(1)} is extremely oversold — shorting here is risky`, labelBn: `RSI ${rsi.toFixed(1)} অতিরিক্ত ওভারসোল্ড — এখন বেচা ঝুঁকিপূর্ণ` });
    }
  }

  // Data-quality guard: never issue a trade signal on stale/closed-market data,
  // and never claim high confidence on a delayed feed or a bad-tick spike.
  const dq = snap.dataQuality;
  let dqBlock: 'closed' | 'stale' | 'news' | null = null;
  if (dq) {
    if (dq.marketClosed) {
      dqBlock = 'closed';
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Market is closed for the weekend — no fresh quotes', labelBn: 'সাপ্তাহিক ছুটিতে মার্কেট বন্ধ — নতুন দর নেই' });
    } else if (dq.freshness === 'STALE') {
      dqBlock = 'stale';
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Price data is stale — standing aside until fresh candles arrive', labelBn: 'দামের ডেটা পুরনো — তাজা ক্যান্ডেল আসা পর্যন্ত বিরত থাকা হচ্ছে' });
    } else {
      if (dq.freshness === 'DELAYED' && confidence === 'high') {
        confidence = 'medium';
        factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Data feed is delayed — confidence reduced', labelBn: 'ডেটা ফিড বিলম্বিত — আস্থা কমানো হলো' });
      }
      if (dq.spike) {
        if (confidence === 'high') confidence = 'medium';
        factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Abnormal spike in the last candle (possible bad tick) — extra caution', labelBn: 'শেষ ক্যান্ডেলে অস্বাভাবিক স্পাইক (ভুল টিক হতে পারে) — বাড়তি সতর্কতা' });
      }
    }
  }

  // News blackout guard: stand aside around high-impact economic releases.
  if (fund?.newsBlackout.active) {
    dqBlock = 'news';
    signal = 'NEUTRAL';
    confidence = 'low';
    factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'High-impact news window — standing aside until volatility settles', labelBn: 'বড় খবরের উইন্ডো — অস্থিরতা কমলে তবেই ট্রেড, এখন বিরত থাকা হচ্ছে' });
  }

  // Broker-session guard (Exness / MT5): daily break (metals), weekend closure, rollover.
  let brokerBreak = false;
  const brokerSess = ctx?.broker ?? null;
  if (brokerSess && signal !== 'NEUTRAL') {
    if (brokerSess.state === 'CLOSED' || brokerSess.state === 'DAILY_BREAK') {
      signal = 'NEUTRAL';
      confidence = 'low';
      brokerBreak = true;
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: brokerSess.state === 'DAILY_BREAK' ? 'Daily break — trading paused for this instrument' : 'Weekend closure — market closed', labelBn: brokerSess.state === 'DAILY_BREAK' ? 'দৈনিক বিরতি — এই ইনস্ট্রুমেন্টে ট্রেড এখন বন্ধ' : 'সাপ্তাহিক ছুটি — মার্কেট বন্ধ' });
    } else if (brokerSess.state === 'ROLLOVER') {
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Rollover window — spreads widen and liquidity thins; confidence reduced', labelBn: 'রোলওভার উইন্ডো — স্প্রেড বাড়ে ও লিকুইডিটি কমে; আস্থা কমানো হলো' });
    }
  }

  // Setup-quality checklist (also gates "high" confidence for honesty).
  const checkDir: 'BUY' | 'SELL' = signal !== 'NEUTRAL' ? signal : net >= 0 ? 'BUY' : 'SELL';
  const checks = buildSetupChecks(snap, checkDir);
  const okCount = checks.filter((c) => c.ok).length;
  if (confidence === 'high' && okCount < 4) confidence = 'medium';

  // Weak-setup gate: a directional signal needs at least 3 of the 6 independent
  // setup conditions — a vote majority with a weak checklist is noise.
  if (signal !== 'NEUTRAL' && okCount < 3) {
    signal = 'NEUTRAL';
    confidence = 'low';
    factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Only ${okCount}/6 setup conditions met — too weak to trade`, labelBn: `মাত্র ${okCount}/6টি সেটআপ শর্ত মিলছে — ট্রেড করার জন্য খুব দুর্বল` });
  }

  // Thin-liquidity session caution for forex/metals (crypto trades 24/7).
  if (asset.category !== 'crypto' && session.quality === 'LOW' && signal !== 'NEUTRAL') {
    if (confidence === 'high') confidence = 'medium';
    factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: 'Thin-liquidity session — wider spreads and less reliable fills; extra caution', labelBn: 'লিকুইডিটি কম এমন সেশন — স্প্রেড বেশি ও ফিল কম নির্ভরযোগ্য; বাড়তি সতর্কতা' });
  }

  // Self-learning calibration: recent REAL outcomes on this pair/timeframe.
  // A persistently losing pair/timeframe stands aside; a weak one gets capped.
  if (tfKey && signal !== 'NEUTRAL') {
    const st = learn.assets[`${asset.id}|${tfKey}`];
    const n = st ? st.wins + st.losses : 0;
    if (st && n >= 12 && st.wins / n < 0.25) {
      const wr = Math.round((st.wins / n) * 100);
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Self-learning: ${asset.symbol} ${tfKey} signals won only ${wr}% of the last ${n} — standing aside until performance recovers`, labelBn: `স্ব-শিক্ষা: ${asset.symbol} ${tfKey}-এ সাম্প্রতিক ${n}টি সিগন্যালের মাত্র ${wr}% জিতেছে — পারফরম্যান্স না ফেরা পর্যন্ত বিরত থাকা হচ্ছে` });
    } else if (st && n >= 10 && st.wins / n < 0.4) {
      const wr = Math.round((st.wins / n) * 100);
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Self-learning: recent win rate ${wr}% (${n} signals) on this pair/timeframe — confidence reduced`, labelBn: `স্ব-শিক্ষা: এই পেয়ার/টাইমফ্রেমে সাম্প্রতিক জয়ের হার ${wr}% (${n}টি সিগন্যাল) — আস্থা কমানো হলো` });
    }
  }
  // Self-learning calibration: regime-level performance.
  if (signal !== 'NEUTRAL') {
    const rst = learn.regimes[regime];
    const rn = rst ? rst.wins + rst.losses : 0;
    if (rst && rn >= 10 && rst.wins / rn < 0.35) {
      const wr = Math.round((rst.wins / rn) * 100);
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Self-learning: ${regimeLabelEn} regime signals won only ${wr}% recently (${rn} signals) — confidence reduced`, labelBn: `স্ব-শিক্ষা: ${regimeLabelBn} রেজিমে সাম্প্রতিক জয়ের হার মাত্র ${wr}% (${rn}টি সিগন্যাল) — আস্থা কমানো হলো` });
    }
  }

  // Drawdown circuit breaker: consecutive real losses → reduce risk / stand
  // aside. Protects capital and prevents revenge trading after a losing run.
  let riskBrake = false;
  if (signal !== 'NEUTRAL' && lossStreak >= 3) {
    if (lossStreak >= 5) {
      signal = 'NEUTRAL';
      confidence = 'low';
      riskBrake = true;
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Risk brake: ${lossStreak} consecutive losses — standing aside to protect capital (avoid revenge trading)`, labelBn: `ঝুঁকি ব্রেক: টানা ${lossStreak}টি লস — মূলধন বাঁচাতে এখন বিরত থাকা হচ্ছে (প্রতিশোধমূলক ট্রেড এড়ান)` });
    } else {
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Risk brake: ${lossStreak} consecutive losses — confidence reduced; cut your position size`, labelBn: `ঝুঁকি ব্রেক: টানা ${lossStreak}টি লস — আস্থা কমানো হলো; পজিশন সাইজ ছোট করুন` });
    }
  }

  // Regime-adaptive stop distance and reward targets.
  const slMult = regime === 'VOLATILE' ? 2.0 : regime === 'RANGING' ? 1.2 : 1.5;
  // Minimum 1:2 reward:risk on the first target (user risk-management rule).
  const tp1R = 2.0;
  const tp2R = regime === 'TRENDING' ? 3.5 : regime === 'VOLATILE' ? 3.0 : 2.5;

  const entryMid = price;
  let risk = slMult * a;
  let slBasis: 'ATR' | 'STRUCTURE' = 'ATR';
  // Structure-aware stop: place it just beyond the nearest support/resistance
  // when that level sits at a sensible distance (0.4–2.2 ATR) from entry.
  if (signal === 'BUY' && support) {
    const dist = entryMid - support.price;
    if (dist >= 0.4 * a && dist <= 2.2 * a) {
      const structRisk = dist + 0.25 * a;
      if (structRisk >= 0.9 * a && structRisk <= 2.5 * a) {
        risk = structRisk;
        slBasis = 'STRUCTURE';
      }
    }
  } else if (signal === 'SELL' && resistance) {
    const dist = resistance.price - entryMid;
    if (dist >= 0.4 * a && dist <= 2.2 * a) {
      const structRisk = dist + 0.25 * a;
      if (structRisk >= 0.9 * a && structRisk <= 2.5 * a) {
        risk = structRisk;
        slBasis = 'STRUCTURE';
      }
    }
  }

  // Room-to-target gate: a trade whose 1:2 target sits behind a nearby
  // structure wall is a bad suggestion. Stand aside when the nearest opposing
  // level is closer than 1.6R; when it sits just before TP1 (< 2.2R), reduce
  // confidence and warn to take partial profits early.
  let blockedLevel: { side: 'BUY' | 'SELL'; price: number } | null = null;
  if (signal === 'BUY' && resistance) {
    const room = resistance.price - entryMid;
    if (room < 1.6 * risk) {
      blockedLevel = { side: 'BUY', price: round(resistance.price, p) };
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Resistance ${round(resistance.price, p)} is too close above entry — not enough room for a 1:2 target`, labelBn: `রেজিস্ট্যান্স ${round(resistance.price, p)} এন্ট্রির খুব কাছে — ১:২ টার্গেটের জন্য পর্যাপ্ত জায়গা নেই` });
    } else if (room < 2.2 * risk) {
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Resistance ${round(resistance.price, p)} sits just before TP1 — take partial profits early`, labelBn: `রেজিস্ট্যান্স ${round(resistance.price, p)} TP1-এর ঠিক আগে — আগে আংশিক লাভ তুলুন` });
    }
  } else if (signal === 'SELL' && support) {
    const room = entryMid - support.price;
    if (room < 1.6 * risk) {
      blockedLevel = { side: 'SELL', price: round(support.price, p) };
      signal = 'NEUTRAL';
      confidence = 'low';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Support ${round(support.price, p)} is too close below entry — not enough room for a 1:2 target`, labelBn: `সাপোর্ট ${round(support.price, p)} এন্ট্রির খুব কাছে — ১:২ টার্গেটের জন্য পর্যাপ্ত জায়গা নেই` });
    } else if (room < 2.2 * risk) {
      if (confidence === 'high') confidence = 'medium';
      factors.unshift({ side: 'NEUTRAL', weight: 0, labelEn: `Support ${round(support.price, p)} sits just before TP1 — take partial profits early`, labelBn: `সাপোর্ট ${round(support.price, p)} TP1-এর ঠিক আগে — আগে আংশিক লাভ তুলুন` });
    }
  }

  const confBn = confidence === 'high' ? 'উচ্চ' : confidence === 'medium' ? 'মাঝারি' : 'কম';
  let plainBn = `এখন ${asset.symbol}-এ পরিষ্কার কোনো সুযোগ নেই (${okCount}/6টি শর্ত মিলছে)। জোর করে ট্রেড না করে অপেক্ষা করুন — সুযোগ এলে সিগন্যাল আপডেট হবে।`;
  let plainEn = `No clear opportunity on ${asset.symbol} right now (${okCount}/6 conditions met). Waiting beats forcing a trade — the signal will update when a setup forms.`;
  if (dqBlock === 'closed') {
    plainBn = `${asset.symbol}-এর মার্কেট এখন সাপ্তাহিক ছুটিতে বন্ধ। নতুন দর আসছে না — মার্কেট খোলার পর তাজা ডেটায় সিগন্যাল দেখুন। এখন ট্রেড করা নিরাপদ নয়।`;
    plainEn = `The ${asset.symbol} market is closed for the weekend. No fresh quotes are arriving — wait for the market to reopen and check the signal on fresh data. Trading now is not safe.`;
  } else if (dqBlock === 'stale') {
    plainBn = `${asset.symbol}-এর সর্বশেষ দর অনেক পুরনো — ডেটা ফিড আপডেট হচ্ছে না। পুরনো দামে সিগন্যাল ভুল হতে পারে, তাই এখন অপেক্ষা করুন। তাজা ক্যান্ডেল এলে সিগন্যাল নিজে থেকেই আপডেট হবে।`;
    plainEn = `The latest ${asset.symbol} quote is too old — the data feed is not updating. Signals on stale prices can be wrong, so wait. The signal will refresh automatically when fresh candles arrive.`;
  } else if (dqBlock === 'news') {
    plainBn = `${asset.symbol}-এ এখন বড় অর্থনৈতিক খবরের উইন্ডো চলছে — খবর প্রকাশের সময় দাম হঠাৎ অনেক নড়ে ও স্প্রেড বাড়ে। এখন নতুন ট্রেড না করে খবরের পর প্রথম ক্যান্ডেল ক্লোজ হওয়া পর্যন্ত অপেক্ষা করুন।`;
    plainEn = `${asset.symbol} is in a high-impact news window — prices swing sharply and spreads widen around releases. Avoid new trades now; wait for the first candle to close after the release.`;
  } else if (blockedLevel) {
    const lvBn = blockedLevel.side === 'BUY' ? 'রেজিস্ট্যান্স' : 'সাপোর্ট';
    const lvEn = blockedLevel.side === 'BUY' ? 'resistance' : 'support';
    plainBn = `${asset.symbol}-এ ${blockedLevel.side === 'BUY' ? 'কেনার' : 'বেচার'} ভোট থাকলেও ${lvBn} ${blockedLevel.price.toFixed(p)} খুব কাছে — ১:২ লাভের পর্যাপ্ত জায়গা নেই। দেয়ালের মুখে ট্রেড না করে ব্রেকআউট বা ভালো এন্ট্রির জন্য অপেক্ষা করুন।`;
    plainEn = `Votes lean ${blockedLevel.side} on ${asset.symbol}, but ${lvEn} ${blockedLevel.price.toFixed(p)} is too close — there is no room for a 1:2 reward. Wait for a breakout or a better entry instead of trading into the wall.`;
  } else if (riskBrake) {
    plainBn = `টানা ${lossStreak}টি ট্রেড লস হয়েছে — এখন নতুন ট্রেড না করে বিরতি নিন। মূলধন বাঁচানোই এখন সবচেয়ে জরুরি; প্রতিশোধমূলক ট্রেড ক্ষতি আরও বাড়ায়। কয়েকটি ভালো সেটআপে ছোট পজিশনে ফিরে আসুন।`;
    plainEn = `${lossStreak} trades in a row have lost — pause new trades now. Protecting capital matters most; revenge trading deepens the drawdown. Return with smaller size on a few clean setups.`;
  } else if (brokerBreak) {
    if (brokerSess?.state === 'DAILY_BREAK') {
      plainBn = `${asset.symbol}-এ এখন দৈনিক বিরতি চলছে (প্রায় ১ ঘণ্টা, ~১৭:০০–১৮:০০ নিউইয়র্ক) — এই সময়ে অর্ডার নেওয়া হয় না। বিরতি শেষে মার্কেট খুললে তাজা দামে সিগন্যাল দেখুন।`;
      plainEn = `${asset.symbol} is in the daily break (~1 hour, ~17:00–18:00 New York) — orders are not accepted now. Check the signal on fresh prices after the market reopens.`;
    } else {
      plainBn = `${asset.symbol} মার্কেট এখন সাপ্তাহিক ছুটিতে বন্ধ। রবিবার রিওপেনের পর তাজা ডেটায় সিগন্যাল দেখুন — ছুটির শেষে দাম গ্যাপ করতে পারে।`;
      plainEn = `${asset.symbol} is closed for the weekend. Check the signal on fresh data after the Sunday reopen — prices can gap at the reopen.`;
    }
  }

  const score = Math.max(0, Math.min(100, Math.round(50 + (net / 10) * 50)));

  const topFactors = (side: SignalFactor['side']) =>
    factors.filter((f) => f.side === side).sort((x, y) => y.weight - x.weight);
  const reasonEn =
    signal === 'NEUTRAL'
      ? `Signals are mixed on ${asset.symbol} (${factors.slice(0, 3).map((f) => f.labelEn).join('; ')}). No high-quality setup right now — waiting is the better trade.`
      : `${signal} case on ${asset.symbol}: ${topFactors(signal).slice(0, 5).map((f) => f.labelEn).join('; ')}. Levels are volatility- and structure-adjusted; risk only 1–2% of your account.${htfConflict ? ' Counter-trend trade: be extra careful.' : ''}`;
  const reasonBn =
    signal === 'NEUTRAL'
      ? `${asset.symbol}-এ সিগন্যাল মিশ্র (${factors.slice(0, 3).map((f) => f.labelBn).join('; ')})। এখন কোনো উচ্চমানের সেটআপ নেই — অপেক্ষা করাই ভালো ট্রেড।`
      : `${asset.symbol}-এ ${signal === 'BUY' ? 'কেনার (BUY)' : 'বেচার (SELL)'} পক্ষে যুক্তি: ${topFactors(signal).slice(0, 5).map((f) => f.labelBn).join('; ')}। লেভেলগুলো ভোলাটিলিটি ও স্ট্রাকচার-সমন্বিত; একাউন্টের ১–২% এর বেশি রিস্ক নেবেন না।${htfConflict ? ' এটি কাউন্টার-ট্রেন্ড ট্রেড: বাড়তি সতর্ক থাকুন।' : ''}`;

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
      factors,
      rr2: null,
      checks,
      plainBn,
      plainEn,
      ...managementPlan(signal, regime, 'ATR'),
    };
  }

  const entryLow = signal === 'BUY' ? price - 0.35 * a : price - 0.15 * a;
  const entryHigh = signal === 'BUY' ? price + 0.15 * a : price + 0.35 * a;
  const stopLoss = signal === 'BUY' ? entryMid - risk : entryMid + risk;
  const tp1 = signal === 'BUY' ? entryMid + tp1R * risk : entryMid - tp1R * risk;
  const tp2 = signal === 'BUY' ? entryMid + tp2R * risk : entryMid - tp2R * risk;

  const f = (v: number) => v.toFixed(p);
  const actionBn = signal === 'BUY' ? 'কিনুন' : 'বেচুন';
  const actionEn = signal === 'BUY' ? 'buy' : 'sell';
  plainBn = `${asset.symbol} এখন ${signal === 'BUY' ? 'কেনার' : 'বেচার'} সুযোগ দেখাচ্ছে (${okCount}/6টি শর্ত মিলছে, আস্থা ${confBn})। প্রায় ${f(round(entryMid, p))}-এ ${actionBn}, স্টপ-লস ${f(round(stopLoss, p))}-এ রাখুন। লাভ তুলুন ${f(round(tp1, p))}-এ (অর্ধেক) ও ${f(round(tp2, p))}-এ (বাকিটা)। একাউন্টের ১–২%-এর বেশি রিস্ক নয়।`;
  plainEn = `${asset.symbol} shows a ${signal} opportunity (${okCount}/6 conditions met, ${confidence} confidence). ${actionEn} near ${f(round(entryMid, p))}, set stop-loss at ${f(round(stopLoss, p))}. Take profit at ${f(round(tp1, p))} (half) and ${f(round(tp2, p))} (rest). Risk no more than 1–2% of your account.`;

  return {
    signal,
    confidence,
    score,
    entryLow: round(entryLow, p),
    entryHigh: round(entryHigh, p),
    stopLoss: round(stopLoss, p),
    takeProfit1: round(tp1, p),
    takeProfit2: round(tp2, p),
    riskReward: Number(tp1R.toFixed(2)),
    reasonEn,
    reasonBn,
    factors,
    rr2: Number(tp2R.toFixed(2)),
    checks,
    plainBn,
    plainEn,
    ...managementPlan(signal, regime, slBasis),
  };
}

/* ------------------------------------------------------------------ */
/* Gemini AI refinement (optional, server-side key)                    */
/* ------------------------------------------------------------------ */

// Lazy init: dotenv.config() in server.ts runs after module imports are
// evaluated, so the key must be read on first use, not at module load.
let geminiClient: GoogleGenAI | null = null;
let geminiClientKey = '';
// key বদলালে (প্যানেলে নতুন key) client আবার তৈরি হয় — একবারে cache নয়।
function getGeminiClient(key: string): GoogleGenAI | null {
  if (!key) return null;
  if (geminiClient && geminiClientKey === key) return geminiClient;
  try { geminiClient = new GoogleGenAI({ apiKey: key }); geminiClientKey = key; }
  catch { geminiClient = null; geminiClientKey = ''; }
  return geminiClient;
}

const CONF_RANK: Record<TradeSuggestion['confidence'], number> = { low: 0, medium: 1, high: 2 };
const CONF_BN: Record<TradeSuggestion['confidence'], string> = { high: 'উচ্চ', medium: 'মাঝারি', low: 'কম' };

/**
 * Anti-hallucination guard: every number the AI writes must exist in the
 * engine's own data (indicator values, prices, levels) — otherwise the whole
 * AI response is rejected and the deterministic rule text is used instead.
 */
export function aiNumbersAllowed(text: string, snap: IndicatorSnapshot, fallback: TradeSuggestion): boolean {
  // Normalize Bengali digits to ASCII so both scripts are checked equally.
  const norm = text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  const nums = [...norm.matchAll(/-?\d+(?:\.\d+)?/g)];
  if (nums.length === 0) return true;
  const allowed: number[] = [];
  const push = (v: number | null | undefined) => {
    if (v != null && Number.isFinite(v)) allowed.push(v, Math.abs(v));
  };
  push(snap.price); push(snap.changePct); push(snap.rsi);
  push(snap.macd); push(snap.macdSignal); push(snap.macdHist); push(snap.macdHistPrev);
  push(snap.ema20); push(snap.ema50); push(snap.ema200); push(snap.atr);
  push(snap.bbUpper); push(snap.bbMiddle); push(snap.bbLower);
  push(snap.adx); push(snap.plusDI); push(snap.minusDI); push(snap.volumeRatio); push(snap.bbWidthPct);
  push(snap.stochK); push(snap.stochD); push(snap.vwap);
  if (snap.supertrend) push(snap.supertrend.value);
  if (snap.donchian) { push(snap.donchian.upper); push(snap.donchian.lower); }
  if (snap.pivots) { push(snap.pivots.p); push(snap.pivots.r1); push(snap.pivots.r2); push(snap.pivots.r3); push(snap.pivots.s1); push(snap.pivots.s2); push(snap.pivots.s3); }
  if (snap.fib) { push(snap.fib.swingLow); push(snap.fib.swingHigh); for (const l of snap.fib.levels) { push(l.price); push(l.ratio); } }
  for (const l of snap.levels) push(l.price);
  if (snap.htf) push(snap.htf.rsi);
  push(fallback.entryLow); push(fallback.entryHigh); push(fallback.stopLoss);
  push(fallback.takeProfit1); push(fallback.takeProfit2); push(fallback.riskReward); push(fallback.rr2); push(fallback.score);
  for (const match of nums) {
    const raw = match[0];
    // An identifier such as EMA20 is not a claimed indicator value.
    const before = norm.slice(0, match.index);
    if (/(?:EMA|SMA|RSI|ADX|ATR|MACD|VWAP|TP|SL)$/i.test(before)) continue;
    const n = Number(raw);
    const digits = raw.includes('.') ? raw.length - raw.indexOf('.') - 1 : 0;
    // Integers must match exactly; decimal values may only differ by their
    // display rounding, never by an ATR-sized price range.
    const tol = digits ? 0.5 * 10 ** (-digits) + 1e-10 : 1e-10;
    if (allowed.some((v) => Math.abs(n - v) <= tol)) continue;
    return false;
  }
  return true;
}

interface AiReview {
  signal: TradeSuggestion['signal'];
  confidence: TradeSuggestion['confidence'];
  reasonEn: string;
  reasonBn: string;
}

// The analysis cache is short (60s) so prices track the live market closely.
// To keep that from multiplying Gemini calls, the AI *explanation* is cached
// per rule-engine decision (signal + confidence) and re-validated against the
// fresh snapshot before reuse — stale or mismatched text is never shown.
const AI_REVIEW_TTL_MS = 10 * 60_000;
const aiReviewCache = new Map<string, { review: AiReview; at: number }>();

/** Apply a validated AI review onto the rule-engine suggestion (levels stay). */
function applyAiReview(parsed: AiReview, fallback: TradeSuggestion): TradeSuggestion {
  // The AI may only LOWER confidence — never raise it. Every level, the
  // score, checklist and management plan stay 100% rule-engine output.
  const conf: TradeSuggestion['confidence'] =
    CONF_RANK[parsed.confidence] < CONF_RANK[fallback.confidence] ? parsed.confidence : fallback.confidence;
  let plainBn = fallback.plainBn;
  let plainEn = fallback.plainEn;
  if (conf !== fallback.confidence) {
    plainEn = plainEn.replace(`, ${fallback.confidence} confidence)`, `, ${conf} confidence)`);
    plainBn = plainBn.replace(`আস্থা ${CONF_BN[fallback.confidence]})`, `আস্থা ${CONF_BN[conf]})`);
  }
  return {
    ...fallback,
    confidence: conf,
    reasonEn: parsed.reasonEn.slice(0, 600),
    reasonBn: parsed.reasonBn.slice(0, 600),
    plainBn,
    plainEn,
  };
}

/**
 * The AI is an explainer, not a decision-maker: it must confirm the rule
 * engine's signal, may only LOWER confidence, and every number it mentions
 * is fact-checked against the snapshot. Levels/score never come from the AI.
 */
function validAiReview(s: any, snap: IndicatorSnapshot, fallback: TradeSuggestion): s is AiReview {
  if (!s || !['BUY', 'SELL', 'NEUTRAL'].includes(s.signal)) return false;
  if (s.signal !== fallback.signal) return false;
  if (!['low', 'medium', 'high'].includes(s.confidence)) return false;
  if (typeof s.reasonEn !== 'string' || typeof s.reasonBn !== 'string') return false;
  if (s.reasonEn.trim().length < 20 || s.reasonBn.trim().length < 20) return false;
  if (!/[ঀ-৿]/.test(s.reasonBn)) return false; // must be real Bengali
  if (snap.rsi !== null) {
    if (s.signal === 'BUY' && snap.rsi > 78) return false;
    if (s.signal === 'SELL' && snap.rsi < 22) return false;
  }
  if (snap.htf && snap.htf.trend !== 'MIXED') {
    if (s.signal === 'BUY' && snap.htf.trend === 'DOWN' && s.confidence === 'high') return false;
    if (s.signal === 'SELL' && snap.htf.trend === 'UP' && s.confidence === 'high') return false;
  }
  if (!aiNumbersAllowed(s.reasonEn, snap, fallback)) return false;
  if (!aiNumbersAllowed(s.reasonBn, snap, fallback)) return false;
  return true;
}

async function geminiSuggestion(
  asset: AnalysisAsset,
  tfKey: string,
  snap: IndicatorSnapshot,
  candles: Candle[],
  fallback: TradeSuggestion
): Promise<{ suggestion: TradeSuggestion; engine: 'gemini' | 'rules' }> {
  const client = getGeminiClient(marketDataKey('gemini', 'GEMINI_API_KEY'));
  if (!client) return { suggestion: fallback, engine: 'rules' };

  // Reuse a recent explanation for the SAME rule-engine decision when it still
  // fact-checks against the fresh snapshot (numbers must match live data).
  const reviewKey = `${asset.id}|${tfKey}|${fallback.signal}|${fallback.confidence}`;
  const cachedReview = aiReviewCache.get(reviewKey);
  if (cachedReview && Date.now() - cachedReview.at < AI_REVIEW_TTL_MS && validAiReview(cachedReview.review, snap, fallback)) {
    return { suggestion: applyAiReview(cachedReview.review, fallback), engine: 'gemini' };
  }

  const p = asset.precision;
  const okCount = fallback.checks.filter((c) => c.ok).length;
  const decisionBlock = fallback.signal === 'NEUTRAL'
    ? `Signal: NEUTRAL (no trade — wait)\nConfidence: ${fallback.confidence}\nSetup checks passed: ${okCount}/6`
    : `Signal: ${fallback.signal}\nConfidence: ${fallback.confidence}\nEntry zone: ${fallback.entryLow} – ${fallback.entryHigh}\nStop-loss: ${fallback.stopLoss}\nTake-profit 1: ${fallback.takeProfit1}\nTake-profit 2: ${fallback.takeProfit2}\nSetup checks passed: ${okCount}/6`;
  const prompt = `You are a disciplined technical analyst for the Tradebd educational platform.
A deterministic rule engine has ALREADY decided the signal and computed every trade level from the data below. Your job is ONLY to explain that decision honestly in plain language — you must not change it.

Rule-engine decision (FINAL):
${decisionBlock}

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
Market regime: ${snap.regime} (BB-width percentile ${snap.bbWidthPct ?? 'n/a'})
Trading session: ${snap.session.nameEn} (liquidity ${snap.session.quality})
Fibonacci (${snap.fib ? snap.fib.direction + ' swing ' + snap.fib.swingLow + '→' + snap.fib.swingHigh : 'n/a'}): ${snap.fib ? snap.fib.levels.map((l) => `${l.ratio}=${l.price}`).join(', ') : 'n/a'}
Last 20 closes: ${candles.slice(-20).map((c) => round(c.close, p)).join(', ')}

Rules:
- Return the SAME signal: "${fallback.signal}". Never invent a different one.
- confidence may be equal to or LOWER than "${fallback.confidence}" — never higher.
- reasonEn: exactly 2 short sentences explaining WHY this decision fits the data (cite the strongest indicators). reasonBn: the same meaning in natural Bengali (বাংলা). Keep terms like RSI, MACD, EMA, Stop Loss in English script.
- Use ONLY numbers that appear in the data above (indicator values, prices, levels). Never invent prices, targets or percentages. Prefer using no numbers at all.
- If the data is mixed or risky, say so honestly — do not hype the trade.
- This is educational, not financial advice.

Return ONLY JSON:
{"signal":"${fallback.signal}","confidence":"low|medium|high","reasonEn":"...","reasonBn":"..."}`;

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
      if (validAiReview(parsed, snap, fallback)) {
        aiReviewCache.set(reviewKey, { review: parsed, at: Date.now() });
        return { suggestion: applyAiReview(parsed, fallback), engine: 'gemini' };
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
/* Free multi-model AI consensus panel (Gemini / OpenRouter / Groq)    */
/* ------------------------------------------------------------------ */

export interface AiVote {
  provider: string;
  model: string;
  signal: TradeSuggestion['signal'];
  confidence: TradeSuggestion['confidence'];
  reasonEn: string;
  reasonBn: string;
}

export interface AiPanel {
  votes: AiVote[];
  consensus: 'AGREE' | 'VETO' | 'MIXED' | 'NONE';
  applied: boolean;
  noteEn: string;
  noteBn: string;
}

interface AiProvider { id: string; model: string; call: (prompt: string) => Promise<string | null>; }

async function openAiCompatVote(url: string, key: string, model: string, prompt: string, extraHeaders?: Record<string, string>): Promise<string | null> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...(extraHeaders || {}) },
    body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!res.ok) return null;
  const j: any = await res.json();
  return j?.choices?.[0]?.message?.content ?? null;
}

/** Apply the bot's free-model registry and admin disable controls to panel votes. */
export function panelModelAllowed(id: string, model: string, providers: BotProvider[], registry: RegistryStore, disabled: string[]): boolean {
  const p = providers.find(x => x.id === id);
  if (!p || !p.enabled || disabled.includes(`${id}::${model}`)) return false;
  const discovered = registry.models.filter(m => m.providerId === id && m.free && m.status === 'active' && m.removedAt === 0).map(m => m.modelId);
  return isFreeModel(p, model, discovered);
}

/** All configured free-tier AI providers — PANEL key first, .env fallback.
 *  একই স্টোর (.tradebd-ai-keys.php) বট/এজেন্ট ও মার্কেট-ডাটা key-ও পড়ে, তাই
 *  প্যানেলে পেস্ট করা Gemini/OpenRouter/Groq key মার্কেট অ্যানালাইসিসের AI
 *  প্যানেলেও যুক্ত হয় (আগে শুধু env পড়ত — বিচ্ছিন্ন ছিল)। */
export function configuredAiProviders(): AiProvider[] {
  const list: AiProvider[] = [];
  const settings = loadSettings(), providers = effectiveProviders(settings), registry = loadRegistry();
  const allowed = (id: string, model: string) => panelModelAllowed(id, model, providers, registry, settings.disabledModels || []);
  const gemKey = marketDataKey('gemini', 'GEMINI_API_KEY');
  const gemModel = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  if (gemKey && allowed('gemini', gemModel)) {
    const model = gemModel;
    list.push({ id: 'gemini', model, call: async (prompt) => {
      const gem = getGeminiClient(gemKey);
      if (!gem) return null;
      const r: any = await gem.models.generateContent({ model, contents: prompt, config: { responseMimeType: 'application/json', temperature: 0.2 } });
      return r?.text ?? null;
    } });
  }
  const orKey = marketDataKey('openrouter', 'OPENROUTER_API_KEY');
  const orPreferred = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
  // Use another discovered free model only when there is no explicit override.
  const orModel = !process.env.OPENROUTER_MODEL && !allowed('openrouter', orPreferred)
    ? registry.models.find(m => m.providerId === 'openrouter' && allowed('openrouter', m.modelId))?.modelId || orPreferred : orPreferred;
  if (orKey && allowed('openrouter', orModel)) {
    const model = orModel;
    list.push({ id: 'openrouter', model, call: (prompt) => openAiCompatVote('https://openrouter.ai/api/v1/chat/completions', orKey, model, prompt, { 'HTTP-Referer': 'https://tradebd.app', 'X-Title': 'Tradebd' }) });
  }
  const groqKey = marketDataKey('groq', 'GROQ_API_KEY');
  const groqModel = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  if (groqKey && allowed('groq', groqModel)) {
    const model = groqModel;
    list.push({ id: 'groq', model, call: (prompt) => openAiCompatVote('https://api.groq.com/openai/v1/chat/completions', groqKey, model, prompt) });
  }
  return list;
}

/** A vote may propose ANY signal (real second opinion), but must pass sanity + number checks. */
function validAiVote(s: any, snap: IndicatorSnapshot, fallback: TradeSuggestion): s is AiVote {
  if (!s || !['BUY', 'SELL', 'NEUTRAL'].includes(s.signal)) return false;
  if (!['low', 'medium', 'high'].includes(s.confidence)) return false;
  if (typeof s.reasonEn !== 'string' || typeof s.reasonBn !== 'string') return false;
  if (s.reasonEn.trim().length < 20 || s.reasonBn.trim().length < 20) return false;
  if (!/[ঀ-৿]/.test(s.reasonBn)) return false;
  if (snap.rsi !== null) {
    if (s.signal === 'BUY' && snap.rsi > 80) return false;
    if (s.signal === 'SELL' && snap.rsi < 20) return false;
  }
  if (snap.htf && snap.htf.trend !== 'MIXED') {
    if (s.signal === 'BUY' && snap.htf.trend === 'DOWN' && s.confidence === 'high') return false;
    if (s.signal === 'SELL' && snap.htf.trend === 'UP' && s.confidence === 'high') return false;
  }
  if (!aiNumbersAllowed(s.reasonEn, snap, fallback)) return false;
  if (!aiNumbersAllowed(s.reasonBn, snap, fallback)) return false;
  return true;
}

const CONF_ORDER: TradeSuggestion['confidence'][] = ['low', 'medium', 'high'];

/**
 * Pure consensus: the rule engine keeps authority over levels/score. The panel
 * can VETO an actionable signal (majority disagrees) or adjust confidence
 * (only lower to the weakest agreeing model). AI agreement can never undo a
 * risk, session, data-quality or rule-engine confidence cap.
 */
export function aiConsensusApply(votes: AiVote[], fallback: TradeSuggestion, okCount: number): { suggestion: TradeSuggestion; panel: AiPanel } {
  if (!votes.length) {
    return { suggestion: fallback, panel: { votes: [], consensus: 'NONE', applied: false, noteEn: 'No eligible AI vote was received; using the rule engine. Check provider keys, approved models and availability; OpenRouter models must be discovered and active.', noteBn: 'অনুমোদিত AI ভোট পাওয়া যায়নি; রুল ইঞ্জিন ব্যবহার হচ্ছে। key, অনুমোদিত মডেল ও সার্ভিস পরীক্ষা করুন; OpenRouter মডেল খুঁজে সক্রিয় করতে হবে।' } };
  }
  const agree = votes.filter((v) => v.signal === fallback.signal);
  const against = votes.filter((v) => v.signal !== fallback.signal);
  if (fallback.signal !== 'NEUTRAL' && against.length > votes.length / 2) {
    const sug: TradeSuggestion = {
      ...fallback, signal: 'NEUTRAL', confidence: 'low',
      entryLow: null, entryHigh: null, stopLoss: null, takeProfit1: null, takeProfit2: null, riskReward: null, rr2: null,
      reasonEn: `AI panel veto: ${against.length}/${votes.length} models disagree with the ${fallback.signal} setup — standing aside.`,
      reasonBn: `AI প্যানেল ভেটো: ${votes.length}টির মধ্যে ${against.length}টি মডেল ${fallback.signal} সেটআপের সাথে দ্বিমত — এখন ট্রেড নয়।`,
      plainEn: 'The AI panel disagrees with this trade, so the engine stands aside. Wait for clearer agreement.',
      plainBn: 'AI প্যানেল এই ট্রেডের সাথে দ্বিমত করেছে, তাই ইঞ্জিন এখন ট্রেড করছে না। পরিষ্কার সম্মতির জন্য অপেক্ষা করুন।',
      managementEn: 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
      managementBn: 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
      factors: [{ side: 'NEUTRAL', weight: 0, labelEn: 'AI panel veto — majority of models disagree', labelBn: 'AI প্যানেল ভেটো — বেশিরভাগ মডেল দ্বিমত' }, ...fallback.factors],
    };
    return { suggestion: sug, panel: { votes, consensus: 'VETO', applied: true, noteEn: 'AI panel vetoed the trade.', noteBn: 'AI প্যানেল ট্রেডটি ভেটো করেছে।' } };
  }
  let conf = fallback.confidence;
  let applied = false;
  if (fallback.signal !== 'NEUTRAL' && agree.length) {
    const minRank = Math.min(...agree.map((v) => CONF_RANK[v.confidence]));
    if (minRank < CONF_RANK[conf]) {
      conf = CONF_ORDER[minRank]; applied = true;
    }
  }
  // Only borrow reasoning from models that AGREE with the final signal. If none
  // agree (e.g. a NEUTRAL rule signal that every model wants to trade), keep the
  // rule engine's own explanation so the text never contradicts the signal.
  let reasonEn = fallback.reasonEn;
  let reasonBn = fallback.reasonBn;
  if (agree.length) {
    const best = agree.slice().sort((a, b) => CONF_RANK[b.confidence] - CONF_RANK[a.confidence])[0];
    reasonEn = best.reasonEn.slice(0, 600);
    reasonBn = best.reasonBn.slice(0, 600);
  }
  let plainBn = fallback.plainBn;
  let plainEn = fallback.plainEn;
  if (conf !== fallback.confidence) {
    plainEn = plainEn.replace(`, ${fallback.confidence} confidence)`, `, ${conf} confidence)`);
    plainBn = plainBn.replace(`আস্থা ${CONF_BN[fallback.confidence]})`, `আস্থা ${CONF_BN[conf]})`);
  }
  const consensus: AiPanel['consensus'] = against.length === 0 ? 'AGREE' : (agree.length > against.length ? 'AGREE' : 'MIXED');
  const sug: TradeSuggestion = { ...fallback, confidence: conf, reasonEn, reasonBn, plainBn, plainEn };
  return { suggestion: sug, panel: { votes, consensus, applied, noteEn: `AI panel: ${agree.length}/${votes.length} agree (${consensus}).`, noteBn: `AI প্যানেল: ${votes.length}টির মধ্যে ${agree.length}টি একমত (${consensus})।` } };
}

function buildIndependentAiPrompt(asset: AnalysisAsset, tfKey: string, snap: IndicatorSnapshot, candles: Candle[], fallback: TradeSuggestion): string {
  const p = asset.precision;
  return `You are a disciplined forex trading analysis assistant on the Tradebd educational platform. Your job is to cross-check price data and give rule-based analysis and trade ideas. You NEVER promise profit. Independently assess whether a trader should BUY, SELL, or wait (NEUTRAL). Prefer NEUTRAL when data is mixed, stale, mismatched across sources, or risky. Do not hype.

Discipline rules you must honor:
- Risk: judge Expectancy E = (P×W) − ((1−P)×L) − C, not win-rate alone. Max 1–2% account risk per trade. Position size = risk amount ÷ (stop-loss pips × pip value), never fixed size. A stop-loss is mandatory; never widen it. After losing streaks do NOT increase size (avoid gambler's fallacy / revenge trading). Avoid extra positions on correlated pairs (e.g. EUR/USD + GBP/USD). Discourage excessive leverage. Respect daily/weekly trade limits.
- Sessions (UTC): London↔New York overlap (12–16 UTC) has the most liquidity; Tokyo is thin/ranging. Avoid trading around high-impact news (rates, CPI, jobs) due to slippage/wide spreads.
- Strategies: trend (HH/HL), range, retracement, Fibonacci 0.618, RSI divergence, overnight range breakout, 50-pips-a-day, one-hour breakout, SMC/ICT (1h bias → 15m zone → 5m sweep/shift). Only suggest a setup whose rules actually match the data; otherwise say "no trade now".
- Data integrity: if sources disagree on close prices or candles are missing, say "সোর্সে অমিল" and give NO signal. Yahoo-only delayed data must not drive 5m/15m signals. If data is stale/incomplete say "ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়". Never invent numbers absent from the data. The latest news and macro releases are not supplied here; do not invent or claim to have checked them.
- Gold (XAU/USD) only when explicitly requested; the speaker's 70–80% success claim is UNVERIFIED — never state it as fact.
- Never say "guaranteed profit" or "100% signal". Never suggest a trade without a stop-loss. This is educational, not financial advice; test on a demo account first.

Asset: ${asset.symbol} (${asset.category})
Timeframe: ${TIMEFRAMES[tfKey].label}
Last candle timestamp (milliseconds UTC): ${candles[candles.length - 1]?.time ?? 'unavailable'}
Feed freshness: ${snap.dataQuality?.freshness ?? 'unknown'}
Last price: ${round(snap.price, p)}
24-candle change: ${snap.changePct.toFixed(2)}%
RSI(14): ${snap.rsi?.toFixed(2) ?? 'n/a'}
MACD histogram: ${snap.macdHist?.toFixed(6) ?? 'n/a'} (prev ${snap.macdHistPrev?.toFixed(6) ?? 'n/a'})
EMA20/50/200: ${snap.ema20?.toFixed(p) ?? 'n/a'} / ${snap.ema50?.toFixed(p) ?? 'n/a'} / ${snap.ema200?.toFixed(p) ?? 'n/a'}
ATR(14): ${snap.atr?.toFixed(6) ?? 'n/a'}
EMA trend: ${snap.trend}
ADX(14): ${snap.adx?.toFixed(1) ?? 'n/a'} (+DI ${snap.plusDI?.toFixed(1) ?? 'n/a'}, -DI ${snap.minusDI?.toFixed(1) ?? 'n/a'})
Volume ratio: ${snap.volumeRatio?.toFixed(2) ?? 'n/a'}
Candlestick pattern: ${snap.pattern ? `${snap.pattern.nameEn} (${snap.pattern.bias})` : 'none'}
Higher timeframe (${snap.htf?.timeframe ?? 'n/a'}): trend ${snap.htf?.trend ?? 'n/a'}, RSI ${snap.htf?.rsi?.toFixed(1) ?? 'n/a'}
Support/Resistance: ${snap.levels.map((l) => `${l.type} ${round(l.price, p)} (strength ${l.strength})`).join(', ') || 'none'}
Market regime: ${snap.regime} (BB-width percentile ${snap.bbWidthPct ?? 'n/a'})
Session: ${snap.session.nameEn} (liquidity ${snap.session.quality})
Supertrend: ${snap.supertrend ? `${snap.supertrend.direction} @ ${snap.supertrend.value}` : 'n/a'}
VWAP(50): ${snap.vwap?.toFixed(p) ?? 'n/a'}
Rule-engine lean (for reference, you may disagree): ${fallback.signal} (${fallback.confidence})
Last 20 closes: ${candles.slice(-20).map((c) => round(c.close, p)).join(', ')}

Rules:
- Return signal BUY, SELL or NEUTRAL based on YOUR assessment of the data.
- confidence: low, medium or high. Be conservative.
- reasonEn: exactly 2 short sentences citing the strongest indicators. reasonBn: the same meaning in natural Bengali (বাংলা). Keep RSI/MACD/EMA/Stop Loss in English script.
- Use ONLY numbers present in the data above; prefer no numbers. Never invent prices/targets.
- Educational, not financial advice.

Return ONLY JSON: {"signal":"BUY|SELL|NEUTRAL","confidence":"low|medium|high","reasonEn":"...","reasonBn":"..."}`;
}

/** Identical prompt and provider/model set are required before reusing votes. */
export function aiPanelCacheKey(prompt: string, providers: Array<{ id: string; model: string }>): string {
  const ids = providers.map(p => `${p.id}=${p.model}`).sort().join('\n');
  return createHash('sha256').update(prompt + '\n--providers--\n' + ids).digest('hex');
}

/** Never send demo, stale, closed or source-rejected data to the AI panel. */
export function aiPanelDataEligible(dataSource: string, verdict: string, quality: { freshness: string; marketClosed: boolean } | null): boolean {
  return dataSource === 'live' && verdict === 'OK' && !!quality && (quality.freshness === 'FRESH' || quality.freshness === 'DELAYED') && quality.marketClosed === false;
}
function aiPanelSkipped(suggestion: TradeSuggestion): { suggestion: TradeSuggestion; panel: AiPanel; engine: 'rules' } {
  return { suggestion, engine: 'rules', panel: { votes: [], consensus: 'NONE', applied: false,
    noteEn: 'AI panel skipped: live market data is not suitable for review.',
    noteBn: 'AI প্যানেল বন্ধ: যাচাইযোগ্য তাজা লাইভ ডেটা নেই।' } };
}

const aiPanelCache = new Map<string, { panel: AiPanel; at: number }>();

async function runAiPanel(asset: AnalysisAsset, tfKey: string, snap: IndicatorSnapshot, candles: Candle[], fallback: TradeSuggestion): Promise<{ suggestion: TradeSuggestion; panel: AiPanel; engine: 'gemini' | 'rules' | 'ai' }> {
  const providers = configuredAiProviders();
  const okCount = fallback.checks.filter((c) => c.ok).length;
  if (!providers.length) return { suggestion: fallback, panel: aiConsensusApply([], fallback, okCount).panel, engine: 'rules' };
  const prompt = buildIndependentAiPrompt(asset, tfKey, snap, candles, fallback);
  const key = aiPanelCacheKey(prompt, providers);
  const cached = aiPanelCache.get(key);
  if (cached && Date.now() - cached.at < AI_REVIEW_TTL_MS) {
    const valid = cached.panel.votes.filter((v) => validAiVote(v, snap, fallback));
    if (valid.length) {
      const r = aiConsensusApply(valid, fallback, okCount);
      return { suggestion: r.suggestion, panel: r.panel, engine: 'ai' };
    }
  }
  const votes: AiVote[] = [];
  await Promise.all(providers.map(async (prov) => {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('AI timeout')), 9000); });
      const text = await Promise.race([prov.call(prompt), timeout]);
      if (typeof text === 'string' && text.trim()) {
        const cleaned = text.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/```\s*$/, '').trim();
        const parsed = JSON.parse(cleaned);
        if (validAiVote(parsed, snap, fallback)) {
          votes.push({ provider: prov.id, model: prov.model, signal: parsed.signal, confidence: parsed.confidence, reasonEn: parsed.reasonEn, reasonBn: parsed.reasonBn });
        }
      }
    } catch {
      // provider failed/timeout — skip its vote
    } finally {
      if (timer) clearTimeout(timer);
    }
  }));
  const r = aiConsensusApply(votes, fallback, okCount);
  if (votes.length) {
    for (const [k, v] of aiPanelCache) if (Date.now() - v.at >= AI_REVIEW_TTL_MS) aiPanelCache.delete(k);
    if (aiPanelCache.size >= 100) aiPanelCache.delete(aiPanelCache.keys().next().value!);
    aiPanelCache.set(key, { panel: r.panel, at: Date.now() });
  }
  return { suggestion: r.suggestion, panel: r.panel, engine: votes.length ? 'ai' : 'rules' };
}

/* ------------------------------------------------------------------ */
/* Walk-forward backtest — empirical edge of the rule engine           */
/* ------------------------------------------------------------------ */

export interface BacktestSide { trades: number; wins: number; sumR: number; }
export interface BacktestResult {
  assetId: string;
  timeframe: string;
  bars: number;
  from: number;
  to: number;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  expectancyR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  bySide: { BUY: BacktestSide; SELL: BacktestSide };
  dataSource: 'live' | 'simulated';
  noteEn: string;
  noteBn: string;
}

/**
 * Replay the rule engine over historical candles with NO lookahead: each
 * snapshot uses only candles up to bar i. The entry is a limit order at the
 * zone mid — it must actually be touched (BUY dips to it / SELL rallies to it)
 * before the trade counts; the outcome is then graded SL-first, then TP1.
 * Uses an empty learning store so past feedback cannot leak into the decision.
 */
export function runBacktest(asset: AnalysisAsset, tfKey: string, candles: Candle[], dataSource: 'live' | 'simulated'): BacktestResult {
  const startIdx = 200;
  const step = 5;
  const horizon = 40;
  const empty = emptyLearning();
  let trades = 0, wins = 0, losses = 0, sumR = 0, grossWin = 0, grossLoss = 0, peak = 0, maxDD = 0;
  const bySide: { BUY: BacktestSide; SELL: BacktestSide } = { BUY: { trades: 0, wins: 0, sumR: 0 }, SELL: { trades: 0, wins: 0, sumR: 0 } };
  for (let i = startIdx; i < candles.length - horizon; i += step) {
    const win = candles.slice(0, i + 1);
    const snap = buildSnapshot(win, asset.precision, null, null);
    const sug = ruleBasedSuggestion(asset, snap, win, null, tfKey, empty, 0);
    if (sug.signal === 'NEUTRAL' || sug.stopLoss == null || sug.takeProfit1 == null || sug.entryLow == null || sug.entryHigh == null) continue;
    const entry = (sug.entryLow + sug.entryHigh) / 2;
    const rr = sug.riskReward ?? 2;
    let outcomeR: number | null = null;
    let filled = false;
    for (let j = i + 1; j <= Math.min(i + horizon, candles.length - 1); j++) {
      const c = candles[j];
      if (!filled) {
        // Limit entry at the zone mid: a BUY fills only when price dips to it,
        // a SELL only when price rallies to it. Unfilled setups are not trades.
        if (sug.signal === 'BUY' ? c.low <= entry : c.high >= entry) filled = true;
        else continue;
      }
      if (sug.signal === 'BUY') {
        if (c.low <= sug.stopLoss) { outcomeR = -1; break; }
        if (c.high >= sug.takeProfit1) { outcomeR = rr; break; }
      } else {
        if (c.high >= sug.stopLoss) { outcomeR = -1; break; }
        if (c.low <= sug.takeProfit1) { outcomeR = rr; break; }
      }
    }
    if (outcomeR == null) continue;
    trades++; sumR += outcomeR;
    const side = bySide[sug.signal];
    side.trades++; side.sumR += outcomeR;
    if (outcomeR > 0) { wins++; grossWin += outcomeR; side.wins++; } else { losses++; grossLoss += Math.abs(outcomeR); }
    peak = Math.max(peak, sumR);
    maxDD = Math.max(maxDD, peak - sumR);
  }
  const winRate = trades > 0 ? wins / trades : 0;
  const expectancyR = trades > 0 ? sumR / trades : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : null;
  const verdictEn = trades < 30 ? 'Not enough historical trades yet to judge the edge.' : expectancyR > 0.15 ? 'Positive historical edge on this asset/timeframe.' : expectancyR < -0.15 ? 'Negative historical edge — be cautious or skip this pair.' : 'Roughly break-even historically — trade small and selective.';
  const verdictBn = trades < 30 ? 'এজ বিচার করার মতো পর্যাপ্ত ঐতিহাসিক ট্রেড এখনও নেই।' : expectancyR > 0.15 ? 'এই অ্যাসেট/টাইমফ্রেমে ঐতিহাসিকভাবে ইতিবাচক এজ।' : expectancyR < -0.15 ? 'ঐতিহাসিকভাবে নেতিবাচক এজ — সতর্ক হন বা এই পেয়ার এড়ান।' : 'ঐতিহাসিকভাবে প্রায় ব্রেক-ইভন — ছোট ও বাছাই করে ট্রেড করুন।';
  return {
    assetId: asset.id, timeframe: tfKey, bars: candles.length,
    from: candles[0]?.time ?? 0, to: candles[candles.length - 1]?.time ?? 0,
    trades, wins, losses, winRate: Number(winRate.toFixed(4)), expectancyR: Number(expectancyR.toFixed(3)),
    profitFactor: profitFactor != null ? Number(profitFactor.toFixed(2)) : null, maxDrawdownR: Number(maxDD.toFixed(2)),
    bySide, dataSource, noteEn: verdictEn, noteBn: verdictBn,
  };
}

const backtestCache = new Map<string, { result: BacktestResult; at: number }>();
const BACKTEST_TTL_MS = 6 * 60 * 60_000;

/* ------------------------------------------------------------------ */
/* P0 quality gates: DEMO protection + cost model + expectancy gate    */
/* ------------------------------------------------------------------ */

export interface QualityInfo {
  demoBlocked: boolean;
  cost: { spreadPrice: number; costR: number | null; rrAfterCost: number | null };
  edge: { trades: number; expectancyR: number; gate: 'PASS' | 'CAUTION' | 'BLOCK' | 'INSUFFICIENT' } | null;
  blocked: boolean;
  reasonsEn: string[];
  reasonsBn: string[];
}

/** Broker-agnostic spread estimate in price units (dominant trading cost). */
export function estimateSpreadPrice(asset: AnalysisAsset, price: number): number {
  if (asset.category === 'crypto') return price * 0.0005; // ~0.05%
  if (asset.id === 'xau-usd') return 0.01 * 20;            // gold ~20 pips
  if (asset.id === 'xag-usd') return 0.001 * 20;           // silver ~20 pips
  if (asset.id.includes('jpy')) return 0.01 * 1.5;         // JPY pip 0.01
  return 0.0001 * 1.2;                                     // fx major ~1.2 pip
}

const EDGE_MIN_SAMPLES = 30;

/** Cached walk-forward edge per asset|tf (6h TTL) used by the expectancy gate. */
const edgeCache = new Map<string, { edge: BacktestResult; at: number }>();
function getEdge(asset: AnalysisAsset, tfKey: string, candles: Candle[], dataSource: 'live' | 'simulated'): BacktestResult {
  const key = `${asset.id}|${tfKey}`;
  const hit = edgeCache.get(key);
  if (hit && Date.now() - hit.at < BACKTEST_TTL_MS) return hit.edge;
  const edge = runBacktest(asset, tfKey, candles, dataSource);
  edgeCache.set(key, { edge, at: Date.now() });
  return edge;
}

/**
 * Final correctness overlay applied AFTER the rule engine + AI panel:
 *  - DEMO data never yields an actionable trade suggestion (educational only).
 *  - Cost-adjusted reward:risk must be >= 1.5 after spread.
 *  - A sufficiently-sampled negative historical edge blocks the trade; a weak
 *    edge only caps confidence. Levels/score otherwise stay rule-engine.
 */
export function applyQualityGates(
  sug: TradeSuggestion, asset: AnalysisAsset, dataSource: 'live' | 'simulated', edge: BacktestResult | null,
): { suggestion: TradeSuggestion; quality: QualityInfo } {
  const reasonsEn: string[] = []; const reasonsBn: string[] = [];
  let costR: number | null = null; let rrAfterCost: number | null = null;
  const actionable = sug.signal !== 'NEUTRAL' && sug.entryLow != null && sug.entryHigh != null && sug.stopLoss != null && sug.takeProfit1 != null;
  const entryMid = actionable ? (sug.entryLow! + sug.entryHigh!) / 2 : null;
  const spread = estimateSpreadPrice(asset, entryMid ?? 1);
  if (actionable && entryMid != null) {
    const riskPrice = Math.abs(entryMid - sug.stopLoss!);
    const rewardPrice = Math.abs(sug.takeProfit1! - entryMid);
    if (riskPrice > 0) {
      costR = spread / riskPrice;
      rrAfterCost = (rewardPrice - spread) / (riskPrice + spread);
    }
  }
  let edgeGate: QualityInfo['edge'] = null;
  if (edge) {
    const g = edge.trades < EDGE_MIN_SAMPLES ? 'INSUFFICIENT' : edge.expectancyR < 0 ? 'BLOCK' : edge.expectancyR < 0.15 ? 'CAUTION' : 'PASS';
    edgeGate = { trades: edge.trades, expectancyR: edge.expectancyR, gate: g };
  }
  let out = sug; let blocked = false; let demoBlocked = false;
  const forceNeutral = (en: string, bn: string) => {
    blocked = true;
    out = {
      ...out, signal: 'NEUTRAL', confidence: 'low',
      entryLow: null, entryHigh: null, stopLoss: null, takeProfit1: null, takeProfit2: null, riskReward: null, rr2: null,
      reasonEn: en, reasonBn: bn,
      plainEn: en, plainBn: bn,
      managementEn: 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
      managementBn: 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
      factors: [{ side: 'NEUTRAL', weight: 0, labelEn: en, labelBn: bn }, ...out.factors],
    };
  };
  // 1) DEMO protection — simulated data is educational only.
  if (dataSource === 'simulated' && sug.signal !== 'NEUTRAL') {
    demoBlocked = true;
    forceNeutral(
      'Demo data: live market feed unreachable, so no real trade suggestion is given. This preview is educational only.',
      'ডেমো ডেটা: লাইভ মার্কেট ফিড পাওয়া যায়নি, তাই প্রকৃত ট্রেড সাজেশন দেওয়া হচ্ছে না। এই প্রিভিউ শুধু শিক্ষামূলক।',
    );
    reasonsEn.push('Demo data — trade suggestion suppressed'); reasonsBn.push('ডেমো ডেটা — ট্রেড সাজেশন বন্ধ');
  }
  // 2) Cost gate — cost-adjusted RR must be >= 1.5.
  else if (actionable && rrAfterCost != null && rrAfterCost < 1.5) {
    forceNeutral(
      `After spread cost the reward:risk is only ${rrAfterCost.toFixed(2)} (< 1.5) — not worth the risk. Standing aside.`,
      `স্প্রেড খরচের পর রিওয়ার্ড:রিস্ক মাত্র ${rrAfterCost.toFixed(2)} (< ১.৫) — ঝুঁকির তুলনায় লাভজনক নয়। এখন ট্রেড নয়।`,
    );
    reasonsEn.push('Cost-adjusted RR < 1.5'); reasonsBn.push('কস্ট-পরবর্তী RR < ১.৫');
  }
  // 3) Expectancy gate — block negative edge, caution on weak edge.
  else if (actionable && edgeGate && edgeGate.gate === 'BLOCK') {
    forceNeutral(
      `Historical edge is negative (${edgeGate.expectancyR.toFixed(2)}R over ${edgeGate.trades} trades) — this pair/timeframe has not been profitable. Standing aside.`,
      `ঐতিহাসিক এজ নেতিবাচক (${edgeGate.trades} ট্রেডে ${edgeGate.expectancyR.toFixed(2)}R) — এই পেয়ার/টাইমফ্রেম লাভজনক ছিল না। এখন ট্রেড নয়।`,
    );
    reasonsEn.push('Negative historical edge'); reasonsBn.push('নেতিবাচক ঐতিহাসিক এজ');
  } else if (actionable && edgeGate && edgeGate.gate === 'CAUTION' && out.confidence === 'high') {
    out = { ...out, confidence: 'medium' };
    reasonsEn.push('Weak historical edge — confidence capped'); reasonsBn.push('দুর্বল ঐতিহাসিক এজ — আস্থা কমানো হলো');
  }
  const quality: QualityInfo = {
    demoBlocked,
    cost: { spreadPrice: Number(spread.toFixed(6)), costR: costR != null ? Number(costR.toFixed(3)) : null, rrAfterCost: rrAfterCost != null ? Number(rrAfterCost.toFixed(2)) : null },
    edge: edgeGate, blocked, reasonsEn, reasonsBn,
  };
  return { suggestion: out, quality };
}

/* ------------------------------------------------------------------ */
/* High-chance pair ranking — surface the best pairs on every scan     */
/* ------------------------------------------------------------------ */

export interface OpportunityItem {
  asset: { id: string; symbol: string; name: string; nameBn: string; category: string; precision: number };
  timeframe: string;
  signal: 'BUY' | 'SELL';
  confidence: TradeSuggestion['confidence'];
  chance: number;
  score: number;
  price: number;
  changePct: number;
  riskReward: number | null;
  rrAfterCost: number | null;
  edge: { trades: number; expectancyR: number; gate: string } | null;
  entryLow: number | null; entryHigh: number | null; stopLoss: number | null;
  takeProfit1: number | null; takeProfit2: number | null;
  reasonBn: string; reasonEn: string;
  dataSource: 'live' | 'simulated';
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 0–100 ranking score, not a win probability: blends setup quality, the
 * cost-adjusted reward:risk, the historical edge and confidence. Returns 0 for
 * NEUTRAL or quality-blocked suggestions so they never rank as opportunities.
 */
export function chanceScore(an: { suggestion: TradeSuggestion; quality?: QualityInfo }): number {
  const s = an.suggestion; const q = an.quality;
  if (s.signal === 'NEUTRAL' || q?.blocked) return 0;
  const scoreC = clampN(s.score, 0, 100);
  const edge = q?.edge ?? null;
  const edgeC = edge && edge.trades >= EDGE_MIN_SAMPLES ? clampN(50 + edge.expectancyR * 50, 0, 100) : 50;
  const rr = q?.cost?.rrAfterCost ?? s.riskReward ?? 2;
  const rrC = clampN((rr / 3) * 100, 0, 100);
  const confC = s.confidence === 'high' ? 100 : s.confidence === 'medium' ? 60 : 30;
  return Math.round(0.35 * scoreC + 0.30 * edgeC + 0.20 * rrC + 0.15 * confC);
}

/** Whether an analysis qualifies for the ranked-opportunity list. */
export function isHighChance(an: { suggestion: TradeSuggestion; quality?: QualityInfo }, chance: number): boolean {
  const q = an.quality;
  return an.suggestion.signal !== 'NEUTRAL'
    && !q?.blocked
    && (q?.cost?.rrAfterCost ?? an.suggestion.riskReward ?? 2) >= 1.5
    && q?.edge?.gate !== 'BLOCK'
    && chance >= 60;
}

export function toOpportunity(an: FullAnalysis, chance: number): OpportunityItem {
  const s = an.suggestion; const q = an.quality;
  return {
    asset: { id: an.asset.id, symbol: an.asset.symbol, name: an.asset.name, nameBn: an.asset.nameBn, category: an.asset.category, precision: an.asset.precision },
    timeframe: an.timeframe,
    signal: s.signal as 'BUY' | 'SELL',
    confidence: s.confidence,
    chance, score: s.score,
    price: round(an.snapshot.price, an.asset.precision),
    changePct: Number(an.snapshot.changePct.toFixed(2)),
    riskReward: s.riskReward,
    rrAfterCost: q?.cost?.rrAfterCost ?? null,
    edge: q?.edge ? { trades: q.edge.trades, expectancyR: q.edge.expectancyR, gate: q.edge.gate } : null,
    entryLow: s.entryLow, entryHigh: s.entryHigh, stopLoss: s.stopLoss, takeProfit1: s.takeProfit1, takeProfit2: s.takeProfit2,
    reasonBn: s.reasonBn, reasonEn: s.reasonEn,
    dataSource: an.dataSource,
  };
}


/* ================================================================== */
/* Spec compliance layer                                               */
/* Multi-source integrity (§2), risk management (§4), session (§5),    */
/* strategy library reporting (§7), gold module (§8) and the §9        */
/* assistant report. Deterministic + mirrored 1:1 in PHP.              */
/* ================================================================== */

export const SPEC_DISCLAIMER_BN = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
export const SPEC_DISCLAIMER_EN = 'This is not financial advice; test on a demo account first.';

/** User-configurable discipline settings (persisted client-side). */
export interface SpecSettings {
  riskPct: number;
  maxTradesPerDay: number;
  maxTradesPerWeek: number;
  goldModuleEnabled: boolean;
  strategyTz: 'broker' | 'utc';
}
export const DEFAULT_SPEC_SETTINGS: SpecSettings = { riskPct: 1, maxTradesPerDay: 3, maxTradesPerWeek: 10, goldModuleEnabled: false, strategyTz: 'broker' };

export function normalizeSpecSettings(raw: any): SpecSettings {
  const d = DEFAULT_SPEC_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d };
  const num = (v: any, lo: number, hi: number, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };
  return {
    riskPct: num(raw.riskPct, 0.1, 2, d.riskPct),
    maxTradesPerDay: Math.round(num(raw.maxTradesPerDay, 1, 20, d.maxTradesPerDay)),
    maxTradesPerWeek: Math.round(num(raw.maxTradesPerWeek, 1, 100, d.maxTradesPerWeek)),
    goldModuleEnabled: raw.goldModuleEnabled === true || raw.goldModuleEnabled === '1',
    strategyTz: raw.strategyTz === 'utc' ? 'utc' : 'broker',
  };
}

/** Compact cache-key signature for a settings object. */
export function specSettingsSig(s: SpecSettings): string {
  return `${s.riskPct}|${s.maxTradesPerDay}|${s.maxTradesPerWeek}|${s.goldModuleEnabled ? 1 : 0}|${s.strategyTz}`;
}

/* ---------------- §2 multi-source integrity ---------------- */

export type SourceVerdict = 'OK' | 'MISMATCH' | 'INCOMPLETE' | 'YAHOO_TF_BLOCK';

export interface SourceFeed {
  source: string;
  pair?: string;
  timeframe?: string;
  fetchedAt: number;
  candles: Candle[];
  spread?: number | null;
}

export interface SourceStatus {
  sources: { name: string; priority: number; fetchedAt: number; lastCandleAt: number; bars: number }[];
  chosen: string | null;
  mismatch: boolean;
  mismatchDetail: string | null;
  yahooOnlyLowTf: boolean;
  incomplete: boolean;
  incompleteDetail: string | null;
  verdict: SourceVerdict;
  messagesBn: string[];
  messagesEn: string[];
}

/** Source priority: broker/paid > TwelveData/AlphaVantage/Binance > Yahoo > demo. */
export function sourcePriority(name: string): number {
  const n = String(name || '').toLowerCase();
  if (n === 'broker' || n === 'oanda') return 0;
  if (n === 'twelvedata' || n === 'alphavantage' || n === 'binance' || n === 'tiingo') return 1;
  if (n === 'yahoo') return 2;
  if (n === 'polygon') return 3;   // ফ্রি প্ল্যানে EOD — intraday-তে Yahoo-র নিচে
  if (n === 'simulated' || n === 'live-unreachable') return 9;
  return 5;
}

const SPEC_LOW_TFS = ['5m', '15m'];
/** Relative close-price tolerance between sources (0.1%). */
const SOURCE_CLOSE_TOLERANCE = 0.001;
/** A source missing more than this fraction of the chosen source's recent bars is "missing candles". */
const SOURCE_MISSING_RATIO = 0.2;

/**
 * Cross-check one or more price feeds for the same pair/timeframe (§2).
 * Candles must already be UTC ms. Compares the chosen source's recent closes
 * against every other real source; flags large divergence or missing candles.
 * Yahoo-only feeds are barred from 5m/15m signals. Stale/gappy data is flagged.
 */
export function crossCheckSources(feeds: SourceFeed[], tfKey: string, now: number, dq?: DataQualityInfo | null): SourceStatus {
  const list = (feeds || []).filter((f) => f && Array.isArray(f.candles));
  const sources = list.map((f) => {
    const cs = sanitizeCandles(f.candles);
    return { name: String(f.source || 'unknown'), priority: sourcePriority(f.source), fetchedAt: Number(f.fetchedAt) || 0, lastCandleAt: cs.length ? cs[cs.length - 1].time : 0, bars: cs.length, _cs: cs };
  });
  const real = sources.filter((s) => s.priority < 9 && s.bars > 0);
  const messagesBn: string[] = [];
  const messagesEn: string[] = [];

  // Choose the working source. Low timeframes demand the freshest feed; higher
  // timeframes prefer the highest-priority (broker/paid) feed, then freshness.
  let chosen: typeof sources[number] | null = null;
  if (real.length) {
    const sorted = [...real].sort((a, b) => {
      if (SPEC_LOW_TFS.includes(tfKey)) {
        return (b.lastCandleAt - a.lastCandleAt) || (b.fetchedAt - a.fetchedAt) || (a.priority - b.priority);
      }
      return (a.priority - b.priority) || (b.lastCandleAt - a.lastCandleAt) || (b.fetchedAt - a.fetchedAt);
    });
    chosen = sorted[0];
  } else if (sources.length) {
    chosen = sources[0];
  }

  // Cross-compare closes on overlapping timestamps (§2.2).
  let mismatch = false;
  let mismatchDetail: string | null = null;
  if (chosen && real.length > 1) {
    const recent = chosen._cs.slice(-50);
    for (const other of real) {
      if (other === chosen) continue;
      const byTime = new Map<number, number>();
      for (const c of other._cs) byTime.set(c.time, c.close);
      let matched = 0;
      let worst = 0;
      for (const c of recent) {
        const oc = byTime.get(c.time);
        if (oc == null) continue;
        matched++;
        const denom = Math.max(Math.abs(c.close), Math.abs(oc), 1e-12);
        const rel = Math.abs(c.close - oc) / denom;
        if (rel > worst) worst = rel;
      }
      const missingRatio = recent.length ? (recent.length - matched) / recent.length : 1;
      if (worst > SOURCE_CLOSE_TOLERANCE) {
        mismatch = true;
        mismatchDetail = `সোর্সে অমিল: ${chosen.name} বনাম ${other.name} — close পার্থক্য ${(worst * 100).toFixed(2)}% (> ${(SOURCE_CLOSE_TOLERANCE * 100).toFixed(1)}%)।`;
        messagesEn.push(`Source mismatch: ${chosen.name} vs ${other.name} — close divergence ${(worst * 100).toFixed(2)}%.`);
        break;
      }
      if (missingRatio > SOURCE_MISSING_RATIO) {
        mismatch = true;
        mismatchDetail = `সোর্সে অমিল: ${other.name}-এ ${Math.round(missingRatio * 100)}% ক্যান্ডেল মিসিং (${chosen.name}-এর তুলনায়)।`;
        messagesEn.push(`Source mismatch: ${other.name} missing ${Math.round(missingRatio * 100)}% of candles vs ${chosen.name}.`);
        break;
      }
    }
  }

  // Yahoo is potentially delayed: as the ONLY real source it may not drive
  // 5m/15m signals (§2.4).
  const yahooOnlyLowTf = SPEC_LOW_TFS.includes(tfKey) && real.length > 0 && real.every((s) => s.priority === 2);
  if (yahooOnlyLowTf) {
    messagesBn.push('ইয়াহু একমাত্র সোর্স (বিলম্বিত হতে পারে) — ৫/১৫ মিনিটে সিগন্যাল দেওয়া হচ্ছে না; ১ঘ/৪ঘ/দৈনিক ব্যবহার করুন।');
    messagesEn.push('Yahoo is the only source (may be delayed) — no 5m/15m signal; use 1h/4h/1d.');
  }

  // Stale or incomplete data (§2.5).
  let incomplete = false;
  let incompleteDetail: string | null = null;
  if (dq && (dq.freshness === 'STALE' || dq.gaps > 6)) {
    incomplete = true;
    incompleteDetail = 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়';
    messagesBn.push(incompleteDetail + (dq.freshness === 'STALE' ? ` (সর্বশেষ ক্যান্ডেল ${dq.ageMinutes} মিনিট পুরনো)` : ` (${dq.gaps}টি গ্যাপ)`) + '।');
    messagesEn.push('Data incomplete — no analysis now' + (dq.freshness === 'STALE' ? ` (last candle ${dq.ageMinutes}m old)` : ` (${dq.gaps} gaps)`) + '.');
  }

  if (mismatch && mismatchDetail) messagesBn.unshift(mismatchDetail);
  if (!real.length) {
    messagesBn.push('ডেমো/সিমুলেটেড ডেটা — লাইভ ফিড নেই।');
    messagesEn.push('Demo/simulated data — no live feed.');
  } else if (chosen) {
    messagesBn.push(`ব্যবহৃত সোর্স: ${chosen.name}${real.length > 1 ? ` (${real.length}টি সোর্স মিলিয়ে যাচাই করা হয়েছে)` : ''}।`);
    messagesEn.push(`Source used: ${chosen.name}${real.length > 1 ? ` (cross-checked ${real.length} sources)` : ''}.`);
  }

  const verdict: SourceVerdict = mismatch ? 'MISMATCH' : incomplete ? 'INCOMPLETE' : yahooOnlyLowTf ? 'YAHOO_TF_BLOCK' : 'OK';
  return {
    sources: sources.map((s) => ({ name: s.name, priority: s.priority, fetchedAt: s.fetchedAt, lastCandleAt: s.lastCandleAt, bars: s.bars })),
    chosen: chosen ? chosen.name : null,
    mismatch, mismatchDetail, yahooOnlyLowTf, incomplete, incompleteDetail, verdict, messagesBn, messagesEn,
  };
}

const SPEC_NEUTRAL_MGMT_EN = 'No position. Wait for a clearer setup; re-check after the next auto-scan.';
const SPEC_NEUTRAL_MGMT_BN = 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।';

/** Force NEUTRAL when source integrity fails (§2.2/2.4/2.5). */
export function applySourceGates(sug: TradeSuggestion, status: SourceStatus): { suggestion: TradeSuggestion; blocked: boolean } {
  if (status.verdict === 'OK' || sug.signal === 'NEUTRAL') return { suggestion: sug, blocked: false };
  const reasonBn = status.messagesBn[0] || 'ডেটা যাচাই করা যায়নি — এখন ট্রেড নয়।';
  const reasonEn = status.messagesEn[0] || 'Data could not be verified — no trade now.';
  const out: TradeSuggestion = {
    ...sug,
    signal: 'NEUTRAL', confidence: 'low',
    entryLow: null, entryHigh: null, stopLoss: null, takeProfit1: null, takeProfit2: null, riskReward: null, rr2: null,
    reasonEn, reasonBn, plainEn: reasonEn, plainBn: reasonBn,
    managementEn: SPEC_NEUTRAL_MGMT_EN, managementBn: SPEC_NEUTRAL_MGMT_BN,
    factors: [{ side: 'NEUTRAL', weight: 0, labelEn: reasonEn, labelBn: reasonBn }, ...sug.factors],
  };
  return { suggestion: out, blocked: true };
}

/* ---------------- §7 strategy library reporting ---------------- */

export interface StrategyMatch {
  id: string;
  nameEn: string;
  nameBn: string;
  direction: 'BUY' | 'SELL' | 'NEUTRAL';
  status: 'MATCH' | 'PARTIAL' | 'NO';
  matched: string[];
  unmatched: string[];
}

function strat(id: string, nameEn: string, nameBn: string, direction: 'BUY' | 'SELL' | 'NEUTRAL', matched: string[], unmatched: string[]): StrategyMatch {
  const status: StrategyMatch['status'] = direction === 'NEUTRAL' ? 'NO' : unmatched.length === 0 ? 'MATCH' : matched.length > 0 ? 'PARTIAL' : 'NO';
  return { id, nameEn, nameBn, direction, status, matched, unmatched };
}

/** Evaluate each library strategy's rules against the snapshot (§7). */
export function matchStrategies(asset: AnalysisAsset, snap: IndicatorSnapshot, tfKey: string, settings: SpecSettings, brokerOffsetHours: number, now: number): StrategyMatch[] {
  const out: StrategyMatch[] = [];
  const price = snap.price;
  const atr = snap.atr ?? 0;
  const up = snap.trend === 'UP';
  const down = snap.trend === 'DOWN';
  const dir: 'BUY' | 'SELL' | 'NEUTRAL' = up ? 'BUY' : down ? 'SELL' : 'NEUTRAL';

  // (ক) Trend trading — HH/HL or LH/LL + EMA stack + ADX + RSI momentum.
  {
    const m: string[] = []; const u: string[] = [];
    if (up || down) m.push(up ? 'আপট্রেন্ড স্ট্রাকচার (HH/HL)' : 'ডাউনট্রেন্ড স্ট্রাকচার (LH/LL)'); else u.push('ট্রেন্ড স্ট্রাকচার অস্পষ্ট');
    if (snap.ema20 != null && snap.ema50 != null && ((up && snap.ema20 > snap.ema50) || (down && snap.ema20 < snap.ema50))) m.push('EMA20/50 ট্রেন্ডের দিকে'); else u.push('EMA alignment নেই');
    if (snap.adx != null && snap.adx >= 20) m.push(`ADX ${snap.adx.toFixed(0)} ≥ ২০`); else u.push('ADX < ২০ (দুর্বল ট্রেন্ড)');
    if (snap.rsi != null && ((up && snap.rsi >= 50) || (down && snap.rsi <= 50))) m.push('RSI মোমেন্টাম ট্রেন্ডের দিকে'); else u.push('RSI মোমেন্টাম বিপরীত');
    out.push(strat('trend', 'Trend trading', 'ট্রেন্ড ট্রেডিং', dir, m, u));
  }

  // (খ) Range trading — buy near support / sell near resistance in a range.
  {
    const m: string[] = []; const u: string[] = [];
    const ranging = snap.regime === 'RANGING';
    if (ranging) m.push('রেঞ্জিং মার্কেট'); else u.push('মার্কেট রেঞ্জিং নয়');
    const sup = snap.levels.filter((l) => l.type === 'SUPPORT').sort((a, b) => b.price - a.price)[0];
    const res = snap.levels.filter((l) => l.type === 'RESISTANCE').sort((a, b) => a.price - b.price)[0];
    let d: 'BUY' | 'SELL' | 'NEUTRAL' = 'NEUTRAL';
    const near = atr > 0 ? atr * 0.6 : price * 0.002;
    if (ranging && sup && Math.abs(price - sup.price) <= near) { d = 'BUY'; m.push('দাম সাপোর্টের কাছে'); }
    else if (ranging && res && Math.abs(price - res.price) <= near) { d = 'SELL'; m.push('দাম রেজিস্ট্যান্সের কাছে'); }
    else u.push('দাম সাপোর্ট/রেজিস্ট্যান্সের কাছে নয়');
    out.push(strat('range', 'Range trading', 'রেঞ্জ ট্রেডিং', d, m, u));
  }

  // (গ) Retracement — pullback entry inside a trend (EMA / fib zone).
  {
    const m: string[] = []; const u: string[] = [];
    if (up || down) m.push('ট্রেন্ড সক্রিয়'); else u.push('ট্রেন্ড নেই');
    const nearEma = snap.ema20 != null && atr > 0 && Math.abs(price - snap.ema20) <= atr * 0.8;
    if (nearEma) m.push('দাম EMA20 পুলব্যাক জোনে'); else u.push('EMA পুলব্যাক জোনে নয়');
    if (snap.fib) m.push('ফিবো লেভেল উপলব্ধ'); else u.push('ফিবো সুইং নেই');
    out.push(strat('retracement', 'Retracement', 'রিট্রেসমেন্ট', dir, m, u));
  }

  // (ঘ) Fibonacci 0.618 — pending limit at the golden retracement, target 1:1.6.
  {
    const m: string[] = []; const u: string[] = [];
    const lvl = snap.fib?.levels.find((l) => Math.abs(l.ratio - 0.618) < 1e-6);
    if (snap.fib && lvl) {
      m.push('ফিবো সুইং শনাক্ত');
      const near = atr > 0 ? atr * 0.5 : price * 0.0015;
      if (Math.abs(price - lvl.price) <= near) m.push('দাম ০.৬১৮ লেভেলের কাছে'); else u.push('দাম ০.৬১৮ থেকে দূরে');
      const d: 'BUY' | 'SELL' | 'NEUTRAL' = snap.fib.direction === 'UP' ? 'BUY' : 'SELL';
      out.push(strat('fib618', 'Fibonacci 0.618', 'ফিবোনাচ্চি ০.৬১৮', d, m, u));
    } else {
      u.push('ফিবো সুইং নেই');
      out.push(strat('fib618', 'Fibonacci 0.618', 'ফিবোনাচ্চি ০.৬১৮', 'NEUTRAL', m, u));
    }
  }

  // (ঙ) RSI divergence — momentum loss at a new price extreme.
  {
    const m: string[] = []; const u: string[] = [];
    if (snap.divergence) {
      const d: 'BUY' | 'SELL' | 'NEUTRAL' = snap.divergence.type === 'BULLISH' ? 'BUY' : 'SELL';
      m.push(snap.divergence.type === 'BULLISH' ? 'বুলিশ RSI ডাইভারজেন্স' : 'বিয়ারিশ RSI ডাইভারজেন্স');
      if (snap.rsi != null && (snap.rsi >= 70 || snap.rsi <= 30)) m.push('RSI ৭০/৩০ জোনে'); else u.push('RSI ৭০/৩০ জোনে নয়');
      out.push(strat('rsiDivergence', 'RSI divergence', 'RSI ডাইভারজেন্স', d, m, u));
    } else {
      u.push('ডাইভারজেন্স নেই');
      out.push(strat('rsiDivergence', 'RSI divergence', 'RSI ডাইভারজেন্স', 'NEUTRAL', m, u));
    }
  }

  // (চ) Overnight (Tokyo) range breakout — target 1:2, close within 1h of NY.
  {
    const m: string[] = []; const u: string[] = [];
    const tokyo = /tokyo|asian/i.test(snap.session.nameEn);
    if (tokyo) m.push('টোকিও সেশন রেঞ্জ'); else u.push('টোকিও সেশন নয়');
    if (snap.donchian?.breakout) { m.push(snap.donchian.breakout === 'UP' ? 'রেঞ্জের ওপরে ব্রেকআউট' : 'রেঞ্জের নিচে ব্রেকআউট'); }
    else u.push('ব্রেকআউট হয়নি');
    const d: 'BUY' | 'SELL' | 'NEUTRAL' = snap.donchian?.breakout === 'UP' ? 'BUY' : snap.donchian?.breakout === 'DOWN' ? 'SELL' : 'NEUTRAL';
    out.push(strat('overnightBreakout', 'Overnight range breakout', 'ওভারনাইট রেঞ্জ ব্রেকআউট', d, m, u));
  }

  // (ছ) 50-pips-a-day — EUR/USD or GBP/USD, 1h, after the 07:00 candle close.
  {
    const m: string[] = []; const u: string[] = [];
    const eligiblePair = asset.id === 'eur-usd' || asset.id === 'gbp-usd';
    const off = settings.strategyTz === 'utc' ? 0 : brokerOffsetHours;
    const brokerHour = new Date(now + off * 3600000).getUTCHours();
    if (eligiblePair) m.push('EUR/USD বা GBP/USD'); else u.push('শুধু EUR/USD বা GBP/USD-এ প্রযোজ্য');
    if (tfKey === '1h') m.push('১ ঘণ্টার চার্ট'); else u.push('১ ঘণ্টার চার্ট নয়');
    if (brokerHour >= 7) m.push(`ব্রোকার ০৭:০০ ক্যান্ডেল বন্ধ হয়েছে (এখন ${String(brokerHour).padStart(2, '0')}:০০)`); else u.push('ব্রোকার ০৭:০০ ক্যান্ডেল এখনো বন্ধ হয়নি');
    const d: 'BUY' | 'SELL' | 'NEUTRAL' = eligiblePair && tfKey === '1h' && brokerHour >= 7 ? dir : 'NEUTRAL';
    out.push(strat('pips50', '50-pips-a-day', '৫০-পিপস-এ-ডে', d, m, u));
  }

  // (জ) One-hour breakout — pending stops 2 pips beyond the prior 1h high/low.
  {
    const m: string[] = []; const u: string[] = [];
    if (snap.donchian) {
      m.push('আগের রেঞ্জের High/Low শনাক্ত');
      if (snap.donchian.breakout === 'UP') { m.push('ওপরের দিকে ব্রেক'); }
      else if (snap.donchian.breakout === 'DOWN') { m.push('নিচের দিকে ব্রেক'); }
      else u.push('এখনো ব্রেক হয়নি (পেন্ডিং অর্ডার)');
    } else u.push('রেঞ্জ ডেটা নেই');
    const d: 'BUY' | 'SELL' | 'NEUTRAL' = snap.donchian?.breakout === 'UP' ? 'BUY' : snap.donchian?.breakout === 'DOWN' ? 'SELL' : 'NEUTRAL';
    out.push(strat('oneHourBreakout', 'One-hour breakout', 'ওয়ান-আওয়ার ব্রেকআউট', d, m, u));
  }

  // (ঝ) SMC/ICT — 1h bias → 15m zone → 5m sweep/shift entry (needs fresh low TF).
  {
    const m: string[] = []; const u: string[] = [];
    const htfTrend = snap.htf?.trend;
    if (htfTrend === 'UP' || htfTrend === 'DOWN') m.push(`HTF বায়াস ${htfTrend === 'UP' ? 'ক্রেতা' : 'বিক্রেতা'} শক্তিশালী`); else u.push('HTF বায়াস অস্পষ্ট');
    if (snap.regime === 'TRENDING') m.push('স্ট্রাকচার ট্রেন্ডিং'); else u.push('স্ট্রাকচার ট্রেন্ডিং নয়');
    const lowTfFresh = SPEC_LOW_TFS.includes(tfKey) && snap.dataQuality?.freshness === 'FRESH';
    if (lowTfFresh) m.push('৫/১৫ মিনিটের তাজা ডেটা আছে'); else u.push('৫/১৫ মিনিটের যাচাইকৃত তাজা ডেটা দরকার');
    u.push('লিকুইডিটি সুইপ + BOS নিশ্চিত করতে ম্যানুয়াল যাচাই করুন');
    const d: 'BUY' | 'SELL' | 'NEUTRAL' = htfTrend === 'UP' ? 'BUY' : htfTrend === 'DOWN' ? 'SELL' : 'NEUTRAL';
    out.push(strat('smcIct', 'SMC/ICT entry model', 'SMC/ICT এন্ট্রি মডেল', d, m, u));
  }

  return out;
}

/* ---------------- §8 gold module ---------------- */

export interface GoldModuleInfo {
  enabled: boolean;
  active: boolean;
  bias4h: string | null;
  sessionHigh: number | null;
  sessionLow: number | null;
  entryWindowBn: string;
  executionBn: string;
  stopRuleBn: string;
  targetBn: string;
  skipReasonBn: string | null;
  unverifiedClaimBn: string;
}

export function goldModuleInfo(asset: AnalysisAsset, snap: IndicatorSnapshot, candles: Candle[], settings: SpecSettings, brokerOffsetHours: number, now: number): GoldModuleInfo | null {
  if (asset.id !== 'xau-usd') return null;
  const unverifiedClaimBn = 'বক্তার ৭০–৮০% সাফল্যের দাবি যাচাই করা হয়নি; এটি সত্য হিসেবে ধরে নেবেন না।';
  const base: GoldModuleInfo = {
    enabled: settings.goldModuleEnabled, active: false, bias4h: null, sessionHigh: null, sessionLow: null,
    entryWindowBn: 'নিউ ইয়র্ক শুরুতে লিকুইডিটি সুইপের অপেক্ষা (ব্রোকার সময় ০৭:০০–০৮:০০)।',
    executionBn: '৫ মিনিটের ব্রেক অফ স্ট্রাকচার অথবা ১৫ মিনিটের ক্যান্ডেল ক্লোজ।',
    stopRuleBn: 'স্টপ-লস: ১৫ মিনিট ক্যান্ডেলের Low (বাই-এর ক্ষেত্রে)।',
    targetBn: 'টার্গেট ১:২; ১:১ হলে স্টপ ব্রেক-ইভেনে।',
    skipReasonBn: null, unverifiedClaimBn,
  };
  if (!settings.goldModuleEnabled) return base;
  const off = settings.strategyTz === 'utc' ? 0 : brokerOffsetHours;
  const brokerHour = new Date(now + off * 3600000).getUTCHours();
  base.bias4h = snap.htf?.trend ?? snap.trend;
  // London-session high/low liquidity pools from the visible candles.
  const london = candles.filter((c) => { const h = new Date(c.time).getUTCHours(); return h >= 7 && h < 16; });
  if (london.length) {
    base.sessionHigh = Math.max(...london.map((c) => c.high));
    base.sessionLow = Math.min(...london.map((c) => c.low));
  }
  const inWindow = brokerHour >= 7 && brokerHour < 9;
  const trendingDay = snap.adx != null && snap.adx >= 30;
  if (trendingDay) base.skipReasonBn = 'অতিরিক্ত ট্রেন্ডিং দিন — লিকুইডিটি সুইপ নাও হতে পারে; আজ এড়ান।';
  else if (!inWindow) base.skipReasonBn = `এন্ট্রি উইন্ডোতে নেই (ব্রোকার সময় ${String(brokerHour).padStart(2, '0')}:০০; ০৭:০০–০৮:০০ দরকার)।`;
  else base.active = true;
  return base;
}

/* ---------------- §4 risk + §5 session context ---------------- */

export interface SpecRisk {
  riskPct: number;
  expectancyFormula: string;
  expectancyR: number | null;
  positionSizingBn: string;
  drawdownRecovery: { lossPct: number; recoverPct: number }[];
  maxTradesPerDay: number;
  maxTradesPerWeek: number;
  tradesToday: number;
  tradesThisWeek: number;
  lossStreak: number;
  correlatedGroup: string | null;
  warningsBn: string[];
}

const CORRELATED_GROUPS: Record<string, string> = {
  'eur-usd': 'EUR/USD ↔ GBP/USD (USD-কোরিলেটেড)',
  'gbp-usd': 'EUR/USD ↔ GBP/USD (USD-কোরিলেটেড)',
  'aud-usd': 'AUD/USD ↔ NZD/USD (কোরিলেটেড)',
  'nzd-usd': 'AUD/USD ↔ NZD/USD (কোরিলেটেড)',
  'usd-chf': 'USD/CHF ↔ USD/JPY (USD-কোরিলেটেড)',
  'usd-jpy': 'USD/JPY ↔ USD/CHF (USD-কোরিলেটেড)',
};

export function buildSpecRisk(asset: AnalysisAsset, settings: SpecSettings, edge: { expectancyR: number } | null, tradesToday: number, tradesThisWeek: number, lossStreak: number, newsActive: boolean): SpecRisk {
  const warningsBn: string[] = [];
  if (lossStreak >= 3) warningsBn.push(`টানা ${lossStreak}টি লস — সাইজ বাড়াবেন না; gambler's fallacy ও প্রতিশোধমূলক ট্রেড এড়ান।`);
  if (tradesToday >= settings.maxTradesPerDay) warningsBn.push(`আজকের ট্রেড সীমা (${settings.maxTradesPerDay}) শেষ — আর নতুন ট্রেড নয়।`);
  if (tradesThisWeek >= settings.maxTradesPerWeek) warningsBn.push(`সাপ্তাহিক ট্রেড সীমা (${settings.maxTradesPerWeek}) শেষ।`);
  const group = CORRELATED_GROUPS[asset.id] ?? null;
  if (group) warningsBn.push(`কোরিলেটেড পেয়ার (${group})-এ একসাথে অতিরিক্ত পজিশন নেবেন না।`);
  if (newsActive) warningsBn.push('বড় নিউজের আগে-পরে স্লিপেজ ও চওড়া স্প্রেড — এখন ট্রেড এড়ান।');
  if (edge && edge.expectancyR < 0) warningsBn.push('ঐতিহাসিক expectancy নেতিবাচক — এই সেটআপ লাভজনক ছিল না।');
  warningsBn.push(`প্রতি ট্রেডে সর্বোচ্চ ${settings.riskPct}% ঝুঁকি; অতিরিক্ত লিভারেজ এড়ান; স্টপ-লস কখনো সরাবেন না।`);
  return {
    riskPct: settings.riskPct,
    expectancyFormula: 'E = (P × W) − ((1 − P) × L) − C',
    expectancyR: edge ? edge.expectancyR : null,
    positionSizingBn: 'পজিশন সাইজ = ঝুঁকির পরিমাণ ÷ (স্টপ-লস পিপস × প্রতি পিপের মান) — ফিক্সড সাইজ নয়।',
    drawdownRecovery: [{ lossPct: 10, recoverPct: 11.1 }, { lossPct: 30, recoverPct: 42.9 }, { lossPct: 50, recoverPct: 100 }],
    maxTradesPerDay: settings.maxTradesPerDay,
    maxTradesPerWeek: settings.maxTradesPerWeek,
    tradesToday, tradesThisWeek, lossStreak,
    correlatedGroup: group,
    warningsBn,
  };
}

export interface SpecSession {
  nameBn: string;
  utcNoteBn: string;
  liquidity: string;
  overlap: boolean;
  newsAvoidBn: string | null;
}

export function buildSpecSession(snap: IndicatorSnapshot, newsActive: boolean, newsTitle: string | null): SpecSession {
  return {
    nameBn: snap.session.nameBn,
    utcNoteBn: 'সেশন (UTC): টোকিও ০০–০৯, লন্ডন ০৭–১৬, নিউ ইয়র্ক ১২–২১; লন্ডন↔নিউ ইয়র্ক ওভারল্যাপ ১২–১৬ UTC-তে লিকুইডিটি সর্বোচ্চ। টোকিওতে ভলিউম কম, রেঞ্জ তৈরি হয়।',
    liquidity: snap.session.quality,
    overlap: snap.session.overlap,
    newsAvoidBn: newsActive ? `বড় নিউজ${newsTitle ? ` (${newsTitle})` : ''} — আগে-পরে ট্রেড এড়ান।` : null,
  };
}

/* ---------------- §9 assistant report ---------------- */

export interface SpecReport {
  source: SourceStatus;
  marketBias: { timeframe: string; trend: string; regime: string; htfTrend: string | null; summaryBn: string };
  strategies: StrategyMatch[];
  tradePlan: {
    signal: 'BUY' | 'SELL' | 'NEUTRAL';
    entryLow: number | null; entryHigh: number | null; stopLoss: number | null;
    takeProfit1: number | null; takeProfit2: number | null;
    riskReward: number | null; rrAfterCost: number | null;
  } | null;
  risk: SpecRisk;
  session: SpecSession;
  gold: GoldModuleInfo | null;
  verdict: 'TRADE' | 'NO_TRADE';
  verdictBn: string;
  disclaimer: string;
}

export interface SpecReportInput {
  asset: AnalysisAsset;
  timeframe: string;
  suggestion: TradeSuggestion;
  snapshot: IndicatorSnapshot;
  candles: Candle[];
  quality: QualityInfo | null;
  source: SourceStatus;
  settings: SpecSettings;
  brokerOffsetHours: number;
  now: number;
  tradesToday: number;
  tradesThisWeek: number;
  lossStreak: number;
  newsActive: boolean;
  newsTitle: string | null;
}

export function buildSpecReport(inp: SpecReportInput): SpecReport {
  const { asset, timeframe, suggestion, snapshot, candles, quality, source, settings, brokerOffsetHours, now } = inp;
  const strategies = matchStrategies(asset, snapshot, timeframe, settings, brokerOffsetHours, now);
  const risk = buildSpecRisk(asset, settings, quality?.edge ?? null, inp.tradesToday, inp.tradesThisWeek, inp.lossStreak, inp.newsActive);
  const session = buildSpecSession(snapshot, inp.newsActive, inp.newsTitle);
  const gold = goldModuleInfo(asset, snapshot, candles, settings, brokerOffsetHours, now);
  const actionable = suggestion.signal !== 'NEUTRAL' && !(quality?.blocked) && source.verdict === 'OK';
  const limitHit = inp.tradesToday >= settings.maxTradesPerDay || inp.tradesThisWeek >= settings.maxTradesPerWeek;
  const verdict: 'TRADE' | 'NO_TRADE' = actionable && !limitHit ? 'TRADE' : 'NO_TRADE';
  let verdictBn: string;
  if (verdict === 'TRADE') verdictBn = 'সেটআপ অনুমোদিত — ঝুঁকির নিয়ম মেনে ছোট পজিশনে বিবেচনা করুন (লাভের নিশ্চয়তা নেই)।';
  else if (source.verdict !== 'OK') verdictBn = 'এখন ট্রেড নয় — ডেটা যাচাই হয়নি।';
  else if (limitHit) verdictBn = 'এখন ট্রেড নয় — ট্রেড সীমা শেষ।';
  else verdictBn = 'এখন ট্রেড নয় — নিয়ম পুরো মেলেনি।';
  const biasSummary = `${timeframe}-এ ট্রেন্ড ${snapshot.trend}, রেজিম ${snapshot.regime}${snapshot.htf ? `, HTF ${snapshot.htf.trend}` : ''}।`;
  return {
    source,
    marketBias: { timeframe, trend: snapshot.trend, regime: snapshot.regime, htfTrend: snapshot.htf?.trend ?? null, summaryBn: biasSummary },
    strategies,
    tradePlan: suggestion.signal === 'NEUTRAL' ? null : {
      signal: suggestion.signal, entryLow: suggestion.entryLow, entryHigh: suggestion.entryHigh, stopLoss: suggestion.stopLoss,
      takeProfit1: suggestion.takeProfit1, takeProfit2: suggestion.takeProfit2, riskReward: suggestion.riskReward, rrAfterCost: quality?.cost?.rrAfterCost ?? null,
    },
    risk, session, gold, verdict, verdictBn,
    disclaimer: SPEC_DISCLAIMER_BN,
  };
}

/** Count actionable signals in history within the current UTC day / ISO week. */
export function countTrades(history: { at: number; signal: string }[], now: number): { today: number; week: number } {
  const dayStart = Math.floor(now / 86400000) * 86400000;
  const d = new Date(now);
  const dow = (d.getUTCDay() + 6) % 7; // Monday=0
  const weekStart = dayStart - dow * 86400000;
  let today = 0; let week = 0;
  for (const h of history) {
    if (h.signal === 'NEUTRAL' || !Number.isFinite(h.at)) continue;
    if (h.at >= dayStart) today++;
    if (h.at >= weekStart) week++;
  }
  return { today, week };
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
  engine: 'gemini' | 'rules' | 'ai';
  aiPanel: AiPanel;
  quality: QualityInfo;
  /** §2 multi-source integrity report. */
  source: SourceStatus;
  /** §9 spec-compliance assistant report (data/bias/strategies/plan/risk/verdict). */
  spec: SpecReport;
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
  /** Multi-timeframe alignment matrix (5m → 1d). */
  mtf: MtfCell[];
  /** Timestamp (ms) when the current candle closes. */
  nextCandleAt: number;
  /** Fundamental pillar: news blackout + currency strength. */
  fundamental: FundamentalInfo;
  /** Sentiment pillar: crypto Fear & Greed + risk-on/off gauge. */
  sentiment: SentimentInfo;
  /** MT5 broker layer: symbol, contract spec, lot math + session state. */
  broker: { info: BrokerInfo; session: BrokerSessionState };
}

const analysisCache = new Map<string, { analysis: FullAnalysis; at: number }>();
const inflight = new Map<string, Promise<FullAnalysis>>();

const historyFile = path.resolve(__dirname, 'market-analysis-history.json');
type SignalOutcome = 'PENDING' | 'TP1' | 'TP2' | 'SL' | 'EXPIRED';
/* ------------------------------------------------------------------ */
/* Self-learning feedback loop                                         */
/* ------------------------------------------------------------------ */
/* The engine learns from every resolved signal (TP1/TP2 = win, SL = loss):
   it tracks which factor categories, pairs/timeframes, regimes and sessions
   actually worked, then conservatively re-weights future votes and caps
   confidence where recent real-world performance was poor. Learning is
   bounded (multipliers clamped to 0.6–1.4), sample-gated (>= 8 outcomes
   before a factor's weight moves) and shrunk toward 1 for small samples,
   so a handful of lucky/unlucky trades can never destabilize the engine. */

interface LearningStat { wins: number; losses: number }
interface LearningStore {
  version: 1;
  updatedAt: number;
  samples: number;
  learnedIds: string[];
  factors: Record<string, LearningStat>;
  assets: Record<string, LearningStat>;
  regimes: Record<string, LearningStat>;
  sessions: Record<string, LearningStat>;
}

const learningFile = path.resolve(__dirname, 'market-analysis-learning.json');

function emptyLearning(): LearningStore {
  return { version: 1, updatedAt: 0, samples: 0, learnedIds: [], factors: {}, assets: {}, regimes: {}, sessions: {} };
}

/** Sanitize a persisted store: every record must hold numeric wins/losses,
 *  every id must be a string — a corrupted file can never crash the engine. */
function sanitizeLearning(parsed: any): LearningStore {
  const clean = emptyLearning();
  if (!parsed || parsed.version !== 1) return clean;
  if (typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)) clean.updatedAt = parsed.updatedAt;
  if (typeof parsed.samples === 'number' && Number.isFinite(parsed.samples)) clean.samples = Math.max(0, Math.floor(parsed.samples));
  if (Array.isArray(parsed.learnedIds)) clean.learnedIds = parsed.learnedIds.filter((x: any) => typeof x === 'string').slice(0, 500);
  const rec = (src: any, dst: Record<string, LearningStat>) => {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return;
    for (const [key, st] of Object.entries<any>(src)) {
      if (st && typeof st === 'object' && Number.isFinite(st.wins) && Number.isFinite(st.losses) && st.wins >= 0 && st.losses >= 0) {
        dst[key] = { wins: Math.floor(st.wins), losses: Math.floor(st.losses) };
      }
    }
  };
  rec(parsed.factors, clean.factors);
  rec(parsed.assets, clean.assets);
  rec(parsed.regimes, clean.regimes);
  rec(parsed.sessions, clean.sessions);
  return clean;
}

let learning: LearningStore = emptyLearning();
try {
  if (fs.existsSync(learningFile)) {
    learning = sanitizeLearning(JSON.parse(fs.readFileSync(learningFile, 'utf-8')));
  }
} catch {
  learning = emptyLearning();
}

function saveLearning() {
  try {
    fs.writeFileSync(learningFile, JSON.stringify(learning), 'utf-8');
  } catch {
    // read-only filesystem — keep in-memory only
  }
}

/** Stable category key for a directional factor label (mirrored in PHP). */
function factorKey(labelEn: string, side: string): string {
  const rules: [string, string][] = [
    ['divergence', 'divergence'],
    ['EMAs are stacked', 'emaStack'],
    ['200 EMA', 'ema200'],
    ['MACD momentum', 'macd'],
    ['Bollinger Band', 'bb'],
    ['near support', 'support'],
    ['near resistance', 'resistance'],
    ['ADX', 'adx'],
    ['Volume spike', 'volume'],
    ['Candlestick pattern', 'pattern'],
    ['golden retracement', 'fib'],
    ['Stochastic', 'stoch'],
    ['Donchian', 'donchian'],
    ['pivot support', 'pivot'],
    ['pivot resistance', 'pivot'],
    ['Supertrend', 'supertrend'],
    ['VWAP', 'vwap'],
    ['Higher timeframe', 'htf'],
    ['Fear & Greed', 'fng'],
    ['Risk sentiment', 'risk'],
    ['stronger across pairs', 'strength'],
    ['RSI', 'rsi'],
  ];
  for (const [needle, cat] of rules) {
    if (labelEn.includes(needle)) return `${cat}:${side}`;
  }
  return `other:${side}`;
}

/** Conservative learned multiplier: gated at 8 samples, shrunk toward 1, clamped. */
function learnedMultiplier(store: LearningStore, key: string): number {
  const st = store.factors[key];
  if (!st) return 1;
  const n = st.wins + st.losses;
  if (n < 8) return 1;
  const winRate = st.wins / n;
  const raw = 1 + (winRate - 0.5) * (n / (n + 20));
  return Math.round(Math.max(0.6, Math.min(1.4, raw)) * 100) / 100;
}

/** Record one resolved signal into the learning store (deduped by history id).
 *  Demo/simulated signals are NEVER learned from — fabricated outcomes must
 *  not contaminate the weights used for real live-data decisions. */
function learnFromOutcome(h: HistoryEntry, store: LearningStore = learning, now: number = Date.now()): boolean {
  // Manual one-click feedback is a human-verified REAL result — always learned,
  // even if the signal itself ran on simulated data. Auto outcomes stay live-only.
  if (h.dataSource === 'simulated' && h.outcomeSource !== 'manual') return false;
  const win = h.outcome === 'TP1' || h.outcome === 'TP2';
  const loss = h.outcome === 'SL';
  if ((!win && !loss) || store.learnedIds.includes(h.id)) return false;
  const bump = (rec: Record<string, LearningStat>, key: string) => {
    if (!rec[key]) rec[key] = { wins: 0, losses: 0 };
    if (win) rec[key].wins += 1;
    else rec[key].losses += 1;
  };
  for (const key of h.factorKeys ?? []) {
    if (key.split(':')[1] === h.signal) bump(store.factors, key);
  }
  bump(store.assets, `${h.assetId}|${h.timeframe}`);
  if (h.regime) bump(store.regimes, h.regime);
  if (h.sessionQuality) bump(store.sessions, h.sessionQuality);
  store.samples += 1;
  store.updatedAt = now;
  store.learnedIds.unshift(h.id);
  store.learnedIds = store.learnedIds.slice(0, 500);
  return true;
}

/** Reverse a previously learned outcome (used when feedback changes/clears). */
function unlearnOutcome(h: HistoryEntry, store: LearningStore = learning): boolean {
  const idx = store.learnedIds.indexOf(h.id);
  if (idx === -1) return false;
  store.learnedIds.splice(idx, 1);
  const win = h.outcome === 'TP1' || h.outcome === 'TP2';
  const loss = h.outcome === 'SL';
  if (!win && !loss) return false;
  const dec = (rec: Record<string, LearningStat>, key: string) => {
    const s = rec[key];
    if (!s) return;
    if (win) s.wins = Math.max(0, s.wins - 1);
    else s.losses = Math.max(0, s.losses - 1);
  };
  for (const key of h.factorKeys ?? []) {
    if (key.split(':')[1] === h.signal) dec(store.factors, key);
  }
  dec(store.assets, `${h.assetId}|${h.timeframe}`);
  if (h.regime) dec(store.regimes, h.regime);
  if (h.sessionQuality) dec(store.sessions, h.sessionQuality);
  store.samples = Math.max(0, store.samples - 1);
  return true;
}

/**
 * One-click trade feedback: the user marks a signal WIN / LOSS (or CLEARs it).
 * The engine immediately unlearns any previous outcome for that signal and
 * learns the human-verified result — this is the strongest learning input.
 */
function applyHistoryFeedback(id: string, result: 'WIN' | 'LOSS' | 'CLEAR'): { ok: boolean; code?: string; entry?: HistoryEntry } {
  const h = history.find((x) => x.id === id);
  if (!h) return { ok: false, code: 'NOT_FOUND' };
  if (h.signal !== 'BUY' && h.signal !== 'SELL') return { ok: false, code: 'NOT_ACTIONABLE' };
  const now = Date.now();

  if (result === 'CLEAR') {
    if (h.outcomeSource !== 'manual') return { ok: true, entry: h };
    unlearnOutcome(h);
    h.outcome = h.autoOutcome ?? 'PENDING';
    h.outcomeAt = h.autoOutcomeAt;
    delete h.outcomeSource;
    delete h.autoOutcome;
    delete h.autoOutcomeAt;
    learnFromOutcome(h, learning, now); // re-learn the restored auto outcome if decided & live
    saveHistory();
    saveLearning();
    return { ok: true, entry: h };
  }

  // Idempotent: clicking the same verdict again changes nothing.
  if (h.outcomeSource === 'manual' && ((result === 'WIN' && h.outcome === 'TP1') || (result === 'LOSS' && h.outcome === 'SL'))) {
    return { ok: true, entry: h };
  }
  unlearnOutcome(h);
  if (h.outcomeSource !== 'manual') {
    h.autoOutcome = h.outcome ?? 'PENDING';
    h.autoOutcomeAt = h.outcomeAt;
  }
  h.outcome = result === 'WIN' ? 'TP1' : 'SL';
  h.outcomeAt = now;
  h.outcomeSource = 'manual';
  learnFromOutcome(h, learning, now);
  saveHistory();
  saveLearning();
  return { ok: true, entry: h };
}

/** Public summary for the UI + API (raw store included for engine parity). */
function learningSummary(store: LearningStore = learning) {
  const rows = (rec: Record<string, LearningStat>) =>
    Object.entries(rec)
      .map(([key, s]) => {
        const n = s.wins + s.losses;
        return { key, wins: s.wins, losses: s.losses, n, winRate: n > 0 ? Math.round((s.wins / n) * 100) : null };
      })
      .sort((x, y) => y.n - x.n);
  const factorRows = rows(store.factors).map((r) => ({ ...r, mult: learnedMultiplier(store, r.key) }));
  return {
    store,
    summary: {
      samples: store.samples,
      updatedAt: store.updatedAt,
      factors: factorRows,
      assets: rows(store.assets),
      regimes: rows(store.regimes),
      sessions: rows(store.sessions),
      note: 'The engine learns from every resolved LIVE-data signal (TP1/TP2 = win, SL = loss) AND from your one-click ✅/❌ feedback, which is always learned immediately as a human-verified real result. Automatic outcomes from demo/simulated signals are never learned from. Factor weights move only after 8+ outcomes, are shrunk toward neutral for small samples and clamped to 0.6–1.4×. Poor recent performance on a pair/timeframe or regime caps confidence. Educational only.',
      noteBn: 'ইঞ্জিন প্রতিটি লাইভ-ডেটা সিগন্যালের প্রকৃত ফলাফল (TP1/TP2 = জয়, SL = পরাজয়) এবং আপনার এক-ক্লিক ✅/❌ ফিডব্যাক থেকে শেখে — আপনার দেওয়া ফলাফল মানুষের যাচাই করা আসল ফলাফল হিসেবে সাথে সাথে শেখা হয়। ডেমো/সিমুলেটেড সিগন্যালের স্বয়ংক্রিয় ফলাফল থেকে কখনো শেখে না। ৮টির কম নমুনায় কোনো ফ্যাক্টরের ওজন বদলায় না; ছোট নমুনায় পরিবর্তন প্রশমিত এবং সর্বোচ্চ ০.৬–১.৪ গুণের মধ্যে সীমাবদ্ধ। কোনো পেয়ার/টাইমফ্রেম বা রেজিমে সাম্প্রতিক পারফরম্যান্স খারাপ হলে আস্থা কমানো হয়। শুধুমাত্র শিক্ষামূলক।',
    },
  };
}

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
  /** Reward:risk multiples of TP1 / TP2 at signal time (for R-based stats). */
  rr1?: number | null;
  rr2?: number | null;
  regime?: MarketRegime;
  /** Directional factor category keys at signal time (for self-learning). */
  factorKeys?: string[];
  /** Session liquidity quality at signal time (for self-learning). */
  sessionQuality?: string;
  outcome?: SignalOutcome;
  outcomeAt?: number;
  /** 'manual' = one-click user feedback (human-verified real result). */
  outcomeSource?: 'manual';
  /** Auto-tracked outcome preserved while manual feedback overrides it. */
  autoOutcome?: SignalOutcome;
  autoOutcomeAt?: number;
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
  // Signal cooldown: a live page re-emits the same signal every refresh. Keep
  // only the FIRST emission of a still-open signal within one candle (min 10
  // min) for the same asset+tf+direction, so each independent setup is logged
  // and learned exactly once instead of flooding history with duplicates.
  if (actionable) {
    const tfMs = TIMEFRAMES[a.timeframe]?.ms ?? 3_600_000;
    const cooldown = Math.max(tfMs, 10 * 60_000);
    const prev = history.find((h) => h.assetId === a.asset.id && h.timeframe === a.timeframe);
    if (prev && prev.signal === a.suggestion.signal && prev.outcome === 'PENDING' && a.at - prev.at < cooldown) {
      return;
    }
  }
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
    rr1: a.suggestion.riskReward,
    rr2: a.suggestion.rr2,
    regime: a.snapshot.regime,
    factorKeys: [...new Set(a.suggestion.factors.filter((f) => (f.side === 'BUY' || f.side === 'SELL') && f.weight > 0).map((f) => factorKey(f.labelEn, f.side)))],
    sessionQuality: a.snapshot.session.quality,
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
        // Self-learning: every decided signal teaches the engine.
        if (learnFromOutcome(h)) saveLearning();
        break;
      }
    }
  }
  if (changed) saveHistory();
}

/**
 * Realized R-multiple of a decided signal, following the management plan:
 * SL = −1R (full stop); TP1 = +0.5×rr1 (half closed at TP1, rest at break-even);
 * TP2 = +0.5×rr1 + 0.5×rr2 (half at TP1, half runs to TP2).
 */
function outcomeR(h: HistoryEntry): number | null {
  const rr1 = h.rr1 ?? h.riskReward ?? 2;
  const rr2 = h.rr2 ?? 3;
  if (h.outcome === 'SL') return -1;
  if (h.outcome === 'TP1') return 0.5 * rr1;
  if (h.outcome === 'TP2') return 0.5 * rr1 + 0.5 * rr2;
  return null;
}

/** Consecutive real losses from the most recent decided signals (newest first).
 *  Pending/expired signals are skipped; a win breaks the streak. Used by the
 *  drawdown circuit breaker to stand aside after a losing run. */
function currentLossStreak(): number {
  let n = 0;
  for (const h of history) {
    if (h.signal !== 'BUY' && h.signal !== 'SELL') continue;
    if (h.outcome === 'TP1' || h.outcome === 'TP2') break;
    if (h.outcome === 'SL') n += 1;
  }
  return n;
}

function performanceStats() {
  const actionable = history.filter((h) => h.signal === 'BUY' || h.signal === 'SELL');
  const wins = actionable.filter((h) => h.outcome === 'TP1' || h.outcome === 'TP2').length;
  const losses = actionable.filter((h) => h.outcome === 'SL').length;
  const pending = actionable.filter((h) => h.outcome === 'PENDING').length;
  const expired = actionable.filter((h) => h.outcome === 'EXPIRED').length;
  const decided = wins + losses;

  // R-based metrics over decided signals (chronological order for the curve).
  const decidedEntries = actionable
    .filter((h) => h.outcome === 'TP1' || h.outcome === 'TP2' || h.outcome === 'SL')
    .slice()
    .reverse(); // history is newest-first → oldest-first
  const rs = decidedEntries.map((h) => outcomeR(h) ?? 0);
  const grossWin = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const grossLoss = Math.abs(rs.filter((r) => r < 0).reduce((s, r) => s + r, 0));
  const expectancyR = rs.length > 0 ? rs.reduce((s, r) => s + r, 0) / rs.length : null;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null;
  const winRs = rs.filter((r) => r > 0);
  const lossRs = rs.filter((r) => r < 0);
  const avgWinR = winRs.length ? winRs.reduce((s, r) => s + r, 0) / winRs.length : null;
  const avgLossR = lossRs.length ? lossRs.reduce((s, r) => s + r, 0) / lossRs.length : null;

  // Cumulative R equity curve.
  let cum = 0;
  const equityCurve = rs.map((r) => Number((cum += r).toFixed(2)));

  // Current win/loss streak (from the most recent decided signal backwards).
  let streak: { type: 'WIN' | 'LOSS'; count: number } | null = null;
  for (let i = decidedEntries.length - 1; i >= 0; i--) {
    const isWin = decidedEntries[i].outcome === 'TP1' || decidedEntries[i].outcome === 'TP2';
    const type = isWin ? 'WIN' : 'LOSS';
    if (!streak) streak = { type, count: 1 };
    else if (streak.type === type) streak.count += 1;
    else break;
  }

  // Win rate by confidence tier.
  const byConfidence = (['high', 'medium', 'low'] as const).map((tier) => {
    const subset = actionable.filter((h) => h.confidence === tier);
    const w = subset.filter((h) => h.outcome === 'TP1' || h.outcome === 'TP2').length;
    const l = subset.filter((h) => h.outcome === 'SL').length;
    return { tier, decided: w + l, wins: w, winRate: w + l > 0 ? Math.round((w / (w + l)) * 100) : null };
  });

  // Per-pair scorecard: which symbols actually make money (decided signals only).
  const byAssetMap = new Map<string, { symbol: string; wins: number; losses: number }>();
  for (const h of actionable) {
    if (h.outcome !== 'TP1' && h.outcome !== 'TP2' && h.outcome !== 'SL') continue;
    const rec = byAssetMap.get(h.symbol) ?? { symbol: h.symbol, wins: 0, losses: 0 };
    if (h.outcome === 'SL') rec.losses += 1;
    else rec.wins += 1;
    byAssetMap.set(h.symbol, rec);
  }
  const byAsset = [...byAssetMap.values()]
    .map((r) => {
      const d = r.wins + r.losses;
      return { symbol: r.symbol, decided: d, wins: r.wins, winRate: d > 0 ? Math.round((r.wins / d) * 100) : null };
    })
    .sort((x, y) => y.decided - x.decided || (y.winRate ?? 0) - (x.winRate ?? 0));

  return {
    totalSignals: actionable.length,
    wins,
    losses,
    pending,
    expired,
    winRate: decided > 0 ? Math.round((wins / decided) * 100) : null,
    expectancyR: expectancyR != null ? Number(expectancyR.toFixed(2)) : null,
    profitFactor: profitFactor != null && Number.isFinite(profitFactor) ? Number(profitFactor.toFixed(2)) : null,
    avgWinR: avgWinR != null ? Number(avgWinR.toFixed(2)) : null,
    avgLossR: avgLossR != null ? Number(avgLossR.toFixed(2)) : null,
    streak,
    equityCurve,
    byConfidence,
    byAsset,
    note: 'R-multiples follow the management plan (SL = −1R; TP1 = half at TP1 + half break-even; TP2 = half at TP1 + half at TP2). Outcomes are tracked on the same data source the signal used (simulated data produces simulated outcomes). Educational only.',
  };
}

const MTF_TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];

/** Build the multi-timeframe alignment matrix. Crypto fetches freely (Binance,
 *  no quota); forex reads the cache only to protect the Twelve Data free tier. */
async function buildMtfMatrix(asset: AnalysisAsset, tfKey: string, currentCandles: Candle[]): Promise<MtfCell[]> {
  return Promise.all(
    MTF_TIMEFRAMES.map(async (tf): Promise<MtfCell> => {
      try {
        let candles: Candle[] | null;
        if (tf === tfKey) candles = currentCandles;
        else if (asset.category === 'crypto') candles = (await fetchCandles(asset, tf)).candles;
        else candles = cachedCandlesOnly(asset, tf);
        if (!candles || candles.length < 60) return { timeframe: tf, trend: 'MIXED', rsi: null, adx: null };
        const e20 = last(calculateEMA(candles, 20));
        const e50 = last(calculateEMA(candles, 50));
        const price = candles[candles.length - 1].close;
        let trend: 'UP' | 'DOWN' | 'MIXED' = 'MIXED';
        if (e20 != null && e50 != null) {
          if (e20 > e50 && price > e20) trend = 'UP';
          else if (e20 < e50 && price < e20) trend = 'DOWN';
        }
        return {
          timeframe: tf,
          trend,
          rsi: last(calculateRSI(candles, 14)),
          adx: last(calculateADX(candles, 14).adx),
        };
      } catch {
        return { timeframe: tf, trend: 'MIXED', rsi: null, adx: null };
      }
    })
  );
}

async function runAnalysis(asset: AnalysisAsset, tfKey: string, mode: BrokerMode, specSettings: SpecSettings = DEFAULT_SPEC_SETTINGS): Promise<FullAnalysis> {
  // Fetch candles, the higher timeframe, the economic calendar and (for crypto)
  // the Fear & Greed index in parallel. Calendar/F&G are cached hard and fail
  // gracefully so they never block or blow the Twelve Data credit budget.
  const [{ candles: allCandles, dataSource, note }, htf, events, fng] = await Promise.all([
    fetchCandles(asset, tfKey),
    readHigherTimeframe(asset, tfKey),
    getEconomicCalendar(),
    asset.category === 'crypto' ? getFearGreed() : Promise.resolve(null),
  ]);
  // Grade earlier signals of this asset/timeframe against the new candles.
  evaluateOutcomes(asset, tfKey, allCandles);
  const tfMs = TIMEFRAMES[tfKey]?.ms ?? 3_600_000;
  const dataQuality = assessDataQuality(allCandles, tfMs, asset.category, Date.now());
  const ctx = buildContext(asset, tfKey, Date.now(), events, fng, mode);
  const snapshot = buildSnapshot(allCandles, asset.precision, htf, dataQuality);
  const fallback = ruleBasedSuggestion(asset, snapshot, allCandles, ctx, tfKey, learning, currentLossStreak());
  // §2 source integrity: cross-check the focus pairs against a second feed when
  // a keyed primary (Twelve Data / Tiingo / Alpha Vantage) is available; apply
  // priority/freshness/Yahoo rules.
  const feeds: SourceFeed[] = [{ source: note || dataSource, fetchedAt: Date.now(), candles: allCandles }];
  const CROSS_CHECK_IDS = ['eur-usd', 'gbp-usd', 'usd-jpy', 'xau-usd'];
  if ((note === 'twelvedata' || note === 'tiingo' || note === 'alphavantage') && asset.category === 'forex' && CROSS_CHECK_IDS.includes(asset.id)) {
    try {
      const yc = await fetchYahooCandles(asset, tfKey);
      if (yc && yc.length) feeds.push({ source: 'yahoo', fetchedAt: Date.now(), candles: yc });
    } catch { /* best-effort cross-check; never blocks the primary feed */ }
  }
  const sourceStatus = crossCheckSources(feeds, tfKey, Date.now(), dataQuality);
  const { suggestion, engine, panel } = aiPanelDataEligible(dataSource, sourceStatus.verdict, dataQuality)
    ? await runAiPanel(asset, tfKey, snapshot, allCandles, fallback) : aiPanelSkipped(fallback);
  if (engine === 'ai') {
    suggestion.factors.unshift({
      side: 'NEUTRAL',
      weight: 0,
      labelEn: 'Free AI panel (Gemini / OpenRouter / Groq) reviewed the setup — levels & score stay from the rule engine',
      labelBn: 'ফ্রি AI প্যানেল (Gemini / OpenRouter / Groq) সেটআপ যাচাই করেছে — লেভেল ও স্কোর রুল ইঞ্জিন থেকে',
    });
  }
  // P0 quality gates: DEMO protection + cost-adjusted RR + expectancy gate.
  const edge = getEdge(asset, tfKey, allCandles, dataSource);
  const { suggestion: gated, quality } = applyQualityGates(suggestion, asset, dataSource, edge);

  const { suggestion: srcGated } = applySourceGates(gated, sourceStatus);

  // §9 spec-compliance report (risk/session/strategies/gold/verdict + disclaimer).
  const bInfo = brokerInfo(asset, tfKey, snapshot.price, { ...DEFAULT_BROKER_SETTINGS, broker: mode });
  const tradeCounts = countTrades(history, Date.now());
  const spec = buildSpecReport({
    asset, timeframe: tfKey, suggestion: srcGated, snapshot, candles: allCandles, quality,
    source: sourceStatus, settings: specSettings, brokerOffsetHours: bInfo.serverOffsetHours, now: Date.now(),
    tradesToday: tradeCounts.today, tradesThisWeek: tradeCounts.week, lossStreak: currentLossStreak(),
    newsActive: ctx.fundamental.newsBlackout.active, newsTitle: ctx.fundamental.newsBlackout.title,
  });
  const mtf = await buildMtfMatrix(asset, tfKey, allCandles);
  const nextCandleAt = allCandles[allCandles.length - 1].time + tfMs;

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
    suggestion: srcGated,
    quality,
    source: sourceStatus,
    spec,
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
    aiPanel: panel,
    mtf,
    nextCandleAt,
    fundamental: ctx.fundamental,
    sentiment: ctx.sentiment,
    broker: { info: bInfo, session: ctx.broker },
  };
  pushHistory(analysis);
  return analysis;
}

export async function getAnalysis(asset: AnalysisAsset, tfKey: string, force: boolean, mode: BrokerMode, specSettings: SpecSettings = DEFAULT_SPEC_SETTINGS): Promise<{ analysis: FullAnalysis; cached: boolean }> {
  const key = `${asset.id}|${tfKey}|${mode}|${specSettingsSig(specSettings)}`;
  const hit = analysisCache.get(key);
  const now = Date.now();
  if (hit && (!force || now - hit.at < FORCE_MIN_AGE_MS) && now - hit.at < CACHE_TTL_MS) {
    return { analysis: hit.analysis, cached: true };
  }
  const existing = inflight.get(key);
  if (existing) {
    return { analysis: await existing, cached: true };
  }
  const promise = runAnalysis(asset, tfKey, mode, specSettings)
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

export function registerMarketAnalysisRoutes(app: Express, getBlogPassword?: () => string) {
  // Admin auth (login / setup / logout / change-password / status) — public
  // endpoints, but every DATA route below requires a valid admin session.
  // The blog admin password is accepted as a login credential too.
  registerAnalysisAuthRoutes(app, getBlogPassword);

  // Local Node counterpart; production cPanel uses guarded PHP storage.
  const partnerFile = path.join(__dirname, '.tradebd-partner-node.json');
  const emptyPartner = { enabled: false, name: '', url: '', promoCode: '' };
  const loadPartner = () => { try { return { ...emptyPartner, ...JSON.parse(fs.readFileSync(partnerFile, 'utf8')) }; } catch { return { ...emptyPartner }; } };
  app.get('/api/analysis/partner', (_req, res) => {
    const partner = loadPartner();
    res.json({ status: 'success', partner: partner.enabled ? partner : emptyPartner });
  });
  app.get('/api/analysis/partner/settings', requireAnalysisAdmin, (_req, res) => res.json({ status: 'success', partner: loadPartner() }));
  app.post('/api/analysis/partner/settings', requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const input = req.body || {};
    if (typeof input.enabled !== 'boolean' || ['name', 'url', 'promoCode'].some(k => typeof input[k] !== 'string')) return res.status(400).json({ status: 'error', error: 'Invalid partner settings.' });
    const partner = { enabled: input.enabled, name: input.name.trim(), url: input.url.trim(), promoCode: input.promoCode.trim() };
    if (Buffer.byteLength(partner.name) > 120 || Buffer.byteLength(partner.url) > 2048 || Buffer.byteLength(partner.promoCode) > 100 || /[\x00-\x1f\x7f]/.test(partner.name + partner.url + partner.promoCode)) return res.status(400).json({ status: 'error', error: 'Partner fields are too long or contain control characters.' });
    if (partner.url) {
      try { const u = new URL(partner.url); if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) throw new Error(); }
      catch { return res.status(400).json({ status: 'error', error: 'Use a valid HTTPS URL without credentials.' }); }
    }
    if (partner.enabled && (!partner.name || !partner.url)) return res.status(400).json({ status: 'error', error: 'Partner name and HTTPS link are required to enable.' });
    try { fs.writeFileSync(partnerFile, JSON.stringify(partner), { mode: 0o600 }); } catch { return res.status(500).json({ status: 'error', error: 'Could not save partner settings.' }); }
    res.json({ status: 'success', partner });
  });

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
      aiEnabled: configuredAiProviders().length > 0,
      aiProviders: configuredAiProviders().map((p) => p.id),
      // Forex/metals are live out-of-the-box via keyless Yahoo Finance;
      // TWELVE_DATA_API_KEY is an optional quality upgrade, not a requirement.
      forexLiveEnabled: true,
    });
  });

  // Broker instrument spec + session + optional risk-based lot calculation.
  // Settings: broker (exness|mt5), account (exness), suffix, offset, contract, maxLot.
  app.get('/api/analysis/broker/spec', requireAnalysisAdmin, (req, res) => {
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const num = (v: unknown): number | null => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const settings: BrokerSettings = { ...DEFAULT_BROKER_SETTINGS };
    if (req.query.broker === 'mt5') settings.broker = 'mt5';
    if (req.query.account === 'cent' || req.query.account === 'pro') settings.exnessAccount = req.query.account;
    if (typeof req.query.suffix === 'string') settings.suffix = req.query.suffix.slice(0, 12);
    if (req.query.offset != null && req.query.offset !== 'auto') { const o = Number(req.query.offset); if (Number.isFinite(o) && o >= -12 && o <= 14) settings.serverOffset = o; }
    const gc = num(req.query.contract); if (gc != null) settings.goldContract = gc;
    const ml = num(req.query.maxLot); if (ml != null) settings.maxLot = ml;
    const price = num(req.query.price) ?? asset.basePrice;
    const info = brokerInfo(asset, tf, price, settings);
    const session = brokerSession(asset, Date.now(), settings);
    const balance = num(req.query.balance);
    const risk = num(req.query.risk);
    const entry = num(req.query.entry);
    const sl = num(req.query.sl);
    const lot = balance != null && risk != null && entry != null && sl != null ? brokerLotSuggestion(balance, risk, entry, sl, info) : null;
    res.json({ status: 'success', spec: { assetId: asset.id, settings, info, session, lot } });
  });

  // Walk-forward backtest: empirical win-rate / expectancy of the rule engine.
  app.get('/api/analysis/backtest', requireAnalysisAdmin, async (req, res) => {
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const bars = Math.min(1000, Math.max(260, Number(req.query.bars) || 500));
    const key = `${asset.id}|${tf}|${bars}`;
    const hit = backtestCache.get(key);
    if (hit && Date.now() - hit.at < BACKTEST_TTL_MS) {
      res.json({ status: 'success', cached: true, backtest: hit.result });
      return;
    }
    try {
      const { candles, dataSource } = await fetchCandles(asset, tf);
      const result = runBacktest(asset, tf, candles.slice(-bars), dataSource);
      backtestCache.set(key, { result, at: Date.now() });
      res.json({ status: 'success', cached: false, backtest: result });
    } catch (err) {
      console.error('Backtest failed:', err);
      res.status(500).json({ status: 'error', error: 'Backtest failed. Please try again.' });
    }
  });

  app.get('/api/analysis/analyze', requireAnalysisAdmin, async (req, res) => {
    if (!analyzeLimiter(req, res)) return;
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const force = req.query.force === '1';
    const mode: BrokerMode = req.query.broker === 'mt5' ? 'mt5' : 'exness';
    const specSettings = normalizeSpecSettings({
      riskPct: req.query.riskPct, maxTradesPerDay: req.query.maxDay, maxTradesPerWeek: req.query.maxWeek,
      goldModuleEnabled: req.query.gold, strategyTz: req.query.tz,
    });
    try {
      const { analysis, cached } = await getAnalysis(asset, tf, force, mode, specSettings);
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
      // category: watchlist (default) | crypto | forex | all
      const category = String(req.query.category || 'watchlist').toLowerCase();
      let assets: AnalysisAsset[];
      if (category === 'crypto') assets = ANALYSIS_ASSETS.filter((a) => a.category === 'crypto');
      else if (category === 'forex') assets = ANALYSIS_ASSETS.filter((a) => a.category === 'forex');
      else if (category === 'all') assets = ANALYSIS_ASSETS.slice();
      else assets = SCAN_ASSET_IDS.map((id) => ANALYSIS_ASSETS.find((a) => a.id === id)!).filter(Boolean);
      // Batch-fetch forex symbols in one request (credit-budget aware) so the
      // per-asset analysis below hits the cache instead of N separate calls.
      await prewarmForexCache(assets.filter((a) => a.category === 'forex'), tf);
      const results = await Promise.all(assets.map((a) => getAnalysis(a, tf, false, DEFAULT_BROKER_SETTINGS.broker)));
      res.json({
        status: 'success',
        timeframe: tf,
        at: Date.now(),
        aiEnabled: configuredAiProviders().length > 0,
        aiProviders: configuredAiProviders().map((p) => p.id),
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

  // High-chance pairs: scan the whole universe, rank by chance, surface the best.
  const topCache = new Map<string, { payload: unknown; at: number }>();
  app.get('/api/analysis/top', requireAnalysisAdmin, async (req, res) => {
    if (!scanLimiter(req, res)) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 5));
    const key = `${tf}|${limit}`;
    const hit = topCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) { res.json(hit.payload); return; }
    try {
      const assets = ANALYSIS_ASSETS.slice();
      await prewarmForexCache(assets.filter((a) => a.category === 'forex'), tf);
      const results = await Promise.all(assets.map((a) => getAnalysis(a, tf, false, DEFAULT_BROKER_SETTINGS.broker)));
      const ranked = results
        .map(({ analysis }) => ({ analysis, chance: chanceScore(analysis) }))
        .filter((x) => isHighChance(x.analysis, x.chance))
        .sort((a, b) => b.chance - a.chance || b.analysis.suggestion.score - a.analysis.suggestion.score)
        .slice(0, limit)
        .map((x) => toOpportunity(x.analysis, x.chance));
      const payload = { status: 'success', timeframe: tf, at: Date.now(), scanned: assets.length, opportunities: ranked };
      topCache.set(key, { payload, at: Date.now() });
      res.json(payload);
    } catch (err) {
      console.error('Top opportunities failed:', err);
      res.status(500).json({ status: 'error', error: 'Could not rank opportunities. Please try again.' });
    }
  });

  app.get('/api/analysis/history', requireAnalysisAdmin, (_req, res) => {
    res.json({ status: 'success', history, performance: performanceStats() });
  });

  // Signal scorecard: how earlier BUY/SELL signals actually played out.
  app.get('/api/analysis/performance', requireAnalysisAdmin, (_req, res) => {
    res.json({ status: 'success', performance: performanceStats() });
  });

  // Self-learning state: what the engine has learned from resolved signals.
  app.get('/api/analysis/learning', requireAnalysisAdmin, (_req, res) => {
    res.json({ status: 'success', learning: learningSummary() });
  });

  // Reset the learned state (keeps history; the engine starts learning fresh).
  app.post('/api/analysis/learning/reset', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    learning = emptyLearning();
    saveLearning();
    res.json({ status: 'success', message: 'Learning state reset. The engine will learn again from new outcomes.' });
  });

  // Clear history (admin, CSRF-protected POST).
  app.post('/api/analysis/history/clear', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    history = [];
    saveHistory();
    res.json({ status: 'success', message: 'Analysis history cleared.' });
  });

  // One-click trade feedback: mark a signal WIN/LOSS (or CLEAR) — the engine
  // learns the human-verified result immediately.
  app.post('/api/analysis/history/feedback', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    const { id, result } = (req.body ?? {}) as { id?: unknown; result?: unknown };
    if (typeof id !== 'string' || !id || (result !== 'WIN' && result !== 'LOSS' && result !== 'CLEAR')) {
      res.status(400).json({ status: 'error', code: 'BAD_REQUEST', error: 'Provide a signal id and result WIN, LOSS or CLEAR.' });
      return;
    }
    const r = applyHistoryFeedback(id, result);
    if (!r.ok) {
      const status = r.code === 'NOT_FOUND' ? 404 : 400;
      res.status(status).json({
        status: 'error',
        code: r.code,
        error: r.code === 'NOT_FOUND' ? 'Signal not found in history.' : 'Only BUY/SELL signals can receive feedback.',
      });
      return;
    }
    res.json({ status: 'success', entry: r.entry, learning: learningSummary() });
  });
}

/* ------------------------------------------------------------------ */
/*  Unified-agent helpers (ধাপ ৬+): পেয়ার সিম্বল → asset, TF বৈধতা       */
/* ------------------------------------------------------------------ */

/** "EUR/USD" / "eur-usd" / "XAU/USD" → AnalysisAsset (না পেলে null)। */
export function findAssetBySymbol(symbol: string): AnalysisAsset | null {
  const raw = String(symbol || '').trim();
  if (!raw) return null;
  const id = raw.toLowerCase().replace(/\//g, '-').replace(/\s+/g, '');
  const byId = ANALYSIS_ASSETS.find(a => a.id === id);
  if (byId) return byId;
  const norm = raw.toUpperCase().replace(/\s+/g, '');
  return ANALYSIS_ASSETS.find(a => a.symbol.toUpperCase() === norm) || null;
}

/** টাইমফ্রেম বৈধ কি না (5m/15m/1h/4h/1d)। */
export function isValidAnalysisTf(tf: string): boolean {
  return !!TIMEFRAMES[String(tf || '').toLowerCase()];
}

/** ফরেক্স+মেটাল asset তালিকা (ক্রিপ্টো বাদ) — এজেন্ট স্ক্যানের জন্য। */
export function forexAssets(): AnalysisAsset[] {
  return ANALYSIS_ASSETS.filter(a => a.category === 'forex');
}

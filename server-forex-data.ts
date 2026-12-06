/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট মার্কেট ডেটা (ধাপ ৫)
 * ============================================================================
 *  এই ফাইলটি বটের জন্য আসল মার্কেট ডেটা আনে। নতুনদের জন্য সহজ রাখা হয়েছে।
 *
 *  মূল নিয়ম (ব্যবহারকারীর নির্দেশ):
 *   - শুধু আসল ডেটা: Yahoo (key ছাড়া), TwelveData (key), AlphaVantage (key)।
 *   - কোনো ডেমো / সিমুলেটেড / বানানো দাম নেই। কোনো সোর্স থেকে ডেটা না এলে
 *     স্পষ্ট বলি "ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়" — কখনো সংখ্যা বানাই না।
 *   - সোর্স ও পেয়ার তালিকা নলেজ থেকে পড়া হয় (কোড সম্পাদনা ছাড়াই বাড়ানো যায়)।
 *   - একাধিক সোর্স মিলিয়ে যাচাই (cross-check): অমিল/পুরনো হলে বিশ্লেষণ বন্ধ।
 *   - ডেটা ১–৫ মিনিট ক্যাশ করা হয় (বারবার API কল বাঁচে)।
 *   - সোর্স অগ্রাধিকার: broker/paid > TwelveData/AlphaVantage > Yahoo।
 *   - শুধু Yahoo হলে ৫/১৫ মিনিটে সিগন্যাল নেই (বিলম্বিত হতে পারে)।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';
import { loadKnowledge } from './server-forex-bot';
import { fetchTransport, loadKeyStore, saveKeyStore, type Transport } from './server-ai-providers';
export type { Transport } from './server-ai-providers';

/* ------------------------------------------------------------------ */
/*  টাইপ                                                                */
/* ------------------------------------------------------------------ */

export interface BotCandle { time: number; open: number; high: number; low: number; close: number; volume: number; }

export interface BotPair {
  symbol: string;          // যেমন "EUR/USD"
  yahoo?: string;          // Yahoo সিম্বল, যেমন "EURUSD=X"
  twelvedata?: string;     // TwelveData সিম্বল, যেমন "EUR/USD"
  alphavantage?: string;   // AlphaVantage "EUR/USD" (from/to আলাদা করা হয়)
  pip: number;             // ১ পিপের মান (বেশিরভাগ পেয়ারে 0.0001, JPY-তে 0.01)
  digits: number;          // দশমিক ঘর
}

export interface BotDataConfig {
  sources: string[];       // সক্রিয় সোর্স (অগ্রাধিকার ক্রমে)
  cacheMinutes: number;    // ১–৫ মিনিট
  crossCheck: boolean;     // একাধিক সোর্স মিলাবে কি না
  pairs: BotPair[];        // পেয়ার তালিকা
}

export interface BotFeed { source: string; pair: string; tf: string; fetchedAt: number; candles: BotCandle[]; }

export interface BotDataQuality {
  freshness: 'FRESH' | 'DELAYED' | 'STALE';
  lastCandleAt: number;
  ageMinutes: number;
  gaps: number;
  marketClosed: boolean;
}

export type BotVerdict = 'OK' | 'MISMATCH' | 'INCOMPLETE' | 'YAHOO_TF_BLOCK' | 'NO_DATA';

export interface BotSourceStatus {
  sources: { name: string; priority: number; fetchedAt: number; lastCandleAt: number; bars: number }[];
  chosen: string | null;
  mismatch: boolean;
  mismatchDetail: string | null;
  yahooOnlyLowTf: boolean;
  incomplete: boolean;
  incompleteDetail: string | null;
  verdict: BotVerdict;
  messagesBn: string[];
  messagesEn: string[];
}

export interface BotMarketContext {
  pair: string;
  tf: string;
  ok: boolean;                 // বিশ্লেষণ করা যাবে কি না
  verdict: BotVerdict;
  status: BotSourceStatus;
  quality: BotDataQuality | null;
  chosen: string | null;       // ব্যবহৃত সোর্স
  candles: BotCandle[];        // নির্বাচিত সোর্সের আসল ক্যান্ডেল
  summaryBn: string;           // AI-কে পাঠানোর জন্য সংক্ষিপ্ত আসল-সংখ্যা সারাংশ
  fetchedAt: number;
  cached: boolean;
}

/** Research mode never calls a model without an accepted real-data context. */
export function researchEvidence(ctx: BotMarketContext | null) {
  if (!ctx || !ctx.ok || ctx.verdict !== 'OK' || !ctx.chosen || !ctx.quality || !Array.isArray(ctx.candles) || !ctx.candles.length) return null;
  const last = ctx.candles[ctx.candles.length - 1];
  if (!last || !Number.isFinite(last.time) || last.time <= 0 || !Number.isFinite(ctx.fetchedAt) || ctx.fetchedAt <= 0 || ctx.fetchedAt > 8640000000000000 || last.time > ctx.fetchedAt + 60000) return null;
  return { pair: ctx.pair, tf: ctx.tf, source: ctx.chosen, sourceCount: ctx.status.sources.filter(s => s.bars > 0).length,
    lastCandleAt: last.time, fetchedAt: ctx.fetchedAt, bars: ctx.candles.length,
    freshness: ctx.quality.freshness, marketClosed: ctx.quality.marketClosed, cached: ctx.cached };
}

/* ------------------------------------------------------------------ */
/*  ধ্রুবক                                                              */
/* ------------------------------------------------------------------ */

const MIN_BARS = 60;                 // কমপক্ষে এতটি ক্যান্ডেল না হলে ডেটা গ্রহণযোগ্য নয়
const TARGET_BARS = 300;
const LOW_TFS = ['5m', '15m'];
const CLOSE_TOLERANCE = 0.001;       // সোর্সে close পার্থক্য ০.১% এর বেশি হলে অমিল
const MISSING_RATIO = 0.2;           // ২০% এর বেশি ক্যান্ডেল মিসিং হলে অমিল
const MARKET_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// টাইমফ্রেম ম্যাপ: প্রতিটি সোর্সের নিজস্ব interval/range।
export const BOT_TF: Record<string, { ms: number; yahoo: { interval: string; range: string; aggregate?: boolean }; td: string; av: string | null; avFn: string; avAggregate?: boolean }> = {
  '5m': { ms: 5 * 60_000, yahoo: { interval: '5m', range: '5d' }, td: '5min', av: '5min', avFn: 'FX_INTRADAY' },
  '15m': { ms: 15 * 60_000, yahoo: { interval: '15m', range: '1mo' }, td: '15min', av: '15min', avFn: 'FX_INTRADAY' },
  '1h': { ms: 60 * 60_000, yahoo: { interval: '60m', range: '1mo' }, td: '1h', av: '60min', avFn: 'FX_INTRADAY' },
  '4h': { ms: 4 * 60 * 60_000, yahoo: { interval: '60m', range: '3mo', aggregate: true }, td: '4h', av: '60min', avFn: 'FX_INTRADAY', avAggregate: true },
  '1d': { ms: 24 * 60 * 60_000, yahoo: { interval: '1d', range: '2y' }, td: '1day', av: null, avFn: 'FX_DAILY' },
};

// বিল্ট-ইন পেয়ার তালিকা (নলেজ না থাকলেও কাজ করে)। নলেজের 'pairs' এন্ট্রি দিয়ে বাড়ানো/বদলানো যায়।
export const DEFAULT_PAIRS: BotPair[] = [
  { symbol: 'EUR/USD', yahoo: 'EURUSD=X', twelvedata: 'EUR/USD', alphavantage: 'EUR/USD', pip: 0.0001, digits: 5 },
  { symbol: 'GBP/USD', yahoo: 'GBPUSD=X', twelvedata: 'GBP/USD', alphavantage: 'GBP/USD', pip: 0.0001, digits: 5 },
  { symbol: 'USD/JPY', yahoo: 'USDJPY=X', twelvedata: 'USD/JPY', alphavantage: 'USD/JPY', pip: 0.01, digits: 3 },
  { symbol: 'USD/CHF', yahoo: 'USDCHF=X', twelvedata: 'USD/CHF', alphavantage: 'USD/CHF', pip: 0.0001, digits: 5 },
  { symbol: 'AUD/USD', yahoo: 'AUDUSD=X', twelvedata: 'AUD/USD', alphavantage: 'AUD/USD', pip: 0.0001, digits: 5 },
  { symbol: 'USD/CAD', yahoo: 'USDCAD=X', twelvedata: 'USD/CAD', alphavantage: 'USD/CAD', pip: 0.0001, digits: 5 },
  { symbol: 'NZD/USD', yahoo: 'NZDUSD=X', twelvedata: 'NZD/USD', alphavantage: 'NZD/USD', pip: 0.0001, digits: 5 },
  { symbol: 'EUR/GBP', yahoo: 'EURGBP=X', twelvedata: 'EUR/GBP', alphavantage: 'EUR/GBP', pip: 0.0001, digits: 5 },
  { symbol: 'EUR/JPY', yahoo: 'EURJPY=X', twelvedata: 'EUR/JPY', alphavantage: 'EUR/JPY', pip: 0.01, digits: 3 },
  { symbol: 'GBP/JPY', yahoo: 'GBPJPY=X', twelvedata: 'GBP/JPY', alphavantage: 'GBP/JPY', pip: 0.01, digits: 3 },
  { symbol: 'EUR/CHF', yahoo: 'EURCHF=X', twelvedata: 'EUR/CHF', alphavantage: 'EUR/CHF', pip: 0.0001, digits: 5 },
  { symbol: 'AUD/JPY', yahoo: 'AUDJPY=X', twelvedata: 'AUD/JPY', alphavantage: 'AUD/JPY', pip: 0.01, digits: 3 },
  { symbol: 'CHF/JPY', yahoo: 'CHFJPY=X', twelvedata: 'CHF/JPY', alphavantage: 'CHF/JPY', pip: 0.01, digits: 3 },
  { symbol: 'CAD/JPY', yahoo: 'CADJPY=X', twelvedata: 'CAD/JPY', alphavantage: 'CAD/JPY', pip: 0.01, digits: 3 },
  { symbol: 'NZD/JPY', yahoo: 'NZDJPY=X', twelvedata: 'NZD/JPY', alphavantage: 'NZD/JPY', pip: 0.01, digits: 3 },
  { symbol: 'EUR/AUD', yahoo: 'EURAUD=X', twelvedata: 'EUR/AUD', alphavantage: 'EUR/AUD', pip: 0.0001, digits: 5 },
  { symbol: 'EUR/CAD', yahoo: 'EURCAD=X', twelvedata: 'EUR/CAD', alphavantage: 'EUR/CAD', pip: 0.0001, digits: 5 },
  { symbol: 'GBP/AUD', yahoo: 'GBPAUD=X', twelvedata: 'GBP/AUD', alphavantage: 'GBP/AUD', pip: 0.0001, digits: 5 },
  { symbol: 'GBP/CAD', yahoo: 'GBPCAD=X', twelvedata: 'GBP/CAD', alphavantage: 'GBP/CAD', pip: 0.0001, digits: 5 },
  { symbol: 'AUD/NZD', yahoo: 'AUDNZD=X', twelvedata: 'AUD/NZD', alphavantage: 'AUD/NZD', pip: 0.0001, digits: 5 },
  { symbol: 'AUD/CAD', yahoo: 'AUDCAD=X', twelvedata: 'AUD/CAD', alphavantage: 'AUD/CAD', pip: 0.0001, digits: 5 },
  { symbol: 'XAU/USD', yahoo: 'XAUUSD=X', twelvedata: 'XAU/USD', alphavantage: 'XAU/USD', pip: 0.01, digits: 2 },
  { symbol: 'XAG/USD', yahoo: 'XAGUSD=X', twelvedata: 'XAG/USD', alphavantage: 'XAG/USD', pip: 0.001, digits: 3 },
];

/* ------------------------------------------------------------------ */
/*  কনফিগ: নলেজের 'sources' ও 'pairs' এন্ট্রি থেকে পড়া (কোড ছাড়াই বাড়ানো)  */
/* ------------------------------------------------------------------ */

export function loadDataConfig(knowledge: Array<{ type: string; body: string; enabled: boolean }>): BotDataConfig {
  const enabled = knowledge.filter(k => k.enabled);
  let sources = ['twelvedata', 'alphavantage', 'tiingo', 'polygon', 'yahoo'];
  let cacheMinutes = 3;
  let crossCheck = true;
  const pairs: BotPair[] = DEFAULT_PAIRS.map(p => ({ ...p }));

  for (const k of enabled) {
    if (k.type === 'sources' && k.body) {
      try {
        const j = JSON.parse(k.body);
        if (Array.isArray(j.sources) && j.sources.length) {
          const allowed = ['broker', 'twelvedata', 'alphavantage', 'tiingo', 'polygon', 'yahoo'];
          const list = j.sources.map((s: any) => String(s).toLowerCase()).filter((s: string) => allowed.includes(s));
          if (list.length) sources = list;
        }
        if (typeof j.cacheMinutes === 'number') cacheMinutes = Math.min(5, Math.max(1, Math.round(j.cacheMinutes)));
        if (typeof j.crossCheck === 'boolean') crossCheck = j.crossCheck;
      } catch { /* অবৈধ JSON → ডিফল্ট থাকে */ }
    }
    if (k.type === 'pairs' && k.body) {
      try {
        const j = JSON.parse(k.body);
        const list = Array.isArray(j.pairs) ? j.pairs : (Array.isArray(j) ? j : []);
        for (const raw of list) {
          const symbol = String(raw?.symbol || '').trim().toUpperCase();
          if (!symbol || !symbol.includes('/')) continue;
          const pip = Number(raw?.pip);
          const digits = Number(raw?.digits);
          const entry: BotPair = {
            symbol,
            yahoo: raw?.yahoo ? String(raw.yahoo) : undefined,
            twelvedata: raw?.twelvedata ? String(raw.twelvedata) : undefined,
            alphavantage: raw?.alphavantage ? String(raw.alphavantage) : undefined,
            pip: Number.isFinite(pip) && pip > 0 ? pip : (symbol.endsWith('JPY') ? 0.01 : 0.0001),
            digits: Number.isFinite(digits) && digits >= 0 ? Math.round(digits) : (symbol.endsWith('JPY') ? 3 : 5),
          };
          const i = pairs.findIndex(p => p.symbol === symbol);
          if (i >= 0) pairs[i] = entry; else pairs.push(entry);
        }
      } catch { /* অবৈধ JSON → ডিফল্ট থাকে */ }
    }
  }
  return { sources, cacheMinutes, crossCheck, pairs };
}

export function findPair(config: BotDataConfig, symbol: string): BotPair | null {
  const s = String(symbol || '').trim().toUpperCase();
  return config.pairs.find(p => p.symbol === s) || null;
}

/* ------------------------------------------------------------------ */
/*  ক্যান্ডেল পরিষ্কার / একত্রিকরণ                                      */
/* ------------------------------------------------------------------ */

export function sanitizeBotCandles(candles: BotCandle[]): BotCandle[] {
  const valid = (candles || []).filter(c =>
    Number.isFinite(c.time) && c.time > 0 &&
    [c.open, c.high, c.low, c.close].every(v => Number.isFinite(v) && v > 0) &&
    c.high >= c.low && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close));
  valid.sort((a, b) => a.time - b.time);
  const byTime = new Map<number, BotCandle>();
  for (const c of valid) byTime.set(c.time, c);
  return [...byTime.values()];
}

export function aggregateBot(candles: BotCandle[], tfMs: number): BotCandle[] {
  const buckets = new Map<number, BotCandle>();
  for (const c of candles) {
    const bucket = Math.floor(c.time / tfMs) * tfMs;
    const ex = buckets.get(bucket);
    if (!ex) buckets.set(bucket, { time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    else { ex.high = Math.max(ex.high, c.high); ex.low = Math.min(ex.low, c.low); ex.close = c.close; ex.volume += c.volume; }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/* ------------------------------------------------------------------ */
/*  পার্সার: প্রতিটি সোর্সের JSON → ক্যান্ডেল (শুধু আসল ডেটা)             */
/* ------------------------------------------------------------------ */

export function parseBotYahoo(json: any, targetTfMs?: number): BotCandle[] | null {
  const result = json?.chart?.result?.[0];
  const ts = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !quote) return null;
  const candles: BotCandle[] = [];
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
  let out = sanitizeBotCandles(candles);
  if (targetTfMs) out = aggregateBot(out, targetTfMs);
  out = out.slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}

export function parseBotTwelveData(json: any): BotCandle[] | null {
  const values = json?.values;
  if (!Array.isArray(values)) return null;
  const candles: BotCandle[] = [];
  for (const v of values) {
    const time = Date.parse(String(v.datetime) + 'Z');
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}

export function parseBotAlphaVantage(json: any, targetTfMs?: number): BotCandle[] | null {
  // AlphaVantage: "Time Series FX (5min)" / "(Daily)" কী-র নিচে datetime → OHLC।
  const key = Object.keys(json || {}).find(k => k.startsWith('Time Series FX'));
  if (!key) return null;
  const series = json[key];
  if (!series || typeof series !== 'object') return null;
  const candles: BotCandle[] = [];
  for (const dt of Object.keys(series)) {
    const row = series[dt];
    const time = Date.parse(String(dt).replace(' ', 'T') + 'Z');
    const open = Number(row?.['1. open']), high = Number(row?.['2. high']), low = Number(row?.['3. low']), close = Number(row?.['4. close']);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: 0 });
  }
  let out = sanitizeBotCandles(candles);
  if (targetTfMs) out = aggregateBot(out, targetTfMs);
  out = out.slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}

/* ------------------------------------------------------------------ */
/*  সোর্স অগ্রাধিকার + ফ্রেশনেস + ক্রস-চেক                              */
/* ------------------------------------------------------------------ */

export function botSourcePriority(name: string): number {
  const n = String(name || '').toLowerCase();
  if (n === 'broker' || n === 'oanda') return 0;
  if (n === 'twelvedata' || n === 'alphavantage' || n === 'tiingo') return 1;
  if (n === 'yahoo') return 2;
  if (n === 'polygon') return 3;   // ফ্রি প্ল্যানে EOD — intraday-তে Yahoo-র নিচে
  return 5;
}

export function assessBotQuality(candles: BotCandle[], tfMs: number, now: number): BotDataQuality {
  const lastTime = candles.length ? candles[candles.length - 1].time : now;
  const ageMs = Math.max(0, now - lastTime);
  const freshness: BotDataQuality['freshness'] = ageMs < 1.5 * tfMs ? 'FRESH' : ageMs < 3 * tfMs ? 'DELAYED' : 'STALE';
  const recent = candles.slice(-120);
  let gaps = 0;
  for (let i = 1; i < recent.length; i++) if (recent[i].time - recent[i - 1].time > 1.5 * tfMs) gaps++;
  const d = new Date(now);
  const day = d.getUTCDay(), hour = d.getUTCHours();
  // ফরেক্স সাপ্তাহিক বন্ধ: শনিবার, রবিবার ২১টার আগে, শুক্রবার ২২টার পরে।
  const marketClosed = day === 6 || (day === 0 && hour < 21) || (day === 5 && hour >= 22);
  return { freshness, lastCandleAt: lastTime, ageMinutes: Math.round((ageMs / 60000) * 10) / 10, gaps, marketClosed };
}

export function crossCheckBot(feeds: BotFeed[], tf: string, now: number, quality?: BotDataQuality | null): BotSourceStatus {
  const list = (feeds || []).filter(f => f && Array.isArray(f.candles));
  const sources = list.map(f => {
    const cs = sanitizeBotCandles(f.candles);
    return { name: String(f.source || 'unknown'), priority: botSourcePriority(f.source), fetchedAt: Number(f.fetchedAt) || 0, lastCandleAt: cs.length ? cs[cs.length - 1].time : 0, bars: cs.length, _cs: cs };
  });
  const real = sources.filter(s => s.bars > 0);
  const messagesBn: string[] = [];
  const messagesEn: string[] = [];

  // কোন সোর্স ব্যবহার হবে: নিম্ন টাইমফ্রেমে সবচেয়ে ফ্রেশ, উচ্চে অগ্রাধিকার আগে।
  let chosen: typeof sources[number] | null = null;
  if (real.length) {
    const sorted = [...real].sort((a, b) => {
      if (LOW_TFS.includes(tf)) return (b.lastCandleAt - a.lastCandleAt) || (b.fetchedAt - a.fetchedAt) || (a.priority - b.priority);
      return (a.priority - b.priority) || (b.lastCandleAt - a.lastCandleAt) || (b.fetchedAt - a.fetchedAt);
    });
    chosen = sorted[0];
  }

  // একাধিক সোর্সের close মিলিয়ে দেখা (§৫ cross-check)।
  let mismatch = false;
  let mismatchDetail: string | null = null;
  if (chosen && real.length > 1) {
    const recent = chosen._cs.slice(-50);
    for (const other of real) {
      if (other === chosen) continue;
      const byTime = new Map<number, number>();
      for (const c of other._cs) byTime.set(c.time, c.close);
      let matched = 0, worst = 0;
      for (const c of recent) {
        const oc = byTime.get(c.time);
        if (oc == null) continue;
        matched++;
        const denom = Math.max(Math.abs(c.close), Math.abs(oc), 1e-12);
        const rel = Math.abs(c.close - oc) / denom;
        if (rel > worst) worst = rel;
      }
      const missingRatio = recent.length ? (recent.length - matched) / recent.length : 1;
      if (worst > CLOSE_TOLERANCE) {
        mismatch = true;
        mismatchDetail = `সোর্সে অমিল: ${chosen.name} বনাম ${other.name} — close পার্থক্য ${(worst * 100).toFixed(2)}% (> ${(CLOSE_TOLERANCE * 100).toFixed(1)}%)।`;
        messagesEn.push(`Source mismatch: ${chosen.name} vs ${other.name} — close divergence ${(worst * 100).toFixed(2)}%.`);
        break;
      }
      if (missingRatio > MISSING_RATIO) {
        mismatch = true;
        mismatchDetail = `সোর্সে অমিল: ${other.name}-এ ${Math.round(missingRatio * 100)}% ক্যান্ডেল মিসিং (${chosen.name}-এর তুলনায়)।`;
        messagesEn.push(`Source mismatch: ${other.name} missing ${Math.round(missingRatio * 100)}% of candles vs ${chosen.name}.`);
        break;
      }
    }
  }

  // শুধু Yahoo হলে ৫/১৫ মিনিটে সিগন্যাল নেই।
  const yahooOnlyLowTf = LOW_TFS.includes(tf) && real.length > 0 && real.every(s => s.priority === 2);
  if (yahooOnlyLowTf) {
    messagesBn.push('ইয়াহু একমাত্র সোর্স (বিলম্বিত হতে পারে) — ৫/১৫ মিনিটে সিগন্যাল দেওয়া হচ্ছে না; ১ঘ/ঘ/দৈনিক ব্যবহার করুন।');
    messagesEn.push('Yahoo is the only source (may be delayed) — no 5m/15m signal; use 1h/4h/1d.');
  }

  // পুরনো/অসম্পূর্ণ ডেটা।
  let incomplete = false;
  let incompleteDetail: string | null = null;
  if (quality && (quality.freshness === 'STALE' || quality.gaps > 6) && !quality.marketClosed) {
    incomplete = true;
    incompleteDetail = 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়';
    messagesBn.push(incompleteDetail + (quality.freshness === 'STALE' ? ` (সর্বশেষ ক্যান্ডেল ${quality.ageMinutes} মিনিট পুরনো)` : ` (${quality.gaps}টি গ্যাপ)`) + '।');
    messagesEn.push('Data incomplete — no analysis now' + (quality.freshness === 'STALE' ? ` (last candle ${quality.ageMinutes}m old)` : ` (${quality.gaps} gaps)`) + '.');
  }

  if (mismatch && mismatchDetail) messagesBn.unshift(mismatchDetail);
  if (!real.length) {
    messagesBn.push('ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয় — কোনো সোর্স থেকে আসল ডেটা আসেনি (ডেমো ডেটা ব্যবহার করা হয় না)।');
    messagesEn.push('Data incomplete — no analysis now. No real data from any source (demo data is never used).');
  } else if (chosen) {
    messagesBn.push(`ব্যবহৃত সোর্স: ${chosen.name}${real.length > 1 ? ` (${real.length}টি সোর্স মিলিয়ে যাচাই করা হয়েছে)` : ''}।`);
    messagesEn.push(`Source used: ${chosen.name}${real.length > 1 ? ` (cross-checked ${real.length} sources)` : ''}.`);
  }

  const verdict: BotVerdict = !real.length ? 'NO_DATA' : mismatch ? 'MISMATCH' : incomplete ? 'INCOMPLETE' : yahooOnlyLowTf ? 'YAHOO_TF_BLOCK' : 'OK';
  return {
    sources: sources.map(s => ({ name: s.name, priority: s.priority, fetchedAt: s.fetchedAt, lastCandleAt: s.lastCandleAt, bars: s.bars })),
    chosen: chosen ? chosen.name : null,
    mismatch, mismatchDetail, yahooOnlyLowTf, incomplete, incompleteDetail, verdict, messagesBn, messagesEn,
  };
}

/* ------------------------------------------------------------------ */
/*  আসল ফেচ: প্রতিটি সোর্স থেকে ক্যান্ডেল (ব্যর্থ হলে null — বানাই না)    */
/* ------------------------------------------------------------------ */

/* নতুন ফ্রি প্রোভাইডার: Tiingo (১,০০০ কল/দিন) ও Polygon/Massive (৫ কল/মিনিট)।
   শুধু key দিলেই চলে; সিম্বল pair.symbol থেকে তৈরি হয়।
   Polygon ফ্রি প্ল্যান শুধু EOD — তাই কেবল দৈনিক (1d) বার অনুমোদিত; intraday-তে
   কল হয় না (কোটা নষ্ট হয় না, cross-check-এ false MISMATCH হয় না)। */
export const TIINGO_FREQ: Record<string, string> = { '5m': '5min', '15m': '15min', '1h': '1hour', '4h': '4hour', '1d': '1day' };
export const POLYGON_TF: Record<string, { mult: number; span: string }> = {
  '1d': { mult: 1, span: 'day' },
};
export const tiingoTicker = (pair: BotPair): string => pair.symbol.replace(/\//g, '').toLowerCase();
export const polygonTicker = (pair: BotPair): string => 'C:' + pair.symbol.replace(/\//g, '').toUpperCase();

/** সিম্বলের পিপ-সাইজ — আগে DEFAULT_PAIRS থেকে, না মিললে হিউরিস্টিক (JPY/মেটাল)। */
export function pipSizeOf(symbol: string): number {
  const hit = DEFAULT_PAIRS.find(p => p.symbol === symbol);
  if (hit) return hit.pip;
  const s = String(symbol || '').toUpperCase();
  if (s.endsWith('JPY')) return 0.01;
  if (s.startsWith('XAU')) return 0.01;
  if (s.startsWith('XAG')) return 0.001;
  return 0.0001;
}

// Tiingo fx prices: [{date, open, high, low, close}] (আরোহী ক্রমে)।
export function parseBotTiingo(json: any): BotCandle[] | null {
  if (!Array.isArray(json)) return null;
  const candles: BotCandle[] = [];
  for (const v of json) {
    const time = Date.parse(String(v.date));
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}

// Polygon/Massive aggregates: {results:[{t,o,h,l,c,v}]} — t মিলিসেকেন্ডে।
export function parseBotPolygon(json: any): BotCandle[] | null {
  const rows = json?.results;
  if (!Array.isArray(rows)) return null;
  const candles: BotCandle[] = [];
  for (const v of rows) {
    const time = Number(v.t), open = Number(v.o), high = Number(v.h), low = Number(v.l), close = Number(v.c);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.v) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}

export async function fetchBotFeed(source: string, pair: BotPair, tf: string, key: string, transport: Transport, now: number): Promise<BotFeed | null> {
  const map = BOT_TF[tf];
  if (!map) return null;
  const src = source.toLowerCase();
  try {
    if (src === 'yahoo') {
      if (!pair.yahoo) return null;
      const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
      for (const host of hosts) {
        const url = `${host}/v8/finance/chart/${encodeURIComponent(pair.yahoo)}?interval=${map.yahoo.interval}&range=${map.yahoo.range}&includePrePost=false`;
        const r = await transport(url, { method: 'GET', headers: { 'User-Agent': MARKET_UA, Accept: 'application/json' }, timeoutMs: 8000 });
        if (r.ok) {
          const parsed = parseBotYahoo(r.json, map.yahoo.aggregate ? map.ms : undefined);
          if (parsed) return { source: 'yahoo', pair: pair.symbol, tf, fetchedAt: now, candles: parsed };
        }
      }
      return null;
    }
    if (src === 'twelvedata') {
      if (!pair.twelvedata || !key) return null;
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair.twelvedata)}&interval=${map.td}&outputsize=${TARGET_BARS}&apikey=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: 'GET', timeoutMs: 10000 });
      if (!r.ok) return null;
      const parsed = parseBotTwelveData(r.json);
      return parsed ? { source: 'twelvedata', pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === 'alphavantage') {
      if (!pair.alphavantage || !key) return null;
      const [from, to] = pair.alphavantage.split('/');
      if (!from || !to) return null;
      let url = `https://www.alphavantage.co/query?function=${map.avFn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
      if (map.av) url += `&interval=${map.av}`;
      const r = await transport(url, { method: 'GET', timeoutMs: 12000 });
      if (!r.ok) return null;
      const parsed = parseBotAlphaVantage(r.json, map.avAggregate ? map.ms : undefined);
      return parsed ? { source: 'alphavantage', pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === 'tiingo') {
      if (!key || !TIINGO_FREQ[tf]) return null;
      const start = new Date(now - TARGET_BARS * map.ms * 2).toISOString().slice(0, 10);
      const url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker(pair)}/prices?startDate=${start}&resampleFreq=${TIINGO_FREQ[tf]}&token=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: 'GET', timeoutMs: 12000 });
      if (!r.ok) return null;
      const parsed = parseBotTiingo(r.json);
      return parsed ? { source: 'tiingo', pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === 'polygon') {
      if (!key || !POLYGON_TF[tf]) return null;
      const pt = POLYGON_TF[tf];
      const from = now - TARGET_BARS * map.ms * 2;
      const url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker(pair)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: 'GET', timeoutMs: 12000 });
      if (!r.ok) return null;
      const parsed = parseBotPolygon(r.json);
      return parsed ? { source: 'polygon', pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
  } catch { /* নেটওয়ার্ক ত্রুটি → null (কখনো বানানো ডেটা নয়) */ }
  return null;
}

/* ------------------------------------------------------------------ */
/*  ক্যাশ + অর্কেস্ট্রেশন                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*  Key ডায়াগনস্টিক — একটি সোর্সের key আসলে কাজ করছে কি না            */
/* ------------------------------------------------------------------ */
export interface DataSourceTestResult {
  source: string; ok: boolean; keyPresent: boolean; bars: number;
  lastClose: number | null; apiMessage: string | null; detailBn: string;
}

// বিশুদ্ধ ব্যাখ্যা (নেটওয়ার্ক ছাড়া) — Node↔PHP প্যারিটি এখানে পরীক্ষা হয়।
// ok/status/json = আসল HTTP উত্তর; key ভুল/কোটা/নেটওয়ার্ক কোনটি তা আলাদা করে।
export function interpretDataSourceTest(source: string, key: string, ok: boolean, status: number, json: any): DataSourceTestResult {
  const src = String(source || '').toLowerCase();
  const keyPresent = src === 'yahoo' ? true : !!key;
  const base: DataSourceTestResult = { source: src, ok: false, keyPresent, bars: 0, lastClose: null, apiMessage: null, detailBn: '' };
  if (!['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'].includes(src)) return { ...base, detailBn: 'অজানা সোর্স।' };
  if (src !== 'yahoo' && !key) return { ...base, detailBn: 'key নেই — আগে key যুক্ত করুন।' };
  // API-এর নিজস্ব ত্রুটি বার্তা বের করি (key ভুল / কোটা শেষ ইত্যাদি)।
  let apiMessage: string | null = null;
  if (src === 'twelvedata' && json && (json.status === 'error' || json.code)) apiMessage = String(json.message || json.code || '');
  if (src === 'alphavantage' && json) apiMessage = json['Error Message'] || json['Note'] || json['Information'] || null;
  if (src === 'yahoo' && json && json.chart && json.chart.error) apiMessage = String(json.chart.error.description || json.chart.error.code || '');
  if (src === 'tiingo' && json && json.detail) apiMessage = String(json.detail);
  if (src === 'polygon' && json && (json.error || json.message) && json.status && json.status !== 'OK') apiMessage = String(json.error || json.message);
  const map = BOT_TF['1h'];
  const parsed = src === 'yahoo' ? parseBotYahoo(json, undefined)
    : src === 'twelvedata' ? parseBotTwelveData(json)
    : src === 'tiingo' ? parseBotTiingo(json)
    : src === 'polygon' ? parseBotPolygon(json)
    : parseBotAlphaVantage(json, undefined);
  if (parsed && parsed.length) {
    const last = parsed[parsed.length - 1].close;
    return { ...base, ok: true, bars: parsed.length, lastClose: last, detailBn: `কাজ করছে — ${parsed.length}টি ক্যান্ডেল, সর্বশেষ দাম ${last}।` };
  }
  if (apiMessage) return { ...base, apiMessage, detailBn: `API ত্রুটি: ${apiMessage}` };
  if (!ok) return { ...base, detailBn: `সার্ভার সাড়া দেনি (HTTP ${status}) — key ভুল বা কোটা শেষ হতে পারে।` };
  return { ...base, detailBn: 'ডেটা পাওয়া যায়নি — key ভুল/কোটা শেষ হতে পারে।' };
}

// একটি সোর্সের key দিয়ে আসল EUR/USD 1h ডেটা এনে পরীক্ষা করে (শুধু ডায়াগনস্টিক)।
export async function testDataSource(source: string, key: string, transport: Transport, now: number): Promise<DataSourceTestResult> {
  const src = String(source || '').toLowerCase();
  const pair = DEFAULT_PAIRS.find(p => p.symbol === 'EUR/USD')!;
  const map = BOT_TF['1h'];
  if (!['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'].includes(src)) return interpretDataSourceTest(src, key, false, 0, null);
  if (src !== 'yahoo' && !key) return interpretDataSourceTest(src, key, false, 0, null);
  let url = ''; let headers: Record<string, string> = {}; let timeoutMs = 10000;
  if (src === 'yahoo') {
    url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair.yahoo || '')}?interval=${map.yahoo.interval}&range=${map.yahoo.range}&includePrePost=false`;
    headers = { 'User-Agent': MARKET_UA, Accept: 'application/json' }; timeoutMs = 8000;
  } else if (src === 'twelvedata') {
    url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair.twelvedata!)}&interval=${map.td}&outputsize=${TARGET_BARS}&apikey=${encodeURIComponent(key)}`;
  } else if (src === 'tiingo') {
    const start = new Date(now - TARGET_BARS * map.ms * 2).toISOString().slice(0, 10);
    url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker(pair)}/prices?startDate=${start}&resampleFreq=${TIINGO_FREQ['1h']}&token=${encodeURIComponent(key)}`; timeoutMs = 12000;
  } else if (src === 'polygon') {
    // ফ্রি প্ল্যান EOD — দৈনিক বার দিয়ে পরীক্ষা (1h দিলে বৈধ key-ও ব্যর্থ দেখাত)।
    const pt = POLYGON_TF['1d'];
    const from = now - TARGET_BARS * 86_400_000 * 2;
    url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker(pair)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`; timeoutMs = 12000;
  } else {
    const [from, to] = (pair.alphavantage || '').split('/');
    url = `https://www.alphavantage.co/query?function=${map.avFn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
    if (map.av) url += `&interval=${map.av}`; timeoutMs = 12000;
  }
  try {
    const r = await transport(url, { method: 'GET', headers, timeoutMs });
    return interpretDataSourceTest(src, key, r.ok, r.status, r.json);
  } catch {
    return { source: src, ok: false, keyPresent: src === 'yahoo' ? true : !!key, bars: 0, lastClose: null, apiMessage: null, detailBn: 'নেটওয়ার্ক ত্রুটি — সার্ভারে পৌঁছানো যায়নি।' };
  }
}

const dataCache = new Map<string, { ctx: BotMarketContext; at: number }>();
export function clearDataCache(): void { dataCache.clear(); }

export interface MarketContextOptions {
  knowledge: Array<{ type: string; body: string; enabled: boolean }>;
  keyMap: Record<string, string>;   // twelvedata / alphavantage key
  transport: Transport;
  now?: number;
  force?: boolean;                  // ক্যাশ উপেক্ষা করে নতুন করে আনবে
}

export async function getMarketContext(pairSymbol: string, tf: string, opts: MarketContextOptions): Promise<BotMarketContext> {
  const now = opts.now ?? Date.now();
  const config = loadDataConfig(opts.knowledge);
  const pair = findPair(config, pairSymbol);
  const cacheKey = `${pairSymbol.toUpperCase()}|${tf}`;

  // ক্যাশ থেকে (TTL = cacheMinutes)।
  if (!opts.force) {
    const hit = dataCache.get(cacheKey);
    if (hit && now - hit.at < config.cacheMinutes * 60_000) {
      return { ...hit.ctx, cached: true };
    }
  }

  // অজানা পেয়ার/টাইমফ্রেম → অসম্পূর্ণ (বানাই না)।
  if (!pair || !BOT_TF[tf]) {
    const status = crossCheckBot([], tf, now, null);
    const ctx: BotMarketContext = { pair: pairSymbol, tf, ok: false, verdict: 'NO_DATA', status, quality: null, chosen: null, candles: [], summaryBn: buildSummary(pairSymbol, tf, null, status, null, []), fetchedAt: now, cached: false };
    return ctx;
  }

  // সক্রিয় সোর্স থেকে আসল ডেটা আনি (broker বাদ — বটের জন্য TD/AV/Yahoo)।
  const feeds: BotFeed[] = [];
  for (const src of config.sources) {
    if (src === 'broker') continue;
    const key = opts.keyMap[src] || '';
    const feed = await fetchBotFeed(src, pair, tf, key, opts.transport, now);
    if (feed) feeds.push(feed);
    // crossCheck বন্ধ হলে প্রথম সফল সোর্সেই থামি (কম API কল)।
    if (!config.crossCheck && feeds.length) break;
  }

  // নির্বাচিত সোর্সের ফ্রেশনেস।
  const chosenFeed = pickChosenFeed(feeds, tf);
  const quality = chosenFeed ? assessBotQuality(chosenFeed.candles, BOT_TF[tf].ms, now) : null;
  const status = crossCheckBot(feeds, tf, now, quality);
  const ok = status.verdict === 'OK';
  const candles = chosenFeed ? chosenFeed.candles : [];
  const ctx: BotMarketContext = {
    pair: pair.symbol, tf, ok, verdict: status.verdict, status, quality,
    chosen: status.chosen, candles, summaryBn: buildSummary(pair.symbol, tf, pair, status, quality, candles),
    fetchedAt: now, cached: false,
  };
  dataCache.set(cacheKey, { ctx, at: now });
  return ctx;
}

function pickChosenFeed(feeds: BotFeed[], tf: string): BotFeed | null {
  const real = feeds.filter(f => f.candles.length > 0);
  if (!real.length) return null;
  const sorted = [...real].sort((a, b) => {
    const pa = botSourcePriority(a.source), pb = botSourcePriority(b.source);
    const la = a.candles[a.candles.length - 1].time, lb = b.candles[b.candles.length - 1].time;
    if (LOW_TFS.includes(tf)) return (lb - la) || (pa - pb);
    return (pa - pb) || (lb - la);
  });
  return sorted[0];
}

/** AI-কে পাঠানোর জন্য সংক্ষিপ্ত সারাংশ — শুধু আসল সংখ্যা, অথবা প্রত্যাখ্যান বার্তা। */
/** প্রোগ্রাম-হিসাবকৃত ইন্ডিকেটর (আসল ক্যান্ডেল থেকে) — AI-কে গ্রাউন্ডেড প্রসঙ্গ দেয়।
 *  rounding = floor(x·10^d + 0.5)/10^d (PHP tb_data_bot_indicators-র সাথে হুবহু প্যারিটি)। */
export interface BotIndicators {
  ema20: number | null; ema50: number | null; ema200: number | null;
  rsi14: number | null; atrPips: number | null;
  swingHigh: number | null; swingLow: number | null;
  trend: 'UPTREND' | 'DOWNTREND' | 'RANGE';
}
const indRound = (v: number, d: number): number => { const f = Math.pow(10, d); return Math.floor(v * f + 0.5) / f; };
export function botIndicators(candles: BotCandle[], pip: number, digits: number): BotIndicators {
  const closes = candles.map(c => c.close);
  const n = closes.length;
  const ema = (period: number): number | null => {
    if (n < period) return null;
    const k = 2 / (period + 1);
    let e = 0; for (let i = 0; i < period; i++) e += closes[i]; e /= period;
    for (let i = period; i < n; i++) e = closes[i] * k + e * (1 - k);
    return indRound(e, digits);
  };
  const ema20 = ema(20), ema50 = ema(50), ema200 = ema(200);
  let rsi14: number | null = null;
  if (n >= 15) {
    let gain = 0, loss = 0;
    for (let i = 1; i <= 14; i++) { const d = closes[i] - closes[i - 1]; if (d >= 0) gain += d; else loss -= d; }
    let ag = gain / 14, al = loss / 14;
    for (let i = 15; i < n; i++) { const d = closes[i] - closes[i - 1]; ag = (ag * 13 + Math.max(d, 0)) / 14; al = (al * 13 + Math.max(-d, 0)) / 14; }
    rsi14 = indRound(al === 0 ? 100 : 100 - 100 / (1 + ag / al), 1);
  }
  let atrPips: number | null = null;
  if (n >= 15 && pip > 0) {
    const trs: number[] = [];
    for (let i = 1; i < n; i++) { const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close; trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc))); }
    let a = 0; for (let i = 0; i < 14; i++) a += trs[i]; a /= 14;
    for (let i = 14; i < trs.length; i++) a = (a * 13 + trs[i]) / 14;
    atrPips = indRound(a / pip, 1);
  }
  const recent = candles.slice(-20);
  const swingHigh = recent.length ? indRound(Math.max(...recent.map(c => c.high)), digits) : null;
  const swingLow = recent.length ? indRound(Math.min(...recent.map(c => c.low)), digits) : null;
  let trend: BotIndicators['trend'] = 'RANGE';
  const last = n ? closes[n - 1] : 0;
  if (ema20 != null && ema50 != null && ema200 != null) {
    if (ema20 > ema50 && ema50 > ema200 && last > ema20) trend = 'UPTREND';
    else if (ema20 < ema50 && ema50 < ema200 && last < ema20) trend = 'DOWNTREND';
  }
  return { ema20, ema50, ema200, rsi14, atrPips, swingHigh, swingLow, trend };
}

export function buildSummary(pair: string, tf: string, pairCfg: BotPair | null, status: BotSourceStatus, quality: BotDataQuality | null, candles: BotCandle[]): string {
  const head = `পেয়ার: ${pair} | টাইমফ্রেম: ${tf}`;
  if (status.verdict !== 'OK' || !candles.length) {
    const reason = status.messagesBn.join(' ');
    return `${head}\nডেটার অবস্থা: ${reason}\nনির্দেশ: ডেটা যাচাইযোগ্য নয় — কোনো এন্ট্রি/SL/টার্গেট সংখ্যা দেবেন না। স্পষ্ট বলুন "${status.mismatch ? 'সোর্সে অমিল' : 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়'}"।`;
  }
  const last = candles[candles.length - 1];
  const digits = pairCfg?.digits ?? 5;
  const fmt = (n: number) => n.toFixed(digits);
  const recent = candles.slice(-12);
  const lines = recent.map(c => `${new Date(c.time).toISOString().slice(0, 16).replace('T', ' ')} UTC | O:${fmt(c.open)} H:${fmt(c.high)} L:${fmt(c.low)} C:${fmt(c.close)}`);
  const q = quality ? `ফ্রেশনেস: ${quality.freshness} (সর্বশেষ ক্যান্ডেল ${quality.ageMinutes} মিনিট আগে)${quality.marketClosed ? ' [মার্কেট সাপ্তাহিক বন্ধ]' : ''}` : '';
  return [
    head,
    `ব্যবহৃত সোর্স: ${status.chosen}${status.sources.length > 1 ? ` (${status.sources.length}টি সোর্স মিলিয়ে যাচাই)` : ''}।`,
    q,
    `সর্বশেষ close: ${fmt(last.close)} | ক্যান্ডেল সংখ্যা: ${candles.length}`,
    indicatorLines(pair, pairCfg, candles, digits),
    'সাম্প্রতিক ক্যান্ডেল (আসল ডেটা, UTC):',
    ...lines,
    'নির্দেশ: উপরের আসল সংখ্যা ছাড়া অন্য কোনো দাম বানাবেন না। লট/RR/মূল্যের হিসাব প্রোগ্রাম করবে, আপনি শুধু ব্যাখ্যা দিন।',
  ].filter(Boolean).join('\n');
}

/** সামারির ইন্ডিকেটর লাইন (প্রোগ্রাম-হিসাবকৃত; AI শুধু ব্যাখ্যা দেয়)। */
function indicatorLines(pair: string, pairCfg: BotPair | null, candles: BotCandle[], digits: number): string {
  const ind = botIndicators(candles, pairCfg?.pip ?? pipSizeOf(pair), digits);
  const fmt = (n: number) => n.toFixed(digits);
  const orDash = (v: number | null, f: (n: number) => string) => v == null ? '—' : f(v);
  const one = (n: number) => n.toFixed(1);
  const trendBn = ind.trend === 'UPTREND' ? 'ঊর্ধ্বমুখী' : ind.trend === 'DOWNTREND' ? 'নিম্নমুখী' : 'রেঞ্জ/মিশ্র';
  const l1 = `ইন্ডিকেটর (প্রোগ্রাম-হিসাবকৃত): EMA20=${orDash(ind.ema20, fmt)} EMA50=${orDash(ind.ema50, fmt)} EMA200=${orDash(ind.ema200, fmt)} | RSI14=${orDash(ind.rsi14, one)} | ATR14=${orDash(ind.atrPips, one)} পিপ | ট্রেন্ড: ${trendBn}`;
  const l2 = `সাপোর্ট/রেজিস্ট্যান্স (২০ ক্যান্ডেল): সাপোর্ট=${orDash(ind.swingLow, fmt)} রেজিস্ট্যান্স=${orDash(ind.swingHigh, fmt)}`;
  return l1 + '\n' + l2;
}

/* ------------------------------------------------------------------ */
/*  রুট: অ্যাডমিন-গেটেড ডেটা কনফিগ / কোয়ট / রিফ্রেশ                     */
/* ------------------------------------------------------------------ */

export function dataKeys(): Record<string, string> {
  // key আগে অ্যাডমিন প্যানেলের সুরক্ষিত স্টোর থেকে, না থাকলে .env (সার্ভার-দিক)।
  // ব্রাউজারে কখনো যায় না — শুধু keyPresent/keySource স্ট্যাটাস দেখানো হয়।
  const store = loadKeyStore();
  const pick = (id: string, envName: string): string => {
    const panel = String(store[id] || '').trim();
    const raw = panel || (process.env[envName] || '');
    return raw.split(',').map(x => x.trim()).filter(Boolean)[0] || '';
  };
  return { twelvedata: pick('twelvedata', 'TWELVE_DATA_API_KEY'), alphavantage: pick('alphavantage', 'ALPHA_VANTAGE_API_KEY'), tiingo: pick('tiingo', 'TIINGO_API_KEY'), polygon: pick('polygon', 'POLYGON_API_KEY') };
}

/** key-র উৎস (UI স্ট্যাটাসের জন্য; key নিজে কখনো ফেরত যায় না)। */
export function dataKeySources(): Record<string, 'panel' | 'env' | 'none'> {
  const store = loadKeyStore();
  const one = (id: string, envName: string): 'panel' | 'env' | 'none' =>
    String(store[id] || '').trim() ? 'panel' : (process.env[envName] || '').trim() ? 'env' : 'none';
  return { twelvedata: one('twelvedata', 'TWELVE_DATA_API_KEY'), alphavantage: one('alphavantage', 'ALPHA_VANTAGE_API_KEY'), tiingo: one('tiingo', 'TIINGO_API_KEY'), polygon: one('polygon', 'POLYGON_API_KEY') };
}

export function registerForexDataRoutes(app: Express): void {
  const BASE = '/api/analysis/bot';

  // বর্তমান সোর্স/পেয়ার কনফিগ (নলেজ থেকে)।
  app.get(`${BASE}/data/config`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const config = loadDataConfig(loadKnowledge());
    const keys = dataKeys();
    res.json({
      status: 'success',
      sources: config.sources,
      cacheMinutes: config.cacheMinutes,
      crossCheck: config.crossCheck,
      pairs: config.pairs.map(p => p.symbol),
      timeframes: Object.keys(BOT_TF),
      keyPresent: { twelvedata: !!keys.twelvedata, alphavantage: !!keys.alphavantage, tiingo: !!keys.tiingo, polygon: !!keys.polygon, yahoo: true },
      keySource: { ...dataKeySources(), yahoo: 'none' as const },
      noteBn: 'সোর্স/পেয়ার বাাতে নলেজ প্যানেলে sources/pairs ধরনের JSON এন্ট্রি যোগ করুন। শুধু আসল ডেটা ব্যবহার হয় — ডেমো নয়।',
    });
  });

  // প্যানেল থেকে মার্কেট-ডাটা key সংযোগ (AI key-র মতোই সুরক্ষিত স্টোরে)।
  app.post(`${BASE}/data/keys`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const source = String(req.body?.source || '').trim().toLowerCase();
    if (!['twelvedata', 'alphavantage', 'tiingo', 'polygon'].includes(source)) {
      return res.status(400).json({ status: 'error', error: 'সোর্স বাছাই করুন (twelvedata / alphavantage / tiingo / polygon)।' });
    }
    const key = String(req.body?.key ?? '').trim();
    if (key.length > 500) return res.status(400).json({ status: 'error', error: 'key অনেক বড় (সর্বোচ্চ ৫০০ অক্ষর)।' });
    if (!key || /\s/.test(key.replace(/,/g, ''))) return res.status(400).json({ status: 'error', error: 'সঠিক key দিন (কমা ছাড়া ফাঁক/নতুন লাইন থাকবে না)।' });
    const store = loadKeyStore();
    store[source] = key;
    if (!saveKeyStore(store)) return res.status(500).json({ status: 'error', error: 'key সংরক্ষণ ব্যর্থ হয়েছে।' });
    clearDataCache(); // নতুন key-তে পরের কল থেকে নতুন সোর্স ব্যবহার হয়
    res.json({ status: 'success', source, keyPresent: true, keySource: 'panel' });
  });

  // মার্কেট-ডাটা key মুছে ফেলা (প্যানেলেরটাই; .env অক্ষত)।
  app.post(`${BASE}/data/keys/remove`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const source = String(req.body?.source || '').trim().toLowerCase();
    if (!['twelvedata', 'alphavantage', 'tiingo', 'polygon'].includes(source)) return res.status(400).json({ status: 'error', error: 'সোর্স বাছাই করুন।' });
    const store = loadKeyStore();
    delete store[source];
    if (!saveKeyStore(store)) return res.status(500).json({ status: 'error', error: 'মুছে ফেলা ব্যর্থ হয়েছে।' });
    clearDataCache();
    const keys = dataKeys();
    res.json({ status: 'success', source, keyPresent: !!(keys as any)[source], keySource: dataKeySources()[source] });
  });

  // একটি পেয়ার/টাইমফ্রেমের আসল মার্কেট ডেটা + যাচাই ফল।
  app.get(`${BASE}/data/quote`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    const pair = String(req.query.pair || '').trim();
    const tf = String(req.query.tf || '').trim();
    if (!pair || !tf) return res.status(400).json({ status: 'error', error: 'pair ও tf দিন।' });
    const ctx = await getMarketContext(pair, tf, { knowledge: loadKnowledge(), keyMap: dataKeys(), transport: fetchTransport, force: req.query.force === '1' });
    res.json({
      status: 'success', pair: ctx.pair, tf: ctx.tf, ok: ctx.ok, verdict: ctx.verdict,
      chosen: ctx.chosen, cached: ctx.cached, fetchedAt: ctx.fetchedAt,
      quality: ctx.quality, sources: ctx.status.sources,
      messagesBn: ctx.status.messagesBn, summaryBn: ctx.summaryBn,
      lastClose: ctx.candles.length ? ctx.candles[ctx.candles.length - 1].close : null,
      bars: ctx.candles.length,
    });
  });

  // ক্যাশ পরিষ্কার করে নতুন ডেটা আনে।
  app.post(`${BASE}/data/refresh`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    clearDataCache();
    const pair = String(req.body?.pair || '').trim();
    const tf = String(req.body?.tf || '').trim();
    if (pair && tf) {
      const ctx = await getMarketContext(pair, tf, { knowledge: loadKnowledge(), keyMap: dataKeys(), transport: fetchTransport, force: true });
      return res.json({ status: 'success', cleared: true, pair: ctx.pair, tf: ctx.tf, ok: ctx.ok, verdict: ctx.verdict, chosen: ctx.chosen, messagesBn: ctx.status.messagesBn });
    }
    res.json({ status: 'success', cleared: true });
  });

  // একটি সোর্সের key কাজ করছে কি না — আসল ডেটা এনে ডায়াগনস্টিক (key কখনো ফেরত না)।
  app.get(`${BASE}/data/test`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    const source = String(req.query.source || '').trim().toLowerCase();
    if (!['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'].includes(source)) return res.status(400).json({ status: 'error', error: 'সোর্স বাছাই করুন (yahoo / twelvedata / alphavantage / tiingo / polygon)।' });
    const keys = dataKeys();
    const key = (keys as any)[source] || '';
    const result = await testDataSource(source, key, fetchTransport, Date.now());
    res.json({ status: 'success', ...result });
  });
}

/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট সাজেশন ইঞ্জিন (§৮, এজেন্টিক কোর)
 * ============================================================================
 *  সব পেয়ার স্ক্যান করে রুল-ম্যাচ স্কোর অনুযায়ী সেরা ৩টি সেটআপ কার্ড দেয়।
 *  মূল নিয়ম:
 *   - স্কোর = নিয়ম মেলার অনুপাত (rule-match)। কখনো "win%" বা লাভের সম্भावনা নয়।
 *   - লট = (ব্যালেন্স × ঝুঁকি%) ÷ (SL pips × pip value) — হিসাব প্রোগ্রাম করে।
 *   - থ্রেশহোল্ড ডিফল্ট ≥৮০% (অ্যাডমিন বদলাতে পারে)। সর্বোচ্চ ৩ কার্ড + "মেলেনি"।
 *   - ব্লক: ডেটা/নিউজ/স্প্রেড/স্কোর<থ্রেশহোল্ড/SL নেই/একই-বেস ২টি/দৈনিক-সাপ্তাহিক
 *     ক্যাপ/৩ লস → দিন বন্ধ। SL ছাড়া কোনো কার্ড নেই।
 *   - কার্ডের শেষে হুবহু ফুটার। কোনো লাভের নিশ্চয়তা নেই।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';
import {
  getAnalysis, findAssetBySymbol, forexAssets, isValidAnalysisTf, matchStrategies,
  normalizeSpecSettings, DEFAULT_SPEC_SETTINGS, countTrades, estimateSpreadPrice,
  type AnalysisAsset, type StrategyMatch,
} from './server-analysis';
import { pipSizeOf } from './server-forex-data';
import { loadKnowledge } from './server-forex-bot';

/* ------------------------------------------------------------------ */
/*  টাইপ                                                                */
/* ------------------------------------------------------------------ */

export interface SuggestSettings {
  balance: number;          // অ্যাকাউন্ট ব্যালেন্স
  riskPct: number;          // ০.১–২%, ডিফল্ট ১
  threshold: number;        // রুল-ম্যাচ স্কোর থ্রেশহোল্ড, ডিফল্ট ৮০
  maxCards: number;         // সর্বোচ্চ কার্ড, ডিফল্ট ৩
  style: 'scalp' | 'intraday' | 'swing';
  maxOpenSameBase: number;  // একই বেস কারেন্সিতে সর্বোচ্চ ওপেন, ডিফল্ট ২
  maxTradesPerDay: number;  // ডিফল্ট ৩
  maxTradesPerWeek: number; // ডিফল্ট ১০
  lossStreakStop: number;   // পরপর লসে দিন বন্ধ, ডিফল্ট ৩
  pipValue: number;         // প্রতি লটে প্রতি পিপের মান (USD), ডিফল্ট ১০
}

export const DEFAULT_SUGGEST_SETTINGS: SuggestSettings = {
  balance: 1000, riskPct: 1, threshold: 80, maxCards: 3, style: 'intraday',
  maxOpenSameBase: 2, maxTradesPerDay: 3, maxTradesPerWeek: 10, lossStreakStop: 3, pipValue: 10,
};

export interface SuggestCard {
  pair: string;
  direction: 'BUY' | 'SELL';
  tf: string;
  score: number;                 // রুল-ম্যাচ স্কোর (win% নয়)
  entry: number | null;
  slPrice: number | null;
  slPips: number | null;
  tp1: number | null;
  tp2: number | null;
  rr: number | null;
  lot: number | null;
  riskAmount: number | null;
  matched: string[];
  unmatched: string[];
  invalidationBn: string;
  expiryBn: string;
  warningBn: string;
  blocked: boolean;
  blockReasons: string[];
  footerBn: string;
}

export const SUGGEST_FOOTER_BN = 'এটি আর্থিক পরামর্শ নয়। কোনো লাভের নিশ্চয়তা নেই। স্টপ-লস ছাড়া ট্রেড করবেন না। আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';

/* ------------------------------------------------------------------ */
/*  শুদ্ধ ফাংশন (Node↔PHP প্যারিটি)                                     */
/* ------------------------------------------------------------------ */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const num = (v: any, lo: number, hi: number, def: number) => { const n = Number(v); return Number.isFinite(n) ? clamp(n, lo, hi) : def; };

export function normalizeSuggestSettings(raw: any): SuggestSettings {
  const d = DEFAULT_SUGGEST_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d };
  const style = raw.style === 'scalp' || raw.style === 'swing' ? raw.style : 'intraday';
  return {
    balance: num(raw.balance, 1, 10_000_000, d.balance),
    riskPct: num(raw.riskPct, 0.1, 2, d.riskPct),
    threshold: Math.round(num(raw.threshold, 1, 100, d.threshold)),
    maxCards: Math.round(num(raw.maxCards, 1, 3, d.maxCards)),
    style,
    maxOpenSameBase: Math.round(num(raw.maxOpenSameBase, 1, 10, d.maxOpenSameBase)),
    maxTradesPerDay: Math.round(num(raw.maxTradesPerDay, 1, 20, d.maxTradesPerDay)),
    maxTradesPerWeek: Math.round(num(raw.maxTradesPerWeek, 1, 100, d.maxTradesPerWeek)),
    lossStreakStop: Math.round(num(raw.lossStreakStop, 1, 10, d.lossStreakStop)),
    pipValue: num(raw.pipValue, 0.01, 1000, d.pipValue),
  };
}

/** লট = (ব্যালেন্স × ঝুঁকি%) ÷ (SL pips × pip value)। বাজেটের বাইরে হলে null।
 *  লট-স্টেপে নিচে round (floor) — কখনো ঝুঁকি-বাজেটের উপরে যায় না। */
export function calcLot(balance: number, riskPct: number, slPips: number, pipValue: number): number | null {
  if (![balance, riskPct, slPips, pipValue].every(Number.isFinite) || !(slPips > 0) || !(pipValue > 0) || !(balance > 0) || !(riskPct > 0)) return null;
  const lot = (balance * (riskPct / 100)) / (slPips * pipValue);
  if (!Number.isFinite(lot) || !Number.isFinite(lot * 100)) return null;
  const floored = Math.floor(lot * 100) / 100;
  return floored >= 0.01 ? floored : null;
}

/** স্প্রেড অনুমান (পিপ) + সর্বোচ্চ সীমা; রোলওভার উইন্ডোতে স্প্রেড ~৩× ধরা হয়।
 *  মেটালে সীমা ৩০ পিপ, অন্য ফরেক্সে ২.৫ পিপ — অনুমান সীমা ছাড়ালে ব্লক। */
export function spreadAssessment(asset: AnalysisAsset, price: number, sessionState: string): { spreadPips: number; maxSpreadPips: number } {
  const pip = pipSizeOf(asset.symbol);
  const mult = sessionState === 'ROLLOVER' ? 3 : 1;
  const spreadPips = Math.round((estimateSpreadPrice(asset, price) * mult / pip) * 10) / 10;
  const maxSpreadPips = asset.symbol.startsWith('XAU') || asset.symbol.startsWith('XAG') ? 30 : 2.5;
  return { spreadPips, maxSpreadPips };
}

export function riskAmountOf(balance: number, riskPct: number): number {
  return Math.round(balance * (riskPct / 100) * 100) / 100;
}

/** রিস্ক:রিওয়ার্ড = |TP−entry| ÷ |entry−SL|। */
export function calcRR(entry: number, sl: number, tp: number): number | null {
  const risk = Math.abs(entry - sl);
  if (!(risk > 0)) return null;
  return Math.round((Math.abs(tp - entry) / risk) * 100) / 100;
}

/** দুই দামের পার্থক্য পিপে। */
export function pipsBetween(a: number, b: number, pip: number): number | null {
  if (!(pip > 0)) return null;
  return Math.round((Math.abs(a - b) / pip) * 10) / 10;
}

/** রুল-ম্যাচ স্কোর = মিলেছে ÷ মোট নিয়ম × ১০০। কখনো win% নয়। */
export function ruleMatchScore(matchedCount: number, totalCount: number): number {
  if (!(totalCount > 0)) return 0;
  return Math.round((matchedCount / totalCount) * 100);
}

export interface BlockInput {
  dataOk: boolean; newsActive: boolean; score: number; threshold: number;
  hasSL: boolean; hasSafeLot?: boolean; spreadPips?: number | null; maxSpreadPips?: number | null;
  openSameBase: number; maxOpenSameBase: number;
  tradesToday: number; maxTradesPerDay: number;
  tradesWeek: number; maxTradesPerWeek: number;
  lossStreak: number; lossStreakStop: number;
}

/** ব্লক-নিয়ম: কারণগুলোর তালিকা (খালি = ট্রেডযোগ্য)। */
export function suggestBlocks(inp: BlockInput): string[] {
  const out: string[] = [];
  if (!inp.dataOk) out.push('ডেটা যাচাই হয়নি — এখন ট্রেড নয়');
  if (inp.newsActive) out.push('বড় খবরের উইন্ডো — ট্রেড এড়াও');
  if (inp.spreadPips != null && inp.maxSpreadPips != null && inp.spreadPips > inp.maxSpreadPips) out.push(`স্প্রেড বেশি (${inp.spreadPips} পিপ)`);
  if (inp.score < inp.threshold) out.push(`রুল-ম্যাচ স্কোর ${inp.score}% < থ্রেশহোল্ড ${inp.threshold}%`);
  if (!inp.hasSL) out.push('স্টপ-লস নেই — ট্রেড নয়');
  if (inp.hasSafeLot === false) out.push('ঝুঁকি-বাজেটে ন্যূনতম লট সম্ভব নয় — ট্রেড নয়');
  if (inp.openSameBase >= inp.maxOpenSameBase) out.push(`একই বেস কারেন্সিতে ইতিমধ্যে ${inp.openSameBase}টি ওপেন`);
  if (inp.tradesToday >= inp.maxTradesPerDay) out.push('দৈনিক ট্রেড ক্যাপ পূর্ণ');
  if (inp.tradesWeek >= inp.maxTradesPerWeek) out.push('সাপ্তাহিক ট্রেড ক্যাপ পূর্ণ');
  if (inp.lossStreak >= inp.lossStreakStop) out.push(`পরপর ${inp.lossStreak} লস — আজ আর ট্রেড নয়`);
  return out;
}

export interface CardInput {
  pair: string; direction: 'BUY' | 'SELL'; tf: string; score: number;
  entry: number | null; slPrice: number | null; slPips: number | null;
  tp1: number | null; tp2: number | null; rr: number | null;
  lot: number | null; riskAmount: number | null;
  matched: string[]; unmatched: string[];
  blockReasons: string[]; digits: number;
}

/** §৮ কার্ড তৈরি (হুবহু ফুটারসহ)। */
export function buildSuggestCard(inp: CardInput): SuggestCard {
  const blocked = inp.blockReasons.length > 0;
  const dirBn = inp.direction === 'BUY' ? 'কিনুন (BUY)' : 'বিক্রি (SELL)';
  const invalidationBn = inp.slPrice != null
    ? `স্টপ-লস ${inp.slPrice.toFixed(inp.digits)} ছুঁলে সেটআপ বাতিল — SL কখনো সরাবেন/বাড়াবেন না।`
    : 'স্টপ-লস নির্ধারিত নেই — এই সেটআপ নেওয়া যাবে না।';
  const expiryBn = `পরবর্তী ${inp.tf} ক্যান্ডেল ক্লোজের পরে আবার যাচাই করুন; পুরনো সেটআপে ঢুকবেন না।`;
  const warningBn = blocked
    ? `এখন ট্রেড নয়: ${inp.blockReasons.join('; ')}।`
    : 'লট অনুমান: পিপ ভ্যালু ও ব্রোকারের চুক্তি যাচাই করুন। লসের পরে লট বাড়াবেন না। এটি লাভের নিশ্চয়তা নয়।';
  return {
    pair: inp.pair, direction: inp.direction, tf: inp.tf, score: inp.score,
    entry: inp.entry, slPrice: inp.slPrice, slPips: inp.slPips, tp1: inp.tp1, tp2: inp.tp2, rr: inp.rr,
    lot: inp.lot, riskAmount: inp.riskAmount, matched: inp.matched, unmatched: inp.unmatched,
    invalidationBn, expiryBn, warningBn, blocked, blockReasons: inp.blockReasons, footerBn: SUGGEST_FOOTER_BN,
  };
}

/** স্কোর≥থ্রেশহোল্ড ও অ-ব্লকড কার্ড থেকে সেরা maxCards; বাকিগুলো "মেলেনি"। */
export function pickTopCards(cards: SuggestCard[], threshold: number, maxCards: number): { cards: SuggestCard[]; rejected: SuggestCard[] } {
  const eligible = cards.filter(c => !c.blocked && c.score >= threshold);
  eligible.sort((a, b) => b.score - a.score || (b.rr ?? 0) - (a.rr ?? 0));
  const top = eligible.slice(0, maxCards);
  const topSet = new Set(top);
  const rejected = cards.filter(c => !topSet.has(c));
  return { cards: top, rejected };
}

/* ------------------------------------------------------------------ */
/*  অর্কেস্ট্রেশন: পেয়ার স্ক্যান → §৮ কার্ড                              */
/* ------------------------------------------------------------------ */

export interface SuggestScanOptions {
  tf: string;
  settings: SuggestSettings;
  pairs?: string[];           // নির্দিষ্ট পেয়ার; না দিলে সব ফরেক্স
  openSameBase?: Record<string, number>; // বেস কারেন্সি → ওপেন সংখ্যা
  tradesToday?: number; tradesWeek?: number; lossStreak?: number;
  now?: number;
}

function baseCurrencies(pair: string): string[] {
  const [a, b] = pair.split('/');
  return [a, b].filter(Boolean);
}

export async function scanSuggestions(opts: SuggestScanOptions): Promise<{ cards: SuggestCard[]; rejected: SuggestCard[]; scanned: number; tf: string }> {
  const settings = opts.settings;
  const tf = opts.tf;
  const assets: AnalysisAsset[] = opts.pairs && opts.pairs.length
    ? opts.pairs.map(p => findAssetBySymbol(p)).filter((a): a is AnalysisAsset => !!a && a.category === 'forex')
    : forexAssets();
  const specSettings = normalizeSpecSettings({ riskPct: settings.riskPct, maxTradesPerDay: settings.maxTradesPerDay, maxTradesPerWeek: settings.maxTradesPerWeek });
  const all: SuggestCard[] = [];
  let scanned = 0;

  for (const asset of assets) {
    try {
      const { analysis } = await getAnalysis(asset, tf, false, 'exness', specSettings);
      scanned++;
      const sug = analysis.suggestion;
      if (sug.signal === 'NEUTRAL') continue;
      const direction = sug.signal as 'BUY' | 'SELL';
      // সেরা কৌশল-ম্যাচ (সিগন্যালের দিকে) → রুল-ম্যাচ স্কোর।
      const strategies: StrategyMatch[] = matchStrategies(asset, analysis.snapshot, tf, specSettings, 0, opts.now ?? Date.now());
      const aligned = strategies.filter(s => s.direction === direction);
      const best = aligned.sort((a, b) => (b.matched.length - b.unmatched.length) - (a.matched.length - a.unmatched.length))[0] || null;
      const matched = best ? best.matched : [];
      const unmatched = best ? best.unmatched : [];
      const totalRules = matched.length + unmatched.length;
      const score = ruleMatchScore(matched.length, totalRules);
      const entry = sug.entryLow != null && sug.entryHigh != null ? (sug.entryLow + sug.entryHigh) / 2 : (sug.entryLow ?? sug.entryHigh);
      const sl = sug.stopLoss;
      const pip = pipSizeOf(asset.symbol);
      const slPips = entry != null && sl != null ? pipsBetween(entry, sl, pip) : null;
      const rawSlPips = entry != null && sl != null && pip > 0 ? Math.abs(entry - sl) / pip : null;
      const lot = rawSlPips != null ? calcLot(settings.balance, settings.riskPct, rawSlPips, settings.pipValue) : null;
      const rr = sug.riskReward ?? (entry != null && sl != null && sug.takeProfit1 != null ? calcRR(entry, sl, sug.takeProfit1) : null);
      const dataOk = analysis.source.verdict === 'OK' && analysis.dataSource === 'live';
      const newsActive = analysis.fundamental?.newsBlackout?.active === true;
      const sessState = analysis.broker?.session?.state || 'OPEN';
      const spread = spreadAssessment(asset, entry ?? asset.basePrice, sessState);
      const openSameBase = Math.max(...baseCurrencies(asset.symbol).map(c => opts.openSameBase?.[c] ?? 0), 0);
      const blockReasons = suggestBlocks({
        dataOk, newsActive, score, threshold: settings.threshold, hasSL: sl != null, hasSafeLot: lot != null,
        spreadPips: entry != null ? spread.spreadPips : null, maxSpreadPips: spread.maxSpreadPips,
        openSameBase, maxOpenSameBase: settings.maxOpenSameBase,
        tradesToday: opts.tradesToday ?? 0, maxTradesPerDay: settings.maxTradesPerDay,
        tradesWeek: opts.tradesWeek ?? 0, maxTradesPerWeek: settings.maxTradesPerWeek,
        lossStreak: opts.lossStreak ?? 0, lossStreakStop: settings.lossStreakStop,
      });
      all.push(buildSuggestCard({
        pair: asset.symbol, direction, tf, score, entry, slPrice: sl, slPips,
        tp1: sug.takeProfit1, tp2: sug.takeProfit2, rr, lot, riskAmount: riskAmountOf(settings.balance, settings.riskPct),
        matched, unmatched, blockReasons, digits: asset.precision,
      }));
    } catch { /* একটি পেয়ার ব্যর্থ হলে বাকিগুলো চলে */ }
  }
  const { cards, rejected } = pickTopCards(all, settings.threshold, settings.maxCards);
  return { cards, rejected, scanned, tf };
}

/* ------------------------------------------------------------------ */
/*  রুট                                                                */
/* ------------------------------------------------------------------ */

export function registerForexSuggestRoutes(app: Express): void {
  const BASE = '/api/analysis/bot';

  // সাজেশন সেটিংস ডিফল্ট (অ্যাডমিন প্যানেলে সম্পাদনাযোগ্য ইনপুট)।
  app.get(`${BASE}/suggest/defaults`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    res.json({ status: 'success', defaults: DEFAULT_SUGGEST_SETTINGS, footerBn: SUGGEST_FOOTER_BN, noteBn: 'স্কোর = নিয়ম মেলার অনুপাত (win% নয়)। লট/RR প্রোগ্রাম হিসাব করে। থ্রেশহোল্ড ডিফল্ট ৮০%।' });
  });

  // সব পেয়ার (বা নির্বাচিত) স্ক্যান → সেরা ৩ কার্ড + মেলেনি তালিকা।
  app.post(`${BASE}/suggest`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const tf = String(req.body?.tf || '1h').toLowerCase();
    if (!isValidAnalysisTf(tf)) return res.status(400).json({ status: 'error', error: 'সঠিক টাইমফ্রেম দিন (5m/15m/1h/4h/1d)।' });
    const settings = normalizeSuggestSettings(req.body?.settings || {});
    const pairs = Array.isArray(req.body?.pairs) ? req.body.pairs.map((p: any) => String(p)).slice(0, 40) : undefined;
    const result = await scanSuggestions({
      tf, settings, pairs,
      openSameBase: req.body?.openSameBase || {},
      tradesToday: Number(req.body?.tradesToday) || 0,
      tradesWeek: Number(req.body?.tradesWeek) || 0,
      lossStreak: Number(req.body?.lossStreak) || 0,
    });
    res.json({ status: 'success', ...result, settings, disclaimer: SUGGEST_FOOTER_BN });
  });
}

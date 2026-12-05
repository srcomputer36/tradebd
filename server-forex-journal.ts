/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট জার্নাল + পারফরম্যান্স (§৮)
 * ============================================================================
 *  প্রতিটি ট্রেডের ফল জার্নালে রাখা হয়: লাভ / লস / নেওয়া হয়নি + pips।
 *  পারফরম্যান্স পেজ দেখায়: মোট, জয়/পরাজয়, গড়, expectancy, max drawdown,
 *  প্রতি-কৌশল ফল। Expectancy সূত্র: E = (P×W) − ((1−P)×L) − C।
 *  ১০০টির কম ট্রেড হলে হুবহু ব্যানার: "পর্যাপ্ত তথ্য নেই; ফলাফল এখনো নির্ভরযোগ্য নয়।"
 *  হিসাব প্রোগ্রাম করে — AI নয়। লাভের নিশ্চয়তা নেই।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const JOURNAL_FILE = path.resolve(__dirname, 'forex-bot-journal.json');

export type JournalResult = 'WIN' | 'LOSS' | 'SKIPPED';

export interface JournalEntry {
  id: string;
  pair: string;
  direction: 'BUY' | 'SELL' | '';
  strategy: string;
  tf: string;
  result: JournalResult;
  pips: number;          // লাভে +, লসে −, নেওয়া হয়নিতে ০
  note: string;
  at: number;
}

interface JournalStore { version: number; entries: JournalEntry[]; }

export function loadJournal(): JournalEntry[] {
  try {
    if (!fs.existsSync(JOURNAL_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf-8')) as JournalStore;
    if (!parsed || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter(e => e && typeof e.id === 'string');
  } catch { return []; }
}

export function saveJournal(entries: JournalEntry[]): boolean {
  try { fs.writeFileSync(JOURNAL_FILE, JSON.stringify({ version: 1, entries } satisfies JournalStore, null, 2), 'utf-8'); return true; }
  catch { return false; }
}

export const PERF_BANNER_BN = 'পর্যাপ্ত তথ্য নেই; ফলাফল এখনো নির্ভরযোগ্য নয়।';
export const PERF_MIN_SAMPLE = 100;

/* ------------------------------------------------------------------ */
/*  শুদ্ধ ফাংশন (Node↔PHP প্যারিটি)                                     */
/* ------------------------------------------------------------------ */

const round = (n: number, d: number) => { const f = Math.pow(10, d); return Math.round(n * f) / f; };

export interface StrategyPerf { strategy: string; trades: number; wins: number; losses: number; winRate: number; avgPips: number; expectancy: number; }

export interface PerformanceReport {
  total: number; wins: number; losses: number; skipped: number;
  winRate: number;          // P (০–১)
  avgWinPips: number;       // W
  avgLossPips: number;      // L (ধনাত্মক মান)
  costPips: number;         // C
  expectancy: number;       // E = (P×W) − ((1−P)×L) − C
  totalPips: number;
  maxDrawdownPips: number;
  profitFactor: number | null;
  currentStreak: { kind: 'WIN' | 'LOSS' | 'NONE'; count: number };
  perStrategy: StrategyPerf[];
  reliable: boolean;
  bannerBn: string | null;
}

/** একটি এন্ট্রি-সেটের মূল পরিসংখ্যান (অভ্যন্তরীণ)। */
function coreStats(decided: JournalEntry[], costPips: number) {
  const wins = decided.filter(e => e.result === 'WIN');
  const losses = decided.filter(e => e.result === 'LOSS');
  const total = decided.length;
  const winCount = wins.length, lossCount = losses.length;
  const P = total > 0 ? winCount / total : 0;
  const grossWin = wins.reduce((s, e) => s + Math.max(0, e.pips), 0);
  const grossLoss = losses.reduce((s, e) => s + Math.abs(Math.min(0, e.pips)), 0);
  const W = winCount > 0 ? grossWin / winCount : 0;
  const L = lossCount > 0 ? grossLoss / lossCount : 0;
  const expectancy = (P * W) - ((1 - P) * L) - costPips;
  const totalPips = decided.reduce((s, e) => s + e.pips, 0);
  // max drawdown: ক্রমানুসারে cumulative pips-এর peak-to-trough।
  const sorted = [...decided].sort((a, b) => a.at - b.at);
  let cum = 0, peak = 0, maxDD = 0;
  for (const e of sorted) { cum += e.pips; peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum); }
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : null;
  return { total, winCount, lossCount, P, W, L, expectancy, totalPips, maxDD, profitFactor };
}

/** পারফরম্যান্স রিপোর্ট (Expectancy সূত্রসহ)। */
export function computePerformance(entries: JournalEntry[], costPips = 0): PerformanceReport {
  const decided = (entries || []).filter(e => e.result === 'WIN' || e.result === 'LOSS');
  const skipped = (entries || []).filter(e => e.result === 'SKIPPED').length;
  const c = coreStats(decided, costPips);
  // প্রতি-কৌশল।
  const byStrat = new Map<string, JournalEntry[]>();
  for (const e of decided) {
    const key = e.strategy || '(অনির্দিষ্ট)';
    if (!byStrat.has(key)) byStrat.set(key, []);
    byStrat.get(key)!.push(e);
  }
  const perStrategy: StrategyPerf[] = [...byStrat.entries()].map(([strategy, list]) => {
    const s = coreStats(list, costPips);
    return { strategy, trades: s.total, wins: s.winCount, losses: s.lossCount, winRate: round(s.P, 4), avgPips: round(s.total > 0 ? s.totalPips / s.total : 0, 1), expectancy: round(s.expectancy, 2) };
  }).sort((a, b) => b.trades - a.trades);
  const reliable = c.total >= PERF_MIN_SAMPLE;
  // বর্তমান ধারা: সময়-ক্রমে সর্বশেষ ফলাফল থেকে পেছনে হাঁটি (একই ফল যতক্ষণ)।
  const sortedDecided = [...decided].sort((a, b) => a.at - b.at);
  let streakKind: 'WIN' | 'LOSS' | 'NONE' = 'NONE';
  let streakCount = 0;
  for (let i = sortedDecided.length - 1; i >= 0; i--) {
    const r = sortedDecided[i].result as 'WIN' | 'LOSS';
    if (streakKind === 'NONE') { streakKind = r; streakCount = 1; }
    else if (r === streakKind) streakCount++;
    else break;
  }
  return {
    total: c.total, wins: c.winCount, losses: c.lossCount, skipped,
    winRate: round(c.P, 4), avgWinPips: round(c.W, 1), avgLossPips: round(c.L, 1), costPips: round(costPips, 1),
    expectancy: round(c.expectancy, 2), totalPips: round(c.totalPips, 1), maxDrawdownPips: round(c.maxDD, 1),
    profitFactor: c.profitFactor != null ? round(c.profitFactor, 2) : null,
    currentStreak: { kind: streakKind, count: streakCount },
    perStrategy, reliable, bannerBn: reliable ? null : PERF_BANNER_BN,
  };
}

/** জার্নাল এন্ট্রি যাচাই। */
export function validateJournalEntry(raw: any): { ok: boolean; error?: string; value?: Omit<JournalEntry, 'id' | 'at'> } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'অবৈধ ইনপুট।' };
  const pair = String(raw.pair || '').trim().toUpperCase().slice(0, 20);
  if (!pair) return { ok: false, error: 'পেয়ার দিন।' };
  const result = raw.result;
  if (result !== 'WIN' && result !== 'LOSS' && result !== 'SKIPPED') return { ok: false, error: 'ফল বাছাই করুন (লাভ/লস/নেওয়া হয়নি)।' };
  const direction = raw.direction === 'BUY' || raw.direction === 'SELL' ? raw.direction : '';
  const pipsNum = Number(raw.pips);
  let pips = Number.isFinite(pipsNum) ? round(pipsNum, 1) : 0;
  if (result === 'WIN') pips = Math.abs(pips);
  if (result === 'LOSS') pips = -Math.abs(pips);
  if (result === 'SKIPPED') pips = 0;
  const strategy = String(raw.strategy || '').trim().slice(0, 100);
  const tf = String(raw.tf || '').trim().slice(0, 10);
  const note = String(raw.note || '').trim().slice(0, 500);
  return { ok: true, value: { pair, direction, strategy, tf, result, pips, note } };
}

export function newJournalId(): string { return 'j_' + crypto.randomBytes(9).toString('hex'); }

/* ------------------------------------------------------------------ */
/*  রুট                                                                */
/* ------------------------------------------------------------------ */

export function registerForexJournalRoutes(app: Express): void {
  const BASE = '/api/analysis/bot';

  app.get(`${BASE}/journal`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const entries = loadJournal().sort((a, b) => b.at - a.at);
    res.json({ status: 'success', count: entries.length, entries });
  });

  app.post(`${BASE}/journal`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const v = validateJournalEntry(req.body);
    if (!v.ok || !v.value) return res.status(400).json({ status: 'error', error: v.error });
    const entries = loadJournal();
    const entry: JournalEntry = { id: newJournalId(), ...v.value, at: Date.now() };
    entries.push(entry);
    if (!saveJournal(entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', entry });
  });

  app.delete(`${BASE}/journal/:id`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadJournal();
    const next = entries.filter(e => e.id !== req.params.id);
    if (next.length === entries.length) return res.status(404).json({ status: 'error', error: 'এন্ট্রি পাওয়া যায়নি।' });
    if (!saveJournal(next)) return res.status(500).json({ status: 'error', error: 'মুছে ফেলা ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', removed: entries.length - next.length });
  });

  app.get(`${BASE}/journal/performance`, requireAnalysisAdmin, (req: Request, res: Response) => {
    const costPips = Number(req.query.cost) || 0;
    const report = computePerformance(loadJournal(), costPips);
    res.json({ status: 'success', report });
  });
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radar,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  Sparkles,
  History,
  Activity,
  Target,
  ShieldAlert,
  Wifi,
  WifiOff,
  Bot,
  ChevronRight,
  LogOut,
  KeyRound,
  Lock,
  Gauge,
  Layers,
  CandlestickChart,
  Trophy,
  Trash2,
  X,
  Calculator,
  ClipboardList,
  Copy,
  Check,
  Clock,
  Globe2,
  Ruler,
  BarChart3,
  ChevronDown,
  Search,
  ShieldCheck,
  Brain,
  Download,
  Star,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { AnalysisChart } from './AnalysisChart';
import { AnalysisLogin } from './AnalysisLogin';
import { useAnalysisAuth, type AnalysisAuth } from './useAnalysisAuth';
import { PartnerSettings } from '../Partner';
import { useLiveAnalysis } from './useLiveAnalysis';
import {
  ANALYSIS_TIMEFRAMES,
  type AnalysisAssetMeta,
  type FullAnalysis,
  type HistoryEntry,
  type PerformanceStats,
  type LearningSummary,
  type ScanItem,
  type OpportunityItem,
  type SignalFactor,
  type MtfCell,
  type FibInfo,
  type MarketRegime,
  type TradeSuggestion,
  type BrokerSettings,
  type BacktestResult,
  type AiPanel,
  type BrokerMode,
  type ExnessAccount,
  type SpecSettings,
  DEFAULT_BROKER_SETTINGS,
  DEFAULT_SPEC_SETTINGS,
} from './types';
import { SpecReportPanel, SpecSettingsControls } from './SpecCompliance';
import { AgentSimple } from './AgentSimple';

const AUTO_SCAN_SECONDS = 300; // 5 minutes
const REFRESH_COOLDOWN_SECONDS = 30;

function fmt(value: number | null | undefined, precision: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

function signalStyles(signal: string) {
  if (signal === 'BUY')
    return {
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
      solid: 'bg-emerald-400 text-slate-950',
      text: 'text-emerald-300',
      Icon: TrendingUp,
    };
  if (signal === 'SELL')
    return {
      badge: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      solid: 'bg-rose-400 text-slate-950',
      text: 'text-rose-300',
      Icon: TrendingDown,
    };
  return {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    solid: 'bg-amber-400 text-slate-950',
    text: 'text-amber-300',
    Icon: Minus,
  };
}

/* ------------------------------------------------------------------ */
/* World-class presentational helpers                                  */
/* ------------------------------------------------------------------ */

/** Radial conviction gauge (SVG donut). */
const ScoreGauge: React.FC<{ score: number; signal: string; isBn: boolean }> = ({ score, signal, isBn }) => {
  const r = 30;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  const color = signal === 'BUY' ? '#16a34a' : signal === 'SELL' ? '#e11d48' : '#d97706';
  return (
    <div className="relative w-[84px] h-[84px] shrink-0">
      <svg viewBox="0 0 80 80" className="w-full h-full -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="#222222" strokeWidth="7" />
        <circle
          cx="40" cy="40" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)}
          style={{ transition: 'stroke-dashoffset 0.6s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-extrabold font-mono text-slate-100">{Math.round(pct)}</span>
        <span className="text-[8px] text-slate-500 font-bold">{isBn ? 'স্কোর' : 'SCORE'}</span>
      </div>
    </div>
  );
};

function regimeMeta(regime: MarketRegime, isBn: boolean) {
  if (regime === 'TRENDING') return { label: isBn ? 'ট্রেন্ডিং' : 'Trending', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' };
  if (regime === 'VOLATILE') return { label: isBn ? 'উচ্চ ভোলাটিলিটি' : 'High Volatility', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' };
  return { label: isBn ? 'রেঞ্জ-বাউন্ড' : 'Range-bound', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' };
}

/** Multi-timeframe alignment matrix. */
const MtfStrip: React.FC<{ mtf: MtfCell[]; current: string; isBn: boolean }> = ({ mtf, current, isBn }) => (
  <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-3">
    <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1.5 mb-2">
      <Layers className="w-3.5 h-3.5" /> {isBn ? 'মাল্টি-টাইমফ্রেম অ্যালাইনমেন্ট' : 'Multi-timeframe alignment'}
    </div>
    <div className="grid grid-cols-5 gap-1.5">
      {mtf.map((cell) => {
        const up = cell.trend === 'UP';
        const down = cell.trend === 'DOWN';
        return (
          <div
            key={cell.timeframe}
            className={`rounded-lg border px-1 py-2 text-center ${
              cell.timeframe === current ? 'border-cyan-500/60 bg-cyan-500/10' : 'border-slate-700 bg-slate-800/50'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-300">{cell.timeframe}</div>
            <div className={`my-1 flex justify-center ${up ? 'text-emerald-500' : down ? 'text-rose-500' : 'text-slate-400'}`}>
              {up ? <TrendingUp className="w-4 h-4" /> : down ? <TrendingDown className="w-4 h-4" /> : <Minus className="w-4 h-4" />}
            </div>
            <div className="text-[8px] font-mono text-slate-500">{cell.rsi != null ? `RSI ${cell.rsi.toFixed(0)}` : '—'}</div>
            <div className="text-[8px] font-mono text-slate-500">{cell.adx != null ? `ADX ${cell.adx.toFixed(0)}` : '—'}</div>
          </div>
        );
      })}
    </div>
    <p className="mt-1.5 text-[8px] text-slate-500">
      {isBn ? 'সব টাইমফ্রেম একই দিকে হলে সেটআপ শক্তিশালী হয়। ফরেক্সে কিছু ঘর ক্যাশ-এর অভাবে খালি থাকতে পারে।' : 'A setup is stronger when all timeframes point the same way. Some forex cells may be empty when not cached.'}
    </p>
  </div>
);

/** Transparent weighted factor breakdown behind the signal. */
const FactorBreakdown: React.FC<{ factors: SignalFactor[]; isBn: boolean }> = ({ factors, isBn }) => {
  const [open, setOpen] = useState(true);
  const buyW = factors.filter((f) => f.side === 'BUY').reduce((s, f) => s + f.weight, 0);
  const sellW = factors.filter((f) => f.side === 'SELL').reduce((s, f) => s + f.weight, 0);
  const ordered = [...factors].sort((a, b) => {
    const rank = (s: string) => (s === 'BUY' ? 0 : s === 'SELL' ? 1 : 2);
    return rank(a.side) - rank(b.side) || b.weight - a.weight;
  });
  return (
    <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between gap-2 cursor-pointer"
      >
        <span className="text-[10px] font-bold text-cyan-300 flex items-center gap-1">
          <ClipboardList className="w-3 h-3" /> {isBn ? 'সিগন্যালের ফ্যাক্টর ব্রেকডাউন' : 'Signal factor breakdown'}
        </span>
        <span className="flex items-center gap-2 text-[9px] font-mono font-bold">
          <span className="text-emerald-400">+{buyW}</span>
          <span className="text-rose-400">−{sellW}</span>
          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
        </span>
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-1">
          {ordered.map((f, i) => (
            <li key={i} className="flex items-start gap-2 text-[10px] leading-snug">
              <span
                className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded font-mono font-bold text-[9px] ${
                  f.side === 'BUY'
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : f.side === 'SELL'
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'bg-slate-700/50 text-slate-400'
                }`}
              >
                {f.side === 'BUY' ? `+${f.weight}` : f.side === 'SELL' ? `−${f.weight}` : '•'}
              </span>
              <span className="text-slate-300">{isBn ? f.labelBn : f.labelEn}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** Fibonacci retracement panel with the golden zone highlighted. */
const FibPanel: React.FC<{ fib: FibInfo; precision: number; price: number; isBn: boolean }> = ({ fib, precision, price, isBn }) => {
  const nearest = fib.levels.reduce((best, l) =>
    Math.abs(l.price - price) < Math.abs(best.price - price) ? l : best
  );
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-3">
      <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1.5 mb-2">
        <Ruler className="w-3.5 h-3.5" />
        {isBn ? 'ফিবোনাচি রিট্রেসমেন্ট' : 'Fibonacci retracement'}
        <span className="ml-auto font-mono text-[9px] text-slate-500">
          {isBn ? (fib.direction === 'UP' ? 'ঊর্ধ্ব-সুইং' : 'নিম্ন-সুইং') : fib.direction === 'UP' ? 'Up-swing' : 'Down-swing'} {fmt(fib.swingLow, precision)} → {fmt(fib.swingHigh, precision)}
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {fib.levels.map((l) => {
          const golden = l.ratio === 0.5 || l.ratio === 0.618;
          const isNear = l === nearest;
          return (
            <div
              key={l.ratio}
              className={`rounded-lg border px-1 py-1.5 text-center ${
                isNear
                  ? 'border-cyan-500/60 bg-cyan-500/10'
                  : golden
                    ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-slate-700 bg-slate-800/50'
              }`}
            >
              <div className={`text-[9px] font-bold ${golden ? 'text-amber-300' : 'text-slate-400'}`}>{l.ratio}</div>
              <div className="text-[9px] font-mono font-bold text-slate-200">{fmt(l.price, precision)}</div>
            </div>
          );
        })}
      </div>
      <p className="mt-1.5 text-[8px] text-slate-500">
        {isBn ? '০.৫–০.৬১৮ গোল্ডেন জোন; দামের সবচেয়ে কাছে থাকা লেভেলটি হাইলাইট করা।' : '0.5–0.618 is the golden zone; the level nearest to price is highlighted.'}
      </p>
    </div>
  );
};

/** Visual price ladder: SL / entry / TP1 / TP2 placed on a horizontal price axis. */
const TradeLadder: React.FC<{ sug: TradeSuggestion; precision: number; isBn: boolean }> = ({ sug, precision, isBn }) => {
  if (sug.signal === 'NEUTRAL' || sug.entryLow == null || sug.entryHigh == null || sug.stopLoss == null || sug.takeProfit1 == null || sug.takeProfit2 == null) return null;
  const entry = (sug.entryLow + sug.entryHigh) / 2;
  const levels = [
    { key: 'sl', label: isBn ? 'স্টপ-লস' : 'Stop-loss', price: sug.stopLoss, color: '#f43f5e' },
    { key: 'entry', label: isBn ? 'এন্ট্রি' : 'Entry', price: entry, color: '#06b6d4' },
    { key: 'tp1', label: 'TP1', price: sug.takeProfit1, color: '#22c55e' },
    { key: 'tp2', label: 'TP2', price: sug.takeProfit2, color: '#22c55e' },
  ].sort((a, b) => a.price - b.price);
  const min = levels[0].price;
  const max = levels[levels.length - 1].price;
  const span = max - min || 1;
  const pos = (p: number) => 6 + ((p - min) / span) * 88;
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b0f19] px-4 py-3">
      <div className="text-[10px] font-extrabold text-slate-300 flex items-center gap-1 mb-1">
        <Ruler className="w-3 h-3" /> {isBn ? 'ট্রেড ম্যাপ — দামের সিঁড়ি' : 'Trade map — price ladder'}
      </div>
      <p className="text-[9px] text-slate-500 mb-3">
        {isBn ? 'লাভের দূরত্ব (সবুজ) ঝুঁকির দূরত্বের (লাল) চেয়ে বড় হলে ট্রেডটি লাভজনক।' : 'A trade is worthwhile when the reward distance (green) is larger than the risk distance (red).'}
      </p>
      <div className="relative h-16 mx-1">
        <div className="absolute top-1/2 left-0 right-0 h-1 -translate-y-1/2 rounded bg-slate-700" />
        {levels.map((l) => (
          <div key={l.key} className="absolute top-0 bottom-0 flex flex-col items-center justify-between" style={{ left: `${pos(l.price)}%`, transform: 'translateX(-50%)' }}>
            <div className="text-[9px] font-bold whitespace-nowrap" style={{ color: l.color }}>{l.label}</div>
            <div className="w-3 h-3 rounded-full border-2" style={{ background: l.color, borderColor: '#0a0a0a' }} />
            <div className="text-[9px] font-mono font-bold whitespace-nowrap" style={{ color: l.color }}>{fmt(l.price, precision)}</div>
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[9px] text-slate-500 mt-1">
        <span>{isBn ? '← কম দাম' : '← lower price'}</span>
        <span>{isBn ? 'বেশি দাম →' : 'higher price →'}</span>
      </div>
    </div>
  );
};

/** Collapsible plain-language guide to every indicator shown on the dashboard. */
const IndicatorGlossary: React.FC<{ isBn: boolean }> = ({ isBn }) => {
  const [open, setOpen] = useState(false);
  const items: { term: string; bn: string; en: string }[] = [
    { term: 'RSI', bn: 'দাম কত দ্রুত বাড়ছে/কমছে তা ০–১০০ স্কেলে মাপে। ৩০-এর নিচে = অতিরিক্ত বিক্রি (সস্তা), ৭০-এর উপরে = অতিরিক্ত কেনা (মহার্ঘ)।', en: 'Measures how fast price rises/falls on a 0–100 scale. Below 30 = oversold (cheap), above 70 = overbought (expensive).' },
    { term: 'EMA', bn: 'এক্সপোনেনশিয়াল মুভিং এভারেজ — সাম্প্রতিক দামকে বেশি গুরুত্ব দিয়ে গড় বের করে। ২০ > ৫০ > ২০০ হলে আপট্রেন্ড, উল্টো হলে ডাউনট্রেন্ড।', en: 'Exponential Moving Average — a trend line weighting recent prices more. 20 > 50 > 200 means uptrend; the reverse means downtrend.' },
    { term: 'MACD', bn: 'দুই EMA-এর পার্থক্য দিয়ে মোমেন্টাম দেখায়। হিস্টোগ্রাম পজিটিভ ও বাড়লে ক্রেতারা শক্তিশালী।', en: 'Shows momentum from the gap between two EMAs. A positive, rising histogram means buyers are strengthening.' },
    { term: 'Bollinger Bands', bn: 'দামের চারপাশে একটি ব্যান্ড। দাম নিচের ব্যান্ড ছুঁলে সস্তা, উপরের ব্যান্ড ছুঁলে মহার্ঘ বলে ধরা হয়।', en: 'A band around price. Touching the lower band suggests cheap; the upper band suggests expensive.' },
    { term: 'ATR', bn: 'গড় ভোলাটিলিটি — দাম সাধারণত কতটা ওঠানামা করে। স্টপ-লস কত দূরে রাখবেন তা ঠিক করতে সাহায্য করে।', en: 'Average True Range — how much price typically swings. Helps set a sensible stop-loss distance.' },
    { term: 'ADX', bn: 'ট্রেন্ড কত শক্তিশালী তা মাপে (দিক নয়)। ২৫-এর উপরে = শক্তিশালী ট্রেন্ড, ১৮-এর নিচে = এলোমেলো মার্কেট।', en: 'Measures trend strength (not direction). Above 25 = strong trend; below 18 = choppy market.' },
    { term: 'Stochastic', bn: 'দাম তার সাম্প্রতিক রেঞ্জের কোথায় আছে তা দেখায়। ২০-এর নিচে ওভারসোল্ড, ৮০-এর উপরে ওভারবট।', en: 'Shows where price sits in its recent range. Below 20 = oversold, above 80 = overbought.' },
    { term: 'Supertrend', bn: 'একটি ট্রেন্ড ফিল্টার। দাম লাইনের উপরে থাকলে সবুজ (আপট্রেন্ড), নিচে থাকলে লাল (ডাউনট্রেন্ড)।', en: 'A trend filter. Price above the line = green (uptrend); below = red (downtrend).' },
    { term: 'VWAP', bn: 'ভলিউম-ওয়েটেড গড় দাম — প্রতিষ্ঠানগুলোর বেঞ্চমার্ক। দাম এর উপরে থাকলে ক্রেতারা নিয়ন্ত্রণে।', en: 'Volume-Weighted Average Price — an institutional benchmark. Price above it means buyers are in control.' },
    { term: 'Divergence', bn: 'দাম নতুন লো/হাই বানালেও RSI বানাতে না পারলে সম্ভাব্য রিভার্সাল সংকেত।', en: 'When price makes a new low/high but RSI does not, a reversal may be near.' },
    { term: 'Donchian', bn: 'গত ২০ ক্যান্ডেলের হাই/লো চ্যানেল। দাম চ্যানেল ভাঙলে ব্রেকআউট সংকেত।', en: 'The high/low channel of the last 20 candles. A break of the channel signals a breakout.' },
    { term: 'Pivot Points', bn: 'আগের ক্যান্ডেল থেকে হিসাব করা সাপোর্ট (S) ও রেজিস্ট্যান্স (R) লেভেল — দাম কোথায় থামতে পারে।', en: 'Support (S) and resistance (R) levels computed from the prior candle — where price may pause.' },
    { term: 'Fibonacci', bn: 'সুইং-এর ০.৫–০.৬১৮ রিট্রেসমেন্ট জোন — পুলব্যাকে সম্ভাব্য এন্ট্রি এলাকা।', en: 'The 0.5–0.618 retracement zone of a swing — a potential entry area on pullbacks.' },
  ];
  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b0f19] overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-xs font-extrabold text-slate-200 hover:bg-slate-800/40 cursor-pointer"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#06b6d4]" />
          {isBn ? 'ইন্ডিকেটর সহজ গাইড — প্রতিটি সংকেতের মানে কী?' : 'Indicator guide — what does each signal mean?'}
        </span>
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {items.map((it) => (
            <div key={it.term} className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2">
              <div className="text-[11px] font-extrabold text-[#06b6d4] mb-0.5">{it.term}</div>
              <p className="text-[10px] leading-relaxed text-slate-300">{isBn ? it.bn : it.en}</p>
            </div>
          ))}
          <p className="sm:col-span-2 text-[9px] text-slate-500 leading-relaxed">
            {isBn ? 'এগুলো শিক্ষামূলক ব্যাখ্যা — কোনোটিই লাভের নিশ্চয়তা নয়। ট্রেড করার আগে নিজে যাচাই করুন ও রিস্ক ম্যানেজমেন্ট মানুন।' : 'These are educational explanations — none guarantees profit. Verify yourself and follow risk management before trading.'}
          </p>
        </div>
      )}
    </div>
  );
};

/** Human-readable labels for self-learning factor category keys. */
const LEARN_FACTOR_LABELS: Record<string, string> = {
  supertrend: 'Supertrend', emaStack: 'EMA Stack', ema200: 'EMA 200', macd: 'MACD',
  bb: 'Bollinger', support: 'Support', resistance: 'Resistance', adx: 'ADX',
  volume: 'Volume', pattern: 'Candle Pattern', fib: 'Fibonacci', stoch: 'Stochastic',
  donchian: 'Donchian', pivot: 'Pivots', vwap: 'VWAP', htf: 'Higher TF',
  fng: 'Fear & Greed', risk: 'Risk Sentiment', strength: 'Currency Strength',
  rsi: 'RSI', divergence: 'Divergence', other: 'Other',
};

/** Cumulative-R equity sparkline for the performance scorecard. */
/** The 3-pillar confluence: Technical + Fundamental + Sentiment at a glance. */
const ThreePillarPanel: React.FC<{ analysis: FullAnalysis; isBn: boolean }> = ({ analysis, isBn }) => {
  const sug = analysis.suggestion;
  const fund = analysis.fundamental;
  const sent = analysis.sentiment;
  const dir = sug.signal;
  const okCount = sug.checks.filter((c) => c.ok).length;
  const sideOf = (pred: (f: SignalFactor) => boolean) => {
    const f = sug.factors.find(pred);
    return f ? f.side : null;
  };
  const strengthSide = sideOf((f) => f.labelEn.includes('stronger across pairs'));
  const riskSide = sideOf((f) => f.labelEn.startsWith('Risk sentiment'));
  const fngSide = sideOf((f) => f.labelEn.startsWith('Crypto Fear & Greed'));
  const align = (side: string | null): 'ALIGNED' | 'CONFLICT' | 'NEUTRAL' =>
    side == null || dir === 'NEUTRAL' ? 'NEUTRAL' : side === dir ? 'ALIGNED' : 'CONFLICT';
  const techState = dir === 'NEUTRAL' ? 'WAIT' : okCount >= 4 ? 'ALIGNED' : 'MIXED';
  const fundState = fund?.newsBlackout.active ? 'BLOCKED' : align(strengthSide);
  const sentState = align(fngSide ?? riskSide);

  const stateStyle: Record<string, string> = {
    ALIGNED: 'bg-[#052e16] border-[#166534] text-[#22c55e]',
    CONFLICT: 'bg-[#4c0519] border-[#9f1239] text-[#f43f5e]',
    BLOCKED: 'bg-[#4c0519] border-[#9f1239] text-[#f43f5e]',
    MIXED: 'bg-[#451a03] border-[#92400e] text-[#f59e0b]',
    WAIT: 'bg-[#451a03] border-[#92400e] text-[#f59e0b]',
    NEUTRAL: 'bg-slate-800 border-slate-700 text-slate-400',
  };
  const stateLabel = (s: string) =>
    isBn
      ? s === 'ALIGNED' ? 'পক্ষে' : s === 'CONFLICT' ? 'বিপরীত' : s === 'BLOCKED' ? 'বন্ধ' : s === 'WAIT' ? 'অপেক্ষা' : s === 'MIXED' ? 'মিশ্র' : 'নিরপেক্ষ'
      : s === 'ALIGNED' ? 'Aligned' : s === 'CONFLICT' ? 'Conflict' : s === 'BLOCKED' ? 'Blocked' : s === 'WAIT' ? 'Wait' : s === 'MIXED' ? 'Mixed' : 'Neutral';

  const pillars = [
    { Icon: Activity, label: isBn ? 'টেকনিক্যাল' : 'Technical', state: techState, sub: `${okCount}/6` },
    { Icon: Globe2, label: isBn ? 'ফান্ডামেন্টাল' : 'Fundamental', state: fundState, sub: fund?.newsBlackout.active ? (isBn ? 'খবর' : 'News') : fund?.currencyStrength ? (isBn ? 'শক্তি' : 'Strength') : '—' },
    { Icon: Gauge, label: isBn ? 'সেন্টিমেন্ট' : 'Sentiment', state: sentState, sub: sent?.fearGreed ? 'F&G' : sent?.risk ? (isBn ? 'রিস্ক' : 'Risk') : '—' },
  ];

  const cs = fund?.currencyStrength;
  const risk = sent?.risk;
  const fng = sent?.fearGreed;

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2.5">
      <div className="text-[10px] font-extrabold text-slate-300 flex items-center gap-1 mb-1.5">
        <Layers className="w-3 h-3" /> {isBn ? 'ত্রি-স্তম্ভ বিশ্লেষণ' : 'Three-pillar analysis'}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {pillars.map((p) => (
          <div key={p.label} className={`rounded-md border px-2 py-1.5 text-center ${stateStyle[p.state]}`}>
            <p.Icon className="w-3.5 h-3.5 mx-auto mb-0.5" />
            <div className="text-[9px] font-bold leading-tight">{p.label}</div>
            <div className="text-[9px] font-extrabold">{stateLabel(p.state)}</div>
            <div className="text-[8px] font-mono font-bold">{p.sub}</div>
          </div>
        ))}
      </div>

      {/* Sentiment detail */}
      {fng && (
        <div className="mt-2 flex items-center justify-between text-[10px]">
          <span className="text-slate-400">{isBn ? 'ক্রিপ্টো ফিয়ার অ্যান্ড গ্রিড' : 'Crypto Fear & Greed'}</span>
          <span className={`font-mono font-bold ${fng.value <= 25 ? 'text-[#22c55e]' : fng.value >= 75 ? 'text-[#f43f5e]' : 'text-[#f59e0b]'}`}>
            {fng.value} · {fng.label}
          </span>
        </div>
      )}
      {risk && (
        <div className="mt-2 flex items-center justify-between text-[10px]">
          <span className="text-slate-400">{isBn ? 'রিস্ক সেন্টিমেন্ট (প্রক্সি)' : 'Risk sentiment (proxy)'}</span>
          <span className={`font-mono font-bold ${risk.label === 'RISK_ON' ? 'text-[#22c55e]' : risk.label === 'RISK_OFF' ? 'text-[#f43f5e]' : 'text-[#f59e0b]'}`}>
            {risk.score > 0 ? '+' : ''}{risk.score} · {risk.label}
          </span>
        </div>
      )}

      {/* Currency strength meter */}
      {cs && cs.base != null && cs.quote != null && (
        <div className="mt-2">
          <div className="flex items-center justify-between text-[10px] mb-1">
            <span className="text-slate-400">{isBn ? 'কারেন্সি শক্তি' : 'Currency strength'}</span>
            <span className="font-mono text-slate-500">{isBn ? `${cs.pairsUsed} পেয়ার` : `${cs.pairsUsed} pairs`}</span>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono">
            <span className="w-10 text-right text-slate-300">{analysis.asset.id.split('-')[0].toUpperCase()}</span>
            <div className="flex-1 h-2 rounded bg-slate-800 overflow-hidden">
              <div className={`h-full ${cs.base >= cs.quote ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} style={{ width: `${Math.min(100, Math.max(6, 50 + (cs.base - cs.quote) * 40))}%` }} />
            </div>
            <span className="w-10 text-slate-300">{analysis.asset.id.split('-')[1].toUpperCase()}</span>
          </div>
          <div className="flex justify-between text-[8px] text-slate-500 mt-0.5 font-mono">
            <span>{isBn ? 'র‍্যাঙ্ক' : 'rank'} {cs.baseRank ?? '—'}</span>
            <span>{isBn ? 'র‍্যাঙ্ক' : 'rank'} {cs.quoteRank ?? '—'}</span>
          </div>
        </div>
      )}

      <p className="text-[8px] text-slate-500 mt-1.5 leading-relaxed">
        {fng
          ? isBn ? 'ফিয়ার অ্যান্ড গ্রিড সূত্র: alternative.me · কন্ট্রারিয়ান ইঙ্গিত, নিশ্চয়তা নয়।' : 'Fear & Greed source: alternative.me · a contrarian hint, not a guarantee.'
          : isBn ? 'রিস্ক ও শক্তি মিটার ক্যাশে থাকা দাম থেকে গণনা করা প্রক্সি — COT রিপোর্ট নয়।' : 'Risk & strength meters are price-based proxies from cached data — not a COT report.'}
      </p>
    </div>
  );
};

/** Trading psychology reminder — discipline beats prediction. */
const DisciplineCard: React.FC<{ isBn: boolean }> = ({ isBn }) => (
  <div className="rounded-lg border border-[#155e75] bg-[#083344] px-3 py-2.5">
    <div className="text-[10px] font-extrabold text-[#06b6d4] flex items-center gap-1 mb-1">
      <ClipboardList className="w-3 h-3" /> {isBn ? 'ট্রেডিং সাইকোলজি ও পরিকল্পনা' : 'Trading psychology & plan'}
    </div>
    <ul className="text-[10px] leading-relaxed text-[#eae4d8] list-disc pl-4 space-y-0.5">
      <li>{isBn ? 'প্রতিটি ট্রেডের আগে প্ল্যান লিখুন — এন্ট্রি, স্টপ-লস, টার্গেট আগে থেকেই ঠিক করুন।' : 'Write a plan before every trade — entry, stop-loss and target decided in advance.'}</li>
      <li>{isBn ? 'লস পুষিয়ে নিতে তাড়াহুড়ো করে ট্রেড (রিভেঞ্জ ট্রেড) করবেন না।' : 'Never revenge-trade to recover a loss.'}</li>
      <li>{isBn ? 'লোভ ও ভয় নিয়ন্ত্রণে রাখুন — সিগন্যাল NEUTRAL হলে অপেক্ষা করাই ভালো ট্রেড।' : 'Control greed and fear — when the signal is NEUTRAL, waiting is the better trade.'}</li>
      <li>
        {isBn ? 'প্রতিটি ট্রেড জার্নালে লিপিবদ্ধ করুন — ' : 'Log every trade in your journal — '}
        <a href="/simulator" className="text-[#06b6d4] underline font-bold">{isBn ? 'পেপার ট্রেডিং জার্নাল' : 'Paper Trading Journal'}</a>
        {isBn ? ' এ ভুল চেনা যায়।' : ' helps you spot your mistakes.'}
      </li>
    </ul>
  </div>
);

const EquitySparkline: React.FC<{ curve: number[] }> = ({ curve }) => {
  if (curve.length < 2) return null;
  const w = 260;
  const h = 52;
  const pad = 4;
  const min = Math.min(0, ...curve);
  const max = Math.max(0, ...curve);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (curve.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - ((v - min) / span) * (h - pad * 2);
  const points = curve.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = curve[curve.length - 1];
  const up = last >= 0;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[52px]" preserveAspectRatio="none">
      <line x1={pad} y1={y(0)} x2={w - pad} y2={y(0)} stroke="#2a2a2a" strokeWidth="1" strokeDasharray="3 3" />
      <polyline points={points} fill="none" stroke={up ? '#16a34a' : '#e11d48'} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
};

/** Build a plain-text bilingual report for clipboard export. */
function buildReport(a: FullAnalysis, isBn: boolean): string {
  const s = a.suggestion;
  const p = a.asset.precision;
  const L: string[] = [];
  L.push(`Tradebd AI Market Analysis — ${a.asset.symbol} (${a.timeframe})`);
  L.push(new Date(a.at).toLocaleString());
  L.push(`${isBn ? 'সিগন্যাল' : 'Signal'}: ${s.signal} | ${isBn ? 'স্কোর' : 'Score'}: ${s.score}/100 | ${isBn ? 'কনফিডেন্স' : 'Confidence'}: ${s.confidence}`);
  L.push(`${isBn ? 'রেজিম' : 'Regime'}: ${a.snapshot.regime} | ${isBn ? 'সেশন' : 'Session'}: ${isBn ? a.snapshot.session.nameBn : a.snapshot.session.nameEn}`);
  if (s.signal !== 'NEUTRAL') {
    L.push(`${isBn ? 'এন্ট্রি' : 'Entry'}: ${fmt(s.entryLow, p)}–${fmt(s.entryHigh, p)} | SL: ${fmt(s.stopLoss, p)} | TP1: ${fmt(s.takeProfit1, p)} (+${s.riskReward}R) | TP2: ${fmt(s.takeProfit2, p)} (+${s.rr2}R)`);
  }
  L.push('');
  L.push(isBn ? s.reasonBn : s.reasonEn);
  L.push('');
  L.push(isBn ? 'ফ্যাক্টর:' : 'Factors:');
  s.factors.forEach((f) => L.push(`  [${f.side === 'BUY' ? '+' + f.weight : f.side === 'SELL' ? '−' + f.weight : '•'}] ${isBn ? f.labelBn : f.labelEn}`));
  L.push('');
  L.push(isBn ? s.managementBn : s.managementEn);
  L.push('');
  L.push(isBn ? 'শুধুমাত্র শিক্ষামূলক — আর্থিক পরামর্শ নয়। ১–২% এর বেশি রিস্ক নয়।' : 'Educational only — not financial advice. Risk no more than 1–2%.');
  return L.join('\n');
}

/* ------------------------------------------------------------------ */
/* Change-password modal                                               */
/* ------------------------------------------------------------------ */

const ChangePasswordModal: React.FC<{ auth: AnalysisAuth; onClose: () => void }> = ({ auth, onClose }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setResult(null);
    const r = await auth.changePassword(current, next, confirm);
    setResult(r);
    setBusy(false);
    if (r.ok) {
      setCurrent('');
      setNext('');
      setConfirm('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-700 bg-[#0b0f19] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-extrabold text-slate-100 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-300" />
            {isBn ? 'পাসওয়ার্ড পরিবর্তন' : 'Change password'}
          </h2>
          <button onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {auth.envManaged ? (
          <p className="text-[11px] text-amber-200 leading-relaxed rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5">
            {isBn
              ? 'পাসওয়ার্ডটি সার্ভারের environment variable দিয়ে নিয়ন্ত্রিত। .env ফাইলে ANALYSIS_ADMIN_PASSWORD / ANALYSIS_ADMIN_PASSWORD_HASH পরিবর্তন করে সার্ভার রিস্টার্ট করুন।'
              : 'The password is managed by server environment variables. Change ANALYSIS_ADMIN_PASSWORD / ANALYSIS_ADMIN_PASSWORD_HASH in the .env file and restart the server.'}
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-2.5">
            {[
              { label: isBn ? 'বর্তমান পাসওয়ার্ড' : 'Current password', value: current, set: setCurrent, auto: 'current-password' },
              { label: isBn ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'New password (min 8 chars)', value: next, set: setNext, auto: 'new-password' },
              { label: isBn ? 'নতুন পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm new password', value: confirm, set: setConfirm, auto: 'new-password' },
            ].map((f, i) => (
              <label key={i} className="flex flex-col gap-1">
                <span className="text-[10px] font-bold text-slate-400">{f.label}</span>
                <input
                  type="password"
                  value={f.value}
                  onChange={(e) => f.set(e.target.value)}
                  autoComplete={f.auto}
                  maxLength={200}
                  required
                  minLength={i === 0 ? undefined : 8}
                  className="min-h-[38px] rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </label>
            ))}
            {result && (
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] ${
                  result.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                }`}
              >
                {result.message}
              </div>
            )}
            <button
              type="submit"
              disabled={busy || !current || !next || !confirm}
              className="mt-1 min-h-[40px] rounded-lg bg-cyan-400 text-slate-950 text-xs font-extrabold hover:bg-cyan-300 disabled:opacity-60 cursor-pointer"
            >
              {busy ? (isBn ? 'অপেক্ষা করুন…' : 'Working…') : isBn ? 'পাসওয়ার্ড আপডেট করুন' : 'Update password'}
            </button>
            <p className="text-[9px] text-slate-500">
              {isBn ? 'আপডেটের পর অন্য সব সেশন লগআউট হয়ে যাবে।' : 'All other sessions will be logged out after the update.'}
            </p>
          </form>
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Position size calculator (risk-based)                               */
/* ------------------------------------------------------------------ */

const PositionCalculator: React.FC<{ analysis: FullAnalysis; settings: BrokerSettings }> = ({ analysis, settings }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const sug = analysis.suggestion;
  const [balance, setBalance] = useState(() => {
    try {
      return Number(localStorage.getItem('tb_calc_balance')) || 1000;
    } catch {
      return 1000;
    }
  });
  const [riskPct, setRiskPct] = useState(() => {
    try {
      return Number(localStorage.getItem('tb_calc_risk')) || 1;
    } catch {
      return 1;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('tb_calc_balance', String(balance));
      localStorage.setItem('tb_calc_risk', String(riskPct));
    } catch {
      // ignore
    }
  }, [balance, riskPct]);

  if (sug.signal === 'NEUTRAL' || sug.entryLow == null || sug.entryHigh == null || sug.stopLoss == null) return null;

  const entryMid = (sug.entryLow + sug.entryHigh) / 2;
  const distance = Math.abs(entryMid - sug.stopLoss);
  const riskAmount = (balance * riskPct) / 100;
  const units = distance > 0 ? riskAmount / distance : 0;
  const notional = units * entryMid;
  const p = analysis.asset.precision;

  // Broker risk-based lot size (contract size × quote→USD × stop distance).
  const bInfo = analysis.broker?.info ?? null;
  const isExness = settings.broker === 'exness';
  const bSymbol = bInfo ? bInfo.baseSymbol + (isExness ? (settings.exnessAccount === 'standard' ? 'm' : settings.exnessAccount === 'cent' ? 'c' : '') : settings.suffix) : '';
  const bContract = analysis.asset.category === 'crypto' ? 1 : analysis.asset.id === 'xau-usd' ? (isExness ? 100 : (settings.goldContract > 0 ? settings.goldContract : 100)) : analysis.asset.id === 'xag-usd' ? 5000 : 100000;
  const bMaxLot = isExness ? 200 : (settings.maxLot > 0 ? settings.maxLot : 100);
  const bMaxLotNight = isExness ? (analysis.asset.id === 'xau-usd' || analysis.asset.id === 'xag-usd' ? 20 : 60) : null;
  const bCrossApprox =
    analysis.asset.category !== 'crypto' &&
    !analysis.asset.id.endsWith('-usd') &&
    !analysis.asset.id.startsWith('usd-');
  let bLots: number | null = null;
  let bUsdPerLot = 0;
  let bCappedMax = false;
  let bCappedNight = false;
  if (bInfo && bInfo.quoteToUsd != null && distance > 0) {
    bUsdPerLot = distance * bContract * bInfo.quoteToUsd;
    if (bUsdPerLot > 0) {
      bLots = Number((Math.floor(riskAmount / bUsdPerLot / bInfo.lotStep + 1e-9) * bInfo.lotStep).toFixed(2));
      bCappedMax = bLots > bMaxLot;
      bCappedNight = bMaxLotNight != null && bLots > bMaxLotNight;
      if (bLots < bInfo.minLot) bLots = 0;
    }
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
      <h2 className="text-xs font-extrabold text-slate-200 flex items-center gap-2 mb-2.5">
        <Calculator className="w-4 h-4 text-cyan-300" />
        {isBn ? 'পজিশন সাইজ ক্যালকুলেটর' : 'Position size calculator'}
      </h2>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-bold text-slate-400">{isBn ? 'একাউন্ট ব্যালেন্স ($)' : 'Account balance ($)'}</span>
          <input
            type="number"
            min={1}
            value={balance}
            onChange={(e) => setBalance(Math.max(0, Number(e.target.value)))}
            className="min-h-[34px] rounded-lg bg-slate-900 border border-slate-700 px-3 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-bold text-slate-400">{isBn ? 'রিস্ক (%)' : 'Risk (%)'}</span>
          <input
            type="number"
            min={0.1}
            max={5}
            step={0.1}
            value={riskPct}
            onChange={(e) => setRiskPct(Math.min(5, Math.max(0.1, Number(e.target.value))))}
            className="min-h-[34px] rounded-lg bg-slate-900 border border-slate-700 px-3 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
          />
        </label>
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2 py-1.5">
          <div className="text-[9px] text-rose-300 font-bold">{isBn ? 'সর্বোচ্চ লস' : 'Max loss'}</div>
          <div className="text-xs font-mono font-bold text-slate-100">${riskAmount.toFixed(2)}</div>
        </div>
        <div className="rounded-lg bg-[#083344] border border-[#155e75] px-2 py-1.5">
          <div className="text-[9px] text-[#06b6d4] font-bold">{isBn ? 'ইউনিট সংখ্যা' : 'Units'}</div>
          <div className="text-xs font-mono font-bold text-slate-100">{units > 0 ? units.toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—'}</div>
        </div>
        <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-1.5">
          <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'পজিশন মূল্য' : 'Notional'}</div>
          <div className="text-xs font-mono font-bold text-slate-100">${notional > 0 ? notional.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'}</div>
        </div>
      </div>

      {bInfo && (
        <div className="mt-2.5 rounded-lg border border-[#155e75] bg-[#082f3a] px-3 py-2.5">
          <div className="text-[10px] font-extrabold text-[#06b6d4] flex items-center gap-1 mb-1">
            <Ruler className="w-3 h-3" />
            {isBn ? `${isExness ? 'Exness' : 'MT5'} লট সাইজ — ${bSymbol}` : `${isExness ? 'Exness' : 'MT5'} lot size — ${bSymbol}`}
          </div>
          {bLots != null ? (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-xl font-mono font-extrabold text-slate-100">{bLots.toFixed(2)}</span>
                <span className="text-[10px] font-bold text-slate-400">lot</span>
                <span className="ml-auto text-[9px] font-mono text-slate-400">
                  {isBn ? '১ lot-এ ঝুঁকি' : 'risk / 1 lot'}: ${bUsdPerLot.toFixed(2)}
                </span>
              </div>
              {bLots === 0 && (
                <p className="mt-1 text-[9px] font-bold text-amber-300">
                  {isBn
                    ? 'এই রিস্কে ন্যূনতম 0.01 lot-ও বেশি হয়ে যায় — ব্যালেন্স/রিস্ক বাড়ান অথবা স্টপ-লস কাছে আনুন। জোর করে বড় lot নেবেন না।'
                    : 'Even the minimum 0.01 lot exceeds this risk — raise balance/risk or tighten the stop. Do not force a bigger lot.'}
                </p>
              )}
              {bCappedNight && (
                <p className="mt-1 text-[9px] font-bold text-amber-300">
                  {isBn
                    ? `Exness রাতে (21:00–06:59 UTC) সর্বোচ্চ ${bMaxLotNight} lot — অর্ডার ছোট করুন বা দিনের সময়ে ট্রেড করুন।`
                    : `Exness night window (21:00–06:59 UTC) caps orders at ${bMaxLotNight} lots — split the order or trade in the day window.`}
                </p>
              )}
              {bCappedMax && (
                <p className="mt-1 text-[9px] font-bold text-amber-300">
                  {isBn
                    ? `সর্বোচ্চ অর্ডার ${bMaxLot} lot — অর্ডার ছোট করুন বা একাধিক অর্ডারে ভাগ করুন।`
                    : `Orders are capped at ${bMaxLot} lots — reduce the order or split it into several.`}
                </p>
              )}
              {isExness && settings.exnessAccount === 'cent' && (
                <p className="mt-1 text-[9px] text-slate-400">
                  {isBn
                    ? 'সেন্ট অ্যাকাউন্ট: MT5 ব্যালেন্স সেন্টে (USC) দেখায় — উপরে USD ব্যালেন্স দিন (সেন্ট ÷ ১০০)। এখানে lot-ই মূল হিসাব।'
                    : 'Cent account: MT5 shows the balance in cents (USC) — enter the USD balance above (cents ÷ 100). The lot figure is what matters.'}
                </p>
              )}
              {bCrossApprox && (
                <p className="mt-1 text-[9px] text-slate-500">
                  {isBn ? 'ক্রস পেয়ার — quote→USD রেট আনুমানিক; অর্ডারের আগে MT5-এ মার্জিন/লট যাচাই করুন।' : 'Cross pair — quote→USD rate is approximate; verify margin/lot in MT5 before ordering.'}
                </p>
              )}
            </>
          ) : (
            <p className="text-[9px] text-slate-400">
              {isBn ? 'এই পেয়ারের quote→USD রেট এখন অজানা — MT5-এর ক্যালকুলেটরে লট যাচাই করুন।' : 'Quote→USD rate unavailable for this pair — verify the lot in the MT5 calculator.'}
            </p>
          )}
          <div className="mt-1.5 text-[8px] font-mono text-slate-500">
            {isBn ? '১ lot' : '1 lot'} = {bContract.toLocaleString()} {analysis.asset.category === 'crypto' ? (isBn ? 'কয়েন' : 'coin') : analysis.asset.id === 'xau-usd' || analysis.asset.id === 'xag-usd' ? (isBn ? 'ট্রয় আউন্স' : 'troy oz') : (isBn ? 'ইউনিট (বেস)' : 'units (base)')}
            {' · '}pip {bInfo.pipSize}{bInfo.pipValueUsd != null ? ` ≈ $${bInfo.pipValueUsd}/lot` : ''} · min {bInfo.minLot}
          </div>
        </div>
      )}

      <p className="mt-2 text-[9px] text-slate-500 leading-relaxed">
        {isBn
          ? `এন্ট্রি ${fmt(entryMid, p)} থেকে স্টপ-লস ${fmt(sug.stopLoss, p)} পর্যন্ত দূরত্বের ভিত্তিতে হিসাব। লিভারেজ/ফি হিসাবে ধরা হয়নি — শিক্ষামূলক।`
          : `Based on the distance from entry ${fmt(entryMid, p)} to stop-loss ${fmt(sug.stopLoss, p)}. Leverage/fees not included — educational.`}
      </p>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Authenticated dashboard                                             */
/* ------------------------------------------------------------------ */

export const AnalysisDashboard: React.FC<{ auth: AnalysisAuth; onAskAgent?: (pair: string, tf: string) => void }> = ({ auth, onAskAgent }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const { authFetch } = auth; // stable callback — safe in effect deps

  const [assets, setAssets] = useState<AnalysisAssetMeta[]>([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState('btc-usdt');
  const [timeframe, setTimeframe] = useState<string>('1h');
  const [scanCategory, setScanCategory] = useState<'watchlist' | 'crypto' | 'forex' | 'all'>('watchlist');
  const [assetFilter, setAssetFilter] = useState('');

  const [scanItems, setScanItems] = useState<ScanItem[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [scanLoading, setScanLoading] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScanAt, setLastScanAt] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(AUTO_SCAN_SECONDS);

  const [detail, setDetail] = useState<FullAnalysis | null>(null);
  const [backtest, setBacktest] = useState<BacktestResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [performance, setPerformance] = useState<PerformanceStats | null>(null);
  const [learning, setLearning] = useState<LearningSummary | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'BUY' | 'SELL' | 'NEUTRAL'>('ALL');
  const [brokerSettings, setBrokerSettings] = useState<BrokerSettings>(() => {
    try {
      const v = localStorage.getItem('tb_broker_settings');
      if (v) return { ...DEFAULT_BROKER_SETTINGS, ...(JSON.parse(v) as Partial<BrokerSettings>) };
    } catch {
      // ignore
    }
    return { ...DEFAULT_BROKER_SETTINGS };
  });
  useEffect(() => {
    try {
      localStorage.setItem('tb_broker_settings', JSON.stringify(brokerSettings));
    } catch {
      // ignore
    }
  }, [brokerSettings]);
  const [specSettings, setSpecSettings] = useState<SpecSettings>(() => {
    try {
      const v = localStorage.getItem('tb_spec_settings');
      if (v) return { ...DEFAULT_SPEC_SETTINGS, ...(JSON.parse(v) as Partial<SpecSettings>) };
    } catch {
      // ignore
    }
    return { ...DEFAULT_SPEC_SETTINGS };
  });
  useEffect(() => {
    try {
      localStorage.setItem('tb_spec_settings', JSON.stringify(specSettings));
    } catch {
      // ignore
    }
  }, [specSettings]);
  const patchSpecSettings = useCallback((patch: Partial<SpecSettings>) => setSpecSettings((prev) => ({ ...prev, ...patch })), []);
  // ফরেক্স বট ট্যাব: false = বিদ্যমান মার্কেট অ্যানালাইসিস, true = আলাদা ফরেক্স বট।
  const [showChangePw, setShowChangePw] = useState(false);
  const [sessionLeft, setSessionLeft] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const requestSeq = useRef(0);

  // Live tick overlay: animates the demo feed between server refreshes and
  // exposes the streaming price for the header badge.
  const live = useLiveAnalysis(detail);

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) || null;
  const precision = detail?.asset.precision ?? selectedAsset?.precision ?? 2;

  const loadHistory = useCallback(async () => {
    try {
      const res = await authFetch('/api/analysis/history');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.history)) setHistory(json.history);
        if (json.performance) setPerformance(json.performance);
      }
    } catch {
      // history is non-critical (or session expired — hook handles it)
    }
    try {
      const res = await authFetch('/api/analysis/learning');
      if (res.ok) {
        const json = await res.json();
        if (json.learning?.summary) setLearning(json.learning.summary);
      }
    } catch {
      // learning state is non-critical
    }
  }, [authFetch]);

  const loadScan = useCallback(
    async (tf: string) => {
      setScanLoading(true);
      setScanError(null);
      try {
        const res = await authFetch(`/api/analysis/scan?tf=${encodeURIComponent(tf)}&category=${encodeURIComponent(scanCategory)}`);
        const json = await res.json();
        if (!res.ok || json.status !== 'success') {
          throw new Error(json.error || 'Scan failed');
        }
        setScanItems(json.items || []);
        setAiEnabled(Boolean(json.aiEnabled));
        setLastScanAt(json.at || Date.now());
        setCountdown(AUTO_SCAN_SECONDS);
      } catch (err: any) {
        if (err?.message === 'AUTH_REQUIRED') return;
        setScanError(
          isBn
            ? 'মার্কেট স্ক্যান করা যায়নি। আবার চেষ্টা করুন।'
            : 'Market scan failed. Please try again.'
        );
      } finally {
        setScanLoading(false);
      }
    },
    [isBn, authFetch, scanCategory]
  );

  const loadDetail = useCallback(
    async (assetId: string, tf: string, force: boolean) => {
      const seq = ++requestSeq.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const specQs = `&riskPct=${specSettings.riskPct}&maxDay=${specSettings.maxTradesPerDay}&maxWeek=${specSettings.maxTradesPerWeek}&gold=${specSettings.goldModuleEnabled ? 1 : 0}&tz=${specSettings.strategyTz}`;
        const res = await authFetch(
          `/api/analysis/analyze?asset=${encodeURIComponent(assetId)}&tf=${encodeURIComponent(tf)}&broker=${brokerSettings.broker}${specQs}${force ? '&force=1' : ''}`
        );
        const json = await res.json();
        if (seq !== requestSeq.current) return; // stale response
        if (!res.ok || json.status !== 'success') {
          throw new Error(json.error || 'Analysis failed');
        }
        setDetail(json.analysis);
        if (!json.cached) loadHistory();
        // Best-effort empirical edge (walk-forward backtest), never blocks the analysis.
        authFetch(`/api/analysis/backtest?asset=${encodeURIComponent(assetId)}&tf=${encodeURIComponent(tf)}`)
          .then((r) => r.json())
          .then((b) => { if (seq === requestSeq.current && b.backtest) setBacktest(b.backtest); })
          .catch(() => {});
      } catch (err: any) {
        if (seq !== requestSeq.current || err?.message === 'AUTH_REQUIRED') return;
        setDetailError(
          isBn ? 'বিশ্লেষণ লোড করা যায়নি। আবার চেষ্টা করুন।' : 'Could not load the analysis. Please retry.'
        );
      } finally {
        if (seq === requestSeq.current) setDetailLoading(false);
      }
    },
    [isBn, loadHistory, authFetch, brokerSettings.broker, specSettings]
  );

  // Initial metadata load
  useEffect(() => {
    (async () => {
      try {
        const res = await authFetch('/api/analysis/assets');
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.assets)) setAssets(json.assets);
          setAiEnabled(Boolean(json.aiEnabled));
        }
      } catch {
        // scan/detail will surface errors
      }
    })();
    loadHistory();
  }, [loadHistory, authFetch]);

  // High-chance pairs: refresh on mount + every auto-scan so the best pairs are
  // always surfaced ("প্রতিবার সাজেস্ট").
  const loadTop = useCallback(
    async (tf: string) => {
      try {
        const res = await authFetch(`/api/analysis/top?tf=${encodeURIComponent(tf)}&limit=5`);
        const json = await res.json();
        if (res.ok && json.status === 'success') setOpportunities(json.opportunities || []);
      } catch {
        // non-critical: keep the previous list
      }
    },
    [authFetch]
  );

  // Auto-scan on mount + every 5 minutes; also refresh the open detail
  useEffect(() => {
    loadScan(timeframe);
    loadDetail(selectedAssetId, timeframe, false);
    loadTop(timeframe);
    const timer = setInterval(() => {
      loadScan(timeframe);
      loadDetail(selectedAssetId, timeframe, false);
      loadTop(timeframe);
    }, AUTO_SCAN_SECONDS * 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeframe, selectedAssetId, scanCategory, brokerSettings.broker]);

  // Real (non-simulated) feeds: force-refresh the open analysis every minute so
  // the chart tracks the exchange with fresh candles (no fabricated ticks). The
  // server's per-decision AI explanation cache keeps this from multiplying
  // Gemini calls. Simulated feeds are animated locally by useLiveAnalysis.
  useEffect(() => {
    if (!detail || detail.dataSource !== 'live') return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      loadDetail(selectedAssetId, timeframe, true);
    }, 60_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.dataSource, selectedAssetId, timeframe]);

  // 1-second countdown clock (scan, cooldown, session expiry, candle close)
  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
      setCooldown((c) => (c > 0 ? c - 1 : 0));
      setNow(Date.now());
      if (auth.expiresAt) setSessionLeft(Math.max(0, Math.ceil((auth.expiresAt - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [auth.expiresAt]);

  // Auto-refresh the detail the moment the current candle closes (opt-in).
  // Uses the live overlay's next-close time so a locally rolled demo candle
  // doesn't trigger repeated server refreshes.
  useEffect(() => {
    if (!autoRefresh || !detail || detailLoading || cooldown > 0) return;
    const nextClose = live?.nextCandleAt ?? detail.nextCandleAt;
    if (now >= nextClose) {
      setCooldown(REFRESH_COOLDOWN_SECONDS);
      loadDetail(selectedAssetId, timeframe, true);
    }
  }, [now, autoRefresh, detail, live?.nextCandleAt, detailLoading, cooldown, selectedAssetId, timeframe, loadDetail]);

  const handleManualRefresh = () => {
    if (cooldown > 0 || detailLoading) return;
    setCooldown(REFRESH_COOLDOWN_SECONDS);
    loadDetail(selectedAssetId, timeframe, true);
    loadScan(timeframe);
  };

  const handleCopyReport = async () => {
    if (!detail) return;
    const text = buildReport(detail, isBn);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handleSelectScanCard = (id: string) => {
    setSelectedAssetId(id);
    if (id === selectedAssetId) loadDetail(id, timeframe, false);
    const el = document.getElementById('analysis-detail');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleClearHistory = async () => {
    const ok = window.confirm(
      isBn ? 'সব বিশ্লেষণের ইতিহাস মুছে ফেলবেন?' : 'Clear the entire analysis history?'
    );
    if (!ok) return;
    try {
      const res = await authFetch('/api/analysis/history/clear', { method: 'POST' });
      if (res.ok) {
        setHistory([]);
        setPerformance(null);
        loadHistory();
      }
    } catch {
      // session expiry handled by hook
    }
  };

  // Export the trade journal as CSV (opens cleanly in Google Sheets / Excel).
  const handleExportCsv = () => {
    const header = ['Date', 'Symbol', 'Timeframe', 'Signal', 'Confidence', 'Price', 'StopLoss', 'TP1', 'TP2', 'Outcome', 'ResultSource', 'R'];
    const lines = [header];
    for (const h of history) {
      const rr1 = h.rr1 ?? h.riskReward ?? 2;
      const rr2 = h.rr2 ?? 3;
      const r = h.outcome === 'SL' ? -1 : h.outcome === 'TP1' ? 0.5 * rr1 : h.outcome === 'TP2' ? 0.5 * rr1 + 0.5 * rr2 : '';
      lines.push([
        new Date(h.at).toISOString(),
        h.symbol,
        h.timeframe,
        h.signal,
        h.confidence,
        String(h.price),
        h.stopLoss != null ? String(h.stopLoss) : '',
        h.takeProfit1 != null ? String(h.takeProfit1) : '',
        h.takeProfit2 != null ? String(h.takeProfit2) : '',
        h.outcome ?? '',
        h.outcomeSource === 'manual' ? 'manual' : 'auto',
        String(r),
      ]);
    }
    const csv = lines.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tradebd-journal-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);
  const handleFeedback = async (id: string, result: 'WIN' | 'LOSS' | 'CLEAR') => {
    setFeedbackBusy(id);
    try {
      const res = await authFetch('/api/analysis/history/feedback', {
        method: 'POST',
        body: JSON.stringify({ id, result }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json.learning?.summary) setLearning(json.learning.summary);
        await loadHistory();
      }
    } catch {
      // session expiry handled by hook
    } finally {
      setFeedbackBusy(null);
    }
  };

  const handleResetLearning = async () => {
    const ok = window.confirm(
      isBn
        ? 'ইঞ্জিনের শেখা সব তথ্য মুছে ফেলবেন? নতুন ফলাফল থেকে আবার শিখবে।'
        : 'Reset everything the engine has learned? It will learn again from new outcomes.'
    );
    if (!ok) return;
    try {
      const res = await authFetch('/api/analysis/learning/reset', { method: 'POST' });
      if (res.ok) {
        setLearning(null);
        loadHistory();
      }
    } catch {
      // session expiry handled by hook
    }
  };

  const mm = Math.floor(countdown / 60);
  const ss = String(countdown % 60).padStart(2, '0');
  const sessMm = sessionLeft != null ? Math.floor(sessionLeft / 60) : null;
  const sessSs = sessionLeft != null ? String(sessionLeft % 60).padStart(2, '0') : null;
  const anySimulated = scanItems.some((i) => i.dataSource === 'simulated');

  // Top picks: the 3 strongest actionable signals in the current scan.
  const topPickIds = new Set(
    scanItems
      .filter((i) => i.signal === 'BUY' || i.signal === 'SELL')
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, 3)
      .map((i) => i.asset.id),
  );

  // Plain-language insights distilled from what the engine has learned.
  const learningInsights = (() => {
    if (!learning || learning.samples === 0) return [] as { kind: 'up' | 'down' | 'pair'; text: string }[];
    const out: { kind: 'up' | 'down' | 'pair'; text: string }[] = [];
    const fLabel = (k: string) => {
      const [cat, side] = k.split(':');
      return `${LEARN_FACTOR_LABELS[cat] ?? cat} (${side})`;
    };
    const factors = learning.factors.filter((f) => f.n >= 8 && f.winRate != null);
    if (factors.length > 0) {
      const best = [...factors].sort((a, b) => (b.winRate ?? 0) - (a.winRate ?? 0))[0];
      const worst = [...factors].sort((a, b) => (a.winRate ?? 0) - (b.winRate ?? 0))[0];
      if ((best.winRate ?? 0) >= 60) {
        out.push({ kind: 'up', text: isBn ? `${fLabel(best.key)} সবচেয়ে ভালো কাজ করছে — ${best.winRate}% জয় (${best.n}টি নমুনা)` : `${fLabel(best.key)} works best — ${best.winRate}% wins (${best.n} samples)` });
      }
      if ((worst.winRate ?? 100) <= 40 && worst.key !== best.key) {
        out.push({ kind: 'down', text: isBn ? `${fLabel(worst.key)} দুর্বল — ${worst.winRate}% জয়; ইঞ্জিন এর ওজন কমিয়েছে` : `${fLabel(worst.key)} is weak — ${worst.winRate}% wins; the engine reduced its weight` });
      }
    }
    const pairs = learning.assets.filter((a) => a.n >= 8 && a.winRate != null);
    if (pairs.length > 0) {
      const bestP = [...pairs].sort((a, b) => (b.winRate ?? 0) - (a.winRate ?? 0))[0];
      if ((bestP.winRate ?? 0) >= 60) {
        out.push({ kind: 'pair', text: isBn ? `${bestP.key.replace('|', ' · ')} পেয়ার/টাইমফ্রেমে ভালো ফল — ${bestP.winRate}% জয় (${bestP.n}টি)` : `Strong on ${bestP.key.replace('|', ' · ')} — ${bestP.winRate}% wins (${bestP.n})` });
      }
    }
    return out;
  })();

  const sug = detail?.suggestion;
  const snap = detail?.snapshot;
  const sStyle = signalStyles(sug?.signal || 'NEUTRAL');

  // History entry backing the currently displayed signal — target of the
  // prominent one-click feedback banner inside the signal card.
  const feedbackEntry = detail
    ? history.find((h) => h.id === detail.id) ??
      history.find(
        (h) =>
          h.assetId === detail.asset.id &&
          h.timeframe === detail.timeframe &&
          (h.signal === 'BUY' || h.signal === 'SELL'),
      )
    : undefined;
  const fbManualWin =
    feedbackEntry?.outcomeSource === 'manual' &&
    (feedbackEntry.outcome === 'TP1' || feedbackEntry.outcome === 'TP2');
  const fbManualLoss = feedbackEntry?.outcomeSource === 'manual' && feedbackEntry.outcome === 'SL';

  const confidenceLabel = (c: string) =>
    c === 'high' ? (isBn ? 'উচ্চ' : 'High') : c === 'medium' ? (isBn ? 'মাঝারি' : 'Medium') : isBn ? 'কম' : 'Low';

  const outcomeBadge = (o?: string, manual?: boolean) => {
    if (!o) return null;
    const map: Record<string, { cls: string; label: string; labelBn: string }> = {
      TP1: { cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40', label: 'TP1 ✓', labelBn: 'TP1 ✓' },
      TP2: { cls: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60', label: 'TP2 ✓✓', labelBn: 'TP2 ✓✓' },
      SL: { cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40', label: 'SL ✗', labelBn: 'SL ✗' },
      PENDING: { cls: 'bg-[#083344] text-[#06b6d4] border-[#155e75]', label: '…', labelBn: '…' },
      EXPIRED: { cls: 'bg-slate-800 text-slate-400 border-slate-700', label: 'EXP', labelBn: 'EXP' },
    };
    const m = map[o];
    if (!m) return null;
    return (
      <span
        className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded border shrink-0 ${m.cls}`}
        title={manual ? (isBn ? 'আপনার দেওয়া ফলাফল (ম্যানুয়াল)' : 'Your reported result (manual)') : undefined}
      >
        {manual ? '✍ ' : ''}{isBn ? m.labelBn : m.label}
      </span>
    );
  };

  const filteredHistory = history.filter((h) => historyFilter === 'ALL' || h.signal === historyFilter);

  return (
    <div className="flex flex-col gap-4 flex-1">
      {showChangePw && <ChangePasswordModal auth={auth} onClose={() => setShowChangePw(false)} />}

      {/* Risk warning — always visible */}
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <p className="text-[11px] sm:text-xs leading-relaxed text-amber-200">
          {isBn
            ? 'সতর্কতা: এটি কোনো আর্থিক পরামর্শ নয়। ট্রেডিংয়ে মূলধন হারানোর উচ্চ ঝুঁকি রয়েছে। এই সিগন্যাল শুধুমাত্র শিক্ষামূলক উদ্দেশ্যে — নিজের যাচাই ও রিস্ক ম্যানেজমেন্ট ছাড়া ট্রেড করবেন না।'
            : 'Warning: This is not financial advice. Trading involves high risk of loss. These signals are for educational purposes only — always do your own research and use strict risk management.'}
        </p>
      </div>

      {auth.warn && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200">
          {auth.warn}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
            <Radar className="w-5 h-5 text-cyan-300" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-100 flex items-center gap-2">
              {isBn ? 'এআই মার্কেট অ্যানালাইসিস' : 'AI Market Analysis'}
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-400/15 text-cyan-300 border border-cyan-500/40 tracking-wider">
                {isBn ? 'অটো-স্ক্যান' : 'AUTO-SCAN'}
              </span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#121212] text-[#a855f7] border border-[#2a2a2a] tracking-wider flex items-center gap-1">
                <Lock className="w-2.5 h-2.5" /> {isBn ? 'অ্যাডমিন' : 'ADMIN'}
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">
              {isBn
                ? 'এআই নিজে থেকে মার্কেট স্ক্যান করে ট্রেড সাজেশন তৈরি করে'
                : 'AI scans the market automatically and generates trade suggestions'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {onAskAgent && selectedAsset && (
            <button
              type="button"
              onClick={() => onAskAgent(selectedAsset.symbol, timeframe)}
              className="flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-[#a855f7]/15 border border-[#a855f7]/50 text-[#c084fc] hover:bg-[#a855f7]/25 transition"
              title={isBn ? 'এই পেয়ার/টাইমফ্রেম দিয়ে এজেন্টকে জিজ্ঞেস করুন' : 'Ask the agent about this pair/timeframe'}
            >
              <Sparkles className="w-3 h-3" />{isBn ? 'এজেন্টকে জিজ্ঞেস করুন' : 'Ask agent'}
            </button>
          )}
          <span
            className={`flex items-center gap-1.5 text-[10px] font-bold px-2 py-1 rounded-lg border ${
              aiEnabled
                ? 'bg-[#121212] text-[#a855f7] border-[#2a2a2a]'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
            title={aiEnabled ? 'Gemini AI engine active' : 'Deterministic rule engine (set GEMINI_API_KEY to enable AI)'}
          >
            {aiEnabled ? <Sparkles className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
            {aiEnabled ? (isBn ? 'জেমিনি এআই' : 'Gemini AI') : isBn ? 'রুল ইঞ্জিন' : 'Rule engine'}
          </span>
          <span
            className={`flex items-center gap-1.5 text-[10px] font-bold px-2 py-1 rounded-lg border ${
              anySimulated
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
            }`}
            title={
              anySimulated
                ? isBn
                  ? 'লাইভ ডেটা পাওয়া যায়নি — সিমুলেটেড শিক্ষামূলক ডেটা দেখানো হচ্ছে'
                  : 'Live data unreachable — showing simulated educational data'
                : 'Live market data'
            }
          >
            {anySimulated ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
            {anySimulated ? (isBn ? 'সিমুলেটেড ডেটা' : 'Simulated data') : isBn ? 'লাইভ ডেটা' : 'Live data'}
          </span>
          <span className="text-[10px] font-mono text-slate-400 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
            {isBn ? 'পরবর্তী স্ক্যান' : 'Next scan'} {mm}:{ss}
          </span>
          {sessMm != null && (
            <span
              className={`text-[10px] font-mono px-2 py-1 rounded-lg border ${
                sessionLeft != null && sessionLeft < 300
                  ? 'text-amber-300 bg-amber-500/10 border-amber-500/40'
                  : 'text-slate-400 bg-slate-900 border-slate-800'
              }`}
              title={isBn ? 'সেশনের মেয়াদ (নিষ্ক্রিয়তায় অটো-লগআউট)' : 'Session time left (idle auto-logout)'}
            >
              {isBn ? 'সেশন' : 'Session'} {sessMm}:{sessSs}
            </span>
          )}
          <button
            onClick={() => setShowChangePw(true)}
            className="flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:border-cyan-500/50 cursor-pointer"
            title={isBn ? 'পাসওয়ার্ড পরিবর্তন' : 'Change password'}
          >
            <KeyRound className="w-3 h-3" />
            {isBn ? 'পাসওয়ার্ড' : 'Password'}
          </button>
          <button
            onClick={auth.logout}
            className="flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
          >
            <LogOut className="w-3 h-3" />
            {isBn ? 'লগআউট' : 'Logout'}
          </button>
        </div>
      </div>

      {/* High-chance pairs — the best-ranked opportunities, refreshed every scan */}
      <div className="rounded-xl border border-[#2a2a2a] bg-[#0d0d0d] p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="flex items-center gap-1.5 text-xs font-extrabold text-slate-100">
            <Target className="w-4 h-4 text-[#f59e0b]" />
            {isBn ? 'শীর্ষ র‍্যাঙ্কের পেয়ার' : 'Top-ranked pairs'}
            {opportunities.length > 0 && (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[#f59e0b]/15 text-[#f59e0b] border border-[#f59e0b]/40">{opportunities.length}</span>
            )}
          </span>
          <span className="text-[9px] text-slate-500 flex items-center gap-1">
            <RefreshCw className="w-2.5 h-2.5" />
            {isBn ? 'প্রতি স্ক্যানে আপডেট' : 'updated every scan'}
          </span>
        </div>
        {opportunities.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            {isBn
              ? anySimulated
                ? 'এখন র‍্যাঙ্কযোগ্য পেয়ার নেই। গ্রহণযোগ্য লাইভ ডেটা এলে তালিকা আপডেট হবে।'
                : 'এখন শর্ত-পূরণ করা কোনো সেটআপ নেই — ইঞ্জিন অপেক্ষা করছে।'
              : anySimulated
                ? 'No ranked pairs right now. The list updates when acceptable live data is available.'
                : 'No qualifying setup right now; the engine is waiting.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {opportunities.map((o) => (
              <button
                key={o.asset.id}
                onClick={() => handleSelectScanCard(o.asset.id)}
                className="text-left rounded-lg border border-[#2a2a2a] bg-[#121212] hover:border-[#f59e0b]/50 p-2.5 transition-colors cursor-pointer"
                title={isBn ? o.reasonBn : o.reasonEn}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-100">{o.asset.symbol}</span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${o.signal === 'BUY' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : 'bg-rose-500/15 text-rose-300 border border-rose-500/40'}`}>
                    {o.signal === 'BUY' ? (isBn ? 'কিনুন' : 'BUY') : (isBn ? 'বেচুন' : 'SELL')}
                  </span>
                </div>
                <div className="flex items-end justify-between gap-2 mt-1.5">
                  <div>
                    <div className={`text-lg font-extrabold leading-none ${o.chance >= 75 ? 'text-emerald-300' : 'text-[#f59e0b]'}`}>{o.chance}/100</div>
                    <div className="text-[8px] text-slate-500 mt-0.5">{isBn ? 'র‍্যাঙ্ক স্কোর' : 'ranking score'} · {isBn ? (o.confidence === 'high' ? 'উচ্চ' : o.confidence === 'medium' ? 'মাঝারি' : 'কম') : o.confidence}</div>
                  </div>
                  <div className="text-right text-[9px] text-slate-400">
                    <div>{isBn ? 'দাম' : 'price'} <b className="text-slate-200">{o.price}</b></div>
                    {o.rrAfterCost != null && <div>RR <b className="text-emerald-300">{o.rrAfterCost.toFixed(2)}</b></div>}
                    {o.edge && <div className="text-slate-400">{o.edge.gate === 'INSUFFICIENT' ? (isBn ? 'এজ: তথ্য কম' : 'edge: insufficient data') : `${o.edge.expectancyR > 0 ? '+' : ''}${o.edge.expectancyR.toFixed(2)}R`}</div>}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
        <p className="text-[8px] text-slate-600 mt-2">
          {isBn ? 'র‍্যাঙ্ক স্কোর = সেটআপ মান + কস্ট-পরবর্তী RR + ঐতিহাসিক এজ + আস্থা। এটি জয়ের সম্ভাবনা বা নিশ্চয়তা নয়।' : 'Ranking score combines setup quality, cost-adjusted RR, historical edge and confidence. It is not a win probability or guarantee.'}
        </p>
      </div>

      {/* Timeframe selector */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] text-slate-400 font-semibold mr-1">{isBn ? 'টাইমফ্রেম:' : 'Timeframe:'}</span>
        {ANALYSIS_TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            onClick={() => setTimeframe(tf)}
            className={`min-h-[30px] px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              timeframe === tf
                ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/50'
            }`}
          >
            {tf}
          </button>
        ))}
        <select
          aria-label={isBn ? 'স্ক্যান ক্যাটাগরি' : 'Scan category'}
          value={scanCategory}
          onChange={(e) => setScanCategory(e.target.value as typeof scanCategory)}
          className="ml-auto min-h-[30px] bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
        >
          <option value="watchlist">{isBn ? 'ওয়াচলিস্ট' : 'Watchlist'}</option>
          <option value="crypto">{isBn ? 'ক্রিপ্টো' : 'Crypto'}</option>
          <option value="forex">{isBn ? 'সব ফরেক্স' : 'All forex'}</option>
          <option value="all">{isBn ? 'সব অ্যাসেট' : 'All assets'}</option>
        </select>
        <button
          onClick={() => loadScan(timeframe)}
          disabled={scanLoading}
          className="flex items-center gap-1.5 min-h-[30px] px-3 py-1 rounded-lg text-xs font-bold bg-slate-900 border border-slate-700 text-slate-200 hover:border-cyan-500/50 disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanLoading ? 'animate-spin' : ''}`} />
          {isBn ? 'স্ক্যান রিফ্রেশ' : 'Refresh scan'}
        </button>
      </div>

      {/* Auto-scan grid */}
      {scanError ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{scanError}</span>
          <button
            onClick={() => loadScan(timeframe)}
            className="px-3 py-1 rounded-lg bg-rose-400 text-slate-950 font-bold cursor-pointer"
          >
            {isBn ? 'আবার চেষ্টা' : 'Retry'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {scanLoading && scanItems.length === 0
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-[104px] rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
              ))
            : scanItems.map((item) => {
                const st = signalStyles(item.signal);
                const active = item.asset.id === selectedAssetId;
                return (
                  <button
                    key={item.asset.id}
                    onClick={() => handleSelectScanCard(item.asset.id)}
                    className={`text-left rounded-xl border px-3.5 py-3 transition-all cursor-pointer bg-[#0b0f19] hover:border-cyan-500/60 ${
                      active ? 'border-cyan-400/70 ring-1 ring-cyan-400/30' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-extrabold text-slate-100 truncate">{item.asset.symbol}</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase shrink-0">
                          {item.asset.category}
                        </span>
                        {topPickIds.has(item.asset.id) && (
                          <span
                            className="flex items-center gap-0.5 text-[8px] font-extrabold px-1.5 py-0.5 rounded bg-[#451a03] border border-amber-500/50 text-amber-300 shrink-0"
                            title={isBn ? 'এই স্ক্যানের সেরা ৩টি সিগন্যালের একটি (স্কোর অনুযায়ী)' : 'One of the top 3 signals in this scan (by score)'}
                          >
                            <Star className="w-2.5 h-2.5" />
                            {isBn ? 'সেরা' : 'TOP'}
                          </span>
                        )}
                      </div>
                      <span className={`flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${st.badge}`}>
                        <st.Icon className="w-3 h-3" />
                        {item.signal}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-100">
                        {fmt(item.price, item.asset.precision)}
                      </span>
                      <span className={`font-mono text-[11px] font-bold ${item.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {item.changePct >= 0 ? '+' : ''}
                        {item.changePct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        {isBn ? 'স্কোর' : 'Score'}:{' '}
                        <b className={st.text}>{item.score ?? '—'}</b>
                        <span className="ml-1.5">
                          {isBn ? 'কনফিডেন্স' : 'Conf'}: <b className={st.text}>{confidenceLabel(item.confidence)}</b>
                        </span>
                        {item.riskReward != null && (
                          <span className="ml-1.5">
                            R:R <b className="text-slate-200">1:{item.riskReward}</b>
                          </span>
                        )}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                    </div>
                  </button>
                );
              })}
        </div>
      )}

      {/* Detail section */}
      <div id="analysis-detail" className="flex flex-col gap-3 scroll-mt-20">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
            <input
              type="text"
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value)}
              placeholder={isBn ? 'পেয়ার খুঁজুন…' : 'Search pairs…'}
              aria-label={isBn ? 'পেয়ার খুঁজুন' : 'Search pairs'}
              className="min-h-[34px] w-36 sm:w-44 bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <select
            aria-label={isBn ? 'অ্যাসেট নির্বাচন' : 'Select asset'}
            value={selectedAssetId}
            onChange={(e) => setSelectedAssetId(e.target.value)}
            className="min-h-[34px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
          >
            {(() => {
              const base = assets.length ? assets : [{ id: 'btc-usdt', symbol: 'BTC/USDT', category: 'crypto' } as AnalysisAssetMeta];
              const q = assetFilter.trim().toLowerCase();
              const list = q
                ? base.filter((a) => a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || (a.nameBn || '').toLowerCase().includes(q))
                : base;
              const crypto = list.filter((a) => a.category === 'crypto');
              const forex = list.filter((a) => a.category === 'forex');
              return (
                <>
                  {crypto.length > 0 && (
                    <optgroup label={isBn ? 'ক্রিপ্টো' : 'Crypto'}>
                      {crypto.map((a) => (
                        <option key={a.id} value={a.id}>{a.symbol}</option>
                      ))}
                    </optgroup>
                  )}
                  {forex.length > 0 && (
                    <optgroup label={isBn ? 'ফরেক্স ও মেটাল' : 'Forex & Metals'}>
                      {forex.map((a) => (
                        <option key={a.id} value={a.id}>{a.symbol}</option>
                      ))}
                    </optgroup>
                  )}
                  {crypto.length === 0 && forex.length === 0 && (
                    <option value={selectedAssetId} disabled>
                      {isBn ? 'কোনো পেয়ার মেলেনি' : 'No pairs match'}
                    </option>
                  )}
                </>
              );
            })()}
          </select>
          <button
            onClick={handleManualRefresh}
            disabled={cooldown > 0 || detailLoading}
            className="flex items-center gap-1.5 min-h-[34px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-cyan-400 text-slate-950 hover:bg-cyan-300 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${detailLoading ? 'animate-spin' : ''}`} />
            {cooldown > 0
              ? `${isBn ? 'অপেক্ষা' : 'Wait'} ${cooldown}s`
              : isBn
                ? 'বিশ্লেষণ রিফ্রেশ'
                : 'Refresh analysis'}
          </button>
          {detail && (
            <button
              onClick={handleCopyReport}
              className="flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
              title={isBn ? 'সম্পূর্ণ রিপোর্ট কপি করুন' : 'Copy the full report'}
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'রিপোর্ট কপি' : 'Copy report'}
            </button>
          )}
          {detail && (
            <label className="flex items-center gap-1.5 min-h-[34px] px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-slate-900 border border-slate-700 text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-cyan-500 cursor-pointer"
              />
              {isBn ? 'ক্লোজে অটো-রিফ্রেশ' : 'Auto-refresh at close'}
            </label>
          )}
          {detail && live && (
            <span
              className={`flex items-center gap-1.5 min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-extrabold border ${
                live.price >= live.prevPrice
                  ? 'bg-[#052e16] border-[#166534] text-[#22c55e]'
                  : 'bg-[#4c0519] border-[#9f1239] text-[#f43f5e]'
              }`}
              title={
                detail.dataSource === 'simulated'
                  ? isBn
                    ? 'ডেমো ফিডে লাইভ টিক — প্রতি সেকেন্ডে দর আপডেট হচ্ছে'
                    : 'Live ticks on the demo feed — price updates every second'
                  : isBn
                    ? 'লাইভ এক্সচেঞ্জ ডেটা — প্রতি মিনিটে সার্ভার থেকে আপডেট'
                    : 'Live exchange data — refreshed from the server every minute'
              }
            >
              <span className="relative flex w-2 h-2">
                <span className={`absolute inline-flex w-full h-full rounded-full opacity-75 animate-ping ${detail.dataSource === 'simulated' ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                <span className={`relative inline-flex w-2 h-2 rounded-full ${detail.dataSource === 'simulated' ? 'bg-amber-400' : 'bg-emerald-400'}`} />
              </span>
              {detail.dataSource === 'simulated' ? (isBn ? 'ডেমো' : 'DEMO') : (isBn ? 'লাইভ' : 'LIVE')}
              <span className="tabular-nums">{fmt(live.price, precision)}</span>
              {live.price >= live.prevPrice ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
            </span>
          )}
          {detail && (
            <span
              className="flex items-center gap-1 min-h-[34px] px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-bold bg-slate-900 border border-slate-700 text-slate-300"
              title={isBn ? 'বর্তমান ক্যান্ডেল ক্লোজ হতে বাকি সময়' : 'Time until the current candle closes'}
            >
              <Clock className="w-3 h-3" />
              {(() => {
                const s = Math.max(0, Math.ceil(((live?.nextCandleAt ?? detail.nextCandleAt) - now) / 1000));
                return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
              })()}
            </span>
          )}
          {detail && (
            <span className="text-[10px] text-slate-500 font-mono">
              {isBn ? 'আপডেট:' : 'Updated:'} {new Date(live?.tickAt ?? detail.at).toLocaleTimeString()}
              {detail.snapshot?.dataQuality && (
                <span
                  className={`ml-2 px-1.5 py-0.5 rounded font-bold ${
                    detail.snapshot.dataQuality.freshness === 'FRESH'
                      ? 'bg-[#052e16] text-[#22c55e]'
                      : detail.snapshot.dataQuality.freshness === 'DELAYED'
                        ? 'bg-[#451a03] text-[#f59e0b]'
                        : 'bg-[#4c0519] text-[#f43f5e]'
                  }`}
                  title={isBn ? 'সিগন্যালটি কত তাজা ডেটার ভিত্তিতে তৈরি' : 'How fresh the data behind this signal is'}
                >
                  {isBn
                    ? detail.snapshot.dataQuality.freshness === 'FRESH'
                      ? 'তাজা ডেটা'
                      : detail.snapshot.dataQuality.freshness === 'DELAYED'
                        ? 'বিলম্বিত ডেটা'
                        : 'পুরনো ডেটা'
                    : detail.snapshot.dataQuality.freshness}
                </span>
              )}
              {detail.dataSource === 'live' && (
                <span className="ml-2 text-emerald-400" title={isBn ? 'যে উৎস থেকে লাইভ বাজার ডেটা আসছে' : 'Live market data source'}>
                  {isBn ? 'লাইভ উৎস: ' : 'live source: '}
                  {detail.dataNote === 'binance' ? 'Binance' : detail.dataNote === 'twelvedata' ? 'Twelve Data' : 'Yahoo Finance'}
                </span>
              )}
              {detail.dataSource === 'simulated' && (
                <span className="ml-2 text-amber-400">
                  {isBn
                    ? '(লাইভ ফিড পাওয়া যায়নি — সিমুলেটেড শিক্ষামূলক ডেটা, আসল বাজারদর নয়)'
                    : '(live feed unreachable — simulated educational data, not real market prices)'}
                </span>
              )}
            </span>
          )}
        </div>

        {detailError ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
            <span>{detailError}</span>
            <button
              onClick={() => loadDetail(selectedAssetId, timeframe, false)}
              className="px-3 py-1 rounded-lg bg-rose-400 text-slate-950 font-bold cursor-pointer"
            >
              {isBn ? 'আবার চেষ্টা' : 'Retry'}
            </button>
          </div>
        ) : detailLoading && !detail ? (
          <div className="h-[440px] rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
        ) : detail ? (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-3">
            {/* Chart — fed by the live tick overlay so it moves between server refreshes */}
            <AnalysisChart
              candles={live?.candles ?? detail.candles}
              series={live?.series ?? detail.series}
              levels={detail.snapshot.levels}
              suggestion={detail.suggestion}
              precision={detail.asset.precision}
              symbol={detail.asset.symbol}
              timeframe={detail.timeframe}
              fib={detail.snapshot.fib}
            />

            {/* Signal card */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
              {/* Plain-language summary — the easiest way to read the signal */}
              {sug && (
                <div className="rounded-lg bg-[#083344] border border-[#155e75] px-3 py-2.5">
                  <div className="text-[10px] font-extrabold text-[#06b6d4] flex items-center gap-1 mb-1">
                    <Sparkles className="w-3 h-3" /> {isBn ? 'সহজ ভাষায়' : 'In simple words'}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#eae4d8]">{isBn ? sug.plainBn : sug.plainEn}</p>
                </div>
              )}

              {/* High-impact news blackout — stand aside around economic releases */}
              {detail.fundamental?.newsBlackout.active && (
                <div className="rounded-lg border border-[#9f1239] bg-[#4c0519] px-3 py-2.5 text-[11px] leading-relaxed flex items-start gap-2 text-[#f43f5e]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <b>{isBn ? 'বড় খবরের উইন্ডো — এখন ট্রেড নয়।' : 'High-impact news window — no new trades now.'}</b>{' '}
                    {detail.fundamental.newsBlackout.title}
                    {detail.fundamental.newsBlackout.minutesUntil != null && (
                      <span className="font-mono">
                        {' '}({detail.fundamental.newsBlackout.minutesUntil >= 0
                          ? isBn ? `${detail.fundamental.newsBlackout.minutesUntil} মিনিট পরে` : `in ${detail.fundamental.newsBlackout.minutesUntil} min`
                          : isBn ? `${Math.abs(detail.fundamental.newsBlackout.minutesUntil)} মিনিট আগে প্রকাশিত` : `released ${Math.abs(detail.fundamental.newsBlackout.minutesUntil)} min ago`})
                      </span>
                    )}
                    {'. '}
                    {isBn
                      ? 'খবরের পর প্রথম ক্যান্ডেল ক্লোজ হওয়া পর্যন্ত অপেক্ষা করুন — স্প্রেড ও অস্থিরতা তখন বেশি থাকে।'
                      : 'Wait for the first candle to close after the release — spreads and volatility are elevated.'}
                    {detail.fundamental.newsBlackout.source === 'nfp-rule' && (
                      <span className="block text-[9px] text-slate-500 mt-0.5">
                        {isBn ? '(নির্ধারিত NFP সময়সূচি অনুযায়ী — লাইভ ক্যালেন্ডার পাওয়া যায়নি)' : '(from the scheduled NFP rule — live calendar unavailable)'}
                      </span>
                    )}
                  </span>
                </div>
              )}

              {/* Data-quality warning — honesty first: closed market, stale feed, bad tick */}
              {snap?.dataQuality && (snap.dataQuality.marketClosed || snap.dataQuality.freshness !== 'FRESH' || snap.dataQuality.spike) && (
                <div
                  className={`rounded-lg border px-3 py-2.5 text-[11px] leading-relaxed flex items-start gap-2 ${
                    snap.dataQuality.marketClosed || snap.dataQuality.freshness === 'STALE'
                      ? 'bg-[#4c0519] border-[#9f1239] text-[#f43f5e]'
                      : 'bg-[#451a03] border-[#92400e] text-[#f59e0b]'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {snap.dataQuality.marketClosed
                      ? isBn
                        ? 'মার্কেট এখন সাপ্তাহিক ছুটিতে বন্ধ — নতুন দর আসছে না। মার্কেট খোলার পর তাজা ডেটায় সিগন্যাল দেখুন।'
                        : 'The market is closed for the weekend — no fresh quotes are arriving. Check the signal on fresh data after it reopens.'
                      : snap.dataQuality.freshness === 'STALE'
                        ? isBn
                          ? `সর্বশেষ দর ${Math.round(snap.dataQuality.ageMinutes)} মিনিট পুরনো — ডেটা ফিড আপডেট হচ্ছে না। পুরনো দামে সিগন্যাল ভুল হতে পারে।`
                          : `The last quote is ${Math.round(snap.dataQuality.ageMinutes)} minutes old — the feed is not updating. Signals on stale prices can be wrong.`
                        : snap.dataQuality.freshness === 'DELAYED'
                          ? isBn
                            ? 'ডেটা ফিড বিলম্বিত — সিগন্যাল কিছুটা পুরনো দামের ভিত্তিতে তৈরি। বাড়তি সতর্ক থাকুন।'
                            : 'The data feed is delayed — the signal is based on slightly old prices. Be extra careful.'
                          : isBn
                            ? 'শেষ ক্যান্ডেলে অস্বাভাবিক প্রাইস স্পাইক — ভুল টিক হতে পারে। বাড়তি সতর্ক থাকুন।'
                            : 'Abnormal price spike in the last candle — it may be a bad tick. Be extra careful.'}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className={`inline-flex items-center gap-1.5 text-sm font-extrabold px-3 py-1.5 rounded-lg w-fit ${sStyle.solid}`}>
                    <sStyle.Icon className="w-4 h-4" />
                    {sug?.signal}
                  </span>
                  <div>
                    <div className="text-[10px] text-slate-400">{isBn ? 'কনফিডেন্স' : 'Confidence'}</div>
                    <div className={`text-xs font-extrabold ${sStyle.text}`}>{confidenceLabel(sug?.confidence || 'low')}</div>
                  </div>
                </div>
                {sug && <ScoreGauge score={sug.score} signal={sug.signal} isBn={isBn} />}
              </div>

              {/* Free AI consensus panel badge */}
              {detail?.aiPanel && detail.aiPanel.consensus !== 'NONE' && (
                <div
                  className={`flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1.5 rounded-lg w-fit ${
                    detail.aiPanel.consensus === 'VETO'
                      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
                      : detail.aiPanel.consensus === 'AGREE'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                  }`}
                  title={isBn ? detail.aiPanel.noteBn : detail.aiPanel.noteEn}
                >
                  <Brain className="w-3 h-3" />
                  {isBn ? 'AI প্যানেল' : 'AI panel'} · {detail.aiPanel.votes.length} {isBn ? 'মডেল' : 'models'} ·{' '}
                  {detail.aiPanel.consensus === 'VETO' ? (isBn ? 'ভেটো' : 'VETO') : detail.aiPanel.consensus === 'AGREE' ? (isBn ? 'একমত' : 'AGREE') : (isBn ? 'মিশ্র' : 'MIXED')}
                </div>
              )}
              {detail?.aiPanel?.consensus === 'NONE' && (
                <p className="text-[10px] text-amber-300 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2">
                  {isBn ? detail.aiPanel.noteBn : detail.aiPanel.noteEn}
                </p>
              )}
              {detail?.aiPanel && detail.aiPanel.votes.length > 0 && (
                <div className="rounded-lg border border-slate-800 bg-[#0d0d0d] p-2">
                  <p className="text-[10px] font-bold text-slate-300 mb-2">{isBn ? 'AI মতামত পাশাপাশি' : 'AI opinions side by side'}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {detail.aiPanel.votes.map((v, i) => (
                      <div key={i} className="rounded-lg border border-slate-800 bg-slate-900/40 p-2 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-[10px]"><span className="font-bold text-slate-300 capitalize">{v.provider}</span>
                          <span className={`font-bold ${v.signal === 'BUY' ? 'text-emerald-300' : v.signal === 'SELL' ? 'text-rose-300' : 'text-slate-400'}`}>{v.signal} · {isBn ? (v.confidence === 'high' ? 'উচ্চ' : v.confidence === 'medium' ? 'মাঝারি' : 'কম') : v.confidence}</span></div>
                        <p className="font-mono text-[9px] text-slate-500 break-all mt-1">{v.model}</p>
                        <p className="text-[10px] text-slate-300 whitespace-pre-wrap mt-1">{isBn ? v.reasonBn : v.reasonEn}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-[9px] text-slate-500 mt-2">{isBn ? detail.aiPanel.noteBn : detail.aiPanel.noteEn} {isBn ? 'সংখ্যা মিললেও ব্যাখ্যা ভুল হতে পারে।' : 'Matching numbers do not verify the explanation.'}</p>
                </div>
              )}

              {detail?.liquidityObservation && (
                <div className="rounded-lg border border-cyan-900/60 bg-cyan-950/10 p-2.5 text-[10px] text-slate-300">
                  <div className="font-bold text-cyan-200">{isBn ? 'সুইপ পর্যবেক্ষণ (পরীক্ষামূলক)' : 'Sweep observation (experimental)'}</div>
                  <p className="mt-1">
                    {detail.liquidityObservation.status === 'HIGH_REJECTION' ? (isBn ? 'আগের ২০ ক্যান্ডেলের উচ্চতা ছুঁয়ে নিচে বন্ধ; শক্তিশালী বিপরীত বডি।' : 'Wick above the prior 20-bar high, close back below with a strong bearish body.') :
                     detail.liquidityObservation.status === 'LOW_REJECTION' ? (isBn ? 'আগের ২০ ক্যান্ডেলের নিম্নতা ছুঁয়ে ওপরে বন্ধ; শক্তিশালী বিপরীত বডি।' : 'Wick below the prior 20-bar low, close back above with a strong bullish body.') :
                     detail.liquidityObservation.status === 'AMBIGUOUS' ? (isBn ? 'একই ক্যান্ডেলে দুই পাশ ভেঙেছে—দিক অস্পষ্ট।' : 'Both sides breached in one candle; direction is ambiguous.') :
                     detail.liquidityObservation.status === 'NONE' ? (isBn ? 'সর্বশেষ বন্ধ ক্যান্ডেলে রেঞ্জ-রিজেকশন নেই।' : 'No range rejection on the latest closed candle.') : (isBn ? 'রেঞ্জ ভেঙে ফিরেছে, তবে বডি নিশ্চিত নয়।' : 'Range breached and rejected, but body confirmation is absent.')}
                  </p>
                  <p className="text-slate-400 mt-1">{isBn ? 'আগের উচ্চ/নিম্ন' : 'Prior high/low'}: {detail.liquidityObservation.priorHigh} / {detail.liquidityObservation.priorLow} · {isBn ? 'বডি অনুপাত' : 'Body ratio'}: {detail.liquidityObservation.bodyRatio ?? '—'} · {new Date(detail.liquidityObservation.candleAt).toISOString().replace('T', ' ').replace('.000Z', ' UTC')}</p>
                  <p className="text-slate-500 mt-1">{isBn ? 'এটি শুধু ক্যান্ডেল-ভিত্তিক পর্যবেক্ষণ, আসল অর্ডার-ফ্লো নয়; সিগন্যাল বা অটো ট্রেড বদলায় না।' : 'Candle-based proxy, not actual order flow; does not change the signal or execute trades.'}</p>
                </div>
              )}

              {detail && 'liquidityObservation' in detail && !detail.liquidityObservation && <p className="text-[10px] text-slate-500">{isBn ? 'সুইপ পর্যবেক্ষণ অনুপলব্ধ: গ্রহণযোগ্য লাইভ ডেটা, বন্ধ ক্যান্ডেল বা ধারাবাহিক পর্যাপ্ত ইতিহাস নেই।' : 'Sweep observation unavailable: acceptable live data, closed candles or sufficient continuous history is missing.'}</p>}

              {/* P0 quality gate: DEMO protection + cost-adjusted RR + historical edge */}
              {detail?.quality && (
                <div className="flex flex-col gap-1 rounded-lg border border-slate-800 bg-[#0d0d0d] p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px] font-bold text-slate-400">{isBn ? 'মান-গেট (সততা)' : 'Quality gate'}</span>
                    {detail.quality.demoBlocked ? (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">{isBn ? 'ডেমো — ট্রেড নয়' : 'DEMO — no trade'}</span>
                    ) : detail.quality.blocked ? (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">{isBn ? 'ব্লকড' : 'BLOCKED'}</span>
                    ) : (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">{isBn ? 'উত্তীর্ণ' : 'PASS'}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[8px] text-slate-500">
                    {detail.quality.cost.rrAfterCost != null && (
                      <span>{isBn ? 'কস্ট-পরবর্তী RR' : 'RR after cost'}: <b className={detail.quality.cost.rrAfterCost >= 1.5 ? 'text-emerald-300' : 'text-rose-300'}>{detail.quality.cost.rrAfterCost.toFixed(2)}</b></span>
                    )}
                    {detail.quality.edge && (
                      <span>{isBn ? 'ঐতিহাসিক এজ' : 'Hist. edge'}: {detail.quality.edge.gate === 'INSUFFICIENT' ? <b className="text-amber-300">{isBn ? 'অপর্যাপ্ত তথ্য' : 'insufficient evidence'}</b> : <b className={detail.quality.edge.expectancyR > 0 ? 'text-emerald-300' : 'text-rose-300'}>{detail.quality.edge.expectancyR > 0 ? '+' : ''}{detail.quality.edge.expectancyR.toFixed(2)}R</b>} ({detail.quality.edge.trades} {isBn ? 'ট্রেড' : 'trades'}, {detail.quality.edge.gate})</span>
                    )}
                  </div>
                  {detail.quality.reasonsBn.length > 0 && (
                    <p className="text-[8px] text-slate-500">{isBn ? detail.quality.reasonsBn.join(' · ') : detail.quality.reasonsEn.join(' · ')}</p>
                  )}
                </div>
              )}

              {/* Regime + live session badges */}
              {snap && (
                <div className="flex flex-wrap gap-1.5 text-[9px] font-bold">
                  <span className={`px-2 py-1 rounded-full border ${regimeMeta(snap.regime, isBn).cls}`}>
                    {regimeMeta(snap.regime, isBn).label}
                  </span>
                  <span
                    className="px-2 py-1 rounded-full border border-slate-600 bg-slate-800/60 text-slate-300 flex items-center gap-1"
                    title={isBn ? snap.session.noteBn : snap.session.noteEn}
                  >
                    <Globe2 className="w-2.5 h-2.5" />
                    {isBn ? snap.session.nameBn : snap.session.nameEn}
                    <span className={`w-1.5 h-1.5 rounded-full ${snap.session.quality === 'HIGH' ? 'bg-emerald-500' : snap.session.quality === 'MEDIUM' ? 'bg-amber-500' : 'bg-slate-400'}`} />
                  </span>
                </div>
              )}

              {sug && sug.signal !== 'NEUTRAL' ? (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="col-span-2 rounded-lg bg-[#083344] border border-[#155e75] px-3 py-2">
                    <div className="text-[10px] text-[#06b6d4] font-bold flex items-center gap-1">
                      <Target className="w-3 h-3" /> {isBn ? 'এন্ট্রি জোন' : 'Entry zone'}
                    </div>
                    <div className="font-mono font-bold text-slate-100">
                      {fmt(sug.entryLow, precision)} – {fmt(sug.entryHigh, precision)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                    <div className="text-[10px] text-rose-300 font-bold flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> {isBn ? 'স্টপ লস' : 'Stop loss'}
                    </div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.stopLoss, precision)}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold">R:R</div>
                    <div className="font-mono font-bold text-slate-100">1:{sug.riskReward ?? '—'}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold flex items-center justify-between">
                      TP1 <span className="font-mono text-emerald-400">+{sug.riskReward ?? '—'}R</span>
                    </div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.takeProfit1, precision)}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold flex items-center justify-between">
                      TP2 <span className="font-mono text-emerald-400">+{sug.rr2 ?? '—'}R</span>
                    </div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.takeProfit2, precision)}</div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2.5 text-xs text-amber-200">
                  {isBn
                    ? 'এই মুহূর্তে পরিষ্কার সেটআপ নেই — ট্রেড না করাই ভালো সিদ্ধান্ত।'
                    : 'No clean setup right now — staying out is the better trade.'}
                </div>
              )}

              {/* Dual broker panel — Exness / MT5 toggle, symbol, session, settings */}
              {detail.broker && (() => {
                const isExness = brokerSettings.broker === 'exness';
                const usSummer = (() => { const d = new Date(now); const y = d.getUTCFullYear(); const nth = (m: number, n: number) => { const f = new Date(Date.UTC(y, m, 1)); const o = (7 - f.getUTCDay()) % 7; return Date.UTC(y, m, 1 + o + (n - 1) * 7); }; return now >= nth(2, 2) && now < nth(10, 1); })();
                const bOff = isExness ? 0 : (brokerSettings.serverOffset === 'auto' ? (usSummer ? 3 : 2) : brokerSettings.serverOffset);
                const bSym = detail.broker.info.baseSymbol + (isExness ? (brokerSettings.exnessAccount === 'standard' ? 'm' : brokerSettings.exnessAccount === 'cent' ? 'c' : '') : brokerSettings.suffix);
                const bContract = detail.asset.category === 'crypto' ? 1 : detail.asset.id === 'xau-usd' ? (isExness ? 100 : (brokerSettings.goldContract > 0 ? brokerSettings.goldContract : 100)) : detail.asset.id === 'xag-usd' ? 5000 : 100000;
                const bMaxLot = isExness ? 200 : (brokerSettings.maxLot > 0 ? brokerSettings.maxLot : 100);
                const bMaxNight = isExness ? (detail.asset.id === 'xau-usd' || detail.asset.id === 'xag-usd' ? 20 : 60) : null;
                const bServerTime = new Date(now + bOff * 3600000).toISOString().slice(11, 16);
                const setB = (patch: Partial<BrokerSettings>) => setBrokerSettings((prev) => ({ ...prev, ...patch }));
                const sess = detail.broker.session;
                return (
                <div className="rounded-lg border border-[#155e75] bg-[#082f3a] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-1">
                      <Ruler className="w-3 h-3 text-[#06b6d4]" />
                      <button onClick={() => setB({ broker: 'exness' })} className={`text-[9px] font-extrabold px-2 py-0.5 rounded border cursor-pointer ${isExness ? 'bg-[#155e75] border-cyan-400 text-cyan-100' : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'}`}>Exness</button>
                      <button onClick={() => setB({ broker: 'mt5' })} className={`text-[9px] font-extrabold px-2 py-0.5 rounded border cursor-pointer ${!isExness ? 'bg-[#155e75] border-cyan-400 text-cyan-100' : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'}`}>{isBn ? 'MT5 (অন্য)' : 'MT5 (other)'}</button>
                    </div>
                    <span className={`text-[8px] font-extrabold px-1.5 py-0.5 rounded border ${
                      sess.state === 'OPEN' ? 'bg-[#052e16] border-emerald-500/50 text-emerald-300'
                      : sess.state === 'ROLLOVER' ? 'bg-[#451a03] border-amber-500/50 text-amber-300'
                      : 'bg-[#4c0519] border-rose-500/50 text-rose-300'
                    }`}>
                      {sess.state === 'OPEN' ? (isBn ? 'খোলা' : 'OPEN')
                        : sess.state === 'ROLLOVER' ? (isBn ? 'রোলওভার' : 'ROLLOVER')
                        : sess.state === 'DAILY_BREAK' ? (isBn ? 'দৈনিক বিরতি' : 'DAILY BREAK')
                        : (isBn ? 'বন্ধ' : 'CLOSED')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-xs font-extrabold text-slate-100">{bSym}</span>
                    <button
                      onClick={() => navigator.clipboard?.writeText(bSym).catch(() => {})}
                      title={isBn ? 'সিম্বল কপি করুন' : 'Copy symbol'}
                      className="p-1 rounded text-slate-500 hover:text-cyan-300 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <span className="ml-auto text-[9px] font-mono text-slate-400">{isBn ? 'সার্ভার' : 'server'} {bServerTime} (GMT{bOff >= 0 ? '+' : ''}{bOff})</span>
                  </div>
                  {isExness ? (
                    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                      <span className="text-[8px] font-bold text-slate-500">{isBn ? 'অ্যাকাউন্ট টাইপ' : 'Account type'}</span>
                      <select
                        aria-label={isBn ? 'Exness অ্যাকাউন্ট টাইপ' : 'Exness account type'}
                        value={brokerSettings.exnessAccount}
                        onChange={(e) => setB({ exnessAccount: e.target.value as ExnessAccount })}
                        className="min-h-[26px] bg-slate-900 border border-slate-700 rounded-md px-2 py-0.5 text-[10px] font-bold text-slate-200 focus:outline-none focus:border-cyan-500 cursor-pointer"
                      >
                        <option value="standard">Standard (m)</option>
                        <option value="cent">Standard Cent (c)</option>
                        <option value="pro">Pro / Raw / Zero</option>
                      </select>
                      <span className="text-[8px] text-slate-500">{isBn ? 'সার্ভার UTC+0 · গোল্ড ১০০ আউন্স' : 'server UTC+0 · gold 100 oz'}</span>
                    </div>
                  ) : (
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[8px] font-bold text-slate-500">{isBn ? 'সিম্বল সাফিক্স' : 'Symbol suffix'}</span>
                        <input
                          value={brokerSettings.suffix}
                          onChange={(e) => setB({ suffix: e.target.value.slice(0, 12) })}
                          placeholder={isBn ? 'যেমন m / .a / খালি' : 'e.g. m / .a / empty'}
                          className="min-h-[26px] rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[8px] font-bold text-slate-500">{isBn ? 'সার্ভার অফসেট (GMT)' : 'Server offset (GMT)'}</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number" min={-12} max={14}
                            disabled={brokerSettings.serverOffset === 'auto'}
                            value={brokerSettings.serverOffset === 'auto' ? bOff : brokerSettings.serverOffset}
                            onChange={(e) => setB({ serverOffset: Number(e.target.value) })}
                            className="min-h-[26px] w-14 rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                          />
                          <label className="flex items-center gap-1 text-[8px] text-slate-400 cursor-pointer">
                            <input type="checkbox" checked={brokerSettings.serverOffset === 'auto'} onChange={(e) => setB({ serverOffset: e.target.checked ? 'auto' : bOff })} className="accent-cyan-500" /> Auto
                          </label>
                        </div>
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[8px] font-bold text-slate-500">{isBn ? 'গোল্ড কন্ট্রাক্ট (আউন্স/lot)' : 'Gold contract (oz/lot)'}</span>
                        <input
                          type="number" min={1}
                          value={brokerSettings.goldContract}
                          onChange={(e) => setB({ goldContract: Math.max(1, Number(e.target.value)) })}
                          className="min-h-[26px] rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[8px] font-bold text-slate-500">{isBn ? 'সর্বোচ্চ lot' : 'Max lot'}</span>
                        <input
                          type="number" min={0.01} step={0.01}
                          value={brokerSettings.maxLot}
                          onChange={(e) => setB({ maxLot: Math.max(0.01, Number(e.target.value)) })}
                          className="min-h-[26px] rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
                        />
                      </label>
                    </div>
                  )}
                  <p className="mt-1.5 text-[9px] leading-relaxed text-slate-400">{isBn ? sess.noteBn : sess.noteEn}</p>
                  <div className="mt-1 text-[8px] font-mono text-slate-500">
                    {isBn ? '১ lot' : '1 lot'} = {bContract.toLocaleString()} · min {detail.broker.info.minLot} · {isBn ? 'সর্বোচ্চ' : 'max'} {bMaxLot}{bMaxNight != null ? ` / ${isBn ? 'রাতে' : 'night'} ${bMaxNight}` : ''}
                    {sess.summer ? (isBn ? ' · গ্রীষ্মকালীন সময়সূচি' : ' · summer schedule') : (isBn ? ' · শীতকালীন সময়সূচি' : ' · winter schedule')}
                  </div>
                  <p className="mt-1 text-[8px] text-slate-500">{isExness ? (isBn ? 'Exness প্রিসেট: সিম্বল m/c/pro, সার্ভার UTC+0, গোল্ড ১০০ আউন্স, দিনে ২০০ / রাতে ২০ (মেটাল) lot।' : 'Exness preset: m/c/pro symbols, UTC+0 server, gold 100 oz, 200 day / 20 night (metals) lots.') : (isBn ? 'আপনার ব্রোকারের MT5 স্পেসিফিকেশন অনুযায়ী সাফিক্স/কন্ট্রাক্ট/অফসেট মিলিয়ে নিন।' : 'Match suffix/contract/offset to your broker’s MT5 specification.')}</p>
                </div>
                );
              })()}

              {/* Break-even reminder once TP1 has been reached on this signal */}
              {feedbackEntry?.outcome === 'TP1' && (
                <div className="rounded-lg border border-[#155e75] bg-[#083344] px-3 py-2.5 text-[11px] leading-relaxed text-[#06b6d4] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <b>{isBn ? 'TP1 হিট হয়েছে — অর্ধেক লাভ তুলুন।' : 'TP1 hit — take half profit.'}</b>{' '}
                    {isBn
                      ? 'বাকি পজিশনের স্টপ-লস এন্ট্রি দামে (ব্রেক-ইভন) সরিয়ে দিন — এখন ট্রেডটি ঝুঁকিমুক্ত, TP2-এর জন্য রাখুন।'
                      : 'Move the stop-loss on the remaining position to your entry price (break-even) — the trade is now risk-free; let it run to TP2.'}
                  </span>
                </div>
              )}

              {/* One-click trade feedback — prominent, right under the trade levels */}
              {sug && sug.signal !== 'NEUTRAL' && feedbackEntry && (
                <div className="rounded-lg border-2 border-[#7e22ce] bg-[#170b2b] px-3 py-3">
                  <div className="text-[11px] font-extrabold text-[#c084fc] flex items-center gap-1.5 mb-2">
                    <Brain className="w-3.5 h-3.5" />
                    {isBn ? 'ট্রেড করেছেন? ফলাফল এক ক্লিকে জানান' : 'Took this trade? Report the result in one click'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      disabled={feedbackBusy === feedbackEntry.id}
                      onClick={() => handleFeedback(feedbackEntry.id, 'WIN')}
                      title={isBn ? 'ট্রেড সফল হয়েছে (TP হিট) — ইঞ্জিন সাথে সাথে শিখবে' : 'Trade was successful (TP hit) — the engine learns instantly'}
                      className={`min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg border-2 text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50 ${
                        fbManualWin
                          ? 'bg-[#064e3b] border-emerald-400 text-emerald-200'
                          : 'bg-[#052e16] border-emerald-700 text-emerald-300 hover:bg-[#064e3b] hover:border-emerald-500'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {isBn ? 'সফল হয়েছে' : 'Successful'}
                    </button>
                    <button
                      disabled={feedbackBusy === feedbackEntry.id}
                      onClick={() => handleFeedback(feedbackEntry.id, 'LOSS')}
                      title={isBn ? 'ট্রেড ব্যর্থ হয়েছে (SL হিট) — ইঞ্জিন সাথে সাথে শিখবে' : 'Trade failed (SL hit) — the engine learns instantly'}
                      className={`min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg border-2 text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50 ${
                        fbManualLoss
                          ? 'bg-[#881337] border-rose-400 text-rose-200'
                          : 'bg-[#4c0519] border-rose-800 text-rose-300 hover:bg-[#881337] hover:border-rose-500'
                      }`}
                    >
                      <X className="w-4 h-4" />
                      {isBn ? 'ব্যর্থ হয়েছে' : 'Failed'}
                    </button>
                  </div>
                  {feedbackEntry.outcomeSource === 'manual' ? (
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-slate-200">
                        ✍ {isBn
                          ? `আপনার ফলাফল: ${fbManualWin ? 'সফল ✅' : 'ব্যর্থ ❌'} — ইঞ্জিন শিখেছে`
                          : `Your result: ${fbManualWin ? 'win ✅' : 'loss ❌'} — engine learned it`}
                      </span>
                      <button
                        disabled={feedbackBusy === feedbackEntry.id}
                        onClick={() => handleFeedback(feedbackEntry.id, 'CLEAR')}
                        title={isBn ? 'আপনার দেওয়া ফলাফল মুছে দিন' : 'Remove your reported result'}
                        className="flex items-center gap-1 px-2 py-1 rounded-md border border-slate-600 bg-slate-800 text-[10px] font-bold text-slate-300 hover:text-rose-300 hover:border-rose-500/50 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        {isBn ? 'মুছুন' : 'Undo'}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2 text-[9px] leading-relaxed text-slate-400">
                      {isBn
                        ? 'আপনার আসল ট্রেডের ফলাফল ইঞ্জিনকে সাথে সাথে শেখায় — পরের সাজেশন আরও নির্ভুল হয়। ভুল ক্লিক হলে মুছে দিতে পারবেন।'
                        : 'Your real trade result teaches the engine instantly — future suggestions get sharper. You can undo a mistaken click.'}
                    </p>
                  )}
                </div>
              )}

              {/* Setup-quality checklist — six plain conditions at a glance */}
              {sug && sug.checks && sug.checks.length > 0 && (
                <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-extrabold text-slate-300 flex items-center gap-1">
                      <ClipboardList className="w-3 h-3" /> {isBn ? 'সেটআপ চেকলিস্ট' : 'Setup checklist'}
                    </span>
                    <span className="text-[10px] font-mono font-bold text-slate-400">
                      {sug.checks.filter((c) => c.ok).length}/{sug.checks.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {sug.checks.map((c) => (
                      <div
                        key={c.id}
                        title={isBn ? c.detailBn : c.detailEn}
                        className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-bold border ${
                          c.ok
                            ? 'bg-[#052e16] border-[#166534] text-[#22c55e]'
                            : 'bg-[#4c0519] border-[#9f1239] text-[#f43f5e]'
                        }`}
                      >
                        <span className="text-xs leading-none">{c.ok ? '✓' : '✗'}</span>
                        {isBn ? c.labelBn : c.labelEn}
                      </div>
                    ))}
                  </div>
                  <p className="text-[9px] text-slate-500 mt-1.5 leading-relaxed">
                    {isBn
                      ? '✓ = শর্তটি ট্রেডের পক্ষে। ৬টির মধ্যে ৪টি মিললে তবেই আস্থা "উচ্চ" ধরা হয়।'
                      : '✓ = condition supports the trade. "High" confidence needs at least 4 of 6.'}
                  </p>
                </div>
              )}

              {/* Accuracy verification — where every number comes from */}
              {snap && (
                <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2.5">
                  <div className="text-[10px] font-extrabold text-slate-300 flex items-center gap-1 mb-1.5">
                    <ShieldCheck className="w-3 h-3" /> {isBn ? 'নির্ভুলতা যাচাই' : 'Accuracy checks'}
                  </div>
                  <div className="flex flex-col gap-1 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{isBn ? 'ডেটার তাজা-ভাব' : 'Data freshness'}</span>
                      <span
                        className={`font-bold ${
                          snap.dataQuality?.freshness === 'FRESH'
                            ? 'text-[#22c55e]'
                            : snap.dataQuality?.freshness === 'DELAYED'
                              ? 'text-[#f59e0b]'
                              : 'text-[#f43f5e]'
                        }`}
                      >
                        {snap.dataQuality
                          ? isBn
                            ? snap.dataQuality.freshness === 'FRESH'
                              ? 'তাজা'
                              : snap.dataQuality.freshness === 'DELAYED'
                                ? 'বিলম্বিত'
                                : 'পুরনো'
                            : snap.dataQuality.freshness
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{isBn ? 'সর্বশেষ ক্যান্ডেল' : 'Last candle'}</span>
                      <span className="font-mono text-slate-300">
                        {snap.dataQuality ? new Date(snap.dataQuality.lastCandleAt).toLocaleString(isBn ? 'bn-BD' : 'en-GB') : '—'}
                      </span>
                    </div>
                    {snap.dataQuality && snap.dataQuality.gaps > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">{isBn ? 'ডেটা ফিডে ফাঁক' : 'Feed gaps'}</span>
                        <span className="font-mono text-[#f59e0b]">{snap.dataQuality.gaps}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{isBn ? 'লেভেল ও স্কোরের উৎস' : 'Levels & score source'}</span>
                      <span className="font-bold text-[#22c55e]">{isBn ? 'রুল ইঞ্জিন (নির্ণায়ক গণনা)' : 'Rule engine (deterministic)'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{isBn ? 'AI ব্যাখ্যা' : 'AI explanation'}</span>
                      <span className={`font-bold ${(detail?.engine === 'gemini' || detail?.engine === 'ai') ? 'text-[#22c55e]' : 'text-slate-400'}`}>
                        {(detail?.engine === 'gemini' || detail?.engine === 'ai')
                          ? isBn
                            ? 'সংখ্যার আনুমানিক মিল পরীক্ষা'
                            : 'Numeric consistency checked'
                          : isBn
                            ? 'ব্যবহৃত হয়নি (রুল টেক্সট)'
                            : 'Not used (rule text)'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[9px] text-slate-500 mt-1.5 leading-relaxed">
                    {isBn
                      ? 'ট্রেডের লেভেল প্রোগ্রাম থেকে আসে। AI ব্যাখ্যার সংখ্যা মিলিয়ে দেখা হয়, তবে ভুল বা বানানো তথ্য পুরোপুরি আটকানোর নিশ্চয়তা নেই।'
                      : 'Trade levels come from the program. AI explanation numbers are checked for consistency, but mistakes or invented claims may still slip through.'}
                  </p>
                </div>
              )}

              {/* Three-pillar confluence + sentiment/strength detail */}
              {detail.fundamental && detail.sentiment && (
                <ThreePillarPanel analysis={detail} isBn={isBn} />
              )}

              {/* Trading psychology & discipline */}
              <DisciplineCard isBn={isBn} />

              {/* Indicator chips */}
              {snap && (
                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    RSI <b className="text-[#e879f9]">{snap.rsi != null ? snap.rsi.toFixed(1) : '—'}</b>
                  </span>
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    MACD{' '}
                    <b className={snap.macdHist != null && snap.macdHist >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {snap.macdHist != null ? snap.macdHist.toFixed(precision) : '—'}
                    </b>
                  </span>
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    ATR <b className="text-slate-100">{snap.atr != null ? snap.atr.toFixed(precision) : '—'}</b>
                  </span>
                  <span
                    className={`px-2 py-1 rounded ${
                      snap.adx == null
                        ? 'bg-slate-800 text-slate-300'
                        : snap.adx >= 25
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : snap.adx < 18
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                    }`}
                    title={isBn ? 'ADX: ট্রেন্ডের শক্তি (২৫+ শক্তিশালী, ১৮-এর নিচে এলোমেলো)' : 'ADX: trend strength (25+ strong, below 18 choppy)'}
                  >
                    ADX <b>{snap.adx != null ? snap.adx.toFixed(0) : '—'}</b>
                  </span>
                  {snap.volumeRatio != null && (
                    <span
                      className={`px-2 py-1 rounded ${snap.volumeRatio >= 1.5 ? 'bg-[#042f2e] text-[#06b6d4]' : 'bg-slate-800 text-slate-300'}`}
                      title={isBn ? 'শেষ ক্যান্ডেলের ভলিউম vs ২০-ক্যান্ডেল গড়' : 'Last candle volume vs 20-candle average'}
                    >
                      VOL <b>{snap.volumeRatio.toFixed(1)}×</b>
                    </span>
                  )}
                  <span
                    className={`px-2 py-1 rounded ${
                      snap.trend === 'UP'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : snap.trend === 'DOWN'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {isBn ? 'ট্রেন্ড' : 'Trend'}{' '}
                    <b>{snap.trend === 'UP' ? (isBn ? 'ঊর্ধ্বমুখী' : 'UP') : snap.trend === 'DOWN' ? (isBn ? 'নিম্নমুখী' : 'DOWN') : isBn ? 'মিশ্র' : 'MIXED'}</b>
                  </span>
                  {snap.htf && (
                    <span
                      className={`px-2 py-1 rounded flex items-center gap-1 ${
                        snap.htf.trend === 'UP'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : snap.htf.trend === 'DOWN'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                      title={isBn ? 'বড় টাইমফ্রেমের ট্রেন্ড (কনফ্লুয়েন্স)' : 'Higher-timeframe trend (confluence)'}
                    >
                      <Layers className="w-2.5 h-2.5" />
                      {snap.htf.timeframe}{' '}
                      <b>{snap.htf.trend === 'UP' ? '↑' : snap.htf.trend === 'DOWN' ? '↓' : '↔'}</b>
                    </span>
                  )}
                  {snap.pattern && (
                    <span
                      className={`px-2 py-1 rounded flex items-center gap-1 ${
                        snap.pattern.bias === 'BULLISH'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : snap.pattern.bias === 'BEARISH'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                      title={isBn ? 'সর্বশেষ ক্যান্ডেলস্টিক প্যাটার্ন' : 'Latest candlestick pattern'}
                    >
                      <CandlestickChart className="w-2.5 h-2.5" />
                      {isBn ? snap.pattern.nameBn : snap.pattern.nameEn}
                    </span>
                  )}
                  {snap.stochK != null && (
                    <span
                      className={`px-2 py-1 rounded ${
                        snap.stochK < 20
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : snap.stochK > 80
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-slate-800 text-slate-300'
                      }`}
                      title={isBn ? 'স্টোকাস্টিক %K (২০-এর নিচে ওভারসোল্ড, ৮০-এর উপরে ওভারবট)' : 'Stochastic %K (below 20 oversold, above 80 overbought)'}
                    >
                      STOCH <b>{snap.stochK.toFixed(0)}</b>
                    </span>
                  )}
                  {snap.divergence && (
                    <span
                      className={`px-2 py-1 rounded font-bold ${
                        snap.divergence.type === 'BULLISH' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                      title={isBn ? 'RSI ডাইভারজেন্স — সম্ভাব্য রিভার্সাল সংকেত' : 'RSI divergence — potential reversal signal'}
                    >
                      {isBn ? 'ডাইভারজেন্স' : 'Divergence'} {snap.divergence.type === 'BULLISH' ? '↑' : '↓'}
                    </span>
                  )}
                  {snap.donchian && snap.donchian.breakout && (
                    <span
                      className={`px-2 py-1 rounded ${
                        snap.donchian.breakout === 'UP' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                      title={isBn ? '২০-ক্যান্ডেল ডনচিয়ান চ্যানেল ব্রেকআউট' : '20-candle Donchian channel breakout'}
                    >
                      {isBn ? 'ব্রেকআউট' : 'Breakout'} {snap.donchian.breakout === 'UP' ? '↑' : '↓'}
                    </span>
                  )}
                  {snap.supertrend && (
                    <span
                      className={`px-2 py-1 rounded font-bold ${
                        snap.supertrend.direction === 'UP' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                      title={isBn ? 'সুপারট্রেন্ড (১০,৩) — ট্রেন্ড ফিল্টার। সবুজ = আপট্রেন্ড, লাল = ডাউনট্রেন্ড' : 'Supertrend (10,3) trend filter. Green = uptrend, red = downtrend'}
                    >
                      {isBn ? 'সুপারট্রেন্ড' : 'Supertrend'} {snap.supertrend.direction === 'UP' ? '↑' : '↓'}
                    </span>
                  )}
                  {snap.vwap != null && (
                    <span
                      className={`px-2 py-1 rounded ${
                        snap.price > snap.vwap ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                      title={isBn ? 'VWAP — ভলিউম-ওয়েটেড গড় দাম। দাম এর উপরে থাকলে ক্রেতারা শক্তিশালী' : 'VWAP — volume-weighted average price. Above it, buyers are in control'}
                    >
                      VWAP {fmt(snap.vwap, precision)}
                    </span>
                  )}
                </div>
              )}

              {/* Reasons — Bengali + English */}
              {sug && (
                <div className="flex flex-col gap-2 text-[11px] leading-relaxed">
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-slate-200">
                    <span className="text-[9px] font-bold text-cyan-300 block mb-0.5">বাংলা</span>
                    {sug.reasonBn}
                  </div>
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-slate-300">
                    <span className="text-[9px] font-bold text-cyan-300 block mb-0.5">ENGLISH</span>
                    {sug.reasonEn}
                  </div>
                </div>
              )}

              {/* Transparent factor breakdown */}
              {sug && sug.factors && sug.factors.length > 0 && (
                <FactorBreakdown factors={sug.factors} isBn={isBn} />
              )}

              {/* Trade management plan */}
              {sug && sug.signal !== 'NEUTRAL' && (
                <div className="rounded-lg bg-[#121212] border border-[#2a2a2a] px-3 py-2 text-[10px] leading-relaxed text-[#a855f7]">
                  <span className="font-bold flex items-center gap-1 mb-0.5 text-[#a855f7]">
                    <ClipboardList className="w-3 h-3" /> {isBn ? 'ট্রেড ম্যানেজমেন্ট প্ল্যান' : 'Trade management plan'}
                  </span>
                  {isBn ? sug.managementBn : sug.managementEn}
                </div>
              )}

              <p className="text-[9px] text-slate-500 mt-auto">
                {(detail.engine === 'gemini' || detail.engine === 'ai')
                  ? isBn
                    ? 'AI প্যানেল (আংশিক যাচাই) · গণনা: রুল ইঞ্জিন · ভুল হতে পারে'
                    : 'AI panel (partially checked) · Rule-engine math · Errors possible'
                  : isBn
                    ? 'রুল-বেসড ইঞ্জিন দ্বারা বিশ্লেষিত · শিক্ষামূলক'
                    : 'Analyzed by rule-based engine · Educational'}
              </p>
            </div>
          </div>
        ) : null}

        {/* Visual trade map — price ladder */}
        {sug && <TradeLadder sug={sug} precision={precision} isBn={isBn} />}

        {/* Empirical edge — walk-forward backtest of the rule engine */}
        {backtest && (
          <div className="rounded-xl border border-slate-800 bg-[#0d0d0d] p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#38bdf8]" />
                {isBn ? 'ব্যাকটেস্ট এজ (ওয়াক-ফরওয়ার্ড)' : 'Backtest edge (walk-forward)'}
              </span>
              <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${backtest.dataSource === 'simulated' ? 'bg-amber-500/15 text-amber-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
                {backtest.dataSource === 'simulated' ? (isBn ? 'ডেমো ডেটা' : 'DEMO data') : (isBn ? 'লাইভ ডেটা' : 'LIVE data')}
              </span>
            </div>
            {backtest.trades < 30 || (backtest.methodVersion === 2 && (backtest.gapSkipped ?? 0) > 0) ? (
              <p className="text-[10px] text-slate-500">{isBn ? backtest.noteBn : backtest.noteEn}</p>
            ) : (
              <>
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div>
                    <div className={`text-sm font-bold ${backtest.winRate >= 0.5 ? 'text-emerald-300' : 'text-rose-300'}`}>{(backtest.winRate * 100).toFixed(0)}%</div>
                    <div className="text-[8px] text-slate-500">{isBn ? 'উইন রেট' : 'Win rate'}</div>
                  </div>
                  <div>
                    <div className={`text-sm font-bold ${backtest.expectancyR > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{backtest.expectancyR > 0 ? '+' : ''}{backtest.expectancyR.toFixed(2)}R</div>
                    <div className="text-[8px] text-slate-500">{isBn ? 'এক্সপেক্টেন্সি' : 'Expectancy'}</div>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-200">{backtest.profitFactor != null ? backtest.profitFactor.toFixed(2) : '—'}</div>
                    <div className="text-[8px] text-slate-500">{isBn ? 'প্রফিট ফ্যাক্টর' : 'Profit factor'}</div>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-200">{backtest.trades}</div>
                    <div className="text-[8px] text-slate-500">{isBn ? 'ট্রেড' : 'Trades'}</div>
                  </div>
                </div>
                <p className="text-[10px] mt-2 text-slate-400">{isBn ? 'সর্বোচ্চ রিপ্লে ড্রডাউন' : 'Maximum replay drawdown'}: {backtest.maxDrawdownR.toFixed(2)}R</p>
                <p className={`text-[10px] mt-2 ${backtest.expectancyR > 0.15 ? 'text-emerald-300' : backtest.expectancyR < -0.15 ? 'text-rose-300' : 'text-amber-300'}`}>
                  {isBn ? backtest.noteBn : backtest.noteEn}
                </p>
              </>
            )}
            {backtest.methodVersion === 2 && <p className="text-[9px] text-slate-400 mt-2">{isBn ? `ফিল হয়নি: ${backtest.unfilled ?? 0} · নির্ধারিত সময়ে বন্ধ: ${backtest.expired ?? 0} · ডেটা গ্যাপে বাদ: ${backtest.gapSkipped ?? 0} · আনুমানিক স্প্রেড খরচ: ${backtest.estimatedCostR ?? 0}R` : `Unfilled: ${backtest.unfilled ?? 0} · horizon exits: ${backtest.expired ?? 0} · skipped for gaps: ${backtest.gapSkipped ?? 0} · estimated spread cost: ${backtest.estimatedCostR ?? 0}R`}</p>}
            <p className="text-[9px] text-slate-500 mt-1.5">
              {backtest.methodVersion === 2
                ? (isBn ? 'ঐতিহাসিক রিপ্লে, ভবিষ্যতের নিশ্চয়তা নয়। একবারে একটি সেটআপ; অনুমিত স্প্রেড বাদ, কমিশন/স্লিপেজ বাদ নেই। সময়সীমায় অবশিষ্ট পজিশন close দামে বন্ধ ধরা হয়; একই ক্যান্ডেলে SL আগে, TP পরে। AI ও খবরের প্রভাব পরীক্ষায় নেই। ৩০টির কম ট্রেড বা ডেটা গ্যাপে এজ অপর্যাপ্ত।' : 'Historical replay, not a guarantee. One setup at a time; estimated spread deducted, commission/slippage excluded. Open positions close at the horizon close; SL first and TP after the entry candle. AI and news are not replayed. Fewer than 30 trades or skipped gaps means insufficient evidence.')
                : (isBn ? 'ঐতিহাসিক রিপ্লে—অসমাপ্ত ট্রেড বাদ, ওভারল্যাপ হতে পারে ও খরচ ধরা নেই। ৩০টির কম ট্রেডে এজ অপর্যাপ্ত।' : 'Historical replay excludes unresolved trades and costs; overlap is possible. Fewer than 30 trades is insufficient evidence.')}
            </p>
          </div>
        )}

        {/* Multi-timeframe alignment matrix */}
        {detail && detail.mtf && detail.mtf.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <MtfStrip mtf={detail.mtf} current={detail.timeframe} isBn={isBn} />
            {(() => {
              const cells = detail.mtf.filter((c) => c.trend !== 'MIXED');
              if (cells.length === 0) return null;
              const up = cells.filter((c) => c.trend === 'UP').length;
              const dir = up >= cells.length - up ? 'UP' : 'DOWN';
              const agree = dir === 'UP' ? up : cells.length - up;
              const pct = Math.round((agree / detail.mtf.length) * 100);
              const strong = pct >= 80;
              return (
                <div className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[10px] font-bold ${strong ? 'bg-[#052e16] border-[#166534] text-[#22c55e]' : 'bg-[#451a03] border-[#92400e] text-[#f59e0b]'}`}>
                  <Layers className="w-3 h-3" />
                  {isBn
                    ? `${detail.mtf.length}টি টাইমফ্রেমের ${agree}টি ${dir === 'UP' ? 'ঊর্ধ্বমুখী' : 'নিম্নমুখী'} (${pct}% সমন্বয়)${strong ? ' — শক্তিশালী সমন্বয়' : ' — মিশ্র, সতর্ক থাকুন'}`
                    : `${agree} of ${detail.mtf.length} timeframes ${dir === 'UP' ? 'bullish' : 'bearish'} (${pct}% aligned)${strong ? ' — strong confluence' : ' — mixed, stay cautious'}`}
                </div>
              );
            })()}
          </div>
        )}

        {/* Fibonacci retracement of the last swing */}
        {snap && snap.fib && (
          <FibPanel fib={snap.fib} precision={precision} price={snap.price} isBn={isBn} />
        )}

        {/* Key levels */}
        {snap && snap.levels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="text-slate-400 font-sans font-semibold">{isBn ? 'কী লেভেল:' : 'Key levels:'}</span>
            {snap.levels.map((l, i) => (
              <span
                key={i}
                className={`px-2 py-1 rounded border ${
                  l.type === 'SUPPORT'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {l.type === 'SUPPORT' ? 'S' : 'R'} {fmt(l.price, precision)} {'★'.repeat(Math.min(3, l.strength))}
              </span>
            ))}
          </div>
        )}

        {/* Classic pivot points */}
        {snap && snap.pivots && (
          <div className="rounded-xl bg-slate-900 border border-slate-800 px-3 py-2.5">
            <div className="text-[10px] font-bold text-slate-300 mb-1.5">
              {isBn ? 'পিভট পয়েন্ট (ক্লাসিক)' : 'Pivot points (classic)'}
            </div>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              <span className="px-2 py-1 rounded bg-slate-800 text-slate-200">P {fmt(snap.pivots.p, precision)}</span>
              <span className="px-2 py-1 rounded bg-rose-500/10 text-rose-300">R1 {fmt(snap.pivots.r1, precision)}</span>
              <span className="px-2 py-1 rounded bg-rose-500/10 text-rose-300">R2 {fmt(snap.pivots.r2, precision)}</span>
              <span className="px-2 py-1 rounded bg-rose-500/10 text-rose-300">R3 {fmt(snap.pivots.r3, precision)}</span>
              <span className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-300">S1 {fmt(snap.pivots.s1, precision)}</span>
              <span className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-300">S2 {fmt(snap.pivots.s2, precision)}</span>
              <span className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-300">S3 {fmt(snap.pivots.s3, precision)}</span>
            </div>
          </div>
        )}

        {/* Spec-compliance discipline settings + §9 assistant report */}
        {detail && (
          <SpecSettingsControls settings={specSettings} onChange={patchSpecSettings} isBn={isBn} />
        )}
        {detail?.spec && <SpecReportPanel spec={detail.spec} isBn={isBn} />}

        {/* Position calculator */}
        {detail && <PositionCalculator analysis={detail} settings={brokerSettings} />}

        {/* Plain-language indicator guide */}
        {detail && <IndicatorGlossary isBn={isBn} />}
      </div>

      {/* Performance scorecard */}
      {performance && performance.totalSignals > 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
          <h2 className="text-xs font-extrabold text-slate-200 flex items-center gap-2 mb-2.5">
            <Trophy className="w-4 h-4 text-amber-300" />
            {isBn ? 'সিগন্যাল পারফরম্যান্স স্কোরকার্ড' : 'Signal performance scorecard'}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'মোট সিগন্যাল' : 'Signals'}</div>
              <div className="text-sm font-mono font-extrabold text-slate-100">{performance.totalSignals}</div>
            </div>
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2 py-2">
              <div className="text-[9px] text-emerald-300 font-bold">{isBn ? 'TP হিট' : 'TP hits'}</div>
              <div className="text-sm font-mono font-extrabold text-emerald-300">{performance.wins}</div>
            </div>
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2 py-2">
              <div className="text-[9px] text-rose-300 font-bold">{isBn ? 'SL হিট' : 'SL hits'}</div>
              <div className="text-sm font-mono font-extrabold text-rose-300">{performance.losses}</div>
            </div>
            <div className="rounded-lg bg-[#083344] border border-[#155e75] px-2 py-2">
              <div className="text-[9px] text-[#06b6d4] font-bold">{isBn ? 'চলমান' : 'Pending'}</div>
              <div className="text-sm font-mono font-extrabold text-[#06b6d4]">{performance.pending}</div>
            </div>
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2 py-2">
              <div className="text-[9px] text-amber-300 font-bold">{isBn ? 'উইন রেট' : 'Win rate'}</div>
              <div className="text-sm font-mono font-extrabold text-amber-300">
                {performance.winRate != null ? `${performance.winRate}%` : '—'}
              </div>
            </div>
          </div>

          {/* Advanced R-based metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center mt-2">
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'এক্সপেক্টেন্সি' : 'Expectancy'}</div>
              <div className={`text-sm font-mono font-extrabold ${performance.expectancyR != null && performance.expectancyR >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {performance.expectancyR != null ? `${performance.expectancyR >= 0 ? '+' : ''}${performance.expectancyR}R` : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'প্রফিট ফ্যাক্টর' : 'Profit factor'}</div>
              <div className={`text-sm font-mono font-extrabold ${performance.profitFactor != null && performance.profitFactor >= 1 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {performance.profitFactor != null ? performance.profitFactor : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2 py-2">
              <div className="text-[9px] text-emerald-300 font-bold">{isBn ? 'গড় জয়' : 'Avg win'}</div>
              <div className="text-sm font-mono font-extrabold text-emerald-300">
                {performance.avgWinR != null ? `+${performance.avgWinR}R` : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-2 py-2">
              <div className="text-[9px] text-rose-300 font-bold">{isBn ? 'গড় পরাজয়' : 'Avg loss'}</div>
              <div className="text-sm font-mono font-extrabold text-rose-300">
                {performance.avgLossR != null ? `${performance.avgLossR}R` : '—'}
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'বর্তমান ধারা' : 'Streak'}</div>
              <div className={`text-sm font-mono font-extrabold ${performance.streak?.type === 'WIN' ? 'text-emerald-300' : 'text-rose-300'}`}>
                {performance.streak ? `${performance.streak.count}${performance.streak.type === 'WIN' ? (isBn ? ' জয়' : 'W') : (isBn ? ' পরাজয়' : 'L')}` : '—'}
              </div>
            </div>
          </div>

          {/* Equity curve (cumulative R) */}
          {performance.equityCurve && performance.equityCurve.length >= 2 && (
            <div className="mt-3 rounded-lg bg-slate-800/40 border border-slate-700 px-3 py-2">
              <div className="flex items-center justify-between text-[9px] font-bold text-slate-400 mb-1">
                <span className="flex items-center gap-1"><BarChart3 className="w-3 h-3" /> {isBn ? 'ইকুইটি কার্ভ (ক্রমপুঞ্জিত R)' : 'Equity curve (cumulative R)'}</span>
                <span className={`font-mono ${performance.equityCurve[performance.equityCurve.length - 1] >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {performance.equityCurve[performance.equityCurve.length - 1] >= 0 ? '+' : ''}
                  {performance.equityCurve[performance.equityCurve.length - 1]}R
                </span>
              </div>
              <EquitySparkline curve={performance.equityCurve} />
            </div>
          )}

          {/* Win rate by confidence tier */}
          {performance.byConfidence && performance.byConfidence.some((c) => c.decided > 0) && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {performance.byConfidence.map((c) => (
                <div key={c.tier} className="rounded-lg bg-slate-800/40 border border-slate-700 px-2 py-1.5">
                  <div className="flex items-center justify-between text-[9px] font-bold text-slate-400">
                    <span>{c.tier === 'high' ? (isBn ? 'উচ্চ' : 'High') : c.tier === 'medium' ? (isBn ? 'মাঝারি' : 'Medium') : (isBn ? 'নিম্ন' : 'Low')}</span>
                    <span className="font-mono text-slate-300">{c.winRate != null ? `${c.winRate}%` : '—'}</span>
                  </div>
                  <div className="mt-1 h-1 rounded-full bg-slate-700 overflow-hidden">
                    <div className="h-full rounded-full bg-cyan-500" style={{ width: `${c.winRate ?? 0}%` }} />
                  </div>
                  <div className="text-[8px] text-slate-500 mt-0.5 font-mono">{c.wins}/{c.decided}</div>
                </div>
              ))}
            </div>
          )}

          {performance.byAsset && performance.byAsset.length > 0 && (
            <div className="mt-3">
              <div className="text-[9px] font-bold text-slate-400 mb-1.5 flex items-center gap-1">
                <BarChart3 className="w-3 h-3" /> {isBn ? 'পেয়ার অনুযায়ী ফলাফল (সিদ্ধান্ত হওয়া ট্রেড)' : 'Results by pair (decided trades)'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {performance.byAsset.slice(0, 6).map((a) => (
                  <div key={a.symbol} className="flex items-center justify-between rounded-lg bg-slate-800/40 border border-slate-700 px-2 py-1.5">
                    <span className="text-[10px] font-bold text-slate-200 truncate">{a.symbol}</span>
                    <span className={`ml-1.5 shrink-0 font-mono text-[10px] font-extrabold ${(a.winRate ?? 0) >= 50 ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {a.winRate != null ? `${a.winRate}%` : '—'}
                      <span className="text-slate-500 font-normal ml-1">{a.wins}/{a.decided}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="mt-2 text-[9px] text-slate-500">
            {isBn
              ? 'R-মাল্টিপল ম্যানেজমেন্ট প্ল্যান অনুসরণ করে (SL = −1R; TP1 = অর্ধেক TP1-এ + অর্ধেক ব্রেক-ইভন; TP2 = অর্ধেক TP1-এ + অর্ধেক TP2-তে)। ফলাফল একই ডেটা সোর্সে ট্র্যাক করা হয় (সিমুলেটেড ডেটার ফলাফলও সিমুলেটেড)। শুধুমাত্র শিক্ষামূলক।'
              : 'R-multiples follow the management plan (SL = −1R; TP1 = half at TP1 + half break-even; TP2 = half at TP1 + half at TP2). Outcomes are tracked on the same data source (simulated data produces simulated outcomes). Educational only.'}
          </p>
        </div>
      )}

      {/* Self-learning engine — what the engine learned from real outcomes */}
      {learning && (
        <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <h2 className="text-xs font-extrabold text-slate-200 flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#a855f7]" />
              {isBn ? 'স্ব-শিক্ষা ইঞ্জিন' : 'Self-learning engine'}
            </h2>
            {learning.samples > 0 && (
              <button
                onClick={handleResetLearning}
                className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/60 px-2 py-1 text-[9px] font-bold text-slate-400 hover:text-rose-300 hover:border-rose-500/40 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                {isBn ? 'শেখা রিসেট' : 'Reset learning'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'শেখা নমুনা' : 'Learned outcomes'}</div>
              <div className="text-sm font-mono font-extrabold text-[#a855f7]">{learning.samples}</div>
            </div>
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'সক্রিয় সমন্বয়' : 'Active adjustments'}</div>
              <div className="text-sm font-mono font-extrabold text-slate-100">
                {learning.factors.filter((f) => f.mult != null && f.mult !== 1).length}
              </div>
            </div>
            <div className="rounded-lg bg-slate-800/60 border border-slate-700 px-2 py-2">
              <div className="text-[9px] text-slate-400 font-bold">{isBn ? 'সর্বশেষ শেখা' : 'Last learned'}</div>
              <div className="text-[10px] font-mono font-extrabold text-slate-300">
                {learning.updatedAt > 0 ? new Date(learning.updatedAt).toLocaleString(isBn ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
              </div>
            </div>
          </div>

          {learningInsights.length > 0 && (
            <div className="mt-3 rounded-lg border border-[#7e22ce]/50 bg-[#170b2b] px-3 py-2.5">
              <div className="text-[9px] font-extrabold text-[#c084fc] mb-1.5 flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> {isBn ? 'শেখা থেকে পরামর্শ' : 'Insights from learning'}
              </div>
              <ul className="space-y-1">
                {learningInsights.map((ins, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[10px] leading-relaxed text-slate-200">
                    {ins.kind === 'up' ? (
                      <TrendingUp className="w-3 h-3 mt-0.5 shrink-0 text-emerald-400" />
                    ) : ins.kind === 'down' ? (
                      <TrendingDown className="w-3 h-3 mt-0.5 shrink-0 text-rose-400" />
                    ) : (
                      <Trophy className="w-3 h-3 mt-0.5 shrink-0 text-amber-400" />
                    )}
                    <span>{ins.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {learning.samples === 0 ? (
            <p className="mt-3 text-[10px] text-slate-400">
              {isBn
                ? 'এখনো শেখার মতো ফলাফল জমা হয়নি। ইঞ্জিন লাইভ সিগন্যালের TP/SL ফলাফল এবং আপনার এক-ক্লিক ✅/❌ ফিডব্যাক থেকে শেখে — আপনার দেওয়া ফলাফল ডেমো মোডেও সাথে সাথে শেখা হয়। ৮+ নমুনা জমলে ফ্যাক্টরের ওজন সমন্বয় শুরু হবে।'
                : 'No learned outcomes yet. The engine learns from live-signal TP/SL results and your one-click ✅/❌ feedback — your reported result is learned immediately, even in demo mode. Factor weight adjustments begin after 8+ samples.'}
            </p>
          ) : (
            <>
              {learning.factors.some((f) => f.mult != null && f.mult !== 1) && (
                <div className="mt-3">
                  <div className="text-[9px] font-bold text-slate-400 mb-1.5">{isBn ? 'ফ্যাক্টর ওজন সমন্বয় (জয়ের হার থেকে)' : 'Factor weight adjustments (from win rates)'}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {learning.factors.filter((f) => f.mult != null && f.mult !== 1).slice(0, 6).map((f) => {
                      const [cat, side] = f.key.split(':');
                      const up = (f.mult ?? 1) > 1;
                      return (
                        <div key={f.key} className="flex items-center justify-between rounded-lg bg-slate-800/40 border border-slate-700 px-2 py-1.5">
                          <div className="min-w-0">
                            <div className="text-[10px] font-bold text-slate-200 truncate">{LEARN_FACTOR_LABELS[cat] ?? cat} <span className="text-slate-500">({side})</span></div>
                            <div className="text-[8px] text-slate-500 font-mono">{f.wins}/{f.n} {isBn ? 'জয়' : 'wins'} · {f.winRate ?? 0}%</div>
                          </div>
                          <span className={`ml-2 shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-mono font-extrabold ${up ? 'bg-[#052e16] text-emerald-300' : 'bg-[#4c0519] text-rose-300'}`}>
                            ×{f.mult}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(learning.assets.some((a) => a.n >= 10 && (a.winRate ?? 100) < 40) || learning.regimes.some((r) => r.n >= 10 && (r.winRate ?? 100) < 35)) && (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-[#451a03]/60 px-3 py-2">
                  <div className="text-[9px] font-bold text-amber-300 mb-1 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> {isBn ? 'শেখা সতর্কতা — আস্থা কমানো হয়েছে' : 'Learned cautions — confidence capped'}
                  </div>
                  <ul className="space-y-0.5 text-[9px] text-amber-200/90">
                    {learning.assets.filter((a) => a.n >= 10 && (a.winRate ?? 100) < 40).slice(0, 4).map((a) => (
                      <li key={a.key} className="font-mono">{a.key.replace('|', ' · ')} — {a.winRate}% {isBn ? 'জয়' : 'win rate'} ({a.n})</li>
                    ))}
                    {learning.regimes.filter((r) => r.n >= 10 && (r.winRate ?? 100) < 35).map((r) => (
                      <li key={r.key} className="font-mono">{r.key} {isBn ? 'রেজিম' : 'regime'} — {r.winRate}% {isBn ? 'জয়' : 'win rate'} ({r.n})</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          <p className="mt-2 text-[9px] text-slate-500">{isBn ? learning.noteBn : learning.note}</p>
        </div>
      )}

      {/* History */}
      <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <h2 className="text-xs font-extrabold text-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-cyan-300" />
            {isBn ? 'সাম্প্রতিক বিশ্লেষণের ইতিহাস' : 'Recent analysis history'}
          </h2>
          <div className="flex items-center gap-1.5">
            {(['ALL', 'BUY', 'SELL', 'NEUTRAL'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setHistoryFilter(f)}
                className={`px-2 py-0.5 rounded text-[9px] font-bold border cursor-pointer ${
                  historyFilter === f
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                    : 'bg-slate-900 text-slate-400 border-slate-700 hover:border-cyan-500/50'
                }`}
              >
                {f === 'ALL' ? (isBn ? 'সব' : 'All') : f}
              </button>
            ))}
            {history.length > 0 && (
              <>
                <button
                  onClick={handleExportCsv}
                  title={isBn ? 'ট্রেড জার্নাল CSV ডাউনলোড (Google Sheets/Excel-এ খুলুন)' : 'Download trade journal CSV (open in Google Sheets/Excel)'}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-bold border border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  {isBn ? 'CSV' : 'CSV'}
                </button>
                <button
                  onClick={handleClearHistory}
                  title={isBn ? 'ইতিহাস মুছুন' : 'Clear history'}
                  className="p-1 rounded text-slate-500 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
        <p className="mb-2 text-[10px] text-slate-400 flex items-start gap-1.5">
          <Brain className="w-3 h-3 mt-0.5 shrink-0 text-[#a855f7]" />
          {isBn
            ? 'আপনার আসল ট্রেডের ফলাফল এক ক্লিকে জানান: ✅ সফল / ❌ ব্যর্থ — ইঞ্জিন সাথে সাথে শিখবে এবং পরের সাজেশন আরও ভালো হবে। ভুল ক্লিক হলে 🗑 দিয়ে মুছে দিন।'
            : 'Report your real trade result in one click: ✅ success / ❌ failure — the engine learns immediately and improves future suggestions. Use 🗑 to undo a mistaken click.'}
        </p>
        {filteredHistory.length === 0 ? (
          <p className="text-[11px] text-slate-500">{isBn ? 'এখনো কোনো বিশ্লেষণ নেই।' : 'No analyses yet.'}</p>
        ) : (
          <div className="flex flex-col divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
            {filteredHistory.slice(0, 20).map((h) => {
              const st = signalStyles(h.signal);
              const actionable = h.signal === 'BUY' || h.signal === 'SELL';
              const manualWin = h.outcomeSource === 'manual' && (h.outcome === 'TP1' || h.outcome === 'TP2');
              const manualLoss = h.outcomeSource === 'manual' && h.outcome === 'SL';
              const busy = feedbackBusy === h.id;
              return (
                <div key={h.id} className="flex items-center gap-2 py-2 hover:bg-slate-900/60 rounded px-1.5">
                  <button
                    onClick={() => {
                      setSelectedAssetId(h.assetId);
                      setTimeframe(h.timeframe);
                      const el = document.getElementById('analysis-detail');
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <span className={`flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded border w-[74px] justify-center shrink-0 ${st.badge}`}>
                      <st.Icon className="w-3 h-3" />
                      {h.signal}
                    </span>
                    {outcomeBadge(h.outcome, h.outcomeSource === 'manual')}
                    {h.outcome === 'TP1' && (
                      <span
                        className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] shrink-0 hidden md:inline"
                        title={isBn ? 'TP1 হিট হয়েছে — বাকি পজিশনের স্টপ-লস এন্ট্রিতে (ব্রেক-ইভন) সরান, ঝুঁকিমুক্ত রাখুন' : 'TP1 hit — move the stop-loss on the remaining position to entry (break-even) to make it risk-free'}
                      >
                        {isBn ? 'SL→এন্ট্রি' : 'SL→entry'}
                      </span>
                    )}
                    <span className="text-[11px] font-bold text-slate-200 w-20 shrink-0">{h.symbol}</span>
                    <span className="text-[10px] font-mono text-slate-400 w-8 shrink-0">{h.timeframe}</span>
                    <span className="text-[10px] font-mono text-slate-300 hidden sm:inline shrink-0">
                      @ {fmt(h.price, h.price < 10 ? 4 : 2)}
                    </span>
                    <span className="text-[10px] text-slate-500 truncate flex-1">
                      {isBn ? h.reasonBn : h.reasonEn}
                    </span>
                    <span className="text-[9px] font-mono text-slate-500 shrink-0">
                      {new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                  {actionable && (
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        disabled={busy}
                        onClick={() => handleFeedback(h.id, 'WIN')}
                        title={isBn ? 'ট্রেড সফল হয়েছে — ইঞ্জিনকে জানান (এক ক্লিকে শিখবে)' : 'Trade was successful — teach the engine (one click)'}
                        className={`flex items-center justify-center w-6 h-6 rounded-md border text-[11px] font-extrabold transition-colors disabled:opacity-50 ${manualWin ? 'bg-[#052e16] border-emerald-500/60 text-emerald-300' : 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-emerald-300 hover:border-emerald-500/50'}`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => handleFeedback(h.id, 'LOSS')}
                        title={isBn ? 'ট্রেড ব্যর্থ হয়েছে — ইঞ্জিনকে জানান (এক ক্লিকে শিখবে)' : 'Trade failed — teach the engine (one click)'}
                        className={`flex items-center justify-center w-6 h-6 rounded-md border text-[11px] font-extrabold transition-colors disabled:opacity-50 ${manualLoss ? 'bg-[#4c0519] border-rose-500/60 text-rose-300' : 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-rose-300 hover:border-rose-500/50'}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                      {h.outcomeSource === 'manual' && (
                        <button
                          disabled={busy}
                          onClick={() => handleFeedback(h.id, 'CLEAR')}
                          title={isBn ? 'আপনার দেওয়া ফলাফল মুছে দিন' : 'Remove your reported result'}
                          className="flex items-center justify-center w-5 h-5 rounded-md border border-slate-700 bg-slate-800/40 text-slate-500 hover:text-slate-300 transition-colors disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
        <Activity className="w-3 h-3" />
        {isBn
          ? 'লাইভ ডেটা: ক্রিপ্টো — Binance; ফরেক্স ও স্বর্ণ/রূপা — Yahoo Finance (কোনো API কী ছাড়াই)। ফিড সাময়িক বন্ধ থাকলে স্পষ্টভাবে "সিমুলেটেড" লেবেল দেখানো হয়।'
          : 'Live data: crypto from Binance; forex & gold/silver from Yahoo Finance (no API key needed). If a feed is temporarily down, data is clearly labelled "simulated".'}
      </p>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Public entry: auth gate                                             */
/* ------------------------------------------------------------------ */

export const AiMarketAnalysis: React.FC = () => {
  const auth = useAnalysisAuth();

  if (auth.status === 'loading') {
    return (
      <div className="flex-1 flex items-center justify-center py-16">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <RefreshCw className="w-6 h-6 animate-spin text-cyan-300" />
          <span className="text-xs">Checking admin session…</span>
        </div>
      </div>
    );
  }

  if (auth.status !== 'authed') {
    return <AnalysisLogin auth={auth} />;
  }

  return <><PartnerSettings auth={auth} /><AgentSimple auth={auth} renderAnalysis={(onAskAgent) => <AnalysisDashboard auth={auth} onAskAgent={onAskAgent} />} /></>;
};

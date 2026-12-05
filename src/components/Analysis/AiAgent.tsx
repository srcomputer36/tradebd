/**
 * ============================================================================
 *  Tradebd — unified AI Agent (এজেন্টিক AI)
 * ============================================================================
 *  AI Market Analysis + ফরেক্স বট মিলিয়ে একটি এজেন্ট। এক ক্লিকে সব কাজ একসাথে:
 *   ডেটা যাচাই → টেকনিক্যাল অ্যানালাইসিস → নিউজ চেক → সাজেশন → AI ব্যাখ্যা।
 *  কোনো ঝামেলা নেই — এজেন্ট নিজে ধাপে ধাপে এগিয়ে একটি সমন্বিত রিপোর্ট দেয়।
 *  শুধু আসল ডেটা; ডেটা/নিয়ম অসম্পূর্ণ হলে "এখন ট্রেড নয়"। লাভের নিশ্চয়তা নেই।
 * ============================================================================
 */
import React, { useCallback, useState } from 'react';
import {
  Bot, Sparkles, Database, Newspaper, Target, MessageSquare, Play, Loader2, CheckCircle2,
  XCircle, AlertTriangle, ShieldCheck, TrendingUp, TrendingDown, Minus, ListChecks,
  BookOpen, LineChart, RefreshCw, Zap, Radar, Clock, ClipboardList, Upload,
} from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';
import { ForexBot } from './ForexBot';
import { JournalPanel, ImportPanel } from './JournalImport';
import { useLanguage } from '../../context/LanguageContext';

const DISCLAIMER = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
const CARD_FOOTER = 'এটি আর্থিক পরামর্শ নয়। কোনো লাভের নিশ্চয়তা নেই। স্টপ-লস ছাড়া ট্রেড করবেন না। আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'EUR/AUD', 'GBP/AUD', 'AUD/JPY', 'XAU/USD', 'XAG/USD'];
const TFS = ['5m', '15m', '1h', '4h', '1d'];
const assetIdOf = (pair: string) => pair.toLowerCase().replace(/\//g, '-');

/* ------------------------------------------------------------------ */
/*  সাজেশন কার্ড (§৮)                                                   */
/* ------------------------------------------------------------------ */
interface SuggestCard {
  pair: string; direction: 'BUY' | 'SELL'; tf: string; score: number;
  entry: number | null; slPrice: number | null; slPips: number | null; tp1: number | null; tp2: number | null;
  rr: number | null; lot: number | null; riskAmount: number | null;
  matched: string[]; unmatched: string[]; invalidationBn: string; expiryBn: string; warningBn: string;
  blocked: boolean; blockReasons: string[]; footerBn: string;
}

const SuggestCardView: React.FC<{ card: SuggestCard; isBn: boolean }> = ({ card, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const buy = card.direction === 'BUY';
  const fmt = (n: number | null) => (n == null ? '—' : String(n));
  return (
    <div className={`rounded-xl border px-3.5 py-3 flex flex-col gap-2 ${card.blocked ? 'bg-[#0a0f1e] border-amber-500/30' : 'bg-[#0a0f1e] border-[#1e293b]'}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border flex items-center gap-1 ${buy ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300' : 'bg-rose-500/15 border-rose-500/50 text-rose-300'}`}>
            {buy ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}{buy ? 'BUY' : 'SELL'}
          </span>
          <span className="text-[12px] font-extrabold text-slate-100">{card.pair}</span>
          <span className="text-[9px] text-slate-500">{card.tf}</span>
        </div>
        <span className="px-2 py-0.5 rounded bg-[#a855f7]/15 border border-[#a855f7]/40 text-[#c084fc] text-[9px] font-bold" title={t('রুল-ম্যাচ স্কোর (win% নয়)', 'Rule-match score (not win%)')}>
          {t('রুল-ম্যাচ', 'Rule-match')} {card.score}%
        </span>
      </div>

      {card.blocked && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-2.5 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{card.warningBn}
        </div>
      )}

      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 text-[10px]">
        {[[t('এন্ট্রি', 'Entry'), fmt(card.entry)], [t('স্টপ-লস', 'Stop-loss'), fmt(card.slPrice)], ['SL pips', fmt(card.slPips)], ['TP1', fmt(card.tp1)], ['TP2', fmt(card.tp2)], ['RR', card.rr != null ? card.rr + '×' : '—']].map(([l, v]) => (
          <div key={l as string} className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-1.5 py-1">
            <div className="text-slate-500 text-[8px]">{l}</div><div className="text-slate-100 font-bold">{v}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5 text-[9px]">
        <span className="px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] font-bold">{t('লট', 'Lot')}: {card.lot != null ? card.lot : '—'}</span>
        <span className="px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] font-bold">{t('ঝুঁকি', 'Risk')}: {card.riskAmount != null ? card.riskAmount : '—'}</span>
      </div>

      {(card.matched.length > 0 || card.unmatched.length > 0) && (
        <div className="flex flex-col gap-1 text-[9px]">
          {card.matched.length > 0 && <div className="text-emerald-300 flex items-start gap-1"><CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0" />{t('মিলেছে:', 'Matched:')} {card.matched.join(', ')}</div>}
          {card.unmatched.length > 0 && <div className="text-slate-400 flex items-start gap-1"><XCircle className="w-3 h-3 mt-0.5 shrink-0" />{t('মেলেনি:', 'Unmatched:')} {card.unmatched.join(', ')}</div>}
        </div>
      )}

      <div className="text-[8px] text-slate-500 flex flex-col gap-0.5">
        <span className="flex items-start gap-1"><ShieldCheck className="w-2.5 h-2.5 mt-0.5 shrink-0" />{card.invalidationBn}</span>
        <span className="flex items-start gap-1"><Clock className="w-2.5 h-2.5 mt-0.5 shrink-0" />{card.expiryBn}</span>
      </div>
      <p className="text-[8px] text-slate-600 italic border-t border-[#1e293b] pt-1.5">{card.footerBn || CARD_FOOTER}</p>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  এজেন্ট রানার — এক ক্লিকে সব ধাপ                                    */
/* ------------------------------------------------------------------ */
type StepStatus = 'pending' | 'running' | 'done' | 'error' | 'warn';
interface AgentStep { key: string; labelBn: string; labelEn: string; status: StepStatus; detailBn?: string; }
interface AgentReport {
  pair: string; tf: string;
  dataVerdict?: string; dataSource?: string | null; dataOk?: boolean; dataMessages?: string[];
  signal?: string; score?: number; price?: number; trend?: string; reasonBn?: string;
  newsActive?: boolean; newsTitle?: string; newsMinutes?: number | null;
  card?: SuggestCard | null;
  aiAnswer?: string; aiError?: string;
}

const StepIcon: React.FC<{ status: StepStatus }> = ({ status }) => {
  if (status === 'running') return <Loader2 className="w-3.5 h-3.5 animate-spin text-[#c084fc]" />;
  if (status === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
  if (status === 'warn') return <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />;
  if (status === 'error') return <XCircle className="w-3.5 h-3.5 text-rose-400" />;
  return <div className="w-3.5 h-3.5 rounded-full border border-[#334155]" />;
};

const AgentRunner: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [pair, setPair] = useState('EUR/USD');
  const [tf, setTf] = useState('1h');
  const [balance, setBalance] = useState(1000);
  const [riskPct, setRiskPct] = useState(1);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [report, setReport] = useState<AgentReport | null>(null);

  const setStep = (key: string, patch: Partial<AgentStep>) => setSteps(prev => prev.map(s => s.key === key ? { ...s, ...patch } : s));

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    const init: AgentStep[] = [
      { key: 'data', labelBn: 'মার্কেট ডেটা যাচাই', labelEn: 'Verify market data', status: 'pending' },
      { key: 'analyze', labelBn: 'টেকনিক্যাল অ্যানালাইসিস', labelEn: 'Technical analysis', status: 'pending' },
      { key: 'news', labelBn: 'নিউজ চেক', labelEn: 'News check', status: 'pending' },
      { key: 'suggest', labelBn: 'সাজেশন কার্ড', labelEn: 'Suggestion card', status: 'pending' },
      { key: 'ai', labelBn: 'AI ব্যাখ্যা', labelEn: 'AI explanation', status: 'pending' },
    ];
    setSteps(init);
    const rep: AgentReport = { pair, tf };
    setReport(rep);
    const H = { 'Content-Type': 'application/json' };

    // ধাপ ১: ডেটা যাচাই
    setStep('data', { status: 'running' });
    try {
      const r = await auth.authFetch(`/api/analysis/bot/data/quote?pair=${encodeURIComponent(pair)}&tf=${tf}`);
      const j = await r.json();
      rep.dataVerdict = j.verdict; rep.dataSource = j.chosen; rep.dataOk = j.ok; rep.dataMessages = j.messagesBn;
      setStep('data', { status: j.ok ? 'done' : 'warn', detailBn: j.ok ? `${t('সোর্স', 'Source')}: ${j.chosen}` : (j.messagesBn?.[0] || t('ডেটা যাচাই হয়নি', 'Data not verified')) });
    } catch { setStep('data', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    setReport({ ...rep });

    // ধাপ ২: টেকনিক্যাল অ্যানালাইসিস
    setStep('analyze', { status: 'running' });
    let analysis: any = null;
    try {
      const r = await auth.authFetch(`/api/analysis/analyze?asset=${assetIdOf(pair)}&tf=${tf}&riskPct=${riskPct}`);
      const j = await r.json();
      if (j.status === 'success') {
        analysis = j.analysis;
        rep.signal = analysis.suggestion?.signal; rep.score = analysis.suggestion?.score;
        rep.price = analysis.snapshot?.price; rep.trend = analysis.snapshot?.trend; rep.reasonBn = analysis.suggestion?.reasonBn;
        setStep('analyze', { status: 'done', detailBn: `${rep.signal} · ${t('স্কোর', 'score')} ${rep.score}` });
      } else setStep('analyze', { status: 'error', detailBn: j.error });
    } catch { setStep('analyze', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    setReport({ ...rep });

    // ধাপ ৩: নিউজ চেক (অ্যানালাইসিস থেকে)
    setStep('news', { status: 'running' });
    const nb = analysis?.fundamental?.newsBlackout;
    rep.newsActive = nb?.active === true; rep.newsTitle = nb?.title; rep.newsMinutes = nb?.minutesUntil ?? null;
    setStep('news', { status: rep.newsActive ? 'warn' : 'done', detailBn: rep.newsActive ? (nb?.title || t('বড় খবরের উইন্ডো', 'High-impact news window')) : t('বড় খবর নেই', 'No high-impact news') });
    setReport({ ...rep });

    // ধাপ ৪: সাজেশন কার্ড
    setStep('suggest', { status: 'running' });
    try {
      const r = await auth.authFetch('/api/analysis/bot/suggest', { method: 'POST', headers: H, body: JSON.stringify({ tf, pairs: [pair], settings: { balance, riskPct } }) });
      const j = await r.json();
      const card = (j.cards && j.cards[0]) || (j.rejected && j.rejected[0]) || null;
      rep.card = card;
      setStep('suggest', { status: card && !card.blocked ? 'done' : 'warn', detailBn: card ? (card.blocked ? t('ব্লকড', 'Blocked') : `${t('রুল-ম্যাচ', 'Rule-match')} ${card.score}%`) : t('সেটআপ মেলেনি', 'No setup matched') });
    } catch { setStep('suggest', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    setReport({ ...rep });

    // ধাপ ৫: AI ব্যাখ্যা
    setStep('ai', { status: 'running' });
    try {
      const q = t('এই পেয়ারের বর্তমান অবস্থা বিশ্লেষণ করুন — ডেটার অবস্থা, মার্কেট বায়াস, কোন নিয়ম মিলেছে/মেলেনি, এবং ঝুঁকি। সংখ্যা বানাবেন না।', 'Analyze the current state of this pair — data status, market bias, which rules matched/unmatched, and risk. Do not invent numbers.');
      const r = await auth.authFetch('/api/analysis/bot/chat', { method: 'POST', headers: H, body: JSON.stringify({ question: q, pair, tf }) });
      const j = await r.json();
      if (j.status === 'success') { rep.aiAnswer = j.answer; setStep('ai', { status: 'done', detailBn: j.modelId || 'AI' }); }
      else { rep.aiError = j.error; setStep('ai', { status: 'warn', detailBn: j.error || t('AI অনুপলব্ধ', 'AI unavailable') }); }
    } catch { setStep('ai', { status: 'warn', detailBn: t('AI অনুপলব্ধ', 'AI unavailable') }); }
    setReport({ ...rep });
    setRunning(false);
  }, [auth.authFetch, pair, tf, balance, riskPct, running, isBn]);

  const signalMeta = (s?: string) => s === 'BUY' ? { Icon: TrendingUp, cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/50', label: 'BUY' } : s === 'SELL' ? { Icon: TrendingDown, cls: 'text-rose-300 bg-rose-500/15 border-rose-500/50', label: 'SELL' } : { Icon: Minus, cls: 'text-slate-300 bg-[#1e293b] border-[#334155]', label: t('নিরপেক্ষ', 'NEUTRAL') };

  return (
    <div className="flex flex-col gap-3">
      {/* কন্ট্রোল */}
      <div className="rounded-xl bg-gradient-to-br from-[#0a0f1e] to-[#130a1e] border border-[#a855f7]/30 px-3.5 py-3 flex flex-col gap-2.5">
        <div className="flex items-center gap-2 text-[12px] font-extrabold text-[#c084fc]"><Sparkles className="w-4 h-4" />{t('এজেন্ট কন্ট্রোল', 'Agent control')}</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('পেয়ার', 'Pair')}</span>
            <select value={pair} onChange={e => setPair(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">{PAIRS.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={tf} onChange={e => setTf(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">{TFS.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('ব্যালেন্স', 'Balance')}</span>
            <input type="number" min={1} value={balance} onChange={e => setBalance(Math.max(1, Number(e.target.value) || 0))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" /></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('ঝুঁকি % (সর্বোচ্চ ২)', 'Risk % (max 2)')}</span>
            <input type="number" min={0.1} max={2} step={0.1} value={riskPct} onChange={e => setRiskPct(Math.min(2, Math.max(0.1, Number(e.target.value) || 1)))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" /></label>
        </div>
        <button type="button" onClick={run} disabled={running} className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-gradient-to-r from-[#a855f7]/30 to-[#06b6d4]/30 border border-[#a855f7]/50 text-slate-100 text-[12px] font-extrabold disabled:opacity-60 hover:from-[#a855f7]/40 hover:to-[#06b6d4]/40 transition">
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}{running ? t('এজেন্ট কাজ করছে…', 'Agent working…') : t('এজেন্ট চালান — সব একসাথে', 'Run agent — everything at once')}
        </button>
        <p className="text-[9px] text-slate-500">{t('এক ক্লিকে: ডেটা যাচাই → অ্যানালাইসিস → নিউজ → সাজেশন → AI ব্যাখ্যা। শুধু আসল ডেটা; অসম্পূর্ণ হলে "এখন ট্রেড নয়"।', 'One click: verify data → analysis → news → suggestion → AI explanation. Real data only; if incomplete, "no trade now".')}</p>
      </div>

      {/* পাইপলাইন */}
      {steps.length > 0 && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-1.5">
          <div className="text-[10px] font-bold text-slate-300 flex items-center gap-1.5 mb-0.5"><Zap className="w-3 h-3 text-[#c084fc]" />{t('এজেন্ট পাইপলাইন', 'Agent pipeline')}</div>
          {steps.map(s => (
            <div key={s.key} className="flex items-center gap-2 text-[10px]">
              <StepIcon status={s.status} />
              <span className="text-slate-200 font-bold shrink-0">{isBn ? s.labelBn : s.labelEn}</span>
              {s.detailBn && <span className="text-slate-500 truncate">— {s.detailBn}</span>}
            </div>
          ))}
        </div>
      )}

      {/* সমন্বিত রিপোর্ট */}
      {report && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[12px] font-extrabold text-slate-100 flex items-center gap-1.5"><Bot className="w-4 h-4 text-[#c084fc]" />{report.pair} · {report.tf}</span>
            {report.signal && (() => { const m = signalMeta(report.signal); return <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border flex items-center gap-1 ${m.cls}`}><m.Icon className="w-3 h-3" />{m.label}{report.score != null ? ` · ${report.score}` : ''}</span>; })()}
          </div>

          {/* ডেটা + নিউজ স্ট্যাটাস */}
          <div className="flex flex-wrap gap-1.5">
            <span className={`px-2 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 ${report.dataOk ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-amber-500/10 border-amber-500/40 text-amber-300'}`}>
              <Database className="w-3 h-3" />{report.dataOk ? `${t('ডেটা', 'Data')}: ${report.dataSource || 'live'}` : t('ডেটা যাচাই হয়নি', 'Data not verified')}
            </span>
            <span className={`px-2 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 ${report.newsActive ? 'bg-amber-500/10 border-amber-500/40 text-amber-300' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'}`}>
              <Newspaper className="w-3 h-3" />{report.newsActive ? t('বড় খবর — ট্রেড এড়াও', 'High-impact news — avoid') : t('নিউজ স্বাভাবিক', 'News clear')}
            </span>
          </div>

          {report.newsActive && report.newsTitle && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-2.5 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{report.newsTitle}{report.newsMinutes != null ? ` (${report.newsMinutes >= 0 ? `${report.newsMinutes} মিনিট পরে` : `${Math.abs(report.newsMinutes)} মিনিট আগে`})` : ''}</div>
          )}
          {!report.dataOk && report.dataMessages && report.dataMessages.length > 0 && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-2.5 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{report.dataMessages[0]}</div>
          )}

          {report.reasonBn && <p className="text-[10px] text-slate-400 leading-relaxed">{report.reasonBn}</p>}

          {/* সাজেশন কার্ড */}
          {report.card && <SuggestCardView card={report.card} isBn={isBn} />}

          {/* AI ব্যাখ্যা */}
          {report.aiAnswer && (
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
              <div className="text-[9px] font-bold text-[#c084fc] flex items-center gap-1 mb-1"><MessageSquare className="w-3 h-3" />{t('AI ব্যাখ্যা', 'AI explanation')}</div>
              <pre className="text-[10px] text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">{report.aiAnswer}</pre>
            </div>
          )}
          {report.aiError && <div className="text-[9px] text-slate-500 flex items-center gap-1"><MessageSquare className="w-3 h-3" />{t('AI ব্যাখ্যা পাওয়া যায়নি (key যুক্ত করুন)।', 'AI explanation unavailable (connect a key).')}</div>}

          <p className="text-[8px] text-slate-600 italic border-t border-[#1e293b] pt-2">{DISCLAIMER}</p>
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  সাজেশন প্যানেল — সব পেয়ার স্ক্যান                                   */
/* ------------------------------------------------------------------ */
const SuggestionsPanel: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [tf, setTf] = useState('1h');
  const [balance, setBalance] = useState(1000);
  const [riskPct, setRiskPct] = useState(1);
  const [threshold, setThreshold] = useState(80);
  const [busy, setBusy] = useState(false);
  const [cards, setCards] = useState<SuggestCard[]>([]);
  const [rejected, setRejected] = useState<SuggestCard[]>([]);
  const [scanned, setScanned] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const scan = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const r = await auth.authFetch('/api/analysis/bot/suggest', { method: 'POST', body: JSON.stringify({ tf, settings: { balance, riskPct, threshold } }) });
      const j = await r.json();
      if (j.status === 'success') { setCards(j.cards || []); setRejected(j.rejected || []); setScanned(j.scanned || 0); setDone(true); }
      else setError(j.error || t('স্ক্যান ব্যর্থ।', 'Scan failed.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.')); }
    finally { setBusy(false); }
  }, [auth.authFetch, tf, balance, riskPct, threshold, isBn]);

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="text-[11px] font-bold text-[#c084fc] flex items-center gap-1.5"><Target className="w-3.5 h-3.5" />{t('সব পেয়ার স্ক্যান — রুল-ম্যাচ সাজেশন', 'Scan all pairs — rule-match suggestions')}</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={tf} onChange={e => setTf(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">{TFS.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('ব্যালেন্স', 'Balance')}</span>
            <input type="number" min={1} value={balance} onChange={e => setBalance(Math.max(1, Number(e.target.value) || 0))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" /></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('ঝুঁকি %', 'Risk %')}</span>
            <input type="number" min={0.1} max={2} step={0.1} value={riskPct} onChange={e => setRiskPct(Math.min(2, Math.max(0.1, Number(e.target.value) || 1)))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" /></label>
          <label className="flex flex-col gap-1 text-[10px]"><span className="text-slate-400">{t('থ্রেশহোল্ড %', 'Threshold %')}</span>
            <input type="number" min={1} max={100} value={threshold} onChange={e => setThreshold(Math.min(100, Math.max(1, Number(e.target.value) || 80)))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" /></label>
        </div>
        <button type="button" onClick={scan} disabled={busy} className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-extrabold disabled:opacity-60">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Radar className="w-4 h-4" />}{busy ? t('স্ক্যান হচ্ছে… (ফ্রি-লিমিট অনুযায়ী ধীরে)', 'Scanning… (paced for free limits)') : t('সব পেয়ার স্ক্যান করুন', 'Scan all pairs')}
        </button>
        <p className="text-[9px] text-slate-500">{t('স্কোর = নিয়ম মেলার অনুপাত (কখনো win% নয়)। সেরা ৩টি কার্ড; বাকিগুলো "মেলেনি"। লট/RR প্রোগ্রাম হিসাব করে।', 'Score = rule-match ratio (never win%). Top 3 cards; the rest go to "not matched". Lot/RR computed by the program.')}</p>
        {error && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</div>}
      </div>

      {done && (
        <>
          <div className="text-[10px] text-slate-400">{t(`${scanned}টি পেয়ার স্ক্যান করা হয়েছে।`, `Scanned ${scanned} pairs.`)}</div>
          {cards.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="text-[10px] font-bold text-emerald-300 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{t(`সেরা ${cards.length}টি সেটআপ`, `Top ${cards.length} setups`)}</div>
              {cards.map(c => <SuggestCardView key={c.pair + c.direction} card={c} isBn={isBn} />)}
            </div>
          ) : (
            <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-4 text-center text-[11px] text-slate-400">{t('থ্রেশহোল্ড মিলে এমন কোনো সেটআপ নেই — এখন ট্রেড নয়।', 'No setup meets the threshold — no trade now.')}</div>
          )}
          {rejected.length > 0 && (
            <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
              <div className="text-[10px] font-bold text-slate-400 flex items-center gap-1.5 mb-1.5"><ListChecks className="w-3.5 h-3.5" />{t(`মেলেনি (${rejected.length})`, `Not matched (${rejected.length})`)}</div>
              <div className="flex flex-col gap-1">
                {rejected.map(c => (
                  <div key={c.pair + c.direction} className="flex items-center justify-between gap-2 text-[9px] text-slate-500 border-b border-[#1e293b]/50 pb-1">
                    <span className="text-slate-300 font-bold">{c.pair} · {c.direction}</span>
                    <span className="truncate">{c.blocked ? c.blockReasons[0] : `${t('স্কোর', 'score')} ${c.score}%`}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <p className="text-[8px] text-slate-600 italic text-center">{CARD_FOOTER}</p>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  মূল এজেন্ট — ট্যাব + পরিচয়                                         */
/* ------------------------------------------------------------------ */
export const AiAgent: React.FC<{ auth: AnalysisAuth; AdvancedView: React.FC<{ auth: AnalysisAuth }> }> = ({ auth, AdvancedView }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [tab, setTab] = useState<'agent' | 'suggest' | 'journal' | 'import' | 'tools' | 'advanced'>('agent');

  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-8 text-center">
        <ShieldCheck className="w-9 h-9 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
      </div>
    );
  }

  const tabs: Array<[typeof tab, string, React.ReactNode]> = [
    ['agent', t('এজেন্ট', 'Agent'), <Sparkles className="w-3.5 h-3.5" key="a" />],
    ['suggest', t('সাজেশন', 'Suggestions'), <Target className="w-3.5 h-3.5" key="s" />],
    ['journal', t('জার্নাল', 'Journal'), <ClipboardList className="w-3.5 h-3.5" key="j" />],
    ['import', t('ইম্পোর্ট', 'Import'), <Upload className="w-3.5 h-3.5" key="i" />],
    ['tools', t('বট ও নলেজ', 'Bot & knowledge'), <BookOpen className="w-3.5 h-3.5" key="t" />],
    ['advanced', t('অ্যাডভান্সড চার্ট', 'Advanced chart'), <LineChart className="w-3.5 h-3.5" key="d" />],
  ];

  return (
    <div className="flex flex-col gap-4 flex-1">
      {/* এজেন্ট পরিচয় */}
      <div className="rounded-2xl bg-gradient-to-br from-[#130a1e] via-[#0a0f1e] to-[#083344]/40 border border-[#a855f7]/30 px-4 py-3.5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#a855f7]/40 to-[#06b6d4]/40 border border-[#a855f7]/50 flex items-center justify-center shrink-0"><Bot className="w-5 h-5 text-[#c084fc]" /></div>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">{t('Tradebd AI এজেন্ট', 'Tradebd AI Agent')}<span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[8px] font-bold">{t('সক্রিয়', 'active')}</span></h2>
            <p className="text-[10px] text-slate-400 leading-snug">{t('অ্যানালাইসিস, সাজেশন, মার্কেট যাচাই ও নিউজ — সব একসাথে, এক ক্লিকে। শুধু আসল ডেটা।', 'Analysis, suggestions, market verification & news — all together, one click. Real data only.')}</p>
          </div>
        </div>
      </div>

      {/* ট্যাব */}
      <div className="flex gap-1 rounded-xl bg-[#0a0f1e] border border-[#1e293b] p-1">
        {tabs.map(([key, label, icon]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-bold transition ${tab === key ? 'bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc]' : 'text-slate-400 border border-transparent hover:text-slate-200'}`}>{icon}<span className="hidden sm:inline">{label}</span><span className="sm:hidden">{label.split(' ')[0]}</span></button>
        ))}
      </div>

      {tab === 'agent' && <AgentRunner auth={auth} isBn={isBn} />}
      {tab === 'suggest' && <SuggestionsPanel auth={auth} isBn={isBn} />}
      {tab === 'journal' && <JournalPanel auth={auth} isBn={isBn} />}
      {tab === 'import' && <ImportPanel auth={auth} isBn={isBn} />}
      {tab === 'tools' && <ForexBot auth={auth} isBn={isBn} />}
      {tab === 'advanced' && <AdvancedView auth={auth} />}

      <p className="text-[9px] text-slate-600 italic text-center">{DISCLAIMER}</p>
    </div>
  );
};

/**
 * ============================================================================
 *  ফরেক্স বট — মার্কেট ডেটা প্যানেল (ধাপ ৫)
 * ============================================================================
 *  পেয়ার + টাইমফ্রেম বেছে আসল ডেটা আনুন। সার্ভার Yahoo/TwelveData/AlphaVantage
 *  থেকে আসল ক্যান্ডেল এনে মিলিয়ে যাচাই করে। কোনো ডেমো/বানানো দাম নেই —
 *  ডেটা না এলে বা অমিল হলে স্পষ্ট বার্তা দেখায় ও বিশ্লেষণ বন্ধ রাখে।
 *  সোর্স/পেয়ার নলেজ প্যানেলের sources/pairs এন্ট্রি দিয়ে বাানো যায়।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Database, RefreshCw, Loader2, ShieldCheck, AlertTriangle, CheckCircle2, XCircle, Clock, Layers, KeyRound } from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';

interface DataConfig {
  sources: string[]; cacheMinutes: number; crossCheck: boolean; pairs: string[];
  timeframes: string[]; keyPresent: { twelvedata: boolean; alphavantage: boolean; yahoo: boolean }; noteBn: string;
}
interface SourceInfo { name: string; priority: number; fetchedAt: number; lastCandleAt: number; bars: number; }
interface Quote {
  pair: string; tf: string; ok: boolean; verdict: string; chosen: string | null; cached: boolean; fetchedAt: number;
  quality: { freshness: string; ageMinutes: number; gaps: number; marketClosed: boolean } | null;
  sources: SourceInfo[]; messagesBn: string[]; summaryBn: string; lastClose: number | null; bars: number;
}

const VERDICT_BN: Record<string, string> = {
  OK: 'ডেটা যাচাই হয়েছে', MISMATCH: 'সোর্সে অমিল', INCOMPLETE: 'ডেটা অসম্পূর্ণ',
  YAHOO_TF_BLOCK: 'ইয়াহু একমাত্র — নিম্ন টাইমফ্রেম বন্ধ', NO_DATA: 'আসল ডেটা নেই',
};

export const ForexBotData: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [config, setConfig] = useState<DataConfig | null>(null);
  const [pair, setPair] = useState('EUR/USD');
  const [tf, setTf] = useState('1h');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const res = await auth.authFetch('/api/analysis/bot/data/config');
      const json = await res.json();
      if (res.ok && json.status === 'success') {
        setConfig(json);
        if (Array.isArray(json.pairs) && json.pairs.length && !json.pairs.includes(pair)) setPair(json.pairs[0]);
      }
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('কনফিগ লোড করা যায়নি।', 'Could not load config.')); }
  }, [auth.authFetch, isBn]);

  useEffect(() => { if (auth.status === 'authed') loadConfig(); }, [auth.status, loadConfig]);

  const fetchQuote = useCallback(async (force: boolean) => {
    setBusy(true); setError(null);
    try {
      const url = `/api/analysis/bot/data/quote?pair=${encodeURIComponent(pair)}&tf=${encodeURIComponent(tf)}${force ? '&force=1' : ''}`;
      const res = await auth.authFetch(url);
      const json = await res.json();
      if (res.ok && json.status === 'success') setQuote(json);
      else setError(json.error || t('ডেটা আনা যায়নি।', 'Could not fetch data.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.')); }
    finally { setBusy(false); }
  }, [auth.authFetch, pair, tf, isBn]);

  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-6 text-center">
        <ShieldCheck className="w-8 h-8 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
      </div>
    );
  }

  const verdictOk = quote?.verdict === 'OK';
  const freshnessBn: Record<string, string> = { FRESH: 'টাটকা', DELAYED: 'বিলম্বিত', STALE: 'পুরনো' };

  return (
    <div className="flex flex-col gap-3">
      {/* শিরোনাম + no-demo ব্যানার */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
        <div className="text-[11px] font-bold text-[#c084fc] flex items-center gap-1.5 mb-1.5"><Database className="w-3.5 h-3.5" />{t('মার্কেট ডেটা (আসল — ডেমো নয়)', 'Market data (real — no demo)')}</div>
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 text-[9px] text-emerald-300 flex items-start gap-1.5">
          <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0" />
          {t('শুধু আসল ডেটা: Yahoo (key ছাড়া), TwelveData ও AlphaVantage (key দিলে)। একাধিক সোর্স মিলিয়ে যাচাই; অমিল/পুরনো/অনুপস্থিত হলে বিশ্লেষণ বন্ধ। কখনো বানানো দাম দেখানো হয় না।', 'Real data only: Yahoo (keyless), TwelveData & AlphaVantage (with key). Cross-checked across sources; mismatch/stale/missing blocks analysis. Fabricated prices are never shown.')}
        </div>
      </div>

      {/* পেয়ার/টাইমফ্রেম + বাটন */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('পেয়ার', 'Pair')}</span>
            <select value={pair} onChange={e => setPair(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">
              {(config?.pairs || [pair]).map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={tf} onChange={e => setTf(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">
              {(config?.timeframes || ['5m', '15m', '1h', '4h', '1d']).map(x => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => fetchQuote(false)} disabled={busy} className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}{t('ডেটা আনুন', 'Fetch data')}
          </button>
          <button type="button" onClick={() => fetchQuote(true)} disabled={busy} title={t('ক্যাশ উপেক্ষা করে নতুন করে আনুন', 'Bypass cache and refetch')} className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[11px] font-bold disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />{t('রিফ্রেশ', 'Refresh')}
          </button>
        </div>
        {error && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{error}</div>}
      </div>

      {/* ফলাফল */}
      {quote && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-slate-100">{quote.pair} · {quote.tf}</span>
            <span className={`px-2 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 ${verdictOk ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-amber-500/10 border-amber-500/40 text-amber-300'}`}>
              {verdictOk ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}{VERDICT_BN[quote.verdict] || quote.verdict}
            </span>
          </div>

          {/* মূল পরিসংখ্যান */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2 py-1.5">
              <div className="text-slate-500 text-[8px]">{t('ব্যবহৃত সোর্স', 'Source used')}</div>
              <div className="text-slate-100 font-bold">{quote.chosen || '—'}</div>
            </div>
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2 py-1.5">
              <div className="text-slate-500 text-[8px]">{t('সর্বশেষ close', 'Last close')}</div>
              <div className="text-slate-100 font-bold">{quote.lastClose != null ? quote.lastClose : '—'}</div>
            </div>
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2 py-1.5">
              <div className="text-slate-500 text-[8px]">{t('ক্যান্ডেল', 'Candles')}</div>
              <div className="text-slate-100 font-bold">{quote.bars}</div>
            </div>
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2 py-1.5">
              <div className="text-slate-500 text-[8px]">{t('ফ্রেশনেস', 'Freshness')}</div>
              <div className="text-slate-100 font-bold flex items-center gap-1"><Clock className="w-3 h-3" />{quote.quality ? (freshnessBn[quote.quality.freshness] || quote.quality.freshness) : '—'}</div>
            </div>
          </div>

          {/* সোর্স তালিকা */}
          {quote.sources.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {quote.sources.map(s => (
                <span key={s.name} className="px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] text-[8px] font-bold flex items-center gap-1">
                  <Layers className="w-2.5 h-2.5" />{s.name} · {s.bars} {t('বার', 'bars')}
                </span>
              ))}
              {quote.cached && <span className="px-1.5 py-0.5 rounded bg-[#1e293b] border border-[#334155] text-slate-400 text-[8px] font-bold">{t('ক্যাশ থেকে', 'cached')}</span>}
            </div>
          )}

          {/* বার্তা */}
          <div className="flex flex-col gap-1">
            {quote.messagesBn.map((m, i) => (
              <div key={i} className={`text-[10px] px-2 py-1 rounded border flex items-start gap-1.5 ${verdictOk ? 'bg-[#0f172a] border-[#1e293b] text-slate-300' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'}`}>
                {verdictOk ? <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0 text-emerald-400" /> : <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />}{m}
              </div>
            ))}
          </div>

          {/* AI সারাংশ (আসল সংখ্যা) */}
          <button type="button" onClick={() => setShowSummary(v => !v)} className="text-[9px] text-[#c084fc] font-bold self-start">{showSummary ? t('সারাংশ লুকান', 'Hide summary') : t('AI-কে পাঠানো সারাংশ দেখুন', 'Show summary sent to AI')}</button>
          {showSummary && <pre className="text-[9px] text-slate-300 whitespace-pre-wrap font-mono bg-[#0f172a] border border-[#1e293b] rounded px-2 py-2 max-h-64 overflow-auto">{quote.summaryBn}</pre>}
        </div>
      )}

      {/* কনফিগ তথ্য */}
      {config && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-1.5">
          <div className="text-[10px] font-bold text-slate-300 flex items-center gap-1.5"><Layers className="w-3 h-3" />{t('সোর্স কনফিগারেশন', 'Source configuration')}</div>
          <div className="text-[9px] text-slate-400">{t('সক্রিয় সোর্স (অগ্রাধিকার ক্রমে):', 'Active sources (priority order):')} <span className="text-slate-200 font-bold">{config.sources.join(' → ')}</span></div>
          <div className="text-[9px] text-slate-400">{t('ক্যাশ:', 'Cache:')} <span className="text-slate-200">{config.cacheMinutes} {t('মিনিট', 'min')}</span> · {t('ক্রস-চেক:', 'Cross-check:')} <span className="text-slate-200">{config.crossCheck ? t('চালু', 'on') : t('বন্ধ', 'off')}</span> · {t('পেয়ার:', 'Pairs:')} <span className="text-slate-200">{config.pairs.length}</span></div>
          <div className="flex flex-wrap gap-1.5 mt-0.5">
            <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold border flex items-center gap-1 ${config.keyPresent.yahoo ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#1e293b] border-[#334155] text-slate-500'}`}><KeyRound className="w-2.5 h-2.5" />Yahoo {t('(key ছাড়া)', '(keyless)')}</span>
            <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold border flex items-center gap-1 ${config.keyPresent.twelvedata ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#1e293b] border-[#334155] text-slate-500'}`}><KeyRound className="w-2.5 h-2.5" />TwelveData {config.keyPresent.twelvedata ? t('(key আছে)', '(key set)') : t('(key নেই)', '(no key)')}</span>
            <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold border flex items-center gap-1 ${config.keyPresent.alphavantage ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#1e293b] border-[#334155] text-slate-500'}`}><KeyRound className="w-2.5 h-2.5" />AlphaVantage {config.keyPresent.alphavantage ? t('(key আছে)', '(key set)') : t('(key নেই)', '(no key)')}</span>
          </div>
          <p className="text-[8px] text-slate-500 mt-0.5">{config.noteBn}</p>
          <p className="text-[8px] text-slate-600">{t('উন্নত মানের জন্য .env-এ TWELVE_DATA_API_KEY / ALPHA_VANTAGE_API_KEY দিন (ঐচ্ছিক)। শুধু Yahoo হলে ৫/১৫ মিনিটে সিগন্যাল নেই।', 'For better quality set TWELVE_DATA_API_KEY / ALPHA_VANTAGE_API_KEY in .env (optional). Yahoo-only blocks 5m/15m signals.')}</p>
        </div>
      )}
    </div>
  );
};

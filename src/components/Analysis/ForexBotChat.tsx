/**
 * ============================================================================
 *  ফরেক্স বট — বিশ্লেষণ চ্যাট (ধাপ ৩)
 * ============================================================================
 *  পেয়ার + টাইমফ্রেম বেছে প্রশ্ন করুন → সার্ভার নলেজ + সিস্টেম-নিয়ম দিয়ে
 *  একটি ফ্রি AI মডেলকে পাঠায় → ৫-অংশের উত্তর। ধাপ ৫: আসল মার্কেট ডেটা যুক্ত।
 *  সব AI কল সার্ভারে হয়; key ব্রাউজারে আসে না। উত্তর ইতিহাস নিচে জমা হয়।
 * ============================================================================
 */
import React, { useCallback, useState } from 'react';
import { MessageSquare, Send, Loader2, Trash2, ShieldCheck, AlertTriangle, Cpu, GitCompare } from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';

interface ChatItem {
  id: string; question: string; pair: string; tf: string; answer: string;
  providerId?: string; modelId?: string; secondOpinion?: { agree: boolean; providerId: string; modelId: string } | null;
  marketVerdict?: string; marketSource?: string | null; research?: boolean;
  evidence?: { source: string; sourceCount: number; lastCandleAt: number; fetchedAt: number; bars: number; freshness: string; marketClosed: boolean; cached: boolean } | null;
  error?: string; at: number;
}

const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'EUR/AUD', 'EUR/CAD', 'GBP/AUD', 'AUD/JPY', 'XAU/USD', 'XAG/USD'];
const TFS = ['5m', '15m', '1h', '4h', '1d'];
const DISCLAIMER = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';

export const ForexBotChat: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [pair, setPair] = useState('EUR/USD');
  const [tf, setTf] = useState('1h');
  const [question, setQuestion] = useState('');
  const [research, setResearch] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);

  const ask = useCallback(async () => {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    const id = 'c' + Date.now();
    try {
      const res = await auth.authFetch('/api/analysis/bot/chat', { method: 'POST', body: JSON.stringify({ question: q, pair, tf, research }) });
      const json = await res.json();
      const item: ChatItem = {
        id, question: q, pair, tf, at: Date.now(),
        answer: json.status === 'success' ? json.answer : '',
        providerId: json.providerId, modelId: json.modelId, secondOpinion: json.secondOpinion,
        marketVerdict: json.marketVerdict, marketSource: json.marketSource, research, evidence: json.researchEvidence,
        error: json.status === 'success' ? undefined : (json.error || t('উত্তর পাওয়া যায়নি।', 'No answer.')),
      };
      setItems(prev => [item, ...prev]);
      setQuestion('');
    } catch (e: any) {
      if (e?.message !== 'AUTH_REQUIRED') setItems(prev => [{ id, question: q, pair, tf, at: Date.now(), answer: '', error: t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.') }, ...prev]);
    } finally { setBusy(false); }
  }, [auth.authFetch, question, pair, tf, research, busy, isBn]);

  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-6 text-center">
        <ShieldCheck className="w-8 h-8 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* ইনপুট */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="text-[11px] font-bold text-[#c084fc] flex items-center gap-1.5"><MessageSquare className="w-3.5 h-3.5" />{t('বিশ্লেষণ চ্যাট', 'Analysis chat')}</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('পেয়ার', 'Pair')}</span>
            <select value={pair} onChange={e => setPair(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">
              {PAIRS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={tf} onChange={e => setTf(e.target.value)} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">
              {TFS.map(x => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        </div>
        <label className="flex items-start gap-2 rounded-lg border border-[#334155] bg-[#111827] p-2 text-[10px] text-slate-300">
          <input type="checkbox" checked={research} onChange={e => setResearch(e.target.checked)} className="mt-0.5 accent-[#a855f7]" />
          <span><strong className="text-[#c084fc]">{t('রিসার্চ মোড', 'Research mode')}</strong> — {t('TradingAgents-এর গবেষণা-পদ্ধতি থেকে অনুপ্রাণিত: একটি মডেল টেকনিক্যাল, পরিমাণগত ও ঝুঁকির দিক দেখে। স্বাধীন এজেন্ট নয়; দ্বিতীয় মতামত চালু থাকলে আরেকটি মডেলও ব্যবহৃত হতে পারে।', 'Inspired by TradingAgents: one model considers technical, quantitative and risk perspectives, not independent agents. A second model may be used if second opinion is enabled.')}</span>
        </label>
        <textarea value={question} onChange={e => setQuestion(e.target.value)} rows={3} maxLength={2000}
          className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px] resize-y"
          placeholder={t('যেমন: EUR/USD ১ ঘণ্টায় আমার ব্রেকআউট নিয়ম মিলছে কি না বিশ্লেষণ করুন।', 'e.g. Analyze whether my breakout rules match on EUR/USD 1h.')} />
        <div className="flex items-center justify-between gap-2">
          <p className="text-[9px] text-slate-500">{research ? t('রিসার্চে যাচাইযোগ্য ডেটা না থাকলে AI কল বন্ধ থাকে। খবর ও ম্যাক্রো ডেটা অন্তর্ভুক্ত নয়।', 'Research blocks AI calls without accepted market data. News and macro data are not included.') : t('মার্কেট ডেটা যাচাইয়ের অবস্থা উত্তরে দেখানো হবে; অনুপস্থিত ডেটায় সতর্ক থাকুন।', 'The data verdict is shown with the answer; use caution when data is unavailable.')}</p>
          <button type="button" onClick={ask} disabled={busy || !question.trim()} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50 shrink-0">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}{t('বিশ্লেষণ করুন', 'Analyze')}
          </button>
        </div>
      </div>

      {/* ইতিহাস */}
      {items.length > 0 && (
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-slate-500">{t('ইতিহাস', 'History')} ({items.length})</span>
          <button type="button" onClick={() => setItems([])} className="text-[10px] text-rose-400 font-bold flex items-center gap-1"><Trash2 className="w-3 h-3" />{t('মুছুন', 'Clear')}</button>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {items.map(it => (
          <div key={it.id} className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
            <div className="text-[10px] text-slate-400 mb-1 flex items-center gap-1.5 flex-wrap">
              <span className="px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] text-[8px] font-bold">{it.pair} · {it.tf}</span>
              {it.marketVerdict && (
                <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold border ${it.marketVerdict === 'OK' ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-amber-500/10 border-amber-500/40 text-amber-300'}`}>
                  {it.marketVerdict === 'OK' ? t(`ডেটা: ${it.marketSource || 'লাইভ'}`, `Data: ${it.marketSource || 'live'}`) : t('ডেটা যাচাই হয়নি', 'Data not verified')}
                </span>
              )}
              {it.research && <span className="px-1.5 py-0.5 rounded border border-purple-500/40 text-purple-300 text-[8px]">{t('রিসার্চ', 'Research')}</span>}
              <span className="text-slate-300">{it.question}</span>
            </div>
            {it.error ? (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-300 flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{it.error}</div>
            ) : (
              <>
                {it.secondOpinion && (
                  <div className={`mb-1.5 text-[9px] px-2 py-1 rounded border flex items-center gap-1 ${it.secondOpinion.agree ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-amber-500/10 border-amber-500/40 text-amber-300'}`}>
                    <GitCompare className="w-3 h-3" />{it.secondOpinion.agree ? t('দুটি মডেল একমত।', 'Two models agree.') : t('মডেলগুলো একমত নয়, এখন ট্রেড নয়।', 'Models disagree — no trade now.')}
                  </div>
                )}
                {it.evidence && <div className="mb-2 rounded border border-[#334155] bg-[#111827] p-2 text-[9px] text-slate-300 leading-relaxed">
                  <div>{t('ডেটা সূত্র', 'Data source')}: {it.evidence.source} · {it.evidence.sourceCount} {t('সোর্স', 'source(s)')} · {it.evidence.bars} {t('ক্যান্ডেল', 'candles')}</div>
                  <div>{t('সর্বশেষ ক্যান্ডেল (UTC)', 'Latest candle (UTC)')}: {new Date(it.evidence.lastCandleAt).toISOString().replace('T', ' ').replace('.000Z', ' UTC')} · {it.evidence.freshness}</div>
                  <div>{t('ডেটা আনা হয়েছে (UTC)', 'Fetched (UTC)')}: {new Date(it.evidence.fetchedAt).toISOString().replace('T', ' ').replace('.000Z', ' UTC')}{it.evidence.cached ? t(' · ক্যাশ', ' · cached') : ''}{it.evidence.marketClosed ? t(' · বাজার সাপ্তাহিক বন্ধ', ' · market closed') : ''}</div>
                  <div className="text-amber-300">{t('খবর/ম্যাক্রো যাচাই করা হয়নি; ফলাফল পূর্বাভাস বা নিশ্চয়তা নয়।', 'News/macro not checked; results are not a prediction or guarantee.')}</div>
                </div>}
                <pre className="text-[11px] text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">{it.answer}</pre>
                {it.providerId && <div className="mt-1.5 text-[8px] text-slate-500 flex items-center gap-1"><Cpu className="w-3 h-3" />{it.providerId} / {it.modelId}</div>}
              </>
            )}
            <p className="mt-2 text-[8px] text-slate-600 italic">{DISCLAIMER}</p>
          </div>
        ))}
      </div>

      <p className="text-[9px] text-slate-600 italic text-center">{DISCLAIMER}</p>
    </div>
  );
};

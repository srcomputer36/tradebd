/**
 * ============================================================================
 *  Tradebd — মডেল আরেনা (Arena.ai-স্টাইল মাল্টি-মডেল তুলনা)
 * ============================================================================
 *  arena.ai যেমন অনেকগুলো এআই মডেল পাশাপাশি তুলনা করতে দেয়, এখানেও একই প্রশ্ন
 *  দুটি ভিন্ন ফ্রি মডেলে পাঠিয়ে দুটি উত্তর পাশাপাশি দেখানো হয়। ব্যবহারকারী
 *  "কোনটি ভালো" ভোট দেন → Elo রেটিং বদলায় → leaderboard-এ সেরা মডেল এগিয়ে যায়।
 *  শুধু ফ্রি মডেল (ব্যবহারকারীর নিজের key); key কখনো ব্রাউজারে আসে না।
 *  ভোট শুধু মডেল-র‍্যাঙ্কিং বদলায় — ট্রেড সিদ্ধান্ত নয়; লাভের নিশ্চয়তা নেই।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Swords, Trophy, ThumbsUp, Loader2, ShieldCheck, Sparkles, AlertTriangle,
  CheckCircle2, XCircle, Scale, RefreshCw, Cpu, KeyRound, ExternalLink, ChevronDown, ChevronUp,
} from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';

const DISCLAIMER = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
const PAIRS = ['', 'EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'XAU/USD', 'XAG/USD'];
const TFS = ['', '5m', '15m', '1h', '4h', '1d'];
const inputCls = 'bg-[#0f172a] border border-[#1e293b] rounded-lg px-2.5 py-2 text-slate-100 text-[12px] focus:outline-none focus:border-[#a855f7]/60 w-full';

interface ModelRow { id: string; providerId: string; providerName: string; modelId: string; name: string; tags: string[]; status: string; free: boolean; disabled: boolean; removedAt: number; avgMs: number; }
interface BattleSide { providerId: string; providerName: string; modelId: string; ok: boolean; answer: string; error?: string | null; }
interface BattleResult { battleId: string; a: BattleSide; b: BattleSide; marketVerdict?: string | null; marketSource?: string | null; marketEvidence?: { lastCandleAt: number; fetchedAt: number; bars: number; freshness: string; sourceCount: number; cached: boolean } | null; canVote: boolean; }
interface LbRow { modelId: string; providerId: string; providerName: string; elo: number; wins: number; }
interface ProviderInfo { id: string; name: string; enabled: boolean; keyPresent: boolean; keySource: string; signupUrl?: string; billingWarning: boolean; modelCounts: { active: number }; }

export const ModelArena: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const { authFetch } = auth;
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [question, setQuestion] = useState('');
  const [pair, setPair] = useState('');
  const [tf, setTf] = useState('');
  const [modelA, setModelA] = useState('');
  const [modelB, setModelB] = useState('');
  const [busy, setBusy] = useState(false);
  const [voting, setVoting] = useState(false);
  const [result, setResult] = useState<BattleResult | null>(null);
  const [voted, setVoted] = useState<'a' | 'b' | 'tie' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lb, setLb] = useState<LbRow[]>([]);
  const [totalVotes, setTotalVotes] = useState(0);
  const [loadingLb, setLoadingLb] = useState(false);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [showKeys, setShowKeys] = useState(false);
  const [keyOpen, setKeyOpen] = useState<string | null>(null);
  const [keyVal, setKeyVal] = useState('');
  const [keyBusy, setKeyBusy] = useState<string | null>(null);
  const [keyMsg, setKeyMsg] = useState<string | null>(null);

  const usable = models.filter(m => m.status === 'active' && m.free && !m.disabled && m.removedAt === 0 && providers.some(p => p.id === m.providerId && p.enabled && p.keyPresent));

  const loadModels = useCallback(async () => {
    try {
      const r = await authFetch('/api/analysis/bot/ai/models');
      const j = await r.json();
      if (j.status === 'success') setModels(j.models || []);
    } catch { /* session handled by authFetch */ }
  }, [authFetch]);

  const loadLb = useCallback(async () => {
    setLoadingLb(true);
    try {
      const r = await authFetch('/api/analysis/bot/ai/leaderboard');
      const j = await r.json();
      if (j.status === 'success') { setLb(j.leaderboard || []); setTotalVotes(j.totalVotes || 0); }
    } catch { /* */ }
    setLoadingLb(false);
  }, [authFetch]);

  const loadProviders = useCallback(async () => {
    try {
      const r = await authFetch('/api/analysis/bot/ai/providers');
      const j = await r.json();
      if (j.status === 'success') setProviders(j.providers || []);
    } catch { /* */ }
  }, [authFetch]);

  const saveKey = useCallback(async (pid: string) => {
    const k = keyVal.trim();
    if (!k) return;
    setKeyBusy(pid); setKeyMsg(null);
    try {
      const r = await authFetch('/api/analysis/bot/ai/keys', { method: 'POST', body: JSON.stringify({ providerId: pid, key: k }) });
      const j = await r.json();
      if (j.status === 'success') {
        const n = j.autoSetup?.active || 0;
        setKeyMsg(n > 0 ? t(`সংযুক্ত! ${n}টি ফ্রি মডেল সক্রিয় হয়েছে।`, `Connected! ${n} free models active.`) : t('key সংযুক্ত — মডেল খোঁজা চলছে…', 'Key connected — discovering models…'));
        setKeyVal(''); setKeyOpen(null);
        await Promise.all([loadProviders(), loadModels()]);
      } else setKeyMsg(j.error || t('ব্যর্থ হয়েছে।', 'Failed.'));
    } catch { setKeyMsg(t('সংযোগ করা যায়নি।', 'Could not connect.')); }
    setKeyBusy(null);
  }, [authFetch, keyVal, loadProviders, loadModels, t]);

  useEffect(() => { loadModels(); loadLb(); loadProviders(); }, [loadModels, loadLb, loadProviders]);

  const runBattle = useCallback(async () => {
    const q = question.trim();
    if (!q || busy) return;
    if (!!pair !== !!tf) { setError(t('মার্কেট তুলনার জন্য পেয়ার ও টাইমফ্রেম দুটোই দিন।', 'Select both pair and timeframe for market comparison.')); return; }
    if (modelA && modelA === modelB) { setError(t('দুটি ভিন্ন মডেল বেছে নিন।', 'Choose two different models.')); return; }
    setBusy(true); setError(null); setResult(null); setVoted(null);
    try {
      const r = await authFetch('/api/analysis/bot/ai/battle', {
        method: 'POST',
        body: JSON.stringify({ question: q, pair: pair || undefined, tf: tf || undefined, modelA: modelA || undefined, modelB: modelB || undefined }),
      });
      const j = await r.json();
      if (j.status === 'success') setResult({ battleId: j.battleId, a: j.a, b: j.b, marketVerdict: j.marketVerdict, marketSource: j.marketSource, marketEvidence: j.marketEvidence, canVote: j.canVote });
      else setError(j.error || t('তুলনা করা যায়নি।', 'Could not compare.'));
    } catch { setError(t('সংযোগ ব্যর্থ। আবার চেষ্টা করুন।', 'Connection failed. Try again.')); }
    setBusy(false);
  }, [authFetch, question, pair, tf, modelA, modelB, busy, t]);

  const vote = useCallback(async (winner: 'a' | 'b' | 'tie') => {
    if (!result || voting || voted) return;
    setVoting(true); setError(null);
    try {
      const r = await authFetch('/api/analysis/bot/ai/vote', { method: 'POST', body: JSON.stringify({ battleId: result.battleId, a: result.a.modelId, b: result.b.modelId, winner }) });
      const j = await r.json();
      if (j.status === 'success') { setVoted(winner); setTotalVotes(j.votes || 0); await loadLb(); }
      else setError(j.error || t('ভোট দেওয়া যায়নি।', 'Could not vote.'));
    } catch { setError(t('সংযোগ ব্যর্থ।', 'Connection failed.')); }
    setVoting(false);
  }, [authFetch, result, voting, voted, loadLb, t]);

  const sideCard = (side: BattleSide, label: string, accent: string) => (
    <div className={`flex-1 min-w-0 rounded-xl bg-[#0a0f1e] border ${accent} px-3 py-2.5 flex flex-col gap-2`}>
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="px-1.5 py-0.5 rounded bg-[#0f172a] border border-[#1e293b] text-[9px] font-extrabold text-slate-300">{label}</span>
        <span className="text-[11px] font-bold text-slate-200 truncate">{side.providerName}</span>
        {side.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
      </div>
      <div className="text-[9px] text-slate-500 font-mono truncate" title={side.modelId}>{side.modelId}</div>
      {side.ok ? (
        <pre className="text-[11px] text-slate-200 whitespace-pre-wrap font-sans leading-relaxed max-h-72 overflow-y-auto">{side.answer}</pre>
      ) : (
        <p className="text-[11px] text-rose-300 flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{side.error || t('এই মডেল উত্তর দেয়নি।', 'This model did not answer.')}</p>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {/* হেডার */}
      <div className="rounded-xl bg-gradient-to-br from-[#0a0f1e] to-[#130a1e] border border-[#a855f7]/30 px-3.5 py-3 flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 flex items-center justify-center shrink-0"><Swords className="w-4.5 h-4.5 text-[#c084fc]" /></div>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-extrabold text-slate-100 flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-[#c084fc]" />{t('মডেল আরেনা — পাশাপাশি তুলনা', 'Model Arena — side-by-side')}</div>
          <p className="text-[10px] text-slate-500">{t('একই প্রশ্ন, একই প্রেক্ষাপট: দুটি মডেলের উত্তর তুলনা করুন। ভোট ব্যক্তিগত পছন্দ, নির্ভুলতার প্রমাণ নয়।', 'Compare two models on the same question and context. Votes reflect preference, not accuracy.')}</p>
        </div>
      </div>

      {/* মডেল সংখ্যা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-2.5 flex items-center gap-2 flex-wrap">
        <Cpu className="w-4 h-4 text-[#06b6d4] shrink-0" />
        <span className="text-[11px] text-slate-300 font-bold">{usable.length} {t('টি ফ্রি মডেল প্রস্তুত', 'free models ready')}</span>
        <span className="text-[10px] text-slate-500">{t('— সক্রিয় মডেল ও সংযুক্ত key গণনা করা হয়েছে; কোটা বদলাতে পারে।', '— active models with connected keys; quota can change.')}</span>
        <button type="button" onClick={() => { loadModels(); loadLb(); loadProviders(); }} className="ml-auto flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-400 text-[10px] font-bold hover:text-slate-200 transition"><RefreshCw className="w-3 h-3" />{t('রিফ্রেশ', 'Refresh')}</button>
      </div>

      {/* মডেল যুক্ত করুন — ফ্রি key সংযোগ (আরেনা থেকেই) */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-2.5 flex flex-col gap-2">
        <button type="button" onClick={() => setShowKeys(v => !v)} className="flex items-center gap-2 text-left">
          <KeyRound className="w-4 h-4 text-[#06b6d4] shrink-0" />
          <span className="text-[12px] font-extrabold text-slate-100 flex-1">{t('মডেল যুক্ত করুন (ফ্রি key)', 'Connect models (free keys)')}</span>
          <span className="text-[10px] text-slate-500">{providers.filter(p => p.keyPresent).length}/{providers.length} {t('সংযুক্ত', 'connected')}</span>
          {showKeys ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>
        {showKeys && (
          <div className="flex flex-col gap-1 pt-1">
            <p className="text-[10px] text-slate-500">{t('প্রতিটি প্রোভাইডারের "ফ্রি key নিন" লিংকে গিয়ে key তৈরি করুন, তারপর এখানে পেস্ট করে সংরক্ষণ করুন। key বসালেই ফ্রি মডেল নিজে থেকে সক্রিয় হয়। তুলনার জন্য ২টি ভিন্ন প্রোভাইডারের key দিন।', 'Open each provider "Get a free key" link, create a key, then paste & save here. Free models activate automatically. Connect 2 different providers to compare.')}</p>
            {keyMsg && <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-1.5 text-[10px] text-slate-300">{keyMsg}</div>}
            <div className="flex flex-col divide-y divide-[#1e293b]">
              {providers.map(p => (
                <div key={p.id} className="py-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-bold text-slate-200 flex-1 min-w-0 truncate">{p.name}</span>
                    {p.modelCounts.active > 0 && <span className="text-[9px] text-emerald-300 font-bold">{p.modelCounts.active} {t('সক্রিয়', 'active')}</span>}
                    <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${p.keyPresent ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#1e293b] border-[#334155] text-slate-500'}`}>{p.keyPresent ? t('সংযুক্ত', 'Connected') : t('key নেই', 'No key')}</span>
                    <button type="button" onClick={() => { setKeyOpen(o => o === p.id ? null : p.id); setKeyVal(''); setKeyMsg(null); }} className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[10px] font-bold hover:text-slate-100 transition">{keyOpen === p.id ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}{p.keyPresent ? t('বদলান', 'Change') : t('key দিন', 'Add key')}</button>
                  </div>
                  {p.signupUrl && (
                    <a href={p.signupUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 mt-1 text-[10px] text-[#06b6d4] font-bold hover:text-[#22d3ee] transition">
                      <ExternalLink className="w-3 h-3" />{t('ফ্রি key নিন', 'Get a free key')} — {p.name}
                    </a>
                  )}
                  {p.billingWarning && <p className="text-[9px] text-amber-400/90 mt-0.5 flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{t('ফ্রি টিয়ার ব্যবহার করুন — বিলিং/ক্রেডিট চালু করবেন না।', 'Use the free tier — do not enable billing/credits.')}</p>}
                  {keyOpen === p.id && (
                    <div className="flex flex-col gap-1.5 pt-1.5">
                      <input type="password" value={keyVal} onChange={e => setKeyVal(e.target.value)} autoComplete="off" placeholder={t('key পেস্ট করুন (একাধিক হলে কমা দিন)', 'Paste key (comma-separate for multiple)')} className="bg-[#0f172a] border border-[#1e293b] rounded-lg px-2.5 py-1.5 text-slate-100 text-[11px] focus:outline-none focus:border-[#a855f7]/60 w-full" />
                      <button type="button" onClick={() => saveKey(p.id)} disabled={keyBusy === p.id || !keyVal.trim()} className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50 hover:bg-[#a855f7]/30 transition">{keyBusy === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}{keyBusy === p.id ? t('সংযোগ হচ্ছে…', 'Connecting…') : t('সংরক্ষণ', 'Save')}</button>
                      <p className="text-[9px] text-slate-600 flex items-start gap-1"><ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />{t('key শুধু সার্ভারে জমা হয় — ব্রাউজারে ফেরত আসে না, দেখানোও হয় না।', 'Key stays on the server only — never returned to or shown in the browser.')}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {usable.length < 2 && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          {t('তুলনার জন্য কমপক্ষে ২টি সক্রিয় ফ্রি মডেল দরকার (ভিন্ন প্রোভাইডার)। উপরে "মডেল যুক্ত করুন" খুলে ২টি প্রোভাইডারের ফ্রি key দিন — মডেল নিজে থেকে সক্রিয় হবে।', 'Need at least 2 active free models (different providers) to compare. Open "Connect models" above and add free keys for 2 providers — models activate automatically.')}
        </div>
      )}

      <p className="text-[10px] text-amber-300/80">{t('দুটি মডেলে ধারাবাহিকভাবে অনুরোধ যায়। ফ্রি তালিকা বিলিং শূন্য থাকার নিশ্চয়তা নয়; প্রোভাইডারে spending limit দিন।', 'Two requests are sent sequentially. Free-model status does not guarantee zero charges; set provider-side spending limits.')}</p>

      {/* প্রশ্ন + বাছাই */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2.5">
        <textarea
          value={question} onChange={e => setQuestion(e.target.value)} rows={2} maxLength={2000}
          placeholder={t('প্রশ্ন লিখুন… (যেমন: EUR/USD 1h-এ এখন কী করা উচিত?)', 'Ask a question… (e.g. What to do on EUR/USD 1h now?)')}
          className={`${inputCls} resize-y`}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('পেয়ার (ঐচ্ছিক)', 'Pair (optional)')}</span>
            <select value={pair} onChange={e => setPair(e.target.value)} className={inputCls}>{PAIRS.map(p => <option key={p} value={p}>{p || t('— নেই —', '— none —')}</option>)}</select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={tf} onChange={e => setTf(e.target.value)} className={inputCls}>{TFS.map(x => <option key={x} value={x}>{x || t('— নেই —', '— none —')}</option>)}</select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('মডেল A', 'Model A')}</span>
            <select value={modelA} onChange={e => setModelA(e.target.value)} className={inputCls}>
              <option value="">{t('অটো (র‍্যাঙ্ক অনুসারে)', 'Auto (ranked)')}</option>
              {usable.map(m => <option key={m.id} value={m.id}>{m.providerName} · {m.modelId}</option>)}
            </select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('মডেল B', 'Model B')}</span>
            <select value={modelB} onChange={e => setModelB(e.target.value)} className={inputCls}>
              <option value="">{t('অটো (ভিন্ন প্রোভাইডার)', 'Auto (different provider)')}</option>
              {usable.map(m => <option key={m.id} value={m.id}>{m.providerName} · {m.modelId}</option>)}
            </select></label>
        </div>
        <button type="button" onClick={runBattle} disabled={busy || !question.trim() || usable.length < 2} className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#a855f7]/30 to-[#06b6d4]/30 border border-[#a855f7]/50 text-slate-100 text-[12px] font-extrabold disabled:opacity-50 hover:from-[#a855f7]/40 hover:to-[#06b6d4]/40 transition">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Swords className="w-4 h-4" />}{busy ? t('দুই মডেলের উত্তর নেওয়া হচ্ছে…', 'Getting both responses…') : t('তুলনা করুন', 'Compare')}
        </button>
      </div>

      {error && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-3 py-2 text-[11px] text-rose-200">{error}</div>}

      {/* ফলাফল পাশাপাশি */}
      {result && (
        <div className="flex flex-col gap-2.5">
          {result.marketVerdict && (
            <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-1.5 text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap">
              <Scale className="w-3 h-3 text-[#06b6d4]" />
              <span className="font-bold text-slate-300">{t('মার্কেট ডেটা:', 'Market data:')}</span>
              <span>{result.marketVerdict}</span>
              {result.marketSource && <span className="text-slate-500">({t('সোর্স', 'source')}: {result.marketSource})</span>}
            </div>
          )}
          {result.marketEvidence ? (
            <p className="text-[10px] text-slate-400">{t('শেষ ক্যান্ডেল', 'Last candle')}: {new Date(result.marketEvidence.lastCandleAt).toISOString().replace('T', ' ').replace('.000Z', ' UTC')} · {result.marketEvidence.bars} {t('ক্যান্ডেল', 'bars')} · {result.marketEvidence.freshness} · {result.marketEvidence.sourceCount} {t('সোর্স', 'source(s)')} {result.marketEvidence.cached ? '· cache' : ''}</p>
          ) : <p className="text-[10px] text-amber-300">{t('এটি সাধারণ তুলনা; লাইভ মার্কেট ডেটা দেওয়া হয়নি।', 'General comparison; no live market data supplied.')}</p>}
          <p className="text-[10px] text-slate-500">{t('উত্তর যাচাই করা তথ্য নয়; খবর ও ম্যাক্রো তথ্য এই তুলনায় সরবরাহ করা হয়নি।', 'Answers are not verified facts; news and macro data are not supplied here.')}</p>
          <div className="flex flex-col sm:flex-row gap-2.5">
            {sideCard(result.a, 'A', 'border-[#a855f7]/40')}
            {sideCard(result.b, 'B', 'border-[#06b6d4]/40')}
          </div>
          {/* ভোট */}
          {result.canVote ? (
            <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
              <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5"><ThumbsUp className="w-3.5 h-3.5 text-[#c084fc]" />{t('কোন উত্তরটি ভালো লাগল?', 'Which answer did you prefer?')}</div>
              {voted ? (
                <p className="text-[11px] text-emerald-300 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{t('ভোট সংরক্ষিত — leaderboard হালনাগাদ হয়েছে।', 'Vote saved — leaderboard updated.')} ({voted === 'tie' ? t('টাই', 'Tie') : voted.toUpperCase()})</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => vote('a')} disabled={voting} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50 hover:bg-[#a855f7]/30 transition">{voting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ThumbsUp className="w-3.5 h-3.5" />}{t('A ভালো', 'A is better')}</button>
                  <button type="button" onClick={() => vote('b')} disabled={voting} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#06b6d4]/20 border border-[#06b6d4]/50 text-[#06b6d4] text-[11px] font-bold disabled:opacity-50 hover:bg-[#06b6d4]/30 transition">{voting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ThumbsUp className="w-3.5 h-3.5" />}{t('B ভালো', 'B is better')}</button>
                  <button type="button" onClick={() => vote('tie')} disabled={voting} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[11px] font-bold disabled:opacity-50 hover:text-slate-100 transition"><Scale className="w-3.5 h-3.5" />{t('টাই', 'Tie')}</button>
                </div>
              )}
              <p className="text-[9px] text-slate-600">{t('প্রতি সফল তুলনায় ২০ মিনিটের মধ্যে এক ভোট; Elo পছন্দের হিসাব, ট্রেড বা নির্ভুলতার প্রমাণ নয়।', 'One vote per successful comparison within 20 minutes; Elo reflects preference, not accuracy or a trade decision.')}</p>
            </div>
          ) : (
            <p className="text-[10px] text-slate-500 italic">{t('দুটি উত্তর বা ভোট সংরক্ষণ উপলব্ধ না থাকায় ভোট বন্ধ।', 'Voting unavailable: both answers and vote storage are required.')}</p>
          )}
        </div>
      )}

      {/* leaderboard */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-[12px] font-extrabold text-slate-100 flex items-center gap-1.5 flex-1"><Trophy className="w-4 h-4 text-amber-400" />{t('মডেল leaderboard', 'Model leaderboard')}</h3>
          <span className="text-[10px] text-slate-500">{totalVotes} {t('টি ভোট', 'votes')}</span>
          <button type="button" onClick={loadLb} disabled={loadingLb} className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-400 text-[10px] font-bold hover:text-slate-200 transition">{loadingLb ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}</button>
        </div>
        {lb.length === 0 ? (
          <p className="text-[11px] text-slate-500 italic py-2 text-center">{t('এখনো কোনো ভোট নেই। একটি তুলনা চালিয়ে ভোট দিন — সেরা মডেল এগিয়ে যাবে।', 'No votes yet. Run a comparison and vote — the best models will rise.')}</p>
        ) : (
          <div className="flex flex-col divide-y divide-[#1e293b]">
            {lb.map((row, i) => (
              <div key={row.modelId} className="flex items-center gap-2 py-1.5 text-[11px]">
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-extrabold shrink-0 ${i === 0 ? 'bg-amber-500/20 border border-amber-500/50 text-amber-300' : 'bg-[#0f172a] border border-[#1e293b] text-slate-400'}`}>{i + 1}</span>
                <span className="text-slate-200 font-bold truncate flex-1 min-w-0" title={row.modelId}>{row.providerName} <span className="text-slate-500 font-mono text-[9px]">{row.modelId.split('::')[1] || row.modelId}</span></span>
                <span className="text-[#c084fc] font-extrabold shrink-0">{row.elo}</span>
                <span className="text-slate-500 text-[9px] shrink-0">{row.wins} {t('জয়', 'wins')}</span>
              </div>
            ))}
          </div>
        )}
        <p className="text-[9px] text-slate-600">{t('Elo ব্যবহারকারীর পছন্দ দেখায়, মডেলের পূর্বাভাসের সঠিকতা নয়। কোনো মডেল লাভের নিশ্চয়তা দেয় না।', 'Elo reflects user preference, not predictive accuracy. No model guarantees profit.')}</p>
      </div>

      <p className="text-[10px] text-slate-600 italic text-center flex items-center justify-center gap-1"><ShieldCheck className="w-3 h-3" />{DISCLAIMER}</p>
    </div>
  );
};

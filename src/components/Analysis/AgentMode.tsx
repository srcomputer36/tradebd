/**
 * ============================================================================
 *  Tradebd — Agent Mode (Arena-এর এজেন্ট মোডের আদলে)
 * ============================================================================
 *  ব্যবহারকারী স্বাভাবিক ভাষায় কাজ দেন ("EUR/USD 1h বিশ্লেষণ করো", "সেরা
 *  সেটআপ স্ক্যান করো", "আজকের নিউজ ঝুঁকি কী?")। এজেন্ট নিজে পরিকল্পনা করে,
 *  মার্কেট-অ্যানালাইসিসের টুলগুলো ধাপে ধাপে চালায় (ডেটা যাচাই → টেকনিক্যাল →
 *  নিউজ → সাজেশন → স্ক্যান → AI ব্যাখ্যা), প্রতিটি টুল-কল স্বচ্ছভাবে দেখায়,
 *  শেষে একটি সমন্বিত উত্তর দেয়। AI key না থাকলেও রুল-ভিত্তিক উত্তর দেয়।
 *  শুধু আসল ডেটা; অসম্পূর্ণ হলে "এখন ট্রেড নয়"। লাভের নিশ্চয়তা নেই।
 * ============================================================================
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot, Sparkles, Database, Newspaper, Target, MessageSquare, Loader2, CheckCircle2,
  XCircle, AlertTriangle, TrendingUp, TrendingDown, Minus, Radar, Send, Zap,
  ShieldCheck, ListChecks, BarChart3, Cpu,
} from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';
import { SuggestCardView, type SuggestCard } from './AiAgent';

const DISCLAIMER = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'EUR/AUD', 'GBP/AUD', 'AUD/JPY', 'XAU/USD', 'XAG/USD'];
const assetIdOf = (pair: string) => pair.toLowerCase().replace(/\//g, '-');

/* ------------------------------------------------------------------ */
/*  ইন্টেন্ট পার্সার — কাজ থেকে পেয়ার/টাইমফ্রেম/কাজের ধরন বের করে       */
/* ------------------------------------------------------------------ */
export type AgentTask = 'analyze' | 'scan' | 'news' | 'overview' | 'chat';
export interface AgentIntent { pair: string | null; tf: string; task: AgentTask; }

export function parseAgentIntent(text: string): AgentIntent {
  const lower = String(text || '').toLowerCase();
  let pair: string | null = null;
  for (const p of PAIRS) {
    if (lower.includes(p.toLowerCase()) || lower.includes(p.toLowerCase().replace('/', ''))) { pair = p; break; }
  }
  if (!pair && /gold|সোনা|xau/.test(lower)) pair = 'XAU/USD';
  if (!pair && /silver|রুপা|xag/.test(lower)) pair = 'XAG/USD';
  let tf = '1h';
  const tfm = lower.match(/\b(5m|15m|1h|4h|1d|1w)\b/);
  if (tfm) tf = tfm[1];
  else if (/৫\s*মিনিট|5\s*min/.test(lower)) tf = '5m';
  else if (/১৫\s*মিনিট|15\s*min/.test(lower)) tf = '15m';
  else if (/৪\s*ঘণ্টা|4\s*hour|4h/.test(lower)) tf = '4h';
  else if (/সাপ্তাহিক|weekly|1w|সপ্তাহের/.test(lower)) tf = '1w';
  else if (/দৈনিক|daily|1d|দিনের/.test(lower)) tf = '1d';
  else if (/১\s*ঘণ্টা|1\s*hour|প্রতি ঘণ্টা/.test(lower)) tf = '1h';
  let task: AgentTask;
  if (/স্ক্যান|scan|সেরা|best|top|সব পেয়ার|সব পেয়ার|opportunit|সুযোগ|সাজেশন/.test(lower)) task = 'scan';
  else if (/নিউজ|news|খবর|ইভেন্ট|event|ঝুঁকি.*খবর/.test(lower)) task = 'news';
  else if (/সারসংক্ষেপ|summary|overview|বাজারের অবস্থা|market status|আজকের বাজার|বাজার কেমন/.test(lower)) task = 'overview';
  else if (pair) task = 'analyze';
  else task = 'chat';
  return { pair, tf, task };
}

/* ------------------------------------------------------------------ */
/*  টুল-স্টেপ ও টার্ন টাইপ                                              */
/* ------------------------------------------------------------------ */
type StepStatus = 'pending' | 'running' | 'done' | 'warn' | 'error';
interface ToolStep {
  key: string; labelBn: string; labelEn: string; status: StepStatus; detailBn?: string;
  card?: SuggestCard | null;
}
interface OppItem { symbol: string; nameBn?: string; signal: string; score: number; chance?: number; price: number; reasonBn?: string; }
interface AgentTurn {
  id: string; role: 'user' | 'agent';
  text?: string;                       // user message
  intent?: AgentIntent;                // agent
  steps?: ToolStep[];                  // agent
  answer?: string; answerError?: string;
  status?: 'working' | 'done' | 'error';
  opportunities?: OppItem[];
}

const StepIcon: React.FC<{ status: StepStatus }> = ({ status }) => {
  if (status === 'running') return <Loader2 className="w-3.5 h-3.5 animate-spin text-[#c084fc]" />;
  if (status === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
  if (status === 'warn') return <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />;
  if (status === 'error') return <XCircle className="w-3.5 h-3.5 text-rose-400" />;
  return <div className="w-3.5 h-3.5 rounded-full border border-[#334155]" />;
};
const toolIcon = (key: string) => {
  if (key === 'data') return <Database className="w-3 h-3" />;
  if (key === 'analyze') return <BarChart3 className="w-3 h-3" />;
  if (key === 'news') return <Newspaper className="w-3 h-3" />;
  if (key === 'suggest') return <Target className="w-3 h-3" />;
  if (key === 'scan' || key === 'top') return <Radar className="w-3 h-3" />;
  return <MessageSquare className="w-3 h-3" />;
};

/* ------------------------------------------------------------------ */
/*  মূল কম্পোনেন্ট                                                      */
/* ------------------------------------------------------------------ */
export interface AgentSeed { pair?: string; tf?: string; question?: string; }

export const AgentMode: React.FC<{ auth: AnalysisAuth; isBn: boolean; seed?: AgentSeed | null; onSeedConsumed?: () => void }> = ({ auth, isBn, seed, onSeedConsumed }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const { authFetch } = auth;
  const [turns, setTurns] = useState<AgentTurn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [modelId, setModelId] = useState('');
  const [modelOptions, setModelOptions] = useState<Array<{ id: string; label: string }>>([]);
  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(0);
  const nextId = () => `turn_${++idRef.current}`;

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; abortRef.current?.abort(); };
  }, []);
  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); }, [turns]);
  // মডেল পিকারের জন্য সক্রিয় ফ্রি মডেল তালিকা (একবার)।
  useEffect(() => {
    let alive = true;
    authFetch('/api/analysis/bot/ai/models').then(r => r.json()).then(j => {
      if (!alive || j.status !== 'success') return;
      const opts = (j.models || [])
        .filter((m: any) => m.status === 'active' && m.free && !m.disabled && m.removedAt === 0)
        .map((m: any) => ({ id: m.id, label: `${m.providerName} · ${m.modelId}` }));
      setModelOptions(opts);
    }).catch(() => { /* session handled by authFetch */ });
    return () => { alive = false; };
  }, [authFetch]);

  const patchTurn = useCallback((id: string, patch: Partial<AgentTurn> | ((prev: AgentTurn) => Partial<AgentTurn>)) => {
    if (!aliveRef.current) return;
    setTurns(prev => prev.map(x => x.id === id ? { ...x, ...(typeof patch === 'function' ? patch(x) : patch) } : x));
  }, []);
  const patchStep = useCallback((turnId: string, key: string, patch: Partial<ToolStep>) => {
    if (!aliveRef.current) return;
    setTurns(prev => prev.map(x => x.id === turnId ? { ...x, steps: (x.steps || []).map(s => s.key === key ? { ...s, ...patch } : s) } : x));
  }, []);

  /* ---------- একটি টার্ন চালানো (টুল অর্কেস্ট্রেশন) ---------- */
  const runTurn = useCallback(async (text: string, forced?: AgentIntent) => {
    if (busy) return;
    const intent = forced || parseAgentIntent(text);
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const sig = { signal: ctrl.signal };
    const H = { 'Content-Type': 'application/json' };
    const userTurn: AgentTurn = { id: nextId(), role: 'user', text };
    const agentId = nextId();
    const planBn: Record<AgentTask, string> = {
      analyze: 'ডেটা যাচাই → টেকনিক্যাল অ্যানালাইসিস → নিউজ → সাজেশন → AI ব্যাখ্যা',
      scan: 'মার্কেট স্ক্যান → সেরা সেটআপ বাছাই → AI ব্যাখ্যা',
      news: 'টেকনিক্যাল অ্যানালাইসিস → নিউজ উইন্ডো যাচাই → AI ব্যাখ্যা',
      overview: 'মার্কেট স্ক্যান → শীর্ষ সুযোগ → সারসংক্ষেপ',
      chat: 'নলেজ + AI দিয়ে উত্তর',
    };
    const initSteps: ToolStep[] =
      intent.task === 'analyze' ? [
        { key: 'data', labelBn: 'মার্কেট ডেটা যাচাই', labelEn: 'Verify market data', status: 'pending' },
        { key: 'analyze', labelBn: 'টেকনিক্যাল অ্যানালাইসিস', labelEn: 'Technical analysis', status: 'pending' },
        { key: 'news', labelBn: 'নিউজ চেক', labelEn: 'News check', status: 'pending' },
        { key: 'suggest', labelBn: 'সাজেশন কার্ড', labelEn: 'Suggestion card', status: 'pending' },
        { key: 'ai', labelBn: 'AI ব্যাখ্যা', labelEn: 'AI explanation', status: 'pending' },
      ] : intent.task === 'scan' || intent.task === 'overview' ? [
        { key: 'top', labelBn: 'মার্কেট স্ক্যান (শীর্ষ সুযোগ)', labelEn: 'Market scan (top opportunities)', status: 'pending' },
        { key: 'ai', labelBn: 'AI সারসংক্ষেপ', labelEn: 'AI summary', status: 'pending' },
      ] : intent.task === 'news' ? [
        { key: 'analyze', labelBn: 'টেকনিক্যাল অ্যানালাইসিস', labelEn: 'Technical analysis', status: 'pending' },
        { key: 'news', labelBn: 'নিউজ উইন্ডো যাচাই', labelEn: 'News window check', status: 'pending' },
        { key: 'ai', labelBn: 'AI ব্যাখ্যা', labelEn: 'AI explanation', status: 'pending' },
      ] : [
        { key: 'ai', labelBn: 'নলেজ + AI উত্তর', labelEn: 'Knowledge + AI answer', status: 'pending' },
      ];
    const agentTurn: AgentTurn = { id: agentId, role: 'agent', intent, steps: initSteps, status: 'working' };
    setTurns(prev => [...prev, userTurn, agentTurn]);
    setBusy(true);

    const facts: string[] = [];
    let analysis: any = null;
    let card: SuggestCard | null = null;
    let opps: OppItem[] = [];
    const pair = intent.pair || 'EUR/USD';
    const tf = intent.tf;

    // টুল: ডেটা যাচাই
    const doData = async () => {
      patchStep(agentId, 'data', { status: 'running' });
      try {
        const r = await authFetch(`/api/analysis/bot/data/quote?pair=${encodeURIComponent(pair)}&tf=${tf}`, sig);
        const j = await r.json();
        patchStep(agentId, 'data', { status: j.ok ? 'done' : 'warn', detailBn: j.ok ? `${t('সোর্স', 'Source')}: ${j.chosen}` : (j.messagesBn?.[0] || t('ডেটা যাচাই হয়নি', 'Data not verified')) });
        facts.push(`ডেটা: ${j.ok ? 'যাচাইকৃত (' + j.chosen + ')' : 'যাচাই হয়নি'} — ${j.verdict || ''}`);
      } catch { patchStep(agentId, 'data', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    };
    // টুল: টেকনিক্যাল অ্যানালাইসিস (মার্কেট অ্যানালাইসিস ইঞ্জিন)
    const doAnalyze = async () => {
      patchStep(agentId, 'analyze', { status: 'running' });
      try {
        const r = await authFetch(`/api/analysis/analyze?asset=${assetIdOf(pair)}&tf=${tf}&riskPct=1`, sig);
        const j = await r.json();
        if (j.status === 'success') {
          analysis = j.analysis;
          const sig2 = analysis?.suggestion?.signal; const score = analysis?.suggestion?.score;
          patchStep(agentId, 'analyze', { status: 'done', detailBn: `${sig2 || '—'} · ${t('স্কোর', 'score')} ${score ?? '—'}` });
          facts.push(`টেকনিক্যাল: ${sig2 || 'নিরপেক্ষ'}, স্কোর ${score ?? '—'}, দাম ${analysis?.snapshot?.price ?? '—'}, ট্রেন্ড ${analysis?.snapshot?.trend || '—'}`);
          if (analysis?.suggestion?.reasonBn) facts.push(`কারণ: ${analysis.suggestion.reasonBn}`);
        } else patchStep(agentId, 'analyze', { status: 'error', detailBn: j.error || t('ব্যর্থ', 'Failed') });
      } catch { patchStep(agentId, 'analyze', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    };
    // টুল: নিউজ
    const doNews = () => {
      patchStep(agentId, 'news', { status: 'running' });
      const nb = analysis?.fundamental?.newsBlackout;
      const active = nb?.active === true;
      patchStep(agentId, 'news', { status: active ? 'warn' : 'done', detailBn: active ? (nb?.title || t('বড় খবরের উইন্ডো', 'High-impact news')) : t('বড় খবর নেই', 'No high-impact news') });
      facts.push(active ? `নিউজ ঝুঁকি: ${nb?.title || 'বড় খবর'} — ট্রেড এড়ানো উচিত` : 'নিউজ: বড় খবর নেই');
    };
    // টুল: সাজেশন কার্ড
    const doSuggest = async () => {
      patchStep(agentId, 'suggest', { status: 'running' });
      try {
        const r = await authFetch('/api/analysis/bot/suggest', { method: 'POST', headers: H, ...sig, body: JSON.stringify({ tf, pairs: [pair], settings: { balance: 1000, riskPct: 1 } }) });
        const j = await r.json();
        card = (j.cards && j.cards[0]) || (j.rejected && j.rejected[0]) || null;
        patchStep(agentId, 'suggest', { status: card && !card.blocked ? 'done' : 'warn', detailBn: card ? (card.blocked ? t('ব্লকড', 'Blocked') : `${t('রুল-ম্যাচ', 'Rule-match')} ${card.score}%`) : t('সেটআপ মেলেনি', 'No setup matched'), card });
        if (card) facts.push(`সাজেশন: ${card.direction} ${card.pair}, রুল-ম্যাচ ${card.score}%, ${card.blocked ? 'ব্লকড (' + (card.blockReasons || []).join(', ') + ')' : 'এন্ট্রি ' + card.entry + ', SL ' + card.slPrice + ', TP ' + card.tp1}`);
      } catch { patchStep(agentId, 'suggest', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    };
    // টুল: মার্কেট স্ক্যান / শীর্ষ সুযোগ (মার্কেট অ্যানালাইসিসের টুল)
    const doTop = async () => {
      patchStep(agentId, 'top', { status: 'running' });
      try {
        const r = await authFetch(`/api/analysis/top?tf=${tf}&limit=5`, sig);
        const j = await r.json();
        if (j.status === 'success') {
          opps = (j.opportunities || []).map((o: any) => ({ symbol: o.asset?.symbol || o.asset?.id, nameBn: o.asset?.nameBn, signal: o.signal, score: o.score, chance: o.chance, price: o.price, reasonBn: o.reasonBn }));
          patchStep(agentId, 'top', { status: 'done', detailBn: `${j.scanned || 0}টি স্ক্যান, ${opps.length}টি শীর্ষ সুযোগ` });
          facts.push(`স্ক্যান: ${j.scanned || 0}টি অ্যাসেট, শীর্ষ ${opps.length}টি — ${opps.map(o => `${o.symbol} ${o.signal} (স্কোর ${o.score})`).join('; ') || 'কোনো উচ্চ-সম্ভাবনা সেটআপ নেই'}`);
        } else patchStep(agentId, 'top', { status: 'warn', detailBn: j.error || t('স্ক্যান ব্যর্থ', 'Scan failed') });
      } catch { patchStep(agentId, 'top', { status: 'error', detailBn: t('সংযোগ ব্যর্থ', 'Connection failed') }); }
    };
    // টুল: AI ব্যাখ্যা / সমন্বিত উত্তর
    const doAI = async () => {
      patchStep(agentId, 'ai', { status: 'running' });
      const context = facts.join('\n');
      const q = `${t('নিচের সংগৃহীত তথ্যের ভিত্তিতে বাংলায় একটি সমন্বিত, সতর্ক মতামত দিন। সংখ্যা বানাবেন না; তথ্য অসম্পূর্ণ হলে "এখন ট্রেড নয়" বলুন।', 'Based on the collected facts below, give a consolidated, cautious view in Bengali. Do not invent numbers; if data is incomplete say "no trade now".')}\n\n${t('ব্যবহারকারীর প্রশ্ন:', 'User question:')} ${text}\n\n${t('সংগৃহীত তথ্য:', 'Collected facts:')}\n${context || t('(কোনো তথ্য সংগৃহীত হয়নি)', '(no facts collected)')}`;
      try {
        const r = await authFetch('/api/analysis/bot/chat', { method: 'POST', headers: H, ...sig, body: JSON.stringify({ question: q, pair: intent.pair || undefined, tf: intent.pair ? tf : undefined, modelId: modelId || undefined }) });
        const j = await r.json();
        if (j.status === 'success' && j.answer) {
          patchTurn(agentId, { answer: j.answer });
          patchStep(agentId, 'ai', { status: 'done', detailBn: j.modelId || 'AI' });
        } else {
          patchStep(agentId, 'ai', { status: 'warn', detailBn: t('AI অনুপলব্ধ — রুল-ভিত্তিক উত্তর', 'AI unavailable — rule-based answer') });
          patchTurn(agentId, { answer: buildFallbackAnswer(intent, facts, card, opps, isBn), answerError: j.error });
        }
      } catch {
        patchStep(agentId, 'ai', { status: 'warn', detailBn: t('AI অনুপলব্ধ — রুল-ভিত্তিক উত্তর', 'AI unavailable — rule-based answer') });
        patchTurn(agentId, { answer: buildFallbackAnswer(intent, facts, card, opps, isBn) });
      }
    };

    // পরিকল্পনা অনুযায়ী টুল চালানো
    if (intent.task === 'analyze') { await doData(); await doAnalyze(); doNews(); await doSuggest(); await doAI(); }
    else if (intent.task === 'scan' || intent.task === 'overview') { await doTop(); await doAI(); }
    else if (intent.task === 'news') { await doAnalyze(); doNews(); await doAI(); }
    else { await doAI(); }

    if (aliveRef.current) {
      patchTurn(agentId, { status: 'done', opportunities: opps });
      setBusy(false);
    }
  }, [authFetch, busy, isBn, patchStep, patchTurn, t, modelId]);

  // ড্যাশবোর্ড থেকে handoff (seed)
  useEffect(() => {
    if (seed && !busy) {
      const q = seed.question || `${seed.pair || ''} ${seed.tf || ''} ${t('বিশ্লেষণ করুন', 'analyze')}`.trim();
      const forced: AgentIntent = { pair: seed.pair || null, tf: seed.tf || '1h', task: seed.pair ? 'analyze' : 'chat' };
      onSeedConsumed?.();
      runTurn(q, forced);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  const submit = () => { const v = input.trim(); if (!v || busy) return; setInput(''); runTurn(v); };
  const quick = (q: string) => { if (!busy) runTurn(q); };

  const quickActions = [
    { label: t('EUR/USD 1h বিশ্লেষণ', 'Analyze EUR/USD 1h'), q: 'EUR/USD 1h বিশ্লেষণ করো' },
    { label: t('সেরা সেটআপ স্ক্যান', 'Scan best setups'), q: 'সেরা সেটআপ স্ক্যান করো' },
    { label: t('সোনার নিউজ ঝুঁকি', 'Gold news risk'), q: 'XAU/USD নিউজ ঝুঁকি কী?' },
    { label: t('বাজারের সারসংক্ষেপ', 'Market overview'), q: 'আজকের বাজারের সারসংক্ষেপ দাও' },
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* হেডার */}
      <div className="rounded-xl bg-gradient-to-br from-[#0a0f1e] to-[#130a1e] border border-[#a855f7]/30 px-3.5 py-3 flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 flex items-center justify-center shrink-0"><Bot className="w-4.5 h-4.5 text-[#c084fc]" /></div>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-extrabold text-slate-100 flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-[#c084fc]" />{t('এজেন্ট মোড', 'Agent Mode')}</div>
          <p className="text-[10px] text-slate-500">{t('কাজ লিখুন — এজেন্ট নিজে টুল চালিয়ে মার্কেট অ্যানালাইসিসে সাহায্য করে।', 'Describe a task — the agent runs tools to help with market analysis.')}</p>
        </div>
      </div>

      {/* কথোপকথন */}
      <div ref={scrollRef} className="flex flex-col gap-3 max-h-[520px] overflow-y-auto pr-1">
        {turns.length === 0 && (
          <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-6 text-center">
            <ListChecks className="w-7 h-7 text-[#06b6d4] mx-auto mb-2" />
            <p className="text-[12px] text-slate-300 font-bold mb-1">{t('যা জিজ্ঞেস করতে পারেন', 'Things you can ask')}</p>
            <p className="text-[10px] text-slate-500 mb-3">{t('যেমন: "EUR/USD 1h বিশ্লেষণ করো", "সেরা সেটআপ স্ক্যান করো", "সোনার নিউজ ঝুঁকি কী?"', 'e.g. "Analyze EUR/USD 1h", "Scan best setups", "Gold news risk?"')}</p>
            <div className="flex flex-wrap gap-1.5 justify-center">
              {quickActions.map(qa => <button key={qa.label} type="button" onClick={() => quick(qa.q)} className="px-2.5 py-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[10px] font-bold hover:text-slate-100 hover:border-[#a855f7]/40 transition">{qa.label}</button>)}
            </div>
          </div>
        )}
        {turns.map(turn => turn.role === 'user' ? (
          <div key={turn.id} className="self-end max-w-[85%] rounded-xl rounded-br-sm bg-[#a855f7]/15 border border-[#a855f7]/40 px-3 py-2 text-[12px] text-slate-100">{turn.text}</div>
        ) : (
          <div key={turn.id} className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2.5">
            {/* পরিকল্পনা */}
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <Zap className="w-3 h-3 text-[#c084fc] shrink-0" />
              <span className="font-bold text-slate-300">{t('পরিকল্পনা:', 'Plan:')}</span>
              <span className="truncate">{turn.intent ? ({ analyze: t('ডেটা→বিশ্লেষণ→নিউজ→সাজেশন→AI', 'data→analysis→news→suggest→AI'), scan: t('স্ক্যান→সেরা→AI', 'scan→best→AI'), overview: t('স্ক্যান→শীর্ষ→সারসংক্ষেপ', 'scan→top→summary'), news: t('বিশ্লেষণ→নিউজ', 'analysis→news'), chat: t('নলেজ+AI', 'knowledge+AI') }[turn.intent.task]) : ''}</span>
              {turn.intent?.pair && <span className="px-1.5 py-0.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] font-bold shrink-0">{turn.intent.pair} · {turn.intent.tf}</span>}
            </div>
            {/* টুল-স্টেপ */}
            <div className="flex flex-col gap-1.5">
              {(turn.steps || []).map(s => (
                <div key={s.key} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-[10px]">
                    <StepIcon status={s.status} />
                    <span className="text-[#06b6d4]">{toolIcon(s.key)}</span>
                    <span className="text-slate-200 font-bold shrink-0">{isBn ? s.labelBn : s.labelEn}</span>
                    {s.detailBn && <span className="text-slate-500 truncate">— {s.detailBn}</span>}
                  </div>
                  {s.card && <div className="pl-5"><SuggestCardView card={s.card} isBn={isBn} /></div>}
                </div>
              ))}
            </div>
            {/* শীর্ষ সুযোগ */}
            {turn.opportunities && turn.opportunities.length > 0 && (
              <div className="flex flex-col gap-1 rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
                <div className="text-[9px] font-bold text-slate-400 flex items-center gap-1"><Radar className="w-3 h-3" />{t('শীর্ষ সুযোগ', 'Top opportunities')}</div>
                {turn.opportunities.map(o => (
                  <div key={o.symbol} className="flex items-center gap-2 text-[10px]">
                    <span className={`px-1.5 py-0.5 rounded text-[8px] font-extrabold border flex items-center gap-0.5 ${o.signal === 'BUY' ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300' : 'bg-rose-500/15 border-rose-500/50 text-rose-300'}`}>{o.signal === 'BUY' ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />}{o.signal}</span>
                    <span className="text-slate-200 font-bold">{o.symbol}</span>
                    <span className="text-slate-500">{t('স্কোর', 'score')} {o.score}</span>
                    <span className="text-slate-400 ml-auto">{o.price}</span>
                  </div>
                ))}
              </div>
            )}
            {/* উত্তর */}
            {turn.answer && (
              <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
                <div className="text-[9px] font-bold text-[#c084fc] flex items-center gap-1 mb-1"><MessageSquare className="w-3 h-3" />{t('এজেন্টের উত্তর', 'Agent answer')}</div>
                <pre className="text-[11px] text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">{turn.answer}</pre>
              </div>
            )}
            {turn.status === 'working' && !turn.answer && <div className="text-[10px] text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3 h-3 animate-spin" />{t('এজেন্ট কাজ করছে…', 'Agent working…')}</div>}
            <p className="text-[8px] text-slate-600 italic border-t border-[#1e293b] pt-1.5 flex items-center gap-1"><ShieldCheck className="w-2.5 h-2.5" />{DISCLAIMER}</p>
          </div>
        ))}
      </div>

      {/* মডেল পিকার — নির্দিষ্ট ফ্রি মডেল বা অটো */}
      {modelOptions.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-2.5 py-1.5">
          <Cpu className="w-3.5 h-3.5 text-[#06b6d4] shrink-0" />
          <span className="text-[10px] text-slate-500 font-bold shrink-0">{t('মডেল', 'Model')}</span>
          <select value={modelId} onChange={e => setModelId(e.target.value)} className="flex-1 bg-[#0f172a] border border-[#1e293b] rounded-lg px-2 py-1 text-slate-200 text-[11px] focus:outline-none focus:border-[#a855f7]/60 min-w-0">
            <option value="">{t('অটো — সেরা ফ্রি মডেল (ভোট অনুযায়ী)', 'Auto — best free model (by votes)')}</option>
            {modelOptions.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>
      )}

      {/* ইনপুট */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] p-2 flex items-end gap-2">
        <textarea
          value={input} onChange={e => setInput(e.target.value)} rows={1}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
          placeholder={t('এজেন্টকে কাজ দিন… (যেমন: EUR/USD 1h বিশ্লেষণ করো)', 'Give the agent a task… (e.g. Analyze EUR/USD 1h)')}
          className="flex-1 bg-[#0f172a] border border-[#1e293b] rounded-lg px-3 py-2 text-slate-100 text-[12px] focus:outline-none focus:border-[#a855f7]/60 resize-none max-h-28"
        />
        <button type="button" onClick={submit} disabled={busy || !input.trim()} className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#a855f7]/30 to-[#06b6d4]/30 border border-[#a855f7]/50 text-slate-100 text-[12px] font-extrabold disabled:opacity-50 hover:from-[#a855f7]/40 hover:to-[#06b6d4]/40 transition shrink-0">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}{t('পাঠান', 'Send')}
        </button>
      </div>
      {turns.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {quickActions.map(qa => <button key={qa.label} type="button" onClick={() => quick(qa.q)} disabled={busy} className="px-2 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-400 text-[9px] font-bold disabled:opacity-50 hover:text-slate-200 transition">{qa.label}</button>)}
        </div>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  রুল-ভিত্তিক ফলব্যাক উত্তর (AI key না থাকলেও কাজ করে)               */
/* ------------------------------------------------------------------ */
function buildFallbackAnswer(intent: AgentIntent, facts: string[], card: SuggestCard | null, opps: OppItem[], isBn: boolean): string {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const lines: string[] = [];
  if (intent.task === 'scan' || intent.task === 'overview') {
    if (opps && opps.length) {
      lines.push(t('স্ক্যান করে শীর্ষ সুযোগ পাওয়া গেছে (স্কোর = রুল-ম্যাচ, win% নয়):', 'Scanned — top opportunities found (score = rule-match, not win%):'));
      for (const o of opps) lines.push(`• ${o.symbol}: ${o.signal}, ${t('স্কোর', 'score')} ${o.score}, ${t('দাম', 'price')} ${o.price}${o.reasonBn ? ' — ' + o.reasonBn : ''}`);
    } else {
      lines.push(t('এই মুহূর্তে কোনো উচ্চ-সম্ভাবনা সেটআপ মেলেনি — এখন ট্রেড নয়।', 'No high-chance setup matched right now — no trade now.'));
    }
  } else if (intent.task === 'news') {
    const newsFact = facts.find(f => f.startsWith('নিউজ'));
    lines.push(newsFact || t('নিউজ তথ্য পাওয়া যানি।', 'News info unavailable.'));
  } else if (intent.task === 'analyze') {
    for (const f of facts) lines.push('• ' + f);
    if (card) {
      if (card.blocked) lines.push(t(`সাজেশন ব্লকড: ${(card.blockReasons || []).join(', ')} — এখন ট্রেড নয়।`, `Suggestion blocked: ${(card.blockReasons || []).join(', ')} — no trade now.`));
      else lines.push(t(`সাজেশন: ${card.direction} ${card.pair}, এন্ট্রি ${card.entry}, SL ${card.slPrice}, TP ${card.tp1}, RR ${card.rr}×, লট ${card.lot}।`, `Suggestion: ${card.direction} ${card.pair}, entry ${card.entry}, SL ${card.slPrice}, TP ${card.tp1}, RR ${card.rr}×, lot ${card.lot}.`));
    }
  } else {
    lines.push(t('আপনার প্রশ্ন পেয়েছি। বিস্তারিত AI উত্তরের জন্য "key ও নলেজ" ট্যাবে একটি এআই মডেলের key যুক্ত করুন।', 'Got your question. For a detailed AI answer, connect an AI model key in the "Keys & Knowledge" tab.'));
  }
  lines.push('');
  lines.push(t('সতর্কতা: শুধু আসল ডেটা ব্যবহার করা হয়েছে; তথ্য অসম্পূর্ণ হলে ট্রেড করবেন না।', 'Caution: only real data was used; do not trade if information is incomplete.'));
  lines.push(DISCLAIMER);
  return lines.join('\n');
}

/**
 * ============================================================================
 *  Tradebd AI এজেন্ট — ক্লিন ও সিম্পল UI (নতুন)
 * ============================================================================
 *  ব্যবহারকারীর চায়া অনুযায়ী সামনে তিনটি ট্যাব:
 *    ১) এজেন্ট — এক ক্লিকে মার্কেট অ্যানালাইসিস (ডেটা→বিশ্লেষণ→নিউজ→সাজেশন→AI)
 *    ২) মার্কেট অ্যানালাইসিস — আগের পূর্ণ ড্যাশবোর্ড (চার্ট/ইন্ডিকেটর/স্ক্যান/
 *       MTF/ফিবোনাচি/ব্যাকটেস্ট) — AnalysisDashboard, প্রপ হিসেবে আসে
 *    ৩) key ও নলেজ — এআই মডেল + লাইভ মার্কেট ডাটা-র key সংযোগ এবং নলেজ
 *       যোগ/সম্পাদনা + ব্যাকআপ — এক ট্যাবে একসাথে
 *  বাকি সব (মডেল রেজিস্ট্রি, জার্নাল, বাল্ক ইম্পোর্ট, আলাদা চ্যাট/ডেটা টেস্টার)
 *  ব্যাকএন্ডে থাকে — এজেন্ট নিজেই সেগুলো ব্যবহার করে।
 *  key কখনো ব্রাউজারে ফেরত আসে না; শুধু "আছে/নেই" স্ট্যাটাস দেখানো হয়।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot, Sparkles, KeyRound, BookOpen, Loader2, CheckCircle2, AlertTriangle, BarChart3,
  Plus, Trash2, Pencil, Power, Download, Upload, ShieldCheck, ChevronDown, ChevronUp,
} from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';
import { AgentRunner } from './AiAgent';
import { useLanguage } from '../../context/LanguageContext';

const DISCLAIMER = 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।';
const inputCls = 'bg-[#0f172a] border border-[#1e293b] rounded-lg px-2.5 py-2 text-slate-100 text-[12px] focus:outline-none focus:border-[#a855f7]/60 w-full';
const btnPrimary = 'flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[12px] font-bold disabled:opacity-50 hover:bg-[#a855f7]/30 transition';
const btnGhost = 'flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[11px] font-bold disabled:opacity-50 hover:text-slate-100 transition';

/* ------------------------------------------------------------------ */
/*  API key প্যানেল — এআই মডেল + লাইভ মার্কেট ডাটা                       */
/* ------------------------------------------------------------------ */
interface ProviderStatus {
  id: string; name: string; keyPresent: boolean; keyCount: number; keySource: 'panel' | 'env' | 'none';
  billingWarning: boolean; note_bn: string; modelCounts: { active: number; testing: number; inactive: number; cooldown: number };
}
interface DataConfig { keyPresent: { twelvedata: boolean; alphavantage: boolean; yahoo: boolean }; keySource?: Record<string, string>; }

const KeyBadge: React.FC<{ present: boolean; source?: string; isBn: boolean }> = ({ present, source, isBn }) => (
  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${present ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#1e293b] border-[#334155] text-slate-500'}`}>
    {present ? (isBn ? 'সংযুক্ত' : 'Connected') : (isBn ? 'key নেই' : 'No key')}{present && source === 'panel' ? ' · প্যানেল' : present && source === 'env' ? ' · .env' : ''}
  </span>
);

export const KeysPanel: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const { authFetch } = auth; // stable callback — effect deps-এ নিরাপদ
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [dataCfg, setDataCfg] = useState<DataConfig | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, d] = await Promise.all([
        authFetch('/api/analysis/bot/ai/providers').then(r => r.json()),
        authFetch('/api/analysis/bot/data/config').then(r => r.json()),
      ]);
      if (p.status === 'success') setProviders(p.providers || []);
      if (d.status === 'success') setDataCfg(d);
    } catch { /* session handled by authFetch */ }
  }, [authFetch]);
  useEffect(() => { load(); }, [load]);

  const saveAi = useCallback(async (pid: string) => {
    setBusy(pid); setMsg(null);
    try {
      const r = await authFetch('/api/analysis/bot/ai/keys', { method: 'POST', body: JSON.stringify({ providerId: pid, key: val }) });
      const j = await r.json();
      if (j.status === 'success') { const n = j.autoSetup?.active || 0; setMsg(n > 0 ? t(`সংযুক্ত! ${n}টি ফ্রি মডেল সক্রিয় হয়েছে।`, `Connected! ${n} free models active.`) : t('key সংযুক্ত হয়েছে। মডেল খোঁজা চলছে…', 'Key connected. Discovering models…')); setVal(''); setOpen(null); await load(); }
      else setMsg(j.error || t('ব্যর্থ হয়েছে।', 'Failed.'));
    } catch { setMsg(t('সংযোগ করা যায়নি।', 'Could not connect.')); }
    setBusy(null);
  }, [authFetch, val, load, t]);

  const removeAi = useCallback(async (pid: string) => {
    setBusy(pid);
    try { await authFetch('/api/analysis/bot/ai/keys/remove', { method: 'POST', body: JSON.stringify({ providerId: pid }) }); setMsg(t('key মুছে ফেলা হয়েছে।', 'Key removed.')); setOpen(null); await load(); } catch { /* */ }
    setBusy(null);
  }, [authFetch, load, t]);

  const saveData = useCallback(async (source: string) => {
    setBusy(source); setMsg(null);
    try {
      const r = await authFetch('/api/analysis/bot/data/keys', { method: 'POST', body: JSON.stringify({ source, key: val }) });
      const j = await r.json();
      if (j.status === 'success') { setMsg(t('মার্কেট-ডাটা key সংযুক্ত হয়েছে।', 'Market-data key connected.')); setVal(''); setOpen(null); await load(); }
      else setMsg(j.error || t('ব্যর্থ হয়েছে।', 'Failed.'));
    } catch { setMsg(t('সংযোগ করা যায়নি।', 'Could not connect.')); }
    setBusy(null);
  }, [authFetch, val, load, t]);

  const removeData = useCallback(async (source: string) => {
    setBusy(source);
    try { await authFetch('/api/analysis/bot/data/keys/remove', { method: 'POST', body: JSON.stringify({ source }) }); setMsg(t('key মুছে ফেলা হয়েছে।', 'Key removed.')); setOpen(null); await load(); } catch { /* */ }
    setBusy(null);
  }, [authFetch, load, t]);

  const toggleOpen = (id: string) => { setOpen(o => o === id ? null : id); setVal(''); setMsg(null); };

  const keyEditor = (id: string, present: boolean, source: string | undefined, onSave: () => void, onRemove: () => void) => (
    <div className="flex flex-col gap-2 pt-2">
      <input type="password" value={val} onChange={e => setVal(e.target.value)} className={inputCls} placeholder={t('key পেস্ট করুন (একাধিক হলে কমা দিন)', 'Paste key (comma-separate for multiple)')} autoComplete="off" />
      <div className="flex gap-2">
        <button type="button" onClick={onSave} disabled={busy === id || !val.trim()} className={btnPrimary}>{busy === id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}{busy === id ? t('সংযোগ হচ্ছে…', 'Connecting…') : t('সংরক্ষণ', 'Save')}</button>
        {present && source === 'panel' && <button type="button" onClick={onRemove} disabled={busy === id} className={btnGhost}><Trash2 className="w-3.5 h-3.5" />{t('মুছুন', 'Remove')}</button>}
      </div>
      <p className="text-[10px] text-slate-500 flex items-start gap-1"><ShieldCheck className="w-3 h-3 mt-0.5 shrink-0" />{t('key শুধু সার্ভারে জমা হয় — কোড/git/ব্রাউজারে যায় না, দেখানোও হয় না।', 'Key stays on the server only — never in code/git/browser, never shown.')}</p>
    </div>
  );

  const dataSources: Array<{ id: 'twelvedata' | 'alphavantage'; name: string; hint: string }> = [
    { id: 'twelvedata', name: 'Twelve Data', hint: t('ফ্রি টিয়ার: ~৮০০ কল/দিন। twelvedata.com থেকে key নিন।', 'Free tier ~800 calls/day. Get a key at twelvedata.com.') },
    { id: 'alphavantage', name: 'Alpha Vantage', hint: t('ফ্রি টিয়ার: ~২৫ কল/দিন। alphavantage.co থেকে key নিন।', 'Free tier ~25 calls/day. Get a key at alphavantage.co.') },
  ];

  return (
    <div className="flex flex-col gap-4">
      {msg && <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-3 py-2 text-[11px] text-slate-300">{msg}</div>}

      {/* এআই মডেল */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-3.5 flex flex-col gap-2">
        <h3 className="text-[13px] font-extrabold text-slate-100 flex items-center gap-2"><Sparkles className="w-4 h-4 text-[#c084fc]" />{t('এআই মডেল', 'AI models')}</h3>
        <p className="text-[11px] text-slate-500">{t('যেকোনো একটি প্রোভাইডারের key দিলেই চলে। key বসালেই ফ্রি মডেল নিজে থেকে খুঁজে সক্রিয় হয়। শুধু ফ্রি মডেল ব্যবহার হয়।', 'Connect any one provider. Free models are discovered & activated automatically. Free models only.')}</p>
        <div className="flex flex-col divide-y divide-[#1e293b]">
          {providers.map(p => (
            <div key={p.id} className="py-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[12px] font-bold text-slate-200 flex-1 min-w-0 truncate">{p.name}</span>
                {p.modelCounts.active > 0 && <span className="text-[10px] text-emerald-300 font-bold">{p.modelCounts.active} {t('মডেল সক্রিয়', 'active')}</span>}
                <KeyBadge present={p.keyPresent} source={p.keySource} isBn={isBn} />
                <button type="button" onClick={() => toggleOpen(p.id)} className={btnGhost}>{open === p.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}{p.keyPresent ? t('বদলান', 'Change') : t('key দিন', 'Add key')}</button>
              </div>
              {open === p.id && keyEditor(p.id, p.keyPresent, p.keySource, () => saveAi(p.id), () => removeAi(p.id))}
            </div>
          ))}
        </div>
      </div>

      {/* লাইভ মার্কেট ডাটা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-3.5 flex flex-col gap-2">
        <h3 className="text-[13px] font-extrabold text-slate-100 flex items-center gap-2"><KeyRound className="w-4 h-4 text-[#06b6d4]" />{t('লাইভ মার্কেট ডাটা', 'Live market data')}</h3>
        <p className="text-[11px] text-slate-500">{t('Yahoo বিনা key-তে চলে। আরও নির্ভুলতার জন্য TwelveData / AlphaVantage key দিতে পারেন। শুধু আসল ডেটা — ডেমো নয়।', 'Yahoo works without a key. Add TwelveData / AlphaVantage for more accuracy. Real data only — no demo.')}</p>
        <div className="flex flex-col divide-y divide-[#1e293b]">
          <div className="py-2.5 flex items-center gap-2 flex-wrap">
            <span className="text-[12px] font-bold text-slate-200 flex-1">Yahoo Finance</span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold border bg-emerald-500/10 border-emerald-500/40 text-emerald-300">{t('key ছাড়া চলে', 'Keyless')}</span>
          </div>
          {dataSources.map(ds => {
            const present = !!dataCfg?.keyPresent?.[ds.id];
            const source = dataCfg?.keySource?.[ds.id];
            return (
              <div key={ds.id} className="py-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12px] font-bold text-slate-200 flex-1">{ds.name}</span>
                  <KeyBadge present={present} source={source} isBn={isBn} />
                  <button type="button" onClick={() => toggleOpen(ds.id)} className={btnGhost}>{open === ds.id ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}{present ? t('বদলান', 'Change') : t('key দিন', 'Add key')}</button>
                </div>
                {open === ds.id && (<div className="flex flex-col gap-1"><p className="text-[10px] text-slate-500 pt-1">{ds.hint}</p>{keyEditor(ds.id, present, source, () => saveData(ds.id), () => removeData(ds.id))}</div>)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  নলেজ প্যানেল — বটকে শেখানোর তথ্য + ব্যাকআপ                          */
/* ------------------------------------------------------------------ */
type KnowledgeType = 'strategy' | 'article' | 'video' | 'data-note' | 'sources' | 'pairs' | 'system-rules';
interface KnowledgeEntry { id: string; type: KnowledgeType; title: string; body: string; link: string; tags: string[]; enabled: boolean; alwaysSend: boolean; source: string; createdAt: number; updatedAt: number; }
const TYPE_LABEL: Record<KnowledgeType, [string, string]> = {
  'strategy': ['স্ট্র্যাটেজি', 'Strategy'], 'article': ['আর্টিকেল', 'Article'], 'video': ['ভিডিও', 'Video'],
  'data-note': ['ডেটা নোট', 'Data note'], 'sources': ['সোর্স তালিকা', 'Sources'], 'pairs': ['পেয়ার তালিকা', 'Pairs'], 'system-rules': ['সিস্টেম নিয়ম', 'System rules'],
};
const EMPTY_FORM = { type: 'strategy' as KnowledgeType, title: '', body: '', link: '', tags: '', alwaysSend: false };

export const KnowledgePanel: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const { authFetch } = auth; // stable callback — effect deps-এ নিরাপদ
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { const r = await authFetch('/api/analysis/bot/knowledge'); const j = await r.json(); if (j.status === 'success') setEntries(j.entries || []); } catch { /* */ }
  }, [authFetch]);
  useEffect(() => { load(); }, [load]);

  const save = useCallback(async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const payload = { type: form.type, title: form.title, body: form.body, link: form.link, tags: form.tags.split(',').map(x => x.trim()).filter(Boolean), alwaysSend: form.alwaysSend };
      const url = editingId ? `/api/analysis/bot/knowledge/${editingId}` : '/api/analysis/bot/knowledge';
      const r = await authFetch(url, { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      const j = await r.json();
      if (j.status === 'success') { setMsg(editingId ? t('সম্পাদনা সংরক্ষিত।', 'Edit saved.') : t('নলেজ যোগ হয়েছে।', 'Knowledge added.')); setForm({ ...EMPTY_FORM }); setEditingId(null); setShowForm(false); await load(); }
      else setErr(j.error || t('সংরক্ষণ ব্যর্থ।', 'Save failed.'));
    } catch { setErr(t('সংরক্ষণ ব্যর্থ।', 'Save failed.')); }
    setBusy(false);
  }, [authFetch, form, editingId, load, t]);

  const remove = useCallback(async (id: string) => {
    if (!confirm(t('এই এন্ট্রি মুছে ফেলবেন?', 'Delete this entry?'))) return;
    try { await authFetch(`/api/analysis/bot/knowledge/${id}`, { method: 'DELETE' }); await load(); } catch { /* */ }
  }, [authFetch, load, t]);

  const toggle = useCallback(async (id: string) => {
    try { await authFetch(`/api/analysis/bot/knowledge/${id}/toggle`, { method: 'POST', body: JSON.stringify({}) }); await load(); } catch { /* */ }
  }, [authFetch, load]);

  const startEdit = (e: KnowledgeEntry) => { setEditingId(e.id); setForm({ type: e.type, title: e.title, body: e.body, link: e.link, tags: e.tags.join(', '), alwaysSend: e.alwaysSend }); setShowForm(true); setMsg(null); setErr(null); };

  const exportBackup = useCallback(async () => {
    try {
      const r = await authFetch('/api/analysis/bot/knowledge/export'); const j = await r.json();
      if (j.status === 'success') { const blob = new Blob([JSON.stringify(j.export, null, 2)], { type: 'application/json' }); const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = `tradebd-knowledge-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(u); setMsg(t('ব্যাকআপ ডাউনলোড হয়েছে।', 'Backup downloaded.')); }
    } catch { /* */ }
  }, [authFetch, t]);

  const importBackup = useCallback(async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()); const list = Array.isArray(parsed) ? parsed : parsed.entries;
      if (!Array.isArray(list)) throw new Error('bad');
      const r = await authFetch('/api/analysis/bot/knowledge/import', { method: 'POST', body: JSON.stringify({ entries: list, mode: 'merge' }) }); const j = await r.json();
      if (j.status === 'success') { setMsg(t(`ইম্পোর্ট: ${j.imported}টি যোগ, ${j.duplicates}টি ডুপ্লিকেট বাদ।`, `Import: ${j.imported} added, ${j.duplicates} duplicates skipped.`)); await load(); }
      else setErr(j.error || t('ইম্পোর্ট ব্যর্থ।', 'Import failed.'));
    } catch { setErr(t('ফাইলটি বৈধ নলেজ JSON নয়।', 'Not a valid knowledge JSON file.')); }
    if (fileRef.current) fileRef.current.value = '';
  }, [authFetch, load, t]);

  return (
    <div className="flex flex-col gap-4">
      {/* হেডার + ব্যাকআপ */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-3 flex items-center gap-2 flex-wrap">
        <h3 className="text-[13px] font-extrabold text-slate-100 flex items-center gap-2 flex-1"><BookOpen className="w-4 h-4 text-[#c084fc]" />{t('নলেজ', 'Knowledge')} <span className="text-slate-500 font-normal text-[11px]">({entries.length})</span></h3>
        <button type="button" onClick={() => { setShowForm(s => !s); setEditingId(null); setForm({ ...EMPTY_FORM }); }} className={btnPrimary}><Plus className="w-3.5 h-3.5" />{t('নতুন', 'Add')}</button>
        <button type="button" onClick={exportBackup} className={btnGhost}><Download className="w-3.5 h-3.5" />{t('ব্যাকআপ', 'Export')}</button>
        <button type="button" onClick={() => fileRef.current?.click()} className={btnGhost}><Upload className="w-3.5 h-3.5" />{t('ইম্পোর্ট', 'Import')}</button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importBackup(f); }} />
      </div>
      {msg && <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-3 py-2 text-[11px] text-slate-300">{msg}</div>}
      {err && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-3 py-2 text-[11px] text-rose-200">{err}</div>}

      {/* ফর্ম */}
      {showForm && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-3.5 flex flex-col gap-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1"><span className="text-[10px] text-slate-500 font-bold">{t('ধরন', 'Type')}</span>
              <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value as KnowledgeType, alwaysSend: e.target.value === 'system-rules' ? true : (f.type === 'system-rules' ? false : f.alwaysSend) }))} className={inputCls}>
                {(Object.keys(TYPE_LABEL) as KnowledgeType[]).map(k => <option key={k} value={k}>{t(TYPE_LABEL[k][0], TYPE_LABEL[k][1])}</option>)}
              </select></label>
            <label className="flex flex-col gap-1"><span className="text-[10px] text-slate-500 font-bold">{t('শিরোনাম', 'Title')}</span>
              <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} maxLength={200} className={inputCls} placeholder={t('যেমন: ওয়ান-আওয়ার ব্রেকআউট', 'e.g. One-hour breakout')} /></label>
          </div>
          <label className="flex flex-col gap-1"><span className="text-[10px] text-slate-500 font-bold">{t('বিস্তারিত', 'Details')}</span>
            <textarea value={form.body} onChange={e => setForm(f => ({ ...f, body: e.target.value }))} rows={5} maxLength={50000} className={`${inputCls} font-mono resize-y`} placeholder={t('নিয়ম/তথ্য লিখুন…', 'Write the rule/info…')} /></label>
          {form.type === 'video' && <p className="text-[10px] text-amber-300 flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{t('ভিডিও থেকে বট শুধু আপনার দেওয়া সারাংশ/ট্রান্সক্রিপ্ট শিখবে।', 'From video the bot only learns the summary/transcript you provide.')}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1"><span className="text-[10px] text-slate-500 font-bold">{t('লিংক (ঐচ্ছিক)', 'Link (optional)')}</span>
              <input value={form.link} onChange={e => setForm(f => ({ ...f, link: e.target.value }))} maxLength={500} className={inputCls} placeholder="https://…" /></label>
            <label className="flex flex-col gap-1"><span className="text-[10px] text-slate-500 font-bold">{t('ট্যাগ (কমা দিয়ে)', 'Tags (comma-separated)')}</span>
              <input value={form.tags} onChange={e => setForm(f => ({ ...f, tags: e.target.value }))} className={inputCls} placeholder="breakout, eur-usd" /></label>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={save} disabled={busy || !form.title.trim() || !form.body.trim()} className={btnPrimary}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}{editingId ? t('সম্পাদনা সংরক্ষণ', 'Save edit') : t('যোগ করুন', 'Add')}</button>
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); setForm({ ...EMPTY_FORM }); }} className={btnGhost}>{t('বাতিল', 'Cancel')}</button>
          </div>
        </div>
      )}

      {/* তালিকা */}
      <div className="flex flex-col gap-2">
        {entries.length === 0 && <p className="text-[11px] text-slate-500 italic text-center py-4">{t('এখনো কোনো নলেজ নেই। "নতুন" চেপে যোগ করুন।', 'No knowledge yet. Tap "Add" to create.')}</p>}
        {entries.map(e => (
          <div key={e.id} className={`rounded-xl bg-[#0a0f1e] border px-4 py-3 flex flex-col gap-1.5 ${e.enabled ? 'border-[#1e293b]' : 'border-[#1e293b] opacity-60'}`}>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-full bg-[#a855f7]/15 border border-[#a855f7]/40 text-[#c084fc] text-[9px] font-bold">{t(TYPE_LABEL[e.type]?.[0] || e.type, TYPE_LABEL[e.type]?.[1] || e.type)}</span>
              <span className="text-[12px] font-bold text-slate-200 flex-1 min-w-0 truncate">{e.title}</span>
              <button type="button" onClick={() => toggle(e.id)} className={`p-1.5 rounded-lg border ${e.enabled ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300' : 'bg-[#0f172a] border-[#1e293b] text-slate-500'}`} title={e.enabled ? t('চালু', 'On') : t('বন্ধ', 'Off')}><Power className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => startEdit(e)} className="p-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 hover:text-slate-100" title={t('সম্পাদনা', 'Edit')}><Pencil className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => remove(e.id)} className="p-1.5 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-400 hover:text-rose-300" title={t('মুছুন', 'Delete')}><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
            <p className="text-[11px] text-slate-400 line-clamp-2 whitespace-pre-wrap">{e.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  মূল শেল — ৩ ট্যাব                                                   */
/* ------------------------------------------------------------------ */
export const AgentSimple: React.FC<{ auth: AnalysisAuth; analysisPanel?: React.ReactNode }> = ({ auth, analysisPanel }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [tab, setTab] = useState<'agent' | 'analysis' | 'setup'>('agent');

  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-8 text-center">
        <ShieldCheck className="w-9 h-9 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
      </div>
    );
  }

  const tabs: Array<[typeof tab, string, string, React.ReactNode]> = [
    ['agent', t('এজেন্ট', 'Agent'), 'Agent', <Sparkles className="w-4 h-4" key="a" />],
    ['analysis', t('মার্কেট অ্যানালাইসিস', 'Market Analysis'), 'Market Analysis', <BarChart3 className="w-4 h-4" key="m" />],
    ['setup', t('key ও নলেজ', 'Keys & Knowledge'), 'Keys & Knowledge', <KeyRound className="w-4 h-4" key="k" />],
  ];

  return (
    <div className="flex flex-col gap-4 flex-1">
      {/* হেডার */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#a855f7]/40 to-[#06b6d4]/40 border border-[#a855f7]/50 flex items-center justify-center shrink-0"><Bot className="w-5 h-5 text-[#c084fc]" /></div>
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] font-extrabold text-slate-100 flex items-center gap-2">{t('Tradebd AI এজেন্ট', 'Tradebd AI Agent')}<span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold">{t('সক্রিয়', 'active')}</span></h2>
          <p className="text-[11px] text-slate-500">{t('এক ক্লিকে মার্কেট অ্যানালাইসিস — শুধু আসল ডেটা।', 'One-click market analysis — real data only.')}</p>
        </div>
      </div>

      {/* ট্যাব */}
      <div className="flex flex-wrap gap-1.5 rounded-xl bg-[#0a0f1e] border border-[#1e293b] p-1.5">
        {tabs.map(([key, label, , icon]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`flex-1 min-w-[120px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-bold transition ${tab === key ? 'bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc]' : 'text-slate-400 border border-transparent hover:text-slate-200'}`}>{icon}{label}</button>
        ))}
      </div>

      {/* এজেন্ট সবসময় mounted থাকে (লুকানো) — ট্যাব বদলালে চলমান রান/রিপোর্ট হারায় না */}
      <div className={tab === 'agent' ? '' : 'hidden'}><AgentRunner auth={auth} isBn={isBn} /></div>
      {tab === 'analysis' && analysisPanel}
      {tab === 'setup' && (
        <>
          <KeysPanel auth={auth} isBn={isBn} />
          <KnowledgePanel auth={auth} isBn={isBn} />
        </>
      )}

      <p className="text-[10px] text-slate-600 italic text-center">{DISCLAIMER}</p>
    </div>
  );
};

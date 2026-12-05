/**
 * ============================================================================
 *  Tradebd — জার্নাল + পারফরম্যান্স (§৮) ও বাল্ক ইম্পোর্ট (§৯) প্যানেল
 * ============================================================================
 *  unified AI এজেন্টের ভেতরে দুটি ট্যাব। হিসাব সার্ভারে (প্রোগ্রাম), AI নয়।
 *  জার্নাল: লাভ/লস/নেওয়া হয়নি + pips; পারফরম্যান্স: expectancy, maxDD, per-strategy;
 *  <১০০ ট্রেড ⇒ হুবহু ব্যানার। ইম্পোর্ট: সাইট-আবিষ্কার/পেস্ট → প্রিভিউ → চেকবক্স →
 *  রিপোর্ট + ব্যাচ-undo; সংবেদনশীল তথ্য বাদ; নলেজ পরীক্ষা (৫ প্রশ্ন)।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen, Loader2, Plus, Trash2, TrendingUp, TrendingDown, Minus, RefreshCw,
  Radar, FileText, Undo2, GraduationCap, AlertTriangle, CheckCircle2, ShieldAlert,
} from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';

const PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CHF', 'USD/CAD', 'NZD/USD', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'EUR/AUD', 'GBP/AUD', 'AUD/JPY', 'XAU/USD', 'XAG/USD'];
const TFS = ['5m', '15m', '1h', '4h', '1d'];
const inputCls = 'bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px] focus:outline-none focus:border-[#a855f7]/60';
const btnPrimary = 'flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50 hover:bg-[#a855f7]/30 transition';
const btnGhost = 'flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[10px] font-bold disabled:opacity-50 hover:text-slate-100 transition';

/* ------------------------------------------------------------------ */
/*  §৮ জার্নাল + পারফরম্যান্স                                            */
/* ------------------------------------------------------------------ */
interface JournalEntry { id: string; pair: string; direction: string; strategy: string; tf: string; result: 'WIN' | 'LOSS' | 'SKIPPED'; pips: number; note: string; at: number; }
interface StrategyPerf { strategy: string; trades: number; wins: number; losses: number; winRate: number; avgPips: number; expectancy: number; }
interface PerformanceReport {
  total: number; wins: number; losses: number; skipped: number; winRate: number; avgWinPips: number; avgLossPips: number;
  costPips: number; expectancy: number; totalPips: number; maxDrawdownPips: number; profitFactor: number | null;
  currentStreak?: { kind: 'WIN' | 'LOSS' | 'NONE'; count: number };
  perStrategy: StrategyPerf[]; reliable: boolean; bannerBn: string | null;
}

const Stat: React.FC<{ label: string; value: string; tone?: string }> = ({ label, value, tone }) => (
  <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
    <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wide">{label}</div>
    <div className={`text-sm font-extrabold ${tone || 'text-slate-100'}`}>{value}</div>
  </div>
);

export const JournalPanel: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [report, setReport] = useState<PerformanceReport | null>(null);
  const [cost, setCost] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({ pair: 'EUR/USD', direction: 'BUY', result: 'WIN' as 'WIN' | 'LOSS' | 'SKIPPED', pips: 20, strategy: '', tf: '1h', note: '' });

  const load = useCallback(async () => {
    try {
      const [er, pr] = await Promise.all([
        auth.authFetch('/api/analysis/bot/journal'),
        auth.authFetch(`/api/analysis/bot/journal/performance?cost=${cost}`),
      ]);
      const ej = await er.json(); const pj = await pr.json();
      if (ej.status === 'success') setEntries(ej.entries || []);
      if (pj.status === 'success') setReport(pj.report || null);
    } catch { /* session expired handled by authFetch */ }
  }, [auth, cost]);

  useEffect(() => { load(); }, [load]);

  const add = useCallback(async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await auth.authFetch('/api/analysis/bot/journal', { method: 'POST', body: JSON.stringify(form) });
      const j = await r.json();
      if (j.status === 'success') { setMsg(t('এন্ট্রি যোগ হয়েছে।', 'Entry added.')); setForm(f => ({ ...f, note: '' })); await load(); }
      else setMsg(j.error || t('ব্যর্থ হয়েছে।', 'Failed.'));
    } catch { setMsg(t('যোগ করা যায়নি।', 'Could not add.')); }
    setBusy(false);
  }, [auth, form, load, t]);

  const remove = useCallback(async (id: string) => {
    try { await auth.authFetch('/api/analysis/bot/journal/' + id, { method: 'DELETE' }); await load(); } catch { /* */ }
  }, [auth, load]);

  const resultMeta = (r: string) => r === 'WIN' ? { Icon: TrendingUp, cls: 'text-emerald-300', label: t('লাভ', 'Win') } : r === 'LOSS' ? { Icon: TrendingDown, cls: 'text-rose-300', label: t('লস', 'Loss') } : { Icon: Minus, cls: 'text-slate-400', label: t('নেওয়া হয়নি', 'Skipped') };

  return (
    <div className="flex flex-col gap-4">
      {/* এন্ট্রি ফর্ম */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2.5">
        <h3 className="text-[11px] font-extrabold text-slate-200 flex items-center gap-1.5"><Plus className="w-3.5 h-3.5 text-[#c084fc]" />{t('ট্রেড জার্নাল এন্ট্রি', 'Trade journal entry')}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('পেয়ার', 'Pair')}</span>
            <select value={form.pair} onChange={e => setForm(f => ({ ...f, pair: e.target.value }))} className={inputCls}>{PAIRS.map(p => <option key={p} value={p}>{p}</option>)}</select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('দিক', 'Direction')}</span>
            <select value={form.direction} onChange={e => setForm(f => ({ ...f, direction: e.target.value }))} className={inputCls}><option value="BUY">BUY</option><option value="SELL">SELL</option></select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('ফল', 'Result')}</span>
            <select value={form.result} onChange={e => setForm(f => ({ ...f, result: e.target.value as any }))} className={inputCls}><option value="WIN">{t('লাভ', 'Win')}</option><option value="LOSS">{t('লস', 'Loss')}</option><option value="SKIPPED">{t('নেওয়া হয়নি', 'Skipped')}</option></select></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('পিপস', 'Pips')}</span>
            <input type="number" step="0.1" value={form.pips} onChange={e => setForm(f => ({ ...f, pips: Number(e.target.value) }))} className={inputCls} disabled={form.result === 'SKIPPED'} /></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('কৌশল', 'Strategy')}</span>
            <input value={form.strategy} onChange={e => setForm(f => ({ ...f, strategy: e.target.value }))} maxLength={100} className={inputCls} placeholder={t('ব্রেকআউট', 'Breakout')} /></label>
          <label className="flex flex-col gap-1"><span className="text-[9px] text-slate-500 font-bold">{t('টাইমফ্রেম', 'Timeframe')}</span>
            <select value={form.tf} onChange={e => setForm(f => ({ ...f, tf: e.target.value }))} className={inputCls}>{TFS.map(x => <option key={x} value={x}>{x}</option>)}</select></label>
          <label className="flex flex-col gap-1 col-span-2"><span className="text-[9px] text-slate-500 font-bold">{t('নোট', 'Note')}</span>
            <input value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} maxLength={500} className={inputCls} placeholder={t('ঐচ্ছিক', 'Optional')} /></label>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={add} disabled={busy} className={btnPrimary}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}{t('যোগ করুন', 'Add')}</button>
          {msg && <span className="text-[10px] text-slate-400">{msg}</span>}
        </div>
      </div>

      {/* পারফরম্যান্স */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-[11px] font-extrabold text-slate-200 flex items-center gap-1.5"><TrendingUp className="w-3.5 h-3.5 text-[#06b6d4]" />{t('পারফরম্যান্স', 'Performance')}</h3>
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] text-slate-500 font-bold">{t('খরচ (পিপ)', 'Cost (pips)')}</span>
            <input type="number" step="0.1" value={cost} onChange={e => setCost(Number(e.target.value))} className={`${inputCls} w-16`} />
            <button type="button" onClick={load} className={btnGhost}><RefreshCw className="w-3 h-3" />{t('হিসাব', 'Calc')}</button>
          </div>
        </div>
        {report && report.bannerBn && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-3 py-2 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            <span className="text-[11px] text-amber-200 font-bold">{report.bannerBn}</span>
          </div>
        )}
        {report && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Stat label={t('মোট ট্রেড', 'Trades')} value={String(report.total)} />
              <Stat label={t('জয় / পরাজয়', 'W / L')} value={`${report.wins} / ${report.losses}`} />
              <Stat label={t('নেওয়া হয়নি', 'Skipped')} value={String(report.skipped)} />
              <Stat label={t('জয়ের হার', 'Win rate')} value={`${(report.winRate * 100).toFixed(1)}%`} />
              <Stat label={t('গড় লাভ (পিপ)', 'Avg win')} value={String(report.avgWinPips)} tone="text-emerald-300" />
              <Stat label={t('গড় লস (পিপ)', 'Avg loss')} value={String(report.avgLossPips)} tone="text-rose-300" />
              <Stat label={t('Expectancy (পিপ)', 'Expectancy')} value={String(report.expectancy)} tone={report.expectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'} />
              <Stat label={t('মোট পিপ', 'Total pips')} value={String(report.totalPips)} tone={report.totalPips >= 0 ? 'text-emerald-300' : 'text-rose-300'} />
              <Stat label={t('সর্বোচ্চ ড্রডাউন', 'Max drawdown')} value={`${report.maxDrawdownPips} ${t('পিপ', 'pips')}`} tone="text-amber-300" />
              <Stat label={t('প্রফিট ফ্যাক্টর', 'Profit factor')} value={report.profitFactor == null ? '—' : String(report.profitFactor)} />
              <Stat label={t('বর্তমান ধারা', 'Current streak')} value={report.currentStreak && report.currentStreak.count > 0 ? `${report.currentStreak.count} ${report.currentStreak.kind === 'WIN' ? t('জয়', 'wins') : t('লস', 'losses')}` : '—'} tone={report.currentStreak?.kind === 'WIN' ? 'text-emerald-300' : report.currentStreak?.kind === 'LOSS' ? 'text-rose-300' : undefined} />
              <Stat label={t('খরচ (পিপ)', 'Cost')} value={String(report.costPips)} />
              <Stat label={t('নমুনা', 'Sample')} value={report.reliable ? t('পর্যাপ্ত', 'Sufficient') : t('অপর্যাপ্ত', 'Low')} tone={report.reliable ? 'text-emerald-300' : 'text-amber-300'} />
            </div>
            <p className="text-[9px] text-slate-500 italic">E = (P × W) − ((1 − P) × L) − C · {t('হিসাব প্রোগ্রাম করে, AI নয়। লাভের নিশ্চয়তা নেই।', 'Computed in code, not AI. No profit guarantee.')}</p>
            {report.perStrategy.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-[10px]">
                  <thead><tr className="text-slate-500 border-b border-[#1e293b]">
                    <th className="text-left py-1.5 pr-2 font-bold">{t('কৌশল', 'Strategy')}</th>
                    <th className="text-right py-1.5 px-2 font-bold">{t('ট্রেড', 'Trades')}</th>
                    <th className="text-right py-1.5 px-2 font-bold">{t('জয়%', 'Win%')}</th>
                    <th className="text-right py-1.5 px-2 font-bold">{t('গড় পিপ', 'Avg pips')}</th>
                    <th className="text-right py-1.5 pl-2 font-bold">E</th>
                  </tr></thead>
                  <tbody>{report.perStrategy.map(s => (
                    <tr key={s.strategy} className="border-b border-[#1e293b]/50 text-slate-300">
                      <td className="py-1.5 pr-2 font-bold">{s.strategy}</td>
                      <td className="py-1.5 px-2 text-right">{s.trades}</td>
                      <td className="py-1.5 px-2 text-right">{(s.winRate * 100).toFixed(0)}%</td>
                      <td className={`py-1.5 px-2 text-right ${s.avgPips >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{s.avgPips}</td>
                      <td className={`py-1.5 pl-2 text-right ${s.expectancy >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{s.expectancy}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* এন্ট্রি তালিকা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <h3 className="text-[11px] font-extrabold text-slate-200 flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-[#c084fc]" />{t('সাম্প্রতিক এন্ট্রি', 'Recent entries')} <span className="text-slate-500 font-normal">({entries.length})</span></h3>
        {entries.length === 0 && <p className="text-[10px] text-slate-500 italic">{t('এখনো কোনো এন্ট্রি নেই।', 'No entries yet.')}</p>}
        <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
          {entries.map(e => { const m = resultMeta(e.result); return (
            <div key={e.id} className="flex items-center gap-2 rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-1.5">
              <m.Icon className={`w-3.5 h-3.5 shrink-0 ${m.cls}`} />
              <span className="text-[10px] font-bold text-slate-200">{e.pair}</span>
              <span className={`text-[10px] font-bold ${e.pips > 0 ? 'text-emerald-300' : e.pips < 0 ? 'text-rose-300' : 'text-slate-400'}`}>{e.pips > 0 ? '+' : ''}{e.pips}</span>
              <span className="text-[9px] text-slate-500">{e.strategy || '—'} · {e.tf}</span>
              <span className="text-[9px] text-slate-600 ml-auto">{new Date(e.at).toLocaleDateString()}</span>
              <button type="button" onClick={() => remove(e.id)} className="text-slate-500 hover:text-rose-300 shrink-0" title={t('মুছুন', 'Delete')}><Trash2 className="w-3.5 h-3.5" /></button>
            </div>); })}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  §৯ বাল্ক ইম্পোর্ট                                                    */
/* ------------------------------------------------------------------ */
interface PreviewItem { title: string; body?: string; type: string; chars: number; excerpt: string; link?: string; source?: string; key?: string; }
interface ImportReport { batchId: string; imported: number; skipped: number; duplicates: number; sensitiveRemoved: number; sensitiveNoteBn: string | null; count: number; }
interface KnowledgeQA { question: string; referenceTitle: string; referenceExcerpt: string; }

export const ImportPanel: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [mode, setMode] = useState<'discover' | 'paste'>('discover');
  const [items, setItems] = useState<PreviewItem[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [sensitiveNote, setSensitiveNote] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [qa, setQa] = useState<KnowledgeQA[] | null>(null);

  const reset = () => { setItems([]); setSelected(new Set()); setReport(null); setSensitiveNote(null); setMsg(null); };

  const discover = useCallback(async () => {
    setBusy(true); reset();
    try {
      const r = await auth.authFetch('/api/analysis/bot/import/discover');
      const j = await r.json();
      if (j.status === 'success') { setItems(j.items || []); setSelected(new Set((j.items || []).map((_: any, i: number) => i))); if ((j.items || []).length === 0) setMsg(t('সাইটে ইম্পোর্টযোগ্য ব্লগ ডেটা পাওয়া যায়নি।', 'No importable site blog data found.')); }
      else setMsg(j.error || t('আবিষ্কার ব্যর্থ।', 'Discovery failed.'));
    } catch { setMsg(t('আবিষ্কার করা যায়নি।', 'Could not discover.')); }
    setBusy(false);
  }, [auth, t]);

  const preview = useCallback(async () => {
    setBusy(true); reset();
    try {
      const r = await auth.authFetch('/api/analysis/bot/import/preview', { method: 'POST', body: JSON.stringify({ text: paste }) });
      const j = await r.json();
      if (j.status === 'success') { setItems(j.items || []); setSelected(new Set((j.items || []).map((_: any, i: number) => i))); setSensitiveNote(j.sensitiveNoteBn || null); }
      else setMsg(j.error || t('প্রিভিউ ব্যর্থ।', 'Preview failed.'));
    } catch { setMsg(t('প্রিভিউ করা যায়নি।', 'Could not preview.')); }
    setBusy(false);
  }, [auth, paste, t]);

  const toggle = (i: number) => setSelected(prev => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; });

  const doImport = useCallback(async () => {
    setBusy(true); setMsg(null);
    try {
      const chosen = items.filter((_, i) => selected.has(i)).map(it => ({ title: it.title, body: it.body ?? it.excerpt, type: it.type, link: it.link || '', tags: [] as string[] }));
      if (chosen.length === 0) { setMsg(t('কমপক্ষে একটি আইটেম বাছাই করুন।', 'Select at least one item.')); setBusy(false); return; }
      const r = await auth.authFetch('/api/analysis/bot/import', { method: 'POST', body: JSON.stringify({ items: chosen, source: mode === 'discover' ? 'site-blog' : 'bulk-paste' }) });
      const j = await r.json();
      if (j.status === 'success') { setReport(j); setSensitiveNote(j.sensitiveNoteBn || null); }
      else setMsg(j.error || t('ইম্পোর্ট ব্যর্থ।', 'Import failed.'));
    } catch { setMsg(t('ইম্পোর্ট করা যায়নি।', 'Could not import.')); }
    setBusy(false);
  }, [auth, items, selected, mode, t]);

  const undo = useCallback(async () => {
    if (!report?.batchId) return;
    setBusy(true);
    try {
      const r = await auth.authFetch('/api/analysis/bot/import/undo', { method: 'POST', body: JSON.stringify({ batchId: report.batchId }) });
      const j = await r.json();
      if (j.status === 'success') { setMsg(t(`${j.removed}টি এন্ট্রি ফিরিয়ে নেওয়া হয়েছে।`, `Undid ${j.removed} entries.`)); setReport(null); }
      else setMsg(j.error || t('Undo ব্যর্থ।', 'Undo failed.'));
    } catch { setMsg(t('Undo করা যায়নি।', 'Could not undo.')); }
    setBusy(false);
  }, [auth, report, t]);

  const runTest = useCallback(async () => {
    setBusy(true);
    try {
      const r = await auth.authFetch('/api/analysis/bot/import/test');
      const j = await r.json();
      if (j.status === 'success') setQa(j.questions || []);
    } catch { /* */ }
    setBusy(false);
  }, [auth]);

  return (
    <div className="flex flex-col gap-4">
      {/* মোড + অ্যাকশন */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2.5">
        <div className="flex gap-1 rounded-lg bg-[#0f172a] border border-[#1e293b] p-1">
          <button type="button" onClick={() => { setMode('discover'); reset(); }} className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[10px] font-bold transition ${mode === 'discover' ? 'bg-[#a855f7]/20 text-[#c084fc]' : 'text-slate-400'}`}><Radar className="w-3 h-3" />{t('সাইট থেকে আবিষ্কার', 'Discover from site')}</button>
          <button type="button" onClick={() => { setMode('paste'); reset(); }} className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[10px] font-bold transition ${mode === 'paste' ? 'bg-[#a855f7]/20 text-[#c084fc]' : 'text-slate-400'}`}><FileText className="w-3 h-3" />{t('বাল্ক পেস্ট', 'Bulk paste')}</button>
        </div>
        {mode === 'discover' ? (
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={discover} disabled={busy} className={btnPrimary}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}{t('সাইট ডেটা খুঁজুন', 'Find site data')}</button>
            <span className="text-[9px] text-slate-500">{t('ব্লগ আর্টিকেল থেকে স্বয়ংক্রিয় ধরন ও সোর্সসহ।', 'From blog articles, with auto type & source.')}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={6} maxLength={200000} className={`${inputCls} font-mono resize-y`} placeholder={t('প্রথম লাইন = শিরোনাম। আইটেম আলাদা করতে নিজস্ব লাইনে --- লিখুন।', 'First line = title. Separate items with --- on its own line.')} />
            <div className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={preview} disabled={busy || !paste.trim()} className={btnPrimary}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}{t('প্রিভিউ', 'Preview')}</button>
              <span className="text-[9px] text-slate-500">{t('সংবেদনশীল তথ্য (key/পাসওয়ার্ড/ইমেইল/ফোন/ব্যালেন্স) স্বয়ংক্রিয় বাদ।', 'Secrets/PII auto-removed.')}</span>
            </div>
          </div>
        )}
        {msg && <p className="text-[10px] text-slate-400">{msg}</p>}
        {sensitiveNote && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/40 px-3 py-1.5 flex items-center gap-2">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-300 shrink-0" /><span className="text-[10px] text-amber-200 font-bold">{sensitiveNote}</span>
          </div>
        )}
      </div>

      {/* প্রিভিউ তালিকা + চেকবক্স */}
      {items.length > 0 && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-[11px] font-extrabold text-slate-200">{t('প্রিভিউ', 'Preview')} <span className="text-slate-500 font-normal">({selected.size}/{items.length} {t('নির্বাচিত', 'selected')})</span></h3>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => setSelected(new Set(items.map((_, i) => i)))} className={btnGhost}>{t('সব', 'All')}</button>
              <button type="button" onClick={() => setSelected(new Set())} className={btnGhost}>{t('কিছু না', 'None')}</button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5 max-h-80 overflow-y-auto">
            {items.map((it, i) => (
              <label key={i} className="flex items-start gap-2 rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2 cursor-pointer hover:border-[#a855f7]/40">
                <input type="checkbox" checked={selected.has(i)} onChange={() => toggle(i)} className="mt-0.5 accent-[#a855f7]" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-bold text-slate-200 truncate">{it.title}</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#a855f7]/15 border border-[#a855f7]/40 text-[#c084fc] text-[8px] font-bold">{it.type}</span>
                    <span className="text-[8px] text-slate-500">{it.chars} {t('অক্ষর', 'chars')}</span>
                    {it.source && <span className="text-[8px] text-slate-600">{it.source}</span>}
                  </div>
                  <p className="text-[9px] text-slate-500 truncate mt-0.5">{it.excerpt}</p>
                </div>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={doImport} disabled={busy || selected.size === 0} className={btnPrimary}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}{t('নির্বাচিত ইম্পোর্ট করুন', 'Import selected')}</button>
          </div>
        </div>
      )}

      {/* ইম্পোর্ট রিপোর্ট + undo */}
      {report && (
        <div className="rounded-xl bg-[#0a0f1e] border border-emerald-500/30 px-3.5 py-3 flex flex-col gap-2">
          <h3 className="text-[11px] font-extrabold text-emerald-300 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />{t('ইম্পোর্ট রিপোর্ট', 'Import report')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label={t('ইম্পোর্ট', 'Imported')} value={String(report.imported)} tone="text-emerald-300" />
            <Stat label={t('বাদ (অবৈধ)', 'Skipped')} value={String(report.skipped)} />
            <Stat label={t('ডুপ্লিকেট', 'Duplicates')} value={String(report.duplicates)} />
            <Stat label={t('সংবেদনশীল বাদ', 'Sensitive removed')} value={String(report.sensitiveRemoved)} tone="text-amber-300" />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[9px] text-slate-500 font-mono">{report.batchId}</span>
            <button type="button" onClick={undo} disabled={busy} className={btnGhost}><Undo2 className="w-3 h-3" />{t('এই ব্যাচ ফিরিয়ে নিন', 'Undo this batch')}</button>
          </div>
        </div>
      )}

      {/* নলেজ পরীক্ষা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-[11px] font-extrabold text-slate-200 flex items-center gap-1.5"><GraduationCap className="w-3.5 h-3.5 text-[#06b6d4]" />{t('নলেজ পরীক্ষা', 'Knowledge test')}</h3>
          <button type="button" onClick={runTest} disabled={busy} className={btnGhost}>{busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <GraduationCap className="w-3 h-3" />}{t('৫টি নমুনা প্রশ্ন', '5 sample questions')}</button>
        </div>
        <p className="text-[9px] text-slate-500">{t('বট কী শিখেছে তা যাচাই করতে নমুনা প্রশ্নোত্তর।', 'Sample Q&A to verify what the bot learned.')}</p>
        {qa && qa.length === 0 && <p className="text-[10px] text-slate-500 italic">{t('কোনো সক্রিয় নলেজ নেই।', 'No enabled knowledge.')}</p>}
        {qa && qa.map((q, i) => (
          <div key={i} className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
            <p className="text-[10px] font-bold text-slate-200">{i + 1}. {q.question}</p>
            <p className="text-[9px] text-slate-500 mt-1"><span className="text-[#c084fc] font-bold">{q.referenceTitle}:</span> {q.referenceExcerpt}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

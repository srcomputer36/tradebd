/**
 * ============================================================================
 *  ফরেক্স বিশ্লেষণ বট — UI (আলাদা ট্যাব)
 * ============================================================================
 *  ধাপ ১–২: অ্যাডমিন নলেজ প্যানেল। এখানে বটকে শেখানোর তথ্য যোগ/সম্পাদনা/মুছুন
 *  করা যায়। সব তথ্য সার্ভারের ফাইলে জমা হয় (ব্রাউজার ক্যাশে নয়)।
 *  পরের ধাপে এখানে চ্যাট, স্ক্যান, জার্নাল ও পারফরম্যান্স যুক্ত হবে।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Plus, Trash2, Pencil, Eye, Power, Link2, BookOpen, Loader2, ShieldCheck, AlertTriangle, FileText, Video, Database, ListTree, ScrollText, X, Cpu, MessageSquare } from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';
import { ForexAiModels } from './ForexAiModels';
import { ForexBotChat } from './ForexBotChat';
import { ForexBotData } from './ForexBotData';

// নলেজ এন্ট্রির ধরন (সার্ভারের BOT_KNOWLEDGE_TYPES-এর সাথে মেলে)।
type KnowledgeType = 'strategy' | 'article' | 'video' | 'data-note' | 'sources' | 'pairs' | 'system-rules';

interface KnowledgeEntry {
  id: string; type: KnowledgeType; title: string; body: string; link: string;
  tags: string[]; enabled: boolean; alwaysSend: boolean; source: string;
  createdAt: number; updatedAt: number; batchId?: string;
}

// প্রতিটি ধরনের বাংলা নাম ও আইকন।
const TYPE_META: Record<KnowledgeType, { bn: string; en: string; icon: React.ReactNode; cls: string }> = {
  'strategy': { bn: 'স্ট্র্যাটেজি', en: 'Strategy', icon: <ListTree className="w-3 h-3" />, cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40' },
  'article': { bn: 'আর্টিকেল', en: 'Article', icon: <FileText className="w-3 h-3" />, cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  'video': { bn: 'ভিডিও', en: 'Video', icon: <Video className="w-3 h-3" />, cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
  'data-note': { bn: 'ডেটা নোট', en: 'Data note', icon: <Database className="w-3 h-3" />, cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  'sources': { bn: 'সোর্স তালিকা', en: 'Sources', icon: <Link2 className="w-3 h-3" />, cls: 'bg-violet-500/15 text-violet-300 border-violet-500/40' },
  'pairs': { bn: 'পেয়ার তালিকা', en: 'Pairs', icon: <ListTree className="w-3 h-3" />, cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40' },
  'system-rules': { bn: 'সিস্টেম নিয়ম', en: 'System rules', icon: <ScrollText className="w-3 h-3" />, cls: 'bg-[#a855f7]/15 text-[#c084fc] border-[#a855f7]/40' },
};

const EMPTY_FORM = { type: 'strategy' as KnowledgeType, title: '', body: '', link: '', tags: '', alwaysSend: false };

export const ForexBot: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewEntry, setViewEntry] = useState<KnowledgeEntry | null>(null);
  const [botTab, setBotTab] = useState<'knowledge' | 'ai' | 'data' | 'chat'>('knowledge');
  const [backupBusy, setBackupBusy] = useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const t = (bn: string, en: string) => (isBn ? bn : en);

  // BOT.6: নলেজ ব্যাকআপ এক্সপোর্ট (JSON ডাউনলোড)।
  const exportKnowledge = useCallback(async () => {
    setBackupBusy(true); setError(null);
    try {
      const res = await auth.authFetch('/api/analysis/bot/knowledge/export');
      const json = await res.json();
      if (res.ok && json.status === 'success') {
        const blob = new Blob([JSON.stringify(json.export, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `tradebd-knowledge-${new Date().toISOString().slice(0, 10)}.json`;
        a.click(); URL.revokeObjectURL(url);
        setMessage(t('ব্যাকআপ ডাউনলোড হয়েছে।', 'Backup downloaded.'));
      } else setError(json.error || t('এক্সপোর্ট ব্যর্থ।', 'Export failed.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.')); }
    finally { setBackupBusy(false); }
  }, [auth.authFetch, isBn]);

  // BOT.6: নলেজ ব্যাকআপ ইম্পোর্ট (merge — ডুপ্লিকেট বাদ)।
  const importKnowledge = useCallback(async (file: File) => {
    setBackupBusy(true); setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const entries = Array.isArray(parsed) ? parsed : parsed.entries;
      if (!Array.isArray(entries)) throw new Error('bad');
      const res = await auth.authFetch('/api/analysis/bot/knowledge/import', { method: 'POST', body: JSON.stringify({ entries, mode: 'merge' }) });
      const json = await res.json();
      if (res.ok && json.status === 'success') {
        setMessage(t(`ইম্পোর্ট: ${json.imported}টি যোগ, ${json.duplicates}টি ডুপ্লিকেট বাদ, ${json.skipped}টি অবৈধ বাদ।`, `Import: ${json.imported} added, ${json.duplicates} duplicates skipped, ${json.skipped} invalid skipped.`));
        await load();
      } else setError(json.error || t('ইম্পোর্ট ব্যর্থ।', 'Import failed.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('ফাইলটি বৈধ নলেজ JSON নয়।', 'The file is not valid knowledge JSON.')); }
    finally { setBackupBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }, [auth.authFetch, isBn]);

  // নলেজ তালিকা সার্ভার থেকে আনে।
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await auth.authFetch('/api/analysis/bot/knowledge');
      const json = await res.json();
      if (res.ok && json.status === 'success') { setEntries(json.entries); setError(null); }
      else setError(json.error || t('নলেজ লোড করা যায়নি।', 'Could not load knowledge.'));
    } catch (e: any) {
      if (e?.message !== 'AUTH_REQUIRED') setError(t('নলেজ লোড করা যায়নি।', 'Could not load knowledge.'));
    } finally { setLoading(false); }
  }, [auth.authFetch, isBn]);

  useEffect(() => { if (auth.status === 'authed') load(); }, [auth.status, load]);

  // ফর্ম থেকে এন্ট্রি অবজেক্ট বানায়।
  const formPayload = () => ({
    type: form.type, title: form.title, body: form.body, link: form.link,
    tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
    alwaysSend: form.alwaysSend,
  });

  // নতুন যোগ বা সম্পাদনা সংরক্ষণ।
  const save = async () => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const url = editingId ? `/api/analysis/bot/knowledge/${editingId}` : '/api/analysis/bot/knowledge';
      const res = await auth.authFetch(url, { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(formPayload()) });
      const json = await res.json();
      if (res.ok && json.status === 'success') {
        setMessage(editingId ? t('সম্পাদনা সংরক্ষিত হয়েছে।', 'Edit saved.') : t('নলেজ যোগ হয়েছে।', 'Knowledge added.'));
        setForm({ ...EMPTY_FORM }); setEditingId(null);
        await load();
      } else setError(json.error || t('সংরক্ষণ ব্যর্থ।', 'Save failed.'));
    } catch (e: any) {
      if (e?.message !== 'AUTH_REQUIRED') setError(t('সংরক্ষণ ব্যর্থ।', 'Save failed.'));
    } finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    if (!confirm(t('এই এন্ট্রি মুছে ফেলবেন?', 'Delete this entry?'))) return;
    setBusy(true);
    try {
      const res = await auth.authFetch(`/api/analysis/bot/knowledge/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (res.ok) { setMessage(t('মুছে ফেলা হয়েছে।', 'Deleted.')); await load(); }
      else setError(json.error || t('মুছে ফেলা ব্যর্থ।', 'Delete failed.'));
    } finally { setBusy(false); }
  };

  const toggle = async (id: string) => {
    setBusy(true);
    try {
      const res = await auth.authFetch(`/api/analysis/bot/knowledge/${id}/toggle`, { method: 'POST', body: JSON.stringify({}) });
      if (res.ok) await load();
    } finally { setBusy(false); }
  };

  // আর্টিকেল লিংক থেকে লেখা আনার চেষ্টা।
  const fetchArticle = async () => {
    if (!form.link) { setError(t('আগে লিংক দিন।', 'Enter a link first.')); return; }
    setBusy(true); setError(null);
    try {
      const res = await auth.authFetch('/api/analysis/bot/fetch-article', { method: 'POST', body: JSON.stringify({ url: form.link }) });
      const json = await res.json();
      if (json.status === 'success') {
        setForm((f) => ({ ...f, body: json.text || f.body, title: f.title || json.title || '' }));
        setMessage(t('লিংক থেকে লেখা আনা হয়েছে।', 'Article text fetched.'));
      } else setMessage(json.message || t('লিংক থেকে আনা যায়নি — লেখা পেস্ট করুন।', 'Could not fetch — please paste the text.'));
    } finally { setBusy(false); }
  };

  const startEdit = (e: KnowledgeEntry) => {
    setEditingId(e.id);
    setForm({ type: e.type, title: e.title, body: e.body, link: e.link, tags: e.tags.join(', '), alwaysSend: e.alwaysSend });
    setMessage(null); setError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // অ্যাডমিন লগইন না থাকলে নলেজ প্যানেল বন্ধ।
  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-6 text-center">
        <ShieldCheck className="w-8 h-8 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
        <p className="text-[11px] text-slate-500 mt-1">{t('নলেজ যোগ/সম্পাদনা করতে উপরের AI Market Analysis-এ লগইন করুন। পাসওয়ার্ড সার্ভারের .env থেকে যাচাই হয়।', 'Log in to AI Market Analysis above to manage knowledge. The password is verified server-side from .env.')}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* শিরোনাম */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#a855f7]/15 border border-[#a855f7]/40 flex items-center justify-center"><Bot className="w-4 h-4 text-[#c084fc]" /></div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-100">{t('ফরেক্স বট — নলেজ প্যানেল', 'Forex Bot — Knowledge Panel')}</h2>
            <p className="text-[10px] text-slate-500">{t('বটকে শেখানোর তথ্য যোগ করুন। সব তথ্য সার্ভারে জমা হয়।', 'Add training knowledge for the bot. Everything is stored on the server.')}</p>
          </div>
        </div>
      </div>

      {/* সাব-ট্যাব: নলেজ / AI মডেল / চ্যাট */}
      <div className="flex gap-1 rounded-xl bg-[#0a0f1e] border border-[#1e293b] p-1">
        {([['knowledge', t('নলেজ', 'Knowledge'), <BookOpen className="w-3.5 h-3.5" key="k" />], ['ai', t('AI মডেল', 'AI models'), <Cpu className="w-3.5 h-3.5" key="a" />], ['data', t('মার্কেট ডেটা', 'Market data'), <Database className="w-3.5 h-3.5" key="d" />], ['chat', t('চ্যাট', 'Chat'), <MessageSquare className="w-3.5 h-3.5" key="c" />]] as Array<[typeof botTab, string, React.ReactNode]>).map(([key, label, icon]) => (
          <button key={key} type="button" onClick={() => setBotTab(key)} className={`flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-bold transition ${botTab === key ? 'bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc]' : 'text-slate-400 hover:text-slate-200'}`}>{icon}{label}</button>
        ))}
      </div>

      {botTab === 'ai' && <ForexAiModels auth={auth} isBn={isBn} />}
      {botTab === 'data' && <ForexBotData auth={auth} isBn={isBn} />}
      {botTab === 'chat' && <ForexBotChat auth={auth} isBn={isBn} />}

      {botTab === 'knowledge' && (<>
      {error && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-3 py-2 text-[11px] text-rose-300 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />{error}</div>}
      {message && <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/40 px-3 py-2 text-[11px] text-emerald-300">{message}</div>}

      {/* BOT.6: ব্যাকআপ — এক্সপোর্ট/ইম্পোর্ট */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10px] text-slate-400 flex items-center gap-1.5"><Database className="w-3.5 h-3.5 text-[#06b6d4]" />{t('নলেজ ব্যাকআপ', 'Knowledge backup')}</span>
        <div className="flex gap-1.5">
          <button type="button" onClick={exportKnowledge} disabled={backupBusy} className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#083344] border border-[#155e75] text-[#06b6d4] text-[10px] font-bold disabled:opacity-50">{backupBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}{t('এক্সপোর্ট', 'Export')}</button>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={backupBusy} className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] text-slate-300 text-[10px] font-bold disabled:opacity-50">{t('ইম্পোর্ট', 'Import')}</button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importKnowledge(f); }} />
        </div>
      </div>

      {/* নলেজ যোগ/সম্পাদনা ফর্ম */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2.5">
        <div className="text-[11px] font-bold text-[#06b6d4] flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" /> {editingId ? t('নলেজ সম্পাদনা', 'Edit knowledge') : t('নলেজ যোগ করুন', 'Add knowledge')}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('ধরন', 'Type')}</span>
            <select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as KnowledgeType, alwaysSend: e.target.value === 'system-rules' ? true : f.alwaysSend }))}
              className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]">
              {(Object.keys(TYPE_META) as KnowledgeType[]).map((k) => <option key={k} value={k}>{isBn ? TYPE_META[k].bn : TYPE_META[k].en}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('শিরোনাম', 'Title')}</span>
            <input value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} maxLength={200}
              className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" placeholder={t('যেমন: ওয়ান-আওয়ার ব্রেকআউট', 'e.g. One-hour breakout')} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-[10px]">
          <span className="text-slate-400">{t('মূল লেখা', 'Main text')} {form.type === 'video' && <span className="text-amber-400">({t('ভিডিও হলে সারাংশ/ট্রান্সক্রিপ্ট আবশ্যক', 'summary/transcript required for video')})</span>}</span>
          <textarea value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} rows={6} maxLength={50000}
            className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px] font-mono resize-y"
            placeholder={form.type === 'sources' || form.type === 'pairs' ? t('বৈধ JSON পেস্ট করুন', 'Paste valid JSON') : t('এখানে লেখা পেস্ট করুন…', 'Paste the text here…')} />
        </label>
        {form.type === 'video' && (
          <p className="text-[9px] text-amber-300/90 flex items-start gap-1"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />{t('ভিডিও থেকে বট শুধু আপনার দেওয়া সারাংশ/ট্রান্সক্রিপ্ট শিখবে — AI ভিডিও বা ইউটিউব দেখতে পারে না।', 'The bot only learns from the summary/transcript you provide — AI cannot watch videos or YouTube.')}</p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('ঐচ্ছিক লিংক', 'Optional link')}</span>
            <div className="flex gap-1">
              <input value={form.link} onChange={(e) => setForm((f) => ({ ...f, link: e.target.value }))} maxLength={500}
                className="flex-1 bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" placeholder="https://…" />
              {form.type === 'article' && (
                <button type="button" onClick={fetchArticle} disabled={busy} className="shrink-0 px-2 py-1.5 rounded bg-[#083344] border border-[#155e75] text-[#06b6d4] text-[10px] font-bold disabled:opacity-50" title={t('লিংক থেকে লেখা আনুন', 'Fetch text from link')}>
                  <Link2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </label>
          <label className="flex flex-col gap-1 text-[10px]">
            <span className="text-slate-400">{t('ট্যাগ (কমা দিয়ে)', 'Tags (comma separated)')}</span>
            <input value={form.tags} onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
              className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px]" placeholder={t('breakout, eur-usd', 'breakout, eur-usd')} />
          </label>
        </div>
        <label className="flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer">
          <input type="checkbox" checked={form.alwaysSend} onChange={(e) => setForm((f) => ({ ...f, alwaysSend: e.target.checked }))} className="accent-[#a855f7]" />
          {t('সবসময় পাঠানো হবে (মূল নিয়ম / ঝুঁকি ব্যবস্থাপনা)', 'Always send (core rules / risk management)')}
        </label>
        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            {editingId ? t('সংরক্ষণ', 'Save') : t('যোগ করুন', 'Add')}
          </button>
          {editingId && (
            <button type="button" onClick={() => { setEditingId(null); setForm({ ...EMPTY_FORM }); }} className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold">{t('বাতিল', 'Cancel')}</button>
          )}
        </div>
      </div>

      {/* নলেজ তালিকা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-[#06b6d4]" />{t('নলেজ তালিকা', 'Knowledge list')} <span className="text-slate-500">({entries.length})</span></div>
          <button type="button" onClick={load} className="text-[10px] text-[#06b6d4] font-bold">{t('রিফ্রেশ', 'Refresh')}</button>
        </div>
        {loading ? (
          <div className="flex items-center gap-2 text-[11px] text-slate-500 py-3"><Loader2 className="w-4 h-4 animate-spin" />{t('লোড হচ্ছে…', 'Loading…')}</div>
        ) : entries.length === 0 ? (
          <p className="text-[11px] text-slate-500 py-3">{t('এখনো কোনো নলেজ নেই। উপরের ফর্ম দিয়ে যোগ করুন।', 'No knowledge yet. Add some using the form above.')}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {entries.map((e) => (
              <div key={e.id} className={`rounded-lg border px-2.5 py-2 ${e.enabled ? 'bg-[#0f172a] border-[#1e293b]' : 'bg-[#0a0f1e] border-[#1e293b] opacity-60'}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[8px] font-bold flex items-center gap-1 ${TYPE_META[e.type].cls}`}>{TYPE_META[e.type].icon}{isBn ? TYPE_META[e.type].bn : TYPE_META[e.type].en}</span>
                    {e.alwaysSend && <span className="shrink-0 text-[7px] px-1 py-0.5 rounded bg-[#a855f7]/15 text-[#c084fc] border border-[#a855f7]/40">{t('সবসময়', 'always')}</span>}
                    <span className="text-[11px] text-slate-200 truncate font-bold">{e.title}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button type="button" onClick={() => setViewEntry(e)} title={t('দেখুন', 'View')} className="p-1 rounded text-slate-400 hover:text-[#06b6d4]"><Eye className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => startEdit(e)} title={t('সম্পাদনা', 'Edit')} className="p-1 rounded text-slate-400 hover:text-amber-300"><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => toggle(e.id)} title={e.enabled ? t('বন্ধ করুন', 'Disable') : t('চালু করুন', 'Enable')} className={`p-1 rounded ${e.enabled ? 'text-emerald-400' : 'text-slate-600'}`}><Power className="w-3.5 h-3.5" /></button>
                    <button type="button" onClick={() => remove(e.id)} title={t('মুছুন', 'Delete')} className="p-1 rounded text-slate-400 hover:text-rose-400"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
                {e.tags.length > 0 && <div className="flex flex-wrap gap-1 mt-1">{e.tags.map((tg, i) => <span key={i} className="text-[7px] px-1 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-500">#{tg}</span>)}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* দেখুন মোডাল */}
      {viewEntry && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setViewEntry(null)}>
          <div className="max-w-lg w-full max-h-[80vh] overflow-y-auto rounded-xl bg-[#0a0f1e] border border-[#1e293b] p-4" onClick={(ev) => ev.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${TYPE_META[viewEntry.type].cls}`}>{isBn ? TYPE_META[viewEntry.type].bn : TYPE_META[viewEntry.type].en}</span>
              <button type="button" onClick={() => setViewEntry(null)} className="text-slate-400"><X className="w-4 h-4" /></button>
            </div>
            <h3 className="text-sm font-bold text-slate-100 mb-1">{viewEntry.title}</h3>
            {viewEntry.link && <a href={viewEntry.link} target="_blank" rel="noopener noreferrer" className="text-[10px] text-[#06b6d4] break-all">{viewEntry.link}</a>}
            <pre className="mt-2 text-[10px] text-slate-300 whitespace-pre-wrap font-mono bg-[#0f172a] rounded p-2 border border-[#1e293b]">{viewEntry.body || t('(কোনো লেখা নেই)', '(no text)')}</pre>
            <p className="mt-2 text-[8px] text-slate-600">{t('উৎস', 'Source')}: {viewEntry.source} · {new Date(viewEntry.createdAt).toLocaleString()}</p>
          </div>
        </div>
      )}
      </>)}

      <p className="text-[9px] text-slate-600 italic text-center">{t('এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।', 'This is not financial advice; test on a demo account first.')}</p>
    </div>
  );
};

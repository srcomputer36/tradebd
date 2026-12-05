/**
 * ============================================================================
 *  ফ্রি AI প্রোভাইডার — অ্যাডমিন "AI মডেল" পেজ (ধাপ ৩)
 * ============================================================================
 *  এখানে দেখা যায়: কোন প্রোভাইডারের key আছে, আজকের ব্যবহার, মডেলের অবস্থা।
 *  "এখনই খুঁজুন" = নতুন ফ্রি মডেল auto-discovery; "সব পরীক্ষা করুন" = probe।
 *  শুধু-ফ্রি সুইচ স্থায়ী চালু (বন্ধ করা যায় না)। key শুধু সার্ভারের .env-তে।
 * ============================================================================
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, Search, FlaskConical, Plus, Power, Loader2, AlertTriangle, ShieldCheck, KeyRound, History, Zap, Brain, Clock } from 'lucide-react';
import type { AnalysisAuth } from './useAnalysisAuth';

interface ProviderStatus {
  id: string; name: string; adapter: string; enabled: boolean; priority: number;
  billingWarning: boolean; note_bn: string; keyPresent: boolean; keyCount: number; keyEnv: string; keySource: 'panel' | 'env' | 'none';
  lastSuccess: number; usageToday: number; limits: { perMinute: number; perDay: number };
  modelCounts: { active: number; testing: number; inactive: number; cooldown: number };
}
interface ModelRow {
  id: string; providerId: string; providerName: string; modelId: string; name: string; tags: string[];
  status: 'active' | 'testing' | 'inactive' | 'cooldown'; free: boolean; lastTestOk: boolean | null;
  avgMs: number; disabled: boolean; removedAt: number;
}
interface ChangeRow { at: number; kind: string; messageBn: string; }

const STATUS_META: Record<string, { bn: string; cls: string }> = {
  active: { bn: 'সক্রিয়', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  testing: { bn: 'পরীক্ষাধীন', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  inactive: { bn: 'নিষ্ক্রিয়', cls: 'bg-slate-600/15 text-slate-400 border-slate-600/40' },
  cooldown: { bn: 'বিরতিতে', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
};

export const ForexAiModels: React.FC<{ auth: AnalysisAuth; isBn: boolean }> = ({ auth, isBn }) => {
  const t = (bn: string, en: string) => (isBn ? bn : en);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [settings, setSettings] = useState({ secondOpinion: false, dailyDiscovery: true, freeOnly: true, freeOnlyLocked: true });
  const [history, setHistory] = useState<ChangeRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ id: '', name: '', baseUrl: '', keyEnv: '', adapter: 'openai', approvedFreeModels: '' });
  const [keyEdit, setKeyEdit] = useState<{ id: string; value: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, m, s, h] = await Promise.all([
        auth.authFetch('/api/analysis/bot/ai/providers').then(r => r.json()),
        auth.authFetch('/api/analysis/bot/ai/models').then(r => r.json()),
        auth.authFetch('/api/analysis/bot/ai/settings').then(r => r.json()),
        auth.authFetch('/api/analysis/bot/ai/history').then(r => r.json()),
      ]);
      if (p.status === 'success') { setProviders(p.providers); setSettings(prev => ({ ...prev, freeOnly: p.freeOnly, freeOnlyLocked: p.freeOnlyLocked })); }
      if (m.status === 'success') setModels(m.models);
      if (s.status === 'success') setSettings(s);
      if (h.status === 'success') setHistory(h.changeLog);
      setError(null);
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('লোড করা যায়নি।', 'Could not load.')); }
  }, [auth.authFetch, isBn]);

  useEffect(() => { if (auth.status === 'authed') load(); }, [auth.status, load]);

  const act = useCallback(async (key: string, url: string, body: any, okMsg: string) => {
    setBusy(key); setError(null); setMessage(null);
    try {
      const res = await auth.authFetch(url, { method: 'POST', body: JSON.stringify(body || {}) });
      const json = await res.json();
      if (res.ok && json.status === 'success') { setMessage(okMsg); await load(); }
      else setError(json.error || t('ব্যর্থ হয়েছে।', 'Failed.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.')); }
    finally { setBusy(null); }
  }, [auth.authFetch, load, isBn]);

  // key বসালেই নিজে থেকে মডেল খোঁজা + পরীক্ষা + সক্রিয় হয় (আলাদা কিছু চাপতে হয় না)।
  const saveKey = useCallback(async (pid: string, value: string) => {
    setBusy('key' + pid); setError(null); setMessage(null);
    try {
      const res = await auth.authFetch('/api/analysis/bot/ai/keys', { method: 'POST', body: JSON.stringify({ providerId: pid, key: value }) });
      const json = await res.json();
      if (res.ok && json.status === 'success') {
        const n = json.autoSetup?.active || 0;
        setMessage(n > 0
          ? t(`key সংযুক্ত! ${n}টি ফ্রি মডেল সক্রিয় হয়েছে — এখন "চ্যাট" ট্যাবে প্রশ্ন করুন।`, `Key connected! ${n} free model(s) activated — now ask in the Chat tab.`)
          : t('key সংযুক্ত হয়েছে, কিন্তু কোনো মডেল সক্রিয় হয়নি। key ঠিক আছে কি না দেখুন; প্রয়োজনে "সব পরীক্ষা করুন" চাপুন।', 'Key saved, but no model activated. Check the key; if needed press "Test all".'));
        setKeyEdit(null);
        await load();
      } else setError(json.error || t('key সংরক্ষণ ব্যর্থ।', 'Could not save key.'));
    } catch (e: any) { if (e?.message !== 'AUTH_REQUIRED') setError(t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach server.')); }
    finally { setBusy(null); }
  }, [auth.authFetch, load, isBn]);

  if (auth.status !== 'authed') {
    return (
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-4 py-6 text-center">
        <ShieldCheck className="w-8 h-8 text-[#06b6d4] mx-auto mb-2" />
        <p className="text-sm text-slate-300 font-bold">{t('অ্যাডমিন লগইন প্রয়োজন', 'Admin login required')}</p>
      </div>
    );
  }

  const tagIcon = (tag: string) => tag === 'reasoning' ? <Brain className="w-2.5 h-2.5" /> : tag === 'fast' ? <Zap className="w-2.5 h-2.5" /> : tag === 'big' ? <Cpu className="w-2.5 h-2.5" /> : <Clock className="w-2.5 h-2.5" />;

  return (
    <div className="flex flex-col gap-3">
      {error && <div className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-3 py-2 text-[11px] text-rose-300 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />{error}</div>}
      {message && <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/40 px-3 py-2 text-[11px] text-emerald-300">{message}</div>}

      {/* key সংযোগ নির্দেশনা (নিরাপদ) */}
      <div className="rounded-lg bg-[#083344]/60 border border-[#155e75] px-3 py-2 text-[10px] text-[#67e8f9] flex items-start gap-1.5">
        <KeyRound className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <span>{t('key যোগ করতে প্রোভাইডারের পাশের 🔑 বাটনে চাপুন এবং key পেস্ট করুন। key শুধু সার্ভারে জমা হয় — কোড, git বা ব্রাউজারে যায় না। অনুগ্রহ করে key চ্যাটে বা কাউকে দেবেন না।', 'To add a key, press the 🔑 button next to a provider and paste the key. Keys are stored only on the server — never in code, git, or the browser. Please never share your key in chat or with anyone.')}</span>
      </div>

      {/* টুলবার + শুধু-ফ্রি ব্যাজ */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="text-[11px] font-bold text-[#c084fc] flex items-center gap-1.5"><Cpu className="w-3.5 h-3.5" />{t('ফ্রি AI মডেল', 'Free AI models')}</div>
          <span className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 font-bold flex items-center gap-1"><ShieldCheck className="w-3 h-3" />{t('শুধু ফ্রি মডেল (স্থায়ী চালু)', 'Free-only (locked on)')}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => act('discover', '/api/analysis/bot/ai/discover', {}, t('নতুন মডেল খোঁজা সম্পন্ন।', 'Discovery complete.'))} disabled={!!busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#083344] border border-[#155e75] text-[#06b6d4] text-[11px] font-bold disabled:opacity-50">
            {busy === 'discover' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}{t('এখনই খুঁজুন', 'Discover now')}
          </button>
          <button type="button" onClick={() => act('test', '/api/analysis/bot/ai/test-all', {}, t('সব মডেল পরীক্ষা সম্পন্ন।', 'All models tested.'))} disabled={!!busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50">
            {busy === 'test' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}{t('সব পরীক্ষা করুন', 'Test all')}
          </button>
          <button type="button" onClick={() => setShowAdd(s => !s)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold"><Plus className="w-3.5 h-3.5" />{t('নতুন প্রোভাইডার', 'Add provider')}</button>
        </div>
        <div className="flex flex-wrap gap-3 text-[10px] text-slate-400">
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={settings.secondOpinion} onChange={(e) => act('so', '/api/analysis/bot/ai/settings', { secondOpinion: e.target.checked }, t('সেটিংস সংরক্ষিত।', 'Settings saved.'))} className="accent-[#a855f7]" />{t('দ্বিতীয় মতামত (২টি মডেল মিলিয়ে দেখা)', 'Second opinion (cross-check 2 models)')}</label>
          <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={settings.dailyDiscovery} onChange={(e) => act('dd', '/api/analysis/bot/ai/settings', { dailyDiscovery: e.target.checked }, t('সেটিংস সংরক্ষিত।', 'Settings saved.'))} className="accent-[#a855f7]" />{t('প্রতিদিন স্বয়ংক্রিয় খোঁজা', 'Daily auto-discovery')}</label>
        </div>
      </div>

      {/* নতুন প্রোভাইডার ফর্ম */}
      {showAdd && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3 flex flex-col gap-2">
          <div className="text-[11px] font-bold text-[#06b6d4]">{t('নতুন প্রোভাইডার যোগ করুন (কোড না ছুঁয়ে)', 'Add a provider (no code change)')}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px]">
            <input value={addForm.id} onChange={e => setAddForm(f => ({ ...f, id: e.target.value }))} placeholder="id (e.g. myserv)" className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100" />
            <input value={addForm.name} onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))} placeholder={t('নাম', 'Name')} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100" />
            <input value={addForm.baseUrl} onChange={e => setAddForm(f => ({ ...f, baseUrl: e.target.value }))} placeholder="https://api…/v1" className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100" />
            <input value={addForm.keyEnv} onChange={e => setAddForm(f => ({ ...f, keyEnv: e.target.value }))} placeholder="KEY_ENV_NAME" className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100" />
            <select value={addForm.adapter} onChange={e => setAddForm(f => ({ ...f, adapter: e.target.value }))} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100">
              <option value="openai">OpenAI-compatible</option><option value="gemini">Gemini</option><option value="cloudflare">Cloudflare</option><option value="hf">Hugging Face</option>
            </select>
            <input value={addForm.approvedFreeModels} onChange={e => setAddForm(f => ({ ...f, approvedFreeModels: e.target.value }))} placeholder={t('অনুমোদিত ফ্রি মডেল (কমা দিয়ে)', 'Approved free models (comma)')} className="bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100" />
          </div>
          <button type="button" onClick={() => act('add', '/api/analysis/bot/ai/providers', { ...addForm, approvedFreeModels: addForm.approvedFreeModels.split(',').map(s => s.trim()).filter(Boolean) }, t('প্রোভাইডার যোগ হয়েছে।', 'Provider added.'))} disabled={!!busy} className="self-start px-3 py-1.5 rounded-lg bg-[#a855f7]/20 border border-[#a855f7]/50 text-[#c084fc] text-[11px] font-bold disabled:opacity-50">{t('যোগ করুন', 'Add')}</button>
          <p className="text-[9px] text-slate-500">{t('নতুন সার্ভিসে key-র env নাম দিন এবং সার্ভারের .env-তে key রাখুন। শুধু অনুমোদিত ফ্রি মডেল ব্যবহার হবে।', 'Set the key env name and put the key in the server .env. Only approved free models are used.')}</p>
        </div>
      )}

      {/* প্রোভাইডার তালিকা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
        <div className="text-[11px] font-bold text-slate-300 mb-2 flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5 text-[#06b6d4]" />{t('প্রোভাইডার', 'Providers')} <span className="text-slate-500">({providers.length})</span></div>
        <div className="flex flex-col gap-1.5">
          {providers.map(p => (
            <div key={p.id} className={`rounded-lg border px-2.5 py-2 ${p.enabled ? 'bg-[#0f172a] border-[#1e293b]' : 'bg-[#0a0f1e] border-[#1e293b] opacity-60'}`}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-bold text-slate-200">{p.name}</span>
                  {p.keyPresent
                    ? <span className="text-[8px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">{t('key আছে', 'key set')}{p.keySource === 'panel' ? t(' (প্যানেল)', ' (panel)') : p.keySource === 'env' ? ' (.env)' : ''}{p.keyCount > 1 ? ` ×${p.keyCount}` : ''}</span>
                    : <span className="text-[8px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40">{t('key নেই', 'no key')}</span>}
                  {p.billingWarning && <span className="text-[8px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/40" title={t('এই সার্ভিসে বিলিং চালু করবেন না', 'Do not enable billing on this service')}>{t('বিলিং চালু করবেন না', 'no billing')}</span>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[8px] text-slate-500">{t('আজ', 'today')}: {p.usageToday}/{p.limits.perDay}</span>
                  <input type="number" min={1} max={99} defaultValue={p.priority} onBlur={(e) => { const v = Number(e.target.value); if (v !== p.priority) act('pr' + p.id, `/api/analysis/bot/ai/providers/${p.id}/priority`, { priority: v }, t('অগ্রাধিকার বদলানো হয়েছে।', 'Priority updated.')); }} className="w-12 bg-[#0a0f1e] border border-[#1e293b] rounded px-1 py-0.5 text-[9px] text-slate-300" title={t('অগ্রাধিকার (ছোট = আগে)', 'Priority (lower = first)')} />
                  <button type="button" onClick={() => setKeyEdit(keyEdit?.id === p.id ? null : { id: p.id, value: '' })} className="p-1 rounded text-slate-400 hover:text-[#06b6d4]" title={t('key যোগ/বদল করুন', 'Add/change key')}><KeyRound className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => act('tg' + p.id, `/api/analysis/bot/ai/providers/${p.id}/toggle`, {}, t('স্ট্যাটাস বদলানো হয়েছে।', 'Status changed.'))} className={`p-1 rounded ${p.enabled ? 'text-emerald-400' : 'text-slate-600'}`}><Power className="w-3.5 h-3.5" /></button>
                </div>
              </div>
              {keyEdit?.id === p.id && (
                <div className="mt-2 rounded-lg bg-[#0a0f1e] border border-[#155e75] p-2 flex flex-col gap-1.5">
                  <div className="text-[9px] text-[#67e8f9]">{t('এখানে key পেস্ট করুন (একাধিক হলে কমা দিয়ে)। সংরক্ষণ চাপলেই নিজে থেকে মডেল খুঁজে পরীক্ষা করে সক্রিয় করবে (কয়েক সেকেন্ড লাগতে পারে)। key আর কখনো দেখানো হয় না।', 'Paste the key here (comma-separate for multiple). On Save it automatically finds, tests and activates models (may take a few seconds). The key is never shown again.')}</div>
                  <div className="flex gap-1.5">
                    <input type="password" autoComplete="off" value={keyEdit.value} onChange={e => setKeyEdit({ id: p.id, value: e.target.value })} placeholder={`${p.keyEnv} …`} className="flex-1 bg-[#0f172a] border border-[#1e293b] rounded px-2 py-1.5 text-slate-100 text-[11px] font-mono" />
                    <button type="button" onClick={() => saveKey(p.id, keyEdit.value)} disabled={!!busy || !keyEdit.value.trim()} className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 text-[10px] font-bold disabled:opacity-50">{busy === 'key' + p.id ? <Loader2 className="w-3 h-3 animate-spin" /> : null}{busy === 'key' + p.id ? t('সংযোগ হচ্ছে…', 'Connecting…') : t('সংরক্ষণ', 'Save')}</button>
                    {p.keySource === 'panel' && <button type="button" onClick={() => { act('keyrm' + p.id, '/api/analysis/bot/ai/keys/remove', { providerId: p.id }, t('key মুছে ফেলা হয়েছে।', 'Key removed.')); setKeyEdit(null); }} disabled={!!busy} className="px-2.5 py-1.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] font-bold disabled:opacity-50">{t('মুছুন', 'Remove')}</button>}
                  </div>
                </div>
              )}
              <div className="flex items-center gap-2 mt-1 text-[8px] text-slate-500 flex-wrap">
                <span className="text-emerald-400/80">{t('সক্রিয়', 'active')} {p.modelCounts.active}</span>
                <span className="text-amber-400/80">{t('পরীক্ষাধীন', 'testing')} {p.modelCounts.testing}</span>
                <span>{t('নিষ্ক্রিয়', 'inactive')} {p.modelCounts.inactive}</span>
                <span className="text-rose-400/80">{t('বিরতি', 'cooldown')} {p.modelCounts.cooldown}</span>
                {!p.keyPresent && <span className="text-slate-600">.env: <code className="text-[#06b6d4]">{p.keyEnv}</code></span>}
              </div>
              {p.note_bn && isBn && <p className="text-[8px] text-slate-600 mt-0.5">{p.note_bn}</p>}
            </div>
          ))}
        </div>
      </div>

      {/* মডেল তালিকা */}
      <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
        <div className="text-[11px] font-bold text-slate-300 mb-2 flex items-center gap-1.5"><Cpu className="w-3.5 h-3.5 text-[#06b6d4]" />{t('মডেল', 'Models')} <span className="text-slate-500">({models.length})</span></div>
        {models.length === 0 ? (
          <p className="text-[11px] text-slate-500 py-2">{t('এখনো কোনো মডেল নেই। key যোগ করে "এখনই খুঁজুন" চাপুন।', 'No models yet. Add a key and press "Discover now".')}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {models.map(m => (
              <div key={m.id} className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[8px] font-bold ${STATUS_META[m.status]?.cls || ''}`}>{STATUS_META[m.status]?.bn || m.status}</span>
                    <span className="text-[10px] text-slate-200 truncate font-bold">{m.modelId}</span>
                    <span className="text-[8px] text-slate-500">{m.providerName}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.avgMs > 0 && <span className="text-[8px] text-slate-500">{m.avgMs}ms</span>}
                    {m.lastTestOk === false && <span className="text-[8px] text-rose-400">{t('পরীক্ষা ব্যর্থ', 'test failed')}</span>}
                    <button type="button" onClick={() => act('mt' + m.id, '/api/analysis/bot/ai/models/toggle', { id: m.id, enabled: m.disabled }, t('মডেল স্ট্যাটাস বদলানো হয়েছে।', 'Model status changed.'))} className={`p-1 rounded ${m.disabled ? 'text-slate-600' : 'text-emerald-400'}`} title={m.disabled ? t('চালু করুন', 'Enable') : t('বন্ধ করুন', 'Disable')}><Power className="w-3.5 h-3.5" /></button>
                  </div>
                </div>
                {m.tags.length > 0 && <div className="flex flex-wrap gap-1 mt-1">{m.tags.map((tg, i) => <span key={i} className="text-[7px] px-1 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-400 flex items-center gap-0.5">{tagIcon(tg)}{tg}</span>)}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* পরিবর্তনের ইতিহাস */}
      {history.length > 0 && (
        <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3.5 py-3">
          <div className="text-[11px] font-bold text-slate-300 mb-2 flex items-center gap-1.5"><History className="w-3.5 h-3.5 text-[#06b6d4]" />{t('পরিবর্তনের ইতিহাস', 'Change history')}</div>
          <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
            {history.slice(0, 30).map((h, i) => (
              <div key={i} className="text-[9px] text-slate-400 flex items-start gap-1.5">
                <span className={`shrink-0 mt-0.5 w-1.5 h-1.5 rounded-full ${h.kind === 'added' ? 'bg-emerald-400' : h.kind === 'removed' ? 'bg-rose-400' : 'bg-slate-500'}`} />
                <span>{h.messageBn} <span className="text-slate-600">· {new Date(h.at).toLocaleString()}</span></span>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-[9px] text-slate-600 italic text-center">{t('এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।', 'This is not financial advice; test on a demo account first.')}</p>
    </div>
  );
};

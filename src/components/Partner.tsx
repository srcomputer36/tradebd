import React, { useEffect, useState } from 'react';
import { ExternalLink, Copy, Handshake } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import type { AnalysisAuth } from './Analysis/useAnalysisAuth';

type Partner = { enabled: boolean; name: string; url: string; promoCode: string };
const empty: Partner = { enabled: false, name: '', url: '', promoCode: '' };
const api = '/api/analysis/partner';

function safeLink(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password; } catch { return false; }
}

export function PartnerBanner() {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const [partner, setPartner] = useState<Partner>(empty);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => { fetch(api, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(data => { if (active) setPartner(data?.partner || empty); }).catch(() => { if (active) setPartner(empty); }); };
    load(); window.addEventListener('tradebd:partner-updated', load);
    return () => { active = false; window.removeEventListener('tradebd:partner-updated', load); };
  }, []);
  if (!partner.enabled || !partner.name || !safeLink(partner.url)) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(partner.promoCode); setMessage(bn ? 'কোড কপি হয়েছে' : 'Code copied'); }
    catch { setMessage(bn ? 'কোডটি নির্বাচন করে কপি করুন' : 'Select and copy the code'); }
  };
  return (
    <aside aria-label={bn ? 'পার্টনার তথ্য' : 'Partner information'} className="mb-4 rounded-2xl border border-cyan-500/25 bg-slate-900/80 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1.5">
          <p className="flex items-center gap-2 text-xs font-bold text-cyan-300"><Handshake className="w-4 h-4" />{bn ? 'পার্টনার লিংক · ঐচ্ছিক' : 'Partner link · optional'}</p>
          <h2 className="text-base font-bold text-slate-100">{bn ? 'শেখার পর রিয়াল ট্রেডিং বিবেচনা করছেন?' : 'Considering real trading after learning?'}</h2>
          <p className="text-xs leading-relaxed text-slate-300">{bn ? 'চাইলে আমাদের পার্টনারের সাইটে যোগ দিতে পারেন। ব্রোকারের লাইসেন্স, ফি, শর্ত ও আপনার দেশে সেবাটি বৈধ কি না নিজে যাচাই করুন। আগে ডেমোতে অনুশীলন করুন।' : 'You may choose to visit our partner. Independently check its licence, fees, terms and availability in your country. Practise on a demo account first.'}</p>
          <p className="text-xs text-amber-200">{bn ? 'ট্রেডিংয়ে মূলধন হারানোর ঝুঁকি আছে। এই লিংকের মাধ্যমে আমরা কমিশন পেতে পারি; এটি আর্থিক পরামর্শ নয়।' : 'Trading carries a risk of losing capital. We may receive a commission from this link; this is not financial advice.'}</p>
        </div>
        <div className="flex flex-col items-start gap-2">
          <a href={partner.url} target="_blank" rel="sponsored noopener noreferrer" className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-300">{bn ? `${partner.name}-এ যান` : `Visit ${partner.name}`} <ExternalLink className="w-4 h-4" /></a>
          {partner.promoCode && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200"><span>{bn ? 'প্রোমোকোড:' : 'Promo code:'} <strong className="select-all font-mono text-cyan-200">{partner.promoCode}</strong></span><button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded border border-slate-600 px-2 py-1 hover:border-cyan-400"><Copy className="w-3 h-3" />{bn ? 'কপি' : 'Copy'}</button></div>}
          <span role="status" className="text-xs text-cyan-200">{message}</span>
        </div>
      </div>
    </aside>
  );
}

export function PartnerSettings({ auth }: { auth: AnalysisAuth }) {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const [partner, setPartner] = useState<Partner>(empty);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let live = true;
    auth.authFetch(`${api}/settings`).then(async r => { const data = await r.json(); if (!r.ok || data.status !== 'success') throw new Error(data.error || 'Unable to load settings'); if (live) { setPartner(data.partner); setReady(true); } }).catch(() => { if (live) setMessage(bn ? 'সেটিংস লোড হয়নি। আবার লগইন বা পেজ রিফ্রেশ করুন।' : 'Could not load settings. Log in again or refresh.'); });
    return () => { live = false; };
  }, [auth.authFetch, bn]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const response = await auth.authFetch(`${api}/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(partner) });
      const data = await response.json();
      if (!response.ok || data.status !== 'success') throw new Error(data.error || 'Save failed');
      setPartner(data.partner); setMessage(bn ? 'সংরক্ষণ হয়েছে। পাবলিক পেজে পরিবর্তন দেখা যাবে।' : 'Saved. Public pages will reflect the change.');
      window.dispatchEvent(new Event('tradebd:partner-updated'));
    } catch (e) { setMessage((bn ? 'সংরক্ষণ হয়নি: ' : 'Could not save: ') + (e instanceof Error ? e.message : 'Error')); }
    finally { setBusy(false); }
  };
  const field = (key: 'name' | 'url' | 'promoCode', label: string, placeholder: string, maxLength: number) => <label className="block space-y-1 text-xs font-semibold text-slate-300">{label}<input type={key === 'url' ? 'url' : 'text'} value={partner[key]} onChange={e => setPartner({ ...partner, [key]: e.target.value })} placeholder={placeholder} maxLength={maxLength} disabled={!ready || busy} className="block w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white" /></label>;
  return <details className="mb-4 rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm"><summary className="cursor-pointer font-bold text-cyan-200">{bn ? 'পার্টনার লিংক ও প্রোমোকোড সেটিংস' : 'Partner link and promo code settings'}</summary>
    <form onSubmit={save} className="mt-4 grid gap-3 max-w-xl">
      <p className="text-xs text-slate-400">{bn ? 'আপনার প্রকৃত পার্টনার লিংক দিন। ব্রোকারের শর্ত অনুযায়ী কোড ব্যবহার হবে; কোনো সুবিধা নিশ্চিত নয়।' : 'Enter your actual partner link. Code use depends on the broker’s terms; no benefit is guaranteed.'}</p>
      {field('name', bn ? 'পার্টনারের নাম' : 'Partner name', bn ? 'ব্রোকারের নাম' : 'Broker name', 120)}
      {field('url', bn ? 'পার্টনার লিংক (HTTPS)' : 'Partner link (HTTPS)', 'https://...', 2048)}
      {field('promoCode', bn ? 'প্রোমোকোড (ঐচ্ছিক)' : 'Promo code (optional)', '', 100)}
      <label className="flex items-center gap-2 text-slate-200"><input type="checkbox" checked={partner.enabled} onChange={e => setPartner({ ...partner, enabled: e.target.checked })} disabled={!ready || busy} />{bn ? 'পাবলিক সেকশনে দেখান' : 'Show on public sections'}</label>
      <button type="submit" disabled={!ready || busy} className="w-fit rounded-lg bg-cyan-400 px-4 py-2 font-bold text-slate-950 disabled:opacity-50">{busy ? '…' : bn ? 'সংরক্ষণ করুন' : 'Save settings'}</button>
      <p role="status" className="text-xs text-amber-200">{message}</p>
    </form>
  </details>;
}

import React, { useState } from 'react';
import { ShieldCheck, AlertTriangle, Database, TrendingUp, Target, Clock, Coins, ChevronDown, ChevronUp, Scale, Ban } from 'lucide-react';
import type { SpecReport, SpecSettings, StrategyMatch } from './types';

/* User-configurable discipline controls (§4 limits, §8 gold, timezone). */
export const SpecSettingsControls: React.FC<{
  settings: SpecSettings;
  onChange: (patch: Partial<SpecSettings>) => void;
  isBn: boolean;
}> = ({ settings, onChange, isBn }) => {
  const num = (v: string, lo: number, hi: number, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };
  return (
    <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3 py-2.5 flex flex-col gap-2">
      <div className="text-[10px] font-bold text-[#06b6d4] flex items-center gap-1">
        <Scale className="w-3 h-3" /> {isBn ? 'ঝুঁকি ও শৃঙ্খলা সেটিংস' : 'Risk & discipline settings'}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">{isBn ? 'ঝুঁকি % (১–২)' : 'Risk % (1–2)'}</span>
          <input type="number" min={0.1} max={2} step={0.1} value={settings.riskPct}
            onChange={(e) => onChange({ riskPct: num(e.target.value, 0.1, 2, 1) })}
            className="bg-[#0f172a] border border-[#1e293b] rounded px-1.5 py-1 text-slate-100 font-mono" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">{isBn ? 'দৈনিক সীমা' : 'Daily limit'}</span>
          <input type="number" min={1} max={20} value={settings.maxTradesPerDay}
            onChange={(e) => onChange({ maxTradesPerDay: Math.round(num(e.target.value, 1, 20, 3)) })}
            className="bg-[#0f172a] border border-[#1e293b] rounded px-1.5 py-1 text-slate-100 font-mono" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">{isBn ? 'সাপ্তাহিক সীমা' : 'Weekly limit'}</span>
          <input type="number" min={1} max={100} value={settings.maxTradesPerWeek}
            onChange={(e) => onChange({ maxTradesPerWeek: Math.round(num(e.target.value, 1, 100, 10)) })}
            className="bg-[#0f172a] border border-[#1e293b] rounded px-1.5 py-1 text-slate-100 font-mono" />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-slate-400">{isBn ? 'স্ট্র্যাটেজি টাইমজোন' : 'Strategy timezone'}</span>
          <select value={settings.strategyTz} onChange={(e) => onChange({ strategyTz: e.target.value === 'utc' ? 'utc' : 'broker' })}
            className="bg-[#0f172a] border border-[#1e293b] rounded px-1.5 py-1 text-slate-100">
            <option value="broker">{isBn ? 'ব্রোকার' : 'Broker'}</option>
            <option value="utc">UTC</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer">
        <input type="checkbox" checked={settings.goldModuleEnabled} onChange={(e) => onChange({ goldModuleEnabled: e.target.checked })} className="accent-amber-500" />
        <Coins className="w-3 h-3 text-amber-400" /> {isBn ? 'গোল্ড মডিউল চালু (শুধু XAU/USD)' : 'Enable gold module (XAU/USD only)'}
      </label>
    </div>
  );
};

const verdictCls = (v: string) => v === 'TRADE'
  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
  : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

const sourceCls = (v: string) => v === 'OK'
  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
  : 'bg-rose-500/15 border-rose-500/40 text-rose-300';

const stratCls = (s: StrategyMatch['status']) => s === 'MATCH'
  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
  : s === 'PARTIAL'
    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
    : 'bg-slate-700/40 border-slate-600 text-slate-400';

const StratRow: React.FC<{ s: StrategyMatch; isBn: boolean }> = ({ s, isBn }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2 py-1.5">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between gap-2 text-left">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[8px] font-bold ${stratCls(s.status)}`}>{s.status}</span>
          <span className="text-[10px] text-slate-200 truncate">{isBn ? s.nameBn : s.nameEn}</span>
          {s.direction !== 'NEUTRAL' && (
            <span className={`shrink-0 text-[8px] font-bold ${s.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>{s.direction}</span>
          )}
        </span>
        {open ? <ChevronUp className="w-3 h-3 text-slate-500 shrink-0" /> : <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />}
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1 text-[8px]">
          {s.matched.map((m, i) => <div key={`m${i}`} className="text-emerald-300/90 flex gap-1"><span>✓</span><span>{m}</span></div>)}
          {s.unmatched.map((m, i) => <div key={`u${i}`} className="text-slate-500 flex gap-1"><span>✗</span><span>{m}</span></div>)}
        </div>
      )}
    </div>
  );
};

/* The §9 spec-compliance assistant report. */
export const SpecReportPanel: React.FC<{ spec: SpecReport; isBn: boolean }> = ({ spec, isBn }) => {
  const fmt = (v: number | null, p = 5) => (v == null ? '—' : v.toFixed(p));
  return (
    <div className="rounded-xl bg-[#0a0f1e] border border-[#1e293b] px-3 py-3 flex flex-col gap-3">
      {/* Header + verdict */}
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-bold text-[#06b6d4] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" /> {isBn ? 'স্পেক-কমপ্লায়েন্স রিপোর্ট' : 'Spec compliance report'}
        </div>
        <span className={`px-2 py-1 rounded-full border text-[9px] font-bold ${verdictCls(spec.verdict)}`}>
          {spec.verdict === 'TRADE' ? (isBn ? 'শর্তসাপেক্ষ ট্রেড' : 'CONDITIONAL TRADE') : (isBn ? 'এখন ট্রেড নয়' : 'NO TRADE NOW')}
        </span>
      </div>

      {/* §1 Data status */}
      <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2 flex flex-col gap-1">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300">
          <Database className="w-3 h-3 text-[#06b6d4]" /> {isBn ? '১. ডেটার অবস্থা' : '1. Data status'}
          <span className={`px-1.5 py-0.5 rounded border text-[8px] ${sourceCls(spec.source.verdict)}`}>{spec.source.verdict}</span>
        </div>
        {spec.source.messagesBn.map((m, i) => (
          <p key={i} className={`text-[8px] ${spec.source.verdict !== 'OK' && i === 0 ? 'text-rose-300' : 'text-slate-400'}`}>{isBn ? m : (spec.source.messagesEn[i] ?? m)}</p>
        ))}
      </div>

      {/* §2 Market bias */}
      <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300 mb-1">
          <TrendingUp className="w-3 h-3 text-[#06b6d4]" /> {isBn ? '২. মার্কেট বায়াস' : '2. Market bias'}
        </div>
        <p className="text-[9px] text-slate-200">{spec.marketBias.summaryBn}</p>
      </div>

      {/* §3 Strategy matches */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300">
          <Target className="w-3 h-3 text-[#06b6d4]" /> {isBn ? '৩. স্ট্র্যাটেজি মিলানো (নিয়ম মিলেছে/মেলেনি)' : '3. Strategy rules matched'}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {spec.strategies.map((s) => <StratRow key={s.id} s={s} isBn={isBn} />)}
        </div>
      </div>

      {/* §4 Trade plan */}
      <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300 mb-1">
          <Target className="w-3 h-3 text-[#06b6d4]" /> {isBn ? '৪. এন্ট্রি / স্টপ / টার্গেট / RR' : '4. Entry / stop / target / RR'}
        </div>
        {spec.tradePlan ? (
          <div className="grid grid-cols-2 gap-1 text-[9px] font-mono text-slate-200">
            <span>{isBn ? 'সিগন্যাল' : 'Signal'}: <b className={spec.tradePlan.signal === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{spec.tradePlan.signal}</b></span>
            <span>RR: <b>1:{spec.tradePlan.riskReward ?? '—'}</b></span>
            <span>{isBn ? 'এন্ট্রি' : 'Entry'}: {fmt(spec.tradePlan.entryLow)}–{fmt(spec.tradePlan.entryHigh)}</span>
            <span>{isBn ? 'কস্ট-পরবর্তী RR' : 'RR after cost'}: <b className={(spec.tradePlan.rrAfterCost ?? 0) >= 1.5 ? 'text-emerald-400' : 'text-rose-400'}>{spec.tradePlan.rrAfterCost ?? '—'}</b></span>
            <span className="text-rose-300">{isBn ? 'স্টপ' : 'Stop'}: {fmt(spec.tradePlan.stopLoss)}</span>
            <span className="text-emerald-300">TP1: {fmt(spec.tradePlan.takeProfit1)}</span>
            <span className="text-emerald-300">TP2: {fmt(spec.tradePlan.takeProfit2)}</span>
          </div>
        ) : (
          <p className="text-[9px] text-amber-300 flex items-center gap-1"><Ban className="w-3 h-3" /> {isBn ? 'কোনো ট্রেড প্ল্যান নেই — এখন ট্রেড নয়।' : 'No trade plan — no trade now.'}</p>
        )}
      </div>

      {/* §5 Risk */}
      <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2 flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300">
          <AlertTriangle className="w-3 h-3 text-amber-400" /> {isBn ? '৫. ঝুঁকি ব্যবস্থাপনা ও সতর্কতা' : '5. Risk management & warnings'}
        </div>
        <p className="text-[8px] text-slate-400 font-mono">{spec.risk.expectancyFormula}{spec.risk.expectancyR != null ? ` → ${spec.risk.expectancyR.toFixed(2)}R` : ''}</p>
        <p className="text-[8px] text-slate-400">{spec.risk.positionSizingBn}</p>
        <div className="flex flex-wrap gap-1 text-[8px]">
          <span className="px-1.5 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-300">{isBn ? 'ঝুঁকি' : 'Risk'}: {spec.risk.riskPct}%</span>
          <span className="px-1.5 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-300">{isBn ? 'আজ' : 'Today'}: {spec.risk.tradesToday}/{spec.risk.maxTradesPerDay}</span>
          <span className="px-1.5 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-300">{isBn ? 'সপ্তাহ' : 'Week'}: {spec.risk.tradesThisWeek}/{spec.risk.maxTradesPerWeek}</span>
          <span className="px-1.5 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b] text-slate-300">{isBn ? 'লস স্ট্রিক' : 'Loss streak'}: {spec.risk.lossStreak}</span>
        </div>
        <div className="flex flex-wrap gap-1 text-[7px] text-slate-500">
          {spec.risk.drawdownRecovery.map((d) => (
            <span key={d.lossPct} className="px-1.5 py-0.5 rounded bg-[#0a0f1e] border border-[#1e293b]">{isBn ? `${d.lossPct}% লসে ${d.recoverPct}% লাভ লাগে` : `${d.lossPct}% loss needs +${d.recoverPct}%`}</span>
          ))}
        </div>
        <div className="flex flex-col gap-0.5">
          {spec.risk.warningsBn.map((w, i) => (
            <p key={i} className="text-[8px] text-amber-200/90 flex gap-1"><span className="text-amber-400">•</span><span>{w}</span></p>
          ))}
        </div>
      </div>

      {/* §6 Session */}
      <div className="rounded-lg bg-[#0f172a] border border-[#1e293b] px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-[9px] font-bold text-slate-300 mb-1">
          <Clock className="w-3 h-3 text-[#06b6d4]" /> {isBn ? '৬. সেশন ও লিকুইডিটি (UTC)' : '6. Session & liquidity (UTC)'}
        </div>
        <p className="text-[8px] text-slate-400">{spec.session.utcNoteBn}</p>
        {spec.session.newsAvoidBn && <p className="text-[8px] text-rose-300 mt-1">{spec.session.newsAvoidBn}</p>}
      </div>

      {/* §8 Gold module */}
      {spec.gold && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-[9px] font-bold text-amber-300">
            <Coins className="w-3 h-3" /> {isBn ? 'গোল্ড মডিউল (XAU/USD)' : 'Gold module (XAU/USD)'}
            <span className={`px-1.5 py-0.5 rounded border text-[8px] ${spec.gold.active ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-slate-700/40 border-slate-600 text-slate-400'}`}>
              {spec.gold.enabled ? (spec.gold.active ? (isBn ? 'সক্রিয়' : 'ACTIVE') : (isBn ? 'উইন্ডোতে নেই' : 'IDLE')) : (isBn ? 'বন্ধ' : 'OFF')}
            </span>
          </div>
          {spec.gold.enabled ? (
            <>
              <p className="text-[8px] text-slate-300">{isBn ? 'বায়াস (৪ঘ)' : 'Bias (4h)'}: <b>{spec.gold.bias4h ?? '—'}</b>{spec.gold.sessionHigh != null ? ` · ${isBn ? 'সেশন H/L' : 'Session H/L'}: ${spec.gold.sessionHigh.toFixed(2)}/${spec.gold.sessionLow?.toFixed(2)}` : ''}</p>
              <p className="text-[8px] text-slate-400">{spec.gold.entryWindowBn}</p>
              <p className="text-[8px] text-slate-400">{spec.gold.executionBn}</p>
              <p className="text-[8px] text-slate-400">{spec.gold.stopRuleBn} {spec.gold.targetBn}</p>
              {spec.gold.skipReasonBn && <p className="text-[8px] text-amber-300">{spec.gold.skipReasonBn}</p>}
            </>
          ) : (
            <p className="text-[8px] text-slate-400">{isBn ? 'গোল্ড মডিউল বন্ধ — সেটিংসে চালু করুন।' : 'Gold module off — enable it in settings.'}</p>
          )}
          <p className="text-[7px] text-slate-500 italic">{spec.gold.unverifiedClaimBn}</p>
        </div>
      )}

      {/* Verdict + mandatory disclaimer */}
      <div className={`rounded-lg border px-2.5 py-2 text-[9px] font-bold ${verdictCls(spec.verdict)}`}>{spec.verdictBn}</div>
      <p className="text-[8px] text-slate-500 italic text-center border-t border-[#1e293b] pt-2">{spec.disclaimer}</p>
    </div>
  );
};

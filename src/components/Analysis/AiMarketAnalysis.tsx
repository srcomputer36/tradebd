import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radar,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  Sparkles,
  History,
  Activity,
  Target,
  ShieldAlert,
  Wifi,
  WifiOff,
  Bot,
  ChevronRight,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { AnalysisChart } from './AnalysisChart';
import {
  ANALYSIS_TIMEFRAMES,
  type AnalysisAssetMeta,
  type FullAnalysis,
  type HistoryEntry,
  type ScanItem,
} from './types';

const AUTO_SCAN_SECONDS = 300; // 5 minutes
const REFRESH_COOLDOWN_SECONDS = 30;

function fmt(value: number | null | undefined, precision: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

function signalStyles(signal: string) {
  if (signal === 'BUY')
    return {
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
      solid: 'bg-emerald-400 text-slate-950',
      text: 'text-emerald-300',
      Icon: TrendingUp,
    };
  if (signal === 'SELL')
    return {
      badge: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      solid: 'bg-rose-400 text-slate-950',
      text: 'text-rose-300',
      Icon: TrendingDown,
    };
  return {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    solid: 'bg-amber-400 text-slate-950',
    text: 'text-amber-300',
    Icon: Minus,
  };
}

export const AiMarketAnalysis: React.FC = () => {
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [assets, setAssets] = useState<AnalysisAssetMeta[]>([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [forexLiveEnabled, setForexLiveEnabled] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState('btc-usdt');
  const [timeframe, setTimeframe] = useState<string>('1h');

  const [scanItems, setScanItems] = useState<ScanItem[]>([]);
  const [scanLoading, setScanLoading] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScanAt, setLastScanAt] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(AUTO_SCAN_SECONDS);

  const [detail, setDetail] = useState<FullAnalysis | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const requestSeq = useRef(0);

  const selectedAsset = assets.find((a) => a.id === selectedAssetId) || null;
  const precision = detail?.asset.precision ?? selectedAsset?.precision ?? 2;

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/analysis/history');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.history)) setHistory(json.history);
      }
    } catch {
      // history is non-critical
    }
  }, []);

  const loadScan = useCallback(
    async (tf: string) => {
      setScanLoading(true);
      setScanError(null);
      try {
        const res = await fetch(`/api/analysis/scan?tf=${encodeURIComponent(tf)}`);
        const json = await res.json();
        if (!res.ok || json.status !== 'success') {
          throw new Error(json.error || 'Scan failed');
        }
        setScanItems(json.items || []);
        setAiEnabled(Boolean(json.aiEnabled));
        setLastScanAt(json.at || Date.now());
        setCountdown(AUTO_SCAN_SECONDS);
      } catch (err: any) {
        setScanError(
          isBn
            ? 'মার্কেট স্ক্যান করা যায়নি। আবার চেষ্টা করুন।'
            : 'Market scan failed. Please try again.'
        );
      } finally {
        setScanLoading(false);
      }
    },
    [isBn]
  );

  const loadDetail = useCallback(
    async (assetId: string, tf: string, force: boolean) => {
      const seq = ++requestSeq.current;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const res = await fetch(
          `/api/analysis/analyze?asset=${encodeURIComponent(assetId)}&tf=${encodeURIComponent(tf)}${force ? '&force=1' : ''}`
        );
        const json = await res.json();
        if (seq !== requestSeq.current) return; // stale response
        if (!res.ok || json.status !== 'success') {
          throw new Error(json.error || 'Analysis failed');
        }
        setDetail(json.analysis);
        if (!json.cached) loadHistory();
      } catch {
        if (seq !== requestSeq.current) return;
        setDetailError(
          isBn ? 'বিশ্লেষণ লোড করা যায়নি। আবার চেষ্টা করুন।' : 'Could not load the analysis. Please retry.'
        );
      } finally {
        if (seq === requestSeq.current) setDetailLoading(false);
      }
    },
    [isBn, loadHistory]
  );

  // Initial metadata load
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/analysis/assets');
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.assets)) setAssets(json.assets);
          setAiEnabled(Boolean(json.aiEnabled));
          setForexLiveEnabled(Boolean(json.forexLiveEnabled));
        }
      } catch {
        // scan/detail will surface errors
      }
    })();
    loadHistory();
  }, [loadHistory]);

  // Auto-scan on mount + every 5 minutes; also refresh the open detail
  useEffect(() => {
    loadScan(timeframe);
    loadDetail(selectedAssetId, timeframe, false);
    const timer = setInterval(() => {
      loadScan(timeframe);
      loadDetail(selectedAssetId, timeframe, false);
    }, AUTO_SCAN_SECONDS * 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeframe, selectedAssetId]);

  // 1-second countdown clock
  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : 0));
      setCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleManualRefresh = () => {
    if (cooldown > 0 || detailLoading) return;
    setCooldown(REFRESH_COOLDOWN_SECONDS);
    loadDetail(selectedAssetId, timeframe, true);
    loadScan(timeframe);
  };

  const handleSelectScanCard = (id: string) => {
    setSelectedAssetId(id);
    if (id === selectedAssetId) loadDetail(id, timeframe, false);
    const el = document.getElementById('analysis-detail');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const mm = Math.floor(countdown / 60);
  const ss = String(countdown % 60).padStart(2, '0');
  const anySimulated = scanItems.some((i) => i.dataSource === 'simulated');
  const sug = detail?.suggestion;
  const snap = detail?.snapshot;
  const sStyle = signalStyles(sug?.signal || 'NEUTRAL');

  const confidenceLabel = (c: string) =>
    c === 'high' ? (isBn ? 'উচ্চ' : 'High') : c === 'medium' ? (isBn ? 'মাঝারি' : 'Medium') : isBn ? 'কম' : 'Low';

  return (
    <div className="flex flex-col gap-4 flex-1">
      {/* Risk warning — always visible */}
      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <p className="text-[11px] sm:text-xs leading-relaxed text-amber-200">
          {isBn
            ? 'সতর্কতা: এটি কোনো আর্থিক পরামর্শ নয়। ট্রেডিংয়ে মূলধন হারানোর উচ্চ ঝুঁকি রয়েছে। এই সিগন্যাল শুধুমাত্র শিক্ষামূলক উদ্দেশ্যে — নিজের যাচাই ও রিস্ক ম্যানেজমেন্ট ছাড়া ট্রেড করবেন না।'
            : 'Warning: This is not financial advice. Trading involves high risk of loss. These signals are for educational purposes only — always do your own research and use strict risk management.'}
        </p>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
            <Radar className="w-5 h-5 text-cyan-300" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-100 flex items-center gap-2">
              {isBn ? 'এআই মার্কেট অ্যানালাইসিস' : 'AI Market Analysis'}
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-400/15 text-cyan-300 border border-cyan-500/40 tracking-wider">
                {isBn ? 'অটো-স্ক্যান' : 'AUTO-SCAN'}
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">
              {isBn
                ? 'এআই নিজে থেকে মার্কেট স্ক্যান করে ট্রেড সাজেশন তৈরি করে'
                : 'AI scans the market automatically and generates trade suggestions'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`flex items-center gap-1.5 text-[10px] font-bold px-2 py-1 rounded-lg border ${
              aiEnabled
                ? 'bg-violet-500/15 text-violet-300 border-violet-500/40'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
            title={aiEnabled ? 'Gemini AI engine active' : 'Deterministic rule engine (set GEMINI_API_KEY to enable AI)'}
          >
            {aiEnabled ? <Sparkles className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
            {aiEnabled ? (isBn ? 'জেমিনি এআই' : 'Gemini AI') : isBn ? 'রুল ইঞ্জিন' : 'Rule engine'}
          </span>
          <span
            className={`flex items-center gap-1.5 text-[10px] font-bold px-2 py-1 rounded-lg border ${
              anySimulated
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
            }`}
            title={
              anySimulated
                ? isBn
                  ? 'লাইভ ডেটা পাওয়া যায়নি — সিমুলেটেড শিক্ষামূলক ডেটা দেখানো হচ্ছে'
                  : 'Live data unreachable — showing simulated educational data'
                : 'Live market data'
            }
          >
            {anySimulated ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
            {anySimulated ? (isBn ? 'সিমুলেটেড ডেটা' : 'Simulated data') : isBn ? 'লাইভ ডেটা' : 'Live data'}
          </span>
          <span className="text-[10px] font-mono text-slate-400 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800">
            {isBn ? 'পরবর্তী স্ক্যান' : 'Next scan'} {mm}:{ss}
          </span>
        </div>
      </div>

      {/* Timeframe selector */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] text-slate-400 font-semibold mr-1">{isBn ? 'টাইমফ্রেম:' : 'Timeframe:'}</span>
        {ANALYSIS_TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            onClick={() => setTimeframe(tf)}
            className={`min-h-[30px] px-3 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              timeframe === tf
                ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/50'
            }`}
          >
            {tf}
          </button>
        ))}
        <button
          onClick={() => loadScan(timeframe)}
          disabled={scanLoading}
          className="ml-auto flex items-center gap-1.5 min-h-[30px] px-3 py-1 rounded-lg text-xs font-bold bg-slate-900 border border-slate-700 text-slate-200 hover:border-cyan-500/50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanLoading ? 'animate-spin' : ''}`} />
          {isBn ? 'স্ক্যান রিফ্রেশ' : 'Refresh scan'}
        </button>
      </div>

      {/* Auto-scan grid */}
      {scanError ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{scanError}</span>
          <button
            onClick={() => loadScan(timeframe)}
            className="px-3 py-1 rounded-lg bg-rose-400 text-slate-950 font-bold cursor-pointer"
          >
            {isBn ? 'আবার চেষ্টা' : 'Retry'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {scanLoading && scanItems.length === 0
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-[104px] rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
              ))
            : scanItems.map((item) => {
                const st = signalStyles(item.signal);
                const active = item.asset.id === selectedAssetId;
                return (
                  <button
                    key={item.asset.id}
                    onClick={() => handleSelectScanCard(item.asset.id)}
                    className={`text-left rounded-xl border px-3.5 py-3 transition-all cursor-pointer bg-[#0b0f19] hover:border-cyan-500/60 ${
                      active ? 'border-cyan-400/70 ring-1 ring-cyan-400/30' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-extrabold text-slate-100 truncate">{item.asset.symbol}</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase shrink-0">
                          {item.asset.category}
                        </span>
                      </div>
                      <span className={`flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${st.badge}`}>
                        <st.Icon className="w-3 h-3" />
                        {item.signal}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-slate-100">
                        {fmt(item.price, item.asset.precision)}
                      </span>
                      <span className={`font-mono text-[11px] font-bold ${item.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {item.changePct >= 0 ? '+' : ''}
                        {item.changePct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        {isBn ? 'কনফিডেন্স' : 'Confidence'}:{' '}
                        <b className={st.text}>{confidenceLabel(item.confidence)}</b>
                        {item.riskReward != null && (
                          <span className="ml-2">
                            R:R <b className="text-slate-200">1:{item.riskReward}</b>
                          </span>
                        )}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                    </div>
                  </button>
                );
              })}
        </div>
      )}

      {/* Detail section */}
      <div id="analysis-detail" className="flex flex-col gap-3 scroll-mt-20">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={isBn ? 'অ্যাসেট নির্বাচন' : 'Select asset'}
            value={selectedAssetId}
            onChange={(e) => setSelectedAssetId(e.target.value)}
            className="min-h-[34px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
          >
            {(assets.length ? assets : [{ id: 'btc-usdt', symbol: 'BTC/USDT', category: 'crypto' } as AnalysisAssetMeta]).map((a) => (
              <option key={a.id} value={a.id}>
                {a.symbol} · {a.category === 'crypto' ? (isBn ? 'ক্রিপ্টো' : 'Crypto') : isBn ? 'ফরেক্স' : 'Forex'}
              </option>
            ))}
          </select>
          <button
            onClick={handleManualRefresh}
            disabled={cooldown > 0 || detailLoading}
            className="flex items-center gap-1.5 min-h-[34px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-cyan-400 text-slate-950 hover:bg-cyan-300 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${detailLoading ? 'animate-spin' : ''}`} />
            {cooldown > 0
              ? `${isBn ? 'অপেক্ষা' : 'Wait'} ${cooldown}s`
              : isBn
                ? 'বিশ্লেষণ রিফ্রেশ'
                : 'Refresh analysis'}
          </button>
          {detail && (
            <span className="text-[10px] text-slate-500 font-mono">
              {isBn ? 'আপডেট:' : 'Updated:'} {new Date(detail.at).toLocaleTimeString()}
              {detail.dataSource === 'simulated' && (
                <span className="ml-2 text-amber-400">
                  {detail.dataNote === 'forex-key-missing'
                    ? isBn
                      ? '(ফরেক্স লাইভ ডেটার জন্য TWELVE_DATA_API_KEY সেট করুন)'
                      : '(set TWELVE_DATA_API_KEY for live forex)'
                    : isBn
                      ? '(সিমুলেটেড শিক্ষামূলক ডেটা)'
                      : '(simulated educational data)'}
                </span>
              )}
            </span>
          )}
        </div>

        {detailError ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
            <span>{detailError}</span>
            <button
              onClick={() => loadDetail(selectedAssetId, timeframe, false)}
              className="px-3 py-1 rounded-lg bg-rose-400 text-slate-950 font-bold cursor-pointer"
            >
              {isBn ? 'আবার চেষ্টা' : 'Retry'}
            </button>
          </div>
        ) : detailLoading && !detail ? (
          <div className="h-[440px] rounded-xl border border-slate-800 bg-slate-900/60 animate-pulse" />
        ) : detail ? (
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-3">
            {/* Chart */}
            <AnalysisChart
              candles={detail.candles}
              series={detail.series}
              levels={detail.snapshot.levels}
              suggestion={detail.suggestion}
              precision={detail.asset.precision}
              symbol={detail.asset.symbol}
              timeframe={detail.timeframe}
            />

            {/* Signal card */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className={`flex items-center gap-1.5 text-sm font-extrabold px-3 py-1.5 rounded-lg ${sStyle.solid}`}>
                  <sStyle.Icon className="w-4 h-4" />
                  {sug?.signal}
                </span>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400">{isBn ? 'কনফিডেন্স' : 'Confidence'}</div>
                  <div className={`text-xs font-extrabold ${sStyle.text}`}>{confidenceLabel(sug?.confidence || 'low')}</div>
                </div>
              </div>

              {sug && sug.signal !== 'NEUTRAL' ? (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="col-span-2 rounded-lg bg-sky-500/10 border border-sky-500/30 px-3 py-2">
                    <div className="text-[10px] text-sky-300 font-bold flex items-center gap-1">
                      <Target className="w-3 h-3" /> {isBn ? 'এন্ট্রি জোন' : 'Entry zone'}
                    </div>
                    <div className="font-mono font-bold text-slate-100">
                      {fmt(sug.entryLow, precision)} – {fmt(sug.entryHigh, precision)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2">
                    <div className="text-[10px] text-rose-300 font-bold flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> {isBn ? 'স্টপ লস' : 'Stop loss'}
                    </div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.stopLoss, precision)}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold">R:R</div>
                    <div className="font-mono font-bold text-slate-100">1:{sug.riskReward ?? '—'}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold">TP1</div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.takeProfit1, precision)}</div>
                  </div>
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2">
                    <div className="text-[10px] text-emerald-300 font-bold">TP2</div>
                    <div className="font-mono font-bold text-slate-100">{fmt(sug.takeProfit2, precision)}</div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2.5 text-xs text-amber-200">
                  {isBn
                    ? 'এই মুহূর্তে পরিষ্কার সেটআপ নেই — ট্রেড না করাই ভালো সিদ্ধান্ত।'
                    : 'No clean setup right now — staying out is the better trade.'}
                </div>
              )}

              {/* Indicator chips */}
              {snap && (
                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    RSI <b className="text-fuchsia-300">{snap.rsi != null ? snap.rsi.toFixed(1) : '—'}</b>
                  </span>
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    MACD{' '}
                    <b className={snap.macdHist != null && snap.macdHist >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {snap.macdHist != null ? snap.macdHist.toFixed(precision) : '—'}
                    </b>
                  </span>
                  <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">
                    ATR <b className="text-slate-100">{snap.atr != null ? snap.atr.toFixed(precision) : '—'}</b>
                  </span>
                  <span
                    className={`px-2 py-1 rounded ${
                      snap.trend === 'UP'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : snap.trend === 'DOWN'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {isBn ? 'ট্রেন্ড' : 'Trend'}{' '}
                    <b>{snap.trend === 'UP' ? (isBn ? 'ঊর্ধ্বমুখী' : 'UP') : snap.trend === 'DOWN' ? (isBn ? 'নিম্নমুখী' : 'DOWN') : isBn ? 'মিশ্র' : 'MIXED'}</b>
                  </span>
                </div>
              )}

              {/* Reasons — Bengali + English */}
              {sug && (
                <div className="flex flex-col gap-2 text-[11px] leading-relaxed">
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-slate-200">
                    <span className="text-[9px] font-bold text-cyan-300 block mb-0.5">বাংলা</span>
                    {sug.reasonBn}
                  </div>
                  <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-slate-300">
                    <span className="text-[9px] font-bold text-cyan-300 block mb-0.5">ENGLISH</span>
                    {sug.reasonEn}
                  </div>
                </div>
              )}

              <p className="text-[9px] text-slate-500 mt-auto">
                {detail.engine === 'gemini'
                  ? isBn
                    ? 'জেমিনি এআই দ্বারা বিশ্লেষিত · শিক্ষামূলক'
                    : 'Analyzed by Gemini AI · Educational'
                  : isBn
                    ? 'রুল-বেসড ইঞ্জিন দ্বারা বিশ্লেষিত · শিক্ষামূলক'
                    : 'Analyzed by rule-based engine · Educational'}
              </p>
            </div>
          </div>
        ) : null}

        {/* Key levels */}
        {snap && snap.levels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="text-slate-400 font-sans font-semibold">{isBn ? 'কী লেভেল:' : 'Key levels:'}</span>
            {snap.levels.map((l, i) => (
              <span
                key={i}
                className={`px-2 py-1 rounded border ${
                  l.type === 'SUPPORT'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
              >
                {l.type === 'SUPPORT' ? 'S' : 'R'} {fmt(l.price, precision)} {'★'.repeat(Math.min(3, l.strength))}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* History */}
      <div className="rounded-xl border border-slate-800 bg-[#0b0f19] p-4">
        <h2 className="text-xs font-extrabold text-slate-200 flex items-center gap-2 mb-2.5">
          <History className="w-4 h-4 text-cyan-300" />
          {isBn ? 'সাম্প্রতিক বিশ্লেষণের ইতিহাস' : 'Recent analysis history'}
        </h2>
        {history.length === 0 ? (
          <p className="text-[11px] text-slate-500">{isBn ? 'এখনো কোনো বিশ্লেষণ নেই।' : 'No analyses yet.'}</p>
        ) : (
          <div className="flex flex-col divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
            {history.slice(0, 15).map((h) => {
              const st = signalStyles(h.signal);
              return (
                <button
                  key={h.id}
                  onClick={() => {
                    setSelectedAssetId(h.assetId);
                    setTimeframe(h.timeframe);
                    const el = document.getElementById('analysis-detail');
                    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="flex items-center gap-2.5 py-2 text-left hover:bg-slate-900/60 rounded px-1.5 cursor-pointer"
                >
                  <span className={`flex items-center gap-1 text-[9px] font-extrabold px-1.5 py-0.5 rounded border w-[74px] justify-center shrink-0 ${st.badge}`}>
                    <st.Icon className="w-3 h-3" />
                    {h.signal}
                  </span>
                  <span className="text-[11px] font-bold text-slate-200 w-20 shrink-0">{h.symbol}</span>
                  <span className="text-[10px] font-mono text-slate-400 w-8 shrink-0">{h.timeframe}</span>
                  <span className="text-[10px] font-mono text-slate-300 hidden sm:inline shrink-0">
                    @ {fmt(h.price, h.price < 10 ? 4 : 2)}
                  </span>
                  <span className="text-[10px] text-slate-500 truncate flex-1">
                    {isBn ? h.reasonBn : h.reasonEn}
                  </span>
                  <span className="text-[9px] font-mono text-slate-500 shrink-0">
                    {new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!forexLiveEnabled && (
        <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
          <Activity className="w-3 h-3" />
          {isBn
            ? 'টিপ: ফরেক্স পেয়ারের লাইভ ডেটার জন্য সার্ভারের .env ফাইলে TWELVE_DATA_API_KEY যোগ করুন (ফ্রি টিয়ার)। ক্রিপ্টো ডেটা Binance থেকে ফ্রিতে আসে।'
            : 'Tip: add TWELVE_DATA_API_KEY (free tier) to the server .env for live forex data. Crypto data comes free from Binance.'}
        </p>
      )}
    </div>
  );
};

# ০২ — টার্গেট আর্কিটেকচার

## পাইপলাইন (প্রস্তাবিত)
```
[1] DATA LAYER
    multi-provider candles + freshness SLA + broker price alignment
        │  (live | demo লেবেল, কখনো মিশ্রিত নয়)
        ▼
[2] FEATURE LAYER  (বিদ্যমান snapshot + নতুন)
    indicators, structure levels, HTF matrix, regime, session, volatility
        ▼
[3] REGIME ROUTER
    TRENDING | RANGING | VOLATILE | THIN/NEWS/BREAK  → কৌশল-সেট নির্বাচন
        ▼
[4] STRATEGY CANDIDATES  (পৃথক, মিশ্রিত নয়)
    trend-pullback | trend-breakout | range-fade | mean-reversion
    প্রতিটি → {side, entry, sl, tp1, tp2, rawScore}
        ▼
[5] COST MODEL
    spread + commission + swap → cost-adjusted RR, room, expectancy
        ▼
[6] EXPECTANCY GATE  (নতুন — কোর)
    walk-forward edge per (asset,tf,regime,strategy)
    edge ≤ threshold → NEUTRAL; নইলে confidence weight
        ▼
[7] CALIBRATED PROBABILITY
    isotonic/Platt → pWin(TP1 before SL), expectedR, CI
        ▼
[8] AI SANITY PANEL  (ফ্রি মডেল, এজ-অ্যাওয়ার, ওয়েটেড)
    veto / confidence adjust — levels/score rule-engine থেকেই
        ▼
[9] RISK & EXECUTION
    broker lot, night cap, news blackout, rollover guard
        ▼
[10] EVIDENCE-FIRST UI
    probability + expectedR + backtest edge + per-model votes + no-trade default
```

## মডিউল ম্যাপ (বিদ্যমান → প্রস্তাবিত)
| স্তর | বিদ্যমান ফাইল/ফাংশন | প্রস্তাবিত পরিবর্তন |
|---|---|---|
| Data | `fetchCandlesLive`, `cachedCandlesOnly` | ব্রোকার-অফসেট, ফ্রেশনেস SLA, ক্রস-প্রোভাইডার চেক |
| Feature | `buildSnapshot` | অপরিবর্তিত + `costInfo`, `edgeInfo` যোগ |
| Regime | `snap.regime` (TRENDING/RANGING/VOLATILE) | রাউটার → কৌশল-সেট |
| Strategy | `ruleBasedSuggestion` (একক net-vote) | পৃথক কৌশল-ফাংশন + সিলেক্টর |
| Cost | (নেই) | নতুন `costModel(asset, broker, tf)` |
| Expectancy | `runBacktest` (ডিসপ্লে) | নতুন `edgeStore` + গেট |
| Probability | (নেই) | নতুন `calibrate(features) → pWin` |
| AI | `runAiPanel`, `aiConsensusApply` | এজ-অ্যাওয়ার প্রম্পট + ওয়েটেড ভোট |
| Risk | `brokerLotSuggestion`, guards | অপরিবর্তিত |
| UI | `AiMarketAnalysis.tsx` | probability/edge কার্ড, no-trade ডিফল্ট |

## নতুন ডেটা-চুক্তি (types.ts + PHP payload)
```ts
interface CostInfo {
  spreadPips: number; commissionPerLot: number; swapPerLot: number;
  costR: number;            // খরচ / risk (R এককে)
  rrAfterCost: number;      // কস্ট-পরবর্তী reward:risk
}
interface EdgeInfo {
  scope: string;            // asset|tf|regime|strategy
  trades: number; winRate: number; expectancyR: number;
  profitFactor: number | null; sampleSufficient: boolean;
  gate: 'PASS' | 'CAUTION' | 'BLOCK';
}
interface ProbabilityInfo {
  pWin: number;             // 0..1, ক্যালিব্রেটেড
  expectedR: number;        // pWin*rr - (1-pWin)
  ci95: [number, number];   // Wilson interval
  calibration: 'CALIBRATED' | 'UNCALIBRATED';
}
// TradeSuggestion-এ যোগ: cost?: CostInfo; edge?: EdgeInfo; probability?: ProbabilityInfo;
```

## প্যারিটি চুক্তি (অপরিবর্তনীয় নিয়ম)
- প্রতিটি নতুন ফাংশনের PHP মিরর হয়ে (`tb_cost_model`, `tb_edge_gate`, `tb_calibrate`, …)।
- হার্নেসে প্রতিটি নতুন গেটের ইউনিট চেক + Node↔PHP প্যারিটি স্ক্রিপ্ট।
- সব লেভেল/স্কোর rule-engine থেকে; AI শুধু ওভারলে।
- ক্যাশ-কি-তে নতুন মাত্রা (regime/strategy/cost) যোগ হয়ে।

## ডিফল্ট নীতি (no-trade bias)
1. ডেটা DEMO → কোনো actionable ট্রেড-সাজেশন নয় (শুধু শিক্ষামূলক প্রিভিউ)।
2. edge BLOCK → NEUTRAL।
3. কস্ট-পরবর্তী RR < 1.5 → NEUTRAL বা কম-আস্থা।
4. probability < 0.5 → NEUTRAL।
5. সন্দেহ হলে **অপেক্ষা** — জোর করে ট্রেড নয়।

import type { Candle } from '../../types/trading';

export interface AnalysisAssetMeta {
  id: string;
  symbol: string;
  name: string;
  nameBn: string;
  category: 'crypto' | 'forex';
  precision: number;
}

export interface SignalFactor {
  labelEn: string;
  labelBn: string;
  side: 'BUY' | 'SELL' | 'NEUTRAL';
  weight: number;
}

export type MarketRegime = 'TRENDING' | 'RANGING' | 'VOLATILE';

export interface FibInfo {
  swingHigh: number;
  swingLow: number;
  direction: 'UP' | 'DOWN';
  levels: { ratio: number; price: number }[];
}

export interface SessionInfo {
  nameEn: string;
  nameBn: string;
  overlap: boolean;
  quality: 'HIGH' | 'MEDIUM' | 'LOW';
  noteEn: string;
  noteBn: string;
}

export interface MtfCell {
  timeframe: string;
  trend: 'UP' | 'DOWN' | 'MIXED';
  rsi: number | null;
  adx: number | null;
}

export interface TradeSuggestion {
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  score: number;
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  riskReward: number | null;
  reasonEn: string;
  reasonBn: string;
  managementEn: string;
  managementBn: string;
  factors: SignalFactor[];
  rr2: number | null;
  checks: SetupCheck[];
  plainBn: string;
  plainEn: string;
}

export interface KeyLevel {
  price: number;
  type: 'SUPPORT' | 'RESISTANCE';
  strength: number;
}

export interface CandlePattern {
  id: string;
  nameEn: string;
  nameBn: string;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface HtfInfo {
  timeframe: string;
  trend: 'UP' | 'DOWN' | 'MIXED';
  rsi: number | null;
}

export interface IndicatorSnapshot {
  price: number;
  changePct: number;
  rsi: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  macdHistPrev: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  atr: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  trend: 'UP' | 'DOWN' | 'MIXED';
  levels: KeyLevel[];
  adx: number | null;
  plusDI: number | null;
  minusDI: number | null;
  volumeRatio: number | null;
  pattern: CandlePattern | null;
  htf: HtfInfo | null;
  regime: MarketRegime;
  bbWidthPct: number | null;
  session: SessionInfo;
  fib: FibInfo | null;
  stochK: number | null;
  stochD: number | null;
  divergence: DivergenceInfo | null;
  donchian: DonchianInfo | null;
  pivots: PivotPoints | null;
  supertrend: SupertrendInfo | null;
  vwap: number | null;
  dataQuality: DataQualityInfo | null;
}

/** Fundamental pillar: high-impact news blackout + currency-strength meter. */
export interface FundamentalInfo {
  newsBlackout: {
    active: boolean;
    title: string | null;
    currency: string | null;
    minutesUntil: number | null;
    source: 'calendar' | 'nfp-rule' | null;
  };
  currencyStrength: {
    base: number | null;
    quote: number | null;
    baseRank: number | null;
    quoteRank: number | null;
    pairsUsed: number;
  } | null;
}

/** Sentiment pillar: crypto Fear & Greed + risk-on/off gauge. */
export interface SentimentInfo {
  fearGreed: { value: number; label: string } | null;
  risk: { score: number; label: 'RISK_ON' | 'RISK_OFF' | 'MIXED' } | null;
}

/** Reliability report for the candle series the signal is computed from. */
export interface DataQualityInfo {
  freshness: 'FRESH' | 'DELAYED' | 'STALE';
  lastCandleAt: number;
  ageMinutes: number;
  /** Missing candle intervals in the last 120 bars (feed gaps). */
  gaps: number;
  /** Last candle range is abnormally large vs the recent median (bad tick). */
  spike: boolean;
  /** Forex/metals weekend closure — no fresh quotes are arriving. */
  marketClosed: boolean;
}

export interface SupertrendInfo {
  value: number;
  direction: 'UP' | 'DOWN';
}

export interface SetupCheck {
  id: string;
  ok: boolean;
  labelEn: string;
  labelBn: string;
  detailEn: string;
  detailBn: string;
}

export interface DivergenceInfo {
  type: 'BULLISH' | 'BEARISH';
  priceA: number;
  priceB: number;
  rsiA: number;
  rsiB: number;
}

export interface DonchianInfo {
  upper: number;
  lower: number;
  breakout: 'UP' | 'DOWN' | null;
}

export interface PivotPoints {
  p: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export interface AnalysisSeries {
  ema20: (number | null)[];
  ema50: (number | null)[];
  ema200: (number | null)[];
  bbUpper: (number | null)[];
  bbMiddle: (number | null)[];
  bbLower: (number | null)[];
  rsi: (number | null)[];
  macd: (number | null)[];
  macdSignal: (number | null)[];
  macdHist: (number | null)[];
  adx: (number | null)[];
  plusDI: (number | null)[];
  minusDI: (number | null)[];
}

export type BrokerMode = 'exness' | 'mt5';
export type ExnessAccount = 'standard' | 'cent' | 'pro';

/** Broker instrument specification (symbol, contract, lot math inputs). */
export interface BrokerInfo {
  broker: BrokerMode;
  symbol: string;
  baseSymbol: string;
  contractSize: number;
  pipSize: number;
  minLot: number;
  lotStep: number;
  pipValueUsd: number | null;
  quoteToUsd: number | null;
  maxLot: number;
  maxLotNight: number | null;
  serverOffsetHours: number;
  centAccount: boolean;
}

/** Broker trading-session state. */
export interface BrokerSessionState {
  state: 'OPEN' | 'ROLLOVER' | 'DAILY_BREAK' | 'CLOSED';
  summer: boolean;
  serverOffsetHours: number;
  noteEn: string;
  noteBn: string;
}

/** User-configurable broker settings (persisted in localStorage). */
export interface BrokerSettings {
  broker: BrokerMode;
  exnessAccount: ExnessAccount;
  suffix: string;
  serverOffset: 'auto' | number;
  goldContract: number;
  maxLot: number;
}

export const DEFAULT_BROKER_SETTINGS: BrokerSettings = { broker: 'exness', exnessAccount: 'standard', suffix: '', serverOffset: 'auto', goldContract: 100, maxLot: 100 };

export interface AiVote {
  provider: string;
  model: string;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  reasonEn: string;
  reasonBn: string;
}

export interface AiPanel {
  votes: AiVote[];
  consensus: 'AGREE' | 'VETO' | 'MIXED' | 'NONE';
  applied: boolean;
  noteEn: string;
  noteBn: string;
}

export interface QualityInfo {
  demoBlocked: boolean;
  cost: { spreadPrice: number; costR: number | null; rrAfterCost: number | null };
  edge: { trades: number; expectancyR: number; gate: 'PASS' | 'CAUTION' | 'BLOCK' | 'INSUFFICIENT' } | null;
  blocked: boolean;
  reasonsEn: string[];
  reasonsBn: string[];
}

/** User-configurable discipline settings (§4 limits, §8 gold, timezone). */
export interface SpecSettings {
  riskPct: number;
  maxTradesPerDay: number;
  maxTradesPerWeek: number;
  goldModuleEnabled: boolean;
  strategyTz: 'broker' | 'utc';
}
export const DEFAULT_SPEC_SETTINGS: SpecSettings = { riskPct: 1, maxTradesPerDay: 3, maxTradesPerWeek: 10, goldModuleEnabled: false, strategyTz: 'broker' };

export type SourceVerdict = 'OK' | 'MISMATCH' | 'INCOMPLETE' | 'YAHOO_TF_BLOCK';
export interface SourceStatus {
  sources: { name: string; priority: number; fetchedAt: number; lastCandleAt: number; bars: number }[];
  chosen: string | null;
  mismatch: boolean;
  mismatchDetail: string | null;
  yahooOnlyLowTf: boolean;
  incomplete: boolean;
  incompleteDetail: string | null;
  verdict: SourceVerdict;
  messagesBn: string[];
  messagesEn: string[];
}
export interface StrategyMatch {
  id: string; nameEn: string; nameBn: string;
  direction: 'BUY' | 'SELL' | 'NEUTRAL';
  status: 'MATCH' | 'PARTIAL' | 'NO';
  matched: string[]; unmatched: string[];
}
export interface GoldModuleInfo {
  enabled: boolean; active: boolean; bias4h: string | null;
  sessionHigh: number | null; sessionLow: number | null;
  entryWindowBn: string; executionBn: string; stopRuleBn: string; targetBn: string;
  skipReasonBn: string | null; unverifiedClaimBn: string;
}
export interface SpecRisk {
  riskPct: number; expectancyFormula: string; expectancyR: number | null;
  positionSizingBn: string;
  drawdownRecovery: { lossPct: number; recoverPct: number }[];
  maxTradesPerDay: number; maxTradesPerWeek: number;
  tradesToday: number; tradesThisWeek: number; lossStreak: number;
  correlatedGroup: string | null; warningsBn: string[];
}
export interface SpecSession {
  nameBn: string; utcNoteBn: string; liquidity: string; overlap: boolean; newsAvoidBn: string | null;
}
export interface SpecReport {
  source: SourceStatus;
  marketBias: { timeframe: string; trend: string; regime: string; htfTrend: string | null; summaryBn: string };
  strategies: StrategyMatch[];
  tradePlan: {
    signal: 'BUY' | 'SELL' | 'NEUTRAL';
    entryLow: number | null; entryHigh: number | null; stopLoss: number | null;
    takeProfit1: number | null; takeProfit2: number | null;
    riskReward: number | null; rrAfterCost: number | null;
  } | null;
  risk: SpecRisk;
  session: SpecSession;
  gold: GoldModuleInfo | null;
  verdict: 'TRADE' | 'NO_TRADE';
  verdictBn: string;
  disclaimer: string;
}

export interface FullAnalysis {
  id: string;
  at: number;
  asset: AnalysisAssetMeta;
  timeframe: string;
  dataSource: 'live' | 'simulated';
  dataNote?: string;
  engine: 'gemini' | 'rules' | 'ai';
  aiPanel?: AiPanel;
  liquidityObservation?: { status: 'NONE' | 'AMBIGUOUS' | 'HIGH_REJECTION' | 'LOW_REJECTION' | 'UNCONFIRMED_HIGH' | 'UNCONFIRMED_LOW'; candleAt: number; lookback: number; priorHigh: number; priorLow: number; bodyRatio: number | null } | null;
  quality?: QualityInfo;
  source?: SourceStatus;
  spec?: SpecReport;
  snapshot: IndicatorSnapshot;
  suggestion: TradeSuggestion;
  candles: Candle[];
  series: AnalysisSeries;
  mtf: MtfCell[];
  nextCandleAt: number;
  fundamental: FundamentalInfo;
  sentiment: SentimentInfo;
  broker?: { info: BrokerInfo; session: BrokerSessionState };
}

export interface BacktestSide { trades: number; wins: number; sumR: number; }
export interface BacktestResult {
  methodVersion?: number;
  unfilled?: number;
  expired?: number;
  gapSkipped?: number;
  estimatedCostR?: number;
  assetId: string;
  timeframe: string;
  bars: number;
  from: number;
  to: number;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  expectancyR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
  bySide: { BUY: BacktestSide; SELL: BacktestSide };
  dataSource: 'live' | 'simulated';
  noteEn: string;
  noteBn: string;
}

export interface OpportunityItem {
  asset: AnalysisAssetMeta;
  timeframe: string;
  signal: 'BUY' | 'SELL';
  confidence: 'low' | 'medium' | 'high';
  chance: number;
  score: number;
  price: number;
  changePct: number;
  riskReward: number | null;
  rrAfterCost: number | null;
  edge: { trades: number; expectancyR: number; gate: string } | null;
  entryLow: number | null; entryHigh: number | null; stopLoss: number | null;
  takeProfit1: number | null; takeProfit2: number | null;
  reasonBn: string; reasonEn: string;
  dataSource: 'live' | 'simulated';
}

export interface ScanItem {
  asset: AnalysisAssetMeta;
  at: number;
  cached: boolean;
  price: number;
  changePct: number;
  trend: 'UP' | 'DOWN' | 'MIXED';
  rsi: number | null;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  score: number;
  riskReward: number | null;
  reasonBn: string;
  reasonEn: string;
  dataSource: 'live' | 'simulated';
  engine: 'gemini' | 'rules' | 'ai';
}

export type SignalOutcome = 'PENDING' | 'TP1' | 'TP2' | 'SL' | 'EXPIRED';

export interface HistoryEntry {
  id: string;
  at: number;
  assetId: string;
  symbol: string;
  timeframe: string;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  engine: string;
  dataSource: string;
  price: number;
  score?: number;
  riskReward: number | null;
  reasonBn: string;
  reasonEn: string;
  stopLoss?: number | null;
  takeProfit1?: number | null;
  takeProfit2?: number | null;
  rr1?: number | null;
  rr2?: number | null;
  regime?: MarketRegime;
  outcome?: SignalOutcome;
  outcomeAt?: number;
  /** 'manual' = one-click user feedback (human-verified real result). */
  outcomeSource?: 'manual';
  /** Auto-tracked outcome preserved while manual feedback overrides it. */
  autoOutcome?: SignalOutcome;
  autoOutcomeAt?: number;
}

export interface ConfidenceTierStat {
  tier: 'high' | 'medium' | 'low';
  decided: number;
  wins: number;
  winRate: number | null;
}

export interface AssetStat {
  symbol: string;
  decided: number;
  wins: number;
  winRate: number | null;
}

export interface PerformanceStats {
  totalSignals: number;
  wins: number;
  losses: number;
  pending: number;
  expired: number;
  winRate: number | null;
  expectancyR: number | null;
  profitFactor: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  streak: { type: 'WIN' | 'LOSS'; count: number } | null;
  equityCurve: number[];
  byConfidence: ConfidenceTierStat[];
  byAsset?: AssetStat[];
  note: string;
}

/** One tracked category in the self-learning store (factor / pair / regime / session). */
export interface LearningRow {
  key: string;
  wins: number;
  losses: number;
  n: number;
  winRate: number | null;
  /** Learned weight multiplier (factors only; 1 = unchanged). */
  mult?: number;
}

/** What the engine has learned from resolved signals (TP/SL outcomes). */
export interface LearningSummary {
  samples: number;
  updatedAt: number;
  factors: LearningRow[];
  assets: LearningRow[];
  regimes: LearningRow[];
  sessions: LearningRow[];
  note: string;
  noteBn: string;
}

export const ANALYSIS_TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'] as const;
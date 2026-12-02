import type { Candle } from '../../types/trading';

export interface AnalysisAssetMeta {
  id: string;
  symbol: string;
  name: string;
  nameBn: string;
  category: 'crypto' | 'forex';
  precision: number;
}

export interface TradeSuggestion {
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
  confidence: 'low' | 'medium' | 'high';
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  riskReward: number | null;
  reasonEn: string;
  reasonBn: string;
}

export interface KeyLevel {
  price: number;
  type: 'SUPPORT' | 'RESISTANCE';
  strength: number;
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
}

export interface FullAnalysis {
  id: string;
  at: number;
  asset: AnalysisAssetMeta;
  timeframe: string;
  dataSource: 'live' | 'simulated';
  dataNote?: string;
  engine: 'gemini' | 'rules';
  snapshot: IndicatorSnapshot;
  suggestion: TradeSuggestion;
  candles: Candle[];
  series: AnalysisSeries;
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
  riskReward: number | null;
  reasonBn: string;
  reasonEn: string;
  dataSource: 'live' | 'simulated';
  engine: 'gemini' | 'rules';
}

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
  riskReward: number | null;
  reasonBn: string;
  reasonEn: string;
}

export const ANALYSIS_TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'] as const;

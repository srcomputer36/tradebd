import { Candle } from '../types/trading';

/**
 * Calculate Exponential Moving Average (EMA)
 */
export function calculateEMA(candles: Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period) return result;

  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  result[period - 1] = ema;

  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    result[i] = ema;
  }

  return result;
}

/**
 * Calculate Relative Strength Index (RSI) with 14-period standard
 */
export function calculateRSI(candles: Candle[], period: number = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return result;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = candles[i].close - candles[i - 1].close;
    if (change >= 0) gains += change;
    else losses += Math.abs(change);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  result[period] = 100 - 100 / (1 + rs);

  for (let i = period + 1; i < candles.length; i++) {
    const change = candles[i].close - candles[i - 1].close;
    const currentGain = change >= 0 ? change : 0;
    const currentLoss = change < 0 ? Math.abs(change) : 0;

    avgGain = (avgGain * (period - 1) + currentGain) / period;
    avgLoss = (avgLoss * (period - 1) + currentLoss) / period;

    if (avgLoss === 0) {
      result[i] = 100;
    } else {
      const currentRS = avgGain / avgLoss;
      result[i] = 100 - 100 / (1 + currentRS);
    }
  }

  return result;
}

/**
 * Calculate Bollinger Bands (period 20, multiplier 2)
 */
export interface BollingerBandsResult {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
}

export function calculateBollingerBands(
  candles: Candle[],
  period: number = 20,
  stdDevMultiplier: number = 2
): BollingerBandsResult {
  const upper: (number | null)[] = new Array(candles.length).fill(null);
  const middle: (number | null)[] = new Array(candles.length).fill(null);
  const lower: (number | null)[] = new Array(candles.length).fill(null);

  if (candles.length < period) {
    return { upper, middle, lower };
  }

  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sum += candles[j].close;
    }
    const sma = sum / period;
    middle[i] = sma;

    let varianceSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      varianceSum += Math.pow(candles[j].close - sma, 2);
    }
    const stdDev = Math.sqrt(varianceSum / period);

    upper[i] = sma + stdDevMultiplier * stdDev;
    lower[i] = sma - stdDevMultiplier * stdDev;
  }

  return { upper, middle, lower };
}

/**
 * Calculate MACD (12, 26, 9) — line, signal and histogram
 */
export interface MacdResult {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
}

export function calculateMACD(
  candles: Candle[],
  fastPeriod: number = 12,
  slowPeriod: number = 26,
  signalPeriod: number = 9
): MacdResult {
  const len = candles.length;
  const macd: (number | null)[] = new Array(len).fill(null);
  const signal: (number | null)[] = new Array(len).fill(null);
  const histogram: (number | null)[] = new Array(len).fill(null);
  if (len < slowPeriod + signalPeriod) return { macd, signal, histogram };

  const emaFast = calculateEMA(candles, fastPeriod);
  const emaSlow = calculateEMA(candles, slowPeriod);

  for (let i = 0; i < len; i++) {
    if (emaFast[i] !== null && emaSlow[i] !== null) {
      macd[i] = (emaFast[i] as number) - (emaSlow[i] as number);
    }
  }

  // Signal line = EMA of the MACD line (seeded with SMA of first signalPeriod values)
  const firstMacdIdx = macd.findIndex((v) => v !== null);
  if (firstMacdIdx === -1 || firstMacdIdx + signalPeriod > len) {
    return { macd, signal, histogram };
  }
  const k = 2 / (signalPeriod + 1);
  let seed = 0;
  for (let i = firstMacdIdx; i < firstMacdIdx + signalPeriod; i++) {
    seed += macd[i] as number;
  }
  let sig = seed / signalPeriod;
  const sigIdx = firstMacdIdx + signalPeriod - 1;
  signal[sigIdx] = sig;
  histogram[sigIdx] = (macd[sigIdx] as number) - sig;
  for (let i = sigIdx + 1; i < len; i++) {
    const m = macd[i] as number;
    sig = m * k + sig * (1 - k);
    signal[i] = sig;
    histogram[i] = m - sig;
  }

  return { macd, signal, histogram };
}

/**
 * Calculate Average True Range (ATR) with Wilder smoothing
 */
export function calculateATR(candles: Candle[], period: number = 14): (number | null)[] {
  const len = candles.length;
  const result: (number | null)[] = new Array(len).fill(null);
  if (len <= period) return result;

  const trueRanges: number[] = new Array(len).fill(0);
  trueRanges[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < len; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    trueRanges[i] = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trueRanges[i];
  let atr = sum / period;
  result[period] = atr;

  for (let i = period + 1; i < len; i++) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
    result[i] = atr;
  }

  return result;
}

/**
 * Calculate ADX (Average Directional Index) with +DI / -DI, Wilder smoothing.
 * ADX measures trend STRENGTH (not direction): < 20 choppy, 20–25 building,
 * 25–50 strong, > 50 very strong. +DI > -DI = buyers in control, vice versa.
 */
export interface AdxResult {
  adx: (number | null)[];
  plusDI: (number | null)[];
  minusDI: (number | null)[];
}

export function calculateADX(candles: Candle[], period: number = 14): AdxResult {
  const len = candles.length;
  const adx: (number | null)[] = new Array(len).fill(null);
  const plusDI: (number | null)[] = new Array(len).fill(null);
  const minusDI: (number | null)[] = new Array(len).fill(null);
  if (len < period * 2 + 1) return { adx, plusDI, minusDI };

  const tr: number[] = new Array(len).fill(0);
  const plusDM: number[] = new Array(len).fill(0);
  const minusDM: number[] = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }

  // Initial Wilder sums over the first `period` bars (indices 1..period)
  let trS = 0;
  let pdmS = 0;
  let mdmS = 0;
  for (let i = 1; i <= period; i++) {
    trS += tr[i];
    pdmS += plusDM[i];
    mdmS += minusDM[i];
  }

  const dx: (number | null)[] = new Array(len).fill(null);
  const computeDI = (i: number) => {
    if (trS <= 0) return;
    const pdi = (100 * pdmS) / trS;
    const mdi = (100 * mdmS) / trS;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    const sum = pdi + mdi;
    dx[i] = sum > 0 ? (100 * Math.abs(pdi - mdi)) / sum : 0;
  };
  computeDI(period);

  for (let i = period + 1; i < len; i++) {
    trS = trS - trS / period + tr[i];
    pdmS = pdmS - pdmS / period + plusDM[i];
    mdmS = mdmS - mdmS / period + minusDM[i];
    computeDI(i);
  }

  // ADX = Wilder average of DX over `period` values
  const firstDx = period;
  const seedEnd = firstDx + period - 1;
  if (seedEnd >= len) return { adx, plusDI, minusDI };
  let seed = 0;
  let count = 0;
  for (let i = firstDx; i <= seedEnd; i++) {
    if (dx[i] !== null) {
      seed += dx[i] as number;
      count++;
    }
  }
  if (count === 0) return { adx, plusDI, minusDI };
  let adxVal = seed / count;
  adx[seedEnd] = adxVal;
  for (let i = seedEnd + 1; i < len; i++) {
    if (dx[i] === null) continue;
    adxVal = (adxVal * (period - 1) + (dx[i] as number)) / period;
    adx[i] = adxVal;
  }

  return { adx, plusDI, minusDI };
}

/**
 * Identify Key Support & Resistance Price Levels from local pivots
 */
export interface KeyLevel {
  price: number;
  type: 'SUPPORT' | 'RESISTANCE';
  strength: number; // 1 to 5
}

export function detectKeyLevels(candles: Candle[], tolerancePercent: number = 0.008): KeyLevel[] {
  if (candles.length < 15) return [];

  const pivotHighs: number[] = [];
  const pivotLows: number[] = [];

  // Window of 4 candles on each side
  const window = 4;
  for (let i = window; i < candles.length - window; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - window; j <= i + window; j++) {
      if (j === i) continue;
      if (candles[j].high > candles[i].high) isHigh = false;
      if (candles[j].low < candles[i].low) isLow = false;
    }
    if (isHigh) pivotHighs.push(candles[i].high);
    if (isLow) pivotLows.push(candles[i].low);
  }

  const clusters: { sum: number; count: number; type: 'SUPPORT' | 'RESISTANCE' }[] = [];

  const clusterPoints = (points: number[], type: 'SUPPORT' | 'RESISTANCE') => {
    for (const p of points) {
      let matched = false;
      for (const c of clusters) {
        if (c.type !== type) continue;
        const avg = c.sum / c.count;
        if (Math.abs(p - avg) / avg < tolerancePercent) {
          c.sum += p;
          c.count += 1;
          matched = true;
          break;
        }
      }
      if (!matched) {
        clusters.push({ sum: p, count: 1, type });
      }
    }
  };

  clusterPoints(pivotHighs, 'RESISTANCE');
  clusterPoints(pivotLows, 'SUPPORT');

  // Filter significant levels (or fallback to top pivots if few clusters)
  const strongClusters = clusters.filter((c) => c.count >= 2);
  const sourceClusters = strongClusters.length >= 2 ? strongClusters : clusters;

  const supports = sourceClusters
    .filter((c) => c.type === 'SUPPORT')
    .slice(-2)
    .map((c) => ({
      price: c.sum / c.count,
      type: c.type,
      strength: Math.min(5, c.count),
    }));

  const resistances = sourceClusters
    .filter((c) => c.type === 'RESISTANCE')
    .slice(-2)
    .map((c) => ({
      price: c.sum / c.count,
      type: c.type,
      strength: Math.min(5, c.count),
    }));

  return [...supports, ...resistances];
}

/**
 * Stochastic Oscillator (slow, %K period 14, smoothing 3, %D 3).
 * rawK = 100*(close - lowestLow)/(highestHigh - lowestLow) over `period`.
 * slowK = SMA(rawK, smoothK); slowD = SMA(slowK, smoothD).
 */
export interface StochasticResult {
  k: (number | null)[];
  d: (number | null)[];
}

export function calculateStochastic(
  candles: Candle[],
  period: number = 14,
  smoothK: number = 3,
  smoothD: number = 3
): StochasticResult {
  const n = candles.length;
  const rawK: (number | null)[] = new Array(n).fill(null);
  const k: (number | null)[] = new Array(n).fill(null);
  const d: (number | null)[] = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const range = hh - ll;
    rawK[i] = range > 0 ? (100 * (candles[i].close - ll)) / range : 50;
  }
  const sma = (src: (number | null)[], win: number, out: (number | null)[]) => {
    for (let i = 0; i < n; i++) {
      if (i < win - 1) continue;
      let sum = 0, ok = true;
      for (let j = i - win + 1; j <= i; j++) {
        if (src[j] === null) { ok = false; break; }
        sum += src[j] as number;
      }
      if (ok) out[i] = sum / win;
    }
  };
  sma(rawK, smoothK, k);
  sma(k, smoothD, d);
  return { k, d };
}

/**
 * RSI divergence over recent confirmed pivots. Bullish: price makes a lower
 * low while RSI makes a higher low. Bearish: price higher high, RSI lower high.
 */
export interface DivergenceInfo {
  type: 'BULLISH' | 'BEARISH';
  priceA: number;
  priceB: number;
  rsiA: number;
  rsiB: number;
}

export function detectRsiDivergence(candles: Candle[], rsi: (number | null)[]): DivergenceInfo | null {
  const n = candles.length;
  if (n < 30) return null;
  const start = Math.max(2, n - 40);
  const end = n - 3;
  const lows: number[] = [];
  const highs: number[] = [];
  for (let i = start; i <= end; i++) {
    if (rsi[i] === null) continue;
    const c = candles[i];
    if (c.low < candles[i - 1].low && c.low < candles[i + 1].low && c.low <= candles[i - 2].low && c.low <= candles[i + 2].low) lows.push(i);
    if (c.high > candles[i - 1].high && c.high > candles[i + 1].high && c.high >= candles[i - 2].high && c.high >= candles[i + 2].high) highs.push(i);
  }
  if (lows.length >= 2) {
    const a = lows[lows.length - 2], b = lows[lows.length - 1];
    const ra = rsi[a] as number, rb = rsi[b] as number;
    if (candles[b].low < candles[a].low && rb > ra + 2 && ra < 45) {
      return { type: 'BULLISH', priceA: candles[a].low, priceB: candles[b].low, rsiA: ra, rsiB: rb };
    }
  }
  if (highs.length >= 2) {
    const a = highs[highs.length - 2], b = highs[highs.length - 1];
    const ra = rsi[a] as number, rb = rsi[b] as number;
    if (candles[b].high > candles[a].high && rb < ra - 2 && ra > 55) {
      return { type: 'BEARISH', priceA: candles[a].high, priceB: candles[b].high, rsiA: ra, rsiB: rb };
    }
  }
  return null;
}

/**
 * Donchian channel (prior `period` candles, excluding the current one) and
 * whether the latest close broke out of it.
 */
export interface DonchianInfo {
  upper: number;
  lower: number;
  breakout: 'UP' | 'DOWN' | null;
}

export function calculateDonchian(candles: Candle[], period: number = 20): DonchianInfo | null {
  const n = candles.length;
  if (n < period + 1) return null;
  let upper = -Infinity, lower = Infinity;
  for (let j = n - period - 1; j <= n - 2; j++) {
    if (candles[j].high > upper) upper = candles[j].high;
    if (candles[j].low < lower) lower = candles[j].low;
  }
  const close = candles[n - 1].close;
  const breakout = close > upper ? 'UP' : close < lower ? 'DOWN' : null;
  return { upper, lower, breakout };
}

/** Classic floor-trader pivot points from the previous completed candle. */
export interface PivotPoints {
  p: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export function calculatePivots(candles: Candle[], precision: number): PivotPoints | null {
  const n = candles.length;
  if (n < 2) return null;
  const prev = candles[n - 2];
  const round = (v: number) => {
    const f = Math.pow(10, precision);
    return Math.round(v * f) / f;
  };
  const p = (prev.high + prev.low + prev.close) / 3;
  return {
    p: round(p),
    r1: round(2 * p - prev.low),
    s1: round(2 * p - prev.high),
    r2: round(p + (prev.high - prev.low)),
    s2: round(p - (prev.high - prev.low)),
    r3: round(prev.high + 2 * (p - prev.low)),
    s3: round(prev.low - 2 * (prev.high - p)),
  };
}

/**
 * Supertrend (ATR period 10, multiplier 3) — a robust trend-following filter.
 * Returns the latest Supertrend line value and its direction. UP = bullish
 * (price above the line), DOWN = bearish. Canonical band-ratchet algorithm.
 */
export interface SupertrendInfo {
  value: number;
  direction: 'UP' | 'DOWN';
}

export function calculateSupertrend(candles: Candle[], period: number = 10, mult: number = 3): SupertrendInfo | null {
  const n = candles.length;
  if (n < period + 2) return null;
  const atr = calculateATR(candles, period);
  let prevFU: number | null = null;
  let prevFL: number | null = null;
  let prevSt: number | null = null;
  let st = 0;
  let dir: 'UP' | 'DOWN' = 'UP';
  let started = false;
  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const bu = hl2 + mult * a;
    const bl = hl2 - mult * a;
    const prevClose = candles[i - 1].close;
    const fu: number = prevFU === null || bu < prevFU || prevClose > prevFU ? bu : prevFU;
    const fl: number = prevFL === null || bl > prevFL || prevClose < prevFL ? bl : prevFL;
    if (prevSt === null) st = candles[i].close > fu ? fl : fu;
    else if (prevSt === prevFU) st = candles[i].close > fu ? fl : fu;
    else st = candles[i].close < fl ? fu : fl;
    dir = st === fl ? 'UP' : 'DOWN';
    prevFU = fu;
    prevFL = fl;
    prevSt = st;
    started = true;
  }
  return started ? { value: st, direction: dir } : null;
}

/**
 * Rolling VWAP over the last `period` candles (typical price × volume). When a
 * feed reports no volume (some forex sources), falls back to the typical-price
 * average so the benchmark stays meaningful.
 */
export function calculateVWAP(candles: Candle[], period: number = 50): number | null {
  const n = candles.length;
  if (n < 2) return null;
  const start = Math.max(0, n - period);
  let pv = 0, vol = 0, tpSum = 0, cnt = 0;
  for (let i = start; i < n; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const v = candles[i].volume || 0;
    pv += tp * v;
    vol += v;
    tpSum += tp;
    cnt++;
  }
  if (vol > 0) return pv / vol;
  return cnt > 0 ? tpSum / cnt : null;
}

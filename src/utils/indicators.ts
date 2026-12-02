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

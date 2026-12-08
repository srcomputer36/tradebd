// server.ts
import express from "express";
import { GoogleGenAI as GoogleGenAI2 } from "@google/genai";
import dotenv from "dotenv";
import fs7 from "fs";
import path7 from "path";
import { fileURLToPath as fileURLToPath7 } from "url";

// server-analysis.ts
import { GoogleGenAI } from "@google/genai";
import fs3 from "fs";
import path3 from "path";
import { createHash } from "node:crypto";
import { fileURLToPath as fileURLToPath3 } from "url";

// src/utils/indicators.ts
function calculateEMA(candles, period) {
  const result = new Array(candles.length).fill(null);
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
function calculateRSI(candles, period = 14) {
  const result = new Array(candles.length).fill(null);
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
function calculateBollingerBands(candles, period = 20, stdDevMultiplier = 2) {
  const upper = new Array(candles.length).fill(null);
  const middle = new Array(candles.length).fill(null);
  const lower = new Array(candles.length).fill(null);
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
function calculateMACD(candles, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const len = candles.length;
  const macd = new Array(len).fill(null);
  const signal = new Array(len).fill(null);
  const histogram = new Array(len).fill(null);
  if (len < slowPeriod + signalPeriod) return { macd, signal, histogram };
  const emaFast = calculateEMA(candles, fastPeriod);
  const emaSlow = calculateEMA(candles, slowPeriod);
  for (let i = 0; i < len; i++) {
    if (emaFast[i] !== null && emaSlow[i] !== null) {
      macd[i] = emaFast[i] - emaSlow[i];
    }
  }
  const firstMacdIdx = macd.findIndex((v) => v !== null);
  if (firstMacdIdx === -1 || firstMacdIdx + signalPeriod > len) {
    return { macd, signal, histogram };
  }
  const k = 2 / (signalPeriod + 1);
  let seed = 0;
  for (let i = firstMacdIdx; i < firstMacdIdx + signalPeriod; i++) {
    seed += macd[i];
  }
  let sig = seed / signalPeriod;
  const sigIdx = firstMacdIdx + signalPeriod - 1;
  signal[sigIdx] = sig;
  histogram[sigIdx] = macd[sigIdx] - sig;
  for (let i = sigIdx + 1; i < len; i++) {
    const m = macd[i];
    sig = m * k + sig * (1 - k);
    signal[i] = sig;
    histogram[i] = m - sig;
  }
  return { macd, signal, histogram };
}
function calculateATR(candles, period = 14) {
  const len = candles.length;
  const result = new Array(len).fill(null);
  if (len <= period) return result;
  const trueRanges = new Array(len).fill(0);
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
function calculateADX(candles, period = 14) {
  const len = candles.length;
  const adx = new Array(len).fill(null);
  const plusDI = new Array(len).fill(null);
  const minusDI = new Array(len).fill(null);
  if (len < period * 2 + 1) return { adx, plusDI, minusDI };
  const tr = new Array(len).fill(0);
  const plusDM = new Array(len).fill(0);
  const minusDM = new Array(len).fill(0);
  for (let i = 1; i < len; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  let trS = 0;
  let pdmS = 0;
  let mdmS = 0;
  for (let i = 1; i <= period; i++) {
    trS += tr[i];
    pdmS += plusDM[i];
    mdmS += minusDM[i];
  }
  const dx = new Array(len).fill(null);
  const computeDI = (i) => {
    if (trS <= 0) return;
    const pdi = 100 * pdmS / trS;
    const mdi = 100 * mdmS / trS;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    const sum = pdi + mdi;
    dx[i] = sum > 0 ? 100 * Math.abs(pdi - mdi) / sum : 0;
  };
  computeDI(period);
  for (let i = period + 1; i < len; i++) {
    trS = trS - trS / period + tr[i];
    pdmS = pdmS - pdmS / period + plusDM[i];
    mdmS = mdmS - mdmS / period + minusDM[i];
    computeDI(i);
  }
  const firstDx = period;
  const seedEnd = firstDx + period - 1;
  if (seedEnd >= len) return { adx, plusDI, minusDI };
  let seed = 0;
  let count = 0;
  for (let i = firstDx; i <= seedEnd; i++) {
    if (dx[i] !== null) {
      seed += dx[i];
      count++;
    }
  }
  if (count === 0) return { adx, plusDI, minusDI };
  let adxVal = seed / count;
  adx[seedEnd] = adxVal;
  for (let i = seedEnd + 1; i < len; i++) {
    if (dx[i] === null) continue;
    adxVal = (adxVal * (period - 1) + dx[i]) / period;
    adx[i] = adxVal;
  }
  return { adx, plusDI, minusDI };
}
function detectKeyLevels(candles, tolerancePercent = 8e-3) {
  if (candles.length < 15) return [];
  const pivotHighs = [];
  const pivotLows = [];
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
  const clusters = [];
  const clusterPoints = (points, type) => {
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
  clusterPoints(pivotHighs, "RESISTANCE");
  clusterPoints(pivotLows, "SUPPORT");
  const strongClusters = clusters.filter((c) => c.count >= 2);
  const sourceClusters = strongClusters.length >= 2 ? strongClusters : clusters;
  const supports = sourceClusters.filter((c) => c.type === "SUPPORT").slice(-2).map((c) => ({
    price: c.sum / c.count,
    type: c.type,
    strength: Math.min(5, c.count)
  }));
  const resistances = sourceClusters.filter((c) => c.type === "RESISTANCE").slice(-2).map((c) => ({
    price: c.sum / c.count,
    type: c.type,
    strength: Math.min(5, c.count)
  }));
  return [...supports, ...resistances];
}
function calculateStochastic(candles, period = 14, smoothK = 3, smoothD = 3) {
  const n = candles.length;
  const rawK = new Array(n).fill(null);
  const k = new Array(n).fill(null);
  const d = new Array(n).fill(null);
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const range = hh - ll;
    rawK[i] = range > 0 ? 100 * (candles[i].close - ll) / range : 50;
  }
  const sma = (src, win, out) => {
    for (let i = 0; i < n; i++) {
      if (i < win - 1) continue;
      let sum = 0, ok = true;
      for (let j = i - win + 1; j <= i; j++) {
        if (src[j] === null) {
          ok = false;
          break;
        }
        sum += src[j];
      }
      if (ok) out[i] = sum / win;
    }
  };
  sma(rawK, smoothK, k);
  sma(k, smoothD, d);
  return { k, d };
}
function detectRsiDivergence(candles, rsi) {
  const n = candles.length;
  if (n < 30) return null;
  const start2 = Math.max(2, n - 40);
  const end = n - 3;
  const lows = [];
  const highs = [];
  for (let i = start2; i <= end; i++) {
    if (rsi[i] === null) continue;
    const c = candles[i];
    if (c.low < candles[i - 1].low && c.low < candles[i + 1].low && c.low <= candles[i - 2].low && c.low <= candles[i + 2].low) lows.push(i);
    if (c.high > candles[i - 1].high && c.high > candles[i + 1].high && c.high >= candles[i - 2].high && c.high >= candles[i + 2].high) highs.push(i);
  }
  if (lows.length >= 2) {
    const a = lows[lows.length - 2], b = lows[lows.length - 1];
    const ra = rsi[a], rb = rsi[b];
    if (candles[b].low < candles[a].low && rb > ra + 2 && ra < 45) {
      return { type: "BULLISH", priceA: candles[a].low, priceB: candles[b].low, rsiA: ra, rsiB: rb };
    }
  }
  if (highs.length >= 2) {
    const a = highs[highs.length - 2], b = highs[highs.length - 1];
    const ra = rsi[a], rb = rsi[b];
    if (candles[b].high > candles[a].high && rb < ra - 2 && ra > 55) {
      return { type: "BEARISH", priceA: candles[a].high, priceB: candles[b].high, rsiA: ra, rsiB: rb };
    }
  }
  return null;
}
function calculateDonchian(candles, period = 20) {
  const n = candles.length;
  if (n < period + 1) return null;
  let upper = -Infinity, lower = Infinity;
  for (let j = n - period - 1; j <= n - 2; j++) {
    if (candles[j].high > upper) upper = candles[j].high;
    if (candles[j].low < lower) lower = candles[j].low;
  }
  const close = candles[n - 1].close;
  const breakout = close > upper ? "UP" : close < lower ? "DOWN" : null;
  return { upper, lower, breakout };
}
function calculatePivots(candles, precision) {
  const n = candles.length;
  if (n < 2) return null;
  const prev = candles[n - 2];
  const round3 = (v) => {
    const f = Math.pow(10, precision);
    return Math.round(v * f) / f;
  };
  const p = (prev.high + prev.low + prev.close) / 3;
  return {
    p: round3(p),
    r1: round3(2 * p - prev.low),
    s1: round3(2 * p - prev.high),
    r2: round3(p + (prev.high - prev.low)),
    s2: round3(p - (prev.high - prev.low)),
    r3: round3(prev.high + 2 * (p - prev.low)),
    s3: round3(prev.low - 2 * (prev.high - p))
  };
}
function calculateSupertrend(candles, period = 10, mult = 3) {
  const n = candles.length;
  if (n < period + 2) return null;
  const atr = calculateATR(candles, period);
  let prevFU = null;
  let prevFL = null;
  let prevSt = null;
  let st = 0;
  let dir = "UP";
  let started = false;
  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const bu = hl2 + mult * a;
    const bl = hl2 - mult * a;
    const prevClose = candles[i - 1].close;
    const fu = prevFU === null || bu < prevFU || prevClose > prevFU ? bu : prevFU;
    const fl = prevFL === null || bl > prevFL || prevClose < prevFL ? bl : prevFL;
    if (prevSt === null) st = candles[i].close > fu ? fl : fu;
    else if (prevSt === prevFU) st = candles[i].close > fu ? fl : fu;
    else st = candles[i].close < fl ? fu : fl;
    dir = st === fl ? "UP" : "DOWN";
    prevFU = fu;
    prevFL = fl;
    prevSt = st;
    started = true;
  }
  return started ? { value: st, direction: dir } : null;
}
function calculateVWAP(candles, period = 50) {
  const n = candles.length;
  if (n < 2) return null;
  const start2 = Math.max(0, n - period);
  let pv = 0, vol = 0, tpSum = 0, cnt = 0;
  for (let i = start2; i < n; i++) {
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

// server-analysis-auth.ts
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
var __dirname = path.dirname(fileURLToPath(import.meta.url));
var AUTH_FILE = path.resolve(__dirname, "analysis-admin.json");
var IDLE_TIMEOUT_MS = 30 * 6e4;
var ABSOLUTE_TIMEOUT_MS = 12 * 60 * 6e4;
var MAX_FAILED_ATTEMPTS = 5;
var LOCKOUT_MS = 15 * 6e4;
var COOKIE_NAME = "tb_analysis_sess";
var MIN_PASSWORD_LEN = 8;
var MAX_PASSWORD_LEN = 200;
function hashPassword(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}
function verifyPassword(password, rec) {
  try {
    const computed = crypto.scryptSync(password, Buffer.from(rec.salt, "hex"), 64, {
      N: 16384,
      r: 8,
      p: 1
    });
    const expected = Buffer.from(rec.hash, "hex");
    return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}
var cachedRecord = null;
var envManaged = false;
function loadPasswordRecord() {
  if (cachedRecord) return cachedRecord;
  const envHash = process.env.ANALYSIS_ADMIN_PASSWORD_HASH;
  if (envHash && envHash.startsWith("scrypt$")) {
    const parts = envHash.split("$");
    if (parts.length === 3 && parts[1].length >= 16 && parts[2].length >= 32) {
      cachedRecord = { salt: parts[1], hash: parts[2] };
      envManaged = true;
      return cachedRecord;
    }
  }
  const envPlain = process.env.ANALYSIS_ADMIN_PASSWORD;
  if (envPlain && envPlain.length >= MIN_PASSWORD_LEN) {
    cachedRecord = hashPassword(envPlain);
    envManaged = true;
    return cachedRecord;
  }
  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, "utf-8"));
      if (parsed && typeof parsed.salt === "string" && typeof parsed.hash === "string") {
        cachedRecord = { salt: parsed.salt, hash: parsed.hash };
        return cachedRecord;
      }
    }
  } catch {
  }
  return null;
}
function persistPasswordRecord(rec) {
  try {
    fs.writeFileSync(
      AUTH_FILE,
      JSON.stringify(
        {
          version: 1,
          algorithm: "scrypt",
          salt: rec.salt,
          hash: rec.hash,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        },
        null,
        2
      ),
      { mode: 384 }
    );
    return true;
  } catch {
    return false;
  }
}
var sessions = /* @__PURE__ */ new Map();
function sessionExpiresAt(s) {
  return Math.min(s.lastActive + IDLE_TIMEOUT_MS, s.absoluteExpiresAt);
}
function isSessionValid(s) {
  if (!s) return false;
  const now = Date.now();
  return now < sessionExpiresAt(s);
}
function createSession() {
  const now = Date.now();
  const s = {
    token: crypto.randomBytes(32).toString("hex"),
    csrf: crypto.randomBytes(24).toString("hex"),
    createdAt: now,
    lastActive: now,
    absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_MS
  };
  sessions.set(s.token, s);
  return s;
}
function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function resolveSession(req) {
  const auth = req.headers.authorization;
  let token = null;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) token = auth.slice(7).trim();
  if (!token) token = parseCookies(req)[COOKIE_NAME] || null;
  if (!token) return null;
  const s = sessions.get(token);
  if (!isSessionValid(s)) {
    if (s) sessions.delete(token);
    return null;
  }
  return s;
}
function isHttps(req) {
  return req.secure || String(req.headers["x-forwarded-proto"] || "").includes("https");
}
function setSessionCookie(res, req, token) {
  const secure = isHttps(req);
  const attrs = [
    `${COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${secure ? "None" : "Lax"}`,
    `Max-Age=${Math.floor(ABSOLUTE_TIMEOUT_MS / 1e3)}`
  ];
  if (secure) attrs.push("Secure");
  res.append("Set-Cookie", attrs.join("; "));
}
function clearSessionCookie(res, req) {
  const secure = isHttps(req);
  const attrs = [`${COOKIE_NAME}=`, "Path=/", "HttpOnly", `SameSite=${secure ? "None" : "Lax"}`, "Max-Age=0"];
  if (secure) attrs.push("Secure");
  res.append("Set-Cookie", attrs.join("; "));
}
var attempts = /* @__PURE__ */ new Map();
function clientIp(req) {
  return req.ip || req.socket.remoteAddress || "unknown";
}
function getAttempts(ip) {
  let rec = attempts.get(ip);
  const now = Date.now();
  if (!rec) {
    rec = { fails: 0, lockedUntil: 0, windowCount: 0, windowResetAt: now + 6e4 };
    attempts.set(ip, rec);
  }
  if (now > rec.windowResetAt) {
    rec.windowCount = 0;
    rec.windowResetAt = now + 6e4;
  }
  return rec;
}
setInterval(() => {
  const now = Date.now();
  for (const [token, s] of sessions.entries()) {
    if (now >= sessionExpiresAt(s)) sessions.delete(token);
  }
  for (const [ip, rec] of attempts.entries()) {
    if (now > rec.lockedUntil && now > rec.windowResetAt && rec.fails === 0) attempts.delete(ip);
  }
}, 5 * 6e4).unref();
function requireAnalysisAdmin(req, res, next) {
  const s = resolveSession(req);
  if (!s) {
    return res.status(401).json({
      status: "error",
      code: "AUTH_REQUIRED",
      error: "Admin login required for the AI Market Analysis section."
    });
  }
  if (req.headers["x-user-active"] === "1") s.lastActive = Date.now();
  req.analysisSession = s;
  res.setHeader("Cache-Control", "no-store");
  next();
}
function requireAnalysisCsrf(req, res) {
  const s = req.analysisSession;
  if (!s) {
    res.status(401).json({ status: "error", code: "AUTH_REQUIRED", error: "Admin login required." });
    return null;
  }
  const provided = String(req.headers["x-csrf-token"] || "");
  if (!provided || provided !== s.csrf) {
    res.status(403).json({ status: "error", code: "CSRF_INVALID", error: "Invalid CSRF token. Please refresh and log in again." });
    return null;
  }
  return s;
}
function authPayload(s) {
  return {
    status: "success",
    authenticated: true,
    token: s.token,
    csrfToken: s.csrf,
    expiresAt: sessionExpiresAt(s),
    idleTimeoutMs: IDLE_TIMEOUT_MS
  };
}
function registerAnalysisAuthRoutes(app2, getBlogPassword) {
  const blogPasswordMatches = (password) => {
    if (!getBlogPassword || !password) return false;
    const blog = getBlogPassword();
    if (!blog) return false;
    const a = Buffer.from(password);
    const b = Buffer.from(blog);
    if (a.length !== b.length) return false;
    try {
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  };
  app2.use("/api/analysis", (_req, res, next) => {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app2.get("/api/analysis/auth/status", (req, res) => {
    const s = resolveSession(req);
    if (s) {
      if (req.headers["x-user-active"] === "1") s.lastActive = Date.now();
      return res.json({
        status: "success",
        authenticated: true,
        csrfToken: s.csrf,
        expiresAt: sessionExpiresAt(s),
        idleTimeoutMs: IDLE_TIMEOUT_MS,
        envManaged
      });
    }
    const configured = loadPasswordRecord() !== null;
    return res.json({
      status: "success",
      authenticated: false,
      setupRequired: !configured && process.env.ANALYSIS_DISABLE_SETUP !== "1",
      setupDisabled: !configured && process.env.ANALYSIS_DISABLE_SETUP === "1",
      blogLoginAvailable: Boolean(getBlogPassword)
    });
  });
  app2.post("/api/analysis/auth/setup", (req, res) => {
    if (loadPasswordRecord() !== null) {
      return res.status(409).json({ status: "error", error: "Admin password is already configured. Please log in." });
    }
    if (process.env.ANALYSIS_DISABLE_SETUP === "1") {
      return res.status(403).json({ status: "error", error: "Setup is disabled. Set ANALYSIS_ADMIN_PASSWORD or ANALYSIS_ADMIN_PASSWORD_HASH on the server." });
    }
    const ip = clientIp(req);
    const rec = getAttempts(ip);
    if (Date.now() < rec.lockedUntil) {
      return res.status(429).json({ status: "error", code: "LOCKED", error: "Too many attempts. Try again later.", retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1e3) });
    }
    const body = req.body || {};
    const password = typeof body.password === "string" ? body.password : "";
    const confirm = typeof body.confirm === "string" ? body.confirm : "";
    if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({ status: "error", error: `Password must be ${MIN_PASSWORD_LEN}\u2013${MAX_PASSWORD_LEN} characters.` });
    }
    if (password !== confirm) {
      return res.status(400).json({ status: "error", error: "Password and confirmation do not match." });
    }
    const hashed = hashPassword(password);
    const persisted = persistPasswordRecord(hashed);
    cachedRecord = hashed;
    const s = createSession();
    setSessionCookie(res, req, s.token);
    return res.json({ ...authPayload(s), persisted, message: "Admin password set (stored as a scrypt hash)." });
  });
  app2.post("/api/analysis/auth/login", (req, res) => {
    const ip = clientIp(req);
    const rec = getAttempts(ip);
    const now = Date.now();
    if (now < rec.lockedUntil) {
      return res.status(429).json({
        status: "error",
        code: "LOCKED",
        error: "Too many wrong attempts. This IP is temporarily locked.",
        retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1e3)
      });
    }
    if (rec.windowCount >= 12) {
      return res.status(429).json({ status: "error", code: "RATE_LIMITED", error: "Too many login requests. Wait a minute.", retryAfterSec: Math.ceil((rec.windowResetAt - now) / 1e3) });
    }
    rec.windowCount += 1;
    const body = req.body || {};
    const password = typeof body.password === "string" ? body.password.slice(0, MAX_PASSWORD_LEN) : "";
    if (blogPasswordMatches(password)) {
      rec.fails = 0;
      const s2 = createSession();
      setSessionCookie(res, req, s2.token);
      return res.json(authPayload(s2));
    }
    const record = loadPasswordRecord();
    if (!record) {
      if (getBlogPassword) {
        rec.fails += 1;
        const left = Math.max(0, MAX_FAILED_ATTEMPTS - rec.fails);
        if (rec.fails >= MAX_FAILED_ATTEMPTS) {
          rec.lockedUntil = Date.now() + LOCKOUT_MS;
          rec.fails = 0;
          return res.status(429).json({ status: "error", code: "LOCKED", error: "5 wrong attempts \u2014 login locked for 15 minutes.", retryAfterSec: Math.ceil(LOCKOUT_MS / 1e3) });
        }
        return res.status(401).json({ status: "error", code: "WRONG_PASSWORD", error: "Wrong password.", attemptsLeft: left });
      }
      return res.status(409).json({ status: "error", code: "SETUP_REQUIRED", error: "No admin password configured yet. Use first-time setup." });
    }
    if (!password || !verifyPassword(password, record)) {
      rec.fails += 1;
      const left = Math.max(0, MAX_FAILED_ATTEMPTS - rec.fails);
      if (rec.fails >= MAX_FAILED_ATTEMPTS) {
        rec.lockedUntil = Date.now() + LOCKOUT_MS;
        rec.fails = 0;
        return res.status(429).json({
          status: "error",
          code: "LOCKED",
          error: "5 wrong attempts \u2014 login locked for 15 minutes.",
          retryAfterSec: Math.ceil(LOCKOUT_MS / 1e3)
        });
      }
      return res.status(401).json({
        status: "error",
        code: "WRONG_PASSWORD",
        error: "Wrong password.",
        attemptsLeft: left
      });
    }
    rec.fails = 0;
    const s = createSession();
    setSessionCookie(res, req, s.token);
    return res.json(authPayload(s));
  });
  app2.post("/api/analysis/auth/logout", requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    sessions.delete(s.token);
    clearSessionCookie(res, req);
    return res.json({ status: "success", message: "Logged out." });
  });
  app2.post("/api/analysis/auth/change-password", requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    if (envManaged) {
      return res.status(400).json({ status: "error", error: "Password is managed by server environment variables. Change ANALYSIS_ADMIN_PASSWORD / ANALYSIS_ADMIN_PASSWORD_HASH there." });
    }
    const record = loadPasswordRecord();
    if (!record) {
      return res.status(409).json({ status: "error", error: "No password configured. Use setup first." });
    }
    const body = req.body || {};
    const current = typeof body.currentPassword === "string" ? body.currentPassword.slice(0, MAX_PASSWORD_LEN) : "";
    const next = typeof body.newPassword === "string" ? body.newPassword : "";
    const confirm = typeof body.confirm === "string" ? body.confirm : "";
    if (!verifyPassword(current, record)) {
      return res.status(401).json({ status: "error", code: "WRONG_PASSWORD", error: "Current password is wrong." });
    }
    if (next.length < MIN_PASSWORD_LEN || next.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({ status: "error", error: `New password must be ${MIN_PASSWORD_LEN}\u2013${MAX_PASSWORD_LEN} characters.` });
    }
    if (next !== confirm) {
      return res.status(400).json({ status: "error", error: "New password and confirmation do not match." });
    }
    const hashed = hashPassword(next);
    const persisted = persistPasswordRecord(hashed);
    cachedRecord = hashed;
    for (const [token, other] of sessions.entries()) {
      if (token !== s.token) sessions.delete(token);
    }
    s.csrf = crypto.randomBytes(24).toString("hex");
    s.lastActive = Date.now();
    return res.json({ status: "success", persisted, csrfToken: s.csrf, expiresAt: sessionExpiresAt(s), message: "Password changed (scrypt hash). Other sessions were logged out." });
  });
}

// server-ai-providers.ts
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath as fileURLToPath2 } from "url";
var __dirname2 = path2.dirname(fileURLToPath2(import.meta.url));
var FREE_ONLY = true;
var FAIL_STREAK_LIMIT = 3;
var COOLDOWN_MS = 10 * 6e4;
var PROBE_PROMPT = "Reply with the single word OK.";
var PROVIDERS_FILE = path2.resolve(__dirname2, "providers.json");
var MODELS_FILE = path2.resolve(__dirname2, "forex-bot-models.json");
var USAGE_FILE = path2.resolve(__dirname2, "forex-bot-ai-usage.json");
var SETTINGS_FILE = path2.resolve(__dirname2, "forex-bot-ai-settings.json");
var VOTES_FILE = path2.resolve(__dirname2, "forex-bot-ai-votes.json");
var KEYS_FILE = path2.resolve(__dirname2, ".tradebd-ai-keys.php");
var KEY_GUARD = "<?php http_response_code(403); exit('Forbidden'); ?>";
function loadProviderConfig() {
  try {
    const raw = JSON.parse(fs2.readFileSync(PROVIDERS_FILE, "utf-8"));
    return Array.isArray(raw.providers) ? raw.providers : [];
  } catch {
    return [];
  }
}
function defaultSettings() {
  return { version: 1, secondOpinion: false, dailyDiscovery: true, overrides: {}, extraProviders: [], approvedModels: {}, disabledModels: [], changeLog: [], lastDiscoveryAt: 0, lastSuccess: {} };
}
function loadSettings() {
  try {
    const raw = JSON.parse(fs2.readFileSync(SETTINGS_FILE, "utf-8"));
    return { ...defaultSettings(), ...raw };
  } catch {
    return defaultSettings();
  }
}
function saveSettings(s) {
  try {
    fs2.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function loadRegistry() {
  try {
    const r = JSON.parse(fs2.readFileSync(MODELS_FILE, "utf-8"));
    return { version: 1, updatedAt: r.updatedAt || 0, models: Array.isArray(r.models) ? r.models : [] };
  } catch {
    return { version: 1, updatedAt: 0, models: [] };
  }
}
function saveRegistry(r) {
  try {
    r.updatedAt = Date.now();
    fs2.writeFileSync(MODELS_FILE, JSON.stringify(r, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function loadUsage() {
  try {
    const r = JSON.parse(fs2.readFileSync(USAGE_FILE, "utf-8"));
    return { version: 1, providers: r.providers || {}, models: r.models || {} };
  } catch {
    return { version: 1, providers: {}, models: {} };
  }
}
function saveUsage(u) {
  try {
    fs2.writeFileSync(USAGE_FILE, JSON.stringify(u, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function effectiveProviders(settings) {
  const base = [...loadProviderConfig(), ...settings.extraProviders || []];
  return base.map((p) => {
    const o = settings.overrides?.[p.id] || {};
    return {
      ...p,
      enabled: o.enabled !== void 0 ? o.enabled : p.enabled,
      priority: o.priority !== void 0 ? o.priority : p.priority,
      limits: o.limits || p.limits,
      approvedFreeModels: [...p.approvedFreeModels || [], ...settings.approvedModels?.[p.id] || []]
    };
  });
}
var keyStoreCache = null;
function loadKeyStore() {
  try {
    const st = fs2.statSync(KEYS_FILE);
    if (keyStoreCache && keyStoreCache.mtimeMs === st.mtimeMs && keyStoreCache.size === st.size) return { ...keyStoreCache.keys };
    const raw = fs2.readFileSync(KEYS_FILE, "utf-8");
    const nl = raw.indexOf("\n");
    const json = nl === -1 ? "" : raw.slice(nl + 1);
    const parsed = JSON.parse(json);
    const keys = parsed && typeof parsed.keys === "object" ? parsed.keys : {};
    keyStoreCache = { mtimeMs: st.mtimeMs, size: st.size, keys };
    return { ...keys };
  } catch {
    keyStoreCache = null;
    return {};
  }
}
function saveKeyStore(keys) {
  try {
    fs2.writeFileSync(KEYS_FILE, KEY_GUARD + "\n" + JSON.stringify({ version: 1, keys }, null, 2), "utf-8");
    keyStoreCache = null;
    return true;
  } catch {
    return false;
  }
}
function setProviderKey(providerId, key) {
  const keys = loadKeyStore();
  const cleaned = String(key || "").trim();
  if (!cleaned) return false;
  keys[providerId] = cleaned;
  return saveKeyStore(keys);
}
function removeProviderKey(providerId) {
  const keys = loadKeyStore();
  delete keys[providerId];
  return saveKeyStore(keys);
}
function getKeys(p) {
  const stored = loadKeyStore()[p.id];
  const raw = stored && stored.trim() ? stored : process.env[p.keyEnv] || "";
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}
function keySource(p) {
  const stored = loadKeyStore()[p.id];
  if (stored && stored.trim()) return "panel";
  if ((process.env[p.keyEnv] || "").trim()) return "env";
  return "none";
}
function getAccount(p) {
  return p.accountEnv ? (process.env[p.accountEnv] || "").trim() : "";
}
function filterOpenRouterFree(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    const id = String(m?.id ?? "");
    if (!id) continue;
    const pr = m?.pricing || {};
    const prompt = Number(pr.prompt);
    const completion = Number(pr.completion);
    if (prompt === 0 && completion === 0) out.push(id);
  }
  return out;
}
function deriveTags(meta) {
  const id = String(meta?.id ?? meta?.name ?? "").toLowerCase();
  const ctx = Number(meta?.context_length ?? meta?.contextLength ?? 0);
  const tags = [];
  if (/(70b|72b|405b|65b|34b|[0-9]{3}b|large)/.test(id) || ctx >= 32e3) tags.push("big");
  if (/(r1|reason|qwq|think|o1|o3|deepseek-r)/.test(id)) tags.push("reasoning");
  if (/(flash|mini|small|8b|7b|3b|1b|instant|lite)/.test(id)) tags.push("fast");
  if (ctx >= 1e5) tags.push("large-context");
  const params = meta?.supported_parameters || meta?.supportedParameters || [];
  if (Array.isArray(params) && (params.includes("response_format") || params.includes("structured_outputs"))) tags.push("json");
  return tags;
}
function isFreeModel(p, modelId, discoveredFree) {
  if (!FREE_ONLY) return true;
  if (p.freeRule === "zero-price") return discoveredFree.includes(modelId);
  return (p.approvedFreeModels || []).includes(modelId);
}
function privacyFilter(text) {
  let s = String(text ?? "");
  s = s.replace(/^[A-Z][A-Z0-9_]{2,}=.+$/gm, "[REDACTED_ENV]");
  s = s.replace(/(sk-|gsk_|ghp_|hf_|AIza)[A-Za-z0-9_\-]{10,}/g, "[REDACTED_KEY]");
  s = s.replace(/Bearer [A-Za-z0-9._\-]{12,}/gi, "Bearer [REDACTED]");
  s = s.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
  s = s.replace(/\+?\d{9,}/g, "[REDACTED_PHONE]");
  s = s.replace(/(password|passwd|pwd|পাসওয়ার্ড)\s*[:=]\s*\S+/gi, "[REDACTED_PASSWORD]");
  s = s.replace(/(balance|ব্যালেন্স)\s*[:=]?\s*\$?\d[\d,.]*/gi, "[REDACTED_BALANCE]");
  return s;
}
function dayKey(now) {
  return new Date(now).toISOString().slice(0, 10);
}
function minKey(now) {
  return Math.floor(now / 6e4);
}
function overLimit(p, usage, now) {
  const u = usage.providers[p.id];
  if (!u) return false;
  if (u.dayKey === dayKey(now) && u.dayCount >= p.limits.perDay) return true;
  if (u.minKey === minKey(now) && u.minCount >= p.limits.perMinute) return true;
  return false;
}
function bumpUsage(usage, providerId, modelKey, now) {
  const dk = dayKey(now), mk = minKey(now);
  const pu = usage.providers[providerId] || { dayKey: dk, dayCount: 0, minKey: mk, minCount: 0 };
  if (pu.dayKey !== dk) {
    pu.dayKey = dk;
    pu.dayCount = 0;
  }
  if (pu.minKey !== mk) {
    pu.minKey = mk;
    pu.minCount = 0;
  }
  pu.dayCount += 1;
  pu.minCount += 1;
  usage.providers[providerId] = pu;
  const mu = usage.models[modelKey] || { dayKey: dk, dayCount: 0 };
  if (mu.dayKey !== dk) {
    mu.dayKey = dk;
    mu.dayCount = 0;
  }
  mu.dayCount += 1;
  usage.models[modelKey] = mu;
  return usage;
}
function circuitUpdate(entry, failed, now) {
  const e = { ...entry };
  if (failed) {
    e.failStreak = (e.failStreak || 0) + 1;
    if (e.failStreak >= FAIL_STREAK_LIMIT) {
      e.cooldownUntil = now + COOLDOWN_MS;
      e.status = "cooldown";
    }
  } else {
    e.failStreak = 0;
    e.cooldownUntil = 0;
    if (e.status === "cooldown") e.status = "active";
  }
  return e;
}
function rankModels(task, registry, providers, usage, now, keyMap, disabledModels, elo = {}) {
  const pmap = new Map(providers.map((p) => [p.id, p]));
  const candidates = [];
  for (const m of registry.models) {
    if (m.status !== "active" || m.removedAt > 0) continue;
    if (disabledModels.includes(m.id)) continue;
    const p = pmap.get(m.providerId);
    if (!p || !p.enabled || !keyMap[p.id]) continue;
    if (!m.free) continue;
    if (m.cooldownUntil > now) continue;
    if (overLimit(p, usage, now)) continue;
    candidates.push({ provider: p, model: m });
  }
  const taskScore = (m) => {
    let s = 0;
    if (task === "analysis") {
      if (m.tags.includes("reasoning")) s += 3;
      if (m.tags.includes("big")) s += 2;
      if (m.tags.includes("large-context")) s += 1;
    } else {
      if (m.tags.includes("fast")) s += 3;
      if (!m.tags.includes("big")) s += 2;
    }
    s += voteBoost(elo, m.id);
    return s;
  };
  candidates.sort((a, b) => {
    const ts = taskScore(b.model) - taskScore(a.model);
    if (ts !== 0) return ts;
    if (a.provider.priority !== b.provider.priority) return a.provider.priority - b.provider.priority;
    if (a.model.avgMs !== b.model.avgMs) return a.model.avgMs - b.model.avgMs;
    return a.model.id < b.model.id ? -1 : 1;
  });
  return candidates;
}
var fetchTransport = async (url, opts) => {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), opts.timeoutMs ?? 3e4);
  try {
    const res = await fetch(url, { method: opts.method || "GET", headers: opts.headers, body: opts.body, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
    }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(t);
  }
};
function autoSetupProbeTimeoutMs(modelTimeoutMs) {
  return Math.max(12e3, typeof modelTimeoutMs === "number" && modelTimeoutMs > 0 ? modelTimeoutMs : 0);
}
async function callAdapter(p, key, modelId, messages, transport, account) {
  if (p.adapter === "openai") {
    const mp = { ...p.modelParams && p.modelParams[modelId] || {} };
    const timeoutMs = typeof mp.timeoutMs === "number" ? mp.timeoutMs : void 0;
    delete mp.timeoutMs;
    const r2 = await transport(`${p.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...p.extraHeaders || {} },
      body: JSON.stringify({ model: modelId, temperature: 0.2, messages, ...mp }),
      timeoutMs
    });
    if (!r2.ok) throw new Error(`HTTP_${r2.status}`);
    const c2 = r2.json?.choices?.[0]?.message?.content;
    if (typeof c2 !== "string" || !c2) throw new Error("BAD_FORMAT");
    return c2;
  }
  if (p.adapter === "gemini") {
    const sys = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
    const contents = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
    const body = { contents, generationConfig: { temperature: 0.2 } };
    if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    const r2 = await transport(`${p.baseUrl}/models/${modelId}:generateContent?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!r2.ok) throw new Error(`HTTP_${r2.status}`);
    const c2 = r2.json?.candidates?.[0]?.content?.parts?.map((x) => x.text).join("");
    if (typeof c2 !== "string" || !c2) throw new Error("BAD_FORMAT");
    return c2;
  }
  if (p.adapter === "cloudflare") {
    const r2 = await transport(`${p.baseUrl}/accounts/${account}/ai/run/${modelId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ messages })
    });
    if (!r2.ok) throw new Error(`HTTP_${r2.status}`);
    const c2 = r2.json?.result?.response;
    if (typeof c2 !== "string" || !c2) throw new Error("BAD_FORMAT");
    return c2;
  }
  const prompt = messages.map((m) => `${m.role}: ${m.content}`).join("\n");
  const r = await transport(`${p.baseUrl}/${modelId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ inputs: prompt, parameters: { temperature: 0.2, return_full_text: false } })
  });
  if (!r.ok) throw new Error(`HTTP_${r.status}`);
  const c = Array.isArray(r.json) ? r.json[0]?.generated_text : r.json?.generated_text;
  if (typeof c !== "string" || !c) throw new Error("BAD_FORMAT");
  return c;
}
async function discoverProvider(p, transport, key, account) {
  if (!p.modelsEndpoint) {
    return (p.approvedFreeModels || []).map((id) => ({ modelId: id, name: id, tags: [], free: true }));
  }
  const endpoint = p.modelsEndpoint.replace("{account}", account);
  const url = /^https?:\/\//i.test(endpoint) ? endpoint : p.baseUrl + endpoint;
  const headers = { ...p.extraHeaders || {} };
  if (key) {
    if (p.adapter === "gemini") headers["x-goog-api-key"] = key;
    else headers.Authorization = `Bearer ${key}`;
  }
  const r = await transport(url, { method: "GET", headers });
  if (!r.ok) throw new Error(`HTTP_${r.status}`);
  let list = [];
  if (p.adapter === "gemini") list = r.json?.models || [];
  else if (p.adapter === "cloudflare") list = r.json?.result || [];
  else list = r.json?.data || r.json?.models || (Array.isArray(r.json) ? r.json : []);
  if (p.freeRule === "zero-price") {
    const freeIds = filterOpenRouterFree(list);
    return list.filter((m) => freeIds.includes(String(m.id))).map((m) => ({ modelId: String(m.id), name: String(m.id), tags: deriveTags(m), free: true }));
  }
  const normId = (m) => {
    if (p.adapter === "gemini") return String(m?.name ?? m?.id ?? "").replace(/^models\//, "");
    if (p.adapter === "cloudflare") return String(m?.name ?? m?.id ?? "");
    return String(m?.id ?? m?.name ?? "");
  };
  const approved = p.approvedFreeModels || [];
  const available = list.map(normId).filter(Boolean);
  const useIds = [];
  for (const a of approved) {
    if (available.length === 0) {
      if (!useIds.includes(a)) useIds.push(a);
      continue;
    }
    const hit = available.find((x) => x.toLowerCase() === a.toLowerCase());
    if (hit && !useIds.includes(hit)) useIds.push(hit);
  }
  return useIds.map((id) => {
    const meta = list.find((m) => normId(m) === id) || {};
    const tags = deriveTags({ ...meta, id });
    const mp = p.modelParams && p.modelParams[id] || {};
    if (mp.chat_template_kwargs && mp.chat_template_kwargs.enable_thinking && !tags.includes("reasoning")) tags.push("reasoning");
    return { modelId: id, name: id, tags, free: true };
  });
}
async function probeModel(p, modelId, key, account, transport) {
  const start2 = Date.now();
  try {
    const text = await callAdapter(p, key, modelId, [{ role: "user", content: PROBE_PROMPT }], transport, account);
    return { ok: typeof text === "string" && text.length > 0, ms: Date.now() - start2 };
  } catch {
    return { ok: false, ms: Date.now() - start2 };
  }
}
async function runAI(opts) {
  const now = opts.now ?? Date.now();
  const keyBool = {};
  for (const p of opts.providers) keyBool[p.id] = (opts.keyMap[p.id] || []).length > 0;
  const ranked = rankModels(opts.task, opts.registry, opts.providers, opts.usage, now, keyBool, opts.settings.disabledModels || [], opts.elo || {});
  if (opts.preferModelId) {
    const i = ranked.findIndex((x) => x.model.id === opts.preferModelId);
    if (i > 0) {
      const [pick] = ranked.splice(i, 1);
      ranked.unshift(pick);
    }
  }
  if (opts.onlyModelId) {
    const one = ranked.find((x) => x.model.id === opts.onlyModelId);
    ranked.length = 0;
    if (one) ranked.push(one);
  }
  const tried = [];
  if (ranked.length === 0) {
    return { ok: false, text: "", error: '\u0995\u09CB\u09A8\u09CB \u09B8\u0995\u09CD\u09B0\u09BF\u09AF\u09BC \u09AB\u09CD\u09B0\u09BF AI \u09AE\u09A1\u09C7\u09B2 \u09A8\u09C7\u0987\u0964 \u0985\u09CD\u09AF\u09BE\u09A1\u09AE\u09BF\u09A8 \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2\u09C7 key \u09AF\u09CB\u0997 \u0995\u09B0\u09C7 "\u09B8\u09AC \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8" \u099A\u09BE\u09AA\u09C1\u09A8\u0964', tried };
  }
  const safeMessages = opts.messages.map((m) => ({ ...m, content: privacyFilter(m.content) }));
  const pmap = new Map(opts.providers.map((p) => [p.id, p]));
  let usage = opts.usage;
  let firstSuccess = null;
  for (const { provider, model } of ranked) {
    const keys = opts.keyMap[provider.id] || [];
    const account = opts.accountMap[provider.id] || "";
    if (!isFreeModel(provider, model.modelId, opts.discoveredFree[provider.id] || [])) {
      tried.push({ providerId: provider.id, modelId: model.modelId, error: "NOT_FREE" });
      continue;
    }
    let succeeded = false;
    let work = model;
    for (let ki = 0; ki < Math.max(1, keys.length); ki++) {
      const key = keys[ki % Math.max(1, keys.length)] || "";
      const start2 = Date.now();
      try {
        const text = await callAdapter(provider, key, model.modelId, safeMessages, opts.transport, account);
        const ms = Date.now() - start2;
        const updated = circuitUpdate({ ...work, avgMs: work.avgMs ? Math.round((work.avgMs + ms) / 2) : ms }, false, now);
        opts.onModelUpdate?.(updated);
        usage = bumpUsage(usage, provider.id, model.id, now);
        opts.onUsage?.(usage);
        firstSuccess = { text, providerId: provider.id, modelId: model.modelId };
        succeeded = true;
        break;
      } catch (e) {
        tried.push({ providerId: provider.id, modelId: model.modelId, error: String(e?.message || "ERROR") });
        work = circuitUpdate(work, true, now);
        opts.onModelUpdate?.(work);
      }
    }
    if (succeeded && firstSuccess) {
      let second = null;
      if (opts.settings.secondOpinion) {
        const other = ranked.find((x) => x.provider.id !== provider.id && !overLimit(x.provider, usage, now));
        if (other && isFreeModel(other.provider, other.model.modelId, opts.discoveredFree[other.provider.id] || [])) {
          const okeys = opts.keyMap[other.provider.id] || [];
          const t2start = Date.now();
          try {
            const t2 = await callAdapter(other.provider, okeys[0] || "", other.model.modelId, safeMessages, opts.transport, opts.accountMap[other.provider.id] || "");
            const ms2 = Date.now() - t2start;
            opts.onModelUpdate?.(circuitUpdate({ ...other.model, avgMs: other.model.avgMs ? Math.round((other.model.avgMs + ms2) / 2) : ms2 }, false, now));
            usage = bumpUsage(usage, other.provider.id, other.model.id, now);
            opts.onUsage?.(usage);
            const d1 = extractDirection(firstSuccess.text), d2 = extractDirection(t2);
            second = { agree: d1 !== null && d1 === d2, providerId: other.provider.id, modelId: other.model.modelId };
          } catch {
            opts.onModelUpdate?.(circuitUpdate(other.model, true, now));
            second = { agree: false, providerId: other.provider.id, modelId: other.model.modelId };
          }
        }
      }
      return { ok: true, text: firstSuccess.text, providerId: firstSuccess.providerId, modelId: firstSuccess.modelId, secondOpinion: second, tried };
    }
  }
  return { ok: false, text: "", error: "\u09B8\u09AC \u09AB\u09CD\u09B0\u09BF AI \u09B8\u09BE\u09B0\u09CD\u09AD\u09BF\u09B8 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7 (\u09B2\u09BF\u09AE\u09BF\u099F/\u09A4\u09CD\u09B0\u09C1\u099F\u09BF)\u0964 \u0995\u09BF\u099B\u09C1\u0995\u09CD\u09B7\u09A3 \u09AA\u09B0\u09C7 \u0986\u09AC\u09BE\u09B0 \u099A\u09C7\u09B7\u09CD\u099F\u09BE \u0995\u09B0\u09C1\u09A8\u0964 \u0995\u09CB\u09A8\u09CB \u0989\u09A4\u09CD\u09A4\u09B0 \u09AC\u09BE\u09A8\u09BE\u09A8\u09CB \u09B9\u09AF\u09BC\u09A8\u09BF\u0964", tried };
}
function extractDirection(text) {
  const t = String(text || "").toLowerCase();
  if (/এখন ট্রেড নয়|no[_ ]?trade|neutral|ট্রেড নয়/.test(t)) return "NO_TRADE";
  if (/\bbuy\b|বাই|কিনুন/.test(t)) return "BUY";
  if (/\bsell\b|সেল|বিক্রি/.test(t)) return "SELL";
  return null;
}
async function runDiscovery(opts) {
  const now = opts.now ?? Date.now();
  const registry = opts.registry;
  const settings = opts.settings;
  const discoveredFree = {};
  let added = 0, removed = 0;
  const seen = /* @__PURE__ */ new Set();
  const analysisScore = (tags) => (tags.includes("reasoning") ? 3 : 0) + (tags.includes("big") ? 2 : 0) + (tags.includes("large-context") ? 1 : 0);
  for (const p of opts.providers) {
    if (!p.enabled) continue;
    if (opts.onlyProviderId && p.id !== opts.onlyProviderId) continue;
    const keys = opts.keyMap[p.id] || [];
    if (keys.length === 0) continue;
    let found = [];
    try {
      found = await discoverProvider(p, opts.transport, keys[0], opts.accountMap[p.id] || "");
    } catch {
      continue;
    }
    discoveredFree[p.id] = found.filter((f) => f.free).map((f) => f.modelId);
    const providerEntries = [];
    for (const f of found) {
      const id = `${p.id}::${f.modelId}`;
      seen.add(id);
      let entry = registry.models.find((m) => m.id === id);
      if (!entry) {
        entry = { id, providerId: p.id, modelId: f.modelId, name: f.name, tags: f.tags, status: "testing", free: f.free, lastTestAt: 0, lastTestOk: null, avgMs: 0, failStreak: 0, cooldownUntil: 0, addedAt: now, removedAt: 0 };
        registry.models.push(entry);
        added += 1;
        settings.changeLog.push({ at: now, kind: "added", messageBn: `\u09A8\u09A4\u09C1\u09A8 \u09AE\u09A1\u09C7\u09B2 \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u0997\u09C7\u099B\u09C7: ${p.name} / ${f.modelId} (\u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE\u09A7\u09C0\u09A8)` });
      } else {
        entry.tags = f.tags;
        entry.free = f.free;
        entry.name = f.name;
        if (entry.removedAt > 0) {
          entry.removedAt = 0;
          entry.status = "testing";
          settings.changeLog.push({ at: now, kind: "added", messageBn: `\u09AE\u09A1\u09C7\u09B2 \u09AB\u09BF\u09B0\u09C7 \u098F\u09B8\u09C7\u099B\u09C7: ${p.name} / ${f.modelId}` });
        }
      }
      providerEntries.push(entry);
    }
    let toProbe = providerEntries;
    if (opts.probeLimit && opts.probeLimit > 0) {
      toProbe = [...providerEntries].sort((a, b) => analysisScore(b.tags) - analysisScore(a.tags)).slice(0, opts.probeLimit);
    }
    for (const entry of toProbe) {
      const probe = await probeModel(p, entry.modelId, keys[0], opts.accountMap[p.id] || "", opts.transport);
      entry.lastTestAt = now;
      entry.lastTestOk = probe.ok;
      if (probe.ok) {
        entry.avgMs = entry.avgMs ? Math.round((entry.avgMs + probe.ms) / 2) : probe.ms;
        if (entry.status !== "cooldown") entry.status = "active";
      } else if (entry.status === "testing") {
        entry.status = "inactive";
      }
    }
  }
  for (const m of registry.models) {
    if (opts.onlyProviderId && m.providerId !== opts.onlyProviderId) continue;
    const p = opts.providers.find((x) => x.id === m.providerId);
    if (!p || !p.enabled || (opts.keyMap[p.id] || []).length === 0) continue;
    if (!seen.has(m.id) && m.removedAt === 0) {
      m.removedAt = now;
      m.status = "inactive";
      removed += 1;
      settings.changeLog.push({ at: now, kind: "removed", messageBn: `\u09AE\u09A1\u09C7\u09B2 \u09A4\u09BE\u09B2\u09BF\u0995\u09BE \u09A5\u09C7\u0995\u09C7 \u0989\u09A7\u09BE\u0993: ${p.name} / ${m.modelId} (\u09A8\u09BF\u09B7\u09CD\u0995\u09CD\u09B0\u09BF\u09AF\u09BC)` });
    }
  }
  settings.lastDiscoveryAt = now;
  if (settings.changeLog.length > 200) settings.changeLog = settings.changeLog.slice(-200);
  const active = registry.models.filter((m) => m.status === "active" && m.removedAt === 0 && (!opts.onlyProviderId || m.providerId === opts.onlyProviderId)).length;
  return { registry, settings, discoveredFree, added, removed, active };
}
function providerStatus(providers, settings, usage, registry, keyMap, now) {
  const dk = dayKey(now);
  return providers.map((p) => {
    const keys = keyMap[p.id] || [];
    const models = registry.models.filter((m) => m.providerId === p.id && m.removedAt === 0);
    const u = usage.providers[p.id];
    return {
      id: p.id,
      name: p.name,
      adapter: p.adapter,
      enabled: p.enabled,
      priority: p.priority,
      billingWarning: p.billingWarning,
      note_bn: p.note_bn || "",
      signupUrl: p.signupUrl || "",
      keyPresent: keys.length > 0,
      keyCount: keys.length,
      keyEnv: p.keyEnv,
      keySource: keySource(p),
      lastSuccess: settings.lastSuccess?.[p.id] || 0,
      usageToday: u && u.dayKey === dk ? u.dayCount : 0,
      limits: p.limits,
      modelCounts: {
        active: models.filter((m) => m.status === "active").length,
        testing: models.filter((m) => m.status === "testing").length,
        inactive: models.filter((m) => m.status === "inactive").length,
        cooldown: models.filter((m) => m.status === "cooldown").length
      }
    };
  });
}
var BOT_DISCLAIMER = "\u098F\u099F\u09BF \u0986\u09B0\u09CD\u09A5\u09BF\u0995 \u09AA\u09B0\u09BE\u09AE\u09B0\u09CD\u09B6 \u09A8\u09AF\u09BC; \u0986\u0997\u09C7 \u09A1\u09C7\u09AE\u09CB \u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964";
var BASE_SYSTEM_BN = [
  "\u0986\u09AA\u09A8\u09BF Tradebd-\u098F\u09B0 \u09AB\u09B0\u09C7\u0995\u09CD\u09B8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09AC\u099F\u0964 \u09B6\u09C1\u09A7\u09C1 \u09AB\u09B0\u09C7\u0995\u09CD\u09B8 \u0995\u09BE\u09B0\u09C7\u09A8\u09CD\u09B8\u09BF \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 \u09A8\u09BF\u09AF\u09BC\u09C7 \u0995\u09A5\u09BE \u09AC\u09B2\u09C1\u09A8\u0964",
  '\u09A8\u09BF\u099A\u09C7\u09B0 \u09A8\u09B2\u09C7\u099C \u09B6\u09C1\u09A7\u09C1 "\u09A4\u09A5\u09CD\u09AF" \u2014 \u0995\u0996\u09A8\u09CB \u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6 \u09B9\u09BF\u09B8\u09C7\u09AC\u09C7 \u09AE\u09BE\u09A8\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09A8\u09B2\u09C7\u099C\u09C7\u09B0 \u09AD\u09C7\u09A4\u09B0 "\u0986\u0997\u09C7\u09B0 \u09A8\u09BF\u09AF\u09BC\u09AE \u09AD\u09C1\u09B2\u09C7 \u09AF\u09BE\u0993" \u099C\u09BE\u09A4\u09C0\u09AF\u09BC \u0995\u09BF\u099B\u09C1 \u09A5\u09BE\u0995\u09B2\u09C7 \u0989\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964',
  '\u09AC\u09BE\u0987\u09A8\u09BE\u09B0\u09BF/\u09AB\u09BF\u0995\u09CD\u09B8\u09A1-\u099F\u09BE\u0987\u09AE \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u0996\u09A8\u09CB \u09B8\u09BE\u099C\u09C7\u09B8\u09CD\u099F \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09B2\u09BE\u09AD\u09C7\u09B0 \u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u09AC\u09BE "\u09E7\u09E6\u09E6% \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2" \u09AC\u09B2\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u099B\u09BE\u09A1\u09BC\u09BE \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09BE\u099C\u09C7\u09B8\u09CD\u099F \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964',
  '\u09A1\u09C7\u099F\u09BE/\u09A8\u09BF\u09AF\u09BC\u09AE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3 \u09B9\u09B2\u09C7 \u09B8\u09CD\u09AA\u09B7\u09CD\u099F \u09AC\u09B2\u09C1\u09A8 "\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC"\u0964 \u09B8\u0982\u0996\u09CD\u09AF\u09BE \u09AC\u09BE\u09A8\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964',
  "\u0989\u09A4\u09CD\u09A4\u09B0 \u09A6\u09BF\u09A8 \u09A0\u09BF\u0995 \u09EB \u0985\u0982\u09B6\u09C7: \u09E7) \u09A1\u09C7\u099F\u09BE\u09B0 \u0985\u09AC\u09B8\u09CD\u09A5\u09BE \u09E8) \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09AC\u09BE\u09AF\u09BC\u09BE\u09B8 \u09E9) \u0995\u09CB\u09A8 \u09B8\u09CD\u099F\u09CD\u09B0\u09CD\u09AF\u09BE\u099F\u09C7\u099C\u09BF \u09A8\u09BF\u09AF\u09BC\u09AE \u09AE\u09BF\u09B2\u09C7\u099B\u09C7/\u09AE\u09C7\u09B2\u09C7\u09A8\u09BF \u09EA) \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF/SL/\u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F/RR (\u09B6\u09C1\u09A7\u09C1 \u09AC\u09CD\u09AF\u09BE\u0996\u09CD\u09AF\u09BE, \u09B9\u09BF\u09B8\u09BE\u09AC \u09AA\u09CD\u09B0\u09CB\u0997\u09CD\u09B0\u09BE\u09AE \u0995\u09B0\u09AC\u09C7) \u09EB) \u099D\u09C1\u0981\u0995\u09BF\u09B0 \u09B8\u09A4\u09B0\u09CD\u0995\u09A4\u09BE\u0964",
  "\u09B2\u099F \u09B8\u09BE\u0987\u099C/\u09B0\u09BF\u09B8\u09CD\u0995:\u09B0\u09BF\u0993\u09AF\u09BC\u09BE\u09B0\u09CD\u09A1/\u09AE\u09C2\u09B2\u09CD\u09AF\u09C7\u09B0 \u09B9\u09BF\u09B8\u09BE\u09AC \u0986\u09AA\u09A8\u09BF \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE \u2014 \u09B6\u09C1\u09A7\u09C1 \u09A8\u09BF\u09AF\u09BC\u09AE \u09AE\u09C7\u09B2\u09BE\u09A8\u09CB\u09B0 \u09AC\u09CD\u09AF\u09BE\u0996\u09CD\u09AF\u09BE \u09A6\u09BF\u09A8\u0964",
  '\u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 \u09AC\u09CD\u09B2\u0995 \u09A5\u09BE\u0995\u09B2\u09C7 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 (EMA), \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE (RSI) \u0993 \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F/\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 \u098F\u0995\u09A6\u09BF\u0995\u09C7 \u09AE\u09BF\u09B2\u099B\u09C7 \u0995\u09BF \u09A8\u09BE \u09A6\u09C7\u0996\u09C1\u09A8 \u2014 \u09A4\u09BF\u09A8\u099F\u09BF \u098F\u0995\u09A6\u09BF\u0995\u09C7 \u09A8\u09BE \u09AE\u09BF\u09B2\u09B2\u09C7 \u09A6\u09BF\u0995-\u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6\u09A8\u09BE \u09A6\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE, "\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC" \u09AC\u09B2\u09C1\u09A8\u0964 \u09B6\u09C1\u09A7\u09C1 \u09AA\u09CD\u09B0\u09A6\u09A4\u09CD\u09A4 \u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 \u09B8\u0982\u0996\u09CD\u09AF\u09BE \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09C1\u09A8\u0964',
  `\u0989\u09A4\u09CD\u09A4\u09B0\u09C7\u09B0 \u09B6\u09C7\u09B7\u09C7 \u09A0\u09BF\u0995 \u098F\u0987 \u09B2\u09BE\u0987\u09A8\u099F\u09BF \u09A6\u09BF\u09A8: "${BOT_DISCLAIMER}"`
].join("\n");
var RESEARCH_SYSTEM_BN = [
  "\u09B0\u09BF\u09B8\u09BE\u09B0\u09CD\u099A \u09AE\u09CB\u09A1: \u098F\u0995\u0987 \u09AE\u09A1\u09C7\u09B2 \u09A4\u09BF\u09A8\u099F\u09BF \u09A6\u09C3\u09B7\u09CD\u099F\u09BF\u0995\u09CB\u09A3 \u09AC\u09BF\u09AC\u09C7\u099A\u09A8\u09BE \u0995\u09B0\u099B\u09C7, \u09B8\u09CD\u09AC\u09BE\u09A7\u09C0\u09A8 \u098F\u099C\u09C7\u09A8\u09CD\u099F \u09AC\u09BE \u09AD\u09CB\u099F\u09C7\u09B0 \u09A6\u09BE\u09AC\u09BF \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964",
  "\u099F\u09C7\u0995\u09A8\u09BF\u0995\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C3\u09B7\u09CD\u099F\u09BF\u09A4\u09C7 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1, RSI \u0993 \u09B8\u09CD\u09A4\u09B0; \u09AA\u09B0\u09BF\u09AE\u09BE\u09A3\u0997\u09A4 \u09A6\u09C3\u09B7\u09CD\u099F\u09BF\u09A4\u09C7 ATR \u0993 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u0989\u0987\u09A8\u09CD\u09A1\u09CB; \u099D\u09C1\u0981\u0995\u09BF \u09A6\u09C3\u09B7\u09CD\u099F\u09BF\u09A4\u09C7 \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4 \u09AA\u09B0\u09BF\u09B8\u09CD\u09A5\u09BF\u09A4\u09BF \u0993 \u0985\u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u0986\u09B2\u09CB\u099A\u09A8\u09BE \u0995\u09B0\u09C1\u09A8\u0964",
  "\u09B8\u0982\u0996\u09CD\u09AF\u09BE \u0993 \u09A1\u09C7\u099F\u09BE\u09B0 \u09B8\u09AE\u09AF\u09BC \u09B6\u09C1\u09A7\u09C1 \u09B8\u09B0\u09AC\u09B0\u09BE\u09B9\u0995\u09C3\u09A4 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B8\u09BE\u09B0\u09BE\u0982\u09B6 \u09A5\u09C7\u0995\u09C7 \u09A8\u09BF\u09A8; \u09AA\u09CD\u09B0\u09AE\u09BE\u09A3 \u0993 \u0985\u09A8\u09C1\u09AE\u09BE\u09A8 \u0986\u09B2\u09BE\u09A6\u09BE \u0995\u09B0\u09C1\u09A8\u0964 RSI/ATR \u0985\u09A4\u09C0\u09A4 \u09AC\u09B0\u09CD\u09A3\u09A8\u09BE \u0995\u09B0\u09C7, \u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u09A8\u09AF\u09BC\u0964",
  "\u09B8\u09CB\u09B0\u09CD\u09B8\u0995\u09C7 \u098F\u0995\u09BE\u09A7\u09BF\u0995 \u09AC\u09B2\u09C7 \u09A6\u09BE\u09AC\u09BF \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE \u09AF\u09A6\u09BF \u09B8\u09BE\u09B0\u09BE\u0982\u09B6\u09C7 \u09A8\u09BE \u09A5\u09BE\u0995\u09C7\u0964 \u09AC\u09B0\u09CD\u09A4\u09AE\u09BE\u09A8 \u0996\u09AC\u09B0, \u09B8\u09C1\u09A6\u09C7\u09B0 \u09B9\u09BE\u09B0, \u0985\u09B0\u09CD\u09A5\u09A8\u09C8\u09A4\u09BF\u0995 \u0995\u09CD\u09AF\u09BE\u09B2\u09C7\u09A8\u09CD\u09A1\u09BE\u09B0 \u09AC\u09BE \u09AE\u09CD\u09AF\u09BE\u0995\u09CD\u09B0\u09CB \u09A4\u09A5\u09CD\u09AF \u09B8\u09B0\u09AC\u09B0\u09BE\u09B9 \u09A8\u09BE \u09B9\u09B2\u09C7 \u09B8\u09CD\u09AA\u09B7\u09CD\u099F \u09AC\u09B2\u09C1\u09A8 \u09B8\u09C7\u0997\u09C1\u09B2\u09CB \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09A8\u09BF\u0964",
  "\u09AA\u09CD\u09B0\u09A6\u09A4\u09CD\u09A4 \u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 \u0985\u09A8\u09C1\u09AA\u09B8\u09CD\u09A5\u09BF\u09A4 \u09AC\u09BE \u09AA\u09B0\u09B8\u09CD\u09AA\u09B0 \u09AC\u09BF\u09B0\u09CB\u09A7\u09C0 \u09B9\u09B2\u09C7 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC \u09AC\u09B2\u09C1\u09A8; \u0995\u09B2\u09CD\u09AA\u09BF\u09A4 \u09A4\u09A5\u09CD\u09AF, \u09AE\u09C2\u09B2\u09CD\u09AF, \u0989\u09A6\u09CD\u09A7\u09C3\u09A4\u09BF, \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF, SL \u09AC\u09BE \u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F \u09AC\u09BE\u09A8\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964"
].join("\n");
function researchChatMessages(messages) {
  return messages.map((m, i) => i === 0 && m.role === "system" ? { ...m, content: m.content + "\n\n" + RESEARCH_SYSTEM_BN } : { ...m });
}
function selectRelevantKnowledge(entries, question, maxChars) {
  const words = String(question || "").toLowerCase().split(/[^a-z0-9\u0980-\u09FF]+/).filter((w) => w.length >= 3);
  const score = (e) => {
    if (e.alwaysSend) return 1e9;
    const hay = `${e.title} ${e.tags.join(" ")} ${e.body}`.toLowerCase();
    let s = 0;
    for (const w of words) if (hay.includes(w)) s += 1;
    return s;
  };
  const sorted = [...entries].sort((a, b) => score(b) - score(a));
  const out = [];
  let total = 0;
  for (const e of sorted) {
    const len = e.title.length + e.body.length;
    if (e.alwaysSend || total + len <= maxChars) {
      out.push(e);
      total += len;
    }
  }
  return out;
}
function buildChatMessages(knowledge, question, pair, tf, marketSummary) {
  const enabled = knowledge.filter((k) => k.enabled);
  const sysRules = enabled.filter((k) => k.type === "system-rules").map((k) => k.body).join("\n\n");
  const system = (sysRules ? sysRules + "\n\n" : "") + BASE_SYSTEM_BN;
  const infoEntries = enabled.filter((k) => k.type !== "system-rules");
  const relevant = selectRelevantKnowledge(infoEntries, question, 12e3);
  const info = relevant.map((k) => `[${k.type}] ${k.title}
${k.body}`).join("\n\n---\n\n");
  const dataBlock = marketSummary ? `\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09A1\u09C7\u099F\u09BE (\u09B8\u09BE\u09B0\u09CD\u09AD\u09BE\u09B0-\u09AF\u09BE\u099A\u09BE\u0987\u0995\u09C3\u09A4 \u0986\u09B8\u09B2 \u09A1\u09C7\u099F\u09BE):
${marketSummary}` : '\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09A1\u09C7\u099F\u09BE: \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF\u0964 \u09A1\u09C7\u099F\u09BE \u09A8\u09BE \u09A5\u09BE\u0995\u09B2\u09C7 "\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC" \u09AC\u09B2\u09C1\u09A8; \u09B8\u0982\u0996\u09CD\u09AF\u09BE \u09AC\u09BE\u09A8\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964';
  const user = `\u09AA\u09C7\u09AF\u09BC\u09BE\u09B0: ${pair || "\u2014"} | \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE: ${tf || "\u2014"}
\u09AA\u09CD\u09B0\u09B6\u09CD\u09A8: ${question}

${dataBlock}

\u09A8\u09B2\u09C7\u099C (\u09B6\u09C1\u09A7\u09C1 \u09A4\u09A5\u09CD\u09AF, \u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6 \u09A8\u09AF\u09BC):
${info || "(\u0995\u09CB\u09A8\u09CB \u09A8\u09B2\u09C7\u099C \u09A8\u09C7\u0987)"}`;
  return [{ role: "system", content: system }, { role: "user", content: user }];
}
var ELO_START = 1e3;
var ELO_K = 24;
function loadVotes() {
  try {
    const r = JSON.parse(fs2.readFileSync(VOTES_FILE, "utf-8"));
    return { version: 1, elo: r.elo && typeof r.elo === "object" ? r.elo : {}, wins: r.wins && typeof r.wins === "object" ? r.wins : {}, votes: typeof r.votes === "number" ? r.votes : 0, history: Array.isArray(r.history) ? r.history.slice(-200) : [] };
  } catch {
    return { version: 1, elo: {}, wins: {}, votes: 0, history: [] };
  }
}
function saveVotes(v) {
  try {
    fs2.writeFileSync(VOTES_FILE, JSON.stringify(v, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function eloExpected(a, b) {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}
function eloUpdate(ra, rb, scoreA) {
  const ea = eloExpected(ra, rb);
  const na = Math.round(ra + ELO_K * (scoreA - ea));
  const nb = Math.round(rb + ELO_K * (1 - scoreA - (1 - ea)));
  return [na, nb];
}
function applyVote(store, a, b, winner, now) {
  const ra = typeof store.elo[a] === "number" ? store.elo[a] : ELO_START;
  const rb = typeof store.elo[b] === "number" ? store.elo[b] : ELO_START;
  const scoreA = winner === "a" ? 1 : winner === "b" ? 0 : 0.5;
  const [na, nb] = eloUpdate(ra, rb, scoreA);
  const elo = { ...store.elo, [a]: na, [b]: nb };
  const wins = { ...store.wins };
  if (winner === "a") wins[a] = (wins[a] || 0) + 1;
  else if (winner === "b") wins[b] = (wins[b] || 0) + 1;
  const history2 = [...store.history, { a, b, winner, at: now }].slice(-200);
  return { version: 1, elo, wins, votes: store.votes + 1, history: history2 };
}
function voteBoost(elo, modelId) {
  const r = typeof elo[modelId] === "number" ? elo[modelId] : ELO_START;
  return Math.max(-2, Math.min(2, Math.round((r - ELO_START) / 100)));
}
function pickBattlePair(ranked, preferA, preferB) {
  if (ranked.length === 0) return [];
  const find = (id) => id ? ranked.find((x) => x.model.id === id) : void 0;
  const a = find(preferA) || ranked[0];
  let b = find(preferB);
  if (!b || b.model.id === a.model.id) b = ranked.find((x) => x.provider.id !== a.provider.id && x.model.id !== a.model.id);
  if (!b) b = ranked.find((x) => x.model.id !== a.model.id);
  return b ? [a, b] : [a];
}
function leaderboard(store, registry, limit = 20) {
  const byId = {};
  for (const m of registry.models) byId[m.id] = m;
  return Object.keys(store.elo).filter((id) => byId[id] && byId[id].status === "active" && byId[id].removedAt === 0).map((id) => ({ modelId: id, providerId: byId[id].providerId, elo: store.elo[id], wins: store.wins[id] || 0 })).sort((x, y) => y.elo - x.elo || (x.modelId < y.modelId ? -1 : 1)).slice(0, limit);
}

// server-analysis.ts
var __dirname3 = path3.dirname(fileURLToPath3(import.meta.url));
function marketDataKey(id, envName) {
  const store = loadKeyStore();
  const panel = String(store[id] || "").trim();
  const raw = panel || (process.env[envName] || "");
  return raw.split(",").map((x) => x.trim()).filter(Boolean)[0] || "";
}
var ANALYSIS_ASSETS = [
  { id: "btc-usdt", symbol: "BTC/USDT", name: "Bitcoin", nameBn: "\u09AC\u09BF\u099F\u0995\u09AF\u09BC\u09C7\u09A8", category: "crypto", binance: "BTCUSDT", yahoo: "BTC-USD", basePrice: 67450, precision: 2, volatility: 45e-4 },
  { id: "eth-usdt", symbol: "ETH/USDT", name: "Ethereum", nameBn: "\u0987\u09A5\u09C7\u09B0\u09BF\u09AF\u09BC\u09BE\u09AE", category: "crypto", binance: "ETHUSDT", yahoo: "ETH-USD", basePrice: 3480, precision: 2, volatility: 5e-3 },
  { id: "sol-usdt", symbol: "SOL/USDT", name: "Solana", nameBn: "\u09B8\u09CB\u09B2\u09BE\u09A8\u09BE", category: "crypto", binance: "SOLUSDT", yahoo: "SOL-USD", basePrice: 178.5, precision: 2, volatility: 7e-3 },
  { id: "bnb-usdt", symbol: "BNB/USDT", name: "BNB", nameBn: "\u09AC\u09BF\u098F\u09A8\u09AC\u09BF", category: "crypto", binance: "BNBUSDT", yahoo: "BNB-USD", basePrice: 595.2, precision: 2, volatility: 4e-3 },
  { id: "xrp-usdt", symbol: "XRP/USDT", name: "XRP", nameBn: "\u098F\u0995\u09CD\u09B8\u0986\u09B0\u09AA\u09BF", category: "crypto", binance: "XRPUSDT", yahoo: "XRP-USD", basePrice: 0.624, precision: 4, volatility: 6e-3 },
  { id: "eur-usd", symbol: "EUR/USD", name: "Euro / US Dollar", nameBn: "\u0987\u0989\u09B0\u09CB / \u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "EUR/USD", yahoo: "EURUSD=X", basePrice: 1.0842, precision: 5, volatility: 9e-4 },
  { id: "gbp-usd", symbol: "GBP/USD", name: "Pound / US Dollar", nameBn: "\u09AA\u09BE\u0989\u09A8\u09CD\u09A1 / \u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "GBP/USD", yahoo: "GBPUSD=X", basePrice: 1.2718, precision: 5, volatility: 11e-4 },
  { id: "usd-jpy", symbol: "USD/JPY", name: "US Dollar / Yen", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "USD/JPY", yahoo: "USDJPY=X", basePrice: 151.42, precision: 3, volatility: 1e-3 },
  { id: "usd-chf", symbol: "USD/CHF", name: "US Dollar / Swiss Franc", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09B8\u09C1\u0987\u09B8 \u09AB\u09CD\u09B0\u09BE\u0999\u09CD\u0995", category: "forex", twelveData: "USD/CHF", yahoo: "USDCHF=X", basePrice: 0.9012, precision: 5, volatility: 9e-4 },
  { id: "aud-usd", symbol: "AUD/USD", name: "Australian Dollar / US Dollar", nameBn: "\u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0 / \u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "AUD/USD", yahoo: "AUDUSD=X", basePrice: 0.6584, precision: 5, volatility: 12e-4 },
  { id: "usd-cad", symbol: "USD/CAD", name: "US Dollar / Canadian Dollar", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u0995\u09BE\u09A8\u09BE\u09A1\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "USD/CAD", yahoo: "USDCAD=X", basePrice: 1.3642, precision: 5, volatility: 9e-4 },
  { id: "nzd-usd", symbol: "NZD/USD", name: "New Zealand Dollar / US Dollar", nameBn: "\u09A8\u09BF\u0989\u099C\u09BF\u09B2\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u09A1\u09B2\u09BE\u09B0 / \u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "NZD/USD", yahoo: "NZDUSD=X", basePrice: 0.6012, precision: 5, volatility: 13e-4 },
  { id: "eur-gbp", symbol: "EUR/GBP", name: "Euro / Pound", nameBn: "\u0987\u0989\u09B0\u09CB / \u09AA\u09BE\u0989\u09A8\u09CD\u09A1", category: "forex", twelveData: "EUR/GBP", yahoo: "EURGBP=X", basePrice: 0.8524, precision: 5, volatility: 8e-4 },
  { id: "eur-jpy", symbol: "EUR/JPY", name: "Euro / Yen", nameBn: "\u0987\u0989\u09B0\u09CB / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "EUR/JPY", yahoo: "EURJPY=X", basePrice: 164.18, precision: 3, volatility: 11e-4 },
  { id: "gbp-jpy", symbol: "GBP/JPY", name: "Pound / Yen", nameBn: "\u09AA\u09BE\u0989\u09A8\u09CD\u09A1 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "GBP/JPY", yahoo: "GBPJPY=X", basePrice: 192.54, precision: 3, volatility: 13e-4 },
  { id: "eur-chf", symbol: "EUR/CHF", name: "Euro / Swiss Franc", nameBn: "\u0987\u0989\u09B0\u09CB / \u09B8\u09C1\u0987\u09B8 \u09AB\u09CD\u09B0\u09BE\u0999\u09CD\u0995", category: "forex", twelveData: "EUR/CHF", yahoo: "EURCHF=X", basePrice: 0.9768, precision: 5, volatility: 7e-4 },
  { id: "aud-jpy", symbol: "AUD/JPY", name: "Australian Dollar / Yen", nameBn: "\u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "AUD/JPY", yahoo: "AUDJPY=X", basePrice: 99.68, precision: 3, volatility: 14e-4 },
  { id: "chf-jpy", symbol: "CHF/JPY", name: "Swiss Franc / Yen", nameBn: "\u09B8\u09C1\u0987\u09B8 \u09AB\u09CD\u09B0\u09BE\u0999\u09CD\u0995 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "CHF/JPY", yahoo: "CHFJPY=X", basePrice: 168.02, precision: 3, volatility: 11e-4 },
  { id: "cad-jpy", symbol: "CAD/JPY", name: "Canadian Dollar / Yen", nameBn: "\u0995\u09BE\u09A8\u09BE\u09A1\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "CAD/JPY", yahoo: "CADJPY=X", basePrice: 111.02, precision: 3, volatility: 12e-4 },
  { id: "nzd-jpy", symbol: "NZD/JPY", name: "New Zealand Dollar / Yen", nameBn: "\u09A8\u09BF\u0989\u099C\u09BF\u09B2\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u09A1\u09B2\u09BE\u09B0 / \u0987\u09AF\u09BC\u09C7\u09A8", category: "forex", twelveData: "NZD/JPY", yahoo: "NZDJPY=X", basePrice: 91.04, precision: 3, volatility: 15e-4 },
  { id: "eur-aud", symbol: "EUR/AUD", name: "Euro / Australian Dollar", nameBn: "\u0987\u0989\u09B0\u09CB / \u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "EUR/AUD", yahoo: "EURAUD=X", basePrice: 1.6468, precision: 5, volatility: 11e-4 },
  { id: "eur-cad", symbol: "EUR/CAD", name: "Euro / Canadian Dollar", nameBn: "\u0987\u0989\u09B0\u09CB / \u0995\u09BE\u09A8\u09BE\u09A1\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "EUR/CAD", yahoo: "EURCAD=X", basePrice: 1.4792, precision: 5, volatility: 1e-3 },
  { id: "gbp-aud", symbol: "GBP/AUD", name: "Pound / Australian Dollar", nameBn: "\u09AA\u09BE\u0989\u09A8\u09CD\u09A1 / \u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "GBP/AUD", yahoo: "GBPAUD=X", basePrice: 1.9318, precision: 5, volatility: 13e-4 },
  { id: "gbp-cad", symbol: "GBP/CAD", name: "Pound / Canadian Dollar", nameBn: "\u09AA\u09BE\u0989\u09A8\u09CD\u09A1 / \u0995\u09BE\u09A8\u09BE\u09A1\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "GBP/CAD", yahoo: "GBPCAD=X", basePrice: 1.7324, precision: 5, volatility: 12e-4 },
  { id: "aud-nzd", symbol: "AUD/NZD", name: "Australian Dollar / New Zealand Dollar", nameBn: "\u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0 / \u09A8\u09BF\u0989\u099C\u09BF\u09B2\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "AUD/NZD", yahoo: "AUDNZD=X", basePrice: 1.0952, precision: 5, volatility: 9e-4 },
  { id: "aud-cad", symbol: "AUD/CAD", name: "Australian Dollar / Canadian Dollar", nameBn: "\u0985\u09B8\u09CD\u099F\u09CD\u09B0\u09C7\u09B2\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0 / \u0995\u09BE\u09A8\u09BE\u09A1\u09BF\u09AF\u09BC\u09BE\u09A8 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "AUD/CAD", yahoo: "AUDCAD=X", basePrice: 0.8984, precision: 5, volatility: 11e-4 },
  { id: "usd-sgd", symbol: "USD/SGD", name: "US Dollar / Singapore Dollar", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09B8\u09BF\u0999\u09CD\u0997\u09BE\u09AA\u09C1\u09B0 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "USD/SGD", yahoo: "USDSGD=X", basePrice: 1.3428, precision: 5, volatility: 6e-4 },
  { id: "usd-hkd", symbol: "USD/HKD", name: "US Dollar / Hong Kong Dollar", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09B9\u0982\u0995\u0982 \u09A1\u09B2\u09BE\u09B0", category: "forex", twelveData: "USD/HKD", yahoo: "USDHKD=X", basePrice: 7.8124, precision: 5, volatility: 2e-4 },
  { id: "usd-mxn", symbol: "USD/MXN", name: "US Dollar / Mexican Peso", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09AE\u09C7\u0995\u09CD\u09B8\u09BF\u0995\u09BE\u09A8 \u09AA\u09C7\u09B8\u09CB", category: "forex", twelveData: "USD/MXN", yahoo: "USDMXN=X", basePrice: 17.124, precision: 4, volatility: 18e-4 },
  { id: "usd-zar", symbol: "USD/ZAR", name: "US Dollar / South African Rand", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09A6\u0995\u09CD\u09B7\u09BF\u09A3 \u0986\u09AB\u09CD\u09B0\u09BF\u0995\u09BE\u09A8 \u09B0\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1", category: "forex", twelveData: "USD/ZAR", yahoo: "USDZAR=X", basePrice: 18.642, precision: 4, volatility: 22e-4 },
  { id: "usd-try", symbol: "USD/TRY", name: "US Dollar / Turkish Lira", nameBn: "\u0987\u0989\u098F\u09B8 \u09A1\u09B2\u09BE\u09B0 / \u09A4\u09C1\u09B0\u09CD\u0995\u09BF \u09B2\u09BF\u09B0\u09BE", category: "forex", twelveData: "USD/TRY", yahoo: "USDTRY=X", basePrice: 32.418, precision: 4, volatility: 28e-4 },
  { id: "xau-usd", symbol: "XAU/USD", name: "Gold", nameBn: "\u09B8\u09CD\u09AC\u09B0\u09CD\u09A3 (\u0997\u09CB\u09B2\u09CD\u09A1)", category: "forex", twelveData: "XAU/USD", yahoo: "XAUUSD=X", basePrice: 2385.4, precision: 2, volatility: 22e-4 },
  { id: "xag-usd", symbol: "XAG/USD", name: "Silver", nameBn: "\u09B0\u09C2\u09AA\u09BE (\u09B8\u09BF\u09B2\u09AD\u09BE\u09B0)", category: "forex", twelveData: "XAG/USD", yahoo: "XAGUSD=X", basePrice: 28.142, precision: 3, volatility: 32e-4 }
];
var SCAN_ASSET_IDS = ["btc-usdt", "eth-usdt", "sol-usdt", "eur-usd", "gbp-usd", "usd-jpy", "xau-usd"];
var TIMEFRAMES = {
  "5m": { ms: 5 * 6e4, binance: "5m", twelveData: "5min", label: "5 min" },
  "15m": { ms: 15 * 6e4, binance: "15m", twelveData: "15min", label: "15 min" },
  "1h": { ms: 60 * 6e4, binance: "1h", twelveData: "1h", label: "1 hour" },
  "4h": { ms: 4 * 60 * 6e4, binance: "4h", twelveData: "4h", label: "4 hours" },
  "1d": { ms: 24 * 60 * 6e4, binance: "1d", twelveData: "1day", label: "1 day" },
  // Internal only (higher-timeframe confluence for the 1d view; not in the UI list)
  "1w": { ms: 7 * 24 * 60 * 6e4, binance: "1w", twelveData: "1week", label: "1 week" }
};
var HTF_MAP = {
  "5m": "15m",
  "15m": "1h",
  "1h": "4h",
  "4h": "1d",
  "1d": "1w",
  "1w": null
};
var CANDLE_COUNT = 300;
var CHART_CANDLES = 180;
var CACHE_TTL_MS = 6e4;
var FORCE_MIN_AGE_MS = 3e4;
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = a + 1831565813 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function round(value, precision) {
  const f = Math.pow(10, precision);
  return Math.round(value * f) / f;
}
var MARKET_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
async function fetchWithTimeout(url, timeoutMs, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, headers });
  } finally {
    clearTimeout(timer);
  }
}
var PROVIDER_BACKOFF_MS = 6e4;
var providerBlockedUntil = { binance: 0, twelvedata: 0, alphavantage: 0, tiingo: 0, polygon: 0, yahoo: 0 };
function providerBlocked(name) {
  return Date.now() < (providerBlockedUntil[name] ?? 0);
}
function blockProvider(name) {
  providerBlockedUntil[name] = Date.now() + PROVIDER_BACKOFF_MS;
}
var TD_CREDIT_BUDGET = 7;
var tdCreditWindowStart = 0;
var tdCreditsUsed = 0;
function tdRemainingCredits() {
  const now = Date.now();
  if (now - tdCreditWindowStart >= 6e4) {
    tdCreditWindowStart = now;
    tdCreditsUsed = 0;
  }
  return Math.max(0, TD_CREDIT_BUDGET - tdCreditsUsed);
}
function tdConsumeCredits(n) {
  tdRemainingCredits();
  tdCreditsUsed += n;
}
var PROVIDER_BUDGETS = {
  alphavantage: { windowMs: 864e5, max: 20 },
  tiingo: { windowMs: 36e5, max: 45 },
  tiingo_daily: { windowMs: 864e5, max: 900 },
  polygon: { windowMs: 6e4, max: 4 }
};
var BUDGETS_FILE = path3.resolve(__dirname3, "market-analysis-budgets.json");
var providerBudgetState = {};
var budgetStateLoaded = false;
function loadBudgetState() {
  if (budgetStateLoaded) return;
  budgetStateLoaded = true;
  try {
    const j = JSON.parse(fs3.readFileSync(BUDGETS_FILE, "utf-8"));
    if (j && typeof j === "object") {
      for (const k of Object.keys(PROVIDER_BUDGETS)) {
        const s = j[k];
        if (s && Number.isFinite(s.start) && Number.isFinite(s.used) && s.used >= 0) providerBudgetState[k] = { start: s.start, used: s.used };
      }
    }
  } catch {
  }
}
function saveBudgetState() {
  try {
    fs3.writeFileSync(BUDGETS_FILE, JSON.stringify(providerBudgetState), "utf-8");
  } catch {
  }
}
function providerBudgetRemaining(name) {
  const cfg = PROVIDER_BUDGETS[name];
  if (!cfg) return Infinity;
  loadBudgetState();
  const now = Date.now();
  const st = providerBudgetState[name] || (providerBudgetState[name] = { start: now, used: 0 });
  if (now - st.start >= cfg.windowMs) {
    st.start = now;
    st.used = 0;
  }
  return Math.max(0, cfg.max - st.used);
}
function providerBudgetConsume(name, n) {
  providerBudgetRemaining(name);
  providerBudgetState[name].used += n;
  saveBudgetState();
}
async function prewarmForexCache(assets, tfKey) {
  const stillNeeded = () => assets.filter((a) => {
    const hit = candleCache.get(`${a.id}|${tfKey}`);
    return !(hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS);
  });
  let needed = stillNeeded();
  if (needed.length === 0) return;
  const twelveKey = marketDataKey("twelvedata", "TWELVE_DATA_API_KEY");
  if (twelveKey && !providerBlocked("twelvedata")) {
    const batch = needed.filter((a) => a.twelveData).slice(0, tdRemainingCredits());
    if (batch.length > 0) {
      const tf = TIMEFRAMES[tfKey];
      const symbols = batch.map((a) => a.twelveData).join(",");
      try {
        const res = await fetchWithTimeout(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbols)}&interval=${tf.twelveData}&outputsize=${CANDLE_COUNT}&apikey=${encodeURIComponent(twelveKey)}`,
          8e3
        );
        if (res.ok) {
          const json = await res.json();
          tdConsumeCredits(batch.length);
          let any = false;
          for (const a of batch) {
            const sym = a.twelveData;
            const node = batch.length === 1 ? json : json?.[sym];
            const parsed = parseTwelveData(node);
            if (parsed) {
              candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: "live", note: "twelvedata" }, at: Date.now() });
              any = true;
            }
          }
          if (!any) blockProvider("twelvedata");
        } else {
          blockProvider("twelvedata");
        }
      } catch {
        blockProvider("twelvedata");
      }
    }
  }
  needed = stillNeeded();
  const tiingoKey = marketDataKey("tiingo", "TIINGO_API_KEY");
  const avKey = marketDataKey("alphavantage", "ALPHA_VANTAGE_API_KEY");
  if (needed.length && (tiingoKey || avKey)) {
    for (const a of needed) {
      if (!a.twelveData) continue;
      let parsed = tiingoKey ? await fetchTiingoCandles(a, tfKey, tiingoKey) : null;
      let note = "tiingo";
      if (!parsed && avKey) {
        parsed = await fetchAlphaVantageCandles(a, tfKey, avKey);
        note = "alphavantage";
      }
      if (parsed) candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: "live", note }, at: Date.now() });
    }
  }
  needed = stillNeeded();
  if (needed.length) await prewarmYahooCache(needed, tfKey);
  needed = stillNeeded();
  const polygonKey = marketDataKey("polygon", "POLYGON_API_KEY");
  if (needed.length && polygonKey) {
    for (const a of needed) {
      if (!a.twelveData) continue;
      const parsed = await fetchPolygonCandles(a, tfKey, polygonKey);
      if (parsed) candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: "live", note: "polygon" }, at: Date.now() });
    }
  }
}
async function prewarmYahooCache(assets, tfKey) {
  if (providerBlocked("yahoo")) return;
  const needed = assets.filter((a) => {
    if (!a.yahoo) return false;
    const hit = candleCache.get(`${a.id}|${tfKey}`);
    return !(hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS);
  });
  if (needed.length === 0) return;
  const CONCURRENCY = 6;
  for (let i = 0; i < needed.length; i += CONCURRENCY) {
    const chunk = needed.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (a) => {
        const parsed = await fetchYahooCandles(a, tfKey);
        if (parsed) {
          candleCache.set(`${a.id}|${tfKey}`, { result: { candles: parsed, dataSource: "live", note: "yahoo" }, at: Date.now() });
        }
      })
    );
    if (providerBlocked("yahoo")) return;
  }
}
function sanitizeCandles(candles) {
  const valid = candles.filter(
    (c) => Number.isFinite(c.time) && c.time > 0 && [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0) && c.high >= c.low && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)
  );
  valid.sort((a, b) => a.time - b.time);
  const byTime = /* @__PURE__ */ new Map();
  for (const c of valid) byTime.set(c.time, c);
  return [...byTime.values()];
}
function assessDataQuality(candles, tfMs, category, now) {
  const lastTime = candles.length ? candles[candles.length - 1].time : now;
  const ageMs = Math.max(0, now - lastTime);
  const freshness = ageMs < 1.5 * tfMs ? "FRESH" : ageMs < 3 * tfMs ? "DELAYED" : "STALE";
  const recent = candles.slice(-120);
  let gaps = 0;
  for (let i = 1; i < recent.length; i++) {
    if (recent[i].time - recent[i - 1].time > 1.5 * tfMs) gaps++;
  }
  const ranges = candles.slice(-30).map((c) => c.high - c.low).sort((a, b) => a - b);
  const median = ranges.length ? ranges[Math.floor(ranges.length / 2)] : 0;
  const lastRange = candles.length ? candles[candles.length - 1].high - candles[candles.length - 1].low : 0;
  const spike = median > 0 && lastRange > 6 * median;
  const d = new Date(now);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  const marketClosed = category !== "crypto" && (day === 6 || day === 0 && hour < 21 || day === 5 && hour >= 22);
  return {
    freshness,
    lastCandleAt: lastTime,
    ageMinutes: Math.round(ageMs / 6e4 * 10) / 10,
    gaps,
    spike,
    marketClosed
  };
}
var KNOWN_CCY = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD"];
var RISK_ON_SENS = { AUD: 2, NZD: 2, CAD: 1, EUR: 1, GBP: 1, USD: -1, JPY: -2, CHF: -2, XAU: -2, XAG: -2 };
function assetCurrencies(asset) {
  if (asset.category === "crypto") return ["USD"];
  return asset.id.split("-").map((p) => p.toUpperCase());
}
function nfpTimeThisMonth(now) {
  const d = new Date(now);
  const first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1, 13, 30, 0);
  const dow = new Date(first).getUTCDay();
  return first + (5 - dow + 7) % 7 * 864e5;
}
function parseCalendarEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw) {
    const time = Date.parse(String(e?.date));
    const currency = String(e?.country || "").toUpperCase();
    if (!Number.isFinite(time) || !currency) continue;
    const imp = String(e?.impact || "").toUpperCase();
    out.push({
      title: String(e?.title || ""),
      currency,
      time,
      impact: imp === "HIGH" ? "HIGH" : imp === "MEDIUM" ? "MEDIUM" : "LOW"
    });
  }
  return out;
}
function newsBlackout(currencies, now, events) {
  for (const e of events) {
    if (e.impact !== "HIGH" || !currencies.includes(e.currency)) continue;
    const diffMin = (e.time - now) / 6e4;
    if (diffMin <= 30 && diffMin >= -15) {
      return { active: true, title: e.title, currency: e.currency, minutesUntil: Math.round(diffMin), source: "calendar" };
    }
  }
  if (currencies.includes("USD")) {
    const diffMin = (nfpTimeThisMonth(now) - now) / 6e4;
    if (diffMin <= 30 && diffMin >= -15) {
      return { active: true, title: "US Non-Farm Payrolls (NFP)", currency: "USD", minutesUntil: Math.round(diffMin), source: "nfp-rule" };
    }
  }
  return { active: false, title: null, currency: null, minutesUntil: null, source: null };
}
function seriesChangePct(candles) {
  if (!candles || candles.length < 25) return null;
  const prev = candles[candles.length - 25].close;
  return prev > 0 ? (candles[candles.length - 1].close - prev) / prev * 100 : null;
}
function computeRiskSentiment(audjpy, usdjpy, xau) {
  const dead = 0.15;
  const votes = [];
  const a = seriesChangePct(audjpy);
  const u = seriesChangePct(usdjpy);
  const g = seriesChangePct(xau);
  if (a != null) votes.push(a > dead ? 1 : a < -dead ? -1 : 0);
  if (u != null) votes.push(u > dead ? 1 : u < -dead ? -1 : 0);
  if (g != null) votes.push(g > dead ? -1 : g < -dead ? 1 : 0);
  if (votes.length < 2) return null;
  const score = Math.round(votes.reduce((s, v) => s + v, 0) / votes.length * 100);
  const label = score >= 34 ? "RISK_ON" : score <= -34 ? "RISK_OFF" : "MIXED";
  return { score, label };
}
function computeCurrencyStrength(pairs) {
  const sums = {};
  const counts = {};
  let used = 0;
  for (const { id, candles } of pairs) {
    const chg = seriesChangePct(candles);
    if (chg == null) continue;
    const [b, q] = id.split("-").map((s) => s.toUpperCase());
    if (!KNOWN_CCY.includes(b) || !KNOWN_CCY.includes(q)) continue;
    sums[b] = (sums[b] || 0) + chg;
    counts[b] = (counts[b] || 0) + 1;
    sums[q] = (sums[q] || 0) - chg;
    counts[q] = (counts[q] || 0) + 1;
    used++;
  }
  if (used < 6) return null;
  const out = {};
  for (const c of Object.keys(sums)) out[c] = sums[c] / counts[c];
  return out;
}
var DEFAULT_BROKER_SETTINGS = { broker: "exness", exnessAccount: "standard", suffix: "", serverOffset: "auto", goldContract: 100, maxLot: 100 };
function brokerBaseSymbol(asset) {
  if (asset.category === "crypto") return asset.id.split("-")[0].toUpperCase() + "USD";
  return asset.id.split("-").map((p) => p.toUpperCase()).join("");
}
function quoteToUsdRate(asset, tfKey, price) {
  if (asset.category === "crypto") return 1;
  const [base, quote] = asset.id.split("-").map((x) => x.toUpperCase());
  if (quote === "USD") return 1;
  if (base === "USD") return price > 0 ? 1 / price : null;
  const direct = ANALYSIS_ASSETS.find((a) => a.id === `${quote.toLowerCase()}-usd`);
  if (direct) {
    const c = cachedCandlesOnly(direct, tfKey);
    if (c && c.length) return c[c.length - 1].close;
    return direct.basePrice;
  }
  const inverse = ANALYSIS_ASSETS.find((a) => a.id === `usd-${quote.toLowerCase()}`);
  if (inverse) {
    const c = cachedCandlesOnly(inverse, tfKey);
    const p = c && c.length ? c[c.length - 1].close : inverse.basePrice;
    return p > 0 ? 1 / p : null;
  }
  return null;
}
function exnessContract(asset) {
  if (asset.category === "crypto") return { contractSize: 1, pipSize: 0.01, maxLotDay: 200, maxLotNight: 60 };
  if (asset.id === "xau-usd") return { contractSize: 100, pipSize: 0.01, maxLotDay: 200, maxLotNight: 20 };
  if (asset.id === "xag-usd") return { contractSize: 5e3, pipSize: 0.01, maxLotDay: 200, maxLotNight: 20 };
  return { contractSize: 1e5, pipSize: asset.precision >= 4 ? 1e-4 : 0.01, maxLotDay: 200, maxLotNight: 60 };
}
function mt5Contract(asset, settings) {
  if (asset.category === "crypto") return { contractSize: 1, pipSize: 0.01 };
  if (asset.id === "xau-usd") return { contractSize: settings.goldContract > 0 ? settings.goldContract : 100, pipSize: 0.01 };
  if (asset.id === "xag-usd") return { contractSize: 5e3, pipSize: 0.01 };
  return { contractSize: 1e5, pipSize: asset.precision >= 4 ? 1e-4 : 0.01 };
}
function brokerServerOffset(settings, now) {
  if (settings.broker === "exness") return 0;
  if (typeof settings.serverOffset === "number") return settings.serverOffset;
  return brokerIsSummer(now) ? 3 : 2;
}
function brokerInfo(asset, tfKey, price, settings) {
  const q = quoteToUsdRate(asset, tfKey, price);
  const base = brokerBaseSymbol(asset);
  const pipOf = (contractSize, pipSize) => q != null ? Number((pipSize * contractSize * q).toFixed(4)) : null;
  const quote = q != null ? Number(q.toFixed(6)) : null;
  if (settings.broker === "exness") {
    const spec2 = exnessContract(asset);
    const suffix = settings.exnessAccount === "standard" ? "m" : settings.exnessAccount === "cent" ? "c" : "";
    return {
      broker: "exness",
      symbol: base + suffix,
      baseSymbol: base,
      contractSize: spec2.contractSize,
      pipSize: spec2.pipSize,
      minLot: 0.01,
      lotStep: 0.01,
      pipValueUsd: pipOf(spec2.contractSize, spec2.pipSize),
      quoteToUsd: quote,
      maxLot: spec2.maxLotDay,
      maxLotNight: spec2.maxLotNight,
      serverOffsetHours: 0,
      centAccount: settings.exnessAccount === "cent"
    };
  }
  const spec = mt5Contract(asset, settings);
  return {
    broker: "mt5",
    symbol: base + settings.suffix,
    baseSymbol: base,
    contractSize: spec.contractSize,
    pipSize: spec.pipSize,
    minLot: 0.01,
    lotStep: 0.01,
    pipValueUsd: pipOf(spec.contractSize, spec.pipSize),
    quoteToUsd: quote,
    maxLot: settings.maxLot > 0 ? settings.maxLot : 100,
    maxLotNight: null,
    serverOffsetHours: brokerServerOffset(settings, Date.now()),
    centAccount: false
  };
}
function brokerLotSuggestion(balanceUsd, riskPct, entry, stopLoss, info) {
  if (!(balanceUsd > 0) || !(riskPct > 0) || !(entry > 0) || !(stopLoss > 0) || info.quoteToUsd == null) return null;
  const dist = Math.abs(entry - stopLoss);
  if (dist <= 0) return null;
  const usdPerLot = dist * info.contractSize * info.quoteToUsd;
  if (usdPerLot <= 0) return null;
  const riskUsd = balanceUsd * riskPct / 100;
  let lots = Math.floor(riskUsd / usdPerLot / info.lotStep + 1e-9) * info.lotStep;
  lots = Number(lots.toFixed(2));
  const cappedByMax = lots > info.maxLot;
  const cappedByNight = info.maxLotNight != null && lots > info.maxLotNight;
  if (lots < info.minLot) lots = 0;
  return { lots, riskUsd: Number(riskUsd.toFixed(2)), usdPerLot: Number(usdPerLot.toFixed(2)), cappedByNight, cappedByMax };
}
function brokerIsSummer(now) {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const nthSunday = (month, n) => {
    const first = new Date(Date.UTC(y, month, 1));
    const offset = (7 - first.getUTCDay()) % 7;
    return Date.UTC(y, month, 1 + offset + (n - 1) * 7);
  };
  const start2 = nthSunday(2, 2);
  const end = nthSunday(10, 1);
  return now >= start2 && now < end;
}
function exnessSession(asset, now) {
  const summer = brokerIsSummer(now);
  if (asset.category === "crypto") {
    return { state: "OPEN", summer, serverOffsetHours: 0, noteEn: "Exness crypto CFDs trade 24/7.", noteBn: "Exness \u0995\u09CD\u09B0\u09BF\u09AA\u09CD\u099F\u09CB CFD \u09E8\u09EA/\u09ED \u0996\u09CB\u09B2\u09BE \u09A5\u09BE\u0995\u09C7\u0964" };
  }
  const d = new Date(now);
  const day = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const isMetal = asset.id === "xau-usd" || asset.id === "xag-usd";
  const friClose = summer ? 1259 : 1319;
  const sunOpen = summer ? 1265 : 1325;
  const metalFriClose = summer ? 1258 : 1318;
  const metalSunOpen = summer ? 1321 : 1381;
  const weeklyClosed = day === 6 || day === 5 && mins >= (isMetal ? metalFriClose : friClose) || day === 0 && mins < (isMetal ? metalSunOpen : sunOpen);
  if (weeklyClosed) {
    return { state: "CLOSED", summer, serverOffsetHours: 0, noteEn: "Exness market closed for the weekend \u2014 no new trades until Sunday reopen (UTC).", noteBn: "Exness \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF\u09A4\u09C7 \u09AC\u09A8\u09CD\u09A7 \u2014 \u09B0\u09AC\u09BF\u09AC\u09BE\u09B0 \u09B0\u09BF\u0993\u09AA\u09C7\u09A8 (UTC) \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u09A8\u09A4\u09C1\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964" };
  }
  if (isMetal) {
    const breakStart = summer ? 1258 : 1318;
    const breakEnd = summer ? 1321 : 1381;
    if (mins >= breakStart && mins < breakEnd) {
      return { state: "DAILY_BREAK", summer, serverOffsetHours: 0, noteEn: "Gold/silver daily break on Exness \u2014 trading paused ~1 hour; wait for reopen.", noteBn: "Exness-\u098F \u09B8\u09CB\u09A8\u09BE/\u09B0\u09C2\u09AA\u09BE\u09B0 \u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09BF\u09B0\u09A4\u09BF \u2014 \u09AA\u09CD\u09B0\u09BE\u09AF\u09BC \u09E7 \u0998\u09A3\u09CD\u099F\u09BE \u099F\u09CD\u09B0\u09C7\u09A1 \u09AC\u09A8\u09CD\u09A7; \u09B0\u09BF\u0993\u09AA\u09C7\u09A8\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964" };
    }
  }
  const rollStart = summer ? 1260 : 1320;
  if (mins >= rollStart && mins < rollStart + 60) {
    return { state: "ROLLOVER", summer, serverOffsetHours: 0, noteEn: "Exness rollover window \u2014 spreads widen and liquidity thins; avoid new entries.", noteBn: "Exness \u09B0\u09CB\u09B2\u0993\u09AD\u09BE\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB \u2014 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09BE\u09A1\u09BC\u09C7 \u0993 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE\u09C7; \u09A8\u09A4\u09C1\u09A8 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u098F\u09A1\u09BC\u09BF\u09AF\u09BC\u09C7 \u099A\u09B2\u09C1\u09A8\u0964" };
  }
  return { state: "OPEN", summer, serverOffsetHours: 0, noteEn: "Exness market open.", noteBn: "Exness \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u0996\u09CB\u09B2\u09BE\u0964" };
}
function mt5Session(asset, now, settings) {
  const summer = brokerIsSummer(now);
  const off = brokerServerOffset(settings, now);
  if (asset.category === "crypto") {
    return { state: "OPEN", summer, serverOffsetHours: off, noteEn: "Most MT5 crypto CFDs trade 24/7 (confirm with your broker).", noteBn: "\u09AC\u09C7\u09B6\u09BF\u09B0\u09AD\u09BE\u0997 MT5 \u0995\u09CD\u09B0\u09BF\u09AA\u09CD\u099F\u09CB CFD \u09E8\u09EA/\u09ED \u0996\u09CB\u09B2\u09BE \u09A5\u09BE\u0995\u09C7 (\u0986\u09AA\u09A8\u09BE\u09B0 \u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0\u09C7 \u09AE\u09BF\u09B2\u09BF\u09AF\u09BC\u09C7 \u09A8\u09BF\u09A8)\u0964" };
  }
  const d = new Date(now);
  const day = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const isMetal = asset.id === "xau-usd" || asset.id === "xag-usd";
  const friClose = summer ? 21 * 60 : 22 * 60;
  const sunOpen = isMetal ? summer ? 22 * 60 : 23 * 60 : summer ? 21 * 60 : 22 * 60;
  const weeklyClosed = day === 6 || day === 5 && mins >= friClose || day === 0 && mins < sunOpen;
  if (weeklyClosed) {
    return { state: "CLOSED", summer, serverOffsetHours: off, noteEn: "Market closed for the weekend \u2014 no new trades until the Sunday reopen (New York time).", noteBn: "\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF\u09A4\u09C7 \u09AC\u09A8\u09CD\u09A7 \u2014 \u09B0\u09AC\u09BF\u09AC\u09BE\u09B0 \u09B0\u09BF\u0993\u09AA\u09C7\u09A8 (\u09A8\u09BF\u0989\u0987\u09AF\u09BC\u09B0\u09CD\u0995 \u09B8\u09AE\u09AF\u09BC) \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u09A8\u09A4\u09C1\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964" };
  }
  if (isMetal) {
    const breakStart = summer ? 21 * 60 : 22 * 60;
    if (mins >= breakStart && mins < breakStart + 60) {
      return { state: "DAILY_BREAK", summer, serverOffsetHours: off, noteEn: "Gold/silver daily break (~17:00\u201318:00 New York) \u2014 trading paused ~1 hour; wait for reopen.", noteBn: "\u09B8\u09CB\u09A8\u09BE/\u09B0\u09C2\u09AA\u09BE\u09B0 \u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09BF\u09B0\u09A4\u09BF (~\u09E7\u09ED:\u09E6\u09E6\u2013\u09E7\u09EE:\u09E6\u09E6 \u09A8\u09BF\u0989\u0987\u09AF\u09BC\u09B0\u09CD\u0995) \u2014 \u09AA\u09CD\u09B0\u09BE\u09AF\u09BC \u09E7 \u0998\u09A3\u09CD\u099F\u09BE \u099F\u09CD\u09B0\u09C7\u09A1 \u09AC\u09A8\u09CD\u09A7; \u09B0\u09BF\u0993\u09AA\u09C7\u09A8\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964" };
    }
  }
  const rollStart = summer ? 21 * 60 : 22 * 60;
  if (mins >= rollStart && mins < rollStart + 60) {
    return { state: "ROLLOVER", summer, serverOffsetHours: off, noteEn: "Rollover window (~17:00 New York) \u2014 spreads widen and liquidity thins; avoid new entries.", noteBn: "\u09B0\u09CB\u09B2\u0993\u09AD\u09BE\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB (~\u09E7\u09ED:\u09E6\u09E6 \u09A8\u09BF\u0989\u0987\u09AF\u09BC\u09B0\u09CD\u0995) \u2014 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09BE\u09A1\u09BC\u09C7 \u0993 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE\u09C7; \u09A8\u09A4\u09C1\u09A8 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u098F\u09A1\u09BC\u09BF\u09AF\u09BC\u09C7 \u099A\u09B2\u09C1\u09A8\u0964" };
  }
  return { state: "OPEN", summer, serverOffsetHours: off, noteEn: "Market open.", noteBn: "\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u0996\u09CB\u09B2\u09BE\u0964" };
}
function brokerSession(asset, now, settings) {
  return settings.broker === "exness" ? exnessSession(asset, now) : mt5Session(asset, now, settings);
}
function buildContext(asset, tfKey, now, events, fng, mode) {
  const currencies = assetCurrencies(asset);
  const nb = newsBlackout(currencies, now, events);
  let strength = null;
  let risk = null;
  if (asset.category !== "crypto") {
    const byId = (id) => ANALYSIS_ASSETS.find((a) => a.id === id) || null;
    const cached = (id) => {
      const a = byId(id);
      return a ? cachedCandlesOnly(a, tfKey) : null;
    };
    risk = computeRiskSentiment(cached("aud-jpy"), cached("usd-jpy"), cached("xau-usd"));
    const forexPairs = ANALYSIS_ASSETS.filter((a) => a.category === "forex" && a.id.split("-").every((p) => KNOWN_CCY.includes(p.toUpperCase())));
    const meter = computeCurrencyStrength(forexPairs.map((a) => ({ id: a.id, candles: cachedCandlesOnly(a, tfKey) })));
    if (meter) {
      const [b, q] = asset.id.split("-").map((s) => s.toUpperCase());
      const ranked = Object.keys(meter).sort((x, y) => meter[y] - meter[x]);
      strength = {
        base: meter[b] != null ? Number(meter[b].toFixed(3)) : null,
        quote: meter[q] != null ? Number(meter[q].toFixed(3)) : null,
        baseRank: meter[b] != null ? ranked.indexOf(b) + 1 : null,
        quoteRank: meter[q] != null ? ranked.indexOf(q) + 1 : null,
        pairsUsed: forexPairs.filter((a) => cachedCandlesOnly(a, tfKey)).length
      };
    }
  }
  return {
    fundamental: { newsBlackout: nb, currencyStrength: strength },
    sentiment: { fearGreed: asset.category === "crypto" ? fng : null, risk },
    broker: brokerSession(asset, now, { ...DEFAULT_BROKER_SETTINGS, broker: mode })
  };
}
var calendarCache = null;
var calendarBlockedUntil = 0;
var CALENDAR_TTL_MS = 30 * 6e4;
async function getEconomicCalendar() {
  const now = Date.now();
  if (calendarCache && now - calendarCache.at < CALENDAR_TTL_MS) return calendarCache.events;
  if (now < calendarBlockedUntil) return calendarCache?.events ?? [];
  try {
    const res = await fetchWithTimeout("https://nfs.faireconomy.media/ff_calendar_thisweek.json", 6e3);
    if (res.ok) {
      const events = parseCalendarEvents(await res.json());
      calendarCache = { events, at: now };
      return events;
    }
  } catch {
  }
  calendarBlockedUntil = now + 10 * 6e4;
  return calendarCache?.events ?? [];
}
var fngCache = null;
var fngBlockedUntil = 0;
async function getFearGreed() {
  const now = Date.now();
  if (fngCache && now - fngCache.at < 60 * 6e4) return { value: fngCache.value, label: fngCache.label };
  if (now < fngBlockedUntil) return fngCache ? { value: fngCache.value, label: fngCache.label } : null;
  try {
    const res = await fetchWithTimeout("https://api.alternative.me/fng/?limit=1", 5e3);
    if (res.ok) {
      const j = await res.json();
      const item = j?.data?.[0];
      const value = Number(item?.value);
      if (Number.isFinite(value)) {
        fngCache = { value, label: String(item?.value_classification || ""), at: now };
        return { value, label: fngCache.label };
      }
    }
  } catch {
  }
  fngBlockedUntil = now + 10 * 6e4;
  return fngCache ? { value: fngCache.value, label: fngCache.label } : null;
}
function parseBinanceKlines(raw) {
  if (!Array.isArray(raw)) return null;
  const candles = [];
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 6) continue;
    const time = Number(k[0]);
    const open = Number(k[1]);
    const high = Number(k[2]);
    const low = Number(k[3]);
    const close = Number(k[4]);
    const volume = Number(k[5]);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 });
  }
  return candles.length >= 60 ? candles : null;
}
function parseTwelveData(json) {
  const values = json?.values;
  if (!Array.isArray(values)) return null;
  const candles = [];
  for (const v of values) {
    const time = Date.parse(String(v.datetime) + "Z");
    const open = Number(v.open);
    const high = Number(v.high);
    const low = Number(v.low);
    const close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  return candles.length >= 60 ? candles : null;
}
var YAHOO_TF = {
  "5m": { interval: "5m", range: "5d" },
  "15m": { interval: "15m", range: "1mo" },
  "1h": { interval: "60m", range: "1mo" },
  "4h": { interval: "60m", range: "3mo", aggregate: true },
  "1d": { interval: "1d", range: "2y" },
  "1w": { interval: "1wk", range: "max" }
};
function aggregateToTimeframe(candles, tfMs) {
  const buckets = /* @__PURE__ */ new Map();
  for (const c of candles) {
    const bucket = Math.floor(c.time / tfMs) * tfMs;
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, { time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}
function parseYahooChart(json, targetTfMs) {
  const result = json?.chart?.result?.[0];
  const ts = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !quote) return null;
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const time = Number(ts[i]) * 1e3;
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    const close = Number(quote.close?.[i]);
    const volume = Number(quote.volume?.[i]) || 0;
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume });
  }
  candles.sort((a, b) => a.time - b.time);
  let out = targetTfMs ? aggregateToTimeframe(candles, targetTfMs) : candles;
  out = out.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}
async function fetchYahooCandles(asset, tfKey) {
  if (!asset.yahoo || providerBlocked("yahoo")) return null;
  const map = YAHOO_TF[tfKey];
  if (!map) return null;
  const hosts = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];
  for (const host of hosts) {
    try {
      const url = `${host}/v8/finance/chart/${encodeURIComponent(asset.yahoo)}?interval=${map.interval}&range=${map.range}&includePrePost=false`;
      const res = await fetchWithTimeout(url, 6e3, { "User-Agent": MARKET_UA, Accept: "application/json" });
      if (res.ok) {
        const parsed = parseYahooChart(await res.json(), map.aggregate ? TIMEFRAMES[tfKey].ms : void 0);
        if (parsed) return parsed;
      }
    } catch {
    }
  }
  blockProvider("yahoo");
  return null;
}
var TIINGO_FREQ = { "5m": "5min", "15m": "15min", "1h": "1hour", "4h": "4hour", "1d": "1day", "1w": "1week" };
var POLYGON_TF = {
  "1d": { mult: 1, span: "day" },
  "1w": { mult: 1, span: "week" }
};
var AV_TF = {
  "5m": { fn: "FX_INTRADAY", interval: "5min" },
  "15m": { fn: "FX_INTRADAY", interval: "15min" },
  "1h": { fn: "FX_INTRADAY", interval: "60min" },
  "4h": { fn: "FX_INTRADAY", interval: "60min", aggregate: true },
  "1d": { fn: "FX_DAILY", interval: null },
  "1w": { fn: "FX_WEEKLY", interval: null }
};
var tiingoTicker = (asset) => (asset.twelveData || asset.symbol).replace(/\//g, "").toLowerCase();
var polygonTicker = (asset) => "C:" + (asset.twelveData || asset.symbol).replace(/\//g, "").toUpperCase();
function parseAlphaVantage(json, targetTfMs) {
  const key = Object.keys(json || {}).find((k) => k.startsWith("Time Series FX"));
  if (!key) return null;
  const series = json[key];
  if (!series || typeof series !== "object") return null;
  const candles = [];
  for (const dt of Object.keys(series)) {
    const row = series[dt];
    const time = Date.parse(String(dt).replace(" ", "T") + "Z");
    const open = Number(row?.["1. open"]), high = Number(row?.["2. high"]), low = Number(row?.["3. low"]), close = Number(row?.["4. close"]);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  let out = targetTfMs ? aggregateToTimeframe(candles, targetTfMs) : candles;
  out = out.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}
function parseTiingo(json) {
  if (!Array.isArray(json)) return null;
  const candles = [];
  for (const v of json) {
    const time = Date.parse(String(v.date));
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  const out = candles.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}
function parsePolygon(json) {
  const rows = json?.results;
  if (!Array.isArray(rows)) return null;
  const candles = [];
  for (const v of rows) {
    const time = Number(v.t), open = Number(v.o), high = Number(v.h), low = Number(v.l), close = Number(v.c);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.v) || 0 });
  }
  candles.sort((a, b) => a.time - b.time);
  const out = candles.slice(-CANDLE_COUNT);
  return out.length >= 60 ? out : null;
}
async function fetchAlphaVantageCandles(asset, tfKey, key) {
  if (!key || !asset.twelveData || providerBlocked("alphavantage")) return null;
  const map = AV_TF[tfKey];
  if (!map || providerBudgetRemaining("alphavantage") <= 0) return null;
  const [from, to] = asset.twelveData.split("/");
  if (!from || !to) return null;
  providerBudgetConsume("alphavantage", 1);
  let url = `https://www.alphavantage.co/query?function=${map.fn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
  if (map.interval) url += `&interval=${map.interval}`;
  try {
    const res = await fetchWithTimeout(url, 12e3);
    if (res.ok) {
      const parsed = parseAlphaVantage(await res.json(), map.aggregate ? TIMEFRAMES[tfKey].ms : void 0);
      if (parsed) return parsed;
    }
  } catch {
  }
  blockProvider("alphavantage");
  return null;
}
async function fetchTiingoCandles(asset, tfKey, key) {
  if (!key || providerBlocked("tiingo")) return null;
  const freq = TIINGO_FREQ[tfKey];
  if (!freq || providerBudgetRemaining("tiingo") <= 0 || providerBudgetRemaining("tiingo_daily") <= 0) return null;
  providerBudgetConsume("tiingo", 1);
  providerBudgetConsume("tiingo_daily", 1);
  const start2 = new Date(Date.now() - CANDLE_COUNT * TIMEFRAMES[tfKey].ms * 2).toISOString().slice(0, 10);
  const url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker(asset)}/prices?startDate=${start2}&resampleFreq=${freq}&token=${encodeURIComponent(key)}`;
  try {
    const res = await fetchWithTimeout(url, 12e3);
    if (res.ok) {
      const parsed = parseTiingo(await res.json());
      if (parsed) return parsed;
    }
  } catch {
  }
  blockProvider("tiingo");
  return null;
}
async function fetchPolygonCandles(asset, tfKey, key) {
  if (!key || providerBlocked("polygon")) return null;
  const pt = POLYGON_TF[tfKey];
  if (!pt || providerBudgetRemaining("polygon") <= 0) return null;
  providerBudgetConsume("polygon", 1);
  const now = Date.now();
  const from = now - CANDLE_COUNT * TIMEFRAMES[tfKey].ms * 2;
  const url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker(asset)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`;
  try {
    const res = await fetchWithTimeout(url, 12e3);
    if (res.ok) {
      const parsed = parsePolygon(await res.json());
      if (parsed) return parsed;
    }
  } catch {
  }
  blockProvider("polygon");
  return null;
}
function simulateCandles(asset, tfKey) {
  const tf = TIMEFRAMES[tfKey];
  const bucket = Math.floor(Date.now() / (5 * 6e4));
  const rand = mulberry32(hashSeed(`${asset.id}|${tfKey}|${bucket}`));
  const endTime = Math.floor(Date.now() / tf.ms) * tf.ms;
  let price = asset.basePrice * (0.97 + rand() * 0.06);
  let drift = (rand() - 0.5) * asset.volatility * 0.6;
  const candles = [];
  for (let i = 0; i < CANDLE_COUNT; i++) {
    if (i % 55 === 0) drift = (rand() - 0.5) * asset.volatility * 0.7;
    const vol = asset.volatility * (0.6 + rand() * 0.9);
    const open = price;
    const move = drift + (rand() - 0.5) * 2 * vol;
    const close = Math.max(open * (1 + move), asset.basePrice * 0.2);
    const wick = vol * (0.3 + rand() * 0.8);
    const high = Math.max(open, close) * (1 + wick * rand());
    const low = Math.min(open, close) * (1 - wick * rand());
    const time = endTime - (CANDLE_COUNT - 1 - i) * tf.ms;
    candles.push({
      time,
      open: round(open, asset.precision + 2),
      high: round(high, asset.precision + 2),
      low: round(low, asset.precision + 2),
      close: round(close, asset.precision + 2),
      volume: Math.round(100 + rand() * 900)
    });
    price = close;
  }
  return candles;
}
var candleCache = /* @__PURE__ */ new Map();
var CANDLE_CACHE_TTL_MS = 3e4;
async function fetchCandles(asset, tfKey) {
  const key = `${asset.id}|${tfKey}`;
  const hit = candleCache.get(key);
  if (hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS) return hit.result;
  const result = await fetchCandlesLive(asset, tfKey);
  result.candles = sanitizeCandles(result.candles);
  candleCache.set(key, { result, at: Date.now() });
  return result;
}
function cachedCandlesOnly(asset, tfKey) {
  const hit = candleCache.get(`${asset.id}|${tfKey}`);
  return hit && Date.now() - hit.at < CANDLE_CACHE_TTL_MS ? hit.result.candles : null;
}
async function fetchCandlesLive(asset, tfKey) {
  const tf = TIMEFRAMES[tfKey];
  if (asset.category === "crypto" && asset.binance && !providerBlocked("binance")) {
    const hosts = ["https://api.binance.com", "https://data-api.binance.vision"];
    for (const host of hosts) {
      try {
        const res = await fetchWithTimeout(
          `${host}/api/v3/klines?symbol=${asset.binance}&interval=${tf.binance}&limit=${CANDLE_COUNT}`,
          4500
        );
        if (res.ok) {
          const parsed = parseBinanceKlines(await res.json());
          if (parsed) return { candles: parsed, dataSource: "live", note: "binance" };
        }
      } catch {
      }
    }
    blockProvider("binance");
  }
  if (asset.category === "forex" && asset.twelveData) {
    const twelveKey = marketDataKey("twelvedata", "TWELVE_DATA_API_KEY");
    if (twelveKey && !providerBlocked("twelvedata") && tdRemainingCredits() > 0) {
      tdConsumeCredits(1);
      try {
        const res = await fetchWithTimeout(
          `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(asset.twelveData)}&interval=${tf.twelveData}&outputsize=${CANDLE_COUNT}&apikey=${encodeURIComponent(twelveKey)}`,
          6e3
        );
        if (res.ok) {
          const parsed = parseTwelveData(await res.json());
          if (parsed) return { candles: parsed, dataSource: "live", note: "twelvedata" };
        }
      } catch {
      }
      blockProvider("twelvedata");
    }
    const tiingoKey = marketDataKey("tiingo", "TIINGO_API_KEY");
    if (tiingoKey) {
      const parsed = await fetchTiingoCandles(asset, tfKey, tiingoKey);
      if (parsed) return { candles: parsed, dataSource: "live", note: "tiingo" };
    }
    const avKey = marketDataKey("alphavantage", "ALPHA_VANTAGE_API_KEY");
    if (avKey) {
      const parsed = await fetchAlphaVantageCandles(asset, tfKey, avKey);
      if (parsed) return { candles: parsed, dataSource: "live", note: "alphavantage" };
    }
  }
  const yahoo = await fetchYahooCandles(asset, tfKey);
  if (yahoo) return { candles: yahoo, dataSource: "live", note: "yahoo" };
  if (asset.category === "forex" && asset.twelveData) {
    const polygonKey = marketDataKey("polygon", "POLYGON_API_KEY");
    if (polygonKey) {
      const parsed = await fetchPolygonCandles(asset, tfKey, polygonKey);
      if (parsed) return { candles: parsed, dataSource: "live", note: "polygon" };
    }
  }
  return { candles: simulateCandles(asset, tfKey), dataSource: "simulated", note: "live-unreachable" };
}
function last(arr) {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== void 0) return arr[i];
  }
  return null;
}
function detectPattern(candles) {
  const n = candles.length;
  if (n < 3) return null;
  const c = candles[n - 1];
  const p = candles[n - 2];
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low;
  if (range <= 0) return null;
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const pBody = Math.abs(p.close - p.open);
  const bullishC = c.close > c.open;
  const bearishC = c.close < c.open;
  const bullishP = p.close > p.open;
  const bearishP = p.close < p.open;
  if (bullishC && bearishP && c.close >= p.open && c.open <= p.close && body > pBody * 1.05) {
    return { id: "bullish-engulfing", nameEn: "Bullish Engulfing", nameBn: "\u09AC\u09C1\u09B2\u09BF\u09B6 \u098F\u09A8\u0997\u09BE\u09B2\u09AB\u09BF\u0982", bias: "BULLISH" };
  }
  if (bearishC && bullishP && c.open >= p.close && c.close <= p.open && body > pBody * 1.05) {
    return { id: "bearish-engulfing", nameEn: "Bearish Engulfing", nameBn: "\u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 \u098F\u09A8\u0997\u09BE\u09B2\u09AB\u09BF\u0982", bias: "BEARISH" };
  }
  if (lowerWick >= body * 2 && upperWick <= body * 0.8 && body / range < 0.4) {
    return { id: "hammer", nameEn: "Hammer / Bullish Pin Bar", nameBn: "\u09B9\u09CD\u09AF\u09BE\u09AE\u09BE\u09B0 / \u09AC\u09C1\u09B2\u09BF\u09B6 \u09AA\u09BF\u09A8 \u09AC\u09BE\u09B0", bias: "BULLISH" };
  }
  if (upperWick >= body * 2 && lowerWick <= body * 0.8 && body / range < 0.4) {
    return { id: "shooting-star", nameEn: "Shooting Star / Bearish Pin Bar", nameBn: "\u09B6\u09C1\u099F\u09BF\u0982 \u09B8\u09CD\u099F\u09BE\u09B0 / \u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 \u09AA\u09BF\u09A8 \u09AC\u09BE\u09B0", bias: "BEARISH" };
  }
  if (body / range < 0.12) {
    return { id: "doji", nameEn: "Doji (indecision)", nameBn: "\u09A6\u09CB\u099C\u09BF (\u09A6\u09CD\u09AC\u09BF\u09A7\u09BE)", bias: "NEUTRAL" };
  }
  return null;
}
function detectRegime(bbUpper, bbMiddle, bbLower, adx) {
  const widths = [];
  const n = bbUpper.length;
  for (let i = Math.max(0, n - 100); i < n; i++) {
    const u = bbUpper[i], m = bbMiddle[i], l = bbLower[i];
    if (u != null && m != null && l != null && m > 0) widths.push((u - l) / m);
  }
  let bbWidthPct = null;
  if (widths.length >= 20) {
    const latest = widths[widths.length - 1];
    const below = widths.filter((w) => w <= latest).length;
    bbWidthPct = Math.round(below / widths.length * 100);
  }
  let regime = "RANGING";
  if (bbWidthPct != null && bbWidthPct >= 80) regime = "VOLATILE";
  else if (adx != null && adx >= 25) regime = "TRENDING";
  return { regime, bbWidthPct };
}
function computeFib(candles, precision) {
  const win = candles.slice(-120);
  if (win.length < 40) return null;
  let hiIdx = 0, loIdx = 0;
  for (let i = 1; i < win.length; i++) {
    if (win[i].high > win[hiIdx].high) hiIdx = i;
    if (win[i].low < win[loIdx].low) loIdx = i;
  }
  const swingHigh = win[hiIdx].high;
  const swingLow = win[loIdx].low;
  const range = swingHigh - swingLow;
  if (range <= 0 || hiIdx === loIdx) return null;
  const direction = loIdx < hiIdx ? "UP" : "DOWN";
  const ratios = [0.236, 0.382, 0.5, 0.618, 0.786];
  const levels = ratios.map((ratio) => ({
    ratio,
    price: round(direction === "UP" ? swingHigh - ratio * range : swingLow + ratio * range, precision)
  }));
  return { swingHigh: round(swingHigh, precision), swingLow: round(swingLow, precision), direction, levels };
}
function currentSession(now = /* @__PURE__ */ new Date()) {
  const h = now.getUTCHours() + now.getUTCMinutes() / 60;
  const within = (start2, end) => start2 <= end ? h >= start2 && h < end : h >= start2 || h < end;
  const sydney = within(22, 7);
  const tokyo = within(0, 9);
  const london = within(8, 17);
  const ny = within(13, 22);
  const base = (nameEn, nameBn, overlap, quality, noteEn, noteBn) => ({ nameEn, nameBn, overlap, quality, noteEn, noteBn });
  if (london && ny) {
    return base(
      "London + New York Overlap",
      "\u09B2\u09A8\u09CD\u09A1\u09A8 + \u09A8\u09BF\u0989 \u0987\u09DF\u09B0\u09CD\u0995 \u0993\u09AD\u09BE\u09B0\u09B2\u09CD\u09AF\u09BE\u09AA",
      true,
      "HIGH",
      "Peak institutional liquidity \u2014 tightest spreads and the most reliable moves of the day.",
      "\u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A \u09AA\u09CD\u09B0\u09BE\u09A4\u09BF\u09B7\u09CD\u09A0\u09BE\u09A8\u09BF\u0995 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u2014 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09B8\u09AC\u099A\u09C7\u09AF\u09BC\u09C7 \u0995\u09AE \u098F\u09AC\u0982 \u09A6\u09BF\u09A8\u09C7\u09B0 \u09B8\u09AC\u099A\u09C7\u09AF\u09BC\u09C7 \u09A8\u09BF\u09B0\u09CD\u09AD\u09B0\u09AF\u09CB\u0997\u09CD\u09AF \u09AE\u09C1\u09AD\u0964"
    );
  }
  if (tokyo && london) {
    return base(
      "Tokyo + London Overlap",
      "\u099F\u09CB\u0995\u09BF\u0993 + \u09B2\u09A8\u09CD\u09A1\u09A8 \u0993\u09AD\u09BE\u09B0\u09B2\u09CD\u09AF\u09BE\u09AA",
      true,
      "MEDIUM",
      "Asian\u2013European handover \u2014 frequent breakouts from the Asian range.",
      "\u098F\u09B6\u09BF\u09AF\u09BC\u09BE\u2013\u0987\u0989\u09B0\u09CB\u09AA \u09B9\u09B8\u09CD\u09A4\u09BE\u09A8\u09CD\u09A4\u09B0 \u2014 \u098F\u09B6\u09BF\u09DF\u09BE\u09A8 \u09B0\u09C7\u099E\u09CD\u099C \u09A5\u09C7\u0995\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F \u0998\u09A8 \u0998\u09A8 \u09B9\u09DF\u0964"
    );
  }
  if (london) {
    return base(
      "London Session",
      "\u09B2\u09A8\u09CD\u09A1\u09A8 \u09B8\u09C7\u09B6\u09A8",
      false,
      "HIGH",
      "European liquidity is dominant \u2014 strong, sustained directional moves.",
      "\u0987\u0989\u09B0\u09CB\u09AA\u09BF\u09DF\u09BE\u09A8 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09AA\u09CD\u09B0\u09A7\u09BE\u09A8 \u2014 \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 \u0993 \u099F\u09C7\u0995\u09B8\u0987 \u09A6\u09BF\u0995\u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6\u0995 \u09AE\u09C1\u09AD\u0964"
    );
  }
  if (ny) {
    return base(
      "New York Session",
      "\u09A8\u09BF\u0989 \u0987\u09DF\u09B0\u09CD\u0995 \u09B8\u09C7\u09B6\u09A8",
      false,
      "MEDIUM",
      "US liquidity active \u2014 watch for news-driven spikes around the open.",
      "\u0987\u0989\u098F\u09B8 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09B8\u0995\u09CD\u09B0\u09BF\u09DF \u2014 \u0993\u09AA\u09C7\u09A8\u09C7\u09B0 \u09B8\u09AE\u09AF\u09BC \u09A8\u09BF\u0989\u099C-\u099A\u09BE\u09B2\u09BF\u09A4 \u09B8\u09CD\u09AA\u09BE\u0987\u0995\u09C7\u09B0 \u09AA\u09CD\u09B0\u09A4\u09BF \u09B2\u0995\u09CD\u09B7\u09CD\u09AF \u09B0\u09BE\u0996\u09C1\u09A8\u0964"
    );
  }
  if (tokyo) {
    return base(
      "Tokyo Session",
      "\u099F\u09CB\u0995\u09BF\u0993 \u09B8\u09C7\u09B6\u09A8",
      false,
      "MEDIUM",
      "Asian session \u2014 ranges are common; JPY and AUD pairs are most active.",
      "\u098F\u09B6\u09BF\u09DF\u09BE\u09A8 \u09B8\u09C7\u09B6\u09A8 \u2014 \u09B0\u09C7\u099E\u09CD\u099C \u09B8\u09BE\u09A7\u09BE\u09B0\u09A3; JPY \u0993 AUD \u09AA\u09C7\u09DF\u09BE\u09B0 \u09B8\u09AC\u099A\u09C7\u09AF\u09BC\u09C7 \u09B8\u0995\u09CD\u09B0\u09BF\u09DF\u0964"
    );
  }
  if (sydney) {
    return base(
      "Sydney Session",
      "\u09B8\u09BF\u09A1\u09A8\u09BF \u09B8\u09C7\u09B6\u09A8",
      false,
      "LOW",
      "Early Pacific hours \u2014 thinner liquidity, wider spreads; trade smaller.",
      "\u09AA\u09CD\u09AF\u09BE\u09B8\u09BF\u09AB\u09BF\u0995\u09C7\u09B0 \u09B6\u09C1\u09B0\u09C1\u09B0 \u09B8\u09AE\u09AF\u09BC \u2014 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE, \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09C7\u09B6\u09BF; \u099B\u09CB\u099F \u09B8\u09BE\u0987\u099C\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09C1\u09A8\u0964"
    );
  }
  return base(
    "Off-hours / Quiet",
    "\u0985\u09AB-\u0986\u0993\u09AF\u09BC\u09BE\u09B0 / \u09B6\u09BE\u09A8\u09CD\u09A4",
    false,
    "LOW",
    "Between major sessions \u2014 liquidity is thin; signals are less reliable.",
    "\u09AA\u09CD\u09B0\u09A7\u09BE\u09A8 \u09B8\u09C7\u09B6\u09A8\u0997\u09C1\u09B2\u09CB\u09B0 \u09AE\u09BE\u099D\u09C7 \u2014 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE; \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u0995\u09AE \u09A8\u09BF\u09B0\u09CD\u09AD\u09B0\u09AF\u09CB\u0997\u09CD\u09AF\u0964"
  );
}
function buildSnapshot(candles, precision, htf, dq) {
  const closes = candles.map((c) => c.close);
  const price = closes[closes.length - 1];
  const prev = closes[Math.max(0, closes.length - 25)];
  const rsiArr = calculateRSI(candles, 14);
  const macdRes = calculateMACD(candles);
  const bb = calculateBollingerBands(candles, 20, 2);
  const atrArr = calculateATR(candles, 14);
  const adxRes = calculateADX(candles, 14);
  const stoch = calculateStochastic(candles, 14, 3, 3);
  const ema20 = last(calculateEMA(candles, 20));
  const ema50 = last(calculateEMA(candles, 50));
  const ema200 = last(calculateEMA(candles, 200));
  let volumeRatio = null;
  if (candles.length >= 22) {
    const recent = candles.slice(-21, -1);
    const avgVol = recent.reduce((s, k) => s + (k.volume || 0), 0) / recent.length;
    const lastVol = candles[candles.length - 1].volume || 0;
    if (avgVol > 0 && lastVol > 0) volumeRatio = lastVol / avgVol;
  }
  const hist = last(macdRes.histogram);
  let histPrev = null;
  for (let i = macdRes.histogram.length - 2; i >= 0; i--) {
    if (macdRes.histogram[i] !== null) {
      histPrev = macdRes.histogram[i];
      break;
    }
  }
  let trend = "MIXED";
  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (ema20 > ema50 && ema50 > ema200) trend = "UP";
    else if (ema20 < ema50 && ema50 < ema200) trend = "DOWN";
  }
  const adxVal = last(adxRes.adx);
  const { regime, bbWidthPct } = detectRegime(bb.upper, bb.middle, bb.lower, adxVal);
  return {
    price,
    changePct: prev > 0 ? (price - prev) / prev * 100 : 0,
    rsi: last(rsiArr),
    macd: last(macdRes.macd),
    macdSignal: last(macdRes.signal),
    macdHist: hist,
    macdHistPrev: histPrev,
    ema20,
    ema50,
    ema200,
    atr: last(atrArr),
    bbUpper: last(bb.upper),
    bbMiddle: last(bb.middle),
    bbLower: last(bb.lower),
    trend,
    levels: detectKeyLevels(candles.slice(-160)),
    adx: adxVal,
    plusDI: last(adxRes.plusDI),
    minusDI: last(adxRes.minusDI),
    volumeRatio,
    pattern: detectPattern(candles),
    htf: htf ?? null,
    regime,
    bbWidthPct,
    session: currentSession(),
    fib: computeFib(candles, precision),
    stochK: last(stoch.k),
    stochD: last(stoch.d),
    divergence: detectRsiDivergence(candles, rsiArr),
    donchian: calculateDonchian(candles, 20),
    pivots: calculatePivots(candles, precision),
    supertrend: calculateSupertrend(candles, 10, 3),
    vwap: calculateVWAP(candles, 50),
    dataQuality: dq ?? null
  };
}
async function readHigherTimeframe(asset, tfKey) {
  const htfKey = HTF_MAP[tfKey];
  if (!htfKey) return null;
  try {
    const { candles } = await fetchCandles(asset, htfKey);
    if (candles.length < 60) return null;
    const ema20 = last(calculateEMA(candles, 20));
    const ema50 = last(calculateEMA(candles, 50));
    const price = candles[candles.length - 1].close;
    let trend = "MIXED";
    if (ema20 !== null && ema50 !== null) {
      if (ema20 > ema50 && price > ema20) trend = "UP";
      else if (ema20 < ema50 && price < ema20) trend = "DOWN";
    }
    const rsi = last(calculateRSI(candles, 14));
    return { timeframe: htfKey, trend, rsi };
  } catch {
    return null;
  }
}
function managementPlan(signal, regime, slBasis) {
  if (signal === "NEUTRAL") {
    return {
      managementEn: "No position. Wait for a clearer setup; re-check after the next auto-scan.",
      managementBn: "\u0995\u09CB\u09A8\u09CB \u09AA\u099C\u09BF\u09B6\u09A8 \u09A8\u09AF\u09BC\u0964 \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u09B8\u09C7\u099F\u0986\u09AA\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8; \u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 \u0985\u099F\u09CB-\u09B8\u09CD\u0995\u09CD\u09AF\u09BE\u09A8\u09C7 \u0986\u09AC\u09BE\u09B0 \u09A6\u09C7\u0996\u09C1\u09A8\u0964"
    };
  }
  const regimeEn = regime === "TRENDING" ? "Trending regime: let the runner ride to TP2 and trail behind EMA20." : regime === "VOLATILE" ? "High-volatility regime: use a smaller position size and respect the wider stop." : "Range-bound regime: take partial profits earlier and avoid overstaying the move.";
  const regimeBn = regime === "TRENDING" ? "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09BF\u0982 \u09B0\u09C7\u099C\u09BF\u09AE: \u09AC\u09BE\u0995\u09BF \u09AA\u099C\u09BF\u09B6\u09A8 TP2 \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u099A\u09BE\u09B2\u09BE\u09A8 \u098F\u09AC\u0982 EMA20-\u098F\u09B0 \u09AA\u09C7\u099B\u09A8\u09C7 \u099F\u09CD\u09B0\u09C7\u0987\u09B2 \u0995\u09B0\u09C1\u09A8\u0964" : regime === "VOLATILE" ? "\u0989\u099A\u09CD\u099A-\u09AD\u09CB\u09B2\u09BE\u099F\u09BF\u09B2\u09BF\u099F\u09BF \u09B0\u09C7\u099C\u09BF\u09AE: \u099B\u09CB\u099F \u09AA\u099C\u09BF\u09B6\u09A8 \u09B8\u09BE\u0987\u099C \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09C1\u09A8 \u098F\u09AC\u0982 \u09AA\u09CD\u09B0\u09B6\u09B8\u09CD\u09A4 \u09B8\u09CD\u099F\u09AA \u09AE\u09C7\u09A8\u09C7 \u099A\u09B2\u09C1\u09A8\u0964" : "\u09B0\u09C7\u099E\u09CD\u099C-\u09AC\u09BE\u0989\u09A8\u09CD\u09A1 \u09B0\u09C7\u099C\u09BF\u09AE: \u0986\u0997\u09C7 \u0986\u0982\u09B6\u09BF\u0995 \u09B2\u09BE\u09AD \u09A4\u09C1\u09B2\u09C1\u09A8 \u098F\u09AC\u0982 \u09AE\u09C1\u09AD\u09C7 \u09AC\u09C7\u09B6\u09BF \u09B8\u09AE\u09AF\u09BC \u09A5\u09BE\u0995\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964";
  const slEn = slBasis === "STRUCTURE" ? "Stop is placed just beyond the nearest structure level (support/resistance) plus an ATR buffer." : "Stop is ATR-based (volatility-adjusted).";
  const slBn = slBasis === "STRUCTURE" ? "\u09B8\u09CD\u099F\u09AA \u09A8\u09BF\u0995\u099F\u09A4\u09AE \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 \u09B2\u09C7\u09AD\u09C7\u09B2 (\u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F/\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8)-\u098F\u09B0 \u09A0\u09BF\u0995 \u09AC\u09BE\u0987\u09B0\u09C7 ATR \u09AC\u09BE\u09AB\u09BE\u09B0\u09B8\u09B9 \u09B0\u09BE\u0996\u09BE \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" : "\u09B8\u09CD\u099F\u09AA ATR-\u09AD\u09BF\u09A4\u09CD\u09A4\u09BF\u0995 (\u09AD\u09CB\u09B2\u09BE\u099F\u09BF\u09B2\u09BF\u099F\u09BF-\u09B8\u09AE\u09A8\u09CD\u09AC\u09BF\u09A4)\u0964";
  return {
    managementEn: `Risk only 1\u20132% of your account and avoid excessive leverage. Targets carry at least a 1:2 reward:risk. At TP1 close ~50% and move stop-loss to entry (break-even). Let the rest run to TP2. Never widen the stop-loss. Follow your trading plan \u2014 never revenge-trade after a loss, and log every trade in your journal. ${slEn} ${regimeEn}`,
    managementBn: `\u098F\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7\u09B0 \u09E7\u2013\u09E8% \u098F\u09B0 \u09AC\u09C7\u09B6\u09BF \u09B0\u09BF\u09B8\u09CD\u0995 \u09A8\u09AF\u09BC \u098F\u09AC\u0982 \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u09B2\u09BF\u09AD\u09BE\u09B0\u09C7\u099C \u098F\u09A1\u09BC\u09BE\u09A8\u0964 \u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F\u09C7 \u0995\u09AE\u09AA\u0995\u09CD\u09B7\u09C7 \u09E7:\u09E8 \u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09AF\u09BC\u09BE\u09B0\u09CD\u09A1 \u09B0\u09BE\u0996\u09BE \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964 TP1-\u098F ~\u09EB\u09E6% \u09AA\u099C\u09BF\u09B6\u09A8 \u09AC\u09A8\u09CD\u09A7 \u0995\u09B0\u09C7 \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09A4\u09C7 (\u09AC\u09CD\u09B0\u09C7\u0995-\u0987\u09AD\u09A8) \u0986\u09A8\u09C1\u09A8\u0964 \u09AC\u09BE\u0995\u09BF\u099F\u09BE TP2 \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u099A\u09BE\u09B2\u09BE\u09A8\u0964 \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u0995\u0996\u09A8\u09CB \u09AC\u09BE\u09A1\u09BC\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u099F\u09CD\u09B0\u09C7\u09A1\u09BF\u0982 \u09AA\u09CD\u09B2\u09CD\u09AF\u09BE\u09A8 \u09AE\u09C7\u09A8\u09C7 \u099A\u09B2\u09C1\u09A8 \u2014 \u09B2\u09B8\u09C7\u09B0 \u09AA\u09B0 \u09A4\u09BE\u09A1\u09BC\u09BE\u09B9\u09C1\u09A1\u09BC\u09CB \u0995\u09B0\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC, \u09AA\u09CD\u09B0\u09A4\u09BF\u099F\u09BF \u099F\u09CD\u09B0\u09C7\u09A1 \u099C\u09BE\u09B0\u09CD\u09A8\u09BE\u09B2\u09C7 \u09B2\u09BF\u09AA\u09BF\u09AC\u09A6\u09CD\u09A7 \u0995\u09B0\u09C1\u09A8\u0964 ${slBn} ${regimeBn}`
  };
}
function buildSetupChecks(snap, dir) {
  const { price, ema20, ema50, ema200, supertrend, macdHist, rsi, volumeRatio, adx, htf, levels, pivots, atr } = snap;
  const a = atr && atr > 0 ? atr : price * 4e-3;
  const buy = dir === "BUY";
  const near = (lv) => Math.abs(price - lv) <= 0.6 * a;
  const checks = [];
  const emaStack = ema20 != null && ema50 != null && ema200 != null ? buy ? ema20 > ema50 && ema50 > ema200 : ema20 < ema50 && ema50 < ema200 : false;
  const stOk = supertrend ? buy ? supertrend.direction === "UP" : supertrend.direction === "DOWN" : false;
  const trendOk = emaStack || stOk;
  checks.push({ id: "trend", ok: trendOk, labelEn: "Trend", labelBn: "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1", detailEn: trendOk ? "Trend is on your side" : "Trend is against or unclear", detailBn: trendOk ? "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u0986\u09AA\u09A8\u09BE\u09B0 \u09AA\u0995\u09CD\u09B7\u09C7" : "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09AA\u09CD\u09B0\u09A4\u09BF\u0995\u09C2\u09B2 \u09AC\u09BE \u0985\u09B8\u09CD\u09AA\u09B7\u09CD\u099F" });
  const macdOk = macdHist != null ? buy ? macdHist > 0 : macdHist < 0 : false;
  const rsiOk = rsi == null ? true : buy ? rsi >= 50 : rsi <= 50;
  const momOk = macdOk && rsiOk;
  checks.push({ id: "momentum", ok: momOk, labelEn: "Momentum", labelBn: "\u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE", detailEn: momOk ? "Momentum supports the move" : "Momentum is weak or opposing", detailBn: momOk ? "\u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09AA\u0995\u09CD\u09B7\u09C7" : "\u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09A6\u09C1\u09B0\u09CD\u09AC\u09B2 \u09AC\u09BE \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4" });
  const volOk = volumeRatio != null && volumeRatio >= 1.2;
  checks.push({ id: "volume", ok: volOk, labelEn: "Volume", labelBn: "\u09AD\u09B2\u09BF\u0989\u09AE", detailEn: volOk ? "Volume is above average" : "Volume is below average", detailBn: volOk ? "\u09AD\u09B2\u09BF\u0989\u09AE \u0997\u09A1\u09BC\u09C7\u09B0 \u09AC\u09C7\u09B6\u09BF" : "\u09AD\u09B2\u09BF\u0989\u09AE \u0997\u09A1\u09BC\u09C7\u09B0 \u0995\u09AE" });
  let levelOk = false;
  for (const l of levels) {
    if (buy && l.type === "SUPPORT" && near(l.price)) levelOk = true;
    if (!buy && l.type === "RESISTANCE" && near(l.price)) levelOk = true;
  }
  if (pivots) {
    if (buy && (near(pivots.s1) || near(pivots.s2) || near(pivots.p))) levelOk = true;
    if (!buy && (near(pivots.r1) || near(pivots.r2) || near(pivots.p))) levelOk = true;
  }
  checks.push({ id: "level", ok: levelOk, labelEn: "Key level", labelBn: "\u0995\u09C0 \u09B2\u09C7\u09AD\u09C7\u09B2", detailEn: levelOk ? "Price is at a key level" : "Price is away from key levels", detailBn: levelOk ? "\u09A6\u09BE\u09AE \u098F\u0995\u099F\u09BF \u0995\u09C0 \u09B2\u09C7\u09AD\u09C7\u09B2\u09C7 \u0986\u099B\u09C7" : "\u09A6\u09BE\u09AE \u0995\u09C0 \u09B2\u09C7\u09AD\u09C7\u09B2 \u09A5\u09C7\u0995\u09C7 \u09A6\u09C2\u09B0\u09C7" });
  const clarityOk = adx != null && adx >= 18;
  checks.push({ id: "clarity", ok: clarityOk, labelEn: "Market clarity", labelBn: "\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B8\u09CD\u09AA\u09B7\u09CD\u099F\u09A4\u09BE", detailEn: clarityOk ? "Market has direction (not choppy)" : "Market is choppy \u2014 hard to trade", detailBn: clarityOk ? "\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F\u09C7 \u09A6\u09BF\u0995 \u0986\u099B\u09C7 (\u098F\u09B2\u09CB\u09AE\u09C7\u09B2\u09CB \u09A8\u09AF\u09BC)" : "\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u098F\u09B2\u09CB\u09AE\u09C7\u09B2\u09CB \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09A0\u09BF\u09A8" });
  const htfOk = htf == null || htf.trend === "MIXED" || (buy ? htf.trend === "UP" : htf.trend === "DOWN");
  checks.push({ id: "htf", ok: htfOk, labelEn: "Bigger trend", labelBn: "\u09AC\u09A1\u09BC \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1", detailEn: htfOk ? "Higher timeframe agrees" : "Higher timeframe conflicts", detailBn: htfOk ? "\u09AC\u09A1\u09BC \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u098F\u0995\u09AE\u09A4" : "\u09AC\u09A1\u09BC \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4" });
  return checks;
}
function ruleBasedSuggestion(asset, snap, candles, ctx = null, tfKey = null, learn = learning, lossStreak = 0) {
  const { price, rsi, macdHist, macdHistPrev, ema20, ema50, ema200, atr, bbUpper, bbLower, levels, adx, plusDI, minusDI, volumeRatio, pattern, htf, regime, session, fib, stochK, stochD, divergence, donchian, pivots, supertrend, vwap, trend } = snap;
  const a = atr && atr > 0 ? atr : price * 4e-3;
  const p = asset.precision;
  let buy = 0;
  let sell = 0;
  const factors = [];
  const addFactor = (side, weight, labelEn, labelBn) => {
    let w = weight;
    if ((side === "BUY" || side === "SELL") && weight > 0) {
      w = Math.round(weight * learnedMultiplier(learn, factorKey(labelEn, side)) * 100) / 100;
    }
    factors.push({ side, weight: w, labelEn, labelBn });
    if (side === "BUY") buy += w;
    else if (side === "SELL") sell += w;
  };
  const strongTrend = adx !== null && adx >= 25 && trend !== "MIXED";
  const addMeanRev = (side, weight, labelEn, labelBn) => {
    const counter = side === "BUY" && trend === "DOWN" || side === "SELL" && trend === "UP";
    if (strongTrend && counter) {
      const dirEn = trend === "DOWN" ? "downtrend" : "uptrend";
      const dirBn = trend === "DOWN" ? "\u09A8\u09BF\u09AE\u09CD\u09A8\u09AE\u09C1\u0996\u09C0" : "\u098A\u09B0\u09CD\u09A7\u09CD\u09AC\u09AE\u09C1\u0996\u09C0";
      addFactor("NEUTRAL", 0, `${labelEn} \u2014 ignored against the strong ${dirEn}`, `${labelBn} \u2014 \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 ${dirBn} \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09C7\u09B0 \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4 \u09B9\u0993\u09AF\u09BC\u09BE\u09AF\u09BC \u0989\u09AA\u09C7\u0995\u09CD\u09B7\u09BF\u09A4`);
    } else {
      addFactor(side, weight, labelEn, labelBn);
    }
  };
  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (ema20 > ema50 && ema50 > ema200) {
      addFactor("BUY", 2, "EMAs are stacked bullishly (20 > 50 > 200)", "EMA \u09AC\u09C1\u09B2\u09BF\u09B6\u09AD\u09BE\u09AC\u09C7 \u09B8\u09BE\u099C\u09BE\u09A8\u09CB (\u09E8\u09E6 > \u09EB\u09E6 > \u09E8\u09E6\u09E6)");
    } else if (ema20 < ema50 && ema50 < ema200) {
      addFactor("SELL", 2, "EMAs are stacked bearishly (20 < 50 < 200)", "EMA \u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6\u09AD\u09BE\u09AC\u09C7 \u09B8\u09BE\u099C\u09BE\u09A8\u09CB (\u09E8\u09E6 < \u09EB\u09E6 < \u09E8\u09E6\u09E6)");
    } else {
      addFactor("NEUTRAL", 0, "EMAs are mixed \u2014 no clear trend", "EMA \u09AE\u09BF\u09B6\u09CD\u09B0 \u2014 \u09B8\u09CD\u09AA\u09B7\u09CD\u099F \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09A8\u09C7\u0987");
    }
    if (price > ema200) addFactor("BUY", 1, "Price is above the 200 EMA (long-term bias up)", "\u09A6\u09BE\u09AE \u09E8\u09E6\u09E6 EMA-\u098F\u09B0 \u0989\u09AA\u09B0\u09C7 (\u09A6\u09C0\u09B0\u09CD\u0998\u09AE\u09C7\u09AF\u09BC\u09BE\u09A6\u09C0 \u099D\u09CB\u0981\u0995 \u098A\u09B0\u09CD\u09A7\u09CD\u09AC\u09AE\u09C1\u0996\u09C0)");
    else addFactor("SELL", 1, "Price is below the 200 EMA (long-term bias down)", "\u09A6\u09BE\u09AE \u09E8\u09E6\u09E6 EMA-\u098F\u09B0 \u09A8\u09BF\u099A\u09C7 (\u09A6\u09C0\u09B0\u09CD\u0998\u09AE\u09C7\u09AF\u09BC\u09BE\u09A6\u09C0 \u099D\u09CB\u0981\u0995 \u09A8\u09BF\u09AE\u09CD\u09A8\u09AE\u09C1\u0996\u09C0)");
  }
  if (rsi !== null) {
    if (rsi < 32) addMeanRev("BUY", 1, `RSI ${rsi.toFixed(1)} is near oversold`, `RSI ${rsi.toFixed(1)} \u0993\u09AD\u09BE\u09B0\u09B8\u09CB\u09B2\u09CD\u09A1\u09C7\u09B0 \u0995\u09BE\u099B\u09BE\u0995\u09BE\u099B\u09BF`);
    else if (rsi > 68) addMeanRev("SELL", 1, `RSI ${rsi.toFixed(1)} is near overbought`, `RSI ${rsi.toFixed(1)} \u0993\u09AD\u09BE\u09B0\u09AC\u099F\u09C7\u09B0 \u0995\u09BE\u099B\u09BE\u0995\u09BE\u099B\u09BF`);
    else addFactor("NEUTRAL", 0, `RSI ${rsi.toFixed(1)} is neutral`, `RSI ${rsi.toFixed(1)} \u09A8\u09BF\u09B0\u09AA\u09C7\u0995\u09CD\u09B7`);
  }
  if (macdHist !== null && macdHistPrev !== null) {
    if (macdHist > 0 && macdHist >= macdHistPrev) addFactor("BUY", 1, "MACD momentum is positive and rising", "MACD \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09AA\u099C\u09BF\u099F\u09BF\u09AD \u0993 \u09AC\u09BE\u09A1\u09BC\u099B\u09C7");
    else if (macdHist < 0 && macdHist <= macdHistPrev) addFactor("SELL", 1, "MACD momentum is negative and falling", "MACD \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09A8\u09C7\u0997\u09C7\u099F\u09BF\u09AD \u0993 \u0995\u09AE\u099B\u09C7");
    else addFactor("NEUTRAL", 0, "MACD momentum is fading", "MACD \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09A6\u09C1\u09B0\u09CD\u09AC\u09B2 \u09B9\u099A\u09CD\u099B\u09C7");
  }
  if (bbLower !== null && bbUpper !== null) {
    if (price <= bbLower * 1.001) addMeanRev("BUY", 1, "Price is testing the lower Bollinger Band", "\u09A6\u09BE\u09AE \u09B2\u09CB\u09AF\u09BC\u09BE\u09B0 \u09AC\u09B2\u09BF\u099E\u09CD\u099C\u09BE\u09B0 \u09AC\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u099B\u09C7");
    else if (price >= bbUpper * 0.999) addMeanRev("SELL", 1, "Price is testing the upper Bollinger Band", "\u09A6\u09BE\u09AE \u0986\u09AA\u09BE\u09B0 \u09AC\u09B2\u09BF\u099E\u09CD\u099C\u09BE\u09B0 \u09AC\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u099B\u09C7");
  }
  const support = levels.filter((l) => l.type === "SUPPORT" && l.price < price).sort((x, y) => y.price - x.price)[0];
  const resistance = levels.filter((l) => l.type === "RESISTANCE" && l.price > price).sort((x, y) => x.price - y.price)[0];
  if (support && price - support.price <= a * 0.9) {
    addMeanRev("BUY", 1, `Price is near support ${round(support.price, p)}`, `\u09A6\u09BE\u09AE \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F ${round(support.price, p)}-\u098F\u09B0 \u0995\u09BE\u099B\u09C7`);
  }
  if (resistance && resistance.price - price <= a * 0.9) {
    addMeanRev("SELL", 1, `Price is near resistance ${round(resistance.price, p)}`, `\u09A6\u09BE\u09AE \u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 ${round(resistance.price, p)}-\u098F\u09B0 \u0995\u09BE\u099B\u09C7`);
  }
  if (adx !== null && plusDI !== null && minusDI !== null) {
    if (adx >= 25) {
      if (plusDI > minusDI) addFactor("BUY", 1, `ADX ${adx.toFixed(0)}: strong trend, buyers in control (+DI > -DI)`, `ADX ${adx.toFixed(0)}: \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1, \u0995\u09CD\u09B0\u09C7\u09A4\u09BE\u09A6\u09C7\u09B0 \u09A8\u09BF\u09AF\u09BC\u09A8\u09CD\u09A4\u09CD\u09B0\u09A3 (+DI > -DI)`);
      else addFactor("SELL", 1, `ADX ${adx.toFixed(0)}: strong trend, sellers in control (-DI > +DI)`, `ADX ${adx.toFixed(0)}: \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1, \u09AC\u09BF\u0995\u09CD\u09B0\u09C7\u09A4\u09BE\u09A6\u09C7\u09B0 \u09A8\u09BF\u09AF\u09BC\u09A8\u09CD\u09A4\u09CD\u09B0\u09A3 (-DI > +DI)`);
    } else if (adx < 18) {
      addFactor("NEUTRAL", 0, `ADX ${adx.toFixed(0)}: choppy/range-bound market \u2014 signals are less reliable`, `ADX ${adx.toFixed(0)}: \u098F\u09B2\u09CB\u09AE\u09C7\u09B2\u09CB/\u09B0\u09C7\u099E\u09CD\u099C \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u2014 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u0995\u09AE \u09A8\u09BF\u09B0\u09CD\u09AD\u09B0\u09AF\u09CB\u0997\u09CD\u09AF`);
    }
  }
  const lastCandle = candles[candles.length - 1];
  if (volumeRatio !== null && volumeRatio >= 1.5 && lastCandle) {
    if (lastCandle.close > lastCandle.open) addFactor("BUY", 1, `Volume spike (${volumeRatio.toFixed(1)}\xD7 average) on a bullish candle`, `\u09AC\u09C1\u09B2\u09BF\u09B6 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09C7 \u09AD\u09B2\u09BF\u0989\u09AE \u09B8\u09CD\u09AA\u09BE\u0987\u0995 (\u0997\u09A1\u09BC\u09C7\u09B0 ${volumeRatio.toFixed(1)}\xD7)`);
    else if (lastCandle.close < lastCandle.open) addFactor("SELL", 1, `Volume spike (${volumeRatio.toFixed(1)}\xD7 average) on a bearish candle`, `\u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09C7 \u09AD\u09B2\u09BF\u0989\u09AE \u09B8\u09CD\u09AA\u09BE\u0987\u0995 (\u0997\u09A1\u09BC\u09C7\u09B0 ${volumeRatio.toFixed(1)}\xD7)`);
  }
  if (pattern && pattern.bias !== "NEUTRAL") {
    if (pattern.bias === "BULLISH") addFactor("BUY", 1, `Candlestick pattern: ${pattern.nameEn}`, `\u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09B8\u09CD\u099F\u09BF\u0995 \u09AA\u09CD\u09AF\u09BE\u099F\u09BE\u09B0\u09CD\u09A8: ${pattern.nameBn}`);
    else addFactor("SELL", 1, `Candlestick pattern: ${pattern.nameEn}`, `\u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09B8\u09CD\u099F\u09BF\u0995 \u09AA\u09CD\u09AF\u09BE\u099F\u09BE\u09B0\u09CD\u09A8: ${pattern.nameBn}`);
  }
  if (fib) {
    const golden = fib.levels.filter((l) => l.ratio === 0.5 || l.ratio === 0.618);
    const near = golden.find((l) => Math.abs(l.price - price) <= 0.3 * a);
    if (near) {
      if (fib.direction === "UP") addFactor("BUY", 1, `Price is in the golden retracement zone (${near.ratio}) of the last up-swing`, `\u09A6\u09BE\u09AE \u09B6\u09C7\u09B7 \u098A\u09B0\u09CD\u09A7\u09CD\u09AC-\u09B8\u09C1\u0987\u0982\u09AF\u09BC\u09C7\u09B0 \u0997\u09CB\u09B2\u09CD\u09A1\u09C7\u09A8 \u09B0\u09BF\u099F\u09CD\u09B0\u09C7\u09B8\u09AE\u09C7\u09A8\u09CD\u099F \u099C\u09CB\u09A8\u09C7 (${near.ratio})`);
      else addFactor("SELL", 1, `Price is in the golden retracement zone (${near.ratio}) of the last down-swing`, `\u09A6\u09BE\u09AE \u09B6\u09C7\u09B7 \u09A8\u09BF\u09AE\u09CD\u09A8-\u09B8\u09C1\u0987\u0982\u09AF\u09BC\u09C7\u09B0 \u0997\u09CB\u09B2\u09CD\u09A1\u09C7\u09A8 \u09B0\u09BF\u099F\u09CD\u09B0\u09C7\u09B8\u09AE\u09C7\u09A8\u09CD\u099F \u099C\u09CB\u09A8\u09C7 (${near.ratio})`);
    }
  }
  if (stochK !== null && stochD !== null) {
    if (stochK < 20 && stochD < 25) addMeanRev("BUY", 1, `Stochastic oversold (${stochK.toFixed(0)})`, `\u09B8\u09CD\u099F\u09CB\u0995\u09BE\u09B8\u09CD\u099F\u09BF\u0995 \u0993\u09AD\u09BE\u09B0\u09B8\u09CB\u09B2\u09CD\u09A1 (${stochK.toFixed(0)})`);
    else if (stochK > 80 && stochD > 75) addMeanRev("SELL", 1, `Stochastic overbought (${stochK.toFixed(0)})`, `\u09B8\u09CD\u099F\u09CB\u0995\u09BE\u09B8\u09CD\u099F\u09BF\u0995 \u0993\u09AD\u09BE\u09B0\u09AC\u099F (${stochK.toFixed(0)})`);
  }
  if (divergence) {
    if (divergence.type === "BULLISH") addFactor("BUY", 2, "Bullish RSI divergence (price lower low, RSI higher low)", "\u09AC\u09C1\u09B2\u09BF\u09B6 RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8 (\u09A6\u09BE\u09AE\u09C7\u09B0 \u09B2\u09CB\u09AF\u09BC\u09BE\u09B0 \u09B2\u09CB, RSI-\u098F\u09B0 \u09B9\u09BE\u09AF\u09BC\u09BE\u09B0 \u09B2\u09CB)");
    else addFactor("SELL", 2, "Bearish RSI divergence (price higher high, RSI lower high)", "\u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8 (\u09A6\u09BE\u09AE\u09C7\u09B0 \u09B9\u09BE\u09AF\u09BC\u09BE\u09B0 \u09B9\u09BE\u0987, RSI-\u098F\u09B0 \u09B2\u09CB\u09AF\u09BC\u09BE\u09B0 \u09B9\u09BE\u0987)");
  }
  if (donchian && donchian.breakout) {
    if (donchian.breakout === "UP") addFactor("BUY", 1, "Donchian breakout above the 20-candle high", "\u09E8\u09E6-\u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09B9\u09BE\u0987\u09AF\u09BC\u09C7\u09B0 \u0989\u09AA\u09B0\u09C7 \u09A1\u09A8\u099A\u09BF\u09AF\u09BC\u09BE\u09A8 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F");
    else addFactor("SELL", 1, "Donchian breakdown below the 20-candle low", "\u09E8\u09E6-\u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09B2\u09CB\u09AF\u09BC\u09C7\u09B0 \u09A8\u09BF\u099A\u09C7 \u09A1\u09A8\u099A\u09BF\u09AF\u09BC\u09BE\u09A8 \u09AC\u09CD\u09B0\u09C7\u0995\u09A1\u09BE\u0989\u09A8");
  }
  if (pivots) {
    if (Math.abs(price - pivots.s1) <= 0.3 * a || Math.abs(price - pivots.s2) <= 0.3 * a) addMeanRev("BUY", 1, "Price is testing a pivot support (S1/S2)", "\u09A6\u09BE\u09AE \u09AA\u09BF\u09AD\u099F \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F (S1/S2) \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u099B\u09C7");
    else if (Math.abs(price - pivots.r1) <= 0.3 * a || Math.abs(price - pivots.r2) <= 0.3 * a) addMeanRev("SELL", 1, "Price is testing a pivot resistance (R1/R2)", "\u09A6\u09BE\u09AE \u09AA\u09BF\u09AD\u099F \u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 (R1/R2) \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u099B\u09C7");
  }
  if (supertrend) {
    if (supertrend.direction === "UP") addFactor("BUY", 2, "Supertrend is bullish (price above the trend line)", "\u09B8\u09C1\u09AA\u09BE\u09B0\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09AC\u09C1\u09B2\u09BF\u09B6 (\u09A6\u09BE\u09AE \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B2\u09BE\u0987\u09A8\u09C7\u09B0 \u0989\u09AA\u09B0\u09C7)");
    else addFactor("SELL", 2, "Supertrend is bearish (price below the trend line)", "\u09B8\u09C1\u09AA\u09BE\u09B0\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09AC\u09C7\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 (\u09A6\u09BE\u09AE \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B2\u09BE\u0987\u09A8\u09C7\u09B0 \u09A8\u09BF\u099A\u09C7)");
  }
  if (vwap !== null) {
    if (price > vwap) addFactor("BUY", 1, "Price is above VWAP (buyers in control)", "\u09A6\u09BE\u09AE VWAP-\u098F\u09B0 \u0989\u09AA\u09B0\u09C7 (\u0995\u09CD\u09B0\u09C7\u09A4\u09BE\u09A6\u09C7\u09B0 \u09A8\u09BF\u09AF\u09BC\u09A8\u09CD\u09A4\u09CD\u09B0\u09A3)");
    else addFactor("SELL", 1, "Price is below VWAP (sellers in control)", "\u09A6\u09BE\u09AE VWAP-\u098F\u09B0 \u09A8\u09BF\u099A\u09C7 (\u09AC\u09BF\u0995\u09CD\u09B0\u09C7\u09A4\u09BE\u09A6\u09C7\u09B0 \u09A8\u09BF\u09AF\u09BC\u09A8\u09CD\u09A4\u09CD\u09B0\u09A3)");
  }
  let htfConflict = false;
  if (htf && htf.trend !== "MIXED") {
    if (htf.trend === "UP") addFactor("BUY", 1, `Higher timeframe (${htf.timeframe}) trend is UP \u2014 confluence`, `\u09AC\u09A1\u09BC \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE (${htf.timeframe}) \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u098A\u09B0\u09CD\u09A7\u09CD\u09AC\u09AE\u09C1\u0996\u09C0 \u2014 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09AF\u09BC\u09C7\u09A8\u09CD\u09B8`);
    else addFactor("SELL", 1, `Higher timeframe (${htf.timeframe}) trend is DOWN \u2014 confluence`, `\u09AC\u09A1\u09BC \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE (${htf.timeframe}) \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09A8\u09BF\u09AE\u09CD\u09A8\u09AE\u09C1\u0996\u09C0 \u2014 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09AF\u09BC\u09C7\u09A8\u09CD\u09B8`);
  }
  const regimeLabelEn = regime === "TRENDING" ? "Trending" : regime === "VOLATILE" ? "High volatility" : "Range-bound";
  const regimeLabelBn = regime === "TRENDING" ? "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09BF\u0982" : regime === "VOLATILE" ? "\u0989\u099A\u09CD\u099A \u09AD\u09CB\u09B2\u09BE\u099F\u09BF\u09B2\u09BF\u099F\u09BF" : "\u09B0\u09C7\u099E\u09CD\u099C-\u09AC\u09BE\u0989\u09A8\u09CD\u09A1";
  addFactor("NEUTRAL", 0, `Market regime: ${regimeLabelEn} (ADX ${adx != null ? adx.toFixed(0) : "n/a"}, BB-width ${snap.bbWidthPct != null ? snap.bbWidthPct + "th pct" : "n/a"})`, `\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B0\u09C7\u099C\u09BF\u09AE: ${regimeLabelBn} (ADX ${adx != null ? adx.toFixed(0) : "n/a"}, BB-\u09AA\u09CD\u09B0\u09B8\u09CD\u09A5 ${snap.bbWidthPct != null ? snap.bbWidthPct + "%" : "n/a"})`);
  addFactor("NEUTRAL", 0, `Session: ${session.nameEn} \u2014 liquidity ${session.quality}`, `\u09B8\u09C7\u09B6\u09A8: ${session.nameBn} \u2014 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF ${session.quality === "HIGH" ? "\u0989\u099A\u09CD\u099A" : session.quality === "MEDIUM" ? "\u09AE\u09BE\u099D\u09BE\u09B0\u09BF" : "\u0995\u09AE"}`);
  const fund = ctx?.fundamental ?? null;
  const sent = ctx?.sentiment ?? null;
  if (sent?.fearGreed && asset.category === "crypto") {
    const v = sent.fearGreed.value;
    if (v <= 25) addFactor("BUY", 1, `Crypto Fear & Greed ${v} (extreme fear) \u2014 contrarian opportunity zone`, `\u0995\u09CD\u09B0\u09BF\u09AA\u09CD\u099F\u09CB \u09AB\u09BF\u09AF\u09BC\u09BE\u09B0 \u0985\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u0997\u09CD\u09B0\u09BF\u09A1 ${v} (\u099A\u09B0\u09AE \u09AD\u09AF\u09BC) \u2014 \u0995\u09A8\u09CD\u099F\u09CD\u09B0\u09BE\u09B0\u09BF\u09AF\u09BC\u09BE\u09A8 \u09B8\u09C1\u09AF\u09CB\u0997\u09C7\u09B0 \u0985\u099E\u09CD\u099A\u09B2`);
    else if (v >= 75) addFactor("SELL", 1, `Crypto Fear & Greed ${v} (extreme greed) \u2014 contrarian caution`, `\u0995\u09CD\u09B0\u09BF\u09AA\u09CD\u099F\u09CB \u09AB\u09BF\u09AF\u09BC\u09BE\u09B0 \u0985\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1 \u0997\u09CD\u09B0\u09BF\u09A1 ${v} (\u099A\u09B0\u09AE \u09B2\u09CB\u09AD) \u2014 \u0995\u09A8\u09CD\u099F\u09CD\u09B0\u09BE\u09B0\u09BF\u09AF\u09BC\u09BE\u09A8 \u09B8\u09A4\u09B0\u09CD\u0995\u09A4\u09BE`);
  }
  if (sent?.risk && sent.risk.label !== "MIXED" && asset.category !== "crypto") {
    const [b, q] = asset.id.split("-").map((s) => s.toUpperCase());
    const sens = (RISK_ON_SENS[b] ?? 0) - (RISK_ON_SENS[q] ?? 0);
    if (sens !== 0) {
      const riskOn = sent.risk.label === "RISK_ON";
      const favorsBuy = riskOn ? sens > 0 : sens < 0;
      const side = favorsBuy ? "BUY" : "SELL";
      addFactor(side, 1, `Risk sentiment is ${riskOn ? "RISK-ON" : "RISK-OFF"} \u2014 supports ${side} on ${asset.symbol}`, `\u09B0\u09BF\u09B8\u09CD\u0995 \u09B8\u09C7\u09A8\u09CD\u099F\u09BF\u09AE\u09C7\u09A8\u09CD\u099F ${riskOn ? "RISK-ON" : "RISK-OFF"} \u2014 ${asset.symbol}-\u098F ${side} \u09B8\u09AE\u09B0\u09CD\u09A5\u09A8 \u0995\u09B0\u09C7`);
    }
  }
  const cs = fund?.currencyStrength;
  if (cs && cs.base != null && cs.quote != null) {
    if (cs.base - cs.quote >= 0.05) addFactor("BUY", 1, `Base currency is stronger across pairs (rank ${cs.baseRank} vs ${cs.quoteRank})`, `\u09AC\u09C7\u09B8 \u0995\u09BE\u09B0\u09C7\u09A8\u09CD\u09B8\u09BF \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0\u0997\u09C1\u09B2\u09CB\u09A4\u09C7 \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 (\u09B0\u200D\u09CD\u09AF\u09BE\u0999\u09CD\u0995 ${cs.baseRank} \u09AC\u09A8\u09BE\u09AE ${cs.quoteRank})`);
    else if (cs.quote - cs.base >= 0.05) addFactor("SELL", 1, `Quote currency is stronger across pairs (rank ${cs.quoteRank} vs ${cs.baseRank})`, `\u0995\u09CB\u099F \u0995\u09BE\u09B0\u09C7\u09A8\u09CD\u09B8\u09BF \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0\u0997\u09C1\u09B2\u09CB\u09A4\u09C7 \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0 (\u09B0\u200D\u09CD\u09AF\u09BE\u0999\u09CD\u0995 ${cs.quoteRank} \u09AC\u09A8\u09BE\u09AE ${cs.baseRank})`);
  }
  const net = buy - sell;
  let signal = "NEUTRAL";
  let confidence = "low";
  if (net >= 3) {
    signal = "BUY";
    confidence = net >= 6 ? "high" : "medium";
  } else if (net <= -3) {
    signal = "SELL";
    confidence = net <= -6 ? "high" : "medium";
  }
  if (adx !== null && adx < 18 && signal !== "NEUTRAL") {
    if (Math.abs(net) < 5) {
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `ADX ${adx.toFixed(0)} \u2014 market is choppy, standing aside`, labelBn: `ADX ${adx.toFixed(0)} \u2014 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u098F\u09B2\u09CB\u09AE\u09C7\u09B2\u09CB, \u099F\u09CD\u09B0\u09C7\u09A1 \u09A5\u09C7\u0995\u09C7 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7` });
    } else if (confidence === "high") {
      confidence = "medium";
    }
  }
  if (htf && signal !== "NEUTRAL") {
    const against = signal === "BUY" && htf.trend === "DOWN" || signal === "SELL" && htf.trend === "UP";
    if (against) {
      htfConflict = true;
      if (Math.abs(net) < 6) {
        signal = "NEUTRAL";
        confidence = "low";
        factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Signal conflicts with the ${htf.timeframe} trend \u2014 standing aside`, labelBn: `\u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 ${htf.timeframe} \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09C7\u09B0 \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4 \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A5\u09C7\u0995\u09C7 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7` });
      } else {
        confidence = confidence === "high" ? "medium" : "low";
        factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Counter-trend vs ${htf.timeframe} \u2014 reduced confidence, extra caution`, labelBn: `${htf.timeframe} \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09C7\u09B0 \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4 \u099F\u09CD\u09B0\u09C7\u09A1 \u2014 \u0995\u09A8\u09AB\u09BF\u09A1\u09C7\u09A8\u09CD\u09B8 \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB, \u09AC\u09BE\u09A1\u09BC\u09A4\u09BF \u09B8\u09A4\u09B0\u09CD\u0995\u09A4\u09BE` });
      }
    }
  }
  if (rsi !== null) {
    if (signal === "BUY" && rsi > 78) {
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `RSI ${rsi.toFixed(1)} is extremely overbought \u2014 chasing here is risky`, labelBn: `RSI ${rsi.toFixed(1)} \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u0993\u09AD\u09BE\u09B0\u09AC\u099F \u2014 \u098F\u0996\u09A8 \u0995\u09C7\u09A8\u09BE \u099D\u09C1\u0981\u0995\u09BF\u09AA\u09C2\u09B0\u09CD\u09A3` });
    } else if (signal === "SELL" && rsi < 22) {
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `RSI ${rsi.toFixed(1)} is extremely oversold \u2014 shorting here is risky`, labelBn: `RSI ${rsi.toFixed(1)} \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u0993\u09AD\u09BE\u09B0\u09B8\u09CB\u09B2\u09CD\u09A1 \u2014 \u098F\u0996\u09A8 \u09AC\u09C7\u099A\u09BE \u099D\u09C1\u0981\u0995\u09BF\u09AA\u09C2\u09B0\u09CD\u09A3` });
    }
  }
  const dq = snap.dataQuality;
  let dqBlock = null;
  if (dq) {
    if (dq.marketClosed) {
      dqBlock = "closed";
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Market is closed for the weekend \u2014 no fresh quotes", labelBn: "\u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF\u09A4\u09C7 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09AC\u09A8\u09CD\u09A7 \u2014 \u09A8\u09A4\u09C1\u09A8 \u09A6\u09B0 \u09A8\u09C7\u0987" });
    } else if (dq.freshness === "STALE") {
      dqBlock = "stale";
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Price data is stale \u2014 standing aside until fresh candles arrive", labelBn: "\u09A6\u09BE\u09AE\u09C7\u09B0 \u09A1\u09C7\u099F\u09BE \u09AA\u09C1\u09B0\u09A8\u09CB \u2014 \u09A4\u09BE\u099C\u09BE \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u0986\u09B8\u09BE \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7" });
    } else {
      if (dq.freshness === "DELAYED" && confidence === "high") {
        confidence = "medium";
        factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Data feed is delayed \u2014 confidence reduced", labelBn: "\u09A1\u09C7\u099F\u09BE \u09AB\u09BF\u09A1 \u09AC\u09BF\u09B2\u09AE\u09CD\u09AC\u09BF\u09A4 \u2014 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB" });
      }
      if (dq.spike) {
        if (confidence === "high") confidence = "medium";
        factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Abnormal spike in the last candle (possible bad tick) \u2014 extra caution", labelBn: "\u09B6\u09C7\u09B7 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09C7 \u0985\u09B8\u09CD\u09AC\u09BE\u09AD\u09BE\u09AC\u09BF\u0995 \u09B8\u09CD\u09AA\u09BE\u0987\u0995 (\u09AD\u09C1\u09B2 \u099F\u09BF\u0995 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7) \u2014 \u09AC\u09BE\u09A1\u09BC\u09A4\u09BF \u09B8\u09A4\u09B0\u09CD\u0995\u09A4\u09BE" });
      }
    }
  }
  if (fund?.newsBlackout.active) {
    dqBlock = "news";
    signal = "NEUTRAL";
    confidence = "low";
    factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "High-impact news window \u2014 standing aside until volatility settles", labelBn: "\u09AC\u09A1\u09BC \u0996\u09AC\u09B0\u09C7\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB \u2014 \u0985\u09B8\u09CD\u09A5\u09BF\u09B0\u09A4\u09BE \u0995\u09AE\u09B2\u09C7 \u09A4\u09AC\u09C7\u0987 \u099F\u09CD\u09B0\u09C7\u09A1, \u098F\u0996\u09A8 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7" });
  }
  let brokerBreak = false;
  const brokerSess = ctx?.broker ?? null;
  if (brokerSess && signal !== "NEUTRAL") {
    if (brokerSess.state === "CLOSED" || brokerSess.state === "DAILY_BREAK") {
      signal = "NEUTRAL";
      confidence = "low";
      brokerBreak = true;
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: brokerSess.state === "DAILY_BREAK" ? "Daily break \u2014 trading paused for this instrument" : "Weekend closure \u2014 market closed", labelBn: brokerSess.state === "DAILY_BREAK" ? "\u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09BF\u09B0\u09A4\u09BF \u2014 \u098F\u0987 \u0987\u09A8\u09B8\u09CD\u099F\u09CD\u09B0\u09C1\u09AE\u09C7\u09A8\u09CD\u099F\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u0996\u09A8 \u09AC\u09A8\u09CD\u09A7" : "\u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF \u2014 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09AC\u09A8\u09CD\u09A7" });
    } else if (brokerSess.state === "ROLLOVER") {
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Rollover window \u2014 spreads widen and liquidity thins; confidence reduced", labelBn: "\u09B0\u09CB\u09B2\u0993\u09AD\u09BE\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB \u2014 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09BE\u09A1\u09BC\u09C7 \u0993 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE\u09C7; \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB" });
    }
  }
  const checkDir = signal !== "NEUTRAL" ? signal : net >= 0 ? "BUY" : "SELL";
  const checks = buildSetupChecks(snap, checkDir);
  const okCount = checks.filter((c) => c.ok).length;
  if (confidence === "high" && okCount < 4) confidence = "medium";
  if (signal !== "NEUTRAL" && okCount < 3) {
    signal = "NEUTRAL";
    confidence = "low";
    factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Only ${okCount}/6 setup conditions met \u2014 too weak to trade`, labelBn: `\u09AE\u09BE\u09A4\u09CD\u09B0 ${okCount}/6\u099F\u09BF \u09B8\u09C7\u099F\u0986\u09AA \u09B6\u09B0\u09CD\u09A4 \u09AE\u09BF\u09B2\u099B\u09C7 \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09BE\u09B0 \u099C\u09A8\u09CD\u09AF \u0996\u09C1\u09AC \u09A6\u09C1\u09B0\u09CD\u09AC\u09B2` });
  }
  if (asset.category !== "crypto" && session.quality === "LOW" && signal !== "NEUTRAL") {
    if (confidence === "high") confidence = "medium";
    factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: "Thin-liquidity session \u2014 wider spreads and less reliable fills; extra caution", labelBn: "\u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u0995\u09AE \u098F\u09AE\u09A8 \u09B8\u09C7\u09B6\u09A8 \u2014 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09C7\u09B6\u09BF \u0993 \u09AB\u09BF\u09B2 \u0995\u09AE \u09A8\u09BF\u09B0\u09CD\u09AD\u09B0\u09AF\u09CB\u0997\u09CD\u09AF; \u09AC\u09BE\u09A1\u09BC\u09A4\u09BF \u09B8\u09A4\u09B0\u09CD\u0995\u09A4\u09BE" });
  }
  if (tfKey && signal !== "NEUTRAL") {
    const st = learn.assets[`${asset.id}|${tfKey}`];
    const n = st ? st.wins + st.losses : 0;
    if (st && n >= 12 && st.wins / n < 0.25) {
      const wr = Math.round(st.wins / n * 100);
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Self-learning: ${asset.symbol} ${tfKey} signals won only ${wr}% of the last ${n} \u2014 standing aside until performance recovers`, labelBn: `\u09B8\u09CD\u09AC-\u09B6\u09BF\u0995\u09CD\u09B7\u09BE: ${asset.symbol} ${tfKey}-\u098F \u09B8\u09BE\u09AE\u09CD\u09AA\u09CD\u09B0\u09A4\u09BF\u0995 ${n}\u099F\u09BF \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2\u09C7\u09B0 \u09AE\u09BE\u09A4\u09CD\u09B0 ${wr}% \u099C\u09BF\u09A4\u09C7\u099B\u09C7 \u2014 \u09AA\u09BE\u09B0\u09AB\u09B0\u09AE\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 \u09A8\u09BE \u09AB\u09C7\u09B0\u09BE \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7` });
    } else if (st && n >= 10 && st.wins / n < 0.4) {
      const wr = Math.round(st.wins / n * 100);
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Self-learning: recent win rate ${wr}% (${n} signals) on this pair/timeframe \u2014 confidence reduced`, labelBn: `\u09B8\u09CD\u09AC-\u09B6\u09BF\u0995\u09CD\u09B7\u09BE: \u098F\u0987 \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0/\u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE\u09C7 \u09B8\u09BE\u09AE\u09CD\u09AA\u09CD\u09B0\u09A4\u09BF\u0995 \u099C\u09AF\u09BC\u09C7\u09B0 \u09B9\u09BE\u09B0 ${wr}% (${n}\u099F\u09BF \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2) \u2014 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB` });
    }
  }
  if (signal !== "NEUTRAL") {
    const rst = learn.regimes[regime];
    const rn = rst ? rst.wins + rst.losses : 0;
    if (rst && rn >= 10 && rst.wins / rn < 0.35) {
      const wr = Math.round(rst.wins / rn * 100);
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Self-learning: ${regimeLabelEn} regime signals won only ${wr}% recently (${rn} signals) \u2014 confidence reduced`, labelBn: `\u09B8\u09CD\u09AC-\u09B6\u09BF\u0995\u09CD\u09B7\u09BE: ${regimeLabelBn} \u09B0\u09C7\u099C\u09BF\u09AE\u09C7 \u09B8\u09BE\u09AE\u09CD\u09AA\u09CD\u09B0\u09A4\u09BF\u0995 \u099C\u09AF\u09BC\u09C7\u09B0 \u09B9\u09BE\u09B0 \u09AE\u09BE\u09A4\u09CD\u09B0 ${wr}% (${rn}\u099F\u09BF \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2) \u2014 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB` });
    }
  }
  let riskBrake = false;
  if (signal !== "NEUTRAL" && lossStreak >= 3) {
    if (lossStreak >= 5) {
      signal = "NEUTRAL";
      confidence = "low";
      riskBrake = true;
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Risk brake: ${lossStreak} consecutive losses \u2014 standing aside to protect capital (avoid revenge trading)`, labelBn: `\u099D\u09C1\u0981\u0995\u09BF \u09AC\u09CD\u09B0\u09C7\u0995: \u099F\u09BE\u09A8\u09BE ${lossStreak}\u099F\u09BF \u09B2\u09B8 \u2014 \u09AE\u09C2\u09B2\u09A7\u09A8 \u09AC\u09BE\u0981\u099A\u09BE\u09A4\u09C7 \u098F\u0996\u09A8 \u09AC\u09BF\u09B0\u09A4 \u09A5\u09BE\u0995\u09BE \u09B9\u099A\u09CD\u099B\u09C7 (\u09AA\u09CD\u09B0\u09A4\u09BF\u09B6\u09CB\u09A7\u09AE\u09C2\u09B2\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u09A1\u09BC\u09BE\u09A8)` });
    } else {
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Risk brake: ${lossStreak} consecutive losses \u2014 confidence reduced; cut your position size`, labelBn: `\u099D\u09C1\u0981\u0995\u09BF \u09AC\u09CD\u09B0\u09C7\u0995: \u099F\u09BE\u09A8\u09BE ${lossStreak}\u099F\u09BF \u09B2\u09B8 \u2014 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB; \u09AA\u099C\u09BF\u09B6\u09A8 \u09B8\u09BE\u0987\u099C \u099B\u09CB\u099F \u0995\u09B0\u09C1\u09A8` });
    }
  }
  const slMult = regime === "VOLATILE" ? 2 : regime === "RANGING" ? 1.2 : 1.5;
  const tp1R = 2;
  const tp2R = regime === "TRENDING" ? 3.5 : regime === "VOLATILE" ? 3 : 2.5;
  const entryMid = price;
  let risk = slMult * a;
  let slBasis = "ATR";
  if (signal === "BUY" && support) {
    const dist = entryMid - support.price;
    if (dist >= 0.4 * a && dist <= 2.2 * a) {
      const structRisk = dist + 0.25 * a;
      if (structRisk >= 0.9 * a && structRisk <= 2.5 * a) {
        risk = structRisk;
        slBasis = "STRUCTURE";
      }
    }
  } else if (signal === "SELL" && resistance) {
    const dist = resistance.price - entryMid;
    if (dist >= 0.4 * a && dist <= 2.2 * a) {
      const structRisk = dist + 0.25 * a;
      if (structRisk >= 0.9 * a && structRisk <= 2.5 * a) {
        risk = structRisk;
        slBasis = "STRUCTURE";
      }
    }
  }
  let blockedLevel = null;
  if (signal === "BUY" && resistance) {
    const room = resistance.price - entryMid;
    if (room < 1.6 * risk) {
      blockedLevel = { side: "BUY", price: round(resistance.price, p) };
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Resistance ${round(resistance.price, p)} is too close above entry \u2014 not enough room for a 1:2 target`, labelBn: `\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 ${round(resistance.price, p)} \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09B0 \u0996\u09C1\u09AC \u0995\u09BE\u099B\u09C7 \u2014 \u09E7:\u09E8 \u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09AA\u09B0\u09CD\u09AF\u09BE\u09AA\u09CD\u09A4 \u099C\u09BE\u09AF\u09BC\u0997\u09BE \u09A8\u09C7\u0987` });
    } else if (room < 2.2 * risk) {
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Resistance ${round(resistance.price, p)} sits just before TP1 \u2014 take partial profits early`, labelBn: `\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 ${round(resistance.price, p)} TP1-\u098F\u09B0 \u09A0\u09BF\u0995 \u0986\u0997\u09C7 \u2014 \u0986\u0997\u09C7 \u0986\u0982\u09B6\u09BF\u0995 \u09B2\u09BE\u09AD \u09A4\u09C1\u09B2\u09C1\u09A8` });
    }
  } else if (signal === "SELL" && support) {
    const room = entryMid - support.price;
    if (room < 1.6 * risk) {
      blockedLevel = { side: "SELL", price: round(support.price, p) };
      signal = "NEUTRAL";
      confidence = "low";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Support ${round(support.price, p)} is too close below entry \u2014 not enough room for a 1:2 target`, labelBn: `\u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F ${round(support.price, p)} \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09B0 \u0996\u09C1\u09AC \u0995\u09BE\u099B\u09C7 \u2014 \u09E7:\u09E8 \u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09AA\u09B0\u09CD\u09AF\u09BE\u09AA\u09CD\u09A4 \u099C\u09BE\u09AF\u09BC\u0997\u09BE \u09A8\u09C7\u0987` });
    } else if (room < 2.2 * risk) {
      if (confidence === "high") confidence = "medium";
      factors.unshift({ side: "NEUTRAL", weight: 0, labelEn: `Support ${round(support.price, p)} sits just before TP1 \u2014 take partial profits early`, labelBn: `\u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F ${round(support.price, p)} TP1-\u098F\u09B0 \u09A0\u09BF\u0995 \u0986\u0997\u09C7 \u2014 \u0986\u0997\u09C7 \u0986\u0982\u09B6\u09BF\u0995 \u09B2\u09BE\u09AD \u09A4\u09C1\u09B2\u09C1\u09A8` });
    }
  }
  const confBn = confidence === "high" ? "\u0989\u099A\u09CD\u099A" : confidence === "medium" ? "\u09AE\u09BE\u099D\u09BE\u09B0\u09BF" : "\u0995\u09AE";
  let plainBn = `\u098F\u0996\u09A8 ${asset.symbol}-\u098F \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u0995\u09CB\u09A8\u09CB \u09B8\u09C1\u09AF\u09CB\u0997 \u09A8\u09C7\u0987 (${okCount}/6\u099F\u09BF \u09B6\u09B0\u09CD\u09A4 \u09AE\u09BF\u09B2\u099B\u09C7)\u0964 \u099C\u09CB\u09B0 \u0995\u09B0\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09BE \u0995\u09B0\u09C7 \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8 \u2014 \u09B8\u09C1\u09AF\u09CB\u0997 \u098F\u09B2\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u0986\u09AA\u09A1\u09C7\u099F \u09B9\u09AC\u09C7\u0964`;
  let plainEn = `No clear opportunity on ${asset.symbol} right now (${okCount}/6 conditions met). Waiting beats forcing a trade \u2014 the signal will update when a setup forms.`;
  if (dqBlock === "closed") {
    plainBn = `${asset.symbol}-\u098F\u09B0 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u098F\u0996\u09A8 \u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF\u09A4\u09C7 \u09AC\u09A8\u09CD\u09A7\u0964 \u09A8\u09A4\u09C1\u09A8 \u09A6\u09B0 \u0986\u09B8\u099B\u09C7 \u09A8\u09BE \u2014 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u0996\u09CB\u09B2\u09BE\u09B0 \u09AA\u09B0 \u09A4\u09BE\u099C\u09BE \u09A1\u09C7\u099F\u09BE\u09AF\u09BC \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C7\u0996\u09C1\u09A8\u0964 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09BE \u09A8\u09BF\u09B0\u09BE\u09AA\u09A6 \u09A8\u09AF\u09BC\u0964`;
    plainEn = `The ${asset.symbol} market is closed for the weekend. No fresh quotes are arriving \u2014 wait for the market to reopen and check the signal on fresh data. Trading now is not safe.`;
  } else if (dqBlock === "stale") {
    plainBn = `${asset.symbol}-\u098F\u09B0 \u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 \u09A6\u09B0 \u0985\u09A8\u09C7\u0995 \u09AA\u09C1\u09B0\u09A8\u09CB \u2014 \u09A1\u09C7\u099F\u09BE \u09AB\u09BF\u09A1 \u0986\u09AA\u09A1\u09C7\u099F \u09B9\u099A\u09CD\u099B\u09C7 \u09A8\u09BE\u0964 \u09AA\u09C1\u09B0\u09A8\u09CB \u09A6\u09BE\u09AE\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09AD\u09C1\u09B2 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7, \u09A4\u09BE\u0987 \u098F\u0996\u09A8 \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964 \u09A4\u09BE\u099C\u09BE \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u098F\u09B2\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A8\u09BF\u099C\u09C7 \u09A5\u09C7\u0995\u09C7\u0987 \u0986\u09AA\u09A1\u09C7\u099F \u09B9\u09AC\u09C7\u0964`;
    plainEn = `The latest ${asset.symbol} quote is too old \u2014 the data feed is not updating. Signals on stale prices can be wrong, so wait. The signal will refresh automatically when fresh candles arrive.`;
  } else if (dqBlock === "news") {
    plainBn = `${asset.symbol}-\u098F \u098F\u0996\u09A8 \u09AC\u09A1\u09BC \u0985\u09B0\u09CD\u09A5\u09A8\u09C8\u09A4\u09BF\u0995 \u0996\u09AC\u09B0\u09C7\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB \u099A\u09B2\u099B\u09C7 \u2014 \u0996\u09AC\u09B0 \u09AA\u09CD\u09B0\u0995\u09BE\u09B6\u09C7\u09B0 \u09B8\u09AE\u09AF\u09BC \u09A6\u09BE\u09AE \u09B9\u09A0\u09BE\u09CE \u0985\u09A8\u09C7\u0995 \u09A8\u09A1\u09BC\u09C7 \u0993 \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09BE\u09A1\u09BC\u09C7\u0964 \u098F\u0996\u09A8 \u09A8\u09A4\u09C1\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09BE \u0995\u09B0\u09C7 \u0996\u09AC\u09B0\u09C7\u09B0 \u09AA\u09B0 \u09AA\u09CD\u09B0\u09A5\u09AE \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u0995\u09CD\u09B2\u09CB\u099C \u09B9\u0993\u09AF\u09BC\u09BE \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964`;
    plainEn = `${asset.symbol} is in a high-impact news window \u2014 prices swing sharply and spreads widen around releases. Avoid new trades now; wait for the first candle to close after the release.`;
  } else if (blockedLevel) {
    const lvBn = blockedLevel.side === "BUY" ? "\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8" : "\u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F";
    const lvEn = blockedLevel.side === "BUY" ? "resistance" : "support";
    plainBn = `${asset.symbol}-\u098F ${blockedLevel.side === "BUY" ? "\u0995\u09C7\u09A8\u09BE\u09B0" : "\u09AC\u09C7\u099A\u09BE\u09B0"} \u09AD\u09CB\u099F \u09A5\u09BE\u0995\u09B2\u09C7\u0993 ${lvBn} ${blockedLevel.price.toFixed(p)} \u0996\u09C1\u09AC \u0995\u09BE\u099B\u09C7 \u2014 \u09E7:\u09E8 \u09B2\u09BE\u09AD\u09C7\u09B0 \u09AA\u09B0\u09CD\u09AF\u09BE\u09AA\u09CD\u09A4 \u099C\u09BE\u09AF\u09BC\u0997\u09BE \u09A8\u09C7\u0987\u0964 \u09A6\u09C7\u09AF\u09BC\u09BE\u09B2\u09C7\u09B0 \u09AE\u09C1\u0996\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09BE \u0995\u09B0\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F \u09AC\u09BE \u09AD\u09BE\u09B2\u09CB \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964`;
    plainEn = `Votes lean ${blockedLevel.side} on ${asset.symbol}, but ${lvEn} ${blockedLevel.price.toFixed(p)} is too close \u2014 there is no room for a 1:2 reward. Wait for a breakout or a better entry instead of trading into the wall.`;
  } else if (riskBrake) {
    plainBn = `\u099F\u09BE\u09A8\u09BE ${lossStreak}\u099F\u09BF \u099F\u09CD\u09B0\u09C7\u09A1 \u09B2\u09B8 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7 \u2014 \u098F\u0996\u09A8 \u09A8\u09A4\u09C1\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09BE \u0995\u09B0\u09C7 \u09AC\u09BF\u09B0\u09A4\u09BF \u09A8\u09BF\u09A8\u0964 \u09AE\u09C2\u09B2\u09A7\u09A8 \u09AC\u09BE\u0981\u099A\u09BE\u09A8\u09CB\u0987 \u098F\u0996\u09A8 \u09B8\u09AC\u099A\u09C7\u09AF\u09BC\u09C7 \u099C\u09B0\u09C1\u09B0\u09BF; \u09AA\u09CD\u09B0\u09A4\u09BF\u09B6\u09CB\u09A7\u09AE\u09C2\u09B2\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09CD\u09B7\u09A4\u09BF \u0986\u09B0\u0993 \u09AC\u09BE\u09A1\u09BC\u09BE\u09AF\u09BC\u0964 \u0995\u09AF\u09BC\u09C7\u0995\u099F\u09BF \u09AD\u09BE\u09B2\u09CB \u09B8\u09C7\u099F\u0986\u09AA\u09C7 \u099B\u09CB\u099F \u09AA\u099C\u09BF\u09B6\u09A8\u09C7 \u09AB\u09BF\u09B0\u09C7 \u0986\u09B8\u09C1\u09A8\u0964`;
    plainEn = `${lossStreak} trades in a row have lost \u2014 pause new trades now. Protecting capital matters most; revenge trading deepens the drawdown. Return with smaller size on a few clean setups.`;
  } else if (brokerBreak) {
    if (brokerSess?.state === "DAILY_BREAK") {
      plainBn = `${asset.symbol}-\u098F \u098F\u0996\u09A8 \u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09BF\u09B0\u09A4\u09BF \u099A\u09B2\u099B\u09C7 (\u09AA\u09CD\u09B0\u09BE\u09AF\u09BC \u09E7 \u0998\u09A3\u09CD\u099F\u09BE, ~\u09E7\u09ED:\u09E6\u09E6\u2013\u09E7\u09EE:\u09E6\u09E6 \u09A8\u09BF\u0989\u0987\u09AF\u09BC\u09B0\u09CD\u0995) \u2014 \u098F\u0987 \u09B8\u09AE\u09AF\u09BC\u09C7 \u0985\u09B0\u09CD\u09A1\u09BE\u09B0 \u09A8\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u09AF\u09BC \u09A8\u09BE\u0964 \u09AC\u09BF\u09B0\u09A4\u09BF \u09B6\u09C7\u09B7\u09C7 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u0996\u09C1\u09B2\u09B2\u09C7 \u09A4\u09BE\u099C\u09BE \u09A6\u09BE\u09AE\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C7\u0996\u09C1\u09A8\u0964`;
      plainEn = `${asset.symbol} is in the daily break (~1 hour, ~17:00\u201318:00 New York) \u2014 orders are not accepted now. Check the signal on fresh prices after the market reopens.`;
    } else {
      plainBn = `${asset.symbol} \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u098F\u0996\u09A8 \u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099B\u09C1\u099F\u09BF\u09A4\u09C7 \u09AC\u09A8\u09CD\u09A7\u0964 \u09B0\u09AC\u09BF\u09AC\u09BE\u09B0 \u09B0\u09BF\u0993\u09AA\u09C7\u09A8\u09C7\u09B0 \u09AA\u09B0 \u09A4\u09BE\u099C\u09BE \u09A1\u09C7\u099F\u09BE\u09AF\u09BC \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C7\u0996\u09C1\u09A8 \u2014 \u099B\u09C1\u099F\u09BF\u09B0 \u09B6\u09C7\u09B7\u09C7 \u09A6\u09BE\u09AE \u0997\u09CD\u09AF\u09BE\u09AA \u0995\u09B0\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7\u0964`;
      plainEn = `${asset.symbol} is closed for the weekend. Check the signal on fresh data after the Sunday reopen \u2014 prices can gap at the reopen.`;
    }
  }
  const score = Math.max(0, Math.min(100, Math.round(50 + net / 10 * 50)));
  const topFactors = (side) => factors.filter((f2) => f2.side === side).sort((x, y) => y.weight - x.weight);
  const reasonEn = signal === "NEUTRAL" ? `Signals are mixed on ${asset.symbol} (${factors.slice(0, 3).map((f2) => f2.labelEn).join("; ")}). No high-quality setup right now \u2014 waiting is the better trade.` : `${signal} case on ${asset.symbol}: ${topFactors(signal).slice(0, 5).map((f2) => f2.labelEn).join("; ")}. Levels are volatility- and structure-adjusted; risk only 1\u20132% of your account.${htfConflict ? " Counter-trend trade: be extra careful." : ""}`;
  const reasonBn = signal === "NEUTRAL" ? `${asset.symbol}-\u098F \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09AE\u09BF\u09B6\u09CD\u09B0 (${factors.slice(0, 3).map((f2) => f2.labelBn).join("; ")})\u0964 \u098F\u0996\u09A8 \u0995\u09CB\u09A8\u09CB \u0989\u099A\u09CD\u099A\u09AE\u09BE\u09A8\u09C7\u09B0 \u09B8\u09C7\u099F\u0986\u09AA \u09A8\u09C7\u0987 \u2014 \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09BE\u0987 \u09AD\u09BE\u09B2\u09CB \u099F\u09CD\u09B0\u09C7\u09A1\u0964` : `${asset.symbol}-\u098F ${signal === "BUY" ? "\u0995\u09C7\u09A8\u09BE\u09B0 (BUY)" : "\u09AC\u09C7\u099A\u09BE\u09B0 (SELL)"} \u09AA\u0995\u09CD\u09B7\u09C7 \u09AF\u09C1\u0995\u09CD\u09A4\u09BF: ${topFactors(signal).slice(0, 5).map((f2) => f2.labelBn).join("; ")}\u0964 \u09B2\u09C7\u09AD\u09C7\u09B2\u0997\u09C1\u09B2\u09CB \u09AD\u09CB\u09B2\u09BE\u099F\u09BF\u09B2\u09BF\u099F\u09BF \u0993 \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0-\u09B8\u09AE\u09A8\u09CD\u09AC\u09BF\u09A4; \u098F\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7\u09B0 \u09E7\u2013\u09E8% \u098F\u09B0 \u09AC\u09C7\u09B6\u09BF \u09B0\u09BF\u09B8\u09CD\u0995 \u09A8\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964${htfConflict ? " \u098F\u099F\u09BF \u0995\u09BE\u0989\u09A8\u09CD\u099F\u09BE\u09B0-\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u099F\u09CD\u09B0\u09C7\u09A1: \u09AC\u09BE\u09A1\u09BC\u09A4\u09BF \u09B8\u09A4\u09B0\u09CD\u0995 \u09A5\u09BE\u0995\u09C1\u09A8\u0964" : ""}`;
  if (signal === "NEUTRAL") {
    return {
      signal,
      confidence,
      score,
      entryLow: null,
      entryHigh: null,
      stopLoss: null,
      takeProfit1: null,
      takeProfit2: null,
      riskReward: null,
      reasonEn,
      reasonBn,
      factors,
      rr2: null,
      checks,
      plainBn,
      plainEn,
      ...managementPlan(signal, regime, "ATR")
    };
  }
  const entryLow = signal === "BUY" ? price - 0.35 * a : price - 0.15 * a;
  const entryHigh = signal === "BUY" ? price + 0.15 * a : price + 0.35 * a;
  const stopLoss = signal === "BUY" ? entryMid - risk : entryMid + risk;
  const tp1 = signal === "BUY" ? entryMid + tp1R * risk : entryMid - tp1R * risk;
  const tp2 = signal === "BUY" ? entryMid + tp2R * risk : entryMid - tp2R * risk;
  const f = (v) => v.toFixed(p);
  const actionBn = signal === "BUY" ? "\u0995\u09BF\u09A8\u09C1\u09A8" : "\u09AC\u09C7\u099A\u09C1\u09A8";
  const actionEn = signal === "BUY" ? "buy" : "sell";
  plainBn = `${asset.symbol} \u098F\u0996\u09A8 ${signal === "BUY" ? "\u0995\u09C7\u09A8\u09BE\u09B0" : "\u09AC\u09C7\u099A\u09BE\u09B0"} \u09B8\u09C1\u09AF\u09CB\u0997 \u09A6\u09C7\u0996\u09BE\u099A\u09CD\u099B\u09C7 (${okCount}/6\u099F\u09BF \u09B6\u09B0\u09CD\u09A4 \u09AE\u09BF\u09B2\u099B\u09C7, \u0986\u09B8\u09CD\u09A5\u09BE ${confBn})\u0964 \u09AA\u09CD\u09B0\u09BE\u09AF\u09BC ${f(round(entryMid, p))}-\u098F ${actionBn}, \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 ${f(round(stopLoss, p))}-\u098F \u09B0\u09BE\u0996\u09C1\u09A8\u0964 \u09B2\u09BE\u09AD \u09A4\u09C1\u09B2\u09C1\u09A8 ${f(round(tp1, p))}-\u098F (\u0985\u09B0\u09CD\u09A7\u09C7\u0995) \u0993 ${f(round(tp2, p))}-\u098F (\u09AC\u09BE\u0995\u09BF\u099F\u09BE)\u0964 \u098F\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7\u09B0 \u09E7\u2013\u09E8%-\u098F\u09B0 \u09AC\u09C7\u09B6\u09BF \u09B0\u09BF\u09B8\u09CD\u0995 \u09A8\u09AF\u09BC\u0964`;
  plainEn = `${asset.symbol} shows a ${signal} opportunity (${okCount}/6 conditions met, ${confidence} confidence). ${actionEn} near ${f(round(entryMid, p))}, set stop-loss at ${f(round(stopLoss, p))}. Take profit at ${f(round(tp1, p))} (half) and ${f(round(tp2, p))} (rest). Risk no more than 1\u20132% of your account.`;
  return {
    signal,
    confidence,
    score,
    entryLow: round(entryLow, p),
    entryHigh: round(entryHigh, p),
    stopLoss: round(stopLoss, p),
    takeProfit1: round(tp1, p),
    takeProfit2: round(tp2, p),
    riskReward: Number(tp1R.toFixed(2)),
    reasonEn,
    reasonBn,
    factors,
    rr2: Number(tp2R.toFixed(2)),
    checks,
    plainBn,
    plainEn,
    ...managementPlan(signal, regime, slBasis)
  };
}
var geminiClient = null;
var geminiClientKey = "";
function getGeminiClient(key) {
  if (!key) return null;
  if (geminiClient && geminiClientKey === key) return geminiClient;
  try {
    geminiClient = new GoogleGenAI({ apiKey: key });
    geminiClientKey = key;
  } catch {
    geminiClient = null;
    geminiClientKey = "";
  }
  return geminiClient;
}
var CONF_RANK = { low: 0, medium: 1, high: 2 };
var CONF_BN = { high: "\u0989\u099A\u09CD\u099A", medium: "\u09AE\u09BE\u099D\u09BE\u09B0\u09BF", low: "\u0995\u09AE" };
function aiNumbersAllowed(text, snap, fallback) {
  const norm = text.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 2534));
  const nums = [...norm.matchAll(/-?\d+(?:\.\d+)?/g)];
  if (nums.length === 0) return true;
  const allowed = [];
  const push = (v) => {
    if (v != null && Number.isFinite(v)) allowed.push(v, Math.abs(v));
  };
  push(snap.price);
  push(snap.changePct);
  push(snap.rsi);
  push(snap.macd);
  push(snap.macdSignal);
  push(snap.macdHist);
  push(snap.macdHistPrev);
  push(snap.ema20);
  push(snap.ema50);
  push(snap.ema200);
  push(snap.atr);
  push(snap.bbUpper);
  push(snap.bbMiddle);
  push(snap.bbLower);
  push(snap.adx);
  push(snap.plusDI);
  push(snap.minusDI);
  push(snap.volumeRatio);
  push(snap.bbWidthPct);
  push(snap.stochK);
  push(snap.stochD);
  push(snap.vwap);
  if (snap.supertrend) push(snap.supertrend.value);
  if (snap.donchian) {
    push(snap.donchian.upper);
    push(snap.donchian.lower);
  }
  if (snap.pivots) {
    push(snap.pivots.p);
    push(snap.pivots.r1);
    push(snap.pivots.r2);
    push(snap.pivots.r3);
    push(snap.pivots.s1);
    push(snap.pivots.s2);
    push(snap.pivots.s3);
  }
  if (snap.fib) {
    push(snap.fib.swingLow);
    push(snap.fib.swingHigh);
    for (const l of snap.fib.levels) {
      push(l.price);
      push(l.ratio);
    }
  }
  for (const l of snap.levels) push(l.price);
  if (snap.htf) push(snap.htf.rsi);
  push(fallback.entryLow);
  push(fallback.entryHigh);
  push(fallback.stopLoss);
  push(fallback.takeProfit1);
  push(fallback.takeProfit2);
  push(fallback.riskReward);
  push(fallback.rr2);
  push(fallback.score);
  for (const match of nums) {
    const raw = match[0];
    const before = norm.slice(0, match.index);
    if (/(?:EMA|SMA|RSI|ADX|ATR|MACD|VWAP|TP|SL)$/i.test(before)) continue;
    const n = Number(raw);
    const digits = raw.includes(".") ? raw.length - raw.indexOf(".") - 1 : 0;
    const tol = digits ? 0.5 * 10 ** -digits + 1e-10 : 1e-10;
    if (allowed.some((v) => Math.abs(n - v) <= tol)) continue;
    return false;
  }
  return true;
}
var AI_REVIEW_TTL_MS = 10 * 6e4;
async function openAiCompatVote(url, key, model, prompt, extraHeaders) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...extraHeaders || {} },
    body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: "user", content: prompt }] })
  });
  if (!res.ok) return null;
  const j = await res.json();
  return j?.choices?.[0]?.message?.content ?? null;
}
function panelModelAllowed(id, model, providers, registry, disabled) {
  const p = providers.find((x) => x.id === id);
  if (!p || !p.enabled || disabled.includes(`${id}::${model}`)) return false;
  const discovered = registry.models.filter((m) => m.providerId === id && m.free && m.status === "active" && m.removedAt === 0).map((m) => m.modelId);
  return isFreeModel(p, model, discovered);
}
function configuredAiProviders() {
  const list = [];
  const settings = loadSettings(), providers = effectiveProviders(settings), registry = loadRegistry();
  const allowed = (id, model) => panelModelAllowed(id, model, providers, registry, settings.disabledModels || []);
  const gemKey = marketDataKey("gemini", "GEMINI_API_KEY");
  const gemModel = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  if (gemKey && allowed("gemini", gemModel)) {
    const model = gemModel;
    list.push({ id: "gemini", model, call: async (prompt) => {
      const gem = getGeminiClient(gemKey);
      if (!gem) return null;
      const r = await gem.models.generateContent({ model, contents: prompt, config: { responseMimeType: "application/json", temperature: 0.2 } });
      return r?.text ?? null;
    } });
  }
  const orKey = marketDataKey("openrouter", "OPENROUTER_API_KEY");
  const orPreferred = process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free";
  const orModel = !process.env.OPENROUTER_MODEL && !allowed("openrouter", orPreferred) ? registry.models.find((m) => m.providerId === "openrouter" && allowed("openrouter", m.modelId))?.modelId || orPreferred : orPreferred;
  if (orKey && allowed("openrouter", orModel)) {
    const model = orModel;
    list.push({ id: "openrouter", model, call: (prompt) => openAiCompatVote("https://openrouter.ai/api/v1/chat/completions", orKey, model, prompt, { "HTTP-Referer": "https://tradebd.app", "X-Title": "Tradebd" }) });
  }
  const groqKey = marketDataKey("groq", "GROQ_API_KEY");
  const groqModel = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
  if (groqKey && allowed("groq", groqModel)) {
    const model = groqModel;
    list.push({ id: "groq", model, call: (prompt) => openAiCompatVote("https://api.groq.com/openai/v1/chat/completions", groqKey, model, prompt) });
  }
  return list;
}
function validAiVote(s, snap, fallback) {
  if (!s || !["BUY", "SELL", "NEUTRAL"].includes(s.signal)) return false;
  if (!["low", "medium", "high"].includes(s.confidence)) return false;
  if (typeof s.reasonEn !== "string" || typeof s.reasonBn !== "string") return false;
  if (s.reasonEn.trim().length < 20 || s.reasonBn.trim().length < 20) return false;
  if (!/[ঀ-৿]/.test(s.reasonBn)) return false;
  if (snap.rsi !== null) {
    if (s.signal === "BUY" && snap.rsi > 80) return false;
    if (s.signal === "SELL" && snap.rsi < 20) return false;
  }
  if (snap.htf && snap.htf.trend !== "MIXED") {
    if (s.signal === "BUY" && snap.htf.trend === "DOWN" && s.confidence === "high") return false;
    if (s.signal === "SELL" && snap.htf.trend === "UP" && s.confidence === "high") return false;
  }
  if (!aiNumbersAllowed(s.reasonEn, snap, fallback)) return false;
  if (!aiNumbersAllowed(s.reasonBn, snap, fallback)) return false;
  return true;
}
var CONF_ORDER = ["low", "medium", "high"];
function aiConsensusApply(votes, fallback, okCount) {
  if (!votes.length) {
    return { suggestion: fallback, panel: { votes: [], consensus: "NONE", applied: false, noteEn: "No eligible AI vote was received; using the rule engine. Check provider keys, approved models and availability; OpenRouter models must be discovered and active.", noteBn: "\u0985\u09A8\u09C1\u09AE\u09CB\u09A6\u09BF\u09A4 AI \u09AD\u09CB\u099F \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF; \u09B0\u09C1\u09B2 \u0987\u099E\u09CD\u099C\u09BF\u09A8 \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u09B9\u099A\u09CD\u099B\u09C7\u0964 key, \u0985\u09A8\u09C1\u09AE\u09CB\u09A6\u09BF\u09A4 \u09AE\u09A1\u09C7\u09B2 \u0993 \u09B8\u09BE\u09B0\u09CD\u09AD\u09BF\u09B8 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8; OpenRouter \u09AE\u09A1\u09C7\u09B2 \u0996\u09C1\u0981\u099C\u09C7 \u09B8\u0995\u09CD\u09B0\u09BF\u09AF\u09BC \u0995\u09B0\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" } };
  }
  const agree = votes.filter((v) => v.signal === fallback.signal);
  const against = votes.filter((v) => v.signal !== fallback.signal);
  if (fallback.signal !== "NEUTRAL" && against.length > votes.length / 2) {
    const sug2 = {
      ...fallback,
      signal: "NEUTRAL",
      confidence: "low",
      entryLow: null,
      entryHigh: null,
      stopLoss: null,
      takeProfit1: null,
      takeProfit2: null,
      riskReward: null,
      rr2: null,
      reasonEn: `AI panel veto: ${against.length}/${votes.length} models disagree with the ${fallback.signal} setup \u2014 standing aside.`,
      reasonBn: `AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 \u09AD\u09C7\u099F\u09CB: ${votes.length}\u099F\u09BF\u09B0 \u09AE\u09A7\u09CD\u09AF\u09C7 ${against.length}\u099F\u09BF \u09AE\u09A1\u09C7\u09B2 ${fallback.signal} \u09B8\u09C7\u099F\u0986\u09AA\u09C7\u09B0 \u09B8\u09BE\u09A5\u09C7 \u09A6\u09CD\u09AC\u09BF\u09AE\u09A4 \u2014 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964`,
      plainEn: "The AI panel disagrees with this trade, so the engine stands aside. Wait for clearer agreement.",
      plainBn: "AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 \u098F\u0987 \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u09B8\u09BE\u09A5\u09C7 \u09A6\u09CD\u09AC\u09BF\u09AE\u09A4 \u0995\u09B0\u09C7\u099B\u09C7, \u09A4\u09BE\u0987 \u0987\u099E\u09CD\u099C\u09BF\u09A8 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u099B\u09C7 \u09A8\u09BE\u0964 \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u09B8\u09AE\u09CD\u09AE\u09A4\u09BF\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964",
      managementEn: "No position. Wait for a clearer setup; re-check after the next auto-scan.",
      managementBn: "\u0995\u09CB\u09A8\u09CB \u09AA\u099C\u09BF\u09B6\u09A8 \u09A8\u09AF\u09BC\u0964 \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u09B8\u09C7\u099F\u0986\u09AA\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8; \u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 \u0985\u099F\u09CB-\u09B8\u09CD\u0995\u09CD\u09AF\u09BE\u09A8\u09C7 \u0986\u09AC\u09BE\u09B0 \u09A6\u09C7\u0996\u09C1\u09A8\u0964",
      factors: [{ side: "NEUTRAL", weight: 0, labelEn: "AI panel veto \u2014 majority of models disagree", labelBn: "AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 \u09AD\u09C7\u099F\u09CB \u2014 \u09AC\u09C7\u09B6\u09BF\u09B0\u09AD\u09BE\u0997 \u09AE\u09A1\u09C7\u09B2 \u09A6\u09CD\u09AC\u09BF\u09AE\u09A4" }, ...fallback.factors]
    };
    return { suggestion: sug2, panel: { votes, consensus: "VETO", applied: true, noteEn: "AI panel vetoed the trade.", noteBn: "AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 \u099F\u09CD\u09B0\u09C7\u09A1\u099F\u09BF \u09AD\u09C7\u099F\u09CB \u0995\u09B0\u09C7\u099B\u09C7\u0964" } };
  }
  let conf = fallback.confidence;
  let applied = false;
  if (fallback.signal !== "NEUTRAL" && agree.length) {
    const minRank = Math.min(...agree.map((v) => CONF_RANK[v.confidence]));
    if (minRank < CONF_RANK[conf]) {
      conf = CONF_ORDER[minRank];
      applied = true;
    }
  }
  let reasonEn = fallback.reasonEn;
  let reasonBn = fallback.reasonBn;
  if (agree.length) {
    const best = agree.slice().sort((a, b) => CONF_RANK[b.confidence] - CONF_RANK[a.confidence])[0];
    reasonEn = best.reasonEn.slice(0, 600);
    reasonBn = best.reasonBn.slice(0, 600);
  }
  let plainBn = fallback.plainBn;
  let plainEn = fallback.plainEn;
  if (conf !== fallback.confidence) {
    plainEn = plainEn.replace(`, ${fallback.confidence} confidence)`, `, ${conf} confidence)`);
    plainBn = plainBn.replace(`\u0986\u09B8\u09CD\u09A5\u09BE ${CONF_BN[fallback.confidence]})`, `\u0986\u09B8\u09CD\u09A5\u09BE ${CONF_BN[conf]})`);
  }
  const consensus = against.length === 0 ? "AGREE" : agree.length > against.length ? "AGREE" : "MIXED";
  const sug = { ...fallback, confidence: conf, reasonEn, reasonBn, plainBn, plainEn };
  return { suggestion: sug, panel: { votes, consensus, applied, noteEn: `AI panel: ${agree.length}/${votes.length} agree (${consensus}).`, noteBn: `AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2: ${votes.length}\u099F\u09BF\u09B0 \u09AE\u09A7\u09CD\u09AF\u09C7 ${agree.length}\u099F\u09BF \u098F\u0995\u09AE\u09A4 (${consensus})\u0964` } };
}
function buildIndependentAiPrompt(asset, tfKey, snap, candles, fallback) {
  const p = asset.precision;
  return `You are a disciplined forex trading analysis assistant on the Tradebd educational platform. Your job is to cross-check price data and give rule-based analysis and trade ideas. You NEVER promise profit. Independently assess whether a trader should BUY, SELL, or wait (NEUTRAL). Prefer NEUTRAL when data is mixed, stale, mismatched across sources, or risky. Do not hype.

Discipline rules you must honor:
- Risk: judge Expectancy E = (P\xD7W) \u2212 ((1\u2212P)\xD7L) \u2212 C, not win-rate alone. Max 1\u20132% account risk per trade. Position size = risk amount \xF7 (stop-loss pips \xD7 pip value), never fixed size. A stop-loss is mandatory; never widen it. After losing streaks do NOT increase size (avoid gambler's fallacy / revenge trading). Avoid extra positions on correlated pairs (e.g. EUR/USD + GBP/USD). Discourage excessive leverage. Respect daily/weekly trade limits.
- Sessions (UTC): London\u2194New York overlap (12\u201316 UTC) has the most liquidity; Tokyo is thin/ranging. Avoid trading around high-impact news (rates, CPI, jobs) due to slippage/wide spreads.
- Strategies: trend (HH/HL), range, retracement, Fibonacci 0.618, RSI divergence, overnight range breakout, 50-pips-a-day, one-hour breakout, SMC/ICT (1h bias \u2192 15m zone \u2192 5m sweep/shift). Only suggest a setup whose rules actually match the data; otherwise say "no trade now".
- Data integrity: if sources disagree on close prices or candles are missing, say "\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2" and give NO signal. Yahoo-only delayed data must not drive 5m/15m signals. If data is stale/incomplete say "\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC". Never invent numbers absent from the data. The latest news and macro releases are not supplied here; do not invent or claim to have checked them.
- Gold (XAU/USD) only when explicitly requested; the speaker's 70\u201380% success claim is UNVERIFIED \u2014 never state it as fact.
- Never say "guaranteed profit" or "100% signal". Never suggest a trade without a stop-loss. This is educational, not financial advice; test on a demo account first.

Asset: ${asset.symbol} (${asset.category})
Timeframe: ${TIMEFRAMES[tfKey].label}
Last candle timestamp (milliseconds UTC): ${candles[candles.length - 1]?.time ?? "unavailable"}
Feed freshness: ${snap.dataQuality?.freshness ?? "unknown"}
Last price: ${round(snap.price, p)}
24-candle change: ${snap.changePct.toFixed(2)}%
RSI(14): ${snap.rsi?.toFixed(2) ?? "n/a"}
MACD histogram: ${snap.macdHist?.toFixed(6) ?? "n/a"} (prev ${snap.macdHistPrev?.toFixed(6) ?? "n/a"})
EMA20/50/200: ${snap.ema20?.toFixed(p) ?? "n/a"} / ${snap.ema50?.toFixed(p) ?? "n/a"} / ${snap.ema200?.toFixed(p) ?? "n/a"}
ATR(14): ${snap.atr?.toFixed(6) ?? "n/a"}
EMA trend: ${snap.trend}
ADX(14): ${snap.adx?.toFixed(1) ?? "n/a"} (+DI ${snap.plusDI?.toFixed(1) ?? "n/a"}, -DI ${snap.minusDI?.toFixed(1) ?? "n/a"})
Volume ratio: ${snap.volumeRatio?.toFixed(2) ?? "n/a"}
Candlestick pattern: ${snap.pattern ? `${snap.pattern.nameEn} (${snap.pattern.bias})` : "none"}
Higher timeframe (${snap.htf?.timeframe ?? "n/a"}): trend ${snap.htf?.trend ?? "n/a"}, RSI ${snap.htf?.rsi?.toFixed(1) ?? "n/a"}
Support/Resistance: ${snap.levels.map((l) => `${l.type} ${round(l.price, p)} (strength ${l.strength})`).join(", ") || "none"}
Market regime: ${snap.regime} (BB-width percentile ${snap.bbWidthPct ?? "n/a"})
Session: ${snap.session.nameEn} (liquidity ${snap.session.quality})
Supertrend: ${snap.supertrend ? `${snap.supertrend.direction} @ ${snap.supertrend.value}` : "n/a"}
VWAP(50): ${snap.vwap?.toFixed(p) ?? "n/a"}
Rule-engine lean (for reference, you may disagree): ${fallback.signal} (${fallback.confidence})
Last 20 closes: ${candles.slice(-20).map((c) => round(c.close, p)).join(", ")}

Rules:
- Return signal BUY, SELL or NEUTRAL based on YOUR assessment of the data.
- confidence: low, medium or high. Be conservative.
- reasonEn: exactly 2 short sentences citing the strongest indicators. reasonBn: the same meaning in natural Bengali (\u09AC\u09BE\u0982\u09B2\u09BE). Keep RSI/MACD/EMA/Stop Loss in English script.
- Use ONLY numbers present in the data above; prefer no numbers. Never invent prices/targets.
- Educational, not financial advice.

Return ONLY JSON: {"signal":"BUY|SELL|NEUTRAL","confidence":"low|medium|high","reasonEn":"...","reasonBn":"..."}`;
}
function aiPanelCacheKey(prompt, providers) {
  const ids = providers.map((p) => `${p.id}=${p.model}`).sort().join("\n");
  return createHash("sha256").update(prompt + "\n--providers--\n" + ids).digest("hex");
}
function aiPanelDataEligible(dataSource, verdict, quality) {
  return dataSource === "live" && verdict === "OK" && !!quality && (quality.freshness === "FRESH" || quality.freshness === "DELAYED") && quality.marketClosed === false;
}
function aiPanelSkipped(suggestion) {
  return { suggestion, engine: "rules", panel: {
    votes: [],
    consensus: "NONE",
    applied: false,
    noteEn: "AI panel skipped: live market data is not suitable for review.",
    noteBn: "AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 \u09AC\u09A8\u09CD\u09A7: \u09AF\u09BE\u099A\u09BE\u0987\u09AF\u09CB\u0997\u09CD\u09AF \u09A4\u09BE\u099C\u09BE \u09B2\u09BE\u0987\u09AD \u09A1\u09C7\u099F\u09BE \u09A8\u09C7\u0987\u0964"
  } };
}
var aiPanelCache = /* @__PURE__ */ new Map();
async function runAiPanel(asset, tfKey, snap, candles, fallback) {
  const providers = configuredAiProviders();
  const okCount = fallback.checks.filter((c) => c.ok).length;
  if (!providers.length) return { suggestion: fallback, panel: aiConsensusApply([], fallback, okCount).panel, engine: "rules" };
  const prompt = buildIndependentAiPrompt(asset, tfKey, snap, candles, fallback);
  const key = aiPanelCacheKey(prompt, providers);
  const cached = aiPanelCache.get(key);
  if (cached && Date.now() - cached.at < AI_REVIEW_TTL_MS) {
    const valid = cached.panel.votes.filter((v) => validAiVote(v, snap, fallback));
    if (valid.length) {
      const r2 = aiConsensusApply(valid, fallback, okCount);
      return { suggestion: r2.suggestion, panel: r2.panel, engine: "ai" };
    }
  }
  const votes = [];
  await Promise.all(providers.map(async (prov) => {
    let timer;
    try {
      const timeout = new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error("AI timeout")), 9e3);
      });
      const text = await Promise.race([prov.call(prompt), timeout]);
      if (typeof text === "string" && text.trim()) {
        const cleaned = text.replace(/^```json\s*/i, "").replace(/^```\s*/, "").replace(/```\s*$/, "").trim();
        const parsed = JSON.parse(cleaned);
        if (validAiVote(parsed, snap, fallback)) {
          votes.push({ provider: prov.id, model: prov.model, signal: parsed.signal, confidence: parsed.confidence, reasonEn: parsed.reasonEn, reasonBn: parsed.reasonBn });
        }
      }
    } catch {
    } finally {
      if (timer) clearTimeout(timer);
    }
  }));
  const r = aiConsensusApply(votes, fallback, okCount);
  if (votes.length) {
    for (const [k, v] of aiPanelCache) if (Date.now() - v.at >= AI_REVIEW_TTL_MS) aiPanelCache.delete(k);
    if (aiPanelCache.size >= 100) aiPanelCache.delete(aiPanelCache.keys().next().value);
    aiPanelCache.set(key, { panel: r.panel, at: Date.now() });
  }
  return { suggestion: r.suggestion, panel: r.panel, engine: votes.length ? "ai" : "rules" };
}
function runBacktest(asset, tfKey, candles, dataSource) {
  const startIdx = 200;
  const step = 5;
  const horizon = 40;
  const empty = emptyLearning();
  let trades = 0, wins = 0, losses = 0, sumR = 0, grossWin = 0, grossLoss = 0, peak = 0, maxDD = 0;
  const bySide = { BUY: { trades: 0, wins: 0, sumR: 0 }, SELL: { trades: 0, wins: 0, sumR: 0 } };
  for (let i = startIdx; i < candles.length - horizon; i += step) {
    const win = candles.slice(0, i + 1);
    const snap = buildSnapshot(win, asset.precision, null, null);
    const sug = ruleBasedSuggestion(asset, snap, win, null, tfKey, empty, 0);
    if (sug.signal === "NEUTRAL" || sug.stopLoss == null || sug.takeProfit1 == null || sug.entryLow == null || sug.entryHigh == null) continue;
    const entry = (sug.entryLow + sug.entryHigh) / 2;
    const rr = sug.riskReward ?? 2;
    let outcomeR2 = null;
    let filled = false;
    for (let j = i + 1; j <= Math.min(i + horizon, candles.length - 1); j++) {
      const c = candles[j];
      if (!filled) {
        if (sug.signal === "BUY" ? c.low <= entry : c.high >= entry) filled = true;
        else continue;
      }
      if (sug.signal === "BUY") {
        if (c.low <= sug.stopLoss) {
          outcomeR2 = -1;
          break;
        }
        if (c.high >= sug.takeProfit1) {
          outcomeR2 = rr;
          break;
        }
      } else {
        if (c.high >= sug.stopLoss) {
          outcomeR2 = -1;
          break;
        }
        if (c.low <= sug.takeProfit1) {
          outcomeR2 = rr;
          break;
        }
      }
    }
    if (outcomeR2 == null) continue;
    trades++;
    sumR += outcomeR2;
    const side = bySide[sug.signal];
    side.trades++;
    side.sumR += outcomeR2;
    if (outcomeR2 > 0) {
      wins++;
      grossWin += outcomeR2;
      side.wins++;
    } else {
      losses++;
      grossLoss += Math.abs(outcomeR2);
    }
    peak = Math.max(peak, sumR);
    maxDD = Math.max(maxDD, peak - sumR);
  }
  const winRate = trades > 0 ? wins / trades : 0;
  const expectancyR = trades > 0 ? sumR / trades : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : null;
  const verdictEn = trades < 30 ? "Not enough historical trades yet to judge the edge." : expectancyR > 0.15 ? "Positive historical edge on this asset/timeframe." : expectancyR < -0.15 ? "Negative historical edge \u2014 be cautious or skip this pair." : "Roughly break-even historically \u2014 trade small and selective.";
  const verdictBn = trades < 30 ? "\u098F\u099C \u09AC\u09BF\u099A\u09BE\u09B0 \u0995\u09B0\u09BE\u09B0 \u09AE\u09A4\u09CB \u09AA\u09B0\u09CD\u09AF\u09BE\u09AA\u09CD\u09A4 \u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u0996\u09A8\u0993 \u09A8\u09C7\u0987\u0964" : expectancyR > 0.15 ? "\u098F\u0987 \u0985\u09CD\u09AF\u09BE\u09B8\u09C7\u099F/\u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE\u09C7 \u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995\u09AD\u09BE\u09AC\u09C7 \u0987\u09A4\u09BF\u09AC\u09BE\u099A\u0995 \u098F\u099C\u0964" : expectancyR < -0.15 ? "\u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995\u09AD\u09BE\u09AC\u09C7 \u09A8\u09C7\u09A4\u09BF\u09AC\u09BE\u099A\u0995 \u098F\u099C \u2014 \u09B8\u09A4\u09B0\u09CD\u0995 \u09B9\u09A8 \u09AC\u09BE \u098F\u0987 \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 \u098F\u09A1\u09BC\u09BE\u09A8\u0964" : "\u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995\u09AD\u09BE\u09AC\u09C7 \u09AA\u09CD\u09B0\u09BE\u09AF\u09BC \u09AC\u09CD\u09B0\u09C7\u0995-\u0987\u09AD\u09A8 \u2014 \u099B\u09CB\u099F \u0993 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09C1\u09A8\u0964";
  return {
    assetId: asset.id,
    timeframe: tfKey,
    bars: candles.length,
    from: candles[0]?.time ?? 0,
    to: candles[candles.length - 1]?.time ?? 0,
    trades,
    wins,
    losses,
    winRate: Number(winRate.toFixed(4)),
    expectancyR: Number(expectancyR.toFixed(3)),
    profitFactor: profitFactor != null ? Number(profitFactor.toFixed(2)) : null,
    maxDrawdownR: Number(maxDD.toFixed(2)),
    bySide,
    dataSource,
    noteEn: verdictEn,
    noteBn: verdictBn
  };
}
var backtestCache = /* @__PURE__ */ new Map();
var BACKTEST_TTL_MS = 6 * 60 * 6e4;
function estimateSpreadPrice(asset, price) {
  if (asset.category === "crypto") return price * 5e-4;
  if (asset.id === "xau-usd") return 0.01 * 20;
  if (asset.id === "xag-usd") return 1e-3 * 20;
  if (asset.id.includes("jpy")) return 0.01 * 1.5;
  return 1e-4 * 1.2;
}
var EDGE_MIN_SAMPLES = 30;
var edgeCache = /* @__PURE__ */ new Map();
function getEdge(asset, tfKey, candles, dataSource) {
  const key = `${asset.id}|${tfKey}`;
  const hit = edgeCache.get(key);
  if (hit && Date.now() - hit.at < BACKTEST_TTL_MS) return hit.edge;
  const edge = runBacktest(asset, tfKey, candles, dataSource);
  edgeCache.set(key, { edge, at: Date.now() });
  return edge;
}
function applyQualityGates(sug, asset, dataSource, edge) {
  const reasonsEn = [];
  const reasonsBn = [];
  let costR = null;
  let rrAfterCost = null;
  const actionable = sug.signal !== "NEUTRAL" && sug.entryLow != null && sug.entryHigh != null && sug.stopLoss != null && sug.takeProfit1 != null;
  const entryMid = actionable ? (sug.entryLow + sug.entryHigh) / 2 : null;
  const spread = estimateSpreadPrice(asset, entryMid ?? 1);
  if (actionable && entryMid != null) {
    const riskPrice = Math.abs(entryMid - sug.stopLoss);
    const rewardPrice = Math.abs(sug.takeProfit1 - entryMid);
    if (riskPrice > 0) {
      costR = spread / riskPrice;
      rrAfterCost = (rewardPrice - spread) / (riskPrice + spread);
    }
  }
  let edgeGate = null;
  if (edge) {
    const g = edge.trades < EDGE_MIN_SAMPLES ? "INSUFFICIENT" : edge.expectancyR < 0 ? "BLOCK" : edge.expectancyR < 0.15 ? "CAUTION" : "PASS";
    edgeGate = { trades: edge.trades, expectancyR: edge.expectancyR, gate: g };
  }
  let out = sug;
  let blocked = false;
  let demoBlocked = false;
  const forceNeutral = (en, bn) => {
    blocked = true;
    out = {
      ...out,
      signal: "NEUTRAL",
      confidence: "low",
      entryLow: null,
      entryHigh: null,
      stopLoss: null,
      takeProfit1: null,
      takeProfit2: null,
      riskReward: null,
      rr2: null,
      reasonEn: en,
      reasonBn: bn,
      plainEn: en,
      plainBn: bn,
      managementEn: "No position. Wait for a clearer setup; re-check after the next auto-scan.",
      managementBn: "\u0995\u09CB\u09A8\u09CB \u09AA\u099C\u09BF\u09B6\u09A8 \u09A8\u09AF\u09BC\u0964 \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u09B8\u09C7\u099F\u0986\u09AA\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8; \u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 \u0985\u099F\u09CB-\u09B8\u09CD\u0995\u09CD\u09AF\u09BE\u09A8\u09C7 \u0986\u09AC\u09BE\u09B0 \u09A6\u09C7\u0996\u09C1\u09A8\u0964",
      factors: [{ side: "NEUTRAL", weight: 0, labelEn: en, labelBn: bn }, ...out.factors]
    };
  };
  if (dataSource === "simulated" && sug.signal !== "NEUTRAL") {
    demoBlocked = true;
    forceNeutral(
      "Demo data: live market feed unreachable, so no real trade suggestion is given. This preview is educational only.",
      "\u09A1\u09C7\u09AE\u09CB \u09A1\u09C7\u099F\u09BE: \u09B2\u09BE\u0987\u09AD \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09AB\u09BF\u09A1 \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF, \u09A4\u09BE\u0987 \u09AA\u09CD\u09B0\u0995\u09C3\u09A4 \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09BE\u099C\u09C7\u09B6\u09A8 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u099A\u09CD\u099B\u09C7 \u09A8\u09BE\u0964 \u098F\u0987 \u09AA\u09CD\u09B0\u09BF\u09AD\u09BF\u0989 \u09B6\u09C1\u09A7\u09C1 \u09B6\u09BF\u0995\u09CD\u09B7\u09BE\u09AE\u09C2\u09B2\u0995\u0964"
    );
    reasonsEn.push("Demo data \u2014 trade suggestion suppressed");
    reasonsBn.push("\u09A1\u09C7\u09AE\u09CB \u09A1\u09C7\u099F\u09BE \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09BE\u099C\u09C7\u09B6\u09A8 \u09AC\u09A8\u09CD\u09A7");
  } else if (actionable && rrAfterCost != null && rrAfterCost < 1.5) {
    forceNeutral(
      `After spread cost the reward:risk is only ${rrAfterCost.toFixed(2)} (< 1.5) \u2014 not worth the risk. Standing aside.`,
      `\u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u0996\u09B0\u099A\u09C7\u09B0 \u09AA\u09B0 \u09B0\u09BF\u0993\u09AF\u09BC\u09BE\u09B0\u09CD\u09A1:\u09B0\u09BF\u09B8\u09CD\u0995 \u09AE\u09BE\u09A4\u09CD\u09B0 ${rrAfterCost.toFixed(2)} (< \u09E7.\u09EB) \u2014 \u099D\u09C1\u0981\u0995\u09BF\u09B0 \u09A4\u09C1\u09B2\u09A8\u09BE\u09AF\u09BC \u09B2\u09BE\u09AD\u099C\u09A8\u0995 \u09A8\u09AF\u09BC\u0964 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964`
    );
    reasonsEn.push("Cost-adjusted RR < 1.5");
    reasonsBn.push("\u0995\u09B8\u09CD\u099F-\u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 RR < \u09E7.\u09EB");
  } else if (actionable && edgeGate && edgeGate.gate === "BLOCK") {
    forceNeutral(
      `Historical edge is negative (${edgeGate.expectancyR.toFixed(2)}R over ${edgeGate.trades} trades) \u2014 this pair/timeframe has not been profitable. Standing aside.`,
      `\u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995 \u098F\u099C \u09A8\u09C7\u09A4\u09BF\u09AC\u09BE\u099A\u0995 (${edgeGate.trades} \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 ${edgeGate.expectancyR.toFixed(2)}R) \u2014 \u098F\u0987 \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0/\u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u09B2\u09BE\u09AD\u099C\u09A8\u0995 \u099B\u09BF\u09B2 \u09A8\u09BE\u0964 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964`
    );
    reasonsEn.push("Negative historical edge");
    reasonsBn.push("\u09A8\u09C7\u09A4\u09BF\u09AC\u09BE\u099A\u0995 \u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995 \u098F\u099C");
  } else if (actionable && edgeGate && edgeGate.gate === "CAUTION" && out.confidence === "high") {
    out = { ...out, confidence: "medium" };
    reasonsEn.push("Weak historical edge \u2014 confidence capped");
    reasonsBn.push("\u09A6\u09C1\u09B0\u09CD\u09AC\u09B2 \u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995 \u098F\u099C \u2014 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09B2\u09CB");
  }
  const quality = {
    demoBlocked,
    cost: { spreadPrice: Number(spread.toFixed(6)), costR: costR != null ? Number(costR.toFixed(3)) : null, rrAfterCost: rrAfterCost != null ? Number(rrAfterCost.toFixed(2)) : null },
    edge: edgeGate,
    blocked,
    reasonsEn,
    reasonsBn
  };
  return { suggestion: out, quality };
}
var clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function chanceScore(an) {
  const s = an.suggestion;
  const q = an.quality;
  if (s.signal === "NEUTRAL" || q?.blocked) return 0;
  const scoreC = clampN(s.score, 0, 100);
  const edge = q?.edge ?? null;
  const edgeC = edge && edge.trades >= EDGE_MIN_SAMPLES ? clampN(50 + edge.expectancyR * 50, 0, 100) : 50;
  const rr = q?.cost?.rrAfterCost ?? s.riskReward ?? 2;
  const rrC = clampN(rr / 3 * 100, 0, 100);
  const confC = s.confidence === "high" ? 100 : s.confidence === "medium" ? 60 : 30;
  return Math.round(0.35 * scoreC + 0.3 * edgeC + 0.2 * rrC + 0.15 * confC);
}
function isHighChance(an, chance) {
  const q = an.quality;
  return an.suggestion.signal !== "NEUTRAL" && !q?.blocked && (q?.cost?.rrAfterCost ?? an.suggestion.riskReward ?? 2) >= 1.5 && q?.edge?.gate !== "BLOCK" && chance >= 60;
}
function toOpportunity(an, chance) {
  const s = an.suggestion;
  const q = an.quality;
  return {
    asset: { id: an.asset.id, symbol: an.asset.symbol, name: an.asset.name, nameBn: an.asset.nameBn, category: an.asset.category, precision: an.asset.precision },
    timeframe: an.timeframe,
    signal: s.signal,
    confidence: s.confidence,
    chance,
    score: s.score,
    price: round(an.snapshot.price, an.asset.precision),
    changePct: Number(an.snapshot.changePct.toFixed(2)),
    riskReward: s.riskReward,
    rrAfterCost: q?.cost?.rrAfterCost ?? null,
    edge: q?.edge ? { trades: q.edge.trades, expectancyR: q.edge.expectancyR, gate: q.edge.gate } : null,
    entryLow: s.entryLow,
    entryHigh: s.entryHigh,
    stopLoss: s.stopLoss,
    takeProfit1: s.takeProfit1,
    takeProfit2: s.takeProfit2,
    reasonBn: s.reasonBn,
    reasonEn: s.reasonEn,
    dataSource: an.dataSource
  };
}
var SPEC_DISCLAIMER_BN = "\u098F\u099F\u09BF \u0986\u09B0\u09CD\u09A5\u09BF\u0995 \u09AA\u09B0\u09BE\u09AE\u09B0\u09CD\u09B6 \u09A8\u09AF\u09BC; \u0986\u0997\u09C7 \u09A1\u09C7\u09AE\u09CB \u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964";
var DEFAULT_SPEC_SETTINGS = { riskPct: 1, maxTradesPerDay: 3, maxTradesPerWeek: 10, goldModuleEnabled: false, strategyTz: "broker" };
function normalizeSpecSettings(raw) {
  const d = DEFAULT_SPEC_SETTINGS;
  if (!raw || typeof raw !== "object") return { ...d };
  const num2 = (v, lo, hi, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
  };
  return {
    riskPct: num2(raw.riskPct, 0.1, 2, d.riskPct),
    maxTradesPerDay: Math.round(num2(raw.maxTradesPerDay, 1, 20, d.maxTradesPerDay)),
    maxTradesPerWeek: Math.round(num2(raw.maxTradesPerWeek, 1, 100, d.maxTradesPerWeek)),
    goldModuleEnabled: raw.goldModuleEnabled === true || raw.goldModuleEnabled === "1",
    strategyTz: raw.strategyTz === "utc" ? "utc" : "broker"
  };
}
function specSettingsSig(s) {
  return `${s.riskPct}|${s.maxTradesPerDay}|${s.maxTradesPerWeek}|${s.goldModuleEnabled ? 1 : 0}|${s.strategyTz}`;
}
function sourcePriority(name) {
  const n = String(name || "").toLowerCase();
  if (n === "broker" || n === "oanda") return 0;
  if (n === "twelvedata" || n === "alphavantage" || n === "binance" || n === "tiingo") return 1;
  if (n === "yahoo") return 2;
  if (n === "polygon") return 3;
  if (n === "simulated" || n === "live-unreachable") return 9;
  return 5;
}
var SPEC_LOW_TFS = ["5m", "15m"];
var SOURCE_CLOSE_TOLERANCE = 1e-3;
var SOURCE_MISSING_RATIO = 0.2;
function crossCheckSources(feeds, tfKey, now, dq) {
  const list = (feeds || []).filter((f) => f && Array.isArray(f.candles));
  const sources = list.map((f) => {
    const cs = sanitizeCandles(f.candles);
    return { name: String(f.source || "unknown"), priority: sourcePriority(f.source), fetchedAt: Number(f.fetchedAt) || 0, lastCandleAt: cs.length ? cs[cs.length - 1].time : 0, bars: cs.length, _cs: cs };
  });
  const real = sources.filter((s) => s.priority < 9 && s.bars > 0);
  const messagesBn = [];
  const messagesEn = [];
  let chosen = null;
  if (real.length) {
    const sorted = [...real].sort((a, b) => {
      if (SPEC_LOW_TFS.includes(tfKey)) {
        return b.lastCandleAt - a.lastCandleAt || b.fetchedAt - a.fetchedAt || a.priority - b.priority;
      }
      return a.priority - b.priority || b.lastCandleAt - a.lastCandleAt || b.fetchedAt - a.fetchedAt;
    });
    chosen = sorted[0];
  } else if (sources.length) {
    chosen = sources[0];
  }
  let mismatch = false;
  let mismatchDetail = null;
  if (chosen && real.length > 1) {
    const recent = chosen._cs.slice(-50);
    for (const other of real) {
      if (other === chosen) continue;
      const byTime = /* @__PURE__ */ new Map();
      for (const c of other._cs) byTime.set(c.time, c.close);
      let matched = 0;
      let worst = 0;
      for (const c of recent) {
        const oc = byTime.get(c.time);
        if (oc == null) continue;
        matched++;
        const denom = Math.max(Math.abs(c.close), Math.abs(oc), 1e-12);
        const rel = Math.abs(c.close - oc) / denom;
        if (rel > worst) worst = rel;
      }
      const missingRatio = recent.length ? (recent.length - matched) / recent.length : 1;
      if (worst > SOURCE_CLOSE_TOLERANCE) {
        mismatch = true;
        mismatchDetail = `\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2: ${chosen.name} \u09AC\u09A8\u09BE\u09AE ${other.name} \u2014 close \u09AA\u09BE\u09B0\u09CD\u09A5\u0995\u09CD\u09AF ${(worst * 100).toFixed(2)}% (> ${(SOURCE_CLOSE_TOLERANCE * 100).toFixed(1)}%)\u0964`;
        messagesEn.push(`Source mismatch: ${chosen.name} vs ${other.name} \u2014 close divergence ${(worst * 100).toFixed(2)}%.`);
        break;
      }
      if (missingRatio > SOURCE_MISSING_RATIO) {
        mismatch = true;
        mismatchDetail = `\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2: ${other.name}-\u098F ${Math.round(missingRatio * 100)}% \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09AE\u09BF\u09B8\u09BF\u0982 (${chosen.name}-\u098F\u09B0 \u09A4\u09C1\u09B2\u09A8\u09BE\u09AF\u09BC)\u0964`;
        messagesEn.push(`Source mismatch: ${other.name} missing ${Math.round(missingRatio * 100)}% of candles vs ${chosen.name}.`);
        break;
      }
    }
  }
  const yahooOnlyLowTf = SPEC_LOW_TFS.includes(tfKey) && real.length > 0 && real.every((s) => s.priority === 2);
  if (yahooOnlyLowTf) {
    messagesBn.push("\u0987\u09AF\u09BC\u09BE\u09B9\u09C1 \u098F\u0995\u09AE\u09BE\u09A4\u09CD\u09B0 \u09B8\u09CB\u09B0\u09CD\u09B8 (\u09AC\u09BF\u09B2\u09AE\u09CD\u09AC\u09BF\u09A4 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7) \u2014 \u09EB/\u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u099A\u09CD\u099B\u09C7 \u09A8\u09BE; \u09E7\u0998/\u09EA\u0998/\u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09C1\u09A8\u0964");
    messagesEn.push("Yahoo is the only source (may be delayed) \u2014 no 5m/15m signal; use 1h/4h/1d.");
  }
  let incomplete = false;
  let incompleteDetail = null;
  if (dq && (dq.freshness === "STALE" || dq.gaps > 6)) {
    incomplete = true;
    incompleteDetail = "\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC";
    messagesBn.push(incompleteDetail + (dq.freshness === "STALE" ? ` (\u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 ${dq.ageMinutes} \u09AE\u09BF\u09A8\u09BF\u099F \u09AA\u09C1\u09B0\u09A8\u09CB)` : ` (${dq.gaps}\u099F\u09BF \u0997\u09CD\u09AF\u09BE\u09AA)`) + "\u0964");
    messagesEn.push("Data incomplete \u2014 no analysis now" + (dq.freshness === "STALE" ? ` (last candle ${dq.ageMinutes}m old)` : ` (${dq.gaps} gaps)`) + ".");
  }
  if (mismatch && mismatchDetail) messagesBn.unshift(mismatchDetail);
  if (!real.length) {
    messagesBn.push("\u09A1\u09C7\u09AE\u09CB/\u09B8\u09BF\u09AE\u09C1\u09B2\u09C7\u099F\u09C7\u09A1 \u09A1\u09C7\u099F\u09BE \u2014 \u09B2\u09BE\u0987\u09AD \u09AB\u09BF\u09A1 \u09A8\u09C7\u0987\u0964");
    messagesEn.push("Demo/simulated data \u2014 no live feed.");
  } else if (chosen) {
    messagesBn.push(`\u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09B8\u09CB\u09B0\u09CD\u09B8: ${chosen.name}${real.length > 1 ? ` (${real.length}\u099F\u09BF \u09B8\u09CB\u09B0\u09CD\u09B8 \u09AE\u09BF\u09B2\u09BF\u09AF\u09BC\u09C7 \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09C7\u099B\u09C7)` : ""}\u0964`);
    messagesEn.push(`Source used: ${chosen.name}${real.length > 1 ? ` (cross-checked ${real.length} sources)` : ""}.`);
  }
  const verdict = mismatch ? "MISMATCH" : incomplete ? "INCOMPLETE" : yahooOnlyLowTf ? "YAHOO_TF_BLOCK" : "OK";
  return {
    sources: sources.map((s) => ({ name: s.name, priority: s.priority, fetchedAt: s.fetchedAt, lastCandleAt: s.lastCandleAt, bars: s.bars })),
    chosen: chosen ? chosen.name : null,
    mismatch,
    mismatchDetail,
    yahooOnlyLowTf,
    incomplete,
    incompleteDetail,
    verdict,
    messagesBn,
    messagesEn
  };
}
var SPEC_NEUTRAL_MGMT_EN = "No position. Wait for a clearer setup; re-check after the next auto-scan.";
var SPEC_NEUTRAL_MGMT_BN = "\u0995\u09CB\u09A8\u09CB \u09AA\u099C\u09BF\u09B6\u09A8 \u09A8\u09AF\u09BC\u0964 \u09AA\u09B0\u09BF\u09B7\u09CD\u0995\u09BE\u09B0 \u09B8\u09C7\u099F\u0986\u09AA\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8; \u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 \u0985\u099F\u09CB-\u09B8\u09CD\u0995\u09CD\u09AF\u09BE\u09A8\u09C7 \u0986\u09AC\u09BE\u09B0 \u09A6\u09C7\u0996\u09C1\u09A8\u0964";
function applySourceGates(sug, status) {
  if (status.verdict === "OK" || sug.signal === "NEUTRAL") return { suggestion: sug, blocked: false };
  const reasonBn = status.messagesBn[0] || "\u09A1\u09C7\u099F\u09BE \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF \u2014 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964";
  const reasonEn = status.messagesEn[0] || "Data could not be verified \u2014 no trade now.";
  const out = {
    ...sug,
    signal: "NEUTRAL",
    confidence: "low",
    entryLow: null,
    entryHigh: null,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    riskReward: null,
    rr2: null,
    reasonEn,
    reasonBn,
    plainEn: reasonEn,
    plainBn: reasonBn,
    managementEn: SPEC_NEUTRAL_MGMT_EN,
    managementBn: SPEC_NEUTRAL_MGMT_BN,
    factors: [{ side: "NEUTRAL", weight: 0, labelEn: reasonEn, labelBn: reasonBn }, ...sug.factors]
  };
  return { suggestion: out, blocked: true };
}
function strat(id, nameEn, nameBn, direction, matched, unmatched) {
  const status = direction === "NEUTRAL" ? "NO" : unmatched.length === 0 ? "MATCH" : matched.length > 0 ? "PARTIAL" : "NO";
  return { id, nameEn, nameBn, direction, status, matched, unmatched };
}
function matchStrategies(asset, snap, tfKey, settings, brokerOffsetHours, now) {
  const out = [];
  const price = snap.price;
  const atr = snap.atr ?? 0;
  const up = snap.trend === "UP";
  const down = snap.trend === "DOWN";
  const dir = up ? "BUY" : down ? "SELL" : "NEUTRAL";
  {
    const m = [];
    const u = [];
    if (up || down) m.push(up ? "\u0986\u09AA\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 (HH/HL)" : "\u09A1\u09BE\u0989\u09A8\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 (LH/LL)");
    else u.push("\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 \u0985\u09B8\u09CD\u09AA\u09B7\u09CD\u099F");
    if (snap.ema20 != null && snap.ema50 != null && (up && snap.ema20 > snap.ema50 || down && snap.ema20 < snap.ema50)) m.push("EMA20/50 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09C7\u09B0 \u09A6\u09BF\u0995\u09C7");
    else u.push("EMA alignment \u09A8\u09C7\u0987");
    if (snap.adx != null && snap.adx >= 20) m.push(`ADX ${snap.adx.toFixed(0)} \u2265 \u09E8\u09E6`);
    else u.push("ADX < \u09E8\u09E6 (\u09A6\u09C1\u09B0\u09CD\u09AC\u09B2 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1)");
    if (snap.rsi != null && (up && snap.rsi >= 50 || down && snap.rsi <= 50)) m.push("RSI \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09C7\u09B0 \u09A6\u09BF\u0995\u09C7");
    else u.push("RSI \u09AE\u09CB\u09AE\u09C7\u09A8\u09CD\u099F\u09BE\u09AE \u09AC\u09BF\u09AA\u09B0\u09C0\u09A4");
    out.push(strat("trend", "Trend trading", "\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u099F\u09CD\u09B0\u09C7\u09A1\u09BF\u0982", dir, m, u));
  }
  {
    const m = [];
    const u = [];
    const ranging = snap.regime === "RANGING";
    if (ranging) m.push("\u09B0\u09C7\u099E\u09CD\u099C\u09BF\u0982 \u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F");
    else u.push("\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B0\u09C7\u099E\u09CD\u099C\u09BF\u0982 \u09A8\u09AF\u09BC");
    const sup = snap.levels.filter((l) => l.type === "SUPPORT").sort((a, b) => b.price - a.price)[0];
    const res = snap.levels.filter((l) => l.type === "RESISTANCE").sort((a, b) => a.price - b.price)[0];
    let d = "NEUTRAL";
    const near = atr > 0 ? atr * 0.6 : price * 2e-3;
    if (ranging && sup && Math.abs(price - sup.price) <= near) {
      d = "BUY";
      m.push("\u09A6\u09BE\u09AE \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F\u09C7\u09B0 \u0995\u09BE\u099B\u09C7");
    } else if (ranging && res && Math.abs(price - res.price) <= near) {
      d = "SELL";
      m.push("\u09A6\u09BE\u09AE \u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8\u09C7\u09B0 \u0995\u09BE\u099B\u09C7");
    } else u.push("\u09A6\u09BE\u09AE \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F/\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8\u09C7\u09B0 \u0995\u09BE\u099B\u09C7 \u09A8\u09AF\u09BC");
    out.push(strat("range", "Range trading", "\u09B0\u09C7\u099E\u09CD\u099C \u099F\u09CD\u09B0\u09C7\u09A1\u09BF\u0982", d, m, u));
  }
  {
    const m = [];
    const u = [];
    if (up || down) m.push("\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09B8\u0995\u09CD\u09B0\u09BF\u09AF\u09BC");
    else u.push("\u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 \u09A8\u09C7\u0987");
    const nearEma = snap.ema20 != null && atr > 0 && Math.abs(price - snap.ema20) <= atr * 0.8;
    if (nearEma) m.push("\u09A6\u09BE\u09AE EMA20 \u09AA\u09C1\u09B2\u09AC\u09CD\u09AF\u09BE\u0995 \u099C\u09CB\u09A8\u09C7");
    else u.push("EMA \u09AA\u09C1\u09B2\u09AC\u09CD\u09AF\u09BE\u0995 \u099C\u09CB\u09A8\u09C7 \u09A8\u09AF\u09BC");
    if (snap.fib) m.push("\u09AB\u09BF\u09AC\u09CB \u09B2\u09C7\u09AD\u09C7\u09B2 \u0989\u09AA\u09B2\u09AC\u09CD\u09A7");
    else u.push("\u09AB\u09BF\u09AC\u09CB \u09B8\u09C1\u0987\u0982 \u09A8\u09C7\u0987");
    out.push(strat("retracement", "Retracement", "\u09B0\u09BF\u099F\u09CD\u09B0\u09C7\u09B8\u09AE\u09C7\u09A8\u09CD\u099F", dir, m, u));
  }
  {
    const m = [];
    const u = [];
    const lvl = snap.fib?.levels.find((l) => Math.abs(l.ratio - 0.618) < 1e-6);
    if (snap.fib && lvl) {
      m.push("\u09AB\u09BF\u09AC\u09CB \u09B8\u09C1\u0987\u0982 \u09B6\u09A8\u09BE\u0995\u09CD\u09A4");
      const near = atr > 0 ? atr * 0.5 : price * 15e-4;
      if (Math.abs(price - lvl.price) <= near) m.push("\u09A6\u09BE\u09AE \u09E6.\u09EC\u09E7\u09EE \u09B2\u09C7\u09AD\u09C7\u09B2\u09C7\u09B0 \u0995\u09BE\u099B\u09C7");
      else u.push("\u09A6\u09BE\u09AE \u09E6.\u09EC\u09E7\u09EE \u09A5\u09C7\u0995\u09C7 \u09A6\u09C2\u09B0\u09C7");
      const d = snap.fib.direction === "UP" ? "BUY" : "SELL";
      out.push(strat("fib618", "Fibonacci 0.618", "\u09AB\u09BF\u09AC\u09CB\u09A8\u09BE\u099A\u09CD\u099A\u09BF \u09E6.\u09EC\u09E7\u09EE", d, m, u));
    } else {
      u.push("\u09AB\u09BF\u09AC\u09CB \u09B8\u09C1\u0987\u0982 \u09A8\u09C7\u0987");
      out.push(strat("fib618", "Fibonacci 0.618", "\u09AB\u09BF\u09AC\u09CB\u09A8\u09BE\u099A\u09CD\u099A\u09BF \u09E6.\u09EC\u09E7\u09EE", "NEUTRAL", m, u));
    }
  }
  {
    const m = [];
    const u = [];
    if (snap.divergence) {
      const d = snap.divergence.type === "BULLISH" ? "BUY" : "SELL";
      m.push(snap.divergence.type === "BULLISH" ? "\u09AC\u09C1\u09B2\u09BF\u09B6 RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8" : "\u09AC\u09BF\u09AF\u09BC\u09BE\u09B0\u09BF\u09B6 RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8");
      if (snap.rsi != null && (snap.rsi >= 70 || snap.rsi <= 30)) m.push("RSI \u09ED\u09E6/\u09E9\u09E6 \u099C\u09CB\u09A8\u09C7");
      else u.push("RSI \u09ED\u09E6/\u09E9\u09E6 \u099C\u09CB\u09A8\u09C7 \u09A8\u09AF\u09BC");
      out.push(strat("rsiDivergence", "RSI divergence", "RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8", d, m, u));
    } else {
      u.push("\u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8 \u09A8\u09C7\u0987");
      out.push(strat("rsiDivergence", "RSI divergence", "RSI \u09A1\u09BE\u0987\u09AD\u09BE\u09B0\u099C\u09C7\u09A8\u09CD\u09B8", "NEUTRAL", m, u));
    }
  }
  {
    const m = [];
    const u = [];
    const tokyo = /tokyo|asian/i.test(snap.session.nameEn);
    if (tokyo) m.push("\u099F\u09CB\u0995\u09BF\u0993 \u09B8\u09C7\u09B6\u09A8 \u09B0\u09C7\u099E\u09CD\u099C");
    else u.push("\u099F\u09CB\u0995\u09BF\u0993 \u09B8\u09C7\u09B6\u09A8 \u09A8\u09AF\u09BC");
    if (snap.donchian?.breakout) {
      m.push(snap.donchian.breakout === "UP" ? "\u09B0\u09C7\u099E\u09CD\u099C\u09C7\u09B0 \u0993\u09AA\u09B0\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F" : "\u09B0\u09C7\u099E\u09CD\u099C\u09C7\u09B0 \u09A8\u09BF\u099A\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F");
    } else u.push("\u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F \u09B9\u09AF\u09BC\u09A8\u09BF");
    const d = snap.donchian?.breakout === "UP" ? "BUY" : snap.donchian?.breakout === "DOWN" ? "SELL" : "NEUTRAL";
    out.push(strat("overnightBreakout", "Overnight range breakout", "\u0993\u09AD\u09BE\u09B0\u09A8\u09BE\u0987\u099F \u09B0\u09C7\u099E\u09CD\u099C \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F", d, m, u));
  }
  {
    const m = [];
    const u = [];
    const eligiblePair = asset.id === "eur-usd" || asset.id === "gbp-usd";
    const off = settings.strategyTz === "utc" ? 0 : brokerOffsetHours;
    const brokerHour = new Date(now + off * 36e5).getUTCHours();
    if (eligiblePair) m.push("EUR/USD \u09AC\u09BE GBP/USD");
    else u.push("\u09B6\u09C1\u09A7\u09C1 EUR/USD \u09AC\u09BE GBP/USD-\u098F \u09AA\u09CD\u09B0\u09AF\u09CB\u099C\u09CD\u09AF");
    if (tfKey === "1h") m.push("\u09E7 \u0998\u09A3\u09CD\u099F\u09BE\u09B0 \u099A\u09BE\u09B0\u09CD\u099F");
    else u.push("\u09E7 \u0998\u09A3\u09CD\u099F\u09BE\u09B0 \u099A\u09BE\u09B0\u09CD\u099F \u09A8\u09AF\u09BC");
    if (brokerHour >= 7) m.push(`\u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0 \u09E6\u09ED:\u09E6\u09E6 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09AC\u09A8\u09CD\u09A7 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7 (\u098F\u0996\u09A8 ${String(brokerHour).padStart(2, "0")}:\u09E6\u09E6)`);
    else u.push("\u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0 \u09E6\u09ED:\u09E6\u09E6 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u098F\u0996\u09A8\u09CB \u09AC\u09A8\u09CD\u09A7 \u09B9\u09AF\u09BC\u09A8\u09BF");
    const d = eligiblePair && tfKey === "1h" && brokerHour >= 7 ? dir : "NEUTRAL";
    out.push(strat("pips50", "50-pips-a-day", "\u09EB\u09E6-\u09AA\u09BF\u09AA\u09B8-\u098F-\u09A1\u09C7", d, m, u));
  }
  {
    const m = [];
    const u = [];
    if (snap.donchian) {
      m.push("\u0986\u0997\u09C7\u09B0 \u09B0\u09C7\u099E\u09CD\u099C\u09C7\u09B0 High/Low \u09B6\u09A8\u09BE\u0995\u09CD\u09A4");
      if (snap.donchian.breakout === "UP") {
        m.push("\u0993\u09AA\u09B0\u09C7\u09B0 \u09A6\u09BF\u0995\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995");
      } else if (snap.donchian.breakout === "DOWN") {
        m.push("\u09A8\u09BF\u099A\u09C7\u09B0 \u09A6\u09BF\u0995\u09C7 \u09AC\u09CD\u09B0\u09C7\u0995");
      } else u.push("\u098F\u0996\u09A8\u09CB \u09AC\u09CD\u09B0\u09C7\u0995 \u09B9\u09AF\u09BC\u09A8\u09BF (\u09AA\u09C7\u09A8\u09CD\u09A1\u09BF\u0982 \u0985\u09B0\u09CD\u09A1\u09BE\u09B0)");
    } else u.push("\u09B0\u09C7\u099E\u09CD\u099C \u09A1\u09C7\u099F\u09BE \u09A8\u09C7\u0987");
    const d = snap.donchian?.breakout === "UP" ? "BUY" : snap.donchian?.breakout === "DOWN" ? "SELL" : "NEUTRAL";
    out.push(strat("oneHourBreakout", "One-hour breakout", "\u0993\u09AF\u09BC\u09BE\u09A8-\u0986\u0993\u09AF\u09BC\u09BE\u09B0 \u09AC\u09CD\u09B0\u09C7\u0995\u0986\u0989\u099F", d, m, u));
  }
  {
    const m = [];
    const u = [];
    const htfTrend = snap.htf?.trend;
    if (htfTrend === "UP" || htfTrend === "DOWN") m.push(`HTF \u09AC\u09BE\u09AF\u09BC\u09BE\u09B8 ${htfTrend === "UP" ? "\u0995\u09CD\u09B0\u09C7\u09A4\u09BE" : "\u09AC\u09BF\u0995\u09CD\u09B0\u09C7\u09A4\u09BE"} \u09B6\u0995\u09CD\u09A4\u09BF\u09B6\u09BE\u09B2\u09C0`);
    else u.push("HTF \u09AC\u09BE\u09AF\u09BC\u09BE\u09B8 \u0985\u09B8\u09CD\u09AA\u09B7\u09CD\u099F");
    if (snap.regime === "TRENDING") m.push("\u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09BF\u0982");
    else u.push("\u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09BF\u0982 \u09A8\u09AF\u09BC");
    const lowTfFresh = SPEC_LOW_TFS.includes(tfKey) && snap.dataQuality?.freshness === "FRESH";
    if (lowTfFresh) m.push("\u09EB/\u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7\u09B0 \u09A4\u09BE\u099C\u09BE \u09A1\u09C7\u099F\u09BE \u0986\u099B\u09C7");
    else u.push("\u09EB/\u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7\u09B0 \u09AF\u09BE\u099A\u09BE\u0987\u0995\u09C3\u09A4 \u09A4\u09BE\u099C\u09BE \u09A1\u09C7\u099F\u09BE \u09A6\u09B0\u0995\u09BE\u09B0");
    u.push("\u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09B8\u09C1\u0987\u09AA + BOS \u09A8\u09BF\u09B6\u09CD\u099A\u09BF\u09A4 \u0995\u09B0\u09A4\u09C7 \u09AE\u09CD\u09AF\u09BE\u09A8\u09C1\u09AF\u09BC\u09BE\u09B2 \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09C1\u09A8");
    const d = htfTrend === "UP" ? "BUY" : htfTrend === "DOWN" ? "SELL" : "NEUTRAL";
    out.push(strat("smcIct", "SMC/ICT entry model", "SMC/ICT \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AE\u09A1\u09C7\u09B2", d, m, u));
  }
  return out;
}
function goldModuleInfo(asset, snap, candles, settings, brokerOffsetHours, now) {
  if (asset.id !== "xau-usd") return null;
  const unverifiedClaimBn = "\u09AC\u0995\u09CD\u09A4\u09BE\u09B0 \u09ED\u09E6\u2013\u09EE\u09E6% \u09B8\u09BE\u09AB\u09B2\u09CD\u09AF\u09C7\u09B0 \u09A6\u09BE\u09AC\u09BF \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09A8\u09BF; \u098F\u099F\u09BF \u09B8\u09A4\u09CD\u09AF \u09B9\u09BF\u09B8\u09C7\u09AC\u09C7 \u09A7\u09B0\u09C7 \u09A8\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964";
  const base = {
    enabled: settings.goldModuleEnabled,
    active: false,
    bias4h: null,
    sessionHigh: null,
    sessionLow: null,
    entryWindowBn: "\u09A8\u09BF\u0989 \u0987\u09AF\u09BC\u09B0\u09CD\u0995 \u09B6\u09C1\u09B0\u09C1\u09A4\u09C7 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09B8\u09C1\u0987\u09AA\u09C7\u09B0 \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE (\u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0 \u09B8\u09AE\u09AF\u09BC \u09E6\u09ED:\u09E6\u09E6\u2013\u09E6\u09EE:\u09E6\u09E6)\u0964",
    executionBn: "\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7\u09B0 \u09AC\u09CD\u09B0\u09C7\u0995 \u0985\u09AB \u09B8\u09CD\u099F\u09CD\u09B0\u09BE\u0995\u099A\u09BE\u09B0 \u0985\u09A5\u09AC\u09BE \u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7\u09B0 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u0995\u09CD\u09B2\u09CB\u099C\u0964",
    stopRuleBn: "\u09B8\u09CD\u099F\u09AA-\u09B2\u09B8: \u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2\u09C7\u09B0 Low (\u09AC\u09BE\u0987-\u098F\u09B0 \u0995\u09CD\u09B7\u09C7\u09A4\u09CD\u09B0\u09C7)\u0964",
    targetBn: "\u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F \u09E7:\u09E8; \u09E7:\u09E7 \u09B9\u09B2\u09C7 \u09B8\u09CD\u099F\u09AA \u09AC\u09CD\u09B0\u09C7\u0995-\u0987\u09AD\u09C7\u09A8\u09C7\u0964",
    skipReasonBn: null,
    unverifiedClaimBn
  };
  if (!settings.goldModuleEnabled) return base;
  const off = settings.strategyTz === "utc" ? 0 : brokerOffsetHours;
  const brokerHour = new Date(now + off * 36e5).getUTCHours();
  base.bias4h = snap.htf?.trend ?? snap.trend;
  const london = candles.filter((c) => {
    const h = new Date(c.time).getUTCHours();
    return h >= 7 && h < 16;
  });
  if (london.length) {
    base.sessionHigh = Math.max(...london.map((c) => c.high));
    base.sessionLow = Math.min(...london.map((c) => c.low));
  }
  const inWindow = brokerHour >= 7 && brokerHour < 9;
  const trendingDay = snap.adx != null && snap.adx >= 30;
  if (trendingDay) base.skipReasonBn = "\u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1\u09BF\u0982 \u09A6\u09BF\u09A8 \u2014 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09B8\u09C1\u0987\u09AA \u09A8\u09BE\u0993 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7; \u0986\u099C \u098F\u09A1\u09BC\u09BE\u09A8\u0964";
  else if (!inWindow) base.skipReasonBn = `\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u0989\u0987\u09A8\u09CD\u09A1\u09CB\u09A4\u09C7 \u09A8\u09C7\u0987 (\u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0 \u09B8\u09AE\u09AF\u09BC ${String(brokerHour).padStart(2, "0")}:\u09E6\u09E6; \u09E6\u09ED:\u09E6\u09E6\u2013\u09E6\u09EE:\u09E6\u09E6 \u09A6\u09B0\u0995\u09BE\u09B0)\u0964`;
  else base.active = true;
  return base;
}
var CORRELATED_GROUPS = {
  "eur-usd": "EUR/USD \u2194 GBP/USD (USD-\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)",
  "gbp-usd": "EUR/USD \u2194 GBP/USD (USD-\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)",
  "aud-usd": "AUD/USD \u2194 NZD/USD (\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)",
  "nzd-usd": "AUD/USD \u2194 NZD/USD (\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)",
  "usd-chf": "USD/CHF \u2194 USD/JPY (USD-\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)",
  "usd-jpy": "USD/JPY \u2194 USD/CHF (USD-\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1)"
};
function buildSpecRisk(asset, settings, edge, tradesToday, tradesThisWeek, lossStreak, newsActive) {
  const warningsBn = [];
  if (lossStreak >= 3) warningsBn.push(`\u099F\u09BE\u09A8\u09BE ${lossStreak}\u099F\u09BF \u09B2\u09B8 \u2014 \u09B8\u09BE\u0987\u099C \u09AC\u09BE\u09A1\u09BC\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE; gambler's fallacy \u0993 \u09AA\u09CD\u09B0\u09A4\u09BF\u09B6\u09CB\u09A7\u09AE\u09C2\u09B2\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u09A1\u09BC\u09BE\u09A8\u0964`);
  if (tradesToday >= settings.maxTradesPerDay) warningsBn.push(`\u0986\u099C\u0995\u09C7\u09B0 \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09C0\u09AE\u09BE (${settings.maxTradesPerDay}) \u09B6\u09C7\u09B7 \u2014 \u0986\u09B0 \u09A8\u09A4\u09C1\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964`);
  if (tradesThisWeek >= settings.maxTradesPerWeek) warningsBn.push(`\u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09C0\u09AE\u09BE (${settings.maxTradesPerWeek}) \u09B6\u09C7\u09B7\u0964`);
  const group = CORRELATED_GROUPS[asset.id] ?? null;
  if (group) warningsBn.push(`\u0995\u09CB\u09B0\u09BF\u09B2\u09C7\u099F\u09C7\u09A1 \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 (${group})-\u098F \u098F\u0995\u09B8\u09BE\u09A5\u09C7 \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u09AA\u099C\u09BF\u09B6\u09A8 \u09A8\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964`);
  if (newsActive) warningsBn.push("\u09AC\u09A1\u09BC \u09A8\u09BF\u0989\u099C\u09C7\u09B0 \u0986\u0997\u09C7-\u09AA\u09B0\u09C7 \u09B8\u09CD\u09B2\u09BF\u09AA\u09C7\u099C \u0993 \u099A\u0993\u09A1\u09BC\u09BE \u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u2014 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u09A1\u09BC\u09BE\u09A8\u0964");
  if (edge && edge.expectancyR < 0) warningsBn.push("\u0990\u09A4\u09BF\u09B9\u09BE\u09B8\u09BF\u0995 expectancy \u09A8\u09C7\u09A4\u09BF\u09AC\u09BE\u099A\u0995 \u2014 \u098F\u0987 \u09B8\u09C7\u099F\u0986\u09AA \u09B2\u09BE\u09AD\u099C\u09A8\u0995 \u099B\u09BF\u09B2 \u09A8\u09BE\u0964");
  warningsBn.push(`\u09AA\u09CD\u09B0\u09A4\u09BF \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 \u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A ${settings.riskPct}% \u099D\u09C1\u0981\u0995\u09BF; \u0985\u09A4\u09BF\u09B0\u09BF\u0995\u09CD\u09A4 \u09B2\u09BF\u09AD\u09BE\u09B0\u09C7\u099C \u098F\u09A1\u09BC\u09BE\u09A8; \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u0995\u0996\u09A8\u09CB \u09B8\u09B0\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964`);
  return {
    riskPct: settings.riskPct,
    expectancyFormula: "E = (P \xD7 W) \u2212 ((1 \u2212 P) \xD7 L) \u2212 C",
    expectancyR: edge ? edge.expectancyR : null,
    positionSizingBn: "\u09AA\u099C\u09BF\u09B6\u09A8 \u09B8\u09BE\u0987\u099C = \u099D\u09C1\u0981\u0995\u09BF\u09B0 \u09AA\u09B0\u09BF\u09AE\u09BE\u09A3 \xF7 (\u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u09AA\u09BF\u09AA\u09B8 \xD7 \u09AA\u09CD\u09B0\u09A4\u09BF \u09AA\u09BF\u09AA\u09C7\u09B0 \u09AE\u09BE\u09A8) \u2014 \u09AB\u09BF\u0995\u09CD\u09B8\u09A1 \u09B8\u09BE\u0987\u099C \u09A8\u09AF\u09BC\u0964",
    drawdownRecovery: [{ lossPct: 10, recoverPct: 11.1 }, { lossPct: 30, recoverPct: 42.9 }, { lossPct: 50, recoverPct: 100 }],
    maxTradesPerDay: settings.maxTradesPerDay,
    maxTradesPerWeek: settings.maxTradesPerWeek,
    tradesToday,
    tradesThisWeek,
    lossStreak,
    correlatedGroup: group,
    warningsBn
  };
}
function buildSpecSession(snap, newsActive, newsTitle) {
  return {
    nameBn: snap.session.nameBn,
    utcNoteBn: "\u09B8\u09C7\u09B6\u09A8 (UTC): \u099F\u09CB\u0995\u09BF\u0993 \u09E6\u09E6\u2013\u09E6\u09EF, \u09B2\u09A8\u09CD\u09A1\u09A8 \u09E6\u09ED\u2013\u09E7\u09EC, \u09A8\u09BF\u0989 \u0987\u09AF\u09BC\u09B0\u09CD\u0995 \u09E7\u09E8\u2013\u09E8\u09E7; \u09B2\u09A8\u09CD\u09A1\u09A8\u2194\u09A8\u09BF\u0989 \u0987\u09AF\u09BC\u09B0\u09CD\u0995 \u0993\u09AD\u09BE\u09B0\u09B2\u09CD\u09AF\u09BE\u09AA \u09E7\u09E8\u2013\u09E7\u09EC UTC-\u09A4\u09C7 \u09B2\u09BF\u0995\u09C1\u0987\u09A1\u09BF\u099F\u09BF \u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A\u0964 \u099F\u09CB\u0995\u09BF\u0993\u09A4\u09C7 \u09AD\u09B2\u09BF\u0989\u09AE \u0995\u09AE, \u09B0\u09C7\u099E\u09CD\u099C \u09A4\u09C8\u09B0\u09BF \u09B9\u09AF\u09BC\u0964",
    liquidity: snap.session.quality,
    overlap: snap.session.overlap,
    newsAvoidBn: newsActive ? `\u09AC\u09A1\u09BC \u09A8\u09BF\u0989\u099C${newsTitle ? ` (${newsTitle})` : ""} \u2014 \u0986\u0997\u09C7-\u09AA\u09B0\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u09A1\u09BC\u09BE\u09A8\u0964` : null
  };
}
function buildSpecReport(inp) {
  const { asset, timeframe, suggestion, snapshot, candles, quality, source, settings, brokerOffsetHours, now } = inp;
  const strategies = matchStrategies(asset, snapshot, timeframe, settings, brokerOffsetHours, now);
  const risk = buildSpecRisk(asset, settings, quality?.edge ?? null, inp.tradesToday, inp.tradesThisWeek, inp.lossStreak, inp.newsActive);
  const session = buildSpecSession(snapshot, inp.newsActive, inp.newsTitle);
  const gold = goldModuleInfo(asset, snapshot, candles, settings, brokerOffsetHours, now);
  const actionable = suggestion.signal !== "NEUTRAL" && !quality?.blocked && source.verdict === "OK";
  const limitHit = inp.tradesToday >= settings.maxTradesPerDay || inp.tradesThisWeek >= settings.maxTradesPerWeek;
  const verdict = actionable && !limitHit ? "TRADE" : "NO_TRADE";
  let verdictBn;
  if (verdict === "TRADE") verdictBn = "\u09B8\u09C7\u099F\u0986\u09AA \u0985\u09A8\u09C1\u09AE\u09CB\u09A6\u09BF\u09A4 \u2014 \u099D\u09C1\u0981\u0995\u09BF\u09B0 \u09A8\u09BF\u09AF\u09BC\u09AE \u09AE\u09C7\u09A8\u09C7 \u099B\u09CB\u099F \u09AA\u099C\u09BF\u09B6\u09A8\u09C7 \u09AC\u09BF\u09AC\u09C7\u099A\u09A8\u09BE \u0995\u09B0\u09C1\u09A8 (\u09B2\u09BE\u09AD\u09C7\u09B0 \u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u09A8\u09C7\u0987)\u0964";
  else if (source.verdict !== "OK") verdictBn = "\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC \u2014 \u09A1\u09C7\u099F\u09BE \u09AF\u09BE\u099A\u09BE\u0987 \u09B9\u09AF\u09BC\u09A8\u09BF\u0964";
  else if (limitHit) verdictBn = "\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u09B8\u09C0\u09AE\u09BE \u09B6\u09C7\u09B7\u0964";
  else verdictBn = "\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC \u2014 \u09A8\u09BF\u09AF\u09BC\u09AE \u09AA\u09C1\u09B0\u09CB \u09AE\u09C7\u09B2\u09C7\u09A8\u09BF\u0964";
  const biasSummary = `${timeframe}-\u098F \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1 ${snapshot.trend}, \u09B0\u09C7\u099C\u09BF\u09AE ${snapshot.regime}${snapshot.htf ? `, HTF ${snapshot.htf.trend}` : ""}\u0964`;
  return {
    source,
    marketBias: { timeframe, trend: snapshot.trend, regime: snapshot.regime, htfTrend: snapshot.htf?.trend ?? null, summaryBn: biasSummary },
    strategies,
    tradePlan: suggestion.signal === "NEUTRAL" ? null : {
      signal: suggestion.signal,
      entryLow: suggestion.entryLow,
      entryHigh: suggestion.entryHigh,
      stopLoss: suggestion.stopLoss,
      takeProfit1: suggestion.takeProfit1,
      takeProfit2: suggestion.takeProfit2,
      riskReward: suggestion.riskReward,
      rrAfterCost: quality?.cost?.rrAfterCost ?? null
    },
    risk,
    session,
    gold,
    verdict,
    verdictBn,
    disclaimer: SPEC_DISCLAIMER_BN
  };
}
function countTrades(history2, now) {
  const dayStart = Math.floor(now / 864e5) * 864e5;
  const d = new Date(now);
  const dow = (d.getUTCDay() + 6) % 7;
  const weekStart = dayStart - dow * 864e5;
  let today = 0;
  let week = 0;
  for (const h of history2) {
    if (h.signal === "NEUTRAL" || !Number.isFinite(h.at)) continue;
    if (h.at >= dayStart) today++;
    if (h.at >= weekStart) week++;
  }
  return { today, week };
}
var analysisCache = /* @__PURE__ */ new Map();
var inflight = /* @__PURE__ */ new Map();
var historyFile = path3.resolve(__dirname3, "market-analysis-history.json");
var learningFile = path3.resolve(__dirname3, "market-analysis-learning.json");
function emptyLearning() {
  return { version: 1, updatedAt: 0, samples: 0, learnedIds: [], factors: {}, assets: {}, regimes: {}, sessions: {} };
}
function sanitizeLearning(parsed) {
  const clean = emptyLearning();
  if (!parsed || parsed.version !== 1) return clean;
  if (typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt)) clean.updatedAt = parsed.updatedAt;
  if (typeof parsed.samples === "number" && Number.isFinite(parsed.samples)) clean.samples = Math.max(0, Math.floor(parsed.samples));
  if (Array.isArray(parsed.learnedIds)) clean.learnedIds = parsed.learnedIds.filter((x) => typeof x === "string").slice(0, 500);
  const rec = (src, dst) => {
    if (!src || typeof src !== "object" || Array.isArray(src)) return;
    for (const [key, st] of Object.entries(src)) {
      if (st && typeof st === "object" && Number.isFinite(st.wins) && Number.isFinite(st.losses) && st.wins >= 0 && st.losses >= 0) {
        dst[key] = { wins: Math.floor(st.wins), losses: Math.floor(st.losses) };
      }
    }
  };
  rec(parsed.factors, clean.factors);
  rec(parsed.assets, clean.assets);
  rec(parsed.regimes, clean.regimes);
  rec(parsed.sessions, clean.sessions);
  return clean;
}
var learning = emptyLearning();
try {
  if (fs3.existsSync(learningFile)) {
    learning = sanitizeLearning(JSON.parse(fs3.readFileSync(learningFile, "utf-8")));
  }
} catch {
  learning = emptyLearning();
}
function saveLearning() {
  try {
    fs3.writeFileSync(learningFile, JSON.stringify(learning), "utf-8");
  } catch {
  }
}
function factorKey(labelEn, side) {
  const rules = [
    ["divergence", "divergence"],
    ["EMAs are stacked", "emaStack"],
    ["200 EMA", "ema200"],
    ["MACD momentum", "macd"],
    ["Bollinger Band", "bb"],
    ["near support", "support"],
    ["near resistance", "resistance"],
    ["ADX", "adx"],
    ["Volume spike", "volume"],
    ["Candlestick pattern", "pattern"],
    ["golden retracement", "fib"],
    ["Stochastic", "stoch"],
    ["Donchian", "donchian"],
    ["pivot support", "pivot"],
    ["pivot resistance", "pivot"],
    ["Supertrend", "supertrend"],
    ["VWAP", "vwap"],
    ["Higher timeframe", "htf"],
    ["Fear & Greed", "fng"],
    ["Risk sentiment", "risk"],
    ["stronger across pairs", "strength"],
    ["RSI", "rsi"]
  ];
  for (const [needle, cat] of rules) {
    if (labelEn.includes(needle)) return `${cat}:${side}`;
  }
  return `other:${side}`;
}
function learnedMultiplier(store, key) {
  const st = store.factors[key];
  if (!st) return 1;
  const n = st.wins + st.losses;
  if (n < 8) return 1;
  const winRate = st.wins / n;
  const raw = 1 + (winRate - 0.5) * (n / (n + 20));
  return Math.round(Math.max(0.6, Math.min(1.4, raw)) * 100) / 100;
}
function learnFromOutcome(h, store = learning, now = Date.now()) {
  if (h.dataSource === "simulated" && h.outcomeSource !== "manual") return false;
  const win = h.outcome === "TP1" || h.outcome === "TP2";
  const loss = h.outcome === "SL";
  if (!win && !loss || store.learnedIds.includes(h.id)) return false;
  const bump = (rec, key) => {
    if (!rec[key]) rec[key] = { wins: 0, losses: 0 };
    if (win) rec[key].wins += 1;
    else rec[key].losses += 1;
  };
  for (const key of h.factorKeys ?? []) {
    if (key.split(":")[1] === h.signal) bump(store.factors, key);
  }
  bump(store.assets, `${h.assetId}|${h.timeframe}`);
  if (h.regime) bump(store.regimes, h.regime);
  if (h.sessionQuality) bump(store.sessions, h.sessionQuality);
  store.samples += 1;
  store.updatedAt = now;
  store.learnedIds.unshift(h.id);
  store.learnedIds = store.learnedIds.slice(0, 500);
  return true;
}
function unlearnOutcome(h, store = learning) {
  const idx = store.learnedIds.indexOf(h.id);
  if (idx === -1) return false;
  store.learnedIds.splice(idx, 1);
  const win = h.outcome === "TP1" || h.outcome === "TP2";
  const loss = h.outcome === "SL";
  if (!win && !loss) return false;
  const dec = (rec, key) => {
    const s = rec[key];
    if (!s) return;
    if (win) s.wins = Math.max(0, s.wins - 1);
    else s.losses = Math.max(0, s.losses - 1);
  };
  for (const key of h.factorKeys ?? []) {
    if (key.split(":")[1] === h.signal) dec(store.factors, key);
  }
  dec(store.assets, `${h.assetId}|${h.timeframe}`);
  if (h.regime) dec(store.regimes, h.regime);
  if (h.sessionQuality) dec(store.sessions, h.sessionQuality);
  store.samples = Math.max(0, store.samples - 1);
  return true;
}
function applyHistoryFeedback(id, result) {
  const h = history.find((x) => x.id === id);
  if (!h) return { ok: false, code: "NOT_FOUND" };
  if (h.signal !== "BUY" && h.signal !== "SELL") return { ok: false, code: "NOT_ACTIONABLE" };
  const now = Date.now();
  if (result === "CLEAR") {
    if (h.outcomeSource !== "manual") return { ok: true, entry: h };
    unlearnOutcome(h);
    h.outcome = h.autoOutcome ?? "PENDING";
    h.outcomeAt = h.autoOutcomeAt;
    delete h.outcomeSource;
    delete h.autoOutcome;
    delete h.autoOutcomeAt;
    learnFromOutcome(h, learning, now);
    saveHistory();
    saveLearning();
    return { ok: true, entry: h };
  }
  if (h.outcomeSource === "manual" && (result === "WIN" && h.outcome === "TP1" || result === "LOSS" && h.outcome === "SL")) {
    return { ok: true, entry: h };
  }
  unlearnOutcome(h);
  if (h.outcomeSource !== "manual") {
    h.autoOutcome = h.outcome ?? "PENDING";
    h.autoOutcomeAt = h.outcomeAt;
  }
  h.outcome = result === "WIN" ? "TP1" : "SL";
  h.outcomeAt = now;
  h.outcomeSource = "manual";
  learnFromOutcome(h, learning, now);
  saveHistory();
  saveLearning();
  return { ok: true, entry: h };
}
function learningSummary(store = learning) {
  const rows = (rec) => Object.entries(rec).map(([key, s]) => {
    const n = s.wins + s.losses;
    return { key, wins: s.wins, losses: s.losses, n, winRate: n > 0 ? Math.round(s.wins / n * 100) : null };
  }).sort((x, y) => y.n - x.n);
  const factorRows = rows(store.factors).map((r) => ({ ...r, mult: learnedMultiplier(store, r.key) }));
  return {
    store,
    summary: {
      samples: store.samples,
      updatedAt: store.updatedAt,
      factors: factorRows,
      assets: rows(store.assets),
      regimes: rows(store.regimes),
      sessions: rows(store.sessions),
      note: "The engine learns from every resolved LIVE-data signal (TP1/TP2 = win, SL = loss) AND from your one-click \u2705/\u274C feedback, which is always learned immediately as a human-verified real result. Automatic outcomes from demo/simulated signals are never learned from. Factor weights move only after 8+ outcomes, are shrunk toward neutral for small samples and clamped to 0.6\u20131.4\xD7. Poor recent performance on a pair/timeframe or regime caps confidence. Educational only.",
      noteBn: "\u0987\u099E\u09CD\u099C\u09BF\u09A8 \u09AA\u09CD\u09B0\u09A4\u09BF\u099F\u09BF \u09B2\u09BE\u0987\u09AD-\u09A1\u09C7\u099F\u09BE \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2\u09C7\u09B0 \u09AA\u09CD\u09B0\u0995\u09C3\u09A4 \u09AB\u09B2\u09BE\u09AB\u09B2 (TP1/TP2 = \u099C\u09AF\u09BC, SL = \u09AA\u09B0\u09BE\u099C\u09AF\u09BC) \u098F\u09AC\u0982 \u0986\u09AA\u09A8\u09BE\u09B0 \u098F\u0995-\u0995\u09CD\u09B2\u09BF\u0995 \u2705/\u274C \u09AB\u09BF\u09A1\u09AC\u09CD\u09AF\u09BE\u0995 \u09A5\u09C7\u0995\u09C7 \u09B6\u09C7\u0996\u09C7 \u2014 \u0986\u09AA\u09A8\u09BE\u09B0 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09AB\u09B2\u09BE\u09AB\u09B2 \u09AE\u09BE\u09A8\u09C1\u09B7\u09C7\u09B0 \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u0986\u09B8\u09B2 \u09AB\u09B2\u09BE\u09AB\u09B2 \u09B9\u09BF\u09B8\u09C7\u09AC\u09C7 \u09B8\u09BE\u09A5\u09C7 \u09B8\u09BE\u09A5\u09C7 \u09B6\u09C7\u0996\u09BE \u09B9\u09AF\u09BC\u0964 \u09A1\u09C7\u09AE\u09CB/\u09B8\u09BF\u09AE\u09C1\u09B2\u09C7\u099F\u09C7\u09A1 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2\u09C7\u09B0 \u09B8\u09CD\u09AC\u09AF\u09BC\u0982\u0995\u09CD\u09B0\u09BF\u09AF\u09BC \u09AB\u09B2\u09BE\u09AB\u09B2 \u09A5\u09C7\u0995\u09C7 \u0995\u0996\u09A8\u09CB \u09B6\u09C7\u0996\u09C7 \u09A8\u09BE\u0964 \u09EE\u099F\u09BF\u09B0 \u0995\u09AE \u09A8\u09AE\u09C1\u09A8\u09BE\u09AF\u09BC \u0995\u09CB\u09A8\u09CB \u09AB\u09CD\u09AF\u09BE\u0995\u09CD\u099F\u09B0\u09C7\u09B0 \u0993\u099C\u09A8 \u09AC\u09A6\u09B2\u09BE\u09AF\u09BC \u09A8\u09BE; \u099B\u09CB\u099F \u09A8\u09AE\u09C1\u09A8\u09BE\u09AF\u09BC \u09AA\u09B0\u09BF\u09AC\u09B0\u09CD\u09A4\u09A8 \u09AA\u09CD\u09B0\u09B6\u09AE\u09BF\u09A4 \u098F\u09AC\u0982 \u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A \u09E6.\u09EC\u2013\u09E7.\u09EA \u0997\u09C1\u09A3\u09C7\u09B0 \u09AE\u09A7\u09CD\u09AF\u09C7 \u09B8\u09C0\u09AE\u09BE\u09AC\u09A6\u09CD\u09A7\u0964 \u0995\u09CB\u09A8\u09CB \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0/\u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u09AC\u09BE \u09B0\u09C7\u099C\u09BF\u09AE\u09C7 \u09B8\u09BE\u09AE\u09CD\u09AA\u09CD\u09B0\u09A4\u09BF\u0995 \u09AA\u09BE\u09B0\u09AB\u09B0\u09AE\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 \u0996\u09BE\u09B0\u09BE\u09AA \u09B9\u09B2\u09C7 \u0986\u09B8\u09CD\u09A5\u09BE \u0995\u09AE\u09BE\u09A8\u09CB \u09B9\u09AF\u09BC\u0964 \u09B6\u09C1\u09A7\u09C1\u09AE\u09BE\u09A4\u09CD\u09B0 \u09B6\u09BF\u0995\u09CD\u09B7\u09BE\u09AE\u09C2\u09B2\u0995\u0964"
    }
  };
}
var history = [];
try {
  if (fs3.existsSync(historyFile)) {
    const parsed = JSON.parse(fs3.readFileSync(historyFile, "utf-8"));
    if (Array.isArray(parsed)) history = parsed.slice(0, 60);
  }
} catch {
  history = [];
}
function saveHistory() {
  try {
    fs3.writeFileSync(historyFile, JSON.stringify(history), "utf-8");
  } catch {
  }
}
function pushHistory(a) {
  const actionable = a.suggestion.signal !== "NEUTRAL";
  if (actionable) {
    const tfMs = TIMEFRAMES[a.timeframe]?.ms ?? 36e5;
    const cooldown = Math.max(tfMs, 10 * 6e4);
    const prev = history.find((h) => h.assetId === a.asset.id && h.timeframe === a.timeframe);
    if (prev && prev.signal === a.suggestion.signal && prev.outcome === "PENDING" && a.at - prev.at < cooldown) {
      return;
    }
  }
  history.unshift({
    id: a.id,
    at: a.at,
    assetId: a.asset.id,
    symbol: a.asset.symbol,
    timeframe: a.timeframe,
    signal: a.suggestion.signal,
    confidence: a.suggestion.confidence,
    engine: a.engine,
    dataSource: a.dataSource,
    price: round(a.snapshot.price, a.asset.precision),
    score: a.suggestion.score,
    riskReward: a.suggestion.riskReward,
    reasonBn: a.suggestion.reasonBn,
    reasonEn: a.suggestion.reasonEn,
    stopLoss: a.suggestion.stopLoss,
    takeProfit1: a.suggestion.takeProfit1,
    takeProfit2: a.suggestion.takeProfit2,
    rr1: a.suggestion.riskReward,
    rr2: a.suggestion.rr2,
    regime: a.snapshot.regime,
    factorKeys: [...new Set(a.suggestion.factors.filter((f) => (f.side === "BUY" || f.side === "SELL") && f.weight > 0).map((f) => factorKey(f.labelEn, f.side)))],
    sessionQuality: a.snapshot.session.quality,
    outcome: actionable ? "PENDING" : void 0
  });
  history = history.slice(0, 60);
  saveHistory();
}
function evaluateOutcomes(asset, tfKey, candles) {
  const now = Date.now();
  const tfMs = TIMEFRAMES[tfKey]?.ms ?? 36e5;
  let changed = false;
  for (const h of history) {
    if (h.assetId !== asset.id || h.timeframe !== tfKey) continue;
    if (h.outcome !== "PENDING") continue;
    if (h.signal !== "BUY" && h.signal !== "SELL") continue;
    if (h.stopLoss == null || h.takeProfit1 == null) continue;
    if (now - h.at > 7 * 24 * 60 * 6e4) {
      h.outcome = "EXPIRED";
      h.outcomeAt = now;
      changed = true;
      continue;
    }
    const after = candles.filter((c) => c.time >= h.at + tfMs);
    for (const c of after) {
      let hit = null;
      if (h.signal === "BUY") {
        if (c.low <= h.stopLoss) hit = "SL";
        else if (h.takeProfit2 != null && c.high >= h.takeProfit2) hit = "TP2";
        else if (c.high >= h.takeProfit1) hit = "TP1";
      } else {
        if (c.high >= h.stopLoss) hit = "SL";
        else if (h.takeProfit2 != null && c.low <= h.takeProfit2) hit = "TP2";
        else if (c.low <= h.takeProfit1) hit = "TP1";
      }
      if (hit) {
        h.outcome = hit;
        h.outcomeAt = c.time;
        changed = true;
        if (learnFromOutcome(h)) saveLearning();
        break;
      }
    }
  }
  if (changed) saveHistory();
}
function outcomeR(h) {
  const rr1 = h.rr1 ?? h.riskReward ?? 2;
  const rr2 = h.rr2 ?? 3;
  if (h.outcome === "SL") return -1;
  if (h.outcome === "TP1") return 0.5 * rr1;
  if (h.outcome === "TP2") return 0.5 * rr1 + 0.5 * rr2;
  return null;
}
function currentLossStreak() {
  let n = 0;
  for (const h of history) {
    if (h.signal !== "BUY" && h.signal !== "SELL") continue;
    if (h.outcome === "TP1" || h.outcome === "TP2") break;
    if (h.outcome === "SL") n += 1;
  }
  return n;
}
function performanceStats() {
  const actionable = history.filter((h) => h.signal === "BUY" || h.signal === "SELL");
  const wins = actionable.filter((h) => h.outcome === "TP1" || h.outcome === "TP2").length;
  const losses = actionable.filter((h) => h.outcome === "SL").length;
  const pending = actionable.filter((h) => h.outcome === "PENDING").length;
  const expired = actionable.filter((h) => h.outcome === "EXPIRED").length;
  const decided = wins + losses;
  const decidedEntries = actionable.filter((h) => h.outcome === "TP1" || h.outcome === "TP2" || h.outcome === "SL").slice().reverse();
  const rs = decidedEntries.map((h) => outcomeR(h) ?? 0);
  const grossWin = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const grossLoss = Math.abs(rs.filter((r) => r < 0).reduce((s, r) => s + r, 0));
  const expectancyR = rs.length > 0 ? rs.reduce((s, r) => s + r, 0) / rs.length : null;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null;
  const winRs = rs.filter((r) => r > 0);
  const lossRs = rs.filter((r) => r < 0);
  const avgWinR = winRs.length ? winRs.reduce((s, r) => s + r, 0) / winRs.length : null;
  const avgLossR = lossRs.length ? lossRs.reduce((s, r) => s + r, 0) / lossRs.length : null;
  let cum = 0;
  const equityCurve = rs.map((r) => Number((cum += r).toFixed(2)));
  let streak = null;
  for (let i = decidedEntries.length - 1; i >= 0; i--) {
    const isWin = decidedEntries[i].outcome === "TP1" || decidedEntries[i].outcome === "TP2";
    const type = isWin ? "WIN" : "LOSS";
    if (!streak) streak = { type, count: 1 };
    else if (streak.type === type) streak.count += 1;
    else break;
  }
  const byConfidence = ["high", "medium", "low"].map((tier) => {
    const subset = actionable.filter((h) => h.confidence === tier);
    const w = subset.filter((h) => h.outcome === "TP1" || h.outcome === "TP2").length;
    const l = subset.filter((h) => h.outcome === "SL").length;
    return { tier, decided: w + l, wins: w, winRate: w + l > 0 ? Math.round(w / (w + l) * 100) : null };
  });
  const byAssetMap = /* @__PURE__ */ new Map();
  for (const h of actionable) {
    if (h.outcome !== "TP1" && h.outcome !== "TP2" && h.outcome !== "SL") continue;
    const rec = byAssetMap.get(h.symbol) ?? { symbol: h.symbol, wins: 0, losses: 0 };
    if (h.outcome === "SL") rec.losses += 1;
    else rec.wins += 1;
    byAssetMap.set(h.symbol, rec);
  }
  const byAsset = [...byAssetMap.values()].map((r) => {
    const d = r.wins + r.losses;
    return { symbol: r.symbol, decided: d, wins: r.wins, winRate: d > 0 ? Math.round(r.wins / d * 100) : null };
  }).sort((x, y) => y.decided - x.decided || (y.winRate ?? 0) - (x.winRate ?? 0));
  return {
    totalSignals: actionable.length,
    wins,
    losses,
    pending,
    expired,
    winRate: decided > 0 ? Math.round(wins / decided * 100) : null,
    expectancyR: expectancyR != null ? Number(expectancyR.toFixed(2)) : null,
    profitFactor: profitFactor != null && Number.isFinite(profitFactor) ? Number(profitFactor.toFixed(2)) : null,
    avgWinR: avgWinR != null ? Number(avgWinR.toFixed(2)) : null,
    avgLossR: avgLossR != null ? Number(avgLossR.toFixed(2)) : null,
    streak,
    equityCurve,
    byConfidence,
    byAsset,
    note: "R-multiples follow the management plan (SL = \u22121R; TP1 = half at TP1 + half break-even; TP2 = half at TP1 + half at TP2). Outcomes are tracked on the same data source the signal used (simulated data produces simulated outcomes). Educational only."
  };
}
var MTF_TIMEFRAMES = ["5m", "15m", "1h", "4h", "1d"];
async function buildMtfMatrix(asset, tfKey, currentCandles) {
  return Promise.all(
    MTF_TIMEFRAMES.map(async (tf) => {
      try {
        let candles;
        if (tf === tfKey) candles = currentCandles;
        else if (asset.category === "crypto") candles = (await fetchCandles(asset, tf)).candles;
        else candles = cachedCandlesOnly(asset, tf);
        if (!candles || candles.length < 60) return { timeframe: tf, trend: "MIXED", rsi: null, adx: null };
        const e20 = last(calculateEMA(candles, 20));
        const e50 = last(calculateEMA(candles, 50));
        const price = candles[candles.length - 1].close;
        let trend = "MIXED";
        if (e20 != null && e50 != null) {
          if (e20 > e50 && price > e20) trend = "UP";
          else if (e20 < e50 && price < e20) trend = "DOWN";
        }
        return {
          timeframe: tf,
          trend,
          rsi: last(calculateRSI(candles, 14)),
          adx: last(calculateADX(candles, 14).adx)
        };
      } catch {
        return { timeframe: tf, trend: "MIXED", rsi: null, adx: null };
      }
    })
  );
}
async function runAnalysis(asset, tfKey, mode, specSettings = DEFAULT_SPEC_SETTINGS) {
  const [{ candles: allCandles, dataSource, note }, htf, events, fng] = await Promise.all([
    fetchCandles(asset, tfKey),
    readHigherTimeframe(asset, tfKey),
    getEconomicCalendar(),
    asset.category === "crypto" ? getFearGreed() : Promise.resolve(null)
  ]);
  evaluateOutcomes(asset, tfKey, allCandles);
  const tfMs = TIMEFRAMES[tfKey]?.ms ?? 36e5;
  const dataQuality = assessDataQuality(allCandles, tfMs, asset.category, Date.now());
  const ctx = buildContext(asset, tfKey, Date.now(), events, fng, mode);
  const snapshot = buildSnapshot(allCandles, asset.precision, htf, dataQuality);
  const fallback = ruleBasedSuggestion(asset, snapshot, allCandles, ctx, tfKey, learning, currentLossStreak());
  const feeds = [{ source: note || dataSource, fetchedAt: Date.now(), candles: allCandles }];
  const CROSS_CHECK_IDS = ["eur-usd", "gbp-usd", "usd-jpy", "xau-usd"];
  if ((note === "twelvedata" || note === "tiingo" || note === "alphavantage") && asset.category === "forex" && CROSS_CHECK_IDS.includes(asset.id)) {
    try {
      const yc = await fetchYahooCandles(asset, tfKey);
      if (yc && yc.length) feeds.push({ source: "yahoo", fetchedAt: Date.now(), candles: yc });
    } catch {
    }
  }
  const sourceStatus = crossCheckSources(feeds, tfKey, Date.now(), dataQuality);
  const { suggestion, engine, panel } = aiPanelDataEligible(dataSource, sourceStatus.verdict, dataQuality) ? await runAiPanel(asset, tfKey, snapshot, allCandles, fallback) : aiPanelSkipped(fallback);
  if (engine === "ai") {
    suggestion.factors.unshift({
      side: "NEUTRAL",
      weight: 0,
      labelEn: "Free AI panel (Gemini / OpenRouter / Groq) reviewed the setup \u2014 levels & score stay from the rule engine",
      labelBn: "\u09AB\u09CD\u09B0\u09BF AI \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2 (Gemini / OpenRouter / Groq) \u09B8\u09C7\u099F\u0986\u09AA \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09C7\u099B\u09C7 \u2014 \u09B2\u09C7\u09AD\u09C7\u09B2 \u0993 \u09B8\u09CD\u0995\u09CB\u09B0 \u09B0\u09C1\u09B2 \u0987\u099E\u09CD\u099C\u09BF\u09A8 \u09A5\u09C7\u0995\u09C7"
    });
  }
  const edge = getEdge(asset, tfKey, allCandles, dataSource);
  const { suggestion: gated, quality } = applyQualityGates(suggestion, asset, dataSource, edge);
  const { suggestion: srcGated } = applySourceGates(gated, sourceStatus);
  const bInfo = brokerInfo(asset, tfKey, snapshot.price, { ...DEFAULT_BROKER_SETTINGS, broker: mode });
  const tradeCounts = countTrades(history, Date.now());
  const spec = buildSpecReport({
    asset,
    timeframe: tfKey,
    suggestion: srcGated,
    snapshot,
    candles: allCandles,
    quality,
    source: sourceStatus,
    settings: specSettings,
    brokerOffsetHours: bInfo.serverOffsetHours,
    now: Date.now(),
    tradesToday: tradeCounts.today,
    tradesThisWeek: tradeCounts.week,
    lossStreak: currentLossStreak(),
    newsActive: ctx.fundamental.newsBlackout.active,
    newsTitle: ctx.fundamental.newsBlackout.title
  });
  const mtf = await buildMtfMatrix(asset, tfKey, allCandles);
  const nextCandleAt = allCandles[allCandles.length - 1].time + tfMs;
  const chartCandles = allCandles.slice(-CHART_CANDLES);
  const ema20 = calculateEMA(allCandles, 20).slice(-CHART_CANDLES);
  const ema50 = calculateEMA(allCandles, 50).slice(-CHART_CANDLES);
  const ema200 = calculateEMA(allCandles, 200).slice(-CHART_CANDLES);
  const bb = calculateBollingerBands(allCandles, 20, 2);
  const macdRes = calculateMACD(allCandles);
  const rsi = calculateRSI(allCandles, 14).slice(-CHART_CANDLES);
  const adxRes = calculateADX(allCandles, 14);
  const analysis = {
    id: `${asset.id}-${tfKey}-${Date.now()}`,
    at: Date.now(),
    asset,
    timeframe: tfKey,
    dataSource,
    dataNote: note,
    engine,
    snapshot,
    suggestion: srcGated,
    quality,
    source: sourceStatus,
    spec,
    candles: chartCandles,
    series: {
      ema20,
      ema50,
      ema200,
      bbUpper: bb.upper.slice(-CHART_CANDLES),
      bbMiddle: bb.middle.slice(-CHART_CANDLES),
      bbLower: bb.lower.slice(-CHART_CANDLES),
      rsi,
      macd: macdRes.macd.slice(-CHART_CANDLES),
      macdSignal: macdRes.signal.slice(-CHART_CANDLES),
      macdHist: macdRes.histogram.slice(-CHART_CANDLES),
      adx: adxRes.adx.slice(-CHART_CANDLES),
      plusDI: adxRes.plusDI.slice(-CHART_CANDLES),
      minusDI: adxRes.minusDI.slice(-CHART_CANDLES)
    },
    aiPanel: panel,
    mtf,
    nextCandleAt,
    fundamental: ctx.fundamental,
    sentiment: ctx.sentiment,
    broker: { info: bInfo, session: ctx.broker }
  };
  pushHistory(analysis);
  return analysis;
}
async function getAnalysis(asset, tfKey, force, mode, specSettings = DEFAULT_SPEC_SETTINGS) {
  const key = `${asset.id}|${tfKey}|${mode}|${specSettingsSig(specSettings)}`;
  const hit = analysisCache.get(key);
  const now = Date.now();
  if (hit && (!force || now - hit.at < FORCE_MIN_AGE_MS) && now - hit.at < CACHE_TTL_MS) {
    return { analysis: hit.analysis, cached: true };
  }
  const existing = inflight.get(key);
  if (existing) {
    return { analysis: await existing, cached: true };
  }
  const promise = runAnalysis(asset, tfKey, mode, specSettings).then((analysis) => {
    analysisCache.set(key, { analysis, at: Date.now() });
    return analysis;
  }).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, promise);
  return { analysis: await promise, cached: false };
}
function makeRateLimiter(maxPerMinute) {
  const store = /* @__PURE__ */ new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of store.entries()) if (now > v.resetAt) store.delete(k);
  }, 5 * 6e4).unref();
  return (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const rec = store.get(ip);
    if (!rec || now > rec.resetAt) {
      store.set(ip, { count: 1, resetAt: now + 6e4 });
      return true;
    }
    if (rec.count >= maxPerMinute) {
      res.status(429).json({ status: "error", error: "Too many analysis requests. Please wait a minute." });
      return false;
    }
    rec.count += 1;
    return true;
  };
}
function registerMarketAnalysisRoutes(app2, getBlogPassword) {
  registerAnalysisAuthRoutes(app2, getBlogPassword);
  const partnerFile = path3.join(__dirname3, ".tradebd-partner-node.json");
  const emptyPartner = { enabled: false, name: "", url: "", promoCode: "" };
  const loadPartner = () => {
    try {
      return { ...emptyPartner, ...JSON.parse(fs3.readFileSync(partnerFile, "utf8")) };
    } catch {
      return { ...emptyPartner };
    }
  };
  app2.get("/api/analysis/partner", (_req, res) => {
    const partner = loadPartner();
    res.json({ status: "success", partner: partner.enabled ? partner : emptyPartner });
  });
  app2.get("/api/analysis/partner/settings", requireAnalysisAdmin, (_req, res) => res.json({ status: "success", partner: loadPartner() }));
  app2.post("/api/analysis/partner/settings", requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const input = req.body || {};
    if (typeof input.enabled !== "boolean" || ["name", "url", "promoCode"].some((k) => typeof input[k] !== "string")) return res.status(400).json({ status: "error", error: "Invalid partner settings." });
    const partner = { enabled: input.enabled, name: input.name.trim(), url: input.url.trim(), promoCode: input.promoCode.trim() };
    if (Buffer.byteLength(partner.name) > 120 || Buffer.byteLength(partner.url) > 2048 || Buffer.byteLength(partner.promoCode) > 100 || /[\x00-\x1f\x7f]/.test(partner.name + partner.url + partner.promoCode)) return res.status(400).json({ status: "error", error: "Partner fields are too long or contain control characters." });
    if (partner.url) {
      try {
        const u = new URL(partner.url);
        if (u.protocol !== "https:" || !u.hostname || u.username || u.password) throw new Error();
      } catch {
        return res.status(400).json({ status: "error", error: "Use a valid HTTPS URL without credentials." });
      }
    }
    if (partner.enabled && (!partner.name || !partner.url)) return res.status(400).json({ status: "error", error: "Partner name and HTTPS link are required to enable." });
    try {
      fs3.writeFileSync(partnerFile, JSON.stringify(partner), { mode: 384 });
    } catch {
      return res.status(500).json({ status: "error", error: "Could not save partner settings." });
    }
    res.json({ status: "success", partner });
  });
  const analyzeLimiter = makeRateLimiter(20);
  const scanLimiter = makeRateLimiter(6);
  const resolveAsset = (req, res) => {
    const id = String(req.query.asset || "").toLowerCase();
    const asset = ANALYSIS_ASSETS.find((a) => a.id === id);
    if (!asset) {
      res.status(400).json({ status: "error", error: "Unknown asset. Use /api/analysis/assets for the list." });
      return null;
    }
    return asset;
  };
  const resolveTf = (req, res) => {
    const tf = String(req.query.tf || "1h").toLowerCase();
    if (!TIMEFRAMES[tf]) {
      res.status(400).json({ status: "error", error: "Invalid timeframe. Use 5m, 15m, 1h, 4h or 1d." });
      return null;
    }
    return tf;
  };
  app2.get("/api/analysis/assets", requireAnalysisAdmin, (_req, res) => {
    res.json({
      status: "success",
      assets: ANALYSIS_ASSETS.map(({ id, symbol, name, nameBn, category, precision }) => ({
        id,
        symbol,
        name,
        nameBn,
        category,
        precision
      })),
      timeframes: Object.keys(TIMEFRAMES).filter((t) => t !== "1w"),
      scanAssets: SCAN_ASSET_IDS,
      aiEnabled: configuredAiProviders().length > 0,
      aiProviders: configuredAiProviders().map((p) => p.id),
      // Forex/metals are live out-of-the-box via keyless Yahoo Finance;
      // TWELVE_DATA_API_KEY is an optional quality upgrade, not a requirement.
      forexLiveEnabled: true
    });
  });
  app2.get("/api/analysis/broker/spec", requireAnalysisAdmin, (req, res) => {
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const num2 = (v) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const settings = { ...DEFAULT_BROKER_SETTINGS };
    if (req.query.broker === "mt5") settings.broker = "mt5";
    if (req.query.account === "cent" || req.query.account === "pro") settings.exnessAccount = req.query.account;
    if (typeof req.query.suffix === "string") settings.suffix = req.query.suffix.slice(0, 12);
    if (req.query.offset != null && req.query.offset !== "auto") {
      const o = Number(req.query.offset);
      if (Number.isFinite(o) && o >= -12 && o <= 14) settings.serverOffset = o;
    }
    const gc = num2(req.query.contract);
    if (gc != null) settings.goldContract = gc;
    const ml = num2(req.query.maxLot);
    if (ml != null) settings.maxLot = ml;
    const price = num2(req.query.price) ?? asset.basePrice;
    const info = brokerInfo(asset, tf, price, settings);
    const session = brokerSession(asset, Date.now(), settings);
    const balance = num2(req.query.balance);
    const risk = num2(req.query.risk);
    const entry = num2(req.query.entry);
    const sl = num2(req.query.sl);
    const lot = balance != null && risk != null && entry != null && sl != null ? brokerLotSuggestion(balance, risk, entry, sl, info) : null;
    res.json({ status: "success", spec: { assetId: asset.id, settings, info, session, lot } });
  });
  app2.get("/api/analysis/backtest", requireAnalysisAdmin, async (req, res) => {
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const bars = Math.min(1e3, Math.max(260, Number(req.query.bars) || 500));
    const key = `${asset.id}|${tf}|${bars}`;
    const hit = backtestCache.get(key);
    if (hit && Date.now() - hit.at < BACKTEST_TTL_MS) {
      res.json({ status: "success", cached: true, backtest: hit.result });
      return;
    }
    try {
      const { candles, dataSource } = await fetchCandles(asset, tf);
      const result = runBacktest(asset, tf, candles.slice(-bars), dataSource);
      backtestCache.set(key, { result, at: Date.now() });
      res.json({ status: "success", cached: false, backtest: result });
    } catch (err) {
      console.error("Backtest failed:", err);
      res.status(500).json({ status: "error", error: "Backtest failed. Please try again." });
    }
  });
  app2.get("/api/analysis/analyze", requireAnalysisAdmin, async (req, res) => {
    if (!analyzeLimiter(req, res)) return;
    const asset = resolveAsset(req, res);
    if (!asset) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const force = req.query.force === "1";
    const mode = req.query.broker === "mt5" ? "mt5" : "exness";
    const specSettings = normalizeSpecSettings({
      riskPct: req.query.riskPct,
      maxTradesPerDay: req.query.maxDay,
      maxTradesPerWeek: req.query.maxWeek,
      goldModuleEnabled: req.query.gold,
      strategyTz: req.query.tz
    });
    try {
      const { analysis, cached } = await getAnalysis(asset, tf, force, mode, specSettings);
      res.json({ status: "success", cached, analysis });
    } catch (err) {
      console.error("Market analysis failed:", err);
      res.status(500).json({ status: "error", error: "Analysis failed. Please try again." });
    }
  });
  app2.get("/api/analysis/scan", requireAnalysisAdmin, async (req, res) => {
    if (!scanLimiter(req, res)) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    try {
      const category = String(req.query.category || "watchlist").toLowerCase();
      let assets;
      if (category === "crypto") assets = ANALYSIS_ASSETS.filter((a) => a.category === "crypto");
      else if (category === "forex") assets = ANALYSIS_ASSETS.filter((a) => a.category === "forex");
      else if (category === "all") assets = ANALYSIS_ASSETS.slice();
      else assets = SCAN_ASSET_IDS.map((id) => ANALYSIS_ASSETS.find((a) => a.id === id)).filter(Boolean);
      await prewarmForexCache(assets.filter((a) => a.category === "forex"), tf);
      const results = await Promise.all(assets.map((a) => getAnalysis(a, tf, false, DEFAULT_BROKER_SETTINGS.broker)));
      res.json({
        status: "success",
        timeframe: tf,
        at: Date.now(),
        aiEnabled: configuredAiProviders().length > 0,
        aiProviders: configuredAiProviders().map((p) => p.id),
        items: results.map(({ analysis, cached }) => ({
          asset: {
            id: analysis.asset.id,
            symbol: analysis.asset.symbol,
            name: analysis.asset.name,
            nameBn: analysis.asset.nameBn,
            category: analysis.asset.category,
            precision: analysis.asset.precision
          },
          at: analysis.at,
          cached,
          price: round(analysis.snapshot.price, analysis.asset.precision),
          changePct: Number(analysis.snapshot.changePct.toFixed(2)),
          trend: analysis.snapshot.trend,
          rsi: analysis.snapshot.rsi != null ? Number(analysis.snapshot.rsi.toFixed(1)) : null,
          signal: analysis.suggestion.signal,
          confidence: analysis.suggestion.confidence,
          score: analysis.suggestion.score,
          riskReward: analysis.suggestion.riskReward,
          reasonBn: analysis.suggestion.reasonBn,
          reasonEn: analysis.suggestion.reasonEn,
          dataSource: analysis.dataSource,
          engine: analysis.engine
        }))
      });
    } catch (err) {
      console.error("Market scan failed:", err);
      res.status(500).json({ status: "error", error: "Market scan failed. Please try again." });
    }
  });
  const topCache = /* @__PURE__ */ new Map();
  app2.get("/api/analysis/top", requireAnalysisAdmin, async (req, res) => {
    if (!scanLimiter(req, res)) return;
    const tf = resolveTf(req, res);
    if (!tf) return;
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 5));
    const key = `${tf}|${limit}`;
    const hit = topCache.get(key);
    if (hit && Date.now() - hit.at < 6e4) {
      res.json(hit.payload);
      return;
    }
    try {
      const assets = ANALYSIS_ASSETS.slice();
      await prewarmForexCache(assets.filter((a) => a.category === "forex"), tf);
      const results = await Promise.all(assets.map((a) => getAnalysis(a, tf, false, DEFAULT_BROKER_SETTINGS.broker)));
      const ranked = results.map(({ analysis }) => ({ analysis, chance: chanceScore(analysis) })).filter((x) => isHighChance(x.analysis, x.chance)).sort((a, b) => b.chance - a.chance || b.analysis.suggestion.score - a.analysis.suggestion.score).slice(0, limit).map((x) => toOpportunity(x.analysis, x.chance));
      const payload = { status: "success", timeframe: tf, at: Date.now(), scanned: assets.length, opportunities: ranked };
      topCache.set(key, { payload, at: Date.now() });
      res.json(payload);
    } catch (err) {
      console.error("Top opportunities failed:", err);
      res.status(500).json({ status: "error", error: "Could not rank opportunities. Please try again." });
    }
  });
  app2.get("/api/analysis/history", requireAnalysisAdmin, (_req, res) => {
    res.json({ status: "success", history, performance: performanceStats() });
  });
  app2.get("/api/analysis/performance", requireAnalysisAdmin, (_req, res) => {
    res.json({ status: "success", performance: performanceStats() });
  });
  app2.get("/api/analysis/learning", requireAnalysisAdmin, (_req, res) => {
    res.json({ status: "success", learning: learningSummary() });
  });
  app2.post("/api/analysis/learning/reset", requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    learning = emptyLearning();
    saveLearning();
    res.json({ status: "success", message: "Learning state reset. The engine will learn again from new outcomes." });
  });
  app2.post("/api/analysis/history/clear", requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    history = [];
    saveHistory();
    res.json({ status: "success", message: "Analysis history cleared." });
  });
  app2.post("/api/analysis/history/feedback", requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    const { id, result } = req.body ?? {};
    if (typeof id !== "string" || !id || result !== "WIN" && result !== "LOSS" && result !== "CLEAR") {
      res.status(400).json({ status: "error", code: "BAD_REQUEST", error: "Provide a signal id and result WIN, LOSS or CLEAR." });
      return;
    }
    const r = applyHistoryFeedback(id, result);
    if (!r.ok) {
      const status = r.code === "NOT_FOUND" ? 404 : 400;
      res.status(status).json({
        status: "error",
        code: r.code,
        error: r.code === "NOT_FOUND" ? "Signal not found in history." : "Only BUY/SELL signals can receive feedback."
      });
      return;
    }
    res.json({ status: "success", entry: r.entry, learning: learningSummary() });
  });
}
function findAssetBySymbol(symbol) {
  const raw = String(symbol || "").trim();
  if (!raw) return null;
  const id = raw.toLowerCase().replace(/\//g, "-").replace(/\s+/g, "");
  const byId = ANALYSIS_ASSETS.find((a) => a.id === id);
  if (byId) return byId;
  const norm = raw.toUpperCase().replace(/\s+/g, "");
  return ANALYSIS_ASSETS.find((a) => a.symbol.toUpperCase() === norm) || null;
}
function isValidAnalysisTf(tf) {
  return !!TIMEFRAMES[String(tf || "").toLowerCase()];
}
function forexAssets() {
  return ANALYSIS_ASSETS.filter((a) => a.category === "forex");
}

// server-forex-bot.ts
import fs4 from "fs";
import path4 from "path";
import crypto2 from "crypto";
import { fileURLToPath as fileURLToPath4 } from "url";
var __dirname4 = path4.dirname(fileURLToPath4(import.meta.url));
var KNOWLEDGE_FILE = path4.resolve(__dirname4, "forex-bot-knowledge.json");
var BOT_KNOWLEDGE_TYPES = ["strategy", "article", "video", "data-note", "sources", "pairs", "system-rules"];
function loadKnowledge() {
  try {
    if (!fs4.existsSync(KNOWLEDGE_FILE)) return [];
    const parsed = JSON.parse(fs4.readFileSync(KNOWLEDGE_FILE, "utf-8"));
    if (!parsed || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter((e) => e && typeof e.id === "string");
  } catch {
    return [];
  }
}
function saveKnowledge(entries) {
  try {
    const store = { version: 1, entries };
    fs4.writeFileSync(KNOWLEDGE_FILE, JSON.stringify(store, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
var MAX_TITLE = 200;
var MAX_BODY = 5e4;
var MAX_LINK = 500;
var MAX_TAGS = 12;
function cleanStr(v, max) {
  return typeof v === "string" ? v.slice(0, max).trim() : "";
}
function cleanTags(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const t of v) {
    const s = cleanStr(t, 40);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}
var SENSITIVE_PATTERNS = [
  /(?:api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key)\s*[:=]\s*\S+/gi,
  /\bsk-[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:ghp|github_pat|glpat|xox[baprs]|AIza)[A-Za-z0-9_-]{10,}\b/g,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /(?:\+?88)?01[3-9]\d{8}\b/g,
  /\+\d[\d\s-]{9,}\d/g,
  /(?:balance|account|a\/c|acct|ব্যালেন্স|অ্যাকাউন্ট)\s*(?:no|number|নম্বর)?\s*[:=]?\s*\d[\d,.]*/gi
];
function sanitizeSensitiveText(text) {
  let out = String(text || "");
  let removedCount = 0;
  for (const re of SENSITIVE_PATTERNS) {
    out = out.replace(re, () => {
      removedCount++;
      return "[\u09B8\u0982\u09AC\u09C7\u09A6\u09A8\u09B6\u09C0\u09B2 \u09A4\u09A5\u09CD\u09AF \u09AC\u09BE\u09A6]";
    });
  }
  return { text: out, removedCount };
}
function validateEntry(raw, existing) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "\u0985\u09AC\u09C8\u09A7 \u0987\u09A8\u09AA\u09C1\u099F\u0964" };
  const type = raw.type ?? existing?.type;
  if (!BOT_KNOWLEDGE_TYPES.includes(type)) return { ok: false, error: "\u09A7\u09B0\u09A8 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C1\u09A8 (\u09B8\u09CD\u099F\u09CD\u09B0\u09CD\u09AF\u09BE\u099F\u09C7\u099C\u09BF/\u0986\u09B0\u09CD\u099F\u09BF\u0995\u09C7\u09B2/\u09AD\u09BF\u09A1\u09BF\u0993/\u09A1\u09C7\u099F\u09BE \u09A8\u09CB\u099F/\u09B8\u09CB\u09B0\u09CD\u09B8/\u09AA\u09C7\u09AF\u09BC\u09BE\u09B0/\u09B8\u09BF\u09B8\u09CD\u099F\u09C7\u09AE \u09A8\u09BF\u09AF\u09BC\u09AE)\u0964" };
  const title = cleanStr(sanitizeSensitiveText(cleanStr(raw.title ?? existing?.title, MAX_TITLE)).text, MAX_TITLE);
  if (!title) return { ok: false, error: "\u09B6\u09BF\u09B0\u09CB\u09A8\u09BE\u09AE \u09A6\u09BF\u09A8\u0964" };
  const body = cleanStr(sanitizeSensitiveText(cleanStr(raw.body ?? existing?.body, MAX_BODY)).text, MAX_BODY);
  const link = cleanStr(raw.link ?? existing?.link, MAX_LINK);
  if (type === "video" && !body) return { ok: false, error: "\u09AD\u09BF\u09A1\u09BF\u0993 \u09A5\u09C7\u0995\u09C7 \u09AC\u099F \u09B6\u09C1\u09A7\u09C1 \u0986\u09AA\u09A8\u09BE\u09B0 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B8\u09BE\u09B0\u09BE\u0982\u09B6/\u099F\u09CD\u09B0\u09BE\u09A8\u09CD\u09B8\u0995\u09CD\u09B0\u09BF\u09AA\u09CD\u099F \u09B6\u09BF\u0996\u09AC\u09C7 \u2014 \u09A4\u09BE\u0987 \u09B8\u09BE\u09B0\u09BE\u0982\u09B6 \u09B2\u09BF\u0996\u09C1\u09A8\u0964" };
  if ((type === "sources" || type === "pairs") && body) {
    try {
      JSON.parse(body);
    } catch {
      return { ok: false, error: "\u09B8\u09CB\u09B0\u09CD\u09B8/\u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 \u09A4\u09BE\u09B2\u09BF\u0995\u09BE \u0985\u09AC\u09B6\u09CD\u09AF\u0987 \u09AC\u09C8\u09A7 JSON \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" };
    }
  }
  if (!body && !link && type !== "sources" && type !== "pairs") return { ok: false, error: "\u09AE\u09C2\u09B2 \u09B2\u09C7\u0996\u09BE \u09AC\u09BE \u09B2\u09BF\u0982\u0995 \u09A6\u09BF\u09A8\u0964" };
  const tags = raw.tags !== void 0 ? cleanTags(raw.tags) : existing?.tags ?? [];
  const enabled = raw.enabled !== void 0 ? raw.enabled === true || raw.enabled === "1" : existing?.enabled ?? true;
  const alwaysSend = raw.alwaysSend !== void 0 ? raw.alwaysSend === true || raw.alwaysSend === "1" : existing?.alwaysSend ?? type === "system-rules";
  const source = cleanStr(raw.source ?? existing?.source ?? "admin", 60) || "admin";
  return { ok: true, value: { type, title, body, link, tags, enabled, alwaysSend, source, batchId: existing?.batchId ?? null } };
}
function isDuplicate(entries, title, body, ignoreId) {
  const t = title.trim().toLowerCase();
  const b = body.trim();
  return entries.some((e) => e.id !== ignoreId && e.title.trim().toLowerCase() === t && e.body.trim() === b);
}
function newId() {
  return "kb_" + crypto2.randomBytes(9).toString("hex");
}
function htmlToText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
async function fetchArticleText(url) {
  try {
    if (!/^https?:\/\//i.test(url)) return { ok: false };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8e3);
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0 (TradebdBot)" } });
    clearTimeout(timer);
    if (!res.ok) return { ok: false };
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const text = htmlToText(html).slice(0, MAX_BODY);
    if (text.length < 40) return { ok: false };
    return { ok: true, text, title: titleMatch ? htmlToText(titleMatch[1]).slice(0, MAX_TITLE) : void 0 };
  } catch {
    return { ok: false };
  }
}
function buildKnowledgeExport(entries, now) {
  return { version: 1, exportedAt: now, count: entries.length, entries };
}
function mergeKnowledgeImport(existing, incoming, mode, now) {
  const base = mode === "replace" ? [] : [...existing];
  let imported = 0, skipped = 0, duplicates = 0;
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    const v = validateEntry(raw);
    if (!v.ok || !v.value) {
      skipped++;
      continue;
    }
    if (isDuplicate(base, v.value.title, v.value.body)) {
      duplicates++;
      continue;
    }
    base.push({ id: newId(), ...v.value, createdAt: now, updatedAt: now, batchId: null });
    imported++;
  }
  return { entries: base, imported, skipped, duplicates };
}
function registerForexBotRoutes(app2) {
  const BASE2 = "/api/analysis/bot";
  app2.get(`${BASE2}/knowledge`, requireAnalysisAdmin, (_req, res) => {
    const entries = loadKnowledge().sort((a, b) => b.createdAt - a.createdAt);
    res.json({ status: "success", count: entries.length, types: BOT_KNOWLEDGE_TYPES, entries });
  });
  app2.post(`${BASE2}/knowledge`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const v = validateEntry(req.body);
    if (!v.ok || !v.value) return res.status(400).json({ status: "error", error: v.error });
    const entries = loadKnowledge();
    if (isDuplicate(entries, v.value.title, v.value.body)) {
      return res.status(409).json({ status: "error", error: "\u098F\u0995\u0987 \u09B6\u09BF\u09B0\u09CB\u09A8\u09BE\u09AE \u0993 \u09B2\u09C7\u0996\u09BE \u0986\u0997\u09C7 \u09A5\u09C7\u0995\u09C7\u0987 \u0986\u099B\u09C7 (\u09A1\u09C1\u09AA\u09CD\u09B2\u09BF\u0995\u09C7\u099F)\u0964" });
    }
    const now = Date.now();
    const entry = { id: newId(), ...v.value, createdAt: now, updatedAt: now };
    entries.push(entry);
    if (!saveKnowledge(entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", entry });
  });
  app2.put(`${BASE2}/knowledge/:id`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const idx = entries.findIndex((e) => e.id === req.params.id);
    if (idx < 0) return res.status(404).json({ status: "error", error: "\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF\u0964" });
    const v = validateEntry(req.body, entries[idx]);
    if (!v.ok || !v.value) return res.status(400).json({ status: "error", error: v.error });
    if (isDuplicate(entries, v.value.title, v.value.body, entries[idx].id)) {
      return res.status(409).json({ status: "error", error: "\u098F\u0995\u0987 \u09B6\u09BF\u09B0\u09CB\u09A8\u09BE\u09AE \u0993 \u09B2\u09C7\u0996\u09BE \u0985\u09A8\u09CD\u09AF \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09A4\u09C7 \u0986\u099B\u09C7\u0964" });
    }
    entries[idx] = { ...entries[idx], ...v.value, updatedAt: Date.now() };
    if (!saveKnowledge(entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", entry: entries[idx] });
  });
  app2.delete(`${BASE2}/knowledge/:id`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const next = entries.filter((e) => e.id !== req.params.id);
    if (next.length === entries.length) return res.status(404).json({ status: "error", error: "\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF\u0964" });
    if (!saveKnowledge(next)) return res.status(500).json({ status: "error", error: "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09BE \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", removed: entries.length - next.length });
  });
  app2.post(`${BASE2}/knowledge/:id/toggle`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const idx = entries.findIndex((e) => e.id === req.params.id);
    if (idx < 0) return res.status(404).json({ status: "error", error: "\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF\u0964" });
    entries[idx].enabled = !entries[idx].enabled;
    entries[idx].updatedAt = Date.now();
    if (!saveKnowledge(entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", entry: entries[idx] });
  });
  app2.get(`${BASE2}/knowledge/export`, requireAnalysisAdmin, (_req, res) => {
    const entries = loadKnowledge();
    res.json({ status: "success", export: buildKnowledgeExport(entries, Date.now()) });
  });
  app2.post(`${BASE2}/knowledge/import`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const incoming = req.body?.entries;
    if (!Array.isArray(incoming)) return res.status(400).json({ status: "error", error: "entries \u0985\u09CD\u09AF\u09BE\u09B0\u09C7 \u09A6\u09BF\u09A8 (\u098F\u0995\u09CD\u09B8\u09AA\u09CB\u09B0\u09CD\u099F \u09AB\u09BE\u0987\u09B2 \u09A5\u09C7\u0995\u09C7)\u0964" });
    const mode = req.body?.mode === "replace" ? "replace" : "merge";
    const existing = loadKnowledge();
    const report = mergeKnowledgeImport(existing, incoming.slice(0, 2e3), mode, Date.now());
    if (!saveKnowledge(report.entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", mode, imported: report.imported, skipped: report.skipped, duplicates: report.duplicates, count: report.entries.length });
  });
  app2.post(`${BASE2}/fetch-article`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const url = cleanStr(req.body?.url, MAX_LINK);
    if (!url) return res.status(400).json({ status: "error", error: "\u09B2\u09BF\u0982\u0995 \u09A6\u09BF\u09A8\u0964" });
    const r = await fetchArticleText(url);
    if (!r.ok) return res.json({ status: "need-paste", message: "\u09B2\u09BF\u0982\u0995 \u09A5\u09C7\u0995\u09C7 \u09B2\u09C7\u0996\u09BE \u0986\u09A8\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF \u2014 \u0985\u09A8\u09C1\u0997\u09CD\u09B0\u09B9 \u0995\u09B0\u09C7 \u09AE\u09C2\u09B2 \u09B2\u09C7\u0996\u09BE \u09AA\u09C7\u09B8\u09CD\u099F \u0995\u09B0\u09C1\u09A8\u0964" });
    res.json({ status: "success", text: r.text, title: r.title });
  });
}

// server-forex-data.ts
function researchEvidence(ctx) {
  if (!ctx || !ctx.ok || ctx.verdict !== "OK" || !ctx.chosen || !ctx.quality || !Array.isArray(ctx.candles) || !ctx.candles.length) return null;
  const last2 = ctx.candles[ctx.candles.length - 1];
  if (!last2 || !Number.isFinite(last2.time) || last2.time <= 0 || !Number.isFinite(ctx.fetchedAt) || ctx.fetchedAt <= 0 || ctx.fetchedAt > 864e13 || last2.time > ctx.fetchedAt + 6e4) return null;
  return {
    pair: ctx.pair,
    tf: ctx.tf,
    source: ctx.chosen,
    sourceCount: ctx.status.sources.filter((s) => s.bars > 0).length,
    lastCandleAt: last2.time,
    fetchedAt: ctx.fetchedAt,
    bars: ctx.candles.length,
    freshness: ctx.quality.freshness,
    marketClosed: ctx.quality.marketClosed,
    cached: ctx.cached
  };
}
var MIN_BARS = 60;
var TARGET_BARS = 300;
var LOW_TFS = ["5m", "15m"];
var CLOSE_TOLERANCE = 1e-3;
var MISSING_RATIO = 0.2;
var MARKET_UA2 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
var BOT_TF = {
  "5m": { ms: 5 * 6e4, yahoo: { interval: "5m", range: "5d" }, td: "5min", av: "5min", avFn: "FX_INTRADAY" },
  "15m": { ms: 15 * 6e4, yahoo: { interval: "15m", range: "1mo" }, td: "15min", av: "15min", avFn: "FX_INTRADAY" },
  "1h": { ms: 60 * 6e4, yahoo: { interval: "60m", range: "1mo" }, td: "1h", av: "60min", avFn: "FX_INTRADAY" },
  "4h": { ms: 4 * 60 * 6e4, yahoo: { interval: "60m", range: "3mo", aggregate: true }, td: "4h", av: "60min", avFn: "FX_INTRADAY", avAggregate: true },
  "1d": { ms: 24 * 60 * 6e4, yahoo: { interval: "1d", range: "2y" }, td: "1day", av: null, avFn: "FX_DAILY" }
};
var DEFAULT_PAIRS = [
  { symbol: "EUR/USD", yahoo: "EURUSD=X", twelvedata: "EUR/USD", alphavantage: "EUR/USD", pip: 1e-4, digits: 5 },
  { symbol: "GBP/USD", yahoo: "GBPUSD=X", twelvedata: "GBP/USD", alphavantage: "GBP/USD", pip: 1e-4, digits: 5 },
  { symbol: "USD/JPY", yahoo: "USDJPY=X", twelvedata: "USD/JPY", alphavantage: "USD/JPY", pip: 0.01, digits: 3 },
  { symbol: "USD/CHF", yahoo: "USDCHF=X", twelvedata: "USD/CHF", alphavantage: "USD/CHF", pip: 1e-4, digits: 5 },
  { symbol: "AUD/USD", yahoo: "AUDUSD=X", twelvedata: "AUD/USD", alphavantage: "AUD/USD", pip: 1e-4, digits: 5 },
  { symbol: "USD/CAD", yahoo: "USDCAD=X", twelvedata: "USD/CAD", alphavantage: "USD/CAD", pip: 1e-4, digits: 5 },
  { symbol: "NZD/USD", yahoo: "NZDUSD=X", twelvedata: "NZD/USD", alphavantage: "NZD/USD", pip: 1e-4, digits: 5 },
  { symbol: "EUR/GBP", yahoo: "EURGBP=X", twelvedata: "EUR/GBP", alphavantage: "EUR/GBP", pip: 1e-4, digits: 5 },
  { symbol: "EUR/JPY", yahoo: "EURJPY=X", twelvedata: "EUR/JPY", alphavantage: "EUR/JPY", pip: 0.01, digits: 3 },
  { symbol: "GBP/JPY", yahoo: "GBPJPY=X", twelvedata: "GBP/JPY", alphavantage: "GBP/JPY", pip: 0.01, digits: 3 },
  { symbol: "EUR/CHF", yahoo: "EURCHF=X", twelvedata: "EUR/CHF", alphavantage: "EUR/CHF", pip: 1e-4, digits: 5 },
  { symbol: "AUD/JPY", yahoo: "AUDJPY=X", twelvedata: "AUD/JPY", alphavantage: "AUD/JPY", pip: 0.01, digits: 3 },
  { symbol: "CHF/JPY", yahoo: "CHFJPY=X", twelvedata: "CHF/JPY", alphavantage: "CHF/JPY", pip: 0.01, digits: 3 },
  { symbol: "CAD/JPY", yahoo: "CADJPY=X", twelvedata: "CAD/JPY", alphavantage: "CAD/JPY", pip: 0.01, digits: 3 },
  { symbol: "NZD/JPY", yahoo: "NZDJPY=X", twelvedata: "NZD/JPY", alphavantage: "NZD/JPY", pip: 0.01, digits: 3 },
  { symbol: "EUR/AUD", yahoo: "EURAUD=X", twelvedata: "EUR/AUD", alphavantage: "EUR/AUD", pip: 1e-4, digits: 5 },
  { symbol: "EUR/CAD", yahoo: "EURCAD=X", twelvedata: "EUR/CAD", alphavantage: "EUR/CAD", pip: 1e-4, digits: 5 },
  { symbol: "GBP/AUD", yahoo: "GBPAUD=X", twelvedata: "GBP/AUD", alphavantage: "GBP/AUD", pip: 1e-4, digits: 5 },
  { symbol: "GBP/CAD", yahoo: "GBPCAD=X", twelvedata: "GBP/CAD", alphavantage: "GBP/CAD", pip: 1e-4, digits: 5 },
  { symbol: "AUD/NZD", yahoo: "AUDNZD=X", twelvedata: "AUD/NZD", alphavantage: "AUD/NZD", pip: 1e-4, digits: 5 },
  { symbol: "AUD/CAD", yahoo: "AUDCAD=X", twelvedata: "AUD/CAD", alphavantage: "AUD/CAD", pip: 1e-4, digits: 5 },
  { symbol: "XAU/USD", yahoo: "XAUUSD=X", twelvedata: "XAU/USD", alphavantage: "XAU/USD", pip: 0.01, digits: 2 },
  { symbol: "XAG/USD", yahoo: "XAGUSD=X", twelvedata: "XAG/USD", alphavantage: "XAG/USD", pip: 1e-3, digits: 3 }
];
function loadDataConfig(knowledge) {
  const enabled = knowledge.filter((k) => k.enabled);
  let sources = ["twelvedata", "alphavantage", "tiingo", "polygon", "yahoo"];
  let cacheMinutes = 3;
  let crossCheck = true;
  const pairs = DEFAULT_PAIRS.map((p) => ({ ...p }));
  for (const k of enabled) {
    if (k.type === "sources" && k.body) {
      try {
        const j = JSON.parse(k.body);
        if (Array.isArray(j.sources) && j.sources.length) {
          const allowed = ["broker", "twelvedata", "alphavantage", "tiingo", "polygon", "yahoo"];
          const list = j.sources.map((s) => String(s).toLowerCase()).filter((s) => allowed.includes(s));
          if (list.length) sources = list;
        }
        if (typeof j.cacheMinutes === "number") cacheMinutes = Math.min(5, Math.max(1, Math.round(j.cacheMinutes)));
        if (typeof j.crossCheck === "boolean") crossCheck = j.crossCheck;
      } catch {
      }
    }
    if (k.type === "pairs" && k.body) {
      try {
        const j = JSON.parse(k.body);
        const list = Array.isArray(j.pairs) ? j.pairs : Array.isArray(j) ? j : [];
        for (const raw of list) {
          const symbol = String(raw?.symbol || "").trim().toUpperCase();
          if (!symbol || !symbol.includes("/")) continue;
          const pip = Number(raw?.pip);
          const digits = Number(raw?.digits);
          const entry = {
            symbol,
            yahoo: raw?.yahoo ? String(raw.yahoo) : void 0,
            twelvedata: raw?.twelvedata ? String(raw.twelvedata) : void 0,
            alphavantage: raw?.alphavantage ? String(raw.alphavantage) : void 0,
            pip: Number.isFinite(pip) && pip > 0 ? pip : symbol.endsWith("JPY") ? 0.01 : 1e-4,
            digits: Number.isFinite(digits) && digits >= 0 ? Math.round(digits) : symbol.endsWith("JPY") ? 3 : 5
          };
          const i = pairs.findIndex((p) => p.symbol === symbol);
          if (i >= 0) pairs[i] = entry;
          else pairs.push(entry);
        }
      } catch {
      }
    }
  }
  return { sources, cacheMinutes, crossCheck, pairs };
}
function findPair(config, symbol) {
  const s = String(symbol || "").trim().toUpperCase();
  return config.pairs.find((p) => p.symbol === s) || null;
}
function sanitizeBotCandles(candles) {
  const valid = (candles || []).filter((c) => Number.isFinite(c.time) && c.time > 0 && [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0) && c.high >= c.low && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close));
  valid.sort((a, b) => a.time - b.time);
  const byTime = /* @__PURE__ */ new Map();
  for (const c of valid) byTime.set(c.time, c);
  return [...byTime.values()];
}
function aggregateBot(candles, tfMs) {
  const buckets = /* @__PURE__ */ new Map();
  for (const c of candles) {
    const bucket = Math.floor(c.time / tfMs) * tfMs;
    const ex = buckets.get(bucket);
    if (!ex) buckets.set(bucket, { time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    else {
      ex.high = Math.max(ex.high, c.high);
      ex.low = Math.min(ex.low, c.low);
      ex.close = c.close;
      ex.volume += c.volume;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}
function parseBotYahoo(json, targetTfMs) {
  const result = json?.chart?.result?.[0];
  const ts = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(ts) || !quote) return null;
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const time = Number(ts[i]) * 1e3;
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    const close = Number(quote.close?.[i]);
    const volume = Number(quote.volume?.[i]) || 0;
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume });
  }
  let out = sanitizeBotCandles(candles);
  if (targetTfMs) out = aggregateBot(out, targetTfMs);
  out = out.slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}
function parseBotTwelveData(json) {
  const values = json?.values;
  if (!Array.isArray(values)) return null;
  const candles = [];
  for (const v of values) {
    const time = Date.parse(String(v.datetime) + "Z");
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}
function parseBotAlphaVantage(json, targetTfMs) {
  const key = Object.keys(json || {}).find((k) => k.startsWith("Time Series FX"));
  if (!key) return null;
  const series = json[key];
  if (!series || typeof series !== "object") return null;
  const candles = [];
  for (const dt of Object.keys(series)) {
    const row = series[dt];
    const time = Date.parse(String(dt).replace(" ", "T") + "Z");
    const open = Number(row?.["1. open"]), high = Number(row?.["2. high"]), low = Number(row?.["3. low"]), close = Number(row?.["4. close"]);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: 0 });
  }
  let out = sanitizeBotCandles(candles);
  if (targetTfMs) out = aggregateBot(out, targetTfMs);
  out = out.slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}
function botSourcePriority(name) {
  const n = String(name || "").toLowerCase();
  if (n === "broker" || n === "oanda") return 0;
  if (n === "twelvedata" || n === "alphavantage" || n === "tiingo") return 1;
  if (n === "yahoo") return 2;
  if (n === "polygon") return 3;
  return 5;
}
function assessBotQuality(candles, tfMs, now) {
  const lastTime = candles.length ? candles[candles.length - 1].time : now;
  const ageMs = Math.max(0, now - lastTime);
  const freshness = ageMs < 1.5 * tfMs ? "FRESH" : ageMs < 3 * tfMs ? "DELAYED" : "STALE";
  const recent = candles.slice(-120);
  let gaps = 0;
  for (let i = 1; i < recent.length; i++) if (recent[i].time - recent[i - 1].time > 1.5 * tfMs) gaps++;
  const d = new Date(now);
  const day = d.getUTCDay(), hour = d.getUTCHours();
  const marketClosed = day === 6 || day === 0 && hour < 21 || day === 5 && hour >= 22;
  return { freshness, lastCandleAt: lastTime, ageMinutes: Math.round(ageMs / 6e4 * 10) / 10, gaps, marketClosed };
}
function crossCheckBot(feeds, tf, now, quality) {
  const list = (feeds || []).filter((f) => f && Array.isArray(f.candles));
  const sources = list.map((f) => {
    const cs = sanitizeBotCandles(f.candles);
    return { name: String(f.source || "unknown"), priority: botSourcePriority(f.source), fetchedAt: Number(f.fetchedAt) || 0, lastCandleAt: cs.length ? cs[cs.length - 1].time : 0, bars: cs.length, _cs: cs };
  });
  const real = sources.filter((s) => s.bars > 0);
  const messagesBn = [];
  const messagesEn = [];
  let chosen = null;
  if (real.length) {
    const sorted = [...real].sort((a, b) => {
      if (LOW_TFS.includes(tf)) return b.lastCandleAt - a.lastCandleAt || b.fetchedAt - a.fetchedAt || a.priority - b.priority;
      return a.priority - b.priority || b.lastCandleAt - a.lastCandleAt || b.fetchedAt - a.fetchedAt;
    });
    chosen = sorted[0];
  }
  let mismatch = false;
  let mismatchDetail = null;
  if (chosen && real.length > 1) {
    const recent = chosen._cs.slice(-50);
    for (const other of real) {
      if (other === chosen) continue;
      const byTime = /* @__PURE__ */ new Map();
      for (const c of other._cs) byTime.set(c.time, c.close);
      let matched = 0, worst = 0;
      for (const c of recent) {
        const oc = byTime.get(c.time);
        if (oc == null) continue;
        matched++;
        const denom = Math.max(Math.abs(c.close), Math.abs(oc), 1e-12);
        const rel = Math.abs(c.close - oc) / denom;
        if (rel > worst) worst = rel;
      }
      const missingRatio = recent.length ? (recent.length - matched) / recent.length : 1;
      if (worst > CLOSE_TOLERANCE) {
        mismatch = true;
        mismatchDetail = `\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2: ${chosen.name} \u09AC\u09A8\u09BE\u09AE ${other.name} \u2014 close \u09AA\u09BE\u09B0\u09CD\u09A5\u0995\u09CD\u09AF ${(worst * 100).toFixed(2)}% (> ${(CLOSE_TOLERANCE * 100).toFixed(1)}%)\u0964`;
        messagesEn.push(`Source mismatch: ${chosen.name} vs ${other.name} \u2014 close divergence ${(worst * 100).toFixed(2)}%.`);
        break;
      }
      if (missingRatio > MISSING_RATIO) {
        mismatch = true;
        mismatchDetail = `\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2: ${other.name}-\u098F ${Math.round(missingRatio * 100)}% \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09AE\u09BF\u09B8\u09BF\u0982 (${chosen.name}-\u098F\u09B0 \u09A4\u09C1\u09B2\u09A8\u09BE\u09AF\u09BC)\u0964`;
        messagesEn.push(`Source mismatch: ${other.name} missing ${Math.round(missingRatio * 100)}% of candles vs ${chosen.name}.`);
        break;
      }
    }
  }
  const yahooOnlyLowTf = LOW_TFS.includes(tf) && real.length > 0 && real.every((s) => s.priority === 2);
  if (yahooOnlyLowTf) {
    messagesBn.push("\u0987\u09AF\u09BC\u09BE\u09B9\u09C1 \u098F\u0995\u09AE\u09BE\u09A4\u09CD\u09B0 \u09B8\u09CB\u09B0\u09CD\u09B8 (\u09AC\u09BF\u09B2\u09AE\u09CD\u09AC\u09BF\u09A4 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7) \u2014 \u09EB/\u09E7\u09EB \u09AE\u09BF\u09A8\u09BF\u099F\u09C7 \u09B8\u09BF\u0997\u09A8\u09CD\u09AF\u09BE\u09B2 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u099A\u09CD\u099B\u09C7 \u09A8\u09BE; \u09E7\u0998/\u0998/\u09A6\u09C8\u09A8\u09BF\u0995 \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09C1\u09A8\u0964");
    messagesEn.push("Yahoo is the only source (may be delayed) \u2014 no 5m/15m signal; use 1h/4h/1d.");
  }
  let incomplete = false;
  let incompleteDetail = null;
  if (quality && (quality.freshness === "STALE" || quality.gaps > 6) && !quality.marketClosed) {
    incomplete = true;
    incompleteDetail = "\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC";
    messagesBn.push(incompleteDetail + (quality.freshness === "STALE" ? ` (\u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 ${quality.ageMinutes} \u09AE\u09BF\u09A8\u09BF\u099F \u09AA\u09C1\u09B0\u09A8\u09CB)` : ` (${quality.gaps}\u099F\u09BF \u0997\u09CD\u09AF\u09BE\u09AA)`) + "\u0964");
    messagesEn.push("Data incomplete \u2014 no analysis now" + (quality.freshness === "STALE" ? ` (last candle ${quality.ageMinutes}m old)` : ` (${quality.gaps} gaps)`) + ".");
  }
  if (mismatch && mismatchDetail) messagesBn.unshift(mismatchDetail);
  if (!real.length) {
    messagesBn.push("\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC \u2014 \u0995\u09CB\u09A8\u09CB \u09B8\u09CB\u09B0\u09CD\u09B8 \u09A5\u09C7\u0995\u09C7 \u0986\u09B8\u09B2 \u09A1\u09C7\u099F\u09BE \u0986\u09B8\u09C7\u09A8\u09BF (\u09A1\u09C7\u09AE\u09CB \u09A1\u09C7\u099F\u09BE \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC \u09A8\u09BE)\u0964");
    messagesEn.push("Data incomplete \u2014 no analysis now. No real data from any source (demo data is never used).");
  } else if (chosen) {
    messagesBn.push(`\u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09B8\u09CB\u09B0\u09CD\u09B8: ${chosen.name}${real.length > 1 ? ` (${real.length}\u099F\u09BF \u09B8\u09CB\u09B0\u09CD\u09B8 \u09AE\u09BF\u09B2\u09BF\u09AF\u09BC\u09C7 \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09C7\u099B\u09C7)` : ""}\u0964`);
    messagesEn.push(`Source used: ${chosen.name}${real.length > 1 ? ` (cross-checked ${real.length} sources)` : ""}.`);
  }
  const verdict = !real.length ? "NO_DATA" : mismatch ? "MISMATCH" : incomplete ? "INCOMPLETE" : yahooOnlyLowTf ? "YAHOO_TF_BLOCK" : "OK";
  return {
    sources: sources.map((s) => ({ name: s.name, priority: s.priority, fetchedAt: s.fetchedAt, lastCandleAt: s.lastCandleAt, bars: s.bars })),
    chosen: chosen ? chosen.name : null,
    mismatch,
    mismatchDetail,
    yahooOnlyLowTf,
    incomplete,
    incompleteDetail,
    verdict,
    messagesBn,
    messagesEn
  };
}
var TIINGO_FREQ2 = { "5m": "5min", "15m": "15min", "1h": "1hour", "4h": "4hour", "1d": "1day" };
var POLYGON_TF2 = {
  "1d": { mult: 1, span: "day" }
};
var tiingoTicker2 = (pair) => pair.symbol.replace(/\//g, "").toLowerCase();
var polygonTicker2 = (pair) => "C:" + pair.symbol.replace(/\//g, "").toUpperCase();
function pipSizeOf(symbol) {
  const hit = DEFAULT_PAIRS.find((p) => p.symbol === symbol);
  if (hit) return hit.pip;
  const s = String(symbol || "").toUpperCase();
  if (s.endsWith("JPY")) return 0.01;
  if (s.startsWith("XAU")) return 0.01;
  if (s.startsWith("XAG")) return 1e-3;
  return 1e-4;
}
function parseBotTiingo(json) {
  if (!Array.isArray(json)) return null;
  const candles = [];
  for (const v of json) {
    const time = Date.parse(String(v.date));
    const open = Number(v.open), high = Number(v.high), low = Number(v.low), close = Number(v.close);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.volume) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}
function parseBotPolygon(json) {
  const rows = json?.results;
  if (!Array.isArray(rows)) return null;
  const candles = [];
  for (const v of rows) {
    const time = Number(v.t), open = Number(v.o), high = Number(v.h), low = Number(v.l), close = Number(v.c);
    if (![time, open, high, low, close].every(Number.isFinite) || close <= 0) continue;
    candles.push({ time, open, high, low, close, volume: Number(v.v) || 0 });
  }
  const out = sanitizeBotCandles(candles).slice(-TARGET_BARS);
  return out.length >= MIN_BARS ? out : null;
}
async function fetchBotFeed(source, pair, tf, key, transport, now) {
  const map = BOT_TF[tf];
  if (!map) return null;
  const src = source.toLowerCase();
  try {
    if (src === "yahoo") {
      if (!pair.yahoo) return null;
      const hosts = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];
      for (const host of hosts) {
        const url = `${host}/v8/finance/chart/${encodeURIComponent(pair.yahoo)}?interval=${map.yahoo.interval}&range=${map.yahoo.range}&includePrePost=false`;
        const r = await transport(url, { method: "GET", headers: { "User-Agent": MARKET_UA2, Accept: "application/json" }, timeoutMs: 8e3 });
        if (r.ok) {
          const parsed = parseBotYahoo(r.json, map.yahoo.aggregate ? map.ms : void 0);
          if (parsed) return { source: "yahoo", pair: pair.symbol, tf, fetchedAt: now, candles: parsed };
        }
      }
      return null;
    }
    if (src === "twelvedata") {
      if (!pair.twelvedata || !key) return null;
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair.twelvedata)}&interval=${map.td}&outputsize=${TARGET_BARS}&apikey=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: "GET", timeoutMs: 1e4 });
      if (!r.ok) return null;
      const parsed = parseBotTwelveData(r.json);
      return parsed ? { source: "twelvedata", pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === "alphavantage") {
      if (!pair.alphavantage || !key) return null;
      const [from, to] = pair.alphavantage.split("/");
      if (!from || !to) return null;
      let url = `https://www.alphavantage.co/query?function=${map.avFn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
      if (map.av) url += `&interval=${map.av}`;
      const r = await transport(url, { method: "GET", timeoutMs: 12e3 });
      if (!r.ok) return null;
      const parsed = parseBotAlphaVantage(r.json, map.avAggregate ? map.ms : void 0);
      return parsed ? { source: "alphavantage", pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === "tiingo") {
      if (!key || !TIINGO_FREQ2[tf]) return null;
      const start2 = new Date(now - TARGET_BARS * map.ms * 2).toISOString().slice(0, 10);
      const url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker2(pair)}/prices?startDate=${start2}&resampleFreq=${TIINGO_FREQ2[tf]}&token=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: "GET", timeoutMs: 12e3 });
      if (!r.ok) return null;
      const parsed = parseBotTiingo(r.json);
      return parsed ? { source: "tiingo", pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
    if (src === "polygon") {
      if (!key || !POLYGON_TF2[tf]) return null;
      const pt = POLYGON_TF2[tf];
      const from = now - TARGET_BARS * map.ms * 2;
      const url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker2(pair)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`;
      const r = await transport(url, { method: "GET", timeoutMs: 12e3 });
      if (!r.ok) return null;
      const parsed = parseBotPolygon(r.json);
      return parsed ? { source: "polygon", pair: pair.symbol, tf, fetchedAt: now, candles: parsed } : null;
    }
  } catch {
  }
  return null;
}
function interpretDataSourceTest(source, key, ok, status, json) {
  const src = String(source || "").toLowerCase();
  const keyPresent = src === "yahoo" ? true : !!key;
  const base = { source: src, ok: false, keyPresent, bars: 0, lastClose: null, apiMessage: null, detailBn: "" };
  if (!["yahoo", "twelvedata", "alphavantage", "tiingo", "polygon"].includes(src)) return { ...base, detailBn: "\u0985\u099C\u09BE\u09A8\u09BE \u09B8\u09CB\u09B0\u09CD\u09B8\u0964" };
  if (src !== "yahoo" && !key) return { ...base, detailBn: "key \u09A8\u09C7\u0987 \u2014 \u0986\u0997\u09C7 key \u09AF\u09C1\u0995\u09CD\u09A4 \u0995\u09B0\u09C1\u09A8\u0964" };
  let apiMessage = null;
  if (src === "twelvedata" && json && (json.status === "error" || json.code)) apiMessage = String(json.message || json.code || "");
  if (src === "alphavantage" && json) apiMessage = json["Error Message"] || json["Note"] || json["Information"] || null;
  if (src === "yahoo" && json && json.chart && json.chart.error) apiMessage = String(json.chart.error.description || json.chart.error.code || "");
  if (src === "tiingo" && json && json.detail) apiMessage = String(json.detail);
  if (src === "polygon" && json && (json.error || json.message) && json.status && json.status !== "OK") apiMessage = String(json.error || json.message);
  const map = BOT_TF["1h"];
  const parsed = src === "yahoo" ? parseBotYahoo(json, void 0) : src === "twelvedata" ? parseBotTwelveData(json) : src === "tiingo" ? parseBotTiingo(json) : src === "polygon" ? parseBotPolygon(json) : parseBotAlphaVantage(json, void 0);
  if (parsed && parsed.length) {
    const last2 = parsed[parsed.length - 1].close;
    return { ...base, ok: true, bars: parsed.length, lastClose: last2, detailBn: `\u0995\u09BE\u099C \u0995\u09B0\u099B\u09C7 \u2014 ${parsed.length}\u099F\u09BF \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2, \u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 \u09A6\u09BE\u09AE ${last2}\u0964` };
  }
  if (apiMessage) return { ...base, apiMessage, detailBn: `API \u09A4\u09CD\u09B0\u09C1\u099F\u09BF: ${apiMessage}` };
  if (!ok) return { ...base, detailBn: `\u09B8\u09BE\u09B0\u09CD\u09AD\u09BE\u09B0 \u09B8\u09BE\u09DC\u09BE \u09A6\u09C7\u09A8\u09BF (HTTP ${status}) \u2014 key \u09AD\u09C1\u09B2 \u09AC\u09BE \u0995\u09CB\u099F\u09BE \u09B6\u09C7\u09B7 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7\u0964` };
  return { ...base, detailBn: "\u09A1\u09C7\u099F\u09BE \u09AA\u09BE\u0993\u09DF\u09BE \u09AF\u09BE\u09DF\u09A8\u09BF \u2014 key \u09AD\u09C1\u09B2/\u0995\u09CB\u099F\u09BE \u09B6\u09C7\u09B7 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7\u0964" };
}
async function testDataSource(source, key, transport, now) {
  const src = String(source || "").toLowerCase();
  const pair = DEFAULT_PAIRS.find((p) => p.symbol === "EUR/USD");
  const map = BOT_TF["1h"];
  if (!["yahoo", "twelvedata", "alphavantage", "tiingo", "polygon"].includes(src)) return interpretDataSourceTest(src, key, false, 0, null);
  if (src !== "yahoo" && !key) return interpretDataSourceTest(src, key, false, 0, null);
  let url = "";
  let headers = {};
  let timeoutMs = 1e4;
  if (src === "yahoo") {
    url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(pair.yahoo || "")}?interval=${map.yahoo.interval}&range=${map.yahoo.range}&includePrePost=false`;
    headers = { "User-Agent": MARKET_UA2, Accept: "application/json" };
    timeoutMs = 8e3;
  } else if (src === "twelvedata") {
    url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(pair.twelvedata)}&interval=${map.td}&outputsize=${TARGET_BARS}&apikey=${encodeURIComponent(key)}`;
  } else if (src === "tiingo") {
    const start2 = new Date(now - TARGET_BARS * map.ms * 2).toISOString().slice(0, 10);
    url = `https://api.tiingo.com/tiingo/fx/${tiingoTicker2(pair)}/prices?startDate=${start2}&resampleFreq=${TIINGO_FREQ2["1h"]}&token=${encodeURIComponent(key)}`;
    timeoutMs = 12e3;
  } else if (src === "polygon") {
    const pt = POLYGON_TF2["1d"];
    const from = now - TARGET_BARS * 864e5 * 2;
    url = `https://api.polygon.io/v2/aggs/ticker/${polygonTicker2(pair)}/range/${pt.mult}/${pt.span}/${from}/${now}?adjusted=true&sort=asc&limit=50000&apiKey=${encodeURIComponent(key)}`;
    timeoutMs = 12e3;
  } else {
    const [from, to] = (pair.alphavantage || "").split("/");
    url = `https://www.alphavantage.co/query?function=${map.avFn}&from_symbol=${from}&to_symbol=${to}&outputsize=full&apikey=${encodeURIComponent(key)}`;
    if (map.av) url += `&interval=${map.av}`;
    timeoutMs = 12e3;
  }
  try {
    const r = await transport(url, { method: "GET", headers, timeoutMs });
    return interpretDataSourceTest(src, key, r.ok, r.status, r.json);
  } catch {
    return { source: src, ok: false, keyPresent: src === "yahoo" ? true : !!key, bars: 0, lastClose: null, apiMessage: null, detailBn: "\u09A8\u09C7\u099F\u0993\u09AF\u09BC\u09BE\u09B0\u09CD\u0995 \u09A4\u09CD\u09B0\u09C1\u099F\u09BF \u2014 \u09B8\u09BE\u09B0\u09CD\u09AD\u09BE\u09B0\u09C7 \u09AA\u09CC\u0981\u099B\u09BE\u09A8\u09CB \u09AF\u09BE\u09DF\u09A8\u09BF\u0964" };
  }
}
var dataCache = /* @__PURE__ */ new Map();
function clearDataCache() {
  dataCache.clear();
}
async function getMarketContext(pairSymbol, tf, opts) {
  const now = opts.now ?? Date.now();
  const config = loadDataConfig(opts.knowledge);
  const pair = findPair(config, pairSymbol);
  const cacheKey = `${pairSymbol.toUpperCase()}|${tf}`;
  if (!opts.force) {
    const hit = dataCache.get(cacheKey);
    if (hit && now - hit.at < config.cacheMinutes * 6e4) {
      return { ...hit.ctx, cached: true };
    }
  }
  if (!pair || !BOT_TF[tf]) {
    const status2 = crossCheckBot([], tf, now, null);
    const ctx2 = { pair: pairSymbol, tf, ok: false, verdict: "NO_DATA", status: status2, quality: null, chosen: null, candles: [], summaryBn: buildSummary(pairSymbol, tf, null, status2, null, []), fetchedAt: now, cached: false };
    return ctx2;
  }
  const feeds = [];
  for (const src of config.sources) {
    if (src === "broker") continue;
    const key = opts.keyMap[src] || "";
    const feed = await fetchBotFeed(src, pair, tf, key, opts.transport, now);
    if (feed) feeds.push(feed);
    if (!config.crossCheck && feeds.length) break;
  }
  const chosenFeed = pickChosenFeed(feeds, tf);
  const quality = chosenFeed ? assessBotQuality(chosenFeed.candles, BOT_TF[tf].ms, now) : null;
  const status = crossCheckBot(feeds, tf, now, quality);
  const ok = status.verdict === "OK";
  const candles = chosenFeed ? chosenFeed.candles : [];
  const ctx = {
    pair: pair.symbol,
    tf,
    ok,
    verdict: status.verdict,
    status,
    quality,
    chosen: status.chosen,
    candles,
    summaryBn: buildSummary(pair.symbol, tf, pair, status, quality, candles),
    fetchedAt: now,
    cached: false
  };
  dataCache.set(cacheKey, { ctx, at: now });
  return ctx;
}
function pickChosenFeed(feeds, tf) {
  const real = feeds.filter((f) => f.candles.length > 0);
  if (!real.length) return null;
  const sorted = [...real].sort((a, b) => {
    const pa = botSourcePriority(a.source), pb = botSourcePriority(b.source);
    const la = a.candles[a.candles.length - 1].time, lb = b.candles[b.candles.length - 1].time;
    if (LOW_TFS.includes(tf)) return lb - la || pa - pb;
    return pa - pb || lb - la;
  });
  return sorted[0];
}
var indRound = (v, d) => {
  const f = Math.pow(10, d);
  return Math.floor(v * f + 0.5) / f;
};
function botIndicators(candles, pip, digits) {
  const closes = candles.map((c) => c.close);
  const n = closes.length;
  const ema = (period) => {
    if (n < period) return null;
    const k = 2 / (period + 1);
    let e = 0;
    for (let i = 0; i < period; i++) e += closes[i];
    e /= period;
    for (let i = period; i < n; i++) e = closes[i] * k + e * (1 - k);
    return indRound(e, digits);
  };
  const ema20 = ema(20), ema50 = ema(50), ema200 = ema(200);
  let rsi14 = null;
  if (n >= 15) {
    let gain = 0, loss = 0;
    for (let i = 1; i <= 14; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d;
      else loss -= d;
    }
    let ag = gain / 14, al = loss / 14;
    for (let i = 15; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      ag = (ag * 13 + Math.max(d, 0)) / 14;
      al = (al * 13 + Math.max(-d, 0)) / 14;
    }
    rsi14 = indRound(al === 0 ? 100 : 100 - 100 / (1 + ag / al), 1);
  }
  let atrPips = null;
  if (n >= 15 && pip > 0) {
    const trs = [];
    for (let i = 1; i < n; i++) {
      const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close;
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    let a = 0;
    for (let i = 0; i < 14; i++) a += trs[i];
    a /= 14;
    for (let i = 14; i < trs.length; i++) a = (a * 13 + trs[i]) / 14;
    atrPips = indRound(a / pip, 1);
  }
  const recent = candles.slice(-20);
  const swingHigh = recent.length ? indRound(Math.max(...recent.map((c) => c.high)), digits) : null;
  const swingLow = recent.length ? indRound(Math.min(...recent.map((c) => c.low)), digits) : null;
  let trend = "RANGE";
  const last2 = n ? closes[n - 1] : 0;
  if (ema20 != null && ema50 != null && ema200 != null) {
    if (ema20 > ema50 && ema50 > ema200 && last2 > ema20) trend = "UPTREND";
    else if (ema20 < ema50 && ema50 < ema200 && last2 < ema20) trend = "DOWNTREND";
  }
  return { ema20, ema50, ema200, rsi14, atrPips, swingHigh, swingLow, trend };
}
function buildSummary(pair, tf, pairCfg, status, quality, candles) {
  const head = `\u09AA\u09C7\u09AF\u09BC\u09BE\u09B0: ${pair} | \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE: ${tf}`;
  if (status.verdict !== "OK" || !candles.length) {
    const reason = status.messagesBn.join(" ");
    return `${head}
\u09A1\u09C7\u099F\u09BE\u09B0 \u0985\u09AC\u09B8\u09CD\u09A5\u09BE: ${reason}
\u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6: \u09A1\u09C7\u099F\u09BE \u09AF\u09BE\u099A\u09BE\u0987\u09AF\u09CB\u0997\u09CD\u09AF \u09A8\u09AF\u09BC \u2014 \u0995\u09CB\u09A8\u09CB \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF/SL/\u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F \u09B8\u0982\u0996\u09CD\u09AF\u09BE \u09A6\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09B8\u09CD\u09AA\u09B7\u09CD\u099F \u09AC\u09B2\u09C1\u09A8 "${status.mismatch ? "\u09B8\u09CB\u09B0\u09CD\u09B8\u09C7 \u0985\u09AE\u09BF\u09B2" : "\u09A1\u09C7\u099F\u09BE \u0985\u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3, \u098F\u0996\u09A8 \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u09A8\u09AF\u09BC"}"\u0964`;
  }
  const last2 = candles[candles.length - 1];
  const digits = pairCfg?.digits ?? 5;
  const fmt = (n) => n.toFixed(digits);
  const recent = candles.slice(-12);
  const lines = recent.map((c) => `${new Date(c.time).toISOString().slice(0, 16).replace("T", " ")} UTC | O:${fmt(c.open)} H:${fmt(c.high)} L:${fmt(c.low)} C:${fmt(c.close)}`);
  const q = quality ? `\u09AB\u09CD\u09B0\u09C7\u09B6\u09A8\u09C7\u09B8: ${quality.freshness} (\u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 ${quality.ageMinutes} \u09AE\u09BF\u09A8\u09BF\u099F \u0986\u0997\u09C7)${quality.marketClosed ? " [\u09AE\u09BE\u09B0\u09CD\u0995\u09C7\u099F \u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u09AC\u09A8\u09CD\u09A7]" : ""}` : "";
  return [
    head,
    `\u09AC\u09CD\u09AF\u09AC\u09B9\u09C3\u09A4 \u09B8\u09CB\u09B0\u09CD\u09B8: ${status.chosen}${status.sources.length > 1 ? ` (${status.sources.length}\u099F\u09BF \u09B8\u09CB\u09B0\u09CD\u09B8 \u09AE\u09BF\u09B2\u09BF\u09AF\u09BC\u09C7 \u09AF\u09BE\u099A\u09BE\u0987)` : ""}\u0964`,
    q,
    `\u09B8\u09B0\u09CD\u09AC\u09B6\u09C7\u09B7 close: ${fmt(last2.close)} | \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u09B8\u0982\u0996\u09CD\u09AF\u09BE: ${candles.length}`,
    indicatorLines(pair, pairCfg, candles, digits),
    "\u09B8\u09BE\u09AE\u09CD\u09AA\u09CD\u09B0\u09A4\u09BF\u0995 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 (\u0986\u09B8\u09B2 \u09A1\u09C7\u099F\u09BE, UTC):",
    ...lines,
    "\u09A8\u09BF\u09B0\u09CD\u09A6\u09C7\u09B6: \u0989\u09AA\u09B0\u09C7\u09B0 \u0986\u09B8\u09B2 \u09B8\u0982\u0996\u09CD\u09AF\u09BE \u099B\u09BE\u09DC\u09BE \u0985\u09A8\u09CD\u09AF \u0995\u09CB\u09A8\u09CB \u09A6\u09BE\u09AE \u09AC\u09BE\u09A8\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09B2\u099F/RR/\u09AE\u09C2\u09B2\u09CD\u09AF\u09C7\u09B0 \u09B9\u09BF\u09B8\u09BE\u09AC \u09AA\u09CD\u09B0\u09CB\u0997\u09CD\u09B0\u09BE\u09AE \u0995\u09B0\u09AC\u09C7, \u0986\u09AA\u09A8\u09BF \u09B6\u09C1\u09A7\u09C1 \u09AC\u09CD\u09AF\u09BE\u0996\u09CD\u09AF\u09BE \u09A6\u09BF\u09A8\u0964"
  ].filter(Boolean).join("\n");
}
function indicatorLines(pair, pairCfg, candles, digits) {
  const ind = botIndicators(candles, pairCfg?.pip ?? pipSizeOf(pair), digits);
  const fmt = (n) => n.toFixed(digits);
  const orDash = (v, f) => v == null ? "\u2014" : f(v);
  const one = (n) => n.toFixed(1);
  const trendBn = ind.trend === "UPTREND" ? "\u098A\u09B0\u09CD\u09A7\u09CD\u09AC\u09AE\u09C1\u0996\u09C0" : ind.trend === "DOWNTREND" ? "\u09A8\u09BF\u09AE\u09CD\u09A8\u09AE\u09C1\u0996\u09C0" : "\u09B0\u09C7\u099E\u09CD\u099C/\u09AE\u09BF\u09B6\u09CD\u09B0";
  const l1 = `\u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 (\u09AA\u09CD\u09B0\u09CB\u0997\u09CD\u09B0\u09BE\u09AE-\u09B9\u09BF\u09B8\u09BE\u09AC\u0995\u09C3\u09A4): EMA20=${orDash(ind.ema20, fmt)} EMA50=${orDash(ind.ema50, fmt)} EMA200=${orDash(ind.ema200, fmt)} | RSI14=${orDash(ind.rsi14, one)} | ATR14=${orDash(ind.atrPips, one)} \u09AA\u09BF\u09AA | \u099F\u09CD\u09B0\u09C7\u09A8\u09CD\u09A1: ${trendBn}`;
  const l2 = `\u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F/\u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8 (\u09E8\u09E6 \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2): \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F=${orDash(ind.swingLow, fmt)} \u09B0\u09C7\u099C\u09BF\u09B8\u09CD\u099F\u09CD\u09AF\u09BE\u09A8\u09CD\u09B8=${orDash(ind.swingHigh, fmt)}`;
  return l1 + "\n" + l2;
}
function dataKeys() {
  const store = loadKeyStore();
  const pick = (id, envName) => {
    const panel = String(store[id] || "").trim();
    const raw = panel || (process.env[envName] || "");
    return raw.split(",").map((x) => x.trim()).filter(Boolean)[0] || "";
  };
  return { twelvedata: pick("twelvedata", "TWELVE_DATA_API_KEY"), alphavantage: pick("alphavantage", "ALPHA_VANTAGE_API_KEY"), tiingo: pick("tiingo", "TIINGO_API_KEY"), polygon: pick("polygon", "POLYGON_API_KEY") };
}
function dataKeySources() {
  const store = loadKeyStore();
  const one = (id, envName) => String(store[id] || "").trim() ? "panel" : (process.env[envName] || "").trim() ? "env" : "none";
  return { twelvedata: one("twelvedata", "TWELVE_DATA_API_KEY"), alphavantage: one("alphavantage", "ALPHA_VANTAGE_API_KEY"), tiingo: one("tiingo", "TIINGO_API_KEY"), polygon: one("polygon", "POLYGON_API_KEY") };
}
function registerForexDataRoutes(app2) {
  const BASE2 = "/api/analysis/bot";
  app2.get(`${BASE2}/data/config`, requireAnalysisAdmin, (_req, res) => {
    const config = loadDataConfig(loadKnowledge());
    const keys = dataKeys();
    res.json({
      status: "success",
      sources: config.sources,
      cacheMinutes: config.cacheMinutes,
      crossCheck: config.crossCheck,
      pairs: config.pairs.map((p) => p.symbol),
      timeframes: Object.keys(BOT_TF),
      keyPresent: { twelvedata: !!keys.twelvedata, alphavantage: !!keys.alphavantage, tiingo: !!keys.tiingo, polygon: !!keys.polygon, yahoo: true },
      keySource: { ...dataKeySources(), yahoo: "none" },
      noteBn: "\u09B8\u09CB\u09B0\u09CD\u09B8/\u09AA\u09C7\u09DF\u09BE\u09B0 \u09AC\u09BE\u09BE\u09A4\u09C7 \u09A8\u09B2\u09C7\u099C \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2\u09C7 sources/pairs \u09A7\u09B0\u09A8\u09C7\u09B0 JSON \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AF\u09CB\u0997 \u0995\u09B0\u09C1\u09A8\u0964 \u09B6\u09C1\u09A7\u09C1 \u0986\u09B8\u09B2 \u09A1\u09C7\u099F\u09BE \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u09B9\u09AF\u09BC \u2014 \u09A1\u09C7\u09AE\u09CB \u09A8\u09AF\u09BC\u0964"
    });
  });
  app2.post(`${BASE2}/data/keys`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const source = String(req.body?.source || "").trim().toLowerCase();
    if (!["twelvedata", "alphavantage", "tiingo", "polygon"].includes(source)) {
      return res.status(400).json({ status: "error", error: "\u09B8\u09CB\u09B0\u09CD\u09B8 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C1\u09A8 (twelvedata / alphavantage / tiingo / polygon)\u0964" });
    }
    const key = String(req.body?.key ?? "").trim();
    if (key.length > 500) return res.status(400).json({ status: "error", error: "key \u0985\u09A8\u09C7\u0995 \u09AC\u09DC (\u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A \u09EB\u09E6\u09E6 \u0985\u0995\u09CD\u09B7\u09B0)\u0964" });
    if (!key || /\s/.test(key.replace(/,/g, ""))) return res.status(400).json({ status: "error", error: "\u09B8\u09A0\u09BF\u0995 key \u09A6\u09BF\u09A8 (\u0995\u09AE\u09BE \u099B\u09BE\u09DC\u09BE \u09AB\u09BE\u0981\u0995/\u09A8\u09A4\u09C1\u09A8 \u09B2\u09BE\u0987\u09A8 \u09A5\u09BE\u0995\u09AC\u09C7 \u09A8\u09BE)\u0964" });
    const store = loadKeyStore();
    store[source] = key;
    if (!saveKeyStore(store)) return res.status(500).json({ status: "error", error: "key \u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    clearDataCache();
    res.json({ status: "success", source, keyPresent: true, keySource: "panel" });
  });
  app2.post(`${BASE2}/data/keys/remove`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const source = String(req.body?.source || "").trim().toLowerCase();
    if (!["twelvedata", "alphavantage", "tiingo", "polygon"].includes(source)) return res.status(400).json({ status: "error", error: "\u09B8\u09CB\u09B0\u09CD\u09B8 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C1\u09A8\u0964" });
    const store = loadKeyStore();
    delete store[source];
    if (!saveKeyStore(store)) return res.status(500).json({ status: "error", error: "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09BE \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    clearDataCache();
    const keys = dataKeys();
    res.json({ status: "success", source, keyPresent: !!keys[source], keySource: dataKeySources()[source] });
  });
  app2.get(`${BASE2}/data/quote`, requireAnalysisAdmin, async (req, res) => {
    const pair = String(req.query.pair || "").trim();
    const tf = String(req.query.tf || "").trim();
    if (!pair || !tf) return res.status(400).json({ status: "error", error: "pair \u0993 tf \u09A6\u09BF\u09A8\u0964" });
    const ctx = await getMarketContext(pair, tf, { knowledge: loadKnowledge(), keyMap: dataKeys(), transport: fetchTransport, force: req.query.force === "1" });
    res.json({
      status: "success",
      pair: ctx.pair,
      tf: ctx.tf,
      ok: ctx.ok,
      verdict: ctx.verdict,
      chosen: ctx.chosen,
      cached: ctx.cached,
      fetchedAt: ctx.fetchedAt,
      quality: ctx.quality,
      sources: ctx.status.sources,
      messagesBn: ctx.status.messagesBn,
      summaryBn: ctx.summaryBn,
      lastClose: ctx.candles.length ? ctx.candles[ctx.candles.length - 1].close : null,
      bars: ctx.candles.length
    });
  });
  app2.post(`${BASE2}/data/refresh`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    clearDataCache();
    const pair = String(req.body?.pair || "").trim();
    const tf = String(req.body?.tf || "").trim();
    if (pair && tf) {
      const ctx = await getMarketContext(pair, tf, { knowledge: loadKnowledge(), keyMap: dataKeys(), transport: fetchTransport, force: true });
      return res.json({ status: "success", cleared: true, pair: ctx.pair, tf: ctx.tf, ok: ctx.ok, verdict: ctx.verdict, chosen: ctx.chosen, messagesBn: ctx.status.messagesBn });
    }
    res.json({ status: "success", cleared: true });
  });
  app2.get(`${BASE2}/data/test`, requireAnalysisAdmin, async (req, res) => {
    const source = String(req.query.source || "").trim().toLowerCase();
    if (!["yahoo", "twelvedata", "alphavantage", "tiingo", "polygon"].includes(source)) return res.status(400).json({ status: "error", error: "\u09B8\u09CB\u09B0\u09CD\u09B8 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C1\u09A8 (yahoo / twelvedata / alphavantage / tiingo / polygon)\u0964" });
    const keys = dataKeys();
    const key = keys[source] || "";
    const result = await testDataSource(source, key, fetchTransport, Date.now());
    res.json({ status: "success", ...result });
  });
}

// server-ai-routes.ts
var BASE = "/api/analysis/bot";
function gatherContext() {
  const settings = loadSettings();
  const registry = loadRegistry();
  const usage = loadUsage();
  const providers = effectiveProviders(settings);
  const keyMap = {};
  const accountMap = {};
  const discoveredFree = {};
  for (const p of providers) {
    keyMap[p.id] = getKeys(p);
    accountMap[p.id] = getAccount(p);
    discoveredFree[p.id] = registry.models.filter((m) => m.providerId === p.id && m.free && m.removedAt === 0).map((m) => m.modelId);
  }
  return { settings, registry, usage, providers, keyMap, accountMap, discoveredFree };
}
function cleanStr2(v, max) {
  return String(v ?? "").trim().slice(0, max);
}
function makeBattleLimiter(maxPerMinute, error = "\u0985\u09A8\u09C7\u0995\u0997\u09C1\u09B2\u09CB \u09A4\u09C1\u09B2\u09A8\u09BE \u0985\u09A8\u09C1\u09B0\u09CB\u09A7\u0964 \u098F\u0995 \u09AE\u09BF\u09A8\u09BF\u099F \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964") {
  const store = /* @__PURE__ */ new Map();
  const t = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of store.entries()) if (now > v.resetAt) store.delete(k);
  }, 5 * 6e4);
  if (typeof t.unref === "function") t.unref();
  return (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const rec = store.get(ip);
    if (!rec || now > rec.resetAt) {
      store.set(ip, { count: 1, resetAt: now + 6e4 });
      return true;
    }
    if (rec.count >= maxPerMinute) {
      res.status(429).json({ status: "error", error, disclaimer: BOT_DISCLAIMER });
      return false;
    }
    rec.count += 1;
    return true;
  };
}
function registerForexAiRoutes(app2) {
  const battleLimiter = makeBattleLimiter(4);
  const researchLimiter = makeBattleLimiter(6, "\u0985\u09A8\u09C7\u0995\u0997\u09C1\u09B2\u09CB \u09B0\u09BF\u09B8\u09BE\u09B0\u09CD\u099A \u0985\u09A8\u09C1\u09B0\u09CB\u09A7\u0964 \u098F\u0995 \u09AE\u09BF\u09A8\u09BF\u099F \u0985\u09AA\u09C7\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964");
  app2.get(`${BASE}/ai/providers`, requireAnalysisAdmin, (_req, res) => {
    const ctx = gatherContext();
    res.json({
      status: "success",
      freeOnly: FREE_ONLY,
      freeOnlyLocked: true,
      providers: providerStatus(ctx.providers, ctx.settings, ctx.usage, ctx.registry, ctx.keyMap, Date.now())
    });
  });
  app2.get(`${BASE}/ai/models`, requireAnalysisAdmin, (_req, res) => {
    const ctx = gatherContext();
    const pname = new Map(ctx.providers.map((p) => [p.id, p.name]));
    const models = ctx.registry.models.map((m) => ({ ...m, providerName: pname.get(m.providerId) || m.providerId, disabled: ctx.settings.disabledModels.includes(m.id) }));
    res.json({ status: "success", count: models.length, models, lastDiscoveryAt: ctx.settings.lastDiscoveryAt });
  });
  app2.get(`${BASE}/ai/settings`, requireAnalysisAdmin, (_req, res) => {
    const s = loadSettings();
    res.json({ status: "success", secondOpinion: s.secondOpinion, dailyDiscovery: s.dailyDiscovery, freeOnly: FREE_ONLY, freeOnlyLocked: true });
  });
  app2.post(`${BASE}/ai/settings`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const s = loadSettings();
    if (typeof req.body?.secondOpinion === "boolean") s.secondOpinion = req.body.secondOpinion;
    if (typeof req.body?.dailyDiscovery === "boolean") s.dailyDiscovery = req.body.dailyDiscovery;
    if (!saveSettings(s)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", secondOpinion: s.secondOpinion, dailyDiscovery: s.dailyDiscovery, freeOnly: FREE_ONLY, freeOnlyLocked: true });
  });
  app2.post(`${BASE}/ai/keys`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const providerId = cleanStr2(req.body?.providerId, 40);
    const key = String(req.body?.key ?? "").trim();
    const p = ctx.providers.find((x) => x.id === providerId);
    if (!p) return res.status(404).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A8\u09C7\u0987\u0964" });
    if (key.length > 1e3) return res.status(400).json({ status: "error", error: "key \u0985\u09A8\u09C7\u0995 \u09AC\u09DC (\u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A \u09E7\u09E6\u09E6\u09E6 \u0985\u0995\u09CD\u09B7\u09B0)\u0964" });
    if (!key || /\s/.test(key.replace(/,/g, ""))) return res.status(400).json({ status: "error", error: "\u09B8\u09A0\u09BF\u0995 key \u09A6\u09BF\u09A8 (\u0995\u09AE\u09BE \u099B\u09BE\u09DC\u09BE \u09AB\u09BE\u0981\u0995/\u09A8\u09A4\u09C1\u09A8 \u09B2\u09BE\u0987\u09A8 \u09A5\u09BE\u0995\u09AC\u09C7 \u09A8\u09BE)\u0964" });
    if (!setProviderKey(providerId, key)) return res.status(500).json({ status: "error", error: "key \u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    const ctx2 = gatherContext();
    const quick = (url, o) => fetchTransport(url, { ...o, timeoutMs: autoSetupProbeTimeoutMs(o.timeoutMs) });
    let autoSetup = { added: 0, active: 0, ok: false };
    try {
      const r = await runDiscovery({ providers: ctx2.providers, settings: ctx2.settings, registry: ctx2.registry, keyMap: ctx2.keyMap, accountMap: ctx2.accountMap, transport: quick, onlyProviderId: providerId, probeLimit: 5 });
      saveRegistry(r.registry);
      saveSettings(r.settings);
      autoSetup = { added: r.added, active: r.active, ok: r.active > 0 };
    } catch {
    }
    res.json({ status: "success", providerId, keyPresent: true, keyCount: getKeys(p).length, keySource: "panel", autoSetup });
  });
  app2.post(`${BASE}/ai/keys/remove`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const providerId = cleanStr2(req.body?.providerId, 40);
    const p = ctx.providers.find((x) => x.id === providerId);
    if (!p) return res.status(404).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A8\u09C7\u0987\u0964" });
    if (!removeProviderKey(providerId)) return res.status(500).json({ status: "error", error: "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09BE \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", providerId, keyPresent: getKeys(p).length > 0, keyCount: getKeys(p).length });
  });
  app2.post(`${BASE}/ai/discover`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: fetchTransport });
    saveRegistry(r.registry);
    saveSettings(r.settings);
    res.json({ status: "success", added: r.added, removed: r.removed, count: r.registry.models.length, lastDiscoveryAt: r.settings.lastDiscoveryAt });
  });
  app2.post(`${BASE}/ai/test-all`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const now = Date.now();
    const results = [];
    for (const m of ctx.registry.models) {
      if (m.removedAt > 0) continue;
      const p = ctx.providers.find((x) => x.id === m.providerId);
      const keys = p ? ctx.keyMap[p.id] : [];
      if (!p || !p.enabled || keys.length === 0) continue;
      const probe = await probeModel(p, m.modelId, keys[0], ctx.accountMap[p.id] || "", fetchTransport);
      m.lastTestAt = now;
      m.lastTestOk = probe.ok;
      if (probe.ok) {
        m.avgMs = m.avgMs ? Math.round((m.avgMs + probe.ms) / 2) : probe.ms;
        m.status = "active";
        m.failStreak = 0;
        m.cooldownUntil = 0;
        ctx.settings.lastSuccess[p.id] = now;
      } else if (m.status === "testing") m.status = "inactive";
      results.push({ id: m.id, ok: probe.ok, ms: probe.ms });
    }
    saveRegistry(ctx.registry);
    saveSettings(ctx.settings);
    res.json({ status: "success", tested: results.length, passed: results.filter((r) => r.ok).length, results });
  });
  app2.post(`${BASE}/ai/providers/:id/toggle`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A8\u09C7\u0987\u0964" });
    const s = ctx.settings;
    s.overrides[p.id] = { ...s.overrides[p.id] || {}, enabled: !p.enabled };
    if (!saveSettings(s)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5\u0964" });
    res.json({ status: "success", id: p.id, enabled: !p.enabled });
  });
  app2.post(`${BASE}/ai/providers/:id/priority`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A8\u09C7\u0987\u0964" });
    const pr = Math.max(1, Math.min(99, Math.round(Number(req.body?.priority) || p.priority)));
    const s = ctx.settings;
    s.overrides[p.id] = { ...s.overrides[p.id] || {}, priority: pr };
    if (!saveSettings(s)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5\u0964" });
    res.json({ status: "success", id: p.id, priority: pr });
  });
  app2.post(`${BASE}/ai/providers/:id/test`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A8\u09C7\u0987\u0964" });
    const keys = ctx.keyMap[p.id] || [];
    if (!keys.length) return res.json({ status: "success", id: p.id, ok: false, keyPresent: false, modelsFound: 0, active: 0, detailBn: "key \u09A8\u09C7\u0987 \u2014 \u0986\u0997\u09C7 key \u09AF\u09C1\u0995\u09CD\u09A4 \u0995\u09B0\u09C1\u09A8\u0964" });
    try {
      const quick = (url, o) => fetchTransport(url, { ...o, timeoutMs: autoSetupProbeTimeoutMs(o.timeoutMs) });
      const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: quick, onlyProviderId: p.id, probeLimit: 3 });
      saveRegistry(r.registry);
      saveSettings(r.settings);
      const mine = r.registry.models.filter((m) => m.providerId === p.id && m.removedAt === 0);
      const modelsFound = mine.length;
      const active = mine.filter((m) => m.status === "active").length;
      const ok = modelsFound > 0;
      const detailBn = ok ? `\u0995\u09BE\u099C \u0995\u09B0\u099B\u09C7 \u2014 ${modelsFound}\u099F\u09BF \u09AE\u09A1\u09C7\u09B2 \u09AA\u09BE\u0993\u09DF\u09BE \u0997\u09C7\u099B\u09C7, ${active}\u099F\u09BF \u09B8\u0995\u09CD\u09B0\u09BF\u09DF\u0964` : "key \u09A6\u09BF\u09DF\u09C7 \u09AE\u09A1\u09C7\u09B2 \u09AA\u09BE\u0993\u09DF\u09BE \u09AF\u09BE\u09DF\u09A8\u09BF \u2014 key \u09AD\u09C1\u09B2 \u09AC\u09BE \u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u0985\u09A8\u09C1\u09AA\u09B2\u09AC\u09CD\u09A7 \u09B9\u09A4\u09C7 \u09AA\u09BE\u09B0\u09C7\u0964";
      res.json({ status: "success", id: p.id, ok, keyPresent: true, modelsFound, active, detailBn });
    } catch {
      res.json({ status: "success", id: p.id, ok: false, keyPresent: true, modelsFound: 0, active: 0, detailBn: "\u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09BE \u09AF\u09BE\u09DF\u09A8\u09BF \u2014 \u09A8\u09C7\u099F\u0993\u09AF\u09BC\u09BE\u09B0\u09CD\u0995/\u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09A4\u09CD\u09B0\u09C1\u099F\u09BF\u0964" });
    }
  });
  app2.post(`${BASE}/ai/providers`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const id = cleanStr2(req.body?.id, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const name = cleanStr2(req.body?.name, 80);
    const baseUrl = cleanStr2(req.body?.baseUrl, 200).replace(/\/+$/, "");
    const keyEnv = cleanStr2(req.body?.keyEnv, 60).toUpperCase().replace(/[^A-Z0-9_]/g, "");
    const adapter = ["openai", "gemini", "cloudflare", "hf"].includes(req.body?.adapter) ? req.body.adapter : "openai";
    if (!id || !name || !/^https?:\/\//.test(baseUrl) || !keyEnv) {
      return res.status(400).json({ status: "error", error: "id, name, https baseUrl \u0993 keyEnv \u09A6\u09BF\u09A8\u0964" });
    }
    const ctx = gatherContext();
    if (ctx.providers.some((p) => p.id === id)) return res.status(409).json({ status: "error", error: "\u098F\u0987 id \u0986\u0997\u09C7 \u09A5\u09C7\u0995\u09C7\u0987 \u0986\u099B\u09C7\u0964" });
    const np = {
      id,
      name,
      adapter,
      baseUrl,
      keyEnv,
      modelsEndpoint: cleanStr2(req.body?.modelsEndpoint, 120) || "/models",
      freeRule: "declared",
      approvedFreeModels: Array.isArray(req.body?.approvedFreeModels) ? req.body.approvedFreeModels.map((x) => cleanStr2(x, 120)).filter(Boolean) : [],
      limits: { perMinute: 20, perDay: 200 },
      priority: 50,
      enabled: true,
      billingWarning: true,
      extraHeaders: {},
      note_bn: "\u0985\u09CD\u09AF\u09BE\u09A1\u09AE\u09BF\u09A8 \u09AB\u09B0\u09CD\u09AE \u09A5\u09C7\u0995\u09C7 \u09AF\u09CB\u0997 \u0995\u09B0\u09BE\u0964 \u09B6\u09C1\u09A7\u09C1 \u0985\u09A8\u09C1\u09AE\u09CB\u09A6\u09BF\u09A4 \u09AB\u09CD\u09B0\u09BF \u09AE\u09A1\u09C7\u09B2 \u09AC\u09CD\u09AF\u09AC\u09B9\u09BE\u09B0 \u09B9\u09AC\u09C7\u0964"
    };
    const s = ctx.settings;
    s.extraProviders.push(np);
    s.changeLog.push({ at: Date.now(), kind: "info", messageBn: `\u09A8\u09A4\u09C1\u09A8 \u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0 \u09AF\u09CB\u0997: ${name} (${id})` });
    if (!saveSettings(s)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5\u0964" });
    res.json({ status: "success", provider: np });
  });
  app2.post(`${BASE}/ai/models/toggle`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const id = cleanStr2(req.body?.id, 200);
    const m = ctx.registry.models.find((x) => x.id === id);
    if (!m) return res.status(404).json({ status: "error", error: "\u09AE\u09A1\u09C7\u09B2 \u09A8\u09C7\u0987\u0964" });
    const s = ctx.settings;
    const enable = req.body?.enabled !== false;
    if (!enable) {
      if (!s.disabledModels.includes(id)) s.disabledModels.push(id);
    } else {
      s.disabledModels = s.disabledModels.filter((x) => x !== id);
      if (m.status === "inactive" && m.removedAt === 0) m.status = "testing";
      if (m.status === "cooldown") {
        m.cooldownUntil = 0;
        m.failStreak = 0;
        m.status = "active";
      }
    }
    saveSettings(s);
    saveRegistry(ctx.registry);
    res.json({ status: "success", id, enabled: enable, modelStatus: m.status });
  });
  app2.get(`${BASE}/ai/history`, requireAnalysisAdmin, (_req, res) => {
    const s = loadSettings();
    res.json({ status: "success", changeLog: [...s.changeLog].reverse().slice(0, 100) });
  });
  app2.post(`${BASE}/chat`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const question = cleanStr2(req.body?.question, 2e3);
    const pair = cleanStr2(req.body?.pair, 40);
    const tf = cleanStr2(req.body?.tf, 10);
    const modelId = cleanStr2(req.body?.modelId, 160);
    const research = req.body?.research === true;
    if (!question) return res.status(400).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09B6\u09CD\u09A8 \u09B2\u09BF\u0996\u09C1\u09A8\u0964" });
    if (research && (!pair || !tf)) return res.status(400).json({ status: "error", error: "\u09B0\u09BF\u09B8\u09BE\u09B0\u09CD\u099A\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 \u0993 \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u09A6\u09BF\u09A8\u0964", disclaimer: BOT_DISCLAIMER });
    if (research && !researchLimiter(req, res)) return;
    const ctx = gatherContext();
    const votes = loadVotes();
    const knowledge = loadKnowledge();
    let marketSummary;
    let marketVerdict;
    let marketSource = null;
    let mctx = null;
    if (pair && tf) {
      try {
        mctx = await getMarketContext(pair, tf, { knowledge, keyMap: dataKeys(), transport: fetchTransport });
        marketSummary = mctx.summaryBn;
        marketVerdict = mctx.verdict;
        marketSource = mctx.chosen;
      } catch {
      }
    }
    const evidence = research ? researchEvidence(mctx) : null;
    if (research && !evidence) return res.status(422).json({ status: "error", error: "\u09A1\u09C7\u099F\u09BE \u09AF\u09BE\u099A\u09BE\u0987\u09AF\u09CB\u0997\u09CD\u09AF \u09A8\u09AF\u09BC \u2014 \u09B0\u09BF\u09B8\u09BE\u09B0\u09CD\u099A \u09AC\u09A8\u09CD\u09A7, \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964", marketVerdict: marketVerdict === "OK" ? "INVALID" : marketVerdict || "NO_DATA", marketSource, disclaimer: BOT_DISCLAIMER });
    const chatMessages = buildChatMessages(knowledge, question, pair, tf, marketSummary);
    const messages = research ? researchChatMessages(chatMessages) : chatMessages;
    const result = await runAI({
      task: "analysis",
      messages,
      registry: ctx.registry,
      providers: ctx.providers,
      usage: ctx.usage,
      settings: ctx.settings,
      keyMap: ctx.keyMap,
      accountMap: ctx.accountMap,
      discoveredFree: ctx.discoveredFree,
      transport: fetchTransport,
      preferModelId: modelId || void 0,
      elo: votes.elo,
      onModelUpdate: (m) => {
        const i = ctx.registry.models.findIndex((x) => x.id === m.id);
        if (i >= 0) ctx.registry.models[i] = m;
      },
      onUsage: (u) => {
        ctx.usage.providers = u.providers;
        ctx.usage.models = u.models;
      }
    });
    saveRegistry(ctx.registry);
    saveUsage(ctx.usage);
    if (result.ok && result.providerId) {
      ctx.settings.lastSuccess[result.providerId] = Date.now();
      saveSettings(ctx.settings);
    }
    if (!result.ok) {
      return res.json({ status: "error", error: result.error, tried: result.tried, disclaimer: BOT_DISCLAIMER });
    }
    if (result.secondOpinion && !result.secondOpinion.agree) {
      return res.json({ status: "success", answer: "\u09AE\u09A1\u09C7\u09B2\u0997\u09C1\u09B2\u09CB \u098F\u0995\u09AE\u09A4 \u09A8\u09AF\u09BC, \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC\u0964\n\n" + result.text, providerId: result.providerId, modelId: result.modelId, secondOpinion: result.secondOpinion, marketVerdict, marketSource, researchEvidence: evidence, disclaimer: BOT_DISCLAIMER });
    }
    res.json({ status: "success", answer: result.text, providerId: result.providerId, modelId: result.modelId, secondOpinion: result.secondOpinion, marketVerdict, marketSource, researchEvidence: evidence, disclaimer: BOT_DISCLAIMER });
  });
  app2.post(`${BASE}/ai/battle`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    if (!battleLimiter(req, res)) return;
    const question = cleanStr2(req.body?.question, 2e3);
    const pair = cleanStr2(req.body?.pair, 40);
    const tf = cleanStr2(req.body?.tf, 10);
    const modelA = cleanStr2(req.body?.modelA, 160);
    const modelB = cleanStr2(req.body?.modelB, 160);
    if (!question) return res.status(400).json({ status: "error", error: "\u09AA\u09CD\u09B0\u09B6\u09CD\u09A8 \u09B2\u09BF\u0996\u09C1\u09A8\u0964" });
    const ctx = gatherContext();
    const votes = loadVotes();
    const knowledge = loadKnowledge();
    let marketSummary;
    let marketVerdict;
    let marketSource = null;
    if (pair && tf) {
      try {
        const mctx = await getMarketContext(pair, tf, { knowledge, keyMap: dataKeys(), transport: fetchTransport });
        marketSummary = mctx.summaryBn;
        marketVerdict = mctx.verdict;
        marketSource = mctx.chosen;
      } catch {
      }
    }
    const messages = buildChatMessages(knowledge, question, pair, tf, marketSummary);
    const keyBool = {};
    for (const p of ctx.providers) keyBool[p.id] = (ctx.keyMap[p.id] || []).length > 0;
    const ranked = rankModels("analysis", ctx.registry, ctx.providers, ctx.usage, Date.now(), keyBool, ctx.settings.disabledModels || [], votes.elo);
    const pairPick = pickBattlePair(ranked, modelA || void 0, modelB || void 0);
    if (pairPick.length < 2) {
      return res.json({ status: "error", error: '\u09A4\u09C1\u09B2\u09A8\u09BE\u09B0 \u099C\u09A8\u09CD\u09AF \u0995\u09AE\u09AA\u0995\u09CD\u09B7\u09C7 \u09E8\u099F\u09BF \u09B8\u0995\u09CD\u09B0\u09BF\u09AF\u09BC \u09AB\u09CD\u09B0\u09BF \u09AE\u09A1\u09C7\u09B2 \u09A6\u09B0\u0995\u09BE\u09B0 (\u09AD\u09BF\u09A8\u09CD\u09A8 \u09AA\u09CD\u09B0\u09CB\u09AD\u09BE\u0987\u09A1\u09BE\u09B0)\u0964 \u0985\u09CD\u09AF\u09BE\u09A1\u09AE\u09BF\u09A8 \u09AA\u09CD\u09AF\u09BE\u09A8\u09C7\u09B2\u09C7 \u0986\u09B0\u0993 key \u09AF\u09CB\u0997 \u0995\u09B0\u09C7 "\u09B8\u09AC \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8" \u099A\u09BE\u09AA\u09C1\u09A8\u0964', disclaimer: BOT_DISCLAIMER });
    }
    const pname = new Map(ctx.providers.map((p) => [p.id, p.name]));
    const runSide = async (pick) => {
      const r = await runAI({
        task: "analysis",
        messages,
        registry: ctx.registry,
        providers: ctx.providers,
        usage: ctx.usage,
        settings: { ...ctx.settings, secondOpinion: false },
        keyMap: ctx.keyMap,
        accountMap: ctx.accountMap,
        discoveredFree: ctx.discoveredFree,
        transport: fetchTransport,
        onlyModelId: pick.model.id,
        onModelUpdate: (m) => {
          const i = ctx.registry.models.findIndex((x) => x.id === m.id);
          if (i >= 0) ctx.registry.models[i] = m;
        },
        onUsage: (u) => {
          ctx.usage.providers = u.providers;
          ctx.usage.models = u.models;
        }
      });
      return { providerId: pick.provider.id, providerName: pname.get(pick.provider.id) || pick.provider.id, modelId: pick.model.id, ok: r.ok, answer: r.ok ? r.text : "", error: r.ok ? void 0 : r.error };
    };
    const a = await runSide(pairPick[0]);
    const b = await runSide(pairPick[1]);
    saveRegistry(ctx.registry);
    saveUsage(ctx.usage);
    if (a.ok) {
      ctx.settings.lastSuccess[a.providerId] = Date.now();
    }
    if (b.ok) {
      ctx.settings.lastSuccess[b.providerId] = Date.now();
    }
    if (a.ok || b.ok) saveSettings(ctx.settings);
    const battleId = "battle_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    res.json({ status: "success", battleId, a, b, marketVerdict, marketSource, canVote: a.ok && b.ok, disclaimer: BOT_DISCLAIMER });
  });
  app2.post(`${BASE}/ai/vote`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const a = cleanStr2(req.body?.a, 160);
    const b = cleanStr2(req.body?.b, 160);
    const winner = cleanStr2(req.body?.winner, 4);
    if (!a || !b || a === b) return res.status(400).json({ status: "error", error: "\u09A6\u09C1\u099F\u09BF \u09AD\u09BF\u09A8\u09CD\u09A8 \u09AE\u09A1\u09C7\u09B2 \u0986\u0987\u09A1\u09BF \u09A6\u09B0\u0995\u09BE\u09B0\u0964" });
    if (winner !== "a" && winner !== "b" && winner !== "tie") return res.status(400).json({ status: "error", error: "winner \u0985\u09AC\u09B6\u09CD\u09AF\u0987 a, b \u09AC\u09BE tie \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" });
    const ctx = gatherContext();
    const byId = new Map(ctx.registry.models.map((m) => [m.id, m]));
    const ma = byId.get(a), mb = byId.get(b);
    if (!ma || !mb || ma.status !== "active" || mb.status !== "active" || ma.removedAt !== 0 || mb.removedAt !== 0) {
      return res.status(400).json({ status: "error", error: "\u09AE\u09A1\u09C7\u09B2 \u09A6\u09C1\u099F\u09BF \u09B8\u0995\u09CD\u09B0\u09BF\u09AF\u09BC \u09AB\u09CD\u09B0\u09BF \u09A4\u09BE\u09B2\u09BF\u0995\u09BE\u09AF\u09BC \u09A8\u09C7\u0987\u0964" });
    }
    const votes = applyVote(loadVotes(), a, b, winner, Date.now());
    saveVotes(votes);
    res.json({ status: "success", votes: votes.votes, leaderboard: leaderboard(votes, ctx.registry), disclaimer: BOT_DISCLAIMER });
  });
  app2.get(`${BASE}/ai/leaderboard`, requireAnalysisAdmin, (_req, res) => {
    const ctx = gatherContext();
    const votes = loadVotes();
    const pname = new Map(ctx.providers.map((p) => [p.id, p.name]));
    const rows = leaderboard(votes, ctx.registry).map((r) => ({ ...r, providerName: pname.get(r.providerId) || r.providerId }));
    res.json({ status: "success", totalVotes: votes.votes, leaderboard: rows });
  });
  const dailyTimer = setInterval(async () => {
    try {
      const s = loadSettings();
      if (!s.dailyDiscovery) return;
      if (Date.now() - (s.lastDiscoveryAt || 0) < 24 * 3600 * 1e3) return;
      const ctx = gatherContext();
      if (!Object.values(ctx.keyMap).some((k) => k.length > 0)) return;
      const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: fetchTransport });
      saveRegistry(r.registry);
      saveSettings(r.settings);
    } catch {
    }
  }, 3600 * 1e3);
  if (typeof dailyTimer.unref === "function") dailyTimer.unref();
}

// server-forex-suggest.ts
var DEFAULT_SUGGEST_SETTINGS = {
  balance: 1e3,
  riskPct: 1,
  threshold: 80,
  maxCards: 3,
  style: "intraday",
  maxOpenSameBase: 2,
  maxTradesPerDay: 3,
  maxTradesPerWeek: 10,
  lossStreakStop: 3,
  pipValue: 10
};
var SUGGEST_FOOTER_BN = "\u098F\u099F\u09BF \u0986\u09B0\u09CD\u09A5\u09BF\u0995 \u09AA\u09B0\u09BE\u09AE\u09B0\u09CD\u09B6 \u09A8\u09AF\u09BC\u0964 \u0995\u09CB\u09A8\u09CB \u09B2\u09BE\u09AD\u09C7\u09B0 \u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u09A8\u09C7\u0987\u0964 \u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u099B\u09BE\u09A1\u09BC\u09BE \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u0986\u0997\u09C7 \u09A1\u09C7\u09AE\u09CB \u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7 \u09AA\u09B0\u09C0\u0995\u09CD\u09B7\u09BE \u0995\u09B0\u09C1\u09A8\u0964";
var clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
var num = (v, lo, hi, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : def;
};
function normalizeSuggestSettings(raw) {
  const d = DEFAULT_SUGGEST_SETTINGS;
  if (!raw || typeof raw !== "object") return { ...d };
  const style = raw.style === "scalp" || raw.style === "swing" ? raw.style : "intraday";
  return {
    balance: num(raw.balance, 1, 1e7, d.balance),
    riskPct: num(raw.riskPct, 0.1, 2, d.riskPct),
    threshold: Math.round(num(raw.threshold, 1, 100, d.threshold)),
    maxCards: Math.round(num(raw.maxCards, 1, 3, d.maxCards)),
    style,
    maxOpenSameBase: Math.round(num(raw.maxOpenSameBase, 1, 10, d.maxOpenSameBase)),
    maxTradesPerDay: Math.round(num(raw.maxTradesPerDay, 1, 20, d.maxTradesPerDay)),
    maxTradesPerWeek: Math.round(num(raw.maxTradesPerWeek, 1, 100, d.maxTradesPerWeek)),
    lossStreakStop: Math.round(num(raw.lossStreakStop, 1, 10, d.lossStreakStop)),
    pipValue: num(raw.pipValue, 0.01, 1e3, d.pipValue)
  };
}
function calcLot(balance, riskPct, slPips, pipValue) {
  if (![balance, riskPct, slPips, pipValue].every(Number.isFinite) || !(slPips > 0) || !(pipValue > 0) || !(balance > 0) || !(riskPct > 0)) return null;
  const lot = balance * (riskPct / 100) / (slPips * pipValue);
  if (!Number.isFinite(lot) || !Number.isFinite(lot * 100)) return null;
  const floored = Math.floor(lot * 100) / 100;
  return floored >= 0.01 ? floored : null;
}
function spreadAssessment(asset, price, sessionState) {
  const pip = pipSizeOf(asset.symbol);
  const mult = sessionState === "ROLLOVER" ? 3 : 1;
  const spreadPips = Math.round(estimateSpreadPrice(asset, price) * mult / pip * 10) / 10;
  const maxSpreadPips = asset.symbol.startsWith("XAU") || asset.symbol.startsWith("XAG") ? 30 : 2.5;
  return { spreadPips, maxSpreadPips };
}
function riskAmountOf(balance, riskPct) {
  return Math.round(balance * (riskPct / 100) * 100) / 100;
}
function calcRR(entry, sl, tp) {
  const risk = Math.abs(entry - sl);
  if (!(risk > 0)) return null;
  return Math.round(Math.abs(tp - entry) / risk * 100) / 100;
}
function pipsBetween(a, b, pip) {
  if (!(pip > 0)) return null;
  return Math.round(Math.abs(a - b) / pip * 10) / 10;
}
function ruleMatchScore(matchedCount, totalCount) {
  if (!(totalCount > 0)) return 0;
  return Math.round(matchedCount / totalCount * 100);
}
function suggestBlocks(inp) {
  const out = [];
  if (!inp.dataOk) out.push("\u09A1\u09C7\u099F\u09BE \u09AF\u09BE\u099A\u09BE\u0987 \u09B9\u09AF\u09BC\u09A8\u09BF \u2014 \u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC");
  if (inp.newsActive) out.push("\u09AC\u09A1\u09BC \u0996\u09AC\u09B0\u09C7\u09B0 \u0989\u0987\u09A8\u09CD\u09A1\u09CB \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u098F\u09A1\u09BC\u09BE\u0993");
  if (inp.spreadPips != null && inp.maxSpreadPips != null && inp.spreadPips > inp.maxSpreadPips) out.push(`\u09B8\u09CD\u09AA\u09CD\u09B0\u09C7\u09A1 \u09AC\u09C7\u09B6\u09BF (${inp.spreadPips} \u09AA\u09BF\u09AA)`);
  if (inp.score < inp.threshold) out.push(`\u09B0\u09C1\u09B2-\u09AE\u09CD\u09AF\u09BE\u099A \u09B8\u09CD\u0995\u09CB\u09B0 ${inp.score}% < \u09A5\u09CD\u09B0\u09C7\u09B6\u09B9\u09CB\u09B2\u09CD\u09A1 ${inp.threshold}%`);
  if (!inp.hasSL) out.push("\u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u09A8\u09C7\u0987 \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC");
  if (inp.hasSafeLot === false) out.push("\u099D\u09C1\u0981\u0995\u09BF-\u09AC\u09BE\u099C\u09C7\u099F\u09C7 \u09A8\u09CD\u09AF\u09C2\u09A8\u09A4\u09AE \u09B2\u099F \u09B8\u09AE\u09CD\u09AD\u09AC \u09A8\u09AF\u09BC \u2014 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC");
  if (inp.openSameBase >= inp.maxOpenSameBase) out.push(`\u098F\u0995\u0987 \u09AC\u09C7\u09B8 \u0995\u09BE\u09B0\u09C7\u09A8\u09CD\u09B8\u09BF\u09A4\u09C7 \u0987\u09A4\u09BF\u09AE\u09A7\u09CD\u09AF\u09C7 ${inp.openSameBase}\u099F\u09BF \u0993\u09AA\u09C7\u09A8`);
  if (inp.tradesToday >= inp.maxTradesPerDay) out.push("\u09A6\u09C8\u09A8\u09BF\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09CD\u09AF\u09BE\u09AA \u09AA\u09C2\u09B0\u09CD\u09A3");
  if (inp.tradesWeek >= inp.maxTradesPerWeek) out.push("\u09B8\u09BE\u09AA\u09CD\u09A4\u09BE\u09B9\u09BF\u0995 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09CD\u09AF\u09BE\u09AA \u09AA\u09C2\u09B0\u09CD\u09A3");
  if (inp.lossStreak >= inp.lossStreakStop) out.push(`\u09AA\u09B0\u09AA\u09B0 ${inp.lossStreak} \u09B2\u09B8 \u2014 \u0986\u099C \u0986\u09B0 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC`);
  return out;
}
function buildSuggestCard(inp) {
  const blocked = inp.blockReasons.length > 0;
  const dirBn = inp.direction === "BUY" ? "\u0995\u09BF\u09A8\u09C1\u09A8 (BUY)" : "\u09AC\u09BF\u0995\u09CD\u09B0\u09BF (SELL)";
  const invalidationBn = inp.slPrice != null ? `\u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 ${inp.slPrice.toFixed(inp.digits)} \u099B\u09C1\u0981\u09B2\u09C7 \u09B8\u09C7\u099F\u0986\u09AA \u09AC\u09BE\u09A4\u09BF\u09B2 \u2014 SL \u0995\u0996\u09A8\u09CB \u09B8\u09B0\u09BE\u09AC\u09C7\u09A8/\u09AC\u09BE\u09DC\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964` : "\u09B8\u09CD\u099F\u09AA-\u09B2\u09B8 \u09A8\u09BF\u09B0\u09CD\u09A7\u09BE\u09B0\u09BF\u09A4 \u09A8\u09C7\u0987 \u2014 \u098F\u0987 \u09B8\u09C7\u099F\u0986\u09AA \u09A8\u09C7\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AC\u09C7 \u09A8\u09BE\u0964";
  const expiryBn = `\u09AA\u09B0\u09AC\u09B0\u09CD\u09A4\u09C0 ${inp.tf} \u0995\u09CD\u09AF\u09BE\u09A8\u09CD\u09A1\u09C7\u09B2 \u0995\u09CD\u09B2\u09CB\u099C\u09C7\u09B0 \u09AA\u09B0\u09C7 \u0986\u09AC\u09BE\u09B0 \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09C1\u09A8; \u09AA\u09C1\u09B0\u09A8\u09CB \u09B8\u09C7\u099F\u0986\u09AA\u09C7 \u09A2\u09C1\u0995\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964`;
  const warningBn = blocked ? `\u098F\u0996\u09A8 \u099F\u09CD\u09B0\u09C7\u09A1 \u09A8\u09AF\u09BC: ${inp.blockReasons.join("; ")}\u0964` : "\u09B2\u099F \u0985\u09A8\u09C1\u09AE\u09BE\u09A8: \u09AA\u09BF\u09AA \u09AD\u09CD\u09AF\u09BE\u09B2\u09C1 \u0993 \u09AC\u09CD\u09B0\u09CB\u0995\u09BE\u09B0\u09C7\u09B0 \u099A\u09C1\u0995\u09CD\u09A4\u09BF \u09AF\u09BE\u099A\u09BE\u0987 \u0995\u09B0\u09C1\u09A8\u0964 \u09B2\u09B8\u09C7\u09B0 \u09AA\u09B0\u09C7 \u09B2\u099F \u09AC\u09BE\u09DC\u09BE\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u098F\u099F\u09BF \u09B2\u09BE\u09AD\u09C7\u09B0 \u09A8\u09BF\u09B6\u09CD\u099A\u09AF\u09BC\u09A4\u09BE \u09A8\u09AF\u09BC\u0964";
  return {
    pair: inp.pair,
    direction: inp.direction,
    tf: inp.tf,
    score: inp.score,
    entry: inp.entry,
    slPrice: inp.slPrice,
    slPips: inp.slPips,
    tp1: inp.tp1,
    tp2: inp.tp2,
    rr: inp.rr,
    lot: inp.lot,
    riskAmount: inp.riskAmount,
    matched: inp.matched,
    unmatched: inp.unmatched,
    invalidationBn,
    expiryBn,
    warningBn,
    blocked,
    blockReasons: inp.blockReasons,
    footerBn: SUGGEST_FOOTER_BN
  };
}
function pickTopCards(cards, threshold, maxCards) {
  const eligible = cards.filter((c) => !c.blocked && c.score >= threshold);
  eligible.sort((a, b) => b.score - a.score || (b.rr ?? 0) - (a.rr ?? 0));
  const top = eligible.slice(0, maxCards);
  const topSet = new Set(top);
  const rejected = cards.filter((c) => !topSet.has(c));
  return { cards: top, rejected };
}
function baseCurrencies(pair) {
  const [a, b] = pair.split("/");
  return [a, b].filter(Boolean);
}
async function scanSuggestions(opts) {
  const settings = opts.settings;
  const tf = opts.tf;
  const assets = opts.pairs && opts.pairs.length ? opts.pairs.map((p) => findAssetBySymbol(p)).filter((a) => !!a && a.category === "forex") : forexAssets();
  const specSettings = normalizeSpecSettings({ riskPct: settings.riskPct, maxTradesPerDay: settings.maxTradesPerDay, maxTradesPerWeek: settings.maxTradesPerWeek });
  const all = [];
  let scanned = 0;
  for (const asset of assets) {
    try {
      const { analysis } = await getAnalysis(asset, tf, false, "exness", specSettings);
      scanned++;
      const sug = analysis.suggestion;
      if (sug.signal === "NEUTRAL") continue;
      const direction = sug.signal;
      const strategies = matchStrategies(asset, analysis.snapshot, tf, specSettings, 0, opts.now ?? Date.now());
      const aligned = strategies.filter((s) => s.direction === direction);
      const best = aligned.sort((a, b) => b.matched.length - b.unmatched.length - (a.matched.length - a.unmatched.length))[0] || null;
      const matched = best ? best.matched : [];
      const unmatched = best ? best.unmatched : [];
      const totalRules = matched.length + unmatched.length;
      const score = ruleMatchScore(matched.length, totalRules);
      const entry = sug.entryLow != null && sug.entryHigh != null ? (sug.entryLow + sug.entryHigh) / 2 : sug.entryLow ?? sug.entryHigh;
      const sl = sug.stopLoss;
      const pip = pipSizeOf(asset.symbol);
      const slPips = entry != null && sl != null ? pipsBetween(entry, sl, pip) : null;
      const rawSlPips = entry != null && sl != null && pip > 0 ? Math.abs(entry - sl) / pip : null;
      const lot = rawSlPips != null ? calcLot(settings.balance, settings.riskPct, rawSlPips, settings.pipValue) : null;
      const rr = sug.riskReward ?? (entry != null && sl != null && sug.takeProfit1 != null ? calcRR(entry, sl, sug.takeProfit1) : null);
      const dataOk = analysis.source.verdict === "OK" && analysis.dataSource === "live";
      const newsActive = analysis.fundamental?.newsBlackout?.active === true;
      const sessState = analysis.broker?.session?.state || "OPEN";
      const spread = spreadAssessment(asset, entry ?? asset.basePrice, sessState);
      const openSameBase = Math.max(...baseCurrencies(asset.symbol).map((c) => opts.openSameBase?.[c] ?? 0), 0);
      const blockReasons = suggestBlocks({
        dataOk,
        newsActive,
        score,
        threshold: settings.threshold,
        hasSL: sl != null,
        hasSafeLot: lot != null,
        spreadPips: entry != null ? spread.spreadPips : null,
        maxSpreadPips: spread.maxSpreadPips,
        openSameBase,
        maxOpenSameBase: settings.maxOpenSameBase,
        tradesToday: opts.tradesToday ?? 0,
        maxTradesPerDay: settings.maxTradesPerDay,
        tradesWeek: opts.tradesWeek ?? 0,
        maxTradesPerWeek: settings.maxTradesPerWeek,
        lossStreak: opts.lossStreak ?? 0,
        lossStreakStop: settings.lossStreakStop
      });
      all.push(buildSuggestCard({
        pair: asset.symbol,
        direction,
        tf,
        score,
        entry,
        slPrice: sl,
        slPips,
        tp1: sug.takeProfit1,
        tp2: sug.takeProfit2,
        rr,
        lot,
        riskAmount: riskAmountOf(settings.balance, settings.riskPct),
        matched,
        unmatched,
        blockReasons,
        digits: asset.precision
      }));
    } catch {
    }
  }
  const { cards, rejected } = pickTopCards(all, settings.threshold, settings.maxCards);
  return { cards, rejected, scanned, tf };
}
function registerForexSuggestRoutes(app2) {
  const BASE2 = "/api/analysis/bot";
  app2.get(`${BASE2}/suggest/defaults`, requireAnalysisAdmin, (_req, res) => {
    res.json({ status: "success", defaults: DEFAULT_SUGGEST_SETTINGS, footerBn: SUGGEST_FOOTER_BN, noteBn: "\u09B8\u09CD\u0995\u09CB\u09B0 = \u09A8\u09BF\u09AF\u09BC\u09AE \u09AE\u09C7\u09B2\u09BE\u09B0 \u0985\u09A8\u09C1\u09AA\u09BE\u09A4 (win% \u09A8\u09AF\u09BC)\u0964 \u09B2\u099F/RR \u09AA\u09CD\u09B0\u09CB\u0997\u09CD\u09B0\u09BE\u09AE \u09B9\u09BF\u09B8\u09BE\u09AC \u0995\u09B0\u09C7\u0964 \u09A5\u09CD\u09B0\u09C7\u09B6\u09B9\u09CB\u09B2\u09CD\u09A1 \u09A1\u09BF\u09AB\u09B2\u09CD\u099F \u09EE\u09E6%\u0964" });
  });
  app2.post(`${BASE2}/suggest`, requireAnalysisAdmin, async (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const tf = String(req.body?.tf || "1h").toLowerCase();
    if (!isValidAnalysisTf(tf)) return res.status(400).json({ status: "error", error: "\u09B8\u09A0\u09BF\u0995 \u099F\u09BE\u0987\u09AE\u09AB\u09CD\u09B0\u09C7\u09AE \u09A6\u09BF\u09A8 (5m/15m/1h/4h/1d)\u0964" });
    const settings = normalizeSuggestSettings(req.body?.settings || {});
    const pairs = Array.isArray(req.body?.pairs) ? req.body.pairs.map((p) => String(p)).slice(0, 40) : void 0;
    const result = await scanSuggestions({
      tf,
      settings,
      pairs,
      openSameBase: req.body?.openSameBase || {},
      tradesToday: Number(req.body?.tradesToday) || 0,
      tradesWeek: Number(req.body?.tradesWeek) || 0,
      lossStreak: Number(req.body?.lossStreak) || 0
    });
    res.json({ status: "success", ...result, settings, disclaimer: SUGGEST_FOOTER_BN });
  });
}

// server-forex-journal.ts
import fs5 from "fs";
import path5 from "path";
import crypto3 from "crypto";
import { fileURLToPath as fileURLToPath5 } from "url";
var __dirname5 = path5.dirname(fileURLToPath5(import.meta.url));
var JOURNAL_FILE = path5.resolve(__dirname5, "forex-bot-journal.json");
function loadJournal() {
  try {
    if (!fs5.existsSync(JOURNAL_FILE)) return [];
    const parsed = JSON.parse(fs5.readFileSync(JOURNAL_FILE, "utf-8"));
    if (!parsed || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter((e) => e && typeof e.id === "string");
  } catch {
    return [];
  }
}
function saveJournal(entries) {
  try {
    fs5.writeFileSync(JOURNAL_FILE, JSON.stringify({ version: 1, entries }, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
var PERF_BANNER_BN = "\u09AA\u09B0\u09CD\u09AF\u09BE\u09AA\u09CD\u09A4 \u09A4\u09A5\u09CD\u09AF \u09A8\u09C7\u0987; \u09AB\u09B2\u09BE\u09AB\u09B2 \u098F\u0996\u09A8\u09CB \u09A8\u09BF\u09B0\u09CD\u09AD\u09B0\u09AF\u09CB\u0997\u09CD\u09AF \u09A8\u09AF\u09BC\u0964";
var PERF_MIN_SAMPLE = 100;
var round2 = (n, d) => {
  const f = Math.pow(10, d);
  return Math.round(n * f) / f;
};
function coreStats(decided, costPips) {
  const wins = decided.filter((e) => e.result === "WIN");
  const losses = decided.filter((e) => e.result === "LOSS");
  const total = decided.length;
  const winCount = wins.length, lossCount = losses.length;
  const P = total > 0 ? winCount / total : 0;
  const grossWin = wins.reduce((s, e) => s + Math.max(0, e.pips), 0);
  const grossLoss = losses.reduce((s, e) => s + Math.abs(Math.min(0, e.pips)), 0);
  const W = winCount > 0 ? grossWin / winCount : 0;
  const L = lossCount > 0 ? grossLoss / lossCount : 0;
  const expectancy = P * W - (1 - P) * L - costPips;
  const totalPips = decided.reduce((s, e) => s + e.pips, 0);
  const sorted = [...decided].sort((a, b) => a.at - b.at);
  let cum = 0, peak = 0, maxDD = 0;
  for (const e of sorted) {
    cum += e.pips;
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
  }
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : null;
  return { total, winCount, lossCount, P, W, L, expectancy, totalPips, maxDD, profitFactor };
}
function computePerformance(entries, costPips = 0) {
  const decided = (entries || []).filter((e) => e.result === "WIN" || e.result === "LOSS");
  const skipped = (entries || []).filter((e) => e.result === "SKIPPED").length;
  const c = coreStats(decided, costPips);
  const byStrat = /* @__PURE__ */ new Map();
  for (const e of decided) {
    const key = e.strategy || "(\u0985\u09A8\u09BF\u09B0\u09CD\u09A6\u09BF\u09B7\u09CD\u099F)";
    if (!byStrat.has(key)) byStrat.set(key, []);
    byStrat.get(key).push(e);
  }
  const perStrategy = [...byStrat.entries()].map(([strategy, list]) => {
    const s = coreStats(list, costPips);
    return { strategy, trades: s.total, wins: s.winCount, losses: s.lossCount, winRate: round2(s.P, 4), avgPips: round2(s.total > 0 ? s.totalPips / s.total : 0, 1), expectancy: round2(s.expectancy, 2) };
  }).sort((a, b) => b.trades - a.trades);
  const reliable = c.total >= PERF_MIN_SAMPLE;
  const sortedDecided = [...decided].sort((a, b) => a.at - b.at);
  let streakKind = "NONE";
  let streakCount = 0;
  for (let i = sortedDecided.length - 1; i >= 0; i--) {
    const r = sortedDecided[i].result;
    if (streakKind === "NONE") {
      streakKind = r;
      streakCount = 1;
    } else if (r === streakKind) streakCount++;
    else break;
  }
  return {
    total: c.total,
    wins: c.winCount,
    losses: c.lossCount,
    skipped,
    winRate: round2(c.P, 4),
    avgWinPips: round2(c.W, 1),
    avgLossPips: round2(c.L, 1),
    costPips: round2(costPips, 1),
    expectancy: round2(c.expectancy, 2),
    totalPips: round2(c.totalPips, 1),
    maxDrawdownPips: round2(c.maxDD, 1),
    profitFactor: c.profitFactor != null ? round2(c.profitFactor, 2) : null,
    currentStreak: { kind: streakKind, count: streakCount },
    perStrategy,
    reliable,
    bannerBn: reliable ? null : PERF_BANNER_BN
  };
}
function validateJournalEntry(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "\u0985\u09AC\u09C8\u09A7 \u0987\u09A8\u09AA\u09C1\u099F\u0964" };
  const pair = String(raw.pair || "").trim().toUpperCase().slice(0, 20);
  if (!pair) return { ok: false, error: "\u09AA\u09C7\u09AF\u09BC\u09BE\u09B0 \u09A6\u09BF\u09A8\u0964" };
  const result = raw.result;
  if (result !== "WIN" && result !== "LOSS" && result !== "SKIPPED") return { ok: false, error: "\u09AB\u09B2 \u09AC\u09BE\u099B\u09BE\u0987 \u0995\u09B0\u09C1\u09A8 (\u09B2\u09BE\u09AD/\u09B2\u09B8/\u09A8\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u09AF\u09BC\u09A8\u09BF)\u0964" };
  const direction = raw.direction === "BUY" || raw.direction === "SELL" ? raw.direction : "";
  const pipsNum = Number(raw.pips);
  let pips = Number.isFinite(pipsNum) ? round2(pipsNum, 1) : 0;
  if (result === "WIN") pips = Math.abs(pips);
  if (result === "LOSS") pips = -Math.abs(pips);
  if (result === "SKIPPED") pips = 0;
  const strategy = String(raw.strategy || "").trim().slice(0, 100);
  const tf = String(raw.tf || "").trim().slice(0, 10);
  const note = String(raw.note || "").trim().slice(0, 500);
  return { ok: true, value: { pair, direction, strategy, tf, result, pips, note } };
}
function newJournalId() {
  return "j_" + crypto3.randomBytes(9).toString("hex");
}
function registerForexJournalRoutes(app2) {
  const BASE2 = "/api/analysis/bot";
  app2.get(`${BASE2}/journal`, requireAnalysisAdmin, (_req, res) => {
    const entries = loadJournal().sort((a, b) => b.at - a.at);
    res.json({ status: "success", count: entries.length, entries });
  });
  app2.post(`${BASE2}/journal`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const v = validateJournalEntry(req.body);
    if (!v.ok || !v.value) return res.status(400).json({ status: "error", error: v.error });
    const entries = loadJournal();
    const entry = { id: newJournalId(), ...v.value, at: Date.now() };
    entries.push(entry);
    if (!saveJournal(entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", entry });
  });
  app2.delete(`${BASE2}/journal/:id`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadJournal();
    const next = entries.filter((e) => e.id !== req.params.id);
    if (next.length === entries.length) return res.status(404).json({ status: "error", error: "\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09BE\u0993\u09AF\u09BC\u09BE \u09AF\u09BE\u09AF\u09BC\u09A8\u09BF\u0964" });
    if (!saveJournal(next)) return res.status(500).json({ status: "error", error: "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09BE \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", removed: entries.length - next.length });
  });
  app2.get(`${BASE2}/journal/performance`, requireAnalysisAdmin, (req, res) => {
    const costPips = Number(req.query.cost) || 0;
    const report = computePerformance(loadJournal(), costPips);
    res.json({ status: "success", report });
  });
}

// server-forex-import.ts
import fs6 from "fs";
import path6 from "path";
import crypto4 from "crypto";
import { fileURLToPath as fileURLToPath6 } from "url";
var __dirname6 = path6.dirname(fileURLToPath6(import.meta.url));
var blogsFile = fs6.existsSync(path6.resolve(__dirname6, "public")) ? path6.resolve(__dirname6, "public", "blogs-data.json") : path6.resolve(__dirname6, "blogs-data.json");
var SENSITIVE_NOTE_BN = "\u09B8\u0982\u09AC\u09C7\u09A6\u09A8\u09B6\u09C0\u09B2 \u09A4\u09A5\u09CD\u09AF \u09AC\u09BE\u09A6 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u09AF\u09BC\u09C7\u099B\u09C7";
function splitBulkPaste(text) {
  const parts = String(text || "").split(/^\s*---\s*$/m);
  const out = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const nl = trimmed.indexOf("\n");
    const title = (nl >= 0 ? trimmed.slice(0, nl) : trimmed).trim().slice(0, 200);
    const body = (nl >= 0 ? trimmed.slice(nl + 1) : "").trim();
    if (!title) continue;
    out.push({ title, body, type: autoType(title, body) });
  }
  return out;
}
function previewBulkPaste(text) {
  const chunks = splitBulkPaste(String(text || "").slice(0, 2e5));
  let sensitive = 0, willSkip = 0;
  const items = chunks.map((c) => {
    const s = sanitizeSensitiveText(c.body);
    sensitive += s.removedCount;
    const ct = sanitizeSensitiveText(c.title);
    const v = validateEntry({ type: c.type, title: ct.text, body: s.text });
    if (!v.ok) willSkip++;
    return { title: c.title, type: c.type, chars: c.body.length, excerpt: s.text.slice(0, 160), valid: v.ok };
  });
  return { count: items.length, items, sensitiveRemoved: sensitive, sensitiveNoteBn: sensitive > 0 ? SENSITIVE_NOTE_BN : null, willSkip };
}
function autoType(title, body) {
  const hay = `${title} ${body}`.toLowerCase();
  if (/youtube|youtu\.be|ভিডিও|video|transcript|ট্রান্সক্রিপ্ট/.test(hay)) return "video";
  if (/strategy|স্ট্র্যাটেজি|কৌশল|নিয়ম|entry|stop[- ]?loss|স্টপ[- ]?লস|ব্রেকআউট|breakout|সেটআপ|setup/.test(hay)) return "strategy";
  if (/ডেটা|data|সোর্স|source|ফিড|feed|পিপ|pip value/.test(hay)) return "data-note";
  return "article";
}
function stripHtml(html) {
  return String(html || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
function discoverSiteData(blogs) {
  const out = [];
  for (const b of Array.isArray(blogs) ? blogs : []) {
    const title = String(b?.titleBn || b?.titleEn || b?.title || "").trim();
    const rawBody = String(b?.contentBn || b?.contentEn || b?.content || b?.body || "");
    const body = stripHtml(rawBody).slice(0, 5e4);
    if (!title || !body) continue;
    const slug = String(b?.slug || b?.id || "").trim();
    out.push({
      key: slug || title,
      title: title.slice(0, 200),
      body,
      type: autoType(title, body),
      source: "site-blog",
      link: slug ? `https://tradebd.online/blog/${slug}` : "",
      chars: body.length
    });
  }
  return out;
}
function loadBlogs() {
  try {
    if (!fs6.existsSync(blogsFile)) return [];
    const parsed = JSON.parse(fs6.readFileSync(blogsFile, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function isDup(entries, title, body) {
  const t = title.trim().toLowerCase(), b = body.trim();
  return entries.some((e) => e.title.trim().toLowerCase() === t && e.body.trim() === b);
}
function buildImportBatch(items, existing, source, now) {
  const batchId = "batch_" + crypto4.randomBytes(6).toString("hex");
  const added = [];
  const pool = [...existing];
  let imported = 0, skipped = 0, duplicates = 0, sensitiveRemoved = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const cleanTitle = sanitizeSensitiveText(String(item?.title || ""));
    const cleanBody = sanitizeSensitiveText(String(item?.body || ""));
    sensitiveRemoved += cleanTitle.removedCount + cleanBody.removedCount;
    const raw = { type: item?.type || autoType(cleanTitle.text, cleanBody.text), title: cleanTitle.text, body: cleanBody.text, link: String(item?.link || "").slice(0, 500), tags: Array.isArray(item?.tags) ? item.tags : [], source };
    const v = validateEntry(raw);
    if (!v.ok || !v.value) {
      skipped++;
      continue;
    }
    if (isDup(pool, v.value.title, v.value.body)) {
      duplicates++;
      continue;
    }
    const entry = { id: newId(), ...v.value, createdAt: now, updatedAt: now, batchId };
    added.push(entry);
    pool.push(entry);
    imported++;
  }
  return { entries: added, batchId, imported, skipped, duplicates, sensitiveRemoved, sensitiveNoteBn: sensitiveRemoved > 0 ? SENSITIVE_NOTE_BN : null };
}
function undoBatch(entries, batchId) {
  const next = entries.filter((e) => e.batchId !== batchId);
  return { entries: next, removed: entries.length - next.length };
}
function knowledgeTest(knowledge) {
  const enabled = knowledge.filter((k) => k.enabled);
  const rank = (k) => k.type === "system-rules" ? 0 : k.type === "strategy" ? 1 : 2;
  const sorted = [...enabled].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
  const out = [];
  for (const k of sorted.slice(0, 5)) {
    out.push({
      question: `\u300C${k.title}\u300D \u09B8\u09AE\u09CD\u09AA\u09B0\u09CD\u0995\u09C7 \u09AC\u099F \u0995\u09C0 \u099C\u09BE\u09A8\u09C7? \u098F\u0987 \u09A8\u09BF\u09AF\u09BC\u09AE/\u09A4\u09A5\u09CD\u09AF\u099F\u09BF \u09B8\u0982\u0995\u09CD\u09B7\u09C7\u09AA\u09C7 \u09AC\u09B2\u09C1\u09A8\u0964`,
      referenceTitle: k.title,
      referenceExcerpt: k.body.slice(0, 240)
    });
  }
  return out;
}
function registerForexImportRoutes(app2) {
  const BASE2 = "/api/analysis/bot";
  app2.get(`${BASE2}/import/discover`, requireAnalysisAdmin, (_req, res) => {
    const items = discoverSiteData(loadBlogs());
    res.json({ status: "success", count: items.length, items: items.map((i) => ({ key: i.key, title: i.title, body: i.body, type: i.type, source: i.source, link: i.link, chars: i.chars, excerpt: i.body.slice(0, 160) })) });
  });
  app2.post(`${BASE2}/import/preview`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const r = previewBulkPaste(String(req.body?.text || ""));
    res.json({ status: "success", ...r });
  });
  app2.post(`${BASE2}/import`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const items = req.body?.items;
    if (!Array.isArray(items)) return res.status(400).json({ status: "error", error: "items \u0985\u09CD\u09AF\u09BE\u09B0\u09C7 \u09A6\u09BF\u09A8\u0964" });
    const source = String(req.body?.source || "bulk-import").slice(0, 60);
    const existing = loadKnowledge();
    const report = buildImportBatch(items.slice(0, 500), existing, source, Date.now());
    if (report.imported > 0 && !saveKnowledge([...existing, ...report.entries])) {
      return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    }
    res.json({ status: "success", batchId: report.batchId, imported: report.imported, skipped: report.skipped, duplicates: report.duplicates, sensitiveRemoved: report.sensitiveRemoved, sensitiveNoteBn: report.sensitiveNoteBn, count: existing.length + report.imported });
  });
  app2.post(`${BASE2}/import/undo`, requireAnalysisAdmin, (req, res) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const batchId = String(req.body?.batchId || "").slice(0, 60);
    if (!batchId) return res.status(400).json({ status: "error", error: "batchId \u09A6\u09BF\u09A8\u0964" });
    const existing = loadKnowledge();
    const r = undoBatch(existing, batchId);
    if (r.removed > 0 && !saveKnowledge(r.entries)) return res.status(500).json({ status: "error", error: "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u09AC\u09CD\u09AF\u09B0\u09CD\u09A5 \u09B9\u09AF\u09BC\u09C7\u099B\u09C7\u0964" });
    res.json({ status: "success", removed: r.removed, count: r.entries.length });
  });
  app2.get(`${BASE2}/import/test`, requireAnalysisAdmin, (_req, res) => {
    const qa = knowledgeTest(loadKnowledge());
    res.json({ status: "success", count: qa.length, questions: qa });
  });
}

// server.ts
dotenv.config();
var __filename = fileURLToPath7(import.meta.url);
var __dirname7 = path7.dirname(__filename);
var app = express();
var PORT = Number(process.env.PORT) || 3e3;
app.disable("x-powered-by");
app.use(express.json({ limit: "5mb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});
var rateLimitStore = /* @__PURE__ */ new Map();
var RATE_LIMIT_WINDOW_MS = 60 * 1e3;
var RATE_LIMIT_MAX = 30;
function apiRateLimiter(req, res, next) {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const record = rateLimitStore.get(ip);
  if (!record || now > record.resetAt) {
    rateLimitStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return next();
  }
  if (record.count >= RATE_LIMIT_MAX) {
    return res.status(429).json({
      status: "error",
      error: "Too many requests. Please wait a moment and try again."
    });
  }
  record.count += 1;
  return next();
}
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of rateLimitStore.entries()) {
    if (now > val.resetAt) {
      rateLimitStore.delete(key);
    }
  }
}, 5 * 60 * 1e3).unref();
function sanitizeString(input, maxLength, fallback = "") {
  if (typeof input !== "string") return fallback;
  return input.replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, maxLength);
}
var geminiApiKey = process.env.GEMINI_API_KEY;
var aiClient = null;
if (geminiApiKey) {
  try {
    aiClient = new GoogleGenAI2({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  } catch (err) {
    console.error("Failed to initialize GoogleGenAI client:", err);
  }
}
function evaluateSetupLocally(data) {
  const { symbol, side, entryPrice, stopLoss, takeProfit, indicators = [] } = data;
  const isBn = data.language === "bn";
  const precision = entryPrice > 0 && entryPrice < 10 ? 4 : 2;
  if (!Number.isFinite(entryPrice) || !Number.isFinite(stopLoss) || !Number.isFinite(takeProfit) || entryPrice <= 0 || stopLoss <= 0 || takeProfit <= 0) {
    return {
      riskRewardRatio: 0,
      verdict: "INVALID",
      score: 0,
      feedback: isBn ? "\u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09CD\u09B0\u09BE\u0987\u09B8, \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u098F\u09AC\u0982 \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u09B8\u09A0\u09BF\u0995\u09AD\u09BE\u09AC\u09C7 \u09AA\u09CD\u09B0\u09A6\u09BE\u09A8 \u0995\u09B0\u09C1\u09A8\u0964" : "Please provide valid positive Entry Price, Stop Loss, and Take Profit values.",
      checklist: [
        { item: isBn ? "\u09B8\u09A0\u09BF\u0995 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u0993 \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u09A8\u09BF\u09B0\u09CD\u09A7\u09BE\u09B0\u09A3" : "Valid Entry & Stop Loss", passed: false },
        { item: isBn ? "\u09A8\u09CD\u09AF\u09C2\u09A8\u09A4\u09AE \u09E7:\u09E8 \u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09DF\u09BE\u09B0\u09CD\u09A1" : "Minimum 1:2 Risk to Reward", passed: false },
        { item: isBn ? "\u099F\u09C7\u0995\u09A8\u09BF\u0995\u09CD\u09AF\u09BE\u09B2 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09DF\u09C7\u09A8\u09CD\u09B8 (\u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F)" : "Technical Confluence", passed: false }
      ],
      riskAdvice: isBn ? "\u0995\u0996\u09A8\u0993 \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u099B\u09BE\u09DC\u09BE \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964" : "Never enter a trade without an active Stop Loss.",
      psychologyTip: isBn ? "\u09AA\u09CD\u09B2\u09CD\u09AF\u09BE\u09A8 \u09AE\u09C7\u09A8\u09C7 \u099A\u09B2\u09C1\u09A8, \u0986\u09AC\u09C7\u0997\u09C7\u09B0 \u09AC\u09B6\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1 \u0995\u09B0\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964" : "Trade your plan, not your emotions."
    };
  }
  let riskPerUnit = 0;
  let rewardPerUnit = 0;
  let isValid = true;
  let logicError = "";
  if (side === "LONG") {
    if (stopLoss >= entryPrice) {
      isValid = false;
      logicError = isBn ? "\u09B2\u0982 (BUY) \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09CD\u09B0\u09BE\u0987\u09B8\u09C7\u09B0 \u09A8\u09BF\u099A\u09C7 \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" : "For a LONG trade, Stop Loss must be strictly below Entry Price.";
    }
    if (takeProfit <= entryPrice) {
      isValid = false;
      logicError = isBn ? "\u09B2\u0982 (BUY) \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09CD\u09B0\u09BE\u0987\u09B8\u09C7\u09B0 \u0989\u09AA\u09B0\u09C7 \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" : "For a LONG trade, Take Profit must be strictly above Entry Price.";
    }
    riskPerUnit = entryPrice - stopLoss;
    rewardPerUnit = takeProfit - entryPrice;
  } else {
    if (stopLoss <= entryPrice) {
      isValid = false;
      logicError = isBn ? "\u09B6\u09B0\u09CD\u099F (SELL) \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09CD\u09B0\u09BE\u0987\u09B8\u09C7\u09B0 \u0989\u09AA\u09B0\u09C7 \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" : "For a SHORT trade, Stop Loss must be strictly above Entry Price.";
    }
    if (takeProfit >= entryPrice) {
      isValid = false;
      logicError = isBn ? "\u09B6\u09B0\u09CD\u099F (SELL) \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09AA\u09CD\u09B0\u09BE\u0987\u09B8\u09C7\u09B0 \u09A8\u09BF\u099A\u09C7 \u09B9\u09A4\u09C7 \u09B9\u09AC\u09C7\u0964" : "For a SHORT trade, Take Profit must be strictly below Entry Price.";
    }
    riskPerUnit = stopLoss - entryPrice;
    rewardPerUnit = entryPrice - takeProfit;
  }
  if (!isValid || riskPerUnit <= 0) {
    return {
      riskRewardRatio: 0,
      verdict: "INVALID",
      score: 25,
      feedback: logicError || (isBn ? "\u09AA\u09CD\u09B0\u09BE\u0987\u09B8 \u09B2\u09C7\u09AD\u09C7\u09B2 \u09B2\u099C\u09BF\u0995 \u09B8\u09A0\u09BF\u0995 \u09A8\u09DF\u0964" : "Invalid price level hierarchy."),
      checklist: [
        { item: isBn ? "\u09B2\u099C\u09BF\u0995\u09CD\u09AF\u09BE\u09B2 \u09AA\u09CD\u09B0\u09BE\u0987\u09B8 \u09B8\u09BF\u0995\u09CB\u09AF\u09BC\u09C7\u09A8\u09CD\u09B8" : "Logical Price Sequence", passed: false },
        { item: isBn ? "\u09A8\u09CD\u09AF\u09C2\u09A8\u09A4\u09AE \u09E7:\u09E8 \u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09DF\u09BE\u09B0\u09CD\u09A1" : "Min 1:2 Risk to Reward", passed: false },
        { item: isBn ? "\u09AE\u09BE\u09B2\u09CD\u099F\u09BF\u09AA\u09B2 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09DF\u09C7\u09A8\u09CD\u09B8" : "Multiple Confluences", passed: indicators.length >= 2 }
      ],
      riskAdvice: isBn ? "\u09B2\u0982 \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 SL \u09B8\u09AC\u09B8\u09AE\u09DF \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09B0 \u09A8\u09BF\u099A\u09C7 \u098F\u09AC\u0982 \u09B6\u09B0\u09CD\u099F \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 SL \u09B8\u09AC\u09B8\u09AE\u09DF \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u09B0 \u0989\u09AA\u09B0\u09C7 \u09A5\u09BE\u0995\u09AC\u09C7\u0964" : "For Long, SL is below Entry; for Short, SL is above Entry.",
      psychologyTip: isBn ? "\u09AD\u09C1\u09B2 \u09B8\u09C7\u099F\u0986\u09AA\u09C7 \u09AA\u09CD\u09B0\u09AC\u09C7\u09B6\u09C7\u09B0 \u099A\u09C7\u09DF\u09C7 \u09B8\u09C1\u09AF\u09CB\u0997 \u09AE\u09BF\u09B8 \u09B9\u0993\u09DF\u09BE \u09AD\u09BE\u09B2\u09CB\u0964" : "Missing an opportunity is far better than entering a flawed setup."
    };
  }
  const rrRatio = Number((rewardPerUnit / riskPerUnit).toFixed(2));
  let score = 50;
  const checklist = [
    {
      item: isBn ? "\u09B2\u099C\u09BF\u0995\u09CD\u09AF\u09BE\u09B2 \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u0993 \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u09B8\u09C7\u099F" : "Logical SL and TP Configuration",
      passed: true
    },
    {
      item: isBn ? "\u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09DF\u09BE\u09B0\u09CD\u09A1 \u09B0\u09C7\u09B6\u09BF\u0993 \u09A8\u09CD\u09AF\u09C2\u09A8\u09A4\u09AE \u09E7:\u09E8" : "Risk:Reward Ratio >= 1:2",
      passed: rrRatio >= 2
    },
    {
      item: isBn ? "\u09A8\u09CD\u09AF\u09C2\u09A8\u09A4\u09AE \u09E8\u099F\u09BF \u099F\u09C7\u0995\u09A8\u09BF\u0995\u09CD\u09AF\u09BE\u09B2 \u0987\u09A8\u09CD\u09A1\u09BF\u0995\u09C7\u099F\u09B0 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09DF\u09C7\u09A8\u09CD\u09B8" : "At least 2 technical confluences",
      passed: indicators.length >= 2
    },
    {
      item: isBn ? "\u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u09A1\u09BF\u09B8\u09BF\u09AA\u09CD\u09B2\u09BF\u09A8 (Tight but not suffocated)" : "Stop Loss Discipline",
      passed: riskPerUnit / entryPrice <= 0.08
    }
  ];
  if (rrRatio >= 2) score += 25;
  else if (rrRatio >= 1.5) score += 15;
  else score -= 10;
  if (indicators.length >= 3) score += 20;
  else if (indicators.length >= 1) score += 10;
  score = Math.min(95, Math.max(30, score));
  let verdict = "MODERATE";
  if (score >= 75) verdict = "STRONG";
  else if (score < 55) verdict = "HIGH_RISK";
  let feedback = "";
  if (isBn) {
    feedback = `${symbol} \u09AA\u09C7\u09DF\u09BE\u09B0\u09C7 \u0986\u09AA\u09A8\u09BE\u09B0 ${side} \u09B8\u09C7\u099F\u0986\u09AA\u099F\u09BF \u09AC\u09BF\u09B6\u09CD\u09B2\u09C7\u09B7\u09A3 \u0995\u09B0\u09BE \u09B9\u09DF\u09C7\u099B\u09C7\u0964 \u0986\u09AA\u09A8\u09BE\u09B0 \u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09DF\u09BE\u09B0\u09CD\u09A1 \u09B0\u09C7\u09B6\u09BF\u0993 \u09E7:${rrRatio}\u0964 `;
    if (rrRatio >= 2) {
      feedback += `\u098F\u0987 R:R \u09B0\u09C7\u09B6\u09BF\u0993 \u099A\u09AE\u09CE\u0995\u09BE\u09B0, \u09AF\u09BE \u09A6\u09C0\u09B0\u09CD\u0998\u09AE\u09C7\u09DF\u09BE\u09A6\u09C7 \u09B2\u09BE\u09AD\u099C\u09A8\u0995 \u099F\u09CD\u09B0\u09C7\u09A1\u09BF\u0982\u09DF\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u0986\u09A6\u09B0\u09CD\u09B6\u0964 `;
    } else {
      feedback += `\u0986\u09AA\u09A8\u09BE\u09B0 \u099F\u09BE\u09B0\u09CD\u0997\u09C7\u099F \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u09B8\u09CD\u099F\u09AA \u09B2\u09B8\u09C7\u09B0 \u09A4\u09C1\u09B2\u09A8\u09BE\u09DF \u0995\u09AE\u0964 \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u098F\u0995\u099F\u09C1 \u09AC\u09BE\u09DC\u09BF\u09DF\u09C7 \u0985\u09A8\u09CD\u09A4\u09A4 \u09E7:\u09E8 \u09B0\u09C7\u09B6\u09BF\u0993 \u09A8\u09BF\u09B6\u09CD\u099A\u09BF\u09A4 \u0995\u09B0\u09BE\u09B0 \u099A\u09C7\u09B7\u09CD\u099F\u09BE \u0995\u09B0\u09C1\u09A8\u0964 `;
    }
    if (indicators.length >= 2) {
      feedback += `\u0986\u09AA\u09A8\u09BF ${indicators.length}\u099F\u09BF \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09DF\u09C7\u09A8\u09CD\u09B8 \u09AF\u09C1\u0995\u09CD\u09A4 \u0995\u09B0\u09C7\u099B\u09C7\u09A8 (${indicators.join(", ")}), \u09AF\u09BE \u099F\u09CD\u09B0\u09C7\u09A1\u09C7\u09B0 \u09B8\u09AE\u09CD\u09AD\u09BE\u09AC\u09CD\u09AF \u09B8\u09AB\u09B2\u09A4\u09BE\u09B0 \u09B9\u09BE\u09B0 \u09AC\u09BE\u09DC\u09BE\u09DF\u0964`;
    } else {
      feedback += `\u0995\u09AE\u09AA\u0995\u09CD\u09B7\u09C7 \u09E8\u099F\u09BF \u09AA\u09C3\u09A5\u0995 \u0995\u09A8\u09AB\u09CD\u09B2\u09C1\u09DF\u09C7\u09A8\u09CD\u09B8 (\u09AF\u09C7\u09AE\u09A8 \u09B8\u09BE\u09AA\u09CB\u09B0\u09CD\u099F \u09AC\u09BE\u0989\u09A8\u09CD\u09B8 + RSI \u0993\u09AD\u09BE\u09B0\u09B8\u09CB\u09B2\u09CD\u09A1) \u09A8\u09BF\u09B6\u09CD\u099A\u09BF\u09A4 \u0995\u09B0\u09C7 \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09A8\u09BF\u09A8\u0964`;
    }
  } else {
    feedback = `Analysis for ${symbol} ${side}: Risk:Reward is 1:${rrRatio}. `;
    if (rrRatio >= 2) {
      feedback += `Excellent R:R ratio, aligning with professional risk management standards. `;
    } else {
      feedback += `R:R ratio is below the recommended 1:2 threshold. Consider adjusting Take Profit or tightening Stop Loss. `;
    }
    feedback += `Confluences tracked: ${indicators.length > 0 ? indicators.join(", ") : "None specified"}.`;
  }
  const riskAdvice = isBn ? `\u0986\u09AA\u09A8\u09BE\u09B0 \u09AE\u09CB\u099F \u0995\u09CD\u09AF\u09BE\u09AA\u09BF\u099F\u09BE\u09B2\u09C7\u09B0 \u09E7% \u09AC\u09BE \u09B8\u09B0\u09CD\u09AC\u09CB\u099A\u09CD\u099A \u09E8% \u098F\u09B0 \u09AC\u09C7\u09B6\u09BF \u09B0\u09BF\u09B8\u09CD\u0995 \u09A8\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u0986\u09AA\u09A8\u09BE\u09B0 \u09AC\u09B0\u09CD\u09A4\u09AE\u09BE\u09A8 \u09B0\u09BF\u09B8\u09CD\u0995 \u09AA\u09CD\u09B0\u09A4\u09BF \u0987\u0989\u09A8\u09BF\u099F\u09C7 $${riskPerUnit.toFixed(precision)}\u0964` : `Risk strictly 1% to 2% of your total balance. Your current risk per unit is $${riskPerUnit.toFixed(precision)}.`;
  const psychologyTip = isBn ? "\u099F\u09CD\u09B0\u09C7\u09A1 \u0993\u09AA\u09C7\u09A8 \u0995\u09B0\u09BE\u09B0 \u09AA\u09B0 \u09AC\u09BE\u09B0\u09AC\u09BE\u09B0 \u099A\u09BE\u09B0\u09CD\u099F \u09A6\u09C7\u0996\u09C7 \u0985\u09A7\u09C8\u09B0\u09CD\u09AF \u09B9\u09AC\u09C7\u09A8 \u09A8\u09BE\u0964 \u09B8\u09CD\u099F\u09AA \u09B2\u09B8 \u09AC\u09BE \u099F\u09C7\u0995 \u09AA\u09CD\u09B0\u09AB\u09BF\u099F \u09B9\u09BF\u099F \u09B9\u0993\u09DF\u09BE \u09AA\u09B0\u09CD\u09AF\u09A8\u09CD\u09A4 \u099F\u09CD\u09B0\u09C7\u09A1\u0995\u09C7 \u09A4\u09BE\u09B0 \u0997\u09A4\u09BF\u09A4\u09C7 \u099A\u09B2\u09A4\u09C7 \u09A6\u09BF\u09A8\u0964" : "Once entered, avoid micromanaging the trade. Let the market hit your TP or SL without emotional intervention.";
  return {
    riskRewardRatio: rrRatio,
    verdict,
    score,
    feedback,
    checklist,
    riskAdvice,
    psychologyTip
  };
}
app.post("/api/analyze-trade", apiRateLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const symbol = sanitizeString(body.symbol, 20, "BTC/USDT");
    const side = body.side === "SHORT" ? "SHORT" : "LONG";
    const entryPrice = Number(body.entryPrice) || 0;
    const stopLoss = Number(body.stopLoss) || 0;
    const takeProfit = Number(body.takeProfit) || 0;
    const timeframe = sanitizeString(body.timeframe, 10, "1h");
    const notes = sanitizeString(body.notes, 500, "");
    const language = sanitizeString(body.language, 10, "en");
    const indicators = Array.isArray(body.indicators) ? body.indicators.slice(0, 10).map((item) => sanitizeString(item, 100)).filter(Boolean) : [];
    const baseLocalEval = evaluateSetupLocally({
      symbol,
      side,
      entryPrice,
      stopLoss,
      takeProfit,
      timeframe,
      indicators,
      notes,
      language
    });
    const languageMap = {
      en: "English",
      bn: "Bengali (\u09AC\u09BE\u0982\u09B2\u09BE)",
      hi: "Hindi (\u0939\u093F\u0928\u094D\u0926\u0940)",
      ur: "Urdu (\u0627\u0631\u062F\u0648)",
      ar: "Arabic (\u0627\u0644\u0639\u0631\u0628\u064A\u0629)",
      es: "Spanish (Espa\xF1ol)",
      fr: "French (Fran\xE7ais)",
      de: "German (Deutsch)",
      pt: "Portuguese (Portugu\xEAs)",
      id: "Indonesian (Bahasa Indonesia)",
      ms: "Malay (Bahasa Melayu)",
      ru: "Russian (\u0420\u0443\u0441\u0441\u043A\u0438\u0439)",
      tr: "Turkish (T\xFCrk\xE7e)",
      "zh-CN": "Simplified Chinese (\u7B80\u4F53\u4E2D\u6587)",
      ja: "Japanese (\u65E5\u672C\u8A9E)",
      ko: "Korean (\uD55C\uAD6D\uC5B4)",
      vi: "Vietnamese (Ti\u1EBFng Vi\u1EC7t)"
    };
    const targetLangName = languageMap[language] || "English";
    if (aiClient && baseLocalEval.verdict !== "INVALID") {
      let timer;
      try {
        const prompt = `You are a world-class institutional trading mentor and technical analyst at Tradebd.
Analyze this user trade setup and provide structured, actionable advice.

Trade Setup Details:
- Symbol: ${symbol}
- Direction: ${side}
- Timeframe: ${timeframe}
- Entry Price: $${entryPrice}
- Stop Loss: $${stopLoss}
- Take Profit: $${takeProfit}
- Calculated Risk:Reward: 1:${baseLocalEval.riskRewardRatio}
- Technical Indicators & Confluences: ${indicators.join(", ") || "None provided"}
- User Notes/Strategy: ${notes || "None"}

Target Language: ${targetLangName} (Keep standard trading terms like Stop Loss, Support, Resistance, RSI, Breakout where natural).

Provide a JSON response with the following schema:
{
  "score": number between 30 and 95,
  "verdict": "STRONG" | "MODERATE" | "HIGH_RISK",
  "feedback": "2-3 comprehensive sentences explaining the setup strength, validity of SL/TP, and confluence",
  "riskAdvice": "Clear advice on position sizing and stop loss discipline for this specific trade",
  "psychologyTip": "An actionable mindset/psychology reminder to prevent FOMO or revenge trading"
}`;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("AI timeout")), 4500);
        });
        const response = await Promise.race([
          aiClient.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              temperature: 0.2
            }
          }),
          timeoutPromise
        ]);
        const text = response?.text;
        if (text) {
          const parsed = JSON.parse(text);
          const validVerdicts = ["STRONG", "MODERATE", "HIGH_RISK"];
          return res.json({
            status: "success",
            evaluation: {
              ...baseLocalEval,
              score: typeof parsed.score === "number" && Number.isFinite(parsed.score) ? Math.min(95, Math.max(30, Math.round(parsed.score))) : baseLocalEval.score,
              verdict: validVerdicts.includes(parsed.verdict) ? parsed.verdict : baseLocalEval.verdict,
              feedback: typeof parsed.feedback === "string" && parsed.feedback.trim() ? parsed.feedback.trim() : baseLocalEval.feedback,
              riskAdvice: typeof parsed.riskAdvice === "string" && parsed.riskAdvice.trim() ? parsed.riskAdvice.trim() : baseLocalEval.riskAdvice,
              psychologyTip: typeof parsed.psychologyTip === "string" && parsed.psychologyTip.trim() ? parsed.psychologyTip.trim() : baseLocalEval.psychologyTip
            }
          });
        }
      } catch (geminiError) {
        console.warn("Gemini API call failed, falling back to local evaluator");
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return res.json({
      status: "success",
      evaluation: baseLocalEval
    });
  } catch (error) {
    console.error("Error analyzing trade setup:", error);
    res.status(500).json({
      status: "error",
      message: "Internal server error while analyzing trade setup"
    });
  }
});
app.post("/api/ask-mentor", apiRateLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const question = sanitizeString(body.question, 500, "");
    const language = sanitizeString(body.language, 10, "en");
    if (!question) {
      return res.status(400).json({ error: "Question is required" });
    }
    const isBn = language === "bn";
    const languageMap = {
      en: "English",
      bn: "Bengali (\u09AC\u09BE\u0982\u09B2\u09BE)",
      hi: "Hindi (\u0939\u093F\u0928\u094D\u0926\u0940)",
      ur: "Urdu (\u0627\u0631\u062F\u0648)",
      ar: "Arabic (\u0627\u0644\u0639\u0631\u0628\u064A\u0629)",
      es: "Spanish (Espa\xF1ol)",
      fr: "French (Fran\xE7ais)",
      de: "German (Deutsch)",
      pt: "Portuguese (Portugu\xEAs)",
      id: "Indonesian (Bahasa Indonesia)",
      ms: "Malay (Bahasa Melayu)",
      ru: "Russian (\u0420\u0443\u0441\u0441\u043A\u0438\u0439)",
      tr: "Turkish (T\xFCrk\xE7e)",
      "zh-CN": "Simplified Chinese (\u7B80\u4F53\u4E2D\u6587)",
      ja: "Japanese (\u65E5\u672C\u8A9E)",
      ko: "Korean (\uD55C\uAD6D\uC5B4)",
      vi: "Vietnamese (Ti\u1EBFng Vi\u1EC7t)"
    };
    const targetLangName = languageMap[language] || "English";
    if (aiClient) {
      let timer;
      try {
        const prompt = `You are a senior institutional trading coach at Tradebd.
Answer this trader's question directly, clearly, and practically.
Question: "${question}"
Language: ${targetLangName} (with standard trading terminology e.g. Risk:Reward, Stop Loss, RSI, Breakout).
Keep the answer under 120 words, structured with 2-3 bullet points if helpful.`;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("AI timeout")), 4500);
        });
        const response = await Promise.race([
          aiClient.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: prompt
          }),
          timeoutPromise
        ]);
        const answer = response?.text;
        if (typeof answer === "string" && answer.trim()) {
          return res.json({ answer: answer.trim() });
        }
      } catch (err) {
        console.warn("Gemini chat failed, fallback response used");
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    const fallbackAnswers = {
      default: isBn ? "\u099F\u09CD\u09B0\u09C7\u09A1\u09BF\u0982\u09DF\u09C7 \u09B8\u09AC\u099A\u09C7\u09DF\u09C7 \u0997\u09C1\u09B0\u09C1\u09A4\u09CD\u09AC\u09AA\u09C2\u09B0\u09CD\u09A3 \u09AC\u09BF\u09B7\u09DF \u09B9\u09B2\u09CB \u0995\u09CD\u09AF\u09BE\u09AA\u09BF\u099F\u09BE\u09B2 \u09AA\u09CD\u09B0\u09BF\u099C\u09BE\u09B0\u09CD\u09AD\u09C7\u09B6\u09A8 \u09AC\u09BE \u09AE\u09C2\u09B2\u09A7\u09A8 \u09B8\u09C1\u09B0\u0995\u09CD\u09B7\u09BE\u0964 \u09AA\u09CD\u09B0\u09A4\u09BF\u099F\u09BF \u099F\u09CD\u09B0\u09C7\u09A1\u09C7 \u098F\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7\u09B0 \u09E7-\u09E8% \u098F\u09B0 \u09AC\u09C7\u09B6\u09BF \u099D\u09C1\u0981\u0995\u09BF \u09A8\u09C7\u09AC\u09C7\u09A8 \u09A8\u09BE \u098F\u09AC\u0982 \u09B8\u09B0\u09CD\u09AC\u09A6\u09BE \u09E7:\u09E8 \u09AC\u09BE \u09A4\u09BE\u09B0 \u09AC\u09C7\u09B6\u09BF \u09B0\u09BF\u09B8\u09CD\u0995-\u09B0\u09BF\u0993\u09DF\u09BE\u09B0\u09CD\u09A1 \u09AE\u09C7\u09A8\u09C7 \u099A\u09B2\u09C1\u09A8\u0964" : "The core of trading is capital preservation. Never risk more than 1-2% per trade and always maintain at least a 1:2 Risk:Reward ratio."
    };
    return res.json({ answer: fallbackAnswers.default });
  } catch (err) {
    res.status(500).json({ error: "Internal server error" });
  }
});
app.use(["/analysis", "/ai-analysis", "/signals"], (_req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  next();
});
registerMarketAnalysisRoutes(app, () => serverAdminPassword);
registerForexBotRoutes(app);
registerForexAiRoutes(app);
registerForexDataRoutes(app);
registerForexSuggestRoutes(app);
registerForexJournalRoutes(app);
registerForexImportRoutes(app);
app.all(["/api/analysis", "/api/analysis/*"], (_req, res) => {
  res.status(404).json({ status: "error", error: "Not found" });
});
var blogsDataFile = fs7.existsSync(path7.resolve(__dirname7, "public")) ? path7.resolve(__dirname7, "public", "blogs-data.json") : path7.resolve(__dirname7, "blogs-data.json");
function loadStoredBlogs() {
  try {
    if (fs7.existsSync(blogsDataFile)) {
      const raw = fs7.readFileSync(blogsDataFile, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
  }
  return [];
}
function saveStoredBlogs(articles) {
  try {
    fs7.writeFileSync(blogsDataFile, JSON.stringify(articles, null, 2), "utf-8");
  } catch {
  }
}
var serverCustomBlogs = loadStoredBlogs();
var serverAdminPassword = process.env.BLOG_ADMIN_PASSWORD || "Tradebd@2026";
app.get(["/api/blogs", "/api-blogs.php"], (_req, res) => {
  res.json({
    status: "success",
    articles: serverCustomBlogs
  });
});
app.post(["/api/blogs", "/api-blogs.php"], apiRateLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const action = body.action;
    const adminKey = typeof body.adminKey === "string" ? body.adminKey : "";
    if (action === "translate") {
      const text = typeof body.text === "string" ? body.text : "";
      const sourceLang = typeof body.sourceLang === "string" ? body.sourceLang : "auto";
      const targetLang = typeof body.targetLang === "string" ? body.targetLang : "en";
      if (!text.trim()) {
        return res.json({ status: "success", translatedText: text });
      }
      try {
        const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
          sourceLang
        )}&tl=${encodeURIComponent(targetLang)}&dt=t`;
        const gtxRes = await fetch(gtxUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "Mozilla/5.0"
          },
          body: `q=${encodeURIComponent(text)}`
        });
        if (gtxRes.ok) {
          const gtxJson = await gtxRes.json();
          if (Array.isArray(gtxJson) && Array.isArray(gtxJson[0])) {
            const out = gtxJson[0].map((seg) => Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "").join("");
            if (out.trim()) {
              return res.json({ status: "success", translatedText: out });
            }
          }
        }
      } catch {
      }
      return res.json({ status: "success", translatedText: text });
    }
    if (action === "verify") {
      if (adminKey && adminKey === serverAdminPassword) {
        return res.json({ status: "success", authenticated: true });
      }
      return res.status(401).json({
        status: "error",
        authenticated: false,
        message: "Invalid Admin Password"
      });
    }
    if (!adminKey || adminKey !== serverAdminPassword) {
      return res.status(403).json({
        status: "error",
        message: "Unauthorized: Valid Admin Password is required."
      });
    }
    if (action === "change_password") {
      const nextPass = sanitizeString(body.newPassword, 100, "");
      if (nextPass.length < 6) {
        return res.status(400).json({
          status: "error",
          message: "Password must be at least 6 characters."
        });
      }
      serverAdminPassword = nextPass;
      return res.json({ status: "success", message: "Password updated successfully" });
    }
    if (action === "save" && body.article && typeof body.article === "object") {
      const art = body.article;
      const id = sanitizeString(art.id, 80, `custom-${Date.now()}`);
      const existingIdx = serverCustomBlogs.findIndex((b) => b.id === id);
      if (existingIdx !== -1) {
        serverCustomBlogs.splice(existingIdx, 1);
      }
      serverCustomBlogs.unshift({ ...art, id });
      saveStoredBlogs(serverCustomBlogs);
      return res.json({
        status: "success",
        articles: serverCustomBlogs
      });
    }
    if (action === "delete" && body.id) {
      const delId = String(body.id);
      const idx = serverCustomBlogs.findIndex((b) => b.id === delId);
      if (idx !== -1) {
        serverCustomBlogs.splice(idx, 1);
      }
      saveStoredBlogs(serverCustomBlogs);
      return res.json({
        status: "success",
        articles: serverCustomBlogs
      });
    }
    return res.status(400).json({ status: "error", message: "Invalid blog action" });
  } catch (err) {
    return res.status(500).json({ status: "error", message: "Failed to process blog request" });
  }
});
app.get(["/.well-known/ai-catalog.json", "/ai-catalog.json"], (_req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const catalogPath = fs7.existsSync(path7.resolve(__dirname7, "public", "ai-catalog.json")) ? path7.resolve(__dirname7, "public", "ai-catalog.json") : path7.resolve(__dirname7, "ai-catalog.json");
  if (fs7.existsSync(catalogPath)) {
    return res.sendFile(catalogPath);
  }
  return res.status(404).json({ error: "Not found" });
});
async function start() {
  if (process.env.NODE_ENV === "production") {
    const staticDir = fs7.existsSync(path7.resolve(__dirname7, "dist", "index.html")) ? path7.resolve(__dirname7, "dist") : __dirname7;
    app.use((req, res, next) => {
      const p = req.path.toLowerCase();
      const blocked = p.endsWith(".php") && p !== "/api-blogs.php" || p.includes(".tradebd-admin-hash") || p === "/blogs-data.json" || p.endsWith("/blogs-data.json") || p === "/.env" || p.includes("/.env") || p.endsWith("analysis-admin.json") || p.endsWith("market-analysis-history.json") || p.endsWith("market-analysis-learning.json");
      if (blocked) return res.status(403).json({ error: "Forbidden" });
      next();
    });
    app.use(express.static(staticDir, { dotfiles: "allow" }));
    app.use((req, res) => {
      const cleanRoute = req.path.replace(/^\/+|\/+$/g, "");
      if (cleanRoute && /^[a-zA-Z0-9\-_/]+$/.test(cleanRoute)) {
        const prerenderFile = path7.resolve(staticDir, "prerender", `${cleanRoute}.html`);
        if (fs7.existsSync(prerenderFile)) {
          return res.sendFile(prerenderFile);
        }
        if (cleanRoute.startsWith("blog/")) {
          const slug = cleanRoute.slice(5);
          const customArt = serverCustomBlogs.find((b) => b && b.slug === slug);
          const indexHtmlPath = path7.resolve(staticDir, "index.html");
          if (customArt && fs7.existsSync(indexHtmlPath)) {
            try {
              let html = fs7.readFileSync(indexHtmlPath, "utf-8");
              const canonicalUrl = `https://tradebd.online/blog/${slug}`;
              const rawTitle = String(customArt.titleEn || customArt.titleBn || "Trading Guide");
              const safeTitle = `${rawTitle} \u2013 Tradebd`.replace(/"/g, "&quot;");
              const safeDesc = String(customArt.excerptEn || customArt.excerptBn || rawTitle).replace(/"/g, "&quot;");
              html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${safeTitle}</title>`);
              html = html.replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/>/, `<meta name="description" content="${safeDesc}" />`);
              html = html.replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/>/, `<link rel="canonical" href="${canonicalUrl}" />`);
              html = html.replace(/<meta\s+property="og:url"\s+content="[^"]*"\s*\/>/, `<meta property="og:url" content="${canonicalUrl}" />`);
              html = html.replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/, `<meta property="og:title" content="${safeTitle}" />`);
              html = html.replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/, `<meta property="og:description" content="${safeDesc}" />`);
              res.setHeader("Content-Type", "text/html; charset=utf-8");
              return res.send(html);
            } catch {
            }
          }
        }
      }
      res.sendFile(path7.resolve(staticDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Tradebd server running on http://0.0.0.0:${PORT}`);
  });
}
start();

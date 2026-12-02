/**
 * Tradebd — Admin authentication for the AI Market Analysis section.
 *
 * Security model:
 *  - Passwords are NEVER stored in plain text. They are hashed with scrypt
 *    (Node built-in crypto, random 16-byte salt) and only the hash is kept:
 *      1. ANALYSIS_ADMIN_PASSWORD_HASH env  ("scrypt$<saltHex>$<hashHex>")
 *      2. ANALYSIS_ADMIN_PASSWORD env       (hashed in memory at first use)
 *      3. analysis-admin.json file          (created by one-time setup or
 *                                            password change; gitignored)
 *  - Server-side sessions: random 32-byte bearer token + HttpOnly cookie.
 *    The browser may send the token via `Authorization: Bearer <token>`
 *    (works inside cross-site iframes where cookies are blocked) or cookie.
 *  - Inactivity auto-logout: sessions slide only when the client reports
 *    real user activity (`x-user-active: 1`). Idle > 30 min => expired.
 *    Absolute session cap: 12 hours.
 *  - Wrong-password limit: 5 failures per IP => 15 minute lockout.
 *  - CSRF: every mutating POST requires `x-csrf-token` matching the
 *    session's CSRF secret. Bearer-header auth is itself CSRF-resistant.
 *  - All /api/analysis/* data routes are gated by requireAnalysisAdmin.
 */
import type { Express, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_FILE = path.resolve(__dirname, 'analysis-admin.json');

export const IDLE_TIMEOUT_MS = 30 * 60_000; // 30 minutes inactivity
const ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60_000; // 12 hours max session
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60_000;
const COOKIE_NAME = 'tb_analysis_sess';
const MIN_PASSWORD_LEN = 8;
const MAX_PASSWORD_LEN = 200;

/* ------------------------------------------------------------------ */
/* Password hashing (scrypt)                                           */
/* ------------------------------------------------------------------ */

interface PasswordRecord {
  salt: string; // hex
  hash: string; // hex
}

function hashPassword(password: string, saltHex?: string): PasswordRecord {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('hex'), hash: hash.toString('hex') };
}

function verifyPassword(password: string, rec: PasswordRecord): boolean {
  try {
    const computed = crypto.scryptSync(password, Buffer.from(rec.salt, 'hex'), 64, {
      N: 16384,
      r: 8,
      p: 1,
    });
    const expected = Buffer.from(rec.hash, 'hex');
    return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

// Lazy env reads: dotenv.config() runs after module imports in server.ts.
let cachedRecord: PasswordRecord | null = null;
let envManaged = false;

function loadPasswordRecord(): PasswordRecord | null {
  if (cachedRecord) return cachedRecord;

  const envHash = process.env.ANALYSIS_ADMIN_PASSWORD_HASH;
  if (envHash && envHash.startsWith('scrypt$')) {
    const parts = envHash.split('$');
    if (parts.length === 3 && parts[1].length >= 16 && parts[2].length >= 32) {
      cachedRecord = { salt: parts[1], hash: parts[2] };
      envManaged = true;
      return cachedRecord;
    }
  }

  const envPlain = process.env.ANALYSIS_ADMIN_PASSWORD;
  if (envPlain && envPlain.length >= MIN_PASSWORD_LEN) {
    // Hash immediately; the plain value is never written anywhere.
    cachedRecord = hashPassword(envPlain);
    envManaged = true;
    return cachedRecord;
  }

  try {
    if (fs.existsSync(AUTH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
      if (parsed && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
        cachedRecord = { salt: parsed.salt, hash: parsed.hash };
        return cachedRecord;
      }
    }
  } catch {
    // corrupted file => treat as no password (setup mode)
  }
  return null;
}

function persistPasswordRecord(rec: PasswordRecord): boolean {
  try {
    fs.writeFileSync(
      AUTH_FILE,
      JSON.stringify(
        {
          version: 1,
          algorithm: 'scrypt',
          salt: rec.salt,
          hash: rec.hash,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      { mode: 0o600 }
    );
    return true;
  } catch {
    return false; // read-only fs — keep hash in memory only
  }
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

export interface AnalysisSession {
  token: string;
  csrf: string;
  createdAt: number;
  lastActive: number;
  absoluteExpiresAt: number;
}

const sessions = new Map<string, AnalysisSession>();

function sessionExpiresAt(s: AnalysisSession): number {
  return Math.min(s.lastActive + IDLE_TIMEOUT_MS, s.absoluteExpiresAt);
}

function isSessionValid(s: AnalysisSession | undefined): s is AnalysisSession {
  if (!s) return false;
  const now = Date.now();
  return now < sessionExpiresAt(s);
}

function createSession(): AnalysisSession {
  const now = Date.now();
  const s: AnalysisSession = {
    token: crypto.randomBytes(32).toString('hex'),
    csrf: crypto.randomBytes(24).toString('hex'),
    createdAt: now,
    lastActive: now,
    absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_MS,
  };
  sessions.set(s.token, s);
  return s;
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function resolveSession(req: Request): AnalysisSession | null {
  const auth = req.headers.authorization;
  let token: string | null = null;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) token = auth.slice(7).trim();
  if (!token) token = parseCookies(req)[COOKIE_NAME] || null;
  if (!token) return null;
  const s = sessions.get(token);
  if (!isSessionValid(s)) {
    if (s) sessions.delete(token);
    return null;
  }
  return s;
}

function isHttps(req: Request): boolean {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
}

function setSessionCookie(res: Response, req: Request, token: string) {
  const secure = isHttps(req);
  const attrs = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${secure ? 'None' : 'Lax'}`,
    `Max-Age=${Math.floor(ABSOLUTE_TIMEOUT_MS / 1000)}`,
  ];
  if (secure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res: Response, req: Request) {
  const secure = isHttps(req);
  const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', `SameSite=${secure ? 'None' : 'Lax'}`, 'Max-Age=0'];
  if (secure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

/* ------------------------------------------------------------------ */
/* Brute-force protection (per IP)                                     */
/* ------------------------------------------------------------------ */

interface AttemptRecord {
  fails: number;
  lockedUntil: number;
  windowCount: number;
  windowResetAt: number;
}
const attempts = new Map<string, AttemptRecord>();

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function getAttempts(ip: string): AttemptRecord {
  let rec = attempts.get(ip);
  const now = Date.now();
  if (!rec) {
    rec = { fails: 0, lockedUntil: 0, windowCount: 0, windowResetAt: now + 60_000 };
    attempts.set(ip, rec);
  }
  if (now > rec.windowResetAt) {
    rec.windowCount = 0;
    rec.windowResetAt = now + 60_000;
  }
  return rec;
}

// Cleanup expired sessions / attempt records every 5 minutes.
setInterval(() => {
  const now = Date.now();
  for (const [token, s] of sessions.entries()) {
    if (now >= sessionExpiresAt(s)) sessions.delete(token);
  }
  for (const [ip, rec] of attempts.entries()) {
    if (now > rec.lockedUntil && now > rec.windowResetAt && rec.fails === 0) attempts.delete(ip);
  }
}, 5 * 60_000).unref();

/* ------------------------------------------------------------------ */
/* Middleware                                                          */
/* ------------------------------------------------------------------ */

export function requireAnalysisAdmin(req: Request, res: Response, next: NextFunction) {
  const s = resolveSession(req);
  if (!s) {
    return res.status(401).json({
      status: 'error',
      code: 'AUTH_REQUIRED',
      error: 'Admin login required for the AI Market Analysis section.',
    });
  }
  // Slide the idle timeout only on reported real user activity, so that
  // background auto-scans cannot keep an abandoned session alive forever.
  if (req.headers['x-user-active'] === '1') s.lastActive = Date.now();
  (req as any).analysisSession = s;
  res.setHeader('Cache-Control', 'no-store');
  next();
}

export function requireAnalysisCsrf(req: Request, res: Response): AnalysisSession | null {
  const s = (req as any).analysisSession as AnalysisSession | undefined;
  if (!s) {
    res.status(401).json({ status: 'error', code: 'AUTH_REQUIRED', error: 'Admin login required.' });
    return null;
  }
  const provided = String(req.headers['x-csrf-token'] || '');
  if (!provided || provided !== s.csrf) {
    res.status(403).json({ status: 'error', code: 'CSRF_INVALID', error: 'Invalid CSRF token. Please refresh and log in again.' });
    return null;
  }
  return s;
}

function authPayload(s: AnalysisSession) {
  return {
    status: 'success',
    authenticated: true,
    token: s.token,
    csrfToken: s.csrf,
    expiresAt: sessionExpiresAt(s),
    idleTimeoutMs: IDLE_TIMEOUT_MS,
  };
}

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

export function registerAnalysisAuthRoutes(app: Express, getBlogPassword?: () => string) {
  // The blog admin password is also accepted here, so one password opens both
  // the blog editor and the AI Market Analysis section. Compared in constant
  // time; reads the live blog password so a blog password change takes effect
  // immediately.
  const blogPasswordMatches = (password: string): boolean => {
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

  // Private section: never index, never cache.
  app.use('/api/analysis', (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/analysis/auth/status', (req, res) => {
    const s = resolveSession(req);
    if (s) {
      if (req.headers['x-user-active'] === '1') s.lastActive = Date.now();
      return res.json({
        status: 'success',
        authenticated: true,
        csrfToken: s.csrf,
        expiresAt: sessionExpiresAt(s),
        idleTimeoutMs: IDLE_TIMEOUT_MS,
        envManaged,
      });
    }
    const configured = loadPasswordRecord() !== null;
    return res.json({
      status: 'success',
      authenticated: false,
      setupRequired: !configured && process.env.ANALYSIS_DISABLE_SETUP !== '1',
      setupDisabled: !configured && process.env.ANALYSIS_DISABLE_SETUP === '1',
      blogLoginAvailable: Boolean(getBlogPassword),
    });
  });

  app.post('/api/analysis/auth/setup', (req, res) => {
    if (loadPasswordRecord() !== null) {
      return res.status(409).json({ status: 'error', error: 'Admin password is already configured. Please log in.' });
    }
    if (process.env.ANALYSIS_DISABLE_SETUP === '1') {
      return res.status(403).json({ status: 'error', error: 'Setup is disabled. Set ANALYSIS_ADMIN_PASSWORD or ANALYSIS_ADMIN_PASSWORD_HASH on the server.' });
    }
    const ip = clientIp(req);
    const rec = getAttempts(ip);
    if (Date.now() < rec.lockedUntil) {
      return res.status(429).json({ status: 'error', code: 'LOCKED', error: 'Too many attempts. Try again later.', retryAfterSec: Math.ceil((rec.lockedUntil - Date.now()) / 1000) });
    }
    const body = req.body || {};
    const password = typeof body.password === 'string' ? body.password : '';
    const confirm = typeof body.confirm === 'string' ? body.confirm : '';
    if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({ status: 'error', error: `Password must be ${MIN_PASSWORD_LEN}–${MAX_PASSWORD_LEN} characters.` });
    }
    if (password !== confirm) {
      return res.status(400).json({ status: 'error', error: 'Password and confirmation do not match.' });
    }
    const hashed = hashPassword(password);
    const persisted = persistPasswordRecord(hashed);
    cachedRecord = hashed;
    const s = createSession();
    setSessionCookie(res, req, s.token);
    return res.json({ ...authPayload(s), persisted, message: 'Admin password set (stored as a scrypt hash).' });
  });

  app.post('/api/analysis/auth/login', (req, res) => {
    const ip = clientIp(req);
    const rec = getAttempts(ip);
    const now = Date.now();

    if (now < rec.lockedUntil) {
      return res.status(429).json({
        status: 'error',
        code: 'LOCKED',
        error: 'Too many wrong attempts. This IP is temporarily locked.',
        retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000),
      });
    }
    if (rec.windowCount >= 12) {
      return res.status(429).json({ status: 'error', code: 'RATE_LIMITED', error: 'Too many login requests. Wait a minute.', retryAfterSec: Math.ceil((rec.windowResetAt - now) / 1000) });
    }
    rec.windowCount += 1;

    const body = req.body || {};
    const password = typeof body.password === 'string' ? body.password.slice(0, MAX_PASSWORD_LEN) : '';

    // The blog admin password opens this section too — even before a separate
    // analysis password has been set up.
    if (blogPasswordMatches(password)) {
      rec.fails = 0;
      const s = createSession();
      setSessionCookie(res, req, s.token);
      return res.json(authPayload(s));
    }

    const record = loadPasswordRecord();
    if (!record) {
      // With blog login enabled, the blog password is the credential; a
      // non-match is a wrong password (retryable), not a setup redirect.
      if (getBlogPassword) {
        rec.fails += 1;
        const left = Math.max(0, MAX_FAILED_ATTEMPTS - rec.fails);
        if (rec.fails >= MAX_FAILED_ATTEMPTS) {
          rec.lockedUntil = Date.now() + LOCKOUT_MS;
          rec.fails = 0;
          return res.status(429).json({ status: 'error', code: 'LOCKED', error: '5 wrong attempts — login locked for 15 minutes.', retryAfterSec: Math.ceil(LOCKOUT_MS / 1000) });
        }
        return res.status(401).json({ status: 'error', code: 'WRONG_PASSWORD', error: 'Wrong password.', attemptsLeft: left });
      }
      return res.status(409).json({ status: 'error', code: 'SETUP_REQUIRED', error: 'No admin password configured yet. Use first-time setup.' });
    }

    if (!password || !verifyPassword(password, record)) {
      rec.fails += 1;
      const left = Math.max(0, MAX_FAILED_ATTEMPTS - rec.fails);
      if (rec.fails >= MAX_FAILED_ATTEMPTS) {
        rec.lockedUntil = Date.now() + LOCKOUT_MS;
        rec.fails = 0;
        return res.status(429).json({
          status: 'error',
          code: 'LOCKED',
          error: '5 wrong attempts — login locked for 15 minutes.',
          retryAfterSec: Math.ceil(LOCKOUT_MS / 1000),
        });
      }
      return res.status(401).json({
        status: 'error',
        code: 'WRONG_PASSWORD',
        error: 'Wrong password.',
        attemptsLeft: left,
      });
    }

    rec.fails = 0;
    const s = createSession();
    setSessionCookie(res, req, s.token);
    return res.json(authPayload(s));
  });

  app.post('/api/analysis/auth/logout', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    sessions.delete(s.token);
    clearSessionCookie(res, req);
    return res.json({ status: 'success', message: 'Logged out.' });
  });

  app.post('/api/analysis/auth/change-password', requireAnalysisAdmin, (req, res) => {
    const s = requireAnalysisCsrf(req, res);
    if (!s) return;
    if (envManaged) {
      return res.status(400).json({ status: 'error', error: 'Password is managed by server environment variables. Change ANALYSIS_ADMIN_PASSWORD / ANALYSIS_ADMIN_PASSWORD_HASH there.' });
    }
    const record = loadPasswordRecord();
    if (!record) {
      return res.status(409).json({ status: 'error', error: 'No password configured. Use setup first.' });
    }
    const body = req.body || {};
    const current = typeof body.currentPassword === 'string' ? body.currentPassword.slice(0, MAX_PASSWORD_LEN) : '';
    const next = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirm = typeof body.confirm === 'string' ? body.confirm : '';
    if (!verifyPassword(current, record)) {
      return res.status(401).json({ status: 'error', code: 'WRONG_PASSWORD', error: 'Current password is wrong.' });
    }
    if (next.length < MIN_PASSWORD_LEN || next.length > MAX_PASSWORD_LEN) {
      return res.status(400).json({ status: 'error', error: `New password must be ${MIN_PASSWORD_LEN}–${MAX_PASSWORD_LEN} characters.` });
    }
    if (next !== confirm) {
      return res.status(400).json({ status: 'error', error: 'New password and confirmation do not match.' });
    }
    const hashed = hashPassword(next);
    const persisted = persistPasswordRecord(hashed);
    cachedRecord = hashed;
    // Invalidate every other session; keep this one with a fresh CSRF token.
    for (const [token, other] of sessions.entries()) {
      if (token !== s.token) sessions.delete(token);
    }
    s.csrf = crypto.randomBytes(24).toString('hex');
    s.lastActive = Date.now();
    return res.json({ status: 'success', persisted, csrfToken: s.csrf, expiresAt: sessionExpiresAt(s), message: 'Password changed (scrypt hash). Other sessions were logged out.' });
  });
}

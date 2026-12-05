import { useCallback, useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';

/**
 * Admin session hook for the AI Market Analysis section.
 *
 * - Bearer token + CSRF token live in sessionStorage (per-tab, cleared when
 *   the tab closes). The server also sets an HttpOnly cookie as a fallback.
 * - Every data request goes through authFetch, which attaches the token,
 *   the CSRF header (for POST) and `x-user-active: 1` when the user actually
 *   interacted within the last minute — so background auto-scans alone can
 *   never keep an abandoned session alive.
 * - A 15-second watchdog enforces the server expiry AND the client idle
 *   timeout (30 min without interaction => auto-logout).
 */

const KEY_TOKEN = 'tb_analysis_token';
const KEY_CSRF = 'tb_analysis_csrf';
const ACTIVITY_WINDOW_MS = 60_000;
const HEARTBEAT_EVERY_MS = 60_000;

type TFn = (bn: string, en: string) => string;

/**
 * Read a Response as JSON without throwing when the server sent an HTML error
 * page (404/500/SPA fallback). Returns parseError=true in that case so callers
 * can show the REAL cause instead of a generic "could not reach the server".
 */
async function readJsonSafe(res: Response): Promise<{ json: any; parseError: boolean }> {
  const text = await res.text();
  try {
    return { json: JSON.parse(text), parseError: false };
  } catch {
    return { json: null, parseError: true };
  }
}

/** A specific, actionable message when the API did not return JSON. */
function apiNotJsonMessage(res: Response, t: TFn): string {
  const s = res.status;
  if (s === 404)
    return t(
      'সার্ভার API খুঁজে পায়নি (HTTP 404)। সাধারণত .htaccess আপলোড হয়নি বা mod_rewrite বন্ধ। ব্রাউজারে api-analysis-health.php খুলে কারণ দেখুন।',
      'API not found (HTTP 404). Usually .htaccess was not uploaded or mod_rewrite is off. Open api-analysis-health.php in your browser to diagnose.'
    );
  if (s >= 500)
    return t(
      `সার্ভার ত্রুটি (HTTP ${s})। PHP সংস্করণ/এক্সটেনশন বা কোনো ফাইল নেই — এমন সমস্যা হতে পারে। api-analysis-health.php খুলে দেখুন।`,
      `Server error (HTTP ${s}). Possibly PHP version/extension or a missing file. Open api-analysis-health.php to diagnose.`
    );
  if (s === 403)
    return t(
      'সার্ভার অনুরোধটি আটকে দিয়েছে (HTTP 403)। হোস্টিং ফায়ারওয়াল (mod_security) হতে পারে। api-analysis-health.php দেখুন।',
      'Server blocked the request (HTTP 403). Possibly a hosting firewall (mod_security). Check api-analysis-health.php.'
    );
  return t(
    `সার্ভার JSON-এর বদলে অন্য উত্তর দিয়েছে (HTTP ${s})। সাধারণত রিরাইট/ডিপ্লয় সমস্যা। api-analysis-health.php খুলে দেখুন।`,
    `Server returned a non-JSON response (HTTP ${s}). Usually a rewrite/deploy issue. Open api-analysis-health.php to diagnose.`
  );
}

/** Message for a true network failure (fetch threw: offline, wrong domain, mixed content). */
function apiNetworkMessage(t: TFn): string {
  return t(
    'সার্ভারে পৌঁছানো যায়নি (নেটওয়ার্ক/ডোমেইন/SSL)। ইন্টারনেট ও ডোমেইন ঠিক আছে কি না দেখুন; তারপর api-analysis-health.php খুলুন।',
    'Could not reach the server (network/domain/SSL). Check your connection and domain, then open api-analysis-health.php.'
  );
}

export type AuthStatus = 'loading' | 'login' | 'setup' | 'setup-disabled' | 'authed';

export interface AnalysisAuth {
  status: AuthStatus;
  busy: boolean;
  error: string | null;
  notice: string | null;
  warn: string | null;
  attemptsLeft: number | null;
  lockedUntil: number | null;
  expiresAt: number | null;
  idleTimeoutMs: number;
  envManaged: boolean;
  /** The blog admin password is accepted as a login credential. */
  blogLoginAvailable: boolean;
  /** A separate analysis password can still be created (first-time setup). */
  setupAvailable: boolean;
  login: (password: string) => Promise<boolean>;
  setup: (password: string, confirm: string) => Promise<boolean>;
  logout: () => Promise<void>;
  changePassword: (current: string, next: string, confirm: string) => Promise<{ ok: boolean; message: string }>;
  authFetch: (path: string, opts?: RequestInit) => Promise<Response>;
  clearError: () => void;
}

export function useAnalysisAuth(): AnalysisAuth {
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [status, setStatus] = useState<AuthStatus>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState(30 * 60_000);
  const [envManaged, setEnvManaged] = useState(false);
  const [blogLoginAvailable, setBlogLoginAvailable] = useState(false);
  const [setupAvailable, setSetupAvailable] = useState(false);

  const tokenRef = useRef<string | null>(null);
  const csrfRef = useRef<string | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const lastHeartbeatRef = useRef<number>(0);
  const statusRef = useRef<AuthStatus>('loading');
  const expiresRef = useRef<number | null>(null);
  const idleRef = useRef<number>(30 * 60_000);
  statusRef.current = status;
  expiresRef.current = expiresAt;
  idleRef.current = idleTimeoutMs;

  const t = useCallback(
    (bn: string, en: string) => (isBn ? bn : en),
    [isBn]
  );

  const storeSession = useCallback((token: string | null, csrf: string | null, exp: number | null, idle?: number) => {
    tokenRef.current = token;
    csrfRef.current = csrf;
    try {
      if (token) sessionStorage.setItem(KEY_TOKEN, token);
      else sessionStorage.removeItem(KEY_TOKEN);
      if (csrf) sessionStorage.setItem(KEY_CSRF, csrf);
      else sessionStorage.removeItem(KEY_CSRF);
    } catch {
      // storage blocked — in-memory refs still work for this page view
    }
    setExpiresAt(exp);
    if (idle) setIdleTimeoutMs(idle);
  }, []);

  const expireSession = useCallback(
    (reason: 'expired' | 'idle') => {
      // Best-effort server-side logout; ignore failures.
      const token = tokenRef.current;
      const csrf = csrfRef.current;
      if (token && csrf) {
        fetch('/api/analysis/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-csrf-token': csrf },
          credentials: 'same-origin',
        }).catch(() => {});
      }
      storeSession(null, null, null);
      setNotice(
        reason === 'idle'
          ? t('৩০ মিনিট নিষ্ক্রিয় থাকায় অটো-লগআউট হয়েছে। আবার লগইন করুন।', 'Auto-logged out after 30 minutes of inactivity. Please log in again.')
          : t('সেশনের মেয়াদ শেষ — আবার লগইন করুন।', 'Session expired — please log in again.')
      );
      setError(null);
      setStatus('login');
    },
    [storeSession, t]
  );

  /* -------- initial status check -------- */
  useEffect(() => {
    (async () => {
      try {
        tokenRef.current = sessionStorage.getItem(KEY_TOKEN);
        csrfRef.current = sessionStorage.getItem(KEY_CSRF);
      } catch {
        // ignore
      }
      try {
        const headers: Record<string, string> = {};
        if (tokenRef.current) headers.Authorization = `Bearer ${tokenRef.current}`;
        const res = await fetch('/api/analysis/auth/status', { headers, credentials: 'same-origin' });
        const { json, parseError } = await readJsonSafe(res);
        if (parseError || !json) {
          setStatus('login');
          setNotice(apiNotJsonMessage(res, t));
          return;
        }
        if (json.authenticated) {
          storeSession(tokenRef.current, json.csrfToken || csrfRef.current, json.expiresAt ?? null, json.idleTimeoutMs);
          setEnvManaged(Boolean(json.envManaged));
          setStatus('authed');
        } else {
          storeSession(null, null, null);
          const blogOk = Boolean(json.blogLoginAvailable);
          setBlogLoginAvailable(blogOk);
          setSetupAvailable(Boolean(json.setupRequired));
          // When the blog password works, show the login form (it accepts the
          // blog password) instead of forcing first-time setup.
          setStatus(blogOk ? 'login' : json.setupRequired ? 'setup' : json.setupDisabled ? 'setup-disabled' : 'login');
        }
      } catch {
        setStatus('login');
        setNotice(apiNetworkMessage(t));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* -------- activity tracking -------- */
  useEffect(() => {
    const mark = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, mark));
  }, []);

  /* -------- watchdog: expiry + idle + heartbeat -------- */
  useEffect(() => {
    const timer = setInterval(async () => {
      if (statusRef.current !== 'authed') return;
      const now = Date.now();
      if (expiresRef.current && now >= expiresRef.current) {
        expireSession('expired');
        return;
      }
      if (now - lastActivityRef.current > idleRef.current) {
        expireSession('idle');
        return;
      }
      // Heartbeat: slide the server session only while the user is active.
      if (now - lastActivityRef.current < ACTIVITY_WINDOW_MS && now - lastHeartbeatRef.current > HEARTBEAT_EVERY_MS) {
        lastHeartbeatRef.current = now;
        try {
          const headers: Record<string, string> = { 'x-user-active': '1' };
          if (tokenRef.current) headers.Authorization = `Bearer ${tokenRef.current}`;
          const res = await fetch('/api/analysis/auth/status', { headers, credentials: 'same-origin' });
          const json = await res.json();
          if (json.authenticated) {
            if (json.csrfToken) {
              csrfRef.current = json.csrfToken;
              try {
                sessionStorage.setItem(KEY_CSRF, json.csrfToken);
              } catch {
                // ignore
              }
            }
            if (json.expiresAt) setExpiresAt(json.expiresAt);
          } else if (tokenRef.current) {
            expireSession('expired');
          }
        } catch {
          // network blip — next tick retries
        }
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [expireSession]);

  /* -------- authed fetch wrapper -------- */
  const authFetch = useCallback(
    async (path: string, opts: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(opts.headers || {});
      if (tokenRef.current) headers.set('Authorization', `Bearer ${tokenRef.current}`);
      if (Date.now() - lastActivityRef.current < ACTIVITY_WINDOW_MS) headers.set('x-user-active', '1');
      const method = (opts.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        if (csrfRef.current) headers.set('x-csrf-token', csrfRef.current);
        if (opts.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(path, { ...opts, headers, credentials: 'same-origin' });
      if (res.status === 401) {
        expireSession('expired');
        throw new Error('AUTH_REQUIRED');
      }
      return res;
    },
    [expireSession]
  );

  /* -------- login / setup / logout / change password -------- */
  const login = useCallback(
    async (password: string): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/analysis/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }),
          credentials: 'same-origin',
        });
        const { json, parseError } = await readJsonSafe(res);
        if (parseError || !json) {
          setError(apiNotJsonMessage(res, t));
          return false;
        }
        if (res.ok && json.token) {
          storeSession(json.token, json.csrfToken, json.expiresAt ?? null, json.idleTimeoutMs);
          lastActivityRef.current = Date.now();
          setNotice(null);
          setAttemptsLeft(null);
          setLockedUntil(null);
          setStatus('authed');
          return true;
        }
        if (res.status === 429) {
          setLockedUntil(Date.now() + (json.retryAfterSec || 900) * 1000);
          setError(json.error || t('অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।', 'Too many attempts. Try again later.'));
        } else if (json.code === 'SETUP_REQUIRED') {
          setStatus('setup');
        } else {
          setError(json.error || t('লগইন ব্যর্থ হয়েছে।', 'Login failed.'));
          setAttemptsLeft(typeof json.attemptsLeft === 'number' ? json.attemptsLeft : null);
        }
        return false;
      } catch {
        setError(apiNetworkMessage(t));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [storeSession, t]
  );

  const setup = useCallback(
    async (password: string, confirm: string): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/analysis/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password, confirm }),
          credentials: 'same-origin',
        });
        const { json, parseError } = await readJsonSafe(res);
        if (parseError || !json) {
          setError(apiNotJsonMessage(res, t));
          return false;
        }
        if (res.ok && json.token) {
          storeSession(json.token, json.csrfToken, json.expiresAt ?? null, json.idleTimeoutMs);
          lastActivityRef.current = Date.now();
          setNotice(null);
          setWarn(
            json.persisted === false
              ? t('সতর্কতা: সার্ভার ফাইলসিস্টেম read-only — পাসওয়ার্ড শুধু মেমোরিতে আছে, সার্ভার রিস্টার্টে আবার সেটআপ লাগবে।', 'Warning: server filesystem is read-only — the password lives in memory only and setup will be required again after a restart.')
              : null
          );
          setStatus('authed');
          return true;
        }
        if (res.status === 409) {
          setStatus('login');
          setNotice(t('পাসওয়ার্ড ইতিমধ্যে সেট করা আছে — লগইন করুন।', 'A password is already configured — please log in.'));
        } else if (res.status === 429) {
          setLockedUntil(Date.now() + (json.retryAfterSec || 900) * 1000);
          setError(json.error || t('অনেকবার চেষ্টা করা হয়েছে।', 'Too many attempts.'));
        } else {
          setError(json.error || t('সেটআপ ব্যর্থ হয়েছে।', 'Setup failed.'));
        }
        return false;
      } catch {
        setError(apiNetworkMessage(t));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [storeSession, t]
  );

  const logout = useCallback(async () => {
    try {
      await authFetch('/api/analysis/auth/logout', { method: 'POST' });
    } catch {
      // even if the call fails, drop the client session
    }
    storeSession(null, null, null);
    setNotice(t('লগআউট হয়েছে।', 'Logged out.'));
    setStatus('login');
  }, [authFetch, storeSession, t]);

  const changePassword = useCallback(
    async (current: string, next: string, confirm: string): Promise<{ ok: boolean; message: string }> => {
      try {
        const res = await authFetch('/api/analysis/auth/change-password', {
          method: 'POST',
          body: JSON.stringify({ currentPassword: current, newPassword: next, confirm }),
        });
        const json = await res.json();
        if (res.ok && json.status === 'success') {
          if (json.csrfToken) {
            csrfRef.current = json.csrfToken;
            try {
              sessionStorage.setItem(KEY_CSRF, json.csrfToken);
            } catch {
              // ignore
            }
          }
          if (json.expiresAt) setExpiresAt(json.expiresAt);
          return { ok: true, message: json.message || t('পাসওয়ার্ড পরিবর্তন হয়েছে।', 'Password changed.') };
        }
        return { ok: false, message: json.error || t('পাসওয়ার্ড পরিবর্তন ব্যর্থ।', 'Password change failed.') };
      } catch (err: any) {
        if (err?.message === 'AUTH_REQUIRED') {
          return { ok: false, message: t('সেশন শেষ — আবার লগইন করুন।', 'Session expired — log in again.') };
        }
        return { ok: false, message: t('সার্ভারে সংযোগ করা যায়নি।', 'Could not reach the server.') };
      }
    },
    [authFetch, t]
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    status,
    busy,
    error,
    notice,
    warn,
    attemptsLeft,
    lockedUntil,
    expiresAt,
    idleTimeoutMs,
    envManaged,
    blogLoginAvailable,
    setupAvailable,
    login,
    setup,
    logout,
    changePassword,
    authFetch,
    clearError,
  };
}

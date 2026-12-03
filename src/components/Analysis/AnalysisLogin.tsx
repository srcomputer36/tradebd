import React, { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, ShieldCheck, KeyRound, AlertTriangle, LogIn, Loader2 } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { AnalysisAuth } from './useAnalysisAuth';

/**
 * Password gate for the admin-only AI Market Analysis section.
 * Modes: login, first-time setup (create password), setup-disabled hint.
 * Shows wrong-attempt counter and a live lockout countdown.
 */
export const AnalysisLogin: React.FC<{ auth: AnalysisAuth }> = ({ auth }) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [lockLeft, setLockLeft] = useState(0);
  const [setupView, setSetupView] = useState(false);

  const isSetup = auth.status === 'setup' || (setupView && auth.setupAvailable);
  const isDisabled = auth.status === 'setup-disabled';
  const blogLogin = auth.blogLoginAvailable && !isSetup;

  useEffect(() => {
    if (!auth.lockedUntil) {
      setLockLeft(0);
      return;
    }
    const tick = () => setLockLeft(Math.max(0, Math.ceil((auth.lockedUntil! - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [auth.lockedUntil]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (auth.busy || lockLeft > 0 || isDisabled) return;
    if (isSetup) {
      await auth.setup(password, confirm);
    } else {
      const ok = await auth.login(password);
      if (ok) setPassword('');
    }
  };

  const mm = Math.floor(lockLeft / 60);
  const ss = String(lockLeft % 60).padStart(2, '0');

  return (
    <div className="flex-1 flex items-center justify-center py-8 px-3">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b0f19] p-6 sm:p-8 shadow-2xl">
        <div className="flex flex-col items-center text-center gap-3 mb-6">
          <div className="w-14 h-14 rounded-2xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center">
            {isSetup ? <KeyRound className="w-7 h-7 text-cyan-300" /> : <Lock className="w-7 h-7 text-cyan-300" />}
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-100">
              {isSetup
                ? isBn
                  ? 'অ্যাডমিন পাসওয়ার্ড সেট করুন'
                  : 'Set Admin Password'
                : isBn
                  ? 'অ্যাডমিন লগইন'
                  : 'Admin Login'}
            </h1>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
              {isSetup
                ? isBn
                  ? 'এআই মার্কেট অ্যানালাইসিস সেকশনটি শুধু অ্যাডমিনের জন্য। প্রথমবার ব্যবহারের আগে একটি শক্তিশালী পাসওয়ার্ড সেট করুন (কমপক্ষে ৮ অক্ষর)। পাসওয়ার্ড সার্ভারে scrypt হ্যাশ হিসেবে সংরক্ষিত হয় — কখনো প্লেইন টেক্সটে নয়।'
                  : 'The AI Market Analysis section is admin-only. Before first use, set a strong password (min 8 characters). It is stored on the server as a scrypt hash — never in plain text.'
                : blogLogin
                  ? isBn
                    ? 'আপনার ব্লগ অ্যাডমিন পাসওয়ার্ড দিয়েই এখানে লগইন করুন — ব্লগ আর AI Market Analysis একই পাসওয়ার্ডে চলে।'
                    : 'Log in with your blog admin password — the blog and AI Market Analysis share the same password.'
                  : isBn
                    ? 'এই সেকশনটি পাসওয়ার্ড-সুরক্ষিত। অ্যাডমিন পাসওয়ার্ড দিয়ে লগইন করুন।'
                    : 'This section is password-protected. Log in with the admin password.'}
            </p>
          </div>
        </div>

        {auth.notice && (
          <div className="mb-4 rounded-lg border border-[#bcd8d8] bg-[#e3efef] px-3 py-2 text-[11px] text-[#0b5d66]">
            {auth.notice}
          </div>
        )}

        {isDisabled ? (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-[11px] text-amber-200 leading-relaxed">
            <AlertTriangle className="w-4 h-4 inline-block mr-1.5 -mt-0.5" />
            {isBn
              ? 'সেটআপ নিষ্ক্রিয়। সার্ভারের .env ফাইলে ANALYSIS_ADMIN_PASSWORD (বা ANALYSIS_ADMIN_PASSWORD_HASH) সেট করে সার্ভার রিস্টার্ট করুন, তারপর লগইন করুন।'
              : 'Setup is disabled. Set ANALYSIS_ADMIN_PASSWORD (or ANALYSIS_ADMIN_PASSWORD_HASH) in the server .env file, restart the server, then log in.'}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            {blogLogin && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                {isBn ? 'আপনার ব্লগ অ্যাডমিন পাসওয়ার্ড দিন' : 'Enter your blog admin password'}
              </div>
            )}
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-bold text-slate-300">
                {isSetup ? (isBn ? 'নতুন পাসওয়ার্ড' : 'New password') : isBn ? 'পাসওয়ার্ড' : 'Password'}
              </span>
              <div className="relative">
                <input
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (auth.error) auth.clearError();
                  }}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  minLength={isSetup ? 8 : undefined}
                  maxLength={200}
                  required
                  autoFocus
                  disabled={lockLeft > 0 || auth.busy}
                  className="w-full min-h-[42px] rounded-lg bg-slate-900 border border-slate-700 px-3.5 pr-11 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                  placeholder={isSetup ? (isBn ? 'কমপক্ষে ৮ অক্ষর' : 'At least 8 characters') : '••••••••'}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            {isSetup && (
              <label className="flex flex-col gap-1.5">
                <span className="text-[11px] font-bold text-slate-300">
                  {isBn ? 'পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm password'}
                </span>
                <input
                  type={show ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={200}
                  required
                  disabled={lockLeft > 0 || auth.busy}
                  className="w-full min-h-[42px] rounded-lg bg-slate-900 border border-slate-700 px-3.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                  placeholder={isBn ? 'আবার লিখুন' : 'Type it again'}
                />
              </label>
            )}

            {auth.error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                {auth.error}
                {auth.attemptsLeft != null && auth.attemptsLeft > 0 && (
                  <span className="block mt-0.5 text-rose-300/80">
                    {isBn ? `আর ${auth.attemptsLeft} বার ভুল হলে ১৫ মিনিট লক হবে।` : `${auth.attemptsLeft} more wrong attempt(s) before a 15-minute lock.`}
                  </span>
                )}
              </div>
            )}

            {lockLeft > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 font-mono">
                {isBn ? 'লকডাউন — আবার চেষ্টা করুন ' : 'Locked out — try again in '}
                {mm}:{ss}
              </div>
            )}

            <button
              type="submit"
              disabled={auth.busy || lockLeft > 0 || !password || (isSetup && !confirm)}
              className="mt-1 flex items-center justify-center gap-2 min-h-[44px] rounded-lg bg-cyan-400 text-slate-950 text-sm font-extrabold hover:bg-cyan-300 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {auth.busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isSetup ? (
                <ShieldCheck className="w-4 h-4" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              {isSetup ? (isBn ? 'পাসওয়ার্ড সেট করে শুরু করুন' : 'Set password & continue') : isBn ? 'লগইন' : 'Log in'}
            </button>

            {auth.blogLoginAvailable && auth.setupAvailable && (
              <button
                type="button"
                onClick={() => {
                  setSetupView((v) => !v);
                  setPassword('');
                  setConfirm('');
                  auth.clearError();
                }}
                className="text-[11px] text-cyan-300 hover:text-cyan-200 font-semibold cursor-pointer text-center mt-1"
              >
                {isSetup
                  ? isBn
                    ? '← ব্লগ পাসওয়ার্ড দিয়ে লগইনে ফিরুন'
                    : '← Back to blog-password login'
                  : isBn
                    ? 'অথবা আলাদা অ্যাডমিন পাসওয়ার্ড সেট করুন'
                    : 'Or set a separate admin password'}
              </button>
            )}
          </form>
        )}

        <div className="mt-5 pt-4 border-t border-slate-800 flex flex-col gap-1.5 text-[10px] text-slate-500">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            {isBn ? 'scrypt হ্যাশড পাসওয়ার্ড · সার্ভার-সাইড সেশন · CSRF সুরক্ষা' : 'scrypt-hashed password · server-side sessions · CSRF protection'}
          </span>
          <span className="flex items-center gap-1.5">
            <Lock className="w-3 h-3 text-cyan-400" />
            {isBn ? '৫ বার ভুল পাসওয়ার্ডে ১৫ মিনিট লক · ৩০ মিনিট নিষ্ক্রিয়তায় অটো-লগআউট' : '5 wrong attempts = 15-min lock · auto-logout after 30 min idle'}
          </span>
        </div>
      </div>
    </div>
  );
};

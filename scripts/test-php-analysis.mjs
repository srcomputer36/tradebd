/**
 * End-to-end test of the PHP AI Market Analysis backend using @php-wasm/node.
 * Mirrors the curl suite used for the Node backend, then compares the analyze
 * response shape against the live Node server on :3000.
 *
 * Run: node scripts/test-php-analysis.mjs
 * (requires: npm i --no-save --legacy-peer-deps @php-wasm/node)
 */
import { PHP, PHPRequestHandler } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import fs from 'fs';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${extra}`); }
}

const runtime = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } });
const php = new PHP(runtime);
php.mkdir('/www');
php.writeFile('/www/api-analysis.php', fs.readFileSync('public/api-analysis.php', 'utf8'));
php.writeFile('/www/analysis-engine.php', fs.readFileSync('public/analysis-engine.php', 'utf8'));

const handler = new PHPRequestHandler({
  php,
  documentRoot: '/www',
  absoluteUrl: 'http://localhost',
  cookieStore: false,
  rewriteRules: [{ match: /^\/api\/analysis(\/.*)?$/, replacement: '/api-analysis.php' }],
});

async function req(path, { method = 'GET', token, csrf, body, active } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (csrf) headers['x-csrf-token'] = csrf;
  if (active) headers['x-user-active'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await handler.request({ url: path, method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = JSON.parse(res.text); } catch { /* non-JSON */ }
  return { status: res.httpStatusCode, json, text: res.text, headers: res.headers };
}

const resetGuard = () => { try { php.unlink('/www/.tradebd-analysis-guard.php'); } catch { /* not created yet */ } };

console.log('--- auth ---');
let r = await req('/api/analysis/auth/status');
check('status unauth', r.status === 200 && r.json.authenticated === false && r.json.setupRequired === false && r.json.blogLoginAvailable === true, JSON.stringify(r.json));

r = await req('/api/analysis/assets');
check('assets gated (401 AUTH_REQUIRED)', r.status === 401 && r.json.code === 'AUTH_REQUIRED');

r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'wrong-password' } });
check('wrong password 401 + attemptsLeft 4', r.status === 401 && r.json.code === 'WRONG_PASSWORD' && r.json.attemptsLeft === 4, JSON.stringify(r.json));

r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
check('blog password login 200 + token + csrf', r.status === 200 && !!r.json.token && !!r.json.csrfToken && r.json.idleTimeoutMs === 1800000, JSON.stringify(r.json).slice(0, 200));
const token = r.json?.token, csrf = r.json?.csrfToken;
check('session cookie set', (r.headers['set-cookie'] || []).some(c => c.includes('tb_analysis_sess=') && c.includes('HttpOnly')));

r = await req('/api/analysis/auth/status', { token, active: true });
check('status authed + csrf matches', r.status === 200 && r.json.authenticated === true && r.json.csrfToken === csrf);

r = await req('/api/analysis/auth/setup', { method: 'POST', body: { password: 'whatever123', confirm: 'whatever123' } });
check('setup always 409 (password configured)', r.status === 409);

console.log('--- data ---');
r = await req('/api/analysis/assets', { token });
check('assets list', r.status === 200 && r.json.assets.length === 33 && r.json.timeframes.join(',') === '5m,15m,1h,4h,1d' && r.json.scanAssets.length === 7 && r.json.aiEnabled === false, JSON.stringify(r.json).slice(0, 150));
check('forex pairs expanded (28)', r.json.assets.filter(a => a.category === 'forex').length === 28, `got ${r.json.assets.filter(a => a.category === 'forex').length}`);
check('JPY precision 3', r.json.assets.find(a => a.id === 'usd-jpy').precision === 3 && r.json.assets.find(a => a.id === 'eur-usd').precision === 5);

r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h', { token });
const an = r.json?.analysis;
check('analyze 200', r.status === 200 && r.json.cached === false && !!an, JSON.stringify(r.json).slice(0, 200));
check('analyze shape', !!an && an.asset.id === 'btc-usdt' && an.timeframe === '1h' && an.candles.length === 180 && an.series.ema20.length === 180 && an.mtf.length === 5 && typeof an.nextCandleAt === 'number' && an.dataSource === 'simulated');
check('suggestion shape', !!an && ['BUY', 'SELL', 'NEUTRAL'].includes(an.suggestion.signal) && Array.isArray(an.suggestion.factors) && an.suggestion.factors.length > 0 && typeof an.suggestion.score === 'number' && typeof an.suggestion.reasonBn === 'string' && typeof an.suggestion.managementBn === 'string');
check('snapshot shape', !!an && typeof an.snapshot.price === 'number' && 'rsi' in an.snapshot && 'regime' in an.snapshot && 'session' in an.snapshot && 'fib' in an.snapshot && 'htf' in an.snapshot && Array.isArray(an.snapshot.levels));
check('advanced indicators present', !!an && 'stochK' in an.snapshot && 'stochD' in an.snapshot && 'divergence' in an.snapshot && 'donchian' in an.snapshot && 'pivots' in an.snapshot && an.snapshot.pivots && typeof an.snapshot.pivots.p === 'number' && typeof an.snapshot.pivots.r1 === 'number' && typeof an.snapshot.pivots.s1 === 'number');
check('supertrend + vwap present', !!an && an.snapshot.supertrend && ['UP', 'DOWN'].includes(an.snapshot.supertrend.direction) && typeof an.snapshot.supertrend.value === 'number' && typeof an.snapshot.vwap === 'number');
check('setup checklist + plain summary', !!an && Array.isArray(an.suggestion.checks) && an.suggestion.checks.length === 6 && an.suggestion.checks.every(c => typeof c.ok === 'boolean' && typeof c.labelBn === 'string') && typeof an.suggestion.plainBn === 'string' && an.suggestion.plainBn.length > 10 && typeof an.suggestion.plainEn === 'string');

r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h', { token });
check('analyze cached on 2nd call', r.status === 200 && r.json.cached === true);

r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h&force=1', { token });
check('force within 30s still cached', r.status === 200 && r.json.cached === true);

r = await req('/api/analysis/analyze?asset=nope&tf=1h', { token });
check('unknown asset 400', r.status === 400);
r = await req('/api/analysis/analyze?asset=btc-usdt&tf=9z', { token });
check('bad timeframe 400', r.status === 400);

r = await req('/api/analysis/scan?tf=1h', { token });
check('scan watchlist 7 items', r.status === 200 && r.json.items.length === 7 && r.json.items.every(i => i.asset && typeof i.score === 'number' && typeof i.reasonBn === 'string'), JSON.stringify(r.json).slice(0, 150));

r = await req('/api/analysis/scan?tf=1h&category=forex', { token });
check('scan forex 28 items', r.status === 200 && r.json.items.length === 28 && r.json.items.every(i => i.asset.category === 'forex'), `got ${r.json.items?.length}`);
r = await req('/api/analysis/scan?tf=1h&category=crypto', { token });
check('scan crypto 5 items', r.status === 200 && r.json.items.length === 5 && r.json.items.every(i => i.asset.category === 'crypto'), `got ${r.json.items?.length}`);

r = await req('/api/analysis/history', { token });
check('history + performance', r.status === 200 && Array.isArray(r.json.history) && r.json.history.length >= 6 && r.json.performance && typeof r.json.performance.totalSignals === 'number' && Array.isArray(r.json.performance.byConfidence));

r = await req('/api/analysis/performance', { token });
check('performance route', r.status === 200 && !!r.json.performance);

r = await req('/api/analysis/history/clear', { method: 'POST', token });
check('clear without csrf 403', r.status === 403 && r.json.code === 'CSRF_INVALID');
r = await req('/api/analysis/history/clear', { method: 'POST', token, csrf });
check('clear with csrf 200', r.status === 200);
r = await req('/api/analysis/history', { token });
check('history empty after clear', r.status === 200 && r.json.history.length === 0 && r.json.performance.totalSignals === 0);

console.log('--- change password (shared with blog) ---');
r = await req('/api/analysis/auth/change-password', { method: 'POST', token, csrf, body: { currentPassword: 'nope-nope', newPassword: 'NewPass@2026', confirm: 'NewPass@2026' } });
check('change with wrong current 401', r.status === 401 && r.json.code === 'WRONG_PASSWORD');

const otherLogin = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
const otherToken = otherLogin.json?.token;
r = await req('/api/analysis/auth/change-password', { method: 'POST', token, csrf, body: { currentPassword: 'Tradebd@2026', newPassword: 'NewPass@2026', confirm: 'NewPass@2026' } });
check('change password 200 + new csrf', r.status === 200 && r.json.persisted === true && !!r.json.csrfToken && r.json.csrfToken !== csrf, JSON.stringify(r.json).slice(0, 200));
const csrf2 = r.json?.csrfToken;
check('blog hash file written (shared password)', php.fileExists('/www/.tradebd-admin-hash.php'));

r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
check('old password rejected after change', r.status === 401);
r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'NewPass@2026' } });
check('new password login works', r.status === 200 && !!r.json.token);
const token2 = r.json?.token, csrf2b = r.json?.csrfToken;
r = await req('/api/analysis/auth/status', { token: otherToken });
check('other sessions invalidated after change', r.status === 200 && r.json.authenticated === false, JSON.stringify(r.json));
r = await req('/api/analysis/auth/status', { token });
check('changing session survives with rotated csrf', r.status === 200 && r.json.authenticated === true && r.json.csrfToken === csrf2);

r = await req('/api/analysis/auth/change-password', { method: 'POST', token: token2, csrf: csrf2b, body: { currentPassword: 'NewPass@2026', newPassword: 'Tradebd@2026', confirm: 'Tradebd@2026' } });
check('change back to default', r.status === 200);
const token3 = token2, csrf3 = r.json?.csrfToken;

console.log('--- logout / lockout / limits ---');
r = await req('/api/analysis/auth/logout', { method: 'POST', token: token3, csrf: csrf3 });
check('logout 200', r.status === 200);
r = await req('/api/analysis/auth/status', { token: token3 });
check('status unauth after logout', r.status === 200 && r.json.authenticated === false);

r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
check('default password works again', r.status === 200 && !!r.json.token);
const token4 = r.json?.token;

resetGuard();
let last = null;
for (let i = 0; i < 21; i++) last = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h', { token: token4 });
check('analyze rate limit 20/min -> 429', last.status === 429, `got ${last.status}`);

resetGuard();
const codes = [];
for (let i = 0; i < 5; i++) {
  const lr = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'bad-guess-' + i } });
  codes.push(lr.status);
  last = lr;
}
check('5 wrong -> 401x4 then 429 LOCKED', codes.join(',') === '401,401,401,401,429' && last.json.code === 'LOCKED' && last.json.retryAfterSec === 900, codes.join(',') + ' ' + JSON.stringify(last.json));
r = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
check('locked IP blocked even with right password', r.status === 429 && r.json.code === 'LOCKED');
resetGuard();

console.log('--- security ---');
r = await req('/.tradebd-analysis-sessions.php');
check('sessions file direct access 403', r.status === 403);
await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'recreate-guard' } });
r = await req('/.tradebd-analysis-guard.php');
check('guard file direct access 403', r.status === 403, `got ${r.status}`);
r = await req('/analysis-engine.php');
check('engine include direct access 403', r.status === 403);
r = await req('/api/analysis/unknown-route', { token: token4 });
check('unknown route 404', r.status === 404);
r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h');
check('analyze without token 401', r.status === 401);

console.log('--- Node parity (shape + math) ---');
try {
  const login = await fetch('http://localhost:3000/api/analysis/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Tradebd@2026' }),
  }).then(r => r.json());
  const bucketBefore = Math.floor(Date.now() / 300000);
  const nodeRes = await fetch('http://localhost:3000/api/analysis/analyze?asset=btc-usdt&tf=1h&force=1', {
    headers: { Authorization: `Bearer ${login.token}` },
  }).then(r => r.json());
  const phpRes = await req('/api/analysis/analyze?asset=eth-usdt&tf=4h', { token: token4 });
  const nodeRes2 = await fetch('http://localhost:3000/api/analysis/analyze?asset=eth-usdt&tf=4h&force=1', {
    headers: { Authorization: `Bearer ${login.token}` },
  }).then(r => r.json());
  const bucketAfter = Math.floor(Date.now() / 300000);

  const keyPaths = (obj, prefix = '') => {
    if (obj === null || typeof obj !== 'object') return [prefix];
    if (Array.isArray(obj)) return obj.length ? keyPaths(obj[0], prefix + '[]') : [prefix + '[]'];
    return Object.keys(obj).sort().flatMap(k => keyPaths(obj[k], prefix ? prefix + '.' + k : k));
  };
  const nodeKeys = new Set(keyPaths(nodeRes2.analysis));
  const phpKeys = new Set(keyPaths(phpRes.json.analysis));
  const missing = [...nodeKeys].filter(k => !phpKeys.has(k));
  const extra = [...phpKeys].filter(k => !nodeKeys.has(k));
  check('analyze key structure matches Node', missing.length === 0 && extra.length === 0, `missing: ${missing.join(', ')} extra: ${extra.join(', ')}`);

  if (bucketBefore === bucketAfter && nodeRes2.analysis.dataSource === 'simulated' && phpRes.json.analysis.dataSource === 'simulated') {
    const ns = nodeRes2.analysis.snapshot, ps = phpRes.json.analysis.snapshot;
    const close = (a, b, tol = 1e-6) => a === null && b === null || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a)));
    check('same simulated candles -> same price', close(ns.price, ps.price), `${ns.price} vs ${ps.price}`);
    check('RSI matches Node', close(ns.rsi, ps.rsi), `${ns.rsi} vs ${ps.rsi}`);
    check('ADX matches Node', close(ns.adx, ps.adx), `${ns.adx} vs ${ps.adx}`);
    check('ATR matches Node', close(ns.atr, ps.atr), `${ns.atr} vs ${ps.atr}`);
    check('Stochastic %K matches Node', close(ns.stochK, ps.stochK), `${ns.stochK} vs ${ps.stochK}`);
    check('Stochastic %D matches Node', close(ns.stochD, ps.stochD), `${ns.stochD} vs ${ps.stochD}`);
    check('pivot P matches Node', close(ns.pivots?.p, ps.pivots?.p), `${ns.pivots?.p} vs ${ps.pivots?.p}`);
    check('pivot R1 matches Node', close(ns.pivots?.r1, ps.pivots?.r1), `${ns.pivots?.r1} vs ${ps.pivots?.r1}`);
    check('donchian upper matches Node', close(ns.donchian?.upper, ps.donchian?.upper), `${ns.donchian?.upper} vs ${ps.donchian?.upper}`);
    check('divergence type matches Node', (ns.divergence?.type ?? null) === (ps.divergence?.type ?? null), `${ns.divergence?.type} vs ${ps.divergence?.type}`);
    check('supertrend value matches Node', close(ns.supertrend?.value, ps.supertrend?.value), `${ns.supertrend?.value} vs ${ps.supertrend?.value}`);
    check('supertrend direction matches Node', (ns.supertrend?.direction ?? null) === (ps.supertrend?.direction ?? null), `${ns.supertrend?.direction} vs ${ps.supertrend?.direction}`);
    check('VWAP matches Node', close(ns.vwap, ps.vwap), `${ns.vwap} vs ${ps.vwap}`);
    const nsg = nodeRes2.analysis.suggestion, psg = phpRes.json.analysis.suggestion;
    check('setup checklist matches Node', Array.isArray(nsg.checks) && Array.isArray(psg.checks) && nsg.checks.length === psg.checks.length && nsg.checks.every((c, i) => c.id === psg.checks[i].id && c.ok === psg.checks[i].ok), `${JSON.stringify(nsg.checks?.map(c=>c.id+':'+c.ok))} vs ${JSON.stringify(psg.checks?.map(c=>c.id+':'+c.ok))}`);
    check('plainBn matches Node', nsg.plainBn === psg.plainBn, `${nsg.plainBn} vs ${psg.plainBn}`);
    check('signal matches Node', nsg.signal === psg.signal, `${nsg.signal} vs ${psg.signal}`);
    check('score matches Node', nsg.score === psg.score, `${nsg.score} vs ${psg.score}`);
    check('stopLoss matches Node', close(nsg.stopLoss, psg.stopLoss), `${nsg.stopLoss} vs ${psg.stopLoss}`);
    check('reasonBn matches Node', nsg.reasonBn === psg.reasonBn);
  } else {
    console.log('  SKIP  numeric parity (5-min simulation bucket changed mid-test or live data)');
  }
} catch (e) {
  console.log('  SKIP  Node parity (Node server not reachable): ' + e.message);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

/**
 * End-to-end test of the PHP AI Market Analysis backend using @php-wasm/node.
 * Mirrors the curl suite used for the Node backend, then compares the analyze
 * response shape against an isolated Node test server on :3000 (opt-in).
 * RUN_NODE_PARITY=1 clears that server’s history: never use with real data.
 *
 * Run: node scripts/test-php-analysis.mjs
 * Dependencies are installed with npm ci (PHP-WASM is used only for local tests).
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
php.writeFile('/www/forex-bot-engine.php', fs.readFileSync('public/forex-bot-engine.php', 'utf8'));
php.writeFile('/www/ai-providers-engine.php', fs.readFileSync('public/ai-providers-engine.php', 'utf8'));
php.writeFile('/www/forex-data-engine.php', fs.readFileSync('public/forex-data-engine.php', 'utf8'));
php.writeFile('/www/forex-suggest-engine.php', fs.readFileSync('public/forex-suggest-engine.php', 'utf8'));
php.writeFile('/www/forex-journal-engine.php', fs.readFileSync('public/forex-journal-engine.php', 'utf8'));
php.writeFile('/www/forex-import-engine.php', fs.readFileSync('public/forex-import-engine.php', 'utf8'));
php.writeFile('/www/providers.json', fs.readFileSync('providers.json', 'utf8'));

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

console.log('--- partner settings ---');
r = await req('/api/analysis/partner');
check('partner hidden by default', r.status === 200 && r.json.partner.enabled === false && !r.json.partner.url);
r = await req('/api/analysis/partner/settings');
check('partner settings admin gated', r.status === 401);
const samplePartner = { enabled: true, name: 'Example Broker', url: 'https://broker.example/join?ref=123', promoCode: 'LEARN10' };
r = await req('/api/analysis/partner/settings', { method: 'POST', body: samplePartner });
check('partner writes require auth', r.status === 401);
r = await req('/api/analysis/partner/settings', { method: 'POST', token, body: samplePartner });
check('partner writes require CSRF', r.status === 403);
for (const url of ['javascript:alert(1)', 'http://broker.example', 'https://user:pass@broker.example']) {
  r = await req('/api/analysis/partner/settings', { method: 'POST', token, csrf, body: { ...samplePartner, url } });
  check('reject unsafe partner URL ' + url, r.status === 400);
}
r = await req('/api/analysis/partner/settings', { method: 'POST', token, csrf, body: { ...samplePartner, name: '' } });
check('enabled partner requires name', r.status === 400);
r = await req('/api/analysis/partner/settings', { method: 'POST', token, csrf, body: samplePartner });
check('admin saves partner and promo', r.status === 200 && r.json.partner.promoCode === 'LEARN10');
r = await req('/api/analysis/partner');
check('public partner includes exact URL and code', r.status === 200 && r.json.partner.url === samplePartner.url && r.json.partner.promoCode === samplePartner.promoCode);
r = await req('/api/analysis/partner/settings', { method: 'POST', token, csrf, body: { ...samplePartner, enabled: false } });
check('admin can disable partner', r.status === 200);
r = await req('/api/analysis/partner');
check('disabled partner not publicly exposed', r.json.partner.enabled === false && !r.json.partner.url && !r.json.partner.promoCode);
r = await req('/api/analysis/partner/settings', { token });
check('disabled config retained for admin', r.status === 200 && r.json.partner.url === samplePartner.url);
try { php.unlink('/www/.tradebd-partner.php'); } catch { /* no file */ }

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
check('dataQuality present + fresh simulated feed', !!an && an.snapshot.dataQuality && ['FRESH', 'DELAYED', 'STALE'].includes(an.snapshot.dataQuality.freshness) && an.snapshot.dataQuality.freshness === 'FRESH' && typeof an.snapshot.dataQuality.lastCandleAt === 'number' && typeof an.snapshot.dataQuality.ageMinutes === 'number' && typeof an.snapshot.dataQuality.gaps === 'number' && typeof an.snapshot.dataQuality.spike === 'boolean' && typeof an.snapshot.dataQuality.marketClosed === 'boolean', JSON.stringify(an?.snapshot?.dataQuality));
check('fundamental + sentiment pillars present', !!an && an.fundamental && an.fundamental.newsBlackout && typeof an.fundamental.newsBlackout.active === 'boolean' && 'currencyStrength' in an.fundamental && an.sentiment && 'fearGreed' in an.sentiment && 'risk' in an.sentiment, JSON.stringify({ f: an?.fundamental, s: an?.sentiment }));
check('setup checklist + plain summary', !!an && Array.isArray(an.suggestion.checks) && an.suggestion.checks.length === 6 && an.suggestion.checks.every(c => typeof c.ok === 'boolean' && typeof c.labelBn === 'string') && typeof an.suggestion.plainBn === 'string' && an.suggestion.plainBn.length > 10 && typeof an.suggestion.plainEn === 'string');
check('AI panel present (rules-only when no keys)', !!an && an.aiPanel && an.aiPanel.consensus === 'NONE' && Array.isArray(an.aiPanel.votes) && an.aiPanel.votes.length === 0 && ['rules', 'gemini', 'ai'].includes(an.engine), JSON.stringify(an?.aiPanel));
check('spec report present (§9): verdict + 9 strategies + risk + session + disclaimer', !!an && an.spec && ['TRADE', 'NO_TRADE'].includes(an.spec.verdict) && Array.isArray(an.spec.strategies) && an.spec.strategies.length === 9 && an.spec.risk && an.spec.session && an.spec.disclaimer === 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।', JSON.stringify(an?.spec?.verdict));
check('source integrity report present (§2)', !!an && an.source && ['OK', 'MISMATCH', 'INCOMPLETE', 'YAHOO_TF_BLOCK'].includes(an.source.verdict) && Array.isArray(an.source.messagesBn) && Array.isArray(an.source.sources), JSON.stringify(an?.source?.verdict));
check('demo data -> spec verdict NO_TRADE (no actionable trade on simulated)', !!an && an.dataSource === 'simulated' && an.spec.verdict === 'NO_TRADE', JSON.stringify({ ds: an?.dataSource, v: an?.spec?.verdict }));
check('demo data never surfaces a sweep observation', !!an && an.liquidityObservation === null);

r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h', { token });
check('analyze cached on 2nd call', r.status === 200 && r.json.cached === true);

r = await req('/api/analysis/analyze?asset=btc-usdt&tf=1h&force=1', { token });
check('force within 30s still cached', r.status === 200 && r.json.cached === true);

r = await req('/api/analysis/analyze?asset=nope&tf=1h', { token });
check('unknown asset 400', r.status === 400);
r = await req('/api/analysis/analyze?asset=btc-usdt&tf=9z', { token });
check('bad timeframe 400', r.status === 400);

// A previous-version cached result must never be reused after this upgrade.
const cacheText = php.readFileAsText('/www/.tradebd-analysis-cache.php');
const splitAt = cacheText.indexOf('\n');
const seededCache = JSON.parse(cacheText.slice(splitAt + 1));
seededCache.backtest ||= {};
seededCache.backtest['btc-usdt|1h|500'] = { at: Date.now(), result: { methodVersion: 1, assetId: 'obsolete' } };
php.writeFile('/www/.tradebd-analysis-cache.php', cacheText.slice(0, splitAt + 1) + JSON.stringify(seededCache));
r = await req('/api/analysis/backtest?asset=btc-usdt&tf=1h', { token });
const bt = r.json?.backtest;
check('backtest route shape', r.status === 200 && !!bt && bt.assetId === 'btc-usdt' && bt.timeframe === '1h' && typeof bt.trades === 'number' && typeof bt.winRate === 'number' && bt.winRate >= 0 && bt.winRate <= 1 && typeof bt.expectancyR === 'number' && bt.bySide && bt.bySide.BUY && bt.bySide.SELL && ['live', 'simulated'].includes(bt.dataSource), JSON.stringify(r.json).slice(0, 200));
check('backtest v2 exposes counted costs, unfilled, horizon and gaps', bt?.methodVersion === 2 && typeof bt.estimatedCostR === 'number' && typeof bt.unfilled === 'number' && typeof bt.expired === 'number' && typeof bt.gapSkipped === 'number', JSON.stringify(bt));
r = await req('/api/analysis/backtest?asset=btc-usdt&tf=1h', { token });
check('backtest cached on 2nd call', r.status === 200 && r.json.cached === true);
r = await req('/api/analysis/backtest?asset=nope&tf=1h', { token });
check('backtest unknown asset 400', r.status === 400);

r = await req('/api/analysis/top?tf=1h&limit=5', { token });
check('top opportunities route shape', r.status === 200 && r.json.status === 'success' && Array.isArray(r.json.opportunities) && r.json.scanned === 33 && r.json.opportunities.length <= 5 && r.json.opportunities.every(o => o.chance >= 60 && ['BUY', 'SELL'].includes(o.signal)), JSON.stringify(r.json).slice(0, 160));
r = await req('/api/analysis/top?tf=1h&limit=5', { token });
check('top opportunities cached on 2nd call', r.status === 200 && r.json.status === 'success');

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

console.log('--- forex bot: knowledge (steps 1-2) ---');
r = await req('/api/analysis/bot/knowledge');
check('bot knowledge gated (401 without login)', r.status === 401 && r.json.code === 'AUTH_REQUIRED', JSON.stringify(r.json));
r = await req('/api/analysis/bot/knowledge', { token });
check('bot knowledge list empty initially', r.status === 200 && r.json.status === 'success' && r.json.count === 0 && Array.isArray(r.json.types) && r.json.types.length === 7, JSON.stringify(r.json).slice(0, 120));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'strategy', title: 'One-hour breakout', body: 'Buy stop 2 pips above prior 1h high; TP ~20 pips.', tags: ['breakout', 'eur-usd'] } });
check('bot add strategy 200 + entry shape', r.status === 200 && r.json.entry && r.json.entry.type === 'strategy' && r.json.entry.enabled === true && r.json.entry.id && r.json.entry.tags.length === 2, JSON.stringify(r.json).slice(0, 160));
const botId = r.json?.entry?.id;
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'strategy', title: 'One-hour breakout', body: 'Buy stop 2 pips above prior 1h high; TP ~20 pips.' } });
check('bot duplicate rejected 409', r.status === 409, String(r.status));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'video', title: 'SMC video', link: 'https://youtu.be/x' } });
check('bot video without transcript rejected 400', r.status === 400 && /সারাংশ|ট্রান্সক্রিপ্ট/.test(r.json.error || ''), JSON.stringify(r.json));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'bogus', title: 'x', body: 'y' } });
check('bot invalid type rejected 400', r.status === 400, String(r.status));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'sources', title: 'sources.json', body: '{not json' } });
check('bot sources invalid JSON rejected 400', r.status === 400, String(r.status));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: { type: 'system-rules', title: 'Trading rules', body: 'Max 1-2% risk per trade. Always use a stop-loss.' } });
check('bot system-rules alwaysSend defaults true', r.status === 200 && r.json.entry.alwaysSend === true, JSON.stringify(r.json.entry?.alwaysSend));
const rulesId = r.json?.entry?.id;
r = await req('/api/analysis/bot/knowledge', { token });
check('bot list now has 2 entries (newest first)', r.status === 200 && r.json.count === 2 && r.json.entries[0].id === rulesId, JSON.stringify({ count: r.json.count }));
r = await req(`/api/analysis/bot/knowledge/${botId}`, { method: 'PUT', token, csrf, body: { title: 'One-hour breakout v2', body: 'Updated rules.', tags: ['breakout'] } });
check('bot edit 200 + updated title', r.status === 200 && r.json.entry.title === 'One-hour breakout v2' && r.json.entry.body === 'Updated rules.', JSON.stringify(r.json.entry?.title));
r = await req(`/api/analysis/bot/knowledge/${botId}/toggle`, { method: 'POST', token, csrf, body: {} });
check('bot toggle disables entry', r.status === 200 && r.json.entry.enabled === false, JSON.stringify(r.json.entry?.enabled));
r = await req(`/api/analysis/bot/knowledge/${botId}`, { method: 'DELETE', token, csrf });
check('bot delete 200 removed 1', r.status === 200 && r.json.removed === 1, JSON.stringify(r.json));
r = await req('/api/analysis/bot/knowledge', { token });
check('bot list back to 1 after delete', r.status === 200 && r.json.count === 1 && r.json.entries[0].id === rulesId, JSON.stringify({ count: r.json.count }));
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, body: { type: 'strategy', title: 'no csrf', body: 'x' } });
check('bot add without CSRF rejected 403', r.status === 403 && r.json.code === 'CSRF_INVALID', JSON.stringify(r.json));
// cleanup so later runs start clean
await req(`/api/analysis/bot/knowledge/${rulesId}`, { method: 'DELETE', token, csrf });

console.log('--- self-learning ---');
r = await req('/api/analysis/learning', { token });
check('learning state shape', r.status === 200 && r.json.learning && r.json.learning.store && r.json.learning.store.version === 1 && typeof r.json.learning.summary.samples === 'number' && Array.isArray(r.json.learning.summary.factors) && typeof r.json.learning.summary.noteBn === 'string', JSON.stringify(r.json).slice(0, 200));
r = await req('/api/analysis/learning/reset', { method: 'POST', token });
check('learning reset without csrf 403', r.status === 403 && r.json.code === 'CSRF_INVALID');
r = await req('/api/analysis/learning/reset', { method: 'POST', token, csrf });
check('learning reset with csrf 200', r.status === 200);
r = await req('/api/analysis/learning', { token });
check('learning reset persisted (samples 0)', r.status === 200 && r.json.learning.store.samples === 0 && php.fileExists('/www/market-analysis-learning.json'));
// Corrupted store file must be sanitized on load, never crash the engine.
php.writeFile('/www/market-analysis-learning.json', JSON.stringify({ version: 1, samples: 'bad', updatedAt: 'x', learnedIds: [123, 'ok'], factors: { 'supertrend:BUY': { wins: 'NaN', losses: 2 }, 'rsi:BUY': { wins: 5, losses: 1 } }, assets: 'corrupt' }));
r = await req('/api/analysis/learning', { token });
check('corrupted learning file sanitized on load', r.status === 200 && r.json.learning.store.samples === 0 && r.json.learning.store.factors['rsi:BUY'].wins === 5 && !r.json.learning.store.factors['supertrend:BUY'] && JSON.stringify(r.json.learning.store.learnedIds) === '["ok"]', JSON.stringify(r.json.learning?.store).slice(0, 200));
await req('/api/analysis/learning/reset', { method: 'POST', token, csrf });

console.log('--- one-click trade feedback ---');
// Controlled history: one actionable simulated BUY (pending) + one NEUTRAL.
php.writeFile('/www/market-analysis-history.json', JSON.stringify([
  { id: 'fb-1', at: Date.now() - 3600000, assetId: 'eur-usd', symbol: 'EUR/USD', timeframe: '1h', signal: 'BUY', confidence: 'medium', engine: 'rules', dataSource: 'simulated', price: 1.08, score: 60, riskReward: 2, reasonBn: 'x', reasonEn: 'x', stopLoss: 1.07, takeProfit1: 1.1, takeProfit2: 1.11, rr1: 2, rr2: 3, regime: 'TRENDING', factorKeys: ['supertrend:BUY', 'emaStack:BUY'], sessionQuality: 'HIGH', outcome: 'PENDING' },
  { id: 'fb-n', at: Date.now(), assetId: 'eur-usd', symbol: 'EUR/USD', timeframe: '1h', signal: 'NEUTRAL', confidence: 'low', engine: 'rules', dataSource: 'simulated', price: 1.08, score: 50, riskReward: null, reasonBn: 'x', reasonEn: 'x', factorKeys: [], sessionQuality: 'HIGH' },
]));
r = await req('/api/analysis/history/feedback', { method: 'POST', token, body: { id: 'fb-1', result: 'WIN' } });
check('feedback without csrf 403', r.status === 403 && r.json.code === 'CSRF_INVALID');
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'fb-1', result: 'WIN' } });
check('feedback WIN learns immediately (even simulated)', r.status === 200 && r.json.entry.outcome === 'TP1' && r.json.entry.outcomeSource === 'manual' && r.json.learning.store.samples === 1 && r.json.learning.store.factors['supertrend:BUY'].wins === 1, JSON.stringify(r.json).slice(0, 250));
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'fb-1', result: 'LOSS' } });
check('feedback switch WIN->LOSS unlearns old, learns new', r.status === 200 && r.json.entry.outcome === 'SL' && r.json.learning.store.samples === 1 && r.json.learning.store.factors['supertrend:BUY'].wins === 0 && r.json.learning.store.factors['supertrend:BUY'].losses === 1, JSON.stringify(r.json.learning?.store?.factors));
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'fb-1', result: 'CLEAR' } });
check('feedback CLEAR restores pending + unlearns', r.status === 200 && r.json.entry.outcome === 'PENDING' && !r.json.entry.outcomeSource && r.json.learning.store.samples === 0, JSON.stringify(r.json.entry).slice(0, 200));
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'nope', result: 'WIN' } });
check('feedback unknown id 404', r.status === 404 && r.json.code === 'NOT_FOUND');
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'fb-n', result: 'WIN' } });
check('feedback on NEUTRAL 400', r.status === 400 && r.json.code === 'NOT_ACTIONABLE');
r = await req('/api/analysis/history/feedback', { method: 'POST', token, csrf, body: { id: 'fb-1', result: 'MAYBE' } });
check('feedback bad result 400', r.status === 400 && r.json.code === 'BAD_REQUEST');
await req('/api/analysis/history/clear', { token, csrf });
await req('/api/analysis/learning/reset', { method: 'POST', token, csrf });

console.log('--- Broker spec route (Exness + MT5) ---');
r = await req('/api/analysis/broker/spec?asset=xau-usd&tf=1h');
check('broker spec without auth blocked', r.status === 401 || r.status === 403, String(r.status));
r = await req('/api/analysis/broker/spec?asset=xau-usd&tf=1h&price=2400&balance=1000&risk=1&entry=2400&sl=2390', { token });
check('broker spec: Exness default gold XAUUSDm + 100oz + session', r.status === 200 && r.json.spec.info.symbol === 'XAUUSDm' && r.json.spec.info.contractSize === 100 && !!r.json.spec.session.state, JSON.stringify(r.json.spec?.info).slice(0, 200));
check('broker spec: Exness lot 0.01 for $10 risk / $1000 per lot', r.status === 200 && r.json.spec.lot && r.json.spec.lot.lots === 0.01 && r.json.spec.lot.usdPerLot === 1000, JSON.stringify(r.json.spec?.lot));
r = await req('/api/analysis/broker/spec?asset=xau-usd&tf=1h&account=cent', { token });
check('broker spec: Exness cent account -> XAUUSDc + centAccount', r.status === 200 && r.json.spec.info.symbol === 'XAUUSDc' && r.json.spec.info.centAccount === true, JSON.stringify(r.json.spec?.info).slice(0, 200));
r = await req('/api/analysis/broker/spec?asset=xau-usd&tf=1h&broker=mt5&suffix=.pro&contract=10&maxLot=5', { token });
check('broker spec: MT5 mode settings applied (suffix/contract/maxLot)', r.status === 200 && r.json.spec.info.symbol === 'XAUUSD.pro' && r.json.spec.info.contractSize === 10 && r.json.spec.info.maxLot === 5 && r.json.spec.info.maxLotNight === null, JSON.stringify(r.json.spec?.info).slice(0, 200));
r = await req('/api/analysis/broker/spec?asset=eur-usd&tf=1h&price=1.10', { token });
check('broker spec: EUR quote->USD = 1, pip value $10/lot', r.status === 200 && r.json.spec.info.quoteToUsd === 1 && r.json.spec.info.pipValueUsd === 10, JSON.stringify(r.json.spec?.info).slice(0, 200));
r = await req('/api/analysis/broker/spec?asset=nope&tf=1h', { token });
check('broker spec: unknown asset 400', r.status === 400);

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
  if (process.env.RUN_NODE_PARITY !== '1') throw new Error('opt-in only; clears Node history');
  const login = await fetch('http://localhost:3000/api/analysis/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Tradebd@2026' }),
  }).then(r => r.json());
  // Align self-learning state for deterministic parity: seed PHP with Node's
  // learned store and clear BOTH histories so no outcomes resolve mid-compare.
  await fetch('http://localhost:3000/api/analysis/history/clear', {
    method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'x-csrf-token': login.csrfToken },
  });
  const nodeLearning = await fetch('http://localhost:3000/api/analysis/learning', {
    headers: { Authorization: `Bearer ${login.token}` },
  }).then(r => r.json());
  php.writeFile('/www/market-analysis-learning.json', JSON.stringify(nodeLearning.learning?.store ?? { version: 1, updatedAt: 0, samples: 0, learnedIds: [], factors: {}, assets: {}, regimes: {}, sessions: {} }));
  const phpLogin = await req('/api/analysis/auth/login', { body: { password: 'Tradebd@2026' } });
  await req('/api/analysis/history/clear', { token: phpLogin.json?.token, csrf: phpLogin.json?.csrfToken });
  const bucketBefore = Math.floor(Date.now() / 300000);
  const nodeRes = await fetch('http://localhost:3000/api/analysis/analyze?asset=btc-usdt&tf=1h&force=1', {
    headers: { Authorization: `Bearer ${login.token}` },
  }).then(r => r.json());
  // Clear the PHP analysis cache so it recomputes in the CURRENT 5-min bucket
  // (a stale cached bucket would otherwise mismatch Node's fresh force=1 result).
  try { php.unlink('/www/.tradebd-analysis-cache.php'); } catch { /* not created yet */ }
  const phpRes = await req('/api/analysis/analyze?asset=eth-usdt&tf=4h&force=1', { token: token4 });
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

  // Compare math only with identical full OHLC inputs, not merely equal timestamps.
  const nCandles = nodeRes2.analysis.candles || [], pCandles = phpRes.json.analysis.candles || [];
  const sameLastCandle = nCandles.length > 0 && JSON.stringify(nCandles) === JSON.stringify(pCandles);
  if (bucketBefore === bucketAfter && sameLastCandle && nodeRes2.analysis.dataSource === 'simulated' && phpRes.json.analysis.dataSource === 'simulated') {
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
    const ndq = ns.dataQuality, pdq = ps.dataQuality;
    check('dataQuality freshness matches Node', ndq && pdq && ndq.freshness === pdq.freshness, `${ndq?.freshness} vs ${pdq?.freshness}`);
    check('dataQuality gaps/spike/closed match Node', ndq && pdq && ndq.gaps === pdq.gaps && ndq.spike === pdq.spike && ndq.marketClosed === pdq.marketClosed, `${JSON.stringify(ndq)} vs ${JSON.stringify(pdq)}`);
    check('fundamental newsBlackout matches Node', nodeRes2.analysis.fundamental?.newsBlackout?.active === phpRes.json.analysis.fundamental?.newsBlackout?.active, `${nodeRes2.analysis.fundamental?.newsBlackout?.active} vs ${phpRes.json.analysis.fundamental?.newsBlackout?.active}`);
    const nsg = nodeRes2.analysis.suggestion, psg = phpRes.json.analysis.suggestion;
    check('setup checklist matches Node', Array.isArray(nsg.checks) && Array.isArray(psg.checks) && nsg.checks.length === psg.checks.length && nsg.checks.every((c, i) => c.id === psg.checks[i].id && c.ok === psg.checks[i].ok), `${JSON.stringify(nsg.checks?.map(c=>c.id+':'+c.ok))} vs ${JSON.stringify(psg.checks?.map(c=>c.id+':'+c.ok))}`);
    check('plainBn matches Node', nsg.plainBn === psg.plainBn, `${nsg.plainBn} vs ${psg.plainBn}`);
    check('signal matches Node', nsg.signal === psg.signal, `${nsg.signal} vs ${psg.signal}`);
    check('score matches Node', nsg.score === psg.score, `${nsg.score} vs ${psg.score}`);
    check('stopLoss matches Node', close(nsg.stopLoss, psg.stopLoss), `${nsg.stopLoss} vs ${psg.stopLoss}`);
    check('reasonBn matches Node', nsg.reasonBn === psg.reasonBn);
  } else {
    console.log('  SKIP  numeric parity (simulation bucket/cache drift or live data — inputs differ)');
  }
} catch (e) {
  console.log('  SKIP  Node parity (disabled/unavailable): ' + e.message);
}

// Reset PHP learning state so the unit tests below run on a fresh engine.
try { php.unlink('/www/market-analysis-learning.json'); } catch { /* not created */ }

console.log('--- accuracy engine unit tests (PHP) ---');
try {
  const unitCode = `<?php
if (!defined('TB_ANALYSIS_API')) define('TB_ANALYSIS_API', true);
require_once '/www/analysis-engine.php';
$out = [];

// 1) sanitize: drop bad OHLC, dedupe timestamps, sort ascending
$bad = [
  ['time' => 3000, 'open' => 10, 'high' => 12, 'low' => 9, 'close' => 11, 'volume' => 100],
  ['time' => 1000, 'open' => 10, 'high' => 8,  'low' => 9, 'close' => 11, 'volume' => 100], // high < low
  ['time' => 2000, 'open' => 10, 'high' => 12, 'low' => 9, 'close' => 11, 'volume' => 100],
  ['time' => 2000, 'open' => 10, 'high' => 12, 'low' => 9, 'close' => 11, 'volume' => 100], // duplicate
  ['time' => 4000, 'open' => -1, 'high' => 12, 'low' => 9, 'close' => 11, 'volume' => 100], // negative
  ['time' => 5000, 'open' => 10, 'high' => 11, 'low' => 9, 'close' => 12, 'volume' => 100], // close > high
];
$clean = tb_sanitize_candles($bad);
$out['sanitize_count'] = count($clean);
$out['sanitize_times'] = array_map(function ($c) { return $c['time']; }, $clean);

// 2) data quality thresholds on a fixed synthetic series
$tfMs = 3600000; $now = 1700000000000;
$cs = [];
for ($i = 0; $i < 100; $i++) {
  $cs[] = ['time' => $now - (99 - $i) * $tfMs, 'open' => 100, 'high' => 101, 'low' => 99, 'close' => 100.5, 'volume' => 100];
}
$out['dq_fresh'] = tb_assess_data_quality($cs, $tfMs, 'crypto', $now)['freshness'];
$out['dq_delayed'] = tb_assess_data_quality($cs, $tfMs, 'crypto', $now + 2 * $tfMs)['freshness'];
$out['dq_stale'] = tb_assess_data_quality($cs, $tfMs, 'crypto', $now + 4 * $tfMs)['freshness'];
$csSpike = $cs; $csSpike[99]['high'] = 150; $csSpike[99]['low'] = 100;
$out['dq_spike'] = tb_assess_data_quality($csSpike, $tfMs, 'crypto', $now)['spike'];
$csGap = $cs; for ($i = 50; $i < 100; $i++) { $csGap[$i]['time'] += 5 * $tfMs; } // one big gap at index 50
$out['dq_gaps'] = tb_assess_data_quality($csGap, $tfMs, 'crypto', $now + 5 * $tfMs)['gaps'];
$sat = strtotime('2023-11-18 12:00:00 UTC') * 1000; // a Saturday
$out['dq_weekend_forex'] = tb_assess_data_quality($cs, $tfMs, 'forex', $sat)['marketClosed'];
$out['dq_weekend_crypto'] = tb_assess_data_quality($cs, $tfMs, 'crypto', $sat)['marketClosed'];

// 3) rule-engine data guards
$assets = tb_assets(); $asset = null;
foreach ($assets as $a) { if ($a['id'] === 'eur-usd') $asset = $a; }
$sim = tb_simulate_candles($asset, '1h');
$dqNow = tb_assess_data_quality($sim, $tfMs, 'forex', tb_now_ms());
$snap = tb_build_snapshot($sim, $asset['precision'], null, $dqNow);
$fb = tb_rule_suggestion($asset, $snap, $sim);
$snapStale = $snap;
$snapStale['dataQuality'] = tb_assess_data_quality($sim, $tfMs, 'forex', tb_now_ms() + 10 * $tfMs);
$fbStale = tb_rule_suggestion($asset, $snapStale, $sim);
$out['guard_stale_signal'] = $fbStale['signal'];
$out['guard_stale_conf'] = $fbStale['confidence'];
$snapClosed = $snap;
$snapClosed['dataQuality'] = ['freshness' => 'FRESH', 'lastCandleAt' => 0, 'ageMinutes' => 0, 'gaps' => 0, 'spike' => false, 'marketClosed' => true];
$fbClosed = tb_rule_suggestion($asset, $snapClosed, $sim);
$out['guard_closed_signal'] = $fbClosed['signal'];
$out['guard_closed_conf'] = $fbClosed['confidence'];

// 4) AI anti-hallucination number guard
$priceStr = tb_fixed($snap['price'], 5);
$rsiStr = tb_fixed($snap['rsi'], 2);
$rsiBn = str_replace(['0','1','2','3','4','5','6','7','8','9'], ['০','১','২','৩','৪','৫','৬','৭','৮','৯'], $rsiStr);
$out['num_ok_real'] = tb_ai_numbers_allowed('RSI is ' . $rsiStr . ' and price is near ' . $priceStr . ' with EMA200 above.', $snap, $fb);
$out['num_reject_fake'] = tb_ai_numbers_allowed('Price will reach ' . tb_fixed($snap['price'] + 100, 5) . ' very soon.', $snap, $fb);
$out['num_ok_bn_digits'] = tb_ai_numbers_allowed('দাম ' . $priceStr . ' এর কাছে, RSI ' . $rsiBn . '।', $snap, $fb);

// 5) AI review validation + full refine path with a fake HTTP transport
$good = ['signal' => $fb['signal'], 'confidence' => $fb['confidence'],
  'reasonEn' => 'Trend and momentum align on this pair, so the engine decision fits the data well.',
  'reasonBn' => 'ট্রেন্ড ও মোমেন্টাম এই পেয়ারের পক্ষে, তাই ইঞ্জিনের সিদ্ধান্তটি ডেটার সাথে সামঞ্জস্যপূর্ণ।'];
$out['review_ok'] = tb_valid_ai_review($good, $snap, $fb);
$mismatch = $good; $mismatch['signal'] = $fb['signal'] === 'BUY' ? 'SELL' : 'BUY';
$out['review_reject_mismatch'] = tb_valid_ai_review($mismatch, $snap, $fb);
$noBn = $good; $noBn['reasonBn'] = 'This is English only, no Bengali script at all in here.';
$out['review_reject_no_bn'] = tb_valid_ai_review($noBn, $snap, $fb);
$halluc = $good; $halluc['reasonEn'] = 'Price will reach ' . tb_fixed($snap['price'] + 100, 5) . ' very soon for sure.';
$out['review_reject_halluc'] = tb_valid_ai_review($halluc, $snap, $fb);

$mkFake = function ($payload) {
  return function ($url, $headers, $body, $t) use ($payload) {
    return ['candidates' => [['content' => ['parts' => [['text' => json_encode($payload)]]]]]];
  };
};
$resGood = tb_gemini_refine($asset, '1h', $snap, $sim, $fb, 'fake-key', $mkFake($good));
$out['refine_good_engine'] = $resGood['engine'];
$out['refine_levels_from_rules'] = $resGood['suggestion']['stopLoss'] === $fb['stopLoss']
  && $resGood['suggestion']['takeProfit1'] === $fb['takeProfit1']
  && $resGood['suggestion']['takeProfit2'] === $fb['takeProfit2']
  && $resGood['suggestion']['score'] === $fb['score']
  && $resGood['suggestion']['signal'] === $fb['signal'];
$resBad = tb_gemini_refine($asset, '1h', $snap, $sim, $fb, 'fake-key', $mkFake($halluc));
$out['refine_halluc_engine'] = $resBad['engine'];
$lower = $good; $lower['confidence'] = 'low';
$resLower = tb_gemini_refine($asset, '1h', $snap, $sim, $fb, 'fake-key', $mkFake($lower));
$out['refine_lower_conf'] = $resLower['suggestion']['confidence'];
$raise = $good; $raise['confidence'] = 'high';
$resRaise = tb_gemini_refine($asset, '1h', $snap, $sim, $fb, 'fake-key', $mkFake($raise));
$out['refine_raise_clamped'] = $resRaise['suggestion']['confidence'] === $fb['confidence'];

// 6) Economic calendar parse + news blackout + NFP fallback
$ffRaw = [
  ['title' => 'US CPI', 'country' => 'USD', 'date' => '2026-12-02T13:30:00+00:00', 'impact' => 'High'],
  ['title' => 'ECB Rate', 'country' => 'EUR', 'date' => '2026-12-03T13:15:00+00:00', 'impact' => 'High'],
  ['title' => 'Minor', 'country' => 'USD', 'date' => '2026-12-02T15:00:00+00:00', 'impact' => 'Low'],
];
$ev = tb_parse_calendar_events($ffRaw);
$out['cal_count'] = count($ev);
$out['cal_high_usd'] = $ev[0]['impact'] === 'HIGH' && $ev[0]['currency'] === 'USD';
$nb = tb_news_blackout(['USD'], strtotime('2026-12-02T13:20:00+00:00') * 1000, $ev);
$out['nb_active'] = $nb['active'];
$out['nb_title'] = $nb['title'];
$nb2 = tb_news_blackout(['USD'], strtotime('2026-12-02T11:00:00+00:00') * 1000, $ev);
$out['nb_inactive'] = $nb2['active'];
$nfpTime = tb_nfp_time_this_month(strtotime('2026-12-01T00:00:00+00:00') * 1000);
$nb3 = tb_news_blackout(['USD'], $nfpTime - 10 * 60000, []);
$out['nfp_fallback'] = $nb3['active'] && $nb3['source'] === 'nfp-rule';
$out['nfp_is_friday'] = gmdate('w', (int) floor($nfpTime / 1000)) === '5';
$out['nfp_is_1330'] = gmdate('Hi', (int) floor($nfpTime / 1000)) === '1330';
$out['asset_ccy_crypto'] = tb_asset_currencies(['category' => 'crypto', 'id' => 'btc-usdt']);
$out['asset_ccy_forex'] = tb_asset_currencies(['category' => 'forex', 'id' => 'eur-usd']);

// 7) News guard forces NEUTRAL via context
$ctxNews = ['fundamental' => ['newsBlackout' => ['active' => true, 'title' => 'Test CPI', 'currency' => 'USD', 'minutesUntil' => 10, 'source' => 'calendar'], 'currencyStrength' => null], 'sentiment' => ['fearGreed' => null, 'risk' => null]];
$sgNews = tb_rule_suggestion($asset, $snap, $sim, $ctxNews);
$out['news_guard_signal'] = $sgNews['signal'];
$out['news_guard_conf'] = $sgNews['confidence'];

// 8) Fear & Greed contrarian factor for crypto
$btc = null; foreach ($assets as $x) { if ($x['id'] === 'btc-usdt') $btc = $x; }
$bc = tb_simulate_candles($btc, '1h');
$bsn = tb_build_snapshot($bc, $btc['precision']);
$ctxFng = ['fundamental' => ['newsBlackout' => ['active' => false, 'title' => null, 'currency' => null, 'minutesUntil' => null, 'source' => null], 'currencyStrength' => null], 'sentiment' => ['fearGreed' => ['value' => 15, 'label' => 'Extreme Fear'], 'risk' => null]];
$bsg = tb_rule_suggestion($btc, $bsn, $bc, $ctxFng);
$hasFngBuy = false;
foreach ($bsg['factors'] as $f) { if (strpos($f['labelEn'], 'Fear & Greed 15') !== false && $f['side'] === 'BUY') $hasFngBuy = true; }
$out['fng_factor'] = $hasFngBuy;

// 9) Risk sentiment + currency strength (synthetic series)
$mkSeries = function ($start, $end) { $cs = []; for ($i = 0; $i < 30; $i++) { $p = $start + ($end - $start) * ($i / 29); $cs[] = ['time' => $i * 3600000, 'open' => $p, 'high' => $p * 1.001, 'low' => $p * 0.999, 'close' => $p, 'volume' => 100]; } return $cs; };
$ron = tb_compute_risk_sentiment($mkSeries(100, 102), $mkSeries(150, 152), $mkSeries(2000, 1980));
$out['risk_on'] = $ron['label'];
$roff = tb_compute_risk_sentiment($mkSeries(100, 98), $mkSeries(150, 148), $mkSeries(2000, 2020));
$out['risk_off'] = $roff['label'];
$out['risk_null'] = tb_compute_risk_sentiment(null, null, null);
$pairs = [
  ['id' => 'eur-usd', 'candles' => $mkSeries(1.0, 1.02)],
  ['id' => 'gbp-usd', 'candles' => $mkSeries(1.2, 1.23)],
  ['id' => 'usd-jpy', 'candles' => $mkSeries(150, 148)],
  ['id' => 'aud-usd', 'candles' => $mkSeries(0.65, 0.66)],
  ['id' => 'usd-cad', 'candles' => $mkSeries(1.35, 1.33)],
  ['id' => 'nzd-usd', 'candles' => $mkSeries(0.60, 0.61)],
];
$meter = tb_compute_currency_strength($pairs);
$out['strength_usd_weak'] = $meter !== null && $meter['USD'] < 0;
$out['strength_eur_strong'] = $meter !== null && $meter['EUR'] > 0;
$out['strength_null_few'] = tb_compute_currency_strength(array_slice($pairs, 0, 3));

// 10) Minimum 1:2 reward:risk on every trade signal
$rrOk = true; $rrFound = false;
foreach (['btc-usdt', 'eth-usdt', 'eur-usd', 'gbp-usd', 'xau-usd'] as $id) {
  foreach (['15m', '1h', '4h'] as $tf) {
    $a = null; foreach ($assets as $x) { if ($x['id'] === $id) $a = $x; }
    $c = tb_simulate_candles($a, $tf);
    $sn = tb_build_snapshot($c, $a['precision']);
    $sg = tb_rule_suggestion($a, $sn, $c);
    if ($sg['signal'] !== 'NEUTRAL') { $rrFound = true; if ($sg['riskReward'] < 2.0) $rrOk = false; }
  }
}
$out['rr_min2'] = $rrOk;
$out['rr_found'] = $rrFound;

// 11) Accuracy guards v2: trend damping, weak-setup gate, room-to-target, session caution
$mkTrend = function ($dir) {
  // 260 bars so the 200-EMA seeds and the EMA stack defines a clear trend;
  // a small counter-tick every 3rd bar keeps RSI realistic (not pinned at 0/100).
  $cs = []; $now = 1700000000000; $tf = 3600000; $n = 260;
  for ($i = 0; $i < $n; $i++) {
    $p = $dir === 'DOWN' ? 100 - 0.15 * $i + ($i % 3 === 0 ? 0.2 : 0) : 100 + 0.15 * $i - ($i % 3 === 0 ? 0.2 : 0);
    $cs[] = ['time' => $now - ($n - 1 - $i) * $tf, 'open' => $p, 'high' => $p * 1.001, 'low' => $p * 0.999, 'close' => $p, 'volume' => 100];
  }
  return $cs;
};
$downCs = $mkTrend('DOWN');
$downSnap = tb_build_snapshot($downCs, 5);
$downSg = tb_rule_suggestion($asset, $downSnap, $downCs);
$out['damp_down_not_buy'] = $downSg['signal'] !== 'BUY';
$hasIgnored = false; $hasBuyRsi = false;
foreach ($downSg['factors'] as $f) {
  if ($f['side'] === 'NEUTRAL' && strpos($f['labelEn'], 'ignored against the strong downtrend') !== false) $hasIgnored = true;
  if ($f['side'] === 'BUY' && strpos($f['labelEn'], 'RSI') === 0) $hasBuyRsi = true;
}
$out['damp_down_rsi_ignored'] = $hasIgnored && !$hasBuyRsi;
$out['damp_down_adx'] = $downSnap['adx']; $out['damp_down_trend'] = $downSnap['trend']; $out['damp_down_rsi'] = $downSnap['rsi'];
$upCs = $mkTrend('UP');
$upSnap = tb_build_snapshot($upCs, 5);
$upSg = tb_rule_suggestion($asset, $upSnap, $upCs);
$out['damp_up_not_sell'] = $upSg['signal'] !== 'SELL';
$hasIgnoredUp = false; $hasSellRsi = false;
foreach ($upSg['factors'] as $f) {
  if ($f['side'] === 'NEUTRAL' && strpos($f['labelEn'], 'ignored against the strong uptrend') !== false) $hasIgnoredUp = true;
  if ($f['side'] === 'SELL' && strpos($f['labelEn'], 'RSI') === 0) $hasSellRsi = true;
}
$out['damp_up_rsi_ignored'] = $hasIgnoredUp && !$hasSellRsi;

// crafted-snapshot helper: strip every vote/check source, then re-add selectively
$mkBare = function () use ($asset) {
  $sim = tb_simulate_candles($asset, '1h');
  $sn = tb_build_snapshot($sim, $asset['precision']);
  foreach (['rsi','macdHist','macdHistPrev','bbUpper','bbLower','adx','plusDI','minusDI','volumeRatio','pattern','fib','stochK','stochD','divergence','donchian','pivots','htf','supertrend','vwap','ema20','ema50','ema200','dataQuality'] as $k) $sn[$k] = null;
  $sn['levels'] = [];
  $sn['trend'] = 'MIXED';
  $sn['regime'] = 'RANGING';
  $sn['session'] = ['nameEn' => 'London Session', 'nameBn' => 'লন্ডন সেশন', 'overlap' => false, 'quality' => 'HIGH', 'noteEn' => '', 'noteBn' => ''];
  return [$sn, $sim];
};
$buyVotes = function (&$sn) {
  $pr = $sn['price'];
  $sn['ema20'] = $pr * 0.99; $sn['ema50'] = $pr * 0.98; $sn['ema200'] = $pr * 0.97;
  $sn['supertrend'] = ['direction' => 'UP', 'value' => $pr * 0.95];
  $sn['vwap'] = $pr * 0.99;
  $sn['trend'] = 'UP';
};

// weak-setup gate: net >= 3 votes but only 2/6 checks -> NEUTRAL + low
[$snW, $csW] = $mkBare();
$buyVotes($snW);
$sgW = tb_rule_suggestion($asset, $snW, $csW);
$out['weak_gate_signal'] = $sgW['signal'];
$out['weak_gate_conf'] = $sgW['confidence'];
$weakFactor = false;
foreach ($sgW['factors'] as $f) { if (strpos($f['labelEn'], '/6 setup conditions met — too weak to trade') !== false) $weakFactor = true; }
$out['weak_gate_factor'] = $weakFactor;

// room-to-target: strong BUY but resistance 0.5 ATR above -> blocked NEUTRAL
[$snB, $csB] = $mkBare();
$buyVotes($snB);
$snB['rsi'] = 55.0; $snB['macdHist'] = 0.5; $snB['macdHistPrev'] = 0.4;
$snB['volumeRatio'] = 1.5; $snB['adx'] = 30.0; $snB['plusDI'] = 25.0; $snB['minusDI'] = 15.0;
$aB = $snB['atr'];
$snB['levels'] = [['type' => 'RESISTANCE', 'price' => $snB['price'] + 0.5 * $aB]];
$sgB = tb_rule_suggestion($asset, $snB, $csB);
$out['room_block_signal'] = $sgB['signal'];
$out['room_block_conf'] = $sgB['confidence'];
$roomFactor = false;
foreach ($sgB['factors'] as $f) { if (strpos($f['labelEn'], 'not enough room for a 1:2 target') !== false) $roomFactor = true; }
$out['room_block_factor'] = $roomFactor;
$out['room_block_plain'] = strpos($sgB['plainEn'], 'no room for a 1:2 reward') !== false;

// room cap: resistance 2.0 ATR above (between 1.6R and 2.2R) -> BUY kept, high capped to medium
[$snC, $csC] = $mkBare();
$buyVotes($snC);
$snC['rsi'] = 55.0; $snC['macdHist'] = 0.5; $snC['macdHistPrev'] = 0.4;
$snC['volumeRatio'] = 1.5; $snC['adx'] = 30.0; $snC['plusDI'] = 25.0; $snC['minusDI'] = 15.0;
$snC['levels'] = [['type' => 'RESISTANCE', 'price' => $snC['price'] + 2.0 * $snC['atr']]];
$sgC = tb_rule_suggestion($asset, $snC, $csC);
$out['room_cap_signal'] = $sgC['signal'];
$out['room_cap_conf'] = $sgC['confidence'];
$capFactor = false;
foreach ($sgC['factors'] as $f) { if (strpos($f['labelEn'], 'sits just before TP1') !== false) $capFactor = true; }
$out['room_cap_factor'] = $capFactor;
$out['room_cap_rr'] = $sgC['riskReward'];

// thin-session caution: forex LOW session caps high -> medium; crypto unaffected
[$snS, $csS] = $mkBare();
$buyVotes($snS);
$snS['rsi'] = 55.0; $snS['macdHist'] = 0.5; $snS['macdHistPrev'] = 0.4;
$snS['volumeRatio'] = 1.5; $snS['adx'] = 30.0; $snS['plusDI'] = 25.0; $snS['minusDI'] = 15.0;
$snS['session']['quality'] = 'LOW';
$sgS = tb_rule_suggestion($asset, $snS, $csS);
$out['session_forex_signal'] = $sgS['signal'];
$out['session_forex_conf'] = $sgS['confidence'];
$thinFactor = false;
foreach ($sgS['factors'] as $f) { if (strpos($f['labelEn'], 'Thin-liquidity session') !== false) $thinFactor = true; }
$out['session_forex_factor'] = $thinFactor;
$sgSC = tb_rule_suggestion($btc, $snS, $csS);
$out['session_crypto_conf'] = $sgSC['confidence'];

// damping is trend-strength aware: ADX 15 downtrend keeps the oversold BUY vote
[$snR, $csR] = $mkBare();
$snR['rsi'] = 25.0; $snR['adx'] = 15.0; $snR['trend'] = 'DOWN';
$sgR = tb_rule_suggestion($asset, $snR, $csR);
$rangingBuyRsi = false; $rangingIgnored = false;
foreach ($sgR['factors'] as $f) {
  if ($f['side'] === 'BUY' && strpos($f['labelEn'], 'near oversold') !== false) $rangingBuyRsi = true;
  if (strpos($f['labelEn'], 'ignored against') !== false) $rangingIgnored = true;
}
$out['damp_ranging_keeps_vote'] = $rangingBuyRsi && !$rangingIgnored;

// 12) Self-learning loop: classifier, multiplier math, outcome learning,
//     weight application, pair/timeframe + regime calibration.
$out['fk_supertrend'] = tb_factor_key('Supertrend is bullish (price above the trend line)', 'BUY');
$out['fk_divergence'] = tb_factor_key('Bullish RSI divergence (price lower low, RSI higher low)', 'BUY');
$out['fk_rsi'] = tb_factor_key('RSI 25.0 is near oversold', 'BUY');
$out['fk_ema'] = tb_factor_key('EMAs are stacked bullishly (20 > 50 > 200)', 'BUY');

$ls = tb_learning_empty();
$out['mult_gate'] = tb_learned_multiplier($ls, 'supertrend:BUY');
$ls['factors']['supertrend:BUY'] = ['wins' => 3, 'losses' => 0];
$out['mult_small'] = tb_learned_multiplier($ls, 'supertrend:BUY');
$ls['factors']['supertrend:BUY'] = ['wins' => 10, 'losses' => 0];
$out['mult_win'] = tb_learned_multiplier($ls, 'supertrend:BUY');
$ls['factors']['supertrend:BUY'] = ['wins' => 0, 'losses' => 10];
$out['mult_loss'] = tb_learned_multiplier($ls, 'supertrend:BUY');
$ls['factors']['supertrend:BUY'] = ['wins' => 1000, 'losses' => 0];
$out['mult_clamp'] = tb_learned_multiplier($ls, 'supertrend:BUY');

$ls2 = tb_learning_empty();
$h1 = ['id' => 'sig-1', 'assetId' => 'eur-usd', 'timeframe' => '1h', 'signal' => 'BUY', 'outcome' => 'TP1', 'regime' => 'TRENDING', 'sessionQuality' => 'HIGH', 'factorKeys' => ['supertrend:BUY', 'emaStack:BUY', 'rsi:SELL']];
$out['learn_first'] = tb_learn_outcome($ls2, $h1, 1700000000000);
$out['learn_dedup'] = tb_learn_outcome($ls2, $h1, 1700000000001);
$out['learn_samples'] = $ls2['samples'];
$out['learn_st_wins'] = $ls2['factors']['supertrend:BUY']['wins'];
$out['learn_opposite_skipped'] = !isset($ls2['factors']['rsi:SELL']);
$out['learn_asset'] = $ls2['assets']['eur-usd|1h']['wins'];
$out['learn_regime'] = $ls2['regimes']['TRENDING']['wins'];
$out['learn_session'] = $ls2['sessions']['HIGH']['wins'];
$h2 = $h1; $h2['id'] = 'sig-2'; $h2['outcome'] = 'SL';
tb_learn_outcome($ls2, $h2, 1700000000002);
$out['learn_loss_counted'] = $ls2['factors']['supertrend:BUY']['losses'];
// Demo/simulated outcomes must NEVER be learned from (live-only learning).
$hSim = $h1; $hSim['id'] = 'sig-sim'; $hSim['dataSource'] = 'simulated';
$out['learn_sim_skipped'] = !tb_learn_outcome($ls2, $hSim, 1700000000003) && $ls2['samples'] === 2;
$hLive = $h1; $hLive['id'] = 'sig-live'; $hLive['dataSource'] = 'live';
$out['learn_live_ok'] = tb_learn_outcome($ls2, $hLive, 1700000000004) && $ls2['samples'] === 3;

// losing supertrend history reduces its vote weight (2 -> 1.5 at 0/20)
$lsW = tb_learning_empty();
$lsW['factors']['supertrend:BUY'] = ['wins' => 0, 'losses' => 20];
[$snL, $csL] = $mkBare();
$buyVotes($snL);
$sgBase = tb_rule_suggestion($asset, $snL, $csL, null, '1h', tb_learning_empty());
$sgLearn = tb_rule_suggestion($asset, $snL, $csL, null, '1h', $lsW);
$wBase = null; $wLearn = null;
foreach ($sgBase['factors'] as $f) { if (strpos($f['labelEn'], 'Supertrend') === 0) $wBase = $f['weight']; }
foreach ($sgLearn['factors'] as $f) { if (strpos($f['labelEn'], 'Supertrend') === 0) $wLearn = $f['weight']; }
$out['weight_base'] = $wBase; $out['weight_learned'] = $wLearn;

// pair/timeframe calibration: 0/12 -> stand aside; 3/10 -> cap to medium
[$snA, $csA] = $mkBare();
$buyVotes($snA);
$snA['rsi'] = 55.0; $snA['macdHist'] = 0.5; $snA['macdHistPrev'] = 0.4;
$snA['volumeRatio'] = 1.5; $snA['adx'] = 30.0; $snA['plusDI'] = 25.0; $snA['minusDI'] = 15.0;
$lsA = tb_learning_empty();
$lsA['assets']['eur-usd|1h'] = ['wins' => 0, 'losses' => 12];
$sgA = tb_rule_suggestion($asset, $snA, $csA, null, '1h', $lsA);
$out['asset_block_signal'] = $sgA['signal'];
$lsA2 = tb_learning_empty();
$lsA2['assets']['eur-usd|1h'] = ['wins' => 3, 'losses' => 7];
$sgA2 = tb_rule_suggestion($asset, $snA, $csA, null, '1h', $lsA2);
$out['asset_cap_signal'] = $sgA2['signal'];
$out['asset_cap_conf'] = $sgA2['confidence'];

// regime calibration: RANGING 2/10 -> cap high to medium
$lsR = tb_learning_empty();
$lsR['regimes']['RANGING'] = ['wins' => 2, 'losses' => 8];
$sgR2 = tb_rule_suggestion($asset, $snA, $csA, null, '1h', $lsR);
$out['regime_cap_conf'] = $sgR2['confidence'];
$out['regime_cap_signal'] = $sgR2['signal'];

// 13) One-click feedback: manual bypass, unlearn math, apply-feedback flow
$lsF = tb_learning_empty();
$hF = ['id' => 'f1', 'assetId' => 'eur-usd', 'timeframe' => '1h', 'signal' => 'BUY', 'outcome' => 'TP1', 'dataSource' => 'simulated', 'factorKeys' => ['supertrend:BUY'], 'regime' => 'TRENDING', 'sessionQuality' => 'HIGH'];
$out['fb_sim_auto_skipped'] = !tb_learn_outcome($lsF, $hF, 1000);
$hF['outcomeSource'] = 'manual';
$out['fb_sim_manual_learned'] = tb_learn_outcome($lsF, $hF, 1000) && $lsF['samples'] === 1;
$out['fb_unlearn_reverses'] = tb_unlearn_outcome($lsF, $hF) && $lsF['samples'] === 0 && $lsF['factors']['supertrend:BUY']['wins'] === 0 && count($lsF['learnedIds']) === 0;

$histF = [['id' => 'f2', 'assetId' => 'eur-usd', 'timeframe' => '1h', 'signal' => 'BUY', 'outcome' => 'PENDING', 'dataSource' => 'simulated', 'factorKeys' => ['supertrend:BUY'], 'regime' => 'RANGING', 'sessionQuality' => 'HIGH']];
$lsF2 = tb_learning_empty();
$resF = tb_apply_feedback($histF, 'f2', 'WIN', $lsF2, 2000);
$out['fb_apply_win'] = $resF['ok'] && $histF[0]['outcome'] === 'TP1' && $histF[0]['outcomeSource'] === 'manual' && $histF[0]['autoOutcome'] === 'PENDING' && $lsF2['samples'] === 1;
$resF = tb_apply_feedback($histF, 'f2', 'LOSS', $lsF2, 3000);
$out['fb_apply_switch'] = $resF['ok'] && $histF[0]['outcome'] === 'SL' && $lsF2['samples'] === 1 && $lsF2['factors']['supertrend:BUY']['losses'] === 1 && $lsF2['factors']['supertrend:BUY']['wins'] === 0;
$resF = tb_apply_feedback($histF, 'f2', 'CLEAR', $lsF2, 4000);
$out['fb_apply_clear'] = $resF['ok'] && $histF[0]['outcome'] === 'PENDING' && !isset($histF[0]['outcomeSource']) && $lsF2['samples'] === 0;

// 14) Drawdown circuit breaker (consecutive losses)
$sgCB0 = tb_rule_suggestion($btc, $snS, $csS, null, '1h', tb_learning_empty(), 0);
$sgCB3 = tb_rule_suggestion($btc, $snS, $csS, null, '1h', tb_learning_empty(), 3);
$sgCB5 = tb_rule_suggestion($btc, $snS, $csS, null, '1h', tb_learning_empty(), 5);
$out['cb_base_high'] = $sgCB0['confidence'] === 'high' && $sgCB0['signal'] === 'BUY';
$cb3Factor = false; foreach ($sgCB3['factors'] as $f) { if (strpos($f['labelEn'], 'Risk brake') !== false) $cb3Factor = true; }
$out['cb3_caps'] = $sgCB3['signal'] === 'BUY' && $sgCB3['confidence'] !== 'high' && $cb3Factor;
$out['cb5_stands_aside'] = $sgCB5['signal'] === 'NEUTRAL' && $sgCB5['confidence'] === 'low' && strpos($sgCB5['plainBn'], 'বিরতি') !== false;

// 15) Per-pair performance breakdown
$histBA = [
  ['id'=>'a1','assetId'=>'eur-usd','symbol'=>'EUR/USD','timeframe'=>'1h','signal'=>'BUY','confidence'=>'high','outcome'=>'TP1','rr1'=>2,'rr2'=>3],
  ['id'=>'a2','assetId'=>'eur-usd','symbol'=>'EUR/USD','timeframe'=>'1h','signal'=>'BUY','confidence'=>'high','outcome'=>'SL','rr1'=>2,'rr2'=>3],
  ['id'=>'a3','assetId'=>'btc-usdt','symbol'=>'BTC/USDT','timeframe'=>'1h','signal'=>'BUY','confidence'=>'high','outcome'=>'TP2','rr1'=>2,'rr2'=>3],
];
$perfBA = tb_performance_stats($histBA);
$out['byasset_present'] = isset($perfBA['byAsset']) && count($perfBA['byAsset']) === 2;
$eu = null; foreach ($perfBA['byAsset'] as $r) { if ($r['symbol'] === 'EUR/USD') $eu = $r; }
$out['byasset_eur'] = $eu !== null && $eu['decided'] === 2 && $eu['wins'] === 1 && $eu['winRate'] === 50;

// 16) Signal cooldown dedup in push_history
$histDD = [];
$mkA = function ($id, $at, $signal) { return ['id'=>$id,'at'=>$at,'asset'=>['id'=>'eur-usd','symbol'=>'EUR/USD','precision'=>5],'timeframe'=>'1h','dataSource'=>'simulated','engine'=>'rules','snapshot'=>['price'=>1.08,'regime'=>'TRENDING','session'=>['quality'=>'HIGH']],'suggestion'=>['signal'=>$signal,'confidence'=>'high','score'=>70,'riskReward'=>2,'rr2'=>3,'reasonBn'=>'x','reasonEn'=>'x','stopLoss'=>1.07,'takeProfit1'=>1.1,'takeProfit2'=>1.11,'factors'=>[]]]; };
tb_push_history($histDD, $mkA('d1', 1000000, 'BUY'));
tb_push_history($histDD, $mkA('d2', 1060000, 'BUY'));
$out['dd_dedup'] = count($histDD) === 1 && $histDD[0]['id'] === 'd1';
tb_push_history($histDD, $mkA('d3', 4600001, 'BUY'));
$out['dd_after_cooldown'] = count($histDD) === 2;
tb_push_history($histDD, $mkA('d4', 4600002, 'SELL'));
$out['dd_direction_change'] = count($histDD) === 3;

// 17) Current loss streak helper
$histLS = [
  ['signal'=>'BUY','outcome'=>'SL'],
  ['signal'=>'BUY','outcome'=>'PENDING'],
  ['signal'=>'SELL','outcome'=>'SL'],
  ['signal'=>'BUY','outcome'=>'TP1'],
  ['signal'=>'BUY','outcome'=>'SL'],
];
$out['loss_streak'] = tb_current_loss_streak($histLS);

// 18) Candlestick pattern detection feeds the suggestion (candles -> snapshot -> factor)
$mkSeries = function () {
  $pc = [];
  for ($i = 0; $i < 60; $i++) {
    $pc[] = ['time' => 1700000000000 + $i * 3600000, 'open' => 100, 'high' => 101, 'low' => 99, 'close' => 100.2, 'volume' => 100];
  }
  return $pc;
};
// Bullish engulfing: prev bearish small body, current bullish body swallows it.
$pcB = $mkSeries();
$pcB[58] = ['time' => 1700000000000 + 58 * 3600000, 'open' => 100.5, 'high' => 100.6, 'low' => 99.9, 'close' => 100.0, 'volume' => 100];
$pcB[59] = ['time' => 1700000000000 + 59 * 3600000, 'open' => 99.9, 'high' => 101.0, 'low' => 99.8, 'close' => 100.8, 'volume' => 100];
$dqPB = tb_assess_data_quality($pcB, 3600000, 'crypto', 1700000000000 + 60 * 3600000);
$snapPB = tb_build_snapshot($pcB, 2, null, $dqPB);
$out['pattern_bull_id'] = isset($snapPB['pattern']['id']) ? $snapPB['pattern']['id'] : null;
$sgPB = tb_rule_suggestion($btc, $snapPB, $pcB);
$patB = false; foreach ($sgPB['factors'] as $f) { if ($f['side'] === 'BUY' && strpos($f['labelEn'], 'Candlestick pattern') !== false) $patB = true; }
$out['pattern_bull_factor'] = $patB;
// Bearish engulfing: prev bullish small body, current bearish body swallows it.
$pcS = $mkSeries();
$pcS[58] = ['time' => 1700000000000 + 58 * 3600000, 'open' => 100.0, 'high' => 100.6, 'low' => 99.9, 'close' => 100.5, 'volume' => 100];
$pcS[59] = ['time' => 1700000000000 + 59 * 3600000, 'open' => 100.6, 'high' => 100.7, 'low' => 99.8, 'close' => 99.9, 'volume' => 100];
$dqPS = tb_assess_data_quality($pcS, 3600000, 'crypto', 1700000000000 + 60 * 3600000);
$snapPS = tb_build_snapshot($pcS, 2, null, $dqPS);
$out['pattern_bear_id'] = isset($snapPS['pattern']['id']) ? $snapPS['pattern']['id'] : null;
$sgPS = tb_rule_suggestion($btc, $snapPS, $pcS);
$patS = false; foreach ($sgPS['factors'] as $f) { if ($f['side'] === 'SELL' && strpos($f['labelEn'], 'Candlestick pattern') !== false) $patS = true; }
$out['pattern_bear_factor'] = $patS;

// 19) Dual broker layer (Exness + MT5): symbols, contracts, sessions, lot math, guards
$assetXau = null; $assetXag = null;
foreach ($assets as $a) { if ($a['id'] === 'xau-usd') $assetXau = $a; if ($a['id'] === 'xag-usd') $assetXag = $a; }
$exStd = tb_broker_default_settings();
$exCent = array_merge($exStd, ['exnessAccount' => 'cent']);
$exPro = array_merge($exStd, ['exnessAccount' => 'pro']);
$mt5 = array_merge($exStd, ['broker' => 'mt5']);
$summerMs = strtotime('2026-07-15 10:00:00 UTC') * 1000;
$winterMs = strtotime('2026-12-09 10:00:00 UTC') * 1000;
$satMs = strtotime('2026-12-05 12:00:00 UTC') * 1000;
$breakMs = strtotime('2026-12-09 22:30:00 UTC') * 1000; // winter weekday 22:30 UTC
// --- Exness ---
$out['ex_sym_std'] = tb_broker_info($assetXau, '1h', 2400, null, $exStd, $winterMs)['symbol'];
$out['ex_sym_cent'] = tb_broker_info($assetXau, '1h', 2400, null, $exCent, $winterMs)['symbol'];
$out['ex_cent_flag'] = tb_broker_info($assetXau, '1h', 2400, null, $exCent, $winterMs)['centAccount'];
$out['ex_sym_pro'] = tb_broker_info($assetXau, '1h', 2400, null, $exPro, $winterMs)['symbol'];
$exInfoXau = tb_broker_info($assetXau, '1h', 2400, null, $exStd, $winterMs);
$out['ex_contract_xau'] = $exInfoXau['contractSize'];
$out['ex_maxlot'] = $exInfoXau['maxLot'];
$out['ex_maxlot_night'] = $exInfoXau['maxLotNight'];
$out['ex_offset'] = $exInfoXau['serverOffsetHours'];
$out['ex_gold_break'] = tb_broker_session($assetXau, $breakMs, $exStd)['state'];
$out['ex_forex_rollover'] = tb_broker_session($asset, $breakMs, $exStd)['state'];
$out['ex_crypto_open'] = tb_broker_session($btc, $winterMs, $exStd)['state'];
$exLot = tb_broker_lot(1000, 1, 2400, 2390, $exInfoXau);
$out['ex_lot_gold'] = $exLot['lots'];
$out['ex_lot_usdperlot'] = $exLot['usdPerLot'];
$exLotBig = tb_broker_lot(3000000, 1, 2400, 2390, $exInfoXau);
$out['ex_lots_big'] = $exLotBig['lots'];
$out['ex_night_cap'] = $exLotBig['cappedByNight'];
// --- MT5 ---
$out['mt5_sym'] = tb_broker_info($assetXau, '1h', 2400, null, $mt5, $winterMs)['symbol'];
$mt5sfx = array_merge($mt5, ['suffix' => 'm']);
$out['mt5_sym_m'] = tb_broker_info($assetXau, '1h', 2400, null, $mt5sfx, $winterMs)['symbol'];
$out['mt5_contract_xau'] = tb_mt5_contract($assetXau, $mt5)['contractSize'];
$mt5gc = array_merge($mt5, ['goldContract' => 10]);
$out['mt5_contract_xau_10'] = tb_mt5_contract($assetXau, $mt5gc)['contractSize'];
$out['mt5_contract_xag'] = tb_mt5_contract($assetXag, $mt5)['contractSize'];
$out['mt5_contract_btc'] = tb_mt5_contract($btc, $mt5)['contractSize'];
$out['mt5_contract_eur'] = tb_mt5_contract($asset, $mt5)['contractSize'];
$out['mt5_summer_true'] = tb_broker_is_summer($summerMs);
$out['mt5_summer_false'] = !tb_broker_is_summer($winterMs);
$out['mt5_offset_summer'] = tb_broker_server_offset($mt5, $summerMs);
$out['mt5_offset_winter'] = tb_broker_server_offset($mt5, $winterMs);
$out['mt5_crypto_open'] = tb_broker_session($btc, $winterMs, $mt5)['state'];
$out['mt5_weekend_closed'] = tb_broker_session($asset, $satMs, $mt5)['state'];
$out['mt5_gold_break'] = tb_broker_session($assetXau, $breakMs, $mt5)['state'];
$out['mt5_forex_rollover'] = tb_broker_session($asset, $breakMs, $mt5)['state'];
$out['mt5_weekday_open'] = tb_broker_session($asset, $winterMs, $mt5)['state'];
$mt5InfoXau = tb_broker_info($assetXau, '1h', 2400, null, $mt5, $winterMs);
$mt5LotXau = tb_broker_lot(1000, 1, 2400, 2390, $mt5InfoXau);
$out['mt5_lot_gold'] = $mt5LotXau['lots'];
$out['mt5_lot_gold_usdperlot'] = $mt5LotXau['usdPerLot'];
$mt5InfoEur = tb_broker_info($asset, '1h', 1.10, null, $mt5, $winterMs);
$out['mt5_lot_eur'] = tb_broker_lot(1000, 1, 1.10, 1.095, $mt5InfoEur)['lots'];
$assetUsdJpy = null; foreach ($assets as $a) { if ($a['id'] === 'usd-jpy') $assetUsdJpy = $a; }
$mt5InfoJpy = tb_broker_info($assetUsdJpy, '1h', 150, null, $mt5, $winterMs);
$out['mt5_lot_jpy'] = tb_broker_lot(1000, 1, 150, 149, $mt5InfoJpy)['lots'];
$out['mt5_jpy_quoterate'] = $mt5InfoJpy['quoteToUsd'];
// --- guards ---
$ctxBreak = ['fundamental' => ['newsBlackout' => ['active' => false], 'currencyStrength' => null], 'sentiment' => ['fearGreed' => null, 'risk' => null], 'broker' => tb_broker_session($assetXau, $breakMs, $exStd)];
$sgBreak = tb_rule_suggestion($assetXau, $snS, $csS, $ctxBreak, '1h', tb_learning_empty(), 0);
$out['ex_break_neutral'] = $sgBreak['signal'] === 'NEUTRAL' && $sgBreak['confidence'] === 'low';
$ctxRoll = ['fundamental' => ['newsBlackout' => ['active' => false], 'currencyStrength' => null], 'sentiment' => ['fearGreed' => null, 'risk' => null], 'broker' => tb_broker_session($asset, $breakMs, $mt5)];
$snRoll = $snS; $snRoll['session']['quality'] = 'HIGH';
$sgRoll = tb_rule_suggestion($asset, $snRoll, $csS, $ctxRoll, '1h', tb_learning_empty(), 0);
$rollFactor = false; foreach ($sgRoll['factors'] as $f) { if (strpos($f['labelEn'], 'Rollover window') !== false) $rollFactor = true; }
$out['mt5_roll_cap'] = $sgRoll['signal'] === 'BUY' && $sgRoll['confidence'] !== 'high' && $rollFactor;

// 20) Free AI consensus panel + walk-forward backtest
$fbBuy = ['signal' => 'BUY', 'confidence' => 'medium', 'reasonEn' => 'Rule engine BUY explanation.', 'reasonBn' => 'রুল ইঞ্জিনের BUY ব্যাখ্যা।', 'plainEn' => 'Entry (, medium confidence)', 'plainBn' => 'এন্ট্রি (আস্থা মাঝারি)', 'factors' => [], 'entryLow' => 1, 'entryHigh' => 2, 'stopLoss' => 0.5, 'takeProfit1' => 3, 'takeProfit2' => 4, 'riskReward' => 2, 'rr2' => 3];
$mkVote = function ($sig, $conf) { return ['provider' => 'gemini', 'model' => 'm', 'signal' => $sig, 'confidence' => $conf, 'reasonEn' => 'Reason text here.', 'reasonBn' => 'কারণ এখানে।']; };
$veto = tb_ai_consensus_apply([$mkVote('SELL', 'low'), $mkVote('SELL', 'low'), $mkVote('BUY', 'medium')], $fbBuy, 4);
$out['ai_veto_signal'] = $veto['suggestion']['signal'];
$out['ai_veto_consensus'] = $veto['panel']['consensus'];
$out['ai_veto_conf'] = $veto['suggestion']['confidence'];
$out['ai_veto_levels_null'] = $veto['suggestion']['stopLoss'] === null;
$out['ai_veto_mgmt_neutral'] = strpos($veto['suggestion']['managementBn'], 'কোনো পজিশন নয়') === 0;
$raise = tb_ai_consensus_apply([$mkVote('BUY', 'high'), $mkVote('BUY', 'high')], $fbBuy, 5);
$out['ai_raise_conf'] = $raise['suggestion']['confidence'];
$out['ai_raise_applied'] = $raise['panel']['applied'];
$out['ai_raise_consensus'] = $raise['panel']['consensus'];
$fbBuyHigh = array_merge($fbBuy, ['confidence' => 'high', 'plainEn' => 'Entry (, high confidence)', 'plainBn' => 'এন্ট্রি (আস্থা উচ্চ)']);
$lower = tb_ai_consensus_apply([$mkVote('BUY', 'low'), $mkVote('BUY', 'high')], $fbBuyHigh, 5);
$out['ai_lower_conf'] = $lower['suggestion']['confidence'];
$mixed = tb_ai_consensus_apply([$mkVote('BUY', 'medium'), $mkVote('SELL', 'low')], $fbBuy, 4);
$out['ai_mixed_consensus'] = $mixed['panel']['consensus'];
$out['ai_mixed_signal'] = $mixed['suggestion']['signal'];
$none = tb_ai_consensus_apply([], $fbBuy, 4);
$out['ai_none_consensus'] = $none['panel']['consensus'];
$fbNeutral = array_merge($fbBuy, ['signal' => 'NEUTRAL', 'confidence' => 'low']);
$neu = tb_ai_consensus_apply([$mkVote('BUY', 'high'), $mkVote('BUY', 'high')], $fbNeutral, 5);
$out['ai_neutral_stays'] = $neu['suggestion']['signal'] === 'NEUTRAL' && $neu['suggestion']['confidence'] === 'low';
$out['ai_neutral_reason_kept'] = $neu['suggestion']['reasonEn'] === 'Rule engine BUY explanation.';
// walk-forward backtest on a synthetic oscillating uptrend (deterministic)
$btSeries = [];
for ($k = 0; $k < 400; $k++) { $base = 100 + $k * 0.3 + 3 * sin($k / 4); $btSeries[] = ['time' => 1700000000000 + $k * 3600000, 'open' => $base, 'high' => $base + 1.5, 'low' => $base - 1.5, 'close' => $base + 0.5 * sin($k / 2), 'volume' => 100]; }
$bt = tb_run_backtest($btc, '1h', $btSeries, 'simulated');
$out['bt_bars'] = $bt['bars'];
$out['bt_trades'] = $bt['trades'];
$out['bt_winrate'] = $bt['winRate'];
$out['bt_expectancy'] = $bt['expectancyR'];
$out['bt_winrate_range'] = $bt['winRate'] >= 0 && $bt['winRate'] <= 1;
$out['bt_sides'] = isset($bt['bySide']['BUY'], $bt['bySide']['SELL']);
$out['bt_source'] = $bt['dataSource'];

// 21) P0 quality gates: DEMO protection + cost-adjusted RR + expectancy gate
$fbQ = ['signal' => 'BUY', 'confidence' => 'high', 'entryLow' => 100, 'entryHigh' => 100.2, 'stopLoss' => 99, 'takeProfit1' => 102.5, 'takeProfit2' => 104, 'riskReward' => 2.5, 'rr2' => 4, 'reasonEn' => 'Rule BUY.', 'reasonBn' => 'রুল BUY।', 'plainEn' => 'p', 'plainBn' => 'প', 'managementEn' => 'm', 'managementBn' => 'ম', 'factors' => []];
$out['q_spread_xau'] = tb_estimate_spread_price($assetXau, 2400);
$out['q_spread_eur'] = tb_estimate_spread_price($asset, 1.1);
$out['q_spread_jpy'] = tb_estimate_spread_price($assetUsdJpy, 150);
$qDemo = tb_apply_quality_gates($fbQ, $asset, 'simulated', null);
$out['q_demo_signal'] = $qDemo['suggestion']['signal'];
$out['q_demo_flag'] = $qDemo['quality']['demoBlocked'];
$out['q_demo_levels_null'] = $qDemo['suggestion']['stopLoss'] === null;
$fbCost = array_merge($fbQ, ['takeProfit1' => 101.3]); // reward 1.2 / risk 1.1 -> RR < 1.5 after cost
$qCost = tb_apply_quality_gates($fbCost, $asset, 'live', null);
$out['q_cost_signal'] = $qCost['suggestion']['signal'];
$out['q_cost_rr'] = $qCost['quality']['cost']['rrAfterCost'];
$qBlock = tb_apply_quality_gates($fbQ, $asset, 'live', ['trades' => 40, 'expectancyR' => -0.3]);
$out['q_block_signal'] = $qBlock['suggestion']['signal'];
$out['q_block_gate'] = $qBlock['quality']['edge']['gate'];
$qCaution = tb_apply_quality_gates($fbQ, $asset, 'live', ['trades' => 40, 'expectancyR' => 0.05]);
$out['q_caution_signal'] = $qCaution['suggestion']['signal'];
$out['q_caution_conf'] = $qCaution['suggestion']['confidence'];
$qPass = tb_apply_quality_gates($fbQ, $asset, 'live', ['trades' => 40, 'expectancyR' => 0.5]);
$out['q_pass_signal'] = $qPass['suggestion']['signal'];
$out['q_pass_conf'] = $qPass['suggestion']['confidence'];
$out['q_pass_rr'] = $qPass['quality']['cost']['rrAfterCost'];
$qInsuff = tb_apply_quality_gates($fbQ, $asset, 'live', ['trades' => 10, 'expectancyR' => -0.5]);
$out['q_insuff_signal'] = $qInsuff['suggestion']['signal'];
$out['q_insuff_gate'] = $qInsuff['quality']['edge']['gate'];
$qGap = tb_apply_quality_gates($fbQ, $asset, 'live', ['trades' => 40, 'expectancyR' => 1.2, 'gapSkipped' => 1]);
$out['q_gap_gate'] = $qGap['quality']['edge']['gate'];

// 22) High-chance pair ranking
$mkAn = function ($sig, $conf, $score, $blocked, $rr, $edgeTrades, $edgeExp, $gate) {
    return ['suggestion' => ['signal' => $sig, 'confidence' => $conf, 'score' => $score, 'riskReward' => 2.5],
        'quality' => ['blocked' => $blocked, 'cost' => ['rrAfterCost' => $rr], 'edge' => $edgeTrades === null ? null : ['trades' => $edgeTrades, 'expectancyR' => $edgeExp, 'gate' => $gate]]];
};
$anGapA = $mkAn('BUY', 'high', 85, false, 2.5, 40, 5, 'INSUFFICIENT');
$anGapB = $mkAn('BUY', 'high', 85, false, 2.5, 40, -5, 'INSUFFICIENT');
$out['ch_gap_neutral'] = tb_chance_score($anGapA) === tb_chance_score($anGapB);
$anHigh = $mkAn('BUY', 'high', 85, false, 2.5, 40, 0.5, 'PASS');
$out['ch_high'] = tb_chance_score($anHigh);
$out['ch_high_ok'] = tb_is_high_chance($anHigh, $out['ch_high']);
$anNeutral = $mkAn('NEUTRAL', 'low', 85, false, 2.5, 40, 0.5, 'PASS');
$out['ch_neutral'] = tb_chance_score($anNeutral);
$anBlocked = $mkAn('BUY', 'high', 85, true, 2.5, 40, 0.5, 'PASS');
$out['ch_blocked'] = tb_chance_score($anBlocked);
$anLowRR = $mkAn('BUY', 'high', 85, false, 1.0, 40, 0.5, 'PASS');
$out['ch_lowrr_ok'] = tb_is_high_chance($anLowRR, tb_chance_score($anLowRR));
$anBlockEdge = $mkAn('BUY', 'high', 85, false, 2.5, 40, -0.3, 'BLOCK');
$out['ch_blockedge_ok'] = tb_is_high_chance($anBlockEdge, tb_chance_score($anBlockEdge));

// 23) Spec compliance: source integrity (§2), strategies (§7), risk (§4), gold (§8), report (§9)
$mkFeed = function ($source, $candles, $fetchedAt) { return ['source' => $source, 'candles' => $candles, 'fetchedAt' => $fetchedAt]; };
$mkFlat = function ($base, $n, $tfMs, $start) { $cs = []; for ($i = 0; $i < $n; $i++) { $cs[] = ['time' => $start + $i * $tfMs, 'open' => $base, 'high' => $base + 0.001, 'low' => $base - 0.001, 'close' => $base, 'volume' => 100]; } return $cs; };
$nowS = 1700000000000; $tfMsS = 3600000; $startS = $nowS - 60 * $tfMsS;
$cA = $mkFlat(1.1000, 60, $tfMsS, $startS);
$cB = $mkFlat(1.1000, 60, $tfMsS, $startS);
$out['sp_broker'] = tb_source_priority('broker');
$out['sp_td'] = tb_source_priority('twelvedata');
$out['sp_yahoo'] = tb_source_priority('yahoo');
$out['sp_sim'] = tb_source_priority('simulated');
$ccOk = tb_cross_check_sources([$mkFeed('yahoo', $cA, $nowS), $mkFeed('twelvedata', $cB, $nowS)], '1h', $nowS, null);
$out['cc_ok_verdict'] = $ccOk['verdict'];
$out['cc_ok_chosen'] = $ccOk['chosen'];
$out['cc_ok_mismatch'] = $ccOk['mismatch'];
$cC = $mkFlat(1.1110, 60, $tfMsS, $startS); // ~1% divergence
$ccBad = tb_cross_check_sources([$mkFeed('twelvedata', $cA, $nowS), $mkFeed('yahoo', $cC, $nowS)], '1h', $nowS, null);
$out['cc_mismatch_verdict'] = $ccBad['verdict'];
$out['cc_mismatch_flag'] = $ccBad['mismatch'];
$ccY = tb_cross_check_sources([$mkFeed('yahoo', $cA, $nowS)], '5m', $nowS, null);
$out['cc_yahoo_verdict'] = $ccY['verdict'];
$out['cc_yahoo_low'] = $ccY['yahooOnlyLowTf'];
$ccY1 = tb_cross_check_sources([$mkFeed('yahoo', $cA, $nowS)], '1h', $nowS, null);
$out['cc_yahoo_1h'] = $ccY1['verdict'];
$dqStale = ['freshness' => 'STALE', 'gaps' => 0, 'ageMinutes' => 200];
$ccStale = tb_cross_check_sources([$mkFeed('twelvedata', $cA, $nowS)], '1h', $nowS, $dqStale);
$out['cc_stale_verdict'] = $ccStale['verdict'];
$sgSrc = tb_apply_source_gates($fbQ, $ccBad);
$out['sg_signal'] = $sgSrc['suggestion']['signal'];
$out['sg_blocked'] = $sgSrc['blocked'];
$out['sg_levels_null'] = $sgSrc['suggestion']['stopLoss'] === null;
$sgOk = tb_apply_source_gates($fbQ, $ccOk);
$out['sg_ok_signal'] = $sgOk['suggestion']['signal'];
// full snapshot from a synthetic uptrend for strategy/report tests
$specSeries = [];
for ($k = 0; $k < 220; $k++) { $base = 1.1000 + $k * 0.0004; $specSeries[] = ['time' => 1700000000000 + $k * 3600000, 'open' => $base, 'high' => $base + 0.0010, 'low' => $base - 0.0010, 'close' => $base + 0.0002, 'volume' => 100]; }
$specNow = 1700000000000 + 220 * 3600000;
$specDq = tb_assess_data_quality($specSeries, 3600000, 'forex', $specNow);
$specSnap = tb_build_snapshot($specSeries, 5, null, $specDq);
$strats = tb_match_strategies($asset, $specSnap, '1h', tb_spec_default_settings(), 0, $specNow);
$out['strat_count'] = count($strats);
$out['strat_ids'] = implode(',', array_map(function ($s) { return $s['id']; }, $strats));
$goldOff = tb_gold_module_info($assetXau, $specSnap, $specSeries, tb_spec_default_settings(), 0, $specNow);
$out['gold_off_enabled'] = $goldOff['enabled'];
$out['gold_off_active'] = $goldOff['active'];
$goldSettings = tb_spec_default_settings(); $goldSettings['goldModuleEnabled'] = true;
$goldOn = tb_gold_module_info($assetXau, $specSnap, $specSeries, $goldSettings, 0, $specNow);
$out['gold_on_enabled'] = $goldOn['enabled'];
$out['gold_unverified'] = strpos($goldOn['unverifiedClaimBn'], 'যাচাই করা হয়নি') !== false;
$out['gold_non_gold_null'] = tb_gold_module_info($asset, $specSnap, $specSeries, $goldSettings, 0, $specNow) === null;
$risk = tb_build_spec_risk($asset, tb_spec_default_settings(), ['expectancyR' => -0.2], 3, 10, 4, true);
$out['risk_warnings'] = count($risk['warningsBn']);
$out['risk_dd'] = count($risk['drawdownRecovery']);
$out['risk_formula'] = $risk['expectancyFormula'];
$out['risk_dd50'] = $risk['drawdownRecovery'][2]['recoverPct'];
$histCT = [['at' => $nowS - 1000, 'signal' => 'BUY'], ['at' => $nowS - 2000, 'signal' => 'NEUTRAL'], ['at' => $nowS - 90000000, 'signal' => 'SELL']];
$ct = tb_count_trades($histCT, $nowS);
$out['ct_today'] = $ct['today'];
$repInp = ['asset' => $asset, 'timeframe' => '1h', 'suggestion' => $fbQ, 'snapshot' => $specSnap, 'candles' => $specSeries, 'quality' => null, 'source' => $ccOk, 'settings' => tb_spec_default_settings(), 'brokerOffsetHours' => 0, 'now' => $specNow, 'tradesToday' => 0, 'tradesThisWeek' => 0, 'lossStreak' => 0, 'newsActive' => false, 'newsTitle' => null];
$rep = tb_build_spec_report($repInp);
$out['rep_verdict'] = $rep['verdict'];
$out['rep_disclaimer'] = $rep['disclaimer'];
$out['rep_strats'] = count($rep['strategies']);
$out['rep_has_source'] = isset($rep['source']['verdict']);
$out['rep_plan_signal'] = $rep['tradePlan'] !== null ? $rep['tradePlan']['signal'] : null;
$norm = tb_normalize_spec_settings(['riskPct' => 5, 'maxTradesPerDay' => 99, 'goldModuleEnabled' => '1', 'strategyTz' => 'utc']);
$out['norm_risk_clamped'] = $norm['riskPct'];
$out['norm_day_clamped'] = $norm['maxTradesPerDay'];
$out['norm_gold'] = $norm['goldModuleEnabled'];
$out['norm_tz'] = $norm['strategyTz'];

echo json_encode($out);
`;
  const unitRes = await php.run({ code: unitCode });
  const u = JSON.parse(unitRes.text);
  check('sanitize drops bad bars + dedupes + sorts', u.sanitize_count === 2 && JSON.stringify(u.sanitize_times) === '[2000,3000]', JSON.stringify(u));
  check('freshness thresholds FRESH/DELAYED/STALE', u.dq_fresh === 'FRESH' && u.dq_delayed === 'DELAYED' && u.dq_stale === 'STALE', `${u.dq_fresh}/${u.dq_delayed}/${u.dq_stale}`);
  check('spike + gap detection', u.dq_spike === true && u.dq_gaps === 1, `spike=${u.dq_spike} gaps=${u.dq_gaps}`);
  check('weekend closure: forex yes, crypto no', u.dq_weekend_forex === true && u.dq_weekend_crypto === false, `forex=${u.dq_weekend_forex} crypto=${u.dq_weekend_crypto}`);
  check('stale data forces NEUTRAL + low', u.guard_stale_signal === 'NEUTRAL' && u.guard_stale_conf === 'low', `${u.guard_stale_signal}/${u.guard_stale_conf}`);
  check('closed market forces NEUTRAL + low', u.guard_closed_signal === 'NEUTRAL' && u.guard_closed_conf === 'low', `${u.guard_closed_signal}/${u.guard_closed_conf}`);
  check('number guard: real ok, fake rejected, BN digits ok', u.num_ok_real === true && u.num_reject_fake === false && u.num_ok_bn_digits === true, JSON.stringify({ r: u.num_ok_real, f: u.num_reject_fake, b: u.num_ok_bn_digits }));
  check('AI review: valid ok; mismatch/no-BN/hallucination rejected', u.review_ok === true && u.review_reject_mismatch === false && u.review_reject_no_bn === false && u.review_reject_halluc === false, JSON.stringify(u));
  check('refine: good AI kept, levels/score stay rule-engine', u.refine_good_engine === 'gemini' && u.refine_levels_from_rules === true, `${u.refine_good_engine} levels=${u.refine_levels_from_rules}`);
  check('refine: hallucinated numbers fall back to rules', u.refine_halluc_engine === 'rules', u.refine_halluc_engine);
  check('refine: AI can lower confidence but never raise it', u.refine_lower_conf === 'low' && u.refine_raise_clamped === true, `lower=${u.refine_lower_conf} clamped=${u.refine_raise_clamped}`);
  check('calendar parse: 3 events, HIGH USD normalized', u.cal_count === 3 && u.cal_high_usd === true, JSON.stringify({ n: u.cal_count, h: u.cal_high_usd }));
  check('news blackout: active in window, inactive outside', u.nb_active === true && u.nb_title === 'US CPI' && u.nb_inactive === false, JSON.stringify({ a: u.nb_active, t: u.nb_title, i: u.nb_inactive }));
  check('NFP fallback: first Friday 13:30 UTC, activates window', u.nfp_fallback === true && u.nfp_is_friday === true && u.nfp_is_1330 === true, JSON.stringify({ f: u.nfp_fallback, fri: u.nfp_is_friday, t: u.nfp_is_1330 }));
  check('asset currencies: crypto→USD, forex→both', JSON.stringify(u.asset_ccy_crypto) === '["USD"]' && JSON.stringify(u.asset_ccy_forex) === '["EUR","USD"]', JSON.stringify(u.asset_ccy_forex));
  check('news guard forces NEUTRAL + low', u.news_guard_signal === 'NEUTRAL' && u.news_guard_conf === 'low', `${u.news_guard_signal}/${u.news_guard_conf}`);
  check('Fear & Greed extreme fear adds contrarian BUY factor', u.fng_factor === true, String(u.fng_factor));
  check('risk sentiment: RISK_ON / RISK_OFF / null', u.risk_on === 'RISK_ON' && u.risk_off === 'RISK_OFF' && u.risk_null === null, `${u.risk_on}/${u.risk_off}/${u.risk_null}`);
  check('currency strength: USD weak, EUR strong, <6 pairs null', u.strength_usd_weak === true && u.strength_eur_strong === true && u.strength_null_few === null, JSON.stringify({ usd: u.strength_usd_weak, eur: u.strength_eur_strong, few: u.strength_null_few }));
  check('every trade signal carries >= 1:2 reward:risk', u.rr_min2 === true && u.rr_found === true, `min2=${u.rr_min2} found=${u.rr_found}`);
  check('strong downtrend: oversold RSI vote ignored, never BUY', u.damp_down_not_buy === true && u.damp_down_rsi_ignored === true && u.damp_down_adx >= 25 && u.damp_down_trend === 'DOWN' && u.damp_down_rsi < 32, JSON.stringify({ sig: u.damp_down_not_buy, ign: u.damp_down_rsi_ignored, adx: u.damp_down_adx, trend: u.damp_down_trend, rsi: u.damp_down_rsi }));
  check('strong uptrend: overbought RSI vote ignored, never SELL', u.damp_up_not_sell === true && u.damp_up_rsi_ignored === true, JSON.stringify({ sig: u.damp_up_not_sell, ign: u.damp_up_rsi_ignored }));
  check('weak setup (<3/6 checks) forces NEUTRAL + low', u.weak_gate_signal === 'NEUTRAL' && u.weak_gate_conf === 'low' && u.weak_gate_factor === true, `${u.weak_gate_signal}/${u.weak_gate_conf}/${u.weak_gate_factor}`);
  check('blocked target (resistance <1.6R) forces NEUTRAL + explanation', u.room_block_signal === 'NEUTRAL' && u.room_block_conf === 'low' && u.room_block_factor === true && u.room_block_plain === true, JSON.stringify({ s: u.room_block_signal, c: u.room_block_conf, f: u.room_block_factor, p: u.room_block_plain }));
  check('resistance just before TP1 keeps BUY but caps confidence', u.room_cap_signal === 'BUY' && u.room_cap_conf === 'medium' && u.room_cap_factor === true && u.room_cap_rr === 2, JSON.stringify({ s: u.room_cap_signal, c: u.room_cap_conf, f: u.room_cap_factor, rr: u.room_cap_rr }));
  check('thin session caps forex confidence, crypto unaffected', u.session_forex_signal === 'BUY' && u.session_forex_conf === 'medium' && u.session_forex_factor === true && u.session_crypto_conf === 'high', JSON.stringify({ fx: u.session_forex_conf, f: u.session_forex_factor, crypto: u.session_crypto_conf }));
  check('damping only in strong trends: ADX 15 keeps oversold vote', u.damp_ranging_keeps_vote === true, String(u.damp_ranging_keeps_vote));
  check('factor keys classify correctly', u.fk_supertrend === 'supertrend:BUY' && u.fk_divergence === 'divergence:BUY' && u.fk_rsi === 'rsi:BUY' && u.fk_ema === 'emaStack:BUY', JSON.stringify({ st: u.fk_supertrend, div: u.fk_divergence, rsi: u.fk_rsi, ema: u.fk_ema }));
  check('multiplier: gated <8, wins raise, losses lower, clamped 1.4', u.mult_gate === 1 && u.mult_small === 1 && u.mult_win > 1 && u.mult_win <= 1.4 && u.mult_loss < 1 && u.mult_loss >= 0.6 && u.mult_clamp === 1.4, JSON.stringify({ g: u.mult_gate, s: u.mult_small, w: u.mult_win, l: u.mult_loss, c: u.mult_clamp }));
  check('learn outcome: dedup, counts, opposite-side skipped', u.learn_first === true && u.learn_dedup === false && u.learn_samples === 1 && u.learn_st_wins === 1 && u.learn_opposite_skipped === true && u.learn_asset === 1 && u.learn_regime === 1 && u.learn_session === 1 && u.learn_loss_counted === 1, JSON.stringify(u));
  check('learning is live-only: simulated skipped, live learned', u.learn_sim_skipped === true && u.learn_live_ok === true, JSON.stringify({ sim: u.learn_sim_skipped, live: u.learn_live_ok }));
  check('learned losses reduce factor weight (2 -> 1.5)', u.weight_base === 2 && u.weight_learned === 1.5, `${u.weight_base} -> ${u.weight_learned}`);
  check('losing pair/timeframe stands aside; weak one capped', u.asset_block_signal === 'NEUTRAL' && u.asset_cap_signal === 'BUY' && u.asset_cap_conf === 'medium', JSON.stringify({ block: u.asset_block_signal, cap: u.asset_cap_signal, conf: u.asset_cap_conf }));
  check('poor regime performance caps confidence', u.regime_cap_signal === 'BUY' && u.regime_cap_conf === 'medium', `${u.regime_cap_signal}/${u.regime_cap_conf}`);
  check('manual feedback bypasses simulated gate; auto still skipped', u.fb_sim_auto_skipped === true && u.fb_sim_manual_learned === true, JSON.stringify({ auto: u.fb_sim_auto_skipped, manual: u.fb_sim_manual_learned }));
  check('unlearn reverses counts, samples and ids', u.fb_unlearn_reverses === true, String(u.fb_unlearn_reverses));
  check('apply feedback WIN -> LOSS -> CLEAR flow', u.fb_apply_win === true && u.fb_apply_switch === true && u.fb_apply_clear === true, JSON.stringify({ win: u.fb_apply_win, sw: u.fb_apply_switch, clear: u.fb_apply_clear }));
  check('circuit breaker: 3 losses cap confidence, 5 stand aside', u.cb_base_high === true && u.cb3_caps === true && u.cb5_stands_aside === true, JSON.stringify({ base: u.cb_base_high, c3: u.cb3_caps, c5: u.cb5_stands_aside }));
  check('performance byAsset breakdown correct', u.byasset_present === true && u.byasset_eur === true, JSON.stringify({ present: u.byasset_present, eur: u.byasset_eur }));
  check('signal cooldown dedups same open signal, allows after cooldown / direction change', u.dd_dedup === true && u.dd_after_cooldown === true && u.dd_direction_change === true, JSON.stringify({ dedup: u.dd_dedup, after: u.dd_after_cooldown, dir: u.dd_direction_change }));
  check('current loss streak counts consecutive losses (skips pending)', u.loss_streak === 2, String(u.loss_streak));
  check('candlestick pattern: bullish engulfing detected -> BUY factor', u.pattern_bull_id === 'bullish-engulfing' && u.pattern_bull_factor === true, JSON.stringify({ id: u.pattern_bull_id, factor: u.pattern_bull_factor }));
  check('candlestick pattern: bearish engulfing detected -> SELL factor', u.pattern_bear_id === 'bearish-engulfing' && u.pattern_bear_factor === true, JSON.stringify({ id: u.pattern_bear_id, factor: u.pattern_bear_factor }));
  check('Exness symbols: Standard m / Cent c / Pro plain + cent flag', u.ex_sym_std === 'XAUUSDm' && u.ex_sym_cent === 'XAUUSDc' && u.ex_cent_flag === true && u.ex_sym_pro === 'XAUUSD', JSON.stringify({ std: u.ex_sym_std, cent: u.ex_sym_cent, pro: u.ex_sym_pro }));
  check('Exness spec: gold 100oz, max 200 day / 20 night, server UTC+0', u.ex_contract_xau === 100 && u.ex_maxlot === 200 && u.ex_maxlot_night === 20 && u.ex_offset === 0, JSON.stringify({ c: u.ex_contract_xau, max: u.ex_maxlot, night: u.ex_maxlot_night, off: u.ex_offset }));
  check('Exness sessions: gold daily break, forex rollover, crypto 24/7', u.ex_gold_break === 'DAILY_BREAK' && u.ex_forex_rollover === 'ROLLOVER' && u.ex_crypto_open === 'OPEN', JSON.stringify({ gold: u.ex_gold_break, fx: u.ex_forex_rollover, crypto: u.ex_crypto_open }));
  check('Exness lot math + night cap: 0.01 base, 30 lots capped at night', u.ex_lot_gold === 0.01 && u.ex_lot_usdperlot === 1000 && u.ex_lots_big === 30 && u.ex_night_cap === true, JSON.stringify({ lot: u.ex_lot_gold, big: u.ex_lots_big, cap: u.ex_night_cap }));
  check('MT5 symbols + contracts: plain/suffix, gold 100 (override 10), silver 5000, crypto 1, forex 100000', u.mt5_sym === 'XAUUSD' && u.mt5_sym_m === 'XAUUSDm' && u.mt5_contract_xau === 100 && u.mt5_contract_xau_10 === 10 && u.mt5_contract_xag === 5000 && u.mt5_contract_btc === 1 && u.mt5_contract_eur === 100000, JSON.stringify({ sym: u.mt5_sym, xau: u.mt5_contract_xau, xau10: u.mt5_contract_xau_10 }));
  check('MT5 DST + auto server offset (summer GMT+3 / winter GMT+2)', u.mt5_summer_true === true && u.mt5_summer_false === true && u.mt5_offset_summer === 3 && u.mt5_offset_winter === 2, JSON.stringify({ offS: u.mt5_offset_summer, offW: u.mt5_offset_winter }));
  check('MT5 sessions: crypto 24/7, weekend closed, gold daily break, forex rollover, weekday open', u.mt5_crypto_open === 'OPEN' && u.mt5_weekend_closed === 'CLOSED' && u.mt5_gold_break === 'DAILY_BREAK' && u.mt5_forex_rollover === 'ROLLOVER' && u.mt5_weekday_open === 'OPEN', JSON.stringify({ gold: u.mt5_gold_break, fx: u.mt5_forex_rollover, wknd: u.mt5_weekend_closed }));
  check('MT5 lot math: gold 0.01, EUR 0.02, USD/JPY 0.01 (quote->USD)', u.mt5_lot_gold === 0.01 && u.mt5_lot_gold_usdperlot === 1000 && u.mt5_lot_eur === 0.02 && u.mt5_lot_jpy === 0.01 && Math.abs(u.mt5_jpy_quoterate - 0.006667) < 0.000001, JSON.stringify({ gold: u.mt5_lot_gold, eur: u.mt5_lot_eur, jpy: u.mt5_lot_jpy }));
  check('Broker guards: daily break -> NEUTRAL, rollover caps confidence', u.ex_break_neutral === true && u.mt5_roll_cap === true, JSON.stringify({ brk: u.ex_break_neutral, roll: u.mt5_roll_cap }));
  check('AI panel veto: majority disagree -> NEUTRAL + low + levels cleared + neutral management', u.ai_veto_signal === 'NEUTRAL' && u.ai_veto_consensus === 'VETO' && u.ai_veto_conf === 'low' && u.ai_veto_levels_null === true && u.ai_veto_mgmt_neutral === true, JSON.stringify({ s: u.ai_veto_signal, c: u.ai_veto_consensus, conf: u.ai_veto_conf, mgmt: u.ai_veto_mgmt_neutral }));
  check('AI panel agreement never overrides rule confidence caps', u.ai_raise_conf === 'medium' && u.ai_raise_applied === false && u.ai_raise_consensus === 'AGREE', JSON.stringify({ conf: u.ai_raise_conf, applied: u.ai_raise_applied }));
  check('AI panel lowers confidence to weakest agreeing model', u.ai_lower_conf === 'low', u.ai_lower_conf);
  check('AI panel mixed (1 agree / 1 against) keeps signal, MIXED', u.ai_mixed_consensus === 'MIXED' && u.ai_mixed_signal === 'BUY', JSON.stringify({ c: u.ai_mixed_consensus, s: u.ai_mixed_signal }));
  check('AI panel no providers -> NONE; NEUTRAL never upgraded', u.ai_none_consensus === 'NONE' && u.ai_neutral_stays === true, JSON.stringify({ none: u.ai_none_consensus, neu: u.ai_neutral_stays }));
  check('AI panel NEUTRAL keeps rule reason (no dissenting text borrowed)', u.ai_neutral_reason_kept === true, String(u.ai_neutral_reason_kept));
  check('walk-forward backtest: deterministic shape + bounded win-rate', u.bt_bars === 400 && u.bt_winrate_range === true && u.bt_sides === true && u.bt_source === 'simulated' && typeof u.bt_expectancy === 'number', JSON.stringify({ bars: u.bt_bars, trades: u.bt_trades, wr: u.bt_winrate, exp: u.bt_expectancy }));
  check('quality: spread estimates (gold 0.2 / fx 0.00012 / JPY 0.015)', Math.abs(u.q_spread_xau - 0.2) < 1e-9 && Math.abs(u.q_spread_eur - 0.00012) < 1e-9 && Math.abs(u.q_spread_jpy - 0.015) < 1e-9, JSON.stringify({ xau: u.q_spread_xau, eur: u.q_spread_eur, jpy: u.q_spread_jpy }));
  check('quality: DEMO data suppresses trade -> NEUTRAL + levels cleared', u.q_demo_signal === 'NEUTRAL' && u.q_demo_flag === true && u.q_demo_levels_null === true, JSON.stringify({ s: u.q_demo_signal, f: u.q_demo_flag }));
  check('quality: cost-adjusted RR < 1.5 blocks trade', u.q_cost_signal === 'NEUTRAL' && u.q_cost_rr < 1.5, JSON.stringify({ s: u.q_cost_signal, rr: u.q_cost_rr }));
  check('quality: negative edge (>=30 trades) BLOCKS; weak edge CAUTION caps confidence', u.q_block_signal === 'NEUTRAL' && u.q_block_gate === 'BLOCK' && u.q_caution_signal === 'BUY' && u.q_caution_conf === 'medium', JSON.stringify({ block: u.q_block_signal, gate: u.q_block_gate, caut: u.q_caution_conf }));
  check('quality: positive edge PASS keeps signal; insufficient sample does not block', u.q_pass_signal === 'BUY' && u.q_pass_conf === 'high' && u.q_pass_rr >= 1.5 && u.q_insuff_signal === 'BUY' && u.q_insuff_gate === 'INSUFFICIENT', JSON.stringify({ pass: u.q_pass_signal, rr: u.q_pass_rr, insuff: u.q_insuff_gate }));
  check('quality: a skipped gap makes historical edge insufficient', u.q_gap_gate === 'INSUFFICIENT', String(u.q_gap_gate));
  check('ranking does not use unreliable gap-skipped edge', u.ch_gap_neutral === true);
  check('chance: strong setup scores 84 and qualifies as high-chance', u.ch_high === 84 && u.ch_high_ok === true, JSON.stringify({ chance: u.ch_high, ok: u.ch_high_ok }));
  check('chance: NEUTRAL / blocked score 0; low RR / BLOCK edge excluded', u.ch_neutral === 0 && u.ch_blocked === 0 && u.ch_lowrr_ok === false && u.ch_blockedge_ok === false, JSON.stringify({ neu: u.ch_neutral, blk: u.ch_blocked, lowrr: u.ch_lowrr_ok, blockedge: u.ch_blockedge_ok }));
  check('spec source priority: broker 0 / TD 1 / yahoo 2 / simulated 9', u.sp_broker === 0 && u.sp_td === 1 && u.sp_yahoo === 2 && u.sp_sim === 9, JSON.stringify({ b: u.sp_broker, td: u.sp_td, y: u.sp_yahoo, s: u.sp_sim }));
  check('spec cross-check: identical sources OK, higher priority chosen', u.cc_ok_verdict === 'OK' && u.cc_ok_chosen === 'twelvedata' && u.cc_ok_mismatch === false, JSON.stringify({ v: u.cc_ok_verdict, c: u.cc_ok_chosen }));
  check('spec cross-check: ~1% close divergence -> MISMATCH', u.cc_mismatch_verdict === 'MISMATCH' && u.cc_mismatch_flag === true, JSON.stringify({ v: u.cc_mismatch_verdict, f: u.cc_mismatch_flag }));
  check('spec Yahoo-only: 5m blocked (YAHOO_TF_BLOCK), 1h OK', u.cc_yahoo_verdict === 'YAHOO_TF_BLOCK' && u.cc_yahoo_low === true && u.cc_yahoo_1h === 'OK', JSON.stringify({ low: u.cc_yahoo_verdict, h1: u.cc_yahoo_1h }));
  check('spec stale data -> INCOMPLETE', u.cc_stale_verdict === 'INCOMPLETE', u.cc_stale_verdict);
  check('spec source gates: mismatch forces NEUTRAL + levels cleared; OK keeps BUY', u.sg_signal === 'NEUTRAL' && u.sg_blocked === true && u.sg_levels_null === true && u.sg_ok_signal === 'BUY', JSON.stringify({ s: u.sg_signal, ok: u.sg_ok_signal }));
  check('spec strategy library: all 9 strategies reported', u.strat_count === 9 && u.strat_ids === 'trend,range,retracement,fib618,rsiDivergence,overnightBreakout,pips50,oneHourBreakout,smcIct', `${u.strat_count}: ${u.strat_ids}`);
  check('spec gold module: off by default, on when enabled, non-gold null, claim unverified', u.gold_off_enabled === false && u.gold_off_active === false && u.gold_on_enabled === true && u.gold_non_gold_null === true && u.gold_unverified === true, JSON.stringify({ off: u.gold_off_enabled, on: u.gold_on_enabled, nn: u.gold_non_gold_null }));
  check('spec risk: warnings + drawdown recovery (50%->100%) + expectancy formula', u.risk_warnings >= 5 && u.risk_dd === 3 && u.risk_dd50 === 100 && u.risk_formula === 'E = (P × W) − ((1 − P) × L) − C', JSON.stringify({ w: u.risk_warnings, dd: u.risk_dd, f: u.risk_formula }));
  check('spec count trades: only actionable today counted', u.ct_today === 1, String(u.ct_today));
  check('spec report: verdict + 9 strategies + source + plan + mandatory disclaimer', u.rep_verdict === 'TRADE' && u.rep_strats === 9 && u.rep_has_source === true && u.rep_plan_signal === 'BUY' && u.rep_disclaimer === 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।', JSON.stringify({ v: u.rep_verdict, d: u.rep_disclaimer }));
  check('spec settings normalize: risk clamped 2, day clamped 20, gold bool, tz utc', u.norm_risk_clamped === 2 && u.norm_day_clamped === 20 && u.norm_gold === true && u.norm_tz === 'utc', JSON.stringify({ r: u.norm_risk_clamped, d: u.norm_day_clamped, g: u.norm_gold, tz: u.norm_tz }));
} catch (e) {
  check('accuracy engine unit tests ran', false, e.message);
}

console.log('--- deploy resilience (login-after-deploy fix) ---');
// Direct access without .htaccess rewrite: api-analysis.php?route=/auth/status
r = await req('/api-analysis.php?route=/auth/status');
check('direct route fallback (?route=) returns JSON status', r.status === 200 && !!r.json && r.json.authenticated === false, JSON.stringify(r.json));
// Health diagnostic page parses and returns a JSON checklist (never leaks the password)
php.writeFile('/www/api-analysis-health.php', fs.readFileSync('public/api-analysis-health.php', 'utf8'));
r = await req('/api-analysis-health.php?format=json');
check('health page returns JSON checklist (>=8 checks)', r.status === 200 && !!r.json && Array.isArray(r.json.checks) && r.json.checks.length >= 8, JSON.stringify(r.json).slice(0, 120));
check('health page never leaks the admin password', !r.text.includes('Tradebd@2026'));
// Stub cURL to verify an attacker-supplied Host cannot direct the server-side health request.
php.writeFile('/www/api-analysis-health-mock.php', fs.readFileSync('public/api-analysis-health.php', 'utf8').replace(/\bcurl_(init|setopt_array|exec|getinfo|error|close)\b/g, 'test_curl_$1'));
const healthMock = `<?php
{
 foreach (['CURLOPT_RETURNTRANSFER','CURLOPT_TIMEOUT','CURLOPT_FOLLOWLOCATION','CURLOPT_SSL_VERIFYPEER','CURLINFO_HTTP_CODE','CURLINFO_CONTENT_TYPE'] as $i => $c) if (!defined($c)) define($c, 100 + $i);
 function test_curl_init($u) { file_put_contents('/www/.health-test-url', $u); return true; }
 function test_curl_setopt_array($c,$o) { return true; }
 function test_curl_exec($c) { return '{"authenticated":false}'; }
 function test_curl_getinfo($c,$o) { return $o === CURLINFO_HTTP_CODE ? 200 : 'application/json'; }
 function test_curl_error($c) { return ''; }
 function test_curl_close($c) {}
}
$_SERVER['HTTP_HOST']='127.0.0.1:12345'; $_GET['format']='json'; include '/www/api-analysis-health-mock.php';`;
const healthMockResult = await php.run({ code: healthMock });
check('health self-test ignores untrusted Host header', php.fileExists('/www/.health-test-url') && php.readFileAsText('/www/.health-test-url') === 'https://tradebd.online/api/analysis/auth/status', healthMockResult.text.slice(0, 350));

// Missing engine file -> clear JSON MISSING_FILE error, not an HTML fatal page
{
  const src = fs.readFileSync('public/api-analysis.php', 'utf8')
    .replace("foreach (['analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php'] as $tb_req)", "foreach (['ghost-engine.php'] as $tb_req)");
  php.writeFile('/www/api-analysis-missing.php', src);
  r = await req('/api-analysis-missing.php?route=/auth/status');
  check('missing engine -> JSON MISSING_FILE (not HTML)', r.status === 500 && !!r.json && r.json.code === 'MISSING_FILE', JSON.stringify(r.json));
}
// Git-deploy guard: every public/*.php backend must be copied by .cpanel.yml,
// otherwise it is missing on the server (the exact login-after-deploy bug).
{
  const cpanelYml = fs.readFileSync('.cpanel.yml', 'utf8');
  const phpFiles = fs.readdirSync('public').filter(f => f.endsWith('.php'));
  const missingFromDeploy = phpFiles.filter(f => !cpanelYml.includes(f));
  check('.cpanel.yml copies every public/*.php (Git deploy)', missingFromDeploy.length === 0, 'missing: ' + missingFromDeploy.join(', '));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

/**
 * ফ্রি AI প্রোভাইডার সিস্টেমের টেস্ট (ধাপ ৩)।
 * চালাতে: npx tsx scripts/test-ai-providers.mts
 * - শুদ্ধ ফাংশনের Node↔PHP প্যারিটি
 * - মক ট্রান্সপোর্টে ফেইলওভার / ফ্রি-গার্ড / key-রোটেশন / দ্বিতীয়-মতামত / গোপনীয়তা
 * - PHP রুট (অ্যাডমিন গেট, প্রোভাইডার/মডেল/সেটিংস/যোগ/টগল/চ্যাট)
 */
import { PHP, PHPRequestHandler } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import fs from 'fs';
import {
  filterOpenRouterFree, deriveTags, isFreeModel, privacyFilter, validateAiJson, overLimit,
  circuitUpdate, rankModels, extractDirection, runAI, runDiscovery, FREE_ONLY,
  setProviderKey, removeProviderKey, getKeys, keySource,
  type Provider, type ModelEntry, type RegistryStore, type UsageStore, type SettingsStore, type Transport,
} from '../server-ai-providers';

let pass = 0, fail = 0;
const ck = (n: string, c: boolean, x = '') => { c ? (pass++, console.log('  PASS  ' + n)) : (fail++, console.log('  FAIL  ' + n + ' ' + x)); };
const canon = (x: any): any => { if (Array.isArray(x)) return x.map(canon); if (x && typeof x === 'object') { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = canon(x[k]); return o; } return x; };
const eq = (a: any, b: any) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/* ---------------- PHP setup ---------------- */
const runtime = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } });
const php = new PHP(runtime); php.mkdir('/www');
for (const f of ['api-analysis.php', 'analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php']) php.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
php.writeFile('/www/providers.json', fs.readFileSync('providers.json', 'utf8'));
const phpFn = async (fn: string, args: any[]) => {
  const aj = JSON.stringify(args).replace(/'/g, "\\'");
  const r = await php.run({ code: `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);require_once '/www/analysis-engine.php';require_once '/www/ai-providers-engine.php';$a=json_decode('${aj}',true);echo json_encode(${fn}(...$a),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};

console.log('--- pure-function parity (Node ↔ PHP) ---');
ck('FREE_ONLY is locked true', FREE_ONLY === true);

const orList = [
  { id: 'a/free:free', pricing: { prompt: '0', completion: '0' } },
  { id: 'b/paid', pricing: { prompt: '0.001', completion: '0.002' } },
  { id: 'c/router', pricing: { prompt: '-1', completion: '-1' } },
  { id: 'd/free-but-paid', pricing: { prompt: '0', completion: '0.5' } },
  { id: 'e/zero-num', pricing: { prompt: 0, completion: 0 } },
];
ck('filterOpenRouterFree parity', eq(filterOpenRouterFree(orList), await phpFn('tb_ai_or_free', [orList])));
ck('filterOpenRouterFree excludes -1 and paid', eq(filterOpenRouterFree(orList), ['a/free:free', 'e/zero-num']));

for (const meta of [{ id: 'llama-3.3-70b-instruct:free', context_length: 131072, supported_parameters: ['response_format'] }, { id: 'gemini-2.0-flash', context_length: 1000000 }, { id: 'deepseek-r1', context_length: 8000 }, { id: 'tiny-3b', context_length: 4096 }]) {
  ck('deriveTags parity ' + meta.id, eq(deriveTags(meta), await phpFn('tb_ai_derive_tags', [meta])));
}

const orProvider: Provider = { id: 'openrouter', name: 'OR', adapter: 'openai', baseUrl: 'https://or', keyEnv: 'K', modelsEndpoint: '/models', freeRule: 'zero-price', approvedFreeModels: [], limits: { perMinute: 5, perDay: 10 }, priority: 1, enabled: true, billingWarning: false };
const declProvider: Provider = { ...orProvider, id: 'groq', freeRule: 'declared', approvedFreeModels: ['llama-3.3-70b-versatile'] };
ck('isFreeModel zero-price parity', eq(isFreeModel(orProvider, 'a/free:free', ['a/free:free']), await phpFn('tb_ai_is_free', [orProvider, 'a/free:free', ['a/free:free']])));
ck('isFreeModel zero-price rejects unlisted', isFreeModel(orProvider, 'b/paid', ['a/free:free']) === false);
ck('isFreeModel declared parity', eq(isFreeModel(declProvider, 'llama-3.3-70b-versatile', []), await phpFn('tb_ai_is_free', [declProvider, 'llama-3.3-70b-versatile', []])));
ck('isFreeModel declared rejects unapproved', isFreeModel(declProvider, 'some-paid-model', []) === false);

const privacySamples = [
  'my key sk-abcdefghij1234567890 and email test@example.com',
  'password: SuperSecret123 phone +8801712345678',
  'OPENROUTER_API_KEY=sk-or-abcdef123456789',
  'balance: $1500.50 and ব্যালেন্স ৳2000',
  'Bearer abcdefghijklmnop123456 token',
  'পাসওয়ার্ড: goBengali123 normal text',
];
for (let i = 0; i < privacySamples.length; i++) {
  const n = privacyFilter(privacySamples[i]); const p = await phpFn('tb_ai_privacy', [privacySamples[i]]);
  ck('privacyFilter parity #' + i, n === p, JSON.stringify({ n, p }));
}
ck('privacyFilter redacts key+email', privacyFilter(privacySamples[0]).includes('[REDACTED_KEY]') && privacyFilter(privacySamples[0]).includes('[REDACTED_EMAIL]'));
ck('privacyFilter redacts password+phone', privacyFilter(privacySamples[1]).includes('[REDACTED_PASSWORD]') && privacyFilter(privacySamples[1]).includes('[REDACTED_PHONE]'));
ck('privacyFilter redacts env line', privacyFilter(privacySamples[2]).includes('[REDACTED_ENV]'));

ck('validateAiJson valid parity', eq(validateAiJson('{"signal":"BUY","score":80}', ['signal', 'score']), await phpFn('tb_ai_validate', ['{"signal":"BUY","score":80}', ['signal', 'score']])));
ck('validateAiJson missing key parity', eq(validateAiJson('{"signal":"BUY"}', ['signal', 'score']), await phpFn('tb_ai_validate', ['{"signal":"BUY"}', ['signal', 'score']])));
ck('validateAiJson array rejected', validateAiJson('[1,2]', ['x']).ok === false);
ck('validateAiJson bad json rejected', validateAiJson('not json', ['x']).ok === false);

const usageAtLimit: UsageStore = { version: 1, providers: { openrouter: { dayKey: '2026-12-02', dayCount: 10, minKey: Math.floor(Date.UTC(2026, 11, 2) / 60000), minCount: 5 } }, models: {} };
const nowFixed = Date.UTC(2026, 11, 2, 12, 0, 0);
ck('overLimit day parity', eq(overLimit(orProvider, usageAtLimit, nowFixed), await phpFn('tb_ai_over_limit', [orProvider, usageAtLimit, nowFixed])));
ck('overLimit true at day cap', overLimit(orProvider, usageAtLimit, nowFixed) === true);
ck('overLimit false under cap', overLimit(orProvider, { version: 1, providers: { openrouter: { dayKey: '2026-12-02', dayCount: 1, minKey: 0, minCount: 0 } }, models: {} }, nowFixed) === false);

const baseEntry: ModelEntry = { id: 'openrouter::m', providerId: 'openrouter', modelId: 'm', name: 'm', tags: [], status: 'active', free: true, lastTestAt: 0, lastTestOk: null, avgMs: 0, failStreak: 2, cooldownUntil: 0, addedAt: 0, removedAt: 0 };
ck('circuit 3rd fail -> cooldown parity', eq(circuitUpdate(baseEntry, true, nowFixed), await phpFn('tb_ai_circuit', [baseEntry, true, nowFixed])));
ck('circuit 3rd fail sets cooldown', circuitUpdate(baseEntry, true, nowFixed).status === 'cooldown');
ck('circuit success resets parity', eq(circuitUpdate({ ...baseEntry, status: 'cooldown', failStreak: 3, cooldownUntil: nowFixed + 1000 }, false, nowFixed), await phpFn('tb_ai_circuit', [{ ...baseEntry, status: 'cooldown', failStreak: 3, cooldownUntil: nowFixed + 1000 }, false, nowFixed])));

// rankModels parity
const mk = (id: string, pid: string, tags: string[], avgMs: number): ModelEntry => ({ id: pid + '::' + id, providerId: pid, modelId: id, name: id, tags, status: 'active', free: true, lastTestAt: 0, lastTestOk: true, avgMs, failStreak: 0, cooldownUntil: 0, addedAt: 0, removedAt: 0 });
const reg: RegistryStore = { version: 1, updatedAt: 0, models: [mk('small-fast', 'groq', ['fast'], 100), mk('big-reason', 'openrouter', ['reasoning', 'big'], 500), mk('big2', 'groq', ['big'], 300)] };
const provs: Provider[] = [orProvider, { ...declProvider, priority: 2 }];
const keyMap = { openrouter: true, groq: true };
const emptyUsage: UsageStore = { version: 1, providers: {}, models: {} };
const nRank = rankModels('analysis', reg, provs, emptyUsage, nowFixed, keyMap, []).map(x => x.model.id);
const pRank = (await phpFn('tb_ai_rank', ['analysis', reg, provs, emptyUsage, nowFixed, keyMap, []])).map((x: any) => x.model.id);
ck('rankModels analysis parity (reasoning first)', eq(nRank, pRank), JSON.stringify({ nRank, pRank }));
ck('rankModels analysis puts reasoning+big first', nRank[0] === 'openrouter::big-reason');
const nRankSmall = rankModels('small', reg, provs, emptyUsage, nowFixed, keyMap, []).map(x => x.model.id);
ck('rankModels small puts fast first', nRankSmall[0] === 'groq::small-fast');

for (const [txt, dir] of [['BUY now', 'BUY'], ['সেল করুন', 'SELL'], ['এখন ট্রেড নয়', 'NO_TRADE'], ['hello', null]] as Array<[string, string | null]>) {
  ck('extractDirection parity ' + txt, eq(extractDirection(txt), await phpFn('tb_ai_extract_direction', [txt])));
}

/* ---------------- Node orchestration with MOCK transport ---------------- */
console.log('--- orchestration (mock transport) ---');
const settings: SettingsStore = { version: 1, secondOpinion: false, dailyDiscovery: true, overrides: {}, extraProviders: [], approvedModels: {}, disabledModels: [], changeLog: [], lastDiscoveryAt: 0, lastSuccess: {} };
const provA: Provider = { ...orProvider, id: 'provA', baseUrl: 'https://a.example/v1', priority: 1 };
const provB: Provider = { ...orProvider, id: 'provB', baseUrl: 'https://b.example/v1', priority: 2 };
const reg2: RegistryStore = { version: 1, updatedAt: 0, models: [mk('m1', 'provA', ['reasoning', 'big'], 100), mk('m2', 'provB', ['big'], 100)] };
const keyMap2 = { provA: ['keyA'], provB: ['keyB'] };
const discFree = { provA: ['m1'], provB: ['m2'] };
const msgs = [{ role: 'system' as const, content: 'sys' }, { role: 'user' as const, content: 'hi' }];

// failover: A fails (500), B succeeds
const mockFailover: Transport = async (url) => {
  if (url.includes('a.example')) return { ok: false, status: 500, json: null, text: 'err' };
  return { ok: true, status: 200, json: { choices: [{ message: { content: 'BUY answer' } }] }, text: '' };
};
let r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockFailover, now: nowFixed });
ck('failover: A fails -> B succeeds', r2.ok && r2.providerId === 'provB' && r2.tried.some(t => t.providerId === 'provA'), JSON.stringify({ ok: r2.ok, p: r2.providerId, tried: r2.tried }));

// all fail -> Bengali error, no fabricated text
const mockAllFail: Transport = async () => ({ ok: false, status: 429, json: null, text: 'limit' });
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockAllFail, now: nowFixed });
ck('all fail -> Bengali error, no answer', !r2.ok && r2.text === '' && /সব ফ্রি AI সার্ভিস ব্যর্থ/.test(r2.error || ''), JSON.stringify(r2.error));

// free guard: model not in discovered free list -> NOT_FREE, never called
let calledPaid = false;
const mockGuard: Transport = async () => { calledPaid = true; return { ok: true, status: 200, json: { choices: [{ message: { content: 'x' } }] }, text: '' }; };
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA], usage: emptyUsage, settings, keyMap: { provA: ['k'] }, accountMap: {}, discoveredFree: { provA: [] }, transport: mockGuard, now: nowFixed });
ck('free guard: unlisted model never called', !r2.ok && !calledPaid && r2.tried.some(t => t.error === 'NOT_FREE'), JSON.stringify(r2.tried));

// key rotation: 2 keys, first fails, second succeeds
const provK: Provider = { ...provA, id: 'provK', baseUrl: 'https://k.example/v1' };
const regK: RegistryStore = { version: 1, updatedAt: 0, models: [mk('mk', 'provK', ['big'], 100)] };
const mockKeys: Transport = async (_url, opts) => {
  const auth = opts.headers?.Authorization || '';
  if (auth.includes('badkey')) return { ok: false, status: 401, json: null, text: 'bad' };
  return { ok: true, status: 200, json: { choices: [{ message: { content: 'ok with good key' } }] }, text: '' };
};
r2 = await runAI({ task: 'analysis', messages: msgs, registry: regK, providers: [provK], usage: emptyUsage, settings, keyMap: { provK: ['badkey', 'goodkey'] }, accountMap: {}, discoveredFree: { provK: ['mk'] }, transport: mockKeys, now: nowFixed });
ck('key rotation: bad key -> good key succeeds', r2.ok && r2.text === 'ok with good key', JSON.stringify({ ok: r2.ok, t: r2.text }));

// privacy: secret in message is redacted BEFORE sending
let sentBody = '';
const mockPrivacy: Transport = async (_url, opts) => { sentBody = opts.body || ''; return { ok: true, status: 200, json: { choices: [{ message: { content: 'done' } }] }, text: '' }; };
await runAI({ task: 'analysis', messages: [{ role: 'user', content: 'my key sk-secret1234567890abcd' }], registry: regK, providers: [provK], usage: emptyUsage, settings, keyMap: { provK: ['k'] }, accountMap: {}, discoveredFree: { provK: ['mk'] }, transport: mockPrivacy, now: nowFixed });
ck('privacy: secret redacted before send', sentBody.includes('[REDACTED_KEY]') && !sentBody.includes('sk-secret1234567890abcd'), sentBody.slice(0, 120));

// second opinion: agree vs disagree
const mockSecond: Transport = async (url) => ({ ok: true, status: 200, json: { choices: [{ message: { content: url.includes('a.example') ? 'BUY' : 'BUY' } }] }, text: '' });
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings: { ...settings, secondOpinion: true }, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockSecond, now: nowFixed });
ck('second opinion: same direction -> agree', r2.ok && r2.secondOpinion?.agree === true, JSON.stringify(r2.secondOpinion));
const mockSecondDis: Transport = async (url) => ({ ok: true, status: 200, json: { choices: [{ message: { content: url.includes('a.example') ? 'BUY' : 'SELL' } }] }, text: '' });
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings: { ...settings, secondOpinion: true }, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockSecondDis, now: nowFixed });
ck('second opinion: different direction -> disagree', r2.ok && r2.secondOpinion?.agree === false, JSON.stringify(r2.secondOpinion));

// no active model -> clear Bengali notice
r2 = await runAI({ task: 'analysis', messages: msgs, registry: { version: 1, updatedAt: 0, models: [] }, providers: [provA], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockFailover, now: nowFixed });
ck('no model -> Bengali notice', !r2.ok && /কোনো সক্রিয় ফ্রি AI মডেল নেই/.test(r2.error || ''), JSON.stringify(r2.error));

/* ---------------- auto-setup on key save (runDiscovery scoped) ---------------- */
console.log('--- auto-setup (runDiscovery scoped + probeLimit) ---');
const mockDiscover: Transport = async (url, opts) => {
  if ((opts.method || 'GET') === 'GET') {
    return { ok: true, status: 200, json: { data: [
      { id: 'm1:free', pricing: { prompt: '0', completion: '0' } },
      { id: 'm2:free', pricing: { prompt: '0', completion: '0' } },
      { id: 'm3:free', pricing: { prompt: '0', completion: '0' } },
      { id: 'paid-model', pricing: { prompt: '0.1', completion: '0.1' } },
    ] }, text: '' };
  }
  return { ok: true, status: 200, json: { choices: [{ message: { content: 'OK' } }] }, text: '' };
};
const discReg: RegistryStore = { version: 1, updatedAt: 0, models: [] };
const discSettings: SettingsStore = { ...settings, changeLog: [] };
const dr = await runDiscovery({ providers: [orProvider], settings: discSettings, registry: discReg, keyMap: { openrouter: ['k'] }, accountMap: {}, transport: mockDiscover, onlyProviderId: 'openrouter', probeLimit: 2, now: nowFixed });
ck('auto-setup adds only free models (paid excluded)', dr.added === 3 && dr.registry.models.every(m => m.modelId !== 'paid-model'), JSON.stringify({ added: dr.added }));
ck('auto-setup probeLimit activates only 2', dr.active === 2 && dr.registry.models.filter(m => m.status === 'active').length === 2 && dr.registry.models.filter(m => m.status === 'testing').length === 1, JSON.stringify({ active: dr.active }));
ck('auto-setup marks discovered free set', eq(dr.discoveredFree.openrouter?.sort(), ['m1:free', 'm2:free', 'm3:free']));

/* ---------------- admin key store (Node) ---------------- */
console.log('--- admin key store (Node) ---');
const keyProv: Provider = { ...orProvider, id: 'keytestprov', keyEnv: 'KEYTEST_ENV_NOT_SET' };
ck('setProviderKey stores key', setProviderKey('keytestprov', 'sk-test-abc123') === true);
ck('getKeys reads panel key', eq(getKeys(keyProv), ['sk-test-abc123']));
ck('keySource is panel', keySource(keyProv) === 'panel');
ck('panel key overrides env (multiple keys)', setProviderKey('keytestprov', 'sk-one,sk-two') && eq(getKeys(keyProv), ['sk-one', 'sk-two']));
ck('removeProviderKey clears panel key', removeProviderKey('keytestprov') === true && getKeys(keyProv).length === 0 && keySource(keyProv) === 'none');
try { fs.unlinkSync('.tradebd-ai-keys.php'); } catch { /* cleanup */ }

/* ---------------- PHP routes ---------------- */
console.log('--- PHP routes (admin-gated) ---');
const handler = new PHPRequestHandler({ php, documentRoot: '/www', absoluteUrl: 'http://localhost', cookieStore: false, rewriteRules: [{ match: /^\/api\/analysis(\/.*)?$/, replacement: '/api-analysis.php' }] });
const req = async (path: string, o: { method?: string; token?: string; csrf?: string; body?: any } = {}) => {
  const headers: Record<string, string> = {};
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  if (o.csrf) headers['x-csrf-token'] = o.csrf;
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await handler.request({ url: path, method: (o.method || 'GET') as any, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
  let json: any = null; try { json = JSON.parse(res.text); } catch { /* */ }
  return { status: res.httpStatusCode, json, text: res.text };
};
let rr = await req('/api/analysis/bot/ai/providers');
ck('ai providers gated 401', rr.status === 401 && rr.json?.code === 'AUTH_REQUIRED', JSON.stringify(rr.json));
const login = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
const tok = login.json?.token, csrf = login.json?.csrfToken;
rr = await req('/api/analysis/bot/ai/providers', { token: tok });
ck('ai providers list 9 + freeOnly locked', rr.status === 200 && rr.json.providers.length === 9 && rr.json.freeOnly === true && rr.json.freeOnlyLocked === true, JSON.stringify(rr.json).slice(0, 120));
ck('openrouter key absent (no env)', rr.json.providers.find((p: any) => p.id === 'openrouter').keyPresent === false);
rr = await req('/api/analysis/bot/ai/models', { token: tok });
ck('ai models empty initially', rr.status === 200 && rr.json.count === 0);
rr = await req('/api/analysis/bot/ai/settings', { method: 'POST', token: tok, csrf, body: { secondOpinion: true, freeOnly: false } });
ck('settings secondOpinion on; freeOnly ignored', rr.status === 200 && rr.json.secondOpinion === true && rr.json.freeOnly === true, JSON.stringify(rr.json));
rr = await req('/api/analysis/bot/ai/providers', { method: 'POST', token: tok, csrf, body: { id: 'testprov', name: 'Test', baseUrl: 'https://test.example/v1', keyEnv: 'TEST_KEY' } });
ck('add provider success', rr.status === 200 && rr.json.provider?.id === 'testprov', JSON.stringify(rr.json).slice(0, 100));
rr = await req('/api/analysis/bot/ai/providers', { method: 'POST', token: tok, csrf, body: { id: 'testprov', name: 'Test', baseUrl: 'https://test.example/v1', keyEnv: 'TEST_KEY' } });
ck('add duplicate provider 409', rr.status === 409);
rr = await req('/api/analysis/bot/ai/providers/openrouter/toggle', { method: 'POST', token: tok, csrf, body: {} });
ck('provider toggle disables', rr.status === 200 && rr.json.enabled === false, JSON.stringify(rr.json));
rr = await req('/api/analysis/bot/ai/providers/openrouter/priority', { method: 'POST', token: tok, csrf, body: { priority: 5 } });
ck('provider priority set 5', rr.status === 200 && rr.json.priority === 5);
rr = await req('/api/analysis/bot/ai/history', { token: tok });
ck('history has change entries', rr.status === 200 && Array.isArray(rr.json.changeLog) && rr.json.changeLog.length >= 1);
rr = await req('/api/analysis/bot/chat', { method: 'POST', token: tok, csrf, body: { question: 'EUR/USD বিশ্লেষণ করুন' } });
ck('chat no-key -> Bengali notice (no fabricated answer)', rr.status === 200 && rr.json.status === 'error' && /কোনো সক্রিয় ফ্রি AI মডেল নেই/.test(rr.json.error || ''), JSON.stringify(rr.json).slice(0, 150));
ck('chat error carries disclaimer', rr.json.disclaimer === 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।');
// model toggle (seed a model)
php.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, updatedAt: 0, models: [mk('m1', 'openrouter', ['big'], 100)] }));
rr = await req('/api/analysis/bot/ai/models/toggle', { method: 'POST', token: tok, csrf, body: { id: 'openrouter::m1', enabled: false } });
ck('model toggle disables', rr.status === 200 && rr.json.enabled === false, JSON.stringify(rr.json));
rr = await req('/api/analysis/bot/ai/settings', { method: 'POST', token: tok, csrf: undefined, body: { secondOpinion: false } });
ck('ai settings without CSRF 403', rr.status === 403 && rr.json?.code === 'CSRF_INVALID', JSON.stringify(rr.json));

// admin key connection (panel) — key stored server-side, NEVER returned
rr = await req('/api/analysis/bot/ai/keys', { method: 'POST', token: tok, csrf, body: { providerId: 'openrouter', key: 'sk-or-secret-test-123456' } });
ck('set key success + panel source', rr.status === 200 && rr.json.keyPresent === true && rr.json.keySource === 'panel', JSON.stringify(rr.json));
ck('set key response NEVER leaks the key', !rr.text.includes('sk-or-secret-test-123456'), rr.text);
rr = await req('/api/analysis/bot/ai/providers', { token: tok });
ck('providers reflects panel key', rr.json.providers.find((p: any) => p.id === 'openrouter').keyPresent === true && rr.json.providers.find((p: any) => p.id === 'openrouter').keySource === 'panel');
rr = await req('/api/analysis/bot/ai/keys', { method: 'POST', token: tok, csrf, body: { providerId: 'openrouter', key: 'bad key with space' } });
ck('set key rejects whitespace 400', rr.status === 400);
rr = await req('/api/analysis/bot/ai/keys', { method: 'POST', token: tok, body: { providerId: 'openrouter', key: 'sk-x' } });
ck('set key without CSRF 403', rr.status === 403 && rr.json?.code === 'CSRF_INVALID');
rr = await req('/api/analysis/bot/ai/keys', { method: 'POST', body: { providerId: 'openrouter', key: 'sk-x' } });
ck('set key gated 401', rr.status === 401);
rr = await req('/api/analysis/bot/ai/keys/remove', { method: 'POST', token: tok, csrf, body: { providerId: 'openrouter' } });
ck('remove key -> no key (no env)', rr.status === 200 && rr.json.keyPresent === false, JSON.stringify(rr.json));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

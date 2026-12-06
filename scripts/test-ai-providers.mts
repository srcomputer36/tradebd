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
  filterOpenRouterFree, deriveTags, isFreeModel, privacyFilter, validateAiJson, overLimit, researchChatMessages,
  circuitUpdate, rankModels, extractDirection, runAI, runDiscovery, discoverProvider, FREE_ONLY, providerStatus, probeModel, autoSetupProbeTimeoutMs,
  setProviderKey, removeProviderKey, getKeys, keySource,
  eloExpected, eloUpdate, applyVote, voteBoost, pickBattlePair, leaderboard, loadVotes, saveVotes,
  ELO_START, ELO_K,
  type Provider, type ModelEntry, type RegistryStore, type UsageStore, type SettingsStore, type Transport, type VoteStore,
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
const researchSeed = [{ role: 'system' as const, content: 'Base rules' }, { role: 'user' as const, content: 'data' }];
const researchNode = researchChatMessages(researchSeed);
ck('research instruction Node/PHP parity', eq(researchNode, await phpFn('tb_ai_research_messages', [researchSeed])));
ck('research is one model, no fabricated macro', researchNode[0].content.includes('স্বাধীন এজেন্ট বা ভোটের দাবি করবেন না') && researchNode[0].content.includes('যাচাই করা হয়নি'));
ck('research does not mutate original messages', researchSeed[0].content === 'Base rules' && researchNode[1].content === 'data');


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

// secondOpinion counts usage for BOTH providers (free-quota fix)
const usageSO: UsageStore = { version: 1, providers: {}, models: {} };
await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: usageSO, settings: { ...settings, secondOpinion: true }, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockSecond, now: nowFixed });
ck('second opinion bumps usage for both providers', (usageSO.providers.provA?.dayCount || 0) >= 1 && (usageSO.providers.provB?.dayCount || 0) >= 1, JSON.stringify(usageSO.providers));
// secondOpinion skips a provider already at its free limit
const dkSO = new Date(nowFixed).toISOString().slice(0, 10);
const usageFull: UsageStore = { version: 1, providers: { provB: { dayKey: dkSO, dayCount: provB.limits.perDay, minKey: Math.floor(nowFixed / 60000), minCount: 0 } }, models: {} };
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: usageFull, settings: { ...settings, secondOpinion: true }, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockSecond, now: nowFixed });
ck('second opinion skips over-limit provider', r2.ok && r2.secondOpinion === null, JSON.stringify(r2.secondOpinion));
// multi-key failures accumulate failStreak toward cooldown (not reset per key)
const regMK: RegistryStore = { version: 1, updatedAt: 0, models: [mk('mm', 'provK', ['big'], 100)] };
const mkUpdates: ModelEntry[] = [];
const mockAllFailK: Transport = async () => ({ ok: false, status: 401, json: null, text: 'bad' });
await runAI({ task: 'analysis', messages: msgs, registry: regMK, providers: [provK], usage: emptyUsage, settings, keyMap: { provK: ['b1', 'b2', 'b3'] }, accountMap: {}, discoveredFree: { provK: ['mm'] }, transport: mockAllFailK, now: nowFixed, onModelUpdate: (m) => { mkUpdates.push(m); } });
ck('multi-key failures accumulate failStreak to cooldown', mkUpdates.length === 3 && mkUpdates[2].failStreak === 3 && mkUpdates[2].status === 'cooldown', JSON.stringify(mkUpdates.map(m => ({ f: m.failStreak, s: m.status }))));

// no active model -> clear Bengali notice
r2 = await runAI({ task: 'analysis', messages: msgs, registry: { version: 1, updatedAt: 0, models: [] }, providers: [provA], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockFailover, now: nowFixed });
ck('no model -> Bengali notice', !r2.ok && /কোনো সক্রিয় ফ্রি AI মডেল নেই/.test(r2.error || ''), JSON.stringify(r2.error));

// preferModelId: chosen model tried first even if lower-ranked
const mockTag: Transport = async (url) => ({ ok: true, status: 200, json: { choices: [{ message: { content: url.includes('a.example') ? 'FROM_A' : 'FROM_B' } }] }, text: '' });
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockTag, now: nowFixed, preferModelId: 'provB::m2' });
ck('preferModelId picks chosen model first', r2.ok && r2.providerId === 'provB' && r2.text === 'FROM_B', JSON.stringify({ p: r2.providerId, t: r2.text }));
// preferModelId failover: chosen fails -> falls back to other
const mockPreferFail: Transport = async (url) => url.includes('b.example') ? { ok: false, status: 500, json: null, text: 'err' } : { ok: true, status: 200, json: { choices: [{ message: { content: 'FROM_A' } }] }, text: '' };
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockPreferFail, now: nowFixed, preferModelId: 'provB::m2' });
ck('preferModelId failover when chosen fails', r2.ok && r2.providerId === 'provA', JSON.stringify({ p: r2.providerId }));
// onlyModelId: battle side — no failover, chosen fails -> error (not other model)
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockPreferFail, now: nowFixed, onlyModelId: 'provB::m2' });
ck('onlyModelId no failover (battle integrity)', !r2.ok && r2.tried.every(t => t.providerId === 'provB' && t.modelId === 'm2'), JSON.stringify(r2.tried));
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockTag, now: nowFixed, onlyModelId: 'provA::m1' });
ck('onlyModelId runs exactly the chosen model', r2.ok && r2.providerId === 'provA' && r2.text === 'FROM_A', JSON.stringify({ p: r2.providerId }));
// onlyModelId unknown -> no model notice
r2 = await runAI({ task: 'analysis', messages: msgs, registry: reg2, providers: [provA, provB], usage: emptyUsage, settings, keyMap: keyMap2, accountMap: {}, discoveredFree: discFree, transport: mockTag, now: nowFixed, onlyModelId: 'nope::x' });
ck('onlyModelId unknown -> no active model', !r2.ok && /কোনো সক্রিয় ফ্রি AI মডেল নেই/.test(r2.error || ''));

/* ---------------- providerStatus signupUrl parity (real catalog) ---------------- */
console.log('--- providerStatus signupUrl parity (Node ↔ PHP) ---');
const catalog = JSON.parse(fs.readFileSync('providers.json', 'utf8')).providers as Provider[];
const psSettings: SettingsStore = { version: 1, secondOpinion: false, dailyDiscovery: false, overrides: {}, extraProviders: [], approvedModels: {}, disabledModels: [], changeLog: [], lastDiscoveryAt: 0, lastSuccess: {} };
const psReg: RegistryStore = { version: 1, updatedAt: 0, models: [] };
const psUsage: UsageStore = { version: 1, providers: {}, models: {} };
const psKeys: Record<string, string[]> = {}; for (const p of catalog) psKeys[p.id] = [];
const nPs = providerStatus(catalog, psSettings, psUsage, psReg, psKeys, nowFixed);
// আলাদা PHP রানটাইম + tb_env stub (মূল রানটাইমের api-analysis.php সংজ্ঞা নষ্ট না করতে)।
const rtPS = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 4 } });
const phpPS = new PHP(rtPS); phpPS.mkdir('/www');
for (const f of ['analysis-engine.php', 'ai-providers-engine.php']) phpPS.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
const psArgs = JSON.stringify([catalog, psSettings, psUsage, psReg, psKeys, nowFixed]).replace(/'/g, "\\'");
const psCode = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
  if(!function_exists('tb_env')){ function tb_env($n){ return null; } }
  require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
  $a=json_decode('${psArgs}',true); echo json_encode(tb_ai_provider_status(...$a),JSON_UNESCAPED_UNICODE);`;
const pPs = JSON.parse((await phpPS.run({ code: psCode })).text);
ck('providerStatus count parity (9)', nPs.length === pPs.length && nPs.length === 9, JSON.stringify({ n: nPs.length, p: pPs.length }));
ck('providerStatus signupUrl parity (all 9)', eq(nPs.map(x => x.signupUrl), pPs.map((x: any) => x.signupUrl)), JSON.stringify({ n: nPs.map(x => x.signupUrl), p: pPs.map((x: any) => x.signupUrl) }));
ck('providerStatus signupUrl all https', nPs.every(x => typeof x.signupUrl === 'string' && x.signupUrl.startsWith('https://')));
// ক্যাটালগ-উদ্ভূত স্থির ফিল্ডের প্যারিটি (keySource/keyPresent লাইভ store-নির্ভর, তাই বাদ)।
const psStatic = (x: any) => ({ id: x.id, name: x.name, adapter: x.adapter, enabled: x.enabled, priority: x.priority, billingWarning: x.billingWarning, note_bn: x.note_bn, signupUrl: x.signupUrl, keyEnv: x.keyEnv, limits: x.limits });
ck('providerStatus static-field parity (canon)', eq(nPs.map(psStatic), pPs.map(psStatic)));

/* ---------------- Arena: Elo / ভোট / ব্যাটল-পেয়ার / leaderboard প্যারিটি ---------------- */
console.log('--- arena pure-function parity (Node ↔ PHP) ---');
ck('ELO_START=1000, K=24', ELO_START === 1000 && ELO_K === 24);
for (const [ra, rb] of [[1000, 1000], [1200, 1000], [900, 1100], [1000, 1400]]) {
  const n = eloExpected(ra, rb); const ph = await phpFn('tb_ai_elo_expected', [ra, rb]);
  ck('eloExpected parity ' + ra + '/' + rb, Math.abs(n - ph) < 1e-9, JSON.stringify({ n, ph }));
}
for (const [ra, rb, sc] of [[1000, 1000, 1], [1000, 1000, 0], [1000, 1000, 0.5], [1200, 1000, 0], [950, 1050, 1]]) {
  const n = eloUpdate(ra, rb, sc); const ph = await phpFn('tb_ai_elo_update', [ra, rb, sc]);
  ck('eloUpdate parity ' + ra + '/' + rb + '/' + sc, eq(n, ph), JSON.stringify({ n, ph }));
}
ck('eloUpdate winner gains, loser drops', eloUpdate(1000, 1000, 1)[0] > 1000 && eloUpdate(1000, 1000, 1)[1] < 1000);
ck('eloUpdate tie at equal ratings = no change', eq(eloUpdate(1000, 1000, 0.5), [1000, 1000]));
ck('eloUpdate conserves total (equal start)', eloUpdate(1000, 1000, 1)[0] + eloUpdate(1000, 1000, 1)[1] === 2000);

const emptyVotes: VoteStore = { version: 1, elo: {}, wins: {}, votes: 0, history: [] };
for (const winner of ['a', 'b', 'tie'] as const) {
  const n = applyVote(emptyVotes, 'provA::m1', 'provB::m2', winner, nowFixed);
  const ph = await phpFn('tb_ai_apply_vote', [emptyVotes, 'provA::m1', 'provB::m2', winner, nowFixed]);
  ck('applyVote parity winner=' + winner, eq(n, ph), JSON.stringify({ n: n.elo, ph: ph.elo }));
}
const v1 = applyVote(emptyVotes, 'provA::m1', 'provB::m2', 'a', nowFixed);
ck('applyVote increments votes + wins', v1.votes === 1 && v1.wins['provA::m1'] === 1 && !v1.wins['provB::m2']);
ck('applyVote records history', v1.history.length === 1 && v1.history[0].winner === 'a');
ck('applyVote does not mutate input', emptyVotes.votes === 0 && Object.keys(emptyVotes.elo).length === 0);
const v2 = applyVote(v1, 'provA::m1', 'provB::m2', 'a', nowFixed + 1);
ck('applyVote winner elo rises with wins', v2.elo['provA::m1'] > v1.elo['provA::m1']);

for (const [elo, id] of [[{}, 'x'], [{ x: 1000 }, 'x'], [{ x: 1200 }, 'x'], [{ x: 800 }, 'x'], [{ x: 2000 }, 'x'], [{ x: 100 }, 'x']] as Array<[Record<string, number>, string]>) {
  const n = voteBoost(elo, id); const ph = await phpFn('tb_ai_vote_boost', [elo, id]);
  ck('voteBoost parity ' + JSON.stringify(elo), n === ph, JSON.stringify({ n, ph }));
}
ck('voteBoost clamps to ±2', voteBoost({ x: 5000 }, 'x') === 2 && voteBoost({ x: 0 }, 'x') === -2);
ck('voteBoost unknown model = 0', voteBoost({}, 'nope') === 0);

// rankModels with elo boost parity
const eloBoost = { 'groq::small-fast': 1300 };
const nRankElo = rankModels('analysis', reg, provs, emptyUsage, nowFixed, keyMap, [], eloBoost).map(x => x.model.id);
const pRankElo = (await phpFn('tb_ai_rank', ['analysis', reg, provs, emptyUsage, nowFixed, keyMap, [], eloBoost])).map((x: any) => x.model.id);
ck('rankModels elo-boost parity', eq(nRankElo, pRankElo), JSON.stringify({ nRankElo, pRankElo }));

// pickBattlePair parity (different providers)
const rankedForBattle = rankModels('analysis', reg2, [provA, provB], emptyUsage, nowFixed, { provA: true, provB: true }, []);
for (const [pa, pb] of [['', ''], ['provA::m1', 'provB::m2'], ['provB::m2', ''], ['nonexistent', '']] as Array<[string, string]>) {
  const n = pickBattlePair(rankedForBattle, pa || undefined, pb || undefined).map(x => x.model.id);
  const ph = (await phpFn('tb_ai_pick_battle_pair', [rankedForBattle, pa, pb])).map((x: any) => x.model.id);
  ck('pickBattlePair parity ' + pa + '/' + pb, eq(n, ph), JSON.stringify({ n, ph }));
}
const bp = pickBattlePair(rankedForBattle);
ck('pickBattlePair picks 2 different providers', bp.length === 2 && bp[0].provider.id !== bp[1].provider.id);
ck('pickBattlePair empty ranked -> []', pickBattlePair([]).length === 0);
const singleProv = rankModels('analysis', regK, [provK], emptyUsage, nowFixed, { provK: true }, []);
ck('pickBattlePair single provider -> 1 side', pickBattlePair(singleProv).length === 1);

// leaderboard parity
const lbStore = applyVote(applyVote(emptyVotes, 'provA::m1', 'provB::m2', 'a', nowFixed), 'provA::m1', 'provB::m2', 'a', nowFixed + 1);
const nLb = leaderboard(lbStore, reg2);
const pLb = await phpFn('tb_ai_leaderboard', [lbStore, reg2, 20]);
ck('leaderboard parity', eq(nLb, pLb), JSON.stringify({ nLb, pLb }));
ck('leaderboard sorts by elo desc', nLb[0].modelId === 'provA::m1' && nLb[0].elo >= nLb[1].elo);
ck('leaderboard excludes inactive/removed', leaderboard(lbStore, { version: 1, updatedAt: 0, models: [{ ...reg2.models[0], status: 'inactive' }, reg2.models[1]] }).every(r => r.modelId !== 'provA::m1'));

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

/* ---------------- per-adapter discovery fix (Gemini/Cloudflare/GitHub/Groq) ---------------- */
console.log('--- per-adapter model discovery (non-OpenRouter keys) ---');
// Node mock transport: captures url+headers, returns canned list.
const capDiscover = (listJson: any) => { const cap: any = {}; const t: Transport = async (url, opts) => { cap.url = url; cap.headers = opts.headers || {}; cap.method = opts.method || 'GET'; return { ok: true, status: 200, json: listJson, text: '' }; }; return { t, cap }; };
// Fresh PHP runtime with a MOCK tb_ai_http (defined before the engine so the guard keeps the mock).
const rtD = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 2 } });
const phpD = new PHP(rtD); phpD.mkdir('/www');
for (const f of ['analysis-engine.php', 'ai-providers-engine.php']) phpD.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
const phpDiscover = async (p: Provider, key: string, account: string, mockJson: any) => {
  const aj = JSON.stringify([p, key, account]).replace(/'/g, "\\'");
  const mj = JSON.stringify(mockJson).replace(/'/g, "\\'");
  const code = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
    if(!function_exists('tb_ai_http')){ function tb_ai_http($u,$m,$h,$b){ $GLOBALS['cap']=['url'=>$u,'headers'=>$h,'method'=>$m]; return ['ok'=>true,'status'=>200,'json'=>json_decode($GLOBALS['mj'],true),'text'=>'']; } }
    $GLOBALS['mj']='${mj}';
    require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
    $a=json_decode('${aj}',true); $res=tb_ai_discover_provider(...$a);
    echo json_encode(['result'=>$res,'cap'=>$GLOBALS['cap']],JSON_UNESCAPED_UNICODE);`;
  const r = await phpD.run({ code });
  return JSON.parse(r.text);
};
const baseDecl: Provider = { ...orProvider, freeRule: 'declared' };

// Gemini: x-goog-api-key header (not Bearer) + strip "models/" prefix + only approved free.
const gemP: Provider = { ...baseDecl, id: 'gemini', adapter: 'gemini', baseUrl: 'https://gl', modelsEndpoint: '/models', approvedFreeModels: ['gemini-2.5-flash', 'gemini-2.0-flash'] };
const gemList = { models: [{ name: 'models/gemini-2.5-flash', inputTokenLimit: 1000000 }, { name: 'models/gemini-2.0-flash' }, { name: 'models/gemini-2.5-pro' }] };
const gemN = capDiscover(gemList);
const gemNode = await discoverProvider(gemP, gemN.t, 'AIzaTESTKEY123', '');
const gemPhp = await phpDiscover(gemP, 'AIzaTESTKEY123', '', gemList);
ck('gemini discovery parity', eq(gemNode, gemPhp.result), JSON.stringify({ n: gemNode, p: gemPhp.result }));
ck('gemini strips models/ prefix + only approved', eq(gemNode.map(m => m.modelId), ['gemini-2.5-flash', 'gemini-2.0-flash']));
ck('gemini uses x-goog-api-key header (Node)', gemN.cap.headers['x-goog-api-key'] === 'AIzaTESTKEY123' && !gemN.cap.headers.Authorization);
ck('gemini uses x-goog-api-key header (PHP)', gemPhp.cap.headers['x-goog-api-key'] === 'AIzaTESTKEY123' && !gemPhp.cap.headers.Authorization);

// Cloudflare: prefer name (@cf/…) over UUID id; account substituted in URL.
const cfP: Provider = { ...baseDecl, id: 'cloudflare', adapter: 'cloudflare', baseUrl: 'https://cf', modelsEndpoint: '/accounts/{account}/ai/models/search', approvedFreeModels: ['@cf/meta/llama-3.1-8b-instruct'] };
const cfList = { result: [{ id: 'uuid-123', name: '@cf/meta/llama-3.1-8b-instruct' }, { id: 'uuid-456', name: '@cf/other-model' }] };
const cfN = capDiscover(cfList);
const cfNode = await discoverProvider(cfP, cfN.t, 'CFKEY', 'acct1');
const cfPhp = await phpDiscover(cfP, 'CFKEY', 'acct1', cfList);
ck('cloudflare discovery parity', eq(cfNode, cfPhp.result));
ck('cloudflare uses name not UUID', eq(cfNode.map(m => m.modelId), ['@cf/meta/llama-3.1-8b-instruct']));
ck('cloudflare account in URL (Node)', String(cfN.cap.url).includes('/accounts/acct1/'));
ck('cloudflare account in URL (PHP)', String(cfPhp.cap.url).includes('/accounts/acct1/'));

// GitHub: absolute catalog endpoint + case-insensitive match returns real casing.
const ghP: Provider = { ...baseDecl, id: 'github', adapter: 'openai', baseUrl: 'https://models.github.ai/inference', modelsEndpoint: 'https://models.github.ai/catalog/models', approvedFreeModels: ['openai/gpt-4o-mini', 'meta/meta-llama-3.1-8b-instruct'] };
const ghList = [{ id: 'openai/gpt-4o-mini' }, { id: 'meta/Meta-Llama-3.1-8B-Instruct' }, { id: 'openai/gpt-5' }];
const ghN = capDiscover(ghList);
const ghNode = await discoverProvider(ghP, ghN.t, 'GHTOKEN', '');
const ghPhp = await phpDiscover(ghP, 'GHTOKEN', '', ghList);
ck('github discovery parity', eq(ghNode, ghPhp.result));
ck('github absolute catalog URL (Node)', ghN.cap.url === 'https://models.github.ai/catalog/models');
ck('github absolute catalog URL (PHP)', ghPhp.cap.url === 'https://models.github.ai/catalog/models');
ck('github case-insensitive match → real casing', eq(ghNode.map(m => m.modelId), ['openai/gpt-4o-mini', 'meta/Meta-Llama-3.1-8B-Instruct']));

// Groq (standard OpenAI /models + Bearer): still works.
const gqP: Provider = { ...baseDecl, id: 'groq', adapter: 'openai', baseUrl: 'https://groq', modelsEndpoint: '/models', approvedFreeModels: ['llama-3.3-70b-versatile'] };
const gqList = { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'other' }] };
const gqN = capDiscover(gqList);
const gqNode = await discoverProvider(gqP, gqN.t, 'GROQKEY', '');
const gqPhp = await phpDiscover(gqP, 'GROQKEY', '', gqList);
ck('groq discovery parity', eq(gqNode, gqPhp.result));
ck('groq Bearer header + approved model', gqN.cap.headers.Authorization === 'Bearer GROQKEY' && eq(gqNode.map(m => m.modelId), ['llama-3.3-70b-versatile']));

/* ---------------- NVIDIA Nemotron: modelParams + timeout + discovery ---------------- */
console.log('--- NVIDIA Nemotron (modelParams / timeout / discovery) ---');
const NEMO = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const nvP: Provider = { ...baseDecl, id: 'nvidia', adapter: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1', keyEnv: 'NVIDIA_API_KEY', modelsEndpoint: '/models', approvedFreeModels: ['meta/llama-3.3-70b-instruct', NEMO],
  modelParams: { [NEMO]: { temperature: 1, top_p: 0.95, max_tokens: 16384, seed: 42, chat_template_kwargs: { enable_thinking: true }, timeoutMs: 120000 } } };
// isFreeModel: approved nemotron is free; unapproved is not
ck('nemotron isFreeModel approved', isFreeModel(nvP, NEMO, []) === true);
ck('nemotron unapproved model not free', isFreeModel(nvP, 'nvidia/some-paid', []) === false);
// deriveTags: 120b -> big (parity)
ck('deriveTags 120b -> big (Node)', deriveTags({ id: NEMO }).includes('big'));
ck('deriveTags 120b big parity', eq(deriveTags({ id: NEMO }), await phpFn('tb_ai_derive_tags', [{ id: NEMO }])));
// Node adapter: modelParams merged into body, timeoutMs stripped + passed to transport
let nvBody: any = null; let nvTimeout: any = null;
const nvMock: Transport = async (_url, opts) => { nvBody = JSON.parse(opts.body || '{}'); nvTimeout = opts.timeoutMs; return { ok: true, status: 200, json: { choices: [{ message: { content: 'OK' } }] }, text: '' }; };
const nvProbe = await probeModel(nvP, NEMO, 'nvkey-test', '', nvMock);
ck('nemotron probe ok', nvProbe.ok === true);
ck('nemotron body has enable_thinking', nvBody?.chat_template_kwargs?.enable_thinking === true, JSON.stringify(nvBody));
ck('nemotron body max_tokens=16384 top_p=0.95 seed=42 temp=1', nvBody?.max_tokens === 16384 && nvBody?.top_p === 0.95 && nvBody?.seed === 42 && nvBody?.temperature === 1, JSON.stringify(nvBody));
ck('nemotron timeoutMs stripped from body', !('timeoutMs' in (nvBody || {})), JSON.stringify(nvBody));
ck('nemotron timeoutMs=120000 passed to transport', nvTimeout === 120000, String(nvTimeout));
ck('nemotron body model id correct', nvBody?.model === NEMO);
// PHP adapter parity: capture body + timeout via mock tb_ai_http
const nvArgs = JSON.stringify([nvP, 'nvkey-test', NEMO, [{ role: 'user', content: 'Reply with the single word OK.' }], '']).replace(/'/g, "\\'");
const nvCode = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
  if(!function_exists('tb_ai_http')){ function tb_ai_http($u,$m,$h,$b,$t=null){ $GLOBALS['cap']=['body'=>json_decode($b,true),'timeout'=>$t,'url'=>$u]; return ['ok'=>true,'status'=>200,'json'=>['choices'=>[['message'=>['content'=>'OK']]]],'text'=>'']; } }
  require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
  $a=json_decode('${nvArgs}',true); $txt=tb_ai_call_adapter(...$a);
  echo json_encode(['txt'=>$txt,'cap'=>$GLOBALS['cap']],JSON_UNESCAPED_UNICODE);`;
const nvPhp = JSON.parse((await phpD.run({ code: nvCode })).text);
ck('nemotron PHP adapter returns OK', nvPhp.txt === 'OK', JSON.stringify(nvPhp).slice(0, 120));
ck('nemotron PHP body parity with Node', eq(nvPhp.cap.body, nvBody), JSON.stringify({ php: nvPhp.cap.body, node: nvBody }));
ck('nemotron PHP timeout=120000 parity', nvPhp.cap.timeout === 120000, String(nvPhp.cap.timeout));
ck('nemotron PHP url correct', nvPhp.cap.url === 'https://integrate.api.nvidia.com/v1/chat/completions', nvPhp.cap.url);
// discovery: nemotron discovered with big + reasoning tags (enable_thinking)
const nvList = { data: [{ id: 'meta/llama-3.3-70b-instruct' }, { id: NEMO }] };
const nvN = capDiscover(nvList);
const nvNode = await discoverProvider(nvP, nvN.t, 'nvkey-test', '');
const nvPhpD = await phpDiscover(nvP, 'nvkey-test', '', nvList);
ck('nemotron discovery parity', eq(nvNode, nvPhpD.result), JSON.stringify({ n: nvNode, p: nvPhpD.result }));
const nemoNode = nvNode.find(m => m.modelId === NEMO);
ck('nemotron discovered free', !!nemoNode && nemoNode.free === true);
ck('nemotron tags big + reasoning', !!nemoNode && nemoNode.tags.includes('big') && nemoNode.tags.includes('reasoning'), JSON.stringify(nemoNode?.tags));

// autoSetup quick-probe timeout: honors slow model's own timeout (PHP parity)
ck('autoSetup timeout honors nemotron 120s', autoSetupProbeTimeoutMs(120000) === 120000);
ck('autoSetup timeout default quick 12s', autoSetupProbeTimeoutMs(undefined) === 12000);
ck('autoSetup timeout floors at 12s', autoSetupProbeTimeoutMs(5000) === 12000);
ck('autoSetup timeout ignores zero/negative', autoSetupProbeTimeoutMs(0) === 12000 && autoSetupProbeTimeoutMs(-5) === 12000);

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
ck('all 9 providers expose https signupUrl (PHP route)', rr.json.providers.length === 9 && rr.json.providers.every((p: any) => typeof p.signupUrl === 'string' && p.signupUrl.startsWith('https://')), JSON.stringify(rr.json.providers.map((p: any) => p.signupUrl)));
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

/* ---------------- Arena PHP routes: battle / vote / leaderboard ---------------- */
console.log('--- arena PHP routes (admin-gated) ---');
// seed two active free models from different providers for vote/leaderboard
php.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, updatedAt: 0, models: [mk('va', 'openrouter', ['big'], 100), mk('vb', 'groq', ['fast'], 100)] }));
php.writeFile('/www/forex-bot-ai-votes.json', JSON.stringify({ version: 1, elo: {}, wins: {}, votes: 0, history: [] }));
rr = await req('/api/analysis/bot/ai/battle', { method: 'POST', body: { question: 'x' } });
ck('battle gated 401', rr.status === 401 && rr.json?.code === 'AUTH_REQUIRED');
rr = await req('/api/analysis/bot/ai/battle', { method: 'POST', token: tok, body: { question: 'x' } });
ck('battle without CSRF 403', rr.status === 403 && rr.json?.code === 'CSRF_INVALID');
rr = await req('/api/analysis/bot/ai/battle', { method: 'POST', token: tok, csrf, body: { question: '' } });
ck('battle empty question 400', rr.status === 400);
rr = await req('/api/analysis/bot/ai/battle', { method: 'POST', token: tok, csrf, body: { question: 'EUR/USD?' } });
ck('battle <2 keyed models -> Bengali notice + disclaimer', rr.status === 200 && rr.json.status === 'error' && /কমপক্ষে ২টি/.test(rr.json.error || '') && rr.json.disclaimer === 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।', JSON.stringify(rr.json).slice(0, 160));
// vote validation
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', body: { a: 'openrouter::va', b: 'groq::vb', winner: 'a' } });
ck('vote gated 401', rr.status === 401);
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, body: { a: 'openrouter::va', b: 'groq::vb', winner: 'a' } });
ck('vote without CSRF 403', rr.status === 403);
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { a: 'openrouter::va', b: 'openrouter::va', winner: 'a' } });
ck('vote same model 400', rr.status === 400);
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { a: 'openrouter::va', b: 'groq::vb', winner: 'z' } });
ck('vote bad winner 400', rr.status === 400);
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { a: 'nope::x', b: 'groq::vb', winner: 'a' } });
ck('vote unknown model 400', rr.status === 400);
// A battle receipt is required and bound to the authenticated session and both IDs.
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { a: 'openrouter::va', b: 'groq::vb', winner: 'a' } });
ck('arbitrary vote without battle receipt rejected', rr.status === 409, JSON.stringify(rr.json));
const issued = await phpFn('tb_ai_arena_transaction', ['/www/forex-bot-ai-votes.json', 'issue', 'fixture-battle', tok, 'openrouter::va', 'groq::vb', '', Date.now()]);
ck('successful comparison issues session-bound receipt', issued.ok === true, JSON.stringify(issued));
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { battleId: 'fixture-battle', a: 'groq::vb', b: 'openrouter::va', winner: 'a' } });
ck('battle receipt rejects swapped model IDs', rr.status === 409);
const otherSession = await phpFn('tb_ai_arena_transaction', ['/www/forex-bot-ai-votes.json', 'vote', 'fixture-battle', 'different-session', 'openrouter::va', 'groq::vb', 'a', Date.now()]);
ck('battle receipt rejects different session', otherSession.ok === false && otherSession.error === 'receipt');
// vote success -> elo updates + leaderboard
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { battleId: 'fixture-battle', a: 'openrouter::va', b: 'groq::vb', winner: 'a' } });
ck('vote success increments + returns leaderboard', rr.status === 200 && rr.json.votes === 1 && Array.isArray(rr.json.leaderboard) && rr.json.leaderboard[0].modelId === 'openrouter::va', JSON.stringify(rr.json).slice(0, 200));
ck('vote winner elo > loser elo', rr.json.leaderboard[0].elo > rr.json.leaderboard[1].elo);
ck('vote response carries disclaimer', rr.json.disclaimer === 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।');
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { battleId: 'fixture-battle', a: 'openrouter::va', b: 'groq::vb', winner: 'tie' } });
ck('battle receipt cannot be replayed', rr.status === 409);
const expired = await phpFn('tb_ai_arena_transaction', ['/www/forex-bot-ai-votes.json', 'issue', 'old-battle', tok, 'openrouter::va', 'groq::vb', '', Date.now() - 1200001]);
const expiredVote = await phpFn('tb_ai_arena_transaction', ['/www/forex-bot-ai-votes.json', 'vote', 'old-battle', tok, 'openrouter::va', 'groq::vb', 'tie', Date.now()]);
ck('expired receipt rejected', expired.ok && !expiredVote.ok && expiredVote.error === 'receipt');
await phpFn('tb_ai_arena_transaction', ['/www/forex-bot-ai-votes.json', 'issue', 'fixture-tie', tok, 'openrouter::va', 'groq::vb', '', Date.now()]);
rr = await req('/api/analysis/bot/ai/vote', { method: 'POST', token: tok, csrf, body: { battleId: 'fixture-tie', a: 'openrouter::va', b: 'groq::vb', winner: 'tie' } });
ck('vote tie keeps both, votes=2', rr.status === 200 && rr.json.votes === 2);
// leaderboard route
rr = await req('/api/analysis/bot/ai/leaderboard');
ck('leaderboard gated 401', rr.status === 401);
rr = await req('/api/analysis/bot/ai/leaderboard', { token: tok });
ck('leaderboard returns rows + providerName + totalVotes', rr.status === 200 && rr.json.totalVotes === 2 && rr.json.leaderboard.length === 2 && !!rr.json.leaderboard[0].providerName, JSON.stringify(rr.json).slice(0, 200));
ck('leaderboard sorted by elo desc', rr.json.leaderboard[0].elo >= rr.json.leaderboard[1].elo);
// chat accepts modelId (no key -> still structured error, never crashes)
rr = await req('/api/analysis/bot/chat', { method: 'POST', token: tok, csrf, body: { question: 'EUR/USD?', modelId: 'openrouter::va' } });
ck('chat with modelId no-key -> structured error + disclaimer', rr.status === 200 && rr.json.status === 'error' && !!rr.json.disclaimer, JSON.stringify(rr.json).slice(0, 120));

/* ---------------- Arena PHP battle orchestration (mock HTTP, engine-level) ---------------- */
console.log('--- arena PHP battle orchestration (mock transport) ---');
const rtB = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 3 } });
const phpB = new PHP(rtB); phpB.mkdir('/www');
for (const f of ['analysis-engine.php', 'ai-providers-engine.php']) phpB.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
const battleCtx = {
  settings: { version: 1, secondOpinion: true, dailyDiscovery: false, overrides: {}, extraProviders: [], approvedModels: {}, disabledModels: [], changeLog: [], lastDiscoveryAt: 0, lastSuccess: {} },
  registry: { version: 1, updatedAt: 0, models: [mk('m1', 'provA', ['reasoning', 'big'], 100), mk('m2', 'provB', ['big'], 100)] },
  usage: { version: 1, providers: {}, models: {} },
  providers: [{ ...orProvider, id: 'provA', baseUrl: 'https://a.example/v1', priority: 1 }, { ...orProvider, id: 'provB', baseUrl: 'https://b.example/v1', priority: 2 }],
  keyMap: { provA: ['kA'], provB: ['kB'] }, accountMap: { provA: '', provB: '' }, discoveredFree: { provA: ['m1'], provB: ['m2'] },
};
const battleCode = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
  if(!function_exists('tb_ai_http')){ function tb_ai_http($u,$m,$h,$b){ $ans = strpos($u,'a.example')!==false ? 'FROM_A' : 'FROM_B'; return ['ok'=>true,'status'=>200,'json'=>['choices'=>[['message'=>['content'=>$ans]]]],'text'=>'']; } }
  require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
  $ctx=json_decode('${JSON.stringify(battleCtx).replace(/'/g, "\\'")}',true);
  $keyBool=[]; foreach($ctx['providers'] as $p) $keyBool[$p['id']]=count($ctx['keyMap'][$p['id']])>0;
  $ranked=tb_ai_rank('analysis',$ctx['registry'],$ctx['providers'],$ctx['usage'],tb_now_ms(),$keyBool,$ctx['settings']['disabledModels'],[]);
  $pair=tb_ai_pick_battle_pair($ranked,'','');
  $sides=[];
  foreach($pair as $pick){ $sc=$ctx; $sc['settings']['secondOpinion']=false; $sc['onlyModelId']=$pick['model']['id']; $r=tb_ai_run('analysis',[['role'=>'user','content'=>'hi']],$sc); $sides[]=['providerId'=>$pick['provider']['id'],'modelId'=>$pick['model']['id'],'ok'=>$r['ok'],'answer'=>$r['ok']?$r['text']:'']; }
  echo json_encode(['sides'=>$sides,'pairCount'=>count($pair)],JSON_UNESCAPED_UNICODE);`;
const bRes = JSON.parse((await phpB.run({ code: battleCode })).text);
ck('PHP battle picks 2 different providers', bRes.pairCount === 2 && bRes.sides[0].providerId !== bRes.sides[1].providerId, JSON.stringify(bRes));
ck('PHP battle side A answers FROM_A (onlyModelId, no cross-failover)', bRes.sides[0].ok && bRes.sides[0].answer === 'FROM_A', JSON.stringify(bRes.sides[0]));
ck('PHP battle side B answers FROM_B', bRes.sides[1].ok && bRes.sides[1].answer === 'FROM_B', JSON.stringify(bRes.sides[1]));

/* Full PHP battle route with mocked provider transport; no external network. */
console.log('--- arena full PHP route with mock providers ---');
const rtArena = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 17 } });
const phpArena = new PHP(rtArena); phpArena.mkdir('/www');
for (const f of ['api-analysis.php', 'analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php']) {
  let source = fs.readFileSync('public/' + f, 'utf8');
  if (f === 'ai-providers-engine.php') source = source.replace('<?php', `<?php
    function tb_ai_http($u,$m,$h,$b,$t=null) {
      file_put_contents('/www/mock-call-count', 'x', FILE_APPEND);
      file_put_contents('/www/mock-request-bodies', $b . \"\n\", FILE_APPEND);
      $ans = strpos($u,'a.example') !== false ? 'FROM_A' : 'FROM_B';
      return ['ok'=>true,'status'=>200,'json'=>['choices'=>[['message'=>['content'=>$ans]]]],'text'=>''];
    }`);
  phpArena.writeFile('/www/' + f, source);
}
phpArena.writeFile('/www/providers.json', JSON.stringify({ providers: battleCtx.providers }));
phpArena.writeFile('/www/forex-bot-models.json', JSON.stringify(battleCtx.registry));
phpArena.writeFile('/www/.tradebd-ai-keys.php', "<?php http_response_code(403); exit('Forbidden'); ?>\n" + JSON.stringify({ keys: { provA: 'test-a', provB: 'test-b' } }));
const arenaHandler = new PHPRequestHandler({ php: phpArena, documentRoot: '/www', absoluteUrl: 'http://localhost', cookieStore: false, rewriteRules: [{ match: /^\/api\/analysis(\/.*)?$/, replacement: '/api-analysis.php' }] });
const arenaReq = async (path: string, body: any, token = '', csrfToken = '') => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (csrfToken) h['x-csrf-token'] = csrfToken;
  const r = await arenaHandler.request({ url: path, method: 'POST', headers: h, body: JSON.stringify(body) });
  return { status: r.httpStatusCode, json: JSON.parse(r.text) };
};
const arenaLogin = await arenaReq('/api/analysis/auth/login', { password: 'Tradebd@2026' });
const atok = arenaLogin.json.token, acsrf = arenaLogin.json.csrfToken;
let ar = await arenaReq('/api/analysis/bot/ai/battle', { question: 'test', pair: 'EUR/USD' }, atok, acsrf);
ck('battle requires both market fields and sends no AI request', ar.status === 400 && !phpArena.fileExists('/www/mock-call-count'), JSON.stringify(ar.json));
ar = await arenaReq('/api/analysis/bot/ai/battle', { question: 'test', modelA: 'not-real' }, atok, acsrf);
ck('explicit unavailable selection is not silently replaced', ar.status === 422 && !phpArena.fileExists('/www/mock-call-count'), JSON.stringify(ar.json));
ar = await arenaReq('/api/analysis/bot/ai/battle', { question: 'test', pair: 'invalid', tf: '1h' }, atok, acsrf);
ck('invalid market data blocks both AI calls', ar.status === 422 && !phpArena.fileExists('/www/mock-call-count'), JSON.stringify(ar.json));
ar = await arenaReq('/api/analysis/bot/ai/battle', { question: 'test', modelB: 'provA::m1' }, atok, acsrf);
ck('full battle sends same question to two exact models', ar.status === 200 && ar.json.canVote && ar.json.a.modelId === 'provB::m2' && ar.json.b.modelId === 'provA::m1' && ar.json.a.answer === 'FROM_B' && ar.json.b.answer === 'FROM_A', JSON.stringify(ar.json));
ck('battle records two provider calls', phpArena.readFileAsText('/www/mock-call-count') === 'xx');
const mockBodies = phpArena.readFileAsText('/www/mock-request-bodies').trim().split('\n').map(x => JSON.parse(x));
ck('battle sends identical prompt to both models', mockBodies.length === 2 && eq(mockBodies[0].messages, mockBodies[1].messages));
const arenaVote = await arenaReq('/api/analysis/bot/ai/vote', { battleId: ar.json.battleId, a: ar.json.a.modelId, b: ar.json.b.modelId, winner: 'a' }, atok, acsrf);
const arenaReplay = await arenaReq('/api/analysis/bot/ai/vote', { battleId: ar.json.battleId, a: ar.json.a.modelId, b: ar.json.b.modelId, winner: 'a' }, atok, acsrf);
ck('real battle receipt allows exactly one vote', arenaVote.status === 200 && arenaReplay.status === 409, JSON.stringify({ arenaVote, arenaReplay }));
// Two models under one provider must share the in-request quota state.
phpArena.writeFile('/www/providers.json', JSON.stringify({ providers: [{ ...battleCtx.providers[0], limits: { perMinute: 1, perDay: 100 } }] }));
phpArena.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, updatedAt: 0, models: [mk('m1', 'provA', ['big'], 100), mk('m3', 'provA', ['big'], 100)] }));
phpArena.writeFile('/www/forex-bot-ai-usage.json', JSON.stringify({ version: 1, providers: {}, models: {} }));
try { phpArena.unlink('/www/.tradebd-analysis-guard.php'); } catch { /* no guard */ }
try { phpArena.unlink('/www/mock-call-count'); } catch { /* no calls */ }
const quotaBattle = await arenaReq('/api/analysis/bot/ai/battle', { question: 'test', modelA: 'provA::m1', modelB: 'provA::m3' }, atok, acsrf);
ck('second side respects first side shared provider quota', quotaBattle.status === 200 && quotaBattle.json.a.ok && !quotaBattle.json.b.ok && !quotaBattle.json.canVote && phpArena.readFileAsText('/www/mock-call-count') === 'x', JSON.stringify(quotaBattle));


console.log('--- PHP tb_ai_run secondOpinion + circuit parity ---');
const rtSO = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 5 } });
const phpSO = new PHP(rtSO); phpSO.mkdir('/www');
for (const f of ['analysis-engine.php', 'ai-providers-engine.php']) phpSO.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
const soCtx = { ...battleCtx, settings: { ...battleCtx.settings, secondOpinion: true } };
const soCode = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
  if(!function_exists('tb_ai_http')){ function tb_ai_http($u,$m,$h,$b,$t=null){ return ['ok'=>true,'status'=>200,'json'=>['choices'=>[['message'=>['content'=>'BUY']]]],'text'=>'']; } }
  require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
  $ctx=json_decode('${JSON.stringify(soCtx).replace(/'/g, "\\'")}',true);
  $r=tb_ai_run('analysis',[['role'=>'user','content'=>'hi']],$ctx);
  echo json_encode(['ok'=>$r['ok'],'second'=>$r['secondOpinion'],'avgA'=>$r['registry']['models'][0]['avgMs'],'usageA'=>$r['usage']['providers']['provA']['dayCount'],'usageB'=>$r['usage']['providers']['provB']['dayCount']],JSON_UNESCAPED_UNICODE);`;
const soRes = JSON.parse((await phpSO.run({ code: soCode })).text);
ck('PHP secondOpinion agree parity', soRes.ok && soRes.second && soRes.second.agree === true, JSON.stringify(soRes));
ck('PHP secondOpinion bumps both usage', soRes.usageA >= 1 && soRes.usageB >= 1, JSON.stringify(soRes));
ck('PHP circuit avgMs updated', soRes.avgA > 0, JSON.stringify(soRes));
const failCtx = { ...battleCtx, settings: { ...battleCtx.settings, secondOpinion: false }, keyMap: { provA: ['b1', 'b2', 'b3'], provB: ['kB'] }, registry: { version: 1, updatedAt: 0, models: [mk('m1', 'provA', ['reasoning', 'big'], 100)] }, discoveredFree: { provA: ['m1'], provB: ['m2'] } };
const failCode = `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);
  if(!function_exists('tb_ai_http')){ function tb_ai_http($u,$m,$h,$b,$t=null){ return ['ok'=>false,'status'=>401,'json'=>null,'text'=>'bad']; } }
  require_once '/www/analysis-engine.php'; require_once '/www/ai-providers-engine.php';
  $ctx=json_decode('${JSON.stringify(failCtx).replace(/'/g, "\\'")}',true);
  $r=tb_ai_run('analysis',[['role'=>'user','content'=>'hi']],$ctx);
  echo json_encode(['ok'=>$r['ok'],'failStreak'=>$r['registry']['models'][0]['failStreak'],'status'=>$r['registry']['models'][0]['status']],JSON_UNESCAPED_UNICODE);`;
const failRes = JSON.parse((await phpSO.run({ code: failCode })).text);
ck('PHP multi-key failStreak -> cooldown parity', failRes.ok === false && failRes.failStreak === 3 && failRes.status === 'cooldown', JSON.stringify(failRes));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

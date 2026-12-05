/**
 * ফরেক্স বট জার্নাল + পারফরম্যান্স (§৮) এবং বাল্ক ইম্পোর্ট (§৯) টেস্ট।
 * চালাতে: npx tsx scripts/test-forex-journal-import.mts
 * - শুদ্ধ ফাংশনের Node↔PHP প্যারিটি (expectancy/maxDD/per-strategy; sanitize/split/autoType/discover/batch/undo/test)
 * - <১০০ ট্রেড ⇒ হুবহু ব্যানার; সংবেদনশীল তথ্য বাদ; ব্যাচ-undo; ৫ প্রশ্ন
 * - PHP রুট (অ্যাডমিন গেট, CSRF, journal CRUD, performance, import preview/import/undo/test/discover)
 */
import { PHP, PHPRequestHandler } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import fs from 'fs';
import {
  computePerformance, validateJournalEntry, PERF_BANNER_BN, PERF_MIN_SAMPLE, type JournalEntry,
} from '../server-forex-journal';
import {
  sanitizeImportText, splitBulkPaste, autoType, discoverSiteData, buildImportBatch, undoBatch,
  knowledgeTest, previewBulkPaste, SENSITIVE_NOTE_BN, type ImportItem,
} from '../server-forex-import';
import { validateEntry, type BotKnowledge } from '../server-forex-bot';

let pass = 0, fail = 0;
const ck = (n: string, c: boolean, x = '') => { c ? (pass++, console.log('  PASS  ' + n)) : (fail++, console.log('  FAIL  ' + n + ' ' + x)); };
const canon = (x: any): any => { if (Array.isArray(x)) return x.map(canon); if (x && typeof x === 'object') { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = canon(x[k]); return o; } return x; };
const eq = (a: any, b: any) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

const runtime = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } });
const php = new PHP(runtime); php.mkdir('/www');
for (const f of ['api-analysis.php', 'analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php']) php.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
php.writeFile('/www/providers.json', fs.readFileSync('providers.json', 'utf8'));
const phpFn = async (fn: string, args: any[], extra = '') => {
  const aj = JSON.stringify(args).replace(/'/g, "\\'");
  const r = await php.run({ code: `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);require_once '/www/analysis-engine.php';require_once '/www/forex-bot-engine.php';require_once '/www/forex-journal-engine.php';require_once '/www/forex-import-engine.php';${extra}$a=json_decode('${aj}',true);echo json_encode(${fn}(...$a),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};

/* ============================ §৮ জার্নাল ============================ */
console.log('--- journal constants + validate parity ---');
ck('PERF_MIN_SAMPLE = 100', PERF_MIN_SAMPLE === 100);
ck('banner exact', PERF_BANNER_BN === 'পর্যাপ্ত তথ্য নেই; ফলাফল এখনো নির্ভরযোগ্য নয়।');
ck('banner PHP parity', PERF_BANNER_BN === await phpFn('tb_journal_banner_const', [], "function tb_journal_banner_const(){return TB_PERF_BANNER_BN;}"));
const vRaw = { pair: 'eur/usd', result: 'WIN', direction: 'BUY', pips: '23.45', strategy: 'Breakout', tf: '1h', note: 'ভালো এন্ট্রি' };
ck('validateJournalEntry parity', eq(validateJournalEntry(vRaw), await phpFn('tb_journal_validate', [vRaw])));
ck('validate uppercases pair + rounds pips', validateJournalEntry(vRaw).value!.pair === 'EUR/USD' && validateJournalEntry(vRaw).value!.pips === 23.5);
ck('validate LOSS forces negative', validateJournalEntry({ pair: 'GBP/USD', result: 'LOSS', pips: 30 }).value!.pips === -30);
ck('validate SKIPPED forces 0', validateJournalEntry({ pair: 'GBP/USD', result: 'SKIPPED', pips: 30 }).value!.pips === 0);
ck('validate rejects bad result', validateJournalEntry({ pair: 'X', result: 'MAYBE' }).ok === false);
ck('validate rejects empty pair', validateJournalEntry({ pair: '', result: 'WIN' }).ok === false);
ck('validate parity (loss)', eq(validateJournalEntry({ pair: 'GBP/USD', result: 'LOSS', pips: 30 }), await phpFn('tb_journal_validate', [{ pair: 'GBP/USD', result: 'LOSS', pips: 30 }])));

console.log('--- performance math parity ---');
const mkJ = (result: 'WIN' | 'LOSS' | 'SKIPPED', pips: number, at: number, strategy = 'S1'): JournalEntry => ({ id: 'j' + at, pair: 'EUR/USD', direction: 'BUY', strategy, tf: '1h', result, pips, note: '', at });
const mixed: JournalEntry[] = [mkJ('WIN', 40, 1), mkJ('LOSS', -20, 2), mkJ('WIN', 30, 3), mkJ('LOSS', -10, 4), mkJ('SKIPPED', 0, 5), mkJ('WIN', 25, 6, 'S2'), mkJ('LOSS', -15, 7, 'S2')];
ck('performance parity (mixed, cost 2)', eq(computePerformance(mixed, 2), await phpFn('tb_journal_performance', [mixed, 2])));
ck('performance parity (empty)', eq(computePerformance([], 0), await phpFn('tb_journal_performance', [[], 0])));
const rep = computePerformance(mixed, 2);
// 6 decided (3W/3L): P=0.5, W=95/3, L=45/3=15; E=0.5*(95/3)-0.5*15-2
ck('expectancy formula E=(P×W)−((1−P)×L)−C', Math.abs(rep.expectancy - ((0.5 * (95 / 3)) - (0.5 * 15) - 2)) < 0.011, String(rep.expectancy));
ck('total decided excludes skipped', rep.total === 6 && rep.skipped === 1);
ck('winRate = 0.5', rep.winRate === 0.5);
ck('maxDrawdown computed', rep.maxDrawdownPips >= 0);
ck('profitFactor present', rep.profitFactor !== null);
ck('perStrategy sorted by trades', rep.perStrategy[0].strategy === 'S1' && rep.perStrategy[0].trades === 4);
ck('<100 → not reliable + banner', rep.reliable === false && rep.bannerBn === PERF_BANNER_BN);
// 100 decided → reliable
const hundred: JournalEntry[] = Array.from({ length: 100 }, (_, i) => mkJ(i % 2 === 0 ? 'WIN' : 'LOSS', i % 2 === 0 ? 20 : -10, i + 1));
const rep100 = computePerformance(hundred, 1);
ck('100 decided → reliable, no banner', rep100.reliable === true && rep100.bannerBn === null);
ck('100-sample parity', eq(rep100, await phpFn('tb_journal_performance', [hundred, 1])));
// 99 decided → not reliable
const rep99 = computePerformance(hundred.slice(0, 99), 0);
ck('99 decided → not reliable', rep99.reliable === false && rep99.bannerBn === PERF_BANNER_BN);
// profitFactor null when no losses
const allWin = computePerformance([mkJ('WIN', 10, 1), mkJ('WIN', 20, 2)], 0);
ck('profitFactor null when no losses', allWin.profitFactor === null);
ck('all-win parity', eq(allWin, await phpFn('tb_journal_performance', [[mkJ('WIN', 10, 1), mkJ('WIN', 20, 2)], 0])));

console.log('--- current streak parity ---');
const streakWin = [mkJ('WIN', 10, 1), mkJ('LOSS', -5, 2), mkJ('WIN', 8, 3), mkJ('WIN', 12, 4)];
const srep = computePerformance(streakWin, 0);
ck('streak WIN×2 at end', srep.currentStreak.kind === 'WIN' && srep.currentStreak.count === 2);
ck('streak report parity', eq(srep, await phpFn('tb_journal_performance', [streakWin, 0])));
const streakLoss = [mkJ('WIN', 10, 1), mkJ('LOSS', -5, 2), mkJ('LOSS', -7, 3)];
ck('streak LOSS×2 at end', computePerformance(streakLoss, 0).currentStreak.kind === 'LOSS' && computePerformance(streakLoss, 0).currentStreak.count === 2);
ck('streak loss parity', eq(computePerformance(streakLoss, 0), await phpFn('tb_journal_performance', [streakLoss, 0])));
ck('streak NONE when empty', computePerformance([], 0).currentStreak.kind === 'NONE' && computePerformance([], 0).currentStreak.count === 0);
ck('streak ignores SKIPPED', computePerformance([mkJ('LOSS', -5, 1), mkJ('SKIPPED', 0, 2)], 0).currentStreak.kind === 'LOSS');

console.log('--- import preview validity parity ---');
const previewPaste = 'কৌশল নোট\nব্রেকআউট এন্ট্রি নিয়ম।\n---\nভিডিও সারাংশ';
const pv = previewBulkPaste(previewPaste);
ck('preview willSkip counts bodyless video', pv.count === 2 && pv.willSkip === 1 && pv.items[1].valid === false && pv.items[0].valid === true);
ck('preview parity', eq(pv, await phpFn('tb_import_preview', [previewPaste])));

/* ============================ §৯ ইম্পোর্ট ============================ */
console.log('--- import sanitize parity ---');
ck('sensitive note exact', SENSITIVE_NOTE_BN === 'সংবেদনশীল তথ্য বাদ দেওয়া হয়েছে');
const sensSamples = [
  'api_key=sk-abc123def456ghi789 জরুরি',
  'password: MySecret123 token=xyz9876543210',
  'ইমেইল test.user@example.com ফোন 01712345678',
  'ব্যালেন্স: 50000 account no: 1234567890',
  'ghp_abcdefghij1234567890 এবং AIzaSyABCDEFGH1234567890abcdef',
  'নিরাপদ লেখা — কোনো গোপন তথ্য নেই',
];
for (const s of sensSamples) ck('sanitize parity: ' + s.slice(0, 22), eq(sanitizeImportText(s), await phpFn('tb_import_sanitize', [s])));
ck('sanitize removes api key', sanitizeImportText('api_key=sk-abc123def456ghi789').removedCount >= 1);
ck('sanitize removes email+phone', sanitizeImportText('test@x.com 01712345678').removedCount === 2);
ck('sanitize keeps clean text', sanitizeImportText('সাধারণ কৌশল লেখা').removedCount === 0);

console.log('--- import split + autoType parity ---');
const paste = 'ব্রেকআউট কৌশল\nএন্ট্রি নিয়ম ও স্টপ-লস।\n---\nভিডিও সারাংশ\nhttps://youtu.be/abc ট্রান্সক্রিপ্ট\n---\nডেটা সোর্স\nYahoo ফিড ব্যবহার।';
ck('splitBulkPaste parity', eq(splitBulkPaste(paste), await phpFn('tb_import_split', [paste])));
const chunks = splitBulkPaste(paste);
ck('split into 3 chunks', chunks.length === 3);
ck('first line is title', chunks[0].title === 'ব্রেকআউট কৌশল');
ck('autoType strategy', chunks[0].type === 'strategy');
ck('autoType video', chunks[1].type === 'video');
ck('autoType data-note', chunks[2].type === 'data-note');
ck('autoType article fallback', autoType('সাধারণ', 'কিছু লেখা') === 'article');
ck('autoType parity', eq(autoType('ভিডিও', 'video'), await phpFn('tb_import_auto_type', ['ভিডিও', 'video'])));

console.log('--- import discover parity ---');
const blogs = [
  { slug: 'breakout-guide', titleBn: 'ব্রেকআউট গাইড', contentBn: '<p>এন্ট্রি <b>নিয়ম</b> ও স্টপ-লস।</p><script>bad()</script>' },
  { slug: 'video-summary', titleEn: 'Video Summary', contentEn: 'youtu.be/abc transcript summary' },
  { titleBn: 'শিরোনাম মাত্র', contentBn: '' },
];
ck('discoverSiteData parity', eq(discoverSiteData(blogs), await phpFn('tb_import_discover', [blogs])));
const disc = discoverSiteData(blogs);
ck('discover skips empty body', disc.length === 2);
ck('discover strips html+script', disc[0].body.includes('এন্ট্রি') && !disc[0].body.includes('bad()') && !disc[0].body.includes('<'));
ck('discover link from slug', disc[0].link === 'https://tradebd.online/blog/breakout-guide');
ck('discover source site-blog', disc[0].source === 'site-blog');

console.log('--- import batch + undo parity ---');
const existing: BotKnowledge[] = [{ id: 'kb_old', type: 'article', title: 'পুরোনো', body: 'আগের লেখা', link: '', tags: [], source: 'manual', enabled: true, createdAt: 1, updatedAt: 1, batchId: null } as any];
const items: ImportItem[] = [
  { title: 'নতুন কৌশল', body: 'এন্ট্রি নিয়ম', type: 'strategy', link: 'https://x.com/a', tags: ['fx'] },
  { title: 'পুরোনো', body: 'আগের লেখা' }, // duplicate of existing
  { title: 'api_key=sk-secret123456789', body: 'password: abc123456789 গোপন' }, // sensitive
  { title: '', body: 'খালি শিরোনাম' }, // invalid → skipped
];
const stripRand = (r: any) => { const { batchId, ...top } = r; return { ...top, entries: r.entries.map((e: any) => { const { id, batchId: bid, ...rest } = e; return rest; }) }; };
const nodeBatch = buildImportBatch(items, existing, 'bulk-import', 1000);
const phpBatch = await phpFn('tb_import_build_batch', [items, existing, 'bulk-import', 1000]);
ck('buildImportBatch parity (ids stripped)', eq(stripRand(nodeBatch), stripRand(phpBatch)));
ck('batchId prefix', nodeBatch.batchId.startsWith('batch_') && phpBatch.batchId.startsWith('batch_'));
ck('all entries share batchId', nodeBatch.entries.every(e => e.batchId === nodeBatch.batchId));
ck('imported 2 (dup + invalid excluded)', nodeBatch.imported === 2 && nodeBatch.duplicates === 1 && nodeBatch.skipped === 1);
ck('sensitive removed counted', nodeBatch.sensitiveRemoved >= 2 && nodeBatch.sensitiveNoteBn === SENSITIVE_NOTE_BN);
ck('imported entries sanitized', nodeBatch.entries.every(e => !e.title.includes('sk-secret') && !e.body.includes('abc123456789')));
// undo
const pool = [...existing, ...nodeBatch.entries];
const undone = undoBatch(pool, nodeBatch.batchId);
ck('undoBatch parity', eq(undone, await phpFn('tb_import_undo', [pool, nodeBatch.batchId])));
ck('undo removes only batch', undone.removed === 2 && undone.entries.length === 1 && undone.entries[0].id === 'kb_old');
ck('undo unknown batch removes 0', undoBatch(pool, 'batch_nope').removed === 0);

console.log('--- knowledge test parity ---');
const kb: BotKnowledge[] = [
  { id: 'k1', type: 'article', title: 'আর্টিকেল', body: 'ক', enabled: true, updatedAt: 50 } as any,
  { id: 'k2', type: 'system-rules', title: 'সিস্টেম নিয়ম', body: 'সব নিয়ম', enabled: true, updatedAt: 10 } as any,
  { id: 'k3', type: 'strategy', title: 'কৌশল', body: 'স্ট্র্যাটেজি', enabled: true, updatedAt: 20 } as any,
  { id: 'k4', type: 'video', title: 'ভিডিও', body: 'ভ', enabled: false, updatedAt: 99 } as any,
];
ck('knowledgeTest parity', eq(knowledgeTest(kb), await phpFn('tb_import_test', [kb])));
const qa = knowledgeTest(kb);
ck('test max 5 + enabled only', qa.length === 3 && qa.every(q => q.referenceTitle !== 'ভিডিও'));
ck('test system-rules first', qa[0].referenceTitle === 'সিস্টেম নিয়ম' && qa[1].referenceTitle === 'কৌশল');

/* ============================ PHP রুট ============================ */
console.log('--- PHP routes ---');
const handler = new PHPRequestHandler({ php, documentRoot: '/www', absoluteUrl: 'http://localhost', cookieStore: false, rewriteRules: [{ match: /^\/api\/analysis(\/.*)?$/, replacement: '/api-analysis.php' }] });
async function req(path: string, o: { method?: string; token?: string; csrf?: string; body?: any } = {}) {
  const headers: any = {};
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  if (o.csrf) headers['x-csrf-token'] = o.csrf;
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await handler.request({ url: path, method: (o.method || 'GET') as any, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
  let json: any = null; try { json = JSON.parse(res.text); } catch { /* */ }
  return { status: res.httpStatusCode, json, text: res.text };
}
let r = await req('/api/analysis/bot/journal');
ck('journal gated 401', r.status === 401);
r = await req('/api/analysis/bot/import/discover');
ck('import/discover gated 401', r.status === 401);
const login = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
const token = login.json?.token; const csrf = login.json?.csrfToken;
ck('login ok', !!token && !!csrf);
// journal POST without CSRF
r = await req('/api/analysis/bot/journal', { method: 'POST', token, body: { pair: 'EUR/USD', result: 'WIN', pips: 20 } });
ck('journal POST without CSRF → 403', r.status === 403);
// journal CRUD
r = await req('/api/analysis/bot/journal', { method: 'POST', token, csrf, body: { pair: 'EUR/USD', result: 'WIN', pips: 20, strategy: 'S1' } });
ck('journal POST creates entry', r.status === 200 && r.json.entry.result === 'WIN' && r.json.entry.pips === 20);
const jid = r.json?.entry?.id;
r = await req('/api/analysis/bot/journal', { method: 'POST', token, csrf, body: { pair: 'GBP/USD', result: 'LOSS', pips: 15, strategy: 'S1' } });
ck('journal POST loss negative', r.status === 200 && r.json.entry.pips === -15);
r = await req('/api/analysis/bot/journal', { token });
ck('journal GET lists 2 desc', r.status === 200 && r.json.count === 2);
r = await req('/api/analysis/bot/journal/performance?cost=1', { token });
ck('performance report shape', r.status === 200 && r.json.report.total === 2 && r.json.report.bannerBn === PERF_BANNER_BN);
r = await req('/api/analysis/bot/journal/' + jid, { method: 'DELETE', token, csrf });
ck('journal DELETE removes 1', r.status === 200 && r.json.removed === 1);
r = await req('/api/analysis/bot/journal/' + jid, { method: 'DELETE', token, csrf });
ck('journal DELETE missing → 404', r.status === 404);
// import preview
r = await req('/api/analysis/bot/import/preview', { method: 'POST', token, body: { text: paste } });
ck('import preview without CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/import/preview', { method: 'POST', token, csrf, body: { text: paste } });
ck('import preview splits 3', r.status === 200 && r.json.count === 3);
r = await req('/api/analysis/bot/import/preview', { method: 'POST', token, csrf, body: { text: 'গোপন\napi_key=sk-abc123def456ghi789' } });
ck('import preview flags sensitive', r.status === 200 && r.json.sensitiveRemoved >= 1 && r.json.sensitiveNoteBn === SENSITIVE_NOTE_BN);
r = await req('/api/analysis/bot/import/preview', { method: 'POST', token, csrf, body: { text: 'কৌশল নোট\nব্রেকআউট এন্ট্রি নিয়ম।\n---\nভিডিও সারাংশ' } });
ck('preview route willSkip + valid fields', r.status === 200 && r.json.willSkip === 1 && r.json.items[1].valid === false);
// import (checkbox items)
r = await req('/api/analysis/bot/import', { method: 'POST', token, csrf, body: { items: [{ title: 'ইম্পোর্ট কৌশল', body: 'এন্ট্রি নিয়ম', type: 'strategy' }], source: 'bulk-import' } });
ck('import creates batch', r.status === 200 && r.json.imported === 1 && r.json.batchId.startsWith('batch_'));
const batchId = r.json?.batchId;
r = await req('/api/analysis/bot/import', { method: 'POST', token, csrf, body: { items: [{ title: 'ইম্পোর্ট কৌশল', body: 'এন্ট্রি নিয়ম', type: 'strategy' }] } });
ck('import dedupes', r.status === 200 && r.json.imported === 0 && r.json.duplicates === 1);
r = await req('/api/analysis/bot/import/test', { token });
ck('knowledge test returns questions', r.status === 200 && Array.isArray(r.json.questions) && r.json.questions.length <= 5);
r = await req('/api/analysis/bot/import/undo', { method: 'POST', token, csrf, body: { batchId } });
ck('import undo removes batch', r.status === 200 && r.json.removed === 1);
r = await req('/api/analysis/bot/import/undo', { method: 'POST', token, csrf, body: {} });
ck('import undo without batchId → 400', r.status === 400);
r = await req('/api/analysis/bot/import/discover', { token });
ck('import discover returns items array', r.status === 200 && Array.isArray(r.json.items));

/* ==================== বাগ-অডিট ফিক্স যাচাই ==================== */
console.log('--- bug-fix audit: sensitive manual knowledge + key limits + 404 ---');
// হাতে-লেখা নলেজেও সংবেদনশীল তথ্য বাদ — Node↔PHP validateEntry প্যারিটি
const sensRaw = { type: 'strategy', title: 'api_key=sk-abcdef1234567890', body: 'ইমেইল test@example.com ফোন 01712345678 balance: 1000' };
const nodeVal: any = validateEntry(sensRaw);
const phpVal: any = await phpFn('tb_bot_validate_entry', [sensRaw]);
ck('validateEntry strips sensitive (Node)', nodeVal.ok && !/sk-abcdef1234567890|test@example\.com|01712345678/.test(nodeVal.value.title + nodeVal.value.body));
ck('validateEntry sanitize Node↔PHP parity', eq(nodeVal, phpVal));
ck('validateEntry keeps clean text', (validateEntry({ type: 'strategy', title: 'সাধারণ', body: 'এন্ট্রি নিয়ম' }) as any).value.body === 'এন্ট্রি নিয়ম');
// PHP রুট: হাতে-লেখা নলেজ POST → সংবেদনশীল বাদ
r = await req('/api/analysis/bot/knowledge', { method: 'POST', token, csrf, body: sensRaw });
ck('PHP manual knowledge strips sensitive', r.status === 200 && !/sk-abcdef1234567890|test@example\.com|01712345678/.test(r.json.entry.body + r.json.entry.title));
if (r.json?.entry?.id) await req('/api/analysis/bot/knowledge/' + r.json.entry.id, { method: 'DELETE', token, csrf });
// PHP রুট: overlong key প্রত্যাখ্যান (আগে নীরবে কেটে নিত)
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, csrf, body: { source: 'twelvedata', key: 'x'.repeat(600) } });
ck('PHP data key >500 → 400', r.status === 400);
r = await req('/api/analysis/bot/ai/keys', { method: 'POST', token, csrf, body: { providerId: 'openrouter', key: 'x'.repeat(1200) } });
ck('PHP ai key >1000 → 400', r.status === 400);
// PHP রুট: অজানা রুট → JSON 404
r = await req('/api/analysis/bot/nope', { token });
ck('PHP unknown bot route → 404 JSON', r.status === 404 && r.json && r.json.error === 'Not found');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

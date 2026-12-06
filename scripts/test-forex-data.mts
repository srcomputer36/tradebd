/**
 * ফরেক্স বট মার্কেট ডেটা টেস্ট (ধাপ ৫)।
 * চালাতে: npx tsx scripts/test-forex-data.mts
 * - শুদ্ধ ফাংশনের Node↔PHP প্যারিটি (পার্সার/স্যানিটাইজ/ক্রস-চেক/কনফিগ)
 * - NO-DEMO গ্যারান্টি: সোর্স ব্যর্থ হলে NO_DATA, কখনো বানানো দাম নয়
 * - ক্যাশ, Yahoo-একমাত্র নিম্ন-TF ব্লক, অমিল শনাক্ত, পুরনো ⇒ অসম্পূর্ণ
 * - PHP রুট (অ্যাডমিন গেট, config, quote, refresh)
 *
 * নোট: নিচের ফিক্সচারগুলো শুধু পার্সার ইউনিট-টেস্টের ইনপুট — ব্যবহারকারীকে
 * কখনো ডেমো দাম দেখানো হয় না; প্রোডাকশন পথে শুধু আসল ফেচ চলে।
 */
import { PHP, PHPRequestHandler } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import fs from 'fs';
import { buildKnowledgeExport, mergeKnowledgeImport } from '../server-forex-bot';
import {
  parseBotYahoo, parseBotTwelveData, parseBotAlphaVantage, parseBotTiingo, parseBotPolygon, sanitizeBotCandles, aggregateBot,
  botSourcePriority, assessBotQuality, crossCheckBot, loadDataConfig, findPair, buildSummary, botIndicators, researchEvidence,
  getMarketContext, clearDataCache, fetchBotFeed, dataKeys, dataKeySources, DEFAULT_PAIRS, BOT_TF,
  interpretDataSourceTest, testDataSource, tiingoTicker, polygonTicker, TIINGO_FREQ, POLYGON_TF, pipSizeOf,
  type BotCandle, type BotFeed, type Transport,
} from '../server-forex-data';
import { parseTiingo as aParseTiingo, parsePolygon as aParsePolygon, parseAlphaVantage as aParseAlphaVantage, sourcePriority, providerBudgetRemaining, providerBudgetConsume, configuredAiProviders, aiNumbersAllowed, aiConsensusApply, aiPanelCacheKey, aiPanelDataEligible, panelModelAllowed } from '../server-analysis';
import { loadKeyStore } from '../server-ai-providers';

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
  const r = await php.run({ code: `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);require_once '/www/analysis-engine.php';require_once '/www/forex-bot-engine.php';require_once '/www/forex-data-engine.php';$a=json_decode('${aj}',true);echo json_encode(${fn}(...$a),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};

/* analysis-engine (api-analysis.php) ফাংশন লোড — router বাদ দিয়ে শুধু ফাংশন অংশ।
   এতে tb_parse_tiingo/polygon/alphavantage সরাসরি Node-এর সাথে প্যারিটি যাচাই হয়। */
const analysisFull = fs.readFileSync('public/api-analysis.php', 'utf8');
const cutIdx = analysisFull.indexOf("$uri = isset($_SERVER['REQUEST_URI'])");
if (cutIdx < 0) throw new Error('routing marker not found');
php.writeFile('/www/api-analysis-fns.php', analysisFull.slice(0, cutIdx));
const phpAnalysisFn = async (fn: string, args: any[]) => {
  const aj = JSON.stringify(args).replace(/'/g, "\\'");
  const r = await php.run({ code: `<?php require_once '/www/api-analysis-fns.php'; $a=json_decode('${aj}',true); echo json_encode(${fn}(...$a),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};

/* ---------------- ফিক্সচার জেনারেটর (শুধু টেস্ট ইনপুট) ---------------- */
const BASE = 1700000000000; // পূর্ণ সেকেন্ডে রাউন্ড-ট্রিপ নিশ্চিত
function genCandles(n: number, intervalMs: number, start: number): BotCandle[] {
  const out: BotCandle[] = []; let p = start;
  for (let i = 0; i < n; i++) {
    const o = p; const c = +(p + 0.0001 * ((i % 3) - 1)).toFixed(5);
    out.push({ time: BASE + i * intervalMs, open: o, high: Math.max(o, c) + 0.0002, low: Math.min(o, c) - 0.0002, close: c, volume: 100 });
    p = c;
  }
  return out;
}
const dtStr = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
function yahooJson(cs: BotCandle[]) {
  return { chart: { result: [{ timestamp: cs.map(c => Math.floor(c.time / 1000)), indicators: { quote: [{ open: cs.map(c => c.open), high: cs.map(c => c.high), low: cs.map(c => c.low), close: cs.map(c => c.close), volume: cs.map(c => c.volume) }] } }] } };
}
function tdJson(cs: BotCandle[]) {
  return { values: cs.map(c => ({ datetime: dtStr(c.time), open: String(c.open), high: String(c.high), low: String(c.low), close: String(c.close), volume: String(c.volume) })) };
}
function avJson(cs: BotCandle[], label = '5min') {
  const series: any = {};
  for (const c of cs) series[dtStr(c.time)] = { '1. open': String(c.open), '2. high': String(c.high), '3. low': String(c.low), '4. close': String(c.close) };
  return { [`Time Series FX (${label})`]: series };
}
function tiingoJson(cs: BotCandle[]) {
  return cs.map(c => ({ date: new Date(c.time).toISOString(), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
}
function polygonJson(cs: BotCandle[]) {
  return { status: 'OK', results: cs.map(c => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume })) };
}

const cs80 = genCandles(80, 3600000, 1.08);

console.log('--- parser parity (Node ↔ PHP) ---');
ck('parseBotYahoo parity', eq(parseBotYahoo(yahooJson(cs80)), await phpFn('tb_data_parse_yahoo', [yahooJson(cs80), null])));
ck('parseBotYahoo returns 80 bars', (parseBotYahoo(yahooJson(cs80)) || []).length === 80);
ck('parseBotTwelveData parity', eq(parseBotTwelveData(tdJson(cs80)), await phpFn('tb_data_parse_td', [tdJson(cs80)])));
ck('parseBotAlphaVantage parity', eq(parseBotAlphaVantage(avJson(cs80)), await phpFn('tb_data_parse_av', [avJson(cs80), null])));
ck('parseBotTiingo parity', eq(parseBotTiingo(tiingoJson(cs80)), await phpFn('tb_data_parse_tiingo', [tiingoJson(cs80)])));
ck('parseBotPolygon parity', eq(parseBotPolygon(polygonJson(cs80)), await phpFn('tb_data_parse_polygon', [polygonJson(cs80)])));
ck('parseBotTiingo returns 80 bars', (parseBotTiingo(tiingoJson(cs80)) || []).length === 80);
ck('parseBotPolygon returns 80 bars', (parseBotPolygon(polygonJson(cs80)) || []).length === 80);
const stripV2 = (cs: BotCandle[] | null) => (cs || []).map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
ck('Tiingo & Polygon agree on time+OHLC', eq(stripV2(parseBotTiingo(tiingoJson(cs80))), stripV2(parseBotPolygon(polygonJson(cs80)))));
ck('parseBotTiingo rejects too-few bars', parseBotTiingo(tiingoJson(genCandles(10, 3600000, 1.08))) === null);
ck('parseBotPolygon rejects no-results', parseBotPolygon({ status: 'OK' }) === null);
ck('tiingoTicker strips slash + lowercase', tiingoTicker(DEFAULT_PAIRS[0]) === 'eurusd');
ck('polygonTicker C: prefix uppercase', polygonTicker(DEFAULT_PAIRS[0]) === 'C:EURUSD');

console.log('--- analysis-engine parser parity (Node server-analysis ↔ PHP api-analysis) ---');
ck('analysis parseTiingo parity', eq(aParseTiingo(tiingoJson(cs80)), await phpAnalysisFn('tb_parse_tiingo', [JSON.stringify(tiingoJson(cs80))])));
ck('analysis parsePolygon parity', eq(aParsePolygon(polygonJson(cs80)), await phpAnalysisFn('tb_parse_polygon', [JSON.stringify(polygonJson(cs80))])));
ck('analysis parseAlphaVantage parity', eq(aParseAlphaVantage(avJson(cs80)), await phpAnalysisFn('tb_parse_alphavantage', [JSON.stringify(avJson(cs80)), null])));
const cs300h = genCandles(300, 3600000, 1.08);
ck('analysis parseAlphaVantage 4h-aggregate parity', eq(aParseAlphaVantage(avJson(cs300h, '60min'), 14400000), await phpAnalysisFn('tb_parse_alphavantage', [JSON.stringify(avJson(cs300h, '60min')), 14400000])));
ck('analysis parseTiingo rejects garbage', aParseTiingo({ foo: 1 }) === null && (await phpAnalysisFn('tb_parse_tiingo', [JSON.stringify({ foo: 1 })])) === null);
ck('analysis parsePolygon rejects no-results', aParsePolygon({ status: 'OK' }) === null && (await phpAnalysisFn('tb_parse_polygon', [JSON.stringify({ status: 'OK' })])) === null);
// Yahoo ও TD একই OHLCV দেয়; AV-তে volume নেই (FX ফিডে স্বাভাবিক) তাই time+OHLC মেলাই।
const stripVol = (cs: BotCandle[] | null) => (cs || []).map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }));
ck('Yahoo & TD agree fully', eq(parseBotYahoo(yahooJson(cs80)), parseBotTwelveData(tdJson(cs80))));
ck('AV agrees on time+OHLC (no volume in FX feed)', eq(stripVol(parseBotYahoo(yahooJson(cs80))), stripVol(parseBotAlphaVantage(avJson(cs80)))));
ck('parseBotYahoo rejects too-few bars', parseBotYahoo(yahooJson(genCandles(10, 3600000, 1.08))) === null);
ck('parseBotTwelveData rejects garbage', parseBotTwelveData({ foo: 1 }) === null);
ck('parseBotAlphaVantage rejects no-series', parseBotAlphaVantage({ 'Meta Data': {} }) === null);

console.log('--- sanitize / aggregate / priority parity ---');
const dirty: BotCandle[] = [
  { time: BASE + 3600000, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 1 },
  { time: BASE, open: 1.0, high: 1.1, low: 0.9, close: 1.05, volume: 1 },
  { time: BASE, open: 1.0, high: 1.1, low: 0.9, close: 1.06, volume: 1 }, // dup time → last wins
  { time: BASE + 7200000, open: -1, high: 1.2, low: 0.9, close: 1.1, volume: 1 }, // bad price → dropped
  { time: BASE + 10800000, open: 1.1, high: 1.0, low: 1.2, close: 1.15, volume: 1 }, // high<low → dropped
];
ck('sanitizeBotCandles parity', eq(sanitizeBotCandles(dirty), await phpFn('tb_data_sanitize', [dirty])));
ck('sanitize dedupes + sorts + drops bad', sanitizeBotCandles(dirty).length === 2 && sanitizeBotCandles(dirty)[0].time === BASE);
// 4h-সারিবদ্ধ বেস থেকে ২৪টি ১ঘ ক্যান্ডেল → ঠিক ৬টি ঘ ক্যান্ডেল।
const alignedBase = Math.floor(BASE / 14400000) * 14400000;
const fine = genCandles(24, 3600000, 1.08).map((c, i) => ({ ...c, time: alignedBase + i * 3600000 }));
ck('aggregateBot 1h→4h parity', eq(aggregateBot(fine, 14400000), await phpFn('tb_data_aggregate', [fine, 14400000])));
ck('aggregateBot 24×1h → 6×4h', aggregateBot(fine, 14400000).length === 6);
for (const s of ['broker', 'oanda', 'twelvedata', 'alphavantage', 'tiingo', 'polygon', 'yahoo', 'unknown']) {
  ck('botSourcePriority parity ' + s, botSourcePriority(s) === await phpFn('tb_data_priority', [s]));
}
ck('priority order broker<td<yahoo', botSourcePriority('broker') < botSourcePriority('twelvedata') && botSourcePriority('twelvedata') < botSourcePriority('yahoo'));
ck('priority tiingo==td, polygon below yahoo', botSourcePriority('tiingo') === botSourcePriority('twelvedata') && botSourcePriority('polygon') > botSourcePriority('yahoo'));

console.log('--- freshness / quality parity ---');
const nowFixed = BASE + 80 * 3600000; // last candle ~1h old relative to series end
const qFresh = assessBotQuality(genCandles(80, 3600000, 1.08).map((c, i, a) => ({ ...c, time: nowFixed - (a.length - 1 - i) * 3600000 })), 3600000, nowFixed);
ck('assessBotQuality FRESH parity', eq(qFresh, await phpFn('tb_data_quality', [genCandles(80, 3600000, 1.08).map((c, i, a) => ({ ...c, time: nowFixed - (a.length - 1 - i) * 3600000 })), 3600000, nowFixed])));
ck('fresh series is FRESH', qFresh.freshness === 'FRESH');
const staleCs = genCandles(80, 3600000, 1.08); // ends at BASE+79h, now much later
const qStale = assessBotQuality(staleCs, 3600000, BASE + 200 * 3600000);
ck('stale series is STALE', qStale.freshness === 'STALE');

console.log('--- config from knowledge parity ---');
const knowledge = [
  { type: 'sources', body: JSON.stringify({ sources: ['yahoo', 'twelvedata'], cacheMinutes: 2, crossCheck: true }), enabled: true },
  { type: 'pairs', body: JSON.stringify({ pairs: [{ symbol: 'USD/BDT', yahoo: 'USDBDT=X', pip: 0.01, digits: 2 }] }), enabled: true },
  { type: 'strategy', body: 'ignored', enabled: true },
];
const cfgNode = loadDataConfig(knowledge);
ck('loadDataConfig parity', eq(cfgNode, await phpFn('tb_data_load_config', [knowledge])));
ck('config sources overridden', eq(cfgNode.sources, ['yahoo', 'twelvedata']) && cfgNode.cacheMinutes === 2);
ck('config adds custom pair', !!findPair(cfgNode, 'USD/BDT') && findPair(cfgNode, 'USD/BDT')!.digits === 2);
ck('config keeps default pairs', !!findPair(cfgNode, 'EUR/USD') && cfgNode.pairs.length === DEFAULT_PAIRS.length + 1);
ck('cacheMinutes clamped 1-5', loadDataConfig([{ type: 'sources', body: JSON.stringify({ cacheMinutes: 99 }), enabled: true }]).cacheMinutes === 5);
ck('invalid JSON falls back to defaults', loadDataConfig([{ type: 'sources', body: '{bad', enabled: true }]).sources.length === 5);

console.log('--- cross-check parity + verdicts ---');
const feedA: BotFeed = { source: 'twelvedata', pair: 'EUR/USD', tf: '1h', fetchedAt: nowFixed, candles: genCandles(80, 3600000, 1.08) };
const feedB: BotFeed = { source: 'yahoo', pair: 'EUR/USD', tf: '1h', fetchedAt: nowFixed, candles: genCandles(80, 3600000, 1.08) };
const okStatus = crossCheckBot([feedA, feedB], '1h', nowFixed, null);
ck('crossCheck OK parity', eq(okStatus, await phpFn('tb_data_cross_check', [[feedA, feedB], '1h', nowFixed, null])));
ck('two agreeing sources → OK', okStatus.verdict === 'OK' && okStatus.chosen === 'twelvedata');
// divergent closes (>0.1%) → MISMATCH
const feedBad: BotFeed = { source: 'yahoo', pair: 'EUR/USD', tf: '1h', fetchedAt: nowFixed, candles: genCandles(80, 3600000, 1.08).map(c => ({ ...c, close: c.close * 1.01, open: c.open * 1.01, high: c.high * 1.01, low: c.low * 1.01 })) };
const mmStatus = crossCheckBot([feedA, feedBad], '1h', nowFixed, null);
ck('divergent sources → MISMATCH', mmStatus.verdict === 'MISMATCH' && mmStatus.mismatch === true);
ck('mismatch detail parity', eq(mmStatus, await phpFn('tb_data_cross_check', [[feedA, feedBad], '1h', nowFixed, null])));
// Yahoo-only low TF → block; 1h → OK
const yOnly: BotFeed = { source: 'yahoo', pair: 'EUR/USD', tf: '5m', fetchedAt: nowFixed, candles: genCandles(80, 300000, 1.08) };
ck('Yahoo-only 5m → YAHOO_TF_BLOCK', crossCheckBot([yOnly], '5m', nowFixed, null).verdict === 'YAHOO_TF_BLOCK');
ck('Yahoo-only 1h → OK', crossCheckBot([{ ...yOnly, tf: '1h', candles: genCandles(80, 3600000, 1.08) }], '1h', nowFixed, null).verdict === 'OK');
// no feeds → NO_DATA (never demo)
const noData = crossCheckBot([], '1h', nowFixed, null);
ck('no feeds → NO_DATA', noData.verdict === 'NO_DATA' && noData.chosen === null);
ck('NO_DATA parity', eq(noData, await phpFn('tb_data_cross_check', [[], '1h', nowFixed, null])));
ck('NO_DATA message says no demo', noData.messagesBn.join(' ').includes('ডেমো ডেটা ব্যবহার করা হয় না'));
// stale quality → INCOMPLETE
const staleQ = assessBotQuality(genCandles(80, 3600000, 1.08), 3600000, BASE + 200 * 3600000);
const incStatus = crossCheckBot([feedA], '1h', BASE + 200 * 3600000, staleQ);
ck('stale quality → INCOMPLETE', incStatus.verdict === 'INCOMPLETE' && incStatus.incompleteDetail === 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়');

console.log('--- NO-DEMO guarantee (orchestration with failing transport) ---');
const failTransport: Transport = async () => ({ ok: false, status: 0, json: null, text: '' });
clearDataCache();
const ctxFail = await getMarketContext('EUR/USD', '1h', { knowledge: [], keyMap: {}, transport: failTransport, now: nowFixed });
ck('unreachable sources → ok=false', ctxFail.ok === false && ctxFail.verdict === 'NO_DATA');
ck('unreachable → zero candles (never fabricated)', ctxFail.candles.length === 0 && ctxFail.chosen === null);
ck('unreachable summary refuses analysis', ctxFail.summaryBn.includes('ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়'));
// unknown pair → NO_DATA, no fabrication
const ctxUnknown = await getMarketContext('FOO/BAR', '1h', { knowledge: [], keyMap: {}, transport: failTransport, now: nowFixed });
ck('unknown pair → NO_DATA', ctxUnknown.verdict === 'NO_DATA' && ctxUnknown.candles.length === 0);
// fetchBotFeed never invents on failure
ck('fetchBotFeed yahoo failure → null', (await fetchBotFeed('yahoo', DEFAULT_PAIRS[0], '1h', '', failTransport, nowFixed)) === null);
ck('fetchBotFeed twelvedata no key → null', (await fetchBotFeed('twelvedata', DEFAULT_PAIRS[0], '1h', '', failTransport, nowFixed)) === null);
ck('fetchBotFeed tiingo no key → null', (await fetchBotFeed('tiingo', DEFAULT_PAIRS[0], '1h', '', failTransport, nowFixed)) === null);
ck('fetchBotFeed polygon no key → null', (await fetchBotFeed('polygon', DEFAULT_PAIRS[0], '1d', '', failTransport, nowFixed)) === null);
ck('fetchBotFeed tiingo failure → null', (await fetchBotFeed('tiingo', DEFAULT_PAIRS[0], '1h', 'k', failTransport, nowFixed)) === null);
ck('fetchBotFeed polygon failure → null', (await fetchBotFeed('polygon', DEFAULT_PAIRS[0], '1d', 'k', failTransport, nowFixed)) === null);
const tiingoTransport: Transport = async (url) => ({ ok: true, status: 200, json: url.includes('tiingo') ? tiingoJson(genCandles(80, 3600000, 1.08)) : null, text: '' });
const polygonTransport: Transport = async (url) => ({ ok: true, status: 200, json: url.includes('polygon') ? polygonJson(genCandles(80, 86400000, 1.08)) : null, text: '' });
const tiingoFeed = await fetchBotFeed('tiingo', DEFAULT_PAIRS[0], '1h', 'k', tiingoTransport, nowFixed);
ck('fetchBotFeed tiingo real bars', !!tiingoFeed && tiingoFeed.source === 'tiingo' && tiingoFeed.candles.length === 80);
const polygonFeed = await fetchBotFeed('polygon', DEFAULT_PAIRS[0], '1d', 'k', polygonTransport, nowFixed);
ck('fetchBotFeed polygon real bars', !!polygonFeed && polygonFeed.source === 'polygon' && polygonFeed.candles.length === 80);
ck('tiingo url has token + resampleFreq', await (async () => { let u = ''; const tr: Transport = async (url) => { u = url; return { ok: false, status: 0, json: null, text: '' }; }; await fetchBotFeed('tiingo', DEFAULT_PAIRS[0], '1h', 'mykey', tr, nowFixed); return u.includes('token=mykey') && u.includes('resampleFreq=1hour') && u.includes('/tiingo/fx/eurusd/prices'); })());
ck('polygon url has apiKey + C: ticker (daily)', await (async () => { let u = ''; const tr: Transport = async (url) => { u = url; return { ok: false, status: 0, json: null, text: '' }; }; await fetchBotFeed('polygon', DEFAULT_PAIRS[0], '1d', 'mykey', tr, nowFixed); return u.includes('apiKey=mykey') && u.includes('/ticker/C:EURUSD/range/1/day/'); })());
// EOD গার্ড: intraday-তে Polygon কল হয় না (কোটা সুরক্ষা + false MISMATCH প্রতিরোধ)
ck('polygon intraday guarded — zero API calls', await (async () => { let calls = 0; const tr: Transport = async () => { calls++; return { ok: true, status: 200, json: polygonJson(genCandles(80, 3600000, 1.08)), text: '' }; }; const f = await fetchBotFeed('polygon', DEFAULT_PAIRS[0], '1h', 'k', tr, nowFixed); return f === null && calls === 0; })());
ck('POLYGON_TF daily-only parity', eq(POLYGON_TF, await phpFn('tb_data_polygon_tf', [])));
ck('analysis tb_polygon_tf only 1d/1w', eq(await phpAnalysisFn('tb_polygon_tf', []), { '1d': { mult: 1, span: 'day' }, '1w': { mult: 1, span: 'week' } }));

console.log('--- pip size helper parity ---');
for (const sym of ['EUR/USD', 'USD/JPY', 'XAU/USD', 'XAG/USD', 'GBP/JPY', 'USD/BDT']) {
  ck(`pipSizeOf ${sym} parity`, pipSizeOf(sym) === await phpFn('tb_data_pip_size', [sym]));
}
ck('pipSizeOf JPY heuristic fallback', pipSizeOf('XXX/JPY') === 0.01);

console.log('--- analysis source priority parity (tiingo/polygon) ---');
for (const s of ['broker', 'twelvedata', 'tiingo', 'alphavantage', 'binance', 'yahoo', 'polygon', 'simulated', 'unknown']) {
  ck(`sourcePriority ${s} parity`, sourcePriority(s) === await phpAnalysisFn('tb_source_priority', [s]));
}
ck('analysis tiingo == td priority', sourcePriority('tiingo') === sourcePriority('twelvedata'));
ck('analysis polygon below yahoo', sourcePriority('polygon') > sourcePriority('yahoo'));

console.log('--- working transport → real data + cache ---');
const goodTransport: Transport = async (url) => {
  if (url.includes('yahoo')) return { ok: true, status: 200, json: yahooJson(genCandles(80, 3600000, 1.08)), text: '' };
  return { ok: false, status: 0, json: null, text: '' };
};
clearDataCache();
const ctxGood = await getMarketContext('EUR/USD', '1h', { knowledge: [], keyMap: {}, transport: goodTransport, now: nowFixed });
ck('working yahoo → OK with real bars', ctxGood.ok === true && ctxGood.verdict === 'OK' && ctxGood.candles.length === 80 && ctxGood.chosen === 'yahoo');
ck('summary contains real last close', ctxGood.summaryBn.includes('সর্বশেষ close:') && ctxGood.summaryBn.includes('ব্যবহৃত সোর্স: yahoo'));
const ctxCached = await getMarketContext('EUR/USD', '1h', { knowledge: [], keyMap: {}, transport: goodTransport, now: nowFixed + 60000 });
ck('second call within TTL → cached', ctxCached.cached === true && ctxCached.candles.length === 80);
const ctxForced = await getMarketContext('EUR/USD', '1h', { knowledge: [], keyMap: {}, transport: goodTransport, now: nowFixed + 60000, force: true });
ck('force=true bypasses cache', ctxForced.cached === false);
// buildSummary parity on the working context
ck('buildSummary parity', eq(buildSummary('EUR/USD', '1h', DEFAULT_PAIRS[0], ctxGood.status, ctxGood.quality, ctxGood.candles), await phpFn('tb_data_build_summary', ['EUR/USD', '1h', DEFAULT_PAIRS[0], ctxGood.status, ctxGood.quality, ctxGood.candles])));
console.log('--- research evidence and fail-closed parity ---');
const ev = researchEvidence(ctxGood);
ck('research evidence PHP parity', eq(ev, await phpFn('tb_data_research_evidence', [ctxGood])));
ck('research evidence identifies single source, candle time and age', !!ev && ev.source === 'yahoo' && ev.sourceCount === 1 && ev.bars === 80 && ev.lastCandleAt === ctxGood.candles[79].time && ev.fetchedAt === nowFixed);
for (const verdict of ['MISMATCH', 'INCOMPLETE', 'YAHOO_TF_BLOCK', 'NO_DATA'] as const) {
  const bad = { ...ctxGood, ok: false, verdict };
  ck('research refuses ' + verdict, researchEvidence(bad) === null && await phpFn('tb_data_research_evidence', [bad]) === null);
}
const emptyResearch = { ...ctxGood, candles: [] };
ck('research refuses empty candles despite OK', researchEvidence(emptyResearch) === null && await phpFn('tb_data_research_evidence', [emptyResearch]) === null);
ck('research refuses missing quality', researchEvidence({ ...ctxGood, quality: null }) === null);
const futureResearch = { ...ctxGood, candles: [...ctxGood.candles.slice(0, -1), { ...ctxGood.candles[79], time: ctxGood.fetchedAt + 60001 }] };
ck('research rejects future candle timestamp in Node and PHP', researchEvidence(futureResearch) === null && await phpFn('tb_data_research_evidence', [futureResearch]) === null);
const arenaNow = Date.UTC(2023, 10, 20, 12);
const shift = arenaNow - 1800000 - ctxGood.candles[ctxGood.candles.length - 1].time;
const arenaCtx = { ...ctxGood, fetchedAt: arenaNow, candles: ctxGood.candles.map(c => ({ ...c, time: c.time + shift })) };
const arenaFresh = await phpFn('tb_data_arena_evidence', [arenaCtx, '1h', arenaNow]);
ck('arena accepts fresh open-market real evidence', !!arenaFresh && arenaFresh.freshness === 'FRESH' && arenaFresh.lastCandleAt === arenaCtx.candles.at(-1)?.time, JSON.stringify(arenaFresh));
ck('arena rejects cached candles that aged stale', await phpFn('tb_data_arena_evidence', [arenaCtx, '1h', arenaNow + 4 * 3600000]) === null);
ck('arena rejects closed market', await phpFn('tb_data_arena_evidence', [ctxGood, '1h', nowFixed]) === null);
ck('arena rejects less than 60 candles', await phpFn('tb_data_arena_evidence', [{ ...arenaCtx, candles: arenaCtx.candles.slice(-30) }, '1h', arenaNow]) === null);
ck('arena rejects future timestamp', await phpFn('tb_data_arena_evidence', [futureResearch, '1h', nowFixed]) === null);
ck('arena rejects source mismatch and wrong timeframe', await phpFn('tb_data_arena_evidence', [{ ...ctxGood, verdict: 'MISMATCH' }, '1h', nowFixed]) === null && await phpFn('tb_data_arena_evidence', [ctxGood, '4h', nowFixed]) === null);



console.log('--- botIndicators (grounded summary) Node↔PHP parity ---');
const trendCandles = (n: number, dir: number): BotCandle[] => { const out: BotCandle[] = []; let p = 1.10; for (let i = 0; i < n; i++) { const o = p; const c = +(p + dir * 0.0010).toFixed(5); out.push({ time: BASE + i * 3600000, open: o, high: Math.max(o, c) + 0.0003, low: Math.min(o, c) - 0.0003, close: c, volume: 100 }); p = c; } return out; };
const upC = trendCandles(250, 1), downC = trendCandles(250, -1), shortC = genCandles(10, 3600000, 1.08);
ck('botIndicators parity (80 real bars)', eq(botIndicators(ctxGood.candles, 0.0001, 5), await phpFn('tb_data_bot_indicators', [ctxGood.candles, 0.0001, 5])));
ck('botIndicators parity (uptrend 250)', eq(botIndicators(upC, 0.0001, 5), await phpFn('tb_data_bot_indicators', [upC, 0.0001, 5])));
ck('botIndicators parity (downtrend 250)', eq(botIndicators(downC, 0.0001, 5), await phpFn('tb_data_bot_indicators', [downC, 0.0001, 5])));
ck('botIndicators parity (short 10)', eq(botIndicators(shortC, 0.0001, 5), await phpFn('tb_data_bot_indicators', [shortC, 0.0001, 5])));
ck('uptrend detected', botIndicators(upC, 0.0001, 5).trend === 'UPTREND', JSON.stringify(botIndicators(upC, 0.0001, 5)));
ck('downtrend detected', botIndicators(downC, 0.0001, 5).trend === 'DOWNTREND');
ck('short series: emas null + RANGE', botIndicators(shortC, 0.0001, 5).ema20 === null && botIndicators(shortC, 0.0001, 5).trend === 'RANGE');
ck('steady uptrend RSI=100', botIndicators(upC, 0.0001, 5).rsi14 === 100);
ck('summary has indicator + S/R lines', ctxGood.summaryBn.includes('ইন্ডিকেটর (প্রোগ্রাম-হিসাবকৃত)') && ctxGood.summaryBn.includes('সাপোর্ট/রেজিস্ট্যান্স'));
ck('JPY pip ATR parity', eq(botIndicators(upC, 0.01, 3), await phpFn('tb_data_bot_indicators', [upC, 0.01, 3])));

console.log('--- PHP routes (admin gate, config, quote, refresh) ---');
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
let r = await req('/api/analysis/bot/data/config');
ck('data/config gated 401', r.status === 401);
const login = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
const token = login.json?.token; const csrf = login.json?.csrfToken;
ck('login ok', !!token && !!csrf);
r = await req('/api/analysis/bot/data/config', { token });
ck('data/config returns sources+pairs', r.status === 200 && Array.isArray(r.json.sources) && Array.isArray(r.json.pairs) && r.json.pairs.includes('EUR/USD') && r.json.keyPresent.yahoo === true);
ck('data/config notes no-demo', String(r.json.noteBn).includes('ডেমো নয়'));
r = await req('/api/analysis/bot/data/quote?pair=EUR/USD&tf=1h', { token });
ck('data/quote no-network → NO_DATA (no demo)', r.status === 200 && r.json.verdict === 'NO_DATA' && r.json.ok === false && r.json.bars === 0 && r.json.lastClose === null);
ck('data/quote refusal message', String(r.json.messagesBn.join(' ')).includes('ডেটা অসম্পূর্ণ'));
r = await req('/api/analysis/bot/data/quote', { token });
ck('data/quote missing params → 400', r.status === 400);
r = await req('/api/analysis/bot/data/refresh', { method: 'POST', token, body: {} });
ck('data/refresh without CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/data/refresh', { method: 'POST', token, csrf, body: {} });
ck('data/refresh with CSRF → cleared', r.status === 200 && r.json.cleared === true);
// chat injects market refusal when data unavailable (no fabricated numbers)
r = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'EUR/USD now?', pair: 'EUR/USD', tf: '1h' } });
ck('chat responds (AI may be unavailable, but no crash)', r.status === 200 && (r.json.status === 'success' || r.json.status === 'error'));

console.log('--- BOT.6 knowledge export/import parity ---');
const kbEntries = [
  { id: 'kb_1', type: 'strategy', title: 'Breakout', body: 'Buy above high', link: '', tags: ['x'], enabled: true, alwaysSend: false, source: 'admin', createdAt: 1, updatedAt: 1, batchId: null },
  { id: 'kb_2', type: 'system-rules', title: 'Rules', body: 'Use SL', link: '', tags: [], enabled: true, alwaysSend: true, source: 'admin', createdAt: 2, updatedAt: 2, batchId: null },
];
const expNode = buildKnowledgeExport(kbEntries as any, 1700000000000);
ck('buildKnowledgeExport parity', eq(expNode, await phpFn('tb_bot_build_export', [kbEntries, 1700000000000])));
ck('export count + version', expNode.count === 2 && expNode.version === 1);
const incoming = [
  { type: 'article', title: 'New article', body: 'content', tags: ['a'] },
  { type: 'strategy', title: 'Breakout', body: 'Buy above high' }, // duplicate
  { type: 'bogus', title: 'x', body: 'y' }, // invalid type
];
const impNode = mergeKnowledgeImport(kbEntries as any, incoming, 'merge', 1700000000000);
const impPhp = await phpFn('tb_bot_merge_import', [kbEntries, incoming, 'merge', 1700000000000]);
ck('mergeImport counts parity', impNode.imported === impPhp.imported && impNode.skipped === impPhp.skipped && impNode.duplicates === impPhp.duplicates);
ck('mergeImport adds 1, skips dup + invalid', impNode.imported === 1 && impNode.duplicates === 1 && impNode.skipped === 1 && impNode.entries.length === 3);
const repNode = mergeKnowledgeImport(kbEntries as any, incoming, 'replace', 1700000000000);
// replace: খালি বেস → Breakout আর ডুপ্লিকেট নয়; valid ২টি যোগ, invalid ১টি বাদ।
ck('replaceImport drops existing', repNode.entries.length === 2 && repNode.imported === 2 && repNode.skipped === 1 && !repNode.entries.some(e => e.title === 'Rules'));
// PHP routes
r = await req('/api/analysis/bot/knowledge/export', { token });
ck('knowledge/export gated returns export', r.status === 200 && r.json.export && typeof r.json.export.count === 'number');
r = await req('/api/analysis/bot/knowledge/import', { method: 'POST', token, body: { entries: [] } });
ck('knowledge/import without CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/knowledge/import', { method: 'POST', token, csrf, body: { entries: [{ type: 'article', title: 'Backup test', body: 'hello' }], mode: 'merge' } });
ck('knowledge/import with CSRF → imported', r.status === 200 && r.json.imported === 1);

/* ---------------- মার্কেট-ডাটা প্যানেল key (Node↔PHP প্যারিটি + রুট) ---------------- */
console.log('--- market-data panel keys ---');
const KEYF = '.tradebd-ai-keys.php';
const KGUARD = "<?php http_response_code(403); exit('Forbidden'); ?>";
const writeKeys = (keys: Record<string, string>) => { const c = KGUARD + '\n' + JSON.stringify({ version: 1, keys }); fs.writeFileSync(KEYF, c); php.writeFile('/www/' + KEYF, c); };
const phpKeys = async (fn: string) => {
  const r = await php.run({ code: `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);require_once '/www/analysis-engine.php';require_once '/www/ai-providers-engine.php';require_once '/www/forex-data-engine.php';echo json_encode(${fn}(),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};
process.env.TWELVE_DATA_API_KEY = 'env-td-key';
process.env.TIINGO_API_KEY = 'env-tiingo-key';
writeKeys({ twelvedata: 'panel-td-1,panel-td-2', tiingo: 'panel-tiingo', polygon: 'panel-polygon' });
ck('dataKeys panel-first parity', eq(dataKeys(), await phpKeys('tb_data_keys')));
ck('dataKeys panel overrides env + first of multi', dataKeys().twelvedata === 'panel-td-1');
ck('dataKeys tiingo panel value', dataKeys().tiingo === 'panel-tiingo');
ck('dataKeys polygon panel value', dataKeys().polygon === 'panel-polygon');
ck('dataKeySources parity', eq(dataKeySources(), await phpKeys('tb_data_key_sources')));
ck('dataKeySources panel/none', dataKeySources().twelvedata === 'panel' && dataKeySources().alphavantage === 'none');
ck('dataKeySources tiingo/polygon panel', dataKeySources().tiingo === 'panel' && dataKeySources().polygon === 'panel');
writeKeys({});
ck('dataKeys env fallback value (Node)', dataKeys().twelvedata === 'env-td-key');
ck('dataKeys tiingo env fallback (Node)', dataKeys().tiingo === 'env-tiingo-key');
const phpEmpty = await phpKeys('tb_data_keys');
ck('dataKeys no-panel no-env → empty (PHP)', phpEmpty.twelvedata === '' && phpEmpty.alphavantage === '');
writeKeys({ tiingo: 'cache-bust-1' });
ck('key store cache reloads on external write', dataKeys().tiingo === 'cache-bust-1');
ck('loadKeyStore mutation-safe copy', (() => { const a = loadKeyStore(); a.tiingo = 'HACK'; return loadKeyStore().tiingo === 'cache-bust-1'; })());
writeKeys({});
delete process.env.TWELVE_DATA_API_KEY;
delete process.env.TIINGO_API_KEY;
try { fs.unlinkSync(KEYF); } catch { /* cleanup */ }
// PHP রুট: key সংযোগ/মুছে ফেলা (অ্যাডমিন+CSRF)
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, body: { source: 'twelvedata', key: 'x' } });
ck('data/keys without CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, csrf, body: { source: 'bad', key: 'x' } });
ck('data/keys bad source → 400', r.status === 400);
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, csrf, body: { source: 'twelvedata', key: 'td-test-key' } });
ck('data/keys saves panel key', r.status === 200 && r.json.keyPresent === true && r.json.keySource === 'panel');
r = await req('/api/analysis/bot/data/config', { token });
ck('data/config shows panel keySource', r.status === 200 && r.json.keySource?.twelvedata === 'panel');
r = await req('/api/analysis/bot/data/keys/remove', { method: 'POST', token, csrf, body: { source: 'twelvedata' } });
ck('data/keys/remove clears panel key', r.status === 200 && r.json.keyPresent === false);
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, csrf, body: { source: 'tiingo', key: 'tiingo-test-key' } });
ck('data/keys saves tiingo panel key', r.status === 200 && r.json.keyPresent === true && r.json.keySource === 'panel');
r = await req('/api/analysis/bot/data/keys', { method: 'POST', token, csrf, body: { source: 'polygon', key: 'polygon-test-key' } });
ck('data/keys saves polygon panel key', r.status === 200 && r.json.keyPresent === true && r.json.keySource === 'panel');
r = await req('/api/analysis/bot/data/config', { token });
ck('data/config shows tiingo+polygon keyPresent', r.status === 200 && r.json.keyPresent.tiingo === true && r.json.keyPresent.polygon === true);
r = await req('/api/analysis/bot/data/keys/remove', { method: 'POST', token, csrf, body: { source: 'tiingo' } });
ck('data/keys/remove clears tiingo', r.status === 200 && r.json.keyPresent === false);
r = await req('/api/analysis/bot/data/keys/remove', { method: 'POST', token, csrf, body: { source: 'polygon' } });
ck('data/keys/remove clears polygon', r.status === 200 && r.json.keyPresent === false);

/* ==================== key ডায়াগনস্টিক (কোন key কাজ করছে না) ==================== */
console.log('--- data-source key test: interpret parity ---');
const interpCases: Array<[string, string, boolean, number, any]> = [
  ['twelvedata', 'k', true, 200, tdJson(cs80)],
  ['twelvedata', 'k', false, 401, { status: 'error', code: 401, message: 'apikey incorrect' }],
  ['alphavantage', 'k', true, 200, { Note: 'quota exceeded for the day' }],
  ['alphavantage', 'k', true, 200, { 'Error Message': 'Invalid API call' }],
  ['alphavantage', 'k', true, 200, avJson(cs80, '60min')],
  ['yahoo', '', true, 200, yahooJson(cs80)],
  ['yahoo', '', false, 404, { chart: { error: { code: 'Not Found', description: 'No data found' } } }],
  ['tiingo', 'k', true, 200, tiingoJson(cs80)],
  ['tiingo', 'k', false, 401, { detail: 'Invalid token' }],
  ['tiingo', '', true, 200, {}],
  ['polygon', 'k', true, 200, polygonJson(cs80)],
  ['polygon', 'k', false, 403, { status: 'ERROR', error: 'unknown API Key' }],
  ['polygon', '', true, 200, {}],
  ['evil', 'k', true, 200, {}],
  ['twelvedata', '', true, 200, {}],
  ['twelvedata', 'k', false, 500, null],
];
for (const [src, key, ok, status, json] of interpCases) {
  const nodeR = interpretDataSourceTest(src, key, ok, status, json);
  const phpR = await phpFn('tb_data_test_interpret', [src, key, ok, status, json]);
  ck('interpret parity: ' + src + '/' + status + '/' + (json && json.Note ? 'quota' : json && json.message ? 'err' : 'data'), eq(nodeR, phpR));
}
ck('interpret TD success ok', interpretDataSourceTest('twelvedata', 'k', true, 200, tdJson(cs80)).ok === true);
ck('interpret TD bad-key msg', interpretDataSourceTest('twelvedata', 'k', false, 401, { status: 'error', code: 401, message: 'apikey incorrect' }).apiMessage === 'apikey incorrect');
ck('interpret AV quota msg', String(interpretDataSourceTest('alphavantage', 'k', true, 200, { Note: 'quota exceeded' }).apiMessage).includes('quota'));
ck('interpret no-key', interpretDataSourceTest('twelvedata', '', true, 200, {}).keyPresent === false);
ck('interpret Tiingo success ok', interpretDataSourceTest('tiingo', 'k', true, 200, tiingoJson(cs80)).ok === true);
ck('interpret Tiingo bad-token msg', interpretDataSourceTest('tiingo', 'k', false, 401, { detail: 'Invalid token' }).apiMessage === 'Invalid token');
ck('interpret Polygon success ok', interpretDataSourceTest('polygon', 'k', true, 200, polygonJson(cs80)).ok === true);
ck('interpret Polygon bad-key msg', String(interpretDataSourceTest('polygon', 'k', false, 403, { status: 'ERROR', error: 'unknown API Key' }).apiMessage).includes('unknown API Key'));
ck('interpret Tiingo no-key', interpretDataSourceTest('tiingo', '', true, 200, {}).keyPresent === false);
ck('interpret Polygon no-key', interpretDataSourceTest('polygon', '', true, 200, {}).keyPresent === false);
// Node testDataSource with mock transport (নেটওয়ার্ক ছাড়া)
const mockOk: Transport = async () => ({ ok: true, status: 200, json: tdJson(cs80), text: '' });
const mockErr: Transport = async () => ({ ok: false, status: 401, json: { status: 'error', code: 401, message: 'bad key' }, text: '' });
ck('testDataSource mock ok', (await testDataSource('twelvedata', 'k', mockOk, BASE)).ok === true);
ck('testDataSource mock err', (await testDataSource('twelvedata', 'k', mockErr, BASE)).apiMessage === 'bad key');
ck('testDataSource no-key short-circuit', (await testDataSource('twelvedata', '', mockOk, BASE)).keyPresent === false);
const mockTiingo: Transport = async (url) => ({ ok: true, status: 200, json: url.includes('tiingo') ? tiingoJson(cs80) : null, text: '' });
const mockPolygon: Transport = async (url) => ({ ok: true, status: 200, json: url.includes('polygon') ? polygonJson(cs80) : null, text: '' });
ck('testDataSource Tiingo mock ok', (await testDataSource('tiingo', 'k', mockTiingo, BASE)).ok === true);
ck('testDataSource Polygon mock ok', (await testDataSource('polygon', 'k', mockPolygon, BASE)).ok === true);
ck('testDataSource Tiingo no-key short-circuit', (await testDataSource('tiingo', '', mockTiingo, BASE)).keyPresent === false);
ck('testDataSource Polygon no-key short-circuit', (await testDataSource('polygon', '', mockPolygon, BASE)).keyPresent === false);
ck('polygon diagnostic probes daily (EOD) bars', await (async () => { let u = ''; const tr: Transport = async (url) => { u = url; return { ok: false, status: 0, json: null, text: '' }; }; await testDataSource('polygon', 'k', tr, BASE); return u.includes('/range/1/day/'); })());
// PHP রুট: data/test
r = await req('/api/analysis/bot/data/test?source=twelvedata');
ck('data/test gated 401', r.status === 401);
r = await req('/api/analysis/bot/data/test?source=evil', { token });
ck('data/test bad source → 400', r.status === 400);
r = await req('/api/analysis/bot/data/test?source=twelvedata', { token });
ck('data/test no-key → keyPresent false', r.status === 200 && r.json.keyPresent === false && r.json.ok === false);
r = await req('/api/analysis/bot/data/test?source=tiingo', { token });
ck('data/test tiingo accepted (no-key)', r.status === 200 && r.json.source === 'tiingo' && r.json.keyPresent === false);
r = await req('/api/analysis/bot/data/test?source=polygon', { token });
ck('data/test polygon accepted (no-key)', r.status === 200 && r.json.source === 'polygon' && r.json.keyPresent === false);
// PHP রুট: ai/providers/:id/test
r = await req('/api/analysis/bot/ai/providers/openrouter/test', { method: 'POST' });
ck('ai provider test gated 401', r.status === 401);
r = await req('/api/analysis/bot/ai/providers/openrouter/test', { method: 'POST', token });
ck('ai provider test no CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/ai/providers/openrouter/test', { method: 'POST', token, csrf });
ck('ai provider test no-key → keyPresent false', r.status === 200 && r.json.keyPresent === false && r.json.ok === false);
r = await req('/api/analysis/bot/ai/providers/nope/test', { method: 'POST', token, csrf });
ck('ai provider test unknown → 404', r.status === 404);

console.log('--- cPanel backtest replay and liquidity observations ---');
const bar = (open: number, high: number, low: number, close: number, time = 0) => ({ time, open, high, low, close, volume: 1 });
const replay = (bars: any[], side = 'BUY', entry = 100, stop = 90, tp = 120, spread = 1) => phpAnalysisFn('tb_backtest_replay', [bars, 0, bars.length - 1, side, entry, stop, tp, spread]);
let sim = await replay([bar(100, 101, 99, 100), bar(101, 102, 99, 101), bar(101, 121, 100, 120)]);
ck('replay charges estimated spread once', sim.status === 'filled' && sim.reason === 'target' && Math.abs(sim.netR - 1.9) < 1e-9, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(100, 121, 89, 100)]);
ck('same-candle stop wins over target', sim.reason === 'stop' && Math.abs(sim.netR + 1.1) < 1e-9, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(100, 121, 99, 110)]);
ck('entry-candle target not assumed after fill', sim.reason === 'horizon' && Math.abs(sim.netR - 0.9) < 1e-9, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(105, 108, 101, 106)]);
ck('unfilled order excluded and reserves horizon', sim.status === 'unfilled' && sim.exitIndex === 1, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(85, 101, 84, 92)]);
ck('gap through stop uses adverse open', sim.reason === 'stop' && Math.abs(sim.netR + 1.6) < 1e-9, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(100, 101, 98, 99), bar(99, 100, 79, 80)], 'SELL', 100, 110, 80, 1);
ck('sell outcome and spread are symmetric', sim.reason === 'target' && Math.abs(sim.netR - 1.9) < 1e-9, JSON.stringify(sim));
sim = await replay([bar(100, 101, 99, 100), bar(100, 101, 99, 100)], 'BUY', 100, 110, 120, 1);
ck('invalid stop geometry is rejected', sim.status === 'invalid');
const gapReplay = await phpAnalysisFn('tb_backtest_replay', [[bar(100, 101, 99, 100, 1000), bar(100, 101, 99, 100, 4000)], 0, 1, 'BUY', 100, 90, 120, 1, 1000]);
ck('backtest refuses to score missing candle interval', gapReplay.status === 'data_gap', JSON.stringify(gapReplay));
const tfObs = 3600000, obsBase = Date.UTC(2023, 10, 20, 0);
const obsBars = Array.from({ length: 20 }, (_, i) => bar(100, 101, 99, 100.2, obsBase + i * tfObs));
const rejectHigh = [...obsBars, bar(100.9, 102, 99.9, 100.4, obsBase + 20 * tfObs)];
const observe = (bars: any[], now: number) => phpAnalysisFn('tb_liquidity_observation', [bars, tfObs, 2, now]);
let obs = await observe(rejectHigh, obsBase + 21 * tfObs);
ck('sweep uses previous highs and a fully closed rejection candle', obs.status === 'HIGH_REJECTION' && obs.priorHigh === 101 && obs.lookback === 20 && obs.candleAt === obsBase + 20 * tfObs, JSON.stringify(obs));
obs = await observe([...obsBars, bar(99.1, 100.1, 98, 99.6, obsBase + 20 * tfObs)], obsBase + 21 * tfObs);
ck('sweep low rejection detected', obs.status === 'LOW_REJECTION', JSON.stringify(obs));
obs = await observe([...obsBars, bar(100, 102, 98, 100, obsBase + 20 * tfObs)], obsBase + 21 * tfObs);
ck('two-sided breach reported ambiguous', obs.status === 'AMBIGUOUS', JSON.stringify(obs));
ck('open candle cannot leak into observation', await observe(rejectHigh, obsBase + 20 * tfObs + 1000) === null);
const gapObs = rejectHigh.map((c, i) => i === 10 ? { ...c, time: c.time + 10 } : c);
ck('missing or irregular candle intervals prevent observation', await observe(gapObs, obsBase + 21 * tfObs) === null);

console.log('--- market analysis panel safety + PHP parity ---');
const panelSnap: any = { price: 1.08, changePct: 0, rsi: 55.25, macd: null, macdSignal: null, macdHist: null, macdHistPrev: null, ema20: 1.07, ema50: null, ema200: null, atr: 0.01, bbUpper: null, bbMiddle: null, bbLower: null, adx: null, plusDI: null, minusDI: null, volumeRatio: null, bbWidthPct: null, stochK: null, stochD: null, vwap: null, supertrend: null, donchian: null, pivots: null, fib: null, levels: [], htf: null };
const panelFallback: any = { signal: 'BUY', confidence: 'medium', score: 80, entryLow: 1.079, entryHigh: 1.081, stopLoss: 1.06, takeProfit1: 1.12, takeProfit2: 1.14, riskReward: 2, rr2: 3, reasonEn: 'Rule reason', reasonBn: 'রুলের কারণ', plainEn: 'Entry (, medium confidence)', plainBn: 'এন্ট্রি (আস্থা মাঝারি)', factors: [] };
for (const [text, expected] of [['Price 1.08000 RSI 55.25 EMA20', true], ['দর ১.০৮০০০ ও RSI ৫৫.২৫', true], ['Price 1.08500', false], ['RSI 61', false], ['RSI -55.25', false], ['EMA20 trend', true], ['No numbers in this explanation', true]] as Array<[string, boolean]>) {
  const node = aiNumbersAllowed(text, panelSnap, panelFallback);
  const mirror = await phpAnalysisFn('tb_ai_numbers_allowed', [text, panelSnap, panelFallback]);
  ck('panel number guard ' + text, node === expected && node === mirror, JSON.stringify({ node, mirror }));
}
const panelVotes = [{ provider: 'groq', model: 'a', signal: 'BUY', confidence: 'high', reasonEn: 'A sufficiently clear explanation.', reasonBn: 'পর্যাপ্ত বিশদ বাংলা কারণ এখানে লেখা আছে।' }, { provider: 'gemini', model: 'b', signal: 'BUY', confidence: 'high', reasonEn: 'A sufficiently clear explanation.', reasonBn: 'পর্যাপ্ত বিশদ বাংলা কারণ এখানে লেখা আছে।' }];
const consensus = aiConsensusApply(panelVotes as any, panelFallback, 6);
const pConsensus = await phpAnalysisFn('tb_ai_consensus_apply', [panelVotes, panelFallback, 6]);
ck('panel cannot raise risk-capped confidence', consensus.suggestion.confidence === 'medium' && pConsensus.suggestion.confidence === 'medium' && consensus.panel.applied === false && pConsensus.panel.applied === false);
const cacheProviders = [{ id: 'groq', model: 'm' }, { id: 'gemini', model: 'g' }];
const cacheA = aiPanelCacheKey('price 1.08', cacheProviders);
ck('panel cache key Node/PHP parity', cacheA === await phpAnalysisFn('tb_ai_panel_cache_key', ['price 1.08', cacheProviders]));
ck('panel cache invalidates changed price and provider', cacheA !== aiPanelCacheKey('price 1.09', cacheProviders) && cacheA !== aiPanelCacheKey('price 1.08', cacheProviders.slice(0, 1)) && cacheA === aiPanelCacheKey('price 1.08', [...cacheProviders].reverse()));
for (const [data, verdict, quality, expected] of [
  ['live', 'OK', { freshness: 'FRESH', marketClosed: false }, true],
  ['simulated', 'OK', { freshness: 'FRESH', marketClosed: false }, false],
  ['live', 'MISMATCH', { freshness: 'FRESH', marketClosed: false }, false],
  ['live', 'YAHOO_TF_BLOCK', { freshness: 'FRESH', marketClosed: false }, false],
  ['live', 'OK', { freshness: 'STALE', marketClosed: false }, false],
  ['live', 'OK', { freshness: 'UNKNOWN', marketClosed: false }, false],
  ['live', 'OK', { freshness: 'FRESH' }, false],
  ['live', 'OK', { freshness: 'DELAYED', marketClosed: false }, true],
  ['live', 'OK', { freshness: 'FRESH', marketClosed: true }, false],
  ['live', 'OK', null, false],
] as Array<[string, string, any, boolean]>) {
  const node = aiPanelDataEligible(data, verdict, quality);
  ck('panel data gate ' + data + '/' + verdict + '/' + (quality?.freshness || 'none') + '/' + !!quality?.marketClosed, node === expected && node === await phpAnalysisFn('tb_ai_panel_data_eligible', [data, verdict, quality]));
}
const testProviders: any[] = [{ id: 'openrouter', enabled: true, freeRule: 'zero-price', approvedFreeModels: [] }, { id: 'gemini', enabled: true, freeRule: 'declared', approvedFreeModels: ['approved-free'] }];
const testRegistry: any = { version: 1, updatedAt: 0, models: [{ id: 'openrouter::zero:free', providerId: 'openrouter', modelId: 'zero:free', free: true, status: 'active', removedAt: 0 }] };
for (const [id, model, disabled, expected] of [['openrouter', 'zero:free', [], true], ['openrouter', 'paid:model', [], false], ['gemini', 'approved-free', [], true], ['gemini', 'paid-model', [], false], ['gemini', 'approved-free', ['gemini::approved-free'], false]] as Array<[string, string, string[], boolean]>) {
  const node = panelModelAllowed(id, model, testProviders, testRegistry, disabled);
  ck('panel free/model disable guard ' + id + '/' + model + '/' + disabled.length, node === expected && node === await phpAnalysisFn('tb_panel_model_allowed', [id, model, testProviders, testRegistry, disabled]));
}

console.log('--- single key store → analysis AI panel + bot data + AI chat (integration) ---');
delete process.env.GEMINI_API_KEY; delete process.env.OPENROUTER_API_KEY; delete process.env.GROQ_API_KEY;
writeKeys({ gemini: 'panel-gem', openrouter: 'panel-or', groq: 'panel-groq', tiingo: 'panel-tiingo' });
const registryFile = 'forex-bot-models.json';
const previousRegistry = fs.existsSync(registryFile) ? fs.readFileSync(registryFile) : null;
const openRouterModel = { id: 'openrouter::fixture-model:free', providerId: 'openrouter', modelId: 'fixture-model:free', name: 'fixture', tags: [], status: 'active', free: true, lastTestAt: 0, lastTestOk: true, avgMs: 0, failStreak: 0, cooldownUntil: 0, addedAt: 0, removedAt: 0 };
const seededRegistry = JSON.stringify({ version: 1, updatedAt: 0, models: [openRouterModel] });
fs.writeFileSync(registryFile, seededRegistry); php.writeFile('/www/forex-bot-models.json', seededRegistry);
const aiIds = configuredAiProviders().map(p => p.id).sort();
ck('analysis AI panel sees panel keys (Node)', aiIds.join(',') === 'gemini,groq,openrouter');
const phpAi = await phpAnalysisFn('tb_ai_providers', []);
ck('analysis AI panel ids parity', phpAi.map((p: any) => p.id).sort().join(',') === aiIds.join(','));
ck('panel selects alternate discovered free model on both backends', configuredAiProviders().find(p => p.id === 'openrouter')?.model === 'fixture-model:free' && phpAi.find((p: any) => p.id === 'openrouter')?.model === 'fixture-model:free');
const panelPhpCode = `<?php
require_once '/www/api-analysis-fns.php';
function panel_mock_post($url,$headers,$body,$timeout) {
  $GLOBALS['panelCalls']++;
  $v = json_encode(['signal'=>'NEUTRAL','confidence'=>'low','reasonEn'=>'The available indicators are currently mixed and unclear.','reasonBn'=>'বর্তমান ইন্ডিকেটর মিশ্র এবং স্পষ্ট সংকেত দেখা যাচ্ছে না।'], JSON_UNESCAPED_UNICODE);
  if (strpos($url, 'generativelanguage') !== false) return ['candidates'=>[['content'=>['parts'=>[['text'=>$v]]]]]];
  return ['choices'=>[['message'=>['content'=>$v]]]];
}
$bars = json_decode('${JSON.stringify(ctxGood.candles)}', true);
$asset = null; foreach (tb_assets() as $a) if ($a['id'] === 'eur-usd') $asset = $a;
$snap = tb_build_snapshot($bars, 5, null, null);
$fb = tb_rule_suggestion($asset, $snap, $bars, null, '1h');
$votes = [['provider'=>'gemini','model'=>'gemini-2.5-flash','signal'=>'NEUTRAL','confidence'=>'low','reasonEn'=>'The available indicators are currently mixed and unclear.','reasonBn'=>'বর্তমান ইন্ডিকেটর মিশ্র এবং স্পষ্ট সংকেত দেখা যাচ্ছে না।']];
$providers = tb_ai_providers(); $prompt = tb_build_independent_prompt($asset, '1h', $snap, $bars, $fb);
$key = tb_ai_panel_cache_key($prompt, $providers);
$cached = ['key'=>$key,'at'=>tb_now_ms(),'panel'=>['votes'=>$votes]];
$GLOBALS['panelCalls']=0; $first=tb_run_ai_panel($asset,'1h',$snap,$bars,$fb,'panel_mock_post',$cached); $firstCalls=$GLOBALS['panelCalls'];
$snap['price'] += 0.001; $GLOBALS['panelCalls']=0;
$second=tb_run_ai_panel($asset,'1h',$snap,$bars,$fb,'panel_mock_post',$cached);
echo json_encode(['firstCalls'=>$firstCalls,'firstEngine'=>$first['engine'],'secondCalls'=>$GLOBALS['panelCalls'],'secondEngine'=>$second['engine']], JSON_UNESCAPED_UNICODE);`;
const panelPhp = JSON.parse((await php.run({ code: panelPhpCode })).text);
ck('PHP panel reuses only matching prompt cache', panelPhp.firstCalls === 0 && panelPhp.firstEngine === 'ai', JSON.stringify(panelPhp));
ck('PHP panel refreshes cache when data changes', panelPhp.secondCalls > 0 && panelPhp.secondEngine === 'ai', JSON.stringify(panelPhp));

ck('analysis AI panel uses panel key (PHP)', phpAi.find((p: any) => p.id === 'gemini').key === 'panel-gem');
process.env.OPENROUTER_MODEL = 'paid-model';
ck('paid panel model override is excluded', !configuredAiProviders().some(p => p.id === 'openrouter'));
delete process.env.OPENROUTER_MODEL;
if (previousRegistry) fs.writeFileSync(registryFile, previousRegistry); else fs.unlinkSync(registryFile);

ck('bot data reads same store', dataKeys().tiingo === 'panel-tiingo');
ck('AI chat store reads same key', loadKeyStore().gemini === 'panel-gem');
writeKeys({});
ck('analysis AI panel empty without keys (Node)', configuredAiProviders().length === 0);
ck('analysis AI panel empty without keys (PHP)', (await phpAnalysisFn('tb_ai_providers', [])).length === 0);

console.log('--- provider budgets (persisted + tiingo daily cap) ---');
try { fs.unlinkSync('market-analysis-budgets.json'); } catch { /* fresh */ }
ck('tiingo daily cap 900 fresh', providerBudgetRemaining('tiingo_daily') === 900);
providerBudgetConsume('tiingo_daily', 3);
ck('tiingo daily consume → 897', providerBudgetRemaining('tiingo_daily') === 897);
ck('budget persisted to file', fs.existsSync('market-analysis-budgets.json') && JSON.parse(fs.readFileSync('market-analysis-budgets.json', 'utf-8')).tiingo_daily.used === 3);
ck('unknown provider budget infinite', providerBudgetRemaining('nope') === Infinity);
ck('tiingo hourly cap 45', providerBudgetRemaining('tiingo') === 45);
try { fs.unlinkSync('market-analysis-budgets.json'); } catch { /* cleanup */ }


console.log('--- PHP research route with mocked model and data ---');
// Isolated wasm filesystem only: instrument the HTTP transport and seed a free model.
const mockEngine = fs.readFileSync('public/ai-providers-engine.php', 'utf8').replace('<?php', `<?php
function tb_ai_http($url,$method,$headers,$body,$timeoutMs=null) {
  file_put_contents('/www/research-model-call.json', $body);
  return ['ok'=>true,'status'=>200,'json'=>['choices'=>[['message'=>['content'=>'পরীক্ষা: এখন ট্রেড নয়।']]]],'text'=>''];
}`);
php.writeFile('/www/ai-providers-engine.php', mockEngine);
const mockModel = { id: 'openrouter::research-free', providerId: 'openrouter', modelId: 'research-free', name: 'research-free', tags: ['big'], status: 'active', free: true, lastTestAt: 0, lastTestOk: true, avgMs: 0, failStreak: 0, cooldownUntil: 0, addedAt: 0, removedAt: 0 };
php.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, updatedAt: 0, models: [mockModel] }));
php.writeFile('/www/.tradebd-ai-keys.php', `<?php exit; ?>\n${JSON.stringify({ version: 1, keys: { openrouter: 'mock-key' } })}`);
php.writeFile('/www/forex-bot-ai-settings.json', JSON.stringify({ secondOpinion: false }));
let researchReq = await req('/api/analysis/bot/chat', { method: 'POST', body: { question: 'test', pair: 'EUR/USD', tf: '1h', research: true } });
ck('research requires admin', researchReq.status === 401);
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, body: { question: 'test', pair: 'EUR/USD', tf: '1h', research: true } });
ck('research requires CSRF', researchReq.status === 403);
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', research: true } });
ck('research requires pair and timeframe', researchReq.status === 400);
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'UNKNOWN', tf: '1h', research: true } });
let wasCalled = false; try { php.readFileAsText('/www/research-model-call.json'); wasCalled = true; } catch {}
ck('research refuses invalid data before model call', researchReq.status === 422 && researchReq.json.marketVerdict === 'NO_DATA' && !wasCalled);
const seeded = { ...ctxGood, fetchedAt: Date.now(), cached: false };
const badSeed = { ...seeded, candles: [...seeded.candles.slice(0, -1), { ...seeded.candles[79], time: seeded.fetchedAt + 60001 }] };
php.writeFile('/www/.tradebd-forex-data.php', `<?php exit; ?>\n${JSON.stringify({ version: 1, entries: { 'EUR/USD|1h': { ctx: badSeed, at: Date.now() } } })}`);
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'EUR/USD', tf: '1h', research: true } });
ck('invalid evidence is never presented as OK', researchReq.status === 422 && researchReq.json.marketVerdict === 'INVALID');
php.writeFile('/www/.tradebd-forex-data.php', `<?php exit; ?>\n${JSON.stringify({ version: 1, entries: { 'EUR/USD|1h': { ctx: seeded, at: Date.now() } } })}`);
php.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, models: [{ ...mockModel, free: false }] }));
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'EUR/USD', tf: '1h', research: true } });
wasCalled = false; try { php.readFileAsText('/www/research-model-call.json'); wasCalled = true; } catch {}
ck('research refuses unapproved model even with accepted data', researchReq.json.status === 'error' && !wasCalled);
php.writeFile('/www/forex-bot-models.json', JSON.stringify({ version: 1, models: [mockModel] }));
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'EUR/USD', tf: '1h', research: true } });
let sent: any = null; try { sent = JSON.parse(php.readFileAsText('/www/research-model-call.json')); } catch {}
ck('research accepted data reaches mocked free model', researchReq.status === 200 && researchReq.json.status === 'success' && researchReq.json.answer.includes('এখন ট্রেড নয়'), JSON.stringify(researchReq.json));
ck('research returns server evidence', researchReq.json.researchEvidence?.source === 'yahoo' && researchReq.json.researchEvidence?.sourceCount === 1 && researchReq.json.researchEvidence?.bars === 80 && researchReq.json.researchEvidence?.cached === true);
ck('research passes grounded summary and specialist perspectives', !!sent && sent.messages[0].content.includes('রিসার্চ মোড') && sent.messages[1].content.includes('ইন্ডিকেটর'));
ck('research response never exposes key', !researchReq.text.includes('mock-key'));
ck('research model usage counted', JSON.parse(php.readFileAsText('/www/forex-bot-ai-usage.json')).providers.openrouter.dayCount === 1);
for (let i = 0; i < 2; i++) researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'UNKNOWN', tf: '1h', research: true } });
researchReq = await req('/api/analysis/bot/chat', { method: 'POST', token, csrf, body: { question: 'test', pair: 'UNKNOWN', tf: '1h', research: true } });
ck('research requests rate limited', researchReq.status === 429 && !!researchReq.json.disclaimer);


console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

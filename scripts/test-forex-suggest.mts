/**
 * ফরেক্স বট সাজেশন ইঞ্জিন টেস্ট (§৮)।
 * চালাতে: npx tsx scripts/test-forex-suggest.mts
 * - শুদ্ধ ফাংশনের Node↔PHP প্যারিটি (লট/RR/পিপ/স্কোর/ব্লক/কার্ড/বাছাই)
 * - স্কোর কখনো win% নয়; লট সূত্র; থ্রেশহোল্ড; সেরা ৩ + মেলেনি; হুবহু ফুটার
 * - PHP রুট (অ্যাডমিন গেট, CSRF, no-network ⇒ কোনো বানানো কার্ড নয়)
 */
import { PHP, PHPRequestHandler } from '@php-wasm/universal';
import { loadNodeRuntime } from '@php-wasm/node';
import fs from 'fs';
import {
  normalizeSuggestSettings, DEFAULT_SUGGEST_SETTINGS, calcLot, riskAmountOf, calcRR, pipsBetween,
  ruleMatchScore, suggestBlocks, buildSuggestCard, pickTopCards, SUGGEST_FOOTER_BN, spreadAssessment,
  type SuggestCard, type BlockInput, type CardInput,
} from '../server-forex-suggest';
import { findAssetBySymbol } from '../server-analysis';

let pass = 0, fail = 0;
const ck = (n: string, c: boolean, x = '') => { c ? (pass++, console.log('  PASS  ' + n)) : (fail++, console.log('  FAIL  ' + n + ' ' + x)); };
const canon = (x: any): any => { if (Array.isArray(x)) return x.map(canon); if (x && typeof x === 'object') { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = canon(x[k]); return o; } return x; };
const eq = (a: any, b: any) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

const runtime = await loadNodeRuntime('8.3', { emscriptenOptions: { processId: 1 } });
const php = new PHP(runtime); php.mkdir('/www');
for (const f of ['api-analysis.php', 'analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php']) php.writeFile('/www/' + f, fs.readFileSync('public/' + f, 'utf8'));
php.writeFile('/www/providers.json', fs.readFileSync('providers.json', 'utf8'));
const phpFn = async (fn: string, args: any[]) => {
  const aj = JSON.stringify(args).replace(/'/g, "\\'");
  const r = await php.run({ code: `<?php if(!defined('TB_ANALYSIS_API'))define('TB_ANALYSIS_API',true);require_once '/www/analysis-engine.php';require_once '/www/forex-data-engine.php';require_once '/www/forex-suggest-engine.php';$a=json_decode('${aj}',true);echo json_encode(${fn}(...$a),JSON_UNESCAPED_UNICODE);` });
  return JSON.parse(r.text);
};

console.log('--- settings parity ---');
ck('defaults parity', eq(DEFAULT_SUGGEST_SETTINGS, await phpFn('tb_suggest_defaults', [])));
ck('normalize parity', eq(normalizeSuggestSettings({ balance: 5000, riskPct: 1.5, threshold: 85, style: 'swing' }), await phpFn('tb_suggest_normalize', [{ balance: 5000, riskPct: 1.5, threshold: 85, style: 'swing' }])));
ck('riskPct clamped to 2', normalizeSuggestSettings({ riskPct: 9 }).riskPct === 2);
ck('maxCards clamped to 3', normalizeSuggestSettings({ maxCards: 9 }).maxCards === 3);
ck('threshold default 80', normalizeSuggestSettings({}).threshold === 80);
ck('bad style → intraday', normalizeSuggestSettings({ style: 'yolo' }).style === 'intraday');

console.log('--- lot / RR / pips / score math parity ---');
ck('calcLot parity', eq(calcLot(1000, 1, 20, 10), await phpFn('tb_suggest_lot', [1000, 1, 20, 10])));
ck('lot formula (1000×1%)÷(20×10)=0.05', calcLot(1000, 1, 20, 10) === 0.05);
ck('lot below broker minimum is not forced above budget', calcLot(10, 0.1, 500, 10) === null && await phpFn('tb_suggest_lot', [10, 0.1, 500, 10]) === null);
ck('lot null when no SL', calcLot(1000, 1, 0, 10) === null);
ck('lot floors — never above risk budget (0.1666→0.16)', calcLot(1000, 1, 6, 10) === 0.16);
ck('lot floor parity', eq(calcLot(1000, 1, 6, 10), await phpFn('tb_suggest_lot', [1000, 1, 6, 10])));
ck('floored lot risk ≤ budget', calcLot(1000, 1, 6, 10)! * 6 * 10 <= 10);
ck('zero or negative risk never yields a lot', calcLot(1000, 0, 20, 10) === null && calcLot(1000, -1, 20, 10) === null && await phpFn('tb_suggest_lot', [1000, 0, 20, 10]) === null);
ck('unrounded stop distance prevents sizing above budget', calcLot(1000, 1, 10.04, 10) === 0.09 && calcLot(1000, 1, 10.04, 10) === await phpFn('tb_suggest_lot', [1000, 1, 10.04, 10]));

console.log('--- spread assessment parity (§৮ spread block now live) ---');
const eurA = findAssetBySymbol('EUR/USD')!; const goldA = findAssetBySymbol('XAU/USD')!;
ck('spread EUR open parity', eq(spreadAssessment(eurA, 1.08, 'OPEN'), await phpFn('tb_suggest_spread', [eurA, 1.08, 'OPEN'])));
ck('spread EUR rollover parity', eq(spreadAssessment(eurA, 1.08, 'ROLLOVER'), await phpFn('tb_suggest_spread', [eurA, 1.08, 'ROLLOVER'])));
ck('spread gold open parity', eq(spreadAssessment(goldA, 2400, 'OPEN'), await phpFn('tb_suggest_spread', [goldA, 2400, 'OPEN'])));
ck('spread gold rollover parity', eq(spreadAssessment(goldA, 2400, 'ROLLOVER'), await phpFn('tb_suggest_spread', [goldA, 2400, 'ROLLOVER'])));
ck('rollover spread blocks major', spreadAssessment(eurA, 1.08, 'ROLLOVER').spreadPips > spreadAssessment(eurA, 1.08, 'ROLLOVER').maxSpreadPips);
ck('open spread passes major', spreadAssessment(eurA, 1.08, 'OPEN').spreadPips <= spreadAssessment(eurA, 1.08, 'OPEN').maxSpreadPips);
ck('open spread passes gold', spreadAssessment(goldA, 2400, 'OPEN').spreadPips <= spreadAssessment(goldA, 2400, 'OPEN').maxSpreadPips);
ck('riskAmountOf parity', eq(riskAmountOf(1000, 1), await phpFn('tb_suggest_risk_amount', [1000, 1])));
ck('riskAmount 1% of 1000 = 10', riskAmountOf(1000, 1) === 10);
ck('calcRR parity', eq(calcRR(1.1000, 1.0950, 1.1100), await phpFn('tb_suggest_rr', [1.1000, 1.0950, 1.1100])));
ck('RR = 2', calcRR(1.1000, 1.0950, 1.1100) === 2);
ck('calcRR null when entry=SL', calcRR(1.1, 1.1, 1.2) === null);
ck('pipsBetween parity', eq(pipsBetween(1.1000, 1.0950, 0.0001), await phpFn('tb_suggest_pips', [1.1000, 1.0950, 0.0001])));
ck('50 pips', pipsBetween(1.1000, 1.0950, 0.0001) === 50);
ck('JPY pips', pipsBetween(151.50, 151.00, 0.01) === 50);
ck('ruleMatchScore parity', eq(ruleMatchScore(4, 5), await phpFn('tb_suggest_score', [4, 5])));
ck('score 4/5 = 80 (rule-match, not win%)', ruleMatchScore(4, 5) === 80);
ck('score 0 when no rules', ruleMatchScore(0, 0) === 0);

console.log('--- blocks parity ---');
const baseBlock: BlockInput = { dataOk: true, newsActive: false, score: 85, threshold: 80, hasSL: true, openSameBase: 0, maxOpenSameBase: 2, tradesToday: 0, maxTradesPerDay: 3, tradesWeek: 0, maxTradesPerWeek: 10, lossStreak: 0, lossStreakStop: 3 };
ck('no blocks when all good', suggestBlocks(baseBlock).length === 0);
ck('blocks parity (all triggers)', eq(suggestBlocks({ ...baseBlock, dataOk: false, newsActive: true, score: 50, hasSL: false, openSameBase: 2, tradesToday: 3, tradesWeek: 10, lossStreak: 3 }), await phpFn('tb_suggest_blocks', [{ ...baseBlock, dataOk: false, newsActive: true, score: 50, hasSL: false, openSameBase: 2, tradesToday: 3, tradesWeek: 10, lossStreak: 3 }])));
ck('data block', suggestBlocks({ ...baseBlock, dataOk: false }).some(x => x.includes('ডেটা যাচাই')));
ck('news block', suggestBlocks({ ...baseBlock, newsActive: true }).some(x => x.includes('খবর')));
ck('score<threshold block', suggestBlocks({ ...baseBlock, score: 50 }).some(x => x.includes('থ্রেশহোল্ড')));
ck('no-SL block', suggestBlocks({ ...baseBlock, hasSL: false }).some(x => x.includes('স্টপ-লস নেই')));
const noLot = { ...baseBlock, hasSafeLot: false };
ck('undersized risk budget blocks card in Node and PHP', suggestBlocks(noLot).some(x => x.includes('ন্যূনতম লট')) && eq(suggestBlocks(noLot), await phpFn('tb_suggest_blocks', [noLot])));
ck('same-base block', suggestBlocks({ ...baseBlock, openSameBase: 2 }).some(x => x.includes('একই বেস')));
ck('daily cap block', suggestBlocks({ ...baseBlock, tradesToday: 3 }).some(x => x.includes('দৈনিক')));
ck('weekly cap block', suggestBlocks({ ...baseBlock, tradesWeek: 10 }).some(x => x.includes('সাপ্তাহিক')));
ck('3-loss stop block', suggestBlocks({ ...baseBlock, lossStreak: 3 }).some(x => x.includes('লস')));
ck('spread block', suggestBlocks({ ...baseBlock, spreadPips: 5, maxSpreadPips: 2 }).some(x => x.includes('স্প্রেড')));

console.log('--- card parity + footer ---');
const cardInp: CardInput = { pair: 'EUR/USD', direction: 'BUY', tf: '1h', score: 85, entry: 1.1000, slPrice: 1.0950, slPips: 50, tp1: 1.1100, tp2: 1.1150, rr: 2, lot: 0.02, riskAmount: 10, matched: ['ট্রেন্ড', 'EMA'], unmatched: ['ADX'], blockReasons: [], digits: 5 };
const card = buildSuggestCard(cardInp);
ck('buildSuggestCard parity', eq(card, await phpFn('tb_suggest_card', [cardInp])));
ck('footer exact', card.footerBn === SUGGEST_FOOTER_BN && card.footerBn === 'এটি আর্থিক পরামর্শ নয়। কোনো লাভের নিশ্চয়তা নেই। স্টপ-লস ছাড়া ট্রেড করবেন না। আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।');
ck('card not blocked', card.blocked === false);
ck('invalidation mentions SL', card.invalidationBn.includes('1.09500') && card.invalidationBn.includes('সরাবেন'));
const blockedCard = buildSuggestCard({ ...cardInp, blockReasons: ['ডেটা যাচাই হয়নি — এখন ট্রেড নয়'] });
ck('blocked card parity', eq(blockedCard, await phpFn('tb_suggest_card', [{ ...cardInp, blockReasons: ['ডেটা যাচাই হয়নি — এখন ট্রেড নয়'] }])));
ck('blocked card warning', blockedCard.blocked === true && blockedCard.warningBn.includes('এখন ট্রেড নয়'));

console.log('--- pick top cards parity ---');
const mk = (pair: string, score: number, blocked = false, rr = 2): SuggestCard => buildSuggestCard({ ...cardInp, pair, score, rr, blockReasons: blocked ? ['x'] : [] });
const cards = [mk('EUR/USD', 90), mk('GBP/USD', 85), mk('USD/JPY', 82), mk('AUD/USD', 70), mk('USD/CAD', 95, true)];
const picked = pickTopCards(cards, 80, 3);
ck('pickTopCards parity', eq(picked, await phpFn('tb_suggest_pick', [cards, 80, 3])));
ck('top 3 by score, eligible only', picked.cards.length === 3 && picked.cards[0].pair === 'EUR/USD' && picked.cards[1].pair === 'GBP/USD' && picked.cards[2].pair === 'USD/JPY');
ck('below-threshold + blocked rejected', picked.rejected.some(c => c.pair === 'AUD/USD') && picked.rejected.some(c => c.pair === 'USD/CAD'));
ck('never more than 3', pickTopCards(cards, 50, 3).cards.length <= 3);
const unsorted = [mk('low', 81), mk('tie-low-rr', 92, false, 1.5), mk('best', 96), mk('tie-high-rr', 92, false, 1.8)];
const sortedResult = pickTopCards(unsorted, 80, 3);
ck('PHP ranks unsorted cards and fractional RR ties correctly', eq(sortedResult, await phpFn('tb_suggest_pick', [unsorted, 80, 3])) && sortedResult.cards.map(c => c.pair).join(',') === 'best,tie-high-rr,tie-low-rr');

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
let r = await req('/api/analysis/bot/suggest/defaults');
ck('suggest/defaults gated 401', r.status === 401);
const login = await req('/api/analysis/auth/login', { method: 'POST', body: { password: 'Tradebd@2026' } });
const token = login.json?.token; const csrf = login.json?.csrfToken;
r = await req('/api/analysis/bot/suggest/defaults', { token });
ck('suggest/defaults returns defaults+footer', r.status === 200 && r.json.defaults.threshold === 80 && r.json.footerBn === SUGGEST_FOOTER_BN);
r = await req('/api/analysis/bot/suggest', { method: 'POST', token, body: { tf: '1h' } });
ck('suggest without CSRF → 403', r.status === 403);
r = await req('/api/analysis/bot/suggest', { method: 'POST', token, csrf, body: { tf: 'bad' } });
ck('suggest bad tf → 400', r.status === 400);
r = await req('/api/analysis/bot/suggest', { method: 'POST', token, csrf, body: { tf: '1h', pairs: ['EUR/USD'], settings: { balance: 1000, riskPct: 1 } } });
ck('suggest no-network → no fabricated cards', r.status === 200 && Array.isArray(r.json.cards) && r.json.cards.every((c: any) => c.footerBn === SUGGEST_FOOTER_BN));
ck('suggest returns scanned+rejected', r.status === 200 && typeof r.json.scanned === 'number' && Array.isArray(r.json.rejected));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

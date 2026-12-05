<?php
/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট জার্নাল + পারফরম্যান্স (PHP, §৮)
 * ============================================================================
 *  server-forex-journal.ts-এর হুবহু PHP সংস্করণ। Expectancy E=(P×W)−((1−P)×L)−C,
 *  max drawdown, প্রতি-কৌশল, <১০০ হলে হুবহু ব্যানার। হিসাব প্রোগ্রাম করে।
 * ============================================================================
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

define('TB_PERF_BANNER_BN', 'পর্যাপ্ত তথ্য নেই; ফলাফল এখনো নির্ভরযোগ্য নয়।');
define('TB_PERF_MIN_SAMPLE', 100);

// JS Math.round(x) = floor(x+0.5) — ঋণাত্মকেও প্যারিটি রাখে।
function tb_journal_round($n, $d) { $f = pow(10, $d); return floor($n * $f + 0.5) / $f; }

function tb_journal_new_id() { return 'j_' . bin2hex(random_bytes(9)); }

function tb_journal_file() { return __DIR__ . '/forex-bot-journal.json'; }

function tb_journal_load() {
    $store = tb_store_load(tb_journal_file(), ['version' => 1, 'entries' => []]);
    if (!isset($store['entries']) || !is_array($store['entries'])) return [];
    $out = [];
    foreach ($store['entries'] as $e) if ($e && isset($e['id']) && is_string($e['id'])) $out[] = $e;
    return $out;
}

function tb_journal_save($entries) { return tb_store_save(tb_journal_file(), ['version' => 1, 'entries' => array_values($entries)]); }

function tb_journal_validate($raw) {
    if (!is_array($raw)) return ['ok' => false, 'error' => 'অবৈধ ইনপুট।'];
    $pair = strtoupper(trim(substr((string) ($raw['pair'] ?? ''), 0, 20)));
    if ($pair === '') return ['ok' => false, 'error' => 'পেয়ার দিন।'];
    $result = $raw['result'] ?? '';
    if ($result !== 'WIN' && $result !== 'LOSS' && $result !== 'SKIPPED') return ['ok' => false, 'error' => 'ফল বাছাই করুন (লাভ/লস/নেওয়া হয়নি)।'];
    $direction = (isset($raw['direction']) && ($raw['direction'] === 'BUY' || $raw['direction'] === 'SELL')) ? $raw['direction'] : '';
    $pipsNum = isset($raw['pips']) && is_numeric($raw['pips']) ? (float) $raw['pips'] : 0;
    $pips = tb_journal_round($pipsNum, 1);
    if ($result === 'WIN') $pips = abs($pips);
    if ($result === 'LOSS') $pips = -abs($pips);
    if ($result === 'SKIPPED') $pips = 0;
    $strategy = trim(substr((string) ($raw['strategy'] ?? ''), 0, 100));
    $tf = trim(substr((string) ($raw['tf'] ?? ''), 0, 10));
    $note = trim(substr((string) ($raw['note'] ?? ''), 0, 500));
    return ['ok' => true, 'value' => ['pair' => $pair, 'direction' => $direction, 'strategy' => $strategy, 'tf' => $tf, 'result' => $result, 'pips' => $pips, 'note' => $note]];
}

function tb_journal_core_stats($decided, $costPips) {
    $wins = array_values(array_filter($decided, function ($e) { return $e['result'] === 'WIN'; }));
    $losses = array_values(array_filter($decided, function ($e) { return $e['result'] === 'LOSS'; }));
    $total = count($decided); $winCount = count($wins); $lossCount = count($losses);
    $P = $total > 0 ? $winCount / $total : 0;
    $grossWin = 0; foreach ($wins as $e) $grossWin += max(0, $e['pips']);
    $grossLoss = 0; foreach ($losses as $e) $grossLoss += abs(min(0, $e['pips']));
    $W = $winCount > 0 ? $grossWin / $winCount : 0;
    $L = $lossCount > 0 ? $grossLoss / $lossCount : 0;
    $expectancy = ($P * $W) - ((1 - $P) * $L) - $costPips;
    $totalPips = 0; foreach ($decided as $e) $totalPips += $e['pips'];
    $sorted = $decided;
    usort($sorted, function ($a, $b) { return $a['at'] <=> $b['at']; });
    $cum = 0; $peak = 0; $maxDD = 0;
    foreach ($sorted as $e) { $cum += $e['pips']; $peak = max($peak, $cum); $maxDD = max($maxDD, $peak - $cum); }
    $profitFactor = $grossLoss > 0 ? $grossWin / $grossLoss : null;
    return ['total' => $total, 'winCount' => $winCount, 'lossCount' => $lossCount, 'P' => $P, 'W' => $W, 'L' => $L, 'expectancy' => $expectancy, 'totalPips' => $totalPips, 'maxDD' => $maxDD, 'profitFactor' => $profitFactor];
}

function tb_journal_performance($entries, $costPips = 0) {
    if (!is_array($entries)) $entries = [];
    $decided = array_values(array_filter($entries, function ($e) { return $e['result'] === 'WIN' || $e['result'] === 'LOSS'; }));
    $skipped = count(array_filter($entries, function ($e) { return $e['result'] === 'SKIPPED'; }));
    $c = tb_journal_core_stats($decided, $costPips);
    $byStrat = [];
    foreach ($decided as $e) { $key = ($e['strategy'] !== '' ? $e['strategy'] : '(অনির্দিষ্ট)'); if (!isset($byStrat[$key])) $byStrat[$key] = []; $byStrat[$key][] = $e; }
    $perStrategy = [];
    foreach ($byStrat as $strategy => $list) {
        $s = tb_journal_core_stats($list, $costPips);
        $perStrategy[] = ['strategy' => $strategy, 'trades' => $s['total'], 'wins' => $s['winCount'], 'losses' => $s['lossCount'], 'winRate' => tb_journal_round($s['P'], 4), 'avgPips' => tb_journal_round($s['total'] > 0 ? $s['totalPips'] / $s['total'] : 0, 1), 'expectancy' => tb_journal_round($s['expectancy'], 2)];
    }
    usort($perStrategy, function ($a, $b) { return $b['trades'] - $a['trades']; });
    $reliable = $c['total'] >= TB_PERF_MIN_SAMPLE;
    // বর্তমান ধারা: সময়-ক্রমে সর্বশেষ ফলাফল থেকে পেছনে হাঁটি (একই ফল যতক্ষণ)।
    $sortedDecided = $decided;
    usort($sortedDecided, function ($a, $b) { return $a['at'] <=> $b['at']; });
    $streakKind = 'NONE'; $streakCount = 0;
    for ($i = count($sortedDecided) - 1; $i >= 0; $i--) {
        $r = $sortedDecided[$i]['result'];
        if ($streakKind === 'NONE') { $streakKind = $r; $streakCount = 1; }
        elseif ($r === $streakKind) $streakCount++;
        else break;
    }
    return [
        'total' => $c['total'], 'wins' => $c['winCount'], 'losses' => $c['lossCount'], 'skipped' => $skipped,
        'winRate' => tb_journal_round($c['P'], 4), 'avgWinPips' => tb_journal_round($c['W'], 1), 'avgLossPips' => tb_journal_round($c['L'], 1), 'costPips' => tb_journal_round($costPips, 1),
        'expectancy' => tb_journal_round($c['expectancy'], 2), 'totalPips' => tb_journal_round($c['totalPips'], 1), 'maxDrawdownPips' => tb_journal_round($c['maxDD'], 1),
        'profitFactor' => $c['profitFactor'] !== null ? tb_journal_round($c['profitFactor'], 2) : null,
        'currentStreak' => ['kind' => $streakKind, 'count' => $streakCount],
        'perStrategy' => $perStrategy, 'reliable' => $reliable, 'bannerBn' => $reliable ? null : TB_PERF_BANNER_BN,
    ];
}

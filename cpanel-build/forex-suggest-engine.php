<?php
/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট সাজেশন ইঞ্জিন (PHP, §৮)
 * ============================================================================
 *  server-forex-suggest.ts-এর হুবহু PHP সংস্করণ। রুল-ম্যাচ স্কোর (win% নয়),
 *  লট/RR হিসাব প্রোগ্রাম করে, ব্লক-নিয়ম, সেরা ৩ কার্ড + মেলেনি, হুবহু ফুটার।
 * ============================================================================
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

define('TB_SUGGEST_FOOTER_BN', 'এটি আর্থিক পরামর্শ নয়। কোনো লাভের নিশ্চয়তা নেই। স্টপ-লস ছাড়া ট্রেড করবেন না। আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।');

function tb_suggest_defaults() {
    return ['balance' => 1000, 'riskPct' => 1, 'threshold' => 80, 'maxCards' => 3, 'style' => 'intraday', 'maxOpenSameBase' => 2, 'maxTradesPerDay' => 3, 'maxTradesPerWeek' => 10, 'lossStreakStop' => 3, 'pipValue' => 10];
}

function tb_suggest_clamp($v, $lo, $hi) { return max($lo, min($hi, $v)); }
function tb_suggest_num($v, $lo, $hi, $def) { return is_numeric($v) ? tb_suggest_clamp((float) $v, $lo, $hi) : $def; }

function tb_suggest_normalize($raw) {
    $d = tb_suggest_defaults();
    if (!is_array($raw)) return $d;
    $style = (isset($raw['style']) && ($raw['style'] === 'scalp' || $raw['style'] === 'swing')) ? $raw['style'] : 'intraday';
    return [
        'balance' => tb_suggest_num(isset($raw['balance']) ? $raw['balance'] : null, 1, 10000000, $d['balance']),
        'riskPct' => tb_suggest_num(isset($raw['riskPct']) ? $raw['riskPct'] : null, 0.1, 2, $d['riskPct']),
        'threshold' => (int) round(tb_suggest_num(isset($raw['threshold']) ? $raw['threshold'] : null, 1, 100, $d['threshold'])),
        'maxCards' => (int) round(tb_suggest_num(isset($raw['maxCards']) ? $raw['maxCards'] : null, 1, 3, $d['maxCards'])),
        'style' => $style,
        'maxOpenSameBase' => (int) round(tb_suggest_num(isset($raw['maxOpenSameBase']) ? $raw['maxOpenSameBase'] : null, 1, 10, $d['maxOpenSameBase'])),
        'maxTradesPerDay' => (int) round(tb_suggest_num(isset($raw['maxTradesPerDay']) ? $raw['maxTradesPerDay'] : null, 1, 20, $d['maxTradesPerDay'])),
        'maxTradesPerWeek' => (int) round(tb_suggest_num(isset($raw['maxTradesPerWeek']) ? $raw['maxTradesPerWeek'] : null, 1, 100, $d['maxTradesPerWeek'])),
        'lossStreakStop' => (int) round(tb_suggest_num(isset($raw['lossStreakStop']) ? $raw['lossStreakStop'] : null, 1, 10, $d['lossStreakStop'])),
        'pipValue' => tb_suggest_num(isset($raw['pipValue']) ? $raw['pipValue'] : null, 0.01, 1000, $d['pipValue']),
    ];
}

function tb_suggest_lot($balance, $riskPct, $slPips, $pipValue) {
    if (!is_finite((float)$balance) || !is_finite((float)$riskPct) || !is_finite((float)$slPips) || !is_finite((float)$pipValue) || !($slPips > 0) || !($pipValue > 0) || !($balance > 0) || !($riskPct > 0)) return null;
    $lot = ($balance * ($riskPct / 100)) / ($slPips * $pipValue);
    if (!is_finite($lot) || !is_finite($lot * 100)) return null;
    $floored = floor($lot * 100) / 100;
    return $floored >= 0.01 ? $floored : null; // never force a minimum above risk budget
}

/** স্প্রেড অনুমান (পিপ) + সর্বোচ্চ সীমা; রোলওভার উইন্ডোতে স্প্রেড ~৩× ধরা হয়।
 *  মেটালে সীমা ৩০ পিপ, অন্য ফরেক্সে ২.৫ পিপ — অনুমান সীমা ছাড়ালে ব্লক। */
function tb_suggest_spread($asset, $price, $sessionState) {
    $pip = tb_data_pip_size($asset['symbol']);
    $mult = $sessionState === 'ROLLOVER' ? 3 : 1;
    $spreadPips = round((tb_estimate_spread_price($asset, $price) * $mult / $pip) * 10) / 10;
    $maxSpreadPips = (strpos($asset['symbol'], 'XAU') === 0 || strpos($asset['symbol'], 'XAG') === 0) ? 30 : 2.5;
    return ['spreadPips' => $spreadPips, 'maxSpreadPips' => $maxSpreadPips];
}

function tb_suggest_risk_amount($balance, $riskPct) { return round($balance * ($riskPct / 100) * 100) / 100; }

function tb_suggest_rr($entry, $sl, $tp) {
    $risk = abs($entry - $sl);
    if (!($risk > 0)) return null;
    return round((abs($tp - $entry) / $risk) * 100) / 100;
}

function tb_suggest_pips($a, $b, $pip) {
    if (!($pip > 0)) return null;
    return round((abs($a - $b) / $pip) * 10) / 10;
}

function tb_suggest_score($matchedCount, $totalCount) {
    if (!($totalCount > 0)) return 0;
    return (int) round(($matchedCount / $totalCount) * 100);
}

function tb_suggest_blocks($inp) {
    $out = [];
    if (empty($inp['dataOk'])) $out[] = 'ডেটা যাচাই হয়নি — এখন ট্রেড নয়';
    if (!empty($inp['newsActive'])) $out[] = 'বড় খবরের উইন্ডো — ট্রেড এড়াও';
    if (isset($inp['spreadPips']) && $inp['spreadPips'] !== null && isset($inp['maxSpreadPips']) && $inp['maxSpreadPips'] !== null && $inp['spreadPips'] > $inp['maxSpreadPips']) $out[] = 'স্প্রেড বেশি (' . $inp['spreadPips'] . ' পিপ)';
    if ($inp['score'] < $inp['threshold']) $out[] = 'রুল-ম্যাচ স্কোর ' . $inp['score'] . '% < থ্রেশহোল্ড ' . $inp['threshold'] . '%';
    if (empty($inp['hasSL'])) $out[] = 'স্টপ-লস নেই — ট্রেড নয়';
    if (array_key_exists('hasSafeLot', $inp) && !$inp['hasSafeLot']) $out[] = 'ঝুঁকি-বাজেটে ন্যূনতম লট সম্ভব নয় — ট্রেড নয়';
    if ($inp['openSameBase'] >= $inp['maxOpenSameBase']) $out[] = 'একই বেস কারেন্সিতে ইতিমধ্যে ' . $inp['openSameBase'] . 'টি ওপেন';
    if ($inp['tradesToday'] >= $inp['maxTradesPerDay']) $out[] = 'দৈনিক ট্রেড ক্যাপ পূর্ণ';
    if ($inp['tradesWeek'] >= $inp['maxTradesPerWeek']) $out[] = 'সাপ্তাহিক ট্রেড ক্যাপ পূর্ণ';
    if ($inp['lossStreak'] >= $inp['lossStreakStop']) $out[] = 'পরপর ' . $inp['lossStreak'] . ' লস — আজ আর ট্রেড নয়';
    return $out;
}

function tb_suggest_card($inp) {
    $blocked = count($inp['blockReasons']) > 0;
    $invalidationBn = $inp['slPrice'] !== null
        ? 'স্টপ-লস ' . sprintf('%.' . $inp['digits'] . 'f', $inp['slPrice']) . ' ছুঁলে সেটআপ বাতিল — SL কখনো সরাবেন/বাড়াবেন না।'
        : 'স্টপ-লস নির্ধারিত নেই — এই সেটআপ নেওয়া যাবে না।';
    $expiryBn = 'পরবর্তী ' . $inp['tf'] . ' ক্যান্ডেল ক্লোজের পরে আবার যাচাই করুন; পুরনো সেটআপে ঢুকবেন না।';
    $warningBn = $blocked
        ? 'এখন ট্রেড নয়: ' . implode('; ', $inp['blockReasons']) . '।'
        : 'লট অনুমান: পিপ ভ্যালু ও ব্রোকারের চুক্তি যাচাই করুন। লসের পরে লট বাড়াবেন না। এটি লাভের নিশ্চয়তা নয়।';
    return [
        'pair' => $inp['pair'], 'direction' => $inp['direction'], 'tf' => $inp['tf'], 'score' => $inp['score'],
        'entry' => $inp['entry'], 'slPrice' => $inp['slPrice'], 'slPips' => $inp['slPips'], 'tp1' => $inp['tp1'], 'tp2' => $inp['tp2'], 'rr' => $inp['rr'],
        'lot' => $inp['lot'], 'riskAmount' => $inp['riskAmount'], 'matched' => $inp['matched'], 'unmatched' => $inp['unmatched'],
        'invalidationBn' => $invalidationBn, 'expiryBn' => $expiryBn, 'warningBn' => $warningBn, 'blocked' => $blocked, 'blockReasons' => $inp['blockReasons'], 'footerBn' => TB_SUGGEST_FOOTER_BN,
    ];
}

function tb_suggest_pick($cards, $threshold, $maxCards) {
    $eligible = [];
    foreach ($cards as $i => $c) if (!$c['blocked'] && $c['score'] >= $threshold) $eligible[] = $i;
    usort($eligible, function ($a, $b) use ($cards) {
        return ($cards[$b]['score'] <=> $cards[$a]['score']) ?: (($cards[$b]['rr'] ?? 0) <=> ($cards[$a]['rr'] ?? 0)) ?: ($a <=> $b);
    });
    $topIdx = array_slice($eligible, 0, $maxCards);
    $topSet = array_flip($topIdx);
    $top = []; foreach ($topIdx as $i) $top[] = $cards[$i];
    $rejected = []; foreach ($cards as $i => $c) if (!isset($topSet[$i])) $rejected[] = $c;
    return ['cards' => $top, 'rejected' => $rejected];
}

function tb_suggest_base_currencies($pair) {
    $parts = explode('/', $pair);
    return array_values(array_filter($parts));
}

/* অর্কেস্ট্রেশন: পেয়ার স্ক্যান → §৮ কার্ড (Node scanSuggestions-র মিরর)। */
function tb_suggest_scan($tf, $settings, $pairs, $openSameBase, $tradesToday, $tradesWeek, $lossStreak, $cacheFile, $historyFile, $learningFile) {
    $assets = tb_assets();
    $forex = array_values(array_filter($assets, function ($a) { return $a['category'] === 'forex'; }));
    if (is_array($pairs) && count($pairs)) {
        $want = [];
        foreach ($pairs as $p) {
            $id = strtolower(str_replace(['/', ' '], ['-', ''], trim((string) $p)));
            foreach ($forex as $a) if ($a['id'] === $id) { $want[] = $a; break; }
        }
        $forex = $want;
    }
    $specSettings = tb_normalize_spec_settings(['riskPct' => $settings['riskPct'], 'maxTradesPerDay' => $settings['maxTradesPerDay'], 'maxTradesPerWeek' => $settings['maxTradesPerWeek']]);
    $all = []; $scanned = 0;
    foreach ($forex as $asset) {
        try {
            $res = tb_get_analysis($asset, $tf, false, $cacheFile, $historyFile, $learningFile, 'exness', $specSettings);
            $an = $res['analysis']; $scanned++;
            $sug = $an['suggestion'];
            if ($sug['signal'] === 'NEUTRAL') continue;
            $direction = $sug['signal'];
            $strategies = tb_match_strategies($asset, $an['snapshot'], $tf, $specSettings, 0, tb_now_ms());
            $aligned = array_values(array_filter($strategies, function ($s) use ($direction) { return $s['direction'] === $direction; }));
            usort($aligned, function ($a, $b) { return (count($b['matched']) - count($b['unmatched'])) - (count($a['matched']) - count($a['unmatched'])); });
            $best = count($aligned) ? $aligned[0] : null;
            $matched = $best ? $best['matched'] : []; $unmatched = $best ? $best['unmatched'] : [];
            $totalRules = count($matched) + count($unmatched);
            $score = tb_suggest_score(count($matched), $totalRules);
            $entry = ($sug['entryLow'] !== null && $sug['entryHigh'] !== null) ? ($sug['entryLow'] + $sug['entryHigh']) / 2 : ($sug['entryLow'] !== null ? $sug['entryLow'] : $sug['entryHigh']);
            $sl = $sug['stopLoss'];
            $sym = $asset['symbol'];
            $pip = tb_data_pip_size($sym);
            $slPips = ($entry !== null && $sl !== null) ? tb_suggest_pips($entry, $sl, $pip) : null;
            // Use unrounded distance for sizing; rounded display pips can understate risk.
            $rawSlPips = ($entry !== null && $sl !== null && $pip > 0) ? abs($entry - $sl) / $pip : null;
            $lot = $rawSlPips !== null ? tb_suggest_lot($settings['balance'], $settings['riskPct'], $rawSlPips, $settings['pipValue']) : null;
            $rr = $sug['riskReward'] !== null ? $sug['riskReward'] : (($entry !== null && $sl !== null && $sug['takeProfit1'] !== null) ? tb_suggest_rr($entry, $sl, $sug['takeProfit1']) : null);
            $dataOk = ($an['source']['verdict'] === 'OK') && ($an['dataSource'] === 'live');
            $newsActive = !empty($an['fundamental']['newsBlackout']['active']);
            $sessState = isset($an['broker']['session']['state']) ? $an['broker']['session']['state'] : 'OPEN';
            $spread = tb_suggest_spread($asset, $entry !== null ? $entry : $asset['basePrice'], $sessState);
            $osb = 0;
            foreach (tb_suggest_base_currencies($sym) as $c) { $v = isset($openSameBase[$c]) ? (int) $openSameBase[$c] : 0; if ($v > $osb) $osb = $v; }
            $blockReasons = tb_suggest_blocks([
                'dataOk' => $dataOk, 'newsActive' => $newsActive, 'score' => $score, 'threshold' => $settings['threshold'], 'hasSL' => $sl !== null, 'hasSafeLot' => $lot !== null,
                'spreadPips' => $entry !== null ? $spread['spreadPips'] : null, 'maxSpreadPips' => $spread['maxSpreadPips'],
                'openSameBase' => $osb, 'maxOpenSameBase' => $settings['maxOpenSameBase'],
                'tradesToday' => $tradesToday, 'maxTradesPerDay' => $settings['maxTradesPerDay'],
                'tradesWeek' => $tradesWeek, 'maxTradesPerWeek' => $settings['maxTradesPerWeek'],
                'lossStreak' => $lossStreak, 'lossStreakStop' => $settings['lossStreakStop'],
            ]);
            $all[] = tb_suggest_card([
                'pair' => $sym, 'direction' => $direction, 'tf' => $tf, 'score' => $score, 'entry' => $entry, 'slPrice' => $sl, 'slPips' => $slPips,
                'tp1' => $sug['takeProfit1'], 'tp2' => $sug['takeProfit2'], 'rr' => $rr, 'lot' => $lot, 'riskAmount' => tb_suggest_risk_amount($settings['balance'], $settings['riskPct']),
                'matched' => $matched, 'unmatched' => $unmatched, 'blockReasons' => $blockReasons, 'digits' => $asset['precision'],
            ]);
        } catch (Throwable $e) { /* একটি পেয়ার ব্যর্থ হলে বাকিগুলো চলে */ }
    }
    $picked = tb_suggest_pick($all, $settings['threshold'], $settings['maxCards']);
    return ['cards' => $picked['cards'], 'rejected' => $picked['rejected'], 'scanned' => $scanned, 'tf' => $tf];
}

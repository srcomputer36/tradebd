<?php
/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট মার্কেট ডেটা ইঞ্জিন (PHP, ধাপ ৫)
 * ============================================================================
 *  server-forex-data.ts-এর হুবহু PHP সংস্করণ। শুধু আসল ডেটা — ডেমো নয়।
 *  সোর্স/পেয়ার নলেজ থেকে; ক্রস-সোর্স চেক; ১–৫ মিনিট ক্যাশ; অসম্পূর্ণ ⇒ বন্ধ।
 * ============================================================================
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

define('TB_DATA_MIN_BARS', 60);
define('TB_DATA_TARGET_BARS', 300);
define('TB_DATA_CLOSE_TOL', 0.001);
define('TB_DATA_MISSING_RATIO', 0.2);

function tb_data_low_tfs() { return ['5m', '15m']; }

function tb_data_tf() {
    return [
        '5m'  => ['ms' => 300000,   'yahoo' => ['interval' => '5m',  'range' => '5d'],  'td' => '5min',  'av' => '5min',  'avFn' => 'FX_INTRADAY'],
        '15m' => ['ms' => 900000,   'yahoo' => ['interval' => '15m', 'range' => '1mo'], 'td' => '15min', 'av' => '15min', 'avFn' => 'FX_INTRADAY'],
        '1h'  => ['ms' => 3600000,  'yahoo' => ['interval' => '60m', 'range' => '1mo'], 'td' => '1h',    'av' => '60min', 'avFn' => 'FX_INTRADAY'],
        '4h'  => ['ms' => 14400000, 'yahoo' => ['interval' => '60m', 'range' => '3mo', 'aggregate' => true], 'td' => '4h', 'av' => '60min', 'avFn' => 'FX_INTRADAY', 'avAggregate' => true],
        '1d'  => ['ms' => 86400000, 'yahoo' => ['interval' => '1d',  'range' => '2y'],  'td' => '1day',  'av' => null,    'avFn' => 'FX_DAILY'],
    ];
}

function tb_data_default_pairs() {
    $raw = [
        ['EUR/USD','EURUSD=X',0.0001,5],['GBP/USD','GBPUSD=X',0.0001,5],['USD/JPY','USDJPY=X',0.01,3],
        ['USD/CHF','USDCHF=X',0.0001,5],['AUD/USD','AUDUSD=X',0.0001,5],['USD/CAD','USDCAD=X',0.0001,5],
        ['NZD/USD','NZDUSD=X',0.0001,5],['EUR/GBP','EURGBP=X',0.0001,5],['EUR/JPY','EURJPY=X',0.01,3],
        ['GBP/JPY','GBPJPY=X',0.01,3],['EUR/CHF','EURCHF=X',0.0001,5],['AUD/JPY','AUDJPY=X',0.01,3],
        ['CHF/JPY','CHFJPY=X',0.01,3],['CAD/JPY','CADJPY=X',0.01,3],['NZD/JPY','NZDJPY=X',0.01,3],
        ['EUR/AUD','EURAUD=X',0.0001,5],['EUR/CAD','EURCAD=X',0.0001,5],['GBP/AUD','GBPAUD=X',0.0001,5],
        ['GBP/CAD','GBPCAD=X',0.0001,5],['AUD/NZD','AUDNZD=X',0.0001,5],['AUD/CAD','AUDCAD=X',0.0001,5],
        ['XAU/USD','XAUUSD=X',0.01,2],['XAG/USD','XAGUSD=X',0.001,3],
    ];
    $out = [];
    foreach ($raw as $r) {
        $out[] = ['symbol' => $r[0], 'yahoo' => $r[1], 'twelvedata' => $r[0], 'alphavantage' => $r[0], 'pip' => $r[2], 'digits' => $r[3]];
    }
    return $out;
}

/* নলেজের sources/pairs এন্ট্রি থেকে কনফিগ (Node loadDataConfig-র মিরর)। */
function tb_data_load_config($knowledge) {
    $sources = ['twelvedata', 'alphavantage', 'tiingo', 'polygon', 'yahoo'];
    $cacheMinutes = 3; $crossCheck = true;
    $pairs = tb_data_default_pairs();
    foreach ($knowledge as $k) {
        if (empty($k['enabled'])) continue;
        $type = isset($k['type']) ? $k['type'] : '';
        $body = isset($k['body']) ? $k['body'] : '';
        if ($type === 'sources' && $body !== '') {
            $j = json_decode($body, true);
            if (is_array($j)) {
                if (isset($j['sources']) && is_array($j['sources']) && count($j['sources'])) {
                    $allowed = ['broker', 'twelvedata', 'alphavantage', 'tiingo', 'polygon', 'yahoo'];
                    $list = [];
                    foreach ($j['sources'] as $s) { $s = strtolower((string) $s); if (in_array($s, $allowed, true)) $list[] = $s; }
                    if (count($list)) $sources = $list;
                }
                if (isset($j['cacheMinutes']) && is_numeric($j['cacheMinutes'])) $cacheMinutes = min(5, max(1, (int) round($j['cacheMinutes'])));
                if (isset($j['crossCheck']) && is_bool($j['crossCheck'])) $crossCheck = $j['crossCheck'];
            }
        }
        if ($type === 'pairs' && $body !== '') {
            $j = json_decode($body, true);
            $list = [];
            if (is_array($j)) { $list = isset($j['pairs']) && is_array($j['pairs']) ? $j['pairs'] : (isset($j[0]) ? $j : []); }
            foreach ($list as $r) {
                if (!is_array($r)) continue;
                $symbol = strtoupper(trim(isset($r['symbol']) ? (string) $r['symbol'] : ''));
                if ($symbol === '' || strpos($symbol, '/') === false) continue;
                $isJpy = substr($symbol, -3) === 'JPY';
                $pip = isset($r['pip']) && is_numeric($r['pip']) && $r['pip'] > 0 ? (float) $r['pip'] : ($isJpy ? 0.01 : 0.0001);
                $digits = isset($r['digits']) && is_numeric($r['digits']) && $r['digits'] >= 0 ? (int) round($r['digits']) : ($isJpy ? 3 : 5);
                $entry = ['symbol' => $symbol, 'pip' => $pip, 'digits' => $digits];
                if (isset($r['yahoo'])) $entry['yahoo'] = (string) $r['yahoo'];
                if (isset($r['twelvedata'])) $entry['twelvedata'] = (string) $r['twelvedata'];
                if (isset($r['alphavantage'])) $entry['alphavantage'] = (string) $r['alphavantage'];
                $idx = -1; foreach ($pairs as $i => $p) if ($p['symbol'] === $symbol) { $idx = $i; break; }
                if ($idx >= 0) $pairs[$idx] = $entry; else $pairs[] = $entry;
            }
        }
    }
    return ['sources' => $sources, 'cacheMinutes' => $cacheMinutes, 'crossCheck' => $crossCheck, 'pairs' => $pairs];
}

function tb_data_find_pair($config, $symbol) {
    $s = strtoupper(trim((string) $symbol));
    foreach ($config['pairs'] as $p) if ($p['symbol'] === $s) return $p;
    return null;
}

function tb_data_sanitize($candles) {
    $valid = [];
    foreach ($candles as $c) {
        if (!isset($c['time']) || !is_finite($c['time']) || $c['time'] <= 0) continue;
        $ok = true;
        foreach (['open', 'high', 'low', 'close'] as $f) { if (!isset($c[$f]) || !is_finite($c[$f]) || $c[$f] <= 0) { $ok = false; break; } }
        if (!$ok) continue;
        if ($c['high'] < $c['low'] || $c['high'] < max($c['open'], $c['close']) || $c['low'] > min($c['open'], $c['close'])) continue;
        $valid[] = $c;
    }
    usort($valid, function ($a, $b) { return $a['time'] <=> $b['time']; });
    $byTime = [];
    foreach ($valid as $c) $byTime[$c['time']] = $c;
    return array_values($byTime);
}

function tb_data_aggregate($candles, $tfMs) {
    $buckets = [];
    foreach ($candles as $c) {
        $bucket = (int) floor($c['time'] / $tfMs) * $tfMs;
        if (!isset($buckets[$bucket])) {
            $buckets[$bucket] = ['time' => $bucket, 'open' => $c['open'], 'high' => $c['high'], 'low' => $c['low'], 'close' => $c['close'], 'volume' => $c['volume']];
        } else {
            $buckets[$bucket]['high'] = max($buckets[$bucket]['high'], $c['high']);
            $buckets[$bucket]['low'] = min($buckets[$bucket]['low'], $c['low']);
            $buckets[$bucket]['close'] = $c['close'];
            $buckets[$bucket]['volume'] += $c['volume'];
        }
    }
    ksort($buckets);
    return array_values($buckets);
}

function tb_data_parse_yahoo($json, $targetTfMs = null) {
    if (!is_array($json) || !isset($json['chart']['result'][0])) return null;
    $result = $json['chart']['result'][0];
    if (!isset($result['timestamp']) || !is_array($result['timestamp'])) return null;
    if (!isset($result['indicators']['quote'][0])) return null;
    $ts = $result['timestamp']; $quote = $result['indicators']['quote'][0];
    $candles = []; $n = count($ts);
    for ($i = 0; $i < $n; $i++) {
        $time = (float) $ts[$i] * 1000;
        $open = isset($quote['open'][$i]) ? (float) $quote['open'][$i] : NAN;
        $high = isset($quote['high'][$i]) ? (float) $quote['high'][$i] : NAN;
        $low = isset($quote['low'][$i]) ? (float) $quote['low'][$i] : NAN;
        $close = isset($quote['close'][$i]) ? (float) $quote['close'][$i] : NAN;
        $volume = isset($quote['volume'][$i]) ? (float) $quote['volume'][$i] : 0;
        if (!is_finite($time) || !is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => $volume];
    }
    $out = tb_data_sanitize($candles);
    if ($targetTfMs) $out = tb_data_aggregate($out, $targetTfMs);
    $out = array_slice($out, -TB_DATA_TARGET_BARS);
    return count($out) >= TB_DATA_MIN_BARS ? $out : null;
}

function tb_data_parse_td($json) {
    if (!is_array($json) || !isset($json['values']) || !is_array($json['values'])) return null;
    $candles = [];
    foreach ($json['values'] as $v) {
        $time = strtotime((string) $v['datetime'] . ' UTC');
        if ($time === false) continue;
        $time = $time * 1000;
        $open = (float) $v['open']; $high = (float) $v['high']; $low = (float) $v['low']; $close = (float) $v['close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['volume']) ? (float) $v['volume'] : 0];
    }
    $out = array_slice(tb_data_sanitize($candles), -TB_DATA_TARGET_BARS);
    return count($out) >= TB_DATA_MIN_BARS ? $out : null;
}

function tb_data_parse_av($json, $targetTfMs = null) {
    if (!is_array($json)) return null;
    $key = null;
    foreach (array_keys($json) as $k) if (strpos($k, 'Time Series FX') === 0) { $key = $k; break; }
    if ($key === null || !is_array($json[$key])) return null;
    $candles = [];
    foreach ($json[$key] as $dt => $row) {
        $time = strtotime(str_replace(' ', 'T', (string) $dt) . 'Z');
        if ($time === false) continue;
        $time = $time * 1000;
        $open = (float) $row['1. open']; $high = (float) $row['2. high']; $low = (float) $row['3. low']; $close = (float) $row['4. close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => 0];
    }
    $out = tb_data_sanitize($candles);
    if ($targetTfMs) $out = tb_data_aggregate($out, $targetTfMs);
    $out = array_slice($out, -TB_DATA_TARGET_BARS);
    return count($out) >= TB_DATA_MIN_BARS ? $out : null;
}

/* Tiingo fx prices: [{date, open, high, low, close}] (আরোহী ক্রমে)। */
function tb_data_parse_tiingo($json) {
    if (!is_array($json)) return null;
    $candles = [];
    foreach ($json as $v) {
        if (!is_array($v) || !isset($v['date'])) continue;
        $time = strtotime((string) $v['date']);
        if ($time === false) continue;
        $time = $time * 1000;
        $open = (float) $v['open']; $high = (float) $v['high']; $low = (float) $v['low']; $close = (float) $v['close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['volume']) ? (float) $v['volume'] : 0];
    }
    $out = array_slice(tb_data_sanitize($candles), -TB_DATA_TARGET_BARS);
    return count($out) >= TB_DATA_MIN_BARS ? $out : null;
}

/* Polygon/Massive aggregates: {results:[{t,o,h,l,c,v}]} — t মিলিসেকেন্ডে। */
function tb_data_parse_polygon($json) {
    if (!is_array($json) || !isset($json['results']) || !is_array($json['results'])) return null;
    $candles = [];
    foreach ($json['results'] as $v) {
        $time = (float) $v['t']; $open = (float) $v['o']; $high = (float) $v['h']; $low = (float) $v['l']; $close = (float) $v['c'];
        if (!is_finite($time) || !is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['v']) ? (float) $v['v'] : 0];
    }
    $out = array_slice(tb_data_sanitize($candles), -TB_DATA_TARGET_BARS);
    return count($out) >= TB_DATA_MIN_BARS ? $out : null;
}

/* নতুন ফ্রি প্রোভাইডারের টাইমফ্রেম ম্যাপ + সিম্বল (শুধু key দিলেই চলে)। */
function tb_data_tiingo_freq() {
    return ['5m' => '5min', '15m' => '15min', '1h' => '1hour', '4h' => '4hour', '1d' => '1day'];
}
function tb_data_polygon_tf() {
    // ফ্রি প্ল্যান শুধু EOD — কেবল দৈনিক বার; intraday-তে কল হয় না (কোটা সুরক্ষা + cross-check সততা)।
    return ['1d' => ['mult' => 1, 'span' => 'day']];
}
function tb_data_tiingo_ticker($pair) { return strtolower(str_replace('/', '', $pair['symbol'])); }
function tb_data_polygon_ticker($pair) { return 'C:' . strtoupper(str_replace('/', '', $pair['symbol'])); }

/** সিম্বলের পিপ-সাইজ — আগে DEFAULT_PAIRS থেকে, না মিললে হিউরিস্টিক (JPY/মেটাল)। */
function tb_data_pip_size($symbol) {
    foreach (tb_data_default_pairs() as $p) if ($p['symbol'] === $symbol) return $p['pip'];
    $s = strtoupper((string) $symbol);
    if (substr($s, -3) === 'JPY') return 0.01;
    if (strpos($s, 'XAU') === 0) return 0.01;
    if (strpos($s, 'XAG') === 0) return 0.001;
    return 0.0001;
}

function tb_data_priority($name) {
    $n = strtolower((string) $name);
    if ($n === 'broker' || $n === 'oanda') return 0;
    if ($n === 'twelvedata' || $n === 'alphavantage' || $n === 'tiingo') return 1;
    if ($n === 'yahoo') return 2;
    if ($n === 'polygon') return 3;   // ফ্রি প্ল্যানে EOD — intraday-তে Yahoo-র নিচে
    return 5;
}

function tb_data_quality($candles, $tfMs, $now) {
    $lastTime = count($candles) ? $candles[count($candles) - 1]['time'] : $now;
    $ageMs = max(0, $now - $lastTime);
    $freshness = $ageMs < 1.5 * $tfMs ? 'FRESH' : ($ageMs < 3 * $tfMs ? 'DELAYED' : 'STALE');
    $recent = array_slice($candles, -120);
    $gaps = 0;
    for ($i = 1; $i < count($recent); $i++) if ($recent[$i]['time'] - $recent[$i - 1]['time'] > 1.5 * $tfMs) $gaps++;
    $day = (int) gmdate('w', (int) ($now / 1000)); $hour = (int) gmdate('G', (int) ($now / 1000));
    $marketClosed = $day === 6 || ($day === 0 && $hour < 21) || ($day === 5 && $hour >= 22);
    return ['freshness' => $freshness, 'lastCandleAt' => $lastTime, 'ageMinutes' => round(($ageMs / 60000) * 10) / 10, 'gaps' => $gaps, 'marketClosed' => $marketClosed];
}

function tb_data_cross_check($feeds, $tf, $now, $quality = null) {
    $sources = [];
    foreach ($feeds as $f) {
        if (!is_array($f) || !isset($f['candles']) || !is_array($f['candles'])) continue;
        $cs = tb_data_sanitize($f['candles']);
        $sources[] = ['name' => (string) $f['source'], 'priority' => tb_data_priority($f['source']), 'fetchedAt' => isset($f['fetchedAt']) ? (int) $f['fetchedAt'] : 0, 'lastCandleAt' => count($cs) ? $cs[count($cs) - 1]['time'] : 0, 'bars' => count($cs), '_cs' => $cs];
    }
    $real = array_values(array_filter($sources, function ($s) { return $s['bars'] > 0; }));
    $messagesBn = []; $messagesEn = [];
    $lowTfs = tb_data_low_tfs();

    $chosen = null;
    if (count($real)) {
        $sorted = $real;
        usort($sorted, function ($a, $b) use ($tf, $lowTfs) {
            if (in_array($tf, $lowTfs, true)) return ($b['lastCandleAt'] - $a['lastCandleAt']) ?: ($b['fetchedAt'] - $a['fetchedAt']) ?: ($a['priority'] - $b['priority']);
            return ($a['priority'] - $b['priority']) ?: ($b['lastCandleAt'] - $a['lastCandleAt']) ?: ($b['fetchedAt'] - $a['fetchedAt']);
        });
        $chosen = $sorted[0];
    }

    $mismatch = false; $mismatchDetail = null;
    if ($chosen && count($real) > 1) {
        $recent = array_slice($chosen['_cs'], -50);
        foreach ($real as $other) {
            if ($other === $chosen) continue;
            $byTime = [];
            foreach ($other['_cs'] as $c) $byTime[$c['time']] = $c['close'];
            $matched = 0; $worst = 0;
            foreach ($recent as $c) {
                if (!isset($byTime[$c['time']])) continue;
                $oc = $byTime[$c['time']]; $matched++;
                $denom = max(abs($c['close']), abs($oc), 1e-12);
                $rel = abs($c['close'] - $oc) / $denom;
                if ($rel > $worst) $worst = $rel;
            }
            $missingRatio = count($recent) ? (count($recent) - $matched) / count($recent) : 1;
            if ($worst > TB_DATA_CLOSE_TOL) {
                $mismatch = true;
                $mismatchDetail = 'সোর্সে অমিল: ' . $chosen['name'] . ' বনাম ' . $other['name'] . ' — close পার্থক্য ' . sprintf('%.2f', $worst * 100) . '% (> ' . sprintf('%.1f', TB_DATA_CLOSE_TOL * 100) . '%)।';
                $messagesEn[] = 'Source mismatch: ' . $chosen['name'] . ' vs ' . $other['name'] . ' — close divergence ' . sprintf('%.2f', $worst * 100) . '%.';
                break;
            }
            if ($missingRatio > TB_DATA_MISSING_RATIO) {
                $mismatch = true;
                $mismatchDetail = 'সোর্সে অমিল: ' . $other['name'] . '-এ ' . round($missingRatio * 100) . '% ক্যান্ডেল মিসিং (' . $chosen['name'] . '-এর তুলনায়)।';
                $messagesEn[] = 'Source mismatch: ' . $other['name'] . ' missing ' . round($missingRatio * 100) . '% of candles vs ' . $chosen['name'] . '.';
                break;
            }
        }
    }

    $yahooOnlyLowTf = in_array($tf, $lowTfs, true) && count($real) > 0;
    if ($yahooOnlyLowTf) { foreach ($real as $s) if ($s['priority'] !== 2) { $yahooOnlyLowTf = false; break; } }
    if ($yahooOnlyLowTf) {
        $messagesBn[] = 'ইয়াহু একমাত্র সোর্স (বিলম্বিত হতে পারে) — ৫/১৫ মিনিটে সিগন্যাল দেওয়া হচ্ছে না; ১ঘ/ঘ/দৈনিক ব্যবহার করুন।';
        $messagesEn[] = 'Yahoo is the only source (may be delayed) — no 5m/15m signal; use 1h/4h/1d.';
    }

    $incomplete = false; $incompleteDetail = null;
    if ($quality && ($quality['freshness'] === 'STALE' || $quality['gaps'] > 6) && !$quality['marketClosed']) {
        $incomplete = true;
        $incompleteDetail = 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়';
        $messagesBn[] = $incompleteDetail . ($quality['freshness'] === 'STALE' ? ' (সর্বশেষ ক্যান্ডেল ' . $quality['ageMinutes'] . ' মিনিট পুরনো)' : ' (' . $quality['gaps'] . 'টি গ্যাপ)') . '।';
        $messagesEn[] = 'Data incomplete — no analysis now' . ($quality['freshness'] === 'STALE' ? ' (last candle ' . $quality['ageMinutes'] . 'm old)' : ' (' . $quality['gaps'] . ' gaps)') . '.';
    }

    if ($mismatch && $mismatchDetail) array_unshift($messagesBn, $mismatchDetail);
    if (!count($real)) {
        $messagesBn[] = 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয় — কোনো সোর্স থেকে আসল ডেটা আসেনি (ডেমো ডেটা ব্যবহার করা হয় না)।';
        $messagesEn[] = 'Data incomplete — no analysis now. No real data from any source (demo data is never used).';
    } elseif ($chosen) {
        $messagesBn[] = 'ব্যবহৃত সোর্স: ' . $chosen['name'] . (count($real) > 1 ? ' (' . count($real) . 'টি সোর্স মিলিয়ে যাচাই করা হয়েছে)' : '') . '।';
        $messagesEn[] = 'Source used: ' . $chosen['name'] . (count($real) > 1 ? ' (cross-checked ' . count($real) . ' sources)' : '') . '.';
    }

    $verdict = !count($real) ? 'NO_DATA' : ($mismatch ? 'MISMATCH' : ($incomplete ? 'INCOMPLETE' : ($yahooOnlyLowTf ? 'YAHOO_TF_BLOCK' : 'OK')));
    $srcOut = [];
    foreach ($sources as $s) $srcOut[] = ['name' => $s['name'], 'priority' => $s['priority'], 'fetchedAt' => $s['fetchedAt'], 'lastCandleAt' => $s['lastCandleAt'], 'bars' => $s['bars']];
    return ['sources' => $srcOut, 'chosen' => $chosen ? $chosen['name'] : null, 'mismatch' => $mismatch, 'mismatchDetail' => $mismatchDetail, 'yahooOnlyLowTf' => $yahooOnlyLowTf, 'incomplete' => $incomplete, 'incompleteDetail' => $incompleteDetail, 'verdict' => $verdict, 'messagesBn' => $messagesBn, 'messagesEn' => $messagesEn];
}

/* key আগে অ্যাডমিন প্যানেলের সুরক্ষিত স্টোর থেকে, না থাকলে .env (সার্ভার-দিক)। */
function tb_data_keys() {
    $store = function_exists('tb_ai_key_store') ? tb_ai_key_store() : [];
    $pick = function ($id, $envName) use ($store) {
        $panel = isset($store[$id]) ? trim((string) $store[$id]) : '';
        $raw = $panel !== '' ? $panel : (function_exists('tb_env') ? tb_env($envName) : getenv($envName));
        $raw = is_string($raw) ? $raw : '';
        $parts = array_values(array_filter(array_map('trim', explode(',', $raw)), function ($x) { return $x !== ''; }));
        return isset($parts[0]) ? $parts[0] : '';
    };
    return ['twelvedata' => $pick('twelvedata', 'TWELVE_DATA_API_KEY'), 'alphavantage' => $pick('alphavantage', 'ALPHA_VANTAGE_API_KEY'), 'tiingo' => $pick('tiingo', 'TIINGO_API_KEY'), 'polygon' => $pick('polygon', 'POLYGON_API_KEY')];
}

/* key-র উৎস (UI স্ট্যাটাস; key নিজে কখনো ফেরত যায় না)। */
function tb_data_key_sources() {
    $store = function_exists('tb_ai_key_store') ? tb_ai_key_store() : [];
    $one = function ($id, $envName) use ($store) {
        if (isset($store[$id]) && trim((string) $store[$id]) !== '') return 'panel';
        $e = function_exists('tb_env') ? tb_env($envName) : getenv($envName);
        return is_string($e) && trim($e) !== '' ? 'env' : 'none';
    };
    return ['twelvedata' => $one('twelvedata', 'TWELVE_DATA_API_KEY'), 'alphavantage' => $one('alphavantage', 'ALPHA_VANTAGE_API_KEY'), 'tiingo' => $one('tiingo', 'TIINGO_API_KEY'), 'polygon' => $one('polygon', 'POLYGON_API_KEY')];
}

/* একটি সোর্স থেকে আসল ক্যান্ডেল (ব্যর্থ হলে null — বানানো হয় না)। */
function tb_data_fetch_feed($source, $pair, $tf, $key, $now) {
    $tfs = tb_data_tf();
    if (!isset($tfs[$tf])) return null;
    $map = $tfs[$tf];
    $src = strtolower($source);
    if ($src === 'yahoo') {
        if (empty($pair['yahoo'])) return null;
        $hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
        foreach ($hosts as $host) {
            $url = $host . '/v8/finance/chart/' . rawurlencode($pair['yahoo']) . '?interval=' . $map['yahoo']['interval'] . '&range=' . $map['yahoo']['range'] . '&includePrePost=false';
            $raw = tb_http_get($url, 8, TB_MARKET_UA);
            if ($raw !== null) {
                $parsed = tb_data_parse_yahoo(json_decode($raw, true), !empty($map['yahoo']['aggregate']) ? $map['ms'] : null);
                if ($parsed) return ['source' => 'yahoo', 'pair' => $pair['symbol'], 'tf' => $tf, 'fetchedAt' => $now, 'candles' => $parsed];
            }
        }
        return null;
    }
    if ($src === 'twelvedata') {
        if (empty($pair['twelvedata']) || $key === '') return null;
        $url = 'https://api.twelvedata.com/time_series?symbol=' . rawurlencode($pair['twelvedata']) . '&interval=' . $map['td'] . '&outputsize=' . TB_DATA_TARGET_BARS . '&apikey=' . rawurlencode($key);
        $raw = tb_http_get($url, 10);
        if ($raw === null) return null;
        $parsed = tb_data_parse_td(json_decode($raw, true));
        return $parsed ? ['source' => 'twelvedata', 'pair' => $pair['symbol'], 'tf' => $tf, 'fetchedAt' => $now, 'candles' => $parsed] : null;
    }
    if ($src === 'alphavantage') {
        if (empty($pair['alphavantage']) || $key === '') return null;
        $parts = explode('/', $pair['alphavantage']);
        if (count($parts) < 2) return null;
        $url = 'https://www.alphavantage.co/query?function=' . $map['avFn'] . '&from_symbol=' . $parts[0] . '&to_symbol=' . $parts[1] . '&outputsize=full&apikey=' . rawurlencode($key);
        if ($map['av']) $url .= '&interval=' . $map['av'];
        $raw = tb_http_get($url, 12);
        if ($raw === null) return null;
        $parsed = tb_data_parse_av(json_decode($raw, true), !empty($map['avAggregate']) ? $map['ms'] : null);
        return $parsed ? ['source' => 'alphavantage', 'pair' => $pair['symbol'], 'tf' => $tf, 'fetchedAt' => $now, 'candles' => $parsed] : null;
    }
    if ($src === 'tiingo') {
        $freqs = tb_data_tiingo_freq();
        if ($key === '' || !isset($freqs[$tf])) return null;
        $start = gmdate('Y-m-d', (int) (($now - TB_DATA_TARGET_BARS * $map['ms'] * 2) / 1000));
        $url = 'https://api.tiingo.com/tiingo/fx/' . tb_data_tiingo_ticker($pair) . '/prices?startDate=' . $start . '&resampleFreq=' . $freqs[$tf] . '&token=' . rawurlencode($key);
        $raw = tb_http_get($url, 12);
        if ($raw === null) return null;
        $parsed = tb_data_parse_tiingo(json_decode($raw, true));
        return $parsed ? ['source' => 'tiingo', 'pair' => $pair['symbol'], 'tf' => $tf, 'fetchedAt' => $now, 'candles' => $parsed] : null;
    }
    if ($src === 'polygon') {
        $ptfs = tb_data_polygon_tf();
        if ($key === '' || !isset($ptfs[$tf])) return null;
        $pt = $ptfs[$tf];
        $from = (int) ($now - TB_DATA_TARGET_BARS * $map['ms'] * 2);
        $url = 'https://api.polygon.io/v2/aggs/ticker/' . tb_data_polygon_ticker($pair) . '/range/' . $pt['mult'] . '/' . $pt['span'] . '/' . $from . '/' . (int) $now . '?adjusted=true&sort=asc&limit=50000&apiKey=' . rawurlencode($key);
        $raw = tb_http_get($url, 12);
        if ($raw === null) return null;
        $parsed = tb_data_parse_polygon(json_decode($raw, true));
        return $parsed ? ['source' => 'polygon', 'pair' => $pair['symbol'], 'tf' => $tf, 'fetchedAt' => $now, 'candles' => $parsed] : null;
    }
    return null;
}

function tb_data_pick_chosen($feeds, $tf) {
    $real = array_values(array_filter($feeds, function ($f) { return count($f['candles']) > 0; }));
    if (!count($real)) return null;
    $lowTfs = tb_data_low_tfs();
    usort($real, function ($a, $b) use ($tf, $lowTfs) {
        $pa = tb_data_priority($a['source']); $pb = tb_data_priority($b['source']);
        $la = $a['candles'][count($a['candles']) - 1]['time']; $lb = $b['candles'][count($b['candles']) - 1]['time'];
        if (in_array($tf, $lowTfs, true)) return ($lb - $la) ?: ($pa - $pb);
        return ($pa - $pb) ?: ($lb - $la);
    });
    return $real[0];
}

/* প্রোগ্রাম-হিসাবকৃত ইন্ডিকেটর (Node botIndicators-র হুবহু মিরর)।
   rounding = floor(x·10^d + 0.5)/10^d — JS/PHP বিট-অভিন্ন ফলাফল। */
function tb_data_ind_round($v, $d) { $f = pow(10, $d); return floor($v * $f + 0.5) / $f; }
function tb_data_bot_indicators($candles, $pip, $digits) {
    $closes = [];
    foreach ($candles as $c) $closes[] = (float) $c['close'];
    $n = count($closes);
    $ema = function ($period) use ($closes, $n, $digits) {
        if ($n < $period) return null;
        $k = 2 / ($period + 1);
        $e = 0.0; for ($i = 0; $i < $period; $i++) $e += $closes[$i]; $e /= $period;
        for ($i = $period; $i < $n; $i++) $e = $closes[$i] * $k + $e * (1 - $k);
        return tb_data_ind_round($e, $digits);
    };
    $ema20 = $ema(20); $ema50 = $ema(50); $ema200 = $ema(200);
    $rsi14 = null;
    if ($n >= 15) {
        $gain = 0.0; $loss = 0.0;
        for ($i = 1; $i <= 14; $i++) { $d = $closes[$i] - $closes[$i - 1]; if ($d >= 0) $gain += $d; else $loss -= $d; }
        $ag = $gain / 14; $al = $loss / 14;
        for ($i = 15; $i < $n; $i++) { $d = $closes[$i] - $closes[$i - 1]; $ag = ($ag * 13 + max($d, 0)) / 14; $al = ($al * 13 + max(-$d, 0)) / 14; }
        $rsi14 = tb_data_ind_round($al == 0 ? 100 : 100 - 100 / (1 + $ag / $al), 1);
    }
    $atrPips = null;
    if ($n >= 15 && $pip > 0) {
        $trs = [];
        for ($i = 1; $i < $n; $i++) { $h = $candles[$i]['high']; $l = $candles[$i]['low']; $pc = $candles[$i - 1]['close']; $trs[] = max($h - $l, abs($h - $pc), abs($l - $pc)); }
        $a = 0.0; for ($i = 0; $i < 14; $i++) $a += $trs[$i]; $a /= 14;
        $tn = count($trs); for ($i = 14; $i < $tn; $i++) $a = ($a * 13 + $trs[$i]) / 14;
        $atrPips = tb_data_ind_round($a / $pip, 1);
    }
    $recent = array_slice($candles, -20);
    $swingHigh = null; $swingLow = null;
    if (count($recent)) {
        $hi = $recent[0]['high']; $lo = $recent[0]['low'];
        foreach ($recent as $c) { if ($c['high'] > $hi) $hi = $c['high']; if ($c['low'] < $lo) $lo = $c['low']; }
        $swingHigh = tb_data_ind_round($hi, $digits); $swingLow = tb_data_ind_round($lo, $digits);
    }
    $trend = 'RANGE';
    $last = $n ? $closes[$n - 1] : 0;
    if ($ema20 !== null && $ema50 !== null && $ema200 !== null) {
        if ($ema20 > $ema50 && $ema50 > $ema200 && $last > $ema20) $trend = 'UPTREND';
        elseif ($ema20 < $ema50 && $ema50 < $ema200 && $last < $ema20) $trend = 'DOWNTREND';
    }
    return ['ema20' => $ema20, 'ema50' => $ema50, 'ema200' => $ema200, 'rsi14' => $rsi14, 'atrPips' => $atrPips, 'swingHigh' => $swingHigh, 'swingLow' => $swingLow, 'trend' => $trend];
}
function tb_data_indicator_lines($pair, $pairCfg, $candles, $digits) {
    $pip = ($pairCfg && isset($pairCfg['pip'])) ? $pairCfg['pip'] : tb_data_pip_size($pair);
    $ind = tb_data_bot_indicators($candles, $pip, $digits);
    $fmt = function ($n) use ($digits) { return sprintf('%.' . $digits . 'f', $n); };
    $one = function ($n) { return sprintf('%.1f', $n); };
    $orDash = function ($v, $f) { return $v === null ? '—' : $f($v); };
    $trendBn = $ind['trend'] === 'UPTREND' ? 'ঊর্ধ্বমুখী' : ($ind['trend'] === 'DOWNTREND' ? 'নিম্নমুখী' : 'রেঞ্জ/মিশ্র');
    $l1 = 'ইন্ডিকেটর (প্রোগ্রাম-হিসাবকৃত): EMA20=' . $orDash($ind['ema20'], $fmt) . ' EMA50=' . $orDash($ind['ema50'], $fmt) . ' EMA200=' . $orDash($ind['ema200'], $fmt) . ' | RSI14=' . $orDash($ind['rsi14'], $one) . ' | ATR14=' . $orDash($ind['atrPips'], $one) . ' পিপ | ট্রেন্ড: ' . $trendBn;
    $l2 = 'সাপোর্ট/রেজিস্ট্যান্স (২০ ক্যান্ডেল): সাপোর্ট=' . $orDash($ind['swingLow'], $fmt) . ' রেজিস্ট্যান্স=' . $orDash($ind['swingHigh'], $fmt);
    return $l1 . "\n" . $l2;
}

function tb_data_build_summary($pair, $tf, $pairCfg, $status, $quality, $candles) {
    $head = 'পেয়ার: ' . $pair . ' | টাইমফ্রেম: ' . $tf;
    if ($status['verdict'] !== 'OK' || !count($candles)) {
        $reason = implode(' ', $status['messagesBn']);
        $word = $status['mismatch'] ? 'সোর্সে অমিল' : 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়';
        return $head . "\nডেটার অবস্থা: " . $reason . "\nনির্দেশ: ডেটা যাচাইযোগ্য নয় — কোনো এন্ট্রি/SL/টার্গেট সংখ্যা দেবেন না। স্পষ্ট বলুন \"" . $word . "\"।";
    }
    $last = $candles[count($candles) - 1];
    $digits = $pairCfg ? $pairCfg['digits'] : 5;
    $fmt = function ($n) use ($digits) { return sprintf('%.' . $digits . 'f', $n); };
    $recent = array_slice($candles, -12);
    $lines = [];
    foreach ($recent as $c) {
        $dt = gmdate('Y-m-d H:i', (int) ($c['time'] / 1000));
        $lines[] = $dt . ' UTC | O:' . $fmt($c['open']) . ' H:' . $fmt($c['high']) . ' L:' . $fmt($c['low']) . ' C:' . $fmt($c['close']);
    }
    $q = $quality ? 'ফ্রেশনেস: ' . $quality['freshness'] . ' (সর্বশেষ ক্যান্ডেল ' . $quality['ageMinutes'] . ' মিনিট আগে)' . ($quality['marketClosed'] ? ' [মার্কেট সাপ্তাহিক বন্ধ]' : '') : '';
    $parts = [$head, 'ব্যবহৃত সোর্স: ' . $status['chosen'] . (count($status['sources']) > 1 ? ' (' . count($status['sources']) . 'টি সোর্স মিলিয়ে যাচাই)' : '') . '।', $q, 'সর্বশেষ close: ' . $fmt($last['close']) . ' | ক্যান্ডেল সংখ্যা: ' . count($candles), tb_data_indicator_lines($pair, $pairCfg, $candles, $digits), 'সাম্প্রতিক ক্যান্ডেল (আসল ডেটা, UTC):'];
    $parts = array_merge($parts, $lines);
    $parts[] = 'নির্দেশ: উপরের আসল সংখ্যা ছাড়া অন্য কোনো দাম বানাবেন না। লট/RR/মূল্যের হিসাব প্রোগ্রাম করবে, আপনি শুধু ব্যাখ্যা দিন।';
    return implode("\n", array_filter($parts, function ($x) { return $x !== ''; }));
}

/** Research mode requires accepted real data before any model call. */
function tb_data_research_evidence($ctx) {
    if (!$ctx || empty($ctx['ok']) || ($ctx['verdict'] ?? '') !== 'OK' || empty($ctx['chosen']) || empty($ctx['quality']) || empty($ctx['candles']) || !is_array($ctx['candles'])) return null;
    $last = $ctx['candles'][count($ctx['candles']) - 1];
    if (empty($last['time']) || !is_numeric($last['time']) || !is_finite((float) $last['time']) || $last['time'] <= 0 || empty($ctx['fetchedAt']) || !is_numeric($ctx['fetchedAt']) || !is_finite((float) $ctx['fetchedAt']) || $ctx['fetchedAt'] <= 0 || $ctx['fetchedAt'] > 8640000000000000 || $last['time'] > $ctx['fetchedAt'] + 60000) return null;
    return ['pair' => $ctx['pair'], 'tf' => $ctx['tf'], 'source' => $ctx['chosen'], 'sourceCount' => count(array_filter($ctx['status']['sources'], function ($s) { return ($s['bars'] ?? 0) > 0; })),
        'lastCandleAt' => $last['time'], 'fetchedAt' => $ctx['fetchedAt'], 'bars' => count($ctx['candles']),
        'freshness' => $ctx['quality']['freshness'], 'marketClosed' => $ctx['quality']['marketClosed'], 'cached' => $ctx['cached']];
}

/** Arena must re-evaluate a cached candle window using the current clock. */
function tb_data_arena_evidence($ctx, $tf, $now) {
    $tfs = tb_data_tf();
    if (!is_array($ctx) || !isset($tfs[$tf]) || ($ctx['tf'] ?? '') !== $tf || empty($ctx['candles']) || !is_array($ctx['candles']) || count($ctx['candles']) < TB_DATA_MIN_BARS) return null;
    $last = $ctx['candles'][count($ctx['candles']) - 1];
    if (empty($last['time']) || !is_numeric($last['time']) || $last['time'] > $now + 60000 || empty($ctx['fetchedAt']) || $ctx['fetchedAt'] > $now + 60000) return null;
    $ctx['quality'] = tb_data_quality($ctx['candles'], $tfs[$tf]['ms'], $now);
    if ($ctx['quality']['freshness'] === 'STALE' || $ctx['quality']['marketClosed'] || $ctx['quality']['gaps'] > 6) return null;
    return tb_data_research_evidence($ctx);
}

/* অর্কেস্ট্রেশন + ফাইল ক্যাশ (Node getMarketContext-র মিরর)। */
function tb_data_cache_file() { return __DIR__ . '/.tradebd-forex-data.php'; }

function tb_data_get_context($pairSymbol, $tf, $knowledge, $keyMap, $force = false) {
    $now = tb_now_ms();
    $config = tb_data_load_config($knowledge);
    $pair = tb_data_find_pair($config, $pairSymbol);
    $cacheKey = strtoupper($pairSymbol) . '|' . $tf;
    $cacheFile = tb_data_cache_file();
    $cache = tb_store_load($cacheFile, ['version' => 1, 'entries' => []]);
    if (!$force && isset($cache['entries'][$cacheKey])) {
        $hit = $cache['entries'][$cacheKey];
        if ($now - $hit['at'] < $config['cacheMinutes'] * 60000) {
            $ctx = $hit['ctx']; $ctx['cached'] = true; return $ctx;
        }
    }
    $tfs = tb_data_tf();
    if (!$pair || !isset($tfs[$tf])) {
        $status = tb_data_cross_check([], $tf, $now, null);
        return ['pair' => $pairSymbol, 'tf' => $tf, 'ok' => false, 'verdict' => 'NO_DATA', 'status' => $status, 'quality' => null, 'chosen' => null, 'candles' => [], 'summaryBn' => tb_data_build_summary($pairSymbol, $tf, null, $status, null, []), 'fetchedAt' => $now, 'cached' => false];
    }
    $feeds = [];
    foreach ($config['sources'] as $src) {
        if ($src === 'broker') continue;
        $key = isset($keyMap[$src]) ? $keyMap[$src] : '';
        $feed = tb_data_fetch_feed($src, $pair, $tf, $key, $now);
        if ($feed) $feeds[] = $feed;
        if (!$config['crossCheck'] && count($feeds)) break;
    }
    $chosenFeed = tb_data_pick_chosen($feeds, $tf);
    $quality = $chosenFeed ? tb_data_quality($chosenFeed['candles'], $tfs[$tf]['ms'], $now) : null;
    $status = tb_data_cross_check($feeds, $tf, $now, $quality);
    $ok = $status['verdict'] === 'OK';
    $candles = $chosenFeed ? $chosenFeed['candles'] : [];
    $ctx = ['pair' => $pair['symbol'], 'tf' => $tf, 'ok' => $ok, 'verdict' => $status['verdict'], 'status' => $status, 'quality' => $quality, 'chosen' => $status['chosen'], 'candles' => $candles, 'summaryBn' => tb_data_build_summary($pair['symbol'], $tf, $pair, $status, $quality, $candles), 'fetchedAt' => $now, 'cached' => false];
    $cache['entries'][$cacheKey] = ['ctx' => $ctx, 'at' => $now];
    tb_store_save($cacheFile, $cache);
    return $ctx;
}

/* ------------------------------------------------------------------ */
/*  Key ডায়াগনস্টিক — একটি সোর্সের key আসলে কাজ করছে কি না            */
/*  (server-forex-data.ts-এর interpretDataSourceTest/testDataSource মিরর) */
/* ------------------------------------------------------------------ */

// HTTP প্রোব — status + body + json ফেরত দেয় (এরর কোডেও body হারায় না)।
function tb_data_http_probe($url, $timeoutSec, $userAgent = null) {
    $body = false; $code = 0;
    if (function_exists('curl_init')) {
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_FOLLOWLOCATION, true);
        if ($userAgent !== null) curl_setopt($ch, CURLOPT_USERAGENT, $userAgent);
        $body = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $http = ['timeout' => $timeoutSec, 'ignore_errors' => true];
        if ($userAgent !== null) $http['header'] = 'User-Agent: ' . $userAgent . "\r\n";
        $ctx = stream_context_create(['http' => $http]);
        $body = @file_get_contents($url, false, $ctx);
        if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) $code = (int) $m[1];
    }
    $ok = ($body !== false && $code >= 200 && $code < 300);
    $json = ($body !== false) ? json_decode($body, true) : null;
    return ['ok' => $ok, 'status' => $code, 'json' => $json];
}

// বিশুদ্ধ ব্যাখ্যা (নেটওয়ার্ক ছাড়া) — Node↔PHP প্যারিটি এখানে পরীক্ষা হয়।
function tb_data_test_interpret($source, $key, $ok, $status, $json) {
    $src = strtolower((string) $source);
    $keyPresent = ($src === 'yahoo') ? true : ($key !== '');
    $base = ['source' => $src, 'ok' => false, 'keyPresent' => $keyPresent, 'bars' => 0, 'lastClose' => null, 'apiMessage' => null, 'detailBn' => ''];
    if (!in_array($src, ['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'], true)) { $base['detailBn'] = 'অজানা সোর্স।'; return $base; }
    if ($src !== 'yahoo' && $key === '') { $base['detailBn'] = 'key নেই — আগে key যুক্ত করুন।'; return $base; }
    $apiMessage = null;
    if ($src === 'twelvedata' && is_array($json) && ((isset($json['status']) && $json['status'] === 'error') || isset($json['code']))) {
        $apiMessage = (string) (isset($json['message']) ? $json['message'] : (isset($json['code']) ? $json['code'] : ''));
    }
    if ($src === 'alphavantage' && is_array($json)) {
        if (isset($json['Error Message'])) $apiMessage = $json['Error Message'];
        elseif (isset($json['Note'])) $apiMessage = $json['Note'];
        elseif (isset($json['Information'])) $apiMessage = $json['Information'];
    }
    if ($src === 'yahoo' && is_array($json) && isset($json['chart']['error'])) {
        $err = $json['chart']['error'];
        $apiMessage = (string) (isset($err['description']) ? $err['description'] : (isset($err['code']) ? $err['code'] : ''));
    }
    if ($src === 'tiingo' && is_array($json) && isset($json['detail'])) {
        $apiMessage = (string) $json['detail'];
    }
    if ($src === 'polygon' && is_array($json) && isset($json['status']) && $json['status'] !== 'OK' && (isset($json['error']) || isset($json['message']))) {
        $apiMessage = (string) (isset($json['error']) ? $json['error'] : $json['message']);
    }
    $parsed = null;
    if ($src === 'yahoo') $parsed = tb_data_parse_yahoo($json, null);
    elseif ($src === 'twelvedata') $parsed = tb_data_parse_td($json);
    elseif ($src === 'tiingo') $parsed = tb_data_parse_tiingo($json);
    elseif ($src === 'polygon') $parsed = tb_data_parse_polygon($json);
    else $parsed = tb_data_parse_av($json, null);
    if ($parsed && count($parsed)) {
        $last = $parsed[count($parsed) - 1]['close'];
        $base['ok'] = true; $base['bars'] = count($parsed); $base['lastClose'] = $last;
        $base['detailBn'] = 'কাজ করছে — ' . count($parsed) . 'টি ক্যান্ডেল, সর্বশেষ দাম ' . $last . '।';
        return $base;
    }
    if ($apiMessage !== null && $apiMessage !== '') { $base['apiMessage'] = $apiMessage; $base['detailBn'] = 'API ত্রুটি: ' . $apiMessage; return $base; }
    if (!$ok) { $base['detailBn'] = 'সার্ভার সাড়া দেনি (HTTP ' . $status . ') — key ভুল বা কোটা শেষ হতে পারে।'; return $base; }
    $base['detailBn'] = 'ডেটা পাওয়া যায়নি — key ভুল/কোটা শেষ হতে পারে।';
    return $base;
}

// একটি সোর্সের key দিয়ে আসল EUR/USD 1h ডেটা এনে পরীক্ষা (শুধু ডায়াগনস্টিক)।
function tb_data_test_source($source, $key, $now) {
    $src = strtolower((string) $source);
    if (!in_array($src, ['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'], true)) return tb_data_test_interpret($src, $key, false, 0, null);
    if ($src !== 'yahoo' && $key === '') return tb_data_test_interpret($src, $key, false, 0, null);
    $pairs = tb_data_default_pairs();
    $pair = null; foreach ($pairs as $p) if ($p['symbol'] === 'EUR/USD') { $pair = $p; break; }
    $tfs = tb_data_tf(); $map = $tfs['1h'];
    $url = ''; $ua = null; $timeout = 10;
    if ($src === 'yahoo') {
        $url = 'https://query1.finance.yahoo.com/v8/finance/chart/' . rawurlencode($pair['yahoo']) . '?interval=' . $map['yahoo']['interval'] . '&range=' . $map['yahoo']['range'] . '&includePrePost=false';
        $ua = TB_MARKET_UA; $timeout = 8;
    } elseif ($src === 'twelvedata') {
        $url = 'https://api.twelvedata.com/time_series?symbol=' . rawurlencode($pair['twelvedata']) . '&interval=' . $map['td'] . '&outputsize=' . TB_DATA_TARGET_BARS . '&apikey=' . rawurlencode($key);
    } elseif ($src === 'tiingo') {
        $freqs = tb_data_tiingo_freq();
        $start = gmdate('Y-m-d', (int) (($now - TB_DATA_TARGET_BARS * $map['ms'] * 2) / 1000));
        $url = 'https://api.tiingo.com/tiingo/fx/' . tb_data_tiingo_ticker($pair) . '/prices?startDate=' . $start . '&resampleFreq=' . $freqs['1h'] . '&token=' . rawurlencode($key);
        $timeout = 12;
    } elseif ($src === 'polygon') {
        $ptfs = tb_data_polygon_tf(); $pt = $ptfs['1d']; // EOD ফ্রি — দৈনিক বার দিয়ে পরীক্ষা
        $from = (int) ($now - TB_DATA_TARGET_BARS * 86400000 * 2);
        $url = 'https://api.polygon.io/v2/aggs/ticker/' . tb_data_polygon_ticker($pair) . '/range/' . $pt['mult'] . '/' . $pt['span'] . '/' . $from . '/' . (int) $now . '?adjusted=true&sort=asc&limit=50000&apiKey=' . rawurlencode($key);
        $timeout = 12;
    } else {
        $parts = explode('/', $pair['alphavantage']); $from = $parts[0]; $to = isset($parts[1]) ? $parts[1] : '';
        $url = 'https://www.alphavantage.co/query?function=' . $map['avFn'] . '&from_symbol=' . $from . '&to_symbol=' . $to . '&outputsize=full&apikey=' . rawurlencode($key);
        if (!empty($map['av'])) $url .= '&interval=' . $map['av'];
        $timeout = 12;
    }
    $probe = tb_data_http_probe($url, $timeout, $ua);
    return tb_data_test_interpret($src, $key, $probe['ok'], $probe['status'], $probe['json']);
}

<?php
/**
 * Tradebd — AI Market Analysis engine (PHP port of server-analysis.ts).
 *
 * Pure functions only: indicators, deterministic rule engine, simulated
 * market fallback, Gemini refinement and performance math. Included by
 * api-analysis.php. The formulas, weights, guards and bilingual labels are
 * a 1:1 port of the Node engine so both backends behave identically.
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

/* ------------------------------------------------------------------ */
/* 32-bit helpers (JS Math.imul / >>> semantics for the simulation RNG) */
/* ------------------------------------------------------------------ */

function tb_imul($a, $b) {
    $a &= 0xFFFFFFFF; $b &= 0xFFFFFFFF;
    $ah = ($a >> 16) & 0xFFFF; $al = $a & 0xFFFF;
    $bh = ($b >> 16) & 0xFFFF; $bl = $b & 0xFFFF;
    return (($al * $bl) + (((($ah * $bl) + ($al * $bh)) << 16) & 0xFFFFFFFF)) & 0xFFFFFFFF;
}

function tb_hash_seed($str) {
    $h = 2166136261;
    $len = strlen($str);
    for ($i = 0; $i < $len; $i++) {
        $h ^= ord($str[$i]);
        $h = tb_imul($h, 16777619);
    }
    return $h & 0xFFFFFFFF;
}

/** mulberry32 PRNG — returns a closure yielding floats in [0,1). */
function tb_mulberry32($seed) {
    $a = $seed & 0xFFFFFFFF;
    return function () use (&$a) {
        $a = ($a + 0x6D2B79F5) & 0xFFFFFFFF;
        $t = tb_imul($a ^ ($a >> 15), 1 | $a);
        $t = (($t + tb_imul($t ^ ($t >> 7), 61 | $t)) & 0xFFFFFFFF) ^ $t;
        $t &= 0xFFFFFFFF;
        return (($t ^ ($t >> 14)) & 0xFFFFFFFF) / 4294967296;
    };
}

function tb_now_ms() { return (int) round(microtime(true) * 1000); }

/** Guarded data files: PHP-exit first line + JSON payload (সব ইঞ্জিন শেয়ার করে)। */
if (!function_exists('tb_store_load')) {
function tb_store_load($file, $default) {
    if (!file_exists($file)) return $default;
    $raw = @file_get_contents($file);
    if ($raw === false || $raw === '') return $default;
    $nl = strpos($raw, "\n");
    $json = $nl === false ? '' : substr($raw, $nl + 1);
    $decoded = json_decode($json, true);
    return is_array($decoded) ? $decoded : $default;
}
}
if (!function_exists('tb_store_save')) {
function tb_store_save($file, $data) {
    $content = "<?php http_response_code(403); exit('Forbidden'); ?>\n" . json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return @file_put_contents($file, $content, LOCK_EX) !== false;
}
}
function tb_round($v, $p) { return round($v, $p); }
function tb_num($v, $d) { return (float) number_format((float) $v, $d, '.', ''); }
function tb_fixed($v, $d) { return number_format((float) $v, $d, '.', ''); }

function tb_last($arr) {
    for ($i = count($arr) - 1; $i >= 0; $i--) {
        if ($arr[$i] !== null) return $arr[$i];
    }
    return null;
}

/** Stable sort (PHP < 8 usort is unstable; JS sort is stable). */
function tb_usort_stable(&$arr, $cmp) {
    $tmp = [];
    foreach ($arr as $i => $v) $tmp[] = [$v, $i];
    usort($tmp, function ($x, $y) use ($cmp) {
        $r = $cmp($x[0], $y[0]);
        return $r !== 0 ? $r : ($x[1] - $y[1]);
    });
    $arr = array_map(function ($p) { return $p[0]; }, $tmp);
}

/* ------------------------------------------------------------------ */
/* Asset & timeframe whitelist                                         */
/* ------------------------------------------------------------------ */

function tb_assets() {
    return [
        ['id' => 'btc-usdt', 'symbol' => 'BTC/USDT', 'name' => 'Bitcoin', 'nameBn' => 'বিটকয়েন', 'category' => 'crypto', 'binance' => 'BTCUSDT', 'yahoo' => 'BTC-USD', 'basePrice' => 67450, 'precision' => 2, 'volatility' => 0.0045],
        ['id' => 'eth-usdt', 'symbol' => 'ETH/USDT', 'name' => 'Ethereum', 'nameBn' => 'ইথেরিয়াম', 'category' => 'crypto', 'binance' => 'ETHUSDT', 'yahoo' => 'ETH-USD', 'basePrice' => 3480, 'precision' => 2, 'volatility' => 0.005],
        ['id' => 'sol-usdt', 'symbol' => 'SOL/USDT', 'name' => 'Solana', 'nameBn' => 'সোলানা', 'category' => 'crypto', 'binance' => 'SOLUSDT', 'yahoo' => 'SOL-USD', 'basePrice' => 178.5, 'precision' => 2, 'volatility' => 0.007],
        ['id' => 'bnb-usdt', 'symbol' => 'BNB/USDT', 'name' => 'BNB', 'nameBn' => 'বিএনবি', 'category' => 'crypto', 'binance' => 'BNBUSDT', 'yahoo' => 'BNB-USD', 'basePrice' => 595.2, 'precision' => 2, 'volatility' => 0.004],
        ['id' => 'xrp-usdt', 'symbol' => 'XRP/USDT', 'name' => 'XRP', 'nameBn' => 'এক্সআরপি', 'category' => 'crypto', 'binance' => 'XRPUSDT', 'yahoo' => 'XRP-USD', 'basePrice' => 0.624, 'precision' => 4, 'volatility' => 0.006],
        ['id' => 'eur-usd', 'symbol' => 'EUR/USD', 'name' => 'Euro / US Dollar', 'nameBn' => 'ইউরো / ইউএস ডলার', 'category' => 'forex', 'twelveData' => 'EUR/USD', 'yahoo' => 'EURUSD=X', 'basePrice' => 1.0842, 'precision' => 5, 'volatility' => 0.0009],
        ['id' => 'gbp-usd', 'symbol' => 'GBP/USD', 'name' => 'Pound / US Dollar', 'nameBn' => 'পাউন্ড / ইউএস ডলার', 'category' => 'forex', 'twelveData' => 'GBP/USD', 'yahoo' => 'GBPUSD=X', 'basePrice' => 1.2718, 'precision' => 5, 'volatility' => 0.0011],
        ['id' => 'usd-jpy', 'symbol' => 'USD/JPY', 'name' => 'US Dollar / Yen', 'nameBn' => 'ইউএস ডলার / ইয়েন', 'category' => 'forex', 'twelveData' => 'USD/JPY', 'yahoo' => 'USDJPY=X', 'basePrice' => 151.42, 'precision' => 3, 'volatility' => 0.001],
        ['id' => 'usd-chf', 'symbol' => 'USD/CHF', 'name' => 'US Dollar / Swiss Franc', 'nameBn' => 'ইউএস ডলার / সুইস ফ্রাঙ্ক', 'category' => 'forex', 'twelveData' => 'USD/CHF', 'yahoo' => 'USDCHF=X', 'basePrice' => 0.9012, 'precision' => 5, 'volatility' => 0.0009],
        ['id' => 'aud-usd', 'symbol' => 'AUD/USD', 'name' => 'Australian Dollar / US Dollar', 'nameBn' => 'অস্ট্রেলিয়ান ডলার / ইউএস ডলার', 'category' => 'forex', 'twelveData' => 'AUD/USD', 'yahoo' => 'AUDUSD=X', 'basePrice' => 0.6584, 'precision' => 5, 'volatility' => 0.0012],
        ['id' => 'usd-cad', 'symbol' => 'USD/CAD', 'name' => 'US Dollar / Canadian Dollar', 'nameBn' => 'ইউএস ডলার / কানাডিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'USD/CAD', 'yahoo' => 'USDCAD=X', 'basePrice' => 1.3642, 'precision' => 5, 'volatility' => 0.0009],
        ['id' => 'nzd-usd', 'symbol' => 'NZD/USD', 'name' => 'New Zealand Dollar / US Dollar', 'nameBn' => 'নিউজিল্যান্ড ডলার / ইউএস ডলার', 'category' => 'forex', 'twelveData' => 'NZD/USD', 'yahoo' => 'NZDUSD=X', 'basePrice' => 0.6012, 'precision' => 5, 'volatility' => 0.0013],
        ['id' => 'eur-gbp', 'symbol' => 'EUR/GBP', 'name' => 'Euro / Pound', 'nameBn' => 'ইউরো / পাউন্ড', 'category' => 'forex', 'twelveData' => 'EUR/GBP', 'yahoo' => 'EURGBP=X', 'basePrice' => 0.8524, 'precision' => 5, 'volatility' => 0.0008],
        ['id' => 'eur-jpy', 'symbol' => 'EUR/JPY', 'name' => 'Euro / Yen', 'nameBn' => 'ইউরো / ইয়েন', 'category' => 'forex', 'twelveData' => 'EUR/JPY', 'yahoo' => 'EURJPY=X', 'basePrice' => 164.18, 'precision' => 3, 'volatility' => 0.0011],
        ['id' => 'gbp-jpy', 'symbol' => 'GBP/JPY', 'name' => 'Pound / Yen', 'nameBn' => 'পাউন্ড / ইয়েন', 'category' => 'forex', 'twelveData' => 'GBP/JPY', 'yahoo' => 'GBPJPY=X', 'basePrice' => 192.54, 'precision' => 3, 'volatility' => 0.0013],
        ['id' => 'eur-chf', 'symbol' => 'EUR/CHF', 'name' => 'Euro / Swiss Franc', 'nameBn' => 'ইউরো / সুইস ফ্রাঙ্ক', 'category' => 'forex', 'twelveData' => 'EUR/CHF', 'yahoo' => 'EURCHF=X', 'basePrice' => 0.9768, 'precision' => 5, 'volatility' => 0.0007],
        ['id' => 'aud-jpy', 'symbol' => 'AUD/JPY', 'name' => 'Australian Dollar / Yen', 'nameBn' => 'অস্ট্রেলিয়ান ডলার / ইয়েন', 'category' => 'forex', 'twelveData' => 'AUD/JPY', 'yahoo' => 'AUDJPY=X', 'basePrice' => 99.68, 'precision' => 3, 'volatility' => 0.0014],
        ['id' => 'chf-jpy', 'symbol' => 'CHF/JPY', 'name' => 'Swiss Franc / Yen', 'nameBn' => 'সুইস ফ্রাঙ্ক / ইয়েন', 'category' => 'forex', 'twelveData' => 'CHF/JPY', 'yahoo' => 'CHFJPY=X', 'basePrice' => 168.02, 'precision' => 3, 'volatility' => 0.0011],
        ['id' => 'cad-jpy', 'symbol' => 'CAD/JPY', 'name' => 'Canadian Dollar / Yen', 'nameBn' => 'কানাডিয়ান ডলার / ইয়েন', 'category' => 'forex', 'twelveData' => 'CAD/JPY', 'yahoo' => 'CADJPY=X', 'basePrice' => 111.02, 'precision' => 3, 'volatility' => 0.0012],
        ['id' => 'nzd-jpy', 'symbol' => 'NZD/JPY', 'name' => 'New Zealand Dollar / Yen', 'nameBn' => 'নিউজিল্যান্ড ডলার / ইয়েন', 'category' => 'forex', 'twelveData' => 'NZD/JPY', 'yahoo' => 'NZDJPY=X', 'basePrice' => 91.04, 'precision' => 3, 'volatility' => 0.0015],
        ['id' => 'eur-aud', 'symbol' => 'EUR/AUD', 'name' => 'Euro / Australian Dollar', 'nameBn' => 'ইউরো / অস্ট্রেলিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'EUR/AUD', 'yahoo' => 'EURAUD=X', 'basePrice' => 1.6468, 'precision' => 5, 'volatility' => 0.0011],
        ['id' => 'eur-cad', 'symbol' => 'EUR/CAD', 'name' => 'Euro / Canadian Dollar', 'nameBn' => 'ইউরো / কানাডিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'EUR/CAD', 'yahoo' => 'EURCAD=X', 'basePrice' => 1.4792, 'precision' => 5, 'volatility' => 0.001],
        ['id' => 'gbp-aud', 'symbol' => 'GBP/AUD', 'name' => 'Pound / Australian Dollar', 'nameBn' => 'পাউন্ড / অস্ট্রেলিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'GBP/AUD', 'yahoo' => 'GBPAUD=X', 'basePrice' => 1.9318, 'precision' => 5, 'volatility' => 0.0013],
        ['id' => 'gbp-cad', 'symbol' => 'GBP/CAD', 'name' => 'Pound / Canadian Dollar', 'nameBn' => 'পাউন্ড / কানাডিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'GBP/CAD', 'yahoo' => 'GBPCAD=X', 'basePrice' => 1.7324, 'precision' => 5, 'volatility' => 0.0012],
        ['id' => 'aud-nzd', 'symbol' => 'AUD/NZD', 'name' => 'Australian Dollar / New Zealand Dollar', 'nameBn' => 'অস্ট্রেলিয়ান ডলার / নিউজিল্যান্ড ডলার', 'category' => 'forex', 'twelveData' => 'AUD/NZD', 'yahoo' => 'AUDNZD=X', 'basePrice' => 1.0952, 'precision' => 5, 'volatility' => 0.0009],
        ['id' => 'aud-cad', 'symbol' => 'AUD/CAD', 'name' => 'Australian Dollar / Canadian Dollar', 'nameBn' => 'অস্ট্রেলিয়ান ডলার / কানাডিয়ান ডলার', 'category' => 'forex', 'twelveData' => 'AUD/CAD', 'yahoo' => 'AUDCAD=X', 'basePrice' => 0.8984, 'precision' => 5, 'volatility' => 0.0011],
        ['id' => 'usd-sgd', 'symbol' => 'USD/SGD', 'name' => 'US Dollar / Singapore Dollar', 'nameBn' => 'ইউএস ডলার / সিঙ্গাপুর ডলার', 'category' => 'forex', 'twelveData' => 'USD/SGD', 'yahoo' => 'USDSGD=X', 'basePrice' => 1.3428, 'precision' => 5, 'volatility' => 0.0006],
        ['id' => 'usd-hkd', 'symbol' => 'USD/HKD', 'name' => 'US Dollar / Hong Kong Dollar', 'nameBn' => 'ইউএস ডলার / হংকং ডলার', 'category' => 'forex', 'twelveData' => 'USD/HKD', 'yahoo' => 'USDHKD=X', 'basePrice' => 7.8124, 'precision' => 5, 'volatility' => 0.0002],
        ['id' => 'usd-mxn', 'symbol' => 'USD/MXN', 'name' => 'US Dollar / Mexican Peso', 'nameBn' => 'ইউএস ডলার / মেক্সিকান পেসো', 'category' => 'forex', 'twelveData' => 'USD/MXN', 'yahoo' => 'USDMXN=X', 'basePrice' => 17.124, 'precision' => 4, 'volatility' => 0.0018],
        ['id' => 'usd-zar', 'symbol' => 'USD/ZAR', 'name' => 'US Dollar / South African Rand', 'nameBn' => 'ইউএস ডলার / দক্ষিণ আফ্রিকান র্যান্ড', 'category' => 'forex', 'twelveData' => 'USD/ZAR', 'yahoo' => 'USDZAR=X', 'basePrice' => 18.642, 'precision' => 4, 'volatility' => 0.0022],
        ['id' => 'usd-try', 'symbol' => 'USD/TRY', 'name' => 'US Dollar / Turkish Lira', 'nameBn' => 'ইউএস ডলার / তুর্কি লিরা', 'category' => 'forex', 'twelveData' => 'USD/TRY', 'yahoo' => 'USDTRY=X', 'basePrice' => 32.418, 'precision' => 4, 'volatility' => 0.0028],
        ['id' => 'xau-usd', 'symbol' => 'XAU/USD', 'name' => 'Gold', 'nameBn' => 'স্বর্ণ (গোল্ড)', 'category' => 'forex', 'twelveData' => 'XAU/USD', 'yahoo' => 'XAUUSD=X', 'basePrice' => 2385.4, 'precision' => 2, 'volatility' => 0.0022],
        ['id' => 'xag-usd', 'symbol' => 'XAG/USD', 'name' => 'Silver', 'nameBn' => 'রূপা (সিলভার)', 'category' => 'forex', 'twelveData' => 'XAG/USD', 'yahoo' => 'XAGUSD=X', 'basePrice' => 28.142, 'precision' => 3, 'volatility' => 0.0032],
    ];
}

function tb_scan_asset_ids() { return ['btc-usdt', 'eth-usdt', 'sol-usdt', 'eur-usd', 'gbp-usd', 'usd-jpy', 'xau-usd']; }

function tb_timeframes() {
    return [
        '5m' => ['ms' => 300000, 'binance' => '5m', 'twelveData' => '5min', 'label' => '5 min'],
        '15m' => ['ms' => 900000, 'binance' => '15m', 'twelveData' => '15min', 'label' => '15 min'],
        '1h' => ['ms' => 3600000, 'binance' => '1h', 'twelveData' => '1h', 'label' => '1 hour'],
        '4h' => ['ms' => 14400000, 'binance' => '4h', 'twelveData' => '4h', 'label' => '4 hours'],
        '1d' => ['ms' => 86400000, 'binance' => '1d', 'twelveData' => '1day', 'label' => '1 day'],
        '1w' => ['ms' => 604800000, 'binance' => '1w', 'twelveData' => '1week', 'label' => '1 week'],
    ];
}

function tb_htf_map() {
    return ['5m' => '15m', '15m' => '1h', '1h' => '4h', '4h' => '1d', '1d' => '1w', '1w' => null];
}

/* Yahoo Finance chart interval + range per timeframe (keyless live source).
 * Yahoo has no native 4h interval → aggregate 60m candles into 4h UTC buckets. */
function tb_yahoo_tf() {
    return [
        '5m' => ['interval' => '5m', 'range' => '5d'],
        '15m' => ['interval' => '15m', 'range' => '1mo'],
        '1h' => ['interval' => '60m', 'range' => '1mo'],
        '4h' => ['interval' => '60m', 'range' => '3mo', 'aggregate' => true],
        '1d' => ['interval' => '1d', 'range' => '2y'],
        '1w' => ['interval' => '1wk', 'range' => 'max'],
    ];
}

/* Roll fine-grained candles up into fixed UTC-aligned buckets (60m → 4h). */
function tb_aggregate_to_timeframe($candles, $tfMs) {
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

/* Parse a Yahoo Finance v8 chart response into candles (optionally aggregated). */
function tb_parse_yahoo($raw, $targetTfMs = null) {
    $json = json_decode($raw, true);
    if (!is_array($json) || !isset($json['chart']['result'][0]) || !is_array($json['chart']['result'][0])) return null;
    $result = $json['chart']['result'][0];
    if (!isset($result['timestamp']) || !is_array($result['timestamp'])) return null;
    if (!isset($result['indicators']['quote'][0]) || !is_array($result['indicators']['quote'][0])) return null;
    $ts = $result['timestamp'];
    $quote = $result['indicators']['quote'][0];
    $candles = [];
    $n = count($ts);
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
    usort($candles, function ($a, $b) { return $a['time'] <=> $b['time']; });
    $out = $targetTfMs ? tb_aggregate_to_timeframe($candles, $targetTfMs) : $candles;
    $out = array_slice($out, -300);
    return count($out) >= 60 ? $out : null;
}

/* ------------------------------------------------------------------ */
/* Indicators (1:1 port of src/utils/indicators.ts)                    */
/* ------------------------------------------------------------------ */

function tb_ema($candles, $period) {
    $n = count($candles);
    $result = array_fill(0, $n, null);
    if ($n < $period) return $result;
    $k = 2 / ($period + 1);
    $sum = 0.0;
    for ($i = 0; $i < $period; $i++) $sum += $candles[$i]['close'];
    $ema = $sum / $period;
    $result[$period - 1] = $ema;
    for ($i = $period; $i < $n; $i++) {
        $ema = $candles[$i]['close'] * $k + $ema * (1 - $k);
        $result[$i] = $ema;
    }
    return $result;
}

function tb_rsi($candles, $period = 14) {
    $n = count($candles);
    $result = array_fill(0, $n, null);
    if ($n <= $period) return $result;
    $gains = 0.0; $losses = 0.0;
    for ($i = 1; $i <= $period; $i++) {
        $change = $candles[$i]['close'] - $candles[$i - 1]['close'];
        if ($change >= 0) $gains += $change; else $losses += abs($change);
    }
    $avgGain = $gains / $period;
    $avgLoss = $losses / $period;
    $rs = $avgLoss == 0 ? 100 : $avgGain / $avgLoss;
    $result[$period] = 100 - 100 / (1 + $rs);
    for ($i = $period + 1; $i < $n; $i++) {
        $change = $candles[$i]['close'] - $candles[$i - 1]['close'];
        $currentGain = $change >= 0 ? $change : 0;
        $currentLoss = $change < 0 ? abs($change) : 0;
        $avgGain = ($avgGain * ($period - 1) + $currentGain) / $period;
        $avgLoss = ($avgLoss * ($period - 1) + $currentLoss) / $period;
        if ($avgLoss == 0) { $result[$i] = 100; }
        else { $currentRS = $avgGain / $avgLoss; $result[$i] = 100 - 100 / (1 + $currentRS); }
    }
    return $result;
}

function tb_bb($candles, $period = 20, $stdDevMultiplier = 2) {
    $n = count($candles);
    $upper = array_fill(0, $n, null);
    $middle = array_fill(0, $n, null);
    $lower = array_fill(0, $n, null);
    if ($n < $period) return ['upper' => $upper, 'middle' => $middle, 'lower' => $lower];
    for ($i = $period - 1; $i < $n; $i++) {
        $sum = 0.0;
        for ($j = $i - $period + 1; $j <= $i; $j++) $sum += $candles[$j]['close'];
        $sma = $sum / $period;
        $middle[$i] = $sma;
        $varianceSum = 0.0;
        for ($j = $i - $period + 1; $j <= $i; $j++) $varianceSum += pow($candles[$j]['close'] - $sma, 2);
        $stdDev = sqrt($varianceSum / $period);
        $upper[$i] = $sma + $stdDevMultiplier * $stdDev;
        $lower[$i] = $sma - $stdDevMultiplier * $stdDev;
    }
    return ['upper' => $upper, 'middle' => $middle, 'lower' => $lower];
}

function tb_macd($candles, $fastPeriod = 12, $slowPeriod = 26, $signalPeriod = 9) {
    $len = count($candles);
    $macd = array_fill(0, $len, null);
    $signal = array_fill(0, $len, null);
    $histogram = array_fill(0, $len, null);
    if ($len < $slowPeriod + $signalPeriod) return ['macd' => $macd, 'signal' => $signal, 'histogram' => $histogram];
    $emaFast = tb_ema($candles, $fastPeriod);
    $emaSlow = tb_ema($candles, $slowPeriod);
    for ($i = 0; $i < $len; $i++) {
        if ($emaFast[$i] !== null && $emaSlow[$i] !== null) $macd[$i] = $emaFast[$i] - $emaSlow[$i];
    }
    $firstMacdIdx = -1;
    for ($i = 0; $i < $len; $i++) { if ($macd[$i] !== null) { $firstMacdIdx = $i; break; } }
    if ($firstMacdIdx === -1 || $firstMacdIdx + $signalPeriod > $len) {
        return ['macd' => $macd, 'signal' => $signal, 'histogram' => $histogram];
    }
    $k = 2 / ($signalPeriod + 1);
    $seed = 0.0;
    for ($i = $firstMacdIdx; $i < $firstMacdIdx + $signalPeriod; $i++) $seed += $macd[$i];
    $sig = $seed / $signalPeriod;
    $sigIdx = $firstMacdIdx + $signalPeriod - 1;
    $signal[$sigIdx] = $sig;
    $histogram[$sigIdx] = $macd[$sigIdx] - $sig;
    for ($i = $sigIdx + 1; $i < $len; $i++) {
        $m = $macd[$i];
        $sig = $m * $k + $sig * (1 - $k);
        $signal[$i] = $sig;
        $histogram[$i] = $m - $sig;
    }
    return ['macd' => $macd, 'signal' => $signal, 'histogram' => $histogram];
}

function tb_atr($candles, $period = 14) {
    $len = count($candles);
    $result = array_fill(0, $len, null);
    if ($len <= $period) return $result;
    $trueRanges = array_fill(0, $len, 0);
    $trueRanges[0] = $candles[0]['high'] - $candles[0]['low'];
    for ($i = 1; $i < $len; $i++) {
        $c = $candles[$i];
        $prevClose = $candles[$i - 1]['close'];
        $trueRanges[$i] = max($c['high'] - $c['low'], abs($c['high'] - $prevClose), abs($c['low'] - $prevClose));
    }
    $sum = 0.0;
    for ($i = 1; $i <= $period; $i++) $sum += $trueRanges[$i];
    $atr = $sum / $period;
    $result[$period] = $atr;
    for ($i = $period + 1; $i < $len; $i++) {
        $atr = ($atr * ($period - 1) + $trueRanges[$i]) / $period;
        $result[$i] = $atr;
    }
    return $result;
}

function tb_adx($candles, $period = 14) {
    $len = count($candles);
    $adx = array_fill(0, $len, null);
    $plusDI = array_fill(0, $len, null);
    $minusDI = array_fill(0, $len, null);
    if ($len < $period * 2 + 1) return ['adx' => $adx, 'plusDI' => $plusDI, 'minusDI' => $minusDI];
    $tr = array_fill(0, $len, 0);
    $plusDM = array_fill(0, $len, 0);
    $minusDM = array_fill(0, $len, 0);
    for ($i = 1; $i < $len; $i++) {
        $c = $candles[$i]; $p = $candles[$i - 1];
        $tr[$i] = max($c['high'] - $c['low'], abs($c['high'] - $p['close']), abs($c['low'] - $p['close']));
        $up = $c['high'] - $p['high'];
        $down = $p['low'] - $c['low'];
        $plusDM[$i] = ($up > $down && $up > 0) ? $up : 0;
        $minusDM[$i] = ($down > $up && $down > 0) ? $down : 0;
    }
    $trS = 0.0; $pdmS = 0.0; $mdmS = 0.0;
    for ($i = 1; $i <= $period; $i++) { $trS += $tr[$i]; $pdmS += $plusDM[$i]; $mdmS += $minusDM[$i]; }
    $dx = array_fill(0, $len, null);
    $computeDI = function ($i) use (&$trS, &$pdmS, &$mdmS, &$plusDI, &$minusDI, &$dx) {
        if ($trS <= 0) return;
        $pdi = (100 * $pdmS) / $trS;
        $mdi = (100 * $mdmS) / $trS;
        $plusDI[$i] = $pdi;
        $minusDI[$i] = $mdi;
        $sum = $pdi + $mdi;
        $dx[$i] = $sum > 0 ? (100 * abs($pdi - $mdi)) / $sum : 0;
    };
    $computeDI($period);
    for ($i = $period + 1; $i < $len; $i++) {
        $trS = $trS - $trS / $period + $tr[$i];
        $pdmS = $pdmS - $pdmS / $period + $plusDM[$i];
        $mdmS = $mdmS - $mdmS / $period + $minusDM[$i];
        $computeDI($i);
    }
    $firstDx = $period;
    $seedEnd = $firstDx + $period - 1;
    if ($seedEnd >= $len) return ['adx' => $adx, 'plusDI' => $plusDI, 'minusDI' => $minusDI];
    $seed = 0.0; $count = 0;
    for ($i = $firstDx; $i <= $seedEnd; $i++) { if ($dx[$i] !== null) { $seed += $dx[$i]; $count++; } }
    if ($count === 0) return ['adx' => $adx, 'plusDI' => $plusDI, 'minusDI' => $minusDI];
    $adxVal = $seed / $count;
    $adx[$seedEnd] = $adxVal;
    for ($i = $seedEnd + 1; $i < $len; $i++) {
        if ($dx[$i] === null) continue;
        $adxVal = ($adxVal * ($period - 1) + $dx[$i]) / $period;
        $adx[$i] = $adxVal;
    }
    return ['adx' => $adx, 'plusDI' => $plusDI, 'minusDI' => $minusDI];
}

function tb_key_levels($candles, $tolerancePercent = 0.008) {
    $n = count($candles);
    if ($n < 15) return [];
    $pivotHighs = []; $pivotLows = [];
    $window = 4;
    for ($i = $window; $i < $n - $window; $i++) {
        $isHigh = true; $isLow = true;
        for ($j = $i - $window; $j <= $i + $window; $j++) {
            if ($j === $i) continue;
            if ($candles[$j]['high'] > $candles[$i]['high']) $isHigh = false;
            if ($candles[$j]['low'] < $candles[$i]['low']) $isLow = false;
        }
        if ($isHigh) $pivotHighs[] = $candles[$i]['high'];
        if ($isLow) $pivotLows[] = $candles[$i]['low'];
    }
    $clusters = [];
    $clusterPoints = function ($points, $type) use (&$clusters, $tolerancePercent) {
        foreach ($points as $p) {
            $matched = false;
            foreach ($clusters as &$c) {
                if ($c['type'] !== $type) continue;
                $avg = $c['sum'] / $c['count'];
                if (abs($p - $avg) / $avg < $tolerancePercent) {
                    $c['sum'] += $p; $c['count'] += 1; $matched = true; break;
                }
            }
            unset($c);
            if (!$matched) $clusters[] = ['sum' => $p, 'count' => 1, 'type' => $type];
        }
    };
    $clusterPoints($pivotHighs, 'RESISTANCE');
    $clusterPoints($pivotLows, 'SUPPORT');
    $strongClusters = array_values(array_filter($clusters, function ($c) { return $c['count'] >= 2; }));
    $sourceClusters = count($strongClusters) >= 2 ? $strongClusters : $clusters;
    $pick = function ($type) use ($sourceClusters) {
        $filtered = array_values(array_filter($sourceClusters, function ($c) use ($type) { return $c['type'] === $type; }));
        $filtered = array_slice($filtered, -2);
        return array_map(function ($c) {
            return ['price' => $c['sum'] / $c['count'], 'type' => $c['type'], 'strength' => min(5, $c['count'])];
        }, $filtered);
    };
    return array_merge($pick('SUPPORT'), $pick('RESISTANCE'));
}

/* ------------------------------------------------------------------ */
/* Advanced indicators (1:1 port of the Node additions)                */
/* ------------------------------------------------------------------ */

function tb_stochastic($candles, $period = 14, $smoothK = 3, $smoothD = 3) {
    $n = count($candles);
    $rawK = array_fill(0, $n, null);
    $k = array_fill(0, $n, null);
    $d = array_fill(0, $n, null);
    for ($i = $period - 1; $i < $n; $i++) {
        $hh = -INF; $ll = INF;
        for ($j = $i - $period + 1; $j <= $i; $j++) {
            if ($candles[$j]['high'] > $hh) $hh = $candles[$j]['high'];
            if ($candles[$j]['low'] < $ll) $ll = $candles[$j]['low'];
        }
        $range = $hh - $ll;
        $rawK[$i] = $range > 0 ? (100 * ($candles[$i]['close'] - $ll)) / $range : 50;
    }
    $sma = function ($src, $win, &$out) use ($n) {
        for ($i = 0; $i < $n; $i++) {
            if ($i < $win - 1) continue;
            $sum = 0; $ok = true;
            for ($j = $i - $win + 1; $j <= $i; $j++) {
                if ($src[$j] === null) { $ok = false; break; }
                $sum += $src[$j];
            }
            if ($ok) $out[$i] = $sum / $win;
        }
    };
    $sma($rawK, $smoothK, $k);
    $sma($k, $smoothD, $d);
    return ['k' => $k, 'd' => $d];
}

function tb_rsi_divergence($candles, $rsi) {
    $n = count($candles);
    if ($n < 30) return null;
    $start = max(2, $n - 40);
    $end = $n - 3;
    $lows = []; $highs = [];
    for ($i = $start; $i <= $end; $i++) {
        if ($rsi[$i] === null) continue;
        $c = $candles[$i];
        if ($c['low'] < $candles[$i - 1]['low'] && $c['low'] < $candles[$i + 1]['low'] && $c['low'] <= $candles[$i - 2]['low'] && $c['low'] <= $candles[$i + 2]['low']) $lows[] = $i;
        if ($c['high'] > $candles[$i - 1]['high'] && $c['high'] > $candles[$i + 1]['high'] && $c['high'] >= $candles[$i - 2]['high'] && $c['high'] >= $candles[$i + 2]['high']) $highs[] = $i;
    }
    if (count($lows) >= 2) {
        $a = $lows[count($lows) - 2]; $b = $lows[count($lows) - 1];
        $ra = $rsi[$a]; $rb = $rsi[$b];
        if ($candles[$b]['low'] < $candles[$a]['low'] && $rb > $ra + 2 && $ra < 45) {
            return ['type' => 'BULLISH', 'priceA' => $candles[$a]['low'], 'priceB' => $candles[$b]['low'], 'rsiA' => $ra, 'rsiB' => $rb];
        }
    }
    if (count($highs) >= 2) {
        $a = $highs[count($highs) - 2]; $b = $highs[count($highs) - 1];
        $ra = $rsi[$a]; $rb = $rsi[$b];
        if ($candles[$b]['high'] > $candles[$a]['high'] && $rb < $ra - 2 && $ra > 55) {
            return ['type' => 'BEARISH', 'priceA' => $candles[$a]['high'], 'priceB' => $candles[$b]['high'], 'rsiA' => $ra, 'rsiB' => $rb];
        }
    }
    return null;
}

function tb_donchian($candles, $period = 20) {
    $n = count($candles);
    if ($n < $period + 1) return null;
    $upper = -INF; $lower = INF;
    for ($j = $n - $period - 1; $j <= $n - 2; $j++) {
        if ($candles[$j]['high'] > $upper) $upper = $candles[$j]['high'];
        if ($candles[$j]['low'] < $lower) $lower = $candles[$j]['low'];
    }
    $close = $candles[$n - 1]['close'];
    $breakout = $close > $upper ? 'UP' : ($close < $lower ? 'DOWN' : null);
    return ['upper' => $upper, 'lower' => $lower, 'breakout' => $breakout];
}

function tb_pivots($candles, $precision) {
    $n = count($candles);
    if ($n < 2) return null;
    $prev = $candles[$n - 2];
    $p = ($prev['high'] + $prev['low'] + $prev['close']) / 3;
    return [
        'p' => tb_round($p, $precision),
        'r1' => tb_round(2 * $p - $prev['low'], $precision),
        's1' => tb_round(2 * $p - $prev['high'], $precision),
        'r2' => tb_round($p + ($prev['high'] - $prev['low']), $precision),
        's2' => tb_round($p - ($prev['high'] - $prev['low']), $precision),
        'r3' => tb_round($prev['high'] + 2 * ($p - $prev['low']), $precision),
        's3' => tb_round($prev['low'] - 2 * ($prev['high'] - $p), $precision),
    ];
}

function tb_supertrend($candles, $period = 10, $mult = 3) {
    $n = count($candles);
    if ($n < $period + 2) return null;
    $atr = tb_atr($candles, $period);
    $prevFU = null; $prevFL = null; $prevSt = null;
    $st = 0; $dir = 'UP'; $started = false;
    for ($i = 0; $i < $n; $i++) {
        $a = $atr[$i];
        if ($a === null) continue;
        $hl2 = ($candles[$i]['high'] + $candles[$i]['low']) / 2;
        $bu = $hl2 + $mult * $a;
        $bl = $hl2 - $mult * $a;
        $prevClose = $candles[$i - 1]['close'];
        $fu = ($prevFU === null || $bu < $prevFU || $prevClose > $prevFU) ? $bu : $prevFU;
        $fl = ($prevFL === null || $bl > $prevFL || $prevClose < $prevFL) ? $bl : $prevFL;
        if ($prevSt === null) $st = $candles[$i]['close'] > $fu ? $fl : $fu;
        elseif ($prevSt === $prevFU) $st = $candles[$i]['close'] > $fu ? $fl : $fu;
        else $st = $candles[$i]['close'] < $fl ? $fu : $fl;
        $dir = ($st === $fl) ? 'UP' : 'DOWN';
        $prevFU = $fu; $prevFL = $fl; $prevSt = $st;
        $started = true;
    }
    return $started ? ['value' => $st, 'direction' => $dir] : null;
}

function tb_vwap($candles, $period = 50) {
    $n = count($candles);
    if ($n < 2) return null;
    $start = max(0, $n - $period);
    $pv = 0.0; $vol = 0.0; $tpSum = 0.0; $cnt = 0;
    for ($i = $start; $i < $n; $i++) {
        $tp = ($candles[$i]['high'] + $candles[$i]['low'] + $candles[$i]['close']) / 3;
        $v = isset($candles[$i]['volume']) ? $candles[$i]['volume'] : 0;
        $pv += $tp * $v;
        $vol += $v;
        $tpSum += $tp;
        $cnt++;
    }
    if ($vol > 0) return $pv / $vol;
    return $cnt > 0 ? $tpSum / $cnt : null;
}

/* ------------------------------------------------------------------ */
/* Simulated market fallback (deterministic, same RNG as Node)         */
/* ------------------------------------------------------------------ */

/**
 * Drop malformed bars (bad OHLC relationships, non-positive prices), sort by
 * time and de-duplicate timestamps so indicators never see corrupt input.
 * 1:1 port of sanitizeCandles() in server-analysis.ts.
 */
function tb_sanitize_candles($candles) {
    $valid = [];
    foreach ($candles as $c) {
        $t = $c['time']; $o = $c['open']; $h = $c['high']; $l = $c['low']; $cl = $c['close'];
        if (!is_finite((float) $t) || $t <= 0) continue;
        if (!is_finite((float) $o) || !is_finite((float) $h) || !is_finite((float) $l) || !is_finite((float) $cl)) continue;
        if ($o <= 0 || $h <= 0 || $l <= 0 || $cl <= 0) continue;
        if ($h < $l || $h < max($o, $cl) || $l > min($o, $cl)) continue;
        $valid[(int) $t] = $c; // dedupe by timestamp, keep last occurrence
    }
    ksort($valid);
    return array_values($valid);
}

/** Assess freshness, gaps, bad-tick spikes and weekend closure of a series. */
function tb_assess_data_quality($candles, $tfMs, $category, $now) {
    $n = count($candles);
    $lastTime = $n ? $candles[$n - 1]['time'] : $now;
    $ageMs = max(0, $now - $lastTime);
    $freshness = $ageMs < 1.5 * $tfMs ? 'FRESH' : ($ageMs < 3 * $tfMs ? 'DELAYED' : 'STALE');
    $recent = array_slice($candles, -120);
    $gaps = 0;
    $rn = count($recent);
    for ($i = 1; $i < $rn; $i++) {
        if ($recent[$i]['time'] - $recent[$i - 1]['time'] > 1.5 * $tfMs) $gaps++;
    }
    $ranges = array_map(function ($c) { return $c['high'] - $c['low']; }, array_slice($candles, -30));
    sort($ranges);
    $median = count($ranges) ? $ranges[(int) floor(count($ranges) / 2)] : 0;
    $lastRange = $n ? $candles[$n - 1]['high'] - $candles[$n - 1]['low'] : 0;
    $spike = $median > 0 && $lastRange > 6 * $median;
    $day = (int) gmdate('w', (int) floor($now / 1000));
    $hour = (int) gmdate('G', (int) floor($now / 1000));
    $marketClosed = $category !== 'crypto' && ($day === 6 || ($day === 0 && $hour < 21) || ($day === 5 && $hour >= 22));
    return [
        'freshness' => $freshness,
        'lastCandleAt' => $lastTime,
        'ageMinutes' => round($ageMs / 60000, 1),
        'gaps' => $gaps,
        'spike' => $spike,
        'marketClosed' => $marketClosed,
    ];
}

/* ------------------------------------------------------------------ */
/* Fundamental + sentiment layer (3-pillar framework) — 1:1 Node port  */
/* ------------------------------------------------------------------ */

/** Currencies whose high-impact news can move this asset. */
function tb_asset_currencies($asset) {
    if ($asset['category'] === 'crypto') return ['USD'];
    return array_map('strtoupper', explode('-', $asset['id']));
}

/** First Friday of the current UTC month at 13:30 UTC (US NFP release). */
function tb_nfp_time_this_month($now) {
    $sec = (int) floor($now / 1000);
    $y = (int) gmdate('Y', $sec);
    $m = (int) gmdate('n', $sec);
    $first = gmmktime(13, 30, 0, $m, 1, $y) * 1000;
    $dow = (int) gmdate('w', (int) floor($first / 1000));
    return $first + ((5 - $dow + 7) % 7) * 86400000;
}

/** Normalize the ForexFactory weekly JSON export into HIGH/MEDIUM/LOW events. */
function tb_parse_calendar_events($raw) {
    if (!is_array($raw)) return [];
    $out = [];
    foreach ($raw as $e) {
        if (!is_array($e)) continue;
        $time = isset($e['date']) ? strtotime($e['date']) : false;
        $currency = isset($e['country']) ? strtoupper($e['country']) : '';
        if ($time === false || $currency === '') continue;
        $imp = isset($e['impact']) ? strtoupper($e['impact']) : '';
        $out[] = [
            'title' => isset($e['title']) ? $e['title'] : '',
            'currency' => $currency,
            'time' => $time * 1000,
            'impact' => $imp === 'HIGH' ? 'HIGH' : ($imp === 'MEDIUM' ? 'MEDIUM' : 'LOW'),
        ];
    }
    return $out;
}

/** News blackout: HIGH-impact event within 30 min before / 15 min after release. */
function tb_news_blackout($currencies, $now, $events) {
    foreach ($events as $e) {
        if ($e['impact'] !== 'HIGH' || !in_array($e['currency'], $currencies, true)) continue;
        $diffMin = ($e['time'] - $now) / 60000;
        if ($diffMin <= 30 && $diffMin >= -15) {
            return ['active' => true, 'title' => $e['title'], 'currency' => $e['currency'], 'minutesUntil' => (int) round($diffMin), 'source' => 'calendar'];
        }
    }
    if (in_array('USD', $currencies, true)) {
        $diffMin = (tb_nfp_time_this_month($now) - $now) / 60000;
        if ($diffMin <= 30 && $diffMin >= -15) {
            return ['active' => true, 'title' => 'US Non-Farm Payrolls (NFP)', 'currency' => 'USD', 'minutesUntil' => (int) round($diffMin), 'source' => 'nfp-rule'];
        }
    }
    return ['active' => false, 'title' => null, 'currency' => null, 'minutesUntil' => null, 'source' => null];
}

/** 24-candle percent change of a series (null if too short). */
function tb_series_change_pct($candles) {
    if (!$candles || count($candles) < 25) return null;
    $n = count($candles);
    $prev = $candles[$n - 25]['close'];
    return $prev > 0 ? (($candles[$n - 1]['close'] - $prev) / $prev) * 100 : null;
}

/** Risk-on/risk-off gauge from AUD/JPY, USD/JPY and gold (price-based proxy). */
function tb_compute_risk_sentiment($audjpy, $usdjpy, $xau) {
    $dead = 0.15;
    $votes = [];
    $a = tb_series_change_pct($audjpy);
    $u = tb_series_change_pct($usdjpy);
    $g = tb_series_change_pct($xau);
    if ($a !== null) $votes[] = $a > $dead ? 1 : ($a < -$dead ? -1 : 0);
    if ($u !== null) $votes[] = $u > $dead ? 1 : ($u < -$dead ? -1 : 0);
    if ($g !== null) $votes[] = $g > $dead ? -1 : ($g < -$dead ? 1 : 0);
    if (count($votes) < 2) return null;
    $score = (int) round(array_sum($votes) / count($votes) * 100);
    $label = $score >= 34 ? 'RISK_ON' : ($score <= -34 ? 'RISK_OFF' : 'MIXED');
    return ['score' => $score, 'label' => $label];
}

/** Average 24-candle strength of each major currency across cached pairs. */
function tb_compute_currency_strength($pairs) {
    $known = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'];
    $sums = [];
    $counts = [];
    $used = 0;
    foreach ($pairs as $p) {
        $chg = tb_series_change_pct($p['candles']);
        if ($chg === null) continue;
        $parts = array_map('strtoupper', explode('-', $p['id']));
        $b = $parts[0];
        $q = $parts[1];
        if (!in_array($b, $known, true) || !in_array($q, $known, true)) continue;
        $sums[$b] = (isset($sums[$b]) ? $sums[$b] : 0) + $chg;
        $counts[$b] = (isset($counts[$b]) ? $counts[$b] : 0) + 1;
        $sums[$q] = (isset($sums[$q]) ? $sums[$q] : 0) - $chg;
        $counts[$q] = (isset($counts[$q]) ? $counts[$q] : 0) + 1;
        $used++;
    }
    if ($used < 6) return null;
    $out = [];
    foreach ($sums as $c => $s) $out[$c] = $s / $counts[$c];
    return $out;
}

/** Build the fundamental + sentiment context for an asset from cached data. */
/* ---------------- Dual broker layer (Exness + MT5) ---------------- */

function tb_broker_default_settings() {
    return ['broker' => 'exness', 'exnessAccount' => 'standard', 'suffix' => '', 'serverOffset' => 'auto', 'goldContract' => 100, 'maxLot' => 100];
}

function tb_broker_base_symbol($asset) {
    if ($asset['category'] === 'crypto') {
        $parts = explode('-', $asset['id']);
        return strtoupper($parts[0]) . 'USD';
    }
    return strtoupper(str_replace('-', '', $asset['id']));
}

function tb_broker_quote_to_usd($asset, $tfKey, $price, $cacheFile) {
    if ($asset['category'] === 'crypto') return 1;
    $parts = array_map('strtoupper', explode('-', $asset['id']));
    $base = $parts[0]; $quote = $parts[1];
    if ($quote === 'USD') return 1;
    if ($base === 'USD') return $price > 0 ? 1 / $price : null;
    $assets = tb_assets();
    $direct = null; $inverse = null;
    foreach ($assets as $a) {
        if ($a['id'] === strtolower($quote) . '-usd') $direct = $a;
        if ($a['id'] === 'usd-' . strtolower($quote)) $inverse = $a;
    }
    if ($direct) {
        $c = tb_cached_candles_only($direct, $tfKey, $cacheFile);
        if ($c && count($c)) return $c[count($c) - 1]['close'];
        return $direct['basePrice'];
    }
    if ($inverse) {
        $c = tb_cached_candles_only($inverse, $tfKey, $cacheFile);
        $p = ($c && count($c)) ? $c[count($c) - 1]['close'] : $inverse['basePrice'];
        return $p > 0 ? 1 / $p : null;
    }
    return null;
}

function tb_exness_contract($asset) {
    if ($asset['category'] === 'crypto') return ['contractSize' => 1, 'pipSize' => 0.01, 'maxLotDay' => 200, 'maxLotNight' => 60];
    if ($asset['id'] === 'xau-usd') return ['contractSize' => 100, 'pipSize' => 0.01, 'maxLotDay' => 200, 'maxLotNight' => 20];
    if ($asset['id'] === 'xag-usd') return ['contractSize' => 5000, 'pipSize' => 0.01, 'maxLotDay' => 200, 'maxLotNight' => 20];
    return ['contractSize' => 100000, 'pipSize' => $asset['precision'] >= 4 ? 0.0001 : 0.01, 'maxLotDay' => 200, 'maxLotNight' => 60];
}

function tb_mt5_contract($asset, $settings) {
    if ($asset['category'] === 'crypto') return ['contractSize' => 1, 'pipSize' => 0.01];
    if ($asset['id'] === 'xau-usd') return ['contractSize' => $settings['goldContract'] > 0 ? $settings['goldContract'] : 100, 'pipSize' => 0.01];
    if ($asset['id'] === 'xag-usd') return ['contractSize' => 5000, 'pipSize' => 0.01];
    return ['contractSize' => 100000, 'pipSize' => $asset['precision'] >= 4 ? 0.0001 : 0.01];
}

function tb_broker_server_offset($settings, $nowMs) {
    if ($settings['broker'] === 'exness') return 0;
    if (is_int($settings['serverOffset']) || is_float($settings['serverOffset'])) return $settings['serverOffset'];
    return tb_broker_is_summer($nowMs) ? 3 : 2;
}

function tb_broker_info($asset, $tfKey, $price, $cacheFile, $settings, $nowMs = null) {
    if ($nowMs === null) $nowMs = tb_now_ms();
    $q = tb_broker_quote_to_usd($asset, $tfKey, $price, $cacheFile);
    $base = tb_broker_base_symbol($asset);
    $quote = $q !== null ? tb_num($q, 6) : null;
    if ($settings['broker'] === 'exness') {
        $spec = tb_exness_contract($asset);
        $suffix = $settings['exnessAccount'] === 'standard' ? 'm' : ($settings['exnessAccount'] === 'cent' ? 'c' : '');
        return [
            'broker' => 'exness', 'symbol' => $base . $suffix, 'baseSymbol' => $base,
            'contractSize' => $spec['contractSize'], 'pipSize' => $spec['pipSize'], 'minLot' => 0.01, 'lotStep' => 0.01,
            'pipValueUsd' => $q !== null ? tb_num($spec['pipSize'] * $spec['contractSize'] * $q, 4) : null, 'quoteToUsd' => $quote,
            'maxLot' => $spec['maxLotDay'], 'maxLotNight' => $spec['maxLotNight'], 'serverOffsetHours' => 0,
            'centAccount' => $settings['exnessAccount'] === 'cent',
        ];
    }
    $spec = tb_mt5_contract($asset, $settings);
    return [
        'broker' => 'mt5', 'symbol' => $base . $settings['suffix'], 'baseSymbol' => $base,
        'contractSize' => $spec['contractSize'], 'pipSize' => $spec['pipSize'], 'minLot' => 0.01, 'lotStep' => 0.01,
        'pipValueUsd' => $q !== null ? tb_num($spec['pipSize'] * $spec['contractSize'] * $q, 4) : null, 'quoteToUsd' => $quote,
        'maxLot' => $settings['maxLot'] > 0 ? $settings['maxLot'] : 100, 'maxLotNight' => null,
        'serverOffsetHours' => tb_broker_server_offset($settings, $nowMs), 'centAccount' => false,
    ];
}

function tb_broker_lot($balanceUsd, $riskPct, $entry, $stopLoss, $info) {
    if (!($balanceUsd > 0) || !($riskPct > 0) || !($entry > 0) || !($stopLoss > 0) || $info['quoteToUsd'] === null) return null;
    $dist = abs($entry - $stopLoss);
    if ($dist <= 0) return null;
    $usdPerLot = $dist * $info['contractSize'] * $info['quoteToUsd'];
    if ($usdPerLot <= 0) return null;
    $riskUsd = $balanceUsd * $riskPct / 100;
    // +1e-9 counters float error at exact lot boundaries (e.g. 1.10-1.095).
    $lots = floor(($riskUsd / $usdPerLot) / $info['lotStep'] + 1e-9) * $info['lotStep'];
    $lots = tb_num($lots, 2);
    $cappedByMax = $lots > $info['maxLot'];
    $cappedByNight = $info['maxLotNight'] !== null && $lots > $info['maxLotNight'];
    if ($lots < $info['minLot']) $lots = 0;
    return ['lots' => $lots, 'riskUsd' => tb_num($riskUsd, 2), 'usdPerLot' => tb_num($usdPerLot, 2), 'cappedByNight' => $cappedByNight, 'cappedByMax' => $cappedByMax];
}

function tb_broker_is_summer($nowMs) {
    $y = (int) gmdate('Y', (int) floor($nowMs / 1000));
    $nthSunday = function ($month, $n) use ($y) {
        $first = gmmktime(0, 0, 0, $month, 1, $y);
        $offset = (7 - (int) gmdate('w', $first)) % 7;
        return ($first + ($offset + ($n - 1) * 7) * 86400) * 1000;
    };
    $start = $nthSunday(3, 2);
    $end = $nthSunday(11, 1);
    return $nowMs >= $start && $nowMs < $end;
}

function tb_exness_session($asset, $now) {
    $summer = tb_broker_is_summer($now);
    if ($asset['category'] === 'crypto') {
        return ['state' => 'OPEN', 'summer' => $summer, 'serverOffsetHours' => 0, 'noteEn' => 'Exness crypto CFDs trade 24/7.', 'noteBn' => 'Exness ক্রিপ্টো CFD ২৪/৭ খোলা থাকে।'];
    }
    $ts = (int) floor($now / 1000);
    $day = (int) gmdate('w', $ts);
    $mins = (int) gmdate('G', $ts) * 60 + (int) gmdate('i', $ts);
    $isMetal = $asset['id'] === 'xau-usd' || $asset['id'] === 'xag-usd';
    $friClose = $summer ? 1259 : 1319;
    $sunOpen = $summer ? 1265 : 1325;
    $metalFriClose = $summer ? 1258 : 1318;
    $metalSunOpen = $summer ? 1321 : 1381;
    $weeklyClosed = $day === 6 || ($day === 5 && $mins >= ($isMetal ? $metalFriClose : $friClose)) || ($day === 0 && $mins < ($isMetal ? $metalSunOpen : $sunOpen));
    if ($weeklyClosed) {
        return ['state' => 'CLOSED', 'summer' => $summer, 'serverOffsetHours' => 0, 'noteEn' => 'Exness market closed for the weekend — no new trades until Sunday reopen (UTC).', 'noteBn' => 'Exness মার্কেট সাপ্তাহিক ছুটিতে বন্ধ — রবিবার রিওপেন (UTC) পর্যন্ত নতুন ট্রেড নয়।'];
    }
    if ($isMetal) {
        $breakStart = $summer ? 1258 : 1318;
        $breakEnd = $summer ? 1321 : 1381;
        if ($mins >= $breakStart && $mins < $breakEnd) {
            return ['state' => 'DAILY_BREAK', 'summer' => $summer, 'serverOffsetHours' => 0, 'noteEn' => 'Gold/silver daily break on Exness — trading paused ~1 hour; wait for reopen.', 'noteBn' => 'Exness-এ সোনা/রূপার দৈনিক বিরতি — প্রায় ১ ঘণ্টা ট্রেড বন্ধ; রিওপেনের জন্য অপেক্ষা করুন।'];
        }
    }
    $rollStart = $summer ? 1260 : 1320;
    if ($mins >= $rollStart && $mins < $rollStart + 60) {
        return ['state' => 'ROLLOVER', 'summer' => $summer, 'serverOffsetHours' => 0, 'noteEn' => 'Exness rollover window — spreads widen and liquidity thins; avoid new entries.', 'noteBn' => 'Exness রোলওভার উইন্ডো — স্প্রেড বাড়ে ও লিকুইডিটি কমে; নতুন এন্ট্রি এড়িয়ে চলুন।'];
    }
    return ['state' => 'OPEN', 'summer' => $summer, 'serverOffsetHours' => 0, 'noteEn' => 'Exness market open.', 'noteBn' => 'Exness মার্কেট খোলা।'];
}

function tb_mt5_session($asset, $now, $settings) {
    $summer = tb_broker_is_summer($now);
    $off = tb_broker_server_offset($settings, $now);
    if ($asset['category'] === 'crypto') {
        return ['state' => 'OPEN', 'summer' => $summer, 'serverOffsetHours' => $off, 'noteEn' => 'Most MT5 crypto CFDs trade 24/7 (confirm with your broker).', 'noteBn' => 'বেশিরভাগ MT5 ক্রিপ্টো CFD ২৪/৭ খোলা থাকে (আপনার ব্রোকারে মিলিয়ে নিন)।'];
    }
    $ts = (int) floor($now / 1000);
    $day = (int) gmdate('w', $ts);
    $mins = (int) gmdate('G', $ts) * 60 + (int) gmdate('i', $ts);
    $isMetal = $asset['id'] === 'xau-usd' || $asset['id'] === 'xag-usd';
    $friClose = $summer ? 1260 : 1320;
    $sunOpen = $isMetal ? ($summer ? 1320 : 1380) : ($summer ? 1260 : 1320);
    $weeklyClosed = $day === 6 || ($day === 5 && $mins >= $friClose) || ($day === 0 && $mins < $sunOpen);
    if ($weeklyClosed) {
        return ['state' => 'CLOSED', 'summer' => $summer, 'serverOffsetHours' => $off, 'noteEn' => 'Market closed for the weekend — no new trades until the Sunday reopen (New York time).', 'noteBn' => 'মার্কেট সাপ্তাহিক ছুটিতে বন্ধ — রবিবার রিওপেন (নিউইয়র্ক সময়) পর্যন্ত নতুন ট্রেড নয়।'];
    }
    if ($isMetal) {
        $breakStart = $summer ? 1260 : 1320;
        if ($mins >= $breakStart && $mins < $breakStart + 60) {
            return ['state' => 'DAILY_BREAK', 'summer' => $summer, 'serverOffsetHours' => $off, 'noteEn' => 'Gold/silver daily break (~17:00–18:00 New York) — trading paused ~1 hour; wait for reopen.', 'noteBn' => 'সোনা/রূপার দৈনিক বিরতি (~১৭:০০–১৮:০০ নিউইয়র্ক) — প্রায় ১ ঘণ্টা ট্রেড বন্ধ; রিওপেনের জন্য অপেক্ষা করুন।'];
        }
    }
    $rollStart = $summer ? 1260 : 1320;
    if ($mins >= $rollStart && $mins < $rollStart + 60) {
        return ['state' => 'ROLLOVER', 'summer' => $summer, 'serverOffsetHours' => $off, 'noteEn' => 'Rollover window (~17:00 New York) — spreads widen and liquidity thins; avoid new entries.', 'noteBn' => 'রোলওভার উইন্ডো (~১৭:০০ নিউইয়র্ক) — স্প্রেড বাড়ে ও লিকুইডিটি কমে; নতুন এন্ট্রি এড়িয়ে চলুন।'];
    }
    return ['state' => 'OPEN', 'summer' => $summer, 'serverOffsetHours' => $off, 'noteEn' => 'Market open.', 'noteBn' => 'মার্কেট খোলা।'];
}

function tb_broker_session($asset, $now, $settings) {
    return $settings['broker'] === 'exness' ? tb_exness_session($asset, $now) : tb_mt5_session($asset, $now, $settings);
}

function tb_build_context($asset, $tfKey, $now, $events, $fng, $cacheFile, $mode = 'exness') {
    $currencies = tb_asset_currencies($asset);
    $nb = tb_news_blackout($currencies, $now, $events);
    $strength = null;
    $risk = null;
    if ($asset['category'] !== 'crypto') {
        $assets = tb_assets();
        $byId = function ($id) use ($assets) { foreach ($assets as $a) { if ($a['id'] === $id) return $a; } return null; };
        $cached = function ($id) use ($byId, $tfKey, $cacheFile) { $a = $byId($id); return $a ? tb_cached_candles_only($a, $tfKey, $cacheFile) : null; };
        $risk = tb_compute_risk_sentiment($cached('aud-jpy'), $cached('usd-jpy'), $cached('xau-usd'));
        $known = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'];
        $forexPairs = [];
        foreach ($assets as $a) {
            if ($a['category'] !== 'forex') continue;
            $parts = array_map('strtoupper', explode('-', $a['id']));
            if (count(array_intersect($parts, $known)) === count($parts)) $forexPairs[] = $a;
        }
        $pairs = [];
        $pairsUsed = 0;
        foreach ($forexPairs as $a) {
            $c = tb_cached_candles_only($a, $tfKey, $cacheFile);
            $pairs[] = ['id' => $a['id'], 'candles' => $c];
            if ($c) $pairsUsed++;
        }
        $meter = tb_compute_currency_strength($pairs);
        if ($meter) {
            $parts = array_map('strtoupper', explode('-', $asset['id']));
            $b = $parts[0];
            $q = $parts[1];
            arsort($meter);
            $ranked = array_keys($meter);
            $strength = [
                'base' => isset($meter[$b]) ? tb_num($meter[$b], 3) : null,
                'quote' => isset($meter[$q]) ? tb_num($meter[$q], 3) : null,
                'baseRank' => isset($meter[$b]) ? array_search($b, $ranked) + 1 : null,
                'quoteRank' => isset($meter[$q]) ? array_search($q, $ranked) + 1 : null,
                'pairsUsed' => $pairsUsed,
            ];
        }
    }
    return [
        'fundamental' => ['newsBlackout' => $nb, 'currencyStrength' => $strength],
        'sentiment' => ['fearGreed' => $asset['category'] === 'crypto' ? $fng : null, 'risk' => $risk],
        'broker' => tb_broker_session($asset, $now, array_merge(tb_broker_default_settings(), ['broker' => $mode])),
    ];
}

function tb_simulate_candles($asset, $tfKey) {
    $tfs = tb_timeframes();
    $tf = $tfs[$tfKey];
    $now = tb_now_ms();
    $bucket = (int) floor($now / 300000);
    $rand = tb_mulberry32(tb_hash_seed($asset['id'] . '|' . $tfKey . '|' . $bucket));
    $endTime = ((int) floor($now / $tf['ms'])) * $tf['ms'];
    $count = 300;
    $price = $asset['basePrice'] * (0.97 + $rand() * 0.06);
    $drift = ($rand() - 0.5) * $asset['volatility'] * 0.6;
    $candles = [];
    for ($i = 0; $i < $count; $i++) {
        if ($i % 55 === 0) $drift = ($rand() - 0.5) * $asset['volatility'] * 0.7;
        $vol = $asset['volatility'] * (0.6 + $rand() * 0.9);
        $open = $price;
        $move = $drift + ($rand() - 0.5) * 2 * $vol;
        $close = max($open * (1 + $move), $asset['basePrice'] * 0.2);
        $wick = $vol * (0.3 + $rand() * 0.8);
        $high = max($open, $close) * (1 + $wick * $rand());
        $low = min($open, $close) * (1 - $wick * $rand());
        $time = $endTime - ($count - 1 - $i) * $tf['ms'];
        $candles[] = [
            'time' => $time,
            'open' => tb_round($open, $asset['precision'] + 2),
            'high' => tb_round($high, $asset['precision'] + 2),
            'low' => tb_round($low, $asset['precision'] + 2),
            'close' => tb_round($close, $asset['precision'] + 2),
            'volume' => (int) round(100 + $rand() * 900),
        ];
        $price = $close;
    }
    return $candles;
}

/* ------------------------------------------------------------------ */
/* Snapshot pieces                                                     */
/* ------------------------------------------------------------------ */

function tb_detect_pattern($candles) {
    $n = count($candles);
    if ($n < 3) return null;
    $c = $candles[$n - 1];
    $p = $candles[$n - 2];
    $body = abs($c['close'] - $c['open']);
    $range = $c['high'] - $c['low'];
    if ($range <= 0) return null;
    $upperWick = $c['high'] - max($c['open'], $c['close']);
    $lowerWick = min($c['open'], $c['close']) - $c['low'];
    $pBody = abs($p['close'] - $p['open']);
    $bullishC = $c['close'] > $c['open'];
    $bearishC = $c['close'] < $c['open'];
    $bullishP = $p['close'] > $p['open'];
    $bearishP = $p['close'] < $p['open'];
    if ($bullishC && $bearishP && $c['close'] >= $p['open'] && $c['open'] <= $p['close'] && $body > $pBody * 1.05) {
        return ['id' => 'bullish-engulfing', 'nameEn' => 'Bullish Engulfing', 'nameBn' => 'বুলিশ এনগালফিং', 'bias' => 'BULLISH'];
    }
    if ($bearishC && $bullishP && $c['open'] >= $p['close'] && $c['close'] <= $p['open'] && $body > $pBody * 1.05) {
        return ['id' => 'bearish-engulfing', 'nameEn' => 'Bearish Engulfing', 'nameBn' => 'বেয়ারিশ এনগালফিং', 'bias' => 'BEARISH'];
    }
    if ($lowerWick >= $body * 2 && $upperWick <= $body * 0.8 && $body / $range < 0.4) {
        return ['id' => 'hammer', 'nameEn' => 'Hammer / Bullish Pin Bar', 'nameBn' => 'হ্যামার / বুলিশ পিন বার', 'bias' => 'BULLISH'];
    }
    if ($upperWick >= $body * 2 && $lowerWick <= $body * 0.8 && $body / $range < 0.4) {
        return ['id' => 'shooting-star', 'nameEn' => 'Shooting Star / Bearish Pin Bar', 'nameBn' => 'শুটিং স্টার / বেয়ারিশ পিন বার', 'bias' => 'BEARISH'];
    }
    if ($body / $range < 0.12) {
        return ['id' => 'doji', 'nameEn' => 'Doji (indecision)', 'nameBn' => 'দোজি (দ্বিধা)', 'bias' => 'NEUTRAL'];
    }
    return null;
}

function tb_detect_regime($bbUpper, $bbMiddle, $bbLower, $adx) {
    $widths = [];
    $n = count($bbUpper);
    for ($i = max(0, $n - 100); $i < $n; $i++) {
        $u = $bbUpper[$i]; $m = $bbMiddle[$i]; $l = $bbLower[$i];
        if ($u !== null && $m !== null && $l !== null && $m > 0) $widths[] = ($u - $l) / $m;
    }
    $bbWidthPct = null;
    if (count($widths) >= 20) {
        $latest = $widths[count($widths) - 1];
        $below = 0;
        foreach ($widths as $w) { if ($w <= $latest) $below++; }
        $bbWidthPct = (int) round(($below / count($widths)) * 100);
    }
    $regime = 'RANGING';
    if ($bbWidthPct !== null && $bbWidthPct >= 80) $regime = 'VOLATILE';
    elseif ($adx !== null && $adx >= 25) $regime = 'TRENDING';
    return ['regime' => $regime, 'bbWidthPct' => $bbWidthPct];
}

function tb_compute_fib($candles, $precision) {
    $win = array_slice($candles, -120);
    if (count($win) < 40) return null;
    $hiIdx = 0; $loIdx = 0;
    for ($i = 1; $i < count($win); $i++) {
        if ($win[$i]['high'] > $win[$hiIdx]['high']) $hiIdx = $i;
        if ($win[$i]['low'] < $win[$loIdx]['low']) $loIdx = $i;
    }
    $swingHigh = $win[$hiIdx]['high'];
    $swingLow = $win[$loIdx]['low'];
    $range = $swingHigh - $swingLow;
    if ($range <= 0 || $hiIdx === $loIdx) return null;
    $direction = $loIdx < $hiIdx ? 'UP' : 'DOWN';
    $ratios = [0.236, 0.382, 0.5, 0.618, 0.786];
    $levels = [];
    foreach ($ratios as $ratio) {
        $levels[] = ['ratio' => $ratio, 'price' => tb_round($direction === 'UP' ? $swingHigh - $ratio * $range : $swingLow + $ratio * $range, $precision)];
    }
    return ['swingHigh' => tb_round($swingHigh, $precision), 'swingLow' => tb_round($swingLow, $precision), 'direction' => $direction, 'levels' => $levels];
}

function tb_current_session($nowMs = null) {
    $ts = $nowMs !== null ? (int) ($nowMs / 1000) : time();
    $h = (int) gmdate('G', $ts) + ((int) gmdate('i', $ts)) / 60;
    $within = function ($start, $end) use ($h) {
        return $start <= $end ? ($h >= $start && $h < $end) : ($h >= $start || $h < $end);
    };
    $sydney = $within(22, 7);
    $tokyo = $within(0, 9);
    $london = $within(8, 17);
    $ny = $within(13, 22);
    $base = function ($nameEn, $nameBn, $overlap, $quality, $noteEn, $noteBn) {
        return ['nameEn' => $nameEn, 'nameBn' => $nameBn, 'overlap' => $overlap, 'quality' => $quality, 'noteEn' => $noteEn, 'noteBn' => $noteBn];
    };
    if ($london && $ny) {
        return $base('London + New York Overlap', 'লন্ডন + নিউ ইয়র্ক ওভারল্যাপ', true, 'HIGH',
            'Peak institutional liquidity — tightest spreads and the most reliable moves of the day.',
            'সর্বোচ্চ প্রাতিষ্ঠানিক লিকুইডিটি — স্প্রেড সবচেয়ে কম এবং দিনের সবচেয়ে নির্ভরযোগ্য মুভ।');
    }
    if ($tokyo && $london) {
        return $base('Tokyo + London Overlap', 'টোকিও + লন্ডন ওভারল্যাপ', true, 'MEDIUM',
            'Asian–European handover — frequent breakouts from the Asian range.',
            'এশিয়া–ইউরোপ হস্তান্তর — এশিয়ান রেঞ্জ থেকে ব্রেকআউট ঘন ঘন হয়।');
    }
    if ($london) {
        return $base('London Session', 'লন্ডন সেশন', false, 'HIGH',
            'European liquidity is dominant — strong, sustained directional moves.',
            'ইউরোপিয়ান লিকুইডিটি প্রধান — শক্তিশালী ও টেকসই দিকনির্দেশক মুভ।');
    }
    if ($ny) {
        return $base('New York Session', 'নিউ ইয়র্ক সেশন', false, 'MEDIUM',
            'US liquidity active — watch for news-driven spikes around the open.',
            'ইউএস লিকুইডিটি সক্রিয় — ওপেনের সময় নিউজ-চালিত স্পাইকের প্রতি লক্ষ্য রাখুন।');
    }
    if ($tokyo) {
        return $base('Tokyo Session', 'টোকিও সেশন', false, 'MEDIUM',
            'Asian session — ranges are common; JPY and AUD pairs are most active.',
            'এশিয়ান সেশন — রেঞ্জ সাধারণ; JPY ও AUD পেয়ার সবচেয়ে সক্রিয়।');
    }
    if ($sydney) {
        return $base('Sydney Session', 'সিডনি সেশন', false, 'LOW',
            'Early Pacific hours — thinner liquidity, wider spreads; trade smaller.',
            'প্যাসিফিকের শুরুর সময় — লিকুইডিটি কম, স্প্রেড বেশি; ছোট সাইজে ট্রেড করুন।');
    }
    return $base('Off-hours / Quiet', 'অফ-আওয়ার / শান্ত', false, 'LOW',
        'Between major sessions — liquidity is thin; signals are less reliable.',
        'প্রধান সেশনগুলোর মাঝে — লিকুইডিটি কম; সিগন্যাল কম নির্ভরযোগ্য।');
}

function tb_build_snapshot($candles, $precision, $htf = null, $dq = null) {
    $n = count($candles);
    $closes = array_map(function ($c) { return $c['close']; }, $candles);
    $price = $closes[$n - 1];
    $prev = $closes[max(0, $n - 25)];
    $rsiArr = tb_rsi($candles, 14);
    $macdRes = tb_macd($candles);
    $bb = tb_bb($candles, 20, 2);
    $atrArr = tb_atr($candles, 14);
    $adxRes = tb_adx($candles, 14);
    $stoch = tb_stochastic($candles, 14, 3, 3);
    $ema20 = tb_last(tb_ema($candles, 20));
    $ema50 = tb_last(tb_ema($candles, 50));
    $ema200 = tb_last(tb_ema($candles, 200));

    $volumeRatio = null;
    if ($n >= 22) {
        $recent = array_slice($candles, -21, 20);
        $avgVol = 0.0;
        foreach ($recent as $k) $avgVol += isset($k['volume']) ? $k['volume'] : 0;
        $avgVol /= count($recent);
        $lastVol = isset($candles[$n - 1]['volume']) ? $candles[$n - 1]['volume'] : 0;
        if ($avgVol > 0 && $lastVol > 0) $volumeRatio = $lastVol / $avgVol;
    }
    $hist = tb_last($macdRes['histogram']);
    $histPrev = null;
    for ($i = count($macdRes['histogram']) - 2; $i >= 0; $i--) {
        if ($macdRes['histogram'][$i] !== null) { $histPrev = $macdRes['histogram'][$i]; break; }
    }
    $trend = 'MIXED';
    if ($ema20 !== null && $ema50 !== null && $ema200 !== null) {
        if ($ema20 > $ema50 && $ema50 > $ema200) $trend = 'UP';
        elseif ($ema20 < $ema50 && $ema50 < $ema200) $trend = 'DOWN';
    }
    $adxVal = tb_last($adxRes['adx']);
    $regimeRes = tb_detect_regime($bb['upper'], $bb['middle'], $bb['lower'], $adxVal);

    return [
        'price' => $price,
        'changePct' => $prev > 0 ? (($price - $prev) / $prev) * 100 : 0,
        'rsi' => tb_last($rsiArr),
        'macd' => tb_last($macdRes['macd']),
        'macdSignal' => tb_last($macdRes['signal']),
        'macdHist' => $hist,
        'macdHistPrev' => $histPrev,
        'ema20' => $ema20,
        'ema50' => $ema50,
        'ema200' => $ema200,
        'atr' => tb_last($atrArr),
        'bbUpper' => tb_last($bb['upper']),
        'bbMiddle' => tb_last($bb['middle']),
        'bbLower' => tb_last($bb['lower']),
        'trend' => $trend,
        'levels' => tb_key_levels(array_slice($candles, -160)),
        'adx' => $adxVal,
        'plusDI' => tb_last($adxRes['plusDI']),
        'minusDI' => tb_last($adxRes['minusDI']),
        'volumeRatio' => $volumeRatio,
        'pattern' => tb_detect_pattern($candles),
        'htf' => $htf,
        'regime' => $regimeRes['regime'],
        'bbWidthPct' => $regimeRes['bbWidthPct'],
        'session' => tb_current_session(),
        'fib' => tb_compute_fib($candles, $precision),
        'stochK' => tb_last($stoch['k']),
        'stochD' => tb_last($stoch['d']),
        'divergence' => tb_rsi_divergence($candles, $rsiArr),
        'donchian' => tb_donchian($candles, 20),
        'pivots' => tb_pivots($candles, $precision),
        'supertrend' => tb_supertrend($candles, 10, 3),
        'vwap' => tb_vwap($candles, 50),
        'dataQuality' => $dq,
    ];
}

/** Lightweight higher-timeframe read (EMA stack + RSI) from fetched candles. */
function tb_read_htf($candles, $htfKey) {
    if (count($candles) < 60) return null;
    $ema20 = tb_last(tb_ema($candles, 20));
    $ema50 = tb_last(tb_ema($candles, 50));
    $price = $candles[count($candles) - 1]['close'];
    $trend = 'MIXED';
    if ($ema20 !== null && $ema50 !== null) {
        if ($ema20 > $ema50 && $price > $ema20) $trend = 'UP';
        elseif ($ema20 < $ema50 && $price < $ema20) $trend = 'DOWN';
    }
    return ['timeframe' => $htfKey, 'trend' => $trend, 'rsi' => tb_last(tb_rsi($candles, 14))];
}

/* ------------------------------------------------------------------ */
/* Rule engine                                                         */
/* ------------------------------------------------------------------ */

function tb_management_plan($signal, $regime, $slBasis) {
    if ($signal === 'NEUTRAL') {
        return [
            'managementEn' => 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
            'managementBn' => 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
        ];
    }
    $regimeEn = $regime === 'TRENDING'
        ? 'Trending regime: let the runner ride to TP2 and trail behind EMA20.'
        : ($regime === 'VOLATILE'
            ? 'High-volatility regime: use a smaller position size and respect the wider stop.'
            : 'Range-bound regime: take partial profits earlier and avoid overstaying the move.');
    $regimeBn = $regime === 'TRENDING'
        ? 'ট্রেন্ডিং রেজিম: বাকি পজিশন TP2 পর্যন্ত চালান এবং EMA20-এর পেছনে ট্রেইল করুন।'
        : ($regime === 'VOLATILE'
            ? 'উচ্চ-ভোলাটিলিটি রেজিম: ছোট পজিশন সাইজ ব্যবহার করুন এবং প্রশস্ত স্টপ মেনে চলুন।'
            : 'রেঞ্জ-বাউন্ড রেজিম: আগে আংশিক লাভ তুলুন এবং মুভে বেশি সময় থাকবেন না।');
    $slEn = $slBasis === 'STRUCTURE'
        ? 'Stop is placed just beyond the nearest structure level (support/resistance) plus an ATR buffer.'
        : 'Stop is ATR-based (volatility-adjusted).';
    $slBn = $slBasis === 'STRUCTURE'
        ? 'স্টপ নিকটতম স্ট্রাকচার লেভেল (সাপোর্ট/রেজিস্ট্যান্স)-এর ঠিক বাইরে ATR বাফারসহ রাখা হয়েছে।'
        : 'স্টপ ATR-ভিত্তিক (ভোলাটিলিটি-সমন্বিত)।';
    return [
        'managementEn' => 'Risk only 1–2% of your account and avoid excessive leverage. Targets carry at least a 1:2 reward:risk. At TP1 close ~50% and move stop-loss to entry (break-even). Let the rest run to TP2. Never widen the stop-loss. Follow your trading plan — never revenge-trade after a loss, and log every trade in your journal. ' . $slEn . ' ' . $regimeEn,
        'managementBn' => 'একাউন্টের ১–২% এর বেশি রিস্ক নয় এবং অতিরিক্ত লিভারেজ এড়ান। টার্গেটে কমপক্ষে ১:২ রিস্ক-রিওয়ার্ড রাখা হয়েছে। TP1-এ ~৫০% পজিশন বন্ধ করে স্টপ-লস এন্ট্রিতে (ব্রেক-ইভন) আনুন। বাকিটা TP2 পর্যন্ত চালান। স্টপ-লস কখনো বাড়াবেন না। ট্রেডিং প্ল্যান মেনে চলুন — লসের পর তাড়াহুড়ো করে ট্রেড নয়, প্রতিটি ট্রেড জার্নালে লিপিবদ্ধ করুন। ' . $slBn . ' ' . $regimeBn,
    ];
}

/* Six plain-language setup conditions (✓/✗ checklist); gates high confidence. */
function tb_build_setup_checks($snap, $dir) {
    $price = $snap['price'];
    $ema20 = $snap['ema20']; $ema50 = $snap['ema50']; $ema200 = $snap['ema200'];
    $supertrend = $snap['supertrend']; $macdHist = $snap['macdHist']; $rsi = $snap['rsi'];
    $volumeRatio = $snap['volumeRatio']; $adx = $snap['adx']; $htf = $snap['htf'];
    $levels = $snap['levels']; $pivots = $snap['pivots'];
    $a = ($snap['atr'] && $snap['atr'] > 0) ? $snap['atr'] : $price * 0.004;
    $buy = $dir === 'BUY';
    $near = function ($lv) use ($price, $a) { return abs($price - $lv) <= 0.6 * $a; };
    $checks = [];

    $emaStack = ($ema20 !== null && $ema50 !== null && $ema200 !== null)
        ? ($buy ? ($ema20 > $ema50 && $ema50 > $ema200) : ($ema20 < $ema50 && $ema50 < $ema200))
        : false;
    $stOk = $supertrend ? ($buy ? $supertrend['direction'] === 'UP' : $supertrend['direction'] === 'DOWN') : false;
    $trendOk = $emaStack || $stOk;
    $checks[] = ['id' => 'trend', 'ok' => $trendOk, 'labelEn' => 'Trend', 'labelBn' => 'ট্রেন্ড', 'detailEn' => $trendOk ? 'Trend is on your side' : 'Trend is against or unclear', 'detailBn' => $trendOk ? 'ট্রেন্ড আপনার পক্ষে' : 'ট্রেন্ড প্রতিকূল বা অস্পষ্ট'];

    $macdOk = $macdHist !== null ? ($buy ? $macdHist > 0 : $macdHist < 0) : false;
    $rsiOk = $rsi === null ? true : ($buy ? $rsi >= 50 : $rsi <= 50);
    $momOk = $macdOk && $rsiOk;
    $checks[] = ['id' => 'momentum', 'ok' => $momOk, 'labelEn' => 'Momentum', 'labelBn' => 'মোমেন্টাম', 'detailEn' => $momOk ? 'Momentum supports the move' : 'Momentum is weak or opposing', 'detailBn' => $momOk ? 'মোমেন্টাম পক্ষে' : 'মোমেন্টাম দুর্বল বা বিপরীত'];

    $volOk = $volumeRatio !== null && $volumeRatio >= 1.2;
    $checks[] = ['id' => 'volume', 'ok' => $volOk, 'labelEn' => 'Volume', 'labelBn' => 'ভলিউম', 'detailEn' => $volOk ? 'Volume is above average' : 'Volume is below average', 'detailBn' => $volOk ? 'ভলিউম গড়ের বেশি' : 'ভলিউম গড়ের কম'];

    $levelOk = false;
    foreach ($levels as $l) {
        if ($buy && $l['type'] === 'SUPPORT' && $near($l['price'])) $levelOk = true;
        if (!$buy && $l['type'] === 'RESISTANCE' && $near($l['price'])) $levelOk = true;
    }
    if ($pivots) {
        if ($buy && ($near($pivots['s1']) || $near($pivots['s2']) || $near($pivots['p']))) $levelOk = true;
        if (!$buy && ($near($pivots['r1']) || $near($pivots['r2']) || $near($pivots['p']))) $levelOk = true;
    }
    $checks[] = ['id' => 'level', 'ok' => $levelOk, 'labelEn' => 'Key level', 'labelBn' => 'কী লেভেল', 'detailEn' => $levelOk ? 'Price is at a key level' : 'Price is away from key levels', 'detailBn' => $levelOk ? 'দাম একটি কী লেভেলে আছে' : 'দাম কী লেভেল থেকে দূরে'];

    $clarityOk = $adx !== null && $adx >= 18;
    $checks[] = ['id' => 'clarity', 'ok' => $clarityOk, 'labelEn' => 'Market clarity', 'labelBn' => 'মার্কেট স্পষ্টতা', 'detailEn' => $clarityOk ? 'Market has direction (not choppy)' : 'Market is choppy — hard to trade', 'detailBn' => $clarityOk ? 'মার্কেটে দিক আছে (এলোমেলো নয়)' : 'মার্কেট এলোমেলো — ট্রেড কঠিন'];

    $htfOk = $htf === null || $htf['trend'] === 'MIXED' || ($buy ? $htf['trend'] === 'UP' : $htf['trend'] === 'DOWN');
    $checks[] = ['id' => 'htf', 'ok' => $htfOk, 'labelEn' => 'Bigger trend', 'labelBn' => 'বড় ট্রেন্ড', 'detailEn' => $htfOk ? 'Higher timeframe agrees' : 'Higher timeframe conflicts', 'detailBn' => $htfOk ? 'বড় টাইমফ্রেম একমত' : 'বড় টাইমফ্রেম বিপরীত'];

    return $checks;
}

function tb_rule_suggestion($asset, $snap, $candles, $ctx = null, $tfKey = null, $learn = null, $lossStreak = 0) {
    if ($learn === null) $learn = tb_learning_empty();
    $price = $snap['price'];
    $rsi = $snap['rsi'];
    $macdHist = $snap['macdHist'];
    $macdHistPrev = $snap['macdHistPrev'];
    $ema20 = $snap['ema20']; $ema50 = $snap['ema50']; $ema200 = $snap['ema200'];
    $bbUpper = $snap['bbUpper']; $bbLower = $snap['bbLower'];
    $levels = $snap['levels'];
    $adx = $snap['adx']; $plusDI = $snap['plusDI']; $minusDI = $snap['minusDI'];
    $volumeRatio = $snap['volumeRatio'];
    $pattern = $snap['pattern']; $htf = $snap['htf'];
    $regime = $snap['regime']; $session = $snap['session']; $fib = $snap['fib'];
    $stochK = $snap['stochK']; $stochD = $snap['stochD']; $divergence = $snap['divergence']; $donchian = $snap['donchian']; $pivots = $snap['pivots'];
    $supertrend = $snap['supertrend']; $vwap = $snap['vwap'];
    $trend = $snap['trend'];
    $a = ($snap['atr'] && $snap['atr'] > 0) ? $snap['atr'] : $price * 0.004;
    $p = $asset['precision'];

    $buy = 0; $sell = 0;
    $factors = [];
    $addFactor = function ($side, $weight, $labelEn, $labelBn) use (&$factors, &$buy, &$sell, $learn) {
        // Self-learning: re-weight directional votes by their tracked real-world
        // win rate (bounded, sample-gated). Fresh engines use the base weights.
        $w = $weight;
        if (($side === 'BUY' || $side === 'SELL') && $weight > 0) {
            $w = round($weight * tb_learned_multiplier($learn, tb_factor_key($labelEn, $side)), 2);
        }
        $factors[] = ['side' => $side, 'weight' => $w, 'labelEn' => $labelEn, 'labelBn' => $labelBn];
        if ($side === 'BUY') $buy += $w;
        elseif ($side === 'SELL') $sell += $w;
    };

    // Trend-aware mean-reversion damping: in a strong, clearly-directional market
    // (ADX >= 25 + aligned EMA stack), "oversold" is trend strength, not a buy
    // signal — counter-trend mean-reversion votes are ignored so the engine
    // never catches a falling knife or shorts a runaway rally.
    $strongTrend = $adx !== null && $adx >= 25 && $trend !== 'MIXED';
    $addMeanRev = function ($side, $weight, $labelEn, $labelBn) use ($strongTrend, $trend, $addFactor) {
        $counter = ($side === 'BUY' && $trend === 'DOWN') || ($side === 'SELL' && $trend === 'UP');
        if ($strongTrend && $counter) {
            $dirEn = $trend === 'DOWN' ? 'downtrend' : 'uptrend';
            $dirBn = $trend === 'DOWN' ? 'নিম্নমুখী' : 'ঊর্ধ্বমুখী';
            $addFactor('NEUTRAL', 0, $labelEn . ' — ignored against the strong ' . $dirEn, $labelBn . ' — শক্তিশালী ' . $dirBn . ' ট্রেন্ডের বিপরীত হওয়ায় উপেক্ষিত');
        } else {
            $addFactor($side, $weight, $labelEn, $labelBn);
        }
    };

    if ($ema20 !== null && $ema50 !== null && $ema200 !== null) {
        if ($ema20 > $ema50 && $ema50 > $ema200) {
            $addFactor('BUY', 2, 'EMAs are stacked bullishly (20 > 50 > 200)', 'EMA বুলিশভাবে সাজানো (২০ > ৫০ > ২০০)');
        } elseif ($ema20 < $ema50 && $ema50 < $ema200) {
            $addFactor('SELL', 2, 'EMAs are stacked bearishly (20 < 50 < 200)', 'EMA বেয়ারিশভাবে সাজানো (২০ < ৫০ < ২০০)');
        } else {
            $addFactor('NEUTRAL', 0, 'EMAs are mixed — no clear trend', 'EMA মিশ্র — স্পষ্ট ট্রেন্ড নেই');
        }
        if ($price > $ema200) $addFactor('BUY', 1, 'Price is above the 200 EMA (long-term bias up)', 'দাম ২০০ EMA-এর উপরে (দীর্ঘমেয়াদী ঝোঁক ঊর্ধ্বমুখী)');
        else $addFactor('SELL', 1, 'Price is below the 200 EMA (long-term bias down)', 'দাম ২০০ EMA-এর নিচে (দীর্ঘমেয়াদী ঝোঁক নিম্নমুখী)');
    }

    if ($rsi !== null) {
        if ($rsi < 32) $addMeanRev('BUY', 1, 'RSI ' . tb_fixed($rsi, 1) . ' is near oversold', 'RSI ' . tb_fixed($rsi, 1) . ' ওভারসোল্ডের কাছাকাছি');
        elseif ($rsi > 68) $addMeanRev('SELL', 1, 'RSI ' . tb_fixed($rsi, 1) . ' is near overbought', 'RSI ' . tb_fixed($rsi, 1) . ' ওভারবটের কাছাকাছি');
        else $addFactor('NEUTRAL', 0, 'RSI ' . tb_fixed($rsi, 1) . ' is neutral', 'RSI ' . tb_fixed($rsi, 1) . ' নিরপেক্ষ');
    }

    if ($macdHist !== null && $macdHistPrev !== null) {
        if ($macdHist > 0 && $macdHist >= $macdHistPrev) $addFactor('BUY', 1, 'MACD momentum is positive and rising', 'MACD মোমেন্টাম পজিটিভ ও বাড়ছে');
        elseif ($macdHist < 0 && $macdHist <= $macdHistPrev) $addFactor('SELL', 1, 'MACD momentum is negative and falling', 'MACD মোমেন্টাম নেগেটিভ ও কমছে');
        else $addFactor('NEUTRAL', 0, 'MACD momentum is fading', 'MACD মোমেন্টাম দুর্বল হচ্ছে');
    }

    if ($bbLower !== null && $bbUpper !== null) {
        if ($price <= $bbLower * 1.001) $addMeanRev('BUY', 1, 'Price is testing the lower Bollinger Band', 'দাম লোয়ার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
        elseif ($price >= $bbUpper * 0.999) $addMeanRev('SELL', 1, 'Price is testing the upper Bollinger Band', 'দাম আপার বলিঞ্জার ব্যান্ড পরীক্ষা করছে');
    }

    $supports = array_values(array_filter($levels, function ($l) use ($price) { return $l['type'] === 'SUPPORT' && $l['price'] < $price; }));
    tb_usort_stable($supports, function ($x, $y) { return $y['price'] <=> $x['price']; });
    $support = isset($supports[0]) ? $supports[0] : null;
    $resistances = array_values(array_filter($levels, function ($l) use ($price) { return $l['type'] === 'RESISTANCE' && $l['price'] > $price; }));
    tb_usort_stable($resistances, function ($x, $y) { return $x['price'] <=> $y['price']; });
    $resistance = isset($resistances[0]) ? $resistances[0] : null;
    if ($support && $price - $support['price'] <= $a * 0.9) {
        $addMeanRev('BUY', 1, 'Price is near support ' . tb_round($support['price'], $p), 'দাম সাপোর্ট ' . tb_round($support['price'], $p) . '-এর কাছে');
    }
    if ($resistance && $resistance['price'] - $price <= $a * 0.9) {
        $addMeanRev('SELL', 1, 'Price is near resistance ' . tb_round($resistance['price'], $p), 'দাম রেজিস্ট্যান্স ' . tb_round($resistance['price'], $p) . '-এর কাছে');
    }

    if ($adx !== null && $plusDI !== null && $minusDI !== null) {
        if ($adx >= 25) {
            if ($plusDI > $minusDI) $addFactor('BUY', 1, 'ADX ' . tb_fixed($adx, 0) . ': strong trend, buyers in control (+DI > -DI)', 'ADX ' . tb_fixed($adx, 0) . ': শক্তিশালী ট্রেন্ড, ক্রেতাদের নিয়ন্ত্রণ (+DI > -DI)');
            else $addFactor('SELL', 1, 'ADX ' . tb_fixed($adx, 0) . ': strong trend, sellers in control (-DI > +DI)', 'ADX ' . tb_fixed($adx, 0) . ': শক্তিশালী ট্রেন্ড, বিক্রেতাদের নিয়ন্ত্রণ (-DI > +DI)');
        } elseif ($adx < 18) {
            $addFactor('NEUTRAL', 0, 'ADX ' . tb_fixed($adx, 0) . ': choppy/range-bound market — signals are less reliable', 'ADX ' . tb_fixed($adx, 0) . ': এলোমেলো/রেঞ্জ মার্কেট — সিগন্যাল কম নির্ভরযোগ্য');
        }
    }

    $lastCandle = $candles[count($candles) - 1];
    if ($volumeRatio !== null && $volumeRatio >= 1.5 && $lastCandle) {
        if ($lastCandle['close'] > $lastCandle['open']) $addFactor('BUY', 1, 'Volume spike (' . tb_fixed($volumeRatio, 1) . '× average) on a bullish candle', 'বুলিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ' . tb_fixed($volumeRatio, 1) . '×)');
        elseif ($lastCandle['close'] < $lastCandle['open']) $addFactor('SELL', 1, 'Volume spike (' . tb_fixed($volumeRatio, 1) . '× average) on a bearish candle', 'বেয়ারিশ ক্যান্ডেলে ভলিউম স্পাইক (গড়ের ' . tb_fixed($volumeRatio, 1) . '×)');
    }

    if ($pattern && $pattern['bias'] !== 'NEUTRAL') {
        if ($pattern['bias'] === 'BULLISH') $addFactor('BUY', 1, 'Candlestick pattern: ' . $pattern['nameEn'], 'ক্যান্ডেলস্টিক প্যাটার্ন: ' . $pattern['nameBn']);
        else $addFactor('SELL', 1, 'Candlestick pattern: ' . $pattern['nameEn'], 'ক্যান্ডেলস্টিক প্যাটার্ন: ' . $pattern['nameBn']);
    }

    if ($fib) {
        $golden = array_values(array_filter($fib['levels'], function ($l) { return $l['ratio'] === 0.5 || $l['ratio'] === 0.618; }));
        $near = null;
        foreach ($golden as $l) { if (abs($l['price'] - $price) <= 0.3 * $a) { $near = $l; break; } }
        if ($near) {
            if ($fib['direction'] === 'UP') $addFactor('BUY', 1, 'Price is in the golden retracement zone (' . $near['ratio'] . ') of the last up-swing', 'দাম শেষ ঊর্ধ্ব-সুইংয়ের গোল্ডেন রিট্রেসমেন্ট জোনে (' . $near['ratio'] . ')');
            else $addFactor('SELL', 1, 'Price is in the golden retracement zone (' . $near['ratio'] . ') of the last down-swing', 'দাম শেষ নিম্ন-সুইংয়ের গোল্ডেন রিট্রেসমেন্ট জোনে (' . $near['ratio'] . ')');
        }
    }

    // Slow Stochastic mean-reversion zones.
    if ($stochK !== null && $stochD !== null) {
        if ($stochK < 20 && $stochD < 25) $addMeanRev('BUY', 1, 'Stochastic oversold (' . tb_fixed($stochK, 0) . ')', 'স্টোকাস্টিক ওভারসোল্ড (' . tb_fixed($stochK, 0) . ')');
        elseif ($stochK > 80 && $stochD > 75) $addMeanRev('SELL', 1, 'Stochastic overbought (' . tb_fixed($stochK, 0) . ')', 'স্টোকাস্টিক ওভারবট (' . tb_fixed($stochK, 0) . ')');
    }

    // RSI divergence — a strong reversal confluence.
    if ($divergence) {
        if ($divergence['type'] === 'BULLISH') $addFactor('BUY', 2, 'Bullish RSI divergence (price lower low, RSI higher low)', 'বুলিশ RSI ডাইভারজেন্স (দামের লোয়ার লো, RSI-এর হায়ার লো)');
        else $addFactor('SELL', 2, 'Bearish RSI divergence (price higher high, RSI lower high)', 'বেয়ারিশ RSI ডাইভারজেন্স (দামের হায়ার হাই, RSI-এর লোয়ার হাই)');
    }

    // Donchian channel breakout (20).
    if ($donchian && $donchian['breakout']) {
        if ($donchian['breakout'] === 'UP') $addFactor('BUY', 1, 'Donchian breakout above the 20-candle high', '২০-ক্যান্ডেল হাইয়ের উপরে ডনচিয়ান ব্রেকআউট');
        else $addFactor('SELL', 1, 'Donchian breakdown below the 20-candle low', '২০-ক্যান্ডেল লোয়ের নিচে ডনচিয়ান ব্রেকডাউন');
    }

    // Classic pivot-point support/resistance tests.
    if ($pivots) {
        if (abs($price - $pivots['s1']) <= 0.3 * $a || abs($price - $pivots['s2']) <= 0.3 * $a) $addMeanRev('BUY', 1, 'Price is testing a pivot support (S1/S2)', 'দাম পিভট সাপোর্ট (S1/S2) পরীক্ষা করছে');
        elseif (abs($price - $pivots['r1']) <= 0.3 * $a || abs($price - $pivots['r2']) <= 0.3 * $a) $addMeanRev('SELL', 1, 'Price is testing a pivot resistance (R1/R2)', 'দাম পিভট রেজিস্ট্যান্স (R1/R2) পরীক্ষা করছে');
    }

    // Supertrend (10,3) — a strong trend-following filter.
    if ($supertrend) {
        if ($supertrend['direction'] === 'UP') $addFactor('BUY', 2, 'Supertrend is bullish (price above the trend line)', 'সুপারট্রেন্ড বুলিশ (দাম ট্রেন্ড লাইনের উপরে)');
        else $addFactor('SELL', 2, 'Supertrend is bearish (price below the trend line)', 'সুপারট্রেন্ড বেয়ারিশ (দাম ট্রেন্ড লাইনের নিচে)');
    }

    // Rolling VWAP (50) — institutional fair-value benchmark.
    if ($vwap !== null) {
        if ($price > $vwap) $addFactor('BUY', 1, 'Price is above VWAP (buyers in control)', 'দাম VWAP-এর উপরে (ক্রেতাদের নিয়ন্ত্রণ)');
        else $addFactor('SELL', 1, 'Price is below VWAP (sellers in control)', 'দাম VWAP-এর নিচে (বিক্রেতাদের নিয়ন্ত্রণ)');
    }

    $htfConflict = false;
    if ($htf && $htf['trend'] !== 'MIXED') {
        if ($htf['trend'] === 'UP') $addFactor('BUY', 1, 'Higher timeframe (' . $htf['timeframe'] . ') trend is UP — confluence', 'বড় টাইমফ্রেম (' . $htf['timeframe'] . ') ট্রেন্ড ঊর্ধ্বমুখী — কনফ্লুয়েন্স');
        else $addFactor('SELL', 1, 'Higher timeframe (' . $htf['timeframe'] . ') trend is DOWN — confluence', 'বড় টাইমফ্রেম (' . $htf['timeframe'] . ') ট্রেন্ড নিম্নমুখী — কনফ্লুয়েন্স');
    }

    $regimeLabelEn = $regime === 'TRENDING' ? 'Trending' : ($regime === 'VOLATILE' ? 'High volatility' : 'Range-bound');
    $regimeLabelBn = $regime === 'TRENDING' ? 'ট্রেন্ডিং' : ($regime === 'VOLATILE' ? 'উচ্চ ভোলাটিলিটি' : 'রেঞ্জ-বাউন্ড');
    $adxStr = $adx !== null ? tb_fixed($adx, 0) : 'n/a';
    $bbStrEn = $snap['bbWidthPct'] !== null ? $snap['bbWidthPct'] . 'th pct' : 'n/a';
    $bbStrBn = $snap['bbWidthPct'] !== null ? $snap['bbWidthPct'] . '%' : 'n/a';
    $addFactor('NEUTRAL', 0, 'Market regime: ' . $regimeLabelEn . ' (ADX ' . $adxStr . ', BB-width ' . $bbStrEn . ')', 'মার্কেট রেজিম: ' . $regimeLabelBn . ' (ADX ' . $adxStr . ', BB-প্রস্থ ' . $bbStrBn . ')');
    $qualityBn = $session['quality'] === 'HIGH' ? 'উচ্চ' : ($session['quality'] === 'MEDIUM' ? 'মাঝারি' : 'কম');
    $addFactor('NEUTRAL', 0, 'Session: ' . $session['nameEn'] . ' — liquidity ' . $session['quality'], 'সেশন: ' . $session['nameBn'] . ' — লিকুইডিটি ' . $qualityBn);

    // --- Fundamental + sentiment confluence (the 3-pillar framework) ---
    $fund = $ctx !== null && isset($ctx['fundamental']) ? $ctx['fundamental'] : null;
    $sent = $ctx !== null && isset($ctx['sentiment']) ? $ctx['sentiment'] : null;

    // Crypto Fear & Greed — contrarian sentiment gauge (source: alternative.me).
    if ($sent && isset($sent['fearGreed']) && $sent['fearGreed'] && $asset['category'] === 'crypto') {
        $v = $sent['fearGreed']['value'];
        if ($v <= 25) $addFactor('BUY', 1, 'Crypto Fear & Greed ' . $v . ' (extreme fear) — contrarian opportunity zone', 'ক্রিপ্টো ফিয়ার অ্যান্ড গ্রিড ' . $v . ' (চরম ভয়) — কন্ট্রারিয়ান সুযোগের অঞ্চল');
        elseif ($v >= 75) $addFactor('SELL', 1, 'Crypto Fear & Greed ' . $v . ' (extreme greed) — contrarian caution', 'ক্রিপ্টো ফিয়ার অ্যান্ড গ্রিড ' . $v . ' (চরম লোভ) — কন্ট্রারিয়ান সতর্কতা');
    }

    // Risk-on/risk-off confluence for forex/metals via currency risk sensitivity.
    if ($sent && isset($sent['risk']) && $sent['risk'] && $sent['risk']['label'] !== 'MIXED' && $asset['category'] !== 'crypto') {
        $riskOnSens = ['AUD' => 2, 'NZD' => 2, 'CAD' => 1, 'EUR' => 1, 'GBP' => 1, 'USD' => -1, 'JPY' => -2, 'CHF' => -2, 'XAU' => -2, 'XAG' => -2];
        $parts = array_map('strtoupper', explode('-', $asset['id']));
        $sens = (isset($riskOnSens[$parts[0]]) ? $riskOnSens[$parts[0]] : 0) - (isset($riskOnSens[$parts[1]]) ? $riskOnSens[$parts[1]] : 0);
        if ($sens !== 0) {
            $riskOn = $sent['risk']['label'] === 'RISK_ON';
            $favorsBuy = $riskOn ? $sens > 0 : $sens < 0;
            $side = $favorsBuy ? 'BUY' : 'SELL';
            $addFactor($side, 1, 'Risk sentiment is ' . ($riskOn ? 'RISK-ON' : 'RISK-OFF') . ' — supports ' . $side . ' on ' . $asset['symbol'], 'রিস্ক সেন্টিমেন্ট ' . ($riskOn ? 'RISK-ON' : 'RISK-OFF') . ' — ' . $asset['symbol'] . '-এ ' . $side . ' সমর্থন করে');
        }
    }

    // Currency-strength confluence: trade the stronger currency vs the weaker.
    $cs = $fund && isset($fund['currencyStrength']) ? $fund['currencyStrength'] : null;
    if ($cs && $cs['base'] !== null && $cs['quote'] !== null) {
        if ($cs['base'] - $cs['quote'] >= 0.05) $addFactor('BUY', 1, 'Base currency is stronger across pairs (rank ' . $cs['baseRank'] . ' vs ' . $cs['quoteRank'] . ')', 'বেস কারেন্সি পেয়ারগুলোতে শক্তিশালী (র‍্যাঙ্ক ' . $cs['baseRank'] . ' বনাম ' . $cs['quoteRank'] . ')');
        elseif ($cs['quote'] - $cs['base'] >= 0.05) $addFactor('SELL', 1, 'Quote currency is stronger across pairs (rank ' . $cs['quoteRank'] . ' vs ' . $cs['baseRank'] . ')', 'কোট কারেন্সি পেয়ারগুলোতে শক্তিশালী (র‍্যাঙ্ক ' . $cs['quoteRank'] . ' বনাম ' . $cs['baseRank'] . ')');
    }

    $net = $buy - $sell;
    $signal = 'NEUTRAL';
    $confidence = 'low';
    if ($net >= 3) { $signal = 'BUY'; $confidence = $net >= 6 ? 'high' : 'medium'; }
    elseif ($net <= -3) { $signal = 'SELL'; $confidence = $net <= -6 ? 'high' : 'medium'; }

    if ($adx !== null && $adx < 18 && $signal !== 'NEUTRAL') {
        if (abs($net) < 5) {
            $signal = 'NEUTRAL'; $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'ADX ' . tb_fixed($adx, 0) . ' — market is choppy, standing aside', 'labelBn' => 'ADX ' . tb_fixed($adx, 0) . ' — মার্কেট এলোমেলো, ট্রেড থেকে বিরত থাকা হচ্ছে']);
        } elseif ($confidence === 'high') {
            $confidence = 'medium';
        }
    }

    if ($htf && $signal !== 'NEUTRAL') {
        $against = ($signal === 'BUY' && $htf['trend'] === 'DOWN') || ($signal === 'SELL' && $htf['trend'] === 'UP');
        if ($against) {
            $htfConflict = true;
            if (abs($net) < 6) {
                $signal = 'NEUTRAL'; $confidence = 'low';
                array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Signal conflicts with the ' . $htf['timeframe'] . ' trend — standing aside', 'labelBn' => 'সিগন্যাল ' . $htf['timeframe'] . ' ট্রেন্ডের বিপরীত — ট্রেড থেকে বিরত থাকা হচ্ছে']);
            } else {
                $confidence = $confidence === 'high' ? 'medium' : 'low';
                array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Counter-trend vs ' . $htf['timeframe'] . ' — reduced confidence, extra caution', 'labelBn' => $htf['timeframe'] . ' ট্রেন্ডের বিপরীত ট্রেড — কনফিডেন্স কমানো হলো, বাড়তি সতর্কতা']);
            }
        }
    }

    if ($rsi !== null) {
        if ($signal === 'BUY' && $rsi > 78) {
            $signal = 'NEUTRAL'; $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'RSI ' . tb_fixed($rsi, 1) . ' is extremely overbought — chasing here is risky', 'labelBn' => 'RSI ' . tb_fixed($rsi, 1) . ' অতিরিক্ত ওভারবট — এখন কেনা ঝুঁকিপূর্ণ']);
        } elseif ($signal === 'SELL' && $rsi < 22) {
            $signal = 'NEUTRAL'; $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'RSI ' . tb_fixed($rsi, 1) . ' is extremely oversold — shorting here is risky', 'labelBn' => 'RSI ' . tb_fixed($rsi, 1) . ' অতিরিক্ত ওভারসোল্ড — এখন বেচা ঝুঁকিপূর্ণ']);
        }
    }

    // Data-quality guard: never issue a trade signal on stale/closed-market data,
    // and never claim high confidence on a delayed feed or a bad-tick spike.
    $dq = isset($snap['dataQuality']) ? $snap['dataQuality'] : null;
    $dqBlock = null;
    if ($dq) {
        if ($dq['marketClosed']) {
            $dqBlock = 'closed';
            $signal = 'NEUTRAL';
            $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Market is closed for the weekend — no fresh quotes', 'labelBn' => 'সাপ্তাহিক ছুটিতে মার্কেট বন্ধ — নতুন দর নেই']);
        } elseif ($dq['freshness'] === 'STALE') {
            $dqBlock = 'stale';
            $signal = 'NEUTRAL';
            $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Price data is stale — standing aside until fresh candles arrive', 'labelBn' => 'দামের ডেটা পুরনো — তাজা ক্যান্ডেল আসা পর্যন্ত বিরত থাকা হচ্ছে']);
        } else {
            if ($dq['freshness'] === 'DELAYED' && $confidence === 'high') {
                $confidence = 'medium';
                array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Data feed is delayed — confidence reduced', 'labelBn' => 'ডেটা ফিড বিলম্বিত — আস্থা কমানো হলো']);
            }
            if ($dq['spike']) {
                if ($confidence === 'high') $confidence = 'medium';
                array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Abnormal spike in the last candle (possible bad tick) — extra caution', 'labelBn' => 'শেষ ক্যান্ডেলে অস্বাভাবিক স্পাইক (ভুল টিক হতে পারে) — বাড়তি সতর্কতা']);
            }
        }
    }

    // News blackout guard: stand aside around high-impact economic releases.
    if ($fund && isset($fund['newsBlackout']) && $fund['newsBlackout']['active']) {
        $dqBlock = 'news';
        $signal = 'NEUTRAL';
        $confidence = 'low';
        array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'High-impact news window — standing aside until volatility settles', 'labelBn' => 'বড় খবরের উইন্ডো — অস্থিরতা কমলে তবেই ট্রেড, এখন বিরত থাকা হচ্ছে']);
    }

    // Broker-session guard (Exness / MT5): daily break (metals), weekend closure, rollover.
    $brokerBreak = false;
    $brokerSess = isset($ctx['broker']) ? $ctx['broker'] : null;
    if ($brokerSess && $signal !== 'NEUTRAL') {
        if ($brokerSess['state'] === 'CLOSED' || $brokerSess['state'] === 'DAILY_BREAK') {
            $signal = 'NEUTRAL';
            $confidence = 'low';
            $brokerBreak = true;
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => $brokerSess['state'] === 'DAILY_BREAK' ? 'Daily break — trading paused for this instrument' : 'Weekend closure — market closed', 'labelBn' => $brokerSess['state'] === 'DAILY_BREAK' ? 'দৈনিক বিরতি — এই ইনস্ট্রুমেন্টে ট্রেড এখন বন্ধ' : 'সাপ্তাহিক ছুটি — মার্কেট বন্ধ']);
        } elseif ($brokerSess['state'] === 'ROLLOVER') {
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Rollover window — spreads widen and liquidity thins; confidence reduced', 'labelBn' => 'রোলওভার উইন্ডো — স্প্রেড বাড়ে ও লিকুইডিটি কমে; আস্থা কমানো হলো']);
        }
    }

    // Setup-quality checklist (also gates "high" confidence for honesty).
    $checkDir = $signal !== 'NEUTRAL' ? $signal : ($net >= 0 ? 'BUY' : 'SELL');
    $checks = tb_build_setup_checks($snap, $checkDir);
    $okCount = count(array_filter($checks, function ($c) { return $c['ok']; }));
    if ($confidence === 'high' && $okCount < 4) $confidence = 'medium';

    // Weak-setup gate: a directional signal needs at least 3 of the 6 independent
    // setup conditions — a vote majority with a weak checklist is noise.
    if ($signal !== 'NEUTRAL' && $okCount < 3) {
        $signal = 'NEUTRAL';
        $confidence = 'low';
        array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Only ' . $okCount . '/6 setup conditions met — too weak to trade', 'labelBn' => 'মাত্র ' . $okCount . '/6টি সেটআপ শর্ত মিলছে — ট্রেড করার জন্য খুব দুর্বল']);
    }

    // Thin-liquidity session caution for forex/metals (crypto trades 24/7).
    if ($asset['category'] !== 'crypto' && $session['quality'] === 'LOW' && $signal !== 'NEUTRAL') {
        if ($confidence === 'high') $confidence = 'medium';
        array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Thin-liquidity session — wider spreads and less reliable fills; extra caution', 'labelBn' => 'লিকুইডিটি কম এমন সেশন — স্প্রেড বেশি ও ফিল কম নির্ভরযোগ্য; বাড়তি সতর্কতা']);
    }

    // Self-learning calibration: recent REAL outcomes on this pair/timeframe.
    // A persistently losing pair/timeframe stands aside; a weak one gets capped.
    if ($tfKey && $signal !== 'NEUTRAL') {
        $ak = $asset['id'] . '|' . $tfKey;
        $st = isset($learn['assets'][$ak]) ? $learn['assets'][$ak] : null;
        $n = $st ? $st['wins'] + $st['losses'] : 0;
        if ($st && $n >= 12 && $st['wins'] / $n < 0.25) {
            $wr = (int) round($st['wins'] / $n * 100);
            $signal = 'NEUTRAL';
            $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Self-learning: ' . $asset['symbol'] . ' ' . $tfKey . ' signals won only ' . $wr . '% of the last ' . $n . ' — standing aside until performance recovers', 'labelBn' => 'স্ব-শিক্ষা: ' . $asset['symbol'] . ' ' . $tfKey . '-এ সাম্প্রতিক ' . $n . 'টি সিগন্যালের মাত্র ' . $wr . '% জিতেছে — পারফরম্যান্স না ফেরা পর্যন্ত বিরত থাকা হচ্ছে']);
        } elseif ($st && $n >= 10 && $st['wins'] / $n < 0.4) {
            $wr = (int) round($st['wins'] / $n * 100);
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Self-learning: recent win rate ' . $wr . '% (' . $n . ' signals) on this pair/timeframe — confidence reduced', 'labelBn' => 'স্ব-শিক্ষা: এই পেয়ার/টাইমফ্রেমে সাম্প্রতিক জয়ের হার ' . $wr . '% (' . $n . 'টি সিগন্যাল) — আস্থা কমানো হলো']);
        }
    }
    // Self-learning calibration: regime-level performance.
    if ($signal !== 'NEUTRAL') {
        $rst = isset($learn['regimes'][$regime]) ? $learn['regimes'][$regime] : null;
        $rn = $rst ? $rst['wins'] + $rst['losses'] : 0;
        if ($rst && $rn >= 10 && $rst['wins'] / $rn < 0.35) {
            $wr = (int) round($rst['wins'] / $rn * 100);
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Self-learning: ' . $regimeLabelEn . ' regime signals won only ' . $wr . '% recently (' . $rn . ' signals) — confidence reduced', 'labelBn' => 'স্ব-শিক্ষা: ' . $regimeLabelBn . ' রেজিমে সাম্প্রতিক জয়ের হার মাত্র ' . $wr . '% (' . $rn . 'টি সিগন্যাল) — আস্থা কমানো হলো']);
        }
    }

    // Drawdown circuit breaker: consecutive real losses → reduce risk / stand aside.
    $riskBrake = false;
    if ($signal !== 'NEUTRAL' && $lossStreak >= 3) {
        if ($lossStreak >= 5) {
            $signal = 'NEUTRAL';
            $confidence = 'low';
            $riskBrake = true;
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Risk brake: ' . $lossStreak . ' consecutive losses — standing aside to protect capital (avoid revenge trading)', 'labelBn' => 'ঝুঁকি ব্রেক: টানা ' . $lossStreak . 'টি লস — মূলধন বাঁচাতে এখন বিরত থাকা হচ্ছে (প্রতিশোধমূলক ট্রেড এড়ান)']);
        } else {
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Risk brake: ' . $lossStreak . ' consecutive losses — confidence reduced; cut your position size', 'labelBn' => 'ঝুঁকি ব্রেক: টানা ' . $lossStreak . 'টি লস — আস্থা কমানো হলো; পজিশন সাইজ ছোট করুন']);
        }
    }

    // Regime-adaptive stop distance and reward targets.
    $slMult = $regime === 'VOLATILE' ? 2.0 : ($regime === 'RANGING' ? 1.2 : 1.5);
    // Minimum 1:2 reward:risk on the first target (user risk-management rule).
    $tp1R = 2.0;
    $tp2R = $regime === 'TRENDING' ? 3.5 : ($regime === 'VOLATILE' ? 3.0 : 2.5);

    $entryMid = $price;
    $risk = $slMult * $a;
    $slBasis = 'ATR';
    if ($signal === 'BUY' && $support) {
        $dist = $entryMid - $support['price'];
        if ($dist >= 0.4 * $a && $dist <= 2.2 * $a) {
            $structRisk = $dist + 0.25 * $a;
            if ($structRisk >= 0.9 * $a && $structRisk <= 2.5 * $a) { $risk = $structRisk; $slBasis = 'STRUCTURE'; }
        }
    } elseif ($signal === 'SELL' && $resistance) {
        $dist = $resistance['price'] - $entryMid;
        if ($dist >= 0.4 * $a && $dist <= 2.2 * $a) {
            $structRisk = $dist + 0.25 * $a;
            if ($structRisk >= 0.9 * $a && $structRisk <= 2.5 * $a) { $risk = $structRisk; $slBasis = 'STRUCTURE'; }
        }
    }

    // Room-to-target gate: a trade whose 1:2 target sits behind a nearby
    // structure wall is a bad suggestion. Stand aside when the nearest opposing
    // level is closer than 1.6R; when it sits just before TP1 (< 2.2R), reduce
    // confidence and warn to take partial profits early.
    $blockedLevel = null;
    if ($signal === 'BUY' && $resistance) {
        $room = $resistance['price'] - $entryMid;
        if ($room < 1.6 * $risk) {
            $blockedLevel = ['side' => 'BUY', 'price' => tb_round($resistance['price'], $p)];
            $signal = 'NEUTRAL';
            $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Resistance ' . tb_round($resistance['price'], $p) . ' is too close above entry — not enough room for a 1:2 target', 'labelBn' => 'রেজিস্ট্যান্স ' . tb_round($resistance['price'], $p) . ' এন্ট্রির খুব কাছে — ১:২ টার্গেটের জন্য পর্যাপ্ত জায়গা নেই']);
        } elseif ($room < 2.2 * $risk) {
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Resistance ' . tb_round($resistance['price'], $p) . ' sits just before TP1 — take partial profits early', 'labelBn' => 'রেজিস্ট্যান্স ' . tb_round($resistance['price'], $p) . ' TP1-এর ঠিক আগে — আগে আংশিক লাভ তুলুন']);
        }
    } elseif ($signal === 'SELL' && $support) {
        $room = $entryMid - $support['price'];
        if ($room < 1.6 * $risk) {
            $blockedLevel = ['side' => 'SELL', 'price' => tb_round($support['price'], $p)];
            $signal = 'NEUTRAL';
            $confidence = 'low';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Support ' . tb_round($support['price'], $p) . ' is too close below entry — not enough room for a 1:2 target', 'labelBn' => 'সাপোর্ট ' . tb_round($support['price'], $p) . ' এন্ট্রির খুব কাছে — ১:২ টার্গেটের জন্য পর্যাপ্ত জায়গা নেই']);
        } elseif ($room < 2.2 * $risk) {
            if ($confidence === 'high') $confidence = 'medium';
            array_unshift($factors, ['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'Support ' . tb_round($support['price'], $p) . ' sits just before TP1 — take partial profits early', 'labelBn' => 'সাপোর্ট ' . tb_round($support['price'], $p) . ' TP1-এর ঠিক আগে — আগে আংশিক লাভ তুলুন']);
        }
    }

    $confBn = $confidence === 'high' ? 'উচ্চ' : ($confidence === 'medium' ? 'মাঝারি' : 'কম');
    $plainBn = 'এখন ' . $asset['symbol'] . '-এ পরিষ্কার কোনো সুযোগ নেই (' . $okCount . '/6টি শর্ত মিলছে)। জোর করে ট্রেড না করে অপেক্ষা করুন — সুযোগ এলে সিগন্যাল আপডেট হবে।';
    $plainEn = 'No clear opportunity on ' . $asset['symbol'] . ' right now (' . $okCount . '/6 conditions met). Waiting beats forcing a trade — the signal will update when a setup forms.';
    if ($dqBlock === 'closed') {
        $plainBn = $asset['symbol'] . '-এর মার্কেট এখন সাপ্তাহিক ছুটিতে বন্ধ। নতুন দর আসছে না — মার্কেট খোলার পর তাজা ডেটায় সিগন্যাল দেখুন। এখন ট্রেড করা নিরাপদ নয়।';
        $plainEn = 'The ' . $asset['symbol'] . ' market is closed for the weekend. No fresh quotes are arriving — wait for the market to reopen and check the signal on fresh data. Trading now is not safe.';
    } elseif ($dqBlock === 'stale') {
        $plainBn = $asset['symbol'] . '-এর সর্বশেষ দর অনেক পুরনো — ডেটা ফিড আপডেট হচ্ছে না। পুরনো দামে সিগন্যাল ভুল হতে পারে, তাই এখন অপেক্ষা করুন। তাজা ক্যান্ডেল এলে সিগন্যাল নিজে থেকেই আপডেট হবে।';
        $plainEn = 'The latest ' . $asset['symbol'] . ' quote is too old — the data feed is not updating. Signals on stale prices can be wrong, so wait. The signal will refresh automatically when fresh candles arrive.';
    } elseif ($dqBlock === 'news') {
        $plainBn = $asset['symbol'] . '-এ এখন বড় অর্থনৈতিক খবরের উইন্ডো চলছে — খবর প্রকাশের সময় দাম হঠাৎ অনেক নড়ে ও স্প্রেড বাড়ে। এখন নতুন ট্রেড না করে খবরের পর প্রথম ক্যান্ডেল ক্লোজ হওয়া পর্যন্ত অপেক্ষা করুন।';
        $plainEn = $asset['symbol'] . ' is in a high-impact news window — prices swing sharply and spreads widen around releases. Avoid new trades now; wait for the first candle to close after the release.';
    } elseif ($blockedLevel) {
        $lvBn = $blockedLevel['side'] === 'BUY' ? 'রেজিস্ট্যান্স' : 'সাপোর্ট';
        $lvEn = $blockedLevel['side'] === 'BUY' ? 'resistance' : 'support';
        $plainBn = $asset['symbol'] . '-এ ' . ($blockedLevel['side'] === 'BUY' ? 'কেনার' : 'বেচার') . ' ভোট থাকলেও ' . $lvBn . ' ' . tb_fixed($blockedLevel['price'], $p) . ' খুব কাছে — ১:২ লাভের পর্যাপ্ত জায়গা নেই। দেয়ালের মুখে ট্রেড না করে ব্রেকআউট বা ভালো এন্ট্রির জন্য অপেক্ষা করুন।';
        $plainEn = 'Votes lean ' . $blockedLevel['side'] . ' on ' . $asset['symbol'] . ', but ' . $lvEn . ' ' . tb_fixed($blockedLevel['price'], $p) . ' is too close — there is no room for a 1:2 reward. Wait for a breakout or a better entry instead of trading into the wall.';
    } elseif ($riskBrake) {
        $plainBn = 'টানা ' . $lossStreak . 'টি ট্রেড লস হয়েছে — এখন নতুন ট্রেড না করে বিরতি নিন। মূলধন বাঁচানোই এখন সবচেয়ে জরুরি; প্রতিশোধমূলক ট্রেড ক্ষতি আরও বাড়ায়। কয়েকটি ভালো সেটআপে ছোট পজিশনে ফিরে আসুন।';
        $plainEn = $lossStreak . ' trades in a row have lost — pause new trades now. Protecting capital matters most; revenge trading deepens the drawdown. Return with smaller size on a few clean setups.';
    } elseif ($brokerBreak) {
        if ($brokerSess && $brokerSess['state'] === 'DAILY_BREAK') {
            $plainBn = $asset['symbol'] . '-এ এখন দৈনিক বিরতি চলছে (প্রায় ১ ঘণ্টা, ~১৭:০০–১৮:০০ নিউইয়র্ক) — এই সময়ে অর্ডার নেওয়া হ না। বিরতি শেষে মার্কেট খুললে তাজা দামে সিগন্যাল দেখুন।';
            $plainEn = $asset['symbol'] . ' is in the daily break (~1 hour, ~17:00–18:00 New York) — orders are not accepted now. Check the signal on fresh prices after the market reopens.';
        } else {
            $plainBn = $asset['symbol'] . ' মার্কেট এখন সাপ্তাহিক ছুটিতে বন্ধ। রবিবার রিওপেনের পর তাজা ডেটায় সিগন্যাল দেখুন — ছুটির শেষে দাম গ্যাপ করতে পারে।';
            $plainEn = $asset['symbol'] . ' is closed for the weekend. Check the signal on fresh data after the Sunday reopen — prices can gap at the reopen.';
        }
    }

    $score = max(0, min(100, (int) round(50 + ($net / 10) * 50)));

    $topFactors = function ($side) use ($factors) {
        $filtered = array_values(array_filter($factors, function ($f) use ($side) { return $f['side'] === $side; }));
        tb_usort_stable($filtered, function ($x, $y) { return $y['weight'] <=> $x['weight']; });
        return $filtered;
    };
    if ($signal === 'NEUTRAL') {
        $first3En = implode('; ', array_map(function ($f) { return $f['labelEn']; }, array_slice($factors, 0, 3)));
        $first3Bn = implode('; ', array_map(function ($f) { return $f['labelBn']; }, array_slice($factors, 0, 3)));
        $reasonEn = 'Signals are mixed on ' . $asset['symbol'] . ' (' . $first3En . '). No high-quality setup right now — waiting is the better trade.';
        $reasonBn = $asset['symbol'] . '-এ সিগন্যাল মিশ্র (' . $first3Bn . ')। এখন কোনো উচ্চমানের সেটআপ নেই — অপেক্ষা করাই ভালো ট্রেড।';
    } else {
        $topEn = implode('; ', array_map(function ($f) { return $f['labelEn']; }, array_slice($topFactors($signal), 0, 5)));
        $topBn = implode('; ', array_map(function ($f) { return $f['labelBn']; }, array_slice($topFactors($signal), 0, 5)));
        $reasonEn = $signal . ' case on ' . $asset['symbol'] . ': ' . $topEn . '. Levels are volatility- and structure-adjusted; risk only 1–2% of your account.' . ($htfConflict ? ' Counter-trend trade: be extra careful.' : '');
        $reasonBn = $asset['symbol'] . '-এ ' . ($signal === 'BUY' ? 'কেনার (BUY)' : 'বেচার (SELL)') . ' পক্ষে যুক্তি: ' . $topBn . '। লেভেলগুলো ভোলাটিলিটি ও স্ট্রাকচার-সমন্বিত; একাউন্টের ১–২% এর বেশি রিস্ক নেবেন না।' . ($htfConflict ? ' এটি কাউন্টার-ট্রেন্ড ট্রেড: বাড়তি সতর্ক থাকুন।' : '');
    }

    if ($signal === 'NEUTRAL') {
        return array_merge([
            'signal' => $signal,
            'confidence' => $confidence,
            'score' => $score,
            'entryLow' => null,
            'entryHigh' => null,
            'stopLoss' => null,
            'takeProfit1' => null,
            'takeProfit2' => null,
            'riskReward' => null,
            'reasonEn' => $reasonEn,
            'reasonBn' => $reasonBn,
            'factors' => $factors,
            'rr2' => null,
            'checks' => $checks,
            'plainBn' => $plainBn,
            'plainEn' => $plainEn,
        ], tb_management_plan($signal, $regime, 'ATR'));
    }

    $entryLow = $signal === 'BUY' ? $price - 0.35 * $a : $price - 0.15 * $a;
    $entryHigh = $signal === 'BUY' ? $price + 0.15 * $a : $price + 0.35 * $a;
    $stopLoss = $signal === 'BUY' ? $entryMid - $risk : $entryMid + $risk;
    $tp1 = $signal === 'BUY' ? $entryMid + $tp1R * $risk : $entryMid - $tp1R * $risk;
    $tp2 = $signal === 'BUY' ? $entryMid + $tp2R * $risk : $entryMid - $tp2R * $risk;

    $actionBn = $signal === 'BUY' ? 'কিনুন' : 'বেচুন';
    $actionEn = $signal === 'BUY' ? 'buy' : 'sell';
    $plainBn = $asset['symbol'] . ' এখন ' . ($signal === 'BUY' ? 'কেনার' : 'বেচার') . ' সুযোগ দেখাচ্ছে (' . $okCount . '/6টি শর্ত মিলছে, আস্থা ' . $confBn . ')। প্রায় ' . tb_fixed(tb_round($entryMid, $p), $p) . '-এ ' . $actionBn . ', স্টপ-লস ' . tb_fixed(tb_round($stopLoss, $p), $p) . '-এ রাখুন। লাভ তুলুন ' . tb_fixed(tb_round($tp1, $p), $p) . '-এ (অর্ধেক) ও ' . tb_fixed(tb_round($tp2, $p), $p) . '-এ (বাকিটা)। একাউন্টের ১–২%-এর বেশি রিস্ক নয়।';
    $plainEn = $asset['symbol'] . ' shows a ' . $signal . ' opportunity (' . $okCount . '/6 conditions met, ' . $confidence . ' confidence). ' . $actionEn . ' near ' . tb_fixed(tb_round($entryMid, $p), $p) . ', set stop-loss at ' . tb_fixed(tb_round($stopLoss, $p), $p) . '. Take profit at ' . tb_fixed(tb_round($tp1, $p), $p) . ' (half) and ' . tb_fixed(tb_round($tp2, $p), $p) . ' (rest). Risk no more than 1–2% of your account.';

    return array_merge([
        'signal' => $signal,
        'confidence' => $confidence,
        'score' => $score,
        'entryLow' => tb_round($entryLow, $p),
        'entryHigh' => tb_round($entryHigh, $p),
        'stopLoss' => tb_round($stopLoss, $p),
        'takeProfit1' => tb_round($tp1, $p),
        'takeProfit2' => tb_round($tp2, $p),
        'riskReward' => tb_num($tp1R, 2),
        'reasonEn' => $reasonEn,
        'reasonBn' => $reasonBn,
        'factors' => $factors,
        'rr2' => tb_num($tp2R, 2),
        'checks' => $checks,
        'plainBn' => $plainBn,
        'plainEn' => $plainEn,
    ], tb_management_plan($signal, $regime, $slBasis));
}

/* ------------------------------------------------------------------ */
/* Gemini AI refinement (optional; key stays server-side)              */
/* ------------------------------------------------------------------ */

/**
 * Anti-hallucination guard: every number the AI writes must exist in the
 * engine's own data (indicator values, prices, levels) — otherwise the whole
 * AI response is rejected and the deterministic rule text is used instead.
 * 1:1 port of aiNumbersAllowed() in server-analysis.ts.
 */
function tb_ai_numbers_allowed($text, $snap, $fallback) {
    // Normalize Bengali digits to ASCII so both scripts are checked equally.
    $norm = str_replace(['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'], ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'], $text);
    preg_match_all('/-?\d+(?:\.\d+)?/', $norm, $m, PREG_OFFSET_CAPTURE);
    $nums = $m[0];
    if (count($nums) === 0) return true;
    $allowed = [];
    $push = function ($v) use (&$allowed) {
        if ($v !== null && is_finite((float) $v)) { $allowed[] = (float) $v; $allowed[] = abs((float) $v); }
    };
    $push($snap['price']); $push($snap['changePct']); $push($snap['rsi']);
    $push($snap['macd']); $push($snap['macdSignal']); $push($snap['macdHist']); $push($snap['macdHistPrev']);
    $push($snap['ema20']); $push($snap['ema50']); $push($snap['ema200']); $push($snap['atr']);
    $push($snap['bbUpper']); $push($snap['bbMiddle']); $push($snap['bbLower']);
    $push($snap['adx']); $push($snap['plusDI']); $push($snap['minusDI']); $push($snap['volumeRatio']); $push($snap['bbWidthPct']);
    $push($snap['stochK']); $push($snap['stochD']); $push($snap['vwap']);
    if ($snap['supertrend']) $push($snap['supertrend']['value']);
    if ($snap['donchian']) { $push($snap['donchian']['upper']); $push($snap['donchian']['lower']); }
    if ($snap['pivots']) { $push($snap['pivots']['p']); $push($snap['pivots']['r1']); $push($snap['pivots']['r2']); $push($snap['pivots']['r3']); $push($snap['pivots']['s1']); $push($snap['pivots']['s2']); $push($snap['pivots']['s3']); }
    if ($snap['fib']) {
        $push($snap['fib']['swingLow']); $push($snap['fib']['swingHigh']);
        foreach ($snap['fib']['levels'] as $l) { $push($l['price']); $push($l['ratio']); }
    }
    foreach ($snap['levels'] as $l) $push($l['price']);
    if ($snap['htf']) $push($snap['htf']['rsi']);
    $push($fallback['entryLow']); $push($fallback['entryHigh']); $push($fallback['stopLoss']);
    $push($fallback['takeProfit1']); $push($fallback['takeProfit2']); $push($fallback['riskReward']); $push($fallback['rr2']); $push($fallback['score']);
    foreach ($nums as $match) {
        $raw = $match[0]; $before = substr($norm, 0, $match[1]);
        if (preg_match('/(?:EMA|SMA|RSI|ADX|ATR|MACD|VWAP|TP|SL)$/i', $before)) continue;
        $n = (float) $raw;
        $dot = strpos($raw, '.'); $digits = $dot === false ? 0 : strlen($raw) - $dot - 1;
        $tol = $digits ? 0.5 * pow(10, -$digits) + 1e-10 : 1e-10;
        $ok = false;
        foreach ($allowed as $v) { if (abs($n - $v) <= $tol) { $ok = true; break; } }
        if (!$ok) return false;
    }
    return true;
}

/**
 * The AI is an explainer, not a decision-maker: it must confirm the rule
 * engine's signal, may only LOWER confidence, and every number it mentions
 * is fact-checked against the snapshot. Levels/score never come from the AI.
 */
function tb_valid_ai_review($s, $snap, $fallback) {
    if (!is_array($s) || !isset($s['signal']) || !in_array($s['signal'], ['BUY', 'SELL', 'NEUTRAL'], true)) return false;
    if ($s['signal'] !== $fallback['signal']) return false;
    if (!isset($s['confidence']) || !in_array($s['confidence'], ['low', 'medium', 'high'], true)) return false;
    if (!isset($s['reasonEn']) || !is_string($s['reasonEn']) || !isset($s['reasonBn']) || !is_string($s['reasonBn'])) return false;
    if (mb_strlen(trim($s['reasonEn']), 'UTF-8') < 20 || mb_strlen(trim($s['reasonBn']), 'UTF-8') < 20) return false;
    if (!preg_match('/[\x{0980}-\x{09FF}]/u', $s['reasonBn'])) return false; // must be real Bengali
    if ($snap['rsi'] !== null) {
        if ($s['signal'] === 'BUY' && $snap['rsi'] > 78) return false;
        if ($s['signal'] === 'SELL' && $snap['rsi'] < 22) return false;
    }
    if ($snap['htf'] && $snap['htf']['trend'] !== 'MIXED') {
        if ($s['signal'] === 'BUY' && $snap['htf']['trend'] === 'DOWN' && $s['confidence'] === 'high') return false;
        if ($s['signal'] === 'SELL' && $snap['htf']['trend'] === 'UP' && $s['confidence'] === 'high') return false;
    }
    if (!tb_ai_numbers_allowed($s['reasonEn'], $snap, $fallback)) return false;
    if (!tb_ai_numbers_allowed($s['reasonBn'], $snap, $fallback)) return false;
    return true;
}

/**
 * Refine the rule-engine suggestion with Gemini when a key is configured.
 * $httpPostJson(url, headers, bodyArray, timeoutSec) → decoded response array|null.
 */
/* Apply a validated AI review onto the rule-engine suggestion (levels stay).
 * The AI may only LOWER confidence — never raise it. Every level, the score,
 * checklist and management plan stay 100% rule-engine output. */
function tb_apply_ai_review($parsed, $fallback) {
    $rank = ['low' => 0, 'medium' => 1, 'high' => 2];
    $confBn = ['high' => 'উচ্চ', 'medium' => 'মাঝারি', 'low' => 'কম'];
    $conf = $rank[$parsed['confidence']] < $rank[$fallback['confidence']] ? $parsed['confidence'] : $fallback['confidence'];
    $plainBn = $fallback['plainBn'];
    $plainEn = $fallback['plainEn'];
    if ($conf !== $fallback['confidence']) {
        $plainEn = str_replace(', ' . $fallback['confidence'] . ' confidence)', ', ' . $conf . ' confidence)', $plainEn);
        $plainBn = str_replace('আস্থা ' . $confBn[$fallback['confidence']] . ')', 'আস্থা ' . $confBn[$conf] . ')', $plainBn);
    }
    return array_merge($fallback, [
        'confidence' => $conf,
        'reasonEn' => mb_substr($parsed['reasonEn'], 0, 600, 'UTF-8'),
        'reasonBn' => mb_substr($parsed['reasonBn'], 0, 600, 'UTF-8'),
        'plainBn' => $plainBn,
        'plainEn' => $plainEn,
    ]);
}

function tb_gemini_refine($asset, $tfKey, $snap, $candles, $fallback, $apiKey, $httpPostJson, $cachedReview = null) {
    if (!$apiKey || !is_callable($httpPostJson)) return ['suggestion' => $fallback, 'engine' => 'rules', 'review' => null];
    // Reuse a recent explanation for the SAME rule-engine decision when it
    // still fact-checks against the fresh snapshot (mirrors Node aiReviewCache).
    if (is_array($cachedReview) && isset($cachedReview['review'], $cachedReview['at'])
        && tb_now_ms() - $cachedReview['at'] < 600000
        && tb_valid_ai_review($cachedReview['review'], $snap, $fallback)) {
        return ['suggestion' => tb_apply_ai_review($cachedReview['review'], $fallback), 'engine' => 'gemini', 'review' => null];
    }
    $tfs = tb_timeframes();
    $p = $asset['precision'];
    $f = function ($v, $d) { return $v !== null ? tb_fixed($v, $d) : 'n/a'; };
    $levelsStr = implode(', ', array_map(function ($l) use ($p) { return $l['type'] . ' ' . tb_round($l['price'], $p) . ' (strength ' . $l['strength'] . ')'; }, $snap['levels']));
    if ($levelsStr === '') $levelsStr = 'none detected';
    $fibHead = $snap['fib'] ? $snap['fib']['direction'] . ' swing ' . $snap['fib']['swingLow'] . '→' . $snap['fib']['swingHigh'] : 'n/a';
    $fibLevels = $snap['fib'] ? implode(', ', array_map(function ($l) { return $l['ratio'] . '=' . $l['price']; }, $snap['fib']['levels'])) : 'n/a';
    $last20 = implode(', ', array_map(function ($c) use ($p) { return tb_round($c['close'], $p); }, array_slice($candles, -20)));
    $patternStr = $snap['pattern'] ? $snap['pattern']['nameEn'] . ' (' . $snap['pattern']['bias'] . ')' : 'none';
    $htfTf = $snap['htf'] ? $snap['htf']['timeframe'] : 'n/a';
    $htfTrend = $snap['htf'] ? $snap['htf']['trend'] : 'n/a';
    $htfRsi = $snap['htf'] ? $f($snap['htf']['rsi'], 1) : 'n/a';

    $okCount = count(array_filter($fallback['checks'], function ($c) { return $c['ok']; }));
    $decisionBlock = $fallback['signal'] === 'NEUTRAL'
        ? "Signal: NEUTRAL (no trade — wait)\nConfidence: " . $fallback['confidence'] . "\nSetup checks passed: " . $okCount . '/6'
        : "Signal: " . $fallback['signal'] . "\nConfidence: " . $fallback['confidence'] . "\nEntry zone: " . $fallback['entryLow'] . ' – ' . $fallback['entryHigh'] . "\nStop-loss: " . $fallback['stopLoss'] . "\nTake-profit 1: " . $fallback['takeProfit1'] . "\nTake-profit 2: " . $fallback['takeProfit2'] . "\nSetup checks passed: " . $okCount . '/6';
    $prompt = "You are a disciplined technical analyst for the Tradebd educational platform.\n"
        . "A deterministic rule engine has ALREADY decided the signal and computed every trade level from the data below. Your job is ONLY to explain that decision honestly in plain language — you must not change it.\n\n"
        . "Rule-engine decision (FINAL):\n" . $decisionBlock . "\n\n"
        . 'Asset: ' . $asset['symbol'] . ' (' . $asset['category'] . ")\n"
        . 'Timeframe: ' . $tfs[$tfKey]['label'] . "\n"
        . 'Last price: ' . tb_round($snap['price'], $p) . "\n"
        . '24-candle change: ' . tb_fixed($snap['changePct'], 2) . "%\n"
        . 'RSI(14): ' . $f($snap['rsi'], 2) . "\n"
        . 'MACD(12,26,9): line ' . $f($snap['macd'], 6) . ', signal ' . $f($snap['macdSignal'], 6) . ', histogram ' . $f($snap['macdHist'], 6) . ' (prev ' . $f($snap['macdHistPrev'], 6) . ")\n"
        . 'EMA20: ' . $f($snap['ema20'], $p) . ', EMA50: ' . $f($snap['ema50'], $p) . ', EMA200: ' . $f($snap['ema200'], $p) . "\n"
        . 'Bollinger(20,2): upper ' . $f($snap['bbUpper'], $p) . ', middle ' . $f($snap['bbMiddle'], $p) . ', lower ' . $f($snap['bbLower'], $p) . "\n"
        . 'ATR(14): ' . $f($snap['atr'], 6) . "\n"
        . 'EMA trend: ' . $snap['trend'] . "\n"
        . 'ADX(14): ' . $f($snap['adx'], 1) . ' (+DI ' . $f($snap['plusDI'], 1) . ', -DI ' . $f($snap['minusDI'], 1) . ")\n"
        . 'Volume ratio (last vs 20-avg): ' . $f($snap['volumeRatio'], 2) . "\n"
        . 'Candlestick pattern: ' . $patternStr . "\n"
        . 'Higher timeframe (' . $htfTf . '): trend ' . $htfTrend . ', RSI ' . $htfRsi . "\n"
        . 'Support/Resistance: ' . $levelsStr . "\n"
        . 'Market regime: ' . $snap['regime'] . ' (BB-width percentile ' . ($snap['bbWidthPct'] !== null ? $snap['bbWidthPct'] : 'n/a') . ")\n"
        . 'Trading session: ' . $snap['session']['nameEn'] . ' (liquidity ' . $snap['session']['quality'] . ")\n"
        . 'Fibonacci (' . $fibHead . '): ' . $fibLevels . "\n"
        . 'Last 20 closes: ' . $last20 . "\n\n"
        . "Rules:\n"
        . '- Return the SAME signal: "' . $fallback['signal'] . "\". Never invent a different one.\n"
        . '- confidence may be equal to or LOWER than "' . $fallback['confidence'] . "\" — never higher.\n"
        . "- reasonEn: exactly 2 short sentences explaining WHY this decision fits the data (cite the strongest indicators). reasonBn: the same meaning in natural Bengali (বাংলা). Keep terms like RSI, MACD, EMA, Stop Loss in English script.\n"
        . "- Use ONLY numbers that appear in the data above (indicator values, prices, levels). Never invent prices, targets or percentages. Prefer using no numbers at all.\n"
        . "- If the data is mixed or risky, say so honestly — do not hype the trade.\n"
        . "- This is educational, not financial advice.\n\n"
        . "Return ONLY JSON:\n"
        . '{"signal":"' . $fallback['signal'] . '","confidence":"low|medium|high","reasonEn":"...","reasonBn":"..."}';

    $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent';
    $body = [
        'contents' => [['parts' => [['text' => $prompt]]]],
        'generationConfig' => ['responseMimeType' => 'application/json', 'temperature' => 0.2],
    ];
    $response = $httpPostJson($url, ['x-goog-api-key: ' . $apiKey, 'Content-Type: application/json'], $body, 9);
    $text = isset($response['candidates'][0]['content']['parts'][0]['text']) ? $response['candidates'][0]['content']['parts'][0]['text'] : null;
    if (!is_string($text) || $text === '') return ['suggestion' => $fallback, 'engine' => 'rules', 'review' => null];
    $parsed = json_decode($text, true);
    if (!tb_valid_ai_review($parsed, $snap, $fallback)) return ['suggestion' => $fallback, 'engine' => 'rules', 'review' => null];
    return ['suggestion' => tb_apply_ai_review($parsed, $fallback), 'engine' => 'gemini', 'review' => $parsed];
}

/* ---------------- Free multi-model AI consensus panel ---------------- */

function tb_panel_model_allowed($id, $model, $providers, $registry, $disabled) {
    $provider = null; foreach ($providers as $p) if ($p['id'] === $id) { $provider = $p; break; }
    if (!$provider || empty($provider['enabled']) || in_array($id . '::' . $model, $disabled, true) || !function_exists('tb_ai_is_free')) return false;
    $discovered = [];
    foreach ($registry['models'] as $m) if ($m['providerId'] === $id && !empty($m['free']) && $m['status'] === 'active' && $m['removedAt'] == 0) $discovered[] = $m['modelId'];
    return tb_ai_is_free($provider, $model, $discovered);
}

function tb_ai_providers() {
    // প্যানেল key আগে (বট/এজেন্ট + মার্কেট-ডাটার একই স্টোর), .env fallback।
    $store = function_exists('tb_ai_key_store') ? tb_ai_key_store() : [];
    $pick = function ($id, $envName) use ($store) {
        $panel = isset($store[$id]) ? trim((string) $store[$id]) : '';
        $raw = $panel !== '' ? $panel : (tb_env($envName) ?: '');
        $parts = array_values(array_filter(array_map('trim', explode(',', $raw)), function ($x) { return $x !== ''; }));
        return isset($parts[0]) ? $parts[0] : '';
    };
    $list = [];
    if (!function_exists('tb_ai_load_settings') || !function_exists('tb_ai_effective_providers') || !function_exists('tb_ai_load_registry')) return $list;
    $settings = tb_ai_load_settings(); $providers = tb_ai_effective_providers($settings); $registry = tb_ai_load_registry();
    $disabled = isset($settings['disabledModels']) && is_array($settings['disabledModels']) ? $settings['disabledModels'] : [];
    $gk = $pick('gemini', 'GEMINI_API_KEY'); $gm = tb_env('GEMINI_MODEL') ?: 'gemini-2.5-flash';
    if ($gk !== '' && tb_panel_model_allowed('gemini', $gm, $providers, $registry, $disabled)) $list[] = ['id' => 'gemini', 'model' => $gm, 'key' => $gk];
    $ok = $pick('openrouter', 'OPENROUTER_API_KEY'); $override = tb_env('OPENROUTER_MODEL');
    $om = $override ?: 'meta-llama/llama-3.3-70b-instruct:free';
    if (!$override && !tb_panel_model_allowed('openrouter', $om, $providers, $registry, $disabled)) {
        foreach ($registry['models'] as $m) if ($m['providerId'] === 'openrouter' && tb_panel_model_allowed('openrouter', $m['modelId'], $providers, $registry, $disabled)) { $om = $m['modelId']; break; }
    }
    if ($ok !== '' && tb_panel_model_allowed('openrouter', $om, $providers, $registry, $disabled)) $list[] = ['id' => 'openrouter', 'model' => $om, 'key' => $ok];
    $gq = $pick('groq', 'GROQ_API_KEY'); $gqm = tb_env('GROQ_MODEL') ?: 'llama-3.3-70b-versatile';
    if ($gq !== '' && tb_panel_model_allowed('groq', $gqm, $providers, $registry, $disabled)) $list[] = ['id' => 'groq', 'model' => $gqm, 'key' => $gq];
    return $list;
}

function tb_valid_ai_vote($s, $snap, $fallback) {
    if (!is_array($s) || !isset($s['signal']) || !in_array($s['signal'], ['BUY', 'SELL', 'NEUTRAL'], true)) return false;
    if (!isset($s['confidence']) || !in_array($s['confidence'], ['low', 'medium', 'high'], true)) return false;
    if (!isset($s['reasonEn']) || !is_string($s['reasonEn']) || !isset($s['reasonBn']) || !is_string($s['reasonBn'])) return false;
    if (mb_strlen(trim($s['reasonEn']), 'UTF-8') < 20 || mb_strlen(trim($s['reasonBn']), 'UTF-8') < 20) return false;
    if (!preg_match('/[\x{0980}-\x{09FF}]/u', $s['reasonBn'])) return false;
    if ($snap['rsi'] !== null) {
        if ($s['signal'] === 'BUY' && $snap['rsi'] > 80) return false;
        if ($s['signal'] === 'SELL' && $snap['rsi'] < 20) return false;
    }
    if ($snap['htf'] && $snap['htf']['trend'] !== 'MIXED') {
        if ($s['signal'] === 'BUY' && $snap['htf']['trend'] === 'DOWN' && $s['confidence'] === 'high') return false;
        if ($s['signal'] === 'SELL' && $snap['htf']['trend'] === 'UP' && $s['confidence'] === 'high') return false;
    }
    if (!tb_ai_numbers_allowed($s['reasonEn'], $snap, $fallback)) return false;
    if (!tb_ai_numbers_allowed($s['reasonBn'], $snap, $fallback)) return false;
    return true;
}

function tb_ai_consensus_apply($votes, $fallback, $okCount) {
    $rank = ['low' => 0, 'medium' => 1, 'high' => 2];
    $order = ['low', 'medium', 'high'];
    $confBn = ['high' => 'উচ্চ', 'medium' => 'মাঝারি', 'low' => 'কম'];
    if (!count($votes)) {
        return ['suggestion' => $fallback, 'panel' => ['votes' => [], 'consensus' => 'NONE', 'applied' => false, 'noteEn' => 'No eligible AI vote was received; using the rule engine. Check provider keys, approved models and availability; OpenRouter models must be discovered and active.', 'noteBn' => 'অনুমোদিত AI ভোট পাওয়া যায়নি; রুল ইঞ্জিন ব্যবহার হচ্ছে। key, অনুমোদিত মডেল ও সার্ভিস পরীক্ষা করুন; OpenRouter মডেল খুঁজে সক্রিয় করতে হবে।']];
    }
    $agree = array_values(array_filter($votes, function ($v) use ($fallback) { return $v['signal'] === $fallback['signal']; }));
    $against = array_values(array_filter($votes, function ($v) use ($fallback) { return $v['signal'] !== $fallback['signal']; }));
    if ($fallback['signal'] !== 'NEUTRAL' && count($against) > count($votes) / 2) {
        $sug = array_merge($fallback, [
            'signal' => 'NEUTRAL', 'confidence' => 'low',
            'entryLow' => null, 'entryHigh' => null, 'stopLoss' => null, 'takeProfit1' => null, 'takeProfit2' => null, 'riskReward' => null, 'rr2' => null,
            'reasonEn' => 'AI panel veto: ' . count($against) . '/' . count($votes) . ' models disagree with the ' . $fallback['signal'] . ' setup — standing aside.',
            'reasonBn' => 'AI প্যানেল ভেটো: ' . count($votes) . 'টির মধ্যে ' . count($against) . 'টি মডেল ' . $fallback['signal'] . ' সেটআপের সাথে দ্বিমত — এখন ট্রেড নয়।',
            'plainEn' => 'The AI panel disagrees with this trade, so the engine stands aside. Wait for clearer agreement.',
            'plainBn' => 'AI প্যানেল এই ট্রেডের সাথে দ্বিমত করেছে, তাই ইঞ্জিন এখন ট্রেড করছে না। পরিষ্কার সম্মতির জন্য অপেক্ষা করুন।',
            'managementEn' => 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
            'managementBn' => 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
            'factors' => array_merge([['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => 'AI panel veto — majority of models disagree', 'labelBn' => 'AI প্যানেল ভেটো — বেশিরভাগ মডেল দ্বিমত']], $fallback['factors']),
        ]);
        return ['suggestion' => $sug, 'panel' => ['votes' => $votes, 'consensus' => 'VETO', 'applied' => true, 'noteEn' => 'AI panel vetoed the trade.', 'noteBn' => 'AI প্যানেল ট্রেডটি ভেটো করেছে।']];
    }
    $conf = $fallback['confidence']; $applied = false;
    if ($fallback['signal'] !== 'NEUTRAL' && count($agree)) {
        $minRank = min(array_map(function ($v) use ($rank) { return $rank[$v['confidence']]; }, $agree));
        if ($minRank < $rank[$conf]) {
            $conf = $order[$minRank]; $applied = true;
        }
    }
    // Only borrow reasoning from models that AGREE with the final signal; if
    // none agree, keep the rule engine's own text so it never contradicts the signal.
    $reasonEn = $fallback['reasonEn']; $reasonBn = $fallback['reasonBn'];
    if (count($agree)) {
        $pool = $agree;
        usort($pool, function ($a, $b) use ($rank) { return $rank[$b['confidence']] - $rank[$a['confidence']]; });
        $best = $pool[0];
        $reasonEn = mb_substr($best['reasonEn'], 0, 600, 'UTF-8');
        $reasonBn = mb_substr($best['reasonBn'], 0, 600, 'UTF-8');
    }
    $plainBn = $fallback['plainBn']; $plainEn = $fallback['plainEn'];
    if ($conf !== $fallback['confidence']) {
        $plainEn = str_replace(', ' . $fallback['confidence'] . ' confidence)', ', ' . $conf . ' confidence)', $plainEn);
        $plainBn = str_replace('আস্থা ' . $confBn[$fallback['confidence']] . ')', 'আস্থা ' . $confBn[$conf] . ')', $plainBn);
    }
    $consensus = count($against) === 0 ? 'AGREE' : (count($agree) > count($against) ? 'AGREE' : 'MIXED');
    $sug = array_merge($fallback, ['confidence' => $conf, 'reasonEn' => $reasonEn, 'reasonBn' => $reasonBn, 'plainBn' => $plainBn, 'plainEn' => $plainEn]);
    return ['suggestion' => $sug, 'panel' => ['votes' => $votes, 'consensus' => $consensus, 'applied' => $applied, 'noteEn' => 'AI panel: ' . count($agree) . '/' . count($votes) . ' agree (' . $consensus . ').', 'noteBn' => 'AI প্যানেল: ' . count($votes) . 'টির মধ্যে ' . count($agree) . 'টি একমত (' . $consensus . ')।']];
}

function tb_ai_call_provider($prov, $prompt, $httpPostJson) {
    if ($prov['id'] === 'gemini') {
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . $prov['model'] . ':generateContent';
        $body = ['contents' => [['parts' => [['text' => $prompt]]]], 'generationConfig' => ['responseMimeType' => 'application/json', 'temperature' => 0.2]];
        $response = $httpPostJson($url, ['x-goog-api-key: ' . $prov['key'], 'Content-Type: application/json'], $body, 9);
        return isset($response['candidates'][0]['content']['parts'][0]['text']) ? $response['candidates'][0]['content']['parts'][0]['text'] : null;
    }
    $url = $prov['id'] === 'openrouter' ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.groq.com/openai/v1/chat/completions';
    $headers = ['Authorization: Bearer ' . $prov['key'], 'Content-Type: application/json'];
    if ($prov['id'] === 'openrouter') { $headers[] = 'HTTP-Referer: https://tradebd.app'; $headers[] = 'X-Title: Tradebd'; }
    $body = ['model' => $prov['model'], 'temperature' => 0.2, 'messages' => [['role' => 'user', 'content' => $prompt]]];
    $response = $httpPostJson($url, $headers, $body, 9);
    return isset($response['choices'][0]['message']['content']) ? $response['choices'][0]['message']['content'] : null;
}

function tb_build_independent_prompt($asset, $tfKey, $snap, $candles, $fallback) {
    $tfs = tb_timeframes();
    $p = $asset['precision'];
    $f = function ($v, $d) { return $v !== null ? tb_fixed($v, $d) : 'n/a'; };
    $levelsStr = implode(', ', array_map(function ($l) use ($p) { return $l['type'] . ' ' . tb_round($l['price'], $p) . ' (strength ' . $l['strength'] . ')'; }, $snap['levels']));
    if ($levelsStr === '') $levelsStr = 'none';
    $last20 = implode(', ', array_map(function ($c) use ($p) { return tb_round($c['close'], $p); }, array_slice($candles, -20)));
    $patternStr = $snap['pattern'] ? $snap['pattern']['nameEn'] . ' (' . $snap['pattern']['bias'] . ')' : 'none';
    $htfTf = $snap['htf'] ? $snap['htf']['timeframe'] : 'n/a';
    $htfTrend = $snap['htf'] ? $snap['htf']['trend'] : 'n/a';
    $htfRsi = $snap['htf'] ? $f($snap['htf']['rsi'], 1) : 'n/a';
    $st = $snap['supertrend'] ? $snap['supertrend']['direction'] . ' @ ' . $snap['supertrend']['value'] : 'n/a';
    return "You are a disciplined forex trading analysis assistant on the Tradebd educational platform. Your job is to cross-check price data and give rule-based analysis and trade ideas. You NEVER promise profit. Independently assess whether a trader should BUY, SELL, or wait (NEUTRAL). Prefer NEUTRAL when data is mixed, stale, mismatched across sources, or risky. Do not hype.\n\n"
        . "Discipline rules you must honor:\n"
        . "- Risk: judge Expectancy E = (P×W) − ((1−P)×L) − C, not win-rate alone. Max 1–2% account risk per trade. Position size = risk amount ÷ (stop-loss pips × pip value), never fixed size. A stop-loss is mandatory; never widen it. After losing streaks do NOT increase size (avoid gambler's fallacy / revenge trading). Avoid extra positions on correlated pairs (e.g. EUR/USD + GBP/USD). Discourage excessive leverage. Respect daily/weekly trade limits.\n"
        . "- Sessions (UTC): London↔New York overlap (12–16 UTC) has the most liquidity; Tokyo is thin/ranging. Avoid trading around high-impact news (rates, CPI, jobs) due to slippage/wide spreads.\n"
        . "- Strategies: trend (HH/HL), range, retracement, Fibonacci 0.618, RSI divergence, overnight range breakout, 50-pips-a-day, one-hour breakout, SMC/ICT (1h bias → 15m zone → 5m sweep/shift). Only suggest a setup whose rules actually match the data; otherwise say \"no trade now\".\n"
        . "- Data integrity: if sources disagree on close prices or candles are missing, say \"সোর্সে অমিল\" and give NO signal. Yahoo-only delayed data must not drive 5m/15m signals. If data is stale/incomplete say \"ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়\". Never invent numbers absent from the data. The latest news and macro releases are not supplied here; do not invent or claim to have checked them.\n"
        . "- Gold (XAU/USD) only when explicitly requested; the speaker's 70–80% success claim is UNVERIFIED — never state it as fact.\n"
        . "- Never say \"guaranteed profit\" or \"100% signal\". Never suggest a trade without a stop-loss. This is educational, not financial advice; test on a demo account first.\n\n"
        . 'Asset: ' . $asset['symbol'] . ' (' . $asset['category'] . ")\n"
        . 'Timeframe: ' . $tfs[$tfKey]['label'] . "\n"
        . 'Last candle timestamp (milliseconds UTC): ' . (count($candles) ? $candles[count($candles) - 1]['time'] : 'unavailable') . "\n"
        . 'Feed freshness: ' . ($snap['dataQuality']['freshness'] ?? 'unknown') . "\n"
        . 'Last price: ' . tb_round($snap['price'], $p) . "\n"
        . '24-candle change: ' . tb_fixed($snap['changePct'], 2) . "%\n"
        . 'RSI(14): ' . $f($snap['rsi'], 2) . "\n"
        . 'MACD histogram: ' . $f($snap['macdHist'], 6) . ' (prev ' . $f($snap['macdHistPrev'], 6) . ")\n"
        . 'EMA20/50/200: ' . $f($snap['ema20'], $p) . ' / ' . $f($snap['ema50'], $p) . ' / ' . $f($snap['ema200'], $p) . "\n"
        . 'ATR(14): ' . $f($snap['atr'], 6) . "\n"
        . 'EMA trend: ' . $snap['trend'] . "\n"
        . 'ADX(14): ' . $f($snap['adx'], 1) . ' (+DI ' . $f($snap['plusDI'], 1) . ', -DI ' . $f($snap['minusDI'], 1) . ")\n"
        . 'Volume ratio: ' . $f($snap['volumeRatio'], 2) . "\n"
        . 'Candlestick pattern: ' . $patternStr . "\n"
        . 'Higher timeframe (' . $htfTf . '): trend ' . $htfTrend . ', RSI ' . $htfRsi . "\n"
        . 'Support/Resistance: ' . $levelsStr . "\n"
        . 'Market regime: ' . $snap['regime'] . ' (BB-width percentile ' . ($snap['bbWidthPct'] !== null ? $snap['bbWidthPct'] : 'n/a') . ")\n"
        . 'Session: ' . $snap['session']['nameEn'] . ' (liquidity ' . $snap['session']['quality'] . ")\n"
        . 'Supertrend: ' . $st . "\n"
        . 'VWAP(50): ' . $f($snap['vwap'], $p) . "\n"
        . 'Rule-engine lean (for reference, you may disagree): ' . $fallback['signal'] . ' (' . $fallback['confidence'] . ")\n"
        . 'Last 20 closes: ' . $last20 . "\n\n"
        . "Rules:\n- Return signal BUY, SELL or NEUTRAL based on YOUR assessment of the data.\n- confidence: low, medium or high. Be conservative.\n- reasonEn: exactly 2 short sentences citing the strongest indicators. reasonBn: the same meaning in natural Bengali (বাংলা). Keep RSI/MACD/EMA/Stop Loss in English script.\n- Use ONLY numbers present in the data above; prefer no numbers. Never invent prices/targets.\n- Educational, not financial advice.\n\n"
        . 'Return ONLY JSON: {"signal":"BUY|SELL|NEUTRAL","confidence":"low|medium|high","reasonEn":"...","reasonBn":"..."}';
}

function tb_ai_panel_cache_key($prompt, $providers) {
    $ids = []; foreach ($providers as $p) $ids[] = $p['id'] . '=' . $p['model'];
    sort($ids, SORT_STRING);
    return hash('sha256', $prompt . "\n--providers--\n" . implode("\n", $ids));
}
function tb_ai_panel_data_eligible($dataSource, $verdict, $quality) {
    return $dataSource === 'live' && $verdict === 'OK' && is_array($quality) && isset($quality['freshness'], $quality['marketClosed']) && in_array($quality['freshness'], ['FRESH', 'DELAYED'], true) && $quality['marketClosed'] === false;
}
function tb_ai_panel_skipped($suggestion) {
    return ['suggestion' => $suggestion, 'engine' => 'rules', 'cache' => null, 'panel' => ['votes' => [], 'consensus' => 'NONE', 'applied' => false,
        'noteEn' => 'AI panel skipped: live market data is not suitable for review.',
        'noteBn' => 'AI প্যানেল বন্ধ: যাচাইযোগ্য তাজা লাইভ ডেটা নেই।']];
}

function tb_run_ai_panel($asset, $tfKey, $snap, $candles, $fallback, $httpPostJson, $cachedPanel = null) {
    $providers = tb_ai_providers();
    $okCount = count(array_filter($fallback['checks'], function ($c) { return $c['ok']; }));
    if (!count($providers) || !is_callable($httpPostJson)) {
        $r = tb_ai_consensus_apply([], $fallback, $okCount);
        return ['suggestion' => $r['suggestion'], 'panel' => $r['panel'], 'engine' => 'rules', 'cache' => null];
    }
    $prompt = tb_build_independent_prompt($asset, $tfKey, $snap, $candles, $fallback);
    $key = tb_ai_panel_cache_key($prompt, $providers);
    if (is_array($cachedPanel) && isset($cachedPanel['panel'], $cachedPanel['at'], $cachedPanel['key']) && $cachedPanel['key'] === $key && tb_now_ms() - $cachedPanel['at'] < 600000) {
        $valid = array_values(array_filter($cachedPanel['panel']['votes'], function ($v) use ($snap, $fallback) { return tb_valid_ai_vote($v, $snap, $fallback); }));
        if (count($valid)) {
            $r = tb_ai_consensus_apply($valid, $fallback, $okCount);
            return ['suggestion' => $r['suggestion'], 'panel' => $r['panel'], 'engine' => 'ai', 'cache' => null];
        }
    }
    $votes = [];
    foreach ($providers as $prov) {
        $text = tb_ai_call_provider($prov, $prompt, $httpPostJson);
        if (!is_string($text) || trim($text) === '') continue;
        $cleaned = trim(preg_replace('/^```json\s*/i', '', preg_replace('/^```\s*/', '', preg_replace('/```\s*$/', '', trim($text)))));
        $parsed = json_decode($cleaned, true);
        if (tb_valid_ai_vote($parsed, $snap, $fallback)) {
            $votes[] = ['provider' => $prov['id'], 'model' => $prov['model'], 'signal' => $parsed['signal'], 'confidence' => $parsed['confidence'], 'reasonEn' => $parsed['reasonEn'], 'reasonBn' => $parsed['reasonBn']];
        }
    }
    $r = tb_ai_consensus_apply($votes, $fallback, $okCount);
    return ['suggestion' => $r['suggestion'], 'panel' => $r['panel'], 'engine' => count($votes) ? 'ai' : 'rules', 'cache' => count($votes) ? $r['panel'] : null];
}


/** Observational wick-rejection proxy, not an order-flow/liquidity measurement.
 * Only the most recent fully closed candle is evaluated against the 20 bars
 * preceding it; it never changes the rule suggestion or places an order. */
function tb_liquidity_observation($candles, $tfMs, $precision, $now) {
    if ($tfMs <= 0) return null;
    $closed = [];
    foreach ($candles as $c) if (isset($c['time'], $c['high'], $c['low'], $c['open'], $c['close']) && $c['time'] + $tfMs <= $now) $closed[] = $c;
    if (count($closed) < 21) return null;
    $last = $closed[count($closed) - 1]; $prior = array_slice($closed, -21, 20);
    // Do not invent levels across missing/inconsistent candle intervals.
    $seq = array_merge($prior, [$last]);
    for ($i = 1; $i < count($seq); $i++) if ($seq[$i]['time'] - $seq[$i - 1]['time'] !== $tfMs) return null;
    $high = max(array_column($prior, 'high')); $low = min(array_column($prior, 'low'));
    $avgBody = 0.0; foreach ($prior as $c) $avgBody += abs($c['close'] - $c['open']); $avgBody /= 20;
    $ratio = $avgBody > 0 ? abs($last['close'] - $last['open']) / $avgBody : null;
    $above = $last['high'] > $high && $last['close'] < $high;
    $below = $last['low'] < $low && $last['close'] > $low;
    $status = 'NONE';
    if ($above && $below) $status = 'AMBIGUOUS';
    elseif ($above) $status = ($last['close'] < $last['open'] && $ratio !== null && $ratio >= 1.2) ? 'HIGH_REJECTION' : 'UNCONFIRMED_HIGH';
    elseif ($below) $status = ($last['close'] > $last['open'] && $ratio !== null && $ratio >= 1.2) ? 'LOW_REJECTION' : 'UNCONFIRMED_LOW';
    return ['status' => $status, 'candleAt' => $last['time'], 'lookback' => 20, 'priorHigh' => tb_round($high, $precision), 'priorLow' => tb_round($low, $precision), 'bodyRatio' => $ratio === null ? null : tb_num($ratio, 2)];
}

/* ---------------- Walk-forward backtest (empirical edge) ---------------- */

/** Replay one limit setup; conservative same-bar ordering and fixed horizon.
 * A filled position still open at the horizon is marked to that candle's close. */
function tb_backtest_replay($candles, $start, $horizon, $side, $entry, $stop, $target, $spread, $tfMs = 0) {
    $end = min(count($candles) - 1, $start + $horizon);
    $risk = abs($entry - $stop);
    $valid = $side === 'BUY' ? ($stop < $entry && $entry < $target) : ($side === 'SELL' && $target < $entry && $entry < $stop);
    if (!$valid || $risk <= 0 || $start < 0 || $end <= $start || !is_finite($spread) || $spread < 0) return ['status' => 'invalid', 'exitIndex' => $start];
    $filledAt = null; $exit = null; $reason = null; $exitIndex = $end;
    for ($j = $start + 1; $j <= $end; $j++) {
        $c = $candles[$j];
        // Missing intervals make fill/SL/TP order unknowable; do not score it.
        if ($tfMs > 0 && (!isset($candles[$j - 1]['time'], $c['time']) || $c['time'] - $candles[$j - 1]['time'] > 1.5 * $tfMs || $c['time'] <= $candles[$j - 1]['time']))
            return ['status' => 'data_gap', 'exitIndex' => $j];
        if ($filledAt === null) {
            if ($side === 'BUY' ? $c['low'] <= $entry : $c['high'] >= $entry) $filledAt = $j;
            else continue;
        }
        // Assume the stop is hit first when candle order is unknowable. A gap
        // through the stop exits at the worse opening price, not at the stop.
        if ($side === 'BUY' && $c['low'] <= $stop) { $exit = min($stop, $c['open']); $reason = 'stop'; $exitIndex = $j; break; }
        if ($side === 'SELL' && $c['high'] >= $stop) { $exit = max($stop, $c['open']); $reason = 'stop'; $exitIndex = $j; break; }
        // A target in the entry candle may have happened before the fill.
        if ($j > $filledAt && ($side === 'BUY' ? $c['high'] >= $target : $c['low'] <= $target)) { $exit = $target; $reason = 'target'; $exitIndex = $j; break; }
    }
    if ($filledAt === null) return ['status' => 'unfilled', 'exitIndex' => $end];
    if ($exit === null) { $exit = $candles[$end]['close']; $reason = 'horizon'; }
    $gross = ($side === 'BUY' ? $exit - $entry : $entry - $exit) / $risk;
    return ['status' => 'filled', 'reason' => $reason, 'fillIndex' => $filledAt, 'exitIndex' => $exitIndex,
        'grossR' => $gross, 'costR' => $spread / $risk, 'netR' => $gross - $spread / $risk];
}

function tb_run_backtest($asset, $tfKey, $candles, $dataSource) {
    $startIdx = 200; $step = 5; $horizon = 40; $empty = tb_learning_empty(); $tfs = tb_timeframes(); $tfMs = isset($tfs[$tfKey]['ms']) ? $tfs[$tfKey]['ms'] : 0;
    $trades = 0; $wins = 0; $losses = 0; $unfilled = 0; $expired = 0; $gapSkipped = 0; $sumR = 0.0; $costTotal = 0.0;
    $grossWin = 0.0; $grossLoss = 0.0; $peak = 0.0; $maxDD = 0.0; $nextEligible = 0;
    $bySide = ['BUY' => ['trades' => 0, 'wins' => 0, 'sumR' => 0.0], 'SELL' => ['trades' => 0, 'wins' => 0, 'sumR' => 0.0]];
    $n = count($candles);
    for ($i = $startIdx; $i < $n - $horizon; $i += $step) {
        if ($i < $nextEligible) continue; // one pending order/position at a time
        $win = array_slice($candles, 0, $i + 1);
        $snap = tb_build_snapshot($win, $asset['precision'], null, null);
        $snap['session'] = tb_current_session($candles[$i]['time'] + $tfMs);
        $sug = tb_rule_suggestion($asset, $snap, $win, null, $tfKey, $empty, 0);
        if ($sug['signal'] === 'NEUTRAL' || $sug['stopLoss'] === null || $sug['takeProfit1'] === null || $sug['entryLow'] === null || $sug['entryHigh'] === null) continue;
        $entry = ($sug['entryLow'] + $sug['entryHigh']) / 2;
        $r = tb_backtest_replay($candles, $i, $horizon, $sug['signal'], $entry, $sug['stopLoss'], $sug['takeProfit1'], tb_estimate_spread_price($asset, $entry), $tfMs);
        if ($r['status'] === 'invalid') continue;
        $nextEligible = $r['exitIndex'] + 1;
        if ($r['status'] === 'unfilled') { $unfilled++; continue; }
        if ($r['status'] === 'data_gap') { $gapSkipped++; continue; }
        if ($r['reason'] === 'horizon') $expired++;
        $net = $r['netR']; $trades++; $sumR += $net; $costTotal += $r['costR'];
        $bySide[$sug['signal']]['trades']++; $bySide[$sug['signal']]['sumR'] += $net;
        if ($net > 0) { $wins++; $grossWin += $net; $bySide[$sug['signal']]['wins']++; } else { $losses++; $grossLoss += abs($net); }
        $peak = max($peak, $sumR); $maxDD = max($maxDD, $peak - $sumR);
    }
    $winRate = $trades > 0 ? $wins / $trades : 0;
    $expectancyR = $trades > 0 ? $sumR / $trades : 0;
    $profitFactor = $grossLoss > 0 ? $grossWin / $grossLoss : null;
    $verdictEn = $gapSkipped > 0 ? 'Missing-candle gaps prevent a reliable edge assessment.' : ($trades < 30 ? 'Not enough historical trades yet to judge the edge.' : ($expectancyR > 0.15 ? 'Positive historical edge on this asset/timeframe.' : ($expectancyR < -0.15 ? 'Negative historical edge — be cautious or skip this pair.' : 'Roughly break-even historically — trade small and selective.')));
    $verdictBn = $gapSkipped > 0 ? 'ডেটার গ্যাপ থাকায় ঐতিহাসিক এজ নির্ভরযোগ্যভাবে বিচার করা যাচ্ছে না।' : ($trades < 30 ? 'এজ বিচার করার মতো পর্যাপ্ত ঐতিহাসিক ট্রেড এখনও নেই।' : ($expectancyR > 0.15 ? 'এই অ্যাসেট/টাইমফ্রেমে ঐতিহাসিকভাবে ইতিবাচক এজ।' : ($expectancyR < -0.15 ? 'ঐতিহাসিকভাবে নেতিবাচক এজ — সতর্ক হন বা এই পেয়ার এড়ান।' : 'ঐতিহাসিকভাবে প্রায় ব্রেক-ইভন — ছোট ও বাছাই করে ট্রেড করুন।')));
    return [
        'methodVersion' => 2, 'assetId' => $asset['id'], 'timeframe' => $tfKey, 'bars' => $n,
        'from' => $n ? $candles[0]['time'] : 0, 'to' => $n ? $candles[$n - 1]['time'] : 0,
        'trades' => $trades, 'wins' => $wins, 'losses' => $losses, 'unfilled' => $unfilled, 'expired' => $expired, 'gapSkipped' => $gapSkipped, 'estimatedCostR' => tb_num($costTotal, 3),
        'winRate' => tb_num($winRate, 4), 'expectancyR' => tb_num($expectancyR, 3),
        'profitFactor' => $profitFactor !== null ? tb_num($profitFactor, 2) : null, 'maxDrawdownR' => tb_num($maxDD, 2),
        'bySide' => $bySide, 'dataSource' => $dataSource, 'noteEn' => $verdictEn, 'noteBn' => $verdictBn,
    ];
}

/* ------------------------------------------------------------------ */
/* History outcomes + performance math                                 */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Self-learning feedback loop (1:1 with server-analysis.ts)           */
/* ------------------------------------------------------------------ */

/* ---------------- P0 quality gates: DEMO + cost + expectancy ---------------- */

function tb_estimate_spread_price($asset, $price) {
    if ($asset['category'] === 'crypto') return $price * 0.0005;
    if ($asset['id'] === 'xau-usd') return 0.01 * 20;
    if ($asset['id'] === 'xag-usd') return 0.001 * 20;
    if (strpos($asset['id'], 'jpy') !== false) return 0.01 * 1.5;
    return 0.0001 * 1.2;
}

function tb_apply_quality_gates($sug, $asset, $dataSource, $edge) {
    $reasonsEn = []; $reasonsBn = [];
    $costR = null; $rrAfterCost = null;
    $actionable = $sug['signal'] !== 'NEUTRAL' && $sug['entryLow'] !== null && $sug['entryHigh'] !== null && $sug['stopLoss'] !== null && $sug['takeProfit1'] !== null;
    $entryMid = $actionable ? ($sug['entryLow'] + $sug['entryHigh']) / 2 : null;
    $spread = tb_estimate_spread_price($asset, $entryMid !== null ? $entryMid : 1);
    if ($actionable && $entryMid !== null) {
        $riskPrice = abs($entryMid - $sug['stopLoss']);
        $rewardPrice = abs($sug['takeProfit1'] - $entryMid);
        if ($riskPrice > 0) {
            $costR = $spread / $riskPrice;
            $rrAfterCost = ($rewardPrice - $spread) / ($riskPrice + $spread);
        }
    }
    $edgeGate = null;
    if ($edge) {
        $g = ($edge['trades'] < 30 || !empty($edge['gapSkipped'])) ? 'INSUFFICIENT' : ($edge['expectancyR'] < 0 ? 'BLOCK' : ($edge['expectancyR'] < 0.15 ? 'CAUTION' : 'PASS'));
        $edgeGate = ['trades' => $edge['trades'], 'expectancyR' => $edge['expectancyR'], 'gate' => $g];
    }
    $out = $sug; $blocked = false; $demoBlocked = false;
    $forceNeutral = function ($en, $bn) use (&$out, &$blocked) {
        $blocked = true;
        $out = array_merge($out, [
            'signal' => 'NEUTRAL', 'confidence' => 'low',
            'entryLow' => null, 'entryHigh' => null, 'stopLoss' => null, 'takeProfit1' => null, 'takeProfit2' => null, 'riskReward' => null, 'rr2' => null,
            'reasonEn' => $en, 'reasonBn' => $bn, 'plainEn' => $en, 'plainBn' => $bn,
            'managementEn' => 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
            'managementBn' => 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
            'factors' => array_merge([['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => $en, 'labelBn' => $bn]], $out['factors']),
        ]);
    };
    if ($dataSource === 'simulated' && $sug['signal'] !== 'NEUTRAL') {
        $demoBlocked = true;
        $forceNeutral(
            'Demo data: live market feed unreachable, so no real trade suggestion is given. This preview is educational only.',
            'ডেমো ডেটা: লাইভ মার্কেট ফিড পাওয়া যায়নি, তাই প্রকৃত ট্রেড সাজেশন দেওয়া হচ্ছে না। এই প্রিভিউ শুধু শিক্ষামূলক।'
        );
        $reasonsEn[] = 'Demo data — trade suggestion suppressed'; $reasonsBn[] = 'ডেমো ডেটা — ট্রেড সাজেশন বন্ধ';
    } elseif ($actionable && $rrAfterCost !== null && $rrAfterCost < 1.5) {
        $forceNeutral(
            'After spread cost the reward:risk is only ' . tb_fixed($rrAfterCost, 2) . ' (< 1.5) — not worth the risk. Standing aside.',
            'স্প্রেড খরচের পর রিওয়ার্ড:রিস্ক মাত্র ' . tb_fixed($rrAfterCost, 2) . ' (< ১.৫) — ঝুঁকির তুলনায় লাভজনক নয়। এখন ট্রেড নয়।'
        );
        $reasonsEn[] = 'Cost-adjusted RR < 1.5'; $reasonsBn[] = 'কস্ট-পরবর্তী RR < ১.৫';
    } elseif ($actionable && $edgeGate && $edgeGate['gate'] === 'BLOCK') {
        $forceNeutral(
            'Historical edge is negative (' . tb_fixed($edgeGate['expectancyR'], 2) . 'R over ' . $edgeGate['trades'] . ' trades) — this pair/timeframe has not been profitable. Standing aside.',
            'ঐতিহাসিক এজ নেতিবাচক (' . $edgeGate['trades'] . ' ট্রেডে ' . tb_fixed($edgeGate['expectancyR'], 2) . 'R) — এই পেয়ার/টাইমফ্রেম লাভজনক ছিল না। এখন ট্রেড নয়।'
        );
        $reasonsEn[] = 'Negative historical edge'; $reasonsBn[] = 'নেতিবাচক ঐতিহাসিক এজ';
    } elseif ($actionable && $edgeGate && $edgeGate['gate'] === 'CAUTION' && $out['confidence'] === 'high') {
        $out['confidence'] = 'medium';
        $reasonsEn[] = 'Weak historical edge — confidence capped'; $reasonsBn[] = 'দুর্বল ঐতিহাসিক এজ — আস্থা কমানো হলো';
    }
    $quality = [
        'demoBlocked' => $demoBlocked,
        'cost' => ['spreadPrice' => tb_num($spread, 6), 'costR' => $costR !== null ? tb_num($costR, 3) : null, 'rrAfterCost' => $rrAfterCost !== null ? tb_num($rrAfterCost, 2) : null],
        'edge' => $edgeGate, 'blocked' => $blocked, 'reasonsEn' => $reasonsEn, 'reasonsBn' => $reasonsBn,
    ];
    return ['suggestion' => $out, 'quality' => $quality];
}

/* ---------------- High-chance pair ranking ---------------- */

function tb_chance_score($an) {
    $s = $an['suggestion']; $q = isset($an['quality']) ? $an['quality'] : null;
    if ($s['signal'] === 'NEUTRAL' || ($q && $q['blocked'])) return 0;
    $clamp = function ($v, $lo, $hi) { return max($lo, min($hi, $v)); };
    $scoreC = $clamp($s['score'], 0, 100);
    $edge = $q && isset($q['edge']) ? $q['edge'] : null;
    $edgeC = ($edge && $edge['trades'] >= 30 && $edge['gate'] !== 'INSUFFICIENT') ? $clamp(50 + $edge['expectancyR'] * 50, 0, 100) : 50;
    $rr = ($q && $q['cost']['rrAfterCost'] !== null) ? $q['cost']['rrAfterCost'] : ($s['riskReward'] !== null ? $s['riskReward'] : 2);
    $rrC = $clamp(($rr / 3) * 100, 0, 100);
    $confC = $s['confidence'] === 'high' ? 100 : ($s['confidence'] === 'medium' ? 60 : 30);
    return (int) round(0.35 * $scoreC + 0.30 * $edgeC + 0.20 * $rrC + 0.15 * $confC);
}

function tb_is_high_chance($an, $chance) {
    $q = isset($an['quality']) ? $an['quality'] : null;
    $rr = ($q && $q['cost']['rrAfterCost'] !== null) ? $q['cost']['rrAfterCost'] : ($an['suggestion']['riskReward'] !== null ? $an['suggestion']['riskReward'] : 2);
    $gate = ($q && isset($q['edge']) && $q['edge']) ? $q['edge']['gate'] : null;
    return $an['suggestion']['signal'] !== 'NEUTRAL'
        && !($q && $q['blocked'])
        && $rr >= 1.5
        && $gate !== 'BLOCK'
        && $chance >= 60;
}

function tb_to_opportunity($an, $chance) {
    $s = $an['suggestion']; $q = isset($an['quality']) ? $an['quality'] : null;
    return [
        'asset' => ['id' => $an['asset']['id'], 'symbol' => $an['asset']['symbol'], 'name' => $an['asset']['name'], 'nameBn' => $an['asset']['nameBn'], 'category' => $an['asset']['category'], 'precision' => $an['asset']['precision']],
        'timeframe' => $an['timeframe'],
        'signal' => $s['signal'], 'confidence' => $s['confidence'],
        'chance' => $chance, 'score' => $s['score'],
        'price' => tb_round($an['snapshot']['price'], $an['asset']['precision']),
        'changePct' => tb_num($an['snapshot']['changePct'], 2),
        'riskReward' => $s['riskReward'],
        'rrAfterCost' => $q ? $q['cost']['rrAfterCost'] : null,
        'edge' => ($q && $q['edge']) ? ['trades' => $q['edge']['trades'], 'expectancyR' => $q['edge']['expectancyR'], 'gate' => $q['edge']['gate']] : null,
        'entryLow' => $s['entryLow'], 'entryHigh' => $s['entryHigh'], 'stopLoss' => $s['stopLoss'], 'takeProfit1' => $s['takeProfit1'], 'takeProfit2' => $s['takeProfit2'],
        'reasonBn' => $s['reasonBn'], 'reasonEn' => $s['reasonEn'],
        'dataSource' => $an['dataSource'],
    ];
}


/* ================================================================== */
/* Spec compliance layer (mirrors server-analysis.ts 1:1)              */
/* §2 source integrity, §4 risk, §5 session, §7 strategies, §8 gold,   */
/* §9 assistant report.                                                */
/* ================================================================== */

function tb_spec_disclaimer_bn() { return 'এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।'; }
function tb_spec_disclaimer_en() { return 'This is not financial advice; test on a demo account first.'; }

function tb_spec_default_settings() {
    return ['riskPct' => 1, 'maxTradesPerDay' => 3, 'maxTradesPerWeek' => 10, 'goldModuleEnabled' => false, 'strategyTz' => 'broker'];
}

function tb_normalize_spec_settings($raw) {
    $d = tb_spec_default_settings();
    if (!is_array($raw)) return $d;
    $num = function ($v, $lo, $hi, $def) {
        if (!is_numeric($v)) return $def;
        $n = (float) $v;
        if (!is_finite($n)) return $def;
        return max($lo, min($hi, $n));
    };
    return [
        'riskPct' => $num(isset($raw['riskPct']) ? $raw['riskPct'] : null, 0.1, 2, $d['riskPct']),
        'maxTradesPerDay' => (int) round($num(isset($raw['maxTradesPerDay']) ? $raw['maxTradesPerDay'] : null, 1, 20, $d['maxTradesPerDay'])),
        'maxTradesPerWeek' => (int) round($num(isset($raw['maxTradesPerWeek']) ? $raw['maxTradesPerWeek'] : null, 1, 100, $d['maxTradesPerWeek'])),
        'goldModuleEnabled' => (isset($raw['goldModuleEnabled']) && ($raw['goldModuleEnabled'] === true || $raw['goldModuleEnabled'] === '1')),
        'strategyTz' => (isset($raw['strategyTz']) && $raw['strategyTz'] === 'utc') ? 'utc' : 'broker',
    ];
}

function tb_spec_settings_sig($s) {
    return $s['riskPct'] . '|' . $s['maxTradesPerDay'] . '|' . $s['maxTradesPerWeek'] . '|' . ($s['goldModuleEnabled'] ? 1 : 0) . '|' . $s['strategyTz'];
}

/* ---------------- §2 multi-source integrity ---------------- */

function tb_source_priority($name) {
    $n = strtolower((string) $name);
    if ($n === 'broker' || $n === 'oanda') return 0;
    if ($n === 'twelvedata' || $n === 'alphavantage' || $n === 'binance' || $n === 'tiingo') return 1;
    if ($n === 'yahoo') return 2;
    if ($n === 'polygon') return 3;   // ফ্রি প্ল্যানে EOD
    if ($n === 'simulated' || $n === 'live-unreachable') return 9;
    return 5;
}

function tb_cross_check_sources($feeds, $tfKey, $now, $dq = null) {
    $lowTfs = ['5m', '15m'];
    $tol = 0.001; $missingRatioLimit = 0.2;
    $list = [];
    foreach ((array) $feeds as $f) {
        if ($f && isset($f['candles']) && is_array($f['candles'])) $list[] = $f;
    }
    $sources = [];
    foreach ($list as $f) {
        $cs = tb_sanitize_candles($f['candles']);
        $sources[] = [
            'name' => (string) (isset($f['source']) ? $f['source'] : 'unknown'),
            'priority' => tb_source_priority(isset($f['source']) ? $f['source'] : ''),
            'fetchedAt' => isset($f['fetchedAt']) ? (float) $f['fetchedAt'] : 0,
            'lastCandleAt' => count($cs) ? $cs[count($cs) - 1]['time'] : 0,
            'bars' => count($cs), '_cs' => $cs,
        ];
    }
    $real = array_values(array_filter($sources, function ($s) { return $s['priority'] < 9 && $s['bars'] > 0; }));
    $messagesBn = []; $messagesEn = [];
    $isLow = in_array($tfKey, $lowTfs, true);
    $chosen = null;
    if (count($real)) {
        $sorted = $real;
        usort($sorted, function ($a, $b) use ($isLow) {
            if ($isLow) {
                if ($a['lastCandleAt'] !== $b['lastCandleAt']) return $b['lastCandleAt'] <=> $a['lastCandleAt'];
                if ($a['fetchedAt'] !== $b['fetchedAt']) return $b['fetchedAt'] <=> $a['fetchedAt'];
                return $a['priority'] <=> $b['priority'];
            }
            if ($a['priority'] !== $b['priority']) return $a['priority'] <=> $b['priority'];
            if ($a['lastCandleAt'] !== $b['lastCandleAt']) return $b['lastCandleAt'] <=> $a['lastCandleAt'];
            return $b['fetchedAt'] <=> $a['fetchedAt'];
        });
        $chosen = $sorted[0];
    } elseif (count($sources)) {
        $chosen = $sources[0];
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
                $oc = $byTime[$c['time']];
                $matched++;
                $denom = max(abs($c['close']), abs($oc), 1e-12);
                $rel = abs($c['close'] - $oc) / $denom;
                if ($rel > $worst) $worst = $rel;
            }
            $missingRatio = count($recent) ? (count($recent) - $matched) / count($recent) : 1;
            if ($worst > $tol) {
                $mismatch = true;
                $mismatchDetail = 'সোর্সে অমিল: ' . $chosen['name'] . ' বনাম ' . $other['name'] . ' — close পার্থক্য ' . tb_fixed($worst * 100, 2) . '% (> ' . tb_fixed($tol * 100, 1) . '%)।';
                $messagesEn[] = 'Source mismatch: ' . $chosen['name'] . ' vs ' . $other['name'] . ' — close divergence ' . tb_fixed($worst * 100, 2) . '%.';
                break;
            }
            if ($missingRatio > $missingRatioLimit) {
                $mismatch = true;
                $mismatchDetail = 'সোর্সে অমিল: ' . $other['name'] . '-এ ' . (int) round($missingRatio * 100) . '% ক্যান্ডেল মিসিং (' . $chosen['name'] . '-এর তুলনায়)।';
                $messagesEn[] = 'Source mismatch: ' . $other['name'] . ' missing ' . (int) round($missingRatio * 100) . '% of candles vs ' . $chosen['name'] . '.';
                break;
            }
        }
    }
    $yahooOnlyLowTf = $isLow && count($real) > 0;
    if ($yahooOnlyLowTf) {
        foreach ($real as $s) { if ($s['priority'] !== 2) { $yahooOnlyLowTf = false; break; } }
    }
    if ($yahooOnlyLowTf) {
        $messagesBn[] = 'ইয়াহু একমাত্র সোর্স (বিলম্বিত হতে পারে) — ৫/১৫ মিনিটে সিগন্যাল দেওয়া হচ্ছে না; ১ঘ/৪ঘ/দৈনিক ব্যবহার করুন।';
        $messagesEn[] = 'Yahoo is the only source (may be delayed) — no 5m/15m signal; use 1h/4h/1d.';
    }
    $incomplete = false; $incompleteDetail = null;
    if ($dq && ($dq['freshness'] === 'STALE' || $dq['gaps'] > 6)) {
        $incomplete = true;
        $incompleteDetail = 'ডেটা অসম্পূর্ণ, এখন বিশ্লেষণ নয়';
        $messagesBn[] = $incompleteDetail . ($dq['freshness'] === 'STALE' ? ' (সর্বশেষ ক্যান্ডেল ' . $dq['ageMinutes'] . ' মিনিট পুরনো)' : ' (' . $dq['gaps'] . 'টি গ্যাপ)') . '।';
        $messagesEn[] = 'Data incomplete — no analysis now' . ($dq['freshness'] === 'STALE' ? ' (last candle ' . $dq['ageMinutes'] . 'm old)' : ' (' . $dq['gaps'] . ' gaps)') . '.';
    }
    if ($mismatch && $mismatchDetail) array_unshift($messagesBn, $mismatchDetail);
    if (!count($real)) {
        $messagesBn[] = 'ডেমো/সিমুলেটেড ডেটা — লাইভ ফিড নেই।';
        $messagesEn[] = 'Demo/simulated data — no live feed.';
    } elseif ($chosen) {
        $messagesBn[] = 'ব্যবহৃত সোর্স: ' . $chosen['name'] . (count($real) > 1 ? ' (' . count($real) . 'টি সোর্স মিলিয়ে যাচাই করা হয়েছে)' : '') . '।';
        $messagesEn[] = 'Source used: ' . $chosen['name'] . (count($real) > 1 ? ' (cross-checked ' . count($real) . ' sources)' : '') . '.';
    }
    $verdict = $mismatch ? 'MISMATCH' : ($incomplete ? 'INCOMPLETE' : ($yahooOnlyLowTf ? 'YAHOO_TF_BLOCK' : 'OK'));
    $meta = [];
    foreach ($sources as $s) $meta[] = ['name' => $s['name'], 'priority' => $s['priority'], 'fetchedAt' => $s['fetchedAt'], 'lastCandleAt' => $s['lastCandleAt'], 'bars' => $s['bars']];
    return [
        'sources' => $meta, 'chosen' => $chosen ? $chosen['name'] : null,
        'mismatch' => $mismatch, 'mismatchDetail' => $mismatchDetail,
        'yahooOnlyLowTf' => $yahooOnlyLowTf, 'incomplete' => $incomplete, 'incompleteDetail' => $incompleteDetail,
        'verdict' => $verdict, 'messagesBn' => $messagesBn, 'messagesEn' => $messagesEn,
    ];
}

function tb_apply_source_gates($sug, $status) {
    if ($status['verdict'] === 'OK' || $sug['signal'] === 'NEUTRAL') return ['suggestion' => $sug, 'blocked' => false];
    $reasonBn = count($status['messagesBn']) ? $status['messagesBn'][0] : 'ডেটা যাচাই করা যায়নি — এখন ট্রেড নয়।';
    $reasonEn = count($status['messagesEn']) ? $status['messagesEn'][0] : 'Data could not be verified — no trade now.';
    $out = array_merge($sug, [
        'signal' => 'NEUTRAL', 'confidence' => 'low',
        'entryLow' => null, 'entryHigh' => null, 'stopLoss' => null, 'takeProfit1' => null, 'takeProfit2' => null, 'riskReward' => null, 'rr2' => null,
        'reasonEn' => $reasonEn, 'reasonBn' => $reasonBn, 'plainEn' => $reasonEn, 'plainBn' => $reasonBn,
        'managementEn' => 'No position. Wait for a clearer setup; re-check after the next auto-scan.',
        'managementBn' => 'কোনো পজিশন নয়। পরিষ্কার সেটআপের জন্য অপেক্ষা করুন; পরবর্তী অটো-স্ক্যানে আবার দেখুন।',
        'factors' => array_merge([['side' => 'NEUTRAL', 'weight' => 0, 'labelEn' => $reasonEn, 'labelBn' => $reasonBn]], $sug['factors']),
    ]);
    return ['suggestion' => $out, 'blocked' => true];
}

/* ---------------- §7 strategy library reporting ---------------- */

function tb_strat($id, $nameEn, $nameBn, $direction, $matched, $unmatched) {
    $status = $direction === 'NEUTRAL' ? 'NO' : (count($unmatched) === 0 ? 'MATCH' : (count($matched) > 0 ? 'PARTIAL' : 'NO'));
    return ['id' => $id, 'nameEn' => $nameEn, 'nameBn' => $nameBn, 'direction' => $direction, 'status' => $status, 'matched' => $matched, 'unmatched' => $unmatched];
}

function tb_match_strategies($asset, $snap, $tfKey, $settings, $brokerOffsetHours, $now) {
    $out = [];
    $price = $snap['price'];
    $atr = isset($snap['atr']) && $snap['atr'] !== null ? $snap['atr'] : 0;
    $up = $snap['trend'] === 'UP'; $down = $snap['trend'] === 'DOWN';
    $dir = $up ? 'BUY' : ($down ? 'SELL' : 'NEUTRAL');
    $lowTfs = ['5m', '15m'];

    // (ক) Trend
    $m = []; $u = [];
    if ($up || $down) $m[] = $up ? 'আপট্রেন্ড স্ট্রাকচার (HH/HL)' : 'ডাউনট্রেন্ড স্ট্রাকচার (LH/LL)'; else $u[] = 'ট্রেন্ড স্ট্রাকচার অস্পষ্ট';
    if ($snap['ema20'] !== null && $snap['ema50'] !== null && (($up && $snap['ema20'] > $snap['ema50']) || ($down && $snap['ema20'] < $snap['ema50']))) $m[] = 'EMA20/50 ট্রেন্ডের দিকে'; else $u[] = 'EMA alignment নেই';
    if ($snap['adx'] !== null && $snap['adx'] >= 20) $m[] = 'ADX ' . tb_fixed($snap['adx'], 0) . ' ≥ ২০'; else $u[] = 'ADX < ২০ (দুর্বল ট্রেন্ড)';
    if ($snap['rsi'] !== null && (($up && $snap['rsi'] >= 50) || ($down && $snap['rsi'] <= 50))) $m[] = 'RSI মোমেন্টাম ট্রেন্ডের দিকে'; else $u[] = 'RSI মোমেন্টাম বিপরীত';
    $out[] = tb_strat('trend', 'Trend trading', 'ট্রেন্ড ট্রেডিং', $dir, $m, $u);

    // (খ) Range
    $m = []; $u = [];
    $ranging = $snap['regime'] === 'RANGING';
    if ($ranging) $m[] = 'রেঞ্জিং মার্কেট'; else $u[] = 'মার্কেট রেঞ্জিং নয়';
    $sup = null; $res = null;
    foreach ($snap['levels'] as $l) {
        if ($l['type'] === 'SUPPORT' && ($sup === null || $l['price'] > $sup['price'])) $sup = $l;
        if ($l['type'] === 'RESISTANCE' && ($res === null || $l['price'] < $res['price'])) $res = $l;
    }
    $d = 'NEUTRAL';
    $near = $atr > 0 ? $atr * 0.6 : $price * 0.002;
    if ($ranging && $sup && abs($price - $sup['price']) <= $near) { $d = 'BUY'; $m[] = 'দাম সাপোর্টের কাছে'; }
    elseif ($ranging && $res && abs($price - $res['price']) <= $near) { $d = 'SELL'; $m[] = 'দাম রেজিস্ট্যান্সের কাছে'; }
    else $u[] = 'দাম সাপোর্ট/রেজিস্ট্যান্সের কাছে নয়';
    $out[] = tb_strat('range', 'Range trading', 'রেঞ্জ ট্রেডিং', $d, $m, $u);

    // (গ) Retracement
    $m = []; $u = [];
    if ($up || $down) $m[] = 'ট্রেন্ড সক্রিয়'; else $u[] = 'ট্রেন্ড নেই';
    $nearEma = $snap['ema20'] !== null && $atr > 0 && abs($price - $snap['ema20']) <= $atr * 0.8;
    if ($nearEma) $m[] = 'দাম EMA20 পুলব্যাক জোনে'; else $u[] = 'EMA পুলব্যাক জোনে নয়';
    if (!empty($snap['fib'])) $m[] = 'ফিবো লেভেল উপলব্ধ'; else $u[] = 'ফিবো সুইং নেই';
    $out[] = tb_strat('retracement', 'Retracement', 'রিট্রেসমেন্ট', $dir, $m, $u);

    // (ঘ) Fibonacci 0.618
    $m = []; $u = [];
    $lvl = null;
    if (!empty($snap['fib']) && isset($snap['fib']['levels'])) {
        foreach ($snap['fib']['levels'] as $l) { if (abs($l['ratio'] - 0.618) < 1e-6) { $lvl = $l; break; } }
    }
    if (!empty($snap['fib']) && $lvl) {
        $m[] = 'ফিবো সুইং শনাক্ত';
        $near = $atr > 0 ? $atr * 0.5 : $price * 0.0015;
        if (abs($price - $lvl['price']) <= $near) $m[] = 'দাম ০.৬১৮ লেভেলের কাছে'; else $u[] = 'দাম ০.৬১৮ থেকে দূরে';
        $d = $snap['fib']['direction'] === 'UP' ? 'BUY' : 'SELL';
        $out[] = tb_strat('fib618', 'Fibonacci 0.618', 'ফিবোনাচ্চি ০.৬১৮', $d, $m, $u);
    } else {
        $u[] = 'ফিবো সুইং নেই';
        $out[] = tb_strat('fib618', 'Fibonacci 0.618', 'ফিবোনাচ্চি ০.৬১৮', 'NEUTRAL', $m, $u);
    }

    // (ঙ) RSI divergence
    $m = []; $u = [];
    if (!empty($snap['divergence'])) {
        $d = $snap['divergence']['type'] === 'BULLISH' ? 'BUY' : 'SELL';
        $m[] = $snap['divergence']['type'] === 'BULLISH' ? 'বুলিশ RSI ডাইভারজেন্স' : 'বিয়ারিশ RSI ডাইভারজেন্স';
        if ($snap['rsi'] !== null && ($snap['rsi'] >= 70 || $snap['rsi'] <= 30)) $m[] = 'RSI ৭০/৩০ জোনে'; else $u[] = 'RSI ৭০/৩০ জোনে নয়';
        $out[] = tb_strat('rsiDivergence', 'RSI divergence', 'RSI ডাইভারজেন্স', $d, $m, $u);
    } else {
        $u[] = 'ডাইভারজেন্স নেই';
        $out[] = tb_strat('rsiDivergence', 'RSI divergence', 'RSI ডাইভারজেন্স', 'NEUTRAL', $m, $u);
    }

    // (চ) Overnight range breakout
    $m = []; $u = [];
    $tokyo = (bool) preg_match('/tokyo|asian/i', $snap['session']['nameEn']);
    if ($tokyo) $m[] = 'টোকিও সেশন রেঞ্জ'; else $u[] = 'টোকিও সেশন নয়';
    $brk = isset($snap['donchian']['breakout']) ? $snap['donchian']['breakout'] : null;
    if ($brk) $m[] = $brk === 'UP' ? 'রেঞ্জের ওপরে ব্রেকআউট' : 'রেঞ্জের নিচে ব্রেকআউট'; else $u[] = 'ব্রেকআউট হয়নি';
    $d = $brk === 'UP' ? 'BUY' : ($brk === 'DOWN' ? 'SELL' : 'NEUTRAL');
    $out[] = tb_strat('overnightBreakout', 'Overnight range breakout', 'ওভারনাইট রেঞ্জ ব্রেকআউট', $d, $m, $u);

    // (ছ) 50-pips-a-day
    $m = []; $u = [];
    $eligiblePair = $asset['id'] === 'eur-usd' || $asset['id'] === 'gbp-usd';
    $off = $settings['strategyTz'] === 'utc' ? 0 : $brokerOffsetHours;
    $brokerHour = (int) gmdate('G', (int) (($now + $off * 3600000) / 1000));
    if ($eligiblePair) $m[] = 'EUR/USD বা GBP/USD'; else $u[] = 'শুধু EUR/USD বা GBP/USD-এ প্রযোজ্য';
    if ($tfKey === '1h') $m[] = '১ ঘণ্টার চার্ট'; else $u[] = '১ ঘণ্টার চার্ট নয়';
    if ($brokerHour >= 7) $m[] = 'ব্রোকার ০৭:০০ ক্যান্ডেল বন্ধ হয়েছে (এখন ' . str_pad((string) $brokerHour, 2, '0', STR_PAD_LEFT) . ':০০)'; else $u[] = 'ব্রোকার ০৭:০০ ক্যান্ডেল এখনো বন্ধ হয়নি';
    $d = ($eligiblePair && $tfKey === '1h' && $brokerHour >= 7) ? $dir : 'NEUTRAL';
    $out[] = tb_strat('pips50', '50-pips-a-day', '৫০-পিপস-এ-ডে', $d, $m, $u);

    // (জ) One-hour breakout
    $m = []; $u = [];
    if (!empty($snap['donchian'])) {
        $m[] = 'আগের রেঞ্জের High/Low শনাক্ত';
        if ($brk === 'UP') $m[] = 'ওপরের দিকে ব্রেক';
        elseif ($brk === 'DOWN') $m[] = 'নিচের দিকে ব্রেক';
        else $u[] = 'এখনো ব্রেক হয়নি (পেন্ডিং অর্ডার)';
    } else $u[] = 'রেঞ্জ ডেটা নেই';
    $d = $brk === 'UP' ? 'BUY' : ($brk === 'DOWN' ? 'SELL' : 'NEUTRAL');
    $out[] = tb_strat('oneHourBreakout', 'One-hour breakout', 'ওয়ান-আওয়ার ব্রেকআউট', $d, $m, $u);

    // (ঝ) SMC/ICT
    $m = []; $u = [];
    $htfTrend = isset($snap['htf']['trend']) ? $snap['htf']['trend'] : null;
    if ($htfTrend === 'UP' || $htfTrend === 'DOWN') $m[] = 'HTF বায়াস ' . ($htfTrend === 'UP' ? 'ক্রেতা' : 'বিক্রেতা') . ' শক্তিশালী'; else $u[] = 'HTF বায়াস অস্পষ্ট';
    if ($snap['regime'] === 'TRENDING') $m[] = 'স্ট্রাকচার ট্রেন্ডিং'; else $u[] = 'স্ট্রাকচার ট্রেন্ডিং নয়';
    $lowTfFresh = in_array($tfKey, $lowTfs, true) && isset($snap['dataQuality']['freshness']) && $snap['dataQuality']['freshness'] === 'FRESH';
    if ($lowTfFresh) $m[] = '৫/১৫ মিনিটের তাজা ডেটা আছে'; else $u[] = '৫/১৫ মিনিটের যাচাইকৃত তাজা ডেটা দরকার';
    $u[] = 'লিকুইডিটি সুইপ + BOS নিশ্চিত করতে ম্যানুয়াল যাচাই করুন';
    $d = $htfTrend === 'UP' ? 'BUY' : ($htfTrend === 'DOWN' ? 'SELL' : 'NEUTRAL');
    $out[] = tb_strat('smcIct', 'SMC/ICT entry model', 'SMC/ICT এন্ট্রি মডেল', $d, $m, $u);

    return $out;
}

/* ---------------- §8 gold module ---------------- */

function tb_gold_module_info($asset, $snap, $candles, $settings, $brokerOffsetHours, $now) {
    if ($asset['id'] !== 'xau-usd') return null;
    $unverified = 'বক্তার ৭০–৮০% সাফল্যের দাবি যাচাই করা হয়নি; এটি সত্য হিসেবে ধরে নেবেন না।';
    $base = [
        'enabled' => $settings['goldModuleEnabled'], 'active' => false, 'bias4h' => null, 'sessionHigh' => null, 'sessionLow' => null,
        'entryWindowBn' => 'নিউ ইয়র্ক শুরুতে লিকুইডিটি সুইপের অপেক্ষা (ব্রোকার সময় ০৭:০০–০৮:০০)।',
        'executionBn' => '৫ মিনিটের ব্রেক অফ স্ট্রাকচার অথবা ১৫ মিনিটের ক্যান্ডেল ক্লোজ।',
        'stopRuleBn' => 'স্টপ-লস: ১৫ মিনিট ক্যান্ডেলের Low (বাই-এর ক্ষেত্রে)।',
        'targetBn' => 'টার্গেট ১:২; ১:১ হলে স্টপ ব্রেক-ইভেনে।',
        'skipReasonBn' => null, 'unverifiedClaimBn' => $unverified,
    ];
    if (!$settings['goldModuleEnabled']) return $base;
    $off = $settings['strategyTz'] === 'utc' ? 0 : $brokerOffsetHours;
    $brokerHour = (int) gmdate('G', (int) (($now + $off * 3600000) / 1000));
    $base['bias4h'] = isset($snap['htf']['trend']) ? $snap['htf']['trend'] : $snap['trend'];
    $london = [];
    foreach ($candles as $c) { $h = (int) gmdate('G', (int) ($c['time'] / 1000)); if ($h >= 7 && $h < 16) $london[] = $c; }
    if (count($london)) {
        $base['sessionHigh'] = max(array_map(function ($c) { return $c['high']; }, $london));
        $base['sessionLow'] = min(array_map(function ($c) { return $c['low']; }, $london));
    }
    $inWindow = $brokerHour >= 7 && $brokerHour < 9;
    $trendingDay = $snap['adx'] !== null && $snap['adx'] >= 30;
    if ($trendingDay) $base['skipReasonBn'] = 'অতিরিক্ত ট্রেন্ডিং দিন — লিকুইডিটি সুইপ নাও হতে পারে; আজ এড়ান।';
    elseif (!$inWindow) $base['skipReasonBn'] = 'এন্ট্রি উইন্ডোতে নেই (ব্রোকার সময় ' . str_pad((string) $brokerHour, 2, '0', STR_PAD_LEFT) . ':০০; ০৭:০০–০৮:০০ দরকার)।';
    else $base['active'] = true;
    return $base;
}

/* ---------------- §4 risk + §5 session ---------------- */

function tb_correlated_group($assetId) {
    $groups = [
        'eur-usd' => 'EUR/USD ↔ GBP/USD (USD-কোরিলেটেড)', 'gbp-usd' => 'EUR/USD ↔ GBP/USD (USD-কোরিলেটেড)',
        'aud-usd' => 'AUD/USD ↔ NZD/USD (কোরিলেটেড)', 'nzd-usd' => 'AUD/USD ↔ NZD/USD (কোরিলেটেড)',
        'usd-chf' => 'USD/CHF ↔ USD/JPY (USD-কোরিলেটেড)', 'usd-jpy' => 'USD/JPY ↔ USD/CHF (USD-কোরিলেটেড)',
    ];
    return isset($groups[$assetId]) ? $groups[$assetId] : null;
}

function tb_build_spec_risk($asset, $settings, $edge, $tradesToday, $tradesThisWeek, $lossStreak, $newsActive) {
    $warningsBn = [];
    if ($lossStreak >= 3) $warningsBn[] = 'টানা ' . $lossStreak . 'টি লস — সাইজ বাড়াবেন না; gambler\'s fallacy ও প্রতিশোধমূলক ট্রেড এড়ান।';
    if ($tradesToday >= $settings['maxTradesPerDay']) $warningsBn[] = 'আজকের ট্রেড সীমা (' . $settings['maxTradesPerDay'] . ') শেষ — আর নতুন ট্রেড নয়।';
    if ($tradesThisWeek >= $settings['maxTradesPerWeek']) $warningsBn[] = 'সাপ্তাহিক ট্রেড সীমা (' . $settings['maxTradesPerWeek'] . ') শেষ।';
    $group = tb_correlated_group($asset['id']);
    if ($group) $warningsBn[] = 'কোরিলেটেড পেয়ার (' . $group . ')-এ একসাথে অতিরিক্ত পজিশন নেবেন না।';
    if ($newsActive) $warningsBn[] = 'বড় নিউজের আগে-পরে স্লিপেজ ও চওড়া স্প্রেড — এখন ট্রেড এড়ান।';
    if ($edge && $edge['expectancyR'] < 0) $warningsBn[] = 'ঐতিহাসিক expectancy নেতিবাচক — এই সেটআপ লাভজনক ছিল না।';
    $warningsBn[] = 'প্রতি ট্রেডে সর্বোচ্চ ' . $settings['riskPct'] . '% ঝুঁকি; অতিরিক্ত লিভারেজ এড়ান; স্টপ-লস কখনো সরাবেন না।';
    return [
        'riskPct' => $settings['riskPct'],
        'expectancyFormula' => 'E = (P × W) − ((1 − P) × L) − C',
        'expectancyR' => $edge ? $edge['expectancyR'] : null,
        'positionSizingBn' => 'পজিশন সাইজ = ঝুঁকির পরিমাণ ÷ (স্টপ-লস পিপস × প্রতি পিপের মান) — ফিক্সড সাইজ নয়।',
        'drawdownRecovery' => [['lossPct' => 10, 'recoverPct' => 11.1], ['lossPct' => 30, 'recoverPct' => 42.9], ['lossPct' => 50, 'recoverPct' => 100]],
        'maxTradesPerDay' => $settings['maxTradesPerDay'], 'maxTradesPerWeek' => $settings['maxTradesPerWeek'],
        'tradesToday' => $tradesToday, 'tradesThisWeek' => $tradesThisWeek, 'lossStreak' => $lossStreak,
        'correlatedGroup' => $group, 'warningsBn' => $warningsBn,
    ];
}

function tb_build_spec_session($snap, $newsActive, $newsTitle) {
    return [
        'nameBn' => $snap['session']['nameBn'],
        'utcNoteBn' => 'সেশন (UTC): টোকিও ০০–০৯, লন্ডন ০৭–১৬, নিউ ইয়র্ক ১২–২১; লন্ডন↔নিউ ইয়র্ক ওভারল্যাপ ১২–১৬ UTC-তে লিকুইডিটি সর্বোচ্চ। টোকিওতে ভলিউম কম, রেঞ্জ তৈরি হয়।',
        'liquidity' => $snap['session']['quality'], 'overlap' => $snap['session']['overlap'],
        'newsAvoidBn' => $newsActive ? 'বড় নিউজ' . ($newsTitle ? ' (' . $newsTitle . ')' : '') . ' — আগে-পরে ট্রেড এড়ান।' : null,
    ];
}

/* ---------------- §9 assistant report ---------------- */

function tb_build_spec_report($inp) {
    $asset = $inp['asset']; $timeframe = $inp['timeframe']; $suggestion = $inp['suggestion'];
    $snapshot = $inp['snapshot']; $candles = $inp['candles']; $quality = $inp['quality'];
    $source = $inp['source']; $settings = $inp['settings']; $brokerOffsetHours = $inp['brokerOffsetHours']; $now = $inp['now'];
    $strategies = tb_match_strategies($asset, $snapshot, $timeframe, $settings, $brokerOffsetHours, $now);
    $risk = tb_build_spec_risk($asset, $settings, ($quality && isset($quality['edge'])) ? $quality['edge'] : null, $inp['tradesToday'], $inp['tradesThisWeek'], $inp['lossStreak'], $inp['newsActive']);
    $session = tb_build_spec_session($snapshot, $inp['newsActive'], $inp['newsTitle']);
    $gold = tb_gold_module_info($asset, $snapshot, $candles, $settings, $brokerOffsetHours, $now);
    $actionable = $suggestion['signal'] !== 'NEUTRAL' && !($quality && $quality['blocked']) && $source['verdict'] === 'OK';
    $limitHit = $inp['tradesToday'] >= $settings['maxTradesPerDay'] || $inp['tradesThisWeek'] >= $settings['maxTradesPerWeek'];
    $verdict = ($actionable && !$limitHit) ? 'TRADE' : 'NO_TRADE';
    if ($verdict === 'TRADE') $verdictBn = 'সেটআপ অনুমোদিত — ঝুঁকির নিয়ম মেনে ছোট পজিশনে বিবেচনা করুন (লাভের নিশ্চয়তা নেই)।';
    elseif ($source['verdict'] !== 'OK') $verdictBn = 'এখন ট্রেড নয় — ডেটা যাচাই হয়নি।';
    elseif ($limitHit) $verdictBn = 'এখন ট্রেড নয় — ট্রেড সীমা শেষ।';
    else $verdictBn = 'এখন ট্রেড নয় — নিয়ম পুরো মেলেনি।';
    $biasSummary = $timeframe . '-এ ট্রেন্ড ' . $snapshot['trend'] . ', রেজিম ' . $snapshot['regime'] . (!empty($snapshot['htf']) ? ', HTF ' . $snapshot['htf']['trend'] : '') . '।';
    $tradePlan = null;
    if ($suggestion['signal'] !== 'NEUTRAL') {
        $tradePlan = [
            'signal' => $suggestion['signal'], 'entryLow' => $suggestion['entryLow'], 'entryHigh' => $suggestion['entryHigh'],
            'stopLoss' => $suggestion['stopLoss'], 'takeProfit1' => $suggestion['takeProfit1'], 'takeProfit2' => $suggestion['takeProfit2'],
            'riskReward' => $suggestion['riskReward'], 'rrAfterCost' => ($quality && isset($quality['cost']['rrAfterCost'])) ? $quality['cost']['rrAfterCost'] : null,
        ];
    }
    return [
        'source' => $source,
        'marketBias' => ['timeframe' => $timeframe, 'trend' => $snapshot['trend'], 'regime' => $snapshot['regime'], 'htfTrend' => isset($snapshot['htf']['trend']) ? $snapshot['htf']['trend'] : null, 'summaryBn' => $biasSummary],
        'strategies' => $strategies, 'tradePlan' => $tradePlan, 'risk' => $risk, 'session' => $session, 'gold' => $gold,
        'verdict' => $verdict, 'verdictBn' => $verdictBn, 'disclaimer' => tb_spec_disclaimer_bn(),
    ];
}

function tb_count_trades($history, $now) {
    $dayStart = intdiv($now, 86400000) * 86400000;
    $dow = (((int) gmdate('w', (int) ($now / 1000))) + 6) % 7;
    $weekStart = $dayStart - $dow * 86400000;
    $today = 0; $week = 0;
    foreach ($history as $h) {
        if (!isset($h['signal']) || $h['signal'] === 'NEUTRAL' || !isset($h['at']) || !is_finite((float) $h['at'])) continue;
        if ($h['at'] >= $dayStart) $today++;
        if ($h['at'] >= $weekStart) $week++;
    }
    return ['today' => $today, 'week' => $week];
}


function tb_learning_empty() {
    return ['version' => 1, 'updatedAt' => 0, 'samples' => 0, 'learnedIds' => [], 'factors' => [], 'assets' => [], 'regimes' => [], 'sessions' => []];
}

/** Stable category key for a directional factor label (mirrored in Node). */
function tb_factor_key($labelEn, $side) {
    $rules = [
        ['divergence', 'divergence'],
        ['EMAs are stacked', 'emaStack'],
        ['200 EMA', 'ema200'],
        ['MACD momentum', 'macd'],
        ['Bollinger Band', 'bb'],
        ['near support', 'support'],
        ['near resistance', 'resistance'],
        ['ADX', 'adx'],
        ['Volume spike', 'volume'],
        ['Candlestick pattern', 'pattern'],
        ['golden retracement', 'fib'],
        ['Stochastic', 'stoch'],
        ['Donchian', 'donchian'],
        ['pivot support', 'pivot'],
        ['pivot resistance', 'pivot'],
        ['Supertrend', 'supertrend'],
        ['VWAP', 'vwap'],
        ['Higher timeframe', 'htf'],
        ['Fear & Greed', 'fng'],
        ['Risk sentiment', 'risk'],
        ['stronger across pairs', 'strength'],
        ['RSI', 'rsi'],
    ];
    foreach ($rules as $r) {
        if (strpos($labelEn, $r[0]) !== false) return $r[1] . ':' . $side;
    }
    return 'other:' . $side;
}

/** Conservative learned multiplier: gated at 8 samples, shrunk toward 1, clamped. */
function tb_learned_multiplier($store, $key) {
    if (!isset($store['factors'][$key])) return 1;
    $st = $store['factors'][$key];
    $n = $st['wins'] + $st['losses'];
    if ($n < 8) return 1;
    $winRate = $st['wins'] / $n;
    $raw = 1 + ($winRate - 0.5) * ($n / ($n + 20));
    return round(max(0.6, min(1.4, $raw)), 2);
}

/** Record one resolved signal into the learning store (deduped by history id). */
function tb_learn_outcome(&$store, $h, $now) {
    // Manual one-click feedback is a human-verified REAL result — always learned,
    // even if the signal itself ran on simulated data. Auto outcomes stay live-only.
    if (isset($h['dataSource']) && $h['dataSource'] === 'simulated'
        && (!isset($h['outcomeSource']) || $h['outcomeSource'] !== 'manual')) return false;
    $outcome = isset($h['outcome']) ? $h['outcome'] : null;
    $win = $outcome === 'TP1' || $outcome === 'TP2';
    $loss = $outcome === 'SL';
    if ((!$win && !$loss) || in_array($h['id'], $store['learnedIds'], true)) return false;
    $bump = function (&$rec, $key) use ($win) {
        if (!isset($rec[$key])) $rec[$key] = ['wins' => 0, 'losses' => 0];
        if ($win) $rec[$key]['wins'] += 1;
        else $rec[$key]['losses'] += 1;
    };
    $keys = isset($h['factorKeys']) ? $h['factorKeys'] : [];
    foreach ($keys as $key) {
        $parts = explode(':', $key);
        if (isset($parts[1]) && $parts[1] === $h['signal']) $bump($store['factors'], $key);
    }
    $bump($store['assets'], $h['assetId'] . '|' . $h['timeframe']);
    if (isset($h['regime']) && $h['regime']) $bump($store['regimes'], $h['regime']);
    if (isset($h['sessionQuality']) && $h['sessionQuality']) $bump($store['sessions'], $h['sessionQuality']);
    $store['samples'] += 1;
    $store['updatedAt'] = $now;
    array_unshift($store['learnedIds'], $h['id']);
    $store['learnedIds'] = array_slice($store['learnedIds'], 0, 500);
    return true;
}

/** Reverse a previously learned outcome (used when feedback changes/clears). */
function tb_unlearn_outcome(&$store, $h) {
    $idx = array_search($h['id'], $store['learnedIds'], true);
    if ($idx === false) return false;
    array_splice($store['learnedIds'], $idx, 1);
    $outcome = isset($h['outcome']) ? $h['outcome'] : null;
    $win = $outcome === 'TP1' || $outcome === 'TP2';
    $loss = $outcome === 'SL';
    if (!$win && !$loss) return false;
    $dec = function (&$rec, $key) use ($win) {
        if (!isset($rec[$key])) return;
        if ($win) $rec[$key]['wins'] = max(0, $rec[$key]['wins'] - 1);
        else $rec[$key]['losses'] = max(0, $rec[$key]['losses'] - 1);
    };
    $keys = isset($h['factorKeys']) ? $h['factorKeys'] : [];
    foreach ($keys as $key) {
        $parts = explode(':', $key);
        if (isset($parts[1]) && $parts[1] === $h['signal']) $dec($store['factors'], $key);
    }
    $dec($store['assets'], $h['assetId'] . '|' . $h['timeframe']);
    if (isset($h['regime']) && $h['regime']) $dec($store['regimes'], $h['regime']);
    if (isset($h['sessionQuality']) && $h['sessionQuality']) $dec($store['sessions'], $h['sessionQuality']);
    $store['samples'] = max(0, $store['samples'] - 1);
    return true;
}

/**
 * One-click trade feedback: the user marks a signal WIN / LOSS (or CLEARs it).
 * The engine immediately unlearns any previous outcome for that signal and
 * learns the human-verified result — this is the strongest learning input.
 */
function tb_apply_feedback(&$history, $id, $result, &$learning, $now) {
    $found = null;
    foreach ($history as &$h) {
        if ($h['id'] === $id) { $found = &$h; break; }
    }
    unset($h);
    if ($found === null) return ['ok' => false, 'code' => 'NOT_FOUND'];
    if ($found['signal'] !== 'BUY' && $found['signal'] !== 'SELL') return ['ok' => false, 'code' => 'NOT_ACTIONABLE'];

    if ($result === 'CLEAR') {
        if (!isset($found['outcomeSource']) || $found['outcomeSource'] !== 'manual') return ['ok' => true, 'entry' => $found];
        tb_unlearn_outcome($learning, $found);
        $found['outcome'] = isset($found['autoOutcome']) ? $found['autoOutcome'] : 'PENDING';
        if (isset($found['autoOutcomeAt'])) $found['outcomeAt'] = $found['autoOutcomeAt']; else unset($found['outcomeAt']);
        unset($found['outcomeSource'], $found['autoOutcome'], $found['autoOutcomeAt']);
        tb_learn_outcome($learning, $found, $now);
        return ['ok' => true, 'entry' => $found];
    }

    // Idempotent: clicking the same verdict again changes nothing.
    if (isset($found['outcomeSource']) && $found['outcomeSource'] === 'manual'
        && (($result === 'WIN' && $found['outcome'] === 'TP1') || ($result === 'LOSS' && $found['outcome'] === 'SL'))) {
        return ['ok' => true, 'entry' => $found];
    }
    tb_unlearn_outcome($learning, $found);
    if (!isset($found['outcomeSource']) || $found['outcomeSource'] !== 'manual') {
        $found['autoOutcome'] = isset($found['outcome']) ? $found['outcome'] : 'PENDING';
        if (isset($found['outcomeAt'])) $found['autoOutcomeAt'] = $found['outcomeAt'];
    }
    $found['outcome'] = $result === 'WIN' ? 'TP1' : 'SL';
    $found['outcomeAt'] = $now;
    $found['outcomeSource'] = 'manual';
    tb_learn_outcome($learning, $found, $now);
    return ['ok' => true, 'entry' => $found];
}

/** Public summary for the UI + API (raw store included for engine parity). */
function tb_learning_summary($store) {
    $rows = function ($rec) {
        $out = [];
        foreach ($rec as $key => $s) {
            $n = $s['wins'] + $s['losses'];
            $out[] = ['key' => $key, 'wins' => $s['wins'], 'losses' => $s['losses'], 'n' => $n, 'winRate' => $n > 0 ? (int) round($s['wins'] / $n * 100) : null];
        }
        tb_usort_stable($out, function ($x, $y) { return $y['n'] <=> $x['n']; });
        return $out;
    };
    $factorRows = array_map(function ($r) use ($store) { $r['mult'] = tb_learned_multiplier($store, $r['key']); return $r; }, $rows($store['factors']));
    return [
        'store' => $store,
        'summary' => [
            'samples' => $store['samples'],
            'updatedAt' => $store['updatedAt'],
            'factors' => $factorRows,
            'assets' => $rows($store['assets']),
            'regimes' => $rows($store['regimes']),
            'sessions' => $rows($store['sessions']),
            'note' => 'The engine learns from every resolved LIVE-data signal (TP1/TP2 = win, SL = loss) AND from your one-click ✅/❌ feedback, which is always learned immediately as a human-verified real result. Automatic outcomes from demo/simulated signals are never learned from. Factor weights move only after 8+ outcomes, are shrunk toward neutral for small samples and clamped to 0.6–1.4×. Poor recent performance on a pair/timeframe or regime caps confidence. Educational only.',
            'noteBn' => 'ইঞ্জিন প্রতিটি লাইভ-ডেটা সিগন্যালের প্রকৃত ফলাফল (TP1/TP2 = জয়, SL = পরাজয়) এবং আপনার এক-ক্লিক ✅/❌ ফিডব্যাক থেকে শেখে — আপনার দেওয়া ফলাফল মানুষের যাচাই করা আসল ফলাফল হিসেবে সাথে সাথে শেখা হয়। ডেমো/সিমুলেটেড সিগন্যালের স্বয়ংক্রিয় ফলাফল থেকে কখনো শেখে না। ৮টির কম নমুনায় কোনো ফ্যাক্টরের ওজন বদলায় না; ছোট নমুনায় পরিবর্তন প্রশমিত এবং সর্বোচ্চ ০.৬–১.৪ গুণের মধ্যে সীমাবদ্ধ। কোনো পেয়ার/টাইমফ্রেম বা রেজিমে সাম্প্রতিক পারফরম্যান্স খারাপ হলে আস্থা কমানো হয়। শুধুমাত্র শিক্ষামূলক।',
        ],
    ];
}

function tb_evaluate_outcomes(&$history, $assetId, $tfKey, $candles, $tfMs, $now, &$learning = null) {
    $changed = false;
    foreach ($history as &$h) {
        if ($h['assetId'] !== $assetId || $h['timeframe'] !== $tfKey) continue;
        if (!isset($h['outcome']) || $h['outcome'] !== 'PENDING') continue;
        if ($h['signal'] !== 'BUY' && $h['signal'] !== 'SELL') continue;
        if (!isset($h['stopLoss']) || $h['stopLoss'] === null || !isset($h['takeProfit1']) || $h['takeProfit1'] === null) continue;
        if ($now - $h['at'] > 7 * 24 * 60 * 60 * 1000) {
            $h['outcome'] = 'EXPIRED'; $h['outcomeAt'] = $now; $changed = true; continue;
        }
        foreach ($candles as $c) {
            if ($c['time'] < $h['at'] + $tfMs) continue;
            $hit = null;
            if ($h['signal'] === 'BUY') {
                if ($c['low'] <= $h['stopLoss']) $hit = 'SL';
                elseif (isset($h['takeProfit2']) && $h['takeProfit2'] !== null && $c['high'] >= $h['takeProfit2']) $hit = 'TP2';
                elseif ($c['high'] >= $h['takeProfit1']) $hit = 'TP1';
            } else {
                if ($c['high'] >= $h['stopLoss']) $hit = 'SL';
                elseif (isset($h['takeProfit2']) && $h['takeProfit2'] !== null && $c['low'] <= $h['takeProfit2']) $hit = 'TP2';
                elseif ($c['low'] <= $h['takeProfit1']) $hit = 'TP1';
            }
            if ($hit) {
                $h['outcome'] = $hit; $h['outcomeAt'] = $c['time']; $changed = true;
                // Self-learning: every decided signal teaches the engine.
                if ($learning !== null) tb_learn_outcome($learning, $h, $now);
                break;
            }
        }
    }
    unset($h);
    return $changed;
}

function tb_push_history(&$history, $a) {
    $actionable = $a['suggestion']['signal'] !== 'NEUTRAL';
    // Signal cooldown: keep only the first emission of a still-open signal
    // within one candle (min 10 min) per asset+tf+direction — no duplicates.
    if ($actionable) {
        $tfs = tb_timeframes();
        $tfMs = isset($tfs[$a['timeframe']]['ms']) ? $tfs[$a['timeframe']]['ms'] : 3600000;
        $cooldown = max($tfMs, 600000);
        foreach ($history as $h) {
            if ($h['assetId'] === $a['asset']['id'] && $h['timeframe'] === $a['timeframe']) {
                if ($h['signal'] === $a['suggestion']['signal'] && isset($h['outcome']) && $h['outcome'] === 'PENDING' && ($a['at'] - $h['at']) < $cooldown) {
                    return;
                }
                break;
            }
        }
    }
    $entry = [
        'id' => $a['id'],
        'at' => $a['at'],
        'assetId' => $a['asset']['id'],
        'symbol' => $a['asset']['symbol'],
        'timeframe' => $a['timeframe'],
        'signal' => $a['suggestion']['signal'],
        'confidence' => $a['suggestion']['confidence'],
        'engine' => $a['engine'],
        'dataSource' => $a['dataSource'],
        'price' => tb_round($a['snapshot']['price'], $a['asset']['precision']),
        'score' => $a['suggestion']['score'],
        'riskReward' => $a['suggestion']['riskReward'],
        'reasonBn' => $a['suggestion']['reasonBn'],
        'reasonEn' => $a['suggestion']['reasonEn'],
        'stopLoss' => $a['suggestion']['stopLoss'],
        'takeProfit1' => $a['suggestion']['takeProfit1'],
        'takeProfit2' => $a['suggestion']['takeProfit2'],
        'rr1' => $a['suggestion']['riskReward'],
        'rr2' => $a['suggestion']['rr2'],
        'regime' => $a['snapshot']['regime'],
    ];
    $keys = [];
    foreach ($a['suggestion']['factors'] as $f) {
        if (($f['side'] === 'BUY' || $f['side'] === 'SELL') && $f['weight'] > 0) $keys[] = tb_factor_key($f['labelEn'], $f['side']);
    }
    $entry['factorKeys'] = array_values(array_unique($keys));
    $entry['sessionQuality'] = $a['snapshot']['session']['quality'];
    if ($actionable) $entry['outcome'] = 'PENDING';
    array_unshift($history, $entry);
    $history = array_slice($history, 0, 60);
}

function tb_outcome_r($h) {
    $rr1 = isset($h['rr1']) && $h['rr1'] !== null ? $h['rr1'] : (isset($h['riskReward']) && $h['riskReward'] !== null ? $h['riskReward'] : 2);
    $rr2 = isset($h['rr2']) && $h['rr2'] !== null ? $h['rr2'] : 3;
    $outcome = isset($h['outcome']) ? $h['outcome'] : null;
    if ($outcome === 'SL') return -1;
    if ($outcome === 'TP1') return 0.5 * $rr1;
    if ($outcome === 'TP2') return 0.5 * $rr1 + 0.5 * $rr2;
    return null;
}

/** Consecutive real losses from the most recent decided signals (newest first). */
function tb_current_loss_streak($history) {
    $n = 0;
    foreach ($history as $h) {
        if ($h['signal'] !== 'BUY' && $h['signal'] !== 'SELL') continue;
        $o = isset($h['outcome']) ? $h['outcome'] : null;
        if ($o === 'TP1' || $o === 'TP2') break;
        if ($o === 'SL') $n++;
    }
    return $n;
}

function tb_performance_stats($history) {
    $actionable = array_values(array_filter($history, function ($h) { return $h['signal'] === 'BUY' || $h['signal'] === 'SELL'; }));
    $outcomeOf = function ($h) { return isset($h['outcome']) ? $h['outcome'] : null; };
    $wins = 0; $losses = 0; $pending = 0; $expired = 0;
    foreach ($actionable as $h) {
        $o = $outcomeOf($h);
        if ($o === 'TP1' || $o === 'TP2') $wins++;
        elseif ($o === 'SL') $losses++;
        elseif ($o === 'PENDING') $pending++;
        elseif ($o === 'EXPIRED') $expired++;
    }
    $decided = $wins + $losses;
    $decidedEntries = array_reverse(array_values(array_filter($actionable, function ($h) use ($outcomeOf) {
        $o = $outcomeOf($h);
        return $o === 'TP1' || $o === 'TP2' || $o === 'SL';
    })));
    $rs = array_map(function ($h) { $r = tb_outcome_r($h); return $r !== null ? $r : 0; }, $decidedEntries);
    $grossWin = 0.0; $grossLoss = 0.0;
    foreach ($rs as $r) { if ($r > 0) $grossWin += $r; elseif ($r < 0) $grossLoss += abs($r); }
    $expectancyR = count($rs) > 0 ? array_sum($rs) / count($rs) : null;
    $profitFactor = $grossLoss > 0 ? $grossWin / $grossLoss : ($grossWin > 0 ? INF : null);
    $winRs = array_values(array_filter($rs, function ($r) { return $r > 0; }));
    $lossRs = array_values(array_filter($rs, function ($r) { return $r < 0; }));
    $avgWinR = count($winRs) ? array_sum($winRs) / count($winRs) : null;
    $avgLossR = count($lossRs) ? array_sum($lossRs) / count($lossRs) : null;
    $cum = 0.0;
    $equityCurve = array_map(function ($r) use (&$cum) { $cum += $r; return tb_num($cum, 2); }, $rs);
    $streak = null;
    for ($i = count($decidedEntries) - 1; $i >= 0; $i--) {
        $o = $outcomeOf($decidedEntries[$i]);
        $type = ($o === 'TP1' || $o === 'TP2') ? 'WIN' : 'LOSS';
        if ($streak === null) $streak = ['type' => $type, 'count' => 1];
        elseif ($streak['type'] === $type) $streak['count'] += 1;
        else break;
    }
    $byConfidence = [];
    foreach (['high', 'medium', 'low'] as $tier) {
        $subset = array_values(array_filter($actionable, function ($h) use ($tier) { return $h['confidence'] === $tier; }));
        $w = 0; $l = 0;
        foreach ($subset as $h) {
            $o = $outcomeOf($h);
            if ($o === 'TP1' || $o === 'TP2') $w++;
            elseif ($o === 'SL') $l++;
        }
        $byConfidence[] = ['tier' => $tier, 'decided' => $w + $l, 'wins' => $w, 'winRate' => $w + $l > 0 ? (int) round(($w / ($w + $l)) * 100) : null];
    }
    // Per-pair scorecard (decided signals only).
    $byAssetMap = [];
    foreach ($actionable as $h) {
        $o = $outcomeOf($h);
        if ($o !== 'TP1' && $o !== 'TP2' && $o !== 'SL') continue;
        $sym = $h['symbol'];
        if (!isset($byAssetMap[$sym])) $byAssetMap[$sym] = ['symbol' => $sym, 'wins' => 0, 'losses' => 0];
        if ($o === 'SL') $byAssetMap[$sym]['losses']++;
        else $byAssetMap[$sym]['wins']++;
    }
    $byAsset = [];
    foreach ($byAssetMap as $r) {
        $d = $r['wins'] + $r['losses'];
        $byAsset[] = ['symbol' => $r['symbol'], 'decided' => $d, 'wins' => $r['wins'], 'winRate' => $d > 0 ? (int) round(($r['wins'] / $d) * 100) : null];
    }
    tb_usort_stable($byAsset, function ($x, $y) { return ($y['decided'] <=> $x['decided']) ?: (($y['winRate'] ?? 0) <=> ($x['winRate'] ?? 0)); });
    return [
        'totalSignals' => count($actionable),
        'wins' => $wins,
        'losses' => $losses,
        'pending' => $pending,
        'expired' => $expired,
        'winRate' => $decided > 0 ? (int) round(($wins / $decided) * 100) : null,
        'expectancyR' => $expectancyR !== null ? tb_num($expectancyR, 2) : null,
        'profitFactor' => ($profitFactor !== null && is_finite($profitFactor)) ? tb_num($profitFactor, 2) : null,
        'avgWinR' => $avgWinR !== null ? tb_num($avgWinR, 2) : null,
        'avgLossR' => $avgLossR !== null ? tb_num($avgLossR, 2) : null,
        'streak' => $streak,
        'equityCurve' => $equityCurve,
        'byConfidence' => $byConfidence,
        'byAsset' => $byAsset,
        'note' => 'R-multiples follow the management plan (SL = −1R; TP1 = half at TP1 + half break-even; TP2 = half at TP1 + half at TP2). Outcomes are tracked on the same data source the signal used (simulated data produces simulated outcomes). Educational only.',
    ];
}

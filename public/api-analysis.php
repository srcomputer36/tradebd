<?php
/**
 * Tradebd — AI Market Analysis API for shared hosting (PHP, no Node needed).
 *
 * Drop-in replacement for the Node /api/analysis/* routes: the frontend is
 * unchanged. .htaccess rewrites /api/analysis/... to this file. The admin
 * password is shared with the blog panel (.tradebd-admin-hash.php), so one
 * password opens both. Security model mirrors the Node backend:
 *   - bcrypt password hash (never plain text), shared with api-blogs.php
 *   - server-side sessions: 32-byte bearer token + HttpOnly cookie,
 *     30-min inactivity timeout (slides on x-user-active: 1), 12 h absolute cap
 *   - 5 wrong passwords per IP => 15-minute lockout; 12 login requests/min
 *   - CSRF token required on mutating POSTs
 *   - all data routes gated; responses noindex + no-store
 */
define('TB_ANALYSIS_API', true);
header('Content-Type: application/json; charset=utf-8');
header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');

// JSON responder defined BEFORE the engine includes, so a missing or broken
// engine file returns a clear JSON error instead of an HTML fatal-error page
// (an HTML page is what makes the frontend say "could not reach the server").
function tb_json_out($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
if (PHP_VERSION_ID < 70400) {
    tb_json_out(['status' => 'error', 'code' => 'PHP_TOO_OLD', 'error' => 'PHP 7.4+ required (8.1+ recommended). Change it in cPanel -> Select PHP Version.'], 500);
}
foreach (['analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php', 'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php'] as $tb_req) {
    if (!is_file(__DIR__ . '/' . $tb_req)) {
        tb_json_out(['status' => 'error', 'code' => 'MISSING_FILE', 'error' => 'Required file missing: ' . $tb_req . '. Deploy ALL PHP files. cPanel Git: ensure .cpanel.yml copies this file, then Pull + Deploy HEAD. ZIP: extract all files.'], 500);
    }
}
require __DIR__ . '/analysis-engine.php';
require __DIR__ . '/forex-bot-engine.php'; // ফরেক্স বটের নলেজ ফাংশন
require __DIR__ . '/ai-providers-engine.php'; // ফ্রি AI প্রোভাইডার ফাংশন
require __DIR__ . '/forex-data-engine.php'; // ফরেক্স বট মার্কেট ডেটা (ধাপ ৫)
require __DIR__ . '/forex-suggest-engine.php'; // ফরেক্স বট সাজেশন (§৮)
require __DIR__ . '/forex-journal-engine.php'; // জার্নাল + পারফরম্যান্স (§৮)
require __DIR__ . '/forex-import-engine.php'; // বাল্ক ইম্পোর্ট (§৯)

// If a PHP fatal error happens anywhere below, return JSON (not an HTML error
// page) so the frontend can show the real cause instead of "could not reach".
@ini_set('display_errors', '0');
register_shutdown_function(function () {
    $e = error_get_last();
    if ($e && in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
        }
        echo json_encode([
            'status' => 'error',
            'code' => 'PHP_FATAL',
            'error' => 'PHP fatal: ' . $e['message'] . ' (' . basename($e['file']) . ':' . $e['line'] . '). Open api-analysis-health.php to diagnose.',
        ], JSON_UNESCAPED_UNICODE);
    }
});

/* ------------------------------------------------------------------ */
/* Config + storage paths                                              */
/* ------------------------------------------------------------------ */

$TB_AUTH_FILE     = __DIR__ . '/.tradebd-admin-hash.php';        // shared with the blog panel
$TB_SESSIONS_FILE = __DIR__ . '/.tradebd-analysis-sessions.php';
$TB_GUARD_FILE    = __DIR__ . '/.tradebd-analysis-guard.php';
$TB_CACHE_FILE    = __DIR__ . '/.tradebd-analysis-cache.php';
$TB_HISTORY_FILE  = __DIR__ . '/market-analysis-history.json';
$TB_LEARNING_FILE = __DIR__ . '/market-analysis-learning.json';
$TB_BOT_KNOWLEDGE_FILE = __DIR__ . '/forex-bot-knowledge.json'; // ফরেক্স বটের নলেজ

define('TB_IDLE_TIMEOUT_MS', 30 * 60000);
define('TB_ABSOLUTE_TIMEOUT_MS', 12 * 3600000);
define('TB_MAX_FAILED', 5);
define('TB_LOCKOUT_MS', 15 * 60000);
define('TB_MIN_PW', 8);
define('TB_MAX_PW', 200);
define('TB_COOKIE', 'tb_analysis_sess');
define('TB_DEFAULT_PW', 'Tradebd@2026');
define('TB_CANDLE_CACHE_TTL', 30000);
define('TB_TD_CREDIT_BUDGET', 7);
// Short analysis cache so prices track the live market closely; the AI
// explanation is cached separately per decision so this does not multiply
// Gemini calls (mirrors Node CACHE_TTL_MS / AI_REVIEW_TTL_MS).
define('TB_ANALYSIS_CACHE_TTL', 60000);
define('TB_AI_REVIEW_TTL', 600000);
define('TB_FORCE_MIN_AGE', 30000);
define('TB_MARKET_UA', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36');
define('TB_CHART_CANDLES', 180);

/* ------------------------------------------------------------------ */
/* Small helpers (tb_json_out is defined at the top, before includes)  */
/* ------------------------------------------------------------------ */

function tb_request_body() {
    $raw = file_get_contents('php://input');
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function tb_env($name) {
    if (isset($_SERVER[$name]) && is_string($_SERVER[$name]) && $_SERVER[$name] !== '') return $_SERVER[$name];
    $v = getenv($name);
    return ($v === false || $v === '') ? null : $v;
}

function tb_client_ip() {
    return isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : 'unknown';
}

function tb_is_https() {
    if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') return true;
    if (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strpos($_SERVER['HTTP_X_FORWARDED_PROTO'], 'https') !== false) return true;
    return isset($_SERVER['SERVER_PORT']) && (int) $_SERVER['SERVER_PORT'] === 443;
}

function tb_bearer_token() {
    $auth = '';
    if (isset($_SERVER['HTTP_AUTHORIZATION'])) $auth = $_SERVER['HTTP_AUTHORIZATION'];
    elseif (isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) $auth = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    elseif (function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) { if (strtolower($k) === 'authorization') { $auth = $v; break; } }
    }
    if (stripos($auth, 'Bearer ') === 0) return trim(substr($auth, 7));
    if (isset($_COOKIE[TB_COOKIE])) return $_COOKIE[TB_COOKIE];
    return null;
}

function tb_set_session_cookie($token, $maxAge) {
    $secure = tb_is_https();
    $attrs = TB_COOKIE . '=' . $token . '; Path=/; HttpOnly; SameSite=' . ($secure ? 'None' : 'Lax') . '; Max-Age=' . $maxAge;
    if ($secure) $attrs .= '; Secure';
    header('Set-Cookie: ' . $attrs, false);
}

/** tb_store_load/tb_store_save এখন analysis-engine.php-এ (সব ইঞ্জিনের জন্য শেয়ার্ড)। */

/* ------------------------------------------------------------------ */
/* Password (shared with the blog panel)                               */
/* ------------------------------------------------------------------ */

function tb_env_password() {
    $env = tb_env('ANALYSIS_ADMIN_PASSWORD');
    return (is_string($env) && strlen($env) >= TB_MIN_PW) ? $env : null;
}

function tb_blog_password_hash($authFile) {
    if (file_exists($authFile)) {
        $raw = @file_get_contents($authFile);
        if ($raw) {
            $lines = explode("\n", trim($raw));
            if (count($lines) >= 2 && trim($lines[1]) !== '') return trim($lines[1]);
        }
    }
    return password_hash(TB_DEFAULT_PW, PASSWORD_DEFAULT);
}

function tb_password_matches($password, $authFile) {
    if (!is_string($password) || $password === '') return false;
    $env = tb_env_password();
    if ($env !== null) return hash_equals($env, $password);
    return password_verify($password, tb_blog_password_hash($authFile));
}

function tb_save_password($authFile, $newPassword) {
    $hash = password_hash($newPassword, PASSWORD_DEFAULT);
    $content = "<?php http_response_code(403); exit('Forbidden'); ?>\n" . $hash . "\n";
    return @file_put_contents($authFile, $content, LOCK_EX) !== false;
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

function tb_sessions_load($file) {
    $sessions = tb_store_load($file, []);
    $now = tb_now_ms();
    $changed = false;
    foreach ($sessions as $token => $s) {
        $expires = min($s['lastActive'] + TB_IDLE_TIMEOUT_MS, $s['absoluteExpiresAt']);
        if ($now >= $expires) { unset($sessions[$token]); $changed = true; }
    }
    return [$sessions, $changed];
}

function tb_session_valid($s) {
    if (!is_array($s)) return false;
    $now = tb_now_ms();
    return $now < min($s['lastActive'] + TB_IDLE_TIMEOUT_MS, $s['absoluteExpiresAt']);
}

function tb_session_expires($s) {
    return min($s['lastActive'] + TB_IDLE_TIMEOUT_MS, $s['absoluteExpiresAt']);
}

function tb_resolve_session($sessionsFile) {
    $token = tb_bearer_token();
    if (!$token) return [null, null];
    list($sessions, $pruned) = tb_sessions_load($sessionsFile);
    if (!isset($sessions[$token]) || !tb_session_valid($sessions[$token])) {
        if (isset($sessions[$token])) { unset($sessions[$token]); tb_store_save($sessionsFile, $sessions); }
        elseif ($pruned) tb_store_save($sessionsFile, $sessions);
        return [null, null];
    }
    $s = $sessions[$token];
    if (isset($_SERVER['HTTP_X_USER_ACTIVE']) && $_SERVER['HTTP_X_USER_ACTIVE'] === '1') {
        $s['lastActive'] = tb_now_ms();
        $sessions[$token] = $s;
        tb_store_save($sessionsFile, $sessions);
    } elseif ($pruned) {
        tb_store_save($sessionsFile, $sessions);
    }
    return [$s, $sessions];
}

function tb_require_admin($sessionsFile) {
    list($s, $sessions) = tb_resolve_session($sessionsFile);
    if (!$s) {
        tb_json_out(['status' => 'error', 'code' => 'AUTH_REQUIRED', 'error' => 'Admin login required for the AI Market Analysis section.'], 401);
    }
    return [$s, $sessions];
}

function tb_require_csrf($s) {
    $provided = isset($_SERVER['HTTP_X_CSRF_TOKEN']) ? $_SERVER['HTTP_X_CSRF_TOKEN'] : '';
    if ($provided === '' || !hash_equals($s['csrf'], $provided)) {
        tb_json_out(['status' => 'error', 'code' => 'CSRF_INVALID', 'error' => 'Invalid CSRF token. Please refresh and log in again.'], 403);
    }
}

function tb_auth_payload($s) {
    return [
        'status' => 'success',
        'authenticated' => true,
        'token' => $s['token'],
        'csrfToken' => $s['csrf'],
        'expiresAt' => tb_session_expires($s),
        'idleTimeoutMs' => TB_IDLE_TIMEOUT_MS,
    ];
}

/* ------------------------------------------------------------------ */
/* Brute-force guard + rate limits (per IP, file-backed)               */
/* ------------------------------------------------------------------ */

function tb_guard_load($file) { return tb_store_load($file, ['attempts' => [], 'rates' => []]); }

function &tb_guard_attempts(&$guard, $ip) {
    $now = tb_now_ms();
    if (!isset($guard['attempts'][$ip])) {
        $guard['attempts'][$ip] = ['fails' => 0, 'lockedUntil' => 0, 'windowCount' => 0, 'windowResetAt' => $now + 60000];
    }
    $rec = &$guard['attempts'][$ip];
    if ($now > $rec['windowResetAt']) { $rec['windowCount'] = 0; $rec['windowResetAt'] = $now + 60000; }
    return $rec;
}

function tb_rate_limit(&$guard, $ip, $bucket, $maxPerMinute) {
    $now = tb_now_ms();
    $key = $bucket . '|' . $ip;
    if (!isset($guard['rates'][$key]) || $now > $guard['rates'][$key]['resetAt']) {
        $guard['rates'][$key] = ['count' => 1, 'resetAt' => $now + 60000];
        return true;
    }
    if ($guard['rates'][$key]['count'] >= $maxPerMinute) return false;
    $guard['rates'][$key]['count'] += 1;
    return true;
}

function tb_guard_prune(&$guard) {
    $now = tb_now_ms();
    foreach ($guard['attempts'] as $ip => $rec) {
        if ($now > $rec['lockedUntil'] && $now > $rec['windowResetAt'] && $rec['fails'] === 0) unset($guard['attempts'][$ip]);
    }
    foreach ($guard['rates'] as $key => $rec) {
        if ($now > $rec['resetAt']) unset($guard['rates'][$key]);
    }
}

/* ------------------------------------------------------------------ */
/* HTTP transport (curl when available; graceful fallback)             */
/* ------------------------------------------------------------------ */

function tb_http_get($url, $timeoutSec, $userAgent = null) {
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
        return ($body !== false && $code >= 200 && $code < 300) ? $body : null;
    }
    $http = ['timeout' => $timeoutSec, 'ignore_errors' => true];
    if ($userAgent !== null) $http['header'] = 'User-Agent: ' . $userAgent . "\r\n";
    $ctx = stream_context_create(['http' => $http]);
    $body = @file_get_contents($url, false, $ctx);
    if ($body === false) return null;
    if (isset($http_response_header[0]) && strpos($http_response_header[0], '200') === false) return null;
    return $body;
}

function tb_http_post_json($url, $headers, $bodyArray, $timeoutSec) {
    $payload = json_encode($bodyArray, JSON_UNESCAPED_UNICODE);
    if (function_exists('curl_init')) {
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $url);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_TIMEOUT, $timeoutSec);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, $timeoutSec);
        $body = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false || $code < 200 || $code >= 300) return null;
        $decoded = json_decode($body, true);
        return is_array($decoded) ? $decoded : null;
    }
    return null; // no curl => Gemini refinement unavailable, rule engine still works
}

/* ------------------------------------------------------------------ */
/* Candle cache + live fetch with circuit breaker                      */
/* ------------------------------------------------------------------ */

function &tb_cache($cacheFile) {
    static $loaded = null;
    if ($loaded === null) {
        $loaded = tb_store_load($cacheFile, ['candles' => [], 'analysis' => [], 'providerBlocked' => [], 'providerBudgets' => [], 'aiReviews' => [], 'tdWindowStart' => 0, 'tdCreditsUsed' => 0]);
        if (!isset($loaded['candles'])) $loaded['candles'] = [];
        if (!isset($loaded['analysis'])) $loaded['analysis'] = [];
        if (!isset($loaded['providerBlocked']) || !is_array($loaded['providerBlocked'])) $loaded['providerBlocked'] = [];
        if (!isset($loaded['aiReviews']) || !is_array($loaded['aiReviews'])) $loaded['aiReviews'] = [];
        if (!isset($loaded['tdWindowStart'])) $loaded['tdWindowStart'] = 0;
        if (!isset($loaded['tdCreditsUsed'])) $loaded['tdCreditsUsed'] = 0;
        if (!isset($loaded['providerBudgets']) || !is_array($loaded['providerBudgets'])) $loaded['providerBudgets'] = [];
    }
    return $loaded;
}

/* Per-provider circuit breakers (mirrors Node providerBlockedUntil). A failure
 * of ONE provider only backs off that provider for 60s — never the others. */
function tb_provider_blocked(&$cache, $name) {
    return tb_now_ms() < (isset($cache['providerBlocked'][$name]) ? $cache['providerBlocked'][$name] : 0);
}
function tb_block_provider(&$cache, $name) {
    $cache['providerBlocked'][$name] = tb_now_ms() + 60000;
}

function tb_cache_save($cacheFile) {
    $cache = &tb_cache($cacheFile);
    $now = tb_now_ms();
    foreach ($cache['candles'] as $k => $v) { if ($now - $v['at'] > TB_CANDLE_CACHE_TTL) unset($cache['candles'][$k]); }
    foreach ($cache['analysis'] as $k => $v) { if ($now - $v['at'] > TB_ANALYSIS_CACHE_TTL) unset($cache['analysis'][$k]); }
    foreach ($cache['aiReviews'] as $k => $v) { if ($now - $v['at'] > TB_AI_REVIEW_TTL) unset($cache['aiReviews'][$k]); }
    tb_store_save($cacheFile, $cache);
}

function tb_parse_binance($raw) {
    $arr = json_decode($raw, true);
    if (!is_array($arr)) return null;
    $candles = [];
    foreach ($arr as $k) {
        if (!is_array($k) || count($k) < 6) continue;
        $time = (float) $k[0]; $open = (float) $k[1]; $high = (float) $k[2];
        $low = (float) $k[3]; $close = (float) $k[4]; $volume = (float) $k[5];
        if (!is_finite($time) || !is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => is_finite($volume) ? $volume : 0];
    }
    return count($candles) >= 60 ? $candles : null;
}

function tb_parse_twelvedata($raw) {
    $json = json_decode($raw, true);
    if (!is_array($json) || !isset($json['values']) || !is_array($json['values'])) return null;
    $candles = [];
    foreach ($json['values'] as $v) {
        $time = strtotime($v['datetime'] . ' UTC');
        if ($time === false) continue;
        $open = (float) $v['open']; $high = (float) $v['high']; $low = (float) $v['low']; $close = (float) $v['close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => $time * 1000, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['volume']) ? (float) $v['volume'] : 0];
    }
    usort($candles, function ($a, $b) { return $a['time'] <=> $b['time']; });
    return count($candles) >= 60 ? $candles : null;
}

/* TwelveData free-tier credit budget (rolling 60s window, persisted in cache). */
function tb_td_remaining(&$cache) {
    $now = tb_now_ms();
    if ($now - $cache['tdWindowStart'] >= 60000) {
        $cache['tdWindowStart'] = $now;
        $cache['tdCreditsUsed'] = 0;
    }
    return max(0, TB_TD_CREDIT_BUDGET - $cache['tdCreditsUsed']);
}

function tb_td_consume(&$cache, $n) {
    tb_td_remaining($cache);
    $cache['tdCreditsUsed'] += $n;
}

/* Panel-first market-data key (mirrors Node marketDataKey). The admin panel
 * stores keys in .tradebd-ai-keys.php; read them here so a pasted key powers
 * LIVE candles with no .env edit. Falls back to the server env var. */
function tb_market_data_key($id, $envName) {
    $store = function_exists('tb_ai_key_store') ? tb_ai_key_store() : [];
    $panel = isset($store[$id]) ? trim((string) $store[$id]) : '';
    $raw = $panel !== '' ? $panel : tb_env($envName);
    $raw = is_string($raw) ? $raw : '';
    $parts = array_values(array_filter(array_map('trim', explode(',', $raw)), function ($x) { return $x !== ''; }));
    return isset($parts[0]) ? $parts[0] : '';
}

/* Rolling-window free-tier budgets for the extra providers (persisted in cache):
 * AlphaVantage ≈ 25/day → 20; Tiingo ≈ 50/hr → 45 + 1,000/day → 900; Polygon ≈ 5/min → 4. */
function tb_provider_budget_remaining(&$cache, $name) {
    $cfg = ['alphavantage' => [86400000, 20], 'tiingo' => [3600000, 45], 'tiingo_daily' => [86400000, 900], 'polygon' => [60000, 4]];
    if (!isset($cfg[$name])) return PHP_INT_MAX;
    $now = tb_now_ms();
    if (!isset($cache['providerBudgets'][$name]) || !is_array($cache['providerBudgets'][$name])) {
        $cache['providerBudgets'][$name] = ['start' => $now, 'used' => 0];
    }
    $st = &$cache['providerBudgets'][$name];
    if ($now - $st['start'] >= $cfg[$name][0]) { $st['start'] = $now; $st['used'] = 0; }
    return max(0, $cfg[$name][1] - $st['used']);
}
function tb_provider_budget_consume(&$cache, $name, $n) {
    tb_provider_budget_remaining($cache, $name);
    $cache['providerBudgets'][$name]['used'] += $n;
}

/* Timeframe maps for the extra free keyed providers. */
function tb_tiingo_freq() {
    return ['5m' => '5min', '15m' => '15min', '1h' => '1hour', '4h' => '4hour', '1d' => '1day', '1w' => '1week'];
}
function tb_polygon_tf() {
    // ফ্রি প্ল্যান শুধু EOD — কেবল 1d/1w; intraday-তে কল হয় না (কোটা সুরক্ষা + সততা)।
    return ['1d' => ['mult' => 1, 'span' => 'day'], '1w' => ['mult' => 1, 'span' => 'week']];
}
function tb_av_tf() {
    return ['5m' => ['fn' => 'FX_INTRADAY', 'interval' => '5min'], '15m' => ['fn' => 'FX_INTRADAY', 'interval' => '15min'], '1h' => ['fn' => 'FX_INTRADAY', 'interval' => '60min'], '4h' => ['fn' => 'FX_INTRADAY', 'interval' => '60min', 'aggregate' => true], '1d' => ['fn' => 'FX_DAILY', 'interval' => null], '1w' => ['fn' => 'FX_WEEKLY', 'interval' => null]];
}

/* AlphaVantage "Time Series FX (...)" → candles (optionally aggregated to 4h). */
function tb_parse_alphavantage($raw, $targetTfMs = null) {
    $json = json_decode($raw, true);
    if (!is_array($json)) return null;
    $key = null;
    foreach (array_keys($json) as $k) if (strpos($k, 'Time Series FX') === 0) { $key = $k; break; }
    if ($key === null || !is_array($json[$key])) return null;
    $candles = [];
    foreach ($json[$key] as $dt => $row) {
        $time = strtotime(str_replace(' ', 'T', (string) $dt) . 'Z');
        if ($time === false) continue;
        $open = (float) $row['1. open']; $high = (float) $row['2. high']; $low = (float) $row['3. low']; $close = (float) $row['4. close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => $time * 1000, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => 0];
    }
    usort($candles, function ($a, $b) { return $a['time'] <=> $b['time']; });
    if ($targetTfMs) $candles = tb_aggregate_to_timeframe($candles, $targetTfMs);
    $candles = array_slice($candles, -300);
    return count($candles) >= 60 ? $candles : null;
}

/* Tiingo fx prices: [{date, open, high, low, close}] ascending. */
function tb_parse_tiingo($raw) {
    $json = json_decode($raw, true);
    if (!is_array($json)) return null;
    $candles = [];
    foreach ($json as $v) {
        if (!is_array($v) || !isset($v['date'])) continue;
        $time = strtotime((string) $v['date']);
        if ($time === false) continue;
        $open = (float) $v['open']; $high = (float) $v['high']; $low = (float) $v['low']; $close = (float) $v['close'];
        if (!is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => $time * 1000, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['volume']) ? (float) $v['volume'] : 0];
    }
    usort($candles, function ($a, $b) { return $a['time'] <=> $b['time']; });
    $candles = array_slice($candles, -300);
    return count($candles) >= 60 ? $candles : null;
}

/* Polygon/Massive aggregates: {results:[{t,o,h,l,c,v}]} — t in milliseconds. */
function tb_parse_polygon($raw) {
    $json = json_decode($raw, true);
    if (!is_array($json) || !isset($json['results']) || !is_array($json['results'])) return null;
    $candles = [];
    foreach ($json['results'] as $v) {
        $time = (float) $v['t']; $open = (float) $v['o']; $high = (float) $v['h']; $low = (float) $v['l']; $close = (float) $v['c'];
        if (!is_finite($time) || !is_finite($open) || !is_finite($high) || !is_finite($low) || !is_finite($close) || $close <= 0) continue;
        $candles[] = ['time' => (int) $time, 'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => isset($v['v']) ? (float) $v['v'] : 0];
    }
    usort($candles, function ($a, $b) { return $a['time'] <=> $b['time']; });
    $candles = array_slice($candles, -300);
    return count($candles) >= 60 ? $candles : null;
}

/* AlphaVantage live forex candles (keyed; daily budget; backs off on failure). */
function tb_fetch_alphavantage($asset, $tfKey, $key, &$cache) {
    if ($key === '' || !isset($asset['twelveData']) || tb_provider_blocked($cache, 'alphavantage')) return null;
    $map = tb_av_tf();
    if (!isset($map[$tfKey]) || tb_provider_budget_remaining($cache, 'alphavantage') <= 0) return null;
    $m = $map[$tfKey];
    $parts = explode('/', $asset['twelveData']);
    if (count($parts) < 2) return null;
    tb_provider_budget_consume($cache, 'alphavantage', 1);
    $url = 'https://www.alphavantage.co/query?function=' . $m['fn'] . '&from_symbol=' . $parts[0] . '&to_symbol=' . $parts[1] . '&outputsize=full&apikey=' . rawurlencode($key);
    if (!empty($m['interval'])) $url .= '&interval=' . $m['interval'];
    $raw = tb_http_get($url, 12);
    if ($raw !== null) {
        $tfs = tb_timeframes();
        $parsed = tb_parse_alphavantage($raw, !empty($m['aggregate']) ? $tfs[$tfKey]['ms'] : null);
        if ($parsed) return $parsed;
    }
    tb_block_provider($cache, 'alphavantage');
    return null;
}

/* Tiingo live forex candles (keyed; hourly budget; backs off on failure). */
function tb_fetch_tiingo($asset, $tfKey, $key, &$cache) {
    if ($key === '' || tb_provider_blocked($cache, 'tiingo')) return null;
    $freqs = tb_tiingo_freq();
    if (!isset($freqs[$tfKey]) || tb_provider_budget_remaining($cache, 'tiingo') <= 0 || tb_provider_budget_remaining($cache, 'tiingo_daily') <= 0) return null;
    tb_provider_budget_consume($cache, 'tiingo', 1);
    tb_provider_budget_consume($cache, 'tiingo_daily', 1);
    $tfs = tb_timeframes();
    $start = gmdate('Y-m-d', (int) ((tb_now_ms() - 300 * $tfs[$tfKey]['ms'] * 2) / 1000));
    $ticker = strtolower(str_replace('/', '', isset($asset['twelveData']) ? $asset['twelveData'] : $asset['symbol']));
    $url = 'https://api.tiingo.com/tiingo/fx/' . $ticker . '/prices?startDate=' . $start . '&resampleFreq=' . $freqs[$tfKey] . '&token=' . rawurlencode($key);
    $raw = tb_http_get($url, 12);
    if ($raw !== null) { $parsed = tb_parse_tiingo($raw); if ($parsed) return $parsed; }
    tb_block_provider($cache, 'tiingo');
    return null;
}

/* Polygon/Massive live forex candles (keyed; per-minute budget; EOD on free). */
function tb_fetch_polygon($asset, $tfKey, $key, &$cache) {
    if ($key === '' || tb_provider_blocked($cache, 'polygon')) return null;
    $ptfs = tb_polygon_tf();
    if (!isset($ptfs[$tfKey]) || tb_provider_budget_remaining($cache, 'polygon') <= 0) return null;
    tb_provider_budget_consume($cache, 'polygon', 1);
    $tfs = tb_timeframes();
    $now = tb_now_ms();
    $from = (int) ($now - 300 * $tfs[$tfKey]['ms'] * 2);
    $ticker = 'C:' . strtoupper(str_replace('/', '', isset($asset['twelveData']) ? $asset['twelveData'] : $asset['symbol']));
    $pt = $ptfs[$tfKey];
    $url = 'https://api.polygon.io/v2/aggs/ticker/' . $ticker . '/range/' . $pt['mult'] . '/' . $pt['span'] . '/' . $from . '/' . $now . '?adjusted=true&sort=asc&limit=50000&apiKey=' . rawurlencode($key);
    $raw = tb_http_get($url, 12);
    if ($raw !== null) { $parsed = tb_parse_polygon($raw); if ($parsed) return $parsed; }
    tb_block_provider($cache, 'polygon');
    return null;
}

/* Keyless live candles from Yahoo Finance (forex/metals primary, crypto fallback). */
function tb_fetch_yahoo($asset, $tfKey, &$cache) {
    if (!isset($asset['yahoo']) || tb_provider_blocked($cache, 'yahoo')) return null;
    $map = tb_yahoo_tf();
    if (!isset($map[$tfKey])) return null;
    $m = $map[$tfKey];
    $tfs = tb_timeframes();
    $hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
    foreach ($hosts as $host) {
        $url = $host . '/v8/finance/chart/' . rawurlencode($asset['yahoo']) . '?interval=' . $m['interval'] . '&range=' . $m['range'] . '&includePrePost=false';
        $raw = tb_http_get($url, 6, TB_MARKET_UA);
        if ($raw !== null) {
            $parsed = tb_parse_yahoo($raw, !empty($m['aggregate']) ? $tfs[$tfKey]['ms'] : null);
            if ($parsed) return $parsed;
        }
    }
    tb_block_provider($cache, 'yahoo');
    return null;
}

/* Warm the candle cache from Yahoo for several assets (keyless). */
function tb_prewarm_yahoo($assets, $tfKey, $cacheFile) {
    $cache = &tb_cache($cacheFile);
    if (tb_provider_blocked($cache, 'yahoo')) return;
    $now = tb_now_ms();
    foreach ($assets as $a) {
        if (!isset($a['yahoo'])) continue;
        $key = $a['id'] . '|' . $tfKey;
        if (isset($cache['candles'][$key]) && $now - $cache['candles'][$key]['at'] < TB_CANDLE_CACHE_TTL) continue;
        $parsed = tb_fetch_yahoo($a, $tfKey, $cache);
        if ($parsed) {
            $cache['candles'][$key] = ['result' => ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'yahoo'], 'at' => tb_now_ms()];
        }
        if (tb_provider_blocked($cache, 'yahoo')) return; // stop early once Yahoo backs off
    }
}

/* Batch-fetch forex symbols in ONE Twelve Data request when a key exists,
 * otherwise (or on failure) warm the cache from keyless Yahoo Finance. */
function tb_prewarm_forex($assets, $tfKey, $cacheFile) {
    $cache = &tb_cache($cacheFile);
    $stillNeeded = function () use ($assets, $tfKey, &$cache) {
        $now = tb_now_ms(); $out = [];
        foreach ($assets as $a) {
            $key = $a['id'] . '|' . $tfKey;
            if (isset($cache['candles'][$key]) && $now - $cache['candles'][$key]['at'] < TB_CANDLE_CACHE_TTL) continue;
            $out[] = $a;
        }
        return $out;
    };
    $needed = $stillNeeded();
    if (count($needed) === 0) return;

    // Preferred: one Twelve Data batch request (panel key → env fallback).
    $twelveKey = tb_market_data_key('twelvedata', 'TWELVE_DATA_API_KEY');
    if ($twelveKey && !tb_provider_blocked($cache, 'twelvedata')) {
        $batch = [];
        foreach ($needed as $a) { if (isset($a['twelveData'])) $batch[] = $a; }
        $batch = array_slice($batch, 0, tb_td_remaining($cache));
        if (count($batch) > 0) {
            $tfs = tb_timeframes();
            $tf = $tfs[$tfKey];
            $symbols = implode(',', array_map(function ($a) { return $a['twelveData']; }, $batch));
            $raw = tb_http_get('https://api.twelvedata.com/time_series?symbol=' . rawurlencode($symbols) . '&interval=' . $tf['twelveData'] . '&outputsize=300&apikey=' . rawurlencode($twelveKey), 8);
            $json = $raw !== null ? json_decode($raw, true) : null;
            if (is_array($json)) {
                tb_td_consume($cache, count($batch));
                $any = false;
                foreach ($batch as $a) {
                    $sym = $a['twelveData'];
                    $node = count($batch) === 1 ? $json : (isset($json[$sym]) ? $json[$sym] : null);
                    $parsed = $node !== null ? tb_parse_twelvedata(json_encode($node)) : null;
                    if ($parsed) {
                        $cache['candles'][$a['id'] . '|' . $tfKey] = ['result' => ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'twelvedata'], 'at' => tb_now_ms()];
                        $any = true;
                    }
                }
                if (!$any) tb_block_provider($cache, 'twelvedata');
            } else {
                tb_block_provider($cache, 'twelvedata');
            }
        }
    }

    // Remaining pairs: the other keyed free providers (budget-guarded), same
    // order as the single-asset path — Tiingo (45/hr) then AlphaVantage (20/day).
    $needed = $stillNeeded();
    $tiingoKey = tb_market_data_key('tiingo', 'TIINGO_API_KEY');
    $avKey = tb_market_data_key('alphavantage', 'ALPHA_VANTAGE_API_KEY');
    if (count($needed) && ($tiingoKey || $avKey)) {
        foreach ($needed as $a) {
            if (!isset($a['twelveData'])) continue;
            $parsed = $tiingoKey ? tb_fetch_tiingo($a, $tfKey, $tiingoKey, $cache) : null;
            $note = 'tiingo';
            if (!$parsed && $avKey) { $parsed = tb_fetch_alphavantage($a, $tfKey, $avKey, $cache); $note = 'alphavantage'; }
            if ($parsed) $cache['candles'][$a['id'] . '|' . $tfKey] = ['result' => ['candles' => $parsed, 'dataSource' => 'live', 'note' => $note], 'at' => tb_now_ms()];
        }
    }

    // Keyless fallback: Yahoo covers every forex pair + metals without a key.
    $needed = $stillNeeded();
    if (count($needed)) tb_prewarm_yahoo($needed, $tfKey, $cacheFile);

    // Polygon/Massive last (free tier is end-of-day) for anything still missing.
    $needed = $stillNeeded();
    $polygonKey = tb_market_data_key('polygon', 'POLYGON_API_KEY');
    if (count($needed) && $polygonKey) {
        foreach ($needed as $a) {
            if (!isset($a['twelveData'])) continue;
            $parsed = tb_fetch_polygon($a, $tfKey, $polygonKey, $cache);
            if ($parsed) $cache['candles'][$a['id'] . '|' . $tfKey] = ['result' => ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'polygon'], 'at' => tb_now_ms()];
        }
    }
}

function tb_fetch_candles($asset, $tfKey, $cacheFile) {
    $cache = &tb_cache($cacheFile);
    $key = $asset['id'] . '|' . $tfKey;
    $now = tb_now_ms();
    if (isset($cache['candles'][$key]) && $now - $cache['candles'][$key]['at'] < TB_CANDLE_CACHE_TTL) {
        return $cache['candles'][$key]['result'];
    }
    $tfs = tb_timeframes();
    $tf = $tfs[$tfKey];
    $result = null;

    // Crypto: Binance public klines (keyless), mirror fallback. A Binance
    // outage only backs off Binance — Yahoo still serves live crypto.
    if ($asset['category'] === 'crypto' && isset($asset['binance']) && !tb_provider_blocked($cache, 'binance')) {
        $hosts = ['https://api.binance.com', 'https://data-api.binance.vision'];
        foreach ($hosts as $host) {
            $raw = tb_http_get($host . '/api/v3/klines?symbol=' . $asset['binance'] . '&interval=' . $tf['binance'] . '&limit=300', 5);
            if ($raw !== null) {
                $parsed = tb_parse_binance($raw);
                if ($parsed) { $result = ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'binance']; break; }
            }
        }
        if ($result === null) tb_block_provider($cache, 'binance');
    }

    // Forex/metals: keyed providers first (panel key → env fallback), each with
    // its own free-tier budget + breaker. TwelveData (7/min) → Tiingo (45/hr) →
    // AlphaVantage (20/day), mirroring the Node single-asset order.
    if ($result === null && $asset['category'] === 'forex' && isset($asset['twelveData'])) {
        $twelveKey = tb_market_data_key('twelvedata', 'TWELVE_DATA_API_KEY');
        if ($twelveKey && !tb_provider_blocked($cache, 'twelvedata') && tb_td_remaining($cache) > 0) {
            tb_td_consume($cache, 1);
            $raw = tb_http_get('https://api.twelvedata.com/time_series?symbol=' . rawurlencode($asset['twelveData']) . '&interval=' . $tf['twelveData'] . '&outputsize=300&apikey=' . rawurlencode($twelveKey), 6);
            $parsed = $raw !== null ? tb_parse_twelvedata($raw) : null;
            if ($parsed) $result = ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'twelvedata'];
            else tb_block_provider($cache, 'twelvedata');
        }
        if ($result === null) {
            $tiingoKey = tb_market_data_key('tiingo', 'TIINGO_API_KEY');
            if ($tiingoKey) {
                $parsed = tb_fetch_tiingo($asset, $tfKey, $tiingoKey, $cache);
                if ($parsed) $result = ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'tiingo'];
            }
        }
        if ($result === null) {
            $avKey = tb_market_data_key('alphavantage', 'ALPHA_VANTAGE_API_KEY');
            if ($avKey) {
                $parsed = tb_fetch_alphavantage($asset, $tfKey, $avKey, $cache);
                if ($parsed) $result = ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'alphavantage'];
            }
        }
    }

    // Keyless Yahoo Finance: live forex, metals AND crypto fallback.
    if ($result === null) {
        $yahoo = tb_fetch_yahoo($asset, $tfKey, $cache);
        if ($yahoo) $result = ['candles' => $yahoo, 'dataSource' => 'live', 'note' => 'yahoo'];
    }

    // Polygon/Massive (keyed) last: free tier is end-of-day, a bonus daily source.
    if ($result === null && $asset['category'] === 'forex' && isset($asset['twelveData'])) {
        $polygonKey = tb_market_data_key('polygon', 'POLYGON_API_KEY');
        if ($polygonKey) {
            $parsed = tb_fetch_polygon($asset, $tfKey, $polygonKey, $cache);
            if ($parsed) $result = ['candles' => $parsed, 'dataSource' => 'live', 'note' => 'polygon'];
        }
    }

    // Every live source failed/backed off → clearly-labelled simulated fallback.
    if ($result === null) {
        $result = ['candles' => tb_simulate_candles($asset, $tfKey), 'dataSource' => 'simulated', 'note' => 'live-unreachable'];
    }

    $result['candles'] = tb_sanitize_candles($result['candles']);
    $cache['candles'][$key] = ['result' => $result, 'at' => tb_now_ms()];
    return $result;
}

function tb_cached_candles_only($asset, $tfKey, $cacheFile) {
    $cache = &tb_cache($cacheFile);
    $key = $asset['id'] . '|' . $tfKey;
    if (isset($cache['candles'][$key]) && tb_now_ms() - $cache['candles'][$key]['at'] < TB_CANDLE_CACHE_TTL) {
        return $cache['candles'][$key]['result']['candles'];
    }
    return null;
}

/* ------------------------------------------------------------------ */
/* History storage                                                     */
/* ------------------------------------------------------------------ */

function tb_history_load($file) {
    if (!file_exists($file)) return [];
    $raw = @file_get_contents($file);
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? array_slice($decoded, 0, 60) : [];
}

function tb_history_save($file, $history) {
    @file_put_contents($file, json_encode(array_values($history), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
}

function tb_learning_load($file) {
    // Sanitize a persisted store: every record must hold numeric wins/losses,
    // every id must be a string — a corrupted file can never crash the engine.
    $clean = tb_learning_empty();
    if (!file_exists($file)) return $clean;
    $decoded = json_decode(@file_get_contents($file), true);
    if (!is_array($decoded) || !isset($decoded['version']) || $decoded['version'] !== 1) return $clean;
    if (isset($decoded['updatedAt']) && (is_int($decoded['updatedAt']) || is_float($decoded['updatedAt']))) $clean['updatedAt'] = (int) $decoded['updatedAt'];
    if (isset($decoded['samples']) && (is_int($decoded['samples']) || is_float($decoded['samples']))) $clean['samples'] = max(0, (int) $decoded['samples']);
    if (isset($decoded['learnedIds']) && is_array($decoded['learnedIds'])) {
        $clean['learnedIds'] = array_slice(array_values(array_filter($decoded['learnedIds'], 'is_string')), 0, 500);
    }
    foreach (['factors', 'assets', 'regimes', 'sessions'] as $k) {
        if (isset($decoded[$k]) && is_array($decoded[$k])) {
            foreach ($decoded[$k] as $key => $st) {
                if (is_array($st) && isset($st['wins'], $st['losses']) && (is_int($st['wins']) || is_float($st['wins'])) && (is_int($st['losses']) || is_float($st['losses'])) && $st['wins'] >= 0 && $st['losses'] >= 0) {
                    $clean[$k][(string) $key] = ['wins' => (int) $st['wins'], 'losses' => (int) $st['losses']];
                }
            }
        }
    }
    return $clean;
}

function tb_learning_save($file, $learning) {
    @file_put_contents($file, json_encode($learning, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
}

/* ------------------------------------------------------------------ */
/* Analysis pipeline                                                   */
/* ------------------------------------------------------------------ */

/* Live economic calendar (ForexFactory weekly export) — cached 30 min, backoff
   on failure; graceful fallback to the deterministic NFP rule. */
function tb_get_economic_calendar($cacheFile) {
    $cache = &tb_cache($cacheFile);
    $now = tb_now_ms();
    if (isset($cache['calendar']) && $now - $cache['calendar']['at'] < 1800000) return $cache['calendar']['events'];
    if (isset($cache['calendarBlockedUntil']) && $now < $cache['calendarBlockedUntil']) return isset($cache['calendar']) ? $cache['calendar']['events'] : [];
    $raw = tb_http_get('https://nfs.faireconomy.media/ff_calendar_thisweek.json', 6);
    $json = $raw !== null ? json_decode($raw, true) : null;
    if (is_array($json)) {
        $events = tb_parse_calendar_events($json);
        $cache['calendar'] = ['events' => $events, 'at' => $now];
        return $events;
    }
    $cache['calendarBlockedUntil'] = $now + 600000;
    return isset($cache['calendar']) ? $cache['calendar']['events'] : [];
}

/* Crypto Fear & Greed Index (alternative.me) — daily data, cached 1 hour. */
function tb_get_fear_greed($cacheFile) {
    $cache = &tb_cache($cacheFile);
    $now = tb_now_ms();
    if (isset($cache['fng']) && $now - $cache['fng']['at'] < 3600000) return ['value' => $cache['fng']['value'], 'label' => $cache['fng']['label']];
    if (isset($cache['fngBlockedUntil']) && $now < $cache['fngBlockedUntil']) return isset($cache['fng']) ? ['value' => $cache['fng']['value'], 'label' => $cache['fng']['label']] : null;
    $raw = tb_http_get('https://api.alternative.me/fng/?limit=1', 5);
    $json = $raw !== null ? json_decode($raw, true) : null;
    $item = isset($json['data'][0]) ? $json['data'][0] : null;
    $value = $item && isset($item['value']) ? (float) $item['value'] : null;
    if ($value !== null && is_finite($value)) {
        $label = isset($item['value_classification']) ? $item['value_classification'] : '';
        $cache['fng'] = ['value' => $value, 'label' => $label, 'at' => $now];
        return ['value' => $value, 'label' => $label];
    }
    $cache['fngBlockedUntil'] = $now + 600000;
    return isset($cache['fng']) ? ['value' => $cache['fng']['value'], 'label' => $cache['fng']['label']] : null;
}

function tb_run_analysis($asset, $tfKey, $cacheFile, $historyFile, $learningFile, $mode = 'exness', $specSettings = null) {
    $specSettings = tb_normalize_spec_settings($specSettings);
    $tfs = tb_timeframes();
    $htfMap = tb_htf_map();
    $fetch = tb_fetch_candles($asset, $tfKey, $cacheFile);
    $allCandles = $fetch['candles'];
    $htf = null;
    $htfKey = isset($htfMap[$tfKey]) ? $htfMap[$tfKey] : null;
    if ($htfKey) {
        $htfFetch = tb_fetch_candles($asset, $htfKey, $cacheFile);
        if (count($htfFetch['candles']) >= 60) $htf = tb_read_htf($htfFetch['candles'], $htfKey);
    }

    $history = tb_history_load($historyFile);
    $learning = tb_learning_load($learningFile);
    $samplesBefore = $learning['samples'];
    $tfMs = $tfs[$tfKey]['ms'];
    if (tb_evaluate_outcomes($history, $asset['id'], $tfKey, $allCandles, $tfMs, tb_now_ms(), $learning)) {
        tb_history_save($historyFile, $history);
    }
    if ($learning['samples'] !== $samplesBefore) tb_learning_save($learningFile, $learning);

    $dataQuality = tb_assess_data_quality($allCandles, $tfMs, $asset['category'], tb_now_ms());
    $events = tb_get_economic_calendar($cacheFile);
    $fng = $asset['category'] === 'crypto' ? tb_get_fear_greed($cacheFile) : null;
    $ctx = tb_build_context($asset, $tfKey, tb_now_ms(), $events, $fng, $cacheFile, $mode);
    $snapshot = tb_build_snapshot($allCandles, $asset['precision'], $htf, $dataQuality);
    $fallback = tb_rule_suggestion($asset, $snapshot, $allCandles, $ctx, $tfKey, $learning, tb_current_loss_streak($history));
    $cache = &tb_cache($cacheFile);
    // §2 source integrity: cross-check focus pairs against a second feed when a
    // keyed primary (Twelve Data / Tiingo / Alpha Vantage) is available; apply
    // priority/freshness/Yahoo rules.
    $note = isset($fetch['note']) ? $fetch['note'] : $dataSource;
    $feeds = [['source' => $note, 'fetchedAt' => tb_now_ms(), 'candles' => $allCandles]];
    $crossCheckIds = ['eur-usd', 'gbp-usd', 'usd-jpy', 'xau-usd'];
    if (in_array($note, ['twelvedata', 'tiingo', 'alphavantage'], true) && $asset['category'] === 'forex' && in_array($asset['id'], $crossCheckIds, true)) {
        $yc = tb_fetch_yahoo($asset, $tfKey, $cache);
        if ($yc && count($yc)) $feeds[] = ['source' => 'yahoo', 'fetchedAt' => tb_now_ms(), 'candles' => $yc];
    }
    $sourceStatus = tb_cross_check_sources($feeds, $tfKey, tb_now_ms(), $dataQuality);
    $dataSource = $fetch['dataSource'];
    $refined = tb_ai_panel_skipped($fallback);
    if (tb_ai_panel_data_eligible($dataSource, $sourceStatus['verdict'], $dataQuality)) {
        $panelKey = tb_ai_panel_cache_key(tb_build_independent_prompt($asset, $tfKey, $snapshot, $allCandles, $fallback), tb_ai_providers());
        $cachedPanel = isset($cache['aiPanels'][$panelKey]) ? $cache['aiPanels'][$panelKey] : null;
        $refined = tb_run_ai_panel($asset, $tfKey, $snapshot, $allCandles, $fallback, 'tb_http_post_json', $cachedPanel);
        if (!empty($refined['cache'])) {
            if (!isset($cache['aiPanels']) || !is_array($cache['aiPanels'])) $cache['aiPanels'] = [];
            foreach ($cache['aiPanels'] as $k => $entry) if (empty($entry['at']) || tb_now_ms() - $entry['at'] >= 600000) unset($cache['aiPanels'][$k]);
            if (count($cache['aiPanels']) >= 100) { uasort($cache['aiPanels'], function ($a, $b) { return ($a['at'] ?? 0) <=> ($b['at'] ?? 0); }); array_shift($cache['aiPanels']); }
            $cache['aiPanels'][$panelKey] = ['key' => $panelKey, 'panel' => $refined['cache'], 'at' => tb_now_ms()];
        }
    }
    $suggestion = $refined['suggestion'];
    $engine = $refined['engine'];
    $aiPanel = $refined['panel'];
    if ($engine === 'ai') {
        array_unshift($suggestion['factors'], [
            'side' => 'NEUTRAL', 'weight' => 0,
            'labelEn' => 'Free AI panel (Gemini / OpenRouter / Groq) reviewed the setup — levels & score stay from the rule engine',
            'labelBn' => 'ফ্রি AI প্যানেল (Gemini / OpenRouter / Groq) সেটআপ যাচাই করেছে — লেভেল ও স্কোর রুল ইঞ্জিন থেকে',
        ]);
    }

    // P0 quality gates: DEMO protection + cost-adjusted RR + expectancy gate.
    $edgeKey = 'v2|' . $asset['id'] . '|' . $tfKey;
    if (isset($cache['edges'][$edgeKey]) && tb_now_ms() - $cache['edges'][$edgeKey]['at'] < 21600000) {
        $edge = $cache['edges'][$edgeKey]['edge'];
    } else {
        $edge = tb_run_backtest($asset, $tfKey, $allCandles, $dataSource);
        if (!isset($cache['edges']) || !is_array($cache['edges'])) $cache['edges'] = [];
        $cache['edges'][$edgeKey] = ['edge' => $edge, 'at' => tb_now_ms()];
    }
    $qg = tb_apply_quality_gates($suggestion, $asset, $dataSource, $edge);
    $suggestion = $qg['suggestion'];
    $quality = $qg['quality'];

    $sg = tb_apply_source_gates($suggestion, $sourceStatus);
    $suggestion = $sg['suggestion'];

    // §9 spec-compliance report (risk/session/strategies/gold/verdict + disclaimer).
    $bSettings = array_merge(tb_broker_default_settings(), ['broker' => $mode]);
    $bOffset = tb_broker_server_offset($bSettings, tb_now_ms());
    $tradeCounts = tb_count_trades($history, tb_now_ms());
    $spec = tb_build_spec_report([
        'asset' => $asset, 'timeframe' => $tfKey, 'suggestion' => $suggestion, 'snapshot' => $snapshot,
        'candles' => $allCandles, 'quality' => $quality, 'source' => $sourceStatus, 'settings' => $specSettings,
        'brokerOffsetHours' => $bOffset, 'now' => tb_now_ms(), 'tradesToday' => $tradeCounts['today'],
        'tradesThisWeek' => $tradeCounts['week'], 'lossStreak' => tb_current_loss_streak($history),
        'newsActive' => $ctx['fundamental']['newsBlackout']['active'], 'newsTitle' => $ctx['fundamental']['newsBlackout']['title'],
    ]);

    // Multi-timeframe matrix: crypto fetches freely; forex reads cache only.
    $mtf = [];
    foreach (['5m', '15m', '1h', '4h', '1d'] as $tf) {
        $candles = null;
        if ($tf === $tfKey) $candles = $allCandles;
        elseif ($asset['category'] === 'crypto') { $f = tb_fetch_candles($asset, $tf, $cacheFile); $candles = $f['candles']; }
        else $candles = tb_cached_candles_only($asset, $tf, $cacheFile);
        if (!$candles || count($candles) < 60) { $mtf[] = ['timeframe' => $tf, 'trend' => 'MIXED', 'rsi' => null, 'adx' => null]; continue; }
        $e20 = tb_last(tb_ema($candles, 20));
        $e50 = tb_last(tb_ema($candles, 50));
        $price = $candles[count($candles) - 1]['close'];
        $trend = 'MIXED';
        if ($e20 !== null && $e50 !== null) {
            if ($e20 > $e50 && $price > $e20) $trend = 'UP';
            elseif ($e20 < $e50 && $price < $e20) $trend = 'DOWN';
        }
        $adxRes = tb_adx($candles, 14);
        $mtf[] = ['timeframe' => $tf, 'trend' => $trend, 'rsi' => tb_last(tb_rsi($candles, 14)), 'adx' => tb_last($adxRes['adx'])];
    }

    $chart = array_slice($allCandles, -TB_CHART_CANDLES);
    $bb = tb_bb($allCandles, 20, 2);
    $macdRes = tb_macd($allCandles);
    $adxRes = tb_adx($allCandles, 14);
    $tail = function ($arr) { return array_slice($arr, -TB_CHART_CANDLES); };

    $analysis = [
        'id' => $asset['id'] . '-' . $tfKey . '-' . tb_now_ms(),
        'at' => tb_now_ms(),
        'asset' => $asset,
        'timeframe' => $tfKey,
        'dataSource' => $fetch['dataSource'],
        'engine' => $engine,
        'snapshot' => $snapshot,
        'suggestion' => $suggestion,
        'candles' => $chart,
        'series' => [
            'ema20' => $tail(tb_ema($allCandles, 20)),
            'ema50' => $tail(tb_ema($allCandles, 50)),
            'ema200' => $tail(tb_ema($allCandles, 200)),
            'bbUpper' => $tail($bb['upper']),
            'bbMiddle' => $tail($bb['middle']),
            'bbLower' => $tail($bb['lower']),
            'rsi' => $tail(tb_rsi($allCandles, 14)),
            'macd' => $tail($macdRes['macd']),
            'macdSignal' => $tail($macdRes['signal']),
            'macdHist' => $tail($macdRes['histogram']),
            'adx' => $tail($adxRes['adx']),
            'plusDI' => $tail($adxRes['plusDI']),
            'minusDI' => $tail($adxRes['minusDI']),
        ],
        'aiPanel' => $aiPanel,
        // Experimental closed-candle observation only; it does not alter a signal.
        'liquidityObservation' => in_array($tfKey, ['5m', '15m', '1h', '4h', '1d'], true) && tb_ai_panel_data_eligible($dataSource, $sourceStatus['verdict'], $dataQuality)
            ? tb_liquidity_observation($allCandles, $tfMs, $asset['precision'], tb_now_ms()) : null,
        'quality' => $quality,
        'source' => $sourceStatus,
        'spec' => $spec,
        'mtf' => $mtf,
        'nextCandleAt' => $allCandles[count($allCandles) - 1]['time'] + $tfMs,
        'fundamental' => $ctx['fundamental'],
        'sentiment' => $ctx['sentiment'],
        'broker' => ['info' => tb_broker_info($asset, $tfKey, $snapshot['price'], $cacheFile, array_merge(tb_broker_default_settings(), ['broker' => $mode])), 'session' => $ctx['broker']],
    ];
    if (isset($fetch['note'])) $analysis['dataNote'] = $fetch['note'];

    tb_push_history($history, $analysis);
    tb_history_save($historyFile, $history);
    return $analysis;
}

function tb_get_analysis($asset, $tfKey, $force, $cacheFile, $historyFile, $learningFile, $mode = 'exness', $specSettings = null) {
    $specSettings = tb_normalize_spec_settings($specSettings);
    $cache = &tb_cache($cacheFile);
    $key = $asset['id'] . '|' . $tfKey . '|' . $mode . '|' . tb_spec_settings_sig($specSettings);
    $now = tb_now_ms();
    if (isset($cache['analysis'][$key])) {
        $hit = $cache['analysis'][$key];
        $age = $now - $hit['at'];
        if ((!$force || $age < TB_FORCE_MIN_AGE) && $age < TB_ANALYSIS_CACHE_TTL) {
            return ['analysis' => $hit['analysis'], 'cached' => true];
        }
    }
    $analysis = tb_run_analysis($asset, $tfKey, $cacheFile, $historyFile, $learningFile, $mode, $specSettings);
    $cache = &tb_cache($cacheFile);
    $cache['analysis'][$key] = ['analysis' => $analysis, 'at' => tb_now_ms()];
    tb_cache_save($cacheFile);
    return ['analysis' => $analysis, 'cached' => false];
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

$uri = isset($_SERVER['REQUEST_URI']) ? parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) : '/';
$route = preg_replace('#^/api/analysis#', '', $uri);
if ($route === $uri) {
    // Direct access (api-analysis.php?route=/auth/login) — same auth gates apply.
    $route = isset($_GET['route']) ? '/' . ltrim($_GET['route'], '/') : '';
}
$route = rtrim($route, '/');
$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';

$assets = tb_assets();
$resolveAsset = function () use ($assets) {
    $id = strtolower(isset($_GET['asset']) ? $_GET['asset'] : '');
    foreach ($assets as $a) { if ($a['id'] === $id) return $a; }
    tb_json_out(['status' => 'error', 'error' => 'Unknown asset. Use /api/analysis/assets for the list.'], 400);
};
$resolveTf = function () {
    $tf = strtolower(isset($_GET['tf']) ? $_GET['tf'] : '1h');
    $tfs = tb_timeframes();
    if (!isset($tfs[$tf])) tb_json_out(['status' => 'error', 'error' => 'Invalid timeframe. Use 5m, 15m, 1h, 4h or 1d.'], 400);
    return $tf;
};

/* Partnership configuration is public only when enabled; updates require the existing admin session and CSRF. */
$partnerFile = __DIR__ . '/.tradebd-partner.php';
$partnerDefault = ['enabled' => false, 'name' => '', 'url' => '', 'promoCode' => ''];
if (($route === '/partner' || $route === '/partner/settings') && $method === 'GET') {
    $saved = array_merge($partnerDefault, tb_store_load($partnerFile, []));
    if ($route === '/partner/settings') tb_require_admin($TB_SESSIONS_FILE);
    if ($route === '/partner' && empty($saved['enabled'])) $saved = $partnerDefault;
    tb_json_out(['status' => 'success', 'partner' => $saved]);
}
if ($route === '/partner/settings' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    $in = tb_request_body();
    foreach (['name', 'url', 'promoCode'] as $field) if (!isset($in[$field]) || !is_string($in[$field])) tb_json_out(['status' => 'error', 'error' => 'Invalid partner settings.'], 400);
    if (!isset($in['enabled']) || !is_bool($in['enabled'])) tb_json_out(['status' => 'error', 'error' => 'Invalid enabled value.'], 400);
    $name = trim($in['name']); $url = trim($in['url']); $code = trim($in['promoCode']);
    if (strlen($name) > 120 || strlen($url) > 2048 || strlen($code) > 100 || preg_match('/[\x00-\x1F\x7F]/', $name . $url . $code)) tb_json_out(['status' => 'error', 'error' => 'Partner fields are too long or contain control characters.'], 400);
    if ($url !== '') {
        $parts = parse_url($url);
        if (!filter_var($url, FILTER_VALIDATE_URL) || !$parts || strtolower($parts['scheme'] ?? '') !== 'https' || empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])) tb_json_out(['status' => 'error', 'error' => 'Use a valid HTTPS URL without credentials.'], 400);
    }
    if ($in['enabled'] && ($name === '' || $url === '')) tb_json_out(['status' => 'error', 'error' => 'Partner name and HTTPS link are required to enable.'], 400);
    $saved = ['enabled' => $in['enabled'], 'name' => $name, 'url' => $url, 'promoCode' => $code];
    if (!tb_store_save($partnerFile, $saved)) tb_json_out(['status' => 'error', 'error' => 'Could not save partner settings. Check server permissions.'], 500);
    tb_json_out(['status' => 'success', 'partner' => $saved]);
}

/* ---------------- auth: status ---------------- */
if ($route === '/auth/status' && $method === 'GET') {
    list($s, $sessions) = tb_resolve_session($TB_SESSIONS_FILE);
    if ($s) {
        tb_json_out([
            'status' => 'success',
            'authenticated' => true,
            'csrfToken' => $s['csrf'],
            'expiresAt' => tb_session_expires($s),
            'idleTimeoutMs' => TB_IDLE_TIMEOUT_MS,
            'envManaged' => tb_env_password() !== null,
        ]);
    }
    tb_json_out([
        'status' => 'success',
        'authenticated' => false,
        'setupRequired' => false,
        'setupDisabled' => false,
        'blogLoginAvailable' => true,
    ]);
}

/* ---------------- auth: setup (always configured in PHP mode) ---------------- */
if ($route === '/auth/setup' && $method === 'POST') {
    tb_json_out(['status' => 'error', 'error' => 'Admin password is already configured. Please log in.'], 409);
}

/* ---------------- auth: login ---------------- */
if ($route === '/auth/login' && $method === 'POST') {
    $guard = tb_guard_load($TB_GUARD_FILE);
    $ip = tb_client_ip();
    $rec = &tb_guard_attempts($guard, $ip);
    $now = tb_now_ms();
    if ($now < $rec['lockedUntil']) {
        tb_guard_prune($guard); tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'code' => 'LOCKED', 'error' => 'Too many wrong attempts. This IP is temporarily locked.', 'retryAfterSec' => (int) ceil(($rec['lockedUntil'] - $now) / 1000)], 429);
    }
    if ($rec['windowCount'] >= 12) {
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'code' => 'RATE_LIMITED', 'error' => 'Too many login requests. Wait a minute.', 'retryAfterSec' => (int) ceil(($rec['windowResetAt'] - $now) / 1000)], 429);
    }
    $rec['windowCount'] += 1;
    $body = tb_request_body();
    $password = isset($body['password']) && is_string($body['password']) ? substr($body['password'], 0, TB_MAX_PW) : '';

    if (tb_password_matches($password, $TB_AUTH_FILE)) {
        $rec['fails'] = 0;
        tb_guard_prune($guard);
        tb_store_save($TB_GUARD_FILE, $guard);
        list($sessions, $pruned) = tb_sessions_load($TB_SESSIONS_FILE);
        $now = tb_now_ms();
        $s = [
            'token' => bin2hex(random_bytes(32)),
            'csrf' => bin2hex(random_bytes(24)),
            'createdAt' => $now,
            'lastActive' => $now,
            'absoluteExpiresAt' => $now + TB_ABSOLUTE_TIMEOUT_MS,
        ];
        $sessions[$s['token']] = $s;
        tb_store_save($TB_SESSIONS_FILE, $sessions);
        tb_set_session_cookie($s['token'], (int) (TB_ABSOLUTE_TIMEOUT_MS / 1000));
        tb_json_out(tb_auth_payload($s));
    }

    $rec['fails'] += 1;
    $left = max(0, TB_MAX_FAILED - $rec['fails']);
    if ($rec['fails'] >= TB_MAX_FAILED) {
        $rec['lockedUntil'] = tb_now_ms() + TB_LOCKOUT_MS;
        $rec['fails'] = 0;
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'code' => 'LOCKED', 'error' => '5 wrong attempts — login locked for 15 minutes.', 'retryAfterSec' => (int) (TB_LOCKOUT_MS / 1000)], 429);
    }
    tb_store_save($TB_GUARD_FILE, $guard);
    tb_json_out(['status' => 'error', 'code' => 'WRONG_PASSWORD', 'error' => 'Wrong password.', 'attemptsLeft' => $left], 401);
}

/* ---------------- auth: logout ---------------- */
if ($route === '/auth/logout' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    unset($sessions[$s['token']]);
    tb_store_save($TB_SESSIONS_FILE, $sessions);
    tb_set_session_cookie('', 0);
    tb_json_out(['status' => 'success', 'message' => 'Logged out.']);
}

/* ---------------- auth: change password (updates the shared blog password) ---------------- */
if ($route === '/auth/change-password' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    if (tb_env_password() !== null) {
        tb_json_out(['status' => 'error', 'error' => 'Password is managed by server environment variables. Change ANALYSIS_ADMIN_PASSWORD there.'], 400);
    }
    $body = tb_request_body();
    $current = isset($body['currentPassword']) && is_string($body['currentPassword']) ? substr($body['currentPassword'], 0, TB_MAX_PW) : '';
    $next = isset($body['newPassword']) && is_string($body['newPassword']) ? $body['newPassword'] : '';
    $confirm = isset($body['confirm']) && is_string($body['confirm']) ? $body['confirm'] : '';
    if (!tb_password_matches($current, $TB_AUTH_FILE)) {
        tb_json_out(['status' => 'error', 'code' => 'WRONG_PASSWORD', 'error' => 'Current password is wrong.'], 401);
    }
    if (strlen($next) < TB_MIN_PW || strlen($next) > TB_MAX_PW) {
        tb_json_out(['status' => 'error', 'error' => 'New password must be ' . TB_MIN_PW . '–' . TB_MAX_PW . ' characters.'], 400);
    }
    if ($next !== $confirm) {
        tb_json_out(['status' => 'error', 'error' => 'New password and confirmation do not match.'], 400);
    }
    $persisted = tb_save_password($TB_AUTH_FILE, $next);
    foreach ($sessions as $token => $other) { if ($token !== $s['token']) unset($sessions[$token]); }
    $s['csrf'] = bin2hex(random_bytes(24));
    $s['lastActive'] = tb_now_ms();
    $sessions[$s['token']] = $s;
    tb_store_save($TB_SESSIONS_FILE, $sessions);
    tb_json_out([
        'status' => 'success',
        'persisted' => $persisted,
        'csrfToken' => $s['csrf'],
        'expiresAt' => tb_session_expires($s),
        'message' => 'Password changed. It now opens both the blog panel and AI Market Analysis. Other sessions were logged out.',
    ]);
}

/* ---------------- data: assets ---------------- */
if ($route === '/assets' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $list = array_map(function ($a) {
        return ['id' => $a['id'], 'symbol' => $a['symbol'], 'name' => $a['name'], 'nameBn' => $a['nameBn'], 'category' => $a['category'], 'precision' => $a['precision']];
    }, $assets);
    tb_json_out([
        'status' => 'success',
        'assets' => $list,
        'timeframes' => ['5m', '15m', '1h', '4h', '1d'],
        'scanAssets' => tb_scan_asset_ids(),
        'aiEnabled' => count(tb_ai_providers()) > 0,
        'aiProviders' => array_map(function ($p) { return $p['id']; }, tb_ai_providers()),
        // Forex/metals are live out-of-the-box via keyless Yahoo Finance;
        // TWELVE_DATA_API_KEY is an optional quality upgrade, not a requirement.
        'forexLiveEnabled' => true,
    ]);
}

/* ---------------- data: analyze ---------------- */
// MT5 instrument spec + session + optional risk-based lot calculation.
// Optional broker settings: suffix, offset (auto|number), contract (gold oz), maxLot.
if ($route === '/broker/spec' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $asset = $resolveAsset();
    $tfKey = $resolveTf();
    $num = function ($v) { $n = is_numeric($v) ? (float) $v : NAN; return (is_finite($n) && $n > 0) ? $n : null; };
    $settings = tb_broker_default_settings();
    if (isset($_GET['broker']) && $_GET['broker'] === 'mt5') $settings['broker'] = 'mt5';
    if (isset($_GET['account']) && ($_GET['account'] === 'cent' || $_GET['account'] === 'pro')) $settings['exnessAccount'] = $_GET['account'];
    if (isset($_GET['suffix']) && is_string($_GET['suffix'])) $settings['suffix'] = substr($_GET['suffix'], 0, 12);
    if (isset($_GET['offset']) && $_GET['offset'] !== 'auto') { $o = (float) $_GET['offset']; if (is_finite($o) && $o >= -12 && $o <= 14) $settings['serverOffset'] = $o; }
    $gc = $num(isset($_GET['contract']) ? $_GET['contract'] : null); if ($gc !== null) $settings['goldContract'] = $gc;
    $ml = $num(isset($_GET['maxLot']) ? $_GET['maxLot'] : null); if ($ml !== null) $settings['maxLot'] = $ml;
    $price = $num(isset($_GET['price']) ? $_GET['price'] : null);
    if ($price === null) $price = $asset['basePrice'];
    $info = tb_broker_info($asset, $tfKey, $price, $TB_CACHE_FILE, $settings);
    $session = tb_broker_session($asset, tb_now_ms(), $settings);
    $balance = $num(isset($_GET['balance']) ? $_GET['balance'] : null);
    $risk = $num(isset($_GET['risk']) ? $_GET['risk'] : null);
    $entry = $num(isset($_GET['entry']) ? $_GET['entry'] : null);
    $sl = $num(isset($_GET['sl']) ? $_GET['sl'] : null);
    $lot = ($balance !== null && $risk !== null && $entry !== null && $sl !== null) ? tb_broker_lot($balance, $risk, $entry, $sl, $info) : null;
    tb_json_out(['status' => 'success', 'spec' => ['assetId' => $asset['id'], 'settings' => $settings, 'info' => $info, 'session' => $session, 'lot' => $lot]]);
}

if ($route === '/backtest' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $asset = $resolveAsset();
    $tfKey = $resolveTf();
    $bars = min(1000, max(260, (int) (isset($_GET['bars']) ? $_GET['bars'] : 500)));
    $key = 'v2|' . $asset['id'] . '|' . $tfKey . '|' . $bars;
    $cache = &tb_cache($TB_CACHE_FILE);
    if (isset($cache['backtest'][$key]) && tb_now_ms() - $cache['backtest'][$key]['at'] < 21600000) {
        tb_json_out(['status' => 'success', 'cached' => true, 'backtest' => $cache['backtest'][$key]['result']]);
    }
    $fetch = tb_fetch_candles($asset, $tfKey, $TB_CACHE_FILE);
    $use = array_slice($fetch['candles'], -$bars);
    $result = tb_run_backtest($asset, $tfKey, $use, $fetch['dataSource']);
    if (!isset($cache['backtest']) || !is_array($cache['backtest'])) $cache['backtest'] = [];
    $cache['backtest'][$key] = ['result' => $result, 'at' => tb_now_ms()];
    tb_cache_save($TB_CACHE_FILE);
    tb_json_out(['status' => 'success', 'cached' => false, 'backtest' => $result]);
}

if ($route === '/analyze' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $guard = tb_guard_load($TB_GUARD_FILE);
    if (!tb_rate_limit($guard, tb_client_ip(), 'analyze', 20)) {
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'error' => 'Too many analysis requests. Please wait a minute.'], 429);
    }
    tb_store_save($TB_GUARD_FILE, $guard);
    $asset = $resolveAsset();
    $tf = $resolveTf();
    $force = isset($_GET['force']) && $_GET['force'] === '1';
    $mode = (isset($_GET['broker']) && $_GET['broker'] === 'mt5') ? 'mt5' : 'exness';
    $specSettings = tb_normalize_spec_settings([
        'riskPct' => isset($_GET['riskPct']) ? $_GET['riskPct'] : null,
        'maxTradesPerDay' => isset($_GET['maxDay']) ? $_GET['maxDay'] : null,
        'maxTradesPerWeek' => isset($_GET['maxWeek']) ? $_GET['maxWeek'] : null,
        'goldModuleEnabled' => isset($_GET['gold']) ? $_GET['gold'] : null,
        'strategyTz' => isset($_GET['tz']) ? $_GET['tz'] : null,
    ]);
    try {
        $res = tb_get_analysis($asset, $tf, $force, $TB_CACHE_FILE, $TB_HISTORY_FILE, $TB_LEARNING_FILE, $mode, $specSettings);
        tb_json_out(['status' => 'success', 'cached' => $res['cached'], 'analysis' => $res['analysis']]);
    } catch (Throwable $e) {
        tb_json_out(['status' => 'error', 'error' => 'Analysis failed. Please try again.'], 500);
    }
}

/* ---------------- data: scan ---------------- */
if ($route === '/scan' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $guard = tb_guard_load($TB_GUARD_FILE);
    if (!tb_rate_limit($guard, tb_client_ip(), 'scan', 6)) {
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'error' => 'Too many analysis requests. Please wait a minute.'], 429);
    }
    tb_store_save($TB_GUARD_FILE, $guard);
    $tf = $resolveTf();
    try {
        // category: watchlist (default) | crypto | forex | all
        $category = strtolower(isset($_GET['category']) ? (string) $_GET['category'] : 'watchlist');
        $scanAssets = [];
        if ($category === 'crypto') {
            foreach ($assets as $a) { if ($a['category'] === 'crypto') $scanAssets[] = $a; }
        } elseif ($category === 'forex') {
            foreach ($assets as $a) { if ($a['category'] === 'forex') $scanAssets[] = $a; }
        } elseif ($category === 'all') {
            $scanAssets = $assets;
        } else {
            foreach (tb_scan_asset_ids() as $id) {
                foreach ($assets as $a) { if ($a['id'] === $id) { $scanAssets[] = $a; break; } }
            }
        }
        // Batch-fetch forex symbols in one request (credit-budget aware).
        $forexAssets = array_values(array_filter($scanAssets, function ($a) { return $a['category'] === 'forex'; }));
        tb_prewarm_forex($forexAssets, $tf, $TB_CACHE_FILE);
        $items = [];
        $at = tb_now_ms();
        foreach ($scanAssets as $asset) {
            $res = tb_get_analysis($asset, $tf, false, $TB_CACHE_FILE, $TB_HISTORY_FILE, $TB_LEARNING_FILE, 'exness');
            $an = $res['analysis'];
            $items[] = [
                'asset' => ['id' => $an['asset']['id'], 'symbol' => $an['asset']['symbol'], 'name' => $an['asset']['name'], 'nameBn' => $an['asset']['nameBn'], 'category' => $an['asset']['category'], 'precision' => $an['asset']['precision']],
                'at' => $an['at'],
                'cached' => $res['cached'],
                'price' => tb_round($an['snapshot']['price'], $an['asset']['precision']),
                'changePct' => tb_num($an['snapshot']['changePct'], 2),
                'trend' => $an['snapshot']['trend'],
                'rsi' => $an['snapshot']['rsi'] !== null ? tb_num($an['snapshot']['rsi'], 1) : null,
                'signal' => $an['suggestion']['signal'],
                'confidence' => $an['suggestion']['confidence'],
                'score' => $an['suggestion']['score'],
                'riskReward' => $an['suggestion']['riskReward'],
                'reasonBn' => $an['suggestion']['reasonBn'],
                'reasonEn' => $an['suggestion']['reasonEn'],
                'dataSource' => $an['dataSource'],
                'engine' => $an['engine'],
            ];
        }
        tb_json_out([
            'status' => 'success',
            'timeframe' => $tf,
            'at' => $at,
            'aiEnabled' => count(tb_ai_providers()) > 0,
        'aiProviders' => array_map(function ($p) { return $p['id']; }, tb_ai_providers()),
            'items' => $items,
        ]);
    } catch (Throwable $e) {
        tb_json_out(['status' => 'error', 'error' => 'Market scan failed. Please try again.'], 500);
    }
}

/* ---------------- data: high-chance opportunities ---------------- */
if ($route === '/top' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $guard = tb_guard_load($TB_GUARD_FILE);
    if (!tb_rate_limit($guard, tb_client_ip(), 'scan', 6)) {
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'error' => 'Too many analysis requests. Please wait a minute.'], 429);
    }
    tb_store_save($TB_GUARD_FILE, $guard);
    $tf = $resolveTf();
    $limit = min(10, max(1, (int) (isset($_GET['limit']) ? $_GET['limit'] : 5)));
    $key = $tf . '|' . $limit;
    $cache = &tb_cache($TB_CACHE_FILE);
    if (isset($cache['top'][$key]) && tb_now_ms() - $cache['top'][$key]['at'] < 60000) {
        tb_json_out($cache['top'][$key]['payload']);
    }
    try {
        $forexAssets = array_values(array_filter($assets, function ($a) { return $a['category'] === 'forex'; }));
        tb_prewarm_forex($forexAssets, $tf, $TB_CACHE_FILE);
        $ranked = [];
        foreach ($assets as $asset) {
            $res = tb_get_analysis($asset, $tf, false, $TB_CACHE_FILE, $TB_HISTORY_FILE, $TB_LEARNING_FILE, 'exness');
            $an = $res['analysis'];
            $chance = tb_chance_score($an);
            if (tb_is_high_chance($an, $chance)) $ranked[] = ['an' => $an, 'chance' => $chance];
        }
        usort($ranked, function ($a, $b) {
            if ($a['chance'] !== $b['chance']) return $b['chance'] - $a['chance'];
            return $b['an']['suggestion']['score'] - $a['an']['suggestion']['score'];
        });
        $ranked = array_slice($ranked, 0, $limit);
        $opps = array_map(function ($x) { return tb_to_opportunity($x['an'], $x['chance']); }, $ranked);
        $payload = ['status' => 'success', 'timeframe' => $tf, 'at' => tb_now_ms(), 'scanned' => count($assets), 'opportunities' => $opps];
        if (!isset($cache['top']) || !is_array($cache['top'])) $cache['top'] = [];
        $cache['top'][$key] = ['payload' => $payload, 'at' => tb_now_ms()];
        tb_cache_save($TB_CACHE_FILE);
        tb_json_out($payload);
    } catch (Throwable $e) {
        tb_json_out(['status' => 'error', 'error' => 'Could not rank opportunities. Please try again.'], 500);
    }
}

/* ---------------- data: history / performance ---------------- */
if ($route === '/history' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $history = tb_history_load($TB_HISTORY_FILE);
    tb_json_out(['status' => 'success', 'history' => $history, 'performance' => tb_performance_stats($history)]);
}

if ($route === '/performance' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $history = tb_history_load($TB_HISTORY_FILE);
    tb_json_out(['status' => 'success', 'performance' => tb_performance_stats($history)]);
}

if ($route === '/history/clear' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    tb_history_save($TB_HISTORY_FILE, []);
    tb_json_out(['status' => 'success', 'message' => 'Analysis history cleared.']);
}

// One-click trade feedback: mark a signal WIN/LOSS (or CLEAR) — the engine
// learns the human-verified result immediately.
if ($route === '/history/feedback' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    $body = tb_request_body();
    $id = isset($body['id']) ? $body['id'] : null;
    $result = isset($body['result']) ? $body['result'] : null;
    if (!is_string($id) || $id === '' || !in_array($result, ['WIN', 'LOSS', 'CLEAR'], true)) {
        tb_json_out(['status' => 'error', 'code' => 'BAD_REQUEST', 'error' => 'Provide a signal id and result WIN, LOSS or CLEAR.'], 400);
    }
    $history = tb_history_load($TB_HISTORY_FILE);
    $learning = tb_learning_load($TB_LEARNING_FILE);
    $r = tb_apply_feedback($history, $id, $result, $learning, tb_now_ms());
    if (!$r['ok']) {
        $status = $r['code'] === 'NOT_FOUND' ? 404 : 400;
        tb_json_out(['status' => 'error', 'code' => $r['code'], 'error' => $r['code'] === 'NOT_FOUND' ? 'Signal not found in history.' : 'Only BUY/SELL signals can receive feedback.'], $status);
    }
    tb_history_save($TB_HISTORY_FILE, $history);
    tb_learning_save($TB_LEARNING_FILE, $learning);
    tb_json_out(['status' => 'success', 'entry' => $r['entry'], 'learning' => tb_learning_summary($learning)]);
}

/* ---------------- data: self-learning ---------------- */
if ($route === '/learning' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    tb_json_out(['status' => 'success', 'learning' => tb_learning_summary(tb_learning_load($TB_LEARNING_FILE))]);
}

if ($route === '/learning/reset' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    tb_learning_save($TB_LEARNING_FILE, tb_learning_empty());
    tb_json_out(['status' => 'success', 'message' => 'Learning state reset. The engine will learn again from new outcomes.']);
}

/* ================================================================== */
/*  ফরেক্স বট — নলেজ ব্যবস্থাপনা (ধাপ ১–২)। সব রুট অ্যাডমিন-গেটেড।       */
/* ================================================================== */

// নলেজ তালিকা (নতুনটি উপরে)।
if ($route === '/bot/knowledge' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $entries = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    usort($entries, function ($a, $b) { return $b['createdAt'] <=> $a['createdAt']; });
    tb_json_out(['status' => 'success', 'count' => count($entries), 'types' => tb_bot_knowledge_types(), 'entries' => $entries]);
}

/* BOT.6: নলেজ এক্সপোর্ট (ব্যাকআপ)। */
if ($route === '/bot/knowledge/export' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $entries = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    tb_json_out(['status' => 'success', 'export' => tb_bot_build_export($entries, tb_now_ms())]);
}

/* BOT.6: নলেজ ইম্পোর্ট (merge/replace)। */
if ($route === '/bot/knowledge/import' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $incoming = isset($body['entries']) ? $body['entries'] : null;
    if (!is_array($incoming)) tb_json_out(['status' => 'error', 'error' => 'entries অ্যারে দিন (এক্সপোর্ট ফাইল থেকে)।'], 400);
    $mode = (isset($body['mode']) && $body['mode'] === 'replace') ? 'replace' : 'merge';
    $existing = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    $report = tb_bot_merge_import($existing, array_slice($incoming, 0, 2000), $mode, tb_now_ms());
    if (!tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $report['entries'])) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'mode' => $mode, 'imported' => $report['imported'], 'skipped' => $report['skipped'], 'duplicates' => $report['duplicates'], 'count' => count($report['entries'])]);
}

// নতুন নলেজ যোগ।
if ($route === '/bot/knowledge' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    $body = tb_request_body();
    $v = tb_bot_validate_entry($body);
    if (!$v['ok']) tb_json_out(['status' => 'error', 'error' => $v['error']], 400);
    $entries = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    if (tb_bot_is_duplicate($entries, $v['value']['title'], $v['value']['body'])) {
        tb_json_out(['status' => 'error', 'error' => 'একই শিরোনাম ও লেখা আগে থেকেই আছে (ডুপ্লিকেট)।'], 409);
    }
    $now = tb_now_ms();
    $entry = array_merge(['id' => tb_bot_new_id()], $v['value'], ['createdAt' => $now, 'updatedAt' => $now]);
    $entries[] = $entry;
    if (!tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $entries)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'entry' => $entry]);
}

// সম্পাদনা / মুছে ফেলা / টগল — id দিয়ে।
if (preg_match('#^/bot/knowledge/([A-Za-z0-9_]+)(/toggle)?$#', $route, $bm)) {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    $id = $bm[1];
    $isToggle = isset($bm[2]) && $bm[2] === '/toggle';
    $entries = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    $idx = -1;
    foreach ($entries as $i => $e) { if ($e['id'] === $id) { $idx = $i; break; } }
    if ($idx < 0) tb_json_out(['status' => 'error', 'error' => 'এন্ট্রি পাওয়া যায়নি।'], 404);

    if ($isToggle && $method === 'POST') {
        $entries[$idx]['enabled'] = !$entries[$idx]['enabled'];
        $entries[$idx]['updatedAt'] = tb_now_ms();
        if (!tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $entries)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
        tb_json_out(['status' => 'success', 'entry' => $entries[$idx]]);
    }
    if ($method === 'PUT') {
        $v = tb_bot_validate_entry(tb_request_body(), $entries[$idx]);
        if (!$v['ok']) tb_json_out(['status' => 'error', 'error' => $v['error']], 400);
        if (tb_bot_is_duplicate($entries, $v['value']['title'], $v['value']['body'], $id)) {
            tb_json_out(['status' => 'error', 'error' => 'একই শিরোনাম ও লেখা অন্য এন্ট্রিতে আছে।'], 409);
        }
        $entries[$idx] = array_merge($entries[$idx], $v['value'], ['updatedAt' => tb_now_ms()]);
        if (!tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $entries)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
        tb_json_out(['status' => 'success', 'entry' => $entries[$idx]]);
    }
    if ($method === 'DELETE') {
        array_splice($entries, $idx, 1);
        if (!tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $entries)) tb_json_out(['status' => 'error', 'error' => 'মুছে ফেলা ব্যর্থ হয়েছে।'], 500);
        tb_json_out(['status' => 'success', 'removed' => 1]);
    }
    tb_json_out(['status' => 'error', 'error' => 'Not found'], 404);
}

// আর্টিকেল লিংক থেকে লেখা আনার চেষ্টা।
if ($route === '/bot/fetch-article' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE);
    tb_require_csrf($s);
    $body = tb_request_body();
    $url = tb_bot_clean_str(isset($body['url']) ? $body['url'] : '', 500);
    if ($url === '') tb_json_out(['status' => 'error', 'error' => 'লিংক দিন।'], 400);
    $r = tb_bot_fetch_article($url);
    if (!$r['ok']) tb_json_out(['status' => 'need-paste', 'message' => 'লিংক থেকে লেখা আনা যায়নি — অনুগ্রহ করে মূল লেখা পেস্ট করুন।']);
    tb_json_out(['status' => 'success', 'text' => $r['text'], 'title' => isset($r['title']) ? $r['title'] : null]);
}

/* ================================================================== */
/*  ফ্রি AI প্রোভাইডার + চ্যাট (ধাপ ৩) — সব অ্যাডমিন-গেটেড               */
/* ================================================================== */

if ($route === '/bot/ai/providers' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $ctx = tb_ai_gather();
    tb_json_out(['status' => 'success', 'freeOnly' => true, 'freeOnlyLocked' => true, 'providers' => tb_ai_provider_status($ctx['providers'], $ctx['settings'], $ctx['usage'], $ctx['registry'], $ctx['keyMap'], tb_now_ms())]);
}
if ($route === '/bot/ai/models' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $ctx = tb_ai_gather();
    $pname = []; foreach ($ctx['providers'] as $p) $pname[$p['id']] = $p['name'];
    $models = [];
    foreach ($ctx['registry']['models'] as $m) { $m['providerName'] = isset($pname[$m['providerId']]) ? $pname[$m['providerId']] : $m['providerId']; $m['disabled'] = in_array($m['id'], $ctx['settings']['disabledModels'], true); $models[] = $m; }
    tb_json_out(['status' => 'success', 'count' => count($models), 'models' => $models, 'lastDiscoveryAt' => $ctx['settings']['lastDiscoveryAt']]);
}
if ($route === '/bot/ai/settings' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $s = tb_ai_load_settings();
    tb_json_out(['status' => 'success', 'secondOpinion' => $s['secondOpinion'], 'dailyDiscovery' => $s['dailyDiscovery'], 'freeOnly' => true, 'freeOnlyLocked' => true]);
}
if ($route === '/bot/ai/settings' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body(); $st = tb_ai_load_settings();
    if (isset($body['secondOpinion']) && is_bool($body['secondOpinion'])) $st['secondOpinion'] = $body['secondOpinion'];
    if (isset($body['dailyDiscovery']) && is_bool($body['dailyDiscovery'])) $st['dailyDiscovery'] = $body['dailyDiscovery'];
    if (!tb_ai_save_settings($st)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'secondOpinion' => $st['secondOpinion'], 'dailyDiscovery' => $st['dailyDiscovery'], 'freeOnly' => true, 'freeOnlyLocked' => true]);
}
if ($route === '/bot/ai/keys' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $pid = substr(trim((string) ($body['providerId'] ?? '')), 0, 40);
    $key = trim((string) ($body['key'] ?? ''));
    if (strlen($key) > 1000) tb_json_out(['status' => 'error', 'error' => 'key অনেক বড় (সর্বোচ্চ ১০০০ অক্ষর)।'], 400);
    $ctx = tb_ai_gather(); $p = null;
    foreach ($ctx['providers'] as $pp) if ($pp['id'] === $pid) { $p = $pp; break; }
    if (!$p) tb_json_out(['status' => 'error', 'error' => 'প্রোভাইডার নেই।'], 404);
    if ($key === '' || preg_match('/\s/', str_replace(',', '', $key))) tb_json_out(['status' => 'error', 'error' => 'সঠিক key দিন (কমা ছাড়া ফাঁক/নতুন লাইন থাকবে না)।'], 400);
    if (!tb_ai_set_key($pid, $key)) tb_json_out(['status' => 'error', 'error' => 'key সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    // key বসানোর সাথে সাথেই নিজে থেকে মডেল খুঁজে পরীক্ষা করে সক্রিয় করি।
    @set_time_limit(120); // শেয়ার্ড হোস্টিংয়ে যাতে মাঝপথে থেমে না যায়
    $ctx2 = tb_ai_gather();
    $autoSetup = ['added' => 0, 'active' => 0, 'ok' => false];
    try {
        $r = tb_ai_run_discovery($ctx2, $pid, 3);
        tb_ai_save_registry($r['registry']); tb_ai_save_settings($r['settings']);
        $autoSetup = ['added' => $r['added'], 'active' => $r['active'], 'ok' => $r['active'] > 0];
    } catch (Exception $e) { /* key জমা থাকে; পরে আবার চেষ্টা করা যায় */ }
    tb_json_out(['status' => 'success', 'providerId' => $pid, 'keyPresent' => true, 'keyCount' => count(tb_ai_keys($p)), 'keySource' => 'panel', 'autoSetup' => $autoSetup]);
}
if ($route === '/bot/ai/keys/remove' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $pid = substr(trim((string) ($body['providerId'] ?? '')), 0, 40);
    $ctx = tb_ai_gather(); $p = null;
    foreach ($ctx['providers'] as $pp) if ($pp['id'] === $pid) { $p = $pp; break; }
    if (!$p) tb_json_out(['status' => 'error', 'error' => 'প্রোভাইডার নেই।'], 404);
    if (!tb_ai_remove_key($pid)) tb_json_out(['status' => 'error', 'error' => 'মুছে ফেলা ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'providerId' => $pid, 'keyPresent' => count(tb_ai_keys($p)) > 0, 'keyCount' => count(tb_ai_keys($p))]);
}
if ($route === '/bot/ai/discover' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $ctx = tb_ai_gather();
    $r = tb_ai_run_discovery($ctx);
    tb_ai_save_registry($r['registry']); tb_ai_save_settings($r['settings']);
    tb_json_out(['status' => 'success', 'added' => $r['added'], 'removed' => $r['removed'], 'count' => count($r['registry']['models']), 'lastDiscoveryAt' => $r['settings']['lastDiscoveryAt']]);
}
if ($route === '/bot/ai/test-all' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $ctx = tb_ai_gather(); $now = tb_now_ms(); $results = [];
    foreach ($ctx['registry']['models'] as $i => $m) {
        if ($m['removedAt'] > 0) continue;
        $p = null; foreach ($ctx['providers'] as $pp) if ($pp['id'] === $m['providerId']) { $p = $pp; break; }
        if (!$p || !$p['enabled'] || count($ctx['keyMap'][$p['id']]) === 0) continue;
        $probe = tb_ai_probe($p, $m['modelId'], $ctx['keyMap'][$p['id']][0], $ctx['accountMap'][$p['id']]);
        $ctx['registry']['models'][$i]['lastTestAt'] = $now; $ctx['registry']['models'][$i]['lastTestOk'] = $probe['ok'];
        if ($probe['ok']) { $ctx['registry']['models'][$i]['avgMs'] = $probe['ms']; $ctx['registry']['models'][$i]['status'] = 'active'; $ctx['registry']['models'][$i]['failStreak'] = 0; $ctx['registry']['models'][$i]['cooldownUntil'] = 0; $ctx['settings']['lastSuccess'][$p['id']] = $now; }
        elseif ($m['status'] === 'testing') $ctx['registry']['models'][$i]['status'] = 'inactive';
        $results[] = ['id' => $m['id'], 'ok' => $probe['ok'], 'ms' => $probe['ms']];
    }
    tb_ai_save_registry($ctx['registry']); tb_ai_save_settings($ctx['settings']);
    $passed = 0; foreach ($results as $r) if ($r['ok']) $passed++;
    tb_json_out(['status' => 'success', 'tested' => count($results), 'passed' => $passed, 'results' => $results]);
}
if ($route === '/bot/ai/providers' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $id = preg_replace('/[^a-z0-9_-]/', '', strtolower(substr(trim((string) ($body['id'] ?? '')), 0, 40)));
    $name = substr(trim((string) ($body['name'] ?? '')), 0, 80);
    $baseUrl = rtrim(substr(trim((string) ($body['baseUrl'] ?? '')), 0, 200), '/');
    $keyEnv = preg_replace('/[^A-Z0-9_]/', '', strtoupper(substr(trim((string) ($body['keyEnv'] ?? '')), 0, 60)));
    $adapter = in_array(($body['adapter'] ?? 'openai'), ['openai', 'gemini', 'cloudflare', 'hf'], true) ? $body['adapter'] : 'openai';
    if ($id === '' || $name === '' || !preg_match('#^https?://#', $baseUrl) || $keyEnv === '') tb_json_out(['status' => 'error', 'error' => 'id, name, https baseUrl ও keyEnv দিন।'], 400);
    $ctx = tb_ai_gather();
    foreach ($ctx['providers'] as $p) if ($p['id'] === $id) tb_json_out(['status' => 'error', 'error' => 'এই id আগে থেকেই আছে।'], 409);
    $approved = [];
    if (isset($body['approvedFreeModels']) && is_array($body['approvedFreeModels'])) foreach ($body['approvedFreeModels'] as $x) { $x = substr(trim((string) $x), 0, 120); if ($x !== '') $approved[] = $x; }
    $np = ['id' => $id, 'name' => $name, 'adapter' => $adapter, 'baseUrl' => $baseUrl, 'keyEnv' => $keyEnv, 'modelsEndpoint' => substr(trim((string) ($body['modelsEndpoint'] ?? '/models')), 0, 120) ?: '/models', 'freeRule' => 'declared', 'approvedFreeModels' => $approved, 'limits' => ['perMinute' => 20, 'perDay' => 200], 'priority' => 50, 'enabled' => true, 'billingWarning' => true, 'extraHeaders' => [], 'note_bn' => 'অ্যাডমিন ফর্ম থেকে যোগ করা। শুধু অনুমোদিত ফ্রি মডেল ব্যবহার হবে।'];
    $st = $ctx['settings']; $st['extraProviders'][] = $np;
    $st['changeLog'][] = ['at' => tb_now_ms(), 'kind' => 'info', 'messageBn' => 'নতুন প্রোভাইডার যোগ: ' . $name . ' (' . $id . ')'];
    if (!tb_ai_save_settings($st)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ।'], 500);
    tb_json_out(['status' => 'success', 'provider' => $np]);
}
if (preg_match('#^/bot/ai/providers/([a-z0-9_-]+)/(toggle|priority)$#', $route, $am) && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $ctx = tb_ai_gather(); $pid = $am[1]; $action = $am[2];
    $p = null; foreach ($ctx['providers'] as $pp) if ($pp['id'] === $pid) { $p = $pp; break; }
    if (!$p) tb_json_out(['status' => 'error', 'error' => 'প্রোভাইডার নেই।'], 404);
    $st = $ctx['settings'];
    if (!isset($st['overrides'][$pid])) $st['overrides'][$pid] = [];
    if ($action === 'toggle') { $st['overrides'][$pid]['enabled'] = !$p['enabled']; $val = !$p['enabled']; }
    else { $body = tb_request_body(); $pr = max(1, min(99, (int) round((float) ($body['priority'] ?? $p['priority'])))); $st['overrides'][$pid]['priority'] = $pr; $val = $pr; }
    if (!tb_ai_save_settings($st)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ।'], 500);
    tb_json_out(['status' => 'success', 'id' => $pid, $action === 'toggle' ? 'enabled' : 'priority' => $val]);
}
if (preg_match('#^/bot/ai/providers/([a-z0-9_-]+)/test$#', $route, $tm) && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $ctx = tb_ai_gather(); $pid = $tm[1];
    $p = null; foreach ($ctx['providers'] as $pp) if ($pp['id'] === $pid) { $p = $pp; break; }
    if (!$p) tb_json_out(['status' => 'error', 'error' => 'প্রোভাইডার নেই।'], 404);
    if (count($ctx['keyMap'][$pid]) === 0) tb_json_out(['status' => 'success', 'id' => $pid, 'ok' => false, 'keyPresent' => false, 'modelsFound' => 0, 'active' => 0, 'detailBn' => 'key নেই — আগে key যুক্ত করুন।']);
    @set_time_limit(120);
    $modelsFound = 0; $active = 0; $ok = false;
    try {
        $r = tb_ai_run_discovery($ctx, $pid, 3);
        tb_ai_save_registry($r['registry']); tb_ai_save_settings($r['settings']);
        foreach ($r['registry']['models'] as $m) {
            if ($m['providerId'] === $pid && $m['removedAt'] == 0) { $modelsFound++; if ($m['status'] === 'active') $active++; }
        }
        $ok = $modelsFound > 0;
        $detailBn = $ok ? 'কাজ করছে — ' . $modelsFound . 'টি মডেল পাওয়া গেছে, ' . $active . 'টি সক্রিয়।' : 'key দিয়ে মডেল পাওয়া যায়নি — key ভুল বা প্রোভাইডার অনুপলব্ধ হতে পারে।';
    } catch (Exception $e) {
        $detailBn = 'পরীক্ষা করা যায়নি — নেটওয়ার্ক/প্রোভাইডার ত্রুটি।';
    }
    tb_json_out(['status' => 'success', 'id' => $pid, 'ok' => $ok, 'keyPresent' => true, 'modelsFound' => $modelsFound, 'active' => $active, 'detailBn' => $detailBn]);
}
if ($route === '/bot/ai/models/toggle' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body(); $id = substr(trim((string) ($body['id'] ?? '')), 0, 200);
    $ctx = tb_ai_gather(); $idx = -1;
    foreach ($ctx['registry']['models'] as $i => $m) if ($m['id'] === $id) { $idx = $i; break; }
    if ($idx < 0) tb_json_out(['status' => 'error', 'error' => 'মডেল নেই।'], 404);
    $st = $ctx['settings']; $enable = !isset($body['enabled']) || $body['enabled'] !== false;
    if (!$enable) { if (!in_array($id, $st['disabledModels'], true)) $st['disabledModels'][] = $id; }
    else {
        $st['disabledModels'] = array_values(array_filter($st['disabledModels'], function ($x) use ($id) { return $x !== $id; }));
        if ($ctx['registry']['models'][$idx]['status'] === 'inactive' && $ctx['registry']['models'][$idx]['removedAt'] == 0) $ctx['registry']['models'][$idx]['status'] = 'testing';
        if ($ctx['registry']['models'][$idx]['status'] === 'cooldown') { $ctx['registry']['models'][$idx]['cooldownUntil'] = 0; $ctx['registry']['models'][$idx]['failStreak'] = 0; $ctx['registry']['models'][$idx]['status'] = 'active'; }
    }
    tb_ai_save_settings($st); tb_ai_save_registry($ctx['registry']);
    tb_json_out(['status' => 'success', 'id' => $id, 'enabled' => $enable, 'modelStatus' => $ctx['registry']['models'][$idx]['status']]);
}
if ($route === '/bot/ai/history' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $s = tb_ai_load_settings();
    tb_json_out(['status' => 'success', 'changeLog' => array_slice(array_reverse($s['changeLog']), 0, 100)]);
}
if ($route === '/bot/chat' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $question = substr(trim((string) ($body['question'] ?? '')), 0, 2000);
    $pair = substr(trim((string) ($body['pair'] ?? '')), 0, 40);
    $tf = substr(trim((string) ($body['tf'] ?? '')), 0, 10);
    $modelId = substr(trim((string) ($body['modelId'] ?? '')), 0, 160);
    $research = isset($body['research']) && $body['research'] === true;
    if ($question === '') tb_json_out(['status' => 'error', 'error' => 'প্রশ্ন লিখুন।'], 400);
    if ($research && ($pair === '' || $tf === '')) tb_json_out(['status' => 'error', 'error' => 'রিসার্চের জন্য পেয়ার ও টাইমফ্রেম দিন।', 'disclaimer' => TB_BOT_DISCLAIMER], 400);
    if ($research) {
        $guard = tb_guard_load($TB_GUARD_FILE);
        if (!tb_rate_limit($guard, tb_client_ip(), 'research', 6)) { tb_store_save($TB_GUARD_FILE, $guard); tb_json_out(['status' => 'error', 'error' => 'অনেকগুলো রিসার্চ অনুরোধ। এক মিনিট অপেক্ষা করুন।', 'disclaimer' => TB_BOT_DISCLAIMER], 429); }
        tb_store_save($TB_GUARD_FILE, $guard);
    }
    $ctx = tb_ai_gather();
    $votes = tb_ai_load_votes();
    $ctx['elo'] = $votes['elo'];
    if ($modelId !== '') $ctx['preferModelId'] = $modelId;
    $knowledge = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    // ধাপ ৫: পেয়ার/টাইমফ্রেম দিলে আসল মার্কেট ডেটা এনে যাচাই করি (ডেমো নয়)।
    $marketSummary = null; $marketVerdict = null; $marketSource = null; $mctx = null;
    if ($pair !== '' && $tf !== '') {
        $mctx = tb_data_get_context($pair, $tf, $knowledge, tb_data_keys());
        $marketSummary = $mctx['summaryBn']; $marketVerdict = $mctx['verdict']; $marketSource = $mctx['chosen'];
    }
    $evidence = $research ? tb_data_research_evidence($mctx) : null;
    if ($research && !$evidence) tb_json_out(['status' => 'error', 'error' => 'ডেটা যাচাইযোগ্য নয় — রিসার্চ বন্ধ, এখন ট্রেড নয়।', 'marketVerdict' => $marketVerdict === 'OK' ? 'INVALID' : ($marketVerdict ?: 'NO_DATA'), 'marketSource' => $marketSource, 'disclaimer' => TB_BOT_DISCLAIMER], 422);
    $messages = tb_ai_build_chat($knowledge, $question, $pair, $tf, $marketSummary);
    if ($research) $messages = tb_ai_research_messages($messages);
    $result = tb_ai_run('analysis', $messages, $ctx);
    if (!$result['ok']) tb_json_out(['status' => 'error', 'error' => $result['error'], 'tried' => $result['tried'], 'disclaimer' => TB_BOT_DISCLAIMER]);
    $st = tb_ai_load_settings(); $st['lastSuccess'][$result['providerId']] = tb_now_ms(); tb_ai_save_settings($st);
    $second = isset($result['secondOpinion']) ? $result['secondOpinion'] : null;
    $answer = $result['text'];
    if ($second && empty($second['agree'])) $answer = 'মডেলগুলো একমত নয়, এখন ট্রেড নয়।' . "\n\n" . $result['text'];
    tb_json_out(['status' => 'success', 'answer' => $answer, 'providerId' => $result['providerId'], 'modelId' => $result['modelId'], 'secondOpinion' => $second, 'marketVerdict' => $marketVerdict, 'marketSource' => $marketSource, 'researchEvidence' => $evidence, 'disclaimer' => TB_BOT_DISCLAIMER]);
}

/* ---------- Arena: পাশাপাশি ২ মডেল তুলনা (ব্যাটল) ---------- */
if ($route === '/bot/ai/battle' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $guard = tb_guard_load($TB_GUARD_FILE);
    if (!tb_rate_limit($guard, tb_client_ip(), 'battle', 4)) {
        tb_store_save($TB_GUARD_FILE, $guard);
        tb_json_out(['status' => 'error', 'error' => 'অনেকগুলো তুলনা অনুরোধ। এক মিনিট অপেক্ষা করুন।'], 429);
    }
    tb_store_save($TB_GUARD_FILE, $guard);
    $body = tb_request_body();
    $question = substr(trim((string) ($body['question'] ?? '')), 0, 2000);
    $pair = substr(trim((string) ($body['pair'] ?? '')), 0, 40);
    $tf = substr(trim((string) ($body['tf'] ?? '')), 0, 10);
    $modelA = substr(trim((string) ($body['modelA'] ?? '')), 0, 160);
    $modelB = substr(trim((string) ($body['modelB'] ?? '')), 0, 160);
    if ($question === '') tb_json_out(['status' => 'error', 'error' => 'প্রশ্ন লিখুন।'], 400);
    if (($pair === '') !== ($tf === '')) tb_json_out(['status' => 'error', 'error' => 'মার্কেট তুলনার জন্য পেয়ার ও টাইমফ্রেম দুটোই দিন।'], 400);
    if ($modelA !== '' && $modelA === $modelB) tb_json_out(['status' => 'error', 'error' => 'দুটি ভিন্ন মডেল বেছে নিন।'], 400);
    $ctx = tb_ai_gather();
    $votes = tb_ai_load_votes();
    $knowledge = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    $marketSummary = null; $marketVerdict = null; $marketSource = null; $evidence = null;
    if ($pair !== '' && $tf !== '') {
        $mctx = tb_data_get_context($pair, $tf, $knowledge, tb_data_keys());
        $marketVerdict = $mctx['verdict']; $marketSource = $mctx['chosen'];
        // Cached quality ages; re-evaluate candles at request time.
        $now = tb_now_ms(); $evidence = tb_data_arena_evidence($mctx, $tf, $now);
        if (!$evidence)
            tb_json_out(['status' => 'error', 'error' => 'তাজা যাচাইযোগ্য মার্কেট ডেটা নেই — তুলনা বন্ধ, এখন ট্রেড নয়।', 'marketVerdict' => $marketVerdict === 'OK' ? 'INVALID' : $marketVerdict, 'marketSource' => $marketSource, 'disclaimer' => TB_BOT_DISCLAIMER], 422);
        $tfs = tb_data_tf(); $quality = tb_data_quality($mctx['candles'], $tfs[$tf]['ms'], $now);
        $pairCfg = tb_data_find_pair(tb_data_load_config($knowledge), $pair);
        $marketSummary = tb_data_build_summary($pair, $tf, $pairCfg, $mctx['status'], $quality, $mctx['candles']);
    }
    $messages = tb_ai_build_chat($knowledge, $question, $pair, $tf, $marketSummary);
    if ($evidence) $messages = tb_ai_research_messages($messages);
    $keyBool = [];
    foreach ($ctx['providers'] as $p) $keyBool[$p['id']] = count($ctx['keyMap'][$p['id']]) > 0;
    $ranked = tb_ai_rank('analysis', $ctx['registry'], $ctx['providers'], $ctx['usage'], tb_now_ms(), $keyBool, $ctx['settings']['disabledModels'], $votes['elo']);
    $rankedIds = array_map(function ($c) { return $c['model']['id']; }, $ranked);
    if (($modelA !== '' && !in_array($modelA, $rankedIds, true)) || ($modelB !== '' && !in_array($modelB, $rankedIds, true)))
        tb_json_out(['status' => 'error', 'error' => 'নির্বাচিত মডেল এখন উপলব্ধ নয়; মডেল রিফ্রেশ করুন।'], 422);
    // When only B is selected, auto-select a different A rather than silently replacing B.
    if ($modelA === '' && $modelB !== '') foreach ($rankedIds as $candidateId) if ($candidateId !== $modelB) { $modelA = $candidateId; break; }
    $pairPick = tb_ai_pick_battle_pair($ranked, $modelA, $modelB);
    if (count($pairPick) === 2 && (($modelA !== '' && $pairPick[0]['model']['id'] !== $modelA) || ($modelB !== '' && $pairPick[1]['model']['id'] !== $modelB)))
        tb_json_out(['status' => 'error', 'error' => 'নির্বাচিত দুটি ভিন্ন মডেল এখন পাওয়া যাচ্ছে না।'], 422);
    if (count($pairPick) < 2) tb_json_out(['status' => 'error', 'error' => 'তুলনার জন্য কমপক্ষে ২টি সক্রিয় ফ্রি মডেল দরকার (ভিন্ন প্রোভাইডার)। অ্যাডমিন প্যানেলে আরও key যোগ করে "সব পরীক্ষা করুন" চাপুন।', 'disclaimer' => TB_BOT_DISCLAIMER]);
    $pname = []; foreach ($ctx['providers'] as $p) $pname[$p['id']] = $p['name'];
    $sides = [];
    foreach ([$pairPick[0], $pairPick[1]] as $pick) {
        $sideCtx = $ctx;
        $sideCtx['settings']['secondOpinion'] = false;
        $sideCtx['onlyModelId'] = $pick['model']['id'];
        $r = tb_ai_run('analysis', $messages, $sideCtx);
        // Carry usage and circuit changes forward to the second side, including failures.
        if (isset($r['usage'])) $ctx['usage'] = $r['usage'];
        if (isset($r['registry'])) $ctx['registry'] = $r['registry'];
        $sides[] = ['providerId' => $pick['provider']['id'], 'providerName' => isset($pname[$pick['provider']['id']]) ? $pname[$pick['provider']['id']] : $pick['provider']['id'], 'modelId' => $pick['model']['id'], 'ok' => $r['ok'], 'answer' => $r['ok'] ? $r['text'] : '', 'error' => $r['ok'] ? null : $r['error']];
    }
    $st = tb_ai_load_settings();
    if ($sides[0]['ok']) $st['lastSuccess'][$sides[0]['providerId']] = tb_now_ms();
    if ($sides[1]['ok']) $st['lastSuccess'][$sides[1]['providerId']] = tb_now_ms();
    if ($sides[0]['ok'] || $sides[1]['ok']) tb_ai_save_settings($st);
    $battleId = bin2hex(random_bytes(24));
    $canVote = false;
    if ($sides[0]['ok'] && $sides[1]['ok']) {
        $receipt = tb_ai_arena_transaction(tb_ai_votes_file(), 'issue', $battleId, $s['token'], $sides[0]['modelId'], $sides[1]['modelId'], '', tb_now_ms());
        $canVote = $receipt['ok'];
    }
    tb_json_out(['status' => 'success', 'battleId' => $battleId, 'a' => $sides[0], 'b' => $sides[1], 'marketVerdict' => $marketVerdict, 'marketSource' => $marketSource, 'marketEvidence' => $evidence, 'canVote' => $canVote, 'disclaimer' => TB_BOT_DISCLAIMER]);
}

/* ---------- Arena: ভোট → Elo আপডেট ---------- */
if ($route === '/bot/ai/vote' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $a = substr(trim((string) ($body['a'] ?? '')), 0, 160);
    $b = substr(trim((string) ($body['b'] ?? '')), 0, 160);
    $winner = substr(trim((string) ($body['winner'] ?? '')), 0, 4);
    if ($a === '' || $b === '' || $a === $b) tb_json_out(['status' => 'error', 'error' => 'দুটি ভিন্ন মডেল আইডি দরকার।'], 400);
    if (!in_array($winner, ['a', 'b', 'tie'], true)) tb_json_out(['status' => 'error', 'error' => 'winner অবশ্যই a, b বা tie হতে হবে।'], 400);
    $ctx = tb_ai_gather();
    $byId = []; foreach ($ctx['registry']['models'] as $m) $byId[$m['id']] = $m;
    if (!isset($byId[$a]) || !isset($byId[$b]) || $byId[$a]['status'] !== 'active' || $byId[$b]['status'] !== 'active' || $byId[$a]['removedAt'] != 0 || $byId[$b]['removedAt'] != 0) {
        tb_json_out(['status' => 'error', 'error' => 'মডেল দুটি সক্রিয় ফ্রি তালিকায় নেই।'], 400);
    }
    $battleId = substr(trim((string) ($body['battleId'] ?? '')), 0, 80);
    $transaction = tb_ai_arena_transaction(tb_ai_votes_file(), 'vote', $battleId, $s['token'], $a, $b, $winner, tb_now_ms());
    if (!$transaction['ok']) tb_json_out(['status' => 'error', 'error' => $transaction['error'] === 'storage' ? 'ভোট সংরক্ষণ করা যায়নি।' : 'তুলনার ভোট অনুপস্থিত, মেয়াদোত্তীর্ণ বা ইতিমধ্যে দেওয়া হয়েছে।'], $transaction['error'] === 'storage' ? 500 : 409);
    $votes = $transaction['store'];
    tb_json_out(['status' => 'success', 'votes' => $votes['votes'], 'leaderboard' => tb_ai_leaderboard($votes, $ctx['registry']), 'disclaimer' => TB_BOT_DISCLAIMER]);
}

/* ---------- Arena: leaderboard ---------- */
if ($route === '/bot/ai/leaderboard' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $ctx = tb_ai_gather();
    $votes = tb_ai_load_votes();
    $pname = []; foreach ($ctx['providers'] as $p) $pname[$p['id']] = $p['name'];
    $rows = tb_ai_leaderboard($votes, $ctx['registry']);
    foreach ($rows as &$row) $row['providerName'] = isset($pname[$row['providerId']]) ? $pname[$row['providerId']] : $row['providerId'];
    unset($row);
    tb_json_out(['status' => 'success', 'totalVotes' => $votes['votes'], 'leaderboard' => $rows]);
}

/* ---------- ধাপ ৫: মার্কেট ডেটা (শুধু আসল — ডেমো নয়) ---------- */
if ($route === '/bot/data/config' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $config = tb_data_load_config(tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE));
    $keys = tb_data_keys();
    $symbols = []; foreach ($config['pairs'] as $p) $symbols[] = $p['symbol'];
    tb_json_out(['status' => 'success', 'sources' => $config['sources'], 'cacheMinutes' => $config['cacheMinutes'], 'crossCheck' => $config['crossCheck'], 'pairs' => $symbols, 'timeframes' => array_keys(tb_data_tf()), 'keyPresent' => ['twelvedata' => $keys['twelvedata'] !== '', 'alphavantage' => $keys['alphavantage'] !== '', 'tiingo' => $keys['tiingo'] !== '', 'polygon' => $keys['polygon'] !== '', 'yahoo' => true], 'keySource' => array_merge(tb_data_key_sources(), ['yahoo' => 'none']), 'noteBn' => 'সোর্স/পেয়ার বাাতে নলেজ প্যানেলে sources/pairs ধরনের JSON এন্ট্রি যোগ করুন। শুধু আসল ডেটা ব্যবহার হয় — ডেমো নয়।']);
}

/* প্যানেল থেকে মার্কেট-ডাটা key সংযোগ (AI key-র মতোই সুরক্ষিত স্টোরে)। */
if ($route === '/bot/data/keys' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $source = strtolower(trim((string) ($body['source'] ?? '')));
    if (!in_array($source, ['twelvedata', 'alphavantage', 'tiingo', 'polygon'], true)) tb_json_out(['status' => 'error', 'error' => 'সোর্স বাছাই করুন (twelvedata / alphavantage / tiingo / polygon)।'], 400);
    $key = trim((string) ($body['key'] ?? ''));
    if (strlen($key) > 500) tb_json_out(['status' => 'error', 'error' => 'key অনেক বড় (সর্বোচ্চ ৫০০ অক্ষর)।'], 400);
    if ($key === '' || preg_match('/\s/', str_replace(',', '', $key))) tb_json_out(['status' => 'error', 'error' => 'সঠিক key দিন (কমা ছাড়া ফাঁক/নতুন লাইন থাকবে না)।'], 400);
    if (!tb_ai_set_key($source, $key)) tb_json_out(['status' => 'error', 'error' => 'key সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    $cacheFile = tb_data_cache_file(); if (file_exists($cacheFile)) @unlink($cacheFile);
    tb_json_out(['status' => 'success', 'source' => $source, 'keyPresent' => true, 'keySource' => 'panel']);
}

if ($route === '/bot/data/keys/remove' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $source = strtolower(trim((string) ($body['source'] ?? '')));
    if (!in_array($source, ['twelvedata', 'alphavantage', 'tiingo', 'polygon'], true)) tb_json_out(['status' => 'error', 'error' => 'সোর্স বাছাই করুন।'], 400);
    if (!tb_ai_remove_key($source)) tb_json_out(['status' => 'error', 'error' => 'মুছে ফেলা ব্যর্থ হয়েছে।'], 500);
    $cacheFile = tb_data_cache_file(); if (file_exists($cacheFile)) @unlink($cacheFile);
    $keys = tb_data_keys(); $srcs = tb_data_key_sources();
    tb_json_out(['status' => 'success', 'source' => $source, 'keyPresent' => $keys[$source] !== '', 'keySource' => $srcs[$source]]);
}

if ($route === '/bot/data/quote' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $pair = trim((string) ($_GET['pair'] ?? ''));
    $tf = trim((string) ($_GET['tf'] ?? ''));
    if ($pair === '' || $tf === '') tb_json_out(['status' => 'error', 'error' => 'pair ও tf দিন।'], 400);
    $force = (($_GET['force'] ?? '') === '1');
    $ctx = tb_data_get_context($pair, $tf, tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE), tb_data_keys(), $force);
    tb_json_out(['status' => 'success', 'pair' => $ctx['pair'], 'tf' => $ctx['tf'], 'ok' => $ctx['ok'], 'verdict' => $ctx['verdict'], 'chosen' => $ctx['chosen'], 'cached' => $ctx['cached'], 'fetchedAt' => $ctx['fetchedAt'], 'quality' => $ctx['quality'], 'sources' => $ctx['status']['sources'], 'messagesBn' => $ctx['status']['messagesBn'], 'summaryBn' => $ctx['summaryBn'], 'lastClose' => count($ctx['candles']) ? $ctx['candles'][count($ctx['candles']) - 1]['close'] : null, 'bars' => count($ctx['candles'])]);
}

if ($route === '/bot/data/refresh' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $cacheFile = tb_data_cache_file();
    if (file_exists($cacheFile)) @unlink($cacheFile);
    $body = tb_request_body();
    $pair = trim((string) ($body['pair'] ?? ''));
    $tf = trim((string) ($body['tf'] ?? ''));
    if ($pair !== '' && $tf !== '') {
        $ctx = tb_data_get_context($pair, $tf, tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE), tb_data_keys(), true);
        tb_json_out(['status' => 'success', 'cleared' => true, 'pair' => $ctx['pair'], 'tf' => $ctx['tf'], 'ok' => $ctx['ok'], 'verdict' => $ctx['verdict'], 'chosen' => $ctx['chosen'], 'messagesBn' => $ctx['status']['messagesBn']]);
    }
    tb_json_out(['status' => 'success', 'cleared' => true]);
}

if ($route === '/bot/data/test' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $source = strtolower(trim((string) ($_GET['source'] ?? '')));
    if (!in_array($source, ['yahoo', 'twelvedata', 'alphavantage', 'tiingo', 'polygon'], true)) tb_json_out(['status' => 'error', 'error' => 'সোর্স বাছাই করুন (yahoo / twelvedata / alphavantage / tiingo / polygon)।'], 400);
    $keys = tb_data_keys();
    $key = isset($keys[$source]) ? $keys[$source] : '';
    $result = tb_data_test_source($source, $key, tb_now_ms());
    tb_json_out(array_merge(['status' => 'success'], $result));
}

/* ---------- §৮: সাজেশন (রুল-ম্যাচ স্কোর — win% নয়) ---------- */
if ($route === '/bot/suggest/defaults' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    tb_json_out(['status' => 'success', 'defaults' => tb_suggest_defaults(), 'footerBn' => TB_SUGGEST_FOOTER_BN, 'noteBn' => 'স্কোর = নিয়ম মেলার অনুপাত (win% নয়)। লট/RR প্রোগ্রাম হিসাব করে। থ্রেশহোল্ড ডিফল্ট ৮০%।']);
}

if ($route === '/bot/suggest' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $tf = strtolower(trim((string) ($body['tf'] ?? '1h')));
    $tfs = tb_timeframes();
    if (!isset($tfs[$tf])) tb_json_out(['status' => 'error', 'error' => 'সঠিক টাইমফ্রেম দিন (5m/15m/1h/4h/1d)।'], 400);
    $settings = tb_suggest_normalize(isset($body['settings']) ? $body['settings'] : []);
    $pairs = isset($body['pairs']) && is_array($body['pairs']) ? array_slice($body['pairs'], 0, 40) : null;
    $osb = isset($body['openSameBase']) && is_array($body['openSameBase']) ? $body['openSameBase'] : [];
    $result = tb_suggest_scan($tf, $settings, $pairs, $osb, (int) ($body['tradesToday'] ?? 0), (int) ($body['tradesWeek'] ?? 0), (int) ($body['lossStreak'] ?? 0), $TB_CACHE_FILE, $TB_HISTORY_FILE, $TB_LEARNING_FILE);
    tb_json_out(['status' => 'success', 'cards' => $result['cards'], 'rejected' => $result['rejected'], 'scanned' => $result['scanned'], 'tf' => $result['tf'], 'settings' => $settings, 'disclaimer' => TB_SUGGEST_FOOTER_BN]);
}

/* ===================================================================== */
/*  §৮ জার্নাল + পারফরম্যান্স                                              */
/* ===================================================================== */
if ($route === '/bot/journal' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $entries = tb_journal_load();
    usort($entries, function ($a, $b) { return $b['at'] <=> $a['at']; });
    tb_json_out(['status' => 'success', 'count' => count($entries), 'entries' => $entries]);
}

if ($route === '/bot/journal' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $v = tb_journal_validate(tb_request_body());
    if (!$v['ok']) tb_json_out(['status' => 'error', 'error' => $v['error']], 400);
    $entries = tb_journal_load();
    $entry = array_merge(['id' => tb_journal_new_id()], $v['value'], ['at' => tb_now_ms()]);
    $entries[] = $entry;
    if (!tb_journal_save($entries)) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'entry' => $entry]);
}

if (preg_match('#^/bot/journal/([A-Za-z0-9_]+)$#', $route, $jm) && $method === 'DELETE') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $entries = tb_journal_load();
    $next = array_values(array_filter($entries, function ($e) use ($jm) { return $e['id'] !== $jm[1]; }));
    if (count($next) === count($entries)) tb_json_out(['status' => 'error', 'error' => 'এন্ট্রি পাওয়া যায়নি।'], 404);
    if (!tb_journal_save($next)) tb_json_out(['status' => 'error', 'error' => 'মুছে ফেলা ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'removed' => count($entries) - count($next)]);
}

if ($route === '/bot/journal/performance' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $cost = isset($_GET['cost']) && is_numeric($_GET['cost']) ? (float) $_GET['cost'] : 0;
    tb_json_out(['status' => 'success', 'report' => tb_journal_performance(tb_journal_load(), $cost)]);
}

/* ===================================================================== */
/*  §৯ বাল্ক ইম্পোর্ট                                                       */
/* ===================================================================== */
if ($route === '/bot/import/discover' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $blogsFile = __DIR__ . '/blogs-data.json';
    $blogs = file_exists($blogsFile) ? json_decode((string) @file_get_contents($blogsFile), true) : [];
    $items = tb_import_discover(is_array($blogs) ? $blogs : []);
    $out = [];
    foreach ($items as $i) $out[] = ['key' => $i['key'], 'title' => $i['title'], 'body' => $i['body'], 'type' => $i['type'], 'source' => $i['source'], 'link' => $i['link'], 'chars' => $i['chars'], 'excerpt' => tb_import_substr($i['body'], 0, 160)];
    tb_json_out(['status' => 'success', 'count' => count($out), 'items' => $out]);
}

if ($route === '/bot/import/preview' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $r = tb_import_preview((string) ($body['text'] ?? ''));
    tb_json_out(array_merge(['status' => 'success'], $r));
}

if ($route === '/bot/import' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $items = isset($body['items']) ? $body['items'] : null;
    if (!is_array($items)) tb_json_out(['status' => 'error', 'error' => 'items অ্যারে দিন।'], 400);
    $source = substr((string) ($body['source'] ?? 'bulk-import'), 0, 60);
    $existing = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    $report = tb_import_build_batch(array_slice($items, 0, 500), $existing, $source, tb_now_ms());
    if ($report['imported'] > 0 && !tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, array_merge($existing, $report['entries']))) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'batchId' => $report['batchId'], 'imported' => $report['imported'], 'skipped' => $report['skipped'], 'duplicates' => $report['duplicates'], 'sensitiveRemoved' => $report['sensitiveRemoved'], 'sensitiveNoteBn' => $report['sensitiveNoteBn'], 'count' => count($existing) + $report['imported']]);
}

if ($route === '/bot/import/undo' && $method === 'POST') {
    list($s, $sessions) = tb_require_admin($TB_SESSIONS_FILE); tb_require_csrf($s);
    $body = tb_request_body();
    $batchId = substr((string) ($body['batchId'] ?? ''), 0, 60);
    if ($batchId === '') tb_json_out(['status' => 'error', 'error' => 'batchId দিন।'], 400);
    $existing = tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE);
    $r = tb_import_undo($existing, $batchId);
    if ($r['removed'] > 0 && !tb_bot_save_knowledge($TB_BOT_KNOWLEDGE_FILE, $r['entries'])) tb_json_out(['status' => 'error', 'error' => 'সংরক্ষণ ব্যর্থ হয়েছে।'], 500);
    tb_json_out(['status' => 'success', 'removed' => $r['removed'], 'count' => count($r['entries'])]);
}

if ($route === '/bot/import/test' && $method === 'GET') {
    tb_require_admin($TB_SESSIONS_FILE);
    $qa = tb_import_test(tb_bot_load_knowledge($TB_BOT_KNOWLEDGE_FILE));
    tb_json_out(['status' => 'success', 'count' => count($qa), 'questions' => $qa]);
}

tb_json_out(['status' => 'error', 'error' => 'Not found'], 404);

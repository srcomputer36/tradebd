<?php
/**
 * Tradebd — Deployment Health Check (standalone, no engine dependency).
 *
 * ডিপ্লয়ের পর লগইন/বিশ্লেষণ কাজ না করলে এই পেজটি ব্রাউজারে খুলুন:
 *   https://আপনার-ডোমেইন/api-analysis-health.php
 * এটি PHP সংস্করণ, এক্সটেনশন, প্রয়োজনীয় ফাইল, লেখার অনুমতি এবং
 * .htaccess রিরাইট আসলে কাজ করছে কি না — সব পরীক্ষা করে বাংলায় দেখায়।
 * কোনো পাসওয়ার্ড/টোকেন দেখায় না। কাজ শেষে ফাইলটি মুছে ফেলা ভালো।
 */
header('Content-Type: text/html; charset=utf-8');
header('X-Robots-Tag: noindex, nofollow');
header('Cache-Control: no-store');

$dir = __DIR__;
$checks = [];
$add = function ($ok, $title, $detail, $fix = '') use (&$checks) {
    $checks[] = ['ok' => (bool) $ok, 'title' => $title, 'detail' => $detail, 'fix' => $fix];
};

/* 1) PHP version */
$ver = PHP_VERSION;
$add(PHP_VERSION_ID >= 70400, 'PHP সংস্করণ: ' . $ver,
    PHP_VERSION_ID >= 80100 ? 'চমৎকার (8.1+)।' : (PHP_VERSION_ID >= 70400 ? 'চলবে, তবে 8.1+ ভালো।' : 'খুব পুরোনো — 7.4+ দরকার।'),
    PHP_VERSION_ID >= 70400 ? '' : 'cPanel → Select PHP Version → 8.1 বা তার বেশি বাছুন।');

/* 2) Required extensions */
foreach (['json' => 'JSON', 'mbstring' => 'mbstring (বাংলা লেখা)', 'curl' => 'cURL (মার্কেট ডেটা)', 'openssl' => 'OpenSSL (নিরাপত্তা)'] as $ext => $label) {
    $has = extension_loaded($ext);
    $add($has, 'এক্সটেনশন: ' . $label, $has ? 'চালু আছে।' : 'বন্ধ আছে।',
        $has ? '' : 'cPanel → Select PHP Version → Extensions → ' . $ext . ' চালু করুন।');
}

/* 3) Required functions */
$needFns = ['password_hash', 'password_verify', 'random_bytes', 'hash_equals'];
$missingFns = array_values(array_filter($needFns, function ($f) { return !function_exists($f); }));
$add(count($missingFns) === 0, 'নিরাপত্তা ফাংশন', count($missingFns) === 0 ? 'সব আছে।' : 'নেই: ' . implode(', ', $missingFns),
    count($missingFns) === 0 ? '' : 'হোস্টিং সাপোর্টকে বলুন এই ফাংশনগুলো চালু করতে।');

/* 4) Required files present */
foreach (['api-analysis.php', 'analysis-engine.php', 'forex-bot-engine.php', 'api-blogs.php'] as $f) {
    $has = is_file($dir . '/' . $f);
    $add($has, 'ফাইল: ' . $f, $has ? 'আছে।' : 'নেই!',
        $has ? '' : 'পুরো ZIP আবার আপলোড করে সব ফাইল Extract করুন।');
}

/* 5) .htaccess present + contains the API rewrite */
$ht = is_file($dir . '/.htaccess') ? @file_get_contents($dir . '/.htaccess') : '';
$add($ht !== '', '.htaccess ফাইল', $ht !== '' ? 'আছে।' : 'নেই — লুকানো ফাইলটি আপলোড হয়নি!',
    $ht !== '' ? '' : 'ZIP-এর .htaccess ফাইলটি public_html-এ আছে কি না দেখুন (File Manager → Settings → Show Hidden Files)।');
$hasRewrite = strpos($ht, 'api/analysis') !== false && strpos($ht, 'api-analysis.php') !== false;
$add($hasRewrite, '.htaccess-এ API রিরাইট নিয়ম', $hasRewrite ? 'আছে।' : 'নেই — পুরোনো .htaccess হতে পারে!',
    $hasRewrite ? '' : 'নতুন ZIP-এর .htaccess দিয়ে পুরোনোটি বদলান (Overwrite)।');

/* 6) Storage writable */
$writable = is_writable($dir);
$add($writable, 'ফোল্ডারে লেখার অনুমতি', $writable ? 'আছে (নলেজ/সেশন জমা হবে)।' : 'নেই — লগইন/নলেজ জমা হবে না!',
    $writable ? '' : 'public_html ফোল্ডারের permission 755 এবং ফাইল 644 করুন; মালিকানা ঠিক করুন।');

/* 7) Live rewrite self-test: does /api/analysis/auth/status return JSON? */
// Never construct a server-side URL from the client-controlled Host header.
// This installation's canonical host is fixed; an alternate domain may need a manual rewrite check.
$testUrl = 'https://tradebd.online/api/analysis/auth/status';
$liveOk = false; $liveDetail = 'পরীক্ষা করা যায়নি (cURL নেই)।'; $liveFix = '';
if (function_exists('curl_init')) {
    $ch = curl_init($testUrl);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 12, CURLOPT_FOLLOWLOCATION => false, CURLOPT_SSL_VERIFYPEER => true]);
    $body = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $ctype = (string) curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    $err = curl_error($ch);
    curl_close($ch);
    $isJson = $body !== false && json_decode($body, true) !== null;
    $liveOk = $code === 200 && $isJson;
    if ($err !== '') { $liveDetail = 'সংযোগ ত্রুটি: ' . $err; $liveFix = 'ডোমেইন/SSL ঠিক আছে কি না দেখুন।'; }
    elseif ($liveOk) { $liveDetail = 'HTTP 200 + JSON — API ঠিকঠাক পৌঁছাচ্ছে।'; }
    else {
        $liveDetail = 'HTTP ' . $code . ' (' . ($ctype ?: 'অজানা ধরন') . ') — ' . ($isJson ? 'JSON' : 'JSON নয় (সম্ভবত HTML পেজ)') . '।';
        if ($code === 404 || !$isJson) $liveFix = '.htaccess রিরাইট কাজ করছে না। নতুন .htaccess আপলোড করুন; mod_rewrite চালু আছে কি না হোস্টকে জিজ্ঞাসা করুন। সাময়িকভাবে api-analysis.php?route=/auth/status সরাসরি খুলে দেখুন।';
        elseif ($code >= 500) $liveFix = 'PHP ত্রুটি। উপরের এক্সটেনশন/ফাইল চেকগুলো ঠিক করুন।';
    }
}
$add($liveOk, 'লাইভ API পরীক্ষা (tradebd.online)', $liveDetail . ' শুধু tradebd.online পরীক্ষা করা হয়; অন্য ডোমেইনের রিরাইট আলাদাভাবে পরীক্ষা করুন।', $liveFix);

/* 8) Admin password source (informational only, never reveals the value) */
$envPw = getenv('ANALYSIS_ADMIN_PASSWORD');
$hashFile = is_file($dir . '/.tradebd-admin-hash.php');
$add(true, 'অ্যাডমিন পাসওয়ার্ড উৎস',
    ($envPw !== false && $envPw !== '') ? '.env / সার্ভার এনভায়রনমেন্ট থেকে।' : ($hashFile ? 'ব্লগ পাসওয়ার্ড ফাইল থেকে (শেয়ার্ড)।' : 'ডিফল্ট পাসওয়ার্ড চালু আছে।'),
    '');

/* Output */
if (isset($_GET['format']) && $_GET['format'] === 'json') {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['status' => 'success', 'checks' => $checks], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
$allOk = true;
foreach ($checks as $c) { if (!$c['ok']) { $allOk = false; break; } }
?>
<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Tradebd — সার্ভার স্বাস্থ্য পরীক্ষা</title>
<style>
 body{background:#000;color:#e5e7eb;font-family:system-ui,'Noto Sans Bengali',sans-serif;margin:0;padding:24px;line-height:1.6}
 .wrap{max-width:820px;margin:0 auto}
 h1{color:#22d3ee;font-size:1.5rem} .sub{color:#9ca3af;margin-bottom:20px}
 .card{border:1px solid #1f2937;border-radius:12px;padding:14px 16px;margin-bottom:12px;background:#0a0a0a}
 .ok{border-left:4px solid #10b981} .bad{border-left:4px solid #ef4444}
 .t{font-weight:700} .ok .t{color:#34d399} .bad .t{color:#f87171}
 .d{color:#d1d5db;font-size:.95rem} .fix{color:#fbbf24;font-size:.9rem;margin-top:6px}
 .banner{padding:14px 16px;border-radius:12px;margin-bottom:20px;font-weight:700}
 .banner.good{background:#052e2b;color:#34d399;border:1px solid #10b981}
 .banner.warn{background:#2e1065;color:#fbbf24;border:1px solid #7c3aed}
 code{background:#111827;padding:2px 6px;border-radius:6px;color:#22d3ee;font-size:.85rem}
 .foot{color:#6b7280;font-size:.85rem;margin-top:24px}
</style></head><body><div class="wrap">
<h1>🩺 Tradebd — সার্ভার স্বাস্থ্য পরীক্ষা</h1>
<div class="sub">ডিপ্লয়ের পর লগইন কাজ না করলে নিচের লাল চেকগুলো ঠিক করুন। কোনো পাসওয়ার্ড এখানে দেখায় না।</div>
<div class="banner <?php echo $allOk ? 'good' : 'warn'; ?>">
 <?php echo $allOk ? '✅ সব পরীক্ষা পাস — API কাজ করার কথা। এখন লগইন করে দেখুন।' : '⚠️ কিছু সমস্যা পাওয়া গেছে — নিচের লাল আইটেমগুলোর সমাধান করুন।'; ?>
</div>
<?php foreach ($checks as $c): ?>
 <div class="card <?php echo $c['ok'] ? 'ok' : 'bad'; ?>">
  <div class="t"><?php echo $c['ok'] ? '✅' : '❌'; ?> <?php echo htmlspecialchars($c['title'], ENT_QUOTES, 'UTF-8'); ?></div>
  <div class="d"><?php echo htmlspecialchars($c['detail'], ENT_QUOTES, 'UTF-8'); ?></div>
  <?php if (!$c['ok'] && $c['fix'] !== ''): ?><div class="fix">🔧 <?php echo htmlspecialchars($c['fix'], ENT_QUOTES, 'UTF-8'); ?></div><?php endif; ?>
 </div>
<?php endforeach; ?>
<div class="foot">
 সরাসরি API পরীক্ষা: <code>/api-analysis.php?route=/auth/status</code> (রিরাইট ছাড়াই কাজ করে)।<br>
 সমস্যা ঠিক হলে নিরাপত্তার জন্য এই <code>api-analysis-health.php</code> ফাইলটি মুছে ফেলুন।<br>
 এটি আর্থিক পরামর্শ নয়; আগে ডেমো অ্যাকাউন্টে পরীক্ষা করুন।
</div>
</div></body></html>

<?php
/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট বাল্ক ইম্পোর্ট (PHP, §৯)
 * ============================================================================
 *  server-forex-import.ts-এর হুবহু PHP সংস্করণ। সাইট-ডেটা ডিসকভারি, paste-split,
 *  auto type, সংবেদনশীল তথ্য বাদ, ডুপ্লিকেট বাদ, ব্যাচ-undo, নলেজ পরীক্ষা (৫ প্রশ্ন)।
 * ============================================================================
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

define('TB_IMPORT_SENSITIVE_NOTE_BN', 'সংবেদনশীল তথ্য বাদ দেওয়া হয়েছে');

// Bengali-নিরাপদ দৈর্ঘ্য/কাটা (mbstring থাকলে), JS .length/.slice-র সাথে মেলে।
function tb_import_strlen($s) { return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s); }
function tb_import_substr($s, $start, $len = null) {
    if (function_exists('mb_substr')) return $len === null ? mb_substr($s, $start, null, 'UTF-8') : mb_substr($s, $start, $len, 'UTF-8');
    return $len === null ? substr($s, $start) : substr($s, $start, $len);
}

// সংবেদনশীল-তথ্য ফিল্টার এখন শেয়ার্ড (forex-bot-engine.php-এর tb_bot_sanitize)।
// আগের নামগুলো রাখা হয়েছে (টেস্ট/কলাররা এগুলো ব্যবহার করে) — ভেতরে একই ইঞ্জিন।
if (!function_exists('tb_import_sensitive_patterns')) {
    function tb_import_sensitive_patterns() { return tb_bot_sensitive_patterns(); }
}
if (!function_exists('tb_import_sanitize')) {
    function tb_import_sanitize($text) { return tb_bot_sanitize($text); }
}

function tb_import_auto_type($title, $body) {
    $hay = strtolower($title . ' ' . $body);
    if (preg_match('/youtube|youtu\.be|ভিডিও|video|transcript|ট্রান্সক্রিপ্ট/iu', $hay)) return 'video';
    if (preg_match('/strategy|স্ট্র্যাটেজি|কৌশল|নিয়ম|entry|stop[- ]?loss|স্টপ[- ]?লস|ব্রেকআউট|breakout|সেটআপ|setup/iu', $hay)) return 'strategy';
    if (preg_match('/ডেটা|data|সোর্স|source|ফিড|feed|পিপ|pip value/iu', $hay)) return 'data-note';
    return 'article';
}

/** বাল্ক পেস্ট প্রিভিউ — প্রতিটি chunk বৈধ কি না (willSkip) + সংবেদনশীল গণনা। */
function tb_import_preview($text) {
    $chunks = tb_import_split(tb_import_substr((string) $text, 0, 200000));
    $sensitive = 0; $willSkip = 0; $items = [];
    foreach ($chunks as $c) {
        $cl = tb_import_sanitize($c['body']); $sensitive += $cl['removedCount'];
        $ct = tb_import_sanitize($c['title']);
        $v = tb_bot_validate_entry(['type' => $c['type'], 'title' => $ct['text'], 'body' => $cl['text']]);
        $ok = !empty($v['ok']);
        if (!$ok) $willSkip++;
        $items[] = ['title' => $c['title'], 'type' => $c['type'], 'chars' => tb_import_strlen($c['body']), 'excerpt' => tb_import_substr($cl['text'], 0, 160), 'valid' => $ok];
    }
    return ['count' => count($items), 'items' => $items, 'sensitiveRemoved' => $sensitive, 'sensitiveNoteBn' => $sensitive > 0 ? TB_IMPORT_SENSITIVE_NOTE_BN : null, 'willSkip' => $willSkip];
}

function tb_import_split($text) {
    $parts = preg_split('/^\s*---\s*$/m', (string) $text);
    $out = [];
    foreach ($parts as $part) {
        $trimmed = trim($part);
        if ($trimmed === '') continue;
        $nl = strpos($trimmed, "\n");
        $title = trim(tb_import_substr($nl !== false ? substr($trimmed, 0, $nl) : $trimmed, 0, 200));
        $body = $nl !== false ? trim(substr($trimmed, $nl + 1)) : '';
        if ($title === '') continue;
        $out[] = ['title' => $title, 'body' => $body, 'type' => tb_import_auto_type($title, $body)];
    }
    return $out;
}

function tb_import_strip_html($html) {
    $h = (string) $html;
    $h = preg_replace('/<script[\s\S]*?<\/script>/i', ' ', $h);
    $h = preg_replace('/<style[\s\S]*?<\/style>/i', ' ', $h);
    $h = preg_replace('/<[^>]+>/', ' ', $h);
    $h = str_replace(['&nbsp;', '&amp;', '&lt;', '&gt;'], [' ', '&', '<', '>'], $h);
    $h = preg_replace('/\s+/', ' ', $h);
    return trim($h);
}

function tb_import_discover($blogs) {
    $out = [];
    if (!is_array($blogs)) $blogs = [];
    foreach ($blogs as $b) {
        if (!is_array($b)) continue;
        $title = trim((string) ($b['titleBn'] ?? $b['titleEn'] ?? $b['title'] ?? ''));
        $rawBody = (string) ($b['contentBn'] ?? $b['contentEn'] ?? $b['content'] ?? $b['body'] ?? '');
        $body = tb_import_substr(tb_import_strip_html($rawBody), 0, 50000);
        if ($title === '' || $body === '') continue;
        $slug = trim((string) ($b['slug'] ?? $b['id'] ?? ''));
        $out[] = ['key' => $slug !== '' ? $slug : $title, 'title' => tb_import_substr($title, 0, 200), 'body' => $body, 'type' => tb_import_auto_type($title, $body), 'source' => 'site-blog', 'link' => $slug !== '' ? 'https://tradebd.online/blog/' . $slug : '', 'chars' => tb_import_strlen($body)];
    }
    return $out;
}

function tb_import_is_dup($entries, $title, $body) {
    $t = strtolower(trim($title)); $b = trim($body);
    foreach ($entries as $e) if (strtolower(trim($e['title'])) === $t && trim($e['body']) === $b) return true;
    return false;
}

function tb_import_build_batch($items, $existing, $source, $now) {
    $batchId = 'batch_' . bin2hex(random_bytes(6));
    $added = []; $pool = $existing;
    $imported = 0; $skipped = 0; $duplicates = 0; $sensitiveRemoved = 0;
    if (!is_array($items)) $items = [];
    foreach ($items as $item) {
        if (!is_array($item)) $item = [];
        $cleanTitle = tb_import_sanitize((string) ($item['title'] ?? ''));
        $cleanBody = tb_import_sanitize((string) ($item['body'] ?? ''));
        $sensitiveRemoved += $cleanTitle['removedCount'] + $cleanBody['removedCount'];
        $raw = ['type' => $item['type'] ?? tb_import_auto_type($cleanTitle['text'], $cleanBody['text']), 'title' => $cleanTitle['text'], 'body' => $cleanBody['text'], 'link' => substr((string) ($item['link'] ?? ''), 0, 500), 'tags' => isset($item['tags']) && is_array($item['tags']) ? $item['tags'] : [], 'source' => $source];
        $v = tb_bot_validate_entry($raw);
        if (empty($v['ok'])) { $skipped++; continue; }
        $val = $v['value'];
        if (tb_import_is_dup($pool, $val['title'], $val['body'])) { $duplicates++; continue; }
        $entry = array_merge(['id' => tb_bot_new_id()], $val, ['createdAt' => $now, 'updatedAt' => $now, 'batchId' => $batchId]);
        $added[] = $entry; $pool[] = $entry; $imported++;
    }
    return ['entries' => $added, 'batchId' => $batchId, 'imported' => $imported, 'skipped' => $skipped, 'duplicates' => $duplicates, 'sensitiveRemoved' => $sensitiveRemoved, 'sensitiveNoteBn' => $sensitiveRemoved > 0 ? TB_IMPORT_SENSITIVE_NOTE_BN : null];
}

function tb_import_undo($entries, $batchId) {
    $next = array_values(array_filter($entries, function ($e) use ($batchId) { return ($e['batchId'] ?? null) !== $batchId; }));
    return ['entries' => $next, 'removed' => count($entries) - count($next)];
}

function tb_import_test($knowledge) {
    $enabled = array_values(array_filter($knowledge, function ($k) { return !empty($k['enabled']); }));
    $rank = function ($k) { return $k['type'] === 'system-rules' ? 0 : ($k['type'] === 'strategy' ? 1 : 2); };
    usort($enabled, function ($a, $b) use ($rank) { return ($rank($a) - $rank($b)) ?: ($b['updatedAt'] - $a['updatedAt']); });
    $out = [];
    foreach (array_slice($enabled, 0, 5) as $k) {
        $out[] = ['question' => '「' . $k['title'] . '」 সম্পর্কে বট কী জানে? এই নিয়ম/তথ্যটি সংক্ষেপে বলুন।', 'referenceTitle' => $k['title'], 'referenceExcerpt' => tb_import_substr($k['body'], 0, 240)];
    }
    return $out;
}

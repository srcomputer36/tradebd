<?php
/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট ইঞ্জিন (PHP, cPanel-এর জন্য)
 * ============================================================================
 *  server-forex-bot.ts-এর নলেজ ফাংশনগুলোর হুবহু PHP সংস্করণ।
 *  নতুনদের জন্য: সব নলেজ একটি JSON ফাইলে জমা হয় (ডেটাবেস লাগে না)।
 *  ধাপ ১–২: নলেজ যাচাই / সংরক্ষণ / ডুপ্লিকেট এড়ানো।
 * ============================================================================
 */
if (!defined('TB_ANALYSIS_API')) { http_response_code(403); exit('Forbidden'); }

// নলেজ এন্ট্রির ধরনগুলো (Node-এর BOT_KNOWLEDGE_TYPES-এর সাথে মেলে)।
function tb_bot_knowledge_types() {
    return ['strategy', 'article', 'video', 'data-note', 'sources', 'pairs', 'system-rules'];
}

// সংবেদনশীল তথ্য (key/পাসওয়ার্ড/ইমেইল/ফোন/ব্যালেন্স) শনাক্ত ও বাদ।
// হাতে-লেখা নলেজেও প্রয়োগ হয় — নলেজ পরে AI প্রোভাইডারকে পাঠানো হয়, তাই জরুরি।
// (Node-এর sanitizeSensitiveText-এর হুবহু মিরর; ইম্পোর্ট ইঞ্জিনও এটি ব্যবহার করে।)
if (!function_exists('tb_bot_sensitive_patterns')) {
    function tb_bot_sensitive_patterns() {
        return [
            '/(?:api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key)\s*[:=]\s*\S+/i',
            '/\bsk-[A-Za-z0-9_-]{10,}\b/',
            '/\b(?:ghp|github_pat|glpat|xox[baprs]|AIza)[A-Za-z0-9_-]{10,}\b/',
            '/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/',
            '/(?:\+?88)?01[3-9]\d{8}\b/',
            '/\+\d[\d\s-]{9,}\d/',
            '/(?:balance|account|a\/c|acct|ব্যালেন্স|অ্যাকাউন্ট)\s*(?:no|number|নম্বর)?\s*[:=]?\s*\d[\d,.]*/iu',
        ];
    }
}
if (!function_exists('tb_bot_sanitize')) {
    function tb_bot_sanitize($text) {
        $out = (string) $text;
        $removed = 0;
        foreach (tb_bot_sensitive_patterns() as $re) {
            $out = preg_replace_callback($re, function ($m) use (&$removed) { $removed++; return '[সংবেদনশীল তথ্য বাদ]'; }, $out);
        }
        return ['text' => $out, 'removedCount' => $removed];
    }
}

// ফাইল থেকে নলেজ পড়ে। ফাইল না থাকলে/নষ্ট হলে খালি তালিকা (ক্র্যাশ করে না)।
function tb_bot_load_knowledge($file) {
    $store = tb_store_load($file, ['version' => 1, 'entries' => []]);
    if (!isset($store['entries']) || !is_array($store['entries'])) return [];
    $out = [];
    foreach ($store['entries'] as $e) {
        if ($e && isset($e['id']) && is_string($e['id'])) $out[] = $e;
    }
    return $out;
}

// নলেজ ফাইলে লেখে (403-গার্ড প্রিফিক্সসহ, যাতে সরাসরি খোলা না যায়)।
function tb_bot_save_knowledge($file, $entries) {
    return tb_store_save($file, ['version' => 1, 'entries' => array_values($entries)]);
}

function tb_bot_new_id() { return 'kb_' . bin2hex(random_bytes(9)); }

// টেক্সট পরিষ্কার: সীমায় কেটে trim করা।
function tb_bot_clean_str($v, $max) {
    if (!is_string($v)) return '';
    return trim(substr($v, 0, $max));
}

// ট্যাগ পরিষ্কার: সর্বোচ্চ ১২টি, প্রতিটি ৪০ অক্ষর, ডুপ্লিকেট বাদ।
function tb_bot_clean_tags($v) {
    if (!is_array($v)) return [];
    $out = [];
    foreach ($v as $t) {
        $s = tb_bot_clean_str($t, 40);
        if ($s !== '' && !in_array($s, $out, true)) $out[] = $s;
        if (count($out) >= 12) break;
    }
    return $out;
}

// এন্ট্রি যাচাই। সমস্যা হলে সহজ বাংলায় কারণ দেয় (Node-এর validateEntry-এর সমতুল্য)।
function tb_bot_validate_entry($raw, $existing = null) {
    if (!is_array($raw)) return ['ok' => false, 'error' => 'অবৈধ ইনপুট।'];
    $type = isset($raw['type']) ? $raw['type'] : ($existing ? $existing['type'] : null);
    if (!in_array($type, tb_bot_knowledge_types(), true)) {
        return ['ok' => false, 'error' => 'ধরন বাছাই করুন (স্ট্র্যাটেজি/আর্টিকেল/ভিডিও/ডেটা নোট/সোর্স/পেয়ার/সিস্টেম নিয়ম)।'];
    }
    $title = tb_bot_clean_str(tb_bot_sanitize(tb_bot_clean_str(isset($raw['title']) ? $raw['title'] : ($existing ? $existing['title'] : ''), 200))['text'], 200);
    if ($title === '') return ['ok' => false, 'error' => 'শিরোনাম দিন।'];
    $body = tb_bot_clean_str(tb_bot_sanitize(tb_bot_clean_str(isset($raw['body']) ? $raw['body'] : ($existing ? $existing['body'] : ''), 50000))['text'], 50000);
    $link = tb_bot_clean_str(isset($raw['link']) ? $raw['link'] : ($existing ? $existing['link'] : ''), 500);
    if ($type === 'video' && $body === '') {
        return ['ok' => false, 'error' => 'ভিডিও থেকে বট শুধু আপনার দেওয়া সারাংশ/ট্রান্সক্রিপ্ট শিখবে — তাই সারাংশ লিখুন।'];
    }
    if (($type === 'sources' || $type === 'pairs') && $body !== '') {
        json_decode($body, true);
        if (json_last_error() !== JSON_ERROR_NONE) return ['ok' => false, 'error' => 'সোর্স/পেয়ার তালিকা অবশ্যই বৈধ JSON হতে হবে।'];
    }
    if ($body === '' && $link === '' && $type !== 'sources' && $type !== 'pairs') {
        return ['ok' => false, 'error' => 'মূল লেখা বা লিংক দিন।'];
    }
    $tags = array_key_exists('tags', $raw) ? tb_bot_clean_tags($raw['tags']) : ($existing ? $existing['tags'] : []);
    $enabled = array_key_exists('enabled', $raw) ? ($raw['enabled'] === true || $raw['enabled'] === '1') : ($existing ? $existing['enabled'] : true);
    $alwaysSend = array_key_exists('alwaysSend', $raw) ? ($raw['alwaysSend'] === true || $raw['alwaysSend'] === '1') : ($existing ? $existing['alwaysSend'] : ($type === 'system-rules'));
    $source = tb_bot_clean_str(isset($raw['source']) ? $raw['source'] : ($existing ? $existing['source'] : 'admin'), 60);
    if ($source === '') $source = 'admin';
    return ['ok' => true, 'value' => [
        'type' => $type, 'title' => $title, 'body' => $body, 'link' => $link, 'tags' => $tags,
        'enabled' => $enabled, 'alwaysSend' => $alwaysSend, 'source' => $source,
        'batchId' => $existing && isset($existing['batchId']) ? $existing['batchId'] : null,
    ]];
}

// ডুপ্লিকেট: একই শিরোনাম + মূল লেখা থাকলে আগে থেকেই আছে।
function tb_bot_is_duplicate($entries, $title, $body, $ignoreId = null) {
    $t = strtolower(trim($title)); $b = trim($body);
    foreach ($entries as $e) {
        if ($ignoreId !== null && $e['id'] === $ignoreId) continue;
        if (strtolower(trim($e['title'])) === $t && trim($e['body']) === $b) return true;
    }
    return false;
}

// খুব সহজ HTML→টেক্সট (স্ক্রিপ্ট/স্টাইল সরিয়ে)।
function tb_bot_html_to_text($html) {
    $html = preg_replace('/<script[\s\S]*?<\/script>/i', ' ', $html);
    $html = preg_replace('/<style[\s\S]*?<\/style>/i', ' ', $html);
    $html = preg_replace('/<[^>]+>/', ' ', $html);
    $html = str_replace(['&nbsp;', '&amp;', '&lt;', '&gt;'], [' ', '&', '<', '>'], $html);
    $html = preg_replace('/\s+/', ' ', $html);
    return trim($html);
}

// আর্টিকেল লিংক থেকে লেখা আনার চেষ্টা (ব্যর্থ হলে ok=false → পেস্ট করতে বলবে)।
function tb_bot_fetch_article($url) {
    if (!preg_match('#^https?://#i', $url)) return ['ok' => false];
    $html = tb_http_get($url, 8, 'Mozilla/5.0 (TradebdBot)');
    if ($html === null) return ['ok' => false];
    $title = null;
    if (preg_match('/<title[^>]*>([\s\S]*?)<\/title>/i', $html, $m)) $title = substr(tb_bot_html_to_text($m[1]), 0, 200);
    $text = substr(tb_bot_html_to_text($html), 0, 50000);
    if (strlen($text) < 40) return ['ok' => false];
    return ['ok' => true, 'text' => $text, 'title' => $title];
}

/* BOT.6: নলেজ এক্সপোর্ট/ইম্পোর্ট (Node buildKnowledgeExport/mergeKnowledgeImport-র মিরর)। */
function tb_bot_build_export($entries, $now) {
    return ['version' => 1, 'exportedAt' => $now, 'count' => count($entries), 'entries' => array_values($entries)];
}

function tb_bot_merge_import($existing, $incoming, $mode, $now) {
    $base = $mode === 'replace' ? [] : $existing;
    $imported = 0; $skipped = 0; $duplicates = 0;
    if (!is_array($incoming)) $incoming = [];
    foreach ($incoming as $raw) {
        $v = tb_bot_validate_entry($raw);
        if (empty($v['ok'])) { $skipped++; continue; }
        $val = $v['value'];
        if (tb_bot_is_duplicate($base, $val['title'], $val['body'])) { $duplicates++; continue; }
        $entry = array_merge(['id' => tb_bot_new_id()], $val, ['createdAt' => $now, 'updatedAt' => $now, 'batchId' => null]);
        $base[] = $entry; $imported++;
    }
    return ['entries' => array_values($base), 'imported' => $imported, 'skipped' => $skipped, 'duplicates' => $duplicates];
}

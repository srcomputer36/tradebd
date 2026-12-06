# FTP দিয়ে ডিপ্লয় (Node ছাড়াই — শুধু PHP)

আপনার হোস্টে **Setup Node.js App নেই** — সমস্যা নেই! AI Market Analysis এখন
**PHP-তে চলে**, ঠিক যেমন আপনার ব্লগের `api-blogs.php` চলে। শুধু ফাইল আপলোড
করলেই সব কাজ করবে — কোনো Node সেটআপ, কোনো অ্যাপ চালু করা লাগবে না।

## যা বদলেছে

- নতুন `api-analysis.php` + `analysis-engine.php` — পুরো Analysis API এখন PHP-তে।
- `.htaccess` স্বয়ংক্রিয়ভাবে `/api/analysis/...` অনুরোধ PHP-তে পাঠায়।
- লগইন পাসওয়ার্ড **ব্লগের পাসওয়ার্ডই** (এক পাসওয়ার্ডে দুটোই খোলে)।
- ZIP-এ Node সার্ভার বা Node runtime নেই; PHP-ই সার্ভার।

## ধাপ ১ — ZIP ডাউনলোড

`tradebd-cpanel-upload.zip` ফাইলটা ডাউনলোড করুন (চ্যাটে খুলে দেওয়া হয়েছে)।
কম্পিউটারে একটা ফোল্ডারে **Extract/Unzip** করুন। ভেতরে পাবেন:
`index.html`, `assets/`, `prerender/`, `.htaccess`, `api-blogs.php`,
`api-analysis.php`, `analysis-engine.php` ও অন্যান্য PHP ইঞ্জিন।

## ধাপ ২ — আপলোড (যেকোনো একটা পদ্ধতি)

### পদ্ধতি ক — cPanel File Manager (সবচেয়ে সহজ)
1. cPanel → **File Manager** → **public_html** ফোল্ডারে যান।
2. **Upload** → `tradebd-cpanel-upload.zip` আপলোড করুন।
3. ফিরে এসে ZIP-এ রাইট-ক্লিক → **Extract** → `/public_html`-এ।
4. Overwrite জিজ্ঞেস করলে **হ্যাঁ/Overwrite** দিন।

### পদ্ধতি খ — FTP (FileZilla)
1. FileZilla-তে connect করুন: Host `ftp.tradebd.online`, Username `tradebdo`,
   Password আপনার FTP পাসওয়ার্ড, Port `21`।
2. **Server → Force showing hidden files** চালু করুন (নাহলে `.htaccess` দেখা যাবে না!)।
3. ডান পাশে **public_html** ফোল্ডারে যান।
4. বাম পাশে extract করা ফোল্ডারের **ভেতরের সব ফাইল-ফোল্ডার** সিলেক্ট করে
   ডান পাশে ড্র্যাগ করুন (ফোল্ডারটা নিজে নয়, ভেতরের বিষয়বস্তু)।
5. Overwrite জিজ্ঞেস করলে **Overwrite** + "Apply to all" দিন।

> ⚠️ আপলোডের আগে সাইট ও রানটাইম ডেটার ব্যাকআপ নিন। আপনার `.htaccess`-এ নিজস্ব কনফিগারেশন বা `SetEnv` থাকলে নতুন ফাইলে নিরাপদে সংরক্ষণ করে মিলিয়ে নিন; overwrite করলে সেগুলো হারিয়ে যাবে। ZIP-এ কোনো key নেই।

> ⚠️ **মুছবেন না:** হোস্টে থাকা `blogs-data.json` (আপনার ব্লগের লেখা) আর
> `.tradebd-admin-hash.php` (আপনার পাসওয়ার্ড) — ZIP-এ এগুলো নেই, তাই এমনিতেও
> মুছবে না। শুধু নিশ্চিত করুন আপনি public_html খালি করছেন না।

## ধাপ ৩ — লগইন করে দেখুন

1. ব্রাউজারে যান: **https://tradebd.online/analysis**
2. **Hard refresh** দিন: `Ctrl+Shift+R` (মোবাইলে ব্রাউজার ক্যাশ ক্লিয়ার)।
3. আপনার **ব্লগের পাসওয়ার্ড** দিয়ে লগইন করুন। ✅
4. BTC/USDT সিলেক্ট করে **Analyze** চাপুন — সিগন্যাল, স্কোর, এন্ট্রি/SL/TP দেখাবে।

## পাসওয়ার্ড

- ব্লগ প্যানেল বা Analysis — যেকোনো জায়গা থেকে পাসওয়ার্ড বদলালে **দুটোতেই** বদলায়।
- ডিফল্ট পাসওয়ার্ড: `Tradebd@2026` (প্রথম সুযোগে বদলে নিন)।

## ঐচ্ছিক — লাইভ ডেটা ও AI চাবি

হোস্টের File Manager-এ `public_html/.htaccess` ফাইলটা Edit করে একদম উপরে
(`AddDefaultCharset UTF-8` লাইনের আগে) যোগ করতে পারেন:

```apache
SetEnv TWELVE_DATA_API_KEY আপনার-টুয়েলভ-ডেটা-কি
SetEnv GEMINI_API_KEY আপনার-জেমিনি-কি
```

- **TWELVE_DATA_API_KEY** ছাড়া: ফরেক্স (EUR/USD, Gold ইত্যাদি) সিমুলেটেড ডেটায় চলবে।
- **GEMINI_API_KEY** ছাড়া: রুল-ইঞ্জিন চলবে (সম্পূর্ণ কার্যকর), শুধু AI রিফাইনমেন্ট বন্ধ।
- ক্রিপ্টো (BTC/ETH/SOL) এমনিতেই Binance থেকে **লাইভ ডেটা** পায় — কোনো কি লাগে না।
- ডেটা না পৌঁছালে ইঞ্জিন নিজে থেকে সিমুলেটেড ডেটায় চলে এবং UI-তে স্পষ্ট লেবেল দেখায়।

## সমস্যা হলে

| সমস্যা | সমাধান |
|--------|--------|
| "Could not reach the server" | `.htaccess` আর `api-analysis.php` দুটোই public_html-এ আছে কিনা দেখুন। FileZilla-তে hidden files চালু করে `.htaccess` আপলোড করুন। |
| পুরোনো ডিজাইন দেখাচ্ছে | Hard refresh (Ctrl+Shift+R)। |
| লগইন হচ্ছে না | ব্লগের পাসওয়ার্ড দিন। ৫ বার ভুল দিলে ১৫ মিনিট লক — অপেক্ষা করুন। |
| 404 / Not found | `.htaccess`-এর RewriteRule লাইনগুলো অক্ষত আছে কিনা দেখুন (ZIP-এর ফাইলটাই ব্যবহার করুন)। |
| ফরেক্স সিমুলেটেড | স্বাভাবিক — TWELVE_DATA_API_KEY যোগ করলে লাইভ হবে। |

## নিরাপত্তা (স্বয়ংক্রিয়)

- পাসওয়ার্ড bcrypt হ্যাশে সংরক্ষিত, কখনো plain text নয়।
- সেশন: ৩০ মিনিট নিষ্ক্রিয়তায় লগআউট, সর্বোচ্চ ১২ ঘণ্টা।
- ৫ বার ভুল পাসওয়ার্ড → ১৫ মিনিট IP লক; CSRF সুরক্ষা।
- `blogs-data.json`, পাসওয়ার্ড হ্যাশ, সেশন/ক্যাশ ফাইল — সব পাবলিক অ্যাক্সেস ব্লকড।
- `/analysis` পেজ noindex (সার্চ ইঞ্জিনে আসবে না)।

---

## English (quick reference)

The host has no Node.js app support, so the Analysis API now runs in **PHP**
(`api-analysis.php` + `analysis-engine.php`), routed by `.htaccess`
(`RewriteRule ^api/analysis(/.*)?$ /api-analysis.php`). Upload the ZIP contents
into `public_html` (File Manager extract, or FTP with hidden files shown),
overwrite, keep the existing `blogs-data.json` and `.tradebd-admin-hash.php`,
then log in at `/analysis` with the blog admin password. Optional keys via
`SetEnv TWELVE_DATA_API_KEY ...` / `SetEnv GEMINI_API_KEY ...` at the top of
`.htaccess`. The PHP tests run in an emulated PHP environment; actual hosting and live providers must be checked after deployment.
# Tradebd — cPanel Deployment Guide (বাংলা + English)

> **বর্তমান PHP-only cPanel প্যাকেজ:** Node প্রয়োজন নেই। **DEPLOY-FTP.md** অনুসরণ করুন। নিচের Node নির্দেশনা শুধু পুরোনো বিকল্প ইনস্টলেশনের ঐতিহাসিক তথ্য; বর্তমান ZIP-এ Node ফাইল নেই।


> **Why AI Market Analysis showed "Could not reach the server":** the analysis
> feature needs the Node.js backend (`server.js`). Earlier, `cpanel-build` did
> not include `server.js` or a `package.json`, so the Node app could not start on
> the host. The blog still worked because it has a PHP fallback (`api-blogs.php`).
> This is now fixed — `cpanel-build` is a complete, startable Node app.

---

## বাংলা (সহজ ধাপে)

AI Market Analysis চালাতে আপনার হোস্টে **Node.js অ্যাপ** চালু থাকতে হবে। আপনার
হোস্ট (Procloudify / cPanel) Node.js সাপোর্ট করে। নিচের ধাপগুলো অনুসরণ করুন।

### ধাপ ১ — নতুন ফাইল আপলোড করুন
1. এই রিপোজিটরি থেকে সর্বশেষ `cpanel-build` ফোল্ডারটি নিন (সব ফাইল, বিশেষ করে
   `server.js`, `package.json`, `app.cjs`, `assets/`, `prerender/`, `index.html`)।
2. cPanel → **File Manager** খুলুন। আপনার Node অ্যাপের ফোল্ডারে যান (যেমন
   `~/tradebd` অথবা আপনি যেখানে অ্যাপ রাখবেন)।
3. `cpanel-build`-এর **ভেতরের সব ফাইল** সেই ফোল্ডারে আপলোড করুন (ফোল্ডারের নাম
   `cpanel-build` রাখবেন না — ভেতরের ফাইলগুলো সরাসরি অ্যাপ ফোল্ডারে রাখুন)।

> ⚠️ পুরোনো ফাইল থাকলে overwrite করুন। `blogs-data.json` আর
> `.tradebd-admin-hash.php` (ব্লগের ডেটা/পাসওয়ার্ড) মুছবেন না।

### ধাপ ২ — Node.js অ্যাপ তৈরি/কনফিগার করুন
cPanel → **Setup Node.js App** → **Create Application** (বা আগেরটা Edit):
- **Node.js version:** 18 বা তার বেশি (20 হলে ভালো)
- **Application mode:** Production
- **Application root:** যে ফোল্ডারে ফাইল আপলোড করেছেন (যেমন `tradebd`)
- **Application URL:** `tradebd.online` (মূল ডোমেইন)
- **Application startup file:** `app.cjs`
- **Save** চাপুন।

### ধাপ ৩ — ডিপেন্ডেন্সি ইনস্টল করুন
একই পেজে **Run NPM Install** বাটনে চাপুন। এটি `package.json` দেখে `express`,
`@google/genai`, `dotenv` ইনস্টল করবে। (ইন্টারনেট লাগবে, ১–২ মিনিট সময় নিতে পারে।)

### ধাপ ৪ — Environment variables সেট করুন
একই পেজে **Environment Variables** সেকশনে যোগ করুন:
| Name | Value | কেন |
|------|-------|-----|
| `NODE_ENV` | `production` | সার্ভার প্রোডাকশন মোডে চালায় |
| `BLOG_ADMIN_PASSWORD` | আপনার পাসওয়ার্ড | ব্লগ + AI Analysis দুটোর পাসওয়ার্ড |
| `GEMINI_API_KEY` | (ঐচ্ছিক) | ফ্রি AI প্যানেল — [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| `OPENROUTER_API_KEY` | (ঐচ্ছিক) | ফ্রি AI প্যানেল — [openrouter.ai/keys](https://openrouter.ai/keys) (`:free` মডেল) |
| `GROQ_API_KEY` | (ঐচ্ছিক) | ফ্রি AI প্যানেল — [console.groq.com/keys](https://console.groq.com/keys) |
| `TWELVE_DATA_API_KEY` | (ঐচ্ছিক) | লাইভ ফরেক্স ডেটার জন্য |

> **ফ্রি AI কনসেনসাস প্যানেল:** উপরের তিনটি কী-র যেকোনো একটি (বা একাধিক) দিলে একাধিক AI মডেল স্বাধীনভাবে BUY/SELL/NEUTRAL ভোট দেয়। বেশিরভাগ মডেল দ্বিমত করলে ট্রেড **ভেটো** হয়; AI কনফিডেন্স বাড়ায় না; প্রয়োজনে কমায় বা ভেটো দেয়। সব লেভেল/স্কোর রুল ইঞ্জিন থেকেই থাকে। কী না দিলে শুধু রুল ইঞ্জিন চলে। ঐতিহাসিক **ব্যাকটেস্ট এজ** (উইন রেট/এক্সপেক্টেন্সি) কী ছাড়াই দেখায়।

> `BLOG_ADMIN_PASSWORD` না দিলে ডিফল্ট `Tradebd@2026` থাকে — নিরাপত্তার জন্য বদলান।

### ধাপ ৫ — অ্যাপ চালু করুন
**Start App** (বা **Restart**) চাপুন। তারপর ব্রাউজারে যান:
- `https://tradebd.online/analysis` → লগইন পেজ আসবে।
- আপনার ব্লগের পাসওয়ার্ড দিন → ভেতরে ঢুকবে। ✅

### সমস্যা হলে
- **"Could not reach the server" আবার এলে:** অ্যাপ Running কিনা দেখুন (Setup
  Node.js App পেজে), আর `stderr.log`/`error.log` ফাইলে এরর দেখুন।
- **NPM Install ব্যর্থ:** Node version 18+ কিনা দেখুন।
- **পোর্ট এরর:** `PORT` নিজে সেট করবেন না — cPanel Passenger নিজে দেয়।
- অ্যাপ Restart করলেই নতুন কোড চালু হয়।

---

## English (step by step)

1. **Upload** the contents of `cpanel-build/` (including `server.js`,
   `package.json`, `app.cjs`, `assets/`, `prerender/`, `index.html`) into your
   Node app root on the host. Do not delete `blogs-data.json` or
   `.tradebd-admin-hash.php`.
2. **cPanel → Setup Node.js App → Create Application:**
   - Node version **18+**, mode **Production**
   - Application root = your upload folder
   - Application URL = `tradebd.online`
   - **Application startup file = `app.cjs`**
3. Click **Run NPM Install** (installs `express`, `@google/genai`, `dotenv`).
4. Add **Environment Variables**: `NODE_ENV=production`,
   `BLOG_ADMIN_PASSWORD=<your password>`, optional `GEMINI_API_KEY`,
   `TWELVE_DATA_API_KEY`.
5. **Start / Restart** the app, then open `https://tradebd.online/analysis` and
   log in with your blog admin password.

### How it works
- The Node app serves the static SPA + prerendered SEO pages **and** all
  `/api/*` routes (blog + AI Market Analysis) from a single process.
- `server.js` auto-detects the flat `cpanel-build` layout (files at the root)
  versus the repo `dist/` layout, so it works in both.
- The blog's PHP fallback (`api-blogs.php`) remains for static-only hosts, but
  when the Node app runs, `/api/blogs` is served by Node too.

### Rebuilding after code changes
```bash
npm install --legacy-peer-deps
npm run build        # produces dist/ + a complete cpanel-build/ (incl. server.js)
```
Then re-upload `cpanel-build/` and **Restart** the Node app.
### Partner link and promo code

In AI Market Analysis, sign in as admin and open **Partner link and promo code settings**. Enter the partner's actual name and HTTPS referral URL, optionally a promo code, enable the public notice and save. No link is shown until enabled. The notice appears across the public learning/workspace sections, not the admin or legal pages, and discloses the affiliate relationship and risk. Promo codes are displayed for visitors to copy; redemption happens on the partner's website and depends on its terms. Verify the partner's licence, jurisdiction, fees and advertising obligations before enabling.

The PHP server stores settings in `.tradebd-partner.php` at the deployment root (guarded PHP file; excluded from the ZIP and Git deployment copy). Back up this runtime file before deployment and preserve it when restoring or migrating. Writable permissions are required. Never put passwords or API keys into the partner fields: enabled settings are public. Node local development uses a separate `.tradebd-partner-node.json`; it is not included in the PHP deployment.

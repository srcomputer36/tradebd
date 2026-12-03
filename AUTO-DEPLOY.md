# অটো-ডিপ্লয় সেটআপ (Auto Merge + Auto Deploy)

> **নোট:** আপনার হোস্টে Setup Node.js App না থাকলেও এখন সমস্যা নেই — AI Market
> Analysis **PHP-তে চলে** (`api-analysis.php`)। সেক্ষেত্রে Node অ্যাপ তৈরির
> ধাপ ১–৪ বাদ দিন; শুধু ফাইল ডিপ্লয় হলেই সব কাজ করে। ম্যানুয়াল আপলোডের জন্য
> **DEPLOY-FTP.md** দেখুন। নিচের webhook সেটআপ (ধাপ ৫) করলে PHP মোডেও
> অটো-ডিপ্লয় কাজ করে।

এই গাইড একবার সেটআপ করলে, এরপর প্রতিবার কোড চেঞ্জ **main-এ মার্জ হওয়ার সাথে সাথে
আপনার লাইভ সাইটে (tradebd.online) অটোমেটিক ডিপ্লয়** হয়ে যাবে। বারবার ম্যানুয়াল
আপলোড করতে হবে না।

## কীভাবে কাজ করে

```
কোড চেঞ্জ → GitHub-এ main মার্জ → GitHub webhook → cPanel Git pull
   → .cpanel.yml ফাইল কপি করে (সাইট + Node backend) → Node অ্যাপ রিস্টার্ট
   → লাইভ সাইট আপডেট ✅
```

`.cpanel.yml` এখন **স্ট্যাটিক সাইট + PHP ব্লগ + Node backend (`server.js`,
`package.json`, `app.cjs`) সব** ডিপ্লয় করে, আর `tmp/restart.txt` টাচ করে Node
অ্যাপ রিস্টার্ট করে। তাই AI Market Analysis-ও অটো-আপডেট হয়।

---

## একবার যা সেটআপ করতে হবে (One-time setup)

### ধাপ ১ — cPanel-এ Node অ্যাপ তৈরি করুন
cPanel → **Setup Node.js App** → **Create Application**:
- **Node.js version:** 18 বা বেশি (20 হলে ভালো)
- **Application mode:** Production
- **Application root:** `public_html`
- **Application URL:** `tradebd.online`
- **Application startup file:** `app.cjs`
- **Save** চাপুন।

> যদি cPanel `public_html`-কে root হিসেবে নিতে না দেয়, আমাকে স্ক্রিনশট পাঠান —
> তখন আমরা আলাদা ফোল্ডার ব্যবহার করে `.cpanel.yml` মিলিয়ে নেব।

### ধাপ ২ — ডিপেন্ডেন্সি ইনস্টল করুন
একই পেজে **Run NPM Install** চাপুন। এটি `express`, `@google/genai`, `dotenv`
ইনস্টল করবে। (প্রথমবার ১–২ মিনিট লাগতে পারে।)

> শুধু প্রথমবার, আর ভবিষ্যতে যদি কখনো নতুন ডিপেন্ডেন্সি যোগ হয় তখন আবার চাপবেন।
> সাধারণ কোড চেঞ্জে এটা লাগে না।

### ধাপ ৩ — Environment Variables সেট করুন
**Environment Variables** সেকশনে যোগ করুন:
| Name | Value |
|------|-------|
| `NODE_ENV` | `production` |
| `BLOG_ADMIN_PASSWORD` | আপনার পাসওয়ার্ড (ব্লগ + AI Analysis দুটোর) |
| `GEMINI_API_KEY` | (ঐচ্ছিক) AI রিফাইনমেন্টের জন্য |
| `TWELVE_DATA_API_KEY` | (ঐচ্ছিক) লাইভ ফরেক্স ডেটার জন্য |

### ধাপ ৪ — অ্যাপ চালু করুন
**Start App** চাপুন। এখন `https://tradebd.online/analysis`-এ গিয়ে ব্লগের
পাসওয়ার্ড দিয়ে লগইন করতে পারবেন। ✅

### ধাপ ৫ — অটো-ডিপ্লয়ের জন্য GitHub webhook যুক্ত করুন
এটাই আসল "অটো" অংশ। প্রতিবার push-এ cPanel যেন নিজে থেকে pull + deploy করে:

1. cPanel → **Git Version Control** → আপনার repo-র **Manage** → **Pull or Deploy**
   ট্যাবে একটা **Webhook URL** পাবেন। সেটা কপি করুন।
2. GitHub → repo **Settings** → **Webhooks** → **Add webhook**:
   - **Payload URL:** cPanel-এর webhook URL
   - **Content type:** `application/json`
   - **Which events:** "Just the push event"
   - **Add webhook**
3. নিশ্চিত করুন cPanel Git repo-র branch যেন `main` হয় (Update from Remote একবার
   চেপে দেখুন কাজ করে কিনা)।

ব্যস! এরপর আমি যখনই কোড মার্জ করব, GitHub webhook → cPanel pull → `.cpanel.yml`
ডিপ্লয় → Node রিস্টার্ট → লাইভ সাইট আপডেট। কোনো ম্যানুয়াল আপলোড লাগবে না।

---

## এরপর থেকে কী অটোমেটিক হয়

- ✅ কোড main-এ মার্জ হলেই লাইভ সাইট আপডেট (স্ট্যাটিক + backend)।
- ✅ Node অ্যাপ নিজে থেকে রিস্টার্ট হয় (`tmp/restart.txt`)।
- ✅ নতুন `server.js` সাথে সাথে চালু হয়।

## কখন ম্যানুয়াল কিছু করতে হবে

- **নতুন ডিপেন্ডেন্সি যোগ হলে:** cPanel-এ আবার **Run NPM Install** চাপুন।
- **প্রথমবার Node অ্যাপ তৈরি:** উপরের ধাপ ১–৪ একবার।
- **পাসওয়ার্ড বদলাতে:** cPanel-এর Environment Variables-এ `BLOG_ADMIN_PASSWORD`
  বদলে Restart চাপুন (অথবা ব্লগ প্যানেল থেকে Change Password)।

## সমস্যা হলে

- **Analysis-এ "Could not reach the server":** Node অ্যাপ Running কিনা দেখুন
  (Setup Node.js App), আর অ্যাপের `stderr.log`/`error.log` দেখুন।
- **ডিপ্লয় হচ্ছে না:** GitHub webhook-এর "Recent Deliveries" দেখুন (সবুজ ✓ কিনা),
  আর cPanel Git repo-র "Pull or Deploy" লগ দেখুন।
- **পুরোনো কোড দেখাচ্ছে:** ব্রাউজার hard-refresh (Ctrl+Shift+R) করুন; assets-এর
  নাম প্রতিবার বদলায় তাই ক্যাশ সাধারণত সমস্যা করে না।

---

## English (quick reference)

1. **cPanel → Setup Node.js App → Create:** Node 18+, Production, root
   `public_html`, URL `tradebd.online`, startup file `app.cjs`.
2. **Run NPM Install** (once; again only if dependencies change).
3. **Env vars:** `NODE_ENV=production`, `BLOG_ADMIN_PASSWORD=<pw>`, optional
   `GEMINI_API_KEY`, `TWELVE_DATA_API_KEY`. **Start App**.
4. **Auto-deploy:** copy the webhook URL from cPanel → Git Version Control →
   Manage → Pull or Deploy, and add it as a GitHub repo webhook (push event,
   `application/json`). Ensure the cPanel repo tracks `main`.

After this, every merge to `main` auto-deploys the static site **and** the Node
backend, and restarts the app via `tmp/restart.txt`.
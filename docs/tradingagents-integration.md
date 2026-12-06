# TradingAgents: সংরক্ষিত upstream snapshot ও integration পরিকল্পনা

- মূল প্রকল্প: https://github.com/TauricResearch/TradingAgents
- সংস্করণ: 1.0.2; commit: `647ae8b7dde9571767a466cae08fe4290ef58f22`
- `vendor/TradingAgents/`-এ ওই commit-এর সব 234টি Git-tracked file অপরিবর্তিত আছে; `.git` history, install করা `node_modules/`, তৈরি `dist/`, credential বা session Git snapshot-এ অন্তর্ভুক্ত নয়। Apache-2.0 `LICENSE` ও অন্য লাইসেন্স snapshot-এ সংরক্ষিত। এটি আলাদা snapshot, Git submodule নয়।
- `node scripts/check-tradingagents-snapshot.mjs` manifest-এর SHA-256 দিয়ে কপি পরীক্ষা করে। Manifest `docs/tradingagents-upstream-sha256.json`।
- Tradebd-এর `tsconfig.json` তৃতীয়-পক্ষের সোর্স বাদ দেয়; snapshot-এর নিজস্ব TypeScript config ও নির্ভরতা আছে।

## অবস্থা: এখনো সাইটের এজেন্ট নয়

সোর্স কপি ও আলাদা বিল্ড করা হয়েছে। কোনো API route, UI বা live deployment যোগ করা হয়নি; `cpanel-build`/ZIP-এও upstream snapshot বা তার dependency অন্তর্ভুক্ত নয়। এটি PHP দিয়ে চলে না; snapshot-এর package অনুযায়ী Node.js >=22 দরকার। লাইভ মডেল বা ডেটা দিয়ে পরীক্ষা করা হয়নি। শুধু কপি করলেই Tradebd-তে এটি চালু হয় না।

## নিরাপদ integration-এর আগে প্রয়োজনীয় কাজ

1. Tradebd-এর FREE_ONLY, অনুমোদিত মডেল, quota ও usage রেকর্ড প্রতিটি agent/sub-agent model call-এ বাধ্যতামূলক করা। Upstream সরাসরি চালালে Tradebd guard স্বয়ংক্রিয়ভাবে লাগবে না; তা দিয়ে কোনো key বা paid model চালানো যাবে না।
2. পরীক্ষিত Forex pair/timeframe mapping সহ Tradebd-এর বাস্তব data adapter ও freshness/verdict guard যুক্ত করা; ডেটা না থাকলে প্রত্যাখ্যান। Upstream নিজে Yahoo/Tauric data ব্যবহার করে—Tradebd-এর rules ধরে নেওয়া যাবে না।
3. server-only secrets, auth + CSRF, rate/concurrency/token/time limits, isolation, output size limit, session retention ও sync off প্রয়োগ এবং injection/SSRF নিয়ন্ত্রণ যাচাই করা।
4. Node ও PHP/cPanel deployment পথের জন্য নিরাপদ architecture নির্ধারণ করা। আলাদা service লাগলে সেটি কীভাবে সুরক্ষিতভাবে সংযুক্ত হবে তা নির্দিষ্ট করা; runtime source যেন public web root-এ না থাকে।
5. UI/API, fail-closed error, disclaimer ও structured citations; Node/PHP parity বা PHP-তে স্পষ্ট unavailable আচরণ; mock-based security, quota ও data tests; বাস্তব key দিয়ে ব্যবহারকারীর হোস্টে ধাপে ধাপে যাচাই।

Agent-এর output কোনো নিশ্চয়তা নয়; এটি স্বয়ংক্রিয় ট্রেড অনুমোদন বা Tradebd-এর risk engine বাইপাস করতে পারবে না।

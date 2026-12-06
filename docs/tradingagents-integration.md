# TradingAgents: সংরক্ষিত upstream snapshot ও integration পরিকল্পনা

- মূল প্রকল্প: https://github.com/TauricResearch/TradingAgents
- সংস্করণ: 1.0.2; commit: `647ae8b7dde9571767a466cae08fe4290ef58f22`
- `vendor/TradingAgents/`-এ ওই commit-এর সব 234টি Git-tracked file অপরিবর্তিত আছে; `.git` history, install করা `node_modules/`, তৈরি `dist/`, credential বা session Git snapshot-এ অন্তর্ভুক্ত নয়। Apache-2.0 `LICENSE` ও অন্য লাইসেন্স snapshot-এ সংরক্ষিত। এটি আলাদা snapshot, Git submodule নয়।
- `node scripts/check-tradingagents-snapshot.mjs` manifest-এর SHA-256 দিয়ে কপি পরীক্ষা করে। Manifest `docs/tradingagents-upstream-sha256.json`।
- Tradebd-এর `tsconfig.json` তৃতীয়-পক্ষের সোর্স বাদ দেয়; snapshot-এর নিজস্ব TypeScript config ও নির্ভরতা আছে।

## মূল upstream এজেন্টের অবস্থা

সোর্স কপি ও আলাদা বিল্ড করা হয়েছে, তবে upstream এজেন্টকে Tradebd-তে সরাসরি যুক্ত বা live deploy করা হয়নি; `cpanel-build`/ZIP-এ upstream snapshot বা তার dependency নেই। এটি PHP দিয়ে চলে না; snapshot-এর package অনুযায়ী Node.js >=22 দরকার। লাইভ মডেল বা ডেটা দিয়ে পরীক্ষা করা হয়নি। নিচের cPanel গবেষণা মোডটি Tradebd-এর নিজস্ব পৃথক বাস্তবায়ন।

## নিরাপদ integration-এর আগে প্রয়োজনীয় কাজ

1. Tradebd-এর FREE_ONLY, অনুমোদিত মডেল, quota ও usage রেকর্ড প্রতিটি agent/sub-agent model call-এ বাধ্যতামূলক করা। Upstream সরাসরি চালালে Tradebd guard স্বয়ংক্রিয়ভাবে লাগবে না; তা দিয়ে কোনো key বা paid model চালানো যাবে না।
2. পরীক্ষিত Forex pair/timeframe mapping সহ Tradebd-এর বাস্তব data adapter ও freshness/verdict guard যুক্ত করা; ডেটা না থাকলে প্রত্যাখ্যান। Upstream নিজে Yahoo/Tauric data ব্যবহার করে—Tradebd-এর rules ধরে নেওয়া যাবে না।
3. server-only secrets, auth + CSRF, rate/concurrency/token/time limits, isolation, output size limit, session retention ও sync off প্রয়োগ এবং injection/SSRF নিয়ন্ত্রণ যাচাই করা।
4. Node ও PHP/cPanel deployment পথের জন্য নিরাপদ architecture নির্ধারণ করা। আলাদা service লাগলে সেটি কীভাবে সুরক্ষিতভাবে সংযুক্ত হবে তা নির্দিষ্ট করা; runtime source যেন public web root-এ না থাকে।
5. UI/API, fail-closed error, disclaimer ও structured citations; Node/PHP parity বা PHP-তে স্পষ্ট unavailable আচরণ; mock-based security, quota ও data tests; বাস্তব key দিয়ে ব্যবহারকারীর হোস্টে ধাপে ধাপে যাচাই।

Agent-এর output কোনো নিশ্চয়তা নয়; এটি স্বয়ংক্রিয় ট্রেড অনুমোদন বা Tradebd-এর risk engine বাইপাস করতে পারবে না।

## cPanel-উপযোগী গবেষণা মোড

বর্তমান cPanel-এ Node.js 22 না থাকায় upstream এজেন্ট চালানো হচ্ছে না। পরিবর্তে Forex Bot → Chat-এ **রিসার্চ মোড** যোগ করা হয়েছে: এটি TradingAgents-এর টেকনিক্যাল, পরিমাণগত ও ঝুঁকি দৃষ্টিকোণের ধারণা ব্যবহার করে Tradebd-এর নিজস্ব PHP/Node chat ইঞ্জিনে। এটি upstream TradingAgents বা তার স্বাধীন multi-agent orchestration-এর পুনর্নির্মাণ নয়। সাধারণত একটি মডেলই সব দৃষ্টিকোণ বিবেচনা করে; secondOpinion সক্রিয় থাকলে বিদ্যমান পৃথক দ্বিতীয় মডেল কলও হতে পারে।

- পেয়ার ও timeframe আবশ্যক। মার্কেট-data verdict `OK` না হলে AI কলের আগেই 422 সহ থামে; demo data নেই। `OK` মানে বিদ্যমান নিয়মে ডেটা গ্রহণযোগ্য, মার্কেট-দিক বা একাধিক সোর্সের নিশ্চয়তা নয়।
- ইন্ডিকেটর ও OHLC সারাংশ বিদ্যমান data engine থেকে আসে। উত্তরের পাশে সার্ভার-নির্ধারিত সোর্স, সোর্স সংখ্যা, ক্যান্ডেল সময় (UTC), fetched time, freshness, ক্যাশ ও বাজার-বন্ধের অবস্থা দেখায়। খবর, ক্যালেন্ডার ও macro data যোগ করা হয়নি।
- অ্যাডমিন ও CSRF gate, প্রতি IP মিনিটে ৬ রিসার্চ অনুরোধ, বিদ্যমান free-model বাছাই, usage ও circuit breaker বজায় আছে। সরাসরি upstream provider bypass নেই। API/মডেলের ফ্রি-টিয়ার শর্ত বা চার্জ নিশ্চিত করতে প্রোভাইডারের billing নিজে যাচাই করতে হবে।
- Prompt-এ কেবল প্রদত্ত তথ্য ব্যবহারের নির্দেশ আছে; সেটি গাণিতিকভাবে AI-এর সব ভুল বা বানানো সংখ্যা আটকানোর নিশ্চয়তা নয়। দ্বিতীয় মতামত একটি অতিরিক্ত মডেল কল ও কোটা ব্যবহার করে। কোনো স্বয়ংক্রিয় ট্রেড করা হয় না।
- PHP 7.4+ সাপোর্টের বর্তমান প্যাকেজে অন্তর্ভুক্ত; লাইভ প্রোভাইডার key ও হোস্টের বাইরের নেটওয়ার্কে আলাদা যাচাই প্রয়োজন।

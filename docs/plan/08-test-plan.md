# ০৮ — টেস্ট প্ল্যান ও CI গেট

## ৮.১ বিদ্যমান ভিত্তি
- হার্নেস `scripts/test-php-analysis.mjs` — **১৫৫ চেক** (PHP ইউনিট + Node লাইভ-শেপ প্যারিটি + রুট)।
- Node↔PHP প্যারিটি স্ক্রিপ্ট (tsx + php-wasm) — কনসেনসাস + ব্যাকটেস্ট মেট্রিক **৯/৯**।
- প্রতিটি ফেজ এই ভিত্তির ওপর নতুন চেক যোগ করবে; কোনো বিদ্যমান চেক ভাঙা যাবে না।

## ৮.২ নতুন ইউনিট চেক (ফেজ-অনুযায়ী)
### P0
- কস্ট মডেল: spreadPrice/costR/rrAfterCost সঠিক (gold/fx/crypto)।
- কস্ট-গেট: rrAfterCost<1.5 → NEUTRAL/CAUTION।
- expectancy-গেট: BLOCK→NEUTRAL, CAUTION→কম-আস্থা, PASS→অপরিবর্তিত; MIN_SAMPLES_CAUTION।
- DEMO-তে actionable বন্ধ।
### P1
- রেজিম-রাউটার: TRENDING→trend-সেট, RANGING→range-সেট।
- বিপরীত-কৌশল ভোট অনুপস্থিত।
- সেরা-প্রার্থী নির্বাচন (cost-adjusted EV)।
### P2
- ক্যালিব্রেশন: pWin∈[0,1], expectedR সূত্র, Wilson CI সীমা।
- isotonic ম্যাপ লোড; UNCALIBRATED ফলব্যাক।
- walk-forward আর্টিফ্যাক্ট রিগ্রেশন (OOS metric থ্রেশহোল্ড)।
### P3
- ফ্রেশনেস SLA: DELAYED/STALE গেট।
- ব্রোকার দাম-সংরেখণ অফসেট।
- নিউজ blackout উইন্ডো।
### P4
- ওয়েটেড ভোট: weighted veto/raise/lower।
- এজ-অ্যাওয়ার প্রম্পট স্ন্যাপশট।
- কোয়া-সীমা ফলব্যাক।

## ৮.৩ গোল্ডেন ফিক্সচার (deterministic parity)
- স্থির ক্যান্ডেল-সিরিজ (JSON) → প্রত্যাশিত snapshot/সিদ্ধান্ত/লেভেল।
- Node ও PHP উভয়ে একই ফিক্সচার চালিয়ে **হুবহু** মেলানো।
- ফিক্সচার: uptrend-pullback, downtrend-breakout, range-fade, volatile-no-trade, news-blackout, thin-session।
- প্রতিটি ফিক্সচারে cost/edge/probability প্রত্যাশিত মান সহ।

## ৮.৪ প্রপার্টি-ভিত্তিক টেস্ট
- যেকোনো বৈধ ক্যান্ডেল-সিরিজে: pWin∈[0,1], rrAfterCost≤rawRR, edge গেট monotonic।
- ভেটো হলে সর্বদা levels=null + neutral management।
- NEUTRAL কখনো আপগ্রেড নয়।
- কস্ট বাড়লে rrAfterCost কমে (monotonic)।

## ৮.৫ ভ্যালিডেশন CI গেট (শিপের আগে)
| গেট | থ্রেশহোল্ড | ব্লকিং |
|---|---|---|
| tsc --noEmit | ক্লিন | হ্যাঁ |
| npm run build | ক্লিন | হ্যাঁ |
| হার্নেস | ১০% পাস | হ্যাঁ |
| Node↔PHP প্যারিটি | ১০% | হ্যাঁ |
| OOS expectancy | ≥ +0.20R | হ্যাঁ (P2+) |
| ECE | ≤ 0.05 | হ্যাঁ (P2+) |
| Profit Factor | ≥ 1.5 | হ্যাঁ (P2+) |
| ZIP সিক্রেট লিক | ০ | হ্যাঁ |

## ৮.৬ রিগ্রেশন নীতি
- প্রতিটি ফেজের আগে বিদ্যমান হার্নেস baseline রেকর্ড।
- নতুন চেক যোগ; পুরনো চেকের প্রত্যাশিত মান বদলালে কারণ ডকুমেন্ট করা।
- প্যারিটি ভঙ্গ হলে শিপ বন্ধ; মিরর ঠিক করে পুনঃচালানো।

## ৮.৭ লাইভ কোল্ড-ভেরিফাই (প্রতিটি শিপে)
- প্রিভিউ রিস্টার্ট → login → analyze (aiPanel/edge/probability শেপ) → backtest → broker spec (Exness+MT5) → logout।
- DEMO/LIVE লেবেল সঠিক; negative-edge পেয়ারে NEUTRAL।
- `npm run package:cpanel` → ZIP সাইজ + ০ লিক + ফিচার-স্ট্রিং উপস্থিতি।

## ৮.৮ টেস্ট ডেটা নীতি
- সিমুলেটেড ফিড শুধু শেপ/প্যারিটি টেস্টে; edge/ক্যালিব্রেশন acceptance-এ **লাইভ ঐতিহাসিক ডেটা** ব্যবহার।
- ফিক্সচার স্থির ও সংস্করণ-নিয়ন্ত্রিত (git-এ)।
- কোনো টেস্টে আসল API কী প্রয়োজন নেই (মক প্রোভাইডার)।

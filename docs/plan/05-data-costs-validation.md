# ০৫ — ডেটা লেয়ার, কস্ট মডেল ও ভ্যালিডেশন

## ৫.১ ডেটা লেয়ার (R6 ঠিক)
### প্রোভাইডার অগ্রাধিকার (বিদ্যমান + উন্নতি)
```
crypto:  Binance → Binance mirror → Yahoo → (DEMO, ট্রেড-বন্ধ)
forex:   TwelveData (key থাকলে) → Yahoo → (DEMO, ট্রেড-বন্ধ)
metals:  TwelveData → Yahoo → (DEMO, ট্রেড-বন্ধ)
```
### নতুন নিয়ম
- **ফ্রেশনেস SLA:** শেষ ক্যান্ডেলের বয়স > 2×tf হলে `DELAYED` → আস্থা ক্যাপ; > 5×tf হলে `STALE` → NEUTRAL। (বিদ্যমান `assessDataQuality` প্রসারিত।)
- **ক্রস-প্রোভাইডার চেক:** দুই সোর্সের দাম > 0.5×ATR বিচ্যুত হলে সতর্ক/NEUTRAL।
- **ব্রোকার দাম-সংরেখণ:** `brokerOffsetPips` + `brokerSpreadPips` কনফিগ (Exness/MT5 আলাদা)। বিশ্লেষণ-দাম → ব্রোকার-দামে রূপান্তর করে এন্ট্রি/SL দেখানো। ব্যবহারকারী MT5 Specification থেকে মান বসাতে পারে।
- **DEMO নীতি:** simulated → actionable সাজেশন বন্ধ (P0.1), শুধু শিক্ষামূলক প্রিভিউ।

## ৫.২ কস্ট মডেল (R2 ঠিক)
### ইনপুট (প্রতি ব্রোকার/অ্যাসেট)
| প্যারামিটার | উৎস | ডিফল্ট |
|---|---|---|
| spreadPips | ব্রোকার spec / ব্যবহারকারী | gold ~20–35 pip, fx ~1–2 pip |
| commissionPerLot | ব্রোকার | Exness Raw ~$3.5/lot/side; Standard $0 |
| swapPerLot/night | ব্রোকার | ঐচ্ছিক; hold-অনুযায়ী |
| contractSize | বিদ্যমান broker layer | gold 100, fx 100k |
### গণনা
```
spreadPrice   = spreadPips * pipSize
commissionR   = (commissionPerLot * lots) / riskUsd      # অথবা per-oz রূপান্তর
costPrice     = spreadPrice + commissionPerLot/contractSize
costR         = costPrice / riskPrice
rrAfterCost   = (rewardPrice − costPrice) / (riskPrice + costPrice)
expectancyAfterCost = pWin*rrAfterCost − (1−pWin) − swapR
```
### গেট
- `rrAfterCost < 1.5` → NEUTRAL/CAUTION।
- নিউজ/রোলওভার উইন্ডোয় spread × 2–3 ধরে পুনঃগণনা।

## ৫.৩ ভ্যালিডেশন পদ্ধতি (R7 ঠিক) — বিশ্বমানের প্রমাণ
### ক) Walk-Forward Analysis (WFA)
```
for each window:
    train = [t0, t1]  → ওয়েট/থ্রেশহোল্ড ফিট
    test  = [t1+embargo, t2]  → OOS expectancy মাপা
    roll forward
```
- **Embargo:** train/test-এর মাঝে gap (leakage প্রতিরোধ)।
- **Purged K-Fold:** ওভারল্যাপিং লেবেল বাদ।
- acceptance: OOS expectancy ≥ +0.20R, PF ≥ 1.5, ECE ≤ 0.05।

### খ) ক্যালিব্রেশন যাচাই
- Reliability diagram (predicted pWin বনাম observed win-rate, ১০ বিন)।
- **ECE** = Σ (n_bin/N)·|acc_bin − conf_bin| ≤ 0.05।
- Brier score ≤ 0.22।

### গ) Monte Carlo / robustness
- ট্রেড-ক্রম shuffle করে 1000 বার → drawdown বিতরণ; 95th percentile maxDD ≤ 8R।
- প্যারামিটার ±20% jitter → edge স্থির থাকলে robust।
- কস্ট ±50% sensitivity → edge ধনাত্মক থাকলে নিরাপদ।

### ঘ) Go/No-Go গেট (প্রতিটি ফেজ শিপের আগে)
| গেট | থ্রেশহোল্ড |
|---|---|
| OOS expectancy | ≥ +0.20R |
| Profit Factor | ≥ 1.5 |
| ECE | ≤ 0.05 |
| MaxDD (95th) | ≤ 8R / ১০০ ট্রেড |
| Node↔PHP প্যারিটি | ১০% |
| হার্নেস | সবুজ |
| কস্ট-পরবর্তী RR | ≥ 1.5 |

কোনো গেট ব্যর্থ → শিপ নয়, ফেজ পুনঃকাজ।

## ৫.৪ edgeStore (expectancy-গেটের ডেটা)
- উৎস: WFA রিপ্লে (লাইভ-সমতুল্য: HTF+learning+কস্ট+TP1/TP2)।
- scope-কি: `asset|tf|regime|strategy`।
- ফিল্ড: trades, winRate, expectancyR, profitFactor, maxDD, updatedAt।
- TTL: ২৪ ঘণ্টা; নতুন ক্যান্ডেল এলে পুনঃগণনা (cron/অন-ডিমান্ড)।
- MIN_SAMPLES = 30; কম হলে CAUTION (BLOCK নয়)।
- Node Map + PHP cache ফাইল; প্যারিটি।

## ৫.৫ নিউজ ক্যালেন্ডার (R6/P3)
- ফ্রি সোর্স: ForexFactory JSON mirror / investing.com calendar (একাধিক ফলব্যাক)।
- high-impact (লাল) ইভেন্টের ±30 মিনিট → blackout → NEUTRAL।
- বিদ্যমান NFP-ফলব্যাক রাখা; সোর্স ব্যর্থ হলে রক্ষণশীল উইন্ডো।

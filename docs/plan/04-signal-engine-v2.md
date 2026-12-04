# ০৪ — সিগন্যাল ইঞ্জিন v2 (কোর আলফা)

## ৪.১ রেজিম-সুইচিং (R4 ঠিক)
বিদ্যমান `snap.regime` (TRENDING/RANGING/VOLATILE) + ADX + BB-width percentile দিয়ে রাউট:
```
if regime == VOLATILE or session THIN or newsBlackout:
    → NO TRADE (বা অতি-রক্ষণশীল)
elif regime == TRENDING (ADX ≥ 25, BB-width ≥ 60th pct):
    → strategy set = {trend-pullback, trend-breakout}
elif regime == RANGING (ADX < 20, BB-width ≤ 40th pct):
    → strategy set = {range-fade}
else:
    → strategy set = {trend-pullback} (সতর্ক)
```
**নিয়ম:** নির্বাচিত সেটের বাইরের কৌশলের ভোট **যোগ হয়ে না**। ফলে রেঞ্চে "overbought → SELL" ট্রেন্ড-বিপরীত noise আসে না; ট্রেন্ডে মিন-রিভার্শন ট্রেন্ডের বিরোধিতা করে না।

## ৪.২ কৌশল-প্রার্থী (R4 ঠিক)
প্রতিটি কৌশল স্বয়ংসম্পূর্ণ `{side, entry, sl, tp1, tp2, confluence}` দেয়:
- **trend-pullback:** HTF+LTF ট্রেন্ড একমত; দাম EMA20/VWAP-এ pullback; structure SL; TP = 2R/3R।
- **trend-breakout:** Donchian/structure ব্রেকআউট + volume spike; SL ব্রেক-লেভেলের বাইরে; TP measured-move।
- **range-fade:** রেঞ্জ-সীমায় (BB/pivot/structure) rejection candle; SL সীমার বাইরে; TP রেঞ্জ-মিড/বিপরীত সীমা।

সেরা প্রার্থী = সর্বোচ্চ **cost-adjusted expected value** (৪.৪), tie হলে বেশি confluence।

## ৪.৩ কস্ট মডেল (R2 ঠিক) — বিস্তৃত `05`-এ
```
riskPrice = |entry − sl|
costPrice = spreadPrice + commissionPerLot/(contractSize) + swapHoldEstimate
costR     = costPrice / riskPrice
rrAfterCost = (tp1 − entry − costPrice) / (riskPrice + costPrice)   # BUY
```
**গেট:** `rrAfterCost < 1.5` → NEUTRAL (বা CAUTION → কম-আস্থা)।

## ৪.৪ Expectancy-গেট (R1 ঠিক) — কোর
`edgeStore` থেকে scope-ভিত্তিক ঐতিহাসিক edge:
```
scope = asset | tf | regime | strategy
edge  = edgeStore.lookup(scope)          # walk-forward, কস্ট-পরবর্তী
if edge.trades < MIN_SAMPLES (30):
    gate = CAUTION (confidence cap medium)   # অপর্যাপ্ত নমুনা
elif edge.expectancyR < 0:
    gate = BLOCK → signal = NEUTRAL
elif edge.expectancyR < 0.15:
    gate = CAUTION → confidence cap medium
else:
    gate = PASS
```
**ফল:** নেতিবাচক-এজ পেয়ারে আর BUY/SELL আসে না। এটিই "বাস্তবের কাছাকাছি"র প্রধান চাবি।

## ৪.৫ ক্যালিব্রেটেড সম্ভাবনা (R3/R5 ঠিক)
ফিচার ভেক্টর `x` (net-score, okCount, ADX, regime, HTF-align, rrAfterCost, edge, …) → লজিস্টিক স্কোর → isotonic ক্যালিব্রেশন:
```
raw   = sigmoid(w·x + b)               # ওয়েট walk-forward-টিউনড
pWin  = isotonic(raw)                  # ক্যালিব্রেশন ম্যাপ (JSON আর্টিফ্যাক্ট)
expectedR = pWin * rrAfterCost − (1 − pWin) * 1
ci95  = wilson(pWin, edge.trades)
```
**গেট:** `pWin < 0.5` বা `expectedR ≤ 0` → NEUTRAL।
**ক্যালিব্রেশন মান:** ECE (expected calibration error) ≤ 0.05; reliability diagram ডায়াগোনালের কাছে।

## ৪.৬ ওয়েট ক্যালিব্রেশন পদ্ধতি (R3 ঠিক)
অফলাইন স্ক্রিপ্ট `scripts/calibrate-weights.mjs`:
1. ঐতিহাসিক ক্যান্ডেল থেকে ফিচার + লেবেল (TP1-আগে-SL?) সংগ্রহ।
2. **Purged K-Fold CV** (leakage এড়াতে fold-এর মাঝে embargo)।
3. লজিস্টিক রিগ্রেশন / গ্রেডিয়েন্ট বুস্টিং দিয়ে ওয়েট ফিট।
4. isotonic ক্যালিব্রেশন আলাদা hold-out-এ।
5. আর্টিফ্যাক্ট `calibration.json` (ওয়েট + isotonic ম্যাপ) — Node/PHP উভয়ে লোড।
6. **OOS acceptance:** expectancy ≥ baseline + 0.1R, ECE ≤ 0.05, PF ≥ 1.5।

## ৪.৭ সেলফ-লার্নিং উন্নতি (R8 ঠিক)
- হিস্ট্রি cap 60 → 500+ (অটো-আউটকাম ট্র্যাকিং)।
- বেয়েসিয়ান শ্রিংকেজ: `mult = 1 + (wr − prior) * n/(n + k)`, prior=0.5, k=10 (দ্রুত কিন্তু স্থির)।
- প্রতিটি resolved সিগন্যাল অটো-লার্ন (লাইভ-ওনলি), ম্যানুয়াল ফিডব্যাক ওভাররাইড।
- scope-ভিত্তিক (asset|tf|regime|strategy) edge আপডেট → edgeStore।

## ৪.৮ প্যারিটি ও টেস্ট
- প্রতিটি নতুন ফাংশনের PHP মিরর (`tb_regime_route`, `tb_strategy_*`, `tb_cost_model`, `tb_edge_gate`, `tb_calibrate`)।
- হার্নেস: গেট ইউনিট চেক (BLOCK/CAUTION/PASS), কস্ট গণনা, probability সীমা।
- গোল্ডেন ফিক্সচার: স্থির ক্যান্ডেল-সিরিজ → প্রত্যাশিত সিদ্ধান্ত (Node==PHP)।
- বিস্তৃত `08-test-plan.md`।

## ৪.৯ ফলব্যাক ও ফিচার-ফ্ল্যাগ
- `ENGINE_V2=1` ফ্ল্যাগ; বন্ধ থাকলে বিদ্যমান net-vote ইঞ্জিন।
- ক্যালিব্রেশন আর্টিফ্যাক্ট অনুপস্থিত → `calibration: UNCALIBRATED`, probability লুকানো, rule-engine ফলব্যাক।
- edgeStore খালি → CAUTION (BLOCK নয়), যাতে নতুন পেয়ার পুরোপুরি বন্ধ না হয়।

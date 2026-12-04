# ০৬ — AI প্যানেল v2 (ফ্রি মডেল, এজ-অ্যাওয়ার, ওয়েটেড)

## নীতি
- AI **আলফা-উৎস নয়**; এটি একটি **স্যানিটি/কনফ্লুয়েন্স ওভারলে**। চূড়ান্ত লেভেল/স্কোর সর্বদা rule-engine থেকে।
- শুধু **ফ্রি-টিয়ার** মডেল: Gemini (gemini-2.5-flash), OpenRouter `:free`, Groq free।
- কী না থাকলে rule-engine একাই চলে (গ্রেসফুল ডিগ্রেড)।

## ৬.১ এজ-অ্যাওয়ার প্রম্পট (R9 ঠিক)
বিদ্যমান প্রম্পটে যোগ:
```
Historical edge (walk-forward, cost-adjusted):
  scope: asset|tf|regime|strategy
  trades: N, winRate: X%, expectancyR: Y, profitFactor: Z
Calibrated probability: pWin = P, expectedR = E
Cost: spread S pip, rrAfterCost = R
```
মডেলকে বলা হয়: "ঐতিহাসিক edge ও কস্ট বিবেচনা করো; edge নেতিবাচক হলে NEUTRAL-এর পক্ষে থাকো।" ফলে মডেল প্রমাণ-অ্যাওয়ার, অনুমান-নির্ভর নয়।

## ৬.২ ওয়েটেড ভোট (R9 ঠিক)
প্রতিটি মডেলের ট্র্যাক-রেকর্ড রাখা (ঐতিহাসিক ভোটের নির্ভুলতা):
```
weight_m = 0.5 + accuracy_m            # 0.5..1.5
consensusScore = Σ weight_m * vote_m(side)
veto if weightedAgainst > 0.6 * totalWeight
```
- নতুন মডেল weight=1 (নিরপেক্ষ); ২০+ resolved ভোটের পর accuracy আপডেট।
- accuracy = ঐতিহাসিক ভোটের দিক সঠিক হওয়ার হার (TP1/SL গ্রেডিং)।
- প্যারিটি: PHP-তেও একই ওয়েট গণনা।

## ৬.৩ স্ট্রাকচার্ড আউটপুট + ক্যালিব্রেশন
মডেল JSON দেয়:
```json
{"signal":"BUY|SELL|NEUTRAL","confidence":"low|medium|high",
 "pWin":0.0-1.0,"reasonEn":"...","reasonBn":"..."}
```
- `pWin` ঐচ্ছিক; দিলে ক্যালিব্রেশন ম্যাপ দিয়ে সংশোধন।
- বিদ্যমান anti-hallucination number guard + RSI/HTF sanity + real-Bengali চেক বহাল।
- ভোটের reason শুধু একমত মডেল থেকে (বিদ্যমান ফিক্স বহাল)।

## ৬.৪ কোয়া, ক্যাশ ও ফলব্যাক
- প্রতি-প্রোভাইডার 9s টাইমআউট; ব্যর্থ হলে সেই ভোট বাদ।
- ক্যাশ-কি: `asset|tf|signal|confidence|okCount|edgeScope` (edge বদলালে নতুন ভোট)।
- TTL ১০ মিনিট; ফ্রি-কোয়া বাঁচাতে।
- দৈনিক কল-সীমা (কনফিগারেবল); সীমা পেরোলে rule-engine-ওনলি।
- একাধিক প্রোভাইডার → একটি ব্যর্থ হলে অন্যগুলো চলে।

## ৬.৫ ভেটো/কনফিডেন্স নিয়ম (বিদ্যমান + উন্নতি)
- weighted majority দ্বিমত → VETO (NEUTRAL + low + levels cleared + neutral management)।
- সর্বসম্মত HIGH (≥২ মডেল) + ৫/৬ চেক + edge PASS → confidence +১ ধাপ।
- নইলে দুর্বলতম একমত মডেলের আস্থায় নামানো।
- NEUTRAL rule-signal কখনো আপগ্রেড নয়; ভিন্নমতের reason ধার নয়।

## ৬.৬ মডেল নির্বাচন (ফ্রি)
| প্রোভাইডার | ডিফল্ট মডেল | ওভাররাইড |
|---|---|---|
| Gemini | gemini-2.5-flash | GEMINI_MODEL |
| OpenRouter | meta-llama/llama-3.3-70b-instruct:free | OPENROUTER_MODEL |
| Groq | llama-3.3-70b-versatile | GROQ_MODEL |
- ব্যবহারকারী যেকোনো `:free` মডেল বসাতে পারে।
- ভবিষ্যতে নতুন ফ্রি মডেল যোগ সহজ (প্রোভাইডার-অ্যাগনস্টিক কল)।

## ৬.৭ টেস্ট
- ওয়েটেড ভোট ইউনিট চেক (veto/raise/lower/mixed)।
- এজ-অ্যাওয়ার প্রম্পট স্ন্যাপশট।
- Node↔PHP প্যারিটি (ভোট গণনা ওয়েটসহ)।
- কোয়া-সীমা ফলব্যাক চেক।

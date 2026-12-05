# ১১ — NVIDIA Nemotron মডেল সংযোগ (ব্যবহারকারীর কোড থেকে)

## ব্যবহারকারীর কোড
```python
client = OpenAI(base_url="https://integrate.api.nvidia.com/v1", api_key=os.environ["NVIDIA_API_KEY"])
completion = client.chat.completions.create(
  model="nvidia/nemotron-3.5-super-vl-120b-a12b",
  messages=[...], temperature=1, top_p=0.95, max_tokens=16384,
  seed=42, extra_body={"chat_template_kwargs": {"enable_thinking": True}}, stream=True)
```

## যা আগে থেকেই মিলে যায়
- NVIDIA প্রোভাইডার আছে: baseUrl=`https://integrate.api.nvidia.com/v1`, keyEnv=`NVIDIA_API_KEY`, adapter=openai। কোডের সাথে হুবহু।

## যা যোগ হচ্ছে
1. **মডেল অনুমোদন:** `nvidia/nemotron-3.5-super-vl-120b-a12b` → NVIDIA-র `approvedFreeModels`-এ (declared-free; বিলিং সতর্কতা বহাল)।
2. **per-model `modelParams`:** প্রোভাইডার কনফিগে মডেল-ভিত্তিক অতিরিক্ত body প্যারামিটার। openai অ্যাডাপ্টার এগুলো request body-তে মার্জ করে। কোড থেকে পোর্ট: `temperature=1, top_p=0.95, max_tokens=16384, seed=42, chat_template_kwargs={enable_thinking:true}`।
   - `stream`/`parallel_tool_calls` বাদ — অ্যাডাপ্টার non-streaming, টুল নেই (ডেমো-নির্দিষ্ট)।
   - সব প্যারামিটার `providers.json`-এ সম্পাদনাযোগ্য — কোড বদলাতে হয় না।
3. **timeout:** ধীর reasoning মডেলের জন্য per-model `timeoutMs` (120s) — body থেকে আলাদা করে transport-এ পাঠানো হয়। PHP `tb_ai_http`-এ ঐচ্ছিক timeout প্যারামিটার।
4. **ট্যাগ:** deriveTags-এ ৩-সংখ্যার B সাইজ (120b) → big; discovery-তে enable_thinking চালু থাকলে → reasoning ট্যাগ (র‍্যাঙ্কিংয়ে বিশ্লেষণের জন্য এগিয়ে)।

## নিরাপত্তা/সততা অপরিবর্তিত
- শুধু ফ্রি/অনুমোদিত মডেল (FREE_ONLY লক); NVIDIA ক্রেডিট-ভিত্তিক — বিলিং সতর্কতা বহাল।
- key কখনো ব্রাউজারে ফেরত না; গোপনীয়তা ফিল্টার; ডিসক্লেইমার।
- মডেলটি ভিশন-ল্যাঙ্গুয়েজ হলেও এখানে টেক্সট বিশ্লেষণে ব্যবহার হয়।

## সক্রিয়করণ ফিক্স (key দেওয়ার পর মডেল নিষ্ক্রিয় থাকার সমস্যা)
- সমস্যা: Node-র key-route ও provider-test দ্রুত probe-তে সব মডেলকে ১২s cap করত → Nemotron-এর মতো ধীর reasoning মডেল probe-তে ফেল করে নিষ্ক্রিয় থেকে যেত। PHP আগে থেকেই মডেলের নিজস্ব timeout (১২০s) ব্যবহার করত — parity gap।
- ফিক্স: `autoSetupProbeTimeoutMs(modelTimeoutMs)` helper — সাধারণত ১২s, কিন্তু মডেলের `timeoutMs` বড় হলে সেটাই (Nemotron ১২০s)। দুটো quick-জায়গায় ব্যবহৃত। PHP-র সাথে প্যারিটি।
- মডেল সক্রিয় করার পথ: key যোগ (auto-setup) অথবা "সব পরীক্ষা করুন" / "এখনই খুঁজুন"; নিষ্ক্রিয় মডেল চালু করলে testing→probe→active।

## টেস্ট
- modelParams body-মার্জ Node↔PHP প্যারিটি (মক ট্রান্সপোর্ট)।
- timeout পাসথ্রু; discovery মডেল+ট্যাগ; isFreeModel অনুমোদিত।

## ধাপ
- [x] পরিকল্পনা
- [x] providers.json + modelParams (Node+PHP)
- [x] timeout + ট্যাগ
- [x] টেস্ট (AI 174/0, মোট 716/0) + বিল্ড + ZIP অডিট + লাইভ স্মোক 9/0 + PR

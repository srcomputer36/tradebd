/**
 * ============================================================================
 *  Tradebd — ফ্রি AI প্রোভাইডার + চ্যাট রুট (ধাপ ৩)
 * ============================================================================
 *  সব রুট অ্যাডমিন-গেটেড (লগইন + CSRF)। key শুধু সার্ভারে; ব্রাউজারে কখনো
 *  key পাঠানো হয় না — শুধু "key আছে/নেই" স্ট্যাটাস দেখানো হয়।
 *  রুটগুলো /api/analysis/bot/ai/* ও /api/analysis/bot/chat।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';
import { loadKnowledge } from './server-forex-bot';
import { getMarketContext, dataKeys } from './server-forex-data';
import {
  effectiveProviders, loadSettings, saveSettings, loadRegistry, saveRegistry, loadUsage, saveUsage,
  getKeys, getAccount, providerStatus, runDiscovery, probeModel, runAI, buildChatMessages,
  setProviderKey, removeProviderKey,
  fetchTransport, FREE_ONLY, BOT_DISCLAIMER, type Provider, type ModelEntry,
} from './server-ai-providers';

const BASE = '/api/analysis/bot';

/** এনভায়রনমেন্ট + রেজিস্ট্রি থেকে কনটেক্সট তৈরি (key ম্যাপ, ফ্রি তালিকা ইত্যাদি)। */
function gatherContext() {
  const settings = loadSettings();
  const registry = loadRegistry();
  const usage = loadUsage();
  const providers = effectiveProviders(settings);
  const keyMap: Record<string, string[]> = {};
  const accountMap: Record<string, string> = {};
  const discoveredFree: Record<string, string[]> = {};
  for (const p of providers) {
    keyMap[p.id] = getKeys(p);
    accountMap[p.id] = getAccount(p);
    discoveredFree[p.id] = registry.models.filter(m => m.providerId === p.id && m.free && m.removedAt === 0).map(m => m.modelId);
  }
  return { settings, registry, usage, providers, keyMap, accountMap, discoveredFree };
}

function cleanStr(v: any, max: number): string { return String(v ?? '').trim().slice(0, max); }

export function registerForexAiRoutes(app: Express): void {
  /* ---------- প্রোভাইডার তালিকা + স্ট্যাটাস ---------- */
  app.get(`${BASE}/ai/providers`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const ctx = gatherContext();
    res.json({
      status: 'success',
      freeOnly: FREE_ONLY,
      freeOnlyLocked: true,
      providers: providerStatus(ctx.providers, ctx.settings, ctx.usage, ctx.registry, ctx.keyMap, Date.now()),
    });
  });

  /* ---------- মডেল রেজিস্ট্রি ---------- */
  app.get(`${BASE}/ai/models`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const ctx = gatherContext();
    const pname = new Map(ctx.providers.map(p => [p.id, p.name]));
    const models = ctx.registry.models.map(m => ({ ...m, providerName: pname.get(m.providerId) || m.providerId, disabled: ctx.settings.disabledModels.includes(m.id) }));
    res.json({ status: 'success', count: models.length, models, lastDiscoveryAt: ctx.settings.lastDiscoveryAt });
  });

  /* ---------- সেটিংস (শুধু-ফ্রি সুইচ বন্ধ করা যায় না) ---------- */
  app.get(`${BASE}/ai/settings`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const s = loadSettings();
    res.json({ status: 'success', secondOpinion: s.secondOpinion, dailyDiscovery: s.dailyDiscovery, freeOnly: FREE_ONLY, freeOnlyLocked: true });
  });
  app.post(`${BASE}/ai/settings`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const s = loadSettings();
    if (typeof req.body?.secondOpinion === 'boolean') s.secondOpinion = req.body.secondOpinion;
    if (typeof req.body?.dailyDiscovery === 'boolean') s.dailyDiscovery = req.body.dailyDiscovery;
    // freeOnly ইচ্ছাকৃতভাবে উপেক্ষা করা হয় — কোডে স্থায়ী চালু।
    if (!saveSettings(s)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', secondOpinion: s.secondOpinion, dailyDiscovery: s.dailyDiscovery, freeOnly: FREE_ONLY, freeOnlyLocked: true });
  });

  /* ---------- প্যানেল থেকে key সংযোগ (নিরাপদ: key শুধু সার্ভারে জমা হয়) ---------- */
  app.post(`${BASE}/ai/keys`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const providerId = cleanStr(req.body?.providerId, 40);
    const key = String(req.body?.key ?? '').trim();
    const p = ctx.providers.find(x => x.id === providerId);
    if (!p) return res.status(404).json({ status: 'error', error: 'প্রোভাইডার নেই।' });
    if (key.length > 1000) return res.status(400).json({ status: 'error', error: 'key অনেক বড় (সর্বোচ্চ ১০০০ অক্ষর)।' });
    if (!key || /\s/.test(key.replace(/,/g, ''))) return res.status(400).json({ status: 'error', error: 'সঠিক key দিন (কমা ছাড়া ফাঁক/নতুন লাইন থাকবে না)।' });
    if (!setProviderKey(providerId, key)) return res.status(500).json({ status: 'error', error: 'key সংরক্ষণ ব্যর্থ হয়েছে।' });
    // key বসানোর সাথে সাথেই নিজে থেকে মডেল খুঁজে পরীক্ষা করে সক্রিয় করি (ব্যবহারকারীকে আলাদা কিছু চাপতে হয় না)।
    const ctx2 = gatherContext();
    const quick = (url: string, o: any) => fetchTransport(url, { ...o, timeoutMs: 12000 });
    let autoSetup = { added: 0, active: 0, ok: false };
    try {
      const r = await runDiscovery({ providers: ctx2.providers, settings: ctx2.settings, registry: ctx2.registry, keyMap: ctx2.keyMap, accountMap: ctx2.accountMap, transport: quick, onlyProviderId: providerId, probeLimit: 5 });
      saveRegistry(r.registry); saveSettings(r.settings);
      autoSetup = { added: r.added, active: r.active, ok: r.active > 0 };
    } catch { /* discovery ব্যর্থ হলেও key জমা থাকে; পরে আবার চেষ্টা করা যায় */ }
    // key কখনো ফেরত পাঠানো হয় না — শুধু স্ট্যাটাস ও সেটআপ ফল।
    res.json({ status: 'success', providerId, keyPresent: true, keyCount: getKeys(p).length, keySource: 'panel', autoSetup });
  });
  app.post(`${BASE}/ai/keys/remove`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const providerId = cleanStr(req.body?.providerId, 40);
    const p = ctx.providers.find(x => x.id === providerId);
    if (!p) return res.status(404).json({ status: 'error', error: 'প্রোভাইডার নেই।' });
    if (!removeProviderKey(providerId)) return res.status(500).json({ status: 'error', error: 'মুছে ফেলা ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', providerId, keyPresent: getKeys(p).length > 0, keyCount: getKeys(p).length });
  });

  /* ---------- এখনই খুঁজুন (auto-discovery) ---------- */
  app.post(`${BASE}/ai/discover`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: fetchTransport });
    saveRegistry(r.registry); saveSettings(r.settings);
    res.json({ status: 'success', added: r.added, removed: r.removed, count: r.registry.models.length, lastDiscoveryAt: r.settings.lastDiscoveryAt });
  });

  /* ---------- সব পরীক্ষা করুন ---------- */
  app.post(`${BASE}/ai/test-all`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const now = Date.now();
    const results: Array<{ id: string; ok: boolean; ms: number }> = [];
    for (const m of ctx.registry.models) {
      if (m.removedAt > 0) continue;
      const p = ctx.providers.find(x => x.id === m.providerId);
      const keys = p ? ctx.keyMap[p.id] : [];
      if (!p || !p.enabled || keys.length === 0) continue;
      const probe = await probeModel(p, m.modelId, keys[0], ctx.accountMap[p.id] || '', fetchTransport);
      m.lastTestAt = now; m.lastTestOk = probe.ok;
      if (probe.ok) { m.avgMs = m.avgMs ? Math.round((m.avgMs + probe.ms) / 2) : probe.ms; m.status = 'active'; m.failStreak = 0; m.cooldownUntil = 0; ctx.settings.lastSuccess[p.id] = now; }
      else if (m.status === 'testing') m.status = 'inactive';
      results.push({ id: m.id, ok: probe.ok, ms: probe.ms });
    }
    saveRegistry(ctx.registry); saveSettings(ctx.settings);
    res.json({ status: 'success', tested: results.length, passed: results.filter(r => r.ok).length, results });
  });

  /* ---------- প্রোভাইডার চালু/বন্ধ ---------- */
  app.post(`${BASE}/ai/providers/:id/toggle`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: 'error', error: 'প্রোভাইডার নেই।' });
    const s = ctx.settings;
    s.overrides[p.id] = { ...(s.overrides[p.id] || {}), enabled: !p.enabled };
    if (!saveSettings(s)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ।' });
    res.json({ status: 'success', id: p.id, enabled: !p.enabled });
  });

  /* ---------- অগ্রাধিকার বদল ---------- */
  app.post(`${BASE}/ai/providers/:id/priority`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: 'error', error: 'প্রোভাইডার নেই।' });
    const pr = Math.max(1, Math.min(99, Math.round(Number(req.body?.priority) || p.priority)));
    const s = ctx.settings;
    s.overrides[p.id] = { ...(s.overrides[p.id] || {}), priority: pr };
    if (!saveSettings(s)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ।' });
    res.json({ status: 'success', id: p.id, priority: pr });
  });

  /* ---------- একটি প্রোভাইডারের key কাজ করছে কি না পরীক্ষা ---------- */
  app.post(`${BASE}/ai/providers/:id/test`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const p = ctx.providers.find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ status: 'error', error: 'প্রোভাইডার নেই।' });
    const keys = ctx.keyMap[p.id] || [];
    if (!keys.length) return res.json({ status: 'success', id: p.id, ok: false, keyPresent: false, modelsFound: 0, active: 0, detailBn: 'key নেই — আগে key যুক্ত করুন।' });
    try {
      const quick = (url: string, o: any) => fetchTransport(url, { ...o, timeoutMs: 12000 });
      const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: quick, onlyProviderId: p.id, probeLimit: 3 });
      saveRegistry(r.registry); saveSettings(r.settings);
      const mine = r.registry.models.filter(m => m.providerId === p.id && m.removedAt === 0);
      const modelsFound = mine.length;
      const active = mine.filter(m => m.status === 'active').length;
      const ok = modelsFound > 0;
      const detailBn = ok ? `কাজ করছে — ${modelsFound}টি মডেল পাওয়া গেছে, ${active}টি সক্রিয়।` : 'key দিয়ে মডেল পাওয়া যায়নি — key ভুল বা প্রোভাইডার অনুপলব্ধ হতে পারে।';
      res.json({ status: 'success', id: p.id, ok, keyPresent: true, modelsFound, active, detailBn });
    } catch {
      res.json({ status: 'success', id: p.id, ok: false, keyPresent: true, modelsFound: 0, active: 0, detailBn: 'পরীক্ষা করা যায়নি — নেটওয়ার্ক/প্রোভাইডার ত্রুটি।' });
    }
  });

  /* ---------- নতুন প্রোভাইডার যোগ (কোড না ছুঁয়ে) ---------- */
  app.post(`${BASE}/ai/providers`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const id = cleanStr(req.body?.id, 40).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const name = cleanStr(req.body?.name, 80);
    const baseUrl = cleanStr(req.body?.baseUrl, 200).replace(/\/+$/, '');
    const keyEnv = cleanStr(req.body?.keyEnv, 60).toUpperCase().replace(/[^A-Z0-9_]/g, '');
    const adapter = (['openai', 'gemini', 'cloudflare', 'hf'].includes(req.body?.adapter) ? req.body.adapter : 'openai') as Provider['adapter'];
    if (!id || !name || !/^https?:\/\//.test(baseUrl) || !keyEnv) {
      return res.status(400).json({ status: 'error', error: 'id, name, https baseUrl ও keyEnv দিন।' });
    }
    const ctx = gatherContext();
    if (ctx.providers.some(p => p.id === id)) return res.status(409).json({ status: 'error', error: 'এই id আগে থেকেই আছে।' });
    const np: Provider = {
      id, name, adapter, baseUrl, keyEnv, modelsEndpoint: cleanStr(req.body?.modelsEndpoint, 120) || '/models',
      freeRule: 'declared', approvedFreeModels: Array.isArray(req.body?.approvedFreeModels) ? req.body.approvedFreeModels.map((x: any) => cleanStr(x, 120)).filter(Boolean) : [],
      limits: { perMinute: 20, perDay: 200 }, priority: 50, enabled: true, billingWarning: true, extraHeaders: {},
      note_bn: 'অ্যাডমিন ফর্ম থেকে যোগ করা। শুধু অনুমোদিত ফ্রি মডেল ব্যবহার হবে।',
    };
    const s = ctx.settings;
    s.extraProviders.push(np);
    s.changeLog.push({ at: Date.now(), kind: 'info', messageBn: `নতুন প্রোভাইডার যোগ: ${name} (${id})` });
    if (!saveSettings(s)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ।' });
    res.json({ status: 'success', provider: np });
  });

  /* ---------- মডেল চালু/বন্ধ/ফিরিয়ে আনা ---------- */
  app.post(`${BASE}/ai/models/toggle`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const ctx = gatherContext();
    const id = cleanStr(req.body?.id, 200); // id-তে '/' থাকতে পারে, তাই body থেকে নিই
    const m = ctx.registry.models.find(x => x.id === id);
    if (!m) return res.status(404).json({ status: 'error', error: 'মডেল নেই।' });
    const s = ctx.settings;
    const enable = req.body?.enabled !== false;
    if (!enable) { if (!s.disabledModels.includes(id)) s.disabledModels.push(id); }
    else {
      s.disabledModels = s.disabledModels.filter(x => x !== id);
      if (m.status === 'inactive' && m.removedAt === 0) m.status = 'testing';
      if (m.status === 'cooldown') { m.cooldownUntil = 0; m.failStreak = 0; m.status = 'active'; }
    }
    saveSettings(s); saveRegistry(ctx.registry);
    res.json({ status: 'success', id, enabled: enable, modelStatus: m.status });
  });

  /* ---------- পরিবর্তনের ইতিহাস ---------- */
  app.get(`${BASE}/ai/history`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const s = loadSettings();
    res.json({ status: 'success', changeLog: [...s.changeLog].reverse().slice(0, 100) });
  });

  /* ---------- বিশ্লেষণ চ্যাট ---------- */
  app.post(`${BASE}/chat`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const question = cleanStr(req.body?.question, 2000);
    const pair = cleanStr(req.body?.pair, 40);
    const tf = cleanStr(req.body?.tf, 10);
    if (!question) return res.status(400).json({ status: 'error', error: 'প্রশ্ন লিখুন।' });
    const ctx = gatherContext();
    const knowledge = loadKnowledge();
    // ধাপ ৫: পেয়ার/টাইমফ্রেম দিলে আসল মার্কেট ডেটা এনে যাচাই করি (ডেমো নয়)।
    let marketSummary: string | undefined;
    let marketVerdict: string | undefined;
    let marketSource: string | null = null;
    if (pair && tf) {
      try {
        const mctx = await getMarketContext(pair, tf, { knowledge, keyMap: dataKeys(), transport: fetchTransport });
        marketSummary = mctx.summaryBn; marketVerdict = mctx.verdict; marketSource = mctx.chosen;
      } catch { /* ডেটা আনতে ব্যর্থ → অসম্পূর্ণ বার্তা যাবে */ }
    }
    const messages = buildChatMessages(knowledge, question, pair, tf, marketSummary);
    const result = await runAI({
      task: 'analysis', messages, registry: ctx.registry, providers: ctx.providers, usage: ctx.usage,
      settings: ctx.settings, keyMap: ctx.keyMap, accountMap: ctx.accountMap, discoveredFree: ctx.discoveredFree,
      transport: fetchTransport,
      onModelUpdate: (m: ModelEntry) => { const i = ctx.registry.models.findIndex(x => x.id === m.id); if (i >= 0) ctx.registry.models[i] = m; },
      onUsage: (u) => { ctx.usage.providers = u.providers; ctx.usage.models = u.models; },
    });
    saveRegistry(ctx.registry); saveUsage(ctx.usage);
    if (result.ok && result.providerId) { ctx.settings.lastSuccess[result.providerId] = Date.now(); saveSettings(ctx.settings); }
    if (!result.ok) {
      return res.json({ status: 'error', error: result.error, tried: result.tried, disclaimer: BOT_DISCLAIMER });
    }
    // দ্বিতীয় মতামত না মিললে ট্রেড নয়
    if (result.secondOpinion && !result.secondOpinion.agree) {
      return res.json({ status: 'success', answer: 'মডেলগুলো একমত নয়, এখন ট্রেড নয়।\n\n' + result.text, providerId: result.providerId, modelId: result.modelId, secondOpinion: result.secondOpinion, marketVerdict, marketSource, disclaimer: BOT_DISCLAIMER });
    }
    res.json({ status: 'success', answer: result.text, providerId: result.providerId, modelId: result.modelId, secondOpinion: result.secondOpinion, marketVerdict, marketSource, disclaimer: BOT_DISCLAIMER });
  });

  /* ---------- দৈনিক auto-discovery (প্রতি ঘণ্টায় চেক, ২৪ ঘণ্টা পরপর চলে) ---------- */
  const dailyTimer = setInterval(async () => {
    try {
      const s = loadSettings();
      if (!s.dailyDiscovery) return;
      if (Date.now() - (s.lastDiscoveryAt || 0) < 24 * 3600 * 1000) return;
      const ctx = gatherContext();
      if (!Object.values(ctx.keyMap).some(k => k.length > 0)) return; // key নেই → কিছু করার নেই
      const r = await runDiscovery({ providers: ctx.providers, settings: ctx.settings, registry: ctx.registry, keyMap: ctx.keyMap, accountMap: ctx.accountMap, transport: fetchTransport });
      saveRegistry(r.registry); saveSettings(r.settings);
    } catch { /* নীরব ব্যর্থতা — পরের চেষ্টায় আবার হবে */ }
  }, 3600 * 1000);
  if (typeof dailyTimer.unref === 'function') dailyTimer.unref();
}

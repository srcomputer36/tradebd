/**
 * ============================================================================
 *  Tradebd — ফরেক্স বিশ্লেষণ বট (আলাদা মডিউল)
 * ============================================================================
 *  এই ফাইলটি বটের সার্ভার-দিকের কাজ করে। নতুনদের জন্য সহজ রাখা হয়েছে:
 *   - সব নলেজ একটি JSON ফাইলে জমা হয় (ডেটাবেস লাগে না)।
 *   - অ্যাডমিন লগইন বিদ্যমান সুরক্ষিত ব্যবস্থা পুনর্ব্যবহার করে (.env পাসওয়ার্ড,
 *     সার্ভারে যাচাই, ভুল পাসওয়ার্ডে লকআউট)।
 *   - নলেজ শুধু "তথ্য" — AI-কে নির্দেশ হিসেবে পাঠানো হয় না (পরের ধাপে)।
 *
 *  ধাপ ১–২: অ্যাডমিন-গেটেড নলেজ যোগ / তালিকা / দেখুন / সম্পাদনা / মুছুন / চালু-বন্ধ।
 *  রুটগুলো /api/analysis/bot/* নামে থাকে, তাই cPanel-এর .htaccess আগে থেকেই
 *  এগুলোকে api-analysis.php-এ পাঠায় (আলাদা rewrite লাগে না)।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ */
/*  স্টোরেজ: নলেজ একটি JSON ফাইলে (ব্রাউজার ক্যাশে নয়)।                  */
/* ------------------------------------------------------------------ */

// নলেজ ফাইলের পথ। ফাইলটি gitignore করা থাকে যাতে ব্যবহারকারীর তথ্য git-এ না যায়।
const KNOWLEDGE_FILE = path.resolve(__dirname, 'forex-bot-knowledge.json');

// নলেজ এন্ট্রির ধরনগুলো। "system-rules" = ট্রেডিং নিয়মের প্রম্পট (সবসময় আগে যায়)।
export type BotKnowledgeType =
  | 'strategy'      // স্ট্র্যাটেজি
  | 'article'       // আর্টিকেল (লেখা বা লিংক)
  | 'video'         // ভিডিও (লিংক + ট্রান্সক্রিপ্ট/সারাংশ)
  | 'data-note'     // ডেটা নোট
  | 'sources'       // সোর্স তালিকা (sources.json)
  | 'pairs'         // পেয়ার তালিকা
  | 'system-rules'; // সিস্টেম নিয়ম (প্রম্পট)

export const BOT_KNOWLEDGE_TYPES: BotKnowledgeType[] = ['strategy', 'article', 'video', 'data-note', 'sources', 'pairs', 'system-rules'];

export interface BotKnowledge {
  id: string;
  type: BotKnowledgeType;
  title: string;
  body: string;
  link: string;
  tags: string[];
  enabled: boolean;
  alwaysSend: boolean; // মূল নিয়ম = সবসময় AI-কে পাঠানো হবে
  source: string;      // উৎস: "admin" / "site-blog" / "bulk-paste" ইত্যাদি
  createdAt: number;
  updatedAt: number;
  batchId?: string | null; // বাল্ক ইম্পোর্ট ব্যাচ (undo-র জন্য, পরের ধাপ)
}

interface KnowledgeStore { version: number; entries: BotKnowledge[]; }

// ফাইল থেকে নলেজ পড়ে। ফাইল না থাকলে বা নষ্ট হলে খালি তালিকা দেয় (ক্র্যাশ করে না)।
export function loadKnowledge(): BotKnowledge[] {
  try {
    if (!fs.existsSync(KNOWLEDGE_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(KNOWLEDGE_FILE, 'utf-8')) as KnowledgeStore;
    if (!parsed || !Array.isArray(parsed.entries)) return [];
    return parsed.entries.filter((e) => e && typeof e.id === 'string');
  } catch {
    return [];
  }
}

// নলেজ ফাইলে লেখে। লেখা ব্যর্থ হলে false ফেরত দেয় (রুট তখন ত্রুটি জানায়)।
export function saveKnowledge(entries: BotKnowledge[]): boolean {
  try {
    const store: KnowledgeStore = { version: 1, entries };
    fs.writeFileSync(KNOWLEDGE_FILE, JSON.stringify(store, null, 2), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/*  যাচাইকরণ (validation): ব্যবহারকারীর ইনপুট নিরাপদ সীমায় রাখা।         */
/* ------------------------------------------------------------------ */

const MAX_TITLE = 200;
const MAX_BODY = 50000;   // বড় লেখা পরে chunk করা হবে (§৯)
const MAX_LINK = 500;
const MAX_TAGS = 12;

function cleanStr(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max).trim() : '';
}

// ট্যাগ পরিষ্কার করা: সর্বোচ্চ ১২টি, প্রতিটি ৪০ অক্ষরের, ডুপ্লিকেট বাদ।
function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const t of v) {
    const s = cleanStr(t, 40);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

// সংবেদনশীল তথ্য (key/পাসওয়ার্ড/ইমেইল/ফোন/ব্যালেন্স) শনাক্ত ও বাদ।
// নলেজে হাতে-লেখা তথ্যেও এটি প্রয়োগ হয় — যাতে কোনো key/ব্যক্তিগত তথ্য ভুলবশত
// নলেজে জমা না হয় (নলেজ পরে AI প্রোভাইডারকে পাঠানো হয়, তাই এটি জরুরি)।
const SENSITIVE_PATTERNS: RegExp[] = [
  /(?:api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key)\s*[:=]\s*\S+/gi,
  /\bsk-[A-Za-z0-9_-]{10,}\b/g,
  /\b(?:ghp|github_pat|glpat|xox[baprs]|AIza)[A-Za-z0-9_-]{10,}\b/g,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /(?:\+?88)?01[3-9]\d{8}\b/g,
  /\+\d[\d\s-]{9,}\d/g,
  /(?:balance|account|a\/c|acct|ব্যালেন্স|অ্যাকাউন্ট)\s*(?:no|number|নম্বর)?\s*[:=]?\s*\d[\d,.]*/gi,
];

export function sanitizeSensitiveText(text: string): { text: string; removedCount: number } {
  let out = String(text || '');
  let removedCount = 0;
  for (const re of SENSITIVE_PATTERNS) {
    out = out.replace(re, () => { removedCount++; return '[সংবেদনশীল তথ্য বাদ]'; });
  }
  return { text: out, removedCount };
}

export interface EntryValidation { ok: boolean; error?: string; value?: Omit<BotKnowledge, 'id' | 'createdAt' | 'updatedAt'>; }

// নতুন/সম্পাদিত এন্ট্রি যাচাই করে। সমস্যা হলে সহজ বাংলায় কারণ দেয়।
export function validateEntry(raw: any, existing?: BotKnowledge): EntryValidation {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'অবৈধ ইনপুট।' };
  const type = (raw.type ?? existing?.type) as BotKnowledgeType;
  if (!BOT_KNOWLEDGE_TYPES.includes(type)) return { ok: false, error: 'ধরন বাছাই করুন (স্ট্র্যাটেজি/আর্টিকেল/ভিডিও/ডেটা নোট/সোর্স/পেয়ার/সিস্টেম নিয়ম)।' };
  const title = cleanStr(sanitizeSensitiveText(cleanStr(raw.title ?? existing?.title, MAX_TITLE)).text, MAX_TITLE);
  if (!title) return { ok: false, error: 'শিরোনাম দিন।' };
  const body = cleanStr(sanitizeSensitiveText(cleanStr(raw.body ?? existing?.body, MAX_BODY)).text, MAX_BODY);
  const link = cleanStr(raw.link ?? existing?.link, MAX_LINK);
  // ভিডিও হলে ট্রান্সক্রিপ্ট/সারাংশ (body) বাধ্যতামূলক — AI ভিডিও দেখতে পারে না।
  if (type === 'video' && !body) return { ok: false, error: 'ভিডিও থেকে বট শুধু আপনার দেওয়া সারাংশ/ট্রান্সক্রিপ্ট শিখবে — তাই সারাংশ লিখুন।' };
  // সোর্স/পেয়ার তালিকা JSON হলে তা parse করে দেখা।
  if ((type === 'sources' || type === 'pairs') && body) {
    try { JSON.parse(body); } catch { return { ok: false, error: 'সোর্স/পেয়ার তালিকা অবশ্যই বৈধ JSON হতে হবে।' }; }
  }
  if (!body && !link && type !== 'sources' && type !== 'pairs') return { ok: false, error: 'মূল লেখা বা লিংক দিন।' };
  const tags = raw.tags !== undefined ? cleanTags(raw.tags) : (existing?.tags ?? []);
  const enabled = raw.enabled !== undefined ? raw.enabled === true || raw.enabled === '1' : (existing?.enabled ?? true);
  // সিস্টেম নিয়ম ডিফল্টে সবসময় পাঠানো হয়।
  const alwaysSend = raw.alwaysSend !== undefined ? raw.alwaysSend === true || raw.alwaysSend === '1' : (existing?.alwaysSend ?? (type === 'system-rules'));
  const source = cleanStr(raw.source ?? existing?.source ?? 'admin', 60) || 'admin';
  return { ok: true, value: { type, title, body, link, tags, enabled, alwaysSend, source, batchId: existing?.batchId ?? null } };
}

// ডুপ্লিকেট শনাক্ত: একই শিরোনাম + মূল লেখা থাকলে আগে থেকেই আছে ধরা হয়।
function isDuplicate(entries: BotKnowledge[], title: string, body: string, ignoreId?: string): boolean {
  const t = title.trim().toLowerCase();
  const b = body.trim();
  return entries.some((e) => e.id !== ignoreId && e.title.trim().toLowerCase() === t && e.body.trim() === b);
}

export function newId(): string { return 'kb_' + crypto.randomBytes(9).toString('hex'); }

/* ------------------------------------------------------------------ */
/*  আর্টিকেল লিংক থেকে লেখা আনার চেষ্টা (ব্যর্থ হলে পেস্ট করতে বলবে)।     */
/* ------------------------------------------------------------------ */

// খুব সহজ HTML→টেক্সট: স্ক্রিপ্ট/স্টাইল ট্যাগ সরিয়ে টেক্সট নেয়।
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchArticleText(url: string): Promise<{ ok: boolean; text?: string; title?: string }> {
  try {
    if (!/^https?:\/\//i.test(url)) return { ok: false };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0 (TradebdBot)' } });
    clearTimeout(timer);
    if (!res.ok) return { ok: false };
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const text = htmlToText(html).slice(0, MAX_BODY);
    if (text.length < 40) return { ok: false };
    return { ok: true, text, title: titleMatch ? htmlToText(titleMatch[1]).slice(0, MAX_TITLE) : undefined };
  } catch {
    return { ok: false };
  }
}

/* ------------------------------------------------------------------ */
/*  রুট নিবন্ধন। সব রুট অ্যাডমিন-গেটেড; পরিবর্তনে CSRF লাগে।            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*  BOT.6: নলেজ এক্সপোর্ট/ইম্পোর্ট ব্যাকআপ                               */
/* ------------------------------------------------------------------ */

export interface KnowledgeExport { version: number; exportedAt: number; count: number; entries: BotKnowledge[]; }

export function buildKnowledgeExport(entries: BotKnowledge[], now: number): KnowledgeExport {
  return { version: 1, exportedAt: now, count: entries.length, entries };
}

export interface ImportReport { entries: BotKnowledge[]; imported: number; skipped: number; duplicates: number; }

/** ইম্পোর্ট: merge (বিদ্যমানের সাথে যোগ) বা replace (প্রতিস্থাপন)। ডুপ্লিকেট/অবৈধ বাদ। */
export function mergeKnowledgeImport(existing: BotKnowledge[], incoming: any[], mode: 'merge' | 'replace', now: number): ImportReport {
  const base = mode === 'replace' ? [] : [...existing];
  let imported = 0, skipped = 0, duplicates = 0;
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    const v = validateEntry(raw);
    if (!v.ok || !v.value) { skipped++; continue; }
    if (isDuplicate(base, v.value.title, v.value.body)) { duplicates++; continue; }
    base.push({ id: newId(), ...v.value, createdAt: now, updatedAt: now, batchId: null });
    imported++;
  }
  return { entries: base, imported, skipped, duplicates };
}

export function registerForexBotRoutes(app: Express): void {
  const BASE = '/api/analysis/bot';

  // নলেজ তালিকা (নতুনটি উপরে)। অ্যাডমিন লগইন ছাড়া ৪০১।
  app.get(`${BASE}/knowledge`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const entries = loadKnowledge().sort((a, b) => b.createdAt - a.createdAt);
    res.json({ status: 'success', count: entries.length, types: BOT_KNOWLEDGE_TYPES, entries });
  });

  // নতুন নলেজ যোগ।
  app.post(`${BASE}/knowledge`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const v = validateEntry(req.body);
    if (!v.ok || !v.value) return res.status(400).json({ status: 'error', error: v.error });
    const entries = loadKnowledge();
    if (isDuplicate(entries, v.value.title, v.value.body)) {
      return res.status(409).json({ status: 'error', error: 'একই শিরোনাম ও লেখা আগে থেকেই আছে (ডুপ্লিকেট)।' });
    }
    const now = Date.now();
    const entry: BotKnowledge = { id: newId(), ...v.value, createdAt: now, updatedAt: now };
    entries.push(entry);
    if (!saveKnowledge(entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', entry });
  });

  // সম্পাদনা।
  app.put(`${BASE}/knowledge/:id`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const idx = entries.findIndex((e) => e.id === req.params.id);
    if (idx < 0) return res.status(404).json({ status: 'error', error: 'এন্ট্রি পাওয়া যায়নি।' });
    const v = validateEntry(req.body, entries[idx]);
    if (!v.ok || !v.value) return res.status(400).json({ status: 'error', error: v.error });
    if (isDuplicate(entries, v.value.title, v.value.body, entries[idx].id)) {
      return res.status(409).json({ status: 'error', error: 'একই শিরোনাম ও লেখা অন্য এন্ট্রিতে আছে।' });
    }
    entries[idx] = { ...entries[idx], ...v.value, updatedAt: Date.now() };
    if (!saveKnowledge(entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', entry: entries[idx] });
  });

  // মুছে ফেলা।
  app.delete(`${BASE}/knowledge/:id`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const next = entries.filter((e) => e.id !== req.params.id);
    if (next.length === entries.length) return res.status(404).json({ status: 'error', error: 'এন্ট্রি পাওয়া যায়নি।' });
    if (!saveKnowledge(next)) return res.status(500).json({ status: 'error', error: 'মুছে ফেলা ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', removed: entries.length - next.length });
  });

  // চালু/বন্ধ টগল।
  app.post(`${BASE}/knowledge/:id/toggle`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const entries = loadKnowledge();
    const idx = entries.findIndex((e) => e.id === req.params.id);
    if (idx < 0) return res.status(404).json({ status: 'error', error: 'এন্ট্রি পাওয়া যায়নি।' });
    entries[idx].enabled = !entries[idx].enabled;
    entries[idx].updatedAt = Date.now();
    if (!saveKnowledge(entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', entry: entries[idx] });
  });

  // BOT.6: নলেজ এক্সপোর্ট (ব্যাকআপ JSON ডাউনলোড)।
  app.get(`${BASE}/knowledge/export`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const entries = loadKnowledge();
    res.json({ status: 'success', export: buildKnowledgeExport(entries, Date.now()) });
  });

  // BOT.6: নলেজ ইম্পোর্ট (merge/replace)। ডুপ্লিকেট/অবৈধ বাদ, রিপোর্টসহ।
  app.post(`${BASE}/knowledge/import`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const incoming = req.body?.entries;
    if (!Array.isArray(incoming)) return res.status(400).json({ status: 'error', error: 'entries অ্যারে দিন (এক্সপোর্ট ফাইল থেকে)।' });
    const mode = req.body?.mode === 'replace' ? 'replace' : 'merge';
    const existing = loadKnowledge();
    const report = mergeKnowledgeImport(existing, incoming.slice(0, 2000), mode, Date.now());
    if (!saveKnowledge(report.entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', mode, imported: report.imported, skipped: report.skipped, duplicates: report.duplicates, count: report.entries.length });
  });

  // আর্টিকেল লিংক থেকে লেখা আনার চেষ্টা। ব্যর্থ হলে need-paste জানায়।
  app.post(`${BASE}/fetch-article`, requireAnalysisAdmin, async (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const url = cleanStr(req.body?.url, MAX_LINK);
    if (!url) return res.status(400).json({ status: 'error', error: 'লিংক দিন।' });
    const r = await fetchArticleText(url);
    if (!r.ok) return res.json({ status: 'need-paste', message: 'লিংক থেকে লেখা আনা যায়নি — অনুগ্রহ করে মূল লেখা পেস্ট করুন।' });
    res.json({ status: 'success', text: r.text, title: r.title });
  });
}

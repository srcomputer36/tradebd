/**
 * ============================================================================
 *  Tradebd — ফরেক্স বট বাল্ক ইম্পোর্ট (§৯)
 * ============================================================================
 *  সাইট-ডেটা ডিসকভারি → প্রিভিউ + গণনা → চেকবক্স দিয়ে ইম্পোর্ট (সোর্স + auto type),
 *  ডুপ্লিকেট বাদ, রিপোর্ট, ব্যাচ-undo। বাল্ক পেস্ট "---" দিয়ে ভাগ হয় (প্রথম লাইন
 *  শিরোনাম)। সংবেদনশীল তথ্য (key/পাসওয়ার্ড/ইমেইল/ফোন/ব্যালেন্স) কখনো ইম্পোর্ট
 *  হয় না — বাদ দিয়ে "সংবেদনশীল তথ্য বাদ দেওয়া হয়েছে" জানানো হয়।
 *  "নলেজ পরীক্ষা": ৫টি নমুনা প্রশ্নোত্তর দিয়ে বটের শেখা যাচাই।
 * ============================================================================
 */
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { requireAnalysisAdmin, requireAnalysisCsrf } from './server-analysis-auth';
import { loadKnowledge, saveKnowledge, validateEntry, newId as botNewId, sanitizeSensitiveText, type BotKnowledge, type BotKnowledgeType } from './server-forex-bot';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const blogsFile = fs.existsSync(path.resolve(__dirname, 'public'))
  ? path.resolve(__dirname, 'public', 'blogs-data.json')
  : path.resolve(__dirname, 'blogs-data.json');

export const SENSITIVE_NOTE_BN = 'সংবেদনশীল তথ্য বাদ দেওয়া হয়েছে';

/* ------------------------------------------------------------------ */
/*  সংবেদনশীল তথ্য শনাক্ত ও বাদ (key/পাসওয়ার্ড/ইমেইল/ফোন/ব্যালেন্স)        */
/* ------------------------------------------------------------------ */

// সংবেদনশীল-তথ্য ফিল্টার এখন শেয়ার্ড (server-forex-bot.ts) — হাতে-লেখা নলেজ ও
// বাল্ক ইম্পোর্ট দুই জায়গাতেই একই নিয়ম। আগের নামটি রপ্তানি থাকে (টেস্ট/ব্যবহার)।
export { sanitizeSensitiveText as sanitizeImportText } from './server-forex-bot';

/* ------------------------------------------------------------------ */
/*  বাল্ক পেস্ট ভাগ + auto type                                          */
/* ------------------------------------------------------------------ */

export interface ParsedChunk { title: string; body: string; type: BotKnowledgeType; }

/** "---" (নিজস্ব লাইনে) দিয়ে ভাগ; প্রথম লাইন শিরোনাম, বাকিটা মূল লেখা। */
export function splitBulkPaste(text: string): ParsedChunk[] {
  const parts = String(text || '').split(/^\s*---\s*$/m);
  const out: ParsedChunk[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const nl = trimmed.indexOf('\n');
    const title = (nl >= 0 ? trimmed.slice(0, nl) : trimmed).trim().slice(0, 200);
    const body = (nl >= 0 ? trimmed.slice(nl + 1) : '').trim();
    if (!title) continue;
    out.push({ title, body, type: autoType(title, body) });
  }
  return out;
}

/** বাল্ক পেস্ট প্রিভিউ — প্রতিটি chunk ইম্পোর্টে বৈধ কি না (willSkip) + সংবেদনশীল গণনা।
 *  ইম্পোর্টের আগেই ব্যবহারকারী দেখতে পান কোন অংশ বাদ পড়বে (যেমন সারাংশহীন ভিডিও)। */
export function previewBulkPaste(text: string): { count: number; items: Array<{ title: string; type: BotKnowledgeType; chars: number; excerpt: string; valid: boolean }>; sensitiveRemoved: number; sensitiveNoteBn: string | null; willSkip: number } {
  const chunks = splitBulkPaste(String(text || '').slice(0, 200000));
  let sensitive = 0, willSkip = 0;
  const items = chunks.map(c => {
    const s = sanitizeSensitiveText(c.body);
    sensitive += s.removedCount;
    const ct = sanitizeSensitiveText(c.title);
    const v = validateEntry({ type: c.type, title: ct.text, body: s.text });
    if (!v.ok) willSkip++;
    return { title: c.title, type: c.type, chars: c.body.length, excerpt: s.text.slice(0, 160), valid: v.ok };
  });
  return { count: items.length, items, sensitiveRemoved: sensitive, sensitiveNoteBn: sensitive > 0 ? SENSITIVE_NOTE_BN : null, willSkip };
}

/** শিরোনাম/লেখা থেকে ধরন অনুমান। */
export function autoType(title: string, body: string): BotKnowledgeType {
  const hay = `${title} ${body}`.toLowerCase();
  if (/youtube|youtu\.be|ভিডিও|video|transcript|ট্রান্সক্রিপ্ট/.test(hay)) return 'video';
  if (/strategy|স্ট্র্যাটেজি|কৌশল|নিয়ম|entry|stop[- ]?loss|স্টপ[- ]?লস|ব্রেকআউট|breakout|সেটআপ|setup/.test(hay)) return 'strategy';
  if (/ডেটা|data|সোর্স|source|ফিড|feed|পিপ|pip value/.test(hay)) return 'data-note';
  return 'article';
}

/* ------------------------------------------------------------------ */
/*  সাইট-ডেটা ডিসকভারি (ব্লগ থেকে ইম্পোর্টযোগ্য আইটেম)                    */
/* ------------------------------------------------------------------ */

export interface DiscoverItem { key: string; title: string; body: string; type: BotKnowledgeType; source: string; link: string; chars: number; }

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

export function discoverSiteData(blogs: any[]): DiscoverItem[] {
  const out: DiscoverItem[] = [];
  for (const b of Array.isArray(blogs) ? blogs : []) {
    const title = String(b?.titleBn || b?.titleEn || b?.title || '').trim();
    const rawBody = String(b?.contentBn || b?.contentEn || b?.content || b?.body || '');
    const body = stripHtml(rawBody).slice(0, 50000);
    if (!title || !body) continue;
    const slug = String(b?.slug || b?.id || '').trim();
    out.push({
      key: slug || title, title: title.slice(0, 200), body,
      type: autoType(title, body), source: 'site-blog',
      link: slug ? `https://tradebd.online/blog/${slug}` : '', chars: body.length,
    });
  }
  return out;
}

function loadBlogs(): any[] {
  try {
    if (!fs.existsSync(blogsFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(blogsFile, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/* ------------------------------------------------------------------ */
/*  ইম্পোর্ট ব্যাচ: যাচাই + ডুপ্লিকেট বাদ + সংবেদনশীল বাদ + batchId       */
/* ------------------------------------------------------------------ */

export interface ImportItem { title: string; body: string; type?: string; link?: string; tags?: string[]; }

export interface ImportReport {
  entries: BotKnowledge[];        // ইম্পোর্ট হয়ে যাওয়া নতুন এন্ট্রি
  batchId: string;
  imported: number; skipped: number; duplicates: number; sensitiveRemoved: number;
  sensitiveNoteBn: string | null;
}

function isDup(entries: BotKnowledge[], title: string, body: string): boolean {
  const t = title.trim().toLowerCase(), b = body.trim();
  return entries.some(e => e.title.trim().toLowerCase() === t && e.body.trim() === b);
}

export function buildImportBatch(items: ImportItem[], existing: BotKnowledge[], source: string, now: number): ImportReport {
  const batchId = 'batch_' + crypto.randomBytes(6).toString('hex');
  const added: BotKnowledge[] = [];
  const pool = [...existing];
  let imported = 0, skipped = 0, duplicates = 0, sensitiveRemoved = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const cleanTitle = sanitizeSensitiveText(String(item?.title || ''));
    const cleanBody = sanitizeSensitiveText(String(item?.body || ''));
    sensitiveRemoved += cleanTitle.removedCount + cleanBody.removedCount;
    const raw = { type: item?.type || autoType(cleanTitle.text, cleanBody.text), title: cleanTitle.text, body: cleanBody.text, link: String(item?.link || '').slice(0, 500), tags: Array.isArray(item?.tags) ? item.tags : [], source };
    const v = validateEntry(raw);
    if (!v.ok || !v.value) { skipped++; continue; }
    if (isDup(pool, v.value.title, v.value.body)) { duplicates++; continue; }
    const entry: BotKnowledge = { id: botNewId(), ...v.value, createdAt: now, updatedAt: now, batchId };
    added.push(entry); pool.push(entry); imported++;
  }
  return { entries: added, batchId, imported, skipped, duplicates, sensitiveRemoved, sensitiveNoteBn: sensitiveRemoved > 0 ? SENSITIVE_NOTE_BN : null };
}

/** ব্যাচ-undo: একটি batchId-র সব এন্ট্রি মুছে দেয়। */
export function undoBatch(entries: BotKnowledge[], batchId: string): { entries: BotKnowledge[]; removed: number } {
  const next = entries.filter(e => e.batchId !== batchId);
  return { entries: next, removed: entries.length - next.length };
}

/* ------------------------------------------------------------------ */
/*  নলেজ পরীক্ষা: ৫টি নমুনা প্রশ্নোত্তর                                   */
/* ------------------------------------------------------------------ */

export interface KnowledgeQA { question: string; referenceTitle: string; referenceExcerpt: string; }

export function knowledgeTest(knowledge: BotKnowledge[]): KnowledgeQA[] {
  const enabled = knowledge.filter(k => k.enabled);
  // সিস্টেম-নিয়ম ও কৌশল আগে, তারপর বাকি।
  const rank = (k: BotKnowledge) => k.type === 'system-rules' ? 0 : k.type === 'strategy' ? 1 : 2;
  const sorted = [...enabled].sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
  const out: KnowledgeQA[] = [];
  for (const k of sorted.slice(0, 5)) {
    out.push({
      question: `「${k.title}」 সম্পর্কে বট কী জানে? এই নিয়ম/তথ্যটি সংক্ষেপে বলুন।`,
      referenceTitle: k.title,
      referenceExcerpt: k.body.slice(0, 240),
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/*  রুট                                                                */
/* ------------------------------------------------------------------ */

export function registerForexImportRoutes(app: Express): void {
  const BASE = '/api/analysis/bot';

  // সাইট-ডেটা ডিসকভারি → প্রিভিউ + গণনা।
  app.get(`${BASE}/import/discover`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const items = discoverSiteData(loadBlogs());
    res.json({ status: 'success', count: items.length, items: items.map(i => ({ key: i.key, title: i.title, body: i.body, type: i.type, source: i.source, link: i.link, chars: i.chars, excerpt: i.body.slice(0, 160) })) });
  });

  // বাল্ক পেস্ট প্রিভিউ (ভাগ + auto type + সংবেদনশীল গণনা)।
  app.post(`${BASE}/import/preview`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const r = previewBulkPaste(String(req.body?.text || ''));
    res.json({ status: 'success', ...r });
  });

  // নির্বাচিত আইটেম ইম্পোর্ট (চেকবক্স) → রিপোর্ট + batchId।
  app.post(`${BASE}/import`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const items = req.body?.items;
    if (!Array.isArray(items)) return res.status(400).json({ status: 'error', error: 'items অ্যারে দিন।' });
    const source = String(req.body?.source || 'bulk-import').slice(0, 60);
    const existing = loadKnowledge();
    const report = buildImportBatch(items.slice(0, 500), existing, source, Date.now());
    if (report.imported > 0 && !saveKnowledge([...existing, ...report.entries])) {
      return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    }
    res.json({ status: 'success', batchId: report.batchId, imported: report.imported, skipped: report.skipped, duplicates: report.duplicates, sensitiveRemoved: report.sensitiveRemoved, sensitiveNoteBn: report.sensitiveNoteBn, count: existing.length + report.imported });
  });

  // ব্যাচ-undo।
  app.post(`${BASE}/import/undo`, requireAnalysisAdmin, (req: Request, res: Response) => {
    if (!requireAnalysisCsrf(req, res)) return;
    const batchId = String(req.body?.batchId || '').slice(0, 60);
    if (!batchId) return res.status(400).json({ status: 'error', error: 'batchId দিন।' });
    const existing = loadKnowledge();
    const r = undoBatch(existing, batchId);
    if (r.removed > 0 && !saveKnowledge(r.entries)) return res.status(500).json({ status: 'error', error: 'সংরক্ষণ ব্যর্থ হয়েছে।' });
    res.json({ status: 'success', removed: r.removed, count: r.entries.length });
  });

  // নলেজ পরীক্ষা: ৫টি নমুনা প্রশ্নোত্তর।
  app.get(`${BASE}/import/test`, requireAnalysisAdmin, (_req: Request, res: Response) => {
    const qa = knowledgeTest(loadKnowledge());
    res.json({ status: 'success', count: qa.length, questions: qa });
  });
}

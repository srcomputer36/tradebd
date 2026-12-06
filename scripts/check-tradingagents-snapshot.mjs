// Verify the pinned upstream snapshot without running third-party code.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshot = path.join(root, 'vendor', 'TradingAgents');
const manifest = JSON.parse(await readFile(path.join(root, 'docs', 'tradingagents-upstream-sha256.json'), 'utf8'));
const expected = manifest.files;
let failed = false;
for (const [relative, hash] of Object.entries(expected)) {
  try {
    const actual = createHash('sha256').update(await readFile(path.join(snapshot, relative))).digest('hex');
    if (actual !== hash) { console.error(`Modified: ${relative}`); failed = true; }
  } catch { console.error(`Missing: ${relative}`); failed = true; }
}
async function walk(dir = '') {
  for (const entry of await readdir(path.join(snapshot, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory() && (rel === 'node_modules' || rel === 'dist' || rel === '.git')) continue;
    if (entry.isDirectory()) await walk(rel);
    else if (!Object.hasOwn(expected, rel)) { console.error(`Unexpected: ${rel}`); failed = true; }
  }
}
await walk();
if (failed) process.exitCode = 1;
else console.log(`Verified ${Object.keys(expected).length} upstream files at ${manifest.commit}`);

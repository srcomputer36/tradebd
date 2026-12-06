/** Build a PHP-only deployment ZIP from an explicit allowlist; never package runtime data or keys. */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = 'cpanel-build';
const files = ['.htaccess', '.well-known/ai-catalog.json', 'index.html', 'api-blogs.php', 'api-analysis.php',
  'analysis-engine.php', 'forex-bot-engine.php', 'ai-providers-engine.php', 'forex-data-engine.php',
  'forex-suggest-engine.php', 'forex-journal-engine.php', 'forex-import-engine.php', 'api-analysis-health.php',
  'providers.json', 'robots.txt', 'sitemap.xml', 'llms.txt', 'ai-catalog.json', 'site.webmanifest',
  'favicon.svg', 'favicon.ico', 'apple-touch-icon.png', 'logo.svg', 'og-banner.png', 'og-banner.svg'];
if (existsSync(join(root, 'google782575ecc6870ba1.html'))) files.push('google782575ecc6870ba1.html');
function collect(dir, allowed) {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) collect(path, allowed);
    else if (e.isFile() && allowed.test(e.name)) files.push(path);
  }
}
collect('assets', /\.(?:js|css)$/i);
collect('prerender', /\.html$/i);
for (const f of files) if (!existsSync(join(root, f))) throw new Error(`Missing required deployment file: ${f}`);
const output = 'tradebd-cpanel-upload.zip';
rmSync(output, { force: true });
execFileSync('zip', ['-q', '../' + output, ...files], { cwd: root, stdio: 'inherit' });
console.log(`PHP-only cPanel ZIP created: ${output} (${files.length} files)`);

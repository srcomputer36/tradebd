// Makes cpanel-build a complete, startable Node.js app for cPanel
// "Setup Node.js App" (CloudLinux Passenger / LiteSpeed lsnode.js).
//
// The static SPA + prerendered SEO files are already copied into cpanel-build
// by the main build chain. This script adds the backend pieces that were
// previously missing, which is why /api/analysis/* returned "could not reach
// the server" on the live host:
//   1. server.js          — the bundled Express server (all /api routes)
//   2. package.json       — runtime deps so "Run NPM Install" works on the host
//   3. app.cjs            — the Passenger startup file
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, 'cpanel-build');

if (!fs.existsSync(path.join(root, 'server.js'))) {
  console.error('✗ server.js not found — run esbuild before this script.');
  process.exit(1);
}

// 1. Copy the bundled server.
fs.copyFileSync(path.join(root, 'server.js'), path.join(out, 'server.js'));

// 2. Minimal runtime package.json (frontend is pre-built; only server deps needed).
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
const runtimeDeps = ['express', '@google/genai', 'dotenv'];
const dependencies = {};
for (const d of runtimeDeps) {
  if (rootPkg.dependencies?.[d]) dependencies[d] = rootPkg.dependencies[d];
}
const pkg = {
  name: 'tradebd-server',
  private: true,
  version: rootPkg.version || '1.0.0',
  type: 'module',
  description: 'Tradebd production server (static site + blog API + AI Market Analysis API).',
  scripts: { start: 'node app.cjs' },
  engines: { node: '>=18' },
  dependencies,
};
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

// 3. Passenger startup file.
const appCjs = `// cPanel "Setup Node.js App" startup file (CloudLinux Passenger / LiteSpeed).
// Set Application Startup File to: app.cjs
process.env.NODE_ENV = process.env.NODE_ENV || 'production';
import('./server.js').catch((err) => {
  console.error('Failed to start Tradebd server:', err);
  process.exit(1);
});
`;
fs.writeFileSync(path.join(out, 'app.cjs'), appCjs);

console.log('✓ cpanel-build Node app ready: server.js + package.json + app.cjs');
console.log('  Runtime deps:', Object.keys(dependencies).join(', '));
// Isolated in-process Node route test; never overwrite existing runtime settings.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { registerMarketAnalysisRoutes } from '../server-analysis';

const file = path.resolve('.tradebd-partner-node.json');
if (fs.existsSync(file)) throw new Error('Refusing to overwrite existing partner settings. Run this test in an isolated checkout.');
const app = express(); app.use(express.json());
registerMarketAnalysisRoutes(app, () => 'test-partner-password');
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}/api/analysis`;
let pass = 0;
function check(name: string, value: boolean) { if (!value) throw new Error(name); console.log('PASS', name); pass++; }
async function request(route: string, method = 'GET', body?: unknown, token?: string, csrf?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (csrf) headers['x-csrf-token'] = csrf;
  const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { code: response.status, data: await response.json() as any };
}
try {
  const sample = { enabled: true, name: 'Example', url: 'https://broker.example/join?ref=abc', promoCode: 'CODE' };
  check('hidden by default', !(await request('/partner')).data.partner.enabled);
  check('settings protected', (await request('/partner/settings')).code === 401);
  const login = await request('/auth/login', 'POST', { password: 'test-partner-password' });
  const { token, csrfToken } = login.data;
  check('login', login.code === 200 && !!token && !!csrfToken);
  check('CSRF required', (await request('/partner/settings', 'POST', sample, token)).code === 403);
  check('unsafe URL blocked', (await request('/partner/settings', 'POST', { ...sample, url: 'javascript:alert(1)' }, token, csrfToken)).code === 400);
  check('credentials in URL blocked', (await request('/partner/settings', 'POST', { ...sample, url: 'https://user:pass@broker.example' }, token, csrfToken)).code === 400);
  check('save', (await request('/partner/settings', 'POST', sample, token, csrfToken)).code === 200);
  check('public link and promo', (await request('/partner')).data.partner.promoCode === 'CODE');
  check('disable', (await request('/partner/settings', 'POST', { ...sample, enabled: false }, token, csrfToken)).code === 200);
  check('disabled config hidden', !(await request('/partner')).data.partner.url);
  check('disabled config retained', (await request('/partner/settings', 'GET', undefined, token)).data.partner.url === sample.url);
  console.log(`${pass} passed`);
} finally {
  server.close();
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

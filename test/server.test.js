// End-to-end checks against a real Pulse server in demo mode: no network and no credentials needed.
//   node --test
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'a-test-password-for-ci';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-test-'));
let child, cookie = '';

const call = (p, init = {}) => fetch(BASE + p, { ...init, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(init.headers || {}) } });
const json = (method, p, body, headers = {}) => call(p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

before(async () => {
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PULSE_DATA_DIR: dataDir, PULSE_ADMIN_PASSWORD: PASSWORD }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/status'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
after(() => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('pages and bundled map libraries are served with security headers', async () => {
  for (const p of ['/', '/kiosk', '/app.js', '/favicon.svg', '/vendor/leaflet.js', '/vendor/d3.min.js', '/vendor/countries-110m.json']) assert.equal((await call(p)).status, 200, p);
  assert.ok((await (await call('/vendor/countries-110m.json')).json()).objects.countries, 'map outlines arrive as the original JSON');
  const res = await call('/');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal((await call('/', { method: 'HEAD' })).status, 200);
  assert.equal((await call('/..%2f..%2fserver.js')).status, 404);
});

test('nothing is readable before sign-in', async () => {
  for (const p of ['/api/dashboards', '/api/zdx/apps', '/api/zpa/connectors', '/api/zins/webByLocation']) assert.equal((await call(p)).status, 401, p);
  for (const p of ['/api/settings', '/api/kiosk-tokens']) assert.equal((await call(p)).status, 403, p);
  const st = await (await call('/api/status')).json();
  assert.deepEqual(Object.keys(st).sort(), ['admin', 'canCreatePassword', 'locked', 'loginEnabled', 'needsPassword', 'passwordFromEnv', 'product', 'version']);
});

test('requests that change something must be same-origin JSON', async () => {
  assert.equal((await json('POST', '/api/login', { password: PASSWORD }, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await json('POST', '/api/login', { password: PASSWORD }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await call('/api/login', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ password: PASSWORD }) })).status, 415);
  // fetch() won't send a custom Host header, so use the http module to play a DNS-rebinding page.
  const status = await new Promise((ok, fail) => require('node:http').get({ host: '127.0.0.1', port: PORT, path: '/api/status', headers: { Host: 'rebind.example' } }, r => { r.resume(); ok(r.statusCode); }).on('error', fail));
  assert.equal(status, 403);
});

test('sign-in works and sets an HttpOnly, SameSite=Strict cookie', async () => {
  assert.equal((await json('POST', '/api/login', { password: 'wrong-password-123' })).status, 401);
  const res = await json('POST', '/api/login', { password: PASSWORD }, { Origin: BASE });
  assert.equal(res.status, 200);
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/);
  cookie = set.split(';')[0];
  assert.equal((await call('/api/settings')).status, 200);
});

test('only allowlisted, read-only upstream paths are reachable', async () => {
  for (const p of ['/api/zdx/apps', '/api/zdx/alerts/ongoing', '/api/zpa/connectors', '/api/zcc/devices', '/api/zia/status', '/api/zins/webByLocation?days=7', '/api/zdxgql/wifi?hours=4']) assert.equal((await call(p)).status, 200, p);
  assert.ok((await (await call('/api/zdx/users/9001?since=24')).json()).devices.length > 0, 'a user record carries devices');
  assert.equal((await (await call('/api/zdx/apps/1/users?since=24&score_bucket=poor')).json()).users[0].devices, undefined, 'the app user list has none, as on a live tenant');
  for (const p of ['/api/zdx/administration/users', '/api/zdx/devices/1/deeptraces/5', '/api/zdx/apps/1/../../x']) assert.equal((await call(p)).status, 403, p);
  for (const p of ['/api/zpa/provisioningKey', '/api/zcc/getOtp', '/api/zia/adminUsers', '/api/zins/nope', '/api/zdxgql/nope']) assert.equal((await call(p)).status, 404, p);
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await call('/api/zdx/apps', { method: m })).status, 405, m);
  assert.equal((await call('/api/zdx/inventory/software/%E0%A4%A')).status, 400);
});

test('the fixed queries match the shapes the widgets read', async () => {
  const z = async id => (await (await call('/api/zins/' + id + '?days=7')).json()).data;
  assert.ok(Array.isArray((await z('webTrend')).WEB_TRAFFIC.no_grouping.entries[0].trend.trend_values));
  assert.ok((await z('shadowItSummary')).SHADOW_IT.shadow_it_summary.group_by_app_cat_for_app.entries.length > 0);
  assert.ok((await z('firewallServices')).ZERO_TRUST_FIREWALL.network_service.entries.length > 0);
  assert.equal((await (await call('/api/zdxgql/crashEvents?hours=24')).json()).window.hours, 2, 'device events are capped at 2 hours');
  assert.equal((await (await call('/api/zdxgql/wifi?hours=24')).json()).window.hours, 24);
});

test('secrets and key material never reach the browser', async () => {
  const text = (await Promise.all(['/api/zpa/connectors', '/api/zpa/enrollmentCerts', '/api/zcc/devices', '/api/zia/locations', '/api/settings'].map(async p => (await call(p)).text()))).join('\n');
  for (const word of ['fingerprint', 'privateKey', '"certificate"', '"password"', '"otp"', 'preSharedKey', 'vpnCredentials']) assert.ok(!text.includes(word), word);
  assert.ok(!('clientSecret' in await (await call('/api/settings')).json()));
});

test('settings refuse host names that could redirect credentials', async () => {
  assert.equal((await json('PUT', '/api/settings', { cloud: 'evil.example/x#' })).status, 400);
  assert.equal((await json('PUT', '/api/settings', { vanityDomain: 'evil.example/x?' })).status, 400);
  const ok = await (await json('PUT', '/api/settings', { cloud: 'beta', vanityDomain: 'https://acme.zslogin.net' })).json();
  assert.equal(ok.apiBase, 'https://api.beta.zsapi.net/zdx/v1');
  assert.equal(ok.tokenUrl, 'https://acme.zsloginbeta.net/oauth2/v1/token');
  assert.equal((await json('PUT', '/api/settings', { map: { provider: 'custom', customUrl: 'http://tiles.example/{z}/{x}/{y}.png' } })).status, 400, 'http tile URLs are refused');
  assert.equal((await json('PUT', '/api/settings', { map: { provider: 'custom', customUrl: 'https://tiles.example/{z}/{x}/{y}.png' } })).status, 200);
  const tilesNow = async () => (await (await call('/api/status')).json()).mapTiles;
  assert.match((await tilesNow()).url, /^https:\/\/tiles\.example\//);
  assert.equal((await json('PUT', '/api/settings', { map: { provider: 'osm' } })).status, 200);
  assert.match((await tilesNow()).url, /openstreetmap/, 'OpenStreetMap is used once it is chosen');
  assert.equal((await json('PUT', '/api/settings', { map: { provider: 'builtin' } })).status, 200);
  assert.deepEqual(await tilesNow(), { builtin: true, maxZoom: 7 }, 'the built-in map names no tile server');
  const prod = await (await json('PUT', '/api/settings', { cloud: '', vanityDomain: 'acme' })).json();
  assert.equal(prod.tokenUrl, 'https://acme.zslogin.net/oauth2/v1/token');
  assert.equal(prod.hasSecret, false);
});

test('dashboards are validated, and a stale save is refused', async () => {
  assert.equal((await json('PUT', '/api/dashboards', { dashboards: [null] })).status, 400);
  assert.equal((await json('PUT', '/api/dashboards', { dashboards: 'x' })).status, 400);
  const first = await (await json('PUT', '/api/dashboards', { dashboards: [{ id: 'a', name: 'A', widgets: [null, { id: 'w', type: 'score-kpi', span: 99, options: { view: '<script>' } }, { id: 'bad', type: 'NOT OK' }] }], kiosk: { playlist: [{ dashboardId: 'a' }, { dashboardId: 'gone' }] } })).json();
  assert.equal(first.dashboards[0].widgets.length, 1);
  assert.equal(first.dashboards[0].widgets[0].span, 3);
  assert.equal(first.dashboards[0].widgets[0].options.view, undefined);
  assert.equal(first.kiosk.playlist.length, 1);
  assert.equal((await json('PUT', '/api/dashboards', { ...first, rev: first.rev - 1 })).status, 409);
  assert.equal((await json('PUT', '/api/dashboards', first)).status, 200);
});

test('a kiosk token can read dashboards and data, and nothing else', async () => {
  const { token } = await (await json('POST', '/api/kiosk-tokens', { name: 'test screen' })).json();
  const k = (p, init = {}) => fetch(BASE + p, { ...init, headers: { 'X-Kiosk-Token': token, ...(init.headers || {}) } });
  assert.equal((await k('/api/dashboards')).status, 200);
  assert.equal((await k('/api/zdx/apps')).status, 200);
  assert.equal((await k('/api/settings')).status, 403);
  assert.equal((await k('/api/kiosk-tokens')).status, 403);
  assert.equal((await k('/api/dashboards', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"dashboards":[]}' })).status, 403);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'kiosk-tokens.json'), 'utf8').includes(token), 'token is stored only as a hash');
});

test('secrets are encrypted at rest and settings.json holds none', async () => {
  assert.equal((await json('PUT', '/api/settings', { clientSecret: 'super-secret-value-123' })).status, 200);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8').includes('super-secret-value-123'));
  const vault = fs.readFileSync(path.join(dataDir, 'secrets.enc'), 'utf8');
  assert.ok(!vault.includes('super-secret-value-123')); assert.match(vault, /aes-256-gcm/);
  assert.equal((await (await call('/api/settings')).json()).secretHint, '••••-123');
});

test('sign-out ends the session', async () => {
  assert.equal((await call('/api/logout', { method: 'POST' })).status, 200);
  assert.equal((await call('/api/settings')).status, 403);
});

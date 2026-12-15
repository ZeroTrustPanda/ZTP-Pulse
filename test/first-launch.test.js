// First launch without PULSE_ADMIN_PASSWORD: the password can be created only from the machine
// running Pulse, only by Pulse's own page, and Pulse is locked again after a restart.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 20000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-first-'));
let child;
async function start() {
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', PULSE_DATA_DIR: dataDir }; delete env.PULSE_ADMIN_PASSWORD; delete env.HUB_ADMIN_PASSWORD;
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/status'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start');
}
const post = (p, body, headers = {}) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
after(() => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('first-launch password: local, same-origin, JSON only; locked after restart', async () => {
  await start();
  assert.equal((await (await fetch(BASE + '/api/status')).json()).canCreatePassword, true);
  const pw = 'first-launch-password-1';
  assert.equal((await fetch(BASE + '/api/setup-password', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ password: pw }) })).status, 415, 'a cross-site form post is refused');
  assert.equal((await post('/api/setup-password', { password: pw }, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await post('/api/setup-password', { password: pw }, { 'X-Forwarded-For': '203.0.113.9' })).status, 403, 'a proxied request is not local');
  assert.equal((await post('/api/setup-password', { password: 'short' })).status, 400);
  assert.equal((await post('/api/setup-password', { password: pw })).status, 200);
  assert.equal((await post('/api/setup-password', { password: pw })).status, 409);
  assert.ok(!fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8').includes(pw));
  // Wait until the first server has really exited, or the status check below could reach it instead of the new one.
  await new Promise(done => { child.once('exit', done); child.kill(); });
  await start();
  const st = await (await fetch(BASE + '/api/status')).json();
  assert.equal(st.locked, true); assert.equal(st.needsPassword, false);
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/login', { password: 'wrong-password-' + i })).status, 401);
  assert.equal((await post('/api/login', { password: pw })).status, 429, 'sign-in is throttled after five failures');
});

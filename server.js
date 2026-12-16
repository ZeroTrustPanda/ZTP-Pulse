// ZTP Pulse server.
// Zero dependencies: needs Node 18 or later (built-in fetch), or runs as the standalone build.
// - Holds the OneAPI credentials server-side; the client secret is encrypted at rest (vault.js)
//   with a key derived from the admin password, and the browser never sees it.
// - Read-only by design: only GET requests to allowlists and fixed named GraphQL queries are sent.
// - Admin screens need the admin password. Kiosk screens use a kiosk token and can only read.

'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Settings come from PULSE_* environment variables; the older HUB_* names still work.
function env(name) { const v = process.env['PULSE_' + name]; return v != null && v !== '' ? v : (process.env['HUB_' + name] || ''); }
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
// The single-file build (dist/ztp-pulse.js, and the standalone executables made from it) carries the
// web pages inside itself, in global.__PULSE_ASSETS, and keeps its settings next to the executable.
const EMBEDDED = global.__PULSE_ASSETS || null;
const COMPILED = EMBEDDED && !/^(node|bun)(\.exe)?$/i.test(path.basename(process.execPath));
const CONFIG_DIR = env('DATA_DIR') || (COMPILED ? (() => {
  const dir = path.dirname(process.execPath);
  return fs.existsSync(path.join(dir, 'hub-data')) && !fs.existsSync(path.join(dir, 'pulse-data')) ? path.join(dir, 'hub-data') : path.join(dir, 'pulse-data');
})() : path.join(ROOT, 'config'));
const VERSION = '1.1.1';
const PRODUCT = 'ZTP Pulse';
const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
const DASHBOARDS_FILE = path.join(CONFIG_DIR, 'dashboards.json');
const TOKENS_FILE = path.join(CONFIG_DIR, 'kiosk-tokens.json');

// ---------- config files ----------

const DEFAULT_SETTINGS = {
  vanityDomain: '',
  clientId: '',
  clientSecret: '',
  cloud: '',                       // blank = production (api.zsapi.net); e.g. "beta" -> api.beta.zsapi.net
  audience: 'https://api.zscaler.com',
  pollSeconds: 300,
  demoMode: true,
  products: { zdx: true, zins: false, zpa: false, zcc: false, zia: false, zdxgql: false },   // which OneAPI products this client should query
  zpaCustomerId: '',                                 // ZPA tenant (customer) ID, needed for ZPA paths
  map: { provider: 'builtin', cartoKey: '', cartoStyle: 'voyager', customUrl: '', customAttribution: '' },  // street map tiles for the Access map
  setupDone: false                 // the first-launch setup wizard has been finished or skipped
};
const ZINS_QUERIES = require('./zins-queries');
const { demoData, demoZins, demoZpa, demoZdxGql } = require('./demo-data');

const DEFAULT_DASHBOARDS = {
  dashboards: [
    {
      id: 'exec', name: 'Executive overview', sinceHours: 24,
      widgets: [
        { id: 'e1', type: 'score-kpi', span: 2 },
        { id: 'e2', type: 'alerts-kpi', span: 2 },
        { id: 'e3', type: 'devices-kpi', span: 2 },
        { id: 'e4', type: 'apps-table', span: 6 },
        { id: 'e5', type: 'zins-threats', span: 3, options: { days: 7 } },
        { id: 'e6', type: 'zins-incidents', span: 3, options: { days: 14 } },
        { id: 'e7', type: 'zins-shadow-it', span: 4, options: { days: 7 } },
        { id: 'e8', type: 'zins-iot', span: 2 },
        { id: 'e9', type: 'alert-history', span: 6 }
      ]
    },
    {
      id: 'servicedesk', name: 'Service desk', sinceHours: 2,
      widgets: [
        { id: 's1', type: 'app-spotlight', span: 4, options: { appId: 'worst' } },
        { id: 's2', type: 'alerts', span: 2, options: { minDevices: 2, sort: 'devices' } },
        { id: 's3', type: 'score-by-location', span: 3, options: { appId: 'worst' } },
        { id: 's4', type: 'poor-users', span: 3, options: { appId: 'worst' } },
        { id: 's5', type: 'device-health', span: 4, options: { appId: 'worst' } },
        { id: 's6', type: 'device-events', span: 2, options: { appId: 'worst' } }
      ]
    }
  ],
  kiosk: {
    pollSeconds: 300,
    playlist: [
      { dashboardId: 'exec', dwellSeconds: 30 },
      { dashboardId: 'servicedesk', dwellSeconds: 30 }
    ]
  }
};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return JSON.parse(JSON.stringify(fallback)); }
}
function writeJson(file, data) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* windows */ }
}
const VAULT = require('./vault')({ dir: CONFIG_DIR, writeFileAtomic: writeJson });

// Secrets saved by versions before 1.0 sat in settings.json. Once the vault is open, move them in
// and rewrite settings.json without them.
function migrateSecrets() {
  if (!VAULT.isUnlocked()) return;
  const saved = readJson(SETTINGS_FILE, null); if (!saved) return;
  let changed = false;
  if (saved.clientSecret) { VAULT.set('clientSecret', saved.clientSecret); delete saved.clientSecret; changed = true; }
  if (saved.map && saved.map.cartoKey) { VAULT.set('cartoKey', saved.map.cartoKey); delete saved.map.cartoKey; changed = true; }
  if ('clientSecret' in saved) { delete saved.clientSecret; changed = true; }
  if (saved.map && 'cartoKey' in saved.map) { delete saved.map.cartoKey; changed = true; }
  if (changed) { writeJson(SETTINGS_FILE, saved); console.log('Moved saved secrets from settings.json into the encrypted vault.'); }
}
function withoutSecrets(obj) {
  const o = JSON.parse(JSON.stringify(obj)); delete o.clientSecret; if (o.map) delete o.map.cartoKey; return o;
}

function loadSettings() {
  const saved = readJson(SETTINGS_FILE, {});
  const s = { ...DEFAULT_SETTINGS, ...saved, products: { ...DEFAULT_SETTINGS.products, ...(saved.products || {}) }, map: { ...DEFAULT_SETTINGS.map, ...(saved.map || {}) } };
  // Up to 1.1.0 OpenStreetMap was the default and was saved without anyone choosing it. It now
  // has to be picked in Settings; until then the built-in map is used.
  if (s.map.provider === 'osm' && !s.map.osmChosen) s.map.provider = 'builtin';
  // Secrets come only from the encrypted vault (in memory while unlocked) or from the environment.
  s.clientSecret = VAULT.get('clientSecret');
  s.map.cartoKey = VAULT.get('cartoKey');
  // Environment variables win, so credentials can stay out of files entirely.
  if (process.env.ZDX_VANITY_DOMAIN) s.vanityDomain = process.env.ZDX_VANITY_DOMAIN;
  if (process.env.ZDX_CLIENT_ID) s.clientId = process.env.ZDX_CLIENT_ID;
  if (process.env.ZDX_CLIENT_SECRET) s.clientSecret = process.env.ZDX_CLIENT_SECRET;
  if (process.env.ZDX_CLOUD) s.cloud = process.env.ZDX_CLOUD;
  if (process.env.ZPA_CUSTOMER_ID) s.zpaCustomerId = process.env.ZPA_CUSTOMER_ID;
  return s;
}
function publicSettings(s) {
  return {
    vanityDomain: s.vanityDomain,
    clientId: s.clientId,
    hasSecret: Boolean(s.clientSecret),
    secretHint: s.clientSecret ? '••••' + s.clientSecret.slice(-4) : '',
    cloud: s.cloud,
    audience: s.audience,
    pollSeconds: s.pollSeconds,
    demoMode: s.demoMode,
    setupDone: Boolean(s.setupDone),
    fromEnv: {
      vanityDomain: Boolean(process.env.ZDX_VANITY_DOMAIN),
      clientId: Boolean(process.env.ZDX_CLIENT_ID),
      clientSecret: Boolean(process.env.ZDX_CLIENT_SECRET)
    },
    products: s.products,
    zpaCustomerId: s.zpaCustomerId,
    zpaBase: zpaBase(s),
    zccBase: PRODUCTS.zccBase(s),
    ziaBase: PRODUCTS.ziaBase(s),
    map: { provider: s.map.provider, cartoStyle: s.map.cartoStyle, hasCartoKey: Boolean(s.map.cartoKey), customUrl: s.map.customUrl, customAttribution: s.map.customAttribution },
    tokenUrl: tokenUrl(s),
    apiBase: apiBase(s),
    zinsUrl: zinsUrl(s)
  };
}
// Tile settings the browser needs for the Access map. A CARTO key ends up in tile URLs anyway,
// so restrict it to this Pulse server's address in CARTO's dashboard.
const TILE_URL = /^https:\/\/[^\s]+\{z\}[^\s]*\{x\}[^\s]*\{y\}/;
function mapTiles(s) {
  const m = s.map || {};
  // The built-in map draws country and US state outlines that ship with Pulse: no tile server.
  if (!['osm', 'carto', 'custom'].includes(m.provider)) return { builtin: true, maxZoom: 7 };
  const osm = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19, darkFilter: true };
  if (m.provider === 'carto' && m.cartoKey) {
    const k = encodeURIComponent(m.cartoKey);
    return { url: `https://basemaps.cartocdn.com/rastertiles/${m.cartoStyle === 'light_all' ? 'light_all' : 'voyager'}/{z}/{x}/{y}.png?key=${k}`, darkUrl: `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${k}`,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO', maxZoom: 19, darkFilter: false };
  }
  if (m.provider === 'custom' && TILE_URL.test(m.customUrl || '')) return { url: m.customUrl, attribution: m.customAttribution || '', maxZoom: 19, darkFilter: true };
  return osm;
}
// The cloud name and vanity domain become part of a hostname, so only plain DNS labels are accepted.
// Anything else is treated as blank: credentials are never sent to a host built from free text.
function cleanCloud(v) { const c = String(v || '').trim().toLowerCase(); return /^[a-z0-9][a-z0-9-]{0,30}$/.test(c) ? c : ''; }
function cleanVanity(v) {
  const x = String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.zslogin[a-z0-9]*\.net.*$/, '');
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(x) ? x : '';
}
function apiHost(s) { const c = cleanCloud(s.cloud); return c ? `https://api.${c}.zsapi.net` : 'https://api.zsapi.net'; }
function zpaBase(s) { return apiHost(s) + '/zpa/mgmtconfig'; }
function zinsUrl(s) { return apiHost(s) + '/zins/graphql'; }
function apiBase(s) { return apiHost(s) + '/zdx/v1'; }
// ZIdentity sign-in host: <vanity>.zslogin.net in production, <vanity>.zslogin<cloud>.net elsewhere.
function tokenUrl(s) {
  const v = cleanVanity(s.vanityDomain);
  return v ? `https://${v}.zslogin${cleanCloud(s.cloud)}.net/oauth2/v1/token` : '';
}

// ---------- outbound calls ----------

// Every call to Zscaler goes through here: a time limit (30 seconds unless the caller says otherwise), so a stalled connection can't hold a
// request slot for good, and network failures reported as a clear 502/504 instead of a stack trace.
const UPSTREAM_TIMEOUT_MS = 30000;
// Analytics (GraphQL) queries over long periods are slow: a 90-day Risk360 history took more than
// 30 seconds on a live tenant, so those calls get longer.
const ANALYTICS_TIMEOUT_MS = 90000;
async function outbound(url, init, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) {
    const host = new URL(url).host;
    if (e && e.name === 'TimeoutError') throw httpError(504, `${host} did not answer within ${timeoutMs / 1000} seconds.`);
    const code = (e && e.cause && e.cause.code) || (e && e.message) || 'network error';
    throw httpError(502, `Could not reach ${host} (fetch failed: ${code}).`);
  }
}
// An authenticated read with the shared retry rules: one retry with a fresh token after a 401,
// and up to three retries after a 429, waiting the time Zscaler asks for when it says.
async function upstream(s, url, init = {}, timeoutMs) {
  for (let attempt = 0; ; attempt++) {
    const token = await getAccessToken(s);
    const res = await outbound(url, { method: 'GET', ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.headers || {}) } }, timeoutMs);
    if (res.status === 401 && attempt === 0) { tokenCache.expires = 0; continue; }
    if (res.status === 429 && attempt < 3) {
      // Wait as long as Zscaler asks (Retry-After or RateLimit-Reset, in seconds), within reason; otherwise back off.
      const asked = Number(res.headers.get('retry-after') || res.headers.get('ratelimit-reset'));
      await sleep(asked > 0 && asked <= 20 ? asked * 1000 + 250 : 1000 * 2 ** attempt);
      continue;
    }
    if (res.status === 429) {   // still limited after the retries: say so in words the widget can show
      const error = 'Zscaler is limiting how often this API can be called. Pulse will try again on the next refresh.';
      return { ok: false, status: 429, text: JSON.stringify({ error }), json: { error } };
    }
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, text, json };
  }
}

// ---------- OAuth token (client credentials) ----------

let tokenCache = { key: '', token: '', expires: 0 };

async function getAccessToken(s) {
  const key = `${s.vanityDomain}|${s.clientId}|${s.clientSecret}|${s.audience}`;
  if (tokenCache.key === key && Date.now() < tokenCache.expires) return tokenCache.token;
  if (!s.clientSecret && !VAULT.isUnlocked() && VAULT.exists()) throw httpError(423, 'Pulse is locked after a restart. An admin must sign in to unlock the encrypted client secret (or set PULSE_ADMIN_PASSWORD so it unlocks on start).');
  if (!s.vanityDomain || !s.clientId || !s.clientSecret) throw httpError(400, 'API credentials are not set. Add them in Settings.');
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: s.clientId,
    client_secret: s.clientSecret,
    audience: s.audience || 'https://api.zscaler.com'
  });
  const url = tokenUrl(s);
  if (!url) throw httpError(400, 'The vanity domain is not valid. Enter only the name before .zslogin.net.');
  const res = await outbound(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body
  });
  const text = await res.text();
  if (!res.ok) throw httpError(502, `Token request failed (${res.status}). Check the vanity domain, client ID and secret. ${text.slice(0, 200)}`);
  let json = null; try { json = JSON.parse(text); } catch { /* handled below */ }
  if (!json || !json.access_token) throw httpError(502, 'ZIdentity answered without an access token.');
  tokenCache = { key, token: json.access_token, expires: Date.now() + Math.max(60, (json.expires_in || 3600) - 120) * 1000 };
  return tokenCache.token;
}

// ---------- read-only ZDX proxy ----------

// Only these GET paths are ever sent to ZDX. Nothing here can change ZDX configuration
// or start a deep trace. Give the API client a view-only ZDX role as well.
const ALLOWED_PATHS = [
  /^\/apps$/,
  /^\/apps\/\d+$/,
  /^\/apps\/\d+\/(score|metrics|users)$/,
  /^\/devices$/,
  /^\/devices\/\d+$/,
  /^\/devices\/\d+\/(health-metrics|events|apps)$/,
  /^\/devices\/\d+\/apps\/\d+\/cloudpath-probes$/,
  /^\/devices\/\d+\/apps\/\d+\/cloudpath-probes\/\d+\/cloudpath$/,
  /^\/alerts\/(ongoing|historical)$/,
  /^\/administration\/(locations|departments)$/,
  /^\/active_geo$/,
  /^\/users$/,
  /^\/users\/\d+$/,   // one user with their devices (the app user list has no devices)
  /^\/devices\/\d+\/apps\/\d+\/call-quality-metrics$/,
  /^\/inventory\/software$/,
  /^\/alerts\/\d+\/affected_devices$/,
  /^\/devices\/\d+\/apps\/\d+\/web-probes$/,
  /^\/devices\/\d+\/apps\/\d+\/web-probes\/\d+$/,
  /^\/devices\/\d+\/deeptraces$/,
  /^\/inventory\/software\/[A-Za-z0-9._%:-]{1,200}$/
];
const ALLOWED_QUERY = new Set(['since', 'from', 'to', 'location_id', 'department_id', 'geo_id', 'metric_name', 'limit', 'offset', 'score_bucket', 'search']);

const responseCache = new Map(); // key -> { at, status, body }
// Drop cached answers older than an hour so memory doesn't grow; nothing is cached on disk.
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of responseCache) if (!v || v.at < now - 3600000) responseCache.delete(k);
  for (const [k, exp] of sessions) if (exp < now) sessions.delete(k);
  for (const [k, f] of loginFails) if (f.until < now) loginFails.delete(k);
}, 600000).unref();
let inFlight = 0;
const MAX_CONCURRENT = 4;
const waiters = [];
async function slot() {
  if (inFlight < MAX_CONCURRENT) { inFlight++; return; }
  await new Promise(r => waiters.push(r));
  inFlight++;
}
function release() { inFlight--; const n = waiters.shift(); if (n) n(); }

// Client Connector and ZIA configuration (read-only), see more-products.js.
const PRODUCTS = require('./more-products')({ upstream, apiHost, slot, release, cache: responseCache, httpError });

// ---------- ZDX GraphQL (Advanced Plus) ----------
const ZDX_GQL = require('./zdx-graphql');
const ZDX_GQL_MAX_HOURS = { crashEvents: 2 };   // device_events accepts at most a 2-hour range
function zdxGqlWindow(hours, id) {
  const h = Math.max(1, Math.min(ZDX_GQL_MAX_HOURS[id] || 48, Math.round(Number(hours) || 24)));
  const to = Math.floor(Date.now() / 3600000) * 3600000;   // hour boundary, as the API requires
  return { from: new Date(to - h * 3600000).toISOString().replace('.000Z', 'Z'), to: new Date(to).toISOString().replace('.000Z', 'Z'), hours: h };
}
async function zdxGqlQuery(s, id, hours) {
  const tpl = ZDX_GQL[id];
  if (!tpl) throw httpError(404, `Unknown ZDX GraphQL query: ${id}`);
  if (/\bmutation\b/i.test(tpl)) throw httpError(403, 'Blocked: queries must be read-only.');
  const win = zdxGqlWindow(hours, id);
  const cacheKey = `zdxgql:${id}:${win.from}:${win.hours}` + (s.demoMode ? '|demo' : '');
  const ttl = Math.max(300, Number(s.pollSeconds) || 300) * 1000;
  const hit = responseCache.get(cacheKey);
  if (hit && Date.now() - hit.at < ttl) return hit;
  if (s.demoMode) {
    const entry = { at: Date.now(), status: 200, body: JSON.stringify({ window: win, data: demoZdxGql(id) }) };
    responseCache.set(cacheKey, entry); return entry;
  }
  if (!s.products.zdxgql) throw httpError(403, 'ZDX GraphQL is switched off in Settings. It needs ZDX Advanced Plus.');
  const query = tpl.replace('__FROM__', win.from).replace('__TO__', win.to);
  await slot();
  try {
    const r = await upstream(s, zinsUrl(s), { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Encoding': 'gzip' }, body: JSON.stringify({ query }) }, ANALYTICS_TIMEOUT_MS);
    if (!r.ok) return { at: Date.now(), status: r.status, body: JSON.stringify({ error: `ZDX GraphQL answered ${r.status}. It needs ZDX Advanced Plus and a ZDX role on the API client. ${r.text.slice(0, 300)}` }) };
    const errors = r.json && Array.isArray(r.json.errors) ? r.json.errors : [];
    if (errors.length && !r.json.data) return { at: Date.now(), status: 502, body: JSON.stringify({ error: 'ZDX GraphQL error: ' + errors.map(e => e.message).join('; ').slice(0, 400) + ' (edit zdx-graphql.js)' }) };
    const entry = { at: Date.now(), status: 200, body: JSON.stringify({ window: win, data: r.json && r.json.data }) };
    responseCache.set(cacheKey, entry);
    return entry;
  } finally { release(); }
}
// ZDX alert IDs are 64-bit integers, larger than a browser's JSON.parse can hold exactly: the last
// digits come back as zeros and the follow-up call (/alerts/{id}/affected_devices) fails with 400.
// Integers of 16 digits or more are therefore sent to the browser as strings. Text inside JSON
// strings is left alone.
function quoteBigInts(json) {
  return json.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*/g, tok => (/^-?\d{16,}$/.test(tok) ? `"${tok}"` : tok));
}

async function zdxGet(s, zpath, query) {
  if (!ALLOWED_PATHS.some(rx => rx.test(zpath))) throw httpError(403, `Blocked: ${zpath} is not on the read-only allowlist.`);
  const qs = new URLSearchParams();
  for (const [k, v] of query) if (ALLOWED_QUERY.has(k)) qs.append(k, v);
  const cacheKey = zpath + '?' + qs.toString() + (s.demoMode ? '|demo' : '');
  // A user's device list changes rarely and costs one call per user, so it is kept for 30 minutes.
  const ttl = /^\/users\/\d+$/.test(zpath) ? 1800000 : Math.max(30, Math.min(Number(s.pollSeconds) || 300, 900) - 5) * 1000;
  const hit = responseCache.get(cacheKey);
  if (hit && Date.now() - hit.at < ttl) return { ...hit, cached: true };

  if (s.demoMode) {
    const body = JSON.stringify(demoData(zpath, qs));
    const entry = { at: Date.now(), status: 200, body };
    responseCache.set(cacheKey, entry);
    return entry;
  }

  if (!s.products.zdx) throw httpError(403, 'ZDX is switched off in Settings.');
  await slot();
  try {
    const r = await upstream(s, apiBase(s) + zpath + (qs.toString() ? '?' + qs.toString() : ''), { headers: { 'Accept-Encoding': 'gzip' } });
    const entry = { at: Date.now(), status: r.status, body: quoteBigInts(r.text || '{}') };
    if (r.ok) responseCache.set(cacheKey, entry);
    return entry;
  } finally { release(); }
}

// ---------- read-only Z-Insights (ZIA analytics GraphQL) ----------

// The window always ends at midnight UTC two days ago, because Z-Insights runs 24 to 48 hours behind.
function zinsWindow(days) {
  // Up to 30 days for traffic domains; Risk360 trends may ask for up to 90.
  const d = Math.max(1, Math.min(90, Number(days) || 7));
  const end = Math.floor(Date.now() / 86400000) * 86400000 - 2 * 86400000;
  return { start: end - d * 86400000, end, days: d };
}

async function zinsQuery(s, id, days) {
  const query = ZINS_QUERIES[id];
  if (!query) throw httpError(404, `Unknown Z-Insights query: ${id}`);
  if (/\bmutation\b/i.test(query)) throw httpError(403, 'Blocked: Z-Insights queries must be read-only.');
  const win = zinsWindow(days);
  const cacheKey = `zins:${id}:${win.start}:${win.end}` + (s.demoMode ? '|demo' : '');
  const ttl = Math.max(300, Number(s.pollSeconds) || 300) * 1000;
  const hit = responseCache.get(cacheKey);
  if (hit && Date.now() - hit.at < ttl) return hit;

  if (s.demoMode) {
    const entry = { at: Date.now(), status: 200, body: JSON.stringify({ window: win, data: demoZins(id, win) }) };
    responseCache.set(cacheKey, entry);
    return entry;
  }
  if (!s.products.zins) throw httpError(403, 'Z-Insights is switched off in Settings.');

  await slot();
  try {
    const variables = /\$start_time/.test(query) ? { start_time: win.start, end_time: win.end } : /\$scoring_date/.test(query) ? { scoring_date: win.end - 86400000 } : {};
    const r = await upstream(s, zinsUrl(s), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) }, ANALYTICS_TIMEOUT_MS);
    if (!r.ok) return { at: Date.now(), status: r.status, body: JSON.stringify({ error: `Z-Insights answered ${r.status}. ${r.text.slice(0, 300)}` }) };
    const errors = r.json && Array.isArray(r.json.errors) ? r.json.errors : [];
    if (errors.length && !r.json.data) return { at: Date.now(), status: 502, body: JSON.stringify({ error: 'Z-Insights query error: ' + errors.map(e => e.message).join('; ').slice(0, 400) + ' (edit zins-queries.js)' }) };
    const entry = { at: Date.now(), status: 200, body: JSON.stringify({ window: win, data: r.json && r.json.data, warnings: errors.length ? errors.map(e => e.message) : undefined }) };
    responseCache.set(cacheKey, entry);
    return entry;
  } finally { release(); }
}

// ---------- read-only ZPA (management API list endpoints) ----------

// Each key maps to one GET list endpoint. Certificate bodies, private keys and fingerprints are
// stripped before anything reaches the browser.
const ZPA_RESOURCES = {
  connectors: 'v1/admin/customers/{c}/connector',
  connectorGroups: 'v1/admin/customers/{c}/appConnectorGroup',
  serviceEdges: 'v1/admin/customers/{c}/serviceEdge',
  enrollmentCerts: 'v2/admin/customers/{c}/enrollmentCert',
  webCerts: 'v2/admin/customers/{c}/clientlessCertificate/issued',
  appSegments: 'v1/admin/customers/{c}/application',
  segmentGroups: 'v1/admin/customers/{c}/segmentGroup',
  serverGroups: 'v1/admin/customers/{c}/serverGroup',
  posture: 'v2/admin/customers/{c}/posture',
  trustedNetworks: 'v2/admin/customers/{c}/network',
  accessRules: 'v1/admin/customers/{c}/policySet/rules/policyType/ACCESS_POLICY'
};
const ZPA_MAX_PAGES = 20;
const ZPA_STRIP = new Set(['certificate', 'certificates', 'privateKey', 'privateKeyPresent', 'fingerprint', 'csr', 'publicKey', 'issuedCertId', 'provisioningKey', 'signingCert']);
function stripSecrets(o) {
  if (Array.isArray(o)) return o.map(stripSecrets);
  if (o && typeof o === 'object') { const out = {}; for (const [k, v] of Object.entries(o)) if (!ZPA_STRIP.has(k)) out[k] = stripSecrets(v); return out; }
  return o;
}

async function zpaList(s, key) {
  const tpl = ZPA_RESOURCES[key];
  if (!tpl) throw httpError(404, `Unknown ZPA resource: ${key}`);
  const cacheKey = `zpa:${key}` + (s.demoMode ? '|demo' : '');
  const ttl = Math.max(60, Math.min(Number(s.pollSeconds) || 300, 900) - 5) * 1000;
  const hit = responseCache.get(cacheKey);
  if (hit && Date.now() - hit.at < ttl) return hit;
  if (s.demoMode) {
    const entry = { at: Date.now(), status: 200, body: JSON.stringify({ list: stripSecrets(demoZpa(key)) }) };
    responseCache.set(cacheKey, entry); return entry;
  }
  if (!s.products.zpa) throw httpError(403, 'ZPA is switched off in Settings.');
  if (!/^\d{6,25}$/.test(String(s.zpaCustomerId || ''))) throw httpError(400, 'Add your ZPA customer ID in Settings.');
  const base = zpaBase(s) + '/' + tpl.replace('{c}', s.zpaCustomerId);
  const all = []; let capped = false;
  await slot();
  try {
    for (let page = 1; page <= ZPA_MAX_PAGES; page++) {
      const r = await upstream(s, `${base}?page=${page}&pagesize=500`);
      if (!r.ok) return { at: Date.now(), status: r.status, body: JSON.stringify({ error: `ZPA answered ${r.status}. Check the customer ID and that the API client has a read-only ZPA role. ${r.text.slice(0, 200)}` }) };
      const j = r.json || {};
      const items = Array.isArray(j) ? j : (j.list || []);
      all.push(...items);
      const pages = Number(j.totalPages || 1);
      if (Array.isArray(j) || page >= pages || !items.length) break;
      if (page === ZPA_MAX_PAGES) capped = true;   // more than 10,000 records: the rest is not read
    }
  } finally { release(); }
  const entry = { at: Date.now(), status: 200, body: JSON.stringify({ list: stripSecrets(all), capped }) };
  responseCache.set(cacheKey, entry);
  return entry;
}

// ---------- kiosk tokens ----------

function hashToken(t) { return crypto.createHash('sha256').update(t).digest('hex'); }
function loadTokens() { return readJson(TOKENS_FILE, []); }
function validKioskToken(req) {
  const t = req.headers['x-kiosk-token'];
  if (!t || typeof t !== 'string') return false;
  const h = hashToken(t);
  return loadTokens().some(x => x.hash === h && !x.revoked);
}

// ---------- http plumbing ----------

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const TRUST_PROXY = /^(1|true|yes)$/i.test(env('TRUST_PROXY'));
const viaProxy = req => Boolean(req.headers['x-forwarded-for'] || req.headers.forwarded || req.headers['x-real-ip']);
// "Local" means a browser on the machine running Pulse. A request relayed by a reverse proxy on the
// same machine also arrives from loopback, so anything carrying proxy headers is never local.
function isLocal(req) { return LOOPBACK.has(req.socket.remoteAddress || '') && !viaProxy(req); }
// Address used for the sign-in throttle. Behind a reverse proxy, set PULSE_TRUST_PROXY=1 so each
// visitor is counted separately instead of everyone sharing the proxy's address.
function clientIp(req) {
  const fwd = TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return fwd || req.socket.remoteAddress || '?';
}
// Requests that change something must come from Pulse's own pages. Browsers send Origin (and
// Sec-Fetch-Site) on cross-site POSTs, so another website can't drive these endpoints.
function requireSameOrigin(req) {
  if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') throw httpError(403, 'Cross-site requests are not allowed.');
  const origin = req.headers.origin;
  if (!origin) return;
  let host = ''; try { host = new URL(origin).host; } catch { /* malformed */ }
  if (!host || host !== req.headers.host) throw httpError(403, 'Cross-site requests are not allowed.');
}
// When Pulse listens on loopback only, the Host header must name this machine. This stops a
// DNS-rebinding page from talking to Pulse under another name.
const LOCAL_ONLY = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
// Extra names Pulse answers to, for a reverse proxy on the same machine: PULSE_ALLOWED_HOSTS=pulse.example.com
const EXTRA_HOSTS = env('ALLOWED_HOSTS').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
function requireKnownHost(req) {
  if (!LOCAL_ONLY) return;
  const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]', ...EXTRA_HOSTS].includes(h)) throw httpError(403, 'Open Pulse as http://localhost or http://127.0.0.1, or list this host name in PULSE_ALLOWED_HOSTS.');
}
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  // Scripts and styles come only from Pulse itself; images also allow https for map tiles.
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
function send(res, status, data, type = 'application/json') {
  const body = type === 'application/json' && typeof data !== 'string' && !Buffer.isBuffer(data) ? JSON.stringify(data) : data;
  res.writeHead(status, { 'Content-Type': type + (type.startsWith('text/') || /json|javascript|svg/.test(type) ? '; charset=utf-8' : ''), 'Content-Length': Buffer.byteLength(body), ...SECURITY_HEADERS });
  res.end(res.req && res.req.method === 'HEAD' ? undefined : body);
}
async function readBody(req) {
  // JSON only: a plain HTML form on another site can't produce this content type without a preflight.
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) throw httpError(415, 'Send JSON (Content-Type: application/json).');
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 1e6) throw httpError(413, 'Body too large'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  let body; try { body = raw ? JSON.parse(raw) : {}; } catch { throw httpError(400, 'Invalid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'Send a JSON object.');
  return body;
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// ---------- admin access ----------
// Every admin screen needs the admin password, which also unlocks the encrypted secrets.
// Either set PULSE_ADMIN_PASSWORD (Pulse then unlocks itself on start), or create the password
// in the app on first launch from the machine running Pulse. Kiosk screens use kiosk tokens.
const ADMIN_PASSWORD = env('ADMIN_PASSWORD');
const SECURE_COOKIE = /^(1|true|yes)$/i.test(env('SECURE_COOKIE'));
const sessions = new Map();           // sha256(session id) -> expiry (memory only)
const loginFails = new Map();         // ip -> { n, until }
function cookie(req, name) { const m = String(req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)')); return m ? m[1] : ''; }
function hasSession(req) {
  const id = cookie(req, 'pulse_admin'); if (!id) return false;
  const h = crypto.createHash('sha256').update(id).digest('hex'); const exp = sessions.get(h);
  if (!exp) return false; if (exp < Date.now()) { sessions.delete(h); return false; } return true;
}
function isAdmin(req) { return hasSession(req); }
function requireAdmin(req) {
  if (!isAdmin(req)) throw httpError(403, 'Sign in as an admin to use this page.');
}
function requireViewer(req) {
  if (isAdmin(req) || validKioskToken(req)) return;
  throw httpError(401, 'Sign in, or use a kiosk link with a valid token.');
}
function startSession(res) {
  const id = crypto.randomBytes(32).toString('base64url');
  sessions.set(crypto.createHash('sha256').update(id).digest('hex'), Date.now() + 12 * 3600000);
  res.setHeader('Set-Cookie', `pulse_admin=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${SECURE_COOKIE ? '; Secure' : ''}`);
}
function passwordProblem(pw) {
  pw = String(pw || '');
  if (pw.length < 12) return 'Use at least 12 characters.';
  if (/^(.)\1+$/.test(pw)) return 'Pick a password that is not one repeated character.';
  return '';
}

function sanitizeDashboards(d) {
  if (!d || !Array.isArray(d.dashboards)) throw httpError(400, 'dashboards must be a list');
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  // Any well-formed widget type is kept; the browser ignores types it doesn't know.
  const typeOk = t => typeof t === 'string' && /^[a-z0-9-]{2,40}$/.test(t);
  const VIEWS = ['bar', 'column', 'stacked', 'donut', 'pie', 'treemap', 'table', 'line', 'area', 'gauge', 'number', 'heatmap'];
  const out = { dashboards: [], kiosk: { pollSeconds: 300, playlist: [] } };
  for (const db of d.dashboards.filter(isObj).slice(0, 200)) {
    out.dashboards.push({
      id: String(db.id).slice(0, 40),
      name: String(db.name || 'Untitled').slice(0, 80),
      sinceHours: [2, 8, 24, 48, 168, 336].includes(Number(db.sinceHours)) ? Number(db.sinceHours) : 24,
      theme: ['dark', 'light'].includes(db.theme) ? db.theme : undefined,
      widgets: (Array.isArray(db.widgets) ? db.widgets : []).filter(isObj).slice(0, 40).filter(w => typeOk(w.type)).map(w => ({
        id: String(w.id).slice(0, 40),
        type: w.type,
        span: [2, 3, 4, 6].includes(Number(w.span)) ? Number(w.span) : 3,
        options: {
          appId: w.options && w.options.appId != null ? String(w.options.appId).slice(0, 20) : undefined,
          metric: w.options && ['pft', 'dns', 'availability'].includes(w.options.metric) ? w.options.metric : undefined,
          title: w.options && w.options.title ? String(w.options.title).slice(0, 80) : undefined,
          text: w.options && w.options.text ? String(w.options.text).slice(0, 2000) : undefined,
          minDevices: w.options && w.options.minDevices != null && w.options.minDevices !== '' ? Math.max(0, Math.min(100000, Number(w.options.minDevices) || 0)) : undefined,
          sort: w.options && ['devices', 'recent'].includes(w.options.sort) ? w.options.sort : undefined,
          days: w.options && [1, 7, 14, 30, 60, 90].includes(Number(w.options.days)) ? Number(w.options.days) : undefined,
          mode: w.options && ['worst', 'best', 'selected', 'all'].includes(w.options.mode) ? w.options.mode : undefined,
          count: w.options && [3, 5, 10, 15].includes(Number(w.options.count)) ? Number(w.options.count) : undefined,
          appIds: w.options && Array.isArray(w.options.appIds) ? w.options.appIds.slice(0, 50).map(x => String(x).slice(0, 20)) : undefined,
          compact: w.options && w.options.compact != null ? Boolean(w.options.compact) : undefined,
          level: w.options && ['auto', 'country', 'state'].includes(w.options.level) ? w.options.level : undefined,
          view: w.options && VIEWS.includes(w.options.view) ? w.options.view : undefined,
          unit: w.options && ['transactions', 'bytes'].includes(w.options.unit) ? w.options.unit : undefined,
          warn: w.options && w.options.warn != null && w.options.warn !== '' && Number.isFinite(Number(w.options.warn)) ? Number(w.options.warn) : undefined,
          crit: w.options && w.options.crit != null && w.options.crit !== '' && Number.isFinite(Number(w.options.crit)) ? Number(w.options.crit) : undefined
        }
      }))
    });
  }
  if (!out.dashboards.length) throw httpError(400, 'Keep at least one dashboard.');
  const k = isObj(d.kiosk) ? d.kiosk : {};
  out.kiosk.pollSeconds = Math.max(60, Math.min(3600, Number(k.pollSeconds) || 300));
  const ids = new Set(out.dashboards.map(x => x.id));
  out.kiosk.playlist = (Array.isArray(k.playlist) ? k.playlist : []).filter(p => isObj(p) && ids.has(String(p.dashboardId))).slice(0, 200)
    .map(p => ({ dashboardId: String(p.dashboardId), dwellSeconds: Math.max(10, Math.min(600, Number(p.dwellSeconds) || 30)) }));
  return out;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    requireKnownHost(req);
    if (!['GET', 'HEAD'].includes(req.method)) requireSameOrigin(req);

    // --- settings (admin) ---
    if (p === '/api/settings' && req.method === 'GET') { requireAdmin(req); return send(res, 200, publicSettings(loadSettings())); }
    if (p === '/api/settings' && req.method === 'PUT') {
      requireAdmin(req);
      const b = await readBody(req);
      if (!VAULT.isUnlocked()) throw httpError(423, 'Pulse is locked. Sign in again to unlock it.');
      if (b.cloud != null && String(b.cloud).trim() && !cleanCloud(b.cloud)) throw httpError(400, 'Cloud must be a short name such as "beta" (letters, digits and hyphens only), or blank for production.');
      if (b.vanityDomain != null && String(b.vanityDomain).trim() && !cleanVanity(b.vanityDomain)) throw httpError(400, 'Vanity domain must be only the name before .zslogin.net (letters, digits and hyphens).');
      const cur = { ...DEFAULT_SETTINGS, ...withoutSecrets(readJson(SETTINGS_FILE, {})) };
      const next = {
        ...cur,
        vanityDomain: b.vanityDomain != null ? cleanVanity(b.vanityDomain) : cur.vanityDomain,
        clientId: b.clientId != null ? String(b.clientId).trim() : cur.clientId,
        // A blank secret means "keep the one saved"; send clearSecret to remove it.
        cloud: b.cloud != null ? cleanCloud(b.cloud) : cur.cloud,
        audience: b.audience ? String(b.audience).trim() : cur.audience,
        pollSeconds: Math.max(60, Math.min(3600, Number(b.pollSeconds) || cur.pollSeconds)),
        demoMode: b.demoMode != null ? Boolean(b.demoMode) : cur.demoMode,
        setupDone: b.setupDone != null ? Boolean(b.setupDone) : Boolean(cur.setupDone),
        products: {
          zdx: b.products && b.products.zdx != null ? Boolean(b.products.zdx) : (cur.products ? cur.products.zdx !== false : true),
          zins: b.products && b.products.zins != null ? Boolean(b.products.zins) : Boolean(cur.products && cur.products.zins),
          zpa: b.products && b.products.zpa != null ? Boolean(b.products.zpa) : Boolean(cur.products && cur.products.zpa),
          zcc: b.products && b.products.zcc != null ? Boolean(b.products.zcc) : Boolean(cur.products && cur.products.zcc),
          zia: b.products && b.products.zia != null ? Boolean(b.products.zia) : Boolean(cur.products && cur.products.zia),
          zdxgql: b.products && b.products.zdxgql != null ? Boolean(b.products.zdxgql) : Boolean(cur.products && cur.products.zdxgql)
        },
        zpaCustomerId: b.zpaCustomerId != null ? String(b.zpaCustomerId).replace(/\D/g, '').slice(0, 25) : (cur.zpaCustomerId || ''),
        map: (() => {
          const m = { ...DEFAULT_SETTINGS.map, ...(cur.map || {}) }; const bm = b.map || {};
          if (['builtin', 'osm', 'carto', 'custom'].includes(bm.provider)) m.provider = bm.provider;
          if (m.provider === 'osm' && !m.osmChosen) m.provider = bm.provider === 'osm' ? 'osm' : 'builtin';
          if (bm.provider === 'osm') m.osmChosen = true;
          if (['voyager', 'light_all'].includes(bm.cartoStyle)) m.cartoStyle = bm.cartoStyle;
          delete m.cartoKey;
          if (bm.customUrl != null) m.customUrl = String(bm.customUrl).trim().slice(0, 500);
          // Say so now, instead of saving a URL the map would silently ignore.
          if (m.provider === 'custom' && !TILE_URL.test(m.customUrl || '')) throw httpError(400, 'The custom tile URL must start with https:// and contain {z}, {x} and {y}.');
          if (bm.customAttribution != null) m.customAttribution = String(bm.customAttribution).replace(/[<>]/g, '').slice(0, 200);
          return m;
        })()
      };
      // Secrets go to the encrypted vault; settings.json never holds them.
      if (b.clearSecret) VAULT.set('clientSecret', ''); else if (b.clientSecret) VAULT.set('clientSecret', String(b.clientSecret).trim());
      const bm = b.map || {};
      if (bm.clearCartoKey) VAULT.set('cartoKey', ''); else if (bm.cartoKey) VAULT.set('cartoKey', String(bm.cartoKey).trim().slice(0, 200));
      writeJson(SETTINGS_FILE, withoutSecrets(next));
      tokenCache.expires = 0; responseCache.clear();
      return send(res, 200, publicSettings(loadSettings()));
    }
    if (p === '/api/settings/test' && req.method === 'POST') {
      requireAdmin(req);
      const s = { ...loadSettings(), demoMode: false };
      tokenCache.expires = 0; responseCache.clear();
      const results = [];
      try { await getAccessToken(s); results.push({ product: 'OneAPI sign-in', ok: true, message: 'Token issued by ZIdentity.' }); }
      catch (e) { return send(res, 200, { ok: false, results: [{ product: 'OneAPI sign-in', ok: false, message: e.message }] }); }
      if (s.products.zdx) {
        try {
          const r = await zdxGet(s, '/apps', new URLSearchParams({ since: '2' }));
          let count = null; try { const j = JSON.parse(r.body); count = Array.isArray(j) ? j.length : null; } catch {}
          results.push(r.status >= 400
            ? { product: 'ZDX', ok: false, message: `ZDX answered ${r.status}. Check that the API client has a view-only ZDX role. ${r.body.slice(0, 200)}` }
            : { product: 'ZDX', ok: true, message: `ZDX returned ${count == null ? 'data' : count + ' apps'} for the last 2 hours.` });
        } catch (e) { results.push({ product: 'ZDX', ok: false, message: e.message }); }
      }
      if (s.products.zins) {
        try {
          const r = await zinsQuery(s, 'webByLocation', 7);
          const j = JSON.parse(r.body);
          results.push(r.status >= 400
            ? { product: 'Z-Insights', ok: false, message: `${j.error || 'Error ' + r.status} Check that the API client has a read-only ZIA role.` }
            : { product: 'Z-Insights', ok: true, message: `Z-Insights answered the web traffic query${j.warnings ? ' with warnings: ' + j.warnings.join('; ').slice(0, 200) : '.'}` });
        } catch (e) { results.push({ product: 'Z-Insights', ok: false, message: e.message }); }
      }
      if (s.products.zpa) {
        try {
          const r = await zpaList(s, 'connectors');
          const j = JSON.parse(r.body);
          results.push(r.status >= 400 ? { product: 'ZPA', ok: false, message: j.error || `ZPA answered ${r.status}.` }
            : { product: 'ZPA', ok: true, message: `ZPA returned ${(j.list || []).length} App Connectors.` });
        } catch (e) { results.push({ product: 'ZPA', ok: false, message: e.message }); }
      }
      if (s.products.zdxgql) {
        try {
          const r = await zdxGqlQuery(s, 'serviceState', 1);
          const j = JSON.parse(r.body);
          const c = j.data && j.data.ZDX && j.data.ZDX.devices;
          results.push(r.status >= 400 ? { product: 'ZDX GraphQL (Advanced Plus)', ok: false, message: j.error || `answered ${r.status}` } : { product: 'ZDX GraphQL (Advanced Plus)', ok: true, message: `ZDX GraphQL answered with ${c && c.total_count != null ? Number(c.total_count).toLocaleString() + ' devices' : 'data'}.` });
        } catch (e) { results.push({ product: 'ZDX GraphQL (Advanced Plus)', ok: false, message: e.message }); }
      }
      for (const [prod, key, label, noun] of [['zcc', 'devices', 'Client Connector', 'enrolled devices'], ['zia', 'status', 'ZIA', null]]) {
        if (!s.products[prod]) continue;
        try {
          const r = await PRODUCTS.fetchResource(s, prod, key);
          const j = JSON.parse(r.body);
          results.push(r.status >= 400 ? { product: label, ok: false, message: j.error || `${label} answered ${r.status}.` }
            : { product: label, ok: true, message: noun ? `${label} returned ${(j.list || []).length.toLocaleString()} ${noun}${j.capped ? ' (first 20,000)' : ''}.` : `ZIA answered; configuration status is ${(j.item && j.item.status) || 'unknown'}.` });
        } catch (e) { results.push({ product: label, ok: false, message: e.message }); }
      }
      return send(res, 200, { ok: results.every(r => r.ok), results });
    }

    // --- dashboards ---
    if (p === '/api/dashboards' && req.method === 'GET') { requireViewer(req); return send(res, 200, readJson(DASHBOARDS_FILE, DEFAULT_DASHBOARDS)); }
    if (p === '/api/dashboards' && req.method === 'PUT') {
      requireAdmin(req);
      const body = await readBody(req);
      const clean = sanitizeDashboards(body);
      // Each save carries the revision it was based on, so a second admin (or a second tab) can't
      // silently overwrite changes it never saw.
      const rev = Number(readJson(DASHBOARDS_FILE, DEFAULT_DASHBOARDS).rev) || 0;
      if (body.rev != null && Number(body.rev) !== rev) throw httpError(409, 'These dashboards were changed in another window. Reload the page to get the latest version, then make your change again.');
      clean.rev = rev + 1;
      writeJson(DASHBOARDS_FILE, clean);
      return send(res, 200, clean);
    }

    // --- kiosk tokens (admin) ---
    if (p === '/api/kiosk-tokens' && req.method === 'GET') {
      requireAdmin(req);
      return send(res, 200, loadTokens().filter(t => !t.revoked).map(({ hash, ...t }) => t));
    }
    if (p === '/api/kiosk-tokens' && req.method === 'POST') {
      requireAdmin(req);
      const b = await readBody(req);
      const token = crypto.randomBytes(24).toString('base64url');
      const rec = { id: crypto.randomBytes(6).toString('hex'), name: String(b.name || 'Kiosk screen').slice(0, 60), hash: hashToken(token), created: new Date().toISOString(), hint: token.slice(-4) };
      const list = loadTokens(); list.push(rec); writeJson(TOKENS_FILE, list);
      return send(res, 200, { id: rec.id, name: rec.name, token }); // shown once
    }
    if (p.startsWith('/api/kiosk-tokens/') && req.method === 'DELETE') {
      requireAdmin(req);
      const id = p.split('/').pop();
      const list = loadTokens().map(t => t.id === id ? { ...t, revoked: true } : t);
      writeJson(TOKENS_FILE, list);
      return send(res, 200, { ok: true });
    }

    // --- status for the UI ---
    if (p === '/api/setup-password' && req.method === 'POST') {
      // First launch only, and only from the machine running Pulse, so nobody on the network can claim it.
      if (VAULT.hasPassword()) throw httpError(409, 'An admin password already exists.');
      if (!isLocal(req)) throw httpError(403, 'Create the admin password from the machine running Pulse, or set PULSE_ADMIN_PASSWORD.');
      const b = await readBody(req);
      const problem = passwordProblem(b.password); if (problem) throw httpError(400, problem);
      const r = VAULT.createPassword(String(b.password)); if (!r.ok) throw httpError(500, r.error);
      migrateSecrets(); startSession(res);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/login' && req.method === 'POST') {
      if (!VAULT.hasPassword()) throw httpError(409, 'No admin password yet. Create one first.');
      const ip = clientIp(req); const f = loginFails.get(ip);
      if (f && f.n >= 5 && f.until > Date.now()) throw httpError(429, 'Too many attempts. Try again in 15 minutes.');
      const b = await readBody(req);
      const r = VAULT.signIn(String(b.password || ''));
      if (!r.ok) {
        if (r.error === 'Wrong password.') { const n = (f && f.until > Date.now() ? f.n : 0) + 1; loginFails.set(ip, { n, until: Date.now() + 15 * 60000 }); throw httpError(401, r.error); }
        throw httpError(500, r.error);
      }
      loginFails.delete(ip); migrateSecrets(); responseCache.clear(); startSession(res);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/change-password' && req.method === 'POST') {
      requireAdmin(req);
      const b = await readBody(req);
      const problem = passwordProblem(b.next); if (problem) throw httpError(400, problem);
      try { VAULT.changePassword(String(b.current || ''), String(b.next)); } catch (e) { throw httpError(400, e.message); }
      sessions.clear(); startSession(res);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const id = cookie(req, 'pulse_admin'); if (id) sessions.delete(crypto.createHash('sha256').update(id).digest('hex'));
      res.setHeader('Set-Cookie', 'pulse_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/status' && req.method === 'GET') {
      // Before sign-in, only say whether sign-in is needed; nothing about the tenant.
      const lock = { locked: !VAULT.isUnlocked(), needsPassword: !VAULT.hasPassword(), canCreatePassword: !VAULT.hasPassword() && isLocal(req), passwordFromEnv: VAULT.passwordFromEnv(), product: PRODUCT, version: VERSION };
      if (!isAdmin(req) && !validKioskToken(req)) return send(res, 200, { admin: false, loginEnabled: true, ...lock });
      const s = loadSettings();
      return send(res, 200, { demoMode: s.demoMode, configured: Boolean(s.vanityDomain && s.clientId && (s.clientSecret || VAULT.exists())), pollSeconds: s.pollSeconds, products: s.products, mapTiles: mapTiles(s), admin: isAdmin(req), loginEnabled: true, setupDone: Boolean(s.setupDone), ...lock });
    }

    // --- read-only ZPA data (named list endpoints only) ---
    if (p.startsWith('/api/zpa/')) {
      if (req.method !== 'GET') throw httpError(405, 'Read-only: only GET is allowed.');
      requireViewer(req);
      const key = p.slice('/api/zpa/'.length);
      if (!/^[A-Za-z]+$/.test(key)) throw httpError(404, 'Unknown resource');
      const r = await zpaList(loadSettings(), key);
      res.setHeader('X-Data-As-Of', new Date(r.at).toISOString());
      return send(res, r.status, r.body);
    }

    // --- read-only Client Connector and ZIA configuration (named list endpoints only) ---
    if (p.startsWith('/api/zcc/') || p.startsWith('/api/zia/')) {
      if (req.method !== 'GET') throw httpError(405, 'Read-only: only GET is allowed.');
      requireViewer(req);
      const prod = p.slice(5, 8); const key = p.slice(9);
      if (!/^[A-Za-z]+$/.test(key)) throw httpError(404, 'Unknown resource');
      const r = await PRODUCTS.fetchResource(loadSettings(), prod, key);
      res.setHeader('X-Data-As-Of', new Date(r.at).toISOString());
      return send(res, r.status, r.body);
    }

    // --- read-only Z-Insights data (named queries only) ---
    if (p.startsWith('/api/zins/')) {
      if (req.method !== 'GET') throw httpError(405, 'Read-only: only GET is allowed.');
      requireViewer(req);
      const id = p.slice('/api/zins/'.length);
      if (!/^[A-Za-z]+$/.test(id)) throw httpError(404, 'Unknown query');
      const r = await zinsQuery(loadSettings(), id, url.searchParams.get('days'));
      res.setHeader('X-Data-As-Of', new Date(r.at).toISOString());
      return send(res, r.status, r.body);
    }

    // --- read-only ZDX GraphQL (Advanced Plus), named queries only ---
    if (p.startsWith('/api/zdxgql/')) {
      if (req.method !== 'GET') throw httpError(405, 'Read-only: only GET is allowed.');
      requireViewer(req);
      const id = p.slice('/api/zdxgql/'.length);
      if (!/^[A-Za-z]+$/.test(id)) throw httpError(404, 'Unknown query');
      const r = await zdxGqlQuery(loadSettings(), id, url.searchParams.get('hours'));
      res.setHeader('X-Data-As-Of', new Date(r.at).toISOString());
      return send(res, r.status, r.body);
    }

    // --- read-only ZDX data ---
    if (p.startsWith('/api/zdx/')) {
      if (req.method !== 'GET') throw httpError(405, 'Read-only: only GET is allowed.');
      requireViewer(req);
      const zpath = p.slice('/api/zdx'.length);
      try { decodeURIComponent(zpath); } catch { throw httpError(400, 'Bad path.'); }
      const r = await zdxGet(loadSettings(), zpath, url.searchParams);
      res.setHeader('X-Data-As-Of', new Date(r.at).toISOString());
      return send(res, r.status, r.body);
    }

    // --- static files ---
    if (!['GET', 'HEAD'].includes(req.method)) throw httpError(405, 'Method not allowed');
    let file = p === '/' ? '/index.html' : p === '/kiosk' ? '/kiosk.html' : p;
    if (EMBEDDED) {
      const key = file.replace(/^\/+/, '');
      if (!Object.prototype.hasOwnProperty.call(EMBEDDED, key)) throw httpError(404, 'Not found');
      return send(res, 200, Buffer.from(EMBEDDED[key], 'base64'), MIME[path.extname(key)] || 'application/octet-stream');
    }
    const full = path.normalize(path.join(PUBLIC_DIR, file));
    if (!full.startsWith(PUBLIC_DIR + path.sep)) throw httpError(404, 'Not found');
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) throw httpError(404, 'Not found');
    return send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream');
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);   // details stay in the server log, not in the answer
    return send(res, status, { error: status === 500 ? 'Server error. See the Pulse log for details.' : (e.message || 'Request failed') });
  }
});

if (process.argv.includes('--reset-secrets')) {
  VAULT.reset();
  console.log(`Removed the encrypted secrets and the admin password from ${CONFIG_DIR}. Start ${PRODUCT} again, create a password and re-enter the client secret.`);
  process.exit(0);
}
if (process.argv.includes('--version')) { console.log(`${PRODUCT} ${VERSION}`); process.exit(0); }
{
  const r = VAULT.init(ADMIN_PASSWORD);
  if (!r.ok) console.error(r.error);
  migrateSecrets();
}

// The standalone program has no window of its own, so open the default browser for the person
// who double-clicked it. Skipped for servers (network bind), and with PULSE_NO_BROWSER=1.
function openBrowser(url) {
  if (!COMPILED || !LOCAL_ONLY || /^(1|true|yes)$/i.test(env('NO_BROWSER'))) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { require('child_process').spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* no desktop: the address is printed below */ }
}
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other copy of ${PRODUCT}, or start with PORT=<another port>.` : e.message);
  process.exit(1);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); });

server.listen(PORT, HOST, () => {
  const s = loadSettings();
  console.log(`${PRODUCT} ${VERSION} running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(s.demoMode ? 'Demo mode is ON (sample data). Turn it off in Settings after adding API keys.' : `Live mode: token URL ${tokenUrl(s) || '(not set)'}`);
  console.log(`Settings and dashboards are kept in ${CONFIG_DIR}`);
  if (VAULT.isUnlocked()) console.log('Secrets are unlocked with PULSE_ADMIN_PASSWORD.');
  else if (VAULT.hasPassword()) console.log('Secrets are locked. Live data starts after an admin signs in.');
  else console.log('First launch: open Pulse on this machine and create the admin password.');
  openBrowser(`http://localhost:${PORT}`);
});

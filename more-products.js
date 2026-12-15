// Read-only Client Connector (ZCC) and ZIA configuration data through OneAPI.
//
// Same rules as the rest of Pulse: only the named GET endpoints below are ever called,
// passwords, one-time codes, pre-shared keys and certificate material are stripped before
// anything reaches the browser, and results are cached so wall screens don't add API calls.
//
// Field names follow Zscaler's published SDKs (zscaler-sdk-go / zscaler-sdk-python). They have
// not been checked against a live tenant yet; widgets read several spellings to be safe.

'use strict';

const ZCC_RESOURCES = {
  // Enrolled devices: user, OS, Client Connector version, registration state, last seen.
  devices: { path: '/getDevices', paged: 'zcc' },
  trustedNetworks: { path: '/webTrustedNetwork/listByCompany', paged: 'zcc' },
  forwardingProfiles: { path: '/webForwardingProfile/listByCompany', paged: 'zcc' }
};
// Never called: /getOtp, /getPasswords, /removeDevices, /forceRemoveDevices and every edit endpoint.

const ZIA_RESOURCES = {
  status: { path: '/status' },                         // configuration activation state
  locations: { path: '/locations', paged: 'zia' },
  greTunnels: { path: '/greTunnels', paged: 'zia' },
  staticIps: { path: '/staticIP', paged: 'zia' },
  sandboxQuota: { path: '/sandbox/report/quota' }
};

// Keys whose values must never leave the Pulse server.
const STRIP = /pass(word)?|otp|secret|psk|presharedkey|vpncredential|privatekey|certificate|token|hardwarefingerprint|udid/i;
function strip(o) {
  if (Array.isArray(o)) return o.map(strip);
  if (o && typeof o === 'object') { const out = {}; for (const [k, v] of Object.entries(o)) if (!STRIP.test(k)) out[k] = strip(v); return out; }
  return o;
}
function asList(j) {
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') {
    for (const k of ['list', 'devices', 'trustedNetworkContracts', 'forwardingProfiles', 'data', 'items']) if (Array.isArray(j[k])) return j[k];
    const arr = Object.values(j).find(Array.isArray);
    if (arr) return arr;
  }
  return null;
}

module.exports = function makeProducts({ upstream, apiHost, slot, release, cache, httpError }) {
  const zccBase = s => apiHost(s) + '/zcc/papi/public/v1';
  const ziaBase = s => apiHost(s) + '/zia/api/v1';
  const getJson = (s, url) => upstream(s, url);

  async function fetchResource(s, product, key) {
    const map = product === 'zcc' ? ZCC_RESOURCES : ZIA_RESOURCES;
    const r = map[key];
    if (!r) throw httpError(404, `Unknown ${product.toUpperCase()} resource: ${key}`);
    const label = product === 'zcc' ? 'Client Connector' : 'ZIA';
    // ZCC limits device calls per hour, so its data is cached for at least 15 minutes.
    const ttl = (product === 'zcc' ? Math.max(900, Number(s.pollSeconds) || 300) : Math.max(120, Math.min(Number(s.pollSeconds) || 300, 900))) * 1000;
    const cacheKey = `${product}:${key}` + (s.demoMode ? '|demo' : '');
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < ttl) return hit;

    if (s.demoMode) {
      const data = product === 'zcc' ? demoZcc(key) : demoZia(key);
      const entry = { at: Date.now(), status: 200, body: JSON.stringify(Array.isArray(data) ? { list: strip(data) } : { item: strip(data) }) };
      cache.set(cacheKey, entry); return entry;
    }
    if (!s.products[product]) throw httpError(403, `${label} is switched off in Settings.`);

    const base = (product === 'zcc' ? zccBase(s) : ziaBase(s)) + r.path;
    const pageSize = 1000;
    await slot();
    try {
      if (!r.paged) {
        const g = await getJson(s, base);
        if (!g.ok) return { at: Date.now(), status: g.status, body: JSON.stringify({ error: `${label} answered ${g.status}. Check that the API client has a read-only ${label} role. ${g.text.slice(0, 200)}` }) };
        const l = asList(g.json);
        const entry = { at: Date.now(), status: 200, body: JSON.stringify(l && key !== 'status' ? { list: strip(l) } : { item: strip(g.json) }) };
        cache.set(cacheKey, entry); return entry;
      }
      const all = []; let capped = false;
      for (let page = 1; page <= 20; page++) {
        const g = await getJson(s, `${base}?page=${page}&pageSize=${pageSize}`);
        if (!g.ok) {
          if (page === 1) return { at: Date.now(), status: g.status, body: JSON.stringify({ error: `${label} answered ${g.status}. Check that the API client has a read-only ${label} role${product === 'zcc' ? ' and that the Client Connector API is enabled for your tenant' : ''}. ${g.text.slice(0, 200)}` }) };
          break;
        }
        const items = asList(g.json) || [];
        all.push(...items);
        if (items.length < pageSize) break;
        if (page === 20) capped = true;
      }
      const entry = { at: Date.now(), status: 200, body: JSON.stringify({ list: strip(all), capped }) };
      cache.set(cacheKey, entry); return entry;
    } finally { release(); }
  }

  return { fetchResource, zccBase, ziaBase, ZCC_RESOURCES, ZIA_RESOURCES, strip };
};

// ---------- sample data for demo mode ----------
function seeded(i) { const x = Math.sin(i * 9301 + 49297) * 233280; return x - Math.floor(x); }
const SITES = ['Northside Campus', 'Lakeview Campus', "Riverbend Hospital", 'Remote clinics', 'Corporate HQ'];

function demoZcc(key) {
  const now = Date.now();
  if (key === 'devices') {
    const winVers = ['4.6.0.200', '4.6.0.200', '4.6.0.200', '4.5.2.48', '4.5.2.48', '4.4.0.389', '4.3.0.226'];
    const macVers = ['4.6.0.110', '4.6.0.110', '4.5.1.12', '4.4.1.30'];
    const out = [];
    for (let i = 0; i < 640; i++) {
      const r = seeded(i), r2 = seeded(i + 1000), r3 = seeded(i + 2000);
      const type = r < 0.72 ? 3 : r < 0.86 ? 4 : r < 0.93 ? 1 : r < 0.98 ? 2 : 5;
      const osVersion = type === 3 ? (r2 < 0.7 ? 'Microsoft Windows 11 Enterprise;64 bit' : 'Microsoft Windows 10 Enterprise;64 bit') : type === 4 ? (r2 < 0.6 ? 'Version 15.1' : 'Version 14.7') : type === 1 ? 'iOS 18.1' : type === 2 ? 'Android 15' : 'Ubuntu 22.04';
      const agentVersion = type === 3 ? winVers[Math.floor(r2 * winVers.length)] : type === 4 ? macVers[Math.floor(r2 * macVers.length)] : type === 1 ? '4.0.4' : type === 2 ? '3.9.0.18' : '3.7.1.2';
      const stale = r3 > 0.9; const removed = r3 > 0.975;
      const lastSeenMs = now - (stale ? (8 + Math.floor(r2 * 60)) * 86400000 : Math.floor(r2 * 36) * 3600000);
      const reg = removed ? (r3 > 0.99 ? 'Removed' : 'Removal Pending') : r3 > 0.965 ? 'Unregistered' : 'Registered';
      out.push({
        user: `user${String(i).padStart(3, '0')}@example-health.org`, type, osVersion, agentVersion,
        machineHostname: (type === 3 ? 'WIN-' : type === 4 ? 'MAC-' : 'MOB-') + (10000 + i), manufacturer: type === 3 ? (r2 < 0.5 ? 'Dell Inc.' : 'LENOVO') : type === 4 ? 'Apple Inc.' : type === 1 ? 'Apple' : 'Samsung',
        registrationState: reg, state: reg === 'Registered' ? 1 : 3,
        last_seen_time: new Date(lastSeenMs).toISOString(), registration_time: new Date(now - (30 + Math.floor(r * 400)) * 86400000).toISOString(),
        tunnelVersion: r2 < 0.82 ? 'Z-Tunnel 2.0' : 'Z-Tunnel 1.0', policyName: type === 3 ? (r < 0.3 ? 'Clinical workstations' : 'Windows default') : type === 4 ? 'macOS default' : 'Mobile default',
        zappArch: type === 3 || type === 4 ? 'x64' : 'arm64', companyName: 'Example Health', password: 'never-sent', otp: 'never-sent'
      });
    }
    return out;
  }
  if (key === 'trustedNetworks') return SITES.map((n, i) => ({ id: i + 1, networkName: `${n} wired`, active: i !== 3, conditionType: i % 2 ? 'OR' : 'AND', dnsServers: '10.0.0.1', dnsSearchDomains: 'example-health.org' }));
  if (key === 'forwardingProfiles') return [{ id: 1, name: 'Clinical floors', active: 1 }, { id: 2, name: 'Default', active: 1 }, { id: 3, name: 'Remote workers', active: 1 }, { id: 4, name: 'Legacy VPN test', active: 0 }];
  return [];
}

function demoZia(key) {
  if (key === 'status') return { status: 'PENDING' };
  if (key === 'locations') {
    const rows = [['Northside Campus', 'UNITED_STATES'], ['Lakeview Campus', 'UNITED_STATES'], ["Riverbend Hospital", 'UNITED_STATES'], ['Corporate HQ', 'UNITED_STATES'], ['Pittsburgh Campus', 'UNITED_STATES'],
      ['Cleveland Annex', 'UNITED_STATES'], ['Toronto Research', 'CANADA'], ['Bangalore Revenue Cycle', 'INDIA'], ['Manila Coding Center', 'PHILIPPINES'], ['London Office', 'UNITED_KINGDOM']];
    const out = rows.map(([name, country], i) => ({ id: 1000 + i, name, country, sslScanEnabled: i !== 6, authRequired: i % 4 !== 3, ofwEnabled: i !== 9, xffForwardEnabled: i < 4, ipAddresses: [`203.0.113.${10 + i}`], profile: i < 6 ? 'CORPORATE' : 'SERVER', vpnCredentials: [{ preSharedKey: 'never-sent' }] }));
    out.push({ id: 2000, name: 'Northside Campus › Guest Wi-Fi', parentId: 1000, country: 'UNITED_STATES', sslScanEnabled: false, authRequired: false, ofwEnabled: true, profile: 'GUESTWIFI' });
    out.push({ id: 2001, name: "Riverbend Hospital › IoT VLAN", parentId: 1002, country: 'UNITED_STATES', sslScanEnabled: false, authRequired: false, ofwEnabled: true, profile: 'IOT' });
    return out;
  }
  if (key === 'greTunnels') {
    const pairs = [['Chicago', 'Washington'], ['Washington', 'New York'], ['Chicago', 'Dallas'], ['New York', 'Washington'], ['Chicago', 'Washington'], ['Toronto', 'Chicago'], ['Mumbai', 'Chennai'], ['Singapore', 'Tokyo']];
    return pairs.map(([p, sDc], i) => ({ id: 300 + i, sourceIp: `203.0.113.${10 + i}`, comment: ['Northside Campus', 'Lakeview Campus', "Riverbend Hospital", 'Corporate HQ', 'Pittsburgh Campus', 'Toronto Research', 'Bangalore Revenue Cycle', 'Manila Coding Center'][i], withinCountry: i < 6,
      primaryDestVip: { datacenter: p.toUpperCase().replace(/ /g, '') + (i % 2 ? '2' : '1'), virtualIp: `165.225.${i}.1`, city: p }, secondaryDestVip: { datacenter: sDc.toUpperCase().replace(/ /g, '') + '1', virtualIp: `165.225.${i}.2`, city: sDc }, ipUnnumbered: i % 3 === 0 }));
  }
  if (key === 'staticIps') return Array.from({ length: 12 }, (_, i) => ({ id: 400 + i, ipAddress: `203.0.113.${10 + i}`, geoOverride: i % 5 === 0, city: i < 8 ? 'Columbus' : 'Toronto' }));
  if (key === 'sandboxQuota') return [{ allowed: 1000, used: 742, unused: 258, startTime: Math.floor(Date.now() / 1000) - 18 * 3600 }];
  return [];
}

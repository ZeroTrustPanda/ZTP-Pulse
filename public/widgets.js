// Shared widget library for the admin app and the kiosk player.
'use strict';

const Hub = (() => {
  let kioskToken = null;
  let dataCache = new Map();
  let lastAsOf = null;
  let failures = 0;

  function setKioskToken(t) { kioskToken = t; }
  function clearCache() { dataCache = new Map(); }
  function status() { return { lastAsOf, failures }; }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function api(path, opts = {}) {
    const headers = { Accept: 'application/json', ...(opts.headers || {}) };
    if (kioskToken) headers['X-Kiosk-Token'] = kioskToken;
    const res = await fetch(path, { ...opts, headers });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) { const e = new Error((json && json.error) || `Request failed (${res.status})`); e.status = res.status; throw e; }
    return { json, asOf: res.headers.get('X-Data-As-Of') };
  }

  // Memoize any async work for the current refresh cycle.
  function memo(key, fn) {
    if (!dataCache.has(key)) {
      const p = fn().catch(e => { dataCache.delete(key); throw e; });
      dataCache.set(key, p);
    }
    return dataCache.get(key);
  }
  function track(p) {
    return p.then(r => { failures = 0; if (r.asOf) lastAsOf = r.asOf; return r.json; }, e => { failures++; throw e; });
  }

  // GET a ZDX path through the Pulse server's read-only proxy.
  function zdx(path, params = {}) {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();
    const key = path + (qs ? '?' + qs : '');
    return memo('zdx:' + key, () => track(api('/api/zdx' + key)));
  }
  // Run a named, read-only Z-Insights query.
  function zins(id, days = 7) {
    return memo(`zins:${id}:${days}`, () => track(api(`/api/zins/${id}?days=${days}`)));
  }

  // List a ZPA resource through the Pulse server's read-only proxy.
  function zpa(key) {
    return memo(`zpa:${key}`, () => track(api(`/api/zpa/${key}`))).then(j => list(j, 'list'));
  }

  // ---------- helpers ----------
  const list = (j, ...keys) => Array.isArray(j) ? j : (keys.map(k => j && j[k]).find(Array.isArray) || []);
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  const round = v => (v == null ? null : Math.round(v));
  const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${Number(n) === 1 ? '' : 's'}`;
  const compact = n => n == null ? '–' : new Intl.NumberFormat([], { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  function bytes(n) { if (n == null) return '–'; const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; let v = Number(n); while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; } return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`; }
  function regionName(r) {
    if (!r) return null;
    if (typeof r === 'string') return r;
    return [r.city, r.state, r.country].filter(Boolean).join(', ') || r.name || null;
  }
  const METRIC_LABEL = { pft: 'Page fetch time', dns: 'DNS time', availability: 'Availability' };

  // ---------- normalizers ----------
  async function apps(since, extra = {}) {
    const j = await zdx('/apps', { since, ...extra });
    return list(j, 'apps', 'data').map(a => ({
      id: a.id, name: a.name, score: num(a.score ?? a.zdx_score), users: num(a.total_users ?? a.users),
      region: regionName(a.most_impacted_region)
    })).filter(a => a.id != null);
  }
  async function resolveApp(appId, since) {
    const all = await apps(since);
    if (!all.length) return null;
    if (!appId || appId === 'worst') return [...all].filter(a => a.score != null).sort((a, b) => a.score - b.score)[0] || all[0];
    return all.find(a => String(a.id) === String(appId)) || null;
  }
  async function appDetail(id, since) {
    const j = await zdx(`/apps/${id}`, { since });
    const st = (j && j.stats) || {};
    return {
      region: regionName(j && j.most_impacted_region),
      poor: num(st.num_poor), okay: num(st.num_okay), good: num(st.num_good),
      users: num(st.active_users ?? st.num_users), devices: num(st.active_devices)
    };
  }
  function points(j) {
    const d = (j && j.datapoints) || (Array.isArray(j) && j[0] && j[0].datapoints) || [];
    return d.map(p => ({ t: num(p.timestamp), v: num(p.value) })).filter(p => p.t != null && p.v != null && p.v >= 0);
  }
  async function metricSeries(appId, metric, since) {
    const j = await zdx(`/apps/${appId}/metrics`, { since, metric_name: metric });
    const s = Array.isArray(j) ? (j.find(x => x.metric === metric) || j[0]) : j;
    const pts = points(s);
    const vals = pts.map(p => p.v);
    return {
      unit: (s && s.unit) || (metric === 'availability' ? '%' : 'ms'), pts,
      latest: vals.length ? vals[vals.length - 1] : null,
      avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
    };
  }
  // Every app's score at each Zscaler location (or department): one /apps call per location.
  function scoresBy(kind, since) {
    return memo(`scoresBy:${kind}:${since}`, async () => {
      const path = kind === 'location' ? '/administration/locations' : '/administration/departments';
      const groups = list(await zdx(path), kind === 'location' ? 'locations' : 'departments').slice(0, 20);
      const param = kind === 'location' ? 'location_id' : 'department_id';
      const out = await Promise.all(groups.map(async g => ({ group: g, apps: await apps(since, { [param]: g.id }).catch(() => []) })));
      return { groups, rows: out, capped: groups.length >= 20 };
    });
  }
  async function worstLocationFor(appId, since) {
    const { rows } = await scoresBy('location', since);
    let worst = null;
    for (const r of rows) {
      const a = r.apps.find(x => String(x.id) === String(appId));
      if (a && a.score != null && (!worst || a.score < worst.score)) worst = { name: r.group.name, score: a.score };
    }
    return worst;
  }
  // ZDX lists an app's users without their devices; a user's devices come from /users/{id}.
  // Only the first `cap` users are looked up, to keep the number of calls small.
  async function withDevices(users, since, cap = 6) {
    const head = await Promise.all(users.slice(0, cap).map(async u => {
      if (list(u.devices).length) return u;
      // Ranges up to a day share one lookup, so switching time range doesn't repeat these calls.
      const j = await zdx(`/users/${u.id}`, { since: Math.max(24, Number(since) || 24) }).catch(() => null);
      return { ...u, devices: list(j, 'devices') };
    }));
    return [...head, ...users.slice(cap)];
  }
  // Poor-scoring users of an app, worst first, with devices for the first few.
  function poorUsers(appId, since) {
    return memo(`poor:${appId}:${since}`, async () => {
      const j = await zdx(`/apps/${appId}/users`, { since, score_bucket: 'poor' });
      const users = list(j, 'users').sort((a, b) => (num(a.score) ?? 99) - (num(b.score) ?? 99));
      return (await withDevices(users, since)).map(u => ({
        id: u.id, name: u.name || u.email || `User ${u.id}`, email: u.email, score: num(u.score),
        devices: list(u.devices).map(d => ({ id: d.id, name: d.name || `Device ${d.id}` }))
      }));
    });
  }
  // Walk any response and collect every series that has datapoints.
  function collectSeries(node, pathNames = [], out = []) {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach(n => collectSeries(n, pathNames, out)); return out; }
    const label = [node.category, node.name, node.metric, node.instance].filter(Boolean).join(' ');
    const here = label ? [...pathNames, label] : pathNames;
    if (Array.isArray(node.datapoints)) {
      const pts = node.datapoints.map(p => num(p.value)).filter(v => v != null && v > -1000);
      out.push({ key: here.join(' ').toLowerCase(), unit: node.unit || '', latest: pts.length ? pts[pts.length - 1] : null });
    }
    Object.values(node).forEach(v => { if (v && typeof v === 'object') collectSeries(v, here, out); });
    return out;
  }
  async function deviceHealth(deviceId, since) {
    const series = collectSeries(await zdx(`/devices/${deviceId}/health-metrics`, { since: Math.min(since, 24) }));
    const pick = rx => { const s = series.find(x => rx.test(x.key) && x.latest != null); return s ? s.latest : null; };
    return { cpu: pick(/cpu/), mem: pick(/mem/), wifi: pick(/wifi|wi-fi|signal|rssi/) };
  }
  async function deviceEvents(deviceId, since) {
    const j = await zdx(`/devices/${deviceId}/events`, { since: Math.min(since, 24) });
    const out = [];
    for (const g of list(j, 'events')) {
      const t = num(g.timestamp);
      const inner = Array.isArray(g.events) ? g.events : [g];
      for (const e of inner) out.push({ t: num(e.timestamp) ?? t, category: e.category || e.type || '', text: e.display_name || e.name || e.description || 'Event' });
    }
    return out;
  }
  async function poorDevices(appId, since, cap) {
    const seen = new Set(); const out = [];
    for (const u of await poorUsers(appId, since)) for (const d of u.devices) {
      if (!seen.has(d.id) && out.length < cap) { seen.add(d.id); out.push({ ...d, user: u.name }); }
    }
    return out;
  }
  async function ongoingAlerts(since) {
    return list(await zdx('/alerts/ongoing', { since: Math.min(since, 336) }), 'alerts').map(a => ({
      id: a.id, name: a.rule_name || a.name || 'Alert', severity: String(a.severity || '').toLowerCase(),
      type: a.alert_type || a.type || '', devices: num(a.num_devices ?? a.impacted_devices), started: num(a.started_on),
      appId: a.application && a.application.id, appName: a.application && a.application.name
    }));
  }
  function zinsEntries(resp, ...path) {
    let node = resp && resp.data;
    for (const p of path) node = node && node[p];
    return list(node, 'entries', 'list', 'items');
  }

  // Geography: /active_geo gives a country > state > city tree (names only); /apps?geo_id= gives scores per geo.
  function geoScores(appId, since, level) {
    return memo(`geo:${appId}:${since}:${level}`, async () => {
      const tree = list(await zdx('/active_geo', { since }), 'geos', 'data');
      const countries = tree.filter(g => !g.geo_type || /country/i.test(g.geo_type));
      const us = countries.find(c => /^(US|USA)$/i.test(String(c.id)) || /united states/i.test(c.name || ''));
      const useStates = level === 'state' || (level === 'auto' && us && (countries.length === 1 || list(us.children).length >= 3));
      const geos = (useStates ? list(us && us.children) : countries).slice(0, 25);
      const rows = (await Promise.all(geos.map(async g => {
        const a = (await apps(since, { geo_id: g.id }).catch(() => [])).find(x => String(x.id) === String(appId));
        return a && a.score != null ? { id: g.id, name: g.name, score: a.score } : null;
      }))).filter(Boolean);
      return { level: useStates ? 'state' : 'country', rows, capped: (useStates ? list(us.children) : countries).length > 25 };
    });
  }
  // Map libraries ship with Pulse (public/vendor), so maps work on networks that block CDNs.
  // Each file is requested once; every caller waits on the same promise until it has really loaded.
  const loading = new Map();
  function loadScript(src) {
    if (!loading.has(src)) {
      loading.set(src, new Promise((ok, fail) => {
        const el = document.createElement('script'); el.src = src; el.onload = () => ok();
        el.onerror = () => { loading.delete(src); el.remove(); fail(new Error(`Could not load ${src}`)); };
        document.head.appendChild(el);
      }));
    }
    return loading.get(src);
  }
  const atlasCache = {};
  async function atlas(kind) {
    await loadScript('/vendor/d3.min.js');
    await loadScript('/vendor/topojson-client.min.js');
    if (!atlasCache[kind]) {
      atlasCache[kind] = fetch(kind === 'state' ? '/vendor/states-10m.json' : '/vendor/countries-110m.json')
        .then(r => { if (!r.ok) throw new Error('Map outlines not found'); return r.json(); })
        .then(t => window.topojson.feature(t, kind === 'state' ? t.objects.states : t.objects.countries))
        .catch(e => { delete atlasCache[kind]; throw e; });
    }
    return atlasCache[kind];
  }
  const NAME_FIX = { 'united states': 'united states of america', 'czech republic': 'czechia', 'south korea': 'south korea', 'russia': 'russia' };
  async function choropleth(geo) {
    const fc = await atlas(geo.level);
    const W = 640, H = geo.level === 'state' ? 380 : 330;
    const proj = geo.level === 'state' ? window.d3.geoAlbersUsa() : window.d3.geoNaturalEarth1();
    proj.fitSize([W, H], fc);
    const path = window.d3.geoPath(proj);
    const score = {};
    geo.rows.forEach(r => { const k = String(r.name).toLowerCase(); score[NAME_FIX[k] || k] = r.score; });
    const shapes = fc.features.map(f => {
      const nm = String((f.properties && f.properties.name) || '').toLowerCase();
      const s = score[nm]; const d = path(f); if (!d) return '';
      return `<path d="${d}" class="geo ${s == null ? 'none' : bucket(s).cls}"><title>${esc(f.properties.name)}${s == null ? '' : ': ' + round(s)}</title></path>`;
    }).join('');
    return `<svg class="chart geo-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of ZDX score by ${geo.level}">${shapes}</svg>
      <p class="legend"><span class="chip good">66–100</span> <span class="chip okay">34–65</span> <span class="chip poor">0–33</span> <span class="chip none">no users</span></p>`;
  }
  // Cloud path legs for a sample of the app's devices (latest probe run each).
  function pathSample(appId, since) {
    return memo(`paths:${appId}:${since}`, async () => {
      const users = await withDevices(list(await zdx(`/apps/${appId}/users`, { since }), 'users'), since);
      const devices = []; const seen = new Set();
      for (const u of users) for (const d of list(u.devices)) if (!seen.has(d.id) && devices.length < 8) { seen.add(d.id); devices.push(d); }
      const paths = (await Promise.all(devices.map(async d => {
        try {
          const probes = list(await zdx(`/devices/${d.id}/apps/${appId}/cloudpath-probes`, { since: Math.min(since, 24) }), 'probes');
          if (!probes.length) return null;
          const runs = list(await zdx(`/devices/${d.id}/apps/${appId}/cloudpath-probes/${probes[0].id}/cloudpath`, { since: Math.min(since, 24) }), 'cloudpaths');
          const last = runs.sort((a, b) => (num(b.timestamp) || 0) - (num(a.timestamp) || 0))[0];
          const legs = list(last && last.cloudpath);
          if (!legs.length) return null;
          const isZ = x => /zscaler|zen|service edge|zia/i.test(String(x || ''));
          const zi = legs.findIndex(l => isZ(l.dst));
          const lat = l => num(l.latency) || 0, loss = l => num(l.loss) || 0;
          const before = zi >= 0 ? legs.slice(0, zi + 1) : legs.slice(0, Math.max(1, legs.length - 1));
          const after = zi >= 0 ? legs.slice(zi + 1) : legs.slice(-1);
          return {
            device: d.name, dc: zi >= 0 ? legs[zi].dst : null,
            lastMile: lat(legs[0]), lastMileLoss: loss(legs[0]),
            egressToDc: before.slice(1).reduce((t, l) => t + lat(l), 0), egressLoss: before.slice(1).reduce((t, l) => Math.max(t, loss(l)), 0),
            dcToApp: after.reduce((t, l) => t + lat(l), 0), appLoss: after.reduce((t, l) => Math.max(t, loss(l)), 0),
            toDc: before.reduce((t, l) => t + lat(l), 0)
          };
        } catch { return null; }
      }))).filter(Boolean);
      return { paths };
    });
  }

  // Normalize an App Connector or Private Service Edge record.
  function zpaNode(c) {
    const st = String(c.controlChannelStatus || c.runtimeStatus || '').toUpperCase();
    const enabled = c.enabled !== false && c.enabled !== 'false';
    const disc = num(c.lastBrokerDisconnectTime);
    return {
      name: c.name || c.id, group: c.appConnectorGroupName || c.serviceEdgeGroupName || c.groupName || 'Ungrouped', location: c.location || c.locationName || null,
      enabled, up: enabled && /AUTHENTICATED|CONNECTED/.test(st) && !/DISCONNECTED/.test(st),
      version: c.currentVersion || null, expected: c.expectedVersion || null, upgrade: String(c.upgradeStatus || '').toUpperCase() || null,
      downSince: disc && disc > 0 ? disc : null, lat: num(c.latitude), lon: num(c.longitude)
    };
  }
  const US_STATES = { Alabama: [32.8, -86.8], Alaska: [64.2, -149.5], Arizona: [34.2, -111.7], Arkansas: [34.9, -92.4], California: [37.2, -119.5], Colorado: [39.0, -105.5], Connecticut: [41.6, -72.7], Delaware: [39.0, -75.5], 'District of Columbia': [38.9, -77.0], Florida: [28.6, -82.4], Georgia: [32.7, -83.4], Hawaii: [20.8, -156.3], Idaho: [44.4, -114.6], Illinois: [40.0, -89.2], Indiana: [39.9, -86.3], Iowa: [42.1, -93.5], Kansas: [38.5, -98.4], Kentucky: [37.5, -85.3], Louisiana: [31.1, -92.0], Maine: [45.4, -69.2], Maryland: [39.0, -76.8], Massachusetts: [42.3, -71.8], Michigan: [44.3, -85.4], Minnesota: [46.3, -94.3], Mississippi: [32.7, -89.7], Missouri: [38.4, -92.5], Montana: [47.0, -109.6], Nebraska: [41.5, -99.8], Nevada: [39.3, -116.6], 'New Hampshire': [43.7, -71.6], 'New Jersey': [40.2, -74.7], 'New Mexico': [34.4, -106.1], 'New York': [42.9, -75.5], 'North Carolina': [35.6, -79.4], 'North Dakota': [47.5, -100.5], Ohio: [40.3, -82.8], Oklahoma: [35.6, -97.5], Oregon: [43.9, -120.6], Pennsylvania: [40.9, -77.8], 'Rhode Island': [41.7, -71.5], 'South Carolina': [33.9, -80.9], 'South Dakota': [44.4, -100.2], Tennessee: [35.9, -86.4], Texas: [31.5, -99.3], Utah: [39.3, -111.7], Vermont: [44.1, -72.7], Virginia: [37.5, -78.9], Washington: [47.4, -120.5], 'West Virginia': [38.6, -80.6], Wisconsin: [44.6, -89.9], Wyoming: [43.0, -107.6] };
  const COUNTRIES = { 'United States': [39.8, -98.6], Canada: [56.1, -106.3], Mexico: [23.6, -102.6], Brazil: [-14.2, -51.9], Argentina: [-38.4, -63.6], Chile: [-35.7, -71.5], Colombia: [4.6, -74.3], 'United Kingdom': [54.0, -2.5], Ireland: [53.4, -8.2], France: [46.6, 2.2], Germany: [51.2, 10.4], Spain: [40.5, -3.7], Portugal: [39.4, -8.2], Italy: [42.8, 12.6], Netherlands: [52.1, 5.3], Belgium: [50.5, 4.5], Switzerland: [46.8, 8.2], Austria: [47.5, 14.6], Poland: [51.9, 19.1], Sweden: [60.1, 18.6], Norway: [60.5, 8.5], Denmark: [56.3, 9.5], Finland: [61.9, 25.7], 'Czech Republic': [49.8, 15.5], Romania: [45.9, 24.9], Turkey: [39.0, 35.2], Israel: [31.0, 34.9], 'United Arab Emirates': [23.4, 53.8], 'Saudi Arabia': [23.9, 45.1], 'South Africa': [-30.6, 22.9], Nigeria: [9.1, 8.7], Egypt: [26.8, 30.8], Kenya: [-0.0, 37.9], India: [21.0, 78.0], Pakistan: [30.4, 69.3], Singapore: [1.35, 103.8], Malaysia: [4.2, 101.9], Indonesia: [-0.8, 113.9], Philippines: [12.9, 121.8], Thailand: [15.9, 100.9], Vietnam: [14.1, 108.3], China: [35.9, 104.2], 'Hong Kong': [22.3, 114.2], Taiwan: [23.7, 121.0], Japan: [36.2, 138.3], 'South Korea': [35.9, 127.8], Australia: [-25.3, 133.8], 'New Zealand': [-40.9, 174.9] };
  const DC_CITIES = { Atlanta: [33.75, -84.39], Boston: [42.36, -71.06], Chicago: [41.88, -87.63], Dallas: [32.78, -96.8], Denver: [39.74, -104.99], Houston: [29.76, -95.37], 'Los Angeles': [34.05, -118.24], Miami: [25.76, -80.19], 'New York': [40.71, -74.01], Phoenix: [33.45, -112.07], 'San Francisco': [37.77, -122.42], 'San Jose': [37.34, -121.89], Seattle: [47.61, -122.33], Washington: [38.9, -77.04], Ashburn: [39.04, -77.49], Toronto: [43.65, -79.38], Montreal: [45.5, -73.57], Vancouver: [49.28, -123.12], 'Mexico City': [19.43, -99.13], 'Sao Paulo': [-23.55, -46.63], Bogota: [4.71, -74.07], Santiago: [-33.45, -70.67], 'Buenos Aires': [-34.6, -58.38], London: [51.51, -0.13], Manchester: [53.48, -2.24], Dublin: [53.35, -6.26], Amsterdam: [52.37, 4.9], Brussels: [50.85, 4.35], Paris: [48.86, 2.35], Frankfurt: [50.11, 8.68], Munich: [48.14, 11.58], Zurich: [47.38, 8.54], Milan: [45.46, 9.19], Madrid: [40.42, -3.7], Stockholm: [59.33, 18.07], Copenhagen: [55.68, 12.57], Oslo: [59.91, 10.75], Helsinki: [60.17, 24.94], Vienna: [48.21, 16.37], Warsaw: [52.23, 21.01], Prague: [50.08, 14.44], 'Tel Aviv': [32.09, 34.78], Dubai: [25.2, 55.27], Johannesburg: [-26.2, 28.05], 'Cape Town': [-33.92, 18.42], Lagos: [6.52, 3.38], Cairo: [30.04, 31.24], Mumbai: [19.08, 72.88], Chennai: [13.08, 80.27], 'New Delhi': [28.61, 77.21], Bangalore: [12.97, 77.59], Hyderabad: [17.39, 78.49], Singapore: [1.35, 103.82], 'Kuala Lumpur': [3.14, 101.69], Jakarta: [-6.21, 106.85], Manila: [14.6, 120.98], Bangkok: [13.76, 100.5], 'Hong Kong': [22.32, 114.17], Taipei: [25.03, 121.57], Seoul: [37.57, 126.98], Tokyo: [35.68, 139.69], Osaka: [34.69, 135.5], Sydney: [-33.87, 151.21], Melbourne: [-37.81, 144.96], Auckland: [-36.85, 174.76] };
  function dcCoords(label) {
    const city = String(label || '').replace(/zscaler|zen|service edge|public/ig, '').replace(/[()]/g, ' ').replace(/\b[IVX]+\b|\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();
    const k = Object.keys(DC_CITIES).find(n => city.toLowerCase().includes(n.toLowerCase()) || n.toLowerCase().includes(city.toLowerCase()) && city.length > 3);
    return k ? { city: k, ll: DC_CITIES[k] } : null;
  }
  function loadCss(href) {
    if (document.querySelector(`link[href="${href}"]`)) return;
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l);
  }
  async function leaflet() {
    loadCss('/vendor/leaflet.css');
    await loadScript('/vendor/leaflet.js');
    return window.L;
  }
  const mapState = {};   // per widget: filters and view, kept across refreshes

  async function accessMapData(ctx, w) {
    const ds = await Promise.all([
      zpa('connectors').catch(() => []), zpa('serviceEdges').catch(() => []), zpa('connectorGroups').catch(() => []),
      zpa('appSegments').catch(() => []), zpa('serverGroups').catch(() => [])
    ]);
    const [cs, pses, groups, segs, sgs] = ds;
    const connectors = cs.map(c => ({ ...zpaNode(c), groupId: c.appConnectorGroupId || null }));
    const edges = pses.map(zpaNode);
    // Where apps live: segment -> server groups -> connector groups (which carry a location).
    const sgToGroups = {}; sgs.forEach(g => { sgToGroups[String(g.id)] = list(g.appConnectorGroups).map(x => String(x.id)); });
    const groupById = {}; groups.forEach(g => { groupById[String(g.id)] = g; });
    const sites = {};
    segs.forEach(sg => list(sg.serverGroups).forEach(x => (sgToGroups[String(x.id)] || []).forEach(gid => {
      const g = groupById[gid]; if (!g) return;
      const lat = num(g.latitude), lon = num(g.longitude); if (lat == null || lon == null) return;
      const site = sites[gid] = sites[gid] || { id: gid, name: g.name, location: g.location, lat, lon, segments: [] };
      site.segments.push({ id: String(sg.id), name: sg.name });
    })));
    // Users: ZDX geography with the chosen app's score, placed at the state or country centre.
    let users = [];
    let appName = null;
    try {
      const app = await resolveApp(w.options && w.options.appId, ctx.since);
      if (app) {
        appName = app.name;
        const geo = await geoScores(app.id, ctx.since, 'auto');
        users = geo.rows.map(r => { const ll = geo.level === 'state' ? US_STATES[r.name] : COUNTRIES[r.name]; return ll ? { ...r, lat: ll[0], lon: ll[1], level: geo.level } : null; }).filter(Boolean);
        const ps = await pathSample(app.id, ctx.since).catch(() => ({ paths: [] }));
        const dcs = {};
        ps.paths.forEach(p => { if (!p.dc) return; const c = dcCoords(p.dc); if (!c) return; const d = dcs[c.city] = dcs[c.city] || { name: p.dc.replace(/^Zscaler\s*\(?|\)$/g, '') || c.city, lat: c.ll[0], lon: c.ll[1], n: 0, lat0: 0 }; d.n++; d.lat0 += p.toDc; });
        users.dcs = Object.values(dcs);
      }
    } catch { /* ZDX off or no data: the ZPA layers still draw */ }
    return { connectors, edges, groups, segs, sites: Object.values(sites), users, dcs: users.dcs || [], appName };
  }

  async function mountAccessMap(body, ctx, w) {
    const el = body.querySelector('.map-canvas'); const ctl = body.querySelector('.map-controls'); const foot = body.querySelector('.foot');
    const st = mapState[w.id] = mapState[w.id] || { layers: { users: true, connectors: true, pse: true, apps: true, dcs: true }, status: 'all', segment: '', group: '' };
    const data = await accessMapData(ctx, w);
    // Fill the filter lists and restore the saved filters.
    const segSel = ctl.querySelector('[data-filter="segment"]'), grpSel = ctl.querySelector('[data-filter="group"]'), stSel = ctl.querySelector('[data-filter="status"]');
    const hosted = [...new Map(data.sites.flatMap(s => s.segments).map(x => [x.id, x])).values()].sort((a, b) => a.name.localeCompare(b.name));
    segSel.insertAdjacentHTML('beforeend', hosted.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join(''));
    const gnames = [...new Set([...data.connectors.map(c => c.group), ...data.edges.map(e => e.group)])].sort();
    grpSel.insertAdjacentHTML('beforeend', gnames.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join(''));
    segSel.value = st.segment; grpSel.value = st.group; stSel.value = st.status;
    ctl.querySelectorAll('[data-layer]').forEach(cb => { cb.checked = st.layers[cb.dataset.layer] !== false; });

    let L;
    try { L = await leaflet(); } catch { L = null; }
    if (!L) {
      el.innerHTML = '<p class="foot">The street map could not load. Showing a summary instead.</p>' +
        bars(data.connectors.reduce((acc, c) => { const k = c.location || c.group; const r = acc.find(x => x.label === k) || (acc.push({ label: k, value: 0, total: 0 }), acc[acc.length - 1]); r.total++; if (c.up) r.value++; return acc; }, [])
          .map(r => ({ ...r, cls: r.value === r.total ? 'good' : r.value ? 'okay' : 'poor', html: `${r.value} of ${r.total} up` })));
      return;
    }
    el.innerHTML = '';
    const dark = document.body.classList.contains('dark');
    const tiles = (await memo('status', () => api('/api/status').then(r => r.json)).catch(() => ({}))).mapTiles || { builtin: true, maxZoom: 7 };
    const maxZoom = tiles.maxZoom || 19;
    const map = L.map(el, { scrollWheelZoom: false, worldCopyJump: !tiles.builtin, maxZoom, minZoom: 1,
      ...(tiles.builtin ? { maxBounds: [[-85, -200], [85, 200]], maxBoundsViscosity: 0.8 } : {}) });
    if (tiles.builtin) {
      // Outlines that ship with Pulse, drawn under the pins. Nothing is fetched from another host.
      el.classList.add('map-builtin');
      map.createPane('basemap').style.zIndex = 200;
      const land = { pane: 'basemap', interactive: false, weight: 0.6, color: dark ? '#4B5F8A' : '#9FB0CC', fillColor: dark ? '#1B2A4A' : '#EEF2F8', fillOpacity: 1 };
      const [countries, states] = await Promise.all([atlas('country'), atlas('state').catch(() => null)]);
      L.geoJSON(countries, { style: land }).addTo(map);
      if (states) L.geoJSON(states, { style: { ...land, weight: 0.4, fillOpacity: 0 } }).addTo(map);
      map.attributionControl.addAttribution('Outlines: Natural Earth, US Census Bureau');
    } else {
      // Tile servers want to know which site is asking: OpenStreetMap blocks requests that send no
      // Referer. Only this page's origin is sent, never the path.
      L.tileLayer(dark && tiles.darkUrl ? tiles.darkUrl : tiles.url, {
        maxZoom, attribution: tiles.attribution || '', referrerPolicy: 'strict-origin-when-cross-origin',
        className: dark && !tiles.darkUrl && tiles.darkFilter ? 'tiles-dark' : ''
      }).addTo(map);
    }
    const layer = L.layerGroup().addTo(map);
    const icon = (cls, text) => L.divIcon({ className: '', html: `<span class="pin ${cls}">${text || ''}</span>`, iconSize: [22, 22], iconAnchor: [11, 11] });
    const statusOk = n => st.status === 'all' || (st.status === 'down' ? !n.up : n.up);
    const groupOk = n => !st.group || n.group === st.group;

    function draw(fit) {
      layer.clearLayers();
      const pts = [];
      const add = (m, ll) => { m.addTo(layer); pts.push(ll); };
      const segSites = st.segment ? new Set(data.sites.filter(s => s.segments.some(x => x.id === st.segment)).map(s => s.name)) : null;
      if (st.layers.users) data.users.forEach(u => add(L.circleMarker([u.lat, u.lon], { radius: 14, weight: 1, color: '#001744', fillColor: { good: '#2BC97F', okay: '#E0B800', poor: '#ED1951' }[bucket(u.score).cls] || '#9DB7E6', fillOpacity: 0.45 })
        .bindPopup(`<strong>${esc(u.name)}</strong><br>Users of ${esc(data.appName || 'app')}: ZDX score ${round(u.score)}<br><span class="muted">Placed at the ${u.level === 'state' ? 'state' : 'country'} centre</span>`), [u.lat, u.lon]));
      if (st.layers.apps) data.sites.filter(s => (!segSites || segSites.has(s.name)) && groupOk({ group: s.name })).forEach(s => add(L.marker([s.lat, s.lon], { icon: icon('pin-app', s.segments.length > 99 ? '99+' : s.segments.length) })
        .bindPopup(`<strong>${esc(s.location || s.name)}</strong><br>Hosts ${plural(s.segments.length, 'app segment')} through ${esc(s.name)}<br><span class="muted">${esc(s.segments.slice(0, 8).map(x => x.name).join(', '))}${s.segments.length > 8 ? '…' : ''}</span>`), [s.lat, s.lon]));
      if (st.layers.connectors) data.connectors.filter(c => c.lat != null && c.lon != null && statusOk(c) && groupOk(c) && (!segSites || segSites.has(c.group))).forEach(c => add(L.circleMarker([c.lat, c.lon], { radius: 7, weight: 2, color: '#fff', fillColor: c.up ? '#2BC97F' : '#ED1951', fillOpacity: 1 })
        .bindPopup(`<strong>App Connector ${esc(c.name)}</strong><br>${c.up ? 'Up' : 'Down' + (c.downSince ? ' for ' + esc(ago(c.downSince).replace(' ago', '')) : '')}<br>Group: ${esc(c.group)}<br>Version ${esc(c.version || '–')}${c.expected && c.version !== c.expected ? ' (expected ' + esc(c.expected) + ')' : ''}`), [c.lat, c.lon]));
      if (st.layers.pse) data.edges.filter(e => e.lat != null && e.lon != null && statusOk(e) && groupOk(e)).forEach(e => add(L.marker([e.lat, e.lon], { icon: icon('pin-pse ' + (e.up ? 'up' : 'down'), 'S') })
        .bindPopup(`<strong>Private Service Edge ${esc(e.name)}</strong><br>${e.up ? 'Up' : 'Down'} · ${esc(e.group)}<br>Version ${esc(e.version || '–')}`), [e.lat, e.lon]));
      if (st.layers.dcs) data.dcs.forEach(d => add(L.marker([d.lat, d.lon], { icon: icon('pin-dc', 'Z') })
        .bindPopup(`<strong>Zscaler ${esc(d.name)}</strong><br>${plural(d.n, 'sampled device')} reach it · ${Math.round(d.lat0 / d.n)} ms from device`), [d.lat, d.lon]));
      if (fit && pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: Math.min(9, maxZoom) });
      const downs = data.connectors.filter(c => !c.up).length + data.edges.filter(e => !e.up).length;
      foot.textContent = `${pts.length} points shown · ${downs} connectors or Service Edges down · users placed at ${data.users[0] && data.users[0].level === 'state' ? 'state' : 'country'} centres (ZDX gives names, not coordinates) · Zscaler data centers from a cloud path sample of ${esc(data.appName || 'the worst app')}`;
    }
    if (st.view) map.setView(st.view.center, st.view.zoom); else map.setView([39.5, -95], 4);
    draw(!st.view);
    map.on('moveend', () => { st.view = { center: map.getCenter(), zoom: map.getZoom() }; });
    ctl.querySelectorAll('[data-layer]').forEach(cb => cb.onchange = () => { st.layers[cb.dataset.layer] = cb.checked; draw(false); });
    stSel.onchange = () => { st.status = stSel.value; draw(false); };
    grpSel.onchange = () => { st.group = grpSel.value; draw(true); };
    segSel.onchange = () => { st.segment = segSel.value; draw(true); };
    setTimeout(() => map.invalidateSize(), 60);
  }


  // ---------- Client Connector and ZIA (read-only proxies) ----------
  function zcc(key) { return memo(`zcc:${key}`, () => track(api(`/api/zcc/${key}`))); }
  function zia(key) { return memo(`zia:${key}`, () => track(api(`/api/zia/${key}`))); }
  const OS_NAME = { 1: 'iOS', 2: 'Android', 3: 'Windows', 4: 'macOS', 5: 'Linux', 6: 'ChromeOS' };
  function toEpochSec(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n > 1e12 ? n / 1000 : n;
    const t = Date.parse(v); return Number.isFinite(t) ? t / 1000 : null;
  }
  function zccDevice(d) {
    const t = d.type ?? d.osType ?? d.os_type;
    const osv = String(d.osVersion || d.os_version || '');
    const os = OS_NAME[Number(t)] || (/win/i.test(osv) ? 'Windows' : /mac|version 1[0-9]/i.test(osv) ? 'macOS' : /ios/i.test(osv) ? 'iOS' : /android/i.test(osv) ? 'Android' : /ubuntu|linux|rhel|fedora/i.test(osv) ? 'Linux' : (typeof t === 'string' && t) || 'Other');
    const seen = toEpochSec(d.last_seen_time ?? d.lastSeenTime ?? d.keepAliveTime ?? d.lastSeen);
    const reg = String(d.registrationState || d.registration_state || (Number(d.state) === 1 ? 'Registered' : 'Unknown')).trim();
    return { user: d.user || d.userName || '', host: d.machineHostname || d.hostname || d.udid || 'device', os, osVersion: osv.replace(/;.*$/, '').replace(/^Microsoft /, ''),
      version: d.agentVersion || d.zappVersion || null, reg, registered: /^registered$/i.test(reg), seen,
      daysSince: seen ? Math.floor((Date.now() / 1000 - seen) / 86400) : null, tunnel: d.tunnelVersion || null, policy: d.policyName || null };
  }
  async function zccDevices() {
    return memo('zccDevices', async () => { const j = await zcc('devices'); return { devs: list(j, 'list').map(zccDevice), capped: Boolean(j && j.capped) }; });
  }
  function cmpVer(a, b) {
    const pa = String(a || '').split(/[.\s]/).map(x => parseInt(x, 10) || 0), pb = String(b || '').split(/[.\s]/).map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
  }
  const prettyCountry = c => String(c || 'Unknown').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, m => m.toUpperCase());
  async function callApp(w, ctx) {
    const id = w.options && w.options.appId;
    const all = await apps(ctx.since);
    if (id && id !== 'auto' && id !== 'worst') return all.find(a => String(a.id) === String(id)) || null;
    return all.find(a => /teams/i.test(a.name)) || all.find(a => /zoom|webex/i.test(a.name)) || null;
  }
  // Generative AI apps: by Shadow IT category, or by well-known names when only an app name is known.
  const AI_NAMES = /chatgpt|openai|copilot|gemini|bard|claude|anthropic|perplexity|deepseek|mistral|llama|midjourney|jasper|otter\.ai|character\.ai|poe\b|grok|huggingface|notebooklm/i;
  const isAiApp = (name, cat) => /generative|\bai\b|artificial intelligence|llm|chatbot|ai transcription/i.test(cat || '') || AI_NAMES.test(name || '');
  const PHI_WARNING = `<div class="warnbox" role="note"><strong>Sensitive data caution.</strong> If ZIA prompt capture or AI Guard logging is on, captured prompts can contain regulated or personal data: patient records (PHI), personal data (PII), payment card data, financial or legal records, source code or trade secrets. This hub never pulls prompt text: it shows counts and volumes only. Review prompts only in the Zscaler admin portal, with access limited to the people your data-protection and privacy policies allow (for example GDPR, HIPAA, PCI DSS, SOX or local privacy law).</div>`;
  const riskSev = v => v == null ? { name: 'No data', cls: 'none' } : v <= 25 ? { name: 'Low', cls: 'good' } : v <= 50 ? { name: 'Medium', cls: 'okay' } : v <= 75 ? { name: 'High', cls: 'poor' } : { name: 'Critical', cls: 'poor' };
  // Sparkline for any range (spark() assumes 0–100 scores).
  function sparkRaw(pts, label) {
    if (pts.length < 2) return '<span class="muted">–</span>';
    const W = 96, H = 26, lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const line = pts.map(p => `${(W * (p.t - t0) / Math.max(1, t1 - t0)).toFixed(1)},${(H - 2 - (H - 4) * (p.v - lo) / Math.max(1e-9, hi - lo)).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><polyline points="${line}"/></svg>`;
  }
  // ZDX GraphQL (Advanced Plus): window is 1–48 whole hours.
  const gqlHours = since => Math.max(1, Math.min(48, Number(since) || 24));
  function zdxgql(id, hours) { return memo(`zdxgql:${id}:${hours}`, () => track(api(`/api/zdxgql/${id}?hours=${hours}`))); }
  const val = x => x == null ? '' : typeof x === 'object' ? (x.value ?? '') : x;
  async function gqlDevices(id, since) {
    const j = await zdxgql(id, gqlHours(since));
    const c = (j && j.data && j.data.ZDX && j.data.ZDX.devices) || {};
    const nodes = list(c.edges).map(e => e.node || e).filter(Boolean);
    return { nodes, total: num(c.total_count) || nodes.length, more: Boolean(c.page_info && c.page_info.has_next_page) };
  }
  // Risk360: explain entitlement and schema errors in plain words.
  function riskProblem(r) {
    const w = (r && r.warnings) || [];
    if (!w.length) return null;
    const msg = w.join('; ');
    if (/not entitled|permission denied|forbidden/i.test(msg)) return `<p class="empty">Risk360 refused this API client: ${esc(msg)}<br>The client needs the ZINSIGHTS Reader role and a Risk360 role (Read-only Admin is enough) in ZIdentity, and a Risk360 license. If those are in place, open a Zscaler support case: some tenants hit an entitlement issue on the RISK domain.</p>`;
    return `<p class="error">Risk360 query problem: ${esc(msg)}</p>`;
  }
  async function riskHistory(days) {
    const r = await zins('riskHistory', days);
    const problem = riskProblem(r);
    const h = ((r && r.data && r.data.RISK) || {}).risk_score_history || {};
    const series = k => list(h[k]).map(p => ({ t: num(p.timestamp) > 1e12 ? num(p.timestamp) / 1000 : num(p.timestamp), v: num(p.score) })).filter(p => p.t && p.v != null).sort((a, b) => a.t - b.t);
    return { problem: problem && !list(h.risk_score).length ? problem : null, org: series('risk_score'), zs: series('zscaler_risk_score'), peer: series('peer_risk_score') };
  }
  // Semicircle gauge, 0–100.
  function gauge(pct, cls, label) {
    const p = Math.max(0, Math.min(100, pct)), a = Math.PI * (1 - p / 100);
    const x = 100 + 80 * Math.cos(a), y = 100 - 80 * Math.sin(a);
    return `<svg class="gauge" viewBox="0 0 200 116" role="img" aria-label="${esc(label)}"><path d="M20 100 A80 80 0 0 1 180 100" class="g-track"/>${p > 0 ? `<path d="M20 100 A80 80 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" class="g-fill ${cls}"/>` : ''}<text x="100" y="96" text-anchor="middle" class="g-num">${esc(label)}</text></svg>`;
  }
  // Health checks for the NOC status board. Each returns { value, unit, sub, level }.
  const lvl = (v, warn, bad) => v >= bad ? 'poor' : v >= warn ? 'okay' : 'good';
  const NOC_CHECKS = [
    { product: 'ZDX', label: 'Org ZDX score', run: async ctx => { const a = (await apps(ctx.since)).filter(x => x.score != null); if (!a.length) throw new Error('none'); const w = a.reduce((s, x) => s + (x.users || 1), 0); const sc = Math.round(a.reduce((s, x) => s + x.score * (x.users || 1), 0) / w); return { value: sc, unit: '/100', sub: `${a.filter(x => x.score < 34).length} apps poor`, level: sc >= 66 ? 'good' : sc >= 34 ? 'okay' : 'poor' }; } },
    { product: 'ZDX', label: 'Critical alerts', run: async ctx => { const al = await ongoingAlerts(ctx.since); const c = al.filter(x => /crit/.test(x.severity)).length; return { value: c, sub: `${al.length} open in total`, level: c ? 'poor' : al.length ? 'okay' : 'good' }; } },
    { product: 'ZDX', label: 'Worst app', run: async ctx => { const a = (await apps(ctx.since)).filter(x => x.score != null).sort((p, q) => p.score - q.score)[0]; if (!a) throw new Error('none'); return { value: Math.round(a.score), unit: '/100', sub: a.name, level: bucket(a.score).cls }; } },
    { product: 'ZPA', label: 'App Connectors down', run: async () => { const cs = (await zpa('connectors')).map(zpaNode); const d = cs.filter(c => c.enabled && !c.up).length; return { value: d, unit: `/${cs.length}`, sub: d ? 'check connector groups' : 'all up', level: d === 0 ? 'good' : d / Math.max(1, cs.length) > 0.1 ? 'poor' : 'okay' }; } },
    { product: 'ZPA', label: 'Service Edges down', run: async () => { const es = (await zpa('serviceEdges')).map(zpaNode); if (!es.length) return { value: '0', sub: 'none deployed', level: 'good' }; const d = es.filter(c => c.enabled && !c.up).length; return { value: d, unit: `/${es.length}`, sub: d ? 'private edge down' : 'all up', level: d ? 'poor' : 'good' }; } },
    { product: 'ZPA', label: 'Certs expiring ≤30 d', run: async () => { const [e, wc] = await Promise.all([zpa('enrollmentCerts').catch(() => []), zpa('webCerts').catch(() => [])]); const now = Date.now() / 1000; const n = [...e, ...wc].map(c => num(c.validToInEpochSec ?? c.validTo)).filter(t => t && t - now < 30 * 86400).length; return { value: n, sub: n ? 'renew soon' : 'none soon', level: n ? (n > 2 ? 'poor' : 'okay') : 'good' }; } },
    { product: 'Client Connector', label: 'Devices silent 7+ days', run: async () => { const { devs } = await zccDevices(); const r = devs.filter(d => d.registered); const st = r.filter(d => d.daysSince >= 7).length; const p = r.length ? Math.round(100 * st / r.length) : 0; return { value: p, unit: '%', sub: `${st.toLocaleString()} of ${r.length.toLocaleString()}`, level: lvl(p, 5, 15) }; } },
    { product: 'Client Connector', label: 'Behind newest version', run: async () => { const { devs } = await zccDevices(); const r = devs.filter(d => d.registered); const by = {}; r.forEach(d => (by[d.os] = by[d.os] || []).push(d)); let behind = 0; Object.values(by).forEach(ds => { const l = ds.map(d => d.version).filter(Boolean).sort(cmpVer).pop(); behind += ds.filter(d => d.version !== l).length; }); const p = r.length ? Math.round(100 * behind / r.length) : 0; return { value: p, unit: '%', sub: `${behind.toLocaleString()} devices`, level: lvl(p, 30, 60) }; } },
    { product: 'ZIA', label: 'Policy activation', run: async () => { const st = String(((await zia('status')).item || {}).status || '').toUpperCase(); return { value: st === 'ACTIVE' ? 'Active' : st === 'PENDING' ? 'Pending' : st || '–', sub: st === 'PENDING' ? 'changes not activated' : 'all changes live', level: st === 'ACTIVE' ? 'good' : st ? 'okay' : 'none' }; } },
    { product: 'ZIA', label: 'Sandbox quota used', run: async () => { const j = await zia('sandboxQuota'); const q = list(j, 'list')[0] || j.item || {}; const p = q.allowed ? Math.round(100 * q.used / q.allowed) : null; if (p == null) throw new Error('none'); return { value: p, unit: '%', sub: `${Number(q.used).toLocaleString()} of ${Number(q.allowed).toLocaleString()}`, level: lvl(p, 75, 90) }; } },
    { product: 'Z-Insights', label: 'Threats blocked, 7 d', run: async () => { const e = zinsEntries(await zins('threatCategories', 7), 'WEB_TRAFFIC', 'threat_super_categories'); const t = e.reduce((s, x) => s + (num(x.total) || 0), 0); return { value: compact(t), sub: e[0] ? `top: ${e.sort((a, b) => b.total - a.total)[0].name}` : '', level: 'good' }; } },
    { product: 'Risk360', label: 'Risk360 score', run: async () => { const h = await riskHistory(30); const v = h.org.length ? h.org[h.org.length - 1].v : null; if (v == null) throw new Error('none'); const sv = riskSev(v); return { value: Math.round(v), unit: '/100', sub: `${sv.name} risk`, level: v > 50 ? 'poor' : v > 25 ? 'okay' : 'good' }; } },
    { product: 'AI security', label: 'Unsanctioned GenAI apps', run: async () => { const ai = zinsEntries(await zins('shadowItApps', 7), 'SHADOW_IT', 'apps').filter(x => isAiApp(x.application, x.application_category)); const u = ai.filter(x => !/^sanctioned$/i.test(x.sanctioned_state || '')); return { value: u.length, unit: `/${ai.length}`, sub: u.length ? 'check PHI exposure' : 'all sanctioned', level: u.length > 3 ? 'poor' : u.length ? 'okay' : 'good' }; } },
    { product: 'ZDX ADV+', label: 'Devices in ZIA/ZPA error', run: async ctx => { const { nodes } = await gqlDevices('serviceState', ctx.since); if (!nodes.length) throw new Error('none'); const e = nodes.filter(n => /ERROR/.test(String((n.profile || {}).zia_state)) || /ERROR/.test(String((n.profile || {}).zpa_state))).length; const p = Math.round(100 * e / nodes.length); return { value: e, unit: `/${nodes.length}`, sub: `${p}% of sampled devices`, level: lvl(p, 2, 5) }; } },
    { product: 'ZDX ADV+', label: 'Crashes and hangs', run: async ctx => { const c = (((await zdxgql('crashEvents', gqlHours(ctx.since))).data || {}).ZDX || {}).device_events || {}; const n = num(c.total_count) || list(c.edges).length; return { value: n, sub: `last ${gqlHours(ctx.since)} h`, level: n > 50 ? 'poor' : n > 10 ? 'okay' : 'good' }; } },
    { product: 'AI security', label: 'Sensitive data to AI apps', run: async () => { const t = zinsEntries(await zins('genAiSensitive', 7), 'GENERATIVE_AI', 'sensitive_data_by_app').reduce((s, x) => s + (num(x.total) || 0), 0); return { value: compact(t), sub: 'DLP matches, 7 days', level: t > 100 ? 'poor' : t ? 'okay' : 'good' }; } },
    { product: 'Z-Insights', label: 'Firewall sessions stopped', run: async () => { const e = zinsEntries(await zins('firewallActions', 7), 'ZERO_TRUST_FIREWALL', 'action'); const b = e.filter(x => /block|drop|reset|deny/i.test(x.name)).reduce((s, x) => s + (num(x.total) || 0), 0); return { value: compact(b), sub: 'last 7 days', level: 'good' }; } }
  ];

  // ---------- formatting ----------
  function bucket(score) {
    if (score == null) return { name: 'No data', cls: 'none' };
    if (score >= 66) return { name: 'Good', cls: 'good' };
    if (score >= 34) return { name: 'Okay', cls: 'okay' };
    return { name: 'Poor', cls: 'poor' };
  }
  const chip = s => { const b = bucket(s); return `<span class="chip ${b.cls}">${s == null ? '–' : round(s)}</span>`; };
  function timeLabel(t, spanHours) {
    const d = new Date(t * 1000);
    if (spanHours > 48) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    if (spanHours >= 24) return d.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function ago(sec) {
    const s = Math.max(0, Math.round(Date.now() / 1000 - sec));
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function zinsFoot(resp) {
    const end = resp && resp.window && resp.window.end;
    // The API can answer 200 with part of the data and a reason for the rest; show the reason.
    const warn = resp && Array.isArray(resp.warnings) && resp.warnings.length ? `<p class="foot">Z-Insights note: ${esc(String(resp.warnings[0]).slice(0, 200))}</p>` : '';
    return (end ? `<p class="foot">Data through ${esc(new Date(end - 1).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }))} · Z-Insights runs 24–48 h behind</p>` : '') + warn;
  }

  // ---------- view engine: the same data drawn as bars, columns, donut, pie, treemap, stacked or table ----------
  // CUR is set by renderWidgetBody for the widget being drawn, so every widget that uses bars() or
  // lineChart() can be switched to another view in its settings without changing the widget's code.
  let CUR = null;
  const CAT_VIEWS = ['bar', 'column', 'stacked', 'donut', 'pie', 'treemap', 'table'];
  const TREND_VIEWS = ['line', 'area', 'column'];
  // Scores, percentages and "x of y" counts sit on a fixed scale and don't add up to a whole,
  // so they are never drawn as a pie, donut, treemap or stacked bar, and get no Share column.
  const SCALE_VIEWS = ['bar', 'column', 'table'];
  const VIEW_LABEL = { bar: 'Horizontal bars', column: 'Columns', stacked: '100% stacked bar', donut: 'Donut', pie: 'Pie', treemap: 'Treemap', table: 'Table', line: 'Line', area: 'Area', number: 'Big number', gauge: 'Gauge', heatmap: 'Heatmap' };
  const PALETTE = ['#256CF7', '#12D4FF', '#0B3D91', '#7FA9FF', '#5C6F91', '#8FD9FF', '#B8CFF5', '#33508A'];
  const STATUS_FILL = { poor: '#ED1951', okay: '#E0B800', good: '#2BC97F' };
  const fillFor = (it, i) => STATUS_FILL[it.cls] || PALETTE[i % PALETTE.length];
  const pctOf = (v, t) => t ? Math.round(1000 * v / t) / 10 : 0;

  function catView(view, items, { fmt = v => compact(v), share = true } = {}) {
    if (!share && !SCALE_VIEWS.includes(view)) return '';
    const vals = items.map(i => Math.max(0, i.value || 0));
    const total = vals.reduce((s, v) => s + v, 0);
    const valTxt = it => it.html || esc(fmt(it.value));
    const legend = () => `<ul class="legend">${items.map((it, i) => `<li><span class="sw" style="background:${fillFor(it, i)}"></span><span class="lg-label">${esc(it.label)}</span><span class="lg-val">${valTxt(it)}</span><span class="lg-pct">${pctOf(vals[i], total)}%</span></li>`).join('')}</ul>`;
    if (view === 'table') {
      return `<div class="table-wrap"><table><thead><tr><th scope="col">Item</th><th scope="col" class="num">Value</th>${share ? '<th scope="col" class="num">Share</th>' : ''}</tr></thead><tbody>
        ${items.map((it, i) => `<tr><td>${it.cls ? `<span class="sev ${it.cls}" aria-hidden="true"></span> ` : ''}${esc(it.label)}</td><td class="num mono">${valTxt(it)}</td>${share ? `<td class="num mono">${pctOf(vals[i], total)}%</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
    }
    if (view === 'column') return columns(items.map(it => ({ label: it.label, value: it.value || 0, cls: it.cls })), 'Columns', (CUR && CUR.span) || 3, fmt);
    if (view === 'stacked') {
      return `<div class="stack" role="img" aria-label="${esc(items.map((it, i) => `${it.label} ${pctOf(vals[i], total)}%`).join(', '))}">${items.map((it, i) => vals[i] ? `<span style="width:${pctOf(vals[i], total)}%;background:${fillFor(it, i)}" title="${esc(it.label)}"></span>` : '').join('')}</div>${legend()}`;
    }
    if (view === 'donut' || view === 'pie') {
      const R = 80, r = view === 'donut' ? 50 : 0, C = 100;
      let a0 = -Math.PI / 2;
      const arcs = total ? items.map((it, i) => {
        const frac = vals[i] / total; if (!frac) return '';
        const a1 = a0 + frac * 2 * Math.PI, large = frac > 0.5 ? 1 : 0;
        const p = (rad, a) => `${(C + rad * Math.cos(a)).toFixed(2)} ${(C + rad * Math.sin(a)).toFixed(2)}`;
        const d = frac >= 0.9999
          ? (r ? `M${p(R, 0)} A${R} ${R} 0 1 1 ${p(R, Math.PI)} A${R} ${R} 0 1 1 ${p(R, 0)} M${p(r, 0)} A${r} ${r} 0 1 0 ${p(r, Math.PI)} A${r} ${r} 0 1 0 ${p(r, 0)}Z` : `M${p(R, 0)} A${R} ${R} 0 1 1 ${p(R, Math.PI)} A${R} ${R} 0 1 1 ${p(R, 0)}Z`)
          : r ? `M${p(R, a0)} A${R} ${R} 0 ${large} 1 ${p(R, a1)} L${p(r, a1)} A${r} ${r} 0 ${large} 0 ${p(r, a0)}Z` : `M${C} ${C} L${p(R, a0)} A${R} ${R} 0 ${large} 1 ${p(R, a1)}Z`;
        a0 = a1;
        return `<path d="${d}" fill="${fillFor(it, i)}" fill-rule="evenodd" class="arc"><title>${esc(it.label)}: ${esc(fmt(it.value))} (${pctOf(vals[i], total)}%)</title></path>`;
      }).join('') : '';
      return `<div class="donut-wrap"><svg class="donut" viewBox="0 0 200 200" role="img" aria-label="${esc(items.map((it, i) => `${it.label} ${pctOf(vals[i], total)}%`).join(', '))}">${arcs}${r ? `<text x="100" y="98" text-anchor="middle" class="d-num">${esc(compact(total))}</text><text x="100" y="118" text-anchor="middle" class="d-sub">total</text>` : ''}</svg>${legend()}</div>`;
    }
    if (view === 'treemap') {
      // Slice-and-dice treemap: split the box in two by value, alternating direction.
      const rects = [];
      const lay = (arr, x, y, w, h, horiz) => {
        if (!arr.length) return;
        if (arr.length === 1) { rects.push({ ...arr[0], x, y, w, h }); return; }
        const sum = arr.reduce((s, a) => s + a.v, 0); let acc = 0, k = 0;
        while (k < arr.length - 1 && acc + arr[k].v <= sum / 2) acc += arr[k++].v;
        if (k === 0) { acc = arr[0].v; k = 1; }
        const f = sum ? acc / sum : 0.5;
        if (horiz) { lay(arr.slice(0, k), x, y, w * f, h, !horiz); lay(arr.slice(k), x + w * f, y, w * (1 - f), h, !horiz); }
        else { lay(arr.slice(0, k), x, y, w, h * f, !horiz); lay(arr.slice(k), x, y + h * f, w, h * (1 - f), !horiz); }
      };
      lay(items.map((it, i) => ({ it, i, v: vals[i] })).filter(a => a.v > 0).sort((a, b) => b.v - a.v), 0, 0, 100, 100, true);
      return `<div class="treemap" role="img" aria-label="${esc(items.map((it, i) => `${it.label} ${pctOf(vals[i], total)}%`).join(', '))}">${rects.map(r => `<div class="tm-cell" style="left:${r.x}%;top:${r.y}%;width:${r.w}%;height:${r.h}%;background:${fillFor(r.it, r.i)}" title="${esc(r.it.label)}: ${esc(fmt(r.it.value))}">${r.w > 9 && r.h > 16 ? `<span class="tm-label">${esc(r.it.label)}</span><span class="tm-val">${esc(fmt(r.it.value))} · ${pctOf(r.v, total)}%</span>` : ''}</div>`).join('')}</div>`;
    }
    return null;
  }

  function lineChart(pts, { min, max, unit = '', spanHours = 24, label = 'Trend', height = 200, width = 640, warn, crit, lowerIsWorse } = {}) {
    if (!pts.length) return '<p class="empty">No data points for this range.</p>';
    const view = CUR && TREND_VIEWS.includes(CUR.view) ? CUR.view : 'line';
    // Threshold lines: from the widget's settings, or the ZDX score bands for 0–100 scores.
    if (CUR && CUR.warn != null) warn = CUR.warn;
    if (CUR && CUR.crit != null) crit = CUR.crit;
    if (warn == null && crit == null && min === 0 && max === 100 && !unit) { warn = 66; crit = 34; lowerIsWorse = true; }
    if (view === 'column') return columns(pts.map(p => ({ label: timeLabel(p.t, spanHours), value: Math.round(p.v), cls: crit != null && (lowerIsWorse ? p.v < crit : p.v > crit) ? 'poor' : warn != null && (lowerIsWorse ? p.v < warn : p.v > warn) ? 'okay' : '' })), label, (CUR && CUR.span) || 3);
    const W = width, H = height, L = 44, R = 12, T = 12, B = 28;
    const lo = min != null ? min : Math.min(...pts.map(p => p.v));
    const hi = max != null ? max : Math.max(...pts.map(p => p.v));
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
    const x = t => L + (W - L - R) * ((t - t0) / Math.max(1, t1 - t0));
    const y = v => T + (H - T - B) * (1 - (v - lo) / Math.max(1e-9, hi - lo));
    const ticks = [lo, lo + (hi - lo) / 2, hi];
    const line = pts.map(p => `${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const last = pts[pts.length - 1];
    const dataLine = esc(JSON.stringify({ pts, opts: { min, max, unit, spanHours, label, height, width, warn: CUR ? undefined : warn, crit: CUR ? undefined : crit, lowerIsWorse } }));
    const thr = (v, cls, name) => v != null && v >= lo && v <= hi ? `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="thr ${cls}"/><text x="${W - R}" y="${(y(v) - 4).toFixed(1)}" text-anchor="end" class="thr-label ${cls}">${esc(name)} ${Math.round(v)}${esc(unit)}</text>` : '';
    return `<div class="viz-line" data-line="${dataLine}"><svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="tick">${Math.abs(v) >= 10000 ? compact(v) : Math.round(v)}${esc(unit)}</text>`).join('')}
      ${view === 'area' ? `<polygon points="${x(pts[0].t).toFixed(1)},${y(lo).toFixed(1)} ${line} ${x(last.t).toFixed(1)},${y(lo).toFixed(1)}" class="area"/>` : ''}
      ${thr(warn, 'warn', 'Warning')}${thr(crit, 'crit', 'Critical')}
      <polyline points="${line}" class="line"/>
      <circle cx="${x(last.t)}" cy="${y(last.v)}" r="4" class="dot"/>
      <text x="${L}" y="${H - 6}" class="tick">${esc(timeLabel(t0, spanHours))}</text>
      <text x="${W - R}" y="${H - 6}" text-anchor="end" class="tick">${esc(timeLabel(t1, spanHours))}</text>
    </svg></div>`;
  }
  function spark(pts, label) {
    if (pts.length < 2) return '<span class="muted">–</span>';
    const W = 96, H = 26, lo = 0, hi = 100;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const line = pts.map(p => `${(W * (p.t - t0) / Math.max(1, t1 - t0)).toFixed(1)},${(H - 2 - (H - 4) * (p.v - lo) / (hi - lo)).toFixed(1)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><polyline points="${line}"/></svg>`;
  }
  // Horizontal bars; values set the bar length, labels sit on the left.
  function bars(items, { fmt = v => compact(v), max } = {}) {
    if (!items.length) return '<p class="empty">No data for this range.</p>';
    const scale = max != null;
    if (CUR && CUR.view && CUR.view !== 'bar' && CAT_VIEWS.includes(CUR.view)) { const out = catView(CUR.view, items, { fmt, share: !scale }); if (out) return out; }
    const top = max || Math.max(...items.map(i => i.value || 0), 1);
    // The items ride along so the widget's chosen view can redraw them (see redraw()).
    const viz = esc(JSON.stringify({ scale, items: items.map(i => ({ label: i.label, value: i.value || 0, cls: i.cls || '', html: i.html || esc(fmt(i.value)) })) }));
    return `<ul class="bars" data-viz="${viz}">${items.map(i => `<li><span class="bar-label">${esc(i.label)}</span><span class="bar-track"><span class="bar-fill ${i.cls || ''}" style="width:${Math.max(2, 100 * (i.value || 0) / top).toFixed(1)}%"></span></span><span class="bar-val">${i.html || esc(fmt(i.value))}</span></li>`).join('')}</ul>`;
  }
  function columns(items, label, span = 3, fmt = v => compact(v)) {
    if (!items.length) return '<p class="empty">No data for this range.</p>';
    const W = span >= 5 ? 1200 : span >= 4 ? 860 : 640, H = 170, L = 8, B = 22, top = Math.max(...items.map(i => i.value), 1);
    const bw = (W - L * 2) / items.length;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${items.map((it, k) => { const h = (H - B - 16) * it.value / top; const x = L + k * bw + 2; return `<rect class="col ${it.cls || ''}" x="${x.toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${Math.max(2, bw - 4).toFixed(1)}" height="${h.toFixed(1)}"><title>${esc(it.label)}: ${it.value}</title></rect>${it.value ? `<text class="tick" x="${(x + (bw - 4) / 2).toFixed(1)}" y="${(H - B - h - 4).toFixed(1)}" text-anchor="middle">${esc(items.length > 16 ? '' : fmt(it.value))}</text>` : ''}`; }).join('')}
      <text class="tick" x="${L}" y="${H - 6}">${esc(items[0].label)}</text>
      <text class="tick" x="${W - L}" y="${H - 6}" text-anchor="end">${esc(items[items.length - 1].label)}</text>
    </svg>`;
  }

  // ---------- "why is this app showing up" ----------
  function explain({ app, detail, pft, dns, avail, worstLoc, alerts }) {
    const why = [];
    if (avail.latest != null && avail.latest < 99) why.push(`Availability is ${avail.latest.toFixed(1)}%, so some page loads are failing.`);
    if (pft.latest != null && pft.avg && pft.latest > pft.avg * 1.25) why.push(`Page fetch time is ${Math.round(100 * (pft.latest / pft.avg - 1))}% above its average for this range (${Math.round(pft.latest).toLocaleString()} ${pft.unit}).`);
    if (dns.latest != null && ((dns.avg && dns.latest > dns.avg * 1.5) || dns.latest > 150)) why.push(`DNS time is high at ${Math.round(dns.latest)} ${dns.unit}.`);
    const total = (detail.poor || 0) + (detail.okay || 0) + (detail.good || 0);
    if (detail.poor && total && detail.poor / total >= 0.1) why.push(`${Math.round(100 * detail.poor / total)}% of users (${plural(detail.poor, 'user')}) have a poor score.`);
    if (worstLoc) why.push(`Worst at ${worstLoc.name}, scoring ${round(worstLoc.score)}.`);
    else if (detail.region) why.push(`Most impacted region: ${detail.region}.`);
    if (alerts.length) why.push(`${plural(alerts.length, 'ongoing alert')} on this app.`);
    if (!why.length) why.push(`No single metric stands out. It has the lowest score (${round(app.score)}); check device and network data next.`);
    return why;
  }

  // ---------- widget types ----------
  const TYPES = {
    'score-kpi': {
      group: 'ZDX', label: 'Org ZDX score', blurb: 'Average ZDX score across monitored apps, weighted by users.', span: 2, options: [], views: ['number', 'gauge'],
      async render(ctx, w) {
        const all = (await apps(ctx.since)).filter(a => a.score != null);
        if (!all.length) return '<p class="empty">No app scores yet.</p>';
        const wt = all.reduce((s, a) => s + (a.users || 1), 0);
        const score = Math.round(all.reduce((s, a) => s + a.score * (a.users || 1), 0) / wt);
        const poor = all.filter(a => a.score < 34).length, okay = all.filter(a => a.score >= 34 && a.score < 66).length;
        const b = bucket(score);
        if (w && w.options && w.options.view === 'gauge') return `${gauge(score, b.cls, String(score))}<p class="kpi-sub" style="text-align:center"><span class="chip ${b.cls}">${b.name}</span> ${plural(all.length, 'app')} · ${okay} okay · ${poor} poor</p>`;
        return `<div class="kpi"><span class="kpi-num">${score}</span><span class="kpi-unit">/100</span></div>
          <p class="kpi-sub"><span class="chip ${b.cls}">${b.name}</span> ${plural(all.length, 'app')} · ${okay} okay · ${poor} poor</p>`;
      }
    },
    'alerts-kpi': {
      group: 'ZDX', label: 'Open alerts', blurb: 'Count of ongoing ZDX alerts, by severity.', span: 2, options: [],
      async render(ctx) {
        const a = await ongoingAlerts(ctx.since);
        const by = {}; a.forEach(x => { const k = x.severity || 'unrated'; by[k] = (by[k] || 0) + 1; });
        const parts = Object.entries(by).sort((p, q) => q[1] - p[1]).map(([k, n]) => `${n} ${esc(k)}`).join(' · ');
        return `<div class="kpi"><span class="kpi-num">${a.length}</span></div><p class="kpi-sub">${parts || 'none open'}</p>`;
      }
    },
    'devices-kpi': {
      group: 'ZDX', label: 'Active devices', blurb: 'Devices reporting to ZDX in the time range.', span: 2, options: [],
      async render(ctx) {
        const j = await zdx('/devices', { since: ctx.since });
        const d = list(j, 'devices');
        const total = num(j && j.total);
        const n = total != null ? total : d.length;
        const more = total == null && j && j.next_offset ? '+' : '';
        return `<div class="kpi"><span class="kpi-num">${n.toLocaleString()}${more}</span></div><p class="kpi-sub">${more ? 'first page only' : 'in this time range'}</p>`;
      }
    },
    'apps-table': {
      group: 'ZDX', label: 'App scores', blurb: 'Worst, best or hand-picked apps with trend, most impacted region and location, and poor users.', span: 6, options: ['appsTable'],
      title: async w => {
        const o = w.options || {}; const n = Number(o.count || 5);
        return o.mode === 'selected' ? 'App scores: selected apps' : o.mode === 'best' ? `App scores: top ${n}` : o.mode === 'all' ? 'App scores: all apps' : `App scores: worst ${n}`;
      },
      async render(ctx, w) {
        const o = w.options || {}; const mode = o.mode || 'worst'; const n = Number(o.count || 5);
        const all = (await apps(ctx.since)).sort((a, b) => (a.score ?? 999) - (b.score ?? 999));
        if (!all.length) return '<p class="empty">No apps returned.</p>';
        let shown;
        if (mode === 'selected') { const ids = (o.appIds || []).map(String); shown = all.filter(a => ids.includes(String(a.id))); if (!shown.length) return '<p class="empty">No apps picked yet. Choose apps in widget settings.</p>'; }
        else if (mode === 'best') shown = [...all].reverse().slice(0, n);
        else if (mode === 'all') shown = all.slice(0, 50);
        else shown = all.slice(0, n);
        const compactView = Boolean(o.compact);
        const rows = await Promise.all(shown.map(async a => {
          if (compactView) return { a, detail: {}, trend: [], loc: null };
          const [detail, trend, loc] = await Promise.all([
            appDetail(a.id, ctx.since).catch(() => ({})),
            zdx(`/apps/${a.id}/score`, { since: ctx.since }).then(points).catch(() => []),
            worstLocationFor(a.id, ctx.since).catch(() => null)
          ]);
          return { a, detail, trend, loc };
        }));
        const head = compactView ? '<th scope="col">App</th><th scope="col">ZDX score</th><th scope="col">Region</th>'
          : '<th scope="col">App</th><th scope="col">ZDX score</th><th scope="col">Trend</th><th scope="col">Most impacted region</th><th scope="col">Most impacted location</th><th scope="col">Poor users</th><th scope="col">Users</th>';
        const body = rows.map(({ a, detail, trend, loc }) => compactView
          ? `<tr><td>${esc(a.name)}</td><td>${chip(a.score)}</td><td>${esc(a.region || '–')}</td></tr>`
          : `<tr><td>${esc(a.name)}</td><td>${chip(a.score)}</td><td>${spark(trend, a.name + ' score trend')}</td>
            <td>${esc(a.region || detail.region || '–')}</td><td>${loc ? `${esc(loc.name)} ${chip(loc.score)}` : '–'}</td>
            <td class="mono">${detail.poor != null ? detail.poor.toLocaleString() : '–'}</td><td class="mono">${(a.users ?? detail.users) != null ? (a.users ?? detail.users).toLocaleString() : '–'}</td></tr>`).join('');
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div><p class="foot">${shown.length} of ${all.length} apps shown.</p>`;
      }
    },
    'app-spotlight': {
      views: TREND_VIEWS,
      group: 'ZDX', label: 'App spotlight', blurb: 'The app with the most issues: score, likely causes and troubleshooting data at a glance.', span: 4, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Spotlight: ${a.name}` : 'App spotlight'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found. Pick another in widget settings.</p>';
        const [detail, trend, pft, dns, avail, worstLoc, alerts] = await Promise.all([
          appDetail(app.id, ctx.since).catch(() => ({})),
          zdx(`/apps/${app.id}/score`, { since: ctx.since }).then(points).catch(() => []),
          metricSeries(app.id, 'pft', ctx.since).catch(() => ({})),
          metricSeries(app.id, 'dns', ctx.since).catch(() => ({})),
          metricSeries(app.id, 'availability', ctx.since).catch(() => ({})),
          worstLocationFor(app.id, ctx.since).catch(() => null),
          ongoingAlerts(ctx.since).then(all => all.filter(x => String(x.appId) === String(app.id) || (x.appName && x.appName === app.name) || x.name.toLowerCase().includes(app.name.toLowerCase().split(' ')[0]))).catch(() => [])
        ]);
        const why = explain({ app, detail, pft, dns, avail, worstLoc, alerts });
        const stat = (label, value) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${value}</span></div>`;
        return `<div class="spot">
          <div class="spot-left">
            <div class="kpi small">${chip(app.score)} <span class="muted">&nbsp;${bucket(app.score).name}</span></div>
            ${lineChart(trend, { min: 0, max: 100, spanHours: ctx.since, label: `${app.name} ZDX score over time`, height: 190, width: 400 })}
          </div>
          <div class="spot-right">
            <h3 class="why-h">Why it's showing up</h3>
            <ul class="why">${why.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
          </div>
        </div>
        <div class="stats">
          ${stat('Page fetch time', pft.latest != null ? `${Math.round(pft.latest).toLocaleString()} ${esc(pft.unit)}` : '–')}
          ${stat('DNS time', dns.latest != null ? `${Math.round(dns.latest)} ${esc(dns.unit)}` : '–')}
          ${stat('Availability', avail.latest != null ? `${avail.latest.toFixed(1)}%` : '–')}
          ${stat('Poor users', detail.poor != null ? detail.poor.toLocaleString() : '–')}
          ${stat('Most impacted region', esc(app.region || detail.region || '–'))}
          ${stat('Worst location', worstLoc ? `${esc(worstLoc.name)} (${round(worstLoc.score)})` : '–')}
        </div>
        <p class="foot">Causes are read from ZDX metrics by simple rules, not ZDX's own root cause analysis.</p>`;
      }
    },
    'app-trend': {
      views: TREND_VIEWS,
      group: 'ZDX', label: 'App score trend', blurb: 'ZDX score over time for one app.', span: 4, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `${a.name}: ZDX score` : 'App score trend'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found. Pick another in widget settings.</p>';
        const pts = points(await zdx(`/apps/${app.id}/score`, { since: ctx.since }));
        return lineChart(pts, { min: 0, max: 100, spanHours: ctx.since, label: `${app.name} ZDX score over time` });
      }
    },
    'app-metric': {
      views: TREND_VIEWS,
      group: 'ZDX', label: 'App metric', blurb: 'Page fetch time, DNS time or availability for one app.', span: 3, options: ['app', 'metric'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return `${a ? a.name + ': ' : ''}${METRIC_LABEL[(w.options && w.options.metric) || 'pft']}`; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found. Pick another in widget settings.</p>';
        const metric = (w.options && w.options.metric) || 'pft';
        const s = await metricSeries(app.id, metric, ctx.since);
        return `<div class="kpi small"><span class="kpi-num">${s.latest == null ? '–' : Math.round(s.latest).toLocaleString()}</span><span class="kpi-unit">${esc(s.unit)}</span></div>
          ${lineChart(s.pts, { spanHours: ctx.since, label: `${app.name} ${METRIC_LABEL[metric]}` })}`;
      }
    },
    'score-by-location': {
      group: 'ZDX', label: 'Score by location', blurb: 'Zscaler locations ranked by ZDX score for one app.', span: 3, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `${a.name} by location` : 'Score by location'; },
      async render(ctx, w) { return groupRanking('location', ctx, w); }
    },
    'score-by-department': {
      group: 'ZDX', label: 'Score by department', blurb: 'Departments ranked by ZDX score for one app.', span: 3, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `${a.name} by department` : 'Score by department'; },
      async render(ctx, w) { return groupRanking('department', ctx, w); }
    },
    'poor-users': {
      group: 'ZDX', label: 'Users with a poor score', blurb: 'Users and devices in the poor band for one app.', span: 3, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Poor scores: ${a.name}` : 'Users with a poor score'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const users = (await poorUsers(app.id, ctx.since)).sort((a, b) => (a.score ?? 99) - (b.score ?? 99));
        if (!users.length) return '<p class="empty">No users in the poor band.</p>';
        return `<div class="table-wrap"><table><thead><tr><th scope="col">User</th><th scope="col">Device</th><th scope="col">Score</th></tr></thead><tbody>
          ${users.slice(0, 10).map(u => `<tr><td>${esc(u.name)}</td><td class="mono">${esc(u.devices.map(d => d.name).join(', ') || '–')}</td><td>${chip(u.score)}</td></tr>`).join('')}
        </tbody></table></div>${users.length > 10 ? `<p class="foot">${plural(users.length, 'user')} in total; showing the lowest 10.</p>` : ''}`;
      }
    },
    'device-health': {
      group: 'ZDX', label: 'Device health', blurb: 'CPU, memory and Wi-Fi signal for devices with a poor score on one app.', span: 4, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Device health: ${a.name} poor scores` : 'Device health'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const devs = await poorDevices(app.id, ctx.since, 8);
        if (!devs.length) return '<p class="empty">No devices in the poor band.</p>';
        const rows = await Promise.all(devs.map(async d => ({ d, h: await deviceHealth(d.id, ctx.since).catch(() => ({})) })));
        const lvl = (v, warn, bad, low) => v == null ? '' : (low ? (v < bad ? 'poor' : v < warn ? 'okay' : 'good') : (v > bad ? 'poor' : v > warn ? 'okay' : 'good'));
        const cell = (v, unit, cls) => v == null ? '<td>–</td>' : `<td><span class="chip ${cls}">${Math.round(v)}${unit}</span></td>`;
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Device</th><th scope="col">User</th><th scope="col">CPU</th><th scope="col">Memory</th><th scope="col">Wi-Fi signal</th></tr></thead><tbody>
          ${rows.map(({ d, h }) => `<tr><td class="mono">${esc(d.name)}</td><td>${esc(d.user)}</td>${cell(h.cpu, '%', lvl(h.cpu, 70, 85))}${cell(h.mem, '%', lvl(h.mem, 80, 90))}${cell(h.wifi, ' dBm', lvl(h.wifi, -67, -75, true))}</tr>`).join('')}
        </tbody></table></div><p class="foot">Latest reading in the last 24 hours. Wi-Fi below −67 dBm is weak; below −75 dBm is poor.</p>`;
      }
    },
    'device-events': {
      group: 'ZDX', label: 'Device events', blurb: 'Recent hardware, software, network and Zscaler events on devices with a poor score.', span: 2, options: ['app'],
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const devs = await poorDevices(app.id, ctx.since, 6);
        const evs = (await Promise.all(devs.map(async d => (await deviceEvents(d.id, ctx.since).catch(() => [])).map(e => ({ ...e, device: d.name }))))).flat()
          .sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 10);
        if (!devs.length) return '<p class="empty">No poor-scoring devices for this app in this time range.</p>';
        if (!evs.length) return '<p class="empty">No events on the poor-scoring devices in this time range.</p>';
        return `<ul class="alerts">${evs.map(e => `<li><span class="sev okay"></span><div><strong>${esc(e.text)}</strong><br><span class="muted">${esc(e.device)}${e.category ? ' · ' + esc(e.category) : ''}${e.t ? ' · ' + esc(ago(e.t)) : ''}</span></div></li>`).join('')}</ul>`;
      }
    },
    'alerts': {
      group: 'ZDX', label: 'Ongoing alerts', blurb: 'Alerts that have not ended, filtered by how many devices they affect.', span: 2, options: ['minDevices', 'sort'],
      title: async w => (w.options && Number(w.options.minDevices) > 0) ? `Ongoing alerts (${Number(w.options.minDevices)}+ devices)` : 'Ongoing alerts',
      async render(ctx, w) {
        const min = Number((w.options && w.options.minDevices) || 0);
        const sort = (w.options && w.options.sort) || 'recent';
        const all = await ongoingAlerts(ctx.since);
        const a = all.filter(x => (x.devices ?? 0) >= min)
          .sort((p, q) => sort === 'devices' ? (q.devices || 0) - (p.devices || 0) : (q.started || 0) - (p.started || 0));
        const hidden = all.length - a.length;
        if (!a.length) return `<p class="empty">No ongoing alerts${min ? ` affecting ${plural(min, 'device')} or more` : ''}.</p>`;
        return `<ul class="alerts">${a.slice(0, 8).map(x => `<li><span class="sev ${/crit|high/.test(x.severity) ? 'poor' : 'okay'}"></span><div><strong>${esc(x.name)}</strong><br><span class="muted">${esc(x.type)}${x.devices != null ? ' · ' + esc(plural(x.devices, 'device')) : ''}${x.started ? ' · ' + esc(ago(x.started)) : ''}</span></div></li>`).join('')}</ul>
          ${hidden ? `<p class="foot">${plural(hidden, 'alert')} under ${min} devices hidden.</p>` : ''}`;
      }
    },
    'geo-map': {
      views: SCALE_VIEWS,
      group: 'ZDX', label: 'User geography map', blurb: 'Where users connect from, shaded by ZDX score for one app (world or US states).', span: 4, options: ['app', 'level'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Where users connect from: ${a.name}` : 'User geography map'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const geo = await geoScores(app.id, ctx.since, (w.options && w.options.level) || 'auto');
        if (!geo.rows.length) return '<p class="empty">No geography data for this app.</p>';
        const map = await choropleth(geo).catch(() => '');
        const worst = [...geo.rows].sort((a, b) => a.score - b.score).slice(0, 5).map(r => ({ label: r.name, value: r.score, cls: bucket(r.score).cls, html: chip(r.score) }));
        return `${map || '<p class="foot">Map outlines could not load. Showing the list only.</p>'}
          <div class="geo-list"><p class="why-h">Lowest-scoring ${geo.level === 'state' ? 'states' : 'countries'}</p>${bars(worst, { max: 100 })}</div>
          <p class="foot">${geo.rows.length} ${geo.level === 'state' ? 'states' : 'countries'} with users${geo.capped ? ' (first 25)' : ''}. ZDX reports geography by name, not coordinates.</p>`;
      }
    },
    'zscaler-dcs': {
      group: 'ZDX', label: 'Zscaler data centers in use', blurb: 'Which Zscaler data centers a sample of devices reach, with latency to and from each.', span: 3, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Zscaler data centers: ${a.name} traffic` : 'Zscaler data centers in use'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const s = await pathSample(app.id, ctx.since);
        if (!s.paths.length) return '<p class="empty">No cloud path data for this app. It may have no cloud path probe.</p>';
        const by = {};
        s.paths.forEach(p => { const k = p.dc || 'Unknown'; (by[k] = by[k] || { n: 0, to: 0, from: 0 }); by[k].n++; by[k].to += p.toDc; by[k].from += p.dcToApp; });
        const rows = Object.entries(by).sort((a, b) => b[1].n - a[1].n);
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Data center</th><th scope="col">Devices</th><th scope="col">Device to DC</th><th scope="col">DC to app</th></tr></thead><tbody>
          ${rows.map(([name, v]) => `<tr><td>${esc(name.replace(/^Zscaler\s*\(?|\)$/g, '') || name)}</td><td class="mono">${v.n}</td><td class="mono">${Math.round(v.to / v.n)} ms</td><td class="mono">${Math.round(v.from / v.n)} ms</td></tr>`).join('')}
        </tbody></table></div><p class="foot">Sample of ${plural(s.paths.length, 'device')} from the latest cloud path probe, not every device.</p>`;
      }
    },
    'path-latency': {
      views: CAT_VIEWS,
      group: 'ZDX', label: 'Where latency builds up', blurb: 'Average latency and loss per leg of the path (device to egress, egress to Zscaler, Zscaler to app).', span: 3, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Where latency builds up: ${a.name}` : 'Where latency builds up'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">App not found.</p>';
        const s = await pathSample(app.id, ctx.since);
        if (!s.paths.length) return '<p class="empty">No cloud path data for this app.</p>';
        const avg = k => s.paths.reduce((t, p) => t + (p[k] || 0), 0) / s.paths.length;
        const legs = [['Device to internet', 'lastMile', 'lastMileLoss', 'the device-to-internet leg (Wi-Fi, LAN or last-mile ISP)'], ['Internet to Zscaler', 'egressToDc', 'egressLoss', 'the internet-to-Zscaler leg (ISP and transit)'], ['Zscaler to app', 'dcToApp', 'appLoss', 'the Zscaler-to-app leg']]
          .map(([label, k, l, desc]) => ({ label, desc, value: avg(k), loss: avg(l) }));
        const top = legs.reduce((a, b) => (b.value > a.value ? b : a));
        const slow = s.paths.filter(p => p.lastMile > 50).length;
        return `${bars(legs.map(x => ({ label: x.label, value: x.value, cls: x === top ? 'okay' : '', html: `${Math.round(x.value)} ms${x.loss >= 0.5 ? ` · ${x.loss.toFixed(1)}% loss` : ''}` })))}
          <p class="kpi-sub">Most latency is on <strong>${esc(top.desc)}</strong>.${slow ? ` ${plural(slow, 'device')} ${slow === 1 ? 'has' : 'have'} more than 50 ms before reaching the internet.` : ''}</p>
          <p class="foot">Sample of ${plural(s.paths.length, 'device')}. ISP and BGP detail live in ZDX Network Intelligence, which has no public API.</p>`;
      }
    },
    'alert-history': {
      group: 'ZDX', label: 'Alert history', blurb: 'Alerts started per day over the last 7 or 14 days.', span: 6, options: ['days14'],
      title: async w => `Alerts per day, last ${(w.options && w.options.days) || 14} days`,
      async render(ctx, w) {
        const days = Math.min(14, Number((w.options && w.options.days) || 14));
        const hist = list(await zdx('/alerts/historical', { since: days * 24 }), 'alerts');
        const live = await ongoingAlerts(days * 24).catch(() => []);
        const start = Date.now() - days * 86400000;
        const buckets = Array.from({ length: days }, (_, k) => { const d = new Date(start + (k + 1) * 86400000); return { key: d.toDateString(), label: d.toLocaleDateString([], { month: 'short', day: 'numeric' }), value: 0 }; });
        [...hist, ...live.map(x => ({ started_on: x.started }))].forEach(a => { const t = num(a.started_on ?? a.started); if (!t) return; const b = buckets.find(x => x.key === new Date(t * 1000).toDateString()); if (b) b.value++; });
        const total = buckets.reduce((s, b) => s + b.value, 0);
        return `${columns(buckets, 'Alerts per day', w.span)}<p class="foot">${plural(total, 'alert')} started in ${days} days, including ongoing ones.</p>`;
      }
    },

    // ---------- ZPA (private access health) ----------
    'zpa-connectors': {
      views: SCALE_VIEWS,
      group: 'ZPA', label: 'App Connector health', blurb: 'Connectors up and down by group, how long each has been down, and groups left with one healthy connector.', span: 3, options: [],
      async render() {
        const cs = (await zpa('connectors')).map(zpaNode);
        if (!cs.length) return '<p class="empty">No App Connectors returned.</p>';
        const up = cs.filter(c => c.up).length, down = cs.filter(c => c.enabled && !c.up);
        const groups = {}; cs.forEach(c => { const g = groups[c.group] = groups[c.group] || { up: 0, total: 0 }; g.total++; if (c.up) g.up++; });
        const thin = Object.entries(groups).filter(([, g]) => g.up < 2).sort((a, b) => a[1].up - b[1].up);
        return `<div class="kpi small"><span class="kpi-num">${up}</span><span class="kpi-unit">/${cs.length} up</span></div>
          <p class="kpi-sub">${down.length ? `<span class="chip poor">${down.length} down</span>` : '<span class="chip good">All up</span>'} · ${plural(Object.keys(groups).length, 'group')}</p>
          ${down.length ? `<ul class="alerts">${down.sort((a, b) => (a.downSince || 0) - (b.downSince || 0)).slice(0, 6).map(c => `<li><span class="sev poor"></span><div><strong>${esc(c.name)}</strong><br><span class="muted">${esc(c.group)}${c.downSince ? ' · down ' + esc(ago(c.downSince).replace(' ago', '')) : ''}</span></div></li>`).join('')}</ul>` : ''}
          ${thin.length ? `<p class="why-h" style="margin-top:12px">Groups with fewer than 2 healthy connectors</p>${bars(thin.map(([n, g]) => ({ label: n, value: g.up, cls: g.up === 0 ? 'poor' : 'okay', html: `${g.up} of ${g.total} up` })), { max: Math.max(...thin.map(([, g]) => g.total)) })}` : ''}`;
      }
    },
    'zpa-versions': {
      views: CAT_VIEWS,
      group: 'ZPA', label: 'Connector versions and upgrades', blurb: 'App Connectors behind the expected version, and failed or pending upgrades.', span: 3, options: [],
      async render() {
        const cs = (await zpa('connectors')).map(zpaNode);
        if (!cs.length) return '<p class="empty">No App Connectors returned.</p>';
        const behind = cs.filter(c => c.expected && c.version && c.version !== c.expected);
        const byStatus = {}; cs.forEach(c => { const k = c.upgrade || 'UNKNOWN'; byStatus[k] = (byStatus[k] || 0) + 1; });
        const vers = {}; cs.forEach(c => { vers[c.version || 'unknown'] = (vers[c.version || 'unknown'] || 0) + 1; });
        const stCls = k => /FAIL/.test(k) ? 'poor' : /PEND|PROGRESS|SCHED/.test(k) ? 'okay' : /COMPLETE/.test(k) ? 'good' : '';
        return `<div class="kpi small"><span class="kpi-num">${behind.length}</span><span class="kpi-unit">&nbsp;behind expected version</span></div>
          ${bars(Object.entries(byStatus).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k.toLowerCase().replace(/_/g, ' '), value: n, cls: stCls(k) })))}
          <p class="why-h" style="margin-top:12px">Versions in use</p>${bars(Object.entries(vers).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([v, n]) => ({ label: v, value: n })))}`;
      }
    },
    'zpa-service-edges': {
      group: 'ZPA', label: 'Private Service Edges', blurb: 'Status, version and upgrade state of each ZPA Private Service Edge.', span: 3, options: [],
      async render() {
        const es = (await zpa('serviceEdges')).map(zpaNode);
        if (!es.length) return '<p class="empty">No Private Service Edges in this tenant.</p>';
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Service Edge</th><th scope="col">Group</th><th scope="col">Status</th><th scope="col">Version</th></tr></thead><tbody>
          ${es.sort((a, b) => Number(a.up) - Number(b.up)).map(e => `<tr><td>${esc(e.name)}</td><td>${esc(e.group)}</td><td><span class="chip ${e.up ? 'good' : 'poor'}">${e.up ? 'Up' : 'Down'}</span></td><td class="mono">${esc(e.version || '–')}${e.expected && e.version !== e.expected ? ' <span class="muted">(expected ' + esc(e.expected) + ')</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>`;
      }
    },
    'zpa-certs': {
      group: 'ZPA', label: 'Certificate expiry', blurb: 'ZPA enrollment and web server (Browser Access) certificates expiring soon.', span: 3, options: ['certDays'],
      title: async w => `Certificates expiring within ${(w.options && w.options.days) || 60} days`,
      async render(ctx, w) {
        const days = Number((w.options && w.options.days) || 60);
        const [enr, web] = await Promise.all([zpa('enrollmentCerts').catch(() => []), zpa('webCerts').catch(() => [])]);
        const now = Date.now() / 1000;
        const all = [...enr.map(c => ({ c, kind: 'Enrollment' })), ...web.map(c => ({ c, kind: 'Web server' }))]
          .map(({ c, kind }) => ({ name: c.name || c.cName || c.issuedTo || 'Certificate', kind, to: num(c.validToInEpochSec ?? c.validTo) }))
          .filter(x => x.to);
        const soon = all.filter(x => x.to - now < days * 86400).sort((a, b) => a.to - b.to);
        if (!soon.length) return `<p class="empty">No certificates expire in the next ${days} days (${plural(all.length, 'certificate')} checked).</p>`;
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Certificate</th><th scope="col">Type</th><th scope="col">Expires</th><th scope="col">In</th></tr></thead><tbody>
          ${soon.map(x => { const d = Math.round((x.to - now) / 86400); return `<tr><td>${esc(x.name)}</td><td>${esc(x.kind)}</td><td class="mono">${esc(new Date(x.to * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }))}</td><td><span class="chip ${d < 0 ? 'poor' : d <= 14 ? 'poor' : d <= 30 ? 'okay' : 'good'}">${d < 0 ? 'expired' : d + ' d'}</span></td></tr>`; }).join('')}
        </tbody></table></div><p class="foot">${plural(all.length, 'certificate')} checked.</p>`;
      }
    },
    'zpa-footprint': {
      group: 'ZPA', label: 'Private access footprint', blurb: 'Counts of app segments, segment groups, server groups, connector groups, connectors and Private Service Edges.', span: 2, options: [],
      async render() {
        const [segs, sg, srv, cg, cs, pse] = await Promise.all(['appSegments', 'segmentGroups', 'serverGroups', 'connectorGroups', 'connectors', 'serviceEdges'].map(k => zpa(k).catch(() => null)));
        const n = x => x == null ? '–' : x.length.toLocaleString();
        const enabled = segs ? segs.filter(a => a.enabled !== false && a.enabled !== 'false').length : null;
        const stat = (label, value) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${value}</span></div>`;
        return `<div class="kpi small"><span class="kpi-num">${n(segs)}</span><span class="kpi-unit">&nbsp;app segments</span></div>
          <p class="kpi-sub">${enabled != null ? enabled.toLocaleString() + ' enabled' : ''}</p>
          <div class="stats two">${stat('Segment groups', n(sg))}${stat('Server groups', n(srv))}${stat('Connector groups', n(cg))}${stat('App Connectors', n(cs))}${stat('Private Service Edges', n(pse))}</div>`;
      }
    },
    'zpa-map': {
      group: 'ZPA', label: 'Access map', blurb: 'Interactive map of users, App Connectors, Private Service Edges, where private apps are hosted, and Zscaler data centers, with filters.', span: 6, options: ['app'],
      title: async () => 'Access map',
      async render(ctx, w) {
        const k = `map-${esc(w.id)}`;
        const chk = (layer, label, cls) => `<label class="check"><input type="checkbox" data-layer="${layer}" checked> <span class="mk ${cls}"></span>${label}</label>`;
        return `<div class="map-controls" id="${k}-ctl">
            <fieldset class="layers"><legend class="sr">Layers</legend>
              ${chk('users', 'Users (ZDX score)', 'mk-user')}${chk('connectors', 'App Connectors', 'mk-ac')}${chk('pse', 'Private Service Edges', 'mk-pse')}${chk('apps', 'App hosting sites', 'mk-app')}${chk('dcs', 'Zscaler data centers', 'mk-dc')}
            </fieldset>
            <div class="map-filters">
              <label>Status<select data-filter="status"><option value="all">All</option><option value="down">Down only</option><option value="up">Up only</option></select></label>
              <label>Private app<select data-filter="segment"><option value="">All app segments</option></select></label>
              <label>Connector group<select data-filter="group"><option value="">All groups</option></select></label>
            </div>
          </div>
          <div class="map-canvas" id="${k}" role="region" aria-label="Access map"><p class="loading">Loading map…</p></div>
          <p class="foot" id="${k}-foot"></p>`;
      },
      async mount(body, ctx, w) { return mountAccessMap(body, ctx, w); }
    },
    // ---------- Z-Insights (ZIA analytics) ----------
    'zins-threats': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Threats blocked', blurb: 'Threat categories (malware, phishing and more) over the last 7–30 days.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('threatCategories', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'WEB_TRAFFIC', 'threat_super_categories').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        const total = e.reduce((s, x) => s + (x.value || 0), 0);
        return `<div class="kpi small"><span class="kpi-num">${compact(total)}</span><span class="kpi-unit">&nbsp;threats</span></div>${bars(e.map(x => ({ ...x, cls: 'poor' })))}${zinsFoot(r)}`;
      }
    },
    'zins-web-location': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Web traffic by location', blurb: 'Web transactions per location over the last 7–30 days.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('webByLocation', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'WEB_TRAFFIC', 'location').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-incidents': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Security incidents', blurb: 'Cyber security incidents per day, plus the top categories.', span: 3, options: ['days'],
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 14;
        const [daily, cats] = await Promise.all([zins('incidentsDaily', days), zins('incidentsByCategory', days).catch(() => null)]);
        const d = zinsEntries(daily, 'CYBER_SECURITY', 'incidents').map(x => { const t = num(x.name) ?? Date.parse(x.name); return { t, value: num(x.total) || 0 }; }).filter(x => x.t).sort((a, b) => a.t - b.t)
          .map(x => ({ label: new Date(x.t).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }), value: x.value }));
        const c = cats ? zinsEntries(cats, 'CYBER_SECURITY', 'incidents').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 4) : [];
        if (!d.length && !c.length) return `<p class="empty">No security incidents in this period.</p>${zinsFoot(daily)}`;
        // Some tenants return the category totals but no per-day series; show what there is.
        const chart = d.length ? columns(d, 'Security incidents per day', w.span) : '<p class="foot">Zscaler returned no per-day breakdown for this period; totals by category are below.</p>';
        return `${chart}${c.length ? bars(c.map(x => ({ ...x, cls: 'poor' }))) : ''}${zinsFoot(daily)}`;
      }
    },
    'zins-shadow-it': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      group: 'Z-Insights', label: 'Shadow IT apps', blurb: 'Discovered SaaS apps ranked by risk, with users and data uploaded.', span: 4, options: ['days'],
      async render(ctx, w) {
        const r = await zins('shadowItApps', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'SHADOW_IT', 'apps').sort((a, b) => (num(b.risk_index) || 0) - (num(a.risk_index) || 0) || (num(b.data_uploaded) || 0) - (num(a.data_uploaded) || 0)).slice(0, 8);
        if (!e.length) return `<p class="empty">No discovered apps.</p>${zinsFoot(r)}`;
        const risk = v => { const n = num(v); return `<span class="chip ${n >= 4 ? 'poor' : n >= 3 ? 'okay' : 'good'}">${n ?? '–'}</span>`; };
        return `<div class="table-wrap"><table><thead><tr><th scope="col">App</th><th scope="col">Category</th><th scope="col">Risk</th><th scope="col">Status</th><th scope="col">Users</th><th scope="col">Uploaded</th></tr></thead><tbody>
          ${e.map(x => `<tr><td>${esc(x.application)}</td><td>${esc(x.application_category || '–')}</td><td>${risk(x.risk_index)}</td><td>${esc(x.sanctioned_state || '–')}</td><td class="mono">${compact(num(x.authenticated_users))}</td><td class="mono">${bytes(num(x.data_uploaded))}</td></tr>`).join('')}
        </tbody></table></div><p class="foot">Risk index runs 1 (low) to 5 (high).</p>${zinsFoot(r)}`;
      }
    },
    'zins-casb': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'SaaS security (CASB)', blurb: 'Top sanctioned SaaS apps from the CASB report.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('casbApps', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'SAAS_SECURITY', 'casb_app').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-iot': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'IoT devices', blurb: 'IoT device counts and top device types, including medical devices.', span: 2, options: [],
      async render() {
        const r = await zins('iotStats', 7);
        const s = (r && r.data && r.data.IOT && r.data.IOT.device_stats) || {};
        const e = list(s.entries).map(x => ({ label: x.classifications || x.category, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 5);
        return `<div class="kpi small"><span class="kpi-num">${compact(num(s.iot_devices_count))}</span><span class="kpi-unit">&nbsp;IoT</span></div>
          <p class="kpi-sub">${compact(num(s.devices_count))} devices seen · ${compact(num(s.un_classified_devices_count))} unclassified</p>${bars(e)}`;
      }
    },

    // ---------- Client Connector (ZCC) ----------
    'zcc-fleet': {
      views: CAT_VIEWS,
      group: 'Client Connector', label: 'Client Connector fleet', blurb: 'Enrolled devices by registration state, and registered devices that have stopped checking in.', span: 2, options: [],
      async render() {
        const { devs, capped } = await zccDevices();
        if (!devs.length) return '<p class="empty">No enrolled devices returned.</p>';
        const reg = devs.filter(d => d.registered);
        const stale = reg.filter(d => d.daysSince != null && d.daysSince >= 7).length;
        const by = {}; devs.forEach(d => { by[d.reg] = (by[d.reg] || 0) + 1; });
        const pct = Math.round(100 * reg.length / devs.length);
        return `<div class="kpi small"><span class="kpi-num">${reg.length.toLocaleString()}</span><span class="kpi-unit">&nbsp;registered</span></div>
          <p class="kpi-sub">${pct}% of ${devs.length.toLocaleString()} enrolled${capped ? ' (first 20,000)' : ''} · ${stale ? `<span class="chip okay">${stale.toLocaleString()} silent 7+ days</span>` : '<span class="chip good">all checking in</span>'}</p>
          ${bars(Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, value: n, cls: /^registered$/i.test(k) ? 'good' : /pending|quarantin/i.test(k) ? 'okay' : 'poor' })))}`;
      }
    },
    'zcc-versions': {
      views: CAT_VIEWS,
      group: 'Client Connector', label: 'Client Connector versions', blurb: 'Share of devices on the newest Client Connector version for each OS, and the versions in use.', span: 3, options: [],
      async render() {
        const { devs } = await zccDevices();
        const reg = devs.filter(d => d.registered);
        if (!reg.length) return '<p class="empty">No registered devices returned.</p>';
        const byOs = {}; reg.forEach(d => { (byOs[d.os] = byOs[d.os] || []).push(d); });
        const rows = Object.entries(byOs).sort((a, b) => b[1].length - a[1].length).map(([os, ds]) => {
          const latest = ds.map(d => d.version).filter(Boolean).sort(cmpVer).pop();
          const on = ds.filter(d => d.version === latest).length;
          return { os, n: ds.length, latest, on, pct: Math.round(100 * on / ds.length) };
        });
        const behind = rows.reduce((t, r) => t + r.n - r.on, 0);
        const vers = {}; reg.forEach(d => { const k = `${d.os} ${d.version || 'unknown'}`; vers[k] = (vers[k] || 0) + 1; });
        return `<div class="kpi small"><span class="kpi-num">${behind.toLocaleString()}</span><span class="kpi-unit">&nbsp;behind the newest version</span></div>
          <p class="why-h" style="margin-top:10px">On the newest version, by OS</p>
          ${bars(rows.map(r => ({ label: `${r.os} ${r.latest || ''}`, value: r.pct, cls: r.pct >= 80 ? 'good' : r.pct >= 50 ? 'okay' : 'poor', html: `${r.pct}% of ${r.n.toLocaleString()}` })), { max: 100 })}
          <p class="why-h" style="margin-top:12px">Most common versions</p>${bars(Object.entries(vers).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ label: k, value: n })))}
          <p class="foot">"Newest" is the highest version seen in your fleet for that OS.</p>`;
      }
    },
    'zcc-os': {
      views: CAT_VIEWS,
      group: 'Client Connector', label: 'Operating systems', blurb: 'Registered devices by OS and OS version, from Client Connector.', span: 2, options: [],
      async render() {
        const { devs } = await zccDevices();
        const reg = devs.filter(d => d.registered);
        if (!reg.length) return '<p class="empty">No registered devices returned.</p>';
        const os = {}, ver = {}; reg.forEach(d => { os[d.os] = (os[d.os] || 0) + 1; const v = `${d.osVersion || d.os}`; ver[v] = (ver[v] || 0) + 1; });
        return `${bars(Object.entries(os).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, value: n })))}
          <p class="why-h" style="margin-top:12px">Top OS versions</p>${bars(Object.entries(ver).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ label: k, value: n })))}`;
      }
    },
    'zcc-stale': {
      group: 'Client Connector', label: 'Devices not checking in', blurb: 'Registered devices that have not been seen by Client Connector for a set number of days.', span: 3, options: ['staleDays'],
      title: async w => `Devices silent for ${(w.options && w.options.days) || 7}+ days`,
      async render(ctx, w) {
        const days = Number((w.options && w.options.days) || 7);
        const { devs } = await zccDevices();
        const stale = devs.filter(d => d.registered && d.daysSince != null && d.daysSince >= days).sort((a, b) => b.daysSince - a.daysSince);
        if (!stale.length) return `<p class="empty">Every registered device checked in within ${days} days.</p>`;
        return `<div class="kpi small"><span class="kpi-num">${stale.length.toLocaleString()}</span><span class="kpi-unit">&nbsp;devices</span></div>
          <div class="table-wrap"><table><thead><tr><th scope="col">Device</th><th scope="col">User</th><th scope="col">OS</th><th scope="col">Version</th><th scope="col">Last seen</th></tr></thead><tbody>
          ${stale.slice(0, 8).map(d => `<tr><td class="mono">${esc(d.host)}</td><td>${esc(d.user)}</td><td>${esc(d.os)}</td><td class="mono">${esc(d.version || '–')}</td><td><span class="chip ${d.daysSince >= 30 ? 'poor' : 'okay'}">${d.daysSince} d</span></td></tr>`).join('')}
          </tbody></table></div>${stale.length > 8 ? `<p class="foot">Showing the 8 silent longest of ${stale.length.toLocaleString()}.</p>` : ''}`;
      }
    },
    'zcc-tunnels': {
      views: CAT_VIEWS,
      group: 'Client Connector', label: 'Tunnels and app profiles', blurb: 'Z-Tunnel 1.0 versus 2.0 across the fleet, and which Client Connector app profiles devices get.', span: 2, options: [],
      async render() {
        const { devs } = await zccDevices();
        const reg = devs.filter(d => d.registered);
        if (!reg.length) return '<p class="empty">No registered devices returned.</p>';
        const t = {}, pol = {}; reg.forEach(d => { const k = d.tunnel || 'Unknown'; t[k] = (t[k] || 0) + 1; const p = d.policy || 'Unknown'; pol[p] = (pol[p] || 0) + 1; });
        const t2 = Object.entries(t).filter(([k]) => /2/.test(k)).reduce((s, [, n]) => s + n, 0);
        return `<div class="kpi small"><span class="kpi-num">${Math.round(100 * t2 / reg.length)}%</span><span class="kpi-unit">&nbsp;on Z-Tunnel 2.0</span></div>
          ${bars(Object.entries(t).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, value: n, cls: /1\.0/.test(k) ? 'okay' : '' })))}
          <p class="why-h" style="margin-top:12px">App profiles</p>${bars(Object.entries(pol).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ label: k, value: n })))}`;
      }
    },

    // ---------- ZDX endpoint inventory and calls ----------
    'zdx-software': {
      views: CAT_VIEWS,
      group: 'ZDX', label: 'Software inventory', blurb: 'Most installed software across ZDX devices, or the versions in use for one product you name.', span: 3, options: ['software'],
      title: async w => (w.options && w.options.text) ? `Versions in use: ${w.options.text}` : 'Software inventory',
      async render(ctx, w) {
        const want = String((w.options && w.options.text) || '').trim().toLowerCase();
        const sw = list(await zdx('/inventory/software'), 'software').map(x => ({ key: x.software_key, name: x.software_name || x.name, vendor: x.vendor, group: x.software_group, devices: num(x.device_total ?? x.devices) || 0 }));
        if (!sw.length) return '<p class="empty">No software inventory returned. Software inventory needs a ZDX Advanced plan.</p>';
        if (!want) return `${bars(sw.sort((a, b) => b.devices - a.devices).slice(0, 10).map(x => ({ label: x.name, value: x.devices })))}<p class="foot">Devices with each product installed. Name a product in widget settings to see its versions.</p>`;
        const hit = sw.find(x => String(x.name).toLowerCase().includes(want));
        if (!hit) return `<p class="empty">No software matching "${esc(want)}".</p>`;
        const rows = list(await zdx('/inventory/software/' + encodeURIComponent(hit.key)), 'software', 'devices');
        const vers = {}; rows.forEach(r => { const v = r.software_version || r.version || 'unknown'; vers[v] = (vers[v] || 0) + 1; });
        const sorted = Object.entries(vers).sort((a, b) => cmpVer(b[0], a[0]));
        const newest = sorted.length ? sorted[0][0] : null;
        const onNew = newest ? vers[newest] : 0;
        return `<div class="kpi small"><span class="kpi-num">${sorted.length}</span><span class="kpi-unit">&nbsp;versions</span></div>
          <p class="kpi-sub">${esc(hit.name)} on ${hit.devices.toLocaleString()} devices · ${rows.length ? Math.round(100 * onNew / rows.length) : 0}% on ${esc(newest || '–')}</p>
          ${bars(sorted.slice(0, 6).map(([v, n], i) => ({ label: v + (i === 0 ? ' (newest)' : ''), value: n, cls: i === 0 ? 'good' : '' })))}
          ${rows.length < hit.devices ? `<p class="foot">Versions from the first ${rows.length.toLocaleString()} devices.</p>` : ''}`;
      }
    },
    'zdx-call-quality': {
      group: 'ZDX', label: 'Call quality', blurb: 'Teams or Zoom call quality (latency, jitter, packet loss, MOS) on a sample of devices, worst first.', span: 4, options: ['callApp'],
      title: async (w, ctx) => { const a = await callApp(w, ctx); return a ? `Call quality: ${a.name}` : 'Call quality'; },
      async render(ctx, w) {
        const app = await callApp(w, ctx);
        if (!app) return '<p class="empty">No Teams, Zoom or Webex app is monitored. Pick an app in widget settings.</p>';
        const users = await withDevices(list(await zdx(`/apps/${app.id}/users`, { since: ctx.since }), 'users'), ctx.since);
        const devs = []; const seen = new Set();
        users.forEach(u => list(u.devices).forEach(d => { if (!seen.has(d.id) && devs.length < 10) { seen.add(d.id); devs.push({ id: d.id, name: d.name || `Device ${d.id}`, user: u.name || u.email }); } }));
        const rows = (await Promise.all(devs.map(async d => {
          const meets = list(await zdx(`/devices/${d.id}/apps/${app.id}/call-quality-metrics`, { since: ctx.since }).catch(() => []), 'meetings', 'data');
          return meets.map(m => { const v = {}; list(m.metrics).forEach(x => { const pts = list(x.datapoints).map(p => num(p.value)).filter(n => n != null); if (!pts.length) return; const avg = pts.reduce((s, n) => s + n, 0) / pts.length; const k = /mos/i.test(x.metric) ? 'mos' : /jitter/i.test(x.metric) ? 'jitter' : /loss/i.test(x.metric) ? 'loss' : /latency/i.test(x.metric) ? 'latency' : null; if (k && v[k] == null) v[k] = avg; }); return { ...d, subject: m.meet_subject || 'Meeting', ...v }; });
        }))).flat();
        if (!rows.length) return `<p class="empty">No ${esc(app.name)} calls on the sampled devices in this time range.</p>`;
        const bad = r => (r.mos != null && r.mos < 3.5) || (r.loss != null && r.loss > 2) || (r.jitter != null && r.jitter > 30) || (r.latency != null && r.latency > 150);
        const mosList = rows.map(r => r.mos).filter(v => v != null);
        const mos = mosList.length ? mosList.reduce((s, n) => s + n, 0) / mosList.length : null;
        const poorN = rows.filter(bad).length;
        const c = (v, unit, warn, badv, low) => v == null ? '<td>–</td>' : `<td><span class="chip ${low ? (v < badv ? 'poor' : v < warn ? 'okay' : 'good') : (v > badv ? 'poor' : v > warn ? 'okay' : 'good')}">${v < 10 && unit !== 'ms' ? v.toFixed(1) : Math.round(v)}${unit}</span></td>`;
        rows.sort((a, b) => Number(bad(b)) - Number(bad(a)) || (a.mos ?? 5) - (b.mos ?? 5));
        return `<div class="row-kpis"><div><div class="kpi small"><span class="kpi-num">${mos == null ? '–' : mos.toFixed(1)}</span><span class="kpi-unit">&nbsp;avg MOS</span></div></div>
            <div><div class="kpi small"><span class="kpi-num">${poorN}</span><span class="kpi-unit">/${rows.length} calls degraded</span></div></div></div>
          <div class="table-wrap"><table><thead><tr><th scope="col">Device</th><th scope="col">Meeting</th><th scope="col">Latency</th><th scope="col">Jitter</th><th scope="col">Loss</th><th scope="col">MOS</th></tr></thead><tbody>
          ${rows.slice(0, 8).map(r => `<tr><td class="mono">${esc(r.name)}<br><span class="muted">${esc(r.user || '')}</span></td><td>${esc(r.subject)}</td>${c(r.latency, ' ms', 100, 150)}${c(r.jitter, ' ms', 20, 30)}${c(r.loss, '%', 1, 2)}${c(r.mos, '', 4, 3.5, true)}</tr>`).join('')}
          </tbody></table></div><p class="foot">Inbound averages per call on up to 10 devices. Degraded: MOS under 3.5, loss over 2%, jitter over 30 ms or latency over 150 ms.</p>`;
      }
    },

    // ---------- ZIA configuration ----------
    'zia-activation': {
      group: 'ZIA', label: 'ZIA activation status', blurb: 'Whether ZIA policy changes are saved but not yet activated.', span: 2, options: [],
      async render() {
        const st = String(((await zia('status')).item || {}).status || 'UNKNOWN').toUpperCase();
        const m = { ACTIVE: ['good', 'Active', 'All saved changes are live.'], PENDING: ['okay', 'Pending', 'Saved changes are waiting to be activated.'], INPROGRESS: ['okay', 'Activating', 'Activation is in progress.'] }[st] || ['none', st.toLowerCase(), 'Status not recognised.'];
        return `<div class="big-status"><span class="lamp ${m[0]}" aria-hidden="true"></span><span class="big-status-text">${esc(m[1])}</span></div><p class="kpi-sub">${esc(m[2])}</p>`;
      }
    },
    'zia-locations': {
      views: CAT_VIEWS,
      group: 'ZIA', label: 'ZIA locations', blurb: 'Locations and sub-locations by country, and how many have SSL inspection, authentication and firewall turned on.', span: 3, options: [],
      async render() {
        const locs = list(await zia('locations'), 'list');
        if (!locs.length) return '<p class="empty">No ZIA locations returned.</p>';
        const parents = locs.filter(l => !l.parentId), subs = locs.length - parents.length;
        const pct = f => Math.round(100 * locs.filter(f).length / locs.length);
        const by = {}; parents.forEach(l => { const c = prettyCountry(l.country); by[c] = (by[c] || 0) + 1; });
        const noSsl = locs.filter(l => l.sslScanEnabled === false);
        const stat = (label, v) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val"><span class="chip ${v >= 90 ? 'good' : v >= 60 ? 'okay' : 'poor'}">${v}%</span></span></div>`;
        return `<div class="kpi small"><span class="kpi-num">${parents.length}</span><span class="kpi-unit">&nbsp;locations</span></div>
          <p class="kpi-sub">${plural(subs, 'sub-location')}</p>
          <div class="stats">${stat('SSL inspection', pct(l => l.sslScanEnabled !== false))}${stat('Authentication', pct(l => l.authRequired !== false))}${stat('Firewall', pct(l => l.ofwEnabled !== false))}</div>
          <p class="why-h" style="margin-top:12px">By country</p>${bars(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => ({ label: k, value: n })))}
          ${noSsl.length ? `<p class="foot">No SSL inspection: ${noSsl.slice(0, 4).map(l => esc(l.name)).join(', ')}${noSsl.length > 4 ? ` and ${noSsl.length - 4} more` : ''}.</p>` : ''}`;
      }
    },
    'zia-tunnels': {
      views: CAT_VIEWS,
      group: 'ZIA', label: 'GRE tunnels and data centers', blurb: 'GRE tunnels by primary Zscaler data center, with primary and secondary pairs and static IP count.', span: 3, options: [],
      async render() {
        const [gre, sips] = await Promise.all([zia('greTunnels').then(j => list(j, 'list')), zia('staticIps').then(j => list(j, 'list')).catch(() => null)]);
        if (!gre.length) return '<p class="empty">No GRE tunnels in this tenant.</p>';
        const dc = v => (v && (v.datacenter || v.city || v.virtualIp)) || '–';
        const by = {}; gre.forEach(t => { const k = dc(t.primaryDestVip); by[k] = (by[k] || 0) + 1; });
        return `<div class="row-kpis"><div><div class="kpi small"><span class="kpi-num">${gre.length}</span><span class="kpi-unit">&nbsp;GRE tunnels</span></div></div>${sips ? `<div><div class="kpi small"><span class="kpi-num">${sips.length}</span><span class="kpi-unit">&nbsp;static IPs</span></div></div>` : ''}</div>
          ${bars(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => ({ label: `Primary ${k}`, value: n })))}
          <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th scope="col">Tunnel</th><th scope="col">Primary</th><th scope="col">Secondary</th></tr></thead><tbody>
          ${gre.slice(0, 6).map(t => `<tr><td>${esc(t.comment || t.sourceIp)}<br><span class="muted mono">${esc(t.sourceIp || '')}</span></td><td class="mono">${esc(dc(t.primaryDestVip))}</td><td class="mono">${esc(dc(t.secondaryDestVip))}</td></tr>`).join('')}
          </tbody></table></div><p class="foot">Configuration only: the ZIA API doesn't report whether a tunnel is up.</p>`;
      }
    },
    'zia-sandbox': {
      group: 'ZIA', label: 'Sandbox quota', blurb: 'Cloud Sandbox detonations used against today\'s allowance.', span: 2, options: [],
      async render() {
        const j = await zia('sandboxQuota');
        const q = (list(j, 'list')[0]) || j.item || {};
        const used = num(q.used), allowed = num(q.allowed);
        if (used == null || !allowed) return '<p class="empty">No sandbox quota returned.</p>';
        const pct = Math.round(100 * used / allowed);
        return `${gauge(pct, pct >= 90 ? 'poor' : pct >= 75 ? 'okay' : 'good', `${pct}%`)}<p class="kpi-sub" style="text-align:center">${used.toLocaleString()} of ${allowed.toLocaleString()} used · resets daily</p>`;
      }
    },

    // ---------- ZPA policy and posture ----------
    'zpa-posture': {
      views: CAT_VIEWS,
      group: 'ZPA', label: 'Access policy and posture', blurb: 'Access policy rules (allow, deny, disabled, posture-based), device posture profiles and trusted networks.', span: 3, options: [],
      async render() {
        const [rules, posture, nets] = await Promise.all([zpa('accessRules').catch(() => null), zpa('posture').catch(() => null), zpa('trustedNetworks').catch(() => null)]);
        const stat = (label, value) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${value}</span></div>`;
        const n = x => x == null ? '–' : x.length.toLocaleString();
        const on = rules ? rules.filter(r => String(r.disabled) !== '1' && r.disabled !== true) : null;
        const deny = on ? on.filter(r => /DENY/i.test(r.action || '')).length : '–';
        const usesPosture = on ? on.filter(r => JSON.stringify(r.conditions || []).includes('POSTURE')).length : '–';
        const types = {}; (posture || []).forEach(p => { const t = String(p.postureType || 'OTHER').toLowerCase().replace(/_/g, ' '); types[t] = (types[t] || 0) + 1; });
        return `<div class="kpi small"><span class="kpi-num">${n(on)}</span><span class="kpi-unit">&nbsp;active access rules</span></div>
          <div class="stats">${stat('Deny rules', deny)}${stat('Use posture', usesPosture)}${stat('Disabled', rules && on ? (rules.length - on.length).toLocaleString() : '–')}${stat('Posture profiles', n(posture))}${stat('Trusted networks', n(nets))}${stat('All rules', n(rules))}</div>
          ${posture && posture.length ? `<p class="why-h" style="margin-top:12px">Posture checks by type</p>${bars(Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ label: k, value: v })))}` : ''}`;
      }
    },

    // ---------- Z-Insights firewall ----------
    'zins-firewall': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Zero Trust Firewall', blurb: 'Firewall traffic by action (allow, block, drop) and the busiest network services.', span: 3, options: ['days'],
      title: async w => `Zero Trust Firewall, last ${(w.options && w.options.days) || 7} days`,
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 7;
        const [a, sv] = await Promise.all([zins('firewallActions', days), zins('firewallServices', days).catch(() => null)]);
        const acts = zinsEntries(a, 'ZERO_TRUST_FIREWALL', 'action').map(x => ({ label: x.name, value: num(x.total), cls: /block|drop|reset|deny/i.test(x.name) ? 'poor' : 'good' })).sort((p, q) => q.value - p.value);
        const svc = sv ? zinsEntries(sv, 'ZERO_TRUST_FIREWALL', 'network_service').map(x => ({ label: x.name, value: num(x.total), cls: /rdp|smb|ssh|telnet/i.test(x.name) ? 'okay' : '' })).sort((p, q) => q.value - p.value).slice(0, 6) : [];
        const blocked = acts.filter(x => x.cls === 'poor').reduce((s, x) => s + x.value, 0);
        return `<div class="kpi small"><span class="kpi-num">${compact(blocked)}</span><span class="kpi-unit">&nbsp;sessions stopped</span></div>
          ${bars(acts)}${svc.length ? `<p class="why-h" style="margin-top:12px">Network services</p>${bars(svc)}` : ''}${zinsFoot(a)}`;
      }
    },

    // ---------- Z-Insights: more of the Analytics API ----------
    'zins-web-trend': {
      views: TREND_VIEWS,
      group: 'Z-Insights', label: 'Web traffic trend', blurb: 'Web transactions per day across the organization.', span: 4, options: ['days', 'thresholds'],
      title: async w => `Web transactions per day, last ${(w.options && w.options.days) || 14} days`,
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 14;
        const r = await zins('webTrend', days);
        // Each entry carries one value per day; add the entries up so the line is the daily total.
        const daily = {};
        zinsEntries(r, 'WEB_TRAFFIC', 'no_grouping').forEach(x => {
          const tr = x.trend || {}; let start = Number(tr.trend_start_time) || (r.window && r.window.start) || 0;
          if (start && start < 1e11) start *= 1000;   // seconds or milliseconds, either is accepted
          const step = /hour/i.test(tr.trend_interval || '') ? 3600000 : 86400000;
          list(tr.trend_values).forEach((v, i) => { const t = start + i * step; daily[t] = (daily[t] || 0) + (num(v) || 0); });
        });
        const pts = Object.entries(daily).map(([t, v]) => ({ t: Number(t) / 1000, v })).filter(p => p.t).sort((a, b) => a.t - b.t);
        if (!pts.length) return `<p class="empty">No web traffic returned.</p>${zinsFoot(r)}`;
        const tot = pts.reduce((s, p) => s + p.v, 0);
        return `<div class="kpi small"><span class="kpi-num">${compact(tot)}</span><span class="kpi-unit">&nbsp;transactions</span></div>${lineChart(pts, { spanHours: days * 24, label: 'Web transactions per day', min: 0, width: (w.span || 4) >= 6 ? 1200 : 860 })}${zinsFoot(r)}`;
      }
    },
    'zins-protocols': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Web protocols', blurb: 'Web transactions by protocol: HTTPS, HTTP, SSL, tunnels.', span: 2, options: ['days'],
      async render(ctx, w) {
        const r = await zins('webProtocols', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'WEB_TRAFFIC', 'protocols').map(x => ({ label: x.name, value: num(x.total), cls: /^http$|ftp|tunnel/i.test(x.name) ? 'okay' : '' })).sort((a, b) => b.value - a.value);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-threat-class': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Threat classes', blurb: 'Blocked threats by class: advanced threats, virus and spyware, sandbox, web spam.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('threatClass', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'WEB_TRAFFIC', 'threat_class').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-incidents-location': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Incidents by location', blurb: 'Cyber security incidents grouped by ZIA location.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('incidentsByLocation', (w.options && w.options.days) || 14);
        const e = zinsEntries(r, 'CYBER_SECURITY', 'cyber_security_location').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-incidents-app': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Incidents by app', blurb: 'Cyber security incidents grouped by application, with AI apps flagged.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('incidentsByApp', (w.options && w.options.days) || 14);
        const e = zinsEntries(r, 'CYBER_SECURITY', 'incidents').map(x => ({ label: x.name + (isAiApp(x.name) ? ' (AI)' : ''), value: num(x.total), cls: isAiApp(x.name) ? 'okay' : '' })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-firewall-location': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Firewall by location', blurb: 'Zero Trust Firewall sessions grouped by location.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('firewallByLocation', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'ZERO_TRUST_FIREWALL', 'location_firewall').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 8);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-shadow-summary': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Shadow IT summary', blurb: 'How many cloud apps are in use, how much data they move, and apps per category.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('shadowItSummary', (w.options && w.options.days) || 7);
        const s = (r && r.data && r.data.SHADOW_IT && r.data.SHADOW_IT.shadow_it_summary) || {};
        const cats = list(s.group_by_app_cat_for_app, 'entries').map(x => ({ label: x.name, value: num(x.total), cls: /generative|\bai\b/i.test(x.name) ? 'okay' : '' })).sort((a, b) => b.value - a.value).slice(0, 8);
        const stat = (label, v, cls) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${cls ? `<span class="chip ${cls}">${compact(num(v))}</span>` : compact(num(v))}</span></div>`;
        const size = (label, v) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${esc(bytes(num(v)))}</span></div>`;
        return `<div class="stats">${stat('Apps in use', s.total_apps)}${size('Uploaded', s.total_upload_bytes)}${size('Downloaded', s.total_download_bytes)}</div>
          <p class="why-h" style="margin-top:12px">Apps per category</p>${bars(cats)}${zinsFoot(r)}`;
      }
    },

    // ---------- Risk360 (Risk domain of the Analytics API) ----------
    'risk-score': {
      group: 'Risk360', label: 'Risk360 score', blurb: 'Latest organization risk score (0–100, lower is better) against the industry peer score.', span: 2, options: ['days'], views: ['gauge', 'number'],
      async render(ctx, w) {
        const h = await riskHistory((w.options && w.options.days) || 30);
        if (h.problem) return h.problem;
        const last = arr => arr.length ? arr[arr.length - 1].v : null;
        const sc = last(h.org), peer = last(h.peer);
        if (sc == null) return '<p class="empty">No Risk360 score returned for this period.</p>';
        const sev = riskSev(sc), view = (w.options && w.options.view) || 'gauge';
        const diff = peer != null ? Math.round(sc - peer) : null;
        const sub = `<p class="kpi-sub"${view === 'gauge' ? ' style="text-align:center"' : ''}><span class="chip ${sev.cls}">${sev.name}</span> ${diff == null ? '' : diff <= 0 ? `${-diff} better than peers (${Math.round(peer)})` : `${diff} worse than peers (${Math.round(peer)})`}</p>`;
        return view === 'gauge' ? `${gauge(sc, sev.cls, String(Math.round(sc)))}${sub}` : `<div class="kpi"><span class="kpi-num">${Math.round(sc)}</span><span class="kpi-unit">/100</span></div>${sub}`;
      }
    },
    'risk-stages': {
      views: SCALE_VIEWS,
      group: 'Risk360', label: 'Risk by factor group', blurb: 'Risk360 score for each factor group, such as the four attack stages.', span: 3, options: [],
      async render() {
        const r = await zins('riskFactors', 7);
        const p = riskProblem(r); if (p) return p;
        const g = list(((r.data || {}).RISK || {}).factor_scores && r.data.RISK.factor_scores.factor_groups).map(x => ({ label: x.grp_name || x.name, value: num(x.score) })).filter(x => x.label && x.value != null).sort((a, b) => b.value - a.value);
        if (!g.length) return '<p class="empty">No Risk360 factor group scores returned.</p>';
        return `${bars(g.map(x => ({ ...x, cls: riskSev(x.value).cls, html: `${Math.round(x.value)} · ${riskSev(x.value).name}` })), { max: 100 })}<p class="foot">Scores for ${esc(new Date(r.window.end - 86400000).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }))}. 0–25 low · 26–50 medium · 51–75 high · 76–100 critical.</p>`;
      }
    },
    'risk-trend': {
      views: TREND_VIEWS,
      group: 'Risk360', label: 'Risk score trend', blurb: 'How the Risk360 score has moved over time, with the latest peer score.', span: 3, options: ['days', 'thresholds'],
      title: async w => `Risk360 score, last ${(w.options && w.options.days) || 90} days`,
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 90;
        const h = await riskHistory(days);
        if (h.problem) return h.problem;
        const peer = h.peer.length ? Math.round(h.peer[h.peer.length - 1].v) : null;
        return `${lineChart(h.org, { min: 0, max: 100, unit: '', spanHours: days * 24, label: 'Risk360 score over time', warn: 50, crit: 75, lowerIsWorse: false })}${peer != null ? `<p class="foot">Industry peer score: ${peer}. Lower is better.</p>` : ''}`;
      }
    },
    'risk-factors': {
      group: 'Risk360', label: 'Risk factor groups', blurb: 'Risk360 factor groups ranked by score, with severity, for the latest scored day.', span: 4, options: [],
      async render() {
        const r = await zins('riskFactors', 7);
        const p = riskProblem(r); if (p) return p;
        const g = list(((r.data || {}).RISK || {}).factor_scores && r.data.RISK.factor_scores.factor_groups).filter(x => num(x.score) != null).sort((a, b) => num(b.score) - num(a.score));
        if (!g.length) return '<p class="empty">No Risk360 factor scores returned.</p>';
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Factor group</th><th scope="col">Score</th><th scope="col">Severity</th></tr></thead><tbody>
          ${g.map(x => { const s = riskSev(num(x.score)); return `<tr><td>${esc(x.grp_name || x.name)}</td><td class="mono">${Math.round(num(x.score))}</td><td><span class="chip ${s.cls}">${s.name}</span></td></tr>`; }).join('')}</tbody></table></div>
          <p class="foot">Individual factor names aren't in the public API yet; open the Risk360 portal for factor-level detail.</p>`;
      }
    },

    // ---------- AI security ----------
    'genai-usage': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      group: 'AI security', label: 'Generative AI usage', blurb: 'GenAI apps in use, who uses them, how much data goes up, and security incidents on them.', span: 4, options: ['days'],
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 7;
        const [r, inc] = await Promise.all([zins('shadowItApps', days), zins('incidentsByApp', days).catch(() => null)]);
        const ai = zinsEntries(r, 'SHADOW_IT', 'apps').filter(x => isAiApp(x.application, x.application_category));
        const up = ai.reduce((s, x) => s + (num(x.data_uploaded) || 0), 0);
        const users = ai.reduce((s, x) => s + (num(x.authenticated_users) || 0), 0);
        const uns = ai.filter(x => !/^sanctioned$/i.test(x.sanctioned_state || ''));
        const aiInc = inc ? zinsEntries(inc, 'CYBER_SECURITY', 'incidents').filter(x => isAiApp(x.name)).reduce((s, x) => s + (num(x.total) || 0), 0) : null;
        const stat = (label, v) => `<div class="stat"><span class="stat-label">${esc(label)}</span><span class="stat-val">${v}</span></div>`;
        const risk = v => { const n = num(v); return `<span class="chip ${n >= 4 ? 'poor' : n >= 3 ? 'okay' : 'good'}">${n ?? '–'}</span>`; };
        return `${PHI_WARNING}
          <div class="stats">${stat('GenAI apps', ai.length)}${stat('Unsanctioned', uns.length ? `<span class="chip okay">${uns.length}</span>` : '0')}${stat('Users (sum per app)', compact(users))}${stat('Data uploaded', bytes(up))}${stat('Incidents on AI apps', aiInc == null ? '–' : aiInc)}</div>
          ${ai.length ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th scope="col">App</th><th scope="col">Status</th><th scope="col">Risk</th><th scope="col">Users</th><th scope="col">Uploaded</th></tr></thead><tbody>
          ${ai.sort((a, b) => (num(b.data_uploaded) || 0) - (num(a.data_uploaded) || 0)).slice(0, 8).map(x => `<tr><td>${esc(x.application)}</td><td>${/^sanctioned$/i.test(x.sanctioned_state || '') ? '<span class="chip good">Sanctioned</span>' : `<span class="chip okay">${esc(x.sanctioned_state || 'Unknown')}</span>`}</td><td>${risk(x.risk_index)}</td><td class="mono">${compact(num(x.authenticated_users))}</td><td class="mono">${bytes(num(x.data_uploaded))}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="empty">No generative AI apps seen in this range.</p>'}${zinsFoot(r)}`;
      }
    },

    // ---------- ZDX troubleshooting extras ----------
    'alert-devices': {
      views: CAT_VIEWS,
      group: 'ZDX', label: 'Devices hit by the top alert', blurb: 'For the ongoing alert touching the most devices: which devices and users, and where they are.', span: 3, options: [],
      title: async (w, ctx) => { const a = (await ongoingAlerts(ctx.since)).sort((p, q) => (q.devices || 0) - (p.devices || 0))[0]; return a ? `Affected by: ${a.name}` : 'Devices hit by the top alert'; },
      async render(ctx) {
        const a = (await ongoingAlerts(ctx.since)).sort((p, q) => (q.devices || 0) - (p.devices || 0))[0];
        if (!a) return '<p class="empty">No ongoing alerts.</p>';
        const devs = list(await zdx(`/alerts/${a.id}/affected_devices`, { since: ctx.since }), 'devices');
        const by = {}; devs.forEach(d => { const k = d.location || d.geo || 'Unknown'; by[k] = (by[k] || 0) + 1; });
        return `<p class="kpi-sub"><span class="chip ${/crit/.test(a.severity) ? 'poor' : 'okay'}">${esc(a.severity || 'alert')}</span> ${plural(a.devices || devs.length, 'device')} · started ${esc(ago(a.started))}</p>
          ${Object.keys(by).length > 1 ? bars(Object.entries(by).sort((p, q) => q[1] - p[1]).map(([k, n]) => ({ label: k, value: n }))) : ''}
          <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th scope="col">Device</th><th scope="col">User</th></tr></thead><tbody>
          ${devs.slice(0, 6).map(d => `<tr><td class="mono">${esc(d.name || d.id)}</td><td>${esc(d.userName || d.userEmail || '–')}</td></tr>`).join('')}</tbody></table></div>
          ${devs.length > 6 ? `<p class="foot">Showing 6 of ${devs.length.toLocaleString()}.</p>` : ''}`;
      }
    },
    'web-probe-devices': {
      group: 'ZDX', label: 'Slowest devices for an app', blurb: 'Web probe page fetch, DNS and server response time on the app\'s poor-scoring devices.', span: 4, options: ['app'],
      title: async (w, ctx) => { const a = await resolveApp(w.options && w.options.appId, ctx.since); return a ? `Slowest devices: ${a.name}` : 'Slowest devices for an app'; },
      async render(ctx, w) {
        const app = await resolveApp(w.options && w.options.appId, ctx.since);
        if (!app) return '<p class="empty">No apps monitored.</p>';
        const users = (await poorUsers(app.id, ctx.since)).slice(0, 8);
        const rows = (await Promise.all(users.flatMap(u => u.devices.slice(0, 1).map(async d => {
          const probes = list(await zdx(`/devices/${d.id}/apps/${app.id}/web-probes`, { since: ctx.since }).catch(() => []), 'probes');
          if (!probes.length) return null;
          const series = await zdx(`/devices/${d.id}/apps/${app.id}/web-probes/${probes[0].id}`, { since: ctx.since }).catch(() => []);
          const get = re => { const m = list(series).find(x => re.test(x.metric || '')); const pts = m ? list(m.datapoints).map(p => ({ t: num(p.timestamp), v: num(p.value) })).filter(p => p.v != null && p.v >= 0) : []; return { pts, avg: pts.length ? pts.reduce((s, p) => s + p.v, 0) / pts.length : null }; };
          return { device: d.name, user: u.name, probe: probes[0].name, pft: get(/pft|page/i), dns: get(/dns/i), srv: get(/server/i) };
        })))).filter(Boolean).sort((a, b) => (b.pft.avg || 0) - (a.pft.avg || 0));
        if (!rows.length) return '<p class="empty">No web probe data on the poor-scoring devices.</p>';
        const ms = (v, warn, bad) => v == null ? '–' : `<span class="chip ${v > bad ? 'poor' : v > warn ? 'okay' : 'good'}">${Math.round(v).toLocaleString()} ms</span>`;
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Device</th><th scope="col">Page fetch</th><th scope="col">DNS</th><th scope="col">Server</th><th scope="col">Trend</th></tr></thead><tbody>
          ${rows.slice(0, 8).map(r => `<tr><td class="mono">${esc(r.device)}<br><span class="muted">${esc(r.user)}</span></td><td>${ms(r.pft.avg, 1000, 2000)}</td><td>${ms(r.dns.avg, 60, 120)}</td><td>${ms(r.srv.avg, 500, 800)}</td><td>${sparkRaw(r.pft.pts, `${r.device} page fetch time`)}</td></tr>`).join('')}
          </tbody></table></div><p class="foot">Averages from the first web probe on each device in this time range.</p>`;
      }
    },
    'deep-traces': {
      group: 'ZDX', label: 'Deep traces', blurb: 'Recent ZDX deep tracing sessions on devices of users with poor scores, and their status.', span: 3, options: [],
      async render(ctx) {
        const worst = (await apps(ctx.since)).filter(a => a.score != null).sort((a, b) => a.score - b.score)[0];
        const devIds = new Set();
        if (worst) (await poorUsers(worst.id, ctx.since)).forEach(u => u.devices.forEach(d => devIds.add(d.id)));
        const traces = (await Promise.all([...devIds].slice(0, 12).map(id => zdx(`/devices/${id}/deeptraces`).catch(() => [])))).flatMap(j => list(j, 'traces'));
        if (!traces.length) return '<p class="empty">No deep traces on these devices. Admins start deep traces in the ZDX portal; Pulse only lists them.</p>';
        return `<div class="table-wrap"><table><thead><tr><th scope="col">Session</th><th scope="col">Device</th><th scope="col">Status</th><th scope="col">Started</th></tr></thead><tbody>
          ${traces.sort((a, b) => (num(b.created_at) || 0) - (num(a.created_at) || 0)).slice(0, 8).map(t => { const d = t.trace_details || {}; const st = String(t.status || '').toLowerCase(); return `<tr><td>${esc(d.session_name || t.trace_id)}<br><span class="muted">${esc(d.app_name || '')}</span></td><td class="mono">${esc(d.device_name || '–')}</td><td><span class="chip ${/complete/.test(st) ? 'good' : /fail|error/.test(st) ? 'poor' : 'okay'}">${esc(st.replace(/_/g, ' ') || '–')}</span></td><td>${t.created_at ? esc(ago(num(t.created_at))) : '–'}</td></tr>`; }).join('')}
          </tbody></table></div>`;
      }
    },
    'score-heatmap': {
      group: 'ZDX', label: 'App × location heatmap', blurb: 'ZDX score for each busy app at each location, coloured good, okay or poor.', span: 6, options: [], views: ['heatmap', 'table'],
      async render(ctx, w) {
        const locs = list(await zdx('/administration/locations'), 'locations').slice(0, 8);
        const top = (await apps(ctx.since)).filter(a => a.score != null).sort((a, b) => (b.users || 0) - (a.users || 0)).slice(0, 8);
        if (!locs.length || !top.length) return '<p class="empty">Needs ZDX locations and app scores.</p>';
        const perLoc = await Promise.all(locs.map(l => zdx('/apps', { since: ctx.since, location_id: l.id }).then(j => list(j, 'apps')).catch(() => [])));
        const cell = (app, k) => { const hit = perLoc[k].find(x => String(x.id) === String(app.id)); return hit ? num(hit.score) : null; };
        if ((w.options && w.options.view) === 'table') {
          return `<div class="table-wrap"><table><thead><tr><th scope="col">App</th>${locs.map(l => `<th scope="col">${esc(l.name)}</th>`).join('')}</tr></thead><tbody>${top.map(a => `<tr><td>${esc(a.name)}</td>${locs.map((l, k) => `<td>${chip(cell(a, k))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        }
        return `<div class="heatmap" style="grid-template-columns: minmax(120px, 1.4fr) repeat(${locs.length}, minmax(56px, 1fr))" role="table" aria-label="ZDX score by app and location">
          <div class="hm-corner" role="columnheader"></div>${locs.map(l => `<div class="hm-col" role="columnheader">${esc(l.name)}</div>`).join('')}
          ${top.map(a => `<div class="hm-row" role="rowheader">${esc(a.name)}</div>${locs.map((l, k) => { const v = cell(a, k); const b = bucket(v); return `<div class="hm-cell ${b.cls}" role="cell" title="${esc(a.name)} at ${esc(l.name)}: ${v == null ? 'no data' : Math.round(v)}">${v == null ? '–' : Math.round(v)}</div>`; }).join('')}`).join('')}
        </div><p class="foot">Busiest ${top.length} apps × first ${locs.length} ZDX locations. Good 66+ · okay 34–65 · poor under 34.</p>`;
      }
    },

    // ---------- Cloud Application (Analytics API CLOUD_APPLICATION domain) ----------
    'cloud-app-traffic': {
      periods: [7, 14],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Cloud application traffic', blurb: 'Busiest cloud applications by transactions or bytes, coloured by whether Shadow IT marks them sanctioned. AI apps are flagged.', span: 4, options: ['days', 'unit'], defaultView: 'treemap',
      title: async w => `Cloud applications by ${(w.options && w.options.unit) === 'bytes' ? 'bytes' : 'transactions'}, last ${(w.options && w.options.days) || 7} days`,
      async render(ctx, w) {
        const days = (w.options && w.options.days) || 7, bytesMode = (w.options && w.options.unit) === 'bytes';
        const [r, sit] = await Promise.all([zins(bytesMode ? 'cloudAppBytes' : 'cloudAppTraffic', days), zins('shadowItApps', days).catch(() => null)]);
        const status = {};
        if (sit) zinsEntries(sit, 'SHADOW_IT', 'apps').forEach(x => { status[String(x.application).toLowerCase()] = /^sanctioned$/i.test(x.sanctioned_state || '') ? 'good' : 'okay'; });
        const all = zinsEntries(r, 'CLOUD_APPLICATION', 'cloud_application_traffic').map(x => ({ name: x.name || x.application || x.app_name, v: num(x.total ?? x.transactions ?? x.total_bytes) })).filter(x => x.name && x.v != null).sort((a, b) => b.v - a.v);
        if (!all.length) return `<p class="empty">No cloud application traffic returned.</p>${zinsFoot(r)}`;
        const tot = all.reduce((s, x) => s + x.v, 0), top = all.slice(0, 12);
        const fmt = v => bytesMode ? bytes(v) : compact(v);
        const items = top.map(x => ({ label: x.name + (isAiApp(x.name) ? ' (AI)' : ''), value: x.v, cls: status[x.name.toLowerCase()] === 'okay' ? 'okay' : '', html: esc(fmt(x.v)) }));
        const rest = tot - top.reduce((s, x) => s + x.v, 0);
        if (rest > 0 && all.length > 12) items.push({ label: `Other (${all.length - 12} apps)`, value: rest, html: esc(fmt(rest)) });
        const unsanct = top.filter(x => status[x.name.toLowerCase()] === 'okay');
        return `<div class="row-kpis"><div><div class="kpi small"><span class="kpi-num">${fmt(tot)}</span><span class="kpi-unit">&nbsp;${bytesMode ? 'total' : 'transactions'}</span></div></div>
            <div><div class="kpi small"><span class="kpi-num">${Math.round(100 * top[0].v / tot)}%</span><span class="kpi-unit">&nbsp;${esc(top[0].name)}</span></div></div>
            <div><div class="kpi small"><span class="kpi-num">${all.length}</span><span class="kpi-unit">&nbsp;apps</span></div></div></div>
          ${bars(items, { fmt })}
          <p class="foot">${sit ? `Amber: not sanctioned in Shadow IT${unsanct.length ? ` (${unsanct.map(x => esc(x.name)).join(', ')})` : ''}.` : 'Turn on Shadow IT data to colour unsanctioned apps.'}</p>${zinsFoot(r)}`;
      }
    },
    'zins-url-categories': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Top URL categories', blurb: 'Web transactions by URL category.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('topUrlCategory', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'WEB_TRAFFIC', 'top_url_category').map(x => ({ label: x.name, value: num(x.total) })).sort((a, b) => b.value - a.value).slice(0, 10);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-firewall-rules': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Firewall rule hits', blurb: 'Zero Trust Firewall rules with the most hits. Block rules show red.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('firewallRuleHits', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'ZERO_TRUST_FIREWALL', 'firewall_rule_policy_hits').map(x => ({ label: x.name, value: num(x.total), cls: /block|deny|drop/i.test(x.name) ? 'poor' : '' })).sort((a, b) => b.value - a.value).slice(0, 10);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'zins-network-apps': {
      views: CAT_VIEWS,
      group: 'Z-Insights', label: 'Network applications', blurb: 'Applications the firewall sees on the network, including clinical protocols such as DICOM and HL7.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('networkApps', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'ZERO_TRUST_FIREWALL', 'network_applications').map(x => ({ label: x.name, value: num(x.total), cls: /rdp|smb|telnet|ssh/i.test(x.name) ? 'okay' : '' })).sort((a, b) => b.value - a.value).slice(0, 10);
        return `${bars(e)}${zinsFoot(r)}`;
      }
    },
    'genai-sensitive': {
      periods: [1, 7],   // the only periods the Analytics API accepts for this report
      views: CAT_VIEWS,
      group: 'AI security', label: 'Sensitive data sent to AI apps', blurb: 'How many times DLP matched sensitive data (PHI, PII, source code and the like) going to each generative AI app. Counts only.', span: 3, options: ['days'],
      async render(ctx, w) {
        const r = await zins('genAiSensitive', (w.options && w.options.days) || 7);
        const e = zinsEntries(r, 'GENERATIVE_AI', 'sensitive_data_by_app').map(x => ({ label: x.name, value: num(x.total), cls: 'poor' })).sort((a, b) => b.value - a.value).slice(0, 8);
        const t = e.reduce((s, x) => s + (x.value || 0), 0);
        return `${PHI_WARNING}<div class="kpi small"><span class="kpi-num">${compact(t)}</span><span class="kpi-unit">&nbsp;sensitive-data matches</span></div>${bars(e)}${zinsFoot(r)}`;
      }
    },

    // ---------- ZDX GraphQL (needs ZDX Advanced Plus) ----------
    'zgql-device-health': {
      views: CAT_VIEWS,
      group: 'ZDX GraphQL', tier: 'ZDX ADV+', label: 'Device health across the fleet', blurb: 'ZDX device health score for every device in one call: how many are poor, which part drags the score down, and the worst devices.', span: 4, options: [],
      async render(ctx) {
        const { nodes, total, more } = await gqlDevices('deviceHealth', ctx.since);
        const devs = nodes.map(n => ({ name: val(n.name), user: val(n.user_info && n.user_info.user_name), loc: val(n.user_info && n.user_info.loc_name), s: (Array.isArray(n.score_metrics) ? n.score_metrics[0] : n.score_metrics) || {} })).filter(d => num(d.s.device_health_score) != null);
        if (!devs.length) return '<p class="empty">No device health scores returned.</p>';
        const PARTS = [['cpu_usage_score', 'CPU'], ['memory_usage_score', 'Memory'], ['disk_usage_score', 'Disk'], ['wifi_signal_quality_score', 'Wi-Fi'], ['battery_score', 'Battery'], ['software_issues_score', 'Software issues']];
        const b = { good: 0, okay: 0, poor: 0 }; devs.forEach(d => { b[bucket(num(d.s.device_health_score)).cls]++; });
        const weak = {}; devs.filter(d => num(d.s.device_health_score) < 66).forEach(d => { const lo = PARTS.map(([k, l]) => [l, num(d.s[k])]).filter(x => x[1] != null).sort((p, q) => p[1] - q[1])[0]; if (lo) weak[lo[0]] = (weak[lo[0]] || 0) + 1; });
        const worst = devs.sort((p, q) => num(p.s.device_health_score) - num(q.s.device_health_score)).slice(0, 6);
        return `<div class="row-kpis"><div><div class="kpi small"><span class="kpi-num">${b.poor}</span><span class="kpi-unit">&nbsp;poor</span></div></div><div><div class="kpi small"><span class="kpi-num">${b.okay}</span><span class="kpi-unit">&nbsp;okay</span></div></div><div><div class="kpi small"><span class="kpi-num">${b.good}</span><span class="kpi-unit">&nbsp;good</span></div></div></div>
          ${Object.keys(weak).length ? `<p class="why-h">What drags poor and okay devices down</p>${bars(Object.entries(weak).sort((p, q) => q[1] - p[1]).map(([k, n]) => ({ label: k, value: n })))}` : ''}
          <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th scope="col">Device</th><th scope="col">Health</th>${PARTS.map(([, l]) => `<th scope="col">${esc(l)}</th>`).join('')}</tr></thead><tbody>
          ${worst.map(d => `<tr><td class="mono">${esc(d.name)}<br><span class="muted">${esc(d.user)}${d.loc ? ' · ' + esc(d.loc) : ''}</span></td><td>${chip(num(d.s.device_health_score))}</td>${PARTS.map(([k]) => `<td>${chip(num(d.s[k]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
          <p class="foot">${devs.length.toLocaleString()} devices${more ? ` (first page of ${total.toLocaleString()})` : ''}, last ${gqlHours(ctx.since)} h. ZDX GraphQL · ZDX Advanced Plus.</p>`;
      }
    },
    'zgql-service-state': {
      views: CAT_VIEWS,
      group: 'ZDX GraphQL', tier: 'ZDX ADV+', label: 'Client Connector service state', blurb: 'ZIA and ZPA service state on every device (on, connecting, error states), tunnel type and trusted network mode.', span: 4, options: [],
      async render(ctx) {
        const { nodes, total, more } = await gqlDevices('serviceState', ctx.since);
        if (!nodes.length) return '<p class="empty">No devices returned.</p>';
        const count = k => { const m = {}; nodes.forEach(n => { const v = String((n.profile || {})[k] || 'UNKNOWN'); m[v] = (m[v] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
        const cls = v => /ERROR|FAIL|UNTRUSTED/.test(v) ? 'poor' : /OFF|CONNECTING|NONE|UNKNOWN|1_0/.test(v) ? 'okay' : '';
        const pretty = v => v.toLowerCase().replace(/_/g, ' ').replace(/\b(zpa|zia|dtls|tls|vpn)\b/g, m => m.toUpperCase());
        const errs = nodes.filter(n => /ERROR/.test(String((n.profile || {}).zia_state)) || /ERROR/.test(String((n.profile || {}).zpa_state)));
        const block = (title, k) => `<div><p class="why-h">${esc(title)}</p>${bars(count(k).slice(0, 6).map(([v, n]) => ({ label: pretty(v), value: n, cls: cls(v) })))}</div>`;
        return `<div class="kpi small"><span class="kpi-num">${errs.length}</span><span class="kpi-unit">&nbsp;devices in an error state</span></div>
          <div class="two-col">${block('ZIA state', 'zia_state')}${block('ZPA state', 'zpa_state')}${block('Tunnel', 'tunnel_type')}${block('Network mode', 'network_type')}</div>
          ${errs.length ? `<p class="foot">In error: ${errs.slice(0, 6).map(n => esc(val(n.name))).join(', ')}${errs.length > 6 ? ` and ${errs.length - 6} more` : ''}.</p>` : ''}
          <p class="foot">${nodes.length.toLocaleString()} devices${more ? ` (first page of ${total.toLocaleString()})` : ''}. ZDX GraphQL · ZDX Advanced Plus.</p>`;
      }
    },
    'zgql-wifi': {
      views: CAT_VIEWS,
      group: 'ZDX GraphQL', tier: 'ZDX ADV+', label: 'Wi-Fi quality across the fleet', blurb: 'Wi-Fi signal quality and retransmits on every device, and the worst devices with their location.', span: 3, options: [],
      async render(ctx) {
        const { nodes } = await gqlDevices('wifi', ctx.since);
        const devs = nodes.map(n => { const m = list(n.wifi_metrics)[0] || (n.wifi_metrics && !Array.isArray(n.wifi_metrics) ? n.wifi_metrics : null); return m ? { name: val(n.name), user: val(n.user_info && n.user_info.user_name), loc: val(n.user_info && n.user_info.loc_name), q: num(m.signal_quality && m.signal_quality.avg), rx: num(m.rxmit_pct && m.rxmit_pct.avg) } : null; }).filter(d => d && d.q != null);
        if (!devs.length) return '<p class="empty">No Wi-Fi data (devices may be on wired networks).</p>';
        const bands = [['Strong (75+)', d => d.q >= 75, 'good'], ['Fair (50–74)', d => d.q >= 50 && d.q < 75, 'okay'], ['Weak (under 50)', d => d.q < 50, 'poor']];
        const worst = devs.sort((a, b) => a.q - b.q).slice(0, 5);
        const byLoc = {}; devs.filter(d => d.q < 50).forEach(d => { byLoc[d.loc || 'Unknown'] = (byLoc[d.loc || 'Unknown'] || 0) + 1; });
        return `${bars(bands.map(([l, f, c]) => ({ label: l, value: devs.filter(f).length, cls: c })))}
          ${Object.keys(byLoc).length ? `<p class="why-h" style="margin-top:10px">Weak Wi-Fi by location</p>${bars(Object.entries(byLoc).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: k, value: n, cls: 'poor' })))}` : ''}
          <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th scope="col">Device</th><th scope="col">Signal</th><th scope="col">Retransmits</th></tr></thead><tbody>
          ${worst.map(d => `<tr><td class="mono">${esc(d.name)}<br><span class="muted">${esc(d.loc || '')}</span></td><td><span class="chip ${d.q < 50 ? 'poor' : d.q < 75 ? 'okay' : 'good'}">${Math.round(d.q)}</span></td><td class="mono">${d.rx == null ? '–' : d.rx.toFixed(1) + '%'}</td></tr>`).join('')}</tbody></table></div>
          <p class="foot">ZDX GraphQL · ZDX Advanced Plus.</p>`;
      }
    },
    'zgql-crashes': {
      views: CAT_VIEWS,
      group: 'ZDX GraphQL', tier: 'ZDX ADV+', label: 'Crashes and hangs', blurb: 'Blue screens, unexpected shutdowns, app hangs and app errors across all devices in the last 2 hours, with the apps and devices hit most.', span: 3, options: [],
      async render(ctx) {
        const j = await zdxgql('crashEvents', gqlHours(ctx.since));
        const hrs = (j && j.window && j.window.hours) || gqlHours(ctx.since);   // the API caps event queries at 2 hours
        const span = hrs === 1 ? 'hour' : `${hrs} hours`;
        const c = (j && j.data && j.data.ZDX && j.data.ZDX.device_events) || {};
        const ev = list(c.edges).map(e => e.node || e).filter(Boolean);
        if (!ev.length) return `<p class="empty">No crashes or hangs in the last ${span}.</p>`;
        const LABEL = { sys_os_bsod: 'Blue screen', sys_application_hang: 'App hang', sys_os_unexpected_shutdown: 'Unexpected shutdown', sys_os_rebooted_after_crash: 'Rebooted after crash', sys_other_application_error: 'App error' };
        const by = {}, apps = {}, devs = {};
        ev.forEach(e => { by[e.event_id] = (by[e.event_id] || 0) + 1; const ctxj = typeof e.context === 'string' ? (() => { try { return JSON.parse(e.context); } catch { return null; } })() : e.context; if (ctxj && ctxj.name) apps[ctxj.name] = (apps[ctxj.name] || 0) + 1; devs[e.device_name || e.device_id] = (devs[e.device_name || e.device_id] || 0) + 1; });
        return `<div class="kpi small"><span class="kpi-num">${(num(c.total_count) || ev.length).toLocaleString()}</span><span class="kpi-unit">&nbsp;events, last ${span}</span></div>
          ${bars(Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ label: LABEL[k] || k, value: n, cls: /bsod|crash|unexpected/.test(k) ? 'poor' : 'okay' })))}
          ${Object.keys(apps).length ? `<p class="why-h" style="margin-top:10px">Apps that hang or crash most</p>${bars(Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ label: k, value: n })))}` : ''}
          <p class="foot">Most affected: ${Object.entries(devs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${esc(k)} (${n})`).join(', ')}. ZDX GraphQL · ZDX Advanced Plus.</p>`;
      }
    },

    // ---------- NOC ----------
    'noc-status': {
      group: 'NOC', label: 'NOC status board', blurb: 'One red, amber or green light per health check across ZDX, ZPA, Client Connector, ZIA and Z-Insights.', span: 6, options: [],
      title: async () => 'Status board',
      async render(ctx) {
        const results = await Promise.all(NOC_CHECKS.map(c => c.run(ctx).then(r => ({ ...c, ...r }), e => ({ ...c, level: 'none', value: '–', sub: e.status === 403 ? 'switched off' : e.status === 400 ? 'not set up' : 'no data' }))));
        const count = l => results.filter(r => r.level === l).length;
        const worst = count('poor') ? 'poor' : count('okay') ? 'okay' : 'good';
        return `<p class="noc-summary"><span class="lamp ${worst}" aria-hidden="true"></span>${count('poor')} critical · ${count('okay')} warning · ${count('good')} healthy${count('none') ? ` · ${count('none')} not reporting` : ''}</p>
          <ul class="noc-grid">${results.map(r => `<li class="noc-tile ${r.level}"><span class="noc-prod">${esc(r.product)}</span><span class="noc-val">${esc(r.value)}${r.unit ? `<small>${esc(r.unit)}</small>` : ''}</span><span class="noc-label">${esc(r.label)}</span><span class="noc-sub">${esc(r.sub || '')}</span></li>`).join('')}</ul>`;
      }
    },

    'note': {
      group: 'Other', label: 'Note', blurb: 'A heading and text you write, for context on a screen.', span: 6, options: ['note'],
      title: async w => (w.options && w.options.title) || 'Note',
      async render(ctx, w) {
        const text = (w.options && w.options.text) || '';
        return text.trim() ? `<p class="note">${esc(text)}</p>` : '<p class="empty">This note is empty. Add text in its settings (Customize, then ⚙).</p>';
      }
    }
  };

  async function groupRanking(kind, ctx, w) {
    const app = await resolveApp(w.options && w.options.appId, ctx.since);
    if (!app) return '<p class="empty">App not found. Pick another in widget settings.</p>';
    const { rows, capped } = await scoresBy(kind, ctx.since);
    const items = rows.map(r => ({ name: r.group.name, a: r.apps.find(x => String(x.id) === String(app.id)) }))
      .filter(x => x.a && x.a.score != null).sort((p, q) => p.a.score - q.a.score).slice(0, 10)
      .map(x => ({ label: x.name, value: x.a.score, cls: bucket(x.a.score).cls, html: chip(x.a.score) }));
    if (!items.length) return `<p class="empty">No ${kind} data for ${esc(app.name)}.</p>`;
    return `${bars(items, { max: 100 })}<p class="foot">Lowest first${capped ? ` · first 20 ${kind}s only` : ''}.</p>`;
  }

  // Starter layouts offered when creating a dashboard.
  const TEMPLATES = {
    blank: { name: 'New dashboard', sinceHours: 24, widgets: [] },
    servicedesk: { name: 'Service desk', sinceHours: 2, widgets: [
      { type: 'app-spotlight', span: 4, options: { appId: 'worst' } }, { type: 'alerts', span: 2, options: { minDevices: 2, sort: 'devices' } },
      { type: 'score-by-location', span: 3, options: { appId: 'worst' } }, { type: 'poor-users', span: 3, options: { appId: 'worst' } },
      { type: 'device-health', span: 4, options: { appId: 'worst' } }, { type: 'device-events', span: 2, options: { appId: 'worst' } }] },
    zpa: { name: 'Private access (ZPA)', sinceHours: 24, widgets: [
      { type: 'zpa-map', span: 6, options: { appId: 'worst' } }, { type: 'zpa-connectors', span: 2 }, { type: 'zpa-versions', span: 2 },
      { type: 'zpa-footprint', span: 2 }, { type: 'zpa-service-edges', span: 3 }, { type: 'zpa-certs', span: 3, options: { days: 60 } }] },
    network: { name: 'Network and Zscaler cloud', sinceHours: 2, widgets: [
      { type: 'geo-map', span: 4, options: { appId: 'worst', level: 'auto' } }, { type: 'path-latency', span: 2, options: { appId: 'worst' } },
      { type: 'zscaler-dcs', span: 3, options: { appId: 'worst' } }, { type: 'score-by-location', span: 3, options: { appId: 'worst' } }, { type: 'zins-web-location', span: 6, options: { days: 7 } }] },
    executive: { name: 'Executive overview', sinceHours: 24, widgets: [
      { type: 'score-kpi', span: 2 }, { type: 'alerts-kpi', span: 2 }, { type: 'devices-kpi', span: 2 }, { type: 'apps-table', span: 6, options: { mode: 'worst', count: 5 } },
      { type: 'zins-threats', span: 3, options: { days: 7 } }, { type: 'zins-incidents', span: 3, options: { days: 14 } },
      { type: 'zins-shadow-it', span: 4, options: { days: 7 } }, { type: 'zins-iot', span: 2 }, { type: 'alert-history', span: 6 }] },
    noc: { name: 'NOC wallboard', theme: 'dark', sinceHours: 2, widgets: [
      { type: 'noc-status', span: 6 }, { type: 'score-heatmap', span: 6 }, { type: 'apps-table', span: 4, options: { mode: 'worst', count: 5, compact: true } }, { type: 'alerts', span: 2, options: { minDevices: 2, sort: 'devices' } },
      { type: 'zpa-connectors', span: 2 }, { type: 'zcc-fleet', span: 2 }, { type: 'zia-activation', span: 2 },
      { type: 'zdx-call-quality', span: 4, options: { appId: 'auto' } }, { type: 'zia-sandbox', span: 2 },
      { type: 'zia-tunnels', span: 3 }, { type: 'zins-firewall', span: 3, options: { days: 7 } }] },
    endpoints: { name: 'Endpoints and Client Connector', sinceHours: 24, widgets: [
      { type: 'zcc-fleet', span: 2 }, { type: 'zcc-os', span: 2 }, { type: 'zcc-tunnels', span: 2 },
      { type: 'zcc-versions', span: 3 }, { type: 'zcc-stale', span: 3, options: { days: 7 } },
      { type: 'zdx-software', span: 3 }, { type: 'zdx-software', span: 3, options: { text: 'Epic' } }, { type: 'zdx-call-quality', span: 6, options: { appId: 'auto' } }] },
    risk: { name: 'Risk and AI', theme: 'dark', sinceHours: 24, widgets: [
      { type: 'risk-score', span: 2, options: { days: 30, view: 'gauge' } }, { type: 'risk-stages', span: 4, options: { days: 30 } },
      { type: 'risk-trend', span: 3, options: { days: 90 } }, { type: 'risk-factors', span: 3, options: { days: 30 } },
      { type: 'genai-usage', span: 4, options: { days: 7 } }, { type: 'genai-sensitive', span: 2, options: { days: 7 } }, { type: 'zins-incidents-app', span: 3, options: { days: 14, view: 'donut' } }, { type: 'cloud-app-traffic', span: 3, options: { days: 7, view: 'treemap' } },
      { type: 'zins-shadow-summary', span: 3, options: { days: 7, view: 'treemap' } }, { type: 'zins-threat-class', span: 3, options: { days: 7, view: 'donut' } }] },
    threats: { name: 'Threat operations', theme: 'dark', sinceHours: 24, widgets: [
      { type: 'zins-web-trend', span: 4, options: { days: 14, view: 'area' } }, { type: 'zins-protocols', span: 2, options: { days: 7, view: 'donut' } },
      { type: 'zins-threats', span: 3, options: { days: 7 } }, { type: 'zins-threat-class', span: 3, options: { days: 7 } },
      { type: 'zins-incidents-location', span: 3, options: { days: 14 } }, { type: 'zins-incidents-app', span: 3, options: { days: 14 } },
      { type: 'zins-firewall', span: 3, options: { days: 7, view: 'stacked' } }, { type: 'zins-firewall-location', span: 3, options: { days: 7, view: 'column' } }] },
    devicefleet: { name: 'Device fleet (ZDX Advanced Plus)', theme: 'dark', sinceHours: 24, widgets: [
      { type: 'zgql-service-state', span: 6 }, { type: 'zgql-device-health', span: 4 }, { type: 'zgql-crashes', span: 2 },
      { type: 'zgql-wifi', span: 3 }, { type: 'zdx-software', span: 3, options: { text: 'Epic' } }] },
    cloudapps: { name: 'Cloud apps and AI', theme: 'dark', sinceHours: 24, widgets: [
      { type: 'cloud-app-traffic', span: 4, options: { days: 7, view: 'treemap' } }, { type: 'zins-shadow-summary', span: 2, options: { days: 7, view: 'donut' } },
      { type: 'genai-usage', span: 4, options: { days: 7 } }, { type: 'genai-sensitive', span: 2, options: { days: 7 } },
      { type: 'zins-url-categories', span: 3, options: { days: 7, view: 'column' } }, { type: 'zins-network-apps', span: 3, options: { days: 7 } },
      { type: 'zins-firewall-rules', span: 6, options: { days: 7 } }] },
    troubleshoot: { name: 'Service desk troubleshooting', sinceHours: 8, widgets: [
      { type: 'score-heatmap', span: 6 }, { type: 'alert-devices', span: 3 }, { type: 'deep-traces', span: 3 },
      { type: 'web-probe-devices', span: 6, options: { appId: 'worst' } }] },
    security: { name: 'Security posture', sinceHours: 24, widgets: [
      { type: 'zins-threats', span: 3, options: { days: 7 } }, { type: 'zins-incidents', span: 3, options: { days: 14 } },
      { type: 'zins-web-location', span: 3, options: { days: 7 } }, { type: 'zins-casb', span: 3, options: { days: 7 } },
      { type: 'zins-shadow-it', span: 4, options: { days: 7 } }, { type: 'zins-iot', span: 2 },
      { type: 'zins-firewall', span: 3, options: { days: 7 } }, { type: 'zia-locations', span: 3 }, { type: 'zpa-posture', span: 3 }, { type: 'zia-activation', span: 3 }] }
  };

  async function renderWidgetBody(el, w, ctx) {
    const def = TYPES[w.type];
    const body = el.querySelector('.w-body');
    const title = el.querySelector('.w-title');
    if (!def) { body.innerHTML = '<p class="empty">Unknown widget.</p>'; return; }
    try {
      if (def.title) title.textContent = await def.title(w, ctx);
      // A period saved before the report's allowed periods were known falls back to the longest allowed one.
      if (def.periods && w.options && w.options.days != null && !def.periods.includes(Number(w.options.days))) w = { ...w, options: { ...w.options, days: def.periods[def.periods.length - 1] } };
      const o = w.options || {};
      const view = def.views && def.views.includes(o.view) ? o.view : (def.defaultView || null);
      body.innerHTML = await def.render(ctx, w);
      if (view || o.warn != null || o.crit != null) redraw(body, { view, span: w.span, warn: o.warn, crit: o.crit });
      if (def.mount) await def.mount(body, ctx, w);
    } catch (e) {
      body.innerHTML = e.status === 403 ? `<p class="empty">${esc(e.message)}</p>` : `<p class="error">${esc(e.message)}</p>`;
    }
  }

  // Widgets render asynchronously and several load at once, so a widget's chosen view is applied
  // after its HTML is in place: each bar list and trend line carries its data, and is redrawn here in
  // one synchronous step with CUR set to this widget's view and thresholds.
  function redraw(body, cur) {
    CUR = cur;
    try {
      if (cur.view && cur.view !== 'bar' && CAT_VIEWS.includes(cur.view)) body.querySelectorAll('[data-viz]').forEach(el => { const d = JSON.parse(el.dataset.viz); const html = catView(cur.view, d.items, { share: !d.scale }); if (html) el.outerHTML = html; });
      body.querySelectorAll('[data-line]').forEach(el => { const d = JSON.parse(el.dataset.line); el.outerHTML = lineChart(d.pts, d.opts); });
    } finally { CUR = null; }
  }

  return { esc, api, zdx, apps, TYPES, TEMPLATES, renderWidgetBody, setKioskToken, clearCache, status, bucket, VIEW_LABEL, catView };
})();

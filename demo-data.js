// Sample data for demo mode. Nothing here comes from a real tenant: organisations, people,
// devices and addresses are invented (addresses use documentation ranges).
'use strict';

function seeded(n) { let x = Math.sin(n) * 10000; return x - Math.floor(x); }
const DEMO_SOFTWARE = [
  ['Microsoft Teams', 'Microsoft', 'Collaboration', 11840, [['24295.605.3225', 0.62], ['24277.3507.3205', 0.28], ['24165.1414.2987', 0.1]]],
  ['Google Chrome', 'Google', 'Browsers', 11210, [['131.0.6778.86', 0.55], ['130.0.6723.117', 0.3], ['128.0.6613.138', 0.15]]],
  ['Epic Hyperspace', 'Epic Systems', 'Clinical', 6420, [['11.4.2', 0.7], ['11.3.5', 0.24], ['10.9.1', 0.06]]],
  ['Citrix Workspace', 'Citrix', 'Remote access', 6080, [['24.11.0', 0.48], ['24.5.0', 0.37], ['23.9.1', 0.15]]],
  ['Zoom Workplace', 'Zoom', 'Collaboration', 4310, [['6.2.11', 0.6], ['6.1.5', 0.3], ['5.17.11', 0.1]]],
  ['CrowdStrike Falcon', 'CrowdStrike', 'Security', 12010, [['7.19.18913', 0.81], ['7.17.18721', 0.19]]],
  ['Adobe Acrobat', 'Adobe', 'Productivity', 7020, [['24.004.20220', 0.66], ['24.003.20180', 0.22], ['23.008.20470', 0.12]]],
  ['Imprivata OneSign', 'Imprivata', 'Clinical', 5310, [['7.11', 0.58], ['7.10', 0.31], ['7.6', 0.11]]],
  ['Nuance PowerScribe', 'Nuance', 'Clinical', 860, [['4.0 SP2', 0.74], ['4.0 SP1', 0.26]]],
  ['Java Runtime', 'Oracle', 'Runtime', 2140, [['8u431', 0.4], ['8u401', 0.35], ['8u202', 0.25]]]
];
const DEMO_APPS = [
  ['Epic Hyperspace', 61], ['Cerner PowerChart', 74], ['PACS viewer', 48], ['Microsoft 365', 82],
  ['Microsoft Teams', 69], ['Workday', 86], ['ServiceNow', 79], ['Salesforce', 88]
];
function demoData(zpath, qs) {
  const now = Math.floor(Date.now() / 1000);
  const since = Number(qs.get('since') || 2);
  let m;
  const REGIONS = [['Columbus', 'Ohio'], ['Cleveland', 'Ohio'], ['Pittsburgh', 'Pennsylvania'], ['Detroit', 'Michigan']];
  const region = i => { const [city, state] = REGIONS[i % REGIONS.length]; return { id: 100 + (i % REGIONS.length), city, state, country: 'United States', geo_type: 'city' }; };
  if (zpath === '/apps') {
    const gid = qs.get('geo_id'); const ghash = gid ? [...gid].reduce((a, c) => a + c.charCodeAt(0), 0) : 0;
    const shift = qs.get('location_id') ? (Number(qs.get('location_id')) * 7) % 23 - 11 : qs.get('department_id') ? (Number(qs.get('department_id')) * 5) % 17 - 8 : gid ? (ghash * 7) % 31 - 15 : 0;
    return DEMO_APPS.map(([name, score], i) => ({ id: i + 1, name, score: Math.max(5, Math.min(100, score + shift + (seeded(i + shift) - 0.5) * 6)) + 0.37, total_users: 400 + Math.round(seeded(i) * 3000), most_impacted_region: region(i) }));
  }
  if ((m = zpath.match(/^\/apps\/(\d+)$/))) {
    const id = Number(m[1]); const [name, score] = DEMO_APPS[id - 1] || ['Unknown', 70];
    const users = 400 + Math.round(seeded(id - 1) * 3000); const poor = Math.round(users * Math.max(0.02, (75 - score) / 160));
    return { id, name, score: score + 0.37, most_impacted_region: region(id - 1), stats: { active_users: users, active_devices: users + 40, num_poor: poor, num_okay: Math.round(users * 0.25), num_good: users - poor - Math.round(users * 0.25) } };
  }
  if (zpath === '/active_geo') {
    const st = (cc, names) => names.map(n => ({ id: `${cc}.${n.replace(/\W/g, '')}`, name: n, geo_type: 'state', children: [] }));
    return [
      { id: 'US', name: 'United States', geo_type: 'country', children: st('US', ['Ohio', 'Pennsylvania', 'Michigan', 'New York', 'Texas', 'California', 'Florida', 'Illinois', 'Minnesota', 'Arizona', 'North Carolina', 'Georgia']) },
      { id: 'CA', name: 'Canada', geo_type: 'country', children: st('CA', ['Ontario']) },
      { id: 'IN', name: 'India', geo_type: 'country', children: st('IN', ['Karnataka']) },
      { id: 'GB', name: 'United Kingdom', geo_type: 'country', children: st('GB', ['England']) },
      { id: 'PH', name: 'Philippines', geo_type: 'country', children: st('PH', ['Metro Manila']) }
    ];
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/apps\/(\d+)\/cloudpath-probes$/))) return [{ id: 7, name: 'Cloud path to app', num_probes: 12 }];
  if ((m = zpath.match(/^\/devices\/(\d+)\/apps\/(\d+)\/cloudpath-probes\/(\d+)\/cloudpath$/))) {
    const d = Number(m[1]); const dcs = ['Zscaler (Chicago II)', 'Zscaler (Washington DC)', 'Zscaler (New York III)', 'Zscaler (Dallas I)'];
    const dc = dcs[d % (d % 3 === 0 ? 2 : 4)];
    const lm = Math.round(8 + seeded(d) * 30 + (d % 5 === 4 ? 45 : 0)), zl = Math.round(4 + seeded(d * 3) * 14), al = Math.round(6 + seeded(d * 7) * 30);
    return [{ timestamp: now - 300, cloudpath: [
      { src: 'Client', dst: 'Egress', num_hops: 3, latency: lm, loss: d % 5 === 4 ? 2.5 : 0.1, hops: [] },
      { src: 'Egress', dst: dc, num_hops: 8, latency: zl, loss: 0, hops: [] },
      { src: dc, dst: 'Destination', num_hops: 6, latency: al, loss: 0, hops: [] }
    ] }];
  }
  if ((m = zpath.match(/^\/apps\/(\d+)\/users$/))) {
    const id = Number(m[1]);
    return { users: Array.from({ length: 12 }, (_, k) => ({ id: 9000 + k, name: ['A. Patel', 'J. Smith', 'M. Garcia', 'L. Chen', 'R. Okafor', 'S. Novak', 'D. Kim', 'T. Brown', 'P. Rossi', 'K. Nguyen', 'E. Haddad', 'B. Lee'][k], email: `user${k}@example.org`, score: qs.get('score_bucket') === 'poor' ? Math.round(12 + seeded(k + id) * 20) : Math.round(20 + seeded(k + id) * 75) })) };   // as in the live API: no devices here
  }
  if ((m = zpath.match(/^\/users\/(\d+)$/))) {
    const k = Number(m[1]) - 9000;
    return { id: Number(m[1]), name: `User ${k}`, email: `user${k}@example.org`, devices: [{ id: 5000 + k, name: `WS-${1000 + k}` }] };
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/health-metrics$/))) {
    const id = Number(m[1]); const series = (base, spread) => Array.from({ length: 12 }, (_, k) => ({ timestamp: now - (12 - k) * 600, value: Math.round(base + spread * seeded(k + id)) }));
    return [
      { category: 'cpu', instances: [{ name: 'total', metrics: [{ metric: 'pct_total', unit: '%', datapoints: series(40 + (id % 5) * 11, 20) }] }] },
      { category: 'memory', instances: [{ name: 'total', metrics: [{ metric: 'pct_used', unit: '%', datapoints: series(55 + (id % 4) * 9, 12) }] }] },
      { category: 'wifi', instances: [{ name: 'wlan0', metrics: [{ metric: 'signal_rssi', unit: 'dBm', datapoints: series(-78 + (id % 6) * 4, 6) }] }] }
    ];
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/events$/))) {
    const id = Number(m[1]);
    const pool = [['Software', 'Application crash: Epic.exe'], ['Network', 'Wi-Fi access point changed'], ['Hardware', 'Battery below 15%'], ['Zscaler', 'Client Connector restarted'], ['Software', 'Windows update installed'], ['Network', 'DNS server changed']];
    return Array.from({ length: 3 }, (_, k) => ({ timestamp: now - (k + 1) * (1800 + id % 7 * 300), events: [{ category: pool[(id + k) % pool.length][0], display_name: pool[(id + k) % pool.length][1] }] }));
  }
  if (zpath === '/alerts/historical') {
    return { alerts: Array.from({ length: 40 }, (_, k) => ({ id: 200 + k, rule_name: ['High CPU', 'Network Delay', 'App slow', 'Wi-Fi weak'][k % 4], severity: k % 5 === 0 ? 'critical' : 'warning', alert_type: ['device', 'network', 'application', 'network'][k % 4], num_devices: 1 + Math.round(seeded(k) * 30), started_on: now - Math.round(seeded(k * 3) * 13 * 86400), ended_on: now - Math.round(seeded(k * 3) * 13 * 86400) + 3600 })) };
  }
  if ((m = zpath.match(/^\/apps\/(\d+)\/score$/))) {
    const id = Number(m[1]); const base = (DEMO_APPS[id - 1] || ['', 70])[1];
    const n = Math.min(48, Math.max(12, since));
    const step = Math.max(300, Math.floor(since * 3600 / n));
    return { metric: 'score', unit: 'score', datapoints: Array.from({ length: n }, (_, k) => ({ timestamp: now - (n - k) * step, value: Math.max(5, Math.min(100, Math.round(base + 10 * Math.sin(k / 4 + id) + 6 * (seeded(k + id * 31) - 0.5)))) })) };
  }
  if ((m = zpath.match(/^\/apps\/(\d+)\/metrics$/))) {
    const id = Number(m[1]); const name = qs.get('metric_name') || 'pft';
    const unit = name === 'availability' ? '%' : 'ms';
    const base = name === 'pft' ? 900 + id * 120 : name === 'dns' ? 30 + id * 4 : 99;
    return [{ metric: name, unit, datapoints: Array.from({ length: 24 }, (_, k) => ({ timestamp: now - (24 - k) * 3600, value: name === 'availability' ? Math.min(100, Math.round((base - seeded(k + id) * 2) * 10) / 10) : Math.round(base * (0.85 + 0.3 * seeded(k * 7 + id))) })) }];
  }
  if (zpath === '/alerts/ongoing') return { alerts: [
    { id: 101, rule_name: 'Epic score under 60', severity: 'critical', alert_type: 'application', num_devices: 214, started_on: now - 5400, application: { id: 1, name: 'Epic Hyperspace' } },
    { id: 102, rule_name: 'Wi-Fi signal weak, 4 West', severity: 'warning', alert_type: 'network', num_devices: 38, started_on: now - 2700 },
    { id: 103, rule_name: 'PACS page fetch time high', severity: 'warning', alert_type: 'application', num_devices: 61, started_on: now - 900, application: { id: 3, name: 'PACS viewer' } },
    { id: 104, rule_name: 'High CPU 75 percent', severity: 'warning', alert_type: 'device', num_devices: 1, started_on: now - 7200 },
    { id: 105, rule_name: 'Disk space above 80 percent', severity: 'warning', alert_type: 'device', num_devices: 2, started_on: now - 18000 }
  ] };
  if (zpath === '/devices') return { devices: Array.from({ length: 25 }, (_, i) => ({ id: 5000 + i, name: `WS-${1000 + i}`, userid: 9000 + i })), next_offset: null, total: 12640 };
  if (zpath === '/inventory/software') {
    return { software: DEMO_SOFTWARE.map(([name, vendor, group, devices], i) => ({ software_key: `${name.toLowerCase().replace(/\W+/g, '-')}`, software_name: name, vendor, software_group: group, sw_install_type: 'user', device_total: devices, user_total: Math.round(devices * 0.94) })), next_offset: null };
  }
  if ((m = zpath.match(/^\/inventory\/software\/(.+)$/))) {
    const sw = DEMO_SOFTWARE.find(x => x[0].toLowerCase().replace(/\W+/g, '-') === decodeURIComponent(m[1])) || DEMO_SOFTWARE[0];
    const vers = sw[4];
    return { software: Array.from({ length: 60 }, (_, k) => { const r = seeded(k + sw[3]); let acc = 0; const v = vers.find(([, w]) => (acc += w) >= r) || vers[vers.length - 1]; return { software_key: m[1], software_name: sw[0], vendor: sw[1], software_version: v[0], hostname: `WS-${1000 + k}`, username: `user${k}@example.org`, device_id: 5000 + k }; }) };
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/apps\/(\d+)\/call-quality-metrics$/))) {
    const id = Number(m[1]);
    const series = (base, spread) => Array.from({ length: 12 }, (_, k) => ({ timestamp: now - (12 - k) * 600, value: Math.max(0, Math.round((base + spread * (seeded(k * 3 + id) - 0.3)) * 10) / 10) }));
    const bad = id % 4 === 0;
    return [{ meet_id: `m-${id}`, meet_session_id: `s-${id}`, meet_subject: ['Morning huddle', 'Tumor board', 'Bed management', 'Telehealth visit'][id % 4], metrics: [
      { metric: 'latency_inbound', unit: 'ms', datapoints: series(bad ? 140 : 45, 60) },
      { metric: 'jitter_inbound', unit: 'ms', datapoints: series(bad ? 28 : 6, 12) },
      { metric: 'pkt_loss_inbound', unit: '%', datapoints: series(bad ? 3.2 : 0.3, 2) },
      { metric: 'mos', unit: '', datapoints: series(bad ? 3.1 : 4.2, 0.6) }] }];
  }
  if ((m = zpath.match(/^\/alerts\/(\d+)\/affected_devices$/))) {
    const id = Number(m[1]); const n = id === 101 ? 18 : 8;
    return { devices: Array.from({ length: n }, (_, k) => ({ id: 5000 + k, name: `WS-${1000 + k}`, userid: 9000 + k, userName: ['A. Patel', 'J. Smith', 'M. Garcia', 'L. Chen', 'R. Okafor', 'S. Novak', 'D. Kim', 'T. Brown', 'P. Rossi', 'K. Nguyen', 'E. Haddad', 'B. Lee'][k % 12], userEmail: `user${k}@example.org`, location: ['Northside Campus', 'Lakeview Campus', "Riverbend Hospital", 'Remote clinics'][k % 4] })), next_offset: null };
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/apps\/(\d+)\/web-probes$/))) return [{ id: 40 + Number(m[2]), name: `${(DEMO_APPS[Number(m[2]) - 1] || ['App'])[0]} home page`, num_probes: 12, avg_score: 60 + (Number(m[1]) % 30), avg_pft: 900 + (Number(m[1]) % 9) * 140 }];
  if ((m = zpath.match(/^\/devices\/(\d+)\/apps\/(\d+)\/web-probes\/(\d+)$/))) {
    const id = Number(m[1]); const slow = id % 3 === 0;
    return [{ metric: 'pft', unit: 'ms', datapoints: Array.from({ length: 16 }, (_, k) => ({ timestamp: now - (16 - k) * 900, value: Math.round((slow ? 2600 : 950) * (0.8 + 0.4 * seeded(k * 5 + id))) })) },
      { metric: 'dns', unit: 'ms', datapoints: Array.from({ length: 16 }, (_, k) => ({ timestamp: now - (16 - k) * 900, value: Math.round((slow ? 140 : 30) * (0.8 + 0.4 * seeded(k + id))) })) },
      { metric: 'server_response_time', unit: 'ms', datapoints: Array.from({ length: 16 }, (_, k) => ({ timestamp: now - (16 - k) * 900, value: Math.round((slow ? 900 : 300) * (0.8 + 0.4 * seeded(k * 2 + id))) })) }];
  }
  if ((m = zpath.match(/^\/devices\/(\d+)\/deeptraces$/))) {
    const id = Number(m[1]);
    return id % 2 ? [] : [{ trace_id: `t-${id}`, trace_details: { session_name: `Slow Epic login ${id}`, app_name: 'Epic Hyperspace', user_email: `user${id - 5000}@example.org`, device_name: `WS-${id - 4000}` }, status: id % 4 === 0 ? 'completed' : 'in_progress', created_at: now - (id % 9) * 3600, expected_time: 3600 }];
  }
  if (zpath === '/administration/locations') return [{ id: 1, name: 'Northside Campus' }, { id: 2, name: 'Lakeview Campus' }, { id: 3, name: "Riverbend Hospital" }, { id: 4, name: 'Remote clinics' }];
  if (zpath === '/administration/departments') return [{ id: 1, name: 'Nursing' }, { id: 2, name: 'Radiology' }, { id: 3, name: 'Emergency' }];
  return {};
}

function demoZins(id, win) {
  const days = Array.from({ length: win.days }, (_, i) => win.start + i * 86400000);
  switch (id) {
    case 'webByLocation': return { WEB_TRAFFIC: { location: { entries: [['Northside Campus', 18.2e6], ['Lakeview Campus', 12.9e6], ["Riverbend Hospital", 9.4e6], ['Remote clinics', 6.1e6], ['Corporate HQ', 4.8e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'threatCategories': return { WEB_TRAFFIC: { threat_super_categories: { entries: [['Malware', 4210], ['Phishing', 2875], ['Spyware/Adware', 1320], ['Suspicious content', 980], ['Botnet callback', 214]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'incidentsByCategory': return { CYBER_SECURITY: { incidents: { entries: [['Phishing', 412], ['Malware', 288], ['Ransomware', 21], ['Command and control', 37]].map(([name, total]) => ({ name, total })) } } };
    case 'incidentsDaily': return { CYBER_SECURITY: { incidents: { entries: days.map((t, i) => ({ name: String(t), total: Math.round(90 + 40 * Math.sin(i / 1.7) + 25 * seeded(i)) })) } } };
    case 'shadowItApps': return { SHADOW_IT: { apps: { entries: [
      ['WeTransfer', 'File sharing', 4, 'Unsanctioned', 182e9, 12e9, 214], ['ChatGPT', 'Generative AI', 3, 'Sanctioned', 4e9, 9e9, 1890],
      ['Dropbox', 'File sharing', 3, 'Unsanctioned', 64e9, 120e9, 388], ['TikTok', 'Social media', 4, 'Unsanctioned', 2e9, 410e9, 966],
      ['Grammarly', 'Productivity', 2, 'Unsanctioned', 1e9, 3e9, 1240], ['Box', 'File sharing', 1, 'Sanctioned', 210e9, 380e9, 5400],
      ['Microsoft Copilot', 'Generative AI', 2, 'Sanctioned', 6e9, 14e9, 4120], ['Google Gemini', 'Generative AI', 3, 'Unsanctioned', 0.9e9, 2.2e9, 610],
      ['Perplexity', 'Generative AI', 3, 'Unsanctioned', 0.3e9, 1.1e9, 240], ['DeepSeek', 'Generative AI', 5, 'Unsanctioned', 0.05e9, 0.2e9, 31],
      ['Otter.ai', 'AI transcription', 4, 'Unsanctioned', 2.4e9, 0.4e9, 88]
    ].map(([application, application_category, risk_index, sanctioned_state, data_uploaded, data_downloaded, authenticated_users]) => ({ application, application_category, risk_index, sanctioned_state, data_uploaded, data_downloaded, authenticated_users })) } } };
    case 'webProtocols': return { WEB_TRAFFIC: { protocols: { entries: [['HTTPS', 41.2e6], ['HTTP', 3.4e6], ['SSL', 1.9e6], ['Tunnel', 0.6e6], ['FTP over HTTP', 0.02e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'webTrend': { const vals = days.map((t, i) => Math.round(6.4e6 + 1.6e6 * Math.sin(i / 1.1) * (i % 7 > 4 ? 0.4 : 1) + 4e5 * seeded(i))); return { WEB_TRAFFIC: { no_grouping: { entries: [{ name: 'TOTAL', total: vals.reduce((a, b) => a + b, 0), trend: { trend_start_time: days[0], trend_interval: 'DAY', trend_values: vals } }] } } }; }
    case 'threatClass': return { WEB_TRAFFIC: { threat_class: { entries: [['Advanced threats', 3120], ['Virus and spyware', 2260], ['Behavioral analysis (sandbox)', 860], ['Web spam', 410], ['P2P', 120]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'incidentsByLocation': return { CYBER_SECURITY: { cyber_security_location: { entries: [['Northside Campus', 241], ['Remote clinics', 198], ['Lakeview Campus', 132], ["Riverbend Hospital", 96], ['Corporate HQ', 61]].map(([name, total]) => ({ name, total })) } } };
    case 'incidentsByApp': return { CYBER_SECURITY: { incidents: { entries: [['Microsoft Outlook', 188], ['Google Chrome downloads', 141], ['WeTransfer', 66], ['Dropbox', 52], ['ChatGPT', 18], ['Otter.ai', 9]].map(([name, total]) => ({ name, total })) } } };
    case 'firewallByLocation': return { ZERO_TRUST_FIREWALL: { location_firewall: { entries: [['Northside Campus', 15.1e6], ['Lakeview Campus', 11.2e6], ["Riverbend Hospital", 8.8e6], ['Corporate HQ', 6.2e6], ['Pittsburgh Campus', 4.9e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'shadowItSummary': return { SHADOW_IT: { shadow_it_summary: { total_apps: 1284, total_bytes: 9.8e12, total_upload_bytes: 2.1e12, total_download_bytes: 7.7e12, group_by_app_cat_for_app: { entries: [['File sharing', 188], ['Productivity', 241], ['Generative AI', 37], ['Social media', 96], ['Collaboration', 142], ['Streaming media', 75]].map(([name, total]) => ({ name, total })) } } } };
    case 'riskHistory': {
      const pts = (base, d) => Array.from({ length: win.days }, (_, n) => ({ score: Math.round(base - n * d + 3 * seeded(n + base)), timestamp: win.start + n * 86400000 }));
      return { RISK: { risk_score_history: { risk_score: pts(55, 0.09), zscaler_risk_score: pts(52, 0.08), peer_risk_score: pts(52, 0) } } };
    }
    case 'riskFactors': return { RISK: { factor_scores: { factor_groups: [['External attack surface', 38], ['Compromise', 55], ['Lateral propagation', 61], ['Data loss', 34], ['Workforce', 49], ['Third parties', 44], ['Applications', 57], ['Assets', 42]].map(([grp_name, score]) => ({ grp_name, score })) } } };
    case 'cloudAppTraffic': case 'cloudAppBytes': {
      const k = id === 'cloudAppBytes' ? 1e9 : 1e5;
      return { CLOUD_APPLICATION: { cloud_application_traffic: { entries: [['Microsoft 365', 412], ['Epic Hyperspace', 268], ['Google Workspace', 121], ['Salesforce', 96], ['ServiceNow', 88], ['Workday', 61], ['Box', 57], ['Zoom', 49], ['ChatGPT', 31], ['Dropbox', 22], ['WeTransfer', 9], ['Otter.ai', 4], ['DeepSeek', 1]].map(([name, v]) => ({ name, total: Math.round(v * k * win.days / 7 * (0.9 + 0.2 * seeded(v))) })) } } };
    }
    case 'topUrlCategory': return { WEB_TRAFFIC: { top_url_category: { entries: [['Corporate marketing', 9.1e6], ['Health', 7.4e6], ['Professional services', 6.2e6], ['Web search', 4.9e6], ['Streaming media', 3.8e6], ['Social networking', 2.2e6], ['News and media', 1.9e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'firewallRuleHits': return { ZERO_TRUST_FIREWALL: { firewall_rule_policy_hits: { entries: [['Allow clinical apps', 31.2e6], ['Default allow outbound', 12.4e6], ['Block P2P', 1.8e6], ['Block inbound RDP', 0.61e6], ['Allow DNS to resolvers', 9.6e6], ['Block legacy SMBv1', 0.22e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'networkApps': return { ZERO_TRUST_FIREWALL: { network_applications: { entries: [['SSL', 28.1e6], ['DNS', 9.7e6], ['HTTP', 4.1e6], ['Microsoft Teams', 3.2e6], ['Citrix ICA', 1.4e6], ['DICOM', 0.48e6], ['HL7', 0.31e6], ['RDP', 0.12e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'genAiSensitive': return { GENERATIVE_AI: { sensitive_data_by_app: { entries: [['ChatGPT', 142], ['Microsoft Copilot', 61], ['Google Gemini', 38], ['Otter.ai', 27], ['Perplexity', 9]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'casbApps': return { SAAS_SECURITY: { casb_app: { entries: [['Microsoft OneDrive', 1840], ['Box', 1220], ['Google Drive', 410], ['Salesforce', 260], ['Slack', 190]].map(([name, total]) => ({ name, total })) } } };
    case 'iotStats': return { IOT: { device_stats: { devices_count: 48210, user_devices_count: 31890, iot_devices_count: 14120, server_devices_count: 1460, un_classified_devices_count: 740, entries: [
      ['Infusion pump', 'Medical', 3210], ['Patient monitor', 'Medical', 2480], ['IP camera', 'Camera', 1960], ['Printer', 'Printer', 1720], ['Imaging workstation', 'Medical', 640], ['Badge reader', 'Building', 590]
    ].map(([classifications, category, total]) => ({ classifications, category, total })) } } };
    case 'firewallActions': return { ZERO_TRUST_FIREWALL: { action: { entries: [['Allow', 48.2e6], ['Block', 3.1e6], ['Drop', 0.42e6], ['Reset', 0.08e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    case 'firewallServices': return { ZERO_TRUST_FIREWALL: { network_service: { entries: [['HTTPS', 31.4e6], ['DNS', 9.8e6], ['HTTP', 4.2e6], ['SMB', 1.1e6], ['RDP', 0.31e6], ['SSH', 0.12e6], ['NTP', 0.09e6]].map(([name, total]) => ({ name, total: Math.round(total * win.days / 7) })) } } };
    default: return {};
  }
}

function demoZpa(key) {
  const now = Math.floor(Date.now() / 1000);
  const sites = [['Columbus DC', 39.96, -83.0, 'DC-Columbus'], ['Cleveland DC', 41.5, -81.69, 'DC-Cleveland'], ['Pittsburgh Campus', 40.44, -79.99, 'Campus-Pittsburgh'], ['Azure East US', 37.37, -79.82, 'Cloud-Azure-EastUS'], ['AWS us-east-2', 40.1, -82.9, 'Cloud-AWS-Ohio']];
  if (key === 'connectors') {
    const out = [];
    sites.forEach(([loc, lat, lon, grp], g) => {
      const n = g === 2 ? 1 : 3;
      for (let i = 0; i < n; i++) {
        const down = (g === 1 && i === 2) || (g === 2 && i === 0);
        const old = (g + i) % 4 === 0;
        out.push({ id: String(7000 + g * 10 + i), name: `${grp}-ac${i + 1}`, enabled: true, appConnectorGroupName: grp, location: loc, latitude: String(lat + i * 0.02), longitude: String(lon + i * 0.02),
          controlChannelStatus: down ? 'ZPN_STATUS_DISCONNECTED' : 'ZPN_STATUS_AUTHENTICATED', currentVersion: old ? '25.198.4' : '26.42.1', expectedVersion: '26.42.1',
          upgradeStatus: old ? (g === 4 ? 'FAILED' : 'PENDING') : 'COMPLETE', lastBrokerConnectTime: String(now - 86400 * 3), lastBrokerDisconnectTime: down ? String(now - (g === 2 ? 5400 : 600)) : '0',
          platform: g > 2 ? 'Cloud VM' : 'RHEL 9', privateIp: `10.${g}.0.${10 + i}`, fingerprint: 'stripped-before-browser' });
      }
    });
    return out;
  }
  if (key === 'connectorGroups') return sites.map(([loc, lat, lon, grp], g) => ({ id: String(800 + g), name: grp, location: loc, latitude: String(lat), longitude: String(lon), enabled: true, versionProfileName: 'Default', upgradeDay: 'SUNDAY', upgradeTimeInSecs: '66600' }));
  if (key === 'serviceEdges') return [
    { id: '9001', name: 'pse-columbus-1', serviceEdgeGroupName: 'PSE-Columbus', controlChannelStatus: 'ZPN_STATUS_AUTHENTICATED', currentVersion: '26.40.2', expectedVersion: '26.40.2', upgradeStatus: 'COMPLETE', location: 'Columbus DC', latitude: '39.96', longitude: '-83.0' },
    { id: '9002', name: 'pse-columbus-2', serviceEdgeGroupName: 'PSE-Columbus', controlChannelStatus: 'ZPN_STATUS_AUTHENTICATED', currentVersion: '26.40.2', expectedVersion: '26.40.2', upgradeStatus: 'COMPLETE', location: 'Columbus DC', latitude: '39.97', longitude: '-83.02' },
    { id: '9003', name: 'pse-cleveland-1', serviceEdgeGroupName: 'PSE-Cleveland', controlChannelStatus: 'ZPN_STATUS_DISCONNECTED', currentVersion: '25.190.1', expectedVersion: '26.40.2', upgradeStatus: 'FAILED', location: 'Cleveland DC', latitude: '41.5', longitude: '-81.69', lastBrokerDisconnectTime: String(now - 7200) }
  ];
  if (key === 'enrollmentCerts') return [
    { id: '1', name: 'Connector', validToInEpochSec: String(now + 86400 * 21), cName: 'connector.acme', certificate: 'stripped' },
    { id: '2', name: 'Service Edge', validToInEpochSec: String(now + 86400 * 74), cName: 'pse.acme' },
    { id: '3', name: 'Client', validToInEpochSec: String(now + 86400 * 400), cName: 'client.acme' }
  ];
  if (key === 'webCerts') return [
    { id: '11', name: 'portal.example.org', validToInEpochSec: String(now + 86400 * 9), issuedTo: 'portal.example.org', issuedBy: 'DigiCert' },
    { id: '12', name: 'ehr-ba.example.org', validToInEpochSec: String(now + 86400 * 48), issuedTo: 'ehr-ba.example.org', issuedBy: 'DigiCert' },
    { id: '13', name: 'pacs.example.org', validToInEpochSec: String(now + 86400 * 300), issuedTo: 'pacs.example.org', issuedBy: 'Internal CA' }
  ];
  if (key === 'appSegments') {
    const named = ['Epic Hyperspace', 'Epic Haiku and Canto', 'PACS viewer', 'Lab information system', 'Pharmacy system', 'HR portal', 'Finance ERP', 'File shares'];
    return Array.from({ length: 142 }, (_, i) => ({ id: String(i), name: named[i] || `segment-${i}`, enabled: i % 9 !== 0, domainNames: named[i] ? [`${named[i].toLowerCase().replace(/\W+/g, '-')}.example.org`] : [],
      serverGroups: [{ id: String(500 + (i % 27)), name: `servers-${i % 27}` }] }));
  }
  if (key === 'segmentGroups') return Array.from({ length: 18 }, (_, i) => ({ id: String(i), name: `group-${i}` }));
  if (key === 'posture') return [['CrowdStrike ZTA score above 60', 'CROWDSTRIKE_ZTA_SCORE'], ['Disk encrypted', 'FULL_DISK_ENCRYPTION'], ['Domain joined', 'DOMAIN_JOINED'], ['Firewall on', 'FIREWALL'], ['Managed device certificate', 'CERTIFICATE_TRUST'], ['Windows 11 or later', 'OS_VERSION'], ['Detect antivirus', 'DETECT_ANTIVIRUS']]
    .map(([name, postureType], i) => ({ id: String(60 + i), name, postureType, platform: i < 5 ? 'windows,mac' : 'windows', postureUdid: 'never-used-in-ui' }));
  if (key === 'trustedNetworks') return ['Northside Campus wired', 'Lakeview Campus wired', "Riverbend Hospital wired", 'Corporate HQ', 'Pittsburgh Campus'].map((name, i) => ({ id: String(70 + i), name, networkId: 'n-' + i }));
  if (key === 'accessRules') return Array.from({ length: 64 }, (_, i) => ({ id: String(9000 + i), name: i < 6 ? ['Clinicians to Epic', 'Radiology to PACS', 'Pharmacy system', 'HR portal', 'Block unmanaged to EHR', 'Vendors to file shares'][i] : `rule-${i}`, action: i === 4 || i % 11 === 0 ? 'DENY' : 'ALLOW', disabled: i % 13 === 0 ? '1' : '0', conditions: i % 3 === 0 ? [{ operands: [{ objectType: 'POSTURE' }] }] : [] }));
  if (key === 'serverGroups') return Array.from({ length: 27 }, (_, i) => ({ id: String(500 + i), name: `servers-${i}`, appConnectorGroups: (i % 4 === 0 ? [i % 5, (i + 1) % 5] : [i % 5]).map(g => ({ id: String(800 + g), name: sites[g][3] })) }));
  return [];
}

function demoZdxGql(id) {
  const n = 120, now = Date.now();
  const names = ['A. Patel', 'J. Smith', 'M. Garcia', 'L. Chen', 'R. Okafor', 'S. Novak', 'D. Kim', 'T. Brown', 'P. Rossi', 'K. Nguyen', 'E. Haddad', 'B. Lee'];
  const locs = ['Northside Campus', 'Lakeview Campus', "Riverbend Hospital", 'Remote clinics', 'Road Warrior'];
  const v = x => ({ value: String(x) });
  const conn = nodes => ({ ZDX: { devices: { total_count: 12640, page_info: { has_next_page: true, end_cursor: 'demo' }, edges: nodes.map(node => ({ cursor: 'c', node })) } } });
  if (id === 'deviceHealth') return conn(Array.from({ length: n }, (_, i) => {
    const r = seeded(i * 3 + 1), bad = r < 0.12, mid = r < 0.3;
    const sc = k => Math.round(bad && seeded(i + k) < 0.5 ? 15 + 30 * seeded(i * k) : mid && seeded(i + k) < 0.4 ? 45 + 25 * seeded(i * k) : 80 + 20 * seeded(i * k));
    const parts = { cpu_usage_score: sc(1), disk_usage_score: sc(2), memory_usage_score: sc(3), wifi_signal_quality_score: sc(4), battery_score: sc(5), software_issues_score: sc(6) };
    return { id: v(5000 + i), name: v(`WS-${1000 + i}`), user_info: { user_name: v(names[i % 12]), loc_name: v(locs[i % 5]) }, profile: { os_name: i % 7 ? 'Microsoft Windows 11' : 'macOS', zcc_version: i % 4 ? '4.6.0.200' : '4.5.2.48' }, score_metrics: { device_health_score: Math.min(...Object.values(parts)) * 0.6 + 40 * (Object.values(parts).reduce((a, b) => a + b, 0) / 600), ...parts } };
  }));
  if (id === 'serviceState') {
    const zia = ['TUNNEL_FORWARDING', 'TUNNEL_FORWARDING', 'TUNNEL_FORWARDING', 'TUNNEL_FORWARDING', 'TUNNEL_FORWARDING', 'TUNNEL_FORWARDING', 'ON', 'CAPTIVE_PORTAL_ERROR', 'SERVER_DOWN_ERROR', 'OFF'];
    const zpa = ['ON', 'ON', 'ON', 'ON', 'ON', 'ON', 'ON', 'OFF', 'ZPA_UNTRUSTED_SERVER_CERT_ERROR', 'CONNECTING'];
    const tun = ['TUNNEL_2_0_DTLS', 'TUNNEL_2_0_DTLS', 'TUNNEL_2_0_DTLS', 'TUNNEL_2_0_TLS', 'TUNNEL_1_0'];
    const net = ['TRUSTED', 'TRUSTED', 'NON_TRUSTED', 'NON_TRUSTED', 'VPN_TRUSTED'];
    return conn(Array.from({ length: n }, (_, i) => ({ id: v(5000 + i), name: v(`WS-${1000 + i}`), profile: { zia_state: zia[Math.floor(seeded(i + 7) * zia.length)], zpa_state: zpa[Math.floor(seeded(i + 11) * zpa.length)], tunnel_type: tun[Math.floor(seeded(i + 13) * tun.length)], network_type: net[Math.floor(seeded(i + 17) * net.length)], zcc_version: i % 4 ? '4.6.0.200' : '4.5.2.48' } })));
  }
  if (id === 'wifi') return conn(Array.from({ length: n }, (_, i) => ({ id: v(5000 + i), name: v(`WS-${1000 + i}`), user_info: { user_name: v(names[i % 12]), loc_name: v(locs[i % 5]) }, wifi_metrics: i % 6 === 5 ? [] : [{ interface_name: v('Intel(R) Wi-Fi 6E AX211'), signal_quality: { avg: Math.round((seeded(i + 3) < 0.15 ? 35 + 25 * seeded(i) : 70 + 30 * seeded(i)) * 10) / 10, min: 20 }, rxmit_pct: { avg: Math.round((seeded(i + 5) < 0.15 ? 18 + 20 * seeded(i) : 2 + 6 * seeded(i)) * 10) / 10, max: 40 } }] })));
  if (id === 'crashEvents') {
    const ev = [['sys_application_hang', 'warn', 'Epic.exe'], ['sys_other_application_error', 'critical', 'PrinterLogicIdpAuthentication.exe'], ['sys_application_hang', 'warn', 'SystemSettings.exe'], ['sys_os_bsod', 'critical', null], ['sys_os_unexpected_shutdown', 'critical', null], ['sys_os_rebooted_after_crash', 'critical', null], ['sys_application_hang', 'warn', 'Teams.exe'], ['sys_other_application_error', 'critical', 'Epic.exe']];
    return { ZDX: { device_events: { total_count: 86, page_info: { end_cursor: '', has_next_page: false }, edges: Array.from({ length: 86 }, (_, k) => { const e = ev[Math.floor(seeded(k * 5) * ev.length)]; return { cursor: 'c', node: { device_id: String(5000 + (k * 7) % 40), device_name: `WS-${1000 + (k * 7) % 40}`, event_id: e[0], severity: e[1], timestamp: new Date(now - Math.floor(seeded(k) * 40) * 3600000).toISOString(), context: e[2] ? { name: e[2], version: '1.0' } : null } }; }) } } };
  }
  return {};
}

module.exports = { demoData, demoZins, demoZpa, demoZdxGql };

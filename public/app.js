// Admin app: dashboards (customize, reorder), settings (API keys, kiosk tokens), kiosk playlist.
'use strict';
(() => {
  const { esc, api, TYPES, renderWidgetBody, clearCache, apps } = Hub;
  const $ = (s, el = document) => el.querySelector(s);
  const main = $('#main');
  const nav = $('#nav-dashboards');
  let doc = null;          // { dashboards, kiosk }
  let editing = false;
  let saveTimer = null;
  let refreshTimer = null;

  // ---------- help pop-ups ----------
  const HELP = window.HUB_HELP || { types: {}, ui: {} };
  const helpBtn = (key, label = 'Help') => `<button type="button" class="help-i" data-help-ui="${esc(key)}" aria-label="${esc(label)}" aria-expanded="false">?</button>`;
  let helpOpen = null;
  function closeHelp() { if (helpOpen) { helpOpen.btn.setAttribute('aria-expanded', 'false'); helpOpen.pop.remove(); helpOpen = null; } }
  function openHelp(btn, html, title) {
    const again = helpOpen && helpOpen.btn === btn; closeHelp(); if (again) return;
    const pop = document.createElement('div');
    pop.className = 'help-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', title || 'Help');
    pop.innerHTML = `<div class="help-head"><strong>${esc(title || 'Help')}</strong><button type="button" class="icon help-close" aria-label="Close help">×</button></div>${html}`;
    (btn.closest('dialog') || document.body).appendChild(pop);
    const r = btn.getBoundingClientRect(), inDlg = btn.closest('dialog');
    const base = inDlg ? inDlg.getBoundingClientRect() : { left: -scrollX, top: -scrollY };
    const w = Math.min(360, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(r.left - base.left, (inDlg ? base.width : innerWidth) - w - 12)) + 'px';
    pop.style.top = (r.bottom - base.top + 6) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    helpOpen = { btn, pop };
    pop.querySelector('.help-close').onclick = () => { closeHelp(); btn.focus(); };
    pop.querySelector('.help-close').focus();
  }
  function typeHelpHtml(type) {
    const h = HELP.types[type]; const def = TYPES[type] || {};
    if (!h) return `<p>${esc(def.blurb || 'No help for this widget yet.')}</p>`;
    const views = def.views && def.views.length > 1 ? `<p class="help-row"><span>Ways to show it</span>${def.views.map(v => esc(Hub.VIEW_LABEL[v] || v)).join(', ')}</p>` : '';
    return `<p>${esc(h.what)}</p><p class="help-row"><span>Data</span>${esc(h.data)}</p><p class="help-row"><span>How to read it</span>${esc(h.read)}</p>${views}<p class="help-row"><span>Needs</span>${esc(h.needs)}</p>`;
  }
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-help-type]');
    if (t) { e.preventDefault(); e.stopPropagation(); return openHelp(t, typeHelpHtml(t.dataset.helpType), (TYPES[t.dataset.helpType] || {}).label || 'Widget'); }
    const u = e.target.closest('[data-help-ui]');
    if (u) { e.preventDefault(); e.stopPropagation(); return openHelp(u, `<p>${esc(HELP.ui[u.dataset.helpUi] || '')}</p>`, u.getAttribute('aria-label') || 'Help'); }
    if (helpOpen && !e.target.closest('.help-pop')) closeHelp();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && helpOpen) { const b = helpOpen.btn; closeHelp(); b.focus(); } });
  const applyTheme = theme => document.body.classList.toggle('dark', theme === 'dark');

  const RANGES = [[2, 'Last 2 hours'], [8, 'Last 8 hours'], [24, 'Last 24 hours'], [48, 'Last 48 hours'], [168, 'Last 7 days'], [336, 'Last 14 days']];
  const uid = p => p + Math.random().toString(36).slice(2, 9);
  const ON_LOCALHOST = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const kioskLink = token => `${location.protocol}//${ON_LOCALHOST ? 'THIS-COMPUTER' + (location.port ? ':' + location.port : '') : location.host}/kiosk?token=${token}`;
  const KIOSK_LINK_NOTE = ON_LOCALHOST
    ? 'Replace THIS-COMPUTER with this computer\'s network name or IP address, and start Pulse with HOST=0.0.0.0 so screens on your network can reach it.'
    : 'Open this link in the browser on the wall screen.';

  function toast(msg, kind = '') {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast show ' + kind;
    clearTimeout(t._h); t._h = setTimeout(() => { t.className = 'toast'; }, 3200);
  }
  // The page's own copy of dashboards stays the source of truth: a save never replaces it, so an
  // edit made while an earlier save is in flight is never lost. Saves run one at a time, newest last.
  let saving = Promise.resolve();
  let dirty = false;
  function putNow(keepalive) {
    dirty = false;
    saving = saving.then(() => api('/api/dashboards', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc), keepalive: Boolean(keepalive) }))
      .then(r => { if (r.json && r.json.rev != null) doc.rev = r.json.rev; $('#save-state').textContent = 'All changes saved'; })
      .catch(e => {
        dirty = true;
        // 409: another admin or tab saved first. Keep this page's edits on screen and say what to do.
        $('#save-state').textContent = e.status === 409 ? 'Not saved: changed elsewhere' : 'Not saved';
        toast(e.status === 409 ? e.message : 'Could not save: ' + e.message, 'bad');
      });
    return saving;
  }
  function save() {
    dirty = true;
    $('#save-state').textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => putNow(), 300);
    renderNav();
  }
  async function flushSave() { clearTimeout(saveTimer); if (dirty) await putNow(); else await saving; }
  window.addEventListener('pagehide', () => { if (dirty) putNow(true); });
  // PLAY: make sure the latest edits are saved before the kiosk opens.
  document.addEventListener('click', async e => {
    const a = e.target.closest('a.play-link'); if (!a) return;
    e.preventDefault();
    const win = window.open('about:blank', '_blank');
    await flushSave();
    if (win) win.location.href = a.getAttribute('href'); else location.href = a.getAttribute('href');
  });
  function current() { const id = (location.hash.match(/^#\/d\/(.+)$/) || [])[1]; return doc.dashboards.find(d => d.id === id); }

  // ---------- sidebar ----------
  function renderNav() {
    const cur = location.hash;
    nav.innerHTML = doc.dashboards.map((d, i) => `
      <li draggable="${editing}" data-i="${i}" class="${cur === '#/d/' + d.id ? 'active' : ''}">
        ${editing ? '<span class="grip" aria-hidden="true">⋮⋮</span>' : ''}
        <a href="#/d/${encodeURIComponent(d.id)}">${esc(d.name)}</a>
        ${editing ? `<span class="nav-move"><button class="icon" data-move="-1" data-i="${i}" aria-label="Move ${esc(d.name)} up">↑</button><button class="icon" data-move="1" data-i="${i}" aria-label="Move ${esc(d.name)} down">↓</button></span>` : ''}
      </li>`).join('');
    $('#nav-kiosk').classList.toggle('active', cur === '#/kiosk');
    $('#nav-settings').classList.toggle('active', cur === '#/settings');
    bindDrag(nav, 'li', (from, to) => { move(doc.dashboards, from, to); save(); renderNav(); });
    nav.querySelectorAll('[data-move]').forEach(b => b.onclick = e => {
      e.preventDefault(); const i = +b.dataset.i, j = i + +b.dataset.move;
      if (j < 0 || j >= doc.dashboards.length) return; move(doc.dashboards, i, j); save(); renderNav();
    });
  }
  const TEMPLATE_LABELS = { blank: ['Blank', 'Start empty and add widgets.'], servicedesk: ['Service desk', 'Worst app spotlight, alerts, poor users, device health and events.'], executive: ['Executive overview', 'Org score, app table, threats, incidents, shadow IT, IoT and alert history.'], security: ['Security posture', 'Z-Insights threats, incidents, web traffic, SaaS, shadow IT, IoT, firewall, ZIA locations and ZPA posture.'], zpa: ['Private access (ZPA)', 'Connector health, Private Service Edges, versions, certificate expiry, connector map and footprint.'], noc: ['NOC wallboard', 'Status board across every product, app × location heatmap, worst apps, alerts, connectors, Client Connector, ZIA, call quality, tunnels and firewall.'], endpoints: ['Endpoints and Client Connector', 'Fleet, OS mix, Client Connector versions, silent devices, Z-Tunnel versions, software inventory and call quality.'], network: ['Network and Zscaler cloud', 'User geography map, where latency builds up, Zscaler data centers, locations and web traffic.'], risk: ['Risk and AI', 'Risk360 score, attack stages, trend and top factors, generative AI usage with PHI/PII caution, incidents and shadow IT.'], threats: ['Threat operations', 'Web traffic trend, protocols, threats, threat classes, incidents by location and app, firewall.'], devicefleet: ['Device fleet (ZDX Advanced Plus)', 'Fleet-wide ZIA/ZPA service state, device health with what drags it down, crashes and hangs, Wi-Fi quality and software versions. Needs ZDX Advanced Plus.'], cloudapps: ['Cloud apps and AI', 'Cloud application traffic treemap, shadow IT mix, generative AI usage and sensitive data to AI apps, URL categories, network apps and firewall rules.'], troubleshoot: ['Service desk troubleshooting', 'App × location heatmap, devices hit by the top alert, deep traces and the slowest devices for the worst app.'] };
  function dashboardFromTemplate(key) {
    const t = Hub.TEMPLATES[key];
    return { id: uid('d'), name: t.name, sinceHours: t.sinceHours, theme: t.theme, widgets: t.widgets.map(w => ({ ...w, id: uid('w'), span: w.span || (TYPES[w.type] || {}).span || 3, options: { ...(w.options || {}) } })) };
  }
  $('#new-dashboard').onclick = () => {
    const dlg = $('#dialog');
    const labels = TEMPLATE_LABELS;
    dlg.innerHTML = `<form method="dialog" class="dlg"><h2>New dashboard</h2>
      <div class="picker">${Object.keys(Hub.TEMPLATES).map(k => `<button value="${k}" class="pick"><strong>${esc((labels[k] || [Hub.TEMPLATES[k].name])[0])}</strong><span>${esc((labels[k] || ['', ''])[1])}</span></button>`).join('')}</div>
      <div class="dlg-actions"><button value="" class="ghost">Cancel</button></div></form>`;
    dlg.onclose = () => {
      const t = Hub.TEMPLATES[dlg.returnValue]; if (!t) return;
      const d = dashboardFromTemplate(dlg.returnValue);
      doc.dashboards.push(d); doc.kiosk.playlist.push({ dashboardId: d.id, dwellSeconds: 30 }); save(); editing = dlg.returnValue === 'blank'; location.hash = '#/d/' + d.id; toast('Dashboard created and added to the kiosk playlist.');
    };
    dlg.showModal();
  };

  function move(arr, from, to) { const [x] = arr.splice(from, 1); arr.splice(to, 0, x); }
  function bindDrag(container, sel, onDrop) {
    let from = null;
    container.querySelectorAll(sel).forEach(el => {
      if (el.getAttribute('draggable') !== 'true') return;
      el.addEventListener('dragstart', e => { from = +el.dataset.i; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(from)); });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
      el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop'); });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('drop'); const to = +el.dataset.i; if (from != null && from !== to) onDrop(from, to); from = null; });
    });
  }

  // ---------- dashboard page ----------
  function renderDashboard(d) {
    clearInterval(refreshTimer);
    main.innerHTML = `
      <header class="page-head">
        <div>
          <p class="eyebrow"><span class="sq"></span>DASHBOARD</p>
          ${editing ? `<label class="sr" for="dash-name">Dashboard name</label><input id="dash-name" class="title-input" value="${esc(d.name)}">` : `<h1>${esc(d.name)}</h1>`}
          <p class="muted" id="asof"></p>
        </div>
        <div class="toolbar">
          <button id="theme" class="ghost" aria-pressed="${d.theme === 'dark'}" title="Switch between the dark NOC console and the light look">${d.theme === 'dark' ? '☀ Light' : '◐ Dark'}</button>${helpBtn('theme', 'About dark and light')}
          <label>Time range <select id="range">${RANGES.map(([v, l]) => `<option value="${v}" ${v === d.sinceHours ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${editing ? '<button id="add-widget">Add widget</button><button id="del-dash" class="ghost danger">Delete dashboard</button>' : '<button id="refresh" class="ghost">Refresh</button>'}
          <button id="toggle-edit" class="${editing ? 'primary' : 'ghost'}">${editing ? 'Done' : 'Customize'}</button>
          <a class="button primary cta play-link" href="/kiosk?start=${encodeURIComponent(d.id)}" target="_blank" rel="noopener">PLAY</a>
        </div>
      </header>
      ${editing ? '<p class="hint">Drag widgets to reorder them, or use the arrows. Change size and settings on each card.</p>' : ''}
      <section class="grid ${editing ? 'editing' : ''}" id="grid">
        ${d.widgets.length ? '' : `<div class="empty-state"><p>This dashboard has no widgets yet.</p><button id="empty-add" class="primary">Add a widget</button></div>`}
        ${d.widgets.map((w, i) => cardHtml(w, i)).join('')}
      </section>`;

    applyTheme(d.theme);
    $('#theme').onclick = () => { d.theme = d.theme === 'dark' ? 'light' : 'dark'; save(); renderDashboard(d); };
    $('#range').onchange = e => { d.sinceHours = +e.target.value; save(); clearCache(); loadWidgets(d); };
    $('#toggle-edit').onclick = () => { editing = !editing; renderNav(); renderDashboard(d); };
    if ($('#refresh')) $('#refresh').onclick = () => { clearCache(); loadWidgets(d); };
    if ($('#dash-name')) $('#dash-name').oninput = e => { d.name = e.target.value || 'Untitled'; save(); };
    if ($('#add-widget')) $('#add-widget').onclick = () => openAddWidget(d);
    if ($('#empty-add')) $('#empty-add').onclick = () => { editing = true; renderNav(); openAddWidget(d); };
    if ($('#del-dash')) $('#del-dash').onclick = () => {
      if (doc.dashboards.length < 2) return toast('Keep at least one dashboard.', 'bad');
      if (!confirm(`Delete "${d.name}"? Its widgets are removed too.`)) return;
      doc.dashboards = doc.dashboards.filter(x => x !== d);
      doc.kiosk.playlist = doc.kiosk.playlist.filter(p => p.dashboardId !== d.id);
      save(); location.hash = '#/d/' + doc.dashboards[0].id;
    };

    const grid = $('#grid');
    bindDrag(grid, '.card', (from, to) => { move(d.widgets, from, to); save(); renderDashboard(d); });
    grid.querySelectorAll('[data-act]').forEach(b => b.onclick = () => {
      const i = +b.dataset.i, w = d.widgets[i];
      if (b.dataset.act === 'remove') { d.widgets.splice(i, 1); save(); renderDashboard(d); }
      if (b.dataset.act === 'left' && i > 0) { move(d.widgets, i, i - 1); save(); renderDashboard(d); }
      if (b.dataset.act === 'right' && i < d.widgets.length - 1) { move(d.widgets, i, i + 1); save(); renderDashboard(d); }
      if (b.dataset.act === 'config') openConfig(d, w);
    });
    grid.querySelectorAll('select[data-size]').forEach(s => s.onchange = () => { d.widgets[+s.dataset.size].span = +s.value; save(); renderDashboard(d); });

    loadWidgets(d);
    refreshTimer = setInterval(() => { if (!editing) { clearCache(); loadWidgets(d); } }, 60000);
  }

  function cardHtml(w, i) {
    const def = TYPES[w.type] || { label: w.type, options: [] };
    return `<article class="card" style="grid-column: span ${w.span}" draggable="${editing}" data-i="${i}" data-wid="${esc(w.id)}">
      <header class="w-head">
        ${editing ? '<span class="grip" aria-hidden="true">⋮⋮</span>' : ''}
        <h2 class="w-title">${esc(def.label)}</h2>${def.tier ? `<span class="tier" title="Needs ZDX Advanced Plus">${esc(def.tier)}</span>` : ''}
        <button type="button" class="help-i" data-help-type="${esc(w.type)}" aria-label="About ${esc(def.label)}" aria-expanded="false">?</button>
        ${editing ? `<div class="w-tools">
          <label class="sr" for="size-${i}">Width</label>
          <select id="size-${i}" data-size="${i}">${[[2, 'Small'], [3, 'Half'], [4, 'Wide'], [6, 'Full']].map(([v, l]) => `<option value="${v}" ${v === w.span ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button class="icon" data-act="left" data-i="${i}" aria-label="Move earlier">←</button>
          <button class="icon" data-act="right" data-i="${i}" aria-label="Move later">→</button>
          ${def.options.length || (def.views && def.views.length > 1) ? `<button class="icon" data-act="config" data-i="${i}" aria-label="Widget settings">⚙</button>` : ''}
          <button class="icon" data-act="remove" data-i="${i}" aria-label="Remove widget">×</button>
        </div>` : ''}
      </header>
      <div class="w-body"><p class="loading">Loading…</p></div>
    </article>`;
  }

  function loadWidgets(d) {
    const ctx = { since: d.sinceHours };
    main.querySelectorAll('.card').forEach(el => {
      const w = d.widgets.find(x => x.id === el.dataset.wid);
      if (w) renderWidgetBody(el, w, ctx).then(updateAsOf);
    });
  }
  function updateAsOf() {
    const s = Hub.status(); const el = $('#asof');
    if (el && s.lastAsOf) el.textContent = `Data as of ${new Date(s.lastAsOf).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${window.__demo ? ' · sample data (demo mode)' : ''}`;
  }

  // ---------- dialogs ----------
  function openAddWidget(d) {
    const dlg = $('#dialog');
    const groups = ['NOC', 'ZDX', 'ZDX GraphQL', 'Client Connector', 'ZPA', 'ZIA', 'Z-Insights', 'Risk360', 'AI security', 'Other'];
    const note = { 'Z-Insights': 'ZIA analytics through OneAPI. Data runs 24–48 hours behind. Switch it on in Settings.', NOC: 'One status light per health check, across every product you switch on.', 'ZDX GraphQL': 'Fleet-wide device data in one call: health scores, ZIA/ZPA service state, Wi-Fi and crashes. Needs ZDX Advanced Plus (Advanced has REST only). Switch on ZDX GraphQL in Settings.', 'Client Connector': 'Enrolled devices from the Client Connector API. Needs a read-only Client Connector role and the API enabled for your tenant. Switch it on in Settings.', ZIA: 'ZIA configuration (activation, locations, tunnels, sandbox quota). Needs a read-only ZIA role. Switch it on in Settings.', Risk360: 'Risk domain of the Analytics API. Needs a Risk360 license; switch on Z-Insights in Settings.', 'AI security': 'Generative AI usage from the Analytics API. Counts only: prompt text is never pulled. Switch on Z-Insights in Settings.', ZPA: 'Private access health from the ZPA API. Needs the ZPA customer ID and a read-only ZPA role. Switch it on in Settings.' };
    dlg.innerHTML = `<form method="dialog" class="dlg">
      <h2>Add a widget</h2>
      ${groups.map(g => `<h3 class="pick-group">${esc(g)}</h3>${note[g] ? `<p class="muted small">${esc(note[g])}</p>` : ''}
        <div class="picker">${Object.entries(TYPES).filter(([, t]) => t.group === g).map(([k, t]) => `<button value="${k}" class="pick"><strong>${esc(t.label)}${t.tier ? ` <span class="tier">${esc(t.tier)}</span>` : ''}</strong><span>${esc(t.blurb)}</span>${HELP.types[k] ? `<small class="pick-needs">${esc(String(HELP.types[k].needs).split('. ')[0].replace(/\.$/, ''))}.</small>` : ''}</button>`).join('')}</div>`).join('')}
      <div class="dlg-actions"><button value="" class="ghost">Cancel</button></div></form>`;
    dlg.onclose = () => {
      const type = dlg.returnValue; if (!type || !TYPES[type]) return;
      const opts = TYPES[type].options;
      const options = {};
      if (opts.includes('app')) options.appId = 'worst';
      if (opts.includes('metric')) options.metric = 'pft';
      if (opts.includes('note')) { options.title = 'Note'; options.text = ''; }
      if (opts.includes('minDevices')) { options.minDevices = 0; options.sort = 'recent'; }
      if (opts.includes('days')) options.days = 7;
      if (opts.includes('days14')) options.days = 14;
      if (opts.includes('appsTable')) { options.mode = 'worst'; options.count = 5; options.compact = false; }
      if (opts.includes('level')) options.level = 'auto';
      if (opts.includes('certDays')) options.days = 60;
      if (opts.includes('staleDays')) options.days = 7;
      if (opts.includes('callApp')) options.appId = 'auto';
      if (opts.includes('unit')) options.unit = 'transactions';
      const w = { id: uid('w'), type, span: TYPES[type].span, options };
      d.widgets.push(w); save(); renderDashboard(d);
      if (TYPES[type].options.length) openConfig(d, w);
    };
    dlg.showModal();
  }

  async function openConfig(d, w) {
    const def = TYPES[w.type]; const o = w.options || (w.options = {});
    const dlg = $('#dialog');
    let appOpts = '<option value="worst">Lowest-scoring app (changes automatically)</option>';
    let appList = [];
    if (def.options.includes('app') || def.options.includes('appsTable')) {
      try { appList = (await apps(d.sinceHours)).sort((a, b) => a.name.localeCompare(b.name)); } catch { /* shown below */ }
    }
    if (def.options.includes('callApp')) {
      appOpts = '<option value="auto">Teams, Zoom or Webex (found automatically)</option>';
      try { (await apps(d.sinceHours)).sort((a, b) => a.name.localeCompare(b.name)).forEach(a => { appOpts += `<option value="${esc(a.id)}" ${String(a.id) === String(o.appId) ? 'selected' : ''}>${esc(a.name)}</option>`; }); }
      catch (e) { toast('Could not load apps: ' + e.message, 'bad'); }
    }
    if (def.options.includes('app')) {
      try { (await apps(d.sinceHours)).sort((a, b) => a.name.localeCompare(b.name)).forEach(a => { appOpts += `<option value="${esc(a.id)}" ${String(a.id) === String(o.appId) ? 'selected' : ''}>${esc(a.name)}</option>`; }); }
      catch (e) { toast('Could not load apps: ' + e.message, 'bad'); }
    }
    dlg.innerHTML = `<form method="dialog" class="dlg">
      <h2>${esc(def.label)} settings</h2>
      ${def.options.includes('app') || def.options.includes('callApp') ? `<label>App<select name="appId">${appOpts}</select></label>` : ''}
      ${def.options.includes('unit') ? `<label>Measure by<select name="unit"><option value="transactions" ${o.unit !== 'bytes' ? 'selected' : ''}>Transactions</option><option value="bytes" ${o.unit === 'bytes' ? 'selected' : ''}>Bytes</option></select></label>` : ''}
      ${def.options.includes('staleDays') ? `<label>Count a device as silent after<select name="days">${[7, 14, 30, 60, 90].map(v => `<option value="${v}" ${Number(o.days || 7) === v ? 'selected' : ''}>${v} days</option>`).join('')}</select></label>` : ''}
      ${def.options.includes('software') ? `<label>Product (optional)<input name="text" value="${esc(o.text || '')}" maxlength="80" placeholder="e.g. Epic, Citrix, Teams"><small>Leave blank for the most installed software, or name a product to see its versions.</small></label>` : ''}
      ${def.options.includes('metric') ? `<label>Metric<select name="metric">${[['pft', 'Page fetch time'], ['dns', 'DNS time'], ['availability', 'Availability']].map(([v, l]) => `<option value="${v}" ${o.metric === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      ${def.options.includes('note') ? `<label>Heading<input name="title" value="${esc(o.title || '')}" maxlength="80"></label><label>Text<textarea name="text" rows="4" maxlength="2000">${esc(o.text || '')}</textarea></label>` : ''}
      ${def.options.includes('minDevices') ? `<label>Hide alerts affecting fewer than<input name="minDevices" type="number" min="0" max="100000" value="${esc(o.minDevices ?? 0)}"><small>devices (0 shows every alert)</small></label>
        <label>Sort by<select name="sort"><option value="recent" ${o.sort !== 'devices' ? 'selected' : ''}>Most recent first</option><option value="devices" ${o.sort === 'devices' ? 'selected' : ''}>Most devices first</option></select></label>` : ''}
      ${def.views && def.views.length > 1 ? `<label><span class="lbl">Show as ${helpBtn('views', 'About views')}</span><select name="view">${def.views.map(v => `<option value="${v}" ${(o.view || def.views[0]) === v ? 'selected' : ''}>${esc(Hub.VIEW_LABEL[v] || v)}</option>`).join('')}</select></label>` : ''}
      ${def.options.includes('thresholds') || (def.views && def.views.includes('line')) ? `<fieldset class="thr-fields"><legend>Threshold lines ${helpBtn('thresholds', 'About thresholds')}</legend><label>Warning at<input name="warn" type="number" step="any" value="${esc(o.warn ?? '')}" placeholder="default"></label><label>Critical at<input name="crit" type="number" step="any" value="${esc(o.crit ?? '')}" placeholder="default"></label></fieldset>` : ''}
      ${def.options.includes('days') ? `<label>Period<select name="days">${(def.periods || (w.type.startsWith('risk-') ? [7, 14, 30, 60, 90] : [7, 14, 30])).map(v => `<option value="${v}" ${Number(o.days || 7) === v ? 'selected' : ''}>${v === 1 ? 'Last day' : `Last ${v} days`} (ending 2 days ago)</option>`).join('')}</select>${def.periods ? '<small>Zscaler offers only these periods for this report.</small>' : ''}</label>` : ''}
      ${def.options.includes('appsTable') ? `<label>Show<select name="mode">${[['worst', 'Worst-performing apps'], ['best', 'Best-performing apps'], ['selected', 'Only the apps I pick'], ['all', 'All apps']].map(([v, l]) => `<option value="${v}" ${(o.mode || 'worst') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>How many<select name="count">${[3, 5, 10, 15].map(v => `<option value="${v}" ${Number(o.count || 5) === v ? 'selected' : ''}>${v}</option>`).join('')}</select><small>Used for worst and best.</small></label>
        <fieldset class="app-pick"><legend>Apps to show (for "Only the apps I pick")</legend>${appList.length ? appList.map(a => `<label class="check"><input type="checkbox" name="appIds" value="${esc(a.id)}" ${(o.appIds || []).map(String).includes(String(a.id)) ? 'checked' : ''}> ${esc(a.name)}</label>`).join('') : '<p class="muted">Apps could not be loaded.</p>'}</fieldset>
        <label class="check"><input type="checkbox" name="compact" ${o.compact ? 'checked' : ''}> Compact: app, score and region only</label>` : ''}
      ${def.options.includes('level') ? `<label>Map level<select name="level">${[['auto', 'Automatic (US states when most users are in the US)'], ['country', 'World, by country'], ['state', 'United States, by state']].map(([v, l]) => `<option value="${v}" ${(o.level || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      ${def.options.includes('certDays') ? `<label>Warn about certificates expiring within<select name="days">${[30, 60, 90].map(v => `<option value="${v}" ${Number(o.days || 60) === v ? 'selected' : ''}>${v} days</option>`).join('')}</select></label>` : ''}
      ${def.options.includes('days14') ? `<label>Period<select name="days">${[7, 14].map(v => `<option value="${v}" ${Number(o.days || 14) === v ? 'selected' : ''}>Last ${v} days</option>`).join('')}</select></label>` : ''}
      <div class="dlg-actions"><button value="" class="ghost">Cancel</button><button value="ok" class="primary">Save</button></div></form>`;
    if (o.appId && $('select[name=appId]', dlg)) $('select[name=appId]', dlg).value = String(o.appId);
    dlg.onclose = () => {
      if (dlg.returnValue !== 'ok') return;
      const f = new FormData($('form', dlg));
      if (def.options.includes('appsTable')) { o.appIds = f.getAll('appIds'); o.compact = f.get('compact') === 'on'; }
      for (const [k, v] of f.entries()) { if (k === 'appIds' || k === 'compact') continue; if ((k === 'warn' || k === 'crit')) { o[k] = v === '' ? undefined : Number(v); continue; } o[k] = ['minDevices', 'days', 'count'].includes(k) ? Number(v) : v; }
      save(); renderDashboard(d);
    };
    dlg.showModal();
  }

  // ---------- settings page ----------
  async function renderSettings() {
    clearInterval(refreshTimer);
    let s, tokens = [];
    try { s = (await api('/api/settings')).json; tokens = (await api('/api/kiosk-tokens')).json; }
    catch (e) { main.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    main.innerHTML = `
      <header class="page-head"><div><p class="eyebrow"><span class="sq"></span>SETTINGS</p><h1>API keys and kiosk tokens</h1></div><div class="toolbar"><a class="button ghost" href="#/setup">Run setup wizard</a></div></header>
      <section class="panel">
        <h2>OneAPI connection (read-only)</h2>
        <p class="muted">One ZIdentity API client signs in for every product. Give it a view-only role for each product you switch on. Pulse only sends GET requests to a fixed list of ZDX read endpoints, and only runs a fixed set of read-only Z-Insights queries, so it can't change anything.</p>
        <form id="settings" class="form">
          <fieldset class="products"><legend>Products to pull data from ${helpBtn('products', 'About products')}</legend>
            <label class="check"><input name="p_zdx" type="checkbox" ${s.products.zdx ? 'checked' : ''}> ZDX (digital experience) <small class="mono">${esc(s.apiBase)}</small></label>
            <label class="check"><input name="p_zins" type="checkbox" ${s.products.zins ? 'checked' : ''}> Z-Insights (ZIA analytics) <small class="mono">${esc(s.zinsUrl)}</small></label>
            <label class="check"><input name="p_zpa" type="checkbox" ${s.products.zpa ? 'checked' : ''}> ZPA (private access health) <small class="mono">${esc(s.zpaBase)}</small></label>
            <label class="check"><input name="p_zcc" type="checkbox" ${s.products.zcc ? 'checked' : ''}> Client Connector (enrolled devices) <small class="mono">${esc(s.zccBase)}</small></label>
            <label class="check"><input name="p_zia" type="checkbox" ${s.products.zia ? 'checked' : ''}> ZIA configuration (activation, locations, tunnels) <small class="mono">${esc(s.ziaBase)}</small></label>
            <label class="check"><input name="p_zdxgql" type="checkbox" ${s.products.zdxgql ? 'checked' : ''}> ZDX GraphQL <span class="tier">ZDX ADV+</span> (fleet-wide device data; needs ZDX Advanced Plus) <small class="mono">${esc(s.zinsUrl)}</small></label>
            <label><span class="lbl">ZPA customer ID ${helpBtn('zpaCustomerId', 'About the ZPA customer ID')}</span><input name="zpaCustomerId" value="${esc(s.zpaCustomerId || '')}" inputmode="numeric" placeholder="18-digit number" autocomplete="off"><small>Your ZPA tenant ID, from the ZPA Admin Portal (Administration › API Keys or Company).</small></label>
            <small>Give the API client a read-only role for each product you switch on. Z-Insights needs a ZIA role; its data runs 24–48 hours behind.</small>
          </fieldset>
          <label><span class="lbl">Vanity domain ${helpBtn('vanity', 'About the vanity domain')}</span><input name="vanityDomain" value="${esc(s.vanityDomain)}" placeholder="acme" autocomplete="off" ${s.fromEnv.vanityDomain ? 'disabled' : ''}><small>Token URL: <span class="mono">${esc(s.tokenUrl || 'https://<vanity>.zslogin.net/oauth2/v1/token')}</span></small></label>
          <label><span class="lbl">Client ID ${helpBtn('clientId', 'About the client ID')}</span><input name="clientId" value="${esc(s.clientId)}" autocomplete="off" ${s.fromEnv.clientId ? 'disabled' : ''}></label>
          <label><span class="lbl">Client secret ${helpBtn('clientSecret', 'About the client secret')}</span><input name="clientSecret" type="password" autocomplete="new-password" placeholder="${s.hasSecret ? 'Saved ' + esc(s.secretHint) + '. Leave blank to keep it.' : 'Paste the client secret'}" ${s.fromEnv.clientSecret ? 'disabled' : ''}>
            <small>${s.fromEnv.clientSecret ? 'Set by the ZDX_CLIENT_SECRET environment variable and kept in memory only.' : 'Encrypted with AES-256-GCM using a key made from the admin password. Never written in plain text and never sent back to the browser.'}</small></label>
          <details><summary>Advanced</summary>
            <label>Cloud (leave blank for production)<input name="cloud" value="${esc(s.cloud)}" placeholder="blank = api.zsapi.net"><small>API base: <span class="mono">${esc(s.apiBase)}</span></small></label>
            <label>Token audience<input name="audience" value="${esc(s.audience)}"></label>
          </details>
          <fieldset class="products"><legend>Street map for the Access map ${helpBtn('map', 'About map tiles')}</legend>
            <label>Map tiles<select name="mapProvider">
              <option value="builtin" ${!['osm', 'carto', 'custom'].includes(s.map.provider) ? 'selected' : ''}>Built in (country and state outlines; nothing loads from the internet)</option>
              <option value="osm" ${s.map.provider === 'osm' ? 'selected' : ''}>OpenStreetMap (street detail, no key; light use only)</option>
              <option value="carto" ${s.map.provider === 'carto' ? 'selected' : ''}>CARTO (free API key from carto.com/basemaps/apikey)</option>
              <option value="custom" ${s.map.provider === 'custom' ? 'selected' : ''}>Custom tile URL</option></select></label>
            <label>CARTO API key<input name="cartoKey" type="password" autocomplete="off" placeholder="${s.map.hasCartoKey ? 'Saved. Leave blank to keep it.' : 'Paste the key CARTO emails you'}"><small>Tile URLs carry this key to the browser, so restrict it to this Pulse server's address in CARTO.</small></label>
            <label>CARTO style<select name="cartoStyle"><option value="voyager" ${s.map.cartoStyle !== 'light_all' ? 'selected' : ''}>Voyager (colour)</option><option value="light_all" ${s.map.cartoStyle === 'light_all' ? 'selected' : ''}>Positron (light grey)</option></select><small>Kiosk screens use CARTO's dark style automatically.</small></label>
            <label>Custom tile URL<input name="customUrl" value="${esc(s.map.customUrl || '')}" placeholder="https://tiles.example.com/{z}/{x}/{y}.png"><small>Must be https and contain {z}, {x} and {y}.</small></label>
            <label>Custom attribution<input name="customAttribution" value="${esc(s.map.customAttribution || '')}" placeholder="© Your map provider"></label>
          </fieldset>
          <label><span class="lbl">Server cache and kiosk poll interval (seconds) ${helpBtn('poll', 'About the poll interval')}</span><input name="pollSeconds" type="number" min="60" max="3600" value="${esc(s.pollSeconds)}"></label>
          <label class="check"><input name="demoMode" type="checkbox" ${s.demoMode ? 'checked' : ''}> Demo mode (sample data, no API calls) ${helpBtn('demo', 'About demo mode')}</label>
          <div class="row">
            <button class="primary" type="submit">Save</button>
            <button type="button" id="test" class="ghost">Test connection</button>
            ${s.hasSecret && !s.fromEnv.clientSecret ? '<button type="button" id="clear-secret" class="ghost danger">Remove saved secret</button>' : ''}
          </div>
          <p id="test-result" role="status"></p>
        </form>
      </section>
      <section class="panel">
        <h2>Kiosk tokens ${helpBtn('tokens', 'About kiosk tokens')}</h2>
        <p class="muted">Each wall screen gets its own token. A token can only view dashboards and data. Revoke it here to cut a screen off.</p>
        <form id="new-token" class="row"><label class="grow">Screen name<input name="name" placeholder="Executive floor screen" maxlength="60"></label><button class="primary">Create token</button></form>
        <div id="token-out"></div>
        <ul class="tokens">${tokens.length ? tokens.map(t => `<li><span><strong>${esc(t.name)}</strong> <span class="muted">ending ${esc(t.hint)} · created ${esc(new Date(t.created).toLocaleDateString())}</span></span><button class="ghost danger" data-revoke="${esc(t.id)}">Revoke</button></li>`).join('') : '<li class="muted">No kiosk tokens yet.</li>'}</ul>
      </section>
      <section class="panel">
        <h2>Admin password ${helpBtn('adminPassword', 'About the admin password')}</h2>
        ${window.__status && window.__status.passwordFromEnv
          ? '<p class="muted">The admin password is set by the PULSE_ADMIN_PASSWORD environment variable. Change it there, then run Pulse once with <span class="mono">--reset-secrets</span> and enter the client secret again.</p>'
          : `<p class="muted">The admin password signs you in and unlocks the encrypted secrets. Changing it re-encrypts them with a new key.</p>
        <form id="change-pw" class="form two-col"><label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
          <label>New password (12 characters or more)<input name="next" type="password" autocomplete="new-password" minlength="12" required></label><label>New password again<input name="again" type="password" autocomplete="new-password" minlength="12" required></label>
          <div class="row"><button class="primary">Change password</button></div></form>`}
      </section>
      <section class="panel privacy" id="privacy">${privacyHtml()}</section>`;
    if ($('#change-pw')) $('#change-pw').onsubmit = async e => {
      e.preventDefault(); const f = new FormData(e.target);
      // A typo here would lock the secrets behind a password nobody knows, so ask for it twice.
      if (f.get('next') !== f.get('again')) return toast('The two new passwords don\'t match.', 'bad');
      try { await api('/api/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current: f.get('current'), next: f.get('next') }) }); e.target.reset(); toast('Password changed. Secrets re-encrypted.'); }
      catch (err) { toast(err.message, 'bad'); }
    };

    $('#settings').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const body = { vanityDomain: f.get('vanityDomain') ?? undefined, clientId: f.get('clientId') ?? undefined, clientSecret: f.get('clientSecret') || undefined, cloud: f.get('cloud') ?? '', audience: f.get('audience') || undefined, pollSeconds: +f.get('pollSeconds'), demoMode: f.get('demoMode') === 'on', products: { zdx: f.get('p_zdx') === 'on', zins: f.get('p_zins') === 'on', zpa: f.get('p_zpa') === 'on', zcc: f.get('p_zcc') === 'on', zia: f.get('p_zia') === 'on', zdxgql: f.get('p_zdxgql') === 'on' }, zpaCustomerId: f.get('zpaCustomerId') ?? undefined, map: { provider: f.get('mapProvider'), cartoKey: f.get('cartoKey') || undefined, cartoStyle: f.get('cartoStyle'), customUrl: f.get('customUrl') ?? '', customAttribution: f.get('customAttribution') ?? '' } };
      try { await api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); clearCache(); await refreshStatus(); toast('Settings saved.'); renderSettings(); }
      catch (err) { toast(err.message, 'bad'); }
    };
    $('#test').onclick = async () => {
      const out = $('#test-result'); out.textContent = 'Testing…'; out.className = '';
      try {
        const r = (await api('/api/settings/test', { method: 'POST' })).json;
        out.className = '';
        const lines = `<ul class="results">${(r.results || []).map(x => `<li class="${x.ok ? 'ok' : 'error'}"><strong>${x.ok ? '✓' : '✕'} ${esc(x.product)}:</strong> ${esc(x.message)}</li>`).join('')}</ul>`;
        if (r.ok && s.demoMode) {
          out.innerHTML = `${lines}<p>Dashboards are still showing sample data because demo mode is on. <button type="button" id="go-live" class="primary">Switch to live data</button></p>`;
          $('#go-live').onclick = async () => {
            await api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ demoMode: false }) });
            clearCache(); await refreshStatus(); toast('Live ZDX data is on.');
            location.hash = '#/d/' + doc.dashboards[0].id;
          };
        } else out.innerHTML = lines + (!(r.results || []).some(x => x.product !== 'OneAPI sign-in') ? '<p class="muted">No products are switched on.</p>' : '');
      }
      catch (err) { out.textContent = err.message; out.className = 'error'; }
    };
    if ($('#clear-secret')) $('#clear-secret').onclick = async () => {
      if (!confirm('Remove the saved client secret?')) return;
      await api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clearSecret: true }) }); renderSettings();
    };
    $('#new-token').onsubmit = async e => {
      e.preventDefault();
      const name = new FormData(e.target).get('name') || 'Kiosk screen';
      const r = (await api('/api/kiosk-tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })).json;
      const link = kioskLink(r.token);
      await renderSettings();
      $('#token-out').innerHTML = `<div class="callout"><strong>Copy this now. It won't be shown again.</strong>
        <p>Token: <span class="mono sel">${esc(r.token)}</span></p>
        <p>Kiosk link: <span class="mono sel">${esc(link)}</span></p>
        <p class="muted">${esc(KIOSK_LINK_NOTE)}</p></div>`;
    };
    main.querySelectorAll('[data-revoke]').forEach(b => b.onclick = async () => {
      if (!confirm('Revoke this kiosk token? That screen stops updating.')) return;
      await api('/api/kiosk-tokens/' + encodeURIComponent(b.dataset.revoke), { method: 'DELETE' }); renderSettings();
    });
  }

  // ---------- kiosk playlist page ----------
  function renderKiosk() {
    clearInterval(refreshTimer);
    const k = doc.kiosk;
    const name = id => (doc.dashboards.find(d => d.id === id) || {}).name || id;
    main.innerHTML = `
      <header class="page-head"><div><p class="eyebrow"><span class="sq"></span>KIOSK MODE</p><h1>Playlist for wall screens ${helpBtn('playlist', 'About the playlist')}</h1>
        <p class="muted">Screens rotate through these dashboards in order. Add as many as you like; open screens pick up changes within 15 seconds.</p></div>
        <div class="toolbar"><a class="button primary cta play-link" href="/kiosk" target="_blank" rel="noopener">PLAY</a></div></header>
      <section class="panel">
        <ol class="playlist" id="playlist">${k.playlist.map((p, i) => `
          <li draggable="true" data-i="${i}"><span class="grip" aria-hidden="true">⋮⋮</span>
            <strong class="grow">${esc(name(p.dashboardId))}</strong>
            <label>Show for <input type="number" min="10" max="600" value="${p.dwellSeconds}" data-dwell="${i}"> s</label>
            <button class="icon" data-pmove="-1" data-i="${i}" aria-label="Move up">↑</button>
            <button class="icon" data-pmove="1" data-i="${i}" aria-label="Move down">↓</button>
            <button class="icon" data-premove="${i}" aria-label="Remove from playlist">×</button></li>`).join('') || '<li class="muted">The playlist is empty. Add a dashboard below.</li>'}
        </ol>
        <form id="add-slide" class="row">
          <label class="grow">Dashboard<select name="dashboardId">${doc.dashboards.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label>
          <label>Show for<input name="dwell" type="number" min="10" max="600" value="30"></label>
          <button class="primary">Add to playlist</button>
        </form>
        ${(() => { const missing = doc.dashboards.filter(d => !k.playlist.some(p => p.dashboardId === d.id)); return missing.length ? `<div class="row" style="margin-top:12px"><p class="muted grow">Not in the playlist yet: ${missing.map(d => esc(d.name)).join(', ')}</p><button type="button" id="add-all" class="ghost">Add all ${missing.length}</button></div>` : '<p class="muted" style="margin-top:12px">Every dashboard is in the playlist.</p>'; })()}
        <p class="muted small">${k.playlist.length} dashboards in the playlist · one full loop takes ${Math.round(k.playlist.reduce((t, p) => t + p.dwellSeconds, 0) / 6) / 10} minutes.</p>
      </section>
      <section class="panel">
        <h2>Refresh ${helpBtn('kioskPoll', 'About kiosk refresh')}</h2>
        <label>Kiosk screens fetch new data every<input id="kpoll" type="number" min="60" max="3600" value="${k.pollSeconds}"> seconds</label>
        <p class="muted">Screens read from this Pulse server, not from ZDX, so more screens don't mean more ZDX API calls. Hourly ZDX metrics only change once an hour.</p>
      </section>`;
    const pl = $('#playlist');
    bindDrag(pl, 'li[draggable=true]', (from, to) => { move(k.playlist, from, to); save(); renderKiosk(); });
    pl.querySelectorAll('[data-dwell]').forEach(inp => inp.onchange = () => { k.playlist[+inp.dataset.dwell].dwellSeconds = Math.max(10, Math.min(600, +inp.value || 30)); save(); });
    pl.querySelectorAll('[data-pmove]').forEach(b => b.onclick = () => { const i = +b.dataset.i, j = i + +b.dataset.pmove; if (j >= 0 && j < k.playlist.length) { move(k.playlist, i, j); save(); renderKiosk(); } });
    pl.querySelectorAll('[data-premove]').forEach(b => b.onclick = () => { k.playlist.splice(+b.dataset.premove, 1); save(); renderKiosk(); });
    $('#add-slide').onsubmit = e => { e.preventDefault(); const f = new FormData(e.target); k.playlist.push({ dashboardId: f.get('dashboardId'), dwellSeconds: Math.max(10, Math.min(600, +f.get('dwell') || 30)) }); save(); renderKiosk(); };
    if ($('#add-all')) $('#add-all').onclick = () => { doc.dashboards.filter(d => !k.playlist.some(p => p.dashboardId === d.id)).forEach(d => k.playlist.push({ dashboardId: d.id, dwellSeconds: 30 })); save(); renderKiosk(); };
    $('#kpoll').onchange = e => { k.pollSeconds = Math.max(60, Math.min(3600, +e.target.value || 300)); save(); };
  }

  // ---------- first-launch setup wizard ----------
  const wiz = { step: 0, products: null, results: null, token: null, demo: false };
  const STEPS = ['Welcome', 'Create the API client', 'Connect and test', 'Starter dashboards', 'Kiosk screens', 'Done'];
  const PRODUCT_GUIDE = [
    ['zdx', 'ZDX (digital experience)', 'A read-only (view-only) ZDX role. The ZDX API needs ZDX Advanced or Advanced Plus; ZDX Standard has no API access.'],
    ['zdxgql', 'ZDX GraphQL (ZDX Advanced Plus only)', 'The same read-only ZDX role. Fleet-wide device health, ZIA/ZPA service state, Wi-Fi and crashes. Only works with ZDX Advanced Plus; leave it off on ZDX Advanced.'],
    ['zins', 'Analytics API: Z-Insights, Cloud Application, Risk360 and AI usage', 'A ZIA role with analytics (insights) view access. Risk360 widgets also need a Risk360 license. Data runs 24–48 hours behind.'],
    ['zpa', 'ZPA (private access health)', 'A read-only ZPA admin role. You also need the ZPA customer ID from the ZPA Admin Portal.'],
    ['zcc', 'Client Connector (enrolled devices)', 'A read-only Client Connector role with no device removal rights. The Client Connector API may need to be turned on by Zscaler Support.'],
    ['zia', 'ZIA configuration (activation, locations, tunnels)', 'A read-only ZIA admin role.']
  ];
  const putSettings = body => api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  async function finishSetup(goTo) {
    Object.assign(wiz, { step: 0, products: null, results: null, token: null, demo: false });
    try { await putSettings({ setupDone: true }); } catch { /* the wizard can be run again from Settings */ }
    await refreshStatus();
    location.hash = '#/d/' + (goTo || doc.dashboards[0].id);
  }
  function hintFor(r) {
    const m = String(r.message || '');
    if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(m)) return 'Pulse couldn\'t reach Zscaler. Check that this computer can reach *.zslogin.net and api.zsapi.net (proxy or firewall), and that the vanity domain is right.';
    if (/401|invalid_client|unauthor/i.test(m)) return 'Check the client ID and secret, and that the vanity domain is right.';
    if (/403|forbidden|role|scope/i.test(m)) return `Add a read-only ${r.product} role to the API client in ZIdentity.`;
    if (/404/.test(m)) return 'The API isn\'t enabled for this tenant, or the customer ID is wrong.';
    if (/customer id/i.test(m)) return 'Enter the ZPA customer ID above.';
    return '';
  }

  async function renderSetup() {
    clearInterval(refreshTimer); applyTheme('light');
    let s;
    try { s = (await api('/api/settings')).json; } catch (e) { main.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    if (!wiz.products) wiz.products = { ...s.products };
    const step = wiz.step;
    const stepper = `<ol class="stepper" aria-label="Setup steps">${STEPS.map((n, i) => `<li class="${i < step ? 'done' : i === step ? 'current' : ''}" ${i === step ? 'aria-current="step"' : ''}><span class="st-n" aria-hidden="true">${i < step ? '✓' : i + 1}</span><span>${esc(n)}</span></li>`).join('')}</ol>`;
    const nav = (back, next, nextLabel = 'Continue') => `<div class="wiz-nav">${back ? '<button type="button" id="wiz-back" class="ghost">Back</button>' : '<span></span>'}${next ? `<button type="button" id="wiz-next" class="primary">${esc(nextLabel)}</button>` : ''}</div>`;
    let body = '';

    if (step === 0) body = `
      <p class="lead">ZTP Pulse turns read-only Zscaler API data into customizable dashboards and NOC wall screens: ZDX, Client Connector, ZPA, ZIA, the Analytics API (Z-Insights), Risk360 and generative AI usage.</p>
      <ul class="wiz-points"><li>It only reads. It sends GET requests to a fixed list of endpoints and a fixed set of analytics queries, so it can't change anything in Zscaler.</li><li>The API secret stays on this computer, encrypted with a key made from your admin password. Browsers and kiosk screens never see it.</li><li>Prompt text from AI apps is never pulled, so no PHI or PII from prompts reaches Pulse. <a href="#/privacy">What Pulse stores</a></li></ul>
      <div class="wiz-choices">
        <button type="button" class="pick" id="wiz-live"><strong>Connect my Zscaler tenant</strong><span>About 10 minutes: create a read-only API client, connect it, then pick dashboards.</span></button>
        <button type="button" class="pick" id="wiz-demo"><strong>Explore with sample data first</strong><span>Skip the API client for now. You can connect later from Settings.</span></button>
      </div>`;

    if (step === 1) body = `
      <p class="lead">Pick the products you want on dashboards, then create one API client in ZIdentity with a read-only role for each.</p>
      <fieldset class="products wiz-products"><legend>Products to connect ${helpBtn('products', 'About products')}</legend>
        ${PRODUCT_GUIDE.map(([k, label, role]) => `<label class="check wiz-prod"><input type="checkbox" name="${k}" ${wiz.products[k] ? 'checked' : ''}><span><strong>${esc(label)}</strong><small>${esc(role)}</small></span></label>`).join('')}
      </fieldset>
      <h2>In ZIdentity</h2>
      <ol class="wiz-steps">
        <li>Sign in to your ZIdentity admin portal (your <span class="mono">&lt;vanity&gt;.zslogin.net</span> address) as an administrator.</li>
        <li>Go to <strong>Integration › API Clients</strong> and add an API client.</li>
        <li>Name it something like <span class="mono">ZTP Pulse (read-only)</span> and choose <strong>client secret</strong> authentication.</li>
        <li>Under the client's resources, add each product you ticked above and give it the <strong>read-only</strong> role described next to it. Don't grant edit or admin roles: Pulse never needs them.</li>
        <li>Save, then copy the <strong>client ID</strong> and <strong>client secret</strong>. The secret is shown only once.</li>
      </ol>
      <p class="muted small">Menu names can differ slightly between ZIdentity releases. If a product isn't listed under the client's resources, that product may not be licensed or may not be on OneAPI yet for your tenant.</p>
      ${nav(true, true, 'I have the client ID and secret')}`;

    if (step === 2) {
      const res = wiz.results;
      body = `
      <p class="lead">Enter the API client details. Pulse signs in, then makes one read-only call per product.</p>
      <form id="wiz-conn" class="form">
        <label><span class="lbl">Vanity domain ${helpBtn('vanity', 'About the vanity domain')}</span><input name="vanityDomain" value="${esc(s.vanityDomain)}" placeholder="acme" autocomplete="off" required ${s.fromEnv.vanityDomain ? 'disabled' : ''}><small>From <span class="mono">https://<strong>acme</strong>.zslogin.net</span>, enter <span class="mono">acme</span>.</small></label>
        <label><span class="lbl">Client ID ${helpBtn('clientId', 'About the client ID')}</span><input name="clientId" value="${esc(s.clientId)}" autocomplete="off" required ${s.fromEnv.clientId ? 'disabled' : ''}></label>
        <label><span class="lbl">Client secret ${helpBtn('clientSecret', 'About the client secret')}</span><input name="clientSecret" type="password" autocomplete="new-password" placeholder="${s.hasSecret ? 'Saved ' + esc(s.secretHint) + '. Leave blank to keep it.' : 'Paste the client secret'}" ${s.fromEnv.clientSecret ? 'disabled' : ''}></label>
        ${wiz.products.zpa ? `<label><span class="lbl">ZPA customer ID ${helpBtn('zpaCustomerId', 'About the ZPA customer ID')}</span><input name="zpaCustomerId" value="${esc(s.zpaCustomerId || '')}" inputmode="numeric" autocomplete="off"></label>` : ''}
        <details><summary>Advanced</summary><label><span class="lbl">Cloud (leave blank for production) ${helpBtn('cloud', 'About the cloud setting')}</span><input name="cloud" value="${esc(s.cloud)}" placeholder="blank = api.zsapi.net"></label></details>
        <div class="row"><button class="primary" type="submit" id="wiz-test">Save and test</button></div>
      </form>
      <div id="wiz-results" role="status">${res ? `<ul class="results">${res.map(r => `<li class="${r.ok ? 'ok' : 'error'}"><strong>${r.ok ? '✓' : '✕'} ${esc(r.product)}:</strong> ${esc(r.message)}${!r.ok && hintFor(r) ? `<br><span class="muted">${esc(hintFor(r))}</span>` : ''}</li>`).join('')}</ul>` : ''}</div>
      ${nav(true, Boolean(res), res && res.every(r => r.ok) ? 'Continue' : 'Continue anyway')}`;
    }

    if (step === 3) {
      const rec = new Set(['noc']);
      if (wiz.products.zdx || wiz.demo) { rec.add('servicedesk'); rec.add('executive'); }
      if (wiz.products.zpa) rec.add('zpa');
      if (wiz.products.zcc) rec.add('endpoints');
      if (wiz.products.zins) { rec.add('risk'); rec.add('threats'); rec.add('cloudapps'); }
      if (wiz.products.zdxgql) rec.add('devicefleet');
      const have = new Set(doc.dashboards.map(d => d.name));
      body = `
      <p class="lead">Pick starter dashboards. Each one is fully customizable afterwards, and is added to the kiosk playlist.</p>
      <div class="wiz-tpls">${Object.keys(Hub.TEMPLATES).filter(k => k !== 'blank').map(k => { const [n, b] = TEMPLATE_LABELS[k] || [Hub.TEMPLATES[k].name, '']; return `<label class="check wiz-tpl"><input type="checkbox" name="tpl" value="${k}" ${rec.has(k) && !have.has(Hub.TEMPLATES[k].name) ? 'checked' : ''}><span><strong>${esc(n)}</strong>${have.has(Hub.TEMPLATES[k].name) ? ' <span class="chip none">already added</span>' : ''}<small>${esc(b)}</small></span></label>`; }).join('')}</div>
      ${doc.dashboards.some(d => d.id === 'exec' || d.id === 'servicedesk') ? '<label class="check"><input type="checkbox" id="wiz-drop-samples"> Remove the two original sample dashboards</label>' : ''}
      ${nav(true, true, 'Create dashboards')}`;
    }

    if (step === 4) {
      const inPl = id => doc.kiosk.playlist.find(p => p.dashboardId === id);
      body = `
      <p class="lead">Choose what wall screens rotate through, then make a link for each screen.</p>
      <h2>Playlist ${helpBtn('playlist', 'About the playlist')}</h2>
      <ul class="wiz-pl">${doc.dashboards.map(d => `<li><label class="check"><input type="checkbox" name="pl" value="${esc(d.id)}" ${inPl(d.id) ? 'checked' : ''}> ${esc(d.name)}</label><label class="dwell">for <input type="number" min="10" max="600" name="dw-${esc(d.id)}" value="${(inPl(d.id) || {}).dwellSeconds || 30}"> s</label></li>`).join('')}</ul>
      <label><span class="lbl">Screens fetch new data every ${helpBtn('kioskPoll', 'About kiosk refresh')}</span><input id="wiz-poll" type="number" min="60" max="3600" value="${doc.kiosk.pollSeconds}"> seconds</label>
      <h2>Kiosk screen link ${helpBtn('tokens', 'About kiosk tokens')}</h2>
      <form id="wiz-token" class="row"><label class="grow">Screen name<input name="name" placeholder="NOC wall, screen 1" maxlength="60"></label><button class="ghost">Create link</button></form>
      <div id="wiz-token-out">${wiz.token ? wiz.token : ''}</div>
      <p class="muted small">Optional. A browser where an admin is signed in can open <span class="mono">/kiosk</span> without a link. For other screens, start Pulse with <span class="mono">HOST=0.0.0.0</span>.</p>
      ${nav(true, true, 'Save playlist')}`;
    }

    if (step === 5) body = `
      <p class="lead">You're set up.</p>
      <ul class="wiz-points">
        <li>${wiz.demo ? 'Showing sample data. Connect your tenant any time from Settings.' : 'Connected to your tenant with a read-only API client.'}</li>
        <li>${doc.dashboards.length} dashboards, ${doc.kiosk.playlist.length} in the kiosk playlist.</li>
        <li>Click <strong>?</strong> on any widget to see what it shows, where the data comes from and how to read it. Use <strong>Customize</strong> to add, resize and reorder widgets and to pick bars, donuts, treemaps, lines and more.</li>
        <li>Press <strong>PLAY</strong> on a dashboard to start the kiosk rotation.</li>
      </ul>
      ${nav(true, true, 'Open my dashboards')}`;

    main.innerHTML = `<header class="page-head"><div><p class="eyebrow"><span class="sq"></span>SETUP · STEP ${step + 1} OF ${STEPS.length}</p><h1>${esc(STEPS[step])}</h1></div><div class="toolbar"><button type="button" id="wiz-skip" class="ghost">${step === 5 ? 'Close' : 'Skip setup'}</button></div></header>${stepper}<section class="panel wiz">${body}</section>`;
    const go = n => { wiz.step = n; renderSetup(); main.scrollIntoView({ block: 'start' }); };
    $('#wiz-skip').onclick = () => finishSetup();
    if ($('#wiz-back')) $('#wiz-back').onclick = () => go(step === 3 && wiz.demo ? 0 : step - 1);

    if (step === 0) {
      $('#wiz-live').onclick = () => { wiz.demo = false; go(1); };
      $('#wiz-demo').onclick = async () => { wiz.demo = true; try { await putSettings({ demoMode: true }); clearCache(); await refreshStatus(); } catch (e) { toast(e.message, 'bad'); } go(3); };
    }
    if (step === 1) $('#wiz-next').onclick = () => {
      main.querySelectorAll('.wiz-prod input').forEach(i => { wiz.products[i.name] = i.checked; });
      if (!Object.values(wiz.products).some(Boolean)) return toast('Pick at least one product.', 'bad');
      go(2);
    };
    if (step === 2) {
      $('#wiz-conn').onsubmit = async e => {
        e.preventDefault();
        const f = new FormData(e.target); const btn = $('#wiz-test'); btn.disabled = true; btn.textContent = 'Testing…';
        try {
          await putSettings({ vanityDomain: f.get('vanityDomain') ?? undefined, clientId: f.get('clientId') ?? undefined, clientSecret: f.get('clientSecret') || undefined, cloud: f.get('cloud') ?? '', zpaCustomerId: f.get('zpaCustomerId') ?? undefined, products: wiz.products, demoMode: false });
          clearCache();
          wiz.results = ((await api('/api/settings/test', { method: 'POST' })).json.results) || [];
          await refreshStatus();
        } catch (err) { wiz.results = [{ product: 'Connection', ok: false, message: err.message }]; }
        renderSetup();
      };
      if ($('#wiz-next')) $('#wiz-next').onclick = () => go(3);
    }
    if (step === 3) $('#wiz-next').onclick = () => {
      const picked = [...main.querySelectorAll('input[name=tpl]:checked')].map(i => i.value);
      if ($('#wiz-drop-samples') && $('#wiz-drop-samples').checked && picked.length) {
        doc.dashboards = doc.dashboards.filter(d => d.id !== 'exec' && d.id !== 'servicedesk');
        doc.kiosk.playlist = doc.kiosk.playlist.filter(p => doc.dashboards.some(d => d.id === p.dashboardId));
      }
      picked.forEach(k => { const d = dashboardFromTemplate(k); doc.dashboards.push(d); doc.kiosk.playlist.push({ dashboardId: d.id, dwellSeconds: 30 }); wiz.firstId = wiz.firstId || d.id; });
      if (!doc.dashboards.length) { const d = dashboardFromTemplate('noc'); doc.dashboards.push(d); doc.kiosk.playlist.push({ dashboardId: d.id, dwellSeconds: 30 }); }
      save(); renderNav(); go(4);
    };
    if (step === 4) {
      $('#wiz-token').onsubmit = async e => {
        e.preventDefault();
        const name = new FormData(e.target).get('name') || 'Kiosk screen';
        try {
          const r = (await api('/api/kiosk-tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })).json;
          const link = kioskLink(r.token);
          wiz.token = `<div class="callout"><strong>Copy this now. It won't be shown again.</strong><p>Kiosk link for ${esc(name)}: <span class="mono sel">${esc(link)}</span></p><p class="muted">${esc(KIOSK_LINK_NOTE)}</p></div>`;
          $('#wiz-token-out').innerHTML = wiz.token;
        } catch (err) { toast(err.message, 'bad'); }
      };
      $('#wiz-next').onclick = () => {
        const keep = [...main.querySelectorAll('input[name=pl]:checked')].map(i => i.value);
        doc.kiosk.playlist = keep.map(id => ({ dashboardId: id, dwellSeconds: Math.max(10, Math.min(600, +(main.querySelector(`input[name="dw-${CSS.escape(id)}"]`) || {}).value || 30)) }));
        doc.kiosk.pollSeconds = Math.max(60, Math.min(3600, +$('#wiz-poll').value || 300));
        save(); go(5);
      };
    }
    if (step === 5) $('#wiz-next').onclick = async () => { await flushSave(); finishSetup(wiz.firstId); };
  }

  // ---------- privacy note (Settings and Help) ----------
  function privacyHtml() {
    const P = (window.HUB_HELP && window.HUB_HELP.privacy) || { title: 'Privacy and data', sections: [] };
    return `<h2>${esc(P.title)}</h2>${P.intro ? `<p class="muted">${esc(P.intro)}</p>` : ''}` + P.sections.map(sec => `<h3>${esc(sec.h)}</h3><ul>${sec.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`).join('');
  }

  // ---------- routing ----------
  async function refreshStatus() {
    try { const s = (await api('/api/status')).json; window.__status = s; window.__demo = s.demoMode; $('#mode').textContent = s.demoMode ? 'Demo data' : (s.configured ? 'Live ZDX' : 'Not connected'); $('#mode').className = 'mode ' + (s.demoMode ? 'demo' : s.configured ? 'live' : 'off'); }
    catch { /* ignore */ }
  }
  function route() {
    if (!doc) return;   // sign-in and first-launch screens handle themselves
    renderNav(); closeHelp();
    if (!location.hash.startsWith('#/d/')) applyTheme('light');
    if (location.hash === '#/setup') return renderSetup();
    if (location.hash === '#/settings') return renderSettings();
    if (location.hash === '#/privacy') { clearInterval(refreshTimer); main.innerHTML = `<header class="page-head"><div><p class="eyebrow"><span class="sq"></span>HELP</p><h1>Privacy and data</h1></div></header><section class="panel privacy">${privacyHtml()}</section>`; return; }
    if (location.hash === '#/kiosk') return renderKiosk();
    const d = current();
    if (!d) { location.hash = '#/d/' + doc.dashboards[0].id; return; }
    renderDashboard(d);
  }
  window.addEventListener('hashchange', route);
  const side = $('.side'), navToggle = $('#nav-toggle');
  const setMenu = open => { side.classList.toggle('open', open); navToggle.setAttribute('aria-expanded', String(open)); };
  navToggle.onclick = () => setMenu(!side.classList.contains('open'));
  window.addEventListener('hashchange', () => setMenu(false));
  document.addEventListener('click', async e => {
    if (e.target && e.target.id === 'sign-out') { e.preventDefault(); try { await api('/api/logout', { method: 'POST' }); } catch { /* ignore */ } location.hash = ''; location.reload(); }
  });

  // Every admin needs the password: it signs you in and unlocks the encrypted client secret.
  function createPassword(st) {
    document.body.classList.add('gate');
    main.innerHTML = `<section class="panel signin"><p class="eyebrow"><span class="sq"></span>FIRST LAUNCH</p><h1>Create the admin password</h1>
      ${st.canCreatePassword ? `<p class="muted">This password signs admins in and encrypts the client secret on this machine. Pulse can't recover it: if it's lost, run Pulse with --reset-secrets and enter the client secret again.</p>
      <form id="mkpw" class="form"><label>Password (12 characters or more)<input name="password" type="password" autocomplete="new-password" minlength="12" required autofocus></label>
      <label>Type it again<input name="again" type="password" autocomplete="new-password" minlength="12" required></label>
      <div class="row"><button class="primary">Create password</button></div><p id="mkpw-err" class="error" role="alert"></p></form>`
      : `<p>Open Pulse in a browser on the machine running it to create the admin password, or start Pulse with the PULSE_ADMIN_PASSWORD environment variable.</p>`}
      <p class="muted small">${esc(st.product || 'ZTP Pulse')} ${esc(st.version || '')}. <a href="#/privacy" id="pv">What Pulse stores</a></p></section>`;
    const f = $('#mkpw'); if (!f) return;
    f.onsubmit = async e => {
      e.preventDefault(); const d = new FormData(f);
      if (d.get('password') !== d.get('again')) { $('#mkpw-err').textContent = "The two passwords don't match."; return; }
      try { await api('/api/setup-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: d.get('password') }) }); location.hash = '#/setup'; location.reload(); }
      catch (err) { $('#mkpw-err').textContent = err.message; }
    };
  }
  async function signIn(st) {
    document.body.classList.add('gate');
    main.innerHTML = `<section class="panel signin"><p class="eyebrow"><span class="sq"></span>SIGN IN</p><h1>${esc(st.product || 'ZTP Pulse')} admin</h1>
      ${st.locked ? '<p class="warnbox">Pulse restarted and its saved secrets are locked. Signing in unlocks them, and live data starts again on every screen.</p>' : ''}
      <form id="login" class="form"><label>Admin password<input name="password" type="password" autocomplete="current-password" required autofocus></label>
      <div class="row"><button class="primary">Sign in</button></div><p id="login-err" class="error" role="alert"></p></form>
      <p class="muted small">Wall screens don't sign in: they use a kiosk link. Version ${esc(st.version || '')}.</p></section>`;
    $('#login').onsubmit = async e => {
      e.preventDefault();
      try { await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: new FormData(e.target).get('password') }) }); location.reload(); }
      catch (err) { $('#login-err').textContent = err.message; }
    };
  }
  (async () => {
    try {
      const st = (await api('/api/status')).json; window.__status = st;
      if (st.needsPassword) { if (location.hash === '#/privacy') { main.innerHTML = `<section class="panel privacy">${privacyHtml()}</section>`; return; } return createPassword(st); }
      if (!st.admin) return signIn(st);
    } catch { /* fall through */ }
    try { doc = (await api('/api/dashboards')).json; }
    catch (e) { main.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    await refreshStatus();
    // First launch: walk the person through setup, once.
    try { const st = (await api('/api/status')).json; if (!st.setupDone && st.admin && !location.hash) location.hash = '#/setup'; } catch { /* ignore */ }
    route();
  })();
})();

// Kiosk player: rotates through the playlist, polls for fresh data, survives reloads.
'use strict';
(() => {
  const { esc, api, TYPES, renderWidgetBody, clearCache, setKioskToken } = Hub;
  const $ = s => document.querySelector(s);

  // Token from the link is moved into session storage and removed from the address bar.
  const params = new URLSearchParams(location.search);
  if (params.get('token')) { sessionStorage.setItem('kioskToken', params.get('token')); params.delete('token'); }
  const startId = params.get('start');
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
  const token = sessionStorage.getItem('kioskToken');
  if (token) setKioskToken(token);

  let doc, slides = [], idx = 0, playing = true, slideTimer, pollTimer, slideStart = 0, missed = 0;

  async function load() {
    try {
      doc = (await api('/api/dashboards')).json;
    } catch (e) {
      $('#k-name').textContent = e.status === 401 ? 'This screen needs a kiosk token' : 'Pulse not reachable';
      $('#k-grid').innerHTML = `<p class="error">${esc(e.message)} Retrying in 30 seconds.</p>`;
      setTimeout(load, 30000);
      return;
    }
    const byId = Object.fromEntries(doc.dashboards.map(d => [d.id, d]));
    slides = doc.kiosk.playlist.map(p => ({ d: byId[p.dashboardId], dwell: p.dwellSeconds })).filter(s => s.d);
    if (startId && byId[startId] && !slides.some(s => s.d.id === startId)) slides.unshift({ d: byId[startId], dwell: 30 });
    if (!slides.length) slides = doc.dashboards.map(d => ({ d, dwell: 30 }));
    idx = startId ? Math.max(0, slides.findIndex(s => s.d.id === startId)) : 0; // home = first slide
    show();
    clearInterval(pollTimer);
    pollTimer = setInterval(poll, (doc.kiosk.pollSeconds || 300) * 1000);
  }

  function show() {
    clearTimeout(slideTimer);
    const s = slides[idx]; if (!s) return;
    $('#k-name').textContent = s.d.name;
    // Wall screens default to the dark NOC look; a dashboard set to light shows light.
    document.body.classList.toggle('dark', s.d.theme !== 'light');
    $('#k-pos').textContent = `KIOSK · ${idx + 1} OF ${slides.length}`;
    $('#k-grid').innerHTML = s.d.widgets.map(w => `<article class="card" style="grid-column: span ${w.span}" data-wid="${esc(w.id)}">
      <header class="w-head"><h2 class="w-title">${esc((TYPES[w.type] || {}).label || w.type)}</h2></header>
      <div class="w-body"><p class="loading">Loading…</p></div></article>`).join('') || '<p class="empty">This dashboard has no widgets.</p>';
    renderAll(s.d);
    slideStart = Date.now();
    if (playing && slides.length > 1) slideTimer = setTimeout(next, s.dwell * 1000);
  }

  // After a restart without PULSE_ADMIN_PASSWORD the secrets are locked: say so once, and check back.
  let lockTimer;
  async function lockedNow() {
    try { const st = (await api('/api/status')).json; return Boolean(st.locked && !st.demoMode); } catch { return false; }
  }
  async function renderAll(d) {
    const ctx = { since: d.sinceHours };
    const locked = await lockedNow();
    $('#k-locked').hidden = !locked;
    clearTimeout(lockTimer);
    if (locked) {
      document.querySelectorAll('#k-grid .card .w-body').forEach(b => { b.innerHTML = '<p class="muted">Waiting for an admin to sign in…</p>'; });
      lockTimer = setTimeout(() => { clearCache(); const s = slides[idx]; if (s) renderAll(s.d); }, 60000);
      return;
    }
    const jobs = [...document.querySelectorAll('#k-grid .card')].map(el => {
      const w = d.widgets.find(x => x.id === el.dataset.wid);
      return w ? renderWidgetBody(el, w, ctx) : null;
    });
    await Promise.all(jobs);
    const st = Hub.status();
    missed = st.failures > 0 ? missed + 1 : 0;
    $('#k-stale').hidden = missed < 2;
    if (st.lastAsOf) $('#k-asof').textContent = 'Data as of ' + new Date(st.lastAsOf).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function poll() { clearCache(); const s = slides[idx]; if (s) renderAll(s.d); }
  function next() { idx = (idx + 1) % slides.length; show(); }
  function prev() { idx = (idx - 1 + slides.length) % slides.length; show(); }

  $('#k-next').onclick = next;
  $('#k-prev').onclick = prev;
  $('#k-play').onclick = () => {
    playing = !playing;
    $('#k-play').textContent = playing ? '❚❚' : '▶';
    $('#k-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (playing) show(); else clearTimeout(slideTimer);
  };
  $('#k-full').onclick = () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}); };

  // Progress bar and clock.
  setInterval(() => {
    const s = slides[idx];
    const pct = s && playing && slides.length > 1 ? Math.min(100, (Date.now() - slideStart) / (s.dwell * 10)) : 0;
    $('#k-bar').style.width = pct + '%';
    $('#k-clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }, 500);

  // Controls fade out when nobody is touching the screen.
  let idle;
  const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 4000); };
  ['mousemove', 'touchstart', 'keydown'].forEach(e => window.addEventListener(e, wake, { passive: true }));
  wake();
  // Keyboard and presenter-remote control: arrows or Page Up/Down change slide, Space pauses, F is full screen.
  const KEYS = { ArrowRight: '#k-next', PageDown: '#k-next', ArrowLeft: '#k-prev', PageUp: '#k-prev', ' ': '#k-play', f: '#k-full', F: '#k-full' };
  window.addEventListener('keydown', e => {
    const tag = e.target.tagName;
    if (e.ctrlKey || e.metaKey || e.altKey || !KEYS[e.key] || /^(INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
    if (e.key === ' ' && tag === 'BUTTON') return;   // Space already presses the focused button
    e.preventDefault(); $(KEYS[e.key]).click();
  });

  // Pick up playlist and dashboard changes from the admin every 15 seconds, without jumping back
  // to the first dashboard: the screen stays on what it is showing unless that dashboard was removed.
  setInterval(async () => {
    try {
      const fresh = (await api('/api/dashboards')).json;
      if (JSON.stringify(fresh) === JSON.stringify(doc)) return;
      const curId = slides[idx] && slides[idx].d.id;
      const curBefore = JSON.stringify(slides[idx] && slides[idx].d);
      doc = fresh;
      const byId = Object.fromEntries(doc.dashboards.map(d => [d.id, d]));
      slides = doc.kiosk.playlist.map(p => ({ d: byId[p.dashboardId], dwell: p.dwellSeconds })).filter(x => x.d);
      if (!slides.length) slides = doc.dashboards.map(d => ({ d, dwell: 30 }));
      const j = slides.findIndex(x => x.d.id === curId);
      clearInterval(pollTimer); pollTimer = setInterval(poll, (doc.kiosk.pollSeconds || 300) * 1000);
      if (j < 0) { idx = 0; show(); return; }
      idx = j;
      $('#k-pos').textContent = `KIOSK · ${idx + 1} OF ${slides.length}`;
      if (JSON.stringify(slides[idx].d) !== curBefore) show();   // the dashboard on screen was edited
    } catch { /* stale banner covers this */ }
  }, 15000);

  load();
})();

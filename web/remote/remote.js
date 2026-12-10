/* Remote Dashboard. Sends key presses and shortcuts to the media PC. */
(() => {
  const { $, $$, esc, api, toast } = AMP;
  const qs = new URLSearchParams(location.search);
  let S = null;
  if (qs.get('widget')) document.body.classList.add('w');

  const name = localStorage.getItem('ampRemoteName') || (/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'PC browser');
  const buzz = (ms = 12) => navigator.vibrate && navigator.vibrate(ms);

  async function send(action, value) {
    buzz();
    const r = await api('/api/command', { action, value, from: name }).catch(() => ({ ok: false, error: 'Not connected' }));
    if (!r.ok) toast(r.error || 'Not sent');
    return r;
  }

  // buttons: tap, hold (data-hold), auto-repeat (data-repeat)
  $$('[data-a]').forEach(b => {
    let t, rep, held;
    const start = e => {
      e.preventDefault();
      held = false;
      b.classList.add('hit');
      if (b.dataset.hold) t = setTimeout(() => { held = true; buzz(40); send(b.dataset.hold); }, 600);
      if (b.hasAttribute('data-repeat')) { send(b.dataset.a); held = true; t = setTimeout(() => { rep = setInterval(() => send(b.dataset.a), 160); }, 450); }
    };
    const end = e => {
      e.preventDefault();
      b.classList.remove('hit');
      clearTimeout(t); clearInterval(rep);
      if (!held) send(b.dataset.a);
      held = true;
    };
    b.addEventListener('pointerdown', start);
    b.addEventListener('pointerup', end);
    b.addEventListener('pointerleave', () => { b.classList.remove('hit'); clearTimeout(t); clearInterval(rep); held = true; });
    b.addEventListener('contextmenu', e => e.preventDefault());
  });

  // swipe on the pad acts like arrows too
  let sx, sy;
  $('#pad').addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  $('#pad').addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 50 || e.target.closest('button')) return;
    send(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  });

  $('#kb').addEventListener('submit', e => { e.preventDefault(); const v = $('#kbi').value; if (v) { send('text', v); $('#kbi').value = ''; } });
  $('#closeApp').addEventListener('click', () => api('/api/close', {}));

  // keyboard shortcuts when used from a PC
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    const m = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Escape: 'back', Backspace: 'back', h: 'home', m: 'mute', '+': 'vol_up', '-': 'vol_down', ' ': 'playpause' }[e.key];
    if (m) { e.preventDefault(); send(m); }
  });

  function renderShortcuts() {
    $('#sc').innerHTML = S.shortcuts.length ? S.shortcuts.map(s => `<button class="s" style="--sc:${esc(s.color)}" data-s="${esc(s.id)}"><span class="ms f">${esc(s.icon)}</span>${esc(s.label)}</button>`).join('')
      : '<div class="empty">No shortcuts yet. Add them on the Configuration Dashboard.</div>';
    $$('#sc [data-s]').forEach(b => b.addEventListener('click', () => runShortcut(S.shortcuts.find(s => s.id === b.dataset.s))));
  }
  function runShortcut(s) {
    if (!s) return;
    if (s.action === 'launch') return send('launch', s.target);
    if (s.action === 'page') return send('page', s.target);
    return send(s.target);
  }
  function renderStatus(st) {
    const running = st && st.app;
    $('#nowIc').textContent = running ? 'play_circle' : 'home';
    $('#nowT').textContent = running ? st.app_name : ({ home: 'Home', apps: 'Apps', weather: 'Weather', news: 'News', cameras: 'Cameras', lights: 'Lights', climate: 'Climate', music: 'Music', store: 'Google Play' }[st && st.page] || 'Home');
    $('#nowS').textContent = running ? (st.mode === 'live' ? 'Running on the TV' : 'Running on the TV (preview)') : 'Media Dashboard';
    $('#closeApp').hidden = !running;
  }

  async function load() {
    S = await api('/api/state');
    AMP.applyTheme(document.body, S.settings);
    document.body.classList.add('dark');
    $('#dev').textContent = S.settings.device_name;
    renderShortcuts();
    renderStatus(S.status);
  }

  AMP.events('remote', name, m => {
    if (m.type === 'online') { $('#dot').classList.add('on'); $('#conn').textContent = 'Connected'; }
    if (m.type === 'offline') { $('#dot').classList.remove('on'); $('#conn').textContent = 'Reconnecting…'; }
    if (m.type === 'hello') renderStatus(m.status);
    if (m.type === 'status') renderStatus(m.status);
    if (m.type === 'state') load();
    if (m.type === 'devices') {
      const tv = m.devices.some(d => d.role === 'media');
      $('#conn').textContent = tv ? 'Connected' : 'Connected · TV dashboard not open';
    }
  });

  (async () => {
    await load();
    // ?do=launch:netflix  (home-screen shortcuts and the iOS widget open these)
    const d = qs.get('do');
    if (d) {
      const [action, target] = d.split(':');
      const r = await runShortcut({ action, target: target || action });
      if (r && r.ok) toast('Sent to ' + S.settings.device_name);
      history.replaceState(null, '', location.pathname + (qs.get('widget') ? '?widget=1' : ''));
    }
  })();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();

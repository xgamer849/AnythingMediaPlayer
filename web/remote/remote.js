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

  // cursor mode: the dial area becomes a touchpad for an on-screen cursor on the TV
  let cm = localStorage.getItem('ampCursorMode') === '1';
  function setCm(on) {
    cm = on; localStorage.setItem('ampCursorMode', on ? '1' : '0');
    $('#pad').classList.toggle('cm', on); $('.padw').classList.toggle('cm', on); $('#cmBtn').classList.toggle('on', on);
    $('#cmBtn .ms').textContent = on ? 'gamepad' : 'arrow_selector_tool';
    $('#cmBtn').title = on ? 'Back to arrow keys' : 'Cursor mode: use the dial area as a touchpad';
  }
  $('#cmBtn').addEventListener('click', () => { buzz(); setCm(!cm); toast(cm ? 'Cursor mode: slide on the pad' : 'Arrow keys'); });
  setCm(cm);
  {
    const pts = new Map();
    let acc = { dx: 0, dy: 0, kind: 'pointer' }, busy = false, moved = 0, downT = 0, multi = false;
    const flush = async () => {
      if (busy || (!acc.dx && !acc.dy)) return;
      const v = { dx: Math.round(acc.dx), dy: Math.round(acc.dy) }, kind = acc.kind;
      acc.dx = acc.dy = 0; busy = true;
      await api('/api/command', { action: kind, value: v, from: name }).catch(() => {});
      busy = false; if (acc.dx || acc.dy) flush();
    };
    const pad = $('#pad');
    pad.addEventListener('pointerdown', e => {
      if (!cm) return;
      e.preventDefault(); pad.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { moved = 0; downT = Date.now(); multi = false; } else multi = true;
      pad.classList.add('act');
    });
    pad.addEventListener('pointermove', e => {
      if (!cm || !pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId), dx = e.clientX - p.x, dy = e.clientY - p.y;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved += Math.abs(dx) + Math.abs(dy);
      if (multi) { if (pts.size > 1 && e.pointerId === [...pts.keys()][0]) { acc.kind = 'scroll'; acc.dy += dy; } }
      else { acc.kind = 'pointer'; const g = 1 + Math.min(2, Math.hypot(dx, dy) / 12); acc.dx += dx * g; acc.dy += dy * g; }
      flush();
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size) return;
      pad.classList.remove('act');
      if (!multi && moved < 8 && Date.now() - downT < 350) { buzz(15); api('/api/command', { action: 'click', value: {}, from: name }); }
    };
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
  }

  // swipe on the pad acts like arrows too
  let sx, sy;
  $('#pad').addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  $('#pad').addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (cm || Math.max(Math.abs(dx), Math.abs(dy)) < 50 || e.target.closest('button')) return;
    send(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  });

  $('#kbi').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#kb').requestSubmit(); } });
  $('#kb').addEventListener('submit', e => { e.preventDefault(); const v = $('#kbi').value; if (v) { send('text', v); $('#kbi').value = ''; } });
  $('#closeApp').addEventListener('click', () => api('/api/close', {}));

  // keyboard shortcuts when used from a PC
  document.addEventListener('keydown', e => {
    if (e.target.matches('input,textarea')) return;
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
  // Move / Hide: the TV reports its menu and move mode, and this sheet offers the same choices by tap
  function renderEditing(st) {
    const v = (st && st.editing) || '';
    const [mode, kind, ...rest] = v.split(':');
    $('#ed').hidden = !mode;
    if (!mode) return;
    $('#edN').textContent = rest.join(':');
    $('#edT').textContent = mode === 'move' ? 'Move it with the arrows, then Done' : mode === 'resize' ? 'Stretch or shrink it with the arrows, then Done' : 'Options';
    $('#edMenu').hidden = mode !== 'menu';
    $('#edMove').hidden = mode !== 'move' && mode !== 'resize';
    $('[data-ed="hold-move"]').hidden = kind === 'sec';
    $('#edResize').hidden = kind !== 'card';
    $('#edYt').hidden = !/^ytapp/.test(kind);
    $('#edYtL').textContent = kind === 'ytapp-on' ? 'Not default YouTube' : 'Default YouTube';
  }
  $$('#ed [data-ed]').forEach(b => b.addEventListener('click', async () => { await send('select', b.dataset.ed); send('ok'); }));
  $$('#ed [data-mv]').forEach(b => b.addEventListener('click', () => send(b.dataset.mv)));
  function renderStatus(st) {
    renderEditing(st);
    const running = st && st.app;
    $('#nowIc').textContent = running ? 'play_circle' : 'home';
    $('#nowT').textContent = running ? st.app_name : ({ home: 'Home', apps: 'Apps', weather: 'Weather', news: 'News', cameras: 'Cameras', lights: 'Lights', climate: 'Climate', music: 'Music', store: 'Google Play' }[st && st.page] || 'Home');
    $('#nowS').textContent = running ? (st.mode === 'live' ? 'Running on the TV' : 'Running on the TV (preview)') : 'Media Dashboard';
    $('#closeApp').hidden = !running;
    renderCast(st && st.cast);
  }
  // ---- casting: banner while a cast is waiting or playing, with a way to stop it
  function renderCast(c) {
    const a = c && c.active, p = c && c.pending, now = $('#now');
    now.classList.toggle('casting', !!(a || p));
    $('#castStop').hidden = !(a || p);
    if (!a && !p) return;
    $('#closeApp').hidden = true;
    $('#nowIc').textContent = 'cast';
    $('#nowT').textContent = a ? `Casting: ${a.title}` : `Waiting for the TV: ${p.title}`;
    $('#nowS').textContent = a ? `From ${a.from}${a.mode === 'app' ? ' · in the YouTube app' : ''}` : 'Accept it on the TV, or from the preview';
    $('#castStopL').textContent = a ? 'Stop' : 'Cancel';
    $('#castStop').onclick = () => api('/api/cast/stop', { id: (a || p).id });
  }
  const devName = () => localStorage.getItem('ampRemoteName') || (/iPhone|iPad/.test(navigator.userAgent) ? 'An iPhone' : /Android/.test(navigator.userAgent) ? 'An Android phone' : 'A device on your network');
  $('#castBtn').onclick = () => { $('#castSheet').hidden = false; $('#castUrl').focus(); };
  $('#castClose').onclick = () => { $('#castSheet').hidden = true; };
  async function castLink() {
    const url = $('#castUrl').value.trim(); if (!url) return;
    const r = await api('/api/cast', { url, text: url, from: devName() });
    if (!r.ok) return toast(r.error || 'Couldn\'t cast that');
    $('#castUrl').value = ''; $('#castSheet').hidden = true; toast('Sent. Accept it on the TV.');
  }
  $('#castGo').onclick = castLink;
  $('#castUrl').addEventListener('keydown', e => { if (e.key === 'Enter') castLink(); });
  $('#castFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    toast('Sending ' + f.name + '…');
    const r = await fetch(`/api/cast/upload?name=${encodeURIComponent(f.name)}&from=${encodeURIComponent(devName())}`, { method: 'PUT', body: f }).then(r => r.json()).catch(() => ({ ok: false }));
    e.target.value = '';
    if (!r.ok) return toast(r.error || 'Upload failed');
    $('#castSheet').hidden = true; toast('Sent. Accept it on the TV.');
  };
  if (qs.get('cast')) { const v = qs.get('cast'); toast(v === 'sent' ? 'Sent to the TV. Accept it there.' : v, 5000); history.replaceState(null, '', '/remote'); }

  // ---- views: remote, tap-to-select preview, shortcuts, keyboard, profiles
  let view = localStorage.getItem('ampRemoteView') || 'remote';
  function show(v) {
    view = v; localStorage.setItem('ampRemoteView', v);
    $$('.view').forEach(e => e.hidden = e.dataset.v !== v);
    $$('#nav [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    const box = $('#pvw');
    if (v === 'preview') {
      if (!box.querySelector('iframe')) box.innerHTML = '<iframe src="/media?mirror=1" title="Media Dashboard preview" scrolling="no"></iframe>';
      fitPreview();
    } else box.innerHTML = '';   // the preview only runs while it's on screen
    if (v === 'profiles') renderProfiles();
  }
  /* the preview lays the TV dashboard out for a phone held upright: 430 CSS px wide, as tall as the card allows */
  function fitPreview() {
    const f = $('#pvw iframe'), box = $('#pvw'); if (!f) return;
    const k = box.clientWidth / 430;
    f.style.height = Math.round(box.clientHeight / k) + 'px';
    f.style.transform = `scale(${k})`;
  }
  new ResizeObserver(() => fitPreview()).observe($('#pvw'));
  window.addEventListener('resize', fitPreview);
  $$('#nav [data-view]').forEach(b => b.addEventListener('click', () => { buzz(); show(b.dataset.view); }));
  $('#pfBtn').addEventListener('click', () => show('profiles'));

  // ---- profiles: switch who is using the TV (PIN asked here when the profile has one)
  let pinFor = null, pin = '';
  async function renderProfiles() {
    const r = await api('/api/profiles').catch(() => null);
    if (!r) return;
    if (pinFor) {
      $('#profs').innerHTML = `<div class="pinbox">${AMP.pfpHTML(pinFor.pfp, 'big')}<div style="font-weight:600;margin-top:8px">${esc(pinFor.name)}</div>
        <div class="pins">${Array.from({ length: 4 }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join('')}</div>
        <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'x', 0, 'del'].map(k => `<button data-pk="${k}">${k === 'del' ? '<span class="ms">backspace</span>' : k === 'x' ? '<span class="ms">close</span>' : k}</button>`).join('')}</div></div>`;
      $$('#profs [data-pk]').forEach(b => b.onclick = () => pinKey(b.dataset.pk));
      return;
    }
    const n = r.profiles.length + 1, cols = n <= 2 ? 1 : n <= 6 ? 2 : 3;
    $('#profs').innerHTML = `<div class="profs" style="grid-template-columns:repeat(${cols},1fr)">${r.profiles.map(p => `<button class="prb${p.id === r.active ? ' on' : ''}" data-p="${esc(p.id)}">${AMP.pfpHTML(p.pfp)}${esc(p.name)}<small>${p.id === r.active ? 'On the TV' : p.pin_set ? 'PIN' : ''}</small></button>`).join('')}
      <a class="prb add" href="/config#profiles"><span class="ms">person_add</span>Add profile<small>On the Configuration Dashboard</small></a></div>`;
    $$('#profs [data-p]').forEach(b => b.onclick = () => {
      const p = r.profiles.find(x => x.id === b.dataset.p);
      if (p.pin_set && p.id !== r.active) { pinFor = p; pin = ''; return renderProfiles(); }
      switchTo(p.id);
    });
  }
  async function switchTo(id, code) {
    const r = await fetch('/api/profile/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, pin: code }) }).then(x => x.json()).catch(() => ({ ok: false }));
    if (r.ok) { pinFor = null; toast(`${r.profile.name} is on the TV`); buzz(30); renderProfiles(); return true; }
    if (r.pin_required) { pin = ''; toast('Wrong PIN'); renderProfiles(); return false; }
    toast(r.error || 'Couldn\'t switch'); return false;
  }
  function pinKey(k) {
    buzz();
    if (k === 'x') { pinFor = null; return renderProfiles(); }
    if (k === 'del') pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
    renderProfiles();
    if (pin.length === 4) switchTo(pinFor.id, pin);
  }

  async function load() {
    S = await api('/api/state');
    AMP.applyTheme(document.body, S.settings);
    document.body.classList.add('dark');
    $('#dev').textContent = S.settings.device_name;
    if (S.profile) {
      $('#pfBtn').innerHTML = `${AMP.pfpHTML(S.profile.pfp)}${esc(S.profile.name)}`;
      $('#navProf').innerHTML = AMP.pfpHTML(S.profile.pfp);
    }
    renderShortcuts();
    renderStatus(S.status);
    if (view === 'profiles') renderProfiles();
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
    show(qs.get('view') || view);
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

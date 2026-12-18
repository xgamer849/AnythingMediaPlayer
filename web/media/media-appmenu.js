/* In-app menu and picture-in-picture, plus the Video & Audio settings.

   While an app is open, Menu on the remote slides the dashboard's navbar in from the left with Video, Audio and PIP.
   PIP shrinks the app into a floating card over the dashboard; in PIP, Menu brings the navbar back with Move PIP
   (the arrows move the card) and Exit PIP (full screen again). The Gear on the dashboard's navbar opens the same
   Video and Audio settings. Settings the media PC's hardware can't do are grayed out with the reason. */
(() => {
  const M = window.AMPM, { esc, api, toast } = AMP;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = $('#appMenu'), rail = $('#amRail'), panel = $('#amPanel'), launch = $('#launch');
  const PIP_W = 0.3;   // the floating card is 30% of the screen wide, 16:9
  const V = { open: false, ctx: '', tab: '', pip: false, moving: false, pos: { x: 1, y: 1 }, menu: null, lastK: null, busy: false, keep: 0 };

  // ------------------------------------------------------------------ the app's window
  /* rect = [x, y, w, h] as fractions of the screen. The server moves the real window (Live mode);
     the launch screen stands in for the app in preview and sits under the real window in Live mode. */
  function place(view, rect) {
    if (!rect) { launch.classList.remove('float', 'aside'); launch.removeAttribute('style'); }
    else {
      launch.classList.add('float'); launch.classList.toggle('aside', view === 'menu');
      Object.assign(launch.style, { left: rect[0] * 100 + 'vw', top: rect[1] * 100 + 'vh', width: rect[2] * 100 + 'vw', height: rect[3] * 100 + 'vh' });
      launch.style.setProperty('--s', rect[2]);
    }
    if (!M.mirror) api('/api/appview', { view, rect }).catch(() => {});
  }
  function pipRect() {
    const w = PIP_W, h = PIP_W, m = 0.025, mx = m * innerHeight / innerWidth;   // the same margin on every side
    return [mx + V.pos.x * (1 - w - 2 * mx), m + V.pos.y * (1 - h - 2 * m), w, h];
  }
  /* while the menu is open, the app steps aside to the right of it, keeping its shape */
  function asideRect() {
    const right = root.getBoundingClientRect().right;
    const x = Math.min(0.7, (right + innerWidth * 0.01) / innerWidth), w = 1 - x;
    return [x, (1 - w) / 2, w, w];
  }
  function relayout() {
    if (V.pip) place('pip', pipRect());
    else if (V.open && V.ctx === 'app') place('menu', asideRect());
  }

  // ------------------------------------------------------------------ the navbar
  const ITEMS = {
    app: [['video', 'videocam', 'Video'], ['audio', 'graphic_eq', 'Audio'], ['pip', 'picture_in_picture_alt', 'PIP']],
    pip: [['video', 'videocam', 'Video'], ['audio', 'graphic_eq', 'Audio'], ['move', 'open_with', 'Move PIP'], ['exitpip', 'open_in_full', 'Exit PIP']],
    dash: [['video', 'videocam', 'Video'], ['audio', 'graphic_eq', 'Audio']],
  };
  function drawRail() {
    const title = V.ctx === 'dash' ? 'Settings' : $('#lName').textContent || 'App';
    rail.innerHTML = `<div class="am-t"><span class="ms f">${V.ctx === 'dash' ? 'settings' : 'play_circle'}</span><b>${esc(title)}</b></div>` +
      ITEMS[V.ctx].map(([id, icon, label]) => `<button class="am-it${V.tab === id ? ' on' : ''}" tabindex="0" data-f data-k="am-${id}" data-act="am:${id}">
        <span class="ms${V.tab === id ? ' f' : ''}">${icon}</span><span>${label}</span></button>`).join('') +
      `<div class="sp"></div><div class="am-hint">${V.ctx === 'dash' ? 'Back closes' : 'Menu or Back closes'}</div>`;
  }
  function open(ctx, tab) {
    V.lastK = M.cur() && !root.contains(M.cur()) ? M.cur().dataset.k : V.lastK;
    V.open = true; V.ctx = ctx; V.tab = tab || '';
    root.hidden = false; root.className = 'amenu ' + ctx;
    document.body.classList.toggle('amdim', ctx === 'app');
    root.classList.remove('in'); void root.offsetWidth; root.classList.add('in');
    drawRail();
    if (V.tab) drawPanel(); else panel.hidden = true;
    M.setCur($(`[data-k="am-${V.tab || ITEMS[ctx][0][0]}"]`, rail));
    if (ctx === 'app') requestAnimationFrame(relayout);
    M.overlay(`appmenu:${ctx}:${V.tab}`);
  }
  function close(silent) {
    if (!V.open) return;
    V.open = false; V.tab = ''; root.hidden = true; panel.hidden = true;
    document.body.classList.remove('amdim');
    M.overlay('');
    if (silent) return;
    if (V.ctx === 'app' && !launch.hidden && !V.pip) place('full', null);
    if (V.pip || launch.hidden) M.restoreFocus(V.lastK);
  }

  // ------------------------------------------------------------------ Video / Audio panel
  const screenInfo = () => [Math.round(screen.width * devicePixelRatio), Math.round(screen.height * devicePixelRatio), matchMedia('(dynamic-range: high)').matches];
  async function load() {
    if (V.busy) return;
    V.busy = true;
    const r = await api('/api/av', { screen: screenInfo() }).catch(() => ({ ok: false }));
    V.busy = false;
    if (r.menu) V.menu = r.menu;
    if (V.open && (V.tab === 'video' || V.tab === 'audio')) drawPanel(true);
  }
  function rowHelp(it) { return it.na ? `<small class="am-na"><span class="ms">lock</span>${esc(it.na)}</small>` : it.help ? `<small>${esc(it.help)}</small>` : ''; }
  function item(it) {
    const k = `av-${it.id}`;
    if (it.kind === 'toggle') return `<div class="am-row tgl${it.na ? ' na' : ''}" tabindex="0" data-f data-k="${k}" data-act="avtog:${it.id}">
      <div class="am-l"><b>${esc(it.label)}</b>${rowHelp(it)}</div><span class="tg${it.value && !it.na ? ' on' : ''}"><i></i></span></div>`;
    if (it.kind === 'step') return `<div class="am-row"><div class="am-l"><b>${esc(it.label)}</b>${rowHelp(it)}</div>
      <div class="am-step"><button class="rb" tabindex="0" data-f data-k="${k}-d" data-act="avstep:${it.id}:-1"><span class="ms">remove</span></button>
      <b>${it.value > 0 ? '+' : ''}${it.value} ${esc(it.unit || '')}</b>
      <button class="rb" tabindex="0" data-f data-k="${k}-u" data-act="avstep:${it.id}:1"><span class="ms">add</span></button></div></div>`;
    const list = it.choices.length > 5;
    return `<div class="am-row col"><div class="am-l"><b>${esc(it.label)}</b>${rowHelp(it)}</div>
      <div class="${list ? 'am-list' : 'am-chips'}">${it.choices.map(c => `<button class="am-c${c.id === it.value ? ' on' : ''}${c.na ? ' na' : ''}" tabindex="0" data-f
        data-k="${k}-${esc(c.id || 'auto')}" data-act="avset:${it.id}:${esc(c.id)}"${c.na ? ` title="${esc(c.na)}"` : ''}>
        <span class="ms">${c.na ? 'lock' : c.id === it.value ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
        <span class="am-cl">${esc(c.label)}${list || c.na ? `<small>${esc(c.na || c.note || '')}</small>` : ''}</span></button>`).join('')}</div></div>`;
  }
  function drawPanel(keepFocus) {
    const k = keepFocus && M.cur() && panel.contains(M.cur()) ? M.cur().dataset.k : null;
    const tab = V.tab, m = V.menu;
    panel.hidden = false;
    const head = `<h3><span class="ms">${tab === 'video' ? 'videocam' : 'graphic_eq'}</span>${tab === 'video' ? 'Video' : 'Audio'}</h3>`;
    if (!m) { panel.innerHTML = head + '<div class="am-load"><span class="ms spin">progress_activity</span>Checking what this media PC can do…</div>'; load(); return; }
    const hw = m.hw || {};
    const hwLine = [hw.display && (hw.guess ? `Preview: estimated from this screen (${hw.display})` : `Display: ${hw.display}`), hw.gpu, hw.port].filter(Boolean).map(esc).join(' · ');
    panel.innerHTML = head + (hwLine ? `<div class="am-hw"><span class="ms">memory</span>${hwLine}</div>` : '') +
      (V.keep && tab === 'video' ? `<div class="am-keep"><span class="ms">timer</span><span>Keep this resolution? It switches back in a few seconds.</span>
        <button class="btn" tabindex="0" data-f data-k="av-keep" data-act="avkeep">Keep</button></div>` : '') +
      `<div class="am-rows">${(m[tab] || []).map(item).join('')}</div>`;
    const el = (k && $(`[data-k="${CSS.escape(k)}"]`, panel)) || (keepFocus ? null : null);
    if (el) M.setCur(el, true);
  }
  async function set(body, k) {
    const r = await api('/api/av', { ...body, screen: screenInfo() }).catch(() => ({ ok: false, error: 'Offline' }));
    if (r.menu) V.menu = r.menu;
    if (!r.ok) toast(r.error || 'Not changed');
    else if (r.message) toast(r.message, r.revert_in ? 6000 : 3000);
    if (r.revert_in) { V.keep = Date.now(); setTimeout(() => { if (Date.now() - V.keep >= r.revert_in * 1000 - 100) { V.keep = 0; if (V.open && V.tab === 'video') drawPanel(true); } }, r.revert_in * 1000); }
    if (V.open && V.tab) { drawPanel(true); const el = k && $(`[data-k="${CSS.escape(k)}"]`, panel); if (el) M.setCur(el, true); }
  }
  const find = id => V.menu && [...V.menu.video, ...V.menu.audio].find(x => x.id === id);

  // ------------------------------------------------------------------ PIP
  function enterPip() {
    V.pip = true; V.pos = { x: 1, y: 1 };
    close(true);
    document.body.classList.add('pip');
    place('pip', pipRect());
    M.restoreFocus(V.lastK);
    toast('Picture-in-picture: press Menu to move it or go back to full screen', 4000);
  }
  function exitPip() {
    V.pip = false; V.moving = false;
    close(true);
    document.body.classList.remove('pip', 'pipmove');
    $('#moveBar').hidden = true;
    place('full', null);
  }
  function startMove() {
    close(true);
    V.moving = true;
    document.body.classList.add('pipmove');
    $('#moveBar').innerHTML = '<span class="ms">open_with</span> Use the arrows to move the picture, then press OK';
    $('#moveBar').hidden = false;
  }
  function endMove() {
    V.moving = false;
    document.body.classList.remove('pipmove');
    $('#moveBar').hidden = true;
    $('#moveBar').innerHTML = '<span class="ms">open_with</span> Use the arrows to move it, then press OK';
    M.restoreFocus(V.lastK);
  }
  function movePip(dir) {
    const d = 0.25, p = V.pos;
    if (dir === 'left') p.x = Math.max(0, p.x - d); if (dir === 'right') p.x = Math.min(1, p.x + d);
    if (dir === 'up') p.y = Math.max(0, p.y - d); if (dir === 'down') p.y = Math.min(1, p.y + d);
    place('pip', pipRect());
  }

  // ------------------------------------------------------------------ actions and keys
  Object.assign(M.acts, {
    avopen: () => open('dash', 'video'),
    am: id => {
      if (id === 'pip') return enterPip();
      if (id === 'exitpip') return exitPip();
      if (id === 'move') return startMove();
      V.tab = id; drawRail(); drawPanel();
      M.setCur($('[data-f]', panel) || $(`[data-k="am-${id}"]`, rail));
      if (V.ctx === 'app') requestAnimationFrame(relayout);
      M.overlay(`appmenu:${V.ctx}:${V.tab}`);
    },
    avset: (id, v, el) => {
      const c = el && el.classList.contains('na');
      if (c) return toast(el.title || 'This media PC can\'t do that', 4000);
      set({ [id === 'quality' ? 'opt' : id]: id === 'quality' ? 'quality' : v, ...(id === 'quality' ? { value: v } : {}) }, el && el.dataset.k);
    },
    avtog: (id, _y, el) => {
      const it = find(id); if (!it) return;
      if (it.na) return toast(it.na, 4000);
      set(id === 'hdr' ? { hdr: !it.value } : { opt: id, value: !it.value }, el && el.dataset.k);
    },
    avstep: (id, d, el) => { const it = find(id); if (it) set({ opt: id, value: Math.max(it.min, Math.min(it.max, it.value + (+d) * it.step)) }, el && el.dataset.k); },
    avkeep: () => { V.keep = 0; set({ keep: true }, 'av-video-' + ((find('video') || {}).value || 'auto')); },
  });

  M.keys.push(action => {
    if (V.moving) {
      if (['up', 'down', 'left', 'right'].includes(action)) { movePip(action); return true; }
      if (['ok', 'back', 'menu', 'ok_hold'].includes(action)) { endMove(); return true; }
      if (action === 'home') { endMove(); return false; }
      return true;
    }
    if (V.open) {
      if (action === 'menu') { close(); return true; }
      if (action === 'back') {
        if (V.tab && V.ctx !== 'dash' && panel.contains(M.cur())) { const t = V.tab; V.tab = ''; panel.hidden = true; drawRail(); M.setCur($(`[data-k="am-${t}"]`, rail)); if (V.ctx === 'app') requestAnimationFrame(relayout); return true; }
        close(); return true;
      }
      if (action === 'home') { close(true); return false; }
      return false;   // arrows and OK move around the menu like the rest of the dashboard
    }
    if (action === 'menu' && !launch.hidden && !V.pip) { open('app'); return true; }
    if (action === 'menu' && V.pip && !M.anyOverlay()) { open('pip'); return true; }
    return false;
  });
  M.overlays.push(() => V.open);
  M.closers.push(() => close(true));
  addEventListener('resize', () => requestAnimationFrame(relayout));

  M.appView = {
    active: () => V.open || V.pip,
    pip: () => V.pip,
    exitPip,
    click() { if (V.open) close(); else if (V.moving) endMove(); else if (V.pip) exitPip(); },
    opened() { if (V.pip || V.open) { V.pip = false; V.moving = false; close(true); document.body.classList.remove('pip', 'pipmove'); place('full', null); } },
    closed() { V.pip = false; V.moving = false; close(true); document.body.classList.remove('pip', 'pipmove'); launch.classList.remove('float', 'aside'); launch.removeAttribute('style'); $('#moveBar').hidden = true; },
  };

  // Remote preview: show the same menu as the TV
  M.mirrorOv.push(ov => {
    if (!ov.startsWith('appmenu:')) return false;
    const [, ctx, tab] = ov.split(':');
    if (!V.open || V.ctx !== ctx || V.tab !== tab) open(ctx, tab);
    return true;
  });
})();

/* Files page: network folders (SMB) and DLNA media servers, with a built-in video/music player
   (VLC on the media PC transcodes what the browser can't play) and an image viewer. */
(() => {
  const M = window.AMPM, { esc, api, toast } = AMP;
  const $ = s => document.querySelector(s);
  const BROWSER_OK = /\.(mp4|m4v|webm|mov|ogv|mp3|m4a|aac|ogg|opus|wav|flac|jpe?g|png|gif|webp|bmp|avif)$/i;
  const ICON = { folder: 'folder', video: 'movie', audio: 'music_note', image: 'image', file: 'draft', host: 'dns', dlna: 'cast', share: 'folder_shared' };
  let stack = [{ t: 'root' }], items = [], NET = null, busy = false, err = '';
  const sid = Math.random().toString(36).slice(2, 10);

  const top = () => stack[stack.length - 1];
  const size = b => !b ? '' : b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(0) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';

  async function loadNet(scan) {
    if (scan) { await api('/api/net/scan'); toast('Scanning the network…'); }
    NET = await api('/api/net/state').catch(() => null);
    if (NET && NET.running) setTimeout(() => loadNet().then(() => { if (M.page === 'files' && top().t === 'root' && !M.anyOverlay()) refresh(); }), 2500);
  }
  async function open(level) {
    busy = true; err = ''; items = [];
    refresh();
    let r;
    try {
      if (level.t === 'host') r = await api('/api/net/shares?host=' + encodeURIComponent(level.ip));
      if (level.t === 'smb') r = await api('/api/net/list?path=' + encodeURIComponent(level.path));
      if (level.t === 'dlna') r = await api(`/api/net/dlna?loc=${encodeURIComponent(level.loc)}&id=${encodeURIComponent(level.id || '0')}`);
    } catch (e) { r = { ok: false, error: e.message }; }
    busy = false;
    if (r && r.ok) items = r.items; else err = (r && r.error) || 'Couldn\'t open that.';
    refresh(true);
  }
  function refresh(focusFirst) {
    if (M.page !== 'files') return;
    const k = M.cur() && M.cur().dataset.k;
    M.render();
    const el = (!focusFirst && k && document.querySelector(`[data-k="${CSS.escape(k)}"]`)) || document.querySelector('#page .fgrid [data-f]') || document.querySelector('#page [data-f]');
    if (el) M.setCur(el, true);
  }

  function rootHTML() {
    if (!NET) { loadNet(); return '<div class="empty">Looking for network folders and media servers…</div>'; }
    const manual = NET.hosts || [];
    const smb = [...manual.filter(h => h.kind !== 'dlna').map(h => ({ ip: h.ip, name: h.name || h.ip, manual: true })),
                 ...(NET.smb || []).filter(h => !manual.some(m => m.ip === h.ip))];
    const dlna = NET.dlna || [];
    const pend = manual.filter(h => h.kind !== 'smb' && !dlna.some(d => d.ip === h.ip));
    items = [...smb.map(h => ({ ...h, type: 'host' })), ...dlna.map(d => ({ ...d, type: 'dlna' })), ...pend.map(h => ({ ip: h.ip, name: h.name || h.ip, type: 'probe' }))];
    let i = 0;
    const tile = (x, ic, sub) => `<div class="fi" tabindex="0" data-f data-k="fi-${esc(x.type)}-${esc(x.ip)}-${i}" data-act="fopen:${i++}">
      <span class="fic">${x.icon ? `<img src="${esc(x.icon)}" alt="" onerror="this.remove()">` : ''}<span class="ms f">${ic}</span></span><b>${esc(x.name)}</b><small>${esc(sub)}</small></div>`;
    const sec = (t, ic, list) => `<div class="sect"><span class="ms">${ic}</span>${t}<small>${list.length}</small></div>`;
    const smbT = items.filter(x => x.type === 'host'), dlT = items.filter(x => x.type === 'dlna'), prT = items.filter(x => x.type === 'probe');
    return `${sec('Network folders (SMB)', 'folder_shared', smbT)}<div class="fgrid">${smbT.map(x => tile(x, 'dns', x.manual ? `${x.ip} · added` : x.ip)).join('') || '<div class="empty">No computers sharing folders found yet.</div>'}</div>
      ${sec('Media servers (DLNA)', 'cast', [...dlT, ...prT])}<div class="fgrid">${dlT.map(x => tile(x, 'cast', x.ip)).join('')}${prT.map(x => tile(x, 'travel_explore', `${x.ip} · select to look for a server`)).join('') || (dlT.length ? '' : '<div class="empty">No DLNA servers answered yet.</div>')}</div>
      <p class="muted" style="margin-top:1.4rem">Scanned ${NET.subnets && NET.subnets.length ? NET.subnets.join(', ') : 'this network'}${NET.at ? ' · ' + AMP.ago(NET.at) : ''}. Other subnets and specific IPs are set in Configuration &gt; Network.</p>`;
  }

  M.PAGE.files = () => {
    const L = top();
    const crumbs = stack.map((s, j) => `<button class="fch${j === stack.length - 1 ? ' on' : ''}" tabindex="0" data-f data-k="fc-${j}" data-act="fcrumb:${j}">${j === 0 ? '<span class="ms">lan</span>Network' : esc(s.title)}</button>`).join('<span class="ms sep">chevron_right</span>');
    const head = `<div class="fhead an"><h1 class="ttl" style="margin:0">Files</h1><div class="crumbs">${crumbs}</div>
      <div class="fbtns">${L.t === 'root' ? `<button class="btn ghost" tabindex="0" data-f data-k="f-scan" data-act="fscan"><span class="ms${NET && NET.running ? ' spin' : ''}">${NET && NET.running ? 'progress_activity' : 'radar'}</span>${NET && NET.running ? 'Scanning…' : 'Scan network'}</button>` :
        `<button class="btn ghost" tabindex="0" data-f data-k="f-up" data-act="fup"><span class="ms">arrow_upward</span>Up</button>`}</div></div>`;
    if (L.t === 'root') return head + rootHTML();
    if (busy) return head + '<div class="empty"><span class="ms spin">progress_activity</span> Opening…</div>';
    if (err) return head + `<div class="c pgc"><div class="empty"><span class="ms">error</span>${esc(err)}</div></div>`;
    if (!items.length) return head + '<div class="empty">This folder is empty.</div>';
    return head + `<div class="fgrid list">${items.map((x, i) => `<div class="fi ${x.type}" tabindex="0" data-f data-k="fi-${i}" data-act="fopen:${i}">
      <span class="fic">${x.art ? `<img src="${esc(x.art)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="ms f">${ICON[x.type] || 'draft'}</span></span>
      <b>${esc(x.name)}</b><small>${x.type === 'folder' ? 'Folder' : [x.type[0].toUpperCase() + x.type.slice(1), size(x.size), x.duration ? x.duration.split('.')[0] : ''].filter(Boolean).join(' · ')}</small></div>`).join('')}</div>`;
  };

  M.acts.fscan = async () => { await loadNet(true); refresh(); };
  M.acts.fcrumb = j => { stack = stack.slice(0, +j + 1); if (top().t === 'root') { items = []; refresh(true); } else open(top()); };
  M.acts.fup = () => M.acts.fcrumb(stack.length - 2);
  M.acts.fopen = async i => {
    const x = items[+i]; if (!x) return;
    const L = top();
    if (x.type === 'host') { stack.push({ t: 'host', ip: x.ip, title: x.name }); return open(top()); }
    if (x.type === 'dlna') { stack.push({ t: 'dlna', loc: x.location, id: '0', title: x.name }); return open(top()); }
    if (x.type === 'probe') {
      toast('Looking for a media server at ' + x.ip + '…');
      const r = await api('/api/net/probe?ip=' + encodeURIComponent(x.ip)).catch(() => null);
      if (r && r.found && r.found.length) { NET.dlna = [...(NET.dlna || []), ...r.found]; stack.push({ t: 'dlna', loc: r.found[0].location, id: '0', title: r.found[0].name }); return open(top()); }
      return toast('No DLNA server answered at ' + x.ip);
    }
    if (x.type === 'folder') {
      if (L.t === 'dlna') stack.push({ t: 'dlna', loc: L.loc, id: x.id, title: x.name });
      else stack.push({ t: 'smb', path: x.path, title: x.name });
      return open(top());
    }
    const src = x.url || x.path;
    if (x.type === 'image') return viewer(+i);
    if (x.type === 'video' || x.type === 'audio') return play(x, src);
    toast('That file type can\'t be opened here.');
  };
  // back key inside a folder goes up a level instead of leaving the page
  M.keys.push(action => {
    if (M.page !== 'files' || M.anyOverlay() || action !== 'back' || stack.length < 2) return false;
    M.acts.fup(); return true;
  });

  // ---------------------------------------------------------------- player
  let P = null;  // {el, x, src, offset, tx, hideT}
  function direct(x, src) {
    if (src.startsWith('\\\\')) return BROWSER_OK.test(src) ? '/api/net/file?path=' + encodeURIComponent(src) : null;
    if (/^video\/(mp4|webm)|^audio\/(mpeg|mp4|ogg|wav|flac|aac)/.test(x.mime || '')) return src;
    return BROWSER_OK.test(src.split('?')[0]) ? src : null;
  }
  const txURL = (src, t) => `/api/net/transcode?src=${encodeURIComponent(src)}&t=${Math.floor(t)}&sid=${sid}`;
  function play(x, src) {
    closePlayer();
    const url = direct(x, src);
    const audio = x.type === 'audio';
    const box = document.createElement('div');
    box.className = 'player';
    box.innerHTML = `<${audio ? 'audio' : 'video'} id="pv" autoplay playsinline></${audio ? 'audio' : 'video'}>
      ${audio ? `<div class="pa">${x.art ? `<img src="${esc(x.art)}" alt="">` : '<span class="ms f">music_note</span>'}</div>` : ''}
      <div class="pmsg" id="pmsg"></div>
      <div class="pbar" id="pbar"><div class="pt"><b>${esc(x.name)}</b><small id="pinfo">${url ? 'Direct play' : 'Playing through VLC'}</small></div>
        <div class="pr"><span id="pc">0:00</span><div class="track"><i id="pfill"></i></div><span id="pd">--:--</span></div>
        <div class="pk"><button class="btn ghost" tabindex="0" data-f data-k="p-back" data-act="pseek:-30"><span class="ms">replay_30</span></button>
          <button class="btn" tabindex="0" data-f data-k="p-play" data-act="ptoggle"><span class="ms f" id="pico">pause</span></button>
          <button class="btn ghost" tabindex="0" data-f data-k="p-fwd" data-act="pseek:30"><span class="ms">forward_30</span></button>
          <button class="btn ghost" tabindex="0" data-f data-k="p-vlc" data-act="pvlc"><span class="ms">open_in_full</span>Open in VLC</button>
          <button class="btn ghost" tabindex="0" data-f data-k="p-close" data-act="pclose"><span class="ms">close</span>Close</button>
          <span class="muted pk-h">OK pause · ◀ ▶ seek 10s · ▲ ▼ volume · Back closes</span></div></div>`;
    document.body.appendChild(box);
    const el = box.querySelector('#pv');
    P = { el, box, x, src, offset: 0, tx: !url, dur: x.duration ? hms(x.duration) : 0 };
    el.src = url || txURL(src, 0);
    el.addEventListener('timeupdate', tick);
    el.addEventListener('loadedmetadata', () => { if (isFinite(el.duration) && !P.tx) P.dur = el.duration; tick(); });
    el.addEventListener('play', () => { $('#pico').textContent = 'pause'; });
    el.addEventListener('pause', () => { $('#pico').textContent = 'play_arrow'; showBar(); });
    el.addEventListener('error', () => {
      if (P && !P.tx) { P.tx = true; $('#pinfo').textContent = 'Playing through VLC'; el.src = txURL(src, el.currentTime || 0); P.offset = el.currentTime || 0; el.play().catch(() => {}); return; }
      msg('This file couldn\'t be played' + (M.S.server && M.S.server.vlc ? '.' : ': VLC isn\'t installed on the media PC.'));
    });
    el.addEventListener('ended', () => setTimeout(closePlayer, 800));
    M.setCur(box.querySelector('[data-k="p-play"]'), true);
    showBar();
  }
  const hms = s => { const p = String(s).split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : +s || 0; };
  const fmt = t => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  function now() { return P ? P.offset + (P.el.currentTime || 0) : 0; }
  function tick() {
    if (!P) return;
    $('#pc').textContent = fmt(now());
    $('#pd').textContent = P.dur ? fmt(P.dur) : '--:--';
    $('#pfill').style.width = P.dur ? Math.min(100, now() / P.dur * 100) + '%' : '0';
  }
  function msg(t) { const m = $('#pmsg'); if (m) { m.textContent = t; m.classList.add('on'); clearTimeout(m._t); m._t = setTimeout(() => m.classList.remove('on'), 2200); } }
  function showBar() {
    if (!P) return;
    P.box.classList.add('ui');
    clearTimeout(P.hideT);
    P.hideT = setTimeout(() => { if (P && !P.el.paused && P.x.type !== 'audio') P.box.classList.remove('ui'); }, 4000);
  }
  function seek(d) {
    if (!P) return;
    const to = Math.max(0, Math.min(P.dur || 1e9, now() + d));
    if (P.tx) { P.offset = to; P.el.src = txURL(P.src, to); P.el.play().catch(() => {}); }
    else P.el.currentTime = to;
    msg((d > 0 ? '+' : '') + d + 's · ' + fmt(to));
    showBar();
  }
  function closePlayer() {
    if (!P) return;
    P.el.pause(); P.el.removeAttribute('src'); P.el.load();
    if (P.tx) api('/api/net/stop', { sid }).catch(() => {});
    P.box.remove(); P = null;
    const el = document.querySelector('#page .fgrid [data-f]');
    if (el && M.page === 'files') M.setCur(el, true);
  }
  M.acts.ptoggle = () => { if (!P) return; P.el.paused ? P.el.play() : P.el.pause(); showBar(); };
  M.acts.pseek = d => seek(+d);
  M.acts.pclose = () => closePlayer();
  M.acts.pvlc = async () => {
    if (!P) return;
    const src = P.src, t = now();
    const r = await api('/api/net/vlc', { src, t }).catch(e => ({ ok: false, error: e.message }));
    if (r.ok) { closePlayer(); toast('Playing in VLC on the TV. Back closes it.'); }
    else msg(r.error);
  };

  // ---------------------------------------------------------------- image viewer
  let V = null;  // {list, i, zoom, box}
  function viewer(i) {
    const list = items.map((x, j) => ({ x, j })).filter(o => o.x.type === 'image');
    const box = document.createElement('div');
    box.className = 'iview';
    document.body.appendChild(box);
    V = { list, i: list.findIndex(o => o.j === i), zoom: 1, box };
    show();
  }
  function imgURL(x) { const s = x.url || x.path; return s.startsWith('\\\\') ? '/api/net/file?path=' + encodeURIComponent(s) : s; }
  function show() {
    const o = V.list[V.i]; if (!o) return;
    V.zoom = 1;
    V.box.innerHTML = `<img id="ivi" src="${esc(imgURL(o.x))}" alt=""><div class="ivbar"><b>${esc(o.x.name)}</b><small>${V.i + 1} of ${V.list.length} · ◀ ▶ previous / next · ▲ ▼ zoom · Back closes</small></div>
      <button class="ivb l" tabindex="0" data-f data-k="iv-prev" data-act="ivgo:-1"><span class="ms">chevron_left</span></button><button class="ivb r" tabindex="0" data-f data-k="iv-next" data-act="ivgo:1"><span class="ms">chevron_right</span></button>`;
    // preload neighbours
    [V.i + 1, V.i - 1].forEach(k => { const n = V.list[k]; if (n) new Image().src = imgURL(n.x); });
  }
  function closeViewer() { if (!V) return; V.box.remove(); V = null; }
  M.acts.ivgo = d => { if (!V) return; V.i = (V.i + (+d) + V.list.length) % V.list.length; show(); };

  M.keys.push(action => {
    if (P) {
      showBar();
      if (['back', 'home'].includes(action)) { closePlayer(); return action === 'back'; }
      if (action === 'ok' || action === 'playpause') {
        const c = M.cur();
        if (action === 'ok' && c && P.box.contains(c) && c.dataset.k !== 'p-play' && P.box.classList.contains('ui')) return false;  // a button is selected
        M.acts.ptoggle(); return true;
      }
      if (action === 'left' || action === 'right') { if (P.box.classList.contains('ui') && M.cur() && M.cur().dataset.k !== 'p-play') return false; seek(action === 'left' ? -10 : 10); return true; }
      if (action === 'up' || action === 'down') { P.el.volume = Math.max(0, Math.min(1, P.el.volume + (action === 'up' ? 0.1 : -0.1))); msg('Volume ' + Math.round(P.el.volume * 100) + '%'); return true; }
      if (action === 'next' || action === 'prev') { seek(action === 'next' ? 30 : -30); return true; }
      return false;
    }
    if (V) {
      if (['back', 'home'].includes(action)) { closeViewer(); return action === 'back'; }
      if (action === 'left' || action === 'right') { M.acts.ivgo(action === 'left' ? -1 : 1); return true; }
      if (action === 'up' || action === 'down' || action === 'ok') {
        V.zoom = action === 'ok' ? (V.zoom > 1 ? 1 : 2) : Math.max(1, Math.min(4, V.zoom + (action === 'up' ? 0.5 : -0.5)));
        const im = $('#ivi'); if (im) im.style.transform = `scale(${V.zoom})`;
        return true;
      }
      return true;
    }
    return false;
  });
  M.overlays.push(() => !!P || !!V);
  M.closers.push(() => { closePlayer(); closeViewer(); });
  // play/pause from the remote when nothing else uses it
  M.after.files = () => { if (!NET) loadNet(); };
})();

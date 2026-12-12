/* Customize menu (ported from the Tigua "Dashboard color" menu) plus profile picture and layout preferences,
   and the profile switcher with an optional 4-digit PIN. Everything here works with the remote's arrows and OK. */
(() => {
  const M = window.AMPM, { esc, api, toast, pfpHTML, hsl2hex, PFP } = AMP;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const PRESETS = ['#ff3b30', '#ff6b3d', '#ff9500', '#ffcc00', '#c6e03b', '#34c759', '#2bb59a', '#00c7be', '#30b0c7', '#32ade6',
    '#4f8cff', '#2160e8', '#5856d6', '#7b5cff', '#9a7bff', '#af52de', '#d84fd0', '#ff2d92', '#ff6482', '#a2845e'];
  const HUES = [['Red', 0], ['Orange', 28], ['Yellow', 50], ['Lime', 85], ['Green', 130], ['Teal', 170], ['Cyan', 190], ['Blue', 215], ['Indigo', 245], ['Violet', 275], ['Pink', 320]];
  let pre = PRESETS.slice(), tab = 'look';
  const S = () => M.S, P = () => S().settings;
  const anim = () => P().anim || (P().anim = { stops: [], dur: 4, rand: false, on: false });

  function apply() { AMP.applyTheme(document.body, P()); }
  function save(body) { return M.saveLayout(body); }
  function addRecent(c) { const r = [c, ...(P().recents || []).filter(x => x !== c)].slice(0, 10); P().recents = r; return r; }
  function chooseColor(c) {
    const a = anim();
    if (a.on) a.on = false;
    P().accent = c;
    const recents = addRecent(c);
    apply();
    save({ accent: c, anim: a, recents });
    redraw('color');
  }

  // ---------------------------------------------------------------- the menu
  function openCustom(keepK) {
    const s = P(), prof = S().profile || { name: 'Profile', pfp: 'rocket' };
    const a = anim();
    const k = keepK || (M.cur() && $('#drawer').contains(M.cur()) ? M.cur().dataset.k : null);
    const tabs = [['look', 'palette', 'Look'], ['pfp', 'face', 'Profile picture'], ['layout', 'dashboard_customize', 'Layout']];
    $('#dCard').classList.add('cz');
    $('#dCard').innerHTML = `<div class="czh">${pfpHTML(prof.pfp, 'big')}<div><small>Customize for</small><b>${esc(prof.name)}</b></div>
        <button class="btn ghost" tabindex="0" data-f data-k="cz-switch" data-act="profiles"><span class="ms">switch_account</span>Switch user</button></div>
      <div class="cztabs">${tabs.map(([id, ic, l]) => `<button class="fch${tab === id ? ' on' : ''}" tabindex="0" data-f data-k="czt-${id}" data-act="cztab:${id}"><span class="ms">${ic}</span>${l}</button>`).join('')}</div>
      <div class="czb">${tab === 'look' ? look(s, a) : tab === 'pfp' ? pfps(prof) : layout(s)}</div>
      <div class="czf"><span class="muted">${esc(lanHint())}</span><button class="btn ghost" tabindex="0" data-f data-k="d-close" data-act="close">Close</button></div>`;
    $('#drawer').hidden = false;
    M.overlay('custom:' + tab);
    if (tab === 'look') wheel();
    drawTrack();
    M.setCur((k && $(`#drawer [data-k="${CSS.escape(k)}"]`)) || $(`#drawer [data-k="czt-${tab}"]`), true);
  }
  function lanHint() { return `Remote and Configuration: http://${location.host}`; }
  function redraw() { if (!$('#drawer').hidden) openCustom(); }

  function look(s, a) {
    const cur = s.accent;
    return `<div class="czrow"><div class="wheel" id="czWheel"><canvas width="360" height="360"></canvas><span class="mk" hidden></span></div>
      <div class="czc"><div class="cpsel"><i style="background:${cur || 'conic-gradient(red,#ff0,lime,cyan,blue,#f0f,red)'}"></i><span>${cur ? 'Current ' + cur.toUpperCase() : 'Theme color'}</span></div>
        <div class="czl">Presets <button class="mini" tabindex="0" data-f data-k="cz-rand" data-act="czrand" title="Randomize presets"><span class="ms">casino</span></button></div>
        <div class="bubs">${pre.map((c, i) => `<button class="bub" style="background:${c}" tabindex="0" data-f data-k="pre-${i}" data-act="czcol:${c.slice(1)}" data-col="${c}"></button>`).join('')}</div>
        <div class="czl">Shades of</div>
        <div class="hues">${HUES.map(([n, h]) => `<button class="hue" style="background:hsl(${h} 80% 50%)" tabindex="0" data-f data-k="hue-${h}" data-act="czhue:${h}" title="${n}"></button>`).join('')}</div></div></div>
      <div class="ani"><div class="czl"><span class="ms">animation</span>Animation<small>hold OK on a color to add it to the bar · select a dot and press OK to remove it</small></div>
        <div class="arow"><button class="mini${AMP.animOk(a) ? ' on' : ''}" tabindex="0" data-f data-k="cz-play" data-act="czplay"><span class="ms">${AMP.animOk(a) ? 'pause' : 'play_arrow'}</span></button>
          <div class="atrk" id="czTrk"><div class="agr"></div><span class="aph">Add colors here</span><i class="ahd"></i></div>
          <button class="mini" tabindex="0" data-f data-k="cz-dm" data-act="czdur:-1"><span class="ms">remove</span></button><span class="atm">${a.dur.toFixed(2)} s</span><button class="mini" tabindex="0" data-f data-k="cz-dp" data-act="czdur:1"><span class="ms">add</span></button>
          <button class="mini${a.rand ? ' on' : ''}" tabindex="0" data-f data-k="cz-arand" data-act="czarand" title="Random colors every cycle"><span class="ms">casino</span></button></div></div>
      <div class="czl"><span class="ms">history</span>Recents</div>
      <div class="bubs rec">${Array.from({ length: 10 }, (_, i) => { const c = (s.recents || [])[i]; return c ? `<button class="bub" style="background:${c}" tabindex="0" data-f data-k="rec-${i}" data-act="czcol:${c.slice(1)}" data-col="${c}"></button>` : '<i class="bub empty"></i>'; }).join('')}</div>
      <div class="czgrid">
        <div class="d-row">Base theme<span class="sp"></span>${[['mint', '#2bb59a'], ['coral', '#ff8a7a'], ['blue', '#4f8cff'], ['violet', '#9a7bff']].map(([t, c]) => `<button class="sw${s.theme === t && !s.accent ? ' on' : ''}" style="background:${c}" tabindex="0" data-f data-k="th-${t}" data-act="cztheme:${t}"></button>`).join('')}</div>
        <div class="d-row">Dark mode<span class="sp"></span><button class="tg${s.dark ? ' on' : ''}" tabindex="0" data-f data-k="dark" data-act="czdark"><i></i></button></div>
        <div class="d-row">24-hour clock<span class="sp"></span><button class="tg${s.clock_24h ? ' on' : ''}" tabindex="0" data-f data-k="h24" data-act="czh24"><i></i></button></div>
        <div class="d-row">Block ads<span class="sp"></span><button class="tg${(S().settings.adblock || {}).on ? ' on' : ''}" tabindex="0" data-f data-k="adb" data-act="czadb"><i></i></button></div>
        <div class="d-row">Temperature<span class="sp"></span><button class="fch${s.units !== 'celsius' ? ' on' : ''}" tabindex="0" data-f data-k="u-f" data-act="czunits:fahrenheit">°F</button><button class="fch${s.units === 'celsius' ? ' on' : ''}" tabindex="0" data-f data-k="u-c" data-act="czunits:celsius">°C</button></div>
      </div>`;
  }
  function pfps(prof) {
    return `<div class="czl">Pick an animated profile picture</div>
      <div class="pfpg">${Object.keys(PFP).map(id => `<button class="pfpb${prof.pfp === id ? ' on' : ''}" tabindex="0" data-f data-k="pfp-${id}" data-act="czpfp:${id}">${pfpHTML(id)}</button>`).join('')}</div>
      <p class="muted">Names and PINs are set on the Configuration Dashboard &gt; Profiles.</p>`;
  }
  function layout(s) {
    const all = M.pagesAll().filter(p => p.id !== 'home');
    const off = new Set(s.pages_hidden || []);
    const hidC = S().home_cards.filter(c => c.hidden);
    const hidA = S().apps.filter(a => a.hidden);
    const hidS = s.sections_hidden || [];
    const chip = (k, act, label, icon = 'visibility') => `<button class="fch" tabindex="0" data-f data-k="${k}" data-act="${act}"><span class="ms">${icon}</span>${esc(label)}</button>`;
    const none = '<span class="muted">Nothing hidden</span>';
    return `<div class="czl"><span class="ms">view_sidebar</span>Pages in the navbar<small>Home always stays</small></div>
      <div class="chips">${all.map(p => `<button class="fch${off.has(p.id) ? '' : ' on'}" tabindex="0" data-f data-k="pg-${p.id}" data-act="czpage:${p.id}"><span class="ms">${p.icon}</span>${esc(p.label)}</button>`).join('')}</div>
      <div class="czl"><span class="ms">visibility_off</span>Hidden items<small>select one to show it again · hold OK on anything on the dashboard to hide or move it</small></div>
      <div class="hidg"><div><b>Home cards</b><div class="chips">${hidC.map(c => chip('uc-' + c.id, 'unhide:card:' + c.id, M.cardNames[c.id] || c.id)).join('') || none}</div></div>
        <div><b>Apps</b><div class="chips">${hidA.map(a => chip('ua-' + a.id, 'unhide:app:' + a.id, a.name)).join('') || none}</div></div>
        <div><b>Page sections</b><div class="chips">${hidS.map(x => chip('us-' + x, 'czunsec:' + encodeURIComponent(x), M.secName(x))).join('') || none}</div></div>
        <div><b>Pages</b><div class="chips">${[...off].filter(x => x !== 'home').map(x => chip('up-' + x, 'czpage:' + x, (all.find(p => p.id === x) || { label: x }).label)).join('') || none}</div></div></div>`;
  }

  // ---------------------------------------------------------------- color wheel (pointer) and animation bar
  function wheel() {
    const cv = $('#czWheel canvas'); if (!cv) return;
    const ctx = cv.getContext('2d', { willReadFrequently: true }), W = cv.width, R0 = W / 2, img = ctx.createImageData(W, W), D = img.data;
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const dx = x - R0 + .5, dy = y - R0 + .5, d = Math.sqrt(dx * dx + dy * dy), i = (y * W + x) * 4;
      if (d > R0) { D[i + 3] = 0; continue; }
      let hh = Math.atan2(dy, dx) * 180 / Math.PI; if (hh < 0) hh += 360;
      const c = d / R0, X = c * (1 - Math.abs((hh / 60) % 2 - 1)), mm = 1 - c;
      const [r, g, b] = hh < 60 ? [c, X, 0] : hh < 120 ? [X, c, 0] : hh < 180 ? [0, c, X] : hh < 240 ? [0, X, c] : hh < 300 ? [X, 0, c] : [c, 0, X];
      D[i] = (r + mm) * 255; D[i + 1] = (g + mm) * 255; D[i + 2] = (b + mm) * 255; D[i + 3] = d > R0 - 1.5 ? Math.max(0, (R0 - d) / 1.5) * 255 : 255;
    }
    ctx.putImageData(img, 0, 0);
    const wh = $('#czWheel'), mk = $('.mk', wh);
    const pick = (e, done) => {
      const r = cv.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      const dx = x - .5, dy = y - .5, d = Math.hypot(dx, dy); if (d > .49) { x = .5 + dx / d * .49; y = .5 + dy / d * .49; }
      const p = ctx.getImageData(Math.min(W - 1, x * W) | 0, Math.min(W - 1, y * W) | 0, 1, 1).data, hx = AMP.rgb2hex(p[0], p[1], p[2]);
      mk.hidden = false; mk.style.left = x * 100 + '%'; mk.style.top = y * 100 + '%'; mk.style.background = hx;
      if (done) chooseColor(hx); else AMP.setAccent(document.body, hx);
    };
    if (M.mirror) return;   // the Remote preview only selects; it never changes colors itself
    wh.addEventListener('pointerdown', e => { e.stopPropagation(); wh.setPointerCapture(e.pointerId); pick(e); wh.onpointermove = ev => pick(ev); wh.onpointerup = ev => { wh.onpointermove = wh.onpointerup = null; pick(ev, true); }; });
  }
  function stops() { const a = anim(); return a.rand ? (AMP.ANIM.r || []) : a.stops.slice().sort((x, y) => x.p - y.p); }
  function drawTrack() {
    const tr = $('#czTrk'); if (!tr) return;
    const S2 = stops();
    $('.agr', tr).style.background = S2.length >= 2 ? `linear-gradient(90deg,${S2.map(s => `${s.c} ${(s.p * 100).toFixed(1)}%`).join(',')})` : S2.length === 1 ? S2[0].c : '';
    tr.classList.toggle('empty', !S2.length);
    $$('.ast', tr).forEach(x => x.remove());
    S2.forEach((s, i) => tr.insertAdjacentHTML('beforeend', `<button class="ast" style="left:${s.p * 100}%;background:${s.c}" tabindex="0" data-f data-k="ast-${i}" data-act="czdel:${i}" title="Remove"></button>`));
    $('.ahd', tr).style.display = AMP.animOk(anim()) ? '' : 'none';
  }
  AMP.ANIM.onTick = f => { const hd = $('#czTrk .ahd'); if (hd) hd.style.left = f * 100 + '%'; };
  function setAnim(a) { P().anim = a; document.body._accKey = null; apply(); save({ anim: a }); }
  function addStop(c) {
    const a = anim();
    if (a.stops.length >= 5) return toast('The bar holds up to 5 colors');
    a.stops.push({ c, p: 0 }); a.rand = false;
    a.stops.forEach((s, i) => { s.p = a.stops.length === 1 ? 0 : i / (a.stops.length - 1); });
    if (a.stops.length >= 2) a.on = true;
    setAnim(a); openCustom(); toast(`Added to the animation (${a.stops.length} of 5)`);
  }

  // ---------------------------------------------------------------- actions
  Object.assign(M.acts, {
    cztab: x => { tab = x; openCustom('czt-' + x); },
    czcol: x => chooseColor('#' + x),
    czrand: () => { pre = Array.from({ length: 20 }, () => hsl2hex(Math.random() * 360, 60 + Math.random() * 40, 42 + Math.random() * 30)); openCustom('cz-rand'); },
    czhue: h => { h = +h; pre = []; for (let i = 0; i < 10; i++) pre.push(hsl2hex((h - 27 + i * 6 + 360) % 360, 100, 28 + i * 4.4)); for (let i = 0; i < 10; i++) pre.push(hsl2hex((h - 27 + i * 6 + 360) % 360, 80, 62 + i * 2.6)); openCustom('hue-' + h); },
    czplay: () => { const a = anim(); if (!a.rand && a.stops.length < 2) return toast('Add at least 2 colors to the bar (hold OK on a color)'); a.on = !AMP.animOk(a); setAnim(a); openCustom('cz-play'); },
    czarand: () => { const a = anim(); a.rand = !a.rand; AMP.ANIM.r = null; if (a.rand) a.on = true; setAnim(a); openCustom('cz-arand'); },
    czdur: d => { const a = anim(); a.dur = Math.max(.25, Math.min(20, a.dur + (+d) * (a.dur >= 4 ? 1 : .25))); setAnim(a); openCustom(+d > 0 ? 'cz-dp' : 'cz-dm'); },
    czdel: i => { const a = anim(); const s = stops()[+i]; a.stops = a.stops.filter(x => x !== s); if (a.stops.length < 2 && !a.rand) a.on = false; setAnim(a); openCustom('cz-play'); },
    cztheme: t => { P().theme = t; P().accent = ''; const a = anim(); a.on = false; apply(); save({ theme: t, accent: '', anim: a }); openCustom('th-' + t); },
    czdark: () => { P().dark = !P().dark; document.body._accKey = null; apply(); save({ dark: P().dark }); openCustom('dark'); },
    czadb: async () => {
      const ab = S().settings.adblock || (S().settings.adblock = {});
      const r = await api('/api/adblock/toggle', { on: !ab.on });
      if (!r.ok) return toast(r.error || 'Not changed', 6000);
      ab.on = !ab.on; toast(r.message); openCustom('adb');
    },
    czh24: () => { P().clock_24h = !P().clock_24h; save({ clock_24h: P().clock_24h }); openCustom('h24'); },
    czunits: u => { P().units = u; save({ units: u }); openCustom('u-' + u[0]); },
    czpfp: id => { const pr = S().profile; pr.pfp = id; save({ pfp: id }); const el = $('#profPill'); el.dataset.key = pr.id + id + pr.name; el.innerHTML = `${pfpHTML(id)}<span>${esc(pr.name)}</span>`; openCustom('pfp-' + id); },
    czpage: id => { const off = new Set(P().pages_hidden || []); M.setHidden('page', id, !off.has(id)); openCustom('pg-' + id); },
    czunsec: x => { M.setHidden('sec', decodeURIComponent(x), false); openCustom(); },
  });
  // hold OK on a color bubble adds it to the animation bar
  M.keys.push(action => {
    if (action !== 'ok_hold' || $('#drawer').hidden) return false;
    const c = M.cur(); if (!c || !c.dataset.col) return false;
    addStop(c.dataset.col); return true;
  });
  M.openCustom = () => openCustom();
  M.setCustomTab = t => { tab = t; };

  // ---------------------------------------------------------------- profiles + PIN
  let pinFor = null, pin = '';
  async function openProfiles() {
    const r = await api('/api/profiles').catch(() => null);
    if (!r) return;
    pinFor = null;
    M.closeOverlays();
    const m = $('#mCard');
    m.classList.add('wide');
    m.innerHTML = `<div class="src">Who's watching?</div><h2>Switch user</h2>
      <div class="profg">${r.profiles.map(p => `<button class="profb${p.id === r.active ? ' on' : ''}" tabindex="0" data-f data-k="prof-${p.id}" data-act="psw:${p.id}">${pfpHTML(p.pfp, 'big')}<b>${esc(p.name)}</b>${p.pin_set ? '<small><span class="ms">lock</span>PIN</small>' : p.id === r.active ? '<small>Signed in</small>' : ''}</button>`).join('')}</div>
      <p class="muted">Add people and PINs on the Configuration Dashboard &gt; Profiles.</p>
      <div style="margin-top:1rem"><button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button></div>`;
    $('#modal').hidden = false;
    M.overlay('profiles');
    M.setCur($(`#mCard [data-k="prof-${r.active}"]`) || $('#mCard [data-f]'));
    window._ampProfiles = r.profiles;
  }
  async function switchTo(id, code) {
    const r = await fetch('/api/profile/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, pin: code }) }).then(x => x.json());
    if (r.ok) { M.closeOverlays(); return true; }
    if (r.pin_required) return false;
    toast(r.error || 'Couldn\'t switch');
    return true;
  }
  function pinPad(p) {
    pinFor = p; pin = '';
    const m = $('#mCard');
    m.innerHTML = `<div class="src">${esc(p.name)}</div><h2>Enter PIN</h2><div class="pinrow">${pfpHTML(p.pfp, 'big')}<div class="pins" id="pinDots">${'<i></i>'.repeat(4)}</div></div>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'back', 0, 'del'].map(k => `<button class="pk" tabindex="0" data-f data-k="pk-${k}" data-act="pk:${k}">${k === 'del' ? '<span class="ms">backspace</span>' : k === 'back' ? '<span class="ms">arrow_back</span>' : k}</button>`).join('')}</div>
      <p class="muted">Use the number buttons, or type the digits on the Remote's keyboard.</p>`;
    M.setCur($('#mCard [data-k="pk-5"]'));
  }
  function dots(bad) { const d = $('#pinDots'); if (!d) return; d.innerHTML = Array.from({ length: 4 }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join(''); d.classList.toggle('bad', !!bad); }
  async function digit(k) {
    if (pin.length >= 4) return;
    pin += k; dots();
    if (pin.length === 4) {
      const ok = await switchTo(pinFor.id, pin);
      if (!ok) { pin = ''; dots(true); toast('Wrong PIN'); }
    }
  }
  Object.assign(M.acts, {
    psw: async id => {
      const p = (window._ampProfiles || []).find(x => x.id === id);
      if (!p) return;
      if (p.pin_set && !(S().profile && S().profile.id === id)) return pinPad(p);
      await switchTo(id);
    },
    pk: k => { if (k === 'del') { pin = pin.slice(0, -1); dots(); } else if (k === 'back') openProfiles(); else digit(k); },
  });
  M.keys.push((action, value) => {
    if (!pinFor || $('#modal').hidden) return false;
    if (action === 'text') { String(value || '').replace(/\D/g, '').split('').forEach(digit); return true; }
    return false;
  });
  M.closers.push(() => { pinFor = null; $('#mCard').classList.remove('wide'); });
  M.openProfiles = openProfiles;
})();

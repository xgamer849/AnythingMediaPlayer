/* Media Dashboard (TV). Keyboard / remote driven with spatial focus, select+hold to edit. */
(() => {
  const { $, $$, esc, api, toast, wx, ago, greet, clock, day, tileHTML } = AMP;
  let S = null, WX = null, HA = null, SYS = null;
  const NEWS = {};
  let page = 'home', newsTopic = 'TOP', detFilter = 'all';
  let move = null;          // {kind:'card'|'app', id}
  let holdTarget = null;    // {kind, id, name}
  let launched = null;
  let remotes = 0;

  const app = $('#app');
  /* The selection is our own (class "kf"), not browser focus: it shows even when the TV
     browser window isn't focused, which is the case while a remote drives it. */
  let CUR = null;
  function cur() { return CUR && CUR.isConnected ? CUR : null; }
  const MIRROR = new URLSearchParams(location.search).has('mirror');
  let curT = null;
  function setCur(el, noScroll) {
    if (!el) return;
    if (CUR && CUR !== el) CUR.classList.remove('kf');
    CUR = el;
    el.classList.add('kf');
    if (!MIRROR && el.dataset.k) { clearTimeout(curT); curT = setTimeout(() => api('/api/status', { page, focus: el.dataset.k }).catch(() => {}), 120); }
    try { el.focus({ preventScroll: true }); } catch {}
    if (!noScroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
  const HOLD_MS = 600;

  // ------------------------------------------------------------------ data
  async function loadState() {
    S = await api('/api/state');
    AMP.applyTheme(document.body, S.settings);
  }
  async function loadWeather() {
    if (!S.settings.weather.show_on_media) return;
    WX = await api('/api/weather').catch(() => null);
  }
  async function loadNews(topic = 'TOP') {
    if (!S.settings.news.show_on_media) return;
    const r = await api('/api/news?topic=' + encodeURIComponent(topic)).catch(() => null);
    if (r && r.ok) NEWS[topic] = r.items;
  }
  async function loadHA() {
    if (!S.ha.enabled) { HA = null; return; }
    HA = await api('/api/ha/data').catch(() => null);
  }
  /* Home Assistant cards only show once their app is added from the Apps page (and a server is linked) */
  const HA_APP = { thermostats: 'climate', lights: 'lights', music: 'music', detections: 'protect', cameras: 'protect' };
  const haInstalled = f => !HA_APP[f] || (S.settings.ha_apps || []).includes(HA_APP[f]);
  const haOn = f => S && S.ha.enabled && S.ha.features[f] && haInstalled(f) && HA && HA.ok !== false;

  // ------------------------------------------------------------------ pages
  function pages() {
    const p = [{ id: 'home', icon: 'home', label: 'Home' }, { id: 'apps', icon: 'apps', label: 'Apps' }];
    if (S.settings.weather.show_on_media) p.push({ id: 'weather', icon: 'partly_cloudy_day', label: 'Weather' });
    if (S.settings.news.show_on_media) p.push({ id: 'news', icon: 'newspaper', label: 'News' });
    if (allCams().length) p.push({ id: 'cameras', icon: 'videocam', label: 'Cameras' });
    p.push({ id: 'files', icon: 'folder_open', label: 'Files' });
    if (S.ha.enabled) {
      const f = S.ha.features, on = x => f[x] && haInstalled(x);
      if (on('detections') && !allCams().length) p.push({ id: 'cameras', icon: 'videocam', label: 'Cameras' });
      if (on('lights')) p.push({ id: 'lights', icon: 'lightbulb', label: 'Lights' });
      if (on('thermostats')) p.push({ id: 'climate', icon: 'thermostat', label: 'Climate' });
      if (on('music')) p.push({ id: 'music', icon: 'music_note', label: 'Music' });
    }
    const off = new Set((S.settings.pages_hidden || []).filter(x => x !== 'home'));
    const seen = new Set();
    return p.filter(x => !off.has(x.id) && !seen.has(x.id) && seen.add(x.id));
  }
  const TITLES = { home: 'Home', apps: 'Apps', weather: 'Weather', news: 'News', cameras: 'Cameras', lights: 'Lights', climate: 'Climate', music: 'Music', files: 'Files', store: 'App Store' };

  function renderRail() {
    const r = $('#rail');
    r.innerHTML = `<div class="ind" id="ind"></div><div class="logo"><span class="ms f">play_circle</span></div>` +
      pages().map(p => `<button class="it${p.id === page ? ' on' : ''}" tabindex="0" data-f data-k="rail-${p.id}" data-act="page:${p.id}"><span class="ms${p.id === page ? ' f' : ''}">${p.icon}</span><span class="tip">${p.label}</span></button>`).join('') +
      `<div class="sp"></div><button class="it" tabindex="0" data-f data-k="rail-settings" data-act="settings"><span class="cwheel"></span><span class="tip">Configuration</span></button>` +
      `<button class="it" tabindex="0" data-f data-k="rail-av" data-act="avopen"><span class="ms">settings</span><span class="tip">Video &amp; audio settings</span></button>`;
    requestAnimationFrame(moveInd);
  }
  function moveInd() {
    const on = $('#rail .it.on'), ind = $('#ind');
    if (!on || !ind) { if (ind) ind.style.opacity = 0; return; }
    ind.style.opacity = 1;
    ind.style.top = on.offsetTop + 'px';
    ind.style.left = on.offsetLeft + 'px';
  }

  // ------------------------------------------------------------------ cards
  function cardAvailable(id) {
    switch (id) {
      case 'weather': return S.settings.weather.show_on_media;
      case 'news': return S.settings.news.show_on_media;
      case 'greeting': case 'apps': return true;
      case 'discover': return !!CARD.discover;
      case 'thermostats': return haOn('thermostats') && HA.thermostats && HA.thermostats.length;
      case 'music': return haOn('music') && HA.music;
      case 'detections': return haOn('detections') && HA.detections;
      case 'cameras': return allCams().length > 0;
      case 'lights': return haOn('lights') && HA.lights && HA.lights.length;
    }
    return false;
  }
  const SPAN = { greeting: 'span2', apps: 'span3', detections: 'span2', discover: 'span3' };

  function card(id, i) {
    const self = id === 'greeting' || id === 'weather';
    let inner = CARD[id] ? CARD[id]() : '';
    /* group cards: their title can be selected, and select+hold on it moves or hides the whole card */
    if (!self) inner = inner.replace(/^\s*<h4>/, `<h4 class="ch" tabindex="0" data-f data-k="cardh-${id}" data-act="cardsel:${id}">`);
    const act = id === 'weather' ? 'page:weather' : id === 'greeting' ? 'page:news' : '';
    const cls = id === 'greeting' ? 'c hero greet' : id === 'weather' ? 'c wxc' : id === 'news' ? 'c newsc' : 'c';
    const sz = cardSize(id);
    const handles = resize && resize.id === id ? ['top', 'right', 'bottom', 'left'].map(s => {
      const out = { top: 'expand_less', right: 'chevron_right', bottom: 'expand_more', left: 'chevron_left' }[s];
      const inn = { top: 'expand_more', right: 'chevron_left', bottom: 'expand_less', left: 'chevron_right' }[s];
      return `<div class="rh rh-${s}"><button tabindex="0" data-f data-k="rs-${s}-grow" data-act="rsz:${s}:1" title="Stretch"><span class="ms">${out}</span></button><button tabindex="0" data-f data-k="rs-${s}-shrink" data-act="rsz:${s}:-1" title="Shrink"><span class="ms">${inn}</span></button></div>`;
    }).join('') : '';
    return `<div class="card-wrap an${resize && resize.id === id ? ' sizing' : ''}" style="--i:${i};grid-column:span ${sz.w};grid-row:span ${sz.h};--rows:${sz.h}" data-card="${id}" data-hold="card:${id}">
      <div class="${cls}" ${self ? `tabindex="0" data-f data-k="card-${id}" data-act="${act}"` : ''} data-slot="${id}">${inner}</div>${handles}</div>`;
  }
  /* card size in grid columns (1-3) and rows (1-3), per profile */
  function cardSize(id) {
    const c = (S.home_cards || []).find(x => x.id === id) || {};
    const w0 = { span2: 2, span3: 3 }[SPAN[id]] || 1;
    return { w: c.w || w0, h: c.h || 1 };
  }
  let resize = null;
  function resizeStep(side, d) {
    const c = S.home_cards.find(x => x.id === resize.id); if (!c) return;
    const sz = cardSize(c.id);
    const horiz = side === 'left' || side === 'right';
    const v = (horiz ? sz.w : sz.h) + d;
    if (v > 3) return toast(horiz ? 'It already spans the full width' : 'It can\'t get taller than 3 rows');
    if (v < 1) return toast(horiz ? 'It\'s already as narrow as it gets' : 'It\'s already 1 row tall');
    c.w = sz.w; c.h = sz.h; c[horiz ? 'w' : 'h'] = v;
    const k = cur() && cur().dataset.k;
    render(false);
    const el = (k && $(`[data-k="${CSS.escape(k)}"]`)) || $(`[data-k="rs-${side}-grow"]`);
    if (el) setCur(el);
  }
  function startResize(t) {
    resize = { id: t.id, name: t.name, k: t.k };
    render(false);
    setCur($('[data-k="rs-right-grow"]'));
    $('#moveBar').innerHTML = '<span class="ms">aspect_ratio</span> Arrows stretch or shrink the card, or pick a handle. Press OK when done';
    $('#moveBar').hidden = false;
    editing('resize', t.name, 'card');
  }
  function endResize() {
    const r = resize; resize = null;
    $('#moveBar').hidden = true;
    $('#moveBar').innerHTML = '<span class="ms">open_with</span> Use the arrows to move it, then press OK';
    editing('');
    render(false);
    saveLayout({ home_cards: S.home_cards });
    toast('Saved');
    restoreFocus(r && r.k);
  }

  const CARD = {
    greeting() {
      const g = HA && HA.greeting && haOn('greeting_stats') ? HA.greeting : null;
      const head = (NEWS.TOP || [])[0];
      const loc = S.settings.location.name ? S.settings.location.name.split(',')[0] : '';
      let stats = '';
      if (g) stats = `<div class="stats">
        <div class="st"><span class="ms">lightbulb</span><b>${g.lights_on}</b> of ${g.lights_total} lights on</div>
        ${g.inside != null ? `<div class="st"><span class="ms">home</span><b>${g.inside}°</b> inside</div>` : ''}
        ${g.humidity != null ? `<div class="st"><span class="ms">humidity_percentage</span><b>${g.humidity}%</b></div>` : ''}
        <div class="st"><span class="ms">videocam</span><b>${g.cameras}</b> cameras</div></div>`;
      else stats = `<div class="stats"><div class="st"><span class="ms">apps</span><b>${S.apps.filter(a => !a.hidden).length}</b> apps ready</div>
        ${remotes ? `<div class="st"><span class="ms">settings_remote</span><b>${remotes}</b> remote${remotes > 1 ? 's' : ''} connected</div>` : ''}</div>`;
      return `<div class="glow"></div>
        <div class="big">${greet()}, <em>${esc(S.settings.device_name === 'Media PC' ? 'welcome back' : 'welcome home')}</em></div>
        <div class="sub">${new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}${loc ? ' · ' + esc(loc) : ''}${WX && WX.ok ? ' · ' + Math.round(WX.current.temperature_2m) + WX.units + ' and ' + wx(WX.current.weather_code, WX.current.is_day).text.toLowerCase() : ''}</div>
        ${stats}
        ${head && S.settings.news.show_on_media ? `<div class="ticker"><b>NEWS</b><span class="tx">${esc(head.title)}</span></div>` : ''}`;
    },
    weather() {
      if (!WX) return `<h4><span class="ms">partly_cloudy_day</span>Weather</h4><div class="empty">Loading…</div>`;
      if (!WX.ok) return `<h4><span class="ms">partly_cloudy_day</span>Weather</h4><div class="empty"><span class="ms">location_off</span>${esc(WX.error)}</div>`;
      const c = WX.current, w = wx(c.weather_code, c.is_day), d0 = WX.daily[0];
      return `<h4><span class="ms">partly_cloudy_day</span>Weather<small>${esc((S.settings.location.name || '').split(',')[0])}</small></h4>
        <div class="now"><span class="ms f">${w.icon}</span><div><div class="t">${Math.round(c.temperature_2m)}°</div>
        <div class="d">${w.text} · H ${Math.round(d0.hi)}° L ${Math.round(d0.lo)}°</div></div></div>
        <div class="days">${WX.daily.slice(1, 6).map(d => `<div class="dd">${day(d.date)}<span class="ms f">${wx(d.code).icon}</span><b>${Math.round(d.hi)}°</b> ${Math.round(d.lo)}°</div>`).join('')}</div>`;
    },
    apps() {
      const list = S.apps.filter(a => !a.hidden);
      return `<h4><span class="ms">apps</span>Apps<small>Hold OK to move or hide</small></h4>
        <div class="appsrow">${list.map(a => appTile(a, 'home')).join('')}</div>`;
    },
    news() {
      const items = (NEWS.TOP || []).slice(0, 4);
      return `<h4><span class="ms">newspaper</span>Top stories<small>${items[0] ? ago(items[0].ts) : ''}</small></h4>` +
        (items.length ? items.map((n, i) => `<div class="it" tabindex="0" data-f data-k="news-${i}" data-act="read:TOP:${i}"><span class="n">${i + 1}</span><div><div class="t">${esc(n.title)}</div><small>${esc(n.source)} · ${ago(n.ts)}</small></div></div>`).join('')
          : `<div class="empty">Loading headlines…</div>`);
    },
    thermostats() {
      return `<h4><span class="ms">thermostat</span>Thermostats${HA.demo ? ' <span class="demo">DEMO</span>' : ''}</h4><div class="thl">${HA.thermostats.map(thermo).join('')}</div>`;
    },
    music() {
      return `<h4><span class="ms">music_note</span>Music Assistant${HA.demo ? ' <span class="demo">DEMO</span>' : ''}</h4>${musicBody(HA.music, false)}`;
    },
    detections() {
      const list = HA.detections.filter(d => detFilter === 'all' || d.kind === detFilter).slice(0, 4);
      return `<h4><span class="ms">frame_person</span>Detections${HA.demo ? ' <span class="demo">DEMO</span>' : ''}
        <span class="fil">${['all', 'person', 'vehicle', 'animal', 'package'].map(k => `<button class="fch${detFilter === k ? ' on' : ''}" tabindex="0" data-f data-k="detf-${k}" data-act="detf:${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</span></h4>
        <div class="dets">${list.map((d, i) => detTile(d, i)).join('') || '<div class="empty">No detections</div>'}</div>`;
    },
    cameras() {
      const list = allCams();
      return `<h4><span class="ms">videocam</span>Cameras${HA && HA.demo && haOn('cameras') ? ' <span class="demo">DEMO</span>' : ''}<small>${list.length}</small></h4>
        <div class="cams">${list.slice(0, 4).map(c => camTile(c)).join('')}</div>`;
    },
    lights() {
      return `<h4><span class="ms">lightbulb</span>Quick lights${HA.demo ? ' <span class="demo">DEMO</span>' : ''}<small>${HA.lights.filter(l => l.on).length} on</small></h4>
        <div class="lights" style="grid-template-columns:repeat(3,1fr)">${HA.lights.slice(0, 6).map(lightTile).join('')}</div>`;
    },
  };

  function appTile(a, where) {
    return `<div class="tilew" tabindex="0" data-f data-k="${where}-app-${esc(a.id)}" data-act="launch:${esc(a.id)}" data-hold="app:${esc(a.id)}">${tileHTML(a)}<div class="nm">${esc(a.name)}</div></div>`;
  }
  const bucket = s => Math.floor(Date.now() / (s * 1000));
  const camSrc = (e, s = 10) => e.startsWith('amp:') ? `/api/cams/${encodeURIComponent(e.slice(4))}/snapshot?t=${bucket(s)}` : `/api/ha/camera/${encodeURIComponent(e)}?t=${bucket(s)}`;
  /* cameras from Home Assistant (UniFi Protect etc.) plus ONVIF/RTSP cameras added directly */
  function allCams() {
    const out = haOn('cameras') && HA.cameras ? HA.cameras.slice() : [];
    for (const c of (S && S.cameras) || []) if (c.enabled !== false) out.push({ entity: 'amp:' + c.id, name: c.name, direct: true });
    return out;
  }
  function camTile(c, big) {
    return `<div class="cam" tabindex="0" data-f data-k="cam-${esc(c.entity)}" data-act="cam:${esc(c.entity)}"><img data-cam="${esc(c.entity)}" src="${camSrc(c.entity)}" alt=""><span class="lb">${esc(c.name)}</span></div>`;
  }
  const DETICON = { person: 'person', vehicle: 'directions_car', animal: 'pets', package: 'package_2', motion: 'motion_sensor_active' };
  function detTile(d, i) {
    const src = d.camera ? camSrc(d.camera, 60) : '';
    return `<div class="det" tabindex="0" data-f data-k="det-${esc(d.entity)}-${i}" data-act="det:${i}">${src ? `<img src="${src}" alt="">` : ''}${d.active ? '<span class="live">NOW</span>' : ''}
      <div class="lb"><span class="ms">${DETICON[d.kind] || 'motion_sensor_active'}</span>${esc(d.name)}<small>${ago(d.ts)}</small></div></div>`;
  }
  function detsInner() {
    const dets = HA.detections.filter(d => detFilter === 'all' || d.kind === detFilter);
    return dets.map((d, i) => detTile(d, i)).join('') || '<div class="empty">No detections</div>';
  }
  function lightTile(l) {
    const col = l.rgb ? `rgb(${l.rgb.join(',')})` : '#ffd27a';
    return `<div class="lc${l.on ? ' on' : ''}" style="--lcol:${col}" tabindex="0" data-f data-k="light-${esc(l.entity)}" data-act="light:${esc(l.entity)}">
      <div class="vis"><span class="ms${l.on ? ' f' : ''}">lightbulb</span></div><div class="nm">${esc(l.name)}</div><div class="st">${l.na ? 'Unavailable' : l.on ? l.brightness + '%' : 'Off'}</div></div>`;
  }
  function thermo(t) {
    const tgt = t.target ?? t.low ?? '--';
    const p = t.current ? Math.max(5, Math.min(100, (t.current - 50) / 40 * 100)) : 0;
    return `<div class="th"><div class="ring" style="--p:${p}"><b>${t.current != null ? Math.round(t.current) + '°' : '--'}</b></div>
      <div><div class="nm">${esc(t.name)}</div><div class="md">${esc((t.mode || '').replace('_', ' / '))}${t.action ? ' · ' + esc(t.action) : ''}</div></div>
      <div class="ctl"><button class="rb" tabindex="0" data-f data-k="th-${esc(t.entity)}-d" data-act="th:${esc(t.entity)}:-1"><span class="ms">remove</span></button>
      <span class="tg2">${typeof tgt === 'number' ? Math.round(tgt) + '°' : tgt}</span>
      <button class="rb" tabindex="0" data-f data-k="th-${esc(t.entity)}-u" data-act="th:${esc(t.entity)}:1"><span class="ms">add</span></button></div></div>`;
  }
  function musicBody(m, big) {
    if (!m) return '<div class="empty">No players found</div>';
    const playing = m.state === 'playing';
    return `<div class="mus" ${big ? 'style="gap:2.4rem"' : ''}><div class="art" style="${m.art ? `background-image:url('${esc(m.art)}')` : ''}${big ? ';width:16rem;height:16rem;border-radius:2rem' : ''}">${m.art ? '' : '<span class="ms f">album</span>'}</div>
      <div style="min-width:0;flex:1"><div class="ti" ${big ? 'style="font-size:2.4rem"' : ''}>${esc(m.title || 'Nothing playing')}${playing ? '<span class="eq"><i></i><i></i><i></i></span>' : ''}</div>
      <div class="ar" ${big ? 'style="font-size:1.3rem"' : ''}>${esc(m.artist || '')}${m.album ? ' · ' + esc(m.album) : ''}</div>
      <div class="pl"><span class="ms" style="font-size:1rem">speaker</span> ${esc(m.name)}</div>
      ${m.duration ? `<div class="prog"><i style="width:${(m.position / m.duration * 100).toFixed(1)}%"></i></div>` : ''}
      <div class="ctl"><button class="rb" tabindex="0" data-f data-k="mus-prev${big ? 'B' : ''}" data-act="mus:media_previous_track"><span class="ms">skip_previous</span></button>
      <button class="rb pp" tabindex="0" data-f data-k="mus-pp${big ? 'B' : ''}" data-act="mus:media_play_pause"><span class="ms f">${playing ? 'pause' : 'play_arrow'}</span></button>
      <button class="rb" tabindex="0" data-f data-k="mus-next${big ? 'B' : ''}" data-act="mus:media_next_track"><span class="ms">skip_next</span></button>
      <button class="rb" tabindex="0" data-f data-k="mus-vd${big ? 'B' : ''}" data-act="musvol:-10"><span class="ms">volume_down</span></button>
      <button class="rb" tabindex="0" data-f data-k="mus-vu${big ? 'B' : ''}" data-act="musvol:10"><span class="ms">volume_up</span></button>
      <span class="muted" style="align-self:center;font-size:.9rem">${m.volume}%</span></div></div></div>`;
  }

  // ------------------------------------------------------------------ page renderers
  const PAGE = {
    home() {
      const cards = S.home_cards.filter(c => !c.hidden && cardAvailable(c.id));
      return `<div class="home">${cards.map((c, i) => card(c.id, i)).join('')}</div>`;
    },
    apps() {
      const vis = S.apps.filter(a => !a.hidden), hid = S.apps.filter(a => a.hidden);
      return `<h1 class="ttl">Your <em class="s">apps</em></h1>
        <div class="appsgrid">${vis.map(a => appTile(a, 'apps')).join('')}
        <div class="tilew" tabindex="0" data-f data-k="apps-add" data-act="page:store"><div class="addtile"><div><span class="ms">add_circle</span>Add from the App Store</div></div><div class="nm">Add apps</div></div></div>
        ${haAppsCard()}
        ${M.extraApps ? M.extraApps() : ''}
        ${hid.length ? `<div class="sect"><span class="ms">visibility_off</span>Hidden apps · press OK to show again</div>
        <div class="appsgrid">${hid.map(a => `<div class="tilew" tabindex="0" data-f data-k="hid-${esc(a.id)}" data-act="unhide:app:${esc(a.id)}">${tileHTML(a)}<div class="nm">${esc(a.name)}</div></div>`).join('')}</div>` : ''}`;
    },
    weather() {
      if (!WX || !WX.ok) return `<h1 class="ttl">Weather</h1><div class="c pgc"><div class="empty"><span class="ms">location_off</span>${esc(WX ? WX.error : 'Loading…')}</div></div>`;
      const c = WX.current, w = wx(c.weather_code, c.is_day), d0 = WX.daily[0];
      const hrs = WX.hourly.slice(0, 24).filter((_, i) => i % 2 === 0);
      const temps = hrs.map(h => h.temp), mn = Math.min(...temps), mx = Math.max(...temps);
      const tm = s => new Date(s).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      return `<div class="grid2">
        <div class="c hero pgc an" style="--i:0;min-height:22rem"><div class="glow"></div>
          <div style="font-size:1.1rem;opacity:.8">${esc(S.settings.location.name)}</div>
          <div class="wxnow"><span class="ms f">${w.icon}</span><div><div class="t">${Math.round(c.temperature_2m)}°</div><div class="d">${w.text} · feels like ${Math.round(c.apparent_temperature)}°</div></div></div>
          <div class="wxmeta"><div class="st"><span class="ms">arrow_upward</span>H ${Math.round(d0.hi)}°</div><div class="st"><span class="ms">arrow_downward</span>L ${Math.round(d0.lo)}°</div>
          <div class="st"><span class="ms">humidity_percentage</span>${c.relative_humidity_2m}%</div><div class="st"><span class="ms">air</span>${Math.round(c.wind_speed_10m)} ${WX.wind_units}</div>
          <div class="st"><span class="ms">water_drop</span>${d0.pop ?? 0}% rain</div><div class="st"><span class="ms">wb_twilight</span>${tm(d0.sunrise)} / ${tm(d0.sunset)}</div></div></div>
        <div class="c pgc an" style="--i:1"><h4>Next 24 hours</h4><div class="hours">${hrs.map(h => `<div class="h"><span class="v">${Math.round(h.temp)}°</span><div class="col"><i style="height:${20 + (h.temp - mn) / ((mx - mn) || 1) * 80}%"></i></div><span class="pp">${h.pop ? h.pop + '%' : ''}</span>${new Date(h.time).toLocaleTimeString([], { hour: 'numeric' })}</div>`).join('')}</div></div>
      </div>
      <div class="days7" style="margin-top:1.3rem">${WX.daily.map((d, i) => `<div class="c d7 an" style="--i:${i + 2}" tabindex="0" data-f data-k="d7-${i}"><div class="dn">${i ? day(d.date) : 'Today'}</div><span class="ms f">${wx(d.code).icon}</span><div class="hl">${Math.round(d.hi)}° <span>${Math.round(d.lo)}°</span></div><div class="pp">${d.pop ? '<span class="ms" style="font-size:1rem">water_drop</span>' + d.pop + '%' : '&nbsp;'}</div><div class="muted" style="font-size:.85rem">${wx(d.code).text}</div></div>`).join('')}</div>`;
    },
    news() {
      const topics = [['TOP', 'Top'], ['LOCAL', 'Local'], ['NATION', 'U.S.'], ['WORLD', 'World'], ['TECHNOLOGY', 'Tech'], ['ENTERTAINMENT', 'Entertainment'], ['SPORTS', 'Sports'], ['SCIENCE', 'Science'], ['HEALTH', 'Health'], ['BUSINESS', 'Business']];
      const items = NEWS[newsTopic];
      return `<div class="chips">${topics.map(([k, l]) => `<button class="fch${k === newsTopic ? ' on' : ''}" tabindex="0" data-f data-k="topic-${k}" data-act="topic:${k}">${l}</button>`).join('')}</div>
        ${!items ? '<div class="empty">Loading…</div>' : !items.length ? '<div class="empty">No stories right now.</div>' :
          `<div class="newsg">${items.slice(0, 9).map((n, i) => `<div class="c story${i === 0 ? ' lead' : ''} an" style="--i:${i}" tabindex="0" data-f data-k="story-${i}" data-act="read:${newsTopic}:${i}">
          <span class="src">${esc(n.source)}</span><div class="t">${esc(n.title)}</div>${i === 0 && n.summary ? `<p>${esc(n.summary)}</p>` : ''}<small>${ago(n.ts)}</small></div>`).join('')}</div>`}`;
    },
    cameras() {
      const list = allCams();
      return `${list.length ? `<div data-sec="cameras.cams"><h1 class="ttl">Cameras ${HA && HA.demo && haOn('cameras') ? '<span class="demo">DEMO</span>' : ''}</h1><div class="campg">${list.map(c => camTile(c, true)).join('')}</div></div>` : ''}
        ${haOn('detections') ? `<div data-sec="cameras.dets"><div class="sect" style="margin-top:2rem"><span class="ms">frame_person</span>Detections
        <span class="fil">${['all', 'person', 'vehicle', 'animal', 'package'].map(k => `<button class="fch${detFilter === k ? ' on' : ''}" tabindex="0" data-f data-k="pdetf-${k}" data-act="detf:${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</span></div>
        <div class="dets">${detsInner()}</div></div>` : ''}`;
    },
    lights() {
      if (!HA) return '<div class="empty">Loading…</div>';
      return `<h1 class="ttl">Lights ${HA.demo ? '<span class="demo">DEMO</span>' : ''}</h1>
        <div style="display:flex;gap:.8rem;margin-bottom:1.2rem"><button class="btn" tabindex="0" data-f data-k="lights-alloff" data-act="lightsoff"><span class="ms">power_settings_new</span>All off</button></div>
        <div class="lights lightspg">${HA.lights.map(lightTile).join('')}</div>`;
    },
    climate() {
      if (!HA) return '<div class="empty">Loading…</div>';
      return `<h1 class="ttl">Climate ${HA.demo ? '<span class="demo">DEMO</span>' : ''}</h1>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:1.3rem">${HA.thermostats.map((t, i) => `<div class="c pgc an" style="--i:${i}"><div class="thl" style="font-size:1.25rem">${thermo(t)}</div>
        <div class="chips" style="margin:1rem 0 0">${(t.modes || []).map(m => `<button class="fch${m === t.mode ? ' on' : ''}" tabindex="0" data-f data-k="mode-${esc(t.entity)}-${m}" data-act="thmode:${esc(t.entity)}:${m}">${m.replace('_', ' / ')}</button>`).join('')}</div></div>`).join('')}</div>
        ${WX && WX.ok ? `<div class="c pgc an" style="--i:4;margin-top:1.3rem"><h4>Outside</h4><div class="wxc">${CARD.weather().replace(/<h4>.*?<\/h4>/, '')}</div></div>` : ''}`;
    },
    music() {
      if (!HA) return '<div class="empty">Loading…</div>';
      const m = HA.music;
      return `<h1 class="ttl">Music <em class="s">Assistant</em> ${HA.demo ? '<span class="demo">DEMO</span>' : ''}</h1>
        <div class="c pgc an" style="padding:2.4rem!important">${musicBody(m, true)}</div>
        ${m && m.players ? `<div class="sect">Players</div><div class="chips">${m.players.map(p => `<button class="fch${p.entity === m.entity ? ' on' : ''}" tabindex="0" data-f data-k="pl-${esc(p.entity)}"><span class="ms" style="font-size:1.1rem">speaker</span>${esc(p.name)} · ${esc(p.state)}</button>`).join('')}</div>` : ''}`;
    },
    store() {
      const have = new Set(S.apps.filter(a => a.store_id && !a.hidden).map(a => a.store_id));
      const items = STORE || [];
      const W = WSTORE || { items: [] };
      const wlabel = it => it.state === 'installing' ? `<span class="ms">downloading</span>Installing…`
        : it.installed ? `<span class="ms">play_circle</span>Installed · Open`
        : it.state === 'error' ? `<span class="ms">error</span>Try again`
        : `<span class="ms">download</span>${it.kind === 'web' ? 'Add as a web app' : 'Install'}`;
      return `<h1 class="ttl">App <em class="s">Store</em></h1>
        ${W.live ? '' : '<div class="banner"><span class="ms">info</span>Installing needs Live mode (Configuration > System).</div>'}
        <div class="sect">Windows apps</div>
        <div class="store">${W.items.map(it => `<div class="c sto${it.installed ? ' have' : ''}" tabindex="0" data-f data-k="ws-${esc(it.id)}" data-act="wsinstall:${esc(it.id)}">
          ${tileHTML({ name: it.name, brand: it.brand || 'custom', color: it.color, icon: it.icon, type: 'native' })}
          <div class="row"><b>${esc(it.name)}</b><small>${esc(it.category || '')}</small></div>
          <div class="add" title="${esc(it.message || it.note || '')}">${wlabel(it)}</div></div>`).join('')}</div>
        <div class="sect">Web and Android apps</div>
        <div class="banner"><span class="ms">info</span>These open their web versions full screen. Android-only apps open in the Android emulator on the media PC.</div>
        <div class="store">${items.map(it => `<div class="c sto${have.has(it.id) ? ' have' : ''}" tabindex="0" data-f data-k="sto-${esc(it.id)}" data-act="storeadd:${esc(it.id)}">
          ${tileHTML({ name: it.name, brand: 'custom', color: it.color, icon: it.icon, type: it.android_only ? 'android' : 'stream' })}
          <div class="row"><b>${esc(it.name)}</b><small>${esc(it.category || '')}</small></div>
          <div class="add"><span class="ms">${have.has(it.id) ? 'check_circle' : 'add_circle'}</span>${have.has(it.id) ? 'On your dashboard' : it.needs_url ? 'Add (set its server URL in Configuration)' : 'Add to dashboard'}</div></div>`).join('')}</div>`;
    },
  };
  let STORE = null, WSTORE = null;
  const loadWStore = () => api('/api/appstore').then(r => { WSTORE = r; if (page === 'store' && !anyOverlay()) render(false); });

  /* hooks for the page modules (weather, news, files) loaded after this file */
  const M = window.AMPM = {
    PAGE, CARD, acts: {}, keys: [], overlays: [], closers: [], after: {}, mirrorOv: [], mirrorStatus: [], statusHooks: [],
    get S() { return S; }, get WX() { return WX; }, get page() { return page; },
    render: (...a) => render(...a), setCur: (...a) => setCur(...a), cur: () => cur(), go: p => go(p),
    closeOverlays: () => closeOverlays(), anyOverlay: () => anyOverlay(), restoreFocus: k => restoreFocus(k),
    saveLayout: b => saveLayout(b), overlay: v => overlay(v), mirror: MIRROR, setHidden: (...a) => setHidden(...a), secName: id => secName(id),
    pagesAll: () => { const o = S.settings.pages_hidden; S.settings.pages_hidden = []; const r = pages(); S.settings.pages_hidden = o; return r; },
    reload: async () => { await loadState(); render(); },
    cardNames: { greeting: 'Greeting', weather: 'Weather', apps: 'Apps', discover: 'Discover', news: 'Top stories', thermostats: 'Thermostats', music: 'Music', detections: 'Detections', cameras: 'Cameras', lights: 'Quick lights' },
  };

  // ------------------------------------------------------------------ render
  function render(keepFocus = true) {
    const k = keepFocus && cur() ? cur().dataset.k : null;
    if (!pages().some(p => p.id === page) && page !== 'store') page = 'home';
    renderRail();
    $('#crumbTitle').textContent = TITLES[page] || '';
    $('#crumbSmall').textContent = page === 'home' ? greet() : S.settings.device_name;
    const p = $('#page');
    p.innerHTML = `<div class="pg">${PAGE[page]()}</div>`;
    const hs = new Set(S.settings.sections_hidden || []);
    $$('#page [data-sec]').forEach(e => { if (hs.has(e.dataset.sec)) e.outerHTML = ''; else if (!e.dataset.hold) e.dataset.hold = 'sec:' + e.dataset.sec; });
    if (M.after[page]) M.after[page]();
    drawProfile();
    restoreFocus(k);
    if (move) markLift();
  }
  function restoreFocus(k) {
    let el = k && $(`[data-k="${CSS.escape(k)}"]`);
    if (!el) el = $('#page [data-f]') || $('#rail [data-f]');
    if (el) setCur(el);
  }
  /* refresh just the HA-driven pieces without losing focus */
  function refreshSlots() {
    const k = cur() ? cur().dataset.k : null;
    if (page === 'home') {
      for (const id of ['greeting', 'thermostats', 'music', 'detections', 'lights']) {
        const el = $(`[data-slot="${id}"]`);
        if (el && cardAvailable(id)) el.innerHTML = CARD[id]();
      }
      const need = S.home_cards.filter(c => !c.hidden && cardAvailable(c.id)).map(c => c.id).join();
      const have = $$('[data-card]').map(e => e.dataset.card).join();
      if (need !== have) return render();
    } else if (['lights', 'climate', 'music'].includes(page) || (page === 'cameras' && haOn('detections'))) {
      if (page === 'cameras') { const d = $('.dets'); if (d) d.innerHTML = detsInner(); }
      else $('#page .pg').innerHTML = PAGE[page]();
    }
    if (k) { const el = $(`[data-k="${CSS.escape(k)}"]`); if (el && cur() !== el) setCur(el, true); }
  }

  function go(p) {
    if (p === 'store' && !STORE) api('/api/catalog').then(r => { STORE = r.items || []; if (page === 'store') render(false); });
    if (p === 'store') loadWStore();
    if (p === 'news' && !NEWS[newsTopic]) loadNews(newsTopic).then(() => page === 'news' && render());
    page = p;
    closeOverlays();
    render(false);
    if (!MIRROR) api('/api/status', { page, focus: cur() ? cur().dataset.k : '' });
  }

  // ------------------------------------------------------------------ spatial navigation
  function focusables() {
    const layer = $('.player,.iview') || $('#appMenu:not([hidden])') || $('#dscT:not([hidden])') || (!$('#holdMenu').hidden ? $('#holdMenu') : !$('#drawer').hidden ? $('#drawer') : !$('#modal').hidden ? $('#modal') : null);
    const root = layer || document;
    return $$('[data-f]', root).filter(el => {
      if (!layer && el.closest('.sheet,.modal,.drawer,.player,.iview,.amenu,.dsc-t')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }
  function nav(dir) {
    const els = focusables();
    const cur = CUR;
    if (!els.includes(cur)) { els[0] && setCur(els[0]); return; }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bs = Infinity;
    for (const el of els) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      let main, cross;
      if (dir === 'left') { if (b.right > a.left + 4) continue; main = a.left - b.right; cross = Math.abs(by - ay); }
      else if (dir === 'right') { if (b.left < a.right - 4) continue; main = b.left - a.right; cross = Math.abs(by - ay); }
      else if (dir === 'up') { if (b.bottom > a.top + 4) continue; main = a.top - b.bottom; cross = Math.abs(bx - ax); }
      else { if (b.top < a.bottom - 4) continue; main = b.top - a.bottom; cross = Math.abs(bx - ax); }
      const score = Math.max(0, main) + cross * 2.2;
      if (score < bs) { bs = score; best = el; }
    }
    if (best) {
      setCur(best);
    }
  }

  // ------------------------------------------------------------------ actions
  async function act(el) {
    const a = el && el.dataset.act;
    if (!a) return;
    const [cmd, x, y] = a.split(':');
    switch (cmd) {
      case 'page': return go(x);
      case 'launch': return launch(x);
      case 'settings': return openDrawer();
      case 'topic': newsTopic = x; NEWS[x] ? render() : (render(), await loadNews(x), page === 'news' && render()); return;
      case 'read': return openStory(x, +y);
      case 'detf': detFilter = x; return page === 'home' ? refreshSlots() : render();
      case 'light': {
        const L = HA.lights.find(l => l.entity === x);
        if (L) { L.on = !L.on; refreshSlots(); }
        await api('/api/ha/service', { domain: 'light', service: 'toggle', data: { entity_id: x } });
        return pollHA();
      }
      case 'lightsoff':
        for (const l of HA.lights) await api('/api/ha/service', { domain: 'light', service: 'turn_off', data: { entity_id: l.entity } });
        return pollHA();
      case 'th': {
        const t = HA.thermostats.find(t => t.entity === x);
        if (!t || t.target == null) return toast('This thermostat uses a range; change it in Home Assistant.');
        t.target = Math.round(t.target) + (+y); refreshSlots();
        await api('/api/ha/service', { domain: 'climate', service: 'set_temperature', data: { entity_id: x, temperature: t.target } });
        return pollHA();
      }
      case 'thmode':
        await api('/api/ha/service', { domain: 'climate', service: 'set_hvac_mode', data: { entity_id: x, hvac_mode: y } });
        return pollHA();
      case 'mus':
        await api('/api/ha/service', { domain: 'media_player', service: x, data: { entity_id: HA.music.entity } });
        return pollHA();
      case 'musvol': {
        const v = Math.max(0, Math.min(100, HA.music.volume + (+x)));
        await api('/api/ha/service', { domain: 'media_player', service: 'volume_set', data: { entity_id: HA.music.entity, volume_level: v / 100 } });
        return pollHA();
      }
      case 'cam': return openCam(x);
      case 'haapp': return haApp(x);
      case 'halink': return toast('Open Configuration on your PC or phone, go to Home Assistant, and enter your server address and token', 6000);
      case 'cardsel': return toast('Hold OK (or press Menu) to move, resize or hide this card');
      case 'rsz': return resizeStep(x, +y);
      case 'profiles': return M.openProfiles && M.openProfiles();
      case 'det': {
        const list = HA.detections.filter(d => detFilter === 'all' || d.kind === detFilter);
        const d = list[+x]; if (d && d.camera) openCam(d.camera, `${d.name} · ${d.kind} · ${ago(d.ts)}`);
        return;
      }
      case 'unhide': return setHidden(x, y, false);
      case 'wsinstall': {
        const it = (WSTORE && WSTORE.items || []).find(i => i.id === x);
        if (!it || it.state === 'installing') return;
        if (it.installed && it.app_id) return launch(it.app_id);
        const r = await api('/api/appstore/install', { id: x });
        if (!r.ok) return toast(r.error || 'Couldn\'t install it');
        toast(`Installing ${it.name}…`);
        return loadWStore();
      }
      case 'storeadd': {
        const r = await api('/api/store/add', { id: x });
        if (r.ok) toast(`${r.app.name} added to your apps`); else toast(r.error || 'Couldn\'t add it');
        return;
      }
      case 'theme': return saveLayout({ theme: x }).then(() => { S.settings.theme = x; AMP.applyTheme(document.body, S.settings); openDrawer(); });
      case 'dark': return saveLayout({ dark: !S.settings.dark }).then(() => { S.settings.dark = !S.settings.dark; AMP.applyTheme(document.body, S.settings); openDrawer(); });
      case 'hold': return holdAction(x);
      case 'close': return closeOverlays();
      default: if (M.acts[cmd]) return M.acts[cmd](x, y, el, a);
    }
  }

  async function launch(id) {
    const a = S.apps.find(x => x.id === id);
    if (!a) return;
    if (a.type === 'store') return go('store');
    const r = await api('/api/launch', { id });
    if (!r.ok) return toast(r.error || 'Couldn\'t start it');
    showLaunch(a, r.mode, r.message);
  }
  function showLaunch(a, mode, msg) {
    launched = a.id;
    $('#lTile').innerHTML = tileHTML(a);
    $('#lName').textContent = a.name;
    const what = a.type === 'wrapped' ? 'runs the wrapped program borderless and full screen, with dialog boxes closed automatically'
      : a.type === 'android' ? 'needs an Android runtime on the media PC' : a.type === 'native' ? 'opens the Windows app full screen' : `opens ${a.url || 'it'} in the kiosk browser, full screen`;
    $('#lMsg').innerHTML = mode === 'live' ? esc(msg || 'Running') : `Preview mode: in Live mode this ${esc(what)}.`;
    $('#launch').hidden = false;
    if (M.appView) M.appView.opened();
  }
  function hideLaunch() { $('#launch').hidden = true; launched = null; if (M.appView) M.appView.closed(); restoreFocus(); }
  /* the app covers the dashboard (not shrunk into picture-in-picture, and its in-app menu isn't open) */
  const appFront = () => !$('#launch').hidden && !(M.appView && M.appView.active());

  // ------------------------------------------------------------------ select + hold
  function hold(el) {
    const h = el && el.closest('[data-hold]');
    if (!h || move) return;
    const [kind, id] = h.dataset.hold.split(':');
    const name = kind === 'sec' ? secName(id) : kind === 'app' ? (S.apps.find(a => a.id === id) || {}).name : { greeting: 'Greeting card', weather: 'Weather card', apps: 'Apps card', discover: 'Discover card', news: 'News card', thermostats: 'Thermostats card', music: 'Music card', detections: 'Detections card', cameras: 'Cameras card', lights: 'Lights card' }[id];
    holdTarget = { kind, id, name, k: el.dataset.k };
    $('#holdTitle').textContent = name || id;
    $('#holdHideLbl').textContent = 'Hide';
    $('#holdMenu [data-hold="move"]').hidden = kind === 'sec';
    $('#holdMenu [data-hold="resize"]').hidden = kind !== 'card' || page !== 'home';
    const yt = kind === 'app' && isYouTubeApp(S.apps.find(a => a.id === id));
    $('#holdMenu [data-hold="ytdefault"]').hidden = !yt;
    $('#holdYtLbl').textContent = S.settings.youtube_app === id ? 'Stop being the default YouTube app' : 'Make default YouTube app';
    $$('#holdMenu [data-hold]').forEach(b => b.dataset.act = 'hold:' + b.dataset.hold);
    $('#holdMenu').hidden = false;
    editing('menu', name || id, yt ? (S.settings.youtube_app === id ? 'ytapp-on' : 'ytapp') : kind);
    overlay('hold');
    setCur($('#holdMenu [data-f]'));
  }
  /* tell the Remote that the Move / Hide menu or move mode is up, so it can show matching buttons */
  let editNow = '';
  /* YouTube clones that can be the default YouTube app (trailers and casts go to it) */
  function isYouTubeApp(a) { return !!a && /youtube|smarttube|supertube|newpipe|revanced|nyx|tubular|libretube|grayjay|vanced/i.test(`${a.name} ${(a.wrap || {}).android_package || ''} ${a.id}`); }
  M.isYouTubeApp = isYouTubeApp;
  function editing(mode, name, kind) {
    const v = mode ? `${mode}:${kind || 'item'}:${name || ''}` : '';
    if (MIRROR || v === editNow) return;
    editNow = v;
    api('/api/status', { editing: v }).catch(() => {});
  }
  function holdAction(x) {
    $('#holdMenu').hidden = true;
    const t = holdTarget;
    editing(''); overlay('');
    if (!t) return;
    if (x === 'cancel') return restoreFocus(t.k);
    if (x === 'hide') { setHidden(t.kind, t.id, true); toast(`${t.name} hidden. Restore it from Customize > Layout.`); return; }
    if (x === 'resize') return startResize(t);
    if (x === 'ytdefault') {
      api('/api/youtube-default', { id: t.id }).then(r => {
        if (!r.ok) return toast(r.error || 'Not changed');
        S.settings.youtube_app = r.youtube_app;
        const a = S.apps.find(a => a.id === t.id) || {};
        toast(r.youtube_app ? `${a.name} is now the default YouTube app.${/smarttube/i.test(a.name + (a.package || '')) ? ' To cast from the YouTube app on a phone, open SmartTube settings and pick Link with TV code.' : ' YouTube links and trailers you cast open in it.'}` : `${a.name} is no longer the default YouTube app`, 8000);
      });
      return restoreFocus(t.k);
    }
    if (x === 'move') {
      if (t.kind === 'app' && page === 'home' && $(`[data-card="apps"]`) == null) return;
      move = { kind: t.kind, id: t.id };
      $('#moveBar').hidden = false;
      restoreFocus(t.k);
      markLift();
      editing('move', t.name, t.kind);
    }
  }
  function markLift() {
    $$('.lift').forEach(e => e.classList.remove('lift'));
    if (!move) return;
    const sel = move.kind === 'app' ? `.tilew[data-hold="app:${CSS.escape(move.id)}"]` : `.card-wrap[data-hold="card:${CSS.escape(move.id)}"]`;
    const el = $(sel);
    if (el) { el.classList.add('lift'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  function moveStep(dir) {
    if (move.kind === 'app') {
      const vis = S.apps.filter(a => !a.hidden);
      const i = vis.findIndex(a => a.id === move.id);
      const cols = page === 'home' ? 5 : 5;
      const d = { left: -1, right: 1, up: -cols, down: cols }[dir];
      const j = Math.max(0, Math.min(vis.length - 1, i + d));
      if (i === j) return;
      const [m] = vis.splice(i, 1); vis.splice(j, 0, m);
      const hid = S.apps.filter(a => a.hidden);
      S.apps = [...vis, ...hid];
    } else {
      const list = S.home_cards;
      const shown = list.filter(c => !c.hidden && cardAvailable(c.id)).map(c => c.id);
      const si = shown.indexOf(move.id);
      const sj = Math.max(0, Math.min(shown.length - 1, si + ({ left: -1, up: -1, right: 1, down: 1 }[dir])));
      if (si === sj) return;
      const from = list.findIndex(c => c.id === move.id), to = list.findIndex(c => c.id === shown[sj]);
      const [m] = list.splice(from, 1); list.splice(to, 0, m);
    }
    render(false);
    const sel = move.kind === 'app' ? `.tilew[data-hold="app:${CSS.escape(move.id)}"]` : `.card-wrap[data-hold="card:${CSS.escape(move.id)}"]`;
    const el = $(sel);
    if (el) setCur(el.matches('[data-f]') ? el : (el.querySelector('[data-f]') || el), true);
    markLift();
  }
  function endMove() {
    move = null;
    editing('');
    $('#moveBar').hidden = true;
    markLift();
    saveLayout({ apps_order: S.apps.map(a => a.id), home_cards: S.home_cards });
    toast('Saved');
  }
  function setHidden(kind, id, hidden) {
    if (kind === 'sec') {
      const set = new Set(S.settings.sections_hidden || []);
      hidden ? set.add(id) : set.delete(id);
      S.settings.sections_hidden = [...set];
      saveLayout({ sections_hidden: S.settings.sections_hidden });
    } else if (kind === 'page') {
      const set = new Set(S.settings.pages_hidden || []);
      hidden ? set.add(id) : set.delete(id);
      S.settings.pages_hidden = [...set];
      saveLayout({ pages_hidden: S.settings.pages_hidden });
    } else if (kind === 'app') {
      const a = S.apps.find(a => a.id === id); if (a) a.hidden = hidden;
      saveLayout({ apps_hidden: { [id]: hidden } });
    } else {
      const c = S.home_cards.find(c => c.id === id); if (c) c.hidden = hidden;
      saveLayout({ home_cards: S.home_cards });
    }
    render(false);
    if (!$('#drawer').hidden) openDrawer();
  }
  const HA_APPS = [
    { id: 'music', name: 'Music Assistant', icon: 'music_note', color: '#7b5cff', desc: 'Now playing and speaker control from Music Assistant' },
    { id: 'protect', name: 'UniFi Protect', icon: 'videocam', color: '#1f6feb', desc: 'Camera feeds and person / vehicle detections' },
    { id: 'climate', name: 'Climate', icon: 'thermostat', color: '#ff8a3d', desc: 'Thermostats and temperatures around the house' },
    { id: 'lights', name: 'Lights', icon: 'lightbulb', color: '#e0b400', desc: 'Quick light switches and scenes' },
  ];
  function haAppsCard() {
    const linked = S.ha.enabled, on = new Set(S.settings.ha_apps || []);
    return `<div class="c hacard" data-sec="apps.ha"><h4><span class="ms">home_iot_device</span>Home Assistant<small>${linked ? (S.ha.demo ? 'Linked (demo data)' : 'Linked') : 'Not linked'}</small></h4>
      ${linked ? '' : `<div class="banner warn"><span class="ms">info</span><div><b>These apps need a Home Assistant server on your network.</b> Music Assistant and UniFi Protect run inside Home Assistant, so they unlock once a server is linked.</div>
        <button class="btn" tabindex="0" data-f data-k="ha-link" data-act="halink"><span class="ms">link</span>Link Home Assistant</button></div>`}
      <div class="haapps">${HA_APPS.map(a => `<div class="haapp${linked ? '' : ' locked'}" tabindex="0" data-f data-k="haa-${a.id}" data-act="haapp:${a.id}">
        <div class="hai" style="--c:${a.color}"><span class="ms f">${a.icon}</span></div>
        <div class="hat"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>
        <span class="hab">${!linked ? '<span class="ms">lock</span>Needs Home Assistant' : on.has(a.id) ? '<span class="ms">check_circle</span>Added · OK to remove' : '<span class="ms">add_circle</span>Add to dashboard'}</span></div>`).join('')}</div></div>`;
  }
  async function haApp(id) {
    if (!S.ha.enabled) return toast('Link Home Assistant first: open Configuration on your PC or phone, then Home Assistant', 6000);
    const on = !(S.settings.ha_apps || []).includes(id);
    const r = await api('/api/ha/apps', { id, on });
    if (!r.ok) return toast(r.error || 'Not changed');
    S.settings.ha_apps = r.ha_apps;
    const a = HA_APPS.find(x => x.id === id);
    toast(on ? `${a.name} added to your dashboard` : `${a.name} removed`);
    if (on) loadHA();
    render(false); restoreFocus('haa-' + id);
  }
  const SEC_NAMES = { 'apps.yt': 'Apps · YouTube apps', 'apps.ha': 'Apps · Home Assistant', 'weather.hero': 'Weather · Now', 'weather.hours': 'Weather · Next hours', 'weather.days': 'Weather · 7-day forecast',
    'news.breaking': 'News · Breaking', 'news.videos': 'News · Video reports', 'news.stories': 'News · Stories', 'news.local': 'News · Local',
    'cameras.cams': 'Cameras · Cameras', 'cameras.dets': 'Cameras · Detections', 'files.smb': 'Files · Network folders', 'files.dlna': 'Files · Media servers' };
  const secName = id => SEC_NAMES[id] || id;
  const saveLayout = body => api('/api/layout', body);

  // ------------------------------------------------------------------ overlays
  /* tell the Remote preview which menu is open on the TV, so it shows the same one */
  let ovlNow = '';
  function overlay(v) { if (MIRROR || v === ovlNow) return; ovlNow = v; api('/api/status', { overlay: v }).catch(() => {}); }
  function closeOverlays() {
    overlay('');
    const big = $('#camBig'); if (big) big.src = '';  // stops a live MJPEG feed
    M.closers.forEach(f => f());
    if (!$('#holdMenu').hidden) editing('');
    $('#modal').hidden = true; $('#drawer').hidden = true; $('#holdMenu').hidden = true;
    clearInterval(camTimer);
  }
  function anyOverlay() { return !$('#modal').hidden || !$('#drawer').hidden || !$('#holdMenu').hidden || M.overlays.some(f => f()); }
  function openStory(topic, i) {
    const n = (NEWS[topic] || [])[i];
    if (!n) return;
    $('#mCard').innerHTML = `<div class="src">${esc(n.source)} · ${ago(n.ts)}</div><h2>${esc(n.title)}</h2>
      ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}<div class="note">Headlines and summaries come from Google News. The dashboard never leaves itself to open a website.</div>
      <div style="margin-top:1.4rem;display:flex;gap:.8rem"><button class="btn" tabindex="0" data-f data-k="m-prev" data-act="read:${topic}:${Math.max(0, i - 1)}"><span class="ms">chevron_left</span>Previous</button>
      <button class="btn" tabindex="0" data-f data-k="m-next" data-act="read:${topic}:${i + 1}">Next<span class="ms">chevron_right</span></button>
      <button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button></div>`;
    $('#modal').hidden = false;
    setCur($('#mCard [data-k="m-next"]'));
  }
  let camTimer;
  function openCam(ent, label) {
    const c = allCams().find(c => c.entity === ent) || { name: ent };
    const direct = ent.startsWith('amp:');
    const live = direct ? `/api/cams/${encodeURIComponent(ent.slice(4))}/mjpeg?t=${Date.now()}` : camSrc(ent, 2);
    $('#mCard').innerHTML = `<div class="src">${esc(label || c.name)}${!direct && HA && HA.demo ? ' · DEMO' : ''}</div><img class="cambig" id="camBig" src="${live}" alt="" style="margin-top:1rem;background:#111;min-height:20rem">
      <div style="margin-top:1rem;display:flex;gap:.8rem"><button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button><span class="muted" style="align-self:center">${direct ? 'Live feed through VLC' : 'Snapshot refreshes every 2 seconds'}</span></div>`;
    $('#modal').hidden = false;
    setCur($('#mCard [data-f]'));
    clearInterval(camTimer);
    if (!direct) camTimer = setInterval(() => { const im = $('#camBig'); if (im) im.src = camSrc(ent, 2); else clearInterval(camTimer); }, 2000);
  }
  function openDrawer() {
    if (M.openCustom) return M.openCustom();
    const hidC = S.home_cards.filter(c => c.hidden);
    const hidA = S.apps.filter(a => a.hidden);
    const NAMES = { greeting: 'Greeting', weather: 'Weather', apps: 'Apps', discover: 'Discover', news: 'News', thermostats: 'Thermostats', music: 'Music', detections: 'Detections', cameras: 'Cameras', lights: 'Lights' };
    const ip = SYS && SYS.ips && SYS.ips[0] ? `${SYS.ips[0]}:${SYS.port}` : location.host;
    $('#dCard').innerHTML = `<h3>Dashboard settings</h3>
      <div class="d-row">Color<span class="sp"></span>${[['mint', '#2bb59a'], ['coral', '#ff8a7a'], ['blue', '#4f8cff'], ['violet', '#9a7bff']].map(([t, c]) => `<button class="sw" style="background:${c};${S.settings.theme === t ? 'box-shadow:0 0 0 3px #fff' : ''}" tabindex="0" data-f data-k="th-${t}" data-act="theme:${t}"></button>`).join('')}</div>
      <div class="d-row">Dark mode<span class="sp"></span><button class="tg${S.settings.dark ? ' on' : ''}" tabindex="0" data-f data-k="dark" data-act="dark"><i></i></button></div>
      <div class="d-row" style="display:block"><div style="margin-bottom:.6rem">Hidden cards</div>${hidC.length ? hidC.map(c => `<button class="fch" style="margin:0 .4rem .4rem 0" tabindex="0" data-f data-k="uc-${c.id}" data-act="unhide:card:${c.id}"><span class="ms" style="font-size:1rem">visibility</span>${NAMES[c.id]}</button>`).join('') : '<span class="muted">None</span>'}</div>
      <div class="d-row" style="display:block"><div style="margin-bottom:.6rem">Hidden apps</div>${hidA.length ? hidA.map(a => `<button class="fch" style="margin:0 .4rem .4rem 0" tabindex="0" data-f data-k="ua-${esc(a.id)}" data-act="unhide:app:${esc(a.id)}"><span class="ms" style="font-size:1rem">visibility</span>${esc(a.name)}</button>`).join('') : '<span class="muted">None</span>'}</div>
      <div class="qr" style="margin-top:1rem"><span class="ms">smartphone</span> On a phone or PC on the same Wi-Fi, open<br><b>http://${esc(ip)}</b><br>to use the Remote or Configuration Dashboard.</div>
      <div style="margin-top:1rem"><button class="btn ghost" tabindex="0" data-f data-k="d-close" data-act="close">Close</button></div>`;
    $('#drawer').hidden = false;
    const k = cur() && cur().dataset.k;
    const el = (k && $(`#drawer [data-k="${CSS.escape(k)}"]`)) || $('#drawer [data-f]');
    setCur(el);
  }

  // ------------------------------------------------------------------ Remote touchpad (cursor mode)
  const PAD = { x: innerWidth / 2, y: innerHeight / 2, t: null };
  function pad(kind, v) {
    let c = $('#vcur');
    if (!c) { c = document.createElement('div'); c.id = 'vcur'; c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17.2l4.6-4.4 2.9 6.6 3-1.3-2.9-6.5h6.3z"/></svg>'; document.body.appendChild(c); }
    const speed = Math.max(1, innerWidth / 900);
    if (kind === 'pointer') {
      PAD.x = Math.max(0, Math.min(innerWidth - 2, PAD.x + v.dx * speed));
      PAD.y = Math.max(0, Math.min(innerHeight - 2, PAD.y + v.dy * speed));
      const el = document.elementFromPoint(PAD.x, PAD.y), f = el && el.closest('[data-f]');
      if (f && f !== cur() && !move) setCur(f, true);   // the highlight follows the cursor
    }
    c.style.transform = `translate(${PAD.x}px,${PAD.y}px)`;
    c.classList.add('on');
    clearTimeout(PAD.t); PAD.t = setTimeout(() => c.classList.remove('on'), 5000);
    const el = document.elementFromPoint(PAD.x, PAD.y);
    if (!el) return;
    if (kind === 'click') {
      c.classList.remove('tap'); void c.offsetWidth; c.classList.add('tap');
      const f = el.closest('[data-f]');
      if (f) f.click();
      else if (el.closest('.sheet,.modal,.drawer') === el) back();   // a click on the dimmed backdrop closes the menu
      else el.click();
    }
    if (kind === 'scroll') {
      let s = el;
      while (s && s !== document.body && !(s.scrollHeight > s.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
      (s && s !== document.body ? s : document.scrollingElement).scrollBy({ top: v.dy * 3 });
    }
  }

  // ------------------------------------------------------------------ input
  function back() {
    if (appFront()) { api('/api/close', {}); hideLaunch(); return; }
    if (move) return endMove();
    if (anyOverlay()) { const wasHold = !$('#holdMenu').hidden; closeOverlays(); if (wasHold) editing(''); restoreFocus(holdTarget && holdTarget.k); return; }
    if (page !== 'home') return go('home');
    const first = $('#page [data-f]'); if (first) setCur(first);
  }
  function home() {
    if (!$('#launch').hidden) { api('/api/close', {}); hideLaunch(); }
    if (move) endMove();
    closeOverlays();
    if (page !== 'home') go('home');
  }
  function handle(action, value) {
    document.body.classList.add('nocur');
    for (const h of M.keys) if (h(action, value)) return;  // player / viewer / page extensions
    if (appFront() && !['back', 'home'].includes(action)) return; // app is in front
    if (resize) {
      if (['up', 'down', 'left', 'right'].includes(action)) return resizeStep({ up: 'bottom', down: 'bottom', left: 'right', right: 'right' }[action], action === 'right' || action === 'down' ? 1 : -1);
      if (['ok', 'back', 'home', 'ok_hold', 'menu'].includes(action)) { const c = cur(); if (action === 'ok' && c && c.dataset.act && c.dataset.act.startsWith('rsz:')) return act(c); return endResize(); }
    }
    if (move) {
      if (['up', 'down', 'left', 'right'].includes(action)) return moveStep(action);
      if (['ok', 'back', 'home', 'ok_hold'].includes(action)) return endMove();
    }
    switch (action) {
      case 'up': case 'down': case 'left': case 'right': return nav(action);
      case 'ok': return act(cur());
      case 'ok_hold': return hold(cur());
      case 'back': return back();
      case 'home': return home();
      case 'menu': {   // Menu = the selection's context menu (Move / Hide); with nothing that has one, the Customize menu
        if (anyOverlay()) { if (!$('#holdMenu').hidden) { closeOverlays(); restoreFocus(holdTarget && holdTarget.k); return; } return closeOverlays(); }
        const c = cur();
        if (c && c.closest('#page') && c.closest('[data-hold]')) return hold(c);
        return openDrawer();
      }
      case 'page': return go(value);
      case 'pointer': case 'click': case 'scroll': return pad(action, value || {});
      case 'select': {
        const el = $(`[data-k="${CSS.escape(String(value || ''))}"]`);
        if (el) { if (anyOverlay() && !el.closest('.sheet,.modal,.drawer,.player,.iview,.amenu')) closeOverlays(); setCur(el); }
        return;
      }
      case 'text': {
        const el = cur();
        if (el && el.tagName === 'INPUT') el.value += value;
        else toast('Typed: ' + value);
      }
    }
  }

  let enterT = null, enterHeld = false;
  document.addEventListener('keydown', e => {
    if (MIRROR) return;
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Escape: 'back', Backspace: 'back', BrowserBack: 'back', Home: 'home', ContextMenu: 'menu' };
    if (e.target.tagName === 'INPUT' && !map[e.key]?.match(/up|down|back/)) return;
    if (map[e.key]) { e.preventDefault(); return handle(map[e.key]); }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      enterHeld = false;
      enterT = setTimeout(() => { enterHeld = true; handle('ok_hold'); }, HOLD_MS);
    }
  });
  document.addEventListener('keyup', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      clearTimeout(enterT);
      if (!enterHeld) handle('ok');
    }
  });
  // mouse / touch: tap = OK, press and hold = select+hold menu
  let pT = null, pHeld = false;
  document.addEventListener('pointerdown', e => {
    if (MIRROR) return;
    document.body.classList.remove('nocur');
    const el = e.target.closest('[data-f]');
    pHeld = false;
    if (!el) return;
    pT = setTimeout(() => { pHeld = true; setCur(el, true); if (move) endMove(); else hold(el); }, HOLD_MS);
  });
  document.addEventListener('pointerup', () => clearTimeout(pT));
  document.addEventListener('pointermove', () => document.body.classList.remove('nocur'));
  /* preview: a long press on an item selects it on the TV and opens Move / Hide there */
  let mHoldT = null, mHeld = false, mirOv = '';
  if (MIRROR) {
    const holdOn = el => { mHeld = true; setCur(el, true); api('/api/command', { action: 'select', value: el.dataset.k, from: 'preview' }).then(() => api('/api/command', { action: 'ok_hold', from: 'preview' })); };
    document.addEventListener('pointerdown', e => {
      const el = e.target.closest('[data-f]'); mHeld = false; clearTimeout(mHoldT);
      if (el && el.dataset.k) mHoldT = setTimeout(() => holdOn(el), 550);
    }, true);
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => document.addEventListener(t, () => clearTimeout(mHoldT), true));
    document.addEventListener('contextmenu', e => { e.preventDefault(); const el = e.target.closest('[data-f]'); if (el && el.dataset.k && !mHeld) { clearTimeout(mHoldT); holdOn(el); } }, true);
  }
  /* in the preview every click is captured here first, so nothing on the page acts by itself */
  if (MIRROR) document.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    {
      if (mHeld) { mHeld = false; return; }
      const el = e.target.closest('[data-f]');
      if (!el || !el.dataset.k) return;
      const action = cur() === el ? { action: 'ok' } : { action: 'select', value: el.dataset.k };
      setCur(el, true);
      api('/api/command', { ...action, from: 'preview' });
    }
  }, true);
  document.addEventListener('click', e => {
    if (MIRROR) return;
    if (pHeld) { pHeld = false; return; }
    const el = e.target.closest('[data-f]');
    if (!el) return;
    if (move) { endMove(); return; }
    if (resize && !el.closest('.rh')) { endResize(); return; }
    setCur(el, true);
    act(el);
  });
  document.addEventListener('contextmenu', e => e.preventDefault());
  $('#launch').addEventListener('click', () => (M.appView && M.appView.active() ? M.appView.click() : back()));

  // ------------------------------------------------------------------ live events
  AMP.events(MIRROR ? 'mirror' : 'media', MIRROR ? 'Remote preview' : 'Media Dashboard', async m => {
    if ((m.type === 'status' || m.type === 'hello') && m.status) M.statusHooks.forEach(f => f(m.status));
    if (MIRROR) {
      if (!S) return;
      const st = m.status || (m.type === 'hello' && m.status);
      if (st && (m.type === 'status' || m.type === 'hello')) {
        if (st.page && st.page !== page && (PAGE[st.page])) { page = st.page; closeOverlays(); render(false); }
        const ov = st.overlay || '';
        if (ov !== mirOv) {
          mirOv = ov;
          if (!ov) closeOverlays();
          else if (ov.startsWith('custom:') && M.openCustom) { M.setCustomTab(ov.slice(7)); M.openCustom(); }
          else if (ov === 'profiles' && M.openProfiles) await M.openProfiles();
          else if (M.mirrorOv.some(f => f(ov))) { /* handled by a module */ }
          else if (ov === 'hold' && st.editing) { const [, , ...nm] = st.editing.split(':'); $('#holdTitle').textContent = nm.join(':'); $('#holdMenu').hidden = false; }
        }
        M.mirrorStatus.forEach(f => f(st));
        if (st.focus) { const el = $(`[data-k="${CSS.escape(st.focus)}"]`); if (el && el !== cur()) setCur(el); }
        return;
      }
      if (m.type === 'command' || m.type === 'launch' || m.type === 'closed') return;
    }
    if (m.type === 'command') return handle(m.action, m.value);
    if (m.type === 'profile') { toast(`Hi, ${m.profile.name}`); return; }
    if (m.type === 'launch') { const a = S.apps.find(x => x.id === m.app); if (a) showLaunch(a, m.mode, m.message); return; }
    if (m.type === 'closed') { if (!$('#launch').hidden) hideLaunch(); return; }
    if (m.type === 'devices') {
      remotes = m.devices.filter(d => d.role !== 'media').length;
      $('#remPill span:last-child').textContent = remotes ? `${remotes} connected` : 'No remotes';
      return;
    }
    if (m.type === 'ytapps') { if (M.onYtApps) M.onYtApps(); return; }
    if (m.type === 'appstore') {
      toast(m.message);
      if (page === 'store') loadWStore();
      return;
    }
    if (m.type === 'state' || (m.type === 'hello' && S && m.version !== S.version)) {
      const oldLoc = S && JSON.stringify(S.settings.location) + S.settings.units;
      await loadState();
      if (oldLoc !== JSON.stringify(S.settings.location) + S.settings.units) await loadWeather();
      await loadHA();
      if (move) return;
      if (!anyOverlay()) render();
    }
  });

  function drawProfile() {
    const el = $('#profPill');
    if (!el || !S || !S.profile) return;
    const key = S.profile.id + S.profile.pfp + S.profile.name;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = `${AMP.pfpHTML(S.profile.pfp)}<span>${esc(S.profile.name)}</span>`;
  }

  // ------------------------------------------------------------------ timers
  async function pollHA() { if (!S.ha.enabled) return; await loadHA(); if (!anyOverlay() && !move) refreshSlots(); }
  function tick() {
    $('#clock').textContent = clock(S.settings.clock_24h);
    if (WX && WX.ok) {
      const w = wx(WX.current.weather_code, WX.current.is_day);
      $('#wxPill').innerHTML = `<span class="ms f">${w.icon}</span><span>${Math.round(WX.current.temperature_2m)}°</span>`;
      $('#wxPill').hidden = false;
    } else $('#wxPill').hidden = !S.settings.weather.show_on_media;
  }
  setInterval(() => { if (S) tick(); }, 5000);
  setInterval(pollHA, 5000);
  setInterval(async () => { await loadWeather(); tick(); if (page === 'home' && !anyOverlay() && !move) refreshSlots(); }, 10 * 60 * 1000);
  setInterval(async () => { await loadNews('TOP'); if (newsTopic !== 'TOP') await loadNews(newsTopic); }, 15 * 60 * 1000);
  setInterval(() => { // refresh camera stills in place
    if (anyOverlay()) return;
    $$('img[data-cam]').forEach(im => { const n = new Image(); const src = camSrc(im.dataset.cam); n.onload = () => { im.src = src; }; n.src = src; });
  }, 10000);
  window.addEventListener('resize', moveInd);

  // ------------------------------------------------------------------ boot
  (async () => {
    await loadState();
    if (!MIRROR && S.status && (S.status.editing || S.status.overlay)) api('/api/status', { editing: '', overlay: '' });
    if (MIRROR && S.status && PAGE[S.status.page]) page = S.status.page;   // the preview opens on the page the TV shows
    render(false);
    if (MIRROR && S.status && S.status.focus) { const el = $(`[data-k="${CSS.escape(S.status.focus)}"]`); if (el) setCur(el, true); }
    tick();
    api('/api/system').then(r => { SYS = r; });
    await Promise.all([loadWeather(), loadNews('TOP'), loadHA()]);
    tick();
    const fk = cur() && cur().dataset.k;
    render();
    if (MIRROR && fk) { const el = $(`[data-k="${CSS.escape(fk)}"]`); if (el) setCur(el, true); }
    if (MIRROR) { const st = (await api('/api/state').catch(() => ({}))).status || {}; const ov = st.overlay || '';
      if (ov.startsWith('custom:') && M.openCustom) { mirOv = ov; M.setCustomTab(ov.slice(7)); M.openCustom(); }
      else if (ov === 'profiles' && M.openProfiles) { mirOv = ov; M.openProfiles(); }
      else if (M.mirrorOv.some(f => f(ov))) mirOv = ov;
      M.mirrorStatus.forEach(f => f(st));
      if (st.focus) { const el = $(`[data-k="${CSS.escape(st.focus)}"]`); if (el) setCur(el, true); } }
  })();
})();

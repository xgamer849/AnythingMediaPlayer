/* Configuration Dashboard. */
(() => {
  const { $, $$, esc, toast, wx, ago, greet, day, tileHTML } = AMP;
  /* Configuration edits are per profile: every read and write names the profile being edited. */
  let PROF = sessionStorage.getItem('ampCfgProfile') || '';
  const PER_PROFILE = ['/api/settings', '/api/layout', '/api/apps', '/api/apps/order', '/api/apps/delete'];
  function api(path, body, method) {
    if (PROF && (path === '/api/state' || path.startsWith('/api/weather'))) path += (path.includes('?') ? '&' : '?') + 'profile=' + encodeURIComponent(PROF);
    if (PROF && body && typeof body === 'object' && PER_PROFILE.includes(path)) body = { profile: PROF, ...body };
    return AMP.api(path, body, method);
  }
  let PROFS = null, profEdit = null;
  let S = null, SYS = null, WX = null, NEWS = null, CAT = null, ENTS = null;
  let page = (location.hash || '#overview').slice(1);
  let wrapDraft = null;   // upload in progress on the App Wrapper page
  let editApp = null;
  let storeQ = '', storeCat = 'All';

  const PAGES = [
    ['overview', 'space_dashboard', 'Overview'], ['apps', 'apps', 'Apps'], ['wrapper', 'deployed_code', 'App Wrapper'],
    ['store', 'shop', 'Google Play'], ['shortcuts', 'settings_remote', 'Remote Shortcuts'], ['ha', 'home_iot_device', 'Home Assistant'], ['cams', 'videocam', 'Cameras'], ['network', 'lan', 'Network & Files'],
    ['feeds', 'partly_cloudy_day', 'Weather & News'], ['layout', 'dashboard_customize', 'Media Dashboard'], ['profiles', 'group', 'Profiles'], ['av', 'settings_input_hdmi', 'Video & Audio'], ['system', 'settings', 'System'],
  ];
  const ICONS = ['movie', 'video_library', 'live_tv', 'tv', 'smart_display', 'music_note', 'radio', 'sports_esports', 'videogame_asset', 'sports_soccer', 'travel_explore', 'public', 'newspaper', 'partly_cloudy_day', 'home', 'lightbulb', 'videocam', 'thermostat', 'bolt', 'star', 'favorite', 'auto_awesome', 'apps', 'power_settings_new', 'volume_up', 'pause', 'nightlight', 'child_care', 'school', 'fitness_center'];
  const KEYS = [['home', 'Home'], ['back', 'Back'], ['playpause', 'Play / pause'], ['mute', 'Mute'], ['vol_up', 'Volume up'], ['vol_down', 'Volume down'], ['menu', 'Menu']];
  const DASH_PAGES = [['home', 'Home'], ['apps', 'Apps'], ['weather', 'Weather'], ['news', 'News'], ['store', 'Google Play'], ['cameras', 'Cameras'], ['files', 'Files'], ['lights', 'Lights'], ['climate', 'Climate'], ['music', 'Music']];

  // ------------------------------------------------------------------ login
  let pin = '';
  function showLogin(hint) {
    $('#shell').hidden = true; $('#login').hidden = false;
    $('#lhint').textContent = hint || '';
    $('#kp').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'del', 0, 'go'].map(k => `<button data-k="${k}">${k === 'del' ? '<span class="ms">backspace</span>' : k === 'go' ? '<span class="ms">arrow_forward</span>' : k}</button>`).join('');
    drawPins();
  }
  function drawPins() { $('#pins').innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<i class="${i < pin.length ? 'on' : ''}"></i>`).join(''); }
  async function tryLogin() {
    const r = await api('/api/login', { pin });
    if (r.ok) { AMP.setToken(r.token); pin = ''; return boot(); }
    pin = ''; drawPins(); $('#pins').classList.add('bad'); setTimeout(() => $('#pins').classList.remove('bad'), 400);
    $('#lhint').textContent = 'Wrong PIN';
  }
  $('#kp').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'go') return tryLogin();
    else if (pin.length < 8) pin += k;
    drawPins();
    if (pin.length >= 4 && S && !S.settings.pin_is_default && false) tryLogin();
  });
  document.addEventListener('keydown', e => {
    if ($('#login').hidden) return;
    if (/^\d$/.test(e.key) && pin.length < 8) { pin += e.key; drawPins(); }
    if (e.key === 'Backspace') { pin = pin.slice(0, -1); drawPins(); }
    if (e.key === 'Enter') tryLogin();
  });
  window.addEventListener('amp-auth', () => showLogin('Please sign in again.'));

  // ------------------------------------------------------------------ shell
  function renderRail() {
    $('#rail').innerHTML = `<div class="ind" id="ind"></div><div class="logo"><span class="ms f">play_circle</span></div>` +
      PAGES.map(([id, ic, l]) => `<a class="it${id === page ? ' on' : ''}" href="#${id}"><span class="ms${id === page ? ' f' : ''}">${ic}</span><span class="tip">${l}</span></a>`).join('') +
      `<div class="sp"></div><a class="it" href="/" title="Welcome screen"><span class="ms">logout</span><span class="tip">Welcome screen</span></a>`;
    requestAnimationFrame(() => {
      const on = $('#rail .it.on'), ind = $('#ind');
      if (on) { ind.style.top = on.offsetTop + 'px'; ind.style.left = on.offsetLeft + 'px'; }
    });
  }
  function render() {
    renderRail();
    const p = PAGES.find(p => p[0] === page) || PAGES[0];
    page = p[0];
    $('#crumbTitle').textContent = p[2];
    $('#page').innerHTML = R[page]();
    after[page] && after[page]();
  }
  window.addEventListener('hashchange', () => { page = location.hash.slice(1) || 'overview'; editApp = null; render(); window.scrollTo(0, 0); });
  $('#modeBtn').addEventListener('click', () => { document.body.classList.toggle('dark'); localStorage.setItem('ampCfgDark', document.body.classList.contains('dark') ? '1' : '0'); });

  const tg = (on, attrs = '') => `<button class="tg${on ? ' on' : ''}" ${attrs}><i></i></button>`;
  const chk = (title, desc, on, attrs) => `<div class="chk"><div class="mt"><b>${title}</b><small>${desc}</small></div>${tg(on, attrs)}</div>`;
  async function saveSettings(body, msg = 'Saved') { const r = await api('/api/settings', body); r.ok ? toast(msg) : toast(r.error || 'Not saved'); return r; }

  // ------------------------------------------------------------------ shared cards (weather + news, no HA needed)
  function weatherCard() {
    if (!S.settings.weather.show_on_config) return '';
    let body = '<div class="muted">Loading…</div>';
    if (WX && !WX.ok) body = `<div class="muted"><span class="ms">location_off</span> ${esc(WX.error)} <a href="#feeds">Set location</a></div>`;
    else if (WX) {
      const c = WX.current, w = wx(c.weather_code, c.is_day);
      body = `<div class="now"><span class="ms f">${w.icon}</span><div><div class="t">${Math.round(c.temperature_2m)}°</div><div class="muted" style="font-size:13px">${w.text} · feels ${Math.round(c.apparent_temperature)}° · ${c.relative_humidity_2m}% humidity</div></div></div>
        <div class="days">${WX.daily.slice(1, 7).map(d => `<div class="dd">${day(d.date)}<span class="ms f">${wx(d.code).icon}</span><b>${Math.round(d.hi)}°</b> ${Math.round(d.lo)}°</div>`).join('')}</div>`;
    }
    return `<div class="c wx an" style="--i:3"><h4><span class="dot"></span>Weather<small>${esc((S.settings.location.name || '').split(',')[0])}</small></h4>${body}</div>`;
  }
  function newsCard() {
    if (!S.settings.news.show_on_config) return '';
    const items = NEWS ? NEWS.slice(0, 6) : null;
    return `<div class="c nw an" style="--i:4"><h4><span class="dot"></span>Top stories<small>Google News</small></h4>${!items ? '<div class="muted">Loading…</div>' :
      items.map(n => `<div class="it" data-do="newsopen"><b>${esc(n.title)}</b><small>${esc(n.source)} · ${ago(n.ts)}</small>${n.summary ? `<p>${esc(n.summary)}</p>` : ''}</div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ pages
  const R = {}, after = {};

  R.overview = () => {
    const remotes = (SYS && SYS.devices || []).filter(d => d.role !== 'media');
    const tv = (SYS && SYS.devices || []).some(d => d.role === 'media');
    const ip = SYS && SYS.ips[0] ? `http://${SYS.ips[0]}:${SYS.port}` : location.origin;
    return `<div class="grid g3">
      <div class="c hero span2 an" style="--i:0"><div class="glow"></div><div class="big">${greet()}, <em>let's set things up</em></div>
        <p>${esc(S.settings.device_name)} is serving all three dashboards. Phones and PCs on your network can open <b>${esc(ip)}</b>.</p>
        <a class="hb" href="#wrapper"><span class="ms">deployed_code</span>Wrap an app</a><a class="hb" href="#store"><span class="ms">shop</span>Google Play</a>
        <a class="hb" href="#shortcuts"><span class="ms">settings_remote</span>Remote shortcuts</a><a class="hb" href="#ha"><span class="ms">home_iot_device</span>Home Assistant</a></div>
      <div class="c stat an" style="--i:1"><div class="ic"><span class="ms">tv</span></div><div class="n">${tv ? 'On' : 'Off'}</div><div class="l">Media Dashboard ${tv ? 'is open on the TV' : 'isn\'t open on the TV'}</div>
        <div class="acts"><a class="btn ghost" href="/media" target="_blank"><span class="ms">open_in_new</span>Open</a></div></div>
      <div class="c stat an" style="--i:2"><div class="ic"><span class="ms">apps</span></div><div class="n">${S.apps.filter(a => !a.hidden).length}</div><div class="l">apps on the dashboard · ${S.apps.filter(a => a.type === 'wrapped').length} wrapped</div></div>
      <div class="c stat an" style="--i:2"><div class="ic"><span class="ms">settings_remote</span></div><div class="n">${remotes.length}</div><div class="l">remotes and config screens connected</div></div>
      <div class="c stat an" style="--i:2"><div class="ic"><span class="ms">${S.settings.launch_mode === 'live' ? 'rocket_launch' : 'science'}</span></div><div class="n" style="font-size:22px;margin-top:6px">${S.settings.launch_mode === 'live' ? 'Live' : 'Preview'}</div><div class="l">${S.settings.launch_mode === 'live' ? 'Apps really start on this PC' : 'App launches are simulated'} · <a href="#system">change</a></div></div>
      ${weatherCard()}${newsCard()}
      <div class="c an" style="--i:5"><h4><span class="dot"></span>Home Assistant</h4><p class="muted" style="font-size:13px;margin:0 0 10px">${S.ha.enabled ? (S.ha.demo || !S.ha.token_set ? 'On, showing demo data until it\'s linked.' : 'Linked to ' + esc(S.ha.url)) : 'Off. Turn it on to add cameras, detections, lights, thermostats and Music Assistant.'}</p><a class="btn ghost" href="#ha">Set up</a></div>
    </div>`;
  };

  // ---- Apps
  R.apps = () => {
    const rows = S.apps.map((a, i) => `<div class="row" data-id="${esc(a.id)}">
      <div class="mini">${tileHTML(a)}</div>
      <div class="mt"><b>${esc(a.name)} ${a.type === 'wrapped' ? '<span class="tag">wrapped</span>' : a.type === 'android' ? '<span class="tag warn">android</span>' : a.store_id ? '<span class="tag">play</span>' : ''}</b>
        <small>${a.type === 'wrapped' ? esc(a.wrap.exe_path || a.wrap.package || '') : a.type === 'store' ? 'Opens the Google Play page' : esc(a.url || '')}</small></div>
      <button class="ib" data-do="up" ${i === 0 ? 'disabled' : ''} title="Move up"><span class="ms">arrow_upward</span></button>
      <button class="ib" data-do="down" ${i === S.apps.length - 1 ? 'disabled' : ''} title="Move down"><span class="ms">arrow_downward</span></button>
      <button class="ib" data-do="test" title="Launch on the TV"><span class="ms">play_arrow</span></button>
      <button class="ib" data-do="edit" title="Edit"><span class="ms">edit</span></button>
      ${tg(!a.hidden, 'data-do="vis" title="Show on the dashboard"')}
    </div>${editApp === a.id ? appEditor(a) : ''}`).join('');
    return `<h1 class="ttl">Apps</h1><p class="ttls">Everything that shows on the Media Dashboard. The order here is the order on the TV; you can also hold OK on the TV to move or hide a tile.</p>
      <div class="grid g2" style="grid-template-columns:1.5fr 1fr;align-items:start">
        <div class="c">${rows}</div>
        <div class="c"><h4><span class="dot"></span>Add a web app</h4><p class="muted" style="font-size:13px;margin:0">Any site that should open full screen, like a Jellyfin server or a streaming service.</p>
          <label class="f">Name</label><input id="naName" placeholder="Jellyfin">
          <label class="f">Web address</label><input id="naUrl" placeholder="http://192.168.1.20:8096">
          <div class="form"><div><label class="f">Color</label><input id="naColor" type="color" value="#4f8cff" style="height:42px;padding:3px"></div>
          <div><label class="f">Icon</label><select id="naIcon">${ICONS.map(i => `<option>${i}</option>`).join('')}</select></div></div>
          <div class="acts"><button class="btn" data-do="addweb"><span class="ms">add</span>Add app</button></div></div>
      </div>`;
  };
  function appEditor(a) {
    return `<div class="c" style="margin:6px 0 12px;background:var(--card2)" data-id="${esc(a.id)}">
      <div class="form"><div><label class="f">Name</label><input data-e="name" value="${esc(a.name)}"></div>
      ${a.type === 'wrapped' ? `<div><label class="f">Program path</label><input data-e="exe_path" value="${esc(a.wrap.exe_path)}"></div>`
        : a.type === 'store' ? '<div></div>' : `<div><label class="f">Web address</label><input data-e="url" value="${esc(a.url || '')}"></div>`}
      ${a.brand === 'custom' ? `<div><label class="f">Color</label><input data-e="color" type="color" value="${esc(a.color || '#2bb59a')}" style="height:42px;padding:3px"></div>
      <div><label class="f">Icon</label><select data-e="icon">${ICONS.map(i => `<option ${i === a.icon ? 'selected' : ''}>${i}</option>`).join('')}</select></div>` : ''}</div>
      <div class="acts"><button class="btn" data-do="saveapp">Save</button><button class="btn ghost" data-do="cancel">Cancel</button>
      ${a.builtin ? '' : '<button class="btn danger" data-do="delapp"><span class="ms">delete</span>Remove</button>'}</div></div>`;
  }
  after.apps = () => {
    $('#page').onclick = async e => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      const id = b.closest('[data-id]') && b.closest('[data-id]').dataset.id;
      const i = S.apps.findIndex(a => a.id === id);
      const d = b.dataset.do;
      if (d === 'up' || d === 'down') {
        const j = i + (d === 'up' ? -1 : 1); const [m] = S.apps.splice(i, 1); S.apps.splice(j, 0, m);
        render(); await api('/api/apps/order', { order: S.apps.map(a => a.id) });
      } else if (d === 'vis') {
        S.apps[i].hidden = !S.apps[i].hidden; render();
        await api('/api/apps', { app: { id, hidden: S.apps[i].hidden } });
      } else if (d === 'test') {
        const r = await api('/api/launch', { id }); toast(r.ok ? (r.mode === 'live' ? r.message : 'Shown on the TV (preview launch)') : r.error);
      } else if (d === 'edit') { editApp = editApp === id ? null : id; render(); }
      else if (d === 'cancel') { editApp = null; render(); }
      else if (d === 'saveapp') {
        const box = b.closest('.c'), a = S.apps[i], upd = { id };
        $$('[data-e]', box).forEach(inp => { if (inp.dataset.e === 'exe_path') upd.wrap = { exe_path: inp.value.trim() }; else upd[inp.dataset.e] = inp.value; });
        const r = await api('/api/apps', { app: upd }); editApp = null; toast(r.ok ? 'Saved' : r.error); await reload();
      } else if (d === 'delapp') {
        if (!confirm(`Remove ${S.apps[i].name} from the dashboard?`)) return;
        await api('/api/apps/delete', { id }); editApp = null; toast('Removed'); await reload();
      } else if (d === 'addweb') {
        const name = $('#naName').value.trim(), url = $('#naUrl').value.trim();
        if (!name || !/^https?:\/\//.test(url)) return toast('Enter a name and a web address starting with http:// or https://');
        const r = await api('/api/apps', { app: { name, url, color: $('#naColor').value, icon: $('#naIcon').value, type: 'stream' } });
        toast(r.ok ? `${name} added` : r.error); await reload();
      }
    };
  };

  // ---- App Wrapper
  R.wrapper = () => {
    const wrapped = S.apps.filter(a => a.type === 'wrapped');
    const live = S.settings.launch_mode === 'live';
    const d = wrapDraft;
    return `<h1 class="ttl">App <em class="s">Wrapper</em></h1>
      <p class="ttls">Upload a Windows program or an Android app (.apk) from this ${/Mobi|Android|iPhone/.test(navigator.userAgent) ? 'phone' : 'PC'} and it becomes an app on the TV. It runs borderless and full screen, and stray pop-ups and dialog boxes are closed for you. Good for a custom Plex-type server app, an ad-free browser, an emulator or a game launcher.</p>
      ${live ? '' : `<div class="note warn"><span class="ms">science</span><div><b>Preview mode.</b> Packages upload and wrappers are created, but nothing is installed or started until you turn on Live mode on the <a href="#system">System</a> page.</div></div>`}
      <div class="grid g2" style="grid-template-columns:1.25fr 1fr;align-items:start">
      <div class="c">
        <div class="steps"><span class="${!d ? 'on' : ''}"><i>1</i>Upload</span><span class="${d ? 'on' : ''}"><i>2</i>Install and window</span><span><i>3</i>On the TV</span></div>
        ${!d ? `<label class="drop" id="drop"><input type="file" id="file" hidden accept=".exe,.msi,.zip,.msix,.appx,.bat,.cmd,.lnk,.apk">
            <span class="ms">upload_file</span><b>Drop a program here or click to choose</b><span class="muted" style="font-size:13px">.exe, .msi, .zip (portable), .msix / .appx, or an Android .apk</span>
            <div class="bar" id="upbar" hidden><i></i></div></label>
          <div class="acts"><button class="btn ghost" data-do="existing"><span class="ms">folder_open</span>Use a program that's already installed</button></div>`
        : wrapForm(d)}
      </div>
      <div class="c"><h4><span class="dot"></span>Wrapped apps<small>${wrapped.length}</small></h4>
        ${wrapped.length ? wrapped.map(a => `<div class="row" data-id="${esc(a.id)}" style="flex-wrap:wrap"><div class="mini">${tileHTML(a)}</div>
          <div class="mt"><b>${esc(a.name)} ${statusTag(a.wrap.status)}</b><small>${a.wrap.install_mode === 'android' ? 'Android · ' + esc(a.wrap.android_package || a.wrap.apk_package || a.wrap.package) : esc(a.wrap.exe_path || a.wrap.package || 'path not set')}</small></div>
          <button class="ib" data-do="wtest" title="Launch on the TV"><span class="ms">play_arrow</span></button>
          ${a.wrap.status === 'pending_install' ? `<button class="ib" data-do="winstall" title="${a.wrap.install_mode === 'android' ? 'Install on the Android emulator' : 'Run the installer'}"><span class="ms">install_desktop</span></button>` : ''}
          <button class="ib" data-do="wlog" title="Install log"><span class="ms">receipt_long</span></button>
          <a class="ib" href="#apps" title="Edit in Apps"><span class="ms">edit</span></a>
          <div class="log" id="log-${esc(a.id)}" hidden style="width:100%"></div></div>`).join('') : '<p class="muted" style="font-size:13px">Nothing wrapped yet.</p>'}
        <div id="andro" style="margin-top:12px">${androidBox()}</div>
        <details style="margin-top:12px"><summary>How the wrapper works</summary><p class="muted" style="font-size:13px;line-height:1.55">
          <b>Portable</b> programs and zips run straight from the media PC. <b>Installers</b> run silently (MSI with /qn, EXE with the switch you give, /S by default), then the wrapper finds the installed program.
          When the app starts, the wrapper strips the window's title bar and borders, stretches it over the TV, keeps it on top, and closes dialog boxes that belong to it.
          The remote's arrows, OK, Back and text go straight to the app; Back or Home closes it and returns to the dashboard.</p></details>
      </div></div>`;
  };
  let ANDRO = null;
  function androidBox() {
    const A = ANDRO;
    if (!A) return '<p class="muted" style="font-size:13px">Checking for an Android emulator…</p>';
    if (!A.runtimes.length) return `<div class="note warn"><span class="ms">android</span><div><b>No Android emulator on the media PC.</b> Windows can't run .apk files by itself (Microsoft retired its Android subsystem in March 2025). Install one of: Android Studio's emulator (free, best for Android TV images), BlueStacks 5 or LDPlayer 9 (best for ARM-only phone apps), or MEmu. Then reopen this page.</div></div>`;
    const rt = A.runtimes.find(r => r.id === A.selected) || A.runtimes[0];
    return `<h4><span class="dot"></span>Android apps</h4>
      <label class="f">Emulator</label><select id="aRt">${A.runtimes.map(r => `<option value="${esc(r.id)}" ${r.id === A.selected ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
      ${rt.avds ? `<label class="f">Virtual device</label><select id="aAvd">${rt.avds.map(v => `<option ${v === A.avd ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>` : ''}
      <p class="muted" style="font-size:12px;line-height:1.5">Emulator: <b>${esc(A.boot.state)}</b>${A.boot.error ? ' · ' + esc(A.boot.error) : ''}${A.launch_error ? ' · last launch: ' + esc(A.launch_error) : ''}.
      .apk files install with adb. The app opens in the emulator, which is made borderless and full screen; the remote's arrows, OK, Back and text go to Android, and Home returns to the dashboard (the emulator keeps running in the background so the next app opens quickly).
      Limits: apps that need Google Play services or Widevine DRM (Netflix, Disney+, Prime Video…) usually refuse to play in an emulator, so keep using those tiles' web versions. ARM-only apps need an emulator with ARM translation (BlueStacks, LDPlayer, or an Android 11+ image). For a remote-friendly layout, use an Android TV virtual device.</p>`;
  }
  const statusTag = s => ({ ready: '<span class="tag">ready</span>', installing: '<span class="tag warn">installing</span>', pending_install: '<span class="tag warn">install pending</span>', install_failed: '<span class="tag bad">install failed</span>' }[s] || '');
  function wrapForm(d) {
    const zip = d.kind === 'zip';
    return `<div class="note"><span class="ms">${d.existing ? 'folder_open' : 'check_circle'}</span><div>${d.existing ? 'Wrapping a program that is already installed on the media PC.' : `<b>${esc(d.file)}</b> uploaded (${(d.size / 1048576).toFixed(1)} MB).`}</div></div>
      ${d.kind === 'apk' ? `<div class="note"><span class="ms">android</span><div>Android app${d.android && d.android.package ? ` <b>${esc(d.android.package)}</b>` : ''}${d.android && d.android.tv ? ' (made for Android TV)' : ''}${d.android && d.android.native && d.android.native.length ? ` · built for ${esc(d.android.native.join(', '))}` : ''}. It's installed on the Android emulator${S.settings.launch_mode === 'live' ? ' as soon as you create it' : ' when Live mode is on'}.</div></div>` : ''}
      <div class="form">
        <div class="full"><label class="f">App name on the TV</label><input id="wName" value="${esc(d.name || '')}" placeholder="My Media Server"></div>
        ${d.existing || d.kind === 'apk' ? '' : `<div class="full"><label class="f">What is this file?</label><div class="seg" id="wMode">
          <button data-m="portable" class="${d.mode === 'portable' ? 'on' : ''}">Portable program</button>
          <button data-m="installer" class="${d.mode === 'installer' ? 'on' : ''}">Installer</button></div></div>`}
        ${zip && d.mode === 'portable' ? `<div class="full"><label class="f">Program inside the zip</label><select id="wEntry">${(d.candidates || []).map(c => `<option>${esc(c)}</option>`).join('') || '<option value="">(no .exe found)</option>'}</select></div>` : ''}
        ${d.mode === 'installer' && !d.existing ? `<div><label class="f">Silent install switch</label><input id="wSilent" placeholder="/S  (or /VERYSILENT, /quiet)"><small class="muted" style="font-size:11px">MSI files don't need one.</small></div>
          <div><label class="f">Installed program path (optional)</label><input id="wExe" placeholder="Found after install if blank"></div>` : ''}
        ${d.existing ? `<div class="full"><label class="f">Program path on the media PC</label><input id="wExe" placeholder="C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe"></div>` : ''}
        ${d.kind === 'apk' ? '' : `<div><label class="f">Launch options</label><input id="wArgs" placeholder="--fullscreen"></div>
        <div><label class="f">Main window title contains</label><input id="wTitle" placeholder="Leave blank to pick the largest window"></div>`}
        <div><label class="f">Tile color</label><input id="wColor" type="color" value="#2bb59a" style="height:42px;padding:3px"></div>
        <div><label class="f">Tile icon</label><select id="wIcon">${ICONS.map(i => `<option>${i}</option>`).join('')}</select></div>
      </div>
      <div style="margin-top:8px">
        ${chk('Borderless full screen', 'Removes the title bar and borders and fills the TV.', true, 'data-w="borderless"')}
        ${chk('Close pop-ups and dialog boxes', 'Dialogs that belong to the app are closed as they appear.', true, 'data-w="suppress_dialogs"')}
        ${chk('Keep on top', 'Stops other windows from covering the app.', true, 'data-w="topmost"')}
        ${chk('Back closes the app', 'Back or Home on the remote returns to the dashboard.', true, 'data-w="close_on_back"')}
      </div>
      <div class="acts"><button class="btn" data-do="wcreate"><span class="ms">deployed_code</span>Create app</button><button class="btn ghost" data-do="wcancel">Start over</button></div>`;
  }
  after.wrapper = () => {
    const drop = $('#drop');
    if (drop) {
      const up = f => upload(f);
      $('#file').onchange = e => e.target.files[0] && up(e.target.files[0]);
      drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); e.dataTransfer.files[0] && up(e.dataTransfer.files[0]); };
    }
    api('/api/android').then(r => { ANDRO = r; const el = $('#andro'); if (el && page === 'wrapper') el.innerHTML = androidBox(); }).catch(() => {});
    const andro = $('#andro');
    if (andro) andro.onchange = async e => {
      if (e.target.id === 'aRt') await saveSettings({ android: { runtime: e.target.value, avd: '' } });
      if (e.target.id === 'aAvd') await saveSettings({ android: { runtime: ($('#aRt') || {}).value || '', avd: e.target.value } });
      await reload();
    };
    const seg = $('#wMode');
    if (seg) seg.onclick = e => { const b = e.target.closest('button'); if (!b) return; wrapDraft.mode = b.dataset.m; wrapDraft.name = $('#wName').value; render(); };
    $$('[data-w]').forEach(t => t.onclick = () => t.classList.toggle('on'));
    $('#page').onclick = async e => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      const d = b.dataset.do, id = b.closest('[data-id]') && b.closest('[data-id]').dataset.id;
      if (d === 'existing') { wrapDraft = { existing: true, mode: 'existing' }; render(); }
      else if (d === 'wcancel') { wrapDraft = null; render(); }
      else if (d === 'wcreate') {
        const body = { name: $('#wName').value.trim(), file: wrapDraft.file || '', install_mode: wrapDraft.mode,
          exe_path: ($('#wExe') || {}).value || '', zip_entry: ($('#wEntry') || {}).value || '', silent_args: ($('#wSilent') || {}).value || '',
          args: ($('#wArgs') || {}).value || '', title_match: ($('#wTitle') || {}).value || '', color: $('#wColor').value, icon: $('#wIcon').value };
        $$('[data-w]').forEach(t => body[t.dataset.w] = t.classList.contains('on'));
        if (!body.name) return toast('Give the app a name');
        if (wrapDraft.existing && !body.exe_path) return toast('Enter the program path');
        const r = await api('/api/wrap', body);
        if (!r.ok) return toast(r.error);
        wrapDraft = null; toast(`${r.app.name} is on the dashboard`); await reload();
      } else if (d === 'wtest') {
        const r = await api('/api/launch', { id }); toast(r.ok ? (r.mode === 'live' ? r.message : 'Shown on the TV (preview launch)') : r.error);
      } else if (d === 'winstall') {
        const r = await api('/api/wrap/install', { id }); toast(r.ok ? 'Started' : r.error); await reload();
      } else if (d === 'wlog') {
        const box = $('#log-' + CSS.escape(id)); box.hidden = !box.hidden;
        if (!box.hidden) { const r = await api(`/api/apps/${encodeURIComponent(id)}/log`); box.textContent = (r.log || []).join('\n') || 'No log yet.'; }
      }
    };
  };
  function upload(file) {
    const bar = $('#upbar'); bar.hidden = false;
    const x = new XMLHttpRequest();
    x.open('PUT', '/api/upload?name=' + encodeURIComponent(file.name));
    if (AMP.token) x.setRequestHeader('X-AMP-Token', AMP.token);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) $('i', bar).style.width = (e.loaded / e.total * 100) + '%'; };
    x.onload = () => {
      let r; try { r = JSON.parse(x.responseText); } catch { r = { ok: false, error: 'Upload failed' }; }
      if (!r.ok) { bar.hidden = true; return toast(r.error); }
      wrapDraft = { ...r, mode: r.suggest, name: (r.android && r.android.label) || file.name.replace(/\.(exe|msi|zip|msix|appx|bat|cmd|lnk|apk)$/i, '').replace(/[-_.]?(setup|installer|install|x64|win64|win|portable)\b/ig, '').replace(/[-_]+/g, ' ').trim() };
      render();
    };
    x.onerror = () => { bar.hidden = true; toast('Upload failed'); };
    x.send(file);
  }

  // ---- Google Play
  R.store = () => {
    const have = new Set(S.apps.filter(a => a.store_id && !a.hidden).map(a => a.store_id));
    const cats = ['All', ...new Set((CAT || []).map(c => c.category))];
    const list = (CAT || []).filter(c => (storeCat === 'All' || c.category === storeCat) && c.name.toLowerCase().includes(storeQ.toLowerCase()));
    return `<h1 class="ttl">Google <em class="s">Play</em></h1>
      <p class="ttls">Add apps to the Media Dashboard. They're also on the TV under Apps &gt; Add from Google Play.</p>
      <div class="note"><span class="ms">info</span><div>Windows 10/11 can't run the Play Store itself (Microsoft retired its Android subsystem), so each app here opens its <b>web version</b> full screen in the kiosk browser. Apps marked Android need an Android emulator on the media PC: upload their .apk on the App Wrapper page.</div></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px"><input id="sq" placeholder="Search apps" value="${esc(storeQ)}" style="max-width:280px">
        ${cats.map(c => `<button class="fch${c === storeCat ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <div class="store">${!CAT ? '<div class="muted">Loading…</div>' : list.map(it => `<div class="c sto">${tileHTML({ name: it.name, brand: 'custom', color: it.color, icon: it.icon, type: it.android_only ? 'android' : 'stream' })}
        <div><b>${esc(it.name)}</b><br><small>${esc(it.category)}${it.needs_url ? ' · needs your server address' : ''}</small></div>
        ${have.has(it.id) ? '<button class="btn ghost" disabled><span class="ms">check</span>Added</button>' : `<button class="btn" data-add="${esc(it.id)}"><span class="ms">add</span>Add</button>`}</div>`).join('')}</div>
      <div class="c" style="margin-top:18px;max-width:640px"><h4><span class="dot"></span>Add from a Google Play link</h4>
        <p class="muted" style="font-size:13px;margin:0">Paste the app's play.google.com link. If it has a web version, add its address so it runs on the TV.</p>
        <label class="f">Google Play link</label><input id="pl" placeholder="https://play.google.com/store/apps/details?id=com.example.app">
        <div class="form"><div><label class="f">Name</label><input id="plName" placeholder="Optional"></div><div><label class="f">Web version address</label><input id="plWeb" placeholder="https://… (optional)"></div></div>
        <div class="acts"><button class="btn" data-do="playlink"><span class="ms">add_link</span>Add</button></div></div>`;
  };
  after.store = () => {
    $('#sq').oninput = e => { storeQ = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#sq'); q.focus(); q.setSelectionRange(pos, pos); };
    $('#page').onclick = async e => {
      const c = e.target.closest('[data-cat]'); if (c) { storeCat = c.dataset.cat; return render(); }
      const a = e.target.closest('[data-add]');
      if (a) {
        const it = CAT.find(x => x.id === a.dataset.add);
        const r = await api('/api/store/add', { id: it.id });
        if (!r.ok) return toast(r.error);
        if (it.needs_url) {
          const url = prompt(`What's the address of your ${it.name} server?`, 'http://192.168.1.20:8096');
          if (url) await api('/api/apps', { app: { id: r.app.id, url } });
        }
        toast(`${it.name} added`); return reload();
      }
      const b = e.target.closest('[data-do="playlink"]');
      if (b) {
        const r = await api('/api/store/add', { play_url: $('#pl').value.trim(), name: $('#plName').value.trim(), web_url: $('#plWeb').value.trim() });
        toast(r.ok ? `${r.app.name} added${r.app.type === 'android' ? ' (needs an Android runtime to run)' : ''}` : r.error); if (r.ok) reload();
      }
    };
  };

  // ---- Remote shortcuts
  let scDraft = null;
  R.shortcuts = () => {
    scDraft = scDraft || JSON.parse(JSON.stringify(S.shortcuts));
    const ip = SYS && SYS.ips[0] ? `http://${SYS.ips[0]}:${SYS.port}` : location.origin;
    const targets = s => s.action === 'launch' ? S.apps.map(a => [a.id, a.name]) : s.action === 'page' ? DASH_PAGES : KEYS;
    return `<h1 class="ttl">Remote <em class="s">shortcuts</em></h1>
      <p class="ttls">Programmable buttons on every Remote Dashboard and in the phone widgets. Each one can open an app, jump to a dashboard page, or press a remote key.</p>
      <div class="grid g2" style="grid-template-columns:1.6fr 1fr;align-items:start">
      <div class="c"><h4><span class="dot"></span>Buttons<small>${scDraft.length} of 16</small></h4>
        ${scDraft.map((s, i) => `<div class="sce" data-i="${i}">
          <input data-s="label" value="${esc(s.label)}" placeholder="Label">
          <select data-s="action"><option value="launch" ${s.action === 'launch' ? 'selected' : ''}>Open app</option><option value="page" ${s.action === 'page' ? 'selected' : ''}>Go to page</option><option value="key" ${s.action === 'key' ? 'selected' : ''}>Remote key</option></select>
          <select data-s="target">${targets(s).map(([v, l]) => `<option value="${esc(v)}" ${v === s.target ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <input data-s="color" type="color" value="${esc(s.color)}">
          <select data-s="icon">${ICONS.map(ic => `<option ${ic === s.icon ? 'selected' : ''}>${ic}</option>`).join('')}</select>
          <div style="display:flex;gap:4px"><button class="ib" data-do="scup" ${i === 0 ? 'disabled' : ''}><span class="ms">arrow_upward</span></button><button class="ib" data-do="scdel"><span class="ms">delete</span></button></div></div>`).join('')}
        <div class="acts"><button class="btn ghost" data-do="scadd" ${scDraft.length >= 16 ? 'disabled' : ''}><span class="ms">add</span>Add button</button><button class="btn" data-do="scsave"><span class="ms">save</span>Save</button></div></div>
      <div class="c"><h4><span class="dot"></span>Preview</h4><div class="scp">${scDraft.map(s => `<div class="s" style="--sc:${esc(s.color)}"><span class="ms f">${esc(s.icon)}</span>${esc(s.label)}</div>`).join('')}</div>
        <h4 style="margin-top:20px"><span class="dot"></span>Phone widgets</h4>
        <details open><summary>Android</summary><p class="muted" style="font-size:13px;line-height:1.55">Open <b>${esc(ip)}/remote</b> in Chrome, then menu &gt; <b>Add to Home screen</b>. Long-press the icon to reach your first four buttons, and drag them to the home screen as one-tap shortcuts. For a resizable widget, use a widget app such as <b>HTTP Shortcuts</b> with the calls below.</p></details>
        <details><summary>iPhone and iPad</summary><p class="muted" style="font-size:13px;line-height:1.55">In Safari open <b>${esc(ip)}/remote</b>, tap Share &gt; <b>Add to Home Screen</b>. For a home-screen widget with your buttons, install the free <b>Scriptable</b> app and add <a href="/widgets/AnythingRemoteWidget.js" download>this widget script</a>, or build an Apple Shortcut with <i>Get contents of URL</i> using the calls below and add the Shortcuts widget.</p></details>
        <details><summary>Calls for widgets and shortcuts</summary>${S.shortcuts.map(s => `<div style="margin:8px 0"><b style="font-size:12px">${esc(s.label)}</b>
          <div class="code">${esc(ip)}/remote?do=${esc(s.action)}:${esc(s.target)}</div>
          <div class="code" style="margin-top:4px">POST ${esc(ip)}/api/command  {"action":"${s.action === 'launch' ? 'launch' : s.action === 'page' ? 'page' : esc(s.target)}","value":"${s.action === 'key' ? '' : esc(s.target)}"}</div></div>`).join('')}</details>
      </div></div>`;
  };
  after.shortcuts = () => {
    $$('.sce [data-s]').forEach(inp => inp.onchange = () => {
      const i = +inp.closest('.sce').dataset.i; scDraft[i][inp.dataset.s] = inp.value;
      if (inp.dataset.s === 'action') { scDraft[i].target = inp.value === 'launch' ? S.apps[0].id : inp.value === 'page' ? 'home' : 'home'; render(); }
      else if (inp.dataset.s === 'target' && scDraft[i].action === 'launch' && !scDraft[i].label) { scDraft[i].label = S.apps.find(a => a.id === inp.value).name; render(); }
      else if (inp.dataset.s !== 'label') render();
    });
    $('#page').onclick = async e => {
      const b = e.target.closest('[data-do]'); if (!b) return;
      const i = b.closest('.sce') ? +b.closest('.sce').dataset.i : -1;
      if (b.dataset.do === 'scadd') { scDraft.push({ label: 'New', action: 'launch', target: S.apps[0].id, color: '#2bb59a', icon: 'bolt' }); render(); }
      if (b.dataset.do === 'scdel') { scDraft.splice(i, 1); render(); }
      if (b.dataset.do === 'scup') { const [m] = scDraft.splice(i, 1); scDraft.splice(i - 1, 0, m); render(); }
      if (b.dataset.do === 'scsave') {
        scDraft.forEach(s => { if (s.action === 'key') { s.action = 'key'; } });
        const r = await api('/api/shortcuts', { shortcuts: scDraft }); toast(r.ok ? 'Saved. Remotes update right away.' : r.error);
        scDraft = null; await reload();
      }
    };
  };

  // ---- Home Assistant
  R.ha = () => {
    const h = S.ha, f = h.features;
    const pick = (key, domain, label) => {
      const list = (ENTS || []).filter(e => domain.includes(e.domain) && (domain[0] !== 'binary_sensor' || /_detected$|_motion$/.test(e.entity_id)));
      const sel = new Set(h.entities[key] || []);
      return `<details><summary>${label} <span class="muted" style="font-weight:400">· ${sel.size ? sel.size + ' picked' : 'automatic'}</span></summary>
        <div class="ent">${ENTS ? list.map(e => `<label><input type="checkbox" data-ent="${key}" value="${esc(e.entity_id)}" ${sel.has(e.entity_id) ? 'checked' : ''}>${esc(e.name)}<small>${esc(e.entity_id)}</small></label>`).join('') || '<span class="muted">None found</span>' : '<span class="muted">Link Home Assistant to pick entities.</span>'}</div></details>`;
    };
    return `<h1 class="ttl">Home <em class="s">Assistant</em></h1>
      <p class="ttls">Link Home Assistant to bring the Tigua dashboard features to the TV: UniFi Protect detections and cameras, light controls, thermostats, and Music Assistant. Weather and news don't need Home Assistant.</p>
      <div class="grid g2" style="align-items:start">
      <div class="c"><h4><span class="dot"></span>Connection</h4>
        ${chk('Home Assistant app', 'Adds the Home Assistant cards and pages to the Media Dashboard.', h.enabled, 'data-ha="enabled"')}
        ${chk('Demo data', 'Shows sample cameras, lights and thermostats so you can preview the cards before linking.', h.demo, 'data-ha="demo"')}
        <label class="f">Home Assistant address</label><input id="haUrl" value="${esc(h.url)}" placeholder="http://homeassistant.local:8123">
        <label class="f">Long-lived access token</label><input id="haTok" type="password" placeholder="${h.token_set ? 'Saved (enter a new one to replace it)' : 'Profile > Security > Long-lived access tokens'}">
        <p class="muted" style="font-size:12px">The token stays on the media PC. Dashboards and remotes talk to Home Assistant through it.</p>
        <div class="acts"><button class="btn" data-do="hasave"><span class="ms">link</span>Save</button><button class="btn ghost" data-do="hatest"><span class="ms">network_check</span>Test connection</button>
        ${h.token_set ? '<button class="btn ghost" data-do="haclear">Forget token</button>' : ''}</div><div id="haRes" class="muted" style="font-size:13px;margin-top:10px"></div></div>
      <div class="c"><h4><span class="dot"></span>Features on the Media Dashboard</h4>
        ${chk('Greeting card stats', 'Lights on, inside temperature, humidity and cameras in the greeting card (it also shows the news headline).', f.greeting_stats, 'data-hf="greeting_stats"')}
        ${chk('Protect detections', 'Swipeable person, vehicle, animal and package detections on Home and the Cameras page.', f.detections, 'data-hf="detections"')}
        ${chk('Cameras', 'Camera card on Home and a Cameras page with live snapshots.', f.cameras, 'data-hf="cameras"')}
        ${chk('Light controls', 'Quick lights card and a Lights page.', f.lights, 'data-hf="lights"')}
        ${chk('Thermostats', 'Thermostat cards on Home and a Climate page with the weather.', f.thermostats, 'data-hf="thermostats"')}
        ${chk('Music Assistant', 'Now-playing card and a Music page with player controls.', f.music, 'data-hf="music"')}
      </div>
      <div class="c span2"><h4><span class="dot"></span>Entities<small>${ENTS ? (h.demo || !h.token_set ? 'demo list' : ENTS.length + ' found') : ''}</small></h4>
        <p class="muted" style="font-size:13px;margin-top:0">Leave a list empty to pick automatically.</p>
        <div class="grid g2">${pick('cameras', ['camera'], 'Cameras')}${pick('lights', ['light'], 'Lights')}${pick('climate', ['climate'], 'Thermostats')}${pick('media_players', ['media_player'], 'Music players')}${pick('detections', ['binary_sensor'], 'Detection sensors')}</div>
        <div class="acts"><button class="btn" data-do="haents"><span class="ms">save</span>Save entities</button></div></div>
      </div>`;
  };
  after.ha = () => {
    if (!ENTS) api('/api/ha/entities').then(r => { if (r.ok) { ENTS = r.entities; if (page === 'ha') render(); } });
    $('#page').onclick = async e => {
      const t = e.target.closest('[data-ha],[data-hf]');
      if (t) {
        t.classList.toggle('on');
        const on = t.classList.contains('on');
        const body = t.dataset.ha ? { [t.dataset.ha]: on } : { features: { [t.dataset.hf]: on } };
        const r = await api('/api/ha', body); toast(r.ok ? 'Saved' : r.error); ENTS = null; return reload();
      }
      const b = e.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'hasave') {
        const r = await api('/api/ha', { url: $('#haUrl').value.trim(), token: $('#haTok').value.trim(), ...($('#haTok').value.trim() ? { demo: false, enabled: true } : {}) });
        toast(r.ok ? 'Saved' : r.error); ENTS = null; await reload();
        const t2 = await api('/api/ha/test'); $('#haRes').textContent = t2.ok ? `Connected to ${t2.name} (Home Assistant ${t2.version}).` : t2.error;
      }
      if (b.dataset.do === 'hatest') { $('#haRes').textContent = 'Testing…'; const r = await api('/api/ha/test'); $('#haRes').textContent = r.ok ? `Connected to ${r.name} (Home Assistant ${r.version}).` : r.error; }
      if (b.dataset.do === 'haclear') { await api('/api/ha', { clear_token: true }); toast('Token removed'); ENTS = null; reload(); }
      if (b.dataset.do === 'haents') {
        const ents = { cameras: [], lights: [], climate: [], media_players: [], detections: [] };
        $$('[data-ent]:checked').forEach(c => ents[c.dataset.ent].push(c.value));
        const r = await api('/api/ha', { entities: ents }); toast(r.ok ? 'Saved' : r.error); reload();
      }
    };
  };

  // ---- Weather & News
  R.feeds = () => {
    const s = S.settings;
    return `<h1 class="ttl">Weather <em class="s">&amp;</em> News</h1>
      <p class="ttls">These work without Home Assistant. Weather comes from Open-Meteo and news from Google News; neither needs an account.</p>
      <div class="grid g2" style="align-items:start">
      <div class="c span2"><h4><span class="dot"></span>Discover</h4>
        <p class="muted" style="font-size:13px;line-height:1.5">The Discover card on the TV uses JustWatch for titles, services, trailers and IMDb, Rotten Tomatoes and TMDB scores. Metacritic scores need a free key from omdbapi.com (1,000 lookups a day).</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="omdbKey" placeholder="${s.discover && s.discover.omdb_key_set ? 'OMDb key saved (enter a new one to replace it)' : 'OMDb API key'}" style="flex:1;min-width:220px">
          <select id="dCountry" style="width:auto">${['US', 'CA', 'GB', 'AU', 'DE', 'FR', 'ES', 'IT', 'NL', 'BR', 'MX', 'IN', 'JP'].map(c => `<option ${(s.discover || {}).country === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
          <button class="btn" data-do="dsave">Save</button>${s.discover && s.discover.omdb_key_set ? '<button class="btn ghost" data-do="dclear">Remove key</button>' : ''}</div></div>
      <div class="c"><h4><span class="dot"></span>Weather</h4>
        <label class="f">Location</label><div style="display:flex;gap:8px"><input id="locq" placeholder="Search a city or ZIP" value="${esc(s.location.name || '')}"><button class="btn" data-do="locsearch"><span class="ms">search</span></button></div>
        <div id="locres"></div>
        <label class="f">Units</label><div class="seg" id="units"><button data-u="fahrenheit" class="${s.units === 'fahrenheit' ? 'on' : ''}">°F, mph</button><button data-u="celsius" class="${s.units === 'celsius' ? 'on' : ''}">°C, km/h</button></div>
        <div style="margin-top:10px">${chk('On the Media Dashboard', 'Weather card on Home, the Weather page and the top-bar pill.', s.weather.show_on_media, 'data-set="weather.show_on_media"')}
        ${chk('On the Configuration Dashboard', 'Weather card on the Overview page.', s.weather.show_on_config, 'data-set="weather.show_on_config"')}</div></div>
      <div class="c"><h4><span class="dot"></span>News</h4>
        <label class="f">Local news search</label><div style="display:flex;gap:8px"><input id="newsq" placeholder="${esc((s.location.name || 'Your town').split(',')[0])}" value="${esc(s.news.local_query || '')}"><button class="btn" data-do="newsq">Save</button></div>
        <p class="muted" style="font-size:12px">Used by the Local tab and column on the TV. Blank uses your weather location.</p>
        <label class="f">Regional news search (optional)</label><div style="display:flex;gap:8px"><input id="regq" placeholder="e.g. Central Florida" value="${esc(s.news.regional_query || '')}"><button class="btn" data-do="regq">Save</button></div>
        <label class="f">Hide stories containing (comma separated)</label><div style="display:flex;gap:8px"><input id="blockq" value="${esc((s.news.block || []).join(', '))}"><button class="btn" data-do="blockq">Save</button></div>
        <label class="f">Local TV station videos (YouTube channel IDs)</label>
        <div id="chans">${Object.entries(s.news.local_channels || {}).map(([n, id]) => `<div class="row"><span class="ms">smart_display</span><div class="mt"><b>${esc(n)}</b><small>${esc(id)}</small></div><button class="btn ghost sm" data-delchan="${esc(n)}"><span class="ms">delete</span></button></div>`).join('')}</div>
        <div style="display:flex;gap:8px"><input id="chn" placeholder="Station name, e.g. WESH 2"><input id="chid" placeholder="Channel ID (UC…)"><button class="btn" data-do="addchan"><span class="ms">add</span></button></div>
        <p class="muted" style="font-size:12px">Video reports already include BBC, Al Jazeera, DW, France 24, Sky, NBC, ABC, CBS, AP and Reuters. Turn sources off from the News page on the TV (Sources button).</p>
        ${chk('On the Media Dashboard', 'News card on Home, the headline in the greeting card, and the News page.', s.news.show_on_media, 'data-set="news.show_on_media"')}
        ${chk('On the Configuration Dashboard', 'Top stories on the Overview page.', s.news.show_on_config, 'data-set="news.show_on_config"')}</div>
      ${weatherCard()}${newsCard()}</div>`;
  };
  after.feeds = () => {
    $('#page').onclick = async e => {
      const dd = e.target.closest('[data-do="dsave"],[data-do="dclear"]');
      if (dd) { const body = { country: $('#dCountry').value }; const k = $('#omdbKey').value.trim(); if (dd.dataset.do === 'dclear') body.omdb_key = ''; else if (k) body.omdb_key = k; await saveSettings({ discover: body }); return reload(); }
      const t = e.target.closest('[data-set]');
      if (t) { t.classList.toggle('on'); const [k, sub] = t.dataset.set.split('.'); await saveSettings({ [k]: { [sub]: t.classList.contains('on') } }); return reload(); }
      const u = e.target.closest('[data-u]');
      if (u) { await saveSettings({ units: u.dataset.u }); WX = null; await reload(); return loadFeeds(); }
      const r = e.target.closest('[data-loc]');
      if (r) { const loc = JSON.parse(r.dataset.loc); await saveSettings({ location: loc }, `Location set to ${loc.name}`); WX = null; await reload(); return loadFeeds(); }
      const dc = e.target.closest('[data-delchan]');
      if (dc) { const ch = { ...(S.settings.news.local_channels || {}) }; delete ch[dc.dataset.delchan]; await saveSettings({ news: { local_channels: ch } }); return reload(); }
      const b = e.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'locsearch') {
        const g = await api('/api/geocode?q=' + encodeURIComponent($('#locq').value));
        $('#locres').innerHTML = (g.results || []).map(x => `<div class="row" style="cursor:pointer" data-loc='${esc(JSON.stringify(x))}'><span class="ms">location_on</span><div class="mt"><b>${esc(x.name)}</b><small>${x.lat.toFixed(2)}, ${x.lon.toFixed(2)}</small></div></div>`).join('') || '<p class="muted">No matches</p>';
      }
      if (b.dataset.do === 'newsq') { await saveSettings({ news: { local_query: $('#newsq').value.trim() } }); reload(); }
      if (b.dataset.do === 'regq') { await saveSettings({ news: { regional_query: $('#regq').value.trim() } }); reload(); }
      if (b.dataset.do === 'blockq') { await saveSettings({ news: { block: $('#blockq').value.split(',').map(x => x.trim()).filter(Boolean) } }); reload(); }
      if (b.dataset.do === 'addchan') {
        const n = $('#chn').value.trim(), id = $('#chid').value.trim();
        if (!n || !/^UC[\w-]{20,}$/.test(id)) return toast('Give a name and a channel ID that starts with UC');
        await saveSettings({ news: { local_channels: { ...(S.settings.news.local_channels || {}), [n]: id } } }); return reload();
      }
    };
    $('#locq').onkeydown = e => { if (e.key === 'Enter') $('[data-do="locsearch"]').click(); };
  };

  // ---- Cameras added directly (no Home Assistant needed)
  let camEdit = null;
  R.cams = () => {
    const list = S.cameras || [];
    const e = camEdit;
    const form = !e ? '' : `<div class="c"><h4><span class="dot"></span>${e.id ? 'Edit camera' : 'Add a camera'}</h4>
      <label class="f">Name</label><input id="cname" value="${esc(e.name || '')}" placeholder="Front door">
      <label class="f">Type</label><div class="seg" id="ckind">${[['onvif', 'ONVIF'], ['rtsp', 'RTSP address'], ['http', 'Snapshot URL']].map(([k, l]) => `<button data-ck="${k}" class="${(e.kind || 'onvif') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="cfields">${camFields(e)}</div>
      <label class="f">Username</label><input id="cuser" value="${esc(e.user || '')}" autocomplete="off">
      <label class="f">Password</label><input id="cpass" type="password" placeholder="${e.password_set ? 'Saved (leave blank to keep)' : ''}" autocomplete="new-password">
      <div style="display:flex;gap:8px;margin-top:14px"><button class="btn" data-do="csave"><span class="ms">save</span>${e.id ? 'Save' : 'Add camera'}</button>
        <button class="btn ghost" data-do="ccancel">Cancel</button>${e.id ? `<button class="btn ghost" data-do="cdel" style="margin-left:auto;color:#e5383b"><span class="ms">delete</span>Delete</button>` : ''}</div>
      <p class="muted" style="font-size:12px;margin-top:10px">ONVIF asks the camera for its stream and snapshot addresses. RTSP feeds are turned into a live picture by VLC on the media PC${S.server.vlc ? '' : ' <b>(VLC isn\'t installed on the media PC: install it from videolan.org)</b>'}.</p></div>`;
    return `<h1 class="ttl">Cameras <em class="s">direct</em></h1>
      <p class="ttls">Add ONVIF or RTSP cameras without Home Assistant or UniFi Protect. They show on the Cameras card on Home and on the Cameras page, next to any Home Assistant cameras.</p>
      <div class="note" style="margin-bottom:14px"><span class="ms">info</span> The Detections card stays a UniFi Protect feature (through Home Assistant): cameras added here don't feed it.</div>
      <div class="grid g2" style="align-items:start">
      <div class="c"><h4><span class="dot"></span>Your cameras<small>${list.length}</small></h4>
        ${list.map(c => `<div class="row"><img class="camth" src="/api/cams/${esc(c.id)}/snapshot?t=${Date.now()}" alt=""><div class="mt"><b>${esc(c.name)}</b><small>${esc(c.kind.toUpperCase())} · ${esc(c.host || c.stream_url || c.snapshot_url || '')}</small></div>
          ${tg(c.enabled !== false, `data-cen="${esc(c.id)}"`)}<button class="btn ghost sm" data-cedit="${esc(c.id)}"><span class="ms">edit</span></button></div>`).join('') || '<p class="muted">No cameras yet.</p>'}
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn" data-do="cadd"><span class="ms">add</span>Add camera</button><button class="btn ghost" data-do="cfind"><span class="ms">radar</span>Find ONVIF cameras</button></div>
        <div id="cfound"></div></div>
      ${form}</div>`;
  };
  function camFields(e) {
    const k = e.kind || 'onvif';
    if (k === 'onvif') return `<label class="f">Camera IP or host name</label><div style="display:flex;gap:8px"><input id="chost" value="${esc(e.host || '')}" placeholder="192.168.1.50"><input id="cport" style="max-width:110px" value="${esc(e.port || 80)}" placeholder="Port"></div>`;
    if (k === 'rtsp') return `<label class="f">RTSP address</label><input id="curl" value="${esc(e.stream_url || e.url || '')}" placeholder="rtsp://192.168.1.50:554/stream1"><label class="f">Snapshot URL (optional, faster thumbnails)</label><input id="csnap" value="${esc(e.snapshot_url || '')}" placeholder="http://192.168.1.50/snapshot.jpg">`;
    return `<label class="f">Snapshot URL (JPEG)</label><input id="curl" value="${esc(e.snapshot_url || e.url || '')}" placeholder="http://192.168.1.50/cgi-bin/snapshot.cgi">`;
  }
  after.cams = () => {
    $('#page').onclick = async ev => {
      const ck = ev.target.closest('[data-ck]');
      if (ck) { camEdit.kind = ck.dataset.ck; $$('#ckind button').forEach(b => b.classList.toggle('on', b === ck)); $('#cfields').innerHTML = camFields(camEdit); return; }
      const ce = ev.target.closest('[data-cedit]');
      if (ce) { camEdit = { ...(S.cameras.find(c => c.id === ce.dataset.cedit)) }; return render(); }
      const cen = ev.target.closest('[data-cen]');
      if (cen) { const c = S.cameras.find(c => c.id === cen.dataset.cen); const r = await api('/api/cams', { cam: { ...c, enabled: !cen.classList.contains('on') } }); r.ok ? toast('Saved') : toast(r.error); return reload(); }
      const fa = ev.target.closest('[data-fadd]');
      if (fa) { const f = JSON.parse(fa.dataset.fadd); camEdit = { kind: 'onvif', name: f.name, host: f.ip, port: f.port }; return render(); }
      const b = ev.target.closest('[data-do]'); if (!b) return;
      const d = b.dataset.do;
      if (d === 'cadd') { camEdit = { kind: 'onvif', port: 80 }; return render(); }
      if (d === 'ccancel') { camEdit = null; return render(); }
      if (d === 'cfind') {
        $('#cfound').innerHTML = '<p class="muted">Looking for ONVIF cameras…</p>';
        const r = await api('/api/cams-discover');
        $('#cfound').innerHTML = (r.found || []).map(f => `<div class="row" style="cursor:pointer" data-fadd='${esc(JSON.stringify(f))}'><span class="ms">videocam</span><div class="mt"><b>${esc(f.name)}</b><small>${esc(f.ip)}:${f.port} · select to add</small></div></div>`).join('') || '<p class="muted">No ONVIF cameras answered. Some cameras need ONVIF turned on in their own settings.</p>';
      }
      if (d === 'cdel') { if (!confirm(`Delete ${camEdit.name}?`)) return; await api('/api/cams/delete', { id: camEdit.id }); camEdit = null; toast('Deleted'); return reload(); }
      if (d === 'csave') {
        const v = id => { const el = $('#' + id); return el ? el.value.trim() : ''; };
        const cam = { id: camEdit.id, name: v('cname'), kind: camEdit.kind || 'onvif', user: v('cuser'), password: $('#cpass').value, enabled: camEdit.enabled !== false };
        if (cam.kind === 'onvif') { cam.host = v('chost'); cam.port = +v('cport') || 80; }
        else if (cam.kind === 'rtsp') { cam.url = v('curl'); cam.snapshot_url = v('csnap'); }
        else cam.url = v('curl');
        b.disabled = true; b.innerHTML = '<span class="ms">hourglass_top</span>Checking…';
        const r = await api('/api/cams', { cam });
        b.disabled = false;
        if (!r.ok) { toast(r.error || 'Not saved'); b.innerHTML = '<span class="ms">save</span>Try again'; return; }
        toast(cam.kind === 'onvif' ? 'Camera found and saved' : 'Saved');
        camEdit = null; return reload();
      }
    };
  };

  // ---- Network folders and DLNA (Files page on the TV)
  let NETS = null;
  R.network = () => {
    const n = S.network || { extra_subnets: [], hosts: [] };
    const st = NETS;
    return `<h1 class="ttl">Network <em class="s">&amp;</em> Files</h1>
      <p class="ttls">The Files page on the TV browses shared network folders (SMB) and DLNA media servers. It scans the media PC's own subnet; add other subnets or specific addresses here.</p>
      <div class="grid g2" style="align-items:start">
      <div class="c"><h4><span class="dot"></span>Other subnets to scan</h4>
        ${n.extra_subnets.map(x => `<div class="row"><span class="ms">lan</span><div class="mt"><b>${esc(x)}</b></div><button class="btn ghost sm" data-delsub="${esc(x)}"><span class="ms">delete</span></button></div>`).join('') || '<p class="muted">Only this subnet is scanned.</p>'}
        <div style="display:flex;gap:8px;margin-top:8px"><input id="subn" placeholder="192.168.2.0/24"><button class="btn" data-do="addsub"><span class="ms">add</span>Add</button></div>
        <p class="muted" style="font-size:12px">Up to /22 per subnet. Folders (port 445) are found on every subnet; DLNA servers on other subnets are asked directly, since discovery broadcasts don't cross routers.</p>
        <h4 style="margin-top:18px"><span class="dot"></span>Specific addresses</h4>
        ${n.hosts.map(h => `<div class="row"><span class="ms">${h.kind === 'dlna' ? 'cast' : 'dns'}</span><div class="mt"><b>${esc(h.name || h.ip)}</b><small>${esc(h.ip)} · ${h.kind === 'both' ? 'SMB + DLNA' : h.kind.toUpperCase()}${h.user ? ' · signs in as ' + esc(h.user) : ''}</small></div><button class="btn ghost sm" data-delhost="${esc(h.ip)}"><span class="ms">delete</span></button></div>`).join('') || '<p class="muted">None added.</p>'}
        <div class="grid g2" style="gap:8px;margin-top:8px"><input id="hip" placeholder="IP address"><input id="hname" placeholder="Name (optional)">
          <select id="hkind"><option value="both">SMB folders and DLNA</option><option value="smb">SMB folders only</option><option value="dlna">DLNA server only</option></select>
          <input id="huser" placeholder="SMB username (optional)" autocomplete="off"><input id="hpass" type="password" placeholder="SMB password (optional)" autocomplete="new-password">
          <button class="btn" data-do="addhost"><span class="ms">add</span>Add address</button></div>
        <p class="muted" style="font-size:12px">The SMB username and password stay on the media PC and are used with Windows file sharing.</p></div>
      <div class="c"><h4><span class="dot"></span>Last scan<small>${st && st.at ? ago(st.at) : 'not yet'}</small></h4>
        <button class="btn" data-do="scan"><span class="ms">radar</span>${st && st.running ? 'Scanning…' : 'Scan now'}</button>
        <p class="muted" style="font-size:12px">${st && st.subnets && st.subnets.length ? 'Scanned ' + st.subnets.map(esc).join(', ') : ''}</p>
        <h4 style="margin-top:12px">Network folders</h4>${(st && st.smb || []).map(h => `<div class="row"><span class="ms">dns</span><div class="mt"><b>${esc(h.name)}</b><small>${esc(h.ip)}</small></div></div>`).join('') || '<p class="muted">None found.</p>'}
        <h4 style="margin-top:12px">DLNA servers</h4>${(st && st.dlna || []).map(h => `<div class="row"><span class="ms">cast</span><div class="mt"><b>${esc(h.name)}</b><small>${esc(h.ip)}</small></div></div>`).join('') || '<p class="muted">None found.</p>'}
        <p class="muted" style="font-size:12px;margin-top:10px">Videos the TV's browser can't play (MKV, AVI, HEVC…) are converted on the fly by VLC on the media PC${S.server.vlc ? '' : ' <b>(VLC isn\'t installed: install it from videolan.org)</b>'}. In Live mode the player can also hand a file to VLC itself, full screen.</p></div></div>`;
  };
  after.network = () => {
    if (!NETS) api('/api/net/state').then(r => { NETS = r; if (page === 'network') render(); });
    const net = () => ({ ...(S.network || { extra_subnets: [], hosts: [] }) });
    const save = async body => { const r = await api('/api/network', body); r.ok ? toast('Saved') : toast(r.error || 'Not saved'); if (r.ok) await reload(); return r; };
    $('#page').onclick = async ev => {
      const ds = ev.target.closest('[data-delsub]');
      if (ds) return save({ extra_subnets: net().extra_subnets.filter(x => x !== ds.dataset.delsub) });
      const dh = ev.target.closest('[data-delhost]');
      if (dh) return save({ hosts: net().hosts.filter(h => h.ip !== dh.dataset.delhost) });
      const b = ev.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'addsub') { const v = $('#subn').value.trim(); if (v) save({ extra_subnets: [...net().extra_subnets, v] }); }
      if (b.dataset.do === 'addhost') {
        const h = { ip: $('#hip').value.trim(), name: $('#hname').value.trim(), kind: $('#hkind').value, user: $('#huser').value.trim(), password: $('#hpass').value };
        if (!h.ip) return toast('Enter an IP address');
        save({ hosts: [...net().hosts, h] });
      }
      if (b.dataset.do === 'scan') {
        await api('/api/net/scan'); toast('Scanning…');
        const poll = async () => { NETS = await api('/api/net/state'); if (page === 'network') render(); if (NETS.running) setTimeout(poll, 2000); };
        setTimeout(poll, 1500);
      }
    };
  };

  // ---- Media Dashboard layout
  R.layout = () => {
    const s = S.settings;
    const NAMES = { greeting: ['Greeting', 'waving_hand', ''], weather: ['Weather', 'partly_cloudy_day', ''], apps: ['Apps', 'apps', ''], discover: ['Discover', 'explore', ''], news: ['News', 'newspaper', ''], thermostats: ['Thermostats', 'thermostat', 'ha'], music: ['Music Assistant', 'music_note', 'ha'], detections: ['Protect detections', 'frame_person', 'ha'], cameras: ['Cameras', 'videocam', ''], lights: ['Quick lights', 'lightbulb', 'ha'] };
    return `<h1 class="ttl">Media <em class="s">Dashboard</em></h1>
      <p class="ttls">Card order and look on the TV. On the TV itself, hold OK (or press and hold) on any app or card to move or hide it.</p>
      <div class="grid g2" style="align-items:start">
      <div class="c"><h4><span class="dot"></span>Home cards</h4>${S.home_cards.map((c, i) => `<div class="row" data-i="${i}"><span class="ms" style="color:var(--a2)">${NAMES[c.id][1]}</span>
        <div class="mt"><b>${NAMES[c.id][0]} ${NAMES[c.id][2] === 'ha' ? '<span class="tag">home assistant</span>' : ''}</b><small>${NAMES[c.id][2] === 'ha' && !S.ha.enabled ? 'Shows once Home Assistant is linked and its app is added on the TV\'s Apps page' : c.hidden ? 'Hidden' : 'Shown'}</small></div>
        <button class="ib" data-do="cup" ${i === 0 ? 'disabled' : ''}><span class="ms">arrow_upward</span></button><button class="ib" data-do="cdown" ${i === S.home_cards.length - 1 ? 'disabled' : ''}><span class="ms">arrow_downward</span></button>
        ${tg(!c.hidden, 'data-do="cvis"')}</div>`).join('')}</div>
      <div class="c"><h4><span class="dot"></span>Look</h4>
        <label class="f">Color</label><div>${[['mint', '#2bb59a'], ['coral', '#ff8a7a'], ['blue', '#4f8cff'], ['violet', '#9a7bff']].map(([t, c]) => `<button class="sw${s.theme === t ? ' on' : ''}" style="background:${c}" data-theme="${t}" title="${t}"></button>`).join('')}</div>
        ${chk('Dark mode', 'Recommended for TVs.', s.dark, 'data-set="dark"')}
        ${chk('24-hour clock', '', s.clock_24h, 'data-set="clock_24h"')}
        <label class="f">Media player name</label><div style="display:flex;gap:8px"><input id="devName" value="${esc(s.device_name)}"><button class="btn" data-do="devname">Save</button></div></div></div>`;
  };
  after.layout = () => {
    $('#page').onclick = async e => {
      const th = e.target.closest('[data-theme]');
      if (th && th.classList.contains('sw')) { await saveSettings({ theme: th.dataset.theme }); applyCfgTheme(); return reload(); }
      const t = e.target.closest('[data-set]');
      if (t) { t.classList.toggle('on'); await saveSettings({ [t.dataset.set]: t.classList.contains('on') }); return reload(); }
      const b = e.target.closest('[data-do]'); if (!b) return;
      const i = b.closest('[data-i]') ? +b.closest('[data-i]').dataset.i : -1;
      if (b.dataset.do === 'devname') { await saveSettings({ device_name: $('#devName').value.trim() || 'Media PC' }); return reload(); }
      const cards = S.home_cards;
      if (b.dataset.do === 'cup' || b.dataset.do === 'cdown') { const j = i + (b.dataset.do === 'cup' ? -1 : 1); const [m] = cards.splice(i, 1); cards.splice(j, 0, m); }
      if (b.dataset.do === 'cvis') cards[i].hidden = !cards[i].hidden;
      render(); await api('/api/layout', { home_cards: cards });
    };
  };

  // ---- Profiles
  async function loadProfiles() { PROFS = await AMP.api('/api/profiles'); if (!PROF || !PROFS.profiles.some(p => p.id === PROF)) setProf(PROFS.active, true); return PROFS; }
  function setProf(id, quiet) { PROF = id; sessionStorage.setItem('ampCfgProfile', id); drawProfSel(); if (!quiet) reload(); }
  function drawProfSel() {
    const el = $('#profSel'); if (!el || !PROFS) return;
    el.innerHTML = PROFS.profiles.map(p => `<option value="${esc(p.id)}"${p.id === PROF ? ' selected' : ''}>${esc(p.name)}${p.id === PROFS.active ? ' (on the TV)' : ''}</option>`).join('');
    const p = PROFS.profiles.find(x => x.id === PROF);
    $('#profPfp').innerHTML = p ? AMP.pfpHTML(p.pfp) : '';
  }
  R.profiles = () => {
    if (!PROFS) { loadProfiles().then(render); return '<h1 class="ttl">Profiles</h1><div class="muted">Loading…</div>'; }
    const e = profEdit;
    const form = e ? `<div class="c pgc"><h4>${e.id ? 'Edit ' + esc(e.name) : 'New profile'}</h4>
        <div class="fr"><label class="f">Name</label><input id="pfName" value="${esc(e.name || '')}" maxlength="30" placeholder="Who is this?"></div>
        <label class="f">Profile picture</label><div class="pfpick">${PROFS.pfps.map(id => `<button class="pfpo${e.pfp === id ? ' on' : ''}" data-pfp="${id}" title="${id}">${AMP.pfpHTML(id)}</button>`).join('')}</div>
        <label class="f" style="margin-top:14px">Sign-in PIN</label>
        ${chk('Ask for a 4-digit PIN when switching to this profile', '', e.pinOn, 'data-do="pinon"')}
        ${e.pinOn ? `<div class="fr"><input id="pfPin" inputmode="numeric" maxlength="4" pattern="\d{4}" placeholder="${e.pin_set ? 'Leave blank to keep the current PIN' : '4 digits'}" style="max-width:220px"></div>` : ''}
        ${!e.id ? `<div class="fr"><label class="f">Start from</label><select id="pfCopy"><option value="">Default layout</option>${PROFS.profiles.map(p => `<option value="${esc(p.id)}">Copy of ${esc(p.name)}</option>`).join('')}</select></div>` : ''}
        <div class="row" style="gap:8px;margin-top:14px"><button class="btn" data-do="psave"><span class="ms">save</span>Save</button><button class="btn ghost" data-do="pcancel">Cancel</button>
        ${e.id && PROFS.profiles.length > 1 ? '<button class="btn ghost danger" data-do="pdel" style="margin-left:auto"><span class="ms">delete</span>Delete</button>' : ''}</div></div>` : '';
    return `<h1 class="ttl">Profiles</h1>
      <p class="muted">Each profile keeps its own colors, animation, profile picture, layout, hidden items and app order. Switch on the TV by selecting the profile bubble at the top right, or from the Remote. Apps, Home Assistant, cameras and network settings are shared.</p>
      <div class="profl">${PROFS.profiles.map(p => `<div class="c prc${p.id === PROFS.active ? ' act' : ''}">${AMP.pfpHTML(p.pfp, 'big')}<div class="pi"><b>${esc(p.name)}</b><small>${p.id === PROFS.active ? 'On the TV now' : 'Not active'}${p.pin_set ? ' · <span class="ms">lock</span>PIN' : ''}</small></div>
          <div class="pa"><button class="btn ghost" data-do="pedit" data-id="${esc(p.id)}"><span class="ms">edit</span>Edit</button>
          ${p.id !== PROFS.active ? `<button class="btn ghost" data-do="pswitch" data-id="${esc(p.id)}"><span class="ms">tv</span>Use on TV</button>` : ''}
          ${p.id !== PROF ? `<button class="btn ghost" data-do="pconf" data-id="${esc(p.id)}"><span class="ms">tune</span>Configure</button>` : '<span class="chip">Editing</span>'}</div></div>`).join('')}
        <button class="c prc add" data-do="pnew"><span class="ms">person_add</span><b>Add profile</b></button></div>
      ${form}`;
  };
  after.profiles = () => {
    $('#page').onclick = async ev => {
      const pf = ev.target.closest('[data-pfp]');
      if (pf && profEdit) { profEdit.name = ($('#pfName') || {}).value || profEdit.name; profEdit.pfp = pf.dataset.pfp; return render(); }
      const b = ev.target.closest('[data-do]'); if (!b) return;
      const d = b.dataset.do, p = PROFS.profiles.find(x => x.id === b.dataset.id);
      if (d === 'pnew') { profEdit = { name: '', pfp: PROFS.pfps[Math.floor(Math.random() * PROFS.pfps.length)], pinOn: false }; return render(); }
      if (d === 'pedit') { profEdit = { ...p, pinOn: p.pin_set }; return render(); }
      if (d === 'pcancel') { profEdit = null; return render(); }
      if (d === 'pinon') { profEdit.name = $('#pfName').value; profEdit.pinOn = !profEdit.pinOn; return render(); }
      if (d === 'pswitch') { const r = await AMP.api('/api/profile/switch', { id: p.id }); if (r.ok) toast(`${p.name} is on the TV`); else if (r.pin_required) toast('That profile has a PIN. Switch on the TV or the Remote.'); await loadProfiles(); return render(); }
      if (d === 'pconf') { setProf(p.id); toast(`Now configuring ${p.name}`); return; }
      if (d === 'pdel') {
        if (!confirm(`Delete the profile "${profEdit.name}"? Its layout and preferences are removed.`)) return;
        const r = await AMP.api('/api/profiles/delete', { id: profEdit.id });
        if (!r.ok) return toast(r.error || 'Not deleted');
        profEdit = null; await loadProfiles(); return reload();
      }
      if (d === 'psave') {
        const body = { id: profEdit.id, name: $('#pfName').value.trim(), pfp: profEdit.pfp };
        if (!profEdit.id) body.copy_from = $('#pfCopy').value;
        if (!profEdit.pinOn) { if (profEdit.pin_set) body.pin = ''; }
        else {
          const v = $('#pfPin').value.trim();
          if (v) { if (!/^\d{4}$/.test(v)) return toast('The PIN must be 4 digits'); body.pin = v; }
          else if (!profEdit.pin_set) return toast('Enter a 4-digit PIN');
        }
        const r = await AMP.api('/api/profiles', { profile: body });
        if (!r.ok) return toast(r.error || 'Not saved');
        toast('Profile saved'); profEdit = null; await loadProfiles(); return render();
      }
    };
  };

  // ---- System
  // ------------------------------------------------------------------ video & audio output
  let AV = null, avBusy = false, avKeep = 0;
  R.av = () => {
    if (!AV && !avBusy) { avBusy = true; api('/api/display/scan', {}).then(r => { avBusy = false; AV = r; if (page === 'av') render(); }); }
    const rec = AV && AV.recommended || {}, ch = AV && AV.chosen || {};
    const gpu = AV ? (AV.gpus || []).filter(g => g.w).concat((AV.gpus || []).filter(g => !g.w)) : [];
    const scanCard = !AV ? `<div class="c"><h4><span class="dot"></span>Scanning this PC…</h4><p class="muted">Reading the graphics card, displays, ports and sound devices.</p></div>`
      : `<div class="c avscan"><h4><span class="dot"></span>This PC's hardware<button class="btn ghost sm" data-do="rescan" style="margin-left:auto"><span class="ms">refresh</span>Scan again</button></h4>
        <div class="grid g2">
          <div>${gpu.map(g => `<div class="row"><span class="ms">memory</span><div class="mt"><b>${esc(g.name)}</b><small>${g.w ? `Now ${g.w}×${g.h} at ${g.hz} Hz · ` : 'Not driving a display · '}driver ${esc(g.driver || '?')}</small></div></div>`).join('')}
            <div class="row"><span class="ms">developer_board</span><div class="mt"><b>${esc((AV.cpu || '').trim())}</b><small>${Math.round((AV.ram || 0) / 2 ** 30)} GB memory</small></div></div></div>
          <div>${(AV.monitors || []).map(m => `<div class="row"><span class="ms">${/HDMI/.test(m.port) ? 'settings_input_hdmi' : 'tv'}</span><div class="mt"><b>${esc(m.name || 'Display')} <span class="tag">${esc(m.port)}</span></b><small>${esc(m.maker || '')}</small></div></div>`).join('') || '<p class="muted">No displays reported.</p>'}
            ${AV.max ? `<div class="row"><span class="ms">aspect_ratio</span><div class="mt"><b>Best mode offered: ${AV.max.w}×${AV.max.h} at ${AV.max.hz} Hz</b><small>The ceiling is whatever the weakest of the graphics card, port, cable and TV allows</small></div></div>` : ''}</div>
        </div>
        <div class="avrec"><span class="ms">recommend</span><div><b>Recommended: ${esc((AV.video.find(v => v.id === rec.video) || {}).label || 'no profile matched')}${rec.audio ? ' · ' + esc((AV.audio_profiles.find(a => a.id === rec.audio) || {}).label) : ''}</b>
          <small>The strongest profile this display offers right now${rec.port ? `, over ${esc(rec.port)}` : ''}. A profile marked "not offered" needs a newer port, cable or TV.</small></div>
          ${rec.video ? `<button class="btn" data-do="avrec">Use recommended</button>` : ''}</div></div>`;
    const vrow = v => {
      const on = ch.video === v.id, sup = v.supported;
      return `<div class="row avp${on ? ' on' : ''}${sup === false ? ' dim' : ''}"><span class="ms">${v.hdr ? 'hdr_on' : 'hd'}</span>
        <div class="mt"><b>${esc(v.label)} ${v.id === rec.video ? '<span class="tag">recommended</span>' : ''} ${sup === false ? '<span class="tag warn">not offered</span>' : ''}</b>
        <small>${v.w}×${v.h} · ${esc(v.color)} · about ${v.gbps} Gbps</small><small>Needs ${esc(v.hdmi)} or ${esc(v.dp)}</small></div>
        <button class="btn ${on ? '' : 'ghost'} sm" data-av="video" data-id="${v.id}" ${on ? 'disabled' : ''}>${on ? 'In use' : 'Use'}</button></div>`;
    };
    const arow = a => {
      const on = ch.audio === a.id;
      return `<div class="row avp${on ? ' on' : ''}"><span class="ms">${a.id === 'atmos' ? 'surround_sound' : a.id === 'stereo' ? 'speaker' : 'speaker_group'}</span>
        <div class="mt"><b>${esc(a.label)} ${a.id === rec.audio ? '<span class="tag">recommended</span>' : ''}</b><small class="wrap">${esc(a.detail)}</small><small>Needs ${esc(a.hdmi)} or ${esc(a.dp)}</small></div>
        <button class="btn ${on ? '' : 'ghost'} sm" data-av="audio" data-id="${a.id}" ${on ? 'disabled' : ''}>${on ? 'In use' : 'Use'}</button></div>`;
    };
    return `<h1 class="ttl">Video &amp; Audio</h1>
      <p class="ttls">Output profiles run from strongest to weakest, up to 8K at 240 Hz. Each one lists the oldest HDMI or DisplayPort version that can carry it. ${S.settings.launch_mode === 'live' ? 'Picking a video profile switches the TV right away and switches back after 15 seconds unless you keep it.' : 'In Preview mode, picks are saved and take effect when Live mode is on.'}</p>
      ${avKeep ? `<div class="c avkeep"><span class="ms">timer</span><div><b>Keep this display mode?</b><small>Switching back in <span id="avT">${avKeep}</span> seconds.</small></div><button class="btn" data-do="avkeep">Keep it</button></div>` : ''}
      ${scanCard}
      <div class="grid g2" style="align-items:start;margin-top:16px">
        <div class="c"><h4><span class="dot"></span>Video profiles</h4>${AV ? AV.video.map(vrow).join('') : '<p class="muted">Loading…</p>'}</div>
        <div class="c"><h4><span class="dot"></span>Audio profiles</h4>${AV ? AV.audio_profiles.map(arow).join('') : '<p class="muted">Loading…</p>'}
          <p class="muted" style="font-size:12px;line-height:1.5;margin-top:10px">Passthrough needs a receiver or soundbar that decodes Dolby Atmos or DTS:X. When the TV sits between the PC and the receiver, the TV and receiver need eARC.</p></div>
      </div>`;
  };
  let avTimer = null;
  after.av = () => {
    $('#page').onclick = async e => {
      const b = e.target.closest('[data-av],[data-do]'); if (!b) return;
      if (b.dataset.do === 'rescan') { AV = null; return render(); }
      if (b.dataset.do === 'avkeep') { await api('/api/display/keep', {}); avKeep = 0; clearInterval(avTimer); toast('Kept'); return render(); }
      const body = b.dataset.do === 'avrec' ? { video: AV.recommended.video, audio: AV.recommended.audio } : { [b.dataset.av]: b.dataset.id };
      const r = await api('/api/display/apply', body);
      if (!r.ok) return toast(r.error || 'Not changed');
      toast(r.message || 'Saved');
      if (body.video) AV.chosen.video = body.video;
      if (body.audio) AV.chosen.audio = body.audio;
      if (r.applied) {
        avKeep = r.revert_in; clearInterval(avTimer);
        avTimer = setInterval(() => { avKeep--; const t = $('#avT'); if (t) t.textContent = avKeep; if (avKeep <= 0) { clearInterval(avTimer); AV = null; render(); } }, 1000);
      }
      render();
    };
  };

  let ADB = null;
  R.system = () => {
    const s = S.settings;
    if (!ADB) api('/api/adblock', {}).then(r => { if (r.ok) { ADB = r; if (page === 'system') render(); } });
    const ips = SYS ? SYS.ips : [];
    return `<h1 class="ttl">System</h1>
      <div class="grid g2" style="align-items:start">
      <div class="c"><h4><span class="dot"></span>Launch mode</h4>
        <div class="seg" id="lmode"><button data-m="simulate" class="${s.launch_mode !== 'live' ? 'on' : ''}">Preview (simulate)</button><button data-m="live" class="${s.launch_mode === 'live' ? 'on' : ''}" ${SYS && !SYS.live_capable ? 'disabled' : ''}>Live</button></div>
        <p class="muted" style="font-size:13px;line-height:1.5">${s.launch_mode === 'live' ? '<b>Live:</b> apps really start on this PC. Streaming apps open in the kiosk browser, wrapped programs run full screen, installers run silently, and the remote\'s keys and volume go to Windows.' : '<b>Preview:</b> the TV shows a launch screen instead of starting anything, and installers wait. Use this while you set things up on a PC that isn\'t the media PC.'}</p>
        <label class="f">Kiosk browser for streaming apps</label>
        <select id="brw"><option value="">Automatic (${SYS && SYS.browsers[0] ? esc(SYS.browsers[0].name) : 'none found'})</option>${(SYS ? SYS.browsers : []).map(b => `<option value="${esc(b.path)}" ${b.path === s.browser_path ? 'selected' : ''}>${esc(b.name)} · ${esc(b.path)}</option>`).join('')}</select>
        <p class="muted" style="font-size:12px">Brave is preferred (built-in ad blocking). To add it to the media PC, run <span class="code" style="display:inline">tools\\install-browser.ps1</span>.</p></div>
      <div class="c" id="adbCard"><h4><span class="dot"></span>Ad blocking${tg((s.adblock || {}).on, 'data-do="adb" style="margin-left:auto"')}</h4>
        <p class="muted" style="font-size:13px;line-height:1.5">Blocks ad and tracking domains for everything on the media PC (browser, Windows apps and Android apps). It can't remove ads YouTube serves with the video; use SmartTube or ReVanced YouTube for those.</p>
        ${ADB ? ADB.engines.map(e => `<div class="row"><span class="ms">${ADB.engine === e.id ? 'radio_button_checked' : 'radio_button_unchecked'}</span><div class="mt"><b>${esc(e.name)} ${e.id === 'adguard' ? '<span class="tag">recommended</span>' : ''} ${e.installed ? `<span class="tag">${esc(e.version)}</span>` : ''}</b><small style="white-space:normal">${esc(e.about)}</small><small>${esc(e.repo)}</small></div>
          ${ADB.engine === e.id ? '<span class="muted" style="font-size:12px">In use</span>' : `<button class="btn ghost sm" data-do="adbeng" data-id="${e.id}">Use</button>`}
          <button class="btn ghost sm" data-do="adbinst" data-id="${e.id}" title="Download from the official GitHub release and check its checksum">${e.installed ? 'Update' : 'Install'}</button></div>`).join('') : '<p class="muted">Loading…</p>'}
        ${ADB && ADB.running && ADB.engine === 'adguard' ? '<p class="muted" style="font-size:12px">AdGuard Home\'s own page: http://127.0.0.1:3053 on the media PC.</p>' : ''}</div>
      <div class="c"><h4><span class="dot"></span>Configuration PIN</h4>
        <p class="muted" style="font-size:13px">${s.pin_is_default ? '<b>The PIN is still the default 0000.</b> Change it so others on your network can\'t change settings.' : s.pin_set ? 'A PIN protects this dashboard.' : 'No PIN: anyone on your network can change settings.'}</p>
        <div style="display:flex;gap:8px"><input id="newPin" inputmode="numeric" maxlength="8" placeholder="New PIN (4 to 8 digits)"><button class="btn" data-do="pin">Save</button></div>
        <div class="acts"><button class="btn ghost" data-do="nopin">Remove the PIN</button><button class="btn ghost" data-do="logout"><span class="ms">logout</span>Sign out</button></div></div>
      <div class="c"><h4><span class="dot"></span>Addresses</h4>
        ${['/', '/media', '/config', '/remote'].map(p => `<div class="row"><div class="mt"><b>${{ '/': 'Welcome', '/media': 'Media Dashboard', '/config': 'Configuration Dashboard', '/remote': 'Remote Dashboard' }[p]}</b>
          ${[location.origin, ...ips.map(ip => `http://${ip}:${SYS.port}`)].map(o => `<small>${esc(o + p)}</small>`).join('')}</div></div>`).join('')}</div>
      <div class="c"><h4><span class="dot"></span>Connected now</h4>${(SYS ? SYS.devices : []).map(d => `<div class="row"><span class="ms">${d.role === 'media' ? 'tv' : d.role === 'config' ? 'tune' : 'settings_remote'}</span><div class="mt"><b>${esc(d.name)}</b><small>${esc(d.role)} · ${esc(d.ip)} · since ${new Date(d.since * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></div></div>`).join('') || '<p class="muted">Nobody</p>'}
        <p class="muted" style="font-size:12px;margin-top:12px">Anything Media Player ${SYS ? esc(SYS.version) : ''} · ${SYS ? esc(SYS.platform) : ''}</p></div></div>`;
  };
  after.system = () => {
    $('#page').onclick = async e => {
      const m = e.target.closest('#lmode [data-m]');
      if (m) {
        if (m.dataset.m === 'live' && !confirm('Live mode starts programs on this PC when someone picks an app on the TV or a remote. Turn it on?')) return;
        await saveSettings({ launch_mode: m.dataset.m }); return reload();
      }
      const b = e.target.closest('[data-do]'); if (!b) return;
      if (b.dataset.do === 'adb') { const r = await api('/api/adblock/toggle', { on: !(S.settings.adblock || {}).on }); toast(r.ok ? r.message : r.error || 'Not changed', 6000); ADB = null; return reload(); }
      if (b.dataset.do === 'adbeng') { const r = await api('/api/adblock/engine', { engine: b.dataset.id }); toast(r.ok ? r.message : r.error || 'Not changed', 6000); ADB = null; return reload(); }
      if (b.dataset.do === 'adbinst') { b.disabled = true; b.textContent = 'Downloading…'; const r = await api('/api/adblock/install', { engine: b.dataset.id }); toast(r.ok ? `Installed ${r.version}` : r.error || 'Failed', 6000); ADB = null; return render(); }
      if (b.dataset.do === 'pin') { const r = await saveSettings({ pin: $('#newPin').value.trim() }, 'PIN changed'); if (r.ok) reload(); }
      if (b.dataset.do === 'nopin' && confirm('Remove the PIN? Anyone on your network could change settings.')) { await saveSettings({ pin: '' }, 'PIN removed'); reload(); }
      if (b.dataset.do === 'logout') { await api('/api/logout', {}); AMP.setToken(''); location.reload(); }
    };
    $('#brw').onchange = e => saveSettings({ browser_path: e.target.value });
  };

  // ------------------------------------------------------------------ data
  document.addEventListener('click', e => { const it = e.target.closest('[data-do="newsopen"]'); if (it) it.classList.toggle('open'); });
  function applyCfgTheme() {
    document.body.dataset.theme = S.settings.theme;
    const pref = localStorage.getItem('ampCfgDark');
    document.body.classList.toggle('dark', pref ? pref === '1' : matchMedia('(prefers-color-scheme: dark)').matches);
  }
  async function reload() {
    S = await api('/api/state');
    SYS = await api('/api/system');
    applyCfgTheme();
    render();
  }
  async function loadFeeds() {
    const [w, n] = await Promise.all([api('/api/weather'), api('/api/news?topic=TOP')]);
    WX = w; NEWS = n.items || [];
    if (['overview', 'feeds'].includes(page)) render();
  }
  async function boot() {
    const ses = await api('/api/session');
    S = await api('/api/state');
    applyCfgTheme();
    if (!ses.ok) return showLogin(S.settings.pin_is_default ? 'The PIN is 0000 until you change it on the System page.' : '');
    $('#login').hidden = true; $('#shell').hidden = false;
    await loadProfiles();
    if (PROF !== PROFS.active) S = await api('/api/state');
    $('#profSel').onchange = e => { setProf(e.target.value); toast('Now configuring ' + e.target.selectedOptions[0].textContent.replace(' (on the TV)', '')); };
    SYS = await api('/api/system');
    render();
    loadFeeds();
    api('/api/catalog').then(r => { CAT = r.items || []; if (page === 'store') render(); });
    if (!window.__ev) {
      window.__ev = 1;
      AMP.events('config', 'Configuration Dashboard', async m => {
        if (m.type === 'state' && !document.activeElement.matches('input,select,textarea')) { S = await api('/api/state'); if (!['shortcuts'].includes(page) && !wrapDraft && !profEdit) render(); }
        if (m.type === 'profile' || (m.type === 'state' && page === 'profiles' && !profEdit)) { await loadProfiles(); drawProfSel(); if (page === 'profiles' && !profEdit) render(); }
        if (m.type === 'devices' && SYS) { SYS.devices = m.devices; if (['system', 'overview'].includes(page)) render(); }
      });
    }
  }
  boot();
})();

/* Discover: a Home card for finding something to watch (JustWatch catalog, ratings from every source),
   with Home / New / Popular views, universal filters and sorting, and a title page with trailers. */
(() => {
  const M = window.AMPM, { esc, api, toast } = AMP;
  const $ = (s, r = document) => r.querySelector(s);
  const SRC = [['jw', 'JustWatch'], ['rt', 'Rotten Tomatoes'], ['mc', 'Metacritic'], ['imdb', 'IMDb'], ['all', 'All Sources']];
  const VIEWS = [['home', 'Home'], ['new', 'New'], ['popular', 'Popular']];
  const TYPES = [['', 'Movies & shows'], ['movie', 'Movies'], ['show', 'Shows']];
  const SORTS = [['', 'Popular'], ['trending', 'Trending'], ['score', 'Top rated'], ['newest', 'Newest'], ['az', 'A to Z']];
  const GENRES = [['', 'All genres'], ['act', 'Action'], ['cmy', 'Comedy'], ['drm', 'Drama'], ['crm', 'Crime'], ['trl', 'Thriller'], ['hrr', 'Horror'], ['scf', 'Sci-fi'], ['fnt', 'Fantasy'], ['rma', 'Romance'], ['ani', 'Animation'], ['fml', 'Family'], ['doc', 'Documentary'], ['rly', 'Reality']];
  const saved = JSON.parse(localStorage.getItem('ampDiscover') || '{}');
  const D = { view: saved.view || 'home', src: saved.src || 'jw', f: Object.assign({ type: '', genre: '', app: '', sort: '' }, saved.f || {}), page: 1, data: {}, busy: {}, title: null };
  const persist = () => { localStorage.setItem('ampDiscover', JSON.stringify({ view: D.view, src: D.src, f: D.f })); if (!M.mirror) api('/api/status', { disc: `${D.view}|${D.src}|${D.f.type}|${D.f.genre}|${D.f.app}|${D.f.sort}` }).catch(() => {}); };
  const qkey = () => new URLSearchParams({ view: D.view, src: D.src, ...Object.fromEntries(Object.entries(D.f).filter(([, v]) => v)), page: D.page }).toString();
  const apps = () => (M.S.apps || []).filter(a => !a.hidden && a.type !== 'store');
  const appName = id => (M.S.apps.find(a => a.id === id) || {}).name || id;

  // ------------------------------------------------------------------ data
  async function load(force) {
    const k = qkey();
    if ((D.data[k] && !force) || D.busy[k]) return;
    D.busy[k] = true;
    const r = await api('/api/discover?' + k).catch(() => ({ ok: false, error: 'Offline' }));
    D.busy[k] = false;
    const old = D.data[k];
    if (r.ok && old && old.version === r.version) return;   // nothing changed: leave the card alone
    D.data[k] = r;
    if (k === qkey()) paint();
  }
  setInterval(() => { if (M.page === 'home' && $('[data-slot="discover"]')) load(true); }, 30 * 60 * 1000);   // refresh sparingly

  // ------------------------------------------------------------------ card
  const chip = (k, act, label, on, extra = '') => `<button class="dsc-b${on ? ' on' : ''}" tabindex="0" data-f data-k="${k}" data-act="${act}" ${extra}>${label}</button>`;
  function badge(s) {
    const v = s && { jw: s.jw, rt: s.rt, mc: s.mc, imdb: s.imdb, all: s.all }[D.src];
    if (v == null) return '';
    const txt = { jw: `JW ${v}`, rt: `${v}%`, mc: `${v}`, imdb: `★ ${v}`, all: `${v}` }[D.src];
    return `<span class="dsc-sc ${D.src}${D.src === 'rt' && v < 60 ? ' rotten' : ''}${D.src === 'mc' ? (v >= 61 ? ' good' : v >= 40 ? ' mid' : ' bad') : ''}">${txt}</span>`;
  }
  function tile(t, k, rank) {
    return `<div class="dst" tabindex="0" data-f data-k="${k}" data-act="dstitle:${esc(t.id)}" title="${esc(t.title)}">
      <div class="dsp"${t.poster ? ` style="background-image:url('${esc(t.poster)}')"` : ''}>${t.poster ? '' : `<span>${esc(t.title)}</span>`}
        ${badge(t.scores)}${t.season ? `<span class="dsc-se">S${t.season}</span>` : ''}${t.theaters ? '<span class="dsc-th">In theaters</span>' : ''}</div>
      ${rank ? `<b class="dsr">${rank}</b>` : ''}
      <div class="dsn">${esc(t.title)}</div><div class="dsm">${t.tag ? esc(appName(t.tag)) : (t.apps || []).slice(0, 2).map(appName).map(esc).join(' · ') || (t.year || '')}</div></div>`;
  }
  function body() {
    const r = D.data[qkey()];
    if (!r) { load(); return '<div class="dsc-msg"><span class="ms spin">progress_activity</span>Loading…</div>'; }
    if (!r.ok) return `<div class="dsc-msg"><span class="ms">cloud_off</span>${esc(r.error || 'Discover is unavailable')}</div>`;
    if (D.src === 'mc' && !r.mc_key) return '<div class="dsc-msg"><span class="ms">key</span>Metacritic scores need a free OMDb key: add one in Configuration, Weather &amp; News.</div>';
    if (D.view === 'home') return (r.rows || []).map((row, ri) => `<div class="dsc-row"><h5>${esc(row.title)}</h5>
      <div class="dsc-car">${row.items.map((t, i) => tile(t, `ds-${ri}-${i}`, row.kind === 'top' ? i + 1 : 0)).join('')}</div></div>`).join('') || '<div class="dsc-msg">Nothing matches these filters.</div>';
    if (D.view === 'new') return (r.groups || []).map((g, gi) => `<div class="dsc-row"><h5>${esc(g.label)}<small>${g.items.length} new</small></h5>
      <div class="dsc-car">${g.items.map((t, i) => tile(t, `dn-${gi}-${i}`)).join('')}</div></div>`).join('') || '<div class="dsc-msg">Nothing new on your apps with these filters.</div>';
    return `<div class="dsc-grid">${(r.items || []).map((t, i) => tile(t, `dp-${i}`)).join('')}
      ${r.more ? `<div class="dst more" tabindex="0" data-f data-k="dp-more" data-act="dsmore"><div class="dsp"><span><span class="ms">expand_more</span>More</span></div></div>` : ''}</div>`;
  }
  function cycle(list, v) { const i = list.findIndex(x => x[0] === v); return list[(i + 1) % list.length][0]; }
  function label(list, v) { return (list.find(x => x[0] === v) || list[0])[1]; }
  M.CARD.discover = () => {
    const srcName = label(SRC, D.src);
    const svc = apps().filter(a => a.type !== 'wrapped' || /tv|video|plex|jellyfin|emby/i.test(a.name)).slice(0, 8);
    return `<h4><span class="ms">explore</span>Discover<small>${esc(srcName)} · ${esc(label(VIEWS, D.view))}</small></h4>
      <div class="dsc-h">
        ${chip('ds-src', 'dssrc', `<span class="ms">swap_horiz</span>Source: <b>${esc(srcName)}</b>`, false, 'style="font-weight:500"')}
        <span class="dsc-sep"></span>
        ${VIEWS.map(([v, n]) => chip('ds-v-' + v, 'dsview:' + v, n, D.view === v)).join('')}
        <span class="sp"></span>
        ${SRC.map(([s, n]) => chip('ds-s-' + s, 'dssrcset:' + s, n, D.src === s, 'data-src="' + s + '"')).join('')}
      </div>
      <div class="dsc-f">
        ${chip('ds-ft', 'dsf:type', `<span class="ms">movie</span>${label(TYPES, D.f.type)}`, !!D.f.type)}
        ${chip('ds-fg', 'dsf:genre', `<span class="ms">theater_comedy</span>${label(GENRES, D.f.genre)}`, !!D.f.genre)}
        ${D.view !== 'home' ? chip('ds-fs', 'dsf:sort', `<span class="ms">sort</span>${label(SORTS, D.f.sort)}`, !!D.f.sort) : ''}
        <span class="dsc-sep"></span>
        ${chip('ds-fa-', 'dsapp:', 'All apps', !D.f.app)}
        ${svc.map(a => chip('ds-fa-' + a.id, 'dsapp:' + a.id, esc(a.name), D.f.app === a.id)).join('')}
      </div>
      <div class="dsb">${body()}</div>`;
  };
  function paint() {
    const slot = $('[data-slot="discover"]'); if (!slot) return;
    const k = M.cur() && slot.contains(M.cur()) ? M.cur().dataset.k : null;
    const html = M.CARD.discover();
    slot.innerHTML = html.replace(/^\s*<h4>/, '<h4 class="ch" tabindex="0" data-f data-k="cardh-discover" data-act="cardsel:discover">');
    if (k) { const el = $(`[data-k="${CSS.escape(k)}"]`) || $('[data-k="ds-v-' + D.view + '"]'); if (el) M.setCur(el, true); }
  }
  function changed() { D.page = 1; persist(); paint(); load(); }

  Object.assign(M.acts, {
    dssrc: () => { D.src = cycle(SRC, D.src); changed(); },
    dssrcset: s => { D.src = s; changed(); },
    dsview: v => { D.view = v; if (v === 'home' && D.f.sort) D.f.sort = ''; changed(); },
    dsapp: a => { D.f.app = a || ''; changed(); },
    dsf: which => { const L = { type: TYPES, genre: GENRES, sort: SORTS }[which]; D.f[which] = cycle(L, D.f[which]); changed(); },
    dsmore: () => { D.page = Math.min(3, D.page + 1); persist(); load(); },
    dstitle: id => openTitle(id),
    dswatch: (aid, i) => watch(aid, +i),
    dstrailer: i => trailer(+i),
    dsclose: () => closeTitle(),
  });

  // ------------------------------------------------------------------ title page
  let box = null, lastK = null;
  function ensureBox() {
    if (box) return box;
    box = document.createElement('div'); box.id = 'dscT'; box.hidden = true; box.className = 'dsc-t';
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box) closeTitle(); });   // a click beside the card closes it
    M.overlays.push(() => !box.hidden);
    M.closers.push(() => { if (!box.hidden) { box.hidden = true; box.innerHTML = ''; D.title = null; } });
    return box;
  }
  const RT = { imdb: ['IMDb', v => `${v}<small>/10</small>`], rt: ['Rotten Tomatoes', v => `${v}%`], mc: ['Metacritic', v => `${v}<small>/100</small>`], tmdb: ['TMDB', v => `${v}<small>/10</small>`], jw: ['JustWatch', v => `${v}%`] };
  async function openTitle(id) {
    lastK = M.cur() && M.cur().dataset.k;
    const b = ensureBox();
    b.hidden = false;
    b.innerHTML = '<div class="dsc-card"><div class="dsc-msg big"><span class="ms spin">progress_activity</span>Loading…</div></div>';
    M.overlay('dsc:' + id);
    const t = await api('/api/discover/title?id=' + encodeURIComponent(id)).catch(() => ({ ok: false }));
    if (b.hidden) return;
    if (!t.ok) { b.innerHTML = `<div class="dsc-card"><div class="dsc-msg big"><span class="ms">cloud_off</span>${esc(t.error || 'Couldn\'t load this title')}<br><button class="btn" tabindex="0" data-f data-k="dsc-x" data-act="dsclose">Back</button></div></div>`; return M.setCur($('[data-k="dsc-x"]', b)); }
    D.title = t;
    const s = t.scores || {};
    const ratings = Object.entries(RT).map(([k, [n, f]]) => `<div class="dsc-rt ${k}${s[k] == null ? ' na' : ''}"><b>${s[k] == null ? '–' : f(s[k])}</b><small>${n}${k === 'rt' && s.fresh ? ' · Certified Fresh' : ''}${k === 'mc' && s[k] == null && !t.has_mc_key ? ' · needs OMDb key' : ''}</small></div>`).join('');
    const meta = [t.year, t.type === 'show' ? 'Series' : 'Movie', t.runtime ? `${t.runtime} min` : '', t.rating, (t.genres || []).slice(0, 3).map(g => (GENRES.find(x => x[0] === g) || [, g])[1]).join(', ')].filter(Boolean).map(esc).join(' · ');
    const watchBtns = (t.watch || []).map((w, i) => `<button class="btn dsc-w" tabindex="0" data-f data-k="dsc-w-${i}" data-act="dswatch:${esc(w.app)}:${i}"><span class="ms">${/BUY|RENT/.test(w.how) ? 'shopping_bag' : 'play_arrow'}</span>${/BUY|RENT/.test(w.how) ? 'Rent or buy on' : 'Watch on'} ${esc(appName(w.app))}</button>`).join('');
    const noWatch = t.theaters ? '<div class="dsc-note"><span class="ms">theaters</span>Only in theaters right now</div>'
      : !(t.watch || []).length ? `<div class="dsc-note"><span class="ms">info</span>${t.elsewhere && t.elsewhere.length ? 'Not on your apps. Available on ' + t.elsewhere.map(esc).join(', ') : 'Not streaming right now'}</div>` : '';
    b.innerHTML = `<div class="dsc-card"><button class="dsc-xc" tabindex="0" data-f data-k="dsc-xc" data-act="dsclose" title="Close"><span class="ms">close</span></button><div class="dsc-bg"${t.backdrop ? ` style="background-image:url('${esc(t.backdrop)}')"` : ''}></div>
      <div class="dsc-in">
        <div class="dsc-po"${t.poster ? ` style="background-image:url('${esc(t.poster)}')"` : ''}></div>
        <div class="dsc-tx">
          <h2>${esc(t.title)}</h2><div class="dsc-meta">${meta}</div>
          <p>${esc(t.synopsis || '')}</p>
          ${t.awards && t.awards !== 'N/A' ? `<div class="dsc-meta"><span class="ms">emoji_events</span>${esc(t.awards)}</div>` : ''}
          <div class="dsc-rts">${ratings}</div>
          <div class="dsc-acts">${watchBtns}${noWatch}</div>
          ${(t.trailers || []).length ? `<h5>Trailers</h5><div class="dsc-trs">${t.trailers.map((v, i) => `<div class="dsc-tr" tabindex="0" data-f data-k="dsc-tr-${i}" data-act="dstrailer:${i}"><div class="dsc-trp" style="background-image:url('https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg')"><span class="ms">play_circle</span></div><small>${esc(v.name)}</small></div>`).join('')}</div>` : ''}
          <button class="btn ghost dsc-x" tabindex="0" data-f data-k="dsc-x" data-act="dsclose"><span class="ms">arrow_back</span>Back</button>
        </div></div><div class="dsc-play" hidden></div></div>`;
    M.setCur($('[data-k="dsc-w-0"]', b) || $('[data-k="dsc-tr-0"]', b) || $('[data-k="dsc-x"]', b));
  }
  function closeTitle() {
    if (!box || box.hidden) return;
    const pl = $('.dsc-play', box);
    if (pl && !pl.hidden) { pl.hidden = true; pl.innerHTML = ''; M.overlay('dsc:' + D.title.id); return M.setCur($('[data-k="dsc-tr-0"]', box) || $('[data-k="dsc-x"]', box)); }
    M.closeOverlays(); M.overlay('');
    if (lastK) M.restoreFocus(lastK);
  }
  async function watch(aid, i) {
    const w = (D.title.watch || [])[i];
    const r = await api('/api/launch', { id: aid, url: w && w.url });
    if (!r.ok) return toast(r.error || 'Couldn\'t open it');
  }
  async function trailer(i) {
    const v = (D.title.trailers || [])[i]; if (!v) return;
    const r = await api('/api/discover/trailer', { id: v.id, title: D.title.title }).catch(() => ({ mode: 'inline' }));
    if (r.mode === 'app') return toast(r.message || 'Playing in the YouTube app');
    const pl = $('.dsc-play', box);
    pl.hidden = false;
    pl.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; fullscreen" referrerpolicy="strict-origin-when-cross-origin"></iframe><div class="dsc-ph">Press Back to stop the trailer</div>`;
    M.overlay('dsct:' + D.title.id + ':' + i);
  }
  // Back closes the trailer, then the title page
  M.keys.push(action => { if (box && !box.hidden && (action === 'back')) { closeTitle(); return true; } return false; });

  // Remote preview: follow the TV
  M.mirrorOv = M.mirrorOv || [];
  M.mirrorOv.push(ov => { if (ov.startsWith('dsc:')) { openTitle(ov.slice(4)); return true; } if (ov.startsWith('dsct:')) { return true; } return false; });
  M.mirrorStatus = M.mirrorStatus || [];
  M.mirrorStatus.push(st => {
    if (!st.disc) return;
    const [view, src, type, genre, app, sort] = st.disc.split('|');
    if (view === D.view && src === D.src && type === D.f.type && genre === D.f.genre && app === D.f.app && sort === D.f.sort) return;
    Object.assign(D, { view, src }); Object.assign(D.f, { type, genre, app, sort }); paint(); load();
  });
})();

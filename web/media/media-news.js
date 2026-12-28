/* News page, ported from the Tigua dashboard: breaking hero with ticker, video reports,
   category story grid with Saved, local column, Recent/Today/This week/Pick a date, source filter,
   and the reader pop-up (the dashboard never leaves itself). */
(() => {
  const M = window.AMPM, { esc, ago, api, toast } = AMP;
  const $ = s => document.querySelector(s);
  let NX = null, loading = false, newsCat = 'top', newsWhen = 'recent', newsDay = null, vidFilter = 'all';
  let heroI = 0, heroTimer = null;
  let SAVED = JSON.parse(localStorage.getItem('ampSaved') || '[]');
  const NCI = { top: 'local_fire_department', local: 'location_on', regional: 'map', world: 'public', nation: 'flag', business: 'business_center', finance: 'monitoring', tech: 'memory', science: 'science', health: 'health_and_safety', sports: 'sports_football', ent: 'theaters', saved: 'bookmark' };

  const off = () => new Set(M.S.settings.news.sources_off || []);
  const blocked = i => (M.S.settings.news.block || []).some(b => b && (i.title + ' ' + i.source).toLowerCase().includes(b.toLowerCase()));
  const ok = i => !off().has(i.source) && !blocked(i);
  function whenOk(i) {
    const t = i.ts * 1000, now = new Date();
    if (newsWhen === 'today') return new Date(t).toDateString() === now.toDateString();
    if (newsWhen === 'week') return Date.now() - t < 7 * 864e5;
    if (newsWhen === 'day') return new Date(t).toLocaleDateString('en-CA') === newsDay;
    return true;
  }
  const catItems = k => k === 'saved' ? SAVED : ((NX.cats[k] || {}).items || []).filter(ok);
  const allItems = () => Object.values(NX.cats).flatMap(c => c.items);
  const sources = () => [...new Set(allItems().map(i => i.source).filter(Boolean))].sort();
  let LIST = {};  // what each data-act index refers to

  async function load(force) {
    if (loading) return;
    loading = true;
    const r = await api('/api/newsx').catch(() => null);
    loading = false;
    if (r && r.ok) { NX = r; if (M.page === 'news' && !M.anyOverlay()) M.render(); }
  }
  setInterval(() => load(true), 15 * 60 * 1000);

  M.PAGE.news = () => {
    clearInterval(heroTimer);
    if (!NX) { load(); return '<div class="empty" style="padding:4rem">Loading news…</div>'; }
    LIST = {};
    const cats = ['top', 'local', 'regional', 'world', 'nation', 'business', 'finance', 'tech', 'science', 'health', 'sports', 'ent'].filter(k => NX.cats[k] && NX.cats[k].items.length);
    if (SAVED.length) cats.push('saved');
    if (!cats.includes(newsCat)) newsCat = 'top';
    const tot = Object.values(NX.cats).reduce((s, c) => s + c.items.filter(ok).length, 0);
    const whenChips = [['recent', 'Recent', 'schedule'], ['today', 'Today', 'today'], ['week', 'This week', 'date_range']]
      .map(([k, l, ic]) => `<button class="fch${newsWhen === k ? ' on' : ''}" tabindex="0" data-f data-k="nw-${k}" data-act="nwhen:${k}"><span class="ms">${ic}</span>${l}</button>`).join('') +
      `<button class="fch${newsWhen === 'day' ? ' on' : ''}" tabindex="0" data-f data-k="nw-day" data-act="npick"><span class="ms">event</span>${newsWhen === 'day' ? new Date(newsDay + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'Pick a date'}</button>
       <button class="fch" tabindex="0" data-f data-k="nw-src" data-act="nsrc"><span class="ms">tune</span>Sources</button>`;
    // breaking hero
    const top = catItems('top').slice(0, 8);
    const T = [...top.filter(i => i.img), ...top.filter(i => !i.img)].slice(0, 6);
    LIST.hero = T;
    if (heroI >= T.length) heroI = 0;
    const tl = catItems('top').slice(0, 12);
    LIST.tick = tl;
    // video reports
    const V = (NX.videos || []).filter(v => !off().has(v.channel) && (vidFilter === 'all' || v.scope === vidFilter));
    LIST.vid = V;
    const brk = v => /breaking|live|update|developing|urgent/i.test(v.title) || Date.now() - v.ts * 1000 < 3 * 36e5;
    // stories
    const list = catItems(newsCat).filter(whenOk);
    LIST.cat = list;
    const lc = catItems('local').filter(whenOk);
    LIST.loc = lc;
    return `<div class="npg">
      <div class="nhd an"><div><h1 class="ttl" style="margin:0">News <em class="s">today</em></h1><div class="ttls">${tot} stories from ${sources().length - off().size} sources · updated ${ago(NX.taken)}</div></div>
        <div class="nwhen">${whenChips}</div></div>
      <div class="c hero nbh an" data-sec="news.breaking" style="--i:1" tabindex="0" data-f data-k="n-hero" data-act="nread:hero:-1">
        <div class="glow"></div><div class="nbimg">${T[heroI] && T[heroI].img ? `<img src="${esc(T[heroI].img)}" alt="">` : ''}</div>
        <div class="nbt"><span class="brk"><i></i>Breaking</span><h3>${esc(T[heroI] ? T[heroI].title : '')}</h3><small>${T[heroI] ? esc(T[heroI].source) + ' · ' + ago(T[heroI].ts) : ''}</small>
        <div class="nbd">${T.map((_, j) => `<i class="${j === heroI ? 'on' : ''}"></i>`).join('')}</div></div>
        <div class="tick"><div class="tk">${[...tl, ...tl].map(i => `<span><b>${esc(i.source)}</b>${esc(i.title)}</span>`).join('')}</div></div></div>
      <div class="c nvc an" data-sec="news.videos" style="--i:2"><h4><span class="dot"></span>Video reports<span class="lvb"><i></i>Breaking</span>
        <span class="vfil">${[['all', 'All'], ['local', 'Local'], ['national', 'National'], ['global', 'Global']].map(([k, l]) => `<button class="fch${vidFilter === k ? ' on' : ''}" tabindex="0" data-f data-k="vf-${k}" data-act="nvf:${k}">${l}</button>`).join('')}</span></h4>
        ${!V.length ? '<div class="empty">No videos from your sources.</div>' : `<div class="vbox">
          <div class="vmain" tabindex="0" data-f data-k="v-0" data-act="nvid:0"><img src="https://i.ytimg.com/vi/${esc(V[0].id)}/hqdefault.jpg" alt=""><span class="vpl"><span class="ms f">play_arrow</span></span>${brk(V[0]) ? '<span class="vbk">BREAKING</span>' : ''}
            <div class="vcap"><b>${esc(V[0].title)}</b><small>${esc(V[0].channel)} · ${ago(V[0].ts)}</small></div></div>
          <div class="vlist">${V.slice(1, 12).map((v, j) => `<div class="vr" tabindex="0" data-f data-k="v-${j + 1}" data-act="nvid:${j + 1}"><div class="vt"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" loading="lazy" alt="">${brk(v) ? '<i></i>' : ''}</div><div><b>${esc(v.title)}</b><small>${esc(v.channel)} · ${ago(v.ts)}</small></div></div>`).join('')}</div></div>`}</div>
      <div class="c nst an" data-sec="news.stories" style="--i:3"><div class="ntabs">${cats.map(k => { const n = catItems(k).filter(whenOk).length, lab = k === 'saved' ? 'Saved' : NX.cats[k].label.split(' · ')[0];
          return `<button class="fch${k === newsCat ? ' on' : ''}" tabindex="0" data-f data-k="nc-${k}" data-act="ncat:${k}"><span class="ms">${NCI[k]}</span>${esc(lab)}<b>${n}</b></button>`; }).join('')}</div>
        <div class="sgrid">${list.length ? list.map((i, j) => `<div class="nc" tabindex="0" data-f data-k="s-${esc(newsCat)}-${j}" data-act="nread:cat:${j}">
          <div class="ncimg${i.img ? '' : ' noimg'}">${i.img ? `<img src="${esc(i.img)}" loading="lazy" alt="" onerror="this.parentElement.classList.add('noimg');this.remove()">` : ''}<span class="ms">${NCI[newsCat] || 'newspaper'}</span><span class="ncs">${esc(i.source)}</span>${SAVED.some(s => s.link === i.link) ? '<span class="ncb"><span class="ms f">bookmark</span></span>' : ''}</div>
          <b>${esc(i.title)}</b><small>${ago(i.ts)}</small></div>`).join('') : `<div class="empty">No ${newsCat === 'saved' ? 'saved' : ''} stories for this time.</div>`}</div></div>
      <div class="c nlc an" data-sec="news.local" style="--i:4"><h4><span class="dot"></span>${esc((NX.cats.local || { label: 'Local' }).label)}<small>${lc.length} stories</small></h4>
        <div class="llist">${lc.length ? lc.map((i, j) => `<div class="lr" tabindex="0" data-f data-k="l-${j}" data-act="nread:loc:${j}">${i.img ? `<img src="${esc(i.img)}" loading="lazy" alt="">` : '<span class="lri"><span class="ms">location_on</span></span>'}<div><b>${esc(i.title)}</b><small>${esc(i.source)} · ${ago(i.ts)}</small></div></div>`).join('')
          : `<div class="empty">${M.S.settings.location.name || M.S.settings.news.local_query ? 'No local stories for this time.' : 'Set your town in Configuration > Weather &amp; News.'}</div>`}</div></div>
    </div>`;
  };

  M.after.news = () => {
    clearInterval(heroTimer);
    heroTimer = setInterval(() => {
      if (M.page !== 'news') return clearInterval(heroTimer);
      if (M.anyOverlay()) return;
      const T = LIST.hero || [];
      if (T.length < 2) return;
      heroI = (heroI + 1) % T.length;
      const h = $('.nbh');
      if (!h) return;
      const i = T[heroI];
      h.querySelector('.nbimg').innerHTML = i.img ? `<img src="${esc(i.img)}" alt="">` : '';
      h.querySelector('h3').textContent = i.title;
      h.querySelector('small').textContent = `${i.source} · ${ago(i.ts)}`;
      h.querySelectorAll('.nbd i').forEach((d, k) => d.classList.toggle('on', k === heroI));
    }, 8000);
  };

  // ---------------------------------------------------------------- actions
  const keep = k => { M.render(); const el = document.querySelector(`[data-k="${k}"]`); if (el) M.setCur(el, true); };
  M.acts.nwhen = x => { newsWhen = x; keep('nw-' + x); };
  M.acts.ncat = x => { newsCat = x; keep('nc-' + x); };
  M.acts.nvf = x => { vidFilter = x; keep('vf-' + x); };
  M.acts.npick = () => {
    const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() - i * 864e5); return d.toLocaleDateString('en-CA'); });
    openModal(`<div class="src">News</div><h2>Pick a date</h2><div class="chips">${days.map((d, i) => `<button class="fch${d === newsDay && newsWhen === 'day' ? ' on' : ''}" tabindex="0" data-f data-k="pd-${d}" data-act="nday:${d}">${i === 0 ? 'Today' : i === 1 ? 'Yesterday' : new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</button>`).join('')}</div>
      <div style="margin-top:1rem"><button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button></div>`);
  };
  M.acts.nday = d => { newsDay = d; newsWhen = 'day'; M.closeOverlays(); keep('nw-day'); };
  M.acts.nsrc = () => {
    const o = off();
    openModal(`<div class="src">News</div><h2>Sources</h2><p>Turn off sources you don't want on the News page.</p>
      <div class="chips">${[...sources(), ...new Set((NX.videos || []).map(v => v.channel))].map(s => `<button class="fch${o.has(s) ? '' : ' on'}" tabindex="0" data-f data-k="src-${esc(s)}" data-act="nsrct:${encodeURIComponent(s)}">${esc(s)}</button>`).join('')}</div>
      <div style="margin-top:1rem"><button class="btn" tabindex="0" data-f data-k="m-close" data-act="close">Done</button></div>`);
  };
  M.acts.nsrct = async x => {
    const s = decodeURIComponent(x), list = new Set(M.S.settings.news.sources_off || []);
    list.has(s) ? list.delete(s) : list.add(s);
    M.S.settings.news.sources_off = [...list];
    const el = M.cur(); if (el) el.classList.toggle('on', !list.has(s));
    await api('/api/layout', { news_sources_off: [...list] });
  };
  M.acts.nvid = j => {
    const v = (LIST.vid || [])[+j];
    if (!v) return;
    openModal(`<div class="src">${esc(v.channel)} · ${ago(v.ts)}</div><h2 style="font-size:1.6rem">${esc(v.title)}</h2>
      <div class="vframe"><iframe src="https://www.youtube-nocookie.com/embed/${esc(v.id)}?autoplay=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; fullscreen" sandbox="allow-scripts allow-same-origin allow-presentation" referrerpolicy="strict-origin"></iframe></div>
      <div style="margin-top:1rem"><button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button></div>`, true);
  };

  // ---------------------------------------------------------------- reader
  let readList = [], readIdx = 0, readSeq = 0;
  M.acts.nread = (list, j) => {
    readList = list === 'hero' ? LIST.hero : list === 'cat' ? LIST.cat : list === 'loc' ? LIST.loc : list === 'saved' ? SAVED : [];
    readIdx = list === 'hero' ? heroI : +j;
    openStory();
  };
  M.acts.nnext = d => { readIdx = Math.max(0, Math.min(readList.length - 1, readIdx + (+d))); openStory(); };
  M.acts.nsave = () => {
    const i = readList[readIdx]; if (!i) return;
    const k = SAVED.findIndex(s => s.link === i.link);
    if (k >= 0) SAVED.splice(k, 1); else SAVED.unshift(i);
    localStorage.setItem('ampSaved', JSON.stringify(SAVED.slice(0, 100)));
    toast(k >= 0 ? 'Removed from saved' : 'Saved for later');
    const b = document.querySelector('[data-k="m-save"]'); if (b) b.innerHTML = `<span class="ms${k >= 0 ? '' : ' f'}">bookmark</span>${k >= 0 ? 'Save' : 'Saved'}`;
  };
  function openStory() {
    const i = readList[readIdx];
    if (!i) return;
    const seq = ++readSeq;
    const saved = SAVED.some(s => s.link === i.link);
    const btns = `<div class="rbtns"><button class="btn ghost" tabindex="0" data-f data-k="m-prev" data-act="nnext:-1"><span class="ms">chevron_left</span>Previous</button>
      <button class="btn" tabindex="0" data-f data-k="m-next" data-act="nnext:1">Next<span class="ms">chevron_right</span></button>
      <button class="btn ghost" tabindex="0" data-f data-k="m-save" data-act="nsave"><span class="ms${saved ? ' f' : ''}">bookmark</span>${saved ? 'Saved' : 'Save'}</button>
      <button class="btn ghost" tabindex="0" data-f data-k="m-close" data-act="close">Close</button></div>`;
    openModal(`<div class="src">${esc(i.source)} · ${ago(i.ts)}</div><h2>${esc(i.title)}</h2>${btns}
      <div class="rbody">${i.img ? `<img class="rimg" src="${esc(i.img)}" alt="">` : ''}<div class="nldm"><i></i>Loading the full article…</div></div>`, false, 'm-next');
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 26000);
    fetch('/api/reader?u=' + encodeURIComponent(i.link), { signal: ac.signal }).then(r => r.json()).catch(() => null).then(a => {
      clearTimeout(tm);
      if (seq !== readSeq) return;
      const body = document.querySelector('.rbody'); if (!body) return;
      if (a && a.ok && a.blocks && a.blocks.length) {
        const img = a.image || i.img;
        body.innerHTML = `${a.byline ? `<div class="rby">${esc(a.byline)} · ${esc(a.site || '')}</div>` : ''}${img && !a.blocks.some(b => b.t === 'img' && b.s === img) ? `<img class="rimg" src="${esc(img)}" alt="">` : ''}` +
          a.blocks.map(b => b.t === 'img' ? `<img class="rimg" src="${esc(b.s)}" alt="" onerror="this.remove()">` : b.t === 'h3' ? `<h3>${esc(b.x)}</h3>` : b.t === 'li' ? `<p class="li">• ${esc(b.x)}</p>` : b.t === 'blockquote' ? `<blockquote>${esc(b.x)}</blockquote>` : b.t === 'figcaption' ? `<p class="cap">${esc(b.x)}</p>` : `<p>${esc(b.x)}</p>`).join('');
      } else {
        const img = (a && a.image) || i.img, desc = (a && a.desc) || i.summary;
        body.innerHTML = `${img ? `<img class="rimg" src="${esc(img)}" alt="">` : ''}${desc ? `<p>${esc(desc)}</p>` : ''}<div class="note">Full article isn't available here${a && a.why ? ' (' + esc(a.why) + ')' : ''}. The dashboard never leaves itself to open a website.</div>`;
      }
    });
  }
  /* the reader scrolls with Up/Down when a button row is selected */
  M.keys.push((action) => {
    if (document.getElementById('modal').hidden) return false;
    const body = document.querySelector('.rbody');
    if (!body || !['up', 'down'].includes(action)) return false;
    const card = document.getElementById('mCard');
    card.scrollBy({ top: action === 'down' ? card.clientHeight * 0.6 : -card.clientHeight * 0.6, behavior: 'smooth' });
    return true;
  });

  function openModal(html, wide, focusK) {
    const c = document.getElementById('mCard');
    c.innerHTML = html;
    c.classList.toggle('wide', !!wide);
    c.scrollTop = 0;
    document.getElementById('modal').hidden = false;
    M.setCur(c.querySelector(focusK ? `[data-k="${focusK}"]` : '[data-f]'), true);
  }
  M.closers.push(() => { const f = document.querySelector('#mCard iframe'); if (f) f.src = 'about:blank'; document.getElementById('mCard').classList.remove('wide'); });
  M.newsLoad = load;
})();

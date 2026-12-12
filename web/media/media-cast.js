/* Casting: a phone asks, the TV accepts, and the cast takes over the screen until it ends or is stopped. */
(() => {
  const M = window.AMPM, { esc, api, toast } = AMP;
  const $ = (s, r = document) => r.querySelector(s);
  let ask = null, player = null, shownAsk = null, shownCast = null, before = null, tick = null;

  function els() {
    if (ask) return;
    ask = document.createElement('div'); ask.id = 'castAsk'; ask.className = 'cast-ask'; ask.hidden = true;
    player = document.createElement('div'); player.id = 'castPlayer'; player.className = 'cast-pl'; player.hidden = true;
    document.body.append(player, ask);
    M.overlays.push(() => !ask.hidden);
    M.closers.push(() => { if (!ask.hidden && shownAsk) { api('/api/cast/answer', { id: shownAsk, accept: false }); } });
  }
  const KIND = { youtube: ['smart_display', 'a YouTube video'], video: ['movie', 'a video'], audio: ['music_note', 'music'], image: ['image', 'a photo'] };

  function showAsk(c) {
    els();
    if (shownAsk === c.id) return;
    shownAsk = c.id;
    before = M.cur() && M.cur().dataset.k;
    const [ic, what] = KIND[c.kind] || ['cast', 'something'];
    ask.innerHTML = `<div class="cast-card">
      <div class="cast-ic"><span class="ms f">cast</span></div>
      <h3>${esc(c.from)} wants to cast ${what}</h3>
      <div class="cast-what">${c.kind === 'youtube' ? `<img src="https://i.ytimg.com/vi/${esc(c.video)}/mqdefault.jpg" alt="">` : `<span class="ms">${ic}</span>`}<b>${esc(c.title)}</b></div>
      <div class="cast-btns"><button class="btn" tabindex="0" data-f data-k="cast-yes" data-act="castans:1"><span class="ms">check</span>Accept</button>
        <button class="btn ghost" tabindex="0" data-f data-k="cast-no" data-act="castans:0"><span class="ms">close</span>Decline</button></div>
      <div class="cast-t"><i style="animation-duration:${Math.max(1, (c.expires - Date.now() / 1000))}s"></i></div></div>`;
    ask.hidden = false;
    M.setCur($('[data-k="cast-yes"]'));
  }
  function hideAsk() {
    if (!ask || ask.hidden) return;
    ask.hidden = true; ask.innerHTML = ''; shownAsk = null;
    if (!shownCast && before) M.restoreFocus(before);
  }
  function showCast(c) {
    els();
    if (shownCast === c.id + (c.mode || '')) return;
    shownCast = c.id + (c.mode || '');
    if (c.mode === 'app') { player.hidden = true; player.innerHTML = ''; return; }   // playing in the default YouTube app
    let inner = '';
    if (M.mirror) inner = `<div class="cast-au"><span class="ms f">cast</span><b>${esc(c.title)}</b><small>Casting on the TV</small></div>`;   // the Remote preview doesn't play it
    else if (c.kind === 'youtube') inner = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(c.video)}?autoplay=1&rel=0${c.start ? '&start=' + (+c.start) : ''}&enablejsapi=1" allow="autoplay; encrypted-media; fullscreen"></iframe>`;
    else if (c.kind === 'video') inner = `<video src="${esc(c.src)}" autoplay playsinline></video>`;
    else if (c.kind === 'audio') inner = `<div class="cast-au"><span class="ms f">music_note</span><b>${esc(c.title)}</b><small>from ${esc(c.from)}</small><audio src="${esc(c.src)}" autoplay></audio><div class="cast-bar"><i></i></div></div>`;
    else inner = `<img src="${esc(c.src)}" alt="">`;
    player.innerHTML = inner + `<div class="cast-tag"><span class="ms">cast</span>${esc(c.title)} · from ${esc(c.from)}<small>Back stops the cast</small></div>`;
    player.hidden = false;
    const m = $('video,audio', player);
    if (m) {
      m.addEventListener('ended', () => api('/api/cast/stop', { id: c.id }));
      if (c.kind === 'audio') { clearInterval(tick); tick = setInterval(() => { const b = $('.cast-bar i', player); if (b && m.duration) b.style.width = (100 * m.currentTime / m.duration) + '%'; }, 500); }
    }
  }
  function hideCast() {
    clearInterval(tick);
    if (!player || (player.hidden && !shownCast)) return;
    player.hidden = true; player.innerHTML = ''; shownCast = null;
    if (before) M.restoreFocus(before);
  }
  function apply(st) {
    const c = st && st.cast; if (!c) return;
    c.pending ? showAsk(c.pending) : hideAsk();
    c.active ? showCast(c.active) : hideCast();
  }
  M.statusHooks.push(apply);
  api('/api/state').then(s => apply(s.status)).catch(() => {});

  Object.assign(M.acts, {
    castans: async yes => {
      const id = shownAsk; if (!id) return;
      const r = await api('/api/cast/answer', { id, accept: yes === '1' });
      if (yes === '1' && r.cast && r.cast.mode === 'app') toast(r.cast.app_name || 'Playing in the YouTube app');
    },
  });
  // while a cast is on screen: Back (or Home) stops it, Play/Pause pauses it
  M.keys.push(action => {
    if (M.mirror) return false;
    if (ask && !ask.hidden && action === 'back') { M.acts.castans('0'); return true; }
    if (!player || player.hidden || !shownCast) return false;
    const m = $('video,audio', player);
    if (action === 'back' || action === 'home') { api('/api/cast/stop', {}); return action === 'back'; }
    if (action === 'playpause' && m) { m.paused ? m.play() : m.pause(); return true; }
    if ((action === 'left' || action === 'right') && m) { m.currentTime = Math.max(0, m.currentTime + (action === 'left' ? -10 : 10)); return true; }
    return true;   // everything else is swallowed while the cast owns the screen
  });
})();

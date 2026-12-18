/* Anything Media Player - shared client helpers (no frameworks). */
const AMP = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let token = localStorage.getItem('ampToken') || '';

  async function api(path, body, method) {
    const opt = { method: method || (body !== undefined ? 'POST' : 'GET'), headers: {} };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    if (token) opt.headers['X-AMP-Token'] = token;
    const r = await fetch(path, opt);
    let j; try { j = await r.json(); } catch { j = { ok: false, error: 'Bad response' }; }
    if (r.status === 401) { j.auth = false; window.dispatchEvent(new CustomEvent('amp-auth')); }
    return j;
  }
  function setToken(t) { token = t || ''; t ? localStorage.setItem('ampToken', t) : localStorage.removeItem('ampToken'); }

  /* Live events. Reconnects on its own. */
  function events(role, name, onMsg) {
    let es, wait = 1000;
    const open = () => {
      es = new EventSource(`/api/events?role=${role}&name=${encodeURIComponent(name || '')}`);
      es.onmessage = e => { wait = 1000; try { onMsg(JSON.parse(e.data)); } catch (err) { console.error(err); } };
      es.onopen = () => onMsg({ type: 'online' });
      es.onerror = () => { onMsg({ type: 'offline' }); es.close(); setTimeout(open, wait); wait = Math.min(wait * 2, 15000); };
    };
    open();
  }

  let toastT;
  function toast(msg, ms = 2600) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
  }

  /* Animated profile pictures: a moving gradient with an animated symbol. */
  const PFP = {
    rocket: ['#ff7a59', '#7b2ff7', 'rocket_launch', 'fly'], planet: ['#2bb59a', '#1747b8', 'public', 'spin'],
    cat: ['#ffb347', '#e8574b', 'pets', 'bob'], ghost: ['#9a7bff', '#2b2d6e', 'cruelty_free', 'float'],
    bolt: ['#ffd166', '#ff6b00', 'bolt', 'flash'], heart: ['#ff5d8f', '#a4133c', 'favorite', 'beat'],
    star: ['#ffe45c', '#6a4cff', 'star', 'twinkle'], music: ['#00d2ff', '#7b2ff7', 'music_note', 'bounce'],
    game: ['#5ee7a6', '#0f6b5c', 'sports_esports', 'tilt'], paw: ['#c08457', '#5b3a29', 'pets', 'step'],
    sun: ['#ffcf33', '#ff7a1a', 'sunny', 'spin'], moon: ['#9fb4ff', '#14244a', 'bedtime', 'float'],
    wave: ['#4fd1ff', '#0b4f8a', 'waves', 'slide'], bird: ['#7ef0c6', '#1f5f57', 'flutter_dash', 'fly'],
    flower: ['#ff9ad5', '#7a2a8a', 'local_florist', 'spin'], pizza: ['#ffbf69', '#c1121f', 'local_pizza', 'tilt'],
  };
  function pfpHTML(id, cls = '') {
    const [a, b, icon, anim] = PFP[id] || PFP.rocket;
    return `<span class="pfp ${cls}" style="--p1:${a};--p2:${b}"><i class="pfp-bg"></i><span class="ms f pfp-i pa-${anim}">${icon}</span></span>`;
  }

  /* ---- dashboard color (ported from the Tigua "Dashboard color" menu) ---- */
  const hex2rgb = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const rgb2hex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  function rgb2hs(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hh = 0; if (d) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; } return [Math.round(hh), Math.round(mx ? d / mx * 100 : 0)]; }
  function hsl2hex(h, s, l) { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return rgb2hex(f(0) * 255, f(8) * 255, f(4) * 255); }
  const mixHex = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(...A.map((v, i) => v + (B[i] - v) * t)); };
  const ACC_VARS = ['--a', '--a2', '--a3', '--hero', '--rail', '--bg'];
  function setAccent(el, hex) {
    if (!hex) { ACC_VARS.forEach(v => el.style.removeProperty(v)); return; }
    const [r, g, b] = hex2rgb(hex), [hh, s0] = rgb2hs(r, g, b), S = Math.max(35, Math.min(80, s0 || 40)), H = (l, ss = S) => `hsl(${hh} ${ss}% ${l}%)`;
    el.style.setProperty('--a', H(34)); el.style.setProperty('--a2', H(50, Math.min(85, S + 10))); el.style.setProperty('--a3', H(90, 60));
    el.style.setProperty('--hero', `linear-gradient(120deg,${H(22)},${H(32)} 60%,${H(42)})`); el.style.setProperty('--rail', H(15, Math.min(50, S)));
    if (el.classList.contains('dark')) el.style.removeProperty('--bg');
    else el.style.setProperty('--bg', `radial-gradient(90% 70% at 15% 10%,${H(93, 55)},transparent 60%),radial-gradient(80% 80% at 90% 90%,${H(95, 30)},transparent 60%),${H(96, 22)}`);
  }
  const randStops = () => [0, .25, .5, .75, 1].map(p => ({ c: hsl2hex(Math.random() * 360, 70 + Math.random() * 25, 44 + Math.random() * 12), p }));
  function colorAt(S, f) { if (!S.length) return null; if (f <= S[0].p) return S[0].c; for (let i = 1; i < S.length; i++) if (f <= S[i].p) { const a = S[i - 1], b = S[i]; return mixHex(a.c, b.c, (f - a.p) / Math.max(1e-6, b.p - a.p)); } return S[S.length - 1].c; }
  const ANIM = { raf: 0, last: 0, start: 0, cyc: -1, r: null, cfg: null, el: null, onTick: null };
  const animOk = a => a && a.on && (a.rand || (a.stops || []).length >= 2);
  function animStops() { const a = ANIM.cfg; return a.rand ? (ANIM.r || (ANIM.r = randStops())) : a.stops.slice().sort((x, y) => x.p - y.p); }
  function animTick(t) {
    ANIM.raf = requestAnimationFrame(animTick);
    if (t - ANIM.last < 60) return; ANIM.last = t;
    const dur = ANIM.cfg.dur * 1000, el = t - ANIM.start, cyc = Math.floor(el / dur), f = (el % dur) / dur;
    if (ANIM.cfg.rand && cyc !== ANIM.cyc && ANIM.cyc >= 0) ANIM.r = randStops();
    ANIM.cyc = cyc;
    const c = colorAt(animStops(), f); if (c) setAccent(ANIM.el, c);
    if (ANIM.onTick) ANIM.onTick(f, animStops());
  }
  function runAnim(el, a, accent) {
    cancelAnimationFrame(ANIM.raf); ANIM.raf = 0;
    ANIM.cfg = a; ANIM.el = el;
    if (animOk(a)) { ANIM.start = performance.now(); ANIM.cyc = -1; ANIM.raf = requestAnimationFrame(animTick); }
    else setAccent(el, accent || null);
  }

  function applyTheme(el, s) {
    el.dataset.theme = s.theme || 'mint';
    el.classList.toggle('dark', !!s.dark);
    const key = JSON.stringify([s.accent, s.anim, s.dark]);
    if (el._accKey === key) return;
    el._accKey = key;
    runAnim(el, s.anim || {}, s.accent);
  }

  /* App tile wordmarks. Brand colors only; no logos are shipped. */
  function tileHTML(a) {
    const b = a.brand || 'custom';
    const marks = {
      netflix: 'NETFLIX', prime: 'prime <b>video</b>', plex: 'ple<i>x</i>', disney: 'Disney+',
      paramount: 'Paramount+', tubi: 'tubi', appletv: '<span class="ms f" style="font-size:1em;vertical-align:-.1em">tv</span> Apple TV',
      hbomax: 'HBO Max', browser: '<span class="ms" style="font-size:1.2em">travel_explore</span><br><span style="font-size:.7em">Browser</span>',
      play: '<span class="ms" style="font-size:1.3em">storefront</span><br><span style="font-size:.7em">App Store</span>',
    };
    if (b === 'appletv') marks.appletv = 'Apple TV';
    const wm = marks[b] || `<span class="ms">${esc(a.icon || 'apps')}</span><span>${esc(a.name)}</span>`;
    const badge = a.type === 'wrapped' ? '<span class="badge">APP</span>' : a.type === 'android' ? '<span class="badge">ANDROID</span>' : '';
    const style = b === 'custom' ? ` style="--tc:${esc(a.color || '#2bb59a')}"` : '';
    return `<div class="tile${a.hidden ? ' hid' : ''}" data-brand="${esc(b)}"${style}><div class="wm">${wm}</div>${badge}</div>`;
  }

  /* WMO weather codes */
  const WX = {
    0: ['Clear', 'clear_day', 'clear_night'], 1: ['Mostly clear', 'partly_cloudy_day', 'partly_cloudy_night'],
    2: ['Partly cloudy', 'partly_cloudy_day', 'partly_cloudy_night'], 3: ['Cloudy', 'cloud', 'cloud'],
    45: ['Fog', 'foggy', 'foggy'], 48: ['Fog', 'foggy', 'foggy'], 51: ['Drizzle', 'rainy_light', 'rainy_light'],
    53: ['Drizzle', 'rainy_light', 'rainy_light'], 55: ['Drizzle', 'rainy', 'rainy'], 61: ['Light rain', 'rainy_light', 'rainy_light'],
    63: ['Rain', 'rainy', 'rainy'], 65: ['Heavy rain', 'rainy_heavy', 'rainy_heavy'], 66: ['Freezing rain', 'weather_mix', 'weather_mix'],
    67: ['Freezing rain', 'weather_mix', 'weather_mix'], 71: ['Light snow', 'weather_snowy', 'weather_snowy'], 73: ['Snow', 'weather_snowy', 'weather_snowy'],
    75: ['Heavy snow', 'snowing_heavy', 'snowing_heavy'], 77: ['Snow grains', 'weather_snowy', 'weather_snowy'], 80: ['Showers', 'rainy', 'rainy'],
    81: ['Showers', 'rainy', 'rainy'], 82: ['Heavy showers', 'rainy_heavy', 'rainy_heavy'], 85: ['Snow showers', 'weather_snowy', 'weather_snowy'],
    86: ['Snow showers', 'weather_snowy', 'weather_snowy'], 95: ['Thunderstorm', 'thunderstorm', 'thunderstorm'], 96: ['Thunderstorm', 'thunderstorm', 'thunderstorm'],
    99: ['Thunderstorm', 'thunderstorm', 'thunderstorm'],
  };
  const wx = (code, day = 1) => { const w = WX[code] || ['—', 'cloud', 'cloud']; return { text: w[0], icon: day ? w[1] : w[2] }; };

  function ago(ts) {
    const t = typeof ts === 'number' ? ts * 1000 : Date.parse(ts);
    if (!t) return '';
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }
  const greet = () => { const h = new Date().getHours(); return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const clock = (h24) => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !h24 });
  const day = (d) => new Date(d + 'T12:00').toLocaleDateString([], { weekday: 'short' });

  /* long press helper: pointer hold >= ms calls onHold, a short tap calls onTap */
  function press(el, onTap, onHold, ms = 600) {
    let t, held = false, sx = 0, sy = 0;
    el.addEventListener('pointerdown', e => {
      held = false; sx = e.clientX; sy = e.clientY;
      t = setTimeout(() => { held = true; onHold && onHold(e); navigator.vibrate && navigator.vibrate(25); }, ms);
    });
    el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 12) clearTimeout(t); });
    el.addEventListener('pointerup', e => { clearTimeout(t); if (!held && onTap) onTap(e); });
    el.addEventListener('pointerleave', () => clearTimeout(t));
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  return { PFP, pfpHTML, hex2rgb, rgb2hex, rgb2hs, hsl2hex, setAccent, runAnim, ANIM, animOk, randStops, $, $$, esc, api, setToken, get token() { return token; }, events, toast, applyTheme, tileHTML, wx, ago, greet, clock, day, press };
})();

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

  function applyTheme(el, s) {
    el.dataset.theme = s.theme || 'mint';
    el.classList.toggle('dark', !!s.dark);
  }

  /* App tile wordmarks. Brand colors only; no logos are shipped. */
  function tileHTML(a) {
    const b = a.brand || 'custom';
    const marks = {
      netflix: 'NETFLIX', prime: 'prime <b>video</b>', plex: 'ple<i>x</i>', disney: 'Disney+',
      paramount: 'Paramount+', tubi: 'tubi', appletv: '<span class="ms f" style="font-size:1em;vertical-align:-.1em">tv</span> Apple TV',
      hbomax: 'HBO Max', browser: '<span class="ms" style="font-size:1.2em">travel_explore</span><br><span style="font-size:.7em">Browser</span>',
      play: '<span class="tri"></span>Google Play',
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

  return { $, $$, esc, api, setToken, get token() { return token; }, events, toast, applyTheme, tileHTML, wx, ago, greet, clock, day, press };
})();

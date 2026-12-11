/* Weather page, ported from the Tigua dashboard: animated hero, next hours,
   7 day cards in condition colors, and a per-day detail with Temperature / Precipitation / Wind / Humidity. */
(() => {
  const M = window.AMPM, { esc, wx, day } = AMP;
  let wxDay = 0, wxTab = 'temp';

  // WMO code -> Tigua condition names
  const cond = (code, isDay = 1) => {
    if ([0, 1].includes(code)) return isDay ? 'sunny' : 'night';
    if (code === 2) return isDay ? 'partlycloudy' : 'night';
    if (code === 3) return 'cloudy';
    if ([45, 48].includes(code)) return 'fog';
    if ([65, 82].includes(code)) return 'pouring';
    if (code >= 51 && code <= 81) return 'rainy';
    if (code >= 71 && code <= 86) return 'snowy';
    if (code >= 95) return 'lightning';
    return 'cloudy';
  };
  const WXC = {
    sunny: ['#ffc93c', 'linear-gradient(165deg,#2b86d8,#62b6f4 62%,#ffd27a)'],
    partlycloudy: ['#ffd34d', 'linear-gradient(165deg,#3a7fc0,#7fb2dd)'],
    cloudy: ['#eef3f7', 'linear-gradient(165deg,#5a6f7e,#8fa2af)'],
    rainy: ['#8fd3ff', 'linear-gradient(165deg,#334657,#5a7183)'],
    pouring: ['#72c2ff', 'linear-gradient(165deg,#25333f,#46596a)'],
    lightning: ['#ffe45c', 'linear-gradient(165deg,#28223d,#483d66)'],
    snowy: ['#ffffff', 'linear-gradient(165deg,#6f8eab,#bcd0e2)'],
    fog: ['#e6ecef', 'linear-gradient(165deg,#6f7f88,#a9b6bc)'],
    night: ['#d6defc', 'linear-gradient(165deg,#0f1c3d,#2b3d70)'],
  };
  const wxc = c => WXC[c] || WXC.cloudy;
  /* animated background layer for a condition (sun rays, drifting clouds, rain, snow, lightning, stars) */
  function wxBg(c) {
    const n = (k, cls) => Array.from({ length: k }, (_, i) => `<i class="${cls}" style="--x:${(i * 37) % 100}%;--d:${(i * 0.23) % 1.6}s;--s:${0.7 + (i % 5) * 0.12}"></i>`).join('');
    let h = '';
    if (c === 'sunny') h = '<b class="sun"></b><b class="rays"></b>';
    if (c === 'partlycloudy') h = '<b class="sun sm"></b><b class="cl c1"></b><b class="cl c2"></b>';
    if (c === 'cloudy' || c === 'fog') h = '<b class="cl c1"></b><b class="cl c2"></b><b class="cl c3"></b>' + (c === 'fog' ? '<b class="fogb"></b>' : '');
    if (c === 'rainy') h = '<b class="cl c1"></b><b class="cl c2"></b>' + n(28, 'rd');
    if (c === 'pouring') h = '<b class="cl c1"></b><b class="cl c3"></b>' + n(52, 'rd');
    if (c === 'lightning') h = '<b class="cl c1"></b><b class="cl c3"></b><b class="flash"></b>' + n(30, 'rd');
    if (c === 'snowy') h = '<b class="cl c2"></b>' + n(34, 'sn');
    if (c === 'night') h = '<b class="moon"></b>' + n(26, 'st');
    return `<div class="wxbg">${h}</div>`;
  }
  const H24 = () => M.S.settings.clock_24h;
  const hr = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', hour12: !H24() });
  const dirName = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((d % 360) / 45) % 8];

  M.PAGE.weather = () => {
    const WX = M.WX;
    if (!WX || !WX.ok) return `<h1 class="ttl">Weather</h1><div class="c pgc"><div class="empty"><span class="ms">location_off</span>${esc(WX ? WX.error : 'Loading…')}</div></div>`;
    const c = WX.current, cc = cond(c.weather_code, c.is_day), w = wx(c.weather_code, c.is_day), d0 = WX.daily[0];
    const tm = s => new Date(s).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !H24() });
    if (wxDay >= WX.daily.length) wxDay = 0;
    const hrs = WX.hourly.slice(0, 10);
    return `<div class="wxhead an"><h1 class="ttl" style="margin:0">Weather <em class="s">forecast</em></h1><div class="ttls">${esc(M.S.settings.location.name)} · Open-Meteo${WX.nws ? ' + National Weather Service rain chance' : ''}</div></div>
      <div class="wxtop">
        <div class="c hero wxh an" data-sec="weather.hero" style="--i:1;background:${wxc(cc)[1]}">${wxBg(cc)}<div class="glow"></div>
          <div class="wxnow"><span class="ms f" style="color:${wxc(cc)[0]}">${w.icon}</span><div><div class="t"><span data-count="${Math.round(c.temperature_2m)}">${Math.round(c.temperature_2m)}</span>${WX.units}</div><div class="d">${w.text} · feels like ${Math.round(c.apparent_temperature)}°</div></div></div>
          <div class="wxmeta">
            <div class="st"><span class="ms">arrow_upward</span>${Math.round(d0.hi)}° <span class="ms">arrow_downward</span>${Math.round(d0.lo)}°</div>
            <div class="st"><span class="ms">humidity_percentage</span>${c.relative_humidity_2m}%</div>
            <div class="st"><span class="ms">air</span>${Math.round(c.wind_speed_10m)} ${WX.wind_units} ${dirName(c.wind_direction_10m || 0)}</div>
            <div class="st"><span class="ms">water_drop</span>${d0.pop ?? 0}% rain</div>
            <div class="st"><span class="ms">wb_sunny</span>UV ${Math.round(c.uv_index ?? d0.uv ?? 0)}</div>
            <div class="st"><span class="ms">wb_twilight</span>${tm(d0.sunrise)} · ${tm(d0.sunset)}</div></div></div>
        <div class="c pgc an" data-sec="weather.hours" style="--i:2"><h4><span class="dot"></span>Next hours</h4>
          <div class="nhrs">${hrs.map(x => { const ww = wx(x.code, x.day); return `<div><span>${hr(x.time)}</span><span class="ms f">${ww.icon}</span><b>${Math.round(x.temp)}°</b><small><span class="ms">${x.pop ? 'water_drop' : 'cloud'}</span>${x.pop ?? 0}%</small></div>`; }).join('')}</div></div>
      </div>
      <div class="c pgc an wfc" data-sec="weather.days" style="--i:3"><h4><span class="dot"></span>${WX.daily.length}-day forecast<small>select a day for its details</small></h4>
        <div class="dcs">${WX.daily.map((d, i) => { const k = cond(d.code); return `<div class="dcd${i === wxDay ? ' on' : ''}" style="background:${wxc(k)[1]};--d:${i * 70}ms" tabindex="0" data-f data-k="wxd-${i}" data-act="wxday:${i}">
          <div class="dbg">${wxBg(k)}</div><span class="dn">${i ? new Date(d.date + 'T12:00').toLocaleDateString([], { weekday: 'long' }) : 'Today'}</span>
          <span class="ms f di" style="color:${wxc(k)[0]}">${wx(d.code).icon}</span><span class="dt"><b>${Math.round(d.hi)}°</b><small>${Math.round(d.lo)}°</small></span>
          <span class="dp"><span class="ms">water_drop</span>${d.pop ?? 0}%</span></div>`; }).join('')}</div>
        <div class="wdet">${detail()}</div></div>`;
  };

  function dayHours(i) {
    const WX = M.WX, key = WX.daily[i].date, H = WX.hourly7 || [];
    const out = [];
    H.forEach((x, j) => {
      const h = +x.time.slice(11, 13);
      if (x.time.startsWith(key) && h % 3 === 0) {
        let pp = null;  // rain chance per 3 hours = the highest hour in that window (Tigua rule)
        for (let k = j; k < j + 3 && k < H.length; k++) if (H[k].pop != null) pp = Math.max(pp ?? 0, H[k].pop);
        out.push({ h, t: x.time, temp: x.temp, pp, rain: x.precip, hum: x.hum, ws: x.ws, wd: x.wd, code: x.code, day: x.day });
      }
    });
    return out;
  }
  function detail() {
    const WX = M.WX, d = WX.daily[wxDay], H = dayHours(wxDay);
    const tabs = [['temp', 'Temperature', 'device_thermostat'], ['rain', 'Precipitation', 'rainy'], ['wind', 'Wind', 'air'], ['hum', 'Humidity', 'humidity_percentage']];
    const head = `<div class="wdh"><b>${wxDay ? new Date(d.date + 'T12:00').toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }) : 'Today'}
      <small>${wx(d.code).text} · ${Math.round(d.lo)}° to ${Math.round(d.hi)}°${d.rain ? ` · ${d.rain} ${WX.rain_units} rain` : ''}</small></b>
      <div class="wtabs">${tabs.map(([k, l, ic]) => `<button class="fch${k === wxTab ? ' on' : ''}" tabindex="0" data-f data-k="wxt-${k}" data-act="wxtab:${k}"><span class="ms">${ic}</span>${l}</button>`).join('')}</div></div>`;
    if (!H.length) return head + '<div class="empty">No hourly forecast for this day yet.</div>';
    if (wxTab === 'wind') {
      return head + `<div class="wnd">${H.map((x, i) => `<div style="--i:${i}"><div class="cmp"><span class="nn">N</span><svg viewBox="0 0 40 40" style="transform:rotate(${(x.wd + 180) % 360}deg)"><path d="M20 5 L27 31 L20 26 L13 31Z" fill="currentColor"/></svg></div>
        <b>${Math.round(x.ws)}<small> ${WX.wind_units}</small></b><span class="cd">from ${dirName(x.wd)}</span><span class="tm">${hr(x.t)}</span></div>`).join('')}</div>`;
    }
    const key = { temp: 'temp', rain: 'pp', hum: 'hum' }[wxTab];
    const vals = H.map(x => x[key] ?? 0);
    const mn = wxTab === 'temp' ? Math.min(...vals) - 4 : 0, mx = wxTab === 'temp' ? Math.max(...vals) + 2 : 100;
    const unit = wxTab === 'temp' ? '°' : '%';
    return head + `<div class="wbars ${wxTab}">${H.map((x, i) => { const v = x[key] ?? 0; const ww = wx(x.code, x.day);
      return `<div style="--i:${i}"><span class="v">${Math.round(v)}${unit}</span><div class="col"><i style="height:${Math.max(4, (v - mn) / ((mx - mn) || 1) * 100)}%"></i></div>
        <span class="ms f">${wxTab === 'rain' && x.rain ? 'rainy' : ww.icon}</span><span class="tm">${hr(x.t)}</span></div>`; }).join('')}</div>`;
  }
  function redrawDetail() { const el = document.querySelector('.wdet'); if (el) { el.innerHTML = detail(); } }

  M.acts.wxday = x => {
    wxDay = +x;
    document.querySelectorAll('.dcd').forEach((e, i) => e.classList.toggle('on', i === wxDay));
    const k = M.cur() && M.cur().dataset.k;
    redrawDetail();
    if (k) { const el = document.querySelector(`[data-k="${k}"]`); if (el) M.setCur(el, true); }
  };
  M.acts.wxtab = x => {
    wxTab = x;
    redrawDetail();
    M.setCur(document.querySelector(`[data-k="wxt-${x}"]`), true);
  };
  M.after.weather = () => {  // count-up number like Tigua
    document.querySelectorAll('#page [data-count]').forEach(el => {
      const to = +el.dataset.count, t0 = performance.now();
      const step = t => { const f = Math.min(1, (t - t0) / 900); el.textContent = Math.round(to * (1 - Math.pow(1 - f, 3))); if (f < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  };
})();

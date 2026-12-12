/* YouTube apps ("ReVanced" store) on the Apps page: ad-free YouTube clients from their official GitHub releases. */
(() => {
  const M = window.AMPM, { esc, api, toast } = AMP;
  let L = null, busy = false;
  async function load() {
    if (busy) return; busy = true;
    const r = await api('/api/ytapps').catch(() => null);
    busy = false;
    if (!r || !r.ok) return;
    const changed = JSON.stringify(r) !== JSON.stringify(L);
    L = r;
    if (changed && M.page === 'apps') {
      const k = M.cur() && M.cur().dataset.k;
      M.render(false); if (k) M.restoreFocus(k);
    }
  }
  M.onYtApps = load;
  M.extraApps = () => {
    if (!L) { load(); return ''; }
    const def = L.youtube_app;
    const appOf = n => (M.S.apps || []).find(a => a.name.toLowerCase() === n.toLowerCase());
    return `<div class="c hacard" data-sec="apps.yt"><h4><span class="ms">smart_display</span>YouTube apps<small>From each project's official GitHub releases</small></h4>
      <div class="haapps">${L.apps.map(a => {
        const inst = appOf(a.name), j = a.job || {};
        const st = j.state === 'downloading' ? `<span class="ms spin">progress_activity</span>Downloading ${j.pct || 0}%`
          : j.state === 'failed' ? `<span class="ms">error</span>Failed · OK to retry`
          : inst ? (def === inst.id ? '<span class="ms">star</span>Default YouTube app' : '<span class="ms">check_circle</span>Installed · OK opens, hold for options')
          : '<span class="ms">download</span>Install';
        return `<div class="haapp" tabindex="0" data-f data-k="yta-${a.id}" data-act="${inst ? 'launch:' + esc(inst.id) : 'ytinst:' + a.id}" ${inst ? `data-hold="app:${esc(inst.id)}"` : ''}>
          <div class="hai" style="--c:${esc(a.color)}"><span class="ms f">${esc(a.icon)}</span></div>
          <div class="hat"><b>${esc(a.name)} <small style="display:inline">${esc(a.version || '')}</small></b><small>${esc(a.about)}</small><small>${esc(a.source)}${a.date ? ' · ' + esc(a.date) : ''}</small></div>
          <span class="hab">${st}</span></div>`;
      }).join('')}</div></div>`;
  };
  M.acts.ytinst = async id => {
    const a = L && L.apps.find(x => x.id === id); if (!a) return;
    const r = await api('/api/ytapps/install', { id });
    if (!r.ok) return toast(r.error || 'Couldn\'t install it');
    toast(`Downloading ${a.name} from GitHub…`);
    load();
  };
})();

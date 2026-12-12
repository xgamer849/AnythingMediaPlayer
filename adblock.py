"""Network-wide ad blocking for the media PC.

Three open-source engines, each fetched from its official GitHub release and checked
against the release's published SHA-256 checksums before anything runs:

  adguard  AdGuard Home (github.com/AdguardTeam/AdGuardHome): DNS filter with its own web UI.
  blocky   Blocky (github.com/0xERR0R/blocky): small DNS filter, config in one YAML file.
  hosts    StevenBlack/hosts (github.com/StevenBlack/hosts): a blocklist merged into the Windows
           hosts file, so nothing keeps running.

The DNS engines answer on 127.0.0.1:53, and turning blocking on points this PC's network
adapters at them (the old DNS servers are remembered and put back when it is turned off).
That covers the kiosk browser, wrapped programs and the Android emulator alike. DNS
filtering can't remove ads served from the same domain as the video (YouTube's own ads):
SmartTube or a ReVanced YouTube handles those. Changing DNS and the hosts file needs the
server to run as an administrator; without that the error says so.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import subprocess
import sys
import urllib.request
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "adblock")
UA = {"User-Agent": "AnythingMediaPlayer", "Accept": "application/vnd.github+json"}
HOSTS = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "drivers", "etc", "hosts")
MARK_A, MARK_B = "# >>> Anything Media Player ad blocking >>>", "# <<< Anything Media Player ad blocking <<<"
NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)

ENGINES = {
    "adguard": {"name": "AdGuard Home", "repo": "AdguardTeam/AdGuardHome", "asset": r"AdGuardHome_windows_amd64\.zip", "sums": r"checksums\.txt",
                "exe": os.path.join("AdGuardHome", "AdGuardHome.exe"), "ui": "http://127.0.0.1:3053",
                "about": "The most complete: blocklists, per-device stats and a web page to manage it. Recommended."},
    "blocky": {"name": "Blocky", "repo": "0xERR0R/blocky", "asset": r"blocky_v[\d.]+_Windows_x86_64\.zip", "sums": r"blocky_checksums\.txt",
               "exe": "blocky.exe", "ui": "",
               "about": "Light and fast, no web page. Good when the PC is short on memory."},
    "hosts": {"name": "StevenBlack hosts", "repo": "StevenBlack/hosts", "asset": "", "sums": "", "exe": "", "ui": "",
              "about": "No program runs: a blocklist goes into the Windows hosts file. Simplest, updated by hand from here."},
}
_proc = {"p": None}


def _get(url, timeout=60):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def status(cfg):
    out = []
    for k, e in ENGINES.items():
        d = os.path.join(ROOT, k)
        ver = ""
        try:
            ver = open(os.path.join(d, "VERSION"), encoding="utf-8").read().strip()
        except OSError:
            pass
        out.append({"id": k, "name": e["name"], "about": e["about"], "repo": "github.com/" + e["repo"], "installed": bool(ver), "version": ver, "ui": e["ui"]})
    running = bool(_proc["p"] and _proc["p"].poll() is None)
    return {"engines": out, "engine": cfg.get("engine", "adguard"), "on": bool(cfg.get("on")), "running": running}


def install(engine):
    e = ENGINES[engine]
    d = os.path.join(ROOT, engine)
    os.makedirs(d, exist_ok=True)
    if engine == "hosts":
        commit = json.loads(_get("https://api.github.com/repos/StevenBlack/hosts/commits?per_page=1"))[0]
        data = _get(f"https://raw.githubusercontent.com/StevenBlack/hosts/{commit['sha']}/hosts")
        open(os.path.join(d, "hosts.txt"), "wb").write(data)
        open(os.path.join(d, "VERSION"), "w", encoding="utf-8").write(commit["commit"]["committer"]["date"][:10])
        return {"ok": True, "version": commit["commit"]["committer"]["date"][:10]}
    rel = json.loads(_get(f"https://api.github.com/repos/{e['repo']}/releases/latest"))
    asset = next((a for a in rel["assets"] if re.fullmatch(e["asset"], a["name"])), None)
    sums = next((a for a in rel["assets"] if re.fullmatch(e["sums"], a["name"])), None)
    if not asset or not sums:
        return {"ok": False, "error": f"{e['name']} {rel.get('tag_name')} has no Windows download."}
    blob = _get(asset["browser_download_url"], timeout=300)
    want = next((ln.split()[0] for ln in _get(sums["browser_download_url"]).decode().splitlines() if ln.strip().endswith(asset["name"])), "")
    got = hashlib.sha256(blob).hexdigest()
    if not want or want.lower() != got:
        return {"ok": False, "error": f"Checksum mismatch for {asset['name']}; nothing was installed."}
    zipfile.ZipFile(io.BytesIO(blob)).extractall(d)
    open(os.path.join(d, "VERSION"), "w", encoding="utf-8").write(rel["tag_name"])
    _write_config(engine, d)
    return {"ok": True, "version": rel["tag_name"]}


def _write_config(engine, d):
    if engine == "adguard":
        cfg = """http:
  address: 127.0.0.1:3053
users: []
dns:
  bind_hosts: [127.0.0.1]
  port: 53
  upstream_dns: [https://dns.quad9.net/dns-query, 9.9.9.9, 1.1.1.1]
  bootstrap_dns: [9.9.9.9, 1.1.1.1]
filtering:
  protection_enabled: true
  filtering_enabled: true
filters:
  - {enabled: true, url: "https://adguardteam.github.io/HostlistsRegistry/assets/filter_1.txt", name: AdGuard DNS filter, id: 1}
  - {enabled: true, url: "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts", name: StevenBlack hosts, id: 2}
schema_version: 29
"""
        name = "AdGuardHome.yaml"
    else:
        cfg = """upstreams:
  groups:
    default: [9.9.9.9, 1.1.1.1]
bootstrapDns: [9.9.9.9]
blocking:
  denylists:
    ads:
      - https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts
      - https://adguardteam.github.io/HostlistsRegistry/assets/filter_1.txt
  clientGroupsBlock:
    default: [ads]
ports:
  dns: 127.0.0.1:53
"""
        name = "config.yml"
    open(os.path.join(d, name), "w", encoding="utf-8").write(cfg)


def _ps(cmd):
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", cmd], capture_output=True, text=True, timeout=40, creationflags=NOWIN)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else "PowerShell failed")
    return r.stdout


def _adapters_dns():
    out = _ps("Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object { $d = (Get-DnsClientServerAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4).ServerAddresses; @{ i = $_.ifIndex; dns = @($d) } } | ConvertTo-Json -Compress")
    v = json.loads(out or "[]")
    return v if isinstance(v, list) else [v]


def _point_dns(prev):
    for a in prev:
        _ps(f"Set-DnsClientServerAddress -InterfaceIndex {int(a['i'])} -ServerAddresses 127.0.0.1")


def _restore_dns(prev):
    for a in prev or []:
        servers = [s for s in (a.get("dns") or []) if s != "127.0.0.1"]
        if servers:
            _ps(f"Set-DnsClientServerAddress -InterfaceIndex {int(a['i'])} -ServerAddresses {','.join(servers)}")
        else:
            _ps(f"Set-DnsClientServerAddress -InterfaceIndex {int(a['i'])} -ResetServerAddresses")


def _hosts(on):
    d = os.path.join(ROOT, "hosts")
    txt = open(HOSTS, encoding="utf-8", errors="replace").read()
    txt = re.sub(re.escape(MARK_A) + r".*?" + re.escape(MARK_B) + r"\n?", "", txt, flags=re.S)
    if on:
        block = open(os.path.join(d, "hosts.txt"), encoding="utf-8", errors="replace").read()
        block = "\n".join(ln for ln in block.splitlines() if ln.startswith("0.0.0.0 ") and not ln.startswith("0.0.0.0 0.0.0.0"))
        txt = txt.rstrip("\n") + f"\n{MARK_A}\n{block}\n{MARK_B}\n"
    open(HOSTS, "w", encoding="utf-8").write(txt)
    subprocess.run(["ipconfig", "/flushdns"], capture_output=True, creationflags=NOWIN)


def _start(engine):
    d = os.path.join(ROOT, engine)
    exe = os.path.join(d, ENGINES[engine]["exe"])
    if engine == "adguard":
        args = [exe, "-c", os.path.join(d, "AdGuardHome.yaml"), "-w", d, "--no-check-update", "--no-permcheck"]
    else:
        args = [exe, "--config", os.path.join(d, "config.yml")]
    _proc["p"] = subprocess.Popen(args, cwd=d, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NOWIN)


def _stop():
    p = _proc["p"]
    if p and p.poll() is None:
        p.terminate()
        try:
            p.wait(5)
        except subprocess.TimeoutExpired:
            p.kill()
    _proc["p"] = None


def set_on(cfg, on, live):
    """Turn blocking on or off. cfg is settings['adblock'] and is updated in place."""
    engine = cfg.get("engine", "adguard")
    if not live or sys.platform != "win32":
        cfg["on"] = bool(on)
        return {"ok": True, "applied": False, "message": "Saved. Ad blocking starts on the media PC in Live mode."}
    try:
        if on:
            if not os.path.exists(os.path.join(ROOT, engine, "VERSION")):
                r = install(engine)
                if not r["ok"]:
                    return r
            if engine == "hosts":
                _hosts(True)
            else:
                _start(engine)
                cfg["prev_dns"] = cfg.get("prev_dns") or _adapters_dns()
                _point_dns(cfg["prev_dns"])
        else:
            _hosts(False) if engine == "hosts" else None
            _restore_dns(cfg.get("prev_dns"))
            cfg["prev_dns"] = []
            _stop()
    except PermissionError:
        return {"ok": False, "error": "Windows refused: run Anything Media Player as an administrator to change DNS or the hosts file."}
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        if "Access" in msg or "denied" in msg.lower() or "PermissionDenied" in msg:
            msg = "Windows refused: run Anything Media Player as an administrator to change DNS or the hosts file."
        return {"ok": False, "error": msg}
    cfg["on"] = bool(on)
    return {"ok": True, "applied": True, "message": f"Ad blocking {'on' if on else 'off'} ({ENGINES[engine]['name']})."}


def switch(cfg, engine, live):
    if engine not in ENGINES:
        return {"ok": False, "error": "Unknown ad blocker"}
    was = cfg.get("on")
    if was:
        r = set_on(cfg, False, live)
        if not r["ok"]:
            return r
    cfg["engine"] = engine
    return set_on(cfg, True, live) if was else {"ok": True, "message": f"{ENGINES[engine]['name']} selected."}


def boot(cfg, live):
    """At server start: bring a DNS engine back up if blocking was left on."""
    if live and cfg.get("on") and cfg.get("engine") in ("adguard", "blocky") and os.path.exists(os.path.join(ROOT, cfg["engine"], "VERSION")):
        try:
            _start(cfg["engine"])
        except Exception:  # noqa: BLE001
            pass

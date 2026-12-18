"""App Store: installs real Windows apps on the media PC (Microsoft Store and winget), Live mode only.

Each catalog entry (catalog/windows_apps.json) is one of:
- "msstore": a Microsoft Store product id, installed with `winget install --source msstore`
- "winget":  a winget package id
- "web":     no Windows app; "installing" makes it a full-screen Edge app window with its own profile
Installed apps are found in the Start menu (Get-StartApps) and launched with shell:AppsFolder\\<AppID>.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
CATALOG = os.path.join(ROOT, "catalog", "windows_apps.json")
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
WINDOWS = sys.platform == "win32"

_lock = threading.Lock()
_jobs: dict[str, dict] = {}          # id -> {"state": "installing|done|error", "message": str, "since": float}
_start_cache = {"at": 0.0, "apps": []}


def catalog():
    try:
        with open(CATALOG, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def item(app_id):
    return next((x for x in catalog() if x["id"] == app_id), None)


def start_apps(fresh=False):
    """[(name, app_id)] from the Start menu."""
    if not WINDOWS:
        return []
    if not fresh and time.time() - _start_cache["at"] < 30:
        return _start_cache["apps"]
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command",
                              "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
                              "Get-StartApps | ForEach-Object { $_.Name + [char]9 + $_.AppID }"],
                             capture_output=True, text=True, timeout=30, creationflags=NO_WINDOW,
                             encoding="utf-8", errors="replace").stdout
    except (OSError, subprocess.TimeoutExpired):
        return _start_cache["apps"]
    apps = [tuple(l.split("\t", 1)) for l in out.splitlines() if "\t" in l]
    _start_cache.update(at=time.time(), apps=apps)
    return apps


def find_installed(it, fresh=False):
    """The Start menu AppID for a catalog entry, or None."""
    if it.get("web"):
        return None
    pat = re.compile(it.get("start") or re.escape(it["name"]), re.I)
    for name, aumid in start_apps(fresh):
        if pat.search(name):
            return aumid
    return None


def native_for(it, aumid):
    """The app's launch settings once it's installed."""
    n = {"title_match": it.get("title") or it["name"], "back": it.get("back", "alt_left"),
         "borderless": it.get("borderless", True), "catalog": it["id"]}
    if it.get("web"):
        n.update(web=it["web"])
    else:
        n.update(aumid=aumid)
    return n


def listing(apps):
    """Catalog entries with their install state, for the App Store page."""
    by_cat = {a.get("native", {}).get("catalog") or a["id"]: a for a in apps}
    out = []
    for it in catalog():
        a = by_cat.get(it["id"])
        installed = bool(a and a.get("type") == "native")
        job = _jobs.get(it["id"], {})
        out.append({**{k: it.get(k) for k in ("id", "name", "brand", "color", "icon", "category", "note")},
                    "kind": "web" if it.get("web") else "windows",
                    "installed": installed, "on_dashboard": bool(a and not a.get("hidden")),
                    "app_id": a["id"] if a else None,
                    "state": job.get("state", ""), "message": job.get("message", "")})
    return out


def busy(app_id):
    return _jobs.get(app_id, {}).get("state") == "installing"


def install(app_id, done):
    """Start installing in the background. done(item, aumid_or_None, error_or_None) runs when it finishes."""
    it = item(app_id)
    if not it:
        raise RuntimeError("That app isn't in the App Store.")
    with _lock:
        if busy(app_id):
            return
        _jobs[app_id] = {"state": "installing", "message": f"Installing {it['name']}…", "since": time.time()}

    def run():
        err, aumid = None, None
        try:
            if it.get("web"):
                pass
            else:
                aumid = find_installed(it, fresh=True)
                if not aumid:
                    if it.get("msstore"):
                        cmd = ["winget", "install", "--id", it["msstore"], "--source", "msstore"]
                    else:
                        cmd = ["winget", "install", "-e", "--id", it["winget"], "--source", "winget"]
                    cmd += ["--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"]
                    r = subprocess.run(cmd, capture_output=True, text=True, timeout=1800, creationflags=NO_WINDOW,
                                       encoding="utf-8", errors="replace")
                    for _ in range(10):  # the Start menu entry can take a few seconds to show up
                        aumid = find_installed(it, fresh=True)
                        if aumid:
                            break
                        time.sleep(2)
                    if not aumid:
                        tail = " ".join((r.stdout or r.stderr or "").split())[-200:]
                        err = f"winget finished (code {r.returncode}) but {it['name']} isn't in the Start menu. {tail}"
        except subprocess.TimeoutExpired:
            err = "The install took longer than 30 minutes."
        except Exception as e:  # noqa: BLE001
            err = str(e)
        with _lock:
            _jobs[app_id] = {"state": "error" if err else "done", "message": err or f"{it['name']} is installed.",
                             "since": time.time()}
        done(it, aumid, err)

    threading.Thread(target=run, daemon=True).start()

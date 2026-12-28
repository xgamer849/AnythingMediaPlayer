"""Anything Media Player - LAN server.

Serves three dashboards from one media PC:
  /media   Media Dashboard (runs full screen on the TV)
  /config  Configuration Dashboard (any PC or phone on the LAN)
  /remote  Remote Dashboard (any PC or phone on the LAN)
and the welcome screen at /.

Standard library only. Run:  python server.py  [--port 8484] [--host 0.0.0.0]
"""
from __future__ import annotations

import argparse
import copy
import json
import mimetypes
import os
import queue
import re
import secrets
import socket
import sys
import threading
import time
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import android
import appstore
import adblock
import cams
import ytapps
import cast
import discover
import display
import feeds
import ha
import launcher
import netfs
import profiles
import vlcengine
import ipaddress
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
DATA = os.path.join(ROOT, "data")
STATE_FILE = os.path.join(DATA, "state.json")
PACKAGES = os.path.join(DATA, "packages")
APPS_DIR = os.path.join(DATA, "apps")
CATALOG_FILE = os.path.join(ROOT, "catalog", "store_catalog.json")
VERSION = "0.1.0"

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/svg+xml", ".svg")

# --------------------------------------------------------------------------
# State
# --------------------------------------------------------------------------

def _app(id, name, url, brand, kind="stream", **extra):
    a = {"id": id, "name": name, "type": kind, "url": url, "brand": brand, "hidden": False, "builtin": True}
    a.update(extra)
    return a


DEFAULT_STATE = {
    "version": 1,
    "settings": {
        "device_name": "Media PC",
        "theme": "mint",
        "dark": True,
        "pin": "0000",
        "launch_mode": "simulate",  # simulate | live
        "youtube_app": "",  # default YouTube app: trailers and casts from phones go to it
        "ha_apps": [],  # Home Assistant apps added from the Apps page: music, protect, climate, lights
        "av_video": "",  # output profile id from display.py ("" = leave Windows as it is)
        "av_audio": "",
        "av_opts": {},  # the TV's Video and Audio menus (display.OPT_DEFAULTS): quality limit, decoding, sound filters, audio sync
        "adblock": {"engine": "adguard", "on": False, "prev_dns": []},  # see adblock.py
        "browser_path": "",
        "clock_24h": False,
        "android": {"runtime": "", "avd": ""},
        "idle_home_seconds": 0,
        "units": "fahrenheit",
        "location": {"name": "", "lat": None, "lon": None},
        "weather": {"show_on_media": True, "show_on_config": True},
        "discover": {"country": "US", "omdb_key": ""},  # OMDb key adds Metacritic scores
        "news": {
            "show_on_media": True,
            "show_on_config": True,
            "local_query": "",
            "topics": ["TOP", "TECHNOLOGY", "ENTERTAINMENT", "SPORTS"],
            "regional_query": "",
            "local_channels": {},
            "sources_off": [],
            "block": ["obituar", "obituary", "funeral home"],
        },
    },
    "apps": [
        _app("netflix", "Netflix", "https://www.netflix.com/browse", "netflix"),
        _app("prime", "Prime Video", "https://www.primevideo.com/", "prime"),
        _app("plex", "Plex", "https://app.plex.tv/desktop", "plex"),
        _app("disney", "Disney+", "https://www.disneyplus.com/", "disney"),
        _app("paramount", "Paramount+", "https://www.paramountplus.com/", "paramount"),
        _app("tubi", "Tubi", "https://tubitv.com/", "tubi"),
        _app("appletv", "Apple TV", "https://tv.apple.com/", "appletv"),
        _app("hbomax", "HBO Max", "https://play.hbomax.com/", "hbomax"),
        _app("browser", "Browser", "https://search.brave.com/", "browser", kind="browser"),
        _app("play", "App Store", "", "play", kind="store"),
    ],
    "home_cards": [
        {"id": "greeting", "hidden": False},
        {"id": "weather", "hidden": False},
        {"id": "apps", "hidden": False},
        {"id": "discover", "hidden": False},
        {"id": "news", "hidden": False},
        {"id": "thermostats", "hidden": False},
        {"id": "music", "hidden": False},
        {"id": "detections", "hidden": False},
        {"id": "cameras", "hidden": False},
        {"id": "lights", "hidden": False},
    ],
    "shortcuts": [
        {"id": "s1", "label": "Netflix", "action": "launch", "target": "netflix", "color": "#e50914", "icon": "movie"},
        {"id": "s2", "label": "Plex", "action": "launch", "target": "plex", "color": "#e5a00d", "icon": "video_library"},
        {"id": "s3", "label": "Disney+", "action": "launch", "target": "disney", "color": "#1b3f9e", "icon": "auto_awesome"},
        {"id": "s4", "label": "Weather", "action": "page", "target": "weather", "color": "#2bb59a", "icon": "partly_cloudy_day"},
        {"id": "s5", "label": "News", "action": "page", "target": "news", "color": "#4f8cff", "icon": "newspaper"},
        {"id": "s6", "label": "Browser", "action": "launch", "target": "browser", "color": "#fb542b", "icon": "travel_explore"},
    ],
    "cameras": [],
    "network": {"extra_subnets": [], "hosts": []},
    "ha": {
        "enabled": False,
        "url": "",
        "token": "",
        "demo": True,
        "features": {
            "greeting_stats": True,
            "detections": True,
            "cameras": True,
            "lights": True,
            "thermostats": True,
            "music": True,
        },
        "entities": {"cameras": [], "lights": [], "climate": [], "media_players": [], "detections": []},
    },
}

_lock = threading.RLock()
STATE: dict = {}
SESSIONS: dict[str, float] = {}
SESSION_TTL = 7 * 24 * 3600
STATUS = {"page": "home", "app": None, "app_name": None, "since": time.time(), "cast": {"pending": None, "active": None},
          "appview": "full"}  # full | menu (the in-app menu is open) | pip (the app floats over the dashboard)
CAST_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "casts")


def _cast_changed():
    STATUS["cast"] = CASTS.public()
    broadcast({"type": "status", "status": STATUS})


CASTS = cast.Casts(_cast_changed)


def cast_request(url="", text="", title="", sender=""):
    url = url or cast.find_url(text)
    kind, payload = cast.classify(url)
    if not kind:
        return {"ok": False, "error": payload}
    c = CASTS.request(kind, payload, title or ("" if kind == "youtube" else os.path.basename(urlparse(url).path)), sender)
    return {"ok": True, "cast": c}


def cast_answer(cid, accept):
    c = CASTS.answer(cid, accept)
    if c and c["kind"] == "youtube":
        r = play_youtube(c["video"])
        if r.get("mode") == "app":
            c["mode"] = "app"
            c["app_name"] = r.get("message", "")
            _cast_changed()
    return {"ok": True, "cast": c}


def cast_stop(cid=None):
    a = CASTS.active
    if a and a.get("mode") == "app" and STATUS.get("app"):
        close_app()
    return {"ok": CASTS.stop(cid)}


def _merge_defaults(dst, src):
    for k, v in src.items():
        if k not in dst:
            dst[k] = copy.deepcopy(v)
        elif isinstance(v, dict) and isinstance(dst[k], dict):
            _merge_defaults(dst[k], v)


def load_state():
    global STATE
    os.makedirs(DATA, exist_ok=True)
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            STATE = json.load(f)
    except (OSError, ValueError):
        STATE = copy.deepcopy(DEFAULT_STATE)
    _merge_defaults(STATE, DEFAULT_STATE)
    # make sure every built-in card exists
    profiles.add_missing_cards(STATE["home_cards"], DEFAULT_STATE["home_cards"])
    profiles.ensure(STATE)
    save_state()


def save_state():
    with _lock:
        tmp = STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(STATE, f, indent=2)
        os.replace(tmp, STATE_FILE)
        STATE["version"] = STATE.get("version", 1)


def public_state(pid=None):
    with _lock:
        s = copy.deepcopy(STATE)
        prof = copy.deepcopy(profiles.get(STATE, pid))
    s = profiles.view(s, prof, DEFAULT_STATE["home_cards"])
    s["settings"]["pin_set"] = bool(s["settings"].get("pin"))
    s["settings"]["pin_is_default"] = s["settings"].get("pin") == "0000"
    s["settings"].pop("pin", None)
    s["ha"]["token_set"] = bool(s["ha"].get("token"))
    s["cameras"] = [cams.public(c) for c in s.get("cameras", [])]
    for h in s["network"]["hosts"]:
        h["password_set"] = bool(h.pop("password", ""))
    s["ha"].pop("token", None)
    s["settings"]["discover"] = {"country": s["settings"].get("discover", {}).get("country", "US"), "omdb_key_set": bool(s["settings"].get("discover", {}).get("omdb_key"))}
    for a in s["apps"]:
        if a.get("wrap"):
            a["wrap"].pop("log", None)
    s["status"] = STATUS
    s["server"] = {"version": VERSION, "platform": sys.platform, "live_capable": launcher.LIVE_CAPABLE, "vlc": bool(vlcengine.find_vlc())}
    return s


def bump():
    """Tell every connected dashboard the state changed."""
    with _lock:
        STATE["version"] = int(STATE.get("version", 1)) + 1
        save_state()
    broadcast({"type": "state", "version": STATE["version"]})


def find_app(app_id):
    for a in STATE["apps"]:
        if a["id"] == app_id:
            return a
    return None


def slug(name):
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "app"
    base, n = s, 2
    while find_app(s):
        s = f"{base}-{n}"
        n += 1
    return s


# --------------------------------------------------------------------------
# Live events (Server-Sent Events)
# --------------------------------------------------------------------------

CLIENTS: dict[str, dict] = {}
_clients_lock = threading.Lock()


def broadcast(msg, role=None):
    data = json.dumps(msg)
    with _clients_lock:
        for c in list(CLIENTS.values()):
            if role is None or c["role"] == role or (role == "remote" and c["role"] == "mirror"):
                c["q"].put(data)


def devices():
    with _clients_lock:
        return [
            {"id": cid, "role": c["role"], "name": c["name"], "ip": c["ip"], "since": c["since"]}
            for cid, c in CLIENTS.items() if c["role"] != "mirror"
        ]


def broadcast_devices():
    broadcast({"type": "devices", "devices": devices()})


# --------------------------------------------------------------------------
# Commands from remotes
# --------------------------------------------------------------------------

KEY_ACTIONS = {"up", "down", "left", "right", "ok", "back", "home", "ok_hold", "menu"}
MEDIA_ACTIONS = {"vol_up", "vol_down", "mute", "playpause", "next", "prev"}


def run_command(cmd: dict, source="remote"):
    action = cmd.get("action", "")
    value = cmd.get("value")
    live = STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE
    result = {"ok": True, "action": action}

    if action == "launch":
        return launch_app(value)
    if STATUS.get("app") and action != "home" and (STATUS.get("appview", "full") != "full" or action == "menu"):
        # Menu opens the in-app menu on the dashboard; while it (or picture-in-picture) is up, every key drives the dashboard
        if action in KEY_ACTIONS or action in ("page", "select", "pointer", "click", "scroll", "text"):
            broadcast({"type": "command", "action": action, "value": value, "from": source}, role="media" if action in ("pointer", "click", "scroll", "select") else None)
            return result
    if action == "back" and STATUS.get("app") and live and (launcher._running.get("android") or launcher._running.get("native")):
        launcher.nav_key("back")  # Back moves around inside the Android or Windows app; Home leaves it
        return result
    if action in ("home", "back") and STATUS.get("app"):
        close_app()  # leaving the running app is the whole effect of this key press
        return result
    if action in MEDIA_ACTIONS:
        if live:
            launcher.media_key(action)
        broadcast({"type": "command", "action": action, "from": source})
        return result
    if action == "text":
        if live and STATUS.get("app"):
            launcher.type_text(str(value or ""))
        broadcast({"type": "command", "action": "text", "value": value, "from": source})
        return result
    if action in ("pointer", "click", "scroll"):  # the Remote's touchpad (cursor mode)
        v = value if isinstance(value, dict) else {}
        dx = max(-400.0, min(400.0, float(v.get("dx", 0) or 0)))
        dy = max(-400.0, min(400.0, float(v.get("dy", 0) or 0)))
        if live and STATUS.get("app"):
            launcher.mouse({"pointer": "move"}.get(action, action), dx, dy)  # the app is in front: drive the real mouse
        broadcast({"type": "command", "action": action, "value": {"dx": dx, "dy": dy}, "from": source}, role="media")
        return result
    if action == "select":  # the Remote's tap-to-select preview moves the TV's highlight
        broadcast({"type": "command", "action": "select", "value": str(value or "")[:80], "from": source}, role="media")
        return result
    if action in KEY_ACTIONS or action == "page":
        if live and STATUS.get("app") and action in KEY_ACTIONS:
            launcher.nav_key(action)  # drive the wrapped app itself
        broadcast({"type": "command", "action": action, "value": value, "from": source})
        return result
    return {"ok": False, "error": f"unknown action {action!r}"}


def play_youtube(video_id):
    """Hand a YouTube video to the default YouTube app (SmartTube, ReVanced and the like) when one is set."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{6,20}", video_id or ""):
        return {"ok": False, "error": "bad video id"}
    aid = STATE["settings"].get("youtube_app", "")
    app = find_app(aid) if aid else None
    live = STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE
    if not app or not live:
        return {"ok": True, "mode": "inline"}
    url = f"https://www.youtube.com/watch?v={video_id}"
    pkg = (app.get("wrap") or {}).get("android_package") or (app.get("wrap") or {}).get("apk_package")
    if (app.get("wrap") or {}).get("install_mode") == "android" and pkg:
        r = launch_app(app["id"])  # brings the emulator and the app to the front
        if r.get("ok"):
            try:
                r = android.open_url(STATE["settings"], pkg, url)
            except Exception as e:  # noqa: BLE001
                r = {"ok": False, "error": str(e)}
        return {"ok": True, "mode": "app", "message": f"Playing in {app['name']}"} if r.get("ok") else {"ok": True, "mode": "inline"}
    r = launch_app(app["id"], url)
    return {"ok": r.get("ok"), "mode": "app", "message": f"Playing in {app['name']}"} if r.get("ok") else {"ok": True, "mode": "inline"}


def launch_app(app_id, deep_url=None):
    with _lock:
        app = find_app(app_id)
    if not app:
        return {"ok": False, "error": "no such app"}
    if deep_url and app.get("url"):  # open a title directly (from Discover), only on the app's own site
        host = lambda u: ".".join((urlparse(u).hostname or "").split(".")[-2:])  # noqa: E731
        if urlparse(deep_url).scheme == "https" and host(deep_url) == host(app["url"]):
            app = dict(app, url=deep_url)
    if app["type"] == "store":
        broadcast({"type": "command", "action": "page", "value": "store"})
        return {"ok": True, "mode": "page"}
    mode = STATE["settings"]["launch_mode"]
    msg = ""
    if mode == "live" and launcher.LIVE_CAPABLE:
        try:
            msg = launcher.launch(app, STATE["settings"], ROOT)
        except Exception as e:  # noqa: BLE001
            return {"ok": False, "error": str(e)}
    else:
        mode = "simulate"
        msg = "Simulated launch (Live mode is off)."
    STATUS.update({"app": app["id"], "app_name": app["name"], "since": time.time(), "mode": mode})
    broadcast({"type": "launch", "app": app["id"], "name": app["name"], "mode": mode, "message": msg})
    broadcast({"type": "status", "status": STATUS})
    return {"ok": True, "mode": mode, "message": msg}


# --------------------------------------------------------------------------
# App Store: real Windows apps
# --------------------------------------------------------------------------

def _native_app(it, aumid):
    """Turn the dashboard app for this catalog entry into the installed Windows app (or add it)."""
    n = appstore.native_for(it, aumid)
    with _lock:
        a = next((x for x in STATE["apps"] if (x.get("native") or {}).get("catalog") == it["id"]), None) or find_app(it["id"])
        if a is None:
            a = {"id": slug(it["name"]) if find_app(it["id"]) else it["id"], "name": it["name"], "brand": it.get("brand") or "custom",
                 "color": it.get("color", "#2bb59a"), "icon": it.get("icon", "apps"), "hidden": False, "builtin": False, "url": it.get("web", "")}
            STATE["apps"].append(a)
        a.update(type="native", native=n, hidden=False)
    return a


def appstore_done(it, aumid, err):
    if not err:
        _native_app(it, aumid)
        bump()
    broadcast({"type": "appstore", "id": it["id"], "ok": not err, "message": err or f"{it['name']} is installed."})


def appstore_sync():
    """At start-up: built-in apps whose real Windows app is already installed switch to it."""
    changed = False
    with _lock:
        a = find_app("play")
        if a and a.get("name") == "Google Play":
            a["name"] = "App Store"
            changed = True
    for it in appstore.catalog():
        if it.get("web"):
            continue
        with _lock:
            a = find_app(it["id"])
        if not a or a.get("type") not in ("stream", "browser"):
            continue
        aumid = appstore.find_installed(it)
        if aumid:
            _native_app(it, aumid)
            changed = True
    if changed:
        bump()


def appstore_install(body):
    if STATE["settings"]["launch_mode"] != "live" or not launcher.LIVE_CAPABLE:
        return {"ok": False, "error": "Installing apps needs Live mode (Configuration > System)."}
    try:
        appstore.install(str(body.get("id", "")), appstore_done)
    except RuntimeError as e:
        return {"ok": False, "error": str(e)}
    return {"ok": True}


_scan = {"at": 0.0, "info": None}
_scan_lock = threading.Lock()


def av_menu(screen=None):
    """The TV's Video and Audio menus. The hardware scan is slow on Windows, so it is kept for 10 minutes."""
    with _scan_lock:
        if not _scan["info"] or time.time() - _scan["at"] > 600:
            _scan.update(info=display.scan(), at=time.time())
        info = _scan["info"]
    scr = None
    if isinstance(screen, (list, tuple)) and len(screen) >= 2:
        try:
            scr = (int(screen[0]), int(screen[1]), bool(screen[2]) if len(screen) > 2 else False)
        except (TypeError, ValueError):
            scr = None
    return display.av_menu(info, STATE["settings"], display.hdr_state(), scr)


def close_app():
    if STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE:
        launcher.close_running()
    STATUS.update({"app": None, "app_name": None, "since": time.time(), "appview": "full"})
    broadcast({"type": "closed"})
    broadcast({"type": "status", "status": STATUS})
    return {"ok": True}


# --------------------------------------------------------------------------
# App wrapper (uploads + install)
# --------------------------------------------------------------------------

PKG_EXT = {".exe", ".msi", ".zip", ".msix", ".appx", ".bat", ".cmd", ".lnk", ".apk"}


def inspect_package(path):
    ext = os.path.splitext(path)[1].lower()
    info = {"file": os.path.basename(path), "size": os.path.getsize(path), "kind": ext.lstrip("."), "candidates": []}
    if ext == ".zip":
        try:
            with zipfile.ZipFile(path) as z:
                info["candidates"] = [n for n in z.namelist() if n.lower().endswith(".exe")][:40]
        except zipfile.BadZipFile:
            info["error"] = "Not a valid zip file"
        info["suggest"] = "portable"
    elif ext == ".msi":
        info["suggest"] = "installer"
    elif ext == ".apk":
        info["suggest"] = "android"
        info["android"] = android.apk_info(path)
    elif ext == ".exe":
        low = path.lower()
        info["suggest"] = "installer" if any(w in low for w in ("setup", "install", "installer")) else "portable"
    else:
        info["suggest"] = "portable"
    return info


def wrap_log(app, line):
    app["wrap"].setdefault("log", []).append(f"{time.strftime('%H:%M:%S')}  {line}")
    app["wrap"]["log"] = app["wrap"]["log"][-200:]


def create_wrapped(body):
    name = (body.get("name") or "").strip() or "My App"
    pkg = os.path.basename(body.get("file") or "")
    mode = body.get("install_mode", "portable")  # portable | installer | existing | android
    if pkg.lower().endswith(".apk"):
        mode = "android"
    with _lock:
        app_id = slug(name)
        app = {
            "id": app_id,
            "name": name,
            "type": "wrapped",
            "brand": "custom",
            "color": body.get("color") or "#2bb59a",
            "icon": body.get("icon") or "apps",
            "hidden": False,
            "builtin": False,
            "wrap": {
                "package": pkg,
                "install_mode": mode,
                "exe_path": body.get("exe_path", ""),
                "zip_entry": body.get("zip_entry", ""),
                "args": body.get("args", ""),
                "silent_args": body.get("silent_args", ""),
                "title_match": body.get("title_match", ""),
                "borderless": bool(body.get("borderless", True)),
                "suppress_dialogs": bool(body.get("suppress_dialogs", True)),
                "topmost": bool(body.get("topmost", True)),
                "close_on_back": bool(body.get("close_on_back", True)),
                "hide_cursor": bool(body.get("hide_cursor", False)),
                "status": "ready",
                "log": [],
                "android_package": "",
            },
        }
        STATE["apps"].append(app)
        wrap_log(app, f"Created wrapper for {pkg or 'an existing program'} ({mode}).")
        prepare_wrapped(app)
    bump()
    return app


def prepare_wrapped(app):
    """Extract portable zips now; installers run later (only in live mode)."""
    w = app["wrap"]
    pkg_path = os.path.join(PACKAGES, w["package"]) if w["package"] else ""
    live = STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE
    if w["install_mode"] == "portable" and pkg_path.lower().endswith(".zip") and os.path.exists(pkg_path):
        dest = os.path.join(APPS_DIR, app["id"])
        os.makedirs(dest, exist_ok=True)
        with zipfile.ZipFile(pkg_path) as z:
            for m in z.infolist():
                target = os.path.realpath(os.path.join(dest, m.filename))
                if not target.startswith(os.path.realpath(dest)):
                    continue  # zip-slip guard
                z.extract(m, dest)
        if w.get("zip_entry"):
            w["exe_path"] = os.path.normpath(os.path.join(dest, w["zip_entry"]))
        wrap_log(app, f"Extracted portable package to data/apps/{app['id']}.")
    elif w["install_mode"] == "portable" and pkg_path and os.path.exists(pkg_path):
        w["exe_path"] = w["exe_path"] or pkg_path
        wrap_log(app, "Portable program: will run directly from the uploaded file.")
    elif w["install_mode"] == "installer":
        if live:
            w["status"] = "installing"
            wrap_log(app, "Running installer silently...")
            threading.Thread(target=_install_thread, args=(app, pkg_path), daemon=True).start()
        else:
            w["status"] = "pending_install"
            wrap_log(app, "Installer saved. It runs silently when Live mode is on (System page), then set the installed program path.")
    elif w["install_mode"] == "android":
        info = android.apk_info(pkg_path) if os.path.exists(pkg_path) else {}
        if info.get("package"):
            w["apk_package"] = info["package"]
            wrap_log(app, f"Android package {info['package']}" + (f" ({', '.join(info['native'])})" if info.get("native") else "") +
                     (" · made for Android TV" if info.get("tv") else ""))
        if live:
            w["status"] = "installing"
            wrap_log(app, "Starting the Android emulator and installing (the first start can take a few minutes)...")
            threading.Thread(target=_android_install_thread, args=(app, pkg_path), daemon=True).start()
        else:
            w["status"] = "pending_install"
            wrap_log(app, "APK saved. It's installed on the Android emulator when Live mode is on (System page): press Install.")
    elif w["install_mode"] == "existing":
        wrap_log(app, f"Using an already-installed program: {w['exe_path'] or '(path not set yet)'}")


def _android_install_thread(app, pkg_path):
    def log(line):
        with _lock:
            wrap_log(app, line)
        bump()
    try:
        pkg = android.install(STATE["settings"], pkg_path, log) or app["wrap"].get("apk_package")
        with _lock:
            app["wrap"]["android_package"] = pkg or app["wrap"].get("apk_package", "")
            app["wrap"]["status"] = "ready"
            wrap_log(app, f"Installed {app['wrap']['android_package']}. It opens full screen in the emulator.")
    except Exception as e:  # noqa: BLE001
        with _lock:
            app["wrap"]["status"] = "install_failed"
            wrap_log(app, f"Android install failed: {e}")
    bump()


def _install_thread(app, pkg_path):
    code, out = launcher.run_installer(pkg_path, app["wrap"].get("silent_args", ""))
    with _lock:
        wrap_log(app, f"Installer finished with exit code {code}. {out}".strip())
        app["wrap"]["status"] = "ready" if code == 0 else "install_failed"
        if code == 0 and not app["wrap"].get("exe_path"):
            found = launcher.guess_installed_exe(app["name"])
            if found:
                app["wrap"]["exe_path"] = found
                wrap_log(app, f"Found the installed program: {found}")
            else:
                wrap_log(app, "Set the installed program path on the App Wrapper page.")
    bump()


# --------------------------------------------------------------------------
# Store (Google Play) catalog
# --------------------------------------------------------------------------

def load_catalog():
    try:
        with open(CATALOG_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def store_add(body):
    cat = {c["id"]: c for c in load_catalog()}
    item = None
    if body.get("id") in cat:
        item = cat[body["id"]]
    elif body.get("play_url"):
        m = re.search(r"[?&]id=([A-Za-z0-9._]+)", body["play_url"])
        pkg = m.group(1) if m else ""
        for c in cat.values():
            if pkg and c.get("package") == pkg:
                item = c
                break
        if not item:
            if not pkg:
                return {"ok": False, "error": "That doesn't look like a Google Play app link (it needs ?id=...)."}
            name = (body.get("name") or pkg.split(".")[-1]).title()
            item = {"id": pkg, "name": name, "package": pkg, "url": body.get("web_url", ""), "color": "#3ddc84",
                    "android_only": not body.get("web_url")}
    if not item:
        return {"ok": False, "error": "Not found in the catalog."}
    with _lock:
        existing = [a for a in STATE["apps"] if a.get("store_id") == item["id"]]
        if existing:
            existing[0]["hidden"] = False
            app = existing[0]
        else:
            app = {
                "id": slug(item["name"]), "name": item["name"], "type": "android" if item.get("android_only") else "stream",
                "url": item.get("url", ""), "brand": "custom", "color": item.get("color", "#3ddc84"),
                "icon": item.get("icon", "apps"), "hidden": False, "builtin": False,
                "store_id": item["id"], "package": item.get("package", ""),
            }
            STATE["apps"].append(app)
    bump()
    return {"ok": True, "app": app}


# --------------------------------------------------------------------------
# Manifest for the Remote Dashboard PWA (home-screen shortcuts = widget-ish)
# --------------------------------------------------------------------------

def manifest():
    sc = []
    for s in STATE["shortcuts"][:4]:
        val = f"{s['action']}:{s.get('target', '')}"
        sc.append({"name": s["label"], "short_name": s["label"][:12], "url": f"/remote?do={val}",
                   "icons": [{"src": "/shared/icon-192.png", "sizes": "192x192", "type": "image/png"}]})
    return {
        "name": "Anything Remote",
        "short_name": "Remote",
        "start_url": "/remote",
        "scope": "/",
        "display": "standalone",
        "background_color": "#0b0f10",
        "theme_color": "#173b37",
        "icons": [
            {"src": "/shared/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/shared/icon-512.png", "sizes": "512x512", "type": "image/png"},
            {"src": "/shared/icon.svg", "sizes": "any", "type": "image/svg+xml"},
        ],
        "shortcuts": sc,
        "share_target": {"action": "/share", "method": "POST", "enctype": "multipart/form-data",
                         "params": {"title": "title", "text": "text", "url": "url",
                                    "files": [{"name": "media", "accept": ["video/*", "audio/*", "image/*"]}]}},
    }


def _err_svg(msg):
    import html as _h
    m = _h.escape(msg)[:120]
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#1a1d20"/>'
            f'<text x="320" y="170" text-anchor="middle" font-family="Segoe UI,Arial" font-size="22" fill="#9aa">No picture</text>'
            f'<text x="320" y="205" text-anchor="middle" font-family="Segoe UI,Arial" font-size="14" fill="#778">{m}</text></svg>').encode()


def _media_src_ok(src):
    """Only network media: UNC paths, or http(s)/rtsp on private addresses (DLNA servers)."""
    if src.startswith("\\\\"):
        return ".." not in src
    u = urllib.parse.urlparse(src)
    if u.scheme not in ("http", "https") or not u.hostname:
        return False
    try:
        ip = ipaddress.ip_address(socket.gethostbyname(u.hostname))
    except (OSError, ValueError):
        return False
    return ip.is_private and not ip.is_loopback


def lan_ips():
    ips = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(ips)


# --------------------------------------------------------------------------
# HTTP handler
# --------------------------------------------------------------------------

PAGES = {
    "/": "welcome.html",
    "/media": "media/index.html",
    "/config": "config/index.html",
    "/remote": "remote/index.html",
}


class Handler(BaseHTTPRequestHandler):
    server_version = "AnythingMediaPlayer/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quieter console
        if "/api/events" in self.path or self.path.startswith("/api/status"):
            return
        sys.stderr.write("%s  %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    # ---- helpers
    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_bytes(self, data, ctype, code=200, cache="no-cache"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_file(self, f, size, ctype):
        """Serve a file object with HTTP Range support (seeking in the video player)."""
        start, end = 0, size - 1
        rng = self.headers.get("Range", "")
        m = re.match(r"bytes=(\d*)-(\d*)", rng)
        if m and size:
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            elif m.group(2):
                start = max(0, size - int(m.group(2)))
            end = min(end, size - 1)
        length = max(0, end - start + 1)
        self.send_response(206 if m and size else 200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if m and size:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        try:
            f.seek(start)
            left = length
            while left > 0:
                chunk = f.read(min(1 << 20, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        finally:
            f.close()

    def proxy_stream(self, url, key=None, ctype=None):
        """Pass a local VLC stream through to the browser until it hangs up."""
        try:
            up = urllib.request.urlopen(url, timeout=20)
        except OSError as e:
            return self.send_json({"ok": False, "error": f"Stream not ready: {e}"}, 502)
        self.send_response(200)
        self.send_header("Content-Type", ctype or up.headers.get("Content-Type", "application/octet-stream"))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            while True:
                chunk = up.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
                if key:
                    vlcengine.touch(key)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            up.close()
        self.close_connection = True

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0:
            return {}
        if n > 2_000_000:
            raise ValueError("body too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def authed(self):
        if not STATE["settings"].get("pin"):
            return True
        tok = self.headers.get("X-AMP-Token", "")
        exp = SESSIONS.get(tok)
        return bool(exp and exp > time.time())

    def need_auth(self):
        if self.authed():
            return False
        self.send_json({"ok": False, "error": "Sign in to the Configuration Dashboard first."}, 401)
        return True

    # ---- static
    def serve_static(self, path):
        if path in PAGES:
            rel = PAGES[path]
        elif path.rstrip("/") in PAGES:
            rel = PAGES[path.rstrip("/")]
        else:
            rel = path.lstrip("/")
        full = os.path.realpath(os.path.join(WEB, rel))
        if not full.startswith(os.path.realpath(WEB)) or not os.path.isfile(full):
            return self.send_json({"ok": False, "error": "not found"}, 404)
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript") or ctype.endswith("json"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            self.send_bytes(f.read(), ctype)

    # ---- SSE
    def serve_events(self, qs):
        cid = uuid.uuid4().hex[:10]
        q: queue.Queue = queue.Queue()
        role = (qs.get("role", ["remote"])[0])[:12]
        name = (qs.get("name", [""])[0])[:40] or self.client_address[0]
        with _clients_lock:
            CLIENTS[cid] = {"q": q, "role": role, "name": name, "ip": self.client_address[0], "since": time.time()}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        broadcast_devices()
        try:
            self.wfile.write(f"data: {json.dumps({'type': 'hello', 'id': cid, 'version': STATE['version'], 'status': STATUS})}\n\n".encode())
            self.wfile.flush()
            while True:
                try:
                    data = q.get(timeout=15)
                    self.wfile.write(f"data: {data}\n\n".encode())
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with _clients_lock:
                CLIENTS.pop(cid, None)
            broadcast_devices()
        self.close_connection = True

    # ---- routing
    def do_GET(self):
        u = urlparse(self.path)
        p, qs = u.path, parse_qs(u.query)
        try:
            if p == "/api/events":
                return self.serve_events(qs)
            if p == "/api/state":
                return self.send_json(public_state(qs.get("profile", [None])[0]))
            if p.startswith("/casts/"):
                fn = os.path.basename(p)
                full = os.path.join(CAST_DIR, fn)
                if not re.fullmatch(r"[0-9a-f]{16}\.\w+", fn) or not os.path.isfile(full):
                    return self.send_json({"ok": False, "error": "not found"}, 404)
                with open(full, "rb") as f:
                    return self.send_file(f, os.path.getsize(full), mimetypes.guess_type(full)[0] or "application/octet-stream")
            if p == "/api/profiles":
                return self.send_json({"ok": True, "active": STATE["active_profile"], "pfps": profiles.PFPS,
                                       "profiles": [profiles.public(x) for x in STATE["profiles"]]})
            if p == "/api/session":
                return self.send_json({"ok": self.authed(), "pin_required": bool(STATE["settings"].get("pin"))})
            if p == "/api/system":
                return self.send_json({
                    "ok": True, "ips": lan_ips(), "port": self.server.server_address[1], "version": VERSION,
                    "platform": sys.platform, "live_capable": launcher.LIVE_CAPABLE,
                    "browsers": launcher.find_browsers(), "devices": devices(),
                })
            if p == "/api/devices":
                return self.send_json({"ok": True, "devices": devices()})
            if p in ("/api/discover", "/api/discover/title"):  # Discover card (JustWatch catalog, ratings from every source)
                q = {k: v[0] for k, v in qs.items()}
                dc = STATE["settings"]["discover"]
                apps = [{"id": a["id"], "name": a["name"]} for a in STATE["apps"] if a.get("type") not in ("store",)]
                key, country = dc.get("omdb_key", ""), dc.get("country", "US")
                try:
                    if p == "/api/discover/title":
                        return self.send_json({"ok": True, **discover.title(apps, q.get("id", ""), key, country)})
                    src = q.get("src") if q.get("src") in discover.SOURCES else "jw"
                    f = {k: q[k] for k in ("type", "genre", "app", "year", "sort") if q.get(k)}
                    view = q.get("view", "home")
                    if view == "new":
                        r = discover.new(apps, f, src, key, country)
                    elif view == "popular":
                        r = discover.popular(apps, f, src, key, country, int(q.get("page", 1)))
                    else:
                        r = discover.home(apps, f, src, key, country)
                    return self.send_json({"ok": True, "view": view, "src": src, "mc_key": bool(key), **r})
                except Exception as e:  # noqa: BLE001
                    return self.send_json({"ok": False, "error": f"Couldn't reach JustWatch ({e})"})
            if p == "/api/ytapps":  # YouTube apps store (official GitHub releases)
                names = {a["name"].lower() for a in STATE["apps"]}
                return self.send_json({"ok": True, "apps": ytapps.listing(names), "youtube_app": STATE["settings"].get("youtube_app", "")})
            if p == "/api/weather":
                loc = STATE["settings"]["location"]
                units = profiles.get(STATE, qs.get("profile", [None])[0]).get("prefs", {}).get("units") or STATE["settings"]["units"]
                return self.send_json(feeds.weather(loc.get("lat"), loc.get("lon"), units))
            if p == "/api/geocode":
                return self.send_json(feeds.geocode(qs.get("q", [""])[0]))
            if p == "/api/news":
                topic = qs.get("topic", ["TOP"])[0]
                q = qs.get("q", [""])[0]
                if topic == "LOCAL":
                    q = STATE["settings"]["news"].get("local_query") or STATE["settings"]["location"].get("name") or ""
                return self.send_json(feeds.news(topic, q))
            if p == "/api/catalog":
                return self.send_json({"ok": True, "items": load_catalog()})
            if p == "/api/appstore":
                return self.send_json({"ok": True, "items": appstore.listing(STATE["apps"]),
                                       "live": STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE})
            if p == "/api/ha/data":
                return self.send_json(ha.dashboard_data(STATE["ha"]))
            if p == "/api/ha/entities":
                if self.need_auth():
                    return
                return self.send_json(ha.entities(STATE["ha"]))
            if p == "/api/ha/test":
                if self.need_auth():
                    return
                return self.send_json(ha.test(STATE["ha"]))
            if p.startswith("/api/ha/camera/"):
                ent = unquote(p.rsplit("/", 1)[1])
                data, ctype = ha.camera_image(STATE["ha"], ent)
                return self.send_bytes(data, ctype, cache="no-store")
            if p.startswith("/api/apps/") and p.endswith("/log"):
                if self.need_auth():
                    return
                app = find_app(p.split("/")[3])
                return self.send_json({"ok": bool(app), "log": (app or {}).get("wrap", {}).get("log", [])})
            if p == "/api/android":
                st = android.status(STATE["settings"])
                st["launch_error"] = launcher._running.get("error")
                return self.send_json({"ok": True, **st})
            if p == "/api/newsx":
                return self.send_json(feeds.newsx(STATE["settings"]))
            if p == "/api/reader":
                return self.send_json(feeds.reader(qs.get("u", [""])[0]))
            if p == "/api/cams":
                return self.send_json({"ok": True, "cameras": [cams.public(c) for c in STATE["cameras"]]})
            if p.startswith("/api/cams/") and p.count("/") == 4:
                cid, what = p.split("/")[3], p.split("/")[4]
                cam = next((c for c in STATE["cameras"] if c["id"] == cid), None)
                if not cam:
                    return self.send_json({"ok": False, "error": "no such camera"}, 404)
                if what == "snapshot":
                    try:
                        data, ctype = cams.snapshot(cam)
                    except Exception as e:  # noqa: BLE001
                        return self.send_bytes(_err_svg(str(e)), "image/svg+xml", cache="no-store")
                    return self.send_bytes(data, ctype, cache="no-store")
                if what == "mjpeg":
                    key = "cam-" + cid
                    try:
                        url = vlcengine.stream(key, cams.rtsp_source(cam), "mjpeg")
                    except Exception as e:  # noqa: BLE001
                        return self.send_bytes(_err_svg(str(e)), "image/svg+xml", cache="no-store")
                    return self.proxy_stream(url, key)
            if p == "/api/cams-discover":
                if self.need_auth():
                    return
                return self.send_json({"ok": True, "found": cams.onvif_discover()})
            if p == "/api/net/state":
                st = netfs.scan_state()
                return self.send_json({"ok": True, **st, "hosts": [{k: v for k, v in h.items() if k != "password"} for h in STATE["network"]["hosts"]]})
            if p == "/api/net/scan":
                net = STATE["network"]
                threading.Thread(target=netfs.scan, args=(lan_ips(), net["extra_subnets"], net["hosts"]), daemon=True).start()
                return self.send_json({"ok": True, "started": True})
            if p == "/api/net/shares":
                host = qs.get("host", [""])[0]
                h = next((x for x in STATE["network"]["hosts"] if x.get("ip") == host), {})
                return self.send_json(netfs.shares(host, h.get("user", ""), h.get("password", "")))
            if p == "/api/net/list":
                return self.send_json(netfs.listdir(qs.get("path", [""])[0]))
            if p == "/api/net/dlna":
                try:
                    return self.send_json(netfs.dlna_browse(qs.get("loc", [""])[0], qs.get("id", ["0"])[0]))
                except Exception as e:  # noqa: BLE001
                    return self.send_json({"ok": False, "error": f"The server didn't answer: {e}"})
            if p == "/api/net/probe":
                return self.send_json({"ok": True, "found": netfs.probe_dlna_ip(qs.get("ip", [""])[0])})
            if p == "/api/net/file":
                path = qs.get("path", [""])[0]
                try:
                    f, size = netfs.open_file(path)
                except OSError:
                    return self.send_json({"ok": False, "error": "File not found"}, 404)
                return self.send_file(f, size, mimetypes.guess_type(path)[0] or "application/octet-stream")
            if p == "/api/net/transcode":
                src = qs.get("src", [""])[0]
                if not _media_src_ok(src):
                    return self.send_json({"ok": False, "error": "Only network files can be played."}, 400)
                t = int(float(qs.get("t", ["0"])[0] or 0))
                key = "tx-" + qs.get("sid", ["tv"])[0][:16]
                try:
                    url = vlcengine.stream(key, src, "webm", start_at=t)
                except Exception as e:  # noqa: BLE001
                    return self.send_json({"ok": False, "error": str(e)}, 500)
                return self.proxy_stream(url, key, "video/webm")
            if p == "/manifest.webmanifest":
                return self.send_bytes(json.dumps(manifest()).encode(), "application/manifest+json")
            if p == "/sw.js":
                return self.serve_static("/remote/sw.js")
            return self.serve_static(p)
        except Exception as e:  # noqa: BLE001
            return self.send_json({"ok": False, "error": str(e)}, 500)

    def do_PUT(self):
        u = urlparse(self.path)
        if u.path == "/api/cast/upload":  # a photo, song or video picked in the Remote's Cast sheet
            q = parse_qs(u.query)
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > 2 * 1024**3:
                return self.send_json({"ok": False, "error": "File is empty or larger than 2 GB."}, 400)
            name = os.path.basename(q.get("name", ["file"])[0])
            if not cast.kind_of_name(name):
                self.rfile.read(n)
                return self.send_json({"ok": False, "error": "Cast a video, song or photo."}, 400)
            data = self.rfile.read(n)
            fn, kind = cast.save_upload(CAST_DIR, name, data)
            c = CASTS.request(kind, {"src": "/casts/" + fn}, os.path.splitext(name)[0], q.get("from", [""])[0])
            return self.send_json({"ok": True, "cast": c})
        if u.path != "/api/upload":
            return self.send_json({"ok": False, "error": "not found"}, 404)
        if self.need_auth():
            return
        name = os.path.basename(parse_qs(u.query).get("name", ["package.bin"])[0])
        name = re.sub(r"[^A-Za-z0-9._ -]", "_", name)[:120]
        if os.path.splitext(name)[1].lower() not in PKG_EXT:
            return self.send_json({"ok": False, "error": "Upload an .exe, .msi, .zip, .msix, .appx, .bat, .cmd, .lnk or .apk file."}, 400)
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > 8 * 1024**3:
            return self.send_json({"ok": False, "error": "File is empty or larger than 8 GB."}, 400)
        os.makedirs(PACKAGES, exist_ok=True)
        dest = os.path.join(PACKAGES, name)
        left = n
        with open(dest, "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(1 << 20, left))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            return self.send_json({"ok": False, "error": "Upload was cut off."}, 400)
        return self.send_json({"ok": True, **inspect_package(dest)})

    def do_POST(self):
        p = urlparse(self.path).path
        if p == "/share":  # Android share sheet -> Anything Remote (Web Share Target)
            return self.share_target()
        try:
            body = self.read_json()
        except ValueError:
            return self.send_json({"ok": False, "error": "bad json"}, 400)
        try:
            return self.route_post(p, body)
        except Exception as e:  # noqa: BLE001
            return self.send_json({"ok": False, "error": str(e)}, 500)

    def share_target(self):
        import email.parser
        import email.policy
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > 2 * 1024**3:
            return self.send_json({"ok": False, "error": "Nothing shared, or larger than 2 GB."}, 400)
        raw = self.rfile.read(n)
        msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(
            b"Content-Type: " + (self.headers.get("Content-Type") or "").encode() + b"\r\n\r\n" + raw)
        fields, r = {}, {"ok": False, "error": "Nothing to cast."}
        for part in msg.iter_parts() if msg.is_multipart() else []:
            nm, fn = part.get_param("name", header="content-disposition"), part.get_filename()
            data = part.get_payload(decode=True) or b""
            if fn and data:
                saved, kind = cast.save_upload(CAST_DIR, fn, data)
                if saved:
                    r = {"ok": True, "cast": CASTS.request(kind, {"src": "/casts/" + saved}, os.path.splitext(fn)[0], "Shared from a phone")}
                    break
            elif nm:
                fields[nm] = data.decode("utf-8", "replace")
        if not r["ok"] and (fields.get("url") or fields.get("text")):
            r = cast_request(fields.get("url", ""), fields.get("text", ""), fields.get("title", ""), "Shared from a phone")
        from urllib.parse import quote
        self.send_response(303)
        self.send_header("Location", "/remote?cast=" + ("sent" if r["ok"] else quote(r.get("error", "failed"))))
        self.send_header("Content-Length", "0")
        self.end_headers()

    def route_post(self, p, body):
        s = STATE["settings"]
        # ----- open to any LAN device (TV + remotes)
        if p == "/api/login":
            if not s.get("pin") or str(body.get("pin", "")) == s["pin"]:
                tok = secrets.token_urlsafe(24)
                SESSIONS[tok] = time.time() + SESSION_TTL
                return self.send_json({"ok": True, "token": tok})
            time.sleep(0.6)
            return self.send_json({"ok": False, "error": "Wrong PIN"}, 403)
        if p == "/api/profile/switch":  # TV or remote: change who is using the TV
            with _lock:
                prof = next((x for x in STATE["profiles"] if x["id"] == body.get("id")), None)
                if not prof:
                    return self.send_json({"ok": False, "error": "No such profile"}, 404)
                if not profiles.pin_ok(prof, body.get("pin")):
                    time.sleep(0.5)
                    return self.send_json({"ok": False, "error": "Wrong PIN", "pin_required": True}, 403)
                STATE["active_profile"] = prof["id"]
            bump()
            broadcast({"type": "profile", "profile": profiles.public(prof)})
            return self.send_json({"ok": True, "profile": profiles.public(prof)})
        if p == "/api/command":
            return self.send_json(run_command(body, body.get("from", "remote")))
        if p == "/api/launch":
            return self.send_json(launch_app(body.get("id"), body.get("url")))
        if p == "/api/close":
            return self.send_json(close_app())
        if p == "/api/status":
            STATUS.update({k: v for k, v in body.items() if k in ("page", "focus", "editing", "overlay", "disc")})
            broadcast({"type": "status", "status": STATUS}, role="remote")
            return self.send_json({"ok": True})
        if p == "/api/adblock/toggle":  # the TV's switch (and Configuration's)
            live = s["launch_mode"] == "live" and launcher.LIVE_CAPABLE
            with _lock:
                r = adblock.set_on(s["adblock"], bool(body.get("on")), live)
            save_state(); bump()
            return self.send_json(r)
        if p == "/api/cast":  # cast a link to the TV (asks on the TV first)
            return self.send_json(cast_request(str(body.get("url", "")), str(body.get("text", "")), str(body.get("title", "")), str(body.get("from", ""))[:60]))
        if p == "/api/cast/answer":
            return self.send_json(cast_answer(str(body.get("id", "")), bool(body.get("accept"))))
        if p == "/api/cast/stop":
            return self.send_json(cast_stop(body.get("id")))
        if p == "/api/youtube-default":  # an app's context menu: the default YouTube app
            aid = str(body.get("id", ""))
            if aid and not find_app(aid):
                return self.send_json({"ok": False, "error": "No such app"}, 404)
            with _lock:
                s["youtube_app"] = "" if s.get("youtube_app") == aid else aid
            save_state(); bump()
            return self.send_json({"ok": True, "youtube_app": s["youtube_app"]})
        if p == "/api/ytapps/install":
            return self.send_json(ytapps.install(str(body.get("id", "")), PACKAGES, create_wrapped, lambda: broadcast({"type": "ytapps"})))
        if p == "/api/discover/trailer":  # trailers play in the default YouTube app when one is set, else on the dashboard
            return self.send_json(play_youtube(str(body.get("id", ""))))
        if p == "/api/ha/apps":  # add or remove a Home Assistant app (needs a linked Home Assistant server)
            aid, on = str(body.get("id", "")), bool(body.get("on"))
            if aid not in ("music", "protect", "climate", "lights"):
                return self.send_json({"ok": False, "error": "Unknown app"}, 400)
            if on and not STATE["ha"].get("enabled"):
                return self.send_json({"ok": False, "error": "Link a Home Assistant server first."}, 400)
            with _lock:
                cur = set(STATE["settings"].get("ha_apps", []))
                (cur.add if on else cur.discard)(aid)
                STATE["settings"]["ha_apps"] = sorted(cur)
            bump()
            return self.send_json({"ok": True, "ha_apps": STATE["settings"]["ha_apps"]})
        if p == "/api/layout":  # select+hold edits made on the TV, the remote, or Configuration (per profile)
            with _lock:
                profiles.apply_layout(profiles.get(STATE, body.get("profile")), body,
                                      {c["id"] for c in DEFAULT_STATE["home_cards"]}, {x["id"] for x in STATE["apps"]})
            bump()
            return self.send_json({"ok": True})
        if p == "/api/ha/service":
            return self.send_json(ha.call_service(STATE["ha"], body))
        if p == "/api/store/add":
            return self.send_json(store_add(body))
        if p == "/api/appstore/install":
            return self.send_json(appstore_install(body))
        if p == "/api/net/vlc":  # open real VLC full screen on the TV (Live mode)
            src = body.get("src", "")
            if not _media_src_ok(src):
                return self.send_json({"ok": False, "error": "Only network files can be played."}, 400)
            if STATE["settings"]["launch_mode"] != "live" or not launcher.LIVE_CAPABLE:
                return self.send_json({"ok": False, "error": "Opening VLC itself needs Live mode (Configuration > System). Playing in the dashboard player instead."})
            try:
                launcher.play_in_vlc(src, vlcengine.find_vlc(), display.vlc_args(STATE["settings"]))
            except Exception as e:  # noqa: BLE001
                return self.send_json({"ok": False, "error": str(e)})
            STATUS.update({"app": "vlc", "app_name": "VLC", "since": time.time(), "mode": "live"})
            broadcast({"type": "status", "status": STATUS})
            return self.send_json({"ok": True})
        if p == "/api/net/stop":
            vlcengine.stop("tx-" + str(body.get("sid", "tv"))[:16])
            return self.send_json({"ok": True})

        if p == "/api/appview":  # the in-app menu or picture-in-picture moved the app's window
            view = str(body.get("view", "full"))
            if view not in ("full", "menu", "pip") or not STATUS.get("app"):
                view = "full"
            rect = body.get("rect")
            rect = [float(v) for v in rect][:4] if isinstance(rect, list) and len(rect) == 4 else None
            if s["launch_mode"] == "live" and launcher.LIVE_CAPABLE and STATUS.get("app"):
                try:
                    launcher.place_app(view, rect)
                except Exception as e:  # noqa: BLE001
                    print("appview:", e)
            STATUS["appview"] = view
            broadcast({"type": "status", "status": STATUS}, role="remote")
            return self.send_json({"ok": True, "view": view})
        if p == "/api/av":  # the TV's Video and Audio menus: change one setting, get the menus back
            live = s["launch_mode"] == "live" and launcher.LIVE_CAPABLE
            r = {"ok": True}
            with _lock:
                if "video" in body:
                    vid = str(body["video"])
                    r = display.apply_video(vid, live) if vid else {"ok": True}
                    if r.get("ok"):
                        s["av_video"] = vid
                if "audio" in body:
                    s["av_audio"] = str(body["audio"]) if body["audio"] in ("", *[a["id"] for a in display.audio_list()]) else ""
                if body.get("opt") in display.OPT_DEFAULTS:
                    k, v = body["opt"], body.get("value")
                    d = display.OPT_DEFAULTS[k]
                    opts = s.setdefault("av_opts", {})
                    if isinstance(d, bool):
                        opts[k] = bool(v)
                    elif isinstance(d, int):
                        opts[k] = max(-500, min(500, int(v or 0)))
                    else:
                        opts[k] = str(v or "") if str(v or "") in [q[0] for q in display.QUALITY] else ""
            if body.get("keep"):
                r = display.keep_pending_cancel()
            if "hdr" in body:
                r = display.set_hdr(bool(body["hdr"]), live)
            save_state()
            return self.send_json({**r, "menu": av_menu(body.get("screen"))})

        # ----- Configuration Dashboard only
        if self.need_auth():
            return
        if p == "/api/adblock":  # Configuration: engines, versions, which one is in use
            return self.send_json({"ok": True, **adblock.status(s["adblock"])})
        if p == "/api/adblock/engine":
            live = s["launch_mode"] == "live" and launcher.LIVE_CAPABLE
            with _lock:
                r = adblock.switch(s["adblock"], str(body.get("engine", "")), live)
            save_state(); bump()
            return self.send_json(r)
        if p == "/api/adblock/install":  # fetch or update an engine from its official GitHub release
            eng = str(body.get("engine", ""))
            if eng not in adblock.ENGINES:
                return self.send_json({"ok": False, "error": "Unknown ad blocker"}, 400)
            return self.send_json(adblock.install(eng))
        if p == "/api/display/scan":  # what this PC's GPU, ports and displays can do, and the profiles
            info = display.scan()
            info["audio_profiles"] = display.audio_list()
            info["chosen"] = {"video": s.get("av_video", ""), "audio": s.get("av_audio", "")}
            return self.send_json({"ok": True, **info})
        if p == "/api/display/apply":
            r = {"ok": True}
            with _lock:
                if "audio" in body:
                    s["av_audio"] = str(body["audio"])
                if "video" in body:
                    vid = str(body["video"])
                    live = s["launch_mode"] == "live" and launcher.LIVE_CAPABLE
                    r = display.apply_video(vid, live) if vid else {"ok": True}
                    if r.get("ok"):
                        s["av_video"] = vid
            save_state()
            return self.send_json(r)
        if p == "/api/display/keep":
            return self.send_json(display.keep_pending_cancel())
        if p == "/api/settings":
            with _lock:
                if "pin" in body:
                    pin = str(body["pin"])
                    if pin and not re.fullmatch(r"\d{4,8}", pin):
                        return self.send_json({"ok": False, "error": "PIN must be 4 to 8 digits (or empty for no PIN)."}, 400)
                prof = profiles.get(STATE, body.get("profile"))
                for k, v in body.items():
                    if k in profiles.PREF_KEYS:
                        prof.setdefault("prefs", {})[k] = v
                        continue
                    if k == "news" and isinstance(v, dict) and "sources_off" in v:
                        prof.setdefault("prefs", {})["sources_off"] = list(v.pop("sources_off") or [])
                    if k in ("weather", "news", "location", "discover") and isinstance(v, dict):
                        s[k].update(v)
                    elif k in DEFAULT_STATE["settings"]:
                        s[k] = v
            bump()
            if body.get("launch_mode") == "live" or "browser_path" in body:  # start the hidden app window now so apps open instantly
                threading.Thread(target=launcher.prewarm, args=(s, ROOT), daemon=True).start()
            return self.send_json({"ok": True})
        if p == "/api/apps":
            a = body.get("app") or {}
            with _lock:
                cur = find_app(a.get("id", "")) if a.get("id") else None
                if cur:
                    for k in ("name", "url", "color", "icon"):
                        if k in a:
                            cur[k] = a[k]
                    if "hidden" in a:
                        profiles.apply_layout(profiles.get(STATE, body.get("profile")), {"apps_hidden": {cur["id"]: bool(a["hidden"])}}, set(), set())
                    if cur.get("wrap") and isinstance(a.get("wrap"), dict):
                        for k, v in a["wrap"].items():
                            if k not in ("log", "package", "status"):
                                cur["wrap"][k] = v
                else:
                    if not a.get("name"):
                        return self.send_json({"ok": False, "error": "Name is required"}, 400)
                    cur = {"id": slug(a["name"]), "name": a["name"], "type": a.get("type", "stream"),
                           "url": a.get("url", ""), "brand": "custom", "color": a.get("color", "#4f8cff"),
                           "icon": a.get("icon", "public"), "hidden": False, "builtin": False}
                    STATE["apps"].append(cur)
            bump()
            return self.send_json({"ok": True, "app": cur})
        if p == "/api/apps/order":
            with _lock:
                profiles.apply_layout(profiles.get(STATE, body.get("profile")), {"apps_order": body.get("order", [])}, set(), {x["id"] for x in STATE["apps"]})
            bump()
            return self.send_json({"ok": True})
        if p == "/api/apps/delete":
            with _lock:
                app = find_app(body.get("id", ""))
                if not app:
                    return self.send_json({"ok": False, "error": "no such app"}, 404)
                if app.get("builtin"):
                    profiles.apply_layout(profiles.get(STATE, body.get("profile")), {"apps_hidden": {app["id"]: True}}, set(), set())
                else:
                    STATE["apps"].remove(app)
            bump()
            return self.send_json({"ok": True})
        if p == "/api/wrap":
            app = create_wrapped(body)
            return self.send_json({"ok": True, "app": app})
        if p == "/api/wrap/install":
            app = find_app(body.get("id", ""))
            if not app or not app.get("wrap"):
                return self.send_json({"ok": False, "error": "no such wrapped app"}, 404)
            with _lock:
                prepare_wrapped(app)
            bump()
            return self.send_json({"ok": True})
        if p == "/api/shortcuts":
            sc = body.get("shortcuts", [])[:16]
            with _lock:
                STATE["shortcuts"] = [{
                    "id": x.get("id") or uuid.uuid4().hex[:6], "label": str(x.get("label", ""))[:24],
                    "action": x.get("action", "launch"), "target": x.get("target", ""),
                    "color": x.get("color", "#2bb59a"), "icon": x.get("icon", "bolt"),
                } for x in sc]
            bump()
            return self.send_json({"ok": True})
        if p == "/api/ha":
            with _lock:
                h = STATE["ha"]
                for k in ("enabled", "url", "demo"):
                    if k in body:
                        h[k] = body[k]
                if body.get("token"):
                    h["token"] = body["token"].strip()
                if body.get("clear_token"):
                    h["token"] = ""
                if isinstance(body.get("features"), dict):
                    h["features"].update(body["features"])
                if isinstance(body.get("entities"), dict):
                    h["entities"].update(body["entities"])
                h["url"] = h["url"].rstrip("/")
            bump()
            return self.send_json({"ok": True})
        if p == "/api/profiles":
            b = body.get("profile") or {}
            name = str(b.get("name", "")).strip()[:30]
            with _lock:
                prof = next((x for x in STATE["profiles"] if x["id"] == b.get("id")), None) if b.get("id") else None
                if not prof:
                    if not name:
                        return self.send_json({"ok": False, "error": "Give the profile a name."}, 400)
                    prof = profiles.create(STATE, name, b.get("pfp"), b.get("copy_from"))
                if name:
                    prof["name"] = name
                if b.get("pfp") in profiles.PFPS:
                    prof["pfp"] = b["pfp"]
                if "pin" in b:
                    pin = str(b["pin"] or "")
                    if pin and not re.fullmatch(r"\d{4}", pin):
                        return self.send_json({"ok": False, "error": "The PIN must be 4 digits."}, 400)
                    profiles.set_pin(prof, pin)
                out = profiles.public(prof)
            bump()
            return self.send_json({"ok": True, "profile": out})
        if p == "/api/profiles/delete":
            with _lock:
                if len(STATE["profiles"]) < 2:
                    return self.send_json({"ok": False, "error": "Keep at least one profile."}, 400)
                STATE["profiles"] = [x for x in STATE["profiles"] if x["id"] != body.get("id")]
                profiles.ensure(STATE)
            bump()
            return self.send_json({"ok": True})
        if p == "/api/cams":
            c = dict(body.get("cam") or {})
            if not c.get("name"):
                return self.send_json({"ok": False, "error": "Give the camera a name."}, 400)
            with _lock:
                old = next((x for x in STATE["cameras"] if x["id"] == c.get("id")), None)
                if old and not c.get("password"):
                    c["password"] = old.get("password", "")
                for k in ("stream_url", "snapshot_url", "url"):
                    if old and c.get(k, "").startswith("rtsp://***@"):
                        c[k] = old.get(k, "")
            if c.get("kind") == "onvif":
                try:
                    c.update(cams.onvif_resolve(c.get("host", ""), c.get("port", 80), c.get("user", ""), c.get("password", "")))
                except Exception as e:  # noqa: BLE001
                    return self.send_json({"ok": False, "error": f"ONVIF: {e}"})
            elif c.get("kind") == "rtsp":
                c["stream_url"] = c.get("url", "")
            elif c.get("kind") == "http":
                c["snapshot_url"] = c.get("url", "")
            keep = ("id", "name", "kind", "host", "port", "user", "password", "url", "stream_url", "snapshot_url", "enabled")
            c = {k: v for k, v in c.items() if k in keep}
            c.setdefault("enabled", True)
            with _lock:
                if old:
                    old.clear()
                    old.update(c)
                else:
                    c["id"] = uuid.uuid4().hex[:8]
                    STATE["cameras"].append(c)
            vlcengine.stop("cam-" + c["id"])
            bump()
            return self.send_json({"ok": True, "cam": cams.public(c)})
        if p == "/api/cams/delete":
            with _lock:
                STATE["cameras"] = [x for x in STATE["cameras"] if x["id"] != body.get("id")]
            vlcengine.stop("cam-" + str(body.get("id")))
            bump()
            return self.send_json({"ok": True})
        if p == "/api/network":
            with _lock:
                net = STATE["network"]
                if "extra_subnets" in body:
                    good = []
                    for n in body["extra_subnets"]:
                        try:
                            good.append(str(ipaddress.ip_network(n.strip(), strict=False)))
                        except ValueError:
                            return self.send_json({"ok": False, "error": f"{n!r} isn't a subnet like 192.168.2.0/24"}, 400)
                    net["extra_subnets"] = good
                if "hosts" in body:
                    old = {h["ip"]: h for h in net["hosts"]}
                    hosts = []
                    for h in body["hosts"]:
                        try:
                            ipaddress.ip_address(h.get("ip", "").strip())
                        except ValueError:
                            return self.send_json({"ok": False, "error": f"{h.get('ip')!r} isn't an IP address"}, 400)
                        ip = h["ip"].strip()
                        hosts.append({"ip": ip, "name": h.get("name", ""), "kind": h.get("kind", "both"), "user": h.get("user", ""),
                                      "password": h.get("password") or old.get(ip, {}).get("password", "")})
                    net["hosts"] = hosts
            bump()
            return self.send_json({"ok": True})
        if p == "/api/logout":
            SESSIONS.pop(self.headers.get("X-AMP-Token", ""), None)
            return self.send_json({"ok": True})
        return self.send_json({"ok": False, "error": "not found"}, 404)


def main():
    ap = argparse.ArgumentParser(description="Anything Media Player server")
    ap.add_argument("--host", default="0.0.0.0", help="0.0.0.0 = reachable from the LAN (default)")
    ap.add_argument("--port", type=int, default=8484)
    args = ap.parse_args()
    load_state()
    threading.Thread(target=appstore_sync, daemon=True).start()
    if STATE["settings"]["launch_mode"] == "live":
        threading.Thread(target=launcher.prewarm, args=(STATE["settings"], ROOT), daemon=True).start()
    threading.Thread(target=lambda: adblock.boot(STATE["settings"]["adblock"], STATE["settings"]["launch_mode"] == "live" and launcher.LIVE_CAPABLE), daemon=True).start()
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    print(f"Anything Media Player {VERSION}")
    print(f"  Welcome        http://localhost:{args.port}/")
    print(f"  Media          http://localhost:{args.port}/media")
    print(f"  Configuration  http://localhost:{args.port}/config")
    print(f"  Remote         http://localhost:{args.port}/remote")
    if args.host == "0.0.0.0":
        for ip in lan_ips():
            print(f"  On the LAN     http://{ip}:{args.port}/")
    print(f"  Launch mode: {STATE['settings']['launch_mode']}  (change it on Configuration > System)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

"""Android apps (.apk) through an Android emulator on the media PC.

Windows has no built-in Android runtime any more (Windows Subsystem for Android was retired in March 2025),
so this drives an emulator the user installs: the Android SDK emulator (Android Studio), BlueStacks 5,
LDPlayer 9 or MEmu. Everything goes through adb: install, launch, stop, and the remote's keys.
"""
from __future__ import annotations

import glob
import os
import re
import subprocess
import threading
import time

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_E = os.path.expandvars
_lock = threading.Lock()
_boot = {"state": "off", "serial": None, "proc": None, "error": ""}

# adb keycodes for the remote
KEYS = {"up": 19, "down": 20, "left": 21, "right": 22, "ok": 23, "back": 4, "home": 3, "menu": 82,
        "vol_up": 24, "vol_down": 25, "mute": 164, "playpause": 85, "next": 87, "prev": 88}


def _sdk():
    for p in (os.environ.get("ANDROID_SDK_ROOT"), os.environ.get("ANDROID_HOME"), _E(r"%LocalAppData%\Android\Sdk")):
        if p and os.path.isdir(p):
            return p
    return None


def runtimes():
    """Emulators found on this PC, best first."""
    out = []
    sdk = _sdk()
    if sdk and os.path.isfile(os.path.join(sdk, "emulator", "emulator.exe")):
        emu = os.path.join(sdk, "emulator", "emulator.exe")
        try:
            avds = subprocess.run([emu, "-list-avds"], capture_output=True, text=True, timeout=15, creationflags=NO_WINDOW).stdout.split()
        except (OSError, subprocess.TimeoutExpired):
            avds = []
        avds = [a for a in avds if not a.startswith("INFO")]
        if avds:
            out.append({"id": "sdk", "name": "Android SDK emulator", "player": emu, "avds": avds,
                        "adb": os.path.join(sdk, "platform-tools", "adb.exe")})
    for pid, name, player, adb, port in (
        ("bluestacks", "BlueStacks 5", r"%ProgramFiles%\BlueStacks_nxt\HD-Player.exe", r"%ProgramFiles%\BlueStacks_nxt\HD-Adb.exe", 5555),
        ("ldplayer", "LDPlayer 9", r"C:\LDPlayer\LDPlayer9\dnplayer.exe", r"C:\LDPlayer\LDPlayer9\adb.exe", 5555),
        ("memu", "MEmu", r"%ProgramFiles%\Microvirt\MEmu\MEmu.exe", r"%ProgramFiles%\Microvirt\MEmu\adb.exe", 21503),
    ):
        if os.path.isfile(_E(player)):
            out.append({"id": pid, "name": name, "player": _E(player), "adb": _E(adb) if os.path.isfile(_E(adb)) else None, "port": port})
    for r in out:  # any emulator can use the SDK's adb
        if not r.get("adb") or not os.path.isfile(r["adb"]):
            r["adb"] = os.path.join(sdk, "platform-tools", "adb.exe") if sdk else None
    return out


def pick(settings):
    rts = runtimes()
    want = (settings.get("android") or {}).get("runtime")
    for r in rts:
        if r["id"] == want:
            return r
    return rts[0] if rts else None


def status(settings):
    rts = runtimes()
    rt = pick(settings)
    avd = None
    if rt and rt.get("avds"):
        avd = (settings.get("android") or {}).get("avd") or rt["avds"][0]
    return {"runtimes": [{k: v for k, v in r.items() if k in ("id", "name", "avds")} for r in rts],
            "selected": rt["id"] if rt else None, "avd": avd,
            "boot": {k: v for k, v in _boot.items() if k != "proc"}}


def _adb(rt, *args, serial=None, timeout=60):
    cmd = [rt["adb"]] + (["-s", serial] if serial else []) + list(args)
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=NO_WINDOW, encoding="utf-8", errors="replace")
    return r.returncode, (r.stdout or "") + (r.stderr or "")


def _devices(rt):
    _, out = _adb(rt, "devices", timeout=15)
    return [l.split()[0] for l in out.splitlines()[1:] if l.strip().endswith("device")]


def ensure_running(settings, wait=240):
    """Start the emulator if needed and wait until Android has booted. Returns (runtime, serial)."""
    rt = pick(settings)
    if not rt:
        raise RuntimeError("No Android emulator found on the media PC. Install Android Studio's emulator, BlueStacks 5, LDPlayer 9 or MEmu (see the App Wrapper page).")
    if not rt.get("adb") or not os.path.isfile(rt["adb"]):
        raise RuntimeError("adb wasn't found. Install the Android SDK platform-tools.")
    with _lock:
        devs = _devices(rt)
        serial = _serial_for(rt, devs)
        if not serial:
            _boot.update(state="starting", error="")
            if rt["id"] == "sdk":
                avd = (settings.get("android") or {}).get("avd") or rt["avds"][0]
                _boot["proc"] = subprocess.Popen([rt["player"], "-avd", avd, "-no-boot-anim", "-no-snapshot-save"],
                                                 creationflags=NO_WINDOW)
            else:
                _boot["proc"] = subprocess.Popen([rt["player"]])
        end = time.time() + wait
        while time.time() < end:
            if rt.get("port") and not serial:
                _adb(rt, "connect", f"127.0.0.1:{rt['port']}", timeout=10)
            serial = serial or _serial_for(rt, _devices(rt))
            if serial:
                _, b = _adb(rt, "shell", "getprop", "sys.boot_completed", serial=serial, timeout=15)
                if b.strip() == "1":
                    _boot.update(state="ready", serial=serial)
                    return rt, serial
            time.sleep(2)
        _boot.update(state="error", error="The emulator didn't finish starting in time.")
        raise RuntimeError("The Android emulator didn't finish starting in 4 minutes.")


def _serial_for(rt, devs):
    if rt["id"] == "sdk":
        return next((d for d in devs if d.startswith("emulator-")), None)
    want = f"127.0.0.1:{rt.get('port')}"
    return next((d for d in devs if d == want or d.startswith("emulator-")), None)


def apk_info(path):
    """Package name, label and launch activity, read with the SDK's aapt when available."""
    info = {"package": "", "label": "", "activity": "", "native": []}
    sdk = _sdk()
    aapts = sorted(glob.glob(os.path.join(sdk, "build-tools", "*", "aapt.exe"))) if sdk else []
    if not aapts:
        return info
    try:
        out = subprocess.run([aapts[-1], "dump", "badging", path], capture_output=True, text=True, timeout=60,
                             creationflags=NO_WINDOW, encoding="utf-8", errors="replace").stdout
    except (OSError, subprocess.TimeoutExpired):
        return info
    m = re.search(r"package: name='([^']+)'", out)
    info["package"] = m.group(1) if m else ""
    m = re.search(r"application-label(?:-en)?:'([^']*)'", out)
    info["label"] = m.group(1) if m else ""
    m = re.search(r"(?:leanback-)?launchable-activity: name='([^']+)'", out)
    info["activity"] = m.group(1) if m else ""
    m = re.search(r"native-code: (.+)", out)
    info["native"] = re.findall(r"'([^']+)'", m.group(1)) if m else []
    info["tv"] = "leanback-launchable-activity" in out
    return info


def install(settings, apk, log):
    rt, serial = ensure_running(settings)
    log(f"Installing on {rt['name']} ({serial})...")
    before = set(_packages(rt, serial))
    code, out = _adb(rt, "install", "-r", "-g", apk, serial=serial, timeout=900)
    if code != 0 or "Success" not in out:
        hint = ""
        if "NO_MATCHING_ABIS" in out:
            hint = " This app is built only for ARM phones; use an emulator with ARM translation (BlueStacks, LDPlayer, or an Android 11+ SDK image)."
        raise RuntimeError(out.strip().splitlines()[-1][:200] + hint if out.strip() else "adb install failed.")
    new = [p for p in _packages(rt, serial) if p not in before]
    return new[0] if new else None


def _packages(rt, serial):
    _, out = _adb(rt, "shell", "pm", "list", "packages", "-3", serial=serial, timeout=30)
    return [l.split(":", 1)[1].strip() for l in out.splitlines() if l.startswith("package:")]


def launch(settings, package):
    rt, serial = ensure_running(settings)
    code, out = _adb(rt, "shell", "monkey", "-p", package, "-c", "android.intent.category.LEANBACK_LAUNCHER", "1", serial=serial)
    if "No activities found" in out or code != 0:
        code, out = _adb(rt, "shell", "monkey", "-p", package, "-c", "android.intent.category.LAUNCHER", "1", serial=serial)
    if "No activities found" in out:
        raise RuntimeError(f"{package} has no app screen to open.")
    return rt


def open_url(settings, package, url):
    """Open a link inside one app (a YouTube video in SmartTube, for example)."""
    if not re.fullmatch(r"https://[\w.-]+/[\w./?=&%-]*", url or ""):
        return {"ok": False, "error": "bad url"}
    rt, serial = ensure_running(settings)
    code, out = _adb(rt, "shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url, "-p", package, serial=serial, timeout=30)
    return {"ok": code == 0 and "Error" not in out, "out": out.strip()[-200:]}


def stop(settings, package):
    rt = pick(settings)
    serial = _boot.get("serial")
    if rt and serial:
        try:
            _adb(rt, "shell", "am", "force-stop", package, serial=serial, timeout=15)
            _adb(rt, "shell", "input", "keyevent", "3", serial=serial, timeout=15)
        except (OSError, subprocess.TimeoutExpired):
            pass


def key(settings, action):
    rt = pick(settings)
    serial = _boot.get("serial")
    if rt and serial and action in KEYS:
        threading.Thread(target=_adb, args=(rt, "shell", "input", "keyevent", str(KEYS[action])), kwargs={"serial": serial, "timeout": 10}, daemon=True).start()


def text(settings, s):
    rt = pick(settings)
    serial = _boot.get("serial")
    if rt and serial and s:
        safe = re.sub(r"[^A-Za-z0-9@._-]", lambda m: "%s" if m.group(0) == " " else "", s)[:200]
        _adb(rt, "shell", "input", "text", safe, serial=serial, timeout=15)


def uninstall(settings, package):
    rt = pick(settings)
    serial = _boot.get("serial")
    if rt and serial and package:
        _adb(rt, "uninstall", package, serial=serial, timeout=120)


def window_pids():
    """Process ids of the emulator windows, so the launcher can make them borderless full screen."""
    p = _boot.get("proc")
    return [p.pid] if p and p.poll() is None else []

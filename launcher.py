"""Runs apps on the media PC (Live mode only).

- Streaming / web apps and the Browser open in a Chromium-family browser in kiosk mode
  (Brave, Chromium, Chrome or Edge, with its own profile under data/browser-profile).
- Wrapped Windows programs start from their exe; a watcher makes the main window borderless
  full screen on the TV and closes stray dialog boxes.
- Remote keys and media keys are sent to the foreground app with SendInput.

Everything here is Windows-only; on other platforms LIVE_CAPABLE is False and the server simulates.
"""
from __future__ import annotations

import glob
import os
import subprocess
import sys
import threading
import time

LIVE_CAPABLE = sys.platform == "win32"
_running = {"proc": None, "app": None, "stop": None}

BROWSER_CANDIDATES = [
    ("Brave", r"%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"),
    ("Brave", r"%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"),
    ("Chromium", r"%LocalAppData%\Chromium\Application\chrome.exe"),
    ("Chromium", r"%ProgramFiles%\Chromium\Application\chrome.exe"),
    ("Chrome", r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
    ("Chrome", r"%LocalAppData%\Google\Chrome\Application\chrome.exe"),
    ("Edge", r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"),
    ("Edge", r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"),
]


def find_browsers():
    out, seen = [], set()
    for name, p in BROWSER_CANDIDATES:
        path = os.path.expandvars(p)
        if os.path.isfile(path) and path.lower() not in seen:
            seen.add(path.lower())
            out.append({"name": name, "path": path})
    return out


def _browser(settings):
    if settings.get("browser_path") and os.path.isfile(settings["browser_path"]):
        return settings["browser_path"]
    b = find_browsers()
    if not b:
        raise RuntimeError("No Chromium-family browser found. Install Brave (tools/install-browser.ps1) or set a path on System.")
    return b[0]["path"]


def launch(app, settings, root):
    close_running()
    if app["type"] in ("stream", "browser"):
        if _open_warm(*_player(settings, root), app, app.get("url") or "about:blank"):
            return f"Opened {app['name']}."
        exe = _browser(settings)
        profile = os.path.join(root, "data", "browser-profile")
        cmd = [exe, "--kiosk", app.get("url") or "about:blank", f"--user-data-dir={profile}", "--no-first-run",
               "--no-default-browser-check", "--disable-features=Translate,MediaRouter", "--disable-session-crashed-bubble",
               "--autoplay-policy=no-user-gesture-required", "--disable-infobars"]
        proc = subprocess.Popen(cmd)
        _track(proc, app, {"borderless": False, "suppress_dialogs": False, "topmost": False})
        return f"Opened {app['name']} in {os.path.basename(exe)} kiosk mode."
    if app["type"] == "android" or (app["type"] == "wrapped" and app["wrap"].get("install_mode") == "android"):
        import android
        pkg = (app.get("wrap") or {}).get("android_package") or app.get("package")
        if not pkg:
            raise RuntimeError("This Android app isn't installed on the emulator yet (App Wrapper page).")
        w = dict(app.get("wrap") or {}, suppress_dialogs=False)
        _running.update(proc=None, app=app, stop=threading.Event(), android=pkg, settings=settings, error=None)

        def go():
            try:
                rt = android.launch(settings, pkg)
                proc = _EmuProc(rt)
                if proc.pid and _running.get("android") == pkg:
                    _track(proc, app, w)
                    _running.update(android=pkg, settings=settings)
            except Exception as e:  # noqa: BLE001
                _running["error"] = str(e)
        threading.Thread(target=go, daemon=True).start()
        return f"Opening {app['name']} in the Android emulator (the first start can take a minute)."
    if app["type"] == "native":
        n = app.get("native") or {}
        web = n.get("web") or (app.get("url") if not n.get("use_store_app") else "")
        if web and _open_warm(*_player(settings, root), app, web):
            # Streaming services play in the player's own window rather than their Store app, which opens
            # a separate window (with its own splash and title bar) that only goes full screen later.
            return f"Opened {app['name']}."
        if n.get("web"):  # a web app in its own full-screen Edge app window (Edge plays DRM video)
            edge = next((b["path"] for b in find_browsers() if b["name"] == "Edge"), None) or _browser(settings)
            profile = os.path.join(root, "data", "webapps-profile")
            subprocess.Popen([edge, f"--app={n['web']}", f"--user-data-dir={profile}", "--start-fullscreen", "--no-first-run",
                              "--no-default-browser-check", "--disable-features=Translate", "--autoplay-policy=no-user-gesture-required"])
        elif n.get("aumid"):
            subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + n["aumid"]])
        else:
            raise RuntimeError(f"{app['name']} isn't installed yet. Install it from the App Store.")
        _track_native(app, n)
        return f"Opened {app['name']}."
    if app["type"] == "wrapped":
        w = app["wrap"]
        exe = w.get("exe_path", "")
        if not exe or not os.path.exists(exe):
            raise RuntimeError("The wrapped program's path isn't set or doesn't exist yet (App Wrapper page).")
        args = w.get("args", "")
        cmd = f'"{exe}" {args}'.strip()
        proc = subprocess.Popen(cmd, cwd=os.path.dirname(exe))
        _track(proc, app, w)
        return f"Started {app['name']} full screen."
    raise RuntimeError(f"Can't launch type {app['type']}")


def play_in_vlc(src, vlc, extra=()):
    """Live mode: real VLC, full screen on the TV. The remote's keys reach it (OK = pause, arrows = seek/volume)."""
    if not vlc:
        raise RuntimeError("VLC isn't installed on the media PC.")
    close_running()
    proc = subprocess.Popen([vlc, "--fullscreen", "--no-video-title-show", "--play-and-exit", "--video-on-top",
                             "--no-qt-privacy-ask", "--qt-continue=0", *extra, src])
    _track(proc, {"id": "vlc", "name": "VLC"}, {"borderless": False, "suppress_dialogs": True, "topmost": False})


class _EmuProc:
    """Stands in for a Popen so the window watcher can follow an emulator we didn't start ourselves."""
    EXES = {"sdk": ("qemu-system-x86_64.exe", "qemu-system-aarch64.exe", "emulator.exe"), "bluestacks": ("HD-Player.exe",),
            "ldplayer": ("dnplayer.exe",), "memu": ("MEmu.exe",)}

    def __init__(self, rt):
        self.pid = _pid_by_exe(self.EXES.get(rt["id"], ())) if LIVE_CAPABLE else 0

    def poll(self):
        return None


def _player(settings, root):
    """The always-ready player window: Edge when installed (it plays DRM video up to 4K), else the kiosk browser."""
    edge = None if settings.get("browser_path") else next((b["path"] for b in find_browsers() if b["name"] == "Edge"), None)
    if edge:
        return "edge", edge, os.path.join(root, "data", "webapps-profile")
    return "kiosk", _browser(settings), os.path.join(root, "data", "browser-profile")


def _open_warm(key, exe, profile, app, url):
    """Show a web app in the parked browser window (instant, no browser window flashing up)."""
    if not LIVE_CAPABLE:
        return False
    import warmweb
    try:
        if warmweb.open_url(key, exe, profile, url):
            _running.update(proc=None, app=app, stop=None, warm=key, error=None)
            return True
    except Exception as e:  # noqa: BLE001
        _running["error"] = f"Fast start unavailable ({e}); using a new browser window."
    return False


def prewarm(settings, root):
    """Live mode: start the parked browser now so the first app opens instantly too."""
    if not LIVE_CAPABLE:
        return
    import warmweb
    try:
        warmweb.start(*_player(settings, root))
    except Exception:  # noqa: BLE001
        pass


def close_running():
    if _running.get("warm"):
        import warmweb
        warmweb.park(_running["warm"])
        _running.update(proc=None, app=None, stop=None, warm=None)
        return
    if _running.get("native"):
        if _running.get("stop"):
            _running["stop"].set()
        if LIVE_CAPABLE:
            for h in _running.get("hwnds") or []:
                user32.PostMessageW(h, WM_CLOSE, 0, 0)
        _running.update(proc=None, app=None, stop=None, native=None, hwnds=None)
        return
    if _running.get("android"):
        import android  # leave the emulator running (it's slow to boot): stop the app and tuck the window away
        android.stop(_running.get("settings") or {}, _running["android"])
        if _running.get("stop"):
            _running["stop"].set()
        p = _running.get("proc")
        if LIVE_CAPABLE and p and p.pid:
            for x in _windows(_pids(p.pid)):
                user32.ShowWindow(x["hwnd"], 6)  # SW_MINIMIZE
        _running.update(proc=None, app=None, stop=None, android=None, settings=None)
        return
    p = _running.get("proc")
    if _running.get("stop"):
        _running["stop"].set()
    if p and p.poll() is None:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
    _running.update(proc=None, app=None, stop=None)


def run_installer(path, silent_args=""):
    if not path or not os.path.exists(path):
        return 1, "Package file is missing."
    low = path.lower()
    if low.endswith(".msi"):
        cmd = ["msiexec", "/i", path, "/qn", "/norestart"]
    elif low.endswith((".msix", ".appx")):
        cmd = ["powershell", "-NoProfile", "-Command", f"Add-AppxPackage -Path '{path}'"]
    else:
        cmd = f'"{path}" {silent_args or "/S"}'
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
        return r.returncode, (r.stdout or r.stderr or "")[-300:]
    except subprocess.TimeoutExpired:
        return 1, "Installer took longer than 30 minutes."


def guess_installed_exe(name):
    key = "".join(ch for ch in name.lower() if ch.isalnum())
    roots = [os.environ.get("ProgramFiles", ""), os.environ.get("ProgramFiles(x86)", ""),
             os.path.join(os.environ.get("LocalAppData", ""), "Programs")]
    best = None
    for r in roots:
        if not r:
            continue
        for d in os.listdir(r) if os.path.isdir(r) else []:
            if key and key[:5] in "".join(ch for ch in d.lower() if ch.isalnum()):
                exes = glob.glob(os.path.join(r, d, "**", "*.exe"), recursive=True)
                exes = [e for e in exes if "unins" not in e.lower() and "update" not in e.lower()]
                if exes:
                    best = sorted(exes, key=lambda e: (e.count(os.sep), -os.path.getsize(e)))[0]
                    return best
    return best


# --------------------------------------------------------------------------
# Win32 window handling
# --------------------------------------------------------------------------
if LIVE_CAPABLE:
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    GWL_STYLE, GWL_EXSTYLE = -16, -20
    WS_CAPTION, WS_THICKFRAME, WS_MINIMIZE, WS_MAXIMIZE, WS_SYSMENU = 0x00C00000, 0x00040000, 0x20000000, 0x01000000, 0x00080000
    WS_EX_DLGMODALFRAME, WS_EX_WINDOWEDGE, WS_EX_CLIENTEDGE, WS_EX_STATICEDGE = 0x1, 0x100, 0x200, 0x20000
    HWND_TOPMOST = wintypes.HWND(-1)  # pointer-sized: a plain -1 is passed as 32 bits and SetWindowPos rejects it
    SWP_FRAMECHANGED, SWP_SHOWWINDOW = 0x0020, 0x0040
    WM_CLOSE = 0x0010
    MONITOR_DEFAULTTONEAREST = 2
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD), ("th32ProcessID", wintypes.DWORD),
                    ("th32DefaultHeapID", ctypes.c_size_t), ("th32ModuleID", wintypes.DWORD), ("cntThreads", wintypes.DWORD),
                    ("th32ParentProcessID", wintypes.DWORD), ("pcPriClassBase", ctypes.c_long), ("dwFlags", wintypes.DWORD),
                    ("szExeFile", ctypes.c_wchar * 260)]

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

    def _pids(root_pid):
        """root pid plus its children (installers/launchers often spawn the real app)."""
        pairs = []
        snap = kernel32.CreateToolhelp32Snapshot(0x2, 0)  # TH32CS_SNAPPROCESS
        if snap in (0, -1):
            return {root_pid}
        try:
            pe = PROCESSENTRY32W()
            pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            ok = kernel32.Process32FirstW(snap, ctypes.byref(pe))
            while ok:
                pairs.append((pe.th32ParentProcessID, pe.th32ProcessID))
                ok = kernel32.Process32NextW(snap, ctypes.byref(pe))
        finally:
            kernel32.CloseHandle(snap)
        found = {root_pid}
        changed = True
        while changed:
            changed = False
            for parent, pid in pairs:
                if parent in found and pid not in found:
                    found.add(pid)
                    changed = True
        return found

    def _pid_by_exe(names):
        want = {n.lower() for n in names}
        snap = kernel32.CreateToolhelp32Snapshot(0x2, 0)
        if snap in (0, -1):
            return 0
        try:
            pe = PROCESSENTRY32W()
            pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            ok = kernel32.Process32FirstW(snap, ctypes.byref(pe))
            while ok:
                if pe.szExeFile.lower() in want:
                    return pe.th32ProcessID
                ok = kernel32.Process32NextW(snap, ctypes.byref(pe))
        finally:
            kernel32.CloseHandle(snap)
        return 0

    def _windows(pids):
        res = []

        def cb(hwnd, _):
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if (pids is None or pid.value in pids) and user32.IsWindowVisible(hwnd):
                buf = ctypes.create_unicode_buffer(256)
                cls = ctypes.create_unicode_buffer(64)
                user32.GetWindowTextW(hwnd, buf, 256)
                user32.GetClassNameW(hwnd, cls, 64)
                rect = wintypes.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(rect))
                area = (rect.right - rect.left) * (rect.bottom - rect.top)
                res.append({"hwnd": hwnd, "pid": pid.value, "title": buf.value, "cls": cls.value, "area": area,
                            "owner": user32.GetWindow(hwnd, 4)})
            return True

        user32.EnumWindows(EnumWindowsProc(cb), 0)
        return res

    def _fullscreen(hwnd, topmost):
        style = user32.GetWindowLongPtrW(hwnd, GWL_STYLE)
        style &= ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZE | WS_MAXIMIZE | WS_SYSMENU)
        user32.SetWindowLongPtrW(hwnd, GWL_STYLE, style)
        ex = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
        ex &= ~(WS_EX_DLGMODALFRAME | WS_EX_WINDOWEDGE | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE)
        user32.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex)
        mon = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        user32.GetMonitorInfoW(mon, ctypes.byref(mi))
        r = mi.rcMonitor
        user32.SetWindowPos(hwnd, HWND_TOPMOST if topmost else 0, r.left, r.top, r.right - r.left, r.bottom - r.top,
                            SWP_FRAMECHANGED | SWP_SHOWWINDOW)
        user32.SetForegroundWindow(hwnd)

    def _watch(proc, w, stop):
        main = None
        deadline = time.time() + 60
        while not stop.is_set():
            pids = _pids(proc.pid)
            wins = _windows(pids)
            match = w.get("title_match", "").lower()
            if wins:
                cands = [x for x in wins if match in x["title"].lower()] if match else wins
                cands = [x for x in cands if x["cls"] != "#32770"] or cands
                best = max(cands, key=lambda x: x["area"]) if cands else None
                if best and best["hwnd"] != main and best["area"] > 200 * 200:
                    main = best["hwnd"]
                    if w.get("borderless", True):
                        _fullscreen(main, w.get("topmost", True))
                if w.get("suppress_dialogs", True):
                    for x in wins:
                        if x["hwnd"] != main and (x["cls"] == "#32770" or x["owner"]):
                            user32.PostMessageW(x["hwnd"], WM_CLOSE, 0, 0)
            if proc.poll() is not None and not wins and time.time() > deadline:
                break
            stop.wait(1.0)

    POPUPS = ("app installed",)  # Edge's "App installed" bubble when a Store web app first opens

    def _watch_native(n, stop):
        """Follow the app's window by its title: make it full screen, close Edge's bubbles, remember it for Home."""
        match = (n.get("title_match") or "").lower()
        main = None
        deadline = time.time() + 90
        while not stop.is_set():
            wins = [x for x in _windows(None) if "anything media player" not in x["title"].lower()]
            mine = [x for x in wins if match and match in x["title"].lower() and x["area"] > 300 * 300]
            if mine:
                best = max(mine, key=lambda x: x["area"])
                if best["hwnd"] != main:
                    main = best["hwnd"]
                    if n.get("borderless", True):
                        _fullscreen(main, False)
                    else:
                        user32.ShowWindow(main, 3)  # SW_MAXIMIZE (apps with their own full-screen UI)
                        user32.SetForegroundWindow(main)
                _running["hwnds"] = list({x["hwnd"] for x in mine} | {main})
                for x in wins:
                    if x["pid"] == best["pid"] and x["title"].lower() in POPUPS:
                        user32.PostMessageW(x["hwnd"], WM_CLOSE, 0, 0)
            elif main and user32.IsWindow(main):
                pass  # the title changed (a show's page); keep following the same window
            elif main and time.time() > deadline:
                break  # the app was closed on the TV itself
            elif not main and time.time() > deadline:
                _running["error"] = "The app's window didn't appear."
                break
            stop.wait(1.0)

    def _track_native(app, n):
        stop = threading.Event()
        _running.update(proc=None, app=app, stop=stop, native=n, hwnds=[], error=None)
        threading.Thread(target=_watch_native, args=(n, stop), daemon=True).start()

    def _track(proc, app, w):
        stop = threading.Event()
        _running.update(proc=proc, app=app, stop=stop)
        if w.get("borderless") or w.get("suppress_dialogs"):
            threading.Thread(target=_watch, args=(proc, w, stop), daemon=True).start()

    # ---- keyboard injection
    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]

    class _U(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("pad", ctypes.c_byte * 32)]

    class INPUT(ctypes.Structure):
        _fields_ = [("type", wintypes.DWORD), ("u", _U)]

    KEYUP, UNICODE = 0x2, 0x4
    VK = {"up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "ok": 0x0D, "back": 0x1B, "menu": 0x5D,
          "vol_up": 0xAF, "vol_down": 0xAE, "mute": 0xAD, "playpause": 0xB3, "next": 0xB0, "prev": 0xB1}

    def _send(vk=0, scan=0, flags=0):
        i = INPUT(type=1)
        i.u.ki = KEYBDINPUT(vk, scan, flags, 0, 0)
        user32.SendInput(1, ctypes.byref(i), ctypes.sizeof(INPUT))

    def _tap(vk):
        _send(vk)
        _send(vk, flags=KEYUP)

    def nav_key(action):
        if _running.get("android"):
            import android
            return android.key(_running.get("settings") or {}, action)
        if _running.get("native") and action == "back":
            if (_running["native"].get("back") or "alt_left") == "alt_left":
                _send(0x12)
                _tap(0x25)
                return _send(0x12, flags=KEYUP)  # Alt+Left = the web app's own Back
            return _tap(0x1B)
        if (_running.get("app") or {}).get("id") == "vlc" and action == "ok":
            return _tap(0x20)  # space = pause in VLC
        if action in VK:
            _tap(VK[action])

    def media_key(action):
        if _running.get("android") and action in ("playpause", "next", "prev"):
            import android
            return android.key(_running.get("settings") or {}, action)
        if action in VK:
            _tap(VK[action])

    def type_text(text):
        if _running.get("android"):
            import android
            return android.text(_running.get("settings") or {}, text)
        for ch in text[:500]:
            _send(0, ord(ch), UNICODE)
            _send(0, ord(ch), UNICODE | KEYUP)

    # ---- in-app menu and picture-in-picture: move the running app's window aside or into a floating card
    WS_EX_TOPMOST = 0x8
    _view = {"hwnd": None, "topmost": None}

    def app_hwnd():
        """The running app's main window (the biggest visible one), or None."""
        if _running.get("warm"):
            import warmweb
            w = warmweb._w.get(_running["warm"]) or {}
            return w.get("hwnd")
        if _running.get("native"):
            hs = [h for h in (_running.get("hwnds") or []) if user32.IsWindow(h) and user32.IsWindowVisible(h)]
            if hs:
                rects = []
                for h in hs:
                    r = wintypes.RECT()
                    user32.GetWindowRect(h, ctypes.byref(r))
                    rects.append(((r.right - r.left) * (r.bottom - r.top), h))
                return max(rects)[1]
            return None
        p = _running.get("proc")
        if p and p.pid:
            wins = [x for x in _windows(_pids(p.pid)) if x["cls"] != "#32770"]
            return max(wins, key=lambda x: x["area"])["hwnd"] if wins else None
        return None

    def _dashboard_hwnd():
        for x in _windows(None):
            t = x["title"].lower()
            if "media dashboard" in t and "anything media player" in t:
                return x["hwnd"]
        return None

    def _focus(hwnd):
        if not hwnd or not user32.IsWindow(hwnd):
            return
        fg = user32.GetForegroundWindow()
        a, b = user32.GetWindowThreadProcessId(fg, None), user32.GetWindowThreadProcessId(hwnd, None)
        if a and a != b:  # only the foreground app may hand over focus: borrow its input queue
            user32.AttachThreadInput(a, b, True)
        user32.SetForegroundWindow(hwnd)
        user32.BringWindowToTop(hwnd)
        if a and a != b:
            user32.AttachThreadInput(a, b, False)

    def place_app(view, rect=None):
        """view "full": back to full screen in front. "menu" / "pip": the app floats (topmost) in rect,
        a fraction of the screen (x, y, w, h), and the TV dashboard comes to the front behind it."""
        hwnd = app_hwnd()
        if not hwnd:
            return False
        mon = user32.MonitorFromWindow(_dashboard_hwnd() or hwnd, MONITOR_DEFAULTTONEAREST)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        user32.GetMonitorInfoW(mon, ctypes.byref(mi))
        m = mi.rcMonitor
        W, H = m.right - m.left, m.bottom - m.top
        if _view["hwnd"] != hwnd:
            _view.update(hwnd=hwnd, topmost=bool(user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST))
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        if view == "full" or not rect:
            _fullscreen(hwnd, _view["topmost"])
            if not _view["topmost"]:
                user32.SetWindowPos(hwnd, wintypes.HWND(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)  # NOTOPMOST, NOSIZE | NOMOVE | NOACTIVATE
            _focus(hwnd)
            _view.update(hwnd=None, topmost=None)
            return True
        x, y, w, h = (max(0.0, min(1.0, float(v))) for v in rect)
        user32.SetWindowPos(hwnd, HWND_TOPMOST, m.left + int(x * W), m.top + int(y * H), max(160, int(w * W)), max(90, int(h * H)),
                            0x0010 | 0x0040)  # NOACTIVATE | SHOWWINDOW
        _focus(_dashboard_hwnd())  # the dashboard takes the remote's keys; the app stays drawn over it
        return True

else:
    def _pid_by_exe(names):
        return 0

    def _track_native(app, n):
        _running.update(proc=None, app=app, native=n)

    def _track(proc, app, w):
        _running.update(proc=proc, app=app)

    def nav_key(action):
        pass

    def media_key(action):
        pass

    def type_text(text):
        pass

    def app_hwnd():
        return None

    def place_app(view, rect=None):
        return False


# --------------------------------------------------------------------------
# Remote touchpad: moves the real mouse while an app is in front (Live mode)
# --------------------------------------------------------------------------
def mouse(kind: str, dx: float = 0, dy: float = 0) -> None:
    if not LIVE_CAPABLE:
        return
    MOVE, LDOWN, LUP, WHEEL = 0x0001, 0x0002, 0x0004, 0x0800
    if kind == "move":
        user32.mouse_event(MOVE, int(dx), int(dy), 0, 0)
    elif kind == "click":
        user32.mouse_event(LDOWN, 0, 0, 0, 0)
        user32.mouse_event(LUP, 0, 0, 0, 0)
    elif kind == "scroll":
        user32.mouse_event(WHEEL, 0, 0, ctypes.c_uint32(int(-dy * 4) & 0xFFFFFFFF).value, 0)

"""Instant web apps: a browser kept running out of sight, shown full screen when an app opens.

Starting a browser for every app shows a normal browser window first and then flips to
full screen a few seconds later. Instead, one app-mode window (no tabs, no address bar) is
started once, parked off-screen on a black page, and driven over the DevTools protocol on
127.0.0.1: opening an app navigates it and puts it over the TV borderless and full screen as
soon as the page starts drawing; closing an app blanks it and parks it again. The browser
keeps its profile, so sign-ins stay.
"""
from __future__ import annotations

import base64
import json
import os
import socket
import struct
import subprocess
import threading
import time
import urllib.request
from urllib.parse import urlparse

BLANK = "data:text/html,<html style='background:#000'><title>Anything Media Player</title></html>"
PORTS = {"kiosk": 9223, "edge": 9224}
_w: dict[str, dict] = {}
_prev = {"hwnd": None}
_lock = threading.Lock()


# ---------------------------------------------------------------------------- DevTools over HTTP + a tiny WebSocket client
def _http(port, path, method="GET"):
    with urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method), timeout=3) as r:
        return json.loads(r.read() or b"null")


def _pages(port):
    return [t for t in _http(port, "/json/list") if t.get("type") == "page"]


class _WS:
    def __init__(self, url):
        u = urlparse(url)
        self.s = socket.create_connection((u.hostname, u.port), timeout=5)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {u.path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.s.recv(4096)
            if not chunk:
                raise ConnectionError("DevTools refused the connection")
            buf += chunk
        if b" 101 " not in buf.split(b"\r\n", 1)[0]:
            raise ConnectionError(buf.split(b"\r\n", 1)[0].decode(errors="replace"))
        self.rest = buf.split(b"\r\n\r\n", 1)[1]
        self.n = 0

    def _recv(self, n):
        while len(self.rest) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise ConnectionError("closed")
            self.rest += chunk
        out, self.rest = self.rest[:n], self.rest[n:]
        return out

    def call(self, method, params=None, timeout=5):
        self.n += 1
        data = json.dumps({"id": self.n, "method": method, "params": params or {}}).encode()
        mask = os.urandom(4)
        head = b"\x81" + (bytes([0x80 | len(data)]) if len(data) < 126 else b"\xfe" + struct.pack(">H", len(data)) if len(data) < 65536 else b"\xff" + struct.pack(">Q", len(data)))
        self.s.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
        end = time.time() + timeout
        self.s.settimeout(timeout)
        while time.time() < end:
            b0, b1 = self._recv(2)
            ln = b1 & 0x7F
            if ln == 126:
                ln = struct.unpack(">H", self._recv(2))[0]
            elif ln == 127:
                ln = struct.unpack(">Q", self._recv(8))[0]
            payload = self._recv(ln)
            if b0 & 0x0F != 1:
                continue
            msg = json.loads(payload)
            if msg.get("id") == self.n:
                return msg.get("result") or {}
        raise TimeoutError(method)

    def close(self):
        try:
            self.s.close()
        except OSError:
            pass


def _page_ws(port):
    pages = _pages(port)
    if not pages:
        _http(port, "/json/new?" + BLANK, "PUT")
        pages = _pages(port)
    for extra in pages[1:]:  # one window only
        try:
            _http(port, "/json/close/" + extra["id"])
        except Exception:  # noqa: BLE001
            pass
    return _WS(pages[0]["webSocketDebuggerUrl"])


# ---------------------------------------------------------------------------- windows
def _hwnds(pid):
    import launcher
    return sorted(launcher._windows(launcher._pids(pid)), key=lambda x: -x["area"])


def _H(v):
    from ctypes import wintypes
    return wintypes.HWND(v)  # a pointer-sized handle (HWND_TOPMOST = -1 must not shrink to 32 bits)


def _park_xy():
    import launcher
    u = launcher.user32
    return u.GetSystemMetrics(76) + u.GetSystemMetrics(78) + 200, u.GetSystemMetrics(77)  # just past the right edge of all screens


def _park(hwnd):
    import launcher
    u = launcher.user32
    if u.IsIconic(hwnd):
        u.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE
    x, y = _park_xy()
    u.SetWindowPos(hwnd, _H(-2), x, y, 1280, 720, 0x0010 | 0x0040)  # HWND_NOTOPMOST, NOACTIVATE | SHOWWINDOW


def _show(hwnd):
    """Borderless full screen on the monitor the TV dashboard is on, in front, with keyboard focus."""
    import ctypes
    import launcher
    u = launcher.user32
    fg = u.GetForegroundWindow()
    if u.IsIconic(hwnd):
        u.ShowWindow(hwnd, 9)  # SW_RESTORE
    style = u.GetWindowLongPtrW(hwnd, launcher.GWL_STYLE)
    style &= ~(launcher.WS_CAPTION | launcher.WS_THICKFRAME | launcher.WS_MINIMIZE | launcher.WS_MAXIMIZE | launcher.WS_SYSMENU)
    u.SetWindowLongPtrW(hwnd, launcher.GWL_STYLE, style)
    mon = u.MonitorFromWindow(fg if fg and fg != hwnd else hwnd, 1)  # MONITOR_DEFAULTTOPRIMARY
    mi = launcher.MONITORINFO()
    mi.cbSize = ctypes.sizeof(launcher.MONITORINFO)
    u.GetMonitorInfoW(mon, ctypes.byref(mi))
    r = mi.rcMonitor
    u.SetWindowPos(hwnd, _H(-1), r.left, r.top, r.right - r.left, r.bottom - r.top, 0x0020 | 0x0040)  # TOPMOST, FRAMECHANGED | SHOWWINDOW
    a = u.GetWindowThreadProcessId(fg, None)
    b = u.GetWindowThreadProcessId(hwnd, None)
    if a and a != b:  # Windows only lets the foreground app hand over focus: borrow its input queue
        u.AttachThreadInput(a, b, True)
        u.SetForegroundWindow(hwnd)
        u.BringWindowToTop(hwnd)
        u.AttachThreadInput(a, b, False)
    else:
        u.SetForegroundWindow(hwnd)


# ---------------------------------------------------------------------------- public
def _free_profile(profile, port):
    """A browser already running on this profile without DevTools (started the old way) would swallow ours: close it."""
    try:
        _pages(port)
        return
    except Exception:  # noqa: BLE001
        pass
    if not os.path.exists(os.path.join(profile, "lockfile")):
        return
    esc = profile.replace("'", "''")
    subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                    f"Get-CimInstance Win32_Process | Where-Object {{ $_.CommandLine -like '*--user-data-dir={esc}*' }} | ForEach-Object {{ Stop-Process -Id $_.ProcessId -Force }}"],
                   capture_output=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    time.sleep(0.5)


def start(key, exe, profile, extra=()):
    """Start (or reuse) the parked browser. Returns its record, or None if it can't be driven."""
    with _lock:
        w = _w.get(key)
        if w and w["proc"].poll() is None and w["exe"] == exe:
            return w
        port = PORTS[key]
        _free_profile(profile, port)
        args = [exe, f"--app={BLANK}", f"--user-data-dir={profile}", f"--remote-debugging-port={port}", "--remote-debugging-address=127.0.0.1",
                f"--window-position={_park_xy()[0]},{_park_xy()[1]}", "--window-size=1280,720", "--no-first-run", "--no-default-browser-check",
                "--disable-session-crashed-bubble", "--disable-infobars", "--autoplay-policy=no-user-gesture-required",
                "--disable-features=Translate,MediaRouter", "--hide-crash-restore-bubble", *extra]
        proc = subprocess.Popen(args)
        w = {"proc": proc, "port": port, "exe": exe, "hwnd": None}
        for _ in range(60):
            try:
                if _pages(port):
                    break
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.25)
        else:
            return None
        for _ in range(40):
            hs = _hwnds(proc.pid)
            if hs:
                w["hwnd"] = hs[0]["hwnd"]
                _park(w["hwnd"])
                break
            time.sleep(0.1)
        _w[key] = w
        return w


def open_url(key, exe, profile, url, extra=()):
    import launcher
    fg = launcher.user32.GetForegroundWindow()  # remember the TV dashboard before the browser can take focus
    w = start(key, exe, profile, extra)
    if w and fg and fg not in {h["hwnd"] for h in _hwnds(w["proc"].pid)}:
        _prev["hwnd"] = fg
    if not w:
        return False
    ws = _page_ws(w["port"])
    try:
        ws.call("Page.enable")
        ws.call("Page.navigate", {"url": url})
        end = time.time() + 2.5  # show it once the page starts drawing (the TV's launch screen covers the wait)
        while time.time() < end:
            st = ws.call("Runtime.evaluate", {"expression": "document.readyState + '|' + location.href", "returnByValue": True})
            v = ((st.get("result") or {}).get("value") or "")
            if not v.startswith("loading") and not v.endswith("about:blank") and "data:text/html" not in v:
                break
            time.sleep(0.15)
    finally:
        ws.close()
    hs = _hwnds(w["proc"].pid)
    if hs:
        w["hwnd"] = hs[0]["hwnd"]
    if w["hwnd"]:
        _show(w["hwnd"])
    w["open"] = True
    return True


def park(key):
    """Close the app: blank the page (stops video and sound) and move the window out of sight."""
    w = _w.get(key)
    if not w or w["proc"].poll() is not None:
        return
    try:
        ws = _page_ws(w["port"])
        try:
            ws.call("Page.navigate", {"url": BLANK})
        finally:
            ws.close()
    except Exception:  # noqa: BLE001
        pass
    for h in _hwnds(w["proc"].pid):
        _park(h["hwnd"])
    w["open"] = False
    p = _prev.get("hwnd")
    if p:
        import launcher
        u = launcher.user32
        if u.IsWindow(p):
            a, b = u.GetWindowThreadProcessId(u.GetForegroundWindow(), None), u.GetWindowThreadProcessId(p, None)
            if a and a != b:
                u.AttachThreadInput(a, b, True)
            u.SetForegroundWindow(p)
            if a and a != b:
                u.AttachThreadInput(a, b, False)


def is_open(key):
    w = _w.get(key)
    return bool(w and w.get("open") and w["proc"].poll() is None)


def stop_all():
    for w in list(_w.values()):
        if w["proc"].poll() is None:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(w["proc"].pid)], capture_output=True)
    _w.clear()

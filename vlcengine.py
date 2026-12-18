"""VLC as the media engine on the media PC.

- Cameras: RTSP feeds are transcoded by VLC to MJPEG over local HTTP, which any browser can show.
- Files: formats the browser can't decode are transcoded by VLC to WebM on the fly.
- Live mode can also open real VLC full screen on the TV (see launcher.play_in_vlc).

Each stream is one hidden VLC process on 127.0.0.1, started on demand and stopped when nobody watches.
"""
from __future__ import annotations

import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.request

MJPEG_BOUNDARY = "7b3cc56e5f51db803f790dad720ed50a"  # what VLC's mpjpeg muxer writes
IDLE_SECONDS = 40
_streams: dict[str, dict] = {}
_lock = threading.Lock()


def find_vlc():
    for p in (shutil.which("vlc"), r"%ProgramFiles%\VideoLAN\VLC\vlc.exe", r"%ProgramFiles(x86)%\VideoLAN\VLC\vlc.exe",
              os.path.join(os.path.dirname(os.path.abspath(__file__)), "bin", "vlc", "vlc.exe")):
        if p:
            p = os.path.expandvars(p)
            if os.path.isfile(p):
                return p
    return None


def _free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def _sout(kind, port, width=960):
    dst = f"127.0.0.1:{port}/"
    if kind == "mjpeg":
        return (f"#transcode{{vcodec=MJPG,fps=10,width={width},vb=3000,acodec=none}}:"
                f"standard{{access=http{{mime=multipart/x-mixed-replace;boundary={MJPEG_BOUNDARY}}},mux=mpjpeg,dst={dst}}}")
    # webm for the file player: VP8 video + Vorbis audio, streamable
    return ("#transcode{vcodec=VP80,vb=4000,width=1920,acodec=vorb,ab=192,channels=2,samplerate=48000,threads=4}:"
            f"standard{{access=http{{mime=video/webm}},mux=webm,dst={dst}}}")


def stream(key, source, kind="mjpeg", start_at=0):
    """Return the local URL of a running VLC stream for `source`, starting VLC if needed."""
    vlc = find_vlc()
    if not vlc:
        raise RuntimeError("VLC isn't installed on the media PC (videolan.org), so this feed can't be converted.")
    with _lock:
        s = _streams.get(key)
        if s and s["proc"].poll() is None and s.get("start_at", 0) == start_at:
            s["seen"] = time.time()
            return s["url"]
        if s:
            _kill(s)
        port = _free_port()
        cmd = [vlc, "-I", "dummy", "--dummy-quiet", "--no-video-title-show", "--sout-keep", "--no-sout-all",
               "--network-caching=600", "--rtsp-tcp", source, "--sout", _sout(kind, port)]
        if start_at:
            cmd.insert(-2, f"--start-time={int(start_at)}")
        flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        s = {"proc": proc, "url": f"http://127.0.0.1:{port}/", "seen": time.time(), "start_at": start_at, "kind": kind}
        _streams[key] = s
    # wait for VLC's HTTP output to come up
    deadline = time.time() + 12
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("VLC couldn't open that feed (check the address and the login).")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return s["url"]
        except OSError:
            time.sleep(0.25)
    return s["url"]


def touch(key):
    with _lock:
        if key in _streams:
            _streams[key]["seen"] = time.time()


def stop(key):
    with _lock:
        s = _streams.pop(key, None)
    if s:
        _kill(s)


def _kill(s):
    try:
        s["proc"].kill()
    except OSError:
        pass


def grab_jpeg(key, source, timeout=12):
    """One JPEG frame from a camera, via the MJPEG stream."""
    url = stream(key, source, "mjpeg")
    buf = b""
    end = time.time() + timeout
    with urllib.request.urlopen(url, timeout=timeout) as r:
        while time.time() < end:
            chunk = r.read(32768)
            if not chunk:
                break
            buf += chunk
            a = buf.find(b"\xff\xd8")
            if a >= 0:
                b = buf.find(b"\xff\xd9", a)
                if b > 0:
                    touch(key)
                    return buf[a:b + 2]
            if len(buf) > 8_000_000:
                buf = buf[-1_000_000:]
    raise RuntimeError("No picture from the camera yet.")


def _reaper():
    while True:
        time.sleep(10)
        now = time.time()
        with _lock:
            dead = [k for k, s in _streams.items() if now - s["seen"] > IDLE_SECONDS or s["proc"].poll() is not None]
            gone = [_streams.pop(k) for k in dead]
        for s in gone:
            _kill(s)


threading.Thread(target=_reaper, daemon=True).start()

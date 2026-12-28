"""LAN casting to the TV.

A phone (or any device on the network) sends a YouTube link, a link to a video, song or
photo, or a file (shared to the Remote from another app, or picked in the Remote's Cast
sheet). The TV asks whether to accept; once accepted the cast takes over the screen until
it ends or someone stops it from the TV or a Remote. YouTube casts go to the default
YouTube app when one is set.
"""
from __future__ import annotations

import os
import re
import secrets
import threading
import time
from urllib.parse import parse_qs, urlparse

ASK_SECONDS = 45
MEDIA_EXT = {
    "video": (".mp4", ".m4v", ".webm", ".mov", ".mkv", ".m3u8"),
    "audio": (".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg", ".opus"),
    "image": (".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".avif"),
}
YT = re.compile(r"(?:youtube\.com/(?:watch\?(?:.*&)?v=|shorts/|live/|embed/)|youtu\.be/|music\.youtube\.com/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{6,20})")


def kind_of_name(name):
    n = (name or "").lower()
    for k, exts in MEDIA_EXT.items():
        if n.endswith(exts):
            return k
    return None


def classify(url):
    """(kind, payload) for a link, or (None, reason)."""
    url = (url or "").strip()
    m = YT.search(url)
    if m:
        t = parse_qs(urlparse(url).query).get("t", [""])[0]
        return "youtube", {"video": m.group(1), "start": int(re.sub(r"\D", "", t) or 0) if t else 0}
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.netloc:
        return None, "Send a YouTube link, or a link to a video, song or photo."
    k = kind_of_name(u.path)
    if not k:
        return None, "Only YouTube links, videos, music and photos can be cast."
    return k, {"src": url}


def find_url(text):
    m = re.search(r"https?://\S+", text or "")
    return m.group(0).rstrip(").,;'\"") if m else ""


class Casts:
    def __init__(self, on_change):
        self.pending = None     # waiting for the TV to accept
        self.active = None      # on screen now
        self._lock = threading.Lock()
        self._changed = on_change

    def public(self):
        return {"pending": self.pending, "active": self.active}

    def request(self, kind, payload, title, sender):
        c = {"id": secrets.token_hex(5), "kind": kind, **payload, "title": (title or "")[:160] or {"youtube": "YouTube video", "video": "A video", "audio": "Music", "image": "A photo"}[kind],
             "from": (sender or "A device on your network")[:60], "at": time.time(), "expires": time.time() + ASK_SECONDS}
        with self._lock:
            self.pending = c
        threading.Timer(ASK_SECONDS + 1, self._expire, args=(c["id"],)).start()
        self._changed()
        return c

    def _expire(self, cid):
        with self._lock:
            if not self.pending or self.pending["id"] != cid:
                return
            self.pending = None
        self._changed()

    def answer(self, cid, accept):
        with self._lock:
            c = self.pending
            if not c or c["id"] != cid:
                return None
            self.pending = None
            if accept:
                self.active = dict(c, started=time.time())
        self._changed()
        return self.active if accept else None

    def stop(self, cid=None):
        with self._lock:
            if self.active and (not cid or self.active["id"] == cid):
                self.active = None
            elif self.pending and (not cid or self.pending["id"] == cid):
                self.pending = None
            else:
                return False
        self._changed()
        return True


def save_upload(folder, name, data):
    os.makedirs(folder, exist_ok=True)
    for f in os.listdir(folder):  # keep the folder small: casts are for now, not a library
        p = os.path.join(folder, f)
        try:
            if time.time() - os.path.getmtime(p) > 6 * 3600:
                os.remove(p)
        except OSError:
            pass
    ext = os.path.splitext(name or "")[1].lower()
    if not kind_of_name("x" + ext):
        return None, None
    fn = secrets.token_hex(8) + ext
    with open(os.path.join(folder, fn), "wb") as f:
        f.write(data)
    return fn, kind_of_name(fn)

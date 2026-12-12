"""YouTube apps (the "ReVanced" store): ad-free YouTube clients for the Android emulator.

Every app comes straight from its project's own GitHub releases, never from a mirror site.
ReVanced itself does not publish a ready-made YouTube APK: ReVanced Manager (its official
app) patches a YouTube APK on the device, so it is listed here as the way to get ReVanced
YouTube.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.request

UA = {"User-Agent": "AnythingMediaPlayer", "Accept": "application/vnd.github+json"}
CATALOG = [
    {"id": "smarttube", "name": "SmartTube", "repo": "yuliskov/SmartTube", "asset": r"SmartTube_stable_[\d.]+_universal\.apk", "color": "#e62117", "icon": "smart_display",
     "about": "Made for TVs: no ads, SponsorBlock, 4K/8K and HDR. Phones can cast to it with Link with TV code.", "casts": True},
    {"id": "revanced", "name": "ReVanced Manager", "repo": "ReVanced/revanced-manager", "asset": r"revanced-manager-[\d.]+\.apk", "color": "#9ed5ff", "icon": "build",
     "about": "The official way to get ReVanced YouTube: it patches a YouTube APK you provide, right on the TV.", "casts": False},
    {"id": "newpipe", "name": "NewPipe", "repo": "TeamNewPipe/NewPipe", "asset": r"NewPipe_v[\d.]+\.apk", "color": "#cd201f", "icon": "play_circle",
     "about": "Light, private YouTube player with downloads and background play. No account needed.", "casts": False},
    {"id": "tubular", "name": "Tubular", "repo": "polymorphicshade/Tubular", "asset": r"tubular_v[\d.]+\.apk", "color": "#ff7a45", "icon": "play_circle",
     "about": "NewPipe with SponsorBlock and Return YouTube Dislike built in.", "casts": False},
    {"id": "libretube", "name": "LibreTube", "repo": "libre-tube/LibreTube", "asset": r"app-release\.apk", "color": "#ff4b4b", "icon": "play_circle",
     "about": "Privacy-first YouTube client that streams through Piped.", "casts": False},
]
_jobs: dict[str, dict] = {}
_rel: dict[str, tuple[float, dict]] = {}


def _release(repo):
    hit = _rel.get(repo)
    if hit and time.time() - hit[0] < 6 * 3600:
        return hit[1]
    with urllib.request.urlopen(urllib.request.Request(f"https://api.github.com/repos/{repo}/releases/latest", headers=UA), timeout=20) as r:
        d = json.load(r)
    _rel[repo] = (time.time(), d)
    return d


def listing(installed_names):
    out = []
    for a in CATALOG:
        item = {k: a[k] for k in ("id", "name", "color", "icon", "about", "casts")}
        item["source"] = "github.com/" + a["repo"]
        try:
            rel = _release(a["repo"])
            item["version"] = rel.get("tag_name", "")
            item["date"] = (rel.get("published_at") or "")[:10]
        except Exception:  # noqa: BLE001
            item["version"], item["date"] = "", ""
        item["installed"] = a["name"].lower() in installed_names
        item["job"] = _jobs.get(a["id"])
        out.append(item)
    return out


def install(app_id, packages_dir, create_wrapped, on_change):
    a = next((x for x in CATALOG if x["id"] == app_id), None)
    if not a:
        return {"ok": False, "error": "Unknown app"}
    if (_jobs.get(app_id) or {}).get("state") == "downloading":
        return {"ok": True}

    def run():
        job = _jobs[app_id] = {"state": "downloading", "pct": 0}
        on_change()
        try:
            rel = _release(a["repo"])
            asset = next((x for x in rel["assets"] if re.fullmatch(a["asset"], x["name"])), None)
            if not asset:
                raise RuntimeError(f"{a['name']} {rel.get('tag_name')} has no APK to download.")
            os.makedirs(packages_dir, exist_ok=True)
            dest = os.path.join(packages_dir, asset["name"])
            with urllib.request.urlopen(urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": UA["User-Agent"]}), timeout=60) as r, open(dest, "wb") as f:
                total, got, last = int(r.headers.get("Content-Length") or asset.get("size") or 0), 0, 0
                while True:
                    chunk = r.read(1 << 18)
                    if not chunk:
                        break
                    f.write(chunk)
                    got += len(chunk)
                    if total and (got - last) > total / 20:
                        job["pct"], last = int(100 * got / total), got
                        on_change()
            if asset.get("size") and os.path.getsize(dest) != asset["size"]:
                raise RuntimeError("The download was cut off.")
            create_wrapped({"name": a["name"], "file": asset["name"], "color": a["color"], "icon": a["icon"], "install_mode": "android"})
            job.update(state="done", pct=100, version=rel.get("tag_name"))
        except Exception as e:  # noqa: BLE001
            job.update(state="failed", error=str(e))
        on_change()

    threading.Thread(target=run, daemon=True).start()
    return {"ok": True}

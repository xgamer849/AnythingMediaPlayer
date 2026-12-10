"""Home Assistant link: proxies the HA REST API so the token never leaves the media PC.

When HA isn't linked yet (or demo mode is on) it serves demo data, so every HA card can be previewed.
"""
from __future__ import annotations

import json
import random
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ALLOWED_DOMAINS = {"light", "switch", "climate", "media_player"}
_cache = {"t": 0.0, "states": None, "key": ""}
_lock = threading.Lock()


def _live(cfg):
    return bool(cfg.get("enabled") and cfg.get("url") and cfg.get("token") and not cfg.get("demo"))


def _req(cfg, path, data=None, timeout=8, raw=False):
    url = cfg["url"].rstrip("/") + path
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method="POST" if body is not None else "GET", headers={
        "Authorization": "Bearer " + cfg["token"], "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        payload = r.read()
        return (payload, r.headers.get("Content-Type", "image/jpeg")) if raw else json.loads(payload or b"null")


def _states(cfg, ttl=2.0):
    key = cfg["url"] + cfg["token"][-6:]
    with _lock:
        if _cache["states"] is not None and _cache["key"] == key and time.time() - _cache["t"] < ttl:
            return _cache["states"]
    st = _req(cfg, "/api/states")
    with _lock:
        _cache.update(t=time.time(), states=st, key=key)
    return st


def test(cfg):
    if not cfg.get("url") or not cfg.get("token"):
        return {"ok": False, "error": "Enter the Home Assistant URL and a long-lived access token."}
    try:
        info = _req(cfg, "/api/config")
        return {"ok": True, "name": info.get("location_name"), "version": info.get("version")}
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"Home Assistant answered {e.code} (check the token)."}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"Couldn't reach Home Assistant: {e}"}


def entities(cfg):
    if not _live(cfg):
        return {"ok": True, "demo": True, "entities": [
            {"entity_id": e, "name": n, "domain": e.split(".")[0]} for e, n in DEMO_NAMES.items()]}
    try:
        st = _states(cfg, ttl=0)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e), "entities": []}
    out = []
    for s in st:
        d = s["entity_id"].split(".")[0]
        if d in ("camera", "light", "climate", "media_player", "binary_sensor", "event"):
            out.append({"entity_id": s["entity_id"], "name": s["attributes"].get("friendly_name", s["entity_id"]), "domain": d})
    out.sort(key=lambda x: x["entity_id"])
    return {"ok": True, "demo": False, "entities": out}


def call_service(cfg, body):
    domain, service = body.get("domain", ""), body.get("service", "")
    data = body.get("data") or {}
    if domain not in ALLOWED_DOMAINS or not service.replace("_", "").isalnum():
        return {"ok": False, "error": "service not allowed"}
    if not cfg.get("enabled"):
        return {"ok": False, "error": "Home Assistant app is off."}
    if not _live(cfg):
        _demo_service(domain, service, data)
        return {"ok": True, "demo": True}
    try:
        _req(cfg, f"/api/services/{domain}/{service}", data)
        with _lock:
            _cache["t"] = 0
        return {"ok": True}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e)}


def camera_image(cfg, entity_id):
    if _live(cfg) and entity_id.startswith("camera."):
        try:
            return _req(cfg, "/api/camera_proxy/" + urllib.parse.quote(entity_id), raw=True, timeout=12)
        except Exception:  # noqa: BLE001
            pass
    return _demo_svg(entity_id), "image/svg+xml"


# --------------------------------------------------------------------------
def dashboard_data(cfg):
    feats = cfg.get("features", {})
    out = {"ok": True, "enabled": bool(cfg.get("enabled")), "demo": not _live(cfg), "features": feats}
    if not cfg.get("enabled"):
        return out
    if not _live(cfg):
        out.update(_demo_data())
        return out
    try:
        st = _states(cfg)
    except Exception as e:  # noqa: BLE001
        out.update(ok=False, error=f"Home Assistant unreachable: {e}")
        return out
    by = {s["entity_id"]: s for s in st}
    ents = cfg.get("entities", {})

    def pick(key, domain, limit, pred=None):
        ids = [e for e in ents.get(key) or [] if e in by]
        if not ids:
            ids = [s["entity_id"] for s in st if s["entity_id"].startswith(domain + ".") and (pred is None or pred(s))]
        return [by[e] for e in ids[:limit]]

    name = lambda s: s["attributes"].get("friendly_name", s["entity_id"])  # noqa: E731
    cams = pick("cameras", "camera", 12, lambda s: s["state"] != "unavailable")
    out["cameras"] = [{"entity": c["entity_id"], "name": name(c)} for c in cams]
    lights = pick("lights", "light", 16)
    out["lights"] = [{
        "entity": l["entity_id"], "name": name(l), "on": l["state"] == "on", "na": l["state"] == "unavailable",
        "brightness": round((l["attributes"].get("brightness") or 0) / 2.55),
        "rgb": l["attributes"].get("rgb_color"),
    } for l in lights]
    out["thermostats"] = [{
        "entity": c["entity_id"], "name": name(c), "mode": c["state"], "action": c["attributes"].get("hvac_action"),
        "current": c["attributes"].get("current_temperature"), "target": c["attributes"].get("temperature"),
        "low": c["attributes"].get("target_temp_low"), "high": c["attributes"].get("target_temp_high"),
        "humidity": c["attributes"].get("current_humidity"), "modes": c["attributes"].get("hvac_modes", []),
    } for c in pick("climate", "climate", 4)]
    players = pick("media_players", "media_player", 6, lambda s: "mass_player_type" in s["attributes"]) or \
        pick("media_players", "media_player", 6)
    playing = next((p for p in players if p["state"] == "playing"), players[0] if players else None)
    if playing:
        a = playing["attributes"]
        out["music"] = {"entity": playing["entity_id"], "name": name(playing), "state": playing["state"],
                        "title": a.get("media_title"), "artist": a.get("media_artist"), "album": a.get("media_album_name"),
                        "art": (cfg["url"] + a["entity_picture"]) if a.get("entity_picture", "").startswith("/") else a.get("entity_picture"),
                        "volume": round((a.get("volume_level") or 0) * 100),
                        "players": [{"entity": p["entity_id"], "name": name(p), "state": p["state"]} for p in players]}
    det_ids = [e for e in ents.get("detections") or [] if e in by] or [
        s["entity_id"] for s in st if s["entity_id"].startswith("binary_sensor.")
        and (s["entity_id"].endswith("_detected") or s["entity_id"].endswith("_motion"))]
    dets = sorted((by[e] for e in det_ids), key=lambda s: s.get("last_changed", ""), reverse=True)[:12]
    cam_ids = [s["entity_id"] for s in st if s["entity_id"].startswith("camera.")]
    out["detections"] = []
    for d in dets:
        base = d["entity_id"].split(".", 1)[1]
        for suf in ("_person_detected", "_vehicle_detected", "_animal_detected", "_package_detected", "_detected", "_motion"):
            if base.endswith(suf):
                base = base[: -len(suf)]
                kind = suf.strip("_").replace("_detected", "") or "motion"
                break
        else:
            kind = "motion"
        cam = next((c for c in cam_ids if c.split(".", 1)[1].startswith(base)), None)
        out["detections"].append({"entity": d["entity_id"], "camera": cam, "name": name(d), "kind": kind,
                                  "ts": d.get("last_changed"), "active": d["state"] == "on"})
    on = [l for l in out["lights"] if l["on"]]
    temps = [t["current"] for t in out["thermostats"] if t["current"] is not None]
    hums = [t["humidity"] for t in out["thermostats"] if t["humidity"] is not None]
    out["greeting"] = {"lights_on": len(on), "lights_total": len(out["lights"]),
                       "inside": round(sum(temps) / len(temps)) if temps else None,
                       "humidity": round(sum(hums) / len(hums)) if hums else None,
                       "cameras": len(out["cameras"])}
    return out


# --------------------------------------------------------------------------
# Demo data (no HA needed) - mirrors the Tigua dashboard cards
# --------------------------------------------------------------------------
DEMO_NAMES = {
    "camera.doorbell": "Doorbell", "camera.driveway": "Driveway", "camera.backyard": "Backyard",
    "camera.pool": "Pool", "camera.garage": "Garage", "camera.patio": "Patio",
    "light.living_room": "Living Room", "light.kitchen": "Kitchen", "light.dining": "Dining Table",
    "light.tv_backlight": "TV Backlight", "light.porch": "Porch", "light.soffit": "Soffit Lights",
    "light.office": "Office", "light.hallway": "Hallway",
    "climate.upstairs": "Upstairs", "climate.master_bedroom": "Master Bedroom",
    "media_player.living_room_speaker": "Living Room Speaker", "media_player.kitchen_speaker": "Kitchen Speaker",
}
_demo = {
    "lights": {"light.living_room": [True, 70, [255, 196, 120]], "light.kitchen": [True, 100, [255, 236, 210]],
               "light.dining": [False, 0, None], "light.tv_backlight": [True, 35, [90, 120, 255]],
               "light.porch": [False, 0, None], "light.soffit": [True, 60, [255, 150, 90]],
               "light.office": [False, 0, None], "light.hallway": [False, 0, None]},
    "climate": {"climate.upstairs": ["cool", 74, 72, 48], "climate.master_bedroom": ["heat_cool", 71, 70, 45]},
    "music": {"state": "playing", "volume": 32, "i": 0},
}
_TRACKS = [("Midnight City", "M83", "Hurry Up, We're Dreaming"), ("Holocene", "Bon Iver", "Bon Iver"),
           ("Intro", "The xx", "xx")]
_t0 = time.time()


def _demo_service(domain, service, data):
    ent = data.get("entity_id", "")
    if domain == "light" and ent in _demo["lights"]:
        L = _demo["lights"][ent]
        if service == "toggle":
            L[0] = not L[0]
            L[1] = L[1] or 80
        elif service == "turn_off":
            L[0] = False
        elif service == "turn_on":
            L[0] = True
            if "brightness_pct" in data:
                L[1] = int(data["brightness_pct"])
            if "rgb_color" in data:
                L[2] = data["rgb_color"]
            L[1] = L[1] or 80
    elif domain == "climate" and ent in _demo["climate"]:
        C = _demo["climate"][ent]
        if service == "set_temperature" and "temperature" in data:
            C[2] = float(data["temperature"])
        if service == "set_hvac_mode":
            C[0] = data.get("hvac_mode", C[0])
    elif domain == "media_player":
        m = _demo["music"]
        if service == "media_play_pause":
            m["state"] = "paused" if m["state"] == "playing" else "playing"
        elif service == "media_next_track":
            m["i"] = (m["i"] + 1) % len(_TRACKS)
        elif service == "media_previous_track":
            m["i"] = (m["i"] - 1) % len(_TRACKS)
        elif service == "volume_set":
            m["volume"] = round(float(data.get("volume_level", 0.3)) * 100)


def _demo_data():
    now = time.time()
    lights = [{"entity": e, "name": DEMO_NAMES[e], "on": v[0], "na": False, "brightness": v[1] if v[0] else 0, "rgb": v[2]}
              for e, v in _demo["lights"].items()]
    th = [{"entity": e, "name": DEMO_NAMES[e], "mode": v[0], "action": "cooling" if v[0] == "cool" else "idle",
           "current": v[1], "target": v[2], "humidity": v[3], "modes": ["off", "heat", "cool", "heat_cool"]}
          for e, v in _demo["climate"].items()]
    m = _demo["music"]
    t = _TRACKS[m["i"]]
    cams = [c for c in DEMO_NAMES if c.startswith("camera.")]
    kinds = ["person", "vehicle", "animal", "package", "motion", "person"]
    rnd = random.Random(int(now // 30))
    dets = []
    for i in range(10):
        cam = rnd.choice(cams)
        dets.append({"entity": f"binary_sensor.demo_{i}", "camera": cam, "name": DEMO_NAMES[cam],
                     "kind": rnd.choice(kinds), "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - i * rnd.randint(200, 900))) + "+00:00",
                     "active": i == 0})
    on = [l for l in lights if l["on"]]
    return {
        "greeting": {"lights_on": len(on), "lights_total": len(lights), "inside": 73, "humidity": 47, "cameras": len(cams)},
        "cameras": [{"entity": c, "name": DEMO_NAMES[c]} for c in cams],
        "lights": lights,
        "thermostats": th,
        "music": {"entity": "media_player.living_room_speaker", "name": "Living Room Speaker", "state": m["state"],
                  "title": t[0], "artist": t[1], "album": t[2], "art": None, "volume": m["volume"],
                  "players": [{"entity": e, "name": DEMO_NAMES[e], "state": "idle"} for e in DEMO_NAMES if e.startswith("media_player.")],
                  "position": int((now - _t0) % 240), "duration": 240},
        "detections": dets,
    }


_SCENES = {
    "doorbell": ("#3a4a5c", "#9fb3c8", "Doorbell"), "driveway": ("#2f3b2f", "#7d9c7a", "Driveway"),
    "backyard": ("#24402f", "#6fb08a", "Backyard"), "pool": ("#163d52", "#4fb6d8", "Pool"),
    "garage": ("#3b3329", "#b39b7a", "Garage"), "patio": ("#3d2f3a", "#c08fb0", "Patio"),
}


def _demo_svg(entity_id):
    key = entity_id.split(".")[-1]
    a, b, label = _SCENES.get(key, ("#2a2f36", "#7d8590", key.replace("_", " ").title()))
    ts = time.strftime("%I:%M:%S %p")
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{b}"/><stop offset="1" stop-color="{a}"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#g)"/>
<path d="M0 250 L120 200 L260 235 L400 180 L640 230 L640 360 L0 360Z" fill="{a}" opacity=".8"/>
<rect x="420" y="120" width="120" height="110" fill="{a}" opacity=".55"/><rect x="455" y="160" width="40" height="70" fill="{b}" opacity=".5"/>
<text x="20" y="34" font-family="Segoe UI,Arial" font-size="20" fill="#fff" opacity=".9">{label}  DEMO</text>
<text x="620" y="345" text-anchor="end" font-family="Consolas,monospace" font-size="16" fill="#fff" opacity=".8">{ts}</text>
</svg>"""
    return svg.encode()

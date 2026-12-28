"""Weather (Open-Meteo, no key) and news (Google News RSS). No Home Assistant needed."""
from __future__ import annotations

import html
import json
import re
import threading
import time
import urllib.parse
import urllib.request
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

UA = "AnythingMediaPlayer/0.1 (+local dashboard)"
_cache: dict = {}
_lock = threading.Lock()


def _get(url, ttl, timeout=10):
    now = time.time()
    with _lock:
        hit = _cache.get(url)
        if hit and now - hit[0] < ttl:
            return hit[1]
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read()
    with _lock:
        _cache[url] = (now, data)
    return data


def _nws_pop(lat, lon):
    """US only: National Weather Service hourly rain chance (Tigua raised Open-Meteo's chance with it)."""
    try:
        pts = json.loads(_get(f"https://api.weather.gov/points/{lat:.4f},{lon:.4f}", 86400, timeout=6))
        grid = json.loads(_get(pts["properties"]["forecastGridData"], 1800, timeout=8))
    except Exception:  # noqa: BLE001
        return {}
    out = {}
    from datetime import datetime, timedelta, timezone
    for v in grid["properties"].get("probabilityOfPrecipitation", {}).get("values", []):
        start, dur = v["validTime"].split("/")
        t0 = datetime.fromisoformat(start)
        m = re.match(r"P(?:(\d+)D)?T?(?:(\d+)H)?", dur)
        hours = (int(m.group(1) or 0) * 24 + int(m.group(2) or 0)) if m else 1
        for h in range(max(1, hours)):
            out[(t0 + timedelta(hours=h)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H")] = v["value"] or 0
    return out


def weather(lat, lon, units="fahrenheit"):
    if lat is None or lon is None:
        return {"ok": False, "error": "Set a location on Configuration > Weather & News."}
    t = "fahrenheit" if units == "fahrenheit" else "celsius"
    w = "mph" if t == "fahrenheit" else "kmh"
    q = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "timezone": "auto", "temperature_unit": t, "wind_speed_unit": w,
        "precipitation_unit": "inch" if t == "fahrenheit" else "mm",
        "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day,uv_index,pressure_msl",
        "hourly": "temperature_2m,precipitation_probability,precipitation,weather_code,relative_humidity_2m,wind_speed_10m,wind_direction_10m,is_day",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,wind_speed_10m_max,uv_index_max",
        "forecast_days": 7,
    })
    try:
        d = json.loads(_get("https://api.open-meteo.com/v1/forecast?" + q, 600))
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"Weather service unreachable: {e}"}
    h = d.get("hourly", {})
    times = h.get("time", [])
    off = d.get("utc_offset_seconds", 0)
    nws = _nws_pop(lat, lon) if -170 < lon < -60 and 15 < lat < 72 else {}
    from datetime import datetime, timedelta
    all_h = []
    for i, tm in enumerate(times):
        pop = h["precipitation_probability"][i]
        utc = (datetime.fromisoformat(tm) - timedelta(seconds=off)).strftime("%Y-%m-%dT%H")
        if utc in nws:
            pop = max(pop or 0, nws[utc])
        all_h.append({"time": tm, "temp": h["temperature_2m"][i], "pop": pop, "precip": h["precipitation"][i],
                      "code": h["weather_code"][i], "hum": h["relative_humidity_2m"][i], "ws": h["wind_speed_10m"][i],
                      "wd": h["wind_direction_10m"][i], "day": h["is_day"][i]})
    now_iso = d.get("current", {}).get("time", "")
    start = next((i for i, x in enumerate(all_h) if x["time"] >= now_iso[:13]), 0)
    dd = d.get("daily", {})
    daily = [
        {"date": dd["time"][i], "code": dd["weather_code"][i], "hi": dd["temperature_2m_max"][i], "lo": dd["temperature_2m_min"][i],
         "pop": dd["precipitation_probability_max"][i], "rain": dd["precipitation_sum"][i], "sunrise": dd["sunrise"][i],
         "sunset": dd["sunset"][i], "wind": dd["wind_speed_10m_max"][i], "uv": dd["uv_index_max"][i]}
        for i in range(len(dd.get("time", [])))
    ]
    for day in daily:  # day rain chance = highest hour (NWS included)
        hp = [x["pop"] for x in all_h if x["time"].startswith(day["date"]) and x["pop"] is not None]
        if hp:
            day["pop"] = max(day["pop"] or 0, max(hp))
    return {"ok": True, "units": "°F" if t == "fahrenheit" else "°C", "wind_units": w, "rain_units": "in" if t == "fahrenheit" else "mm",
            "current": d.get("current", {}), "hourly": all_h[start:start + 24], "hourly7": all_h, "daily": daily, "nws": bool(nws)}


def geocode(q):
    if not q.strip():
        return {"ok": True, "results": []}
    url = "https://geocoding-api.open-meteo.com/v1/search?" + urllib.parse.urlencode({"name": q, "count": 8, "language": "en"})
    try:
        d = json.loads(_get(url, 3600))
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e), "results": []}
    out = []
    for r in d.get("results", []) or []:
        label = ", ".join(x for x in (r.get("name"), r.get("admin1"), r.get("country_code")) if x)
        out.append({"name": label, "lat": r["latitude"], "lon": r["longitude"]})
    return {"ok": True, "results": out}


TOPICS = {"WORLD", "NATION", "BUSINESS", "TECHNOLOGY", "ENTERTAINMENT", "SPORTS", "SCIENCE", "HEALTH"}


def _clean(s):
    s = re.sub(r"<[^>]+>", " ", s or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def news(topic="TOP", q=""):
    base = "hl=en-US&gl=US&ceid=US:en"
    topic = (topic or "TOP").upper()
    if q:
        url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q + " when:7d"}) + "&" + base
    elif topic in TOPICS:
        url = f"https://news.google.com/rss/headlines/section/topic/{topic}?{base}"
    else:
        url = f"https://news.google.com/rss?{base}"
    try:
        root = ET.fromstring(_get(url, 900))
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"News feed unreachable: {e}", "items": []}
    items = []
    for it in root.iter("item"):
        title = _clean(it.findtext("title"))
        src_el = it.find("source")
        source = src_el.text if src_el is not None else ""
        if source and title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        pub = it.findtext("pubDate") or ""
        try:
            ts = parsedate_to_datetime(pub).timestamp()
        except (TypeError, ValueError):
            ts = 0
        desc = _clean(it.findtext("description"))
        if desc.startswith(title):
            desc = ""
        items.append({"title": title, "source": source, "ts": ts, "summary": desc[:400]})
        if len(items) >= 30:
            break
    return {"ok": True, "topic": topic, "q": q, "items": items}


# --------------------------------------------------------------------------
# News page (ported from the Tigua dashboard): categories, video reports, reader
# --------------------------------------------------------------------------
G = "hl=en-US&gl=US&ceid=US:en"
CATS = [
    ("top", "Top stories", f"https://news.google.com/rss?{G}"),
    ("local", "Local", None),
    ("regional", "Regional", None),
    ("world", "World", f"https://news.google.com/rss/headlines/section/topic/WORLD?{G}"),
    ("nation", "U.S.", f"https://news.google.com/rss/headlines/section/topic/NATION?{G}"),
    ("business", "Business", f"https://news.google.com/rss/headlines/section/topic/BUSINESS?{G}"),
    ("finance", "Markets", f"https://news.google.com/rss/search?q=stock+market+OR+markets+OR+Dow+OR+Nasdaq+when:2d&{G}"),
    ("tech", "Technology", f"https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?{G}"),
    ("science", "Science", f"https://news.google.com/rss/headlines/section/topic/SCIENCE?{G}"),
    ("health", "Health", f"https://news.google.com/rss/headlines/section/topic/HEALTH?{G}"),
    ("sports", "Sports", f"https://news.google.com/rss/headlines/section/topic/SPORTS?{G}"),
    ("ent", "Entertainment", f"https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?{G}"),
]
DEFAULT_CHANNELS = {
    "BBC News": "UC16niRr50-MSBwiO3YDb3RA", "Al Jazeera English": "UCNye-wNBqNL5ZzHSJj3l8Bg", "DW News": "UCknLrEdhRCp1aegoMqRaCZg",
    "FRANCE 24 English": "UCQfwfsi5VrQ8yKZ-UWmAEFg", "Sky News": "UCoMdktPbSTixAyNGwb-UYkQ", "NBC News": "UCeY0bbntWzzVIaj2z3QigXg",
    "ABC News": "UCBi2mrWuNuyYy4gbM6fU18Q", "CBS News": "UC8p1vwvWtl6T73JiExfWs1g", "Associated Press": "UC52X5wxOL_s5yw0dQk7NtgA",
    "Reuters": "UChqUTb7kYRX8-EiaN3XFrSQ",
}
GLOBAL = re.compile(r"BBC|Al Jazeera|DW News|France 24|Sky News|Reuters", re.I)
_nx = {"t": 0, "key": "", "data": None}
_nx_lock = threading.Lock()
ROOT = os.path.dirname(os.path.abspath(__file__))


def _rss_items(url, n=30):
    root = ET.fromstring(_get(url, 900))
    out = []
    for it in root.iter("item"):
        title = _clean(it.findtext("title"))
        src_el = it.find("source")
        source = src_el.text if src_el is not None else ""
        if source and title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        try:
            ts = parsedate_to_datetime(it.findtext("pubDate") or "").timestamp()
        except (TypeError, ValueError):
            ts = 0
        desc = _clean(it.findtext("description"))
        out.append({"title": title, "source": source, "ts": ts, "link": it.findtext("link") or "",
                    "summary": "" if desc.startswith(title) else desc[:400]})
    out.sort(key=lambda x: -x["ts"])
    return out[:n]


def _videos(channels, local_names):
    vids = []
    ns = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015", "media": "http://search.yahoo.com/mrss/"}

    def one(item):
        name, cid = item
        try:
            root = ET.fromstring(_get("https://www.youtube.com/feeds/videos.xml?channel_id=" + cid, 1800))
        except Exception:  # noqa: BLE001
            return []
        out = []
        for e in root.findall("a:entry", ns)[:6]:
            vid = e.findtext("yt:videoId", "", ns)
            st = e.find(".//media:statistics", ns)
            try:
                from datetime import datetime
                ts = datetime.fromisoformat(e.findtext("a:published", "", ns)).timestamp()
            except ValueError:
                ts = 0
            out.append({"id": vid, "title": e.findtext("a:title", "", ns), "channel": name, "ts": ts,
                        "views": int(st.get("views")) if st is not None and st.get("views") else 0,
                        "scope": "local" if name in local_names else "global" if GLOBAL.search(name) else "national"})
        return out

    with ThreadPoolExecutor(8) as ex:
        for v in ex.map(one, channels.items()):
            vids += v
    vids.sort(key=lambda v: -v["ts"])
    return vids[:60]


def newsx(settings):
    """All categories plus video reports, cached 15 minutes. Pictures come from the reader cache."""
    n = settings.get("news", {})
    local_q = n.get("local_query") or (settings.get("location", {}).get("name") or "").split(",")[0]
    regional_q = n.get("regional_query", "")
    chans = dict(DEFAULT_CHANNELS)
    chans.update(n.get("local_channels") or {})
    key = json.dumps([local_q, regional_q, sorted(chans)])
    with _nx_lock:
        if _nx["data"] and _nx["key"] == key and time.time() - _nx["t"] < 900:
            return _nx["data"]
    cats = {}

    def load(c):
        k, label, url = c
        if k == "local":
            if not local_q:
                return k, label, []
            url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": f'"{local_q}" when:14d'}) + "&" + G
        if k == "regional":
            if not regional_q:
                return k, label, []
            url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": regional_q + " when:7d"}) + "&" + G
        try:
            return k, label, _rss_items(url)
        except Exception:  # noqa: BLE001
            return k, label, []

    with ThreadPoolExecutor(8) as ex:
        for k, label, items in ex.map(load, CATS):
            if k == "regional" and not regional_q:
                continue
            cats[k] = {"label": label if k != "local" else f"Local · {local_q}" if local_q else "Local", "items": items}
    data = {"ok": True, "taken": time.time(), "cats": cats,
            "videos": _videos(chans, set((n.get("local_channels") or {}).keys()))}
    _attach_images(data)
    with _nx_lock:
        _nx.update(t=time.time(), key=key, data=data)
    threading.Thread(target=_prefetch, args=(data,), daemon=True).start()
    return data


def _cache_key(url):
    import hashlib
    return hashlib.md5(url.encode()).hexdigest()


def _cached_reader(url):
    f = os.path.join(ROOT, "data", "reader-cache", _cache_key(url) + ".json")
    try:
        with open(f, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def _attach_images(data):
    for c in data["cats"].values():
        for i in c["items"]:
            r = _cached_reader(i["link"])
            if r and r.get("image"):
                i["img"] = r["image"]


def _prefetch(data):
    """Read the first stories in the background so the hero and cards get pictures (Tigua did this on ARES)."""
    links = []
    for k in ("top", "local", "regional"):
        links += [i["link"] for i in data["cats"].get(k, {}).get("items", [])[:8]]
    todo = [u for u in links if not _cached_reader(u)]
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda u: reader(u, timeout=14), todo))
    _attach_images(data)


def reader(url, timeout=22):
    """Full article text through reader.py (Tigua's reader). Never opens the site for the viewer."""
    if not url.startswith("http"):
        return {"ok": False, "why": "bad link"}
    hit = _cached_reader(url)
    if hit:
        return hit
    try:
        flags = 0x08000000 if os.name == "nt" else 0
        r = subprocess.run([sys.executable, os.path.join(ROOT, "reader.py"), url], capture_output=True, text=True,
                           timeout=timeout, creationflags=flags, encoding="utf-8")
        return json.loads(r.stdout or "{}") or {"ok": False, "why": "No answer"}
    except subprocess.TimeoutExpired:
        return {"ok": False, "kind": "timeout", "why": "The site took too long to answer."}
    except ValueError:
        return {"ok": False, "kind": "error", "why": "The reader couldn't read that page."}

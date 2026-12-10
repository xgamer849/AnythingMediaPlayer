"""Weather (Open-Meteo, no key) and news (Google News RSS). No Home Assistant needed."""
from __future__ import annotations

import html
import json
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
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


def weather(lat, lon, units="fahrenheit"):
    if lat is None or lon is None:
        return {"ok": False, "error": "Set a location on Configuration > Weather & News."}
    t = "fahrenheit" if units == "fahrenheit" else "celsius"
    w = "mph" if t == "fahrenheit" else "kmh"
    q = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "timezone": "auto", "temperature_unit": t, "wind_speed_unit": w,
        "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
        "hourly": "temperature_2m,precipitation_probability,weather_code",
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
        "forecast_days": 7,
    })
    try:
        d = json.loads(_get("https://api.open-meteo.com/v1/forecast?" + q, 600))
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"Weather service unreachable: {e}"}
    h = d.get("hourly", {})
    now_iso = d.get("current", {}).get("time", "")
    times = h.get("time", [])
    start = next((i for i, x in enumerate(times) if x >= now_iso[:13]), 0)
    hourly = [
        {"time": times[i], "temp": h["temperature_2m"][i], "pop": h["precipitation_probability"][i], "code": h["weather_code"][i]}
        for i in range(start, min(start + 24, len(times)))
    ]
    dd = d.get("daily", {})
    daily = [
        {"date": dd["time"][i], "code": dd["weather_code"][i], "hi": dd["temperature_2m_max"][i], "lo": dd["temperature_2m_min"][i],
         "pop": dd["precipitation_probability_max"][i], "sunrise": dd["sunrise"][i], "sunset": dd["sunset"][i]}
        for i in range(len(dd.get("time", [])))
    ]
    return {"ok": True, "units": "°F" if t == "fahrenheit" else "°C", "wind_units": w, "current": d.get("current", {}),
            "hourly": hourly, "daily": daily}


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

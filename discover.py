"""Discover: what to watch, from JustWatch's catalog with ratings from every source.

JustWatch's public GraphQL endpoint (the one its own site uses) supplies the catalog:
popular and new titles, which services carry each one (with a link to the title on that
service), artwork, YouTube trailers, and scores from IMDb, Rotten Tomatoes (Tomatometer),
TMDB and JustWatch itself. Metacritic's Metascore comes from OMDb (omdbapi.com) when a free
OMDb key is set in Configuration; without one, Metacritic shows as unavailable.

"Source" picks whose opinion ranks and badges the lists: JustWatch (its popularity), IMDb,
Rotten Tomatoes, Metacritic, or All Sources (every available score scaled to 100 and
averaged). Filters and sorting are the same for every source.

Requests are cached (lists for an hour or more, title pages for 12 hours) and each response
carries a version hash, so the TV re-renders only when the data actually changed.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import re
import threading
import time
import urllib.parse
import urllib.request

API = "https://apis.justwatch.com/graphql"
IMG = "https://images.justwatch.com"
HDR = {"Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (AnythingMediaPlayer)"}
SOURCES = {"jw": "JustWatch", "rt": "Rotten Tomatoes", "mc": "Metacritic", "imdb": "IMDb", "all": "All Sources"}
GENRES = {"act": "Action", "ani": "Animation", "cmy": "Comedy", "crm": "Crime", "doc": "Documentary", "drm": "Drama", "fnt": "Fantasy",
          "fml": "Family", "hst": "History", "hrr": "Horror", "msc": "Music", "rma": "Romance", "scf": "Science fiction", "spt": "Sport",
          "trl": "Thriller", "war": "War", "wsn": "Western", "rly": "Reality"}
_cache: dict[str, tuple[float, object]] = {}
_lock = threading.Lock()
TTL = {"home": 3 * 3600, "new": 3600, "popular": 3 * 3600, "title": 12 * 3600, "packages": 24 * 3600, "omdb": 7 * 86400}

FIELDS = """id objectType
  content(country: $country, language: $language) { title originalReleaseYear shortDescription runtime
    genres { shortName } posterUrl backdrops { backdropUrl } ageCertification
    scoring { imdbScore imdbVotes tmdbScore tomatoMeter certifiedFresh jwRating }
    externalIds { imdbId } }
  offers(country: $country, platform: WEB) { monetizationType presentationType package { clearName shortName technicalName } standardWebURL }"""


def _gq(query, variables):
    req = urllib.request.Request(API, data=json.dumps({"query": query, "variables": variables}).encode(), headers=HDR)
    with urllib.request.urlopen(req, timeout=20) as r:
        d = json.load(r)
    if d.get("errors"):
        raise RuntimeError(d["errors"][0].get("message", "JustWatch error"))
    return d["data"]


def _cached(kind, key, fn):
    k = kind + ":" + key
    with _lock:
        hit = _cache.get(k)
        if hit and time.time() - hit[0] < TTL[kind]:
            return hit[1]
    v = fn()
    with _lock:
        _cache[k] = (time.time(), v)
    return v


def img(path, profile):
    if not path:
        return ""
    return IMG + path.replace("{profile}", profile).replace("{format}", "webp")


def packages(country="US"):
    return _cached("packages", country, lambda: _gq("query P($c: Country!) { packages(country: $c, platform: WEB) { shortName clearName technicalName icon } }", {"c": country})["packages"])


def _norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower().replace("+", "plus"))


def match_apps(apps, country="US"):
    """Which JustWatch service is each installed app: {app_id: [shortName, ...]}."""
    pk = packages(country)
    out = {}
    for a in apps:
        n, i = _norm(a.get("name")), _norm(a.get("id"))
        hits = [p["shortName"] for p in pk if n and (_norm(p["clearName"]) in (n, "amazon" + n) or _norm(p["technicalName"]) in (n, i)
                                                     or _norm(p["clearName"]).startswith(n) and len(n) >= 4
                                                     and not re.search(r"(amazon|apple ?tv|roku|channel)", p["clearName"].lower()[len(a.get("name", "")):]))]
        if hits:
            out[a["id"]] = hits
    return out


# ---------------------------------------------------------------------------- scores
def _omdb(imdb_id, key):
    if not key or not imdb_id:
        return {}

    def f():
        u = "https://www.omdbapi.com/?" + urllib.parse.urlencode({"i": imdb_id, "apikey": key})
        with urllib.request.urlopen(urllib.request.Request(u, headers=HDR), timeout=15) as r:
            d = json.load(r)
        ms = d.get("Metascore")
        return {"mc": int(ms) if ms and ms.isdigit() else None, "rated": d.get("Rated"), "awards": d.get("Awards")}
    try:
        return _cached("omdb", imdb_id, f)
    except Exception:  # noqa: BLE001
        return {}


def scores(sc, extra=None):
    sc = sc or {}
    out = {"imdb": sc.get("imdbScore"), "imdb_votes": sc.get("imdbVotes"), "rt": sc.get("tomatoMeter"), "fresh": bool(sc.get("certifiedFresh")),
           "tmdb": round(sc["tmdbScore"], 1) if sc.get("tmdbScore") else None,
           "jw": round(sc["jwRating"] * 100) if sc.get("jwRating") else None, "mc": (extra or {}).get("mc")}
    parts = [x for x in (out["imdb"] and out["imdb"] * 10, out["rt"], out["mc"], out["tmdb"] and out["tmdb"] * 10, out["jw"]) if x]
    out["all"] = round(sum(parts) / len(parts)) if parts else None
    return out


def score_for(s, src):
    return {"jw": s.get("jw"), "rt": s.get("rt"), "mc": s.get("mc"), "imdb": s.get("imdb") and s["imdb"] * 10, "all": s.get("all")}.get(src)


def _card(node, app_of, key=""):
    c = node.get("content") or {}
    offers = node.get("offers") or []
    apps, theaters = [], False
    for o in offers:
        if o.get("monetizationType") == "CINEMA":
            theaters = True
        aid = app_of.get((o.get("package") or {}).get("shortName"))
        if aid and aid not in apps and o.get("monetizationType") in ("FLATRATE", "FREE", "ADS", "FLATRATE_AND_BUY"):
            apps.append(aid)
    omdb = _omdb((c.get("externalIds") or {}).get("imdbId"), key) if key else {}
    return {"id": node["id"], "type": "movie" if node.get("objectType") == "MOVIE" else "show", "title": c.get("title"), "year": c.get("originalReleaseYear"),
            "poster": img(c.get("posterUrl"), "s332"), "genres": [g["shortName"] for g in c.get("genres") or []],
            "scores": scores(c.get("scoring"), omdb), "apps": apps, "theaters": theaters and not any(o.get("monetizationType") != "CINEMA" for o in offers)}


def _vars(country, first, flt, sort):
    return {"country": country, "language": "en", "first": first, "filter": flt, "sortBy": sort}


POP_Q = "query P($country: Country!, $language: Language!, $first: Int!, $filter: TitleFilter, $sortBy: PopularTitlesSorting!) { popularTitles(country: $country, first: $first, filter: $filter, sortBy: $sortBy) { edges { node { " + FIELDS + " } } } }"


def _popular(country, first, flt, sort):
    key = json.dumps([country, first, flt, sort], sort_keys=True)
    return _cached("popular", key, lambda: [e["node"] for e in _gq(POP_Q, _vars(country, first, flt, sort))["popularTitles"]["edges"]])


def _filter(f, appmap):
    flt = {}
    if f.get("type") in ("movie", "show"):
        flt["objectTypes"] = ["MOVIE" if f["type"] == "movie" else "SHOW"]
    if f.get("genre") in GENRES:
        flt["genres"] = [f["genre"]]
    if f.get("app") and appmap.get(f["app"]):
        flt["packages"] = appmap[f["app"]]
    if f.get("year"):
        y = int(f["year"])
        flt["releaseYear"] = {"min": y, "max": y + 9} if y % 10 == 0 else {"min": y}
    return flt


def _sorted(cards, src, sort):
    if sort == "score" or (sort == "popular" and src != "jw"):
        cards = sorted(cards, key=lambda c: score_for(c["scores"], src) or -1, reverse=True)
    elif sort == "newest":
        cards = sorted(cards, key=lambda c: c.get("year") or 0, reverse=True)
    elif sort == "az":
        cards = sorted(cards, key=lambda c: (c.get("title") or "").lower())
    return cards


def _version(obj):
    return hashlib.sha1(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()[:12]


def home(apps, f, src="jw", key="", country="US"):
    appmap = match_apps(apps, country)
    app_of = {s: a for a, ss in appmap.items() for s in ss}
    base = _filter({k: v for k, v in f.items() if k != "app"}, appmap)
    rows = []

    def row(title, flt, n=10, kind="top", sort="POPULAR"):
        nodes = _popular(country, 30 if src not in ("jw",) else n, flt, sort)
        cards = [_card(x, app_of, key) for x in nodes]
        if src != "jw":
            cards = [c for c in cards if score_for(c["scores"], src)]
            cards = sorted(cards, key=lambda c: score_for(c["scores"], src), reverse=True)
        if cards:
            rows.append({"title": title, "kind": kind, "items": cards[:n]})

    want = [f["app"]] if f.get("app") else list(appmap)
    if f.get("type") != "show":
        row("Top 10 movies", dict(base, objectTypes=["MOVIE"]))
    if f.get("type") != "movie":
        row("Top 10 shows", dict(base, objectTypes=["SHOW"]))
    names = {a["id"]: a["name"] for a in apps}
    for aid in want[:6]:
        if aid in appmap:
            row(f"Top 10 on {names.get(aid, aid)}", dict(base, packages=appmap[aid]))
    row("Trending now", base, n=20, kind="wide", sort="TRENDING")
    if f.get("type") != "show" and not f.get("app"):
        row("In theaters", dict(base, objectTypes=["MOVIE"], monetizationTypes=["CINEMA"]), n=15, kind="wide")
    out = {"rows": rows}
    out["version"] = _version(rows)
    return out


NEW_FIELDS = FIELDS.replace(" ageCertification", "")
NEW_Q = "query N($country: Country!, $language: Language!, $date: Date!, $filter: TitleFilter) { newTitles(country: $country, date: $date, first: 40, pageType: NEW, filter: $filter) { edges { newOffer(platform: WEB) { monetizationType package { shortName clearName } } node { ... on Movie { " + NEW_FIELDS + " } ... on Season { content(country: $country, language: $language) { seasonNumber } show { " + NEW_FIELDS + " } } } } } }"


def new(apps, f, src="jw", key="", country="US", days=4):
    appmap = match_apps(apps, country)
    app_of = {s: a for a, ss in appmap.items() for s in ss}
    flt = _filter(f, appmap)
    if not flt.get("packages"):
        flt["packages"] = sorted({s for ss in appmap.values() for s in ss})  # only services that are on this TV
    groups = []
    for d in range(days):
        day = datetime.date.today() - datetime.timedelta(days=d)
        k = json.dumps([country, day.isoformat(), flt], sort_keys=True)
        try:
            edges = _cached("new", k, lambda: _gq(NEW_Q, {"country": country, "language": "en", "date": day.isoformat(), "filter": flt})["newTitles"]["edges"])
        except Exception:  # noqa: BLE001
            edges = []
        items, seen = [], set()
        for e in edges:
            n = e.get("node") or {}
            season = (n.get("content") or {}).get("seasonNumber") if n.get("show") else None
            if n.get("show"):
                n = n["show"]
            if not n.get("id") or n["id"] in seen:
                continue
            seen.add(n["id"])
            c = _card(n, app_of, key)
            no = e.get("newOffer") or {}
            if season:
                c["season"] = season
            c["tag"] = app_of.get((no.get("package") or {}).get("shortName")) or (no.get("package") or {}).get("clearName")
            items.append(c)
        if f.get("sort") in ("score", "az", "newest"):
            items = _sorted(items, src, f["sort"])
        if items:
            groups.append({"date": day.isoformat(), "label": "Today" if d == 0 else "Yesterday" if d == 1 else f"{day:%A, %B} {day.day}", "items": items})
    out = {"groups": groups}
    out["version"] = _version(groups)
    return out


def popular(apps, f, src="jw", key="", country="US", page=1):
    appmap = match_apps(apps, country)
    app_of = {s: a for a, ss in appmap.items() for s in ss}
    flt = _filter(f, appmap)
    sort = {"newest": "RELEASE_YEAR", "az": "ALPHABETICAL", "trending": "TRENDING"}.get(f.get("sort"), "POPULAR")
    if src == "imdb" and f.get("sort") in (None, "", "popular", "score"):
        sort, flt = "IMDB_SCORE", dict(flt, imdbVotes={"min": 20000})
    nodes = _popular(country, min(100, 40 * page), flt, sort)
    cards = [_card(x, app_of, key) for x in nodes]
    if src not in ("jw", "imdb") or f.get("sort") == "score":
        cards = _sorted([c for c in cards if score_for(c["scores"], src)], src, "score")
    out = {"items": cards, "more": len(nodes) >= 40 * page and page < 3}
    out["version"] = _version(cards)
    return out


TITLE_Q = "query T($id: ID!, $country: Country!, $language: Language!) { node(id: $id) { ... on MovieOrShow { " + FIELDS.replace("externalIds { imdbId }", "externalIds { imdbId } clips { externalId provider name }") + " } } }"


def title(apps, tid, key="", country="US"):
    n = _cached("title", country + tid, lambda: _gq(TITLE_Q, {"id": tid, "country": country, "language": "en"})["node"])
    appmap = match_apps(apps, country)
    app_of = {s: a for a, ss in appmap.items() for s in ss}
    c = n.get("content") or {}
    card = _card(n, app_of, key)
    omdb = _omdb((c.get("externalIds") or {}).get("imdbId"), key)
    watch, elsewhere, seen = [], [], set()
    rank = {"FREE": 0, "ADS": 0, "FLATRATE": 1, "FLATRATE_AND_BUY": 1, "RENT": 2, "BUY": 3}
    n["offers"] = sorted(n.get("offers") or [], key=lambda o: rank.get(o.get("monetizationType"), 4))
    for o in n.get("offers") or []:
        p = o.get("package") or {}
        aid = app_of.get(p.get("shortName"))
        if o.get("monetizationType") == "CINEMA":
            continue
        if aid and aid not in seen:
            seen.add(aid)
            watch.append({"app": aid, "url": o.get("standardWebURL"), "how": o.get("monetizationType")})
        elif not aid and p.get("clearName") not in elsewhere and len(elsewhere) < 8:
            elsewhere.append(p.get("clearName"))
    bd = (c.get("backdrops") or [{}])[0].get("backdropUrl")
    card.update({"synopsis": c.get("shortDescription"), "runtime": c.get("runtime"), "rating": c.get("ageCertification") or omdb.get("rated"),
                 "backdrop": img(bd, "s1920"), "poster": img(c.get("posterUrl"), "s592"), "awards": omdb.get("awards"),
                 "trailers": [{"id": x["externalId"], "name": x.get("name") or "Trailer"} for x in (c.get("clips") or []) if x.get("provider") == "YOUTUBE"][:6],
                 "watch": watch, "elsewhere": elsewhere, "imdb_id": (c.get("externalIds") or {}).get("imdbId"), "has_mc_key": bool(key)})
    return card

"""User profiles: each person has their own look, layout and a few preferences.

Global (shared by everyone): the app list itself, Home Assistant, cameras, network, location, launch mode.
Per profile: theme, dark mode, accent color and its animation, clock, units, news sources,
app order and hidden apps, Home card order and hidden cards, pages pruned from the navbar,
and hidden sections of other pages.
"""
from __future__ import annotations

import copy
import hashlib
import secrets
import uuid

PREF_KEYS = ("theme", "dark", "accent", "anim", "clock_24h", "units", "pages_hidden", "sections_hidden", "recents")
PFPS = ["rocket", "planet", "cat", "ghost", "bolt", "heart", "star", "music", "game", "paw", "sun", "moon", "wave", "bird", "flower", "pizza"]


def _new(name, pfp, state, src=None):
    s = state["settings"]
    base = src or {}
    return {
        "id": uuid.uuid4().hex[:8], "name": name, "pfp": pfp if pfp in PFPS else PFPS[0],
        "pin_hash": "", "pin_salt": "",
        "prefs": copy.deepcopy(base.get("prefs") or {"theme": s.get("theme", "mint"), "dark": s.get("dark", True), "accent": "",
                                                      "anim": {"stops": [], "dur": 4, "rand": False, "on": False},
                                                      "clock_24h": s.get("clock_24h", False), "units": s.get("units", "fahrenheit"),
                                                      "pages_hidden": [], "sections_hidden": [], "recents": [],
                                                      "sources_off": list(s.get("news", {}).get("sources_off", []))}),
        "apps_order": list(base.get("apps_order") or [a["id"] for a in state["apps"]]),
        "apps_hidden": list(base.get("apps_hidden") or []),
        "home_cards": copy.deepcopy(base.get("home_cards") or state["home_cards"]),
    }


def ensure(state):
    """First run with profiles: turn the existing single layout into the first profile."""
    if state.get("profiles"):
        if state.get("active_profile") not in [p["id"] for p in state["profiles"]]:
            state["active_profile"] = state["profiles"][0]["id"]
        return False
    p = _new("Main", "rocket", state)
    p["apps_hidden"] = [a["id"] for a in state["apps"] if a.get("hidden")]
    for a in state["apps"]:
        a["hidden"] = False
    state["profiles"] = [p]
    state["active_profile"] = p["id"]
    return True


def get(state, pid=None):
    pid = pid or state.get("active_profile")
    for p in state.get("profiles", []):
        if p["id"] == pid:
            return p
    return state["profiles"][0]


def public(p):
    return {"id": p["id"], "name": p["name"], "pfp": p["pfp"], "pin_set": bool(p.get("pin_hash"))}


def view(state_copy, p, default_cards):
    """Fold a profile into a copy of the state, so the dashboards read one shape."""
    s = state_copy
    pr = p.get("prefs", {})
    for k in PREF_KEYS:
        if k in pr:
            s["settings"][k] = copy.deepcopy(pr[k])
    s["settings"]["news"]["sources_off"] = list(pr.get("sources_off", []))
    order = {aid: i for i, aid in enumerate(p.get("apps_order", []))}
    base = {a["id"]: i for i, a in enumerate(s["apps"])}
    s["apps"].sort(key=lambda a: (order.get(a["id"], 10_000 + base[a["id"]])))
    hid = set(p.get("apps_hidden", []))
    for a in s["apps"]:
        a["hidden"] = a["id"] in hid
    cards = [c for c in copy.deepcopy(p.get("home_cards", [])) if c.get("id") in {d["id"] for d in default_cards}]
    add_missing_cards(cards, default_cards)
    s["home_cards"] = cards
    s["profile"] = public(p)
    s["profiles"] = [public(x) for x in state_copy.get("profiles", [])]
    s.pop("profiles_raw", None)
    return s


def add_missing_cards(cards, default_cards):
    """New built-in cards go right after the card they follow by default (Discover below Apps)."""
    have = {c["id"] for c in cards}
    for i, d in enumerate(default_cards):
        if d["id"] in have:
            continue
        prev = next((default_cards[j]["id"] for j in range(i - 1, -1, -1) if default_cards[j]["id"] in have), None)
        at = next((k + 1 for k, c in enumerate(cards) if c["id"] == prev), 0 if prev is None else len(cards))
        cards.insert(at, copy.deepcopy(d))
        have.add(d["id"])


def apply_layout(p, body, known_cards, app_ids):
    """Layout edits (from the TV, the remote or Configuration) for one profile."""
    pr = p.setdefault("prefs", {})
    if "apps_order" in body:
        p["apps_order"] = [x for x in body["apps_order"] if x in app_ids]
    for aid, hid in (body.get("apps_hidden") or {}).items():
        s = set(p.get("apps_hidden", []))
        (s.add if hid else s.discard)(aid)
        p["apps_hidden"] = sorted(s)
    if "home_cards" in body:
        p["home_cards"] = [dict({"id": c["id"], "hidden": bool(c.get("hidden"))},
                                **{k: max(1, min(3, int(c[k]))) for k in ("w", "h") if isinstance(c.get(k), (int, float))})
                           for c in body["home_cards"] if c.get("id") in known_cards]
    if "news_sources_off" in body:
        pr["sources_off"] = [str(x) for x in body["news_sources_off"]][:300]
    if "pages_hidden" in body:
        pr["pages_hidden"] = [str(x) for x in body["pages_hidden"] if x != "home"][:40]
    if "sections_hidden" in body:
        pr["sections_hidden"] = [str(x) for x in body["sections_hidden"]][:200]
    for k in ("theme", "dark", "accent", "clock_24h", "units", "recents"):
        if k in body:
            pr[k] = body[k]
    if "anim" in body and isinstance(body["anim"], dict):
        a = body["anim"]
        stops = [{"c": str(x.get("c", ""))[:9], "p": max(0.0, min(1.0, float(x.get("p", 0))))} for x in (a.get("stops") or [])][:5]
        pr["anim"] = {"stops": stops, "dur": max(0.25, min(20.0, float(a.get("dur", 4)))), "rand": bool(a.get("rand")), "on": bool(a.get("on"))}
    if body.get("pfp") in PFPS:
        p["pfp"] = body["pfp"]


def set_pin(p, pin):
    if not pin:
        p["pin_hash"] = p["pin_salt"] = ""
        return
    p["pin_salt"] = secrets.token_hex(8)
    p["pin_hash"] = hashlib.sha256((p["pin_salt"] + pin).encode()).hexdigest()


def pin_ok(p, pin):
    if not p.get("pin_hash"):
        return True
    return secrets.compare_digest(hashlib.sha256((p["pin_salt"] + str(pin or "")).encode()).hexdigest(), p["pin_hash"])


def create(state, name, pfp, copy_from=None):
    src = get(state, copy_from) if copy_from else None
    p = _new(name, pfp, state, src)
    if not src:
        p["apps_hidden"] = []
    state["profiles"].append(p)
    return p

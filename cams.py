"""Cameras added directly (no Home Assistant / UniFi Protect needed): ONVIF, RTSP or an HTTP snapshot URL.

Detections stay a UniFi Protect (Home Assistant) feature; these cameras show on the Cameras card and page only.
"""
from __future__ import annotations

import base64
import hashlib
import os
import re
import socket
import threading
import time
import urllib.parse
import urllib.request
import uuid

import vlcengine

_snap_cache: dict[str, tuple[float, bytes, str]] = {}
_snap_lock = threading.Lock()


# ------------------------------------------------------------------ ONVIF
def _soap(url, body, user="", pw="", timeout=6):
    header = ""
    if user:
        created = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        nonce = os.urandom(16)
        digest = base64.b64encode(hashlib.sha1(nonce + created.encode() + pw.encode()).digest()).decode()
        header = ('<s:Header><Security s:mustUnderstand="1" xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">'
                  f'<UsernameToken><Username>{_x(user)}</Username>'
                  '<Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">'
                  f'{digest}</Password><Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">'
                  f'{base64.b64encode(nonce).decode()}</Nonce><Created xmlns="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">'
                  f'{created}</Created></UsernameToken></Security></s:Header>')
    env = ('<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">'
           f'{header}<s:Body>{body}</s:Body></s:Envelope>')
    req = urllib.request.Request(url, data=env.encode(), headers={"Content-Type": "application/soap+xml; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8", "replace")
        if "NotAuthorized" in txt or e.code in (400, 401):
            raise RuntimeError("The camera rejected the username or password.") from None
        raise RuntimeError(f"The camera answered {e.code}.") from None


def _x(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _tag(xml, name):
    m = re.search(rf"<(?:\w+:)?{name}>\s*([^<]+?)\s*</(?:\w+:)?{name}>", xml)
    return m.group(1).strip() if m else ""


def onvif_resolve(host, port, user, pw):
    """Ask an ONVIF camera for its RTSP stream and snapshot addresses."""
    port = int(port or 80)
    dev = f"http://{host}:{port}/onvif/device_service"
    caps = _soap(dev, '<GetCapabilities xmlns="http://www.onvif.org/ver10/device/wsdl"><Category>Media</Category></GetCapabilities>', user, pw)
    media = _tag(caps, "XAddr") or dev
    m = re.search(r"<(?:\w+:)?Media>.*?<(?:\w+:)?XAddr>([^<]+)<", caps, re.S)
    if m:
        media = m.group(1).strip()
    prof = _soap(media, '<GetProfiles xmlns="http://www.onvif.org/ver10/media/wsdl"/>', user, pw)
    tokens = re.findall(r'<(?:\w+:)?Profiles[^>]*\stoken="([^"]+)"', prof)
    if not tokens:
        raise RuntimeError("The camera didn't list any video profiles.")
    tok = tokens[0]
    su = _soap(media, '<GetStreamUri xmlns="http://www.onvif.org/ver10/media/wsdl"><StreamSetup>'
                      '<Stream xmlns="http://www.onvif.org/ver10/schema">RTP-Unicast</Stream>'
                      '<Transport xmlns="http://www.onvif.org/ver10/schema"><Protocol>RTSP</Protocol></Transport>'
                      f'</StreamSetup><ProfileToken>{_x(tok)}</ProfileToken></GetStreamUri>', user, pw)
    stream = _tag(su, "Uri")
    snap = ""
    try:
        sn = _soap(media, f'<GetSnapshotUri xmlns="http://www.onvif.org/ver10/media/wsdl"><ProfileToken>{_x(tok)}</ProfileToken></GetSnapshotUri>', user, pw)
        snap = _tag(sn, "Uri")
    except RuntimeError:
        pass
    if not stream and not snap:
        raise RuntimeError("The camera didn't give a stream address.")
    return {"stream_url": stream.replace("&amp;", "&"), "snapshot_url": snap.replace("&amp;", "&"), "profiles": len(tokens)}


def onvif_discover(wait=2.5):
    """WS-Discovery probe on the local network."""
    probe = ('<?xml version="1.0" encoding="UTF-8"?><e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" '
             'xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" '
             'xmlns:dn="http://www.onvif.org/ver10/network/wsdl"><e:Header><w:MessageID>uuid:%s</w:MessageID>'
             '<w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>'
             '<w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>'
             '<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>') % uuid.uuid4()
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    s.settimeout(0.4)
    found = {}
    try:
        s.sendto(probe.encode(), ("239.255.255.250", 3702))
        end = time.time() + wait
        while time.time() < end:
            try:
                data, addr = s.recvfrom(65535)
            except socket.timeout:
                continue
            x = data.decode("utf-8", "replace")
            if "NetworkVideoTransmitter" not in x and "onvif" not in x.lower():
                continue  # Windows/NAS computers answer WS-Discovery too
            xaddr = _tag(x, "XAddrs").split()[0] if _tag(x, "XAddrs") else ""
            u = urllib.parse.urlparse(xaddr)
            name = urllib.parse.unquote((re.search(r"onvif://www\.onvif\.org/name/(\S+)", x) or [None, ""])[1]).replace("_", " ")
            found[addr[0]] = {"ip": addr[0], "port": u.port or 80, "name": name or addr[0]}
    finally:
        s.close()
    return list(found.values())


# ------------------------------------------------------------------ pictures
def _with_auth(url, user, pw):
    if not user or not url.startswith("rtsp"):
        return url
    u = urllib.parse.urlparse(url)
    if u.username:
        return url
    cred = urllib.parse.quote(user, safe="") + ":" + urllib.parse.quote(pw, safe="")
    return u._replace(netloc=f"{cred}@{u.netloc}").geturl()


def _http_snapshot(url, user, pw):
    pm = urllib.request.HTTPPasswordMgrWithDefaultRealm()
    if user:
        pm.add_password(None, url, user, pw)
    op = urllib.request.build_opener(urllib.request.HTTPBasicAuthHandler(pm), urllib.request.HTTPDigestAuthHandler(pm))
    with op.open(url, timeout=8) as r:
        return r.read(), r.headers.get("Content-Type", "image/jpeg")


def rtsp_source(cam):
    return _with_auth(cam.get("stream_url") or cam.get("url", ""), cam.get("user", ""), cam.get("password", ""))


def snapshot(cam, max_age=8):
    key = cam["id"]
    with _snap_lock:
        hit = _snap_cache.get(key)
        if hit and time.time() - hit[0] < max_age:
            return hit[1], hit[2]
    data, ctype = None, "image/jpeg"
    if cam.get("snapshot_url"):
        try:
            data, ctype = _http_snapshot(cam["snapshot_url"], cam.get("user", ""), cam.get("password", ""))
        except Exception:  # noqa: BLE001
            data = None
    if data is None and (cam.get("stream_url") or cam.get("url")):
        data = vlcengine.grab_jpeg("cam-" + key, rtsp_source(cam))
    if data is None:
        raise RuntimeError("No picture: add a stream or snapshot address.")
    with _snap_lock:
        _snap_cache[key] = (time.time(), data, ctype)
    return data, ctype


def public(cam):
    c = {k: v for k, v in cam.items() if k != "password"}
    c["password_set"] = bool(cam.get("password"))
    for k in ("stream_url", "snapshot_url", "url"):  # never show embedded passwords
        if c.get(k):
            c[k] = re.sub(r"//[^/@]*:[^/@]*@", "//***@", c[k])
    return c

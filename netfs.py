"""File explorer back end: SMB network folders (Windows file sharing) and DLNA/UPnP media servers.

SMB is read through Windows itself (\\\\host\\share paths), so the media PC's saved Windows credentials apply;
a username/password per host can be added in Configuration and is applied with `net use`.
DLNA servers are found with SSDP (multicast on this subnet, unicast to other subnets and to specific IPs).
Only network paths are served: local drives of the media PC are not exposed.
"""
from __future__ import annotations

import ipaddress
import os
import re
import socket
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

VIDEO = {".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".wmv", ".flv", ".ts", ".m2ts", ".mpg", ".mpeg", ".3gp", ".ogv", ".vob"}
AUDIO = {".mp3", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".wma", ".alac", ".aiff"}
IMAGE = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".heic", ".avif", ".tif", ".tiff"}
BROWSER_VIDEO = {".mp4", ".m4v", ".webm", ".mov", ".ogv"}  # usually decodable by Chromium; others go through VLC
NO_WINDOW = 0x08000000 if os.name == "nt" else 0

_scan = {"running": False, "at": 0, "smb": [], "dlna": [], "subnets": []}
_scan_lock = threading.Lock()


def kind_of(name):
    ext = os.path.splitext(name)[1].lower()
    return "video" if ext in VIDEO else "audio" if ext in AUDIO else "image" if ext in IMAGE else "file"


# ------------------------------------------------------------------ scanning
def local_subnets(ips):
    out = []
    for ip in ips:
        try:
            if ipaddress.ip_address(ip).is_link_local or ip.startswith("127."):
                continue
            out.append(str(ipaddress.ip_network(ip + "/24", strict=False)))
        except ValueError:
            pass
    return out


def _hosts(subnets):
    hosts = []
    for n in subnets:
        try:
            net = ipaddress.ip_network(n.strip(), strict=False)
        except ValueError:
            continue
        if net.num_addresses > 1024:  # keep scans quick: /22 at most
            continue
        hosts += [str(h) for h in net.hosts()]
    return list(dict.fromkeys(hosts))


def _port_open(ip, port=445, timeout=0.35):
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def _name(ip):
    try:
        socket.setdefaulttimeout(1.0)
        return socket.gethostbyaddr(ip)[0].split(".")[0]
    except OSError:
        return ""
    finally:
        socket.setdefaulttimeout(None)


SSDP_MS = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\n"
           "ST: urn:schemas-upnp-org:device:MediaServer:1\r\n\r\n").encode()


def ssdp(unicast_ips=(), wait=3.0):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
    s.settimeout(0.3)
    locs = {}
    try:
        s.sendto(SSDP_MS, ("239.255.255.250", 1900))
        for ip in unicast_ips:
            try:
                s.sendto(SSDP_MS, (ip, 1900))
            except OSError:
                pass
        end = time.time() + wait
        while time.time() < end:
            try:
                data, addr = s.recvfrom(8192)
            except socket.timeout:
                continue
            m = re.search(rb"(?im)^location:\s*(\S+)", data)
            if m:
                locs[m.group(1).decode()] = addr[0]
    finally:
        s.close()
    out = []
    for loc, ip in locs.items():
        try:
            d = describe(loc)
            out.append({"name": d["name"], "ip": ip, "location": loc, "icon": d.get("icon")})
        except Exception:  # noqa: BLE001
            pass
    return out


def scan(lan_ips, extra_subnets, hosts):
    """Background scan of SMB hosts (TCP 445) and DLNA servers."""
    with _scan_lock:
        if _scan["running"]:
            return
        _scan["running"] = True
    try:
        subnets = list(dict.fromkeys(local_subnets(lan_ips) + [s for s in extra_subnets if s.strip()]))
        ips = _hosts(subnets)
        manual = [h["ip"] for h in hosts if h.get("ip")]
        with ThreadPoolExecutor(128) as ex:
            open_ = [ip for ip, ok in zip(ips, ex.map(_port_open, ips)) if ok]
        extra_ips = _hosts(extra_subnets)
        dlna = ssdp(unicast_ips=list(dict.fromkeys(extra_ips + manual)))
        with ThreadPoolExecutor(32) as ex:
            names = list(ex.map(_name, open_))
        smb = [{"ip": ip, "name": n or ip} for ip, n in zip(open_, names)]
        with _scan_lock:
            _scan.update(at=time.time(), smb=smb, dlna=dlna, subnets=subnets)
    finally:
        with _scan_lock:
            _scan["running"] = False


def scan_state():
    with _scan_lock:
        return dict(_scan)


# ------------------------------------------------------------------ SMB
def _unc_ok(path):
    return path.startswith("\\\\") and ".." not in path.replace("\\", "/").split("/")


def connect(host, user="", password=""):
    if not user:
        return
    subprocess.run(["net", "use", f"\\\\{host}\\IPC$", password, f"/user:{user}"], capture_output=True, creationflags=NO_WINDOW, timeout=15)


def shares(host, user="", password=""):
    connect(host, user, password)
    try:
        r = subprocess.run(["net", "view", f"\\\\{host}", "/all"], capture_output=True, text=True, creationflags=NO_WINDOW, timeout=20)
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"ok": False, "error": str(e)}
    out = []
    for line in r.stdout.splitlines():
        m = re.match(r"^(\S.*?)\s{2,}(Disk|Disque|Datentr\S*)\b", line)
        if m and not m.group(1).endswith("$"):
            out.append({"name": m.group(1).strip(), "path": f"\\\\{host}\\{m.group(1).strip()}", "type": "folder"})
    if not out and r.returncode != 0:
        msg = (r.stderr or r.stdout).strip().splitlines()
        return {"ok": False, "error": (msg[0] if msg else "Couldn't list shares") + " Add a username and password for this host in Configuration."}
    return {"ok": True, "items": out}


def listdir(path):
    if not _unc_ok(path):
        return {"ok": False, "error": "Only network folders can be browsed."}
    try:
        items = []
        with os.scandir(path) as it:
            for e in it:
                if e.name.startswith((".", "#", "@")) or e.name.lower() in ("desktop.ini", "thumbs.db", "$recycle.bin", "system volume information"):
                    continue
                try:
                    isdir = e.is_dir()
                    st = e.stat()
                except OSError:
                    continue
                items.append({"name": e.name, "path": os.path.join(path, e.name), "type": "folder" if isdir else kind_of(e.name),
                              "size": 0 if isdir else st.st_size, "mtime": st.st_mtime})
        items.sort(key=lambda x: (x["type"] != "folder", x["name"].lower()))
        return {"ok": True, "items": items}
    except OSError as e:
        return {"ok": False, "error": e.strerror or str(e)}


def open_file(path):
    if not _unc_ok(path) or not os.path.isfile(path):
        raise FileNotFoundError(path)
    return open(path, "rb"), os.path.getsize(path)


# ------------------------------------------------------------------ DLNA
NS = {"d": "urn:schemas-upnp-org:device-1-0"}
_desc_cache: dict[str, tuple[float, dict]] = {}


def describe(location):
    hit = _desc_cache.get(location)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    with urllib.request.urlopen(location, timeout=4) as r:
        root = ET.fromstring(r.read())
    dev = root.find("d:device", NS)
    name = dev.findtext("d:friendlyName", "", NS) if dev is not None else location
    ctrl = None
    for svc in root.iter("{urn:schemas-upnp-org:device-1-0}service"):
        if "ContentDirectory" in (svc.findtext("d:serviceType", "", NS) or ""):
            ctrl = urllib.parse.urljoin(location, svc.findtext("d:controlURL", "", NS))
    icon = None
    ic = root.find(".//d:icon/d:url", NS)
    if ic is not None and ic.text:
        icon = urllib.parse.urljoin(location, ic.text)
    d = {"name": name, "control": ctrl, "icon": icon}
    _desc_cache[location] = (time.time(), d)
    return d


def dlna_browse(location, object_id="0", start=0, count=300):
    d = describe(location)
    if not d["control"]:
        return {"ok": False, "error": "That server has no media library service."}
    body = ('<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
            '<u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1">'
            f'<ObjectID>{object_id}</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter>'
            f'<StartingIndex>{start}</StartingIndex><RequestedCount>{count}</RequestedCount><SortCriteria></SortCriteria>'
            '</u:Browse></s:Body></s:Envelope>')
    req = urllib.request.Request(d["control"], data=body.encode(), headers={
        "Content-Type": 'text/xml; charset="utf-8"',
        "SOAPACTION": '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"'})
    with urllib.request.urlopen(req, timeout=10) as r:
        env = ET.fromstring(r.read())
    result = None
    for el in env.iter():
        if el.tag.endswith("Result"):
            result = el.text
    if not result:
        return {"ok": True, "items": []}
    didl = ET.fromstring(result)
    items = []
    for el in didl:
        tag = el.tag.split("}")[-1]
        title = next((c.text for c in el if c.tag.endswith("}title")), "") or ""
        art = next((c.text for c in el if c.tag.endswith("albumArtURI")), None)
        if tag == "container":
            items.append({"name": title, "type": "folder", "id": el.get("id"), "art": art})
        elif tag == "item":
            res = [c for c in el if c.tag.endswith("}res")]
            if not res:
                continue
            best = res[0]
            proto = best.get("protocolInfo", "")
            mime = proto.split(":")[2] if proto.count(":") >= 3 else ""
            cls = next((c.text for c in el if c.tag.endswith("}class")), "") or ""
            kind = "video" if "video" in (mime + cls) else "audio" if "audio" in (mime + cls) else "image" if "image" in (mime + cls) else "file"
            items.append({"name": title, "type": kind, "url": best.text, "mime": mime, "size": int(best.get("size") or 0),
                          "duration": best.get("duration"), "art": art})
    return {"ok": True, "items": items, "server": d["name"]}


def probe_dlna_ip(ip):
    """A specific IP: unicast SSDP, then a few common DLNA description addresses."""
    found = ssdp(unicast_ips=[ip], wait=2.0)
    found = [f for f in found if f["ip"] == ip]
    if found:
        return found
    for port, path in ((8200, "/rootDesc.xml"), (32469, "/DeviceDescription.xml"), (9000, "/description.xml"),
                       (8096, "/dlna/description.xml"), (50001, "/description.xml"), (49152, "/description.xml"), (5001, "/description.xml")):
        loc = f"http://{ip}:{port}{path}"
        try:
            d = describe(loc)
            return [{"name": d["name"], "ip": ip, "location": loc, "icon": d.get("icon")}]
        except Exception:  # noqa: BLE001
            continue
    return []

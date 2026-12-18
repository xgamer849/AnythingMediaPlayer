"""Video and audio output profiles, plus a scanner for what this PC's hardware can do.

Profiles run strongest to weakest. Each one names the oldest port that can carry it:
the HDMI or DisplayPort version on the PC, the cable and the TV all have to reach it.
Bandwidth figures assume 10-bit color for HDR and CVT-R2 timings; "DSC" means Display
Stream Compression, which the GPU and the display both have to support.

Applying a video profile changes the Windows display mode (ChangeDisplaySettingsEx) and
reverts on its own after 15 seconds unless it is kept, so a mode the TV can't show never
leaves the screen black. Audio profiles are stored and handed to the players.
"""
from __future__ import annotations

import json
import subprocess
import sys
import threading

VIDEO = [
    # id, label, width, height, refresh, hdr, color, gbps (uncompressed), hdmi, dp
    ("8k240", "8K 240 Hz HDR", 7680, 4320, 240, True, "10-bit 4:2:0 + DSC", 318.0, "HDMI 2.2 (DSC)", "DisplayPort 2.1 UHBR20 (DSC)"),
    ("8k120", "8K 120 Hz HDR", 7680, 4320, 120, True, "10-bit 4:2:0 + DSC", 159.0, "HDMI 2.1 FRL 48G (DSC)", "DisplayPort 2.1 UHBR13.5 (DSC)"),
    ("8k60", "8K 60 Hz HDR", 7680, 4320, 60, True, "10-bit 4:2:0", 80.0, "HDMI 2.1 FRL 48G (DSC)", "DisplayPort 1.4 (DSC)"),
    ("4k240", "4K 240 Hz HDR", 3840, 2160, 240, True, "10-bit 4:4:4 + DSC", 79.6, "HDMI 2.1 FRL 48G (DSC)", "DisplayPort 1.4 (DSC)"),
    ("4k165", "4K 165 Hz HDR", 3840, 2160, 165, True, "10-bit 4:4:4", 54.0, "HDMI 2.1 FRL 48G (DSC)", "DisplayPort 1.4 (DSC)"),
    ("4k144", "4K 144 Hz HDR", 3840, 2160, 144, True, "10-bit 4:4:4", 47.0, "HDMI 2.1 FRL 48G", "DisplayPort 1.4 (DSC)"),
    ("4k120", "4K 120 Hz HDR", 3840, 2160, 120, True, "10-bit 4:4:4", 40.1, "HDMI 2.1 FRL 40G", "DisplayPort 1.4 (DSC)"),
    ("4k60hdr", "4K 60 Hz HDR", 3840, 2160, 60, True, "10-bit 4:2:2", 17.8, "HDMI 2.0", "DisplayPort 1.4"),
    ("4k60", "4K 60 Hz", 3840, 2160, 60, False, "8-bit 4:4:4", 15.7, "HDMI 2.0", "DisplayPort 1.2"),
    ("1440p240", "1440p 240 Hz", 2560, 1440, 240, False, "8-bit 4:4:4", 23.6, "HDMI 2.1", "DisplayPort 1.4"),
    ("1440p144", "1440p 144 Hz", 2560, 1440, 144, False, "8-bit 4:4:4", 14.1, "HDMI 2.0", "DisplayPort 1.2"),
    ("1440p120", "1440p 120 Hz", 2560, 1440, 120, False, "8-bit 4:4:4", 11.8, "HDMI 2.0", "DisplayPort 1.2"),
    ("4k30", "4K 30 Hz", 3840, 2160, 30, False, "8-bit 4:4:4", 7.9, "HDMI 1.4", "DisplayPort 1.1"),
    ("1080p240", "1080p 240 Hz", 1920, 1080, 240, False, "8-bit 4:4:4", 13.3, "HDMI 2.0", "DisplayPort 1.2"),
    ("1080p120", "1080p 120 Hz", 1920, 1080, 120, False, "8-bit 4:4:4", 6.6, "HDMI 1.4", "DisplayPort 1.2"),
    ("1080p60", "1080p 60 Hz", 1920, 1080, 60, False, "8-bit 4:4:4", 3.2, "HDMI 1.3", "DisplayPort 1.1"),
    ("720p60", "720p 60 Hz", 1280, 720, 60, False, "8-bit 4:4:4", 1.5, "HDMI 1.0", "DisplayPort 1.1"),
]

AUDIO = [
    # id, label, detail, hdmi, dp, vlc options
    ("atmos", "Dolby Atmos / DTS:X passthrough", "Sends Dolby TrueHD, Dolby Digital Plus and DTS-HD untouched to a receiver or soundbar that decodes them.",
     "HDMI 1.4 (eARC from the TV to a receiver)", "DisplayPort 1.2", ["--spdif", "--hdmi-audio-passthrough"]),
    ("pcm71", "7.1 surround (PCM)", "The PC decodes everything to 8 channels of uncompressed audio.", "HDMI 1.3", "DisplayPort 1.2", ["--audio-channels=8"]),
    ("pcm51", "5.1 surround (PCM)", "The PC decodes everything to 6 channels.", "HDMI 1.1", "DisplayPort 1.1", ["--audio-channels=6"]),
    ("stereo", "Stereo", "Two channels, downmixed when the source has more. Works with any TV.", "HDMI 1.0", "DisplayPort 1.1", ["--audio-channels=2", "--stereo-mode=1"]),
]


def video_list():
    return [{"id": v[0], "label": v[1], "w": v[2], "h": v[3], "hz": v[4], "hdr": v[5], "color": v[6], "gbps": v[7], "hdmi": v[8], "dp": v[9]} for v in VIDEO]


def audio_list():
    return [{"id": a[0], "label": a[1], "detail": a[2], "hdmi": a[3], "dp": a[4]} for a in AUDIO]


def vlc_audio_args(profile_id):
    for a in AUDIO:
        if a[0] == profile_id:
            return list(a[5])
    return []


# ---------------------------------------------------------------------------- scanner
_PS = r"""
$o = @{}
$o.gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { @{ name = $_.Name; driver = $_.DriverVersion; vram = [int64]$_.AdapterRAM; w = $_.CurrentHorizontalResolution; h = $_.CurrentVerticalResolution; hz = $_.CurrentRefreshRate } })
$o.cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1).Name
$o.ram = [int64](Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
$o.audio = @(Get-CimInstance Win32_SoundDevice | ForEach-Object { $_.Name })
$o.monitors = @()
try {
  $ids = Get-CimInstance -Namespace root\wmi WmiMonitorID -ErrorAction Stop
  $con = @(Get-CimInstance -Namespace root\wmi WmiMonitorConnectionParams -ErrorAction SilentlyContinue)
  foreach ($m in $ids) {
    $c = $con | Where-Object { $_.InstanceName -eq $m.InstanceName } | Select-Object -First 1
    $o.monitors += @{ name = (($m.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ }) -join ''); maker = (($m.ManufacturerName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ }) -join ''); tech = if ($c) { [int]$c.VideoOutputTechnology } else { -1 } }
  }
} catch {}
$o | ConvertTo-Json -Depth 4 -Compress
"""
TECH = {0: "VGA", 4: "DVI", 5: "HDMI", 10: "DisplayPort", 11: "DisplayPort (built in)", 12: "UDI", 14: "USB-C / DisplayPort", 15: "Miracast", -2147483648: "Built-in panel"}


def _modes():
    """Every mode Windows will offer on the primary display: (w, h, hz, bits)."""
    if sys.platform != "win32":
        return []
    import ctypes
    from ctypes import wintypes

    class DEVMODEW(ctypes.Structure):
        _fields_ = [("dmDeviceName", wintypes.WCHAR * 32), ("dmSpecVersion", wintypes.WORD), ("dmDriverVersion", wintypes.WORD),
                    ("dmSize", wintypes.WORD), ("dmDriverExtra", wintypes.WORD), ("dmFields", wintypes.DWORD),
                    ("dmPositionX", wintypes.LONG), ("dmPositionY", wintypes.LONG), ("dmDisplayOrientation", wintypes.DWORD),
                    ("dmDisplayFixedOutput", wintypes.DWORD), ("dmColor", wintypes.SHORT), ("dmDuplex", wintypes.SHORT),
                    ("dmYResolution", wintypes.SHORT), ("dmTTOption", wintypes.SHORT), ("dmCollate", wintypes.SHORT),
                    ("dmFormName", wintypes.WCHAR * 32), ("dmLogPixels", wintypes.WORD), ("dmBitsPerPel", wintypes.DWORD),
                    ("dmPelsWidth", wintypes.DWORD), ("dmPelsHeight", wintypes.DWORD), ("dmDisplayFlags", wintypes.DWORD),
                    ("dmDisplayFrequency", wintypes.DWORD), ("dmICMMethod", wintypes.DWORD), ("dmICMIntent", wintypes.DWORD),
                    ("dmMediaType", wintypes.DWORD), ("dmDitherType", wintypes.DWORD), ("dmReserved1", wintypes.DWORD),
                    ("dmReserved2", wintypes.DWORD), ("dmPanningWidth", wintypes.DWORD), ("dmPanningHeight", wintypes.DWORD)]

    globals()["DEVMODEW"] = DEVMODEW
    out, i = set(), 0
    dm = DEVMODEW(); dm.dmSize = ctypes.sizeof(DEVMODEW)
    while ctypes.windll.user32.EnumDisplaySettingsW(None, i, ctypes.byref(dm)):
        out.add((dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency, dm.dmBitsPerPel))
        i += 1
    return sorted(out, reverse=True)


def scan():
    info = {"gpus": [], "monitors": [], "audio": [], "cpu": "", "ram": 0}
    if sys.platform == "win32":
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _PS], capture_output=True, text=True, timeout=25,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            info.update(json.loads(r.stdout or "{}"))
        except Exception as e:  # noqa: BLE001
            info["error"] = str(e)
        info["scanned"] = "error" not in info
    for k in ("gpus", "monitors", "audio"):
        v = info.get(k) or []
        info[k] = v if isinstance(v, list) else [v]
    for m in info["monitors"]:
        m["port"] = TECH.get(m.get("tech"), "Unknown")
    modes = _modes()
    info["modes"] = [{"w": w, "h": h, "hz": hz} for (w, h, hz, b) in modes if b >= 24]
    best = {}
    for (w, h, hz, _b) in modes:
        best[(w, h)] = max(best.get((w, h), 0), hz)
    info["max"] = max(({"w": w, "h": h, "hz": hz} for (w, h), hz in best.items()), key=lambda x: (x["w"] * x["h"], x["hz"]), default=None)

    def fits(v):
        return any(w == v["w"] and h == v["h"] and hz >= v["hz"] - 1 for (w, h, hz, _b) in modes)

    vids = video_list()
    for v in vids:
        v["supported"] = fits(v) if modes else None
    rec = next((v["id"] for v in vids if v["supported"]), None)
    port = next((m["port"] for m in info["monitors"] if m.get("port") not in ("Unknown", "Built-in panel")), "")
    info["recommended"] = {"video": rec, "audio": _rec_audio(info, port), "port": port}
    info["video"] = vids
    return info


def _rec_audio(info, port):
    names = " ".join(info.get("audio") or []).lower()
    if "hdmi" in port.lower() or "displayport" in port.lower() or "nvidia high definition" in names or "amd high definition" in names:
        return "pcm51"
    return "stereo"


# ---------------------------------------------------------------------------- apply (with automatic revert)
_pending = {"timer": None, "prev": None}


def _current():
    if sys.platform != "win32":
        return None
    import ctypes
    _modes()
    dm = DEVMODEW(); dm.dmSize = ctypes.sizeof(DEVMODEW)  # noqa: F821
    ctypes.windll.user32.EnumDisplaySettingsW(None, -1, ctypes.byref(dm))  # ENUM_CURRENT_SETTINGS
    return (dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency)


def _set(w, h, hz):
    import ctypes
    _modes()
    dm = DEVMODEW(); dm.dmSize = ctypes.sizeof(DEVMODEW)  # noqa: F821
    dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency = w, h, hz
    dm.dmFields = 0x80000 | 0x100000 | 0x400000  # DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY
    return ctypes.windll.user32.ChangeDisplaySettingsExW(None, ctypes.byref(dm), None, 0x1, None)  # CDS_UPDATEREGISTRY


def apply_video(profile_id, live, revert_after=15):
    v = next((x for x in video_list() if x["id"] == profile_id), None)
    if not v:
        return {"ok": False, "error": "Unknown profile"}
    if not live or sys.platform != "win32":
        return {"ok": True, "applied": False, "message": "Saved. The display mode changes on the media PC in Live mode."}
    prev = _current()
    rc = _set(v["w"], v["h"], v["hz"])
    if rc != 0:
        return {"ok": False, "error": f"Windows refused {v['label']} (code {rc}). The PC, cable or TV can't carry it."}
    keep_pending_cancel()
    _pending["prev"] = prev
    t = threading.Timer(revert_after, lambda: _set(*prev) if prev else None)
    t.daemon = True
    _pending["timer"] = t
    t.start()
    return {"ok": True, "applied": True, "revert_in": revert_after, "message": f"Switched to {v['label']}. Keep it within {revert_after} seconds or it switches back."}


def keep_pending_cancel():
    t = _pending.get("timer")
    if t:
        t.cancel()
    _pending["timer"] = None
    return {"ok": True}


# ---------------------------------------------------------------------------- HDR (Windows "advanced color")
def _hdr_paths():
    """[(adapterId, targetId)] of the active displays, through QueryDisplayConfig."""
    import ctypes
    from ctypes import wintypes as W

    class LUID(ctypes.Structure):
        _fields_ = [("LowPart", W.DWORD), ("HighPart", W.LONG)]

    class SRC(ctypes.Structure):
        _fields_ = [("adapterId", LUID), ("id", ctypes.c_uint32), ("modeInfoIdx", ctypes.c_uint32), ("statusFlags", ctypes.c_uint32)]

    class TGT(ctypes.Structure):
        _fields_ = [("adapterId", LUID), ("id", ctypes.c_uint32), ("modeInfoIdx", ctypes.c_uint32), ("outputTechnology", ctypes.c_uint32),
                    ("rotation", ctypes.c_uint32), ("scaling", ctypes.c_uint32), ("rrNum", ctypes.c_uint32), ("rrDen", ctypes.c_uint32),
                    ("scanLineOrdering", ctypes.c_uint32), ("targetAvailable", W.BOOL), ("statusFlags", ctypes.c_uint32)]

    class PATH(ctypes.Structure):
        _fields_ = [("sourceInfo", SRC), ("targetInfo", TGT), ("flags", ctypes.c_uint32)]

    class MODE(ctypes.Structure):
        _fields_ = [("infoType", ctypes.c_uint32), ("id", ctypes.c_uint32), ("adapterId", LUID), ("info", ctypes.c_byte * 48)]

    class HEADER(ctypes.Structure):
        _fields_ = [("type", ctypes.c_uint32), ("size", ctypes.c_uint32), ("adapterId", LUID), ("id", ctypes.c_uint32)]

    class GETINFO(ctypes.Structure):
        _fields_ = [("header", HEADER), ("value", ctypes.c_uint32), ("colorEncoding", ctypes.c_uint32), ("bitsPerColorChannel", ctypes.c_uint32)]

    class SETSTATE(ctypes.Structure):
        _fields_ = [("header", HEADER), ("value", ctypes.c_uint32)]

    u = ctypes.windll.user32
    np_, nm = ctypes.c_uint32(), ctypes.c_uint32()
    if u.GetDisplayConfigBufferSizes(2, ctypes.byref(np_), ctypes.byref(nm)):  # QDC_ONLY_ACTIVE_PATHS
        return [], None
    paths, modes = (PATH * np_.value)(), (MODE * nm.value)()
    if u.QueryDisplayConfig(2, ctypes.byref(np_), paths, ctypes.byref(nm), modes, None):
        return [], None
    return [(paths[i].targetInfo.adapterId, paths[i].targetInfo.id) for i in range(np_.value)], (HEADER, GETINFO, SETSTATE)


def hdr_state():
    """{"supported": bool|None, "on": bool}. None = can't tell (not Windows)."""
    if sys.platform != "win32":
        return {"supported": None, "on": False}
    try:
        import ctypes
        targets, T = _hdr_paths()
        sup = on = False
        for adapter, tid in targets:
            info = T[1]()
            info.header.type, info.header.size, info.header.adapterId, info.header.id = 9, ctypes.sizeof(T[1]), adapter, tid  # GET_ADVANCED_COLOR_INFO
            if ctypes.windll.user32.DisplayConfigGetDeviceInfo(ctypes.byref(info)) == 0:
                sup |= bool(info.value & 1)
                on |= bool(info.value & 2)
        return {"supported": sup, "on": on}
    except Exception:  # noqa: BLE001
        return {"supported": None, "on": False}


def set_hdr(on, live):
    st = hdr_state()
    if not live or sys.platform != "win32":
        return {"ok": True, "applied": False, "message": "Saved. HDR switches on the media PC in Live mode."}
    if not st["supported"]:
        return {"ok": False, "error": "This display or connection can't show HDR."}
    import ctypes
    targets, T = _hdr_paths()
    done = 0
    for adapter, tid in targets:
        s = T[2]()
        s.header.type, s.header.size, s.header.adapterId, s.header.id = 10, ctypes.sizeof(T[2]), adapter, tid  # SET_ADVANCED_COLOR_STATE
        s.value = 1 if on else 0
        done += ctypes.windll.user32.DisplayConfigSetDeviceInfo(ctypes.byref(s)) == 0
    return {"ok": bool(done), "applied": bool(done), "message": f"HDR {'on' if on else 'off'}."} if done else {"ok": False, "error": "Windows refused to change HDR."}


# ---------------------------------------------------------------------------- the TV's Video and Audio menus
QUALITY = [("", "Auto", 0), ("2160", "4K", 2160), ("1440", "1440p", 1440), ("1080", "1080p", 1080), ("720", "720p", 720)]
OPT_DEFAULTS = {"quality": "", "hwdec": True, "deint": False, "level": False, "night": False, "headphones": False, "delay": 0}


def vlc_args(settings):
    """VLC options from the Video and Audio menus (audio format, filters, lip sync, quality cap, decoding)."""
    o = dict(OPT_DEFAULTS, **(settings.get("av_opts") or {}))
    args = vlc_audio_args(settings.get("av_audio") or "")
    filters = [f for f, k in (("normvol", "level"), ("compressor", "night"), ("headphone", "headphones")) if o.get(k)]
    if filters:
        args.append("--audio-filter=" + ":".join(filters))
    if o.get("delay"):
        args.append(f"--audio-desync={int(o['delay'])}")
    if o.get("quality"):
        args.append(f"--preferred-resolution={int(o['quality'])}")
    args.append("--avcodec-hw=" + ("any" if o.get("hwdec") else "none"))
    if o.get("deint"):
        args += ["--deinterlace=1", "--deinterlace-mode=yadif2x"]
    return args


def av_menu(info, settings, hdr, screen=None):
    """The settings shown in the TV's Video and Audio menus. Anything the hardware can't do carries "na" (the reason)
    and is grayed out. Without a hardware scan (preview), the screen showing the dashboard stands in for the display."""
    o = dict(OPT_DEFAULTS, **(settings.get("av_opts") or {}))
    vids = info.get("video") or video_list()
    port = (info.get("recommended") or {}).get("port") or ""
    mx = info.get("max")
    guess = not info.get("modes")
    if guess and screen:
        mx = {"w": screen[0], "h": screen[1], "hz": 60}

    def vna(v):
        if v.get("supported") is True:
            return ""
        if v.get("supported") is False or (mx and (v["w"] > mx["w"] or v["h"] > mx["h"] or v["hz"] > mx["hz"] + 1)):
            return f"Needs {v['hdmi']} or {v['dp']}"
        return ""

    rec = (info.get("recommended") or {}).get("video")
    res = [{"id": "", "label": "Leave as Windows has it", "note": "No change"}] + [
        {"id": v["id"], "label": v["label"], "note": ("Recommended · " if v["id"] == rec else "") + v["color"], "na": vna(v)} for v in vids]
    maxh = mx["h"] if mx else 0
    quality = [{"id": q, "label": n, "na": f"Needs a {n} display" if h and maxh and h > maxh else ""} for q, n, h in QUALITY]
    gpus = [g.get("name", "") for g in info.get("gpus") or [] if isinstance(g, dict)]
    hdr_ok = hdr.get("supported")
    if hdr_ok is None and screen:
        hdr_ok = bool(screen[2])  # preview: the screen showing the dashboard
    hdr_na = "" if hdr_ok or hdr_ok is None else "Needs an HDR display on HDMI 2.0 or DisplayPort 1.4"
    names = " ".join(info.get("audio") or []).lower()
    digital = bool(port and ("hdmi" in port.lower() or "displayport" in port.lower())) or any(k in names for k in ("hdmi", "display audio", "nvidia high definition", "amd high definition", "intel(r) display"))
    known = bool(port or names)
    fmt_na = {
        "atmos": "" if digital else "Needs HDMI (eARC) to a receiver or soundbar that decodes Dolby Atmos / DTS:X",
        "pcm71": "" if digital else "Needs HDMI or DisplayPort audio to a 7.1 system",
        "pcm51": "" if digital else "Needs HDMI or DisplayPort audio to a 5.1 system",
    }
    audio = [{"id": a["id"], "label": a["label"], "note": a["detail"], "na": fmt_na.get(a["id"], "") if known or guess else ""} for a in audio_list()]
    fmt = settings.get("av_audio") or ""
    video_items = [
        {"id": "video", "kind": "choice", "label": "Resolution and refresh rate", "value": settings.get("av_video") or "", "choices": res,
         "help": "Changes the Windows display mode. It switches back after 15 seconds unless you keep it."},
        {"id": "hdr", "kind": "toggle", "label": "HDR", "value": bool(hdr.get("on")), "na": hdr_na,
         "help": "High dynamic range for HDR movies and shows (Windows HDR)."},
        {"id": "quality", "kind": "choice", "label": "Streaming quality limit", "value": o["quality"], "choices": quality,
         "help": "The highest quality VLC picks for adaptive streams."},
        {"id": "hwdec", "kind": "toggle", "label": "Hardware video decoding", "value": bool(o["hwdec"]),
         "na": "No graphics card was found" if info.get("scanned") and not gpus else "", "help": "Lets the graphics card decode video (smoother 4K, cooler PC)."},
        {"id": "deint", "kind": "toggle", "label": "Smooth motion for live TV", "value": bool(o["deint"]),
         "na": "" if _strong_cpu() else "Needs a faster processor (4 cores or more)", "help": "Deinterlaces broadcast TV at full frame rate (yadif 2x)."},
    ]
    audio_items = [
        {"id": "audio", "kind": "choice", "label": "Sound output", "value": fmt, "choices": [{"id": "", "label": "Automatic", "note": "Whatever Windows uses"}] + audio},
        {"id": "level", "kind": "toggle", "label": "Volume leveling", "value": bool(o["level"]), "help": "Evens out loud ads and quiet scenes."},
        {"id": "night", "kind": "toggle", "label": "Night mode", "value": bool(o["night"]), "help": "Compresses loud effects so dialogue stays clear at low volume."},
        {"id": "headphones", "kind": "toggle", "label": "Virtual surround for headphones", "value": bool(o["headphones"]),
         "na": "" if fmt in ("", "stereo") else "Only with Stereo sound output", "help": "Turns surround sound into a 3D mix for headphones."},
        {"id": "delay", "kind": "step", "label": "Audio sync", "value": int(o["delay"] or 0), "unit": "ms", "step": 50, "min": -500, "max": 500,
         "help": "Moves the sound earlier or later to match the picture."},
    ]
    hw = {"gpu": ", ".join(gpus), "port": port, "display": f"{mx['w']}x{mx['h']} @ {mx['hz']} Hz" if mx else "", "guess": guess}
    return {"video": video_items, "audio": audio_items, "hw": hw}


def _strong_cpu():
    import os
    return (os.cpu_count() or 0) >= 4

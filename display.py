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

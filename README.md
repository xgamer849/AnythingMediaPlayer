# Anything Media Player

A lightweight, web-based media player dashboard for a Windows 10/11 media PC hooked up to a TV.
The media PC also acts as a LAN server, so phones and PCs can configure it and use it as a remote.

Python standard library only (no installs). Visual design borrowed from the Tigua "fluid" Home Assistant dashboard.

## Three dashboards, one server

| Address | Dashboard | Runs on |
|---|---|---|
| `/` | Welcome screen: pick Remote or Configuration | any browser |
| `/media` | **Media Dashboard** (10-foot TV UI) | the media PC, full screen |
| `/config` | **Configuration Dashboard** (PIN protected, default `0000`) | any PC or phone on the LAN |
| `/remote` | **Remote Dashboard** (installable as a phone app) | any PC or phone on the LAN |

## Run it

```powershell
python server.py                 # reachable on the LAN at http://<media-pc-ip>:8484/
python server.py --host 127.0.0.1  # this PC only
```

Windows may ask to allow Python through the firewall the first time; allow it on private networks so phones can connect.
`tools\kiosk-autostart.ps1` makes the media PC open `/media` full screen at sign-in.

## What's in it

**Media Dashboard (TV)**
- Pill rail with a sliding glowing indicator, glass cards, staggered entrance, dark/light and 4 accent colors.
- Full arrow-key / remote navigation with a focus ring. **Select + hold** (hold OK, Enter, or press-and-hold) on any app tile or card: Move (arrows, then OK) or Hide. Hidden items come back from the tune button (Dashboard settings) or the Apps page.
- Built-in apps: Netflix, Prime Video, Plex, Disney+, Paramount+, Tubi, Apple TV, HBO Max, a Browser (Brave/Chromium kiosk) and Google Play.
- Pages: Home, Apps, Weather, News, and with Home Assistant: Cameras (+ Protect detections), Lights, Climate, Music.
- Weather (Open-Meteo) and news (Google News) work **without Home Assistant**. News opens in a reader; the dashboard never leaves itself.

**Configuration Dashboard**
- Overview with weather and news cards, status and connected devices.
- Apps: reorder, show/hide, edit, add any web app, test-launch on the TV.
- **App Wrapper**: upload an .exe / .msi / .zip / .msix from the PC or phone you're on. Portable apps are extracted; installers run silently. The wrapped window is made borderless full screen on the TV, kept on top, and its dialog boxes are closed automatically. Remote keys and text go to the app; Back/Home closes it.
- Google Play: catalog of apps with web versions, plus "add from a Play link".
- Remote Shortcuts: up to 16 programmable buttons (open app, go to page, or remote key), with phone widget setup.
- Home Assistant: URL + long-lived token (kept on the media PC), test connection, demo data, and per-feature toggles: greeting stats, Protect detections, cameras, lights, thermostats, Music Assistant, with entity pickers.
- Weather & News: location search, units, where each card shows. Media Dashboard layout and look. System: Preview/Live launch mode, kiosk browser, PIN.

**Remote Dashboard**
- D-pad with swipe, OK (hold = select+hold), Back, Home, Menu, volume, mute, play/pause, keyboard, shortcut buttons, live "now playing" status.
- Installable to the home screen (manifest + service worker); the first four shortcuts become long-press app shortcuts. `?widget=1` is a compact layout; `?do=launch:netflix` runs a shortcut.
- `web/widgets/AnythingRemoteWidget.js` is an iOS home-screen widget for the Scriptable app.

### Added in round 2
- **Remote highlight**: the TV keeps its own selection ring, so the Remote's arrows move it even when the TV browser window isn't focused. Cards no longer grow when selected.
- **Cameras without Home Assistant** (Configuration > Cameras): ONVIF (the camera is asked for its RTSP and snapshot addresses, with WS-Discovery to find cameras), a plain RTSP address, or a snapshot URL. RTSP is turned into a live MJPEG picture by VLC on the media PC. They show on the Cameras card and page next to HA cameras. Detections stay a UniFi Protect (HA) feature.
- **Files page** on the TV: SMB network folders (scan of port 445 on this subnet plus extra subnets, shares via `net view`, optional per-host sign-in with `net use`) and DLNA servers (SSDP, unicast to other subnets and specific IPs, ContentDirectory browsing). Built-in player (direct play with seeking, or live VLC transcode to WebM for MKV/AVI/HEVC…, "Open in VLC" full screen in Live mode) and an image viewer. Remote: OK pause, left/right seek 10 s, up/down volume, Back closes or goes up a folder.
- **Network settings** (Configuration > Network & Files): extra subnets, specific IPs (SMB, DLNA or both, with optional SMB credentials), Scan now.
- **Weather and News pages ported from the Tigua dashboard**: animated condition hero, next hours, 7-day cards with a per-day Temperature / Precipitation / Wind / Humidity detail (US: rain chance raised with the National Weather Service); News with a rotating Breaking hero and ticker, Video reports (All/Local/National/Global), category tabs with counts, Saved, Recent/Today/This week/Pick a date, a Sources filter, a Local column and the in-dashboard reader (`reader.py`). VLC is needed on the media PC for RTSP cameras and transcoding.

### Android apps (.apk) in the App Wrapper
Upload an .apk on the App Wrapper page and it becomes a tile on the TV. Windows has no built-in Android runtime any more (Microsoft retired the Windows Subsystem for Android in March 2025), so the media PC needs an emulator: Android Studio's emulator (an Android TV virtual device fits a remote best), BlueStacks 5, LDPlayer 9 or MEmu. `android.py` finds it, starts it if needed, installs the .apk with `adb install`, opens the app, makes the emulator window borderless and full screen, and sends the remote's arrows, OK, Back and text to Android with `adb shell input`. Home returns to the dashboard and leaves the emulator running (minimized) so the next Android app opens fast. Installing and launching happen in Live mode only.
Limits: apps that need Google Play services or Widevine DRM (Netflix, Disney+, Prime Video…) usually won't play in an emulator; ARM-only apps need ARM translation (BlueStacks, LDPlayer, or an Android 11+ SDK image).

## Profiles and customizing

- **Profiles.** Each person gets a profile with an animated profile picture, an optional 4-digit PIN, and their own colors, color animation, clock and temperature units, card order, app order, hidden items and navbar pages. Apps, Home Assistant, cameras and network settings are shared. Manage profiles on Configuration > Profiles; the profile picker at the top of the Configuration Dashboard chooses which profile your edits apply to.
- **Switching.** Select the profile bubble at the top right of the Media Dashboard, or use the profile button on the Remote's navbar. Profiles with a PIN ask for it (on-screen keypad on the TV, keypad on the Remote).
- **Customize menu** (the color wheel near the bottom of the TV's navbar): a color wheel, presets with randomize, shades, a color animation bar (hold OK on a color to add it, up to 5, with play, random and cycle length), recents, base theme and dark mode; a profile picture picker; and Layout, where pages other than Home can be removed from the navbar and every hidden card, app, page section and page can be restored.
- **Select + hold** works on apps, Home cards (select a card's title, like Apps or Top stories) and sections of other pages. Home cards can be moved anywhere, including above the greeting.
- **Remote.** The remote sits in a card with a floating bubble navbar: Remote, Tap-to-select preview (a live, non-launching view of the TV: tap something to move the TV's selection there, tap it again or press OK to open it), Shortcuts, Keyboard and Profiles.

## Watching, casting and output

- **Discover** (Home card below Apps): Home (Top 10 carousels per service, trending, in theaters), New (recent arrivals per day, tagged with the app) and Popular (grid). The Source button and bubbles switch between JustWatch, Rotten Tomatoes, Metacritic, IMDb and All Sources; type, genre, service and sort filters work the same for every source. A title opens as a pop-up card over the dashboard with artwork, synopsis, every rating, trailers and opens the title in the app that carries it. Data comes from JustWatch's catalog; Metacritic needs a free OMDb key (Configuration > Weather & News). Lists are cached and the TV re-renders only when they change.
- **Casting.** The Remote's cast button sends a YouTube link, a media link, or a photo, song or video; on Android you can also share to Anything Remote from other apps. The TV asks first; an accepted cast takes over the screen until it ends, Back is pressed, or a Remote's Stop. The Remote shows a banner while casting.
- **Default YouTube app.** Hold OK (or press Menu) on a YouTube client (SmartTube, NewPipe, ReVanced and so on) and pick Make default YouTube app: casts and trailers then open in it (Live mode). Phones can cast from the YouTube app itself only to SmartTube, through its Link with TV code setting.
- **YouTube apps** (Apps page): SmartTube, ReVanced Manager, NewPipe, Tubular and LibreTube, each from its official GitHub releases, installed on the Android emulator.
- **Home Assistant apps.** Music Assistant, UniFi Protect, Climate and Lights are hidden until added from the Home Assistant card on the Apps page, which needs a linked server.
- **Video & Audio** (Configuration): output profiles from 8K 240 Hz HDR down to 720p and from Atmos passthrough down to stereo, each tagged with the oldest HDMI and DisplayPort version that carries it. A scanner reads the GPU, displays, ports and sound devices and recommends a profile. In Live mode a video profile switches the display and switches back after 15 seconds unless kept.
- **Ad blocking** (Customize menu on the TV, Configuration > System): AdGuard Home by default, Blocky or the StevenBlack hosts list as alternatives, each fetched from its official GitHub release and checked against the published checksum. The DNS engines run on 127.0.0.1:53 and this PC's adapters point at them (needs the server to run as an administrator). DNS blocking can't remove YouTube's own ads; the YouTube apps above do.
- **In-app menu.** Press Menu on the remote while an app is open: the navbar slides in from the left with Video, Audio and PIP, and the app steps aside to the right of it. Menu or Back closes it.
- **Picture-in-picture.** PIP shrinks the app into a floating card over the Media Dashboard, which you can then use as normal. Press Menu again for Move PIP (the arrows move the card, OK finishes) and Exit PIP (full screen again). Home closes the app. In Live mode the app's real window is moved; in Preview the launch screen stands in for it.
- **Video & audio settings** (the gear at the bottom of the TV's navbar, and the in-app menu): resolution and refresh rate, HDR (Windows HDR), a streaming quality limit, hardware decoding and smooth motion for live TV; sound output format, volume leveling, night mode, virtual surround for headphones and audio sync. Settings the media PC can't do are grayed out with what they need (for example the HDMI version, an HDR display or an eARC receiver). Without a hardware scan (Preview off Windows) the screen showing the dashboard stands in for the display. The quality limit, decoding and sound options are passed to VLC.
- **Resizing cards.** Hold OK on a Home card's title and pick Resize: the side handles (or arrows) stretch or shrink it by a column, up to full width, or by a row.

## What's stubbed or limited (first version)

- **Preview vs Live.** The default is Preview: launching shows a splash on the TV instead of starting anything. Turn on Live (System page) on the real media PC to start apps, run installers, and send keys/volume to Windows.
- **Streaming apps** (Netflix, Prime Video and the rest, even when their Store app is installed) open their websites in a hidden, always-ready app window (Edge when installed, for DRM video up to 4K) of a Chromium-family browser (no tabs or address bar), which appears full screen at once and hides again when the app closes, keeping sign-ins. No browser binary is bundled; `tools\install-browser.ps1` installs Brave via winget.
- **Google Play.** Windows can't run the Play Store (Microsoft retired its Android subsystem), so catalog apps open their web versions. Android-only apps are marked; their .apk can be installed through the App Wrapper (needs an Android emulator on the media PC, see below).
- **Native widgets.** No native Android/iOS app yet. Widgets are the installable web remote, home-screen shortcuts, the Scriptable widget, and HTTP calls for Apple Shortcuts / HTTP Shortcuts.
- **App Wrapper** window handling is best-effort Win32 (borderless + topmost + closing `#32770` dialogs and owned windows). Apps with their own launchers or UAC prompts may need the "window title contains" option or manual steps.
- **Detections** use each camera's current snapshot, not the Protect event thumbnail.
- **HTTP on the LAN.** Phones get the full installable-app behavior only over HTTPS or localhost; over plain LAN HTTP, "Add to Home Screen" still works as a shortcut.

## API (for widgets and automations)

`POST /api/command` with `{"action": "up|down|left|right|ok|ok_hold|back|home|menu|vol_up|vol_down|mute|playpause|text|page|launch", "value": "..."}`.
`GET /api/state`, `GET /api/events` (Server-Sent Events). Config endpoints need the `X-AMP-Token` from `POST /api/login`.

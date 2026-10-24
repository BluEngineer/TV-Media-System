# TV OS for Windows

A TV front end for the OptiPlex + Samsung PH55. It has an Electron launcher, a phone remote (PWA), a Quick panel shared by the TV and the phone, and Samsung MDC panel control. It also covers Spotify Now Playing with a music-video background, Decor (ambient) mode with Wallpaper Engine import, and Advanced Settings. The brief is `HANDOFF.md` (owner's copy).

## Start and stop

Double-click **Start TV** or **Stop TV**: the shortcuts on the desktop, or `Start TV.cmd` / `Stop TV.cmd` in this folder. `scripts\make-shortcuts.ps1` (re)creates the shortcuts; the media-PC setup script runs it too.

- **On the media PC** (autostart installed), Start runs the autostart task. Stop shuts everything down, and the watchdog leaves it off until the next Start or sign-in.
- **On a development PC** they run the dev setup below hidden in the background (log: `.data\logs\dev-console.log`), with the same data, so paired phones keep working.

## Run (development, no panel needed)

```bash
npm install
npm run dev
```

Or double-click `dev.cmd` (or run `.\dev.cmd`). It does the same in a visible window. It also works in a terminal opened before Node was installed and where PowerShell blocks `npm.ps1`. Closing that window stops everything.

`npm run dev` builds and watches the web apps, then starts the agent with a built-in **mock panel** and sample data (Spotify, Stremio, Twitch, NAS photos). It then opens the Electron shell in a window. `npm run dev:web` skips Electron.

- TV: the Electron window, or http://localhost:8420/tv/?as=shell in a browser (dev only)
- Phone: http://<PC-IP>:8420/ (pair with the code from TV → Settings → Pair a phone)
- Advanced Settings: http://localhost:8420/admin/, or on the TV under Quick panel → "Advanced" (small link at the bottom) and Settings

### Controls on the TV

| | Keyboard (also over TeamViewer) | Mouse | DualSense / DualShock 4 |
|---|---|---|---|
| Move | Arrow keys | Rest the pointer on an item | D-pad / left stick |
| Select | Enter / Space | Click | ✕ |
| Back | Esc / Backspace | Right-click, the mouse's back button, or the Back button top-left | ○ |
| Home | F1 (also in YouTube and browser windows) | — | PS button |
| Quick panel | F2 | The sliders button top-right; click outside to close | △ |
| Tile menu | F10 | Right-click a tile | Options |
| Full screen (windowed mode) | F11, remembered; YouTube and browser windows follow | — | — |
| Play/pause | Media key | — | □ |

### Phone

- **Pairing:** each phone pairs once (TV → Settings → Pair a phone) and stays paired. Pair as many phones as you like. The TV forgets a phone only through "Unpair this phone" on it, or Advanced Settings → Remote & guests. A phone is tied to the address it was paired on, so keep that address fixed (see below).
- **Full screen:** Chrome only installs web apps from an https address. Over the Tailscale address (`tailscale serve --bg 8420` on the media PC, Tailscale app on the phone) More → App → **Install as app** gives a home-screen app without browser bars. Over plain http on the Wi-Fi it can't be installed, so it goes full screen on the first tap instead (switch that off under More → App).
- **Fixed address:** give the media PC a DHCP reservation in the router (by its Wi-Fi MAC), so `http://<PC-IP>:8420` never changes. The Tailscale `https://<pc>.<tailnet>.ts.net` address never changes anyway, and the pairing QR uses it once Tailscale serves the app.

Checks: `npm run check` runs the TypeScript typecheck, svelte-check for all four web packages, and the unit tests. Each part also runs on its own: `npm run typecheck`, `npm run svelte-check`, `npm test`.

## What's in it

| Area | What it does |
|---|---|
| Launcher | Hero + app row + Continue watching, Media / Photos / Decor tabs. Menu on a tile gives Open, Close, Move, Hide and Change art. Controller hints, 4K-exact scaling. |
| Quick panel | Panel power and input, picture presets, backlight, blue-light filter, audio output + volume, sleep timer. The same component runs on the TV and the phone. |
| Panel (MDC) | Queue with coalescing, reconnect, mock server. Auto source switching is turned off on connect. |
| Spotify | Now Playing with art-colour blobs. Optional muted music video found with yt-dlp: never AV1, direct HTTPS stream only, since the TV can't play YouTube's HLS. Seek with left/right. "Play on this TV" (Connect transfer). Keeps the desktop app running minimised. |
| YouTube / Twitch / Stremio | YouTube TV window with now-playing + remote control (play/pause/seek) from the phone. Twitch embed, Stremio deep links. |
| Games | Moonlight host list, launch a game from the TV or the phone. |
| Decor (ambient) | Starts after N minutes idle or on request. Rules pick a scene by time, sun (day/golden/night), weekday, weather, season and holidays (built-in incl. Easter + custom). Each scene has a playlist or wallpaper, a picture preset (restored on exit), a clock and weather. Wallpapers come in several kinds: video, web (sandboxed iframe), image (Ken Burns), photo slideshow, built-ins, uploads, URLs, folders, and **Wallpaper Engine** imports. Video and web items are copied in. Scenes and presets (clocks, visualisers) stay in Wallpaper Engine, which draws them in its own window over the TV (`services/wallpaperengine.ts`). Application (.exe) wallpapers can't be shown. |
| Listen on phone | More tab, owners and guests: the PC's sound on the phone (earbuds) over `/ws/audio`, via Windows loopback in `tvos-helper loopback`. The room speakers mute meanwhile ("Room off/on"); loopback keeps recording a muted output. Expect roughly 0.25–0.5 s behind the picture with Bluetooth earbuds. |
| Phone (PWA) | **Tilt to move**: during a Wallpaper Engine scene the phone's tilt moves the cursor over the TV (parallax/mouse effects); on/off and Center on the Decor card; needs https. Remote, Touch (trackpad + keyboard), Quick, Apps (incl. Games) / Drop to TV, More. More has the player card with tap-to-seek, Decor card + settings, and a Wake button when the TV is unreachable (wake URL or MAC). Offline shell cache; Web Share Target. |
| Advanced Settings | Phone-friendly below 760px (opened from More → Advanced settings). 14 sections incl. Decor Studio (wallpapers, playlists, scenes, rules, holidays, Wallpaper Engine import), Health (logs, capture the TV screen), Integrations. |
| Watchdog | Supervisor + Windows service. Optional restart of hung apps (IsHungAppWindow). |

Data lives in `.data/` in dev, `%ProgramData%\TVOS` in production. That covers the JSON config, daily + on-save backups, logs, the art cache, wallpapers and DPAPI-encrypted secrets.

## Packages

| Package | What |
|---|---|
| `shared` | State model, WebSocket protocol, merge patches, decor types, accent colour maths, app/preset defaults |
| `mdc` | Samsung MDC client (queue, coalescing, reconnect, TLS+PIN option) + mock panel server |
| `agent` | Fastify + WebSocket API on :8420. Services: panel, audio, night, apps, controller, scheduler, decor, wallpapers, games, plus integrations. `helper/TvosHelper.cs` (audio endpoints, DualSense/DS4 HID, DPAPI) is built with Windows' own csc.exe. |
| `ui` | Design tokens, focus engine, agent client, Quick panel, sliders, accent picker, pairing |
| `shell` | Electron main (launcher, YouTube TV window, browser, screen capture) + TV renderer |
| `phone` | PWA (see above) |
| `admin` | Advanced Settings |
| `watchdog` | User-session supervisor + `TvosWatchdog` Windows service |

## Production on the OptiPlex (M10, not done yet)

From an elevated PowerShell in the project folder, signed in as the TV user:

```bash
powershell -ExecutionPolicy Bypass -File scripts\setup-media-pc.ps1 -MdcInterface Ethernet
```

The script does the following:
1. Installs the tools with winget: Node, Git, mpv, FFmpeg, yt-dlp, Tailscale.
2. Builds everything.
3. Turns off toasts and Game Bar, sets sleep to never, active hours to 07:00–01:00, and the taskbar to auto-hide.
4. Gives the wired NIC 10.0.0.1/24 for MDC.
5. Installs autostart + the watchdog service.
6. Runs `tailscale serve --bg 8420` for HTTPS (needed for PWA install and Share to TV).

`-ShellReplacement` replaces Explorer with the launcher (undo with `-RestoreShell`). `-SkipInstall`, `-NoTweaks`, `-KeepTaskbar` and `-Windowed` are for partial runs. It ends with the steps that stay manual: auto sign-in, BIOS (Fast Boot, AC Recovery) and the panel's network settings.

## Verified on the PH55 (2026-10-23)

PH55F-P, firmware T-HKMLAKUC-2140.1, plain MDC on TCP 1515 (no TLS/PIN), tested from the dev laptop over the direct cable.

- **Display ID is 17.** The panel ignores frames for any other ID, broadcast (0xFE) included.
- Works: status, power off/on (Network Standby, now on), backlight 0x58, volume, input 0x14, colour temperature 0x3F, screen off/on 0xF9, contrast/brightness/sharpness, RGB 0x06, model/serial/firmware.
- An input switch is acknowledged only after ~5.5 s. The agent waits up to 10 s and confirms by read-back.
- After power-on the panel drops the TCP connection and answers again after up to a minute.
- On the HDMI (PC) input it refuses VIDEO 0x04, colour tone 0x3E, colour 0x27 and tint 0x28. Read-back uses RGB 0x06. Colour then goes through colour temperature: the blue-light filter's warmth maps to 6500–2800 K, and the daytime value is read from the panel on first connect (`picture.dayColorTemp`).
- PiP: 0x3C gets no answer, 0x40/0x42/0x43 are refused. Not yet tried with a source on HDMI 2.
- Error status reports fan 3 and brightness sensor 2: no fan and no sensor fitted, not errors.

## Verify on the real hardware

- MDC on the PH55 (see above): picture modes, PiP with a source on HDMI 2, colour tone on HDMI 2, and whether a game/low-latency mode exists (optional "edit name = Game" trick).
- Media PC input: the DP→HDMI adapter makes it an HDMI input (default HDMI 1, configurable).
- Stremio `stremio:///detail/…` deep links in the current desktop app; Spotify redirect URI and app quotas; YouTube TV user agent; Twitch embed from `localhost`.
- YouTube now-playing on the phone (reads the YouTube window's media session).
- Spotify keeper (desktop app restarted minimised); Moonlight host + game list.
- Phone Wake button (wake URL or Wake-on-LAN MAC) and Share to TV over Tailscale HTTPS.
- Wallpaper Engine import with the real install. The Steam library is found through `libraryfolders.vdf`; the folder can be set in Decor Studio.
- Game audio route to the speakerset; Wake-on-WLAN timing if "PC when TV is off = Sleep".
- 4K60 performance on UHD 630, including video wallpapers and the 4K music-video background.

## Not built yet

- NAS direct connection (Media tab uses local/mapped folders for now).
- Push alerts for the watchdog.
- Themes beyond the accent colour.

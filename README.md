# TV OS for Windows

A TV front end for the OptiPlex + Samsung PH55. It has an Electron launcher, a phone remote (PWA), a Quick panel shared by the TV and the phone, and Samsung MDC panel control. It also covers Spotify Now Playing with a music-video background, Decor (ambient) mode with Wallpaper Engine import, and Advanced Settings. The brief is `HANDOFF.md` (owner's copy).

## Start and stop

Double-click **Start TV** or **Stop TV**: the shortcuts on the desktop, or `Start TV.cmd` / `Stop TV.cmd` in this folder. `scripts\make-shortcuts.ps1` (re)creates the shortcuts; the media-PC setup script runs it too.

- **On an installed TV** (see "Install and updates"), Start runs the autostart task. Stop shuts everything down, and the watchdog leaves it off until the next Start or sign-in.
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
| Launcher | Hero + app row + Continue watching. Tabs: Home, Decor, Gaming, Media, Photos. Menu on a tile gives Open, Close, Move, Hide and Change art. Controller hints, 4K-exact scaling. |
| Media tab | A hero with the focused card's art, then rows: Continue watching, **Recommended on YouTube** (your home feed; OK plays it in the YouTube TV window), Live on Twitch, **your Stremio library** (posters; OK opens the title in Stremio), **Trending films** and **Trending series** (our own ranking from Wikipedia and Netflix, marked when already in your library), **New episodes** of series in your Stremio library (aired lately and not watched yet, or airing within two weeks), **Spotify** (recently played, your top tracks, your playlists, new releases; OK plays it here and opens Now Playing), Moonlight games, video folders. Every film and series card shows its IMDb rating. |
| Quick panel | Panel power and input, picture presets, backlight, blue-light filter, audio output + volume, sleep timer. The same component runs on the TV and the phone. |
| Panel (MDC) | Queue with coalescing, reconnect, mock server. Auto source switching is turned off on connect. |
| Spotify | Now Playing with art-colour blobs. Optional muted music video found with yt-dlp: never AV1, direct HTTPS stream only, since the TV can't play YouTube's HLS. Seek with left/right. "Play on this TV" (Connect transfer). Keeps the desktop app running minimised. |
| YouTube / Twitch / Stremio | YouTube TV window with now-playing + remote control (play/pause/seek) from the phone. Twitch embed, Stremio deep links. |
| Gaming | The gaming PC on HDMI 2 (see "Gaming PC" below). A companion on that PC lists its Steam, GOG, Epic and Battle.net games, and games added by hand. Play wakes the PC if needed (Wake-on-LAN), starts the game's own exe (not its launcher), and switches the panel to HDMI 2. TV: Gaming tab with hero art, box-art covers and the PC's status. Phone: Apps tab. Art comes from SteamGridDB, and "Change box art" on the TV or phone picks another one. |
| Games (Moonlight) | Moonlight host list (Media tab), stream a game from the TV or the phone. Separate from Gaming and still there. |
| Decor (ambient) | Starts after N minutes idle (only on the Home tab: not on other tabs, Now Playing or in apps; TV Settings → "Decor when idle", Off/5–60 min) or on request. Rules pick a scene by time, sun (day/golden/night), weekday, weather, season and holidays (built-in incl. Easter + custom). Each scene has a playlist or wallpaper, a picture preset (restored on exit), a clock and weather. Wallpapers come in several kinds: video, web (sandboxed iframe), image (Ken Burns), photo slideshow, built-ins, uploads, URLs, folders, and **Wallpaper Engine** imports. Video and web items are copied in. Scenes and presets (clocks, visualisers) stay in Wallpaper Engine, which draws them in its own window over the TV (`services/wallpaperengine.ts`). **Mute decor** (phone) silences their sound with Wallpaper Engine's `-control mute`, kept in `decor.json` and applied again to every scene it opens. Application (.exe) wallpapers can't be shown. |
| Phone mirror | Home's **Mirror** tile: an Android phone full screen on the TV over Wi-Fi, sound included (scrcpy, Android 11+ Wireless debugging; see "Phone mirror" below). |
| Listen on phone | More tab, owners and guests: the PC's sound on the phone (earbuds) over `/ws/audio`, via Windows loopback in `tvos-helper loopback`. The room speakers mute meanwhile ("Room off/on"); loopback keeps recording a muted output. Expect roughly 0.25–0.5 s behind the picture with Bluetooth earbuds. |
| Phone (PWA) | Remote, Touch (trackpad + keyboard), Quick, Apps (incl. Games) / Drop to TV, More. More has the player card with tap-to-seek, a Decor card (start, stop, next wallpaper and **Mute decor**; scenes are picked on the TV's Decor tab), and a Wake button when the TV is unreachable (wake URL or MAC). Offline shell cache; Web Share Target. |
| Advanced Settings | Phone-friendly below 760px (opened from More → Advanced settings). 14 sections incl. Decor Studio (wallpapers, playlists, scenes, rules, holidays, Wallpaper Engine import), Health (logs, capture the TV screen), Integrations. |
| Watchdog | Supervisor + Windows service. Optional restart of hung apps (IsHungAppWindow). |

Data lives in `.data/` in dev, `%ProgramData%\TVOS` in production. That covers the JSON config, daily + on-save backups, logs, the art cache, wallpapers and DPAPI-encrypted secrets.

## Packages

| Package | What |
|---|---|
| `shared` | State model, WebSocket protocol, merge patches, decor types, accent colour maths, app/preset defaults |
| `mdc` | Samsung MDC client (queue, coalescing, reconnect, TLS+PIN option) + mock panel server |
| `agent` | Fastify + WebSocket API on :8420. Services: panel, audio, night, apps, controller, scheduler, decor, wallpapers, games (Moonlight), gaming (the gaming PC), plus integrations. `helper/TvosHelper.cs` (audio endpoints, DualSense/DS4 HID, DPAPI) is built with Windows' own csc.exe. |
| `companion` | Runs on the gaming PC: scans its games, starts them, reports what runs. One dependency-free file (`dist/tvos-companion.mjs`) plus its installer, served by the agent at `/companion/`. |
| `ui` | Design tokens, focus engine, agent client, Quick panel, sliders, accent picker, pairing |
| `shell` | Electron main (launcher, YouTube TV window, browser, screen capture) + TV renderer |
| `phone` | PWA (see above) |
| `admin` | Advanced Settings |
| `watchdog` | User-session supervisor + `TvosWatchdog` Windows service |

## Gaming PC

The gaming laptop's HDMI goes into the panel's second input. A small **companion** program on the laptop tells the TV which games are installed and starts them; the TV agent keeps the library with art and switches the panel over.

**How Play works:** the TV (or phone) sends `gaming.play`. If the laptop is offline, the agent sends Wake-on-LAN and waits up to 90 s for the companion to connect. The companion then starts the game's own exe, in its own folder, and brings its window to the front. The agent switches the panel to HDMI 2; the Game picture preset follows, as it always does on HDMI 2. When the game closes, the panel goes back to the media PC (Advanced Settings → Gaming → "When it closes").

**Which exe:**
- **GOG:** the "game" task in `goggame-<id>.info`. For Cyberpunk 2077 that is `bin\x64\Cyberpunk2077.exe`, so REDprelauncher, REDlauncher and Galaxy are all skipped.
- **Epic:** the manifest's `LaunchExecutable`.
- **Launchers in general:** where the store points at a launcher, the companion takes the biggest real exe in the game folder instead.
- **Steam:** games start through Steam by default (`steam://rungameid/<id>`), since most need it running for DRM, cloud saves and launch options. The exe that Steam would run is known too (from `appcache\appinfo.vdf`), so "A program" in Advanced Settings starts it directly.
- **Battle.net:** games are found through their uninstall entries (`--uid=…`) and Battle.net's `product.db`. They start the way its Play button does, `Battle.net.exe --exec="launch <code>"`, because nearly all of them refuse to start any other way. The game's own exe (for WoW: per flavour folder, via `.flavor.info`) is what "running" and the window raiser look for.
- Per game you can override the exe, its arguments, the start folder, or a store link.

**One PC for both (the dev setup now):** when the companion runs on the TV PC itself, Play doesn't switch inputs. It raises the game over the TV window instead, and brings the TV back when the game closes. Games open on Windows' main display, so with more than one screen the TV is made the main display while the game runs (like Settings → Display → "Make this my main display"); the previous one comes back when it closes. Advanced Settings → Gaming → "Several screens" turns this off. With only the TV attached, nothing changes.

### Media tab sources

- **YouTube recommendations:** YouTube has no API for someone's home feed, so yt-dlp reads it (`:ytrec`) with the YouTube sign-in of a browser chosen in Advanced Settings → Integrations → YouTube → Recommendations. It's off by default; nothing is read until a browser is chosen. Firefox works best, because Chrome and Edge lock their sign-in away from other programs (app-bound encryption). It refreshes every 30 minutes.
- **Spotify:** Spotify closed its recommendations API to new apps (Nov 2024). So the rows show what's still allowed: recently played, your top tracks (last weeks), your playlists and new releases. That's four requests per 30 minutes, through the same rate-limit gate as the rest. Accounts linked before these read permissions were added get "Sign in again" in Integrations; playback keeps working meanwhile.
- **Stremio library:** the same `datastoreGet` as Continue watching. It lists saved films and series, newest first; posters are cached locally, and the first 24 get a Cinemeta backdrop for the hero.
- **New episodes:** for each series in the library, Cinemeta's episode list (refreshed every 6 hours) gives the first episode after the one you last watched that aired in the last 30 days, or else the next one airing within two weeks. A long-finished show you haven't started never counts. OK on an aired episode opens its streams in Stremio; on one still to come, the series page.
- **Trending films and series** (`services/trending.ts`): our own ranking. Cinemeta's `top` catalogue is padded with old catalogue titles, so it is only the fallback. Two sources, merged by reciprocal rank:
  - Wikipedia: the most-read English articles of the last 7 days (Wikimedia pageviews). An article counts when Wikidata says it is a film released in the last two years, or a series (or a season of one) that is running or ended within a year. Wikidata also gives the IMDb id.
  - Netflix's weekly global Top 10 (films and TV, English and non-English), matched to Cinemeta by exact title, newest first; old catalogue films are skipped.
  - Each title then comes from Cinemeta, Stremio's own database, for the poster and details: 20 per type. The hero says why it is there ("Wikipedia #12 · Netflix #1").
  - Recomputed every 12 hours and cached in `.data/trending.json`. When both sources fail, the rows show Cinemeta's `top` and say "Stremio".
- **IMDb ratings** (`services/imdbratings.ts`): every film and series card (Continue watching on Home and Media, library, new episodes, trending) shows "★ 8.4", and the hero "IMDb 8.4".
  - They come from IMDb's own daily dataset (`title.ratings.tsv.gz`, about 9 MB, free for personal use), downloaded once a day to `.data/imdb-ratings.tsv.gz` and searched for the ids on screen.
  - Titles with fewer than 100 votes show none. Until the file is in (or when it can't be had), cards keep Cinemeta's rating, which most new releases lack.
- **Resume (Continue watching):** a `stremio://` link can only open an episode's stream list. So TV OS asks Stremio's own page (over the debugging port it starts Stremio with) for its Continue watching player link. That link holds the stream you used last and where you stopped, so playback starts straight away. Without that port (Stremio started outside TV OS), it falls back to the stream list.

### Install the companion on the gaming PC

1. On the TV: Advanced Settings → **Gaming** → **Pair the gaming PC**. It shows a 6-digit code (valid 10 minutes) and the command for step 2.
2. On the gaming PC, open PowerShell and run (with the TV PC's address):
   ```bash
   irm http://192.168.2.72:8420/companion/install.ps1 | iex
   ```
3. Type the code, and a name for the PC.

The installer:
- needs no admin rights;
- installs Node.js LTS with winget if it's missing (Node 22+ is needed);
- copies the companion to `%LOCALAPPDATA%\TVOS Companion` and pairs it;
- registers a logon task, "TVOS Companion", that starts it hidden at every sign-in, in the user's session, so games open on the desktop. If Windows refuses the task, it uses a Startup-folder shortcut instead;
- starts the companion right away.

The companion only connects out to the TV (WebSocket `/ws/companion`), so the gaming PC needs no firewall rule. Its log is `%LOCALAPPDATA%\TVOS Companion\companion.log`.

- **No internet on that PC:** copy `packages\companion\dist` over and run `Install TV OS companion.cmd`.
- **Remove it:** on the gaming PC run `& ([scriptblock]::Create((irm http://192.168.2.72:8420/companion/install.ps1))) -Uninstall` (or `install.ps1 -Uninstall` from the copied folder), then Advanced Settings → Gaming → Unpair.
- **Try it without installing:** `node packages\companion\dist\tvos-companion.mjs --scan` prints what it finds.

### Gaming PC settings worth making

- **Sign-in after sleep:** Settings → Accounts → Sign-in options → "If you've been away…" → Never. Also auto sign-in after a restart. Otherwise a woken PC sits at the lock screen and the game can't show.
- **Wake-on-LAN:** turn it on in the BIOS and in the network adapter's properties (Power Management: "Allow this device to wake the computer", "Only allow a magic packet"). A wired connection wakes far more reliably than Wi-Fi. The MAC the companion reports for the adapter that reaches the TV PC is used, or the one set in Advanced Settings.
- **Laptop lid:** "When I close the lid: Do nothing" when plugged in, or set Gaming → "Gaming PC's screens" to "TV only" so games land on the TV.
- **Art:** add a SteamGridDB API key (Integrations). Then every game gets a hero, a box-art cover (portrait, 600×900) and a logo by itself.
  - To choose another: on the TV, **Change box art** in the Gaming hero, or Options/Menu on a cover. On the phone: tap a game → **Change box art**. In Advanced Settings: Gaming → a game → Art.
  - The chooser lists SteamGridDB's still images for that game, box art first, plus Backdrop and Logo. "Wrong game?" switches to another SteamGridDB match, and the match you pick from is remembered for that game.
- **Descriptions:** each game gets a sentence or two under the PC's status: Steam's store text (exact for Steam games, by name for the rest), else the start of its English Wikipedia article. No key is needed. Advanced Settings → Gaming → a game → Description overrides it. Under it, the hero says how the game starts ("Starts through Battle.net", "Starts Cyberpunk2077.exe directly").
- Games that need admin rights make Windows show a UAC prompt on the gaming PC's screen.

## Phone mirror

The Mirror tile on Home shows an Android phone on the TV with [scrcpy](https://github.com/Genymobile/scrcpy), over Wi-Fi: no cable, no app on the phone. It uses Android 11+ **Wireless debugging**.

- **Install:** `winget install Genymobile.scrcpy` (it brings its own adb). The agent finds it in winget's package folder.
- **Pair once:** press Mirror (or Mirror → Pair a phone). The TV shows a QR code. On the phone: Developer options → Wireless debugging → on → **Pair device with QR code**, and scan it. The agent sees the phone announce itself on the network (mDNS), runs `adb pair` with the QR's password, and starts the mirror.
  - No Developer options? Settings → About phone → tap Build number seven times.
- **After that:** turn Wireless debugging on (add its tile to quick settings: Developer options → Quick settings developer tiles) and press Mirror. adb finds the paired phone by itself.
  - On some networks the phone is only seen when it announces itself, which is when Wireless debugging is switched on. If the TV can't find it within 10 s it says so and keeps looking for 3 minutes: switch Wireless debugging off and on, and the mirror starts by itself.
  - The agent also asks the network itself (`services/mdns.ts`, on every adapter) and tries the phone's last address (`.data/phone-mirror.json`).
- **On the TV:** borderless and full screen on the TV display (also after rotating the phone: scrcpy resizes its window then, and the agent puts it back over the whole TV), the phone's sound through the TV, the phone kept awake. Home or closing the window ends it. scrcpy's output goes to `.data/logs/scrcpy.log`; paired phones are listed in `.data/phone-mirror.json`.
- Code: `services/phonemirror.ts` (agent), `overlays/MirrorOverlay.svelte` (TV).

## Install and updates

Every TV PC (Bas's Dell and his friends') installs from one release zip and then updates itself from GitHub. Step by step for Bas: **[docs/INSTALL.md](docs/INSTALL.md)**.

- **Install:** download `TVOS-<N>.zip` from the [Releases page](https://github.com/BluEngineer/TV-Media-System/releases/latest), unzip it, double-click **Install TV OS.cmd**. It installs TV OS in `C:TVOS` and every program it uses except Steam, sets Windows up for a TV, the panel port, the firewall, autostart and the watchdog. On a PC that already runs TV OS it upgrades in place: settings and sign-ins stay. Windows itself (edition, Windows Update, auto sign-in) is prepared by hand.
- **Publish:** every push to `main` is built, tested and published as release `v<N>` by `.github/workflows/release.yml`. Docs-only pushes don't make a release. The commit messages are the "what's new" on the TVs, so write them in plain language (see `CLAUDE.md`).
- **Update:** each TV checks every hour (and on **Check for updates** in TV Settings, the phone or Advanced Settings → Updates). It downloads and test-starts the new version next to the running one, then asks on the TV with what's new. After 3 days of "Later" it installs at night while the TV is off. A version that doesn't start is switched back automatically (`packages/watchdog/src/apply-update.ts`); the watchdog service rescues an update cut off by a power cut.
- **Package by hand:** `npm run build`, then `npm run package -- --version <N>` (output in `release/`).
- Design: `docs/superpowers/specs/2026-12-01-auto-updates-design.md`.

### Moving to a new media PC

Settings, sign-ins and the code move in one package, so the new PC starts where the old one stopped:

1. On the old PC: `powershell -ExecutionPolicy Bypass -File scripts\export-transport.ps1`.
   - It writes `transport\TVOS-transport-<date>\` and a zip of it (git ignores `transport\`).
   - Inside: the code as a git bundle; the settings, wallpapers and art; the API keys and sign-ins **decrypted** (Windows' encryption only works for that user on that PC); adb's key for Phone mirror; and the guide `START-HERE.md`.
2. Move it on your own USB stick or network.
3. On the new PC, follow `START-HERE.md` (also `docs/NEW-MEDIA-PC.md`). It runs `scripts\import-transport.ps1`, then the release package's **Install TV OS.cmd**, and lists what needs your sign-in.
4. Delete the package everywhere once the new PC runs. The agent encrypts the keys with the new PC's key on its first start.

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
- Gaming PC on HDMI 2: Wake-on-LAN from sleep and from off, the game window landing on the TV, "back to the media PC" when it closes.
- Phone Wake button (wake URL or Wake-on-LAN MAC) and Share to TV over Tailscale HTTPS.
- Wallpaper Engine import with the real install. The Steam library is found through `libraryfolders.vdf`; the folder can be set in Decor Studio.
- Game audio route to the speakerset; Wake-on-WLAN timing if "PC when TV is off = Sleep".
- 4K60 performance on UHD 630, including video wallpapers and the 4K music-video background.

## Not built yet

- NAS direct connection (Media tab uses local/mapped folders for now).
- Push alerts for the watchdog.
- Themes beyond the accent colour.

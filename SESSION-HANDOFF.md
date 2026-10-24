# Session handoff (2026-10-23)

For the next Claude session picking up this project. Read this first, then `README.md`.

The original brief is `C:\Users\Bas\Downloads\HANDOFF.md` (owner's copy, outside the repo). If you can't read it there, ask Bas to copy it into the project folder. It describes milestones M0–M10, and section numbers (§5.12 etc.) in code comments refer to it.

## The project in one paragraph

TV OS is a custom TV front end for a Windows media PC: a Dell OptiPlex 3060 with UHD 630 graphics, driving a Samsung PH55 signage panel over MDC (TCP 1515). It consists of:
- an **agent** (Node, Fastify + WebSocket on :8420) that owns all state and talks to Windows and the panel;
- an **Electron shell** (the TV UI);
- a **phone PWA** remote;
- **Advanced Settings** (a web admin);
- a **watchdog** (user-session supervisor + Windows service).

All of it lives in one npm-workspaces monorepo at `C:\Users\Bas\Documents\CODE\TV Media System`. Development happens on Bas's own PC (not the OptiPlex), against a built-in mock panel and sample data.

## Latest session (2026-10-23, afternoon): read this first

Everything below is committed on `main` (the clip-cache commit follows `297830e`). Bas tested the clip cache; still to test live are the YouTube hero and YouTube auto-pause.

### Where it stands

**Committed as `297830e`:**
- the real PH55 panel link (display ID 17, slow input ack, colour temperature instead of tone);
- instant TV on (screen off via MDC 0xF9 instead of power off);
- Spotify controls fixed, Spotify queue panel on the TV;
- music video synced to the Spotify clock, with intro offset auto-matched against the album audio (`services/audioalign.ts`), plus a manual − / + nudge;
- video dimming and cover-size settings; Home hero shows the playing cover and video;
- phone D-pad fix; 1920 px Stremio art; Health → "Reload TV screen".

**Committed after that (clip cache):**

| What | Files |
|---|---|
| Music videos downloaded to a clip cache, played by the TV from the agent | `services/videocache.ts` (new), `services/musicvideo.ts`, `server/http.ts` (`GET /musicvideo/:file`, public, Range, serves while downloading), `paths.ts` (`.data/music-videos`) |
| Pre-download of the next queued track | `spotify.ts` → `musicVideo.prefetch` |
| 1080p cap (Bas: "never higher than 1080"), saved 2160 configs migrated; `ytdlp.cacheGb` (default 6) | `schema.ts`, Admin → Integrations |
| Home hero video follows the song (seek if > 1 s off, pause with Spotify, hide where the clip has no frame) | `HeroBackdrop.svelte` |
| Video mode: cover 28rem, cover + text centred | `NowPlaying.svelte` |
| yt-dlp format exclusion fixed: `[format_id!=313]` is silently ignored, `[format_id!~='^313$']` works | `musicvideo.ts` |

Bas tested the clip cache during his limit break: works.

**Added after that (same commit):**
- **YouTube vs Spotify:**
  - `media.control` takes a `target`. The rule lives in `server/mediatarget.ts`, with unit tests: Spotify screens send `'spotify'`; otherwise the screen in front decides, then what's playing.
  - Spotify no longer steps aside for a paused YouTube window. That was the "Nothing playing" bug: `applyNowPlaying` only yields to mpv now.
  - `tv.pauseYouTube()` runs when Spotify starts on this TV, when Stremio or Twitch opens, and when mpv plays. Games don't trigger it.
- **Full video** (`ui.musicVideoFull`, `nowplaying.fullVideo`, a button on Now Playing): with the controls hidden only the video shows.
- **Home hero:** YouTube shows the current or paused video (maxres thumbnail, hqdefault fallback); Stremio shows the last-watched backdrop.
- **Phone:**
  - full-width D-pad;
  - the remote reloads itself when the PC has a newer build (`phone/src/main.ts`, on returning to the app). Bas's phone had kept an old open tab, so he never saw the fixed D-pad and volume row.
- **The panel is Full HD, not 4K:** PH55F-P native 1920×1080; its EDID tops out at 1920×1080@60. The brief's "4K60" was wrong.

`npm run check` passes (28/28 tests) and the web apps are built. Not verified live: the YouTube hero and the YouTube auto-pause; YouTube wasn't open during testing.
- **Verified:** downloads (Tonight 30 MB and Girl Like Me 24 MB in ~10 s each); `/musicvideo/qRAJowgHqxA.webm` answers 206 `video/webm` with working seeks.
- **Not verified:** the TV actually playing a cached clip, including the growing-file case while a clip still downloads.

### Later additions
- `2865b63`: the screens can turn off when idle (`system.screensIdle` pauses background videos); F11 full screen, which child windows follow.
- **Listen on this phone** (in `1d655fd`):
  - `services/mirror.ts`, `TvosHelper.cs` loopback mode, `phone/src/lib/listen.ts`, a button on the Remote tab.
  - Verified with a test client: the stream arrives, and the room mutes and unmutes.
  - Bas verified it on their phone ("works amazingly"); the button moved to the More tab. Not built: Bluetooth "Headphones" output in the Quick panel (offered as a follow-up).
- **Advanced Settings on the phone** (in `1d655fd`): below 760px the sidebar becomes a top bar with scrolling section chips; forms stack, tables scroll sideways. More → Advanced settings already links there. Not checked on a real phone yet.
- **Wallpaper Engine in Decor** (in `1d655fd`):
  - Scans workshop items, `myprojects` and the bundled `defaultprojects`. Video/web items are copied in as before. Scenes and presets become kind `engine`: `project` points at their project.json, and Wallpaper Engine draws them. Applications (.exe) are skipped.
  - On the TV, `Wallpaper.svelte` shows the preview image and sends `shell.engine {id}`. `services/wallpaperengine.ts` runs `wallpaper64.exe -control openWallpaper -file … -playInWindow "TVOS Decor"`, makes the window (class `WPEOverlappedWallpaper`) borderless and fits it to the TV's monitor. Then, every second, it raises it to the top of the normal windows and puts the TV window directly below it. The TV window keeps focus, so remote keys still end ambient mode.
  - Wallpaper Engine ignores topmost on its window (SetWindowPos reports success but WS_EX_TOPMOST never sticks), so the TV window loses topmost instead and gets it back on close. Switching reuses the same window, but Wallpaper Engine resizes it each time, which `pin()` corrects.
  - Bug fixed: the effect first tracked the whole wallpaper object, which is new on every state patch, so it sent show/close several times a second and the TV flickered. It now tracks only the wanted id, and the agent keeps just the latest request (no backlog).
  - **Verified:** open in ~45 ms; with nothing else open, the scene fills the TV and animates; the window stays put for 8 s; remote Back closes it in ~100 ms; the TV is topmost again afterwards.
  - **Not verified:** the HWND_TOP raise. In the last test, Stremio (paused behind the TV) covered the wallpaper. Test with an app open behind the TV, and never while Bas is watching something.
  - **Subscriptions sync by themselves** (`library.syncWallpaperEngine`). It runs at agent start, every 5 minutes, and whenever Decor Studio loads (`GET /api/decor`), one sync at a time.
    - Every workshop item and own project becomes an `engine` entry (video/web too; copying stays a manual choice in the import panel). Bundled defaults are opt-in.
    - Removing one adds its folder to `wallpapers/_we-hidden.json`; adding it again by hand clears that. Entries whose folder vanished (unsubscribed) are dropped.
    - Library cards have **New scene** (creates and saves a scene with that wallpaper).
  - Cleanup: the "Extra folder" pointed at `.data/test-fixtures/we` (an earlier test) and was cleared. The demo "Evening" playlist still names `we-111` (Slow Gradient, a fixture that had already gone from the library); resolve() skips it.
  - **Black bar at the top (fixed):** Wallpaper Engine draws into a child window (`WPEDesktopDX11Window`) that stayed at (8, 31), where its title bar used to end. `pin()` now also pins the first child window to the whole window; verified live on the TV.
- **Widget layer** (in `1d655fd`):
  - `components/Widgets.svelte` draws the clock, weather and hint from a plain `WidgetSpec`; future widgets go there too.
  - Ambient draws it inline, except over a Wallpaper Engine wallpaper. Then it sends the spec through `bridge.widgets()` to a transparent, click-through, unfocusable, always-on-top window (`setWidgets()` in `main.ts`, page `/tv/?widgets=1` → `WidgetsApp.svelte`). That window sits above Wallpaper Engine's window; `main`'s focus handler calls `moveTop()` on it.
  - An older TV app without `widgets` in its preload keeps drawing them inline.
  - Decor Studio: choosing a Wallpaper Engine wallpaper as a scene's content (or New scene) turns clock and weather off; they can be turned back on.
  - Verified on the TV after Bas restarted the TV app, with the Moon wallpaper: the widget window is up, topmost and click-through. `WindowFromPoint` at the TV centre is Wallpaper Engine's `WPEDesktopDX11Window`, so trackpad moves and clicks reach the wallpaper. It keeps animating (Wallpaper Engine's "pause when fullscreen" doesn't fire), and remote Back exits in ~100 ms.
  - The widget window keeps its title "TV widgets" (`page-title-updated` prevented); this takes effect at the next TV app restart.
- **"Zoomed in, blurry, frozen" wallpapers (fixed):**
  - Cause: `system.screensIdle` came on while Bas used only the phone remote. That input goes through the agent, and Windows doesn't count it. The TV then closed Wallpaper Engine and showed the 640×360 preview, cropped and stretched.
  - Now Wallpaper Engine items ignore `hold`; it doesn't keep screens awake anyway.
  - The fallback shows the whole preview on a blurred copy.
  - Phone, remote and controller input (`decor.activity()` → `system.activity()`) counts as use. It resets Windows' screen-off timer with `SetThreadExecutionState(ES_DISPLAY_REQUIRED)` at most every 10 s and keeps `screensIdle` off.
  - Not verified end to end: that needs waiting out the screen-off time.
- Everything above up to here was committed in `1d655fd`. After that (uncommitted):
- **Tilt to move:**
  - The phone sends `pointer.gyro {x, y}` (-1..1, smoothed, deadband, ~30 Hz) from `deviceorientation` (`phone/src/lib/gyro.ts`). It runs for the owner while ambient shows a scene with a Wallpaper Engine item, the app is visible and not on Touch.
  - The middle is how the phone was held at start or on **Center**. On/off is per phone (localStorage `tvos.gyro`).
  - The agent moves the cursor there over the TV with absolute `SendInput` (`moveMouseTo`), only while the Wallpaper Engine window exists. It doesn't count as activity.
  - Chrome gives the sensor only on https (`isSecureContext`), so it works from the Tailscale app, not on the http Wi-Fi address; the card says so.
  - Verified: cursor lands on the right TV pixels (centre, corners, clamped) and is untouched without a wallpaper; the card renders. Not verified with a real phone tilting.
  - On a plain-http page the API doesn't exist (`window.DeviceOrientationEvent` undefined). The first version threw there, so the switch "did nothing". Now the switch shows "unavailable" with the chrome://flags steps for that exact origin. While running, the card says whether sensor data arrives ("Waiting for the phone's tilt sensor…").
  - Bas's phone uses `http://192.168.2.72:8420`, and Tailscale isn't installed on this PC. So tilt needs the Chrome flag "Insecure origins treated as secure" (which also gives Listen its low-latency AudioWorklet), or Tailscale.
- **Real TV power state:** `PanelService.pollPower()` reads the power query (0x11, which normally answers in standby) plus the screen-off flag (0xF9) every 3 s.
  - Two unanswered reads, or the MDC link dropping, make power `unknown` instead of keeping the last value.
  - STATUS (volume/mute/input) is only polled while powered.
  - The phone's power button, the Quick panel and the phone header treat anything but `on` as off ("Turn on TV"; "TV not answering" for unknown).
  - Verified by blanking the screen with raw 0xF9 behind the agent's back: the state followed within the poll interval both ways.
  - **Not verified:** real standby from the TV's own remote (does the PH55 answer 0x11 in standby, or go unknown?). Either way the button offers Turn on.
- **Stremio on the TV:**
  - Cause 1: when the panel goes fully off, its HDMI screen (DISPLAY5, "SAM0D82 SyncMaster") disappears. Windows moved the TV window to the Verbatim MT14 (DISPLAY3) and nothing moved it back.
  - Now `followTvScreen()` in the shell's `main.ts` runs on display add/remove/change. It finds the TV's screen by the saved monitor name (`display` in `tv-window.json`, else the saved spot), doesn't save positions while displaced, and moves back (full screen again, children too).
  - Cause 2: Resume/Continue Watching opened `stremio://` links through Explorer, and nothing brought Stremio forward, so it stayed behind the always-on-top TV window. Now `openInApp()` runs the app's executable with the link (as the protocol handler does) and then `bringToTv()`.
  - `bringToTv()` drops the TV window's topmost, raises the app and focuses it. For `fullscreen` apps (Stremio) it also makes the app borderless over the TV's monitor, like Stremio's own full screen.
  - D-pad: Stremio 5 is WebView2 (`stremio-shell-ng`). It's started with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--autoplay-policy=no-user-gesture-required --enable-spatial-navigation` (its own autoplay flag kept), so the arrow keys move between links and buttons and OK clicks. This only applies when the TV starts Stremio fresh.
  - New `AppEntry.env` and `AppEntry.fullscreen` fields; `apps.entry()` fills these two from the built-in defaults for apps saved before they existed.
  - Verified after Bas restarted everything: the TV app is back on the Samsung; Stremio opens full screen in front (tile and Resume).
  - **Stremio D-pad (`services/stremionav.ts`):** Chromium's spatial navigation alone couldn't reach the sidebar (Stremio marks its tabs `tabindex=-1`), and "up" crept in small scroll steps (it ignores elements out of view).
    - Stremio now also gets `--remote-debugging-port=9224` (localhost only). `StremioNav` attaches over CDP (`Page.enable`, `addScriptToEvaluateOnNewDocument`, plus a re-apply every 5 s, which is a no-op for the same version) and injects a versioned script.
    - The script does nearest-in-direction focus over all links, buttons and `[tabindex]` elements (innermost only), including off-screen ones. It penalises much smaller/larger targets (posters over "See All" links and a card's small extra button) and keeps the focus centred with a white outline.
    - Enter clicks div buttons. Escape (the remote's Back) does `history.back()` unless a menu/dialog is open, a text field has focus, or it's already on the Board. In the player the arrows are left to Stremio.
    - Verified via CDP key events: first press lands on the first poster; left/right go card by card; up/down row by row; left from the first poster reaches the sidebar; OK opens; Back returns.
- **Trackpad on a multi-screen PC:** the phone's trackpad moved the real cursor wherever it was (Bas's was on the Verbatim), so it seemed broken and taps clicked on another screen.
  - `trackpadMove`/`trackpadClick`/`trackpadScroll` in `win/windows.ts`: the first move brings the cursor to the TV's centre, moves are pulled back inside the TV's edges, and taps/scrolls only act while it's on the TV.
  - Verified with a cursor trace: warp to (-960, 1046), a huge left move stops at x=-1920.
- **Pinning faster:** the window is pinned the moment it exists (not when the open command returns), then every 50 ms for 3 s and 4× a second after that, and every child window gets pinned.
  - Measured: on the TV within ~0.35 s of appearing (when its render child exists), steady for 12 s.
  - Bas saw the black bar once more before this change; it hasn't been reproduced since.
- **Your pick in Decor** (in `1d655fd`): `decor.chosenSceneId` overrides the rules until set back to Automatic (`decor.choose {sceneId|null}`). `pick()` returns `chosen`, and so does `state.decor.suggested`.
  - TV Decor tab: OK on a card chooses (it doesn't start); an "Automatic" card goes back to the rules; Start decor plays the pick. The phone's More card chips choose too, and Decor Studio's Scenes tab has Make my pick / Back to rules.
  - Verified on a browser copy of the TV page and through the agent.

### Why the clip cache

When the TV streamed straight from googlevideo, it failed often:
- "MEDIA_ELEMENT_ERROR: Format error" at readyState 0;
- "PIPELINE_ERROR_READ: data source error" mid-play.

Every format failed alike (VP9 and H.264, 720p and 1080p), and the same link often played later. The failures lined up with this PC's own yt-dlp downloads: the audio match, and once my browser-pane copy of the TV page playing the same stream. Retrying only asked YouTube for more. So the TV no longer talks to YouTube at all.

### Test plan (Girl Like Me is Bas's baseline track)

1. Make sure TV OS runs. Ideally Bas uses **Stop TV → Start TV**, which brings back the vite watchers and an Electron without a debug port. Otherwise run `npm.cmd run build:web` and `POST /api/tv/reload`.
2. Play Girl Like Me from the start, then a track never played before. The video should appear within a few seconds and play to the end. It should follow seeks in the Spotify app.
3. Check both screens: Now Playing (centred, 28rem cover) and the Home hero (Spotify tile focused).
4. Watch the log: `[clips]` downloads, `[tv-screen]` errors from the TV page, `[musicvideo]` matches and retries.
5. If the TV fails on a cached clip, check `VideoCache.serve` / `readGrowing` (Content-Length while the size is still the yt-dlp estimate, end of file).
6. Then commit. Git identity below.

### Other open points
- "Nothing playing" flashes and the video switching off came from **agent restarts during development** (tsx watch). The video on/off choice is now remembered (`ui.musicVideoDefault`).
- Not seen on the panel yet: the queue panel's slide animation; the fade to black when a clip ends before the song.
- Seen once: the album match ran twice for one track. `needsAlign` is now checked when the match runs.
- `.data/test-fixtures/cdp-net.mjs` watches the TV page's googlevideo/clip requests (needs the debug port). `mdc-probe.mts` is the read-only MDC probe.

## Earlier status (first session)

Commits so far, all on `main`:

| Commit | What |
|---|---|
| `223f37f` | First version: agent, MDC + mock panel, TV shell, phone PWA, Advanced Settings, watchdog (M0–M9 broad) |
| `f76b985` | Decor/ambient mode, Wallpaper Engine import, phone + Spotify additions, `setup-media-pc.ps1` |
| `24f4ccc` | `dev.cmd` launcher |
| `f4a21a9` | Mouse control on the TV, Start/Stop shortcuts, phone app mode, pairing fixes |
| `51cc6a0` | Session handoff |
| `297830e` | PH55 panel link, instant TV on, synced music videos, Spotify queue (second session) |

### Built (everything in the brief except the items under "Not built")

- **Launcher**: hero, app row and Continue watching, plus Media / Photos / Decor tabs.
  - Tile menu: Open, Close, Move, Hide, Change art.
  - Controller hints. Resolution-independent: rem = 16 × height/1080, verified ×2 at 4K.
- **Quick panel**, shared by TV and phone: panel power/input, presets, backlight, blue-light filter, audio, sleep timer.
- **MDC**: command queue with coalescing and reconnect, plus a mock panel server.
- **Spotify Now Playing**:
  - Art-colour blobs and seek.
  - Muted music-video background found with yt-dlp. Format: never AV1, and direct HTTPS only, because Electron can't play YouTube's HLS.
  - Connect transfer ("Play on this TV") and a desktop-app keeper.
- **YouTube TV window** with now-playing + remote control; Twitch embed; Stremio deep links; Moonlight games.
- **Decor (ambient) mode**:
  - Starts on idle or on request.
  - Rules on time, sun, weekday, weather, season and holidays; scenes and playlists; picture-preset swap.
  - Wallpapers: video, web (sandboxed iframe), image, photo slideshow, built-ins, uploads, URLs, folders, and Wallpaper Engine import (video + web only).
  - Decor Studio in Advanced Settings.
- **Phone PWA**:
  - Tabs: Remote, Touch (trackpad + keyboard), Quick, Apps/Drop, More.
  - More has a Wake button, an install prompt over HTTPS, and full screen on first tap over http.
  - Web Share Target.
- **Advanced Settings**, 14 sections: General, Apps & art, Picture presets, Display link, Audio, Blue light, Decor Studio, Schedules, Integrations, Media (NAS), Remote & guests, Health & alerts, Backups, Logs.
- **Mouse + keyboard on the TV** (for testing and TeamViewer):
  - Click selects; resting the pointer focuses; right-click = Back (tile menu on a tile); the mouse back button = Back.
  - An on-screen Back button appears while the mouse moves.
  - F1 = Home everywhere, F2 = Quick, F10 = tile menu.
- **Start TV / Stop TV** shortcuts (desktop + Start menu) → `scripts/tv.mjs`.
- **`scripts/setup-media-pc.ps1`**: one-shot OptiPlex setup. Parse-checked, never run.

### Not built (owner said later / skip)

- NAS direct connection. "Skip server for now"; Media uses local/mapped folders.
- Push alerts for the watchdog ("leave watchdog alerts for now").
- Themes beyond the accent colour.
- M10: the actual deployment on the OptiPlex.

### Not verified (needs the real setup)

- The PH55's MDC codes. Mock only so far; the list is in README "Verify on the real hardware".
- A real Wallpaper Engine install (not installed yet; tested with fake folders).
- Real Spotify / Twitch accounts (only sample data so far).
- Moonlight, phone Wake, Share Target over HTTPS.
- DualSense/DualShock in practice; Bas has a DualShock 4.
- F1 and the mouse back button inside the YouTube window.
- On the media PC: the Start/Stop flag path with the installed supervisor + watchdog service.

### Open question to Bas when the session ended

"Set up Tailscale on this PC to test the installed phone app?" (unanswered).
- Tailscale is **not installed** on the dev PC.
- Chrome only installs the PWA (no browser bars) from https. That is the thing Bas wants: "fullscreen like a real app".
- Installing it means winget-installing Tailscale, Bas signing in to Tailscale themselves, then `tailscale serve --bg 8420`, plus the Tailscale app on their Android phone.

## How Bas works (preferences)

- Wants big chunks built **without interruptions or questions** while away, then reviews and iterates. Don't use AskUserQuestion mid-build; Bas rejected it before. Pick sensible defaults and list them afterwards.
- Plain language in answers; Bas is not a developer by trade. Explain the why, briefly.
- Phone: **Android + Chrome**. Controller: **PlayStation** (DualShock 4 now, DualSense planned).
- Maintains the media PC over **TeamViewer**, so mouse + keyboard must always work.
- Dislikes the browser UI around the phone remote; wants it to feel like a real app.
- Wants a fixed address for the phone link. The advice given: a DHCP reservation in the router, plus the Tailscale name.
- Earlier choices:
  - Svelte 5;
  - one Audio block in the Quick panel;
  - Advanced Settings reachable from a menu, "slightly hidden" (the small "Advanced" link at the bottom of the Quick panel, and TV Settings).
- Git identity for commits: `-c user.name="Bas" -c user.email="36230933+BluEngineer@users.noreply.github.com"`.

## Environment gotchas on the dev PC

- **PATH**: Claude's PowerShell (and the app's terminal tabs) still had the PATH from before Node was installed. Prefix commands with:
  `$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User");`
- **Script policy**: PowerShell blocks `npm.ps1` for Bas (execution policy Restricted). The `.cmd` launchers (`dev.cmd`, `Start TV.cmd`, `Stop TV.cmd`) avoid it, and so does `npm.cmd`.
- Windows PowerShell 5.1:
  - no `&&`;
  - empty-string arguments to native commands are dropped;
  - `git commit -F -` with a here-string doesn't work, so write the message to a file and use `-F file`.
- `csc.exe` fails with "Cannot create temporary file" for long output paths. Use a short path such as `.data\test-fixtures\x.exe`.
- **Stremio is installed on the dev PC.** A test key press on "Resume" launched it once, and later remote keys then went into Stremio via SendInput (by design: keys go to the foreground app). Open screens through `app.launch` messages, not blind key sequences.
- The LAN IP of the dev PC is `192.168.2.72`. The firewall allows Node on the (Public) network.
- **Dev mode trusts loopback** as owner (`?as=shell|owner|guest`). To test as a real phone, call `http://192.168.2.72:8420` instead of `127.0.0.1`.
- The app's browser pane doesn't render iframes (web wallpapers look grey there). Electron renders them fine.
- **Starting TV OS from Claude's shells** (`tv.mjs start/restart`) leaves the vite watchers dead with 0xC0000142 (DLL init failed), so web changes stop rebuilding. Rebuild with `npm.cmd run build:web` and reload the TV via `POST /api/tv/reload` (Health → Reload TV screen), or have Bas use the Start TV shortcut.
- **Don't open the TV page in the browser pane while testing music videos**: a second player on the same YouTube stream made the TV get "Format error" responses.
- **TV capture returns stale frames** when the TV window is covered on the dev laptop. To inspect the real TV, start Electron with `--remote-debugging-port=9223` and use `cdp.mjs`.
- **Remote keys go to the foreground window**, which is often Claude itself during a session. Drive the TV over CDP or `send.mjs` messages instead.
- The panel is PH55F-P at 10.0.0.2, **display ID 17** (README "Verified on the PH55").

## Running and testing

- **Start/stop**: the Start TV / Stop TV shortcuts. On the dev PC they run `scripts/dev.mjs` hidden, with its log at `.data\logs\dev-console.log` and PID in `.data\dev.pid`. Alternatively run `dev.cmd`, which shows the same in a window. Don't run two agents at once (port 8420).
- **Dev data** lives in `.data/` (gitignored). It holds config, decor setup, and the music-video cache; it is not a copy of the media PC's data. Demo decor is set up there:
  - scenes: Calm colours, Big clock, Evening mix;
  - rules: Late night, Golden hour and evening.

**Test helpers** in `.data/test-fixtures/` (gitignored, local only), all run with `node`:

| Script | Does |
|---|---|
| `state.mjs nowPlaying.musicVideo` | Prints a slice of the agent state |
| `send.mjs '{"t":"app.launch","appId":"spotify"}'` | Sends one WS message and prints the reply |
| `keys.mjs "down right ok wait2000" capture` | Remote keys, then a screenshot of the TV to `.data\captures\tv.jpg` (via POST `/api/tv/capture`) |
| `cdp.mjs "<js>"` | Evaluates JS in the Electron TV page. Needs Electron started with `--remote-debugging-port=9223`; it isn't by default |
| `pair-test.mjs` | Pairs two fake phones, checks both, unpairs both through the LAN address |
| `decor-test.mjs`, `demo-decor.mjs` | Decor API test, demo setup |

The same folder holds fake Wallpaper Engine folders (`we/111` video, `we/222` web, `we/333` scene) and `upload-test.mp4`.

To capture the Electron TV: `node .data/test-fixtures/keys.mjs "wait100" capture`, then read `.data/captures/tv.jpg`.

## Architecture map (where things are)

- `packages/shared`:
  - `state.ts`: the `TvState` model;
  - `protocol.ts`: WS messages with a `t` discriminator, and `ShellCommand`s;
  - `patch.ts`: JSON merge patches. They keep identity of untouched branches;
  - `decor.ts`, `apps.ts`, presets, colour maths.
- `packages/agent/src`:
  - `main.ts` wires every service onto `ctx`;
  - `hub.ts` (StateHub) and `server/ws.ts`, `server/commands.ts` (message handlers), `server/http.ts` (REST + static);
  - `auth.ts`: pairing codes; tokens stored as SHA-256; owner devices never expire, guests do;
  - `server/http-auth.ts`: Bearer / `tvos` cookie / `?token=`. The cookie lasts 400 days and is renewed on every `/api/session`;
  - `services/*`: one per feature (panel, audio, night, apps, foreground, controller, tv, decor, wallpapers, spotify, musicvideo, games, …);
  - `win/ffi.ts` (koffi Win32 calls) and `win/helper.ts`;
  - `helper/TvosHelper.cs` → `bin/tvos-helper.exe`: audio endpoints, DualSense/DS4 HID, DPAPI. Built with Windows' own `csc.exe`.
- `packages/ui`:
  - `focus.ts`: the spatial focus engine. Groups remember their last element; `preferred` entry; layers. Mouse: click runs `onSelect` (and stops propagation so a duplicate `onclick` doesn't fire twice); a 120 ms hover dwell focuses;
  - `client.ts`: the agent client;
  - `QuickPanel.svelte` and the shared widgets. On the phone, `focusable` is `enabled: false`.
- `packages/shell`:
  - `src/main/main.ts`: Electron main. Launcher window, YouTube window, browser windows, admin window, capture, F1/back handling for child windows;
  - `preload.ts`: `window.tvos`;
  - `src/tv/`: the TV renderer. `App.svelte` holds screen stack, dispatch, shell commands; `lib/nav.ts` holds keyboard/mouse/gamepad input; screens and components.
- `packages/phone`: `App.svelte`, `screens/*`, `lib/appmode.ts` (install/fullscreen), `public/sw.js`, `public/manifest.webmanifest`.
- `packages/admin`: `App.svelte` and `sections/*`.
- `packages/watchdog`:
  - `src/supervisor.ts`: keeps the agent + shell alive; a heartbeat file; stops when `<data>\stopped` exists;
  - `service/TvosWatchdog.cs`: re-runs the logon task when the heartbeat is stale, unless `stopped` exists.
- `scripts/`:
  - `dev.mjs`, `tv.mjs` (start/stop/status), `setup-media-pc.ps1`, `install-autostart.ps1`, `install-service.ps1`, `setup-mdc-nic.ps1`, `make-icons.mjs` (also writes `packages/shell/icon.ico`), `make-shortcuts.ps1`.
- **Data**: `.data/` in dev; `%ProgramData%\TVOS` in production (or `TVOS_DATA_DIR`).

## Lessons from bugs already fixed

- **Svelte 5 effects:**
  - Reading `np.something` inside an `$effect` re-runs it on *every* state patch, because the parent object is replaced.
  - Derive the primitive first (`const streamUrl = $derived(np.musicVideo.streamUrl)`) and depend on that.
  - This kept the music video at opacity 0 until it was fixed.
- **yt-dlp** may return HLS (`m3u8`) formats. The format string now requires `[protocol=https]`, falling back to any non-AV1 stream.
- **Tailscale detection** now only advertises the https address after `/api/health` answers there. Otherwise the pairing QR would point at a dead link.
- **Fastify** rejects an empty body that is labelled JSON. Send `'{}'`.
- **Wallpaper Engine** `project.json` files can have a BOM. `readJson` in `services/wallpapers.ts` strips it.
- **Focusable tiles grow on focus.** Hover-to-focus therefore needs the dwell plus a movement check, otherwise the row oscillates under a still pointer.

## Suggested next steps

1. Bas tests on the dev PC with the Start TV shortcut, the mouse, their phone (pair once) and the DualShock 4. Fix what Bas reports.
2. Phone as a real app: Tailscale on the dev PC (pending question above), or go straight to the OptiPlex.
3. M10 on the OptiPlex. Copy the repo (without `node_modules`/`.data`), run `setup-media-pc.ps1 -MdcInterface Ethernet` elevated, then work through the README's "Verify on the real hardware" list.
4. Later: NAS direct connection, push alerts, themes.

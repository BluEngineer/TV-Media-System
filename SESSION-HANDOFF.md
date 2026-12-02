# Session handoff (updated 2026-12-02)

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

## Latest session (2026-12-01 → 02): GitHub, release packages and automatic updates

**Why:** Bas's friends get TV OS too, each with the same Samsung PH55 panel (Bas sold it to them) and a small Windows PC. Bas installs every PC in person. After that, every TV must get every update by itself: the same updates for everyone, Bas's Dell included.

**Decisions Bas made:**
- **One public repository,** https://github.com/BluEngineer/TV-Media-System, with one branch, `main`. Per-friend branches were dropped because they drift apart. Per-friend differences can come later as a settings profile.
- **The most reliable update route:** GitHub builds and tests ready-made packages, and the TVs never build anything.
- **Instant updates for every TV,** with no staged rollout.
- **Hourly check,** a button in the settings, and a popup with the commit messages.
- **The Dell switches once,** with the package from a USB stick.
- **Shipped TVs never let the screen go off by themselves.** The old screen-off pause was only for the OLED dev laptop.
- **Bas prepares Windows himself** (Windows Update included). The installer brings every program except Steam.
- **The history was rewritten once, before the first push,** to GitHub's private address `36230933+BluEngineer@users.noreply.github.com`. The repo's local git config has that identity now. The old commit ids are in `scripts/pre-github-commits.txt`, so the installer recognises the Dell's old copy.

**What was built** (design: `docs/superpowers/specs/2026-12-01-auto-updates-design.md`, plan: `docs/superpowers/plans/2026-12-02-auto-updates.md`, Bas's guide: `docs/INSTALL.md`, rules: `CLAUDE.md`):

| Part | Files |
|---|---|
| Version number from `version.json` (`"dev"` without one). The helper exe is built at build time; Start/Stop TV use the package's own Node | `agent/src/version.ts`, `agent/build.mjs`, `Start TV.cmd`, `Stop TV.cmd` |
| `agent.js --self-test`: loads koffi and sharp, checks every built file and runs `electron --version`, without ports or data | `agent/src/selftest.ts` |
| Release package: built code + `node\node.exe` + koffi/sharp/Electron + installer + scripts, assembled **outside the repo** and self-tested there. That test caught `suncalc` being loaded with `createRequire`, so esbuild had left it out; it's now `import * as SunCalc` | `scripts/release/package.ts`, `lib.ts` |
| GitHub Actions on `windows-latest`: `npm ci` → electron install → `npm run check` → build → package `--smoke` → `gh release create v<run_number>` | `.github/workflows/release.yml`, `.node-version` |
| UpdateService: hourly check of `releases/latest`; commits from the compare API (falling back to `release.json`); download + sha256 → `C:\TVOS\versions\<N>` → self-test → `ready`; popup rules; Later = 20 h; 3 days → night install 03:00–05:00; "Updated" / "didn't work" cards; Health alerts from `deps-status.json`; `TVOS_FAKE_UPDATE=1` in dev shows a fake version 999 | `agent/src/services/update/{service,logic,github,prepare}.ts` |
| Applier (detached, from the old version): `stopped` flag → junction `C:\TVOS\current` → service exe sync → firewall rule for the new node.exe → start the task → 180 s trial on `/api/health` (`ok` and `shellConnected`) → keep it, or roll back (settings from the `pre-update` backup) | `watchdog/src/apply-update.ts`, `layout.ts` |
| Watchdog service: `update\pending.json` older than 10 min → if TV OS is healthy, settle it; otherwise relink to the old version and restart | `watchdog/service/TvosWatchdog.cs` |
| Installer: upgrade mode (renames an old git `C:\TVOS` to `C:\TVOS-old-git` and reports its own commits), robocopy to `versions\<N>`, junction, all programs (`deps.json` → `ensure-deps.ps1`, also run after every update), TV settings for Windows, the panel port, a firewall rule by port, task, service, shortcuts, Tailscale serve. Replaces `setup-media-pc.ps1`, `install-autostart.ps1`, `install-service.ps1` and `shell-launch.vbs` | `Install TV OS.cmd`, `scripts/install.ps1`, `ensure-deps.ps1`, `deps.json`, `uninstall.ps1` |
| Always awake: `ES_CONTINUOUS` while `panel.power !== 'off'`, outside dev; restart TV OS / PC messages | `agent/src/services/system.ts`, `server/commands.ts` |
| UI: TV popup / installing / news overlay, TV Settings Updates + Restart rows, Advanced Settings → Updates, phone More → TV OS card | `shell/src/tv/overlays/UpdateOverlay.svelte`, `Settings.svelte`, `admin/src/sections/Updates.svelte`, `phone/src/screens/More.svelte` |

**Gotchas found:**
- Git Bash's `tar` is GNU tar and can't make zips. The code uses `C:\Windows\System32\tar.exe` (bsdtar) by its full path.
- winget ids: `Tailscale.Tailscale` (the old script's `tailscale.tailscale` never matched with `--exact`), and `Stremio.Stremio.Beta` for Stremio 5.
- New `.ps1` files are ASCII-only, since PowerShell 5.1 reads BOM-less scripts as ANSI. JSON written by PowerShell for Node must be UTF-8 without a BOM.
- On a TV with nothing playing, the popup still waits for the TV window to be in front. A TV page in a dev browser counts as in front.

**Still to do / not verified yet:**
- The first real GitHub release, and the Dell switch-over from USB.
- A real update on the Dell, and a rollback on real hardware.
- The Spotify user-level install through a scheduled task, on a real fresh PC.

## Earlier session (2026-10-24): Gaming (the gaming PC on HDMI 2)

**Not committed yet.** It builds on `9472a17`. `npm run check` passes (58 tests).

**Setup right now:** there is no OptiPlex yet. This dev PC (hostname Thinkbook9000) *is* the gaming laptop: it drives the TV on HDMI 1 ("media") and runs the agent. HDMI 2 ("game") has nothing on it yet. So the companion and the agent run on the same PC; the agent detects that ("local") and raises the game over the TV window instead of switching inputs.

### What was built

| Part | Files |
|---|---|
| Shared types: `ScannedGame`, `LaunchSpec`, `GameEdit`, the companion protocol, `TvState.gaming`; `resolveLaunch()` (the scan's choice + owner edits → what starts); `AppArt.cover` | `shared/src/gaming.ts`, `state.ts`, `protocol.ts` (`gaming.play/quit/wake/rescan`) |
| **Companion** (new package; Node 22+, no dependencies, bundled to `dist/tvos-companion.mjs`): an outgoing WebSocket to `/ws/companion?token=` with back-off, a ping every 25 s, and a single instance (lock on 127.0.0.1:8429). It sends hello (NICs and the MAC that reaches the TV), the library, and running games (tasklist every 4 s, matched to the process names the agent sends with `watch`). It handles scan / launch / quit / browse. Exit code 3 = not paired, which the VBS restart loop respects | `packages/companion/src/*` |
| Scanners | `scan/steam.ts` (libraryfolders.vdf, appmanifest, binary `appinfo.vdf` v27–v29 in `scan/appinfo.ts`: type Game only, Windows launch entry), `scan/gog.ts` (registry via PowerShell JSON, `goggame-<id>.info` playTasks, DLC via dependsOn), `scan/epic.ts` (.item manifests), `scan/pick.ts` (launcher/junk names, biggest-real-exe fallback) |
| Launch: detached spawn with cwd, Steam env (`SteamAppId`), store links only for an allowlist of schemes, UAC fallback via `Start-Process`, `DisplaySwitch.exe` modes, a one-off PowerShell window raiser (`focus.ts`) | `companion/src/launch.ts`, `focus.ts` |
| Installer: `irm http://<tv>:8420/companion/install.ps1 \| iex` (the agent fills in its address). It installs Node via winget, copies to `%LOCALAPPDATA%\TVOS Companion`, pairs, registers logon task "TVOS Companion" → `wscript start-companion.vbs` (hidden, restarts on crash), with a Startup-shortcut fallback, and supports `-Uninstall` | `companion/install/*` |
| Agent: `GamingService` handles pairing (6-digit code, 10 tries, token stored as SHA-256 in `gaming.json`), the companion socket (close 4401 unpaired / 4409 replaced), the library store, Play (wake → launch → HDMI 2, or raise locally), quit, back to the media input when the last game closes (ran > 10 s), and the art queue | `agent/src/services/gaming.ts`, `wol.ts` (magic packet to every LAN broadcast), `config/schema.ts` (`config.gaming`, `GamingFile`), `server/http.ts` (`/api/companion/pair`, `/companion/:file`, `/api/gaming/*`, the `/ws/companion` upgrade), `server/commands.ts` |
| Art: new kind `cover` (600×900 box art → 400×600) and `fetchGameArt()` (Steam app id → exact SGDB game, else name search; hero + cover + logo). Game art ids are `game-<id>`; art changes republish games | `agent/src/services/art.ts` |
| Decor: no idle ambient while the panel is on HDMI 2 or a game runs | `services/decor.ts` |
| TV: Gaming tab. The hero shows the focused game's art and logo, the status line covers online / asleep · Play wakes it / waking / launch progress, and buttons give Play / Show game / Quit (press twice) / Wake. Below is a grid of covers, and OK on a cover plays it. Home draws the backdrop | `shell/src/tv/screens/GamingTab.svelte`, `Home.svelte`, `TopBar.svelte`, `lib/hero.ts` |
| Phone: Apps tab → "Gaming · <PC>": status, Wake, Back to TV, and a cover grid → sheet with Play / Quit | `phone/src/components/GamingLibrary.svelte` |
| Advanced Settings → Gaming: pair with the install command, PC details, rescan, wake, unpair. Settings: picture on the TV (auto / always HDMI 2 / leave), back on exit, the PC's screen mode, Wake-on-LAN + MAC + wait. Library: show/hide, rename, start with (as found / a program with found candidates + a folder browser on the PC / store link), art (cover/hero/logo search, upload, find automatically, search words). Add a game by hand | `admin/src/sections/Gaming.svelte` |
| Tests | `companion/test/scan.test.ts` (fixtures built in a temp dir, incl. a binary appinfo writer), `companion/test/connection.test.ts`, `agent/test/gaming.test.ts` (fake companion over a real WebSocket), `shared/test` (resolveLaunch) |

**Decision: next to Moonlight, not replacing it.** `games.ts` (Moonlight streaming, `s.games`, the Media tab row) is untouched. The direct-HDMI path is its own service and tab.

### Verified on this PC
- A real scan finds Cyberpunk 2077 (GOG) with exe `bin\x64\Cyberpunk2077.exe` and cwd `bin\x64`. REDprelauncher only appears as a candidate. Steam's only app here (Wallpaper Engine) is skipped as an "application", which shows the binary appinfo.vdf v29 parse works on the real file.
- Paired a companion against the running agent. It connected over the LAN IP and was detected as local, and the library showed up. TV Gaming tab, phone sheet and admin section were checked in the browser pane. The folder browser lists `bin\x64` through the companion.
- Live Play with a harmless stand-in exe (a copy of rundll32, no window): agent → companion → spawned → reply → stages "starting" → "started", and "last played" was recorded. The stand-in was removed afterwards.

### Not verified
- **Cyberpunk itself was not launched** (Spotify was playing on the TV). Press Play on it from the TV or phone.
- No SteamGridDB key on this PC, so no art was fetched; the covers show the fallback.
- Wake-on-LAN, HDMI 2 switching with a real second PC, the companion's window raiser on a remote PC, the logon task, and the installer end to end (only parse-checked; the served copy has the address filled in).

### Later the same day (Bas's requests)
- **Art chooser**:
  - TV: "Change box art" in the hero, or Options/Menu/right-click on a cover → `overlays/GameArtPicker.svelte`.
  - Phone: game sheet → "Change box art" → `components/ArtChooser.svelte`.
  - Agent: `GET /api/gaming/games/:id/art-options?kind=cover|hero|logo&sgdb=&page=` returns the SGDB matches + images and the one in use; `POST …/art-pick {kind,url,sgdbId}` uses one and pins that SGDB game as `GameEdit.artGameId`. Renames keep the pin; new search words drop it.
  - SGDB lists ask for still images only (`types=static`), covers portrait only; auto-pick prefers the plain "alternate" style. ArtMeta records per-kind `sources` so the chooser can mark "In use". Advanced Settings shows a game's options without searching first.
- **Battle.net** (`companion/src/scan/battlenet.ts`):
  - Found via uninstall entries (Blizzard Uninstaller `--uid=`) + `product.db`, read with a small protobuf reader: field 1 = install, with uid 1, code 2, settings 3 → path 1.
  - Starts via `Battle.net.exe --exec="launch <code>"`, the new `defaultMode: 'store'` with `ScannedGame.storeLaunch`. Battle.net.exe never counts as "running".
  - WoW flavours share a folder; `.flavor.info` in each `_flavour_` folder names its code.
  - Verified on this PC, which has Battle.net with WoW Burning Crusade Anniversary (`wow_anniversary`) and "wowf" (`_forever_`, product.db only, shown as "World of Warcraft (forever)"; rename it in Advanced Settings if it has a proper name). Not verified: a real `--exec` launch.
- **Games open on the TV display** (only for this multi-screen dev PC; Bas: "the final setup will only have 1 display"):
  - `win/displays.ts` (koffi EnumDisplayDevices / EnumDisplaySettingsEx / ChangeDisplaySettingsEx) makes the TV's screen (the TV window's monitor) Windows' main display before a local game starts.
  - It puts the old one back when the game closes, 3 min after a start with no game seen, or 60 s after an agent restart with no game running (`gaming.json` `restoreMain`). Setting: `gaming.tvMain` (Advanced Settings → Gaming → Several screens).
  - Verified read-only that the binding sees the real layout (DISPLAY5 = TV at -1920,506; DISPLAY2 main). **The switch itself was not run**, since it would rearrange Bas's screens; pressing Play on Cyberpunk is the test.
- **Fixed: the agent wouldn't start** ("remote is down"). `VideoCache`'s constructor deleted leftover `.dl.` music-video files without try/catch; a yt-dlp from a previous run (dev restarts don't end it) still held one, so every restart died with EPERM. Now it skips locked leftovers.
- `npm run check`: 49 tests.

### Then: Media tab, decor idle, tab order
- **Tabs** are now Home, Decor, Gaming, Media, Photos (Bas). `TopBar.svelte`.
- **Decor on idle** already existed and was already Home-only: `decor.ts` returns unless `shell.screen === 'home'` and the launcher is in front. Its 900 ms fade is in `Ambient.svelte`. New: TV Settings → "Decor when idle" (Off / 5 / 10 / 15 / 30 / 60 min) through the `decor.idle` message → `DecorService.setIdle()`, which also restarts the idle count.
- **Media tab** rebuilt (`MediaTab.svelte`, `components/MediaCard.svelte`):
  - a hero for the focused card, with its backdrop drawn by Home (`TabBackdrop`, shared with Gaming);
  - rows: Continue watching, Recommended on YouTube, Your library (Stremio), Spotify rows, Live on Twitch, Moonlight, Videos.
  - State: `TvState.feeds` (`shared/src/feeds.ts`).
- **Stremio library:** `stremio.ts` `savedLibrary()` + `libraryRow()`. OK → `app.launch stremio` with `detail:<type>:<id>` → `stremio:///detail/<type>/<id>`. Verified live: 6 titles with posters, backdrops and years.
- **YouTube:** `services/youtubefeed.ts` runs yt-dlp `--cookies-from-browser <browser> --flat-playlist -J :ytrec`, opt-in via `integrations.youtube.recommendFrom`. **Not tested with a real sign-in**: reading browser cookies was blocked in this session, which is right (it is Bas's login). Bas picks the browser and checks it.
- **Spotify:**
  - `refreshPicks()` / `picksFrom()` / `play(uri)` in `spotify.ts` (on top of the other session's uncommitted rate-limit work there).
  - New scopes: `user-top-read user-read-recently-played playlist-read-private`. Live status is `needs-login` until Bas signs in again (Integrations shows "Sign in again…").
  - New releases came back empty for this app (probably restricted too); the row hides when empty.
- `npm run check`: 54 tests.

### Then: Stremio extras and a real Resume
- **New episodes** (`stremio.ts` `newEpisodes()`, `refreshEpisodes()`; Cinemeta `meta/series/<id>.json` per library series, cached 6 h). It picks the first episode after the last watched one (state.video_id) that aired in the last 30 days, else the next one within 14 days; season 0 is skipped. OK → `app.launch stremio episode:<id>:<s>:<e>`.
  - Live: Cyberpunk: Edgerunners S2E1 (aired 20 Oct; Bas is at S1E3).
- **Popular films / series** (`refreshPopular()`): Cinemeta `catalog/<type>/top.json`, which redirects to cinemeta-catalogs.strem.io. 20 each, posters cached, backdrops for the first 12, `inLibrary` flag.
- **Resume actually plays** (Bas: OK on Continue watching only opened the page):
  - `stremio:///detail/…/<videoId>` can only show the stream list.
  - Stremio 5's page (web.stremio.com in WebView2) exposes `window.core.getState('continue_watching_preview')`, whose items carry `deepLinks.player`: an encoded last stream plus `?position=`.
  - `StremioNav.resume(id)` (CDP `Runtime.evaluate`, awaitPromise) sets `location.hash` to that link, or to `metaDetailsStreams` when no stream is known. `AppService.resumeStremio()` starts Stremio first when needed (so it has the debugging port), waits up to 25 s for the core, else falls back to the old deep link.
  - Read-only verified that 4 of 7 items have a player link. **Not pressed live** (it would start playback on Bas's TV).
- `npm run check`: 56 tests.

### Then: Gaming hero polish
- **The SteamGridDB key** (Bas added it) triggered `queueMissingArt()` from `PUT /api/secrets`: all games got hero, cover and logo within seconds.
- **Duplicate Fallout 4 fixed:** the registry's SteamPath (`c:/program files (x86)/steam`) and libraryfolders.vdf (`C:\Program Files (x86)\Steam`) differ in case only. `steamLibraries()` now dedupes case-insensitively, and `scanAll()` and the agent dedupe by game id.
- **Descriptions** (`services/gamedesc.ts`): Steam `appdetails` short_description (Steam app id, else `storesearch` with an exact name match), else Wikipedia (search "<name> video game" → REST summary, about 280 chars). Cached in `gaming.json` `descriptions`; a miss is retried after a week; `GameEdit.description` overrides it.
  - Live: Cyberpunk and Fallout 4 from Steam, both WoW entries from Wikipedia.
- **`GameTile.launchLabel`** ("Starts through Steam / Battle.net", "Starts <exe> directly"): shown in the TV hero and the phone sheet. The hero logo is now max 46×13.5rem; the buttons and covers sit lower.
- Battle.net uid `wowf` = **World of Warcraft: Forever** (Wikipedia), now in the known-names table.
- The TV page was reloaded (`POST /api/tv/reload`) so the Media tab and the hero changes show. Bas had not seen them: the Electron page keeps the old bundle until it reloads.
- `npm run check`: 58 tests.

### Then: Trending rows, Media order and window stacking
- **Media order** (Bas): Continue watching, YouTube, Twitch, Your library, Trending films, New episodes, Trending series, Spotify, Moonlight, Videos.
- **Our own trending ranking** (Bas found Stremio's popular rows full of junk): `services/trending.ts`, used by `stremio.ts` `refreshPopular()`.
  - Wikipedia's most-read articles of the week (pageviews top API, 7 days) → Wikidata (P31 type, P345 IMDb, P577/P580/P582 dates, P179 for seasons), plus Netflix's weekly Top 10 TSV. Merged by reciprocal rank (k = 10), then Cinemeta meta per IMDb id.
  - Cached in `.data/trending.json` for 12 h. Cinemeta `top` stays as the fallback (`feeds.stremioPopular.source`).
  - Live on 25 Oct: films Animals (Wikipedia #12 · Netflix #1), Jailer 2, You Can See Everything, Clayface, Street Fighter; series Below, East of Eden, The Diplomat, Crystal Lake, Slow Horses.
  - A full run takes 30–70 s in the background (Wikidata in batches of 50, Cinemeta searches for the Netflix titles).
  - TMDB would be a third source but needs a key: not done.
- **Decor ran under Stremio while the clock was over it:** an app window could stay above the scene. `decor.ts` now calls `apps.clearTv()` when decor starts (not on a scene switch). It minimises the windows of known exe/uwp apps and the video player that overlap the TV monitor (`win/windows.ts` `minimizeOnTv`, SW_SHOWMINNOACTIVE).
- **YouTube played under the Media menu:**
  - After a scene closed, `WallpaperEngineWindow.restoreTv()` made the TV window always-on-top, even a windowed dev TV that had not been. The YouTube window opened later then sat underneath it.
  - It now records whether the TV window was topmost when the scene was pinned (`tvTopmost`), and only then puts it back.
  - The shell's `openChild()` also calls `stepBack()` (setAlwaysOnTop true, then false). Electron skips a change to the state it thinks the window already has, and the agent sets topmost through Windows behind its back. A reused child window gets `moveTop()`.
  - **The shell part needs Stop TV → Start TV**; the agent part is live. Neither was reproduced live (the PC was idle at 05:40); typecheck and logic only.
- `npm run check`: 61 tests.

### Then: IMDb ratings on every card
- Bas liked the ratings on some trending titles and wanted them everywhere. Cinemeta had them for only 22 of the 40 trending titles (none for most new releases), and the other rows had none.
- `services/imdbratings.ts`: IMDb's daily `title.ratings.tsv.gz` (8.7 MB), downloaded at most once a day (a failed download waits an hour), streamed through gunzip for the wanted ids; results are cached until a newer file arrives. Fewer than 100 votes: no rating.
- `StremioService.applyRatings()` runs after each row update (`rateSoon()`) and sets `rating` on Continue watching, library, new episodes (the series' rating) and trending items. Rows built later take known ratings straight away (`peek()`), so a refresh doesn't flicker.
- TV: "★ 8.4" under each card (`CwCard` too, so Home's Continue watching has it), "IMDb 8.4" in the hero line.
- Verified in a browser tab of the TV page: Continue watching 8/8, library 7/7, new episodes 1/1, trending 20/20 and 20/20 rated. The real TV page was **not** reloaded (Bas was playing Spotify from it); it shows the ratings after its next reload.
- `npm run check`: 63 tests.

### Then: Phone mirror over Wi-Fi, Twitch how-to
- Bas asked how to connect Twitch: Advanced Settings → Integrations → Twitch needs a Client ID from his own app at dev.twitch.tv/console (Client Type **Public**, redirect `http://localhost`), "Use fake live channels" off, **Save** first, then Connect Twitch… and the code at twitch.tv/activate. Not done yet; Twitch is still on sample channels.
- **scrcpy 5.0.1 installed** with winget (Bas asked; it brings adb 37). It lands in `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Genymobile.scrcpy_…\scrcpy-win64-v5.0.1`, which `findTool()` already searches. adb's built-in mDNS discovery works on this PC (`adb mdns check`).
- **Mirror over Wi-Fi** (`services/phonemirror.ts`, `AppService.launchMirror()`, `overlays/MirrorOverlay.svelte`, state `phoneMirror`, commands `mirror.pair` / `mirror.cancel`):
  - Pairing by QR: `WIFI:T:ADB;S:tvos-<hex>;P:<password>;;` shown on the TV (dark on white: Settings' scanner is fussy). The agent polls `adb mdns services` for that name as `_adb-tls-pairing._tcp`, then `adb pair ip:port password`, remembers the guid in `.data/phone-mirror.json` and starts the mirror.
  - Mirror: `adb devices -l` for a ready phone; else `adb connect` to `_adb-tls-connect._tcp` services adb hasn't connected yet (adb auto-connects paired phones too). 10 s, then: never paired → the QR; paired → "turn on Wireless debugging" (or "tap Allow" for unauthorized).
  - scrcpy gets `--serial --stay-awake --window-borderless --window-title=Phone --no-window-aspect-ratio-lock --disable-screensaver`; the app entry is `fullscreen` so `bringToTv()` fills the TV. Output goes to `.data/logs/scrcpy.log` (a file, not a pipe, so scrcpy survives an agent restart); an exit within 5 s shows its last `ERROR:` line on the TV.
  - Mirror's hero now has **Pair a phone** (action `secondary`). Back on the TV cancels the overlay.
- `npm run check`: 66 tests.

### Then: Mirror couldn't find the paired phone; Twitch login in the real browser
- **Phone mirror, live:** Bas paired (17:15, guid `adb-e1fe0a8-qoGRo1`, phone at 192.168.2.31), but Mirror then found nothing. `adb mdns services` stayed empty, also right after pairing and after an adb restart; my own mDNS query (legacy unicast from the Wi-Fi address) got no answers either, not even from other devices. The firewall has inbound allow rules for adb.exe (Public profile, both networks are Public). adb connect to the three open ports on .31 (44327, 46888, 47888) got no adb reply, so Wireless debugging's port was not open then.
  - Theory: the phone (or the Wi-Fi) drops multicast queries, so it is only seen when it announces itself: in the pairing dialog, and when Wireless debugging is switched on. **Not confirmed yet.**
  - Change: `findOnce()` tries adb's list, our own `mdns.ts` browse (every real IPv4 adapter) and the last address that worked; failed connects are disconnected again (adb keeps retrying offline entries). After 10 s the TV says to switch Wireless debugging off and on, and `watch()` keeps looking for 3 min, then starts the mirror by itself.
  - The PC has a second network (Ethernet 10.0.0.1/24, the panel link) besides Wi-Fi 192.168.2.72, plus link-local adapters.
- **Twitch:** Bas made a Twitch app; Connect opened twitch.tv/activate in a bare Electron window (no Google sign-in, unusable passkey prompts). The Advanced Settings window now sends links outside the agent to the default browser (`setWindowOpenHandler` → `shell.openExternal`). Needed a TV app restart (`node scripts/tv.mjs restart`, done 17:32; this also applied the earlier `stepBack()` fix).
- `npm run check`: 68 tests.

### Then: Mirror works; rotation; Media order
- **Confirmed live:** Bas switched Wireless debugging off and on while the TV said it couldn't find the phone; at 17:47 `watch()` caught it (`192.168.2.31:38671`) and the mirror started by itself. So on this network the phone is only seen when it announces itself.
- **Rotation:** turning the phone from portrait (Instagram) to landscape (Balatro) left the mirror in the top-left quarter. scrcpy resizes its window on rotation to keep the same zoom. `PhoneMirrorService.keepFilling()` checks the scrcpy window every 400 ms while mirroring and `fitToTv()` (windows.ts: no focus or z-order change) puts it back over the TV. `start()` adopts a mirror that outlived an agent restart; the check also notices it closing. Verified: the running mirror went to exactly the TV rect (-1920,506 1920×1080) right after the agent restart.
- **Media order:** Trending series moved up under Trending films (one `{#each POPULAR}` now), New episodes after them.
- **Phone Decor card trimmed** (Bas: "looks messy, we'll manage those on the TV"): the scene chips (Automatic + every scene) and the "Decor settings" section (`components/DecorSettings.svelte`, deleted) are gone. Scenes are picked on the TV's Decor tab, idle start in TV Settings, the rest in Advanced Settings → Decor Studio.
- **Tilt to move removed** everywhere: `phone/src/lib/gyro.ts` (deleted), the App.svelte sync, `pointer.gyro` (protocol, commands, ws activity filter), `DecorService.gyro()` and `WallpaperEngineWindow.pointAt()`.
- **Mute decor** in its place (phone, More → Decor): `decor.mute` → `DecorService.setMuted()` stores `muted` in `decor.json`, publishes `s.decor.muted`, and runs Wallpaper Engine's `-control mute`/`unmute` (only while it runs; it mutes all its wallpapers, the desktop's too). `open()` sends `mute` again after each scene opens. The TV page's own video wallpapers were already muted. Verified: state and storage round trip; **the sound itself not heard yet** (no scene was running when tested).
- **The TV's vite watcher crashed** right after `tv.mjs restart` (exit 0xC0000142, a Windows process-init failure), so TV changes stopped building. Built once by hand (`npx vite build` in packages/shell); the next Start TV brings the watcher back. If TV edits don't show, check for `tv exited` in `.data/logs/dev-console.log`. The phone and admin watchers died the same way (`phone exited`, `admin exited`); the phone was built by hand too.

### Then: moving to the Dell
- Bas has the Dell OptiPlex running Windows and wants Claude there to install everything from a handoff plus a package that already carries his settings and sign-ins, with TV OS starting by itself.
- **`scripts/export-transport.ps1`** (old PC) writes `transport/TVOS-transport-<stamp>/` and a zip of it:
  - the code: a git bundle of all branches (`--all`), verified; it warns about uncommitted changes;
  - settings: config, apps, decor, devices, gaming, presets, nightlight, music-videos index, phone-mirror, trending, plus `wallpapers/`, `art-cache/`, `backups/`. Caches stay behind: music videos (5.9 GB), IMDb ratings, logs, thumbnails, drops;
  - secrets: `secrets.dat` decrypted with DPAPI (CurrentUser, base64, no entropy) to `secrets.insecure.json`; the agent already loads that file, re-encrypts it and deletes it;
  - `%USERPROFILE%\.android\{adbkey,adbkey.pub,adb_known_hosts.pb}`, so the paired phone keeps working;
  - `docs/NEW-MEDIA-PC.md` as `START-HERE.md`, and `manifest.json` (secret names only).
- **`scripts/import-transport.ps1 -From <folder>`** (new PC):
  - stops TV OS if it runs, and saves existing json/dat to `backups/before-import-<stamp>`;
  - robocopies `data/` into `ProgramData\TVOS`, removing a `secrets.dat` that would win over the imported keys;
  - nulls `audio.speakersetDeviceId/tvDeviceId/mirrorMuted` and `power.restoreAfterRestart`;
  - installs the adb key, keeping the old one aside.
- `setup-media-pc.ps1` now installs scrcpy too. `/transport/` is gitignored (plain-text keys).
- Both scripts use the `Native {}` wrapper / robocopy because of PowerShell 5.1 (stderr from native commands is fatal under `Stop`; `Copy-Item -Recurse` nests into existing folders).

### Next steps
1. Install the companion here for real: the one-liner from Advanced Settings → Gaming → Pair. The test pairing from this session used a scratch folder; pairing again replaces it.
2. Add a SteamGridDB key, press Play on Cyberpunk, then check that it comes to the front over the TV and that the TV comes back when it closes.
3. Once the OptiPlex arrives: the agent moves there, and this laptop goes to HDMI 2 with only the companion. Set Wake-on-LAN up and test Play from sleep.

## Earlier session (2026-10-23, afternoon)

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
- **Audio follows Windows** (`services/audio.ts`):
  - "Speakers" now follows the Windows default output. When Windows plays through a non-TV device (Bas uses a Focusrite Scarlett 2i2), `refresh()` maps the speakerset to it, so the volume keys, mute and "switch back from TV" act on it.
  - `step()`/`toggleMute()` re-read the devices if the last read is over 2 s old.
  - The TV audio device is matched by `samsung|syncmaster` (the PH55's HDMI audio is named "SyncMaster"). Bas's saved mapping pointed at the LG monitor and was corrected to SyncMaster.
  - Verified: a remote volume press moved the Scarlett 98 → 96 (Windows read back 96) and back.
- **Spotify rate limit** (`services/spotify.ts`):
  - Polling at 1 s on Now Playing (plus agent restarts while developing) got a ~30-minute 429 ban. The 30 s device check also kept asking during the ban, which can stretch it.
  - Now every request passes `gate()`: none at all while banned. The ban deadline persists in `.data/spotify-rate-limit.json`.
  - Polling is title-driven. `tick()` runs every second but only reads the desktop app's window title (local). The web API is asked when that title changes (new track, pause/resume), plus a position check every 15 s (Now Playing open or a music video ready), 30 s otherwise, or 10 s while playing on another device.
  - Devices are checked every 2 min, the queue every 60 s on Now Playing. That's ~3–5 requests a minute in normal listening (was 60+).
  - The log reports the count every 15 min ("Spotify web API requests in the last 15 min").
  - While banned (or the API fails), `pollWindow()` reads the desktop app's window title ("Artist - Song" = playing, else paused): no art, position or music video (ids `local:…`), and play/pause/next/prev use the media keys.
  - Verified live during a ban: the TV showed "Flicker", ARTISOMA, playing.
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
- **OK pauses Stremio's player:**
  - The injected StremioNav script turns Enter on `#/player` into a Space tap (keydown + keyup, `key ' '`, `code 'Space'`, keyCode 32), unless a menu is open or a text field has focus.
  - Stremio's player ignores Enter; its bundle reads Space by name or key code and handles hold-to-speed separately, hence the full tap.
  - The script replaces itself in a running Stremio within 5 s (versioned). Verified with the real script on a stand-in player page: OK pause → resume, and Enter untouched elsewhere. **Not tried on a real playing stream.**
- **The foreground trick must not use Alt.** `nudgeForegroundLock()` (before SetForegroundWindow) tapped Alt, which showed Electron's hidden "File, Edit, View" menu bar in the YouTube window on Home, and menu cues in other apps. It taps **F24** now (no keyboard has it; the Copilot key is F23), and the companion's window raiser does the same. Verified from a background process: terminal → TV focus works. The shell also calls `Menu.setApplicationMenu(null)`, which takes effect at the next TV app start.
- **Electron's `setAlwaysOnTop()` trusts its own idea of the state.** When the agent changes WS_EX_TOPMOST through Win32, `setAlwaysOnTop(false)` does nothing. Toggle true → false to force it (`stepBack()` in the shell).
- **Focusable tiles grow on focus.** Hover-to-focus therefore needs the dwell plus a movement check, otherwise the row oscillates under a still pointer.

## Suggested next steps

1. Bas tests on the dev PC with the Start TV shortcut, the mouse, their phone (pair once) and the DualShock 4. Fix what Bas reports.
2. Phone as a real app: Tailscale on the dev PC (pending question above), or go straight to the OptiPlex.
3. M10 on the OptiPlex. Copy the repo (without `node_modules`/`.data`), run `setup-media-pc.ps1 -MdcInterface Ethernet` elevated, then work through the README's "Verify on the real hardware" list.
4. Later: NAS direct connection, push alerts, themes.

# TV OS releases, install package and automatic updates — design

Date: 2026-12-01 · Status: approved by Bas on 2026-12-02

## Why

Bas's friends are getting TV OS. Each of them has the same Samsung PH55 signage panel (Bas sold it to them) and a small Windows PC behind it. Bas's own Dell OptiPlex runs it too. Bas installs every PC in person, with the friend. After that, every TV must keep getting Bas's improvements without him visiting: the same updates for everyone, from the public GitHub repository `BluEngineer/TV-Media-System`. When an update is there, the TV asks whether to install it and shows what's new, using Bas's commit messages.

Bas asked for the most reliable option, above all else.

## Goals

- **One install package:** a zip with `Install TV OS.cmd`. Bas runs it on site; it sets up the whole PC.
- **One branch for everyone:** `main`. Whatever lands on `main` (and builds) goes to every TV, the Dell included.
- **Hourly check** for updates, plus a **Check for updates** button in the settings.
- **A popup on the TV** when an update is ready: version, what's new (the commit messages since the installed version), **Update now** / **Later**.
- **A TV is never left broken by an update.** If something goes wrong, it stays on, or goes back to, the version that worked, and says so.
- **A visible version number** (TV Settings, Advanced Settings, phone), so Bas can ask "are you on version 24?".
- **The Dell moves to the same system**, so it gets updates from GitHub like everyone else.

## Non-goals (for now)

- Branches per friend. Dropped because they drift apart. Per-friend differences will come later as a **profile** (feature switches per friend), as a separate project.
- Updating the companion on gaming PCs automatically (follow-up project).
- Updating third-party tools (mpv, FFmpeg, scrcpy, Tailscale). yt-dlp already updates itself.
- An overview for Bas of which version every friend runs (no server; possible later with push alerts).
- Small "delta" downloads, code signing, a beta channel.

## Anti-goals

- An update that leaves a friend's TV black, stuck or half-installed.
- An update popup or restart in the middle of a film, game or music.
- Anything secret in the repository, which is public: keys and sign-ins stay in `C:\ProgramData\TVOS`, encrypted.
- Asking a friend for admin passwords or showing Windows prompts during an update.

## Constraints

- Windows 10/11 x64, Windows PowerShell 5.1, Samsung PH55 over MDC (unchanged).
- Public repository: TVs read GitHub without a key. GitHub allows 60 unauthenticated API calls per hour per home connection, plenty for one check an hour.
- The supervisor's scheduled task runs with highest rights, so updates need no UAC prompt. The installer needs one UAC "Yes", once.
- Settings, sign-ins, paired phones and caches stay in `C:\ProgramData\TVOS` and are never part of an update.

## Approaches considered

1. **Each TV keeps a git copy and builds updates itself** (`git pull`, `npm ci`, build, switch). Fits the Dell's current git copy, small downloads. But every update depends on the npm registry, Electron's download and a build on every PC. More moving parts on each TV means more ways for an update not to arrive.
2. **Ready-made packages from GitHub (chosen).** GitHub builds and tests every push on its own Windows machine and publishes a zip. TVs only download, check and swap. Every TV runs exactly the build that passed the tests; nothing is built in a friend's home. The earlier drawbacks went away when the repository became public: no expiring keys on TVs, and GitHub builds public repositories for free.
3. **A standard Electron installer with electron-updater.** Rejected: TV OS is not one Electron app. It is a Node agent with native modules, an Electron shell, a supervisor and a Windows service. Squeezing that into electron-builder would be a big rework for no extra reliability.

**Bas picked:** "the most reliable option", so approach 2.

## How it works

### 1. Publishing (GitHub Actions, `.github/workflows/release.yml`)

On every push to `main`, unless only `*.md` or `docs/**` files changed, and on a manual "Run workflow":

1. Check out the full history, install the pinned Node version (the same one the package ships), `npm ci`.
2. `npm run check` (typecheck, svelte-check, tests). **If anything fails, nothing is published.**
3. `npm run build`, then `npm run package` (a new `scripts/package-release.mjs`), which assembles the package folder (below) and zips it.
4. Publish a GitHub Release `v<N>`, where N is a build number that only goes up (the workflow's run number). Assets: `TVOS-<N>.zip`, `TVOS-<N>.zip.sha256`, `release.json` (version, commit, date, commits since the previous release with subject and body, zip size and hash). The release text lists the same commit messages.

`npm run package` also works on the dev laptop. That gives the same zip for testing, or for a USB stick.

**Commit messages are now what friends read.** Write them in plain language. Docs-only commits don't make a release. `[skip ci]` in a message skips one on purpose.

### 2. The package (zip contents)

Same layout as the repository, so the code's path logic keeps working:

```
version.json                         version, commit, date, "packaged": true
Install TV OS.cmd                    first install (self-elevates, runs scripts\install.ps1)
node\node.exe                        its own Node runtime: no Node install needed, no version drift
node_modules\                        runtime dependencies only (fastify…, koffi and sharp for win32-x64, electron\dist)
packages\agent\dist, helper\, bin\tvos-helper.exe   helper built on GitHub, never compiled on the TV
packages\shell\dist, package.json
packages\phone\dist, packages\admin\dist, packages\companion\dist
packages\watchdog\dist, bin\TvosWatchdog.exe
scripts\                             tv.mjs, install.ps1, apply-update.mjs, uninstall.ps1, setup-mdc-nic.ps1, make-shortcuts.ps1, …
```

Expected size: roughly 150–250 MB zipped, 400–500 MB unpacked.

### 3. On the TV PC

```
C:\TVOS\versions\<N>\        unpacked versions: the running one, the previous one, and a new one being prepared
C:\TVOS\current              junction (folder link) to the running version
C:\TVOS\service\TvosWatchdog.exe    the service, outside the versions, so a switch never touches it while it runs
C:\TVOS\downloads\           zips being downloaded
C:\ProgramData\TVOS\         data as today, plus update\ (state, history)
```

The logon task, the desktop shortcuts (Start TV, Stop TV) and the service all point at `C:\TVOS\current\…`, so they never change when the version changes.

### 4. First install (`Install TV OS.cmd`, Bas on site)

1. Asks for admin rights once (UAC), then unblocks the downloaded files (otherwise Windows marks them as "from the internet").
2. Copies the package to `C:\TVOS\versions\<N>`, makes the `current` link and copies the service exe.
3. **Installs every dependency except Steam** (Bas's decision): the programs TV OS calls and the apps its tiles open. The list lives in the package (`scripts/deps.json`) and is installed by `scripts/ensure-deps.ps1`. Anything already there is skipped.
   - Tools: mpv, FFmpeg, yt-dlp, scrcpy (brings adb), Tailscale.
   - Apps: Stremio 5, Spotify, Firefox (its YouTube sign-in feeds the recommendations), TeamViewer, Moonlight.
   - Winget first. Where winget doesn't have the right version (Stremio 5), the official download.
   - **Spotify refuses to install with admin rights.** The script installs it as the signed-in user without elevation.
   - Not installed: Steam and Wallpaper Engine (a Steam app). Bas installs those himself where wanted. Node and Git are no longer needed, since the package has its own Node.
   - **Every update runs `ensure-deps.ps1` too** (after the switch, in the background). So a release that needs a new program installs it on every TV by itself. A dependency that fails to install doesn't fail the update; it shows under Advanced Settings → Health.
4. Applies the Windows settings TV OS itself needs: no toasts over video, Game Bar off (it grabs the controller's Guide button), screen and sleep timers to never, screen saver off, taskbar auto-hide. **Everything else about Windows is Bas's** (section 10).
5. Shows the network ports by number and asks which one goes to the panel, then gives it 10.0.0.1/24. Can be skipped.
6. Firewall: allow TV OS's ports (TCP 8420, plus the UDP port Phone mirror's network search uses) **by port, not by program**. A rule per program would ask again after every update, because each version has its own `node.exe` path.
7. Registers the logon task and the service, makes the shortcuts, starts TV OS. At the end it prints what stays manual: auto sign-in, BIOS, router reservation, app sign-ins.
8. **Upgrade mode:** when TV OS is already on the PC (the Dell, or a second run), steps 3–5 only run where something is missing. The old install is replaced, and the data stays (see "Moving the Dell over").

`scripts\uninstall.ps1` removes the task, service, shortcuts, firewall rules and `C:\TVOS`. It leaves the data.

### 5. Checking and preparing (agent: new `UpdateService`)

- Off in development mode (the laptop). There the settings show "development mode".
- Checks 2 minutes after start, then every hour, and whenever someone presses **Check for updates**.
- Asks GitHub for the latest release. When it is newer than the installed version, it gets the list of commits between the installed commit and the new one, using GitHub's compare call. If that fails, it falls back to `release.json`'s list. So a TV that missed several releases shows everything it missed.
- **Prepares before asking:**
  - downloads the zip in the background (retries on failure, keeps a partial download);
  - checks the hash;
  - unpacks it to `versions\<N>`;
  - test-starts the new agent with `--self-test`, which loads every module including the native ones and exits without opening ports.
  
  Only a version that passed all of this is offered. A broken download is never installed.
- **No staged rollout (Bas's decision):** every TV, the Dell and every friend's, offers a release as soon as it finds it, within the hour.

### 6. Asking (TV popup)

The popup appears when an update is ready **and** the TV screen is in front and idle: on a tab, not in Stremio, YouTube, a game, Decor or Now Playing. It reuses the "busy" checks of the weekly restart.

```
┌────────────────────────────────────────────────┐
│  Update available · Version 24                 │
│                                                │
│  What's new                                    │
│  • Screen-off pause uses the plugged-in or…    │
│    Windows keeps separate screen-off times…    │
│  • Gaming tab: box art loads faster            │
│                                                │
│  The TV restarts once, about a minute.         │
│                                                │
│        [ Update now ]      [ Later ]           │
└────────────────────────────────────────────────┘
```

- What's new: one item per commit, newest first. The subject is the headline and the body is smaller text below it. Trailers (Co-Authored-By) are left out. Scrolls with the D-pad.
- Works with remote, controller, mouse and the phone remote, like every other overlay (focus layer).
- **Later:** asks again the next day.
- **So that updates always arrive (Bas's call to keep):** an update that has waited 3 days installs itself the next night between 03:00 and 05:00, when the TV is off and nothing plays. The TV then shows "Updated to version 24" with what's new the next time it's used. It can be switched off in Advanced Settings → Updates.
- After every successful update, the TV shows an "Updated to version N" card with what's new once.

### 7. Installing (apply, with automatic way back)

**Update now** (or the night install):

1. The TV shows "Updating to version 24…" full screen.
2. The agent writes `update\pending.json` (from, to, time) and copies the json settings to `backups\before-update-<N>`.
3. It starts `apply-update.mjs` of the **running** version, detached. This step uses the version that is known to work on this PC.
4. The applier:
   - sets the existing `stopped` flag (the supervisor stops the agent and TV screen; the service stays out of the way) and waits until port 8420 is free;
   - points `current` at the new version, and replaces the service exe if it changed (stop, copy, start);
   - clears the flag and runs the logon task, the same as Start TV.
5. **Trial:** the new agent must answer `/api/health` and the TV screen must connect within 3 minutes.
   - **Success:** history entry, "Updated" card, old versions removed except the previous one.
   - **Failure:** stop, point `current` back, restore the settings backup, start the old version. The history shows "Update to version 24 failed, still on 23" with the log. That version is **never retried by itself**. A newer release, or **Try again** in Advanced Settings, does.
6. **Power cut or crash during the update:** the watchdog service is the safety net, since it never changes during an update. If `pending.json` is older than 10 minutes and TV OS isn't healthy (or the `stopped` flag was left behind), it points `current` back, starts the task and records the failure. A new agent that finds `pending.json` for its own version and stays healthy for 2 minutes completes the update itself.

**The safety layers, in short:** tests on GitHub → checks and a test start on the TV before asking → a trial after switching → the previous version kept on disk (going back takes seconds, no internet needed) → the service as the last rescue → a failed version is never forced again.

### 8. Settings

- **TV Settings → Updates:** "Version 23 · up to date (checked 14:05)", **Check for updates**, **Install version 24** when one is ready, and the last what's new.
- **Advanced Settings → Updates (new section):**
  - version, commit, build date, status, last check (or why it failed: "no internet");
  - **Check now**, **Install**, **Try again**;
  - history (from → to, OK or failed, when);
  - the switch "Install by itself after 3 days".
- **Phone → More:** the version line, plus "Version 24 is ready — Install on the TV" for owners.
- The version comes from `version.json`. The hardcoded `0.1.0` in the agent, shell and state defaults goes away. In development the version shows as "dev" plus the commit.

### 9. Working on it (Bas + Claude on the laptop)

Nothing changes in the dev loop (`dev.cmd`, Start TV on the laptop). Pushing to `main` publishes: GitHub builds in roughly 10 minutes, and every TV asks within the hour. A new `CLAUDE.md` in the repository records the rules for future sessions:
- pushing `main` ships to every TV;
- commit messages are shown to friends;
- nothing secret goes in the repository.

### 10. How a shipped TV PC behaves (added 2026-12-01)

**Always awake until someone turns the TV off.**
- On an installed TV PC, the agent keeps Windows from turning off the screen or sleeping (`SetThreadExecutionState` with `ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED`) for as long as the TV is on.
- It lets go only when someone turns the TV off (phone, remote, schedule). "PC when TV is off = Sleep" keeps working.
- The installer also sets "turn off display" and "sleep" to never, on mains and battery, and turns the screen saver off.
- The "pause background videos when the screens go off" logic (`SystemService.checkScreensIdle`, made for the OLED dev laptop) only runs in development mode.

**Restart buttons.**
- Advanced Settings → Health already has **Restart PC…** (15 s countdown, with Cancel).
- New: TV Settings and the phone's More tab (owners only) get two buttons, each asking for confirmation:
  - **Restart TV OS** restarts only the TV software (about 20 s);
  - **Restart PC** is a full Windows restart (about 1–2 minutes).

**Windows itself is Bas's (decided 2026-12-02).** Bas prepares Windows on every box himself: the edition, Windows Update, the account and auto sign-in, drivers, the BIOS. TV OS never touches Windows Update, and the installer no longer sets update hours. The installer only changes the Windows settings TV OS needs to work (section 4, step 4).

## Moving the Dell over (once, from a USB stick)

Bas asked for this explicitly: his OptiPlex already runs TV OS with every tool, sign-in and integration set up. One package, carried over on a USB stick or SSD, copied to the disk and run once, must switch it to GitHub updates **without touching anything else**.

- **The package is the normal release zip.** Either `npm run package` on the laptop, or `TVOS-<N>.zip` from the Releases page. Bas copies it to the Dell (for example `C:\TVOS-update\`), unzips it and double-clicks `Install TV OS.cmd`.
- **The installer sees an existing TV OS** (the `\TVOS\Supervisor` task, a git copy in `C:\TVOS`, or data in `C:\ProgramData\TVOS`) and runs in **upgrade mode**:
  - It skips the tool installs, the Windows tweaks and the panel-port question, because the Dell already has them. They only run when missing, for example when the panel port has no 10.0.0.1 yet.
  - It stops TV OS, removes the old task and service and renames `C:\TVOS` to `C:\TVOS-old-git`. **Nothing is deleted.**
  - It installs the new layout, the task, the service, the shortcuts and the firewall rules, then starts TV OS.
  - `C:\ProgramData\TVOS` (settings, sign-ins, paired phones, decor, gaming library, art) stays as it is. The new version reads it as before.
- **Code changes made on the Dell itself:** if the old git copy has uncommitted changes, or commits that aren't in the package, the installer says so at the end. They are kept in `C:\TVOS-old-git`, and Bas or Claude brings them to GitHub later. Nothing is lost either way.
  - The history was rewritten once before the first upload, to hide Bas's email address. Commit ids therefore differ from the Dell's copy. The package carries the list of old commit ids (`scripts/pre-github-commits.txt`), so the installer can tell which of the Dell's commits are already known.
- From then on the Dell receives every release from GitHub, like every other TV.
- **Check:** TV OS starts, Integrations are still connected, the phone still works, and **Check for updates** in TV Settings says "up to date". The first real test is the next small push to `main`. After a week without trouble, Bas deletes `C:\TVOS-old-git`.

The same upgrade mode protects a friend's TV if the installer is ever run twice.

## Decided by Bas

- Same PH55 panel everywhere; no plain-TV mode.
- One `main` branch, the same updates for every TV, the Dell included. No per-friend branches.
- Public repository `BluEngineer/TV-Media-System`.
- Check every hour, plus a button in the settings.
- A popup asks before updating and shows the commit messages.
- The most reliable option: ready-made packages (approach 2).
- No staged rollout: every TV gets every update right away ("my friends will suffer from my bugs just as much as me").
- The OptiPlex is switched over once, with the package from a USB stick, keeping all its tools, sign-ins and settings.
- Shipped TV PCs never turn the screen off or sleep on their own, only when someone turns the TV off.
- Restart buttons: see section 10.
- Public commit history uses GitHub's private address (`36230933+BluEngineer@users.noreply.github.com`) instead of Bas's email.
- Bas sets up Windows itself on each box, Windows Update included. The installer installs TV OS and **all its dependencies except Steam**, and every update keeps them complete.
- Design approved ("let's build", 2026-12-02).

## Claude's calls (Bas can overrule any)

- Build number versions ("Version 24"), shown everywhere.
- After 3 days of "Later", the update installs itself at night when the TV is off.
- The package carries its own Node runtime; Node and Git are no longer installed on TVs.
- Install root `C:\TVOS` with versions and a `current` link; data stays in ProgramData.
- The running (old) version's applier performs the switch; the service is the backstop.
- Firewall rules by port, not by program.
- The settings files are backed up before each update and restored on rollback.
- Docs-only commits don't make a release.

## Left to the builder

- Exactly which `node_modules` are pruned (dev dependencies out, non-Windows koffi and sharp binaries out, Electron kept).
- Finding everything that writes into the code folder at runtime (helper compile, icons, …) and moving it to ProgramData, since versions are read-only in practice.
- How the agent knows its install root (from `version.json` with `"packaged": true`, two folders above the version) and the GitHub repository name (config `updates.repo`, default `BluEngineer/TV-Media-System`).
- Exact timings (trial length, retry back-off) and handling GitHub's rate limit (wait for the reset; show it in settings).
- Which ports and protocols need firewall rules (check every listener: HTTP 8420, mDNS for Phone mirror, …).
- Tests:
  - unit tests for version comparison, commit-list assembly, the update state machine and the "is the TV idle" rule;
  - an end-to-end dry run on the laptop against a local fake "GitHub" (a small HTTP server serving `release.json` and a zip; `TVOS_UPDATE_URL` points the agent at it), covering a good update, a broken one (rollback) and a killed applier (service rescue);
  - then a real release to the Dell.

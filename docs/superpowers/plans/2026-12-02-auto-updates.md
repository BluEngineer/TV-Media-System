# Install package and automatic updates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every TV OS PC installs from one zip (`Install TV OS.cmd`, all dependencies except Steam) and then updates itself from GitHub releases: an hourly check, a popup with Bas's commit messages, and an automatic way back when an update fails.

**Architecture:**
- **GitHub Actions** builds, tests and packages every push to `main` as release `v<N>`.
- **The agent's new `UpdateService`** checks GitHub and prepares the new version next to the running one (download, hash check, unpack, self-test), then asks on the TV.
- **A detached applier** (`packages/watchdog/src/apply-update.ts`, run from the old version) switches the `C:\TVOS\current` junction, trials the new version and rolls back on failure.
- **The `TvosWatchdog` service** rescues an update that was left half-done.

**Tech Stack:** Node 24 (TypeScript, esbuild, node:test via tsx), Fastify/ws agent, Svelte 5 UIs, Electron 44, Windows PowerShell 5.1, C# (.NET Framework csc), GitHub Actions on `windows-latest`, `tar.exe` (bsdtar) for zip.

**Spec:** `docs/superpowers/specs/2026-12-01-auto-updates-design.md`

## Global Constraints

- Repository: `BluEngineer/TV-Media-System`, public. Single branch `main`. Release tags are `v<N>`, where N = `github.run_number`, an integer that only goes up.
- Install root: `C:\TVOS` with `versions\<N>`, `current` (junction), `service\TvosWatchdog.exe`, `downloads\`. Data stays in `C:\ProgramData\TVOS` (`TVOS_DATA_DIR` overrides). Update files go in `<data>\update\`.
- The package carries its own Node (`node\node.exe`). TVs need no Node and no Git.
- Checks: first 2 minutes after start, then every 60 minutes, and on demand. "Later" snoozes for 20 hours. Auto-install: the update has been ready for ≥ 3 days, local time 03:00–05:00, and nothing is busy (`Scheduler.busyReason()` is null).
- Trial after switching: `/api/health` must answer with `ok: true` and `shellConnected: true` within 180 s, or the applier rolls back. The service rescues when `pending.json` is older than 10 minutes.
- Every TV gets every release right away; there is no staged rollout.
- Updates are off in development mode (`version.json` missing or `packaged: false`).
- Firewall: inbound TCP 8420 from `LocalSubnet` on every profile, plus an allow rule per version's `node.exe`.
- The installer installs everything in `scripts/deps.json` except Steam and Wallpaper Engine. Spotify is installed without elevation. Windows Update is never touched.
- Shipped TVs keep the screen and system awake (`ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED`) unless `s.panel.power === 'off'`.
- Commit messages are shown to friends: plain language, a subject line, then a short body. Git identity comes from the repo config (`Bas <36230933+BluEngineer@users.noreply.github.com>`), and every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Windows PowerShell 5.1: no `&&`, call `npm.cmd`, and wrap native commands so stderr isn't fatal under `$ErrorActionPreference='Stop'` (the existing `Native {}` pattern).

## Review Focus

1. **No internet, or GitHub down/rate-limited, at check time.** The TV stays usable. Settings show "Last check failed: …", and the next hourly check retries. Tested in Task 7 (`fetchLatestRelease` errors, 403 rate limit).
2. **A download cut off half-way, or a corrupt zip.** It is never offered and never installed; it's retried next hour. Tested in Task 7 (`downloadVerified` hash mismatch deletes the file).
3. **An update arrives while someone is watching, gaming or in Decor.** No popup until the TV is idle on its own screens; never an install mid-film. Tested in Task 6 (`shouldPrompt` cases).
4. **Power cut or crash in the middle of an update.** The TV comes back on a working version by itself. Tested in Task 9 (rollback when switch or health fails), with the service rescue in Task 10.
5. **The Dell, with an old git install and its own data, runs the installer.** Settings, sign-ins and pairings stay, the old folder is kept, and the Dell's own commits are reported. Tested in Task 11 (`-LayoutOnly` upgrade test keeps the data dir and renames the old root).

---

### Task 1: Version info and packaged mode

**Files:**
- Create: `packages/agent/src/version.ts`
- Modify: `packages/agent/src/paths.ts`, `packages/agent/src/main.ts:47,81`, `packages/agent/src/win/helper.ts:15-19`, `packages/agent/build.mjs`, `packages/shell/src/main/main.ts:15`, `packages/shell/src/tv/App.svelte:50`, `packages/shared/src/state.ts:425`, `Start TV.cmd`, `Stop TV.cmd`
- Test: `packages/agent/test/version.test.ts`

**Interfaces:**
- Produces:
  - `interface VersionInfo { version: number | null; label: string; commit: string | null; date: string | null; packaged: boolean }`
  - `readVersion(root: string): VersionInfo` and `VERSION_INFO: VersionInfo` (for `REPO_ROOT`), from `packages/agent/src/version.ts`.
  - In `paths.ts`: `INSTALL_ROOT: string | null` (two folders above `REPO_ROOT` when packaged, else null) and `dirs.update = <data>/update`.
  - `version.json` format: `{ "version": 24, "commit": "<40-hex>", "date": "<ISO>", "packaged": true }`.

- [ ] **Step 1: Write the failing test** `readVersion`:
  - a temp dir without `version.json` → `{ version: null, label: 'dev', commit: null, date: null, packaged: false }`;
  - with `{"version":24,"commit":"abc","date":"2026-12-02T00:00:00Z","packaged":true}` → `label === '24'`, `packaged === true`;
  - invalid JSON → the dev result.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL (module missing).
- [ ] **Step 3: Implement** `version.ts`, then:
  - add `INSTALL_ROOT` and `dirs.update` to `paths.ts`;
  - `main.ts` sets `s.system.version = VERSION_INFO.label`; the `VERSION` constant goes;
  - `helper.ts`: when `VERSION_INFO.packaged`, never compile, just `return fs.existsSync(exe)`;
  - `build.mjs` compiles `helper/TvosHelper.cs` to `bin/tvos-helper.exe` with the same csc arguments as `helper.ts`, on win32 when csc exists;
  - shell `main.ts` reads `version.json` from `REPO_ROOT` (fallback `'dev'`); `App.svelte` and the `state.ts` default use `'dev'`;
  - `Start TV.cmd` / `Stop TV.cmd` use `"%~dp0node\node.exe"` when it exists, else `node`.
- [ ] **Step 4: Run** `npm.cmd run check` → PASS.
- [ ] **Step 5: Commit** "Version number from version.json; the package brings its own helper and Node".

### Task 2: Agent self-test

**Files:**
- Create: `packages/agent/src/selftest.ts`
- Modify: `packages/agent/src/main.ts` (handle `--self-test` before anything else: no dirs, no ports)
- Test: `packages/agent/test/selftest.test.ts`

**Interfaces:**
- Produces: `runSelfTest(root: string, opts: { packaged: boolean }): Promise<string[]>`. It returns the problems found (empty means OK) and checks:
  - `import('koffi')` and `import('sharp')` load;
  - these exist under `root`: `packages/shell/dist/tv/index.html`, `packages/phone/dist/index.html`, `packages/admin/dist/index.html`, `packages/companion/dist/tvos-companion.mjs`, `packages/shell/dist/main.cjs`, `packages/watchdog/dist/supervisor.js`, `packages/watchdog/dist/apply-update.js`;
  - when packaged: `packages/agent/bin/tvos-helper.exe`, `packages/watchdog/bin/TvosWatchdog.exe`, and `node_modules/electron/dist/electron.exe --version` exits 0 within 30 s.
- CLI: `node packages/agent/dist/agent.js --self-test` prints `self-test ok` and exits 0, or prints one problem per line and exits 1.

- [ ] **Step 1: Write the failing test.** `runSelfTest(<empty temp dir>, { packaged: true })` returns problems that include `'packages/shell/dist/tv/index.html missing'` and `'packages/agent/bin/tvos-helper.exe missing'`. `runSelfTest(<temp dir with all listed files as empty files>, { packaged: false })` returns `[]`.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** `selftest.ts` and the `--self-test` branch at the top of `main()`.
- [ ] **Step 4: Run** `npm.cmd test` → PASS. Then `npm.cmd run build` and `set TVOS_DATA_DIR=%TEMP%\tvos-st` + `node packages/agent/dist/agent.js --self-test` → `self-test ok`.
- [ ] **Step 5: Commit** "Self-test: a new version proves it can start before it is offered".

### Task 3: Release package script

**Files:**
- Create: `scripts/release/package.ts`, `scripts/release/lib.ts`
- Modify: `package.json` (scripts `"package": "node --import tsx scripts/release/package.ts"`; `test` also runs `scripts/test/*.test.ts` and `packages/watchdog/test/*.test.ts`), `.gitignore` (`/release/`)
- Test: `scripts/test/release-lib.test.ts`

**Interfaces:**
- Consumes: `parseCommitMessage` (Task 5; until then use a local copy, replaced in Task 5), `runSelfTest` via the CLI.
- Produces (in `lib.ts`):
  - `collectModules(names: string[], nodeModules: string): string[]`: package folder names, closed over `dependencies` plus the `optionalDependencies` present on disk.
  - `pruneKoffi(dir: string): void`: keeps only `build/koffi/win32_x64`.
  - `commitsSince(ref: string | null): UpdateCommit[]`: git log; without a ref, HEAD only.
  - `previousTag(): string | null`: the newest `v*` tag.
- CLI: `npm run package -- --version <N>` (default 0) writes into `release/`:
  - `TVOS-<N>/`: the package layout from the spec, §2, plus `Install TV OS.cmd`, `Start TV.cmd`, `Stop TV.cmd`, `version.json`, `node/node.exe` (copied from `process.execPath`), `scripts/{tv.mjs,install.ps1,ensure-deps.ps1,uninstall.ps1,deps.json,setup-mdc-nic.ps1,make-shortcuts.ps1,pre-github-commits.txt}`, `packages/shell/{package.json,icon.ico}`;
  - `TVOS-<N>.zip`, made with `tar.exe -a -c -f`;
  - `TVOS-<N>.zip.sha256`, containing `<hex>  TVOS-<N>.zip`;
  - `release.json` as `{ version, commit, date, zip, size, sha256, commits }`;
  - `notes.md`, one `- subject` line per commit with the body indented below.
  - It runs `TVOS-<N>/node/node.exe TVOS-<N>/packages/agent/dist/agent.js --self-test` (with `TVOS_DATA_DIR` set to a temp dir) and exits 1 on any problem.

- [ ] **Step 1: Write the failing test.** Fake `node_modules` with `a → b`, `b → (optional) c` (present) and `d` (missing): `collectModules(['a'])` deep-equals `['a','b','c']` (sorted). `pruneKoffi` on a fake tree leaves only `build/koffi/win32_x64`.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** `lib.ts` and `package.ts`. Runtime modules are `collectModules(['koffi','sharp','electron'])`. Agent, supervisor, applier, shell main and companion are esbuild bundles, so nothing else is needed. The self-test proves it.
- [ ] **Step 4: Run** `npm.cmd test`, then `npm.cmd run build` and `npm.cmd run package -- --version 0`. Expected: `release/TVOS-0.zip` exists (about 150–250 MB) and the self-test line says `self-test ok`.
- [ ] **Step 5: Commit** "Release package: one zip with everything a TV needs".

### Task 4: GitHub release workflow and repo rules

**Files:**
- Create: `.github/workflows/release.yml`, `.node-version` (`24`), `CLAUDE.md`

**Interfaces:**
- Workflow triggers: `push` to `main` with `paths-ignore: ['**/*.md', 'docs/**']`, and `workflow_dispatch`. `permissions: contents: write`, `concurrency: release`.
- One job on `windows-latest`, running these steps:
  1. checkout (`fetch-depth: 0`, tags);
  2. setup-node (`node-version-file: .node-version`, npm cache);
  3. `npm ci`;
  4. `node node_modules/electron/install.js`;
  5. `npm run check`;
  6. `npm run build`;
  7. `npm run package -- --version ${{ github.run_number }}`;
  8. `gh release create v${{ github.run_number }} release/TVOS-*.zip release/TVOS-*.zip.sha256 release/release.json --title "Version ${{ github.run_number }}" --notes-file release/notes.md --target ${{ github.sha }}`, with `GH_TOKEN: ${{ github.token }}`.
- `CLAUDE.md` says:
  - pushing `main` ships to every TV within the hour;
  - commit messages are what friends read;
  - never commit secrets;
  - run `npm.cmd run check` before pushing;
  - the PowerShell 5.1 gotchas;
  - where the spec and this plan live.

- [ ] **Step 1: Write** the three files.
- [ ] **Step 2: Verify** with `npx --yes yaml-lint .github/workflows/release.yml` (or `node -e "require('yaml')"` if available), or review it by eye against the step list above. The real proof is Task 15.
- [ ] **Step 3: Commit** "Publish a tested release on every push to main".

### Task 5: Shared update types, protocol and config

**Files:**
- Create: `packages/shared/src/update.ts` (export it from `packages/shared/src/index.ts`)
- Modify: `packages/shared/src/state.ts` (`TvState.update: UpdateState`, `initialState()`), `packages/shared/src/protocol.ts`, `packages/agent/src/config/schema.ts` (`Config.updates`), `packages/agent/src/config/backups.ts:51` (label `'pre-update'`)
- Test: `packages/shared/test/shared.test.ts`

**Interfaces:**
- Produces, in `update.ts`:
  - `interface UpdateCommit { sha: string; subject: string; body: string; date: string }`
  - `interface UpdateResult { from: number | null; to: number; ok: boolean; at: number; error?: string }`
  - `type UpdatePhase = 'off' | 'idle' | 'checking' | 'downloading' | 'preparing' | 'ready' | 'installing' | 'error'`
  - `interface UpdateState { phase: UpdatePhase; installed: { version: number | null; label: string; commit: string | null; date: string | null }; available: { version: number; date: string; commits: UpdateCommit[]; sizeBytes: number } | null; progress: number | null; lastCheck: number | null; lastError: string | null; prompt: boolean; autoInstall: boolean; justUpdated: { from: number | null; to: number; commits: UpdateCommit[] } | null; failed: UpdateResult | null; history: UpdateResult[] }`
  - `interface PendingUpdate { root: string; from: number; to: number; startedAt: number; backupId: string | null; commits: UpdateCommit[] }`
  - `emptyUpdate(): UpdateState` (phase `'off'`)
  - `parseCommitMessage(msg: string): { subject: string; body: string }`: the first line is the subject; the body is the rest, trimmed, without trailing `Key: value` trailer lines such as `Co-Authored-By:`.
  - `parseTag(tag: string): number | null`: `'v24'` gives 24; anything else gives null.
- Protocol `ClientMessage` gains:
  - `{ t: 'update.check' | 'update.install' | 'update.later' | 'update.retry' | 'update.seen'; id?: number }`
  - `{ t: 'system.restart'; target: 'pc' | 'tvos'; id?: number }`
  
  These stay out of `GUEST_ALLOWED`, so only the owner and the shell can send them.
- `Config.updates: { repo: string; autoInstall: boolean }`, default `{ repo: 'BluEngineer/TV-Media-System', autoInstall: true }`.

- [ ] **Step 1: Write failing tests**:
  - `parseCommitMessage('Fix sound\n\nThe TV speakers stayed muted.\n\nCo-Authored-By: Claude <x@y>')` deep-equals `{ subject: 'Fix sound', body: 'The TV speakers stayed muted.' }`;
  - `parseCommitMessage('One line')` gives the body `''`;
  - `parseTag('v24') === 24`, `parseTag('24') === null`, `parseTag('v2x') === null`.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** the types and functions. Replace Task 3's local copy with the import.
- [ ] **Step 4: Run** `npm.cmd run check` → PASS.
- [ ] **Step 5: Commit** "Update state, messages and settings".

### Task 6: Update decisions (pure logic)

**Files:**
- Create: `packages/agent/src/services/update/logic.ts`
- Modify: `packages/agent/src/services/scheduler.ts:44` (rename the private `busy()` to public `busyReason(): string | null`; callers updated)
- Test: `packages/agent/test/update-logic.test.ts`

**Interfaces:**
- Produces:
  - `LATER_MS = 20 * 3600_000`, `AUTO_INSTALL_AFTER_MS = 3 * 24 * 3600_000`, `CHECK_EVERY_MS = 3600_000`, `FIRST_CHECK_MS = 120_000`
  - `shouldPrompt(s: TvState, now: number, snoozedUntil: number | null): boolean`. True only when all of these hold:
    - `s.update.phase === 'ready'` and not snoozed;
    - `s.shell.connected` and `s.foreground.launcher`, with no `s.shell.childWindow`;
    - not `s.decor.active`, and `s.shell.screen !== 'nowplaying'`;
    - no `s.player.active && !s.player.paused`;
    - `s.gaming.running.length === 0` and no `s.gaming.launch`;
    - `s.panel.power !== 'off'`.
  - `nightInstallDue(now: Date, readySince: number | null, autoInstall: boolean, busy: string | null): boolean`
  - `isBad(version: number, history: UpdateResult[], retried: number[]): boolean`
  - `readHistory(file: string): UpdateResult[]`: JSON lines, newest last; it skips bad lines and returns the last 20.

- [ ] **Step 1: Write failing tests** from `initialState()` with the phase set to `'ready'`, launcher in front and shell connected:
  - `shouldPrompt` is true;
  - each blocker on its own makes it false: snoozed until later, decor active, screen `'nowplaying'`, video playing, game running, panel power `'off'`, child window `'youtube'`.
  - `nightInstallDue`:
    - ready 3 days ago at 03:30 with nothing busy → true;
    - at 02:59 → false;
    - ready 2 days ago → false;
    - busy `'TV is on'` → false;
    - `autoInstall` false → false.
  - `isBad(24, [{to:24, ok:false,…}], [])` is true, and false with `retried [24]`.
  - `readHistory` on a file with one bad line keeps the good ones.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** the functions and the scheduler rename.
- [ ] **Step 4: Run** `npm.cmd test` → PASS.
- [ ] **Step 5: Commit** "When to ask about an update, and when to install it by itself".

### Task 7: GitHub client, download and preparation

**Files:**
- Create: `packages/agent/src/services/update/github.ts`, `packages/agent/src/services/update/prepare.ts`
- Test: `packages/agent/test/update-github.test.ts`, `packages/agent/test/update-prepare.test.ts`

**Interfaces:**
- Produces in `github.ts`:
  - `API_BASE = process.env.TVOS_UPDATE_API ?? 'https://api.github.com'`
  - `interface ReleaseInfo { version: number; tag: string; publishedAt: string; zipUrl: string; zipName: string; sizeBytes: number; shaUrl: string; manifestUrl: string | null }`
  - `fetchLatestRelease(repo: string, api?: string): Promise<ReleaseInfo | null>`: GET `/repos/{repo}/releases/latest` with `User-Agent: TV-OS-updater` and `Accept: application/vnd.github+json`. A 404 gives null. A 403 with `x-ratelimit-remaining: 0` throws `Error('GitHub is busy (rate limit); trying again after HH:MM')`. A missing zip or sha asset throws.
  - `fetchCommitsBetween(repo: string, from: string, to: string, api?: string): Promise<UpdateCommit[]>`: GET `/repos/{repo}/compare/{from}...{to}`, returned newest first.
  - `fetchText(url: string): Promise<string>`
- Produces in `prepare.ts`:
  - `downloadVerified(url: string, dest: string, sha256: string, onProgress?: (fraction: number) => void): Promise<void>`: streams to `dest + '.part'`, checks the hash, then renames. On a mismatch it deletes the part file and throws `Error('Download damaged (checksum mismatch)')`.
  - `extractZip(zip: string, destDir: string): Promise<void>`: `tar.exe -xf zip -C destDir`.
  - `prepareVersion(installRoot: string, rel: ReleaseInfo, sha256: string, onProgress?: (f: number) => void): Promise<string>`: download → extract to `versions/<N>.staging` → move the inner `TVOS-<N>` folder to `versions/<N>` → self-test with that version's node (60 s, temp `TVOS_DATA_DIR`) → returns `versions/<N>`. It does nothing if `versions/<N>` already passed (marker file `.ready`), and removes the staging folder on any failure.

- [ ] **Step 1: Write failing tests** against a local `node:http` server:
  - a latest-release JSON with tag `v24` and assets `TVOS-24.zip`, `TVOS-24.zip.sha256` and `release.json` parses to a `ReleaseInfo` with version 24;
  - a 404 gives null;
  - a 403 with `x-ratelimit-remaining: 0` rejects with `/rate limit/`;
  - the compare JSON gives commits with subject and body parsed.
  - `downloadVerified` succeeds with the right hash; a wrong hash rejects and leaves no file behind.
  - `extractZip` of a zip made with `tar.exe -a -c -f` round-trips one file (win32 only; `test.skip` elsewhere).
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** both modules with `fetch`, `node:crypto` and `node:child_process`.
- [ ] **Step 4: Run** `npm.cmd test` → PASS.
- [ ] **Step 5: Commit** "Fetch, verify and test-start a new version before offering it".

### Task 8: UpdateService

**Files:**
- Create: `packages/agent/src/services/update/service.ts`
- Modify: `packages/agent/src/ctx.ts` (`update: UpdateService`), `packages/agent/src/main.ts` (construct, `step('update', …)`, stop list), `packages/agent/src/server/commands.ts` (cases `update.*`, `system.restart`)
- Test: `packages/agent/test/update-service.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7, `ctx.scheduler.busyReason()`, `ctx.backups.create('pre-update')`, `VERSION_INFO`, `INSTALL_ROOT`, `dirs.update`.
- Produces: `class UpdateService { constructor(ctx: Ctx); start(): void; stop(): void; check(manual: boolean): Promise<void>; install(reason: 'user' | 'night'): Promise<void>; later(): void; retry(): Promise<void>; seen(): void }`
- Store `updates.json` (JsonStore): `{ snoozedUntil: number | null; readySince: number | null; offer: { version: number; commits: UpdateCommit[] } | null; retried: number[]; seenVersion: number | null }`
- Files:
  - `<data>/update/pending.json` (`PendingUpdate`), written by `install()`;
  - `<data>/update/history.jsonl`, appended by the applier and the service, read here.
- Behaviour:
  - Not packaged: phase `'off'`, and `check()` sets `lastError = 'Updates are off in development mode'`.
  - Packaged, checking: `fetchLatestRelease`. If it isn't newer, or `isBad` → idle. Otherwise the commits come from `fetchCommitsBetween(installed.commit, rel commit)`, falling back to `release.json`'s commits. Then `prepareVersion` runs with `phase` going `downloading` → `preparing` → `ready`. It sets `readySince` and `offer`.
  - Prompting: re-evaluate `shouldPrompt` on hub changes (throttled to 1 s) into `s.update.prompt`.
  - Every minute: `nightInstallDue` → `install('night')`.
  - `install()`:
    - backs up the settings;
    - writes `pending.json`;
    - sets phase `'installing'`;
    - after 1.5 s, spawns `<REPO_ROOT>/node/node.exe <REPO_ROOT>/packages/watchdog/dist/apply-update.js --root <INSTALL_ROOT> --data <DATA_DIR>`, detached and hidden, with output appended to `<data>/logs/apply-update.log`.
  - On start:
    - the last history entry for this version is OK and `seenVersion` differs → `justUpdated` (commits from `offer`);
    - the last entry failed and nobody has seen it → `failed`;
    - `pending.json` names this version, is more than 5 minutes old, and the shell has been connected for 2 minutes → append `{ok:true}` to the history and delete `pending.json` (the applier died after a good switch).
  - Dev only, with `TVOS_FAKE_UPDATE=1`: presents a fake ready version 999 with two commits so the UIs can be checked. `install()` then only logs.
  - Health: on start, and every hour, it reads `<data>/update/deps-status.json` and calls `ctx.health.raise('dep-<id>', 'warn', 'updates', 'Not installed: <name> (<reason>)')` for each failed entry, and `ctx.health.resolve('dep-<id>')` for each OK one.
- Commands:
  - `update.check` → `check(true)`; `update.install` → `install('user')`; `update.later` → `later()`; `update.retry` → `retry()`; `update.seen` → `seen()`;
  - `system.restart` → `ctx.system.restart('requested from the TV or phone', 15)` or `ctx.system.restartTvos()` (Task 12).

- [ ] **Step 1: Write failing tests** with a temp data dir and a minimal fake ctx (hub, a config store, scheduler stub):
  - not packaged → phase `'off'`;
  - `later()` sets `snoozedUntil` about now + 20 h, and the prompt goes false;
  - a history file with OK `to = VERSION_INFO.version` and `seenVersion: null` → `justUpdated` is set, and after `seen()` it is null;
  - `install()` writes a `pending.json` whose `from`, `to` and `commits` match the offer. Inject the spawn so the test doesn't start a process: the constructor takes an optional `spawnApplier?: (args: string[]) => void`.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** the service and the wiring.
- [ ] **Step 4: Run** `npm.cmd run check` → PASS. Then `dev.cmd` with `TVOS_FAKE_UPDATE=1` → `node .data/test-fixtures/state.mjs update` shows phase `ready`, version 999.
- [ ] **Step 5: Commit** "Check GitHub every hour and prepare updates in the background".

### Task 9: Applier and install layout

**Files:**
- Create: `packages/watchdog/src/layout.ts`, `packages/watchdog/src/apply-update.ts`
- Modify: `packages/watchdog/build.mjs` (second entry, `dist/apply-update.js`)
- Test: `packages/watchdog/test/layout.test.ts`, `packages/watchdog/test/apply.test.ts`

**Interfaces:**
- Produces in `layout.ts`:
  - `versionDir(root: string, v: number): string`
  - `currentVersion(root: string): number | null` (the target of `readlink`)
  - `switchCurrent(root: string, v: number): void`: removes the old junction with `fs.rmdirSync` (never recursive), then `fs.symlinkSync(versionDir, current, 'junction')`
  - `readPending(dataDir: string): PendingUpdate | null`, `clearPending(dataDir: string): void`
  - `appendHistory(dataDir: string, r: UpdateResult): void`
  - `removeOtherVersions(root: string, keep: number[]): void`
- Produces in `apply-update.ts`:
  - `interface ApplyOps { stopTvos(): Promise<void>; switchTo(v: number): void; syncService(v: number): Promise<void>; allowFirewall(v: number): void; startTvos(): void; waitHealthy(timeoutMs: number): Promise<boolean>; restoreSettings(backupId: string | null): void; record(r: UpdateResult): void; cleanup(keep: number[]): void; ensureDeps(): void }`
  - `applyUpdate(p: PendingUpdate, ops: ApplyOps, now?: () => number): Promise<UpdateResult>`:
    1. stop;
    2. switch(to);
    3. syncService(to);
    4. firewall(to);
    5. start;
    6. healthy(180_000) → record OK, cleanup [to, from], ensureDeps;
    7. otherwise (or on any throw in steps 2–6): stop → switch(from) → syncService(from) → restoreSettings → start → record `{ ok: false, error }`.
  - `realOps(root: string, dataDir: string): ApplyOps`:
    - stop: write `<data>/stopped`, then wait ≤ 30 s for port 8420 to free up;
    - start: delete `stopped`, then `schtasks /Run /TN \TVOS\Supervisor`;
    - syncService: compare the sha256 of `versions/<v>/packages/watchdog/bin/TvosWatchdog.exe` with `<root>/service/TvosWatchdog.exe`; if they differ, `sc stop` → copy → `sc start`;
    - firewall: `netsh advfirewall firewall add rule name="TV OS node <v>" dir=in action=allow program="<root>\versions\<v>\node\node.exe" enable=yes profile=any`;
    - ensureDeps: `powershell -ExecutionPolicy Bypass -File versions/<to>/scripts/ensure-deps.ps1 -Quiet`, detached.
  - CLI: `node apply-update.js --root <root> --data <data>` reads `pending.json` and runs `applyUpdate(pending, realOps(...))`.

- [ ] **Step 1: Write failing tests:**
  - layout (win32): temp root with `versions/1/a.txt` and `versions/2/b.txt`; `switchCurrent(root,1)` then `switchCurrent(root,2)` → `currentVersion === 2`, and `versions/1/a.txt` still exists (the old target is never emptied);
  - `appendHistory` called twice → the file has two lines, each parsing (`JSON.parse`) to the result passed in.
  - apply with fake ops recording call names:
    - healthy → the calls are `stop,switch:24,service:24,firewall:24,start,healthy,record:ok,cleanup,deps`;
    - unhealthy → after `healthy` come `stop,switch:23,service:23,restore,start,record:fail`;
    - `switchTo` throwing → rollback, with the recorded error message.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** both modules and the build entry.
- [ ] **Step 4: Run** `npm.cmd test` and `npm.cmd run build:watchdog` → PASS; `packages/watchdog/dist/apply-update.js` exists.
- [ ] **Step 5: Commit** "Switch versions safely and go back when the new one doesn't start".

### Task 10: Watchdog service rescue

**Files:**
- Modify: `packages/watchdog/service/TvosWatchdog.cs`

**Interfaces:**
- Consumes the `pending.json` fields `root`, `from`, `to` (read with a small regex, no JSON library) and the JSON-lines format of `history.jsonl`.
- Behaviour, first thing in `Check()`, before the `stopped` early return: if `<data>\update\pending.json` was last written more than 10 minutes ago:
  1. `cmd /c rmdir "<root>\current"` then `mklink /J "<root>\current" "<root>\versions\<from>"`;
  2. delete `stopped` and `pending.json`;
  3. append `{"from":<to>,"to":<from>,"ok":false,"at":<ms>,"error":"rescued by the watchdog service"}` to `history.jsonl`;
  4. run the logon task;
  5. log every step.

- [ ] **Step 1: Implement** `RescueStuckUpdate()` and call it.
- [ ] **Step 2: Verify** with `npm.cmd run build:watchdog` → "built bin/TvosWatchdog.exe" and no csc errors.
- [ ] **Step 3: Commit** "Watchdog rescues a TV whose update was cut off half-way".

### Task 11: Installer, dependencies and uninstaller

**Files:**
- Create: `Install TV OS.cmd`, `scripts/install.ps1`, `scripts/deps.json`, `scripts/ensure-deps.ps1`, `scripts/uninstall.ps1`
- Modify: `scripts/make-shortcuts.ps1` (param `-Root`; targets `<Root>\Start TV.cmd`)
- Delete: `scripts/setup-media-pc.ps1`, `scripts/install-autostart.ps1`, `scripts/install-service.ps1`, `scripts/shell-launch.vbs` (all replaced by `install.ps1`)
- Test: `scripts/test/install.test.ts`

**Interfaces:**
- `Install TV OS.cmd` self-elevates (`powershell Start-Process -Verb RunAs`), runs `scripts\install.ps1` from its own folder, then pauses.
- `install.ps1` parameters: `[string]$Root = 'C:\TVOS'`, `[string]$DataDir = "$env:ProgramData\TVOS"`, `[switch]$SkipDeps`, `[switch]$SkipWindows`, `[switch]$NoStart`, `[switch]$LayoutOnly` (test hook: only steps 2, 4 and 5 below, no admin check).
- `install.ps1` steps:
  1. **Upgrade mode** when the `\TVOS\Supervisor` task exists, `$Root` exists, or `$DataDir\config.json` exists. In that case:
     - stop TV OS (`stopped` flag, wait for port 8420), `sc stop/delete TvosWatchdog`, unregister the task;
     - kill `node.exe`/`electron.exe` running from `$Root`.
  2. If `$Root\.git` exists:
     - list `git status --porcelain` and the commits not in `scripts\pre-github-commits.txt`;
     - rename `$Root` to `$Root-old-git` (add `-<stamp>` if that name is taken);
     - remember the report for the summary.
  3. robocopy the package to `$Root\versions\<N>`, then `Unblock-File` recursively.
  4. junction `$Root\current`, copy the service exe to `$Root\service\`.
  5. `$DataDir` is created if missing and never overwritten.
  6. Dependencies: `ensure-deps.ps1` unless `-SkipDeps`.
  7. Windows settings TV OS needs, unless `-SkipWindows`:
     - toasts off; Game Bar off;
     - `powercfg /change monitor-timeout-ac 0`, `monitor-timeout-dc 0`, `standby-timeout-ac 0`, `standby-timeout-dc 0`, `hibernate-timeout-ac 0`;
     - screen saver off; taskbar auto-hide.
  8. Panel port: if no adapter has 10.0.0.1, list the adapters numbered and ask for one (Enter skips), then `setup-mdc-nic.ps1`.
  9. Firewall:
     - `New-NetFirewallRule -DisplayName 'TV OS (port 8420)' -Direction Inbound -Protocol TCP -LocalPort 8420 -RemoteAddress LocalSubnet -Profile Any -Action Allow`, replacing any existing rule;
     - plus the node rule for version N.
  10. Logon task `\TVOS\Supervisor`: `$Root\current\node\node.exe "$Root\current\packages\watchdog\dist\supervisor.js"`, `-RunLevel Highest`, at logon, with the existing settings.
  11. Service `TvosWatchdog` from `$Root\service\TvosWatchdog.exe`, with the existing failure actions.
  12. `make-shortcuts.ps1 -Root "$Root\current"`.
  13. `tailscale serve --bg 8420`, if Tailscale is signed in.
  14. Unless `-NoStart`: run the task and wait ≤ 90 s for `/api/health`.
  15. Summary: what was installed or skipped, the old-git report, and the manual list (Bas's sign-ins for Stremio, Spotify, Firefox/YouTube, Tailscale and TeamViewer; Steam/Wallpaper Engine if wanted; pairing the phone).
- `deps.json`: `[{ "id": "mpv", "name": "mpv", "winget": "shinchiro.mpv", "check": ["mpv.exe"] }, …]` with optional `"user": true` (install unelevated) and `"url"` (a direct installer when winget lacks the right version). Entries:
  - mpv `shinchiro.mpv`, FFmpeg `Gyan.FFmpeg`, yt-dlp `yt-dlp.yt-dlp`, scrcpy `Genymobile.scrcpy`, Tailscale `tailscale.tailscale`;
  - Firefox `Mozilla.Firefox`, TeamViewer `TeamViewer.TeamViewer`, Moonlight `MoonlightGameStreamingProject.Moonlight`;
  - Spotify `Spotify.Spotify` with `user: true`;
  - Stremio 5: confirm the winget id with `winget search stremio` at build time; else its official download URL, with check path `%LOCALAPPDATA%\Programs\Stremio\stremio-shell-ng.exe`.
  - `check` entries are exe names looked up on PATH, in the WinGet Links/Packages folders and at expanded absolute paths.
- `ensure-deps.ps1 [-Quiet]`:
  - for each entry: check, then `winget install --id <id> --exact --silent --accept-package-agreements --accept-source-agreements --disable-interactivity`, or download+run the `url` installer silently;
  - `user: true` entries run through a one-off scheduled task with `-RunLevel Limited` for the signed-in user (registered, run, waited for ≤ 10 min, unregistered);
  - writes `<data>\update\deps-status.json` as `{ "<id>": "ok" | "installed" | "failed: <reason>" }`.
- `uninstall.ps1 [-Root C:\TVOS]`: stops TV OS and removes the task, service, shortcuts, firewall rules and `$Root`. It keeps `$DataDir`.

- [ ] **Step 1: Write failing tests:**
  - every `scripts/*.ps1` parses with zero errors: spawn `powershell -NoProfile -Command "[System.Management.Automation.Language.Parser]::ParseFile('<f>',[ref]$null,[ref]$e) | Out-Null; $e.Count"` → `0`;
  - every `deps.json` entry has `id`, `name`, `check`, and `winget` or `url`;
  - `install.ps1 -LayoutOnly -Root <tmp>\root -DataDir <tmp>\data`, run from a fake package (temp folder with `version.json` `{version:7,…}`, `scripts\install.ps1` copied in, and `packages\watchdog\bin\TvosWatchdog.exe` as an empty file) → `root\versions\7` exists, `root\current` is a junction to it, and `root\service\TvosWatchdog.exe` exists;
  - running it again with a pre-existing `root\.git` folder and `data\config.json` → `root-old-git` exists and `data\config.json` is unchanged.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement** the scripts and delete the replaced ones.
- [ ] **Step 4: Run** `npm.cmd test` → PASS.
- [ ] **Step 5: Commit** "One installer for a new TV PC or an upgrade, with every program TV OS uses".

### Task 12: Always awake, and restart from TV or phone

**Files:**
- Modify: `packages/agent/src/services/system.ts`
- Test: `packages/agent/test/system-awake.test.ts`

**Interfaces:**
- Produces:
  - `awakeWanted(s: TvState, dev: boolean): boolean` = `!dev && s.panel.power !== 'off'` (exported);
  - `SystemService.restartTvos(): void`: spawns `process.execPath [REPO_ROOT/scripts/tv.mjs, 'restart']`, detached and hidden, so it survives the agent stopping.
- Behaviour:
  - on every hub change where `awakeWanted` flips: `SetThreadExecutionState(0x80000000 | 0x1 | 0x2)` when on, `SetThreadExecutionState(0x80000000)` when off;
  - also applied at `start()`;
  - `checkScreensIdle` and `readScreenOff` only run in DEV.

- [ ] **Step 1: Write failing tests** for `awakeWanted`: power `'on'` and not dev → true; `'unknown'` → true; `'off'` → false; dev → false.
- [ ] **Step 2: Run** `npm.cmd test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm.cmd test` → PASS.
- [ ] **Step 5: Commit** "Shipped TVs never let the screen go off on their own; restart TV OS or the PC from TV and phone".

### Task 13: Update and restart UI (TV, Advanced Settings, phone)

**Files:**
- Create: `packages/shell/src/tv/overlays/UpdateOverlay.svelte`, `packages/admin/src/sections/Updates.svelte`
- Modify: `packages/shell/src/tv/App.svelte` (mount after `PairOverlay`), `packages/shell/src/tv/screens/Settings.svelte` (rows "Updates" and "Restart"; About shows `Version {label}`), `packages/admin/src/App.svelte` (register "Updates"), `packages/phone/src/screens/More.svelte` (owner card)

**Interfaces:**
- Consumes `s.update` (Task 5) and the messages `update.*` and `system.restart`.
- `UpdateOverlay.svelte` props `{ u: UpdateState; client: AgentClient }`, inside a `use:focusLayer` dialog, three modes:
  - `u.prompt`: title `Update available · Version {u.available.version}`, a "What's new" list (subject bold, body muted, scrollable), the note "The TV restarts once, about a minute.", and the buttons **Update now** (`update.install`) and **Later** (`update.later`).
  - `u.phase === 'installing'`: full screen "Updating to version N… The TV restarts in about a minute." No buttons.
  - `u.justUpdated`: "Updated to version N", what's new, and **OK** (`update.seen`).
  - Also `u.failed`: "Update to version N didn't work. Still on version M." and **OK** (`update.seen`).
- TV Settings:
  - row "Updates": a status line ("Version 23 · up to date · checked 14:05" / "Version 24 is ready" / "Last check failed: …" / "Development mode") and the buttons **Check for updates**, **Install version N** (when ready) and **Try again** (when failed);
  - row "Restart": **Restart TV OS** and **Restart PC**. Each needs a second press within 4 s, with its label switching to "Press again to restart".
- `Updates.svelte` (admin): version, commit, build date, status, last check or error; **Check now**, **Install**, **Try again**; a checkbox bound to `config.updates.autoInstall`, labelled "Install by itself after 3 days of Later"; and a history table (when, from → to, OK/failed with the error).
- Phone More (owner only): a card with "TV OS version N", status, **Check for updates**, **Install on the TV** (when ready), and **Restart TV OS** / **Restart PC**, each behind `confirm()`.

- [ ] **Step 1: Implement** the components and rows in the existing styles: `tv-btn` + `focusable` on the TV, `abtn` in admin, `pbtn` on the phone.
- [ ] **Step 2: Verify** `npm.cmd run check` → PASS, and `npm.cmd run build:web`.
- [ ] **Step 3: Verify** visually. Start dev with `TVOS_FAKE_UPDATE=1`, then check in the browser pane:
  - `http://localhost:8420/tv/?as=shell` shows the prompt with two commits, and Later hides it;
  - Settings shows "Version 999 is ready";
  - `/admin/` → Updates shows the status and history;
  - `/?as=owner` → More shows the card.
- [ ] **Step 4: Commit** "Update popup, update settings and restart buttons on TV, phone and Advanced Settings".

### Task 14: Docs

**Files:**
- Create: `docs/INSTALL.md`, Bas's guide:
  - a new friend's box: what Bas prepares in Windows, running the zip, the manual list;
  - the Dell over USB: where to get the zip, upgrade mode, the checks, deleting `C:\TVOS-old-git` after a week;
  - how updates work and what friends see;
  - publishing: push → release → TVs;
  - what to do when an update fails (history, logs, Try again).
- Modify:
  - `README.md`: replace "Production on the OptiPlex" and the setup-script mentions with "Install and updates" pointing to `docs/INSTALL.md`;
  - `docs/NEW-MEDIA-PC.md`: step 4 becomes "run `Install TV OS.cmd`"; drop the `setup-media-pc.ps1` mentions;
  - `SESSION-HANDOFF.md`: a new latest-session section covering the GitHub repo, the release pipeline, the updater and the rules from `CLAUDE.md`.

- [ ] **Step 1: Write** the docs.
- [ ] **Step 2: Verify** `grep -rn "setup-media-pc\|install-autostart\|install-service" README.md docs scripts packages` → no hits outside history sections.
- [ ] **Step 3: Commit** "Install and update guide".

### Task 15: First release

- [ ] **Step 1:** `npm.cmd run check` → PASS. `npm.cmd run build`, then `npm.cmd run package -- --version 0` → `self-test ok`. Note the zip size.
- [ ] **Step 2:** `git push origin main`.
- [ ] **Step 3:** Follow the workflow run with `curl -s https://api.github.com/repos/BluEngineer/TV-Media-System/actions/runs?per_page=1` (status / conclusion), about every 2 minutes. On failure, read the job log via `/actions/runs/<id>/jobs`, fix, commit and push.
- [ ] **Step 4:** Verify the release: `curl -s https://api.github.com/repos/BluEngineer/TV-Media-System/releases/latest` → tag `v<N>` with three assets. Download the `.sha256` and compare it with the zip's hash.
- [ ] **Step 5:** Give Bas the Dell steps from `docs/INSTALL.md`, with the exact download link.

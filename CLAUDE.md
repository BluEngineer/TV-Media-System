# TV OS — rules for Claude sessions

TV OS runs on Bas's own TV PC (the Dell OptiPlex) and on his friends' TV PCs, all with the same Samsung PH55 signage panel. Read `SESSION-HANDOFF.md` (history, Bas's preferences, lessons) and `README.md` first.

## Publishing is shipping

- **Every push to `main` goes to every TV within the hour.** `.github/workflows/release.yml` builds, checks, packages and publishes it as release `v<N>`. Each TV's updater offers it, and the popup shows the commit messages since that TV's version.
- Run `npm.cmd run check` before pushing. Push only when Bas asks.
- Pushes that only change `*.md` or `docs/**` don't make a release. Put `[skip ci]` in the message to push code without releasing it.

## Commit messages are what friends read

- The first line is a short headline in plain language, about what changed for someone watching TV. For example, "Gaming tab: box art loads faster", not "refactor art cache".
- Then a blank line and one to three plain sentences on why or what is different now.
- The git identity is already set in this repo's config (GitHub's private address). Keep the `Co-Authored-By` trailer; the updater leaves trailers out.

## Never in the repository

The repository is public. Keys, tokens, sign-ins, `secrets*.json`, `.data/`, `transport/` and `release/` must never be committed. Secrets live encrypted in `C:\ProgramData\TVOS` on each TV.

## Where things are

- Design: `docs/superpowers/specs/2026-12-01-auto-updates-design.md`. Build plan: `docs/superpowers/plans/2026-12-02-auto-updates.md`. Install guide for Bas: `docs/INSTALL.md`.
- Release package: `npm run build`, then `npm run package -- --version <N>`. The result goes in `release/`.
- Installer: `Install TV OS.cmd` → `scripts/install.ps1`. Programs it installs: `scripts/deps.json`, via `scripts/ensure-deps.ps1`.
- Updater:
  - the agent's `packages/agent/src/services/update/`;
  - the switch and the rollback: `packages/watchdog/src/apply-update.ts`;
  - the last rescue: `packages/watchdog/service/TvosWatchdog.cs`.
- An installed TV runs from `C:\TVOS\current`, a link to `C:\TVOS\versions\<N>`. Its data is in `C:\ProgramData\TVOS`, with update state in its `update\` folder.

## Windows PowerShell 5.1 on these PCs

- There is no `&&`. Call `npm.cmd`, not `npm`.
- Keep `.ps1` files ASCII-only: Windows PowerShell reads a script without a byte-order mark as ANSI.
- Wrap native commands so their stderr isn't fatal under `$ErrorActionPreference = 'Stop'` (the `Native {}` helper in the scripts).

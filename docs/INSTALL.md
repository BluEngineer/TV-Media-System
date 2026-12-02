# Installing TV OS and keeping it up to date

For Bas. This covers a friend's new TV PC, switching your own Dell over once, how updates work, and what to do when something goes wrong.

## How it works

- Every change pushed to `main` on GitHub ([BluEngineer/TV-Media-System](https://github.com/BluEngineer/TV-Media-System)) is built and tested by GitHub, packed into a zip (about 200 MB), and published as a numbered release: Version 1, 2, 3…
- Every TV checks GitHub once an hour. It downloads a new version in the background and tests it. Then it asks on the TV with your commit messages as "what's new".
- If the new version doesn't start, the TV goes back to the old one by itself. The previous version stays on the PC for that.
- The same zip is also the installer for a new PC.

## A friend's new TV PC

**You prepare Windows yourself first:**
- Windows installed, with the account the TV will run under (with admin rights). Auto sign-in, so the TV starts without a password.
- Windows Update the way you want it.
- Internet (Wi-Fi or cable). The panel's own network cable goes into the PC's wired port.
- BIOS:
  - AC Recovery: Power On;
  - Wake on LAN on, if the TV should be able to wake the PC.

**Then:**

1. Download the latest `TVOS-<N>.zip` from the [Releases page](https://github.com/BluEngineer/TV-Media-System/releases/latest), or bring it on a USB stick.
2. Right-click the zip → **Extract All…** (for example to Downloads).
3. In the extracted folder, double-click **Install TV OS.cmd** and answer **Yes** to the admin question.
   - If Windows says "Windows protected your PC", click **More info → Run anyway**. That's because the file came from the internet.
4. The installer:
   - copies TV OS to `C:\TVOS`;
   - installs every program TV OS uses: mpv, FFmpeg, yt-dlp, scrcpy, Tailscale, Stremio 5, Spotify, Firefox, TeamViewer and Moonlight. This takes 10–20 minutes. Programs that are already there are skipped;
   - sets Windows up for a TV: no pop-ups over video, no Game Bar, the screen and the PC never go to sleep by themselves, the taskbar hides;
   - asks which network port the panel cable is in (type its number, or press Enter to skip);
   - sets up the firewall for the phone, plus autostart at sign-in, the watchdog and the Start TV / Stop TV shortcuts;
   - starts TV OS.
5. At the end, it lists what is left for you:
   - **sign-ins:** Stremio, Spotify, Firefox (signed in to YouTube, for the recommendations), Tailscale (then `tailscale serve --bg 8420`), and TeamViewer (unattended access, so you can help remotely);
   - **Steam + Wallpaper Engine**, if this TV should use Wallpaper Engine scenes in Decor;
   - **the phone:** open the TV's address shown in TV Settings and pair it (TV → Settings → Pair a phone).
6. If the panel doesn't respond, check its Display ID: Advanced Settings → Display link (yours is 17).
7. You can delete the extracted folder; the TV runs from `C:\TVOS`.

## Your Dell (once, from a USB stick)

The Dell already runs TV OS from its old copy of the code, with every tool, sign-in and setting in place. One run of the installer switches it to GitHub updates without touching any of that.

1. Copy the latest `TVOS-<N>.zip` to the Dell, from a USB stick or SSD, or download it there.
2. Extract it and double-click **Install TV OS.cmd** → **Yes**.
3. The installer sees TV OS is already there, so this is an **upgrade**:
   - It stops TV OS and replaces its autostart and watchdog.
   - It renames the old code folder `C:\TVOS` to `C:\TVOS-old-git`. **Nothing is deleted.** If that folder has code changes made on the Dell itself, the installer says so at the end, and Claude can bring them to GitHub.
   - Programs that are already installed are skipped. The panel port already has its address, so it doesn't ask.
   - `C:\ProgramData\TVOS` stays as it is: settings, sign-ins, paired phones, decor, games, art.
4. Check:
   - the TV starts;
   - Advanced Settings → Integrations still shows Spotify, Stremio and Twitch connected;
   - the phone still works;
   - TV Settings → Updates says "Up to date".
5. After a week without trouble, delete:
   - `C:\TVOS-old-git`;
   - the old move package (the `C:\TVOS-transport` folder and its zip), which holds keys in plain text.

## Updates on the TVs

- **The popup** only appears on the TV's own screens: never over a film, a game, Decor or Now Playing. It offers **Update now** (the TV restarts once, about a minute) and **Later** (it asks again the next day).
- **After 3 days of Later,** the update installs itself at night (03:00–05:00) while the TV is off and nothing plays. You can switch that off per TV in Advanced Settings → Updates.
- **Afterwards** the TV shows "Now on version N" with what's new, once.
- **If a version doesn't start,** the TV goes back by itself and shows "Update didn't work". It won't try that version again by itself; a newer version, or **Try again**, does.
- **Where to look:**
  - TV Settings → Updates;
  - the phone: More → TV OS;
  - Advanced Settings → Updates (version, status, history, Check now, Install, Try again).
- The TV software can be restarted from TV Settings (press twice) or the phone. So can the whole PC.

## Publishing an update (you and Claude)

- Work happens on your laptop (`dev.cmd`). When you're happy, ask Claude to push to `main`.
- GitHub needs about 10–15 minutes to build and test. Follow it under the repo's **Actions** tab; the result appears under **Releases**. Every TV offers it within the hour after that.
- **The commit messages are the "what's new" your friends read,** so each one is a plain headline plus a sentence or two.
- If GitHub's build or tests fail, nothing is published and no TV sees it. Claude fixes it and pushes again.
- Pushes that only change documents (`*.md`, `docs/`) don't make a release.

## When something goes wrong

- **"Update didn't work" on a TV:** it's still on the version that worked. Logs are in `C:\ProgramData\TVOS\logs\apply-update.log` on that PC, also visible over TeamViewer. Push a fix; the next version is offered as usual.
- **A TV doesn't start at all:** the watchdog service restarts it. If an update was cut off (for example by a power cut), the watchdog goes back to the previous version after 10 minutes.
- **A program is missing:** Advanced Settings → Health lists programs the installer couldn't install. Every update tries again.
- **Remove TV OS from a PC:** run `C:\TVOS\current\scripts\uninstall.ps1` in an admin PowerShell. The settings in `C:\ProgramData\TVOS` stay.

## Where things are on a TV PC

| Path | What |
|---|---|
| `C:\TVOS\current` | The running version (a link to `C:\TVOS\versions\<N>`) |
| `C:\TVOS\versions\` | The running version and the previous one |
| `C:\TVOS\service\` | The watchdog service |
| `C:\ProgramData\TVOS\` | Settings, sign-ins (encrypted), paired phones, art, logs |
| `C:\ProgramData\TVOS\update\` | Update history and state |

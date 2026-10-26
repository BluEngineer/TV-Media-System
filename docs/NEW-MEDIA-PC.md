# TV OS on a new media PC

**For Claude on the new PC** (and for Bas). This guide arrives as `START-HERE.md` in a transport package made with `scripts\export-transport.ps1` on the old PC; the same file is `docs\NEW-MEDIA-PC.md` in the code. Read all of it first. Once the code is cloned, also read `SESSION-HANDOFF.md` (history, lessons, Bas's preferences) and `README.md` (features, production setup).

## The situation

- **TV OS** is Bas's home TV front end:
  - an agent (Node, port 8420) that runs everything;
  - the TV screen (Electron, full screen);
  - a phone remote (a web app on his Android phone);
  - Advanced Settings (admin pages);
  - a companion on the gaming laptop.
- **Until now** it ran on Bas's laptop (Thinkbook9000), which was also the gaming PC.
- **The new PC (a Dell OptiPlex)** becomes the media PC and home server:
  - always there, starting TV OS by itself after power-on or a restart;
  - its picture goes to the Samsung PH55 panel's **HDMI 1**;
  - a direct Ethernet cable to the panel controls the panel itself (MDC: power, input, volume, picture). The PC is 10.0.0.1, the panel 10.0.0.2, display ID 17;
  - internet comes over Wi-Fi (or another network port).
- **The laptop** goes to the panel's **HDMI 2** as the gaming PC, with only the TV OS companion on it.

## What's in the package

| Path | What |
|---|---|
| `code\tvos.bundle` | The code as a git bundle with all history (branch and commit in `manifest.json`). |
| `data\` | Bas's settings and data: config, apps, decor scenes and rules, the paired phone, the gaming library with art picks and descriptions, picture presets, night light, the music-video sync index, the phone-mirror record, the trending cache, `wallpapers\`, `art-cache\`, `backups\`. |
| `data\secrets.insecure.json` | **API keys and sign-ins in plain text** (Spotify, Stremio, Twitch, SteamGridDB…). Never print, log, commit, upload or paste its contents. TV OS encrypts it with this PC's Windows key on its first start (`secrets.dat`) and deletes the plain file. |
| `android\` | adb's key, so Bas's phone stays paired for Phone mirror. |
| `manifest.json` | Where and when it was made, the commit, the names (not values) of the secrets. |

## Ground rules

- **How Bas works:** he likes big chunks done without many questions, explained in plain language. Collect what only he can do (sign-ins, passwords, BIOS, router, cables) in one list instead of stopping for each.
- **Accounts:**
  - never type or ask for Bas's passwords: sign-ins are his;
  - don't change account or security settings for him.
- **Git:**
  - commit only when Bas asks, with `git -c user.name="Bas" -c user.email="36230933+BluEngineer@users.noreply.github.com" commit …`;
  - don't push anywhere without asking. There is no remote yet.
- **Windows PowerShell 5.1:**
  - after `winget install`, refresh PATH in the same shell: `$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')`;
  - call `npm.cmd`, not `npm` (the script policy may block `npm.ps1`);
  - there is no `&&`.

## Steps

### 1. Look at the machine

- Signed in as the Windows account that will run the TV (Bas's), with admin rights.
- `Get-NetAdapter`: find the network port for the panel cable, and how the Dell reaches the internet. The design is the wired port for the panel and Wi-Fi for internet. If the Dell has one wired port and no Wi-Fi, **ask Bas**: he needs a USB network adapter, or the panel on the home network instead (then `mdc.host` in the config changes).
- The panel should be the Dell's only display.

### 2. Unpack and get the code

Put the unzipped package at `C:\TVOS-transport` (the folder with `manifest.json`). The code goes to `C:\TVOS`: a short path that is **not** in a OneDrive-synced folder.

```powershell
winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements
winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
git clone --branch main C:\TVOS-transport\code\tvos.bundle C:\TVOS
```

### 3. Import the settings (before TV OS ever starts)

```powershell
powershell -ExecutionPolicy Bypass -File C:\TVOS\scripts\import-transport.ps1 -From C:\TVOS-transport
```

The script copies `data\` into `C:\ProgramData\TVOS` (where an installed TV OS keeps its data) and installs the adb key. It also clears the old PC's sound-device IDs, so the Dell detects its own.

### 4. Set the PC up (elevated PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File C:\TVOS\scripts\setup-media-pc.ps1 -MdcInterface "<name of the wired port for the panel>"
```

It does the following:
- installs Node, Git, mpv, FFmpeg, yt-dlp, Tailscale and scrcpy with winget;
- builds everything (this downloads Electron and takes a few minutes);
- makes Windows behave like a TV: no notifications, no Game Bar, no sleep, update hours 07:00–01:00, taskbar auto-hidden;
- gives the panel port 10.0.0.1/24 with no gateway;
- registers autostart (the `\TVOS\Supervisor` logon task) and the `TvosWatchdog` service;
- puts Start TV / Stop TV shortcuts on the desktop;
- publishes HTTPS over Tailscale, if Tailscale is already signed in.

If the panel cable isn't in yet, leave out `-MdcInterface` and run `scripts\setup-mdc-nic.ps1 -InterfaceAlias "<name>"` later. Don't use `-ShellReplacement` (no Explorer at all) unless Bas asks.

### 5. Apps that need Bas's sign-in

Install these (winget where it has them: check with `winget search`), then Bas signs in:

- **Stremio 5:**
  - the TV tile looks for `%LOCALAPPDATA%\Programs\Stremio\stremio-shell-ng.exe`;
  - winget may only have Stremio 4, so use stremio.com/downloads if needed;
  - the Media tab's library already works from the imported sign-in; the app itself is for playback.
- **Spotify desktop:** install it **not elevated** (Spotify refuses admin installs), e.g. `winget install Spotify.Spotify` from a normal PowerShell, or the Microsoft Store.
- **Firefox, signed in to YouTube:** the Media tab's YouTube recommendations read Firefox's YouTube sign-in through yt-dlp.
- **Steam + Wallpaper Engine** (Bas's account):
  - his decor scenes, such as "Cyberpunk City Fisherman Rain Effects" and "Warm And Cozy Winter", are Wallpaper Engine workshop items, which download once Wallpaper Engine is installed under the same account;
  - the default Steam folder is simplest.
- **Tailscale:** `tailscale up` (Bas signs in), then `tailscale serve --bg 8420`. That gives the phone app an https address.
- **TeamViewer:** Bas maintains the media PC with it; he sets up unattended access.
- **Moonlight:** only if Bas still wants it.

### 6. Only Bas can do these (give him the whole list at once)

- **Auto sign-in** for his Windows account, so the TV starts without a password prompt: `netplwiz` → untick "Users must enter a user name and password", or Sysinternals Autologon. With a Microsoft account, first turn off "For improved security, only allow Windows Hello sign-in" (Settings → Accounts → Sign-in options).
- **BIOS** (F2 at boot on a Dell):
  - AC Recovery: Power On;
  - Fast Boot: Minimal;
  - Wake on LAN: on;
  - Deep Sleep Control: off (so Wake-on-LAN works from off).
- **Router:** a DHCP reservation for the Dell, so the phone's link never changes.
- **Cables:**
  - Dell video → panel **HDMI 1**;
  - the panel's direct Ethernet cable from the laptop → the Dell's panel port;
  - laptop HDMI → panel **HDMI 2**.
- **Panel:** its network settings stay as they are (10.0.0.2/24, MDC over TCP, Network Standby on).
- **Phone:** open the Dell's address (`http://<dell-ip>:8420`, or the Tailscale https address) and pair again. The phone app is tied to the old address; remove its old home-screen icon.
- **Laptop:**
  - **Stop TV** there, so only one TV OS runs;
  - then install the companion: on the TV, Advanced Settings → Gaming → Pair gives a one-line command to run on the laptop. Its Steam, GOG, Epic and Battle.net games then show on the Gaming tab.

### 7. Start and check

```powershell
schtasks /Run /TN "\TVOS\Supervisor"
Invoke-RestMethod http://127.0.0.1:8420/api/health   # ok, panelOnline, shellConnected
```

- **Secrets:** `C:\ProgramData\TVOS\secrets.dat` exists and `secrets.insecure.json` is gone. If not, the helper didn't compile: look for "Helper compile failed" in `C:\ProgramData\TVOS\logs\agent-*.log`. It uses Windows' built-in `csc.exe`.
- **Logs:** `C:\ProgramData\TVOS\logs\` (`agent-*.log`, `supervisor-*.log`).
- **Sign-ins:** Advanced Settings → Integrations should show Spotify, Stremio and Twitch connected without signing in again. If one asks to sign in again, Bas does it there.
- **TV:**
  - Home appears;
  - the Media rows fill: Continue watching, trending films and series, Spotify;
  - decor starts from the Decor tab;
  - Mute decor on the phone works.
- **Sound:** the Dell has different sound devices. In TV Settings / the Quick panel, check that "Speakerset" and "TV speakers" switch correctly.
- **Phone mirror:** switch Wireless debugging on, on the phone, and press Mirror. It should connect without pairing again. If the TV says it can't find the phone, switch Wireless debugging off and on.
- **Restart test:** restart Windows. TV OS must come back by itself (auto sign-in → logon task → supervisor, with the watchdog service as backup).
- **Last:** delete `C:\TVOS-transport` and the zip, on the Dell, the USB stick and the laptop (`transport\` in the code folder there). They hold the keys in plain text.

## Ask Bas, once, together

- **"PC when TV is off"** is "Sleep" (the laptop's setting). For a home server, **Always on** keeps the phone app and the companion reachable at any time; Sleep saves power, and then the phone's Wake button needs Wake-on-LAN. Which one?
- **Where to develop from now on:** the laptop's copy and the Dell's clone are separate copies of the code. A private GitHub repository as the shared origin keeps them together (Bas creates it); or develop only on the Dell. Don't push without his go-ahead.

## Good to know

- **Decor:** the demo scene "Evening mix" uses two test wallpapers from the laptop (`we-111`, `photos-iceland-slideshow`); tidy it up in Advanced Settings → Decor Studio if it shows a gap.
- **Photo and video folders** (Media → Photos/Videos) were never set; Bas's NAS paths go in Advanced Settings.
- **Production is not dev mode:**
  - the local address is not trusted as owner automatically;
  - there are no file watchers, so after code changes run `npm.cmd run build`, then Stop TV / Start TV.
- **Only one TV OS** may talk to the panel: keep the laptop's stopped.
- README → "Verify on the real hardware" lists what hasn't been tested on this kind of setup yet (4K60 on the Dell's graphics, Wake-on-LAN of the gaming laptop, and more).

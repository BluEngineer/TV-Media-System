# TV OS for Windows

A TV front end for the OptiPlex + Samsung PH55: Electron launcher, a phone remote (PWA), a Quick panel shared by the TV and the phone, Samsung MDC panel control, and Advanced Settings. Brief: `HANDOFF.md` (owner's copy).

## Run (development, no panel needed)

```bash
npm install
npm run dev
```

`npm run dev` builds and watches the web apps, starts the agent with a built-in **mock panel** and sample data (Spotify, Stremio, Twitch, NAS photos), then opens the Electron shell windowed. `npm run dev:web` skips Electron.

- TV: the Electron window, or http://localhost:8420/tv/?as=shell in a browser (dev only)
- Phone: http://<PC-IP>:8420/ (pair with the code from TV → Settings → Pair a phone)
- Advanced Settings: http://localhost:8420/admin/

Checks: `npm test` (unit tests), `npm run typecheck`, `npx svelte-check --tsconfig packages/<ui|shell|phone|admin>/tsconfig.json`.

## Packages

| Package | What |
|---|---|
| `shared` | State model, WebSocket protocol, merge patches, accent colour maths, app/preset defaults |
| `mdc` | Samsung MDC client (queue, coalescing, reconnect, TLS+PIN option) + mock panel server |
| `agent` | Fastify + WebSocket API on :8420, panel/audio/night/apps/controller/scheduler services, integrations; `helper/TvosHelper.cs` (audio endpoints, DualSense/DS4 HID, DPAPI), built with Windows' own csc.exe |
| `ui` | Design tokens, focus engine, agent client, Quick panel, sliders, accent picker, pairing |
| `shell` | Electron main (launcher, YouTube TV window, browser) + TV renderer |
| `phone` | PWA: Remote, Touch (trackpad + keyboard), Quick, Apps/Drop, More; Web Share Target |
| `admin` | Advanced Settings (13 sections, live preset preview) |
| `watchdog` | User-session supervisor + `TvosWatchdog` Windows service |

Data lives in `.data/` in dev, `%ProgramData%\TVOS` in production (JSON config, daily + on-save backups, logs, art cache, DPAPI-encrypted secrets).

## Production on the OptiPlex (M10, not done yet)

1. `npm run build`
2. `scripts\setup-mdc-nic.ps1 -InterfaceAlias Ethernet` (PC 10.0.0.1, panel 10.0.0.2), then set Display link → mode "Real panel".
3. `scripts\install-autostart.ps1` (logon task, highest run level), `scripts\install-service.ps1` (watchdog service).
4. `tailscale serve --bg 8420` for HTTPS (needed for PWA install and Share to TV).

## Verify on the real hardware

- MDC codes on the PH55: backlight (0x58), colour tone/temperature, picture modes, PiP (0x3C/0x40/0x42/0x43) with HDMI 1 + HDMI 2, Network Standby power-on, whether a game/low-latency mode exists (optional "edit name = Game" trick).
- Media PC input: the DP→HDMI adapter makes it an HDMI input (default HDMI 1, configurable).
- Stremio `stremio:///detail/…` deep links in the current desktop app; Spotify redirect URI and app quotas; YouTube TV user agent; Twitch embed from `localhost`.
- Game audio route to the speakerset; Wake-on-WLAN timing if "PC when TV is off = Sleep".
- 4K60 performance on UHD 630.

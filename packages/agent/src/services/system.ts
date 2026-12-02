// System bits: reachable URLs for the phone, PC sleep, scheduled restart.

import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { TvState } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { DEV, REPO_ROOT } from '../paths';
import { spawnOutsideTree } from '../win/detach';
import { win } from '../win/ffi';
import { idleMs } from '../win/windows';
import { createLog, errMsg } from '../log';

const log = createLog('system');

const ES_SYSTEM_REQUIRED = 0x1;
const ES_DISPLAY_REQUIRED = 0x2;
const ES_CONTINUOUS = 0x80000000;

/**
 * An installed TV never lets Windows turn the screen off or sleep on its own: only turning
 * the TV off does (then "PC when TV is off" decides). The development laptop keeps its own
 * screen-off behaviour.
 */
export function awakeWanted(s: TvState, dev: boolean): boolean {
  return !dev && s.panel.power !== 'off';
}

export class SystemService {
  /** Windows' screen-off times in seconds, plugged in and on battery; 0 = never. */
  private screenOff = { ac: 0, dc: 0 };
  /** Last input that came through the agent (phone, remote, controller); Windows doesn't count it. */
  private lastInput = 0;
  /** What was last asked of Windows (null: nothing yet). */
  private awake: boolean | null = null;

  constructor(private ctx: Ctx) {}

  /** Holds (or releases) the screen and the system awake, whenever "TV on" changes. */
  private syncAwake(): void {
    const want = awakeWanted(this.ctx.hub.s, DEV);
    if (want === this.awake) return;
    this.awake = want;
    win()?.SetThreadExecutionState(want ? ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED : ES_CONTINUOUS);
    log.info(want ? 'Keeping the screen and PC awake while the TV is on' : 'TV off: Windows may turn the screen off and sleep again');
  }

  /**
   * Someone used the phone, remote or controller. Counts as using the PC: resets Windows'
   * screen-off timer (at most every 10 s), which also wakes screens that were off, and ends
   * "screens idle" right away.
   */
  activity(): void {
    const now = Date.now();
    if (now - this.lastInput > 10_000) win()?.SetThreadExecutionState(ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
    this.lastInput = now;
    if (this.ctx.hub.s.system.screensIdle) this.checkScreensIdle();
  }

  start(): void {
    this.refreshUrls();
    setInterval(() => this.refreshUrls(), 60_000).unref();
    void this.detectTailscale();
    this.syncAwake();
    this.ctx.hub.on('patch', () => this.syncAwake());
    // Pausing background videos so the screens can go off is for the development laptop only.
    if (DEV) {
      this.readScreenOff();
      setInterval(() => this.readScreenOff(), 60_000).unref();
      setInterval(() => this.checkScreensIdle(), 5_000).unref();
    }
  }

  /** Reads the power plan's "turn off the display after" (no admin needed). The media PC's setup sets it to never. */
  private readScreenOff(): void {
    execFile('powercfg', ['/query', 'SCHEME_CURRENT', 'SUB_VIDEO', 'VIDEOIDLE'], { windowsHide: true, timeout: 10_000 }, (err, out) => {
      if (err) return;
      const read = (kind: string) => parseInt(new RegExp(`Current ${kind} Power Setting Index:\\s*0x([0-9a-f]+)`, 'i').exec(out)?.[1] ?? '0', 16);
      this.screenOff = { ac: read('AC'), dc: read('DC') };
    });
  }

  /** The screen-off time Windows uses right now: the plugged-in one on mains power, else the battery one. */
  private screenOffSec(): number {
    const status = Buffer.alloc(12);
    const onBattery = win()?.GetSystemPowerStatus(status) && status[0] === 0;
    return onBattery ? this.screenOff.dc : this.screenOff.ac;
  }

  /**
   * A playing video in the TV window (even muted) holds the screens on. Once nobody has touched the
   * PC (or the phone remote) for the screen-off time, the TV pauses its background videos so
   * Windows can turn them off.
   */
  private checkScreensIdle(): void {
    const winIdle = idleMs();
    const idle = winIdle === null ? null : Math.min(winIdle, Date.now() - this.lastInput);
    const offSec = this.screenOffSec();
    const screensIdle = offSec > 0 && idle !== null && idle >= offSec * 1000 - 5_000;
    if (screensIdle === this.ctx.hub.s.system.screensIdle) return;
    log.info(screensIdle ? 'PC idle past the screen-off time: pausing background videos' : 'PC in use again');
    this.ctx.hub.update((s) => {
      s.system.screensIdle = screensIdle;
    });
  }

  /** LAN IPv4 the phone can reach: prefer Wi-Fi, skip the direct MDC link, Tailscale and virtual adapters. */
  lanAddress(): string | null {
    const mdcHost = this.ctx.config.get().mdc.host;
    const mdcPrefix = mdcHost.split('.').slice(0, 3).join('.') + '.';
    const candidates: { name: string; address: string }[] = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      for (const a of addrs ?? []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        if (a.address.startsWith('100.') || a.address.startsWith('169.254.') || a.address.startsWith(mdcPrefix)) continue;
        if (/vethernet|virtual|vmware|hyper-v|loopback|tailscale|wsl/i.test(name)) continue;
        candidates.push({ name, address: a.address });
      }
    }
    candidates.sort((a, b) => Number(/wi-?fi|wlan|wireless/i.test(b.name)) - Number(/wi-?fi|wlan|wireless/i.test(a.name)));
    return candidates[0]?.address ?? null;
  }

  refreshUrls(): void {
    const cfg = this.ctx.config.get();
    const ip = this.lanAddress();
    const lan = cfg.network.publicUrl || (ip ? `http://${ip}:${cfg.network.port}` : null);
    const tailscale = cfg.network.tailscaleUrl || this.ctx.hub.s.system.urls.tailscale || null;
    const cur = this.ctx.hub.s.system.urls;
    if (cur.lan !== lan || cur.tailscale !== tailscale) {
      this.ctx.hub.update((s) => {
        s.system.urls = { lan, tailscale };
      });
    }
    const wake = { url: cfg.power.wakeUrl, mac: this.lanMac() };
    const w = this.ctx.hub.s.system.wake;
    if (w.url !== wake.url || w.mac !== wake.mac) {
      this.ctx.hub.update((s) => {
        s.system.wake = wake;
      });
    }
  }

  /** MAC of the adapter the phone reaches us on (what a Wake-on-LAN relay needs). */
  lanMac(): string | null {
    const ip = this.lanAddress();
    for (const addrs of Object.values(os.networkInterfaces())) {
      const hit = addrs?.find((a) => a.address === ip);
      if (hit) return hit.mac.toUpperCase();
    }
    return null;
  }

  /** Reads the tailnet name from `tailscale status --json` when no URL is configured. */
  private async detectTailscale(): Promise<void> {
    if (this.ctx.config.get().network.tailscaleUrl) return;
    const exe = 'C:\\Program Files\\Tailscale\\tailscale.exe';
    execFile(exe, ['status', '--json'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return;
      try {
        const st = JSON.parse(stdout);
        const dns = String(st?.Self?.DNSName ?? '').replace(/\.$/, '');
        if (dns) void this.useTailscaleIfServed(`https://${dns}`);
      } catch {
        /* not running */
      }
    });
  }

  /** Phones are only sent to the Tailscale address once `tailscale serve` actually answers there. */
  private async useTailscaleIfServed(url: string): Promise<void> {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      log.info('Tailscale detected', { url });
      this.ctx.hub.update((s) => {
        s.system.urls.tailscale = url;
      });
    } catch (e) {
      log.info('Tailscale is installed but not serving TV OS yet (run: tailscale serve --bg 8420)', { url, error: errMsg(e) });
    }
  }

  suspend(): void {
    log.info('Suspending PC');
    const w = win();
    if (w) w.SetSuspendState(0, 0, 0);
  }

  restart(reason: string, delaySec = 30): void {
    log.warn('Restarting PC', { reason, delaySec });
    spawn('shutdown.exe', ['/r', '/t', String(delaySec), '/c', `TV OS: ${reason}`], { detached: true, stdio: 'ignore' }).unref();
  }

  /** Restarts only the TV OS software (agent, TV screen), detached so it outlives this process. */
  restartTvos(): void {
    log.warn('Restarting TV OS');
    // Outside the agent's process tree, or stopping the agent would also stop this restart.
    spawnOutsideTree(process.execPath, [path.join(REPO_ROOT, 'scripts', 'tv.mjs'), 'restart'], REPO_ROOT);
  }

  cancelRestart(): void {
    execFile('shutdown.exe', ['/a'], (err) => err && log.debug('No restart to cancel', { error: errMsg(err) }));
  }
}

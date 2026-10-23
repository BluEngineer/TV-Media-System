// System bits: reachable URLs for the phone, PC sleep, scheduled restart.

import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import type { Ctx } from '../ctx';
import { win } from '../win/ffi';
import { createLog, errMsg } from '../log';

const log = createLog('system');

export class SystemService {
  constructor(private ctx: Ctx) {}

  start(): void {
    this.refreshUrls();
    setInterval(() => this.refreshUrls(), 60_000).unref();
    void this.detectTailscale();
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

  cancelRestart(): void {
    execFile('shutdown.exe', ['/a'], (err) => err && log.debug('No restart to cancel', { error: errMsg(err) }));
  }
}

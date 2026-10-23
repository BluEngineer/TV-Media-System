// Pairing and device tokens (§8, §5.20). The TV shows a short code (or QR);
// a phone exchanges it for a long random token. Owner devices persist; guest
// tokens expire. Only a SHA-256 of each token is stored.

import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Role } from '@tvos/shared';
import type { JsonStore } from './config/store';
import type { Device, DevicesFile } from './config/schema';
import { SHELL_TOKEN_FILE } from './paths';
import { createLog } from './log';

const log = createLog('auth');

export interface Principal {
  role: Role;
  deviceId: string;
  name: string;
}

interface PairingCode {
  code: string;
  role: 'owner' | 'guest';
  expiresAt: number;
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');

export class Auth {
  private codes: PairingCode[] = [];
  private shellToken: string;

  constructor(
    private devices: JsonStore<DevicesFile>,
    private guestHours: () => number,
  ) {
    // Stable across agent restarts, so a running shell reconnects after the watchdog restarts us.
    let existing = '';
    try {
      existing = fs.readFileSync(SHELL_TOKEN_FILE, 'utf8').trim();
    } catch {
      /* first run */
    }
    this.shellToken = /^[A-Za-z0-9_-]{40,}$/.test(existing) ? existing : token();
    if (this.shellToken !== existing) fs.writeFileSync(SHELL_TOKEN_FILE, this.shellToken, { mode: 0o600 });
    setInterval(() => this.pruneExpired(), 60_000).unref();
  }

  getShellToken(): string {
    return this.shellToken;
  }

  /** Creates a pairing code. Owner codes are 6 digits, valid 10 minutes; guest codes 12 hours (shown as QR). */
  createCode(role: 'owner' | 'guest'): PairingCode {
    this.codes = this.codes.filter((c) => c.expiresAt > Date.now() && c.role !== role);
    const code = role === 'owner' ? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') : crypto.randomBytes(9).toString('base64url');
    const entry = { code, role, expiresAt: Date.now() + (role === 'owner' ? 10 * 60_000 : 12 * 3600_000) };
    this.codes.push(entry);
    return entry;
  }

  /** Exchanges a pairing code for a device token. */
  redeem(code: string, name: string): { token: string; device: Device } | null {
    const entry = this.codes.find((c) => c.code === code.trim() && c.expiresAt > Date.now());
    if (!entry) return null;
    if (entry.role === 'owner') this.codes = this.codes.filter((c) => c !== entry);
    const t = token();
    const device: Device = {
      id: crypto.randomUUID(),
      name: (name || (entry.role === 'guest' ? 'Guest' : 'Phone')).slice(0, 40),
      role: entry.role,
      tokenHash: sha(t),
      createdAt: Date.now(),
      lastSeen: Date.now(),
      expiresAt: entry.role === 'guest' ? Date.now() + this.guestHours() * 3600_000 : null,
    };
    this.devices.update((f) => {
      f.devices.push(device);
    });
    log.info('Device paired', { id: device.id, name: device.name, role: device.role });
    return { token: t, device };
  }

  verify(t: string | null | undefined): Principal | null {
    if (!t) return null;
    if (t.length === this.shellToken.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(this.shellToken))) {
      return { role: 'shell', deviceId: 'shell', name: 'TV' };
    }
    const h = sha(t);
    const d = this.devices.get().devices.find((x) => x.tokenHash === h);
    if (!d) return null;
    if (d.expiresAt && d.expiresAt < Date.now()) return null;
    return { role: d.role, deviceId: d.id, name: d.name };
  }

  touch(deviceId: string): void {
    const d = this.devices.get().devices.find((x) => x.id === deviceId);
    if (d && (!d.lastSeen || Date.now() - d.lastSeen > 3600_000)) {
      this.devices.update((f) => {
        const x = f.devices.find((y) => y.id === deviceId);
        if (x) x.lastSeen = Date.now();
      });
    }
  }

  list(): Omit<Device, 'tokenHash'>[] {
    return this.devices.get().devices.map(({ tokenHash: _t, ...rest }) => rest);
  }

  revoke(id: string): boolean {
    const before = this.devices.get().devices.length;
    this.devices.update((f) => {
      f.devices = f.devices.filter((d) => d.id !== id);
    });
    return this.devices.get().devices.length < before;
  }

  revokeGuests(): number {
    const guests = this.devices.get().devices.filter((d) => d.role === 'guest').map((d) => d.id);
    this.devices.update((f) => {
      f.devices = f.devices.filter((d) => d.role !== 'guest');
    });
    this.codes = this.codes.filter((c) => c.role !== 'guest');
    return guests.length;
  }

  private pruneExpired(): void {
    const now = Date.now();
    const expired = this.devices.get().devices.filter((d) => d.expiresAt && d.expiresAt < now);
    if (expired.length) {
      this.devices.update((f) => {
        f.devices = f.devices.filter((d) => !d.expiresAt || d.expiresAt >= now);
      });
      log.info('Expired guest devices removed', { count: expired.length });
    }
  }
}

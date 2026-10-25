// Network adapters, so the TV knows which MAC wakes this PC: the one on the same
// subnet as the TV PC.

import dns from 'node:dns/promises';
import os from 'node:os';
import type { CompanionNic } from '@tvos/shared';

export interface LocalNic {
  name: string;
  mac: string;
  address: string;
  netmask: string;
}

export function localNics(): LocalNic[] {
  const out: LocalNic[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !a.mac || a.mac === '00:00:00:00:00:00') continue;
      out.push({ name, mac: a.mac.toLowerCase(), address: a.address, netmask: a.netmask });
    }
  }
  return out;
}

const toInt = (ip: string) => ip.split('.').reduce((n, part) => (n << 8) + (Number(part) & 255), 0) >>> 0;

export function sameSubnet(a: string, b: string, mask: string): boolean {
  const m = toInt(mask);
  return ((toInt(a) & m) >>> 0) === ((toInt(b) & m) >>> 0);
}

/** Marks the adapter that reaches `target` (the TV PC's IP) as primary; loopback means this PC itself. */
export function markPrimary(nics: LocalNic[], target: string | null): CompanionNic[] {
  const hit = target && /^\d+\.\d+\.\d+\.\d+$/.test(target) ? nics.find((n) => sameSubnet(n.address, target, n.netmask)) : undefined;
  return nics.map((n) => ({ name: n.name, mac: n.mac, address: n.address, primary: n === hit }));
}

export async function nicsFor(tvUrl: string): Promise<CompanionNic[]> {
  let ip: string | null = null;
  try {
    const host = new URL(tvUrl).hostname.replace(/^\[|\]$/g, '');
    ip = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : (await dns.lookup(host, { family: 4 })).address;
  } catch {
    ip = null;
  }
  return markPrimary(localNics(), ip);
}

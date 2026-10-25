// Wake-on-LAN: the magic packet (6 × 0xFF, then the MAC 16 times) as UDP broadcast on
// ports 9 and 7, to every LAN's own broadcast address (this PC has more than one network:
// the MDC cable is 10.0.0.x) plus 255.255.255.255.

import dgram from 'node:dgram';
import os from 'node:os';

export function parseMac(mac: string): Buffer | null {
  const hex = mac.replace(/[^0-9a-f]/gi, '');
  return hex.length === 12 ? Buffer.from(hex, 'hex') : null;
}

export function magicPacket(mac: string): Buffer {
  const m = parseMac(mac);
  if (!m) throw new Error(`Not a MAC address: ${mac}`);
  const buf = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) m.copy(buf, 6 + i * 6);
  return buf;
}

const toInt = (ip: string) => ip.split('.').reduce((n, p) => (n << 8) + (Number(p) & 255), 0) >>> 0;
const toIp = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');

export function directedBroadcast(address: string, netmask: string): string {
  const mask = toInt(netmask);
  return toIp(((toInt(address) & mask) | (~mask >>> 0)) >>> 0);
}

export function broadcastAddresses(): string[] {
  const out = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && a.netmask) out.add(directedBroadcast(a.address, a.netmask));
  }
  out.add('255.255.255.255');
  return [...out];
}

/** Sends the packet a few times over every network; resolves with the addresses used. */
export async function sendWake(mac: string): Promise<string[]> {
  const packet = magicPacket(mac);
  const targets = broadcastAddresses();
  const sock = dgram.createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    sock.once('error', reject);
    sock.bind(0, () => resolve());
  });
  sock.setBroadcast(true);
  try {
    for (let round = 0; round < 3; round++) {
      for (const t of targets) {
        for (const port of [9, 7]) await new Promise<void>((r) => sock.send(packet, port, t, () => r()));
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  } finally {
    sock.close();
  }
  return targets;
}

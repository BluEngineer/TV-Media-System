// A small mDNS (Bonjour) browser: asks the local network which devices offer a service
// ("_adb-tls-connect._tcp.local") and returns their address and port. adb has its own discovery,
// but on a PC with several network adapters it doesn't always listen on the right one; this
// asks on every real IPv4 adapter. Queries go out from an ordinary port ("legacy unicast"), so
// devices answer straight to us, which Windows' firewall lets through as a reply.

import dgram from 'node:dgram';
import os from 'node:os';

const GROUP = '224.0.0.251';
const PORT = 5353;
const TYPE_A = 1;
const TYPE_PTR = 12;
const TYPE_SRV = 33;

export interface MdnsHit {
  /** "adb-e1fe0a8-qoGRo1._adb-tls-connect._tcp.local" */
  instance: string;
  address: string;
  port: number;
}

/** A query for one PTR record (the service type, e.g. "_adb-tls-connect._tcp.local"). */
export function buildQuery(service: string, id: number): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(1, 4); // one question
  const labels = service.split('.').filter(Boolean).map((l) => {
    const b = Buffer.from(l, 'utf8');
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(TYPE_PTR, 0);
  tail.writeUInt16BE(1, 2); // IN
  return Buffer.concat([header, ...labels, Buffer.from([0]), tail]);
}

function readName(buf: Buffer, start: number): { name: string; next: number } {
  const labels: string[] = [];
  let pos = start;
  let next = -1;
  for (let hops = 0; hops < 64; hops++) {
    const len = buf[pos];
    if (len === undefined) throw new Error('truncated name');
    if (len === 0) {
      pos += 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (next < 0) next = pos + 2;
      pos = ((len & 0x3f) << 8) | buf[pos + 1];
      continue;
    }
    labels.push(buf.toString('utf8', pos + 1, pos + 1 + len));
    pos += 1 + len;
  }
  return { name: labels.join('.'), next: next < 0 ? pos : next };
}

interface Rec {
  name: string;
  type: number;
  data: Buffer;
  offset: number;
}

/** The records in an mDNS answer (answers and additionals alike). */
export function parseRecords(buf: Buffer): Rec[] {
  const qd = buf.readUInt16BE(4);
  const total = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10);
  let pos = 12;
  for (let i = 0; i < qd; i++) pos = readName(buf, pos).next + 4;
  const out: Rec[] = [];
  for (let i = 0; i < total && pos < buf.length; i++) {
    const { name, next } = readName(buf, pos);
    const type = buf.readUInt16BE(next);
    const len = buf.readUInt16BE(next + 8);
    const offset = next + 10;
    out.push({ name, type, data: buf.subarray(offset, offset + len), offset });
    pos = offset + len;
  }
  return out;
}

/** The instances of `service` in one answer, with port (SRV) and address (A, else the sender). */
export function hitsFrom(buf: Buffer, service: string, sender: string): MdnsHit[] {
  const recs = parseRecords(buf);
  const want = service.toLowerCase();
  const hits: MdnsHit[] = [];
  for (const ptr of recs.filter((r) => r.type === TYPE_PTR && r.name.toLowerCase() === want)) {
    const instance = readName(buf, ptr.offset).name;
    const srv = recs.find((r) => r.type === TYPE_SRV && r.name.toLowerCase() === instance.toLowerCase());
    if (!srv) continue;
    const port = srv.data.readUInt16BE(4);
    const target = readName(buf, srv.offset + 6).name.toLowerCase();
    const a = recs.find((r) => r.type === TYPE_A && r.name.toLowerCase() === target && r.data.length === 4);
    hits.push({ instance, port, address: a ? [...a.data].join('.') : sender });
  }
  return hits;
}

/** This PC's real IPv4 addresses (no loopback, no 169.254 link-local). */
function localAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
}

/** Asks every adapter's network for `service` for `ms` milliseconds; one hit per instance. */
export async function browse(service: string, ms = 1500): Promise<MdnsHit[]> {
  const found = new Map<string, MdnsHit>();
  const sockets = await Promise.all(
    localAddresses().map(
      (local) =>
        new Promise<dgram.Socket | null>((resolve) => {
          const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
          sock.on('error', () => {
            sock.close();
            resolve(null);
          });
          sock.on('message', (msg, rinfo) => {
            try {
              for (const h of hitsFrom(msg, service, rinfo.address)) found.set(h.instance, h);
            } catch {
              /* not a DNS answer we understand */
            }
          });
          sock.bind(0, local, () => {
            try {
              sock.setMulticastInterface(local);
            } catch {
              /* keep the default */
            }
            resolve(sock);
          });
        }),
    ),
  );
  const live = sockets.filter((s): s is dgram.Socket => !!s);
  const ask = () => {
    const q = buildQuery(service, Math.floor(Math.random() * 0xffff) || 1);
    for (const s of live) s.send(q, PORT, GROUP);
  };
  ask();
  const again = setTimeout(ask, Math.min(500, ms / 2));
  await new Promise((r) => setTimeout(r, ms));
  clearTimeout(again);
  for (const s of live) s.close();
  return [...found.values()];
}

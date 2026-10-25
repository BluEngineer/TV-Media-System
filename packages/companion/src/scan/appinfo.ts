// Steam's appcache/appinfo.vdf (binary): per app its type (Game, Application, Tool…)
// and launch entries (executable, arguments, working folder, OS). The manifests in
// steamapps don't say which exe a game runs, so this is where it comes from.
//
// Layout: magic (v27 0x07564427, v28 …28, v29 …29), universe, [v29: int64 offset of a
// string table holding the key names]; then entries until appid 0: appid, size, info
// state, last updated, PICS token (8), SHA-1 (20), change number, [v28+: binary SHA-1
// (20)], then binary KeyValues.

export interface Kv {
  [key: string]: string | number | Kv;
}

const MAGIC_BASE = 0x07564400;

export function readAppInfo(buf: Buffer, wanted?: Set<number>): Map<number, Kv> {
  const out = new Map<number, Kv>();
  const magic = buf.readUInt32LE(0);
  const version = magic - MAGIC_BASE;
  if (magic >> 8 !== MAGIC_BASE >> 8 || version < 0x27 || version > 0x29) throw new Error(`Unknown appinfo.vdf version 0x${magic.toString(16)}`);
  let pos = 8;
  let strings: string[] | null = null;
  if (version >= 0x29) {
    const tableAt = Number(buf.readBigInt64LE(pos));
    pos += 8;
    strings = readStringTable(buf, tableAt);
  }
  const skipHeader = version >= 0x28 ? 60 : 40;
  while (pos + 8 <= buf.length) {
    const appid = buf.readUInt32LE(pos);
    if (appid === 0) break;
    const size = buf.readUInt32LE(pos + 4);
    const start = pos + 8;
    const end = start + size;
    if (end > buf.length) break;
    if (!wanted || wanted.has(appid)) {
      try {
        const r = new Reader(buf, start + skipHeader, strings);
        out.set(appid, r.object());
      } catch {
        /* a damaged entry: skip it */
      }
    }
    pos = end;
  }
  return out;
}

function readStringTable(buf: Buffer, at: number): string[] {
  const count = buf.readUInt32LE(at);
  const list: string[] = [];
  let p = at + 4;
  for (let k = 0; k < count && p < buf.length; k++) {
    const z = buf.indexOf(0, p);
    if (z < 0) break;
    list.push(buf.toString('utf8', p, z));
    p = z + 1;
  }
  return list;
}

class Reader {
  constructor(
    private buf: Buffer,
    private pos: number,
    private strings: string[] | null,
  ) {}

  private cstring(): string {
    const z = this.buf.indexOf(0, this.pos);
    if (z < 0) throw new Error('Unterminated string');
    const s = this.buf.toString('utf8', this.pos, z);
    this.pos = z + 1;
    return s;
  }

  private key(): string {
    if (!this.strings) return this.cstring();
    const idx = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return this.strings[idx] ?? `#${idx}`;
  }

  object(): Kv {
    const out: Kv = {};
    for (;;) {
      const type = this.buf[this.pos++];
      if (type === 0x08 || type === 0x0b || type === undefined) return out;
      const k = this.key().toLowerCase();
      switch (type) {
        case 0x00:
          out[k] = this.object();
          break;
        case 0x01:
          out[k] = this.cstring();
          break;
        case 0x02:
        case 0x04:
        case 0x06:
          out[k] = this.buf.readInt32LE(this.pos);
          this.pos += 4;
          break;
        case 0x03:
          out[k] = this.buf.readFloatLE(this.pos);
          this.pos += 4;
          break;
        case 0x05: {
          let z = this.pos;
          while (z + 1 < this.buf.length && (this.buf[z] || this.buf[z + 1])) z += 2;
          out[k] = this.buf.toString('utf16le', this.pos, z);
          this.pos = z + 2;
          break;
        }
        case 0x07:
        case 0x0a:
          out[k] = Number(this.buf.readBigUInt64LE(this.pos));
          this.pos += 8;
          break;
        default:
          throw new Error(`Unknown KeyValues type ${type}`);
      }
    }
  }
}

export interface SteamLaunch {
  executable: string;
  arguments: string;
  workingdir: string;
  type: string;
}

export interface SteamAppInfo {
  name: string | null;
  /** "game", "application", "tool", "demo", "dlc"… (lower case). */
  type: string | null;
  /** Windows launch entries, the default first. */
  launch: SteamLaunch[];
}

const get = (o: Kv | undefined, k: string): Kv | undefined => (o && typeof o[k] === 'object' ? (o[k] as Kv) : undefined);
const text = (o: Kv | undefined, k: string): string => (o && (typeof o[k] === 'string' || typeof o[k] === 'number') ? String(o[k]) : '');

export function steamAppInfo(kv: Kv): SteamAppInfo {
  const root = get(kv, 'appinfo') ?? kv;
  const common = get(root, 'common');
  const launchMap = get(get(root, 'config'), 'launch') ?? {};
  const entries: SteamLaunch[] = [];
  for (const key of Object.keys(launchMap).sort((a, b) => Number(a) - Number(b))) {
    const e = get(launchMap, key);
    if (!e) continue;
    const os = text(get(e, 'config'), 'oslist').toLowerCase();
    if (os && !os.includes('windows')) continue;
    const exe = text(e, 'executable');
    if (!exe || !/\.exe$/i.test(exe.trim())) continue;
    entries.push({ executable: exe.trim(), arguments: text(e, 'arguments'), workingdir: text(e, 'workingdir'), type: text(e, 'type').toLowerCase() });
  }
  // The plain entry first; VR, server and editor entries last.
  const rank = (t: string) => (t === '' || t === 'default' ? 0 : t.startsWith('option') ? 1 : 2);
  entries.sort((a, b) => rank(a.type) - rank(b.type));
  return { name: text(common, 'name') || null, type: text(common, 'type').toLowerCase() || null, launch: entries };
}

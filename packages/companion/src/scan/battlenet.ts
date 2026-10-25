// Battle.net: every game installed through it gets an uninstall entry whose UninstallString
// runs the Blizzard Uninstaller with --uid=<uid> (prometheus = Overwatch, fenris = Diablo IV,
// odin/auks = Call of Duty…). Those games only start through Battle.net (sign-in, anti-cheat),
// so they start the way its Play button does: Battle.net.exe --exec="launch <code>". The code
// comes from a table of known games, else from Battle.net's own %ProgramData%\Battle.net\Agent\
// product.db (protobuf: uid, product code, install path). The game's own exe is found too:
// it is what "running" and the window raiser look for, and the direct start where that works.
// Checked against a real install (World of Warcraft Classic Anniversary + "wowf"): uninstall
// entries, product.db layout and codes ("wow_anniversary") as described here.

import fs from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '@tvos/shared';
import { chooseExe } from './pick';
import { powershellJson } from './registry';

export interface UninstallEntry {
  key: string;
  DisplayName?: string | null;
  InstallLocation?: string | null;
  DisplayIcon?: string | null;
  UninstallString?: string | null;
}

/** uid (without a language suffix) → Battle.net launch code and name. */
const KNOWN: Record<string, { code: string; name: string }> = {
  wow: { code: 'WoW', name: 'World of Warcraft' },
  wow_classic: { code: 'WoWC', name: 'World of Warcraft Classic' },
  wowf: { code: 'wowf', name: 'World of Warcraft: Forever' },
  diablo3: { code: 'D3', name: 'Diablo III' },
  fenris: { code: 'Fen', name: 'Diablo IV' },
  osi: { code: 'OSI', name: 'Diablo II: Resurrected' },
  anbs: { code: 'ANBS', name: 'Diablo Immortal' },
  hs_beta: { code: 'WTCG', name: 'Hearthstone' },
  heroes: { code: 'Hero', name: 'Heroes of the Storm' },
  prometheus: { code: 'Pro', name: 'Overwatch 2' },
  s2: { code: 'S2', name: 'StarCraft II' },
  s1: { code: 'S1', name: 'StarCraft' },
  w3: { code: 'W3', name: 'Warcraft III: Reforged' },
  viper: { code: 'VIPR', name: 'Call of Duty: Black Ops 4' },
  odin: { code: 'ODIN', name: 'Call of Duty: Modern Warfare' },
  zeus: { code: 'ZEUS', name: 'Call of Duty: Black Ops Cold War' },
  fore: { code: 'FORE', name: 'Call of Duty: Vanguard' },
  auks: { code: 'AUKS', name: 'Call of Duty' },
  wlby: { code: 'WLBY', name: 'Crash Bandicoot 4: It’s About Time' },
};

/** Battle.net itself and its parts, not games. */
const NOT_GAMES = new Set(['battle.net', 'agent', 'bna', 'bts', 'catalogs']);

/** "diablo3_enus" → "diablo3". */
export function baseUid(uid: string): string {
  return uid.toLowerCase().replace(/_[a-z]{2}[a-z]{2}$/, '');
}

export function uidOf(uninstall: string): string | null {
  const m = /--uid=("?)([^"\s]+)\1/i.exec(uninstall);
  return m ? m[2] : null;
}

export async function readUninstallEntries(): Promise<UninstallEntry[]> {
  const script = `$keys = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
ConvertTo-Json -Compress -InputObject @(Get-ItemProperty $keys | Where-Object { $_.UninstallString -like '*Battle.net*' } | ForEach-Object { [pscustomobject]@{ key = $_.PSChildName; DisplayName = $_.DisplayName; InstallLocation = $_.InstallLocation; DisplayIcon = $_.DisplayIcon; UninstallString = $_.UninstallString } })`;
  return (await powershellJson<UninstallEntry[]>(script)) ?? [];
}

export function productDbPath(): string {
  return path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Battle.net', 'Agent', 'product.db');
}

// ── A small protobuf reader: product.db has no published schema, so it reads the wire format
//    and picks out what is needed (ProductInstall = field 1: uid 1, product code 2, settings 3 → install path 1).

type Field = { no: number; wire: number; bytes?: Buffer; num?: number };

function varint(buf: Buffer, pos: number): [number, number] {
  let v = 0;
  let mul = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new Error('truncated');
    const b = buf[pos++];
    v += (b & 0x7f) * mul;
    if (!(b & 0x80)) return [v, pos];
    mul *= 128;
  }
  throw new Error('bad varint');
}

function fields(buf: Buffer): Field[] {
  const out: Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [key, p] = varint(buf, pos);
    pos = p;
    const no = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) {
      const [n, q] = varint(buf, pos);
      out.push({ no, wire, num: n });
      pos = q;
    } else if (wire === 2) {
      const [len, q] = varint(buf, pos);
      if (q + len > buf.length) throw new Error('truncated');
      out.push({ no, wire, bytes: buf.subarray(q, q + len) });
      pos = q + len;
    } else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error(`wire type ${wire}`);
  }
  return out;
}

const text = (b?: Buffer) => (b ? b.toString('utf8') : '');

export function readProductDb(buf: Buffer): { uid: string; code: string; installPath: string }[] {
  const out: { uid: string; code: string; installPath: string }[] = [];
  let top: Field[];
  try {
    top = fields(buf);
  } catch {
    return out;
  }
  for (const f of top) {
    if (f.no !== 1 || !f.bytes) continue;
    try {
      const inner = fields(f.bytes);
      const uid = text(inner.find((x) => x.no === 1)?.bytes);
      const code = text(inner.find((x) => x.no === 2)?.bytes);
      const settings = inner.find((x) => x.no === 3)?.bytes;
      const installPath = settings ? text(fields(settings).find((x) => x.no === 1)?.bytes) : '';
      if (/^[\w.-]{1,64}$/.test(uid) && /^[\w.-]{1,32}$/.test(code)) out.push({ uid, code, installPath });
    } catch {
      /* not a product entry */
    }
  }
  return out;
}

/** The _flavour_ folder whose .flavor.info names `code` ("Product Flavor!STRING:0\nwowf"). */
export function flavourDir(installDir: string, code: string): string | null {
  let subs: string[];
  try {
    subs = fs.readdirSync(installDir).filter((d) => /^_.+_$/.test(d));
  } catch {
    return null;
  }
  for (const d of subs) {
    try {
      const lines = fs.readFileSync(path.join(installDir, d, '.flavor.info'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.at(-1)?.toLowerCase() === code.toLowerCase()) return path.join(installDir, d);
    } catch {
      /* no flavour file */
    }
  }
  return null;
}

export function battleNetExe(entries: UninstallEntry[]): string | null {
  const own = entries.find((e) => !uidOf(e.UninstallString ?? '') && /^battle\.net$/i.test(String(e.DisplayName ?? '').trim()));
  const candidates = [
    own?.InstallLocation ? path.join(own.InstallLocation, 'Battle.net.exe') : '',
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Battle.net', 'Battle.net.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Battle.net', 'Battle.net.exe'),
  ];
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

export function scanBattleNet(entries: UninstallEntry[], opts: { productDb?: Buffer | null; launcher?: string | null } = {}): { games: ScannedGame[]; errors: string[] } {
  const db = opts.productDb ? readProductDb(opts.productDb) : [];
  const launcher = opts.launcher === undefined ? battleNetExe(entries) : opts.launcher;
  const found = new Map<string, { uid: string; name: string; installDir: string; icon: string }>();
  for (const e of entries) {
    const uid = uidOf(e.UninstallString ?? '');
    if (!uid || NOT_GAMES.has(uid.toLowerCase())) continue;
    const dir = String(e.InstallLocation ?? '').trim().replace(/[\\/]+$/, '');
    found.set(uid.toLowerCase(), {
      uid,
      name: String(e.DisplayName ?? '').trim(),
      installDir: dir || db.find((d) => d.uid.toLowerCase() === uid.toLowerCase())?.installPath || '',
      icon: String(e.DisplayIcon ?? '').replace(/,-?\d+$/, '').replace(/^"|"$/g, '').trim(),
    });
  }
  // Installs Battle.net knows about that left no uninstall entry.
  for (const d of db) {
    if (NOT_GAMES.has(d.uid.toLowerCase()) || found.has(d.uid.toLowerCase()) || !d.installPath) continue;
    found.set(d.uid.toLowerCase(), { uid: d.uid, name: '', installDir: path.normalize(d.installPath), icon: '' });
  }

  const games: ScannedGame[] = [];
  for (const g of found.values()) {
    if (!g.installDir || !fs.existsSync(g.installDir)) continue;
    const known = KNOWN[baseUid(g.uid)];
    // Battle.net's own product code (product.db) first: on this PC it is what its Play button uses.
    const code = db.find((d) => d.uid.toLowerCase() === g.uid.toLowerCase())?.code ?? known?.code ?? null;
    // WoW's flavours share one folder; each _flavour_ folder names its product code in .flavor.info.
    const dir = (code && flavourDir(g.installDir, code)) || g.installDir;
    const { exe, candidates } = chooseExe(g.icon && /\.exe$/i.test(g.icon) ? [g.icon] : [], dir);
    // No uninstall entry, no known name: the folder, plus the flavour folder WoW-style installs use ("_forever_").
    const flavour = exe ? /^_(\w+?)_$/.exec(path.basename(path.dirname(exe)))?.[1] : undefined;
    const fallbackName = `${path.basename(g.installDir)}${flavour ? ` (${flavour.replace(/_/g, ' ')})` : ''}`;
    const viaLauncher = !!(code && launcher);
    games.push({
      id: `battlenet:${g.uid}`,
      store: 'battlenet',
      storeId: g.uid,
      name: g.name || known?.name || fallbackName || g.uid,
      installDir: g.installDir,
      exe,
      args: '',
      cwd: exe ? path.dirname(exe) : null,
      candidates,
      uri: null,
      storeLaunch: viaLauncher ? { exe: launcher!, args: `--exec="launch ${code}"` } : null,
      defaultMode: viaLauncher ? 'store' : 'exe',
      processNames: exe ? [path.basename(exe).toLowerCase()] : [],
    });
  }
  return { games, errors: [] };
}

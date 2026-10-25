import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseVdf } from '../src/scan/vdf';
import { readAppInfo, steamAppInfo, type Kv } from '../src/scan/appinfo';
import { scanSteam } from '../src/scan/steam';
import { scanGog, type GogRegistryEntry } from '../src/scan/gog';
import { scanEpic } from '../src/scan/epic';
import { chooseExe, isLauncherExe } from '../src/scan/pick';
import { parseRegValue } from '../src/scan/registry';
import { splitArgs } from '../src/launch';
import { matchRunning, parseTasklist } from '../src/running';
import { markPrimary } from '../src/net';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tvos-companion-'));

/** A file of `size` bytes (exe heuristics compare sizes). */
function file(p: string, size = 10, content?: string): string {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content ?? Buffer.alloc(size));
  return p;
}

// ── Binary KeyValues writer, the inverse of readAppInfo (v28: inline keys, v29: string table).
function kvBytes(obj: Kv, strings: string[] | null): Buffer {
  const parts: Buffer[] = [];
  const cstr = (s: string) => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
  const key = (k: string) => {
    if (!strings) return cstr(k);
    let i = strings.indexOf(k);
    if (i < 0) i = strings.push(k) - 1;
    const b = Buffer.alloc(4);
    b.writeUInt32LE(i);
    return b;
  };
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'object') parts.push(Buffer.from([0x00]), key(k), kvBytes(v, strings));
    else if (typeof v === 'string') parts.push(Buffer.from([0x01]), key(k), cstr(v));
    else {
      const b = Buffer.alloc(4);
      b.writeInt32LE(v);
      parts.push(Buffer.from([0x02]), key(k), b);
    }
  }
  parts.push(Buffer.from([0x08]));
  return Buffer.concat(parts);
}

function appinfo(version: 0x28 | 0x29, apps: { id: number; kv: Kv }[]): Buffer {
  const strings: string[] | null = version === 0x29 ? [] : null;
  const head = Buffer.alloc(version === 0x29 ? 16 : 8);
  head.writeUInt32LE(0x07564400 + version, 0);
  head.writeUInt32LE(1, 4);
  const body: Buffer[] = [];
  for (const a of apps) {
    const kv = kvBytes({ appinfo: a.kv }, strings);
    const h = Buffer.alloc(8 + 60);
    h.writeUInt32LE(a.id, 0);
    h.writeUInt32LE(60 + kv.length, 4);
    body.push(h, kv);
  }
  body.push(Buffer.alloc(4)); // appid 0: end
  let out = Buffer.concat([head, ...body]);
  if (strings) {
    head.writeBigInt64LE(BigInt(out.length), 8);
    const count = Buffer.alloc(4);
    count.writeUInt32LE(strings.length);
    out = Buffer.concat([head, ...body, count, ...strings.map((s) => Buffer.from(s + '\0', 'utf8'))]);
  }
  return out;
}

const launchKv = (exe: string, os = 'windows', extra: Kv = {}): Kv => ({ executable: exe, ...extra, config: { oslist: os } });

test('text VDF: nested sections, escapes, comments, keys lower-cased', () => {
  const v = parseVdf('// header\n"AppState"\n{\n\t"appid"\t\t"42"\n\t"Name"\t\t"A \\"quoted\\" game"\n\t"Inner" { "Path" "C:\\\\Games" }\n}\n');
  assert.deepEqual(v, { appstate: { appid: '42', name: 'A "quoted" game', inner: { path: 'C:\\Games' } } });
});

test('appinfo.vdf v28 and v29 read back what was written', () => {
  for (const version of [0x28, 0x29] as const) {
    const buf = appinfo(version, [
      { id: 10, kv: { common: { name: 'Ten', type: 'Game' }, config: { launch: { '0': launchKv('ten.exe') } } } },
      { id: 20, kv: { common: { name: 'Twenty', type: 'Tool' } } },
    ]);
    const all = readAppInfo(buf);
    assert.equal(all.size, 2);
    const ten = steamAppInfo(all.get(10)!);
    assert.deepEqual(ten, { name: 'Ten', type: 'game', launch: [{ executable: 'ten.exe', arguments: '', workingdir: '', type: '' }] });
    assert.equal(readAppInfo(buf, new Set([20])).size, 1, 'only wanted apps are decoded');
  }
});

test('Steam launch entries: Windows only, default before options, exe only', () => {
  const info = steamAppInfo({
    appinfo: {
      config: {
        launch: {
          '0': launchKv('game.sh', 'linux'),
          '1': launchKv('vr.exe', 'windows', { type: 'vr' }),
          '2': launchKv('bin\\game.exe', 'windows', { type: 'default', arguments: '-dx12' }),
          '3': launchKv('readme.txt'),
        },
      },
    },
  });
  assert.deepEqual(
    info.launch.map((l) => l.executable),
    ['bin\\game.exe', 'vr.exe'],
  );
});

test('Steam scan: libraries, installed games only, no tools, exe past the launcher, starts through Steam', () => {
  const steam = path.join(root, 'Steam');
  const lib2 = path.join(root, 'SteamLibrary');
  // The registry and libraryfolders.vdf spell the Steam folder differently (case): still one library.
  file(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 0, `"libraryfolders"\n{\n "0" { "path" "${steam.toUpperCase().replace(/\\/g, '\\\\')}" }\n "1" { "path" "${lib2.replace(/\\/g, '\\\\')}" }\n}\n`);
  const acf = (dir: string, id: number, name: string, installdir: string, flags = 4) =>
    file(path.join(dir, 'steamapps', `appmanifest_${id}.acf`), 0, `"AppState"\n{\n "appid" "${id}"\n "name" "${name}"\n "installdir" "${installdir}"\n "StateFlags" "${flags}"\n}\n`);
  acf(steam, 100, 'Fake Quest', 'FakeQuest');
  acf(steam, 228980, 'Steamworks Common Redistributables', 'Steamworks Shared');
  acf(steam, 431960, 'Wallpaper Engine', 'wallpaper_engine');
  acf(lib2, 200, 'Other Game', 'OtherGame', 1030);
  acf(lib2, 300, 'Half Downloaded', 'Half', 1026);
  file(path.join(steam, 'steamapps', 'common', 'FakeQuest', 'bin', 'fake.exe'), 1000);
  file(path.join(lib2, 'steamapps', 'common', 'OtherGame', 'Launcher.exe'), 100);
  file(path.join(lib2, 'steamapps', 'common', 'OtherGame', 'Game', 'Binaries', 'Other.exe'), 5000);
  fs.mkdirSync(path.join(steam, 'appcache'), { recursive: true });
  fs.writeFileSync(
    path.join(steam, 'appcache', 'appinfo.vdf'),
    appinfo(0x29, [
      { id: 100, kv: { common: { name: 'Fake Quest', type: 'Game' }, config: { launch: { '0': launchKv('bin\\fake.exe', 'windows', { arguments: '-windowed' }) } } } },
      { id: 200, kv: { common: { name: 'Other Game', type: 'game' }, config: { launch: { '0': launchKv('Launcher.exe'), '1': launchKv('Game/Binaries/Other.exe', 'windows', { type: 'option1' }) } } } },
      { id: 431960, kv: { common: { name: 'Wallpaper Engine', type: 'Application' }, config: { launch: { '0': launchKv('launcher.exe') } } } },
    ]),
  );
  const { games, errors } = scanSteam(steam);
  assert.deepEqual(errors, []);
  assert.deepEqual(games.map((g) => g.id).sort(), ['steam:100', 'steam:200']);
  const fake = games.find((g) => g.id === 'steam:100')!;
  assert.equal(fake.exe, path.join(steam, 'steamapps', 'common', 'FakeQuest', 'bin', 'fake.exe'));
  assert.equal(fake.args, '-windowed');
  assert.equal(fake.uri, 'steam://rungameid/100');
  assert.equal(fake.defaultMode, 'uri');
  assert.deepEqual(fake.processNames, ['fake.exe']);
  const other = games.find((g) => g.id === 'steam:200')!;
  assert.match(other.exe!, /Other\.exe$/, 'a launcher entry is passed over for the real exe');
  assert.ok(other.candidates.some((c) => /Launcher\.exe$/.test(c)));
});

const CYBERPUNK_INFO = JSON.stringify({
  gameId: '1423049311',
  name: 'Cyberpunk 2077',
  playTasks: [
    { category: 'launcher', isPrimary: true, name: 'Cyberpunk 2077', path: 'REDprelauncher.exe', type: 'FileTask' },
    { category: 'game', isHidden: true, name: 'Cyberpunk 2077', path: 'bin\\x64\\Cyberpunk2077.exe', type: 'FileTask' },
  ],
});

test('GOG: Cyberpunk 2077 starts bin\\x64\\Cyberpunk2077.exe, not REDprelauncher; DLC skipped', () => {
  const dir = path.join(root, 'GOG Games', 'Cyberpunk 2077');
  file(path.join(dir, 'REDprelauncher.exe'), 1500);
  file(path.join(dir, 'bin', 'x64', 'Cyberpunk2077.exe'), 60_000);
  file(path.join(dir, 'unins000.exe'), 90_000);
  file(path.join(dir, 'goggame-1423049311.info'), 0, CYBERPUNK_INFO);
  // Shaped like the registry on Bas's laptop.
  const entries: GogRegistryEntry[] = [
    { key: '1423049311', gameName: 'Cyberpunk 2077', gameID: '1423049311', exe: path.join(dir, 'REDprelauncher.exe'), path: dir, workingDir: dir, launchParam: '', dependsOn: '' },
    { key: '1597316373', gameName: 'Cyberpunk 2077 REDmod', gameID: '1597316373', path: dir, dependsOn: '1423049311' },
  ];
  const { games } = scanGog(entries);
  assert.equal(games.length, 1);
  const g = games[0];
  assert.equal(g.id, 'gog:1423049311');
  assert.equal(g.exe, path.join(dir, 'bin', 'x64', 'Cyberpunk2077.exe'));
  assert.equal(g.cwd, path.join(dir, 'bin', 'x64'));
  assert.equal(g.defaultMode, 'exe');
  assert.deepEqual(g.processNames, ['cyberpunk2077.exe']);
  assert.ok(g.candidates.includes(path.join(dir, 'REDprelauncher.exe')));
});

test('GOG without an .info file: a launcher in the registry gives way to the biggest real exe', () => {
  const dir = path.join(root, 'GOG Games', 'Witcher');
  file(path.join(dir, 'REDprelauncher.exe'), 1500);
  file(path.join(dir, 'bin', 'x64', 'witcher3.exe'), 40_000);
  file(path.join(dir, 'unins000.exe'), 90_000);
  file(path.join(dir, '_CommonRedist', 'vcredist_x64.exe'), 99_000);
  const { games } = scanGog([{ key: '1', gameName: 'The Witcher 3', gameID: '1', exe: path.join(dir, 'REDprelauncher.exe'), path: dir, launchParam: '-x' }]);
  assert.equal(games[0].exe, path.join(dir, 'bin', 'x64', 'witcher3.exe'));
  assert.equal(games[0].args, '', 'the launcher’s arguments are not handed to the game');
});

test('GOG: a plain game keeps its registry exe, arguments and working folder', () => {
  const dir = path.join(root, 'GOG Games', 'Plain');
  file(path.join(dir, 'plain.exe'), 500);
  const { games } = scanGog([{ key: '2', gameName: 'Plain', gameID: '2', exe: path.join(dir, 'plain.exe'), path: dir, workingDir: dir, launchParam: '-nointro' }]);
  assert.equal(games[0].exe, path.join(dir, 'plain.exe'));
  assert.equal(games[0].args, '-nointro');
  assert.equal(games[0].cwd, dir);
});

test('Epic: LaunchExecutable + LaunchCommand; DLC, engines and half installs skipped', () => {
  const manifests = path.join(root, 'Epic', 'Manifests');
  const install = path.join(root, 'Epic Games', 'Fake');
  file(path.join(install, 'Binaries', 'Win64', 'Fake.exe'), 2000);
  const item = (name: string, m: Record<string, unknown>) => file(path.join(manifests, `${name}.item`), 0, JSON.stringify(m));
  item('a', { DisplayName: 'Fake Game', AppName: 'FakeApp', CatalogNamespace: 'ns', CatalogItemId: 'item', InstallLocation: install, LaunchExecutable: 'Binaries/Win64/Fake.exe', LaunchCommand: '-skipintro', AppCategories: ['public', 'games'] });
  item('b', { DisplayName: 'Fake DLC', AppName: 'FakeDlc', MainGameAppName: 'FakeApp', InstallLocation: install, LaunchExecutable: 'Binaries/Win64/Fake.exe' });
  item('c', { DisplayName: 'Unreal Engine', AppName: 'UE_5', InstallLocation: install, LaunchExecutable: 'Binaries/Win64/Fake.exe', AppCategories: ['engines'] });
  item('d', { DisplayName: 'Half', AppName: 'Half', InstallLocation: install, LaunchExecutable: 'x.exe', bIsIncompleteInstall: true });
  const { games } = scanEpic(manifests);
  assert.equal(games.length, 1);
  assert.equal(games[0].id, 'epic:FakeApp');
  assert.equal(games[0].exe, path.join(install, 'Binaries', 'Win64', 'Fake.exe'));
  assert.equal(games[0].args, '-skipintro');
  assert.equal(games[0].uri, 'com.epicgames.launcher://apps/ns%3Aitem%3AFakeApp?action=launch&silent=true');
});

test('launcher names and exe choice', () => {
  for (const n of ['REDprelauncher.exe', 'REDlauncher.exe', 'Launcher.exe', 'GameLauncher.exe', 'dowser.exe']) assert.ok(isLauncherExe(n), n);
  for (const n of ['Cyberpunk2077.exe', 'witcher3.exe', 'eldenring.exe', 'start_protected_game.exe']) assert.ok(!isLauncherExe(n), n);
  const dir = path.join(root, 'choose');
  const launcher = file(path.join(dir, 'Launcher.exe'), 10);
  assert.deepEqual(chooseExe([launcher], dir), { exe: launcher, candidates: [launcher] }, 'only a launcher: better than nothing');
  assert.deepEqual(chooseExe([path.join(dir, 'missing.exe')], path.join(root, 'nowhere')), { exe: null, candidates: [] });
});

test('reg query output', () => {
  const out = '\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    c:/program files (x86)/steam\r\n    Empty    REG_SZ    \r\n';
  assert.equal(parseRegValue(out, 'SteamPath'), 'c:/program files (x86)/steam');
  assert.equal(parseRegValue(out, 'empty'), '');
  assert.equal(parseRegValue(out, 'Nope'), null);
});

test('arguments split like a command line', () => {
  assert.deepEqual(splitArgs('-a "b c" d'), ['-a', 'b c', 'd']);
  assert.deepEqual(splitArgs('  --launcher-skip   -skipStartScreen '), ['--launcher-skip', '-skipStartScreen']);
  assert.deepEqual(splitArgs('-path="C:\\Program Files\\x" ""'), ['-path=C:\\Program Files\\x', '']);
  assert.deepEqual(splitArgs(''), []);
});

test('running games from tasklist', () => {
  const procs = parseTasklist('"System Idle Process","0","Services","0","8 K"\r\n"Cyberpunk2077.exe","4242","Console","1","4,000,000 K"\r\n');
  assert.deepEqual(procs[1], { name: 'cyberpunk2077.exe', pid: 4242 });
  assert.deepEqual(matchRunning(procs, [{ id: 'gog:1', names: ['Cyberpunk2077.exe'] }, { id: 'steam:2', names: ['other.exe'] }]), [{ id: 'gog:1', pid: 4242, exe: 'cyberpunk2077.exe' }]);
});

test('the adapter on the TV PC’s subnet is the one to wake', () => {
  const nics = [
    { name: 'Wi-Fi', mac: 'aa:aa:aa:aa:aa:aa', address: '192.168.2.40', netmask: '255.255.255.0' },
    { name: 'vEthernet', mac: 'bb:bb:bb:bb:bb:bb', address: '172.20.0.1', netmask: '255.255.240.0' },
  ];
  assert.deepEqual(
    markPrimary(nics, '192.168.2.72').map((n) => n.primary),
    [true, false],
  );
  assert.deepEqual(
    markPrimary(nics, '127.0.0.1').map((n) => n.primary),
    [false, false],
  );
});

// ── Battle.net: uninstall entries + product.db (protobuf), shaped like the real ones on Bas's PC.
function pbVarint(n: number): Buffer {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}
const pbField = (no: number, value: Buffer | string) => {
  const b = typeof value === 'string' ? Buffer.from(value, 'utf8') : value;
  return Buffer.concat([pbVarint(no * 8 + 2), pbVarint(b.length), b]);
};
const pbInstall = (uid: string, code: string, installPath: string) =>
  pbField(1, Buffer.concat([pbField(1, uid), pbField(2, code), pbField(3, Buffer.concat([pbField(1, installPath), pbField(2, 'EU')])), Buffer.from([0x38, 0x01])]));

test('Battle.net: games from uninstall entries and product.db, started through Battle.net', async () => {
  const { readProductDb, scanBattleNet, uidOf } = await import('../src/scan/battlenet');
  const bnet = file(path.join(root, 'Battle.net', 'Battle.net.exe'), 100);
  const wow = path.join(root, 'World of Warcraft');
  file(path.join(wow, 'World of Warcraft Launcher.exe'), 5000);
  file(path.join(wow, '_anniversary_', 'WoWClassic.exe'), 90_000);
  file(path.join(wow, '_forever_', 'Wow.exe'), 80_000);
  // Each flavour folder names its product code (the biggest exe alone would pick WoWClassic for wowf).
  file(path.join(wow, '_anniversary_', '.flavor.info'), 0, 'Product Flavor!STRING:0\nwow_anniversary\n');
  file(path.join(wow, '_forever_', '.flavor.info'), 0, 'Product Flavor!STRING:0\nwowf\n');
  const ow = path.join(root, 'Overwatch');
  file(path.join(ow, 'Overwatch Launcher.exe'), 5000);
  file(path.join(ow, '_retail_', 'Overwatch.exe'), 70_000);
  const db = Buffer.concat([
    pbInstall('agent', 'agent', 'C:/ProgramData/Battle.net/Agent'),
    pbInstall('battle.net', 'bna', path.dirname(bnet)),
    pbInstall('wow_classic_anniversary', 'wow_anniversary', wow),
    pbInstall('wowf', 'wowf', wow),
  ]);
  assert.deepEqual(
    readProductDb(db).map((d) => d.code),
    ['agent', 'bna', 'wow_anniversary', 'wowf'],
  );
  const un = (uid: string, name: string, dir: string, icon: string) => ({
    key: name,
    DisplayName: name,
    InstallLocation: dir,
    DisplayIcon: icon,
    UninstallString: `"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=${uid} --displayname="${name}"`,
  });
  const entries = [
    un('battle.net', 'Battle.net', path.dirname(bnet), bnet),
    un('wow_classic_anniversary', 'Burning Crusade Anniversary', wow, path.join(wow, '_anniversary_', 'WoWClassic.exe')),
    un('prometheus', 'Overwatch', ow, `"${path.join(ow, 'Overwatch Launcher.exe')}",0`),
  ];
  assert.equal(uidOf(entries[1].UninstallString), 'wow_classic_anniversary');
  const { games } = scanBattleNet(entries, { productDb: db, launcher: bnet });
  const byId = Object.fromEntries(games.map((g) => [g.id, g]));
  assert.deepEqual(Object.keys(byId).sort(), ['battlenet:prometheus', 'battlenet:wow_classic_anniversary', 'battlenet:wowf']);

  const anniversary = byId['battlenet:wow_classic_anniversary'];
  assert.equal(anniversary.name, 'Burning Crusade Anniversary');
  assert.equal(anniversary.defaultMode, 'store');
  assert.deepEqual(anniversary.storeLaunch, { exe: bnet, args: '--exec="launch wow_anniversary"' }, 'product.db’s code');
  assert.deepEqual(anniversary.processNames, ['wowclassic.exe']);

  const overwatch = byId['battlenet:prometheus'];
  assert.equal(overwatch.storeLaunch?.args, '--exec="launch Pro"', 'known code when product.db has none');
  assert.equal(overwatch.exe, path.join(ow, '_retail_', 'Overwatch.exe'), 'the launcher icon gives way to the game');

  assert.equal(byId['battlenet:wowf'].name, 'World of Warcraft: Forever', 'product.db only: a known name');
  assert.equal(byId['battlenet:wowf'].exe, path.join(wow, '_forever_', 'Wow.exe'));

  // Without Battle.net.exe: the game's own exe.
  const direct = scanBattleNet(entries, { productDb: db, launcher: null }).games.find((g) => g.id === 'battlenet:prometheus')!;
  assert.equal(direct.defaultMode, 'exe');
  assert.equal(direct.storeLaunch, null);
  assert.deepEqual(readProductDb(Buffer.from([0xff, 0xff, 0xff])), [], 'junk is no crash');
});

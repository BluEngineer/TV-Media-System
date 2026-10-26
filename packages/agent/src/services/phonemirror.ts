// Phone mirror (Home's Mirror tile): an Android phone full screen on the TV over Wi-Fi, with
// scrcpy (and the adb that comes with it). Android 11+ "Wireless debugging" needs no cable.
// Pairing is once per phone: the TV shows a QR code that the phone scans in Developer options →
// Wireless debugging → "Pair device with QR code"; the phone then announces itself on the
// network (mDNS) and adb pairs with the password from the QR. After that adb finds the phone by
// itself whenever Wireless debugging is on, and scrcpy shows it, sound included, until it is
// closed or the phone goes away.

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import type { PhoneMirrorState } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { dirs } from '../paths';
import { findTool } from '../win/tools';
import { findWindow, fitToTv } from '../win/windows';
import { browse } from './mdns';

const log = createLog('phone-mirror');
const PAIRED_FILE = path.join(dirs.data, 'phone-mirror.json');
/** How long the QR waits for a phone to scan it. */
const PAIR_TIMEOUT = 3 * 60_000;
/** How long Mirror looks for the phone on the network before it says why it can't. */
const FIND_TIMEOUT = 10_000;
/** After that, how long it keeps looking in the background (the TV shows what to do meanwhile). */
const WATCH_TIME = 3 * 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface MdnsService {
  name: string;
  type: 'pairing' | 'connect';
  /** ip:port */
  address: string;
}

export interface AdbDevice {
  serial: string;
  /** device (ready), unauthorized, offline… */
  state: string;
  model: string | null;
}

/** `adb mdns services`: "adb-R58M-x1y2\t_adb-tls-connect._tcp\t192.168.1.23:37415" per line. */
export function parseMdnsServices(out: string): MdnsService[] {
  const list: MdnsService[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [name, kind, address] = line.trim().split(/\s+/);
    if (!name || !kind || !address || !/:\d+$/.test(address)) continue;
    const type = kind.includes('adb-tls-pairing') ? 'pairing' : kind.includes('adb-tls-connect') ? 'connect' : null;
    if (type) list.push({ name, type, address });
  }
  return list;
}

/** `adb devices -l`: "adb-R58M-x1y2._adb-tls-connect._tcp  device product:o1s model:SM_G991B device:o1s transport_id:2". */
export function parseDevices(out: string): AdbDevice[] {
  const list: AdbDevice[] = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const [serial, state, ...rest] = line.trim().split(/\s+/);
    if (!serial || !state) continue;
    const model = rest.find((p) => p.startsWith('model:'))?.slice(6).replace(/_/g, ' ') ?? null;
    list.push({ serial, state, model });
  }
  return list;
}

/** What "Pair device with QR code" scans: the name the phone announces itself under, and the pairing password. */
export function pairingQrText(name: string, password: string): string {
  return `WIFI:T:ADB;S:${name};P:${password};;`;
}

/** The last error scrcpy logged ("ERROR: Device disconnected"), for a mirror that ended at once. */
export function scrcpyError(logText: string): string | null {
  const lines = logText.split(/\r?\n/).filter((l) => /^ERROR:/.test(l.trim()));
  return lines.at(-1)?.trim().replace(/^ERROR:\s*/, '') ?? null;
}

interface PairedFile {
  phones: { guid: string; at: number }[];
  lastAddress?: string;
}

export class PhoneMirrorService {
  /** Bumped by every new pairing, search or cancel: older loops see it and stop. */
  private turn = 0;
  private startedAt = 0;
  private filler: NodeJS.Timeout | null = null;
  readonly logFile = path.join(dirs.logs, 'scrcpy.log');

  constructor(private ctx: Ctx) {}

  start(): void {
    this.set({ paired: this.pairedPhones().length > 0 });
    // A mirror that outlived an agent restart: look after it again.
    if (findWindow({ exeNames: ['scrcpy.exe'] })) this.shown();
  }

  /** adb from scrcpy's own folder (it ships one), else any on the PATH. */
  private adb(): string | null {
    const scrcpy = findTool('scrcpy.exe');
    const beside = scrcpy ? path.join(path.dirname(scrcpy), 'adb.exe') : null;
    return beside && fs.existsSync(beside) ? beside : findTool('adb.exe');
  }

  private run(args: string[], timeout = 15_000): Promise<string> {
    const adb = this.adb();
    if (!adb) return Promise.reject(new Error('scrcpy is not installed (it brings adb)'));
    return new Promise((resolve, reject) => {
      execFile(adb, args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
        const out = `${stdout}${stderr}`;
        if (err) reject(new Error(out.trim() || err.message));
        else resolve(out);
      });
    });
  }

  /**
   * A phone to mirror: one adb already has, else a paired phone found on the network. Null when
   * there is none: never paired goes straight to the QR, otherwise the TV says what to check.
   */
  async connect(): Promise<AdbDevice | null> {
    const mine = ++this.turn;
    this.set({ status: 'connecting', qr: null, message: 'Looking for your phone on the Wi-Fi…' });
    const until = Date.now() + FIND_TIMEOUT;
    let unauthorized = false;
    while (mine === this.turn && Date.now() < until) {
      const found = await this.findOnce();
      if (mine !== this.turn) return null;
      if (found.ready) {
        this.set({ device: found.ready.model ?? found.ready.serial, message: `Starting ${found.ready.model ?? 'your phone'}…` });
        return found.ready;
      }
      unauthorized ||= found.unauthorized;
      await sleep(1000);
    }
    if (mine !== this.turn) return null;
    if (!this.pairedPhones().length) {
      void this.pair();
      return null;
    }
    this.set({
      status: 'error',
      message: unauthorized
        ? 'Your phone is asking whether to allow debugging: tap Allow on it.'
        : 'Can’t find your phone yet. On it, switch Wireless debugging off and on again (that’s when it announces itself), on this Wi-Fi.',
    });
    void this.watch(mine);
    return null;
  }

  /**
   * One look for a phone that's ready: what adb has, else paired phones seen on the network
   * (adb's discovery and ours) or at their last address. Some networks or phones drop the
   * queries that ask for it, so a phone is often only seen when it announces itself: when
   * Wireless debugging is switched on.
   */
  private async findOnce(): Promise<{ ready: AdbDevice | null; unauthorized: boolean }> {
    let devices = parseDevices(await this.run(['devices', '-l']).catch(() => ''));
    let ready = devices.find((d) => d.state === 'device') ?? null;
    if (!ready) {
      const fromAdb = parseMdnsServices(await this.run(['mdns', 'services']).catch(() => '')).filter((s) => s.type === 'connect');
      const fromUs = await browse('_adb-tls-connect._tcp.local', 800).catch(() => []);
      const last = this.lastAddress();
      const tries = [...new Set([...fromAdb.map((s) => s.address), ...fromUs.map((h) => `${h.address}:${h.port}`), ...(last ? [last] : [])])];
      for (const address of tries) {
        if (devices.some((d) => d.serial === address && d.state === 'device')) continue;
        const out = await this.run(['connect', address], 6000).catch((e: Error) => e.message);
        if (/connected to/i.test(out) && !/fail|cannot|unable/i.test(out)) {
          log.info('Phone found', { address });
          this.rememberAddress(address);
        } else {
          // A failed connect leaves an "offline" entry that adb keeps retrying.
          await this.run(['disconnect', address], 5000).catch(() => '');
        }
      }
      if (tries.length) {
        devices = parseDevices(await this.run(['devices', '-l']).catch(() => ''));
        ready = devices.find((d) => d.state === 'device') ?? null;
      }
    }
    return { ready, unauthorized: devices.some((d) => d.state === 'unauthorized') };
  }

  /** While the TV says it can't find the phone, keep looking, and mirror it the moment it turns up. */
  private async watch(mine: number): Promise<void> {
    const until = Date.now() + WATCH_TIME;
    while (mine === this.turn && this.ctx.hub.s.phoneMirror.status === 'error' && Date.now() < until) {
      await sleep(2000);
      if (mine !== this.turn) return;
      const { ready } = await this.findOnce();
      if (ready && mine === this.turn) {
        log.info('Phone turned up: mirroring it', { serial: ready.serial });
        await this.ctx.apps.launch('mirror').catch((e) => this.set({ status: 'error', message: errMsg(e) }));
        return;
      }
    }
  }

  /** Shows the pairing QR on the TV and pairs with the phone that scans it, then mirrors it. */
  async pair(): Promise<void> {
    if (!this.adb()) throw new Error('scrcpy is not installed');
    const mine = ++this.turn;
    const name = `tvos-${crypto.randomBytes(4).toString('hex')}`;
    const password = crypto.randomBytes(9).toString('base64url');
    // Dark on light with a quiet zone: the scanner in Android's Settings is fussier than a camera app.
    const qr = await QRCode.toString(pairingQrText(name, password), { type: 'svg', margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    this.set({ status: 'pairing', qr, message: null });
    log.info('Pairing: waiting for a phone to scan the code', { name });
    const until = Date.now() + PAIR_TIMEOUT;
    while (mine === this.turn && Date.now() < until) {
      const svc = parseMdnsServices(await this.run(['mdns', 'services']).catch(() => '')).find((s) => s.type === 'pairing' && s.name === name);
      if (svc) {
        this.set({ message: 'Pairing…' });
        const out = await this.run(['pair', svc.address, password], 20_000).catch((e: Error) => e.message);
        if (mine !== this.turn) return;
        if (!/Successfully paired/i.test(out)) {
          log.warn('Pairing failed', { out: out.trim() });
          this.set({ status: 'error', qr: null, message: `Pairing didn’t work (${out.trim().split(/\r?\n/).at(-1)}). Press Pair a phone to try again.` });
          return;
        }
        const guid = /guid=([^\]\s]+)/.exec(out)?.[1] ?? svc.address;
        this.remember(guid);
        log.info('Phone paired', { guid });
        this.set({ paired: true, qr: null, message: 'Paired. Connecting…' });
        // adb connects to the phone it just paired with by itself; then mirror it straight away.
        await sleep(1500);
        if (mine === this.turn) await this.ctx.apps.launch('mirror').catch((e) => this.set({ status: 'error', message: errMsg(e) }));
        return;
      }
      await sleep(1000);
    }
    if (mine === this.turn) this.set({ status: 'error', qr: null, message: 'No phone scanned the code in time. Press Pair a phone to show it again.' });
  }

  cancel(): void {
    this.turn++;
    this.set({ status: 'idle', qr: null, message: null });
  }

  /** scrcpy's arguments for a phone: borderless (the agent makes it fill the TV), screen kept on, its sound on the TV. */
  scrcpyArgs(phone: AdbDevice): string[] {
    return [`--serial=${phone.serial}`, '--stay-awake', '--window-borderless', '--window-title=Phone', '--no-window-aspect-ratio-lock', '--disable-screensaver'];
  }

  /** scrcpy's window is on the TV. */
  shown(): void {
    this.startedAt = Date.now();
    this.set({ status: 'running', message: null });
    this.keepFilling();
  }

  /**
   * scrcpy fits its window to the phone each time it rotates, at the same zoom: turning a portrait
   * phone sideways left a landscape window a quarter of the TV. Put it back over the whole TV.
   */
  private keepFilling(): void {
    this.stopFilling();
    this.filler = setInterval(() => {
      const w = findWindow({ exeNames: ['scrcpy.exe'] });
      if (!w) {
        // Gone without us seeing it exit (started before an agent restart).
        this.stopFilling();
        if (this.ctx.hub.s.phoneMirror.status === 'running') this.set({ status: 'idle', message: null });
        return;
      }
      if (fitToTv(w.hwnd, this.ctx.shell.hwnd)) log.debug('Mirror resized itself (phone rotated): full TV again');
    }, 400);
  }

  private stopFilling(): void {
    if (this.filler) clearInterval(this.filler);
    this.filler = null;
  }

  /** scrcpy quit: closed on purpose (Home, Back), or the phone went away. Ending at once means something is wrong. */
  ended(code: number | null): void {
    this.stopFilling();
    const s = this.ctx.hub.s.phoneMirror;
    if (s.status !== 'running' && s.status !== 'connecting') return;
    const early = s.status === 'connecting' || Date.now() - this.startedAt < 5000;
    if (code && early) {
      const why = scrcpyError(fs.existsSync(this.logFile) ? fs.readFileSync(this.logFile, 'utf8') : '');
      log.warn('Mirror ended at once', { code, why });
      this.set({ status: 'error', message: `The mirror stopped${why ? `: ${why}` : ''}. Unlock your phone and press Try again.` });
    } else {
      this.set({ status: 'idle', message: null });
    }
  }

  private pairedPhones(): PairedFile['phones'] {
    return this.readFile().phones ?? [];
  }

  private readFile(): PairedFile {
    try {
      return JSON.parse(fs.readFileSync(PAIRED_FILE, 'utf8')) as PairedFile;
    } catch {
      return { phones: [] };
    }
  }

  private remember(guid: string): void {
    const file = this.readFile();
    file.phones = [...(file.phones ?? []).filter((p) => p.guid !== guid), { guid, at: Date.now() }];
    fs.writeFileSync(PAIRED_FILE, JSON.stringify(file, null, 2));
  }

  /** Where the phone was last reached (ip:port): good until Wireless debugging is switched off. */
  private lastAddress(): string | null {
    return this.readFile().lastAddress ?? null;
  }

  private rememberAddress(address: string): void {
    const file = this.readFile();
    if (file.lastAddress === address) return;
    file.lastAddress = address;
    fs.writeFileSync(PAIRED_FILE, JSON.stringify(file, null, 2));
  }

  private set(patch: Partial<PhoneMirrorState>): void {
    this.ctx.hub.update((s) => {
      Object.assign(s.phoneMirror, patch);
    });
  }
}

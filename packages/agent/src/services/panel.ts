// Panel control over MDC (§5.7): connection lifecycle, read-back of real panel
// state, live setters, picture presets (§5.6) incl. Game bound to HDMI 2, PiP,
// and the gamma-ramp fallback when the panel is unreachable.

import {
  asciiValue, canonicalInput, CMD, cornerFromCode, CORNER_TO_CODE, EDIT_NAME_GAME, MdcClient, MdcError, MockPanelServer,
  PIP_SIZE, PIP_SIZE_TO_CODE, pipSizeFromCode, toneFromCode, TONE_TO_CODE,
} from '@tvos/mdc';
import { warmthToTemp, type ColorTone, type Corner, type InputSource, type PanelPicture, type PipSize, type PowerState, type Preset } from '@tvos/shared';
import type { Ctx } from '../ctx';
import { createLog, errMsg } from '../log';
import { resetGamma, setGamma } from '../win/gamma';

const log = createLog('panel');

/** For commands the panel confirms slowly: the PH55 acks an input switch after ~5.5 s. */
const SLOW_MS = 10_000;
/** How often the panel's power is read (the TV's own remote should show up within seconds). */
const POWER_POLL_MS = 3000;
/** After power-on the PH55 drops the connection and needs up to a minute before it answers again. */
const BOOT_MS = 90_000;

export interface NightColor {
  tone: ColorTone;
  temp: number | null;
  warmth: number;
}

export class PanelService {
  private client: MdcClient | null = null;
  private mock: MockPanelServer | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  /** Power is read every few seconds on its own, so the TV's own remote shows up quickly. */
  private powerTimer: NodeJS.Timeout | null = null;
  private powerPolling = false;
  private powerMisses = 0;
  private fallbackTimer: NodeJS.Timeout | null = null;
  private night: NightColor | null = null;
  private lastMdcKey = '';
  /** False when the panel refuses colour tone (the PH55 does on its HDMI input); colour then goes through colour temperature. */
  private toneSupported = true;
  /** Panel power as the panel reports it, and its screen-off flag; "TV off" can be either. */
  private powered = false;
  private screenOff = false;
  /** Last picture values read from or written to the panel. */
  picture: Partial<PanelPicture> = {};

  constructor(private ctx: Ctx) {}

  get online(): boolean {
    return !!this.client?.online;
  }

  async start(): Promise<void> {
    this.syncPresetSummaries();
    this.ctx.presetsStore.on('change', () => this.syncPresetSummaries());
    this.ctx.config.on('change', (c) => {
      const key = JSON.stringify(c.mdc);
      if (key !== this.lastMdcKey) void this.connect();
    });
    const cfg = this.ctx.config.get();
    this.ctx.hub.update((s) => {
      s.picture.preset = cfg.picture.preset;
      s.picture.mediaPreset = cfg.picture.mediaPreset;
      s.panel.pip.corner = cfg.ui.pip.corner;
      s.panel.pip.size = cfg.ui.pip.size;
    });
    await this.connect();
  }

  stop(): void {
    this.client?.stop();
    void this.mock?.close();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.powerTimer) clearInterval(this.powerTimer);
  }

  private syncPresetSummaries(): void {
    const presets = this.ctx.presetsStore.get();
    this.ctx.hub.update((s) => {
      s.picture.presets = presets.map((p) => ({ id: p.id, name: p.name, locked: p.locked, input: p.input }));
    });
  }

  private async connect(): Promise<void> {
    const cfg = this.ctx.config.get().mdc;
    this.lastMdcKey = JSON.stringify(cfg);
    this.client?.stop();
    this.client = null;
    if (this.mock) {
      await this.mock.close();
      this.mock = null;
    }
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.powerTimer) clearInterval(this.powerTimer);

    let host = cfg.host;
    let port = cfg.port;
    if (cfg.mode === 'mock') {
      this.mock = new MockPanelServer({ port: 0, host: '127.0.0.1', displayId: cfg.displayId, log: (m) => log.debug(`mock ${m}`) });
      port = await this.mock.listen();
      host = '127.0.0.1';
      this.mock.state.input = cfg.inputs.media;
      log.info('Using the built-in mock panel', { port });
    }

    const client = new MdcClient({
      host,
      port,
      displayId: cfg.displayId,
      tls: cfg.tls,
      pin: cfg.pin,
      log: (level, msg, data) => log[level](msg, data),
    });
    this.client = client;
    client.on('online', () => void this.onOnline(client));
    client.on('offline', () => this.onOffline());
    client.start();
    this.ctx.hub.update((s) => {
      s.panel.mock = cfg.mode === 'mock';
      s.panel.online = false;
    });
    // If the panel doesn't answer soon, switch to the software fallback.
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = setTimeout(() => {
      if (!this.online) this.applyFallback();
    }, 6000);
  }

  private async onOnline(client: MdcClient): Promise<void> {
    if (client !== this.client) return;
    log.info('Panel online');
    resetGamma();
    this.ctx.hub.update((s) => {
      s.panel.online = true;
      s.panel.fallback = false;
    });
    await this.readBack();
    // The app controls the input (§5.7): keep the panel's auto source switching off.
    if (this.ctx.config.get().mdc.forceAutoSourceOff) {
      await client.set(CMD.AUTO_SOURCE, [0], { subcmd: 0x81 }).catch((e) => log.debug('Auto source switch off not accepted', { error: errMsg(e) }));
    }
    // Re-assert the colour state we want (night light may have changed while offline).
    await this.applyColor().catch(() => undefined);
    const pollMs = Math.max(3, this.ctx.config.get().mdc.pollSec) * 1000;
    this.pollTimer = setInterval(() => void this.poll(), pollMs);
    if (this.powerTimer) clearInterval(this.powerTimer);
    this.powerTimer = setInterval(() => void this.pollPower(), POWER_POLL_MS);
    this.ctx.health?.resolve('mdc');
  }

  private onOffline(): void {
    log.warn('Panel offline');
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.powerTimer) clearInterval(this.powerTimer);
    this.pollTimer = this.powerTimer = null;
    this.ctx.hub.update((s) => {
      s.panel.online = false;
      // Not answering: it may have been switched off at the wall or with its own remote.
      s.panel.power = 'unknown';
    });
    this.applyFallback();
  }

  /** Software fallback: Windows gamma ramp for brightness + warmth (§5.7). */
  applyFallback(): void {
    if (this.online) return;
    const s = this.ctx.hub.s;
    const brightness = 0.35 + 0.65 * (s.panel.backlight / 100);
    const warmth = this.night ? this.night.warmth / 100 : 0;
    const ok = setGamma(brightness, warmth);
    this.ctx.hub.update((st) => {
      st.panel.fallback = ok;
    });
    this.ctx.health?.raise('mdc', 'warn', 'panel', `Panel unreachable at ${this.ctx.config.get().mdc.host}:${this.ctx.config.get().mdc.port}; using software brightness`);
  }

  private async tryGet(cmd: number, opts: { subcmd?: number } = {}): Promise<number[] | null> {
    try {
      return (await this.client?.get(cmd, opts)) ?? null;
    } catch (e) {
      log.debug('MDC get failed', { cmd: `0x${cmd.toString(16)}`, error: errMsg(e) });
      return null;
    }
  }

  /** Asks whether the panel accepts colour tone on the current input; only a NAK (not a timeout) counts as "no". */
  private async probeTone(): Promise<void> {
    try {
      await this.client?.get(CMD.COLOR_TONE);
      this.toneSupported = true;
    } catch (e) {
      if (e instanceof MdcError && e.code === 'nak') this.toneSupported = false;
    }
  }

  private inputFromCode(code: number): InputSource {
    return canonicalInput(code) === this.ctx.config.get().mdc.inputs.game ? 'game' : 'media';
  }

  /** Reads everything we display back from the panel so the UI reflects reality. */
  async readBack(): Promise<void> {
    const status = await this.tryGet(CMD.STATUS);
    const power = await this.readPower();
    const video = await this.tryGet(CMD.VIDEO);
    // Some inputs refuse VIDEO (the PH55's HDMI input does); RGB and SHARPNESS carry the same values.
    const rgb = video ? null : await this.tryGet(CMD.RGB);
    const sharp = video ? null : await this.tryGet(CMD.SHARPNESS);
    await this.probeTone();
    const lamp = await this.tryGet(CMD.MANUAL_LAMP);
    const pipOn = await this.tryGet(CMD.PIP_ONOFF);
    const pipLoc = pipOn?.[0] ? await this.tryGet(CMD.PIP_LOCATE) : null;
    const pipSize = pipOn?.[0] ? await this.tryGet(CMD.PIP_SIZE) : null;
    const model = await this.tryGet(CMD.MODEL_NAME);
    const serial = await this.tryGet(CMD.SERIAL_NUMBER);
    const sw = await this.tryGet(CMD.SOFTWARE_VERSION);
    const standby = await this.tryGet(CMD.NETWORK_STANDBY);
    const mode = await this.tryGet(CMD.PICTURE_MODE);

    if (video) {
      this.picture = {
        ...this.picture,
        contrast: video[0],
        brightness: video[1],
        sharpness: video[2],
        color: video[3],
        tint: video[4],
        colorTone: toneFromCode(video[5]),
        colorTemp: video[6],
      };
    } else if (rgb) {
      this.picture = { ...this.picture, contrast: rgb[0], brightness: rgb[1], colorTone: toneFromCode(rgb[2]), colorTemp: rgb[3] };
      if (sharp) this.picture.sharpness = sharp[0];
    }
    const colour = video ? { tone: video[5], temp: video[6] } : rgb ? { tone: rgb[2], temp: rgb[3] } : null;
    if (mode) this.picture.pictureMode = mode[0];
    if (lamp && lamp[0] <= 100) this.picture.backlight = lamp[0];

    this.ctx.hub.update((s) => {
      if (status && power) {
        s.panel.power = power;
        s.panel.volume = status[1];
        s.panel.mute = status[2] === 1;
        s.panel.inputRaw = status[3];
        s.panel.input = this.inputFromCode(status[3]);
      }
      if (colour) {
        s.panel.colorTone = toneFromCode(colour.tone);
        s.panel.colorTemp = colour.temp ?? null;
      }
      if (lamp && lamp[0] <= 100) s.panel.backlight = lamp[0];
      if (pipOn) s.panel.pip.on = pipOn[0] === 1;
      if (pipLoc) s.panel.pip.corner = cornerFromCode(pipLoc[0]);
      if (pipSize && pipSize[0] !== PIP_SIZE.OFF) s.panel.pip.size = pipSizeFromCode(pipSize[0]);
      s.panel.info = {
        model: model ? asciiValue(model) : s.panel.info.model,
        serial: serial ? asciiValue(serial) : s.panel.info.serial,
        firmware: sw ? asciiValue(sw) : s.panel.info.firmware,
        networkStandby: standby ? standby[0] === 1 : s.panel.info.networkStandby,
      };
    });
    if (status) this.ctx.audio?.syncTvVolume(status[1], status[2] === 1);
    // Remember the panel's own daytime colour temperature, so the blue-light filter can go back to it.
    if (!this.toneSupported && !this.night && colour?.temp && this.ctx.config.get().picture.dayColorTemp === null) {
      const day = colour.temp;
      this.ctx.config.update((c) => {
        c.picture.dayColorTemp = day;
      });
      log.info('Saved the panel colour temperature as the daytime value', { temp: day });
    }
    if (standby && standby[0] !== 1) {
      this.ctx.health?.raise('standby', 'warn', 'panel', 'Network Standby is off on the panel: "TV on" over MDC will not work while it is off');
    }
  }

  /**
   * Asks the panel whether it's on, with the power query (0x11), which also answers in
   * standby (STATUS may not), and folds in the screen-off flag (0xF9): "TV off" can be either.
   * Null when the panel doesn't answer.
   */
  private async readPower(): Promise<PowerState | null> {
    const pw = await this.tryGet(CMD.POWER);
    if (!pw) return null;
    this.powered = pw[0] === 1;
    const screen = this.powered ? await this.tryGet(CMD.PANEL) : null;
    if (screen) this.screenOff = screen[0] === 1;
    return this.powered && !this.screenOff ? 'on' : 'off';
  }

  /**
   * Every few seconds: the panel's real power, so switching it off or on with its own remote
   * (or its button) shows on the phone and TV within seconds. Two unanswered reads in a row
   * make it "unknown" rather than keeping the last state.
   */
  private async pollPower(): Promise<void> {
    if (this.powerPolling) return;
    this.powerPolling = true;
    try {
      let power = await this.readPower();
      if (power === null) {
        if (++this.powerMisses < 2) return;
        power = 'unknown';
      } else this.powerMisses = 0;
      const was = this.ctx.hub.s.panel.power;
      if (power === was) return;
      log.info('Panel power changed', { from: was, to: power });
      const next = power;
      this.ctx.hub.update((s) => {
        s.panel.power = next;
      });
    } finally {
      this.powerPolling = false;
    }
  }

  /** Volume, mute and input (power has its own, faster poll). Skipped in standby, where STATUS may not answer. */
  private async poll(): Promise<void> {
    if (!this.powered) return;
    const status = await this.tryGet(CMD.STATUS);
    if (!status) return;
    this.ctx.hub.update((s) => {
      s.panel.volume = status[1];
      s.panel.mute = status[2] === 1;
      s.panel.inputRaw = status[3];
      s.panel.input = this.inputFromCode(status[3]);
    });
    this.ctx.audio?.syncTvVolume(status[1], status[2] === 1);
  }

  private requireOnline(): MdcClient {
    if (!this.client?.online) throw new Error('Panel offline');
    return this.client;
  }

  /** Writes a list of commands in order; NAKs on individual items are logged, not fatal. */
  private async writeMany(list: [number, number[]][]): Promise<string[]> {
    const client = this.requireOnline();
    const failed: string[] = [];
    for (const [cmd, data] of list) {
      try {
        await client.set(cmd, data, { coalesce: true });
      } catch (e) {
        failed.push(`0x${cmd.toString(16)}`);
        log.debug('MDC write failed', { cmd: `0x${cmd.toString(16)}`, data, error: errMsg(e) });
      }
    }
    if (failed.length) log.info('Some panel settings were not accepted', { failed });
    return failed;
  }

  // ───── Setters ─────

  async setBacklight(value: number): Promise<void> {
    const v = clamp(value);
    this.ctx.hub.update((s) => {
      s.panel.backlight = v;
    });
    this.picture.backlight = v;
    if (!this.online) {
      this.applyFallback();
      return;
    }
    await this.requireOnline().set(CMD.MANUAL_LAMP, [v], { coalesce: true });
  }

  async setVolume(value: number): Promise<void> {
    const v = clamp(value);
    this.ctx.hub.update((s) => {
      s.panel.volume = v;
    });
    await this.requireOnline().set(CMD.VOLUME, [v], { coalesce: true });
  }

  async setMute(mute: boolean): Promise<void> {
    this.ctx.hub.update((s) => {
      s.panel.mute = mute;
    });
    await this.requireOnline().set(CMD.MUTE, [mute ? 1 : 0]);
  }

  /** True while the panel itself is powered, even with its screen off. */
  get poweredOn(): boolean {
    return this.powered;
  }

  async setPower(on: boolean): Promise<void> {
    const client = this.requireOnline();
    await client.set(CMD.POWER, [on ? 1 : 0], { timeoutMs: SLOW_MS });
    this.powered = on;
    this.ctx.hub.update((s) => {
      s.panel.power = on ? 'on' : 'off';
    });
  }

  /** Waits until a cold panel has booted; the client reconnects by itself meanwhile. */
  async waitAwake(): Promise<boolean> {
    const until = Date.now() + BOOT_MS;
    while (Date.now() < until) {
      const st = await this.tryGet(CMD.STATUS);
      if (st && st[0] === 1) return true;
      await sleep(500);
    }
    return false;
  }

  /** Screen off/on while the panel keeps running (MDC 0xF9, 1 = off): instant, unlike a cold power-on. */
  async setScreen(on: boolean): Promise<void> {
    await this.requireOnline().set(CMD.PANEL, [on ? 0 : 1]);
    this.screenOff = !on;
    this.ctx.hub.update((s) => {
      s.panel.power = on && this.powered ? 'on' : 'off';
    });
  }

  /** Switches input. HDMI 2 always applies the Game preset; leaving it restores the media preset (§5.6). */
  async setInput(source: InputSource): Promise<void> {
    const cfg = this.ctx.config.get();
    const code = source === 'game' ? cfg.mdc.inputs.game : cfg.mdc.inputs.media;
    // Read before switching: the status poll can already see the new input while the panel confirms (~5.5 s).
    const prev = this.ctx.hub.s.panel.input;
    await this.requireOnline()
      .set(CMD.INPUT_SOURCE, [code], { timeoutMs: SLOW_MS })
      .catch(async (e) => {
        // A missing confirmation is fine as long as the panel did switch.
        const now = await this.tryGet(CMD.INPUT_SOURCE);
        if (!now || canonicalInput(now[0]) !== code) throw e;
      });
    await this.probeTone();
    this.ctx.hub.update((s) => {
      s.panel.input = source;
      s.panel.inputRaw = code;
    });
    if (source === 'game') {
      const game = this.ctx.presetsStore.get().find((p) => p.input === 'game');
      if (prev !== 'game') {
        this.ctx.config.update((c) => {
          c.picture.mediaPreset = this.ctx.hub.s.picture.preset === game?.id ? c.picture.mediaPreset : this.ctx.hub.s.picture.preset;
        });
      }
      if (game) await this.applyPreset(game.id);
      if (cfg.mdc.gameEditName) await this.writeMany([[CMD.EDIT_NAME, [EDIT_NAME_GAME]]]);
    } else if (prev === 'game') {
      await this.applyPreset(this.ctx.config.get().picture.mediaPreset);
    }
    if (this.ctx.hub.s.panel.pip.on) await this.setPip({}); // PiP source follows the main input
    this.ctx.audio?.onInputChanged(source);
  }

  async setPip(change: { on?: boolean; corner?: Corner; size?: PipSize }): Promise<void> {
    const cur = this.ctx.hub.s.panel.pip;
    const next = { on: change.on ?? cur.on, corner: change.corner ?? cur.corner, size: change.size ?? cur.size };
    this.ctx.hub.update((s) => {
      s.panel.pip = next;
    });
    this.ctx.config.update((c) => {
      c.ui.pip = { corner: next.corner, size: next.size };
    });
    if (!this.online) throw new Error('Panel offline');
    const cfg = this.ctx.config.get().mdc;
    const other = this.ctx.hub.s.panel.input === 'game' ? cfg.inputs.media : cfg.inputs.game;
    if (!next.on) {
      await this.writeMany([[CMD.PIP_ONOFF, [0]]]);
      return;
    }
    const failed = await this.writeMany([
      [CMD.PIP_ONOFF, [1]],
      [CMD.PIP_SIZE, [PIP_SIZE_TO_CODE[next.size]]],
      [CMD.PIP_SOURCE, [other]],
      [CMD.PIP_LOCATE, [CORNER_TO_CODE[next.corner]]],
    ]);
    if (failed.includes('0x3c')) throw new Error('The panel refused picture-in-picture for this input combination');
  }

  // ───── Presets and colour ─────

  getPreset(id: string): Preset | undefined {
    return this.ctx.presetsStore.get().find((p) => p.id === id);
  }

  async applyPreset(id: string): Promise<void> {
    const preset = this.getPreset(id);
    if (!preset) throw new Error(`Unknown preset ${id}`);
    if (preset.locked && preset.input === 'game' && this.ctx.hub.s.panel.input !== 'game') {
      throw new Error('The Game preset is bound to HDMI 2');
    }
    if (!preset.locked && this.ctx.hub.s.panel.input === 'game') {
      throw new Error('HDMI 2 is locked to the Game preset');
    }
    this.ctx.hub.update((s) => {
      s.picture.preset = preset.id;
      s.picture.previewing = null;
      if (!preset.locked) s.picture.mediaPreset = preset.id;
    });
    this.ctx.config.update((c) => {
      c.picture.preset = preset.id;
      if (!preset.locked) c.picture.mediaPreset = preset.id;
    });
    await this.writePicture(preset.panel);
  }

  /** Re-applies whatever preset is active (after power-on or reconnect). */
  async applyCurrentPreset(): Promise<void> {
    await this.applyPreset(this.ctx.hub.s.picture.preset).catch((e) => log.warn('Re-applying preset failed', { error: errMsg(e) }));
  }

  /** Live preview from the preset editor: every change goes straight to the panel (§5.8). */
  async previewPicture(presetId: string, panel: PanelPicture): Promise<void> {
    this.ctx.hub.update((s) => {
      s.picture.previewing = presetId;
    });
    await this.writePicture(panel);
  }

  async endPreview(): Promise<void> {
    this.ctx.hub.update((s) => {
      s.picture.previewing = null;
    });
    await this.applyCurrentPreset();
  }

  private async writePicture(p: PanelPicture): Promise<void> {
    this.picture = { ...this.picture, ...p };
    this.ctx.hub.update((s) => {
      s.panel.backlight = p.backlight;
    });
    if (!this.online) {
      this.applyFallback();
      return;
    }
    const list: [number, number[]][] = [];
    if (p.pictureMode !== null && p.pictureMode !== undefined) list.push([CMD.PICTURE_MODE, [p.pictureMode]]);
    list.push(
      [CMD.CONTRAST, [clamp(p.contrast)]],
      [CMD.BRIGHTNESS, [clamp(p.brightness)]],
      [CMD.SHARPNESS, [clamp(p.sharpness)]],
      [CMD.COLOR, [clamp(p.color)]],
      [CMD.TINT, [clamp(p.tint)]],
      [CMD.MANUAL_LAMP, [clamp(p.backlight)]],
    );
    await this.writeMany(list);
    await this.applyColor(p);
  }

  /** Night light hands its colour here; null = use the preset's colour. */
  async setNight(color: NightColor | null): Promise<void> {
    this.night = color;
    if (!this.online) {
      this.applyFallback();
      return;
    }
    await this.applyColor();
  }

  /**
   * Writes colour tone/temperature: the night light wins while active, otherwise
   * the given picture (a preview) or the active preset decides.
   */
  async applyColor(pic?: PanelPicture): Promise<void> {
    if (!this.online) return;
    const base = pic ?? this.getPreset(this.ctx.hub.s.picture.preset)?.panel;
    let tone: ColorTone = this.night ? this.night.tone : (base?.colorTone ?? 'normal');
    let temp = this.night ? this.night.temp : (base?.colorTemp ?? null);
    if (!this.toneSupported) {
      // No colour tone on this input: express everything as a colour temperature.
      if (this.night) temp = this.night.temp ?? warmthToTemp(this.night.warmth);
      else temp = (tone === 'off' ? temp : null) ?? this.ctx.config.get().picture.dayColorTemp;
      tone = 'off';
    }
    const list: [number, number[]][] = this.toneSupported ? [[CMD.COLOR_TONE, [TONE_TO_CODE[tone]]]] : [];
    if (tone === 'off' && temp) list.push([CMD.COLOR_TEMPERATURE, [temp]]);
    await this.writeMany(list);
    this.ctx.hub.update((s) => {
      s.panel.colorTone = tone;
      if (tone === 'off') s.panel.colorTemp = temp;
    });
  }

  /** Raw MDC access for Advanced Settings → Display link diagnostics. */
  async raw(cmd: number, data: number[]): Promise<{ ok: boolean; values?: number[]; error?: string }> {
    try {
      const values = await this.requireOnline().request(cmd, data);
      return { ok: true, values };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.client) return { ok: false, message: 'No MDC client' };
    if (!this.client.online) return { ok: false, message: `Not connected to ${this.client.host}:${this.client.port}` };
    const st = await this.tryGet(CMD.STATUS);
    if (!st) return { ok: false, message: 'Connected, but the panel did not answer a status request (check display ID)' };
    await this.readBack();
    return { ok: true, message: `Panel answered: power ${st[0] ? 'on' : 'off'}, input 0x${st[3].toString(16)}` };
  }

  /** The mock panel's raw state, for the dev "virtual panel" view. */
  mockState(): Record<string, unknown> | null {
    return this.mock ? { ...this.mock.state } : null;
  }
}

function clamp(v: number): number {
  return Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

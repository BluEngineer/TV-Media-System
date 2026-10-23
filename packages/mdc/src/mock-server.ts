// Mock Samsung panel speaking MDC over TCP. Holds fake panel state, answers
// get/set like a PH55 would (as far as the spec tells us) and logs every command.
// Lets the whole system run without the real panel (§9).

import { EventEmitter } from 'node:events';
import net from 'node:net';
import { CMD, INPUT, PIP_SIZE } from './commands';
import { ACK, checksum, FrameParser, HEADER, hex, NAK } from './frame';

export interface MockPanelState {
  power: number;
  volume: number;
  mute: number;
  input: number;
  aspect: number;
  contrast: number;
  brightness: number;
  sharpness: number;
  color: number;
  tint: number;
  colorTone: number;
  colorTemp: number;
  lamp: number;
  pictureMode: number;
  pipOn: number;
  pipSize: number;
  pipSource: number;
  pipLocate: number;
  pipSound: number;
  networkStandby: number;
  autoSource: number;
  /** MDC 0xF9 "panel on/off": 1 = screen off while the set stays on (as on the PH55). */
  screenOff: number;
  editName: Record<number, number>;
  rgb: [number, number, number];
}

export interface MockServerOptions {
  port?: number;
  host?: string;
  displayId?: number;
  latencyMs?: number;
  log?: (msg: string) => void;
}

const ASCII = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** Single-value get/set commands and the state key they map to. */
const SIMPLE: Partial<Record<number, keyof MockPanelState>> = {
  [CMD.VOLUME]: 'volume',
  [CMD.MUTE]: 'mute',
  [CMD.CONTRAST]: 'contrast',
  [CMD.BRIGHTNESS]: 'brightness',
  [CMD.SHARPNESS]: 'sharpness',
  [CMD.COLOR]: 'color',
  [CMD.TINT]: 'tint',
  [CMD.COLOR_TONE]: 'colorTone',
  [CMD.COLOR_TEMPERATURE]: 'colorTemp',
  [CMD.MANUAL_LAMP]: 'lamp',
  [CMD.PICTURE_MODE]: 'pictureMode',
  [CMD.PIP_ONOFF]: 'pipOn',
  [CMD.PIP_SOURCE]: 'pipSource',
  [CMD.PIP_SIZE]: 'pipSize',
  [CMD.PIP_LOCATE]: 'pipLocate',
  [CMD.SOUND_SELECT]: 'pipSound',
  [CMD.NETWORK_STANDBY]: 'networkStandby',
  [CMD.PANEL]: 'screenOff',
};

/** Commands the panel still answers while powered off (network standby on). */
const STANDBY_OK = new Set<number>([
  CMD.POWER, CMD.STATUS, CMD.NETWORK_STANDBY, CMD.MODEL_NAME, CMD.SERIAL_NUMBER,
  CMD.SOFTWARE_VERSION, CMD.MODEL_NUMBER, CMD.ERROR_STATUS,
]);

export class MockPanelServer extends EventEmitter {
  state: MockPanelState = {
    power: 1,
    volume: 20,
    mute: 0,
    input: INPUT.HDMI1,
    aspect: 0x10,
    contrast: 95,
    brightness: 50,
    sharpness: 40,
    color: 50,
    tint: 50,
    colorTone: 0x02,
    colorTemp: 65,
    lamp: 75,
    pictureMode: 0x01,
    pipOn: 0,
    pipSize: PIP_SIZE.SMALL,
    pipSource: INPUT.HDMI2,
    pipLocate: 0x03,
    pipSound: 0,
    networkStandby: 1,
    autoSource: 0,
    screenOff: 0,
    editName: {},
    rgb: [128, 128, 128],
  };

  private server: net.Server | null = null;
  private opts: Required<Omit<MockServerOptions, 'log'>> & { log?: (msg: string) => void };
  private sockets = new Set<net.Socket>();

  constructor(opts: MockServerOptions = {}) {
    super();
    this.opts = { port: opts.port ?? 1515, host: opts.host ?? '127.0.0.1', displayId: opts.displayId ?? 0, latencyMs: opts.latencyMs ?? 15, log: opts.log };
  }

  listen(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((sock) => this.onConnection(sock));
      server.once('error', reject);
      server.listen(this.opts.port, this.opts.host, () => {
        this.server = server;
        const addr = server.address();
        resolve(typeof addr === 'object' && addr ? addr.port : this.opts.port);
      });
    });
  }

  close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  private log(msg: string): void {
    this.opts.log?.(msg);
  }

  private onConnection(sock: net.Socket): void {
    this.sockets.add(sock);
    this.log(`client connected ${sock.remoteAddress}:${sock.remotePort}`);
    const parser = new FrameParser();
    sock.on('data', (chunk: Buffer) => {
      for (const f of parser.push(chunk)) {
        const reply = this.handle(f.cmd, f.displayId, f.data);
        if (reply) setTimeout(() => sock.writable && sock.write(reply), this.opts.latencyMs);
      }
    });
    sock.on('close', () => this.sockets.delete(sock));
    sock.on('error', () => this.sockets.delete(sock));
  }

  private respond(id: number, ok: boolean, rcmd: number, values: number[]): Buffer {
    const body = [0xff, id, values.length + 2, ok ? ACK : NAK, rcmd, ...values.map((v) => v & 0xff)];
    return Buffer.from([HEADER, ...body, checksum([0, ...body])]);
  }

  /** Returns the reply frame for one request (exposed for tests). */
  handle(cmd: number, id: number, data: number[]): Buffer | null {
    const s = this.state;
    const isGet = data.length === 0;
    this.log(`${isGet ? 'GET' : 'SET'} 0x${cmd.toString(16).padStart(2, '0')} ${hex(data)}`);
    if (id !== this.opts.displayId && id !== 0xfe) return null;
    if (!s.power && !STANDBY_OK.has(cmd)) return this.respond(id, false, cmd, [0x02]);

    const changed = () => this.emit('change', { ...s });
    const key = SIMPLE[cmd];
    if (key) {
      if (!isGet) {
        (s as unknown as Record<string, number>)[key] = data[0];
        if (cmd === CMD.PIP_SIZE) s.pipOn = data[0] === PIP_SIZE.OFF ? 0 : s.pipOn;
        changed();
      }
      return this.respond(id, true, cmd, [s[key] as number]);
    }

    switch (cmd) {
      case CMD.STATUS:
        return this.respond(id, true, cmd, [s.power, s.volume, s.mute, s.input, s.aspect, 0, 0]);
      case CMD.VIDEO:
        return this.respond(id, true, cmd, [s.contrast, s.brightness, s.sharpness, s.color, s.tint, s.colorTone, s.colorTemp, 0]);
      case CMD.RGB:
        return this.respond(id, true, cmd, [s.contrast, s.brightness, s.colorTone, s.colorTemp, 0, ...s.rgb]);
      case CMD.PIP_STATUS:
        return this.respond(id, true, cmd, [s.pipOn ? s.pipSize : PIP_SIZE.OFF, s.pipSource, 0, 0]);
      case CMD.POWER:
        if (!isGet) {
          s.power = data[0] === 0x02 ? 1 : data[0];
          changed();
        }
        return this.respond(id, true, cmd, [s.power]);
      case CMD.INPUT_SOURCE:
        if (!isGet) {
          s.input = data[0];
          changed();
        }
        // Real panels report HDMI inputs carrying a PC signal as the "_PC" variant.
        return this.respond(id, true, cmd, [s.input === INPUT.HDMI1 ? INPUT.HDMI1_PC : s.input]);
      case CMD.MODEL_NAME:
        return this.respond(id, true, cmd, ASCII('PH55F-MOCK'));
      case CMD.SERIAL_NUMBER:
        return this.respond(id, true, cmd, ASCII('MOCK0000PH55'));
      case CMD.SOFTWARE_VERSION:
        return this.respond(id, true, cmd, ASCII('S-MOCK-1000.0'));
      case CMD.ERROR_STATUS:
        return this.respond(id, true, cmd, [0, 0, 0, 0, 42, 0]);
      case CMD.EDIT_NAME:
        if (!isGet) {
          s.editName[s.input] = data[0];
          changed();
        }
        return this.respond(id, true, cmd, [s.editName[s.input] ?? 0]);
      case CMD.AUTO_SOURCE: {
        const sub = data[0];
        if (sub === 0x81) {
          if (data.length > 1) {
            s.autoSource = data[1];
            changed();
          }
          return this.respond(id, true, cmd, [sub, s.autoSource]);
        }
        return this.respond(id, false, cmd, [0x03]);
      }
      default:
        return this.respond(id, false, cmd, [0x03]);
    }
  }
}

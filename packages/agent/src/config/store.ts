// JSON file store: atomic writes (temp file + rename), defaults merged in on load,
// change events so services can react to edits from Advanced Settings.

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createLog, errMsg } from '../log';

const log = createLog('config');

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Fills keys missing from `value` with `defaults` (recursively for plain objects). */
export function withDefaults<T>(value: unknown, defaults: T): T {
  if (!isObj(defaults) || !isObj(value)) return (value === undefined ? defaults : value) as T;
  const out: Record<string, unknown> = { ...value };
  for (const [k, dv] of Object.entries(defaults)) {
    out[k] = k in value ? withDefaults(value[k], dv) : dv;
  }
  return out as T;
}

export function writeJsonAtomic(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export class JsonStore<T> extends EventEmitter {
  private value: T;

  constructor(
    readonly file: string,
    private readonly defaults: () => T,
    private readonly opts: { mergeDefaults?: boolean } = { mergeDefaults: true },
  ) {
    super();
    this.value = this.load();
  }

  get name(): string {
    return path.basename(this.file);
  }

  private load(): T {
    if (!fs.existsSync(this.file)) {
      const v = this.defaults();
      writeJsonAtomic(this.file, v);
      return v;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return this.opts.mergeDefaults === false ? (raw as T) : withDefaults(raw, this.defaults());
    } catch (e) {
      const broken = `${this.file}.broken-${Date.now()}`;
      log.error('Config file unreadable, starting from defaults', { file: this.file, error: errMsg(e), movedTo: broken });
      try {
        fs.renameSync(this.file, broken);
      } catch {
        /* ignore */
      }
      const v = this.defaults();
      writeJsonAtomic(this.file, v);
      return v;
    }
  }

  get(): T {
    return this.value;
  }

  set(next: T): void {
    this.value = next;
    writeJsonAtomic(this.file, next);
    this.emit('change', next);
  }

  update(fn: (draft: T) => void): T {
    const draft = JSON.parse(JSON.stringify(this.value)) as T;
    fn(draft);
    this.set(draft);
    return draft;
  }

  /** Re-read the file (after a restore or import). */
  reload(): void {
    this.value = this.load();
    this.emit('change', this.value);
  }
}

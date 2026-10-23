// Secrets (API keys, OAuth refresh tokens): DPAPI-encrypted with the user's key
// via tvos-helper, stored in secrets.dat. Never plain JSON (§7).

import fs from 'node:fs';
import path from 'node:path';
import { dirs } from './paths';
import type { Secrets } from './config/schema';
import { helper } from './win/helper';
import { createLog, errMsg } from './log';
import { writeJsonAtomic } from './config/store';

const log = createLog('secrets');
const FILE = path.join(dirs.data, 'secrets.dat');
const PLAIN_FALLBACK = path.join(dirs.data, 'secrets.insecure.json');

export class SecretStore {
  private value: Secrets = {};
  private encrypted = false;

  async load(): Promise<void> {
    if (helper.ready && fs.existsSync(FILE)) {
      try {
        const data = fs.readFileSync(FILE, 'utf8').trim();
        const text = await helper.call<string>('dpapi.unprotect', { data });
        this.value = JSON.parse(text);
        this.encrypted = true;
        return;
      } catch (e) {
        log.error('Could not decrypt secrets.dat (different Windows user?)', { error: errMsg(e) });
      }
    }
    if (fs.existsSync(PLAIN_FALLBACK)) {
      try {
        this.value = JSON.parse(fs.readFileSync(PLAIN_FALLBACK, 'utf8'));
        if (helper.ready) await this.save(); // migrate to DPAPI
      } catch {
        /* ignore */
      }
    }
  }

  get(): Secrets {
    return this.value;
  }

  get isEncrypted(): boolean {
    return this.encrypted;
  }

  async update(fn: (s: Secrets) => void): Promise<void> {
    fn(this.value);
    await this.save();
  }

  private async save(): Promise<void> {
    const text = JSON.stringify(this.value);
    if (helper.ready) {
      try {
        const data = await helper.call<string>('dpapi.protect', { text });
        fs.writeFileSync(FILE + '.tmp', data);
        fs.renameSync(FILE + '.tmp', FILE);
        this.encrypted = true;
        if (fs.existsSync(PLAIN_FALLBACK)) fs.rmSync(PLAIN_FALLBACK);
        return;
      } catch (e) {
        log.error('DPAPI encryption failed; falling back to a plain file', { error: errMsg(e) });
      }
    }
    log.warn('Storing secrets unencrypted (helper unavailable)');
    writeJsonAtomic(PLAIN_FALLBACK, this.value);
    this.encrypted = false;
  }
}

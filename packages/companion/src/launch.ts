// Starting and ending games. An exe starts detached in its own folder, as a normal
// desktop app in this session; a store link goes through Explorer like a double-click.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { allowedGameUri, type LaptopDisplay, type LaunchSpec } from '@tvos/shared';

export interface Launched {
  pid: number | null;
  /** exe: started directly; uri: through the store; shell: through Windows (it asked for admin rights). */
  via: 'exe' | 'uri' | 'shell';
}

/** Splits a command-line tail into arguments: spaces separate, double quotes group ("a b" → a b). */
export function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  let has = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '"') {
      cur += '"';
      i++;
      has = true;
    } else if (c === '"') {
      quoted = !quoted;
      has = true;
    } else if (!quoted && /\s/.test(c)) {
      if (has) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has) out.push(cur);
  return out;
}

const DISPLAY_FLAG: Record<Exclude<LaptopDisplay, 'leave'>, string> = { external: '/external', clone: '/clone', extend: '/extend' };

/** Windows projection mode (Win+P) before the game opens, so it lands on the TV. */
export async function setDisplay(mode: LaptopDisplay): Promise<void> {
  if (mode === 'leave') return;
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'DisplaySwitch.exe');
  if (!fs.existsSync(exe)) return;
  spawnSync(exe, [DISPLAY_FLAG[mode]], { windowsHide: true, timeout: 5000 });
  await new Promise((r) => setTimeout(r, 3000)); // let the screens settle before the game picks one
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

export async function launchGame(spec: LaunchSpec, display: LaptopDisplay = 'leave'): Promise<Launched> {
  if (spec.mode === 'uri') {
    if (!allowedGameUri(spec.uri)) throw new Error(`Not a game store link: ${spec.uri}`);
    await setDisplay(display);
    spawn('explorer.exe', [spec.uri], { detached: true, stdio: 'ignore' }).unref();
    return { pid: null, via: 'uri' };
  }
  const exe = spec.exe;
  if (!/\.exe$/i.test(exe)) throw new Error(`Not an executable: ${exe}`);
  if (!fs.existsSync(exe)) throw new Error(`Not found on the gaming PC: ${exe}`);
  const cwd = spec.cwd && fs.existsSync(spec.cwd) ? spec.cwd : path.dirname(exe);
  await setDisplay(display);
  const child = spawn(exe, splitArgs(spec.args ?? ''), { cwd, detached: true, stdio: 'ignore', env: { ...process.env, ...(spec.env ?? {}) } });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // A game that asks for admin rights can't be spawned directly: hand it to Windows, which shows the UAC prompt.
    if (code === 'EACCES' || code === 'EPERM' || code === 'UNKNOWN') {
      const args = spec.args?.trim() ? ` -ArgumentList ${quote(spec.args)}` : '';
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Start-Process -FilePath ${quote(exe)} -WorkingDirectory ${quote(cwd)}${args}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { pid: null, via: 'shell' };
    }
    throw e;
  }
  child.unref();
  return { pid: child.pid ?? null, via: 'exe' };
}

/** Ends a game and everything it started. */
export function quitProcess(pid: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    r.on('exit', (code) => (code === 0 || code === 128 ? resolve() : reject(new Error(`taskkill exited with ${code}`))));
    r.on('error', reject);
  });
}

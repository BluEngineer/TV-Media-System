// Registry reads. Single values go through reg.exe; whole key trees through PowerShell,
// which hands back UTF-8 JSON (reg.exe prints in the console code page, which mangles
// game names with accents).

import { execFile } from 'node:child_process';

export function regValue(key: string, name: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', name], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(parseRegValue(stdout, name));
    });
  });
}

/** The data of `name` in `reg query` output ("    SteamPath    REG_SZ    c:/program files (x86)/steam"). */
export function parseRegValue(out: string, name: string): string | null {
  for (const line of out.split(/\r?\n/)) {
    const m = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/.exec(line);
    if (m && m[1].toLowerCase() === name.toLowerCase()) return (m[3] ?? '').trim();
  }
  return null;
}

/** Runs a PowerShell snippet that prints JSON; resolves the parsed value (null on any failure). */
export function powershellJson<T>(script: string, timeoutMs = 20_000): Promise<T | null> {
  const full = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference = 'SilentlyContinue'; ${script}`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', full], { windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (err && !stdout) return resolve(null);
      try {
        resolve(JSON.parse(stdout.trim() || 'null') as T);
      } catch {
        resolve(null);
      }
    });
  });
}

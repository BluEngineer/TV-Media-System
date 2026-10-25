// What's running: tasklist (cheap, no PowerShell) matched against the process names
// the agent says belong to each game.

import { execFile } from 'node:child_process';
import type { RunningGame } from '@tvos/shared';

export interface Proc {
  name: string;
  pid: number;
}

/** `tasklist /fo csv /nh` → processes ("Cyberpunk2077.exe","1234","Console","1","4,000 K"). */
export function parseTasklist(csv: string): Proc[] {
  const out: Proc[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
    if (m) out.push({ name: m[1].toLowerCase(), pid: Number(m[2]) });
  }
  return out;
}

export function listProcesses(): Promise<Proc[]> {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve(err ? [] : parseTasklist(stdout)));
  });
}

export function matchRunning(procs: Proc[], watch: { id: string; names: string[] }[]): RunningGame[] {
  const out: RunningGame[] = [];
  for (const g of watch) {
    const names = new Set(g.names.map((n) => n.toLowerCase()));
    const p = procs.find((x) => names.has(x.name));
    if (p) out.push({ id: g.id, pid: p.pid, exe: p.name });
  }
  return out;
}

// Starting a program that must outlive the agent. The supervisor stops the agent with
// `taskkill /T`, which also kills every process the agent started, even "detached" ones.
// Going through cmd's `start` (cmd exits at once) leaves the program without a parent in the
// agent's tree, so it survives. Used for the update applier and "Restart TV OS".

import { spawn } from 'node:child_process';

const quote = (a: string) => `"${a.replace(/"/g, '\\"')}"`;

export function spawnOutsideTree(file: string, args: string[], cwd?: string): void {
  const line = ['start', '""', '/b', quote(file), ...args.map(quote)].join(' ');
  spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
    cwd,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
  }).unref();
}

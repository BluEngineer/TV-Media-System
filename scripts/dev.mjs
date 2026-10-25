// Development runner: watches and rebuilds the three web apps, runs the agent
// with reload (built-in mock panel, sample data), then opens the Electron shell
// windowed at 1920×1080 (scaled to fit). `npm run dev:web` skips Electron.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// "Stop TV" (scripts/tv.mjs) stops this process tree by the PID in here.
const pidFile = path.join(root, '.data', 'dev.pid');
fs.mkdirSync(path.dirname(pidFile), { recursive: true });
fs.writeFileSync(pidFile, String(process.pid));
const noElectron = process.argv.includes('--no-electron');
const env = { ...process.env, TVOS_DEV: '1', FORCE_COLOR: '1' };
const children = [];
const COLORS = { tv: 36, phone: 35, admin: 34, agent: 32, shell: 33 };

function run(name, cmd, args, cwd = root) {
  const child = spawn(cmd, args, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = `\x1b[${COLORS[name] ?? 37}m${name.padEnd(6)}\x1b[0m`;
  const pipe = (stream) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) console.log(`${tag} ${l}`);
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => console.log(`${tag} exited (${code})`));
  children.push(child);
  return child;
}

async function waitForAgent() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch('http://127.0.0.1:8420/api/health');
      if (r.ok) return true;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function stopAll() {
  for (const c of children) {
    if (c.pid) spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  fs.rmSync(pidFile, { force: true });
  process.exit(0);
}
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
// Closing the console window: take the agent and the TV window down with it.
process.on('SIGHUP', stopAll);

// One initial build so the agent has something to serve, then watch.
console.log('building web apps…');
for (const ws of ['@tvos/shell', '@tvos/phone', '@tvos/admin']) {
  spawnSync('npm', ['run', 'build', '-w', ws], { cwd: root, env, shell: true, stdio: 'ignore' });
}
// The gaming PC's companion, served at /companion/ for its installer.
spawnSync('node', ['packages/companion/build.mjs'], { cwd: root, env, shell: true, stdio: 'ignore' });
run('tv', 'npx', ['vite', 'build', '--watch'], path.join(root, 'packages', 'shell'));
run('phone', 'npx', ['vite', 'build', '--watch'], path.join(root, 'packages', 'phone'));
run('admin', 'npx', ['vite', 'build', '--watch'], path.join(root, 'packages', 'admin'));
run('agent', 'npx', ['tsx', 'watch', '--clear-screen=false', 'packages/agent/src/main.ts']);

if (!noElectron) {
  const up = await waitForAgent();
  if (!up) console.log('agent did not come up; starting the shell anyway');
  spawnSync('node', ['packages/shell/build-main.mjs'], { cwd: root, env, shell: true, stdio: 'inherit' });
  run('shell', 'npx', ['electron', 'packages/shell', '--dev']);
}
console.log('\nTV:     http://localhost:8420/tv/?as=shell (browser preview)\nPhone:  http://localhost:8420/\nAdmin:  http://localhost:8420/admin/\n');

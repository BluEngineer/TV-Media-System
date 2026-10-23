// Builds the supervisor (esbuild) and the Windows service (csc.exe from .NET Framework).
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'src/supervisor.ts')],
  outfile: path.join(here, 'dist/supervisor.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'info',
});

const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
if (process.platform === 'win32' && fs.existsSync(csc)) {
  fs.mkdirSync(path.join(here, 'bin'), { recursive: true });
  const r = spawnSync(csc, ['/nologo', '/target:exe', '/optimize+', '/platform:x64', `/out:${path.join(here, 'bin', 'TvosWatchdog.exe')}`, '/r:System.ServiceProcess.dll', path.join(here, 'service', 'TvosWatchdog.cs')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log('built bin/TvosWatchdog.exe');
}

// Bundles the agent into dist/agent.js (ESM). Native modules stay external.
// Also builds the native helper (bin/tvos-helper.exe) with Windows' own csc.exe, so a
// release package carries it ready-made and an installed TV never compiles anything.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(here, 'dist/agent.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: ['koffi', 'sharp', 'bufferutil', 'utf-8-validate'],
  // Bundled CommonJS dependencies call require(); give them one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});

// Same compiler arguments as src/win/helper.ts (which compiles on demand in development).
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const out = path.join(here, 'bin', 'tvos-helper.exe');
const src = path.join(here, 'helper', 'TvosHelper.cs');
// Up to date already (and possibly running, so locked): leave it.
const fresh = fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs;
if (process.platform === 'win32' && fs.existsSync(csc) && !fresh) {
  fs.mkdirSync(path.join(here, 'bin'), { recursive: true });
  const r = spawnSync(csc, ['/nologo', '/target:exe', '/optimize+', '/platform:x64', `/out:${out}`, '/r:System.Web.Extensions.dll', '/r:System.Security.dll', src], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log('built bin/tvos-helper.exe');
}

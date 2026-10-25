// Bundles the companion into one dependency-free file (dist/tvos-companion.mjs) and puts the
// install scripts next to it. The TV agent serves this folder at /companion/ for the laptop.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
await build({
  entryPoints: [path.join(here, 'src/main.ts')],
  outfile: path.join(dist, 'tvos-companion.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'info',
});
for (const f of fs.readdirSync(path.join(here, 'install'))) fs.copyFileSync(path.join(here, 'install', f), path.join(dist, f));
console.log('copied install scripts to dist/');

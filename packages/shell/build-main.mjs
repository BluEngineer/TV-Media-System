// Bundles the Electron main process and preloads to CommonJS.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'dist');
fs.mkdirSync(out, { recursive: true });

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], sourcemap: true, logLevel: 'info' };
await build({ ...common, entryPoints: [path.join(here, 'src/main/main.ts')], outfile: path.join(out, 'main.cjs') });
await build({ ...common, entryPoints: [path.join(here, 'src/main/preload.ts')], outfile: path.join(out, 'preload.cjs') });
await build({ ...common, entryPoints: [path.join(here, 'src/main/bar-preload.ts')], outfile: path.join(out, 'bar-preload.cjs') });
for (const f of ['splash.html', 'browserbar.html']) fs.copyFileSync(path.join(here, 'src/main', f), path.join(out, f));

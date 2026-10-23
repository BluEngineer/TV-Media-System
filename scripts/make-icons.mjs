// Renders the phone PWA's PNG icons from icon.svg (Chrome wants PNGs for install).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'packages', 'agent', 'package.json'));
const sharp = require('sharp');

const dir = path.join(root, 'packages', 'phone', 'public', 'icons');
const svg = fs.readFileSync(path.join(dir, 'icon.svg'));
for (const size of [192, 512]) await sharp(svg).resize(size, size).png().toFile(path.join(dir, `icon-${size}.png`));
// Maskable: same art inside the safe zone.
const inner = await sharp(svg).resize(360, 360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#08090b' } })
  .composite([{ input: inner, left: 76, top: 76 }])
  .png()
  .toFile(path.join(dir, 'icon-maskable-512.png'));
console.log('icons written to', dir);

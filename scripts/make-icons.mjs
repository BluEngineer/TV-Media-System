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

// Windows .ico for the Start/Stop shortcuts: PNG images inside an ICO container.
const sizes = [256, 48, 32, 16];
const pngs = await Promise.all(sizes.map((s) => sharp(svg).resize(s, s).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2); // icon
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s >= 256 ? 0 : s, e); // 0 means 256
  header.writeUInt8(s >= 256 ? 0 : s, e + 1);
  header.writeUInt16LE(1, e + 4); // planes
  header.writeUInt16LE(32, e + 6); // bits per pixel
  header.writeUInt32LE(pngs[i].length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
const ico = path.join(root, 'packages', 'shell', 'icon.ico');
fs.writeFileSync(ico, Buffer.concat([header, ...pngs]));
console.log('wrote', ico);

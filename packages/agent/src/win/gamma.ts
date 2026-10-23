// Software fallback for brightness and blue light when the panel can't be reached
// over MDC: the Windows gamma ramp (what f.lux uses), §5.7.

import { win } from './ffi';
import { createLog } from '../log';

const log = createLog('gamma');
let applied = false;

/**
 * brightness: 0..1 multiplier (kept ≥ 0.35 so the screen never goes black);
 * warmth: 0..1, reduces blue (and some green). Windows rejects ramps that stray
 * too far from identity, so the curve is kept moderate.
 */
export function setGamma(brightness: number, warmth: number): boolean {
  const w = win();
  if (!w) return false;
  const b = Math.max(0.35, Math.min(1, brightness));
  const t = Math.max(0, Math.min(1, warmth));
  const mult = [b, b * (1 - 0.18 * t), b * (1 - 0.5 * t)];
  const ramp = Buffer.alloc(3 * 256 * 2);
  for (let ch = 0; ch < 3; ch++) {
    for (let i = 0; i < 256; i++) {
      const v = Math.round(Math.min(65535, i * 257 * mult[ch]));
      ramp.writeUInt16LE(v, (ch * 256 + i) * 2);
    }
  }
  const hdc = w.GetDC(0);
  try {
    const ok = w.SetDeviceGammaRamp(hdc, ramp);
    if (!ok) log.warn('SetDeviceGammaRamp rejected the ramp', { brightness: b, warmth: t });
    applied = ok && (b < 1 || t > 0);
    return ok;
  } finally {
    w.ReleaseDC(0, hdc);
  }
}

export function resetGamma(): void {
  if (!applied) return;
  setGamma(1, 0);
  applied = false;
}
